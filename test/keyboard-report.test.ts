import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,writeFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {withBrowser} from '../src/browser.ts'
import {compareFiles,compareSizes} from '../src/scene.ts'
import {visualReport} from '../src/visual-report.ts'

const source=readFileSync('test/fixtures/course-bookings.html','utf8')
const changed=source.replace(/(<li [^]*?<\/li>)(\s*)(<li [^]*?<\/li>)/,'$3$2$1')
  .replace('aria-label="取消陶泥捏塑"','tabindex="-1" aria-label="取消陶泥捏塑"')
const files=(t:{after:(fn:()=>void)=>void},old=source,current=changed)=>{
  const dir=mkdtempSync(join(tmpdir(),'glow-tab-report-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const a=join(dir,'a.html'),b=join(dir,'b.html')
  writeFileSync(a,old)
  writeFileSync(b,current)
  return {a,b,out:join(dir,'report.html')}
}

test('离线 HTML 能逐步查看完整 Tab 路径，改后排序同时改变阅读顺序，复用已遮盖的原图且不导出焦点截图',async t=>{
  const {a,b,out}=files(t)
  const report=await compareFiles(a,b,[],'390x844',{visual:true,previews:true})
  assert.ok(report.keyboard!.rows[0].before!.preview)
  report.keyboard!.rows[0].before!.preview='private-focus'
  const html=visualReport(report)
  assert.match(html,/Tab 路径/)
  assert.doesNotMatch(html,/private-focus|booking-clay|booking-print|\.pdf|<script/i)
  assert.equal(html.match(/data:image\/png;base64,/g)?.length,3)
  writeFileSync(out,html)
  await withBrowser(async browser=>{
    const page=await browser.newPage({viewport:{width:320,height:800},offline:true,javaScriptEnabled:false})
    page.setDefaultTimeout(4000)
    try {
      await page.goto(pathToFileURL(out).href)
      const walk=page.locator('.vd-walk')
      await walk.locator('summary').press('Enter')
      const rows=walk.locator('tbody:visible tr:visible')
      assert.equal(await rows.count(),6)
      assert.match(await rows.first().innerText(),/Tab 1[\s\S]*Tab 4/)
      await walk.getByRole('radio',{name:'按改前顺序'}).press('ArrowRight')
      assert.match(await rows.first().innerText(),/Tab 4[\s\S]*Tab 1/)
      assert.match(await rows.last().innerText(),/Tab 3[\s\S]*已移出路径/)
      const toggle=async(name:string)=>walk.getByRole('checkbox',{name}).press('Space')
      await toggle('显示元素路径')
      assert.match(await rows.first().innerText(),/li:nth-of-type\(2\)[\s\S]*li:nth-of-type\(1\)/)
      await toggle('显示截图位置')
      assert.equal(await walk.locator('svg:visible').count(),11)
      assert.equal(await walk.getByRole('columnheader').count(),2)
      assert.equal(await walk.getByRole('cell').count(),12)
      const pair=rows.first().locator('svg')
      const first=(await pair.first().boundingBox())!,second=(await pair.last().boundingBox())!
      assert.ok(first.width>240 && second.y>=first.y+first.height)
      assert.equal(await rows.last().locator('use').getAttribute('href'),'#vd-before')
      assert.deepEqual(await rows.first().locator('use').evaluateAll(list=>list.map(e=>e.getAttribute('href'))),['#vd-before','#vd-after'])
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),320)
      await toggle('只看提醒')
      assert.equal(await rows.count(),4)
      assert.equal(await walk.getByRole('row').count(),5)
      await page.setViewportSize({width:820,height:900})
      assert.equal((await pair.first().boundingBox())!.y,(await pair.last().boundingBox())!.y)
      await toggle('只看提醒')
      await walk.getByRole('radio',{name:'按改后顺序'}).press('ArrowLeft')
      assert.equal(await rows.count(),6)
      assert.equal(await walk.locator('code:visible').count(),11)
    } finally {await page.context().close()}
  })
})

test('截断的路径保留采集边界，各尺寸单独排序和定位。跳过按键时不生成路径表',async t=>{
  const {a,b,out}=files(t)
  const skipped=await compareFiles(a,b,[],'390x844',{visual:true,tabs:0})
  assert.doesNotMatch(visualReport(skipped),/<details class="vd-walk"/)
  const report=await compareSizes(a,b,[],['390x844','820x900'],{visual:true,tabs:3})
  const html=visualReport(report)
  assert.match(html,/只检查了部分路径/)
  assert.doesNotMatch(html,/已移出路径/)
  writeFileSync(out,html)
  await withBrowser(async browser=>{
    const p=await browser.newPage({javaScriptEnabled:false,offline:true})
    p.setDefaultTimeout(4000)
    try {
      await p.goto(pathToFileURL(out).href)
      const walk=p.locator('.vd-walk:visible')
      await walk.locator('summary').press('Space')
      assert.match(await walk.innerText(),/未采集到/)
      await walk.getByRole('radio',{name:'按改前顺序'}).press('ArrowRight')
      await walk.getByRole('checkbox',{name:'显示截图位置'}).press('Space')
      assert.equal(await walk.locator('svg:visible').count(),6)
      await p.locator('.compare-widths input:checked').press('ArrowRight')
      await walk.locator('summary').press('Space')
      assert.equal(await walk.getByRole('radio',{name:'按改前顺序'}).isChecked(),true)
      assert.equal(await walk.locator('svg:visible').count(),0)
      await p.locator('.compare-widths input:checked').press('ArrowLeft')
      assert.equal(await walk.getByRole('radio',{name:'按改后顺序'}).isChecked(),true)
      assert.equal(await walk.locator('svg:visible').count(),6)
      assert.ok(await p.locator('.vd-batch section').evaluateAll(list=>list.every(section=>
        [...section.querySelectorAll('.vd-walk use')].every(use=>!!section.querySelector(use.getAttribute('href')!)))))
    } finally {await p.context().close()}
  })
})

test('初始、屏外和没有焦点分别表达，路径按纯文本处理',async t=>{
  const html='<!doctype html><html lang="zh"><title>结算</title><button autofocus>支付</button><button style="display:block;margin-top:900px">取消</button></html>'
  const {a,b}=files(t,html,html)
  const result=await compareFiles(a,b,[],'390x844',{visual:true})
  result.keyboard!.rows[0].after!.path='</code><img src="https://example.org/">'
  const output=visualReport(result)
  assert.doesNotMatch(output,/<img |<script/i)
  assert.match(output,/&lt;img src=&quot;/)
  assert.match(output,/初始焦点/)
  assert.match(output,/截图中未标出/)
  for (const f of [a,b]) writeFileSync(f,'<!doctype html><html lang="zh"><title>提示</title><main>已提交</main></html>')
  const none=await compareFiles(a,b,[],'390x844',{visual:true})
  assert.match(visualReport(none),/两份网页均未找到 Tab 焦点/)
})
