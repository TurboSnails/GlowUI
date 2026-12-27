import { test } from 'node:test'
import assert from 'node:assert/strict'
import { recheckPlan, recheckResult, revisionChoices, revisionNotes } from '../src/recheck.ts'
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
