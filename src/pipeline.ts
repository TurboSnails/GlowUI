import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { extname, join } from 'node:path'
import { createRequire } from 'node:module'
import type { Browser, Page } from 'playwright-core'
import pixelmatch from 'pixelmatch'
import { PNG } from 'pngjs'
import { runAgent, type AgentId } from './agents.ts'
import { coveredBy, hideOn, holdClock, openStatic, markRestless, openUrl, runClock, withBrowser, navLinks } from './browser.ts'
import { check, condense, cutOff, DEFAULT_CHECK, guard, offDirection, onScreen, splitEffective, trimmable, unexplained, type Finding, misfit, mismatches, offRight } from './check.ts'
import { designPrompt, parseHtml, rebuildPrompt, tunePrompt, type Mode } from './generate.ts'
import { viaOpenUI } from './openui.ts'
import { markScroller, measure, screens, scrollPage, type Measurement } from './measure.ts'
import { DIRECTIONS, groupNodes, mergeChanges, parseChanges, parseUnmet, resolveChanges, toCss, currentValue, type Direction, type ResolvedChange } from './patch.ts'
import { baselineHtml, caseDir, loadCase, loadRun, newRun, runDir, saveExchange, saveRun, sha256, writeJson, type Case, type Run } from './store.ts'

const BIN: Record<AgentId, string> = { claude: 'claude', codex: 'codex', cursor: 'cursor-agent' }
export function agentVersion(a: AgentId): string {
  try { return execFileSync(BIN[a], ['--version'], { encoding: 'utf8', timeout: 20_000 }).trim().split('\n')[0]! } catch { return '未安装' }
}

type Shot = { m: Measurement; png: Buffer; blocked: string[]; lockedSelectors: string[]; audit: AuditItem[]; doubts: Finding[]; plain: Measurement | null; /** 最后停在哪个地址，可能被页面自己跳转过。 */ at: string }

export type AuditItem = { id: string; help: string; count: number }
const axeRules: Record<string, { help: string }> = createRequire(import.meta.url)('axe-core/locales/zh_CN.json').rules
function auditHelp(item: AuditItem): string {
  if (item.id === 'color-contrast') return '文字与背景对比度不足，请拉开两者的明暗差距'
  if (item.id === 'button-name') return '请给按钮加上能说明操作的文字或无障碍名称'
  return axeRules[item.id]?.help ?? item.help
}
const AXE = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8')
async function axe(page: Page): Promise<AuditItem[]> {
  await page.evaluate(AXE)
  return page.evaluate(async () => (await (globalThis as any).axe.run(document, { resultTypes: ['violations'], runOnly: ['wcag2a', 'wcag2aa', 'wcag22aa'] })).violations
    .map((v: any) => ({ id: v.id, help: v.help, count: v.nodes.length })))
}

/** 页面自己在变，差异无法归因给补丁。 */
class Unstable extends Error {
  constructor(why: string) { super(`未打补丁时页面多次渲染不一致：${why}。请重新建案例并加 --freeze，把页面存成静态快照`) }
}
const STILL = { maxShift: 1, maxHeightChange: 1 }
const ATTEMPTS = 4

/** 滚到要微调的那一屏。 */
async function toScreen(page: Page, c: Case): Promise<void> {
  const n = c.screen ?? 1
  if (n <= 1) return
  await markScroller(page)
  await page.addStyleTag({ content: 'html,[data-glowui-main]{overflow-anchor:none!important;scroll-behavior:auto!important}' })
  const step = await page.evaluate(() => document.querySelector('[data-glowui-main]')?.clientHeight ?? innerHeight), want = (n - 1) * step
  if (c.source.kind === 'url') await runClock(page)
  const got = await scrollPage(page, want)
  if (got <= want - step) throw new Error(`页面没有第 ${n} 屏，整页共 ${1 + Math.ceil(got / step)} 屏`)
  // 滚动会触发图片加载和进场效果。
  if (c.source.kind === 'url') { await page.waitForLoadState('networkidle', { timeout: 5_000 }).catch(() => {}); await page.waitForTimeout(500); await holdClock(page, c.source.url) }
}

/** 测量。上方的同类元素变高会把整屏推下去，所以先以本屏第一段文字对齐滚动位置，再看屏内的相对位移。 */
async function measureAt(page: Page, ref?: Measurement): Promise<Measurement> {
  const m = await measure(page)
  if (!ref?.top) return m
  const by = new Map(m.nodes.map((n) => [n.selector, n]))
  const mark = ref.nodes.find((n) => n.text && !n.pinned && n.rect.y >= ref.top && onScreen(ref, n) && by.has(n.selector))
  const to = mark ? ref.top + by.get(mark.selector)!.rect.y - mark.rect.y : ref.top
  if (Math.abs(to - m.top) < 0.5) return m
  await scrollPage(page, to)
  return measure(page)
}

/**
 * 打开案例。运行中的页面每次加载可能落在不同状态（例如侧栏自动滚动的时机不同），
 * 给了 ref 就先核对原版与它一致，不一致就重新加载，避免把页面自身的波动算到候选头上。
 */
async function open(b: Browser, c: Case, html?: string, ref?: Measurement): Promise<{ page: Page; blocked: string[] }> {
  const { scale, ...size } = c.viewport
  if (c.source.kind !== 'url' || html) {
    const r = await openStatic(b, html ?? baselineHtml(c), size, scale, caseDir(c.id), c.colorScheme)
    await hideOn(r.page, c.hide)
    await toScreen(r.page, c)
    return r
  }
  let why = ''
  for (let i = 0; i < ATTEMPTS; i++) {
    const page = await openUrl(b, c.source.url, size, scale, c.source.waitFor, c.colorScheme, undefined, c.source.login)
    await hideOn(page, c.hide)
    await toScreen(page, c)
    const f = ref ? check(ref, await measure(page), STILL) : []
    if (!f.length) return { page, blocked: [] }
    why = f[0]!.message
    markRestless(c.source.url)
    await page.context().close()
  }
  throw new Unstable(why)
}

