import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { PNG } from 'pngjs'
import { compareFiles, compareSizes } from '../src/scene.ts'
import { withBrowser, openStatic } from '../src/browser.ts'
import { measure } from '../src/measure.ts'

const form = (n:number)=>`<!doctype html><html lang="zh"><title>填写信息</title>
<style>body{margin:0}input,textarea,select,div{display:block;box-sizing:border-box;width:280px;height:50px;margin:0;border:0;background:#eaf5f1;font:16px sans-serif}</style>
<main><h1 style="margin:0;height:50px">收货</h1>
<input id="private-account" aria-label="账号" value="private-account-${n}">
<input aria-label="密码" type="password" value="private-password-${n}">
<textarea aria-label="备注">private-note-${n}</textarea>
<select aria-label="客户"><option>private-customer-${n}</option></select>
<div contenteditable="true"><span>private-name-${n}</span></div>
<button type="button">确认</button></main></html>`
const files = (a:string,b:string) => {
  const dir=mkdtempSync(join(tmpdir(),'glowui-field-'))
  const before=join(dir,'before.html'),after=join(dir,'after.html')
  writeFileSync(before,a)
  writeFileSync(after,b)
  return {dir,before,after,clean:()=>rmSync(dir,{recursive:true,force:true})}
}
const size='390x600'
test('按位置复查表单，区分新增、保留和未检出的字段，不保留控件 ID 和输入值',async t=>{
  const base=form(1)
  const {before,after,clean}=files(base,base.replace('account-1','account-2').replace('password-1','password-2'))
  t.after(clean)
  const first=await compareSizes(before,after,[],[size,'390x844'],{tabs:0})
  writeFileSync(after,base.replace('password-1','password-2').replace('note-1','note-2'))
  const next=await compareSizes(before,after,[],[],{against:first.recheck,visual:true})
  for(const [kind,ordinal] of [['added',3],['kept',2],['absent',1]] as const) {
    assert.deepEqual(next.delta![kind].filter(h=>h.rule==='field-changed').map(h=>h.ordinals),[[ordinal],[ordinal]])
  }
  assert.doesNotMatch(JSON.stringify([first.recheck,next.recheck,next.delta]),/private-|账号|密码|备注|textarea|input/)
})

test('HTML 比较保留字段变动、结构路径和位置，终端、离线文件与 JSON 都不写表单原文',async t=>{
  const {dir,before,after,clean}=files(form(1),form(2))
  t.after(clean)
  const path=join(dir,'report.html')
  const run=(...args:string[])=>spawnSync(process.execPath,['src/cli.ts','check',before,after,'--size',size,'--tabs','0',...args],{encoding:'utf8'})
  const result=run('--visual',path,'--json')
  assert.equal(result.status,2,result.stderr)
  assert.ok(!result.stdout.includes('private-'))
  const data=JSON.parse(result.stdout)
  assert.ok(data.findings.some((f:any)=>f.rule==='field-changed' && f.locations[0].box && f.locations[0].path.includes('input')))
  const html=readFileSync(path,'utf8')
  assert.ok(!html.includes('private-'))
  assert.match(html,/已遮盖/)
  const plain=run()
  assert.equal(plain.status,2)
  assert.ok(!plain.stdout.includes('private-'))
  assert.match(plain.stdout,/表单/)
})
test('单独测量不会把密码作为正文交给后续流程',async ()=>{
  await withBrowser(async b=>{
    const {page}=await openStatic(b,form(1),{width:390,height:600})
    try { assert.ok(!JSON.stringify(await measure(page)).includes('private-password')) }
    finally {await page.context().close()}
  })
})

test('默认直接遮盖两张原图和差异像素，查看表单也不显示密码框，结论不变',async t=>{
  const {before,after,clean}=files(form(1),form(2))
  t.after(clean)
  const options={tabs:0,visual:true}
  const {visual:hidden,...a}=await compareFiles(before,after,[],size,options)
  const {visual:visible,...b}=await compareFiles(before,after,[],size,{...options,showFields:true})
  assert.deepEqual(a,b)
  assert.deepEqual(a,await compareFiles(before,after,[],size,{tabs:0}))
  assert.deepEqual(hidden!.covered,{before:5,after:5})
  assert.equal(hidden!.pixels,0)
  assert.equal(hidden!.mask,undefined)
  assert.ok(visible!.pixels!>0)
  assert.deepEqual(visible!.covered,{before:1,after:1})
  for (const side of ['before','after'] as const) {
    const pixels=(data:string)=>PNG.sync.read(Buffer.from(data,'base64'))
    const masked=pixels(hidden![side].data), original=pixels(visible![side].data)
    const gray=(p:PNG,y:number)=>{
      for(let row=y;row<y+50;row++){
        const line=p.data.subarray(row*p.width*4,(row*p.width+280)*4)
        if(!line.equals(Buffer.alloc(line.length,Buffer.from([117,129,134,255])))) return false
      }
      return true
    }
    for(const top of [50,100,150,200,250]){
      assert.ok(gray(masked,top),'遮盖区域 '+top)
      assert.equal(gray(original,top),top===100)
    }
  }
  await assert.rejects(compareFiles(before,after,[],size,{showFields:true}),/带图对照/)
})

