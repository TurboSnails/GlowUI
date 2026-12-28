import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { withBrowser } from '../src/browser.ts'
import { measurePage } from '../src/measure.ts'
import { fieldFindings } from '../src/form-comparison.ts'
import { compareFiles, compareSizes } from '../src/scene.ts'
import { visualReport } from '../src/visual-report.ts'

const html=readFileSync('test/fixtures/return-proof.html','utf8')
const single=html.replace('accept="image/*" multiple','accept="application/pdf"')
const secrets=/private-|application\/pdf|image\/\*|\.customfile|\/fakepath/
const files=()=>{
  const dir=mkdtempSync(join(tmpdir(),'glow-picker-'))
  return {a:join(dir,'a.html'),b:join(dir,'b.html'),clean:()=>rmSync(dir,{recursive:true,force:true})}
}

test('可见上传标签对应的文件框失去多选，像素与 Tab 不变，浏览器选择器确认实际变化',async t=>{
  await withBrowser(async browser=>{
    const page=await browser.newPage()
    try {
      for(const sample of [html,single]) {
        await page.setContent(sample)
        const [chooser]=await Promise.all([page.waitForEvent('filechooser',{timeout:5000}),page.locator('label').click()])
        assert.equal(chooser.isMultiple(),sample===html)
      }
    } finally {await page.context().close()}
  })
  const {a,b,clean}=files()
  t.after(clean)
  writeFileSync(a,html)
  writeFileSync(b,single)
  const report=await compareFiles(a,b,[],'390x844',{visual:true})
  assert.equal(report.visual?.pixels,0)
  assert.ok(report.keyboard?.rows.every(r=>r.issues.length===0))
  assert.equal(report.verdict,'fail')
  assert.deepEqual(report.findings.map(f=>[f.rule,f.level]),[['field-upload','fail'],['field-accept','warn']])
  assert.match(report.findings[0]!.message,/第 1 个上传入口.*多选.*单选/)
  assert.match(report.findings[1]!.testHint!,/文件类型/)
  assert.equal(report.findings[0]!.locations![0]!.path,'body > main > form > label')
  assert.ok(report.findings[0]!.locations![0]!.box)
  assert.doesNotMatch(JSON.stringify(report)+visualReport(report),secrets)
  writeFileSync(b,html.replace('for="proof"','for="private-lost"'))
  const lost=await compareFiles(a,b,[],'390x844',{visual:true,tabs:0})
  assert.equal(lost.verdict,'fail')
  assert.equal(lost.visual?.pixels,0)
  assert.match(lost.findings[0]!.message,/不再关联文件框/)
  assert.equal(lost.findings[0]!.locations![0]!.source,undefined)
  assert.doesNotMatch(JSON.stringify(lost),secrets)
})

test('视觉隐藏的文件框从标签读取焦点变化，去掉轮廓时提示，无文件框截图泄露',async t=>{
  const {a,b,clean}=files()
  t.after(clean)
  writeFileSync(a,html)
  writeFileSync(b,html.replace('outline:3px solid #185440','outline:none'))
  const report=await compareFiles(a,b,[],'390x844',{visual:true,previews:true})
  assert.equal(report.visual?.pixels,0)
  assert.deepEqual(report.findings.map(f=>f.rule),['focus-invisible'])
  const step=report.keyboard!.rows[0]!
  assert.equal(step.before?.status,'changed')
  assert.equal(step.after?.status,'unchanged')
  assert.equal(step.after?.path,'body > main > form > input')
  assert.equal(step.before?.preview,undefined)
  assert.equal(step.after?.preview,undefined)
})

