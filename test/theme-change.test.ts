import {after,test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import type {ResolvedChange} from '../src/patch.ts'
const home=mkdtempSync(join(tmpdir(),'glow-other-theme-'))
process.env.GLOWUI_HOME=home
after(()=>rmSync(home,{recursive:true,force:true}))
const {caseDir,saveCase,newRun,loadRun,saveRun,runDir}=await import('../src/store.ts')
const {merge,fit}=await import('../src/pipeline.ts')
const {exportRun}=await import('../src/export.ts')
const {withBrowser}=await import('../src/browser.ts')

function setup(id:string,options:{site?:boolean;dark?:boolean;correct?:boolean;blocked?:boolean}={}) {
  const {site,dark,correct,blocked}=options
  const dir=caseDir(id)
  mkdirSync(dir,{recursive:true})
  const html=`<!doctype html><html lang="zh"${site?' data-theme="dark"':''}><title>取件</title>
    <style>body{font:18px/1.5 system-ui;color:#333;background:white}
    p{color:${correct?'#303030':dark?'#777777':'#303030'}}
    ${site?'[data-theme=dark] body':'@media(prefers-color-scheme:dark){body'}{color:white;background:#121212}
    ${site?'[data-theme=dark] ':''}body main #pickup{color:${dark || correct?'#ededed':'#888888'} !important}${site?'':'}'}
    </style><main>自提凭证<p id="pickup" ${blocked?'style="color:#303030 !important"':''}>取件码 123456</p></main></html>`
  writeFileSync(join(dir,'source.html'),html)
  saveCase({id,title:'取件码',source:{kind:'html',path:'source.html'},viewport:{width:390,height:720,scale:1},colorScheme:!site && dark?'dark':'light',platform:'web',locked:[]},dir)
  const ink:ResolvedChange={ref:'e1',label:'取件码',region:'main',selectors:['#pickup'],property:'color',reason:'按设计规范修正文字颜色',
    from:dark?'rgb(237, 237, 237)':'rgb(48, 48, 48)',value:dark?'#EDEDED':'#303030',
    themes:{light:'#303030',dark:'#EDEDED',...(site?{source:'data-theme'}:{})}}
  const source=newRun(id,'tune')
  source.direction='overall'
  source.status='failed'
  source.changes=[ink,{...ink,property:'font-size',from:'18px',value:'19px',themes:undefined}]
  saveRun(source)
  return {html,source,combine:(...indexes:number[])=>merge(id,[{run:source.id,indexes}])}
}

test('浅色主画面没有像素变化，保留只在系统深色生效的文字色，导出的样式也能压过原规则',async()=>{
  const {html,combine}=setup('system')
  const run=await combine(0)
  assert.equal(run.status,'candidate',JSON.stringify(run.findings))
  assert.equal(run.changes.length,1)
  assert.equal(run.changes[0]?.strong,true)
  assert.equal(run.findings.some(f=>f.rule==='no-change' || f.rule==='patch-ineffective'),false)
  assert.ok(run.findings.some(f=>f.rule==='theme-only' && f.level==='warn'))
  const dir=runDir(run.case,run.id)
  assert.deepEqual(readFileSync(join(dir,'before.png')),readFileSync(join(dir,'after.png')))
  const css=readFileSync(join(exportRun(run.case,run.id),'changes.css'),'utf8')
  await withBrowser(async b=>{
    const page=await b.newPage()
    await page.setContent(html)
    await page.addStyleTag({content:css})
    for(const colorScheme of ['light','dark','light'] as const){
      await page.emulateMedia({colorScheme})
      assert.equal(await page.locator('p').evaluate(n=>getComputedStyle(n).color),colorScheme==='dark'?'rgb(237, 237, 237)':'rgb(48, 48, 48)')
    }
    await page.close()
  })
  for (const mode of ['light','dark'] as const) {
    const [result]=await fit(run.case,run.id,[{width:320,height:740}],mode)
    assert.equal(result!.findings.some(f=>f.rule==='patch-ineffective'),false)
  }
})

test('页面深色优先于系统浅色，同时改字号时仍保留只在页面浅色生效的文字色',async()=>{
  const {combine}=setup('page',{site:true,dark:true})
  const run=await combine(0,1)
  assert.equal(run.status,'candidate',JSON.stringify(run.findings))
  assert.deepEqual(loadRun(run.case,run.id).changes.map(x=>x.property),['color','font-size'])
  assert.equal(run.findings.some(x=>x.rule==='patch-ineffective'),false)
})

test('两档都与原图一致，或深色文字被行内样式盖住，均不能靠声明的目标值通过',async()=>{
  for (const [id,options] of [['unchanged',{correct:true}],['blocked',{blocked:true}]] as const) {
    const {combine}=setup(id,options)
    const run=await combine(0)
    assert.equal(run.status,'rejected')
    assert.equal(run.changes.length,0)
    assert.ok(run.findings.some(f=>f.rule==='no-change'))
    const withSize=await combine(0,1)
    assert.deepEqual(withSize.changes.map(x=>x.property),['font-size'])
  }
})

test('规范修正恢复浅色原值时，预览可另存，深色仍按修正值交付',async()=>{
  const {source,html,combine}=setup('repair')
  const {rendered,previewDesign,repairDesign}=await import('../src/pipeline.ts')
  const {auditDesign}=await import('../src/design-audit.ts')
  const {sha256}=await import('../src/store.ts')
  const spec='---\nname: Order\ncolors:\n  paper: "#FFFFFF"\n  night: "#121212"\n  gray: "#737373"\n  muted: "#808080"\n---\n# Order'
  writeFileSync(join(caseDir('repair'),'source.html'),html.replace('#303030','#737373'))
  source.changes=[{...source.changes[0]!,themes:undefined,from:'rgb(115, 115, 115)',value:'#727272'}]
  saveRun(source)
  const parent=await combine(0)
  parent.designSha=sha256(spec)
  parent.designAudit=auditDesign(spec,await rendered(parent.case,parent.changes))
  saveRun(parent)
  const index=parent.designAudit.rows.findIndex(r=>r.label==='文字颜色' && r.actual==='#727272')
  assert.ok(index>=0)
  const picks=[{index,value:'#737373',themes:{light:'#737373',dark:'#808080'}}]
  await assert.rejects(previewDesign(parent,spec,[{index,value:'#737373'}]),/无需另存/)
  const preview=await previewDesign(parent,spec,picks)
  const fixed=await repairDesign(parent,spec,picks)
  assert.equal(fixed.status,'candidate',JSON.stringify(fixed.findings))
  assert.equal(fixed.changes[0]?.themes?.dark,'#808080')
  assert.deepEqual(fixed.themeProof?.[0]?.indexes,[0])
  assert.equal(readFileSync(join(runDir(fixed.case,fixed.id),'after.png')).toString('base64'),preview.png)
})

test('单页与盲评默认对照实际变化的主题，可切回主画面，截图被替换后拒绝读取和导出',async t=>{
  const {lab}=await import('../src/lab.ts')
  const {serve}=await import('../src/review.ts')
  const {auditPage}=await import('../src/audit.ts')
  const {combine}=setup('compare')
  const r=await combine(0)
  const out=exportRun(r.case,r.id)
  assert.match(readFileSync(join(out,'changes.md'),'utf8'),/系统深色.*theme-system-before.png.*theme-system-after.png/)
  const review=await serve(r.case,0), tool=await lab(0)
  t.after(async()=>{review.close();await tool.close()})
  const data=await (await fetch(review.url+'api/data')).json()
  const url=review.url+'api/themeChange?change=0&key='+encodeURIComponent(data.candidates[0].key)
  const response=await (await fetch(url)).json()
  assert.equal(response.pairs[0].value,'rgb(237, 237, 237)')
  assert.equal(response.images.after,readFileSync(join(out,'theme-system-after.png')).toString('base64'))
  assert.ok(!JSON.stringify(response).includes(r.id))
  assert.doesNotMatch(JSON.stringify(response),/#pickup|selector|取件码/)
  for(const bad of [url+'&size=390x720',url.replace('change=0','change=1'),url.split('key=')[0]+ 'key='+r.id])
    assert.equal((await fetch(bad)).status,400)
  await withBrowser(async b=>{
    for (const [app,width] of [[review,1024],[tool,320]] as const) {
      const tab=await b.newPage({viewport:{width,height:780}})
      tab.setDefaultTimeout(8000)
      await tab.goto(app.url)
      if (app===tool) {
        await tab.locator('#records [data-id="compare"]').click()
        await tab.locator('#changeTitle').click()
      }
      await tab.getByRole('button',{name:/看对照，取件码/}).click()
      const modal=tab.locator('#changeDialog'), choice=modal.getByLabel('对照尺寸')
      await modal.getByText('rgb(237, 237, 237)').waitFor()
      assert.equal(await choice.inputValue(),'theme')
      assert.deepEqual(await modal.locator('code').allTextContents(),['rgb(136, 136, 136)','rgb(237, 237, 237)'])
      assert.ok(await modal.evaluate(d=>d.scrollWidth<=d.clientWidth))
      assert.deepEqual((await auditPage(tab)).map(i=>i.id),[])
      await choice.selectOption('')
      await modal.getByText(/属性值相同/).waitFor()
      assert.deepEqual(await modal.locator('code').allTextContents(),['rgb(48, 48, 48)','rgb(48, 48, 48)'])
      await tab.close()
    }
  })
  writeFileSync(join(runDir(r.case,r.id),'theme-system-before.png'),'changed')
  assert.equal((await fetch(url)).status,400)
  assert.throws(()=>exportRun(r.case,r.id),/已变化/)
})

test('组合别的配色下保存的旧稿，以当前主画面原色判断是否需要复核另一主题',async()=>{
  for (const correct of [false,true]) {
    const {source,combine}=setup(correct?'stale-same':'stale-change',{correct})
    source.changes[0]!.from='rgb(136, 136, 136)'
    saveRun(source)
    const r=await combine(0,1)
    assert.equal(r.status,'candidate')
    assert.equal(r.changes.some(x=>x.themes),!correct)
    assert.equal(!!r.themeProof?.length,!correct)
  }
})

test('离线报告把页面浅色的实测变化排在主画面之前，断网关脚本后仍能从局部跳转到整屏',async()=>{
  const {saveReport}=await import('../src/report.ts')
  const {loadCase}=await import('../src/store.ts')
  const {pathToFileURL}=await import('node:url')
  const {auditPage}=await import('../src/audit.ts')
  const {combine}=setup('offline',{site:true,dark:true})
  const r=await combine(0,1), c=loadCase(r.case)
  // 交付前在工具里换过视口和系统偏好，仍然标注原来的实测条件。
  const file=saveReport({...c,colorScheme:'dark',screen:3,viewport:{...c.viewport,width:800}},r,true,{project:true,changes:true})
  const out=join(home,'取件码.html')
  const html=readFileSync(file,'utf8')
  assert.match(html,/1 项检查，1 项需要复核/)
  assert.match(html,/变化在页面浅色/)
  assert.match(html,/页面浅色 · 系统浅色 · 390×720 · 第 1 屏/)
  assert.match(html,/主画面 · 页面深色 · 系统浅色 · 390×720 · 第 1 屏/)
  assert.doesNotMatch(html,/800×720|第 3 屏/)
  assert.doesNotMatch(html,/<script|#pickup|123456|theme-page-before.png/)
  assert.equal(html.match(/data:image\/png;base64,/g)?.length,4)
  for (const side of ['before','after']) {
    const content=readFileSync(join(runDir(r.case,r.id),'theme-page-'+side+'.png')).toString('base64')
    assert.equal(html.split(content).length,2)
  }
  writeFileSync(out,html)
  rmSync(runDir(r.case,r.id),{recursive:true})
  await withBrowser(async b=>{
    for (const width of [320,1080]) {
      const page=await b.newPage({viewport:{width,height:820},offline:true,javaScriptEnabled:false,colorScheme:width===320?'dark':'light'})
      page.setDefaultTimeout(5000)
      const requests:string[]=[]
      page.on('request',req=>requests.push(req.url()))
      await page.goto(pathToFileURL(out).href)
      await page.locator('.jump').press('Enter')
      const card=page.locator('.change-card').first()
      const summary=card.locator(':scope > summary')
      assert.doesNotMatch(await summary.innerText(),/→/)
      await summary.press('Enter')
      const samples=card.locator('.sample')
      assert.equal(await samples.count(),2)
      assert.match(await samples.first().innerText(),/页面浅色[\s\S]*rgb\(119, 119, 119\).*rgb\(48, 48, 48\)/)
      assert.match(await samples.last().innerText(),/主画面.*页面深色[\s\S]*实测值相同/)
      assert.equal(await page.locator('.change-card').last().locator('.sample').count(),1)
      await samples.first().locator('summary').press('Enter')
      assert.equal(await card.locator('.crops rect:visible').count(),4)
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width)
      const ids=await card.locator('.crops use:visible').evaluateAll(uses=>uses.map(u=>u.getAttribute('href')))
      assert.equal(ids.length,2)
      await samples.first().locator('a').press('Enter')
      const section=page.locator(':target')
      assert.match(await section.innerText(),/页面浅色/)
      assert.deepEqual(await section.locator('image').evaluateAll(images=>images.map(i=>'#'+i.id)),ids)
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width)
      assert.deepEqual(requests,[pathToFileURL(out).href])
      await page.close()
    }
    const page=await b.newPage({offline:true})
    await page.goto(pathToFileURL(out).href)
    assert.deepEqual((await auditPage(page)).map(x=>x.id),[])
    await page.close()
  })
})