/** 换过样式后等版面静下来。有的组件（例如 Element Plus 的表格）用脚本重算列宽，比样式晚几帧才到位。 */
const calm = (page: Page) => page.evaluate(async () => {
  const shape = () => { let h = 0; for (const e of document.querySelectorAll('body *')) { const r = e.getBoundingClientRect(); h = (h * 31 + Math.round(r.x * 8) + Math.round(r.y * 8) * 7 + Math.round(r.width * 8) * 13 + Math.round(r.height * 8) * 17) | 0 } return h }
  const pause = () => new Promise((ok) => setTimeout(ok, 50))
  for (let last = shape(), same = 0, n = 0; same < 3 && n < 40; n++) { await pause(); const now = shape(); same = now === last ? same + 1 : 0; last = now }
})

/** 渲染基线，或基线 + CSS 补丁，或一份完整的候选 HTML。 */
async function render(b: Browser, c: Case, o: { css?: string; changes?: ResolvedChange[]; html?: string; locked?: string[]; audit?: boolean; ref?: Measurement } = {}): Promise<Shot> {
  const { page, blocked } = await open(b, c, o.html, o.ref)
  const css = o.css ?? (o.changes && toCss(o.changes, true))
  const style = css ? await page.addStyleTag({ content: css }) : null, live = c.source.kind === 'url' && !o.html
  if (style && live) await calm(page)
  const m = await measureAt(page, o.ref)
  const audit = o.audit ? await axe(page) : [], unsure = o.audit && !css ? await doubts(page, c, m) : []
  const lockedSelectors = o.locked?.length ? await page.evaluate(({ list, nodes }) => {
    const roots = list.flatMap((s) => [...document.querySelectorAll(s)])
    return nodes.filter((s) => { const el = document.querySelector(s); return el && roots.some((r) => r.contains(el)) })
  }, { list: o.locked, nodes: m.nodes.map((n) => n.selector) }) : []
  const png = await page.screenshot({ animations: 'disabled' }), at = page.url()
  // 交付的是没有抬高优先级的 CSS，另外量一次，看它是否同样生效。
  let plain: Measurement | null = null
  if (o.changes && style) {
    await style.evaluate((e, text) => { e.textContent = text }, toCss(o.changes))
    if (live) await calm(page)
    plain = await measure(page)
  }
  // 撤掉补丁应当回到原样；回不去说明渲染期间页面自己变了。
  if (o.ref && style && c.source.kind === 'url') {
    await style.evaluate((e) => (e as Element).remove())
    await calm(page)
    const f = check(o.ref, await measureAt(page, o.ref), STILL)
    if (f.length) { markRestless(c.source.url); await page.context().close(); throw new Unstable(f[0]!.message) }
  }
  await page.context().close()
  return { m, png, blocked, lockedSelectors, audit, doubts: unsure, plain, at }
}

/** 平均亮度，0 到 1。 */
function luma(p: PNG): number {
  let sum = 0, n = 0
  for (let i = 0; i < p.data.length; i += 4 * 97, n++) sum += 0.2126 * p.data[i]! + 0.7152 * p.data[i + 1]! + 0.0722 * p.data[i + 2]!
  return sum / n / 255
}

/** 画面能打开，但多半不是用户想调的样子。 */
async function doubts(page: Page, c: Case, m: Measurement): Promise<Finding[]> {
  const out: Finding[] = [], cover = await coveredBy(page), warn = (rule: string, message: string) => out.push({ rule, level: 'warn', message })
  if (cover) warn('covered', `页面大部分被 ${cover} 盖住，微调会集中在它上面。想调下面的界面，在 case.json 里写 "hide": [${JSON.stringify(cover)}]，或新建案例时加 --hide '${cover}'`)
  const wide = m.scrollWidth > c.viewport.width * 1.25, off = offRight(m)
  if (wide || off > 0.3) warn('too-wide', `${wide ? `页面宽 ${m.scrollWidth}，画面只有 ${c.viewport.width}` : `画面里 ${Math.round(off * 100)}% 的文字超出了右边界`}，看到的可能不是完整布局。${c.source.kind === 'html' ? `若是从浏览器保存的，请先在开发者工具的设备模式里把宽度调到 ${c.viewport.width}，刷新后再保存；` : ''}也可以用 --size 换成更宽的画面`)
  if (c.colorScheme === 'dark' && luma(PNG.sync.read(await page.screenshot())) > 0.6) warn('not-dark', c.source.kind === 'html' ? '加了 --dark，但画面仍是浅色。这个页面的深浅可能由脚本切换，请在浏览器里先切到深色再保存' : '加了 --dark，但画面仍是浅色，页面可能不跟随系统的深浅设置')
  if (c.source.kind === 'url' && await page.locator('input[type=password]:visible').count()) warn('login', '页面上有密码框。要调的如果不是登录页，说明现在看到的是未登录的画面，可以在自己的浏览器里登录后另存为“网页，全部”，再用 --html 导入')
  return out
}

/** 新建案例后先看一眼，免得调用模型之后才发现不对。 */
export async function firstLook(caseId: string): Promise<string[]> {
  const c = loadCase(caseId)
  return withBrowser(async (b) => {
    const { page } = await open(b, c), found = await doubts(page, c, await measure(page))
    await page.context().close()
    return found.map((f) => f.message)
  })
}

