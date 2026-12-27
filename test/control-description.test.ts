import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { compareFiles } from '../src/scene.ts'
import { visualReport } from '../src/visual-report.ts'

const pickup=readFileSync(new URL('./fixtures/pickup-code.html',import.meta.url),'utf8')
const ref='aria-describedby="private-hint"'
const compare=(t:TestContext,before:string,after:string)=>{
  const dir=mkdtempSync(join(tmpdir(),'glowui-description-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const a=join(dir,'a.html'), b=join(dir,'b.html')
  writeFileSync(a,before)
  writeFileSync(b,after)
  return compareFiles(a,b,[],'390x844',{visual:true})
}

test('取件说明仍在，关联断开时在改前截图分别指出输入框和说明',async t=>{
  const report=await compare(t,pickup,pickup.replace(ref,''))
  assert.equal(report.visual?.pixels,0)
  assert.equal(report.verdict,'manual')
  assert.deepEqual(report.findings.map(f=>f.rule),['control-description'])
  const f=report.findings[0]!
  assert.match(f.message,/输入框.*说明.*丢失/)
  assert.deepEqual(f.locations!.map(l=>l.path),['body > main > input','body > main > p'])
  assert.ok(f.locations!.every(l=>l.source==='previous' && l.box))
  const html=visualReport(report)
  assert.match(html,/查看原控件[\s\S]*?#vd-before/)
  assert.match(html,/查看原说明[\s\S]*?#vd-before/)
  assert.doesNotMatch(JSON.stringify(report.findings)+html,/private-hint|输入取件短信|descriptionKey/)
})

test('按实际读屏说明比较隐藏引用、多段顺序、等价改写与回退，新增说明不提醒',async t=>{
  const base=pickup.replace(ref,'aria-describedby="private-one private-two" aria-description="private-fallback"')
    .replace('</main>','<span hidden id="private-one">private-aaa</span><span hidden id="private-two">private-bbb</span></main>')
  const direct=pickup.replace(ref,'aria-description="private-aaa   private-bbb"')
  const bare=pickup.replace(ref,'')
  for (const [old,next] of [[base,direct],[bare,direct],[base,base.replace('private-fallback','private-other')]] as const) {
    const result=await compare(t,old,next)
    assert.deepEqual(result.findings,[])
  }
  for (const next of [base.replace('private-one private-two','private-two private-one'),base.replace('aria-describedby="private-one private-two"',''),bare]) {
    const report=await compare(t,base,next)
    assert.deepEqual(report.findings.map(f=>f.rule),['control-description'])
    assert.match(report.findings[0]!.message,next===bare?/丢失/:/变化/)
    assert.equal(report.findings[0]!.locations?.length,1)
    assert.doesNotMatch(JSON.stringify(report.findings),/private-/)
  }
})

test('多段可见说明按引用顺序定位，隐藏部分不画框，说明优先于 title',async t=>{
  const old=pickup.replace(ref,'aria-describedby="last private-hidden private-hint" title="private-backup"')
    .replace('</main>','<p id="last">请先确认柜号。</p><span id="private-hidden" hidden>private-extra</span></main>')
  const same=await compare(t,old,old.replace('private-backup','private-replaced'))
  assert.deepEqual(same.findings,[])
  const next=old.replace('last private-hidden private-hint','private-hint private-hidden last')
  const result=await compare(t,old,next)
  assert.deepEqual(result.findings.map(f=>f.rule),['control-description'])
  const places=result.findings[0]!.locations!
  assert.deepEqual(places.map(p=>p.annotation),['described','hint','hint'])
  assert.ok(places[1]!.box!.y>places[2]!.box!.y)
  assert.doesNotMatch(JSON.stringify(result.findings),/private-|柜号/)
})

test('说明采集失败时保留其他控件的结果，旧记录或波动数据不判定为说明丢失',async()=>{
  const {openStatic,withBrowser}=await import('../src/browser.ts')
  const {measureComparison}=await import('../src/measure.ts')
  const {collectDescriptions}=await import('../src/control-descriptions.ts')
  const {noteVariableControls,semanticFindings}=await import('../src/controls.ts')
  await withBrowser(async browser=>{
    const {page}=await openStatic(browser,pickup.replace('<button ','<button aria-description="private-next" '),{width:390,height:844})
    try {
      const {m}=await measureComparison(page)
      const controls=m.nodes.filter(n=>n.control).map(n=>({
        role:'button' as const,named:true,key:'stable',textKey:'stable',location:{path:n.structure??n.selector},description:{key:'' as string|null},
      }))
      await page.locator('input').evaluate(el=>el.remove())
      await collectDescriptions(page,m,controls)
      const [missing,ok]=controls
      assert.ok(missing && ok)
      assert.equal(missing.description.key,null)
      assert.match(ok.description.key!,/^[0-9a-f]{64}$/)
      const prior={...missing,description:{key:'old'}}
      assert.equal(semanticFindings([prior],[missing])[0]!.rule,'control-description-unavailable')
      const bare={...ok,description:{key:''}}
      noteVariableControls([ok],[bare])
      assert.equal(semanticFindings([ok],[bare])[0]!.rule,'control-description-variable')
      assert.deepEqual(semanticFindings([{...ok,description:undefined}],[bare]),[])
    } finally {await page.context().close()}
  })
})
