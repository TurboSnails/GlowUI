import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { withBrowser } from '../src/browser.ts'
import { compareFiles } from '../src/scene.ts'
import { visualReport } from '../src/visual-report.ts'
import { measurePage } from '../src/measure.ts'
import { fieldFindings } from '../src/form-comparison.ts'

const order = `<!doctype html><html lang="zh"><title>配送</title>
<main><h1>配送</h1><form id="private-order" method="post">
<input aria-label="收件人" name="private-name" value="private-person">
<textarea aria-label="地址" name="private-addr">private-location</textarea>
<button name="private-step" value="private-confirm">确认</button></form>
<form id="private-other"></form>
<select aria-label="时段" form="private-order" name="private-slot"><option>上午</option></select>
</main></html>`
const changed = order.replace('name="private-name"', '').replace('name="private-addr"', 'name="private-new"')
  .replace('form="private-order"', 'form="private-other"').replace('<button ', '<button type="button" ')

test('外观、Tab 顺序不变时发现丢失和改名的提交字段、绑错表单的下拉框和失效的提交按钮', async t => {
  // 在独立测试页面上向浏览器索取真值。GlowUI 自身不创建 FormData，也不提交。
  await withBrowser(async b => {
    const page = await b.newPage()
    try {
      const keys = async (html:string) => {
        await page.setContent(html)
        return page.evaluate(() => [...document.forms].map(form => [...new FormData(form).keys()]))
      }
      assert.deepEqual(await keys(order), [['private-name','private-addr','private-slot'],[]])
      assert.deepEqual(await keys(changed), [['private-new'],['private-slot']])
    } finally { await page.close() }
  })
  const dir = mkdtempSync(join(tmpdir(),'glowui-submit-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const a=join(dir,'before.html'), b=join(dir,'after.html')
  writeFileSync(a,order)
  writeFileSync(b,changed)
  const result=await compareFiles(a,b,[],'420x600',{visual:true})
  assert.equal(result.visual?.pixels,0)
  assert.ok(result.keyboard?.rows.every(row=>!row.issues.length))
  assert.equal(result.verdict,'fail')
  const issues=result.findings.filter(f=>f.rule==='field-binding')
  assert.equal(issues.length,4)
  assert.match(issues[0]!.message,/字段 1 失去提交名称/)
  assert.match(issues[1]!.message,/字段 2 提交名称变化/)
  assert.match(issues[2]!.message,/不再提交/)
  assert.match(issues[3]!.message,/第 1 个表单.*第 2 个表单/)
  assert.ok(issues.every(f=>f.locations?.[0]?.box))
  const report=visualReport(result)
  assert.doesNotMatch(JSON.stringify(result)+report,/private-/)
  const output=join(dir,'report.html')
  writeFileSync(output,report)
  await withBrowser(async b=>{
    const page=await b.newPage({offline:true,javaScriptEnabled:false,viewport:{width:320,height:740}})
    try {
      await page.goto(pathToFileURL(output).href)
      assert.match(await page.innerText('.reason'),/字段 1 失去提交名称/)
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),320)
      await page.getByRole('link',{name:/查看检查提示/}).click()
      assert.equal(await page.evaluate(()=>document.activeElement?.id),'findings')
      await page.keyboard.press('Tab')
      await page.keyboard.press('Enter')
      assert.equal(await page.locator('.vd-findings details[open]').count(),1)
    } finally { await page.close() }
  })
})

test('提交行为按浏览器生效值比较，识别按钮覆盖设置，不执行表单事件，不依赖随机表单 id', async () => {
  await withBrowser(async b => {
    const page = await b.newPage()
    try {
      const read = async (html:string) => {
        await page.setContent(html)
        await page.evaluate(()=>{ for(const type of ['formdata','submit','invalid','reset']) document.addEventListener(type,()=>document.body.dataset.event=type,true) })
        const state = await measurePage(page,false,true,'project')
        assert.equal(await page.locator('body').getAttribute('data-event'),null)
        return state
      }
      const base = await read(order)
      const compare = async (content:string) => fieldFindings(base, await read(content),'project')
      assert.deepEqual(await compare(order.replaceAll('private-order','other-id').replace('<button ', '<button type="submit" formmethod="POST" ')),[])
      assert.deepEqual(await compare(order.replace('<main>', '<main><form></form>')),[])
      const anonymous=order.replaceAll('private-order','')
      const anonymousBase=await read(anonymous)
      assert.deepEqual(fieldFindings(anonymousBase,await read(anonymous.replace('<main>','<main><form hidden></form>')),'project'),[])
      const changedButton = await compare(order.replace('value="private-confirm"', 'value="private-cancel" formmethod="get" formnovalidate'))
      assert.equal(changedButton.length,1)
      assert.match(changedButton[0]!.message,/提交值变化/)
      assert.match(changedButton[0]!.message,/POST.*GET/)
      assert.match(changedButton[0]!.message,/跳过.*校验/)
      assert.doesNotMatch(JSON.stringify(changedButton),/private-/)
      assert.match((await compare(order.replace('form="private-order"', 'form="absent"')))[0]!.message,/不再关联表单/)
      assert.match((await compare(order.replace('<button ', '<button type="reset" ')))[0]!.message,/重置/)
    } finally { await page.close() }
  })
})
