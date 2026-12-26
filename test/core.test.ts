import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { openStatic, withBrowser } from '../src/browser.ts'
import { measure } from '../src/measure.ts'
import { check } from '../src/check.ts'
import { DIRECTIONS, parseChanges, resolveChanges, toCss } from '../src/patch.ts'
import { classifyFailure, parseOutput, runAgent } from '../src/agents.ts'
import { gradeProbe } from '../src/probe.ts'
import { diffPng } from '../src/pipeline.ts'

const demo = readFileSync(new URL('../cases/demo-orders/baseline.html', import.meta.url), 'utf8')
const size = { width: 375, height: 667 }
const measureAll = (htmls: string[]) => withBrowser(async (b) => {
  const out = []
  for (const h of htmls) { const { page, blocked } = await openStatic(b, h, size); out.push({ m: await measure(page), blocked }) }
  return out
})
const rules = (f: { rule: string }[]) => f.map((x) => x.rule)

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
  assert.ok(rules(got.clipped!).includes('text-clipped'))
  assert.ok(rules(got.hidden!).includes('text-missing'))
  assert.ok(rules(got.overflow!).includes('overflow-x'))
  assert.ok(rules(got.dim!).includes('contrast'))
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
