// 完整流水线，用假的 claude 命令代替模型，不联网、不耗额度。
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'

const home = mkdtempSync(join(tmpdir(), 'glowui-pipe-')), bin = join(home, 'bin')
process.env.GLOWUI_HOME = home
process.env.PATH = bin + delimiter + process.env.PATH
mkdirSync(bin)
// 按提示词里的编号，把每个 <标签> 改成 PLAN 指定的值。
writeFileSync(join(bin, 'claude'), `#!${process.execPath}
if (process.argv.includes('--version')) { console.log('fake'); process.exit(0) }
let s = ''; process.stdin.on('data', (d) => (s += d)).on('end', () => {
  const text = JSON.parse(s).message.content.at(-1).text
  const changes = Object.entries(JSON.parse(process.env.PLAN)).flatMap(([tag, css]) => {
    const ref = text.match(new RegExp('(e\\\\d+) <' + tag + '>'))?.[1]
    return ref ? Object.entries(css).map(([property, value]) => ({ ref, property, value, reason: '' })) : []
  })
  console.log(JSON.stringify({ type: 'system', model: 'fake' }))
  console.log(JSON.stringify({ type: 'result', result: JSON.stringify({ changes }), usage: {} }))
})
`)
chmodSync(join(bin, 'claude'), 0o755)
const { fit, fitFix, firstLook, merge, tune } = await import('../src/pipeline.ts')
const { caseDir, saveCase } = await import('../src/store.ts')
const { freeze, importSaved, savedFolder, saveScript } = await import('../src/freeze.ts')
const { openStatic, openUrl, withBrowser } = await import('../src/browser.ts')
const { exportRun } = await import('../src/export.ts')
const { measure } = await import('../src/measure.ts')

// 没有文档类型、内容随机、自带轮播，样式由脚本注入到组件内部。
const LIVE = `<title>t</title><link rel="stylesheet" href="/a.css"><meta name="csrf-token" content="SECRET1"><input type="hidden" value="SECRET2"><input type="password" value="SECRET3" style="display:none"><style>*{margin:0}body{font:16px/24px sans-serif}u{--w:3px;display:block;border:var(--w) solid;border-color:rgb(9,9,9)}i{display:block;width:20px;height:20px;background:url(/dot.svg)}</style><h1>标题</h1><p id="r"></p><img src="/dot.svg" alt=""><i></i><u>框</u><s>外部</s><picture><source srcset="/none.svg" media="(min-width:9999px)"><source srcset="/dot.svg?big 2x" media="(min-width:1px)"><img id="pic" src="/dot.svg" alt=""></picture><p id="nest">段落</p><img src="/missing" alt="缺图" width="9" height="9" style="position:absolute"><div id="sc" style="width:50px;height:24px;overflow:auto"><div style="width:300px;height:10px"></div></div><input value="旧"><x-a></x-a><div style="position:relative"><canvas width="30" height="30" style="display:block"></canvas><em style="position:absolute;inset:0;width:30px;background:red">盖</em></div><iframe srcdoc="<body style='margin:0;background:rgb(0,0,255)'>内嵌" width="60" height="40" style="border:0;display:block"></iframe><script>
const g = document.querySelector('canvas').getContext('2d'); g.fillStyle = 'rgb(0,255,0)'; g.fillRect(0, 0, 30, 30)
r.textContent = '随机 ' + Math.random(); setInterval(() => { r.textContent = '轮播 ' + Math.random() }, 50)
sc.scrollLeft = 70; const inner = document.createElement('div'); inner.textContent = '块'; nest.append(inner); document.querySelector('input:not([type])').value = '新 "值" <b>'
const s = new CSSStyleSheet(); s.replaceSync('b{color:rgb(1,2,3);font-size:20px}b::after{content:"</style>"}')
const root = document.querySelector('x-a').attachShadow({ mode: 'open' }); root.innerHTML = '<b>组件</b>'; root.adoptedStyleSheets = [s]
</script>`

const asked: string[] = []
let extra = '', noise = 0
let hits = 0, padding = (_n: number) => 0
const server = createServer((_q, r) => {
  if (_q.url === '/account') return r.writeHead(302, { location: '/login?next=SECRET' }).end()
  if (_q.url === '/spa') return r.setHeader('content-type', 'text/html').end('<h1>x</h1><script>history.replaceState(0, "", "/login"); document.body.innerHTML = "<input type=password>"</script>')
  if (_q.url === '/moved') return r.writeHead(302, { location: '/' }).end()
  if (_q.url?.startsWith('/login')) return r.setHeader('content-type', 'text/html').end('<h1>Login</h1><input type=password>')
  if (_q.url === '/noise.js') return r.setHeader('content-type', 'text/javascript').end(`for (let i = 0; i < ${noise = (noise + 7) % 19}; i++) Math.random()`)
  if (_q.url === '/extra') return r.setHeader('content-type', 'text/html; charset=utf-8').end(extra)
  if (_q.url === '/deny') return r.writeHead(403).end('<h1>请先验证</h1>')
  if (_q.url === '/a.css') return r.setHeader('content-type', 'text/css').end('s{--w:5px;display:block;border:var(--w) solid;border-color:rgb(8,8,8)}')
  asked.push(_q.url!)
  if (_q.url && /\/dot\.svg/.test(_q.url)) return r.setHeader('content-type', 'image/svg+xml').end('<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect width="20" height="20" fill="red"/></svg>')
  r.setHeader('content-type', 'text/html; charset=utf-8')
  if (_q.url === '/live') return r.end(LIVE)
  r.end(`<!doctype html><title>t</title><style>*{margin:0}body{font:16px/24px sans-serif;padding-top:${padding(hits++)}px}</style><h1>标题</h1><h2>副标题</h2><h3>小标题</h3><p>正文</p><b>结尾</b>`)
})
await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
after(() => server.close())

