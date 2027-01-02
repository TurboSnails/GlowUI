import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { openStatic, openUrl, withBrowser } from '../src/browser.ts'
import { measure } from '../src/measure.ts'
import { check, condense, guard, offDirection, splitEffective } from '../src/check.ts'
import { DIRECTIONS, mergeChanges, parseChanges, resolveChanges, toCss } from '../src/patch.ts'
import { classifyFailure, parseOutput, runAgent } from '../src/agents.ts'
import { outline, parseInterview, rebuildPrompt } from '../src/generate.ts'
import { gradeProbe } from '../src/probe.ts'
import { diffPng, structuralFindings } from '../src/pipeline.ts'

const demo = readFileSync(new URL('../cases/demo-orders/baseline.html', import.meta.url), 'utf8')
const size = { width: 375, height: 667 }
const measureAll = (htmls: string[]) => withBrowser(async (b) => {
  const out = []
  for (const h of htmls) { const { page, blocked } = await openStatic(b, h, size); out.push({ m: await measure(page), blocked }) }
  return out
})
const rules = (f: { rule: string }[]) => f.map((x) => x.rule)

test('思路必须成对且不同，旧回答和无效思路仍可使用；截图还原保持独立', () => {
  const parse = (concepts?: unknown) => parseInterview(JSON.stringify({ overview: '店员发货', concepts }))
  for (const invalid of [undefined, [], ['甲'], ['甲', ' 甲 '], ['甲', {}], ['甲', ' '], ['甲', '乙'.repeat(121)]]) {
    assert.equal(parse(invalid).concepts, undefined)
    assert.equal(parse(invalid).overview, '店员发货')
  }
  assert.deepEqual(parse([' 读订单 ', '找待发货']).concepts, ['读订单', '找待发货'])
  const { prompt } = rebuildPrompt(size, [])
  assert.match(prompt, /按原样还原/)
  assert.doesNotMatch(prompt, /布局草图|视觉重心|基础色/)
})

test('硬性检查能抓到各类破坏，原版对自身零告警', async () => {
  const variants = {
    same: demo,
    missing: demo.replace('待付款', ''),
    number: demo.replace('¥128.00', '¥138.00'),
    order: demo.replace('<i>待付款</i><i>待收货</i>', '<i>待收货</i><i>待付款</i>'),
    image: demo.replace(/<svg[\s\S]*?<\/svg>/, ''),
    shift: demo.replace('nav{display:flex;', 'nav{display:flex;margin-top:30px;'),
    clipped: demo.replace('.row h2{', '.row h2{width:60px;white-space:nowrap;overflow:hidden;'),
    hidden: demo.replace('.sum a{', '.sum a{visibility:hidden;'),
    overflow: demo.replace('.card{', '.card{width:420px;'),
    dim: demo.replace('body{', 'body{').replace('color:#222;', 'color:#c4c4c4;'),
  }
  const names = Object.keys(variants)
  const ms = await measureAll(Object.values(variants))
  const got = Object.fromEntries(names.map((n, i) => [n, check(ms[0]!.m, ms[i]!.m)]))
  assert.deepEqual(got.same, [])
  assert.ok(rules(got.missing!).includes('text-missing'))
  assert.deepEqual(rules(got.number!).slice(0, 2), ['text-missing', 'text-added'])
  assert.ok(rules(got.order!).includes('text-order'))
  assert.ok(rules(got.image!).includes('image-changed'))
  assert.ok(rules(got.shift!).includes('layout-shift'))
  assert.ok(got.clipped!.find(f => f.rule === 'text-clipped')?.locations?.[0]?.box)
  assert.ok(got.shift!.find(f => f.rule === 'layout-shift')?.locations?.[0]?.path)
  assert.ok(rules(got.hidden!).includes('text-missing'))
  assert.ok(rules(got.overflow!).includes('overflow-x'))
  assert.ok(rules(got.dim!).some((x) => x.startsWith('contrast')))
})

