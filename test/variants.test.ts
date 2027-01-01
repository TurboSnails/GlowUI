import {test} from 'node:test'
import assert from 'node:assert/strict'
import {compareVariants,variantBasis,variantGaps,variantPlan} from '../src/variants.ts'
import type {Run} from '../src/store.ts'
import type {ReadingReport} from '../src/reading.ts'

type Variant=Parameters<typeof compareVariants>[0]
const choice=(name:string,rest:Partial<Variant>={}):Variant=>({id:name,name,screen:1,status:'candidate',basis:'patch-0',findings:[],...rest})
const warn=(rule:string)=>({rule,level:'warn' as const,message:rule})
const fail=(rule:string)=>({...warn(rule),level:'fail' as const})
const audit=(review:number,unknown=0)=>({review,match:10-review-unknown,unknown,rows:[]})
function reading(dark:boolean,rule?:string):ReadingReport {
  return {width:320,height:740,dark,screen:1,checkedAt:101,contrast:{findings:[]},
    tests:[{mode:'large',findings:rule?[warn(rule)]:[]},{mode:'spacing',findings:[]}]}
}
test('方案对照区分原稿和检查方式，不返回截图摘要',()=>{
  const group=variantBasis()
  const record=(baselineSha?:string,mode?:'html')=>group({kind:'tune',baselineSha,mode} as Run)
  assert.equal(record('secret'),'patch-0')
  assert.equal(record('secret'),'patch-0')
  assert.notEqual(record('secret'),record('other'))
  assert.notEqual(record('secret'),record('secret','html'))
  assert.equal(record(),undefined)
  assert.equal(group({kind:'design'} as Run),'design')
})
test('方案对照只在各维度均不差时推荐，互有优劣、同类重复、两版未通过均不排名',()=>{
  const a=choice('甲',{findings:[warn('contrast'),warn('contrast')]})
  const b=choice('乙')
  assert.equal(compareVariants(a,b).choice,1)
  assert.equal(compareVariants(b,a).choice,0)
  assert.equal(compareVariants(a,{...b,findings:[warn('contrast')]}).title,'按现有指标未分出优劣')
  assert.equal(compareVariants(a,{...b,findings:[warn('text-wrap')]}).title,'两版各有取舍')
  const blocked=choice('丙',{status:'rejected',findings:[fail('contrast')]})
  assert.equal(compareVariants(blocked,a).choice,1)
  assert.equal(compareVariants(blocked,{...blocked,id:'丁'}).choice,undefined)
  assert.equal(compareVariants({...a,designAudit:audit(0)},{...b,designAudit:audit(1)}).choice,undefined)
  assert.equal(compareVariants({...a,designAudit:audit(0,1)},{...b,designAudit:audit(1)}).choice,undefined)
})
test('方案对照阻止旧规范、旧要求、原稿变化、缺少验收、复查未完成和指定色偏差误推荐',()=>{
  const a=choice('甲',{designSha:'s',designAudit:audit(4)})
  const b=choice('乙',{designSha:'s',designAudit:audit(0)})
  assert.equal(compareVariants(a,b,'s').choice,1)
  for(const changed of [{designSha:'t'},{recent:false},{basis:undefined},{basis:'patch-1'},{screen:2},{designAudit:undefined},
    {designAudit:{...audit(0),match:3}},{designAudit:{...audit(0),note:'无法核对'}},{recheck:{total:3,covered:2}},
    {recheck:{total:3,covered:3,error:'未完成'}},{recheck:{total:3,covered:3,colorAlerts:1}}]) {
    const result=compareVariants(a,{...b,...changed},'s')
    assert.equal(result.choice,undefined,JSON.stringify(changed))
    assert.ok(result.reasons.length)
  }
  assert.equal(compareVariants(a,b,'changed').choice,undefined)
})
test('方案对照按宽度和配色分别判断，窄屏退步不能由主画面抵消',()=>{
  const a=choice('甲',{findings:[warn('contrast')],fit:[{size:'390x844',shot:true,findings:[]}]})
  const b=choice('乙',{fits:[{key:'390x844',shots:true,findings:[fail('overflow-x')]}]})
  assert.equal(compareVariants(a,b).title,'两版各有取舍')
  assert.equal(compareVariants({...a,findings:[]},b).choice,0)
  for (const extra of [{key:'390x844-dark'},{shots:false},{findings:[warn('too-wide')]},{findings:[fail('unstable_page')]}]) {
    const result=compareVariants(a,{...b,fits:[{...b.fits![0],findings:[],...extra}]})
    assert.ok(result.reasons.length)
    assert.equal(result.choice,undefined)
  }
  assert.equal(compareVariants({...a,fit:[]},b).choice,undefined)
})
test('方案对照对齐最新和历史阅读记录，跳过没有文字、没有对比度及未完成的模式',()=>{
  const a=choice('甲',{reading:reading(true,'text-clipped'),history:[{key:'light',report:reading(false)}]})
  const b=choice('乙',{reading:reading(false),history:[{key:'dark',report:reading(true)}]})
  const result=compareVariants(a,b)
  assert.equal(result.choice,1)
  assert.deepEqual(result.ahead[1],['320×740 深色 第1屏 · 字号 200%'])
  assert.equal(result.rows.find(r=>r.scope===result.ahead[1][0])!.cells[1]?.shot?.record,'dark')
  for(const report of [reading(true,'no-text'),{...reading(true),contrast:undefined},{...reading(true),screen:2},{...reading(true),tests:[]}]) {
    assert.equal(compareVariants(a,{...b,history:[{key:'dark',report}]}).choice,undefined)
  }
})

