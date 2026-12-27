import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { compareFiles } from '../src/scene.ts'
import { visualReport } from '../src/visual-report.ts'
import { findingText } from '../src/check.ts'

const html = (links:string,head='')=>`<!doctype html><html lang="zh"><title>订单</title>${head}
<style>a{display:block;padding:10px;color:#114b47;text-decoration:underline}</style>
<main><h1>我的订单</h1>${links}</main></html>`
function files() {
  const dir=mkdtempSync(join(tmpdir(),'glowui-links-'))
  const a=join(dir,'a.html'), b=join(dir,'b.html')
  return {
    clean:()=>rmSync(dir,{recursive:true,force:true}),
    compare:(before:string,after:string,tabs=0)=>{
      writeFileSync(a,before)
      writeFileSync(b,after)
      return compareFiles(a,b,[],'390x610',{tabs,visual:true})
    },
  }
}

test('链接的文字、外观和 Tab 路径不变，仍能核对目标、打开方式和下载行为，报告不含私有地址', async t=>{
  const {compare,clean}=files()
  t.after(clean)
  const page=html(`<a id="private-link" href="/private-orders?token=private-key#private-id">查看订单</a>
    <a href="https://private-origin.invalid/private" target="_blank">帮助</a>
    <a href="/private-file" download="private-name">下载发票</a>`)
  const after=page.replace('private-orders','private-route').replace('private-key','private-other').replace('private-id','private-end')
    .replace('private-origin','private-host').replace('_blank','_self').replace(' download="private-name"','')
  const result=await compare(page,after,6)
  assert.equal(result.visual?.pixels,0)
  assert.ok(result.keyboard?.rows.every(r=>!r.issues.length))
  assert.equal(result.verdict,'fail')
  const links=result.findings.filter(f=>f.rule==='link-changed')
  assert.equal(links.length,3)
  assert.match(links[0]!.message,/路径.*查询参数.*片段/)
  assert.equal(links[0]!.locations?.[0]?.path,'body > main > a:nth-of-type(1)')
  assert.match(links[1]!.message,/站点.*打开方式/)
  assert.match(links[2]!.message,/不再.*下载/)
  assert.ok(links.every(f=>f.locations?.[0]?.box))
  assert.doesNotMatch(JSON.stringify(result)+visualReport(result)+links.map(f=>findingText(f)).join(''),/private-/)
})

test('按浏览器解析的地址比较，识别 base 和失效的页内锚点，保留空 href 与缺少 href 的区别',async t=>{
  const {compare,clean}=files()
  t.after(clean)
  const link='<a href="./orders">订单</a>'
  const initial=html(link,'<base href="https://EXAMPLE.org:443/shop/" target="_blank">')
  const normalized=html('<a target="_BLANK" href="https://example.org/shop/./orders">订单</a>')
  assert.equal((await compare(initial,normalized)).verdict,'pass')
  const moved=await compare(initial,initial.replace('/shop/','/user/'))
  assert.ok(moved.findings.some(f=>f.rule==='link-changed' && f.message.includes('路径')))
  const anchor=html('<a href="#%E9%85%8D%E9%80%81">配送</a><h2 id="配送">时间</h2><a href="">刷新</a>')
  const gone=await compare(anchor,anchor.replace('id="配送"','id="其他"').replace('href=""',''))
  assert.ok(gone.findings.some(f=>f.message.includes('页内目标消失')))
  assert.ok(gone.findings.some(f=>f.message.includes('失去跳转地址')))
})