test('生成稿里的脚本不执行，外部请求被拦截', async () => {
  const [r] = await measureAll([demo.replace('</body>', '<img src="https://example.com/x.png" width="10" height="10"><script>document.body.innerHTML=""</script></body>')])
  assert.ok(r!.m.nodes.some((n) => n.text === '我的订单'))
  assert.deepEqual(r!.blocked, ['https://example.com/x.png'])
})

test('补丁只放行方向内、限幅内、语法安全的改动，并真实生效', async () => {
  const m = (await measureAll([demo]))[0]!.m
  const h1 = m.nodes.find((n) => n.text === '我的订单')!, type = DIRECTIONS[0]!
  const c = (property: string, value: string, ref = h1.ref) => ({ ref, property, value, reason: '' })
  const { accepted, rejected } = resolveChanges(m, type, [
    c('font-weight', '600'), c('font-size', '19px'), c('font-size', '30px'), c('color', '#000'),
    c('padding-top', 'url(https://x)'), c('line-height', '24px;} body{display:none'), c('font-size', '18px', 'e999'),
  ])
  assert.deepEqual(accepted.map((a) => [a.property, a.from, a.value]), [['font-weight', '500', '600'], ['font-size', '17px', '19px']])
  assert.equal(rejected.length, 5)
  assert.match(resolveChanges(m, type, [c('font-weight', '900')]).rejected[0]!.why, /变化 400 超过上限 200$/)
  assert.equal(resolveChanges(m, type, [c('font-weight', '600')], () => true).rejected[0]!.why, '元素已锁定')
  const [after] = await measureAll([demo.replace('</head>', `<style>${toCss(accepted)}</style></head>`)])
  assert.equal(after!.m.nodes.find((n) => n.text === '我的订单')!.style['font-size'], '19px')
  assert.deepEqual(check(m, after!.m).filter((f) => f.level === 'fail'), [])
})

test('颜色与阴影的取值校验', async () => {
  const m = (await measureAll([demo]))[0]!.m
  const card = m.nodes.find((n) => n.tag === 'section')!
  const ok = (d: number, property: string, value: string) => resolveChanges(m, DIRECTIONS[d]!, [{ ref: card.ref, property, value, reason: '' }]).accepted.length === 1
  assert.ok(ok(1, 'background-color', '#fafafa'))
  assert.ok(ok(2, 'box-shadow', '0 1px 3px rgba(16, 24, 40, 0.08), 0 0 0 1px #eee'))
  assert.ok(ok(2, 'box-shadow', 'rgba(0, 0, 0, 0.06) 0px 1px 0px 0px, rgba(0, 0, 0, 0.03) 0px 2px 8px -2px inset'))
  assert.ok(!ok(2, 'box-shadow', 'rgba(0, 0, 0, 0.06) 0px 1px, url(x)'))
  assert.ok(ok(2, 'border-radius', '8px'))
  assert.ok(!ok(2, 'border-radius', '40px'))
  assert.ok(!ok(1, 'background-color', 'red;position:fixed'))
  assert.ok(!ok(2, 'box-shadow', 'url(x) 0 0'))
})

test('CLI 输出解析与失败分类', async () => {
  assert.equal(parseOutput('codex', '{"type":"item.completed","item":{"type":"agent_message","text":"hi"}}\n{"type":"turn.completed","usage":{"input_tokens":1}}').text, 'hi')
  assert.equal(parseOutput('claude', '{"type":"system","model":"m"}\n{"type":"result","result":"ok","usage":{}}').model, 'm')
  assert.ok(parseOutput('claude', 'garbage').error)
  assert.equal(classifyFailure('EPERM: operation not permitted, mkdir'), 'permission_denied')
  assert.equal(classifyFailure('Please log in first'), 'not_logged_in')
  const path = process.env.PATH
  process.env.PATH = ''
  try { assert.equal((await runAgent({ agent: 'codex', system: '', prompt: '' })).failure, 'not_installed') } finally { process.env.PATH = path }
  assert.deepEqual(parseChanges('说明\n```json\n{"changes":[{"ref":"e1","property":"color","value":" #fff ","reason":"r"}]}\n```'), [{ ref: 'e1', property: 'color', value: '#fff', reason: 'r' }])
  assert.throws(() => parseChanges('没有'))
})

