import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { compareSizes } from '../src/scene.ts'
import { visualReport } from '../src/visual-report.ts'
import { comparisonChecklist } from '../src/comparison-checklist.ts'

function files(t:{after:(fn:()=>void)=>void}) {
  const dir=mkdtempSync(join(tmpdir(),'glow-tab-rows-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  return [join(dir,'before.html'),join(dir,'after.html')] as const
}
const source=readFileSync('test/fixtures/course-bookings.html','utf8')
const moved=source.replace(/(<li [^]*?<\/li>)(\s*)(<li [^]*?<\/li>)/,'$3$2$1')
const remove=(html:string)=>html.replace('aria-label="取消陶泥捏塑"','tabindex="-1" aria-label="取消陶泥捏塑"')
const size=['390x844']

test('订单换行后仍追踪同一入口，消失的取消操作标在改前截图，部分路径不能借用尚未采集的控件',async t=>{
  const [a,b]=files(t)
  writeFileSync(a,source)
  writeFileSync(b,moved)
  const compare=async(tabs=24)=>(await compareSizes(a,b,[],size,{tabs,visual:true})).results[0]
  const sorted=await compare()
  assert.deepEqual(sorted.keyboard!.rows.map(r=>r.after?.step),[4,5,6,1,2,3])
  assert.ok(sorted.findings.some(f=>f.rule==='tab-order'))
  assert.ok(!sorted.findings.some(f=>f.rule==='tab-backtrack'))
  const part=await compare(3)
  assert.deepEqual(part.keyboard!.rows.map(r=>[r.before?.step,r.after?.step]),[
    [1,undefined],[2,undefined],[3,undefined],[undefined,1],[undefined,2],[undefined,3],
  ])
  assert.ok(!part.findings.some(f=>f.rule==='tab-removed'))
  writeFileSync(b,remove(moved))
  const report=await compareSizes(a,b,[],size,{visual:true})
  const result=report.results[0]
  assert.deepEqual(result.keyboard!.rows.map(r=>r.after?.step),[4,5,undefined,1,2,3])
  const lost=result.findings.filter(f=>f.rule==='tab-removed')
  assert.equal(lost.length,1)
  assert.match(lost[0].message,/改前第 3 次/)
  const loc=lost[0].locations![0]
  assert.equal(loc.source,'previous')
  assert.equal(loc.tabStep,3)
  assert.ok(loc.box && loc.box.y<40)
  assert.match(loc.path,/li:nth-of-type\(1\).*button$/)
  assert.match(visualReport(report),/查看改前位置 · Tab 3<\/summary><svg[^>]*viewBox="0 [\d.]+ 390 150"/)
  assert.match(comparisonChecklist(report),/改前 Tab 3/)
  assert.doesNotMatch(JSON.stringify(report)+visualReport(report),/booking-clay|booking-print|row-path:|\.pdf|anchor":/)
})

test('按键顺序改变后焦点仍不可见算同一问题，换到另一行才算新增，真实位置使用改后坐标',async t=>{
  const [a,b]=files(t)
  const hide=(html:string,row:string)=>html.replace('</style>','[data-testid="booking-'+row+'"] button:focus-visible{outline:none}</style>')
  writeFileSync(a,source)
  writeFileSync(b,hide(source,'clay'))
  const first=await compareSizes(a,b,[],size)
  const rule='focus-invisible'
  for (const [row,same] of [['clay',true],['print',false]] as const) {
    writeFileSync(b,hide(moved,row))
    const out=await compareSizes(a,b,[],[],{against:first.recheck})
    const f=out.results[0].findings.find(f=>f.rule===rule)!
    assert.equal(f.locations![0].tabStep,same?6:3)
    assert.equal(f.locations![0].box!.y>40,same)
    assert.equal(out.delta!.kept.some(h=>h.rule===rule),same)
    for (const part of [out.delta!.added,out.delta!.absent]) assert.equal(part.some(h=>h.rule===rule),!same)
  }
})

test('非原生焦点有测试标识时能跟随移动，隐藏和重新加入路径的控件不抢占已配对位置',async t=>{
  const [a,b]=files(t)
  const page=(order:string,hide='')=>'<!doctype html><html lang="zh"><title>操作</title><main><h1>选择</h1>'+
    order.split('').map(k=>'<div data-testid="private-'+k+'" tabindex="0" '+(hide===k?'hidden':'')+'>'+k+'</div>').join('<hr>')+'</main></html>'
  const compare=async(old:string,current:string)=>{
    writeFileSync(a,old)
    writeFileSync(b,current)
    const {results:[r]}=await compareSizes(a,b,[],size)
    assert.doesNotMatch(JSON.stringify(r.keyboard),/private-|anchor|id":/)
    return r.keyboard!.rows.map(x=>[x.before?.step,x.after?.step])
  }
  assert.deepEqual(await compare(page('AB'),page('CA','A')),[[1,undefined],[2,undefined],[undefined,1]])
  assert.deepEqual(await compare(page('CA','A'),page('AB')),[[1,undefined],[undefined,1],[undefined,2]])
  assert.deepEqual(await compare(page('AB'),page('BA')),[[1,2],[2,1]])
})

test('保留已有的带编号 ID 配对，稳定 ID 与测试标识冲突时不强行交换焦点',async t=>{
  const [a,b]=files(t)
  const btn=(id:string,test='')=>'<button id="'+id+'" data-testid="'+test+'">操作</button>'
  const check=async(old:string,next:string)=>{
    const base='<!doctype html><html lang="zh"><title>控制</title><main>'
    writeFileSync(a,base+old+'</main></html>')
    writeFileSync(b,base+next+'</main></html>')
    const {results:[r]}=await compareSizes(a,b,[],size)
    return r.keyboard!.rows.map(r=>r.after?.step)
  }
  assert.deepEqual(await check(btn('action-1')+btn('action-2'),btn('action-2')+btn('action-1')),[2,1])
  assert.deepEqual(await check(btn('open','first')+btn('close','second'),btn('close','first')+btn('open','second')),[1,2])
})
