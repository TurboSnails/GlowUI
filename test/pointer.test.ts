import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'

const home = mkdtempSync(join(tmpdir(),'glowui-pointer-'))
process.env.GLOWUI_HOME = home
after(()=>rmSync(home,{recursive:true,force:true}))
const {fit,repeatFit,reading} = await import('../src/pipeline.ts')
const {caseDir, saveCase, fitDir} = await import('../src/store.ts')
const {compareFiles} = await import('../src/scene.ts')
const broken = readFileSync(new URL('./fixtures/shipping-overlay.html',import.meta.url),'utf8')
const fixed = broken.replace('pointer-events: auto','pointer-events: none')
function create(id:string,html:string) {
  saveCase({id,title:id,source:{kind:'html',path:'source.html'},viewport:{width:390,height:844,scale:1},locked:[],platform:'web'})
  const file = join(caseDir(id),'source.html')
  writeFileSync(file,html)
  return file
}

test('截图相同的透明层仍会拦截操作，HTML 比较、原页面与复查能指向控件和拦截层',async()=>{
  const good = create('ready',fixed), bad = create('covered',broken)
  const cli = spawnSync(process.execPath,['src/cli.ts','check',good,bad,'--tabs','0','--size','390x844','--json'],{encoding:'utf8'})
  assert.equal(cli.status,3,cli.stderr+cli.stdout)
  const report = JSON.parse(cli.stdout)
  assert.equal(report.verdict,'manual')
  assert.deepEqual(report.findings.map((x:any)=>x.rule),['pointer-blocked'])
  assert.doesNotMatch(cli.stdout,/确认打印|北仓/)
  assert.equal((await compareFiles(bad,bad,[],'390x844',{tabs:0})).verdict,'pass')
  const sizes = [390,479,480].map(width=>({width,height:844}))
  const scan = await fit('covered',undefined,sizes)
  assert.deepEqual(scan.map(x=>x.findings.map(f=>f.rule)),[['pointer-blocked'],['pointer-blocked'],[]])
  const locations = scan[0]!.findings[0]!.locations!
  assert.deepEqual(locations.map(l=>l.path),['body > main > footer > button','body > main > footer'])
  assert.ok(locations[1]!.box!.w > locations[0]!.box!.w)
  const clean = await repeatFit('ready','covered')
  assert.ok(clean.every(x=>x.findings.length===0))
  assert.deepEqual(clean.map(x=>x.delta!.absent.count),[1,1,0])
  const file = (id:string) => readFileSync(join(fitDir(id),'390x844','after.png'))
  assert.deepEqual(file('ready'),file('covered'))
  const again = await repeatFit('covered','ready')
  assert.deepEqual(again.map(x=>x.delta!.added.count),[1,1,0])
  const kept = await repeatFit('covered','covered')
  assert.deepEqual(kept.map(x=>x.delta!.kept.count),[1,1,0])
})

const {pointerBlocks,pointerFindings} = await import('../src/pointer.ts')
const {openStatic,withBrowser} = await import('../src/browser.ts')
test('固定栏、透明层、伪元素能拦截，内部图标、关联标签、多行链接、部分遮挡与模态框背景不误报，不触发页面事件',async()=>{
  await withBrowser(async b=>{
    const {page} = await openStatic(b,`<style>
      body { margin:0 }
      button, input, div, label, aside { position:absolute; left:0; top:0; width:120px; height:42px; margin:0 }
      button span { display:block; width:100%; height:100% }
      aside, label { z-index:2 }
      aside { position:fixed; opacity:0 }
      section { position:relative; width:100px; top:110px }
      section a { font:16px/24px sans-serif }
      section::after { content:""; position:absolute; inset:0 0 auto; height:24px }
    </style>
    <button id="account-name"><span>编辑</span></button>
    <input id="card-number" style="left:140px" value="never-save"><label style="left:140px" for="card-number"><b>卡号</b></label>
    <div role="button" style="top:55px" aria-label="private-title"></div>
    <aside class="hidden-secret"></aside><aside style="top:55px"></aside>
    <section><a href="/private-address">第一行<br>第二行</a></section>
    <button style="top:800px">屏外</button>`,{width:390,height:720},2)
    try {
      await page.evaluate(()=>{
        for (const event of ['click','pointerdown','pointermove','focusin','scroll','submit'])
          document.addEventListener(event,()=>document.body.dataset.changed=event)
      })
      const initial = await pointerBlocks(page)
      assert.equal(initial.length,2)
      assert.deepEqual(initial.map(b=>'blocker' in b?b.blocker.path:null),['body > aside:nth-of-type(1)','body > aside:nth-of-type(2)'])
      assert.doesNotMatch(JSON.stringify(initial),/account-name|card-number|never-save|private|hidden-secret|编辑/)
      await page.addStyleTag({content:'aside:first-of-type { width:90px } aside:last-of-type {pointer-events:none}'})
      assert.deepEqual(await pointerBlocks(page),[])
      await page.addStyleTag({content:'aside:first-of-type {width:120px} aside:last-of-type {pointer-events:auto} button {clip-path:inset(100%)} div {opacity:0}'})
      assert.deepEqual(await pointerBlocks(page),[])
      await page.addStyleTag({content:'button {clip-path:none} div {opacity:1}'})
      await page.locator('button').first().evaluate(e=>e.setAttribute('disabled',''))
      for (const name of ['aria-disabled','inert']) {
        await page.locator('div').evaluate((e,name)=>e.setAttribute(name,'true'),name)
        assert.deepEqual(await pointerBlocks(page),[])
        await page.locator('div').evaluate((e,name)=>e.removeAttribute(name),name)
      }
      assert.equal(await page.locator('body').getAttribute('data-changed'),null)
      await page.evaluate(()=>{const dialog=document.createElement('dialog'); dialog.textContent='确认'; document.body.append(dialog);dialog.showModal()})
      assert.deepEqual(await pointerBlocks(page),[])
    } finally {await page.context().close()}
  })
})