test('探针评分必须两项都对', () => {
  const a = { code: 'AB34CD', direction: 'left' as const }
  assert.ok(gradeProbe(a, '```json\n{"code":"AB34CD","direction":"left"}\n```'))
  assert.ok(!gradeProbe(a, '{"code":"AB34CD","direction":"right"}'))
  assert.ok(!gradeProbe(a, '看不清'))
})

test('不误报：行框相叠但字形分开、只有浅阴影变化；真重叠仍要抓到', async () => {
  const p = (gap: number, css = '') => `<style>body{margin:0;font:14px/20px "PingFang SC",sans-serif}p{position:absolute;margin:0;left:10px;background:#fff}${css}</style><p style="top:10px">您还未登录</p><p style="top:${10 + gap}px;font-size:11px;line-height:16px">请先登录后查看</p>`
  const [far, tight, hit] = await measureAll([p(24), p(16), p(8)])
  assert.ok(!rules(check(far!.m, tight!.m)).includes('text-overlap'))
  assert.ok(rules(check(far!.m, hit!.m)).includes('text-overlap'))
  const [a, b] = await withBrowser(async (br) => {
    const shots: Buffer[] = []
    for (const css of ['', 'p{box-shadow:0 0 0 1px rgba(130,155,200,.14)}']) shots.push(await (await openStatic(br, p(24, css), size)).page.screenshot())
    return shots
  })
  assert.equal(diffPng(a!, b!)!.identical, false)
  assert.equal(diffPng(a!, a!)!.identical, true)
})

test('锁定元素不会被父元素的继承样式改掉；图片不因继承颜色误报', async () => {
  const h = (css: string) => `<style>body{margin:0;font:14px/20px sans-serif;color:#222}${css}</style><section><p>锁定文字</p><img width="8" height="8" src="data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw=="></section>`
  const [a, b] = await measureAll([h(''), h('section{color:#c00}')])
  const on = (tag: string) => guard(a!.m, b!.m, (n) => n.tag === tag, 'locked-changed')
  assert.equal(on('p')[0]!.level, 'fail'); assert.match(on('p')[0]!.message, /color/)
  assert.deepEqual(on('img'), [])
  assert.deepEqual(offDirection(a!.m, b!.m, ['color']), [])
  assert.equal(offDirection(a!.m, b!.m, ['font-size'])[0]!.rule, 'off-direction')
})

test('单边边框、部分圆角、百分比圆角按真实情况处理', async () => {
  const m = (await measureAll(['<style>body{margin:0}nav{border-bottom:2px solid #e3e5e9;border-radius:0 0 14px 14px}b{display:block;width:9px;height:9px;border-radius:50%}</style><nav>导航</nav><b></b>']))[0]!.m
  const nav = m.nodes.find((n) => n.tag === 'nav')!, dot = m.nodes.find((n) => n.tag === 'b')!, surface = DIRECTIONS[2]!
  const one = (ref: string, property: string, value: string) => resolveChanges(m, surface, [{ ref, property, value, reason: '' }])
  assert.match(outline(m, surface, () => false), /border 0 0 2 0 rgb\(227, 229, 233\); radius 0px 0px 14px 14px/)
  assert.equal(one(nav.ref, 'border-color', '#ccc').accepted[0]!.from, 'rgb(227, 229, 233)')
  assert.equal(one(nav.ref, 'border-radius', '16px').accepted[0]!.value, '0px 0px 16px 16px')
  assert.equal(one(dot.ref, 'border-radius', '52px').accepted.length, 0)
  assert.equal(one(dot.ref, 'border-color', '#ccc').rejected[0]!.why, '元素没有边框')
  nav.style['border-bottom-left-radius']='14px 18px'
  assert.match(one(nav.ref,'border-radius','16px').rejected[0]!.why,/椭圆/)
})