/** 取基线。运行中的页面要有两次渲染一致才算数，并采用一致的那个状态。 */
async function renderBase(b: Browser, c: Case): Promise<Shot> {
  const one = () => render(b, c, { locked: c.locked, audit: true })
  if (c.source.kind !== 'url') return one()
  const shots = await Promise.all([one(), one()])
  let why = ''
  for (let n = 1; ; n++) {
    const last = shots[n]!
    for (const s of shots.slice(0, n)) {
      const f = check(s.m, last.m, STILL)
      if (!f.length) {
        const d = diffPng(s.png, last.png), part = d ? d.ratio * 100 : 0
        return part < 0.3 ? s : { ...s, doubts: [...s.doubts, { rule: 'restless', level: 'warn', message: `同一页面两次打开，画面有 ${part.toFixed(1)}% 不同，多半是视频、动画或随机生成的图表。前后对比会混进这些差异，加 --freeze 重建可以避免` }] }
      }
      why = f[0]!.message
    }
    markRestless(c.source.url)
    if (n + 1 >= ATTEMPTS) throw new Unstable(why)
    shots.push(await one())
  }
}

export function diffPng(a: Buffer, b: Buffer): { png: Buffer; ratio: number; identical: boolean; mean: number } | null {
  const x = PNG.sync.read(a), y = PNG.sync.read(b)
  if (x.width !== y.width || x.height !== y.height) return null
  const out = new PNG({ width: x.width, height: x.height })
  const n = pixelmatch(x.data, y.data, out.data, x.width, x.height, { threshold: 0.02, alpha: 0.25 })
  let sum = 0
  for (let i = 0; i < x.data.length; i += 4) sum += Math.max(Math.abs(x.data[i]! - y.data[i]!), Math.abs(x.data[i + 1]! - y.data[i + 1]!), Math.abs(x.data[i + 2]! - y.data[i + 2]!))
  return { mean: sum / (x.width * x.height), png: PNG.sync.write(out), ratio: n / (x.width * x.height), identical: x.data.equals(y.data) }
}

const directionsOf = (c: Case) => c.directions ?? DIRECTIONS
export function findDirection(c: Case, id: string): Direction {
  const d = directionsOf(c).find((x) => x.id === id)
  if (!d) throw new Error(`没有方向 ${id}，可选：${directionsOf(c).map((x) => x.id).join('、')}`)
  return d
}

function finish(run: Run, base: Shot, next: Shot, findings: Finding[]): Run {
  const dir = runDir(run.case, run.id)
  writeFileSync(join(dir, 'before.png'), base.png)
  writeFileSync(join(dir, 'after.png'), next.png)
  // 测量用整页坐标，标注用截图像素。滚动后要减掉本屏的起点。
  const m = next.m, sx = next.png.readUInt32BE(16) / m.width, sy = next.png.readUInt32BE(20) / m.height
  writeJson(join(dir, 'elements.json'), m.nodes.filter((n) => onScreen(m, n)).map(({ selector, text, tag, rect: r }) =>
    ({ selector, text, tag, x: r.x * sx, y: (r.y - m.top) * sy, w: r.w * sx, h: r.h * sy })))
  const d = diffPng(base.png, next.png)
  if (d) writeFileSync(join(dir, 'diff.png'), d.png)
  if (d && run.kind !== 'rebuild') findings.push(...unexplained(base.m, next.m, d.ratio))
  run.blockedRequests = next.blocked
  run.findings = findings = condense(findings)
  if (next.blocked.length > base.blocked.length) run.findings.push({ rule: 'external-request', level: 'fail', message: `候选请求了外部资源：${next.blocked.slice(0, 3).join('、')}` })
  for (const a of next.audit) {
    const before = base.audit.find((x) => x.id === a.id)?.count ?? 0
    if (a.count > before) run.findings.push({ rule: `axe-${a.id}`, level: 'warn', message: `无障碍问题增加 ${before} → ${a.count}：${auditHelp(a)}` })
  }
  if (d?.identical) run.findings.push({ rule: 'no-change', level: 'fail', message: '候选与原版像素完全相同' })
  // 实测 42 个可评审方案：肉眼看不出的两个是 0.009 和 0.055，其余最低 0.124。
  else if (d && run.kind !== 'rebuild' && d.mean < 0.1) run.findings.push({ rule: 'subtle', level: 'warn', message: '改动很小，肉眼几乎看不出。想要更明显可用 --notes 说明' })
  run.status = run.findings.some((f) => f.level === 'fail') ? 'rejected' : 'candidate'
  return run
}

/** 几何越界或对比度跌破标准时，在同一页面里逐条试撤，尽量少撤（贪心，不保证最少）。只切换样式，不重新加载，也不调用模型。 */
async function trim(b: Browser, c: Case, base: Shot, run: Run, locked: Set<string>): Promise<Finding[]> {
  const { page } = await open(b, c, undefined, base.m)
  await page.addStyleTag({ content: '/*glowui*/' })
  /** 0 表示没有这类问题；先比问题数，再比最大位移。 */
  const cost = async (list: ResolvedChange[]) => {
    await page.evaluate((css) => { [...document.querySelectorAll('style')].find((s) => s.textContent!.startsWith('/*glowui*/'))!.textContent = '/*glowui*/' + css }, toCss(list, true))
    const bad = check(base.m, await measureAt(page, base.m), { ...DEFAULT_CHECK, ...c.check }).filter(trimmable)
    return bad.reduce((n, f) => n + 1000 + Number(f.message.match(/最大 (\d+)px/)?.[1] ?? 0), 0)
  }
  // 父版本已经确认过的改动不撤。
  let keep = run.changes, now = await cost(keep), removed: ResolvedChange[] = []
  const deadline = Date.now() + 20_000
  while (now > 0 && Date.now() < deadline) {
    let best: { c: ResolvedChange; cost: number } | null = null
    for (const x of keep) {
      if (locked.has(`${x.selectors[0]}|${x.property}`) || !/size|height|spacing|padding|margin|gap|weight|color|align|justify|max-width/.test(x.property)) continue
      const v = await cost(keep.filter((y) => y !== x))
      if (!best || v < best.cost) best = { c: x, cost: v }
      if (v === 0) break
    }
    if (!best || best.cost >= now) break
    keep = keep.filter((y) => y !== best!.c); removed.push(best.c); now = best.cost
  }
  await page.context().close()
  if (now > 0 || !removed.length || !keep.length) return []
  run.changes = keep
  run.rejectedChanges = [...(run.rejectedChanges ?? []), ...removed.map((d) => ({ ref: d.ref, property: d.property, value: d.value, why: '会造成位移、遮挡或对比度不足' }))]
  return [{ rule: 'trimmed', level: 'warn', message: `为避免位移、遮挡或对比度不足，自动撤回了 ${removed.length} 条改动：${removed.map((x) => `${x.label} 的 ${x.property}`).join('、')}` }]
}