test('数量相同时控件和拦截元素有方向，移动拦截层不会抵消另一处新增',()=>{
  const target = {path:'body > input'}, blocker = {path:'body > section'}
  const before = [{target,blocker}]
  assert.equal(pointerFindings(before,before).length,0)
  assert.equal(pointerFindings([{target:blocker,blocker:target}],before).length,1)
  assert.equal(pointerFindings([{target,blocker:{path:'body > aside'}}],before).length,1)
})

test('字号放大后才被固定栏挡住，阅读检查只提醒新增项',async()=>{
  create('large',`<style>
    body {margin:0; font:16px/1 sans-serif} h1 {margin:0; font:inherit}
    button {width:100px;height:40px;position:absolute;top:6em;font:inherit}
    footer {position:fixed;top:190px;left:0;width:200px;height:50px;background:#fff}
  </style><h1>操作</h1><button>保存</button><footer></footer>`)
  const report = await reading('large')
  assert.deepEqual(report.tests.map(t=>t.findings.filter(f=>f.rule==='pointer-blocked').length),[1,0])
})

test('微调引入点击拦截，勾选问题后按控件与拦截层的顺序复查，同位置未变不重复报',async()=>{
  const {newRun,saveRun} = await import('../src/store.ts')
  const {revisionChoices,recheckPlan,revisionNotes,recheckResult} = await import('../src/recheck.ts')
  create('shift',`<!doctype html><html lang="zh-CN"><title>打印</title><style>
    body{margin:0} h1{font:18px/40px sans-serif;height:40px;margin:0}
    button{display:block;margin:0;width:100px;height:44px}
    @media(width<480px){footer{position:fixed;top:52px;left:0;right:0;height:48px}}
  </style><main><h1>面单</h1><button id="private-confirm">确认打印</button><footer></footer></main></html>`)
  const run = newRun('shift','tune')
  run.status = 'candidate'
  run.changes = [{ref:'e2',label:'按钮',selectors:['#private-confirm'],region:'main',property:'margin-top',from:'0px',value:'12px',reason:'留白'}]
  async function scan(){
    saveRun(run)
    const rows = await fit(run.case,run.id,[479,480].map(width=>({width,height:650})))
    return rows.map(({size,findings})=>({size,findings,shot:true}))
  }
  run.fit = await scan()
  assert.deepEqual(run.fit.map(row=>row.findings.map(f=>f.rule)),[['pointer-blocked'],[]])
  const choices = revisionChoices(run)
  run.recheck = recheckPlan(run,undefined,[...choices.keys()])
  const notes = revisionNotes(run.recheck)
  assert.match(notes,/被挡控件⟦body > main > button⟧ 拦截元素⟦body > main > footer⟧ 点击被拦截.*480×650/)
  assert.doesNotMatch(notes,/private|确认打印/)
  assert.equal(recheckResult(run)!.results[0]!.status,'原位置仍有提示')
  run.changes[0]!.value = '4px'
  run.fit = await scan()
  assert.equal(recheckResult(run)!.results[0]!.status,'本次未检出')
})

