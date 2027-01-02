import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PreviewSnapshots } from '../src/preview-snapshots.ts'

const details={canTry:false,previous:2,review:1,riskModes:['large'],warnings:[],alternatives:[],readings:[],layoutRisk:true,onlyContrast:false,canTryColor:false}
const frame={width:320,height:740,boxes:[],png:Buffer.from('after'),before:Buffer.from('before')}
const frames={normal:frame,large:{...frame,png:Buffer.from('large')},spacing:frame}

test('阅读预览按实例隔离，只留最新一组，切换不会延长 90 秒期限',t=>{
  t.mock.timers.enable({apis:['setTimeout']})
  const cache=new PreviewSnapshots()
  const first=cache.save('a',frames,details)!
  assert.equal(new PreviewSnapshots().read(first,'a','normal'),undefined)
  assert.throws(()=>cache.read(first,'b','normal'),/已变化/)
  t.mock.timers.tick(80_000)
  const second=cache.save('a',frames,details)!
  assert.notEqual(first,second)
  assert.equal(cache.read(first,'a','normal'),undefined)
  t.mock.timers.tick(89_999)
  assert.equal(cache.read(second,'a','large')?.png,frames.large.png.toString('base64'))
  t.mock.timers.tick(1)
  assert.equal(cache.read(second,'a','spacing'),undefined)
})

test('阅读截图合计超过 16 MiB 时不留存，清理后不再返回旧图',()=>{
  const cache=new PreviewSnapshots()
  const token=cache.save('a',frames,details)!
  cache.clear()
  assert.equal(cache.read(token,'a','normal'),undefined)
  const heavy={...frames,normal:{...frame,png:Buffer.alloc(16*1024*1024)}}
  assert.equal(cache.save('b',heavy,details),undefined)
})

test('批量预览优先留风险画面，超限的单组不影响其他截图，过期后提示重新测量',t=>{
  t.mock.timers.enable({apis:['setTimeout']})
  const cache=new PreviewSnapshots()
  const batch=cache.beginBatch()
  const image={normal:{...frame,png:Buffer.alloc(6*1024*1024)}}
  const warning={...details,warnings:['新增文字裁切']}
  batch.capture('safe',image,details)
  batch.capture('risk',image,warning)
  batch.capture('ignored',{normal:{...frame,png:Buffer.alloc(17*1024*1024)}},warning)
  batch.capture('dark',image,warning)
  batch.capture('small',frames,details)
  const {token,sizes}=batch.finish('current',new Map())!
  assert.deepEqual(sizes,['risk','dark','small'])
  assert.throws(()=>cache.read(token,'current','normal','safe'),/请选择/)
  assert.throws(()=>cache.read(token,'current','large','risk'),/阅读模式/)
  assert.throws(()=>cache.read(token,'changed','spacing','small'),/变化/)
  assert.equal(cache.read(token,'current','spacing','small')?.fromBatch,true)
  t.mock.timers.tick(90_000)
  assert.throws(()=>cache.read(token,'current','normal','small'),/过期/)
})

test('停止或新一轮检查后，迟到的旧结果不能发布或清掉当前批次',()=>{
  const cache=new PreviewSnapshots()
  const stopped=cache.beginBatch()
  stopped.capture('a',frames,details)
  stopped.discard()
  stopped.capture('b',frames,details)
  assert.equal(stopped.finish('a',new Map()),undefined)
  const old=cache.beginBatch()
  old.capture('a',frames,details)
  const next=cache.beginBatch()
  next.capture('b',frames,details)
  assert.equal(old.finish('a',new Map()),undefined)
  old.discard()
  const {token,sizes}=next.finish('b',new Map())!
  next.discard()
  assert.deepEqual(sizes,['b'])
  assert.equal(cache.read(token,'b','normal','b')?.snapshot,token)
  cache.clear()
  assert.throws(()=>cache.read(token,'b','normal','b'),/过期/)
})