/** 剔除没生效的改动并留下记录；一条都没生效才算失败。 */
function prune(run: Run, next: Shot): Finding[] {
  const { live, dead } = splitEffective(next.m, run.changes)
  const weak = new Set(next.plain ? splitEffective(next.plain, live).dead.map((d) => `${d.selectors[0]}|${d.property}`) : [])
  for (const c of live) if (weak.has(`${c.selectors[0]}|${c.property}`)) c.strong = true
  if (!dead.length) return []
  run.changes = live
  run.rejectedChanges = [...(run.rejectedChanges ?? []), ...dead.map((d) => ({ ref: d.ref, property: d.property, value: d.value, why: '没有生效' }))]
  return [{ rule: 'patch-ineffective', level: live.length ? 'warn' : 'fail', message: `${dead.length} 条改动没有生效，已从清单剔除，例如 ${dead[0]!.label} 的 ${dead[0]!.property}` }]
}

/** 所有候选共用的检查：内容、几何、锁定元素的最终外观。 */
function verify(c: Case, base: Shot, next: Shot): Finding[] {
  const locked = new Set(base.lockedSelectors)
  return [...check(base.m, next.m, { ...DEFAULT_CHECK, ...c.check }), ...(locked.size ? guard(base.m, next.m, (n) => locked.has(n.selector), 'locked-changed') : [])]
}

const failed = (run: Run, kind: string, message: string) => { run.status = 'failed'; run.error = { kind, message }; saveRun(run); return run }

/** 页面不稳定是可预期的结果，记进这次运行，不当异常抛给用户。 */
const stably = (run: Run, fn: (b: Browser) => Promise<Run>) => withBrowser(fn).catch((e) => { if (e instanceof Unstable) return failed(run, 'unstable_page', e.message); throw e })

async function ask(run: Run, agent: AgentId, req: { system: string; prompt: string }, o: { image?: string; model?: string; timeoutMs?: number }) {
  const res = await runAgent({ agent, ...req, ...o })
  run.agent = { id: agent, version: agentVersion(agent), model: res.model, usage: res.usage, durationMs: res.durationMs, exitCode: res.exitCode }
  saveExchange(run, req, res)
  return res
}

export type TuneOptions = { direction: string; agent: AgentId; mode?: Mode; model?: string; notes?: string; parent?: string; scope?: string; timeoutMs?: number; via?: 'direct' | 'openui'; pairId?: string; concept?: string; screen?: number; /** DESIGN.md 全文，作为必须遵守的约束。 */ design?: string }

/** 意见里指着元素说的，换成元素清单里的编号。清单里没有的只留文字。 */
function pointed(notes: string, m: Measurement, locked: (s: string) => boolean): string {
  const groups = groupNodes(m, locked)
  return notes.replace(/⟦(.*?)⟧ /g, (_, s) => {
    const g = groups.find((x) => x.some((n) => n.selector === s)), n = g?.find((x) => x.selector === s)
    if (!g || !n) return ''
    return `${g[0]!.ref}${g.length > 1 ? `（这一行共 ${g.length} 个同类，点的是其中一个${n.about ? `，只改这种内容写 ${g[0]!.ref}=${n.about}` : ''}${n.col ? `，只改这一列写 ${n.ref}@col` : ''}）` : ''} `
  })
}

