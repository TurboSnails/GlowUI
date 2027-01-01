import { test } from 'node:test'
import assert from 'node:assert/strict'
import { compareReading, readingPreviewRisks, recheckPlan, recheckResult, revisionChoices, revisionNotes } from '../src/recheck.ts'
import type { Run } from '../src/store.ts'
import type { ReadingReport } from '../src/reading.ts'
import type { Finding } from '../src/check.ts'

const problem: Finding = { rule:'overflow-x', level:'fail', message:'横向溢出 11px（页面宽 778px，画面宽 767px）', locations:[{ path:'#buy' }] }
const clipped: Finding = { rule:'text-clipped', level:'warn', message:'“private-text” 被裁切 10px', locations:[{ path:'body > button' }] }
function sample() {
  const run: Run = { id:'a', case:'shop', createdAt:'', kind:'tune', status:'candidate', changes:[], findings:[],
    fit:[{ size:'767x900', findings:[problem], shot:true }, { size:'768x900', findings:[], shot:true }] }
  const report: ReadingReport = {width:390, height:844, dark:true, screen:2, checkedAt:100, tests:[{mode:'large',findings:[clipped]},{mode:'spacing',findings:[]}]}
  return { run, report }
}

test('按本版实测问题构造修改要求，隐去页面文案，只引用实测可用的相邻尺寸', () => {
  const {run, report} = sample(), keys = [...revisionChoices(run,report).keys()]
  const plan = recheckPlan(run,report,keys), notes = revisionNotes(plan)
  assert.equal(plan.targets.length,2)
  assert.match(notes,/767×900，⟦#buy⟧ 横向溢出 11px.*768×900/)
  assert.match(notes,/390×844 深色 第 2 屏 · 字号 200%，⟦body > button⟧ 文字裁切 10px/)
  assert.doesNotMatch(JSON.stringify(plan)+notes,/private-text/)
  assert.throws(() => recheckPlan(run,report,[keys[0],keys[0]]), /12/)
  assert.throws(() => recheckPlan({...run,id:'b'},report,keys), /重新选择/)
  assert.throws(() => recheckPlan(run,{...report,dark:false},keys), /重新选择/)
  run.fit![1].findings = [{rule:'patch-ineffective',level:'warn',message:'无效'}]
  assert.doesNotMatch(revisionNotes(recheckPlan(run,report,keys)),/768×900/)
  run.fit![0].findings.push({rule:'too-wide',level:'warn',message:'原页面无法判断'})
  assert.equal(revisionChoices(run,report).size,1)
  assert.throws(() => recheckPlan(run,report,keys), /重新选择/)
})

test('复查区分原位置、同类问题移动、条件变化和缺失的结果，停止后不把旧结果当作本次成功', () => {
  const {run,report} = sample()
  run.recheck = recheckPlan(run,report,[...revisionChoices(run,report).keys()])
  const review = () => recheckResult(run,report)!
  assert.equal(review().covered,4)
  assert.equal(review().flagged,2)
  assert.deepEqual(review().results.map(x=>x.status),['原位置仍有提示','原位置仍有提示'])
  run.fit![0].findings = [{...problem,locations:[{path:'#another'}]}]
  report.tests[0].findings = []
  assert.deepEqual(review().results.map(x=>x.status),['同类提示仍在','本次未检出'])
  run.fit![0].findings = [{rule:'patch-ineffective',level:'warn',message:'无效'}]
  assert.equal(review().results[0].status,'部分改动未生效')
  run.fit![0].shot = false
  report.screen = 1
  assert.equal(review().covered,1)
  assert.deepEqual(review().results.map(x=>x.status),['无法判断','无法判断'])
  run.recheck.error = '已停止'
  assert.deepEqual(review().results.map(x=>x.status),['复查未完成','复查未完成'])
})

test('源码阅读复查按模式、类型和结构路径匹配，裁切加重和减轻保留设计稿数值', () => {
  const {report} = sample()
  report.tests[0].findings.push(problem)
  const actual = structuredClone(report)
  actual.tests[0].findings = [{...problem,message:'横向溢出 7px'}, {...clipped,message:'标题 被裁切 15px（同类问题共 6 处）'}]
  actual.tests[1].findings.push(clipped)
  const diff = compareReading(report,actual)
  assert.deepEqual(diff.tests[0].comparison?.matches,[{state:'less',before:'11px'},{state:'worse',before:'10px'}])
  assert.deepEqual(diff.tests[1].comparison?.matches,[{state:'actual'}])
  assert.doesNotMatch(JSON.stringify(diff.tests.map(t=>t.comparison)),/private-text/)
  assert.deepEqual(report.tests[0].findings,[clipped,problem])
  actual.tests[0].findings=[]
  assert.deepEqual(compareReading(report,actual).tests[0].comparison?.absent,['文字裁切','横向溢出'])
})

test('位置改变、路径重复、被挡控件和拦截元素互换不能断言为新问题或原问题已解决', () => {
  const {report} = sample()
  const next = structuredClone(report)
  const blocked={...clipped,rule:'pointer-blocked',locations:[{path:'#a'},{path:'#b'}]}
  report.tests[0].findings.push(blocked)
  next.tests[0].findings=[{...clipped,locations:[]},{...clipped,locations:[{path:'#moved'}]},
    {...blocked,locations:[...blocked.locations].reverse()}]
  const check=()=>compareReading(report,next).tests[0].comparison!
  assert.deepEqual(check().matches.map(m=>m.state),['uncertain','uncertain','uncertain'])
  assert.deepEqual(check().absent,[])
  next.tests[0].findings=[clipped,clipped,blocked]
  assert.deepEqual(check().matches.map(m=>m.state),['uncertain','uncertain','same'])
  report.tests[0].findings=[clipped,clipped]
  next.tests[0].findings=[clipped]
  assert.equal(check().matches[0].state,'uncertain')
})

test('阅读复查缺设计稿、缺文字和显示条件不一致均不推断差异', () => {
  const {report} = sample()
  for (const change of [{dark:false},{width:391},{height:740},{screen:1}]) {
    assert.equal(compareReading({...report,...change},report).design,undefined)
  }
  const missing={...clipped,rule:'no-text'}
  const empty = structuredClone(report)
  empty.tests[0].findings=[missing]
  assert.equal(compareReading(report,empty).tests[0].comparison,undefined)
  assert.equal(compareReading(empty,report).tests[0].comparison,undefined)
  assert.equal(compareReading({...report,tests:[]},report).tests[0].comparison,undefined)
})

test('同一文字、同一尺寸按配色和屏次分别选中，重查同组后旧选择失效', () => {
  const {run,report} = sample()
  delete run.fit
  const light = {...report, dark:false}
  const first = {...report, screen:1}
  const history=[light,first]
  const keys=[...revisionChoices(run,report,history).keys()]
  assert.equal(keys.length,3)
  assert.throws(()=>recheckPlan(run,report,keys,[{...light,checkedAt:110},first]),/重新选择/)
  assert.throws(()=>recheckPlan(run,report,keys,[first]),/重新选择/)
  assert.throws(()=>recheckPlan({...run,case:'other'},report,keys,history),/重新选择/)
  const plan = run.recheck = recheckPlan(run,report,keys,history)
  assert.doesNotMatch(JSON.stringify(plan),/private-text|checkedAt/)
  assert.match(revisionNotes(plan),/浅色 第 2 屏 · 字号 200%/)
  const fixed=structuredClone(light)
  fixed.tests[0].findings=[]
  // 最新一组和历史记录换位，不影响按条件找结果。
  const review = recheckResult(run,first,[fixed,report])!
  assert.equal(review.total,6)
  assert.equal(review.covered,6)
  assert.deepEqual(review.results.map(r=>r.status),['原位置仍有提示','本次未检出','原位置仍有提示'])
  plan.failedReadings=[{setting:light,reason:'页面变化'}]
  const partial=recheckResult(run,first,[fixed,report])!
  assert.equal(partial.covered,4)
  assert.equal(partial.partial,true)
  assert.match(partial.error!,/浅色 第 2 屏.*页面变化/)
  assert.deepEqual(partial.results.map(r=>r.status),['原位置仍有提示','复查未完成','原位置仍有提示'])
})

test('只有模式名的旧计划也能在历史记录中复查，不能借用另一组的结果', () => {
  const {run,report}=sample()
  const newer={...report, dark:false, tests:report.tests.map(t=>({...t,findings:[]}))}
  run.recheck={sizes:[],reading:report,targets:[{scope:'large',label:'字号 200%',rule:clipped.rule,paths:['body > button']}]}
  assert.equal(recheckResult(run,newer)!.covered,0)
  assert.equal(recheckResult(run,newer,[report])!.results[0].status,'原位置仍有提示')
})

test('部分进度忽略未完成尺寸和阅读组中的旧数据，有提示的成功记录继续计入覆盖',()=>{
  const {run,report}=sample()
  const plan=run.recheck=recheckPlan(run,report,[...revisionChoices(run,report).keys()])
  plan.error='复查已停止'
  plan.pending={sizes:['767x900'],readings:[]}
  const review=recheckResult(run,report)!
  assert.equal(review.covered,3)
  assert.equal(review.flagged,1)
  assert.deepEqual(review.remaining,{sizes:['767x900'],readings:[]})
  assert.deepEqual(review.results.map(r=>r.status),['复查未完成','原位置仍有提示'])
  plan.pending={sizes:[],readings:[plan.reading!]}
  const pending=recheckResult(run,report)!
  assert.equal(pending.covered,2)
  assert.equal(pending.flagged,1)
  assert.deepEqual(pending.remaining,{sizes:[],readings:[plan.reading]})
  assert.deepEqual(pending.results.map(r=>r.status),['原位置仍有提示','复查未完成'])
  delete plan.pending
  const legacy=recheckResult(run,report)!
  assert.equal(legacy.covered,0)
  assert.equal(legacy.remaining,undefined)
})

test('缺一个阅读模式就成组补查，正常检出问题不重跑',()=>{
  const {run,report}=sample()
  run.recheck=recheckPlan(run,report,[])
  assert.equal(recheckResult(run,report)!.remaining,undefined)
  report.tests.pop()
  run.fit![1].shot=false
  const partial=recheckResult(run,report)!
  assert.equal(partial.covered,2)
  assert.deepEqual(partial.remaining,{sizes:['768x900'],readings:[run.recheck.reading]})
})

test('原字号对比度独立复查，旧记录、人工待核对与中断均不能断言已解决',()=>{
  const {run,report}=sample()
  const low:Finding={rule:'axe-color-contrast',level:'warn',message:'private-title',
    colorSample:{text:'#999999',background:'#ffffff',ratio:2.84,minimum:4.5},locations:[{path:'body > time'}]}
  report.contrast={findings:[low]}
  const [key]=[...revisionChoices(run,report)].find(([,v])=>v.scope.endsWith(':normal'))!
  const plan=run.recheck=recheckPlan(run,report,[key])
  assert.match(revisionNotes(plan),/原字号对比度，⟦body > time⟧ 文字对比度不足 2.84:1，目标至少 4.5:1/)
  assert.doesNotMatch(JSON.stringify(plan),/private-title/)
  const status=()=>recheckResult(run,report)!.results[0].status
  assert.equal(status(),'原位置仍有提示')
  const old={...report,contrast:undefined}
  assert.equal(recheckResult(run,old)?.results[0].status,'无法判断')
  assert.equal(recheckResult(run,old)?.remaining?.readings.length,1)
  report.contrast={findings:[{rule:'contrast-review',level:'warn',message:'渐变'}]}
  assert.equal(status(),'对比度需人工核对')
  report.contrast={findings:[]}
  assert.equal(status(),'本次未检出')
  plan.pending={readings:[plan.reading!],sizes:[]}
  assert.equal(status(),'复查未完成')
  assert.equal(recheckResult(run,report)?.covered,2)
})

test('同一门槛下对比度变低才算加重，存在不确定背景时保留人工核对',()=>{
  const {report}=sample()
  const sampleAt=(ratio:number):ReadingReport=>({...report,contrast:{findings:[{
    rule:'axe-color-contrast',level:'warn',message:'不足',locations:[{path:'body > time'}],
    colorSample:{text:'#999999',background:'#ffffff',ratio,minimum:4.5}
  }]}})
  const base=sampleAt(3.31), after=sampleAt(2.84)
  assert.deepEqual(compareReading(base,after).contrast?.comparison?.matches,[{state:'worse',before:'3.31:1'}])
  assert.deepEqual(compareReading(after,base).contrast?.comparison?.matches,[{state:'less',before:'2.84:1'}])
  assert.equal(compareReading(report,after).contrast?.comparison,undefined)
  after.contrast={findings:[{rule:'contrast-review',level:'warn',message:'待核对'}]}
  assert.equal(compareReading(base,after).contrast?.comparison,undefined)
})

test('修改要求区分冲突和共用色，样例截断或色值异常时不推荐全局改色',()=>{
  const {run,report}=sample()
  const uses=['#ffffff','#cccccc'].map(background=>({background,minimum:4.5,ratio:3,location:{path:'private-path'}}))
  const shared={uses,total:2,common:'#565656',incompatible:false}
  const colorSample={text:'#888888',background:'#ffffff',ratio:3.54,minimum:4.5,shared}
  report.contrast={findings:[{rule:'axe-color-contrast',level:'warn',message:'private-message',colorSample}]}
  const notes=()=>{
    const [key]=[...revisionChoices(run,report)].find(([,v])=>v.scope.endsWith(':normal'))!
    const content=revisionNotes(recheckPlan(run,report,[key]))
    assert.doesNotMatch(content,/private/)
    return content
  }
  assert.match(notes(),/文字 #888888，背景 #ffffff。.*共用样式，可试用 #565656/)
  shared.total=25
  assert.doesNotMatch(notes(),/#565656/)
  shared.total=2
  shared.common='#565656\nprivate'
  assert.match(notes(),/避免全局替换/)
  shared.incompatible=true
  assert.match(notes(),/按背景分别设色/)
  colorSample.background='private'
  assert.doesNotMatch(notes(),/#888888/)
})

test('指定色只关联该组原位置，复查区分颜色不同、对比度合格和未能测量',()=>{
  const {run,report}=sample()
  const path='body > time'
  report.contrast={findings:[{rule:'axe-color-contrast',level:'warn',message:'private',
    colorSample:{text:'#888888',background:'#ffffff',ratio:3.54,minimum:4.5},locations:[{path}]}]}
  const keys=[...revisionChoices(run,report)]
  const key=keys.find(([,v])=>v.scope.endsWith(':normal'))![0]
  const pick={key,color:'#345B77'}
  const choose=(...args:unknown[])=>recheckPlan(run,report,args)
  assert.throws(()=>choose(key,pick),/12/)
  assert.throws(()=>choose(pick,{...pick}),/12/)
  assert.throws(()=>choose({...pick,key:keys[0][0]}),/试色位置/)
  assert.throws(()=>choose({...pick,color:'#777777'}),/对比度门槛/)
  assert.throws(()=>choose({...pick,color:'#010203\nprivate'}),/试色位置/)
  assert.throws(()=>recheckPlan(run,{...report,checkedAt:101},[pick]),/重新选择/)
  const plan=run.recheck=choose(pick)
  assert.match(revisionNotes(plan),/指定文字色 #345b77.*仅修改这个位置/)
  assert.doesNotMatch(JSON.stringify(plan),/private/)
  const row={path,text:'#000000',background:'#ffffff',ratio:21,minimum:4.5}
  const check=(observed:typeof row[])=>recheckResult(run,{...report,contrast:{findings:[],observed}})!.results[0]
  assert.equal(check([row]).status,'本次未检出')
  assert.match(check([row]).color!,/实测 #000000，与指定色不一致/)
  assert.equal(check([row]).colorAlert,true)
  for(const absent of [[],[{...row,path:'body > p'}],[row,row]]) assert.match(check(absent).color!,/未能核对/)
  const match={...row,text:'#345b77'}
  assert.match(check([match]).color!,/与指定色一致/)
  assert.equal(check([match]).colorAlert,false)
  plan.pending={sizes:[],readings:[plan.reading!]}
  assert.equal(check([match]).status,'复查未完成')
  assert.match(check([match]).color!,/未能核对/)
})

test('交付时按同一阅读条件核对指定色、通过稿、实际页。换内容、重查中断和旧证据不判定一致',()=>{
  const {run,report}=sample()
  const path='body > time'
  report.contrast={findings:[{rule:'axe-color-contrast',level:'warn',message:'private',
    colorSample:{text:'#888888',background:'#ffffff',ratio:3.54,minimum:4.5,inkTextKey:'first'},locations:[{path}]}]}
  const [key]=[...revisionChoices(run,report)].find(([,v])=>v.scope.endsWith(':normal'))!
  const plan=run.recheck=recheckPlan(run,report,[{key,color:'#555555'}])
  const row={path,inkTextKey:'first',text:'#555555',background:'#ffffff',ratio:7.45,minimum:4.5}
  const design={...report,contrast:{findings:[],observed:[row]}}
  const current=(change:Partial<typeof row>)=>({...design,contrast:{findings:[],observed:[{...row,...change}]}})
  const status=(actual:ReadingReport,before:ReadingReport=design)=>compareReading(before,actual,plan).colorChecks?.[0].status
  assert.equal(status(design),'match')
  assert.equal(status(current({text:'#333333'})),'different')
  assert.equal(status(design,current({text:'#333333'})),'design')
  assert.equal(status(current({background:'#333333',ratio:1.69})),'contrast')
  assert.equal(status(current({inkTextKey:'changed'})),'content')
  assert.equal(status(current({inkTextKey:'changed'}),current({inkTextKey:'changed'})),'content')
  assert.equal(recheckResult(run,current({inkTextKey:'changed'}))?.colorAlerts,1)
  assert.equal(status(current({inkTextKey:undefined})),'unknown')
  assert.equal(status(current({path:'body > p'})),'unknown')
  assert.equal(status({...design,contrast:{findings:[],observed:[row,row]}}),'unknown')
  assert.equal(status({...design,screen:1}),undefined)
  assert.equal(status({...design,dark:false}),undefined)
  assert.equal(status({...design,dark:false},{...design,dark:false}),undefined)
  assert.equal(status({...design,contrast:undefined}),'unknown')
  assert.equal(compareReading(design,design).colorChecks,undefined)
  plan.pending={sizes:[],readings:[plan.reading!]}
  assert.equal(status(design),'unknown')
  assert.doesNotMatch(revisionNotes(plan),/private|first/)
})

test('阅读修正预览区分加重、原有和新增问题，不带出页面信息',()=>{
  const {report}=sample(), next=structuredClone(report)
  next.tests[0].findings[0].message='“private-text” 被裁切 14px'
  next.tests[1].findings.push(problem)
  assert.deepEqual(readingPreviewRisks(report,next),[
    {mode:'large',message:'字号 200% · 文字裁切有所加重。'},
    {mode:'spacing',message:'加大间距 · 新增横向溢出。'}
  ])
  assert.deepEqual(readingPreviewRisks(report,report),[{mode:'large',message:'字号 200% · 仍有文字裁切。'}])
  next.tests[0].findings=[]
  next.tests[1].findings=[]
  assert.deepEqual(readingPreviewRisks(report,next),[])
})

test('阅读复查按同一对控件比较距离，仅同一参考下限可判断加重，修改要求不转发页面文案',()=>{
  const {run,report}=sample()
  const risk=(distance:number,limit:12|24=24):Finding=>({
    rule:'pointer-crowded',level:'warn',message:'private-text',
    locations:[{path:'nav > button:nth-of-type(1)'},{path:'nav > button:nth-of-type(2)'}],
    targetSpacing:{distance,limit}
  })
  report.tests[0].findings=[risk(22)]
  const actual=structuredClone(report)
  const after=risk(21.875)
  after.locations!.reverse()
  actual.tests[0].findings=[after]
  const change=()=>compareReading(report,actual).tests[0].comparison!
  assert.deepEqual(change().matches,[{state:'worse',before:'22px'}])
  assert.deepEqual(compareReading(actual,report).tests[0].comparison!.matches,[{state:'less',before:'21.875px'}])
  actual.tests[0].findings=[risk(11,12)]
  assert.deepEqual(change().matches,[{state:'uncertain'}])
  actual.tests[0].findings=[]
  assert.deepEqual(change().absent,['相邻控件可能误触'])
  run.fit![0].findings=[risk(22)]
  const keys=[...revisionChoices(run,report).keys()]
  assert.equal(keys.length,1)
  const plan=recheckPlan(run,report,keys),notes=revisionNotes(plan)
  assert.match(notes,/字号 200%.*相邻控件可能误触.*中心相距 22px.*24px/)
  assert.doesNotMatch(notes,/private-text/)
  assert.equal(recheckResult({...run,recheck:plan},report)?.results[0].status,'原位置仍有提示')
})
