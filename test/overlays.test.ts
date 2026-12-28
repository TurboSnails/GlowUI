import { test,after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync,writeFileSync,mkdtempSync,rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
const home=mkdtempSync(join(tmpdir(),'glow-overlay-'))
process.env.GLOWUI_HOME=home
after(()=>rmSync(home,{recursive:true,force:true}))
const {withBrowser}=await import('../src/browser.ts')
const {measureComparison}=await import('../src/measure.ts')
const {auditPage}=await import('../src/audit.ts')
const {collectControls,semanticFindings,noteVariableControls}=await import('../src/controls.ts')
const {compareFiles,compareSizes}=await import('../src/scene.ts')
const {visualReport}=await import('../src/visual-report.ts')
const source=readFileSync('test/fixtures/pickup-popover.html','utf8')
const east='popovertarget="private-east"',west='popovertarget="private-west"'
const moved=source.replace(east,west)
const secret=/private-|周一至周六|07:00|22:00|secretvalue/

test('初始截图和 Tab 不变，打开东区按钮却得到西区网点。定位、导出与复查不泄漏弹层内容',async()=>{
  await withBrowser(async browser=>{
    const p=await browser.newPage()
    try {
      for(const html of [source,moved]) {
        await p.setContent(html)
        const trigger=p.locator('button').first()
        await trigger.press('Enter')
        assert.equal(await p.locator(':popover-open').getAttribute('id'),html===source?'private-east':'private-west')
        await p.keyboard.press('Escape')
        assert.equal(await p.locator(':popover-open').count(),0)
      }
    } finally {await p.context().close()}
  })
  const a=join(home,'a.html'),b=join(home,'b.html')
  writeFileSync(a,source)
  writeFileSync(b,moved)
  const report=await compareFiles(a,b,[],'390x844',{visual:true})
  assert.equal(report.visual!.pixels,0)
  assert.ok(report.keyboard!.rows.every(r=>r.issues.length===0))
  assert.equal(report.verdict,'fail')
  assert.deepEqual(report.findings.map(f=>f.rule),['overlay-target'])
  const [f]=report.findings
  assert.match(f!.message,/第 1 个按钮.*另一个浮层/)
  assert.match(f!.testHint!,/Enter/)
  assert.deepEqual(f!.locations!.map(p=>p.annotation),['opener','sameOverlay'])
  assert.ok(f!.locations!.every(p=>p.box && !p.source))
  assert.match(f!.locations![0]!.path,/section:nth-of-type\(1\) > button$/)
  const offline=visualReport(report)
  assert.match(offline,/复查方法.*Enter/)
  assert.match(offline,/查看改动按钮[\s\S]*查看同目标按钮/)
  assert.doesNotMatch(JSON.stringify(report)+offline,secret)
  writeFileSync(b,source.replace(east,'popovertarget="private-lost"'))
  const broken=await compareSizes(a,b,[],[],{against:report.recheck})
  assert.equal(broken.verdict,'fail')
  assert.equal(broken.delta!.added[0]!.rule,'overlay-broken')
  assert.equal(broken.delta!.absent[0]!.rule,'overlay-target')
  const done=await compareSizes(a,a,[],[],{against:report.recheck})
  assert.equal(done.verdict,'pass')
  assert.deepEqual(done.delta!.absent,[{rule:'overlay-target',size:'390x844',count:1}])
})

test('浏览器默认行为、表单优先级、目标失效、改 ID、内容变化与重复加载，测量期间不触发任何操作',async()=>{
  await withBrowser(async browser=>{
    const p=await browser.newPage()
    try {
      const read=async(html:string)=>{
        await p.setContent(html)
        await p.evaluate(()=>{
          for(const type of ['beforetoggle','toggle','submit','click','command','focus','reset'])
            document.addEventListener(type,()=>document.body.dataset.event=type,true)
        })
        const {m}=await measureComparison(p)
        await auditPage(p)
        const controls=await collectControls(p,m)
        assert.ok(controls)
        assert.equal(await p.locator('body').getAttribute('data-event'),null)
        assert.doesNotMatch(JSON.stringify(controls),secret)
        return controls
      }
      const original=await read(source)
      const check=async(html:string,base=original)=>semanticFindings(base,await read(html)).filter(f=>f.rule.startsWith('overlay-')).map(f=>f.rule)
      for (const html of [source.replaceAll('private-east','new-123'),source.replace(east,east+' popovertargetaction="other"'),
        source.replace(east,'commandfor="private-east" command="toggle-popover"'),
        source.replace('每天 ','每天   '),source.replace('07:00','<b>07:00</b>')]) assert.deepEqual(await check(html),[])
      assert.deepEqual(await check(source.replace(east,'')),['overlay-action'])
      assert.deepEqual(await check(source.replace(east,east+' popovertargetaction="hide"')),['overlay-action'])
      assert.deepEqual(await check(source.replace('id="private-east" popover','id="private-east" hidden')),['overlay-broken'])
      assert.deepEqual(await check(source.replace('id="private-east" popover','id="private-east" popover="manual"')),['overlay-mode'])
      assert.deepEqual(await check(source.replace('07:00','08:00')),['overlay-content'])
      const same=source.replace('西区取件时间</h2>','东区取件时间</h2>').replace('周一至周六 09:00 至 18:00','每天 07:00 至 22:00')
      assert.deepEqual(await check(same.replace(east,west),await read(same)),['overlay-target'])
      const form='<form><button type="button" '+east+'>时间</button><div popover id="private-east">每天</div></form>'
      assert.deepEqual(await check(form.replace('type="button"',''),await read(form)),['overlay-broken'])
      const input=form.replace('<button','<input value="时间"').replace('时间</button>','')
      assert.deepEqual(await check(input.replace(east,''),await read(input)),['overlay-action'])
      const modal='<button commandfor="private-day" command="show-modal">查看</button><dialog id="private-day">日期</dialog>'
      const base=await read(modal)
      assert.deepEqual(await check(modal.replace('show-modal','close'),base),['overlay-action'])
      assert.deepEqual(await check(modal.replaceAll('dialog','div'),base),['overlay-broken'])
      assert.deepEqual(await check(modal.replace('commandfor','aria-controls'),base),['overlay-broken'])
      const both=modal.replace('commandfor',east+' commandfor')+'<div popover id="private-east">时间</div>'
      assert.deepEqual(await check(both,base),[])
      const legacy=original.map(({overlay,...old})=>old)
      assert.deepEqual(await check(moved,legacy),[])
      noteVariableControls(original,await read(source.replace('07:00','08:00')))
      assert.deepEqual(await check(source.replace('07:00','09:00')),['overlay-variable'])
      assert.deepEqual(await check(moved),['overlay-target'])
    } finally {await p.context().close()}
  })
})

test('原网页跨次核对保留摘要，重复加载与关联损坏各有结论，导出不含隐藏文字',async()=>{
  const {fit,repeatFit}=await import('../src/pipeline.ts')
  const {caseDir,fitDir,saveCase,loadCase}=await import('../src/store.ts')
  const {saveReport}=await import('../src/report.ts')
  const id='pickup-overlay',size={width:390,height:844}
  saveCase({id,title:id,source:{kind:'html',path:'index.html'},viewport:{...size,scale:1},locked:[],platform:'web'})
  const file=join(caseDir(id),'index.html')
  writeFileSync(file,source)
  await fit(id,undefined,[size])
  const json=readFileSync(join(fitDir(id),'390x844','result.json'),'utf8')
  const overlay=JSON.parse(json).controls[0].overlay
  assert.match(overlay.content,/^[a-f0-9]{64}$/)
  assert.doesNotMatch(json,secret)
  writeFileSync(file,moved)
  const [first]=await repeatFit(id,id)
  assert.equal(first!.delta!.added.count,1)
  assert.deepEqual(first!.findings.map(f=>f.rule),['overlay-target'])
  const html=readFileSync(saveReport(loadCase(id),undefined,true),'utf8')
  assert.doesNotMatch(html,secret)
  assert.ok(!html.includes(overlay.content))
  assert.match(html,/查看改动按钮[\s\S]*查看同目标按钮/)
  writeFileSync(file,source.replace(east,'popovertarget="unknown"'))
  const [bad]=await repeatFit(id,id)
  assert.deepEqual(bad!.findings.map(f=>f.rule),['overlay-broken'])
  assert.equal(bad!.delta!.added.count,1)
  assert.equal((await repeatFit(id,id))[0]!.delta!.kept.count,1)
  writeFileSync(file,source)
  assert.equal((await repeatFit(id,id))[0]!.delta!.absent.count,1)
})

test('原生命令和表单组合的 122 种写法，逐个验证按钮实际打开的浮层或对话框',async()=>{
  await withBrowser(async browser=>{
    const p=await browser.newPage({viewport:{width:900,height:6000}})
    try {
      const samples:string[]=[]
      for(const form of [true,false]) {
        const kinds=['button','button type=button','button type=submit','button type=reset','button type=other',
          'input type=button','input type=submit','input type=reset','input type=image']
        for(const kind of kinds) {
          const commands=['popovertarget=P','popovertarget=P popovertargetaction=show',
            'popovertarget=P popovertargetaction=wrong','popovertarget=missing']
          if (kind.startsWith('button')) commands.push('commandfor=D command=show-modal','commandfor=P command=toggle-popover',
            'commandfor=P command=show-popover','popovertarget=P commandfor=D command=show-modal',
            'popovertarget=P commandfor=missing command=show-modal')
          for (const command of commands) {
            const index=samples.length
            const attr=command.replaceAll('=P','=P'+index).replaceAll('=D','=D'+index)
            const control='<'+kind+' aria-label="详情" '+attr+(kind.startsWith('input')?' value="按钮">':'>按钮</button>')
            samples.push((form?'<form>'+control+'</form>':control)+'<div popover id=P'+index+'>浮层</div><dialog id=D'+index+'>对话框</dialog>')
          }
        }
      }
      await p.setContent('<!doctype html><html lang="zh-CN"><title>按钮</title><main>'+samples.join('')+'</main></html>')
      const {m}=await measureComparison(p)
      await auditPage(p)
      const controls=await collectControls(p,m)
      assert.equal(controls?.length,122)
      const observed=await p.evaluate(()=>{
        document.addEventListener('submit',e=>e.preventDefault(),true)
        return [...document.querySelectorAll<HTMLElement>('button,input')].map((button,i)=>{
          const pop=document.querySelector<HTMLElement>('#P'+i)!,dialog=document.querySelector<HTMLDialogElement>('#D'+i)!
          button.click()
          if (dialog.open) {dialog.close();return 'dialog'}
          if (pop.matches(':popover-open')) {pop.hidePopover();return 'popover'}
          return 'none'
        })
      })
      for (const [i,{overlay}] of controls!.entries()) {
        const expected=overlay && !overlay.broken ? overlay.action==='show-modal'?'dialog':'popover' : 'none'
        assert.equal(observed[i],expected,samples[i])
      }
    } finally {await p.context().close()}
  })
})