export async function tune(caseId: string, o: TuneOptions): Promise<Run> {
  const c0 = loadCase(caseId), direction = findDirection(c0, o.direction), mode = o.mode ?? 'patch'
  if (mode === 'html' && (c0.source.kind === 'url' || o.parent || o.scope)) throw new Error('整页模式只支持静态基线的首次生成；URL、局部迭代请用 patch')
  const via = o.via ?? 'direct'
  if (via === 'openui' && mode !== 'html') throw new Error('OpenUI 路径只输出整页 HTML，请加 --mode html')
  const parent = o.parent ? loadRun(caseId, o.parent) : null
  if (parent && !parent.changes.length) throw new Error('父版本没有属性补丁，不能在它上面迭代')
  const screen = o.screen ?? parent?.screen ?? c0.screen ?? 1, c: Case = { ...c0, screen }
  if (mode === 'html' && screen > 1) throw new Error('整页模式不分屏，请用 patch')
  const run = newRun(caseId, 'tune')
  Object.assign(run, { direction: direction.id, mode, concept: o.concept, notes: o.notes, scope: o.scope, parent: o.parent, generator: via, pairId: o.pairId, ...(screen > 1 ? { screen } : {}) })
  return stably(run, async (b) => {
    const base = await renderBase(b, c)
    const from = parent ? await render(b, c, { css: toCss(parent.changes, true), locked: c.locked, ref: base.m }) : base
    run.baselineSha = sha256(base.png)
    const image = join(runDir(caseId, run.id), 'input.png')
    writeFileSync(image, from.png)
    let scoped: Set<string> | null = null
    if (o.scope) {
      const r = await render(b, c, { locked: [o.scope], ref: base.m })
      scoped = new Set(r.lockedSelectors)
      if (!scoped.size) return failed(run, 'bad_scope', `范围选择器没有命中元素：${o.scope}`)
    }
    const lockedSet = new Set(from.lockedSelectors)
    const locked = (s: string) => lockedSet.has(s) || (scoped !== null && !scoped.has(s))
    const hidden = groupNodes(from.m, locked).filter((g) => !locked(g[0]!.selector) && !g.some((n) => onScreen(from.m, n))).flat().filter((n) => n.text).length
    const below: Finding[] = hidden ? [{ rule: 'below-fold', level: 'warn', message: `这一屏之外有 ${hidden} 段文字没有参与微调（整页约 ${screens(from.m)} 屏）。可用 --screen 指定第几屏` }] : []
    below.push(...base.doubts)
    const req = tunePrompt({ mode, measurement: from.m, direction, locked, notes: o.notes && pointed(o.notes, from.m, locked), design: o.design, maxShift: c.check?.maxShift, ...(mode === 'html' ? { html: baselineHtml(c) } : {}) })
    const opt = { image, model: o.model, timeoutMs: o.timeoutMs }
    let upstream: string | null = null, res
    if (via === 'openui') {
      const source = baselineHtml(c)
      const out = await viaOpenUI({ query: tunePrompt({ mode, measurement: from.m, direction, notes: o.notes, html: '（见上方 HTML）' }).prompt, html: source, imageDataUrl: `data:image/png;base64,${from.png.toString('base64')}`, exchange: (r) => ask(run, o.agent, r, opt) })
      upstream = out.html
      res = out.result
    } else res = await ask(run, o.agent, req, opt)
    if (!res.ok) return failed(run, res.failure!, res.error!)
    try {
      if (mode === 'html') {
        const html = parseHtml(upstream ?? res.text)
        writeFileSync(join(runDir(caseId, run.id), 'candidate.html'), html)
        const next = await render(b, c, { html, audit: true })
        finish(run, base, next, [...verify(c, base, next), ...offDirection(base.m, next.m, direction.properties)])
      } else {
        const { accepted, rejected } = resolveChanges(from.m, direction, parseChanges(res.text), locked)
        run.rejectedChanges = rejected
        below.push(...parseUnmet(res.text).map((x): Finding => ({ rule: 'unmet', level: 'warn', message: `没做到：${x}` })))
        if (!accepted.length) return failed(run, 'no_valid_change', '模型没有给出可用的改动')
        run.changes = mergeChanges(parent?.changes ?? [], accepted)
        let next = await render(b, c, { changes: run.changes, audit: true, ref: base.m })
        const trimmed = verify(c, base, next).some(trimmable) ? await trim(b, c, base, run, new Set((parent?.changes ?? []).map((x) => `${x.selectors[0]}|${x.property}`))) : []
        if (trimmed.length) next = await render(b, c, { changes: run.changes, audit: true, ref: base.m })
        finish(run, base, next, [...trimmed, ...prune(run, next), ...verify(c, base, next), ...below])
      }
    } catch (e) { if (e instanceof Unstable) throw e; return failed(run, 'parse_failed', (e as Error).message) }
    saveRun(run)
    return run
  })
}

/** 从多个候选里挑选改动合成新版本。不混入原候选的评分。 */
export async function merge(caseId: string, picks: { run: string; indexes?: number[] }[]): Promise<Run> {
  const c0 = loadCase(caseId), screens = new Set<number>()
  const groups: ResolvedChange[][] = picks.map((p) => {
    const { changes, screen } = loadRun(caseId, p.run)
    screens.add(screen ?? c0.screen ?? 1)
    if (!changes.length) throw new Error(`${p.run} 没有属性补丁，不能合并`)
    return p.indexes ? p.indexes.map((i) => { if (!changes[i]) throw new Error(`${p.run} 没有第 ${i} 条改动`); return changes[i]! }) : changes
  })
  const changes = mergeChanges(...groups)
  if (!changes.length) throw new Error('没有选中任何改动')
  const run = newRun(caseId, 'merge')
  run.changes = changes
  run.parent = picks.map((p) => p.run).join('+')
  return stably(run, async (b) => {
    // 来自不同屏的改动，每一屏都要核对；截图用第一屏。
    const [first, ...rest] = [...screens].sort((x, y) => x - y), notes: Finding[] = []
    const shoot = async (screen: number) => { const c: Case = { ...c0, screen }, base = await renderBase(b, c); return { c, base, next: await render(b, c, { changes, audit: true, ref: base.m }) } }
    const { c, base, next } = await shoot(first!)
    for (const n of rest) { const r = await shoot(n); notes.push(...verify(r.c, r.base, r.next).map((f) => ({ ...f, message: `第 ${n} 屏：${f.message}` }))) }
    if (first! > 1) run.screen = first
    run.baselineSha = sha256(base.png)
    finish(run, base, next, [...prune(run, next), ...verify(c, base, next), ...notes])
    saveRun(run)
    return run
  })
}

/** 案例的当前画面。连同页面字体一起取，用来归纳设计规范。 */
export async function snapshot(caseId: string): Promise<{ m: Measurement; png: Buffer; hints: string[] }> {
  const c = loadCase(caseId)
  return withBrowser(async (b) => { const s = await renderBase(b, c); return { m: s.m, png: s.png, hints: s.doubts.map((f) => f.message) } })
}