test('密码同长度、选项同文案换值和同名单选按钮换位均可定位，提交按钮仍按可见文字核对',async t=>{
  const html=(n:number)=>`<!doctype html><html lang="zh"><title>选择配送</title><main><h1>收货</h1>
    <input type="password" aria-label="密码" value="private-${n}">
    <select aria-label="配送"><option value="private-${n}">当日达</option></select>
    <input aria-label="是" type="radio" name="receive" ${n===1?'checked':''}>
    <input aria-label="否" type="radio" name="receive" ${n===2?'checked':''}>
    <input type="submit" value="提交${n}"></main></html>`
  const {before,after,clean}=files(html(1),html(2))
  t.after(clean)
  const result=await compareFiles(before,after,[],size,{tabs:0})
  assert.ok(!JSON.stringify(result).includes('private-'))
  assert.equal(result.findings.filter(f=>f.rule==='field-changed').length,4)
  assert.ok(result.findings.some(f=>f.message.includes('提交2')))
  const same=await compareFiles(before,before,[],size,{tabs:0})
  assert.equal(same.verdict,'pass')
})

test('编辑区的文字超出原框也要遮住，只有内容变化时默认差异图不会留下字形',async t=>{
  const html=(text:string)=>`<!doctype html><html lang="zh"><title>备注</title><main><h1>发货</h1>
    <div contenteditable="true" style="width:18px;white-space:nowrap"><span>private-${text}</span></div></main></html>`
  const {before,after,clean}=files(html('old'),html('new'))
  t.after(clean)
  const {visual,...result}=await compareFiles(before,after,[],size,{tabs:0,visual:true})
  assert.equal(visual!.pixels,0)
  assert.ok(!JSON.stringify(result).includes('private-'))
  assert.ok(result.findings.some(f=>f.rule==='field-changed'))
})

test('画面和 Tab 路径相同时，能发现只读、必填和多值规则变化，忽略无效属性',async t=>{
  const original=readFileSync('test/fixtures/delivery-form.html','utf8')
  const {before,after,clean}=files(original,original.replace('id="name"','id="name" readonly'))
  t.after(clean)
  const result=await compareFiles(before,after,[],'390x650',{visual:true})
  assert.equal(result.visual?.pixels,0)
  assert.ok(result.keyboard!.rows.every(r=>r.issues.length===0))
  assert.equal(result.verdict,'fail')
  const field=result.findings.find(f=>f.rule==='field-changed')!
  assert.match(field.message,/只读/)
  assert.equal(field.locations![0]!.path,'body > main > input')
  const page=(added:boolean)=>`<!doctype html><html lang="zh"><title>收货</title><main><h1>配送</h1>
    <input type="checkbox" aria-label="自提" ${added?'readonly':''}>
    <input type="email" aria-label="邮箱" ${added?'multiple':''}>
    <input type="text" aria-label="地址" ${added?'multiple':''}>
    <textarea aria-label="备注" ${added?'required':''}></textarea>
    <textarea readonly aria-label="编号" ${added?'required':''}></textarea></main></html>`
  writeFileSync(before,page(false))
  writeFileSync(after,page(true))
  const rules=(await compareFiles(before,after,[],size,{tabs:0})).findings.filter(f=>f.rule==='field-changed')
  assert.equal(rules.length,2)
  assert.match(rules[0]!.message,/多值/)
  assert.match(rules[1]!.message,/必填/)
})

test('保存过横向滚动位置的网页按实际可见位置遮盖和定位',async t=>{
  const html=(n:number)=>`<!doctype html><html lang="zh" data-glowui-scroll="160,0"><title>订单</title>
    <body style="margin:0;width:900px"><main><input aria-label="备注" value="private-${n}"
    style="margin-left:170px;width:160px;height:44px;padding:0;border:none"></main></body></html>`
  const {before,after,clean}=files(html(1),html(2))
  t.after(clean)
  const report=await compareFiles(before,after,[],size,{tabs:0,visual:true})
  const image=PNG.sync.read(Buffer.from(report.visual!.after.data,'base64'))
  const gray=Buffer.alloc(160*4,Buffer.from([117,129,134,255]))
  for (let y=0;y<44;y++) {
    const start=(image.width*y+10)*4
    assert.ok(gray.equals(image.data.subarray(start,start+gray.length)))
  }
  const target=report.findings.find(f=>f.rule==='field-changed')!.locations![0]!.box!
  assert.equal(Math.round(target.x*image.width/100),10)
})