test('提示词只列首屏元素', async () => {
  const m = (await measureAll([demo.replace('</body>', '<p>屏外</p>'.repeat(500) + '</body>')]))[0]!.m
  const o = outline(m, DIRECTIONS[0]!, () => false)
  assert.ok(o.includes('我的订单') && o.length < 5000 && o.includes('同类500个'), `长度 ${o.length}`)
})

test('同类元素一次改全，含首屏外；锁定的那个除外；合并时按元素拆分', async () => {
  const row = (t: string) => `<li class="row"><b>${t}</b></li>`, html = `<style>*{margin:0}body{font:14px/20px sans-serif}</style><ul>${Array.from({ length: 60 }, (_, i) => row('行' + i)).join('')}</ul>`
  const m = (await measureAll([html]))[0]!.m, find = (t: string) => m.nodes.find((n) => n.text === t)!
  const lock = find('行1').selector, change = (ref: string, value: string) => resolveChanges(m, DIRECTIONS[1]!, [{ ref, property: 'color', value, reason: '' }, { ref: find('行3').ref, property: 'color', value, reason: '' }], (s) => s === lock)
  const { accepted, rejected } = change(find('行0').ref, '#333333')
  assert.equal(accepted.length, 1); assert.equal(accepted[0]!.selectors.length, 59); assert.match(accepted[0]!.label, /^行0 等 59 处同类$/)
  assert.equal(rejected[0]!.why, '同一属性重复修改')
  const after = (await measureAll([html.replace('</style>', toCss(accepted) + '</style>')]))[0]!.m
  assert.equal(after.nodes.find((n) => n.text === '行59')!.style['color'], 'rgb(51, 51, 51)')
  assert.equal(after.nodes.find((n) => n.text === '行1')!.style['color'], 'rgb(0, 0, 0)')
  const one = { ...accepted[0]!, selectors: [find('行0').selector], value: '#444444', from: '#333333' }, merged = mergeChanges(accepted, [one])
  assert.deepEqual(merged.map((c) => [c.selectors.length, c.value, c.from]), [[58, '#333333', 'rgb(0, 0, 0)'], [1, '#444444', 'rgb(0, 0, 0)']])
})

test('相对时间不会造成两次渲染不一致；重复发现会合并', async () => {
  const times = await withBrowser((b) => Promise.all([0, 30].map(async (wait) => { await new Promise((r) => setTimeout(r, wait)); const p = await openUrl(b, 'data:text/html,<p id=t></p><script>t.textContent=Date.now()</script>', size); return p.textContent('#t') })))
  assert.equal(times[0], times[1])
  const f = condense(Array.from({ length: 9 }, (_, i) => ({ rule: 'x', level: 'warn' as const, message: `m${i}` })))
  assert.equal(f.length, 3); assert.match(f[2]!.message, /共 9 处/)
})

test('影子 DOM 的文字参与检查，外层未渲染的文字不参与；过渡动画不影响取值；读屏文字不误报裁切', async () => {
  const doc = (inner: string, css = '') => `<style>button{color:#111;transition:color 5s}.sr{position:absolute;width:1px;height:1px;overflow:hidden}${css}</style><my-time>不显示<template shadowrootmode="open"><b>${inner}</b></template></my-time><button>确定</button><span class="sr">读屏说明</span>`
  const [a, b, c] = await measureAll([doc('3 分钟前'), doc('5 分钟前'), doc('3 分钟前', '.sr{font-size:30px}')])
  assert.equal(a!.m.nodes[0]!.text, '3 分钟前')
  assert.deepEqual(rules(check(a!.m, b!.m)), ['text-missing', 'text-added'])
  assert.deepEqual(rules(check(a!.m, c!.m)), [])
  const color = await withBrowser(async (br) => { const { page } = await openStatic(br, doc(''), size); await measure(page); await page.addStyleTag({ content: 'button{color:#f00!important}' }); return (await measure(page)).nodes.find((n) => n.tag === 'button')!.style['color'] })
  assert.equal(color, 'rgb(255, 0, 0)')
})

