import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { withBrowser } from '../src/browser.ts'
import { measurePage } from '../src/measure.ts'
import { fieldFindings } from '../src/form-comparison.ts'
import { compareFiles } from '../src/scene.ts'
import { visualReport } from '../src/visual-report.ts'

test('取件码键盘从数字改为文本，丢失完成键和验证码自动填充提示，只请人工确认',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'glow-key-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const a=join(dir,'a.html'),b=join(dir,'b.html')
  const html=readFileSync('test/fixtures/pickup-code.html','utf8')
  writeFileSync(a,html.replace('inputmode="numeric"','inputmode="numeric" enterkeyhint="done" autocomplete="one-time-code"'))
  writeFileSync(b,html.replace('inputmode="numeric"','inputmode="text"'))
  const r=await compareFiles(a,b,[],'390x844',{visual:true})
  assert.equal(r.verdict,'manual')
  assert.equal(r.visual?.pixels,0)
  assert.deepEqual(r.keyboard?.rows.map(row=>row.issues),[[],[]])
  assert.deepEqual(r.findings.map(f=>[f.rule,f.level]),[['field-keyboard','warn'],['field-autofill','warn']])
  assert.match(r.findings[0]!.message,/数字.*文本.*完成/)
  assert.match(r.findings[1]!.message,/移除.*验证码/)
  assert.ok(r.findings.every(f=>f.locations?.[0]?.box && f.ordinal===1))
  assert.match(visualReport(r),/目标手机/)
})

test('键盘提示变化不能解释无关按钮的轮廓变色，保留像素提醒',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'glow-outline-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const a=join(dir,'a.html'),b=join(dir,'b.html')
  const source=readFileSync('test/fixtures/pickup-code.html','utf8').replace('button {border:0','button {outline:6px solid #164494;border:0')
  writeFileSync(a,source)
  writeFileSync(b,source.replace('#164494','#9b1818').replace('inputmode="numeric"','inputmode="text"'))
  const result=await compareFiles(a,b,[],'390x844',{visual:true,tabs:0})
  assert.ok(result.visual!.pixels!>0)
  assert.ok(result.findings.some(f=>f.rule==='field-keyboard'))
  assert.ok(result.findings.some(f=>f.rule==='unexplained-pixels'))
})

test('以浏览器识别的输入提示和所属表单默认值为准，忽略无效属性和私有分组名',async()=>{
  await withBrowser(async browser=>{
    const page=await browser.newPage()
    try {
      const read=async(s:string)=>{
        await page.setContent('<!doctype html>'+s)
        return measurePage(page,false,true,'project')
      }
      const changes=async(a:string,b:string)=>fieldFindings(await read(a),await read(b),'project')
      for(const [a,b] of [
        ['<input>','<input enterkeyhint="private-next" inputmode="private-key" autocomplete="private-token">'],
        ['<input autocomplete="section-private-abc SHIPPING   name">','<input autocomplete="section-private-def shipping name">'],
        ['<input inputmode="NUMERIC" enterkeyhint="Go">','<input inputmode="numeric" enterkeyhint="go">'],
        ['<input type="checkbox">','<input type="checkbox" inputmode="none" enterkeyhint="next">'],
        ['<input readonly>','<input readonly inputmode="none" autocomplete="email">'],
        ['<fieldset disabled><textarea></textarea></fieldset>','<fieldset disabled><textarea enterkeyhint="send"></textarea></fieldset>'],
        ['<input form="f"><form id="f" autocomplete="OFF"></form>','<input form="f" autocomplete="off"><form id="f"></form>']
      ] as const) assert.deepEqual(await changes(a,b),[],a)
      const off='<form autocomplete="off" id="f"><input name="autocomplete"></form><textarea form="f"></textarea>'
      assert.deepEqual((await changes(off,off.replace('autocomplete="off"',''))).map(f=>f.rule),['field-autofill','field-autofill'])
      const edited=await changes('<div contenteditable enterkeyhint="go"></div>','<div contenteditable enterkeyhint="next"></div>')
      assert.match(edited[0]!.message,/前往.*下一项/)
      const address='<input autocomplete="section-private-owner shipping street-address">'
      const changed=await changes(address,address.replace('shipping','billing'))
      assert.equal(changed[0]!.rule,'field-autofill')
      assert.doesNotMatch(JSON.stringify(changed),/private-|street-address|section-/)
    } finally {await page.context().close()}
  })
})
