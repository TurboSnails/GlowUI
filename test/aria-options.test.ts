import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {PNG} from 'pngjs'
import {compareFiles} from '../src/scene.ts'
import {visualReport} from '../src/visual-report.ts'
import {withBrowser} from '../src/browser.ts'
import {measurePage} from '../src/measure.ts'
import {fieldFindings} from '../src/form-comparison.ts'
import {findingText} from '../src/check.ts'

const options=`<li role="option" aria-selected="true">private-am</li>
<li role="option" aria-selected="false"><span>private-pm</span></li>`
const html=(items=options, open=false)=>`<!doctype html><html lang="zh"><title>配送</title>
<style>body,h1,ul,li{margin:0;padding:0}h1,button,li{display:block;width:250px;height:50px;box-sizing:border-box}ul{width:250px;list-style:none}</style>
<main><h1>配送</h1>
<button aria-expanded="${open}" role="combobox" aria-label="配送时段" aria-controls="private-menu">private-am</button></main>
<ul ${open?'':'hidden'} role="listbox" aria-label="配送时段" id="private-menu">${items}</ul></html>`
function setup(){
  const dir=mkdtempSync(join(tmpdir(),'glowui-aria-'))
  const a=join(dir,'a.html'),b=join(dir,'b.html')
  return {
    compare(old:string,next:string,tabs=0){
      writeFileSync(a,old)
      writeFileSync(b,next)
      return compareFiles(a,b,[],'390x650',{visual:true,tabs,previews:true})
    },
    clean:()=>rmSync(dir,{recursive:true,force:true}),
  }
}
test('项目复查保留设计稿选择器，提示只用结构路径，原有加载状态不重复提醒', async () => {
  await withBrowser(async browser => {
    const page = await browser.newPage()
    try {
      await page.setContent(html().replace('<button ', '<button id="private-trigger" '))
      const read = () => measurePage(page,false,true,'project')
      const before = await read()
      assert.equal(before.m.nodes[before.fields[0]!.index]!.selector,'#private-trigger')
      await page.locator('li').last().evaluate(el=>el.setAttribute('aria-disabled','true'))
      const disabled = await read()
      const issues = fieldFindings(before, disabled, 'project')
      assert.deepEqual(issues.map(f=>f.rule),['field-changed'])
      assert.match(findingText(issues[0]!),/禁用.*body > main > button/)
      assert.doesNotMatch(JSON.stringify(issues),/private-/)
      await page.locator('ul').evaluate(el=>el.setAttribute('aria-busy','true'))
      const loading = await read()
      assert.deepEqual(fieldFindings(disabled, loading, 'project').map(f=>f.level),['warn'])
      assert.deepEqual(fieldFindings(loading, await read(), 'project'),[])
      assert.deepEqual(fieldFindings(loading, disabled, 'project'),[])
      assert.equal(fieldFindings(loading, loading)[0]?.rule,'field-options-incomplete')
      assert.equal(await page.locator('button').getAttribute('aria-expanded'),'false')
    } finally { await page.close() }
  })
})

test('折叠的组合框能检查外置列表，选项禁用后在触发按钮上定位，忽略弹层本身的隐藏',async t=>{
  const {compare,clean}=setup()
  t.after(clean)
  const report=await compare(html(),html(options.replace('aria-selected="false"','aria-disabled="true" aria-selected="false"')),8)
  assert.equal(report.verdict,'fail')
  assert.equal(report.visual?.pixels,0)
  const finding=report.findings.find(f=>f.options)!
  assert.equal(finding.locations![0]!.path,'body > main > button')
  assert.ok(finding.locations![0]!.box)
  assert.deepEqual(finding.options,{before:{total:2,available:2},after:{total:2,available:1},changes:[{kind:'disabled',count:1,before:2,after:2}]})
  assert.ok(!report.keyboard!.rows[0]!.after!.preview)
  assert.ok(!JSON.stringify(report).includes('private-'))
})
test('展开的自定义列表及按钮都遮盖，原文不进入文字提示、状态或离线文件',async t=>{
  const {compare,clean}=setup()
  t.after(clean)
  const report=await compare(html(options,true),html(options.replace('private-pm','private-new'),true))
  assert.ok(!JSON.stringify(report).includes('private-'))
  assert.ok(!visualReport(report).includes('private-'))
  assert.equal(report.visual?.pixels,0)
  assert.ok(report.findings.some(f=>f.options?.changes.some(c=>c.kind==='label')))
  for(const side of ['before','after'] as const){
    const image=PNG.sync.read(Buffer.from(report.visual![side].data,'base64'))
    for(const y of [55,78,120,174]){
      const start=4*y*image.width
      assert.ok(image.data.subarray(start,start+4*250).equals(Buffer.alloc(4*250,Buffer.from([117,129,134,255]))))
    }
  }
})

