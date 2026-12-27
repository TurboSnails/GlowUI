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
  const result = text.includes('实际效果') ? { changes: [] } : { changes: [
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