test('链接被普通文字替换时，提示位置引用改前截图，不能套用改后坐标',async t=>{
  const {compare,clean}=files()
  t.after(clean)
  const result=await compare(html('<a href="/private-path" id="private-id">详情</a>'),html('<span>详情</span>'))
  const missing=result.findings.find(f=>f.rule==='link-changed')!
  assert.match(missing.message,/已移除/)
  assert.equal(missing.locations?.[0]?.source,'previous')
  assert.equal(missing.locations?.[0]?.path,'body > main > a')
  assert.match(visualReport(result),/查看改前位置 1[\s\S]*?#vd-before/)
  assert.doesNotMatch(visualReport(result),/private-/)
})

test('回到页首的空片段和空地址不同，空查询符也保留',async t=>{
  const {compare,clean}=files()
  t.after(clean)
  const initial=html('<a href="#">回到顶部</a><a href="/search?">查询</a>')
  const next=html('<a href="">回到顶部</a><a href="/search">查询</a>')
  const issues=(await compare(initial,next)).findings.filter(f=>f.rule==='link-changed')
  assert.deepEqual(issues.map(f=>f.message),['第 1 个链接 · 片段变化','第 2 个链接 · 查询参数变化'])
})

test('样式切换导航不会把新的目标当成动态地址，也不会把原来链接的动态参数传给另一条',async ()=>{
  const {withBrowser}=await import('../src/browser.ts')
  const {measurePage}=await import('../src/measure.ts')
  const {noteVariableLinks,linkFindings}=await import('../src/link-comparison.ts')
  await withBrowser(async b=>{
    const page=await b.newPage()
    try {
      await page.route('**/*',route=>route.fulfill({contentType:'text/html',body:'<main></main>'}))
      await page.goto('https://orders.invalid/')
      const read=async (mobile:boolean,variant:string)=>{
        await page.setContent(html(`<a ${mobile?'hidden':''} href="/desktop?v=${variant}">详情</a><a ${mobile?'':'hidden'} href="/mobile?v=${variant}">详情</a>`,'<style>[hidden]{display:none!important}</style>'))
        return measurePage(page,false,true,'project')
      }
      const base=await read(false,'one')
      noteVariableLinks(base,await read(false,'two'),'repeat')
      assert.deepEqual(base.links[0]?.varyingParams,[0])
      const expected=await read(true,'one')
      noteVariableLinks(expected,base,'styled')
      assert.deepEqual(linkFindings(expected,await read(true,'two')).map(f=>f.level),['fail'])
      assert.deepEqual(linkFindings(expected,base).map(f=>f.level),['fail'])
    } finally {await page.close()}
  })
})

test('项目副本换端口不影响站内目标，检查不请求链接地址，不执行点击或下载',async ()=>{
  const {withBrowser}=await import('../src/browser.ts')
  const {measurePage}=await import('../src/measure.ts')
  const {linkFindings}=await import('../src/link-comparison.ts')
  await withBrowser(async b=>{
    const page=await b.newPage()
    const visits:string[]=[]
    let downloads=0
    page.on('download',()=>downloads++)
    try {
      await page.route('**/*',route=>{
        const url=new URL(route.request().url())
        visits.push(url.pathname)
        return route.fulfill({contentType:'text/html; charset=utf-8',body:html(`
          <a download="private-invoice.pdf" href="${url.origin}/private-invoice">下载</a>
          <a href="mailto:private-user@example.invalid">邮件</a>
          <script>document.addEventListener('click',()=>document.body.dataset.clicked='1')</script>`)})
      })
      const read=async ()=>measurePage(page,false,true,'project')
      await page.goto('http://127.0.0.1:5031/summary')
      const a=await read()
      await page.goto('http://127.0.0.1:6132/summary')
      const b=await read()
      assert.deepEqual(linkFindings(a,b),[])
      await page.evaluate(()=>{
        document.links[0]!.setAttribute('download','private-other.pdf')
        document.links[1]!.setAttribute('href','tel:12345678')
      })
      const issues=linkFindings(b,await read())
      assert.match(issues[0]!.message,/建议下载文件名变化/)
      assert.match(issues[1]!.message,/站点或协议/)
      assert.doesNotMatch(JSON.stringify(issues),/private-|12345678|example.invalid/)
      assert.equal(await page.locator('body').getAttribute('data-clicked'),null)
      assert.deepEqual(visits,['/summary','/summary'])
      assert.equal(downloads,0)
    } finally {await page.close()}
  })
})
