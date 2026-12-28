import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {openStatic,withBrowser} from '../src/browser.ts'
import {adjustText,readingFindings} from '../src/reading.ts'
import {measure} from '../src/measure.ts'
import {recheckPlan,recheckResult,revisionChoices,revisionNotes} from '../src/recheck.ts'
import type {Run} from '../src/store.ts'

const sample=readFileSync('test/fixtures/pickup-reading.html','utf8')
const scan=(html:string)=>withBrowser(async b=>{
  const {page}=await openStatic(b,html,{width:390,height:844})
  try {
    const initial=await page.locator("body").innerHTML()
    const base=await measure(page,true)
    const tests=[]
    for (const mode of ['large','spacing'] as const) {
      const restore=await adjustText(page,mode)
      tests.push({mode,findings:readingFindings(base,await measure(page,true),mode)})
      await restore.evaluate(f=>f())
      await restore.dispose()
    }
    assert.equal(await page.locator("body").innerHTML(),initial)
    return {width:390,height:844,dark:false,screen:1,checkedAt:0,tests}
  } finally {await page.context().close()}
})

test('放大后取书时段、空框提示和提交按钮显示不全，记录同一控件两次位置并能按原条件复查',async()=>{
  const report=await scan(sample)
  const [large,spacing]=report.tests
  assert.deepEqual(large.findings.map(f=>f.rule),['select-truncated','placeholder-truncated','button-truncated'])
  for(const f of large.findings) {
    const p=f.locations![0]
    assert.ok(p.box && p.normalBox && p.box.y>p.normalBox.y)
  }
  assert.deepEqual(spacing.findings.map(f=>f.rule),['select-truncated'])
  const run:Run={id:'s',case:'book',createdAt:'',kind:'tune',status:'candidate',changes:[],findings:[]}
  run.recheck=recheckPlan(run,report,[...revisionChoices(run,report).keys()])
  assert.equal(run.recheck.targets.length,4)
  assert.match(revisionNotes(run.recheck),/加大间距.*下拉框选项/)
  assert.doesNotMatch(JSON.stringify(report)+revisionNotes(run.recheck),/周六下午|确认预约取书|请填短信/)
  assert.ok(recheckResult(run,report)!.results.every(r=>r.status==='原位置仍有提示'))
  const fixed=await scan(sample.replace('</style>','input,select,input[type=submit]{width:100%}</style>'))
  assert.deepEqual(fixed.tests.flatMap(t=>t.findings),[])
  assert.ok(recheckResult(run,fixed)!.results.every(r=>r.status==='本次未检出'))
})

test('填入的文字与空框提示分开识别，原先就需滚动、密码、不可见和自适应字段不重复提示',async()=>{
  const {tests:[large]}=await scan(`<!doctype html><style>input,textarea{display:block;font:16px/1.4 monospace;width:136px}
    textarea{height:40px} .tiny{width:30px} .fluid{width:9em} .small::placeholder{font:10px monospace}</style>
    <input id="address" value="private-user" placeholder="private-hint">
    <textarea>private-area</textarea>
    <input class="tiny" value="private-user"><input type=password value="private-user">
    <input class="fluid" placeholder="private-hint"><input class="small" placeholder="private-hint">
    <input hidden placeholder="private-hint" style="display:none"><input type=radio value="private-user">
    <select multiple><option selected>private-user</option></select>`)
  assert.deepEqual(large.findings.map(f=>f.rule),['field-scroll','field-scroll'])
  assert.doesNotMatch(JSON.stringify(large),/private|address|密码/)
})

test('只含折叠选择框的页面也能比较选中文字，忽略未选长选项和原来就截断的提示',async()=>{
  const {tests:[large]}=await scan(`<style>select,input{width:150px;font:16px monospace}</style>
    <select><option>tiny</option><option>very-long-unselected-option</option></select>
    <select><option label="private-user">x</option></select>
    <input placeholder="already-beyond-width" style="width:32px">`)
  assert.deepEqual(large.findings.map(f=>f.rule),['select-truncated'])
  assert.doesNotMatch(JSON.stringify(large),/private|already-beyond/)
})

test('放大后隐藏下拉框或替换已选项时定位原框，自绘无箭头控件不额外扣宽',async()=>{
  const {tests:[large,spacing]}=await scan(`<!doctype html><style>
    main{font:16px sans-serif;width:10em;container-type:inline-size}
    @container (min-width:220px){select:first-child{display:none}}
    select{font:16px monospace;width:124px;box-sizing:border-box;padding:0;appearance:none}
    </style><main><select><option>private</option></select><select><option>second</option></select></main>`)
  assert.deepEqual(large.findings.map(f=>f.rule),['text-missing'])
  assert.equal(large.findings[0].locations![0].source,'normal')
  assert.doesNotMatch(JSON.stringify(large),/private/)
  assert.deepEqual(spacing.findings,[])
  await withBrowser(async b=>{
    const {page}=await openStatic(b,'<select><option>first</option><option>private-choice</option></select>',{width:320,height:600})
    try {
      const old=await measure(page,true)
      await page.selectOption('select',{index:1})
      const findings=readingFindings(old,await measure(page,true),'spacing')
      assert.deepEqual(findings.map(f=>f.rule),['text-missing'])
      assert.doesNotMatch(JSON.stringify(findings),/private|first/)
    } finally {await page.context().close()}
  })
})
