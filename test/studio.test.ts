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
  const result = text.includes('实际效果') ? { changes: [] } : text.includes('请优先处理这些实测问题') ? { changes: [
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
      assert.match(await rows.first().innerText(), /767×900\s+有问题/)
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
      await size.selectOption('390x844')
      await section.getByRole('button', {name:'检查大字和间距'}).click()
      await section.getByText(/确认收货.*裁切/).first().waitFor({ timeout: 30000 })
      await section.getByText(/390×844/).waitFor()
      assert.equal(await size.inputValue(),'390x844')
      const large = section.getByRole('button',{name:/^字号 200%/})
      assert.equal(await large.getAttribute('aria-pressed'), 'true')
      await section.getByRole('button',{name:'原字号'}).click()
      assert.match(await section.locator('img').getAttribute('src') ?? '', /mode=normal/)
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
      assert.equal(await tab.getByRole('button',{name:'重新出一批'}).isVisible(),false)
      assert.ok(await tab.getByRole('checkbox',{name:/修改后复查/}).isChecked())
      assert.equal(await tab.evaluate(() => document.documentElement.scrollWidth),390)
      await tab.getByRole('button',{name:/在方案 A 上修改/}).click()
      await tab.locator('.rechecked').getByText(/4\/4/).waitFor({timeout:55000})
      assert.equal(await tab.locator('.rechecked li').count(),2)
      assert.equal(await tab.locator('.rechecked .clear').count(),2,await tab.locator('.rechecked').innerText())
    } finally { await tab.close() }
  })
  const next = await state(s.url)
  assert.equal(next.error,null)
  const saved = next.pages[0].runs.find((x:any) => x.id === next.done.fixed)
  assert.deepEqual(saved.fit.map((x:any) => x.size),['767x900','768x900'])
  assert.deepEqual([saved.reading.width,saved.reading.height,saved.reading.dark],[390,844,true])
  assert.ok(saved.reading.checkedAt > prior.checkedAt)
  assert.equal(next.pages[0].runs.find((x:any) => x.id === r.id).reading.checkedAt,prior.checkedAt)
  const after = read()
  const sent = after.slice(calls.length)
  assert.match(sent,/767×900，e2 横向溢出 11px.*768×900 未检出同类问题/)
  assert.match(sent,/390×844 深色 · 字号 200%，e2 文字裁切/)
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
  assert.equal(read(),after)
})
