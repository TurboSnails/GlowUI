import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { compareFiles } from '../src/scene.ts'
import { visualReport } from '../src/visual-report.ts'

const form = readFileSync('test/fixtures/delivery-form.html','utf8')
const slot = '<option value="pm">下午 2–5 时</option>'
function setup() {
  const dir=mkdtempSync(join(tmpdir(),'glowui-slots-'))
  const before=join(dir,'before.html'),after=join(dir,'after.html')
  return {
    async compare(old:string,next:string,tabs=0) {
      writeFileSync(before,form.replace(slot,old))
      writeFileSync(after,form.replace(slot,next))
      return compareFiles(before,after,[],'390x650',{visual:true,tabs})
    },
    clean:()=>rmSync(dir,{recursive:true,force:true}),
  }
}

test('折叠选择框未选中的时段消失，默认项、像素和 Tab 路径没变也要定位',async t=>{
  const {compare,clean}=setup()
  t.after(clean)
  const report=await compare(slot,'',24)
  assert.equal(report.visual?.pixels,0)
  assert.ok(report.keyboard!.rows.every(row=>row.issues.length===0))
  assert.equal(report.verdict,'fail')
  const change=report.findings.find(f=>f.rule==='field-changed')!
  assert.ok(change.locations?.[0]?.box)
  assert.equal(change.locations[0].path,'body > main > select')
  assert.match(change.message,/可选项从 2 项减至 1 项/)
  assert.match(change.message,/移除/)
  assert.match(visualReport(report),/改前第 2 项/)
})

test('选项未展开时逐项检查组内禁用、隐藏、改名和改值，不在 JSON 或离线报告里写原文',async t=>{
  const {compare,clean}=setup()
  t.after(clean)
  const group=(attr:string)=>`<optgroup label="private-group" ${attr}><option value="private-id">private-customer</option></optgroup>`
  const old=group('')
  for(const [next,kind,available] of [
    [group('disabled'),'disabled',1],
    [group('hidden'),'hidden',1],
    [old.replace('<option','<option style="display:none"'),'hidden',1],
    [old.replace('private-id','private-number'),'value',2],
    [old.replace('private-customer','private-buyer'),'label',2],
    [old.replace('private-group','private-region'),'group',2],
  ] as const) {
    const result=await compare(old,next)
    assert.equal(result.verdict,'fail',kind)
    const changed=result.findings.find(f=>f.options)!
    assert.deepEqual(changed.options,{
      before:{total:2,available:2},after:{total:2,available},
      changes:[{kind,count:1,before:2,after:2}],
    })
    assert.ok(!JSON.stringify(result).includes('private-'))
    assert.ok(!visualReport(result).includes('private-'))
  }
  const same=await compare(group('disabled'),old.replace('<option','<option disabled'))
  assert.equal(same.verdict,'pass')
})

test('列表按相对顺序比较，保留同值项和同名项，前面插入不误报后续全部移动',async ()=>{
  const {compareOptions}=await import('../src/select-options.ts')
  const row=(value:string,label:string)=>({value,label,group:null,disabled:false,hidden:false})
  const a=row('A','a'),b=row('A','b'),c=row('C','a')
  assert.deepEqual(compareOptions([a,b,c],[b,a,c])?.changes,[{kind:'order',count:2,before:1,after:2}])
  assert.deepEqual(compareOptions([a,b,c],[c,a,b,c])?.changes,[{kind:'added',count:1,after:1}])
  assert.deepEqual(compareOptions([c,a,b,c],[a,b,c])?.changes,[{kind:'removed',count:1,before:1}])
  assert.deepEqual(compareOptions([a,a,b,c],[a,b,c])?.changes,[{kind:'removed',count:1,before:2}])
  assert.deepEqual(compareOptions([a,b,c],[{...a,disabled:true},b,c])?.changes,[{kind:'disabled',count:1,before:1,after:1}])
  const off={...a,disabled:true}
  assert.deepEqual(compareOptions([a,a],[off,a])?.changes,[{kind:'disabled',count:1,before:1,after:1}])
  assert.deepEqual(compareOptions([off,a],[a,a])?.changes,[{kind:'enabled',count:1,before:1,after:1}])
  const old=Array.from({length:2000},(_,i)=>row(String(i),'private-customer'))
  const diff=compareOptions(old,old.map(o=>({...o,hidden:true})))!
  assert.deepEqual(diff.changes,[{kind:'hidden',count:2000,before:1,after:1}])
  assert.ok(JSON.stringify(diff).length<180)
})

test('浏览器可用方向键到达普通选项，跳过禁用的分组和隐藏项，检查时不改动选择',async ()=>{
  const {withBrowser,openStatic}=await import('../src/browser.ts')
  const {measureComparison}=await import('../src/measure.ts')
  const html=form.replace('<select id="time"','<select id="time" size="5"')
    .replace(slot,'<optgroup label="组" disabled><option value="x">跳过</option></optgroup><option hidden>跳过</option>'+slot)
  await withBrowser(async b=>{
    const {page}=await openStatic(b,html,{width:390,height:650})
    try {
      const {fields}=await measureComparison(page)
      const options=fields.find(f=>f.type==='select')!.options!
      assert.deepEqual(options.filter(o=>!o.disabled && !o.hidden).map(o=>o.value),['am','pm'])
      assert.equal(await page.inputValue('#time'),'am')
      await page.locator('#time').press('ArrowDown')
      assert.equal(await page.inputValue('#time'),'pm')
    } finally {await page.context().close()}
  })
})
