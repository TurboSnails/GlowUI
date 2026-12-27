// 单页工具走真实的本机接口，只有模型用替身。
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PNG } from 'pngjs'

const home = mkdtempSync(join(tmpdir(), 'glowui-lab-')), bin = join(home, 'bin'), log = join(home, 'calls.log')
process.env.GLOWUI_HOME = home
process.env.PATH = bin
mkdirSync(bin)
writeFileSync(join(bin, 'claude'), `#!${process.execPath}
const fs = require('node:fs')
if (process.argv.includes('--version')) { console.log('fake'); process.exit(0) }
let input = ''
process.stdin.on('data', d => input += d).on('end', () => {
  const content = JSON.parse(input).message.content, text = content.at(-1).text
  fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ text, images: content.length - 1, model: process.argv.includes('--model') ? process.argv[process.argv.indexOf('--model') + 1] : null }) + '\\n')
  if (text.includes('等停止')) return setTimeout(() => {}, 60000)
  const title = text.match(/(e\\d+) <h1>/)?.[1]
  const result = text.includes('看不到图片的测试') ? 'IMAGE_UNAVAILABLE' : title
    ? JSON.stringify({ changes: [{ ref: title, property: 'font-size', value: text.includes('放大标题') ? '20px' : '18px', reason: '突出标题' }] })
    : text.includes('固定宽度样例') ? '<!doctype html><html lang="zh"><title>订单</title><body style="width:680px"><h1>订单</h1><button></button></body></html>'
    : '<!doctype html><html><body><h1 style="font:16px/30px sans-serif">订单</h1></body></html>'
  console.log(JSON.stringify({ type:'result', result, usage:{} }))
})
`)
chmodSync(join(bin, 'claude'), 0o755)
const { lab } = await import('../src/lab.ts')
const { caseDir, loadCase, loadRun, newRun, runDir, runsDir, saveCase, saveRun, writeJson } = await import('../src/store.ts')
const s = await lab(0, 'http://localhost:4310/').catch((e) => {
  rmSync(home, { recursive: true, force: true })
  throw e
})
after(async () => { await s.close(); rmSync(home, { recursive: true, force: true }) })
const state = async (id?: string): Promise<any> => (await fetch(s.url + 'api/state' + (id ? '?id=' + id : ''))).json()
const send = (name: string, body: unknown, origin = s.url.slice(0, -1)) => fetch(s.url + 'api/' + name, { method: 'POST', headers: { origin }, body: JSON.stringify(body) })
async function post(name: string, body: unknown): Promise<any> {
  const res = await send(name, body), out = await res.json() as any
  assert.equal(res.status, 200, out.error)
  return out
}
const png = (value: number) => {
  const p = new PNG({ width: 4, height: 4 })
  p.data.fill(value)
  return { name: '订单.png', data: PNG.sync.write(p).toString('base64') }
}
const image = png(255), brief = { kind: 'brief', title: '订单', size: '390x844', brief: '做一个订单页面', reference: image }
const calls = () => readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l))
const img = (id: string, run: string, kind = 'after') => fetch(s.url + 'img?' + new URLSearchParams({ id, run, kind }))

test('只列出单页记录，项目里的页面不能从这里打开或删除', async () => {
  const { id } = await post('create', { ...brief, dark: true })
  const c = loadCase(id)
  assert.equal(caseDir(id), join(home, 'private', id))
  assert.deepEqual(c.viewport, { width: 390, height: 844, scale: 2 })
  assert.equal(c.colorScheme, 'dark')
  assert.deepEqual(c.source, { kind: 'brief', path: 'brief.md', reference: 'reference.png' })
  const { id: other } = await post('create', brief)
  assert.notEqual(id, other)
  saveCase({ ...c, id: 'sample' })
  mkdirSync(join(home, 'projects', 'test'), { recursive: true })
  writeJson(join(home, 'projects/test/project.json'), { pages: [{ case: other }] })
  const list = await state()
  assert.deepEqual(list.records.map((x: any) => x.id), ['sample', id])
  assert.equal(list.selected, null)
  assert.equal(list.home, 'http://localhost:4310/')
  assert.deepEqual(list.agents.map((a: any) => a.ok), [true, false, false])
  for (const key of [other, 'sample', '../projects/test', '']) assert.equal((await send('delete', { id: key, confirm: true })).status, 400)
  assert.equal((await send('delete', { id })).status, 400)
  assert.equal((await send('rename', { id, title: '新名称' }, 'https://example.invalid')).status, 403)
  await post('rename', { id, title: '我的订单' })
  assert.equal((await state(id)).selected.title, '我的订单')
  assert.equal((await state(id)).selected.brief, brief.brief)
  assert.equal((await fetch(s.url + 'img?id=' + id + '&kind=reference')).status, 200)
  const r = newRun(id, 'design')
  saveRun(r)
  await post('delete', { id, confirm: true })
  assert.ok(!existsSync(caseDir(id)) && !existsSync(runsDir(id)))
  assert.ok(existsSync(caseDir(other)) && existsSync(caseDir('sample')))
})