test('仅为缓存中达到全局间距估算值的控件对提供位置，保留主题、阅读模式和最先出现的并列项',()=>{
  const cache=new PreviewSnapshots(),batch=cache.beginBatch()
  const pair=(index:number,minimum:number)=>({before:[],after:[],detail:'',gap:{index,minimum}})
  const shot=(...targetPairs:ReturnType<typeof pair>[])=>({...frame,targetPairs})
  const size='theme/reading/320x740-dark-p1/123'
  batch.capture('',{normal:shot(pair(1,8.0001),pair(0,8))},details)
  batch.capture(size,{normal:frame,large:shot(pair(0,8),pair(1,8.0002),pair(2,7)),spacing:shot(pair(1,8.0002))},details)
  batch.capture('dark',{normal:{...shot(pair(2,9)),png:Buffer.alloc(17*1024*1024)}},details)
  const saved=batch.finish('draft',new Map(),new Map([[0,8],[1,8.0002],[2,9],[3,10]]))!
  assert.deepEqual(saved.gapLocations,[
    {index:0,size:'',mode:'normal',pair:1},
    {index:1,size,mode:'large',pair:1},
  ])
  for (const {index,size,mode,pair} of saved.gapLocations!) {
    const source=cache.read(saved.token,'draft',mode,size)
    assert.equal(source?.targetPairs?.[pair].gap?.index,index)
  }
  cache.clear()
})

test('未通过档只用批次剩余空间，对照当前选择，不能串尺寸、模式、提交内容或批次',t=>{
  t.mock.timers.enable({apis:['setTimeout']})
  const cache=new PreviewSnapshots(),batch=cache.beginBatch()
  batch.capture('a',frames,details)
  batch.capture('b',frames,details)
  const image=Buffer.from('other')
  assert.equal(batch.captureTrial('a','large',Buffer.alloc(16*1024*1024)),undefined)
  assert.equal(batch.captureTrial('missing','large',image),undefined)
  const area={x:99,y:20,w:2,h:3,selector:'#secret'}
  const trial=batch.captureTrial('a','large',image,[area])
  area.y=0
  const invalid=batch.captureTrial('a','large',image,[{...area,x:NaN},{...area,h:0}])
  assert.equal(typeof trial,'number')
  const {token,sizes}=batch.finish('key',new Map())!
  assert.deepEqual(sizes,['a','b'])
  const proof=cache.read(token,'key','large','a',trial)!
  assert.equal(proof.before,frames.large.png.toString('base64'))
  assert.equal(proof.png,image.toString('base64'))
  assert.deepEqual(proof.boxes,[{x:99,y:20,w:1,h:3}])
  assert.deepEqual(cache.read(token,'key','large','a',invalid)!.boxes,[])
  assert.deepEqual(cache.read(token,'key','large','a')!.boxes,[])
  assert.equal(cache.read(token,'key','large','a')!.png,proof.before)
  assert.equal(batch.captureTrial('a','large',image),undefined)
  assert.throws(()=>cache.read(token,'key','normal','a',trial),/试算/)
  assert.throws(()=>cache.read(token,'key','large','b',trial),/试算/)
  assert.throws(()=>cache.read(token,'key','large','a',-1),/试算/)
  assert.throws(()=>cache.read(token,'changed','large','a',trial),/已变化/)
  t.mock.timers.tick(90_000)
  assert.throws(()=>cache.read(token,'key','large','a',trial),/已过期/)
})