/** 某一版改动生效后的画面数据。 */
export async function rendered(caseId: string, changes: ResolvedChange[]): Promise<Measurement> {
  const c = loadCase(caseId)
  return withBrowser(async (b) => { const base = await renderBase(b, c); return (await render(b, c, { changes, ref: base.m })).m })
}

/** 把已通过页面的改动带到另一个页面：同一个组件（类名路径、状态、原值都相同）用同样的改法。没有共用组件时返回 null。 */
export async function carry(caseId: string, approved: ResolvedChange[]): Promise<Run | null> {
  const c = loadCase(caseId), run = newRun(caseId, 'merge')
  return stably(run, async (b) => {
    const base = await renderBase(b, c)
    const found = approved.flatMap((x) => {
      const hit = base.m.nodes.filter((n) => n.kind === x.kind && (n.state || undefined) === x.state && (!x.col || n.col === x.col) && (!x.is || n.about === x.is) && currentValue(n.style, x.property) === x.from)
      return hit.length ? [{ ...x, selectors: hit.map((n) => n.selector), label: (x.is ? `内容是“${x.is}”的 ${hit[0]!.tag}` : hit[0]!.text || hit[0]!.tag) + (hit.length > 1 ? ` 等 ${hit.length} 处同类` : ''), region: hit[0]!.region }] : []
    })
    run.changes = mergeChanges(found)
    run.notes = '沿用已通过页面的改法'
    run.baselineSha = sha256(base.png)
    if (!run.changes.length) return failed(run, 'nothing_shared', '没有和已通过页面共用的组件')
    const next = await render(b, c, { changes: run.changes, audit: true, ref: base.m })
    finish(run, base, next, [...prune(run, next), ...verify(c, base, next)])
    saveRun(run)
    return run
  }).then((r) => (r.error?.kind === 'nothing_shared' ? null : r))
}

/** 设计稿在这个地址上还原得出来吗；还原得出来就给出目标画面，供改完源码后比对。 */
export async function target(caseId: string, url: string, changes: ResolvedChange[]): Promise<{ m: Measurement; png: Buffer; dead: string[] }> {
  const c0 = loadCase(caseId)
  if (c0.source.kind !== 'url') throw new Error('只能核对运行中的页面')
  const c: Case = { ...c0, source: { ...c0.source, url } }
  return withBrowser(async (b) => {
    const base = await renderBase(b, c), next = await render(b, c, { changes, ref: base.m })
    // 原值已经不是出设计稿时的那个，或者改了不生效，都说明页面变过。
    const now = new Map(base.m.nodes.map((n) => [n.selector, n])), dead = new Set(splitEffective(next.m, changes).dead.map((x) => x.property + x.selectors[0]))
    const off = changes.filter((x) => dead.has(x.property + x.selectors[0]) || x.selectors.some((s) => { const n = now.get(s); return !n || currentValue(n.style, x.property) !== x.from }))
    return { m: next.m, png: next.png, dead: off.map((x) => `${x.label} 的 ${x.property}`) }
  })
}

/** 页面导航里通往的其他页面。只取导航区的普通链接，跳过退出、删除、导出这类打开就会起作用的地址。 */
export async function neighbours(caseId: string, url: string): Promise<string[]> {
  const c0 = loadCase(caseId)
  if (c0.source.kind !== 'url') return []
  const c: Case = { ...c0, source: { ...c0.source, url } }
  return withBrowser(async (b) => {
    const { page } = await open(b, c)
    const found = await navLinks(page)
    await page.context().close()
    return found.map((x) => x.path)
  })
}

/** 没列进设计稿的页面，改源码前后各看一眼。 */
export async function glance(caseId: string, url: string): Promise<{ m: Measurement; png: Buffer; at: string } | null> {
  const c0 = loadCase(caseId)
  if (c0.source.kind !== 'url') return null
  const c: Case = { ...c0, source: { ...c0.source, url } }
  // 打不开、不稳定的页面不影响主流程，当作没看。
  return withBrowser(async (b) => { const s = await renderBase(b, c); return { m: s.m, png: s.png, at: s.at } }).catch(() => null)
}

/** 打开改完源码的页面，逐个元素和目标画面比对。 */
export async function compareWith(caseId: string, url: string, want: { m: Measurement; png: Buffer }): Promise<{ png: Buffer; broken: string[]; diffs: string[]; pixels: number }> {
  const c0 = loadCase(caseId)
  if (c0.source.kind !== 'url') throw new Error('只能核对运行中的页面')
  const c: Case = { ...c0, source: { ...c0.source, url } }
  return withBrowser(async (b) => {
    const got = await renderBase(b, c), d = diffPng(want.png, got.png)
    return { png: got.png, ...mismatches(want.m, got.m), pixels: d?.ratio ?? 1 }
  })
}

/** 换尺寸后，原来那一屏的内容会落到别的位置，按第一条改动所在的元素找。 */
async function follow(b: Browser, c: Case, run: Run): Promise<Case> {
  if (!run.screen) return c
  const { m } = await render(b, { ...c, screen: 1 }), at = m.nodes.find((n) => run.changes.some((x) => x.selectors.includes(n.selector)) && n.text)
  const last = screens(m)
  return { ...c, screen: at ? Math.min(last, Math.max(0, Math.floor((at.rect.y - (m.lead ?? 0)) / (m.step ?? m.height))) + 1) : 1 }
}

/** 初稿直接渲染当次生成的 HTML，不依赖用户后来确认的基线。 */
async function renderDesign(b: Browser, c: Case, html: string) {
  const next = await render(b, c, { html, audit: true })
  const findings = structuralFindings(next.m, next.blocked)
  for (const a of next.audit) {
    findings.push({ rule: `axe-${a.id}`, level: 'warn', message: `${a.count} 处：${auditHelp(a)}` })
  }
  return { png: next.png, blocked: next.blocked, findings: condense(findings) }
}