test('选择器避开自动生成的 id；预览压得过 !important；没生效的改动被剔除', async () => {
  const doc = (id: string) => `<style>html body #main b{color:#111!important}</style><div id="main"><b id="${id}">甲</b><i>乙</i></div>`
  const [a, b] = await measureAll([doc('_r_p_'), doc('_r_q_')])
  const sel = (m: typeof a) => m!.m.nodes.find((n) => n.text === '甲')!.selector
  assert.equal(sel(a), '#main > b'); assert.equal(sel(a), sel(b))
  const { accepted } = resolveChanges(a!.m, DIRECTIONS[1]!, a!.m.nodes.filter((n) => n.text).map((n) => ({ ref: n.ref, property: 'color', value: '#cc0000', reason: '' })))
  const [plain, boosted] = await measureAll([false, true].map((x) => doc('_r_p_').replace('</style>', '</style><style>' + toCss(accepted, x) + '</style>')))
  assert.deepEqual([plain, boosted].map((m) => splitEffective(m!.m, accepted).dead.length), [1, 0])
  assert.deepEqual(splitEffective(plain!.m, accepted).live.map((c) => c.label), ['乙'])
})

test('滚动区里看不见的文字不算重叠，也不进提示词；绝对定位不受未定位祖先裁切', async () => {
  const h = (css = '') => `<style>*{margin:0}body{font:14px/20px sans-serif}.s{height:40px;overflow:auto}.h{height:20px;width:30px;overflow:hidden}.h b{position:absolute}${css}</style><div class="s"><p>一</p><p>二</p><p>藏起来</p></div><p>下方</p><div class="h"><b>绝对定位的长文字</b></div>`
  const [a, b] = await measureAll([h(), h('.s p{line-height:19px}')])
  const node = (t: string) => a!.m.nodes.find((n) => n.text === t)!
  assert.equal(node('藏起来').seen, false); assert.equal(node('二').seen, true)
  assert.equal(node('绝对定位的长文字').clipped, 0)
  assert.ok(!outline(a!.m, DIRECTIONS[0]!, () => false).includes('藏起来'))
  assert.ok(!rules(check(a!.m, b!.m)).includes('text-overlap'))
})

test('新稿检查：读屏文字不误报裁切，真裁切要报', async () => {
  const [a, b] = await measureAll(['<h1 style="position:absolute;width:1px;height:1px;overflow:hidden;white-space:nowrap">只给读屏软件</h1><p>正文</p>', '<p style="width:40px;overflow:hidden;white-space:nowrap">这一行文字放不下</p>'])
  assert.deepEqual(structuralFindings(a!.m, []), [])
  assert.deepEqual(rules(structuralFindings(b!.m, [])), ['text-clipped'])
})