test('只对照已通过的完整方案，试算中途失败不占名额，不跨阅读模式配图',()=>{
  const cache=new PreviewSnapshots(),batch=cache.beginBatch()
  batch.capture('',{normal:frame},details)
  batch.capture('reading',frames,details)
  const extra=batch.beginOption('padding')
  extra.capture('','normal',Buffer.from('padding'))
  extra.capture('reading','large',Buffer.from('large-padding'))
  extra.capture('reading','normal',Buffer.from('same'))
  extra.commit()
  const failed=batch.beginOption('deferred')
  failed.capture('','normal',Buffer.alloc(15*1024*1024))
  const kept=batch.beginOption('deferred')
  failed.commit()
  kept.capture('','normal',Buffer.from('deferred'))
  kept.capture('reading','large',Buffer.from('large-deferred'))
  kept.capture('reading','normal',Buffer.from('same'))
  kept.capture('reading','spacing',Buffer.from('one-sided'))
  kept.commit()
  const {token,options}=batch.finish('key',new Map())!
  assert.deepEqual(options?.map(x=>[x.size,x.mode,x.kind]),[['','normal','both'],['reading','large','both']])
  const {trial}=options![1]
  const shown=cache.read(token,'key','large','reading',trial)!
  assert.equal(shown.before,Buffer.from('large-deferred').toString('base64'))
  assert.equal(shown.png,Buffer.from('large-padding').toString('base64'))
  assert.ok('kind' in shown && shown.kind==='both')
  assert.throws(()=>cache.read(token,'key','normal','reading',trial),/试算/)
  assert.throws(()=>cache.read(token,'key','normal','',trial),/试算/)
  assert.throws(()=>cache.read(token,'changed','large','reading',trial),/已变化/)
  cache.clear()
  assert.throws(()=>cache.read(token,'key','large','reading',trial),/过期/)
})

test('单个已验证建议与当前选择对照，超限时保留已选截图，不发布未验证的部分结果',()=>{
  const cache=new PreviewSnapshots()
  for (const kind of ['padding','deferred','buttons','font'] as const) {
    const batch=cache.beginBatch()
    batch.capture('',frames,details)
    const stage=batch.beginOption(kind)
    stage.capture('','normal',Buffer.alloc(16*1024*1024))
    stage.capture('','large',frames.large.png)
    stage.capture('','spacing',Buffer.from('ok'))
    stage.commit()
    const {token,options}=batch.finish('key',new Map())!
    assert.deepEqual(options?.map(x=>[x.kind,x.mode]),[[kind,'spacing']])
    const proof=cache.read(token,'key','spacing','',options![0].trial)!
    assert.equal(proof.before,frames.spacing.png.toString('base64'))
    assert.equal(cache.read(token,'key','normal')!.png,frame.png.toString('base64'))
  }
  const batch=cache.beginBatch()
  batch.capture('',frames,details)
  const lost=batch.beginOption('padding')
  lost.capture('','normal',Buffer.from('unfinished'))
  assert.equal(batch.finish('key',new Map())!.options,undefined)
  lost.commit()
  cache.clear()
})

test('阅读截图按原控件对匹配两次实测，任一侧缺失、模式不同或没有可比变化都不报数',()=>{
  const cache=new PreviewSnapshots(),batch=cache.beginBatch()
  batch.capture('reading',frames,details)
  const sample=(pair:number,px:number,axis:'x'|'y'='x')=>{
    const boxes=[{x:4,y:2,w:2,h:3},{x:8,y:2,w:2,h:3}]
    return {pair,current:{axis,boxes,px:6.25},actual:{axis,boxes,px}}
  }
  const extra=batch.beginOption('padding')
  extra.capture('reading','large',Buffer.from('added'),[sample(0,11),sample(1,12.5),sample(3,9),sample(4,12)])
  extra.capture('reading','spacing',Buffer.from('spacing-added'),[sample(1,12)])
  extra.commit()
  const defer=batch.beginOption('deferred')
  defer.capture('reading','large',Buffer.from('held'),[sample(1,8),sample(2,10),sample(3,9),sample(4,10,'y')])
  defer.capture('reading','spacing',Buffer.from('spacing-held'))
  defer.commit()
  const {token,options}=batch.finish('key',new Map())!
  for (const {mode,trial} of options!) {
    const proof=cache.read(token,'key',mode,'reading',trial)!
    assert.ok('spacings' in proof)
    assert.deepEqual(proof.spacings?.map(s=>s.px),mode==='large'?[[8,12.5]]:[])
  }
  cache.clear()
})