test('图片头、文件名、编号、尺寸和图片种类都要校验，临时文件用完清理', async () => {
  const body = { kind: 'image', title: '截图', size: '400x300', file: image }
  for (const file of [{ ...image, name: '../x.png' }, { ...image, name: 'x.jpg' }, { ...image, data: 'eA==' }, { ...image, name: 'x.html' }]) {
    assert.equal((await send('create', { ...body, file })).status, 400)
  }
  assert.equal((await send('create', { ...body, size: '1x../x' })).status, 400)
  assert.equal((await send('create', { ...body, kind: 'url', url: 'file:///etc/passwd' })).status, 400)
  const { id } = await post('create', body)
  assert.equal((await send('rebuild', { id, agent: 'codex' })).status, 400)
  assert.equal((await send('tune', { id, directions: ['type'], agent: 'claude' })).status, 400)
  const r = newRun(id, 'rebuild')
  r.status = 'candidate'; saveRun(r)
  const dir = runDir(id, r.id)
  writeFileSync(join(dir, 'after.png'), Buffer.from(image.data, 'base64'))
  writeFileSync(join(dir, 'candidate.html'), '<body>订单</body>')
  assert.equal((await img(id, r.id)).status, 200)
  for (const bad of [img('../x', r.id), img(id, '../x'), img(id, r.id, '../run.json'), img(id, r.id, 'reference'), fetch(s.url + 'img?id=' + id + '&run=' + r.id + '&kind=after&size=../x')]) assert.equal((await bad).status, 400)
  symlinkSync(join(dir, 'candidate.html'), join(dir, 'before.png'))
  assert.equal((await img(id, r.id, 'before')).status, 400)
  assert.equal((await send('export', { id, run: r.id })).status, 400)
  rmSync(join(dir, 'before.png'))
  await post('accept', { id, run: r.id })
  assert.equal((await state(id)).selected.ready, true)
  assert.equal((await state(id)).selected.accepted, r.id)
  assert.equal((await send('tune', { id, agent: 'claude', directions: ['type'], parent: '../../x' })).status, 400)
  assert.equal((await send('fit', { id, run: r.id, sizes: ['../../x'] })).status, 400)
  assert.equal((await send('merge', { id, picks: [{ run: r.id, indexes: [-1] }] })).status, 400)
  const compare = { before: image, after: image, size: '400x300' }
  assert.equal((await post('compare', compare)).verdict, '通过')
  assert.equal((await post('compare', { ...compare, after: png(128) })).verdict, '需要人看')
  assert.equal((await send('compare', { ...compare, after: { name: 'a.html', data: '文本' } })).status, 400)
  assert.ok(!readdirSync(home).some((name) => name.startsWith('.glowui-')))
})

test('超过一兆的网页快照也能导入，保留中文，临时文件不进记录', async () => {
  const html = '<html><body>订单<!--' + 'x'.repeat(1_100_000) + '--></body></html>'
  const file = { name: '订单.mhtml', data: 'Content-Type: multipart/related; boundary="p"\r\n\r\n--p\r\nContent-Type: text/html\r\nContent-Location: https://example.invalid/\r\n\r\n' + html + '\r\n--p--\r\n' }
  const { id } = await post('create', { kind: 'html', title: '快照', size: '390x844', file })
  assert.match(readFileSync(join(caseDir(id), 'source.html'), 'utf8'), /订单/)
  assert.ok(!readdirSync(caseDir(id)).includes(file.name))
  assert.match((await (await fetch(s.url + 'api/script')).json() as any).text, /await prepare/)
})

