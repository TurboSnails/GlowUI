import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { extname, join } from 'node:path'
import { auditDesign } from './design-audit.ts'
import { designPatch, designPicks, verifyDesignPatch } from './design-repair.ts'
import { changeBoxes } from './positions.ts'
import { compareKeyboard, walkKeyboard } from './keyboard.ts'
import { motionFindings, type MotionSample } from './motion.ts'
import { auditFindings, auditPage, distinctAudit, type AuditItem } from './audit.ts'
import type { Browser, Page } from 'playwright-core'
import pixelmatch from 'pixelmatch'
import { PNG } from 'pngjs'
import { runAgent, type AgentId } from './agents.ts'
import { planWidths, type Size } from './breakpoints.ts'
import { pointerBlocks, pointerFindings, type PointerBlock } from './pointer.ts'
import { collectImageNames, imageNameFindings, noteVariableImages } from './image-names.ts'
import { brokenControlErrors, collectControls, noteVariableControls, semanticFindings, type Control } from './controls.ts'
import { issueIndex, lastBatch, reviewOriginal } from './fit-comparison.ts'
import { coveredBy, hideOn, holdClock, openStatic, markRestless, openUrl, runClock, withBrowser, navLinks } from './browser.ts'
import { check, condense, cutOff, DEFAULT_CHECK, designOverlaps, findingText, guard, offDirection, onScreen, issueLocation, overflowFinding, splitEffective, trimmable, unexplained, type Finding, misfit, mismatches, offRight } from './check.ts'
import { designPrompt, parseHtml, rebuildPrompt, tunePrompt, type Mode } from './generate.ts'
import { viaOpenUI } from './openui.ts'
import { linkFindings, noteVariableLinks } from './link-comparison.ts'
import { fieldFindings } from './form-comparison.ts'
import { noteVariableSubmissions } from './form-submission.ts'
import { markScroller, measure, measurePage, screens, scrollPage, type ComparedPage, type Measurement } from './measure.ts'
import { DIRECTIONS, groupNodes, mergeChanges, parseChanges, parseUnmet, resolveChanges, toCss, currentValue, type Direction, type ResolvedChange } from './patch.ts'
import { watchedColors, type Recheck } from './recheck.ts'
import { readingContrast } from './reading-contrast.ts'
import { adjustText, readingDir, readingFindings, readingModes, readingSchemes, saveReading, type ReadingReport } from './reading.ts'
import { baselineHtml, caseDir, fitDir, loadCase, loadRun, newRun, runDir, saveExchange, saveRun, sha256, storedPath, writeJson, type Case, type FitRecord, type Run } from './store.ts'

const BIN: Record<AgentId, string> = { claude: 'claude', codex: 'codex', cursor: 'cursor-agent' }
export function agentVersion(a: AgentId): string {
  try { return execFileSync(BIN[a], ['--version'], { encoding: 'utf8', timeout: 20_000 }).trim().split('\n')[0]! } catch { return '未安装' }
}

type Comparison = 'project'|'rewrite'
type Shot = ComparedPage & { pointer: PointerBlock[]; controls?: Control[]; png: Buffer; blocked: string[]; lockedSelectors: string[]; audit: AuditItem[]; focus: Finding[]; doubts: Finding[]; plain: Measurement | null; /** 最后停在哪个地址，可能被页面自己跳转过。 */ at: string }

/** 页面自己在变，差异无法归因给补丁。 */
class Unstable extends Error {
  constructor(why: string) { super(`未打补丁时页面多次渲染不一致：${why}。请重新建案例并加 --freeze，把页面存成静态快照`) }
}
const STILL = { maxShift: 1, maxHeightChange: 1 }
const ATTEMPTS = 4

// 比较同一页面的多次加载，避免把随机生成的选项、默认值等归因给源码改动。
function stability(before: ComparedPage, after: ComparedPage) {
  const changes = check(before.m, after.m, STILL)
  if (before.fields.length || after.fields.length || before.submission.bindings.length || after.submission.bindings.length ||
      before.submission.uploads.length || after.submission.uploads.length || before.submission.native || after.submission.native) {
    noteVariableSubmissions(after,before,'repeat')
    changes.push(...fieldFindings(before, after, 'project').filter(f => f.level === 'fail'))
  }
  return changes
}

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
async function measureAt(page: Page, ref?: Measurement, o: { reading?: boolean; withPaths?: boolean; compare?: Comparison } = {}): Promise<ComparedPage> {
  const read = () => measurePage(page, !!o.reading, !!o.withPaths, o.compare)
  const shot = await read(), { m } = shot
  if (!ref?.top) return shot
  const by = new Map(m.nodes.map((n) => [n.selector, n]))
  const mark = ref.nodes.find((n) => n.text && !n.pinned && n.rect.y >= ref.top && onScreen(ref, n) && by.has(n.selector))
  const to = mark ? ref.top + by.get(mark.selector)!.rect.y - mark.rect.y : ref.top
  if (Math.abs(to - m.top) < 0.5) return shot
  await scrollPage(page, to)
  return read()
}

/**
 * 打开案例。运行中的页面每次加载可能落在不同状态（例如侧栏自动滚动的时机不同），
 * 给了 ref 就先核对原版与它一致，不一致就重新加载，避免把页面自身的波动算到候选头上。
 */