test('命令行从需求导入设计规范，保存独立副本，错误输入不留下半份案例', () => {
  const cli = (...args: string[]) => spawnSync(process.execPath, ['src/cli.ts', ...args], { encoding: 'utf8' })
  const brief = join(home, 'brief.md'), spec = join(home, '系统规范.md')
  writeFileSync(brief, '订单列表')
  const args = ['new', 'branded', '--brief', brief, '--design-md', spec, '--private']
  assert.notEqual(cli(...args).status, 0)
  writeFileSync(spec, Buffer.from([255]))
  assert.match(cli(...args).stderr, /UTF-8/)
  writeFileSync(spec, '   ')
  assert.match(cli(...args).stderr, /文件为空/)
  assert.ok(!existsSync(join(home, 'private', 'branded')))
  writeFileSync(spec, '主按钮 #205F48')
  assert.match(cli('new', 'other', '--html', brief, '--design-md', spec).stderr, /仅用于 new --brief/)
  const result = cli(...args)
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /发给所选 AI/)
  writeFileSync(spec, '修改原文件')
  assert.equal(readFileSync(join(home, 'private', 'branded', 'DESIGN.md'), 'utf8'), '主按钮 #205F48')
})
const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/`
const make = (id: string) => saveCase({ id, title: id, source: { kind: 'url', url }, viewport: { width: 390, height: 400, scale: 1 }, locked: [], platform: 'web' })
const plan = (p: Record<string, Record<string, string>>) => { process.env.PLAN = JSON.stringify(p) }

test('页面偶尔换一种状态时重新加载；每次都变才判为不稳定', async () => {
  make('flaky'); plan({ h1: { 'font-weight': '700' }, p: { 'font-size': '17px' } })
  hits = 0; padding = (n) => (n % 3 === 2 ? 24 : 0)
  const ok = await tune('flaky', { direction: 'type', agent: 'claude' })
  assert.equal(ok.status, 'candidate', JSON.stringify([ok.error, ok.findings]))
  hits = 0; padding = (n) => n * 5
  const bad = await tune('flaky', { direction: 'type', agent: 'claude' })
  assert.equal(bad.error?.kind, 'unstable_page')
  assert.equal(bad.agent, undefined, '不稳定时不应调用模型')
})

test('页面顶部的加载进度条不算设计，收起得早晚都不影响；顶部的品牌色条保留', async () => {
  extra = `<!doctype html><style>*{margin:0}.brand{position:fixed;top:0;height:4px;width:100%;background:red}</style><div class="brand"></div><div style="position:fixed;top:0;left:0;height:2px;width:100%"><div id="bar" style="height:100%;width:60%;background:blue"></div></div><h1>标题</h1><script>const n = new Uint8Array(1); crypto.getRandomValues(n); setTimeout(() => bar.style.width = '0%', n[0] * 12)</script>`
  await withBrowser(async (b) => {
    const seen = await Promise.all([1, 2, 3].map(async () => { const page = await openUrl(b, url + 'extra', { width: 400, height: 300 }); const m = await measure(page); await page.context().close(); return m.nodes.map((n) => n.tag + n.rect.h) }))
    assert.deepEqual(seen, seen.map(() => ['div4', 'h1' + seen[0]![1]!.slice(2)]))
  })
})

test('脚本过一会儿才画出内容时等它出来，不拿空白页当原样', async () => {
  extra = '<!doctype html><div id="app"></div><script>setTimeout(() => { app.innerHTML = "<h1>来了</h1>" }, 2500)</script>'
  await withBrowser(async (b) => { const page = await openUrl(b, url + 'extra', { width: 400, height: 300 }); assert.deepEqual((await measure(page)).nodes.flatMap((n) => n.text || []), ['来了']); await page.context().close() })
})

test('累计位移超限时只撤回必要的改动，其余保留', async () => {
  padding = () => 0
  make('trim'); plan({ h1: { 'line-height': '28px' }, h2: { 'line-height': '28px' }, h3: { 'line-height': '28px' }, p: { 'line-height': '28px' }, b: { 'font-weight': '700' } })
  const run = await tune('trim', { direction: 'type', agent: 'claude' })
  assert.equal(run.status, 'candidate', JSON.stringify([run.error, run.findings, run.rejectedChanges]))
  assert.equal(run.rejectedChanges!.filter((x) => x.why.startsWith('会造成位移')).length, 1)
  assert.equal(run.changes.filter((x) => x.property === 'line-height').length, 3)
  assert.ok(run.findings.some((f) => f.rule === 'trimmed'))
})

test('一直在变的页面冻结后可以微调，且不再联网、不执行脚本', async () => {
  make('live'); saveCase({ id: 'live', title: 'live', source: { kind: 'url', url: url + 'live' }, viewport: { width: 390, height: 400, scale: 1 }, locked: [], platform: 'web' })
  plan({ h1: { 'line-height': '28px' } })
  assert.equal((await tune('live', { direction: 'type', agent: 'claude' })).error?.kind, 'unstable_page')
  make('frozen'); const dir = caseDir('frozen')
  const notes = await freeze(url + 'live', dir, { size: { width: 390, height: 400 }, scale: 1 })
  saveCase({ id: 'frozen', title: 'frozen', source: { kind: 'html', path: 'source.html' }, viewport: { width: 390, height: 400, scale: 1 }, locked: [], platform: 'web' })
  assert.ok(!notes.some((n) => n.includes('空白')), notes.join())
  assert.ok(notes.includes('原页面有 1 张图片没有加载出来'), notes.join())
  const html = readFileSync(join(dir, 'source.html'), 'utf8')
  assert.ok(!/SECRET|srcdoc/.test(html), '令牌和密码不能进快照')
  assert.ok(!/<script|<!doctype/i.test(html)); assert.ok(!html.includes('127.0.0.1:')); assert.ok(existsSync(join(dir, 'assets')))
  const { openStatic, withBrowser } = await import('../src/browser.ts')
  const got = await withBrowser(async (b) => {
    const { page, blocked } = await openStatic(b, html, { width: 390, height: 400 }, 1, dir)
    const { PNG } = await import('pngjs')
    const pixel = async (sel: string) => { const p = PNG.sync.read(await page.locator(sel).screenshot()), i = (p.width * (p.height - 3) + p.width - 3) * 4; return [...p.data.subarray(i, i + 3)] }
    return { blocked, canvas: (await page.addStyleTag({ content: 'em{display:none}' }), await pixel('canvas')), frame: await pixel('iframe'), ...(await page.evaluate(() => ({ quirks: document.compatMode, pic: document.querySelector('#pic')!.getBoundingClientRect().width, nest: document.querySelector('#nest')!.textContent, scroll: document.querySelector('#sc')!.scrollLeft, borders: ['u', 's'].map((x) => getComputedStyle(document.querySelector(x)!).borderTopWidth), img: document.images[0]!.naturalWidth, input: document.querySelector<HTMLInputElement>('input:not([type])')!.value, color: getComputedStyle(document.querySelector('x-a')!.shadowRoot!.querySelector('b')!).color, after: getComputedStyle(document.querySelector('x-a')!.shadowRoot!.querySelector('b')!, '::after').content }))) }
  })
  assert.deepEqual(got, { blocked: [], canvas: [0, 255, 0], frame: [0, 0, 255], quirks: 'BackCompat', pic: 10, nest: '段落块', scroll: 70, borders: ['3px', '5px'], img: 20, input: '新 "值" <b>', color: 'rgb(1, 2, 3)', after: '"</style>"' })
  const run = await tune('frozen', { direction: 'type', agent: 'claude' })
  assert.equal(run.status, 'candidate', JSON.stringify([run.error, run.findings]))
})

test('导入浏览器保存的网页：样式和图片都在，令牌和脚本不留，缺的素材按需补取', async () => {
  const from = mkdtempSync(join(tmpdir(), 'glowui-saved-')), file = join(from, '改过名 1.html'), folder = join(from, '改过名 1_files')
  assert.equal(savedFolder(file), null)
  mkdirSync(folder)
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect width="20" height="20" fill="red"/></svg>'
  writeFileSync(join(folder, 'u@1(2)'), svg); writeFileSync(join(folder, 'css2'), 'h1{color:rgb(1,2,3)}'); writeFileSync(join(folder, 'k(1).css'), 'u{background:url(../dot.svg?up)}'); writeFileSync(join(folder, 'f.css'), 'q{background:url(../x/dot.svg?far)}'); writeFileSync(join(folder, 'n.css'), 's{background:url(dot.svg?near)}'); writeFileSync(join(folder, 'track.js'), 'SECRET0')
  // 引用沿用改名前的文件夹名；图片和样式没有扩展名；srcset 指向线上；GBK 编码。
  const head = `<!DOCTYPE html>\n<!-- saved from url=(0099)${url}a/b -->\n<html><head><meta http-equiv="Content-Type" content="text/html; charset=gbk"><meta name="csrf-token" content="SECRET1"><link rel=stylesheet href='./old_files/css2'><link rel=stylesheet href="./old_files/k(1).css"><link rel=stylesheet href="./old_files/n.css"><link rel=stylesheet href="./old_files/f.css" data-glowui-from="${url}far/css/f.css"><script>load("/deep/dir/k.css")</script><style media="(min-width:9999px)">h1{color:red}</style><style>i{display:block;width:20px;height:20px;background:url(/dot.svg)}</style></head><body><script src="./old_files/track.js">"<h1>SECRET2</h1>"</script><!-- SECRET3 --><noscript>SECRET4</noscript><input type=hidden value=SECRET5><h1>`
  writeFileSync(file, Buffer.concat([Buffer.from(head), Buffer.from([0xb1, 0xea, 0xcc, 0xe2]), Buffer.from(`</h1><img src="./old_files/u@1(2)" srcset="${url}none.png 2x" onclick="SECRET6"><i></i><x-a><template shadowrootmode="open"><style>b{color:rgb(4,5,6)}</style><b>x</b></template></x-a><iframe src="./old_files/x.html"></iframe>`)]))
  const look = async (dir: string) => withBrowser(async (b) => {
    const { page, blocked } = await openStatic(b, readFileSync(join(dir, 'source.html'), 'utf8'), { width: 390, height: 400 }, 1, dir)
    return { blocked, ...(await page.evaluate(() => ({ mode: document.compatMode, h1: document.querySelector('h1')!.textContent, color: getComputedStyle(document.querySelector('h1')!).color, img: document.images[0]!.naturalWidth, inner: getComputedStyle(document.querySelector('x-a')!.shadowRoot!.querySelector('b')!).color }))) }
  })
  const plain = join(home, 'saved-a'), online = join(home, 'saved-b')
  const notes = await importSaved(file, plain, false), html = readFileSync(join(plain, 'source.html'), 'utf8')
  assert.deepEqual(await look(plain), { blocked: [], mode: 'CSS1Compat', h1: '标题', color: 'rgb(1, 2, 3)', img: 20, inner: 'rgb(4, 5, 6)' })
  assert.doesNotMatch(html, /SECRET|<script|onclick/); assert.equal(readdirSync(join(plain, 'assets')).length, 5)
  assert.ok(notes.some((n) => n.includes('--fetch'))); assert.ok(notes.some((n) => n.startsWith('1 处内嵌页面')))
  // 样式里的相对地址：别处提到过原地址的按原地址，没提到的按页面地址。
  asked.length = 0
  assert.ok((await importSaved(file, online, true)).some((n) => n.startsWith('已从原网站补取 4 个')))
  assert.deepEqual(asked.sort(), ['/a/dot.svg?near', '/deep/dot.svg?up', '/dot.svg', '/far/x/dot.svg?far', '/none.png'])
  assert.equal(readdirSync(join(online, 'assets')).length, 9)
  writeFileSync(join(from, 'bad.mhtml'), 'x')
  await assert.rejects(importSaved(join(from, 'bad.mhtml'), plain, false), /无法读取/)
})

test('换尺寸核对：窄屏合格的改动在宽屏挤坏时能发现，且不改原运行的结论', async () => {
  const id = 'fit', dir = caseDir('trim').replace(/trim$/, id)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'source.html'), '<!doctype html><title>t</title><style>*{margin:0}body{font:16px/24px sans-serif}@media(min-width:700px){h1{width:4em;height:24px;font-size:16px;overflow:hidden;white-space:nowrap}}h1{font-size:16px}</style><h1>四个汉字</h1><h2>副标题</h2><p>正文</p>')
  saveCase({ id, title: id, source: { kind: 'html', path: 'source.html' }, viewport: { width: 390, height: 400, scale: 1 }, locked: [], platform: 'web' }, dir)
  plan({ h1: { 'letter-spacing': '1px' }, h2: { 'font-weight': '500' } })
  const design = '---\nname: Shop\ntypography:\n  body:\n    fontSize: 16px\n---\n# Private note'
  const run = await tune(id, { direction: 'type', agent: 'claude', design })
  assert.equal(run.status, 'candidate', JSON.stringify([run.error, run.findings]))
  const [narrow, wide] = await fit(id, run.id, [{ width: 360, height: 400 }, { width: 1000, height: 400 }])
  assert.ok(!narrow!.findings.some((f) => f.level === 'fail'), JSON.stringify(narrow))
  assert.ok(wide!.findings.some((f) => f.rule === 'text-clipped'), JSON.stringify(wide))
  assert.ok(existsSync(join(wide!.dir, 'after.png')))
  const fixed = await fitFix(id, run.id, [{ width: 360, height: 400 }, { width: 1000, height: 400 }])
  assert.equal(fixed.status, 'candidate', JSON.stringify([fixed.error, fixed.findings]))
  assert.deepEqual(fixed.changes.map((x) => x.property), ['font-weight'])
  assert.equal(fixed.parent, run.id)
  assert.ok(narrow.designAudit!.review > 0)
  assert.equal(fixed.designSha,run.designSha)
  assert.equal(fixed.fit!.length,2)
  assert.ok(fixed.fit!.every(x=>x.designAudit!.review > 0))
  const cli = (...args:string[]) => spawnSync(process.execPath, ['src/cli.ts','fit',id,fixed.id,'--size','360x400',...args], {encoding:'utf8'})
  const result = cli('--json')
  assert.equal(result.status,0,result.stderr)
  assert.deepEqual(JSON.parse(result.stdout).results[0].designAudit,fixed.fit![0].designAudit)
  assert.doesNotMatch(result.stdout,/Private note/)
  assert.match(cli().stdout,/设计规范验收（360x400）.*待核对 1/)
})

test('补齐检查遇到遗留截图会停下，不会覆盖缺少报告的阅读或布局文件',async()=>{
  const {newRun,runDir,saveRun}=await import('../src/store.ts')
  const {fillVariantChecks}=await import('../src/pipeline.ts')
  const id='orphan-checks'
  saveCase({id,title:id,source:{kind:'brief',path:'brief.md'},viewport:{width:390,height:844,scale:1},locked:[],platform:'web'})
  const run=newRun(id,'design'), dir=runDir(id,run.id)
  run.status='candidate'
  saveRun(run)
  writeFileSync(join(dir,'candidate.html'),'<!doctype html><title>订单</title><main>等待取货</main>')
  for (const kind of ['fit','reading'] as const) {
    const folder=kind==='fit'?join(dir,'fit','320x740'):join(dir,'reading')
    const shot=join(folder,kind==='fit'?'after.png':'normal.png')
    mkdirSync(folder,{recursive:true})
    writeFileSync(shot,'原来的截图')
    const gap={kind,run:run.id,source:'peer',key:kind,label:kind,width:320,height:740,screen:1,dark:false}
    await assert.rejects(fillVariantChecks(id,[gap],()=>{}),kind==='fit'?/此尺寸已有文件/:/已有阅读截图缺少检查记录/)
    assert.deepEqual(readdirSync(folder),[kind==='fit'?'after.png':'normal.png'])
    assert.equal(readFileSync(shot,'utf8'),'原来的截图')
  }
})

test('肉眼看不出的改动给出提示，明显的不提示', async () => {
  padding = () => 0
  make('subtle')
  const has = async (color: string) => { plan({ b: { color } }); return (await tune('subtle', { direction: 'color', agent: 'claude' })).findings.some((f) => f.rule === 'subtle') }
  assert.equal(await has('rgb(4, 4, 4)'), true)
  assert.equal(await has('rgb(200, 0, 0)'), false)
})

test('弹层盖住首屏时提醒，隐藏后微调下面的界面；全屏外壳不误报', async () => {
  const size = { width: 390, height: 400, scale: 1 }, body = Array.from({ length: 8 }, (_, i) => `<p>正文${i}</p>`).join('')
  const put = (id: string, html: string, hide?: string[]) => {
    const dir = caseDir('trim').replace(/trim$/, id)
    mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, 'source.html'), `<!doctype html><title>t</title><style>*{margin:0}</style>${html}`)
    saveCase({ id, title: id, source: { kind: 'html', path: 'source.html' }, viewport: size, locked: [], platform: 'web', ...(hide ? { hide } : {}) }, dir)
  }
  const popup = `${body}<div class="mask pop" style="position:fixed;inset:0;background:rgba(0,0,0,.6)"><h2>请登录</h2></div>`
  put('popup', popup); put('hidden', popup, ['.mask.pop']); put('shell', `<div id="app" style="position:fixed;inset:0;overflow:auto">${body}</div>`); put('badsel', popup, ['..x'])
  assert.match((await firstLook('popup')).join(), /\.mask\.pop/)
  assert.deepEqual(await firstLook('hidden'), [])
  assert.deepEqual(await firstLook('shell'), [])
  await assert.rejects(firstLook('badsel'), /选择器无效/)
  plan({ h2: { 'font-size': '26px' }, p: { 'font-weight': '600' } })
  const run = await tune('hidden', { direction: 'type', agent: 'claude' })
  assert.equal(run.status, 'candidate', JSON.stringify([run.error, run.findings]))
  assert.deepEqual(run.changes.map((x) => x.property), ['font-weight'])
})

test('导出的 CSS 与预览效果一致，页面自带更强的 !important 也不例外', async () => {
  const id = 'export', dir = caseDir('trim').replace(/trim$/, id)
  const html = '<!doctype html><title>t</title><style>*{margin:0}html body main#m#m h1{color:rgb(120,0,0)!important}</style><main id="m"><h1>标题</h1><h2>副标题</h2></main>'
  mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, 'source.html'), html)
  saveCase({ id, title: id, source: { kind: 'html', path: 'source.html' }, viewport: { width: 390, height: 300, scale: 1 }, locked: [], platform: 'web' }, dir)
  plan({ h1: { color: 'rgb(0, 0, 200)' }, h2: { color: 'rgb(0, 120, 0)' } })
  const run = await tune(id, { direction: 'color', agent: 'claude' })
  assert.deepEqual(run.changes.map((x) => x.strong ?? false), [true, false], JSON.stringify([run.error, run.findings]))
  const out = exportRun(id, run.id), css = readFileSync(join(out, 'changes.css'), 'utf8')
  assert.match(readFileSync(join(out, 'changes.md'), 'utf8'), /1 条改动被页面自带的/)
  const { openStatic, withBrowser } = await import('../src/browser.ts')
  const colors = await withBrowser(async (b) => {
    const { page } = await openStatic(b, html, { width: 390, height: 300 })
    await page.addStyleTag({ content: css })
    return page.evaluate(() => ['h1', 'h2'].map((x) => getComputedStyle(document.querySelector(x)!).color))
  })
  assert.deepEqual(colors, ['rgb(0, 0, 200)', 'rgb(0, 120, 0)'])
})

test('把达标文字改到对比度 4.5 以下的改动自动撤回，提高对比度的保留', async () => {
  const id = 'contrast', dir = caseDir('trim').replace(/trim$/, id)
  mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, 'source.html'), '<!doctype html><title>t</title><style>*{margin:0}h1{color:#767676}h2{color:#999;font-size:16px}p{color:#aaa}b{color:#767676}</style><h1>大标题</h1><h2>副标题</h2><p>原本就不达标</p><b>小字</b>')
  saveCase({ id, title: id, source: { kind: 'html', path: 'source.html' }, viewport: { width: 390, height: 300, scale: 1 }, locked: [], platform: 'web' }, dir)
  plan({ h1: { color: '#7c7c7c' }, h2: { color: '#555555' }, b: { color: '#7c7c7c' } })
  const run = await tune(id, { direction: 'color', agent: 'claude' })
  assert.equal(run.status, 'candidate', JSON.stringify([run.error, run.findings]))
  assert.deepEqual(run.changes.map((x) => x.label), ['大标题', '副标题'], '大字只要求 3:1，不撤')
  assert.ok(!run.findings.some((f) => f.rule.startsWith('contrast')))
})

test('微调第 N 屏：以本屏内容对齐，合并时每一屏都核对', async () => {
  const id = 'screens', dir = caseDir('trim').replace(/trim$/, id), row = (n: number) => `<p>第${n}行</p>`
  const html = `<!doctype html><title>t</title><style>*{margin:0}nav{position:fixed;top:0;height:20px;width:100%;background:#fff}h1{font:700 20px/40px sans-serif}p,h2{font:16px/40px sans-serif}</style><nav>导航</nav><h1>标题</h1>${Array.from({ length: 29 }, (_, i) => row(i)).join('')}<h2>只在第四屏</h2>`
  mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, 'source.html'), html)
  saveCase({ id, title: id, source: { kind: 'html', path: 'source.html' }, viewport: { width: 390, height: 400, scale: 1 }, locked: [], platform: 'web' }, dir)
  // 每行 +1px：第 3 屏整体下移 20px，但屏内相对位移只有 10px，应当合格。
  plan({ p: { 'line-height': '41px' } })
  const third = await tune(id, { direction: 'type', agent: 'claude', screen: 3 })
  assert.equal(third.status, 'candidate', JSON.stringify([third.error, third.findings]))
  assert.equal(third.screen, 3); assert.equal(third.changes[0]!.selectors.length, 29)
  // 每行 +2px：屏内位移 20px，超限。
  plan({ p: { 'line-height': '42px' } })
  assert.equal((await tune(id, { direction: 'type', agent: 'claude', screen: 3 })).status, 'rejected')
  plan({ h1: { 'letter-spacing': '1px' } })
  const first = await tune(id, { direction: 'type', agent: 'claude' })
  assert.equal(first.status, 'candidate', JSON.stringify(first.findings))
  const both = await merge(id, [{ run: first.id }, { run: third.id }])
  assert.equal(both.status, 'candidate', JSON.stringify(both.findings)); assert.equal(both.changes.length, 2)
  await assert.rejects(tune(id, { direction: 'type', agent: 'claude', screen: 9 }), /没有第 9 屏，整页共 4 屏/)
  const fitted = await fit(id, third.id, [{ width: 390, height: 600 }])
  assert.ok(existsSync(join(fitted[0]!.dir, 'after.png')))
})