test('失败原因、重试和停止只用用户选的命令，忙时拒绝第二个任务', async () => {
  const { id } = await post('create', brief), body = { id, agent: 'claude', concepts: ['看不到图片的测试'] }
  const { made } = await post('design', body)
  const r = (await state(id)).selected.runs[0]
  assert.equal(r.status, 'failed')
  assert.match(r.error, /看不到图片/)
  assert.equal((await send('retry', { id, run: made[0] })).status, 400)
  await post('retry', { id, run: made[0], agent: 'claude' })
  assert.equal(calls().at(-1).images, 1)
  assert.match(calls().at(-1).text, /看不到图片的测试/)
  const task = post('design', { ...body, concepts: ['等停止', '也等停止'] })
  for (let n = 0; n < 100 && !calls().at(-1).text.includes('等停止'); n++) await new Promise((r) => setTimeout(r, 20))
  assert.ok(s.busy())
  assert.equal((await send('rename', { id, title: '忙时改名' })).status, 400)
  await post('stop', {})
  await task
  assert.equal(s.busy(), null)
  assert.equal((await state(id)).selected.runs.filter((x: any) => x.error === '已停止').length, 2)
})

test('确认前即可按初稿原文检查窄屏和无障碍，不改原结论，也不调用模型或提供撤回补丁', async () => {
  const { id } = await post('create', { ...brief, size: '820x1180', dark: true })
  const { made: [run] } = await post('design', { id, agent: 'claude', concepts: ['固定宽度样例'] })
  const initial = loadRun(id, run), count = calls().length
  assert.equal(initial.status, 'candidate')
  assert.ok(initial.findings.some((f) => f.rule === 'axe-button-name' && f.level === 'warn'))
  assert.match(calls().at(-1).text, /固定宽度样例[\s\S]*布局草图[\s\S]*深色模式[\s\S]*prefers-reduced-motion/)
  await post('fit', { id, run, sizes: ['390x844', '820x1180'] })
  const fits = (await state(id)).selected.runs[0].fits
  assert.equal(fits.find((x: any) => x.key === '820x1180-dark').verdict, '通过')
  const narrow = fits.find((x: any) => x.key === '390x844-dark')
  assert.deepEqual([narrow.verdict, narrow.shots, narrow.fix], ['不通过', true, false])
  assert.ok(narrow.findings.some((f: any) => f.message.includes('横向溢出')))
  assert.equal((await fetch(s.url + 'img?' + new URLSearchParams({ id, run, kind: 'after', size: narrow.key }))).status, 200)
  const { withBrowser } = await import('../src/browser.ts')
  await withBrowser(async (browser) => {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
    try {
      await page.goto(s.url)
      await page.locator(`#records [data-id="${id}"]`).click()
      await page.locator('#fit summary').filter({ hasText: '390×844' }).waitFor()
      assert.equal(await page.locator('#fits img[alt="初稿"]').count(), 2)
      assert.equal(await page.locator('#repair').isVisible(), false)
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390)
    } finally { await page.context().close() }
  })
  assert.deepEqual(loadRun(id, run), initial)
  assert.equal(calls().length, count)
})

test('初稿、确认、微调、接着改、换尺寸和导出', async () => {
  const { id } = await post('create', brief), body = { id, agent: 'claude' }
  const { made } = await post('design', { ...body, concepts: ['按时间', '按状态'] })
  assert.equal(made.length, 2)
  await post('accept', { id, run: made[1] })
  const first = (await post('tune', { ...body, directions: ['type'], screen: 1 })).made[0]
  assert.equal(loadRun(id, first).status, 'candidate')
  const next = (await post('tune', { ...body, directions: ['type'], parent: first, notes: '标题更明显' })).made[0]
  assert.equal(loadRun(id, next).parent, first)
  assert.match(calls().at(-1).text, /标题更明显/)
  await post('fit', { id, run: first, sizes: ['820x1180', '390x844'] })
  const r = (await state(id)).selected.runs.find((x: any) => x.id === first)
  assert.equal(r.fits.length, 2)
  assert.equal((await fetch(s.url + 'img?id=' + id + '&run=' + first + '&kind=after&size=390x844')).status, 200)
  const out = await post('export', { id, run: first })
  assert.ok(existsSync(join(out.path, 'after.png')))
  for (const [kind, file] of [['css', 'changes.css'], ['changes', 'changes.md']]) {
    const { text } = await post('copy', { id, run: first, kind })
    assert.equal(text, readFileSync(join(out.path, file!), 'utf8'))
  }
})

