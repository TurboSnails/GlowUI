import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { withBrowser } from '../src/browser.ts'
import { measurePage } from '../src/measure.ts'
import { fieldFindings } from '../src/form-comparison.ts'
import { compareFiles, compareSizes } from '../src/scene.ts'
import { visualReport } from '../src/visual-report.ts'

const source=readFileSync('test/fixtures/delivery-options.html','utf8')
const yes='for="private-receipt-yes"',no='for="private-receipt-no"'
const crossed=source.replace(yes,no)
const secret=/private-|需要随包裹|电话联系|privatevalue/

test('点“是”实际选中“否”，画面、读屏名称和 Tab 无差异，定位改后标签与其关联控件',async t=>{
  await withBrowser(async b=>{
    const page=await b.newPage()
    try {
      const snapshots=[]
      for (const html of [source,crossed]) {
        await page.setContent(html)
        snapshots.push(await page.locator('main').ariaSnapshot())
        await page.locator('label').nth(2).click()
        assert.equal(await page.locator('[name=receipt]:checked').inputValue(),html===source?'yes':'no')
      }
      assert.equal(snapshots[0],snapshots[1])
    } finally {await page.context().close()}
  })
  const dir=mkdtempSync(join(tmpdir(),'glow-labels-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const a=join(dir,'a.html'),b=join(dir,'b.html')
  writeFileSync(a,source)
  writeFileSync(b,crossed)
  const report=await compareFiles(a,b,[],'390x844',{visual:true})
  assert.equal(report.visual!.pixels,0)
  assert.ok(report.keyboard!.rows.every(r=>r.issues.length===0))
  assert.equal(report.verdict,'fail')
  assert.deepEqual(report.findings.map(f=>f.rule),['field-label'])
  const [issue]=report.findings
  assert.match(issue!.message,/第 3 个标签.*其他控件/)
  assert.deepEqual(issue!.locations!.map(p=>p.annotation),['formLabel','labelTarget'])
  assert.ok(issue!.locations!.every(p=>p.source===undefined && p.box))
  assert.ok(issue!.locations![0]!.box!.x<issue!.locations![1]!.box!.x)
  const html=visualReport(report)
  assert.match(html,/查看关联控件[\s\S]*#vd-after/)
  assert.match(html,/复查方法.*for/)
  assert.doesNotMatch(JSON.stringify(report)+html,secret)
  writeFileSync(b,source.replace(yes,''))
  const again=await compareSizes(a,b,[],[],{against:report.recheck})
  assert.deepEqual(again.delta!.kept,[{rule:'field-label',size:'390x844',count:1,ordinals:[3]}])
  assert.equal(again.delta!.added.length+again.delta!.absent.length,0)
  writeFileSync(b,source.replace('<label '+yes+'>是</label>','<em>是</em>'))
  const removed=await compareSizes(a,b,[],[],{against:report.recheck})
  assert.equal(removed.delta!.kept.find(hit=>hit.rule==='field-label')?.count,1)
  const done=await compareSizes(a,a,[],[],{against:report.recheck})
  assert.equal(done.verdict,'pass')
  assert.equal(done.delta!.absent[0]!.count,1)
})

test('浏览器决定标签绑定，支持多标签、跨容器、隐藏开关、失效引用、重排与等价改写，不触发操作',async()=>{
  await withBrowser(async b=>{
    const page=await b.newPage()
    try {
      const read=async(html:string,mode:'project'|'rewrite'='project')=>{
        await page.setContent('<!doctype html><main>'+html+'</main>')
        await page.evaluate(()=>{
          for (const event of ['click','focus','input','change','submit','invalid'])
            document.addEventListener(event,()=>document.body.dataset.event=event,true)
        })
        const snapshot=await measurePage(page,false,true,mode)
        assert.equal(await page.locator('body').getAttribute('data-event'),null)
        return snapshot
      }
      const label='<label for="private-city"><b>地址</b></label>'
      const first='<textarea id="private-city">privatevalue</textarea>'
      const second='<select id="private-place"><option>选项</option></select>'
      const other='<label for="private-place">其他</label>'
      const base=await read(label+first+other+second)
      const changes=async(html:string)=>fieldFindings(base,await read(html,'rewrite'),'project').filter(f=>f.rule==='field-label')
      for (const same of [label+first+other+second,other+second+label+first,'<label><b>地址</b>'+first+'</label>'+other+second,
        (label+first).replaceAll('private-city','id-22')+other+second]) assert.deepEqual(await changes(same),[])
      for(const broken of [label.replace('private-city','gone'),label.replace('private-city','private-place'),'<span>地址</span>']) {
        const result=await changes(broken+first+other+second)
        assert.equal(result.length,1)
        assert.doesNotMatch(JSON.stringify(result),secret)
      }
      const nested=other.replace('其他','<b>其他</b>')
      const reordered=fieldFindings(await read(label+first+nested+second),await read(nested+second+label+first))
      assert.ok(!reordered.some(f=>f.rule==='field-label'))
      const a='<label>启用<input id="private-a" type="checkbox"></label>'
      const b='<label>启用<input id="private-b" type="checkbox"></label>'
      assert.ok(!fieldFindings(await read(a+b),await read(b+a)).some(f=>f.rule==='field-label'))
      const anon='<label>备注<textarea></textarea></label>'
      assert.deepEqual(fieldFindings(await read(anon),await read('<button>返回</button>'+anon)),[])
      const both=label+'<label for="private-city">地址详情</label>'+first+other+second
      const missing=fieldFindings(await read(both),await read(both.replace('for="private-city"','')))
      assert.equal(missing.length,1)
      assert.match(missing[0]!.message,/不再关联/)
      const hidden='<input hidden type="checkbox" id="private-city"><input hidden type="checkbox" id="private-place">'
      const start=await read(label+hidden)
      const moved=fieldFindings(start,await read(label.replace('private-city','private-place')+hidden))
      assert.match(moved[0]!.message,/其他控件/)
      assert.equal(moved[0]!.locations!.length,1)
      const disabled=fieldFindings(start,await read(label+'<fieldset disabled>'+hidden+'</fieldset>'))
      assert.match(disabled[0]!.message,/禁用/)
      const duplicate=fieldFindings(start,await read('<span hidden id="private-city"></span>'+label+hidden))
      assert.match(duplicate[0]!.message,/不再关联/)
      assert.deepEqual(fieldFindings(await read('<label>无</label>'),await read('<label>无</label>')),[])
    } finally {await page.context().close()}
  })
})
