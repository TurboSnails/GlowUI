import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { spawnSync } from 'node:child_process'
import { withBrowser } from '../src/browser.ts'
import { measurePage } from '../src/measure.ts'
import { fieldFindings } from '../src/form-comparison.ts'
import { compareFiles, compareSizes } from '../src/scene.ts'
import { visualReport } from '../src/visual-report.ts'

const base=readFileSync('test/fixtures/delivery-form.html','utf8').replace('<textarea ','<textarea maxlength="120" ')
const short=base.replace('maxlength="120"','maxlength="6"')
const secrets=/private-|到达前请先联系|演示客户甲|2032-09-18|98765/
const files=()=>{
  const dir=mkdtempSync(join(tmpdir(),'glow-limits-'))
  return {a:join(dir,'a.html'),b:join(dir,'b.html'),clean:()=>rmSync(dir,{recursive:true,force:true})}
}

test('备注最多能写 6 个单位，浏览器会截断却不报过长，像素和 Tab 都看不出',async t=>{
  await withBrowser(async browser=>{
    const page=await browser.newPage()
    try {
      for (const [html,n] of [[base,8],[short,6]] as const) {
        await page.setContent(html)
        const note=page.locator('textarea')
        await note.fill('')
        await note.pressSequentially('GATE 12B')
        assert.equal((await note.inputValue()).length,n)
        assert.equal(await note.evaluate(el=>(el as HTMLTextAreaElement).validity.tooLong),false)
      }
    } finally {await page.context().close()}
  })
  const {a,b,clean}=files()
  t.after(clean)
  writeFileSync(a,base)
  writeFileSync(b,short)
  const report=await compareFiles(a,b,[],'390x844',{visual:true})
  assert.equal(report.visual?.pixels,0)
  assert.deepEqual(report.keyboard?.rows.map(row=>row.issues),[[],[],[],[]])
  assert.equal(report.verdict,'fail')
  assert.deepEqual(report.findings.map(f=>[f.rule,f.ordinal]),[['field-length',3]])
  assert.match(report.findings[0]!.message,/长度上限从 120 降至 6.*maxlength/)
  assert.equal(report.findings[0]!.locations?.[0]?.path,'body > main > textarea')
  assert.ok(report.findings[0]!.locations?.[0]?.box)
  assert.match(visualReport(report),/复查方法.*输入 7 个英文字母/)
  assert.doesNotMatch(JSON.stringify(report)+visualReport(report),secrets)
  const cli=spawnSync(process.execPath,['src/cli.ts','check',a,b,'--tabs','0'],{encoding:'utf8'})
  assert.equal(cli.status,2,cli.stderr)
  assert.match(cli.stdout,/复查方法.*输入 7 个英文字母/)
  assert.doesNotMatch(cli.stdout,secrets)
})

test('原生限制按实际类型、禁用状态和浏览器解析值比较，不运行输入、校验或提交事件',async()=>{
  await withBrowser(async browser=>{
    const page=await browser.newPage()
    try {
      const render=async(html:string,mode:'project'|'rewrite'='project')=>{
        await page.setContent('<!doctype html><form>'+html+'</form>')
        await page.evaluate(()=>{
          for (const type of ['input','change','invalid','submit','formdata'])
            document.addEventListener(type,()=>document.body.dataset.event=type,true)
        })
        const sample=await measurePage(page,false,true,mode)
        assert.equal(await page.locator('body').getAttribute('data-event'),null)
        return sample
      }
      const changes=async(tag:string,attrs:string,next:string,mode:'project'|'rewrite'='project')=>{
        const read=(s:string)=>render('<'+tag+' '+s+'>',mode)
        return fieldFindings(await read(attrs),await read(next),'project')
      }
      for (const [tag,attrs,next] of [
        ['input','minlength="0" maxlength="n" pattern="["','max="10" step="4"'],
        ['input readonly','','maxlength="1" pattern="abc"'],
        ['fieldset disabled><input','','maxlength="1" pattern="abc"'],
        ['input type="checkbox"','','maxlength="1" pattern="abc" min="8"'],
        ['input type="number" min="1"','max="10"','minlength="2" pattern="abc" max="1e1" step="1.00"'],
        ['input type="number"','min="x" max="no" step="-1"','step="0"'],
        ['input type="time"','min="09:10"','min="09:10:00" step="60"'],
        ['input type="date"','min="2027-02-29"',''],
        ['input type="datetime-local"','max="2027-05-08T10:10"','max="2027-05-08 10:10:00"'],
        ['input type="range"','','min="0" max="100" step="1"'],
        ['input type="week"','step="ANY"','step="any"'],
      ] as const) assert.deepEqual(await changes(tag,attrs,next),[],tag)
      for (const [tag,attrs,next,rule,expected] of [
        ['input type="email"','minlength="3"','minlength="5"','field-length',/长度下限从 3 升至 5/],
        ['input type="password"','','maxlength="0"','field-length',/新增长度上限 0/],
        ['input type="tel"','','pattern=""','field-format',/新增.*pattern/],
        ['input type="search"','pattern="private-code"','pattern="["','field-format',/移除.*pattern/],
        ['input role="combobox" aria-controls="list"','pattern="private-code"','pattern=".+"','field-format',/格式.*变化/],
        ['input type="number"','min="3" max="98765"','min="5" max="80"','field-range',/下限提高.*上限降低/],
        ['input type="date"','min="2032-09-18"','','field-range',/移除.*下限/],
        ['input type="week"','max="2025-W22"','max="2026-W02"','field-range',/上限提高/],
        ['input type="month"','','min="2032-09"','field-range',/新增.*下限/],
        ['input type="time"','step="600"','step="any"','field-step',/移除.*步长/],
        ['input type="number"','step="any"','','field-step',/新增.*步长/],
        ['input type="datetime-local"','','step="900"','field-step',/步长变化/],
      ] as const) {
        const issues=await changes(tag,attrs,next)
        assert.equal(issues.length,1,tag)
        assert.equal(issues[0]!.rule,rule)
        assert.match(issues[0]!.message,expected)
        assert.doesNotMatch(JSON.stringify(issues),secrets)
      }
      assert.equal((await changes('textarea','maxlength="9"','','rewrite'))[0]!.rule,'field-length')
    } finally {await page.context().close()}
  })
})