const ignored = fixed.replace(/footer::after \{.*\}/,'footer { pointer-events: none }')

test('窄屏页脚继承 pointer-events 时，截图和 Tab 都没有变化，只有鼠标无法触发',async()=>{
  const good=create('print-live',fixed), bad=create('print-ignored',ignored)
  const out=join(home,'clicks.html')
  const run=spawnSync(process.execPath,['src/cli.ts','check',good,bad,'--size','390x844,480x844','--visual',out,'--json'],{encoding:'utf8'})
  assert.equal(run.status,3,run.stderr+run.stdout)
  const {results:[narrow,wide]}=JSON.parse(run.stdout)
  assert.equal(narrow.verdict,'manual')
  assert.equal(wide.verdict,'pass')
  assert.equal(narrow.visual.pixels,0)
  assert.equal(narrow.keyboard.rows[0].after.step,1)
  assert.deepEqual(narrow.findings.map((f:any)=>f.rule),['pointer-none'])
  const [issue]=narrow.findings
  assert.match(issue.message,/pointer-events: none/)
  assert.deepEqual(issue.locations.map((p:any)=>[p.pointer,p.path]),[
    ['ignored','body > main > footer > button'],['ancestor','body > main > footer']])
  const html=readFileSync(out,'utf8')
  assert.match(html,/查看待查控件/)
  assert.match(html,/查看外层元素/)
  assert.doesNotMatch(html,/查看拦截元素|确认打印/)
  // 只在已知没有业务副作用的本地样例里点击，实际检查不触发操作。
  await withBrowser(async browser=>{
    for(const source of [fixed,ignored]){
      const page=await browser.newPage({viewport:{width:390,height:844}})
      try {
        await page.setContent(source)
        await page.evaluate(()=>document.querySelector('button')!.onclick=()=>{document.body.dataset.fired='yes'})
        await page.keyboard.press('Tab')
        await page.keyboard.press('Enter')
        assert.equal(await page.getAttribute('body','data-fired'),'yes')
        await page.evaluate(()=>delete document.body.dataset.fired)
        const box=(await page.locator('button').boundingBox())!
        await page.mouse.click(box.x+box.width/2,box.y+box.height/2)
        assert.equal(await page.getAttribute('body','data-fired'),source===fixed?'yes':null)
      } finally {await page.context().close()}
    }
  })
})

test('指针穿透排除子元素可接收、屏幕外、裁切、关联标签与明确禁用，纯样式检查不触发事件',async()=>{
  await withBrowser(async browser=>{
    const {page}=await openStatic(browser,`<style>
      button,input,a {pointer-events:none;width:140px;height:44px;display:block}
      button i {pointer-events:auto;display:block;width:36px;height:28px}
      .clip{height:0;overflow:hidden}
      label{display:block;width:90px;height:32px}
    </style>
    <button id="private-account"><span>确认打印</span></button>
    <button><i></i>图标可接收</button>
    <input type="checkbox" id="secret-code"><label for="secret-code">同意</label>
    <button disabled>禁用</button><button aria-disabled="true">禁用</button>
    <div inert><a href="/never">停用</a></div>
    <button hidden style="display:none">未显示</button>
    <div class="clip"><button>被裁切</button></div>
    <a href="/private-destination" style="position:absolute;top:1000px">屏外</a>
    <a href="/private-path">查看</a>`,{width:390,height:844})
    try {
      await page.evaluate(()=>{
        for(const name of ['focusin','pointermove','pointerdown','click','scroll','submit'])
          document.addEventListener(name,()=>document.body.dataset.fired=name)
        new MutationObserver(()=>document.body.dataset.changed='yes').observe(document.querySelector('button')!,{attributes:true})
      })
      const blocks=await pointerBlocks(page)
      const findings=pointerFindings(blocks)
      assert.deepEqual(findings.map(f=>f.locations?.map(p=>p.path)),[
        ['body > button:nth-of-type(1)'],['body > a:nth-of-type(2)']])
      assert.ok(findings.every(f=>f.rule==='pointer-none'))
      assert.doesNotMatch(JSON.stringify(blocks),/private|secret|确认打印|never/)
      assert.deepEqual(pointerFindings(blocks,blocks),[])
      assert.deepEqual(await page.evaluate(()=>({...document.body.dataset})),{})
    } finally {await page.context().close()}
  })
})

