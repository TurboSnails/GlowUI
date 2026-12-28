import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import type { Page } from 'playwright-core'

const home=mkdtempSync(join(tmpdir(),'glow-groups-'))
process.env.GLOWUI_HOME=home
after(()=>rmSync(home,{recursive:true,force:true}))
const {compareFiles,compareSizes}=await import('../src/scene.ts')
const {visualReport}=await import('../src/visual-report.ts')
const {openStatic,withBrowser}=await import('../src/browser.ts')
const {measureComparison}=await import('../src/measure.ts')
const {auditPage}=await import('../src/audit.ts')
const {collectControls,semanticFindings,noteVariableControls}=await import('../src/controls.ts')
const source=readFileSync('test/fixtures/delivery-options.html','utf8')
const swapped=source.replace(/aria-labelledby="private-(call|receipt)"/g,(_,k)=>
  'aria-labelledby="private-'+(k==='call'?'receipt':'call')+'"')
const size={width:390,height:844}
const secret=/private-|电话联系|随包裹附上/

test('两道是非题互换标题，像素和选项均未变，按题提示并分别复查',async()=>{
  const a=join(home,'a.html'),b=join(home,'b.html')
  writeFileSync(a,source)
  writeFileSync(b,swapped)
  const first=await compareFiles(a,b,[],'390x844',{visual:true})
  assert.equal(first.visual?.pixels,0)
  assert.equal(first.verdict,'manual')
  assert.deepEqual(first.findings.map(f=>f.rule),['control-group','control-group'])
  for (const [i,f] of first.findings.entries()) {
    assert.match(f.message,/分组名称发生变化/)
    assert.deepEqual(f.locations!.map(p=>p.annotation),['described','groupHint'])
    assert.ok(f.locations!.every(p=>p.box && p.source==='previous'))
    assert.ok(f.locations![1]!.path.endsWith('h2:nth-of-type('+(i+1)+')'))
  }
  const html=visualReport(first)
  assert.match(html,/查看原分组标题[\s\S]*#vd-before/)
  assert.match(html,/复查方法.*读屏/)
  assert.doesNotMatch(JSON.stringify(first.findings)+JSON.stringify(first.recheck)+html,secret)
  writeFileSync(b,swapped.replace('aria-labelledby="private-receipt"','aria-labelledby="private-call"'))
  const next=await compareSizes(a,b,[],[],{against:first.recheck})
  const hit={size:'390x844',rule:'control-group',count:1}
  assert.deepEqual(next.delta!.absent,[hit])
  assert.deepEqual(next.delta!.kept,[hit])
  assert.deepEqual(next.delta!.added,[])
})

async function read(page:Page,html:string) {
  await page.setContent(html)
  const {m}=await measureComparison(page)
  await auditPage(page)
  const controls=await collectControls(page,m)
  assert.ok(controls)
  return controls
}

test('只比较实际生效的组名，能区分改 ID、改标记、失去分组、不可读、波动与旧记录',async()=>{
  await withBrowser(async b=>{
    const {page}=await openStatic(b,source,size)
    const base=await read(page,source)
    assert.doesNotMatch(JSON.stringify(base),secret)
    const attr='aria-labelledby="private-call"'
    for (const same of [source.replaceAll('private-call','id-234'),source.replace(attr,'aria-label="送达前需要电话联系吗？"'),
      source.replace(attr,attr+' aria-label="后备名称"'),source.replace('role="radiogroup"','role="group"')]) {
      assert.deepEqual(semanticFindings(base,await read(page,same)),[])
    }
    const cut=await read(page,source.replace(attr,''))
    for (const next of [cut,await read(page,source.replace('role="radiogroup"',''))]) {
      const result=semanticFindings(base,next)
      assert.equal(result.length,1)
      assert.match(result[0]!.message,/分组名称已丢失/)
      assert.deepEqual(semanticFindings(next,base),[])
      assert.deepEqual(semanticFindings(base,next,false)[0]!.locations,[next[0]!.location])
    }
    const legacy=base.map(({groups,...control})=>control)
    assert.deepEqual(semanticFindings(legacy,cut),[])
    assert.deepEqual(semanticFindings(base,legacy),[])
    const failed=structuredClone(base)
    failed[0]!.groups![0]!.key=null
    assert.deepEqual(semanticFindings(failed,cut).map(f=>f.rule),['control-group-unavailable'])
    noteVariableControls(base,await read(page,swapped))
    assert.deepEqual(semanticFindings(base,cut).map(f=>f.rule),['control-group-variable'])
  })
})

test('嵌套原生多选题保留内外两层，按生效的 legend 或 aria-label 定位，忽略无关按钮',async()=>{
  await withBrowser(async b=>{
    const {page}=await openStatic(b,source,size)
    const html='<fieldset><legend>外层</legend><fieldset><legend>内层</legend><label><input type="checkbox">开启</label><span role="checkbox" aria-checked="true">全部</span></fieldset></fieldset>'
    const base=await read(page,html)
    assert.equal(base.length,2)
    const flipped=await read(page,html.replace(/外层|内层/g,part=>part==='外层'?'内层':'外层'))
    assert.equal(semanticFindings(base,flipped).length,2)
    const both=await read(page,html.replaceAll('legend','span'))
    const results=semanticFindings(base,both)
    assert.deepEqual(results.map(f=>f.rule),['control-group','control-group'])
    assert.ok(results.every(f=>f.locations![1]!.path.endsWith(' > legend')))
    const custom=await read(page,html.replace('<fieldset>','<fieldset aria-label="替代">'))
    const changed=semanticFindings(custom,base)
    assert.equal(changed.length,1)
    assert.equal(changed[0]!.locations!.length,1)
    const buttons=html.replace(/<label>.*<\/span>/,'<button>保存</button>')
    assert.deepEqual(semanticFindings(await read(page,buttons),await read(page,buttons.replace('外层','其他'))),[])
  })
})

test('原网页跨次核对按组计数，报告可定位原题目，不输出名称或摘要',async()=>{
  const {fit,repeatFit}=await import('../src/pipeline.ts')
  const {caseDir,fitDir,saveCase,loadCase}=await import('../src/store.ts')
  const {saveReport}=await import('../src/report.ts')
  const id='delivery'
  saveCase({id,title:id,source:{kind:'html',path:'index.html'},viewport:{...size,scale:1},locked:[],platform:'web'})
  const file=join(caseDir(id),'index.html')
  writeFileSync(file,source)
  await fit(id,undefined,[size])
  const json=readFileSync(join(fitDir(id),'390x844','result.json'),'utf8')
  const key=JSON.parse(json).controls[0].groups[0].key
  assert.match(key,/^[a-f0-9]{64}$/)
  assert.doesNotMatch(json,secret)
  writeFileSync(file,swapped)
  const [first]=await repeatFit(id,id)
  assert.equal(first!.delta!.added.count,2)
  assert.deepEqual(first!.findings.map(f=>f.rule),['control-group','control-group'])
  const report=readFileSync(saveReport(loadCase(id),undefined,true),'utf8')
  assert.doesNotMatch(report,secret)
  assert.ok(!report.includes(key))
  assert.match(report,/查看原分组标题/)
})
