// 单页工具走真实的本机接口，只有模型用替身。
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PNG } from 'pngjs'

const home = mkdtempSync(join(tmpdir(), 'glowui-lab-')), bin = join(home, 'bin'), log = join(home, 'calls.log')
const studyRoom=readFileSync(new URL('./fixtures/study-room.html',import.meta.url),'utf8')
const pickupFont=readFileSync(new URL('./fixtures/pickup-font.html',import.meta.url),'utf8')
const favorites=readFileSync(new URL('./fixtures/visit-favorites.html',import.meta.url),'utf8')
const largeFavorites=favorites.replace('@media (max-width: 340px)','main { container-type: inline-size } @container (max-width: 20em)')
const periods=readFileSync(new URL('./fixtures/visit-periods.html',import.meta.url),'utf8')
const readingPeriods=periods.replace('width: 14px; height: 18px','width: 15px; height: 22px')
  .replace('12px/18px','10px/1.1')
  .replace('</style>','main{container-type:inline-size}button:last-child{width:20px}@container (max-width:20em){nav{justify-content:start}}</style>')
const ticket=readFileSync(new URL('./fixtures/ticket-quantities.html',import.meta.url),'utf8')
const compact=ticket.replace('<main>','<main class="compact">')
const edge=compact.replace('column-gap:6.5px','column-gap:8px')
const smallTicket=compact.replace('column-gap:6.5px','column-gap:2px')
  .replace('first-of-type svg { width:16px','first-of-type svg { width:22px')
  .replace('width:14px; height:14px','width:18px; height:14px')
  .replace('max-width:390px','max-width:820px')
const distributed=edge.replace('column-gap:8px','column-gap:8px;width:40px;justify-content:space-between')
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
  const result = text.includes('link-original') ? '<!doctype html><html><body><a aria-label="private-after" href="/link-changed" style="font-size:17px">跟踪</a></body></html>'
    : text.includes('submit-original') ? '<!doctype html><html><body><form action="/private-draft"><button style="font-size:17px">预约</button></form></body></html>'
    : text.includes('limit-original') ? '<!doctype html><html><body><label style="font-size:17px">备注<textarea id="limit-original" maxlength="6"></textarea></label></body></html>'
    : text.includes('看不到图片的测试') ? 'IMAGE_UNAVAILABLE' : title
    ? JSON.stringify({ changes: [{ ref: title, property: 'font-size', value: text.includes('放大标题') ? '20px' : '18px', reason: '突出标题' }] })
    : text.includes('跨尺寸规范样例') ? '<!doctype html><html lang="zh"><title>订单</title><style>body{margin:0}p{font:16px/24px sans-serif;margin:0}@media(max-width:480px){p{font-size:13px}}@media(prefers-color-scheme:dark){p{padding:9px}}</style><body><p data-design-typography="body">订单</p></body></html>'
    : text.includes('书店圆角样例') ? ${JSON.stringify(readFileSync(new URL('./fixtures/pickup-corners.html',import.meta.url),'utf8'))}
    : text.includes('包裹间距样例') ? ${JSON.stringify(readFileSync(new URL('./fixtures/pickup-spacing.html',import.meta.url),'utf8'))}
    : text.includes('寄存柜按钮样例') ? ${JSON.stringify(readFileSync(new URL('./fixtures/locker-size.html',import.meta.url),'utf8'))}
    : text.includes('票数大字裁切样例') ? ${JSON.stringify(distributed.replace('</style>','@container (max-width:20em){h1{width:36px;white-space:nowrap;overflow:hidden}}</style>'))}
    : text.includes('双排留空票数样例') ? ${JSON.stringify(distributed.replace('</style>','#children div{column-gap:8.5px}#children button{padding:0}#children svg{width:16px;height:16px}</style>'))}
    : text.includes('两端对齐票数样例') ? ${JSON.stringify(distributed)}
    : text.includes('出发日期样例') ? ${JSON.stringify(readFileSync(new URL('./fixtures/train-dates.html',import.meta.url),'utf8'))}
    : text.includes('常用时长优先') ? ${JSON.stringify(favorites)}
    : text.includes('凭证字号配对') ? ${JSON.stringify(readFileSync(new URL('./fixtures/booking-type.html',import.meta.url),'utf8'))}
    : text.includes('取书标题对比度') ? ${JSON.stringify(pickupFont.replace('600 18px/1.5 sans-serif','400 23px/1.5 sans-serif; color: #888').replace('到店取书码','取书凭证'))}
    : text.includes('等距取书码') ? ${JSON.stringify(pickupFont)}
    : text.includes('等距浅色码') ? ${JSON.stringify(pickupFont.replace('17px/1.5','23px/1.5').replace('p { margin:','p { color: #888; margin:'))}
    : text.includes('大字时长优先') ? ${JSON.stringify(largeFavorites)}
    : text.includes('时长居中样例') ? ${JSON.stringify(periods)}
    : text.includes('时长倒序样例') ? ${JSON.stringify(periods.replace('</style>','@media (max-width: 320px) {nav{flex-direction:row-reverse;justify-content:flex-end}}</style>'))}
    : text.includes('时长大字靠左') ? ${JSON.stringify(readingPeriods)}
    : text.includes('时长中间固定') ? ${JSON.stringify(readingPeriods.replace('</style>','button:nth-child(2){box-sizing:border-box}</style>'))}
    : text.includes('七日预约样例') ? ${JSON.stringify(readFileSync(new URL('./fixtures/booking-days.html',import.meta.url),'utf8'))}
    : text.includes('预约大字日期栏') ? ${JSON.stringify(readFileSync(new URL('./fixtures/week-reflow.html',import.meta.url),'utf8'))}
    : text.includes('预约字距日期栏') ? ${JSON.stringify(readFileSync(new URL('./fixtures/week-reflow.html',import.meta.url),'utf8').replace('width: 214px','width: 194px'))}
    : text.includes('临界场次样例') ? ${JSON.stringify(readFileSync(new URL('./fixtures/week-picker.html',import.meta.url),'utf8').replace('width: 14px','width: 14.3125px'))}
    : text.includes('联动场次样例') ? ${JSON.stringify(readFileSync(new URL('./fixtures/week-picker.html',import.meta.url),'utf8').replace('width: 14px','width: 14.25px'))}
    : text.includes('整周场次样例') ? ${JSON.stringify(readFileSync(new URL('./fixtures/week-picker.html',import.meta.url),'utf8'))}
    : text.includes('每周课程样例') ? ${JSON.stringify(readFileSync(new URL('./fixtures/class-days.html',import.meta.url),'utf8'))}
    : text.includes('靠左预约样例') ? ${JSON.stringify(readFileSync(new URL('./fixtures/booking-days.html',import.meta.url),'utf8').replace('justify-content: center','justify-content: start'))}
    : text.includes('锁定票数样例') ? ${JSON.stringify(smallTicket)}
    : text.includes('小图标票数样例') ? ${JSON.stringify(edge.replace('width:14px; height:14px','width:13px; height:14px'))}
    : text.includes('固定票数样例') ? ${JSON.stringify(edge.replace('</style>','@container (max-width:20em){.compact section:first-of-type button{width:14px}}</style>'))}
    : text.includes('临界票数样例') ? ${JSON.stringify(edge)}
    : text.includes('紧凑票数样例') ? ${JSON.stringify(compact)}
    : text.includes('票数按钮样例') ? ${JSON.stringify(ticket)}
    : text.includes('练习室间距样例') ? ${JSON.stringify(readFileSync(new URL('./fixtures/booking-gap.html',import.meta.url),'utf8'))}
    : text.includes('共享留白受限') ? ${JSON.stringify(studyRoom.replace('<main>','<main class="padded shared guard">'))}
    : text.includes('共享留白自习室') ? ${JSON.stringify(studyRoom.replace('<main>','<main class="padded shared">'))}
    : text.includes('留白栏自习室') ? ${JSON.stringify(studyRoom.replace('<main>','<main class="padded">'))}
    : text.includes('固定栏自习室') ? ${JSON.stringify(studyRoom.replace('<main>','<main class="fixed">'))}
    : text.includes('弹性栏自习室') ? ${JSON.stringify(studyRoom)}
    : text.includes('固定宽度日期栏') ? ${JSON.stringify(readFileSync(new URL('./fixtures/booking-gap.html',import.meta.url),'utf8').replace('</style>','@media(max-width:350px){#days{width:40px;overflow:hidden}}@container(max-width:12em){#days{width:40px;overflow:hidden}}</style>'))}
    : text.includes('规范修正样例') ? '<!doctype html><html lang="zh"><title>订单</title><style>body{margin:0}p{font:14px/24px sans-serif;margin:0;padding:11px 8px;color:#333}p+p:not(:last-child){font-size:13px}</style><body><p data-design-typography="body">订单</p><p data-design-typography="amount">金额</p></body></html>'
    : text.includes('取件两项联动') ? '<!doctype html><html lang="zh"><title>取货</title><style>body{margin:0}button{display:flex;box-sizing:border-box;width:136px;padding:13px;border:0;border-radius:5px;color:white;background:#18345c}span{overflow:hidden;white-space:nowrap;font:17.25px/1.5 monospace}@media(max-width:350px){button{width:220px}}@media(width:360px){button{width:108px}}@media(prefers-color-scheme:dark){body{background:#121923}}</style><body><button id="pickup"><span>1234567890</span></button></body></html>'
    : text.includes('取件字号试算') ? '<!doctype html><html lang="zh"><title>取件</title><style>body{margin:16px;background:white;color:black}p{font:15.25px/1.5 monospace;white-space:nowrap;overflow:hidden}@media(max-width:350px){p{width:186px}}@media(prefers-color-scheme:dark){body{background:black;color:white}}</style><body><p>1234567890</p></body></html>'
    : text.includes('预约下拉框试算') ? '<!doctype html><html lang="zh"><title>选择时间</title><style>body{margin:0}select{width:136px;border:0;font:16px/1.5 monospace;padding:14px;background:white;color:black}</style><body><select aria-label="预约日期"><option>2027-01-01</option><option>2027-01-02</option></select></body></html>'
    : text.includes('预约按钮试算') ? '<!doctype html><html lang="zh"><title>预约</title><style>body{margin:0}button{display:flex;width:126px;background:#222;color:white;padding:14px;border:0;border-radius:5px;font:16px/1.5 monospace}span{white-space:nowrap;overflow:hidden}@media(max-width:350px){button{width:118px}}</style><body><button><span>2027-01-01</span></button></body></html>'
    : text.includes('跟随文字色的底色') ? '<!doctype html><html lang="zh"><title>取号</title><style>p{font:24.25px/1.5 monospace;white-space:nowrap;overflow:hidden;width:147px;color:#888;background:white}span{position:absolute;top:130px;left:10px;background:currentColor}b{font:22px/1.5 sans-serif;color:#080808}</style><body><p>1234567890<span><b>取号中</b></span></p></body></html>'
    : text.includes('取号三项试色') ? '<!doctype html><html lang="zh"><title>取号</title><style>button{display:flex;box-sizing:border-box;width:160px;padding:13px;background:white;border:0}span{font:24.25px/1.5 monospace;white-space:nowrap;overflow:hidden;color:#888}</style><body><button><span>1234567890</span></button></body></html>'
    : text.includes('取件背景试算') ? '<!doctype html><html lang="zh"><title>取件</title><style>button{display:flex;gap:10px;padding:12px;background:#fcfcfc;border:0;font:16px/24px sans-serif}span{color:#747474}b{color:white;background:#222}@media(max-width:350px){span{color:#777}}</style><body><button id="receipt-action"><span id="receipt-label">取件详情</span><b>3</b></button></body></html>'
    : text.includes('取号加选文字色') ? '<!doctype html><html lang="zh"><title>取号</title><style>p{font:24.25px/1.5 monospace;white-space:nowrap;overflow:hidden;width:147px;color:#888;background:white}@media(max-width:350px){p{width:288px;background:#f8f8f8}}@media(prefers-color-scheme:dark){p{background:black}}div{position:absolute;top:180px;font:22px/1.5 sans-serif;color:#888;background:#f8f8f8}aside{position:absolute;top:260px;font:22px/1.5 sans-serif;color:#777}</style><body><p>1234567890</p><div>请凭号码取件</div><aside>其他提示</aside></body></html>'
    : text.includes('取号页面主题') ? '<!doctype html><html lang="zh" data-theme="dark"><title>取号</title><style>p{font:24.25px/1.5 monospace;white-space:nowrap;overflow:hidden;width:147px;color:#888;background:#f8f8f8}html[data-theme=dark] p{background:black}</style><body><p>1234567890</p></body></html>'
    : text.includes('字号试色联动') ? '<!doctype html><html lang="zh"><title>取号</title><style>p{font:24.25px/1.5 monospace;white-space:nowrap;overflow:hidden;width:147px;color:#888;background:white}@media(max-width:350px){p{width:288px;background:#f8f8f8}}@media(prefers-color-scheme:dark){p{background:black}}@media(width:360px){p{background:#f8f8f8}}</style><body><p>1234567890</p></body></html>'
    : text.includes('弱对比度试算') ? '<!doctype html><html lang="zh"><title>取号</title><style>p{font:24.25px/1.5 monospace;white-space:nowrap;overflow:hidden;width:147px;color:#888;background:white}</style><body><p>1234567890</p></body></html>'
    : text.includes('取货码阅读样例') ? '<!doctype html><html lang="zh"><title>取货</title><style>body{margin:16px;background:white;color:black}p{font:14px/1.5 monospace;white-space:nowrap;overflow:hidden}@media(max-width:350px){p{width:180px}}@media(width:360px){p{width:108px}}@media(prefers-color-scheme:dark){body{background:black;color:white}}</style><body><h1>取货码</h1><p data-design-typography="body">1234567890</p></body></html>'
    : text.includes('主题标记测试') ? '<!doctype html><html lang="zh" class="light"><title>自提</title><style>p{color:#727272;font:16px/24px sans-serif}'+(text.includes('缺图测试')?'.dark body{background:#121212 url(missing-night.png)}':'')+'</style><body><p>请在 18 点前取货</p></body></html>'
    : text.includes('窄屏主题取件样例') ? '<!doctype html><html lang="zh" data-theme="light"><title>取货</title><style>body{background:white}p{font:16px/24px sans-serif;color:#727272}html[data-theme=dark] body{background:#121212}@media(max-width:420px){html[data-theme=dark] body{background:#1f1f1f}}@media(max-width:350px){html[data-theme=dark] body{background:#222}}</style><body><p>请在 18 点前取货</p></body></html>'
    : text.includes('取件主题交叉样例') ? '<!doctype html><html lang="zh" data-theme="light"><title>取货</title><style>body{margin:16px;background:white;color:black}p{font:14px/1.5 monospace;white-space:nowrap;overflow:hidden}html[data-theme=dark] body{background:#121212;color:white}@media(max-width:350px){html[data-theme=dark] p{width:180px}}</style><body><h1>取货码</h1><p data-design-typography="body">1234567890</p></body></html>'
    : text.includes('手动主题订单') ? '<!doctype html><html lang="zh" data-theme="dark"><title>自提</title><style>body{background:white}p{color:#727272;font:16px/24px sans-serif}html[data-theme=dark] body{background:#121212}</style><body><p>请在 18 点前取货</p></body></html>'
    : text.includes('分主题徽标') ? '<!doctype html><html lang="zh"><title>自提</title><style>body{background:white}p{color:#727272;font:16px/24px sans-serif}span{background:currentColor}b{color:white;font-weight:400}@media(prefers-color-scheme:dark){body{background:#121212}}</style><body><p>请取货 <span><b>今日</b></span></p></body></html>'
    : text.includes('试色复核样例') ? '<!doctype html><html lang="zh"><title>自提</title><style>body{margin:0;padding:16px;background:#fff}p{color:#727272;font:16px/24px sans-serif}@media(prefers-color-scheme:dark){body{background:#000}p{color:#eee}}@media(prefers-color-scheme:dark) and (min-width:360px){body{background:#040404}}@media(prefers-color-scheme:dark) and (min-width:600px){body{background:#121212}}</style><body><p>请在 18 点前取货</p></body></html>'
    : text.includes('固定宽度样例') ? '<!doctype html><html lang="zh"><title>订单</title><body style="width:680px"><h1>订单</h1><style>button{width:44px;height:44px;margin:12px}button:focus-visible{outline:none}</style><button></button><button></button><footer style="margin-top:1300px"><button></button></footer></body></html>'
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
  let res = await send(name, body)
  for (;;) {
    const out = await res.json() as any
    assert.equal(res.status, 200, out.error)
    if (!out?.later) return out
    res = await fetch(s.url + 'api/result?n=' + out.later)
  }
}
const png = (value: number) => {
  const p = new PNG({ width: 4, height: 4 })
  p.data.fill(value)
  return { name: '订单.png', data: PNG.sync.write(p).toString('base64') }
}
const image = png(255), brief = { kind: 'brief', title: '订单', size: '390x844', brief: '做一个订单页面', reference: image }
const calls = () => !existsSync(log) ? [] : readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l))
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
  assert.ok(initial.findings.some(f => f.rule === 'focus-invisible' && f.level === 'warn'))
  assert.match(calls().at(-1).text, /固定宽度样例[\s\S]*布局草图[\s\S]*深色模式[\s\S]*prefers-reduced-motion/)
  assert.match(calls().at(-1).text, /aria-describedby.*校验失败.*aria-invalid.*aria-errormessage/)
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
      assert.equal(await page.getByLabel('附上改动清单').count(),0)
      const open = page.locator('#fits [data-size="390x844-dark"]').getByRole('button', { name: /查看位置.*按钮/ })
      await open.press('Enter')
      const dialog = page.getByRole('dialog', { name: '问题位置' })
      await dialog.locator('i').waitFor()
      assert.match(await dialog.innerText(), /截图中无法标出的位置.*footer/)
      assert.match(await dialog.locator('img').getAttribute('src') ?? '', /390x844-dark/)
      assert.match(await dialog.ariaSnapshot(), /关闭[\s\S]*上一处[\s\S]*跳到截图中的位置[\s\S]*下一处/)
      const close=dialog.getByRole('button',{name:'关闭'})
      assert.ok(await close.evaluate(el=>el===document.activeElement))
      await page.keyboard.press('Tab')
      assert.ok(await dialog.getByRole('button',{name:'上一处'}).evaluate(el=>el===document.activeElement))
      await page.keyboard.press('Tab')
      const jump=dialog.getByRole('combobox',{name:'跳到截图中的位置'})
      assert.ok(await jump.evaluate(el=>el===document.activeElement))
      assert.equal(await jump.locator('option').count(),2)
      const first = await dialog.locator('i').boundingBox()
      await dialog.getByRole('button', { name: '下一处' }).press('Space')
      const second = await dialog.locator('i').boundingBox()
      assert.ok(first && second && second.x > first.x + first.width)
      assert.equal(await dialog.evaluate(d => d.scrollWidth <= d.clientWidth), true)
      await page.keyboard.press('Escape')
      assert.ok(await open.evaluate(b => b === document.activeElement))
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390)
    } finally { await page.context().close() }
  })
  assert.deepEqual(loadRun(id, run), initial)
  assert.equal(calls().length, count)
})

test('设计规范保存在单页私有记录，换版、移除和过期操作不会改动历史方案', async () => {
  const design = '品牌色 #205F48\n\n正文使用思源黑体'
  const { id } = await post('create', { ...brief, design })
  const body = { id, agent: 'claude' }, file = join(caseDir(id), 'DESIGN.md')
  const initial = (await state(id)).selected.design
  assert.equal(initial.text, design)
  assert.equal(readFileSync(file, 'utf8'), design)
  assert.match(initial.sha, /^[a-f0-9]{64}$/)
  assert.ok(!JSON.stringify((await state()).records).includes('思源黑体'))
  const { made } = await post('design', { ...body, designSha: initial.sha })
  assert.equal(loadRun(id, made[0]).designSha, initial.sha)
  assert.ok(calls().at(-1).text.includes(design))
  const next = '主按钮 #E26A25'
  await post('saveDesign', { id, design: next, designSha: initial.sha })
  const updated = (await state(id)).selected
  assert.notEqual(updated.design.sha, initial.sha)
  assert.equal(updated.runs[0].designSha, initial.sha)
  const before = calls().length
  for (const action of ['saveDesign', 'design']) {
    const res = await send(action, { ...body, designSha: initial.sha, design: '过期内容' })
    assert.equal(res.status, 400)
    assert.match((await res.json() as any).error, /规范已更新/)
  }
  assert.equal(calls().length, before)
  assert.equal(readFileSync(file, 'utf8'), next)
  await post('saveDesign', { id, design: '', designSha: updated.design.sha })
  assert.ok(!existsSync(file))
  assert.equal((await state(id)).selected.design.sha, null)
  assert.equal(loadRun(id, made[0]).designSha, initial.sha)
})

test('设计规范拒绝超长和二进制内容，不能改仓库案例或通过文件链接写到别处', async () => {
  for (const design of [42, 'x'.repeat(50001), 'a\0b']) assert.equal((await send('create', { ...brief, design })).status, 400)
  const { id } = await post('create', brief)
  const c = loadCase(id)
  saveCase({ ...c, id: 'public-brief' })
  const save = (id: string) => send('saveDesign', { id, design: '品牌色 #205F48', designSha: null })
  assert.equal((await save('public-brief')).status, 400)
  const path = join(caseDir(id), 'brief.md')
  symlinkSync(path, join(caseDir(id), 'DESIGN.md'))
  assert.equal((await save(id)).status, 400)
  assert.equal(readFileSync(path, 'utf8'), brief.brief)
})

test('网页导入设计规范、预览色值，未保存时阻止出稿并保留输入，换版后提示旧方案', async () => {
  const { withBrowser } = await import('../src/browser.ts')
  await withBrowser(async (browser) => {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
    page.setDefaultTimeout(10000)
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    try {
      await page.goto(s.url + '?tool=brief')
      await page.fill('#title', '导入设计规范')
      await page.fill('#want', '做一个订单页面')
      await page.click('#newDesign summary')
      const spec = '---\nname: Orders\ncolors:\n  primary: "#205f48"\n---\n# 订单\n主按钮 #205F48，背景 #FFF'
      const upload = page.locator('#newDesign input')
      await upload.setInputFiles({ name: 'DESIGN.md', mimeType: 'text/markdown', buffer: Buffer.from([255, 254]) })
      await page.locator('#newDesign [role=alert]').getByText(/UTF-8/).waitFor()
      await upload.setInputFiles({ name: 'DESIGN.md', mimeType: 'text/markdown', buffer: Buffer.from(spec) })
      await page.locator('#newDesign .palette span').last().waitFor()
      assert.deepEqual(await page.locator('#newDesign .palette span').allTextContents(), ['#205F48','#FFF'])
      assert.equal(await page.locator('#newDesign [role=alert]').textContent(), '')
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
      await page.click('#create button[type=submit]')
      await page.click('#caseDesign summary')
      assert.equal(await page.inputValue('#caseDesignText'), spec)
      await page.locator('#caseDesign .issue').getByText(/typography/).waitFor()
      await page.selectOption('#agent', 'claude')
      await page.click('#make')
      await page.locator('#runDesign').getByText(/与当前版本一致/).waitFor()
      const audit = page.locator('#findings .design-audit')
      await audit.locator(':scope > summary').click()
      const discrepancy = audit.locator('[data-status=review] .sample').filter({hasText:'文字颜色'})
      assert.match(await discrepancy.innerText(), /#000000.*#205F48/s)
      await discrepancy.getByRole('button', {name:/查看位置/}).press('Enter')
      await page.locator('#issueDialog[open] #issueFrame img').waitFor()
      assert.match(await page.locator('#issueMessage').innerText(), /文字颜色/)
      await page.keyboard.press('Escape')
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
      const count = calls().length
      await page.fill('#caseDesignText', '主按钮 #FF6633')
      await page.click('#make')
      await page.locator('#status').getByText(/先保存或撤销/).waitFor()
      assert.equal(calls().length, count)
      const id = await page.locator('#records [aria-pressed=true]').getAttribute('data-id')
      writeFileSync(join(caseDir(id!), 'DESIGN.md'), '主按钮 #12674E')
      await page.getByRole('button', { name: '放弃修改并载入新版' }).waitFor()
      assert.equal(await page.inputValue('#caseDesignText'), '主按钮 #FF6633')
      await page.getByRole('button', { name: '放弃修改并载入新版' }).click()
      assert.equal(await page.inputValue('#caseDesignText'), '主按钮 #12674E')
      await page.fill('#caseDesignText', '主按钮 #085C74')
      await page.getByRole('button', { name: '保存规范' }).click()
      await page.locator('#caseDesign [role=status]').getByText(/已保存/).waitFor()
      await page.locator('#runDesign').getByText(/当前规范已变更/).waitFor()
      assert.match(await discrepancy.innerText(), /#205F48/)
      await page.click('#use')
      await page.click('#start')
      await page.locator('#runDesign').getByText(/与当前版本一致/).waitFor()
      assert.match(calls().at(-1).text, /主按钮 #085C74/)
      assert.match(await audit.textContent() ?? '', /仅有文字说明时请人工核对/)
      assert.deepEqual(errors, [])
    } finally { await page.close() }
  })
})

const repairSpec = '---\nname: Orders\ntypography:\n  body:\n    fontSize: 16px\n  amount:\n    fontSize: 14px\nspacing:\n  base: 8px\n  extra: 12px\n---\n# 订单'
test('跨尺寸规范验收沿用旧稿规范，分开检查宽窄屏与深色，定位到对应截图',async()=>{
  const {id} = await post('create',{...brief,title:'多尺寸规范',size:'820x1180',design:repairSpec+'\n不应公开的说明'})
  const {made:[run]} = await post('design',{id,agent:'claude',concepts:['跨尺寸规范样例']})
  const initial = loadRun(id,run), count = calls().length
  assert.equal(initial.designAudit!.review,0)
  writeFileSync(join(caseDir(id),'DESIGN.md'),repairSpec.replace('16px','13px'))
  await post('fit',{id,run,sizes:['390x844','820x1180']})
  await post('fit',{id,run,sizes:['390x844'],dark:true})
  const fits = (await state(id)).selected.runs[0].fits
  const find = (key:string) => fits.find((f:any)=>f.key===key)
  assert.equal(find('390x844').designAudit.review,1)
  assert.equal(find('820x1180').designAudit.review,0)
  assert.equal(find('390x844-dark').designAudit.review,2)
  assert.equal(find('390x844-dark').verdict,'通过')
  assert.equal(find('390x844-dark').designAudit.rows.find((r:any)=>r.label==='内边距').recommendation.value,'8px')
  assert.doesNotMatch(JSON.stringify(fits),/不应公开/)
  assert.deepEqual(loadRun(id,run),initial)
  const {withBrowser} = await import('../src/browser.ts')
  await withBrowser(async b=>{
    const page=await b.newPage({viewport:{width:375,height:812}})
    page.setDefaultTimeout(7000)
    try {
      await page.goto(s.url)
      await page.locator('#records [data-id="'+id+'"]').click()
      const narrow=page.locator('#fits [data-size="390x844-dark"]')
      await narrow.locator(':scope > summary').getByText(/规范待核对 2/).waitFor()
      const audit=narrow.locator('.design-audit')
      await audit.locator(':scope > summary').click()
      assert.equal(await audit.getByRole('checkbox').count(),0)
      assert.match(await audit.innerText(),/规范 16px/)
      assert.match(await audit.innerText(),/推荐 8px/)
      assert.ok(await page.locator('#fits .design-audit').first().evaluate(el=>el.scrollWidth<=el.clientWidth))
      await audit.getByRole('button',{name:/查看位置.*字号/}).click()
      const dialog=page.getByRole('dialog',{name:'问题位置'})
      await dialog.locator('i').waitFor()
      assert.match(await dialog.locator('img').getAttribute('src') ?? '',/390x844-dark/)
    } finally { await page.close() }
  })
  const {saveReport} = await import('../src/report.ts')
  const offline = readFileSync(saveReport(loadCase(id),initial,true),'utf8')
  assert.match(offline,/规范待核对 2/)
  assert.match(offline,/body · 字号[^<]*13px[^<]*16px/)
  assert.doesNotMatch(offline,/不应公开/)
  const copy=join(runDir(id,run),'DESIGN.md')
  writeFileSync(copy,repairSpec.replace('16px','13px'))
  await post('fit',{id,run,sizes:['390x844']})
  const unavailable = (await state(id)).selected.runs[0].fits.find((x:any)=>x.key==='390x844')
  assert.ok(unavailable.shots)
  assert.match(unavailable.designAudit.note,/出稿时的规范/)
  assert.equal(unavailable.designAudit.rows.length,0)
  rmSync(copy)
  writeFileSync(join(caseDir(id),'DESIGN.md'),repairSpec+'\n不应公开的说明')
  await post('fit',{id,run,sizes:['390x844']})
  const restored = (await state(id)).selected.runs[0].fits.find((x:any)=>x.key==='390x844')
  assert.equal(restored.designAudit.review,1)
  assert.equal(calls().length,count)
})

test('勾选偏差修正初稿，保留同样式的其他角色、未选边距和旧方案，不调用 AI', async () => {
  const {id} = await post('create',{...brief,design:repairSpec})
  const {made:[run]} = await post('design',{id,agent:'claude',concepts:['规范修正样例']})
  const count = calls().length, src = join(runDir(id,run),'candidate.html'), original = readFileSync(src,'utf8')
  const rows = loadRun(id,run).designAudit!.rows
  const size = rows.findIndex(x=>x.label==='body · 字号'), padding = rows.findIndex(x=>x.label==='内边距（上下）' && x.status==='review')
  assert.ok(size>=0 && padding>=0)
  const choice = {index:size,value:'16px'}
  for (const picks of [[],[choice,choice],[{index:-1,value:'16px'}],[{index:size,value:'99px'}],[{index:size,value:'16px;display:none'}],[{index:padding}],[{index:rows.findIndex(x=>x.status==='match'),value:'8px'}]]) {
    assert.equal((await send('repairDesign',{id,run,picks})).status,400)
  }
  await post('rules',{id,lock:'p:first-child'})
  const repair = {id,run,picks:[choice,{index:padding,value:'12px'}]}
  assert.match((await (await send('repairDesign',repair)).json() as any).error,/锁定/)
  assert.match((await (await send('previewDesign',repair)).json() as any).error,/锁定/)
  await post('rules',{id,lock:''})
  const files = readdirSync(runsDir(id))
  const preview = await post('previewDesign',repair)
  assert.equal(preview.review,0)
  assert.equal(preview.width,390)
  assert.ok(preview.boxes.length)
  assert.deepEqual(readdirSync(runsDir(id)),files)
  assert.equal(readFileSync(src,'utf8'),original)
  assert.equal((await send('previewDesign',{id,run,picks:[{index:size,value:'99px'}]})).status,400)
  const fixed = (await post('repairDesign',repair)).run, result = loadRun(id,fixed)
  assert.deepEqual(Buffer.from(preview.png,'base64'),readFileSync(join(runDir(id,fixed),'after.png')))
  assert.equal(result.parent,run)
  assert.equal(result.status,'candidate')
  assert.equal(result.designAudit!.review,0)
  assert.ok(result.designAudit!.rows.some(x=>x.label==='amount · 字号' && x.actual==='14px'))
  assert.ok(result.designAudit!.rows.some(x=>x.label==='内边距（左右）' && x.actual==='8px'))
  assert.ok(result.designAudit!.rows.some(x=>x.label==='内边距（上下）' && x.actual==='12px' && x.count===2))
  assert.equal(readFileSync(src,'utf8'),original)
  assert.ok(!existsSync(join(caseDir(id),'baseline.html')))
  await post('accept',{id,run:fixed})
  assert.equal(readFileSync(join(caseDir(id),'baseline.html'),'utf8'),readFileSync(join(runDir(id,fixed),'candidate.html'),'utf8'))
  const partial = (await post('repairDesign',{id,run,picks:[choice]})).run
  const left = loadRun(id,partial).designAudit!
  assert.equal(left.review,2)
  const again = (await post('repairDesign',{id,run:partial,picks:[{index:left.rows.findIndex(x=>x.status==='review'),value:'8px'}]})).run
  assert.equal(loadRun(id,again).designAudit!.review,0)
  assert.equal(loadRun(id,again).parent,partial)
  writeFileSync(src,original.replace('color:#333','color:red'))
  assert.match((await (await send('repairDesign',repair)).json() as any).error,/当前画面与方案截图不同/)
  writeFileSync(src,original)
  writeFileSync(join(caseDir(id),'DESIGN.md'),repairSpec+'\n已换版')
  assert.match((await (await send('repairDesign',repair)).json() as any).error,/规范已更新/)
  assert.match((await (await send('previewDesign',repair)).json() as any).error,/规范已更新/)
  assert.equal(calls().length,count)
})

test('整页修正沿用重写前的基线和内容检查，不能把重写变为新初稿', async () => {
  const {id} = await post('create',{...brief,design:repairSpec})
  const body = {id,agent:'claude'}
  const {made:[draft]} = await post('design',{...body,concepts:['规范修正样例']})
  await post('accept',{id,run:draft})
  const {made:[run]} = await post('tune',{...body,directions:['type'],mode:'html',notes:'规范修正样例'})
  const parent = loadRun(id,run)
  const index = parent.designAudit!.rows.findIndex(x=>x.label==='body · 字号')
  const args = {id,run,picks:[{index,value:'16px'}]}
  const preview = await post('previewDesign',args)
  await post('fit',{id,run,sizes:['360x780']})
  const phone=await post('previewDesign',{...args,size:'360x780'})
  assert.equal(phone.width,360)
  assert.equal(phone.review,2)
  const fixed = (await post('repairDesign',args)).run
  assert.deepEqual(Buffer.from(preview.png,'base64'),readFileSync(join(runDir(id,fixed),'after.png')))
  const result = loadRun(id,fixed)
  assert.equal(result.mode,'html')
  assert.equal(result.kind,'tune')
  assert.equal(result.baselineSha,parent.baselineSha)
  assert.ok(existsSync(join(runDir(id,fixed),'before.png')))
  assert.equal(result.designAudit!.review,2)
  await post('fit',{id,run:fixed,sizes:['360x780']})
  assert.deepEqual(Buffer.from(phone.png,'base64'),readFileSync(join(runDir(id,fixed),'fit','360x780','after.png')))
  const [narrow]=(await state(id)).selected.runs.find((x:any)=>x.id===fixed).fits
  assert.equal(narrow.designAudit.review,2)
  assert.ok(narrow.shots)
  assert.equal(narrow.fix,false)
  const spacing = result.designAudit!.rows.findIndex(x=>x.label==='内边距（上下）')
  const twice = (await post('repairDesign',{id,run:fixed,picks:[{index:spacing,value:'12px'}]})).run
  const amended = loadRun(id,twice)
  assert.ok(amended.designRepair!.properties!.includes('font-size'))
  assert.ok(amended.designRepair!.properties!.includes('padding-top'))
  await post('fit',{id,run:twice,sizes:['360x780']})
  const [recheck]=(await state(id)).selected.runs.find((x:any)=>x.id===twice).fits
  assert.equal(recheck.designAudit.review,0)
  assert.ok(!recheck.findings.some((f:any)=>f.rule==='off-direction'))
  assert.equal((await send('accept',{id,run:fixed})).status,400)
})

test('手机上勾选多组偏差自动预览推荐值，允许清空和改选，修正后直接查看复查结果', async () => {
  const {withBrowser} = await import('../src/browser.ts')
  const {id} = await post('create',{...brief,title:'手机规范修正',design:repairSpec})
  await post('design',{id,agent:'claude',concepts:['规范修正样例']})
  const count = calls().length
  await withBrowser(async b=>{
    const page = await b.newPage({viewport:{width:320,height:780},colorScheme:'dark'})
    page.setDefaultTimeout(10000)
    const errors:string[] = []
    page.on('pageerror',e=>errors.push(e.message))
    try {
      await page.goto(s.url)
      await page.getByRole('button',{name:/手机规范修正/}).click()
      const panel = page.locator('.design-audit')
      await panel.locator(':scope > summary').click()
      const fix = panel.getByRole('button',{name:'修正并复查'})
      assert.ok(await fix.isDisabled())
      await panel.getByRole('checkbox',{name:/字号/}).press('Space')
      assert.ok(await fix.isEnabled())
      const spacing = panel.getByRole('checkbox',{name:/内边距/})
      assert.match(await panel.innerText(),/推荐 12px（最接近实测值）/)
      assert.equal(await spacing.isChecked(),false)
      await spacing.check()
      const menu = panel.getByRole('combobox',{name:/内边距/})
      assert.equal(await menu.inputValue(),'12px')
      assert.ok(await fix.isEnabled())
      assert.match(await panel.innerText(),/已选 3 处/)
      const preview = panel.locator('.repair-preview')
      await preview.getByText(/预计待核对 3 → 0/).waitFor()
      assert.equal(await page.locator('#choices button').count(),1)
      assert.equal(await preview.locator('img').count(),2)
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
      await preview.getByRole('button',{name:'整屏对照'}).press('Enter')
      const proof = page.getByRole('dialog',{name:'修正前后对照'})
      await proof.getByRole('slider').press('ArrowRight')
      assert.equal(await proof.getByRole('slider').inputValue(),'51')
      await page.keyboard.press('Escape')
      await menu.selectOption('')
      assert.ok(await fix.isDisabled())
      assert.ok(await preview.isHidden())
      await menu.selectOption('8px')
      await spacing.uncheck()
      await preview.getByText(/预计待核对 3 → 2/).waitFor()
      await panel.getByRole('checkbox',{name:/字号/}).uncheck()
      assert.ok(await preview.isHidden())
      await panel.getByRole('checkbox',{name:/字号/}).check()
      await spacing.check()
      assert.equal(await menu.inputValue(),'8px')
      await fix.press('Enter')
      await panel.getByText(/复查待核对项 3 → 0/).waitFor()
      assert.equal(await page.locator('#choices button').count(),2)
      assert.ok(await panel.getByText('实测 8px',{exact:true}).count())
      assert.equal(await panel.getByText('实测 12px',{exact:true}).count(),0)
      assert.equal(calls().length,count)
      assert.deepEqual(errors,[])
    } finally {await page.close()}
  })
})

test('两档间距同样近时，勾选后等待手选再允许修正', async () => {
  const {withBrowser} = await import('../src/browser.ts')
  const {id} = await post('create',{...brief,title:'等距选择',design:repairSpec.replace('12px','14px')})
  await post('design',{id,agent:'claude',concepts:['规范修正样例']})
  await withBrowser(async b=>{
    const page = await b.newPage()
    page.setDefaultTimeout(10000)
    try {
      await page.goto(s.url)
      await page.getByRole('button',{name:/等距选择/}).click()
      const panel = page.locator('.design-audit')
      await panel.locator(':scope > summary').click()
      await panel.getByRole('checkbox',{name:/内边距/}).check()
      const menu = panel.getByRole('combobox',{name:/内边距/})
      assert.equal(await menu.inputValue(),'')
      assert.ok(await panel.getByRole('button',{name:'修正并复查'}).isDisabled())
      assert.ok(await panel.locator('.repair-preview').isHidden())
      await menu.selectOption('8px')
      await panel.getByText(/预计待核对 3 → 1/).waitFor()
    } finally { await page.close() }
  })
})

test('切换规范值时忽略迟到的预览，失败可重试且不另存', async () => {
  const {withBrowser} = await import('../src/browser.ts')
  const {id} = await post('create',{...brief,title:'切换规范预览',design:repairSpec})
  await post('design',{id,agent:'claude',concepts:['规范修正样例']})
  const count = calls().length
  await withBrowser(async b=>{
    const page = await b.newPage()
    page.setDefaultTimeout(10000)
    const release = Promise.withResolvers<void>()
    const seen:string[] = []
    try {
      await page.route('**/api/previewDesign',async route=>{
        const value = route.request().postDataJSON().picks[0].value
        seen.push(value)
        if (value==='8px') {
          await release.promise
          return route.fulfill({status:400,json:{error:'旧选择的错误'}})
        }
        if (seen.length===2) return route.fulfill({status:400,json:{error:'连接中断'}})
        return route.continue()
      })
      await page.goto(s.url)
      await page.getByRole('button',{name:/切换规范预览/}).click()
      const panel = page.locator('.design-audit')
      await panel.locator(':scope > summary').click()
      await panel.getByRole('checkbox',{name:/内边距/}).check()
      const menu = panel.getByRole('combobox',{name:/内边距/})
      const sent = page.waitForRequest('**/api/previewDesign')
      await menu.selectOption('8px')
      await sent
      await menu.selectOption('12px')
      release.resolve()
      await panel.getByText(/无法预览，连接中断/).waitFor()
      assert.doesNotMatch(await panel.innerText(),/旧选择的错误/)
      await panel.getByRole('button',{name:'重新预览'}).click()
      await panel.getByText(/预计待核对 3 → 1/).waitFor()
      assert.deepEqual(seen,['8px','12px','12px'])
      assert.equal((await state(id)).selected.runs.length,1)
      assert.equal(calls().length,count)
    } finally {release.resolve();await page.close()}
  })
})

test('初稿、确认、微调、接着改、换尺寸和导出', async () => {
  const { id } = await post('create', brief), body = { id, agent: 'claude' }
  const file = join(caseDir(id), 'DESIGN.md')
  writeFileSync(file, '品牌色 #205F48')
  const { made } = await post('design', { ...body, concepts: ['按时间', '按状态'] })
  for (const call of calls().slice(-2)) assert.match(call.text, /品牌色 #205F48/)
  assert.equal(made.length, 2)
  await post('accept', { id, run: made[1] })
  const first = (await post('tune', { ...body, directions: ['type'], screen: 1 })).made[0]
  assert.equal(loadRun(id, first).status, 'candidate')
  assert.match(calls().at(-1).text, /品牌色 #205F48/)
  writeFileSync(file, '品牌色 #215A47')
  const next = (await post('tune', { ...body, directions: ['type'], parent: first, notes: '标题更明显' })).made[0]
  assert.match(calls().at(-1).text, /品牌色 #215A47/)
  assert.doesNotMatch(calls().at(-1).text, /#205F48/)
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
  const pair={...change('color','#333','#111'),themes:{light:'#111',dark:'#EEEEEE'}}
  const other=seed('color',[pair])
  const conflict=await send('merge',{id,picks:[...picks,{run:other,indexes:[0]}]})
  assert.equal(conflict.status,400)
  assert.match(await conflict.text(),/单色.*按主题切换/)
  const line=(await state(id)).selected.runs.find((x:any)=>x.id===other).changes[0]
  assert.deepEqual(line.themes,pair.themes)
  assert.equal(line.selectors,undefined)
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

test('静态网页整页重写时，文字不变也不能换掉链接地址',async ()=>{
  const {id}=await post('create',{kind:'html',title:'跟踪',size:'390x844',file:{name:'a.html',
    data:'<!doctype html><html><body><a aria-label="private-before" aria-description="private-info" href="/link-original" style="font-size:16px">跟踪</a></body></html>'}})
  const {made}=await post('tune',{id,agent:'claude',directions:['type'],mode:'html'})
  const run=loadRun(id,made[0])
  assert.equal(run.status,'rejected')
  assert.ok(run.findings.some(f=>f.rule==='link-changed' && f.level==='fail'))
  assert.ok(run.findings.some(f=>f.rule==='control-name' && f.level==='warn'))
  assert.ok(run.findings.some(f=>f.rule==='control-description' && f.locations?.[0]?.source==='previous'))
  assert.doesNotMatch(JSON.stringify(run.findings),/link-original|\/link-changed|private-before|private-after|private-info/)
})

test('整页重写后按钮改投其他路径会拒绝方案，提示不显示地址',async()=>{
  const {id}=await post('create',{kind:'html',title:'预约',size:'390x844',file:{name:'a.html',
    data:'<!doctype html><html><body><form action="/submit-original"><button style="font-size:16px">预约</button></form></body></html>'}})
  const {made}=await post('tune',{id,agent:'claude',directions:['type'],mode:'html'})
  const run=loadRun(id,made[0])
  assert.equal(run.status,'rejected')
  assert.ok(run.findings.some(f=>f.rule==='form-destination' && f.level==='fail'))
  assert.doesNotMatch(JSON.stringify(run.findings),/submit-original|private-draft/)
})

test('整页改写不能静默缩短备注长度，差异带复查方法',async()=>{
  const {id}=await post('create',{kind:'html',title:'备注',size:'390x844',file:{name:'note.html',
    data:'<!doctype html><html><body><label style="font-size:16px">备注<textarea id="limit-original" maxlength="120"></textarea></label></body></html>'}})
  const {made}=await post('tune',{id,agent:'claude',directions:['type'],mode:'html'})
  const run=loadRun(id,made[0])
  assert.equal(run.status,'rejected')
  assert.ok(run.findings.some(f=>f.rule==='field-length' && f.level==='fail' && f.testHint?.includes('7 个英文字母')))
})

test('确认初稿后直接重写和 OpenUI 都收到案例规范', async () => {
  const { id } = await post('create', brief), body = { id, agent: 'claude' }
  const { made } = await post('design', body)
  await post('accept', { id, run: made[0] })
  writeFileSync(join(caseDir(id), 'DESIGN.md'), '正文使用思源黑体')
  const start = calls().length
  await post('tune', { ...body, directions: ['type'], mode: 'html', via: 'direct,openui' })
  const requests = calls().slice(start)
  assert.equal(requests.length, 2)
  const results = (await state(id)).selected.runs
  assert.equal(results.find((x:any)=>x.kind==='design').designAudit, undefined)
  for (const x of results.filter((x:any)=>x.kind==='tune')) assert.match(x.designAudit.note, /人工核对/)
  for (const call of requests) assert.match(call.text, /正文使用思源黑体/)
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
      const output=page.locator('#runReport')
      await output.getByLabel('附上截图').check()
      await output.getByLabel('附上改动清单').check()
      await output.getByRole('button',{name:'保存离线检查报告'}).click()
      await output.getByText(/已保存到 .*checks-changes-images\.html/).waitFor()
      const checklist=readFileSync(join(runDir(id,parent),'checks-changes-images.html'),'utf8')
      assert.match(checklist,/font-size[\s\S]*16px → 18px[\s\S]*局部对照/)
      assert.doesNotMatch(checklist,/<script/)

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

test('单页工具可以只查布局切换处，按这版初稿读取样式，优先展开失败截图', async () => {
  const { id } = await post('create', brief)
  const r = newRun(id, 'design')
  r.status = 'candidate'
  writeFileSync(join(runDir(id, r.id), 'candidate.html'), readFileSync(new URL('./fixtures/container-orders.html', import.meta.url)))
  saveRun(r)
  const { withBrowser } = await import('../src/browser.ts')
  await withBrowser(async (browser) => {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
    try {
      await page.goto(s.url)
      await page.locator(`#records [data-id="${id}"]`).click()
      await page.locator('#sizes input:checked').uncheck()
      await page.getByLabel('加查窄屏和布局切换处').check()
      await page.locator('#inspect').click()
      const first = page.locator('#fits details').first()
      await first.waitFor()
      assert.equal(await first.getAttribute('data-size'), '639x900')
      assert.match(await first.innerText(), /横向溢出 61px/)
      assert.match(await page.locator('#scanNote').innerText(), /3 个布局切换点.*容器.*638–639、639–640/)
      assert.equal(await page.locator('#fits details').count(), 6)
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390)
    } finally { await page.context().close() }
  })
})

test('加查中途停止时不覆盖旧截图，也不写入未完成的报告', async () => {
  const { id } = await post('create', brief)
  const r = newRun(id, 'design'), dir = runDir(id, r.id)
  r.status = 'candidate'
  writeFileSync(join(dir, 'candidate.html'), '<!doctype html><title>订单</title><main>订单内容</main>')
  saveRun(r)
  const old = join(dir, 'fit', '320x900')
  mkdirSync(old, { recursive: true })
  writeFileSync(join(old, 'after.png'), '上次核对的截图')
  const { fit } = await import('../src/pipeline.ts')
  const sizes = [320, 639, 640, 641].map((width) => ({ width, height: 900 }))
  await assert.rejects(fit(id, r.id, sizes, undefined, (done) => {
    if (done === 3) throw new Error('已停止')
  }), /已停止/)
  assert.equal(readFileSync(join(old, 'after.png'), 'utf8'), '上次核对的截图')
  assert.deepEqual(readdirSync(join(dir, 'fit')), ['320x900'])
})

test('换尺寸微调按元素核对对比度，指出新位置，保留全量计数，只展示三个示例', async () => {
  const data = `<!doctype html><html lang="zh"><title>商品</title><style>
    body{color:#222;background:white}.old{color:#bbb}
    @media (min-width:600px){.new{background:#111;color:#fff}}
    </style><main><h1>商品</h1>
    ${['old', 'new'].map(cls => '<section class="' + cls + '">' + [1,2,3,4].map(i => '<p>商品' + i + '</p>').join('') + '</section>').join('')}</main></html>`
  const { id } = await post('create', { kind: 'html', title: '商品', size: '820x1180', file: { name: 'shop.html', data } })
  const r = newRun(id, 'tune')
  r.status = 'candidate'; r.direction = 'color'
  r.changes = ['old', 'new'].map((name, i) => ({ ref: 'e' + i, property: 'color', value: i ? '#bbb' : '#222',
    from: i ? '#fff' : '#bbb', reason: '测试', selectors: ['.' + name], label: '商品', region: '正文' }))
  saveRun(r)
  await post('fit', { id, run: r.id, sizes: ['390x844','820x1180'] })
  const fits = (await state(id)).selected.runs[0].fits
  const issues = (key: string) => fits.find((x: any) => x.key === key).findings.filter((f: any) => f.message.includes('无障碍问题'))
  assert.deepEqual(issues('820x1180'), [])
  const [f] = issues('390x844')
  assert.match(f.message, /新增 4 处无障碍问题/)
  assert.equal(f.locations.length, 3)
  assert.ok(f.locations.every((p: any) => p.path.includes('section:nth-child(3)') && p.box))
})

test('阅读检查可直接用于原网页和未确认初稿，切换截图和定位，拒绝越界读取和写入', async () => {
  const html = `<!doctype html><html lang="zh"><title>小店</title>
    <style>button{width:112px;padding:0;font:16px/1.4 system-ui;white-space:nowrap;overflow:hidden}</style>
    <main><h1>订单</h1><button>确认收货</button></main></html>`
  const { id } = await post('create', { kind: 'html', title: '订单', size: '390x844', file: { name:'shop.html', data:html } })
  const { withBrowser } = await import('../src/browser.ts')
  await withBrowser(async browser => {
    const page = await browser.newPage({viewport:{width:390,height:844}, colorScheme:'dark'})
    try {
      await page.goto(s.url)
      await page.locator(`#records [data-id="${id}"]`).click()
      const section = page.locator('#nowReading')
      await section.getByRole('button', {name:'检查大字和间距'}).press('Enter')
      await section.getByText(/确认收货.*裁切/).first().waitFor()
      await section.getByRole('button', {name:/查看位置/}).click()
      await page.locator('#issueFrame i').waitFor()
      assert.match(await page.locator('#issueFrame img').getAttribute('src') ?? '', /mode=large/)
      await page.keyboard.press('Escape')
      await section.getByRole('button', {name:'原字号'}).click()
      assert.match(await section.locator('img').getAttribute('src') ?? '', /mode=normal/)
      await section.getByRole('button', {name:'加大间距'}).press('Space')
      assert.equal(await section.locator('.finding.warn').count(), 0)
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390)
    } finally { await page.close() }
  })
  const file = s.url + 'img?id=' + id + '&kind=reading&mode='
  assert.equal((await fetch(file + 'spacing')).status, 200)
  assert.equal((await fetch(file + '../normal')).status, 400)
  assert.equal((await fetch(file + 'normal&run=unknown')).status, 400)
  const draft = await post('create', { ...brief, dark: true })
  const r = newRun(draft.id, 'design')
  r.status = 'candidate'; saveRun(r)
  const dir = runDir(r.case, r.id)
  writeFileSync(join(dir,'candidate.html'), html)
  writeFileSync(join(caseDir(r.case),'baseline.html'), '<main>已经确认的另一个方案</main>')
  await post('reading', { id:r.case, run:r.id })
  const report = (await state(r.case)).selected.runs[0].reading
  assert.equal(report.dark, true)
  assert.match(report.tests[0].findings[0].message, /确认收货/)
  assert.deepEqual(loadRun(r.case,r.id), r)
  const victim = join(dir,'after.png')
  writeFileSync(victim,'保留')
  rmSync(join(dir,'reading','normal.png'))
  symlinkSync(victim,join(dir,'reading','normal.png'))
  assert.equal((await send('report', { id:r.case, run:r.id, images:true })).status, 400)
  assert.equal((await send('report', { id:r.case, run:'../' })).status, 400)
  const saved = await post('report', { id:r.case, run:r.id })
  assert.match(readFileSync(saved.path,'utf8'), /确认收货[\s\S]*--dark/)
  assert.equal((await send('reading', { id:r.case, run:r.id })).status, 400)
  assert.equal(readFileSync(victim,'utf8'), '保留')
})

test('中途停止阅读检查时保留上一次报告和三张图，不改变原始文件', async () => {
  const { reading } = await import('../src/pipeline.ts')
  const html = '<!doctype html><main style="font:16px/1.6 system-ui">订单状态正常</main>'
  const { id } = await post('create', {kind:'html', title:'订单', size:'390x844', file:{name:'demo.html', data:html}})
  const source = loadCase(id).source
  assert.equal(source.kind, 'html')
  const original = readFileSync(join(caseDir(id),source.path),'utf8')
  const report = await reading(id)
  assert.ok(report.tests.every(t => !t.findings.length))
  const output = () => ['normal.png','large.png','spacing.png','report.json'].map(name => readFileSync(join(runsDir(id),'.reading',name)))
  const previous = output()
  await assert.rejects(reading(id, undefined, { size:{width:820,height:1180}, progress(label) {
    if (label.includes('间距')) throw new Error('已停止')
  } }), /已停止/)
  assert.deepEqual(output(), previous)
  assert.equal(readFileSync(join(caseDir(id),source.path),'utf8'),original)
})

test('已有 HTML 案例没有预览图也能检查，文字消失时回原字号截图定位', async () => {
  const id = 'reading-no-preview'
  saveCase({ id, title: '已有网页', platform: 'web', source: { kind:'html', path:'shop.html' }, locked: [], viewport:{width:390,height:640,scale:1} })
  writeFileSync(join(caseDir(id), 'shop.html'), `<!doctype html><style>
    main{container-type:inline-size;font:16px/1.5 system-ui;width:10em}
    @container (min-width:220px){p{display:none}}
    </style><main><h1>订单</h1><p>运费另付</p></main>`)
  const { withBrowser } = await import('../src/browser.ts')
  await withBrowser(async b => {
    const tab = await b.newPage()
    try {
      await tab.goto(s.url)
      await tab.locator(`#records [data-id="${id}"]`).click()
      await tab.getByRole('button', {name:'检查大字和间距'}).click()
      await tab.getByRole('button', {name:/查看原位置.*运费另付/}).click()
      const dialog = tab.getByRole('dialog', {name:'原字号时的位置'})
      await dialog.locator('i').waitFor()
      assert.match(await dialog.locator('img').getAttribute('src') ?? '', /mode=normal/)
      await tab.keyboard.press('Escape')
      await tab.getByLabel('附上截图').check()
      await tab.getByRole('button', {name:'保存原页面检查报告'}).click()
      await tab.getByText(/已保存到 .*checks-images.html/).waitFor()
      const { pathToFileURL } = await import('node:url')
      await tab.goto(pathToFileURL(join(runsDir(id),'.reading','checks-images.html')).href)
      await tab.getByRole('link', {name:/查看原位置/}).click()
      assert.equal(await tab.locator('figure:has(:target) figcaption').textContent(), '原字号')
      await tab.keyboard.press('Enter')
      assert.match(await tab.locator(':target').textContent() ?? '', /查看原位置/)
    } finally { await tab.close() }
  })
})

test('手机上对照 Tab 路径，勾选才展示截图，换文件清空上一次的图，检查不调用模型', async () => {
  const { withBrowser } = await import('../src/browser.ts')
  const count = calls().length
  const file = (outline: string) => ({
    name:'shop.html', mimeType:'text/html',
    buffer:Buffer.from(`<!doctype html><html lang="zh"><title>订单</title><style>button:focus-visible{outline:${outline}}</style>
      <main><button id="private-name">编辑</button><input aria-label="备注" value="private-text"></main></html>`)
  })
  await withBrowser(async browser => {
    const page = await browser.newPage({ viewport:{ width:390, height:844 }, colorScheme:'dark' })
    try {
      await page.goto(s.url)
      await page.click('#compareBtn')
      await page.setInputFiles('#old', file('3px solid green'))
      await page.setInputFiles('#next', file('none'))
      assert.equal(await page.isChecked('#tabPreview'), false)
      const compare = async () => {
        const response = page.waitForResponse(r => r.url().endsWith('/api/compare'))
        await page.click('#check button[type=submit]')
        const data = await (await response).text()
        assert.doesNotMatch(data, /private-|处理失败/)
        await page.locator('.tabWalk[open]').waitFor()
        return data
      }
      assert.doesNotMatch(await compare(), /preview/)
      assert.match(await page.innerText('#report'), /第 1 次按 Tab.*焦点/)
      await page.check('#tabPreview')
      await compare()
      await page.waitForFunction(() => [...document.querySelectorAll<HTMLImageElement>('.tabWalk img')].filter(i => i.naturalWidth > 0).length === 2)
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390)
      await page.setInputFiles('#next', file('2px solid blue'))
      assert.equal(await page.isChecked('#tabPreview'), false)
      assert.equal(await page.locator('#report img').count(), 0)
    } finally { await page.context().close() }
  })
  assert.equal(calls().length, count)
  assert.ok(!readdirSync(home).some(name => name.startsWith('.glowui-')))
})

test('手机上按改后顺序重走订单列表的 Tab 路径，移出项可以直接查看改前位置',async()=>{
  const {withBrowser}=await import('../src/browser.ts')
  const file='test/fixtures/course-bookings.html'
  const current=readFileSync(file,'utf8').replace(/(<li [^]*?<\/li>)(\s*)(<li [^]*?<\/li>)/,'$3$2$1')
    .replace('aria-label="取消陶泥捏塑"','tabindex="-1" aria-label="取消陶泥捏塑"')
  await withBrowser(async browser=>{
    const page=await browser.newPage({viewport:{width:320,height:800}})
    try {
      await page.goto(s.url)
      await page.click('#compareBtn')
      await page.setInputFiles('#old',file)
      await page.setInputFiles('#next',{name:'orders.html',mimeType:'text/html',buffer:Buffer.from(current)})
      await page.check('#checkSize input[value="390x844"]')
      await page.check('#checkVisual')
      await page.click('#check button[type=submit]')
      const table=page.locator('.tabWalk[open]')
      const rows=table.locator('tbody tr')
      await table.waitFor()
      assert.match(await rows.first().innerText(),/Tab 1[\s\S]*Tab 4/)
      const after=table.getByRole('button',{name:'按改后顺序'})
      await after.press('Enter')
      assert.equal(await after.getAttribute('aria-pressed'),'true')
      assert.match(await rows.first().innerText(),/Tab 4[\s\S]*Tab 1/)
      assert.match(await rows.last().innerText(),/Tab 3[\s\S]*已移出路径/)
      const paths=table.getByRole('checkbox',{name:'显示元素路径'})
      assert.equal(await table.locator('code:visible').count(),0)
      await paths.press('Space')
      assert.equal(await table.locator('code:visible').count(),11)
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),320)
      const open=rows.last().getByRole('button',{name:/查看改前位置/})
      await open.press('Enter')
      await page.locator('#issueFrame i').waitFor()
      assert.match(await page.innerText('#issuePath'),/li:nth-of-type\(1\).*button/)
      const original=await page.getAttribute('#issueFrame img','src')
      assert.ok(original?.startsWith('data:image/png'))
      await page.keyboard.press('Escape')
      assert.ok(await open.evaluate(el=>el===document.activeElement))
      await page.locator('button.locate[aria-label*="原为第 4 次"]').first().press('Enter')
      await page.locator('#issueFrame i').waitFor()
      assert.notEqual(await page.getAttribute('#issueFrame img','src'),original)
      await page.keyboard.press('Escape')
      await table.getByRole('button',{name:'按改前顺序'}).press('Space')
      assert.match(await rows.first().innerText(),/Tab 1[\s\S]*Tab 4/)
    } finally {await page.context().close()}
  })
})

test('达到采集上限时从结果区重查，失败保留旧结果，成功更新记录，复查不改变上限',async()=>{
  const {withBrowser}=await import('../src/browser.ts')
  const old='test/fixtures/group-registration.html'
  const cut=readFileSync(old,'utf8').replace('<button ','<button tabindex="-1" ')
  const next={name:'after.html',mimeType:'text/html',buffer:Buffer.from(cut)}
  const count=calls().length
  await withBrowser(async browser=>{
    const page=await browser.newPage({viewport:{width:320,height:820}})
    try {
      await page.goto(s.url)
      await page.click('#compareBtn')
      await page.setInputFiles('#old',old)
      await page.setInputFiles('#next',next)
      await page.check('#checkSize input[value="390x844"]')
      await page.check('#checkVisual')
      await page.click('#check button[type=submit]')
      const scope=page.locator('.tabScope'), extend=scope.getByRole('button',{name:/100 个焦点并重查/})
      await extend.waitFor()
      assert.match(await scope.innerText(),/24 个焦点/)
      assert.match(await page.innerText('#report'),/提交按钮的 tabindex 变为负数/)
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),320)
      await page.route('**/api/compare',route=>route.fulfill({status:400,json:{error:'无法完成本次检查'}}),{times:1})
      await extend.press('Enter')
      await page.getByText('无法完成本次检查',{exact:true}).waitFor()
      assert.equal(await page.inputValue('#tabLimit'),'24')
      assert.match(await page.innerText('#report'),/提交按钮的 tabindex 变为负数/)
      await extend.press('Space')
      await page.locator('#report .finding').filter({hasText:'改前第 27 次'}).waitFor()
      assert.equal(await page.inputValue('#tabLimit'),'100')
      assert.equal(await scope.count(),0)
      assert.ok(await page.locator('#report h2').first().evaluate(el=>document.activeElement===el))
      assert.equal(await page.locator('#report .fileView').count(),1)
      await page.setInputFiles('#next',next)
      assert.match(await page.innerText('#repeatHint'),/100 个焦点/)
      await page.fill('#tabLimit','2')
      await page.click('#check button[type=submit]')
      await extend.waitFor()
      await page.setInputFiles('#next',next)
      await page.click('#repeatCheck')
      await page.locator('.check-delta').waitFor()
      assert.equal(await extend.count(),0)
      assert.match(await scope.innerText(),/复查沿用上次的步数/)
      assert.equal(await page.inputValue('#tabLimit'),'2')
    }finally{await page.context().close()}
  })
  assert.equal(calls().length,count)
})

test('取消长 Tab 路径后，两边都停止上报进度，释放临时文件并可再次比较', async () => {
  const files = [{ name:'buttons.html', data:'<main>' + '<button>打开</button>'.repeat(40) + '</main>' }]
  const task = send('compare', { before:files, after:files, size:'390x844', tabs:40 })
  const start = Date.now()
  while (!s.busy()?.includes('比较键盘路径') && Date.now() - start < 10000) await new Promise(resolve => setTimeout(resolve, 50))
  assert.match(s.busy() ?? '', /比较键盘路径/)
  await post('stop', {})
  assert.match(await (await task).text(), /已停止/)
  assert.equal(s.busy(), null)
  assert.ok(!readdirSync(home).some(name => name.startsWith('.glowui-')))
  const result = await post('compare', { before:[image], after:[image], size:'390x844' })
  assert.equal(result.verdict, '通过')
  assert.equal(result.keyboard, undefined)
})

test('网址检查区分登录、请求频率和服务故障', async t => {
  const { createServer } = await import('node:http')
  const site = createServer((req,res) => {
    res.writeHead(Number(req.url!.slice(1)) || 404, {'content-type':'text/html'})
    res.end('<p>unavailable</p>')
  })
  await new Promise<void>(ok => site.listen(0,'127.0.0.1',ok))
  t.after(() => site.close())
  const base = 'http://127.0.0.1:' + (site.address() as {port:number}).port
  for (const [status, reason] of [[403, /登录/], [429, /429.*请求过多/], [503, /503.*服务器/]] as const) {
    const { id } = await post('create', { kind:'url', url:base + '/' + status, title:'订单', size:'390x844', platform:'web' })
    const res = await send('reading', { id })
    const body = await res.text()
    assert.equal(res.status,400,body)
    assert.match(body,reason)
    if (status !== 403) assert.doesNotMatch(body,/登录/)
  }
})

test('原网页可以在出稿前检查，方向键核对相邻宽度，定位和报告只用原页面截图', async () => {
  const data = readFileSync(new URL('./fixtures/container-orders.html', import.meta.url), 'utf8')
  const { id } = await post('create', {kind:'html',title:'北仓发货',size:'1280x800',scale:1,file:{name:'orders.html',data}})
  const { withBrowser } = await import('../src/browser.ts')
  const count = calls().length
  await withBrowser(async browser => {
    const tab = await browser.newPage({viewport:{width:320,height:850},colorScheme:'dark'})
    try {
      await tab.goto(s.url)
      const select = async () => tab.locator(`#records [data-id="${id}"]`).click()
      await select()
      await tab.locator('#nowPic').waitFor()
      await tab.locator('#nowPic').press('Enter')
      assert.equal(await tab.locator('#nowPic').getAttribute('aria-expanded'),'true')
      await tab.locator('#nowPic').press('Enter')
      await tab.locator('#nowScan').check()
      await tab.locator('#nowInspect').press('Enter')
      const box = tab.locator('#nowFits'), current = box.locator('button[aria-pressed=true]')
      await current.waitFor()
      assert.match(await tab.locator('#nowStatus').innerText(),/7 项，1 项需复核.*638–639/)
      assert.equal(await current.getAttribute('data-size'),'639x900')
      assert.match(await box.innerText(),/横向溢出 61px/)
      await box.getByRole('button',{name:/查看位置/}).press('Enter')
      await tab.locator('#issueFrame i').waitFor()
      assert.match(await tab.locator('#issueFrame img').getAttribute('src') ?? '',/kind=original.*size=639x900/)
      await tab.keyboard.press('Escape')
      for (const [key, width] of [['ArrowLeft',638],['ArrowRight',639],['ArrowRight',640],['End',740],['Home',320]] as const) {
        await current.press(key)
        assert.equal(await current.getAttribute('data-size'),width+'x900')
        assert.equal(await current.evaluate(el => document.activeElement === el), true)
        const src = await box.locator('img').getAttribute('src') ?? ''
        assert.ok(src.endsWith('size='+width+'x900'))
        assert.doesNotMatch(src,/run=/)
      }
      assert.equal(await tab.evaluate(() => document.documentElement.scrollWidth),320)
      await tab.locator('#nowScan').uncheck()
      const sizes = tab.locator('#nowSizes')
      await sizes.getByLabel(/手机/).uncheck()
      await sizes.getByLabel('自定义').check()
      await sizes.getByLabel('宽').fill('639')
      await sizes.getByLabel('高').fill('712')
      await tab.locator('#nowDark').check()
      await tab.locator('#nowInspect').click()
      await box.locator('[data-size="639x712-dark"][aria-pressed=true]').waitFor()
      assert.match(await tab.locator('#nowStatus').innerText(),/另保留 7 项历史结果/)
      await tab.reload()
      await select()
      await box.locator('[data-size="639x712-dark"][aria-pressed=true]').waitFor()
      assert.equal(await box.locator('.widths button').count(),8)
      assert.equal(await tab.getByRole('button',{name:'保存原页面检查报告'}).count(),1)
    } finally { await tab.close() }
  })
  const selected = (await state(id)).selected
  assert.deepEqual(selected.runs,[])
  assert.equal(selected.fits.every((x:any) => x.shots && !x.fix),true)
  assert.equal(calls().length,count)
  const draft = newRun(id,'design')
  draft.status = 'candidate'; saveRun(draft)
  const file = s.url+'img?id='+id+'&kind=original&size='
  assert.equal((await fetch(file+'639x900')).status,200)
  for (const key of ['638x900-dark','639x900&run='+draft.id,'../x','640x900.png']) assert.equal((await fetch(file+key)).status,400)
  assert.equal((await fetch(s.url+'img?id='+id+'&kind=after&run='+draft.id+'&size=639x900')).status,400)
  assert.equal((await send('fitFix',{id})).status,400)
  assert.equal((await send('fit',{id,run:'',sizes:['390x844']})).status,400)
  const {path} = await post('report',{id})
  const html = readFileSync(path,'utf8')
  assert.match(html,/8 项检查[\s\S]*glowui fit .* --size 639x712 --dark/)
  assert.doesNotMatch(html,/data:image|方案生成时/)
  const keep = join(runsDir(id),'.fit','639x900','after.png'), source = join(caseDir(id),'source.html')
  rmSync(keep); symlinkSync(source,keep)
  assert.equal((await fetch(file+'639x900')).status,400)
  assert.equal((await send('fit',{id,sizes:['639x900']})).status,400)
  assert.equal(readFileSync(source,'utf8'),data)
})

test('网址出稿前按真实视口重新加载，网页脚本产生的溢出能定位，报告合并阅读检查', async t => {
  const {createServer} = await import('node:http')
  let broken = 421
  const site = createServer((req,res) => {
    res.setHeader('content-type','text/html; charset=utf-8')
    res.end(`<!doctype html><html lang="zh"><title>发货</title><style>body{margin:0}</style>
      <main>订单</main><script>if (innerWidth === ${broken}) document.querySelector('main').style.width = '700px'</script>`)
  })
  await new Promise<void>(resolve => site.listen(0,'127.0.0.1',resolve))
  t.after(() => site.close())
  const id = 'original-live', url = 'http://127.0.0.1:' + (site.address() as {port:number}).port + '/?key=secret'
  saveCase({id,title:'发货',source:{kind:'url',url},locked:[],platform:'web',viewport:{width:390,height:640,scale:1}})
  const count = calls().length
  await post('fit',{id,sizes:['420x640','421x640']})
  const selected = (await state(id)).selected
  assert.deepEqual(selected.fits.map((x:any) => [x.key,x.verdict]),[['420x640','通过'],['421x640','不通过']])
  assert.match(selected.fits[1].findings[0].message,/横向溢出 279px/)
  await post('reading',{id})
  const {path} = await post('report',{id,images:true})
  const html = readFileSync(path,'utf8')
  assert.match(html,/4 项检查[\s\S]*横向溢出 279px[\s\S]*glowui reading/)
  assert.doesNotMatch(html,/secret|127.0.0.1/)
  broken = 420
  await post('repeatFit',{id,against:id,checkedAt:selected.fits[0].checkedAt})
  const repeated = (await state(id)).selected
  assert.equal(repeated.fits.find((x:any)=>x.key==='420x640').delta.added,1)
  assert.equal(repeated.fits.find((x:any)=>x.key==='421x640').delta.absent,1)
  assert.equal(calls().length,count)
})

test('按原尺寸复查另一份网页，锁定所选批次，切换对照图，拒绝跨项目、过期和未记录的截图', async () => {
  const data = readFileSync(new URL('./fixtures/container-orders.html',import.meta.url),'utf8')
  const create = async (title:string,html:string) => (await post('create',{kind:'html',title,size:'1280x800',scale:1,file:{name:'orders.html',data:html}})).id
  const against = await create('北仓发货',data)
  const id = await create('发货修正版',data.replace('max-width: 519px','width < 519px'))
  const count = calls().length
  await post('fit',{id:against,sizes:['638x900','639x900','640x900']})
  const {checkedAt} = await (await fetch(s.url+'api/fit-batch?id='+against)).json() as {checkedAt:number}
  for (const body of [{against,checkedAt:checkedAt-1},{against:'../'+against,checkedAt},{against,checkedAt,run:'fake'}]) {
    assert.equal((await send('repeatFit',{id,...body})).status,400)
  }
  const {withBrowser} = await import('../src/browser.ts')
  await withBrowser(async b=>{
    const tab = await b.newPage({viewport:{width:320,height:800},colorScheme:'dark'})
    try {
      await tab.goto(s.url)
      await tab.locator('#records [data-id="'+id+'"]').click()
      await tab.locator('#against summary').click()
      await tab.getByLabel('使用哪次检查').selectOption(against)
      await tab.getByText(/638×900、639×900、640×900/).waitFor()
      await tab.getByRole('button',{name:'复查并对照'}).click()
      await tab.locator('.changeLine').waitFor()
      assert.match(await tab.locator('.changeLine').innerText(),/本次未检出 1[\s\S]*61px → 0px/)
      assert.equal(await tab.locator('#nowFits .widths button[aria-pressed=true]').getAttribute('data-size'),'639x900')
      await tab.getByRole('button',{name:'对照截图'}).press('Enter')
      const src = await tab.locator('#nowFits img').getAttribute('src') ?? ''
      assert.match(src,/kind=previous/)
      assert.deepEqual(Buffer.from(await (await fetch(new URL(src,s.url))).arrayBuffer()),readFileSync(join(runsDir(against),'.fit','639x900','after.png')))
      await tab.getByRole('button',{name:'本次截图'}).press('Space')
      assert.match(await tab.locator('#nowFits img').getAttribute('src') ?? '',/kind=original/)
      assert.equal(await tab.evaluate(()=>document.documentElement.scrollWidth),320)
    } finally {await tab.close()}
  })
  for (const q of ['id='+against+'&size=639x900','id='+id+'&size=1200x900','id='+id+'&size=639x900&run=fake']) {
    assert.equal((await fetch(s.url+'img?kind=previous&'+q)).status,400)
  }
  const project = join(home,'projects','locked-source')
  mkdirSync(project,{recursive:true})
  writeJson(join(project,'project.json'),{pages:[{case:against}]})
  try {
    assert.equal((await fetch(s.url+'api/fit-batch?id='+against)).status,400)
    assert.equal((await send('repeatFit',{id,against,checkedAt})).status,400)
  } finally {rmSync(project,{recursive:true,force:true})}
  assert.equal(count,calls().length)
})

test('操作丢失只标回对照截图，键盘能打开和关闭位置，离线报告也指向旧图', async () => {
  const data = readFileSync(new URL('./fixtures/shipping.html',import.meta.url),'utf8')
  const create = async (title:string,html:string) => (await post('create',{kind:'html',title,size:'639x900',scale:2,file:{name:'shipping.html',data:html}})).id
  const against = await create('出库台原版',data.replace('width <= 639px','width < 639px'))
  const id = await create('出库台新版',data)
  await post('fit',{id:against,sizes:['639x900']})
  const checkedAt = (await state(against)).selected.fits[0].checkedAt
  await post('repeatFit',{id,against,checkedAt})
  const row = (await state(id)).selected.fits[0]
  assert.equal(row.verdict,'待确认')
  assert.equal(row.delta.added,1)
  assert.doesNotMatch(JSON.stringify(row),/确认发货|[a-f0-9]{64}/)
  const {withBrowser} = await import('../src/browser.ts')
  await withBrowser(async b=>{
    const tab = await b.newPage({viewport:{width:320,height:800},colorScheme:'dark'})
    tab.setDefaultTimeout(4500)
    try {
      await tab.goto(s.url)
      await tab.locator('#records [data-id="'+id+'"]').click()
      const trigger = tab.getByRole('button',{name:/查看对照位置/})
      await trigger.press('Enter')
      await tab.locator('#issueFrame i').waitFor({state:'visible'})
      assert.equal(await tab.locator('#issueTitle').innerText(),'对照截图中的位置')
      assert.match(await tab.locator('#issueFrame img').getAttribute('src') ?? '',/kind=previous/)
      assert.match(await tab.locator('#nowFits img').getAttribute('src') ?? '',/kind=original/)
      assert.equal(await tab.evaluate(()=>document.documentElement.scrollWidth),320)
      await tab.keyboard.press('Escape')
      assert.ok(await trigger.evaluate(el=>el===document.activeElement))
    } finally {await tab.close()}
    const {path} = await post('report',{id,images:true})
    const offline = await b.newPage({javaScriptEnabled:false,offline:true})
    try {
      await offline.setContent(readFileSync(path,'utf8'))
      await offline.getByRole('link',{name:/查看对照位置/}).click({timeout:3500})
      const marked = offline.locator('figure:has(a:target)')
      assert.equal(await marked.locator('figcaption').innerText({timeout:3500}),'对照')
      assert.equal(await marked.locator('img').getAttribute('src'),'data:image/png;base64,' + readFileSync(join(runsDir(against),'.fit','639x900','after.png')).toString('base64'))
    } finally {await offline.close()}
  })
})

test('加查宽度能从缺口定位到较窄的截图，邻近尺寸重查后不再引用旧标记', async () => {
  const data = readFileSync(new URL('./fixtures/shipping.html',import.meta.url),'utf8')
  const {id} = await post('create',{kind:'html',title:'发货复核',size:'390x844',scale:1,file:{name:'shipping.html',data}})
  await post('fit',{id,sizes:['390x844'],breakpoints:true})
  const {withBrowser} = await import('../src/browser.ts')
  await withBrowser(async b=>{
    const tab = await b.newPage()
    tab.setDefaultTimeout(4500)
    try {
      await tab.goto(s.url)
      await tab.locator('#records [data-id="'+id+'"]').click()
      await tab.getByRole('button',{name:/查看 638px 位置/}).click()
      assert.equal(await tab.locator('#issueTitle').innerText(),'638px 截图中的位置')
      assert.match(await tab.locator('#issueFrame img').getAttribute('src') ?? '',/kind=original.*size=638x900/)
      assert.match(await tab.locator('#nowFits img').getAttribute('src') ?? '',/size=639x900/)
      await tab.keyboard.press('Escape')
      const report = async () => readFileSync((await post('report',{id,images:true})).path,'utf8')
      const offline = await report()
      assert.equal(offline.match(/data:image\/png;base64,/g)?.length,5)
      await tab.setContent(offline)
      await tab.getByRole('link',{name:/查看 638px 位置/}).click()
      assert.match(await tab.locator('section:has(figure a:target) h2').innerText(),/638×900/)
      await post('fit',{id,sizes:['638x900']})
      assert.doesNotMatch(await report(),/查看 638px 位置/)
      await tab.goto(s.url)
      await tab.locator('#records [data-id="'+id+'"]').click()
      await tab.locator('button[data-size="639x900"]').click()
      assert.match(await tab.locator('#nowFits .finding').innerText(),/路径来自较窄/)
      assert.equal(await tab.locator('#nowFits .locate').count(),0)
    } finally {await tab.close()}
  })
})

test('透明层拦截时可切换控件和拦截元素，离线报告无需脚本可分别定位', async () => {
  const data = readFileSync(new URL('./fixtures/shipping-overlay.html',import.meta.url),'utf8')
  const {id} = await post('create',{kind:'html',title:'面单',size:'390x844',scale:2,file:{name:'print.html',data}})
  await post('fit',{id,sizes:['390x844','480x844']})
  const rows = (await state(id)).selected.fits
  assert.deepEqual(rows.map((x:any)=>x.verdict),['待确认','通过'])
  const {withBrowser} = await import('../src/browser.ts')
  await withBrowser(async browser=>{
    const tab = await browser.newPage({viewport:{width:320,height:740},colorScheme:'dark'})
    tab.setDefaultTimeout(6000)
    try {
      await tab.goto(s.url)
      await tab.locator('#records [data-id="'+id+'"]').click()
      const trigger = tab.getByRole('button',{name:/查看拦截位置/})
      await trigger.press('Enter')
      const marker = tab.locator('#issueFrame i')
      await marker.waitFor({state:'visible'})
      assert.match(await tab.innerText('#issuePath'),/被挡控件.*footer > button/)
      const target = (await marker.boundingBox())!
      const frame = await tab.locator('#issueFrame').boundingBox()
      await tab.getByRole('button',{name:'拦截元素'}).press('Space')
      assert.equal(await marker.getAttribute('data-pointer'),'blocker')
      assert.match(await tab.innerText('#issuePath'),/拦截元素.*footer$/)
      assert.ok((await marker.boundingBox())!.width>target.width*2)
      assert.deepEqual(await tab.locator('#issueFrame').boundingBox(),frame)
      assert.equal(await tab.evaluate(()=>document.documentElement.scrollWidth),320)
      await tab.keyboard.press('Escape')
      assert.ok(await trigger.evaluate(el=>el===document.activeElement))
      await trigger.click()
      assert.equal(await marker.getAttribute('data-pointer'),'target')
    } finally {await tab.close()}
    const html = async (images:boolean)=>readFileSync((await post('report',{id,images})).path,'utf8')
    const text = await html(false)
    assert.match(text,/被挡控件.*footer &gt; button[\s\S]+拦截元素.*footer/)
    assert.doesNotMatch(text,/data:image|确认打印/)
    const offline = await browser.newPage({javaScriptEnabled:false,offline:true,viewport:{width:390,height:844}})
    offline.setDefaultTimeout(5000)
    try {
      await offline.setContent(await html(true))
      const widths = []
      for (const name of [/查看被挡控件/,/查看拦截元素/]) {
        await offline.getByRole('link',{name}).press('Enter')
        const mark = offline.locator('figure a:target')
        widths.push((await mark.boundingBox())!.width)
        await mark.press('Enter')
        assert.equal(await offline.locator('figure a:target').count(),0)
      }
      assert.ok(widths[1]!>widths[0]!*2)
    } finally {await offline.close()}
  })
})

test('带图对照在窄屏显示实际局部，下载后离线禁用脚本仍可切换，取消时清空截图',async ()=>{
  const {withBrowser} = await import('../src/browser.ts')
  const count = calls().length
  await withBrowser(async browser=>{
    const page = await browser.newPage({viewport:{width:320,height:780}})
    try {
      await page.goto(s.url)
      await page.click('#compareBtn')
      await page.setInputFiles('#old','test/fixtures/roborazzi/base.png')
      await page.setInputFiles('#next','test/fixtures/roborazzi/text-changed.png')
      assert.ok(await page.isChecked('#checkVisual'))
      await page.click('#check button[type=submit]')
      await page.locator('.vd-0').waitFor()
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),320)
      const crops = page.locator('.fileView details svg')
      const before = PNG.sync.read(await crops.first().screenshot())
      const after = PNG.sync.read(await crops.last().screenshot())
      assert.ok(!before.data.equals(after.data))
      assert.ok(before.data.some(v=>v<150) && after.data.some(v=>v<150))
      const download = page.waitForEvent('download')
      await page.getByRole('button',{name:'下载带图对照'}).click()
      const path = await (await download).path()
      const offline = await browser.newPage({offline:true,javaScriptEnabled:false,colorScheme:'dark'})
      try {
        await offline.setContent(readFileSync(path,'utf8'))
        assert.equal(await offline.locator('script').count(),0)
        await offline.locator('.vd-0').waitFor()
        await offline.locator('.vd-modes input').first().press('ArrowRight')
        await offline.locator('.vd-1').waitFor()
        await offline.getByText('并排',{exact:true}).click()
        assert.equal(await offline.locator('.vd-frames svg:visible').count(),2)
        await offline.uncheck('.vd-outline')
        assert.equal(await offline.locator('details rect:visible').count(),0)
      } finally { await offline.context().close() }
      await page.uncheck('#checkVisual')
      assert.equal(await page.locator('#report svg').count(),0)
      const response = page.waitForResponse(r=>r.url().endsWith('/api/compare'))
      await page.click('#check button[type=submit]')
      const data = await (await response).text()
      assert.ok(!/visual|base64|处理失败/.test(data))
      assert.match(data,/1914/)
    } finally { await page.context().close() }
  })
  assert.equal(calls().length,count)
})

test('网页对照默认不带图，开启后即使画面未变也可分别定位透明拦截层和按钮',async ()=>{
  const {withBrowser} = await import('../src/browser.ts')
  const html = readFileSync('test/fixtures/shipping-overlay.html','utf8')
  const file = (value:string)=>({name:'page.html',mimeType:'text/html',buffer:Buffer.from(value)})
  await withBrowser(async browser=>{
    const page = await browser.newPage()
    try {
      await page.goto(s.url)
      await page.click('#compareBtn')
      await page.setInputFiles('#old',file(html.replace('pointer-events: auto','pointer-events: none')))
      await page.setInputFiles('#next',file(html))
      assert.ok(!await page.isChecked('#checkVisual'))
      await page.check('#checkSize input[value="390x844"]')
      await page.fill('#tabLimit','0')
      await page.check('#checkVisual')
      const response = page.waitForResponse(r=>r.url().endsWith('/api/compare'))
      await page.click('#check button[type=submit]')
      const data = await (await response).text()
      assert.ok(data.includes('查看被挡控件') && data.includes('查看拦截元素'))
      await page.locator('.fileView').waitFor()
      assert.match(await page.innerText('.fileView'),/未检出像素变化/)
      await page.locator('#report .locate').first().click()
      await page.locator('#issueFrame i').waitFor()
      assert.ok((await page.getAttribute('#issueFrame img','src'))?.startsWith('data:image/png;base64,'))
      assert.equal(await page.getAttribute('#issueFrame i','data-pointer'),'target')
      await page.getByRole('button',{name:'拦截元素'}).click()
      assert.equal(await page.getAttribute('#issueFrame i','data-pointer'),'blocker')
      await page.click('#issueClose')
      await page.setInputFiles('#next',file(html))
      assert.equal(await page.getAttribute('#issueFrame img','src'),null)
      assert.equal(await page.locator('#report svg').count(),0)
      assert.ok(!await page.isChecked('#checkVisual'))
    } finally { await page.context().close() }
  })
})

test('带图比较默认遮盖表单，取消带图或换文件会清除显示原文的选择',async ()=>{
  const {withBrowser}=await import('../src/browser.ts')
  const file=(n:number)=>({name:'shipping.html',mimeType:'text/html',buffer:Buffer.from(`<!doctype html>
    <html lang="zh"><title>配送</title><main><h1>填写信息</h1><input type="password" aria-label="密码" value="private-key-${n}">
    <input id="private-user" aria-label="账号" value="private-user-${n}"></main></html>`)})
  await withBrowser(async browser=>{
    const page=await browser.newPage({viewport:{width:320,height:710},colorScheme:'dark'})
    try {
      await page.goto(s.url)
      await page.click('#compareBtn')
      await page.setInputFiles('#old',file(1))
      await page.setInputFiles('#next',file(2))
      await page.check('#checkSize input[value="390x844"]')
      await page.fill('#tabLimit','0')
      assert.ok(!await page.isVisible('#showFields'))
      await page.check('#checkVisual')
      assert.ok(!await page.isChecked('#showFields'))
      for (const show of [false,true]) {
        if(show) await page.check('#showFields')
        const response=page.waitForResponse(r=>r.url().endsWith('/api/compare'))
        await page.click('#check button[type=submit]')
        const data=await (await response).text()
        assert.ok(!data.includes('private-'))
        await page.locator('.fileView').waitFor()
        const notice=await page.locator('.vd-privacy').innerText()
        assert.ok(notice.includes(show?'改后 1 处':'改后 2 处'))
        assert.equal(notice.includes('已开启表单原文'),show)
        assert.equal(notice.includes('已遮盖密码框'),show)
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),320)
        await page.locator('#report .locate').first().click()
        await page.locator('#issueFrame i').waitFor()
        assert.match(await page.innerText('#issuePath'),/input/)
        await page.click('#issueClose')
      }
      await page.uncheck('#checkVisual')
      assert.ok(!await page.isChecked('#showFields'))
      await page.check('#checkVisual')
      await page.check('#showFields')
      await page.setInputFiles('#next',file(3))
      assert.ok(!await page.isChecked('#showFields'))
      assert.ok(!await page.isChecked('#checkVisual'))
      assert.equal(await page.locator('#report svg').count(),0)
    } finally {await page.context().close()}
  })
})

test('下拉框的未选中项被禁用，单页和离线报告给出变化序号和控件位置，隐藏选项原文',async ()=>{
  const {withBrowser}=await import('../src/browser.ts')
  const html=readFileSync('test/fixtures/delivery-form.html','utf8').replace('下午 2–5 时','private-slot').replace('value="pm"','value="private-code"')
  const file=(text:string)=>({name:'form.html',mimeType:'text/html',buffer:Buffer.from(text)})
  await withBrowser(async browser=>{
    const page=await browser.newPage({viewport:{width:320,height:800},colorScheme:'dark'})
    try{
      await page.goto(s.url)
      await page.click('#compareBtn')
      await page.setInputFiles('#old',file(html))
      await page.setInputFiles('#next',file(html.replace('value="private-code"','disabled value="private-code"')))
      await page.check('#checkSize input[value="390x844"]')
      await page.fill('#tabLimit','0')
      await page.check('#checkVisual')
      const response=page.waitForResponse(r=>r.url().endsWith('/api/compare'))
      await page.click('#check button[type=submit]')
      const data=await (await response).text()
      assert.ok(!data.includes('private-'))
      await page.locator('.optionExamples').waitFor()
      const details=await page.innerText('.optionExamples')
      assert.match(details,/禁用/)
      assert.match(details,/改前第 2 项 → 改后第 2 项/)
      assert.ok(data.includes('变化的选项') && data.includes('改前第 2 项'))
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),320)
      await page.locator('#report .locate').first().click()
      await page.locator('#issueFrame i').waitFor()
      assert.match(await page.innerText('#issuePath'),/select/)
    } finally{await page.context().close()}
  })
})

test('提交字段名丢失时，比较页定位到原生表单字段，下载内容和接口都不含字段名', async ()=>{
  const {withBrowser}=await import('../src/browser.ts')
  const html=readFileSync('test/fixtures/delivery-form.html','utf8').replace('name="recipient"','name="private-field"')
  const file=(text:string)=>({name:'form.html',mimeType:'text/html',buffer:Buffer.from(text)})
  await withBrowser(async browser=>{
    const page=await browser.newPage({viewport:{width:320,height:800},colorScheme:'dark'})
    page.setDefaultTimeout(10000)
    try {
      await page.goto(s.url)
      await page.click('#compareBtn')
      await page.setInputFiles('#old',file(html))
      await page.setInputFiles('#next',file(html.replace('name="private-field"','')))
      await page.check('#checkSize input[value="390x844"]')
      await page.fill('#tabLimit','0')
      await page.check('#checkVisual')
      const response=page.waitForResponse(r=>r.url().endsWith('/api/compare'))
      await page.click('#check button[type=submit]')
      const data=await (await response).text()
      assert.doesNotMatch(data,/private-field/)
      const result=JSON.parse(data)
      assert.equal(result.verdict,'不通过')
      assert.match(result.findings[0].message,/字段 1 失去提交名称/)
      await page.getByRole('button',{name:/查看位置.*字段 1 失去提交名称/}).click()
      await page.locator('#issueFrame i').waitFor()
      assert.match(await page.innerText('#issuePath'),/body > main > input/)
      await page.click('#issueClose')
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),320)
      const downloading=page.waitForEvent('download')
      await page.getByRole('button',{name:'下载带图对照'}).click()
      const report=readFileSync(await (await downloading).path(),'utf8')
      assert.match(report,/字段 1 失去提交名称/)
      assert.doesNotMatch(report,/private-field/)
    } finally { await page.context().close() }
  })
})

test('手机端定位可见上传入口，区分单选变化和相机偏好，导出的报告可离线查看',async()=>{
  const {withBrowser}=await import('../src/browser.ts')
  const html=readFileSync('test/fixtures/return-proof.html','utf8').replaceAll('proof','private-proof')
  const file=(value:string)=>({name:'return.html',mimeType:'text/html',buffer:Buffer.from(value)})
  await withBrowser(async browser=>{
    const page=await browser.newPage({viewport:{width:320,height:800},colorScheme:'dark'})
    page.setDefaultTimeout(14000)
    try {
      await page.goto(s.url)
      await page.click('#compareBtn')
      await page.setInputFiles('#old',file(html))
      await page.check('#checkSize input[value="390x844"]')
      const compare=async(value:string)=>{
        await page.setInputFiles('#next',file(value))
        await page.check('#checkVisual')
        const res=page.waitForResponse(r=>r.url().endsWith('/api/compare'))
        await page.click('#check button[type=submit]')
        const data=await (await res).text()
        assert.doesNotMatch(data,/private-|image\/\*/)
        return JSON.parse(data)
      }
      assert.equal((await compare(html.replace(' multiple',''))).verdict,'不通过')
      await page.getByRole('button',{name:/查看位置.*上传入口.*单选/}).press('Enter')
      await page.locator('#issueFrame i').waitFor()
      assert.match(await page.innerText('#issuePath'),/body > main > form > label/)
      await page.keyboard.press('Escape')
      const hints=await compare(html.replace(' multiple',' multiple capture="environment"'))
      assert.equal(hints.verdict,'需要人看')
      assert.equal(hints.findings[0].rule,'field-capture')
      const download=page.waitForEvent('download')
      await page.getByRole('button',{name:'下载带图对照'}).click()
      const report=readFileSync(await (await download).path(),'utf8')
      assert.match(report,/后置.*目标手机/s)
      assert.doesNotMatch(report,/private-|image\/\*/)
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),320)
    } finally {await page.context().close()}
  })
})

test('手机端直接提供输入边界复查方法，纯文字和带图可用，键盘定位备注栏',async()=>{
  const {withBrowser}=await import('../src/browser.ts')
  const html=readFileSync('test/fixtures/delivery-form.html','utf8')
  const file=(n:number)=>({name:'form.html',mimeType:'text/html',buffer:Buffer.from(
    html.replace('<textarea ',`<textarea maxlength="${n}" `))})
  await withBrowser(async browser=>{
    const page=await browser.newPage({viewport:{width:320,height:760},colorScheme:'dark'})
    page.setDefaultTimeout(12000)
    try {
      await page.goto(s.url)
      await page.click('#compareBtn')
      await page.setInputFiles('#old',file(120))
      await page.setInputFiles('#next',file(6))
      await page.check('#checkSize input[value="390x844"]')
      await page.fill('#tabLimit','0')
      for (const visual of [false,true]) {
        await page.setChecked('#checkVisual',visual)
        const response=page.waitForResponse(r=>r.url().endsWith('/api/compare'))
        await page.click('#check button[type=submit]')
        const data=await (await response).text()
        assert.doesNotMatch(data,/演示客户甲|到达前请先联系/)
        assert.equal(JSON.parse(data).verdict,'不通过')
        const hint=page.locator('#report .testHint').first()
        await hint.waitFor()
        assert.match(await hint.innerText(),/复查方法.*输入 7 个英文字母/s)
        assert.equal(await hint.evaluate(el=>getComputedStyle(el).display),'block')
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),320)
      }
      await page.getByRole('button',{name:/查看位置.*长度上限从 120 降至 6/}).press('Enter')
      await page.locator('#issueFrame i').waitFor()
      assert.match(await page.innerText('#issuePath'),/body > main > textarea/)
    } finally {await page.context().close()}
  })
})

test('手机端键盘定位提交地址变化的预约按钮，接口不返回地址和查询参数',async()=>{
  const {withBrowser}=await import('../src/browser.ts')
  const html=readFileSync('test/fixtures/delivery-form.html','utf8')
  const file=(action:string)=>({name:'form.html',mimeType:'text/html',buffer:Buffer.from(
    html.replace('<button ',`<button formaction="/private-${action}?key=private-code" `))})
  await withBrowser(async browser=>{
    const page=await browser.newPage({viewport:{width:320,height:800}})
    page.setDefaultTimeout(12000)
    try {
      await page.goto(s.url)
      await page.click('#compareBtn')
      await page.setInputFiles('#old',file('save'))
      await page.setInputFiles('#next',file('draft'))
      await page.check('#checkSize input[value="390x844"]')
      await page.check('#checkVisual')
      const response=page.waitForResponse(r=>r.url().endsWith('/api/compare'))
      await page.click('#check button[type=submit]')
      const data=await (await response).text()
      assert.doesNotMatch(data,/private-|演示客户甲/)
      assert.equal(JSON.parse(data).verdict,'不通过')
      await page.getByRole('button',{name:/查看位置.*按钮 1.*提交路径变化/}).press('Enter')
      await page.locator('#issueFrame i').waitFor()
      assert.match(await page.innerText('#issuePath'),/body > main > button/)
      assert.equal(await page.getAttribute('#issueFrame img','src'),await page.getAttribute('#report [id$="vd-after"]','href'))
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),320)
    } finally {await page.context().close()}
  })
})

test('单页工具定位消失的链接时使用改前图片，改动地址时使用改后图片',async ()=>{
  const {withBrowser}=await import('../src/browser.ts')
  const file=(text:string)=>({name:'track.html',mimeType:'text/html',buffer:Buffer.from(
    '<!doctype html><html lang="zh"><title>跟踪</title><main><h1>进度</h1>'+text+'</main></html>')})
  await withBrowser(async browser=>{
    const page=await browser.newPage({viewport:{width:320,height:820},colorScheme:'dark'})
    page.setDefaultTimeout(8000)
    try {
      await page.goto(s.url)
      await page.click('#compareBtn')
      await page.setInputFiles('#old',file('<a href="/private-destination">跟踪</a>'))
      await page.check('#checkSize input[value="390x844"]')
      for (const before of [true,false]) {
        await page.setInputFiles('#next',file(before?'<span>跟踪</span>':'<a href="/private-new" style="color:#115525">跟踪</a>'))
        await page.fill('#tabLimit','0')
        await page.check('#checkVisual')
        const response=page.waitForResponse(r=>r.url().endsWith('/api/compare'))
        await page.click('#check button[type=submit]')
        assert.doesNotMatch(await (await response).text(),/private-/)
        await page.getByRole('button',{name:before?/查看对照位置.*链接.*已移除/:/查看位置.*链接.*路径变化/}).click()
        await page.locator('#issueFrame i').waitFor()
        const src=await page.getAttribute('#issueFrame img','src')
        assert.equal(src,await page.getAttribute(before?'#vd-before':'#vd-after','href'))
        assert.notEqual(src,await page.getAttribute(before?'#vd-after':'#vd-before','href'))
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),320)
        await page.click('#issueClose')
      }
    } finally { await page.context().close() }
  })
})

test('多尺寸对照先展示消失的链接，按当前宽度定位改前图片，一次下载所有尺寸',async ()=>{
  const {withBrowser}=await import('../src/browser.ts')
  const html=readFileSync('test/fixtures/order-links.html','utf8')
  const file=(edge:number)=>({name:'配送.html',mimeType:'text/html',
    buffer:Buffer.from(html.replace('</style>',`@media(max-width:${edge}px){.track{display:none}}</style>`))})
  const start=calls().length
  await withBrowser(async browser=>{
    const page=await browser.newPage({viewport:{width:340,height:820},colorScheme:'dark'})
    page.setDefaultTimeout(30000)
    try {
      await page.goto(s.url)
      await page.click('#compareBtn')
      await page.setInputFiles('#old',file(639))
      await page.setInputFiles('#next',file(767))
      await page.fill('#tabLimit','0')
      await page.check('#checkMany')
      await page.check('#checkSize input[value="390x844"]')
      await page.check('#checkEdges')
      await page.check('#checkVisual')
      await page.click('#check button[type=submit]')
      const options=page.locator('#report .compare-widths')
      await options.waitFor()
      assert.deepEqual(await options.locator('span').evaluateAll(labels=>labels.map(el=>el.firstChild?.textContent)),
        ['320×900','390×844','639×900','640×900','767×900','768×900','1440×900'])
      assert.match(await page.innerText('#report h2'),/7 个尺寸 · 2 个不通过，5 个通过/)
      const selected=options.getByRole('radio',{name:/640×900.*不通过/})
      assert.ok(await selected.isChecked())
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),340)
      const locate=page.getByRole('button',{name:/查看对照位置.*链接.*已移除/})
      for (const width of [640,767]) {
        assert.match(await page.innerText('#report .fileView'),new RegExp(width+'×900'))
        await locate.click()
        await page.locator('#issueFrame i').waitFor()
        const src=await page.getAttribute('#issueFrame img','src')
        assert.equal(src,await page.getAttribute('#report [id$="vd-before"]','href'))
        assert.equal(await page.locator('#issueFrame img').evaluate(img=>(img as HTMLImageElement).naturalWidth),width)
        await page.click('#issueClose')
        await options.locator(':checked').focus()
        await page.keyboard.press('ArrowRight')
      }
      assert.match(await page.innerText('#report .fileView'),/768×900/)
      assert.equal(await locate.count(),0)
      const downloading=page.waitForEvent('download')
      await page.getByRole('button',{name:'下载带图对照'}).click()
      const report=readFileSync(await (await downloading).path(),'utf8')
      assert.equal((report.match(/<image id=/g)??[]).length,14)
      assert.doesNotMatch(report,/parcel=6831|<script/i)
      await page.uncheck('#checkMany')
      assert.equal(await page.locator('#checkSize input:checked').count(),1)
      assert.equal(await page.locator('#report .fileView').count(),0)
      assert.equal(calls().length,start)
    } finally {await page.context().close()}
  })
})

test('多尺寸对照不走 Tab 也能停止，停止后可继续提交纯文字检查', async ()=>{
  const files=[{name:'page.html',data:'<!doctype html><html lang="zh"><title>订单</title><main><h1>订单</h1></main></html>'}]
  const opts={before:files,after:files,sizes:['390x844','820x1180'],tabs:0}
  const task=send('compare',{...opts,visual:true})
  const start=Date.now()
  while (!s.busy()?.includes('正在比较 1/') && Date.now()-start<10000) await new Promise(resolve=>setTimeout(resolve,30))
  assert.match(s.busy()??'',/正在比较 1\//)
  await post('stop',{})
  assert.match(await (await task).text(),/已停止/)
  assert.equal(s.busy(),null)
  assert.ok(!readdirSync(home).some(name=>name.startsWith('.glowui-')))
  const result=await post('compare',opts)
  assert.equal(result.verdict,'通过')
  assert.equal(result.results.length,2)
  assert.equal(result.visual,undefined)
})

test('点击穿过控件时能按键切到外层检查继承，换成普通拦截后正确更新两处标注',async ()=>{
  const {withBrowser}=await import('../src/browser.ts')
  const overlay=readFileSync('test/fixtures/shipping-overlay.html','utf8')
  const file=(html:string)=>({name:'print.html',mimeType:'text/html',buffer:Buffer.from(html)})
  await withBrowser(async browser=>{
    const page=await browser.newPage({viewport:{width:340,height:800},colorScheme:'dark'})
    page.setDefaultTimeout(10000)
    try {
      await page.goto(s.url)
      await page.click('#compareBtn')
      await page.setInputFiles('#old',file(overlay.replace('pointer-events: auto','pointer-events: none')))
      await page.check('#checkSize input[value="390x844"]')
      for(const [css,first,second] of [
        ['footer {pointer-events:none}','待查控件','外层元素'],
        ['','被挡控件','拦截元素'],
        ['button {pointer-events:none}','待查控件',''],
      ] as const){
        await page.setInputFiles('#next',file(css ? overlay.replace(/footer::after \{.*\}/,css) : overlay))
        await page.check('#checkVisual')
        await page.click('#check button[type=submit]')
        await page.getByRole('button',{name:css ? /^查看控件位置/ : /^查看拦截位置/}).click()
        const marker=page.locator('#issueFrame i')
        await marker.waitFor()
        const width=(await marker.boundingBox())!.width
        assert.match(await page.innerText('#issuePath'),new RegExp(first+'.*footer > button'))
        const frame=page.locator('#issueFrame'), original=(await frame.boundingBox())!
        const mark=(await marker.boundingBox())!
        const zoom=page.getByRole('button',{name:'查看局部'})
        await zoom.press('Enter')
        const closeup=(await marker.boundingBox())!
        assert.ok(closeup.width>width*2)
        assert.deepEqual(await frame.boundingBox(),original)
        const img=(await frame.locator('img').boundingBox())!
        assert.ok(Math.abs((closeup.x-img.x)/img.width-(mark.x-original.x)/original.width)<0.001)
        assert.ok(Math.abs((closeup.y-img.y)/img.height-(mark.y-original.y)/original.height)<0.001)
        assert.ok(closeup.x>=original.x && closeup.x+closeup.width<=original.x+original.width+1)
        await page.getByRole('button',{name:'返回全图'}).press('Enter')
        assert.equal((await marker.boundingBox())!.width,width)
        assert.equal(await page.isVisible('#issuePair'),Boolean(second))
        if (second) {
          const toggle=page.getByRole('button',{name:second,exact:true})
          await toggle.press('Space')
          assert.equal(await toggle.getAttribute('aria-pressed'),'true')
          assert.match(await page.innerText('#issuePath'),new RegExp(second+'.*footer$'))
          assert.ok((await marker.boundingBox())!.width>width)
          await page.getByRole('button',{name:first,exact:true}).click()
          assert.equal((await marker.boundingBox())!.width,width)
        }
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),340)
        await page.click('#issueClose')
        if (!css) {
          await page.getByRole('button',{name:/查看焦点位置.*第 1 次按 Tab/}).press('Enter')
          await marker.waitFor()
          assert.equal(await page.innerText('#issueTitle'),'焦点可能被遮挡')
          assert.match(await page.innerText('#issuePath'),/footer > button$/)
          assert.equal(await page.isVisible('#issuePair'),false)
          await page.keyboard.press('Escape')
        }
      }
    } finally {await page.context().close()}
  })
})

test('单页工具对照小箭头和按钮的命中范围，放大局部时两种位置仍能切换',async()=>{
  const {withBrowser}=await import('../src/browser.ts')
  const html=readFileSync('test/fixtures/shipping-area.html','utf8')
  const file=(text:string)=>({name:'打印.html',mimeType:'text/html',buffer:Buffer.from(text)})
  await withBrowser(async browser=>{
    const page=await browser.newPage({viewport:{width:390,height:844},colorScheme:'light'})
    page.setDefaultTimeout(12000)
    try {
      await page.goto(s.url)
      await page.click('#compareBtn')
      await page.setInputFiles('#old',file(html.replace('pointer-events:none','pointer-events:auto')))
      await page.setInputFiles('#next',file(html))
      await page.check('#checkSize input[value="390x844"]')
      await page.check('#checkVisual')
      await page.click('#check button[type=submit]')
      await page.getByRole('button',{name:/查看点击范围/}).click()
      const marker=page.locator('#issueFrame i')
      await marker.waitFor()
      assert.equal(await page.innerText('#issueTitle'),'可点击区域偏小')
      const target=(await marker.boundingBox())!
      await page.getByRole('button',{name:/命中区域.*12×10/}).press('Space')
      const area=(await marker.boundingBox())!
      assert.ok(Math.abs(area.width/target.width-12/152)<0.002)
      assert.ok(area.x>target.x+target.width/2 && area.x+area.width<target.x+target.width)
      await page.getByRole('button',{name:'查看局部'}).click()
      assert.ok((await marker.boundingBox())!.width>area.width*1.9)
      const crop=await page.locator('#issueFrame img').boundingBox()
      await page.getByRole('button',{name:/控件范围.*152×48/}).press('Enter')
      assert.deepEqual(await page.locator('#issueFrame img').boundingBox(),crop)
      assert.equal(await marker.getAttribute('data-pointer'),'surface')
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390)
      await page.keyboard.press('Escape')
    } finally {await page.context().close()}
  })
})

test('手机端核对名称对调的音量按钮，读屏可区分两个定位入口并放大对应控件',async()=>{
  const {withBrowser}=await import('../src/browser.ts')
  const html=readFileSync('test/fixtures/volume-controls.html','utf8')
  const file=(text:string)=>({name:'音量.html',mimeType:'text/html',buffer:Buffer.from(text)})
  await withBrowser(async browser=>{
    const page=await browser.newPage({viewport:{width:390,height:844},colorScheme:'light'})
    page.setDefaultTimeout(10000)
    try {
      await page.goto(s.url)
      await page.click('#compareBtn')
      await page.setInputFiles('#old',file(html))
      await page.setInputFiles('#next',file(html.replace(/降低|提高/g,s=>s==='降低'?'提高':'降低')))
      await page.check('#checkSize input[value="390x844"]')
      await page.check('#checkVisual')
      await page.click('#check button[type=submit]')
      const marker=page.locator('#issueFrame i')
      for (const n of [1,2]) {
        const button=page.getByRole('button',{name:new RegExp('查看位置.*第 '+n+' 个按钮的无障碍名称')})
        await button.press('Enter')
        await marker.waitFor()
        assert.equal(await page.innerText('#issueTitle'),'无障碍名称变化')
        const box=(await marker.boundingBox())!
        assert.equal(box.x<195,n===1)
        await page.getByRole('button',{name:'查看局部'}).click()
        assert.ok((await marker.boundingBox())!.width>box.width*2)
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390)
        await page.keyboard.press('Escape')
        assert.ok(await button.evaluate(el=>el===document.activeElement))
      }
    } finally {await page.context().close()}
  })
})

test('取件说明的关联丢失后，在手机上用键盘切换改前控件和说明位置',async()=>{
  const {withBrowser}=await import('../src/browser.ts')
  const html=readFileSync('test/fixtures/pickup-code.html','utf8')
  const file=(text:string)=>({name:'取件.html',mimeType:'text/html',buffer:Buffer.from(text)})
  await withBrowser(async browser=>{
    const page=await browser.newPage({viewport:{width:390,height:844},colorScheme:'light'})
    page.setDefaultTimeout(10000)
    try {
      await page.goto(s.url)
      await page.click('#compareBtn')
      await page.setInputFiles('#old',file(html))
      await page.setInputFiles('#next',file(html.replace(' aria-describedby="private-hint"','').replace('#174abe','#653601')))
      await page.check('#checkSize input[value="390x844"]')
      await page.check('#checkVisual')
      await page.click('#check button[type=submit]')
      const trigger=page.getByRole('button',{name:/查看原说明.*输入框.*读屏说明/})
      await trigger.press('Enter')
      const marker=page.locator('#issueFrame i')
      await marker.waitFor()
      assert.equal(await page.innerText('#issueTitle'),'核对读屏说明')
      const control=(await marker.boundingBox())!
      const crop=await page.locator('#issueFrame img').boundingBox()
      const src=await page.getAttribute('#issueFrame img','src')
      assert.equal(src,await page.getAttribute('#vd-before','href'))
      assert.notEqual(src,await page.getAttribute('#vd-after','href'))
      assert.match(await page.innerText('#issuePath'),/原控件.*input/)
      await page.getByRole('button',{name:'原说明',exact:true}).press('Space')
      assert.match(await page.innerText('#issuePath'),/原说明.*main > p/)
      assert.equal(await marker.getAttribute('data-pointer'),'hint')
      assert.deepEqual(await page.locator('#issueFrame img').boundingBox(),crop)
      assert.ok((await marker.boundingBox())!.y>control.y+control.height)
      assert.equal(await page.getAttribute('#issueFrame img','src'),src)
      await page.getByRole('button',{name:'原控件',exact:true}).press('Enter')
      assert.deepEqual(await marker.boundingBox(),control)
      await page.getByRole('button',{name:'返回全图'}).click()
      assert.ok((await marker.boundingBox())!.width<control.width)
      await page.getByRole('button',{name:'查看局部'}).click()
      assert.deepEqual(await marker.boundingBox(),control)
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390)
      await page.keyboard.press('Escape')
      assert.ok(await trigger.evaluate(el=>el===document.activeElement))
    } finally {await page.context().close()}
  })
})

test('按问题查看跨尺寸的证据，打开未选尺寸的原图再跳回该尺寸，纯文字比较也能用',async()=>{
  const {withBrowser}=await import('../src/browser.ts')
  const html=readFileSync('test/fixtures/order-links.html','utf8')
  const file=(edge:number)=>({name:'取件.html',mimeType:'text/html',
    buffer:Buffer.from(html.replace('</style>',`@media(max-width:${edge}px){.track{display:none}}</style>`))})
  await withBrowser(async browser=>{
    const page=await browser.newPage({viewport:{width:340,height:820},colorScheme:'dark'})
    page.setDefaultTimeout(15000)
    try {
      await page.goto(s.url)
      await page.click('#compareBtn')
      await page.setInputFiles('#old',file(639))
      await page.setInputFiles('#next',file(767))
      await page.fill('#tabLimit','0')
      await page.check('#checkMany')
      await page.check('#checkSize input[value="390x844"]')
      await page.check('#checkEdges')
      for(const visual of [true,false]){
        await page.setChecked('#checkVisual',visual)
        // 断点扫描和多尺寸渲染在服务端完成，和报告出现后的键盘交互分别计时。
        const [response]=await Promise.all([
          page.waitForResponse(r=>r.url().endsWith('/api/compare'),{timeout:45000}),
          page.click('#check button[type=submit]')
        ])
        assert.equal(response.status(),200)
        const group=page.locator('#report .issue-index')
        await group.locator(':scope > summary').press('Enter')
        const row=group.locator('.issue-row').filter({hasText:'链接变化'})
        await row.locator(':scope > summary').press('Space')
        const sample=row.locator('.issue-sample').last()
        await sample.waitFor()
        assert.deepEqual(await row.locator('.issue-size').allTextContents(),['640×900','767×900'])
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),340)
        const locate=sample.getByRole('button',{name:/查看对照位置.*已移除/})
        if (visual) {
          await locate.press('Enter')
          await page.locator('#issueFrame i').waitFor()
          assert.equal(await page.locator('#issueFrame img').evaluate(img=>(img as HTMLImageElement).naturalWidth),767)
          await page.keyboard.press('Escape')
          assert.ok(await locate.evaluate(el=>el===document.activeElement))
          assert.match(await page.innerText('#report .fileView'),/640×900/)
        } else {
          assert.equal(await locate.count(),0)
          assert.match(await sample.innerText(),/body > main > a/)
        }
        await sample.getByRole('button',{name:/查看该尺寸.*767×900/}).press('Enter')
        assert.ok(await page.getByRole('radio',{name:/767×900.*不通过/}).isChecked())
        assert.match(await page.evaluate(()=>document.activeElement?.textContent ?? ''),/767×900/)
        if (visual) assert.match(await page.innerText('#report .fileView'),/767×900/)
        assert.doesNotMatch(await group.innerText(),/parcel=6831/)
      }
    } finally {await page.context().close()}
  })
})

test('复查改后文件沿用上次实测的尺寸，换文件后重新确认截图选项，改前文件变化时清空记录',async()=>{
  const {withBrowser}=await import('../src/browser.ts')
  const html=readFileSync('test/fixtures/order-links.html','utf8')
  const file=(css='')=>({name:'配送.html',mimeType:'text/html',
    buffer:Buffer.from(html.replace('</style>',css+'</style>'))})
  const before={name:'原始.html',data:html}
  for(const options of [{against:null},{against:{rows:Array(14).fill({})}},{against:{rows:[{}]},breakpoints:true}]){
    assert.equal((await send('compare',{before,after:before,...options})).status,400)
  }
  await withBrowser(async browser=>{
    const page=await browser.newPage({viewport:{width:340,height:820},colorScheme:'dark'})
    page.setDefaultTimeout(30000)
    try {
      await page.goto(s.url)
      await page.click('#compareBtn')
      await page.setInputFiles('#old',file())
      await page.setInputFiles('#next',file('@media(width:767px){body::after{content:"";display:block;height:1px;width:850px}}'))
      await page.fill('#tabLimit','0')
      await page.check('#checkMany')
      await page.check('#checkSize input[value="390x844"]')
      await page.check('#checkEdges')
      await page.check('#checkVisual')
      await page.check('#showFields')
      await page.click('#check button[type=submit]')
      const options=page.locator('#report .compare-widths')
      await options.waitFor()
      assert.equal(await options.locator('label').count(),6)
      const failed=options.getByRole('radio',{name:/767×900.*不通过/})
      assert.ok(await failed.isChecked())
      await page.setInputFiles('#next',file('body::after{content:"";display:block;height:1px;width:max(0px,850px - 100 * abs(100vw - 767px))}'))
      assert.equal(await page.innerText('#report'),'')
      assert.ok(!await page.isChecked('#showFields') && !await page.isChecked('#checkVisual'))
      const repeat=page.locator('#repeatCheck')
      assert.match(await repeat.innerText(),/6 个尺寸/)
      assert.match(await page.innerText('#repeatSizes'),/767×900 · 上次检出 1 项/)
      await page.check('#checkVisual')
      await repeat.press('Enter')
      const delta=page.locator('#report .check-delta')
      await delta.waitFor()
      assert.match(await delta.innerText(),/仍检出[\s\S]*767×900[\s\S]*横向溢出/)
      assert.ok(await failed.isChecked())
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),340)
      const saved=page.waitForEvent('download')
      await page.getByRole('button',{name:'下载带图对照'}).click()
      const offline=readFileSync(await (await saved).path(),'utf8')
      assert.match(offline,/仍检出[\s\S]*767×900[\s\S]*横向溢出/)
      assert.doesNotMatch(offline,/<script|recheck|parcel=6831/i)
      await page.setInputFiles('#next',file())
      await repeat.click()
      await delta.waitFor()
      assert.match(await delta.innerText(),/本次未检出[\s\S]*767×900[\s\S]*横向溢出/)
      assert.match(await page.innerText('#report h2'),/6 个通过/)
      await page.setInputFiles('#next',file())
      assert.ok(await repeat.isVisible())
      await page.setInputFiles('#old',file())
      assert.ok(await repeat.isHidden())
    } finally {await page.context().close()}
  })
})

test('复查链接位置时区分新旧链接，键盘从新增问题跳到对应尺寸的实测结果',async()=>{
  const {withBrowser}=await import('../src/browser.ts')
  const html=readFileSync('test/fixtures/order-links.html','utf8')
  const file=(source:string)=>({name:'配送.html',mimeType:'text/html',buffer:Buffer.from(source)})
  await withBrowser(async browser=>{
    const page=await browser.newPage({viewport:{width:340,height:820},colorScheme:'dark'})
    page.setDefaultTimeout(20000)
    try {
      await page.goto(s.url)
      await page.click('#compareBtn')
      await page.setInputFiles('#old',file(html))
      const variant=html.replace('href="#updates"','href="#missing"')
      await page.setInputFiles('#next',file(variant.replace('parcel=6831','parcel=9876')))
      await page.fill('#tabLimit','0')
      await page.check('#checkMany')
      await page.check('#checkSize input[value="390x844"]')
      await page.click('#check button[type=submit]')
      await page.locator('#report .compare-widths').waitFor()
      await page.setInputFiles('#next',file(variant.replace('/receipt.pdf','/other.pdf')))
      assert.match(await page.innerText('#repeatSizes'),/390×844 · 上次检出 2 项/)
      await page.click('#repeatCheck')
      const delta=page.locator('#report .check-delta')
      await delta.waitFor()
      assert.match(await delta.locator('.added').innerText(),/第 3 个链接/)
      assert.match(await delta.locator('.absent').innerText(),/第 1 个链接/)
      assert.match(await delta.locator('.kept').innerText(),/第 2 个链接/)
      assert.doesNotMatch(await delta.innerText(),/parcel=|6831|9876|\.pdf/)
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),340)
      await delta.getByRole('button',{name:/查看 1440×900，本次新增/}).press('Enter')
      assert.ok(await page.getByRole('radio',{name:/1440×900.*不通过/}).isChecked())
      assert.match(await page.evaluate(()=>document.activeElement?.textContent ?? ''),/1440×900/)
      assert.match(await page.innerText('#report'),/第 3 个链接 · 路径变化/)
    } finally {await page.context().close()}
  })
})

test('移动后的链接仍检出，手机端用键盘跳到新序号对应的截图，不显示私有标识',async()=>{
  const {withBrowser}=await import('../src/browser.ts')
  const receipt='<a data-testid="private-receipt" href="/private-file">下载收据</a>'
  const delivery='<a data-testid="private-delivery" href="/private-order">查看配送</a>'
  const changed=delivery.replace('private-order','private-other')
  const file=(a:string,b:string)=>({name:'订单.html',mimeType:'text/html',buffer:Buffer.from(
    '<!doctype html><html lang="zh"><title>配送</title><style>a{display:block;height:44px;margin-top:16px}</style><main><h1>订单</h1>'+a+b+'</main></html>')})
  await withBrowser(async browser=>{
    const page=await browser.newPage({viewport:{width:320,height:820},colorScheme:'dark'})
    page.setDefaultTimeout(20000)
    try {
      await page.goto(s.url)
      await page.click('#compareBtn')
      await page.setInputFiles('#old',file(delivery,receipt))
      await page.setInputFiles('#next',file(changed,receipt))
      await page.fill('#tabLimit','0')
      await page.check('#checkMany')
      await page.check('#checkSize input[value="390x844"]')
      await page.click('#check button[type=submit]')
      await page.locator('#report .compare-widths').waitFor()
      await page.setInputFiles('#next',file(receipt,changed))
      await page.check('#checkVisual')
      const response=page.waitForResponse(r=>r.url().endsWith('/api/compare'))
      await page.click('#repeatCheck')
      assert.doesNotMatch(await (await response).text(),/private-/)
      const kept=page.locator('#report .check-delta .kept')
      await kept.waitFor()
      assert.match(await kept.innerText(),/第 2 个链接，上次第 1 个/)
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),320)
      await kept.getByRole('button',{name:/查看 1440×900/}).press('Enter')
      await page.getByRole('button',{name:/查看位置.*第 2 个链接.*路径变化/}).press('Enter')
      const mark=page.locator('#issueFrame i')
      await mark.waitFor()
      assert.equal(await page.getAttribute('#issueFrame img','src'),await page.getAttribute('#report [id$="vd-after"]','href'))
      assert.ok(await mark.evaluate(el=>parseFloat((el as HTMLElement).style.top)>14))
    } finally {await page.context().close()}
  })
})

test('比较网页可用键盘选深色，复查沿用记录配色，切换为 PNG 后不传网页偏好',async()=>{
  const {withBrowser}=await import('../src/browser.ts')
  const html=readFileSync('examples/night-checkout.html','utf8')
  const file=(data:string)=>({name:'订单.html',mimeType:'text/html',buffer:Buffer.from(data)})
  await withBrowser(async browser=>{
    const page=await browser.newPage({viewport:{width:320,height:800},colorScheme:'light'})
    page.setDefaultTimeout(30000)
    try {
      await page.goto(s.url)
      await page.click('#compareBtn')
      await page.setInputFiles('#old',file(html.replace('display: none','display: block')))
      await page.setInputFiles('#next',file(html))
      await page.fill('#tabLimit','0')
      await page.check('#checkMany')
      await page.check('#checkSize input[value="390x844"]')
      const scheme=page.getByRole('radiogroup',{name:'系统配色'})
      await scheme.getByRole('radio',{name:'浅色'}).press('ArrowRight')
      assert.ok(await scheme.getByRole('radio',{name:'深色'}).isChecked())
      await page.click('#check button[type=submit]')
      const heading=page.locator('#report h2').first()
      assert.match(await heading.innerText(),/深色.*2 个尺寸.*1 个不通过/)
      await page.setInputFiles('#next',file(html))
      await scheme.getByRole('radio',{name:'浅色'}).check()
      assert.match(await page.innerText('#repeatCheck'),/深色/)
      await page.click('#repeatCheck')
      assert.match(await page.innerText('#report .check-delta'),/仍检出[\s\S]*390×844/)
      assert.match(await heading.innerText(),/深色/)
      assert.equal(await page.evaluate(()=>document.querySelector('main')!.scrollWidth<=document.querySelector('main')!.clientWidth),true)
      await page.check('#checkDark')
      for(const input of ['#old','#next']) await page.setInputFiles(input,'test/fixtures/roborazzi/base.png')
      assert.ok(await scheme.isHidden())
      await page.click('#check button[type=submit]')
      assert.doesNotMatch(await heading.innerText(),/深色|浅色/)
    } finally {await page.context().close()}
  })
})

test('同时查浅色和深色，按问题跳到正确的截图，复查同尺寸两种配色的新增和未检出',async()=>{
  const {withBrowser}=await import('../src/browser.ts')
  const html=readFileSync('examples/night-checkout.html','utf8')
  const fixed=html.replace('display: none','display: block')
  const file=(data:string)=>({name:'订单.html',mimeType:'text/html',buffer:Buffer.from(data)})
  await withBrowser(async browser=>{
    const page=await browser.newPage({viewport:{width:320,height:810},colorScheme:'dark'})
    page.setDefaultTimeout(18000)
    try {
      await page.goto(s.url)
      await page.click('#compareBtn')
      await page.setInputFiles('#old',file(fixed))
      await page.setInputFiles('#next',file(html))
      await page.fill('#tabLimit','0')
      await page.check('#checkSize input[value="390x844"]')
      await page.check('#checkVisual')
      await page.getByRole('radio',{name:'都查'}).check()
      await page.click('#check button[type=submit]')
      const heading=page.locator('#report h2').first()
      assert.match(await heading.innerText(),/1 个尺寸 × 2 种配色.*1 个不通过/)
      const widths=page.locator('#report .compare-widths')
      const dark=widths.getByRole('radio',{name:/390×844.*深色/})
      const light=widths.getByRole('radio',{name:/390×844.*浅色/})
      assert.ok(await dark.isChecked())
      await dark.press('ArrowLeft')
      assert.ok(await light.isChecked())
      assert.match(await page.innerText('#report .fileView'),/未检出像素变化/)
      await page.click('#report .issue-index>summary')
      const row=page.locator('#report .issue-row').filter({hasText:'链接变化'})
      await row.locator(':scope > summary').click()
      await row.locator('.issue-size').waitFor()
      assert.deepEqual(await row.locator('.issue-size').allTextContents(),['390×844 深色'])
      await row.getByRole('button',{name:/查看该尺寸.*深色/}).press('Enter')
      assert.ok(await dark.isChecked())
      assert.match(await page.innerText('#report .fileView'),/个像素变化/)
      await page.setInputFiles('#next',file(fixed.replace('</style>','@media(prefers-color-scheme:light){a{display:none}}</style>')))
      assert.match(await page.innerText('#repeatCheck'),/1 个尺寸.*浅色和深色/)
      await page.check('#checkDark')
      await page.click('#repeatCheck')
      const delta=page.locator('#report .check-delta')
      await delta.locator('.absent button').filter({hasText:'390×844 深色'}).press('Enter')
      assert.ok(await dark.isChecked())
      await delta.locator('.added button').filter({hasText:'390×844 浅色'}).press('Enter')
      assert.ok(await light.isChecked())
      assert.equal(await page.evaluate(()=>document.querySelector('main')!.scrollWidth<=document.querySelector('main')!.clientWidth),true)
    } finally {await page.context().close()}
  })
})

test('两侧只加载各自的同名素材和嵌套 CSS，拒绝非法素材路径，完成后移除临时文件',async()=>{
  const html={name:'配送.html',data:'<!doctype html><html lang="zh"><title>配送</title><link rel="stylesheet" href="资源/main.css"><main><h1>配送</h1><a href="/pay">确认支付</a></main></html>'}
  const body={before:html,after:html,size:'390x680',tabs:0}
  const asset=(path:string,text:string)=>({path,data:Buffer.from(text).toString('base64')})
  const style=(hide:boolean)=>[asset('资源/main.css','@import "边界/手机.css";'),asset('资源/边界/手机.css',hide?'a{display:none}':'a{display:block}')]
  for(const path of ['css/../test.css','../secret.css','/absolute.css','a//b.png','a\\b.png','.git/p.css','a.js'])
    assert.equal((await send('compare',{...body,beforeAssets:[asset(path,'')]})).status,400)
  assert.equal((await send('compare',{...body,beforeAssets:style(true).concat(style(false))})).status,400)
  assert.equal((await send('compare',{...body,before:image,after:image,beforeAssets:style(true)})).status,400)
  const one=await post('compare',{...body,beforeAssets:style(false)})
  assert.match(one.findings.find((f:any)=>f.rule==='asset-style').message,/改前 0 项，改后 1 项/)
  const loaded=await post('compare',{...body,beforeAssets:style(false),afterAssets:style(false)})
  assert.equal(loaded.verdict,'通过')
  const changed=await post('compare',{...body,beforeAssets:style(false),afterAssets:style(true)})
  assert.equal(changed.verdict,'不通过')
  assert.ok(changed.findings.some((f:any)=>f.rule==='link-changed'))
  assert.equal(readdirSync(home).filter(name=>name.startsWith('.glowui-')).length,0)
})

test('手机端补选素材后恢复真实布局，目录层级可切换，更换网页清除该侧素材和改前复查记录',async t=>{
  const {withBrowser}=await import('../src/browser.ts')
  const dir=mkdtempSync(join(tmpdir(),'glowui-folders-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const html='<!doctype html><html lang="zh"><title>确认订单</title><link rel="stylesheet" href="assets/main.css"><main><h1>订单</h1><a href="/pay">确认支付</a></main></html>'
  const file={name:'order.html',mimeType:'text/html',buffer:Buffer.from(html)}
  for (const side of ['before','after']) {
    const folder=join(dir,side,'assets')
    mkdirSync(folder,{recursive:true})
    writeFileSync(join(dir,side,'order.html'),html)
    writeFileSync(join(folder,'main.css'),side==='before'?'a{display:block}':'a{display:none}')
    writeFileSync(join(folder,'notes.txt'),'private')
    writeFileSync(join(folder,'app.js'),'private')
  }
  await withBrowser(async browser=>{
    const page=await browser.newPage({viewport:{width:320,height:790},colorScheme:'dark'})
    page.setDefaultTimeout(12000)
    try {
      await page.goto(s.url)
      await page.click('#compareBtn')
      for(const selector of ['#old','#next']) await page.setInputFiles(selector,file)
      await page.fill('#tabLimit','0')
      await page.check('#checkSize input[value="390x844"]')
      const run=page.locator('#check button[type=submit]')
      await run.click()
      await page.getByRole('button',{name:'补选素材'}).press('Enter')
      assert.equal(await page.evaluate(()=>document.activeElement?.id),'oldAssets')
      assert.match(await page.innerText('#report'),/样式表.*改前 1 项，改后 1 项/)
      await page.setInputFiles('#oldAssets',join(dir,'before','assets'))
      await page.setInputFiles('#nextAssets',join(dir,'after'))
      const inside=page.getByRole('checkbox',{name:'改后 HTML 在此文件夹内'})
      assert.ok(await inside.isChecked())
      assert.equal(await page.innerText('#assetSummary'),'已选 2 个素材')
      assert.equal(await page.innerText('#report'),'')
      assert.deepEqual(await page.locator('#assetSides code').allTextContents(),Array(2).fill('示例路径　assets/main.css'))
      await inside.uncheck()
      assert.match(await page.innerText('#assetSides'),/after\/assets\/main.css/)
      await inside.check()
      await page.check('#checkBoth')
      await run.click()
      const heading=page.locator('#report h2').first()
      assert.match(await heading.innerText(),/2 个不通过/)
      assert.doesNotMatch(await page.innerText('#report'),/补选素材/)
      assert.match(await page.innerText('#report'),/链接.*已移除/)
      assert.ok(await page.evaluate(()=>document.querySelector('main')!.scrollWidth<=document.querySelector('main')!.clientWidth))
      await page.setInputFiles('#next',file)
      assert.equal(await page.innerText('#assetSummary'),'已选 1 个素材')
      assert.ok(await page.isVisible('#repeatCheck'))
      await page.setInputFiles('#nextAssets',join(dir,'before','assets'))
      await page.click('#repeatCheck')
      assert.match(await heading.innerText(),/2 个通过/)
      await page.getByRole('button',{name:'移除改前素材'}).press('Enter')
      assert.ok(!await page.isVisible('#repeatCheck'))
      assert.equal(await page.innerText('#assetSummary'),'已选 1 个素材')
    } finally {await page.context().close()}
  })
})

test('单尺寸比较直接选修订版，沿用改前素材和配色，键盘落在复查按钮，下载报告说明核对结果',async t=>{
  const {withBrowser}=await import('../src/browser.ts')
  const dir=mkdtempSync(join(tmpdir(),'glow-revision-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const folder=join(dir,'assets')
  mkdirSync(folder)
  writeFileSync(join(folder,'order.css'),'a{display:block}')
  const file=(style:string,body:string)=>({name:'订单.html',mimeType:'text/html',
    buffer:Buffer.from('<!doctype html><html lang="zh"><title>确认订单</title>'+style+'<main><h1>订单</h1>'+body+'</main></html>')})
  const link='<a href="/pay">确认支付</a>'
  await withBrowser(async browser=>{
    const page=await browser.newPage({viewport:{width:320,height:760}})
    page.setDefaultTimeout(12000)
    try {
      await page.goto(s.url)
      await page.click('#compareBtn')
      await page.setInputFiles('#old',file('<link rel="stylesheet" href="assets/order.css">',link))
      await page.setInputFiles('#next',file('',''))
      await page.setInputFiles('#oldAssets',folder)
      await page.fill('#tabLimit','0')
      await page.check('#checkSize input[value="390x844"]')
      await page.check('#checkDark')
      await page.click('#check button[type=submit]')
      const pick=page.getByRole('button',{name:'选择修订版'})
      await pick.waitFor()
      assert.match(await page.innerText('.revision-action'),/390×844.*深色.*核对改前素材/)
      const chooser=page.waitForEvent('filechooser')
      await pick.press('Enter')
      await (await chooser).setFiles(file('<style>a{display:block}</style>',link))
      assert.equal(await page.evaluate(()=>document.activeElement?.id),'repeatCheck')
      assert.equal(await page.innerText('#assetSummary'),'已选 1 个素材')
      await page.getByRole('radio',{name:'浅色'}).check()
      await page.check('#checkVisual')
      await page.click('#repeatCheck')
      await page.waitForSelector('#report .check-delta')
      assert.match(await page.innerText('.check-delta'),/已核对改前的样式表.*本次未检出[\s\S]*链接变化/s)
      assert.match(await page.innerText('#report h2'),/深色.*1 个通过/)
      assert.equal(await page.locator('#report .compare-widths').count(),0)
      await page.locator('.check-delta .absent button').press('Enter')
      assert.match(await page.evaluate(()=>document.activeElement?.textContent ?? ''),/390×844.*深色/)
      assert.ok(await page.evaluate(()=>document.querySelector('main')!.scrollWidth<=document.querySelector('main')!.clientWidth))
      const saved=page.waitForEvent('download')
      await page.getByRole('button',{name:'下载带图对照'}).click()
      const offline=readFileSync(await (await saved).path(),'utf8')
      assert.match(offline,/已核对改前的样式表/)
      assert.doesNotMatch(offline,/order\.css|assets\/order|<script/i)
    } finally {await page.context().close()}
  })
})

test('单页工具导入时先验证改前 HTML、范围及实测尺寸，拒绝损坏的记录，不回传附加字段',async()=>{
  const {comparisonRecord}=await import('../src/comparison-recheck.ts')
  const html='<title>订单</title>',allow=['.sale']
  const record=(sizes:string[])=>comparisonRecord(html,allow,3,sizes.map(size=>({size,rules:[],targets:[]})))
  const against=record(['390x844'])
  const ok=await post('importCheck',{html,allow,against:{...against,extra:'private'}})
  assert.deepEqual(ok,{recheck:against})
  for(const body of [{html:html+' ',allow,against},{html,against},{html,allow,against:{...against,tabs:0}},
    {html,allow,against:record(['8192x8192'])},{html,allow,against:record(Array.from({length:14},(_,i)=>390+i+'x844'))}]) {
    assert.equal((await send('importCheck',body)).status,400)
  }
})

test('复查记录跨会话和命令行互通，只下载摘要，导入后显式复查且保留普通比较的选项',async t=>{
  const {withBrowser}=await import('../src/browser.ts')
  const {execFileSync}=await import('node:child_process')
  const dir=mkdtempSync(join(tmpdir(),'glow-check-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const before=join(dir,'原始.html'),after=join(dir,'修改.html'),saved=join(dir,'record.json')
  const html='\uFEFF<!doctype html><html lang="zh"><title>内部订单</title><main><h1 class="private-sale">订单</h1><a href="/private-pay">确认支付</a></main></html>'
  writeFileSync(before,html)
  writeFileSync(after,html.replace(/<a .*<\/a>/,''))
  await withBrowser(async browser=>{
    const page=await browser.newPage({viewport:{width:320,height:760}})
    page.setDefaultTimeout(18000)
    const select=async(next:string)=>{
      await page.click('#compareBtn')
      await page.setInputFiles('#old',before)
      await page.setInputFiles('#next',next)
      await page.locator('#check details:has(#allow) summary').click()
    }
    try {
      await page.goto(s.url)
      await select(after)
      await page.fill('#allow','.private-sale')
      await page.fill('#tabLimit','0')
      await page.check('#checkSize input[value="390x844"]')
      await page.check('#checkBoth')
      await page.check('#checkVisual')
      await page.click('#check button[type=submit]')
      const save=page.getByRole('button',{name:'下载复查记录'})
      await save.waitFor({timeout:12000}).catch(async e=>{throw new Error(await page.innerText('#status'),{cause:e})})
      const download=page.waitForEvent('download')
      await save.press('Enter')
      await (await download).saveAs(saved)
      const raw=readFileSync(saved,'utf8')
      const {recheck}=JSON.parse(raw)
      assert.deepEqual(Object.keys(JSON.parse(raw)),['recheck'])
      assert.equal(recheck.rows.length,2)
      assert.doesNotMatch(raw,/private|原始|修改|订单|确认支付|data:image|base64|<html|body|href/)
      const report=JSON.parse(execFileSync(process.execPath,['src/cli.ts','check',before,before,'--allow','.private-sale',
        '--against',saved,'--json'],{encoding:'utf8'}))
      assert.equal(report.delta.matched,1)
      assert.ok(report.delta.absent.length)
      await page.reload()
      await select(before)
      await page.setInputFiles('#recordFile',saved)
      await page.locator('#status').filter({hasText:'允许变化的范围'}).waitFor()
      assert.ok(!await page.isVisible('#repeatCheck'))
      await page.fill('#allow','.private-sale')
      await page.check('#checkVisual')
      await page.check('#showFields')
      await page.check('#tabPreview')
      const upload=page.waitForRequest(r=>r.url().endsWith('/api/importCheck'))
      await page.setInputFiles('#recordFile',{name:'cli.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({...report,details:'不应上传'}))})
      const posted=(await upload).postDataJSON()
      assert.deepEqual(posted.against,report.recheck)
      assert.doesNotMatch(JSON.stringify(posted),/不应上传|results/)
      await page.waitForSelector('#repeatCheck:focus')
      await page.locator('#forgetCheck').press('Enter')
      assert.ok(!await page.isVisible('#repeatCheck'))
      const picker=page.waitForEvent('filechooser')
      await page.getByRole('button',{name:'导入复查记录'}).press('Enter')
      await (await picker).setFiles(saved)
      await page.waitForSelector('#repeatCheck:focus')
      assert.match(await page.innerText('#repeatBox'),/浅色和深色[\s\S]*跳过键盘检查[\s\S]*390×844/)
      assert.equal(await page.inputValue('#tabLimit'),'24')
      for (const id of ['tabPreview','showFields','checkVisual','checkBoth']) assert.ok(!await page.isChecked('#'+id))
      assert.equal(await page.innerText('#report'),'')
      await page.setInputFiles('#recordFile',{name:'bad.json',mimeType:'application/json',buffer:Buffer.from('secret')})
      await page.locator('#status').filter({hasText:'找不到复查记录'}).waitFor()
      await page.locator('#repeatCheck').press('Enter')
      await page.waitForSelector('.check-delta')
      assert.match(await page.innerText('.check-delta'),/本次未检出[\s\S]*链接变化/)
      assert.match(await page.innerText('#report h2'),/2 个通过/)
      assert.ok(await page.evaluate(()=>document.querySelector('main')!.scrollWidth<=document.querySelector('main')!.clientWidth))
      await page.setInputFiles('#old',{name:'订单.png',mimeType:'image/png',buffer:Buffer.from(image.data,'base64')})
      assert.ok(!await page.isVisible('#importCheck') && !await page.isVisible('#repeatCheck'))
    } finally {await page.context().close()}
  })
})

test('单页工具导出可复查的离线报告，按需附带记录，导入不执行 HTML 或上传截图，下一次默认关闭',async t=>{
  const {withBrowser}=await import('../src/browser.ts')
  const dir=mkdtempSync(join(tmpdir(),'glow-report-import-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const path=join(dir,'report.html')
  const sample='test/fixtures/order-links.html'
  const options={before:image,after:image,size:'390x844',embedRecheck:true}
  for (const visual of [true,false]) assert.equal((await send('compare',{...options,visual})).status,400)
  await withBrowser(async browser=>{
    const page=await browser.newPage({viewport:{width:320,height:770}})
    page.setDefaultTimeout(18000)
    try {
      await page.goto(s.url)
      await page.click('#compareBtn')
      await page.setInputFiles('#old',sample)
      await page.setInputFiles('#next',sample)
      await page.fill('#tabLimit','0')
      assert.ok(!await page.isVisible('#embedRecheck'))
      await page.check('#checkVisual')
      await page.check('#embedRecheck')
      await page.uncheck('#checkVisual')
      assert.ok(!await page.isChecked('#embedRecheck'))
      await page.check('#checkVisual')
      await page.check('#embedRecheck')
      await page.click('#check button[type=submit]')
      const link=page.getByRole('button',{name:'下载带图对照'})
      await link.waitFor()
      assert.match(await page.innerText('#report'),/含全部截图和复查记录/)
      const [download]=await Promise.all([page.waitForEvent('download'),link.press('Enter')])
      await download.saveAs(path)
      const html=readFileSync(path,'utf8')
      assert.match(html,/下载复查记录/)
      await page.setInputFiles('#next',{name:'修订版.html',mimeType:'text/html',buffer:readFileSync(sample)})
      assert.ok(!await page.isChecked('#embedRecheck'))
      await page.fill('#tabLimit','9')
      await page.check('#checkVisual')
      await page.check('#embedRecheck')
      const seen:string[]=[]
      page.on('request',r=>{if(r.url().includes('untrusted')) seen.push(r.url())})
      const upload=page.waitForRequest('**/api/importCheck')
      const tail='<script>document.title="untrusted"</script><img src="/untrusted">'
      await page.setInputFiles('#recordFile',{name:'对照.html',mimeType:'text/html',buffer:Buffer.from(html+tail)})
      const data=(await upload).postDataJSON()
      assert.equal(data.against.tabs,0)
      assert.doesNotMatch(JSON.stringify(data),/data:image|untrusted|data:application|glowui-recheck/)
      await page.waitForSelector('#repeatCheck:focus')
      assert.ok(!await page.isChecked('#embedRecheck') && !await page.isChecked('#checkVisual'))
      assert.equal(await page.inputValue('#tabLimit'),'9')
      await page.check('#checkVisual')
      await page.click('#repeatCheck')
      await page.waitForSelector('.check-delta')
      assert.deepEqual(seen,[])
      assert.doesNotMatch(await page.title(),/untrusted/)
      const [next]=await Promise.all([page.waitForEvent('download'),link.press('Enter')])
      assert.doesNotMatch(readFileSync(await next.path(),'utf8'),/glowui-recheck|data:application\/json/)
    } finally {await page.context().close()}
  })
})

test('取件码错误提示保留在画面上，键盘可核对原控件与原错误提示，修复后复查只消除一处',async()=>{
  const {withBrowser}=await import('../src/browser.ts')
  const file='test/fixtures/pickup-error.html'
  await withBrowser(async browser=>{
    const page=await browser.newPage({viewport:{width:320,height:820},colorScheme:'dark'})
    page.setDefaultTimeout(18000)
    try {
      await page.goto(s.url)
      await page.click('#compareBtn')
      await page.setInputFiles('#old',file)
      await page.setInputFiles('#next',{name:'改后.html',mimeType:'text/html',
        buffer:Buffer.from(readFileSync(file,'utf8').replace(' aria-errormessage="private-expired"',''))})
      await page.check('#checkSize input[value="390x844"]')
      await page.check('#checkVisual')
      await page.click('#check button[type=submit]')
      const open=page.getByRole('button',{name:/查看原错误提示.*关联已断开/})
      await open.press('Enter')
      const marker=page.locator('#issueFrame i')
      await marker.waitFor()
      assert.equal(await page.innerText('#issueTitle'),'核对错误提示')
      assert.equal(await page.getAttribute('#issueFrame img','src'),await page.getAttribute('#vd-before','href'))
      const control=await marker.boundingBox()
      await page.getByRole('button',{name:'原错误提示',exact:true}).press('Space')
      assert.equal(await marker.getAttribute('data-pointer'),'errorHint')
      assert.match(await page.innerText('#issuePath'),/原错误提示.*main > p:nth-of-type\(1\)/)
      assert.ok((await marker.boundingBox())!.y>control!.y+control!.height)
      assert.doesNotMatch(await page.innerText('#issueDialog'),/private-|取件码已过期/)
      await page.keyboard.press('Escape')
      assert.ok(await open.evaluate(el=>el===document.activeElement))
      await page.setInputFiles('#next',file)
      await page.locator('#repeatCheck').press('Enter')
      await page.waitForSelector('.check-delta')
      assert.match(await page.innerText('.check-delta'),/本次未检出[\s\S]*错误提示关联变化/)
      assert.match(await page.innerText('#report h2'),/1 个通过/)
    } finally {await page.context().close()}
  })
})

test('配送单选题用键盘定位改前题目，切换后蓝框位于选项上方',async()=>{
  const {withBrowser}=await import('../src/browser.ts')
  const file='test/fixtures/delivery-options.html'
  await withBrowser(async browser=>{
    const page=await browser.newPage({viewport:{width:320,height:820},colorScheme:'dark'})
    page.setDefaultTimeout(18000)
    try {
      await page.goto(s.url)
      await page.click('#compareBtn')
      await page.setInputFiles('#old',file)
      await page.setInputFiles('#next',{name:'改后.html',mimeType:'text/html',
        buffer:Buffer.from(readFileSync(file,'utf8').replace('aria-labelledby="private-call"','aria-labelledby="private-receipt"'))})
      await page.check('#checkSize input[value="390x844"]')
      await page.check('#checkVisual')
      await page.click('#check button[type=submit]')
      const open=page.getByRole('button',{name:/查看原分组标题.*分组名称发生变化/})
      await open.press('Enter')
      const marker=page.locator('#issueFrame i')
      await marker.waitFor()
      assert.equal(await page.innerText('#issueTitle'),'核对分组标题')
      assert.equal(await page.getAttribute('#issueFrame img','src'),await page.getAttribute('#vd-before','href'))
      const control=await marker.boundingBox()
      await page.getByRole('button',{name:'原分组标题',exact:true}).press('Space')
      assert.equal(await marker.getAttribute('data-pointer'),'groupHint')
      assert.match(await page.innerText('#issuePath'),/原分组标题.*main > h2:nth-of-type\(1\)/)
      const heading=await marker.boundingBox()
      assert.ok(heading!.y+heading!.height<control!.y)
      assert.doesNotMatch(await page.innerText('#issueDialog'),/private-|电话联系/)
      await page.keyboard.press('Escape')
      assert.ok(await open.evaluate(el=>el===document.activeElement))
    } finally {await page.context().close()}
  })
})

test('点击标签的目标变化，键盘在同一改后局部内切换标签和关联控件',async()=>{
  const {withBrowser}=await import('../src/browser.ts')
  const file='test/fixtures/delivery-options.html'
  await withBrowser(async browser=>{
    const page=await browser.newPage({viewport:{width:320,height:820},colorScheme:'light'})
    page.setDefaultTimeout(18000)
    try {
      await page.goto(s.url)
      await page.click('#compareBtn')
      await page.setInputFiles('#old',file)
      await page.setInputFiles('#next',{name:'错绑.html',mimeType:'text/html',
        buffer:Buffer.from(readFileSync(file,'utf8').replace('for="private-receipt-yes"','for="private-receipt-no"'))})
      await page.check('#checkSize input[value="390x844"]')
      await page.check('#checkVisual')
      await page.click('#check button[type=submit]')
      const open=page.getByRole('button',{name:/查看标签和控件.*其他控件/})
      await open.press('Enter')
      const marker=page.locator('#issueFrame i')
      await marker.waitFor()
      assert.equal(await page.innerText('#issueTitle'),'核对标签关联')
      assert.equal(await page.getAttribute('#issueFrame img','src'),await page.getAttribute('#vd-after','href'))
      assert.equal(await marker.getAttribute('data-pointer'),'formLabel')
      const frame=await page.locator('#issueFrame').boundingBox(),label=await marker.boundingBox()
      await page.getByRole('button',{name:'关联控件',exact:true}).press('Space')
      assert.deepEqual(await page.locator('#issueFrame').boundingBox(),frame)
      assert.equal(await marker.getAttribute('data-pointer'),'labelTarget')
      assert.match(await page.innerText('#issuePath'),/关联控件.*span:nth-of-type\(2\) > input/)
      const control=await marker.boundingBox()
      assert.ok(control!.x>label!.x+label!.width)
      assert.ok(control!.x+control!.width<frame!.x+frame!.width-24)
      assert.doesNotMatch(await page.innerText('#issueDialog'),/private-|需要随包裹/)
      await page.keyboard.press('Escape')
      assert.ok(await open.evaluate(el=>el===document.activeElement))
    } finally {await page.context().close()}
  })
})

test('单选框互斥变化，能用键盘核对跨题和同题的两对选项',async()=>{
  const {withBrowser}=await import('../src/browser.ts')
  const file='test/fixtures/delivery-options.html'
  await withBrowser(async browser=>{
    const page=await browser.newPage({viewport:{width:320,height:820},colorScheme:'dark'})
    page.setDefaultTimeout(18000)
    try {
      await page.goto(s.url)
      await page.click('#compareBtn')
      await page.setInputFiles('#old',file)
      await page.setInputFiles('#next',{name:'单选错组.html',mimeType:'text/html',
        buffer:Buffer.from(readFileSync(file,'utf8').replace('name="receipt"','name="call"'))})
      await page.check('#checkSize input[value="390x844"]')
      await page.check('#checkVisual')
      await page.click('#check button[type=submit]')
      for (const cross of [true,false]) {
        const open=page.getByRole('button',{name:cross?/查看两个选项.*取消另一项/:/查看两个选项.*同时选中/})
        await open.press('Enter')
        const marker=page.locator('#issueFrame i')
        await marker.waitFor()
        assert.equal(await page.innerText('#issueTitle'),cross?'选项相互取消':'允许同时选中')
        assert.equal(await page.getAttribute('#issueFrame img','src'),await page.getAttribute('#vd-after','href'))
        assert.equal(await marker.getAttribute('data-pointer'),'radioA')
        const first=await marker.boundingBox(),frame=await page.locator('#issueFrame').boundingBox()
        await page.getByRole('button',{name:'选项 B',exact:true}).press('Space')
        assert.deepEqual(await page.locator('#issueFrame').boundingBox(),frame)
        assert.equal(await marker.getAttribute('data-pointer'),'radioB')
        const second=await marker.boundingBox()
        if (cross) assert.ok(second!.y>first!.y+first!.height)
        else assert.ok(second!.x>first!.x+first!.width)
        assert.doesNotMatch(await page.innerText('#issueDialog'),/private-|需要随包裹/)
        await page.keyboard.press('Escape')
        assert.ok(await open.evaluate(el=>el===document.activeElement))
      }
    } finally {await page.context().close()}
  })
})

for (const example of [
  {
    title:'弹层改指另一网点，键盘切换同目标按钮，修复后按一个入口计数',
    file:'test/fixtures/pickup-popover.html',
    change:(html:string)=>html.replace('popovertarget="private-east"','popovertarget="private-west"'),
    open:/查看两个按钮.*另一个浮层/,heading:'核对弹层按钮',first:'opener',second:'sameOverlay',button:'同目标按钮',
    fixed:/本次未检出[\s\S]*弹层目标变化（1 处）/,
  },
  {
    title:'折叠面板改为互斥，键盘切换两个标题，修复后按一组计数',
    file:'test/fixtures/pickup-faq.html',
    change:(html:string)=>html.replaceAll(/<details id="private-(east|west)"/g,'$& name="private-shops"'),
    open:/查看两个标题.*自动收起/,heading:'核对折叠面板',first:'panelA',second:'panelB',button:'标题 B',
    fixed:/本次未检出[\s\S]*面板自动收起（1 处）/,
  },
  {
    title:'线路图说明互换，键盘切换两张图片，修复后按一对计数',
    file:'test/fixtures/cycle-routes.html',
    change:(html:string)=>html.replace('南门向东过桥，沿河到灯塔','__').replace('南门向北进公园，绕湖到茶室','南门向东过桥，沿河到灯塔').replace('__','南门向北进公园，绕湖到茶室'),
    open:/查看两张图片.*互换/,heading:'核对图片说明',first:'imageA',second:'imageB',button:'图片 B',
    fixed:/本次未检出[\s\S]*图片说明互换（1 处）/,
  },
]) test(example.title,async()=>{
  const {withBrowser}=await import('../src/browser.ts')
  const {file}=example
  await withBrowser(async browser=>{
    const page=await browser.newPage({viewport:{width:320,height:820},colorScheme:'dark'})
    page.setDefaultTimeout(18000)
    try {
      await page.goto(s.url)
      await page.click('#compareBtn')
      await page.setInputFiles('#old',file)
      await page.setInputFiles('#next',{name:'错区.html',mimeType:'text/html',
        buffer:Buffer.from(example.change(readFileSync(file,'utf8')))})
      await page.check('#checkSize input[value="390x844"]')
      await page.check('#checkVisual')
      await page.click('#check button[type=submit]')
      const open=page.getByRole('button',{name:example.open})
      await open.press('Enter')
      const marker=page.locator('#issueFrame i')
      await marker.waitFor()
      assert.equal(await page.innerText('#issueTitle'),example.heading)
      assert.equal(await page.getAttribute('#issueFrame img','src'),await page.getAttribute('#vd-after','href'))
      assert.equal(await marker.getAttribute('data-pointer'),example.first)
      const first=await marker.boundingBox(),frame=await page.locator('#issueFrame').boundingBox()
      await page.getByRole('button',{name:example.button,exact:true}).press('Space')
      assert.deepEqual(await page.locator('#issueFrame').boundingBox(),frame)
      assert.equal(await marker.getAttribute('data-pointer'),example.second)
      assert.ok((await marker.boundingBox())!.y>first!.y+first!.height)
      assert.doesNotMatch(await page.innerText('#report'),/private-|周一至周六|07:00|灯塔|茶室/)
      await page.keyboard.press('Escape')
      assert.ok(await open.evaluate(el=>el===document.activeElement))
      await page.setInputFiles('#next',file)
      await page.locator('#repeatCheck').press('Enter')
      await page.waitForSelector('.check-delta')
      assert.match(await page.innerText('.check-delta'),example.fixed)
    } finally {await page.context().close()}
  })
})

test('比较后预览检查清单，可用键盘复制、下载；剪贴板不可用时选中全文，换文件清空',async()=>{
  const {withBrowser}=await import('../src/browser.ts')
  const file='test/fixtures/cycle-routes.html'
  await withBrowser(async browser=>{
    const page=await browser.newPage({viewport:{width:320,height:660},colorScheme:'dark'})
    page.setDefaultTimeout(18000)
    try {
      await page.goto(s.url)
      await page.evaluate(()=>Object.defineProperty(navigator,'clipboard',{value:{
        async writeText(text:string){
          if (document.body.dataset.copied) throw new Error('unavailable')
          document.body.dataset.copied=text
        },
      }}))
      await page.click('#compareBtn')
      await page.setInputFiles('#old',file)
      await page.setInputFiles('#next',{name:'private-path.html',mimeType:'text/html',
        buffer:Buffer.from(readFileSync(file,'utf8').replace('南门向东过桥，沿河到灯塔',''))})
      await page.check('#checkSize input[value="390x844"]')
      await page.click('#check button[type=submit]')
      const open=page.getByRole('button',{name:'分享检查清单'})
      await open.press('Enter')
      const dialog=page.getByRole('dialog',{name:'分享检查清单'})
      // 在同一个任务里关闭并重开，此时旧窗口的 close 事件还没派发。
      assert.equal(await open.evaluate(el=>{
        document.querySelector<HTMLDialogElement>('.checklist-dialog')!.close()
        ;(el as HTMLButtonElement).click()
        return document.querySelectorAll('.checklist-dialog').length
      }),1)
      const preview=dialog.getByRole('textbox'),text=await preview.inputValue()
      assert.match(text,/图片说明消失.*390×844/)
      assert.doesNotMatch(text,/灯塔|茶室|private|body|data:image/)
      assert.ok(await dialog.evaluate(el=>el.scrollWidth===el.clientWidth))
      const copy=dialog.getByRole('button',{name:'复制 Markdown'})
      await copy.press('Space')
      assert.equal(await page.evaluate(()=>document.body.dataset.copied),text)
      await copy.press('Enter')
      await page.getByText(/已选中全文/).waitFor()
      assert.equal(await preview.evaluate(el=>el===document.activeElement && el instanceof HTMLTextAreaElement &&
        el.selectionStart===0 && el.selectionEnd===el.value.length),true)
      const [download]=await Promise.all([page.waitForEvent('download'),dialog.getByRole('button',{name:'下载 .md'}).press('Enter')])
      assert.equal(download.suggestedFilename(),'glowui-checklist.md')
      assert.equal(readFileSync(await download.path(),'utf8'),text)
      await page.keyboard.press('Escape')
      assert.ok(await open.evaluate(el=>el===document.activeElement))
      await page.setInputFiles('#next',file)
      assert.equal(await open.count(),0)
      assert.equal(await page.locator('.checklist-dialog').count(),0)
    } finally {await page.context().close()}
  })
})

test('复查详情能在浅色结果中单独打开深色第七处，下一处仅在本组内循环',async()=>{
  const {withBrowser}=await import('../src/browser.ts')
  const file='test/fixtures/workshop-list.html', sample=readFileSync(file,'utf8')
  const upload=(source:string)=>({name:'课程.html',mimeType:'text/html',buffer:Buffer.from(source)})
  const draft=sample.replace(/ aria-label="加入[^"]+"/g,(label,i)=>i<sample.indexOf('13:00')?'':label)
  const revision=sample.replace(/ aria-label="加入[^"]+"/g,'')
  await withBrowser(async browser=>{
    const page=await browser.newPage({viewport:{width:340,height:820},colorScheme:'dark'})
    page.setDefaultTimeout(20000)
    try {
      await page.goto(s.url)
      await page.click('#compareBtn')
      await page.setInputFiles('#old',file)
      await page.setInputFiles('#next',upload(draft))
      await page.fill('#tabLimit','0')
      await page.check('#checkMany')
      await page.check('#checkSize input[value="390x844"]')
      await page.uncheck('#checkSize input[value="1440x900"]')
      await page.check('#checkSize input[value=""]')
      await page.fill('#checkSize input[type=number] >> nth=0','414')
      await page.fill('#checkSize input[type=number] >> nth=1','610')
      await page.check('#checkBoth')
      await page.click('#check button[type=submit]')
      await page.locator('#report .revision-action').waitFor()
      await page.setInputFiles('#next',upload(revision))
      await page.check('#checkVisual')
      await page.click('#repeatCheck')
      const delta=page.locator('.check-delta')
      await delta.waitFor()
      const current=page.locator('#report .compare-widths input:checked')
      const shot=()=>page.getAttribute('#report [id$="vd-after"]','href')
      const light=await shot()
      assert.match(await current.getAttribute('aria-label') ?? '',/390×844.*浅色/)
      let dark:string|null=null
      for(const [kind,items] of [['added',[4,5,6,7,4]],['kept',[1,2,3,1]]] as const) {
        const proof=delta.locator('.'+kind+' .delta-proof').nth(1)
        const summary=proof.locator('summary')
        assert.match(await summary.getAttribute('aria-label') ?? '',/390×844.*深色/)
        await summary.press('Enter')
        const open=proof.locator('.locate')
        await open.press('Enter')
        await page.locator('#issueFrame i').waitFor()
        dark=await page.getAttribute('#issueFrame img','src')
        assert.ok(dark && dark!==light)
        for (const [i,item] of items.entries()) {
          if (i) await page.press('#issueNext','Enter')
          const path=await page.innerText('#issuePath')
          assert.ok(path.includes('li:nth-child('+item+')'))
          assert.ok(path.includes('第 '+item+' 个按钮'))
        }
        await page.keyboard.press('Escape')
        assert.ok(await open.evaluate(el=>document.activeElement===el))
        assert.match(await current.getAttribute('aria-label') ?? '',/390×844.*浅色/)
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),340)
        await summary.press('Enter')
        await summary.press('Space')
        assert.equal(await open.count(),1)
      }
      const short=delta.locator('.added .delta-proof').nth(2)
      await short.locator('summary').press('Enter')
      await short.locator('.locate').waitFor()
      assert.match(await short.innerText(),/未在截图中标出[\s\S]*li:nth-child\(7\)/)
      assert.doesNotMatch(await short.innerText(),/li:nth-child\(4\)/)
      await delta.locator('.added li>button').nth(1).press('Enter')
      assert.ok(await shot()===dark)
    } finally {await page.context().close()}
  })
})

test('密集座位图可点选位置或按序号跳转，缩放、循环和重新打开时序号与框保持一致',async()=>{
  const {withBrowser}=await import('../src/browser.ts')
  const file='test/fixtures/theatre-seats.html'
  const text=readFileSync(file,'utf8').replace(/ aria-label="第[^"]+"/g,'')
  await withBrowser(async browser=>{
    const page=await browser.newPage({viewport:{width:320,height:610},hasTouch:true})
    page.setDefaultTimeout(18000)
    try {
      await page.goto(s.url)
      await page.click('#compareBtn')
      await page.setInputFiles('#old',file)
      await page.setInputFiles('#next',file)
      await page.fill('#tabLimit','0')
      await page.check('#checkSize input[value="390x844"]')
      await page.click('#check button[type=submit]')
      await page.locator('#report .revision-action').waitFor()
      await page.setInputFiles('#next',{name:'新座位表.html',mimeType:'text/html',buffer:Buffer.from(text)})
      await page.check('#checkVisual')
      await page.click('#repeatCheck')
      const proof=page.locator('.check-delta .added .delta-proof')
      await proof.locator('summary').press('Enter')
      const open=proof.locator('.locate')
      await open.press('Enter')
      const dialog=page.locator('#issueDialog'), marker=dialog.locator('#issueFrame i')
      await marker.waitFor()
      const chooser=dialog.getByRole('combobox',{name:'跳到截图中的位置'})
      assert.equal(await chooser.locator('option').count(),30)
      const check=async(n:number)=>{
        assert.equal(await chooser.inputValue(),String(n))
        assert.match(await page.innerText('#issuePath'),new RegExp('示例 '+n+'/30.*button:nth-child\\('+n+'\\)'))
        assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth))
      }
      await check(1)
      const origin=await marker.boundingBox()
      await chooser.pressSequentially('30')
      await check(30)
      const end=await marker.boundingBox()
      assert.ok(origin && end && end.x>origin.x && end.y>origin.y)
      await dialog.getByRole('button',{name:'下一处'}).press('Enter')
      await check(1)
      await dialog.getByRole('button',{name:'上一处'}).press('Enter')
      await check(30)
      assert.equal(await page.evaluate(()=>document.activeElement?.textContent),'上一处')
      await page.mouse.click(origin.x+origin.width/2,origin.y+origin.height/2)
      await check(1)
      // 320 像素屏幕上座位框小于 24 像素。点在右侧边线外仍可选中该座位。
      assert.ok(end.width<22)
      await page.touchscreen.tap(end.x+end.width+1,end.y+end.height/2)
      await check(30)
      await page.setViewportSize({width:844,height:390})
      assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth && el.scrollHeight<=el.clientHeight))
      await check(30)
      await page.press('#issueZoom','Enter')
      assert.ok(await page.isHidden('#issueSpots'))
      await chooser.selectOption('13')
      await check(13)
      assert.match(await page.innerText('#issueZoom'),/返回全图/)
      await page.press('#issueZoom','Enter')
      await check(13)
      assert.ok(await page.isVisible('#issueSpots'))
      await page.keyboard.press('Escape')
      assert.ok(await open.evaluate(el=>el===document.activeElement))
      await open.press('Enter')
      await marker.waitFor()
      await check(1)
      await page.keyboard.press('Escape')
      await proof.locator('summary').press('Enter')
      await page.locator('#report .finding .locate:visible').first().press('Enter')
      await marker.waitFor()
      assert.equal(await chooser.locator('option').count(),30)
      assert.equal(await chooser.inputValue(),'1')
      await page.keyboard.press('Escape')
      // 首次比较无需绕道保存、再导入复查记录，也能跳到任一处。
      await page.click('#check button[type=submit]')
      await page.locator('#report .check-delta').waitFor({state:'detached'})
      await page.locator('#report .finding .locate').press('Enter')
      await marker.waitFor()
      assert.equal(await chooser.locator('option').count(),30)
      await chooser.selectOption('30')
      await check(30)
    } finally {await page.context().close()}
  })
})

test('取书表单能用键盘对照大字和原字号，离线报告分别标在各自的真实位置',async()=>{
  const {withBrowser}=await import('../src/browser.ts')
  const {pathToFileURL}=await import('node:url')
  const id='reading-pickup', count=calls().length
  saveCase({id,title:'到店取书',platform:'web',source:{kind:'html',path:'shop.html'},locked:[],viewport:{width:390,height:844,scale:1}})
  writeFileSync(join(caseDir(id),'shop.html'),readFileSync('test/fixtures/pickup-reading.html'))
  await withBrowser(async b=>{
    const tab=await b.newPage({viewport:{width:320,height:740},colorScheme:'dark'})
    try {
      await tab.goto(s.url)
      await tab.locator('#records [data-id="'+id+'"]').click()
      const part=tab.locator('#nowReading')
      await part.getByRole('button',{name:'检查大字和间距'}).press('Enter')
      const open=part.getByRole('button',{name:/查看位置并对照.*当前选项/})
      await open.press('Enter')
      const dlg=tab.getByRole('dialog',{name:'阅读对照'})
      const mark=dlg.locator('i')
      await mark.waitFor()
      const top=()=>mark.evaluate(el=>(el as HTMLElement).style.top)
      const large=await top()
      await dlg.getByRole('button',{name:'原字号'}).press('Space')
      await mark.waitFor()
      assert.match(await dlg.locator('img').getAttribute('src') ?? '',/mode=normal/)
      assert.notEqual(await top(),large)
      await dlg.getByRole('button',{name:'字号 200%'}).press('Enter')
      await mark.waitFor()
      assert.equal(await top(),large)
      assert.equal(await dlg.evaluate(el=>el.scrollWidth-el.clientWidth),0)
      await tab.keyboard.press('Escape')
      assert.ok(await open.evaluate(el=>document.activeElement===el))
      await part.getByRole('button',{name:/加大间距/}).press('Space')
      await open.press('Enter')
      await mark.waitFor()
      assert.match(await dlg.locator('img').getAttribute('src') ?? '',/mode=spacing/)
      await tab.keyboard.press('Escape')
      await tab.getByLabel('附上截图').check()
      await tab.getByRole('button',{name:'保存原页面检查报告'}).click()
      await tab.getByText(/已保存到 .*checks-images.html/).waitFor()
    } finally {await tab.context().close()}
    const off=await b.newPage({viewport:{width:320,height:740},offline:true,javaScriptEnabled:false})
    try {
      const dir=join(runsDir(id),'.reading')
      const data=JSON.parse(readFileSync(join(dir,'report.json'),'utf8'))
      const p=data.tests[0].findings[0].locations[0]
      await off.goto(pathToFileURL(join(dir,'checks-images.html')).href)
      assert.equal(await off.locator('img').count(),3)
      const links=off.locator('li').filter({hasText:'当前选项'}).first().getByRole('link')
      assert.equal(await links.count(),2)
      for (const [i,label] of ['原字号','字号 200%'].entries()){
        await links.nth(i).press('Enter')
        assert.equal(await off.locator('figure:has(:target) figcaption').textContent(),label)
        const top=await off.locator('figure :target').evaluate(el=>parseFloat((el as HTMLElement).style.top))
        assert.ok(Math.abs(top-(i?p.box:p.normalBox).y)<0.001)
        await off.keyboard.press('Enter')
      }
      assert.equal(await off.evaluate(()=>document.documentElement.scrollWidth),320)
    } finally {await off.context().close()}
  })
  assert.equal(calls().length,count)
})

test('单页阅读检查能在主尺寸、窄屏和自定义深色之间切换，非法尺寸不替换上次报告',async()=>{
  const {withBrowser}=await import('../src/browser.ts')
  const id='reading-narrow', count=calls().length
  saveCase({id,title:'取书时段',platform:'web',source:{kind:'html',path:'wide.html'},locked:[],viewport:{width:390,height:844,scale:1}})
  const wide=readFileSync('test/fixtures/pickup-reading.html','utf8').replace('</style>','input,select,input[type=submit]{width:100%}</style>')
  writeFileSync(join(caseDir(id),'wide.html'),wide)
  await withBrowser(async b=>{
    const page=await b.newPage({viewport:{width:320,height:740}})
    page.setDefaultTimeout(12000)
    try {
      await page.goto(s.url)
      await page.locator('#records [data-id="'+id+'"]').click()
      const panel=page.locator('#nowReading'), size=panel.getByLabel('阅读检查尺寸')
      const start=panel.getByRole('button',{name:/检查大字和间距/})
      assert.equal(await size.inputValue(),'390x844')
      // 故意让后台状态先读到已保存的报告，检查请求随后才返回。
      let early:number|undefined
      await page.route('**/api/reading',async route=>{
        const response=await route.fetch()
        await page.waitForResponse(res=>res.url().includes('/api/state?'))
        await page.evaluate(()=>new Promise<void>(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))))
        early=await panel.locator('.read-status').count()
        await route.fulfill({response})
      },{times:1})
      await start.press('Enter')
      await panel.locator('.read-status:focus').filter({hasText:/390×844.*未发现新增问题/}).waitFor()
      assert.equal(early,0)
      await size.selectOption('320x740')
      await start.press('Space')
      await panel.locator('.read-status:focus').filter({hasText:/320×740.*1 种设置需确认/}).waitFor()
      assert.equal(await size.inputValue(),'320x740')
      assert.equal(await panel.locator('.finding.warn').count(),1)
      assert.match(await panel.locator('.finding.warn').innerText(),/当前选项/)
      await size.selectOption('')
      await panel.getByLabel('宽',{exact:true}).fill('375')
      await panel.getByLabel('高',{exact:true}).fill('700')
      await panel.getByLabel('按深色检查').check()
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),320)
      await start.press('Enter')
      await panel.locator('.read-status').filter({hasText:/375×700 深色/}).waitFor()
      assert.equal(await size.inputValue(),'375x700')
      assert.ok(await panel.getByLabel('按深色检查').isChecked())
      const history=panel.getByRole('group',{name:'已保存的阅读检查'})
      const rows=history.getByRole('button')
      assert.equal(await rows.count(),3)
      await rows.first().press('ArrowDown')
      const old=history.getByRole('button',{name:/320×740/})
      assert.equal(await old.getAttribute('aria-pressed'),'true')
      assert.equal(await size.inputValue(),'320x740')
      assert.ok(!await panel.getByLabel('按深色检查').isChecked())
      const source=await panel.locator('.read-shot img').evaluate(async(i:HTMLImageElement)=>{await i.decode();return i.src})
      assert.match(source,/record=320x740-light-p1/)
      assert.equal((await fetch(source.replace(/&t=\d+/,'&t=0'))).status,400)
      assert.equal((await fetch(source.replace('320x740-light-p1','..'))).status,400)
      const {auditPage}=await import('../src/audit.ts')
      assert.deepEqual((await auditPage(page)).map(x=>x.id),[])
      await panel.getByRole('button',{name:/查看位置并对照.*当前选项/}).press('Enter')
      const dialog=page.locator('#issueDialog')
      await dialog.getByRole('button',{name:'原字号'}).press('Enter')
      await dialog.locator('i').waitFor()
      assert.equal(await dialog.locator('img').evaluate((i:HTMLImageElement)=>i.naturalWidth),320)
      await page.keyboard.press('Escape')
      const include=panel.getByLabel('包含其他 2 组阅读检查')
      assert.ok(!await include.isChecked())
      await include.check()
      await panel.getByLabel('附上截图').check()
      await panel.getByRole('button',{name:'保存原页面检查报告'}).press('Enter')
      await panel.getByText(/已保存到 .*checks-readings-images.html/).waitFor()
      const html=readFileSync(join(runsDir(id),'.reading','checks-readings-images.html'),'utf8')
      assert.equal(html.match(/<img /g)?.length,9)
      assert.match(html,/320×740 浅色 · 第 1 屏 · 历史/)
      await start.press('Space')
      await history.getByRole('button',{name:/320×740.*最新/}).waitFor()
      assert.equal(await rows.count(),3)
      assert.equal((await fetch(source)).status,400)
    } finally {await page.context().close()}
  })
  const saved=()=>readFileSync(join(runsDir(id),'.reading','report.json'),'utf8')
  const before=saved()
  for (const extra of [{size:'0x844'},{size:'8192x8192'},{dark:'false'}]) assert.equal((await send('reading',{id,...extra})).status,400)
  assert.equal(saved(),before)
  assert.deepEqual(loadCase(id).viewport,{width:390,height:844,scale:1})
  assert.equal(calls().length,count)
})

test('单页配色对照不混用屏次，第二组加载失败后可单独重试', {timeout:70000}, async t=>{
  const {createServer}=await import('node:http')
  const {withBrowser}=await import('../src/browser.ts')
  const {reading}=await import('../src/pipeline.ts')
  let interrupt=false,offline=false
  const visits:string[]=[]
  const site=createServer((req,res)=>{
    if(req.url?.startsWith('/probe/')){
      visits.push(req.url)
      if(interrupt && req.url==='/probe/light') offline=true
      res.end('ok')
    } else if(offline){res.writeHead(503);res.end('Unavailable')}
    else {
      res.setHeader('content-type','text/html; charset=utf-8')
      res.end(`<!doctype html><html lang="zh"><title>订单</title>
        <style>body{margin:0;background:#fff;color:#222;color-scheme:light}header{height:740px}</style>
        <script>fetch('/probe/'+(matchMedia('(prefers-color-scheme:dark)').matches?'dark':'light'))</script>
        <header>订单</header><main>发货记录</main></html>`)
    }
  })
  await new Promise<void>((ok,fail)=>site.once('error',fail).listen(0,'127.0.0.1',ok))
  t.after(()=>site.close())
  const url='http://127.0.0.1:'+(site.address() as {port:number}).port
  const id='reading-pair',count=calls().length
  saveCase({id,title:'发货记录',platform:'web',source:{kind:'url',url},locked:[],viewport:{width:320,height:740,scale:1}})
  await reading(id,undefined,{dark:false,screen:2})
  await reading(id,undefined,{dark:true,screen:1})
  for (const extra of [{scheme:'system'},{scheme:'both',screen:3,dark:false,size:'320x740'}])
    assert.equal((await send('reading',{id,...extra})).status,400)
  await withBrowser(async browser=>{
    const tab=await browser.newPage({viewport:{width:320,height:740}})
    tab.setDefaultTimeout(18000)
    try {
      await tab.goto(s.url)
      await tab.locator('#records [data-id="'+id+'"]').click()
      const panel=tab.locator('#nowReading')
      const row=panel.getByRole('button',{name:/浅色 第 2 屏/})
      const compare=panel.getByRole('button',{name:'滑动对照浅色和深色'})
      await row.click()
      assert.equal(await compare.count(),0)
      assert.ok(await panel.getByLabel('按浅色检查').isChecked())
      interrupt=true
      visits.length=0
      await panel.getByRole('radio',{name:'两种都查'}).check()
      await panel.getByRole('button',{name:'重新检查大字和间距'}).click()
      await tab.locator('#status').filter({hasText:/浅色已保存.*重试时只查深色/}).waitFor()
      assert.equal(await compare.count(),0)
      const saved=(await state(id)).selected.reading
      assert.equal(saved.screen,2)
      assert.equal(saved.dark,false)
      offline=false
      await tab.locator('#retry').click()
      await compare.waitFor()
      assert.deepEqual(visits,['/probe/light','/probe/dark'])
      const current=(await state(id)).selected
      assert.equal(current.reading.screen,2)
      assert.equal(current.reading.dark,true)
      assert.deepEqual(current.history[0].report,saved)
      await panel.getByText(/保存时两张截图相同/).waitFor()
      await compare.press('Enter')
      const dialog=tab.getByRole('dialog',{name:/320×740 第 2 屏/})
      await dialog.getByRole('slider',{name:/浅色画面占比/}).waitFor()
      await dialog.locator('img').evaluateAll(imgs=>Promise.all(imgs.map(img=>(img as HTMLImageElement).decode())))
      assert.equal(await dialog.evaluate(e=>e.scrollWidth===e.clientWidth),true)
      await tab.keyboard.press('Escape')
      // 历史图失效时不能继续展示另一张，看上去像两图一致。
      await tab.route('**/img?*record=320x740-light-p2*',route=>route.abort())
      await compare.click()
      await dialog.getByRole('alert').waitFor()
      assert.equal(await dialog.locator('img').count(),0)
      await tab.keyboard.press('Escape')
      assert.equal(await tab.evaluate(()=>document.documentElement.scrollWidth),320)
      const {auditPage}=await import('../src/audit.ts')
      assert.deepEqual((await auditPage(tab)).map(x=>x.id),[])
    } finally {await tab.context().close()}
  })
  assert.equal(calls().length,count)
})

test('同一文字色在多组背景上实时试色，切换记录能定位到原本合格的文字',async()=>{
  const {withBrowser}=await import('../src/browser.ts')
  const {reading}=await import('../src/pipeline.ts')
  const id='ink-preview', count=calls().length
  saveCase({id,title:'预约凭证',platform:'web',source:{kind:'html',path:'ticket.html'},locked:[],viewport:{width:390,height:844,scale:1}})
  writeFileSync(join(caseDir(id),'ticket.html'),readFileSync('test/fixtures/receipt-contrast.html'))
  await reading(id)
  await reading(id,undefined,{size:{width:820,height:1180}})
  const saved=()=>readFileSync(join(runsDir(id),'.reading','report.json'),'utf8')
  const before=saved()
  await withBrowser(async b=>{
    const tab=await b.newPage({viewport:{width:320,height:740},colorScheme:'dark'})
    tab.setDefaultTimeout(10000)
    const errors:string[]=[]
    tab.on('pageerror',e=>errors.push(e.message))
    await tab.addInitScript(()=>{
      Object.defineProperty(navigator,'clipboard',{value:{writeText:async(text:string)=>{document.body.dataset.copied=text}}})
    })
    try {
      await tab.goto(s.url)
      await tab.locator('#records [data-id="'+id+'"]').click()
      const panel=tab.locator('#nowReading')
      const open=panel.getByRole('button',{name:'在 2 组背景上试色'}).first()
      await open.press('Enter')
      const trial=tab.getByRole('dialog',{name:'文字试色'})
      const color=trial.getByRole('textbox',{name:'文字色 HEX'})
      const status=trial.getByRole('status')
      const copy=trial.getByRole('button',{name:'复制色值'})
      assert.equal(await color.inputValue(),'#767676')
      assert.equal(await status.innerText(),'1 / 2 组达到门槛')
      const common=trial.getByRole('button',{name:'共用建议'})
      await common.press('Enter')
      assert.equal(await color.inputValue(),'#565656')
      assert.equal(await status.innerText(),'2 / 2 组达到门槛')
      await copy.click()
      assert.equal(await tab.locator('body').getAttribute('data-copied'),'#565656')
      await trial.getByLabel('选择文字色').fill('#123456')
      assert.equal(await color.inputValue(),'#123456')
      await color.fill('##bad')
      assert.equal(await color.getAttribute('aria-invalid'),'true')
      assert.ok(await copy.isDisabled())
      assert.ok(!await trial.locator('.ink-pair .ink-good').count())
      await color.fill('333')
      assert.equal(await trial.getByLabel('选择文字色').inputValue(),'#333333')
      assert.equal(await status.innerText(),'2 / 2 组达到门槛')
      await color.fill('#777777')
      assert.equal(await status.innerText(),'0 / 2 组达到门槛')
      assert.equal(await trial.evaluate(e=>e.scrollWidth<=e.clientWidth),true)
      await tab.keyboard.press('Escape')
      assert.ok(await open.evaluate(e=>e===document.activeElement))
      await panel.getByRole('button',{name:/390×844 浅色/}).click()
      await open.click()
      assert.equal(await common.count(),0)
      await trial.getByText(/没有一种不透明文字色/).waitFor()
      const row=trial.locator('.ink-use').nth(1)
      assert.match(await row.innerText(),/原色 4.59:1/)
      assert.match(await row.innerText(),/3.58:1 不足/)
      const {auditPage}=await import('../src/audit.ts')
      assert.deepEqual((await auditPage(tab)).map(i=>i.id),[])
      await row.getByRole('button',{name:/查看位置/}).press('Enter')
      const issue=tab.locator('#issueDialog')
      await issue.locator('i').waitFor()
      assert.match(await issue.innerText(),/body > main > footer > p/)
      assert.match(await issue.locator('img').getAttribute('src') ?? '',/record=390x844-light-p1/)
      await tab.keyboard.press('Escape')
      assert.equal(await color.inputValue(),'#767676')
      await trial.getByRole('button',{name:'原色'}).press('Enter')
      assert.match(await row.innerText(),/4.59:1 达标/)
      await trial.getByRole('button',{name:'关闭'}).click()
      assert.deepEqual(errors,[])
    } finally {await tab.context().close()}
  })
  assert.equal(saved(),before)
  assert.equal(calls().length,count)
})

test('方案对照在手机上推荐偏差更少的修正稿，补齐相同尺寸前不推荐，查看不确认',async()=>{
  const {withBrowser}=await import('../src/browser.ts')
  const {id}=await post('create',{...brief,title:'多方案看板',design:repairSpec})
  const {made:[run]}=await post('design',{id,agent:'claude',concepts:['规范修正样例']})
  const rows=loadRun(id,run).designAudit!.rows
  const {run:fixed}=await post('repairDesign',{id,run,picks:[
    {index:rows.findIndex(x=>x.label==='body · 字号'),value:'16px'},
    {index:rows.findIndex(x=>x.label==='内边距（上下）' && x.status==='review'),value:'12px'},
  ]})
  const count=calls().length
  await withBrowser(async b=>{
    const page=await b.newPage({viewport:{width:320,height:780},colorScheme:'dark'})
    page.setDefaultTimeout(8000)
    const errors:string[]=[]
    page.on('pageerror',e=>errors.push(e.message))
    try {
      const dlg=page.getByRole('dialog',{name:'方案对照',exact:true})
      async function open() {
        await page.goto(s.url)
        await page.getByRole('button',{name:/多方案看板/}).click()
        await page.getByRole('button',{name:'对照方案',exact:true}).click()
        await dlg.waitFor()
      }
      await open()
      const recommendation=dlg.getByRole('status')
      assert.match(await recommendation.innerText(),/建议先看方案 .*规范修正/)
      async function checkLocation(button:import('playwright-core').Locator,size:string|null) {
        await button.press('Enter')
        await page.waitForFunction((size)=>{
          const img=document.querySelector<HTMLImageElement>('#issueDialog[open] img')
          return img && img.naturalWidth>0 && new URL(img.src).searchParams.get('size')===size
        },size)
        const src=await page.locator('#issueFrame img').evaluate(img=>(img as HTMLImageElement).src)
        assert.equal(new URL(src).searchParams.get('run'),run)
        assert.match(await page.locator('#issueMessage').innerText(),/实测.*预期/)
        await page.locator('#issueFrame i').waitFor({state:'visible'})
        await page.keyboard.press('Escape')
        assert.ok(await dlg.isVisible())
        assert.ok(await button.evaluate(el=>document.activeElement===el))
      }
      await checkLocation(recommendation.getByRole('button',{name:/看方案.*示例，主画面/}).first(),null)
      assert.ok(await dlg.evaluate(d=>d.scrollWidth<=d.clientWidth+1))
      assert.equal(await dlg.locator('tbody tr').count(),2)
      const row=dlg.getByRole('row',{name:/主画面规范/})
      assert.match(await row.innerText(),/3 项待核对/)
      await row.getByText('查看记录').first().click()
      assert.match(await row.innerText(),/内边距/)
      await dlg.getByRole('button',{name:'滑动对照主画面'}).press('Enter')
      const slider=page.locator('#proof').getByRole('slider')
      await slider.press('ArrowRight')
      assert.equal(await slider.inputValue(),'51')
      const sources=await page.locator('#proof img').evaluateAll(imgs=>imgs.map(i=>new URL((i as HTMLImageElement).src).searchParams.get('run')))
      assert.deepEqual(new Set(sources),new Set([run,fixed]))
      await page.keyboard.press('Escape')
      const pick=(await state(id)).selected.runs.find((x:any)=>x.id===fixed)
      await dlg.getByRole('button',{name:'查看'+pick.name.split(' · ')[0],exact:true}).click()
      assert.match(await page.locator('#choices [aria-pressed=true]').innerText(),/规范修正/)
      assert.ok(!existsSync(join(caseDir(id),'baseline.html')))
      await post('fit',{id,run,sizes:['320x740']})
      const original=join(runDir(id,run),'fit','320x740','result.json')
      const scan=join(runDir(id,fixed),'fit','scan.json')
      mkdirSync(join(runDir(id,fixed),'fit'),{recursive:true})
      writeJson(scan,'原有布局切换点说明')
      const saved=readFileSync(original,'utf8')
      await post('reading',{id,run:fixed,size:'320x740',dark:true})
      await open()
      assert.match(await recommendation.innerText(),/检查范围不同/)
      assert.match(await dlg.innerText(),/未检查/)
      const picks=await dlg.getByRole('combobox').evaluateAll(nodes=>nodes.map(n=>(n as HTMLSelectElement).value))
      const fill=dlg.getByRole('button',{name:/一键补齐检查（2 组）/})
      assert.ok(await dlg.evaluate(d=>d.scrollWidth<=d.clientWidth+1))
      await fill.press('Enter')
      await dlg.getByText(/已补查 2 组/).waitFor({timeout:30000})
      assert.deepEqual(await dlg.getByRole('combobox').evaluateAll(nodes=>nodes.map(n=>(n as HTMLSelectElement).value)),picks)
      assert.equal(await fill.count(),0)
      assert.equal(readFileSync(original,'utf8'),saved)
      assert.equal(JSON.parse(readFileSync(scan,'utf8')),'原有布局切换点说明')
      assert.equal((await state(id)).selected.runs.find((x:any)=>x.id===run).reading.dark,true)
      assert.match(await recommendation.innerText(),/建议先看方案 .*规范修正/)
      const sizeRow=dlg.getByRole('row',{name:/320×740 规范/})
      await sizeRow.getByText('查看记录').first().click()
      await checkLocation(sizeRow.getByRole('button',{name:/查看位置/}).first(),'320x740')
      assert.ok(await dlg.evaluate(d=>d.scrollWidth<=d.clientWidth+1))
      await dlg.getByRole('button',{name:'滑动对照320×740',exact:true}).click()
      await page.waitForFunction(()=>[...document.querySelectorAll<HTMLImageElement>('#proof img')].length===2 &&
        [...document.querySelectorAll<HTMLImageElement>('#proof img')].every(i=>i.naturalWidth>0 && i.src.includes('size=320x740')))
      assert.equal(calls().length,count)
      assert.deepEqual(errors,[])
    } finally {await page.close()}
  })
})

test('跨尺寸修正预览在黑底识别主画面推荐色的风险，试用两处都达标的颜色并核对成稿', {timeout:60000},async()=>{
  const {withBrowser}=await import('../src/browser.ts')
  const design='---\nname: Pickup\ncolors:\n  paper: "#ffffff"\n  night: "#000000"\n  gray: "#737373"\n  muted: "#767676"\n---\n# Pickup'
  const {id}=await post('create',{...brief,title:'取货试色',size:'820x1180',design})
  const {made:[run]}=await post('design',{id,agent:'claude',concepts:['试色复核样例']})
  const count=calls().length, rows=loadRun(id,run).designAudit!.rows
  const index=rows.findIndex(x=>x.label==='文字颜色')
  assert.equal(rows[index].recommendation?.value,'#737373')
  const size='320x740-dark', picks=[{index,value:'#737373'}]
  await post('fit',{id,run,sizes:['320x740'],dark:true})
  const file=join(runDir(id,run),'fit',size,'after.png'), saved=readFileSync(file)
  const preview=await post('previewDesign',{id,run,picks,size})
  assert.equal(preview.width,320)
  assert.equal(preview.height,740)
  assert.equal(preview.previous,1)
  assert.equal(preview.review,0)
  assert.deepEqual(Buffer.from(preview.before,'base64'),saved)
  assert.deepEqual(preview.alternatives,[{index,value:'#767676'}])
  assert.doesNotMatch(JSON.stringify({...preview,png:null,before:null}),/取货|selector|body|nth-child/)
  for (const bad of ['320x740','../320x740-dark',null,[],123]) {
    assert.equal((await send('previewDesign',{id,run,picks,size:bad})).status,400)
  }
  writeFileSync(file,'已变化')
  assert.match((await (await send('previewDesign',{id,run,picks,size})).json() as any).error,/截图不同/)
  writeFileSync(file,saved)
  await withBrowser(async b=>{
    const page=await b.newPage({viewport:{width:320,height:800}})
    page.setDefaultTimeout(12000)
    try {
      await page.goto(s.url)
      await page.locator('#records [data-id="'+id+'"]').click()
      const panel=page.locator('#findings .design-audit').first()
      await panel.locator(':scope > summary').click()
      await panel.getByRole('checkbox',{name:/文字颜色/}).check()
      const menu=panel.getByRole('combobox',{name:'文字颜色的目标值'})
      assert.equal(await menu.inputValue(),'#737373')
      const sizeMenu=panel.getByRole('combobox',{name:'修正预览画面'})
      await sizeMenu.selectOption(size)
      const offer=panel.getByRole('button',{name:/试用 #767676/})
      await offer.waitFor()
      assert.match(await panel.innerText(),/4\.42.*4\.5/)
      assert.equal(await menu.inputValue(),'#737373')
      assert.equal(await panel.getByAltText('修正前截图').getAttribute('src'),'data:image/png;base64,'+saved.toString('base64'))
      assert.ok(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1))
      await offer.press('Enter')
      await panel.getByText(/预计待核对 1 → 0/).waitFor()
      assert.equal(await menu.inputValue(),'#767676')
      assert.equal(await sizeMenu.inputValue(),size)
      assert.equal(await offer.count(),0)
      assert.doesNotMatch(await panel.innerText(),/低于 4\.5/)
      assert.match(await panel.innerText(),/主画面文字对比度最低为 4\.54:1.*所选画面文字对比度最低为 4\.62:1/)
      assert.equal((await state(id)).selected.runs.length,1)
      const image=await panel.getByAltText('修正预览截图').getAttribute('src')
      await panel.getByRole('button',{name:'整屏对照'}).click()
      await page.locator('#proof[open]').waitFor()
      assert.match(await page.locator('#proof').innerText(),/320×740 深色/)
      await page.keyboard.press('Escape')
      await sizeMenu.selectOption('')
      await panel.getByText(/预计待核对 1 → 0/).waitFor()
      assert.equal(await menu.inputValue(),'#767676')
      assert.notEqual(await panel.getByAltText('修正预览截图').getAttribute('src'),image)
      await panel.getByRole('button',{name:'修正并复查'}).click()
      await page.locator('#findings .fix-result').waitFor()
      const fixed=(await state(id)).selected.runs.find((r:any)=>r.id!==run)
      await post('fit',{id,run:fixed.id,sizes:['320x740'],dark:true})
      assert.equal(image,'data:image/png;base64,'+readFileSync(join(runDir(id,fixed.id),'fit',size,'after.png'),'base64'))
      assert.deepEqual(readFileSync(file),saved)
      assert.equal(calls().length,count)
    } finally {await page.close()}
  })
})

// 保持记录时间不变，只替换已返回的截图，后续汇总仍须作废。
async function assertChangedImageStopsAdvice(body:object,size:string,file:string) {
  const original=readFileSync(file)
  const changed=await send('previewAll',body)
  const stream=changed.body!.pipeThrough(new TextDecoderStream()).getReader()
  let received='',replaced=false
  try {
    for (;;) {
      const {done,value}=await stream.read()
      if (done) break
      received+=value
      if (!replaced && received.includes('"size":'+JSON.stringify(size)) && !received.includes('"done":true')) {
        writeFileSync(file,'已替换')
        replaced=true
      }
    }
    assert.ok(replaced)
    assert.match(received,/截图已变化/)
    assert.doesNotMatch(received,/"done":true|"alternatives"/)
  } finally {writeFileSync(file,original)}
}

test('全尺寸预览逐张返回结果，排除只适合两张图的候选，缺图或没有共同合格色时不推荐', {timeout:90000},async()=>{
  const design='---\nname: Pickup\ncolors:\n  paper: "#FFFFFF"\n  night: "#000000"\n  dim: "#040404"\n  gray: "#737373"\n  medium: "#757575"\n  muted: "#767676"\n---\n# Pickup'
  const {id}=await post('create',{...brief,title:'全尺寸取货',size:'820x1180',design})
  const {made:[run]}=await post('design',{id,agent:'claude',concepts:['试色复核样例']})
  const count=calls().length, rows=loadRun(id,run).designAudit!.rows
  const index=rows.findIndex(x=>x.label==='文字颜色'), picks=[{index,value:'#737373'}]
  const sizes=['320x740-dark','390x844-dark']
  await post('fit',{id,run,sizes:['320x740','390x844'],dark:true})
  const body={id,run,picks,sizes,capture:true}
  const pair=await post('previewDesign',{id,run,picks,size:sizes[0]})
  assert.deepEqual(pair.alternatives,[{index,value:'#757575'}])
  const all=async()=>{
    const response=await send('previewAll',body)
    assert.equal(response.status,200)
    const text=await response.text()
    assert.doesNotMatch(text,/base64|取货|selector|nth-child|\.png|<html/)
    return text.trim().split('\n').map(line=>JSON.parse(line))
  }
  const results=await all()
  assert.deepEqual(results.slice(0,-1).map(x=>x.size),['',...sizes])
  const captures=results.at(-1).captures
  assert.deepEqual(captures.sizes,['',...sizes])
  const replay=await post('previewDesign',{id,run,picks,size:sizes[0],snapshot:captures.token})
  assert.equal(replay.fromBatch,true)
  assert.equal(replay.png,pair.png)
  assert.equal(replay.before,pair.before)
  assert.deepEqual(replay.boxes,pair.boxes)
  assert.deepEqual(replay.warnings,results[1].warnings)
  assert.deepEqual(replay.alternatives,[])
  assert.equal((await send('previewDesign',{id,run,picks,size:'321x740',snapshot:captures.token})).status,400)
  assert.match(results[2].warnings.join(''),/4\.32/)
  assert.deepEqual(results.at(-1).alternatives,[{index,value:'#767676'}])
  assert.equal(results.at(-1).themed,undefined)
  const [comparison]=results.at(-1).comparisons
  assert.equal(comparison.index,index)
  assert.deepEqual(comparison.columns,[{kind:'selected',value:'#737373'},{kind:'excluded',value:'#757575'},{kind:'suggested',value:'#767676'}])
  assert.deepEqual(comparison.rows.map((r:any)=>[r.size,r.minimum,...r.cells.map((x:any)=>x.ratio)]),[
    ['',4.5,'4.74:1','4.6:1','4.54:1'],
    ['320x740-dark',4.5,'4.42:1','4.55:1','4.62:1'],
    ['390x844-dark',4.5,'4.32:1','4.44:1','4.51:1']
  ])
  assert.deepEqual(comparison.rows[2].cells.map((x:any)=>x.pass),[false,false,true])
  for (const invalid of [[],[sizes[0]],[sizes[1],sizes[1]],['../x',sizes[1]],null])
    assert.equal((await send('previewAll',{...body,sizes:invalid})).status,400)
  const file=join(runDir(id,run),'fit',sizes[0],'after.png'), original=readFileSync(file)
  writeFileSync(file,'旧图')
  const partial=await all()
  assert.match(partial[1].error,/截图不同/)
  assert.equal(partial.at(-1).captures,undefined)
  assert.ok(partial[2].warnings.length)
  assert.equal(partial.at(-1).complete,false)
  assert.deepEqual(partial.at(-1).alternatives,[])
  assert.deepEqual(partial.at(-1).comparisons,[])
  assert.equal(partial.at(-1).themed,undefined)
  writeFileSync(file,original)
  const record=join(runDir(id,run),'fit',sizes[0],'result.json'), json=readFileSync(record,'utf8')
  const running=await send('previewAll',body)
  const reader=running.body!.pipeThrough(new TextDecoderStream()).getReader()
  const first=await reader.read()
  assert.match(first.value ?? '',/"size":""/)
  // 收到主画面后，另一窗口更新了布局检查，当前汇总不能再给旧条件下的建议。
  try {
    writeFileSync(record,JSON.stringify({...JSON.parse(json),checkedAt:123}))
    let rest=''
    for (;;) {
      const {done,value}=await reader.read()
      if (done) break
      rest+=value
    }
    assert.match(rest,/检查记录已变化/)
    assert.doesNotMatch(rest,/"done":true/)
  } finally { writeFileSync(record,json) }
  await assertChangedImageStopsAdvice(body,sizes[0],file)
  await assertChangedImageStopsAdvice(body,'',join(runDir(id,run),'after.png'))
  const {withBrowser}=await import('../src/browser.ts')
  await withBrowser(async browser=>{
    const page=await browser.newPage({viewport:{width:320,height:800}})
    page.setDefaultTimeout(20000)
    try {
      await page.goto(s.url)
      await page.locator('#records [data-id="'+id+'"]').click()
      const panel=page.locator('#findings .design-audit').first()
      await panel.locator(':scope > summary').click()
      await panel.getByRole('checkbox',{name:/文字颜色/}).check()
      await panel.getByRole('button',{name:/检查全部 3 个画面/}).click()
      const results=panel.locator('.preview-all')
      await results.getByText('已检查 3 个画面，2 个需留意').waitFor()
      const only=results.getByRole('checkbox',{name:'只看需留意的结果'})
      assert.equal(await only.count(),1)
      await only.press('Space')
      assert.equal(await results.getByRole('listitem').count(),2)
      const proof=results.locator('.color-proof')
      await proof.locator('summary').press('Enter')
      assert.match(await proof.innerText(),/#757575.*390×844 深色/)
      const table=proof.getByRole('table')
      assert.equal(await table.getByRole('row').count(),4)
      assert.match(await table.innerText(),/4\.44:1\s*偏低/)
      assert.ok(await panel.evaluate(p=>p.scrollWidth<=p.clientWidth+1))
      await table.getByRole('button',{name:/查看当前预览.*390×844 深色/}).press('Enter')
      await panel.locator('.preview-head').getByText(/预计待核对 1 → 0/).waitFor()
      assert.match(await panel.locator('.preview-head').innerText(),/本次检查截图/)
      assert.equal(await panel.getByRole('button',{name:'重新测量'}).count(),1)
      assert.equal(await panel.getByRole('combobox',{name:'修正预览画面'}).inputValue(),sizes[1])
      assert.equal(await panel.getByRole('combobox',{name:'文字颜色的目标值'}).inputValue(),'#737373')
      await results.getByRole('button',{name:'查看 320×740 深色'}).click()
      await panel.locator('.preview-head').getByText(/预计待核对 1 → 0/).waitFor()
      assert.equal(await panel.getByRole('button',{name:/试用 #757575/}).count(),0)
      assert.ok(await panel.evaluate(p=>p.scrollWidth<=p.clientWidth+1))
      await results.getByRole('button',{name:/试用 #767676/}).press('Enter')
      await results.getByText('已检查 3 个画面，未发现预览风险').waitFor()
      assert.equal(await only.count(),0)
      assert.equal(await results.getByRole('listitem').count(),3)
      assert.equal(await proof.count(),0)
      assert.match(await results.innerText(),/4\.51:1/)
      const menu=panel.getByRole('combobox',{name:'文字颜色的目标值'})
      assert.equal(await menu.inputValue(),'#767676')
      await menu.selectOption('#737373')
      assert.equal(await results.getByText(/未发现预览风险/).count(),0)
      // 重放刚才的缺图响应，筛选不能漏掉无法复核的记录，也不能沿用旧建议。
      await page.route('**/api/previewAll',route=>route.fulfill({body:partial.map(x=>JSON.stringify(x)+'\n').join('')}))
      await results.getByRole('button',{name:/检查全部/}).click()
      await results.getByText(/1 个画面无法复核/).waitFor()
      assert.equal(await only.isChecked(),false)
      await only.check()
      assert.equal(await results.getByRole('listitem').count(),2)
      assert.equal(await results.getByRole('button',{name:'查看 320×740 深色'}).isDisabled(),true)
      assert.equal(await results.getByRole('button',{name:'查看 390×844 深色'}).isEnabled(),true)
      assert.equal(await results.getByRole('button',{name:/试用/}).count(),0)
      assert.equal((await state(id)).selected.runs.length,1)
    } finally {await page.close()}
  })
  await post('fit',{id,run,sizes:['820x1180'],dark:true})
  sizes.push('820x1180-dark')
  const conflict=(await all()).at(-1)
  assert.equal(conflict.complete,true)
  assert.deepEqual(conflict.alternatives,[])
  assert.equal(conflict.themed,undefined)
  assert.equal(conflict.unresolved[0].index,index)
  assert.match(conflict.unresolved[0].reason,/全部画面达标/)
  assert.deepEqual(readFileSync(file),original)
  assert.equal(calls().length,count)
})

test('浅深色没有通用文字色时分开试用，阅读记录也要达标，撤销与另存保留正确配色',{timeout:100000},async()=>{
  const design='---\nname: Pickup\ncolors:\n  paper: "#FFFFFF"\n  night: "#121212"\n  dim: "#040404"\n  gray: "#737373"\n  medium: "#767676"\n  muted: "#808080"\n---\n# Pickup'
  const {id}=await post('create',{...brief,title:'浅深色取货',size:'820x1180',design})
  const {made:[run]}=await post('design',{id,agent:'claude',concepts:['试色复核样例']})
  const count=calls().length,index=loadRun(id,run).designAudit!.rows.findIndex(x=>x.label==='文字颜色')
  const picks=[{index,value:'#737373'}], themes={light:'#737373',dark:'#808080'}
  await post('fit',{id,run,sizes:['390x844'],dark:true})
  await post('reading',{id,run,size:'820x1180',dark:true})
  const {reading}=(await state(id)).selected.runs[0]
  const sizes=['390x844-dark','reading/820x1180-dark-p1/'+reading.checkedAt]
  const response=await send('previewAll',{id,run,picks,sizes})
  const stream=(await response.text()).trim().split('\n').map(x=>JSON.parse(x))
  const result=stream.at(-1)
  assert.deepEqual(result.alternatives,[])
  assert.deepEqual(result.themed,[{...picks[0],themes}])
  assert.deepEqual(result.comparisons[0].columns[1],{kind:'uniform',value:'#808080'})
  assert.deepEqual(result.comparisons[0].rows[0].cells[1],{ratio:'3.94:1',pass:false})
  assert.deepEqual(result.comparisons[0].rows.map((r:any)=>r.cells.at(-1).ratio),['4.74:1','5.19:1','4.74:1'])
  for (const invalid of [null,{light:'#737373'}, {...themes,dark:'#111111'}, {...themes,light:'#767676'}, {...themes,dark:'#737373'}]) {
    assert.equal((await send('previewDesign',{id,run,picks:[{...picks[0],themes:invalid}]})).status,400)
  }
  const {withBrowser}=await import('../src/browser.ts')
  await withBrowser(async browser=>{
    const page=await browser.newPage({viewport:{width:320,height:800}})
    page.setDefaultTimeout(25000)
    try {
      await page.goto(s.url)
      await page.locator('#records [data-id="'+id+'"]').click()
      const panel=page.locator('#findings .design-audit').first()
      await panel.locator(':scope > summary').click()
      await panel.getByRole('checkbox',{name:/文字颜色/}).check()
      const menu=panel.getByRole('combobox',{name:'文字颜色的目标值'})
      const all=panel.getByRole('button',{name:/检查全部 3 组/})
      const trial=panel.getByRole('button',{name:/分主题试用.*浅色 #737373.*深色 #808080/})
      await all.click()
      await panel.locator('.color-proof summary').press('Enter')
      assert.match(await panel.locator('.color-proof').innerText(),/单用 #808080 在 主画面 浅色 未达标/)
      await trial.press('Enter')
      await panel.getByText(/已检查 3 组，未发现预览风险/).waitFor()
      assert.match(await menu.locator('option:checked').innerText(),/浅色 #737373.*深色 #808080/)
      await panel.getByRole('button',{name:'撤销试用'}).press('Enter')
      assert.equal(await menu.inputValue(),'#737373')
      await all.click()
      await trial.press('Enter')
      await panel.getByText(/已检查 3 组，未发现预览风险/).waitFor()
      await panel.getByRole('combobox',{name:'修正预览画面'}).selectOption(sizes[0])
      await panel.locator('.preview-head').getByText(/5\.19:1/).waitFor()
      const image=await panel.getByAltText('修正预览截图').getAttribute('src')
      assert.ok(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1))
      assert.equal((await state(id)).selected.runs.length,1)
      await panel.getByRole('button',{name:'修正并复查'}).click()
      await page.locator('#findings .fix-result').waitFor()
      const fixed=(await state(id)).selected.runs.find((r:any)=>r.id!==run)
      await post('fit',{id,run:fixed.id,sizes:['390x844'],dark:true})
      assert.equal(image,'data:image/png;base64,'+readFileSync(join(runDir(id,fixed.id),'fit',sizes[0],'after.png'),'base64'))
      assert.match(readFileSync(join(runDir(id,fixed.id),'candidate.html'),'utf8'),/prefers-color-scheme: dark[\s\S]*#808080/)
      assert.equal(calls().length,count)
    } finally {await page.close()}
  })
})

test('页面主动选深色时，在同一系统偏好下预览浅色，试用后保存页面主题规则',{timeout:75000},async()=>{
  const design='---\nname: Order\ncolors:\n  paper: "#FFFFFF"\n  night: "#121212"\n  gray: "#737373"\n  muted: "#808080"\n---\n# Order'
  const {id}=await post('create',{...brief,title:'手动主题',size:'390x844',design})
  const {made:[run]}=await post('design',{id,agent:'claude',concepts:['手动主题订单']})
  const count=calls().length, report=loadRun(id,run).designAudit!
  const index=report.rows.findIndex(x=>x.label==='文字颜色')
  const value='#808080', picks=[{index,value}]
  const preview=await post('previewDesign',{id,run,picks,size:'theme'})
  assert.match(preview.warnings.join(''),/3\.94:1/)
  const rows=await numberTrial({id,run,picks,sizes:['theme']})
  assert.deepEqual(rows.slice(0,2).map(row=>[row.size,row.pageDark]),[['',true],['theme',false]])
  const pair={index,value,themes:{light:'#737373',dark:value,source:'data-theme'}}
  assert.deepEqual(rows.at(-1).themed,[pair])
  for(const source of ['data-bs-theme','style','class',undefined]) {
    assert.equal((await send('previewDesign',{id,run,picks:[{...pair,themes:{...pair.themes,source}}]})).status,400)
  }
  assert.equal((await send('previewAll',{id,run,picks,sizes:[]})).status,400)
  const original=readFileSync(join(runDir(id,run),'candidate.html'),'utf8')
  const {withBrowser}=await import('../src/browser.ts')
  await withBrowser(async browser=>{
    const page=await browser.newPage({viewport:{width:320,height:800}})
    page.setDefaultTimeout(20000)
    try {
      await page.goto(s.url)
      await page.locator('#records [data-id="'+id+'"]').click()
      const panel=page.locator('#findings .design-audit').first()
      await panel.locator(':scope > summary').click()
      await panel.getByRole('checkbox',{name:/文字颜色/}).check()
      await panel.getByRole('button',{name:/检查全部 2 个画面/}).click()
      const proof=panel.locator('.color-proof')
      await proof.locator('summary').press('Enter')
      await proof.getByRole('button',{name:/模拟页面浅色/}).press('Enter')
      await panel.locator('.preview-risk').getByText(/3\.94:1/).waitFor()
      const menu=panel.getByRole('combobox',{name:'修正预览画面'})
      assert.equal(await menu.inputValue(),'theme')
      await panel.getByRole('button',{name:/分主题试用/}).press('Enter')
      await panel.getByText(/已检查 2 个画面，未发现预览风险/).waitFor()
      await panel.locator('.preview-head').getByText(/4\.74:1/).first().waitFor()
      assert.equal(await menu.inputValue(),'theme')
      const image=await panel.getByAltText('修正预览截图').getAttribute('src')
      assert.ok(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1))
      await panel.getByRole('button',{name:'修正并复查'}).click()
      await page.locator('#findings .fix-result').waitFor()
      const fixed=(await state(id)).selected.runs.find((r:any)=>r.id!==run)
      const html=readFileSync(join(runDir(id,fixed.id),'candidate.html'),'utf8')
      assert.match(html,/<html[^>]*data-theme="dark"/)
      assert.doesNotMatch(html,/prefers-color-scheme/)
      const {openStatic,withCaseBrowser}=await import('../src/browser.ts')
      const c=loadCase(id)
      await withCaseBrowser(c,async renderer=>{
        const shot=await openStatic(renderer,html,{width:390,height:844},c.viewport.scale,undefined,'dark')
        try {
          await shot.page.evaluate(()=>document.documentElement.dataset.theme='light')
          assert.equal(image,'data:image/png;base64,'+(await shot.page.screenshot({animations:'disabled'})).toString('base64'))
        } finally {await shot.page.context().close()}
      })
      assert.equal(readFileSync(join(runDir(id,run),'candidate.html'),'utf8'),original)
      assert.equal(calls().length,count)
    } finally {await page.close()}
  })
})

test('分主题建议必须通过窄屏的另一页面主题，深色值随实测背景调整，无共同色时撤回',{timeout:95000},async()=>{
  const design='---\nname: Pickup\ncolors:\n  paper: "#FFFFFF"\n  night: "#121212"\n  gray: "#737373"\n  muted: "#808080"\n  brighter: "#888888"\n---\n# Pickup'
  const {id}=await post('create',{...brief,title:'窄屏取件码',size:'820x1180',design})
  const {made:[run]}=await post('design',{id,agent:'claude',concepts:['窄屏主题取件样例']})
  const count=calls().length, index=loadRun(id,run).designAudit!.rows.findIndex(x=>x.label==='文字颜色')
  const pick={index,value:'#737373'}, body={id,run,picks:[pick]}
  const sizes=['theme'], target=(dark:string)=>[{...pick,themes:{light:'#737373',dark,source:'data-theme'}}]
  const main=(await numberTrial({...body,sizes})).at(-1)
  assert.deepEqual(main.themed,target('#808080'))
  await post('fit',{id,run,sizes:['390x844'],dark:false})
  const size='theme/390x844'
  sizes.push('390x844',size)
  const fail=await post('previewDesign',{...body,size,picks:main.themed})
  assert.match(fail.warnings.join(''),/4\.17:1/)
  assert.equal(fail.pageDark,true)
  const wide=(await numberTrial({...body,sizes})).at(-1)
  assert.deepEqual(wide.themed,target('#888888'))
  const proof=wide.comparisons[0]
  assert.deepEqual(proof.rows.map((r:any)=>r.size),['',...sizes])
  assert.deepEqual(proof.rows[3].cells.at(-1),{value:'#888888',pass:true,ratio:'4.64:1'})
  const passed=await post('previewDesign',{...body,size,picks:wide.themed})
  assert.deepEqual(passed.warnings,[])
  assert.match(passed.readings.join(''),/4\.64:1/)
  await post('fit',{id,run,sizes:['320x740'],dark:true})
  sizes.push('320x740-dark','theme/320x740-dark')
  const conflict=(await numberTrial({...body,sizes})).at(-1)
  assert.equal(conflict.complete,true)
  assert.equal(conflict.themed,undefined)
  assert.equal(conflict.unresolved[0].index,index)
  assert.equal(calls().length,count)
})

test('页面主题覆盖窄屏与历史阅读，只有另一主题的大字裁切也必须拦下推荐并定位',{timeout:120000},async()=>{
  const design='---\nname: Order\ntypography:\n  body:\n    fontSize: 16px\n    lineHeight: 1.5\n---\n# Order'
  const {id}=await post('create',{...brief,title:'主题阅读取件',size:'820x1180',design})
  const {made:[run]}=await post('design',{id,agent:'claude',concepts:['取件主题交叉样例']})
  const count=calls().length,index=loadRun(id,run).designAudit!.rows.findIndex(x=>x.label==='body · 字号')
  const picks=[{index,value:'16px'}], body={id,run,picks}
  await post('fit',{id,run,sizes:['390x844'],dark:false})
  await post('reading',{id,run,size:'320x740',dark:true})
  await post('reading',{id,run,size:'390x844',dark:false})
  const {reading,history}= (await state(id)).selected.runs[0]
  const old='reading/'+history[0].key+'/'+history[0].report.checkedAt
  const latest='reading/390x844-light-p1/'+reading.checkedAt
  const sizes=['theme','390x844','theme/390x844',latest,'theme/'+latest,old,'theme/'+old]
  const rows=await numberTrial({...body,sizes})
  assert.deepEqual(rows.slice(0,8).map(r=>r.size),['',...sizes])
  assert.equal(rows.at(-1).complete,true)
  assert.deepEqual(rows.slice(0,8).map(r=>r.pageDark),[false,true,false,true,false,true,false,true])
  assert.ok(rows.slice(0,7).every(r=>!r.warnings.length))
  assert.equal(rows[7].mode,'large')
  assert.match(rows[7].warnings.join(''),/字号 200% · 新增文字裁切/)
  assert.equal((await send('previewAll',{...body,sizes:sizes.slice(0,-1)})).status,400)
  for(const size of ['theme/','theme/theme','theme/../390x844','theme/321x740','theme/'+old+'0'])
    assert.equal((await send('previewDesign',{...body,size})).status,400)
  const big=await post('previewDesign',{...body,size:'theme/'+old,mode:'large',snapshot:true})
  assert.equal(typeof big.snapshot,'string')
  const reuse={...body,size:'theme/'+old,snapshot:big.snapshot}
  assert.equal((await send('previewDesign',{...reuse,mode:'invalid'})).status,400)
  assert.equal((await send('previewDesign',{...reuse,mode:null})).status,400)
  assert.equal((await send('previewDesign',{...reuse,mode:'normal',size:old})).status,400)
  assert.equal((await send('previewDesign',{...reuse,mode:'spacing',picks:[]})).status,400)
  const cached=await post('previewDesign',{...reuse,mode:'spacing'})
  assert.equal(cached.reused,true)
  assert.equal(cached.snapshot,big.snapshot)
  const dir=runDir(id,run)
  for (const path of ['after.png','candidate.html',...['normal','large','spacing'].map(mode=>'reading/history/'+history[0].key+'/'+mode+'.png')]) {
    const file=join(dir,path), data=readFileSync(file)
    try {
      writeFileSync(file,'stale')
      const failed=await send('previewDesign',{...reuse,mode:'spacing'})
      assert.equal(failed.status,400,path)
      assert.doesNotMatch(await failed.text(),/base64|\.png|1234567890|selector/)
    } finally {writeFileSync(file,data)}
  }
  const normal=await post('previewDesign',{...body,size:'theme/'+old,mode:'normal'})
  const spaced=await post('previewDesign',{...body,size:'theme/'+old,mode:'spacing'})
  assert.equal(spaced.snapshot,undefined)
  for(const field of ['png','before','boxes','pageDark','riskModes','warnings','review','previous'])
    assert.deepEqual(cached[field],spaced[field],field)
  assert.equal(big.pageDark,true)
  assert.notEqual(big.png,normal.png)
  assert.notEqual(big.png,spaced.png)
  const {withBrowser}=await import('../src/browser.ts')
  await withBrowser(async b=>{
    const page=await b.newPage({viewport:{width:320,height:820}})
    page.setDefaultTimeout(35000)
    try {
      await page.goto(s.url)
      await page.locator('#records [data-id="'+id+'"]').click()
      const panel=page.locator('#findings .design-audit').first()
      await panel.locator(':scope > summary').click()
      await panel.getByRole('checkbox',{name:/body · 字号/}).check()
      await panel.getByRole('button',{name:/检查全部 8 组/}).click()
      const summary=panel.locator('.preview-all')
      await summary.getByText('已检查 8 组，1 组需留意').waitFor()
      const only=summary.getByRole('checkbox',{name:'只看需留意的结果'})
      assert.equal(await summary.getByRole('listitem').count(),8)
      await only.press('Space')
      assert.equal(await summary.getByRole('listitem').count(),1)
      assert.match(await summary.getByRole('status').innerText(),/显示 1 组/)
      await summary.getByRole('button',{name:/查看.*阅读 320×740.*模拟/}).press('Enter')
      const image=panel.getByAltText('修正预览截图')
      await image.waitFor()
      assert.equal(await panel.getByRole('combobox',{name:'修正预览画面'}).inputValue(),'theme/'+old)
      const modes=panel.getByRole('combobox',{name:'修正预览阅读模式'})
      assert.equal(await modes.inputValue(),'large')
      assert.match(await panel.locator('.preview-head').innerText(),/模拟页面深色 · 字号 200% · 本次检查截图/)
      assert.match(await panel.getByRole('combobox',{name:'修正预览画面'}).locator('option:checked').innerText(),/模拟页面深色/)
      assert.equal(await image.getAttribute('src'),'data:image/png;base64,'+big.png)
      await modes.selectOption('spacing')
      await image.waitFor()
      assert.match(await panel.locator('.preview-head').innerText(),/本次检查截图/)
      assert.equal(await image.getAttribute('src'),'data:image/png;base64,'+spaced.png)
      assert.equal(await only.isChecked(),true)
      assert.match(await panel.locator('.preview-head').innerText(),/模拟页面深色 · 加大间距/)
      const jump=panel.getByRole('button',{name:'查看字号 200%'})
      await jump.press('Enter')
      await image.waitFor()
      assert.equal(await modes.inputValue(),'large')
      assert.equal(await image.getAttribute('src'),'data:image/png;base64,'+big.png)
      assert.equal(await jump.count(),0)
      assert.match(await panel.locator('.preview-head').innerText(),/本次检查截图/)
      await only.press('Space')
      assert.equal(await summary.getByRole('listitem').count(),8)
      await panel.getByRole('button',{name:'重新测量'}).press('Enter')
      await image.waitFor()
      assert.doesNotMatch(await panel.locator('.preview-head').innerText(),/同次测量|本次检查截图/)
      assert.equal(await image.getAttribute('src'),'data:image/png;base64,'+big.png)
      assert.equal(await summary.getByRole('listitem').count(),0)
      const file=join(dir,'reading','history',history[0].key,'spacing.png')
      const saved=readFileSync(file)
      try {
        writeFileSync(file,'过期')
        await modes.selectOption('normal')
        await panel.getByText(/无法预览，.*已变化/).waitFor()
        assert.equal(await image.count(),0)
        assert.equal(await panel.getByRole('button',{name:'整屏对照'}).count(),0)
      } finally {writeFileSync(file,saved)}
      await panel.getByRole('button',{name:'重新测量'}).press('Enter')
      await image.waitFor()
      assert.equal(await image.getAttribute('src'),'data:image/png;base64,'+normal.png)
      assert.equal(await modes.inputValue(),'normal')
      assert.ok(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1))
    } finally {await page.close()}
  })
  const file=join(runDir(id,run),'reading','history',history[0].key,'large.png'), saved=readFileSync(file)
  try {
    writeFileSync(file,'stale')
    const partial=await numberTrial({...body,sizes})
    assert.equal(partial.at(-1).complete,false)
    assert.ok(partial[6].error && partial[7].error)
    assert.deepEqual(partial.at(-1).alternatives,[])
  } finally {writeFileSync(file,saved)}
  assert.equal(calls().length,count)
  assert.equal((await state(id)).selected.runs.length,1)
})

test('切换页面标记后画面没变或缺资源时，不把模拟当作有效证据',{timeout:50000},async()=>{
  const design='---\nname: Order\ncolors:\n  gray: "#737373"\n  muted: "#808080"\n---\n# Order'
  for (const [name,why] of [['主题标记测试',/画面没有变化/],['主题标记测试缺图测试',/未加载/]] as const) {
    const {id}=await post('create',{...brief,title:name,design})
    const {made:[run]}=await post('design',{id,agent:'claude',concepts:[name]})
    const index=loadRun(id,run).designAudit!.rows.findIndex(x=>x.label==='文字颜色')
    const rows=await numberTrial({id,run,picks:[{index,value:'#808080'}],sizes:['theme']})
    assert.match(rows[1].error,why)
    assert.doesNotMatch(JSON.stringify(rows),/missing-night|\.png/)
    assert.equal(rows.at(-1).complete,false)
    assert.equal(rows.at(-1).themed,undefined)
    assert.deepEqual(rows.at(-1).alternatives,[])
  }
})

test('分主题试色重放后若连带降低徽标的对比度，则不提供试用',{timeout:45000},async()=>{
  const design='---\nname: Pickup\ncolors:\n  paper: "#FFFFFF"\n  night: "#121212"\n  gray: "#737373"\n  muted: "#808080"\n---\n# Pickup'
  const {id}=await post('create',{...brief,title:'取货徽标',design})
  const {made:[run]}=await post('design',{id,agent:'claude',concepts:['分主题徽标']})
  const index=loadRun(id,run).designAudit!.rows.findIndex(x=>x.label==='文字颜色')
  await post('fit',{id,run,sizes:['390x844'],dark:true})
  const pick={index,value:'#737373'}, size='390x844-dark'
  const rows=await numberTrial({id,run,picks:[pick],sizes:[size]})
  assert.ok(rows.some(row=>row.testingThemes))
  assert.equal(rows.at(-1).complete,true)
  assert.equal(rows.at(-1).themed,undefined)
  assert.ok(!rows.at(-1).comparisons.some((x:any)=>x.columns.some((col:any)=>col.themes)))
  const preview=await post('previewDesign',{id,run,picks:[{...pick,themes:{light:'#737373',dark:'#808080'}}],size})
  assert.match(preview.warnings.join(''),/3\.94:1/)
  assert.equal((await state(id)).selected.runs.length,1)
})

test('阅读修正预览复现历史大字裁切，切换间距并与另存结果逐图一致', {timeout:90000},async()=>{
  const {id}=await post('create',{...brief,title:'取货码阅读',design:repairSpec})
  const {made:[run]}=await post('design',{id,agent:'claude',concepts:['取货码阅读样例']})
  const count=calls().length, index=loadRun(id,run).designAudit!.rows.findIndex(x=>x.label==='body · 字号')
  const picks=[{index,value:'16px'}], repair={id,run,picks}
  await post('reading',{id,run,size:'320x740',dark:true})
  await post('reading',{id,run,size:'390x844',dark:false})
  const {reading,history}= (await state(id)).selected.runs[0]
  const size='reading/'+history[0].key+'/'+history[0].report.checkedAt
  const sizes=['reading/390x844-light-p1/'+reading.checkedAt,size]
  const dir=join(runDir(id,run),'reading','history',history[0].key)
  const original=readFileSync(join(dir,'report.json'))
  for (const invalid of [{size,mode:'../x'},{size:size+'0',mode:'large'},{mode:'spacing'}])
    assert.equal((await send('previewDesign',{...repair,...invalid})).status,400)
  assert.equal((await send('previewAll',{...repair,sizes:[size]})).status,400)
  const large=await post('previewDesign',{...repair,size,mode:'large'})
  assert.match(large.warnings.join(''),/字号 200% · 新增文字裁切/)
  assert.doesNotMatch(large.warnings.join(''),/未达到修正值|1234567890/)
  assert.equal(large.before,readFileSync(join(dir,'large.png'),'base64'))
  assert.equal(large.review,large.previous-1)
  assert.ok(large.boxes.length)
  const {withBrowser}=await import('../src/browser.ts')
  let spacing=''
  await withBrowser(async b=>{
    const page=await b.newPage({viewport:{width:320,height:800}})
    page.setDefaultTimeout(18000)
    try {
      await page.goto(s.url)
      await page.locator('#records [data-id="'+id+'"]').click()
      const panel=page.locator('#findings .design-audit').first()
      await panel.locator(':scope > summary').click()
      await panel.getByRole('checkbox',{name:/body · 字号/}).check()
      const batch=panel.locator('.preview-all')
      await batch.getByRole('button',{name:'检查全部 3 组'}).click()
      await batch.getByText(/已检查 3 组，1 组需留意/).waitFor()
      await batch.getByRole('button',{name:'查看 阅读 320×740 深色'}).press('Enter')
      const mode=panel.getByRole('combobox',{name:'修正预览阅读模式'})
      assert.equal(await mode.inputValue(),'large')
      const preview=panel.getByAltText('修正预览截图')
      await preview.waitFor()
      assert.equal(await preview.getAttribute('src'),'data:image/png;base64,'+large.png)
      await panel.getByRole('button',{name:'整屏对照'}).click()
      await page.locator('#proof').getByRole('slider').press('ArrowRight')
      await page.keyboard.press('Escape')
      await mode.selectOption('spacing')
      await preview.waitFor()
      assert.equal(await panel.getByAltText('修正前截图').getAttribute('src'),'data:image/png;base64,'+readFileSync(join(dir,'spacing.png'),'base64'))
      spacing=(await preview.getAttribute('src'))!
      assert.ok(await panel.evaluate(p=>p.scrollWidth<=p.clientWidth+1))
    } finally {await page.close()}
  })
  await assertChangedImageStopsAdvice({...repair,sizes},sizes[0],join(runDir(id,run),'reading','large.png'))
  const file=join(dir,'spacing.png'), png=readFileSync(file)
  try {
    writeFileSync(file,'过期')
    assert.equal((await send('previewDesign',{...repair,size,mode:'large'})).status,400)
    const response=await send('previewAll',{...repair,sizes})
    const text=await response.text()
    assert.doesNotMatch(text,/1234567890|base64|selector|nth-child|取货码|\.png/)
    const rows=text.trim().split('\n').map(line=>JSON.parse(line))
    assert.match(rows[2].error,/截图不同/)
    assert.equal(rows.at(-1).complete,false)
    assert.deepEqual(rows.at(-1).alternatives,[])
  } finally {writeFileSync(file,png)}
  assert.deepEqual(readFileSync(join(dir,'report.json')),original)
  assert.equal((await state(id)).selected.runs.length,1)
  const {run:fixed}=await post('repairDesign',repair)
  await post('reading',{id,run:fixed,size:'320x740',dark:true})
  assert.equal(readFileSync(join(runDir(id,fixed),'reading','large.png'),'base64'),large.png)
  assert.equal('data:image/png;base64,'+readFileSync(join(runDir(id,fixed),'reading','spacing.png'),'base64'),spacing)
  assert.equal(calls().length,count)
})

test('阅读修正预览把仅有阅读记录的深色背景纳入通用色推荐', {timeout:45000},async()=>{
  const design='---\nname: Pickup\ncolors:\n  paper: "#FFFFFF"\n  night: "#000000"\n  dim: "#040404"\n  gray: "#737373"\n  medium: "#757575"\n  muted: "#767676"\n---\n# Pickup'
  const {id}=await post('create',{...brief,title:'阅读试色',size:'820x1180',design})
  const {made:[run]}=await post('design',{id,agent:'claude',concepts:['试色复核样例']})
  const index=loadRun(id,run).designAudit!.rows.findIndex(x=>x.label==='文字颜色')
  await post('fit',{id,run,sizes:['320x740'],dark:true})
  await post('reading',{id,run,size:'390x844',dark:true})
  const {reading}=(await state(id)).selected.runs[0]
  const sizes=['320x740-dark','reading/390x844-dark-p1/'+reading.checkedAt]
  const body={id,run,picks:[{index,value:'#737373'}],sizes}
  const records=readdirSync(runsDir(id))
  const response=await send('previewAll',body)
  assert.equal(response.status,200)
  const results=(await response.text()).trim().split('\n').map(x=>JSON.parse(x))
  assert.match(results[2].warnings.join(''),/4\.32/)
  assert.deepEqual(results.at(-1).alternatives,[{index,value:'#767676'}])
  assert.deepEqual(results.at(-1).comparisons[0].rows.map((r:any)=>r.size),['',...sizes])
  assert.deepEqual(readdirSync(runsDir(id)),records)
  await post('reading',{id,run,size:'390x844',dark:true})
  assert.equal((await send('previewAll',body)).status,400)
})

test('阅读修正预览能同时区分已有的大字裁切加重和间距新增裁切',async()=>{
  const {id}=await post('create',{...brief,title:'小屏取货',design:repairSpec})
  const {made:[run]}=await post('design',{id,agent:'claude',concepts:['取货码阅读样例']})
  const index=loadRun(id,run).designAudit!.rows.findIndex(x=>x.label==='body · 字号')
  await post('reading',{id,run,size:'360x800',dark:false})
  const {reading}=(await state(id)).selected.runs[0]
  const preview=await post('previewDesign',{id,run,picks:[{index,value:'16px'}],size:'reading/360x800-light-p1/'+reading.checkedAt,mode:'spacing'})
  assert.match(preview.warnings.join(''),/字号 200% · 文字裁切有所加重/)
  assert.match(preview.warnings.join(''),/加大间距 · 新增文字裁切/)
  assert.deepEqual(preview.riskModes,['large','spacing'])
  assert.equal(preview.before,readFileSync(join(runDir(id,run),'reading','spacing.png'),'base64'))
})

const numberSpec='---\nname: Booking\nspacing:\n  compact: 8px\n  regular: 12px\n  large: 16px\nrounded:\n  small: 4px\n---\n# Booking'
async function numberTrial(body:object) {
  const response=await send('previewAll',body)
  const text=await response.text()
  assert.equal(response.status,200,text)
  assert.doesNotMatch(text,/1234567890|2027-01-01|base64|nth-child|selector|<html/)
  return text.trim().split('\n').map(line=>JSON.parse(line))
}

test('规范数值试算按实测淘汰只适合主画面的间距，保留圆角并拒绝缺图的结果',async()=>{
  const {id}=await post('create',{...brief,title:'预约按钮',design:numberSpec})
  const {made:[run]}=await post('design',{id,agent:'claude',concepts:['预约按钮试算']})
  const callsBefore=calls().length, rows=loadRun(id,run).designAudit!.rows
  const index=rows.findIndex(x=>x.label==='内边距'), radius=rows.findIndex(x=>x.label==='圆角')
  const picks=[{index,value:'16px'},{index:radius,value:'4px'}]
  const main=await numberTrial({id,run,picks,sizes:[]})
  assert.match(main[0].warnings.join(''),/裁切/)
  assert.deepEqual(main.at(-1).dimensions,{tried:1,choices:[{index,value:'12px'}]})
  await post('fit',{id,run,sizes:['320x740']})
  const body={id,run,picks,sizes:['320x740']}
  const all=await numberTrial(body)
  assert.deepEqual(all.filter(x=>x.testing).map(x=>x.testing.value),['12px','8px'])
  assert.deepEqual(all.at(-1).dimensions,{tried:2,choices:[{index,value:'8px'}]})
  const [skipped]=all.at(-1).rejected
  assert.deepEqual(skipped.changes,[{index,value:'12px'}])
  assert.equal(skipped.size,'320x740')
  assert.match(skipped.reason,/文字.*裁切.*px/)
  assert.equal(skipped.trial,undefined)
  // 在第一档开始实测后更换另一窗口的检查记录，不得返回旧条件下的推荐。
  const file=join(runDir(id,run),'fit','320x740','result.json'), record=readFileSync(file,'utf8')
  const response=await send('previewAll',body)
  const reader=response.body!.pipeThrough(new TextDecoderStream()).getReader()
  let received=''
  try {
    for (;;) {
      const {value,done}=await reader.read()
      if (done) break
      received+=value
      if (value.includes('"testing"')) writeFileSync(file,JSON.stringify({...JSON.parse(record),checkedAt:123}))
    }
    assert.match(received,/检查记录已变化/)
    assert.doesNotMatch(received,/"done":true/)
  } finally {writeFileSync(file,record)}
  const chosen=[{index,value:'8px'},picks[1]]
  const trial=await numberTrial({...body,picks:chosen})
  assert.ok(trial.slice(0,-1).every(x=>!x.warnings.length))
  assert.equal(trial.at(-1).dimensions,undefined)
  assert.equal((await send('previewAll',{...body,sizes:[]})).status,400)
  const path=join(runDir(id,run),'fit','320x740','after.png'), png=readFileSync(path)
  try {
    writeFileSync(path,'过期')
    const stale=await numberTrial(body)
    assert.equal(stale.at(-1).complete,false)
    assert.equal(stale.at(-1).dimensions,undefined)
    assert.equal(stale.at(-1).rejected,undefined)
    assert.ok(!stale.some(x=>x.testing))
  } finally {writeFileSync(path,png)}
  assert.equal((await state(id)).selected.runs.length,1)
  assert.equal(calls().length,callsBefore)
})

test('规范数值试算排除解除裁切却使普通文字对比度不达标的字号',async()=>{
  const design='---\nname: Queue\ntypography:\n  normal:\n    fontSize: 22px\n  large:\n    fontSize: 25px\n---\n# Queue'
  const {id}=await post('create',{...brief,title:'弱对比度',design})
  const {made:[run]}=await post('design',{id,agent:'claude',concepts:['弱对比度试算']})
  const index=loadRun(id,run).designAudit!.rows.findIndex(x=>x.label==='字号')
  const selected={id,run,picks:[{index,value:'25px'}]}
  const results=await numberTrial({...selected,sizes:[],capture:true})
  assert.match(results[0].warnings.join(''),/裁切/)
  assert.deepEqual(results.at(-1).dimensions,{tried:1,choices:[]})
  assert.match(results.at(-1).rejected[0].reason,/对比度最低.*低于 4\.5/)
  const {captures,rejected}=results.at(-1)
  const proof=await post('previewDesign',{...selected,snapshot:captures.token,trial:rejected[0].trial})
  assert.deepEqual(proof.boxes,[])
  const smaller=await post('previewDesign',{id,run,picks:[{index,value:'22px'}]})
  assert.doesNotMatch(smaller.warnings.join(''),/裁切/)
  assert.match(smaller.warnings.join(''),/低于 4\.5/)
})

async function surfaceTrial(inPalette=false) {
  const design='---\nname: Receipt\ncolors:\n  paper: "#FFFFFF"\n  fog: "#EEEEEE"\n  dark: "#222222"\n  ink: "#686868"\n'+(inPalette?'  label: "#747474"\n':'')+'---\n# Receipt'
  const {id}=await post('create',{...brief,title:'取件背景',design})
  const {made:[run]}=await post('design',{id,agent:'claude',concepts:['取件背景试算']})
  const rows=loadRun(id,run).designAudit!.rows
  const index=rows.findIndex(x=>x.label==='背景色' && x.actual==='#FCFCFC')
  const ink=rows.findIndex(x=>x.label==='文字颜色' && x.actual==='#747474')
  assert.equal(rows[index].recommendation,undefined)
  return {id,run,index,ink,picks:[{index,value:'#EEEEEE'}]}
}

test('背景试算能单换底色或加选嵌套文字，窄屏排除无法通过的底色，不泄露路径',{timeout:65000},async()=>{
  const {id,run,picks,index,ink}=await surfaceTrial()
  const count=calls().length
  const preview=await post('previewDesign',{id,run,picks})
  assert.match(preview.warnings.join(''),/4\.02:1/)
  assert.equal(preview.canTry,true)
  const main=await numberTrial({id,run,picks,sizes:[]})
  assert.doesNotMatch(JSON.stringify(main),/receipt-action|receipt-label|取件详情|backdropOwner/)
  assert.deepEqual(main.at(-1).background,{changes:[{index,value:'#FFFFFF'}],evidence:[{index,minimum:4.5,before:'4.02:1',after:'4.67:1'}]})
  assert.deepEqual(main.at(-1).extension,{added:[ink],changes:[{index:ink,value:'#686868'}],evidence:[{index:ink,minimum:4.5,before:'4.02:1',after:'4.8:1'}]})
  await post('fit',{id,run,sizes:['320x740']})
  const all=await numberTrial({id,run,picks,sizes:['320x740']})
  assert.equal(all.at(-1).complete,true)
  assert.equal(all.at(-1).background,undefined)
  assert.deepEqual(all.at(-1).extension.changes,[{index:ink,value:'#686868'}])
  const [why]=all.at(-1).comparisons
  assert.equal(why.index,index)
  assert.deepEqual(why.columns,[{kind:'selected',value:'#EEEEEE'},{kind:'excluded',value:'#FFFFFF'}])
  assert.deepEqual(why.rows.map((r:any)=>r.cells[1]),[{ratio:'4.67:1',pass:true},{ratio:'4.47:1',pass:false}])
  assert.equal((await state(id)).selected.runs.length,1)
  assert.equal(calls().length,count)
})

test('背景试算在文字已符合规范时不改字色，任一尺寸不合适就撤回背景建议',{timeout:55000},async()=>{
  const {id,run,picks,index}=await surfaceTrial(true)
  const main=await numberTrial({id,run,picks,sizes:[]})
  assert.deepEqual(main.at(-1).background.changes,[{index,value:'#FFFFFF'}])
  assert.equal(main.at(-1).extension,undefined)
  await post('fit',{id,run,sizes:['320x740']})
  const all=await numberTrial({id,run,picks,sizes:['320x740']})
  assert.equal(all.at(-1).background,undefined)
  assert.equal(all.at(-1).extension,undefined)
  assert.equal(all.at(-1).backgroundBlocked,true)
})

test('背景试算先保留字色，再撤销并保留背景加选文字，另存与预览一致',{timeout:85000},async()=>{
  const {id,run,picks,ink}=await surfaceTrial()
  const count=calls().length
  const {withBrowser}=await import('../src/browser.ts')
  await withBrowser(async b=>{
    const page=await b.newPage({viewport:{width:320,height:850}})
    page.setDefaultTimeout(25000)
    try {
      await page.goto(s.url)
      await page.locator('#records [data-id="'+id+'"]').click()
      const panel=page.locator('#findings .design-audit').first()
      await panel.locator(':scope > summary').click()
      await panel.getByRole('checkbox',{name:/修正背景色.*实测 #FCFCFC/}).check()
      const text=panel.getByRole('checkbox',{name:/修正文字颜色.*实测 #747474/})
      const menu=panel.getByRole('combobox',{name:'背景色的目标值'})
      assert.equal(await menu.inputValue(),'')
      await menu.selectOption(picks[0].value)
      const batch=panel.locator('.preview-all'), check=batch.getByRole('button',{name:'试算其他规范值'})
      const bg=batch.getByRole('button',{name:'试用背景色 #EEEEEE → #FFFFFF'})
      const add=batch.getByRole('button',{name:'加选并试用 · 文字颜色 #747474 → #686868'})
      const pass=batch.getByText(/已检查 1 个画面，未发现预览风险/)
      await check.press('Enter')
      await bg.waitFor()
      await add.waitFor()
      assert.equal(await text.isChecked(),false)
      assert.equal(await menu.inputValue(),'#EEEEEE')
      assert.match(await batch.innerText(),/保留文字色.*只换背景/)
      assert.match(await batch.innerText(),/保留所选背景.*加选/)
      assert.ok(await panel.evaluate(p=>p.scrollWidth<=p.clientWidth+1))
      await bg.press('Enter')
      await pass.waitFor()
      assert.equal(await text.isChecked(),false)
      assert.equal(await menu.inputValue(),'#FFFFFF')
      await panel.getByRole('button',{name:'撤销试用'}).press('Enter')
      assert.equal(await menu.inputValue(),'#EEEEEE')
      await check.press('Enter')
      await add.press('Enter')
      await pass.waitFor()
      assert.equal(await menu.inputValue(),'#EEEEEE')
      assert.equal(await text.isChecked(),true)
      assert.equal(await panel.getByRole('combobox',{name:'文字颜色的目标值'}).inputValue(),'#686868')
      assert.equal((await state(id)).selected.runs.length,1)
      const preview=await panel.getByAltText('修正预览截图').getAttribute('src')
      const req=page.waitForRequest(r=>r.url().endsWith('/api/repairDesign'))
      await panel.getByRole('button',{name:'修正并复查'}).click()
      assert.deepEqual((await req).postDataJSON().picks,[...picks,{index:ink,value:'#686868'}])
      await panel.locator('.fix-result').waitFor()
      const fixed=(await state(id)).selected.runs.find((x:any)=>x.parent===run)
      assert.equal(fixed.designAudit.review,0)
      assert.equal(preview,'data:image/png;base64,'+readFileSync(join(runDir(id,fixed.id),'after.png'),'base64'))
      assert.equal(calls().length,count)
    } finally {await page.close()}
  })
})

async function inkLayoutTrial(concept='字号试色联动') {
  const spacing=concept==='取号三项试色'?'spacing:\n  compact: 8px\n  roomy: 16px\n':''
  const design='---\nname: Queue\ncolors:\n  paper: "#FFFFFF"\n  fog: "#F8F8F8"\n  night: "#000000"\n  tag: "#080808"\n  gray: "#878787"\n  medium: "#767676"\n  strong: "#727272"\n'+spacing+'typography:\n  normal:\n    fontSize: 22px\n  large:\n    fontSize: 25px\n---\n# Queue'
  const {id}=await post('create',{...brief,title:'排队取号',design})
  const {made:[run]}=await post('design',{id,agent:'claude',concepts:[concept]})
  const rows=loadRun(id,run).designAudit!.rows
  const font=rows.findIndex(x=>x.label==='字号'), ink=rows.findIndex(x=>x.label==='文字颜色')
  const picks=[{index:font,value:'25px'},{index:ink,value:'#878787'}]
  const changes=[{index:font,value:'22px'},{index:ink,value:'#727272'}]
  return {id,run,picks,changes,ink,padding:rows.findIndex(x=>x.label==='内边距')}
}

test('加选文字颜色只提示字号命中的组，试算整组所有位置，保留当前字号也能试色',{timeout:60000},async()=>{
  const {id,run,changes,ink,picks}=await inkLayoutTrial('取号加选文字色')
  const count=calls().length, rows=loadRun(id,run).designAudit!.rows
  assert.equal(rows[ink].actual,'#888888')
  assert.equal(rows[ink].count,2)
  assert.equal(rows.filter(r=>r.label==='文字颜色' && r.status==='review').length,2)
  const smaller=await post('previewDesign',{id,run,picks:[changes[0]]})
  assert.deepEqual(smaller.alternatives,[])
  assert.equal(smaller.canTry,true)
  for (const font of [changes[0],picks[0]]) {
    const all=await numberTrial({id,run,picks:[font],sizes:[]})
    const last=all.at(-1)
    assert.equal(last.mixed,undefined)
    assert.deepEqual(last.alternatives,[])
    assert.deepEqual(last.extension.added,[ink])
    assert.deepEqual(last.extension.changes,font===changes[0]?[changes[1]]:changes)
    assert.deepEqual(last.extension.evidence,[{index:ink,minimum:4.5,before:'3.33:1',after:'4.52:1'}])
  }
  assert.equal((await state(id)).selected.runs.length,1)
  assert.equal(calls().length,count)
})

test('加选文字颜色须主动同意，键盘撤销恢复勾选和手选色，另存只修正指定组',{timeout:90000},async()=>{
  const {id,run,changes}=await inkLayoutTrial('取号加选文字色')
  const count=calls().length
  const {withBrowser}=await import('../src/browser.ts')
  await withBrowser(async b=>{
    const page=await b.newPage({viewport:{width:320,height:850}})
    page.setDefaultTimeout(25000)
    const sent:{name:string;picks:typeof changes}[]=[]
    page.on('request',r=>{
      if (/\/api\/(previewAll|previewDesign|repairDesign)$/.test(r.url()))
        sent.push({name:r.url().split('/').at(-1)!,picks:r.postDataJSON().picks})
    })
    try {
      await page.goto(s.url)
      await page.locator('#records [data-id="'+id+'"]').click()
      const panel=page.locator('#findings .design-audit').first()
      await panel.locator(':scope > summary').click()
      const color=panel.getByRole('checkbox',{name:/修正文字颜色.*#888888/})
      const other=panel.getByRole('checkbox',{name:/修正文字颜色，实测 #777777/})
      const font=panel.getByRole('combobox',{name:'字号的目标值'})
      const ink=panel.getByRole('combobox',{name:'文字颜色的目标值'})
      await color.check()
      await ink.selectOption('#767676')
      await color.uncheck()
      sent.length=0
      await panel.getByRole('checkbox',{name:/修正字号/}).check()
      const batch=panel.locator('.preview-all')
      const check=batch.getByRole('button',{name:'试算其他规范值'})
      await check.press('Enter')
      const choice=batch.getByRole('button',{name:/加选并试用.*字号 25px → 22px.*文字颜色 #888888 → #727272/})
      await choice.waitFor()
      assert.match(await batch.innerText(),/尚未勾选.*#888888.*整组 2 处/)
      assert.equal(await color.isChecked(),false)
      assert.equal(await other.isChecked(),false)
      assert.equal(await font.inputValue(),'25px')
      assert.ok(sent.length && sent.every(x=>x.picks.length===1 && x.picks[0].index===changes[0].index))
      assert.ok(await panel.evaluate(p=>p.scrollWidth<=p.clientWidth+1))
      sent.length=0
      await choice.press('Enter')
      const clear=batch.getByText(/已检查 1 个画面，未发现预览风险/)
      await clear.waitFor()
      assert.equal(await color.isChecked(),true)
      assert.equal(await other.isChecked(),false)
      assert.equal(await ink.inputValue(),'#727272')
      assert.equal(await font.inputValue(),'22px')
      assert.match(await panel.innerText(),/已选 3 处/)
      assert.deepEqual(sent.filter(x=>x.name==='previewAll').map(x=>x.picks),[changes])
      await panel.getByRole('button',{name:'撤销试用'}).press('Enter')
      assert.equal(await color.isChecked(),false)
      assert.equal(await font.inputValue(),'25px')
      await color.check()
      assert.equal(await ink.inputValue(),'#767676')
      await color.uncheck()
      await font.selectOption('22px')
      await check.press('Enter')
      await batch.getByRole('button',{name:'加选并试用 · 文字颜色 #888888 → #727272'}).press('Enter')
      await clear.waitFor()
      assert.equal((await state(id)).selected.runs.length,1)
      await panel.getByRole('button',{name:'修正并复查'}).click()
      await panel.locator('.fix-result').waitFor()
      assert.deepEqual(sent.find(x=>x.name==='repairDesign')!.picks,changes)
      const fixed=(await state(id)).selected.runs.find((x:any)=>x.parent===run)
      assert.equal(fixed.designAudit.review,1)
      assert.equal(fixed.designAudit.rows.find((x:any)=>x.status==='review').actual,'#777777')
      assert.equal(calls().length,count)
    } finally {await page.close()}
  })
})

test('试色联动按新字号汇总背景，跨主题无通用色时分别试用，同一主题冲突时撤回',{timeout:120000},async()=>{
  const {id,run,picks,changes,ink}=await inkLayoutTrial()
  const count=calls().length
  const fontOnly=await numberTrial({id,run,picks:picks.slice(0,1),sizes:[]})
  assert.equal(fontOnly.at(-1).mixed,undefined)
  assert.equal(fontOnly.at(-1).contrastBlocked,true)
  assert.deepEqual(fontOnly.at(-1).extension.changes,[changes[0],{index:ink,value:'#767676'}])
  const main=await numberTrial({id,run,picks,sizes:[]})
  assert.deepEqual(main.at(-1).mixed.changes,[changes[0],{index:ink,value:'#767676'}])
  await post('reading',{id,run,size:'320x740'})
  const {reading}=(await state(id)).selected.runs[0]
  const key='reading/320x740-light-p1/'+reading.checkedAt
  const all=await numberTrial({id,run,picks,sizes:[key]})
  assert.deepEqual(all.filter(x=>x.testingMix).map(x=>x.testingMix),[changes])
  assert.deepEqual(all.at(-1).alternatives,[])
  assert.deepEqual(all.at(-1).mixed,{tried:1,changes,evidence:[{index:ink,minimum:4.5,before:'3.38:1',after:'4.52:1'}]})
  await post('fit',{id,run,sizes:['390x844'],dark:true})
  const sizes=[key,'390x844-dark']
  const combo=[changes[0],{...changes[1],themes:{light:'#727272',dark:'#878787'}}]
  const split=(await numberTrial({id,run,picks,sizes})).at(-1)
  assert.equal(split.complete,true)
  assert.deepEqual(split.mixed?.changes,combo)
  assert.deepEqual(split.mixed.evidence,[
    {index:ink,minimum:4.5,dark:false,before:'3.38:1',after:'4.52:1'},
    {index:ink,minimum:4.5,dark:true,before:'5.84:1',after:'5.84:1'}
  ])
  assert.equal(split.themed,undefined)
  assert.deepEqual(split.alternatives,[])
  const add=(await numberTrial({id,run,picks:[changes[0]],sizes})).at(-1)
  assert.deepEqual(add.extension?.added,[ink])
  assert.deepEqual(add.extension.changes,[combo[1]])
  assert.deepEqual(add.extension.evidence,[
    {index:ink,minimum:4.5,dark:false,before:'3.33:1',after:'4.52:1'},
    {index:ink,minimum:4.5,dark:true,before:'5.92:1',after:'5.84:1'}
  ])
  // 再加一张同属深色模式的浅灰底窄屏，不能让两张深色画面各用一档。
  await post('fit',{id,run,sizes:['360x800'],dark:true})
  sizes.push('360x800-dark')
  const conflict=await numberTrial({id,run,picks,sizes})
  assert.equal(conflict.at(-1).complete,true)
  assert.equal(conflict.at(-1).mixed,undefined)
  assert.equal(conflict.at(-1).contrastBlocked,true)
  assert.deepEqual(conflict.at(-1).dimensions,{tried:1,choices:[]})
  const blocked=await numberTrial({id,run,picks:[changes[0]],sizes})
  assert.equal(blocked.at(-1).complete,true)
  assert.equal(blocked.at(-1).extension,undefined)
  assert.equal(blocked.at(-1).relatedBlocked,true)
  assert.equal(calls().length,count)
})

test('页面深色取号时先征得加选同意，撤销恢复手选色，联合试用后另存的主题和字号都正确',{timeout:100000},async()=>{
  const {id,run}=await inkLayoutTrial('取号页面主题')
  const count=calls().length
  assert.deepEqual(loadRun(id,run).designAudit!.pageTheme,{source:'data-theme',dark:true})
  const {withBrowser}=await import('../src/browser.ts')
  await withBrowser(async b=>{
    const page=await b.newPage({viewport:{width:320,height:850},colorScheme:'light'})
    page.setDefaultTimeout(30000)
    try {
      await page.goto(s.url)
      await page.locator('#records [data-id="'+id+'"]').click()
      const panel=page.locator('#findings .design-audit').first()
      await panel.locator(':scope > summary').click()
      const ink=panel.getByRole('checkbox',{name:/修正文字颜色/})
      const color=panel.getByRole('combobox',{name:'文字颜色的目标值'})
      const font=panel.getByRole('combobox',{name:'字号的目标值'})
      await ink.check()
      await color.selectOption('#767676')
      await ink.uncheck()
      await panel.getByRole('checkbox',{name:/修正字号/}).check()
      const batch=panel.locator('.preview-all')
      const check=batch.getByRole('button',{name:/检查全部 2 个画面/})
      await check.press('Enter')
      const add=batch.getByRole('button',{name:/加选并试用.*字号 25px → 22px.*文字颜色 #888888 → 浅色 #727272.*深色 #878787/})
      await add.waitFor()
      const message=await batch.innerText()
      assert.match(message,/尚未勾选.*同时修改整组 1 处/)
      assert.match(message,/跟随页面主题/)
      const ratios=batch.locator('.theme-ratio')
      assert.match(await ratios.filter({hasText:'浅色用'}).textContent() ?? '',/浅色用 #727272.*3\.33:1 → 4\.52:1/)
      assert.match(await ratios.filter({hasText:'深色用'}).textContent() ?? '',/深色用 #878787.*5\.92:1 → 5\.84:1/)
      assert.equal(await ink.isChecked(),false)
      assert.equal(await font.inputValue(),'25px')
      assert.ok(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1))
      await add.press('Enter')
      const clear=batch.getByText('已检查 2 个画面，未发现预览风险')
      await clear.waitFor()
      assert.equal(await ink.isChecked(),true)
      assert.equal(await color.inputValue(),'themes')
      assert.equal(await font.inputValue(),'22px')
      await panel.getByRole('button',{name:'撤销试用'}).press('Enter')
      assert.equal(await ink.isChecked(),false)
      assert.equal(await font.inputValue(),'25px')
      await ink.check()
      assert.equal(await color.inputValue(),'#767676')
      await color.selectOption('#878787')
      await check.press('Enter')
      await batch.getByRole('button',{name:/一起试用.*字号 25px → 22px.*文字颜色 #878787 → 浅色 #727272.*深色 #878787/}).press('Enter')
      await clear.waitFor()
      assert.equal((await state(id)).selected.runs.length,1)
      const preview=panel.getByAltText('修正预览截图')
      await preview.waitFor()
      const main=await preview.getAttribute('src')
      await batch.getByRole('button',{name:'查看 模拟页面浅色'}).click()
      await preview.waitFor()
      assert.match(await panel.locator('.preview-head').innerText(),/4\.52:1/)
      await panel.getByRole('button',{name:'修正并复查'}).click()
      await panel.locator('.fix-result').waitFor()
      const fixed=(await state(id)).selected.runs.find((r:any)=>r.parent===run)
      const dir=runDir(id,fixed.id)
      assert.equal(main,'data:image/png;base64,'+readFileSync(join(dir,'after.png'),'base64'))
      await page.setContent(readFileSync(join(dir,'candidate.html'),'utf8'))
      assert.equal(await page.locator('html').getAttribute('data-theme'),'dark')
      for (const theme of ['light','dark']) {
        await page.evaluate(value=>document.documentElement.setAttribute('data-theme',value),theme)
        assert.deepEqual(await page.locator('p').evaluate(p=>[getComputedStyle(p).fontSize,getComputedStyle(p).color,p.scrollWidth<=p.clientWidth]),
          ['22px',theme==='dark'?'rgb(135, 135, 135)':'rgb(114, 114, 114)',true])
      }
      assert.equal(calls().length,count)
    } finally {await page.close()}
  })
})

test('试色联动先试排版，只有同时换字号、内边距和文字色才能通过时一起返回',async()=>{
  const {id,run,picks,ink,changes,padding}=await inkLayoutTrial('取号三项试色')
  const result=await numberTrial({id,run,picks:[...picks,{index:padding,value:'16px'}],sizes:[]})
  const last=result.at(-1)
  assert.deepEqual(last.dimensions,{tried:2,choices:[],pairsTried:1})
  assert.deepEqual(last.mixed.changes,[changes[0],{index:padding,value:'8px'},{index:ink,value:'#767676'}])
  const preview=await post('previewDesign',{id,run,picks:last.mixed.changes})
  assert.deepEqual(preview.warnings,[])
})

test('试色联动重放时发现新颜色降低了嵌套标签的对比度，拒绝推荐',async()=>{
  const {id,run,picks,ink,changes}=await inkLayoutTrial('跟随文字色的底色')
  const result=await numberTrial({id,run,picks,sizes:[]})
  const candidate=[changes[0],{index:ink,value:'#767676'}]
  assert.deepEqual(result.filter(x=>x.testingMix).map(x=>x.testingMix),[candidate])
  assert.deepEqual(result.at(-1).mixed,{tried:1,changes:[],evidence:[]})
  const preview=await post('previewDesign',{id,run,picks:candidate})
  assert.match(preview.warnings.join(''),/低于 4\.5/)
})

test('试色联动展示最低对比度，键盘一起试用并撤销两项，另存与预览一致',{timeout:90000},async()=>{
  const {id,run}=await inkLayoutTrial()
  const count=calls().length
  await post('reading',{id,run,size:'320x740'})
  const {withBrowser}=await import('../src/browser.ts')
  await withBrowser(async b=>{
    const page=await b.newPage({viewport:{width:320,height:850}})
    page.setDefaultTimeout(30000)
    try {
      await page.goto(s.url)
      await page.locator('#records [data-id="'+id+'"]').click()
      const panel=page.locator('#findings .design-audit').first()
      await panel.locator(':scope > summary').click()
      for (const label of ['字号','文字颜色']) await panel.getByRole('checkbox',{name:new RegExp('修正'+label)}).check()
      const batch=panel.locator('.preview-all')
      const font=panel.getByRole('combobox',{name:'字号的目标值'}), ink=panel.getByRole('combobox',{name:'文字颜色的目标值'})
      const values=()=>Promise.all([font.inputValue(),ink.inputValue()])
      const choice=batch.getByRole('button',{name:/一起试用.*字号 25px → 22px.*文字颜色 #878787 → #727272/})
      const check=batch.getByRole('button',{name:'检查全部 2 组'})
      await check.press('Enter')
      await choice.waitFor()
      assert.match(await batch.innerText(),/最低对比度从 3\.38:1 提高到 4\.52:1，达到 4\.5:1/)
      assert.deepEqual(await values(),['25px','#878787'])
      assert.ok(await panel.evaluate(p=>p.scrollWidth<=p.clientWidth+1))
      const clear=batch.getByText(/已检查 2 组，未发现预览风险/)
      await choice.press('Enter')
      await clear.waitFor()
      assert.deepEqual(await values(),['22px','#727272'])
      await panel.getByRole('button',{name:'撤销试用'}).press('Enter')
      assert.deepEqual(await values(),['25px','#878787'])
      assert.equal(await batch.locator('li').count(),0)
      assert.equal((await state(id)).selected.runs.length,1)
      await check.press('Enter')
      await choice.press('Enter')
      await clear.waitFor()
      const preview=await panel.getByAltText('修正预览截图').getAttribute('src')
      await panel.getByRole('button',{name:'修正并复查'}).click()
      await panel.locator('.fix-result').waitFor()
      const fixed=(await state(id)).selected.runs.find((x:any)=>x.parent===run)
      assert.equal(fixed.designAudit.review,0)
      assert.equal(preview,'data:image/png;base64,'+readFileSync(join(runDir(id,fixed.id),'after.png'),'base64'))
      assert.equal(calls().length,count)
    } finally {await page.close()}
  })
})

test('规范数值试算在深色大字发现裁切，键盘试用后复核全部画面，旧建议清空', {timeout:80000},async()=>{
  const design='---\nname: Pickup\ntypography:\n  small:\n    fontSize: 14px\n  normal:\n    fontSize: 16px\n---\n# Pickup'
  const {id}=await post('create',{...brief,title:'大字取件',design})
  const {made:[run]}=await post('design',{id,agent:'claude',concepts:['取件字号试算']})
  const count=calls().length
  await post('reading',{id,run,size:'320x740',dark:true})
  const {withBrowser}=await import('../src/browser.ts')
  await withBrowser(async b=>{
    const page=await b.newPage({viewport:{width:320,height:800}})
    page.setDefaultTimeout(25000)
    try {
      await page.goto(s.url)
      await page.locator('#records [data-id="'+id+'"]').click()
      const panel=page.locator('#findings .design-audit').first()
      await panel.locator(':scope > summary').click()
      await panel.getByRole('checkbox',{name:/修正字号/}).check()
      const batch=panel.locator('.preview-all')
      const menu=panel.getByRole('combobox',{name:'字号的目标值'})
      assert.equal(await menu.inputValue(),'16px')
      await batch.getByRole('button',{name:'检查全部 2 组'}).press('Enter')
      const trial=batch.getByRole('button',{name:/试用字号 14px/})
      await trial.waitFor()
      assert.match(await batch.innerText(),/字号 200% · 新增文字裁切/)
      assert.equal(await menu.inputValue(),'16px')
      assert.ok(await panel.evaluate(p=>p.scrollWidth<=p.clientWidth+1))
      await trial.press('Enter')
      await batch.getByText(/已检查 2 组，未发现预览风险/).waitFor()
      assert.equal(await menu.inputValue(),'14px')
      assert.equal(await trial.count(),0)
      const undo=panel.getByRole('button',{name:'撤销试用'})
      await undo.waitFor()
      await menu.selectOption('16px')
      assert.equal(await undo.count(),0)
      assert.equal(await batch.locator('li').count(),0)
      assert.equal((await state(id)).selected.runs.length,1)
      assert.equal(calls().length,count)
    } finally {await page.close()}
  })
})

test('规范数值试算能发现下拉框内的选项显示不全', async()=>{
  const {id}=await post('create',{...brief,title:'预约日期',design:numberSpec})
  const {made:[run]}=await post('design',{id,agent:'claude',concepts:['预约下拉框试算']})
  const index=loadRun(id,run).designAudit!.rows.findIndex(x=>x.label==='内边距')
  const all=await numberTrial({id,run,picks:[{index,value:'16px'}],sizes:[]})
  assert.match(all[0].warnings.join(''),/控件内的文字可能显示不全/)
  assert.deepEqual(all.at(-1).dimensions.choices,[{index,value:'12px'}])
})

const pairedSpec='---\nname: Ticket\ntypography:\n  body:\n    fontSize: 16px\n  title:\n    fontSize: 18px\nspacing:\n  compact: 8px\n  large: 16px\nrounded:\n  small: 4px\n---\n# Ticket'
async function pickupTrial() {
  const {id}=await post('create',{...brief,title:'取件联动',design:pairedSpec})
  const {made:[run]}=await post('design',{id,agent:'claude',concepts:['取件两项联动']})
  const rows=loadRun(id,run).designAudit!.rows
  const pick=(label:string,value:string)=>({index:rows.findIndex(x=>x.label===label && x.status==='review'),value})
  const picks=[pick('字号','18px'),pick('内边距','16px'),pick('圆角','4px')]
  assert.ok(picks.every(p=>p.index>=0))
  const pair=[pick('字号','16px'),pick('内边距','8px')]
  return {id,run,picks,pair}
}

test('两项联动沿用稳定 ID，单改可通过主画面，深色大字必须同时改字号和内边距', {timeout:60000},async()=>{
  const {id,run,picks,pair}=await pickupTrial()
  const count=calls().length
  const preview=await post('previewDesign',{id,run,picks})
  assert.match(preview.warnings.join(''),/裁切/)
  const main=await numberTrial({id,run,picks,sizes:[]})
  assert.deepEqual(main.at(-1).dimensions,{tried:2,choices:pair})
  await post('reading',{id,run,size:'320x740',dark:true})
  const {reading}=(await state(id)).selected.runs[0]
  const size='reading/320x740-dark-p1/'+reading.checkedAt
  const narrow=await post('previewDesign',{id,run,picks,size,mode:'large'})
  assert.ok(narrow.boxes.length)
  assert.match(narrow.warnings.join(''),/字号 200%.*文字裁切/)
  const all=await numberTrial({id,run,picks,sizes:[size]})
  assert.equal(all.at(-1).complete,true)
  assert.deepEqual(all.at(-1).dimensions,{tried:2,choices:[],pairsTried:1,pair})
  assert.equal(all.at(-1).rejected.length,2)
  for (const failure of all.at(-1).rejected) {
    assert.equal(failure.size,size)
    assert.equal(failure.mode,'large')
    assert.match(failure.reason,/裁切/)
  }
  assert.equal(calls().length,count)
})

test('两项联动用键盘一起试用，只重查一次，保留圆角，另存后与深色大字预览相同',{timeout:90000},async()=>{
  const {id,run,pair,picks}=await pickupTrial()
  const count=calls().length
  await post('reading',{id,run,size:'320x740',dark:true})
  const {withBrowser}=await import('../src/browser.ts')
  await withBrowser(async b=>{
    const page=await b.newPage({viewport:{width:320,height:850}})
    page.setDefaultTimeout(30000)
    const requests:{name:string;picks:typeof picks}[]=[]
    page.on('request',r=>{
      if (/\/api\/(previewAll|previewDesign|repairDesign)$/.test(r.url()))
        requests.push({name:r.url().split('/').at(-1)!,picks:r.postDataJSON().picks})
    })
    try {
      await page.goto(s.url)
      await page.locator('#records [data-id="'+id+'"]').click()
      const panel=page.locator('#findings .design-audit').first()
      await panel.locator(':scope > summary').click()
      for (const label of ['字号','内边距','圆角']) await panel.getByRole('checkbox',{name:new RegExp('修正'+label)}).check()
      const batch=panel.locator('.preview-all')
      await batch.getByRole('button',{name:'检查全部 2 组'}).click()
      const choice=batch.getByRole('button',{name:/一起试用.*字号 18px → 16px.*内边距 16px → 8px/})
      await choice.waitFor()
      assert.ok(await panel.evaluate(p=>p.scrollWidth<=p.clientWidth+1))
      const font=panel.getByRole('combobox',{name:'字号的目标值'}), pad=panel.getByRole('combobox',{name:'内边距的目标值'})
      assert.equal(await font.inputValue(),'18px')
      assert.equal(await pad.inputValue(),'16px')
      await batch.getByRole('button',{name:'查看 阅读 320×740 深色'}).click()
      await panel.getByAltText('修正预览截图').waitFor()
      assert.equal(await panel.getByRole('combobox',{name:'修正预览阅读模式'}).inputValue(),'large')
      requests.length=0
      await choice.press('Enter')
      await batch.getByText(/已检查 2 组，未发现预览风险/).waitFor()
      assert.equal(await font.inputValue(),'16px')
      assert.equal(await pad.inputValue(),'8px')
      assert.equal(await choice.count(),0)
      assert.equal((await state(id)).selected.runs.length,1)
      const preview=await panel.getByAltText('修正预览截图').getAttribute('src')
      assert.deepEqual(requests.map(r=>r.name).sort(),['previewAll','previewDesign'])
      const chosen=[...pair,picks[2]]
      for (const request of requests) assert.deepEqual(request.picks,chosen)
      await panel.getByRole('button',{name:'修正并复查'}).click()
      await panel.locator('.fix-result').waitFor()
      assert.deepEqual(requests.find(x=>x.name==='repairDesign')!.picks,chosen)
      const fixed=(await state(id)).selected.runs.find((x:any)=>x.parent===run)
      assert.equal(fixed.designAudit.review,0)
      await post('reading',{id,run:fixed.id,size:'320x740',dark:true})
      assert.equal(preview,'data:image/png;base64,'+readFileSync(join(runDir(id,fixed.id),'reading','large.png'),'base64'))
      assert.equal(calls().length,count)
    } finally { await page.close() }
  })
})

test('两项联动停止时不展示未完成的搭配，撤销时恢复之前两项且清空复查结果',{timeout:90000},async()=>{
  const {id,run}=await pickupTrial()
  await post('reading',{id,run,size:'320x740',dark:true})
  const {withBrowser}=await import('../src/browser.ts')
  await withBrowser(async b=>{
    const page=await b.newPage()
    page.setDefaultTimeout(30000)
    try {
      await page.goto(s.url)
      await page.locator('#records [data-id="'+id+'"]').click()
      const panel=page.locator('#findings .design-audit').first()
      await panel.locator(':scope > summary').click()
      for (const label of ['字号','内边距','圆角']) await panel.getByRole('checkbox',{name:new RegExp('修正'+label)}).check()
      const batch=panel.locator('.preview-all')
      const start=batch.getByRole('button',{name:/检查全部 2 组/})
      await start.click()
      await batch.getByText(/正在试算组合/).waitFor()
      await batch.getByRole('button',{name:'停止检查'}).press('Enter')
      await batch.getByText(/已停止/).waitFor()
      const choice=batch.getByRole('button',{name:/一起试用/})
      assert.equal(await choice.count(),0)
      await start.click()
      await choice.click()
      await batch.getByText(/未发现预览风险/).waitFor()
      const undo=panel.getByRole('button',{name:'撤销试用'})
      await panel.getByRole('combobox',{name:'修正预览画面'}).selectOption({label:'阅读 320×740 深色'})
      await undo.press('Enter')
      assert.equal(await undo.count(),0)
      assert.equal(await batch.locator('li').count(),0)
      assert.equal(await panel.getByRole('combobox',{name:'字号的目标值'}).inputValue(),'18px')
      assert.equal(await panel.getByRole('combobox',{name:'内边距的目标值'}).inputValue(),'16px')
      assert.equal(await panel.getByRole('checkbox',{checked:true}).count(),3)
      await panel.locator('.preview-risk').getByText(/文字裁切/).waitFor()
      assert.equal((await state(id)).selected.runs.length,1)
    } finally {await page.close()}
  })
})

test('两项联动在任一布局尺寸仍有裁切时拒绝推荐，检查记录过期时中断', {timeout:60000},async()=>{
  const {id,run,picks}=await pickupTrial()
  await post('fit',{id,run,sizes:['360x800']})
  const body={id,run,picks,sizes:['360x800']}
  const all=await numberTrial(body)
  assert.equal(all.at(-1).complete,true)
  assert.deepEqual(all.at(-1).dimensions,{tried:2,choices:[],pairsTried:1})
  const file=join(runDir(id,run),'fit','360x800','result.json'), saved=readFileSync(file,'utf8')
  const response=await send('previewAll',body)
  const reader=response.body!.pipeThrough(new TextDecoderStream()).getReader()
  let received='',changed=false
  try {
    for (;;) {
      const {value,done}=await reader.read()
      if (done) break
      received+=value
      if (!changed && received.includes('"testingPair"')) {
        changed=true
        writeFileSync(file,JSON.stringify({...JSON.parse(saved),checkedAt:123}))
      }
    }
    assert.ok(changed)
    assert.match(received,/检查记录已变化/)
    assert.doesNotMatch(received,/"done":true|#pickup|1234567890/)
  } finally {writeFileSync(file,saved)}
})

const bookshopSpec='---\nname: Bookshop\nrounded:\n  small: 8px\n  large: 16px\n---\n# Bookshop'

test('旧需求继续按默认 Chrome 复现原图，预览与修正不迁移旧稿',async()=>{
  const {id}=await post('create',{...brief,design:bookshopSpec})
  const legacy=loadCase(id)
  delete legacy.raster
  saveCase(legacy)
  const {made:[run]}=await post('design',{id,agent:'claude',concepts:['书店圆角样例']})
  const dir=runDir(id,run),original=readFileSync(join(dir,'after.png'))
  const {withBrowser,openStatic}=await import('../src/browser.ts')
  await withBrowser(async b=>{
    const {scale,...size}=legacy.viewport
    const {page}=await openStatic(b,readFileSync(join(dir,'candidate.html'),'utf8'),size,scale)
    try { assert.ok(original.equals(await page.screenshot())) }
    finally { await page.context().close() }
  })
  const index=loadRun(id,run).designAudit!.rows.findIndex(row=>row.label==='圆角（左上、右上）')
  const input={id,run,picks:[{index,value:'16px'}]}
  const preview=await post('previewDesign',input)
  const {run:fixed}=await post('repairDesign',input)
  assert.ok(readFileSync(join(runDir(id,fixed),'after.png')).equals(Buffer.from(preview.png,'base64')))
  assert.ok(readFileSync(join(dir,'after.png')).equals(original))
  assert.equal(loadCase(id).raster,undefined)
})

test('取书凭证只勾选顶部圆角，推荐值自动预览，另存后主画面和窄屏与预览一致',{timeout:60000},async()=>{
  const {id}=await post('create',{...brief,title:'河岸书店',design:bookshopSpec})
  assert.equal(loadCase(id).raster,'cpu')
  const {made:[run]}=await post('design',{id,agent:'claude',concepts:['书店圆角样例']})
  const count=calls().length,dir=runDir(id,run)
  const original=readFileSync(join(dir,'candidate.html'),'utf8')
  const rows=loadRun(id,run).designAudit!.rows
  const index=rows.findIndex(x=>x.label==='圆角（左上、右上）')
  assert.equal(rows[index].recommendation?.value,'16px')
  await post('fit',{id,run,sizes:['320x740']})
  const {withBrowser}=await import('../src/browser.ts')
  await withBrowser(async browser=>{
    const page=await browser.newPage({viewport:{width:1040,height:960}})
    page.setDefaultTimeout(18000)
    const errors:string[]=[]
    page.on('pageerror',e=>errors.push(e.message))
    try {
      await page.goto(s.url)
      await page.locator('#records [data-id="'+id+'"]').click()
      const panel=page.locator('#findings .design-audit').first()
      await panel.locator(':scope > summary').click()
      const top=panel.getByRole('checkbox',{name:/修正圆角（左上、右上）/})
      const bottom=panel.getByRole('checkbox',{name:/修正圆角（右下、左下）/})
      const response=page.waitForResponse(r=>r.url().endsWith('/api/previewDesign'))
      await top.press('Space')
      const reply=await response,preview=await reply.json()
      assert.deepEqual(reply.request().postDataJSON().picks,[{index,value:'16px'}])
      assert.equal(preview.review,1)
      await panel.getByAltText('修正预览截图').waitFor()
      assert.equal(await panel.getByRole('combobox',{name:'圆角（左上、右上）的目标值'}).inputValue(),'16px')
      assert.ok(!await bottom.isChecked())
      assert.equal((await state(id)).selected.runs.length,1)
      await page.setViewportSize({width:320,height:820})
      assert.ok(await panel.evaluate(p=>p.scrollWidth<=p.clientWidth+1))
      const narrow=await post('previewDesign',{id,run,picks:[{index,value:'16px'}],size:'320x740'})
      assert.equal(narrow.review,1)
      const shot=join(dir,'fit','320x740','after.png')
      const savedSource=readFileSync(shot)
      assert.ok(savedSource.equals(Buffer.from(narrow.before,'base64')))
      // 只改一个像素的一个通道，历史证据也必须失效。
      const changed=PNG.sync.read(savedSource)
      changed.data[0]^=1
      writeFileSync(shot,PNG.sync.write(changed))
      const stale=await send('previewDesign',{id,run,picks:[{index,value:'16px'}],size:'320x740'})
      assert.equal(stale.status,400)
      assert.match((await stale.json() as any).error,/截图不同/)
      writeFileSync(shot,savedSource)
      await panel.getByRole('button',{name:'修正并复查'}).press('Enter')
      await panel.locator('.fix-result').waitFor()
      const fixed=(await state(id)).selected.runs.find((r:any)=>r.parent===run)
      assert.equal(fixed.designAudit.review,1)
      assert.equal(fixed.designAudit.rows.find((r:any)=>r.status==='review').label,'圆角（右下、左下）')
      const saved=runDir(id,fixed.id)
      assert.ok(readFileSync(join(saved,'after.png')).equals(Buffer.from(preview.png,'base64')))
      await post('fit',{id,run:fixed.id,sizes:['320x740']})
      assert.ok(readFileSync(join(saved,'fit','320x740','after.png')).equals(Buffer.from(narrow.png,'base64')))
      assert.equal(readFileSync(join(dir,'candidate.html'),'utf8'),original)
      const html=readFileSync(join(saved,'candidate.html'),'utf8')
      assert.match(html,/border-top-left-radius: 16px !important/)
      assert.doesNotMatch(html,/border-bottom-(left|right)-radius: 16px !important/)
      assert.equal(calls().length,count)
      assert.deepEqual(errors,[])
    } finally {await page.close()}
  })
})

const lockerSpec='---\nname: Locker\nspacing:\n  small: 8px\n  medium: 16px\n---\n# Locker'

test('包裹自提卡片和按钮同为 13px，窄屏只收紧左右留白，保留上下的推荐值',{timeout:75000},async()=>{
  const {id}=await post('create',{...brief,title:'包裹自提',design:lockerSpec})
  const {made:[run]}=await post('design',{id,agent:'claude',concepts:['包裹间距样例']})
  const rows=loadRun(id,run).designAudit!.rows.filter(r=>r.status==='review')
  assert.deepEqual(rows.map(r=>r.label),['内边距（上下）','内边距（左右）'])
  assert.ok(rows.every(r=>r.count===1 && r.actual==='13px' && r.recommendation?.value==='16px'))
  const count=calls().length, size='320x740'
  await post('fit',{id,run,sizes:[size]})
  const {withBrowser}=await import('../src/browser.ts')
  await withBrowser(async b=>{
    const page=await b.newPage({viewport:{width:320,height:820}})
    page.setDefaultTimeout(22000)
    const errors:string[]=[]
    page.on('pageerror',e=>errors.push(e.message))
    try {
      await page.goto(s.url)
      await page.locator('#records [data-id="'+id+'"]').click()
      const panel=page.locator('#findings .design-audit').first()
      await panel.locator(':scope > summary').click()
      const vertical=panel.getByRole('checkbox',{name:/修正内边距（上下）/})
      const horizontal=panel.getByRole('checkbox',{name:/修正内边距（左右）/})
      await vertical.press('Space')
      assert.ok(!await horizontal.isChecked())
      await horizontal.press('Space')
      const card=panel.getByRole('combobox',{name:'内边距（上下）的目标值'})
      const button=panel.getByRole('combobox',{name:'内边距（左右）的目标值'})
      assert.equal(await card.inputValue(),'16px')
      assert.equal(await button.inputValue(),'16px')
      const batch=panel.locator('.preview-all')
      await batch.getByRole('button',{name:'检查全部 2 个画面'}).press('Enter')
      const trial=batch.getByRole('button',{name:/试用内边距（左右） 8px/})
      await trial.waitFor()
      assert.match(await batch.innerText(),/裁切/)
      assert.ok(await panel.evaluate(p=>p.scrollWidth<=p.clientWidth+1))
      await trial.press('Enter')
      await batch.getByText(/已检查 2 个画面，未发现预览风险/).waitFor()
      assert.equal(await card.inputValue(),'16px')
      assert.equal(await button.inputValue(),'8px')
      assert.match(await button.getAttribute('aria-description') ?? '',/^初始推荐 16px/)
      assert.match(await card.getAttribute('aria-description') ?? '',/^推荐 16px/)
      assert.equal((await state(id)).selected.runs.length,1)
      const shown=panel.getByAltText('修正预览截图')
      await shown.waitFor()
      const preview=await shown.getAttribute('src')
      await panel.getByRole('button',{name:'修正并复查'}).press('Enter')
      await panel.locator('.fix-result').waitFor()
      const fixed=(await state(id)).selected.runs.find((r:any)=>r.parent===run)
      assert.equal(fixed.designAudit.review,0)
      const dir=runDir(id,fixed.id)
      const html=readFileSync(join(dir,'candidate.html'),'utf8')
      assert.match(html,/padding-top: 16px !important/)
      assert.match(html,/padding-left: 8px !important/)
      assert.equal(preview,'data:image/png;base64,'+readFileSync(join(dir,'after.png'),'base64'))
      await post('fit',{id,run:fixed.id,sizes:[size]})
      const saved=JSON.parse(readFileSync(join(dir,'fit',size,'result.json'),'utf8'))
      assert.equal(saved.designAudit.review,0)
      assert.ok(!saved.findings.some((f:any)=>f.rule==='text-clipped'))
      assert.equal(calls().length,count)
      assert.deepEqual(errors,[])
    } finally {await page.close()}
  })
})

test('旧稿的间距仍按原来的数值合并，勾选前解释会改两个方向，另存后按边验收',async()=>{
  const {id}=await post('create',{...brief,design:lockerSpec})
  const {made:[run]}=await post('design',{id,agent:'claude',concepts:['包裹间距样例']})
  const draft=loadRun(id,run), audit=draft.designAudit!
  const rows=audit.rows.filter(r=>r.status==='review')
  delete audit.spacingBySide
  audit.rows=[{...rows[0],label:'内边距',count:2,locations:rows.flatMap(r=>r.locations)},...audit.rows.filter(r=>r.status!=='review')]
  saveRun(draft)
  const {withBrowser}=await import('../src/browser.ts')
  await withBrowser(async b=>{
    const page=await b.newPage()
    try {
      await page.goto(s.url)
      await page.locator('#records [data-id="'+id+'"]').click()
      const panel=page.locator('#findings .design-audit').first()
      await panel.locator(':scope > summary').click()
      await panel.getByText(/旧稿按数值合并间距/).waitFor()
      await panel.getByRole('checkbox',{name:/修正内边距/}).check()
      await panel.getByText(/预计待核对 2 → 0/).waitFor()
      await panel.getByRole('button',{name:'修正并复查'}).click()
      await panel.locator('.fix-result').waitFor()
      const fixed=(await state(id)).selected.runs.find((r:any)=>r.parent===run)
      assert.equal(fixed.designAudit.spacingBySide,true)
      assert.equal(fixed.designRepair.count,2)
      assert.equal(loadRun(id,run).designAudit!.spacingBySide,undefined)
    } finally {await page.close()}
  })
})

const luggageSpec='---\nname: Luggage\nspacing:\n  thin: 2px\n  wide: 8px\n---\n# Luggage'

test('寄存柜相邻按钮只在窄屏变得拥挤，试算保留间距充足的规范值',{timeout:60000},async()=>{
  const {id}=await post('create',{...brief,title:'寄存柜预约',design:luggageSpec})
  const {made:[run]}=await post('design',{id,agent:'claude',concepts:['寄存柜按钮样例']})
  const rows=loadRun(id,run).designAudit!.rows
  const index=rows.findIndex(r=>r.label==='内边距' && r.status==='review')
  assert.equal(rows[index].count,4)
  assert.equal(rows[index].recommendation?.value,'2px')
  const picks=[{index,value:'2px'}], size='320x740',count=calls().length
  await post('fit',{id,run,sizes:[size]})
  const main=await post('previewDesign',{id,run,picks})
  assert.deepEqual(main.warnings,[])
  assert.equal(main.targetPairs,undefined)
  const mobile=await post('previewDesign',{id,run,picks,size})
  assert.match(mobile.warnings.join(''),/控件.*中心相距 20px.*24px/)
  assert.ok(mobile.targetPairs)
  for (const key of ['before','after']) {
    const boxes=mobile.targetPairs[0][key]
    assert.equal(boxes.length,2)
    for (const box of boxes) {
      assert.deepEqual(Object.keys(box).sort(),['h','w','x','y'])
      assert.equal(box.w*320/100,key==='before'?24:20)
      assert.ok(box.y*740/100<110,'只定位第一排，不把同样勾选的小号柜按钮框进来')
    }
  }
  assert.doesNotMatch(JSON.stringify({...mobile,png:null,before:null}),/减少数量|寄存柜|button|中号柜|nth-of-type/)
  assert.equal(mobile.canTry,true)
  const all=await numberTrial({id,run,picks,sizes:[size]})
  assert.match(all.find(row=>row.size===size).warnings.join(''),/中心相距 20px/)
  assert.deepEqual(all.at(-1).dimensions,{tried:1,choices:[{index,value:'8px'}]})
  assert.doesNotMatch(JSON.stringify(all),/减少数量|寄存柜|button|中号柜/)
  const chosen=all.at(-1).dimensions.choices
  const fixed=await post('previewDesign',{id,run,picks:chosen,size})
  assert.deepEqual(fixed.warnings,[])
  assert.equal(fixed.targetPairs,undefined)
  const {run:saved}=await post('repairDesign',{id,run,picks:chosen})
  await post('fit',{id,run:saved,sizes:[size]})
  assert.ok(Buffer.from(fixed.png,'base64').equals(readFileSync(join(runDir(id,saved),'fit',size,'after.png'))))
  assert.equal(calls().length,count)
})

test('大字触发紧凑按钮时，定位字号 200% 的误触风险，键盘试用更大留白后复核',{timeout:80000},async()=>{
  const {id}=await post('create',{...brief,title:'自助寄存柜',design:luggageSpec})
  const {made:[run]}=await post('design',{id,agent:'claude',concepts:['寄存柜按钮样例']})
  await post('reading',{id,run,size:'390x844'})
  const count=calls().length
  const {withBrowser}=await import('../src/browser.ts')
  await withBrowser(async b=>{
    const page=await b.newPage({viewport:{width:320,height:840}})
    page.setDefaultTimeout(26000)
    const errors:string[]=[]
    page.on('pageerror',e=>errors.push(e.message))
    try {
      await page.goto(s.url)
      await page.locator('#records [data-id="'+id+'"]').click()
      const panel=page.locator('#findings .design-audit').first()
      await panel.locator(':scope > summary').click()
      await panel.getByRole('checkbox',{name:/修正内边距/}).press('Space')
      const batch=panel.locator('.preview-all')
      await batch.getByRole('button',{name:'检查全部 2 组'}).press('Enter')
      const trial=batch.getByRole('button',{name:/试用内边距 8px/})
      await trial.waitFor()
      assert.match(await batch.innerText(),/字号 200% · 两个小控件中心相距 20px/)
      await batch.getByRole('button',{name:/查看 阅读/}).press('Enter')
      await panel.locator('.preview-risk').getByText(/可能误触/).waitFor()
      assert.equal(await panel.locator('.reading-switch select').inputValue(),'large')
      const focus=panel.getByRole('checkbox',{name:'定位易误触的两个控件'})
      const markers=panel.locator('.preview-frame .tap-marker')
      const image=panel.getByAltText('修正预览截图')
      assert.ok(await focus.isChecked())
      assert.equal(await markers.count(),4)
      const geometry=await panel.locator('.preview-frame').evaluateAll(frames=>frames.map(frame=>{
        const img=frame.querySelector('img')!.getBoundingClientRect()
        const rect=frame.getBoundingClientRect()
        return Array.from(frame.querySelectorAll('.tap-marker'),m=>{
          const b=m.getBoundingClientRect()
          return {inside:b.top>=rect.top && b.left>=rect.left && b.right<=rect.right && b.bottom<=rect.bottom,
            width:Math.round(390*b.width/img.width), x:Math.round(390*(b.left-img.left)/img.width)}
        })
      }))
      assert.deepEqual(geometry.map(g=>g.map(r=>r.width)),[[24,24],[20,20]])
      assert.ok(geometry.flat().every(r=>r.inside))
      assert.equal(geometry[1][1].x-geometry[1][0].x,20)
      const view=panel.locator('.preview-frame').last()
      const focusedHeight=await view.evaluate(i=>i.clientHeight)
      assert.ok(await view.evaluate(i=>Math.abs(i.clientWidth-i.querySelector('img')!.width)<=1),'窄屏要带上柜型名称')
      const pixels=await image.getAttribute('src')
      const requests=()=>page.requests().then(list=>list.filter(r=>r.url().endsWith('/api/previewDesign')).length)
      const requested=await requests()
      await focus.press('Space')
      assert.equal(await markers.count(),0)
      assert.ok(await view.evaluate(i=>i.clientHeight)>focusedHeight)
      assert.equal(await image.getAttribute('src'),pixels)
      await focus.press('Space')
      assert.equal(await markers.count(),4)
      assert.equal(await requests(),requested)
      const modes=panel.getByRole('combobox',{name:'修正预览阅读模式'})
      for (const mode of ['normal','spacing','large']) {
        await modes.selectOption(mode)
        await image.waitFor()
        assert.equal(await markers.count(),mode==='large'?4:0)
        assert.equal(await focus.count(),mode==='large'?1:0)
      }
      assert.ok(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1))
      await trial.press('Enter')
      await batch.getByText(/已检查 2 组，未发现预览风险/).waitFor()
      await panel.getByText(/本次检查截图/).first().waitFor()
      assert.equal(await panel.getByRole('combobox',{name:'内边距的目标值'}).inputValue(),'8px')
      assert.equal(await markers.count(),0)
      assert.equal(await focus.count(),0)
      const preview=await panel.getByAltText('修正预览截图').getAttribute('src')
      await panel.getByRole('button',{name:'修正并复查'}).press('Enter')
      await panel.locator('.fix-result').waitFor()
      const fixed=(await state(id)).selected.runs.find((r:any)=>r.parent===run)
      await post('reading',{id,run:fixed.id,size:'390x844'})
      assert.equal(preview,'data:image/png;base64,'+readFileSync(join(runDir(id,fixed.id),'reading','large.png'),'base64'))
      assert.equal(calls().length,count)
      assert.deepEqual(errors,[])
    } finally { await page.close() }
  })
})

test('主画面直接提示相邻按钮误触风险，手动另存后保留两个位置和原稿',async()=>{
  const {id}=await post('create',{...brief,size:'320x740',design:luggageSpec})
  const {made:[run]}=await post('design',{id,agent:'claude',concepts:['寄存柜按钮样例']})
  const index=loadRun(id,run).designAudit!.rows.findIndex(r=>r.status==='review')
  const input={id,run,picks:[{index,value:'2px'}]}
  const preview=await post('previewDesign',input)
  assert.equal(preview.canTry,true)
  assert.equal(preview.layoutRisk,true)
  assert.match(preview.warnings.join(''),/20px.*误触/)
  await post('reading',{id,run,size:'320x740'})
  const {reading}=(await state(id)).selected.runs[0]
  const size='reading/320x740-light-p1/'+reading.checkedAt
  const large=await post('previewDesign',{...input,size,mode:'large',snapshot:true})
  assert.ok(large.snapshot && large.riskModes.includes('normal'))
  assert.match(large.warnings.join(''),/原字号 · 两个小控件/)
  const normal=await post('previewDesign',{...input,size,mode:'normal',snapshot:large.snapshot})
  assert.equal(normal.reused,true)
  assert.deepEqual(normal.targetPairs,preview.targetPairs)
  assert.notDeepEqual(large.targetPairs[0].after,normal.targetPairs[0].after)
  const {run:fixed}=await post('repairDesign',input)
  const warning=loadRun(id,fixed).findings.find(f=>f.rule==='pointer-crowded')!
  assert.equal(warning.level,'warn')
  assert.ok(warning.locations?.length===2 && warning.locations.every(l=>l.box))
  assert.deepEqual(preview.targetPairs[0].after,warning.locations.map(l=>l.box))
  assert.ok(!loadRun(id,run).findings.some(f=>f.rule==='pointer-crowded'))
})

test('两排购票按钮分别拥挤，先联动试算两个内边距，保留标题的三项外边距',{timeout:90000},async()=>{
  const {id}=await post('create',{...brief,title:'周末购票',design:luggageSpec})
  const {made:[run]}=await post('design',{id,agent:'claude',concepts:['票数按钮样例']})
  const count=calls().length, rows=loadRun(id,run).designAudit!.rows
  const picks=['6px','7px','3px','4px','4.5px'].map(actual=>{
    const index=rows.findIndex(r=>r.actual===actual && r.status==='review')
    assert.ok(index>=0,actual)
    return {index,value:rows[index].recommendation!.value}
  })
  const size='320x740'
  await post('fit',{id,run,sizes:[size]})
  const all=await numberTrial({id,run,picks,sizes:[size]})
  const pair=picks.slice(3).map(p=>({...p,value:'8px'}))
  assert.deepEqual(all.at(-1).dimensions,{tried:5,choices:[],pairsTried:1,pair})
  assert.deepEqual(all.find(r=>r.size==='').warnings,[])
  assert.match(all.find(r=>r.size===size).warnings.join(''),/2 对控件.*误触/)
  assert.doesNotMatch(JSON.stringify(all),/成人票|儿童票|adult-minus|children|button|targetPairs/)
  for (const pick of pair) {
    const partial=await post('previewDesign',{id,run,size,picks:picks.map(p=>p.index===pick.index?pick:p)})
    assert.equal(partial.targetPairs.length,1)
    assert.match(partial.warnings.join(''),pick===pair[0]?/22px/:/20px/)
  }
  const fixed=await post('previewDesign',{id,run,size,picks:[...picks.slice(0,3),...pair]})
  assert.deepEqual(fixed.warnings,[])
  assert.equal(fixed.targetPairs,undefined)
  assert.equal(calls().length,count)
})

test('购票页切换两处误触位置复用原图，键盘试用组合再撤销后恢复定位',{timeout:100000},async()=>{
  const {id}=await post('create',{...brief,title:'两排票价',design:luggageSpec})
  const {made:[run]}=await post('design',{id,agent:'claude',concepts:['票数按钮样例']})
  await post('fit',{id,run,sizes:['320x740']})
  const {withBrowser}=await import('../src/browser.ts')
  await withBrowser(async b=>{
    const page=await b.newPage({viewport:{width:320,height:820}})
    page.setDefaultTimeout(36000)
    const errors:string[]=[]
    let requests=0
    page.on('pageerror',e=>errors.push(e.message))
    page.on('request',r=>{if (r.url().endsWith('/api/previewDesign')) requests++})
    try {
      await page.goto(s.url)
      await page.locator('#records [data-id="'+id+'"]').click()
      const panel=page.locator('#findings .design-audit').first()
      await panel.locator(':scope > summary').click()
      for (const actual of ['6px','7px','3px','4px','4.5px'])
        await panel.getByRole('checkbox',{name:'实测 '+actual+'，'}).press('Space')
      const batch=panel.locator('.preview-all')
      await batch.getByRole('button',{name:'检查全部 2 个画面'}).press('Enter')
      const trial=batch.getByRole('button',{name:/一起试用.*原值 4px.*原值 4.5px/})
      await trial.waitFor()
      await batch.getByRole('button',{name:/查看 320×740/}).press('Enter')
      const picker=panel.getByRole('combobox',{name:'查看易误触的控件'})
      const detail=panel.locator('.tap-picker [role=status]')
      const focus=panel.getByRole('checkbox',{name:'定位易误触的两个控件'})
      const marker=panel.locator('.preview-frame').last().locator('.tap-marker').first()
      const image=panel.getByAltText('修正预览截图')
      await picker.waitFor()
      assert.equal(await picker.locator('option').count(),2)
      assert.match(await detail.innerText(),/中心相距 20px/)
      const top=await marker.evaluate(m=>parseFloat((m as HTMLElement).style.top))
      const before=requests, src=await image.getAttribute('src')
      await picker.press('2')
      assert.match(await detail.innerText(),/中心相距 22px/)
      assert.ok(await marker.evaluate(m=>parseFloat((m as HTMLElement).style.top))>top)
      assert.equal(await image.getAttribute('src'),src)
      assert.ok(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1))
      await focus.press('Space')
      assert.ok(!await picker.isVisible())
      await focus.press('Space')
      assert.equal(await picker.inputValue(),'1')
      assert.equal(requests,before)
      await trial.press('Enter')
      await batch.getByText(/已检查 2 个画面，未发现预览风险/).waitFor()
      await image.waitFor()
      assert.equal(await marker.count(),0)
      assert.equal(await picker.count(),0)
      await panel.getByRole('button',{name:'撤销试用'}).press('Enter')
      await picker.waitFor()
      assert.equal(await picker.inputValue(),'0')
      assert.equal(await image.getAttribute('src'),src)
      assert.deepEqual(errors,[])
    } finally {await page.close()}
  })
})

test('购票页主画面手动保留两组风险时，各自另存成对位置，不把定位框写入截图',async()=>{
  const {id}=await post('create',{...brief,size:'320x740',title:'手机购票',design:luggageSpec})
  const {made:[run]}=await post('design',{id,agent:'claude',concepts:['票数按钮样例']})
  const rows=loadRun(id,run).designAudit!.rows
  const picks=rows.flatMap((r,index)=>r.label==='内边距' && r.status==='review'?[{index,value:'2px'}]:[])
  const preview=await post('previewDesign',{id,run,picks})
  assert.equal(preview.targetPairs.length,2)
  assert.doesNotMatch(JSON.stringify(preview.targetPairs),/成人票|儿童票|adult-minus|children|button|path|selector/)
  const {run:saved}=await post('repairDesign',{id,run,picks})
  const warnings=loadRun(id,saved).findings.filter(f=>f.rule==='pointer-crowded')
  assert.equal(warnings.length,2)
  assert.deepEqual(warnings.map(f=>f.locations?.map(l=>l.box)),preview.targetPairs.map((p:any)=>p.after))
  assert.ok(Buffer.from(preview.png,'base64').equals(readFileSync(join(runDir(id,saved),'after.png'))))
})

const bookingSpec='---\nname: Studio\nspacing:\n  tight: 2px\n  xs: 4px\n  small: 6px\n  regular: 7px\n  large: 12px\n---\n# Studio'

test('练习室窄屏按风险方向试算外层网格列距和纵向行距，避开两处无关的交叉轴',{timeout:90000},async()=>{
  const {id}=await post('create',{...brief,title:'琴房预约',design:bookingSpec})
  const {made:[run]}=await post('design',{id,agent:'claude',concepts:['练习室间距样例']})
  const count=calls().length, rows=loadRun(id,run).designAudit!.rows
  const picks=['6.75px','6.25px','5.5px','8px','9px'].map(actual=>{
    const index=rows.findIndex(r=>r.actual===actual && r.status==='review')
    assert.ok(index>=0,actual)
    return {index,value:rows[index].recommendation!.value}
  })
  assert.deepEqual(picks.map(p=>p.value),['7px','6px','6px','7px','7px'])
  const size='320x740'
  await post('fit',{id,run,sizes:[size]})
  const input={id,run,picks,size}
  const initial=await post('previewDesign',input)
  assert.deepEqual(initial.targetPairs.map((p:any)=>p.detail.match(/\d+px/)[0]),['22px','23px'])
  const all=await numberTrial({id,run,picks,sizes:[size]})
  const pair=picks.slice(-2).map(p=>({...p,value:'12px'}))
  assert.deepEqual(all.at(-1).dimensions,{tried:6,choices:[],pairsTried:1,pair})
  assert.deepEqual(all.at(-1).gapEstimates,pair.map(({index},i)=>({index,minimum:8+i})))
  assert.deepEqual(all.filter(r=>r.testing).slice(0,2).map(r=>r.testing),pair)
  assert.doesNotMatch(JSON.stringify(all),/days|floors|floor-up|next-day|selector|button|琴房/)
  const corrected=[...picks.slice(0,3),...pair]
  const preview=await post('previewDesign',{...input,picks:corrected})
  assert.deepEqual(preview.warnings,[])
  const {run:fixed}=await post('repairDesign',{id,run,picks:corrected})
  await post('fit',{id,run:fixed,sizes:[size]})
  assert.ok(Buffer.from(preview.png,'base64').equals(readFileSync(join(runDir(id,fixed),'fit',size,'after.png'))))
  assert.equal(calls().length,count)
})

test('练习室只在字号放大时出现两处间距风险，展示各轴估算值并用键盘一起试用',{timeout:95000},async()=>{
  const {id}=await post('create',{...brief,title:'预约练习室',design:bookingSpec})
  const {made:[run]}=await post('design',{id,agent:'claude',concepts:['练习室间距样例']})
  const count=calls().length
  await post('reading',{id,run,size:'390x844'})
  const {withBrowser}=await import('../src/browser.ts')
  await withBrowser(async b=>{
    const page=await b.newPage({viewport:{width:320,height:840}})
    page.setDefaultTimeout(45000)
    const errors:string[]=[]
    page.on('pageerror',e=>errors.push(e.message))
    try {
      await page.goto(s.url)
      await page.locator('#records [data-id="'+id+'"]').click()
      const panel=page.locator('#findings .design-audit').first()
      await panel.locator(':scope > summary').click()
      for (const actual of ['6.75px','6.25px','5.5px','8px','9px'])
        await panel.getByRole('checkbox',{name:'实测 '+actual+'，'}).press('Space')
      const batch=panel.locator('.preview-all')
      await batch.getByRole('button',{name:'检查全部 2 组'}).press('Enter')
      const trial=batch.getByRole('button',{name:/一起试用.*排列间距（列） 7px → 12px.*排列间距（行） 7px → 12px/})
      await batch.getByText(/已检查 2 组，1 组需留意/).waitFor()
      assert.match(await batch.innerText(),/字号 200% · 2 对控件可能误触/)
      assert.match(await batch.innerText(),/排列间距（列）约需 8px，排列间距（行）约需 9px/)
      assert.equal(await trial.count(),1)
      const proof=batch.getByRole('button',{name:/列）原值 8px 的依据.*阅读 390×844.*字号 200%.*第 2 对/})
      await proof.press('Enter')
      const picker=panel.getByRole('combobox',{name:'查看易误触的控件'})
      await picker.waitFor()
      assert.equal(await panel.getByRole('combobox',{name:'修正预览阅读模式'}).inputValue(),'large')
      const detail=panel.locator('.tap-picker [role=status]')
      assert.equal(await picker.inputValue(),'1')
      assert.match(await detail.innerText(),/中心相距 23px/)
      await panel.getByRole('button',{name:'返回间距建议'}).press('Enter')
      assert.ok(await proof.evaluate(e=>document.activeElement===e))
      await picker.press('1')
      assert.match(await detail.innerText(),/中心相距 22px/)
      assert.match(await panel.locator('.gap-selection').innerText(),/行） · 原值 9px · 第 1 对/)
      await proof.press('Enter')
      await picker.waitFor()
      assert.match(await detail.innerText(),/中心相距 23px/)
      assert.match(await panel.locator('.gap-selection').innerText(),/列） · 原值 8px · 第 2 对/)
      assert.ok(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1))
      await trial.press('Enter')
      await batch.getByText(/已检查 2 组，未发现预览风险/).waitFor()
      await panel.getByAltText('修正预览截图').waitFor()
      assert.equal(await picker.count(),0)
      assert.doesNotMatch(await batch.innerText(),/估算/)
      const current=await panel.locator('.target-value select').evaluateAll(list=>list.map(e=>(e as HTMLSelectElement).value).sort())
      assert.deepEqual(current,['12px','12px','6px','6px','7px'])
      assert.deepEqual(errors,[])
      assert.equal(calls().length,count)
    } finally {await page.close()}
  })
})

test('日期按钮拉开间距后被容器裁掉 4px，主画面和阅读模式都要拦下推荐，另存留痕',async()=>{
  const {id}=await post('create',{...brief,size:'320x740',title:'固定栏',design:bookingSpec})
  const {made:[run]}=await post('design',{id,agent:'claude',concepts:['固定宽度日期栏']})
  const index=loadRun(id,run).designAudit!.rows.findIndex(r=>r.actual==='8px' && r.status==='review')
  const input={id,run,picks:[{index,value:'12px'}]}
  const preview=await post('previewDesign',input)
  assert.match(preview.warnings.join(''),/1 个原本可见的控件被容器裁切/)
  assert.equal(preview.layoutRisk,true)
  assert.equal(preview.targetPairs,undefined)
  const current={id,run,picks:[{index,value:'7px'}]}
  const all=await numberTrial({...current,sizes:[],capture:true})
  assert.deepEqual(all.at(-1).dimensions.choices,[])
  assert.equal(all.at(-1).deferred,undefined)
  assert.equal(all.at(-1).gapEstimates,undefined)
  const {captures,rejected}=all.at(-1)
  const failure=rejected.find((r:any)=>r.changes[0].value==='12px')
  assert.match(failure.reason,/控件宽 16px，可见 12px/)
  assert.equal(failure.size,'')
  const proof={...current,snapshot:captures.token,trial:failure.trial}
  const shown=await post('previewDesign',proof)
  assert.equal(shown.png,preview.png)
  assert.equal(shown.before,(await post('previewDesign',current)).png)
  for (const change of [{trial:0},{trial:'1'},{trial:999},{picks:input.picks},{snapshot:true},{snapshot:undefined}])
    assert.equal((await send('previewDesign',{...proof,...change})).status,400)
  await post('reading',{id,run,size:'320x740'})
  const {reading}=(await state(id)).selected.runs[0]
  const size='reading/320x740-light-p1/'+reading.checkedAt
  const large=await post('previewDesign',{...input,size,mode:'large'})
  assert.match(large.warnings.join(''),/字号 200% · 1 个原本可见的控件被容器裁切/)
  assert.doesNotMatch(large.warnings.join(''),/days|next-day|button/)
  const {run:saved}=await post('repairDesign',input)
  const issue=loadRun(id,saved).findings.find(f=>f.rule==='pointer-clipped')
  assert.equal(issue?.level,'warn')
  assert.equal(issue?.locations?.[0].box?.w,100*12/320)
  assert.deepEqual(shown.boxes,[issue?.locations?.[0].box])
})

const fixedBarSpec='---\nname: Booking\nspacing:\n  slim: 7px\n  wide: 12px\n---\n# Booking'
async function fixedBar() {
  const {id}=await post('create',{...brief,title:'固定日期栏',design:fixedBarSpec})
  const {made:[run]}=await post('design',{id,agent:'claude',concepts:['固定宽度日期栏']})
  const audit=loadRun(id,run).designAudit!
  const [day,header,floor]=['8px','6.75px','9px'].map(actual=>{
    const index=audit.rows.findIndex(r=>r.actual===actual && r.status==='review')
    assert.ok(index>=0)
    return {index,value:'7px'}
  })
  return {id,run,day,header,floor,previous:audit.review}
}

test('固定日期栏两档都不合适，逐屏验证暂缓列距及保留其他勾选项，缺图时不推荐',{timeout:80000},async()=>{
  const {id,run,day,header,floor,previous}=await fixedBar()
  const size='320x740',count=calls().length
  await post('fit',{id,run,sizes:[size]})
  const simple=await numberTrial({id,run,picks:[day,header],sizes:[size]})
  const partial=simple.at(-1).deferred
  assert.equal(partial?.index,day.index)
  assert.deepEqual(partial.changes,[])
  assert.equal(partial.previous,previous)
  assert.equal(partial.review,previous-1)
  const body={id,run,picks:[header,day,floor],sizes:[size]}
  const rows=await numberTrial(body)
  const plan=rows.at(-1).deferred
  assert.equal(plan.index,day.index)
  assert.deepEqual(plan.changes,[{index:floor.index,value:'12px'}])
  assert.equal(plan.review,previous-2)
  assert.ok(plan.tried>0 && plan.tried<=6)
  assert.doesNotMatch(JSON.stringify(rows),/floor-up|days|琴房|button|前一天/)
  assert.deepEqual((await state(id)).selected.runs.map((r:any)=>r.id),[run])
  const path=join(runDir(id,run),'fit',size,'after.png')
  rmSync(path)
  const missing=await numberTrial(body)
  assert.equal(missing.at(-1).complete,false)
  assert.ok(!missing.some(r=>r.deferred || r.testingDeferred))
  assert.equal(calls().length,count)
})

test('暂缓一组时保留原值，键盘撤销恢复选择顺序，确认后只另存其余两组',{timeout:120000},async()=>{
  const {id,run,day,header,floor,previous}=await fixedBar()
  const count=calls().length
  await post('fit',{id,run,sizes:['320x740']})
  const {withBrowser}=await import('../src/browser.ts')
  await withBrowser(async b=>{
    const page=await b.newPage({viewport:{width:320,height:840}})
    page.setDefaultTimeout(40000)
    const errors:string[]=[], requests:unknown[]=[]
    page.on('pageerror',e=>errors.push(e.message))
    page.on('request',r=>{
      if (r.url().endsWith('/api/previewAll') || r.url().endsWith('/api/repairDesign')) requests.push(r.postDataJSON().picks)
    })
    try {
      await page.goto(s.url)
      await page.locator('#records [data-id="'+id+'"]').click()
      const panel=page.locator('#findings .design-audit').first()
      await panel.locator(':scope > summary').click()
      const check=(value:string)=>panel.getByRole('checkbox',{name:'实测 '+value+'，'})
      for (const actual of ['6.75px','8px','9px']) await check(actual).press('Space')
      const batch=panel.locator('.preview-all')
      const start=batch.getByRole('button',{name:/检查全部 2 个画面/})
      const trial=batch.getByRole('button',{name:/暂缓排列间距（列），试用其余 2 组/})
      const clear=batch.getByText(/已检查 2 个画面，未发现预览风险/)
      await start.press('Enter')
      await trial.waitFor()
      assert.ok(await check('8px').isChecked())
      const tip=await batch.locator('.defer-option').innerText()
      assert.ok(tip.includes('主画面待核对 '+previous+' → '+(previous-2)))
      assert.match(tip,/保留原值 8px，1 处仍需核对。排列间距（行）改为 12px/)
      await batch.getByRole('button',{name:'对照建议'}).press('Enter')
      const proof=page.locator('#proof')
      await proof.waitFor()
      const [current,held]=await proof.locator('.proof-panes figcaption').allInnerTexts()
      assert.match(current,/当前选择[\s\S]*排列间距（列） 7px[\s\S]*排列间距（行） 7px/)
      assert.match(held,/暂缓一组[\s\S]*排列间距（列） 原值[\s\S]*排列间距（行） 12px/)
      assert.doesNotMatch(current+held,/内边距/)
      await page.keyboard.press('Escape')
      await proof.waitFor({state:'hidden'})
      assert.ok(await check('8px').isChecked())
      await batch.getByRole('button',{name:/查看 320×740/}).press('Enter')
      const picker=panel.getByRole('combobox',{name:'查看易误触的控件'})
      await picker.waitFor()
      assert.ok(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1))
      await trial.press('Enter')
      await clear.waitFor()
      await panel.getByAltText('修正预览截图').waitFor()
      assert.ok(!await check('8px').isChecked())
      assert.equal(await picker.count(),0)
      await panel.getByRole('button',{name:'撤销试用'}).press('Enter')
      await picker.waitFor()
      assert.ok(await check('8px').isChecked())
      await start.press('Enter')
      await trial.press('Enter')
      await clear.waitFor()
      const all=[header,day,floor], remaining=[header,{...floor,value:'12px'}]
      assert.deepEqual(requests,[all,remaining,all,remaining])
      assert.deepEqual((await state(id)).selected.runs.map((r:any)=>r.id),[run])
      await panel.getByRole('button',{name:'修正并复查'}).press('Enter')
      await panel.locator('.fix-result').waitFor()
      assert.deepEqual(requests.at(4),remaining)
      const saved=(await state(id)).selected.runs.find((r:any)=>r.parent===run)
      assert.equal(saved.designRepair.groups,2)
      assert.equal(saved.designAudit.review,previous-2)
      assert.ok(saved.designAudit.rows.some((r:any)=>r.label==='排列间距（列）' && r.actual==='8px' && r.status==='review'))
      assert.equal(loadRun(id,run).designAudit!.review,previous)
      assert.deepEqual(errors,[])
      assert.equal(calls().length,count)
    } finally {await page.close()}
  })
})

for (const fixed of [false,true]) test('自习室七组勾选，'+(fixed?'暂缓日期并试用另外两组':'联动三组')+'，窄屏复核再撤销',{timeout:95000},async()=>{
  const {id}=await post('create',{...brief,title:'自习室选座',design:fixedBarSpec})
  const {made:[run]}=await post('design',{id,agent:'claude',concepts:[fixed?'固定栏自习室':'弹性栏自习室']})
  const count=calls().length,rows=loadRun(id,run).designAudit!.rows
  const actuals=['6.75px','5.5px','6.25px','6.5px','9px','8px','8.5px']
  const picks=actuals.map(actual=>({index:rows.findIndex(r=>r.actual===actual),value:'7px'}))
  await post('fit',{id,run,sizes:['320x740']})
  const {withBrowser}=await import('../src/browser.ts')
  await withBrowser(async b=>{
    const page=await b.newPage({viewport:{width:320,height:840}})
    page.setDefaultTimeout(55000)
    const errors:string[]=[], requests:unknown[]=[]
    page.on('pageerror',e=>errors.push(e.message))
    page.on('request',r=>{if (r.url().endsWith('/api/previewAll')) requests.push(r.postDataJSON().picks)})
    try {
      await page.goto(s.url)
      await page.locator('#records [data-id="'+id+'"]').click()
      const panel=page.locator('#findings .design-audit').first()
      await panel.locator(':scope > summary').click()
      const check=(actual:string)=>panel.getByRole('checkbox',{name:'实测 '+actual+'，'})
      for (const actual of actuals) await check(actual).press('Space')
      const batch=panel.locator('.preview-all')
      await batch.getByRole('button',{name:'检查全部 2 个画面'}).press('Enter')
      const trial=batch.getByRole('button',{name:fixed?/暂缓排列间距（列）（原值 8px），试用其余 6 组/:
        /一起试用 3 组间距/})
      await batch.getByText(/已检查 2 个画面，1 个需留意/).waitFor()
      const report=await batch.innerText()
      assert.ok(await trial.isVisible(),report)
      assert.match(report,/3 对控件可能误触/)
      const detail=batch.getByRole('table',{name:'排列间距试用明细'})
      const lines=await detail.locator('tbody tr').evaluateAll(list=>list.map(tr=>Array.from(tr.children,c=>c.textContent)))
      assert.deepEqual(lines,[['行 9px','9px','7px','12px'],...(fixed?[]:[['列 8px','8px','7px','12px']]),['列 8.5px','8.5px','7px','12px']])
      if (fixed) assert.match(report,/保留原值 8px，1 处仍需核对/)
      else assert.match(report,/组合试算 4 次。一起调整这 3 组间距/)
      assert.deepEqual(requests,[picks])
      const day=batch.getByRole('button',{name:/列）原值 8px 的依据.*320×740.*第 3 对/})
      const hours=batch.getByRole('button',{name:/列）原值 8.5px 的依据.*320×740.*第 2 对/})
      assert.equal(await batch.locator('.gap-source').count(),3)
      await day.press('Enter')
      const picker=panel.getByRole('combobox',{name:'查看易误触的控件'})
      await picker.waitFor()
      assert.equal(await picker.locator('option').count(),3)
      assert.equal(await picker.inputValue(),'2')
      const distance=panel.locator('.tap-picker [role=status]')
      assert.match(await distance.innerText(),fixed?/相距 23.5px/:/相距 23px/)
      const marker=panel.locator('.preview-frame').last().locator('.tap-marker').first()
      const top=await marker.evaluate(el=>parseFloat((el as HTMLElement).style.top))
      await panel.getByRole('button',{name:'返回间距建议'}).press('Enter')
      assert.ok(await day.evaluate(e=>document.activeElement===e))
      await hours.press('Enter')
      await picker.waitFor()
      assert.equal(await picker.inputValue(),'1')
      assert.match(await distance.innerText(),/相距 22.5px/)
      assert.ok(await marker.evaluate(el=>parseFloat((el as HTMLElement).style.top))>top)
      assert.match(await panel.locator('.preview-head').innerText(),/本次检查截图/)
      assert.deepEqual(requests,[picks])
      assert.ok(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1))
      await trial.press('Enter')
      await batch.getByText(/已检查 2 个画面，未发现预览风险/).waitFor()
      await panel.getByAltText('修正预览截图').waitFor()
      assert.equal(await picker.count(),0)
      assert.equal(await check('8px').isChecked(),!fixed)
      assert.equal(await panel.locator('.gap-source,.gap-back').count(),0)
      const changed=picks.flatMap((p,i)=>i===5 && fixed?[]:[i<4?p:{...p,value:'12px'}])
      assert.deepEqual(requests,[picks,changed])
      const preview=await panel.getByAltText('修正预览截图').getAttribute('src')
      assert.ok(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1))
      await panel.getByRole('button',{name:'撤销试用'}).press('Enter')
      await picker.waitFor()
      assert.ok(await check('8px').isChecked())
      assert.deepEqual(await panel.locator('.target-value select').evaluateAll(list=>list.map(e=>(e as HTMLSelectElement).value)),picks.map(p=>p.value))
      assert.deepEqual((await state(id)).selected.runs.map((r:any)=>r.id),[run])
      const {run:saved}=await post('repairDesign',{id,run,picks:changed})
      const audit=loadRun(id,saved).designAudit!
      assert.equal(audit.review,fixed?1:0)
      if (fixed) assert.equal(audit.rows.find(r=>r.status==='review')?.actual,'8px')
      await post('fit',{id,run:saved,sizes:['320x740']})
      const png=readFileSync(join(runDir(id,saved),'fit','320x740','after.png'))
      assert.ok(preview==='data:image/png;base64,'+png.toString('base64'))
      assert.deepEqual(errors,[])
      assert.equal(calls().length,count)
    } finally {await page.close()}
  })
})

test('最大间距分别来自历史深色大字和窄屏，按本次截图定位，过期或缺图时不猜测位置',{timeout:95000},async()=>{
  const {id}=await post('create',{...brief,title:'预约练习室',design:bookingSpec})
  const {made:[run]}=await post('design',{id,agent:'claude',concepts:['练习室间距样例']})
  const rows=loadRun(id,run).designAudit!.rows
  const picks=['8px','9px'].map(actual=>({index:rows.findIndex(r=>r.actual===actual),value:'7px'}))
  const [day,floor]=picks.map(p=>p.index)
  const fit='320x740',count=calls().length
  await post('fit',{id,run,sizes:[fit]})
  await post('reading',{id,run,size:'390x844',dark:true})
  await post('reading',{id,run,size:'390x844',dark:false})
  const {reading,history}=(await state(id)).selected.runs[0]
  const latest='reading/390x844-light-p1/'+reading.checkedAt
  const older='reading/'+history[0].key+'/'+history[0].report.checkedAt
  const body={id,run,picks,sizes:[fit,latest,older],capture:true}
  const results=await numberTrial(body)
  const {captures,gapEstimates}=results.at(-1)
  assert.deepEqual(gapEstimates,[{index:day,minimum:10},{index:floor,minimum:9}])
  assert.deepEqual(captures.gapLocations,[
    {index:floor,size:fit,mode:'normal',pair:0},
    {index:day,size:older,mode:'large',pair:0},
  ])
  assert.doesNotMatch(JSON.stringify(results),/前一天|琴房|days|floors|button|targetPairs/)
  for (const {index,size,mode,pair} of captures.gapLocations) {
    const image=await post('previewDesign',{id,run,picks,size,snapshot:captures.token,...(size===fit?{}:{mode})})
    assert.equal(image.fromBatch,true)
    assert.equal(image.targetPairs[pair].gap.index,index)
    assert.match(image.targetPairs[pair].detail,index===day?/相距 21px/:/相距 22px/)
    assert.doesNotMatch(JSON.stringify(image.targetPairs),/前一天|琴房|days|floors|button|selector|path/)
  }
  const file=join(runDir(id,run),'reading','history',history[0].key,'large.png')
  const original=readFileSync(file)
  try {
    rmSync(file)
    const expired=await send('previewDesign',{id,run,picks,size:older,mode:'large',snapshot:captures.token})
    assert.equal(expired.status,400)
    assert.match(await expired.text(),/截图已变化/)
    const stale=(await numberTrial(body)).at(-1)
    assert.equal(stale.complete,false)
    assert.equal(stale.captures,undefined)
    assert.equal(stale.gapEstimates,undefined)
  } finally {writeFileSync(file,original)}
  assert.equal(calls().length,count)
})

test('单项估算能定位唯一一对，截图被替换后撤回定位和试用入口',{timeout:55000},async()=>{
  const {id}=await post('create',{...brief,title:'练习室预约',design:fixedBarSpec})
  const {made:[run]}=await post('design',{id,agent:'claude',concepts:['练习室间距样例']})
  const size='320x740'
  await post('fit',{id,run,sizes:[size]})
  const file=join(runDir(id,run),'fit',size,'after.png'), original=readFileSync(file)
  const {withBrowser}=await import('../src/browser.ts')
  await withBrowser(async b=>{
    const page=await b.newPage()
    page.setDefaultTimeout(18000)
    try {
      await page.goto(s.url)
      await page.locator('#records [data-id="'+id+'"]').click()
      const panel=page.locator('#findings .design-audit').first()
      await panel.locator(':scope > summary').click()
      const box=panel.getByRole('checkbox',{name:'实测 8px，'})
      await box.press('Space')
      const batch=panel.locator('.preview-all')
      await batch.getByRole('button',{name:'检查全部 2 个画面'}).press('Enter')
      const locate=batch.getByRole('button',{name:/列）原值 8px 的依据.*320×740.*第 1 对/})
      await locate.press('Enter')
      const back=panel.getByRole('button',{name:'返回间距建议'})
      await back.waitFor()
      assert.equal(await panel.locator('.tap-marker').count(),4)
      assert.equal(await panel.locator('.tap-picker select').count(),0)
      assert.match(await panel.locator('.gap-selection').innerText(),/原值 8px · 第 1 对/)
      const trial=batch.getByRole('button',{name:/试用排列间距（列） 12px/})
      assert.ok(await trial.isVisible())
      await back.press('Enter')
      writeFileSync(file,'changed')
      await locate.press('Enter')
      await panel.getByText(/无法预览，检查期间截图已变化/).waitFor()
      assert.equal(await panel.locator('.gap-source,.gap-back,.gap-selection,.tap-marker').count(),0)
      assert.equal(await trial.count(),0)
      assert.ok(await box.isChecked())
    } finally {writeFileSync(file,original);await page.close()}
  })
})

test('未通过的列间距只在历史大字被裁切，按相同模式对照试算截图并核对记录是否过期',{timeout:60000},async()=>{
  const {id,run,day}=await fixedBar(),count=calls().length
  await post('reading',{id,run,size:'390x844'})
  await post('reading',{id,run,size:'430x932',dark:true})
  const {reading,history}=(await state(id)).selected.runs[0]
  const size='reading/'+history[0].key+'/'+history[0].report.checkedAt
  const sizes=['reading/430x932-dark-p1/'+reading.checkedAt,size]
  const selected={id,run,picks:[day],size,mode:'large'}
  const alternate={...selected,picks:[{...day,value:'12px'}]}
  const before=await post('previewDesign',selected),after=await post('previewDesign',alternate)
  const rows=await numberTrial({id,run,picks:[day],sizes,capture:true})
  const {rejected,captures}=rows.at(-1)
  assert.equal(rejected?.length,1,JSON.stringify(rows))
  const [item]=rejected
  assert.deepEqual(item.changes,alternate.picks)
  assert.equal(item.size,size)
  assert.equal(item.mode,'large')
  assert.match(item.reason,/控件宽 16px，可见 12px/)
  assert.doesNotMatch(JSON.stringify(item),/日期|前一天|days|button|html|selector|base64/i)
  const proof={...selected,snapshot:captures.token,trial:item.trial}
  const shown=await post('previewDesign',proof)
  assert.ok(shown.before===before.png && shown.png===after.png)
  assert.equal(shown.boxes.length,1)
  assert.equal(shown.boxes[0].w,100*12/390)
  assert.equal(shown.boxes[0].h,100*16/844)
  assert.deepEqual(Object.keys(shown.boxes[0]).sort(),['h','w','x','y'])
  assert.equal(item.boxes,undefined)
  assert.ok((await post('previewDesign',{...selected,snapshot:captures.token})).png===before.png)
  assert.equal((await send('previewDesign',{...proof,mode:'normal'})).status,400)
  assert.equal((await send('previewDesign',{...proof,size:sizes[0]})).status,400)
  const file=join(runDir(id,run),'reading','history',history[0].key,'large.png'),png=readFileSync(file)
  try {
    writeFileSync(file,'changed')
    const stale=await send('previewDesign',proof)
    assert.equal(stale.status,400)
    assert.match(await stale.text(),/截图已变化/)
  } finally {writeFileSync(file,png)}
  assert.deepEqual((await state(id)).selected.runs.map((r:any)=>r.id),[run])
  assert.equal(calls().length,count)
})

test('只读对照当前 7px 与被裁切的 12px，退出时恢复焦点，截图变化后不可继续查看',{timeout:60000},async()=>{
  const {id,run,day}=await fixedBar(),count=calls().length,size='320x740'
  await post('fit',{id,run,sizes:[size]})
  const current=await post('previewDesign',{id,run,size,picks:[day]})
  const other=await post('previewDesign',{id,run,size,picks:[{...day,value:'12px'}]})
  const path=join(runDir(id,run),'fit',size,'after.png'),original=readFileSync(path)
  const {withBrowser}=await import('../src/browser.ts')
  await withBrowser(async b=>{
    const page=await b.newPage({viewport:{width:320,height:840}})
    const errors:string[]=[],checks:unknown[]=[]
    page.setDefaultTimeout(18000)
    page.on('pageerror',e=>errors.push(e.message))
    page.on('request',r=>{if (r.url().endsWith('/api/previewAll')) checks.push(r.postDataJSON().picks)})
    try {
      await page.goto(s.url)
      await page.locator('#records [data-id="'+id+'"]').click()
      const panel=page.locator('#findings .design-audit').first()
      await panel.locator(':scope > summary').click()
      const selected=panel.getByRole('checkbox',{name:'实测 8px，'})
      await selected.press('Space')
      const batch=panel.locator('.preview-all')
      await batch.getByRole('button',{name:'检查全部 2 个画面'}).press('Enter')
      const reasons=batch.locator('.rejected-trials')
      const compare=reasons.getByRole('button',{name:/对照试算.*排列间距（列） 7px → 12px.*320×740 浅色/})
      await compare.waitFor()
      assert.match(await reasons.innerText(),/控件宽 16px，可见 12px/)
      assert.ok(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1))
      await compare.press('Enter')
      const dialog=page.locator('#proof')
      await dialog.waitFor()
      const slider=dialog.getByRole('slider',{name:/当前选择/})
      assert.ok(await slider.evaluate(el=>el===document.activeElement))
      assert.ok(await dialog.getByAltText('当前选择').getAttribute('src')==='data:image/png;base64,'+current.png)
      assert.ok(await dialog.getByAltText('未通过的试算').getAttribute('src')==='data:image/png;base64,'+other.png)
      assert.match(await dialog.innerText(),/控件宽 16px，可见 12px/)
      assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1))
      const view=dialog.locator('.compare')
      const local=await view.boundingBox()
      const images=await dialog.locator('img').evaluateAll(imgs=>imgs.map(i=>i.getBoundingClientRect().toJSON()))
      assert.deepEqual(images[0],images[1])
      assert.ok(images[0].width>2.5*local!.width)
      // 实际量取局部图中右侧蓝色按钮的宽度，避免滑块按原图比例裁切，造成左右串图。
      async function rightButtonWidth(frame=view) {
        const {width,height,data}=PNG.sync.read(await frame.screenshot())
        let left=width,right=0
        for (let x=Math.ceil(width/2);x<width;x++) for (let y=0;y<height;y++) {
          const i=4*(y*width+x)
          if (data[i+2]-data[i]>55) {left=Math.min(left,x);right=Math.max(right,x);break}
        }
        return Math.round((right-left+1)*320/images[0].width)
      }
      const requests:string[]=[]
      page.on('request',r=>{if (r.url().includes('/api/preview')) requests.push(r.url())})
      await slider.press('End')
      assert.equal(await slider.inputValue(),'100')
      assert.equal(await rightButtonWidth(),16)
      await slider.press('Home')
      assert.equal(await slider.inputValue(),'0')
      assert.equal(await slider.getAttribute('aria-valuetext'),'当前选择 0%，未通过的试算 100%')
      assert.equal(await rightButtonWidth(),12)
      // 分隔线越过按钮时，局部窗口的 80% 已在原图的 94% 处。
      await view.click({position:{x:local!.width*.8,y:50}})
      assert.equal(await slider.inputValue(),'80')
      assert.equal(await rightButtonWidth(),16)
      await view.click({position:{x:local!.width*.25,y:50}})
      assert.equal(await slider.inputValue(),'25')
      assert.equal(await rightButtonWidth(),12)
      await dialog.getByRole('button',{name:'查看整屏'}).press('Enter')
      assert.equal(await slider.inputValue(),'25')
      assert.equal((await dialog.locator('img').first().boundingBox())!.width,(await view.boundingBox())!.width)
      const zoom=dialog.getByRole('button',{name:'放大问题位置'})
      assert.ok(await zoom.evaluate(el=>el===document.activeElement))
      await zoom.press('Space')
      assert.equal(await slider.inputValue(),'25')
      assert.deepEqual(await view.boundingBox(),local)
      await dialog.getByRole('button',{name:'双图对照'}).press('Enter')
      const windows=dialog.locator('.proof-panes .local-view')
      assert.equal(await rightButtonWidth(windows.nth(0)),16)
      assert.equal(await rightButtonWidth(windows.nth(1)),12)
      await dialog.getByRole('button',{name:'查看整屏'}).press('Enter')
      assert.equal(await windows.count(),0)
      await dialog.getByRole('button',{name:'滑动对照'}).press('Enter')
      assert.equal(await slider.inputValue(),'25')
      await zoom.press('Enter')
      assert.equal(await rightButtonWidth(),12)
      assert.deepEqual(requests,[])
      await page.keyboard.press('Escape')
      await dialog.waitFor({state:'hidden'})
      assert.ok(await compare.evaluate(el=>el===document.activeElement))
      assert.ok(await selected.isChecked())
      assert.equal(await panel.locator('.target-value select:visible').inputValue(),'7px')
      assert.equal(await panel.getByRole('button',{name:'撤销试用'}).count(),0)
      writeFileSync(path,'changed')
      await compare.press('Enter')
      await batch.getByText(/截图已变化/).waitFor()
      assert.equal(await reasons.count(),0)
      assert.equal(await panel.getByAltText('修正预览截图').count(),0)
      assert.equal(await panel.getByRole('button',{name:'整屏对照'}).count(),0)
      assert.ok(!await dialog.isVisible())
      assert.deepEqual(checks,[[day]])
      assert.deepEqual(errors,[])
      assert.equal(calls().length,count)
      assert.deepEqual((await state(id)).selected.runs.map((r:any)=>r.id),[run])
    } finally {writeFileSync(path,original);await page.close()}
  })
})

test('自习室同时调整三组间距和日期栏内边距，四项都经复查才推荐',{timeout:90000},async()=>{
  const {id}=await post('create',{...brief,title:'自习室选座',design:bookingSpec})
  const {made:[run]}=await post('design',{id,agent:'claude',concepts:['留白栏自习室']})
  const count=calls().length,rows=loadRun(id,run).designAudit!.rows
  const pick=(actual:string,value='7px')=>{
    const index=rows.findIndex(r=>r.actual===actual+'px')
    assert.ok(index>=0,actual)
    return {index,value}
  }
  const picks=['6.75','6.875','9','8','8.5'].map(v=>pick(v))
  const size='320x740'
  await post('fit',{id,run,sizes:[size]})
  const all=await numberTrial({id,run,picks,sizes:[size],capture:true})
  const result=all.at(-1)
  assert.ok(result.complete)
  assert.match(result.rejected.find((r:any)=>r.changes.length===1 && r.changes[0].index===picks[3].index).reason,/控件宽 16px，可见 12px/)
  const expected=[pick('9','12px'),pick('8','12px'),pick('8.5','12px'),pick('6.875','2px')]
  assert.deepEqual(result.dimensions.bundle,expected,JSON.stringify(result.dimensions))
  assert.deepEqual(result.dimensions.padding,[{gap:picks[3].index,index:picks[1].index,clipped:4}])
  assert.equal(result.deferred,undefined)
  const combos=all.flatMap(r=>r.testingPair || r.testingBundle?[r.testingPair ?? r.testingBundle]:[])
  assert.equal(combos.length,5)
  assert.equal(new Set(combos.map(c=>JSON.stringify(c))).size,5)
  assert.equal(result.dimensions.bundlesTried,2)
  assert.doesNotMatch(JSON.stringify(all),/#days|clippedBy|nth-of-type|padding-left/)
  const changed=picks.map(p=>expected.find(e=>e.index===p.index) ?? p)
  const verified=await numberTrial({id,run,picks:changed,sizes:[size]})
  assert.deepEqual(verified.slice(0,2).map(x=>x.warnings),[[],[]])
  const preview=await post('previewDesign',{id,run,picks:changed,size})
  const {run:saved}=await post('repairDesign',{id,run,picks:changed})
  await post('fit',{id,run:saved,sizes:[size]})
  assert.equal(readFileSync(join(runDir(id,saved),'fit',size,'after.png'),'base64'),preview.png)
  assert.equal(loadRun(id,saved).designAudit!.review,loadRun(id,run).designAudit!.review-5)
  assert.equal(calls().length,count)
})

test('手机上解释日期栏收紧左内边距的原因，键盘试用四项再撤销，保留标题留白',{timeout:85000},async()=>{
  const {id}=await post('create',{...brief,title:'自习室选座',design:bookingSpec})
  const {made:[run]}=await post('design',{id,agent:'claude',concepts:['留白栏自习室']})
  const count=calls().length
  await post('fit',{id,run,sizes:['320x740']})
  const {withBrowser}=await import('../src/browser.ts')
  await withBrowser(async b=>{
    const page=await b.newPage({viewport:{width:320,height:840}})
    page.setDefaultTimeout(46000)
    const errors:string[]=[],requests:string[][]=[]
    page.on('pageerror',e=>errors.push(e.message))
    page.on('request',r=>{
      if (r.url().endsWith('/api/previewAll')) requests.push(r.postDataJSON().picks.map((p:any)=>p.value))
    })
    try {
      await page.goto(s.url)
      await page.locator('#records [data-id="'+id+'"]').click()
      const panel=page.locator('#findings .design-audit').first()
      await panel.locator(':scope > summary').click()
      for (const actual of ['6.75','6.875','9','8','8.5'])
        await panel.getByRole('checkbox',{name:'实测 '+actual+'px，'}).press('Space')
      const batch=panel.locator('.preview-all')
      await batch.getByRole('button',{name:'检查全部 2 个画面'}).press('Enter')
      await batch.getByText(/已检查 2 个画面，1 个需留意/).waitFor()
      const report=await batch.innerText()
      assert.match(report,/单独把排列间距（列）（原值 8px）改为 12px 时，控件被裁掉 4px。建议同时把这个容器的内边距（左）从 7px 减到 2px/)
      const table=batch.getByRole('table',{name:'排列间距试用明细'})
      assert.equal(await table.locator('tbody tr').count(),3)
      assert.equal(await table.locator('.gap-source').count(),3)
      assert.ok(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1))
      const trial=batch.getByRole('button',{name:'一起试用 3 组间距和 1 组内边距'})
      const menu=panel.getByRole('combobox',{name:'内边距（左）的目标值'})
      const targets=()=>panel.locator('.target-value select').evaluateAll(list=>list.map(e=>(e as HTMLSelectElement).value))
      const original=await targets()
      const proof=batch.getByRole('button',{name:/对照单项试算.*原值 8px.*7px → 12px.*320×740/})
      assert.ok(!await batch.locator('.rejected-trials').evaluate(el=>(el as HTMLDetailsElement).open))
      await proof.press('Enter')
      const dialog=page.locator('#proof')
      await dialog.waitFor()
      assert.match(await dialog.innerText(),/控件宽 16px，可见 12px/)
      assert.ok(await dialog.getByRole('button',{name:'查看整屏'}).isVisible())
      await page.keyboard.press('Escape')
      await dialog.waitFor({state:'hidden'})
      assert.ok(await proof.evaluate(e=>document.activeElement===e))
      assert.deepEqual(await targets(),original)
      assert.equal(await menu.inputValue(),'7px')
      await trial.press('Enter')
      await batch.getByText(/已检查 2 个画面，未发现预览风险/).waitFor()
      assert.equal(await menu.inputValue(),'2px')
      assert.equal(await trial.count(),0)
      assert.deepEqual(requests,[Array(5).fill('7px'),['7px','2px','12px','12px','12px']])
      await panel.getByRole('button',{name:'撤销试用'}).press('Enter')
      assert.deepEqual(await targets(),original)
      assert.equal(await panel.locator('.target-value select:visible').count(),5)
      assert.deepEqual(errors,[])
      assert.deepEqual((await state(id)).selected.runs.map((r:any)=>r.id),[run])
      assert.equal(calls().length,count)
    } finally {await page.close()}
  })
})

async function sharedInset(concept='共享留白自习室') {
  const {id}=await post('create',{...brief,title:'自习室选座',design:bookingSpec})
  const {made:[run]}=await post('design',{id,agent:'claude',concepts:[concept]})
  const rows=loadRun(id,run).designAudit!.rows
  const pick=(actual:string,value='7px')=>{
    const index=rows.findIndex(r=>r.actual===actual+'px')
    assert.ok(index>=0,actual)
    return {index,value}
  }
  const size='320x740',pad=pick('6.875','2px')
  assert.equal(rows[pad.index].count,2)
  await post('fit',{id,run,sizes:[size]})
  const picks=['9','8','8.5'].map(v=>pick(v))
  return {id,run,size,pad,picks,changes:[...picks.map(p=>({...p,value:'12px'})),pad]}
}

test('只选间距时独立复核共享内边距，保留暂缓选择，另存仍以用户传入项为准',{timeout:90000},async()=>{
  const {id,run,size,pad,picks,changes}=await sharedInset()
  const count=calls().length
  const results=await numberTrial({id,run,picks,sizes:[size],capture:true})
  const last=results.at(-1)
  assert.ok(last.complete)
  assert.equal(last.deferred?.index,picks[1].index)
  assert.deepEqual(last.paddingExtension?.changes,changes)
  assert.deepEqual(last.paddingExtension.added,[pad.index])
  assert.deepEqual(last.paddingExtension.padding,[{gap:picks[1].index,index:pad.index,clipped:3.88}])
  assert.equal(last.paddingExtension.previous,10)
  assert.equal(last.paddingExtension.review,5)
  assert.equal(last.dimensions.bundle,undefined)
  assert.equal(last.dimensions.pair,undefined)
  assert.equal(results.filter(r=>r.testingPadding).length,1)
  assert.ok(last.rejected.every((r:any)=>r.changes.every((p:any)=>p.index!==pad.index)))
  assert.doesNotMatch(JSON.stringify(results),/#days|nth-of-type|padding-left|tapClip/)
  const chosen=await post('previewDesign',{id,run,picks,size,snapshot:last.captures.token})
  assert.match(chosen.warnings.join(''),/误触/)
  const choices=last.captures.options
  assert.deepEqual(choices.map((c:any)=>[c.size,c.mode,c.kind]),[['','normal','both'],[size,'normal','both']])
  const held=changes.filter(c=>c.index!==picks[1].index && c.index!==pad.index)
  for (const {size:key,trial} of choices) {
    const request={id,run,picks,size:key || undefined,snapshot:last.captures.token,trial}
    const proof=await post('previewDesign',request)
    assert.equal(proof.kind,'both')
    if (key) {
      const date=proof.spacings.find((s:any)=>s.axis==='x' && s.boxes[0].y<20)
      assert.deepEqual(date.px,[8.0625,12.5])
      assert.equal(date.boxes.length,4)
      assert.doesNotMatch(JSON.stringify(proof.spacings),/path|selector|button|days/)
    } else assert.deepEqual(proof.spacings,[])
    assert.ok(proof.before===(await post('previewDesign',{id,run,picks:held,size:key || undefined})).png)
    assert.ok(proof.png===(await post('previewDesign',{id,run,picks:changes,size:key || undefined})).png)
    assert.ok(proof.differences.boxes.some((b:any)=>b.x<25 && b.y<10))
    assert.ok(proof.differences.boxes.some((b:any)=>b.x>65 && b.y<25))
    assert.equal(proof.targetPairs,undefined)
    assert.equal((await send('previewDesign',{...request,size:key?undefined:size})).status,400)
  }
  assert.equal((await send('previewDesign',{id,run,picks:changes,size,snapshot:last.captures.token})).status,400)
  const {run:saved}=await post('repairDesign',{id,run,picks})
  const record=loadRun(id,saved)
  assert.equal(record.designRepair!.groups,3)
  assert.equal(record.designAudit!.rows.find(r=>r.actual==='6.875px')?.count,2)
  assert.equal(calls().length,count)
})

test('共享留白会裁切另一个位置时不建议加选，仍可暂缓日期',{timeout:90000},async()=>{
  const {id,run,size,picks,changes}=await sharedInset('共享留白受限')
  const probe=await post('previewDesign',{id,run,picks:changes,size})
  assert.match(probe.warnings.join(''),/裁切/)
  const results=await numberTrial({id,run,picks,sizes:[size],capture:true})
  assert.equal(results.filter(r=>r.testingPadding).length,1)
  assert.equal(results.at(-1).paddingExtension,undefined)
  assert.equal(results.at(-1).deferred?.index,picks[1].index)
  assert.deepEqual(results.at(-1).captures.options.map((o:any)=>o.kind),['deferred','deferred'])
  assert.deepEqual((await state(id)).selected.runs.map((r:any)=>r.id),[run])
})

test('手机上查看加选内边距的两处位置，主动试用并撤销后恢复隐藏的手选值',{timeout:110000},async()=>{
  const {id,run,picks,changes}=await sharedInset()
  const count=calls().length
  const {withBrowser}=await import('../src/browser.ts')
  await withBrowser(async b=>{
    const page=await b.newPage({viewport:{width:320,height:840}})
    const errors:string[]=[],requests:unknown[]=[]
    page.setDefaultTimeout(72000)
    page.on('pageerror',e=>errors.push(e.message))
    page.on('request',r=>{
      if (r.url().endsWith('/api/previewAll')) requests.push(r.postDataJSON().picks)
    })
    try {
      await page.goto(s.url)
      await page.locator('#records [data-id="'+id+'"]').click()
      const panel=page.locator('#findings .design-audit').first()
      await panel.locator(':scope > summary').click()
      const check=(actual:string)=>panel.getByRole('checkbox',{name:'实测 '+actual+'px，'})
      const pad=check('6.875'),menu=panel.getByRole('combobox',{name:'内边距（左）的目标值'})
      await pad.press('Space')
      await menu.selectOption('4px')
      await pad.press('Space')
      for (const actual of ['9','8','8.5']) await check(actual).press('Space')
      const batch=panel.locator('.preview-all'),option=batch.locator('.padding-option')
      await batch.getByRole('button',{name:'检查全部 2 个画面'}).press('Enter')
      await batch.getByText(/已检查 2 个画面，1 个需留意/).waitFor()
      assert.ok(await option.isVisible(),await batch.innerText())
      const message=await option.innerText()
      assert.match(message,/主画面待核对 10 → 5/)
      assert.match(message,/尚未勾选 · 内边距（左） 6.875px → 2px，将同时修改整组 2 处/)
      assert.equal(await option.locator('tbody tr').count(),3)
      assert.ok(await batch.getByRole('button',{name:/暂缓排列间距/}).isVisible())
      assert.equal(await batch.locator('.defer-option:not(.padding-option) tbody tr').count(),2)
      assert.ok(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1))
      const compare=batch.getByRole('button',{name:'对照两个方案'})
      const sizes=batch.getByRole('combobox',{name:'建议对照画面'})
      assert.equal(await sizes.locator('option').count(),2)
      assert.match(await sizes.inputValue(),/320×740/)
      const proof=page.locator('#proof')
      const slider=proof.getByRole('slider',{name:/暂缓一组/})
      const areas=proof.getByRole('combobox',{name:'查看变化位置'})
      const reads:number[]=[]
      page.on('request',r=>{
        if (r.url().endsWith('/api/previewDesign') && r.postDataJSON().trial) reads.push(r.postDataJSON().trial)
      })
      await compare.press('Enter')
      await proof.waitFor()
      const swipe=proof.getByRole('button',{name:'滑动对照'})
      const panes=proof.locator('.proof-panes figure')
      assert.equal(await panes.count(),2)
      assert.ok(await swipe.evaluate(el=>el===document.activeElement))
      assert.equal(await slider.count(),0)
      const captions=await panes.locator('figcaption').allInnerTexts()
      assert.match(captions[0],/暂缓一组[\s\S]*排列间距（列） 原值[\s\S]*内边距（左） 原值/)
      assert.match(captions[1],/加选内边距[\s\S]*排列间距（列） 12px[\s\S]*内边距（左） 2px/)
      assert.ok(!captions.join('').includes('排列间距（行）'))
      assert.ok(await areas.locator('option').count()>=2)
      const frames=panes.locator('.local-view')
      const bounds=()=>frames.evaluateAll(nodes=>nodes.map(e=>e.getBoundingClientRect().toJSON()))
      const [upper,lower]=await bounds()
      assert.equal(upper.x,lower.x)
      assert.ok(upper.y+upper.height<=lower.y)
      assert.equal(upper.width,lower.width)
      assert.match(await areas.inputValue(),/右上方/)
      const distances=panes.locator('.distance')
      assert.deepEqual(await distances.allTextContents(),['实测外框水平间距 约 8.06px','实测外框水平间距 12.5px'])
      // 实测两张局部图中的绿色按钮，检查箭头白色笔画和按钮之间的实际距离。
      // 16.5px 的网格轨道内，16px 按钮间的 12.5px 空白在原 PNG 上取整为 13px。
      for (const [i,gap] of [8,13].entries()) {
        const frame=frames.nth(i)
        const scale=(await frame.locator('img').boundingBox())!.width/320
        const {width,height,data}=PNG.sync.read(await frame.screenshot())
        const buttons:{start:number;end:number}[]=[]
        for (let x=0;x<width;x++) {
          const k=(Math.floor(height/2)*width+x)*4
          if (data[k+1]-data[k]<35) continue
          const prev=buttons.at(-1)
          if (prev && x-prev.end<scale*3) prev.end=x
          else buttons.push({start:x,end:x})
        }
        assert.equal(buttons.length,2)
        assert.equal(Math.round((buttons[1].start-buttons[0].end-1)/scale),gap)
        for (const {start,end} of buttons) {
          let white=0
          for (let y=Math.floor(height/2-5*scale);y<=height/2+5*scale;y++)
            for (let x=Math.ceil(start+scale*2);x<end-scale*2;x++) if (data[(y*width+x)*4]>220) white++
          assert.ok(white>scale*scale*3,'箭头应完整可见')
        }
      }
      await page.setViewportSize({width:1080,height:840})
      const [left,right]=await bounds()
      assert.equal(left.y,right.y)
      assert.ok(left.x+left.width<=right.x)
      assert.ok(Math.abs(left.width-right.width)<1)
      await page.setViewportSize({width:320,height:840})
      await proof.getByRole('button',{name:'查看整屏'}).press('Enter')
      assert.deepEqual(await distances.allTextContents(),['',''])
      await areas.selectOption({index:1})
      assert.match(await areas.inputValue(),/左上方/)
      assert.equal(await frames.count(),2)
      assert.deepEqual(await distances.allTextContents(),['',''])
      await swipe.press('Enter')
      await slider.waitFor()
      assert.match(await slider.getAttribute('aria-valuetext') ?? '',/暂缓一组 50%，加选内边距 50%/)
      const line=proof.locator('.compare')
      const offset=()=>line.evaluate(el=>getComputedStyle(el).getPropertyValue('--crop-x'))
      const first=await offset()
      await slider.press('Home')
      await areas.selectOption({index:0})
      assert.notEqual(await offset(),first)
      assert.equal(await slider.inputValue(),'0')
      assert.ok(await proof.evaluate(el=>el.scrollWidth<=el.clientWidth+1))
      await proof.getByRole('button',{name:'查看整屏'}).press('Enter')
      assert.equal(await proof.locator('.local-view').count(),0)
      await slider.press('End')
      await proof.getByRole('button',{name:'放大变化位置'}).press('Enter')
      assert.equal(await slider.inputValue(),'100')
      await proof.getByRole('button',{name:'双图对照'}).press('Enter')
      assert.match(await distances.nth(1).innerText(),/12.5px/)
      assert.equal(await proof.locator('img').count(),2)
      assert.ok(await proof.evaluate(el=>el.scrollWidth<=el.clientWidth+1))
      await page.keyboard.press('Escape')
      await proof.waitFor({state:'hidden'})
      assert.ok(await compare.evaluate(el=>el===document.activeElement))
      assert.equal(reads.length,1)
      await sizes.selectOption({index:0})
      await compare.press('Enter')
      await swipe.waitFor()
      assert.equal(await proof.locator('#proofTitle').innerText(),'主画面')
      await page.keyboard.press('Escape')
      await proof.waitFor({state:'hidden'})
      assert.equal(new Set(reads).size,2)
      assert.ok(!await pad.isChecked())
      assert.deepEqual(requests,[picks])
      const show=option.getByRole('button',{name:/查看位置.*内边距/})
      await show.press('Enter')
      const dialog=page.locator('#issueDialog')
      await dialog.waitFor()
      const jump=dialog.locator('#issueJump')
      assert.equal(await jump.locator('option').count(),2)
      const marker=dialog.locator('#issueFrame i')
      await marker.waitFor()
      const top=await marker.evaluate(el=>el.getBoundingClientRect().top)
      await jump.selectOption({index:1})
      assert.ok(await marker.evaluate(el=>el.getBoundingClientRect().top)>top)
      await page.keyboard.press('Escape')
      await dialog.waitFor({state:'hidden'})
      assert.ok(await show.evaluate(e=>e===document.activeElement))
      assert.ok(!await pad.isChecked())
      assert.deepEqual(requests,[picks])
      await option.getByRole('button',{name:'加选 1 组内边距并试用 4 项调整'}).press('Enter')
      await batch.getByText(/已检查 2 个画面，未发现预览风险/).waitFor()
      assert.ok(await pad.isChecked())
      assert.equal(await menu.inputValue(),'2px')
      assert.equal(await option.count(),0)
      assert.deepEqual(requests,[picks,changes])
      await panel.getByRole('button',{name:'撤销试用'}).press('Enter')
      assert.ok(!await pad.isChecked())
      assert.deepEqual(await panel.locator('.target-value select:visible').evaluateAll(list=>list.map(e=>(e as HTMLSelectElement).value)),['7px','7px','7px'])
      await pad.press('Space')
      assert.equal(await menu.inputValue(),'4px')
      assert.deepEqual(errors,[])
      assert.deepEqual((await state(id)).selected.runs.map((r:any)=>r.id),[run])
      assert.equal(calls().length,count)
    } finally {await page.close()}
  })
})

const compactTicketSpec='---\nname: Ticket\nspacing:\n  small: 7px\n  medium: 8px\n  wide: 12px\n---\n# Ticket'

test('购票页原有误触风险稍有改善仍留痕，选择间距按主画面与窄屏分别推荐',{timeout:75000},async()=>{
  const {id}=await post('create',{...brief,title:'预订门票',design:compactTicketSpec})
  const {made:[run]}=await post('design',{id,agent:'claude',concepts:['紧凑票数样例']})
  const count=calls().length,rows=loadRun(id,run).designAudit!.rows
  const index=rows.findIndex(r=>r.actual==='6.5px')
  assert.equal(rows[index].recommendation?.value,'8px')
  const size='320x740'
  await post('fit',{id,run,sizes:[size]})
  const fit=JSON.parse(readFileSync(join(runDir(id,run),'fit',size,'result.json'),'utf8'))
  const narrow=fit.designAudit.rows.find((r:any)=>r.actual==='6.5px')
  assert.equal(narrow.recommendation.value,'12px')
  assert.match(narrow.recommendation.reason,/10px/)
  const pick=(value:string)=>({id,run,picks:[{index,value}]})
  const preview=await post('previewDesign',pick('7px'))
  assert.match(preview.warnings.join(''),/原有.*22.5px → 23px.*不足 24px/)
  assert.equal(preview.canTry,true)
  const fitPreview=await post('previewDesign',{...pick('8px'),size})
  assert.match(fitPreview.warnings.join(''),/原有.*20.5px → 22px/)
  const trial=await numberTrial({...pick('7px'),sizes:[size]})
  assert.deepEqual(trial.at(-1).dimensions.choices,[{index,value:'12px'}])
  assert.equal(trial.at(-1).dimensions.tried,1)
  assert.deepEqual(trial.at(-1).gapEstimates,[{index,minimum:10}])
  const verified=(await numberTrial({...pick('12px'),sizes:[size],capture:true})).at(-1)
  assert.equal(verified.gapSamples.length,1)
  const [{before,after,others,...detail}]=verified.gapSamples
  assert.deepEqual(detail,{index,size,mode:'normal',css:12,axis:'x',px:12,previous:6.5,priorDistance:20.5,distance:26,limit:24})
  assert.deepEqual(others.map(({size,mode,priorDistance,distance}:any)=>[size,mode,priorDistance,distance]),[['','normal',22.5,28]])
  assert.equal(before.length,2)
  assert.equal(after.length,2)
  assert.doesNotMatch(JSON.stringify(verified.gapSamples),/path|button|adult|label|selector/)
  const {run:manual}=await post('repairDesign',pick('7px'))
  assert.equal(loadRun(id,manual).designRepair?.gapProof,undefined)
  const risk=loadRun(id,manual).findings.find(f=>f.rule==='pointer-crowded')!
  assert.match(risk.message,/原有.*23px/)
  assert.deepEqual(risk.locations?.map(l=>l.box),preview.targetPairs[0].after)
  const {run:corrected}=await post('repairDesign',pick('12px'))
  assert.ok(!loadRun(id,corrected).findings.some(f=>f.rule==='pointer-crowded'))
  const saved=loadRun(id,corrected),proof=saved.designRepair?.gapProof
  assert.ok(proof,JSON.stringify([saved.status,saved.designRepair]))
  assert.equal(proof.width,390)
  assert.equal(proof.samples.length,1)
  const [{after:locations,...values}]=proof.samples
  assert.equal(locations.length,2)
  assert.deepEqual(values,{label:'排列间距（列）',from:6.5,css:12,axis:'x',px:12,previous:6.5,priorDistance:22.5,distance:28,limit:24})
  assert.doesNotMatch(JSON.stringify(proof),/path|button|selector|adult|index|before|nth-child/)
  const {saveReport}=await import('../src/report.ts')
  const report=readFileSync(saveReport(loadCase(id),saved,false),'utf8')
  assert.match(report,/主画面间距实测.*390×844/)
  assert.match(report,/排列间距（列） 6.5px → 12px/)
  assert.match(report,/中心相距 28px（原为 22.5px/)
  assert.doesNotMatch(report,/中心相距 26px|<svg|data:image/)
  assert.equal(calls().length,count)
})

test('购票页先填 8px，手选 7px 时提示原有风险，大字复核后可试用 12px 并撤销',{timeout:95000},async()=>{
  const {id}=await post('create',{...brief,title:'周六下午场',design:compactTicketSpec})
  const {made:[run]}=await post('design',{id,agent:'claude',concepts:['紧凑票数样例']})
  const count=calls().length
  await post('reading',{id,run,size:'390x844'})
  const {withBrowser}=await import('../src/browser.ts')
  await withBrowser(async b=>{
    const page=await b.newPage({viewport:{width:320,height:860}})
    page.setDefaultTimeout(28000)
    const errors:string[]=[]
    page.on('pageerror',e=>errors.push(e.message))
    try {
      await page.goto(s.url)
      await page.locator('#records [data-id="'+id+'"]').click()
      const panel=page.locator('#findings .design-audit').first()
      await panel.locator(':scope > summary').click()
      const check=panel.getByRole('checkbox',{name:'实测 6.5px，'})
      assert.match(await check.getAttribute('aria-description') ?? '',/推荐.*8px.*估算/)
      await check.press('Space')
      const menu=panel.getByRole('combobox',{name:'排列间距（列）的目标值'})
      assert.equal(await menu.inputValue(),'8px')
      await menu.selectOption('7px')
      await panel.locator('.preview-risk').getByText(/原有.*22.5px → 23px/).waitFor()
      assert.equal(await panel.locator('.tap-marker').count(),4)
      assert.ok(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1))
      await menu.selectOption('8px')
      const batch=panel.locator('.preview-all')
      await batch.getByRole('button',{name:'检查全部 2 组'}).press('Enter')
      await batch.getByText(/已检查 2 组，1 组需留意/).waitFor()
      assert.match(await batch.innerText(),/字号 200% · 原有.*20.5px → 22px/)
      assert.equal(await batch.locator('.gap-sample').count(),0)
      const source=batch.getByRole('button',{name:/原值 6.5px 的依据.*字号 200%/})
      await source.press('Enter')
      await panel.getByRole('button',{name:'返回间距建议'}).waitFor()
      assert.equal(await panel.getByRole('combobox',{name:'修正预览阅读模式'}).inputValue(),'large')
      await batch.getByRole('button',{name:/试用排列间距（列） 12px/}).press('Enter')
      await batch.getByText(/已检查 2 组，未发现预览风险/).waitFor()
      assert.equal(await menu.inputValue(),'12px')
      const sample=batch.locator('.gap-sample')
      assert.match(await sample.innerText(),/中心相距 26px（原为 20.5px/)
      const more=sample.locator('details')
      const summary=more.locator('summary')
      assert.match(await summary.innerText(),/另有 3 个画面的实测值/)
      await summary.press('Enter')
      assert.match(await more.innerText(),/中心相距 28px（原为 22.5px/)
      assert.equal(await more.locator('.gap-view').count(),1)
      assert.equal(await more.getByRole('button').count(),3)
      const main=more.getByRole('button',{name:/主画面.*两个控件/})
      await main.press('Enter')
      const back=panel.getByRole('button',{name:'返回间距实测值'})
      await back.waitFor()
      assert.match(await panel.locator('.gap-selection').innerText(),/中心相距 28px（原为 22.5px/)
      assert.equal(await panel.locator('.tap-marker.measured').count(),4)
      await back.press('Enter')
      assert.ok(await main.evaluate(el=>el===document.activeElement))
      await more.getByRole('button',{name:/加大间距.*两个控件/}).press('Enter')
      await back.waitFor()
      assert.equal(await panel.getByRole('combobox',{name:'修正预览阅读模式'}).inputValue(),'spacing')
      assert.ok(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1))
      await summary.press('Space')
      assert.ok(!await main.isVisible())
      await sample.getByRole('button',{name:/阅读 390×844.*字号 200%.*两个控件/}).click()
      await panel.getByRole('button',{name:'返回间距实测值'}).waitFor()
      assert.match(await panel.locator('.gap-selection').innerText(),/外框间距 6.5px → 12px/)
      assert.equal(await panel.locator('.tap-marker.measured').count(),4)
      assert.ok(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1))
      await panel.getByRole('button',{name:'撤销试用'}).press('Enter')
      assert.equal(await menu.inputValue(),'8px')
      assert.deepEqual(errors,[])
      assert.deepEqual((await state(id)).selected.runs.map((r:any)=>r.id),[run])
      assert.equal(calls().length,count)
    } finally {await page.close()}
  })
})

test('购票页两档都不能消除原有误触风险时不自动选，手选可预览，离线也解释原因',{timeout:55000},async()=>{
  const design=compactTicketSpec.replace('  wide: 12px\n','')
  const {id}=await post('create',{...brief,title:'周末购票',size:'320x740',design})
  const {made:[run]}=await post('design',{id,agent:'claude',concepts:['紧凑票数样例']})
  const count=calls().length,initial=loadRun(id,run),rows=initial.designAudit!.rows
  const index=rows.findIndex(r=>r.actual==='6.5px')
  assert.equal(rows[index].recommendation,undefined)
  assert.deepEqual(rows[index].choices,['7px','8px'])
  const {saveReport}=await import('../src/report.ts')
  assert.match(readFileSync(saveReport(loadCase(id),initial,false),'utf8'),/原有控件可能误触。估算间距至少需 10px/)
  const {withBrowser}=await import('../src/browser.ts')
  await withBrowser(async b=>{
    const page=await b.newPage({viewport:{width:320,height:840}})
    page.setDefaultTimeout(18000)
    try {
      await page.goto(s.url)
      await page.locator('#records [data-id="'+id+'"]').click()
      const panel=page.locator('#findings .design-audit').first()
      await panel.locator(':scope > summary').click()
      await panel.getByRole('checkbox',{name:'实测 6.5px，'}).press('Space')
      const menu=panel.getByRole('combobox',{name:'排列间距（列）的目标值'})
      assert.equal(await menu.inputValue(),'')
      assert.match(await menu.getAttribute('aria-description') ?? '',/估算间距至少需 10px/)
      const batch=panel.locator('.preview-all')
      await batch.getByRole('button',{name:'试算可用间距'}).press('Enter')
      await batch.getByRole('button',{name:/对照试算.*7px → 8px/}).waitFor()
      assert.match(await batch.innerText(),/原有.*20.5px → 22px/)
      assert.equal(await batch.getByRole('button',{name:/试用/}).count(),0)
      assert.equal(await menu.inputValue(),'')
      assert.ok(await panel.getByRole('button',{name:'修正并复查'}).isDisabled())
      await menu.selectOption('7px')
      await panel.locator('.preview-risk').getByText(/原有.*20.5px → 21px/).waitFor()
      assert.equal(await batch.locator('.rejected-trials').count(),0)
      assert.equal(await menu.inputValue(),'7px')
      assert.equal(calls().length,count)
    } finally {await page.close()}
  })
})

test('购票页原本刚好相切时避开 7px，手选可复现新增风险，推荐值通过预览',{timeout:55000},async()=>{
  const design=compactTicketSpec.replace('  medium: 8px\n','')
  const {id}=await post('create',{...brief,title:'周末购票',design})
  const {made:[run]}=await post('design',{id,agent:'claude',concepts:['临界票数样例']})
  const count=calls().length,rows=loadRun(id,run).designAudit!.rows
  const index=rows.findIndex(r=>r.label==='排列间距（列）')
  assert.equal(rows[index].actual,'8px')
  assert.equal(rows[index].recommendation?.value,'12px')
  assert.match(rows[index].recommendation!.reason,/至少需 8px/)
  const preview=(value:string)=>post('previewDesign',{id,run,picks:[{index,value}]})
  const manual=await preview('7px')
  assert.match(manual.warnings.join(''),/23px.*不足 24px/)
  assert.doesNotMatch(manual.warnings.join(''),/原有/)
  assert.deepEqual((await preview('12px')).warnings,[])
  assert.equal(calls().length,count)
})

test('购票页两端对齐吸收间距变化，留空试算复核宽窄屏，试用再撤销保留其他手选值',{timeout:85000},async()=>{
  const design=compactTicketSpec.replace('  medium: 8px\n  wide: 12px','  slim: 6px')
  const {id}=await post('create',{...brief,title:'购票人数',design})
  const {made:[run]}=await post('design',{id,agent:'claude',concepts:['两端对齐票数样例']})
  const count=calls().length,rows=loadRun(id,run).designAudit!.rows
  const index=rows.findIndex(r=>r.label==='排列间距（列）')
  assert.equal(rows[index].gapProbe,'7px')
  assert.equal(rows[index].recommendation,undefined)
  await post('fit',{id,run,sizes:['320x740']})
  const {withBrowser}=await import('../src/browser.ts')
  await withBrowser(async b=>{
    const page=await b.newPage({viewport:{width:360,height:850}})
    const requests:any[]=[],errors:string[]=[]
    page.on('request',req=>{if(req.url().endsWith('/api/previewAll')) requests.push(req.postDataJSON())})
    page.on('pageerror',e=>errors.push(e.message))
    page.setDefaultTimeout(28000)
    try {
      await page.goto(s.url)
      await page.locator('#records [data-id="'+id+'"]').click()
      const panel=page.locator('#findings .design-audit').first()
      await panel.locator(':scope > summary').click()
      await panel.getByRole('checkbox',{name:/排列间距（列）.*实测 8px/}).check()
      await panel.getByRole('checkbox',{name:/修正内边距，实测 8px/}).check()
      const gap=panel.getByRole('combobox',{name:'排列间距（列）的目标值'})
      const pad=panel.getByRole('combobox',{name:'内边距的目标值',exact:true})
      await pad.selectOption('6px')
      const batch=panel.locator('.preview-all'),start=batch.getByRole('button',{name:'试算可用间距'})
      const save=panel.getByRole('button',{name:'修正并复查'})
      assert.ok(await save.isDisabled())
      assert.equal(await gap.inputValue(),'')
      assert.equal(requests.length,0)
      await start.press('Enter')
      await batch.getByText(/已检查 2 个画面，未发现预览风险/).waitFor()
      assert.equal(requests.length,1)
      assert.equal(requests[0].probe,true)
      assert.deepEqual(requests[0].sizes,['320x740'])
      assert.equal(await gap.inputValue(),'')
      assert.ok(await save.isDisabled())
      const sample=batch.locator('.gap-sample')
      assert.match(await sample.innerText({timeout:2000}),/列） 7px.*实测外框间距 8px/)
      assert.match(await sample.innerText(),/比设置值大 1px/)
      assert.match(await sample.innerText(),/中心相距 24px.*参考下限 24px/)
      const locate=sample.getByRole('button',{name:/查看.*主画面.*两个控件/})
      await locate.press('Enter')
      const back=panel.getByRole('button',{name:'返回间距实测值'})
      await back.waitFor()
      assert.match(await panel.locator('.gap-selection').innerText(),/外框间距保持 8px/)
      assert.equal(await panel.locator('.tap-marker').count(),4)
      assert.equal(await panel.locator('.preview-risk').count(),0)
      assert.match(await panel.locator('.preview-head').innerText(),/本次检查截图/)
      assert.equal(await gap.inputValue(),'')
      const markers=panel.getByRole('checkbox',{name:'标出实测的两个控件'})
      await markers.uncheck()
      assert.equal(await panel.locator('.tap-marker').count(),0)
      await back.press('Enter')
      assert.ok(await locate.evaluate(el=>el===document.activeElement))
      assert.ok(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1))
      await batch.getByRole('button',{name:'试用排列间距（列） 7px'}).press('Enter')
      await batch.getByText(/已检查 2 个画面，未发现预览风险/).waitFor()
      assert.equal(await gap.inputValue(),'7px')
      assert.ok(await save.isEnabled())
      assert.equal(requests[1].probe,undefined)
      assert.match(await sample.innerText(),/实测外框间距 8px/)
      const shot=join(runDir(id,run),'fit','320x740','after.png'),original=readFileSync(shot)
      try {
        writeFileSync(shot,'outdated')
        await locate.click()
        await panel.getByText(/无法预览.*截图已变化/).waitFor()
        assert.equal(await sample.count(),0)
        assert.equal(await panel.locator('.tap-marker').count(),0)
      } finally {writeFileSync(shot,original)}
      await panel.getByRole('button',{name:'撤销试用'}).press('Enter')
      assert.equal(await gap.inputValue(),'')
      assert.equal(await pad.inputValue(),'6px')
      assert.ok(await start.evaluate(el=>el===document.activeElement))
      assert.equal(await batch.locator('li').count(),0)
      assert.equal(await sample.count(),0)
      assert.ok(await save.isDisabled())
      assert.equal((await state(id)).selected.runs.length,1)
      assert.equal(calls().length,count)
      assert.deepEqual(errors,[])
    } finally {await page.close()}
  })
})

test('间距试算起点在原字号通过，原本就有的大字标题裁切仍挡住推荐', {timeout:60000},async()=>{
  const design=compactTicketSpec.replace('  medium: 8px\n  wide: 12px','  slim: 6px')
  const {id}=await post('create',{...brief,title:'大字订票',design})
  const {made:[run]}=await post('design',{id,agent:'claude',concepts:['票数大字裁切样例']})
  await post('reading',{id,run,size:'390x844'})
  const original=loadRun(id,run), rows=original.designAudit!.rows
  const index=rows.findIndex(r=>r.label==='排列间距（列）')
  const {reading}=(await state(id)).selected.runs[0]
  const sizes=['reading/390x844-light-p1/'+reading.checkedAt]
  const picks=[{index,value:rows[index].gapProbe}]
  const trial=await numberTrial({id,run,picks,sizes,probe:true})
  assert.deepEqual(trial[0].warnings,[])
  assert.equal(trial[1].mode,'large')
  assert.match(trial[1].warnings.join(''),/字号 200%.*裁切/)
  assert.equal(trial.at(-1).complete,true)
  assert.deepEqual(trial.at(-1).dimensions.choices,[])
  assert.equal((await state(id)).selected.runs.length,1)
})

test('留空试算被手选打断，迟到的起点和建议不能覆写选项或启用旧试用', {timeout:50000},async()=>{
  const design=compactTicketSpec.replace('  medium: 8px\n  wide: 12px','  slim: 6px')
  const {id}=await post('create',{...brief,title:'修改票数',design})
  await post('design',{id,agent:'claude',concepts:['两端对齐票数样例']})
  const {withBrowser}=await import('../src/browser.ts')
  await withBrowser(async b=>{
    const page=await b.newPage()
    const release=Promise.withResolvers<void>()
    page.setDefaultTimeout(16000)
    try {
      await page.route('**/api/previewAll',async route=>{
        await release.promise
        await route.fulfill({body:[{size:'',previous:3,review:1,warnings:[],readings:[]},
          {done:true,complete:true}].map(x=>JSON.stringify(x)+'\n').join('')})
      })
      await page.goto(s.url)
      await page.locator('#records [data-id="'+id+'"]').click()
      const panel=page.locator('#findings .design-audit').first()
      await panel.locator(':scope > summary').click()
      await panel.getByRole('checkbox',{name:/排列间距（列）.*实测 8px/}).check()
      const gap=panel.getByRole('combobox',{name:'排列间距（列）的目标值'})
      const sent=page.waitForRequest('**/api/previewAll')
      await panel.getByRole('button',{name:'试算可用间距'}).click()
      await sent
      await gap.selectOption('6px')
      release.resolve()
      await panel.getByAltText('修正预览截图').waitFor()
      assert.equal(await gap.inputValue(),'6px')
      assert.equal(await panel.getByRole('button',{name:/试用排列间距/}).count(),0)
      assert.ok(await panel.locator('.preview-all').isHidden())
      assert.equal((await state(id)).selected.runs.length,1)
    } finally {release.resolve();await page.close()}
  })
})

test('两排间距都留空时可暂缓儿童票，只填通过的成人票，撤销后两组仍留空',{timeout:70000},async()=>{
  const design=compactTicketSpec.replace('  medium: 8px\n  wide: 12px','  slim: 6px')
  const {id}=await post('create',{...brief,title:'两排票数',design})
  await post('design',{id,agent:'claude',concepts:['双排留空票数样例']})
  const {withBrowser}=await import('../src/browser.ts')
  await withBrowser(async b=>{
    const page=await b.newPage()
    page.setDefaultTimeout(25000)
    try {
      await page.goto(s.url)
      await page.locator('#records [data-id="'+id+'"]').click()
      const panel=page.locator('#findings .design-audit').first()
      await panel.locator(':scope > summary').click()
      const adult=panel.getByRole('checkbox',{name:/排列间距.*实测 8px/})
      const child=panel.getByRole('checkbox',{name:/排列间距.*实测 8\.5px/})
      await child.check()
      await adult.check()
      const menus=panel.getByRole('combobox',{name:'排列间距（列）的目标值'})
      assert.equal(await menus.count(),2)
      const batch=panel.locator('.preview-all')
      await batch.getByRole('button',{name:'试算可用间距'}).press('Enter')
      await batch.getByRole('button',{name:/暂缓排列间距.*原值 8\.5px.*试用其余 1 组/}).press('Enter')
      await batch.getByText(/已检查 1 个画面，未发现预览风险/).waitFor()
      assert.equal(await menus.inputValue(),'7px')
      assert.ok(await adult.isChecked())
      assert.ok(!await child.isChecked())
      await panel.getByRole('button',{name:'撤销试用'}).click()
      assert.ok(await child.isChecked())
      assert.deepEqual(await menus.evaluateAll(els=>els.map(el=>(el as HTMLSelectElement).value)),['',''])
      assert.ok(await panel.getByRole('button',{name:'修正并复查'}).isDisabled())
      assert.equal((await state(id)).selected.runs.length,1)
    } finally {await page.close()}
  })
})

test('购票页修正后重开，主画面读数和标记仍可核对，成稿截图被换掉后仅保留读数',{timeout:50000},async()=>{
  const {id}=await post('create',{...brief,title:'票数复核',design:compactTicketSpec})
  const {made:[run]}=await post('design',{id,agent:'claude',concepts:['紧凑票数样例']})
  const index=loadRun(id,run).designAudit!.rows.findIndex(r=>r.actual==='6.5px')
  const {run:fixed}=await post('repairDesign',{id,run,picks:[{index,value:'12px'}]})
  const file=join(runDir(id,fixed),'after.png'),original=readFileSync(file)
  const {withBrowser}=await import('../src/browser.ts')
  await withBrowser(async b=>{
    const page=await b.newPage({viewport:{width:320,height:850}})
    page.setDefaultTimeout(10000)
    const errors:string[]=[]
    page.on('pageerror',e=>errors.push(e.message))
    try {
      await page.goto(s.url)
      await page.locator('#records [data-id="'+id+'"]').click()
      const record=page.locator('#findings .design-audit .saved-gaps')
      assert.match(await record.innerText(),/6.5px → 12px/)
      const open=record.locator('summary')
      await open.press('Enter')
      const image=record.getByAltText('成稿控件间距局部截图')
      await image.waitFor()
      assert.equal(await image.getAttribute('src'),'data:image/png;base64,'+original.toString('base64'))
      assert.equal(await record.locator('.tap-marker:visible').count(),2)
      assert.ok(await record.evaluate(el=>el.scrollWidth<=el.clientWidth+1))
      await record.getByRole('checkbox',{name:'隐藏标记'}).check()
      assert.equal(await record.locator('.tap-marker:visible').count(),0)
      await open.press('Enter')
      await image.waitFor({state:'detached'})
      writeFileSync(file,readFileSync(join(runDir(id,run),'after.png')))
      await open.press('Enter')
      await record.getByText(/无法核对成稿截图/).waitFor()
      assert.match(await record.innerText(),/中心相距 28px（原为 22.5px/)
      assert.equal(await record.locator('img,.tap-marker').count(),0)
      assert.deepEqual(errors,[])
    } finally {writeFileSync(file,original);await page.close()}
  })
})

test('购票页主画面 8px 可用，另存后窄屏和大字仍要提醒两键相距 22px，12px 复查不再提醒',{timeout:60000},async()=>{
  const {id}=await post('create',{...brief,title:'成人票加减',design:compactTicketSpec})
  const {made:[run]}=await post('design',{id,agent:'claude',concepts:['紧凑票数样例']})
  const count=calls().length
  const index=loadRun(id,run).designAudit!.rows.findIndex(r=>r.actual==='6.5px')
  const {saveReport}=await import('../src/report.ts')
  for (const value of ['8px','12px']) {
    const {run:fixed}=await post('repairDesign',{id,run,picks:[{index,value}]})
    const saved=loadRun(id,fixed)
    assert.equal(saved.designRepair?.gapProof?.samples[0].distance,value==='8px'?24:28)
    await post('fit',{id,run:fixed,sizes:['320x740','390x844']})
    await post('reading',{id,run:fixed,size:'390x844'})
    const data=await state(id)
    const result=data.selected.runs.find((r:any)=>r.id===fixed)
    const crowded=(item:any)=>item.findings.filter((f:any)=>f.rule==='pointer-crowded')
    const tight=crowded(result.fits.find((x:any)=>x.key==='320x740'))
    const large=crowded(result.reading.tests.find((x:any)=>x.mode==='large'))
    assert.equal(crowded(result.fits.find((x:any)=>x.key==='390x844')).length,0)
    assert.equal(crowded(result.reading.tests.find((x:any)=>x.mode==='spacing')).length,0)
    assert.deepEqual([tight.length,large.length],value==='8px'?[1,1]:[0,0])
    const report=readFileSync(saveReport(loadCase(id),loadRun(id,fixed),true),'utf8')
    if (value==='12px') {
      assert.doesNotMatch(report,/pointer-crowded/)
      continue
    }
    for (const risk of [tight[0],large[0]]) {
      assert.match(risk.message,/中心相距 .*22px.*不足 24px/)
      assert.doesNotMatch(JSON.stringify(risk),/adult-minus|children/)
      assert.equal(risk.locations.length,2)
      assert.ok(risk.locations.every((p:any)=>p.box))
    }
    assert.doesNotMatch(tight[0].message,/原有|新增/)
    assert.ok(large[0].locations.every((p:any)=>p.normalBox))
    assert.match(large[0].message,/24px → 22px/)
    assert.equal(report.match(/pointer-crowded/g)?.length,2)
    assert.equal(report.match(/查看字号 200%时的位置/g)?.length,2)
    assert.match(report,/主画面间距实测 · 390×844/)
    // 模拟另一区域也有提醒。不能因此引导用户修改成人票的间距。
    const other=structuredClone(large[0])
    for (const p of other.locations) p.path=p.path.replace('section:nth-of-type(1)','section:nth-of-type(2)')
    assert.notDeepEqual(other.locations,large[0].locations)
    result.reading.tests.find((t:any)=>t.mode==='spacing').findings.push(other)
    const {withBrowser}=await import('../src/browser.ts')
    await withBrowser(async b=>{
      const page=await b.newPage({viewport:{width:320,height:800}})
      const errors:string[]=[]
      page.on('pageerror',e=>errors.push(e.message))
      page.setDefaultTimeout(6000)
      try {
        await page.route(s.url+'api/state?id='+id,route=>route.fulfill({json:data}))
        await page.goto(s.url)
        await page.locator('#records [data-id="'+id+'"]').click()
        const dialog=page.locator('#issueDialog'),frame=dialog.locator('#issueFrame')
        const checkMarks=async(distance:number,width:number)=>{
          await frame.locator('#issueMate').waitFor()
          const actual=await frame.evaluate(el=>{
            const rect=(sel:string)=>el.querySelector(sel)!.getBoundingClientRect()
            const a=rect('i'),b=rect('#issueMate')
            return Math.abs(a.left+a.width/2-b.left-b.width/2)/rect('img').width
          })
          assert.ok(Math.abs(actual*width-distance)<0.25,String(actual*width))
          assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1))
        }
        const retry=page.locator('#runReading').getByRole('button',{name:'试算上次调整的间距'})
        await page.locator('#runReading [data-mode="spacing"]').click()
        await page.locator('#runReading').getByRole('button',{name:/对照两个控件.*22px/}).waitFor()
        assert.equal(await retry.count(),0)
        await page.locator('#runReading [data-mode="large"]').click()
        await retry.waitFor()
        await page.locator('#runReading').getByRole('button',{name:/对照两个控件.*22px/}).press('Enter')
        await checkMarks(22,390)
        assert.deepEqual(await dialog.locator('#issuePair .extent').allTextContents(),['24px','22px'])
        await dialog.locator('#issueTargets summary').press('Enter')
        assert.match(await dialog.locator('#issueTargets code').innerText(),/button:nth-of-type\(1\).*button:nth-of-type\(2\)/)
        await dialog.getByRole('button',{name:'原字号'}).press('Space')
        await checkMarks(24,390)
        await dialog.getByRole('button',{name:'返回全图'}).click()
        await checkMarks(24,390)
        await dialog.getByRole('button',{name:'字号 200%'}).click()
        await checkMarks(22,390)
        await page.keyboard.press('Escape')
        await page.locator('#fits').getByRole('button',{name:/查看两个控件.*22px/}).click()
        await checkMarks(22,320)
        assert.ok(!await dialog.locator('#issuePair').isVisible())
        assert.ok(!await dialog.locator('#issueTargets code').isVisible())
        assert.deepEqual(errors,[])
      } finally {await page.close()}
    })
  }
  assert.equal(calls().length,count)
})

test('成稿的 8px 已符合规范，可从窄屏或阅读提醒直接重试 12px，撤销、手选和另存都保留原稿',{timeout:80000},async()=>{
  const {id}=await post('create',{...brief,title:'重选成人票间距',design:compactTicketSpec})
  const {made:[run]}=await post('design',{id,agent:'claude',concepts:['紧凑票数样例']})
  const count=calls().length
  const index=loadRun(id,run).designAudit!.rows.findIndex(r=>r.actual==='6.5px')
  const {run:fixed}=await post('repairDesign',{id,run,picks:[{index,value:'8px'}]})
  const parent=loadRun(id,fixed), file=join(runDir(id,fixed),'candidate.html'), original=readFileSync(file)
  const again=parent.designAudit!.rows.findIndex(r=>r.retryGap)
  assert.ok(again>=0)
  await post('fit',{id,run:fixed,sizes:['320x740']})
  await post('reading',{id,run:fixed,size:'390x844'})
  const {withBrowser}=await import('../src/browser.ts')
  await withBrowser(async b=>{
    const page=await b.newPage({viewport:{width:320,height:840}})
    const batches:any[]=[],errors:string[]=[]
    page.setDefaultTimeout(16000)
    page.on('request',r=>{if(r.url().endsWith('/api/previewAll'))batches.push(r.postDataJSON())})
    page.on('pageerror',e=>errors.push(e.message))
    try {
      await page.goto(s.url)
      await page.locator('#records [data-id="'+id+'"]').click()
      const panel=page.locator('#findings .design-audit'), batch=panel.locator('.preview-all')
      const menu=panel.getByRole('combobox',{name:'排列间距（列）的目标值'})
      const action=panel.getByRole('button',{name:'修正并复查'})
      const jump=page.locator('#fits').getByRole('button',{name:'试算上次调整的间距'})
      await jump.press('Enter')
      const use=batch.getByRole('button',{name:'试用排列间距（列） 12px'})
      await use.waitFor()
      assert.equal(await menu.inputValue(),'')
      assert.ok(await action.isDisabled())
      assert.equal(batches[0].probe,true)
      assert.deepEqual(batches[0].picks,[{index:again,value:'12px'}])
      assert.equal(batches[0].sizes.length,2)
      assert.match(await batch.innerText(),/已检查 3 组/)
      assert.match(await batch.innerText(),/中心相距 26px/)
      assert.equal((await state(id)).selected.runs.length,2)
      assert.ok(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1))
      await use.press('Enter')
      await batch.getByText(/已检查 3 组，未发现预览风险/).waitFor()
      await panel.getByRole('button',{name:'撤销试用'}).press('Enter')
      assert.equal(await menu.inputValue(),'')
      await menu.selectOption('7px')
      await page.locator('#runReading [data-mode="large"]').click()
      const retry=page.locator('#runReading').getByRole('button',{name:'试算上次调整的间距'})
      await retry.press('Enter')
      assert.equal(await menu.inputValue(),'7px')
      assert.equal(batches.length,2)
      await panel.getByRole('checkbox',{name:/再调排列间距/}).uncheck()
      await retry.press('Enter')
      await use.waitFor()
      assert.equal(await menu.inputValue(),'')
      await use.press('Enter')
      await batch.getByText(/已检查 3 组，未发现预览风险/).waitFor()
      assert.equal(await menu.inputValue(),'12px')
      await action.click()
      await panel.locator('.saved-gaps').getByText(/排列间距（列） 8px → 12px/).waitFor()
      const list=(await state(id)).selected.runs
      assert.equal(list.length,3)
      const next=loadRun(id,list.find((r:any)=>r.parent===fixed).id)
      assert.equal(next.parent,fixed)
      assert.equal(next.designAudit?.review,parent.designAudit?.review)
      assert.equal(next.designRepair?.gapProof?.samples[0].distance,28)
      assert.deepEqual(readFileSync(file),original)
      assert.deepEqual(errors,[])
    } finally {await page.close()}
  })
  assert.equal(calls().length,count)
})

test('成稿已经裁切时再加宽不能推荐，缩小后仍有误触也不可试用',async()=>{
  const design='---\nname: Dates\nspacing:\n  regular: 7px\n  wide: 12px\n  wider: 14px\n---\n# Dates'
  const {id}=await post('create',{...brief,size:'320x740',title:'重新排列日期',design})
  const {made:[run]}=await post('design',{id,agent:'claude',concepts:['固定宽度日期栏']})
  const row=loadRun(id,run).designAudit!.rows.findIndex(r=>r.actual==='8px' && r.status==='review')
  const {run:fixed}=await post('repairDesign',{id,run,picks:[{index:row,value:'12px'}]})
  const index=loadRun(id,fixed).designAudit!.rows.findIndex(r=>r.retryGap)
  assert.ok(index>=0)
  const input={id,run:fixed,picks:[{index,value:'14px'}]}
  const preview=await post('previewDesign',input)
  assert.match(preview.warnings.join(''),/控件被容器裁切.*可见 10px/)
  assert.doesNotMatch(preview.warnings.join(''),/原本可见/)
  await post('reading',{id,run:fixed,size:'320x740'})
  const {reading}=(await state(id)).selected.runs.find((r:any)=>r.id===fixed)
  const size='reading/320x740-light-p1/'+reading.checkedAt
  const batch=await numberTrial({...input,sizes:[size],capture:true,probe:true})
  assert.ok(batch.find(r=>r.size===size).warnings.some((m:string)=>/字号 200%.*控件被容器裁切/.test(m)))
  assert.deepEqual(batch.at(-1).dimensions.choices,[])
  assert.match(batch.at(-1).rejected[0].reason,/误触/)
  assert.ok(!batch.at(-1).gapSamples)
})

test('初稿的 8px 合规但拥挤，从主画面或后查的手机和大字直接试算 12px，不动旧稿',{timeout:115000},async()=>{
  const {withBrowser}=await import('../src/browser.ts')
  const {saveReport}=await import('../src/report.ts')
  const design=compactTicketSpec.replace('  wide:', '  near: 9px\n  wide:')
  for (const main of [true,false]) {
    const {id}=await post('create',{...brief,size:main?'320x740':'390x844',title:'初稿票数间距',design})
    const {made:[run]}=await post('design',{id,agent:'claude',concepts:['临界票数样例']})
    const count=calls().length
    const original=loadRun(id,run),file=join(runDir(id,run),'candidate.html'),html=readFileSync(file)
    const index=original.designAudit!.rows.findIndex(r=>r.gapAxis==='column-gap')
    assert.ok(index>=0,JSON.stringify(original.designAudit))
    const input={id,run,picks:[{index,value:'12px'}]}
    const row=async()=> (await state(id)).selected.runs.find((r:any)=>r.id===run).designAudit.rows[index]
    assert.equal(!!(await row()).gapRisk,main)
    assert.equal(original.findings.some(f=>f.rule==='pointer-crowded'),main)
    if (main) {
      const report=readFileSync(saveReport(loadCase(id),original,true),'utf8')
      assert.match(report,/符合规范，留意误触/)
      assert.match(report,/间距至少需 10px/)
    } else {
      assert.equal((await send('previewDesign',input)).status,400)
      await post('fit',{id,run,sizes:['320x740']})
      assert.equal((await row()).gapProbe,'12px')
      assert.equal((await row()).gapRisk,10)
      assert.equal(loadRun(id,run).designAudit!.rows[index].gapRisk,undefined)
      await post('reading',{id,run,size:'390x844'})
    }
    await withBrowser(async b=>{
      const page=await b.newPage({viewport:{width:320,height:840}})
      const errors:string[]=[]
      page.on('pageerror',e=>errors.push(e.message))
      page.setDefaultTimeout(22000)
      try {
        await page.goto(s.url)
        await page.locator('#records [data-id="'+id+'"]').click()
        const panel=page.locator('#findings .design-audit'),batch=panel.locator('.preview-all')
        const button={name:'试算更宽的间距'}
        if (!main) {
          await page.locator('#runReading [data-mode="large"]').click()
          await page.locator('#runReading').getByRole('button',button).waitFor()
        }
        await page.locator(main?'#findings':'#fits').getByRole('button',button).press('Enter')
        const use=batch.getByRole('button',{name:'试用排列间距（列） 12px'})
        await use.waitFor()
        assert.match(await batch.innerText(),main?/已检查 1 个画面/:/已检查 3 组/)
        assert.match(await batch.innerText(),/中心相距 26px/)
        const more=batch.locator('.gap-sample details')
        if (main) assert.equal(await more.count(),0)
        else {
          await more.locator('summary').press('Enter')
          const views=more.locator('.gap-view')
          assert.equal(await views.count(),2)
          const wide=views.filter({hasText:/中心相距 28px（原为 24px/})
          assert.equal(await wide.getByRole('button').count(),3)
          const large=views.filter({hasText:/中心相距 26px（原为 22px/})
          assert.equal(await large.getByRole('button',{name:/字号 200%/}).count(),1)
          await large.getByRole('button').press('Enter')
          const back=panel.getByRole('button',{name:'返回间距实测值'})
          await back.waitFor()
          assert.equal(await panel.getByRole('combobox',{name:'修正预览阅读模式'}).inputValue(),'large')
          assert.ok(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1))
          await more.locator('summary').press('Space')
          await back.press('Enter')
          assert.ok(await large.getByRole('button').evaluate(el=>el===document.activeElement))
        }
        assert.equal(await panel.getByRole('combobox',{name:'排列间距（列）的目标值'}).inputValue(),'')
        assert.ok(await panel.getByRole('button',{name:'修正并复查'}).isDisabled())
        assert.equal((await state(id)).selected.runs.length,1)
        assert.ok(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1))
        await use.press('Enter')
        await panel.getByRole('button',{name:'修正并复查'}).click()
        await panel.locator('.saved-gaps').getByText(/列） 8px → 12px/).waitFor()
        const next=loadRun(id,(await state(id)).selected.runs.find((r:any)=>r.parent===run).id)
        assert.equal(next.designAudit?.review,original.designAudit?.review)
        assert.ok(!next.findings.some(f=>f.rule==='pointer-crowded'))
        assert.equal(next.designRepair?.gapProof?.samples[0].distance,main?26:28)
        assert.deepEqual(readFileSync(file),html)
        assert.deepEqual(errors,[])
      } finally {await page.close()}
    })
    assert.equal(calls().length,count)
  }
})

test('仅大字出现误触时也能查合规间距，唯一的加宽档仍拥挤就不提供试用',{timeout:60000},async()=>{
  const design=compactTicketSpec.replace('12px','9px')
  const {id}=await post('create',{...brief,title:'大字购票按钮',design})
  const {made:[run]}=await post('design',{id,agent:'claude',concepts:['临界票数样例']})
  const count=calls().length
  await post('reading',{id,run,size:'390x844'})
  const result=(await state(id)).selected.runs.find((r:any)=>r.id===run)
  assert.equal(result.fits.length,0)
  const row=result.designAudit.rows.find((r:any)=>r.gapRisk)
  assert.equal(row.gapRisk,10)
  assert.deepEqual(row.choices,['9px'])
  assert.equal(row.recommendation,undefined)
  const {withBrowser}=await import('../src/browser.ts')
  await withBrowser(async b=>{
    const page=await b.newPage({viewport:{width:360,height:810}})
    page.setDefaultTimeout(20000)
    try {
      await page.goto(s.url)
      await page.locator('#records [data-id="'+id+'"]').click()
      await page.locator('#runReading [data-mode="large"]').click()
      await page.locator('#runReading').getByRole('button',{name:'试算更宽的间距'}).press('Enter')
      const panel=page.locator('#findings .design-audit'),batch=panel.locator('.preview-all')
      await batch.getByText(/已检查 2 组，1 组需留意/).waitFor()
      assert.match(await batch.innerText(),/23px/)
      assert.match(await batch.innerText(),/仍有风险|没有找到/)
      assert.equal(await batch.getByRole('button',{name:/试用/}).count(),0)
      assert.equal(await panel.getByRole('combobox',{name:'排列间距（列）的目标值'}).inputValue(),'')
      assert.ok(await panel.getByRole('button',{name:'修正并复查'}).isDisabled())
      assert.equal((await state(id)).selected.runs.length,1)
    } finally {await page.close()}
  })
  assert.equal(calls().length,count)
})

test('规范没有更宽档位，初稿主画面正常也要保留窄屏误触证据，不开放修正',async()=>{
  const design=compactTicketSpec.replace('  wide: 12px\n','')
  const {id}=await post('create',{...brief,title:'固定间距票数',design})
  const {made:[run]}=await post('design',{id,agent:'claude',concepts:['临界票数样例']})
  await post('fit',{id,run,sizes:['320x740']})
  const result=(await state(id)).selected.runs.find((r:any)=>r.id===run)
  assert.ok(result.fits[0].findings.some((f:any)=>f.rule==='pointer-crowded' && /22px/.test(f.message)))
  const index=result.designAudit.rows.findIndex((r:any)=>r.gapRisk)
  assert.ok(index>=0)
  const row=result.designAudit.rows[index]
  assert.match(row.gapNote,/没有可加宽/)
  assert.equal(row.gapProbe,undefined)
  assert.equal((await send('previewDesign',{id,run,picks:[{index,value:'7px'}]})).status,400)
})

test('车次页横排变竖排，窄屏改行距，大字改列距，可一起试用、撤销并另存复查',{timeout:100000},async()=>{
  const design='---\nname: Train\nspacing:\n  small: 8px\n  medium: 10px\n  wide: 12px\n  large: 16px\n---\n# Train'
  const {id}=await post('create',{...brief,title:'选车次',design})
  const {made:[run]}=await post('design',{id,agent:'claude',concepts:['出发日期样例']})
  const count=calls().length
  const original=loadRun(id,run)
  assert.equal(original.designAudit!.review,0)
  assert.ok(!original.findings.some(f=>f.rule==='pointer-crowded'))
  const inspect=async(run:string)=>(await state(id)).selected.runs.find((r:any)=>r.id===run)
  await post('fit',{id,run,sizes:['320x740']})
  const single=await inspect(run)
  const row=single.designAudit.rows.findIndex((r:any)=>r.gapRisk)
  assert.ok(row>=0,JSON.stringify(single.fits[0].findings))
  assert.equal(single.designAudit.rows[row].label,'排列间距（行）')
  assert.equal(single.designAudit.rows[row].gapProbe,'12px')
  const col=single.designAudit.rows.findIndex((r:any)=>r.gapAxis==='column-gap')
  assert.equal((await send('previewDesign',{id,run,picks:[{index:col,value:'10px'}]})).status,400)
  const {withBrowser}=await import('../src/browser.ts')
  await withBrowser(async b=>{
    const page=await b.newPage({viewport:{width:320,height:844}})
    page.setDefaultTimeout(20000)
    const batches:any[]=[],errors:string[]=[]
    page.on('request',r=>{if(r.url().endsWith('/api/previewAll')) batches.push(r.postDataJSON())})
    page.on('pageerror',e=>errors.push(e.message))
    try {
      const open=async()=>{
        await page.goto(s.url)
        await page.locator('#records [data-id="'+id+'"]').click()
      }
      await open()
      const panel=page.locator('#findings .design-audit'),batch=panel.locator('.preview-all')
      const fit=page.locator('#fits')
      await fit.getByRole('button',{name:'试算更宽的间距'}).press('Enter')
      await batch.getByRole('button',{name:'试用排列间距（行） 12px'}).waitFor()
      assert.deepEqual(batches[0].picks,[{index:row,value:'12px'}])
      assert.equal(await panel.getByRole('checkbox',{name:/试算排列间距（列）/}).count(),0)
      await post('reading',{id,run,size:'390x844'})
      const both=await inspect(run)
      assert.equal(both.designAudit.match,original.designAudit!.match)
      assert.equal(both.designAudit.rows[col].gapProbe,'10px')
      assert.equal(both.designAudit.rows[row].gapProbe,'12px')
      await open()
      const jump={name:'一起试算行距和列距'}
      await fit.getByRole('button',jump).waitFor()
      await page.locator('#runReading [data-mode="large"]').click()
      await page.locator('#runReading').getByRole('button',jump).press('Enter')
      const use=batch.getByRole('button',{name:'试用排列间距（行） 12px、排列间距（列） 10px'})
      await use.waitFor()
      assert.deepEqual(batches[1].picks,[{index:row,value:'12px'},{index:col,value:'10px'}])
      assert.ok(batches[1].probe)
      const area=panel.locator('[data-status=review]')
      assert.match(await area.innerText(),/320×740.*至少需 12px/)
      assert.match(await area.innerText(),/390×844.*字号 200%.*至少需 10px/)
      assert.equal(await batch.getByText(/中心相距 24px/).count(),2)
      const samples=batch.locator('.gap-sample')
      assert.match(await samples.nth(0).innerText(),/行）.*12px[\s\S]*中心相距 24px（原为 20px/)
      assert.match(await samples.nth(1).innerText(),/列）.*10px[\s\S]*中心相距 24px（原为 22px/)
      assert.ok(await panel.evaluate(e=>e.scrollWidth<=e.clientWidth+1))
      const menus=()=>Promise.all(['行','列'].map(axis=>panel.getByRole('combobox',{name:'排列间距（'+axis+'）的目标值'}).inputValue()))
      const save=panel.getByRole('button',{name:'修正并复查'})
      assert.deepEqual(await menus(),['',''])
      assert.ok(await save.isDisabled())
      await use.press('Enter')
      await batch.getByText(/已检查 3 组，未发现预览风险/).waitFor()
      assert.deepEqual(await menus(),['12px','10px'])
      await panel.getByRole('button',{name:'撤销试用'}).press('Enter')
      assert.deepEqual(await menus(),['',''])
      assert.ok(await save.isDisabled())
      await batch.getByRole('button',{name:/试算可用间距/}).press('Enter')
      await use.press('Enter')
      await batch.getByText(/已检查 3 组，未发现预览风险/).waitFor()
      await save.click()
      await panel.locator('.fix-result').filter({hasText:/另存 2 处修正/}).waitFor()
      const next=(await state(id)).selected.runs.find((r:any)=>r.parent===run)
      assert.equal(next.designAudit.review,0)
      await post('fit',{id,run:next.id,sizes:['320x740']})
      await post('reading',{id,run:next.id,size:'390x844'})
      const checked=await inspect(next.id)
      for (const x of [checked,...checked.fits,...checked.reading.tests]) assert.ok(!x.findings.some((f:any)=>f.rule==='pointer-crowded'))
      assert.deepEqual(errors,[])
    } finally {await page.close()}
  })
  assert.equal(calls().length,count)
})

test('车次页先修窄屏行距，另存后可继续发现同一容器的横排误触，两次修正保持独立',async()=>{
  const design='---\nname: Train\nspacing:\n  small: 8px\n  medium: 10px\n  wide: 12px\n  large: 16px\n---\n# Train'
  const {id}=await post('create',{...brief,title:'分次调整日期',design})
  const {made:[run]}=await post('design',{id,agent:'claude',concepts:['出发日期样例']})
  const measure=async(run:string,sizes:string[])=>{
    await post('fit',{id,run,sizes})
    return (await state(id)).selected.runs.find((r:any)=>r.id===run)
  }
  const first=await measure(run,['320x740'])
  const index=first.designAudit.rows.findIndex((r:any)=>r.gapAxis==='row-gap')
  const {run:saved}=await post('repairDesign',{id,run,picks:[{index,value:'12px'}]})
  const next=await measure(saved,['320x740','350x740'])
  const risks=(r:any)=>r.fits.flatMap((f:any)=>f.findings.filter((item:any)=>item.rule==='pointer-crowded').map((x:any)=>[f.key,x.gapRisk.axis]))
  assert.deepEqual(risks(next),[['350x740','column-gap']])
  const column=next.designAudit.rows.findIndex((r:any)=>r.gapAxis==='column-gap' && r.gapRisk)
  assert.equal(next.designAudit.rows[column]?.gapProbe,'10px')
  const {run:done}=await post('repairDesign',{id,run:saved,picks:[{index:column,value:'10px'}]})
  const last=await measure(done,['320x740','350x740'])
  assert.deepEqual(risks(last),[])
  assert.deepEqual(last.designAudit.rows.filter((r:any)=>r.gapAxis).map((r:any)=>[r.gapAxis,r.actual]).sort(),
    [['column-gap','10px'],['row-gap','12px']])
})

test('间距上限为 8px 时从手机试算两个按钮的左右内边距，核对大字、撤销、另存与离线报告',{timeout:100000},async()=>{
  const design=compactTicketSpec.replace('  wide: 12px','  thin: 1px\n  base: 2px')
  const {id}=await post('create',{...brief,title:'窄屏购票',design})
  const {made:[run]}=await post('design',{id,agent:'claude',concepts:['临界票数样例']})
  const count=calls().length,raw=loadRun(id,run),file=join(runDir(id,run),'candidate.html'),html=readFileSync(file)
  const index=raw.designAudit!.rows.findIndex(r=>r.label==='按钮内边距（左右）')
  assert.ok(index>=0)
  const picks=[{index,value:'1px'}]
  assert.equal((await send('previewDesign',{id,run,picks})).status,400)
  await post('fit',{id,run,sizes:['320x740']})
  await post('reading',{id,run,size:'390x844'})
  const entry=(await state(id)).selected.runs.find((r:any)=>r.id===run)
  assert.equal(entry.designAudit.rows[index].gapProbe,'1px')
  assert.equal(entry.designAudit.match,raw.designAudit!.match)
  assert.equal(entry.designAudit.review,raw.designAudit!.review)
  const {withBrowser}=await import('../src/browser.ts')
  await withBrowser(async browser=>{
    const page=await browser.newPage({viewport:{width:320,height:850}})
    const errors:string[]=[],requests:any[]=[]
    page.on('pageerror',e=>errors.push(e.message))
    page.on('request',r=>{if(r.url().endsWith('/api/previewAll')) requests.push(r.postDataJSON())})
    page.setDefaultTimeout(18000)
    try {
      await page.goto(s.url)
      await page.locator('#records [data-id="'+id+'"]').click()
      const panel=page.locator('#findings .design-audit'),batch=panel.locator('.preview-all')
      await page.locator('#fits').getByRole('button',{name:'试算按钮内边距'}).press('Enter')
      const use=batch.getByRole('button',{name:'试用按钮内边距（左右） 1px'})
      await use.waitFor()
      assert.deepEqual(requests[0].picks,picks)
      assert.equal(requests[0].probe,true)
      assert.match(await batch.innerText(),/已检查 3 组，未发现预览风险/)
      assert.match(await batch.innerText(),/中心相距 24px（原为 22px/)
      assert.doesNotMatch(await batch.innerText(),/外框间距比设置值/)
      const menu=panel.getByRole('combobox',{name:'按钮内边距（左右）的目标值'})
      const save=panel.getByRole('button',{name:'修正并复查'})
      assert.equal(await menu.inputValue(),'')
      assert.ok(await save.isDisabled())
      assert.ok(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1))
      await batch.locator('.gap-sample summary').press('Space')
      await batch.getByRole('button',{name:/字号 200%.*两个控件/}).press('Enter')
      await panel.getByRole('button',{name:'返回间距实测值'}).waitFor()
      assert.match(await panel.locator('.gap-selection').innerText(),/外框间距保持 8px/)
      assert.equal(await panel.locator('.tap-marker.measured').count(),4)
      await use.press('Enter')
      await batch.getByText(/已检查 3 组，未发现预览风险/).waitFor()
      assert.equal(await menu.inputValue(),'1px')
      await panel.getByRole('button',{name:'撤销试用'}).press('Enter')
      assert.equal(await menu.inputValue(),'')
      assert.ok(await save.isDisabled())
      assert.equal((await state(id)).selected.runs.length,1)
      await batch.getByRole('button',{name:/试算可用内边距/}).press('Enter')
      await use.press('Enter')
      await batch.getByText(/已检查 3 组，未发现预览风险/).waitFor()
      await save.press('Enter')
      const record=panel.locator('.saved-gaps')
      await record.getByText(/按钮内边距（左右） 0px → 1px/).waitFor()
      assert.match(await record.innerText(),/中心相距 26px（原为 24px/)
      assert.deepEqual(errors,[])
    } finally {await page.close()}
  })
  const saved=loadRun(id,(await state(id)).selected.runs.find((r:any)=>r.parent===run).id)
  assert.deepEqual(readFileSync(file),html)
  assert.equal(saved.designRepair?.count,2)
  const proof=saved.designRepair!.gapProof!
  assert.equal(proof.samples[0].padding,true)
  assert.equal(proof.samples[0].px,8)
  const {saveReport}=await import('../src/report.ts')
  const report=readFileSync(saveReport(loadCase(id),saved,false),'utf8')
  assert.match(report,/按钮内边距（左右） 0px → 1px/)
  assert.doesNotMatch(report,/外框间距比设置值/)
  await post('fit',{id,run:saved.id,sizes:['320x740']})
  await post('reading',{id,run:saved.id,size:'390x844'})
  const checked=(await state(id)).selected.runs.find((r:any)=>r.id===saved.id)
  for (const x of [checked,...checked.fits,...checked.reading.tests]) assert.ok(!x.findings.some((f:any)=>f.rule==='pointer-crowded'))
  assert.equal(calls().length,count)
})

for (const left of [false,true]) test(left?
  '靠左预约试算复用中间按钮，先看实际位置，能撤销，另存三处后复查两种窄屏':
  '七日预约合并两种窄屏的拥挤日期，拒绝旧选择，另存只改五个按钮',{timeout:100000},async()=>{
  const design='---\nname: Week\nspacing:\n  thin: 1px\n  small: 2px\n  regular: 4px\n  max: 8px\n---\n# Week'
  const {id}=await post('create',{...brief,title:'预约到馆',design})
  const {made:[run]}=await post('design',{id,agent:'claude',concepts:[left?'靠左预约样例':'七日预约样例']})
  const count=calls().length,sizes=['320x740','360x740']
  const inspect=async(run:string)=>(await state(id)).selected.runs.find((r:any)=>r.id===run)
  await post('fit',{id,run,sizes:sizes.slice(0,1)})
  const first=(await inspect(run)).designAudit.rows
  const index=first.findIndex((r:any)=>r.buttonFor!==undefined && r.gapProbe)
  assert.ok(index>=0)
  assert.deepEqual(first[index].buttonSlots,[0,1,2])
  assert.equal(first[index].gapProbe,'1px')
  const old=[{index,value:'1px',buttonScope:'0,1,2'}]
  await post('fit',{id,run,sizes})
  const row=(await inspect(run)).designAudit.rows[index]
  assert.deepEqual(row.buttonSlots,[0,1,2,4,5])
  assert.equal(row.gapProbe,'2px')
  const pick={index,value:'2px',buttonScope:'0,1,2,4,5'}
  for (const action of ['previewDesign','repairDesign']) {
    assert.equal((await send(action,{id,run,picks:old})).status,400)
    assert.equal((await send(action,{id,run,picks:[{...pick,buttonSubset:'0,4,5'}]})).status,400)
  }
  assert.equal((await state(id)).selected.runs.length,1)
  const {withBrowser}=await import('../src/browser.ts')
  await withBrowser(async browser=>{
    const page=await browser.newPage({viewport:{width:320,height:850}})
    const errors:string[]=[],requests:any[]=[]
    page.on('pageerror',e=>errors.push(e.message))
    page.on('request',r=>{if(r.url().endsWith('/api/previewAll')) requests.push(r.postDataJSON())})
    page.setDefaultTimeout(18000)
    try {
      await page.goto(s.url)
      await page.locator('#records [data-id="'+id+'"]').click()
      const panel=page.locator('#findings .design-audit'),batch=panel.locator('.preview-all')
      await page.locator('#fits').getByRole('button',{name:'试算按钮内边距'}).first().press('Enter')
      const use=batch.getByRole('button',{name:'试用按钮内边距（左右） 2px'+(left?'（仅 3 个按钮）':''),exact:true})
      await use.waitFor()
      assert.deepEqual(requests[0].picks,[pick])
      const menu=panel.getByRole('combobox',{name:'按钮内边距（左右）的目标值'})
      assert.equal(await menu.inputValue(),'')
      if (left) {
        assert.match(await batch.innerText(),/最大位移 20px/)
        await batch.getByRole('button',{name:'对照按钮调整'}).press('Enter')
        const proof=page.locator('#proof')
        await proof.waitFor()
        assert.equal(await proof.locator('.button-marks').first().locator('span').count(),5)
        assert.equal(await proof.locator('.button-marks').last().locator('span').count(),3)
        assert.match(await proof.innerText(),/调整 3 个，其余 2 个保留原值/)
        assert.doesNotMatch(await proof.innerText(),/从左起|从上起/)
        await page.keyboard.press('Escape')
        await batch.getByRole('button',{name:/查看位置.*只改 3 个按钮/}).press('Enter')
        await page.locator('#issueFrame').waitFor()
        await page.keyboard.press('Escape')
        await use.press('Enter')
        await batch.getByText(/已检查 3 个画面，未发现预览风险/).waitFor()
        assert.deepEqual(requests[1].picks,[{...pick,buttonSubset:'1,4,5'}])
        assert.match(await panel.innerText(),/已选 3 处/)
        assert.ok(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1))
        await panel.getByRole('button',{name:'撤销试用'}).press('Enter')
        assert.equal(await menu.inputValue(),'')
        assert.ok(await panel.getByRole('button',{name:'修正并复查'}).isDisabled())
        await batch.getByRole('button',{name:/试算可用内边距/}).press('Enter')
      } else assert.match(await batch.innerText(),/中心相距 24px（原为 20px/)
      await use.press('Enter')
      await batch.getByText(/已检查 3 个画面，未发现预览风险/).waitFor()
      assert.match(await batch.innerText(),/中心相距 24px（原为 20px/)
      await panel.getByRole('button',{name:'修正并复查'}).press('Enter')
      await panel.locator('.saved-gaps').waitFor()
      const next=(await state(id)).selected.runs.find((r:any)=>r.parent===run)
      assert.equal(loadRun(id,next.id).designRepair?.count,left?3:5)
      await page.setContent(readFileSync(join(runDir(id,next.id),'candidate.html'),'utf8'))
      const values=await page.locator('nav button').evaluateAll(nodes=>nodes.map(x=>getComputedStyle(x).paddingLeft))
      assert.deepEqual(values,left?['0px','2px','0px','0px','2px','2px','0px']:['2px','2px','2px','0px','2px','2px','0px'])
      assert.deepEqual(errors,[])
      await post('fit',{id,run:next.id,sizes})
      const checked=await inspect(next.id)
      assert.equal(checked.fits.length,2)
      for (const x of [checked,...checked.fits]) assert.ok(!x.findings.some((f:any)=>f.rule==='pointer-crowded'))
    } finally {await page.close()}
  })
  assert.equal(calls().length,count)
})

test('整周场次试用前对照七个按钮与三个按钮，切换尺寸后仍可核对，保存时仅改隔日按钮',{timeout:100000},async()=>{
  const design='---\nname: Week\nspacing:\n  thin: 1px\n  small: 2px\n  max: 8px\n---\n# Week'
  const {id}=await post('create',{...brief,title:'本周场次',design})
  const {made:[run]}=await post('design',{id,agent:'claude',concepts:['整周场次样例']})
  const count=calls().length,sizes=['320x740']
  await post('fit',{id,run,sizes})
  const {withBrowser}=await import('../src/browser.ts')
  await withBrowser(async browser=>{
    const page=await browser.newPage({viewport:{width:360,height:820}})
    const errors:string[]=[],batches:any[]=[],views:any[]=[]
    page.on('pageerror',e=>errors.push(e.message))
    page.on('request',r=>{
      if (r.url().endsWith('/api/previewAll')) batches.push(r.postDataJSON())
      if (r.url().endsWith('/api/previewDesign') && r.postDataJSON().trial) views.push(r.postDataJSON())
    })
    page.setDefaultTimeout(24000)
    try {
      await page.goto(s.url)
      await page.locator('#records [data-id="'+id+'"]').click()
      const panel=page.locator('#findings .design-audit'),batch=panel.locator('.preview-all')
      await page.locator('#fits').getByRole('button',{name:'试算按钮内边距'}).first().press('Enter')
      const use=batch.getByRole('button',{name:'试用按钮内边距（左右） 2px（仅 3 个按钮）',exact:true})
      await use.waitFor()
      assert.match(await batch.innerText(),/最大位移 14px/)
      assert.match(await batch.innerText(),/只改 3 个按钮，另外 4 个保留原值/)
      const menu=panel.getByRole('combobox',{name:'按钮内边距（左右）的目标值'})
      const save=panel.getByRole('button',{name:'修正并复查'})
      const compare=batch.getByRole('button',{name:'对照按钮调整'})
      const screen=batch.getByRole('combobox',{name:'建议对照画面'})
      const proof=page.locator('#proof')
      for (const index of [0,1]) {
        await screen.selectOption({index})
        await compare.press('Enter')
        await proof.waitFor()
        assert.match(await proof.locator('#proofTitle').innerText(),index?/320×740/:/主画面/)
        const [before,after]=await proof.locator('.proof-panes figcaption').allInnerTexts()
        assert.match(before,/试算起点[\s\S]*1px（7 个按钮）/)
        assert.match(after,/建议方案[\s\S]*2px（仅 3 个按钮）/)
        assert.match(before,/本组 7 个按钮全部调整/)
        assert.match(after,/从左起调整第 2、4、6 个，其余 4 个保留原值/)
        assert.match(before,/较原稿右移 14px/)
        assert.match(after,/较原稿右移 12px/)
        const toggle=proof.getByRole('checkbox',{name:'标出调整内边距的按钮'})
        assert.ok(await toggle.isChecked())
        const bars=proof.locator('.button-marks span:visible')
        // 相对整张截图核对标记，局部放大和整屏都应落在同一批按钮的下沿。
        const checkMarks=async()=>{
          const positions=await proof.locator('.proof-panes figure').evaluateAll((panes,[width,height])=>panes.map(pane=>{
            const r=pane.querySelector('img')!.getBoundingClientRect()
            return [...pane.querySelectorAll('.button-marks span')].map(bar=>{
              const b=bar.getBoundingClientRect()
              return [Math.round((b.left-r.left)*width/r.width),Math.round(b.width*width/r.width),
                Math.round((b.top-r.top)*height/r.height)]
            })
          }),(index?sizes[0]:brief.size).split('x').map(Number))
          assert.deepEqual(positions,[Array.from({length:7},(_,i)=>[8+i*24,16,61]),[30,78,126].map(x=>[x,18,61])])
        }
        await proof.locator('.proof-panes img').evaluateAll(imgs=>Promise.all(imgs.map(i=>(i as HTMLImageElement).decode())))
        await checkMarks()
        assert.ok(await proof.evaluate(el=>el.scrollWidth<=el.clientWidth+1))
        const spot=proof.getByRole('combobox',{name:'查看变化位置'})
        assert.match(await spot.locator('option:checked').innerText(),/整组按钮/)
        assert.match(await proof.innerText(),/两图显示同一组按钮/)
        await spot.selectOption({index:1})
        assert.doesNotMatch(await proof.locator('#proofScope').innerText(),/整组按钮|同一组按钮/)
        await checkMarks()
        await proof.getByRole('button',{name:'查看整屏'}).press('Enter')
        await checkMarks()
        await spot.selectOption({index:0})
        await proof.getByRole('button',{name:'滑动对照'}).press('Enter')
        assert.ok(await toggle.isHidden())
        await proof.getByRole('slider').press('ArrowRight')
        await proof.getByRole('button',{name:'双图对照'}).press('Enter')
        assert.equal(await bars.count(),10)
        await toggle.press('Space')
        assert.equal(await bars.count(),0)
        await proof.getByRole('button',{name:'滑动对照'}).press('Enter')
        await proof.getByRole('button',{name:'双图对照'}).press('Enter')
        assert.equal(await bars.count(),0)
        assert.ok(!await toggle.isChecked())
        await page.keyboard.press('Escape')
        await proof.waitFor({state:'hidden'})
        assert.equal(await menu.inputValue(),'')
        assert.ok(await save.isDisabled())
      }
      assert.equal(batches.length,1)
      assert.equal(views.length,2)
      assert.deepEqual(views.map(v=>v.size),[undefined,'320x740'])
      assert.equal(views[0].snapshot,views[1].snapshot)
      assert.notEqual(views[0].trial,views[1].trial)
      assert.equal((await state(id)).selected.runs.length,1)
      await use.press('Enter')
      await batch.getByText(/已检查 2 个画面，未发现预览风险/).waitFor()
      assert.match(await batch.innerText(),/只有一个改了内边距/)
      assert.match(await batch.innerText(),/中心相距 24px（原为 22px/)
      assert.deepEqual(batches[1].picks,[{...batches[0].picks[0],value:'2px',buttonSubset:'1,3,5'}])
      await save.press('Enter')
      await panel.locator('.saved-gaps').getByText(/只有一个改了内边距/).waitFor()
      const next=(await state(id)).selected.runs.find((r:any)=>r.parent===run)
      assert.equal(loadRun(id,next.id).designRepair?.count,3)
      await page.setContent(readFileSync(join(runDir(id,next.id),'candidate.html'),'utf8'))
      const items=await page.locator('nav button').evaluateAll(nodes=>nodes.map(x=>getComputedStyle(x).paddingInline))
      assert.deepEqual(items,['0px','2px','0px','2px','0px','2px','0px'])
      assert.deepEqual(errors,[])
      await post('fit',{id,run:next.id,sizes})
      const saved=(await state(id)).selected.runs.find((r:any)=>r.id===next.id)
      assert.equal(saved.fits.length,1)
      for (const x of [saved,...saved.fits]) assert.ok(!x.findings.some((f:any)=>['pointer-crowded','layout-shift'].includes(f.rule)))
    } finally {await page.close()}
  })
  assert.equal(calls().length,count)
})

test('每周课程在手机上把周日排最前，合并相邻关系后拒绝旧方案，对照两种序号并另存同四天',{timeout:100000},async()=>{
  const design='---\nname: Classes\nspacing:\n  small: 2px\n  max: 8px\n---\n# Classes'
  const {id}=await post('create',{...brief,title:'每周课程',design})
  const {made:[run]}=await post('design',{id,agent:'claude',concepts:['每周课程样例']})
  const count=calls().length,sizes=['320x740']
  const inspect=async(run:string)=>(await state(id)).selected.runs.find((r:any)=>r.id===run)
  const rows=(await inspect(run)).designAudit.rows
  const index=rows.findIndex((r:any)=>r.buttonSlots)
  assert.deepEqual(rows[index].buttonAlternative.slots,[1,3,5])
  const pick={index,value:'2px',buttonScope:'0,1,2,3,4,5,6'}
  await post('fit',{id,run,sizes})
  assert.deepEqual((await inspect(run)).designAudit.rows[index].buttonAlternative.slots,[0,2,4,6])
  for (const action of ['previewDesign','repairDesign'])
    assert.equal((await send(action,{id,run,picks:[{...pick,buttonSubset:'1,3,5'}]})).status,400)
  const {withBrowser}=await import('../src/browser.ts')
  await withBrowser(async browser=>{
    const page=await browser.newPage({viewport:{width:360,height:820}})
    const errors:string[]=[]
    page.on('pageerror',e=>errors.push(e.message))
    page.setDefaultTimeout(24000)
    try {
      await page.goto(s.url)
      await page.locator('#records [data-id="'+id+'"]').click()
      const panel=page.locator('#findings .design-audit'),batch=panel.locator('.preview-all')
      await page.locator('#fits').getByRole('button',{name:'试算按钮内边距'}).first().press('Enter')
      const use=batch.getByRole('button',{name:'试用按钮内边距（左右） 2px（仅 4 个按钮）',exact:true})
      await use.waitFor()
      assert.match(await batch.innerText(),/最大位移 14px/)
      const screen=batch.getByRole('combobox',{name:'建议对照画面'})
      const proof=page.locator('#proof')
      for (const index of [0,1]) {
        await screen.selectOption({index})
        await batch.getByRole('button',{name:'对照按钮调整'}).press('Enter')
        await proof.waitFor()
        const after=proof.locator('.proof-panes figure').last()
        assert.match(await after.innerText(),index?/从左起调整第 1、2、4、6 个/:/从左起调整第 1、3、5、7 个/)
        assert.equal(await after.locator('.button-marks span:visible').count(),4)
        await page.keyboard.press('Escape')
      }
      const save=panel.getByRole('button',{name:'修正并复查'})
      assert.ok(await save.isDisabled())
      await use.press('Enter')
      await batch.getByText(/已检查 2 个画面，未发现预览风险/).waitFor()
      await save.press('Enter')
      await panel.locator('.saved-gaps').waitFor()
      const next=(await state(id)).selected.runs.find((r:any)=>r.parent===run)
      assert.equal(loadRun(id,next.id).designRepair?.count,4)
      // 让工具页继续接收保存状态，在独立页面核对成稿。
      const savedPage=await browser.newPage()
      try {
        await savedPage.setContent(readFileSync(join(runDir(id,next.id),'candidate.html'),'utf8'))
        for (const width of [390,320]) {
          await savedPage.setViewportSize({width,height:740})
          const days=await savedPage.locator('nav button').evaluateAll(nodes=>nodes.filter(n=>getComputedStyle(n).paddingLeft==='2px').map(n=>n.textContent))
          assert.deepEqual(days,['一','三','五','日'])
        }
      } finally {await savedPage.close()}
      await post('fit',{id,run:next.id,sizes})
      const saved=await inspect(next.id)
      assert.equal(saved.fits.length,1)
      for (const x of [saved,...saved.fits])
        assert.ok(!x.findings.some((f:any)=>['pointer-crowded','layout-shift'].includes(f.rule)))
      assert.deepEqual(errors,[])
    } finally {await page.close()}
  })
  assert.equal(calls().length,count)
})

test('锁定周一后只为留空项试算相邻日期，范围变化或两端锁定时拒绝使用旧建议',{timeout:100000},async()=>{
  const design='---\nname: Classes\nspacing:\n  small: 2px\n  max: 8px\n---\n# Classes'
  const {id}=await post('create',{...brief,title:'锁定上课日',design})
  const {made:[run]}=await post('design',{id,agent:'claude',concepts:['每周课程样例']})
  const count=calls().length,sizes=['320x740']
  await post('fit',{id,run,sizes})
  const rows=(await state(id)).selected.runs.find((r:any)=>r.id===run).designAudit.rows
  const index=rows.findIndex((r:any)=>r.buttonSlots)
  const pick={index,value:'2px',buttonScope:'0,1,2,3,4,5,6'}
  const trial={id,run,picks:[pick],sizes,probe:true,capture:true}
  await post('rules',{id,lock:'nav > button:first-child'})
  assert.match((await numberTrial({...trial,probe:false})).at(-1).error,/锁定/)
  assert.match((await numberTrial({...trial,probeIndices:[]})).at(-1).error,/锁定/)
  const events=await numberTrial(trial)
  const plan={...pick,buttonLocked:'0',buttonSubset:'1,3,4,6'}
  assert.deepEqual(events[0].lockedProbes,[plan])
  assert.equal(events.at(-1).complete,true)
  assert.deepEqual(events.filter(x=>x.warnings).map(x=>x.warnings),[[],[]])
  const snapshot=events.at(-1).captures.token
  const show={id,run,picks:[plan],snapshot,size:sizes[0]}
  assert.equal((await post('previewDesign',show)).fromBatch,true)
  assert.equal((await send('previewDesign',{...show,picks:[pick]})).status,400)
  for (const invalid of [{...plan,buttonLocked:'2'},{...plan,buttonSubset:'1,3,5'},{...plan,buttonLocked:''},{...plan,value:'8px'}])
    assert.equal((await send('repairDesign',{id,run,picks:[invalid]})).status,400)
  await post('rules',{id,lock:''})
  assert.equal((await send('previewDesign',show)).status,400)
  assert.match((await (await send('repairDesign',{id,run,picks:[plan]})).json() as any).error,/锁定.*变化/)
  await post('rules',{id,lock:'nav > button:nth-child(-n+2)'})
  const blocked=await numberTrial(trial)
  assert.equal(blocked.length,1)
  assert.match(blocked[0].error,/保留锁定按钮后/)
  assert.equal((await state(id)).selected.runs.length,1)
  assert.equal(calls().length,count)
})

test('锁定上课日时先核对保留和调整的位置，试用可撤销，另存后锁定样式不变',{timeout:110000},async()=>{
  const design='---\nname: Classes\nspacing:\n  small: 2px\n  max: 8px\n---\n# Classes'
  const {id}=await post('create',{...brief,title:'每周课程',design})
  const {made:[run]}=await post('design',{id,agent:'claude',concepts:['每周课程样例']})
  const count=calls().length,sizes=['320x740']
  await post('fit',{id,run,sizes})
  await post('rules',{id,lock:'nav > button:first-child'})
  const {withBrowser}=await import('../src/browser.ts')
  await withBrowser(async browser=>{
    const page=await browser.newPage({viewport:{width:360,height:820}})
    const errors:string[]=[],views:any[]=[]
    page.on('pageerror',e=>errors.push(e.message))
    page.on('request',r=>{if (r.url().endsWith('/api/previewDesign')) views.push(r.postDataJSON())})
    page.setDefaultTimeout(24000)
    try {
      await page.goto(s.url)
      await page.locator('#records [data-id="'+id+'"]').click()
      const panel=page.locator('#findings .design-audit'),batch=panel.locator('.preview-all')
      await page.locator('#fits').getByRole('button',{name:'试算按钮内边距'}).first().press('Enter')
      const use=batch.getByRole('button',{name:'试用按钮内边距（左右） 2px（仅 4 个按钮）',exact:true})
      const save=panel.getByRole('button',{name:'修正并复查'})
      const menu=panel.getByRole('combobox',{name:'按钮内边距（左右）的目标值'})
      await use.waitFor()
      assert.match(await batch.innerText(),/保留 1 个锁定按钮的内边距/)
      assert.ok(await batch.evaluate(el=>el.scrollWidth<=el.clientWidth+1))
      for (const name of ['查看锁定的按钮','查看将调整的按钮']) {
        await batch.getByRole('button',{name}).press('Enter')
        await page.locator('#issueFrame').waitFor()
        await page.keyboard.press('Escape')
      }
      await batch.getByRole('button',{name:/查看 320×740/}).first().press('Enter')
      await panel.locator('.preview-pair img').first().waitFor()
      assert.equal(views.at(-1).picks[0].buttonLocked,'0')
      assert.equal(views.at(-1).picks[0].buttonSubset,'1,3,4,6')
      assert.match(views.at(-1).snapshot,/^batch\//)
      assert.ok(await save.isDisabled())
      assert.equal(await menu.inputValue(),'')
      await use.press('Enter')
      await batch.getByText(/已检查 2 个画面，未发现预览风险/).waitFor()
      assert.match(await panel.innerText(),/已选 4 处/)
      await panel.getByRole('button',{name:'撤销试用'}).press('Enter')
      assert.equal(await menu.inputValue(),'')
      assert.ok(await save.isDisabled())
      await batch.getByRole('button',{name:/试算可用内边距/}).press('Enter')
      await use.press('Enter')
      await batch.getByText(/已检查 2 个画面，未发现预览风险/).waitFor()
      // 换一条保护规则后，不能继续提交之前的试用结果。
      await post('rules',{id,lock:'nav > button:nth-child(3)'})
      await panel.getByText('可先试算按钮内边距，也可手选目标值',{exact:true}).waitFor()
      assert.equal(await menu.inputValue(),'')
      assert.ok(await save.isDisabled())
      await batch.getByRole('button',{name:/试算可用内边距/}).press('Enter')
      await use.press('Enter')
      await batch.getByText(/已检查 2 个画面，未发现预览风险/).waitFor()
      await save.press('Enter')
      await panel.locator('.saved-gaps').waitFor()
      const next=(await state(id)).selected.runs.find((r:any)=>r.parent===run)
      const saved=loadRun(id,next.id)
      assert.equal(saved.status,'candidate')
      assert.equal(saved.designRepair?.count,4)
      const result=await browser.newPage()
      try {
        await result.setContent(readFileSync(join(runDir(id,next.id),'candidate.html'),'utf8'))
        const pads=await result.locator('nav button').evaluateAll(nodes=>nodes.map(n=>getComputedStyle(n).paddingInline))
        assert.deepEqual(pads,['0px','2px','0px','2px','0px','2px','2px'])
      } finally {await result.close()}
      assert.deepEqual(errors,[])
    } finally {await page.close()}
  })
  assert.equal(calls().length,count)
})

test('上课日两端锁定时区分主画面和窄屏，按实测位置核对受限按钮，不试用也不另存',{timeout:100000},async()=>{
  const design='---\nname: Classes\nspacing:\n  small: 2px\n  max: 8px\n---\n# Classes'
  const {id}=await post('create',{...brief,title:'保护课程安排',design})
  const {made:[run]}=await post('design',{id,agent:'claude',concepts:['每周课程样例']})
  const count=calls().length
  await post('fit',{id,run,sizes:['320x740']})
  await post('rules',{id,lock:'nav > button:nth-child(-n+2), nav > button:last-child'})
  const {withBrowser}=await import('../src/browser.ts')
  await withBrowser(async browser=>{
    const page=await browser.newPage({viewport:{width:360,height:820}})
    const errors:string[]=[],writes:string[]=[]
    page.on('pageerror',e=>errors.push(e.message))
    page.on('request',req=>{if (/\/(repairDesign|previewDesign)$/.test(req.url())) writes.push(req.url())})
    page.setDefaultTimeout(24000)
    try {
      await page.goto(s.url)
      await page.locator('#records [data-id="'+id+'"]').click()
      const panel=page.locator('#findings .design-audit'),batch=panel.locator('.preview-all')
      await page.locator('#fits').getByRole('button',{name:'试算按钮内边距'}).first().press('Enter')
      const menu=batch.getByRole('combobox',{name:'查看受限的按钮对'})
      await menu.waitFor()
      assert.match(await batch.innerText(),/2 对按钮无法按当前规范拉开/)
      assert.equal(await menu.locator('option').count(),2)
      for (const index of [0,1]) {
        await menu.selectOption({index})
        assert.match(await batch.innerText(),index?/320×740 浅色 · 两个按钮都已锁定/:/主画面 · 两个按钮都已锁定/)
        assert.match(await batch.innerText(),/列间距需增加\s*2px/)
        assert.ok(await batch.evaluate(el=>el.scrollWidth<=el.clientWidth+1))
        await batch.getByRole('button',{name:/查看两个控件/}).press('Enter')
        const dialog=page.locator('#issueDialog')
        await dialog.waitFor()
        const img=dialog.locator('img')
        await img.evaluate(i=>(i as HTMLImageElement).decode())
        const url=new URL((await img.getAttribute('src'))!,s.url)
        assert.equal(url.searchParams.get('size'),index?'320x740':null)
        assert.equal(url.searchParams.get('run'),run)
        assert.equal(url.searchParams.get('kind'),'after')
        const paths=await dialog.locator('#issueTargets code').textContent()
        assert.match(paths!,/nth-of-type\(1\)/)
        assert.match(paths!,index?/nth-of-type\(7\)/:/nth-of-type\(2\)/)
        assert.ok(await dialog.locator('#issueMate').isVisible())
        await page.keyboard.press('Escape')
      }
      assert.equal(await batch.getByRole('button',{name:/^试用/}).count(),0)
      assert.ok(await panel.getByRole('button',{name:'修正并复查'}).isDisabled())
      assert.equal(await panel.getByRole('combobox',{name:'按钮内边距（左右）的目标值'}).inputValue(),'')
      assert.deepEqual(writes,[])
      assert.deepEqual(errors,[])
      assert.equal((await state(id)).selected.runs.length,1)
    } finally {await page.close()}
  })
  assert.equal(calls().length,count)
})

test('购票减号锁定时说明单侧最大档仍差多少，定位历史大字实测图',{timeout:100000},async()=>{
  const design='---\nname: Tickets\nspacing:\n  base: 2px\n---\n# Tickets'
  const {id}=await post('create',{...brief,title:'购票上限',design})
  const {made:[run]}=await post('design',{id,agent:'claude',concepts:['锁定票数样例']})
  const count=calls().length
  await post('rules',{id,lock:'#adult-minus'})
  await post('reading',{id,run,size:'390x844'})
  await post('reading',{id,run,size:'820x1180',dark:true})
  const {reading,history,designAudit}=(await state(id)).selected.runs[0]
  const index=designAudit.rows.findIndex((r:any)=>r.buttonFor!==undefined && r.gapProbe)
  assert.ok(index>=0)
  const sizes=['reading/820x1180-dark-p1/'+reading.checkedAt,'reading/'+history[0].key+'/'+history[0].report.checkedAt]
  const events=await numberTrial({id,run,picks:[{index,value:'2px'}],sizes,probe:true,capture:true})
  assert.equal(events.length,1)
  const conflict=events[0].buttonConflicts
  assert.equal(conflict?.total,1,JSON.stringify(events))
  assert.equal(conflict.max,2)
  assert.deepEqual(conflict.items,[{slots:[0,1],locked:[0],shortfall:4,remaining:2,main:false}])
  assert.doesNotMatch(JSON.stringify(events),/adult|path|button:nth|成人票/)
  const {withBrowser}=await import('../src/browser.ts')
  await withBrowser(async browser=>{
    const page=await browser.newPage({viewport:{width:360,height:820}})
    const errors:string[]=[]
    page.on('pageerror',e=>errors.push(e.message))
    page.setDefaultTimeout(22000)
    try {
      await page.goto(s.url)
      await page.locator('#records [data-id="'+id+'"]').click()
      const reading=page.locator('#runReading')
      await reading.getByRole('button',{name:/390×844 浅色/}).press('Enter')
      await reading.locator('[data-mode="large"]').press('Enter')
      await reading.getByRole('button',{name:'试算按钮内边距'}).press('Enter')
      const panel=page.locator('#findings .design-audit'),batch=panel.locator('.preview-all')
      const locate=batch.getByRole('button',{name:/查看两个控件/})
      await locate.waitFor()
      assert.match(await batch.innerText(),/390×844 浅色 · 字号 200% · 左侧按钮已锁定/)
      assert.match(await batch.innerText(),/从 0px 增至 2px，仍差\s*2px/)
      assert.match(await batch.innerText(),/列间距需增加\s*4px/)
      await locate.press('Enter')
      const dialog=page.locator('#issueDialog')
      await dialog.waitFor()
      await dialog.locator('img').evaluate(i=>(i as HTMLImageElement).decode())
      const url=new URL((await dialog.locator('img').getAttribute('src'))!,s.url)
      assert.equal(url.searchParams.get('kind'),'reading')
      assert.equal(url.searchParams.get('record'),history[0].key)
      assert.equal(url.searchParams.get('mode'),'large')
      assert.equal(url.searchParams.get('t'),String(history[0].report.checkedAt))
      assert.ok(await dialog.locator('#issueMate').isVisible())
      await page.keyboard.press('Escape')
      assert.ok(await panel.getByRole('button',{name:'修正并复查'}).isDisabled())
      assert.deepEqual(errors,[])
    } finally {await page.close()}
  })
  assert.equal(calls().length,count)
})

const swapTicketSpec=compactTicketSpec.replace('  wide: 12px','  wide: 9px\n  thin: 1px\n  smallButton: 2px')
test('列距不足时只改未锁定的加号，两端锁定或窄屏固定宽度均不推荐',{timeout:90000},async()=>{
  for (const fixed of [false,true]) {
    const {id}=await post('create',{...brief,title:'票数按钮宽度',design:swapTicketSpec})
    const {made:[run]}=await post('design',{id,agent:'claude',concepts:[fixed?'固定票数样例':'临界票数样例']})
    await post('fit',{id,run,sizes:['320x740']})
    const {designAudit}=(await state(id)).selected.runs[0]
    const index=designAudit.rows.findIndex((r:any)=>r.gapRisk)
    const pad=designAudit.rows.findIndex((r:any)=>r.buttonFor===index)
    const trial=()=>numberTrial({id,run,sizes:['320x740'],picks:[{index,value:'9px'}],probe:true,capture:true})
    if (fixed) {
      const frames=await trial()
      assert.ok(frames.some(x=>x.testingButtons?.value==='1px'))
      assert.ok(frames.at(-1).complete)
      assert.ok(!frames.at(-1).buttonSwap && !frames.at(-1).captures?.options)
    } else {
      await post('rules',{id,lock:'#adult-minus'})
      const single=(await trial()).at(-1)
      assert.deepEqual(single.buttonSwap?.changes,[{index:pad,value:'2px',buttonSubset:'1',buttonLocked:'0'}])
      assert.equal(single.buttonSwap.sample.distance,24)
      assert.equal(single.buttonSwap.sample.size,'320x740')
      await post('rules',{id,lock:'section:first-of-type button'})
      const both=await trial()
      assert.ok(both.at(-1).complete)
      assert.ok(!both.some(x=>x.testingButtons || x.buttonSwap))
      assert.equal((await send('previewDesign',{id,run,picks:single.buttonSwap.changes})).status,400)
    }
    assert.equal((await state(id)).selected.runs.length,1)
  }
})

test('更宽的列距仍不足时改试按钮内边距，保留原列距，支持大字对照、撤销和另存',{timeout:180000},async()=>{
  const design=swapTicketSpec
  const {id}=await post('create',{...brief,title:'大字票数换方案',design})
  const {made:[run]}=await post('design',{id,agent:'claude',concepts:['临界票数样例']})
  const count=calls().length
  await post('fit',{id,run,sizes:['320x740']})
  await post('reading',{id,run,size:'390x844'})
  const {designAudit,reading}=(await state(id)).selected.runs[0]
  const index=designAudit.rows.findIndex((r:any)=>r.gapRisk)
  const pad=designAudit.rows.findIndex((r:any)=>r.buttonFor===index)
  assert.equal(designAudit.rows[index].gapProbe,'9px')
  assert.equal(designAudit.rows[pad]?.gapProbe,'1px')
  const body={id,run,picks:[{index,value:'9px'}],sizes:['320x740','reading/390x844-light-p1/'+reading.checkedAt],probe:true}
  const manual=await numberTrial({...body,probeIndices:[]})
  assert.ok(!manual.some(x=>x.testingButtons || x.buttonSwap))
  const {withBrowser}=await import('../src/browser.ts')
  await withBrowser(async b=>{
    const page=await b.newPage({viewport:{width:360,height:810}})
    // 试用前与撤销后各需重放两套方案，包含窄屏和三种阅读设置。
    page.setDefaultTimeout(40000)
    const errors:string[]=[]
    page.on('pageerror',e=>errors.push(e.message))
    try {
      await page.goto(s.url)
      await page.locator('#records [data-id="'+id+'"]').click()
      await page.locator('#runReading [data-mode="large"]').click()
      const open=page.locator('#runReading').getByRole('button',{name:'试算更宽的间距'})
      const panel=page.locator('#findings .design-audit'),batch=panel.locator('.preview-all')
      const gap=panel.getByRole('checkbox',{name:/排列间距（列）.*实测 8px/})
      const padding=panel.getByRole('checkbox',{name:/按钮内边距（左右）/})
      const save=panel.getByRole('button',{name:'修正并复查'})
      await open.press('Enter')
      const use=batch.getByRole('button',{name:'改用按钮内边距（左右） 1px'})
      await use.waitFor()
      assert.match(await batch.innerText(),/23px/)
      assert.match(await batch.innerText(),/保留.*8px.*24px/)
      assert.ok(await gap.isChecked() && !await padding.isChecked() && await save.isDisabled())
      assert.ok(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1))
      const menu=batch.getByRole('combobox',{name:'建议对照画面'})
      await menu.selectOption({label:await menu.locator('option').filter({hasText:/字号 200%/}).innerText()})
      await batch.getByRole('button',{name:'对照建议'}).press('Enter')
      const proof=page.locator('#proof')
      await proof.waitFor()
      const labels=await proof.locator('.proof-panes figcaption').allInnerTexts()
      assert.match(labels[0],/排列间距（列） 9px.*按钮内边距（左右） 原值/s)
      assert.match(labels[1],/排列间距（列） 原值.*按钮内边距（左右） 1px/s)
      assert.match(labels[0],/外框水平间距 9px · 中心距 23px/)
      assert.match(labels[1],/外框水平间距 8px · 中心距 24px/)
      await page.keyboard.press('Escape')
      await use.press('Enter')
      await batch.getByText(/已检查 3 组，未发现预览风险/).waitFor()
      assert.ok(!await gap.isChecked() && await padding.isChecked())
      assert.equal(await panel.getByRole('combobox',{name:'按钮内边距（左右）的目标值'}).inputValue(),'1px')
      await panel.getByRole('button',{name:'撤销试用'}).press('Enter')
      assert.ok(await gap.isChecked() && !await padding.isChecked() && await save.isDisabled())
      assert.equal(await panel.getByRole('combobox',{name:'排列间距（列）的目标值'}).inputValue(),'')
      assert.equal((await state(id)).selected.runs.length,1)
      await batch.getByRole('button',{name:/试算可用间距/}).press('Enter')
      await use.press('Enter')
      await batch.getByText(/已检查 3 组，未发现预览风险/).waitFor()
      await save.click()
      await panel.locator('.saved-gaps').waitFor()
      const saved=(await state(id)).selected.runs.find((r:any)=>r.parent===run)
      await post('fit',{id,run:saved.id,sizes:['320x740']})
      await post('reading',{id,run:saved.id,size:'390x844'})
      const checked=(await state(id)).selected.runs.find((r:any)=>r.id===saved.id)
      for (const frame of [checked,...checked.fits,...checked.reading.tests])
        assert.ok(!frame.findings.some((f:any)=>f.rule==='pointer-crowded'))
      assert.equal(checked.designAudit.rows.find((r:any)=>r.gapAxis==='column-gap').actual,'8px')
      assert.equal(loadRun(id,saved.id).designRepair?.count,2)
      assert.deepEqual(errors,[])
    } finally {await page.close()}
  })
  assert.equal(calls().length,count)
})

const jointSpec=swapTicketSpec.replace('  smallButton: 2px\n','')
test('窄屏购票单改列距和小档按钮均不足，一起试算、对照大字、撤销后另存两项',{timeout:200000},async()=>{
  const {id}=await post('create',{...brief,title:'票数小图标',design:jointSpec})
  const {made:[run]}=await post('design',{id,agent:'claude',concepts:['小图标票数样例']})
  const count=calls().length
  await post('fit',{id,run,sizes:['320x740']})
  await post('reading',{id,run,size:'390x844'})
  const {designAudit,reading}=(await state(id)).selected.runs[0]
  const index=designAudit.rows.findIndex((r:any)=>r.gapRisk)
  const pad=designAudit.rows.findIndex((r:any)=>r.buttonFor===index)
  assert.equal(designAudit.rows[index].gapRisk,11)
  assert.equal(designAudit.rows[pad].gapProbe,'7px')
  const sizes=['320x740','reading/390x844-light-p1/'+reading.checkedAt]
  const button={index:pad,value:'1px'}
  const single=await numberTrial({id,run,picks:[button],sizes})
  assert.match(single.find(x=>x.size==='320x740').warnings.join(),/23px.*不足 24px/)
  const {withBrowser}=await import('../src/browser.ts')
  await withBrowser(async b=>{
    const page=await b.newPage({viewport:{width:360,height:830}})
    page.setDefaultTimeout(50000)
    const errors:string[]=[],saves:any[]=[]
    page.on('pageerror',e=>errors.push(e.message))
    page.on('request',r=>{if (r.url().endsWith('/api/repairDesign')) saves.push(r.postDataJSON())})
    try {
      await page.goto(s.url)
      await page.locator('#records [data-id="'+id+'"]').click()
      const panel=page.locator('#findings .design-audit'),batch=panel.locator('.preview-all')
      const gap=panel.getByRole('checkbox',{name:/排列间距（列）.*实测 8px/})
      const padding=panel.getByRole('checkbox',{name:/按钮内边距（左右）/})
      const save=panel.getByRole('button',{name:'修正并复查'})
      const use=batch.getByRole('button',{name:'一起试用列间距 9px 和按钮内边距 1px'})
      await page.locator('#fits').getByRole('button',{name:'试算更宽的间距'}).press('Enter')
      await use.waitFor().catch(async e=>{throw new Error(await batch.innerText()+' '+errors.join(),{cause:e})})
      assert.match(await batch.innerText(),/22px.*不足 24px/)
      assert.match(await batch.innerText(),/中心相距 24px/)
      assert.ok(await gap.isChecked() && !await padding.isChecked() && await save.isDisabled())
      assert.ok(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1))
      const menu=batch.getByRole('combobox',{name:'建议对照画面'})
      await menu.selectOption({label:await menu.locator('option').filter({hasText:/字号 200%/}).innerText()})
      await batch.getByRole('button',{name:'对照建议'}).press('Enter')
      const proof=page.locator('#proof')
      await proof.waitFor()
      const labels=await proof.locator('.proof-panes figcaption').allInnerTexts()
      assert.match(labels[0],/按钮内边距（左右） 原值.*外框水平间距 9px · 中心距 22px/s)
      assert.match(labels[1],/按钮内边距（左右） 1px.*外框水平间距 9px · 中心距 24px/s)
      await page.keyboard.press('Escape')
      await use.press('Enter')
      await batch.getByText(/已检查 3 组，未发现预览风险/).waitFor()
      assert.ok(await gap.isChecked() && await padding.isChecked())
      const gapMenu=panel.getByRole('combobox',{name:'排列间距（列）的目标值'})
      assert.equal(await gapMenu.inputValue(),'9px')
      assert.equal(await panel.getByRole('combobox',{name:'按钮内边距（左右）的目标值'}).inputValue(),'1px')
      await panel.getByRole('button',{name:'撤销试用'}).press('Enter')
      assert.ok(await gap.isChecked() && !await padding.isChecked() && await save.isDisabled())
      assert.equal(await gapMenu.inputValue(),'')
      assert.equal(saves.length,0)
      await batch.getByRole('button',{name:/试算可用间距/}).press('Enter')
      await use.press('Enter')
      await batch.getByText(/已检查 3 组，未发现预览风险/).waitFor()
      await save.click()
      await panel.locator('.saved-gaps').waitFor()
      assert.deepEqual(saves.map(s=>s.picks),[[{index,value:'9px'},button]])
      const saved=(await state(id)).selected.runs.find((r:any)=>r.parent===run)
      const result=loadRun(id,saved.id)
      assert.equal(result.designRepair?.count,3)
      const samples=result.designRepair!.gapProof!.samples
      assert.deepEqual(samples.map(s=>[s.label,s.from,s.css,s.distance]).sort(),[
        ['排列间距（列）',8,9,27],['按钮内边距（左右）',0,1,27]
      ].sort())
      await post('fit',{id,run:saved.id,sizes:['320x740']})
      await post('reading',{id,run:saved.id,size:'390x844'})
      const next=(await state(id)).selected.runs.find((r:any)=>r.id===saved.id)
      for (const frame of [next,...next.fits,...next.reading.tests])
        assert.ok(!frame.findings.some((f:any)=>f.rule==='pointer-crowded'))
      assert.deepEqual(errors,[])
    } finally {await page.close()}
  })
  assert.equal(calls().length,count)
})

test('锁定减号时组合推荐仅加宽加号，取消间距、改变锁定范围后不能再用旧组合',{timeout:150000},async()=>{
  const {id}=await post('create',{...brief,title:'锁定减号联动',design:jointSpec})
  const {made:[run]}=await post('design',{id,agent:'claude',concepts:['临界票数样例']})
  await post('fit',{id,run,sizes:['320x740']})
  await post('rules',{id,lock:'#adult-minus'})
  const {designAudit}=(await state(id)).selected.runs[0]
  const index=designAudit.rows.findIndex((r:any)=>r.gapRisk)
  const pad=designAudit.rows.findIndex((r:any)=>r.buttonFor===index)
  const gap={index,value:'9px'}
  const trial=await numberTrial({id,run,sizes:['320x740'],picks:[gap],probe:true,capture:true})
  const plan=trial.at(-1).buttonSwap
  assert.equal(plan?.joint,true,JSON.stringify(trial.map(x=>[x.error,x.testingButtons,x.warnings])))
  assert.equal(plan.sample.distance,24)
  const button={index:pad,value:'1px',buttonLocked:'0',buttonSubset:'1',buttonGap:'9px'}
  assert.deepEqual(plan.changes,[button])
  const preview=(picks:object[])=>send('previewDesign',{id,run,picks})
  for (const invalid of [[button],[gap,{...button,buttonGap:'8px'}],[gap,{...button,buttonSubset:'0'}],
    [gap,{...button,buttonGap:undefined}]]) assert.equal((await preview(invalid)).status,400)
  assert.equal((await preview([button,gap])).status,200)
  const {withBrowser}=await import('../src/browser.ts')
  await withBrowser(async browser=>{
    const page=await browser.newPage({viewport:{width:360,height:820}})
    page.setDefaultTimeout(45000)
    try {
      await page.goto(s.url)
      await page.locator('#records [data-id="'+id+'"]').click()
      const panel=page.locator('#findings .design-audit'),batch=panel.locator('.preview-all')
      await page.locator('#fits').getByRole('button',{name:'试算更宽的间距'}).press('Enter')
      await batch.getByRole('button',{name:/一起试用列间距 9px 和按钮内边距 1px（仅 1 个按钮）/}).press('Enter')
      await batch.getByText(/未发现预览风险/).first().waitFor()
      const choice=panel.getByRole('combobox',{name:'按钮内边距（左右）的目标值'})
      assert.equal(await choice.inputValue(),'subset')
      await panel.getByRole('checkbox',{name:/排列间距（列）.*实测 8px/}).uncheck()
      assert.equal(await choice.inputValue(),'')
      assert.ok(await panel.getByRole('button',{name:'修正并复查'}).isDisabled())
    } finally {await page.close()}
  })
  await post('rules',{id,lock:''})
  assert.equal((await preview([gap,button])).status,400)
  assert.equal((await state(id)).selected.runs.length,1)
})

for (const start of ['8.75px','9.25px','10px']) test(start==='10px'?'七个日期加宽到达标时下周链接移位过大，改用中间档和三个按钮':
  start==='9.25px'?'七个日期最大档联动位移超限，退到中间档后预览和另存同一组按钮':
  '七个日期联动只改隔日按钮，整组位移超限，核对窄屏标记、间距依赖与另存范围',{timeout:180000},async()=>{
  const lower=start!=='8.75px'
  const design='---\nname: Week\nspacing:\n  thin: 1px\n  base: 8px\n  middle: 8.75px\n'+(lower?'  max: '+start+'\n':'')+'---\n# Week'
  const {id}=await post('create',{...brief,title:'本周场次联动',design})
  const {made:[run]}=await post('design',{id,agent:'claude',concepts:['联动场次样例']})
  const count=calls().length,sizes=['320x740']
  await post('fit',{id,run,sizes})
  const {designAudit}=(await state(id)).selected.runs[0]
  const index=designAudit.rows.findIndex((r:any)=>r.gapRisk)
  const pad=designAudit.rows.findIndex((r:any)=>r.buttonFor===index)
  assert.equal(designAudit.rows[index].gapRisk,9.75)
  const gap={index,value:'8.75px'},all={index:pad,value:'1px',buttonScope:'0,1,2,3,4,5,6'}
  const partial={...all,buttonSubset:'1,3,5',buttonGap:gap.value}
  const probe={index,value:start}
  assert.equal(designAudit.rows[index].gapProbe,probe.value)
  const trial=await numberTrial({id,run,sizes,picks:[probe],probe:true,capture:true})
  const plan=trial.at(-1).buttonSwap
  assert.deepEqual(plan?.changes,lower?[partial,gap]:[partial],JSON.stringify(trial.map(x=>[x.error,x.warnings,x.testingButtons])))
  assert.equal(plan.joint,true)
  assert.equal(plan.sample.distance,24)
  const preview=(picks:object[])=>send('previewDesign',{id,run,picks})
  for (const picks of [[partial],[gap,{...partial,buttonSubset:'0,2,4'}],[gap,{...partial,buttonGap:undefined}],
      [gap,{...partial,buttonGap:'8px'}],[gap,{...all,buttonGap:gap.value}],[gap,{...partial,value:'8px'}]])
    assert.equal((await preview(picks)).status,400)
  if (start==='10px') {
    assert.match(trial[0].warnings.join(''),/最大位移 14px/)
    assert.doesNotMatch(trial[0].warnings.join(''),/误触/)
    assert.equal((await preview([probe,{...partial,buttonGap:start}])).status,400)
  }
  if (start==='9.25px') {
    assert.equal((await preview([probe,partial])).status,400)
    const response=await preview([probe,{...partial,buttonGap:probe.value}])
    assert.equal(response.status,200)
    assert.match((await response.json() as {warnings:string[]}).warnings.join(''),/最大位移 14\.75px/)
  }
  // “下周”的左沿从 163.75 到 183，位移按原始坐标计算。
  for (const [picks,distance] of [[[all],14],[[gap,all],19.25]] as const) {
    const response=await preview([...picks])
    assert.equal(response.status,200)
    const {warnings}=await response.json() as {warnings:string[]}
    assert.ok(warnings.some(x=>x.includes('最大位移 '+distance+'px')),JSON.stringify({picks,warnings}))
  }
  const {withBrowser}=await import('../src/browser.ts')
  await withBrowser(async browser=>{
    const page=await browser.newPage({viewport:{width:360,height:830}})
    page.setDefaultTimeout(45000)
    const errors:string[]=[]
    page.on('pageerror',e=>errors.push(e.message))
    try {
      await page.goto(s.url)
      await page.locator('#records [data-id="'+id+'"]').click()
      const panel=page.locator('#findings .design-audit'),batch=panel.locator('.preview-all')
      await page.locator('#fits').getByRole('button',{name:'试算更宽的间距'}).first().press('Enter')
      const use=batch.getByRole('button',{name:'一起试用列间距 8.75px 和按钮内边距 1px（仅 3 个按钮）'})
      await use.waitFor()
      if (lower) assert.ok((await batch.innerText()).includes('试算起点 '+start+' 未通过复查'))
      assert.match(await batch.innerText(),/其余 4 个按钮保留原值/)
      const options=batch.getByRole('combobox',{name:'建议对照画面'})
      assert.equal(await options.locator('option').filter({hasText:'可核对位移'}).count(),start==='10px'?2:0)
      await options.selectOption({index:1})
      await batch.getByRole('button',{name:'对照建议'}).press('Enter')
      const proof=page.locator('#proof')
      await proof.waitFor()
      const [left,right]=await proof.locator('.proof-panes figcaption').allInnerTexts()
      if (lower) {
        assert.ok(left.includes('排列间距（列） '+start),left)
        assert.match(right,/排列间距（列） 8\.75px/)
      }
      assert.match(left,/7 个按钮的内边距全部保留原值/)
      assert.match(right,/从左起调整第 2、4、6 个，其余 4 个保留原值/)
      const bars=proof.locator('.button-marks span:visible')
      assert.equal(await bars.count(),3)
      const positions=await proof.locator('.proof-panes figure').evaluateAll(figs=>figs.map(fig=>{
        const image=fig.querySelector('img')!.getBoundingClientRect()
        return [...fig.querySelectorAll('.button-marks span')].map(bar=>Math.round((bar.getBoundingClientRect().left-image.left)*320/image.width))
      }))
      assert.deepEqual(positions,[[],[31,79,127]])
      const shift=proof.getByRole('checkbox',{name:'标出位移超限的元素'})
      if (start==='10px') {
        assert.match(left,/较原稿右移 14px.*上限 12px/)
        assert.match(right,/较原稿右移 11\.25px.*上限 12px/)
        const boxes=proof.locator('.shift-mark:visible')
        const verify=async()=>{
          const coords=await boxes.evaluateAll(items=>items.map(item=>{
            const box=item.getBoundingClientRect(),pane=item.closest('figure')!.querySelector('img')!.getBoundingClientRect()
            return [Math.round((box.left-pane.left)*320/pane.width*4)/4,Math.round(box.width*320/pane.width)]
          }))
          assert.deepEqual(coords,[[177.75,36],[175,36]])
        }
        await verify()
        const spots=proof.getByRole('combobox',{name:'查看变化位置'})
        assert.match(await spots.locator('option').nth(1).innerText(),/位移超限的元素/)
        await spots.selectOption({index:1})
        assert.match(await proof.locator('#proofScope').innerText(),/位移均相对原稿/)
        await verify()
        await spots.selectOption({index:0})
        await shift.press('Space')
        assert.equal(await boxes.count(),0)
        assert.doesNotMatch(await proof.innerText(),/较原稿右移/)
        assert.equal(await bars.count(),3)
        await shift.press('Space')
        await proof.getByRole('button',{name:'查看整屏'}).press('Enter')
        await verify()
        await proof.getByRole('button',{name:'滑动对照'}).press('Enter')
        assert.ok(await shift.isHidden())
        await proof.getByRole('button',{name:'双图对照'}).press('Enter')
        await verify()
      } else assert.equal(await shift.count(),0)
      assert.ok(await proof.evaluate(el=>el.scrollWidth<=el.clientWidth+1))
      await proof.getByRole('checkbox',{name:'标出调整内边距的按钮'}).uncheck()
      assert.equal(await bars.count(),0)
      await page.keyboard.press('Escape')
      await use.press('Enter')
      await batch.getByText(/未发现预览风险/).first().waitFor()
      const gapMenu=panel.getByRole('combobox',{name:'排列间距（列）的目标值'})
      const padMenu=panel.getByRole('combobox',{name:'按钮内边距（左右）的目标值'})
      assert.equal(await padMenu.inputValue(),'subset')
      await page.locator('#add').click()
      await page.locator('#records [data-id="'+id+'"]').click()
      await panel.locator(':scope > summary').waitFor()
      for (const section of [panel,panel.locator('details[data-status="review"]')])
        if (!await section.evaluate(el=>el.hasAttribute('open'))) await section.locator(':scope > summary').click()
      assert.equal(await padMenu.inputValue(),'subset')
      assert.equal(await gapMenu.inputValue(),gap.value)
      await gapMenu.selectOption(lower?probe.value:'')
      assert.equal(await padMenu.inputValue(),'')
      const save=panel.getByRole('button',{name:'修正并复查'})
      assert.ok(await save.isDisabled())
      if (lower) await gapMenu.selectOption('')
      await panel.getByRole('checkbox',{name:/按钮内边距（左右）/}).uncheck()
      await batch.getByRole('button',{name:/试算可用间距/}).press('Enter')
      await use.press('Enter')
      await batch.getByText(/未发现预览风险/).first().waitFor()
      await save.click()
      await panel.locator('.saved-gaps').waitFor()
      const saved=(await state(id)).selected.runs.find((r:any)=>r.parent===run)
      assert.equal(loadRun(id,saved.id).designRepair?.count,4)
      const result=await browser.newPage()
      try {
        const nextWeek=()=>result.locator('nav a').evaluate(n=>n.getBoundingClientRect().left)
        await result.setContent(readFileSync(join(runDir(id,run),'candidate.html'),'utf8'))
        const initial=await nextWeek()
        await result.setContent(readFileSync(join(runDir(id,saved.id),'candidate.html'),'utf8'))
        assert.equal(await nextWeek()-initial,11.25)
        const values=await result.locator('nav button').evaluateAll(nodes=>nodes.map(n=>getComputedStyle(n).paddingInline))
        assert.deepEqual(values,['0px','1px','0px','1px','0px','1px','0px'])
        assert.equal(await result.locator('nav').evaluate(n=>getComputedStyle(n).columnGap),'8.75px')
      } finally {await result.close()}
      assert.deepEqual(errors,[])
    } finally {await page.close()}
  })
  assert.equal(calls().length,count)
})

for (const large of [true,false]) test(large?'预约日期栏只在大字设置下换行，改试中间档并定位位移的链接':
  '预约日期栏只在加大间距时换行，忽略原稿大字下已有的换行',{timeout:180000},async()=>{
  const design='---\nname: Seats\nspacing:\n  thin: 1px\n  base: 8px\n  middle: 8.75px\n  max: 10px\n---\n# Seats'
  const {id}=await post('create',{...brief,title:'自习室预约',design})
  const {made:[run]}=await post('design',{id,agent:'claude',concepts:[large?'预约大字日期栏':'预约字距日期栏']})
  const count=calls().length
  await post('reading',{id,run,size:'390x844'})
  const {designAudit,reading}=(await state(id)).selected.runs[0]
  const index=designAudit.rows.findIndex((r:any)=>r.gapRisk)
  const size='reading/390x844-light-p1/'+reading.checkedAt
  const picks=[{index,value:'10px'}],mode=large?'large':'spacing',label=large?'字号 200%':'加大间距'
  assert.equal(designAudit.rows[index].gapProbe,'10px')
  const chosen=await post('previewDesign',{id,run,picks,size,mode})
  assert.deepEqual(chosen.riskModes,[mode],JSON.stringify(chosen.warnings))
  assert.ok(chosen.warnings.some((m:string)=>m.startsWith(label+' · ') && m.includes('位移超过 12px')))
  assert.doesNotMatch(chosen.warnings.join(''),/下周|nav|nth-of-type/)
  const events=await numberTrial({id,run,picks,sizes:[size],capture:true,probe:true})
  assert.deepEqual(events[0].warnings,[])
  assert.equal(events.find(x=>x.size===size).mode,mode)
  const {captures,buttonSwap}=events.at(-1)
  assert.equal(buttonSwap?.joint,true,JSON.stringify(events.map(x=>[x.error,x.warnings,x.testingButtons])))
  const [pad,gap]=buttonSwap.changes
  assert.equal(pad.buttonSubset,'1,3,5')
  assert.equal(gap.value,'8.75px')
  const shifted=captures.options.filter((o:any)=>o.hasShift)
  assert.deepEqual(shifted.map((o:any)=>[o.size,o.mode]),[[size,mode]])
  const body={id,run,picks,size,mode,trial:shifted[0].trial,snapshot:captures.token}
  const proof=await post('previewDesign',body)
  assert.equal(proof.shift.limit,12)
  const [first,last]=proof.shift.points
  assert.ok(first.dx < -77 && first.dx > -79)
  assert.equal(first.dy,30)
  assert.equal(last.dx,5.625)
  assert.equal(last.dy,0)
  assert.doesNotMatch(JSON.stringify(proof.shift),/nav|下周|selector|path/)
  assert.equal((await send('previewDesign',{...body,mode:'normal'})).status,400)
  const accepted=await post('previewDesign',{id,run,picks:[gap,pad],size,mode})
  assert.deepEqual(accepted.warnings,[])
  assert.equal((await state(id)).selected.runs.length,1)
  assert.equal(calls().length,count)
})

test('阅读位移对照默认选中大字画面，切回原字号隐藏标记，试用后重新检查',{timeout:180000},async()=>{
  const design='---\nname: Seats\nspacing:\n  thin: 1px\n  base: 8px\n  middle: 8.75px\n  max: 10px\n---\n# Seats'
  const {id}=await post('create',{...brief,title:'阅读时切换日期',design})
  const {made:[run]}=await post('design',{id,agent:'claude',concepts:['预约大字日期栏']})
  const count=calls().length
  await post('reading',{id,run,size:'390x844'})
  const {withBrowser}=await import('../src/browser.ts')
  await withBrowser(async browser=>{
    const page=await browser.newPage({viewport:{width:360,height:820}})
    const errors:string[]=[]
    page.on('pageerror',e=>errors.push(e.message))
    page.setDefaultTimeout(50000)
    try {
      await page.goto(s.url)
      await page.locator('#records [data-id="'+id+'"]').click()
      await page.locator('#findings').getByRole('button',{name:'试算更宽的间距'}).first().press('Enter')
      const panel=page.locator('#findings .design-audit'),batch=panel.locator('.preview-all')
      const use=batch.getByRole('button',{name:/一起试用列间距 8.75px 和按钮内边距 1px/})
      await use.waitFor()
      assert.match(await batch.innerText(),/字号 200% · 8 个元素位移超过 12px，最大位移 77\.88px/)
      const menu=batch.getByRole('combobox',{name:'建议对照画面'})
      assert.match(await menu.inputValue(),/字号 200% · 可核对位移/)
      const show=batch.getByRole('button',{name:'对照建议'})
      await show.press('Enter')
      const proof=page.locator('#proof')
      await proof.waitFor()
      assert.match(await proof.locator('#proofTitle').innerText(),/字号 200%/)
      const [left,right]=await proof.locator('.proof-panes figcaption').allInnerTexts()
      assert.match(left,/左移 约 77.88px、下移 30px/)
      assert.match(right,/右移 约 5.63px/)
      assert.equal(await proof.locator('.shift-mark:visible').count(),2)
      assert.ok(await proof.evaluate(el=>el.scrollWidth<=el.clientWidth+1))
      await page.keyboard.press('Escape')
      await menu.selectOption({label:await menu.locator('option').filter({hasText:'原字号'}).innerText()})
      await show.press('Enter')
      await proof.waitFor()
      assert.equal(await proof.locator('.shift-mark').count(),0)
      await page.keyboard.press('Escape')
      await use.press('Enter')
      await batch.getByText(/已检查 2 组，未发现预览风险/).first().waitFor()
      assert.deepEqual(errors,[])
    } finally {await page.close()}
  })
  assert.equal((await state(id)).selected.runs.length,1)
  assert.equal(calls().length,count)
})

test('七个日期累计右移 12.03125px 时不能推荐单改列距，风险和对照都显示 12.03px',{timeout:120000},async()=>{
  const design='---\nname: Week\nspacing:\n  thin: 1px\n  base: 8px\n  middle: 8.75px\n  max: 9.72px\n---\n# Week'
  const {id}=await post('create',{...brief,title:'日期栏位移临界值',design})
  const {made:[run]}=await post('design',{id,agent:'claude',concepts:['临界场次样例']})
  const {designAudit}=(await state(id)).selected.runs[0]
  const index=designAudit.rows.findIndex((r:any)=>r.gapRisk)
  assert.equal(designAudit.rows[index].gapProbe,'9.72px')
  const picks=[{index,value:'9.72px'}]
  const events=await numberTrial({id,run,sizes:[],picks,probe:true,capture:true})
  assert.match(events[0].warnings.join(''),/1 个元素位移超过 12px，最大位移 12\.03px/)
  const {captures,buttonSwap}=events.at(-1)
  assert.equal(buttonSwap?.joint,true)
  const [pad,gap]=buttonSwap.changes
  assert.equal(gap.value,'8.75px')
  assert.equal(pad.buttonSubset,'1,3,5')
  const {trial,size}=captures.options.find((o:any)=>o.hasShift)
  const proof=await post('previewDesign',{id,run,picks,size,trial,snapshot:captures.token})
  assert.deepEqual(proof.shift.points.map((p:any)=>p.dx),[12.03125,11.25])
  const checked=await post('previewDesign',{id,run,picks:[gap,pad]})
  assert.deepEqual(checked.warnings,[])
})

test('整组通过后仍可对照少改按钮的方案，手选、试用和撤销均保留用户选择',{timeout:150000},async()=>{
  const design='---\nname: Week\nspacing:\n  thin: 1px\n  small: 2px\n  regular: 4px\n  max: 8px\n---\n# Week'
  const {id}=await post('create',{...brief,title:'预约到馆日期',design})
  const {made:[run]}=await post('design',{id,agent:'claude',concepts:['七日预约样例']})
  const count=calls().length,sizes=['320x740','360x740']
  await post('fit',{id,run,sizes})
  const {designAudit}=(await state(id)).selected.runs[0]
  const index=designAudit.rows.findIndex((r:any)=>r.buttonFor!==undefined && r.gapProbe)
  const pick={index,value:'2px',buttonScope:'0,1,2,4,5'}
  const fewer={...pick,buttonSubset:'1,4,5'}
  const trial=async(probe:boolean)=>numberTrial({id,run,picks:[pick],sizes,probe,capture:true})
  const manual=await trial(false)
  assert.equal(manual.at(-1).fewerButtons,undefined)
  assert.equal(manual.some(x=>x.testingFewer),false)
  const auto=await trial(true)
  assert.deepEqual(auto.filter(x=>x.size!==undefined).map(x=>x.warnings),[[],[],[]])
  assert.deepEqual(auto.at(-1).fewerButtons,{pick:fewer,fullShift:10,partialShift:6})
  assert.equal(auto.filter(x=>x.testingFewer).length,1)
  assert.equal(auto.at(-1).captures.options.length,3)
  const {withBrowser}=await import('../src/browser.ts')
  await withBrowser(async browser=>{
    const page=await browser.newPage({viewport:{width:360,height:820}})
    const errors:string[]=[],requests:any[]=[]
    page.on('pageerror',e=>errors.push(e.message))
    page.on('request',r=>{if(r.url().endsWith('/api/previewAll')) requests.push(r.postDataJSON())})
    page.setDefaultTimeout(45000)
    try {
      await page.goto(s.url)
      await page.locator('#records [data-id="'+id+'"]').click()
      const panel=page.locator('#findings .design-audit'),batch=panel.locator('.preview-all')
      await page.locator('#fits').getByRole('button',{name:'试算按钮内边距'}).first().press('Enter')
      const use=batch.getByRole('button',{name:'试用按钮内边距（左右） 2px（仅 3 个按钮）',exact:true})
      await use.waitFor()
      assert.ok(await batch.getByRole('button',{name:'试用按钮内边距（左右） 2px',exact:true}).isVisible())
      assert.match(await batch.innerText(),/按钮最大位移 10px → 6px/)
      const menu=panel.getByRole('combobox',{name:'按钮内边距（左右）的目标值'})
      assert.equal(await menu.inputValue(),'')
      await batch.getByRole('combobox',{name:'建议对照画面'}).selectOption({index:2})
      await batch.getByRole('button',{name:'对照按钮调整'}).press('Enter')
      const proof=page.locator('#proof')
      await proof.waitFor()
      assert.match(await proof.innerText(),/360×740/)
      const [left,right]=await proof.locator('.proof-panes figcaption').allInnerTexts()
      assert.match(left,/本组较原稿最大位移 10px/)
      assert.match(right,/本组较原稿最大位移 6px/)
      assert.equal(await proof.locator('.button-marks').first().locator('span').count(),5)
      assert.equal(await proof.locator('.button-marks').last().locator('span').count(),3)
      await page.keyboard.press('Escape')
      assert.equal(await menu.inputValue(),'')
      assert.ok(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1))
      await use.press('Enter')
      await batch.getByText(/已检查 3 个画面，未发现预览风险/).waitFor()
      assert.deepEqual(requests[1].picks,[fewer])
      assert.equal(await menu.inputValue(),'subset')
      assert.equal(await batch.getByRole('button',{name:'对照按钮调整'}).count(),0)
      await panel.getByRole('button',{name:'撤销试用'}).press('Enter')
      assert.equal(await menu.inputValue(),'')
      assert.ok(await panel.getByRole('button',{name:'修正并复查'}).isDisabled())
      assert.deepEqual(errors,[])
    } finally {await page.close()}
  })
  assert.equal((await state(id)).selected.runs.length,1)
  assert.equal(calls().length,count)
})

test('时长按钮总增量相同时可选少改两个，窄屏改为靠左后交替加宽，只保留通过的对照',{timeout:90000},async()=>{
  const design='---\nname: Visit\nspacing:\n  thin: 1px\n  small: 2px\n  max: 8px\n---\n# Visit'
  const {id}=await post('create',{...brief,title:'时长',design})
  const {made:[run]}=await post('design',{id,agent:'claude',concepts:['时长居中样例']})
  const {designAudit}=(await state(id)).selected.runs[0]
  const index=designAudit.rows.findIndex((r:any)=>r.buttonFor!==undefined && r.gapProbe)
  const pick={index,value:'1px',buttonScope:'0,1,2,3'}
  const partial={...pick,value:'2px',buttonSubset:'1,2'}
  const trial=(sizes:string[])=>numberTrial({id,run,picks:[pick],sizes,probe:true,capture:true})
  const centered=await trial([])
  assert.deepEqual(centered.at(-1).fewerButtons,{pick:partial,fullShift:4,partialShift:4})
  const sizes=['320x740']
  await post('fit',{id,run,sizes})
  const narrow=await trial(sizes)
  assert.deepEqual(narrow.filter(x=>x.size!==undefined).map(x=>x.warnings),[[],[]])
  assert.deepEqual(narrow.find(x=>x.testingFewer)?.testingFewer,partial)
  const result=narrow.at(-1)
  assert.equal(result.complete,true)
  const even={...partial,buttonSubset:'1,3'}
  assert.deepEqual(narrow.flatMap(x=>x.testingFewer?[x.testingFewer]:[]),[partial,even])
  assert.deepEqual(result.fewerButtons,{pick:even,fullShift:6,partialShift:4,alternating:true})
  assert.deepEqual(result.buttonComparison.changes,[even])
  assert.deepEqual(result.captures.options.map((o:any)=>o.size),['',...sizes])
  for (const {size,trial} of result.captures.options) {
    const proof=await post('previewDesign',{id,run,picks:[pick],size,trial,snapshot:result.captures.token})
    assert.deepEqual(proof.marks.map((m:any)=>m.positions),[[1,2,3,4],[2,4]])
    assert.equal(proof.shift,undefined)
  }
  assert.equal(result.rejected,undefined)
  assert.equal((await state(id)).selected.runs.length,1)
  const manual=await numberTrial({id,run,picks:[even],sizes,probe:false,capture:true})
  assert.deepEqual(manual.filter(x=>x.size!==undefined).map(x=>x.warnings),[[],[]])
  assert.equal(manual.some(x=>x.testingFewer),false)
  assert.equal(manual.at(-1).fewerButtons,undefined)
})

for (const fixed of [false,true]) test(fixed?'中间按钮宽度固定时放弃只改中间，改两端仍能减少一处调整':
  '大字时长按钮改为靠左，建议汇总取各自最大位移，对照图按实测阅读模式分别取值',{timeout:100000},async()=>{
  const design='---\nname: Visit\nspacing:\n  thin: 1px\n  max: 8px\n---\n# Visit'
  const {id}=await post('create',{...brief,title:'时长',design})
  const {made:[run]}=await post('design',{id,agent:'claude',concepts:[fixed?'时长中间固定':'时长大字靠左']})
  if (!fixed) await post('reading',{id,run,size:'390x844'})
  const {designAudit,reading}=(await state(id)).selected.runs[0]
  const index=designAudit.rows.findIndex((r:any)=>r.buttonFor!==undefined && r.gapProbe)
  const pick={index,value:'1px',buttonScope:'0,1,2'},partial={...pick,buttonSubset:'1'}
  const sizes=fixed?[]:['reading/390x844-light-p1/'+reading.checkedAt]
  const events=await numberTrial({id,run,picks:[pick],sizes,probe:true,capture:true})
  assert.deepEqual(events.find(x=>x.testingFewer)?.testingFewer,partial,JSON.stringify(events.map(x=>x.warnings)))
  const outcome=events.at(-1)
  assert.equal(outcome.complete,true)
  if (fixed) {
    const ends={...pick,buttonSubset:'0,2'}
    assert.deepEqual(outcome.fewerButtons,{pick:ends,fullShift:2,partialShift:2,alternating:true})
    // 固定宽度的按钮文字仍居中，两种通过方案的截图完全相同。
    assert.equal(outcome.buttonComparison,undefined)
    assert.equal(outcome.captures.options,undefined)
    const verified=await post('previewDesign',{id,run,picks:[ends]})
    assert.deepEqual(verified.warnings,[])
    assert.equal(outcome.rejected,undefined)
    const check=await post('previewDesign',{id,run,picks:[partial]})
    assert.match(check.warnings.join(''),/误触/)
    return
  }
  assert.deepEqual(outcome.fewerButtons,{pick:partial,fullShift:4,partialShift:2})
  const byTrial=new Map(outcome.buttonComparison.shifts.map((x:any)=>[x.trial,[x.full,x.partial]]))
  assert.deepEqual(outcome.captures.options.map((x:any)=>[x.mode,byTrial.get(x.trial)]),
    [['normal',[3,1]],['normal',[3,1]],['large',[4,2]],['spacing',[3,1]]])
})

test('手机上把常用时长提到前面，局部调整会推远计费链接，优先整组并能对照两种通过的方案',{timeout:150000},async()=>{
  const design='---\nname: Visit\nspacing:\n  thin: 1px\n  small: 2px\n  max: 8px\n---\n# Visit'
  const {id}=await post('create',{...brief,title:'自习室预约',design})
  const {made:[run]}=await post('design',{id,agent:'claude',concepts:['常用时长优先']})
  const count=calls().length,sizes=['320x740','360x740']
  await post('fit',{id,run,sizes})
  const {designAudit}=(await state(id)).selected.runs[0]
  const index=designAudit.rows.findIndex((r:any)=>r.buttonFor!==undefined && r.gapProbe)
  const picks=[{index,value:'1px',buttonScope:'0,1,2,3'}]
  const events=await numberTrial({id,run,picks,sizes,probe:true,capture:true})
  const {fewerButtons,captures}=events.at(-1)
  assert.deepEqual(events.filter(x=>x.size!==undefined).map(x=>x.warnings),[[],[],[]])
  assert.deepEqual(events.flatMap(x=>x.testingFewer?[x.testingFewer.buttonSubset]:[]),['1,2','1,3','0,2'])
  assert.equal(fewerButtons.pick.buttonSubset,'1,2')
  assert.equal(fewerButtons.preserved,undefined)
  assert.equal(fewerButtons.fullShift,4)
  assert.equal(fewerButtons.partialShift,4)
  assert.deepEqual(fewerButtons.neighbor,{size:sizes[0],mode:'normal',full:0,partial:4})
  assert.doesNotMatch(JSON.stringify(events),/计费规则|rates|nav >/i)
  assert.deepEqual(captures.options.filter((o:any)=>o.hasShift).map((o:any)=>o.size),[sizes[0]])
  for (const {size,trial} of captures.options) {
    const proof=await post('previewDesign',{id,run,picks,size,trial,snapshot:captures.token})
    if (size!==sizes[0]) {assert.equal(proof.shift,undefined);continue}
    assert.deepEqual(proof.marks[1].positions,[1,2])
    assert.equal(proof.shift.neighbor,true)
    assert.equal(proof.shift.limit,undefined)
    assert.deepEqual(proof.shift.points.map((p:any)=>[p.dx,p.dy,p.box.x]),[[0,0,41.25],[4,0,42.5]])
    assert.doesNotMatch(JSON.stringify(proof.shift),/path|selector|计费规则|rates|nav/)
  }
  const {withBrowser}=await import('../src/browser.ts')
  await withBrowser(async browser=>{
    const page=await browser.newPage({viewport:{width:360,height:840}})
    const errors:string[]=[],requests:any[]=[]
    page.on('pageerror',e=>errors.push(e.message))
    page.on('request',r=>{if(r.url().endsWith('/api/previewAll')) requests.push(r.postDataJSON())})
    page.setDefaultTimeout(45000)
    try {
      await page.goto(s.url)
      await page.locator('#records [data-id="'+id+'"]').click()
      await page.locator('#findings').getByRole('button',{name:'试算按钮内边距'}).first().press('Enter')
      const panel=page.locator('#findings .design-audit'),batch=panel.locator('.preview-all')
      const full=batch.getByRole('button',{name:'试用整组 4 个按钮（推荐）'})
      await full.waitFor()
      assert.ok(await batch.getByRole('button',{name:/仅 2 个按钮/}).isVisible())
      assert.match(await batch.innerText(),/320×740.*组外元素.*0px → 4px/)
      const menu=batch.getByRole('combobox',{name:'建议对照画面'})
      assert.match(await menu.inputValue(),/320×740/)
      const show=batch.getByRole('button',{name:'对照按钮调整'})
      await show.press('Enter')
      const proof=page.locator('#proof')
      await proof.waitFor()
      const [left,right]=await proof.locator('.proof-panes figcaption').allInnerTexts()
      assert.match(left,/整组调整/)
      assert.match(left,/与原稿同位置/)
      assert.match(right,/局部调整.*右移 4px/s)
      assert.doesNotMatch(await proof.innerText(),/超限|上限|建议方案/)
      assert.equal(await proof.locator('.shift-mark:visible').count(),2)
      await proof.getByRole('checkbox',{name:'标出位移增加的组外元素'}).press('Space')
      assert.equal(await proof.locator('.shift-mark:visible').count(),0)
      assert.equal(await proof.locator('.button-marks span:visible').count(),6)
      assert.ok(await proof.evaluate(el=>el.scrollWidth<=el.clientWidth+1))
      await page.keyboard.press('Escape')
      await menu.selectOption({index:0})
      await show.press('Enter')
      await proof.waitFor()
      assert.equal(await proof.locator('.shift-mark').count(),0)
      await page.keyboard.press('Escape')
      await full.press('Enter')
      await batch.getByText(/已检查 3 个画面，未发现预览风险/).waitFor()
      assert.deepEqual(requests[1].picks,picks)
      assert.equal(await batch.getByRole('button',{name:'对照按钮调整'}).count(),0)
      assert.deepEqual(errors,[])
    } finally {await page.close()}
  })
  assert.equal((await state(id)).selected.runs.length,1)
  assert.equal(calls().length,count)
})

test('仅放大字号时交替调整能保留链接原位，标记跟随阅读模式，手选不复用试算结果',{timeout:110000},async()=>{
  const design='---\nname: Visit\nspacing:\n  thin: 1px\n  small: 2px\n  max: 8px\n---\n# Visit'
  const {id}=await post('create',{...brief,title:'自习室预约',design})
  const {made:[run]}=await post('design',{id,agent:'claude',concepts:['大字时长优先']})
  await post('reading',{id,run,size:'390x844'})
  const {designAudit,reading}=(await state(id)).selected.runs[0]
  const index=designAudit.rows.findIndex((r:any)=>r.buttonFor!==undefined && r.gapProbe)
  const size='reading/390x844-light-p1/'+reading.checkedAt
  const picks=[{index,value:'1px',buttonScope:'0,1,2,3'}]
  const input={id,run,picks,sizes:[size],capture:true}
  const events=await numberTrial({...input,probe:true})
  const {fewerButtons,captures}=events.at(-1)
  assert.equal(fewerButtons?.neighbor,undefined)
  assert.equal(fewerButtons?.pick.buttonSubset,'1,3')
  assert.deepEqual(fewerButtons?.preserved,{size,mode:'large',full:0,previous:4,partial:0},JSON.stringify(events.map(x=>x.warnings)))
  const shifted=captures.options.filter((o:any)=>o.hasShift)
  assert.deepEqual(shifted.map((o:any)=>[o.size,o.mode]),[[size,'large']])
  const request={id,run,picks,size,mode:'large',trial:shifted[0].trial,snapshot:captures.token}
  const proof=await post('previewDesign',request)
  assert.equal(proof.shift.neighbor,true)
  assert.equal(proof.shift.preserved,true)
  assert.deepEqual(proof.shift.points.map((p:any)=>p.dx),[0,0])
  assert.deepEqual(proof.marks[1].positions,[1,4])
  assert.equal((await send('previewDesign',{...request,mode:'normal'})).status,400)
  const manual=(await numberTrial(input)).at(-1)
  assert.equal(manual.fewerButtons,undefined)
  assert.equal(manual.buttonComparison,undefined)
  assert.equal((await send('previewDesign',request)).status,400)
})

test('时长选择在两张窄屏上顺序相反，试完两个交替范围都不能兼顾时不残留局部对照',{timeout:150000},async()=>{
  const design='---\nname: Visit\nspacing:\n  thin: 1px\n  small: 2px\n  max: 8px\n---\n# Visit'
  const {id}=await post('create',{...brief,title:'时长选择',design})
  const {made:[run]}=await post('design',{id,agent:'claude',concepts:['时长倒序样例']})
  const {designAudit}=(await state(id)).selected.runs[0]
  const index=designAudit.rows.findIndex((r:any)=>r.buttonFor!==undefined && r.gapProbe)
  const picks=[{index,value:'1px',buttonScope:'0,1,2,3'}]
  const trial=async(sizes:string[])=>{
    await post('fit',{id,run,sizes})
    const events=await numberTrial({id,run,picks,sizes,probe:true,capture:true})
    assert.deepEqual(events.flatMap(x=>x.testingFewer?[x.testingFewer.buttonSubset]:[]),['1,2','1,3','0,2'])
    assert.equal(events.at(-1).complete,true)
    return events.at(-1)
  }
  const first=await trial(['320x740'])
  assert.deepEqual(first.fewerButtons,{pick:{...picks[0],value:'2px',buttonSubset:'0,2'},fullShift:6,partialShift:4,alternating:true})
  for (const {size,trial} of first.captures.options) {
    const proof=await post('previewDesign',{id,run,picks,size,trial,snapshot:first.captures.token})
    assert.deepEqual(proof.marks[1].positions,size?[2,4]:[1,3])
  }
  const both=await trial(['320x740','340x740'])
  assert.equal(both.fewerButtons,undefined)
  assert.equal(both.buttonComparison,undefined)
  assert.equal(both.captures.options,undefined)
  assert.equal(both.rejected,undefined)
  assert.equal((await state(id)).selected.runs.length,1)
})

test('试用交替加宽默认对照位移减少的窄屏，另存时只修改第 2 和第 4 个时长按钮',{timeout:160000},async()=>{
  const design='---\nname: Visit\nspacing:\n  thin: 1px\n  small: 2px\n  max: 8px\n---\n# Visit'
  const {id}=await post('create',{...brief,title:'自习室预约',design})
  const {made:[run]}=await post('design',{id,agent:'claude',concepts:['时长居中样例']})
  const count=calls().length,sizes=['320x740']
  await post('fit',{id,run,sizes})
  const {withBrowser}=await import('../src/browser.ts')
  await withBrowser(async browser=>{
    const page=await browser.newPage({viewport:{width:360,height:840}})
    const errors:string[]=[]
    page.on('pageerror',e=>errors.push(e.message))
    page.setDefaultTimeout(45000)
    try {
      await page.goto(s.url)
      await page.locator('#records [data-id="'+id+'"]').click()
      const panel=page.locator('#findings .design-audit'),batch=panel.locator('.preview-all')
      await page.locator('#findings').getByRole('button',{name:'试算按钮内边距'}).first().press('Enter')
      const use=batch.getByRole('button',{name:'试用按钮内边距（左右） 2px（仅 2 个按钮）',exact:true})
      await use.waitFor()
      assert.match(await batch.innerText(),/交替调整.*按钮最大位移 6px → 4px/)
      assert.match(await batch.getByRole('combobox',{name:'建议对照画面'}).inputValue(),/320×740/)
      await batch.getByRole('button',{name:'对照按钮调整'}).press('Enter')
      const proof=page.locator('#proof')
      await proof.waitFor()
      assert.match(await proof.innerText(),/320×740/)
      assert.match(await proof.innerText(),/从左起调整第 2、4 个/)
      assert.equal(await proof.locator('.button-marks span:visible').count(),6)
      await proof.locator('.proof-panes img').evaluateAll(imgs=>Promise.all(imgs.map(i=>(i as HTMLImageElement).decode())))
      // 组内按钮很少时也保留顶部的标题和单位，不把标题裁掉一半。
      const frames=await proof.locator('.proof-panes figure').evaluateAll(panes=>panes.map(pane=>{
        const img=pane.querySelector('img')!,box=img.getBoundingClientRect()
        const left=Array.from(pane.querySelectorAll('.button-marks span'),bar=>
          Math.round((bar.getBoundingClientRect().left-box.left)*320/box.width))
        return {top:(img.parentElement!.getBoundingClientRect().top-box.top)*320/box.width,left}
      }))
      assert.ok(frames.every(frame=>frame.top<=12))
      assert.deepEqual(frames.map(frame=>frame.left),[[12,36,60,84],[34,82]])
      assert.ok(await proof.evaluate(el=>el.scrollWidth<=el.clientWidth+1))
      await page.keyboard.press('Escape')
      await use.press('Enter')
      await batch.getByText(/已检查 2 个画面，未发现预览风险/).waitFor()
      assert.match(await panel.innerText(),/已选 2 处/)
      await panel.getByRole('button',{name:'修正并复查'}).press('Enter')
      await panel.locator('.saved-gaps').waitFor()
      const next=(await state(id)).selected.runs.find((r:any)=>r.parent===run)
      assert.equal(loadRun(id,next.id).designRepair?.count,2)
      // 另开页面核对另存结果，保留工具页面完成保存后的异步刷新。
      const saved=await browser.newPage()
      try {
        await saved.setContent(readFileSync(join(runDir(id,next.id),'candidate.html'),'utf8'))
        for (const width of [390,320]) {
          await saved.setViewportSize({width,height:740})
          const values=await saved.locator('nav button').evaluateAll(nodes=>nodes.map(x=>getComputedStyle(x).paddingLeft))
          assert.deepEqual(values,['0px','2px','0px','2px'])
        }
      } finally {await saved.close()}
      assert.deepEqual(errors,[])
    } finally {await page.close()}
  })
  assert.equal(calls().length,count)
})

test('窄屏只调整两个时长且计费链接留在原位，对照、试用和保存都采用复核后的同一组按钮',{timeout:150000},async()=>{
  const design='---\nname: Visit\nspacing:\n  thin: 1px\n  small: 2px\n  max: 8px\n---\n# Visit'
  const {id}=await post('create',{...brief,title:'自习室预约',design})
  const {made:[run]}=await post('design',{id,agent:'claude',concepts:['常用时长优先']})
  const count=calls().length,sizes=['320x740']
  await post('fit',{id,run,sizes})
  const {designAudit}=(await state(id)).selected.runs[0]
  const index=designAudit.rows.findIndex((r:any)=>r.buttonFor!==undefined && r.gapProbe)
  const picks=[{index,value:'1px',buttonScope:'0,1,2,3'}]
  const chosen={...picks[0],value:'2px',buttonSubset:'1,3'}
  const events=await numberTrial({id,run,picks,sizes,probe:true,capture:false})
  assert.deepEqual(events.flatMap(x=>x.testingFewer?[x.testingFewer.buttonSubset]:[]),['1,2','1,3'])
  const {fewerButtons,captures}=events.at(-1)
  assert.equal(captures,undefined)
  assert.deepEqual(fewerButtons,{pick:chosen,fullShift:4,partialShift:4,alternating:true,
    preserved:{size:sizes[0],mode:'normal',full:0,previous:4,partial:0}})
  assert.doesNotMatch(JSON.stringify(events),/计费规则|rates|nav >|selector|recheck/i)
  const {withBrowser}=await import('../src/browser.ts')
  await withBrowser(async browser=>{
    const page=await browser.newPage({viewport:{width:360,height:840}})
    const requests:any[]=[],errors:string[]=[]
    page.on('pageerror',e=>errors.push(e.message))
    page.on('request',r=>{if(r.url().endsWith('/api/previewAll')) requests.push(r.postDataJSON())})
    page.setDefaultTimeout(45000)
    try {
      await page.goto(s.url)
      await page.locator('#records [data-id="'+id+'"]').click()
      await page.locator('#findings').getByRole('button',{name:'试算按钮内边距'}).first().press('Enter')
      const panel=page.locator('#findings .design-audit'),batch=panel.locator('.preview-all')
      const use=batch.getByRole('button',{name:'试用按钮内边距（左右） 2px（仅 2 个按钮）',exact:true})
      await use.waitFor()
      assert.match(await batch.innerText(),/推荐只改这 4 个按钮中的 2 个/)
      assert.match(await batch.innerText(),/320×740.*组外元素移动了 4px.*留在原位/)
      assert.doesNotMatch(await batch.innerText(),/建议保留整组/)
      const menu=batch.getByRole('combobox',{name:'建议对照画面'})
      assert.match(await menu.inputValue(),/320×740/)
      const show=batch.getByRole('button',{name:'对照按钮调整'})
      await show.press('Enter')
      const proof=page.locator('#proof')
      await proof.waitFor()
      const [left,right]=await proof.locator('.proof-panes figcaption').allInnerTexts()
      assert.match(left,/整组调整.*与原稿同位置/s)
      assert.match(right,/交替调整（推荐）.*从左起调整第 1、4 个.*与原稿同位置/s)
      assert.match(await proof.innerText(),/先前试算时.*4px/)
      assert.doesNotMatch(await proof.innerText(),/超限|位移增加/)
      assert.ok(await proof.evaluate(el=>el.scrollWidth<=el.clientWidth+1))
      assert.equal(await proof.locator('.shift-mark:visible').count(),2)
      await proof.getByRole('checkbox',{name:'标出复核的组外元素'}).press('Space')
      assert.equal(await proof.locator('.shift-mark:visible').count(),0)
      await page.keyboard.press('Escape')
      await menu.selectOption({index:0})
      await show.press('Enter')
      await proof.waitFor()
      assert.match(await proof.innerText(),/从左起调整第 2、4 个/)
      assert.doesNotMatch(await proof.innerText(),/先前试算/)
      assert.equal(await proof.locator('.shift-mark').count(),0)
      await page.keyboard.press('Escape')
      await use.press('Enter')
      await batch.getByText(/已检查 2 个画面，未发现预览风险/).waitFor()
      assert.deepEqual(requests[1].picks,[chosen])
      await panel.getByRole('button',{name:'修正并复查'}).press('Enter')
      await panel.locator('.saved-gaps').waitFor()
      const next=(await state(id)).selected.runs.find((r:any)=>r.parent===run)
      assert.equal(loadRun(id,next.id).designRepair?.count,2)
      const saved=await browser.newPage({viewport:{width:320,height:740}})
      try {
        const fees=()=>saved.locator('nav a').evaluate(link=>link.getBoundingClientRect().x)
        await saved.setContent(favorites)
        const x=await fees()
        await saved.setContent(readFileSync(join(runDir(id,next.id),'candidate.html'),'utf8'))
        assert.equal(await fees(),x)
        const padding=await saved.locator('nav button').evaluateAll(buttons=>buttons.map(b=>getComputedStyle(b).paddingLeft))
        assert.deepEqual(padding,['0px','2px','0px','2px'])
      } finally {await saved.close()}
      assert.deepEqual(errors,[])
    } finally {await page.close()}
  })
  assert.equal(calls().length,count)
})

const tiedDesign='---\nname: Pickup\ntypography:\n  body:\n    fontSize: 16px\n  heading:\n    fontSize: 18px\n---\n# Pickup'

test('等距字号主动复核两档，主画面都通过，加入深色大字只推荐不裁切的一档',{timeout:120000},async()=>{
  const {id}=await post('create',{...brief,title:'书店取书码',design:tiedDesign})
  const {made:[run]}=await post('design',{id,agent:'claude',concepts:['等距取书码']})
  const count=calls().length
  const rows=loadRun(id,run).designAudit!.rows
  const index=rows.findIndex(r=>r.actual==='17px' && r.label==='字号')
  assert.deepEqual(rows[index].fontProbe,['18px','16px'])
  assert.equal(rows[index].recommendation,undefined)
  const picks=[{index,value:'18px'}],pick={index,value:'16px'}
  const input={id,run,picks,capture:true,sizes:[]}
  for (const args of [{...input,probe:false},{...input,probe:true,probeIndices:[]},{...input,picks:[pick],probe:true}]) {
    const manual=await numberTrial(args)
    assert.equal(manual.at(-1).fontComparison,undefined)
    assert.ok(!manual.some(x=>x.testing))
  }
  const main=await numberTrial({...input,probe:true})
  assert.deepEqual(main[0].warnings,[])
  assert.deepEqual(main.at(-1).fontComparison,{pick})
  assert.equal(main.at(-1).captures.options[0].kind,'font')
  await post('reading',{id,run,size:'320x740',dark:true})
  const {reading}=(await state(id)).selected.runs[0]
  const size='reading/320x740-dark-p1/'+reading.checkedAt
  const all=await numberTrial({...input,probe:true,sizes:[size]})
  assert.match(all[1].warnings.join(),/字号 200%.*裁切/)
  const {fontComparison,captures,dimensions}=all.at(-1)
  assert.deepEqual(fontComparison,{pick,risk:{size,mode:'large'}})
  assert.deepEqual(dimensions,{tried:1,choices:[pick]})
  assert.deepEqual(captures.options.map((o:any)=>[o.size,o.mode]),[['','normal'],[size,'normal'],[size,'large'],[size,'spacing']])
  const trial=captures.options.find((o:any)=>o.mode==='large').trial
  const q={id,run,picks,size,mode:'large',snapshot:captures.token}
  const pair=await post('previewDesign',{...q,trial})
  assert.equal(pair.kind,'font')
  assert.equal(pair.before,(await post('previewDesign',q)).png)
  assert.notEqual(pair.before,pair.png)
  assert.equal((await send('previewDesign',{...q,trial,mode:'normal'})).status,400)
  assert.equal((await send('previewDesign',{...q,trial,picks:[pick]})).status,400)
  assert.equal(pair.png,(await post('previewDesign',{id,run,picks:[pick],size,mode:'large'})).png)
  assert.equal((await state(id)).selected.runs.length,1)
  assert.equal(calls().length,count)
})

test('等距字号的大档通过时也检查小档的对比度，失败的字号只供核对',{timeout:60000},async()=>{
  const design=tiedDesign.replace('16px','22px').replace('18px','24px')
  const {id}=await post('create',{...brief,title:'浅色码',design})
  const {made:[run]}=await post('design',{id,agent:'claude',concepts:['等距浅色码']})
  const index=loadRun(id,run).designAudit!.rows.findIndex(r=>r.actual==='23px' && r.label==='字号')
  const picks=[{index,value:'24px'}]
  const main=await numberTrial({id,run,picks,sizes:[],probe:true,capture:true})
  assert.deepEqual(main[0].warnings,[])
  const {fontComparison,captures,rejected}=main.at(-1)
  assert.equal(fontComparison,undefined)
  assert.equal(captures.options,undefined)
  assert.deepEqual(rejected[0].changes,[{index,value:'22px'}])
  assert.match(rejected[0].reason,/低于 4\.5/)
  const failed=await post('previewDesign',{id,run,picks,snapshot:captures.token,trial:rejected[0].trial})
  assert.equal(failed.kind,undefined)
})

for (const reading of [false,true]) test(reading?'等距字号对照默认打开深色大字裁切，试用较小档后保存完整取书码':
  '等距字号两档通过时均可试用，键盘对照不填值，撤销恢复留空且手选清除旧建议',{timeout:140000},async()=>{
  const {id}=await post('create',{...brief,title:'取书码',design:tiedDesign})
  const {made:[run]}=await post('design',{id,agent:'claude',concepts:['等距取书码']})
  if (reading) await post('reading',{id,run,size:'320x740',dark:true})
  const count=calls().length
  const {withBrowser}=await import('../src/browser.ts')
  await withBrowser(async browser=>{
    const page=await browser.newPage({viewport:{width:360,height:830}})
    const errors:string[]=[],requests:any[]=[]
    page.on('pageerror',e=>errors.push(e.message))
    page.on('request',r=>{if(r.url().endsWith('/api/previewAll')) requests.push(r.postDataJSON())})
    page.setDefaultTimeout(45000)
    try {
      await page.goto(s.url)
      await page.locator('#records [data-id="'+id+'"]').click()
      const panel=page.locator('#findings .design-audit').first()
      await panel.locator(':scope > summary').click()
      const box=panel.getByRole('checkbox',{name:/修正字号/})
      assert.match(await box.getAttribute('aria-description') ?? '',/16px 和 18px/)
      await box.check()
      const menu=panel.getByRole('combobox',{name:'字号的目标值'})
      const save=panel.getByRole('button',{name:'修正并复查'})
      assert.equal(await menu.inputValue(),'')
      assert.ok(await save.isDisabled())
      const batch=panel.locator('.preview-all'),start=batch.getByRole('button',{name:'试算两个字号',exact:true})
      await start.press('Enter')
      const show=batch.getByRole('button',{name:'对照两个字号'})
      await show.waitFor()
      assert.equal(requests[0].picks[0].value,'18px')
      assert.deepEqual(requests[0].probeIndices,[requests[0].picks[0].index])
      const large=batch.getByRole('button',{name:'试用字号 18px',exact:true})
      const small=batch.getByRole('button',{name:'试用字号 16px',exact:true})
      assert.equal(await large.count(),reading?0:1)
      assert.ok(await small.isVisible())
      assert.ok(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1))
      await show.press('Enter')
      const proof=page.locator('#proof')
      await proof.waitFor()
      const [left,right]=await proof.locator('.proof-panes figcaption').allInnerTexts()
      assert.match(left,/较大字号.*字号 18px/s)
      assert.match(right,/较小字号.*字号 16px/s)
      assert.ok(await proof.evaluate(el=>el.scrollWidth<=el.clientWidth+1))
      if (reading) {
        assert.match(await proof.locator('#proofTitle').innerText(),/320×740 深色.*字号 200%/)
        assert.match(await batch.innerText(),/字号 200%.*裁切/)
        assert.match(left,/未通过/)
        assert.match(right,/推荐/)
      } else {
        assert.doesNotMatch(left+right,/未通过|推荐/)
        assert.match(await batch.innerText(),/两个字号都通过/)
      }
      await page.keyboard.press('Escape')
      assert.equal(await menu.inputValue(),'')
      assert.ok(await save.isDisabled())
      await (reading?small:large).press('Enter')
      await batch.getByText(/已检查 .*未发现预览风险/).waitFor()
      assert.equal(await menu.inputValue(),reading?'16px':'18px')
      assert.equal(await show.count(),0)
      assert.equal(requests[1].probe,undefined)
      if (reading) {
        await save.press('Enter')
        await panel.getByText(/复查待核对项 1 → 0/).waitFor()
        const next=(await state(id)).selected.runs.find((r:any)=>r.parent===run)
        assert.equal(next.designAudit.review,0)
        await post('reading',{id,run:next.id,size:'320x740',dark:true})
        const checked=(await state(id)).selected.runs.find((r:any)=>r.id===next.id)
        const largeReading=checked.reading.tests.find((x:any)=>x.mode==='large')
        assert.ok(largeReading && !largeReading.findings.some((f:any)=>f.rule.includes('clip')))
      } else {
        await panel.getByRole('button',{name:'撤销试用'}).press('Enter')
        await start.waitFor()
        assert.equal(await menu.inputValue(),'')
        assert.ok(await save.isDisabled())
        await menu.selectOption('16px')
        assert.equal(await start.count(),0)
        assert.equal(await show.count(),0)
        assert.ok(await save.isEnabled())
        assert.equal((await state(id)).selected.runs.length,1)
      }
      assert.deepEqual(errors,[])
    } finally {await page.close()}
  })
  assert.equal(calls().length,count)
})

const bookingTypeSpec=tiedDesign.replace('---\n# Pickup','  title:\n    fontSize: 20px\nrounded:\n  sm: 8px\n  md: 12px\n---\n# Pickup')

test('多组等距字号保留原字号差，窄屏大字不把标题压到与正文同档，沿用手选圆角',{timeout:160000},async()=>{
  const {id}=await post('create',{...brief,title:'预约凭证',design:bookingTypeSpec})
  const {made:[run]}=await post('design',{id,agent:'claude',concepts:['凭证字号配对']})
  const count=calls().length,rows=loadRun(id,run).designAudit!.rows
  const title=rows.findIndex(r=>r.actual==='19px' && r.label==='字号')
  const body=rows.findIndex(r=>r.actual==='17px' && r.label==='字号')
  const corner={index:rows.findIndex(r=>r.label==='圆角'),value:'8px'}
  assert.deepEqual(rows[title].fontProbe,['20px','18px'])
  assert.deepEqual(rows[body].fontProbe,['18px','16px'])
  const picks=[{index:body,value:'18px'},corner,{index:title,value:'20px'}]
  const changes=[{index:title,value:'18px'},{index:body,value:'16px'}]
  const input={id,run,picks,probe:true,capture:true,probeIndices:[body,title]}
  await post('reading',{id,run,size:'320x740',dark:true})
  const size='reading/320x740-dark-p1/'+(await state(id)).selected.runs[0].reading.checkedAt
  const all=await numberTrial({...input,sizes:[size]})
  assert.deepEqual(all[0].warnings,[])
  assert.match(all[1].warnings.join(),/字号 200%.*裁切/)
  const {fontComparison,captures,dimensions}=all.at(-1)
  assert.deepEqual(fontComparison,{changes,risk:{size,mode:'large'}},JSON.stringify(dimensions))
  assert.equal(dimensions,undefined)
  assert.deepEqual(all.filter(x=>x.testingPair).map(x=>x.testingPair),[changes])
  const {trial}=captures.options.find((o:any)=>o.mode==='large')
  const q={id,run,picks,size,mode:'large'}
  const pair=await post('previewDesign',{...q,trial,snapshot:captures.token})
  assert.equal(pair.kind,'font')
  assert.equal(pair.png,(await post('previewDesign',{...q,picks:[...changes,corner]})).png)
  assert.notEqual(pair.png,pair.before)
  const manual=await numberTrial({...input,sizes:[size],probeIndices:[]})
  assert.equal(manual.at(-1).fontComparison,undefined)
  const missing=join(runDir(id,run),'reading','large.png')
  rmSync(missing)
  const incomplete=await numberTrial({...input,sizes:[size]})
  assert.equal(incomplete.at(-1).complete,false)
  assert.equal(incomplete.at(-1).fontComparison,undefined)
  assert.equal(incomplete.at(-1).captures,undefined)
  assert.ok(!incomplete.some(x=>x.testing || x.testingPair))
  assert.equal((await state(id)).selected.runs.length,1)
  assert.equal(calls().length,count)
})

for (const reading of [false,true]) test(reading?'预约凭证字号组合默认对照裁切的画面，试用并另存时保留手选圆角':
  '预约凭证字号组合均可用时保留两种搭配，键盘试用后能一起撤销',{timeout:165000},async()=>{
  const {id}=await post('create',{...brief,title:'预约凭证',design:bookingTypeSpec})
  const {made:[run]}=await post('design',{id,agent:'claude',concepts:['凭证字号配对']})
  if (reading) await post('reading',{id,run,size:'320x740',dark:true})
  const count=calls().length
  const {withBrowser}=await import('../src/browser.ts')
  await withBrowser(async browser=>{
    const page=await browser.newPage({viewport:{width:360,height:840}})
    const errors:string[]=[],requests:any[]=[]
    page.on('pageerror',e=>errors.push(e.message))
    page.on('request',r=>{if(r.url().endsWith('/api/previewAll')) requests.push(r.postDataJSON())})
    page.setDefaultTimeout(50000)
    try {
      await page.goto(s.url)
      await page.locator('#records [data-id="'+id+'"]').click()
      const panel=page.locator('#findings .design-audit').first()
      await panel.locator(':scope > summary').click()
      for (const name of [/修正字号，实测 17px/,/修正圆角，实测 11px/,/修正字号，实测 19px/])
        await panel.getByRole('checkbox',{name}).check()
      const title=panel.getByRole('combobox',{name:/字号的目标值.*19px/})
      const body=panel.getByRole('combobox',{name:/字号的目标值.*17px/})
      const radius=panel.getByRole('combobox',{name:'圆角的目标值'})
      await radius.selectOption('8px')
      const batch=panel.locator('.preview-all'),start=batch.getByRole('button',{name:'试算字号组合',exact:true})
      const save=panel.getByRole('button',{name:'修正并复查'})
      const values=()=>Promise.all([title,body,radius].map(x=>x.inputValue()))
      await start.press('Enter')
      const show=batch.getByRole('button',{name:'对照字号组合'})
      await show.waitFor()
      assert.match(await batch.innerText(),/保留了原来的字号差/)
      assert.deepEqual(await values(),['','','8px'])
      assert.equal(requests[0].probeIndices.length,2)
      assert.ok(await save.isDisabled())
      const first=batch.getByRole('button',{name:'试用字号（原值 19px） 20px、字号（原值 17px） 18px'})
      const second=batch.getByRole('button',{name:'试用字号（原值 19px） 18px、字号（原值 17px） 16px'})
      assert.equal(await first.count(),reading?0:1)
      assert.ok(await second.isVisible())
      assert.ok(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1))
      await show.press('Enter')
      const proof=page.locator('#proof')
      await proof.waitFor()
      assert.match(await proof.locator('#proofScope').innerText(),/各档字号/)
      const [left,right]=await proof.locator('.proof-panes figcaption').allInnerTexts()
      assert.match(left,/原值 19px） 20px.*原值 17px） 18px/s)
      assert.match(right,/原值 19px） 18px.*原值 17px） 16px/s)
      assert.doesNotMatch(left+right,/圆角/)
      assert.ok(await proof.evaluate(el=>el.scrollWidth<=el.clientWidth+1))
      if (reading) {
        assert.match(await proof.locator('#proofTitle').innerText(),/320×740 深色.*字号 200%/)
        assert.match(left,/未通过/)
        assert.match(right,/推荐/)
      } else assert.doesNotMatch(left+right,/未通过|推荐/)
      await page.keyboard.press('Escape')
      assert.deepEqual(await values(),['','','8px'])
      await second.press('Enter')
      await batch.getByText(/已检查 .*未发现预览风险/).waitFor()
      assert.deepEqual(await values(),['18px','16px','8px'])
      assert.equal(requests[1].probe,undefined)
      assert.equal(await show.count(),0)
      if (reading) {
        await save.press('Enter')
        await panel.getByText(/复查待核对项 3 → 0/).waitFor()
        const next=(await state(id)).selected.runs.find((r:any)=>r.parent===run)
        const saved=await browser.newPage({viewport:{width:320,height:740},colorScheme:'dark'})
        try {
          await saved.setContent(readFileSync(join(runDir(id,next.id),'candidate.html'),'utf8'))
          assert.deepEqual(await saved.evaluate(()=>['h1','p','main'].map(selector=>{
            const style=getComputedStyle(document.querySelector(selector)!)
            return selector==='main'?style.borderTopLeftRadius:style.fontSize
          })),['18px','16px','8px'])
          await saved.evaluate(()=>{
            for (const el of document.querySelectorAll<HTMLElement>('h1,p'))
              el.style.setProperty('font-size',parseFloat(getComputedStyle(el).fontSize)*2+'px','important')
          })
          assert.deepEqual(await saved.locator('h1').evaluate(el=>[getComputedStyle(el).fontSize,el.scrollWidth<=el.clientWidth]),['36px',true])
        } finally {await saved.close()}
      } else {
        await panel.getByRole('button',{name:'撤销试用'}).press('Enter')
        await start.waitFor()
        assert.deepEqual(await values(),['','','8px'])
        assert.ok(await save.isDisabled())
        assert.equal((await state(id)).selected.runs.length,1)
      }
      assert.deepEqual(errors,[])
    } finally {await page.close()}
  })
  assert.equal(calls().length,count)
})

test('多组等距字号先排除对比度不足的组合，保留大标题并缩小取书码',{timeout:135000},async()=>{
  const design=tiedDesign.replace('---\n# Pickup','  label:\n    fontSize: 22px\n  title:\n    fontSize: 24px\n---\n# Pickup')
  const {id}=await post('create',{...brief,title:'预约取书',design})
  const {made:[run]}=await post('design',{id,agent:'claude',concepts:['取书标题对比度']})
  const rows=loadRun(id,run).designAudit!.rows
  const heading=rows.findIndex(r=>r.label==='字号' && r.actual==='23px')
  const code=rows.findIndex(r=>r.label==='字号' && r.actual==='17px')
  const picks=[{index:heading,value:'24px'},{index:code,value:'18px'}]
  await post('reading',{id,run,size:'320x740',dark:false})
  const size='reading/320x740-light-p1/'+(await state(id)).selected.runs[0].reading.checkedAt
  const events=await numberTrial({id,run,picks,sizes:[size],probe:true,probeIndices:[heading,code],capture:true})
  assert.match(events[1].warnings.join(),/字号 200%.*裁切/)
  const {fontComparison,captures,rejected}=events.at(-1)
  const small={index:code,value:'16px'}
  assert.deepEqual(fontComparison,{changes:[small],risk:{size,mode:'large'}})
  assert.ok(rejected.some((r:any)=>r.changes.length===2 && r.reason.includes('4.5')))
  const {trial}=captures.options.find((o:any)=>o.mode==='large')
  const q={id,run,picks,size,mode:'large'}
  const pair=await post('previewDesign',{...q,trial,snapshot:captures.token})
  assert.equal(pair.png,(await post('previewDesign',{...q,picks:[picks[0],small]})).png)
})

test('已选字号参与留空项的推荐，标题与正文可互换为固定项，裁切时不擅自换掉已选档',{timeout:180000},async()=>{
  const {id}=await post('create',{...brief,title:'保留已选字号',design:bookingTypeSpec})
  const {made:[run]}=await post('design',{id,agent:'claude',concepts:['凭证字号配对']})
  const count=calls().length,rows=loadRun(id,run).designAudit!.rows
  const title=rows.findIndex(r=>r.actual==='19px' && r.label==='字号')
  const body=rows.findIndex(r=>r.actual==='17px' && r.label==='字号')
  const corner={index:rows.findIndex(r=>r.label==='圆角'),value:'8px'}
  const selected={index:title,value:'18px'},large={index:title,value:'20px'}
  const regular={index:body,value:'18px'},small={index:body,value:'16px'}
  const input={id,run,probe:true,capture:true,sizes:[],picks:[regular,corner,selected],probeIndices:[body]}
  const main=(await numberTrial(input)).at(-1)
  assert.deepEqual(main.fontComparison,{pick:small})
  const reverse={...input,picks:[large,regular],probeIndices:[title]}
  const larger=(await numberTrial(reverse)).at(-1)
  await post('reading',{id,run,size:'320x740',dark:true})
  const size='reading/320x740-dark-p1/'+(await state(id)).selected.runs[0].reading.checkedAt
  const smaller=(await numberTrial({...reverse,sizes:[size]})).at(-1)
  const blocked=await numberTrial({...input,picks:[regular,large],sizes:[size]})
  const {dimensions,deferred,fontContext}=blocked.at(-1)
  assert.ok(!dimensions?.choices.some((x:any)=>x.index===title),JSON.stringify({dimensions,deferred}))
  assert.equal(deferred,undefined)
  assert.deepEqual(fontContext,{fixed:[title],start:'exact'})
  assert.ok(!blocked.some(x=>x.testing?.index===title || x.testingDeferred===title))
  assert.deepEqual(main.fontContext,{fixed:[title],start:'merged',alternative:'exact',preferred:'alternative'})
  assert.deepEqual(larger.fontContext,{fixed:[body],start:'exact',alternative:'merged',preferred:'start'})
  assert.deepEqual(smaller.fontContext,{fixed:[body],start:'exact',alternative:'merged'})
  assert.deepEqual(smaller.fontComparison,{pick:selected,risk:{size,mode:'large'}})
  assert.equal(calls().length,count)
  assert.equal((await state(id)).selected.runs.length,1)
})

for (const reading of [false,true]) test(reading?'已选字号会裁切时提示放开，保留正文只试标题时同档可试用但不标推荐':
  '已选标题后推荐正文 16px，对照指明已选档，撤销后改选标题即时失效',{timeout:155000},async()=>{
  const {id}=await post('create',{...brief,title:'已选字号',design:bookingTypeSpec})
  const {made:[run]}=await post('design',{id,agent:'claude',concepts:['凭证字号配对']})
  if (reading) await post('reading',{id,run,size:'320x740',dark:true})
  const count=calls().length
  const {withBrowser}=await import('../src/browser.ts')
  await withBrowser(async browser=>{
    const page=await browser.newPage({viewport:{width:360,height:840}})
    const errors:string[]=[],requests:any[]=[]
    page.on('pageerror',e=>errors.push(e.message))
    page.on('request',r=>{if(r.url().endsWith('/api/previewAll')) requests.push(r.postDataJSON())})
    page.setDefaultTimeout(40000)
    try {
      await page.goto(s.url)
      await page.locator('#records [data-id="'+id+'"]').click()
      const panel=page.locator('#findings .design-audit').first()
      await panel.locator(':scope > summary').click()
      for (const name of [/修正字号，实测 17px/,/修正字号，实测 19px/])
        await panel.getByRole('checkbox',{name}).check()
      const title=panel.getByRole('combobox',{name:/字号的目标值.*19px/})
      const body=panel.getByRole('combobox',{name:/字号的目标值.*17px/})
      const values=()=>Promise.all([title,body].map(x=>x.inputValue()))
      await title.selectOption(reading?'20px':'18px')
      const batch=panel.locator('.preview-all'),start=batch.getByRole('button',{name:'试算两个字号',exact:true})
      const save=panel.getByRole('button',{name:'修正并复查'})
      await start.press('Enter')
      if (reading) {
        const together=batch.getByRole('button',{name:'把已选字号一起试算'})
        await together.waitFor()
        assert.equal(await batch.getByRole('button',{name:/试用|暂缓/}).count(),0)
        assert.deepEqual(await values(),['20px',''])
        await together.press('Enter')
        const joint=batch.getByRole('button',{name:'试用字号（原值 19px） 18px、字号（原值 17px） 16px'})
        await joint.waitFor()
        assert.deepEqual(await values(),['20px',''])
        assert.ok(await save.isDisabled())
        assert.equal(requests[0].probeIndices.length,1)
        assert.equal(requests[1].probeIndices.length,2)
        await joint.press('Enter')
        await batch.getByText(/已检查 .*未发现预览风险/).waitFor()
        assert.deepEqual(await values(),['18px','16px'])
        await panel.getByRole('button',{name:'撤销试用'}).press('Enter')
        await start.waitFor()
        assert.deepEqual(await values(),['20px',''])
        assert.equal(await joint.count(),0)
        await title.selectOption('')
        await body.selectOption('18px')
        await start.press('Enter')
      }
      const show=batch.getByRole('button',{name:'对照两个字号'})
      await show.waitFor()
      const same=batch.getByRole('button',{name:'试用字号 18px（同档）'})
      const best=batch.getByRole('button',{name:'试用字号 16px（推荐）'})
      assert.ok(await same.isVisible())
      assert.equal(await best.count(),reading?0:1)
      assert.match(await batch.innerText(),/保留已选字号 18px/)
      assert.match(await batch.innerText(),/大小不同的文字会变成同一档/)
      if (reading) assert.doesNotMatch(await batch.innerText(),/推荐/)
      else assert.match(await batch.innerText(),/保留原来的字号差/)
      assert.ok(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1))
      await show.press('Enter')
      const proof=page.locator('#proof')
      await proof.waitFor()
      assert.match(await proof.locator('#proofScope').innerText(),/各档字号/)
      const [left,right]=await proof.locator('.proof-panes figcaption').allInnerTexts()
      for (const caption of [left,right]) assert.match(caption,reading?/原值 17px） 18px（已选）/:/原值 19px） 18px（已选）/)
      assert.match(left,reading?/未通过/:/同档/)
      assert.match(right,reading?/同档/:/推荐/)
      assert.ok(await proof.evaluate(el=>el.scrollWidth<=el.clientWidth+1))
      await page.keyboard.press('Escape')
      const previous=reading?['','18px']:['18px','']
      assert.deepEqual(await values(),previous)
      assert.ok(await save.isDisabled())
      await (reading?same:best).press('Enter')
      await batch.getByText(/已检查 .*未发现预览风险/).waitFor()
      assert.deepEqual(await values(),['18px',reading?'18px':'16px'])
      assert.equal(requests.at(-1).probe,undefined)
      await panel.getByRole('button',{name:'撤销试用'}).press('Enter')
      await start.waitFor()
      assert.deepEqual(await values(),previous)
      assert.ok(await save.isDisabled())
      if (!reading) {
        await start.press('Enter')
        await best.waitFor()
        await title.selectOption('20px')
        assert.equal(await best.count(),0)
        assert.equal(await show.count(),0)
        assert.deepEqual(await values(),['20px',''])
      }
      assert.deepEqual(errors,[])
    } finally {await page.close()}
  })
  assert.equal(calls().length,count)
})

test('字号差跨屏冲突时保留两份通过的搭配，各尺寸分别说明，不让重复检查投票',{timeout:145000},async()=>{
  const {id}=await post('create',{...brief,title:'平板预约凭证',design:bookingTypeSpec})
  const {made:[run]}=await post('design',{id,agent:'claude',concepts:['凭证字号配对']})
  const count=calls().length,rows=loadRun(id,run).designAudit!.rows
  const title=rows.findIndex(r=>r.actual==='19px' && r.label==='字号')
  const body=rows.findIndex(r=>r.actual==='17px' && r.label==='字号')
  const picks=[{index:body,value:'18px'},{index:title,value:'20px'}]
  const input={id,run,probe:true,capture:true,picks,probeIndices:[body]}
  const first=await numberTrial({...input,sizes:[]})
  assert.equal(first.at(-1).fontContext.preferred,'start')
  await post('fit',{id,run,sizes:['820x1180']})
  await post('reading',{id,run,size:'820x1180',dark:true})
  const size='reading/820x1180-dark-p1/'+(await state(id)).selected.runs[0].reading.checkedAt
  const all=await numberTrial({...input,sizes:['820x1180',size]})
  assert.deepEqual(all.filter(x=>x.size!==undefined).map(x=>x.warnings),[[],[],[]])
  const {fontComparison,fontContext:context,captures}=all.at(-1)
  assert.deepEqual(fontComparison,{pick:{index:body,value:'16px'}})
  assert.equal(context.preferred,undefined,JSON.stringify(context))
  assert.equal(context.conflict,true)
  assert.deepEqual(context.indices,[title,body])
  assert.deepEqual(context.screens.map((s:any)=>[s.size,s.values,s.start,s.alternative,s.preferred]),[
    ['',[19,17],'exact','ordered','start'],
    ['820x1180',[21,17],'ordered','exact','alternative'],
    [size,[21,17],'ordered','exact','alternative'],
  ])
  assert.equal(context.start,'ordered')
  assert.equal(context.alternative,'ordered')
  const trial=captures.options.find((x:any)=>x.size===size && x.mode==='normal').trial
  const proof=await post('previewDesign',{id,run,picks,size,mode:'normal',trial,snapshot:captures.token})
  assert.equal(proof.kind,'font')
  assert.notEqual(proof.before,proof.png)
  assert.equal(calls().length,count)
})