test('方案对照指出具体规范属性，偏差总数少但新增其他偏差不推荐，明细截断时按完整总数',()=>{
  function sample(name:string,label:string,count:number) {
    return choice(name,{designSha:'same',designAudit:{...audit(count),rows:[
      {status:'review',label,actual:'12px',expected:'16px',count,locations:[]},
    ]}})
  }
  const a=sample('甲','字号',2), b=sample('乙','内边距',1)
  assert.equal(compareVariants(a,b).title,'两版各有取舍')
  const better=compareVariants(a,sample('丙','字号',1))
  assert.equal(better.choice,1)
  assert.deepEqual(better.evidence[1].map(x=>x.text),['主画面规范少 1 项待核对（字号）'])
  b.designAudit!.rows=[]
  const summary=compareVariants(a,b)
  assert.deepEqual(summary.evidence[1].map(x=>x.text),['主画面规范少 1 项待核对'])
  assert.equal(summary.evidence[1][0].example,undefined)
  assert.equal(summary.evidence[0].length,0)
})

test('方案对照按属性定位另一版的深色截图，明细不全时不猜推荐位置',()=>{
  const row={status:'review' as const,label:'字号',actual:'14px',expected:'16px',count:1,
    locations:[{path:'main > p',box:{x:2,y:3,w:30,h:6}}]}
  const common={...row,label:'行高',locations:[{path:'main > h1',box:{x:2,y:1,w:10,h:2}}]}
  const atSize=(name:string,rows:typeof row[],review=rows.length)=>choice(name,{fits:[
    {key:'320x740-dark',shots:true,screen:2,findings:[],designAudit:{...audit(review),rows}},
  ]})
  const a=atSize('甲',[common]), b=atSize('乙',[common,row])
  for (const example of [compareVariants(a,b).evidence[0][0].example,compareVariants(b,a).evidence[1][0].example]) {
    assert.equal(example?.size,'320x740-dark')
    assert.equal(example?.scope,'320×740 深色 第2屏')
    assert.deepEqual(example?.locations,row.locations)
  }
  assert.equal(compareVariants(a,atSize('乙',[common,row],3)).evidence[0][0].example,undefined)
})

test('补齐检查只采纳两版记录的差集，按阅读设置去重，保留已有缺图和无法判断的记录',()=>{
  const a=choice('甲',{fits:[
    {key:'390x844',shots:true,findings:[]},{key:'320x740-dark',shots:true,findings:[],screen:2},
    {key:'280x490',shots:false,findings:[]},{key:'300x500',shots:true,findings:[warn('too-wide')]}],
    reading:reading(true),history:[{key:'light',report:reading(false)}]})
  const b=choice('乙',{fit:[{size:'390x844',shot:false,findings:[]},{size:'400x800',shot:true,findings:[]}],
    reading:reading(false)})
  const tasks=variantGaps(a,b)
  assert.deepEqual(tasks.map(x=>x.key),['甲/fit/400/800/0/1','乙/fit/320/740/1/2','乙/reading/320/740/1/1'])
  const body={runs:['甲','乙'],keys:tasks.map(t=>t.key)}
  assert.deepEqual(variantPlan([a,b],undefined,body),tasks)
  for (const change of [{runs:['甲','甲']},{runs:['甲','丙']},{keys:['甲/fit/100/200/1/1']},{keys:body.keys.slice(1)},{keys:null}])
    assert.throws(()=>variantPlan([a,b],undefined,{...body,...change}))
  for (const other of [{status:'failed' as const},{basis:'other'},{recent:false},{screen:2},{designSha:'unknown'},{recheck:{total:2,covered:1}}])
    assert.throws(()=>variantPlan([a,{...b,...other}],undefined,body))
  const partial={...b,reading:reading(true),history:[{key:'light',report:reading(false)}]}
  assert.throws(()=>variantPlan([a,partial],undefined,body))
  assert.equal(variantPlan([a,partial],undefined,body,true).length,2)
  assert.throws(()=>variantPlan([a,b],undefined,{...body,keys:[]},true))
  const other=choice('丙',{fits:[{key:'320x740-dark',shots:true,findings:[],screen:1}]})
  assert.equal(compareVariants(a,other).choice,undefined)
  assert.ok(!variantGaps(a,other).some(job=>job.kind==='fit' && job.width===320))
  const shifted=choice('丁',{fit:[{size:'320x740-dark',shot:true,screen:2,findings:[]}]})
  assert.deepEqual(variantGaps(shifted,other),[])
  assert.deepEqual(compareVariants(shifted,other).reasons,['320×740 深色 布局记录来自不同屏次，请手动核对两版画面。'])
})
