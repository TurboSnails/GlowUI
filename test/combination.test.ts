import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { PNG } from 'pngjs'
import type { Run } from '../src/store.ts'
import { toCss, type ResolvedChange } from '../src/patch.ts'

const home = mkdtempSync(join(tmpdir(), 'glowui-combine-'))
process.env.GLOWUI_HOME = home
after(() => rmSync(home, { recursive:true, force:true }))
const { combinationPlan, sourceKey } = await import('../src/combination.ts')
const { saveRun, newRun, runDir, loadRun } = await import('../src/store.ts')
const { readingDir, loadReading } = await import('../src/reading.ts')
const { auditPage } = await import('../src/audit.ts')
const { withBrowser } = await import('../src/browser.ts')
const { studio } = await import('../src/studio.ts')
const P = await import('../src/project.ts')

function change(property:string, value:string, ...selectors:string[]): ResolvedChange {
  const button = selectors[0] === '#buy'
  return {ref:button ? 'e2':'e1', selectors, label:button?'加入购物袋':'随行杯', region:'main', property, value,
    reason:button?'突出购买入口':'让商品名更醒目', from:button?'rgb(35, 49, 65)':'rgb(26, 26, 26)'}
}
const pick = (r:Run, ...indexes:number[]) => ({run:r.id,key:sourceKey(r),indexes})
test('逐个元素核对重叠的改动，包括整体与单边边框，同值可以共用', () => {
  const a = newRun('edge','tune'), b = newRun('edge','tune')
  a.status = b.status = 'candidate'
  a.changes = [change('border-color','#300','#first','#second')]
  b.changes = [change('border-left-color','#100','#third','#second'),change('border-color','#300','#first'),change('border-top-width','1px','#first')]
  const plan = (i:number) => combinationPlan('edge',[a,b],[pick(a,0),pick(b,i)],()=>undefined).preview
  assert.deepEqual(plan(0).conflict,{a:{run:a.id,index:0},b:{run:b.id,index:0}})
  assert.equal(plan(1).conflict,undefined)
  assert.equal(plan(2).conflict,undefined)
  assert.doesNotMatch(JSON.stringify(plan(0)),/#second/)
})

test('拒绝空选、重复、过期、跨页、隐藏和未通过的来源', () => {
  const a = newRun('p','tune')
  a.status='candidate'
  a.changes=[change('color','#334455','#title'),change('color','#111','#buy')]
  const plan = (picks:unknown) => combinationPlan('p',[a],picks,()=>undefined)
  const first = pick(a,0)
  for (const input of [null,[],[{}],[pick(a)],[first,first],[pick(a,-1)],[pick(a,2)],[pick(a,0,0)],[{...first,indexes:['0']}]]) assert.throws(()=>plan(input))
  assert.equal(plan([first]).picks.length,1)
  a.changes.reverse()
  assert.throws(()=>plan([first]),/已变化/)
  a.case='elsewhere'
  assert.throws(()=>plan([pick(a,0)]))
  a.case='p'; a.replaced=true
  assert.throws(()=>plan([pick(a,0)]))
  a.replaced=false; a.status='rejected'
  assert.throws(()=>plan([pick(a,0)]))
})

test('项目页用 A 的标题与 B 的按钮生成独立实拍稿，复查尺寸并保留原稿', async t => {
  const site=createServer((_,res)=>{
    res.setHeader('Content-Type','text/html; charset=utf-8')
    res.end(`<!doctype html><html lang="zh"><title>器物商店</title>
      <style>body{margin:0;padding:24px;background:#f9f5ec;color:#1a1a1a;font:16px/1.5 system-ui}
      h1{margin:8px 0}button{background:#233141;color:white;padding:12px 24px;border:0;border-radius:8px;font:inherit}
      p{margin:12px 0}</style><main>器物商店　/　杯具<h1 id="title">轻量随行杯</h1><p>磨砂白　·　350 ml　　¥ 129</p>
      <button id="buy">加入购物袋</button></main></html>`)
  })
  await new Promise<void>(resolve=>site.listen(0,'127.0.0.1',resolve))
  t.after(()=>{site.close()})
  const address=site.address()
  assert.ok(address && typeof address !== 'string')
  const url='http://127.0.0.1:'+address.port
  const p=P.createProject(url,{agent:'claude',viewport:{width:640,height:400,scale:1},want:'优化购买页',pages:['/shop']})
  const x=p.pages[0]!
  p.settled=true; x.ready=true; P.pointTo(p,url); writeFileSync(P.designFile(p),'统一风格'); P.saveProject(p)
  const [a,b] = [newRun(x.case,'tune'),newRun(x.case,'tune')].sort((a,b)=>a.id.localeCompare(b.id))
  a!.changes=[change('color','#7b3019','#title'),change('background-color','#813f1a','#buy')]
  b!.changes=[change('color','#125544','#title'),change('background-color','#025548','#buy')]
  const s=await studio(p.id,0)
  t.after(()=>s.close())
  await withBrowser(async browser=>{
    for (const r of [a!,b!]) {
      const tab=await browser.newPage({viewport:p.viewport})
      await tab.goto(url+'/shop')
      const dir=runDir(x.case,r.id)
      await tab.screenshot({path:join(dir,'before.png')})
      await tab.addStyleTag({content:toCss(r.changes)})
      await tab.screenshot({path:join(dir,'after.png')})
      await tab.close()
      r.status='candidate'
      r.baselineSha='old'
      r.fit=(r===a?['390x844','767x900']:['390x844']).map(size=>({size,shot:true,findings:[]}))
      mkdirSync(readingDir(x.case,r.id))
      writeFileSync(join(readingDir(x.case,r.id),'report.json'),JSON.stringify({width:390,height:844,screen:1,dark:r===b,checkedAt:1,tests:[{mode:'large',findings:[]},{mode:'spacing',findings:[]}]}))
      saveRun(r)
    }
    const tab=await browser.newPage({viewport:{width:1120,height:820}})
    tab.setDefaultTimeout(10000)
    const errors:string[]=[]
    tab.on('pageerror',e=>errors.push(e.message))
    await tab.goto(s.url)
    const button=(name:string|RegExp)=>tab.getByRole('button',{name,exact:typeof name==='string'})
    await button('挑选改动').click()
    await button(/看对照，方案 A · 随行杯/).click()
    await tab.getByText('这份旧稿没有保存可用的位置。').waitFor()
    await tab.keyboard.press('Escape')
    await button('全选方案 A').click()
    await tab.getByRole('checkbox',{name:/方案 B 第 2 条/}).check()
    const save=button('存成新方案')
    await tab.getByText(/同一处选了不同的值/).waitFor()
    assert.equal(await save.isDisabled(),true)
    const runs=(await (await fetch(s.url+'api/state')).json()).pages[0].runs
    const attempt=(indexes:number[],reading?:string)=>fetch(s.url+'api/combine',{method:'POST',headers:{origin:new URL(s.url).origin,'content-type':'application/json'},
      body:JSON.stringify({page:0,picks:runs.map((r:any,i:number)=>({run:r.id,key:r.sourceKey,indexes:i?[1]:indexes})),reading})})
    assert.equal((await attempt([1],'390×844 深色')).status,400)
    assert.equal((await attempt([0],'其他')).status,400)
    await tab.setViewportSize({width:320,height:720})
    await tab.emulateMedia({colorScheme:'dark'})
    assert.deepEqual((await auditPage(tab)).map(i=>i.id),[])
    assert.ok(await tab.locator('#mix').evaluate(d=>[d,...d.querySelectorAll('footer,.mix-list')].every(e=>e.scrollWidth<=e.clientWidth)))
    await button(/移除方案 A/).click()
    await tab.getByLabel('复查阅读设置').selectOption('390×844 深色')
    await save.click()
    await tab.getByText('选自方案 A 的 1 条改动、方案 B 的 1 条改动').waitFor({timeout:60000})
    assert.deepEqual(errors,[])
    const all=P.pageRuns(x)
    assert.equal(all.length,3)
    const r=all.find(y=>y.kind==='merge')!
    assert.equal(r.status,'candidate',JSON.stringify(r.findings))
    assert.ok(r.findings.some(f=>f.rule==='baseline-changed'))
    assert.equal(r.agent,undefined)
    assert.deepEqual(r.changes.map(c=>c.value),['#7b3019','#025548'])
    assert.deepEqual(r.combination,[{run:a!.id,indexes:[0]},{run:b!.id,indexes:[1]}])
    assert.deepEqual(r.fit?.map(f=>f.size),['390x844','767x900'])
    assert.ok(r.fit?.every(f=>f.shot))
    assert.equal(r.recheck?.error,undefined)
    assert.equal(loadReading(x.case,r.id)?.dark,true)
    assert.equal(loadReading(x.case,r.id)?.tests.length,2)
    const png=PNG.sync.read(readFileSync(join(runDir(x.case,r.id),'after.png')))
    for (const rgb of ['7b3019ff','025548ff']) assert.ok(png.data.includes(Buffer.from(rgb,'hex')))
    for(const original of [a!,b!]) assert.deepEqual(loadRun(x.case,original.id),original)
    assert.equal(P.loadProject(p.id).pages[0]!.approved,undefined)
    await tab.reload()
    await button(/（组合）/).click()
    await tab.getByText('选自方案 A 的 1 条改动、方案 B 的 1 条改动').waitFor()
    await button('挑选改动').click()
    const selected=tab.getByRole('checkbox',{name:/方案 C 第 2 条/})
    await selected.check()
    const compare=button(/看对照，方案 C · 加入购物袋 · 背景色/)
    await compare.click()
    await tab.getByText('画面内第 1 / 1 处').waitFor()
    assert.equal(await tab.locator('#changeDialog i:visible').count(),2)
    await tab.getByLabel('对照尺寸').selectOption('767x900')
    await tab.locator('#changeDialog img[src*="size=767x900"]').first().waitFor()
    assert.equal(await tab.locator('#changeDialog img').first().evaluate((p:HTMLImageElement)=>p.naturalWidth),767)
    assert.equal((await fetch(s.url+'api/positions?page=0&run='+r.id+'&change=0&size=768x900')).status,400)
    await tab.keyboard.press('Escape')
    assert.ok(await compare.evaluate(b=>document.activeElement===b))
    assert.ok(await selected.isChecked())
    await tab.keyboard.press('Escape')
    await tab.locator('summary').filter({hasText:'2 处改动'}).click()
    await button(/看对照，加入购物袋 · 背景色/).click()
    await tab.getByText('画面内第 1 / 1 处').waitFor()
    assert.equal((await fetch(s.url+'api/positions?page=1&run='+r.id+'&change=0')).status,400)
    assert.deepEqual(errors,[])
    await tab.close()
  })
})