test('网站拒绝访问时直接说明，不调用模型', async () => {
  saveCase({ id: 'deny', title: 'deny', source: { kind: 'url', url: url + 'deny' }, viewport: { width: 390, height: 400, scale: 1 }, locked: [], platform: 'web' })
  await assert.rejects(tune('deny', { direction: 'type', agent: 'claude' }), /网站返回 403/)
})

test('被带到登录页时说明原因；直接给登录页或普通跳转不受影响', async () => {
  padding = () => 0
  await withBrowser(async (b) => {
    const open = async (path: string, wait?: string) => { const p = await openUrl(b, url + path, { width: 390, height: 400 }, 1, wait); await p.context().close() }
    await Promise.all([
      assert.rejects(open('account'), (e: Error) => /跳到了登录页/.test(e.message) && !e.message.includes('SECRET')),
      assert.rejects(open('spa'), /跳到了登录页/),
      open('login'), open('moved'), open('account', 'h1'),
    ])
  })
})

test('新建时提醒：页面比画面宽、页面上有密码框', async () => {
  const add = (id: string, source: Parameters<typeof saveCase>[0]['source']) => saveCase({ id, title: id, source, viewport: { width: 390, height: 400, scale: 1 }, locked: [], platform: 'web' })
  add('wide', { kind: 'html', path: 'source.html' }); writeFileSync(join(caseDir('wide'), 'source.html'), '<!doctype html><h1>x</h1><div style="width:780px">y</div>')
  add('pwd', { kind: 'url', url: url + 'login' })
  const [wide, pwd] = await Promise.all([firstLook('wide'), firstLook('pwd')])
  assert.equal(wide.length, 1); assert.match(wide[0]!, /页面宽 7\d\d，画面只有 390/)
  assert.equal(pwd.length, 1); assert.match(pwd[0]!, /密码框/)
})