const TTF = '/System/Library/Fonts/Supplemental/Courier New.ttf'
test('font-display: optional 的字体也等到再测量，不看加载快慢', { skip: !existsSync(TTF) && '需要 macOS 自带字体' }, async () => {
  const { createServer } = await import('node:http')
  // 用本机字体当网页字体，故意晚 400ms 返回。
  const font = readFileSync(TTF)
  const css = (d: string) => `@font-face{font-family:Slow;src:url(/f.ttf);font-display:${d}}p{font:20px Slow,sans-serif;display:inline-block}`
  const server = createServer((q, r) => {
    if (q.url === '/f.ttf') return void setTimeout(() => r.setHeader('content-type', 'font/ttf').end(font), 400)
    if (q.url === '/a.css') return r.setHeader('content-type', 'text/css').end(css('optional'))
    r.setHeader('content-type', 'text/html').end(q.url === '/inline' ? `<style>${css('fallback')}</style><p>iiiiiiiiii</p>` : '<link rel="stylesheet" href="/a.css"><p>iiiiiiiiii</p>')
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  try {
    const at = `http://127.0.0.1:${(server.address() as { port: number }).port}`
    const widths = await withBrowser((b) => Promise.all(['/', '/inline'].map(async (p) => {
      const page = await openUrl(b, at + p, { width: 390, height: 300 })
      return page.evaluate(() => Math.round(document.querySelector('p')!.getBoundingClientRect().width))
    })))
    assert.deepEqual(widths, [120, 120])
  } finally { server.close() }
})

test('屏幕外延迟排版的内容也量得到，真正隐藏的不算', async () => {
  const [a] = await measureAll(['<div style="height:3000px"></div><section style="content-visibility:auto"><p>屏外文字</p></section><section style="content-visibility:hidden"><p>隐藏文字</p></section>'])
  const texts = a!.m.nodes.map((n) => n.text)
  assert.ok(texts.includes('屏外文字')); assert.ok(!texts.includes('隐藏文字'))
})

test('淡入动画还没播完时，内容不算丢失；循环动画不造成位移', async () => {
  const html = '<!doctype html><style>@keyframes in{from{opacity:0}}@keyframes go{from{transform:translateX(0)}to{transform:translateX(200px)}}b{display:inline-block;animation:in 60s both}i{display:inline-block;animation:go 1s infinite linear}</style><b>淡入</b><i>滚动</i>'
  await withBrowser(async (b) => {
    const { page } = await openStatic(b, html, size), one = await measure(page)
    await page.waitForTimeout(150)
    const two = await measure(page)
    assert.deepEqual(one.nodes.map((n) => n.text), ['淡入', '滚动'])
    assert.deepEqual(one.nodes.map((n) => n.rect), two.nodes.map((n) => n.rect))
  })
})

test('页面里的随机数每次加载都一样；图标编号不同不算变化，形状不同才算', async () => {
  await withBrowser(async (b) => {
    const roll = async () => { const p = await openUrl(b, 'data:text/html,<p id=t></p><script>t.textContent=[Math.random(),Math.random(),Math.random()].join()</script>', size); return p.textContent('#t') }
    const [a, z] = await Promise.all([roll(), roll()])
    assert.equal(a, z); assert.equal(new Set(a!.split(',')).size, 3); assert.ok(a!.split(',').every((x) => +x >= 0 && +x < 1))
    const icon = async (inner: string) => (await measure((await openStatic(b, `<svg width="9" height="9">${inner}</svg>`, size)).page)).nodes[0]!.image
    const one = await icon('<clipPath id="c1"/><g id="a1" clip-path="url(#c1)"><path d="M0 0h9"/></g>')
    assert.equal(one, await icon('<clipPath id="c2"/><g id="b2" clip-path="url(#c2)"><path d="M0 0h9"/></g>'))
    assert.notEqual(one, await icon('<clipPath id="c1"/><g id="a1" clip-path="url(#c1)"><path d="M0 0h5"/></g>'))
    assert.notEqual(await icon('<use href="#home"/>'), await icon('<use href="#trash"/>'))
  })
})

test('正文从固定弹窗下面经过不算重叠；顶部固定栏压住开头内容要报', async () => {
  const doc = (pad: number) => `<!doctype html><style>*{margin:0}body{font:16px/24px sans-serif;height:3000px}header{position:fixed;top:0;height:40px}aside{position:fixed;top:300px;height:40px;background:#fff}p{padding-top:${pad}px}</style><header>顶栏文字</header><p>第一段文字</p><div style="height:220px"></div><p>第二段文字</p><aside>弹窗文字</aside>`
  await withBrowser(async (b) => {
    const at = async (pad: number) => measure((await openStatic(b, doc(pad), { width: 390, height: 500 })).page), rules = (x: Awaited<ReturnType<typeof at>>, y: typeof x) => check(x, y, { maxShift: 999, maxHeightChange: 999 }).filter((f) => f.rule === 'text-overlap').map((f) => f.message)
    const base = await at(60)
    // 第二段：60+24+220+pad+… 落到弹窗下面；第一段仍在顶栏之外。
    const under = await at(30); assert.ok(under.nodes.some((n) => n.text === '第二段文字' && n.rect.y < 330 && n.rect.y + n.rect.h > 300))
    assert.deepEqual(rules(base, under), [])
    assert.match(rules(base, await at(0)).join(), /顶栏文字.*第一段文字|第一段文字.*顶栏文字/)
  })
})

test('两轮微调把不同字号合成一组再改回其中一个原值，只剔除真正恢复的元素，交付 CSS 与预览一致', async () => {
  const html = '<style>button{font:16px/24px system-ui}#paid{font-size:20px}</style><button id="pending">待付款</button><button id="paid">已付款</button>'
  const view = async (css = '') => (await measureAll([html + '<style>' + css + '</style>']))[0]!.m
  const plan = (m: Awaited<ReturnType<typeof view>>, value: string) => resolveChanges(m, DIRECTIONS.find(d => d.id === 'overall')!,
    m.nodes.filter(n => n.tag === 'button').map(n => ({ref:n.ref, property:'font-size', value, reason:'统一字号'})), () => false).accepted
  const base = await view(), first = plan(base,'18px')
  const second = plan(await view(toCss(first)), '16px')
  assert.equal(first.length, 2)
  assert.equal(second.length, 1)
  const merged = mergeChanges(first, second)
  const preview = await view(toCss(merged))
  const {live, dead} = splitEffective(preview, merged)
  assert.deepEqual(dead.map(c => c.selectors), [['#pending']])
  assert.deepEqual(live.map(c => [c.selectors, c.from, c.value, c.label]), [[['#paid'], '20px', '16px', '已付款']])
  const delivered = await view(toCss(live))
  assert.deepEqual(delivered.nodes.map(n => n.style),preview.nodes.map(n => n.style))
  assert.equal(second[0].selectors.length, 2)
})

test('跨轮组合保留未覆盖项，首次参与的新元素使用自己的原值，同属性同原值仍合组', () => {
  const patch = (selectors:string[], from:string, value:string, property='font-size') => ({
    ref:'e1', selectors, from, value, property, kind:'main>button', region:'main', reason:'', label:'订单 等 ' + selectors.length + ' 处同类'
  })
  const before = [patch(['a','b','c'],'14px','18px'),patch(['a','d'],'1px','2px','margin-top')]
  const merged = mergeChanges(before,[patch(['a','b','d'],'18px','19px')])
  assert.deepEqual(merged.map(c => [c.selectors,c.property,c.from,c.value]), [
    [['c'],'font-size','14px','18px'],
    [['a','d'],'margin-top','1px','2px'],
    [['a','b'],'font-size','14px','19px'],
    [['d'],'font-size','18px','19px'],
  ])
  assert.doesNotMatch(merged[0].label,/订单|3 处同类/)
  assert.match(merged[2].label,/2 处同类/)
  assert.equal(before[0].selectors.length,3)
})

test('文字、背景图和独立图片以浏览器坐标核对位移，刚好 12px 通过，超限不被取整隐藏',async()=>{
  const {readingShift,shiftWarning}=await import('../src/check.ts')
  const {trackShift}=await import('../src/positions.ts')
  const page=(x:number,y:number)=>`<style>body{margin:0} p,svg{position:absolute;left:${x}px;margin:0}
    p{top:10px;background-image:url("data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==")}
    svg{top:${y}px}</style><p>确认订单</p><svg width="20" height="20"><rect width="20" height="20"/></svg>`
  const [{m:base},{m:over},{m:equal}]=await measureAll([page(10,55),page(22.015625,67.03125),page(22,67)])
  const f=check(base,over).find(x=>x.rule==='layout-shift')
  assert.deepEqual(f?.shift,{count:2,maximum:12.03125,limit:12})
  assert.deepEqual(readingShift(base,over),f)
  assert.match(f!.message,/最大 12\.03px/)
  assert.match(shiftWarning(f!.shift!),/最大位移 12\.03px/)
  assert.deepEqual(trackShift(base,over,f!)!(equal)?.points.map(p=>p.dy),[12.03125,12])
  assert.equal(readingShift(base,equal),undefined)
  assert.ok(!rules(check(base,equal)).includes('layout-shift'))
  assert.equal(check(base,over,{maxShift:12.015625,maxHeightChange:24}).find(x=>x.shift)?.shift?.count,1)
  assert.match(shiftWarning({count:1,maximum:12.001,limit:12}),/最大位移 12\.001px/)
})
