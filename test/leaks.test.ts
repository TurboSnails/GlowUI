// 讨论中由 Codex、Cursor 找到的坏样本。任何一项被判为通过，都算检查器退化。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { compareFiles } from '../src/scene.ts'

const page = (o: Partial<Record<'days' | 'nav' | 'css' | 'path' | 'grey', string>> = {}) => `<!doctype html><meta charset="utf-8"><style>body{margin:16px;font:16px sans-serif;background:#fff}
p{font-size:10px;color:${o.grey ?? '#ddd'}} .n b::before{content:"12"} nav [aria-current]{color:blue} ${o.css ?? ''}</style>
<p class="d">剩余 ${o.days ?? '12'} 天</p><p class="n">剩余 <b></b> 天</p><nav>${o.nav ?? '<a aria-current="page">借阅</a> <a>收藏</a>'}</nav>
<svg width="32" height="32"><path d="${o.path ?? 'M2 2 L30 16 L2 30 Z'}"/></svg>`
const dir = mkdtempSync(join(tmpdir(), 'glowui-test-'))
let seq = 0
const compare = async (o: Parameters<typeof page>[0], allow: string[] = [], edit = (h: string) => h) => {
  const a = join(dir, `${++seq}a.html`), b = join(dir, `${seq}b.html`)
  writeFileSync(a, page()); writeFileSync(b, edit(page(o)))
  const r = await compareFiles(a, b, allow, '375x536')
  return { verdict: r.verdict, rules: r.findings.map((f) => f.rule) }
}

test('网页坏样本', async () => {
  assert.deepEqual(await compare({}), { verdict: 'pass', rules: [] })
  assert.equal((await compare({ days: '99' })).verdict, 'fail')
  assert.ok((await compare({ nav: '<a>收藏</a> <a aria-current="page">借阅</a>' })).rules.includes('text-order'))
  assert.deepEqual((await compare({ nav: '<a>借阅</a> <a aria-current="page">收藏</a>' })).rules, ['state-changed'])
  assert.equal((await compare({ css: '.n b::before{content:"99"}' })).verdict, 'fail')
  assert.ok((await compare({ path: 'M30 2 L2 16 L30 30Z' })).rules.includes('image-changed'))
  const veil = await compare({ css: '.d{clip-path:inset(0 95% 0 0)}' })
  assert.equal(veil.verdict, 'manual'); assert.ok(veil.rules.includes('veil'))
  assert.equal((await compare({ css: 'nav{background:conic-gradient(red,blue)}' })).verdict, 'pass', '未限定范围时，允许的视觉改动应放行')
})

test('--allow 之外的样式改动不通过', async () => {
  assert.equal((await compare({ grey: '#444' }, ['p'])).verdict, 'pass')
  assert.ok((await compare({ grey: '#444' }, ['nav'])).rules.includes('out-of-scope'))
  await assert.rejects(compare({}, ['.nope']), /没有命中/)
})

test('原生坏样本（Roborazzi 真实产物）', async () => {
  const f = (n: string) => fileURLToPath(new URL(`fixtures/roborazzi/${n}.uitree.json`, import.meta.url))
  const run = (n: string, allow = ['subtitle']) => compareFiles(f('base'), f(n), allow, '')
  assert.equal((await run('base')).verdict, 'pass')
  assert.equal((await run('color')).verdict, 'pass')
  assert.equal((await run('color', [])).verdict, 'fail')
  assert.equal((await run('type')).verdict, 'manual')
  assert.ok((await run('text-changed')).findings.some((x) => x.rule === 'text-changed'))
  assert.ok((await run('clipped')).findings.some((x) => x.rule === 'clipped'))
})

test('只有两张截图时不下通过结论', async () => {
  const p = (n: string) => fileURLToPath(new URL(`fixtures/roborazzi/${n}.png`, import.meta.url))
  assert.equal((await compareFiles(p('base'), p('text-changed'), [], '')).verdict, 'manual')
})

test('多插一个空元素不能绕过范围检查', async () => {
  const extra = (h: string) => h.replace('<nav>', '<i style="display:block;height:1px"></i><nav>')
  const r = await compare({ grey: '#a00' }, ['nav'], extra)
  assert.equal(r.verdict, 'fail'); assert.ok(r.rules.includes('out-of-scope'))
  assert.deepEqual(await compare({}, ['nav'], extra), { verdict: 'manual', rules: ['structure'] })
})
