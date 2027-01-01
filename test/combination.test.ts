import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { PNG } from 'pngjs'
import type { ReadingReport } from '../src/reading.ts'
import type { Run } from '../src/store.ts'
import { toCss, type ResolvedChange } from '../src/patch.ts'

const home = mkdtempSync(join(tmpdir(), 'glowui-combine-'))
process.env.GLOWUI_HOME = home
after(() => rmSync(home, { recursive:true, force:true }))
const { combinationPlan, sourceKey, selectedReadings } = await import('../src/combination.ts')
const { saveRun, newRun, runDir, loadRun } = await import('../src/store.ts')
const { readingDir, loadReading, saveReading, readingHistory } = await import('../src/reading.ts')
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

test('组合时比较两档文字色和切换方式，不受主画面或勾选顺序影响',()=>{
  const a=newRun('pair','tune'), b=newRun('pair','tune')
  a.status=b.status='candidate'
  const themes={light:'#303030',dark:'#EEEEEE'}
  const title={...change('color',themes.light,'#title','#shared'),themes}
  a.changes=[title]
  const compare=(other:ResolvedChange,reverse=false)=>{
    b.changes=[other]
    const picks=[pick(a,0),pick(b,0)]
    return combinationPlan('pair',[a,b],reverse?picks.reverse():picks,()=>undefined).preview.conflict
  }
  const other={...title,selectors:['#shared']}
  for (const reverse of [false,true]) {
    const clash=compare({...other,themes:{...themes,dark:'#DDDDDD'}},reverse)
    assert.ok(clash)
    assert.equal(clash.mode,'dark')
    assert.equal(clash.a.run,reverse?b.id:a.id)
    assert.equal(clash.b.run,reverse?a.id:b.id)
    assert.doesNotMatch(JSON.stringify(clash),/#shared|#title/)
    assert.ok(compare({...other,themes:undefined},reverse))
    assert.ok(compare({...other,themes:{...themes,source:'data-theme'}},reverse))
    assert.equal(compare({...other,value:themes.dark},reverse),undefined)
    assert.equal(compare({...other,selectors:['#aside'],themes:undefined},reverse),undefined)
  }
  a.changes=[{...title,value:themes.dark,themes:{...themes,source:'class'}}]
  assert.equal(compare({...a.changes[0]!,themes:{...themes,light:'#202020',source:'class'}})?.mode,'light')
  assert.ok(compare({...a.changes[0]!,themes:{...themes,source:'data-bs-theme'}}))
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

const report = (width:number, height:number, checkedAt:number, dark=false, warn=false):ReadingReport => ({
  width,height,checkedAt,screen:1,dark,
  tests:[{mode:'large',findings:warn?[{rule:'text-clipped',message:'private-title',level:'warn'}]:[]},{mode:'spacing',findings:[]}]
})

test('组合阅读条件按配色、屏次去重，旧设置变化需重新选择，提交只能使用选中来源',()=>{
  const a=newRun('mix','tune')
  a.status='candidate'
  a.changes=[change('color','#334455','#title')]
  assert.equal(selectedReadings(new Map(),{}).reading,undefined)
  assert.throws(()=>selectedReadings(new Map(),{readings:['390×844 深色']}))
  const latest=report(390,844,100,true)
  const older=[report(390,844,70,false,true),{...report(390,844,60,true),screen:2}]
  const input=[{run:a.id,indexes:[0],key:sourceKey(a,latest,older)}]
  const plan=()=>combinationPlan('mix',[a],input,()=>latest,()=>older)
  const {readings,preview}=plan()
  assert.equal(preview.readingGroups.length,3)
  assert.doesNotMatch(JSON.stringify(preview),/private-title|#title/)
  assert.equal(selectedReadings(readings,{reading:'390×844 深色 第 2 屏'}).reading?.screen,2)
  const chosen=selectedReadings(readings,{readings:['390×844 深色','390×844 浅色']})
  assert.equal(chosen.otherReadings?.length,1)
  assert.equal(chosen.reading?.dark,true)
  for(const names of [[], ['390×844 浅色','390×844 浅色'], [latest], ['390×844 深色 第 3 屏'],'390×844 深色']) {
    assert.throws(()=>selectedReadings(readings,{readings:names}),/阅读设置/)
  }
  assert.throws(()=>selectedReadings(readings,{reading:'390×844 深色',readings:['390×844 浅色']}))
  assert.throws(()=>selectedReadings(readings,{readings:null}))
  older[0].tests[0].findings=[]
  assert.throws(plan,/已变化/)
  older[0]=report(390,844,70,false,true)
  older[1].checkedAt++
  assert.throws(plan,/已变化/)
  older.pop()
  assert.throws(plan,/已变化/)
})

test('项目页用 A 的标题与 B 的按钮生成独立实拍稿，复查尺寸并保留原稿', async t => {
  const site=createServer((_,res)=>{
    res.setHeader('Content-Type','text/html; charset=utf-8')
    res.end(`<!doctype html><html lang="zh"><title>器物商店</title>
      <style>body{margin:0;padding:24px;background:#f9f5ec;color:#1a1a1a;font:16px/1.5 system-ui}
      h1{margin:8px 0}button{background:#233141;color:white;padding:12px 24px;border:0;border-radius:8px;font:inherit}
      p{margin:12px 0}@media(prefers-color-scheme:dark){body{background:#171311;color:white}}</style><main>器物商店　/　杯具<h1 id="title">轻量随行杯</h1><p>磨砂白　·　350 ml　　¥ 129</p>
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
  const title={...change('color','#7b3019','#title'),themes:{light:'#7b3019',dark:'#ffd8bf'}}
  a!.changes=[title,change('background-color','#813f1a','#buy')]
  b!.changes=[{...title,themes:{...title.themes,dark:'#ffbd83'}},change('background-color','#025548','#buy')]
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
      const images=new Map(['normal','large','spacing'].map(mode=>[mode,readFileSync(join(dir,'after.png'))]))
      const store=(record:ReadingReport)=>saveReading(readingDir(x.case,r.id),record,images)
      store(report(320,740,1,false,r===a))
      if (r===b) store(report(820,1180,2))
      store(report(390,844,r===a?3:4,r===b))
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
    const colorA=tab.getByRole('checkbox',{name:/方案 A 第 1 条.*浅色 #7b3019.*深色 #ffd8bf.*跟随系统/})
    const colorB=tab.getByRole('checkbox',{name:/方案 B 第 1 条.*深色 #ffbd83/})
    await colorA.press('Space')
    await colorB.press('Space')
    const conflict=tab.getByText(/深色下的文字颜色不同/)
    await conflict.waitFor()
    const save=button('存成新方案')
    assert.ok(await save.isDisabled())
    const runs=(await (await fetch(s.url+'api/state')).json()).pages[0].runs
    const denied=await fetch(s.url+'api/combine',{method:'POST',headers:{origin:new URL(s.url).origin,'content-type':'application/json'},
      body:JSON.stringify({page:0,picks:runs.map((r:any)=>({run:r.id,key:r.sourceKey,indexes:[0]})),readings:['390×844 深色']})})
    assert.equal(denied.status,400)
    assert.match(await denied.text(),/深色下的文字颜色不同/)
    assert.equal(P.pageRuns(x).length,2)
    await tab.setViewportSize({width:320,height:720})
    await tab.emulateMedia({colorScheme:'dark'})
    assert.deepEqual((await auditPage(tab)).map(i=>i.id),[])
    assert.ok(await tab.locator('#mix').evaluate(d=>[d,...d.querySelectorAll('footer,.mix-list,.mix-conflict button')].every(e=>e.scrollWidth<=e.clientWidth+1)))
    assert.doesNotMatch(await tab.locator('.mix-conflict').innerText(),/#7b3019/)
    await button(/移除方案 B.*深色 #ffbd83/).press('Enter')
    await conflict.waitFor({state:'hidden'})
    assert.equal(await colorB.evaluate(el=>el===document.activeElement),true)
    assert.ok(await colorA.isChecked())
    assert.equal(await colorB.isChecked(),false)
    await colorA.uncheck()
    await tab.setViewportSize({width:1120,height:820})
    await tab.emulateMedia({colorScheme:'light'})
    await button('全选方案 A').click()
    await tab.getByRole('checkbox',{name:/方案 B 第 2 条/}).check()
    await tab.getByText(/同一处选了不同的值/).waitFor()
    assert.equal(await save.isDisabled(),true)
    const attempt=(indexes:number[],reading?:string,readings?:unknown)=>fetch(s.url+'api/combine',{method:'POST',headers:{origin:new URL(s.url).origin,'content-type':'application/json'},
      body:JSON.stringify({page:0,picks:runs.map((r:any,i:number)=>({run:r.id,key:r.sourceKey,indexes:i?[1]:indexes})),reading,readings})})
    assert.equal((await attempt([1],'390×844 深色')).status,400)
    assert.equal((await attempt([0],'其他')).status,400)
    for(const selected of [[], ['320×740 浅色','320×740 浅色'],['320×740 深色'],['390×844 深色 第 2 屏']]) {
      assert.equal((await attempt([0],undefined,selected)).status,400)
    }
    assert.equal(P.pageRuns(x).length,2)
    await tab.setViewportSize({width:320,height:720})
    await tab.emulateMedia({colorScheme:'dark'})
    assert.deepEqual((await auditPage(tab)).map(i=>i.id),[])
    assert.ok(await tab.locator('#mix').evaluate(d=>[d,...d.querySelectorAll('footer,.mix-list')].every(e=>e.scrollWidth<=e.clientWidth)))
    await button(/移除方案 A/).click()
    const range=button('阅读复查 4 / 4 组')
    await range.click()
    const dialog=tab.getByRole('dialog',{name:'选择阅读复查范围'})
    assert.deepEqual((await auditPage(tab)).map(i=>i.id),[])
    assert.ok(await dialog.evaluate(d=>[d,...d.querySelectorAll('footer,fieldset,label')].every(e=>e.scrollWidth<=e.clientWidth)))
    const shared=dialog.getByRole('checkbox',{name:/320×740 浅色.*方案 A.*大字有提示.*方案 B.*无提示/})
    const checkAll=dialog.getByRole('checkbox',{name:'全选'})
    assert.ok(await shared.isChecked())
    assert.match(await dialog.locator('fieldset label').first().innerText(),/320×740 浅色/)
    await checkAll.press('Space')
    assert.ok(await button('应用选择').isDisabled())
    await button('只选需确认的组').click()
    assert.ok(await shared.isChecked())
    assert.equal(await dialog.locator('fieldset input:checked').count(),1)
    assert.ok(await checkAll.evaluate((e:HTMLInputElement)=>e.indeterminate))
    await tab.keyboard.press('Escape')
    assert.ok(await range.evaluate(el=>el===document.activeElement))
    await range.click()
    await shared.uncheck()
    await button('应用选择').click()
    await tab.getByText('跳过 1 组需确认的记录').waitFor()
    await button('阅读复查 3 / 4 组').click()
    await shared.check()
    await dialog.getByRole('checkbox',{name:/820×1180/}).uncheck()
    await button('应用选择').click()
    await tab.getByText('包含 1 组需确认的记录').waitFor()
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
    assert.deepEqual(r.changes[0]?.themes,title.themes)
    const exported=await fetch(s.url+'api/export',{method:'POST',headers:{origin:new URL(s.url).origin,'content-type':'application/json'},
      body:JSON.stringify({page:0,run:r.id,copyOnly:true})})
    const {css}=await exported.json() as {css:string}
    const shop=await browser.newPage()
    await shop.goto(url+'/shop')
    await shop.addStyleTag({content:css})
    for(const colorScheme of ['light','dark','light'] as const) {
      await shop.emulateMedia({colorScheme})
      assert.equal(await shop.locator('#title').evaluate(e=>getComputedStyle(e).color),
        colorScheme==='light'?'rgb(123, 48, 25)':'rgb(255, 216, 191)')
    }
    await shop.close()
    assert.deepEqual(r.combination,[{run:a!.id,indexes:[0]},{run:b!.id,indexes:[1]}])
    assert.deepEqual(r.fit?.map(f=>f.size),['390x844','767x900'])
    assert.ok(r.fit?.every(f=>f.shot))
    assert.equal(r.recheck?.error,undefined)
    assert.equal(loadReading(x.case,r.id)?.dark,true)
    assert.equal(loadReading(x.case,r.id)?.tests.length,2)
    assert.deepEqual(readingHistory(readingDir(x.case,r.id)).map(item=>item.key),['390x844-light-p1','320x740-light-p1'])
    assert.equal(r.recheck?.otherReadings?.length,2)
    assert.match(await tab.locator('.rechecked').innerText(),/8\/8/)
    assert.equal(readingHistory(readingDir(x.case,a!.id))[0]!.report.checkedAt,1)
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
    await button('阅读复查 3 / 3 组').waitFor()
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
    await tab.keyboard.press('Escape')
    // 短屏下的长清单独立滚动，最后一行不能被底部操作遮挡。
    const shots=new Map(['normal','large','spacing'].map(mode=>[mode,readFileSync(join(runDir(x.case,r.id),'after.png'))]))
    for(let i=0;i<15;i++) saveReading(readingDir(x.case,r.id),report(400+i,760,Date.now()+i,false,i===0),shots)
    await tab.setViewportSize({width:320,height:480})
    await tab.reload()
    await button(/（组合）/).click()
    await button('挑选改动').click()
    await selected.check()
    await button('阅读复查 18 / 18 组').click()
    const boxes=dialog.locator('fieldset input')
    assert.equal(await boxes.count(),18)
    await boxes.first().focus()
    for(let i=1;i<18;i++) await tab.keyboard.press('Tab')
    assert.ok(await boxes.last().evaluate(e=>e===document.activeElement &&
      e.getBoundingClientRect().bottom<=e.closest('dialog')!.querySelector('footer')!.getBoundingClientRect().top))
    assert.ok(await dialog.evaluate(d=>d.scrollHeight<=d.clientHeight && d.scrollWidth<=d.clientWidth))
    await button('取消').click()
    assert.deepEqual(errors,[])
    await tab.close()
  })
})

test('冲突试色保留所选字号，实测主画面和历史窄屏，键盘确认前不动勾选也不另存',{timeout:90000},async t=>{
  let changed=false
  const site=createServer((_,res)=>{
    res.setHeader('Content-Type','text/html; charset=utf-8')
    res.end(`<!doctype html><html lang="zh" data-theme="light"><title>配送中心</title>
      <style>body{font:16px/1.5 system-ui;padding:18px;color:#222;background:white}
      p{font-size:25px;color:#444}
      [data-theme=dark] body{background:#121212;color:white}
      [data-theme=dark] p{color:#eee}
      @media(max-width:360px){[data-theme=dark] body{background:#343434}}
      </style><main>门店自提<p id="pickup">取件码 ${changed?'7654':'1234'}</p></main></html>`)
  })
  await new Promise<void>(ok=>site.listen(0,'127.0.0.1',ok))
  t.after(()=>site.close())
  const url='http://127.0.0.1:'+(site.address() as {port:number}).port
  const p=P.createProject(url,{agent:'claude',viewport:{width:640,height:480,scale:1},want:'取件提示',pages:['/order']})
  const x=p.pages[0]!
  p.settled=true; x.ready=true; P.pointTo(p,url); writeFileSync(P.designFile(p),'统一风格'); P.saveProject(p)
  const {sha256}=await import('../src/store.ts')
  const [a,b]=[newRun(x.case,'tune'),newRun(x.case,'tune')].sort((l,r)=>l.id.localeCompare(r.id))
  const ink=(dark:string):ResolvedChange=>({...change('color','#303030','#pickup'),label:'取件码',reason:'按设计规范修正文字色',
    from:'rgb(68, 68, 68)',themes:{light:'#303030',dark,source:'data-theme'}})
  a!.changes=[ink('#878787'),{...change('font-size','16px','#pickup'),label:'取件码',reason:'按设计规范修正字号',from:'25px'}]
  b!.changes=[ink('#BDBDBD')]
  await withBrowser(async browser=>{
    const page=await browser.newPage({viewport:p.viewport})
    for(const run of [a!,b!]) {
      await page.goto(url+'/order')
      const dir=runDir(x.case,run.id)
      run.baselineSha=sha256(await page.screenshot({path:join(dir,'before.png')}))
      await page.addStyleTag({content:toCss(run.changes)})
      await page.screenshot({path:join(dir,'after.png')})
      run.status='candidate'
      saveRun(run)
    }
    await page.close()
    const {reading}=await import('../src/pipeline.ts')
    await reading(x.case,a!.id,{size:{width:320,height:740},dark:false})
    await reading(x.case,a!.id,{size:{width:390,height:844},dark:false})
    const s=await studio(p.id,0)
    t.after(()=>s.close())
    const runs=(await (await fetch(s.url+'api/state')).json()).pages[0].runs
    const picks=runs.map((r:any)=>({run:r.id,key:r.sourceKey,indexes:r.id===a!.id?[0,1]:[0]}))
    const post=(name:string,items=picks)=>fetch(s.url+'api/'+name,{method:'POST',headers:{origin:new URL(s.url).origin,'content-type':'application/json'},
      body:JSON.stringify({page:0,picks:items})})
    assert.equal((await (await post('combination')).json()).compareInk,true)
    assert.equal((await post('compareInk',picks.slice(0,1))).status,400)
    assert.equal((await post('compareInk',[{...picks[0],key:'expired'},picks[1]])).status,400)
    const tab=await browser.newPage({viewport:{width:1120,height:840}})
    const errors:string[]=[]
    tab.on('pageerror',e=>errors.push(e.message))
    await tab.goto(s.url)
    const button=(name:string|RegExp)=>tab.getByRole('button',{name,exact:typeof name==='string'})
    await button('挑选改动').click()
    await button('全选方案 A').click()
    const other=tab.getByRole('checkbox',{name:/方案 B 第 1 条/})
    await other.press('Space')
    const trial=button('实测两版对比度')
    await trial.press('Enter')
    await tab.getByText(/正在实测 640×480/).waitFor()
    await tab.keyboard.press('Escape')
    await trial.waitFor()
    assert.ok(await trial.evaluate(el=>el===document.activeElement))
    assert.equal(await tab.locator('#mix .mix-item input:checked').count(),3)
    const response=tab.waitForResponse(r=>r.url().endsWith('/api/compareInk'))
    await trial.press('Enter')
    const dialog=tab.getByRole('dialog',{name:'对比两版文字色'})
    const stream=await (await response).text()
    assert.doesNotMatch(stream,/取件码|1234|#pickup|selector|<html|base64/)
    await dialog.getByText(/建议保留方案 B/).waitFor()
    const narrow=dialog.getByRole('row').filter({hasText:/320×740.*页面深色/})
    assert.match(await narrow.innerText(),/#878787[\s\S]*低于 4.5:1[\s\S]*#BDBDBD[\s\S]*达标/)
    assert.equal(await dialog.getByRole('row').count(),7)
    assert.match(await dialog.locator('tbody tr').first().innerText(),/320×740[\s\S]*页面深色/)
    await dialog.getByRole('button',{name:'返回'}).press('Tab')
    assert.ok(await dialog.getByRole('region',{name:'逐项实测结果'}).evaluate(el=>el===document.activeElement))
    assert.equal(P.pageRuns(x).length,2)
    assert.equal(await tab.locator('#mix .mix-item input:checked').count(),3)
    await tab.setViewportSize({width:320,height:720})
    await tab.emulateMedia({colorScheme:'dark'})
    assert.deepEqual((await auditPage(tab)).map(i=>i.id),[])
    assert.ok(await dialog.evaluate(d=>[d,...d.querySelectorAll('footer,table')].every(e=>e.scrollWidth<=e.clientWidth+1)))
    const view=narrow.getByRole('button',{name:/补看局部/})
    const detail=tab.locator('#inkPhotos')
    const aborted=tab.waitForEvent('requestfailed',r=>r.url().endsWith('/api/inkDetail'))
    const loading=tab.waitForRequest(r=>r.url().endsWith('/api/inkDetail'))
    await view.press('Enter')
    await loading
    await detail.getByRole('button',{name:'停止并返回'}).press('Enter')
    await aborted
    assert.ok(await view.evaluate(x=>x===document.activeElement))
    await view.press('Enter')
    await detail.locator('img').last().waitFor()
    assert.equal(await detail.locator('img').count(),2)
    assert.match(await detail.innerText(),/320×740.*页面深色/)
    assert.deepEqual((await auditPage(tab)).map(i=>i.id),[])
    await tab.keyboard.press('Escape')
    await dialog.getByRole('button',{name:'保留方案 B 的文字色'}).press('Enter')
    assert.equal(await tab.locator('#mix .mix-item input:checked').count(),2)
    assert.ok(await other.isChecked())
    assert.ok(await tab.getByRole('checkbox',{name:/方案 A 第 2 条/}).isChecked())
    assert.ok(await other.evaluate(el=>el===document.activeElement))
    assert.deepEqual(errors,[])
    await tab.close()
    changed=true
    const stale=await (await post('compareInk')).text()
    assert.match(stale,/原页面已变化/)
    assert.doesNotMatch(stale,/recommend|7654/)
    changed=false
    // 服务端已接收选择，试算还未结束时更新来源，已返回的数值不能形成建议。
    const pending=await post('compareInk')
    assert.equal(pending.status,200)
    const latest=loadRun(x.case,b!.id)
    latest.changes=[ink('#CCCCCC')]
    saveRun(latest)
    const outdated=await pending.text()
    assert.match(outdated,/方案或检查记录已变化/)
    assert.doesNotMatch(outdated,/recommend|"done":true/)
    assert.equal(P.pageRuns(x).length,2)
  })
})

test('系统配色比较会复核 currentColor 影响的标签，无法测量、全达标或全不达标时不代选',async()=>{
  const {caseDir,saveCase}=await import('../src/store.ts')
  const {compareCombinationInk}=await import('../src/pipeline.ts')
  const id='mix-badge',dir=caseDir(id)
  mkdirSync(dir,{recursive:true})
  saveCase({id,title:'取件',source:{kind:'html',path:'source.html'},viewport:{width:640,height:480,scale:1},locked:[],platform:'web'},dir)
  writeFileSync(join(dir,'source.html'),`<!doctype html><html lang="zh"><title>取件</title><style>
    body{background:white;color:#111;font:16px/1.5 system-ui}
    span{background:currentColor}em{color:white}
    @media(prefers-color-scheme:dark){
      body{background:#121212;color:#eee}
      @media(max-width:400px){em{color:#222}}
      @media(min-width:401px){em{color:#000}}
      @media(max-width:330px){p{background:linear-gradient(#333,#000)}}
    }</style><p id="code">取件码 <span><em>尚未取件</em></span></p></html>`)
  const a=newRun(id,'tune'),b=newRun(id,'tune')
  a.status=b.status='candidate'
  a.fit=[{size:'390x844',shot:true,findings:[]}]
  const ink=(dark:string)=>({...change('color','#222222','#code'),themes:{light:'#222222',dark}})
  async function trial(left:string,right:string,unknown=false){
    a.changes=[ink(left)]
    b.changes=[ink(right)]
    const {trial}=combinationPlan(id,[a,b],[pick(a,0),pick(b,0)],()=>undefined)
    assert.ok(trial)
    const rows:any[]=[]
    const readings=[{width:390,height:844,screen:1,dark:true}]
    if (unknown) readings.push({width:320,height:740,screen:1,dark:false})
    const summary=await compareCombinationInk(id,trial,readings,()=>({width:390,height:844}),r=>rows.push(r),()=>false,undefined,{samples:unknown})
    return {summary,rows:rows.filter(x=>!x.testing)}
  }
  const {summary,rows}=await trial('#878787','#BDBDBD')
  assert.equal(summary.count,4)
  assert.equal(summary.recommend,'b')
  assert.equal(summary.passA,false)
  assert.equal(summary.passB,true)
  const small=rows.find(r=>r.width===390 && r.dark)
  assert.equal(small.count,2)
  assert.equal(small.a.related,true)
  assert.equal(small.a.text,'#222222')
  assert.equal(small.a.background,'#878787')
  assert.equal(small.a.pass,false)
  assert.equal(rows.find(r=>r.width===640 && r.dark).a.pass,true)
  assert.doesNotMatch(JSON.stringify(rows),/取件|#code|selector/)
  const incomplete=await trial('#878787','#BDBDBD',true)
  assert.equal(incomplete.summary.complete,false)
  assert.equal(incomplete.summary.recommend,undefined)
  assert.ok(incomplete.rows.some(x=>x.error && x.width===320 && x.dark))
  assert.ok(incomplete.summary.samples)
  assert.equal(incomplete.summary.samples.length,incomplete.rows.length)
  incomplete.summary.samples.forEach((places,i)=>{
    if (incomplete.rows[i].error) assert.deepEqual(places,[])
    else assert.deepEqual(places.map(p=>p.versions.length),[2,2])
  })
  assert.doesNotMatch(JSON.stringify(incomplete.rows),/png|samples|取件|#code/)
  for (const [left,right,pass] of [['#888888','#777777',false],['#CCCCCC','#DDDDDD',true]] as const) {
    const {summary}=await trial(left,right)
    assert.equal(summary.complete,true)
    assert.equal(summary.passA,pass)
    assert.equal(summary.passB,pass)
    assert.equal(summary.recommend,undefined)
  }
})

const paletteSpec='---\nname: Pickup\ncolors:\n  receipt: "#303030"\n  night: "#9F9F9F"\n  paler: "#A0A0A0"\n  alternate: "#9A9A9A"\n---\n# Pickup'

for (const [scenario,title] of Object.entries({
  single:'两版都不够清晰时逐屏实测第三种规范色，可多看几组，保留字号，过期建议无法另存',
  badge:'关联标签对比度差一点达标，排除首选色后逐屏复测下一档，支持查看排除证据和另存',
  tie:'规范色色差并列时逐组实测，键盘切换逐屏结果，只保存手选的第二组'
})) test(title,{timeout:150000},async t=>{
  const badge=scenario==='badge',tie=scenario==='tie'
  const spec=tie?paletteSpec.replace('#9F9F9F','#B793B1').replace('#A0A0A0','#8DA77D'):paletteSpec
  let visits=0,changed=false,styled=false,lightPanel=false
  const site=createServer((req,res)=>{
    if (req.url==='/order') visits++
    res.setHeader('Content-Type','text/html; charset=utf-8')
    res.end(`<!doctype html><html lang="zh" data-theme="light"><title>快递站</title>
      <style>body{font:16px/1.5 system-ui;color:#222;background:white}
      p{font-size:25px;color:#444}
      [data-theme=dark] body{background:#121212;color:white}
      [data-theme=dark] p{color:#eee}
      span{background:currentColor}em{color:white;font:16px system-ui}
      [data-theme=dark] em{color:#111}
      ${styled?'html:has(head style:nth-of-type(2)) #pickup{letter-spacing:2px}':''}
      @media(max-width:400px){[data-theme=light] body{background:${lightPanel?'#989898':'white'}}
        [data-theme=dark] body{background:${changed?"#353535":"#343434"}}[data-theme=dark] em{color:#373737}}
      </style><main>自提服务<p id="pickup">取件码 102458${badge?' <span><em>尚未取件</em></span>':''}</p></main></html>`)
  })
  await new Promise<void>(ok=>site.listen(0,'127.0.0.1',ok))
  t.after(()=>site.close())
  const url='http://127.0.0.1:'+(site.address() as {port:number}).port
  const p=P.createProject(url,{agent:'claude',viewport:{width:640,height:480,scale:1},want:'改善取件码',pages:['/order']})
  const x=p.pages[0]!
  p.settled=true; x.ready=true; P.pointTo(p,url); writeFileSync(P.designFile(p),spec); P.saveProject(p)
  const {sha256}=await import('../src/store.ts')
  const [a,b]=[newRun(x.case,'tune'),newRun(x.case,'tune')].sort((l,r)=>l.id.localeCompare(r.id))
  const ink=(dark:string):ResolvedChange=>({...change('color','#303030','#pickup'),label:'取件码',from:'rgb(68, 68, 68)',
    themes:{light:'#303030',dark,source:'data-theme'}})
  a.changes=[ink('#909090'),{...change('font-size','16px','#pickup'),from:'25px',label:'取件码'}]
  b.changes=[ink('#949494')]
  b.fit=[{size:'390x844',shot:true,findings:[]}]
  await withBrowser(async browser=>{
    const page=await browser.newPage({viewport:p.viewport})
    for(const run of [a,b]) {
      await page.goto(url+'/order')
      const dir=runDir(x.case,run.id)
      run.baselineSha=sha256(await page.screenshot({path:join(dir,'before.png')}))
      await page.addStyleTag({content:toCss(run.changes)})
      await page.screenshot({path:join(dir,'after.png')})
      run.status='candidate'
      saveRun(run)
    }
    await page.close()
    const tool=await studio(p.id,0)
    t.after(()=>tool.close())
    const tab=await browser.newPage({viewport:{width:1080,height:860}})
    tab.setDefaultTimeout(15000)
    const errors:string[]=[]
    tab.on('pageerror',e=>errors.push(e.message))
    await tab.goto(tool.url)
    const button=(name:string)=>tab.getByRole('button',{name,exact:true})
    await button('挑选改动').click()
    await button('全选方案 A').click()
    await tab.getByRole('checkbox',{name:/方案 B 第 1 条/}).press('Space')
    const photos=tab.getByRole('checkbox',{name:'附上文字局部图'})
    assert.equal(await photos.isChecked({timeout:3000}),false)
    if (tie || badge) await photos.press('Space')
    const response=tab.waitForResponse(r=>r.url().endsWith('/api/compareInk'))
    await button('实测两版对比度').press('Enter')
    const reply=await response
    const stream=await reply.text()
    assert.doesNotMatch(stream,/取件码|102458|尚未取件|#pickup|selector|<html|base64|originals|capture/)
    const result=JSON.parse(stream.trim().split('\n').at(-1)!)
    assert.equal(result.passA,false,stream)
    assert.equal(result.passB,false)
    const proposal=tie?result.alternatives?.[1]:result.proposal
    const comparedAt=visits
    assert.deepEqual(proposal?.themes,{light:'#303030',dark:tie?'#8DA77D':badge?'#A0A0A0':'#9F9F9F',source:'data-theme'})
    if (badge) {
      assert.equal(result.paletteSearch.attempts,2)
      assert.deepEqual(result.paletteSearch.excluded,[{index:3,value:'#9F9F9F',score:{
        text:'#373737',background:'#9F9F9F',minimum:4.5,ratio:'4.49:1',related:true,pass:false
      }}])
    }
    assert.equal(proposal.rows.length,4)
    assert.ok(proposal.rows.every((r:any)=>r.pass))
    const dialog=tab.locator('#mixInk')
    const radios=dialog.getByRole('radio'),firstRow=dialog.locator('tbody tr').first()
    if (tie || badge) {
      const samples=result.samples
      assert.equal(samples.length,4)
      assert.ok(samples.every((frame:any[])=>frame[0].versions.length===(badge?3:4)))
      if (badge) assert.equal(samples[1][0].versions[2].text,'#A0A0A0')
      const dark=samples[3]
      assert.equal(dark.length,badge?2:1)
      assert.equal(dark[0].related,false)
      assert.deepEqual(dark[0].versions.map((x:any)=>x.text),['#909090','#949494',...tie?['#B793B1','#8DA77D']:['#A0A0A0']])
      assert.equal(new Set(result.sampleImages).size,result.sampleImages.length)
      assert.ok(result.sampleGaps.every((x:any[])=>x.length===0))
      const pictures=dark[0].versions.map((x:any)=>PNG.sync.read(Buffer.from(result.sampleImages[x.image],'base64')))
      assert.ok(pictures.every((x:PNG)=>x.width===pictures[0].width && x.width<390 && x.height===pictures[0].height && x.height<150))
      assert.equal(new Set(dark[0].versions.map((x:any)=>x.image)).size,pictures.length)
      assert.deepEqual([...pictures[0].data.slice(0,3)],[52,52,52])
      if (badge) {
        assert.equal(dark[1].related,true)
        assert.deepEqual(dark[1].versions.map((x:any)=>x.background),['#909090','#949494','#A0A0A0'])
        assert.ok(dark[1].mark.left>dark[0].mark.left)
        assert.deepEqual(dark[1].versions.map((x:any)=>x.image),dark[0].versions.map((x:any)=>x.image))
      }
      const view=firstRow.getByRole('button',{name:/看局部/})
      await view.press('Enter')
      const detail=tab.getByRole('dialog',{name:'文字局部对照'})
      assert.match(await detail.innerText(),/390×844.*页面深色/)
      assert.equal(await detail.locator('img').count(),pictures.length)
      assert.ok((await detail.locator('img').last().getAttribute('src'))?.endsWith(result.sampleImages[dark[0].versions.at(-1).image]))
      if (badge) {
        await detail.getByRole('button',{name:'关联文字'}).press('Enter')
        assert.match(await detail.innerText(),/#373737[\s\S]*4.55:1/)
      }
      assert.deepEqual((await auditPage(tab)).map(i=>i.id),[])
      await tab.keyboard.press('Escape')
      assert.ok(await view.evaluate(x=>x===document.activeElement))
    } else {
      assert.equal(result.sampleImages,undefined)
      assert.equal(result.samples,undefined)
      assert.doesNotMatch(stream,/"png"/)
      assert.ok(result.detailKey)
      await dialog.getByText(/两版都有未达标/).waitFor()
      const view=firstRow.getByRole('button',{name:/补看局部.*390×844.*页面深色/})
      const response=tab.waitForResponse(r=>r.url().endsWith('/api/inkDetail'))
      await view.press('Enter')
      const more=await response
      const body=more.request().postDataJSON()
      assert.equal(body.index,3)
      assert.equal(body.detailKey,result.detailKey)
      const text=await more.text()
      assert.doesNotMatch(text,/取件码|102458|#pickup|selector|originals|capture/)
      const detail=JSON.parse(text)
      assert.equal(detail.done,true,text.slice(0,120))
      assert.equal(detail.samples.length,1)
      assert.equal(detail.sampleImages.length,3)
      assert.deepEqual(detail.samples[0][0].versions.map((x:any)=>x.text),['#909090','#949494','#9F9F9F'])
      const photos=tab.locator('#inkPhotos')
      await photos.locator('img').last().waitFor()
      assert.match(await photos.innerText(),/390×844.*页面深色/)
      await tab.keyboard.press('Escape')
      assert.ok(await firstRow.locator('button').evaluate(x=>x===document.activeElement))
      await firstRow.locator('button').press('Enter')
      await photos.locator('img').last().waitFor()
      await tab.keyboard.press('Escape')
      await button('查看此处').press('Enter')
      assert.match(await photos.innerText(),/规范色 · 最低余量[\s\S]*4.7:1/)
      await tab.keyboard.press('Escape')
      assert.equal(visits,comparedAt+1)
      const fetchDetail=(extra:object)=>fetch(tool.url+'api/inkDetail',{method:'POST',
        headers:{origin:new URL(tool.url).origin,'content-type':'application/json'},body:JSON.stringify({...body,...extra})})
      for (const extra of [{index:-1},{index:4},{index:1.5},{detailKey:proposal.key},{picks:[]}])
        assert.equal((await fetchDetail(extra)).status,400)
      writeFileSync(P.designFile(p),spec+' changed')
      assert.equal((await fetchDetail({})).status,400)
      writeFileSync(P.designFile(p),spec)
      P.pointTo(p,url+'/new')
      assert.equal((await fetchDetail({})).status,400)
      P.pointTo(p,url)
      assert.equal(visits,comparedAt+1)
      changed=true
      const stale=await (await fetchDetail({})).json()
      assert.match(stale.error,/重新比较/)
      assert.equal(stale.sampleImages,undefined)
      changed=false
      // 原图未变，只有打上交付 CSS 时字距变化，即使比值相同也不能借用旧记录。
      styled=true
      const moved=await (await fetchDetail({})).json()
      assert.match(moved.error,/重新比较/)
      assert.equal(moved.sampleImages,undefined)
      styled=false
      assert.equal(visits,comparedAt+3)
      // 同一帧退出并打开另一行，上一轮排队的 close 事件不能取消新请求。
      await firstRow.locator('button').press('Enter')
      await photos.locator('img').last().waitFor()
      const next=dialog.locator('tbody tr').nth(1).locator('button')
      await next.evaluate(button=>{
        document.querySelector<HTMLDialogElement>('#inkPhotos')!.close()
        if (button instanceof HTMLButtonElement) button.click()
      })
      await photos.locator('img').last().waitFor()
      assert.match(await photos.innerText(),/640×480.*页面浅色/)
      await tab.keyboard.press('Escape')
      assert.equal(visits,comparedAt+4)
      assert.equal(await firstRow.locator('button').innerText(),'补看局部')
      assert.equal(await next.innerText(),'再看局部')
      assert.ok(await next.evaluate(x=>x===document.activeElement))
    }
    if (tie) {
      assert.equal(result.proposal,undefined)
      assert.equal(result.paletteSearch.tied,2)
      assert.equal(result.paletteSearch.attempts,2)
      assert.notEqual(result.alternatives[0].key,proposal.key)
      assert.deepEqual(result.alternatives.map((o:any)=>o.margin),[{index:3,percent:3},{index:3,percent:4.8}])
      await dialog.getByText(/色差并列/).first().waitFor()
      assert.equal(await radios.count(),2)
      assert.equal(await dialog.locator(':checked').count(),0)
      assert.equal(await dialog.getByRole('radio',{name:/8DA77D.*余量优先.*4.8%/}).count(),1)
      assert.equal(await dialog.getByRole('button',{name:/定位最低余量/}).count(),0)
      assert.equal(await firstRow.locator('td').count(),2)
      assert.ok(await button('试用规范色').isDisabled())
      await radios.first().press('Space')
      assert.match(await firstRow.innerText(),/#B793B1[\s\S]*4.63:1/)
      await radios.first().press('ArrowDown')
      assert.ok(await radios.last().isChecked())
      assert.equal(await firstRow.locator('td').count(),3)
      assert.doesNotMatch(await firstRow.innerText(),/#B793B1/)
      await dialog.getByRole('button',{name:/定位最低余量/}).press('Enter')
      assert.ok(await firstRow.locator('td').last().evaluate(cell=>cell===document.activeElement))
      assert.match(await firstRow.locator('td').last().innerText(),/最低余量/)
      assert.ok(await radios.last().isChecked())
    } else await dialog.getByText(/两版都有未达标/).waitFor()
    const score=await firstRow.locator('td').last().innerText()
    assert.match(score,tie?/#8DA77D[\s\S]*4.71:1/:badge?/关联文字[\s\S]*#A0A0A0[\s\S]*4.55:1/:/#9F9F9F[\s\S]*4.7:1/)
    if (badge) {
      assert.equal(proposal.margin.index,3)
      await dialog.getByRole('button',{name:/定位最低余量.*关联文字/}).press('Enter')
      assert.ok(await firstRow.locator('td').last().evaluate(cell=>cell===document.activeElement))
      await button('查看此处').press('Enter')
      assert.match(await tab.locator('#inkPhotos').innerText(),/关联文字[\s\S]*规范色 · 最低余量[\s\S]*4.55:1/)
      await tab.keyboard.press('Escape')
      assert.equal(visits,comparedAt)
      await dialog.getByText('为什么排除 1 个候选色').press('Enter')
      assert.match(await dialog.locator('details').innerText(),/#9F9F9F[\s\S]*390×844.*页面深色[\s\S]*关联文字[\s\S]*#373737[\s\S]*4.49:1[\s\S]*4.5:1/)
    } else assert.equal(await dialog.locator('details').count(),0)
    assert.deepEqual((await auditPage(tab)).map(i=>i.id),[])
    assert.equal(P.pageRuns(x).length,2)
    const body=reply.request().postDataJSON()
    const submit=(token:string)=>fetch(tool.url+'api/combine',{method:'POST',headers:{origin:new URL(tool.url).origin,'content-type':'application/json'},
      body:JSON.stringify({...body,ink:token})})
    assert.equal((await submit('#9F9F9F')).status,400)
    writeFileSync(P.designFile(p),spec.replace(proposal.themes.dark,'#FFFFFF'))
    assert.equal((await submit(proposal.key)).status,400)
    writeFileSync(P.designFile(p),spec)
    await tab.setViewportSize({width:320,height:720})
    await tab.emulateMedia({colorScheme:'dark'})
    if (tie || badge) {
      await firstRow.getByRole('button',{name:/看局部/}).press('Enter')
      const detail=tab.getByRole('dialog',{name:'文字局部对照'})
      assert.deepEqual((await auditPage(tab)).map(i=>i.id),[])
      assert.ok(await detail.evaluate(d=>d.scrollWidth<=d.clientWidth+1))
      assert.ok(await detail.locator('img').evaluateAll(imgs=>imgs.every(i=>i instanceof HTMLImageElement && i.clientWidth<=i.naturalWidth)))
      if (tie) {
        await detail.getByRole('button',{name:'选第 1 组'}).press('Enter')
        assert.ok(await radios.first().isChecked())
        assert.ok(await radios.first().evaluate(x=>x===document.activeElement))
        assert.match(await firstRow.innerText(),/#B793B1[\s\S]*4.63:1/)
        await tab.keyboard.press('ArrowDown')
        assert.ok(await radios.last().isChecked())
      } else await detail.getByRole('button',{name:'返回比较表'}).press('Enter')
      await tab.locator('#inkPhotos img').first().waitFor({state:'detached'})
      assert.equal(visits,comparedAt)
    }
    assert.deepEqual((await auditPage(tab)).map(i=>i.id),[])
    assert.ok(await dialog.evaluate(d=>[d,...d.querySelectorAll('footer,table')].every(e=>e.scrollWidth<=e.clientWidth+1)))
    await button('试用规范色').press('Enter')
    const save=button('存成新方案')
    await button('撤销试用').waitFor()
    await tab.locator('#mixInk section').waitFor({state:'detached'})
    assert.ok(await save.isEnabled())
    assert.equal(P.pageRuns(x).length,2)
    assert.ok(await tab.getByRole('checkbox',{name:/方案 A 第 2 条/}).isChecked())
    if (scenario==='single') {
      await button('撤销试用').press('Enter')
      await button('实测两版对比度').waitFor()
      assert.ok(await save.isDisabled())
      assert.equal(await tab.locator('#mix .mix-item input:checked').count(),3)
      // 两组的首行深色对比度不同，但最接近门槛的都是浅色窄屏，不能只凭首行推荐。
      lightPanel=true
      await tab.getByRole('checkbox',{name:/多比较几组规范色/}).check()
      await button('实测两版对比度').press('Enter')
      await radios.last().waitFor({timeout:60000})
      assert.equal(await radios.count(),2)
      assert.ok(await button('试用规范色').isDisabled())
      assert.equal(await dialog.getByRole('radio',{name:/最低余量 1.6%.*390×844.*页面浅色/}).count(),2)
      assert.doesNotMatch(await dialog.locator('fieldset').innerText(),/余量优先/)
      await firstRow.getByRole('button',{name:/补看局部/}).press('Enter')
      await tab.locator('#inkPhotos').getByRole('button',{name:'选第 2 组'}).press('Enter')
      assert.ok(await radios.last().isChecked())
      assert.ok(await radios.last().evaluate(x=>x===document.activeElement))
      await dialog.getByRole('button',{name:/定位最低余量.*4.57:1/}).press('Enter')
      const lightRow=dialog.getByRole('row').filter({hasText:/390×844.*页面浅色/})
      assert.ok(await lightRow.locator('td').last().evaluate(cell=>cell===document.activeElement))
      assert.ok(await radios.last().isChecked())
      await radios.first().press('Space')
      await button('试用规范色').press('Enter')
      await button('撤销试用').waitFor()
    }
    const saved=tab.waitForResponse(r=>r.url().endsWith('/api/combine'))
    await save.press('Enter')
    const accepted=await saved
    assert.equal(accepted.status(),200,await accepted.text())
    while (tool.busy()) await new Promise(ok=>setTimeout(ok,100))
    const state=await (await fetch(tool.url+'api/state')).json()
    assert.equal(state.error,null)
    const fixed=loadRun(x.case,state.done.fixed)
    assert.equal(fixed.status,'candidate',JSON.stringify(fixed.findings))
    assert.equal(fixed.designSha,sha256(spec))
    assert.ok(fixed.designAudit)
    assert.deepEqual(fixed.changes.find(c=>c.property==='color')?.themes,proposal.themes)
    assert.equal(fixed.changes.find(c=>c.property==='font-size')?.value,'16px')
    assert.ok(fixed.fit?.some(f=>f.size==='390x844' && f.shot))
    assert.deepEqual(loadRun(x.case,a.id).changes,a.changes)
    assert.deepEqual(loadRun(x.case,b.id).changes,b.changes)
    assert.deepEqual(errors,[])
    await tab.close()
  })
})

test('两版单色没有通用解时按系统试色，组件指定色、未知标注和关联背景均限制推荐',async()=>{
  const {caseDir,saveCase}=await import('../src/store.ts')
  const {compareCombinationInk}=await import('../src/pipeline.ts')
  const id='palette-check',dir=caseDir(id)
  mkdirSync(dir,{recursive:true})
  saveCase({id,title:'入住',source:{kind:'html',path:'source.html'},viewport:{width:390,height:740,scale:1},locked:[],platform:'web'},dir)
  const spec='---\nname: Queue\ncolors:\n  ink: "#737373"\n  alternative: "#808080"\ncomponents:\n  receipt:\n    textColor: "{colors.ink}"\n---\n# Queue'
  const a=newRun(id,'tune'),b=newRun(id,'tune')
  a.status=b.status='candidate'
  a.changes=[change('color','#777777','#time')]
  b.changes=[change('color','#797979','#time')]
  const compare=async(component:string,other=false,reverse=false)=>{
    writeFileSync(join(dir,'source.html'),`<!doctype html><html lang="zh"><title>入住</title>
      <style>body{color:#444;background:white;font:16px/1.6 system-ui}
      @media(prefers-color-scheme:dark){body{color:white;background:#121212}}
      span{background:currentColor}em{color:white}</style>
      <p id="time" ${component?'data-design-component="'+component+'"':''}>入住时间 15:00 ${other?'<span><em>已确认</em></span>':''}</p></html>`)
    const picks=[pick(a,0),pick(b,0)]
    const {trial}=combinationPlan(id,[a,b],reverse?picks.reverse():picks,()=>undefined)
    assert.ok(trial)
    const events:any[]=[]
    const result=await compareCombinationInk(id,trial,[],()=>undefined,e=>events.push(e),()=>false,spec)
    assert.equal(result.complete,true)
    assert.equal(result.passA || result.passB,false)
    if (other) {
      assert.equal(result.paletteSearch?.stop,'exhausted')
      assert.deepEqual(result.paletteSearch?.excluded.map(x=>x.value),['#808080'])
    }
    return {proposal:result.proposal,replayed:events.some(x=>x.checkingPalette)}
  }
  const ok=await compare('')
  assert.deepEqual(ok.proposal?.themes,{light:'#737373',dark:'#808080'})
  assert.deepEqual((await compare('',false,true)).proposal?.themes,ok.proposal?.themes)
  for (const component of ['receipt','unknown']) assert.deepEqual(await compare(component),{proposal:undefined,replayed:false})
  assert.deepEqual(await compare('',true),{proposal:undefined,replayed:true})
})

test('关联文字始终未达标时只实测六组不同的候选色，允许中途停止',async()=>{
  const {caseDir,saveCase}=await import('../src/store.ts')
  const {compareCombinationInk}=await import('../src/pipeline.ts')
  const id='palette-limit',dir=caseDir(id)
  mkdirSync(dir,{recursive:true})
  saveCase({id,title:'状态',source:{kind:'html',path:'source.html'},viewport:{width:390,height:740,scale:1},locked:[],platform:'web'},dir)
  writeFileSync(join(dir,'source.html'),`<!doctype html><html lang="zh"><title>自提</title>
    <style>body{background:#343434;color:white;font:16px/1.6 system-ui}span{background:currentColor}em{color:white}</style>
    <p id="status">自提 <span><em>已确认</em></span></p></html>`)
  const colors=['9D','9E','9F','A0','A1','A2','A3'].map(x=>'#'+x.repeat(3))
  const spec=['---','name: Pickup','colors:',...colors.map((v,i)=>'  ink'+i+': "'+v+'"'),'---','# Pickup'].join('\n')
  const a=newRun(id,'tune'),b=newRun(id,'tune')
  a.status=b.status='candidate'
  a.changes=[change('color','#909090','#status')]
  b.changes=[change('color','#949494','#status')]
  const {trial}=combinationPlan(id,[a,b],[pick(a,0),pick(b,0)],()=>undefined)
  assert.ok(trial)
  const result=await compareCombinationInk(id,trial,[],()=>undefined,()=>{},()=>false,spec)
  assert.equal(result.proposal,undefined)
  assert.equal(result.paletteSearch?.stop,'limit')
  assert.equal(result.paletteSearch?.attempts,6)
  assert.deepEqual(result.paletteSearch.excluded.map(x=>x.value),colors.slice(0,6))
  assert.ok(result.paletteSearch.excluded.every(x=>x.score.related && !x.score.pass))
  let cancel=false
  await assert.rejects(compareCombinationInk(id,trial,[],()=>undefined,row=>{
    if ((row as {attempt?:number}).attempt===2) cancel=true
  },()=>cancel,spec),/已停止/)
  // 去掉会跟着取件码变色的标签后，七种候选都达标。另存不应重放用户未选的后几组。
  writeFileSync(join(dir,'source.html'),`<!doctype html><html lang="zh"><title>自提</title>
    <style>body{background:#343434;color:white;font:16px/1.6 system-ui}</style><p id="status">自提</p></html>`)
  const compare=(confirmThrough?:number)=>compareCombinationInk(id,trial,[],()=>undefined,()=>{},()=>false,spec,{more:true,confirmThrough})
  const three=await compare()
  assert.equal(three.paletteSearch?.attempts,3)
  assert.deepEqual(three.alternatives?.map(x=>x.value),colors.slice(0,3))
  const one=await compare(1)
  assert.equal(one.paletteSearch?.attempts,1)
  assert.deepEqual(one.proposal,three.alternatives![0])
})

test('规范色最低余量换到另一个同类标签，按实际位置补图并复用，切换规范色不串图',{timeout:60000},async t=>{
  let visits=0
  const site=createServer((req,res)=>{
    if (req.url==='/ticket') visits++
    res.setHeader('Content-Type','text/html; charset=utf-8')
    res.end(`<!doctype html><html lang="zh"><title>入场凭证</title>
      <style>body{background:white;font:16px/1.5 system-ui;padding:25px}
      #ticket{color:#555}span{display:block;padding:16px 22px;margin-top:16px}
      #private-deadline{background:black;margin-top:90px}</style>
      <main>周末展览<p id="ticket">电子票<span>凭码入场</span><span id="private-deadline">截止入场 16:30</span></p></main></html>`)
  })
  await new Promise<void>(ok=>site.listen(0,'127.0.0.1',ok))
  t.after(()=>site.close())
  const url='http://127.0.0.1:'+(site.address() as {port:number}).port
  const p=P.createProject(url,{agent:'claude',viewport:{width:390,height:640,scale:1},want:'票务文字',pages:['/ticket']})
  const x=p.pages[0]!
  p.settled=true; x.ready=true; P.pointTo(p,url); P.saveProject(p)
  writeFileSync(P.designFile(p),'---\nname: Ticket\ncolors:\n  primary: "#767676"\n  secondary: "#757575"\n---\n# Ticket')
  await withBrowser(async browser=>{
    const page=await browser.newPage({viewport:p.viewport})
    for (const value of ['#797979','#7B7B7B']) {
      const run=newRun(x.case,'tune'),dir=runDir(x.case,run.id)
      run.changes=[{...change('color',value,'#ticket'),label:'电子票',from:'rgb(85, 85, 85)'}]
      await page.goto(url+'/ticket')
      await page.screenshot({path:join(dir,'before.png')})
      await page.addStyleTag({content:toCss(run.changes)})
      await page.screenshot({path:join(dir,'after.png')})
      run.status='candidate'
      saveRun(run)
    }
    await page.close()
    const tool=await studio(p.id,0)
    t.after(()=>tool.close())
    const tab=await browser.newPage({viewport:{width:1080,height:940}})
    tab.setDefaultTimeout(12000)
    const errors:string[]=[]
    tab.on('pageerror',e=>errors.push(e.message))
    await tab.goto(tool.url)
    const button=(name:string)=>tab.getByRole('button',{name,exact:true})
    await button('挑选改动').click()
    await button('全选方案 A').click()
    await tab.getByRole('checkbox',{name:/方案 B 第 1 条/}).press('Space')
    for (const name of ['多比较几组规范色','附上文字局部图']) await tab.getByRole('checkbox',{name}).check()
    const response=tab.waitForResponse(r=>r.url().endsWith('/api/compareInk'))
    await button('实测两版对比度').press('Enter')
    const stream=await (await response).text()
    assert.doesNotMatch(stream,/selector|private-deadline|#ticket|截止入场/)
    const result=JSON.parse(stream.trim().split('\n').at(-1)!)
    assert.deepEqual(result.alternatives.map((o:any)=>o.value),['#767676','#757575'])
    assert.equal(result.alternatives[1].rows[0].background,'#000000')
    assert.equal(result.samples[0][1].versions[3].background,'#FFFFFF')
    assert.ok(result.detailKey)
    const compared=visits,dialog=tab.locator('#mixInk'),radios=dialog.getByRole('radio'),photos=tab.locator('#inkPhotos')
    await radios.first().press('Space')
    await button('查看此处').press('Enter')
    assert.match(await photos.innerText(),/规范色 1 · 最低余量/)
    await tab.keyboard.press('Escape')
    assert.equal(visits,compared)
    await radios.last().press('Space')
    const request=tab.waitForResponse(r=>r.url().endsWith('/api/inkDetail'))
    await button('补看此处').press('Enter')
    const reply=await request
    assert.equal(reply.request().postDataJSON().index,0)
    const text=await reply.text()
    assert.doesNotMatch(text,/selector|private-deadline|#ticket|截止入场/)
    const detail=JSON.parse(text)
    const exact=detail.samples[0].find((place:any)=>place.lowest?.includes(1))
    assert.equal(exact.versions[3].background,'#000000')
    assert.equal(exact.versions[3].ratio,'4.55:1')
    const last=photos.locator('figure').last()
    await last.waitFor()
    assert.match(await last.innerText(),/规范色 2 · 最低余量[\s\S]*4.55:1[\s\S]*#757575[\s\S]*#000000/)
    assert.ok((await last.locator('img').getAttribute('src'))?.endsWith(detail.sampleImages[exact.versions[3].image]))
    assert.deepEqual((await auditPage(tab)).map(i=>i.id),[])
    await tab.keyboard.press('Escape')
    assert.ok(await button('查看此处').evaluate(b=>b===document.activeElement))
    await tab.setViewportSize({width:320,height:720})
    await tab.emulateMedia({colorScheme:'dark'})
    await radios.first().press('Space')
    await button('查看此处').press('Enter')
    assert.match(await photos.innerText(),/规范色 1 · 最低余量[\s\S]*#FFFFFF/)
    await tab.keyboard.press('Escape')
    await radios.last().press('Space')
    await button('查看此处').press('Enter')
    assert.match(await last.innerText(),/规范色 2 · 最低余量[\s\S]*#000000/)
    await tab.waitForFunction(()=>{
      const dlg=document.querySelector('#inkPhotos')!
      return dlg.querySelector('.ink-lowest')!.getBoundingClientRect().bottom<=dlg.getBoundingClientRect().bottom+1
    })
    assert.ok(await photos.evaluate(d=>d.scrollWidth<=d.clientWidth+1))
    await button('选第 1 组').press('Enter')
    assert.ok(await radios.first().isChecked())
    assert.ok(await dialog.evaluate(d=>d.scrollWidth<=d.clientWidth+1))
    assert.deepEqual((await auditPage(tab)).map(i=>i.id),[])
    assert.equal(visits,compared+1)
    assert.equal(P.pageRuns(x).length,2)
    assert.deepEqual(errors,[])
    await tab.close()
  })
})

test('规范色最低余量按大字和正文各自门槛比较，显示同分时仍定位实测更低的一行',async()=>{
  const {inkMargin}=await import('../src/combination-contrast.ts')
  assert.throws(()=>inkMargin([]),/没有已验证的画面/)
  assert.deepEqual(inkMargin([{ratio:3.3,minimum:3}]),{index:0,percent:10})
  assert.deepEqual(inkMargin([{ratio:3.4,minimum:3},{ratio:4.6,minimum:4.5}]),{index:1,percent:2.2})
  assert.deepEqual(inkMargin([{ratio:4.509,minimum:4.5},{ratio:4.501,minimum:4.5}]),{index:1,percent:0})
  assert.deepEqual(inkMargin([{ratio:3,minimum:3},{ratio:4.5,minimum:4.5}]),{index:0,percent:0})
})

test('美术馆入场时间从系统深色开始，四种浅深搭配按色差列前三组，反选来源仍能复现第三组',async()=>{
  const {caseDir,saveCase}=await import('../src/store.ts')
  const {compareCombinationInk}=await import('../src/pipeline.ts')
  const id='palette-ticket',dir=caseDir(id)
  mkdirSync(dir,{recursive:true})
  saveCase({id,title:'参观预约',source:{kind:'html',path:'source.html'},colorScheme:'dark',
    viewport:{width:390,height:740,scale:1},locked:[],platform:'web'},dir)
  writeFileSync(join(dir,'source.html'),readFileSync(new URL('./fixtures/ticket-contrast.html',import.meta.url)))
  const a=newRun(id,'tune'),b=newRun(id,'tune')
  a.status=b.status='candidate'
  a.changes=[change('color','#797979','#private-time')]
  b.changes=[change('color','#7B7B7B','#private-time')]
  // #727272 在米色背景上仅为 4.494，不能作为并列或备选色。
  const colors=['8F','70','72','8E','71']
  const spec=['---','name: Ticket','colors:',...colors.map((c,i)=>'  ink'+i+': "#'+c.repeat(3)+'"'),'---','# Ticket'].join('\n')
  const compare=async(reverse:boolean)=>{
    const picks=[pick(a,0),pick(b,0)]
    const {trial}=combinationPlan(id,[a,b],reverse?picks.reverse():picks,()=>undefined)
    assert.ok(trial)
    const result=await compareCombinationInk(id,trial,[],()=>undefined,()=>{},()=>false,spec,{more:true})
    assert.equal(result.proposal,undefined)
    assert.equal(result.paletteSearch?.attempts,3)
    assert.equal(result.paletteSearch.tied,0)
    assert.ok(result.alternatives)
    return result.alternatives
  }
  const choices=await compare(false)
  assert.deepEqual(choices.map(x=>x.themes),[
    {light:'#717171',dark:'#8E8E8E'},{light:'#707070',dark:'#8E8E8E'},{light:'#717171',dark:'#8F8F8F'}
  ])
  // 首行是深色，第三组的最低余量却在浅色。前两组的最低余量相同。
  assert.deepEqual(choices.map(x=>x.margin),[{index:0,percent:0.3},{index:0,percent:0.3},{index:1,percent:1.3}])
  for (const x of choices) {
    assert.equal(x.value,x.themes!.dark)
    assert.deepEqual(x.rows.map(r=>r.text),[x.themes!.dark,x.themes!.light])
    assert.ok(x.rows.every(r=>r.pass))
  }
  assert.deepEqual(await compare(true),choices)
})

test('跨屏组合逐屏核对改前截图，第二屏变化不能被第一屏的原图掩盖',async()=>{
  const {caseDir,saveCase,sha256}=await import('../src/store.ts')
  const {merge,snapshot}=await import('../src/pipeline.ts')
  const id='two-screens',dir=caseDir(id)
  mkdirSync(dir,{recursive:true})
  const content=(second:string)=>writeFileSync(join(dir,'source.html'),`<!doctype html><html lang="zh"><title>配送</title>
    <style>body{margin:0;color:#222;background:white;font:16px/1.5 system-ui}
    aside{position:fixed;top:10px;right:20px}section{height:100vh;padding:50px;box-sizing:border-box}</style>
    <aside id="ticket">取件码</aside><section>订单</section><section>${second}</section></html>`)
  content('配送方式')
  const select=(screen:number)=>saveCase({id,title:'配送',source:{kind:'html',path:'source.html'},platform:'web',
    viewport:{width:390,height:480,scale:1},locked:[],screen},dir)
  const a=newRun(id,'tune'),b=newRun(id,'tune')
  a.status=b.status='candidate'
  a.changes=[{...change('color','#303030','#ticket'),from:'rgb(34, 34, 34)'}]
  b.changes=[{...change('font-weight','700','#ticket'),from:'400'}]
  for (const [r,screen] of [[a,1],[b,2]] as const) {
    select(screen)
    r.screen=screen
    r.baselineSha=sha256((await snapshot(id)).png)
    saveRun(r)
  }
  select(1)
  assert.notEqual(a.baselineSha,b.baselineSha)
  const plan=()=>combinationPlan(id,[a,b],[pick(a,0),pick(b,0)],()=>undefined)
  assert.equal(plan().preview.differentBases,false)
  const combine=()=>merge(id,plan().picks,{stopped:()=>false})
  const good=await combine()
  assert.equal(good.status,'candidate',JSON.stringify(good.findings))
  assert.equal(good.findings.some(f=>f.rule==='baseline-changed'),false)
  content('到店自提')
  const stale=await combine()
  assert.ok(stale.findings.some(f=>f.rule==='baseline-changed' && f.message.includes('第 2 屏')))
  b.screen=1
  assert.equal(plan().preview.differentBases,true)
})

test('整组圆角和单角按实际位置判冲突，后续覆盖时保留原组件每个角的来源值',async()=>{
  const {mergeChanges}=await import('../src/patch.ts')
  const {combinationConflict}=await import('../src/combination.ts')
  const all={...change('border-radius','10px 10px 0px 0px','#a','#b'),from:'6px 7px 0px 0px'}
  const left={...change('border-top-left-radius','8px','#a'),from:'10px'}
  const conflict=(a:ResolvedChange,b:ResolvedChange)=>combinationConflict([{run:'A',index:0,change:a},{run:'B',index:1,change:b}])
  assert.ok(conflict(all,left))
  assert.ok(conflict(left,all))
  assert.equal(conflict(all,{...left,value:'10px'}),undefined)
  assert.equal(conflict(all,{...left,property:'border-bottom-left-radius',value:'0px'}),undefined)
  assert.equal(conflict(left,{...left,property:'border-top-right-radius',value:'4px'}),undefined)
  const onA=(changes:ResolvedChange[])=>Object.fromEntries(changes.filter(x=>x.selectors.includes('#a')).map(x=>[x.property,[x.from,x.value]]))
  const merged=mergeChanges([all],[left])
  assert.deepEqual(onA(merged)['border-top-left-radius'],['6px','8px'])
  assert.deepEqual(onA(merged)['border-top-right-radius'],['7px','10px'])
  assert.equal(onA(merged)['border-bottom-left-radius'],undefined,'原来就是直角，不应覆盖其他尺寸的圆角')
  assert.equal(onA(merged)['border-radius'],undefined)
  assert.deepEqual(merged.filter(c=>c.selectors.includes('#b')).map(c=>c.value),[all.value])
  const later={...all,selectors:['#a'],from:'8px 10px 0px 0px',value:'4px 4px 0px 0px'}
  assert.deepEqual(onA(mergeChanges(merged,[later]))['border-top-left-radius'],['6px','4px'])
})