test('另存前的脚本：补写脚本加上的样式、输入和画布；没运行过时导入会提醒', async () => {
  const from = mkdtempSync(join(tmpdir(), 'glowui-prep-')), page = `<!doctype html><style id="s"></style><style>a[href^="#"]{color:rgb(1,1,1)}a[href^="http"]{color:rgb(2,2,2)}</style><b>x</b><a href="#k">锚</a><a href="/in">内</a><a href="https://example.com/">外</a><input><input type="password"><canvas width="9" height="9"></canvas><x-c></x-c><script>
    s.sheet.insertRule('b{color:rgb(7,8,9)}'); document.querySelector('input').value = '内容'; document.querySelector('[type=password]').value = 'SECRET'; document.querySelector('canvas').getContext('2d').fillRect(0, 0, 9, 9)
    const x = new CSSStyleSheet(); x.replaceSync('i{color:rgb(3,2,1)}'); const r = document.querySelector('x-c').attachShadow({ mode: 'open' }); r.innerHTML = '<div><i>y</i></div>'; r.adoptedStyleSheets = [x]</script>`
  await withBrowser(async (b) => {
    for (const run of [false, true]) {
      const p = await b.newPage(); await p.setContent(page)
      if (run) await p.evaluate(saveScript)
      // 模拟浏览器另存：写出当前 DOM，链接改成完整网址。
      const html = await p.evaluate((u) => { for (const a of document.links) if (!a.getAttribute('href')!.startsWith('http')) a.setAttribute('href', new URL(a.getAttribute('href')!, u).href); return (document.documentElement as any).getHTML({ shadowRoots: [document.querySelector('x-c')!.shadowRoot] }) }, url + 'p') as string
      const ready = await p.evaluate(() => document.documentElement.hasAttribute('data-glowui-ready'))
      const file = join(from, `${run}.html`), dir = join(home, `prep-${run}`); mkdirSync(join(from, `${run}_files`))
      writeFileSync(file, `<!DOCTYPE html>\n<!-- saved from url=(0030)${url}p -->\n<html${ready ? ' data-glowui-ready=""' : ''}>${html}</html>`)
      const notes = await importSaved(file, dir, false), { page: q } = await openStatic(b, readFileSync(join(dir, 'source.html'), 'utf8'), { width: 390, height: 400 }, 1, dir)
      const got = await q.evaluate(() => { const c = (e: Element) => getComputedStyle(e).color; return { b: c(document.querySelector('b')!), i: c(document.querySelector('x-c')!.shadowRoot!.querySelector('i')!), a: [...document.links].map(c), v: document.querySelector('input')!.value } })
      assert.equal(notes.some((n) => n.includes('save-script')), !run, notes.join())
      assert.deepEqual(got.a, ['rgb(1, 1, 1)', 'rgb(0, 0, 238)', 'rgb(2, 2, 2)'])
      if (run) { assert.deepEqual([got.b, got.i, got.v], ['rgb(7, 8, 9)', 'rgb(3, 2, 1)', '内容']); assert.ok(!notes.some((n) => n.includes('画布')), notes.join()) }
      assert.doesNotMatch(readFileSync(join(dir, 'source.html'), 'utf8'), /SECRET|glowui-ready/)
    }
  })
})