test('指针穿透按控件复查，外层样式移到按钮上时仍是原位置，恢复后不再提醒',async()=>{
  const {newRun}=await import('../src/store.ts')
  const {revisionChoices,recheckPlan,revisionNotes,recheckResult}=await import('../src/recheck.ts')
  const {comparisonExamples}=await import('../src/fit-comparison.ts')
  create('inherited',ignored)
  create('direct',ignored.replace('footer { pointer-events: none }','button { pointer-events: none }'))
  create('restored',fixed)
  const base=await fit('inherited',undefined,[{width:390,height:844}])
  assert.deepEqual(base[0]!.findings.map(f=>f.rule),['pointer-none'])
  const run=newRun('inherited','tune')
  run.fit=base.map(({size,findings})=>({size,findings,shot:true}))
  run.recheck=recheckPlan(run,undefined,[...revisionChoices(run).keys()])
  assert.match(revisionNotes(run.recheck),/⟦body > main > footer > button⟧ 控件未接收点击/)
  const moved=await repeatFit('direct','inherited')
  assert.equal(moved[0]!.delta!.kept.count,1)
  assert.match(comparisonExamples(moved[0]!.delta!)[0]!,/仍存在.*控件未接收点击/)
  run.fit=moved.map(({size,findings})=>({size,findings,shot:true}))
  assert.equal(recheckResult(run)!.results[0]!.status,'原位置仍有提示')
  const clean=await repeatFit('restored','direct')
  assert.equal(clean[0]!.delta!.absent.count,1)
  run.fit=clean.map(({size,findings})=>({size,findings,shot:true}))
  assert.equal(recheckResult(run)!.results[0]!.status,'本次未检出')
})

test('浏览器没有及时给出裁切范围时保留屏内线索，报告说明局限，释放观察器',async()=>{
  await withBrowser(async browser=>{
    const {page}=await openStatic(browser,`<style>button{pointer-events:none;width:92px;height:42px}</style>
      <button>保存</button><button style="position:absolute;top:1000px">屏外</button>`,{width:390,height:844})
    try {
      await page.evaluate(()=>{
        window.IntersectionObserver=class extends IntersectionObserver {
          override observe() {}
          override disconnect(){document.body.dataset.released='yes';super.disconnect()}
        }
      })
      const items=pointerFindings(await pointerBlocks(page))
      assert.equal(items.length,1)
      assert.equal(items[0]!.rule,'pointer-none')
      assert.match(items[0]!.message,/未确认裁切范围/)
      assert.equal(await page.getAttribute('body','data-released'),'yes')
    } finally {await page.context().close()}
  })
})

test('复查小点击区域时按控件配对，内部图标替换不会被当成修复',async()=>{
  const {newRun}=await import('../src/store.ts')
  const {revisionChoices,recheckPlan,revisionNotes,recheckResult}=await import('../src/recheck.ts')
  const {comparisonExamples}=await import('../src/fit-comparison.ts')
  const sample=readFileSync(new URL('./fixtures/shipping-area.html',import.meta.url),'utf8')
  create('arrow',sample)
  create('badge',sample.replace('svg {','i {').replace(/<svg.*?<\/svg>/,'<i></i>'))
  create('whole',sample.replace('pointer-events:none','pointer-events:auto'))
  const rows=await fit('arrow',undefined,[479,480].map(width=>({width,height:844})))
  assert.deepEqual(rows.map(r=>r.findings.map(f=>f.rule)),[['pointer-small-area'],[]])
  const run=newRun('arrow','tune')
  run.fit=rows.map(({size,findings})=>({size,findings,shot:true}))
  run.recheck=recheckPlan(run,undefined,[...revisionChoices(run).keys()])
  const notes=revisionNotes(run.recheck)
  assert.match(notes,/⟦body > main > footer > button⟧ 可点击区域偏小.*152×48.*12×10.*480×844/)
  assert.doesNotMatch(notes,/svg|确认打印|北仓/)
  const same=await repeatFit('badge','arrow')
  assert.match(comparisonExamples(same[0]!.delta!)[0]!,/仍存在.*可点击区域偏小/)
  run.fit=same.map(({size,findings})=>({size,findings,shot:true}))
  assert.equal(recheckResult(run)!.results[0]!.status,'原位置仍有提示')
  const fixed=await repeatFit('whole','badge')
  assert.equal(fixed[0]!.delta!.absent.count,1)
  run.fit=fixed.map(({size,findings})=>({size,findings,shot:true}))
  assert.equal(recheckResult(run)!.results[0]!.status,'本次未检出')
})