test('用独立输入框的浏览器校验结果核对日期、时间、空格式和默认步长起点',async()=>{
  await withBrowser(async browser=>{
    const page=await browser.newPage()
    try {
      const read=async(type:string,attr:string,value:string)=>{
        await page.setContent(`<!doctype html><input type="${type}" ${attr}>`)
        const valid=await page.locator('input').evaluate((el:HTMLInputElement,v)=>{
          el.value=v
          return el.validity.valid
        },value)
        return {valid,snapshot:await measurePage(page,false,true,'project')}
      }
      for (const [type,before,after,value,rule] of [
        ['date','min="2027-02-29"','min="2027-03-01"','2027-02-20','field-range'],
        ['time','step="any"','step="600"','09:11','field-step'],
        ['text','pattern="["','pattern=""','a','field-format'],
        ['number','step="2" value="3"','step="2" value="4"','5','field-step'],
      ] as const) {
        const a=await read(type,before,value), b=await read(type,after,value)
        assert.deepEqual([a.valid,b.valid],[true,false],type)
        assert.deepEqual(fieldFindings(a.snapshot,b.snapshot,'project').map(f=>f.rule),[rule])
      }
      const a=await read('number','step="0.1" value="0.1"','0.5')
      const b=await read('number','step="0.1" value="0.3"','0.5')
      assert.deepEqual([a.valid,b.valid],[true,true])
      assert.deepEqual(fieldFindings(a.snapshot,b.snapshot,'project'),[])
    } finally {await page.context().close()}
  })
})

test('限制变化按原字段和实测尺寸复查，格式表达式和日期边界不写进报告',async t=>{
  const {a,b,clean}=files()
  t.after(clean)
  const code='<input id="private-code" aria-label="编码" pattern="[A-Z]{5}">'
  const day='<input id="private-day" aria-label="日期" type="date" min="2032-09-18">'
  const html=(x:string,y:string)=>'<!doctype html><html lang="zh"><title>预约</title><main><h1>预约</h1>'+x+y+'</main></html>'
  writeFileSync(a,html(code,day))
  writeFileSync(b,html(code.replace('[A-Z]{5}','private-expression'),day))
  const first=await compareSizes(a,b,[],['390x844','1280x800'],{tabs:0})
  writeFileSync(b,html(day.replace('2032','2033'),code.replace('[A-Z]{5}','private-expression')))
  const second=await compareSizes(a,b,[],[],{against:first.recheck,visual:true})
  assert.deepEqual(second.delta!.kept.filter(h=>h.rule==='field-format').map(h=>h.ordinals),[[2],[2]])
  assert.deepEqual(second.delta!.added.filter(h=>h.rule==='field-range').map(h=>h.ordinals),[[1],[1]])
  assert.doesNotMatch(JSON.stringify([first,second]),secrets)
})