test('整页不滚、内容在内部滚动区的页面：能翻屏、能换尺寸核对，滚动区变高也能发现', async () => {
  const rows = Array.from({ length: 6 }, (_, i) => `<section style="height:200px"><h${i + 1}>第${i + 1}段</h${i + 1}><p>内容${i}</p></section>`).join('')
  saveCase({ id: 'app', title: 'app', source: { kind: 'html', path: 'source.html' }, viewport: { width: 390, height: 400, scale: 1 }, locked: [], platform: 'web' })
  // 顶栏 50、内容区 300、底栏 50；旁边还有一个小滚动区，不该被当成主滚动区。
  writeFileSync(join(caseDir('app'), 'source.html'), `<!doctype html><style>*{margin:0}body{height:400px;overflow:hidden;font:16px/24px sans-serif}main{height:300px;overflow-y:auto;scroll-behavior:smooth}header,footer{height:50px;overflow:auto}</style><header>顶栏<div style="height:900px"></div></header><main>${rows}</main><footer>底栏</footer>`)
  plan({ h1: { 'font-weight': '400' }, h3: { 'line-height': '27px', 'font-weight': '500' } })
  const run = await tune('app', { direction: 'type', agent: 'claude', screen: 2 })
  assert.equal(run.status, 'candidate', JSON.stringify([run.error, run.findings, run.rejectedChanges]))
  const prompt = readFileSync(join(home, 'runs/app', run.id, 'request.md'), 'utf8')
  assert.match(prompt, /第3段/); assert.doesNotMatch(prompt, /<h1>/)
  assert.deepEqual([...new Set(run.changes.map((x) => x.property))].sort(), ['font-weight', 'line-height'])
  assert.ok(run.findings.some((f) => /整页约 4 屏/.test(f.message)), JSON.stringify(run.findings))
  const [r] = await fit('app', run.id, [{ width: 500, height: 400 }])
  assert.ok(!r!.findings.some((f) => f.level === 'fail' || f.rule === 'patch-ineffective'), JSON.stringify(r))
  assert.match((await tune('app', { direction: 'type', agent: 'claude', screen: 9 }).then((x) => x.error?.message ?? '', (e) => e.message)), /整页共 4 屏/)
})

