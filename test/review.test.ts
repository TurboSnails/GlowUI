import type { ResolvedChange } from '../src/patch.ts'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cpSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const home = mkdtempSync(join(tmpdir(), 'glowui-home-'))
process.env.GLOWUI_HOME = home
cpSync(fileURLToPath(new URL('../cases/demo-orders', import.meta.url)), join(home, 'cases/demo-orders'), { recursive: true })
const { merge } = await import('../src/pipeline.ts')
const { newRun, saveRun } = await import('../src/store.ts')
const { serve } = await import('../src/review.ts')
const { exportRun } = await import('../src/export.ts')

const change = (property: string, value: string, from: string) => ({ ref: 'e1', property, value, from, reason: '测试', selectors: ['body > header > h1'], label: '我的订单', region: 'header' })
function seed(changes: ResolvedChange[]) {
  const r = newRun('demo-orders', 'tune')
  Object.assign(r, { status: 'candidate', direction: 'type', mode: 'patch', changes, agent: { id: 'claude', version: 'secret-version', model: 'secret-model', usage: null, durationMs: 1000, exitCode: 0 } })
  saveRun(r); return r.id
}

test('盲评不泄露来源；评分后揭晓；跨站请求被拒；组合与导出可用', async () => {
  const a = seed([change('font-weight', '600', '500'), change('font-size', '18px', '17px')]), b = seed([change('color', '#111111', 'rgb(34, 34, 34)')])
  const m = await merge('demo-orders', [{ run: a, indexes: [0] }, { run: b }])
  assert.equal(m.status, 'candidate'); assert.deepEqual(m.changes.map((c) => c.property), ['font-weight', 'color'])
  const s = await serve('demo-orders', 0)
  try {
    const raw = await (await fetch(s.url + 'api/data')).text(), data = JSON.parse(raw)
    assert.equal(data.candidates.length, 3)
    for (const leak of ['secret', 'claude', a, b, m.id]) assert.ok(!raw.includes(leak), `评分前泄露了 ${leak}`)
    const key = data.candidates.find((c: any) => c.changes.length === 2 && c.changes[1].property === 'font-size').key
    const post = (score: unknown, origin = s.url.slice(0, -1)) => fetch(s.url + 'api/score', { method: 'POST', headers: { origin }, body: JSON.stringify({ key, score }) })
    const good = { readability: 4, hierarchy: 4, brand: 5, finish: 3, verdict: 'adopt', note: '好' }
    assert.equal((await post(good, 'https://evil.example')).status, 403)
    assert.equal((await post({ ...good, readability: 9 })).status, 400)
    const after: any = await (await post(good)).json()
    assert.equal(after.candidates.find((c: any) => c.key === key).reveal.model, 'secret-model')
    assert.equal(after.candidates.filter((c: any) => c.reveal).length, 1)
    assert.equal((await fetch(s.url + 'img?kind=../run&key=' + encodeURIComponent(key))).status, 404)
  } finally { s.close() }
  const md = readFileSync(join(exportRun('demo-orders', m.id), 'changes.md'), 'utf8')
  assert.match(md, /\| 我的订单 \| font-weight \| 500 \| 600 \|/)
  assert.match(md, /不代表目标代码已经修改/)
})

test('案例编号不能越出目录', async () => {
  const { loadCase, loadRun } = await import('../src/store.ts')
  assert.throws(() => loadCase('../x'), /编号只能用/)
  assert.throws(() => loadRun('demo-orders', '../../x'), /编号只能用/)
})

test('盲评组合拒绝覆盖另一主题，导出清单保留两档值和切换方式',async()=>{
  const title={...change('color','#303030','#333333'),themes:{light:'#303030',dark:'#EEEEEE',source:'data-theme'}} satisfies ResolvedChange
  const a=seed([title]), b=seed([{...title,themes:{...title.themes,dark:'#DDDDDD'}}])
  const s=await serve('demo-orders',0)
  try {
    const data=await (await fetch(s.url+'api/data')).json()
    const pairs=data.candidates.filter((c:any)=>c.changes[0]?.themes)
    assert.equal(pairs.length,2)
    assert.deepEqual(pairs.map((c:any)=>c.changes[0].themes.dark).sort(),['#DDDDDD','#EEEEEE'])
    const reply=await fetch(s.url+'api/merge',{method:'POST',headers:{origin:s.url.slice(0,-1),'content-type':'application/json'},
      body:JSON.stringify({picks:pairs.map(({key}:any)=>({key,indexes:[0]}))})})
    assert.equal(reply.status,400)
    const body=await reply.text()
    assert.match(body,/深色下的文字颜色不同/)
    for (const value of ['#DDDDDD','#EEEEEE','data-theme']) assert.ok(body.includes(value))
    for (const leak of [a,b,'secret','body > header','selectors']) assert.ok(!JSON.stringify(pairs).includes(leak) && !body.includes(leak))
    assert.equal((await (await fetch(s.url+'api/data')).json()).candidates.length,data.candidates.length)
    const md=readFileSync(join(exportRun('demo-orders',a),'changes.md'),'utf8')
    assert.match(md,/\| 浅色 #303030 \/ 深色 #EEEEEE（html 的 data-theme） \|/)
  } finally {s.close()}
})