async function open(b: Browser, c: Case, html?: string, ref?: ComparedPage, compare?: Comparison): Promise<{ page: Page; blocked: string[] }> {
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
    const f = ref ? stability(ref, await measureAt(page, undefined, { compare })) : []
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
async function render(b: Browser, c: Case, o: { css?: string; changes?: ResolvedChange[]; html?: string; locked?: string[]; audit?: boolean; keyboard?: boolean; controls?: boolean; withPaths?: boolean; compare?: Comparison; ref?: ComparedPage } = {}): Promise<Shot> {
  const { page, blocked } = await open(b, c, o.html, o.ref, o.compare)
  const css = o.css ?? (o.changes && toCss(o.changes, true))
  const style = css ? await page.addStyleTag({ content: css }) : null, live = c.source.kind === 'url' && !o.html
  if (style && live) await calm(page)
  const snapshot = await measureAt(page, o.ref?.m, { withPaths: o.withPaths || o.controls, compare: o.compare })
  const { m } = snapshot
  const audit = o.audit ? await auditPage(page,m) : [], unsure = o.audit && !css ? await doubts(page, c, m) : []
  const pointer = o.audit ? await pointerBlocks(page) : []
  const compareSemantics=o.audit && (o.controls || o.compare)
  const controls = compareSemantics ? await collectControls(page,m) : undefined
  const imageNames = compareSemantics ? await collectImageNames(page,m,audit) : undefined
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
    const f = stability(o.ref, await measureAt(page, o.ref.m, { compare: o.compare }))
    if (f.length) { markRestless(c.source.url); await page.context().close(); throw new Unstable(f[0]!.message) }
  }
  try {
    const focus = o.keyboard && o.html ? compareKeyboard(await walkKeyboard(page)).findings : []
    return { ...snapshot, png, blocked, pointer, controls, imageNames, lockedSelectors, audit:distinctAudit(audit,controls), focus, doubts: unsure, plain, at }
  } finally { await page.context().close() }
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
async function renderBase(b: Browser, c: Case, options: { controls?: boolean; compare?: Comparison } = {}): Promise<Shot> {
  const one = () => render(b, c, { locked: c.locked, audit: true, ...options })
  if (c.source.kind !== 'url') return one()
  const shots = await Promise.all([one(), one()])
  let why = ''
  for (let n = 1; ; n++) {
    const last = shots[n]!
    for (const s of shots.slice(0, n)) {
      const f = stability(s, last)
      if (!f.length) {
        noteVariableLinks(s,last,'repeat')
        noteVariableSubmissions(s,last,'repeat')
        noteVariableControls(s.controls,last.controls)
        noteVariableImages(s.imageNames,last.imageNames)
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

function finish(run: Run, base: Shot, next: Shot, findings: Finding[], design?: string): Run {
  if (design) run.designAudit = auditDesign(design, next.m)
  const dir = runDir(run.case, run.id)
  writeFileSync(join(dir, 'before.png'), base.png)
  writeFileSync(join(dir, 'after.png'), next.png)
  // 测量用整页坐标，标注用截图像素。滚动后要减掉本屏的起点。
  const m = next.m, sx = next.png.readUInt32BE(16) / m.width, sy = next.png.readUInt32BE(20) / m.height
  writeJson(join(dir, 'elements.json'), m.nodes.filter((n) => onScreen(m, n)).map(({ selector, text, tag, rect: r }) =>
    ({ selector, text, tag, x: r.x * sx, y: (r.y - m.top) * sy, w: r.w * sx, h: r.h * sy })))
  if (run.changes.length) writeJson(join(dir, 'positions.json'), changeBoxes(run, base.m, next.m))
  const d = diffPng(base.png, next.png)
  if (d) writeFileSync(join(dir, 'diff.png'), d.png)
  if (d && run.kind !== 'rebuild') findings.push(...unexplained(base.m, next.m, d.ratio))
  run.blockedRequests = next.blocked
  run.findings = findings = condense(findings)
  if (next.blocked.length > base.blocked.length) run.findings.push({ rule: 'external-request', level: 'fail', message: `候选请求了外部资源：${next.blocked.slice(0, 3).join('、')}` })
  if (d?.identical) run.findings.push({ rule: 'no-change', level: 'fail', message: '候选与原版像素完全相同' })
  // 实测 42 个可评审方案：肉眼看不出的两个是 0.009 和 0.055，其余最低 0.124。
  else if (d && run.kind !== 'rebuild' && d.mean < 0.1) run.findings.push({ rule: 'subtle', level: 'warn', message: '改动很小，肉眼几乎看不出。想要更明显可用 --notes 说明' })
  run.status = run.findings.some((f) => f.level === 'fail') ? 'rejected' : 'candidate'
  return run
}

/** 几何越界或对比度跌破标准时，在同一页面里逐条试撤，尽量少撤（贪心，不保证最少）。只切换样式，不重新加载，也不调用模型。 */
async function trim(b: Browser, c: Case, base: Shot, run: Run, locked: Set<string>): Promise<Finding[]> {
  const { page } = await open(b, c, undefined, base)
  await page.addStyleTag({ content: '/*glowui*/' })
  /** 0 表示没有这类问题；先比问题数，再比最大位移。 */
  const cost = async (list: ResolvedChange[]) => {
    await page.evaluate((css) => { [...document.querySelectorAll('style')].find((s) => s.textContent!.startsWith('/*glowui*/'))!.textContent = '/*glowui*/' + css }, toCss(list, true))
    const bad = check(base.m, (await measureAt(page, base.m)).m, { ...DEFAULT_CHECK, ...c.check }).filter(trimmable)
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
  return [...check(base.m, next.m, { ...DEFAULT_CHECK, ...c.check }), ...motionFindings(next.m,base.m.motion), ...auditFindings(next.audit, base.audit), ...pointerFindings(next.pointer, base.pointer), ...(locked.size ? guard(base.m, next.m, (n) => locked.has(n.selector), 'locked-changed') : [])]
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
    const matches = (n: Measurement['nodes'][number]) => n.selector === s || n.structure === s
    const g = groups.find(x => x.some(matches)), n = g?.find(matches)
    if (!g || !n) return ''
    return `${g[0]!.ref}${g.length > 1 ? `（这一行共 ${g.length} 个同类，点的是其中一个${n.about ? `，只改这种内容写 ${g[0]!.ref}=${n.about}` : ''}${n.col ? `，只改这一列写 ${n.ref}@col` : ''}）` : ''} `
  })
}

function rewriteFindings(c: Case, base: Shot, next: Shot, properties: string[]) {
  return [...verify(c, base, next), ...linkFindings(base,next), ...fieldFindings(base,next,'project'), ...semanticFindings(base.controls,next.controls), ...imageNameFindings(base.imageNames,next.imageNames), ...offDirection(base.m, next.m, properties)]
}

function briefDesign(c: Case): string | undefined {
  if (c.source.kind !== 'brief') return
  const file = storedPath(join(caseDir(c.id), 'DESIGN.md'))
  return existsSync(file) ? readFileSync(file, 'utf8') : undefined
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
  const design = o.design ?? briefDesign(c)
  const run = newRun(caseId, 'tune')
  if (design || c.source.kind === 'brief') run.designSha = design ? sha256(design) : null
  Object.assign(run, { direction: direction.id, mode, concept: o.concept, notes: o.notes, scope: o.scope, parent: o.parent, generator: via, pairId: o.pairId, ...(screen > 1 ? { screen } : {}) })
  return stably(run, async (b) => {
    const base = await renderBase(b, c, { compare: mode==='html' ? 'rewrite' : undefined })
    const from = parent ? await render(b, c, { css: toCss(parent.changes, true), locked: c.locked, ref: base, withPaths: o.notes?.includes('⟦body') }) : base
    run.baselineSha = sha256(base.png)
    const image = join(runDir(caseId, run.id), 'input.png')
    writeFileSync(image, from.png)
    let scoped: Set<string> | null = null
    if (o.scope) {
      const r = await render(b, c, { locked: [o.scope], ref: base })
      scoped = new Set(r.lockedSelectors)
      if (!scoped.size) return failed(run, 'bad_scope', `范围选择器没有命中元素：${o.scope}`)
    }
    const lockedSet = new Set(from.lockedSelectors)
    const locked = (s: string) => lockedSet.has(s) || (scoped !== null && !scoped.has(s))
    const hidden = groupNodes(from.m, locked).filter((g) => !locked(g[0]!.selector) && !g.some((n) => onScreen(from.m, n))).flat().filter((n) => n.text).length
    const below: Finding[] = hidden ? [{ rule: 'below-fold', level: 'warn', message: `这一屏之外有 ${hidden} 段文字没有参与微调（整页约 ${screens(from.m)} 屏）。可用 --screen 指定第几屏` }] : []
    below.push(...base.doubts)
    const source = mode === 'html' ? baselineHtml(c) : undefined
    const req = tunePrompt({
      mode, measurement: from.m, direction, locked, notes: o.notes && pointed(o.notes, from.m, locked),
      design, maxShift: c.check?.maxShift, html: via === 'openui' ? '（见上方 HTML）' : source,
    })
    const opt = { image, model: o.model, timeoutMs: o.timeoutMs }
    let upstream: string | null = null, res
    if (via === 'openui' && source !== undefined) {
      const out = await viaOpenUI({ query: req.prompt, html: source, imageDataUrl: `data:image/png;base64,${from.png.toString('base64')}`, exchange: (r) => ask(run, o.agent, r, opt) })
      upstream = out.html
      res = out.result
    } else res = await ask(run, o.agent, req, opt)
    if (!res.ok) return failed(run, res.failure!, res.error!)
    try {
      if (mode === 'html') {
        const html = parseHtml(upstream ?? res.text)
        writeFileSync(join(runDir(caseId, run.id), 'candidate.html'), html)
        const next = await render(b, c, { html, audit: true, compare: 'rewrite' })
        finish(run, base, next, rewriteFindings(c,base,next,direction.properties), design)
      } else {
        const { accepted, rejected } = resolveChanges(from.m, direction, parseChanges(res.text), locked)
        run.rejectedChanges = rejected
        below.push(...parseUnmet(res.text).map((x): Finding => ({ rule: 'unmet', level: 'warn', message: `没做到：${x}` })))
        if (!accepted.length) return failed(run, 'no_valid_change', '模型没有给出可用的改动')
        run.changes = mergeChanges(parent?.changes ?? [], accepted)
        let next = await render(b, c, { changes: run.changes, audit: true, ref: base })
        const trimmed = verify(c, base, next).some(trimmable) ? await trim(b, c, base, run, new Set((parent?.changes ?? []).map((x) => `${x.selectors[0]}|${x.property}`))) : []
        if (trimmed.length) next = await render(b, c, { changes: run.changes, audit: true, ref: base })
        finish(run, base, next, [...trimmed, ...prune(run, next), ...verify(c, base, next), ...below], design)
      }
    } catch (e) { if (e instanceof Unstable) throw e; return failed(run, 'parse_failed', (e as Error).message) }
    saveRun(run)
    return run
  })
}

// 用浏览器补齐省略的 head。把 style 追加到正文会破坏 :last-child 等选择器。
async function repairedHtml(b: Browser, html: string, changes: ResolvedChange[]) {
  const page = await b.newPage({javaScriptEnabled:false, offline:true})
  try {
    return await page.evaluate(({html,css}) => {
      const doc = new DOMParser().parseFromString(html,'text/html')
      const style = doc.createElement('style')
      style.textContent = css
      doc.head.append(style)
      const type = doc.doctype ? new XMLSerializer().serializeToString(doc.doctype) : ''
      return type + doc.documentElement.outerHTML
    }, {html,css:toCss(changes,true)})
  } finally { await page.context().close() }
}

/** 以原方案重新实测，全组选项都能应用才另存。初稿直接生成新的静态页面，不替换已确认的基线。 */
export async function repairDesign(parent: Run, spec: string, input: unknown, stopped?: () => boolean): Promise<Run> {
  const caseId = parent.case, original = loadCase(caseId)
  const c = { ...original, screen: parent.screen ?? original.screen ?? 1 }
  const draft = parent.kind === 'design', rewrite = parent.mode === 'html'
  const whole = draft || rewrite
  if (parent.status === 'failed' || !parent.designAudit || (whole ? c.source.kind !== 'brief' : !parent.changes.length))
    throw new Error('请选择有设计规范验收结果的方案')
  if (!spec || sha256(spec) !== parent.designSha) throw new Error('设计规范已更新，请按新规范出稿后再修正')
  const picks = designPicks(parent.designAudit, input)
  const path = (name: string) => storedPath(join(runDir(caseId,parent.id),name))
  const html = whole ? readFileSync(path('candidate.html'),'utf8') : undefined
  const expected = sha256(readFileSync(path('after.png')))
  return withBrowser(async b => {
    const compare = rewrite ? 'rewrite' : undefined
    const base = draft ? await render(b,c,{html,locked:c.locked,audit:true,controls:true}) : await renderBase(b,c,{compare})
    if (!draft && parent.baselineSha !== sha256(base.png)) throw new Error('原页面已变化，请在最新页面上重新出稿')
    const from = draft ? base : rewrite ? await render(b,c,{html,locked:c.locked,compare})
      : await render(b,c,{changes:parent.changes,locked:c.locked,ref:base})
    if (sha256(from.png) !== expected) throw new Error('当前画面与方案截图不同，请重新出稿后再修正')
    const patch = designPatch(spec,from.m,from.lockedSelectors,parent.designAudit!,picks)
    if (stopped?.()) throw new Error('已停止')
    const changes = whole ? [] : mergeChanges(parent.changes,patch.changes)
    const candidate = whole ? await repairedHtml(b,html!,patch.changes) : undefined
    const next = whole
      ? await render(b,c,{html:candidate,audit:true,keyboard:draft,controls:draft,compare})
      : await render(b,c,{changes,audit:true,ref:base})
    if (stopped?.()) throw new Error('已停止')
    verifyDesignPatch(next.m,patch.changes)
    if (!whole && !splitEffective(next.m,changes).live.length)
      throw new Error('修正后与原页面一致，无需另存，请直接使用原页面')
    const run = newRun(caseId,draft ? 'design' : rewrite ? 'tune' : 'merge')
    run.parent = parent.id
    run.designSha = parent.designSha
    run.designRepair = patch.summary
    if (parent.screen) run.screen = parent.screen
    if (whole) writeFileSync(join(runDir(caseId,run.id),'candidate.html'),candidate!)
    if (draft) {
      run.direction = '规范修正'
      writeFileSync(join(runDir(caseId,run.id),'after.png'),next.png)
      run.blockedRequests = next.blocked
      run.findings = condense([...designFindings(next), ...verify(c,base,next)])
      run.status = run.findings.some(f => f.level === 'fail') ? 'rejected' : 'candidate'
      run.designAudit = auditDesign(spec,next.m)
    } else if (rewrite) {
      run.mode = 'html'
      run.direction = parent.direction
      run.baselineSha = parent.baselineSha
      const properties = findDirection(c,parent.direction!).properties.concat(patch.changes.map(x => x.property))
      finish(run,base,next,rewriteFindings(c,base,next,properties),spec)
    } else {
      run.changes = changes
      run.baselineSha = parent.baselineSha
      finish(run,base,next,[...prune(run,next),...verify(c,base,next)],spec)
    }
    saveRun(run)
    return run
  })
}

/** 从多个候选里挑选改动合成新版本。不混入原候选的评分。 */
export async function merge(caseId: string, picks: { run: string; indexes?: number[] }[], project?: { stopped: () => boolean }): Promise<Run> {
  const c0 = loadCase(caseId), screens = new Set<number>(), bases = new Set<string>()
  const groups: ResolvedChange[][] = picks.map((p) => {
    const { changes, screen, baselineSha } = loadRun(caseId, p.run)
    if (baselineSha) bases.add(baselineSha)
    screens.add(screen ?? c0.screen ?? 1)
    if (!changes.length) throw new Error(`${p.run} 没有属性补丁，不能合并`)
    return p.indexes ? p.indexes.map((i) => { if (!changes[i]) throw new Error(`${p.run} 没有第 ${i} 条改动`); return changes[i]! }) : changes
  })
  const changes = mergeChanges(...groups)
  if (!changes.length) throw new Error('没有选中任何改动')
  const run = newRun(caseId, 'merge')
  run.changes = changes
  run.parent = picks.map((p) => p.run).join('+')
  if (project) run.combination = picks.map(({run, indexes}, i) => ({run, indexes:indexes ?? groups[i]!.map((_, j) => j)}))
  return stably(run, async (b) => {
    // 来自不同屏的改动，每一屏都要核对；截图用第一屏。
    const [first, ...rest] = [...screens].sort((x, y) => x - y), notes: Finding[] = []
    const shoot = async (screen: number) => { const c: Case = { ...c0, screen }, base = await renderBase(b, c); return { c, base, next: await render(b, c, { changes, audit: true, ref: base }) } }
    const { c, base, next } = await shoot(first!)
    for (const n of rest) { const r = await shoot(n); notes.push(...verify(r.c, r.base, r.next).map(f => ({ rule: f.rule, level: f.level, message: `第 ${n} 屏：${findingText(f)}` }))) }
    if (first! > 1) run.screen = first
    if (project?.stopped()) throw new Error('已停止')
    run.baselineSha = sha256(base.png)
    if (project && [...bases].some(sha => sha !== run.baselineSha)) notes.push({
      rule: 'baseline-changed', level: 'warn', message: '当前页面和原方案的改前画面不同，请对照截图确认改动的位置。'
    })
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
  return withBrowser(async (b) => { const base = await renderBase(b, c); return (await render(b, c, { changes, ref: base })).m })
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
    const next = await render(b, c, { changes: run.changes, audit: true, ref: base })
    finish(run, base, next, [...prune(run, next), ...verify(c, base, next)])
    saveRun(run)
    return run
  }).then((r) => (r.error?.kind === 'nothing_shared' ? null : r))
}

/** 设计稿在这个地址上还原得出来吗；还原得出来就给出目标画面，供改完源码后比对。 */
export async function target(caseId: string, url: string, changes: ResolvedChange[], size?: Size): Promise<ComparedPage & { png: Buffer; baseAudit: AuditItem[]; basePointer: PointerBlock[]; baseControls?:Control[]; baseMotion?:MotionSample[]; dead: string[]; misfit: boolean }> {
  const c0 = loadCase(caseId)
  if (c0.source.kind !== 'url') throw new Error('只能核对运行中的页面')
  const c: Case = { ...c0, viewport: { ...c0.viewport, ...size }, source: { ...c0.source, url } }
  return withBrowser(async (b) => {
    const base = await renderBase(b, c, { compare: 'project' }), next = await render(b, c, { changes, ref: base, compare: 'project' })
    noteVariableLinks(next,base,'styled')
    noteVariableSubmissions(next,base,'styled')
    // 原值已经不是出设计稿时的那个，或者改了不生效，都说明页面变过。
    const now = new Map(base.m.nodes.map((n) => [n.selector, n])), dead = new Set(splitEffective(next.m, changes).dead.map((x) => x.property + x.selectors[0]))
    const off = changes.filter((x) => dead.has(x.property + x.selectors[0]) || x.selectors.some((s) => { const n = now.get(s); return !n || currentValue(n.style, x.property) !== x.from }))
    return { m: next.m, fields: next.fields, submission: next.submission, links: next.links, png: next.png, baseAudit: base.audit, basePointer:base.pointer, baseControls:base.controls, imageNames:base.imageNames, baseMotion:base.m.motion, misfit: misfit(base.m), dead: off.map((x) => `${x.label} 的 ${x.property}`) }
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
export async function glance(caseId: string, url: string): Promise<ComparedPage & { png: Buffer; audit: AuditItem[]; pointer:PointerBlock[]; controls?:Control[]; at: string } | null> {
  const c0 = loadCase(caseId)
  if (c0.source.kind !== 'url') return null
  const c: Case = { ...c0, source: { ...c0.source, url } }
  // 打不开、不稳定的页面不影响主流程，当作没看。
  return withBrowser(async (b) => { const s = await renderBase(b, c, { compare: 'project' }); return { m: s.m, fields: s.fields, submission: s.submission, links: s.links, png: s.png, audit: s.audit, pointer:s.pointer, controls:s.controls, imageNames:s.imageNames, at: s.at } }).catch(() => null)
}

/** 打开改完源码的页面，逐个元素和目标画面比对。 */
export async function compareWith(caseId: string, url: string, want: ComparedPage & { png: Buffer; baseAudit: AuditItem[]; basePointer:PointerBlock[]; baseControls?:Control[]; baseMotion?:MotionSample[] }): Promise<{ png: Buffer; broken: string[]; diffs: string[]; pixels: number; accessibility: Finding[] }> {
  const c0 = loadCase(caseId)
  if (c0.source.kind !== 'url') throw new Error('只能核对运行中的页面')
  const c: Case = { ...c0, viewport: { ...c0.viewport, width: want.m.width, height: want.m.height }, source: { ...c0.source, url } }
  return withBrowser(async (b) => {
    const got = await renderBase(b, c, { compare: 'project' }), d = diffPng(want.png, got.png)
    // 设计稿已套用样式，原始控件坐标不能标在设计稿上。仅在改后实拍中定位。
    const findings = [...fieldFindings(want, got, 'project'), ...linkFindings(want, got)]
    const semantics = semanticFindings(want.baseControls,got.controls,false)
    const { broken, diffs } = mismatches(want.m, got.m)
    broken.unshift(...findings.concat(semantics).filter(f => f.level === 'fail').map(f => findingText(f)))
    return { png: got.png, broken, diffs, accessibility: [...findings.filter(f => f.level === 'warn'), ...motionFindings(got.m,want.baseMotion), ...auditFindings(got.audit, want.baseAudit), ...pointerFindings(got.pointer,want.basePointer), ...semantics.filter(f=>f.level==='warn'), ...imageNameFindings(want.imageNames,got.imageNames)], pixels: d?.ratio ?? 1 }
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
async function renderDesign(b: Browser, c: Case, html: string, keyboard = false) {
  const next = await render(b, c, { html, audit: true, keyboard, controls:true })
  return { m: next.m, png: next.png, blocked: next.blocked, findings: designFindings(next) }
}

function designFindings(next: Shot) {
  const findings = [...structuralFindings(next.m, next.blocked), ...designOverlaps(next.m)]
  findings.push(...brokenControlErrors(next.controls), ...auditFindings(next.audit), ...pointerFindings(next.pointer), ...next.focus)
  return condense(findings)
}

type ReadingOptions = { size?: Size; dark?: boolean; screen?: number; progress?: (s: string) => void }

/** 每组落盘后再开始下一组。项目页重试同一批检查时跳过已保存的配色。 */
export function readingBatch(caseId: string, runId: string | undefined, { scheme, ...options }: ReadingOptions & { scheme?: unknown }) {
  const schemes = readingSchemes(scheme, options.dark)
  const reports: ReadingReport[] = []
  const check = async () => {
    while (reports.length < schemes.length) {
      const dark = schemes[reports.length]
      const prefix = schemes.length > 1 ? `${reports.length+1}/2 ${dark ? '深色' : '浅色'} · ` : ''
      const progress = (label: string) => options.progress?.(prefix + label)
      progress('正在检查阅读设置')
      reports.push(await reading(caseId, runId, { ...options, dark, progress }))
    }
  }
  return { reports, check }
}

/** 只在独立标签页里改变阅读设置。两次都从同一个正常画面开始，不改变案例和方案的结论。 */
export async function reading(caseId: string, runId?: string, options: ReadingOptions = {}): Promise<ReadingReport> {
  const source = loadCase(caseId), run = runId === undefined ? undefined : loadRun(caseId, runId)
  if (run?.status === 'failed') throw new Error('请选择有画面的方案')
  const c = { ...source, screen: options.screen ?? run?.screen ?? source.screen ?? 1, viewport: { ...source.viewport, ...options.size }, colorScheme: options.dark === undefined ? source.colorScheme : options.dark ? 'dark' as const : 'light' as const }
  const html = run && (run.kind === 'design' || run.kind === 'rebuild' || run.mode === 'html')
    ? readFileSync(join(runDir(caseId, run.id), 'candidate.html'), 'utf8') : undefined
  if (run && html === undefined && !run.changes.length) throw new Error('这一版没有可检查的改动')
  return captureReading(c, readingDir(caseId, runId), options.progress, {html, run, plan:run?.recheck})
}

/** 在副本实际运行的页面上复查，绝不在已改过的源码上再打一次方案补丁。 */
export function appliedReading(caseId: string, url: string, settings: ReadingReport, dir: string, progress: (s: string) => void, plan?:Recheck) {
  const c = loadCase(caseId)
  if (c.source.kind !== 'url') throw new Error('只能核对运行中的页面')
  const { width, height, screen, dark } = settings
  if (![width, height, screen].every(n => Number.isSafeInteger(n) && n > 0)) throw new Error('检查参数已失效，请重新检查')
  return captureReading({ ...c, source: { ...c.source, url }, viewport: { width, height, scale: c.viewport.scale },
    screen, colorScheme: dark ? 'dark' : 'light' }, dir, progress, {plan})
}

function checkSize({ width, height }: Size, scale: number) {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 ||
      width > 8192 || height > 8192 || width * height * scale ** 2 > 32e6) throw new Error('检查尺寸无效或过大，请调整宽高')
}

async function captureReading(c: Case, dir: string, progress: ((s: string) => void) | undefined,
  {html,run,plan}:{html?:string;run?:Run;plan?:Recheck}): Promise<ReadingReport> {
  const { width, height, scale } = c.viewport
  checkSize(c.viewport, scale)
  const screenshots = new Map<string, Buffer>()
  const tests: ReadingReport['tests'] = []
  const contrast: NonNullable<ReadingReport['contrast']> = {findings:[]}
  await withBrowser(async b => {
    const { page } = await open(b, c, html)
    try {
      const live = !html && c.source.kind === 'url'
      if (run && html === undefined) {
        await page.addStyleTag({ content: toCss(run.changes, true) })
        if (live) await calm(page)
      }
      const base = await measure(page, true), basePointer = await pointerBlocks(page)
      screenshots.set('normal', await page.screenshot({ animations: 'disabled' }))
      progress?.('正在检查原字号对比度')
      const watched=watchedColors(plan,{width,height,screen:c.screen ?? 1,dark:c.colorScheme==='dark'})
      Object.assign(contrast,await readingContrast(page, base, watched, run || watched.length ? c.id : undefined))
      for (const mode of readingModes) {
        progress?.(mode === 'large' ? '正在检查大字' : '正在检查文字间距')
        const reset = await adjustText(page, mode)
        try {
          if (live) await calm(page)
          const { m: next } = await measureAt(page, base, { reading: true })
          const blocked = pointerFindings(await pointerBlocks(page),basePointer)
          tests.push({ mode, findings: [...readingFindings(base, next, mode), ...condense(blocked)] })
          screenshots.set(mode, await page.screenshot({ animations: 'disabled' }))
        } finally {
          await reset.evaluate(restore => restore())
          await reset.dispose()
        }
        if (live) await calm(page)
        await scrollPage(page, base.top)
        if (check(base, await measure(page, true), STILL).length) throw new Error('恢复字号后页面已变化，无法可靠比较，请等页面稳定后重试')
      }
    } finally { await page.context().close() }
  })
  progress?.('正在保存阅读检查')
  // 保存时计算一次，选择配色记录时不用为判断画面是否相同而重新读取全部图片。
  const imageHashes = Object.fromEntries([...screenshots].map(([mode, png]) => [mode, sha256(png)]))
  const report: ReadingReport = { width, height, screen: c.screen ?? 1, dark: c.colorScheme === 'dark', checkedAt: Date.now(), tests, imageHashes, contrast }
  saveReading(dir, report, screenshots)
  return report
}

function fitSource(caseId: string, runId?: string) {
  const c = loadCase(caseId)
  if (runId === undefined) {
    if (c.source.kind !== 'html' && c.source.kind !== 'url') throw new Error('原页面检查需要网页文件或网址。检查初稿请指定运行编号')
    return { c }
  }
  const run = loadRun(caseId, runId)
  const html = run.kind === 'design' && run.status !== 'failed' ? readFileSync(join(runDir(caseId, runId), 'candidate.html'), 'utf8') : undefined
  if (!html && !run.changes.length) throw new Error(`${runId} 没有可核对的初稿或属性补丁`)
  return { run, c, html }
}

/** 先确定全部尺寸，网页端可在写任何截图前校验对应的文件路径。 */
export async function planFit(caseId: string, runId: string | undefined, sizes: Size[], breakpoints: boolean, colorScheme?: Case['colorScheme']) {
  if (!breakpoints) return { sizes, note: undefined }
  const { c, html, run } = fitSource(caseId, runId)
  return withBrowser(async (b) => {
    const { page } = await open(b, { ...c, screen: 1, colorScheme: colorScheme ?? c.colorScheme }, html)
    try { return await planWidths(page, sizes, run && !html ? toCss(run.changes, true) : undefined) }
    finally { await page.context().close() }
  })
}

/** 实时网页每个尺寸还要重复加载以排除不稳定页面，限制同时打开的标签页数量。 */
async function batches<T, R>(items: T[], task: (item: T, index: number) => Promise<R>, progress?: (done: number, total: number) => void) {
  const out: R[] = []
  for (let i = 0; i < items.length; i += 3) {
    progress?.(i, items.length)
    const batch = await Promise.all(items.slice(i, i + 3).map((x, j) => task(x, i + j)))
    out.push(...batch)
  }
  return out
}

/** 原网页没有改前画面。横向溢出本身就是检查结果，不能被微调时的“无法判断”覆盖。 */
function originalFindings(base: Shot) {
  const findings = [...structuralFindings(base.m, []), ...designOverlaps(base.m), ...brokenControlErrors(base.controls), ...auditFindings(base.audit), ...pointerFindings(base.pointer)]
  if (!base.controls) findings.push({ rule:'controls-unavailable', level:'warn', message:'未能读取完整的操作入口，请手动核对按钮和链接' })
  if (base.blocked.length) findings.push({ rule: 'external-request', level: 'warn', message: `有 ${base.blocked.length} 个资源请求被拦截，请核对截图是否完整` })
  for (const doubt of base.doubts) {
    if (doubt.rule === 'too-wide') {
      if (base.m.scrollWidth <= base.m.width) findings.push({ ...doubt, rule: 'offscreen-text' })
    } else findings.push(doubt)
  }
  return { findings: condense(findings), issues: issueIndex(findings, base.audit) }
}

type FitProgress = (done: number, total: number) => void
type FitOptions = {
  runId?: string
  colorScheme?: Case['colorScheme']
  progress?: FitProgress
  note?: string
  baseline?: { id: string; latest: number; records: Map<string, FitRecord> }
}

/** 沿用确实查过的宽度，修复后旧的断点可能已经消失。 */
export function repeatFit(caseId: string, against: string, progress?: FitProgress, expected?: number) {
  const { rows, dark, latest } = lastBatch(against, expected)
  const records = new Map(rows.map(x => [x.size, x.record]))
  const sizes = rows.map(({width, height}) => ({width, height}))
  return runFit(caseId, sizes, { colorScheme:dark ? 'dark' : 'light', progress, baseline:{ id:against, latest, records } })
}

/** 原网页、初稿或一组改动换个尺寸或深浅色再核对。不调用模型，也不改动原运行的结论。 */
export function fit(caseId: string, runId: string | undefined, sizes: Size[], colorScheme?: Case['colorScheme'], progress?: FitProgress, note?: string) {
  return runFit(caseId, sizes, {runId, colorScheme, progress, note})
}

async function runFit(caseId: string, sizes: Size[], {runId, colorScheme, progress, note, baseline}: FitOptions) {
  const { run, c: c0, html } = fitSource(caseId, runId)
  const root = fitDir(caseId, runId), scan = storedPath(join(root, 'scan.json'))
  const manifest = !run && storedPath(join(root, 'batch.json'))
  const scheme = colorScheme ?? c0.colorScheme
  const targets = sizes.map(s => {
    checkSize(s, c0.viewport.scale)
    const size = `${s.width}x${s.height}${scheme === 'dark' ? '-dark' : ''}`, dir = join(root, size)
    for (const file of ['before.png', 'after.png', 'result.json']) storedPath(join(dir, file))
    return { size, dir, target: { ...c0, viewport: { ...s, scale: c0.viewport.scale }, colorScheme: scheme } }
  })
  const results: SizeShot[] = await withBrowser((b) => batches(targets, async ({ size, dir, target }) => {
    const c = run ? await follow(b, target, run) : target
    if (html) {
      const next = await renderDesign(b, c, html)
      return { size, screen: c.screen, findings: next.findings, dir, after: next.png }
    }
    try {
      const base = await renderBase(b, c, { controls: !run })
      if (!run) return { size, screen: c.screen, controls: base.controls, imageNames:base.imageNames, ...originalFindings(base), dir, after: base.png }
      const next = await render(b, c, { changes: run.changes, audit: true, ref: base })
      const { dead } = splitEffective(next.m, run.changes)
      // 原页面在这个尺寸下就已经不正常，改动合不合格都说明不了什么。
      const wide = misfit(base.m) ? [{ rule: 'too-wide', level: 'warn' as const, message: `原页面在这个尺寸下就不是完整布局，核对结论不可靠。${c.source.kind === 'html' ? '快照和导入的页面不会重新运行脚本，由脚本决定的布局不会跟着变；请按这个尺寸另建案例' : '请先看 before.png'}` }] : []
      const findings = condense([...wide, ...verify(c, base, next), ...(dead.length ? [{ rule: 'patch-ineffective', level: 'warn' as const, message: `${dead.length} 条改动在这个尺寸下没有生效或元素不存在` }] : [])])
      return { size, screen: c.screen, findings, dir, before: base.png, after: next.png, positions: changeBoxes(run, base.m, next.m) }
    } catch (e) { if (e instanceof Unstable) return { size, screen: c.screen, findings: [{ rule: 'unstable_page', level: 'fail' as const, message: e.message }], dir }; throw e }
  }, progress))
  // 停止或加载失败时，保留上一次检查的截图和结论，避免新旧混用。
  progress?.(sizes.length, sizes.length)
  if (!run) {
    const settings = sha256(JSON.stringify([c0.viewport.scale, [...(c0.hide ?? [])].sort()]))
    for (const item of results) {
      item.settings = settings
      const old = baseline?.records.get(item.size)
      if (old?.shot && baseline) {
        const file = storedPath(join(fitDir(baseline.id), item.size, 'after.png'))
        if (existsSync(file)) {
          const png = readFileSync(file)
          if (png.toString('hex',0,8) === '89504e470d0a1a0a') item.before = png
        }
      }
      const previous = old && { ...old, shot:!!item.before }
      const current = { ...item, screen:item.screen ?? 1, shot:!!item.after, checkedAt:Date.now() }
      Object.assign(item, reviewOriginal(results,current,previous))
      if (item.delta) item.delta.source = baseline?.id
    }
    if (baseline) lastBatch(baseline.id, baseline.latest)
  }
  const checkedAt = Date.now()
  const saved = saveFitResults(results, checkedAt)
  if (manifest && saved.length) writeJson(manifest, { checkedAt, sizes:saved.map(row => row.size) })
  if (note) writeJson(scan, note)
  else rmSync(scan, { force: true })
  return saved
}

type SizeShot = Pick<FitRecord, 'findings'|'positions'|'settings'|'issues'|'delta'|'controls'|'imageNames'> & {
  size: string; screen?: number; dir: string; before?: Buffer; after?: Buffer
}
function saveFitResults(results: SizeShot[], checkedAt = Date.now()) {
  return results.map(({ size, screen, findings, dir, before, after, positions, issues, settings, delta, controls, imageNames }) => {
    mkdirSync(dir, { recursive: true })
    for (const [file, png] of [['before.png',before],['after.png',after]] as const) {
      if (png) writeFileSync(join(dir, file), png)
      else rmSync(join(dir, file), { force: true })
    }
    writeJson(join(dir, 'result.json'), { findings, screen: screen ?? 1, checkedAt, shot: Boolean(after), positions, issues, settings, delta, controls, imageNames } satisfies FitRecord)
    return { size, findings, dir, delta }
  })
}

/** 找出在任一尺寸下越界的改动并撤掉，存成新版本；原运行不变。 */
export async function fitFix(caseId: string, runId: string, sizes: { width: number; height: number }[], colorScheme?: Case['colorScheme']): Promise<Run> {
  const from = loadRun(caseId, runId), c0 = loadCase(caseId)
  if (!from.changes.length) throw new Error(`${runId} 没有可撤回的属性补丁，请去掉 --fix`)
  for (const size of sizes) checkSize(size, c0.viewport.scale)
  const run = newRun(caseId, 'merge')
  run.changes = from.changes
  run.parent = runId
  return stably(run, async (b) => {
    if (from.screen) run.screen = from.screen
    let all: Case[] = [{ ...c0, screen: from.screen ?? c0.screen }, ...await batches(sizes, (s) => follow(b, { ...c0, viewport: { ...s, scale: c0.viewport.scale }, colorScheme: colorScheme ?? c0.colorScheme }, from))]
    const name = (c: Case) => `${c.viewport.width}x${c.viewport.height}`
    let bases = await batches(all, (c) => renderBase(b, c))
    const notes: Finding[] = []
    // 原页面在某个尺寸下本来就不正常时，不能拿它来决定撤掉哪些改动。
    const usable = all.map((_, i) => i === 0 || !misfit(bases[i]!.m))
    const shots: SizeShot[] = []
    const keep = (c: Case, findings: Finding[], before?: Shot, after?: Shot) => {
      const size = name(c) + (c.colorScheme === 'dark' ? '-dark' : '')
      shots.push({ size, screen: c.screen, dir: join(runDir(caseId, run.id), 'fit', size), findings, before: before?.png, after: after?.png,
        positions: before && after ? changeBoxes(run, before.m, after.m) : undefined })
    }
    all.forEach((c, i) => {
      if (usable[i]) return
      const f: Finding = { rule: 'too-wide', level: 'warn', message: `${name(c)}：原页面在这个尺寸下就不是完整布局，没有核对` }
      notes.push(f)
      keep(c, [f])
    })
    all = all.filter((_, i) => usable[i]); bases = bases.filter((_, i) => usable[i])
    const shoot = (i: number) => render(b, all[i]!, { changes: run.changes, audit: true, ref: bases[i]! })
    for (let i = 0; i < all.length; i++) {
      if (!verify(all[i]!, bases[i]!, await shoot(i)).some(trimmable)) continue
      notes.push(...(await trim(b, all[i]!, bases[i]!, run, new Set())).map((f) => ({ ...f, message: `${name(all[i]!)}：${f.message}` })))
    }
    // 撤回可能影响先前的尺寸，最后全部重新核对。
    let last = await batches(all, (_, i) => shoot(i))
    const removed = prune(run, last[0]!)
    // 主尺寸未生效的选择器有可能只在窄屏生效，截图要和最终保留的改动一致。
    if (removed.length) last = await batches(all, (_, i) => shoot(i))
    for (let i = 1; i < all.length; i++) {
      const c = all[i]!, findings = condense(verify(c, bases[i]!, last[i]!))
      keep(c, findings, bases[i]!, last[i]!)
      notes.push(...findings.filter(f => f.level === 'fail' || f.rule.startsWith('axe-')).map(f => ({ rule: f.rule, level: f.level, message: `${name(c)}：${findingText(f)}` })))
    }
    // 通过修正稿后，源码核对仍需覆盖发现问题的尺寸。使用这次修正后的截图和结论。
    saveFitResults(shots)
    run.fit = shots.map(({ size, findings, after }) => ({ size, findings, shot: Boolean(after) }))
    run.baselineSha = sha256(bases[0]!.png)
    finish(run, bases[0]!, last[0]!, [...notes, ...removed, ...verify(all[0]!, bases[0]!, last[0]!)])
    saveRun(run)
    return run
  })
}

export function structuralFindings(m: Measurement, blocked: string[]): Finding[] {
  const out: Finding[] = motionFindings(m)
  if (!m.nodes.some((n) => n.text)) out.push({ rule: 'empty', level: 'fail', message: '页面没有可见文字' })
  if (m.scrollWidth > m.width) out.push(overflowFinding(m))
  if (blocked.length) out.push({ rule: 'external-request', level: 'fail', message: `请求了未提供的资源：${blocked.slice(0, 3).join('、')}` })
  for (const n of m.nodes) if (cutOff(n) > 1) out.push({ rule: 'text-clipped', level: 'warn', locations: [issueLocation(m, n)], message: `文字被裁切：“${n.text}”` })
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
      const html = parseHtml(res.text), next = await render(b, c, { html, audit: true, keyboard: true, controls:true })
      writeFileSync(join(runDir(caseId, run.id), 'candidate.html'), html)
      const findings = [...structuralFindings(next.m, next.blocked), ...brokenControlErrors(next.controls), ...auditFindings(next.audit), ...pointerFindings(next.pointer), ...next.focus]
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
export async function design(caseId: string, o: { agent: AgentId; model?: string; timeoutMs?: number; concept?: string; notes?: string; design?: string }): Promise<Run> {
  const c = loadCase(caseId)
  if (c.source.kind !== 'brief') throw new Error('design 只用于需求案例；已有界面请用 tune')
  const src = c.source, dir = caseDir(caseId), { scale: _, ...size } = c.viewport
  const spec = o.design ?? briefDesign(c)
  const run = newRun(caseId, 'design')
  run.designSha = spec ? sha256(spec) : null
  run.direction = o.concept
  run.notes = o.notes
  const req = designPrompt({ size, brief: readFileSync(join(dir, src.path), 'utf8'), design: spec, concept: o.concept, notes: o.notes, hasImage: Boolean(src.reference), dark: c.colorScheme === 'dark' })
  const res = await ask(run, o.agent, req, { ...(src.reference ? { image: join(dir, src.reference) } : {}), model: o.model, timeoutMs: o.timeoutMs })
  if (!res.ok) return failed(run, res.failure!, res.error!)
  return withBrowser(async (b) => {
    try {
      const html = parseHtml(res.text), next = await renderDesign(b, c, html, true)
      writeFileSync(join(runDir(caseId, run.id), 'candidate.html'), html)
      writeFileSync(join(runDir(caseId, run.id), 'after.png'), next.png)
      run.blockedRequests = next.blocked
      if (spec) run.designAudit = auditDesign(spec, next.m)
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