test('靠 Date.now() 推进的图表动画会走完；时钟和相对时间每次渲染都一样', async () => {
  const chart = `<!doctype html><h1>标题</h1><p id="clock"></p><p id="ago"></p><p id="deb"></p><canvas id="c" width="100" height="100"></canvas><div style="height:800px"></div><b id="low">低</b><script>
    const g = c.getContext('2d'), t0 = Date.now()
    const draw = () => { const k = Math.min(1, (Date.now() - t0) / 60000 * 60); g.clearRect(0, 0, 100, 100); g.fillRect(0, 100 - 100 * k, 100, 100 * k); if (k < 1) requestAnimationFrame(draw) }; draw()
    const tick = () => { clock.textContent = new Date().toISOString().slice(11, 19); ago.textContent = (Date.now() - ${Date.now() - 3 * 60_000}) / 60000 | 0 }; tick(); setInterval(tick, 1000)
    let last = Date.now(); const wait = () => { if (Date.now() - last >= 80) deb.textContent = '防抖已触发'; else setTimeout(wait, 80) }; setTimeout(wait, 80)
    new IntersectionObserver((e) => { if (e[0].isIntersecting) { const s = Date.now(), f = () => { if (Date.now() - s > 2000) low.textContent = '走完'; else requestAnimationFrame(f) }; f() } }).observe(low)
  </script>`
  extra = chart
  await withBrowser(async (b) => {
    const look = async () => { const p = await openUrl(b, url + 'extra', { width: 390, height: 400 }), r = await p.evaluate(() => ({ text: ['clock', 'ago', 'deb'].map((i) => document.getElementById(i)!.textContent), top: document.querySelector('canvas')!.getContext('2d')!.getImageData(50, 2, 1, 1).data[3], ok: new Date() instanceof Date && new Date(0).getTime() === 0 && typeof Date() === 'string' && new Date().constructor === Date })); await p.context().close(); return r }
    const [a, z] = [await look(), await look()]
    assert.deepEqual(a, z); assert.equal(a.top, 255, '图表没有画完'); assert.equal(a.text[2], '防抖已触发'); assert.ok(a.ok)
  })
  saveCase({ id: 'chart', title: 'chart', source: { kind: 'url', url: url + 'extra' }, viewport: { width: 390, height: 400, scale: 1 }, locked: [], platform: 'web' })
  plan({ b: { 'font-size': '17px' } })
  const run = await tune('chart', { direction: 'type', agent: 'claude', screen: 3 })
  assert.equal(run.status, 'candidate', JSON.stringify([run.error, run.findings]))
  assert.match(readFileSync(join(home, 'runs/chart', run.id, 'request.md'), 'utf8'), /走完/)
})

