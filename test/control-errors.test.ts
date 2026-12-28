import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import type { Page } from 'playwright-core'
import type { Control } from '../src/controls.ts'
import type { FitRecord } from '../src/store.ts'

const home=mkdtempSync(join(tmpdir(),'glow-errors-'))
process.env.GLOWUI_HOME=home
after(()=>rmSync(home,{recursive:true,force:true}))
const {compareFiles,compareSizes}=await import('../src/scene.ts')
const {visualReport}=await import('../src/visual-report.ts')
const {openStatic,withBrowser}=await import('../src/browser.ts')
const {measureComparison}=await import('../src/measure.ts')
const {auditPage}=await import('../src/audit.ts')
const {collectControls,semanticFindings,noteVariableControls,brokenControlErrors}=await import('../src/controls.ts')
const {fit,repeatFit}=await import('../src/pipeline.ts')
const {caseDir,fitDir,saveCase}=await import('../src/store.ts')
const source=readFileSync('test/fixtures/pickup-error.html','utf8')
const ref=' aria-errormessage="private-expired"'
const cut=source.replace(ref,'')
const size={width:390,height:844}
const secret=/private-|取件码已过期|最新短信/

test('填写说明与画面均未变化，仍能定位断开的错误提示，复查按控件计一次',async()=>{
  const a=join(home,'a.html'),b=join(home,'b.html')
  writeFileSync(a,source)
  writeFileSync(b,cut)
  const first=await compareFiles(a,b,[],'390x844',{visual:true})
  assert.equal(first.visual?.pixels,0)
  assert.equal(first.verdict,'manual')
  assert.deepEqual(first.findings.map(f=>f.rule),['control-error'])
  const issue=first.findings[0]!
  assert.match(issue.message,/输入框仍标为无效.*关联已断开/)
  assert.deepEqual(issue.locations!.map(p=>p.annotation),['described','errorHint'])
  assert.ok(issue.locations!.every(p=>p.box && p.source==='previous'))
  const html=visualReport(first)
  assert.match(html,/查看原错误提示[\s\S]*#vd-before/)
  assert.match(html,/复查方法.*相同的无效输入/)
  assert.doesNotMatch(JSON.stringify(first.findings)+JSON.stringify(first.recheck)+html,secret)
  const next=await compareSizes(a,a,[],[],{against:first.recheck})
  assert.equal(next.verdict,'pass')
  assert.deepEqual(next.delta!.absent,[{size:'390x844',rule:'control-error',count:1}])
})

async function read(page:Page) {
  const {m}=await measureComparison(page)
  await auditPage(page)
  const controls=await collectControls(page,m)
  assert.ok(controls)
  return controls
}

test('按浏览器暴露的无效状态与关联目标核对，区分错误、预留、缺失、空节点和隐藏文字',async()=>{
  await withBrowser(async b=>{
    const {page}=await openStatic(b,source,size)
    const version=async(html:string)=>{
      await page.setContent(html)
      return read(page)
    }
    const base=await read(page)
    assert.match(base[0]!.error!.key!,/^[a-f0-9]{64}$/)
    assert.doesNotMatch(JSON.stringify(base),secret)
    for (const equal of [source.replaceAll('private-expired','alert-1234'),
      source.replace('取件码已过期','取件码已过期<span aria-hidden="true">隐藏</span>'),
      source.replace(ref,' aria-errormessage="private-expired private-expired"')]) {
      assert.deepEqual(semanticFindings(base,await version(equal)),[])
    }
    const inactive=source.replace(' aria-invalid="true"',' aria-invalid="false"').replace('<p role="alert"','<p hidden role="alert"')
    const ok=await version(inactive)
    assert.deepEqual(brokenControlErrors(ok),[])
    assert.deepEqual(semanticFindings(ok,await version(inactive.replace(ref,''))),[])
    assert.deepEqual(semanticFindings(base,ok).map(f=>f.rule),['control-invalid'])
    assert.deepEqual(semanticFindings(ok,base).map(f=>f.rule),['control-invalid'])
    const ordinary=await version(cut)
    assert.deepEqual(brokenControlErrors(ordinary),[])
    for (const broken of [source.replace(ref,' aria-errormessage="missing"'),source.replace('<p role="alert"','<p hidden role="alert"'),
      source.replace('<p role="alert"','<p aria-hidden="true" role="alert"'),source.replace(/>取件码已过期.*<\/p>/,'></p>')]) {
      const changed=await version(broken)
      assert.deepEqual(brokenControlErrors(changed).map(f=>f.rule),['control-error-broken'])
      assert.deepEqual(semanticFindings(base,changed).map(f=>f.rule),['control-error-broken'])
    }
    const x=source.replace(ref,' aria-errormessage="private-expired private-hint"')
    const old=await version(x)
    const swapped=await version(x.replace('private-expired private-hint','private-hint private-expired'))
    const [changed]=semanticFindings(old,swapped)
    assert.match(changed!.message,/错误提示发生变化/)
    assert.equal(changed!.locations!.length,3)
    assert.doesNotMatch(JSON.stringify(changed),secret)
    assert.deepEqual(semanticFindings(base,ordinary,false)[0]!.locations,[ordinary[0]!.location])
    const legacy:Control={...base[0]!,error:undefined}
    assert.deepEqual(semanticFindings([legacy],ordinary),[])
    assert.equal(semanticFindings([{...legacy,error:{invalid:true,key:null}}],ordinary)[0]!.rule,'control-error-unavailable')
    noteVariableControls(base,ordinary)
    assert.equal(semanticFindings(base,ordinary)[0]!.rule,'control-error-variable')
  })
})

test('错误提示隐藏的通用提醒只在同一控件合并，不掩盖另一条 ARIA 属性错误',async()=>{
  const a=join(home,'before.html'),b=join(home,'hidden.html')
  writeFileSync(a,source)
  const hidden=source.replace('<p role="alert"','<p aria-hidden="true" role="alert"')
  writeFileSync(b,hidden)
  const first=await compareFiles(a,b,[],'390x844',{tabs:0})
  assert.deepEqual(first.findings.map(f=>f.rule),['control-error-broken'])
  writeFileSync(b,hidden.replace('<button ','<button aria-pressed="wrong" '))
  const mixed=await compareFiles(a,b,[],'390x844',{tabs:0})
  const aria=mixed.findings.find(f=>f.rule==='axe-aria-valid-attr-value')
  assert.equal(aria?.locations?.length,1)
  assert.match(aria!.locations![0]!.path,/button/)
  assert.ok(mixed.findings.some(f=>f.rule==='control-error-broken'))
})

test('原网页保存关联摘要供跨次核对，错误引用损坏仅计一次，修订后可确认未再检出',async()=>{
  const id='pickup'
  saveCase({id,title:id,source:{kind:'html',path:'index.html'},viewport:{...size,scale:1},locked:[],platform:'web'})
  const file=join(caseDir(id),'index.html'),log=join(fitDir(id),'390x844','result.json')
  writeFileSync(file,source)
  await fit(id,undefined,[size])
  const json=readFileSync(log,'utf8')
  const baseline:FitRecord=JSON.parse(json)
  const key=baseline.controls![0]!.error!.key!
  assert.match(key,/^[a-f0-9]{64}$/)
  assert.doesNotMatch(json,secret)
  writeFileSync(file,cut)
  const [first]=await repeatFit(id,id)
  assert.equal(first!.delta!.added.count,1)
  assert.deepEqual(first!.findings.map(f=>f.rule),['control-error'])
  const {saveReport}=await import('../src/report.ts')
  const {loadCase}=await import('../src/store.ts')
  const report=readFileSync(saveReport(loadCase(id),undefined,true),'utf8')
  assert.doesNotMatch(report,secret)
  assert.ok(!report.includes(key))
  assert.match(report,/查看原错误提示/)
  writeFileSync(file,source.replace('<p role="alert"','<p aria-hidden="true" role="alert"'))
  const [broken]=await repeatFit(id,id)
  assert.equal(broken!.delta!.added.count,1,JSON.stringify(broken!.findings))
  assert.deepEqual(broken!.findings.map(f=>f.rule),['control-error-broken'])
  assert.equal((await repeatFit(id,id))[0]!.delta!.kept.count,1)
  writeFileSync(file,source)
  assert.equal((await repeatFit(id,id))[0]!.delta!.absent.count,1)
})
