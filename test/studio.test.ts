// 只用临时项目和假的 claude，页面也只在本机提供。
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { PNG } from 'pngjs'

const home = mkdtempSync(join(tmpdir(), 'glowui-studio-')), bin = join(home, 'bin'), log = join(home, 'calls')
process.env.GLOWUI_HOME = home
process.env.PATH = bin + delimiter + process.env.PATH
mkdirSync(bin)
writeFileSync(join(bin, 'claude'), `#!${process.execPath}
const fs = require('node:fs')
if (process.argv.includes('--version')) { console.log('fake'); process.exit(0) }
let data = ''
process.stdin.on('data', (d) => data += d).on('end', () => {
  const text = JSON.parse(data).message.content.at(-1).text
  fs.appendFileSync(${JSON.stringify(log)}, text + '\\n')
  if (process.env.FAIL) return console.log(JSON.stringify({ type: 'result', is_error: true, result: 'not logged in' }))
  if (text.includes('outOfScope')) {
    const result = { overview: '突出按钮', questions: [{ question: '谁在用？', options: ['店员', '老板'], recommended: 0 }] }
    return console.log(JSON.stringify({ type: 'result', result: JSON.stringify(result) }))
  }
  const ink=text.match(/(e\\d+) 文字对比度不足.*指定文字色 (#[0-9a-f]{6})/)
  const result = text.includes('实际效果') ? { changes: [] } : ink ? { changes:[
    {ref:ink[1], property:'color', value:ink[2]}
  ] } : text.includes('请优先处理这些实测问题') ? { changes: [
    { ref: text.match(/(e\\d+) <button>/)[1], property: 'font-size', value: '16px' },
    { ref: text.match(/(e\\d+) <button>/)[1], property: 'padding-left', value: '6px' },
    { ref: text.match(/(e\\d+) <h1>/)[1], property: 'color', value: '#b4421c' }
  ] } : { changes: [
    { ref: text.match(/(e\\d+) <button>/)[1], property: 'background-color', value: '#2648ab' },
    { ref: text.match(/(e\\d+) <button>/)[1], property: 'padding-left', value: '28px' },
    { ref: text.match(/(e\\d+) <h1>/)[1], property: 'color', value: '#b4421c' }
  ] }
  console.log(JSON.stringify({ type: 'result', result: JSON.stringify(result), usage: {} }))
})
`)
chmodSync(join(bin, 'claude'), 0o755)
after(() => rmSync(home, { recursive: true, force: true }))
const P = await import('../src/project.ts')
const { withBrowser } = await import('../src/browser.ts')
const { newRun, runDir, saveCase, saveRun, writeJson } = await import('../src/store.ts')
const { appendPages, feedback, studio, visibleRuns } = await import('../src/studio.ts')
const viewport = { width: 820, height: 1180, scale: 1 }
const make = (url: string) => {
  const p = P.createProject(url, { agent: 'claude', viewport, want: '突出按钮', pages: ['/a'] })
  p.settled = true
  p.pages[0]!.ready = true
  P.pointTo(p, url)
  writeFileSync(P.designFile(p), '统一风格')
  P.saveProject(p)
  return p
}