test('随机图表不受其他脚本执行先后影响；画面仍每次不同时给出提醒', async () => {
  // 统计脚本每次抢先取不同个数的随机数；第二种页面改用加密随机数，固定不了。
  const page = (rand: string) => `<!doctype html><h1>标题</h1><canvas id="c" width="300" height="200"></canvas><script src="/noise.js"></script><script>const g = c.getContext('2d'); for (let i = 0; i < 300; i++) g.fillRect(i, 0, 1, 200 * ${rand})</script>`
  const go = async (id: string, rand: string) => {
    extra = page(rand)
    saveCase({ id, title: id, source: { kind: 'url', url: url + 'extra' }, viewport: { width: 390, height: 400, scale: 1 }, locked: [], platform: 'web' })
    plan({ h1: { 'letter-spacing': '1px' } })
    const run = await tune(id, { direction: 'type', agent: 'claude' })
    assert.equal(run.status, 'candidate', JSON.stringify([run.error, run.findings]))
    return run.findings.some((f) => f.rule === 'restless')
  }
  assert.equal(await go('seeded', 'Math.random()'), false)
  assert.equal(await go('crypto', 'crypto.getRandomValues(new Uint8Array(1))[0] / 255'), true)
})

test('快照的布局不会随尺寸重排时，换尺寸核对说明无法判断，--fix 也不据此撤改动', async () => {
  saveCase({ id: 'fixed', title: 'fixed', source: { kind: 'html', path: 'source.html' }, viewport: { width: 1000, height: 400, scale: 1 }, locked: [], platform: 'web' })
  // 侧栏宽度由脚本写死，超出部分被外壳裁掉，不会出现横向滚动条。
  writeFileSync(join(caseDir('fixed'), 'source.html'), `<!doctype html><style>*{margin:0}body{font:16px/24px sans-serif}#app{overflow:hidden;display:flex}nav{flex:none}main{flex:none;width:600px}</style><div id="app"><nav style="width:350px"></nav><main><h1>Title</h1>${'<p>一段比较长的正文内容，用来占据宽度</p>'.repeat(6)}</main></div>`)
  plan({ h1: { 'font-size': '34px' } })
  const run = await tune('fixed', { direction: 'type', agent: 'claude' })
  assert.equal(run.status, 'candidate', JSON.stringify([run.error, run.findings])); assert.ok(!run.findings.some((f) => f.rule === 'too-wide'))
  const [r] = await fit('fixed', run.id, [{ width: 390, height: 400 }])
  assert.ok(r!.findings.some((f) => f.rule === 'too-wide'), JSON.stringify(r!.findings))
  const fixed = await fitFix('fixed', run.id, [{ width: 390, height: 400 }])
  assert.equal(fixed.status, 'candidate'); assert.equal(fixed.changes.length, 1); assert.ok(fixed.findings.some((f) => /390x400：.*没有核对/.test(f.message)))
})

test('每隔几秒才刷新一次的数字，不会被判为不稳定', async () => {
  // 每次加载的刷新时机不同，停住时间之后还会再刷新一次。
  extra = `<!doctype html><h1>标题</h1><p id="n"></p><script>const f = () => { n.textContent = '份额 ' + Date.now() }; f(); setTimeout(() => { f(); setInterval(f, 3000) }, crypto.getRandomValues(new Uint8Array(1))[0] * 5)</script>`
  saveCase({ id: 'slowtick', title: 'slowtick', source: { kind: 'url', url: url + 'extra' }, viewport: { width: 390, height: 400, scale: 1 }, locked: [], platform: 'web' })
  plan({ h1: { 'font-size': '34px' } })
  const run = await tune('slowtick', { direction: 'type', agent: 'claude' })
  assert.equal(run.status, 'candidate', JSON.stringify([run.error, run.findings]))
})