test('只保存部分选项、加载中或引用失效时说明原因，不推断删除和选中项变化',async t=>{
  const {compare,clean}=setup()
  t.after(clean)
  for (const [next,reason] of [
    [html('<li role="option" aria-setsize="30" aria-posinset="11">private-third</li>'),'部分选项'],
    [html('<li role="option" aria-setsize="-1">private-third</li>'),'部分选项'],
    [html(''),'未保存选项'],
    [html(options).replace('hidden role','hidden aria-busy="true" role'),'加载'],
    [html().replace('id="private-menu"','id="different"'),'关联'],
    [html().replace('</html>','<div id="private-menu" hidden></div></html>'),'关联'],
  ]) {
    const report=await compare(html(),next!)
    assert.equal(report.verdict,'manual',reason)
    assert.ok(report.findings.some(f=>f.rule==='field-options-incomplete' && f.message.includes(reason!)),reason)
    assert.ok(!report.findings.some(f=>f.options || f.rule==='field-changed'))
    assert.ok(!visualReport(report).includes('private-'))
  }
})

test('输入组合框用旧式 aria-owns 关联列表，焦点和随机 id 改变不等于选中项改变',async t=>{
  const {compare,clean}=setup()
  t.after(clean)
  const input=html().replace(/<button .*?<\/button>/,'<input role="combobox" aria-label="时间" value="private-am" aria-expanded="false" aria-owns="private-menu" aria-activedescendant="first">')
    .replace('role="option" aria-selected="true"','id="first" role="option" aria-selected="true"')
    .replace('role="option" aria-selected="false"','id="second" role="option" aria-selected="false"')
  const focus=input.replace('descendant="first"','descendant="second"').replaceAll('private-menu','private-random')
  assert.equal((await compare(input,focus)).verdict,'pass')
  const changed=focus.replaceAll(/aria-selected="(true|false)"/g,(_,v)=>'aria-selected="'+(v==='true'?'false':'true')+'"')
  const result=await compare(input,changed)
  assert.ok(result.findings.some(f=>f.rule==='field-changed' && f.message.includes('选中')))
  assert.ok(!JSON.stringify(result).includes('private-'))
  assert.equal(result.visual?.pixels,0)
})

test('独立多选列表识别 checked、分组禁用和外部拥有的项，改前改后不重复计数',async t=>{
  const {compare,clean}=setup()
  t.after(clean)
  const list=`<!doctype html><html lang="zh"><title>自提</title><main><h1>选择</h1>
    <div role="listbox" aria-label="自提点" tabindex="0" aria-multiselectable="true" aria-owns="remote">
      <div role="group" aria-labelledby="title"><b id="title">private-stores</b>
        <div role="option" aria-checked="false">private-north</div>
        <div role="option" aria-checked="true">private-east</div>
      </div>
    </div></main>
    <div role="option" id="remote" aria-checked="false">private-west</div></html>`
  const next=list.replace('role="group"','role="group" aria-disabled="true"').replace('id="remote" aria-checked="false"','id="remote" aria-checked="true"')
  const report=await compare(list,next)
  const finding=report.findings.find(f=>f.options)!
  assert.equal(finding.options?.before.total,3)
  assert.equal(finding.options?.after.available,1)
  assert.deepEqual(finding.options?.changes,[{kind:'disabled',count:2,before:1,after:1}])
  assert.match(finding.message,/选中内容变化/)
  assert.ok(!visualReport(report).includes('private-'))
  assert.equal(report.visual?.pixels,0)
})

test('组合框含内嵌列表时改名不算改选中值，列表在显示或折叠状态下只计一次',async t=>{
  const {compare,clean}=setup()
  t.after(clean)
  const popup=(items:string)=>`<!doctype html><html lang="zh"><title>选择</title>
    <main><h1>配送</h1><div role="combobox" aria-label="配送时段" aria-expanded="true" aria-controls="times" tabindex="0">
    <span>private-am</span><ul role="listbox" aria-label="时段" id="times">${items}</ul></div></main></html>`
  const report=await compare(popup(options),popup(options.replace('private-pm','private-late')))
  assert.equal(report.findings.filter(f=>f.options).length,1)
  const finding=report.findings.find(f=>f.options)!
  assert.equal(finding.options!.changes[0]!.kind,'label')
  assert.doesNotMatch(finding.message,/选中内容变化/)
  assert.ok(!visualReport(report).includes('private-'))
})

test('组合框由外层容器声明时仍然检查内部输入框，定位和只读提示落在可编辑区域',async t=>{
  const {compare,clean}=setup()
  t.after(clean)
  const widget=(n:number,lock:string)=>html().replace(/<button .*?<\/button>/,
    `<div role="combobox" aria-label="时段" aria-expanded="false" aria-owns="private-menu">
      <input aria-label="时段" aria-controls="private-menu" value="private-text-${n}" ${lock}>
    </div>`)
  for(const [next,reason] of [[widget(2,''),'内容变化'],[widget(1,'readonly'),'只读']] as const){
    const report=await compare(widget(1,''),next)
    assert.equal(report.verdict,'fail')
    const field=report.findings.find(f=>f.rule==='field-changed')!
    assert.ok(field.message.includes(reason))
    assert.match(field.locations![0]!.path,/div > input$/)
    assert.equal(report.visual?.pixels,0)
    assert.ok(!visualReport(report).includes('private-'))
  }
})