/** 同一份初稿或一组改动换个尺寸或深浅色再核对。不调用模型，也不改动原运行的结论。 */
export async function fit(caseId: string, runId: string, sizes: { width: number; height: number }[], colorScheme?: Case['colorScheme']): Promise<{ size: string; findings: Finding[]; dir: string }[]> {
  const run = loadRun(caseId, runId), c0 = loadCase(caseId)
  const html = run.kind === 'design' && run.status !== 'failed' ? readFileSync(join(runDir(caseId, runId), 'candidate.html'), 'utf8') : undefined
  if (!html && !run.changes.length) throw new Error(`${runId} 没有可核对的初稿或属性补丁`)
  return withBrowser((b) => Promise.all(sizes.map(async (s) => {
    const c = await follow(b, { ...c0, viewport: { ...s, scale: c0.viewport.scale }, colorScheme: colorScheme ?? c0.colorScheme }, run)
    const size = `${s.width}x${s.height}${c.colorScheme === 'dark' ? '-dark' : ''}`, dir = join(runDir(caseId, runId), 'fit', size)
    if (html) {
      const next = await renderDesign(b, c, html)
      mkdirSync(dir, { recursive: true })
      writeFileSync(join(dir, 'after.png'), next.png)
      return { size, findings: next.findings, dir }
    }
    try {
      const base = await renderBase(b, c), next = await render(b, c, { changes: run.changes, audit: true, ref: base.m })
      mkdirSync(dir, { recursive: true })
      writeFileSync(join(dir, 'before.png'), base.png); writeFileSync(join(dir, 'after.png'), next.png)
      const { dead } = splitEffective(next.m, run.changes)
      // 原页面在这个尺寸下就已经不正常，改动合不合格都说明不了什么。
      const wide = misfit(base.m) ? [{ rule: 'too-wide', level: 'warn' as const, message: `原页面在这个尺寸下就不是完整布局，核对结论不可靠。${c.source.kind === 'html' ? '快照和导入的页面不会重新运行脚本，由脚本决定的布局不会跟着变；请按这个尺寸另建案例' : '请先看 before.png'}` }] : []
      const findings = condense([...wide, ...verify(c, base, next), ...(dead.length ? [{ rule: 'patch-ineffective', level: 'warn' as const, message: `${dead.length} 条改动在这个尺寸下没有生效或元素不存在` }] : [])])
      return { size, findings, dir }
    } catch (e) { if (e instanceof Unstable) return { size, findings: [{ rule: 'unstable_page', level: 'fail' as const, message: e.message }], dir }; throw e }
  })))
}

/** 找出在任一尺寸下越界的改动并撤掉，存成新版本；原运行不变。 */
export async function fitFix(caseId: string, runId: string, sizes: { width: number; height: number }[], colorScheme?: Case['colorScheme']): Promise<Run> {
  const from = loadRun(caseId, runId), c0 = loadCase(caseId)
  if (!from.changes.length) throw new Error(`${runId} 没有可撤回的属性补丁，请去掉 --fix`)
  const run = newRun(caseId, 'merge')
  run.changes = from.changes
  run.parent = runId
  return stably(run, async (b) => {
    if (from.screen) run.screen = from.screen
    let all: Case[] = [{ ...c0, screen: from.screen ?? c0.screen }, ...(await Promise.all(sizes.map((s) => follow(b, { ...c0, viewport: { ...s, scale: c0.viewport.scale }, colorScheme: colorScheme ?? c0.colorScheme }, from))))]
    const name = (c: Case) => `${c.viewport.width}x${c.viewport.height}`
    let bases = await Promise.all(all.map((c) => renderBase(b, c)))
    const notes: Finding[] = []
    // 原页面在某个尺寸下本来就不正常时，不能拿它来决定撤掉哪些改动。
    const usable = all.map((_, i) => i === 0 || !misfit(bases[i]!.m))
    all.forEach((c, i) => { if (!usable[i]) notes.push({ rule: 'too-wide', level: 'warn', message: `${name(c)}：原页面在这个尺寸下就不是完整布局，没有核对` }) })
    all = all.filter((_, i) => usable[i]); bases = bases.filter((_, i) => usable[i])
    const shoot = (i: number) => render(b, all[i]!, { changes: run.changes, audit: true, ref: bases[i]!.m })
    const fails = (i: number, s: Shot) => verify(all[i]!, bases[i]!, s).filter((f) => f.level === 'fail')
    for (let i = 0; i < all.length; i++) {
      if (!verify(all[i]!, bases[i]!, await shoot(i)).some(trimmable)) continue
      notes.push(...(await trim(b, all[i]!, bases[i]!, run, new Set())).map((f) => ({ ...f, message: `${name(all[i]!)}：${f.message}` })))
    }
    // 撤回可能影响先前的尺寸，最后全部重新核对。
    const last = await Promise.all(all.map((_, i) => shoot(i)))
    for (let i = 1; i < all.length; i++) notes.push(...fails(i, last[i]!).map((f) => ({ ...f, message: `${name(all[i]!)}：${f.message}` })))
    run.baselineSha = sha256(bases[0]!.png)
    finish(run, bases[0]!, last[0]!, [...notes, ...prune(run, last[0]!), ...verify(all[0]!, bases[0]!, last[0]!)])
    saveRun(run)
    return run
  })
}