test('旧稿按长图坐标标注，新稿按服务端保存的元素定位，限制条数、长度和位置', () => {
  saveCase({ id: 'shop', title: 'shop', source: { kind: 'url', url: 'http://127.0.0.1:1' }, viewport: { width: 50, height: 1000, scale: 2 }, locked: [], platform: 'web' })
  const r = newRun('shop', 'tune'), dir = runDir(r.case, r.id)
  writeFileSync(join(dir, 'after.png'), PNG.sync.write(new PNG({ width: 100, height: 2000 })))
  const mark = { x: 9, y: 1820, text: '太大' }
  assert.match(feedback(r, '', [mark]), /\[5,910\] 处.*太大/)
  writeJson(join(dir, 'elements.json'), [{ selector: '#buy', text: '下单', tag: 'button', x: 5, y: 1800, w: 40, h: 25 }])
  const picked = { ...mark, node: 0, selector: '伪造' }
  const notes = feedback(r, '整体更紧凑', [picked, mark])
  assert.match(notes, /整体更紧凑\n第 1 处.*#buy.*下单.*太大\n第 2 处.*\[5,910\]/)
  assert.doesNotMatch(notes, /伪造/)
  assert.throws(() => feedback(r, '', Array(21).fill(mark)), /20/)
  assert.throws(() => feedback(r, '字'.repeat(5001), []), /5000/)
  for (const bad of [{ text: ' ' }, { text: '字'.repeat(501) }, { node: '../' }, { node: 1 }, { x: -1 }, { y: 2000 }, { x: '9' }, { y: 12 }]) {
    assert.throws(() => feedback(r, '', [{ ...picked, ...bad }]))
  }
})

test('尺寸修正和原稿都能选，追加页面保留原稿、回答和约定', () => {
  const p = make('http://127.0.0.1:2'), x = p.pages[0]!
  const carried = newRun(x.case, 'merge'), original = newRun(x.case, 'tune'), fixed = newRun(x.case, 'merge')
  for (const r of [carried, original, fixed]) r.status = 'candidate'
  fixed.parent = original.id
  assert.deepEqual(visibleRuns([carried, original, fixed]), [original, fixed])
  x.approved = original.id
  p.answers = [{ question: '谁在用？', answer: '店员' }]
  p.feedback = { '/a': ['标题大一点'] }
  appendPages(p, ['/a', '/b'])
  const saved = P.loadProject(p.id)
  assert.deepEqual(saved.pages[0], x)
  assert.equal(saved.pages[1]!.path, '/b')
  assert.deepEqual(saved.answers, p.answers)
  assert.deepEqual(saved.feedback, p.feedback)
  assert.equal(P.designText(saved), '统一风格')
  assert.equal(saved.settled, true)
})

const post = async (url: string, name: string, data: object) => fetch(url + 'api/' + name, { method: 'POST', headers: { origin: url.slice(0, -1) }, body: JSON.stringify(data) })
const state = async (url: string) => {
  for (;;) {
    const d = await (await fetch(url + 'api/state')).json() as any
    if (!d.busy) return d
    await new Promise((ok) => setTimeout(ok, 100))
  }
}

test('撤回后旧结果过期，服务端拒绝合并', async (t) => {
  const p = make('http://127.0.0.1:1'), x = p.pages[0]!
  x.approved = 'a'
  p.applied = { branch: 'glowui/shop', commit: '1234567', at: '', files: [], note: '', pages: [], approvals: { [x.case]: 'a' } }
  P.saveProject(p)
  const s = await studio(p.id, 0)
  t.after(() => s.close())
  const before = await state(s.url)
  assert.equal(before.applied.stale, false)
  assert.ok((await post(s.url, 'reopen', { page: 0 })).ok)
  assert.equal((await state(s.url)).applied.stale, true)
  const blocked = await post(s.url, 'merge', {})
  assert.equal(blocked.status, 400)
  assert.match(await blocked.text(), /设计已经变了/)
})

test('登录后接着出稿，服务停了重新连接，改要求后重新提问和出稿，拒绝旧回答', { timeout: 90000 }, async (t) => {
  const site = createServer((_, res) => {
    res.setHeader('content-type', 'text/html; charset=utf-8')
    res.end('<!doctype html><title>小店</title><h1>订单</h1><button>购买</button>')
  })
  const listen = (port: number) => new Promise<void>((ok, fail) => site.once('error', fail).listen(port, '127.0.0.1', ok))
  await listen(0)
  t.after(() => site.close())
  const port = (site.address() as { port: number }).port, p = make('http://127.0.0.1:' + port)
  const s = await studio(p.id, 0)
  t.after(() => s.close())
  const act = async (name: string, data = {}) => {
    assert.ok((await post(s.url, name, data)).ok)
    return state(s.url)
  }
  const first = await act('loginDone')
  assert.equal(first.error, null)
  assert.ok(first.pages[0].runs.length)
  site.closeAllConnections()
  await new Promise<void>((ok) => site.close(() => ok()))
  const offline = await act('describe', { want: '标题更醒目', pages: ['/a'] })
  assert.match(offline.error, /打不开/)
  await listen(port)
  const questions = await act('retry')
  assert.equal(questions.questions.length, 1)
  await withBrowser(async (browser) => {
    const tab = await browser.newPage()
    try {
      await tab.goto(s.url)
      await tab.getByText('老板', { exact: true }).click()
      const input = tab.getByLabel('谁在用？ 的其他答案')
      await input.fill('旧回答')
      const data = { round: questions.round, answers: { q1: '店员' } }
      const next = await act('answer', data)
      assert.equal(next.error, null)
      assert.deepEqual(next.answers.map((a: any) => a.answer), ['店员'])
      await tab.waitForTimeout(1500)
      assert.equal(await input.inputValue(), '旧回答')
      await tab.getByRole('button', { name: '提交', exact: true }).click()
      await tab.getByText('问题已经更新，请看新的问题', { exact: true }).first().waitFor()
      await tab.getByText('还想再确认几点').waitFor()
      assert.equal(await input.inputValue(), '')
      assert.equal(await tab.getByRole('radio').first().isChecked(), true)
      assert.deepEqual((await state(s.url)).answers, next.answers)
      const last = await act('answer', { round: next.round, last: true })
      assert.equal(last.error, null)
      assert.ok(last.pages[0].runs.length > first.pages[0].runs.length)
    } finally { await tab.close() }
  })
})

test('网页只允许访问本页的方案和已检查的尺寸，网址项目可以导出和复制 CSS', async (t) => {
  const p = make('http://127.0.0.1:1')
  const x = p.pages[0]!, r = newRun(x.case, 'tune'), dir = runDir(r.case, r.id)
  r.status = 'candidate'; x.approved = r.id
  r.changes = [{ ref: 'e0', property: 'color', value: '#222', from: '#333', reason: '', selectors: ['h1'], label: '标题', region: '正文' }]
  r.fit = [{ size: '390x844', findings: [], shot: true }]
  mkdirSync(join(dir, 'fit', '390x844'), { recursive: true })
  writeFileSync(join(dir, 'fit', '390x844', 'after.png'), '手机')
  saveRun(r); P.saveProject(p, '小店')
  const s = await studio(p.id, 0)
  t.after(() => s.close())
  assert.equal((await state(s.url)).name, p.name)
  const url = s.url + 'img?page=0&run=' + r.id + '&kind=after&size='
  assert.equal(await (await fetch(url + '390x844')).text(), '手机')
  for (const bad of ['../../', '820x1180', '1440x900', '390x844/..']) assert.equal((await fetch(url + bad)).status, 400)
  for (const page of [null, -1, '0.0', [], '']) assert.equal((await post(s.url, 'fit', { page, run: r.id })).status, 400)
  assert.equal((await post(s.url, 'export', { page: 0, run: '../' })).status, 400)
  assert.equal((await post(s.url, 'openProject', { path: home })).status, 400)
  const css = await (await post(s.url, 'export', { page: 0, run: r.id, copyOnly: true })).json() as any
  assert.match(css.css, /h1.*\n.*color: #222/)
  assert.ok(!existsSync(join(dir, 'export')))
  // 用假的打开命令，避免弹出访达。
  writeFileSync(join(bin, 'open'), '#!/bin/sh\nexit 0\n', { mode: 0o755 })
  const saved = await (await post(s.url, 'export', { page: 0, run: r.id })).json() as any
  assert.equal(readFileSync(join(saved.path, 'changes.css'), 'utf8'), css.css)
  // 上一批检查遗留在磁盘的尺寸，不在当前项目的检查清单中。
  const old = join(dir,'fit','767x900')
  mkdirSync(old)
  writeJson(join(old,'result.json'), { findings: [], checkedAt: Date.now(), shot: true, screen: 1 })
  const report = await (await post(s.url, 'export', { page: 0, run: r.id, report: true })).json() as any
  const html = readFileSync(report.path, 'utf8')
  assert.match(html, /390×844/)
  assert.doesNotMatch(html, /767×900|<img|http:\/\//)
  await withBrowser(async browser => {
    const page = await browser.newPage({ viewport:{width:390,height:844} })
    page.setDefaultTimeout(8000)
    await page.goto(s.url)
    const reportBox = page.locator('.reportBox')
    const option = reportBox.getByLabel('附上改动清单')
    assert.equal(await option.isChecked(), false)
    await option.check()
    await reportBox.getByRole('button',{name:'保存离线检查报告'}).click()
    await page.getByText(/checks-changes\.html/).waitFor()
    const checklist = readFileSync(join(dir,'checks-changes.html'),'utf8')
    assert.match(checklist,/标题[\s\S]*390×844/)
    assert.doesNotMatch(checklist,/767×900|<image|<img|<svg/)
    assert.equal(readFileSync(report.path,'utf8'),html)
    await page.close()
  })
  assert.equal((await post(s.url, 'export', { page: 1, run: r.id, report: true })).status, 400)
})

test('项目勾选偏差修正已有补丁，保留其他样式和原值，沿用检查尺寸，不调用模型', {timeout:90000},async t=>{
  const site = createServer((_,res)=>{
    res.setHeader('content-type','text/html; charset=utf-8')
    res.end('<!doctype html><title>小店</title><style>body{margin:0}button{padding:8px;color:white;background:#222}</style><h1>订单</h1><button>确认</button>')
  })
  await new Promise<void>(ok=>site.listen(0,'127.0.0.1',ok))
  t.after(()=>site.close())
  const p = make('http://127.0.0.1:' + (site.address() as {port:number}).port)
  const spec = '---\nname: Shop\nspacing:\n  base: 8px\n  medium: 12px\n---\n# Shop'
  writeFileSync(P.designFile(p),spec)
  const s = await studio(p.id,0)
  t.after(()=>s.close())
  const {tune} = await import('../src/pipeline.ts')
  const source = await tune(p.pages[0]!.case,{agent:'claude',direction:'overall',design:spec})
  assert.equal(source.status,'candidate')
  // 模拟还没有按方案保存规范副本的旧项目。目录中的规范版本须与原稿一致。
  rmSync(join(runDir(source.case,source.id),'DESIGN.md'))
  assert.ok((await post(s.url,'fit',{page:0,run:source.id})).ok)
  await state(s.url)
  assert.ok((await post(s.url,'reading',{page:0,run:source.id,size:'390x844'})).ok)
  const checked = await state(s.url)
  assert.equal(checked.pages[0].runs[0].reading.width,390)
  const sizes = checked.pages[0].runs[0].fit.map((x:any)=>x.size)
  assert.ok(sizes.length)
  assert.ok(checked.pages[0].runs[0].fit.every((x:any)=>x.designAudit.review===source.designAudit!.review))
  const index=source.designAudit!.rows.findIndex(x=>x.status==='review' && x.label==='内边距（左）' && x.actual==='28px')
  assert.equal((await post(s.url,'previewDesign',{page:0,run:source.id,picks:[{index,value:'12px'}],size:'321x740'})).status,400)
  const before = readFileSync(log,'utf8')
  await withBrowser(async b=>{
    const page = await b.newPage()
    page.setDefaultTimeout(30000)
    try {
      await page.goto(s.url)
      const phone = page.locator('details[data-size="390x844"]')
      await phone.locator(':scope > summary').click()
      const details = phone.locator('.design-audit')
      await details.locator(':scope > summary').click()
      assert.equal(await details.getByRole('checkbox').count(),0)
      await details.getByRole('button',{name:/查看位置.*内边距/}).first().click()
      const dialog = page.getByRole('dialog',{name:'问题位置'})
      await dialog.locator('i').waitFor()
      assert.match(await dialog.locator('img').getAttribute('src') ?? '',/size=390x844/)
      await page.keyboard.press('Escape')
      const panel = page.locator('.design-audit').first()
      await panel.locator(':scope > summary').click()
      await panel.getByRole('checkbox',{name:/内边距.*28px/}).check()
      assert.equal(await panel.getByRole('combobox',{name:/内边距/}).inputValue(),'12px')
      assert.match(await panel.innerText(),/推荐 12px（最接近实测值）/)
      await panel.getByText('预计待核对 '+source.designAudit!.review+' → '+(source.designAudit!.review-1),{exact:false}).waitFor()
      const preview = await panel.getByAltText('修正预览截图').getAttribute('src')
      await panel.getByRole('combobox',{name:'修正预览画面'}).selectOption('390x844')
      await panel.getByText('预计待核对 '+source.designAudit!.review+' → '+(source.designAudit!.review-1),{exact:false}).waitFor()
      const narrowPreview=await panel.getByAltText('修正预览截图').getAttribute('src')
      assert.notEqual(narrowPreview,preview)
      assert.equal(await panel.getByAltText('修正前截图').getAttribute('src'),'data:image/png;base64,'+readFileSync(join(runDir(source.case,source.id),'fit','390x844','after.png'),'base64'))
      const batch=panel.locator('.preview-all')
      await batch.getByRole('button',{name:/检查全部/}).click()
      await batch.getByRole('button',{name:'查看主画面'}).waitFor()
      await batch.getByRole('button',{name:'停止检查'}).click()
      await batch.getByText(/已停止/).waitFor()
      await batch.getByRole('button',{name:/重新检查全部/}).click()
      await batch.getByText(new RegExp('已检查 '+(sizes.length+2)+' 组，')).waitFor()
      assert.equal(await batch.locator('li').count(),sizes.length+2)
      assert.equal(await batch.getByRole('button',{name:'查看 390×844 浅色'}).count(),1)
      await batch.getByRole('button',{name:'查看 阅读 390×844 浅色'}).click()
      await panel.getByRole('combobox',{name:'修正预览阅读模式'}).selectOption('spacing')
      await panel.getByAltText('修正前截图').waitFor()
      assert.equal(await panel.getByAltText('修正前截图').getAttribute('src'),'data:image/png;base64,'+readFileSync(join(runDir(source.case,source.id),'reading','spacing.png'),'base64'))
      assert.equal((await state(s.url)).pages[0].runs.length,1)
      await panel.getByRole('button',{name:'修正并复查'}).click()
      await panel.locator('.fix-result').waitFor()
      const d = await state(s.url)
      assert.equal(d.error,null)
      const fixed = d.pages[0].runs.find((x:any)=>x.id===d.done.fixed)
      assert.equal(preview,'data:image/png;base64,'+readFileSync(join(runDir(source.case,fixed.id),'after.png'),'base64'))
      assert.equal(narrowPreview,'data:image/png;base64,'+readFileSync(join(runDir(source.case,fixed.id),'fit','390x844','after.png'),'base64'))
      assert.deepEqual(fixed.fit.map((x:any)=>x.size),sizes)
      assert.ok(fixed.fit.every((x:any)=>x.designAudit.review===source.designAudit!.review-1))
      assert.ok(fixed.changes.some((x:any)=>x.property==='padding-left' && x.from==='8px' && x.value==='12px'))
      assert.ok(fixed.changes.some((x:any)=>x.property==='background-color' && x.value==='#2648ab'))
      assert.equal(fixed.designAudit.review,source.designAudit!.review - 1)
      assert.ok(fixed.designAudit.rows.some((x:any)=>x.label==='外边距（上下）' && x.status==='review'))
      assert.ok(fixed.designAudit.rows.some((x:any)=>x.label==='内边距（左）' && x.actual==='12px' && x.status==='match'))
      assert.equal(readFileSync(log,'utf8'),before)
    } finally {await page.close()}
  })
})

test('重开本地项目后预览会连接新端口，保留原方案且不重复出稿',async t=>{
  const root = mkdtempSync(join(home,'preview-'))
  writeFileSync(join(root,'index.html'),'<style>button{padding:8px}</style><h1>订单</h1><button>确认</button>')
  const p = P.createProject(root,{agent:'claude',viewport,want:'突出按钮',pages:['/']})
  const x = p.pages[0]!
  p.settled = x.ready = true
  P.saveProject(p)
  const spec = '---\nname: Shop\nspacing:\n  base: 12px\n---\n# Shop'
  writeFileSync(P.designFile(p),spec)
  const site = await P.connect(p)
  P.pointTo(p,site.url)
  const {tune} = await import('../src/pipeline.ts')
  const source = await tune(x.case,{agent:'claude',direction:'overall',design:spec}).finally(()=>site.stop())
  const index = source.designAudit!.rows.findIndex(x=>x.label==='内边距（左）' && x.actual==='28px')
  assert.ok(index>=0)
  delete p.port
  P.saveProject(p)
  const s = await studio(p.id,0)
  t.after(()=>s.close())
  const before = readFileSync(log,'utf8')
  const result = await post(s.url,'previewDesign',{page:0,run:source.id,picks:[{index,value:'12px'}]})
  assert.equal(result.status,200)
  assert.equal((await result.json() as any).review,source.designAudit!.review-1)
  assert.equal(P.pageRuns(x).length,1)
  assert.equal(readFileSync(log,'utf8'),before)
})

test('多处意见一起出稿，换尺寸不调用模型，继续选页保留通过的结果和约定', { timeout: 90000 }, async (t) => {
  const site = createServer((_, res) => {
    res.setHeader('content-type', 'text/html; charset=utf-8')
    res.end('<!doctype html><title>小店</title><style>button{width:365px;box-sizing:content-box;padding:6px}</style><h1>订单</h1><button id="buy">购买</button>')
  })
  await new Promise<void>((ok, fail) => site.once('error', fail).listen(0, '127.0.0.1', ok))
  t.after(() => site.close())
  const p = make('http://127.0.0.1:' + (site.address() as { port: number }).port)
  p.answers = [{ question: '谁在用？', answer: '店员' }]
  P.saveProject(p)
  let s = await studio(p.id, 0)
  t.after(() => s.close())
  const act = async (name: string, data: object) => {
    const res = await post(s.url, name, data)
    assert.ok(res.ok, await res.clone().text())
    const d = await state(s.url)
    assert.equal(d.error, null)
    return d
  }
  const first = await act('draft', { page: 0 })
  const from = first.pages[0].runs[0].id
  const nodes = await (await fetch(s.url + 'api/elements?page=0&run=' + from)).json() as any[]
  const marks = ['button', 'h1'].map((tag, i) => {
    const node = nodes.findIndex((n) => n.tag === tag), n = nodes[node]
    return { node, x: n.x + 1, y: n.y + 1, text: ['颜色更深', '标题突出'][i] }
  })
  process.env.FAIL = '1'
  t.after(() => { delete process.env.FAIL })
  const task = { page: 0, from, notes: '保持简洁', marks, draftId: 'retry-1' }
  assert.ok((await post(s.url, 'draft', task)).ok)
  const failed = await state(s.url)
  assert.match(failed.error, /claude auth login/)
  assert.equal(failed.done.draft, undefined)
  assert.equal(failed.pages[0].runs.length, first.pages[0].runs.length)
  delete process.env.FAIL
  const next = await act('retry', {})
  assert.equal(next.done.draft, task.draftId)
  assert.equal(next.pages[0].runs.length, first.pages[0].runs.length + 1)
  const run = next.pages[0].runs.at(-1).id, calls = readFileSync(log, 'utf8')
  assert.match(calls, /保持简洁\n第 1 处（e1 文字“购买”）：颜色更深\n第 2 处（e0 文字“订单”）：标题突出/)
  assert.equal(calls.split('保持简洁').length - 1, 3, '失败、重试、核对都带上原来的意见')
  const fit = await act('fit', { page: 0, run })
  assert.deepEqual(fit.pages[0].runs.at(-1).fit.map((x: any) => x.size), ['390x844', '1440x900'])
  assert.ok(fit.pages[0].runs.at(-1).fit[0].findings.some((f: any) => f.rule === 'overflow-x'))
  const fixed = await act('fitFix', { page: 0, run })
  const revised = fixed.pages[0].runs.find((x: any) => x.id === fixed.done.fixed)
  assert.equal(revised.status, 'candidate')
  assert.ok(!revised.changes.some((x: any) => x.property === 'padding-left'))
  assert.equal(readFileSync(log, 'utf8'), calls)
  await act('approve', { page: 0, run })
  await s.close()
  s = await studio(p.id, 0)
  assert.deepEqual((await state(s.url)).pages[0].runs.find((x: any) => x.id === run).fit, fit.pages[0].runs.at(-1).fit)
  const more = await act('describe', { pages: ['/b'], more: true })
  assert.equal(more.pages[0].approved, run)
  assert.deepEqual(more.answers, p.answers)
  assert.equal(more.want, p.want)
  assert.ok(more.pages[1].runs.length)
})

test('项目按 CSS 切换点查出单个宽度的溢出，截图按记录开放，修正时也复查这一宽度', async (t) => {
  const site = createServer((_, res) => {
    res.setHeader('content-type', 'text/html; charset=utf-8')
    res.end(`<!doctype html><title>小店</title><style>
      body{margin:0}button{box-sizing:content-box;padding:4px;border:0;color:white;background:#004c76}
      @media (width:767px){button{width:750px}}
      body{container:orders/inline-size}@container orders (min-width:767px){h1{font-weight:700}}
    </style><h1>订单</h1><button id="buy">购买</button>`)
  })
  await new Promise<void>((ok, fail) => site.once('error', fail).listen(0, '127.0.0.1', ok))
  t.after(() => site.close())
  const p = make('http://127.0.0.1:' + (site.address() as { port: number }).port)
  const s = await studio(p.id, 0)
  t.after(() => s.close())
  const act = async (name: string, data: object) => {
    const res = await post(s.url, name, data)
    assert.ok(res.ok, await res.clone().text())
    const d = await state(s.url)
    assert.equal(d.error, null)
    return d
  }
  const draft = (await act('draft', { page: 0 })).pages[0].runs[0]
  assert.deepEqual(draft.changes.map((x: any) => x.property), ['background-color', 'padding-left', 'color'])
  const run = draft.id
  const before = readFileSync(log, 'utf8')
  await withBrowser(async (browser) => {
    const tab = await browser.newPage()
    try {
      await tab.goto(s.url)
      const option = tab.getByLabel('加查窄屏和布局切换处')
      assert.equal(await option.isChecked(), false)
      await option.check()
      await tab.getByRole('button', { name: '检查其他尺寸' }).click()
      const rows = tab.locator('summary').filter({ hasText: /\d+×\d+/ })
      await rows.first().waitFor({ timeout: 60000 })
      assert.match(await rows.first().innerText(), /767×900\s+页面检查有问题/)
      assert.equal(await rows.first().locator('.fit-audit-summary').textContent(), '规范需人工核对')
      await rows.first().click()
      await tab.locator('details[open] .finding.fail').filter({hasText:/横向溢出 15px/}).waitFor()
    } finally { await tab.close() }
  })
  const result = await state(s.url)
  const checked = result.pages[0].runs.find((r: any) => r.id === run)
  assert.match(checked.fitNote, /2 个布局切换点.*容器.*766–767/)
  assert.deepEqual(checked.fit.filter((x: any) => x.findings.some((f: any) => f.level === 'fail')).map((x: any) => x.size), ['767x900'])
  const img = s.url + 'img?page=0&run=' + run + '&kind=after&size='
  assert.equal((await fetch(img + '767x900')).status, 200)
  assert.equal((await fetch(img + '765x900')).status, 400)
  const compare = async (id: string) => {
    const res = await fetch(s.url+'api/positions?page=0&run='+id+'&size=767x900&change=1')
    assert.equal(res.status,200)
    return (await res.json()).pairs[0]
  }
  const padding = await compare(run)
  assert.equal(padding.from,'4px')
  assert.equal(padding.value,'28px')
  assert.ok(padding.before.w < padding.after.w)
  assert.equal(padding.after.w,100)
  assert.equal((await post(s.url,'reading',{page:0,run,size:'765x900'})).status,400)
  const original = (await act('reading', { page: 0, run, size:'767x900' })).pages[0].runs.find((x: any) => x.id === run)
  const fixed = await act('fitFix', { page: 0, run })
  const revised = fixed.pages[0].runs.find((r: any) => r.id === fixed.done.fixed)
  assert.equal(revised.status, 'candidate')
  assert.deepEqual(revised.changes.map((x: any) => x.property), ['background-color', 'color'])
  assert.deepEqual(revised.fit.map((x: any) => x.size), checked.fit.map((x: any) => x.size))
  assert.ok(revised.reading.checkedAt > original.reading.checkedAt)
  assert.equal(revised.reading.width,767)
  assert.equal(revised.readingSize,'767x900')
  assert.equal(revised.recheck.covered,checked.fit.length + 2)
  assert.equal(revised.recheck.results.find((t:any) => t.label === '767×900').status,'本次未检出')
  const narrow = revised.fit.find((x: any) => x.size === '767x900')
  assert.equal(narrow.shot, true)
  assert.equal(narrow.findings.some((f: any) => f.rule === 'overflow-x'),false)
  assert.equal((await fetch(img.replace(run,revised.id) + '767x900')).status, 200)
  // 同一行号现已对应标题颜色。撤掉内边距后，修正稿不能继续用旧按钮的位置。
  const color = await compare(revised.id)
  assert.equal(color.value,'rgb(180, 66, 28)')
  assert.ok(color.after.y < padding.after.y)
  assert.deepEqual(await compare(run),padding)
  assert.equal(readFileSync(log, 'utf8'), before)
})

test('项目页在实际微调后模拟大字，原页面能容纳，改大字号后被裁切，不触发模型', async t => {
  const site = createServer((_, res) => {
    res.setHeader('content-type', 'text/html; charset=utf-8')
    res.end(`<!doctype html><html lang="zh"><title>小店</title><style>
      button{font:16px/1.5 system-ui;white-space:nowrap;overflow:hidden;width:134px;padding:0;border:0}
    </style><main><h1>订单</h1><button id="buy">确认收货</button></main></html>`)
  })
  await new Promise<void>((ok, fail) => site.once('error', fail).listen(0, '127.0.0.1', ok))
  t.after(() => site.close())
  const p = make('http://127.0.0.1:' + (site.address() as { port:number }).port)
  const r = newRun(p.pages[0]!.case, 'tune')
  r.status = 'candidate'
  r.changes = [{ref:'e0', property:'font-size', value:'18px', from:'16px', selectors:['#buy'], reason:'测试', label:'确认收货', region:'main'}]
  for (const name of ['before.png','after.png']) writeFileSync(join(runDir(r.case,r.id),name),PNG.sync.write(new PNG({width:10,height:10})))
  saveRun(r)
  const s = await studio(p.id,0)
  t.after(() => s.close())
  const calls = () => existsSync(log) ? readFileSync(log, 'utf8') : ''
  const before = calls()
  await withBrowser(async browser => {
    const tab = await browser.newPage()
    try {
      await tab.goto(s.url)
      const section = tab.locator('.reading')
      const size = tab.getByLabel('阅读检查尺寸')
      assert.equal(await size.inputValue(),'820x1180')
      assert.equal(await size.locator('option[value="320x740"]').count(),1)
      await size.selectOption('390x844')
      await section.getByRole('button', {name:'检查大字和间距'}).click()
      await section.getByText(/确认收货.*裁切/).first().waitFor({ timeout: 30000 })
      await section.getByText(/390×844/).waitFor()
      assert.equal(await size.inputValue(),'390x844')
      const large = section.getByRole('button',{name:/^字号 200%/})
      assert.equal(await large.getAttribute('aria-pressed'), 'true')
      await section.getByRole('button',{name:'原字号'}).click()
      assert.match(await section.locator('img').getAttribute('src') ?? '', /mode=normal/)
      await size.selectOption('820x1180')
      await section.getByRole('button',{name:'重新检查大字和间距'}).click()
      const history=section.getByRole('group',{name:'已保存的阅读检查'})
      await history.getByRole('button',{name:/390×844/}).waitFor({timeout:30000})
      await history.getByRole('button',{name:/820×1180/}).press('ArrowDown')
      assert.equal(await size.inputValue(),'390x844')
      const pic=section.locator('img')
      await pic.evaluate((i:HTMLImageElement)=>i.decode())
      assert.match(await pic.getAttribute('src') ?? '',/record=390x844-light-p1/)
      assert.equal(await pic.evaluate((i:HTMLImageElement)=>i.naturalWidth),390*p.viewport.scale)
      assert.equal((await state(s.url)).pages[0].runs[0].reading.width,820)
    } finally { await tab.close() }
  })
  const d = await state(s.url)
  assert.deepEqual(d.pages[0].runs[0].reading.tests[1].findings, [])
  assert.equal(calls(), before)
  const shot = s.url + 'img?kind=reading&run=' + r.id + '&page=0&mode='
  assert.equal((await fetch(shot + 'large')).status, 200)
  assert.equal((await fetch(shot + '../after')).status, 400)
  assert.equal((await fetch(shot + 'large&size=390x844')).status, 400)
})

test('项目原字号试色、历史定位与修改清单共享同一处深色提醒', async t=>{
  const html=readFileSync('test/fixtures/ticket-contrast.html','utf8')
  const site=createServer((_,res)=>{res.setHeader('content-type','text/html; charset=utf-8');res.end(html)})
  await new Promise<void>((ok,fail)=>site.once('error',fail).listen(0,'127.0.0.1',ok))
  t.after(()=>site.close())
  const p=make('http://127.0.0.1:'+(site.address() as {port:number}).port)
  const r=newRun(p.pages[0]!.case,'tune'), dir=runDir(r.case,r.id)
  r.status='candidate'
  r.changes=[{ref:'e0',property:'font-size',value:'26px',from:'28px',selectors:['h1'],reason:'测试',label:'周末导览',region:'main'}]
  const png=PNG.sync.write(new PNG({width:100,height:100}))
  for(const name of ['before.png','after.png']) writeFileSync(join(dir,name),png)
  saveRun(r)
  const {reading}=await import('../src/pipeline.ts')
  for(const dark of [true,false]) await reading(r.case,r.id,{size:{width:390,height:844},dark})
  const s=await studio(p.id,0)
  t.after(()=>s.close())
  await withBrowser(async browser=>{
    const tab=await browser.newPage({viewport:{width:320,height:740},colorScheme:'dark'})
    tab.setDefaultTimeout(10000)
    try {
      await tab.goto(s.url)
      const panel=tab.locator('.reading')
      const dark=panel.getByRole('button',{name:/390×844 深色.*原字号对比度需确认/})
      assert.equal(await panel.locator('.read-palette').count(),0)
      await dark.click()
      const palette=panel.locator('.read-palette')
      await palette.waitFor()
      assert.deepEqual(await palette.locator('code').allTextContents(),['#657c76','#7f928d'])
      assert.equal(await panel.getByRole('button',{name:/^原字号/}).getAttribute('aria-pressed'),'true')
      assert.equal(await tab.evaluate(()=>document.documentElement.scrollWidth),320)
      const {auditPage}=await import('../src/audit.ts')
      assert.deepEqual((await auditPage(tab)).filter(i=>i.id==='color-contrast'),[])
      const trialButton=panel.getByRole('button',{name:'自定义试色'})
      await trialButton.press('Enter')
      const trial=tab.getByRole('dialog',{name:'文字试色'})
      assert.equal(await trial.getByRole('status').innerText(),'1 / 1 组达到门槛')
      await trial.getByRole('button',{name:'原色'}).click()
      assert.equal(await trial.getByRole('status').innerText(),'0 / 1 组达到门槛')
      await tab.keyboard.press('Escape')
      assert.ok(await trialButton.evaluate(e=>e===document.activeElement))
      const marker=panel.getByRole('checkbox',{name:/加入修改清单.*原字号对比度/})
      await marker.check()
      assert.ok(await tab.locator('.revise-list').getByRole('checkbox',{name:/3.31:1/}).isChecked())
      await panel.locator('.locate').press('Enter')
      const dialog=tab.locator('#issueDialog')
      await dialog.locator('i').waitFor()
      const shot=dialog.locator('img')
      await shot.evaluate((img:HTMLImageElement)=>img.decode())
      assert.match(await shot.getAttribute('src') ?? '',/mode=normal/)
      assert.match(await shot.getAttribute('src') ?? '',/record=390x844-dark-p1/)
      await tab.keyboard.press('Escape')
      await dark.press('ArrowUp')
      assert.equal(await palette.count(),0)
      await dark.press('Enter')
      assert.ok(await marker.isChecked())
    } finally {await tab.close()}
  })
})

test('项目同尺寸双配色检查能发现深色独有的截断，滑动对照只配对同屏同模式', {timeout:90000}, async t => {
  const visits:string[]=[]
  let offline=false
  const html=readFileSync('test/fixtures/pickup-reading.html','utf8').replace('</style>',`
    input,select,input[type=submit]{width:100%}
    @media(prefers-color-scheme:dark){
      body{background:#162522;color:#fcf6e7}
      header{color:#e4b590}
      select,input{color:inherit;background:#243832}
      ::placeholder{color:#d2ccbd}
      select{width:210px}
      input[type=submit]{color:#163931;background:#a0dec2}
    }
    </style><script>fetch('/probe/'+innerWidth+'/'+(matchMedia('(prefers-color-scheme:dark)').matches?'dark':'light'))</script>`)
  const site=createServer((req,res)=>{
    if(req.url?.startsWith('/probe/')){
      visits.push(req.url)
      if(req.url==='/probe/320/light') offline=true
      res.end('ok')
    } else if(offline){res.writeHead(503);res.end('Service unavailable')}
    else {res.setHeader('content-type','text/html; charset=utf-8');res.end(html)}
  })
  await new Promise<void>((ok,fail)=>site.once('error',fail).listen(0,'127.0.0.1',ok))
  t.after(()=>site.close())
  const p=make('http://127.0.0.1:'+(site.address() as {port:number}).port)
  const r=newRun(p.pages[0]!.case,'tune'), dir=runDir(r.case,r.id)
  r.status='candidate'
  r.changes=[{ref:'e0',property:'font-size',value:'26px',from:'28px',selectors:['h1'],reason:'测试',label:'到店取书',region:'main'}]
  const png=PNG.sync.write(new PNG({width:100,height:100}))
  for(const name of ['before.png','after.png']) writeFileSync(join(dir,name),png)
  saveRun(r)
  const s=await studio(p.id,0)
  t.after(()=>s.close())
  const calls=()=>existsSync(log)?readFileSync(log,'utf8'):''
  const before=calls(), params={page:0,run:r.id}
  for(const bad of [{size:'390x844',scheme:['dark']},{scheme:'both'},{size:'390x844-p2',scheme:'both'}])
    assert.equal((await post(s.url,'reading',{...params,...bad})).status,400)
  await withBrowser(async browser=>{
    const tab=await browser.newPage({viewport:{width:390,height:844},colorScheme:'dark'})
    try {
      await tab.goto(s.url)
      const size=tab.getByLabel('阅读检查尺寸'), section=tab.locator('.reading')
      const light=tab.getByRole('radio',{name:'浅色'}),dark=tab.getByRole('radio',{name:'深色'})
      assert.ok(await light.isChecked())
      await size.selectOption('390x844')
      await light.press('ArrowRight')
      await dark.press('ArrowRight')
      assert.ok(await tab.getByRole('radio',{name:'两种都查'}).isChecked())
      assert.equal(visits.length,0)
      await section.getByRole('button',{name:'检查大字和间距'}).press('Enter')
      const history=section.getByRole('group',{name:'已保存的阅读检查'})
      const compare=section.getByRole('button',{name:'滑动对照浅色和深色'})
      await compare.waitFor({timeout:35000})
      assert.equal(await size.locator('option[value="390x844"]').count(),1)
      assert.deepEqual(visits.filter(x=>x.includes('/390/')),['/probe/390/light','/probe/390/dark'])
      assert.match(await history.getByRole('button',{name:/390×844 深色/}).innerText(),/需确认/)
      assert.doesNotMatch(await history.getByRole('button',{name:/390×844 浅色/}).innerText(),/需确认/)
      await section.getByText(/下拉框收起/).first().waitFor()
      const dialog=tab.getByRole('dialog',{name:/390×844/})
      for(const [mode,name] of [['large','字号 200%'],['normal','原字号'],['spacing','加大间距']]){
        await section.getByRole('button',{name:new RegExp('^'+name)}).click()
        assert.equal(await section.getByText(/保存时两张截图相同/).count(),0)
        await compare.press('Enter')
        const slider=dialog.getByRole('slider',{name:/浅色画面占比/})
        await slider.waitFor()
        assert.match(await dialog.locator('b').innerText(),new RegExp(name))
        for(const alt of ['浅色','深色']){
          const pic=dialog.getByRole('img',{name:alt})
          await pic.evaluate((img:HTMLImageElement)=>img.decode())
          const url=new URL((await pic.getAttribute('src'))!,tab.url())
          assert.equal(url.searchParams.get('mode'),mode)
          assert.equal(url.searchParams.get('record'),alt==='浅色'?'390x844-light-p1':null)
        }
        await slider.press('End')
        assert.equal(await slider.inputValue(),'100')
        assert.equal(await dialog.locator('.compare i').isVisible(),false)
        await slider.press('Home')
        assert.equal(await slider.inputValue(),'0')
        await slider.press('Escape')
        await dialog.waitFor({state:'hidden'})
        await history.getByRole('button',{name:/浅色/}).click()
        assert.ok(await light.isChecked())
      }
      await history.getByRole('button',{name:/浅色/}).press('ArrowUp')
      assert.ok(await dark.isChecked())
      assert.equal(await tab.evaluate(()=>document.documentElement.scrollWidth),390)
    }finally{await tab.close()}
  })
  // 第二组失败，第一组保留。重试不能再访问浅色页面。
  visits.length=0
  assert.ok((await post(s.url,'reading',{...params,size:'320x740',scheme:'both'})).ok)
  const failed=await state(s.url)
  assert.match(failed.error,/浅色已保存.*重试时只查深色/)
  assert.equal(failed.retryUsesAI,false)
  const saved=failed.pages[0].runs[0].reading
  assert.equal(saved.dark,false)
  offline=false
  assert.ok((await post(s.url,'retry',{})).ok)
  const done=await state(s.url)
  assert.equal(done.error,null)
  assert.deepEqual(visits,['/probe/320/light','/probe/320/dark'])
  const current=done.pages[0].runs[0]
  assert.deepEqual(current.history[0].report,saved)
  assert.equal(current.reading.dark,true)
  assert.equal(current.history.length,3)
  assert.equal(calls(),before)
})

test('勾选窄屏和大字问题后按原设置复查新稿，停止和重试不重做方案', {timeout: 100000}, async t => {
  let offline = false
  const site = createServer((_, res) => {
    if (offline) { res.writeHead(503); res.end('Service unavailable'); return }
    res.setHeader('content-type', 'text/html; charset=utf-8')
    res.end(`<!doctype html><html lang="zh"><title>小店</title><style>
      body{margin:0}button{font:16px/1.5 system-ui;white-space:nowrap;overflow:hidden;width:134px;box-sizing:content-box;padding:0;border:0}
      @media(width:767px){button{width:750px}}
    </style><main><h1>订单</h1><button id="buy">确认收货</button></main></html>`)
  })
  await new Promise<void>((ok, fail) => site.once('error', fail).listen(0, '127.0.0.1', ok))
  t.after(() => site.close())
  const p = make('http://127.0.0.1:' + (site.address() as { port:number }).port)
  const r = newRun(p.pages[0].case, 'tune')
  r.status = 'candidate'
  r.changes = ['font-size','padding-left'].map((property,i) => ({ref:'e1', property, value:['18px','28px'][i], from:['16px','0px'][i], selectors:['#buy'], reason:'测试', label:'确认收货', region:'main'}))
  for (const name of ['before.png','after.png']) writeFileSync(join(runDir(r.case,r.id),name),PNG.sync.write(new PNG({width:10,height:10})))
  const { fit, reading } = await import('../src/pipeline.ts')
  saveRun(r)
  r.fit = (await fit(r.case, r.id, [{width:767,height:900},{width:768,height:900}])).map(({size,findings}) => ({size,findings,shot:true}))
  saveRun(r)
  const narrow = await reading(r.case,r.id,{size:{width:320,height:740},dark:false})
  const prior = await reading(r.case, r.id, {size:{width:390,height:844},dark:true})
  let s = await studio(p.id,0)
  t.after(() => s.close())
  const read = () => existsSync(log) ? readFileSync(log,'utf8') : ''
  const calls = read()
  assert.equal((await post(s.url, 'draft', {page:0, from:r.id, issues:['stale']})).status, 400)
  assert.equal(read(), calls)
  await withBrowser(async browser => {
    const tab = await browser.newPage({viewport:{width:390,height:844},colorScheme:'dark'})
    try {
      await tab.goto(s.url)
      const list = tab.locator('.revise-list')
      await list.waitFor({state:'attached'})
      if (!await list.isVisible()) await tab.getByText('选择要修改的检查问题',{exact:false}).click()
      await list.getByRole('checkbox',{name:/767×900.*横向溢出/}).check()
      await list.getByRole('checkbox',{name:/390×844 深色.*字号 200%.*裁切/}).check()
      const panel=tab.locator('.reading')
      assert.ok(await panel.getByRole('checkbox',{name:/加入修改清单.*390×844 深色.*裁切/}).isChecked())
      await panel.getByRole('button',{name:/320×740 浅色/}).click()
      const issue=panel.getByRole('checkbox',{name:/加入修改清单.*320×740 浅色.*字号 200%.*裁切/})
      await issue.check()
      const entry=list.getByRole('checkbox',{name:/320×740 浅色.*字号 200%.*裁切/})
      assert.ok(await entry.isChecked())
      await entry.uncheck()
      assert.equal(await issue.isChecked(),false)
      await issue.press('Space')
      await panel.getByRole('button',{name:/390×844 深色/}).press('ArrowDown')
      assert.ok(await issue.isChecked())
      assert.equal(await list.locator('input:checked').count(),3)
      await tab.getByText('选择要修改的检查问题',{exact:false}).click()
      await panel.getByRole('button',{name:'查看清单'}).press('Enter')
      assert.ok(await entry.evaluate(el=>el===document.activeElement))
      assert.ok(await list.isVisible())
      assert.equal(read(),calls)
      assert.equal(await tab.getByRole('button',{name:'重新出一批'}).isVisible(),false)
      assert.ok(await tab.getByRole('checkbox',{name:/修改后复查/}).isChecked())
      assert.equal(await tab.evaluate(() => document.documentElement.scrollWidth),390)
      await tab.getByRole('button',{name:/在方案 A 上修改/}).click()
      await tab.locator('.rechecked').getByText(/6\/6/).waitFor({timeout:55000})
      assert.equal(await tab.locator('.rechecked li').count(),3)
      assert.equal(await tab.locator('.rechecked .clear').count(),3,await tab.locator('.rechecked').innerText())
    } finally { await tab.close() }
  })
  const next = await state(s.url)
  assert.equal(next.error,null)
  const saved = next.pages[0].runs.find((x:any) => x.id === next.done.fixed)
  assert.deepEqual(saved.fit.map((x:any) => x.size),['767x900','768x900'])
  assert.deepEqual([saved.reading.width,saved.reading.height,saved.reading.dark],[390,844,true])
  assert.ok(saved.reading.checkedAt > prior.checkedAt)
  assert.deepEqual(saved.history.map((h:any)=>h.key),['320x740-light-p1'])
  assert.ok(saved.history[0].report.checkedAt>prior.checkedAt)
  assert.equal(next.pages[0].runs.find((x:any) => x.id===r.id).history[0].report.checkedAt,narrow.checkedAt)
  const {saveReport}=await import('../src/report.ts')
  const {loadCase,loadRun}=await import('../src/store.ts')
  const exported=(readings:boolean)=>readFileSync(saveReport(loadCase(r.case),loadRun(r.case,saved.id),false,{project:true,readings}),'utf8')
  const latest=exported(false)
  assert.match(latest,/已复查 4\/4[\s\S]*另有 1 组阅读设置/)
  assert.doesNotMatch(latest,/320×740/)
  assert.match(exported(true),/已复查 6\/6[\s\S]*320×740 浅色 · 字号 200%[\s\S]*本次未检出/)
  assert.equal(next.pages[0].runs.find((x:any) => x.id === r.id).reading.checkedAt,prior.checkedAt)
  const after = read()
  const sent = after.slice(calls.length)
  assert.match(sent,/767×900，e2 横向溢出 11px.*768×900 未检出同类问题/)
  assert.match(sent,/390×844 深色 · 字号 200%，e2 文字裁切/)
  assert.match(sent,/320×740 浅色 · 字号 200%，e2 文字裁切/)
  assert.equal(sent.split('请优先处理这些实测问题').length-1,2)
  const retry = {page:0,run:saved.id}
  assert.ok((await post(s.url,'recheck',retry)).ok)
  assert.ok((await post(s.url,'stop',{})).ok)
  const stopped = (await state(s.url)).pages[0].runs.find((x:any) => x.id === saved.id)
  assert.match(stopped.recheck.error,/停止/)
  assert.equal(stopped.reading.checkedAt,saved.reading.checkedAt)
  offline = true
  assert.ok((await post(s.url,'recheck',retry)).ok)
  const unavailable = (await state(s.url)).pages[0].runs.find((x:any) => x.id === saved.id)
  assert.match(unavailable.recheck.error,/503.*服务器/)
  assert.doesNotMatch(unavailable.recheck.error,/登录/)
  assert.equal(unavailable.recheck.results[0].status,'复查未完成')
  assert.equal(unavailable.reading.checkedAt,saved.reading.checkedAt)
  await s.close()
  offline = false
  s = await studio(p.id,0)
  assert.ok((await post(s.url,'recheck',retry)).ok)
  const final = (await state(s.url)).pages[0].runs
  assert.equal(final.length,2)
  const second = final.find((x:any) => x.id === saved.id)
  assert.equal(second.recheck.error,undefined)
  assert.ok(second.reading.checkedAt > saved.reading.checkedAt)
  assert.ok(second.history[0].report.checkedAt > saved.history[0].report.checkedAt)
  assert.equal(second.recheck.covered,6)
  assert.equal(read(),after)
})

test('按原设置复查时只标记失败的组，不拿已有结果充当本次成功，继续检查后面的组', {timeout:30000}, async t => {
  const site=createServer((_,res)=>{
    res.setHeader('content-type','text/html; charset=utf-8')
    res.end('<!doctype html><title>小店</title><main><h1>订单</h1></main>')
  })
  await new Promise<void>((ok,fail)=>site.once('error',fail).listen(0,'127.0.0.1',ok))
  t.after(()=>site.close())
  const p=make('http://127.0.0.1:'+(site.address() as {port:number}).port)
  const run=newRun(p.pages[0]!.case,'tune')
  run.status='candidate'
  run.changes=[{ref:'e0',property:'color',value:'#2648ab',from:'#000',selectors:['h1'],reason:'测试',label:'订单',region:'main'}]
  const {readingDir,saveReading}=await import('../src/reading.ts')
  const {revisionChoices,recheckPlan}=await import('../src/recheck.ts')
  const makeReport=(width:number)=>({width,height:740,dark:false,screen:1,checkedAt:10,
    tests:[{mode:'large' as const,findings:[{rule:'text-clipped',level:'warn' as const,message:'文字被裁切 2px'}]},
      {mode:'spacing' as const,findings:[]}]})
  const latest=makeReport(390), old=makeReport(9000)
  const keys=[...revisionChoices(run,latest,[old]).keys()]
  run.recheck=recheckPlan(run,latest,keys,[old])
  saveRun(run)
  saveReading(readingDir(run.case,run.id),old,new Map(['normal','large','spacing'].map(k=>[k,Buffer.from('test')])))
  const s=await studio(p.id,0)
  t.after(()=>s.close())
  const captured=()=>existsSync(log)?readFileSync(log,'utf8'):''
  const before=captured()
  assert.ok((await post(s.url,'recheck',{page:0,run:run.id})).ok)
  const fresh=(await state(s.url)).pages[0].runs.find((r:any)=>r.id===run.id)
  assert.equal(fresh.reading.width,390)
  assert.equal(fresh.history[0].report.checkedAt,10)
  assert.equal(fresh.recheck.covered,2)
  assert.equal(fresh.recheck.total,4)
  assert.match(fresh.recheck.error,/9000×740 浅色.*尺寸无效/)
  assert.deepEqual(fresh.recheck.results.map((r:any)=>r.status),['本次未检出','复查未完成'])
  assert.equal(captured(),before)
})

test('第二组阅读检查中途停止，重开项目只补查这一组，保留前面两种宽度和第一组的截图时间', {timeout:70000}, async t=>{
  const visits:number[]=[]
  let interrupt=true
  const site=createServer((req,res)=>{
    if(req.url?.startsWith('/probe/')){
      const width=Number(req.url.slice(7))
      visits.push(width)
      if(interrupt && width===390){
        interrupt=false
        void post(s.url,'stop',{}).then(()=>res.end('stopped'))
      }else res.end('ok')
      return
    }
    res.setHeader('content-type','text/html; charset=utf-8')
    res.end('<!doctype html><html lang="zh"><title>小店</title><script>fetch("/probe/"+innerWidth)</script><main><h1 id="orders">订单</h1><p>三笔待发货</p></main></html>')
  })
  await new Promise<void>((ok,fail)=>site.once('error',fail).listen(0,'127.0.0.1',ok))
  t.after(()=>site.close())
  const p=make('http://127.0.0.1:'+(site.address() as {port:number}).port)
  const run=newRun(p.pages[0]!.case,'tune'), dir=runDir(run.case,run.id)
  run.status='candidate'
  run.changes=[{ref:'e0',property:'color',value:'#2648ab',from:'#000',selectors:['#orders'],reason:'测试',label:'订单',region:'main'}]
  const png=PNG.sync.write(new PNG({width:100,height:100}))
  for (const name of ['before.png','after.png']) writeFileSync(join(dir,name),png)
  const {revisionChoices,recheckPlan}=await import('../src/recheck.ts')
  const makeReport=(width:number,height:number,dark:boolean)=>({width,height,dark,screen:1,checkedAt:10,
    tests:[{mode:'large' as const,findings:[{rule:'text-clipped',level:'warn' as const,message:'文字被裁切 2px'}]},
      {mode:'spacing' as const,findings:[]}]})
  const first=makeReport(320,740,false),second=makeReport(390,844,true)
  run.recheck=recheckPlan(run,second,[...revisionChoices(run,second,[first]).keys()],[first])
  run.recheck.sizes=['767x900','768x900']
  saveRun(run)
  let s=await studio(p.id,0)
  t.after(()=>s.close())
  const calls=()=>existsSync(log)?readFileSync(log,'utf8'):''
  const before=calls(), params={page:0,run:run.id}
  assert.ok((await post(s.url,'recheck',params)).ok)
  const stopped=(await state(s.url)).pages[0].runs.find((r:any)=>r.id===run.id)
  assert.match(stopped.recheck.error,/停止/)
  assert.deepEqual(stopped.recheck.remaining,{sizes:[],readings:[{width:390,height:844,dark:true,screen:1}]})
  assert.equal(stopped.recheck.covered,4)
  assert.equal(stopped.recheck.partial,true)
  assert.deepEqual(stopped.recheck.results.map((x:any)=>x.status),['复查未完成','本次未检出'])
  const saved=()=>run.recheck!.sizes.flatMap(k=>['after.png','result.json'].map(name=>readFileSync(join(dir,'fit',k,name))))
  const copy=saved(), previous=readFileSync(join(dir,'reading','large.png'))
  await s.close()
  visits.length=0
  s=await studio(p.id,0)
  await withBrowser(async b=>{
    const tab=await b.newPage({viewport:{width:320,height:740},colorScheme:'dark'})
    try{
      await tab.goto(s.url)
      const review=tab.locator('.rechecked')
      await review.getByText(/4\/6/).waitFor({timeout:6000})
      assert.match(await review.innerText(),/大字和间距 · 390×844 深色/)
      assert.equal(await tab.evaluate(()=>document.body.scrollWidth),320)
      await review.getByRole('button',{name:'只补查未完成项'}).press('Enter')
      await review.getByText(/6\/6/).waitFor({timeout:30000})
      assert.equal(await review.locator('.clear').count(),2)
      assert.equal(await review.getByRole('button',{name:'只补查未完成项'}).count(),0)
      assert.ok(await review.getByRole('button',{name:'重新复查，不用 AI'}).isVisible())
    }finally{await tab.close()}
  })
  assert.deepEqual(visits.filter(w=>[767,768,320,390].includes(w)),[390])
  const current=(await state(s.url)).pages[0].runs.find((r:any)=>r.id===run.id)
  assert.equal(current.history[0].report.checkedAt,stopped.reading.checkedAt)
  assert.deepEqual(saved(),copy)
  const {loadCase,loadRun}=await import('../src/store.ts')
  const {saveReport}=await import('../src/report.ts')
  const report=saveReport(loadCase(run.case),loadRun(run.case,run.id),false,{project:true,readings:true})
  assert.match(readFileSync(report,'utf8'),/已复查 6\/6[\s\S]*沿用了部分已完成的记录/)
  assert.deepEqual(readFileSync(join(dir,'reading/history/320x740-light-p1/large.png')),previous)
  assert.equal((await post(s.url,'recheck',{...params,remaining:true})).status,400)
  assert.equal(calls(),before)
})

test('只补查布局不完整的宽度，沿用其余尺寸及原顺序', {timeout:50000}, async t=>{
  let broken=true
  const site=createServer((_,res)=>{
    res.setHeader('content-type','text/html; charset=utf-8')
    res.end(`<!doctype html><html lang="zh"><title>小店</title>
      <style>@media(width:768px){main{margin-left:${broken?1100:0}px;width:500px}}</style>
      <main><h1 id="title">订单</h1><p>早上好</p><p>待付款</p><p>待发货</p><p>已发货</p><p>签收</p></main></html>`)
  })
  await new Promise<void>((ok,fail)=>site.once('error',fail).listen(0,'127.0.0.1',ok))
  t.after(()=>site.close())
  const p=make('http://127.0.0.1:'+(site.address() as {port:number}).port)
  const run=newRun(p.pages[0]!.case,'tune'),dir=runDir(run.case,run.id)
  run.status='candidate'
  run.changes=[{ref:'e0',property:'color',value:'#2648ab',from:'#000',selectors:['#title'],reason:'测试',label:'订单',region:'main'}]
  run.recheck={sizes:['767x900','768x900','390x844'],targets:[]}
  saveRun(run)
  const s=await studio(p.id,0)
  t.after(()=>s.close())
  const check=async(remaining:boolean)=>{
    assert.ok((await post(s.url,'recheck',{page:0,run:run.id,remaining})).ok)
    return (await state(s.url)).pages[0].runs.find((r:any)=>r.id===run.id)
  }
  const saved=()=>run.recheck!.sizes.map(size=>readFileSync(join(dir,'fit',size,'result.json'),'utf8'))
  const first=await check(false),old=saved()
  assert.equal(first.recheck.covered,2)
  assert.deepEqual(first.recheck.remaining,{sizes:['768x900'],readings:[]})
  broken=false
  const next=await check(true),revised=saved()
  assert.equal(next.recheck.covered,3)
  assert.equal(next.recheck.remaining,undefined)
  assert.deepEqual(next.fit.map((f:any)=>f.size),run.recheck.sizes)
  assert.deepEqual(revised.map((data,i)=>data!==old[i]),[false,true,false])
})

test('试色只指定当前一处，提交后按原条件核对实测文字色并写入报告', {timeout:90000}, async t=>{
  const html=readFileSync('test/fixtures/receipt-contrast.html','utf8')
  const site=createServer((_,res)=>{res.setHeader('content-type','text/html; charset=utf-8');res.end(html)})
  await new Promise<void>((ok,fail)=>site.once('error',fail).listen(0,'127.0.0.1',ok))
  t.after(()=>site.close())
  const p=make('http://127.0.0.1:'+(site.address() as {port:number}).port)
  const r=newRun(p.pages[0]!.case,'tune')
  r.status='candidate'
  r.changes=[{ref:'e0',property:'font-size',value:'28px',from:'30px',selectors:['h1'],reason:'测试',label:'周末导览',region:'main'}]
  for (const name of ['before.png','after.png']) writeFileSync(join(runDir(r.case,r.id),name),PNG.sync.write(new PNG({width:100,height:100})))
  saveRun(r)
  const {reading}=await import('../src/pipeline.ts')
  await reading(r.case,r.id,{size:{width:390,height:844}})
  await reading(r.case,r.id)
  const s=await studio(p.id,0)
  t.after(()=>s.close())
  const read=()=>existsSync(log)?readFileSync(log,'utf8'):''
  const before=read()
  const original=(await state(s.url)).pages[0].runs[0]
  const key=original.history[0].report.contrast.findings[0].issueKey
  for (const color of ['#888888','#111111;display:none','#123',null]) {
    assert.equal((await post(s.url,'draft',{page:0,from:r.id,issues:[{key,color}]})).status,400)
  }
  await withBrowser(async browser=>{
    const tab=await browser.newPage({viewport:{width:320,height:740},colorScheme:'dark'})
    tab.setDefaultTimeout(8000)
    try {
      await tab.goto(s.url)
      const panel=tab.locator('.reading')
      await panel.getByRole('button',{name:/390×844 浅色/}).click()
      const open=panel.getByRole('button',{name:'在 2 组背景上试色'})
      await open.press('Enter')
      const trial=tab.getByRole('dialog',{name:'文字试色'})
      const input=trial.getByRole('textbox',{name:'文字色 HEX'})
      const save=trial.locator('.ink-save')
      await input.fill('bad input')
      assert.ok(await save.isDisabled())
      await input.fill('#888')
      assert.ok(await save.isDisabled())
      await input.fill('456')
      assert.equal(await trial.getByRole('status').innerText(),'1 / 2 组达到门槛')
      assert.ok(await save.isEnabled())
      assert.equal(await trial.evaluate(e=>e.scrollWidth<=e.clientWidth),true)
      await save.press('Enter')
      assert.ok(await open.evaluate(e=>e===document.activeElement))
      const marker=panel.getByRole('checkbox',{name:/加入修改清单/})
      assert.ok(await marker.isChecked())
      assert.equal(await panel.locator('.ink-choice').innerText(),'指定文字色 #445566')
      await open.click()
      assert.equal(await input.inputValue(),'#445566')
      await input.fill('#37495B')
      await save.click()
      const list=tab.locator('.revise-list')
      await panel.getByRole('button',{name:'查看清单'}).click()
      assert.equal(await list.locator('input:checked').count(),1)
      assert.ok(await list.getByRole('checkbox',{name:/390×844.*指定文字色 #37495b/}).isChecked())
      await marker.uncheck()
      assert.equal(await list.locator('.ink-choice:not(:empty)').count(),0)
      await open.click()
      assert.equal(await input.inputValue(),'#767676')
      await input.fill('#37495b')
      await save.click()
      await panel.getByRole('button',{name:/820×1180 浅色/}).click()
      assert.equal(await panel.locator('input:checked').count(),0)
      assert.equal(await list.locator('input:checked').count(),1)
      assert.equal(read(),before)
      await tab.getByRole('button',{name:/在方案 A 上修改/}).click()
      const result=tab.locator('.rechecked')
      await result.getByText(/5\/5/).waitFor({timeout:55000})
      assert.match(await result.innerText(),/指定 #37495b，实测 #37495b，与指定色一致/)
      assert.match(await result.innerText(),/另有 1 组原字号对比度需确认/)
      assert.equal(await tab.evaluate(()=>document.documentElement.scrollWidth),320)
    } finally {await tab.close()}
  })
  const sent=read().slice(before.length)
  assert.match(sent,/390×844 浅色.*e\d+ 文字对比度不足.*指定文字色 #37495b.*仅修改这个位置/)
  assert.doesNotMatch(sent,/指定文字色 #445566/)
  const next=await state(s.url)
  const saved=next.pages[0].runs.find((x:any)=>x.id===next.done.fixed)
  assert.equal(saved.reading.contrast.observed,undefined)
  assert.equal(saved.history[0].report.contrast.observed.length,1)
  const {saveReport}=await import('../src/report.ts')
  const {loadCase,loadRun}=await import('../src/store.ts')
  const exported=(readings:boolean)=>readFileSync(saveReport(loadCase(r.case),loadRun(r.case,saved.id),false,{project:true,readings}),'utf8')
  assert.doesNotMatch(exported(false),/指定文字色|与指定色一致/)
  assert.match(exported(true),/指定 #37495b，实测 #37495b，与指定色一致/)
})

test('同一结构位置换了内容不能沿用指定色结论，文字标记按案例隔离且不会写入公开 JSON',async()=>{
  const a=newRun('ink-first','tune'), b=newRun('ink-second','tune')
  const {readingContrast}=await import('../src/reading-contrast.ts')
  const {measure}=await import('../src/measure.ts')
  const {publicReadingField}=await import('../src/reading.ts')
  await withBrowser(async browser=>{
    const tab=await browser.newPage()
    try {
      const capture=async(id:string,content:string,fg='#555555')=>{
        await tab.setContent(`<!doctype html><html lang="zh"><title>订单</title>
          <p id="private" style="color:${fg};background:white">${content}</p></html>`)
        const result=await readingContrast(tab,await measure(tab,true),['body > p'],id)
        assert.doesNotMatch(JSON.stringify(result),/private|笔待发货/)
        assert.doesNotMatch(JSON.stringify(result,publicReadingField),/inkTextKey/)
        return result
      }
      const original=await capture(a.case,'三笔待发货','#999999')
      const key=original.findings[0].colorSample?.inkTextKey
      assert.ok(key)
      assert.equal((await capture(a.case,'  三笔待发货 ')).observed?.[0].inkTextKey,key)
      assert.notEqual((await capture(a.case,'四笔待发货')).observed?.[0].inkTextKey,key)
      assert.notEqual((await capture(b.case,'三笔待发货')).observed?.[0].inkTextKey,key)
    } finally {await tab.close()}
  })
})

test('多页选择可以筛选和更换主页面，手动路径与已选页面一起按顺序提交',async t=>{
  const p=P.createProject('https://orders.example',{id:'pick-pages',agent:'claude',viewport})
  p.found=[
    {path:'/',name:'首页'},{path:'/orders',name:'我的订单'},
    {path:'/cart',name:'提交订单'},{path:'/pay',name:'确认支付'}
  ]
  P.saveProject(p)
  const s=await studio(p.id,0)
  t.after(()=>s.close())
  await withBrowser(async browser=>{
    const tab=await browser.newPage({viewport:{width:320,height:810},colorScheme:'dark'})
    tab.setDefaultTimeout(12000)
    try {
      await tab.goto(s.url)
      const query=tab.getByRole('searchbox',{name:'搜索页面'})
      const card=(name:string)=>tab.locator('.shot').filter({hasText:name})
      const primary=tab.getByRole('combobox',{name:'主页面'})
      const picked=tab.getByRole('button',{name:'只看已选'})
      const notes=tab.getByLabel('哪里不满意')
      await notes.fill('让订单金额更突出')
      await query.fill('订单')
      assert.equal(await tab.locator('.shot:visible').count(),2)
      await card('我的订单').press('Space')
      assert.ok(await card('我的订单').evaluate(e=>document.activeElement===e))
      await card('提交订单').click()
      assert.equal(await primary.inputValue(),'/orders')
      await query.fill('/PAY')
      await card('确认支付').click()
      const order=await primary.locator('option').allTextContents()
      await primary.focus()
      for (const path of ['/cart','/pay','/cart']) {
        await primary.selectOption(path)
        assert.equal(await primary.inputValue(),path)
        assert.ok(await primary.evaluate(e=>e===document.activeElement))
        assert.deepEqual(await primary.locator('option').allTextContents(),order)
      }
      await query.fill('')
      await picked.click()
      assert.ok(await card('首页').isHidden())
      assert.equal(await card('提交订单').locator('i').innerText(),'1')
      await card('我的订单').click()
      assert.ok(await card('我的订单').isHidden())
      const manual=tab.getByLabel('手动添加页面')
      await manual.fill('shipping，/pay')
      await manual.press('Enter')
      assert.equal(await notes.inputValue(),'让订单金额更突出')
      assert.equal(await tab.locator('.shot:visible').count(),3)
      assert.equal(await primary.inputValue(),'/cart')
      assert.equal(await tab.evaluate(()=>document.documentElement.scrollWidth),320)
      await tab.route('**/api/describe',route=>route.fulfill({status:400,json:{error:'测试到此结束'}}))
      const request=tab.waitForRequest(r=>r.url()===s.url+'api/describe')
      await tab.getByRole('button',{name:'开始',exact:true}).click()
      assert.deepEqual((await request).postDataJSON(),{want:'让订单金额更突出',pages:['/cart','/pay','/shipping'],more:false})
    } finally {await tab.close()}
  })
})

test('跨页核对定位已通过页，只填写修改意见，补测与最终汇总均核验原图', {timeout:60000},async t=>{
  const site=createServer((req,res)=>{
    res.setHeader('content-type','text/html; charset=utf-8')
    const orders=req.url==='/orders'
    res.end(`<!doctype html><title>门店</title><style>
      body{margin:44px}button{border:0;color:white;background:#222;padding:12px 28px;
      font:600 18px/28px sans-serif;border-radius:${orders?6:16}px}
    </style><h1>${orders?'订单':'库存'}</h1><button data-design-component="primary">${orders?'新增订单':'新增商品'}</button>`)
  })
  await new Promise<void>(ok=>site.listen(0,'127.0.0.1',ok))
  t.after(()=>{site.close()})
  const p=P.createProject('http://127.0.0.1:'+(site.address() as any).port,{agent:'claude',viewport,want:'统一风格',pages:['/orders','/stock']})
  p.settled=true
  P.pointTo(p,p.url!)
  writeFileSync(P.designFile(p),'统一风格')
  const {tune}=await import('../src/pipeline.ts')
  const runs=[]
  for (const x of p.pages) {
    x.ready=true
    runs.push(await tune(x.case,{agent:'claude',direction:'overall',design:'统一风格'}))
  }
  const [a,b]=runs
  const calls=readFileSync(log,'utf8')
  p.pages[0].approved=a.id
  P.saveProject(p)
  const s=await studio(p.id,0)
  t.after(()=>s.close())
  assert.equal((await post(s.url,'consistency',{page:1,run:a.id})).status,400)
  assert.equal((await post(s.url,'consistency',{})).status,400)
  const dir=runDir(a.case,a.id), record=join(dir,'shared-styles.json'), image=join(dir,'after.png')
  const old=readFileSync(image)
  rmSync(record)
  const check=async()=>await (await post(s.url,'consistency',{page:1,run:b.id})).json() as any
  assert.equal((await check()).skipped[0].missing,true)
  await withBrowser(async browser=>{
    const page=await browser.newPage({viewport:{width:1360,height:960}})
    page.setDefaultTimeout(7500)
    const errors:string[]=[]
    page.on('pageerror',e=>errors.push(e.message))
    try {
      await page.goto(s.url)
      const panel=page.locator('.cross-page')
      const inspect=async()=>panel.getByRole('button',{name:'检查跨页样式',exact:true}).click()
      await inspect()
      await panel.getByText('重新打开此页补测').click()
      await page.waitForFunction(()=>!document.querySelector<HTMLButtonElement>('.cross-page button')?.disabled && document.querySelector('.cross-page button')?.textContent==='检查跨页样式')
      await inspect()
      await panel.getByText(/已测 2\/2 页，可比 1 组，1 组有差异/).waitFor()
      await panel.getByRole('button',{name:/查看位置.*orders/}).click()
      const dialog=page.getByRole('dialog',{name:'问题位置'})
      await dialog.locator('i').waitFor()
      const src=await dialog.locator('img').getAttribute('src')
      assert.ok(src?.includes('page=0') && src.includes('run='+a.id))
      await page.keyboard.press('Escape')
      const notes=page.getByRole('textbox',{name:'修改意见'})
      await notes.fill('原有意见')
      await panel.getByRole('button',{name:/采用 .*orders/}).click()
      assert.match(await notes.inputValue(),/^原有意见\n.*primary.*圆角为 6px/)
      await page.setViewportSize({width:375,height:812})
      assert.ok(await panel.evaluate(n=>n.scrollWidth<=n.clientWidth+1))
      assert.deepEqual(readFileSync(image),old)
      p.pages[1].approved=b.id
      P.saveProject(p)
      const final=await studio(p.id,0)
      t.after(()=>final.close())
      await page.goto(final.url)
      await inspect()
      await panel.getByText(/已测 2\/2 页/).waitFor()
      assert.equal(await panel.getByText('填入修改意见').count(),0)
      assert.deepEqual(errors,[])
      const {spawnSync}=await import('node:child_process')
      const cli=spawnSync(process.execPath,['src/cli.ts','consistency',p.id,'--json'],{encoding:'utf8'})
      assert.equal(cli.status,0,cli.stderr)
      assert.deepEqual(JSON.parse(cli.stdout),await (await post(final.url,'consistency',{})).json())
    } finally {await page.close()}
  })
  const data=JSON.parse(readFileSync(record,'utf8'))
  writeJson(record,{...data,groups:[{...data.groups[0],boxes:[]}]})
  assert.match((await check()).skipped[0].reason,/无法读取/)
  writeJson(record,{...data,dark:true})
  assert.match((await check()).skipped[0].reason,/配色/)
  writeJson(record,data)
  writeFileSync(image,'stale')
  const stale=await check()
  assert.equal(stale.differences.length,0)
  assert.match(stale.skipped[0].reason,/截图已变化/)
  rmSync(record)
  assert.ok((await post(s.url,'restoreStyles',{page:0,run:a.id})).ok)
  assert.match((await state(s.url)).error,/补测画面与原方案不同/)
  assert.ok(!existsSync(record))
  assert.equal(readFileSync(image,'utf8'),'stale')
  assert.equal(readFileSync(log,'utf8'),calls)
})

test('项目方案对照切换三版，按条件定位深色历史截图，查看后保留各自的修改意见和通过状态',async t=>{
  const p=make('http://127.0.0.1:1')
  const {sha256}=await import('../src/store.ts')
  const {saveReading,readingDir}=await import('../src/reading.ts')
  const x=p.pages[0]
  const png=PNG.sync.write(new PNG({width:32,height:50}))
  const runs=[]
  for (const i of [0,1,2]) {
    const r=newRun(x.case,'tune')
    r.baselineSha='private-image-hash'
    r.status='candidate'
    r.designSha=sha256(P.designText(p))
    r.designAudit={review:0,unknown:0,match:4,rows:[]}
    if (i===2) r.findings.push({rule:'text-overlap',level:'warn',message:'标题重叠'})
    saveRun(r)
    runs.push(r)
    const path=runDir(x.case,r.id)
    for(const name of ['after','before'])writeFileSync(join(path,name+'.png'),png)
    for(const dark of i===1?[false,true]:[true,false]) {
      const clipping=dark && i!==1 ? [{rule:'text-clipped',level:'warn' as const,message:'订单号被截断'}] : []
      saveReading(readingDir(x.case,r.id),{width:320,height:740,dark,screen:1,checkedAt:1000+i,contrast:{findings:[]},
        tests:[{mode:'large',findings:clipping},{mode:'spacing',findings:[]}]},new Map(['normal','large','spacing'].map(s=>[s,png])))
    }
  }
  const s=await studio(p.id,0)
  t.after(()=>s.close())
  const d=await state(s.url)
  assert.ok(!JSON.stringify(d).includes('private-image-hash'))
  const [first,best,last]=runs.map(r=>d.pages[0].runs.find((x:any)=>x.id===r.id))
  await withBrowser(async b=>{
    const page=await b.newPage({viewport:{width:1360,height:920}})
    page.setDefaultTimeout(6500)
    const errors:string[]=[]
    page.on('pageerror',e=>errors.push(e.message))
    try {
      await page.goto(s.url)
      const choices=page.getByRole('group',{name:'方案',exact:true})
      await choices.getByText(first.name,{exact:true}).click()
      const notes=page.getByRole('textbox',{name:'修改意见'})
      await notes.fill('保留标题')
      await page.getByRole('button',{name:'对照方案',exact:true}).click()
      assert.deepEqual(errors,[])
      const dialog=page.getByRole('dialog',{name:'方案对照',exact:true})
      const left=dialog.getByRole('combobox',{name:'左侧方案'})
      const right=dialog.getByRole('combobox',{name:'右侧方案'})
      await left.selectOption(first.id)
      await right.selectOption(best.id)
      assert.ok((await dialog.getByRole('status').innerText()).includes('建议先看'+best.name))
      await dialog.getByRole('button',{name:/滑动对照320×740 深色.*字号 200%/}).click()
      await page.waitForFunction(()=>document.querySelectorAll('#proof img').length===2 &&
        [...document.querySelectorAll<HTMLImageElement>('#proof img')].every(i=>i.naturalWidth>0))
      const sources=await page.locator('#proof img').evaluateAll(imgs=>imgs.map(i=>[...new URL((i as HTMLImageElement).src).searchParams]))
      const [a,b]=sources.map(item=>Object.fromEntries(item))
      assert.deepEqual([a.run,a.record,a.mode,a.t],[first.id,'320x740-dark-p1','large','1000'])
      assert.deepEqual([b.run,b.record,b.mode,b.t],[best.id,undefined,'large','1001'])
      await page.keyboard.press('Escape')
      await left.selectOption(last.id)
      assert.match(await dialog.innerText(),/标题重叠|需留意/)
      await left.selectOption(best.id)
      assert.equal(await right.inputValue(),last.id)
      await dialog.getByRole('button',{name:'查看'+best.name,exact:true}).click()
      assert.equal(await notes.inputValue(),'')
      assert.equal(await choices.getByText(best.name,{exact:true}).getAttribute('aria-pressed'),'true')
      await choices.getByText(first.name,{exact:true}).click()
      assert.equal(await notes.inputValue(),'保留标题')
      assert.equal((await state(s.url)).pages[0].approved,null)
      assert.deepEqual(errors,[])
    } finally {await page.close()}
  })
})

test('项目一键补齐检查双向补查，拒绝过期和原稿变化，中途停止后保留已完成组与断点说明', {timeout:100000},async t=>{
  let changed=false
  let pause=()=>false
  const atSecond=Promise.withResolvers<void>(), resume=Promise.withResolvers<void>()
  t.after(()=>resume.resolve())
  const site=createServer(async(req,res)=>{
    if (req.url==='/a' && pause()) {atSecond.resolve();await resume.promise}
    res.setHeader('content-type','text/html; charset=utf-8')
    res.end(`<!doctype html><title>门店</title><style>button{color:white;border:0;background:#224466;padding:12px}</style>
      <h1>${changed?'库存':'订单'}</h1><button>提交</button>`)
  })
  await new Promise<void>(ok=>site.listen(0,'127.0.0.1',ok))
  t.after(()=>{site.close()})
  const p=make('http://127.0.0.1:'+(site.address() as any).port)
  const spec='---\nname: Orders\ncolors:\n  primary: "#2648ab"\n  heading: "#b4421c"\n  white: "#ffffff"\n---\n# 门店'
  writeFileSync(P.designFile(p),spec)
  const {fit,tune,reading}=await import('../src/pipeline.ts')
  const {variantGaps}=await import('../src/variants.ts')
  const x=p.pages[0]
  const [a,b]=await Promise.all([0,1].map(()=>tune(x.case,{direction:'overall',agent:'claude',design:spec})))
  const calls=readFileSync(log,'utf8')
  const [size]=await fit(x.case,a.id,[{width:390,height:844}])
  a.fit=[{size:size.size,shot:true,findings:size.findings,designAudit:size.designAudit}]
  b.fitNote='原有布局切换点说明'
  saveRun(a);saveRun(b)
  const light={size:{width:320,height:740},dark:false}
  const old=await reading(x.case,a.id,light)
  await reading(x.case,b.id,light)
  await reading(x.case,b.id,{...light,dark:true})
  const originalFile=join(runDir(x.case,a.id),'fit','390x844','result.json')
  const original=readFileSync(originalFile)
  const s=await studio(p.id,0)
  t.after(()=>s.close())
  const runs=(await state(s.url)).pages[0].runs
  const keys=variantGaps(runs[0],runs[1]).map(x=>x.key)
  assert.equal(keys.length,2)
  const request={page:0,runs:runs.map((x:any)=>x.id),keys}
  for(const change of [{runs:[a.id,a.id]},{runs:[a.id,'missing']},{keys:keys.slice(1)},{keys:['../extra']}])
    assert.equal((await post(s.url,'fillVariants',{...request,...change})).status,400)
  changed=true
  assert.ok((await post(s.url,'fillVariants',request)).ok)
  const stale=await state(s.url)
  assert.match(stale.error,/原页面与出稿时不同/)
  assert.equal(stale.retryUsesAI,false)
  assert.ok(!existsSync(join(runDir(x.case,b.id),'fit','390x844')))
  changed=false
  await withBrowser(async browser=>{
    const page=await browser.newPage({viewport:{width:1360,height:960}})
    page.setDefaultTimeout(9000)
    const errors:string[]=[]
    page.on('pageerror',e=>errors.push(e.message))
    try {
      await page.goto(s.url)
      const notes=page.getByRole('textbox',{name:'修改意见'})
      await notes.fill('保留原意见')
      await page.getByRole('button',{name:'对照方案',exact:true}).click()
      const dialog=page.getByRole('dialog',{name:'方案对照',exact:true})
      assert.match(await dialog.innerText(),/阅读 320×740 深色/)
      assert.match(await dialog.innerText(),/布局 390×844 浅色/)
      pause=()=>!!s.busy()?.includes('补齐检查 2/2')
      await dialog.getByRole('button',{name:/一键补齐检查（2 组）/}).click()
      try {
        await Promise.race([atSecond.promise,new Promise((_,reject)=>setTimeout(()=>reject(Error('第二组尚未开始')),35000).unref())])
        const stopping=page.waitForResponse(r=>r.url().endsWith('/api/stop'))
        await dialog.getByRole('button',{name:'停止补查'}).click()
        assert.ok((await stopping).ok())
      } finally {resume.resolve()}
      await dialog.getByRole('alert').filter({hasText:'已停止'}).waitFor({timeout:20000})
      const partial=(await state(s.url)).pages[0].runs
      const remaining=variantGaps(partial[0],partial[1])
      assert.equal(remaining.length,1)
      const completed=remaining[0].kind==='fit'?join(runDir(x.case,a.id),'reading','report.json'):join(runDir(x.case,b.id),'fit','390x844','result.json')
      const saved=readFileSync(completed)
      await dialog.getByRole('button',{name:/一键补齐检查（1 组）/}).click()
      await dialog.getByText('已补查 1 组，已更新对照。').waitFor({timeout:50000})
      assert.deepEqual(readFileSync(completed),saved)
      assert.equal(await dialog.getByText(/一键补齐检查/).count(),0)
      await dialog.getByRole('button',{name:/滑动对照320×740 深色.*字号 200%/}).click()
      await page.waitForFunction(()=>document.querySelectorAll('#proof img').length===2 &&
        [...document.querySelectorAll<HTMLImageElement>('#proof img')].every(x=>x.naturalWidth>0))
      await page.keyboard.press('Escape')
      await page.keyboard.press('Escape')
      assert.equal(await notes.inputValue(),'保留原意见')
      assert.deepEqual(errors,[])
    } finally {await page.close()}
  })
  const result=(await state(s.url)).pages[0]
  assert.equal(result.approved,null)
  const target=result.runs.find((r:any)=>r.id===b.id)
  assert.equal(target.fitNote,b.fitNote)
  assert.equal(target.fit[0].size,'390x844')
  assert.equal(target.fit[0].designAudit.match,a.fit[0].designAudit!.match)
  assert.equal(result.runs.find((r:any)=>r.id===a.id).history[0].report.checkedAt,old.checkedAt)
  assert.deepEqual(readFileSync(originalFile),original)
  assert.equal((await post(s.url,'fillVariants',request)).status,400)
  assert.equal(readFileSync(log,'utf8'),calls)
})

test('项目主画面试算用原补丁重放按钮，试用后对照实际另存的截图', {timeout:70000},async t=>{
  const site=createServer((_,res)=>{
    res.setHeader('content-type','text/html; charset=utf-8')
    res.end('<!doctype html><html lang="zh"><title>预约</title><style>body{margin:0}button{display:flex;width:134px;padding:8px;background:#222;color:white;border:0;font:16px/1.5 monospace}span{white-space:nowrap;overflow:hidden}</style><h1>预约</h1><button><span>2027-01-01</span></button>')
  })
  await new Promise<void>(ok=>site.listen(0,'127.0.0.1',ok))
  t.after(()=>site.close())
  const p=make('http://127.0.0.1:'+(site.address() as {port:number}).port)
  const spec='---\nname: Schedule\nspacing:\n  small: 8px\n  compact: 20px\n  large: 32px\n---\n# Schedule'
  writeFileSync(P.designFile(p),spec)
  const {tune}=await import('../src/pipeline.ts')
  const source=await tune(p.pages[0].case,{agent:'claude',direction:'overall',design:spec})
  assert.equal(source.status,'candidate')
  const s=await studio(p.id,0)
  t.after(()=>s.close())
  const before=readFileSync(log,'utf8')
  await withBrowser(async b=>{
    const page=await b.newPage()
    page.setDefaultTimeout(20000)
    try {
      await page.goto(s.url)
      const panel=page.locator('.design-audit').first()
      await panel.locator(':scope > summary').click()
      await panel.getByRole('checkbox',{name:/内边距.*28px/}).check()
      const menu=panel.getByRole('combobox',{name:'内边距（左）的目标值'})
      assert.equal(await menu.inputValue(),'32px')
      await panel.getByRole('button',{name:'试算其他规范值'}).click()
      await panel.getByRole('button',{name:/试用内边距（左） 20px/}).press('Enter')
      await panel.getByText(/已检查 1 个画面，未发现预览风险/).waitFor()
      assert.equal(await menu.inputValue(),'20px')
      const preview=await panel.getByAltText('修正预览截图').getAttribute('src')
      assert.equal((await state(s.url)).pages[0].runs.length,1)
      await panel.getByRole('button',{name:'修正并复查'}).click()
      await panel.locator('.fix-result').waitFor()
      const data=await state(s.url)
      const fixed=data.pages[0].runs.find((x:any)=>x.id===data.done.fixed)
      assert.ok(fixed.changes.some((x:any)=>x.property==='padding-left' && x.value==='20px'))
      assert.ok(fixed.changes.some((x:any)=>x.property==='background-color' && x.value==='#2648ab'))
      assert.equal(preview,'data:image/png;base64,'+readFileSync(join(runDir(source.case,fixed.id),'after.png'),'base64'))
      assert.equal(readFileSync(log,'utf8'),before)
    } finally {await page.close()}
  })
})

test('项目两项联动保留原方案的背景补丁和稳定 ID，组合试用后与另存一致',{timeout:70000},async t=>{
  const site=createServer((_,res)=>{
    res.setHeader('content-type','text/html; charset=utf-8')
    res.end('<!doctype html><html lang="zh"><title>取件</title><style>body{margin:0}button{display:flex;box-sizing:border-box;width:132px;padding:8px;background:#222;color:white;border:0}span{font:14px/1.5 monospace;white-space:nowrap;overflow:hidden}</style><h1>取件</h1><button id="pickup"><span>1234567890</span></button>')
  })
  await new Promise<void>(ok=>site.listen(0,'127.0.0.1',ok))
  t.after(()=>site.close())
  const p=make('http://127.0.0.1:'+(site.address() as {port:number}).port)
  const spec='---\nname: Pickup\ntypography:\n  body:\n    fontSize: 16px\n  big:\n    fontSize: 18px\nspacing:\n  medium: 20px\n  large: 32px\n---\n# Pickup'
  writeFileSync(P.designFile(p),spec)
  const {tune}=await import('../src/pipeline.ts')
  const source=await tune(p.pages[0].case,{agent:'claude',direction:'overall',design:spec})
  assert.equal(source.status,'candidate')
  const s=await studio(p.id,0)
  t.after(()=>s.close())
  const before=readFileSync(log,'utf8')
  const rows=source.designAudit!.rows
  const size=rows.findIndex(r=>r.label==='字号' && r.actual==='14px')
  const pad=rows.findIndex(r=>r.label==='内边距（左）' && r.actual==='28px')
  const picks=[{index:size,value:'18px'},{index:pad,value:'32px'}]
  const base={page:0,run:source.id}
  const res=await post(s.url,'previewAll',{...base,picks,sizes:[],capture:true})
  const text=await res.text()
  assert.equal(res.status,200,text)
  assert.doesNotMatch(text,/1234567890|#pickup|selector|<html/)
  const results=text.trim().split('\n').map(line=>JSON.parse(line))
  const pair=[{index:size,value:'16px'},{index:pad,value:'20px'}]
  assert.deepEqual(results.at(-1).dimensions?.pair,pair,text)
  const {rejected,captures}=results.at(-1)
  assert.equal(rejected.length,2)
  assert.deepEqual(rejected.map((x:any)=>x.changes),pair.map(p=>[p]))
  const proof=await post(s.url,'previewDesign',{...base,picks,snapshot:captures.token,trial:rejected[0].trial})
  assert.equal(proof.status,200)
  const compared=await proof.json() as any
  assert.ok(compared.fromBatch && compared.before!==compared.png)
  assert.match(rejected[0].reason,/文字仍有裁切/)
  assert.equal(compared.boxes.length,1)
  assert.deepEqual(Object.keys(compared.boxes[0]).sort(),['h','w','x','y'])
  const single=await post(s.url,'previewDesign',{...base,picks:[pair[0],picks[1]]})
  assert.ok((await single.json() as any).png===compared.png)
  const preview=await post(s.url,'previewDesign',{...base,picks:pair})
  assert.equal(preview.status,200)
  const {png,warnings}=await preview.json() as any
  assert.deepEqual(warnings,[])
  assert.equal((await state(s.url)).pages[0].runs.length,1)
  assert.ok((await post(s.url,'repairDesign',{...base,picks:pair})).ok)
  const data=await state(s.url)
  assert.equal(data.error,null)
  const fixed=data.pages[0].runs.find((r:any)=>r.id===data.done.fixed)
  assert.ok(fixed.changes.some((x:any)=>x.property==='background-color' && x.value==='#2648ab'))
  assert.equal(png,readFileSync(join(runDir(source.case,fixed.id),'after.png'),'base64'))
  assert.equal(readFileSync(log,'utf8'),before)
})

test('项目加选文字颜色按新字重复核单色和分主题配色，保留原补丁且不修改原方案',{timeout:120000},async t=>{
  const site=createServer((_,res)=>{
    res.setHeader('content-type','text/html; charset=utf-8')
    res.end('<!doctype html><html lang="zh"><title>取件</title><style>p{font:700 22px/36px sans-serif;color:#888;background:white}button{background:#222;color:white}@media(prefers-color-scheme:dark){p{background:#121212}}</style><h1>取件</h1><p id="queue">取号凭证</p><button>查看详情</button>')
  })
  await new Promise<void>(ok=>site.listen(0,'127.0.0.1',ok))
  t.after(()=>site.close())
  const p=make('http://127.0.0.1:'+(site.address() as {port:number}).port)
  const spec='---\nname: Queue\ncolors:\n  paper: "#FFFFFF"\n  night: "#121212"\n  ink: "#767676"\n  dim: "#878787"\ntypography:\n  normal:\n    fontSize: 22px\n    fontWeight: 400\n---\n# Queue'
  writeFileSync(P.designFile(p),spec)
  const {tune,reading}=await import('../src/pipeline.ts')
  const source=await tune(p.pages[0].case,{agent:'claude',direction:'overall',design:spec})
  assert.equal(source.status,'candidate')
  const s=await studio(p.id,0)
  t.after(()=>s.close())
  const before=readFileSync(log,'utf8'), original=readFileSync(join(runDir(source.case,source.id),'after.png'))
  const rows=source.designAudit!.rows
  const weight={index:rows.findIndex(r=>r.label==='字重' && r.actual==='700'),value:'400'}
  const ink={index:rows.findIndex(r=>r.label==='文字颜色' && r.actual==='#888888'),value:'#767676'}
  assert.ok(weight.index>=0 && ink.index>=0)
  const base={page:0,run:source.id}
  const response=await post(s.url,'previewAll',{...base,picks:[weight],sizes:[]})
  const text=await response.text()
  assert.equal(response.status,200,text)
  assert.doesNotMatch(text,/取号凭证|#queue|selector|<html|base64/)
  const result=JSON.parse(text.trim().split('\n').at(-1)!)
  assert.deepEqual(result.extension,{added:[ink.index],changes:[ink],evidence:[{index:ink.index,minimum:4.5,before:'3.54:1',after:'4.54:1'}]})
  assert.equal((await state(s.url)).pages[0].runs.length,1)
  const dark=await reading(source.case,source.id,{size:{width:390,height:844},dark:true})
  const sizes=['reading/390x844-dark-p1/'+dark.checkedAt]
  const paired=await post(s.url,'previewAll',{...base,picks:[weight],sizes})
  const stream=await paired.text()
  assert.equal(paired.status,200,stream)
  const split=JSON.parse(stream.trim().split('\n').at(-1)!)
  const themes={light:'#767676',dark:'#878787'}
  assert.deepEqual(split.extension?.changes,[{...ink,themes}])
  assert.deepEqual(split.extension.added,[ink.index])
  assert.deepEqual(split.extension.evidence.map((x:any)=>[x.dark,x.minimum]),[[false,4.5],[true,4.5]])
  const confirmed={...base,picks:[weight,...split.extension.changes]}
  const preview=await post(s.url,'previewDesign',confirmed)
  assert.equal(preview.status,200)
  const {png,warnings}=await preview.json() as any
  assert.deepEqual(warnings,[])
  assert.ok((await post(s.url,'repairDesign',confirmed)).ok)
  const data=await state(s.url)
  assert.equal(data.error,null)
  const fixed=data.pages[0].runs.find((r:any)=>r.id===data.done.fixed)
  assert.ok(fixed.changes.some((x:any)=>x.property==='background-color' && x.value==='#2648ab'))
  const {loadRun}=await import('../src/store.ts')
  const saved=loadRun(source.case,fixed.id)
  assert.deepEqual(saved.changes.find(x=>x.property==='color' && x.themes)?.themes,themes)
  const shown=fixed.changes.find((x:any)=>x.property==='color' && x.themes)
  assert.deepEqual(shown.themes,themes)
  assert.doesNotMatch(shown.reason,/浅色|深色/)
  assert.equal(shown.selectors,undefined)
  assert.equal(png,readFileSync(join(runDir(source.case,fixed.id),'after.png'),'base64'))
  assert.deepEqual(readFileSync(join(runDir(source.case,source.id),'after.png')),original)
  assert.equal(readFileSync(log,'utf8'),before)
})

test('项目深色主画面按主题修正，导出样式在浅色和深色下都生效，保留原补丁',{timeout:90000},async t=>{
  const html='<!doctype html><html lang="zh"><title>取件</title><style>p{color:#727272;background:#fff;font:16px/24px sans-serif}button{background:#222;color:white}@media(prefers-color-scheme:dark){p{background:#121212}}</style><h1>取件</h1><p>请在 18 点前取货</p><button>查看详情</button>'
  const site=createServer((_,res)=>{
    res.setHeader('content-type','text/html; charset=utf-8')
    res.end(html)
  })
  await new Promise<void>(ok=>site.listen(0,'127.0.0.1',ok))
  t.after(()=>site.close())
  const url='http://127.0.0.1:'+(site.address() as {port:number}).port
  const p=make(url)
  p.colorScheme='dark'
  P.pointTo(p,url)
  P.saveProject(p)
  const spec='---\nname: Order\ncolors:\n  paper: "#FFFFFF"\n  night: "#121212"\n  gray: "#737373"\n  muted: "#808080"\n---\n# Order'
  writeFileSync(P.designFile(p),spec)
  const {tune,reading}=await import('../src/pipeline.ts')
  const source=await tune(p.pages[0].case,{agent:'claude',direction:'overall',design:spec})
  assert.equal(source.status,'candidate')
  const light=await reading(source.case,source.id,{size:{width:390,height:844},dark:false})
  const s=await studio(p.id,0)
  t.after(()=>s.close())
  const index=source.designAudit!.rows.findIndex(r=>r.label==='文字颜色' && r.actual==='#727272')
  assert.ok(index>=0)
  const base={page:0,run:source.id}, before=readFileSync(log,'utf8')
  const reply=await post(s.url,'previewAll',{...base,picks:[{index,value:'#808080'}],sizes:['reading/390x844-light-p1/'+light.checkedAt]})
  const text=await reply.text()
  assert.equal(reply.status,200,text)
  assert.doesNotMatch(text,/取货|selector|<html|base64/)
  const result=JSON.parse(text.trim().split('\n').at(-1)!)
  assert.deepEqual(result.themed,[{index,value:'#808080',themes:{light:'#737373',dark:'#808080'}}])
  assert.ok((await post(s.url,'repairDesign',{...base,picks:result.themed})).ok)
  const data=await state(s.url)
  assert.equal(data.error,null)
  const run=data.done.fixed
  const {css}=await (await post(s.url,'export',{page:0,run,copyOnly:true})).json() as {css:string}
  assert.match(css,/background-color: #2648ab/)
  await withBrowser(async b=>{
    const page=await b.newPage()
    try {
      await page.setContent(html)
      await page.addStyleTag({content:css})
      for (const colorScheme of ['light','dark','light'] as const) {
        await page.emulateMedia({colorScheme})
        assert.equal(await page.locator('p').evaluate(el=>getComputedStyle(el).color),
          colorScheme==='light'?'rgb(115, 115, 115)':'rgb(128, 128, 128)')
      }
    } finally {await page.close()}
  })
  assert.equal(readFileSync(log,'utf8'),before)
})

test('项目页面优先跟随根元素的 Bootstrap 主题，脚本撤回切换时不推荐，导出能独立切换',{timeout:120000},async t=>{
  let revert=false, writes=0
  const html='<!doctype html><html lang="zh" data-bs-theme="light"><title>自提</title><style>p{color:#727272;background:white;font:16px/24px sans-serif}button{background:#222;color:white}html[data-bs-theme=dark] p{background:#121212}</style><h1>取件</h1><p>凭证号码</p><button>查看详情</button>'
  const site=createServer((req,res)=>{
    if (req.method!=='GET') writes++
    res.setHeader('content-type','text/html; charset=utf-8')
    const script='const root=document.documentElement;new MutationObserver(()=>{if(root.dataset.bsTheme==="dark"){fetch("/pref",{method:"POST"});'+(revert?'root.dataset.bsTheme="light"':'')+'}}).observe(root,{attributes:true,attributeFilter:["data-bs-theme"]})'
    res.end(html+'<script>'+script+'</script>')
  })
  await new Promise<void>(ok=>site.listen(0,'127.0.0.1',ok))
  t.after(()=>site.close())
  const url='http://127.0.0.1:'+(site.address() as {port:number}).port
  const p=make(url)
  p.colorScheme='dark'
  P.pointTo(p,url)
  P.saveProject(p)
  const spec='---\nname: Order\ncolors:\n  paper: "#FFFFFF"\n  night: "#121212"\n  gray: "#737373"\n  muted: "#808080"\n---\n# Order'
  writeFileSync(P.designFile(p),spec)
  const {tune}=await import('../src/pipeline.ts')
  const source=await tune(p.pages[0].case,{agent:'claude',direction:'overall',design:spec})
  assert.equal(source.status,'candidate')
  const s=await studio(p.id,0)
  t.after(()=>s.close())
  const index=source.designAudit!.rows.findIndex(r=>r.label==='文字颜色' && r.actual==='#727272')
  const base={page:0,run:source.id}, picks=[{index,value:'#737373'}]
  const all=async()=>{
    const reply=await post(s.url,'previewAll',{...base,picks,sizes:['theme']})
    const text=await reply.text()
    assert.equal(reply.status,200,text)
    assert.doesNotMatch(text,/凭证号码|selector|<html|base64|MutationObserver/)
    return text.trim().split('\n').map(x=>JSON.parse(x))
  }
  revert=true
  const failed=await all()
  assert.equal(failed.at(-1).complete,false)
  assert.match(failed[1].error,/无法稳定模拟/)
  assert.equal(failed.at(-1).themed,undefined)
  revert=false
  const rows=await all()
  const plan=rows.at(-1).themed
  assert.deepEqual(plan,[{index,value:'#737373',themes:{light:'#737373',dark:'#808080',source:'data-bs-theme'}}])
  const preview=await post(s.url,'previewDesign',{...base,picks:plan,size:'theme'})
  assert.equal(preview.status,200)
  const result=await preview.json() as any
  assert.equal(result.pageDark,true)
  assert.deepEqual(result.warnings,[])
  assert.equal(writes,0)
  assert.ok((await post(s.url,'repairDesign',{...base,picks:plan})).ok)
  const data=await state(s.url)
  assert.equal(data.error,null)
  const {css}=await (await post(s.url,'export',{page:0,run:data.done.fixed,copyOnly:true})).json() as {css:string}
  assert.doesNotMatch(css,/prefers-color-scheme/)
  await withBrowser(async b=>{
    const page=await b.newPage({colorScheme:'dark'})
    try {
      await page.setContent(html)
      await page.addStyleTag({content:css})
      for(const mode of ['light','dark','light']) {
        await page.evaluate(mode=>document.documentElement.dataset.bsTheme=mode,mode)
        assert.equal(await page.locator('p').evaluate(el=>getComputedStyle(el).color),
          mode==='light'?'rgb(115, 115, 115)':'rgb(128, 128, 128)')
      }
    } finally {await page.close()}
  })
})

test('项目阅读预览在一次测量内切换模式不再加载网站，主动重测能识别网站变化',{timeout:90000},async t=>{
  let visits=0, title='门店取货'
  const site=createServer((req,res)=>{
    if (req.url==='/a') visits++
    res.setHeader('content-type','text/html; charset=utf-8')
    res.end('<!doctype html><html lang="zh"><title>订单</title><style>p{color:#727272;background:white;font:16px/24px sans-serif}button{background:#222;color:white}</style><h1>'+title+'</h1><p>凭证号码</p><button>查看详情</button>')
  })
  await new Promise<void>(ok=>site.listen(0,'127.0.0.1',ok))
  t.after(()=>site.close())
  const p=make('http://127.0.0.1:'+(site.address() as {port:number}).port)
  const spec='---\nname: Order\ncolors:\n  paper: "#FFFFFF"\n  gray: "#737373"\n  medium: "#757575"\n---\n# Order'
  writeFileSync(P.designFile(p),spec)
  const {tune,reading}=await import('../src/pipeline.ts')
  const source=await tune(p.pages[0].case,{agent:'claude',direction:'overall',design:spec})
  assert.equal(source.status,'candidate')
  const saved=await reading(source.case,source.id,{size:{width:390,height:844},dark:false})
  const s=await studio(p.id,0)
  t.after(()=>s.close())
  const index=source.designAudit!.rows.findIndex(r=>r.label==='文字颜色' && r.actual==='#727272')
  const base={page:0,run:source.id,picks:[{index,value:'#737373'}],size:'reading/390x844-light-p1/'+saved.checkedAt}
  const preview=(options:object)=>post(s.url,'previewDesign',{...base,...options})
  const start=visits
  const first=await preview({snapshot:true,mode:'normal'})
  assert.equal(first.status,200)
  const {snapshot}=await first.json() as any
  assert.equal(typeof snapshot,'string')
  assert.ok(visits>start)
  const measured=visits
  for(const mode of ['large','spacing','normal']) {
    const reply=await preview({snapshot,mode})
    const frame=await reply.json() as any
    assert.equal(frame.reused,true)
    assert.equal(frame.before,readFileSync(join(runDir(source.case,source.id),'reading',mode+'.png'),'base64'))
    assert.equal(visits,measured)
  }
  assert.equal((await preview({snapshot,mode:'large',picks:[{index,value:'#757575'}]})).status,400)
  const response=await post(s.url,'previewAll',{...base,sizes:[base.size],capture:true})
  const text=await response.text()
  assert.doesNotMatch(text,/base64|selector|门店取货|凭证号码|\.png/)
  const {captures}=JSON.parse(text.trim().split('\n').at(-1)!)
  assert.deepEqual(captures?.sizes,['',base.size])
  const afterCheck=visits
  title='门店已停业'
  for(const options of [{size:undefined},{mode:'large'},{mode:'spacing'}]) {
    const saved=await preview({...options,snapshot:captures.token})
    const shot=await saved.json() as any
    assert.equal(shot.fromBatch,true)
    assert.equal(shot.snapshot,captures.token)
    assert.ok(shot.png && shot.before)
    assert.equal(visits,afterCheck)
  }
  assert.equal((await preview({snapshot:captures.token,mode:'large',size:undefined})).status,400)
  assert.equal((await preview({snapshot:captures.token,picks:[{index,value:'#757575'}]})).status,400)
  const file=join(runDir(source.case,source.id),'reading','spacing.png'), original=readFileSync(file)
  try {
    writeFileSync(file,'已替换')
    assert.equal((await preview({snapshot:captures.token,size:undefined})).status,400)
    assert.equal(visits,afterCheck)
  } finally {writeFileSync(file,original)}
  assert.equal((await preview({snapshot:true,mode:'normal'})).status,400)
  assert.ok(visits>afterCheck)
})

test('项目只勾一项间距时可以加选内边距，试用前不落盘，另存后保留旧补丁',{timeout:85000},async t=>{
  const site=createServer((_,res)=>{
    res.setHeader('content-type','text/html; charset=utf-8')
    res.end(`<!doctype html><html lang="zh"><title>预约</title>
      <style>body{margin:0}#buy{color:white;background:#182838;padding:8px}
      nav{display:flex;box-sizing:border-box;width:47px;overflow:hidden;column-gap:8px;padding-left:6.875px}
      nav button{width:16px;height:16px;flex:none;padding:0;border:0;background:#145758;border-radius:3px}</style>
      <h1>预约</h1><button id="buy">下一步</button>
      <nav><button aria-label="前一天"></button><button aria-label="后一天"></button></nav>`)
  })
  await new Promise<void>(ok=>site.listen(0,'127.0.0.1',ok))
  t.after(()=>site.close())
  const p=make('http://127.0.0.1:'+(site.address() as {port:number}).port)
  const design='---\nname: Booking\nspacing:\n  slim: 2px\n  base: 7px\n  wide: 12px\n---\n# Booking'
  writeFileSync(P.designFile(p),design)
  const {tune}=await import('../src/pipeline.ts')
  const source=await tune(p.pages[0].case,{agent:'claude',direction:'overall',design})
  assert.equal(source.status,'candidate')
  const s=await studio(p.id,0)
  t.after(()=>s.close())
  const before=readFileSync(log,'utf8')
  await withBrowser(async b=>{
    const page=await b.newPage()
    page.setDefaultTimeout(35000)
    try {
      await page.goto(s.url)
      const panel=page.locator('.design-audit').first()
      await panel.locator(':scope > summary').click()
      const pad=panel.getByRole('checkbox',{name:/内边距.*6\.875px/})
      await panel.getByRole('checkbox',{name:/排列间距.*实测 8px/}).check()
      const gap=panel.getByRole('combobox',{name:'排列间距（列）的目标值'})
      assert.equal(await gap.inputValue(),'')
      assert.match(await gap.getAttribute('aria-description') ?? '',/8px.*误触.*8\.125px.*裁切/)
      const save=panel.getByRole('button',{name:'修正并复查'})
      const probe=panel.getByRole('button',{name:'试算可用间距'})
      assert.ok(await probe.isVisible())
      assert.ok(await save.isDisabled())
      await probe.press('Enter')
      await panel.getByText(/已检查 1 个画面，1 个需留意/).waitFor()
      assert.equal(await pad.isChecked(),false)
      assert.equal(await gap.inputValue(),'')
      assert.ok(await save.isDisabled())
      assert.equal((await state(s.url)).pages[0].runs.length,1)
      const add=panel.getByRole('button',{name:'加选 1 组内边距并试用 2 项调整'})
      assert.ok(await add.isVisible(),await panel.locator('.preview-all').innerText())
      await panel.getByRole('button',{name:'对照建议'}).press('Enter')
      const proof=page.locator('#proof')
      await proof.waitFor()
      const labels=await proof.locator('.proof-panes figcaption').allInnerTexts()
      assert.match(labels[0],/试算起点[\s\S]*排列间距（列） 7px[\s\S]*内边距（左） 原值/)
      assert.match(labels[1],/加选内边距[\s\S]*排列间距（列） 12px[\s\S]*内边距（左） 2px/)
      await proof.getByRole('button',{name:'滑动对照'}).press('Enter')
      const slider=proof.getByRole('slider',{name:/试算起点/})
      assert.match(await slider.getAttribute('aria-valuetext') ?? '',/试算起点 50%，加选内边距 50%/)
      await page.keyboard.press('Escape')
      await proof.waitFor({state:'hidden'})
      assert.equal(await pad.isChecked(),false)
      await add.press('Enter')
      await panel.getByText(/已检查 1 个画面，未发现预览风险/).waitFor()
      assert.ok(await pad.isChecked())
      assert.equal(await gap.inputValue(),'12px')
      await panel.getByRole('button',{name:'撤销试用'}).press('Enter')
      assert.equal(await gap.inputValue(),'')
      assert.ok(!await pad.isChecked())
      assert.ok(await save.isDisabled())
      assert.ok(await probe.evaluate(el=>el===document.activeElement))
      await gap.selectOption('7px')
      await panel.getByRole('button',{name:'试算其他规范值'}).click()
      await add.press('Enter')
      await panel.getByText(/已检查 1 个画面，未发现预览风险/).waitFor()
      const preview=await panel.getByAltText('修正预览截图').getAttribute('src')
      assert.equal((await state(s.url)).pages[0].runs.length,1)
      await panel.getByRole('button',{name:'修正并复查'}).click()
      await panel.locator('.fix-result').waitFor()
      const data=await state(s.url)
      const fixed=data.pages[0].runs.find((x:any)=>x.id===data.done.fixed)
      assert.equal(fixed.designRepair.groups,2)
      const record=panel.locator('.saved-gaps')
      assert.match(await record.innerText(),/排列间距（列） 8px → 12px/)
      assert.match(await record.innerText(),/中心相距 28px/)
      await record.locator('summary').press('Enter')
      const image=record.getByAltText('成稿控件间距局部截图')
      await image.waitFor({timeout:5000})
      assert.equal(await image.getAttribute('src'),preview)
      assert.equal(await record.locator('.tap-marker.measured').count(),2)
      for (const [prop,value] of [['padding-left','2px'],['column-gap','12px'],['padding-left','28px'],['background-color','#2648ab']])
        assert.ok(fixed.changes.some((c:any)=>c.property===prop && c.value===value),prop+' '+value)
      assert.equal(preview,'data:image/png;base64,'+readFileSync(join(runDir(source.case,fixed.id),'after.png'),'base64'))
      assert.equal(readFileSync(log,'utf8'),before)
    } finally {await page.close()}
  })
})

test('项目补丁按竖排控件大小预填行距，保留背景修改，未勾选的横向旧风险不影响结果',{timeout:55000},async t=>{
  const site=createServer((_,res)=>{
    res.setHeader('content-type','text/html; charset=utf-8')
    res.end(`<!doctype html><html lang="zh"><title>选楼层</title>
      <style>body{margin:0}#buy{color:white;background:#182838;padding:8px}
      nav{display:flex;gap:6.5px 6.75px;margin:12px}
      nav:first-of-type{flex-direction:column}
      nav button{width:16px;height:15px;padding:0;border:0;background:#145758}
      @media(width:320px){nav:first-of-type button{height:10px}}
      @media(width:340px){nav:first-of-type{height:38px;overflow:hidden}nav button{flex:none}}</style>
      <h1>选楼层</h1><button id="buy">下一步</button>
      <nav><button aria-label="上楼"></button><button aria-label="下楼"></button></nav>
      <nav><button aria-label="上一页"></button><button aria-label="下一页"></button></nav>`)
  })
  await new Promise<void>(ok=>site.listen(0,'127.0.0.1',ok))
  t.after(()=>site.close())
  const p=make('http://127.0.0.1:'+(site.address() as {port:number}).port)
  const design='---\nname: Floors\nspacing:\n  slim: 7px\n  base: 8px\n  wide: 12px\n---\n# Floors'
  writeFileSync(P.designFile(p),design)
  const {tune,previewDesign,repairDesign}=await import('../src/pipeline.ts')
  const run=await tune(p.pages[0].case,{agent:'claude',direction:'overall',design})
  assert.equal(run.status,'candidate')
  const rows=run.designAudit!.rows, index=rows.findIndex(r=>r.label==='排列间距（行）')
  const before=readFileSync(log,'utf8')
  assert.equal(rows[index].recommendation?.value,'12px')
  assert.match(rows[index].recommendation!.reason,/9px/)
  assert.equal(rows.find(r=>r.label==='排列间距（列）')!.recommendation?.value,'8px')
  const trial=await previewDesign(run,design,[{index,value:'8px'}])
  assert.ok('warnings' in trial && trial.warnings.some(w=>/原有.*21.5px → 23px/.test(w)))
  const fixed=await repairDesign(run,design,[{index,value:'12px'}])
  assert.ok(!fixed.findings.some(f=>f.rule==='pointer-crowded'))
  assert.ok(fixed.changes.some(c=>c.property==='row-gap' && c.value==='12px'))
  assert.ok(!fixed.changes.some(c=>c.property==='column-gap'))
  assert.ok(fixed.changes.some(c=>c.property==='background-color' && c.value==='#2648ab'))
  const {fit}=await import('../src/pipeline.ts')
  const checks=await fit(run.case,fixed.id,[320,340,390].map(width=>({width,height:740})))
  const risks=checks.map(x=>x.findings.filter(f=>['pointer-crowded','pointer-clipped'].includes(f.rule)))
  assert.deepEqual(risks.map(row=>row.map(f=>f.rule)),[['pointer-crowded'],['pointer-clipped'],[]])
  assert.match(risks[0][0].message,/中心相距 22px/)
  assert.match(risks[1][0].message,/控件高 15px，可见 11px/)
  assert.doesNotMatch(risks[1][0].message,/原本|新增/)
  assert.ok(risks[1][0].locations?.[0].box)
  assert.equal(readFileSync(log,'utf8'),before)
})

for (const [first,padding] of [[false,false],[true,false],[false,true]]) test(
  padding?'项目成稿间距已到上限，试算按钮内边距并保留原列距和背景补丁':first?'项目初稿按钮从 28px 缩到 14px 时，按手机实测值试算合规列距并保留其余补丁':
  '项目页从手机误触提醒继续调整已合规列距，重放后仍保留背景补丁和原宽度',{timeout:100000},async t=>{
  const site=createServer((_,res)=>{
    res.setHeader('content-type','text/html; charset=utf-8')
    res.end(`<!doctype html><html lang="zh"><title>选择日期</title>
      <style>body{margin:0}#buy{color:white;background:#182838;padding:8px}
      h1{margin:0}nav{display:flex;${first?'gap:8px':'column-gap:6.5px'}}
      nav button{${padding?'box-sizing:content-box;':''}width:${first?28:16}px;height:${first?28:16}px;padding:0;border:0;background:#145758}
      @media(max-width:400px){nav button{width:14px;height:16px}}</style>
      <h1>选择日期</h1><button id="buy">下一步</button>
      <nav><button aria-label="前一天"></button><button aria-label="后一天"></button></nav>`)
  })
  await new Promise<void>(ok=>site.listen(0,'127.0.0.1',ok))
  t.after(()=>site.close())
  const p=make('http://127.0.0.1:'+(site.address() as {port:number}).port)
  const design=padding?'---\nname: Date\nspacing:\n  base: 8px\n  thin: 1px\n---\n# Date':'---\nname: Date\nspacing:\n  base: 8px\n  wide: 12px\n  hero: 28px\n---\n# Date'
  writeFileSync(P.designFile(p),design)
  const {tune,repairDesign,fit}=await import('../src/pipeline.ts')
  const run=await tune(p.pages[0].case,{agent:'claude',direction:'overall',design})
  const index=run.designAudit!.rows.findIndex(r=>r.actual==='6.5px')
  const fixed=first?run:await repairDesign(run,design,[{index,value:'8px'}])
  assert.ok(!fixed.designAudit!.rows.some(r=>r.gapRisk))
  // 项目已有的 #buy 左内边距为 28px。仅提供 1px 和 8px 时保留这个无关偏差。
  assert.equal(fixed.designAudit!.review,padding?1:0,JSON.stringify(fixed.designAudit!.rows.filter(r=>r.status==='review')))
  const [phone]=await fit(run.case,fixed.id,[{width:390,height:844}])
  assert.ok(phone.findings.some(f=>f.rule==='pointer-crowded'))
  fixed.fit=[{size:phone.size,findings:phone.findings,shot:true,designAudit:phone.designAudit}]
  saveRun(fixed)
  const before=readFileSync(log,'utf8')
  const s=await studio(p.id,0)
  t.after(()=>s.close())
  await withBrowser(async b=>{
    const page=await b.newPage({viewport:{width:1000,height:840}})
    page.setDefaultTimeout(22000)
    const errors:string[]=[]
    page.on('pageerror',e=>errors.push(e.message))
    try {
      await page.goto(s.url)
      const phone=page.locator('details[data-size="390x844"]')
      await phone.locator(':scope > summary').click()
      await phone.getByRole('button',{name:padding?'试算按钮内边距':first?'试算更宽的间距':'试算上次调整的间距'}).press('Enter')
      const panel=page.locator('.design-audit').first()
      const use=panel.getByRole('button',{name:padding?'试用按钮内边距（左右） 1px':'试用排列间距（列） 12px'})
      await use.waitFor().catch(async e=>{throw new Error(await panel.innerText()+' '+errors.join(' '),{cause:e})})
      const measured=panel.locator('.preview-all .gap-sample')
      assert.match(await measured.innerText(),padding?/中心相距 24px（原为 22px/:/中心相距 26px（原为 22px/)
      if (first) assert.equal(await measured.locator('details').count(),0)
      else {
        await measured.locator('summary').press('Enter')
        assert.match(await measured.innerText(),padding?/中心相距 26px（原为 24px/:/中心相距 28px（原为 24px/)
        await measured.getByRole('button',{name:/主画面.*两个控件/}).press('Enter')
        await panel.getByRole('button',{name:'返回间距实测值'}).waitFor()
        assert.match(await panel.locator('.gap-selection').innerText(),padding?/中心相距 26px（原为 24px/:/中心相距 28px（原为 24px/)
      }
      const menu=panel.getByRole('combobox',{name:padding?'按钮内边距（左右）的目标值':'排列间距（列）的目标值'})
      assert.equal(await menu.inputValue(),'')
      assert.ok(await panel.getByRole('button',{name:'修正并复查'}).isDisabled())
      await use.press('Enter')
      await panel.getByText(/已检查 2 个画面，未发现预览风险/).waitFor()
      await panel.getByRole('button',{name:'修正并复查'}).click()
      // 初稿主画面两个按钮都有 28px，不能把手机的小控件距离标到主画面。
      if (first) await panel.locator('.fix-result').filter({hasText:/0 → 0/}).waitFor()
      else await panel.locator('.saved-gaps').getByText(padding?/左右） 0px → 1px/:/列） 8px → 12px/).waitFor()
      const data=await state(s.url)
      const next=data.pages[0].runs.find((r:any)=>r.id===data.done.fixed)
      if (first) assert.equal(next.designRepair.gapProof,undefined)
      assert.equal(next.designAudit.review,fixed.designAudit!.review)
      assert.deepEqual(next.fit.map((x:any)=>x.size),['390x844'])
      assert.ok(!next.fit[0].findings.some((f:any)=>f.rule==='pointer-crowded'))
      assert.ok(next.changes.some((c:any)=>c.property==='background-color' && c.value==='#2648ab'))
      assert.deepEqual(next.changes.filter((c:any)=>c.property==='column-gap').map((c:any)=>[c.from,c.value]),[[first?'8px':'6.5px',padding?'8px':'12px']])
      if (padding) {
        const {loadRun}=await import('../src/store.ts')
        const changes=loadRun(run.case,next.id).changes
        assert.ok(changes.some(c=>c.property==='padding-left' && c.value==='28px' && c.selectors.includes('#buy')))
        assert.deepEqual(changes.filter(c=>c.property.startsWith('padding-') && !c.selectors.includes('#buy')).map(c=>[c.property,c.value]).sort(),[
          ['padding-left','1px'],['padding-left','1px'],['padding-right','1px'],['padding-right','1px']
        ])
      }
      assert.ok(!next.changes.some((c:any)=>c.property==='row-gap'))
      assert.deepEqual(errors,[])
      assert.equal(readFileSync(log,'utf8'),before)
    } finally {await page.close()}
  })
})