test('截图还原后才可以微调，原图和还原结果都可以查看', async () => {
  const { id } = await post('create', { kind: 'image', title: '订单', size: '390x844', file: image })
  const { made } = await post('rebuild', { id, agent: 'claude' })
  assert.equal(calls().at(-1).images, 1)
  assert.equal((await img(id, made[0], 'before')).status, 200)
  assert.equal((await img(id, made[0])).status, 200)
  assert.equal((await state(id)).selected.ready, false)
  await post('accept', { id, run: made[0] })
  assert.equal((await state(id)).selected.ready, true)
})

test('跨方案只组合选中的改动，盲评另开端口', async () => {
  const { id } = await post('create', { kind: 'html', title: '订单', size: '390x844', file: { name: 'a.html', data: '<body><h1 style="font:16px/30px sans-serif;color:#333">订单</h1></body>' } })
  const change = (property: string, from: string, value: string) => ({ property, from, value, reason: '测试', selectors: ['body > h1'], ref: 'e1', label: '订单', region: 'header' })
  const seed = (direction: string, changes: ReturnType<typeof change>[]) => {
    const r = newRun(id, 'tune')
    Object.assign(r, { direction, changes, status: 'candidate' }); saveRun(r); return r.id
  }
  const a = seed('type', [change('font-size','16px','18px'), change('font-weight','400','600')]), b = seed('color', [change('color','#333','#111')])
  const picks = [{ run: a, indexes: [0] }, { run: b, indexes: [0] }]
  const { run } = await post('merge', { id, picks })
  assert.deepEqual(loadRun(id, run).changes.map((x) => x.property), ['font-size','color'])
  const failed = newRun(id, 'merge')
  failed.error = { kind: 'unstable_page', message: '页面每次打开都不一样' }
  saveRun(failed)
  writeJson(join(runDir(id, failed.id), 'retry.json'), { picks })
  const retry = await post('retry', { id, run: failed.id })
  assert.deepEqual(loadRun(id, retry.run).changes.map((x) => x.property), ['font-size','color'])
  const bad = seed('type', [change('margin-left', '0px', '900px'), change('font-size', '16px', '18px')])
  await post('fit', { id, run: bad, sizes: ['820x1180'] })
  const checked = (await state(id)).selected.runs.find((x: any) => x.id === bad)
  assert.equal(checked.fits[0].fix, true)
  const fixed = await post('fitFix', { id, run: bad })
  assert.deepEqual(loadRun(id, fixed.run).changes.map((x) => x.property), ['font-size'])
  const review = await post('review', { id })
  assert.notEqual(review.url, s.url)
  assert.equal((await fetch(review.url + 'api/data')).status, 200)
  await post('delete', { id, confirm: true })
  await assert.rejects(fetch(review.url))
})

test('新建和修改保护范围、隐藏部分，按原来的行号指出写错的选择器', async () => {
  const { id } = await post('create', { ...brief, platform: 'android', lock: '#logo\n\n .nav ', hide: '.modal' })
  const c = loadCase(id)
  assert.equal(c.platform, 'android')
  assert.deepEqual(c.locked, ['#logo', '.nav'])
  assert.deepEqual(c.hide, ['.modal'])
  for (const [hide, line] of [['.a\n\n[', 3], ['.a\n' + 'x'.repeat(501), 2], [Array(51).fill('div'), 51]] as const) {
    const res = await send('rules', { id, lock: [], hide })
    assert.equal(res.status, 400)
    assert.match((await res.json() as any).error, new RegExp('第 ' + line + ' 行'))
    assert.deepEqual(loadCase(id), c)
  }
  await post('rules', { id, lock: '.price', hide: '' })
  assert.deepEqual(loadCase(id), { ...c, locked: ['.price'], hide: [] })
  assert.deepEqual((await state(id)).selected.locked, ['.price'])
  assert.equal((await send('rules', { id: '../x', lock: [], hide: [] })).status, 400)
  assert.equal((await send('create', { ...brief, platform: 'other' })).status, 400)
})