test('少改按钮的建议只保留整轮通过的版本，失败截图和成功截图互不替换',()=>{
  const cache=new PreviewSnapshots(),batch=cache.beginBatch()
  const firstBox={x:2,y:5,w:54,h:3,path:'body > nav'}
  const lastBox={x:2,y:5,w:51,h:3,selector:'#dates'}
  batch.capture('',{...frames,large:{...frames.large,buttonBox:firstBox}},details)
  const first=batch.beginOption('buttons')
  first.capture('','normal',Buffer.from('partial'))
  const failed=batch.captureTrial('','large',Buffer.from('failed'))
  assert.ok(failed)
  first.commit()
  const second=batch.beginOption('buttons')
  second.capture('','large',Buffer.from('passed'),[],lastBox)
  second.commit()
  const {token,options}=batch.finish('key',new Map())!
  assert.deepEqual(options?.map(o=>[o.kind,o.size,o.mode]),[['buttons','','large']])
  const show=(trial:number)=>cache.read(token,'key','large','',trial)!
  assert.equal(show(failed).png,Buffer.from('failed').toString('base64'))
  const trial=options![0].trial
  assert.equal(show(trial).before,frames.large.png.toString('base64'))
  assert.equal(show(trial).png,Buffer.from('passed').toString('base64'))
  assert.deepEqual(show(trial).boxes,[{x:2,y:5,w:54,h:3},{x:2,y:5,w:51,h:3}])
  assert.doesNotMatch(JSON.stringify(show(trial)),/path|selector|dates|nav/)
  assert.throws(()=>cache.read(token,'key','normal','',trial),/试算/)
  assert.throws(()=>cache.read(token,'changed','large','',trial),/已变化/)
  cache.clear()
})

test('只标出替代方案涉及的按钮，保留同组邻居的序号，任一侧缺框都只展示概览',()=>{
  const box={x:1,y:2,w:6,h:3,path:'private',text:'客户内容'}
  const bounds={x:1,y:2,w:6,h:11,axis:'y' as const}
  const items=[2,6,10].map(y=>({box:{...box,y},picks:[{index:5}]}))
  const kept={index:5,unchanged:true as const}
  const subset=items.map((v,i)=>({...v,picks:i===1?v.picks:[kept,{index:7}]}))
  function compare(targets:typeof subset) {
    const cache=new PreviewSnapshots(),batch=cache.beginBatch()
    batch.capture('',{normal:{...frame,buttonBox:{...bounds,targets:items}}},details)
    const option=batch.beginOption('buttons',[5])
    option.capture('','normal',Buffer.from('passed'),[],{...bounds,targets})
    option.commit()
    const {token,options}=batch.finish('key',new Map())!
    assert.doesNotMatch(JSON.stringify(cache.read(token,'key','normal')),/targets|private|客户内容|marks/)
    const proof=cache.read(token,'key','normal','',options![0].trial)!
    assert.doesNotMatch(JSON.stringify(proof),/targets|private|客户内容|picks|unchanged/)
    assert.equal(proof.boxes.length,2)
    cache.clear()
    return 'marks' in proof?proof.marks:undefined
  }
  const marks=compare(subset)
  assert.deepEqual(marks?.[0].positions,[1,2,3])
  assert.deepEqual(marks?.[1],{boxes:[{x:1,y:6,w:6,h:3}],total:3,axis:'y',positions:[2]})
  assert.equal(compare(subset.slice(1)),undefined)
  for (const x of [-1,98,NaN]) assert.equal(compare([{...subset[0],box:{...box,x}},...subset.slice(1)]),undefined)
})

test('外框间距未变时，仅保留能同时核对两张图且中心距变化的控件对',()=>{
  const cache=new PreviewSnapshots(),batch=cache.beginBatch()
  batch.capture('reading',frames,details)
  const option=batch.beginOption('padding')
  const boxes=[{x:4,y:2,w:2,h:3},{x:8,y:2,w:2,h:3}]
  const space=(centerDistance?:number)=>({axis:'x' as const,boxes,px:9,centerDistance})
  option.capture('reading','large',Buffer.from('with-padding'),[
    {pair:0,current:space(22),actual:space(24)},
    {pair:1,current:space(22),actual:space(22)},
    {pair:2,current:space(),actual:space(24)},
    {pair:3,current:space(22),actual:space()}
  ])
  option.commit()
  const {token,options}=batch.finish('key',new Map())!
  const proof=cache.read(token,'key','large','reading',options![0].trial)!
  assert.ok('spacings' in proof)
  assert.deepEqual(proof.spacings,[{axis:'x',boxes:[...boxes,...boxes],px:[9,9],centers:[22,24]}])
  cache.clear()
})