test('浏览器识别嵌套和外部关联，过滤器按集合核对，目录、禁用和相机偏好分开报告，全程不触发选择',async()=>{
  await withBrowser(async browser=>{
    const page=await browser.newPage()
    const events:string[]=[]
    page.on('filechooser',()=>{events.push('picker')})
    try {
      const read=async(body:string,mode:'rewrite'|'project'='project')=>{
        await page.setContent('<!doctype html><form id="f">'+body+'</form><form id="g"></form>')
        await page.evaluate(()=>{
          for (const type of ['click','change','input','submit','invalid','formdata'])
            document.addEventListener(type,()=>document.body.dataset.event=type,true)
        })
        const result=await measurePage(page,false,true,mode)
        assert.equal(await page.locator('body').getAttribute('data-event'),null)
        return result
      }
      const hidden='<input type="file" hidden id="private-file" name="private-token" accept="IMAGE/*,.customfile" capture="ENVIRONMENT">'
      const label='<label for="private-file">选择</label>'
      const start=await read(label+hidden)
      const changes=async(s:string)=>fieldFindings(start,await read(s,'rewrite'),'project')
      assert.deepEqual(await changes('<label>选择'+hidden.replace('IMAGE/*,.customfile',' .CUSTOMFILE, image/*,image/* ').replace('ENVIRONMENT','environment')+'</label>'),[])
      assert.deepEqual(await changes((label+hidden).replaceAll('private-file','new-id')),[])
      const spare=hidden.replace('private-file','private-spare')
      const moved=fieldFindings(await read(label+hidden+spare),await read(label.replace('private-file','private-spare')+hidden+spare))
      assert.match(moved[0]!.message,/其他文件框/)
      const changed=await changes(label+hidden.replace('ENVIRONMENT','user'))
      assert.deepEqual(changed.map(f=>[f.rule,f.level]),[['field-capture','warn']])
      assert.match(changed[0]!.message,/后置.*前置/)
      const ext=await changes(label+hidden.replace('.customfile','.other'))
      assert.deepEqual(ext.map(f=>[f.rule,f.level]),[['field-accept','warn']])
      assert.doesNotMatch(JSON.stringify([ext,changed]),secrets)
      for (const [attr,expected] of [['webkitdirectory',/文件夹/],['required',/必填/],['disabled',/禁用/],['form="g"',/表单/]] as const) {
        const issues=await changes(label+hidden.replace('hidden',attr+' hidden'))
        assert.equal(issues.length,1)
        assert.equal(issues[0]!.level,'fail')
        assert.match(issues[0]!.message,expected)
      }
      const removed=await changes(hidden)
      assert.equal(removed[0]!.locations![0]!.source,'previous')
      const renamed=await changes(label+hidden.replace('private-token','private-id'))
      assert.match(renamed[0]!.message,/提交名称变化/)
      assert.doesNotMatch(JSON.stringify(renamed),secrets)
      const two=await read(label+label+hidden), next=await read(label+label+hidden.replace('hidden','multiple hidden'))
      assert.equal(fieldFindings(two,next).length,1)
      const direct='<input type="file" accept="image/*" id="private-file">'
      const first=await read(direct)
      const active=fieldFindings(first,await read(direct.replace('image/*','application/pdf')))
      assert.deepEqual(active.map(f=>[f.rule,f.level]),[['field-accept','warn']])
      assert.doesNotMatch(JSON.stringify(active),secrets)
      assert.equal(fieldFindings(first,await read(direct.replace('file" accept','file" multiple accept'))).length,1)
      const broken=fieldFindings(await read(label+direct),await read(label.replace('private-file','missing')+direct))
      assert.equal(broken.length,1)
      assert.match(broken[0]!.message,/不再关联/)
      assert.deepEqual(fieldFindings(await read(hidden),await read(hidden.replace('hidden','hidden multiple'))),[])
      assert.deepEqual(events,[])
    } finally {await page.context().close()}
  })
})

test('两个同形上传入口目标对调会拦截，按位置复查时标签换位仍能核对同一目标',async t=>{
  const {a,b,clean}=files()
  t.after(clean)
  const inputs='<input type="file" hidden id="private-one"><input type="file" hidden id="private-two">'
  const one='<label id="private-first" for="private-one">添加</label>'
  const two='<label id="private-second" for="private-two">添加</label>'
  const render=(x:string,y:string,s=inputs)=>'<!doctype html><html lang="zh"><title>附件</title><main><h1>附件</h1>'+s+x+y+'</main></html>'
  writeFileSync(a,render(one,two))
  writeFileSync(b,render(one.replace('private-one','private-two'),two.replace('private-two','private-one')))
  const swap=await compareFiles(a,b,[],'390x844',{tabs:0})
  assert.equal(swap.findings.filter(f=>f.rule==='field-upload' && f.message.includes('其他文件框')).length,2)
  const changed=inputs.replace('type="file"','type="file" multiple')
  writeFileSync(b,render(one,two,changed))
  const first=await compareSizes(a,b,[],['390x844','1280x800'],{tabs:0})
  writeFileSync(b,render(two,one,changed))
  const second=await compareSizes(a,b,[],[],{against:first.recheck,visual:true})
  assert.deepEqual(second.delta!.kept.filter(h=>h.rule==='field-upload').map(h=>h.ordinals),[[2],[2]])
  assert.doesNotMatch(JSON.stringify([first,second]),secrets)
})