test('只给保存的网页补素材，文件夹内容不能越出临时目录', async () => {
  const body = { kind: 'html', title: '网页', size: '390x844', file: { name: 'shop.html', data: '<img src="shop_files/订单.png">' }, fetch: true }
  assert.equal((await send('create', body)).status, 400)
  for (const name of ['../x.png', '..', 'a/b.png', 'a\\b.png']) assert.equal((await send('create', { ...body, assets: [{ ...image, name }] })).status, 400)
  const { id } = await post('create', { ...body, assets: [image] })
  assert.match(readFileSync(join(caseDir(id), 'source.html'), 'utf8'), /assets\//)
})

test('网址等指定元素出现后截图，隐藏弹窗，禁止整页重写', async () => {
  const { serve } = await import('../src/serve.ts')
  const page = '<h1 id="ready" style="font:16px/30px sans-serif" hidden>订单</h1><p class="popup">弹窗</p><script>setTimeout(() => { document.querySelector("#ready").hidden = false }, 100)</script>'
  const site = await serve({ port:0, page, actions:{}, get:() => false })
  try {
    const { id } = await post('create', { kind:'url', url:site.url, waitFor:'#ready', hide:'.popup', title:'订单', size:'390x844', platform:'ios' })
    assert.deepEqual(loadCase(id).source, { kind:'url', url:site.url, waitFor:'#ready' })
    assert.equal((await state(id)).selected.now, true)
    assert.equal((await send('tune', { id, agent:'claude', directions:['type'], mode:'html' })).status, 400)
    const { made } = await post('tune', { id, agent:'claude', directions:['type'] })
    assert.notEqual(loadRun(id, made[0]).status, 'failed', loadRun(id, made[0]).error?.message)
    const nodes = JSON.parse(readFileSync(join(runDir(id, made[0]), 'elements.json'), 'utf8'))
    assert.ok(nodes.some((n: any) => n.text === '订单'))
    assert.ok(!nodes.some((n: any) => n.text === '弹窗'))
  } finally { site.close() }
})

test('比较两组同名的界面文件和截图，允许指定元素变大', async () => {
  const pair = (width: number) => [image, { name:'订单.uitree.json', data: JSON.stringify({ root: { bounds:[0,0,width,4], testTag:'price', properties:{ Text:'价格' } } }) }]
  const body = { before:pair(2), after:pair(4).reverse(), size:'400x300' }
  assert.equal((await post('compare', body)).verdict, '不通过')
  assert.equal((await post('compare', { ...body, allow:'title\nprice' })).verdict, '通过')
  for (const before of [[pair(2)[1]], [pair(2)[1], { ...image, name:'other.png' }], [pair(2)[1], { ...image, name:'../订单.png' }], [image, image]]) {
    assert.equal((await send('compare', { ...body, before })).status, 400)
  }
  assert.ok(!readdirSync(home).some((name) => name.startsWith('.glowui-')))
})

test('局部微调使用选中的版本和模型，失败重试保留范围，深色检查另存截图', async () => {
  const { id } = await post('create', { kind:'html', title:'订单', size:'390x844', file:{ name:'a.html', data:'<body><h1 style="font:16px/30px sans-serif">订单</h1></body>' } })
  const body = { id, agent:'claude', directions:['type'] }
  for (const opts of [{ scope:'h1' }, { mode:'html', screen:2 }, { via:'direct,openui' }, { model:'--help' }]) assert.equal((await send('tune', { ...body, ...opts })).status, 400)
  const first = await post('tune', body), parent = first.made[0]
  assert.equal(first.success, true)
  const elements = (run: string) => fetch(s.url + 'api/elements?' + new URLSearchParams({ id, run }))
  const list = await (await elements(parent)).json() as any[]
  const scope = list.find(x => x.tag === 'h1').selector
  assert.equal((await elements('../x')).status, 400)
  assert.equal((await send('tune', { ...body, mode:'html' })).status, 400)
  const failed = await post('tune', { ...body, parent, model:'sonnet', scope, notes:'看不到图片的测试' })
  assert.equal(failed.success, false)
  assert.equal(calls().at(-1).model, 'sonnet')
  const retried = await post('retry', { id, run:failed.made[0], agent:'claude' })
  assert.equal(loadRun(id, retried.made[0]).scope, scope)
  assert.equal(calls().at(-1).model, 'sonnet')
  await post('fit', { id, run:parent, sizes:['390x844'], dark:true })
  const checked = (await state(id)).selected.runs.find((x: any) => x.id === parent)
  assert.equal(checked.fits[0].key, '390x844-dark')
  assert.equal((await fetch(s.url + 'img?id=' + id + '&run=' + parent + '&kind=after&size=390x844-dark')).status, 200)
  rmSync(join(runDir(id, parent), 'elements.json'))
  assert.deepEqual(await (await elements(parent)).json(), [])
})

test('静态网页第一次整页重写时可同时出两版，使用同一个 AI', async () => {
  const { id } = await post('create', { kind:'html', title:'订单', size:'390x844', file:{ name:'a.html', data:'<body><h1 style="font:16px/30px sans-serif">订单</h1></body>' } })
  const { made } = await post('tune', { id, agent:'claude', directions:['type'], mode:'html', via:'direct,openui', model:'sonnet' })
  const runs = made.map((rid: string) => loadRun(id, rid))
  assert.deepEqual(runs.map((r: any) => r.generator), ['direct','openui'])
  assert.ok(runs[0].pairId && runs[0].pairId === runs[1].pairId)
  assert.deepEqual(calls().slice(-2).map(x => x.model), ['sonnet','sonnet'])
})

test('网页中点选局部，轮询保留输入和展开状态，微调失败保留要求、成功清空', async () => {
  const { withBrowser } = await import('../src/browser.ts')
  const { id } = await post('create', { kind:'html', title:'点选测试', size:'390x844', file:{ name:'a.html', data:'<body><h1 style="font:16px/30px sans-serif">订单</h1></body>' } })
  const body = { id, agent:'claude', directions:['type'] }
  const parent = (await post('tune', body)).made[0]
  const list = await (await fetch(s.url + 'api/elements?' + new URLSearchParams({ id, run:parent }))).json() as any[]
  const title = list.find(x => x.tag === 'h1')
  await withBrowser(async (browser) => {
    const page = await browser.newPage()
    page.setDefaultTimeout(10000)
    try {
      await page.goto(s.url)
      await page.getByRole('button', { name:/点选测试/ }).click()
      assert.deepEqual(await page.locator('#agent option').allTextContents(), ['请先选择','Claude Code','Codex（未安装）','Cursor（未安装）'])
      await page.selectOption('#agent', 'claude')
      const pic = page.locator('#preview img[role=button]')
      const width = await pic.evaluate((el: HTMLImageElement) => el.clientWidth / el.naturalWidth)
      await pic.click({ position:{ x:1 + (title.x + title.w / 2) * width, y:1 + (title.y + title.h / 2) * width } })
      assert.equal(await page.inputValue('#scope'), title.selector)
      await page.locator('#directions input[value=overall]').uncheck()
      await page.locator('#directions input[value=type]').check()
      await page.fill('#notes', '看不到图片的测试')
      await post('rename', { id, title:'轮询测试' })
      await page.getByText('轮询测试', { exact:true }).first().waitFor()
      assert.equal(await page.inputValue('#notes'), '看不到图片的测试')
      assert.equal(await page.locator('#options').evaluate((el: HTMLDetailsElement) => el.open), true)
      await page.click('#more')
      await page.locator('#failed button').waitFor()
      await page.locator('#bar').waitFor({ state:'hidden' })
      assert.equal(await page.inputValue('#notes'), '看不到图片的测试')
      await page.fill('#notes', '放大标题')
      const response = page.waitForResponse(x => x.url().endsWith('/api/tune'))
      await page.click('#more')
      const result = await (await response).json()
      assert.equal(result.success, true, JSON.stringify(loadRun(id, result.made[0])))
      await page.waitForFunction(() => !(document.querySelector('#notes') as HTMLTextAreaElement).value)
      assert.equal(loadRun(id, (await state(id)).selected.runs.at(-1).id).scope, title.selector)
    } finally { await page.context().close() }
  })
})