test('只给试算起点与建议的同尺寸对照附上位移，两个建议互比时不能借用起点坐标',()=>{
  const cache=new PreviewSnapshots()
  const point=(dx:number)=>({box:{x:10+dx,y:30,w:10,h:5},dx,dy:0})
  for (const both of [false,true]) {
    const batch=cache.beginBatch()
    batch.capture('reading',frames,details)
    const option=batch.beginOption('padding')
    const shift={limit:12,points:[point(14),point(11.25)] as [ReturnType<typeof point>,ReturnType<typeof point>]}
    option.capture('reading','normal',Buffer.from('fixed'),[],undefined,shift)
    option.capture('reading','large',Buffer.from('larger'))
    option.commit()
    if (both) {
      const defer=batch.beginOption('deferred')
      defer.capture('reading','normal',Buffer.from('less'))
      defer.capture('reading','large',Buffer.from('large-less'))
      defer.commit()
    }
    const {token,options}=batch.finish('selection',new Map())!
    assert.equal(options!.length,2)
    for (const {trial,mode,hasShift} of options!) {
      assert.equal(!!hasShift,!both && mode==='normal')
      const proof=cache.read(token,'selection',mode,'reading',trial)!
      assert.ok('kind' in proof)
      assert.deepEqual(proof.shift,both || mode!=='normal'?undefined:shift)
    }
    assert.ok(!('shift' in cache.read(token,'selection','normal','reading')!))
  }
  cache.clear()
})

test('更换局部按钮范围只发布最终通过的整套画面，部分失败时保留上一套，过期结果不得回写',()=>{
  for (const replace of [true,false]) {
    const cache=new PreviewSnapshots(),batch=cache.beginBatch()
    batch.capture('',frames,details)
    const first=batch.beginOption('buttons',[1])
    first.capture('','normal',Buffer.from('middle'))
    first.capture('','large',Buffer.from('middle-large'))
    first.commit()
    const failed=batch.beginOption('buttons',[1],true)
    failed.capture('','large',Buffer.from('failed'))
    const next=batch.beginOption('buttons',[1],true)
    next.capture('','normal',Buffer.from('even'))
    failed.commit()
    if (replace) next.commit()
    const {token,options}=batch.finish('key',new Map())!
    next.commit()
    assert.deepEqual(options?.map(x=>x.mode),replace?['normal']:['normal','large'])
    for (const {trial,mode} of options!) {
      const proof=cache.read(token,'key',mode,'',trial)!
      assert.equal(proof.png,Buffer.from(replace?'even':mode==='large'?'middle-large':'middle').toString('base64'))
    }
    cache.clear()
  }
})

test('替换按钮建议共用截图上限，超出预算的模式不会错配旧图，提交后释放旧图额度',()=>{
  const cache=new PreviewSnapshots(),batch=cache.beginBatch()
  batch.capture('',frames,details)
  const old=batch.beginOption('buttons')
  old.capture('','normal',Buffer.alloc(12*1024*1024))
  old.commit()
  const next=batch.beginOption('buttons',[],true)
  next.capture('','normal',Buffer.alloc(5*1024*1024))
  next.capture('','large',Buffer.from('new'))
  next.commit()
  const extra=batch.captureTrial('','spacing',Buffer.alloc(8*1024*1024))
  assert.ok(extra)
  const {token,options}=batch.finish('key',new Map())!
  assert.deepEqual(options?.map(o=>o.mode),['large'])
  assert.equal(cache.read(token,'key','large','',options![0].trial)!.png,Buffer.from('new').toString('base64'))
  cache.clear()
})