export function structuralFindings(m: Measurement, blocked: string[]): Finding[] {
  const out: Finding[] = []
  if (!m.nodes.some((n) => n.text)) out.push({ rule: 'empty', level: 'fail', message: '页面没有可见文字' })
  if (m.scrollWidth > m.width) out.push({ rule: 'overflow-x', level: 'fail', message: `横向溢出：${m.scrollWidth}px` })
  if (blocked.length) out.push({ rule: 'external-request', level: 'fail', message: `请求了未提供的资源：${blocked.slice(0, 3).join('、')}` })
  for (const n of m.nodes) if (cutOff(n) > 1) out.push({ rule: 'text-clipped', level: 'warn', message: `文字被裁切：“${n.text}”` })
  return out
}

/** 截图案例：重建可编辑基线。锁定区域直接从原图裁切，不让模型重画。 */
export async function rebuild(caseId: string, o: { agent: AgentId; model?: string; timeoutMs?: number; notes?: string }): Promise<Run> {
  const c = loadCase(caseId)
  if (c.source.kind !== 'image') throw new Error('rebuild 只用于截图案例')
  const src = c.source, dir = caseDir(caseId), file = join(dir, src.path)
  const run = newRun(caseId, 'rebuild')
  run.notes = o.notes
  return withBrowser(async (b) => {
    const { scale, ...size } = c.viewport
    const dataUrl = `data:${extname(file).toLowerCase() === '.png' ? 'image/png' : 'image/jpeg'};base64,${readFileSync(file).toString('base64')}`
    const page = await (await b.newContext({ viewport: size, deviceScaleFactor: scale })).newPage()
    await page.setContent(`<body style="margin:0"><img style="display:block;width:${size.width}px;height:${size.height}px" src="${dataUrl}">`)
    const reference = await page.screenshot()
    mkdirSync(join(dir, 'assets'), { recursive: true })
    for (const r of src.regions ?? []) await page.screenshot({ path: join(dir, 'assets', `${r.id}.png`), clip: { x: r.x, y: r.y, width: r.w, height: r.h } })
    const req = rebuildPrompt(size, src.regions ?? [], o.notes)
    const res = await ask(run, o.agent, req, { image: file, model: o.model, timeoutMs: o.timeoutMs })
    if (!res.ok) return failed(run, res.failure!, res.error!)
    try {
      const html = parseHtml(res.text), next = await render(b, c, { html })
      writeFileSync(join(runDir(caseId, run.id), 'candidate.html'), html)
      const findings = structuralFindings(next.m, next.blocked)
      for (const r of src.regions ?? []) if (!html.includes(`assets/${r.id}.png`)) findings.push({ rule: 'asset-unused', level: 'fail', message: `没有使用原图素材 ${r.id}` })
      finish(run, { ...next, png: reference, blocked: next.blocked }, next, findings)
      const d = diffPng(reference, next.png)
      if (d) run.findings.push({ rule: 'rebuild-diff', level: 'warn', message: `与原图有 ${(d.ratio * 100).toFixed(1)}% 像素不同。这不是还原度评分，请对照原图确认` })
    } catch (e) { return failed(run, 'parse_failed', (e as Error).message) }
    saveRun(run)
    return run
  })
}

/** 新设计：从需求和可选的 DESIGN.md、参考图生成整页初稿。 */
export async function design(caseId: string, o: { agent: AgentId; model?: string; timeoutMs?: number; concept?: string; notes?: string }): Promise<Run> {
  const c = loadCase(caseId)
  if (c.source.kind !== 'brief') throw new Error('design 只用于需求案例；已有界面请用 tune')
  const src = c.source, dir = caseDir(caseId), { scale: _, ...size } = c.viewport
  const run = newRun(caseId, 'design')
  run.direction = o.concept
  run.notes = o.notes
  const designMd = join(dir, 'DESIGN.md')
  const req = designPrompt({ size, brief: readFileSync(join(dir, src.path), 'utf8'), design: existsSync(designMd) ? readFileSync(designMd, 'utf8') : undefined, concept: o.concept, notes: o.notes, hasImage: Boolean(src.reference), dark: c.colorScheme === 'dark' })
  const res = await ask(run, o.agent, req, { ...(src.reference ? { image: join(dir, src.reference) } : {}), model: o.model, timeoutMs: o.timeoutMs })
  if (!res.ok) return failed(run, res.failure!, res.error!)
  return withBrowser(async (b) => {
    try {
      const html = parseHtml(res.text), next = await renderDesign(b, c, html)
      writeFileSync(join(runDir(caseId, run.id), 'candidate.html'), html)
      writeFileSync(join(runDir(caseId, run.id), 'after.png'), next.png)
      run.blockedRequests = next.blocked
      run.findings = next.findings
      run.status = run.findings.some((f) => f.level === 'fail') ? 'rejected' : 'candidate'
    } catch (e) { return failed(run, 'parse_failed', (e as Error).message) }
    saveRun(run)
    return run
  })
}

/** 人工确认一份整页结果作为可编辑基线。旧基线留档，不覆盖丢失。 */
export function accept(caseId: string, runId: string): string {
  const c = loadCase(caseId), run = loadRun(caseId, runId), html = join(runDir(caseId, runId), 'candidate.html')
  if (run.kind !== 'rebuild' && run.kind !== 'design') throw new Error('只有 rebuild 和 design 的结果能成为基线')
  if (!existsSync(html)) throw new Error('这次运行没有生成 HTML')
  if (run.status !== 'candidate') throw new Error(`这次运行没有通过检查：${run.findings.filter((f) => f.level === 'fail').map((f) => f.message).join('；')}`)
  const target = join(caseDir(c.id), 'baseline.html')
  if (existsSync(target)) copyFileSync(target, join(caseDir(c.id), `baseline.${sha256(readFileSync(target)).slice(0, 8)}.html`))
  copyFileSync(html, target)
  return target
}
