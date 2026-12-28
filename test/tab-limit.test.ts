import {test} from 'node:test'
import {PNG} from 'pngjs'
import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,writeFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {compareFiles,compareSizes} from '../src/scene.ts'
import {comparisonChecklist} from '../src/comparison-checklist.ts'
import {visualReport} from '../src/visual-report.ts'

const source=readFileSync('test/fixtures/group-registration.html','utf8')
const cut=source.replace('<button ','<button tabindex="-1" ')
const rule='tab-excluded',size='390x844'
function files(t:{after:(fn:()=>void)=>void}) {
  const dir=mkdtempSync(join(tmpdir(),'glow-keyboard-limit-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  return [join(dir,'a.html'),join(dir,'b.html')] as const
}

test('第 27 步的提交按钮退出 Tab，默认只提示设置风险，扩大上限才确认实际步数',async t=>{
  const [a,b]=files(t)
  writeFileSync(a,source)
  writeFileSync(b,cut)
  const sample=await compareFiles(a,b,[],size,{visual:true})
  assert.equal(sample.verdict,'manual')
  assert.equal(sample.visual?.pixels,0)
  assert.deepEqual(sample.findings.map(f=>f.rule),[rule])
  assert.match(sample.findings[0].message,/提交按钮.*tabindex/)
  assert.ok(sample.findings[0].locations![0].box)
  assert.equal(sample.findings[0].locations![0].tabStep,undefined)
  const keyboard=sample.keyboard!
  assert.equal(keyboard.rows.length,24)
  assert.equal(keyboard.coverage?.before,'limit')
  assert.equal(keyboard.coverage?.after,'limit')
  assert.match(visualReport(sample),/24 个焦点/)
  assert.match(comparisonChecklist(sample),/Tab 入口设置变化/)
  assert.doesNotMatch(JSON.stringify(sample)+visualReport(sample),/seat26|send-list/)
  const full=await compareFiles(a,b,[],size,{tabs:100})
  assert.equal(full.keyboard!.coverage,undefined)
  assert.deepEqual(full.findings.map(f=>f.rule),['tab-removed'])
  assert.equal(full.findings[0].locations![0].tabStep,27)
  assert.equal((await compareFiles(a,b,[],size,{tabs:0})).verdict,'pass')
  assert.equal((await compareFiles(a,a,[],size)).verdict,'pass')
})

test('未采集的 inert 区域和负 tabindex 按稳定入口追踪，不猜测复合控件的方向键路径',async t=>{
  const [a,b]=files(t)
  const button=(id:string,attr='')=>'<button data-testid="private-'+id+'" '+attr+'>操作</button>'
  const page=(content:string)=>'<!doctype html><html lang="zh"><title>页面</title><main><h1>表单</h1><input aria-label="起点">'+content+'</main></html>'
  const toolbar=(n:string)=>'<div role="toolbar" aria-label="工具">'+button('undo',n)+'</div>'
  const negative='tabindex="-1"'
  writeFileSync(a,page(button('one')+button('two')+toolbar('')))
  writeFileSync(b,page(button('one',negative)+button('two')+toolbar(negative)))
  const first=await compareSizes(a,b,[],[size],{tabs:1})
  assert.equal(first.results[0].findings.filter(f=>f.rule===rule).length,1)
  writeFileSync(b,page(button('two')+button('one',negative)+toolbar(negative)))
  const sorted=await compareSizes(a,b,[],[],{against:first.recheck})
  assert.equal(sorted.delta!.kept.filter(h=>h.rule===rule).length,1)
  assert.match(sorted.results[0].findings.find(f=>f.rule===rule)!.locations![0].path,/button:nth-of-type\(2\)/)
  writeFileSync(b,page('<div inert>'+button('two')+'</div>'+button('one')+toolbar('')))
  const next=await compareSizes(a,b,[],[],{against:first.recheck})
  assert.match(next.results[0].findings.find(f=>f.rule===rule)!.message,/inert/)
  for(const hits of [next.delta!.added,next.delta!.absent]) assert.ok(hits.some(h=>h.rule===rule))
  assert.doesNotMatch(JSON.stringify(next),/private-/)
})

test('区分初始焦点、恰好走完、单侧上限和达到 100 步，既有设置不重复提醒',async t=>{
  const [a,b]=files(t)
  const single='<button>保存</button>'
  const check=async(old:string,now:string,tabs:number)=>{
    const wrap=(body:string)=>'<!doctype html><html lang="zh"><title>确认</title><main><h1>操作</h1>'+body+'</main></html>'
    writeFileSync(a,wrap(old))
    writeFileSync(b,wrap(now))
    return compareFiles(a,b,[],size,{tabs})
  }
  const initial=single.replace('<button','<button autofocus')
  const auto=await check(initial,initial,2)
  assert.equal(auto.keyboard?.coverage?.before,'initial')
  assert.equal(auto.keyboard?.coverage?.canExtend,false)
  assert.equal((await check(single,single,1)).keyboard?.coverage,undefined)
  const half=await check(single+single,single,1)
  assert.equal(half.keyboard?.coverage?.before,'limit')
  assert.equal(half.keyboard?.coverage?.after,undefined)
  const long='<input aria-label="数量">'.repeat(101)+'<button tabindex="-1">保存</button>'
  const max=await check(long,long,100)
  assert.equal(max.keyboard?.coverage?.canExtend,false)
  assert.ok(!max.findings.some(f=>f.rule===rule))
})

test('固定按钮盖在字段上时只保留经验证的按钮画面。半透明、隐藏样式被覆盖和自定义字段保持灰框',async t=>{
  const [a,b]=files(t)
  const sample=(value:string,css:string,extra:string)=>'<!doctype html><html lang="zh"><title>保存</title><style>'+
    'input,button{box-sizing:border-box;position:fixed;top:20px;left:20px;width:200px;height:50px;border:none;color:white;background:black}'+
    'button{width:120px;background:rgb(20,80,60)}'+css+'</style><main><h1>提交</h1>'+
    '<input type="password" aria-label="密码" value="'+value+'"><button type="button">保存</button>'+extra+'</main></html>'
  const gray=[117,129,134,255]
  for(const [css,extra,restore] of [
    ['','',true],['button{opacity:.8}','',false],['input[type=password]{opacity:1!important}','',false],
    ['','<div contenteditable>备注</div>',false],
  ] as const) {
    writeFileSync(a,sample('private-code',css,extra))
    writeFileSync(b,sample('private-longer-password',css,extra))
    const result=await compareFiles(a,b,[],size,{visual:true,tabs:0})
    assert.equal(result.visual!.pixels,0)
    for (const screenshot of [result.visual!.before,result.visual!.after]) {
      const image=PNG.sync.read(Buffer.from(screenshot.data,'base64'))
      const pixel=(x:number,y:number)=>[...image.data.subarray((image.width*y+x)*4,(image.width*y+x+1)*4)]
      assert.deepEqual(pixel(32,40),restore?[20,80,60,255]:gray)
      assert.deepEqual(pixel(166,40),gray)
    }
  }
})
