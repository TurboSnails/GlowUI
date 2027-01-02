import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { dirname, extname, join } from 'node:path'
import { encodeFrame, verifyScreens, type PreviewSnapshots } from './preview-snapshots.ts'
import { auditDesign, type AuditTargets, type DesignAudit } from './design-audit.ts'
import { buttonFallback, deferralPlans, designPatch, designPicks, fontContext, fontTrials, gapMinimums, inkTrial, LockedButtonError, measureFontSizes, lockedButtonProbes, paddingAfterClip, pickLimit, preservesReviews, previewFeedback, trialLimit, tryDimensions, verifyDesignPatch, type DesignPick, type PaddingPlan } from './design-repair.ts'
import type { VariantGap } from './variants.ts'
import { saveStyles } from './consistency.ts'
import { provenSelectors, saveThemeProof, themeName, type ThemeProof } from './theme-proof.ts'
import { changeBoxes, fontBounds, trackNeighbors, trackShift, type NeighborReading, type ShiftProof } from './positions.ts'
import { compareKeyboard, walkKeyboard } from './keyboard.ts'
import { motionFindings, type MotionSample } from './motion.ts'
import { auditFindings, auditPage, distinctAudit, type AuditItem } from './audit.ts'
import type { Browser, Page } from 'playwright-core'
import pixelmatch from 'pixelmatch'
import { PNG } from 'pngjs'
import { runAgent, type AgentId } from './agents.ts'
import { planWidths, type Size } from './breakpoints.ts'
import { pointerBlocks, pointerFindings, type PointerBlock } from './pointer.ts'
import { buttonBox, buttonShift, clippedTargets, gapKey, gapSampleGroup, gapSamples, measureSpaces, mergeGapHints, readingTargetFindings, repairedGapFindings, targetCrowding, type ButtonTargets, type GapSample, type TargetTrace, type GapHints, type TargetPair } from './target-spacing.ts'
import { collectImageNames, imageNameFindings, noteVariableImages } from './image-names.ts'
import { brokenControlErrors, collectControls, noteVariableControls, semanticFindings, type Control } from './controls.ts'
import { issueIndex, lastBatch, reviewOriginal } from './fit-comparison.ts'
import { coveredBy, hideOn, holdClock, openStatic, markRestless, openUrl, runClock, withCaseBrowser, navLinks } from './browser.ts'
import { check, condense, cutOff, DEFAULT_CHECK, readingShift, shiftWarning, designOverlaps, findingText, guard, offDirection, onScreen, issueLocation, overflowFinding, matchesTheme, splitEffective, trimmable, unexplained, type Finding, misfit, mismatches, offRight } from './check.ts'
import { designPrompt, parseHtml, rebuildPrompt, tunePrompt, type Mode } from './generate.ts'
import { viaOpenUI } from './openui.ts'
import { linkFindings, noteVariableLinks } from './link-comparison.ts'
import { fieldFindings } from './form-comparison.ts'
import { noteVariableSubmissions } from './form-submission.ts'
import { markScroller, measure, measurePage, screens, scrollPage, type ComparedPage, type Measurement, type ReadingMeasurement, type Rect } from './measure.ts'
import { chosenInk, compareInks, displayScore, inkMargin, paletteTrial, type InkChoice, type InkTrial } from './combination-contrast.ts'
import { InkSamples } from './ink-samples.ts'
import { combinationConflict } from './combination.ts'
import { changeTarget, DIRECTIONS, groupNodes, mergeChanges, parseChanges, parseUnmet, resolveChanges, toCss, currentValue, type Direction, type ResolvedChange } from './patch.ts'
import { readingPreviewRisks, watchedColors, type Recheck } from './recheck.ts'
import { readingContrast } from './reading-contrast.ts'
import { adjustText, loadReading, readingHistory, readingEvidence, readingKey, readingDir, readingFiles, readingFindings, readingModes, readingSchemes, saveReading, type ReadingReport } from './reading.ts'
import { baselineHtml, caseDir, fitDir, loadCase, loadRun, newRun, runDir, saveExchange, saveRun, sha256, storedPath, writeJson, type Case, type FitRecord, type Run } from './store.ts'

const BIN: Record<AgentId, string> = { claude: 'claude', codex: 'codex', cursor: 'cursor-agent' }
export function agentVersion(a: AgentId): string {
  try { return execFileSync(BIN[a], ['--version'], { encoding: 'utf8', timeout: 20_000 }).trim().split('\n')[0]! } catch { return '未安装' }
}

type Comparison = 'project'|'rewrite'
type Shot = ComparedPage & { proofs?:ThemeProof[]; dark:boolean; pointer: PointerBlock[]; controls?: Control[]; png: Buffer; blocked: string[]; lockedSelectors: string[]; audit: AuditItem[]; focus: Finding[]; doubts: Finding[]; plain: Measurement | null; /** 最后停在哪个地址，可能被页面自己跳转过。 */ at: string }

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
async function measureAt(page: Page, ref?: Measurement, o: { reading?: ReadingMeasurement; spacing?:boolean; withPaths?: boolean; compare?: Comparison } = {}): Promise<ComparedPage> {
  const read = () => measurePage(page, o.reading ?? false, !!o.withPaths, o.compare, o.spacing)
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
async function render(b: Browser, c: Case, o: { css?: string; changes?: ResolvedChange[]; html?: string; locked?: string[]; audit?: boolean; spacing?:boolean; reading?: boolean; keyboard?: boolean; controls?: boolean; withPaths?: boolean; compare?: Comparison; ref?: ComparedPage } = {}): Promise<Shot> {
  const { page, blocked } = await open(b, c, o.html, o.ref, o.compare)
  const css = o.css ?? (o.changes && toCss(o.changes, true))
  const style = css ? await page.addStyleTag({ content: css }) : null, live = c.source.kind === 'url' && !o.html
  if (style && live) await calm(page)
  const snapshot = await measureAt(page, o.ref?.m, { reading:o.reading?'preview':false, spacing:o.spacing, withPaths: o.withPaths || o.controls, compare: o.compare })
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
    return { ...snapshot, dark:c.colorScheme==='dark', png, blocked, pointer, controls, imageNames, lockedSelectors, audit:distinctAudit(audit,controls), focus, doubts: unsure, plain, at }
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
  return withCaseBrowser(c, async (b) => {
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

// 保存到私有运行目录，后续换尺寸不依赖用户正在编辑的规范，也不从提示词反推。
function recordDesign(run: Run, spec: string, m: Measurement) {
  writeFileSync(storedPath(join(runDir(run.case,run.id),'DESIGN.md')),spec)
  run.designSha = sha256(spec)
  run.designAudit = auditDesign(spec,m,undefined,true,watchedGaps(run,m))
}

function designForFit(c: Case, run?: Run, legacyDesign?: () => string) {
  if (!run?.designSha) return
  try {
    const file = storedPath(join(runDir(c.id,run.id),'DESIGN.md'))
    const spec = existsSync(file) ? readFileSync(file,'utf8') : legacyDesign?.() ?? briefDesign(c)
    if (spec && sha256(spec) === run.designSha) return spec
  } catch {
    // 无法核实快照时仍应完成这次的布局检查。
  }
}

function fitAudit(run: Run, spec: string | undefined, m: Measurement): DesignAudit | undefined {
  if (spec) return auditDesign(spec,m)
  if (run.designSha) return {review:0,match:0,unknown:0,rows:[],note:'无法核实出稿时的规范，此尺寸未进行规范验收。'}
}

function finish(run: Run, base: Shot, next: Shot, findings: Finding[], design?: string): Run {
  if (design) recordDesign(run,design,next.m)
  const dir = runDir(run.case, run.id)
  writeFileSync(join(dir, 'before.png'), base.png)
  writeFileSync(join(dir, 'after.png'), next.png)
  // 测量用整页坐标，标注用截图像素。滚动后要减掉本屏的起点。
  const m = next.m, sx = next.png.readUInt32BE(16) / m.width, sy = next.png.readUInt32BE(20) / m.height
  writeJson(join(dir, 'elements.json'), m.nodes.filter((n) => onScreen(m, n)).map(({ selector, text, tag, rect: r }) =>
    ({ selector, text, tag, x: r.x * sx, y: (r.y - m.top) * sy, w: r.w * sx, h: r.h * sy })))
  if (run.changes.length) {
    for (const proof of next.proofs ?? []) {
      const saved=saveThemeProof(run,proof)
      if (!saved) continue
      const label=themeName(proof)
      findings.push({rule:'theme-only',level:'warn',message:`${saved.indexes.length} 条文字色改动在主画面保持原色，已在${label}实测变化。`})
      for (const f of proof.findings) findings.push({rule:f.rule,level:f.level,message:label+'：'+findingText(f)})
    }
    writeJson(join(dir, 'positions.json'), changeBoxes(run, base.m, next.m))
    if (/^https?:/.test(next.at)) saveStyles(run,next.m,next.png,next.dark)
  }
  const d = diffPng(base.png, next.png)
  if (d) writeFileSync(join(dir, 'diff.png'), d.png)
  if (d && run.kind !== 'rebuild') findings.push(...unexplained(base.m, next.m, d.ratio))
  run.blockedRequests = next.blocked
  if (!run.designRepair) findings.push(...fitGapFindings(run,next.m))
  run.findings = findings = condense(findings)
  if (next.blocked.length > base.blocked.length) run.findings.push({ rule: 'external-request', level: 'fail', message: `候选请求了外部资源：${next.blocked.slice(0, 3).join('、')}` })
  if (d?.identical && !run.themeProof?.length) run.findings.push({ rule: 'no-change', level: 'fail', message: '候选与原版像素完全相同' })
  // 实测 42 个可评审方案：肉眼看不出的两个是 0.009 和 0.055，其余最低 0.124。
  else if (d && !d.identical && run.kind !== 'rebuild' && d.mean < 0.1) run.findings.push({ rule: 'subtle', level: 'warn', message: '改动很小，肉眼几乎看不出。想要更明显可用 --notes 说明' })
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

// 组合来源可能在另一档配色下保存，原值以本次实测为准。
function changedInMain(base:Shot,next:Shot) {
  const original=new Map(base.m.nodes.map(n=>[n.selector,n.style.color]))
  return new Set(next.m.nodes.filter(n=>original.has(n.selector) && original.get(n.selector)!==n.style.color).map(n=>n.selector))
}

function activeChanges(base:Shot,next:Shot,changes:ResolvedChange[]) {
  if (!changes.some(x=>x.themes)) return splitEffective(next.m,changes)
  const changedColors=changedInMain(base,next)
  for (const proof of next.proofs ?? []) for (const s of proof.selectors) changedColors.add(s)
  return splitEffective(next.m,changes,{dark:next.dark,changedColors})
}

async function pruneChecked(b:Browser,c:Case,base:Shot,run:Run,next:Shot) {
  await confirmThemeChanges(b,c,base,next,run.changes)
  return prune(run,base,next)
}

/** 剔除没生效的改动并留下记录；一条都没生效才算失败。 */
function prune(run: Run, base:Shot, next: Shot): Finding[] {
  const { live, dead } = activeChanges(base,next,run.changes)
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
const stably = (c: Case, run: Run, fn: (b: Browser) => Promise<Run>) => withCaseBrowser(c, fn).catch((e) => { if (e instanceof Unstable) return failed(run, 'unstable_page', e.message); throw e })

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
  return stably(c, run, async (b) => {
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
        const next = await render(b, c, { html, audit: true, spacing:!!design, compare: 'rewrite' })
        finish(run, base, next, rewriteFindings(c,base,next,direction.properties), design)
      } else {
        const { accepted, rejected } = resolveChanges(from.m, direction, parseChanges(res.text), locked)
        run.rejectedChanges = rejected
        below.push(...parseUnmet(res.text).map((x): Finding => ({ rule: 'unmet', level: 'warn', message: `没做到：${x}` })))
        if (!accepted.length) return failed(run, 'no_valid_change', '模型没有给出可用的改动')
        run.changes = mergeChanges(parent?.changes ?? [], accepted)
        let next = await render(b, c, { changes: run.changes, audit: true, spacing:!!design, ref: base })
        const trimmed = verify(c, base, next).some(trimmable) ? await trim(b, c, base, run, new Set((parent?.changes ?? []).map((x) => `${x.selectors[0]}|${x.property}`))) : []
        if (trimmed.length) next = await render(b, c, { changes: run.changes, audit: true, spacing:!!design, ref: base })
        finish(run, base, next, [...trimmed, ...await pruneChecked(b,c,base,run,next), ...verify(c, base, next), ...below], design)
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

function previewTarget(c:Case,parent:Run,size:unknown) {
  const match=typeof size==='string' && /^([1-9]\d{0,3})x([1-9]\d{0,3})(-dark)?$/.exec(size)
  if (!match) throw new Error('请选择已检查的尺寸')
  const viewport={width:Number(match[1]),height:Number(match[2]),scale:c.viewport.scale}
  checkSize(viewport,viewport.scale)
  const file=(name:string)=>storedPath(join(fitDir(c.id,parent.id),match[0],name))
  const saved=file('result.json')
  const metadata=existsSync(saved)?readFileSync(saved,'utf8'):''
  const record:FitRecord|undefined=metadata?JSON.parse(metadata):undefined
  if (!record?.shot || !Number.isSafeInteger(record.screen) || record.screen<1 ||
    record.findings.some(f=>f.rule==='unstable_page' || f.rule==='too-wide') || !existsSync(file('after.png')))
    throw new Error('这个尺寸没有可用的检查截图，请重新检查')
  const target:Case={...c,viewport,screen:record.screen,colorScheme:match[3]?'dark':'light'}
  const image=file('after.png')
  return {target,image,expected:sha256(readFileSync(image)),saved,recordHash:sha256(metadata)}
}

type ReadingTarget={report:ReadingReport;archive:string|null}
type PreviewSize={key:string;screen?:number;shots:boolean;checkedAt?:number;reading?:ReadingTarget}
class ThemeSimulationError extends Error {}

type ThemeFrame={m:Measurement;png:Buffer}

// 先对齐原主题截图。只在独立上下文切换已识别的根标记，不点击控件或保存站点偏好。
async function switchPageTheme(page:Page,expected:ThemeFrame,actual:Measurement,live:boolean) {
  const theme=expected.m.pageTheme
  if (!theme || actual.pageTheme?.source!==theme.source || actual.pageTheme.dark!==theme.dark ||
      !expected.png.equals(await page.screenshot({animations:'disabled'})))
    throw new Error('模拟前的页面与原主题截图不同，请重新检查')
  let missing=false
  page.on('requestfailed',req=>{if (['image','font','stylesheet'].includes(req.resourceType())) missing=true})
  if (live) await page.context().setOffline(true)
  await page.evaluate(({source,dark})=>{
    const root=document.documentElement, value=dark?'light':'dark'
    if (source==='class') root.classList.replace(dark?'dark':'light',value)
    else root.setAttribute(source,value)
  },theme)
  await calm(page)
  return (m:Measurement)=>{
    if (m.pageTheme?.source!==theme.source || m.pageTheme.dark===theme.dark)
      throw new Error('网站恢复了原主题，无法模拟另一主题')
    if (missing) throw new ThemeSimulationError('模拟主题所需的图片、字体或样式未加载，请核对完整页面。')
  }
}
function requireThemeChange(changed:boolean) {
  if (!changed) throw new ThemeSimulationError('切换主题标记后画面没有变化，无法确认另一主题。')
}
async function simulateTheme(b:Browser,c:Case,main:Shot,html:string|undefined,changes:ResolvedChange[],compare?:Comparison) {
  const {page}=await open(b,c,html)
  try {
    const live=!html && c.source.kind==='url'
    if (!html && changes.length) {
      await page.addStyleTag({content:toCss(changes,true)})
      if (live) await calm(page)
    }
    const read=async()=> (await measureAt(page,main.m,{reading:'preview',compare})).m
    const checkTheme=await switchPageTheme(page,main,await read(),live)
    const m=await read(), png=await page.screenshot({animations:'disabled'})
    checkTheme(m)
    return {m,png,dark:main.dark}
  } finally {await page.context().close()}
}
type InkSize={width:number;height:number;screen:number;dark:boolean}
type InkRecord={size:InkSize;other:boolean;hash:string;pair:string;verified:string[];spots:Map<number,string>}
export type InkReplay={frames:(InkRecord|undefined)[];choices:InkChoice[]}

function inkFrameHash(size:InkSize,base:ThemeFrame) {
  return sha256(JSON.stringify([size,base.m.pageTheme,sha256(base.png)]))
}

// 只留测量摘要。补图时要核对所有受影响的文字，不能只看表中四舍五入后的最差比值。
function inkResultHash(watched:Set<string>,...results:Measurement[]) {
  return sha256(JSON.stringify(results.map(m=>[m.top,m.nodes.filter(n=>watched.has(n.selector))])))
}

function inkCandidate(trial:InkTrial,choice:InkChoice) {
  const ink=chosenInk(trial.a.ink,choice)
  return {ink,changes:trial.a.changes.map(c=>c===trial.a.ink?ink:c)}
}

function inkRenderer(page:Page,ensure:()=>void,samples:boolean) {
  const read=async()=> (await measureAt(page,undefined,{reading:'preview'})).m
  const shot=()=>page.screenshot({animations:'disabled'})
  const frame=async()=>({m:await read(),png:await shot()})
  const other=async(start:ThemeFrame,live:boolean)=>{
    ensure()
    const verify=await switchPageTheme(page,start,await read(),live)
    const base=await frame()
    verify(base.m)
    requireThemeChange(!start.png.equals(base.png))
    return {base,verify}
  }
  const apply=async(changes:ResolvedChange[],base:ThemeFrame,verify?:(m:Measurement)=>void)=>{
    ensure()
    const style=await page.addStyleTag({content:toCss(changes)})
    await calm(page)
    const m=await read()
    verify?.(m)
    ensure()
    const png=samples ? await page.screenshot({animations:'disabled',scale:'css'}) : undefined
    await style.evaluate(el=>(el as Element).remove())
    await calm(page)
    if (!base.png.equals(await shot())) throw new Error('还原后画面不同，请在页面稳定后重试。')
    return {m,png}
  }
  return {read,frame,other,apply}
}

// 仅复现用户点开的那一行。多个已通过的规范色在同一页依次试用，不再搜索或替换候选色。
export async function replayCombinationInk(caseId:string,trial:InkTrial,record:InkRecord,choices:InkChoice[],stopped:()=>boolean) {
  const original=loadCase(caseId)
  const {width,height,screen,dark}=record.size
  const c:Case={...original,viewport:{width,height,scale:original.viewport.scale},screen,colorScheme:dark?'dark':'light'}
  const ensure=()=>{if (stopped()) throw new Error('已停止')}
  const stale=()=>new Error('画面已变化，请重新比较。')
  return withCaseBrowser(c, async browser=>{
    ensure()
    const {page}=await open(browser,c)
    try {
      const render=inkRenderer(page,ensure,true)
      const start=await render.frame()
      const {base,verify}=record.other ? await render.other(start,c.source.kind==='url') : {base:start,verify:undefined}
      if (inkFrameHash(record.size,base)!==record.hash) throw stale()
      const a=await render.apply(trial.a.changes,base,verify),b=await render.apply(trial.b.changes,base,verify)
      verify?.(await render.read())
      const watched=new Set<string>()
      const pair=compareInks(trial,base.m,a.m,b.m,dark,base.m,watched)
      if (!pair.a || !pair.b || inkResultHash(watched,base.m,a.m,b.m)!==record.pair) throw stale()
      const pictures=new InkSamples()
      const wanted=new Set(record.spots.values())
      const focus=new Set<string>()
      if (wanted.size) for (const n of a.m.nodes) {
        if (n.text && wanted.has(sha256(n.selector))) focus.add(n.selector)
      }
      pictures.pair(0,new Set([...trial.a.ink.selectors,...trial.b.ink.selectors]),watched,a,b,focus)
      for (const [i,choice] of choices.entries()) {
        const candidate=inkCandidate(trial,choice)
        const actual=await render.apply(candidate.changes,base,verify)
        verify?.(await render.read())
        const checked=new Set(watched)
        const {a:score}=compareInks({a:candidate,b:candidate},base.m,actual.m,actual.m,dark,base.m,checked)
        if (!score?.pass || inkResultHash(checked,actual.m)!==record.verified[i]) throw stale()
        if (record.spots.has(i)) {
          if (record.spots.get(i)!==sha256(score.selector)) throw stale()
          pictures.markLowest(0,i,score.selector)
        }
        pictures.add(0,actual,2+i)
        pictures.commit(2+i)
      }
      ensure()
      return pictures.finish(1,2+choices.length)
    } finally {await page.context().close()}
  })
}

// 同一页面依次打上两份交付 CSS，每次移除后都核对原图。只在内存中保留当前尺寸的测量。
export async function compareCombinationInk(caseId:string,trial:InkTrial,readings:InkSize[],
  checkedSize:(key:string)=>Size|undefined,send:(row:unknown)=>void,stopped:()=>boolean,spec?:string,
  options:{more?:boolean;confirmThrough?:number;samples?:boolean;replay?:InkReplay}={}) {
  const original=loadCase(caseId)
  const frames=new Map<string,Case>()
  const system=[trial.a.ink,trial.b.ink].some(c=>!c.themes?.source)
  const add=(size:Size,screen:number,dark:boolean)=>{
    const {width,height}=size
    for (const mode of system?[dark,!dark]:[dark]) {
      const key=[width,height,screen,mode].join('/')
      frames.set(key,{...original,viewport:{width,height,scale:original.viewport.scale},screen,colorScheme:mode?'dark':'light'})
    }
  }
  const dark=original.colorScheme==='dark'
  for (const run of trial.selected) add(original.viewport,run.screen ?? original.screen ?? 1,dark)
  for (const run of trial.selected) for (const f of run.fit ?? []) {
    const size=checkedSize(f.size)
    if (!size) throw new Error('检查尺寸已失效，请重新检查')
    add(size,f.screen ?? run.screen ?? original.screen ?? 1,f.size.endsWith('-dark'))
  }
  for (const r of readings) add(r,r.screen,r.dark)
  const ensure=()=>{if (stopped()) throw new Error('已停止')}
  const palette=paletteTrial(trial,spec)
  const pictures=options.samples?new InkSamples():undefined
  const targets=new Set([...trial.a.ink.selectors,...trial.b.ink.selectors])
  const evidence:{hash:string;watched:Set<string>}[]=[]
  type Measured=NonNullable<ReturnType<typeof compareInks>['a']>
  type Score=ReturnType<typeof displayScore<Measured>>
  const excluded:{index:number;value:string;score:Score}[]=[]
  let attempts=0,firstPass=0,tied=0,stop:'limit'|'exhausted'|'unverified'|undefined
  const originals:Record<number,string>={}
  const lowest:string[]=[]
  const passed:(InkChoice & {rows:Score[];margin:ReturnType<typeof inkMargin>;capture:string;originals:Record<number,string>})[]=[]
  let complete=true,passA=true,passB=true,count=0
  const needsPage=[trial.a.ink,trial.b.ink].some(c=>c.themes?.source)
  await withCaseBrowser(original, async browser=>{
    let main:Measurement|undefined
    const walk=async(candidate?:InkTrial['a'])=>{
      const rows:Measured[]=[]
      let failed=false
      for (const c of frames.values()) {
        ensure()
        const {width,height}=c.viewport, screen=c.screen!, dark=c.colorScheme==='dark'
        const info={width,height,screen,dark}
        send({testing:info,...(candidate?{checkingPalette:true,attempt:attempts,limit:trialLimit}:{})})
        const {page}=await open(browser,c)
        try {
          const {read,frame,other,apply}=inkRenderer(page,ensure,!!pictures)
          const start=await frame()
          main ??= start.m
          if (width===original.viewport.width && height===original.viewport.height && dark===(original.colorScheme==='dark')) {
            const hash=sha256(start.png)
            originals[screen]=hash
            if (trial.selected.some(r=>(r.screen ?? original.screen ?? 1)===screen && r.baselineSha && r.baselineSha!==hash))
              throw new Error('原页面已变化，请在当前页面重新出稿后比较。')
          }
          const compare=async(base:ThemeFrame,verify?:(m:Measurement)=>void)=>{
            const fingerprint=()=>inkFrameHash(info,base)
            if (candidate) {
              const saved=evidence[rows.length]
              if (!saved || saved.hash!==fingerprint()) throw new Error('原页面已变化，请重新比较。')
              const actual=await apply(candidate.changes,base,verify)
              verify?.(await read())
              const checked=new Set(saved.watched)
              const {a:score}=compareInks({a:candidate,b:candidate},base.m,actual.m,actual.m,dark,main!,checked)
              if (!score?.pass) {
                failed=true
                if (score) excluded.push({index:rows.length,value:palette!.exclude(rows.length,candidate.ink),score:displayScore(score)})
                else stop='unverified'
              } else {
                const record=options.replay?.frames[rows.length]
                if (record) record.verified[passed.length]=inkResultHash(checked,actual.m)
                pictures?.add(rows.length,actual,2+passed.length)
                rows.push(score)
              }
              return
            }
            const a=await apply(trial.a.changes,base,verify),b=await apply(trial.b.changes,base,verify)
            verify?.(await read())
            const watched=new Set<string>()
            const row=compareInks(trial,base.m,a.m,b.m,dark,main!,watched)
            if (row.a && row.b) {
              pictures?.pair(count,targets,watched,a,b)
              const hash=fingerprint()
              if (options.replay) options.replay.frames[count]={size:info,other:!!verify,hash,
                pair:inkResultHash(watched,base.m,a.m,b.m),verified:[],spots:new Map()}
              if (palette) {
                palette.add(a.m,b.m,dark)
                evidence.push({hash,watched})
              }
              passA &&= row.a.pass
              passB &&= row.b.pass
            } else complete=false
            count++
            send({...info,pageDark:base.m.pageTheme?.dark,...row,
              a:row.a && displayScore(row.a),b:row.b && displayScore(row.b)})
          }
          await compare(start)
          if (failed) return
          if (start.m.pageTheme) {
            const switched=await other(start,c.source.kind==='url')
            await compare(switched.base,switched.verify)
            if (failed) return
          } else if (needsPage) complete=false
        } finally {await page.context().close()}
      }
      return rows
    }
    await walk()
    if (!complete || passA || passB || !palette) return
    let first:{light:number;dark:number}|undefined
    const sameRank=(x:{light:number;dark:number})=>!!first && Math.abs(x.light-first.light)<1e-6 && Math.abs(x.dark-first.dark)<1e-6
    const tried=new Set<string>()
    // 保存时复现原来的排序和排除过程，复测到用户所选的那组即可。
    const limit=Math.min(options.confirmThrough ?? 3,3)
    while (passed.length<limit && !stop) {
      ensure()
      const ranked=palette.ranked(trialLimit+1).filter(x=>!tried.has(JSON.stringify(x.choice)))
      // 默认只再验证与首个通过项并列的颜色，额外探索由用户开启。
      const next=ranked.find(sameRank) ?? (!first || options.more ? ranked[0] : undefined)
      if (!next) {if (!passed.length) stop='exhausted';break}
      if (attempts===trialLimit) {stop='limit';break}
      const {choice}=next
      tried.add(JSON.stringify(choice))
      attempts++
      // 估算只决定拿哪一档试。重新打开相同画面，复测继承文字色和 currentColor 背景。
      const rows=await walk(inkCandidate(trial,choice))
      if (complete && rows?.length===count) {
        pictures?.commit(2+passed.length)
        if (sameRank(next)) tied++
        if (!first) firstPass=attempts
        first ??= next
        const margin=inkMargin(rows)
        lowest.push(rows[margin.index].selector)
        passed.push({...choice,rows:rows.map(displayScore),margin,originals,
          capture:sha256(JSON.stringify([evidence.map(e=>e.hash),excluded]))})
      } else {
        pictures?.discard(2+passed.length)
        if (!complete || passed.length+excluded.length!==attempts) stop='unverified'
      }
    }
  })
  ensure()
  if (!count) throw new Error('没有可比较的画面')
  if (stop==='unverified') {passed.length=0;pictures?.discard(2)}
  passed.forEach(({margin},i)=>{
    pictures?.markLowest(margin.index,i,lowest[i])
    options.replay?.frames[margin.index]?.spots.set(i,sha256(lowest[i]))
  })
  if (options.replay) options.replay.choices=passed.map(({value,themes})=>({value,themes}))
  return {done:true,count,complete,passA:complete && passA,passB:complete && passB,
    ...pictures?.finish(count,2+passed.length),
    proposal:passed.length===1?passed[0]:undefined,alternatives:passed.length>1?passed:undefined,
    paletteSearch:attempts || stop?{attempts,excluded,stop,firstPass,tied:tied?tied+1:0}:undefined,
    recommend:complete && passA!==passB ? (passA?'a':'b'):undefined}
}

// 主画面本来就是目标色时，只有另一主题实测发生变化的元素才能留在清单中。
async function confirmThemeChanges(b:Browser,c:Case,base:Shot,next:Shot,changes:ResolvedChange[]) {
  if (next.plain) {
    const weak=splitEffective(next.plain,changes,{dark:next.dark}).dead
    const missed=new Set(weak.flatMap(d=>d.selectors.map(s=>d.property+'|'+s)))
    for (const x of changes) if (x.selectors.some(s=>missed.has(x.property+'|'+s))) x.strong=true
  }
  if (!changes.some(x=>x.themes)) return
  const changed=changedInMain(base,next)
  const nodes=new Map(next.m.nodes.map(n=>[n.selector,n]))
  for (const mode of ['system','page'] as const) {
    const items=changes.filter(x=>x.themes && !!x.themes.source===(mode==='page')).map(x=>({...x,selectors:x.selectors.filter(s=>{
      const n=nodes.get(s)
      return n && !changed.has(s) && matchesTheme(next.m,n,x,next.dark)
    })})).filter(x=>x.selectors.length)
    if (!items.length) continue
    const target=mode==='page'?c:{...c,colorScheme:next.dark?'light' as const:'dark' as const}
    const {page}=await open(b,target)
    try {
      const read=()=>measure(page)
      const shot=()=>page.screenshot({animations:'disabled'})
      const verify=mode==='page'?await switchPageTheme(page,base,await read(),c.source.kind==='url'):undefined
      const before={m:await read(),png:await shot()}
      verify?.(before.m)
      const dark=mode==='page'?before.m.pageTheme!.dark:target.colorScheme==='dark'
      const pending=new Set(items.flatMap(x=>x.selectors))
      const rest=changes.flatMap(x=>{
        if (!x.themes) return [x]
        const selectors=x.selectors.filter(s=>!pending.has(s))
        return selectors.length?[{...x,selectors}]:[]
      })
      const style=await page.addStyleTag({content:'/*glowui*/'})
      const apply=async(list:ResolvedChange[])=>{
        await style.evaluate((el,css)=>{el.textContent=css},toCss(list))
        await calm(page)
        const frame={m:await read(),png:await shot()}
        verify?.(frame.m)
        return frame
      }
      const without=rest.length?await apply(rest):before
      let after=await apply(changes)
      // 另一主题可能单独有更高优先级的规则。最终证据必须由实际交付的样式生成。
      const weak=splitEffective(after.m,items,{dark}).dead
      if (weak.length) {
        const missed=new Set(weak.flatMap(x=>x.selectors))
        for (const x of changes) if (x.themes && x.selectors.some(s=>missed.has(s))) x.strong=true
        after=await apply(changes)
      }
      await style.evaluate(el=>(el as Element).remove())
      await calm(page)
      verify?.(await read())
      if (!before.png.equals(await shot())) throw new Error('核对另一主题时页面发生变化，请重新检查')
      const selectors=provenSelectors(next.m,before,without,after,items,dark)
      if (selectors.size) {
        next.proofs??=[]
        const findings=check(before.m,after.m,{...DEFAULT_CHECK,...c.check})
        if (base.lockedSelectors.length) findings.push(...guard(before.m,after.m,n=>base.lockedSelectors.includes(n.selector),'locked-changed'))
        const capture={width:before.m.width,height:before.m.height,screen:c.screen ?? 1,systemDark:next.dark}
        next.proofs.push({mode,dark,before,after,selectors,findings,capture})
      }
    } finally {await page.context().close()}
  }
}

function savedReadingTargets(parent:Run):PreviewSize[] {
  const latest=loadReading(parent.case,parent.id)
  if (!latest) return []
  const older=readingHistory(readingDir(parent.case,parent.id))
  return [{report:latest,key:null},...older].map(({report,key})=>({
    key:'reading/'+readingKey(report)+'/'+report.checkedAt,reading:{report,archive:key},
    screen:report.screen,checkedAt:report.checkedAt,shots:true
  }))
}

// 只看相对原稿的变化，会把“少裁了一点”误判成合适的候选值。
type TrialMode='normal' | typeof readingModes[number]
type TrialIssue={mode:TrialMode;reason:string;contrast?:boolean;boxes?:Rect[]}
type ReadingRisk={mode:string;message:string;boxes?:Rect[]}
function trialLayoutIssue(m:Measurement,mode:TrialMode):TrialIssue|undefined {
  if (m.scrollWidth>m.width) return {mode,reason:'页面横向溢出 '+(m.scrollWidth-m.width)+'px。'}
  const at=(node:Measurement['nodes'][number],reason:string)=>{
    const {box}=issueLocation(m,node,node.shownText ?? node.shownRect ?? node.rect)
    return {mode,reason,boxes:box?[box]:[]}
  }
  let clipped,maximum=1
  for (const n of m.nodes) {
    const amount=cutOff(n)
    if (amount>maximum) {maximum=amount;clipped=n}
  }
  if (clipped) return at(clipped,'文字仍有裁切，最多约 '+maximum+'px。')
  const tight=m.nodes.find(n=>n.tightLines)
  if (tight) return at(tight,'相邻两行文字可能重叠。')
  const control=m.nodes.find(n=>n.readingControl?.horizontal || n.readingControl?.vertical)
  if (control) return at(control,'控件内的文字可能显示不全。')
  const overlap=designOverlaps(m)[0]
  if (overlap) return {mode,reason:'画面仍有内容重叠。',boxes:overlap.locations?.flatMap(l=>l.box?[l.box]:[])}
}

async function replayReading(b:Browser,c:Case,parent:Run,{report,archive}:ReadingTarget,
  html:string|undefined,candidate:string|undefined,changes:ResolvedChange[],remember:(path:string,hash:string)=>void,stopped?:()=>boolean,
  gapTargets?:ReadonlyMap<string,number>,buttonTargets?:ButtonTargets) {
  const {width,height,screen,dark}=report
  const target:Case={...c,screen,viewport:{width,height,scale:c.viewport.scale},colorScheme:dark?'dark':'light'}
  const before=await sampleReading(b,target,{html,changes:parent.changes,stopped,preview:true})
  if (stopped?.()) throw new Error('已停止')
  const dir=readingDir(parent.case,parent.id)
  function verify() {
    for (const mode of ['normal',...readingModes] as const) {
      const file=readingEvidence(dir,mode,archive,String(report.checkedAt))
      const hash=sha256(readFileSync(file)), saved=report.imageHashes?.[mode]
      if ((saved && saved!==hash) || sha256(before.screenshots.get(mode)!)!==hash)
        throw new Error('当前画面与阅读截图不同，请重新检查阅读设置')
      remember(file,hash)
      if (mode==='normal') {
        const metadata=storedPath(join(dirname(file),'report.json'))
        remember(metadata,sha256(readFileSync(metadata)))
      }
    }
  }
  verify()
  const after=await sampleReading(b,target,{html:candidate,changes,stopped,preview:true})
  if (stopped?.()) throw new Error('已停止')
  verify()
  const frame=(sample:typeof before,mode:string)=>({dark,m:sample.measurements.get(mode)!,png:sample.screenshots.get(mode)!})
  const view=(a:typeof before,z:typeof after)=>{
    const risks:ReadingRisk[]=readingPreviewRisks(a.report,z.report)
    const pairs=new Map<string,TargetPair[]>(),crowded=new Set<string>(),traces=new Map<string,TargetTrace[]>()
    const gaps:GapHints=new Map(),moved=new Map<string,Finding>()
    for (const mode of readingModes) {
      const from=a.measurements.get(mode)!,next=z.measurements.get(mode)!
      const label=mode==='large'?'字号 200% · ':'加大间距 · '
      const clipped=clippedTargets(from,next,gapTargets,buttonTargets)
      if (clipped) risks.push({mode,message:label+clipped.message,boxes:clipped.locations?.flatMap(l=>l.box?[l.box]:[]).slice(0,1)})
      const shift=readingShift(from,next)
      if (shift) moved.set(mode,shift)
      const tracked:TargetTrace[]=[]
      const crowd=targetCrowding(from,next,gapTargets,tracked,buttonTargets)
      if (!crowd) continue
      pairs.set(mode,crowd.pairs)
      traces.set(mode,tracked)
      for (const selector of crowd.selectors) crowded.add(selector)
      mergeGapHints(gaps,crowd.gaps)
      risks.push({mode,message:label+crowd.message,boxes:crowd.pairs[0].after})
    }
    for (const [mode,finding] of moved) {
      const label=mode==='large'?'字号 200% · ':'加大间距 · '
      risks.push({mode,message:label+shiftWarning(finding.shift!),boxes:finding.locations?.flatMap(l=>l.box?[l.box]:[])})
    }
    return {
      from:frame(a,'normal'),next:frame(z,'normal'),risks,crowded,gaps,
      readingIssue:()=>{
        for (const mode of readingModes) {
          const issue=trialLayoutIssue(z.measurements.get(mode)!,mode)
          if (issue) return issue
        }
      },
      display:(mode:string)=>({from:frame(a,mode),next:frame(z,mode),targetPairs:pairs.get(mode),traces:traces.get(mode),moved:moved.get(mode)})
    }
  }
  return {...view(before,after),simulate:async()=>{
    verify()
    const a=await sampleReading(b,target,{html,changes:parent.changes,stopped,preview:true,themeBase:frame(before,'normal')})
    if (stopped?.()) throw new Error('已停止')
    requireThemeChange([...a.screenshots].some(([mode,png])=>!png.equals(before.screenshots.get(mode)!)))
    const z=await sampleReading(b,target,{html:candidate,changes,stopped,preview:true,themeBase:frame(after,'normal')})
    if (stopped?.()) throw new Error('已停止')
    verify()
    return view(a,z)
  }}
}
type PreviewSource={parent:Run;spec:string;sizes:PreviewSize[]}
type PreviewBatch={sizes:PreviewSize[];send:(item:unknown)=>void;fresh:()=>boolean;probe:boolean;blank:Set<number>;capture?:ReturnType<PreviewSnapshots['beginBatch']>}
type FrameView={from:ThemeFrame;next:ThemeFrame;targetPairs?:TargetPair[];traces?:TargetTrace[];moved?:Finding}
type PreviewView={from:ThemeFrame;next:ThemeFrame & {dark:boolean};readingIssue?:()=>TrialIssue|undefined;risks?:ReadingRisk[]
  crowded?:Set<string>;gaps?:GapHints;display?:(mode:string)=>FrameView}

function previewFrame(view:FrameView,selected:Set<string>,buttons?:ButtonTargets) {
  const boxes = [view.from.m,view.next.m].flatMap(m => m.nodes.filter(n => selected.has(n.selector))
    .map(n => issueLocation(m,n,n.shownRect ?? n.rect).box).filter(box => box !== undefined))
  return {png:view.next.png,before:view.from.png,width:view.next.m.width,height:view.next.m.height,boxes,targetPairs:view.targetPairs,buttonBox:buttonBox(view.next.m,buttons)}
}

function readingFrames(view:FrameView,display:(mode:string)=>FrameView,selected:Set<string>,buttons?:ButtonTargets) {
  return {normal:previewFrame(view,selected,buttons),large:previewFrame(display('large'),selected,buttons),spacing:previewFrame(display('spacing'),selected,buttons)}
}

/** 与展示给用户的所有记录逐项对齐。缺图的记录也要报告，不能悄悄缩小推荐范围。 */
export function previewAll(source:()=>PreviewSource,input:unknown,keys:unknown,busy:()=>boolean,explain:(msg:string)=>string,snapshots?:PreviewSnapshots,probe=false,probeIndices?:unknown) {
  const current=()=>{
    const {parent,spec,sizes}=source()
    const theme=parent.designAudit?.pageTheme?[{key:'theme',shots:true}]:[]
    return {parent,spec,sizes:[...theme,...sizes,...savedReadingTargets(parent)]}
  }
  const {parent,spec,sizes}=current()
  const signature=({parent,spec,sizes}:PreviewSource)=>JSON.stringify([parent.id,parent.designSha,parent.designAudit?.pageTheme,spec,
    sizes.map(x=>[x.key,x.screen,x.shots,x.checkedAt])])
  const initial=signature({parent,spec,sizes})
  const known=new Set(sizes.flatMap(x=>parent.designAudit?.pageTheme && x.key!=='theme'?[x.key,'theme/'+x.key]:[x.key]))
  if (!Array.isArray(keys) || keys.length!==known.size || new Set(keys).size!==known.size ||
    keys.some(key=>!known.has(key))) throw new Error('检查范围已变化，请重新选择方案')
  const picks=designPicks(parent.designAudit,input)
  const blank=new Set<number>(probe?picks.filter(p=>Array.isArray(probeIndices)?probeIndices.includes(p.index):
    probeIndices===undefined && picks.length===1).map(p=>p.index):[])
  return async(send:PreviewBatch['send'],disconnected:()=>boolean)=>{
    const batch={sizes,send,probe,blank,fresh:()=>signature(current())===initial,capture:snapshots?.beginBatch()}
    try {await renderDesignRepair(parent,spec,picks,{preview:true,stopped:()=>busy() || disconnected(),batch})}
    catch (e) {
      const conflicts=e instanceof LockedButtonError && batch.fresh()?e.conflicts:undefined
      send({error:explain((e as Error).message),...(conflicts?.total?{buttonConflicts:conflicts}:{})})
    }
    finally {batch.capture?.discard()}
  }
}

// 预览和另存都要重新定位、核对原图并实测修正结果。只有正式另存才执行完整的安全检查。
async function renderDesignRepair(parent: Run, spec: string, input: unknown,
  {preview,stopped,size,mode,batch}:{preview:boolean;stopped?:()=>boolean;size?:unknown;mode?:unknown;batch?:PreviewBatch}) {
  const caseId = parent.case, original = loadCase(caseId)
  const c = { ...original, screen: parent.screen ?? original.screen ?? 1 }
  const draft = parent.kind === 'design', rewrite = parent.mode === 'html'
  const whole = draft || rewrite
  if (parent.status === 'failed' || !parent.designAudit || (whole ? c.source.kind !== 'brief' : !parent.changes.length))
    throw new Error('请选择有设计规范验收结果的方案')
  if (!spec || sha256(spec) !== parent.designSha) throw new Error('设计规范已更新，请按新规范出稿后再修正')
  const requested = designPicks(parent.designAudit, input)
  const mirror=!!parent.designAudit.pageTheme && typeof size==='string' && size.startsWith('theme/')
  const key=mirror ? size.slice(6) : size
  const reading=typeof key==='string' && key.startsWith('reading/') ? savedReadingTargets(parent).find(x=>x.key===key)?.reading : undefined
  if (mode!==undefined && (!reading || (mode!=='normal' && mode!=='large' && mode!=='spacing')))
    throw new Error('请选择已检查的阅读设置')
  const simulate=preview && size==='theme' && !!parent.designAudit.pageTheme
  const extra=preview && !reading && !simulate && key!==undefined ? previewTarget(c,parent,key) : undefined
  const path = (name: string) => storedPath(join(runDir(caseId,parent.id),name))
  const html = whole ? readFileSync(path('candidate.html'),'utf8') : undefined
  const expected = sha256(readFileSync(path('after.png')))
  // 已返回的画面可能在其余尺寸试算期间被替换。只保留首次核对的摘要，发布建议前再核对一次。
  const evidence=new Map([[path('after.png'),expected]])
  function remember(file:string,hash:string) {
    if (!evidence.has(file)) evidence.set(file,hash)
  }
  const batchKey=batch?.capture?snapshotBase(parent,spec,requested):undefined
  const rendered=await withCaseBrowser(c, async b => {
    const compare = rewrite ? 'rewrite' : undefined
    const base = draft ? await render(b,c,{html,reading:true,locked:c.locked,audit:!preview,controls:!preview})
      : preview ? await render(b,c,{compare}) : await renderBase(b,c,{compare})
    if (stopped?.()) throw new Error('已停止')
    if (!draft && parent.baselineSha !== sha256(base.png)) throw new Error('原页面已变化，请在最新页面上重新出稿')
    const from = draft ? base : rewrite ? await render(b,c,{html,reading:true,locked:c.locked,compare})
      : await render(b,c,{changes:parent.changes,reading:true,locked:c.locked,ref:base})
    if (sha256(from.png) !== expected) throw new Error('当前画面与方案截图不同，请重新出稿后再修正')
    const watched=watchedGaps(parent,from.m)
    const apply=async(picks:ReturnType<typeof designPicks>)=>{
      const patch = designPatch(spec,from.m,from.lockedSelectors,parent.designAudit!,picks,c.colorScheme==='dark',watched)
      if (stopped?.()) throw new Error('已停止')
      const changes = whole ? [] : mergeChanges(parent.changes,patch.changes)
      const candidate = whole ? await repairedHtml(b,html!,patch.changes) : undefined
      const next = whole
        ? await render(b,c,{html:candidate,reading:true,audit:!preview,keyboard:draft && !preview,controls:draft && !preview,compare})
        : await render(b,c,{changes,reading:true,audit:!preview,ref:base})
      if (stopped?.()) throw new Error('已停止')
      verifyDesignPatch(next.m,patch.changes)
      if (!whole) {
        if (!preview || !activeChanges(base,next,changes).live.length) await confirmThemeChanges(b,c,base,next,changes)
        if (!activeChanges(base,next,changes).live.length) throw new Error('修正后与原页面一致，无需另存，请直接使用原页面')
      }
      return {patch,changes,candidate,next}
    }
    type Attempt=Awaited<ReturnType<typeof apply>>
    const picks=batch?lockedButtonProbes(parent.designAudit!,from.m,from.lockedSelectors,requested,batch.blank):requested
    const selected=await apply(picks)
    const adjusted=picks.filter((p,i)=>p!==requested[i])
    if (adjusted.length) batch!.send({lockedProbes:adjusted})
    const result={caseId,c,draft,rewrite,whole,base,from,...selected,main:selected.next.m}
    // 同批静态初稿的 HTML 固定。只复用已核对的原画面，每个候选仍独立渲染，
    // 每次读取检查记录并核对截图。限制保留数量和体积，不跨请求、项目或阅读模式。
    const drafts=new Map<string,Shot>()
    let bytesLeft=8*1024*1024
    // 同一份主画面补丁重放到已查过的尺寸。不能用该尺寸的验收行号重新选元素。
    const replay=async({target,image,expected,saved,recordHash}:ReturnType<typeof previewTarget>,{candidate,changes}:Attempt)=>{
      const ref=whole?undefined:await render(b,target)
      if (stopped?.()) throw new Error('已停止')
      const prior=drafts.get(image)
      const before=prior ?? await render(b,target,whole?{html,compare,reading:true}:{changes:parent.changes,ref,reading:true})
      if (stopped?.()) throw new Error('已停止')
      if (sha256(before.png)!==expected) throw new Error('当前画面与该尺寸的截图不同，请重新检查该尺寸')
      if (batch && draft && !prior && drafts.size<4 && before.png.length<=bytesLeft) {
        drafts.set(image,before)
        bytesLeft-=before.png.length
      }
      remember(image,expected)
      remember(saved,recordHash)
      const after=await render(b,target,whole?{html:candidate,compare,reading:true}:{changes,ref,reading:true})
      if (stopped?.()) throw new Error('已停止')
      return {from:before,next:after,simulate:async()=>{
        const opposite=await simulateTheme(b,target,before,html,parent.changes,compare)
        if (stopped?.()) throw new Error('已停止')
        requireThemeChange(!opposite.png.equals(before.png))
        const next=await simulateTheme(b,target,after,candidate,changes,compare)
        if (stopped?.()) throw new Error('已停止')
        return {from:opposite,next}
      }}
    }
    const read=(item:ReadingTarget,attempt:Attempt)=>replayReading(b,c,parent,item,html,attempt.candidate,attempt.changes,remember,stopped,
      attempt.patch.gapTargets,attempt.patch.buttonTargets)
    let opposite:Awaited<ReturnType<typeof simulateTheme>>|undefined
    const otherTheme=async(attempt:Attempt)=>{
      opposite ??= await simulateTheme(b,c,from,html,parent.changes,compare)
      if (stopped?.()) throw new Error('已停止')
      requireThemeChange(!opposite.png.equals(from.png))
      const next=await simulateTheme(b,c,attempt.next,attempt.candidate,attempt.changes,compare)
      if (stopped?.()) throw new Error('已停止')
      return {from:opposite,next}
    }
    if (simulate) return {...result,simulated:await otherTheme(selected)}
    if (reading) {
      const original=await read(reading,selected)
      const view=mirror ? await original.simulate() : original
      return {...result,reading:view}
    }
    if (extra) {
      const view=await replay(extra,selected)
      return mirror ? {...result,simulated:await view.simulate()} : {...result,from:view.from,next:view.next}
    }
    if (batch) {
      const trial=inkTrial(selected.patch,picks)
      type View=PreviewView
      const selectors=new Set(selected.patch.changes.flatMap(c=>c.selectors))
      // 只试排列间距时尚未改动按钮。为可能的局部建议保留该画面上的原始范围，
      // 这份取景信息不参与风险判定，也不改变实际补丁。
      let frameButtons=selected.patch.buttonTargets
      if (batch.capture && picks.length===1 && batch.blank.has(picks[0].index) && selected.patch.gapTargets.size) {
        const groups=parent.designAudit!.rows.flatMap((row,index)=>
          row.buttonFor===picks[0].index && row.gapProbe && row.buttonSlots? [{row,index}]:[])
        if (groups.length===1) {
          const {row,index}=groups[0]
          frameButtons=new Map(row.locations.map(p=>[p.path,new Map([['original',{index,css:parseFloat(row.actual),unchanged:true}]])]))
        }
      }
      const viewAt=async(item:PreviewSize,attempt:Attempt):Promise<View & {simulate?:()=>Promise<View>}>=>{
        if (item.key==='theme') return otherTheme(attempt)
        if (item.reading) return read(item.reading,attempt)
        if (!item.shots) throw new Error('缺少截图')
        const target=previewTarget(c,parent,item.key)
        if (target.target.screen!==(item.screen ?? 1)) throw new Error('屏次已变化')
        return replay(target,attempt)
      }
      const scores=new Map<string,Pick<DesignAudit,'review'|'unknown'>>()
      const crowded=new Set<string>()
      const gaps:GapHints=new Map()
      type Tracking={traces?:TargetTrace[];shift?:ReturnType<typeof trackShift>;fontBox?:Rect}
      const tracked=new Map<string,Partial<Record<TrialMode,Tracking>>>()
      type ViewSample=GapSample & {size:string;mode:TrialMode}
      const samples=new Map<number,ViewSample[]>()
      const fixed=selected.patch.fontSizes.filter(p=>!batch.blank.has(p.index))
      const fonts=fontTrials(parent.designAudit!,picks,batch.blank,selected.patch.numbers,fixed)
      const holdFonts=fonts.length>0 && fixed.length>0
      const fontSelectors=fonts.length && selected.patch.fontSizes.length>1?
        new Set(selected.patch.changes.filter(c=>c.property==='font-size').flatMap(c=>c.selectors)):undefined
      const fontReadings=new Map<string,ReturnType<typeof measureFontSizes>>()
      const fontPick=batch.blank.size===1?fonts[0]?.[0]:undefined
      let fontRisk:{size:string;mode:TrialMode}|undefined
      let fontComparison:({pick:DesignPick}|{changes:DesignPick[]}) & {risk?:typeof fontRisk}|undefined
      // 仅为单组留空试算保留局部备选。逐画面比较，同一尺寸的不同阅读模式不能彼此抵消。
      const probe=picks.length===1 && batch.blank.has(picks[0].index) && picks[0].buttonScope && !picks[0].buttonSubset &&
        picks[0].value===parent.designAudit!.rows[picks[0].index].gapProbe
      const smaller=probe?selected.patch.numbers.flat().find(p=>p.buttonSubset && p.index===picks[0].index):undefined
      type Focus={size:string;mode:TrialMode;full:number;partial:number}
      type GroupView={shift:number;proof?:ShiftProof;recheck?:(m:Measurement)=>NeighborReading|undefined}
      const groupShifts=new Map<string,{full:number;compare:ReturnType<typeof trackNeighbors>}>()
      const candidate=new Map<string,GroupView>()
      let kept:Map<string,GroupView>|undefined
      let neighbor:Focus|undefined,preserved:(Focus & {previous:number})|undefined
      let fewerButtons:{pick:DesignPick;fullShift:number;partialShift:number;alternating?:boolean;
        neighbor?:Focus;preserved?:typeof preserved}|undefined
      let fullShift=0,partialShift=0
      const compareGroup=(key:string,view:View,full:boolean)=>{
        for (const mode of ['normal',...readingModes] as const) {
          const frame=mode==='normal'?view:view.display?.(mode)
          if (!frame) continue
          const shift=buttonShift(frame.from.m,frame.next.m,selected.patch.buttonTargets)
          if (shift===undefined) return false
          const id=mode+'/'+key
          if (full) {
            groupShifts.set(id,{full:shift,compare:trackNeighbors(frame.from.m,frame.next.m,selected.patch.buttonTargets)})
            fullShift=Math.max(fullShift,shift)
            continue
          }
          const original=groupShifts.get(id),prior=kept?.get(id)
          if (!original || shift>(prior?.shift ?? original.full)) return false
          partialShift=Math.max(partialShift,shift)
          // 已有通过的局部方案时，换位置必须消除原来的额外位移，且不能把问题转移到别的画面。
          if (prior?.recheck) {
            const stable=prior.recheck(frame.next.m)
            if (!stable) return false
            const focus=fewerButtons?.neighbor
            if (focus?.size===key && focus.mode===mode)
              preserved={size:key,mode,full:stable.full,previous:focus.partial,partial:stable.partial}
            candidate.set(id,{shift,proof:stable.proof})
          } else {
            const other=original.compare?.(frame.next.m)
            if (kept && other) return false
            candidate.set(id,{shift,proof:other?.proof,recheck:other?.recheck})
            if (other && (!neighbor || other.partial-other.full>neighbor.partial-neighbor.full))
              neighbor={size:key,mode,full:other.full,partial:other.partial}
          }
        }
        return true
      }
      let canCompare=!!smaller
      let hasWarnings=false
      function sampleGaps(size:string,mode:TrialMode,frame:FrameView) {
        for (const [index,item] of gapSamples(frame.from.m,frame.next.m,selected.patch.gapTargets,selected.patch.buttonTargets)) {
          const group=samples.get(index) ?? []
          group.push({...item,size,mode})
          samples.set(index,group)
        }
      }
      let complete=true, layoutRisk=false
      type SwapCheck={axes:Set<string>;buttonIndex:number;sample?:ViewSample}
      type ScopeTrial={index?:number;previous:number;review:number;swap?:SwapCheck}
      type PartialTrial=ScopeTrial & {index:number;changes:DesignPick[];tried:number}
      // 试算和当前选择共用风险判定。每档独立重放，不能把试算背景混入所选文字色的推荐。
      const assess=(size:string,view:View,attempt:Attempt,colors=trial,scope?:ScopeTrial):TrialIssue|undefined=>{
        const {from,next,readingIssue,risks=[]}=view
        const traces:TargetTrace[]=[]
        const normalTrace:Tracking={traces}
        const {targetPairs,firstWarningBoxes,...feedback}=previewFeedback(from.m,next.m,attempt.next.m,attempt.patch,colors,size,next.dark,
          {readingRisks:view.risks,...(attempt===selected?{crowded,gaps,traces,
            onShift:batch.capture?finding=>{normalTrace.shift=trackShift(from.m,next.m,finding)}:undefined}:{})})
        const {warnings,readings,layoutRisk:layout,onlyContrast}=feedback
        const originalHits:AuditTargets|undefined=scope?new Map():undefined
        const actualHits:AuditTargets|undefined=scope?new Map():undefined
        const previous=auditDesign(spec,from.m,originalHits), current=auditDesign(spec,next.m,actualHits)
        if (attempt!==selected) {
          const score=scores.get(size)
          const layoutIssue=trialLayoutIssue(next.m,'normal') ?? readingIssue?.()
          if (layoutIssue) return layoutIssue
          if (!score || current.review>previous.review || current.unknown>Math.min(score.unknown,previous.unknown))
            return {mode:'normal',reason:'规范待核对或无法判断的项目增加。'}
          if (scope) {
            const held=size || scope.index===undefined?undefined:selected.patch.numberReviews.get(scope.index)
            if (!preservesReviews(originalHits!,actualHits!,held)) return {mode:'normal',reason:'暂缓项或其他位置的偏差发生变化。'}
            if (!scope.swap && scope.index===undefined && (current.review>score.review || (!size && current.review===score.review)))
              return {mode:'normal',reason:'加选内边距未能保留原修正效果。'}
            if (scope.swap) {
              // 内边距只覆盖这一组按钮。换掉间距试算后，原轴上的其他控件也必须通过。
              if (current.review>score.review) return {mode:'normal',reason:'待核对项多于当前选择。'}
              const modes:TrialMode[]=view.display?['normal',...readingModes]:['normal']
              for (const mode of modes) {
                const frame=mode==='normal'?view:view.display!(mode)
                if (repairedGapFindings(frame.next.m,scope.swap.axes).length) return {mode,reason:'原排列方向仍有拥挤控件。'}
                const samples=gapSamples(frame.from.m,frame.next.m,attempt.patch.gapTargets,attempt.patch.buttonTargets)
                // 联动时同一容器可能还有其他控件。建议旁的读数只取这组按钮。
                const sample=samples.get(scope.swap.buttonIndex),best=scope.swap.sample
                if (sample && (!best || sample.distance-sample.limit<best.distance-best.limit))
                  scope.swap.sample={...sample,size,mode}
              }
            } else if (!size) {
              if (scope.index!==undefined && (current.review>=previous.review || current.review>score.review+parent.designAudit!.rows[scope.index].count))
                return {mode:'normal',reason:'暂缓后未能保留其他修正的效果。'}
              scope.previous=previous.review
              scope.review=current.review
            }
          } else if (current.review>score.review) return {mode:'normal',reason:'待核对项多于当前选择。'}
          if (!warnings.length) return
          // 原字号的对比度告警可以继续试色。放大或加大间距后的阅读问题必须先解决。
          const readingFirst=warnings.length===risks.length
          const mode=readingFirst?risks[0].mode:'normal'
          return {mode:mode==='large'||mode==='spacing'?mode:'normal',reason:warnings[0].replace(/^(原字号|字号 200%|加大间距) · /,''),
            boxes:readingFirst?risks[0].boxes:firstWarningBoxes,
            contrast:onlyContrast && risks.every(r=>r.mode==='normal')}
        }
        if (view.crowded) for (const selector of view.crowded) crowded.add(selector)
        if (view.gaps) mergeGapHints(gaps,view.gaps)
        if (current.review>previous.review) warnings.push('规范待核对项增加。')
        if (current.unknown>previous.unknown) warnings.push('无法判断的规范项增加。')
        // 留空时的试算起点也可能被试用，和其他候选一样检查仍存在的裁切、溢出和重叠。
        if (batch.probe && !warnings.length) {
          const issue=trialLayoutIssue(next.m,'normal') ?? readingIssue?.()
          if (issue) {
            const label=issue.mode==='large'?'字号 200% · ':issue.mode==='spacing'?'加大间距 · ':''
            warnings.push(label+issue.reason)
            if (readingIssue) feedback.riskModes.push(issue.mode)
            layoutRisk=true
          }
        }
        scores.set(size,{review:current.review,unknown:current.unknown})
        if (fontSelectors) fontReadings.set(size,measureFontSizes(from.m,selected.patch))
        if (fonts.length && warnings.length && !fontRisk) {
          const mode=feedback.riskModes[0]
          fontRisk={size,mode:mode==='large'||mode==='spacing'?mode:'normal'}
        }
        hasWarnings ||= warnings.length>0
        if (canCompare) canCompare=!hasWarnings && compareGroup(size,view,true)
        layoutRisk ||= layout || risks.some(r=>r.mode!=='normal')
        const info={previous:previous.review,review:current.review,pageDark:next.m.pageTheme?.dark}
        if (batch.capture) {
          if (fontSelectors) normalTrace.fontBox=fontBounds(next.m,fontSelectors)
          const byMode:Partial<Record<TrialMode,Tracking>>={normal:normalTrace}
          if (view.display) for (const mode of readingModes) {
            const frame=view.display(mode)
            byMode[mode]={traces:frame.traces,fontBox:fontSelectors && fontBounds(frame.next.m,fontSelectors),
              shift:frame.moved && trackShift(frame.from.m,frame.next.m,frame.moved)}
          }
          tracked.set(size,byMode)
          const normal={from,next,targetPairs}
          if (!hasWarnings && complete && (selected.patch.gapTargets.size || selected.patch.buttonTargets.size)) {
            sampleGaps(size,'normal',normal)
            if (view.display) for (const mode of readingModes) sampleGaps(size,mode,view.display(mode))
          }
          const frames=view.display?readingFrames(normal,view.display,selectors,frameButtons):{normal:previewFrame(normal,selectors,frameButtons)}
          batch.capture.capture(size,frames,{...info,...feedback,canTry:false})
        }
        batch.send({size,...info,warnings,readings,mode:feedback.riskModes[0]})
      }
      // 原记录和模拟画面成对重放，预览与每次候选验证都必须走完同一组条件。
      const visit=async(attempt:Attempt,accept:(key:string,view:View)=>boolean)=>{
        for (const item of batch.sizes) {
          if (stopped?.()) throw new Error('已停止')
          const paired=!!attempt.patch.pageTheme && item.key!=='theme'
          let key=item.key
          try {
            const view=await viewAt(item,attempt)
            if (!accept(key,view)) return false
            if (paired) {
              key='theme/'+item.key
              if (stopped?.()) throw new Error('已停止')
              if (!accept(key,await view.simulate!())) return false
            }
          } catch(e) {
            if (stopped?.()) throw new Error('已停止')
            if (attempt!==selected) return false
            complete=false
            const error=(e as Error).message.includes('截图不同')?'当前画面与截图不同，请重新检查这个尺寸。':'无法复核，请重新检查这个尺寸。'
            const themeError=e instanceof ThemeSimulationError?e.message:'无法稳定模拟另一主题，请核对页面主题设置。'
            batch.send({size:key,error:key==='theme' || key!==item.key?themeError:item.reading ? error.replace('这个尺寸','阅读设置') : error})
            if (paired && key===item.key) batch.send({size:'theme/'+key,error:'原记录无法复核，已跳过主题模拟。'})
          }
        }
        return true
      }
      assess('',result,selected)
      await visit(selected,(key,view)=>{assess(key,view,selected);return true})
      const ensureFresh=()=>{
        if (stopped?.()) throw new Error('已停止')
        if (!batch.fresh()) throw new Error('规范或检查记录已变化，请刷新页面后重新检查。')
      }
      const pending:{changes:DesignPick[];colors:typeof trial;added:number[]}[]=[]
      const chosen=new Set(picks.map(p=>p.index))
      let relatedRisk=false
      function planColors(replacements:DesignPick[],colors:typeof trial) {
        const {alternatives,unresolved}=colors.result(true)
        relatedRisk ||= [...alternatives,...unresolved].some(p=>!chosen.has(p.index))
        const inks=unresolved.length?colors.themeChanges(alternatives,true):alternatives
        if (!inks.length) return
        const added=inks.filter(p=>!chosen.has(p.index)).map(p=>p.index)
        if (!replacements.length && !added.length) return
        pending.push({changes:[...replacements,...inks],colors,added})
      }
      if (complete && !layoutRisk) planColors([],trial)
      let contrastBlocked=false
      let buttonComparison:{changes:DesignPick[];shifts?:{trial:number;full:number;partial:number}[]}|undefined
      const rejected:{changes:DesignPick[];size:string;mode:TrialMode;reason:string;trial?:number}[]=[]
      const testValues=async(replacements:DesignPick[],purpose:'verify'|'dimension'|'fewer'|'font',scope?:ScopeTrial,onFailure?:(frame:FrameView)=>void)=>{
        try {
          const values=picks.filter(p=>p.index!==scope?.index).map(p=>replacements.find(r=>r.index===p.index) ?? p)
          // 额外颜色或内边距只用于临时复核。用户选择和另存请求均保持原样。
          values.push(...replacements.filter(r=>!chosen.has(r.index)))
          const attempt=await apply(designPicks(parent.designAudit,values))
          const colors=inkTrial(attempt.patch)
          // 同一轮可能有多个独立的替代值。局部按钮方案可以在复查通过后整套替换。
          const allowColor=purpose==='dimension' || purpose==='font' && hasWarnings
          const font=purpose==='font' || (allowColor && fontPick && replacements.length===1 &&
            replacements[0].index===fontPick.index && replacements[0].value===fontPick.value)
          const buttons=!scope && (purpose==='fewer' || allowColor && !buttonComparison) && replacements.some(p=>p.buttonSubset)
          const markSwap=scope?.swap && replacements.some(p=>p.buttonSubset && p.buttonScope)
          const option=scope?batch.capture?.beginOption(scope.index===undefined || scope.swap?'padding':'deferred',
            markSwap?[scope.swap!.buttonIndex]:[]):
            font?batch.capture?.beginOption('font'):
            buttons?batch.capture?.beginOption('buttons',replacements.map(p=>p.index),purpose==='fewer' && !!kept):undefined
          let needsColor=false
          let reported=false
          function accepts(key:string,view:View) {
            const issue=assess(key,view,attempt,colors,scope)
            if (!issue) {
              if (purpose==='fewer' && !compareGroup(key,view,false)) return false
              if (option) {
                const capture=(mode:TrialMode,next:ThemeFrame)=>{
                  const trace=tracked.get(key)?.[mode]
                  const shift=font?undefined:purpose==='fewer'?candidate.get(mode+'/'+key)?.proof:trace?.shift?.(next.m)
                  const box=font && trace?.fontBox && fontSelectors?fontBounds(next.m,fontSelectors):undefined
                  option.capture(key,mode,next.png,measureSpaces(next.m,trace?.traces),
                    buttons || markSwap?buttonBox(next.m,attempt.patch.buttonTargets):undefined,shift,
                    box && trace?.fontBox?[trace.fontBox,box]:undefined)
                }
                capture('normal',view.next)
                if (view.display) for (const mode of readingModes) capture(mode,view.display(mode).next)
              }
              return true
            }
            // 只解释本次实际试过的数值搭配，保留最早不通过的画面。联动试色仍可单独通过。
            if ((allowColor || font) && !reported) {
              const {mode,reason}=issue
              const frame=mode==='normal'?view:view.display?.(mode)
              if (frame) onFailure?.(frame)
              const trial=frame && batch?.capture?.captureTrial(key,mode,frame.next.png,issue.boxes)
              rejected.push({changes:replacements,size:key,mode,reason,trial})
              reported=true
            }
            if (issue.contrast && allowColor) {
              contrastBlocked=true
              needsColor=true
              return attempt.patch.inks.length>0 || attempt.patch.relatedInks.length>0
            }
            return false
          }
          if (!accepts('',{from,next:attempt.next})) return
          if (!await visit(attempt,accepts)) return
          if (purpose==='fewer' && (candidate.size!==groupShifts.size || kept && !preserved)) return
          if (!needsColor) {
            option?.commit()
            if (font) fontComparison=fontPick?{pick:fontPick,risk:fontRisk}:{changes:replacements,risk:fontRisk}
            if (buttons && option) buttonComparison={changes:replacements}
            return colors
          }
          planColors(replacements,colors)
        } catch {
          if (stopped?.()) throw new Error('已停止')
        }
      }
      // 只替换已勾选的背景，保留所有文字色。候选必须再通过整页实测。
      const surfaceChanges=complete && !layoutRisk ? trial.backgroundChanges() : []
      let background
      if (surfaceChanges.length) {
        ensureFresh()
        batch.send({testingBackground:surfaceChanges})
        const verified=await testValues(surfaceChanges,'verify')
        if (verified) background={changes:surfaceChanges,evidence:trial.evidence(verified.minima,true)}
      }
      if (complete && canCompare && smaller) {
        const alternates=parent.designAudit!.rows[smaller.index].buttonAlternates ?? []
        const plans=[smaller,...alternates.map(({value,slots})=>({...smaller,value,buttonSubset:slots.join(',')}))]
        for (const pick of plans) {
          ensureFresh()
          const alternating=pick!==smaller || undefined
          // 每次重新比较全部画面。不能沿用上一个候选的最大位移、组外标记或试算截图。
          candidate.clear()
          partialShift=0
          neighbor=undefined
          preserved=undefined
          batch.send({testingFewer:pick,alternating,checkingNeighbors:!!kept})
          if (!await testValues([pick],'fewer')) continue
          kept=new Map(candidate)
          fewerButtons={pick,fullShift,partialShift,neighbor,alternating,preserved}
          if (!neighbor) break
        }
      }
      // 留空字号与已选字号一起试算时，后续数值替换也只能调整留空项。
      const groups=holdFonts?selected.patch.numbers.filter(group=>batch.blank.has(group[0].index)):selected.patch.numbers
      const testing=(plan:DesignPick[],step:number,limit:number)=>batch.send({step,limit,
        ...(plan.length===1?{testing:plan[0]}:plan.length===2?{testingPair:plan}:{testingBundle:plan})})
      // 起点通过时补一组对照。起点有风险时，单组由常规数值试算处理，多组先试保留大小顺序的搭配。
      const triedFonts=new Set<string>()
      const fontKey=(plan:DesignPick[])=>plan.map(p=>p.index+'='+p.value).sort().join(',')
      if (complete && fonts.length && (!fontPick || !hasWarnings || holdFonts)) {
        const plans=hasWarnings?fonts:fonts.slice(0,1)
        for (const [i,changes] of plans.entries()) {
          ensureFresh()
          testing(changes,i+1,plans.length)
          if (await testValues(changes,'font')) break
          triedFonts.add(fontKey(changes))
        }
      }
      const minimums=gapMinimums(selected.patch.gapTargets,gaps)
      let paddingPlan:PaddingPlan|undefined
      const dimensions=complete && !fontComparison && (layoutRisk || fontRisk) && groups.length ? await tryDimensions(groups,async(replacements,step,limit)=>{
        ensureFresh()
        if (triedFonts.size && triedFonts.has(fontKey(replacements))) return false
        testing(replacements,step,limit)
        let hint:ReturnType<typeof paddingAfterClip>
        const passed=await testValues(replacements,'dimension',undefined,({from,next})=>{
          if (replacements.length===1 && minimums.has(replacements[0].index))
            hint=paddingAfterClip(from.m,next.m,selected.patch,replacements[0],true)
        })
        return passed?true:hint ?? false
      },selected.patch.numberTargets,crowded,minimums,plan=>{paddingPlan=plan}) : undefined
      // 优先保留原勾选范围。即使无需调整排版，加选颜色也要从原稿重放，任何警告都不再放行。
      let mixed, extension
      const combination=dimensions?.pair ?? dimensions?.bundle
      const verifiedLayout=!!(fontComparison || dimensions?.choices.length || combination)
      if (pending.length && !verifiedLayout) {
        const plan=pending.sort((a,b)=>a.added.length-b.added.length ||
          Number(a.changes.some(c=>c.themes))-Number(b.changes.some(c=>c.themes)) ||
          a.changes.length-b.changes.length).slice(0,trialLimit)
        for (const [i,{changes,colors,added}] of plan.entries()) {
          ensureFresh()
          batch.send({...(added.length?{testingExtension:true}:{testingMix:changes}),step:i+1,limit:plan.length})
          const verified=await testValues(changes,'verify')
          const proof=verified?colors.evidence(verified.minima,false,changes):[]
          if (added.length) {
            if (verified) extension={added,changes,evidence:proof}
          } else {
            mixed={tried:i+1,changes:verified?changes:[],evidence:proof}
          }
          if (verified) break
        }
      }
      // 通用色无解时，分主题候选也必须重新渲染。只要有一张未通过，就不显示试用入口。
      const colors=complete?trial.result():{alternatives:[],unresolved:[]}
      let themed:DesignPick[]|undefined
      if (colors.unresolved.length && !layoutRisk && !background && !extension) {
        const plan=trial.themeChanges(colors.alternatives)
        if (plan.length) {
          ensureFresh()
          batch.send({testingThemes:true})
          if (await testValues(plan,'verify')) themed=plan
        }
      }
      let deferred:PartialTrial|undefined
      let paddingExtension
      let buttonSwap
      if (complete && layoutRisk && !verifiedLayout && !mixed?.changes.length && !extension) {
        // 完整保留已选项时至多额外复核一次。暂缓建议仍独立计算，用户可以不扩大范围。
        if (paddingPlan && picks.length+paddingPlan.added.length<=pickLimit) {
          ensureFresh()
          batch.send({testingPadding:true})
          const candidate={...paddingPlan,previous:0,review:0}
          if (await testValues(candidate.changes,'verify',candidate)) paddingExtension=candidate
        }
        // 加宽后仍拥挤，或误触虽消失却引起位移、裁切等风险。后者按原画面的缺口试算。
        const index=picks[0].index
        const minimum=minimums.get(index) ?? parent.designAudit!.rows[index].gapRisk
        if (!paddingExtension && minimum!==undefined) {
          const buttons=buttonFallback(parent.designAudit!,from.m,from.lockedSelectors,picks,batch.blank,minimum)
          for (const {pick,gap} of buttons ?? []) {
            ensureFresh()
            const joint=gap?true:undefined
            const changes=gap && gap.value!==picks[0].value?[pick,gap]:[pick]
            batch.send({testingButtons:pick,joint,gap})
            const swap:SwapCheck={axes:new Set(selected.patch.gapTargets.keys()),buttonIndex:pick.index}
            if (await testValues(changes,'verify',{index:joint?undefined:index,swap,previous:0,review:0})) {
              buttonSwap={index,changes,joint,sample:swap.sample}
              break
            }
          }
        }
        const plans=holdFonts?[]:deferralPlans(selected.patch,crowded,minimums)
        for (const [i,plan] of plans.entries()) {
          ensureFresh()
          batch.send({testingDeferred:plan.index,step:i+1,limit:plans.length})
          const candidate={...plan,tried:i+1,previous:0,review:0}
          if (await testValues(plan.changes,'verify',candidate)) {
            deferred=candidate
            break
          }
        }
      }
      ensureFresh()
      if (complete) verifyScreens(evidence)
      if (batchKey && batchKey!==snapshotBase(parent,spec,requested)) throw new Error('检查期间方案已变化，请重新检查。')
      const captures=complete && batchKey?batch.capture?.finish(adjusted.length?snapshotBase(parent,spec,picks):batchKey,evidence,minimums):undefined
      // 只附上本次实际保留的对照图读数。摘要最大值可能来自别的画面。
      if (fewerButtons && buttonComparison && captures?.options) {
        buttonComparison.shifts=captures.options.flatMap(({size,mode,trial})=>{
          const id=mode+'/'+size,move=kept?.get(id),start=groupShifts.get(id)
          return move && start?[{trial,full:start.full,partial:move.shift}]:[]
        })
      }
      const measured=captures && !hasWarnings?picks.flatMap(({index})=>
        gapSampleGroup(samples.get(index) ?? [],captures.sizes) ?? []):[]
      const relatedBlocked=relatedRisk && !background && !extension && !mixed?.changes.length && !verifiedLayout
      const backgroundBlocked=complete && !layoutRisk && trial.canTryBackground() && !background && !extension
      const comparisons=complete?trial.comparisons(themed ?? [...colors.alternatives,...(background?.changes ?? [])]):[]
      const estimates=(paddingExtension?.changes ?? deferred?.changes ?? extension?.changes ?? mixed?.changes ?? combination ?? dimensions?.choices ?? []).flatMap(({index,value})=>{
        const minimum=minimums.get(index)
        return minimum && parseFloat(value)>=minimum ? [{index,minimum:Math.ceil(minimum*100)/100}] : []
      })
      const context=complete && fontReadings.size?fontContext(parent.designAudit!,picks.filter(p=>batch.blank.has(p.index)),fixed,
        fontComparison && ('pick' in fontComparison?[fontComparison.pick]:fontComparison.changes),hasWarnings,fontReadings):undefined
      const showContext=context && (holdFonts || 'screens' in context)
      batch.send({done:true,complete,captures,fontComparison,fontContext:showContext?context:undefined,fewerButtons,buttonComparison:captures?.options?.[0]?.kind==='buttons'?buttonComparison:undefined,
        gapSamples:measured.length?measured:undefined,dimensions,deferred,paddingExtension,buttonSwap,rejected:complete && rejected.length?rejected:undefined,
        gapEstimates:estimates.length?estimates:undefined,mixed,extension,background,backgroundBlocked,relatedBlocked,contrastBlocked,comparisons,themed,...colors})
    }
    return result
  })
  if (!batch) verifyScreens(evidence)
  return rendered
}

// 浏览检查截图时仍按当前方案和规范核对身份，不能仅凭前端标识返回截图。
function snapshotBase(parent:Run,spec:string,input:unknown) {
  const picks=designPicks(parent.designAudit,input)
  const c=loadCase(parent.case)
  const dir=runDir(parent.case,parent.id)
  const hash=(path:string)=>sha256(readFileSync(storedPath(path)))
  const candidate=parent.kind==='design' || parent.mode==='html' ? hash(join(dir,'candidate.html')) : undefined
  const base=parent.kind!=='design' && c.source.kind!=='url' ? sha256(baselineHtml(c)) : undefined
  return sha256(JSON.stringify([parent,c,spec,picks,hash(join(dir,'after.png')),candidate,base]))
}

function readingSnapshotKey(parent:Run,spec:string,input:unknown,size:string) {
  const key=parent.designAudit?.pageTheme && size.startsWith('theme/')?size.slice(6):size
  const item=savedReadingTargets(parent).find(x=>x.key===key)?.reading
  if (!item) throw new Error('请选择已检查的阅读设置')
  const hash=(path:string)=>sha256(readFileSync(storedPath(path)))
  const shots=['normal',...readingModes].map(mode=>hash(readingEvidence(readingDir(parent.case,parent.id),mode,item.archive,String(item.report.checkedAt))))
  return sha256(JSON.stringify([snapshotBase(parent,spec,input),size,item,shots]))
}

export async function previewDesign(parent: Run, spec: string, input: unknown, stopped?: () => boolean, size?:unknown, mode?:unknown,
  snapshots?:PreviewSnapshots,snapshot?:unknown,trial?:unknown) {
  const selectedMode=mode===undefined?'normal':mode
  if (selectedMode!=='normal' && selectedMode!=='large' && selectedMode!=='spacing') throw new Error('请选择已检查的阅读设置')
  if (trial!==undefined && (!snapshots || typeof snapshot!=='string' || !snapshot.startsWith('batch/') ||
      typeof trial!=='number' || !Number.isSafeInteger(trial) || trial<1)) throw new Error('请选择本次检查的试算画面')
  if (snapshots && typeof snapshot==='string' && snapshot.startsWith('batch/')) {
    if (size!==undefined && typeof size!=='string') throw new Error('请选择已检查的尺寸')
    if (mode!==undefined && !/^(theme\/)?reading\//.test(size ?? '')) throw new Error('请选择已检查的阅读设置')
    const saved=snapshots.read(snapshot,snapshotBase(parent,spec,input),selectedMode,size,trial as number|undefined)
    if (saved) return saved
  }
  const identify=snapshots && (snapshot===true || typeof snapshot==='string') && typeof size==='string'
    ? ()=>readingSnapshotKey(parent,spec,input,size) : undefined
  const key=identify?.()
  if (key && typeof snapshot==='string') {
    const saved=snapshots?.read(snapshot,key,selectedMode)
    if (saved) return saved
  }
  if (key) snapshots?.clear()
  const result=await renderDesignRepair(parent,spec,input,{preview:true,stopped,size,mode})
  const {patch,main}=result
  const reading='reading' in result ? result.reading : undefined
  const simulated='simulated' in result ? result.simulated : undefined
  const {from,next}=reading ?? simulated ?? result
  // 放大与间距只用于展示和阅读风险比较。规范与文字色始终以原字号画面为准。
  const {targetPairs,firstWarningBoxes:_,...feedback}=previewFeedback(from.m,next.m,main,patch,undefined,'',next.dark,{readingRisks:reading?.risks})
  const selected = new Set(patch.changes.flatMap(change => change.selectors))
  const normal={from,next,targetPairs}
  const canTry=((patch.numbers.length>0 || (patch.summary.groups>1 && patch.numberTargets.size>0)) &&
    (feedback.layoutRisk || !!reading?.risks.some(r=>r.mode!=='normal'))) ||
    (feedback.canTryColor && feedback.onlyContrast)
  const details={canTry,pageDark:next.m.pageTheme?.dark,review:auditDesign(spec,next.m).review,...feedback}
  if (reading) {
    const info={...details,previous:auditDesign(spec,from.m).review}
    if (key && snapshots) {
      if (identify?.()!==key || stopped?.()) throw new Error('阅读记录或修正内容已变化，请重新测量。')
      const frames=readingFrames(normal,reading.display,selected)
      return {...info,...encodeFrame(frames[selectedMode]),snapshot:snapshots.save(key,frames,info)}
    }
    return {...info,...encodeFrame(previewFrame(selectedMode==='normal'?normal:reading.display(selectedMode),selected))}
  }
  return {...details,...encodeFrame(previewFrame(normal,selected),size!==undefined),
    ...(size===undefined?{}:{previous:auditDesign(spec,from.m).review})}
}

/** 以原方案重新实测，全组选项都能应用才另存。初稿直接生成新的静态页面，不替换已确认的基线。 */
export async function repairDesign(parent: Run, spec: string, input: unknown, stopped?: () => boolean): Promise<Run> {
  const {caseId,c,draft,rewrite,whole,base,from,patch,changes,candidate,next} = await renderDesignRepair(parent,spec,input,{preview:false,stopped})
  const run = newRun(caseId,draft ? 'design' : rewrite ? 'tune' : 'merge')
  run.parent = parent.id
  run.designSha = parent.designSha
  run.designRepair = patch.summary
  if (patch.gapTargets.size) run.gapWatch=Array.from(patch.gapTargets.keys(),sha256)
  if (parent.screen) run.screen = parent.screen
  if (whole) writeFileSync(join(runDir(caseId,run.id),'candidate.html'),candidate!)
  if (draft) {
    run.direction = '规范修正'
    writeFileSync(join(runDir(caseId,run.id),'after.png'),next.png)
    run.blockedRequests = next.blocked
    run.findings = condense([...designFindings(next), ...verify(c,base,next)])
    run.status = run.findings.some(f => f.level === 'fail') ? 'rejected' : 'candidate'
    recordDesign(run,spec,next.m)
  } else if (rewrite) {
    run.mode = 'html'
    run.direction = parent.direction
    run.baselineSha = parent.baselineSha
    run.designRepair.properties = [...new Set([...(parent.designRepair?.properties ?? []), ...patch.changes.map(x => x.property)])]
    const properties = findDirection(c,parent.direction!).properties.concat(run.designRepair.properties)
    finish(run,base,next,rewriteFindings(c,base,next,properties),spec)
  } else {
    run.changes = changes
    run.baselineSha = parent.baselineSha
    finish(run,base,next,[...prune(run,base,next),...verify(c,base,next)],spec)
  }
  const crowd=targetCrowding(from.m,next.m,patch.gapTargets,undefined,patch.buttonTargets)
  if (crowd) run.findings.push(...crowd.findings)
  const clipped=clippedTargets(from.m,next.m,patch.gapTargets,patch.buttonTargets)
  if (clipped) run.findings.push(clipped)
  // 另存时重新测主画面。补丁的 before.png 指向基线，不能把父方案上的坐标画在那张图上。
  if (run.status==='candidate' && !crowd && !clipped && (patch.gapTargets.size || patch.buttonTargets.size)) {
    const samples=[...gapSamples(from.m,next.m,patch.gapTargets,patch.buttonTargets).values()].map(({index,before,...sample})=>{
      const {label,actual}=parent.designAudit!.rows[index]
      return {...sample,label,from:parseFloat(actual)}
    })
    if (samples.length) run.designRepair.gapProof={
      shot:sha256(next.png),width:next.m.width,height:next.m.height,screen:c.screen,dark:next.dark,samples
    }
  }
  saveRun(run)
  return run
}

/** 从多个候选里挑选改动合成新版本。不混入原候选的评分。 */
export async function merge(caseId: string, picks: { run: string; indexes?: number[] }[], project?: { stopped: () => boolean; palette?: {choice:InkChoice;spec:string;originals:Record<number,string>;validate:()=>void} }): Promise<Run> {
  const c0 = loadCase(caseId), bases = new Map<number,Set<string>>()
  const groups: ResolvedChange[][] = picks.map((p) => {
    const { changes, screen, baselineSha } = loadRun(caseId, p.run)
    const at=screen ?? c0.screen ?? 1
    if (!bases.has(at)) bases.set(at,new Set())
    if (baselineSha) bases.get(at)!.add(baselineSha)
    if (!changes.length) throw new Error(`${p.run} 没有属性补丁，不能合并`)
    return p.indexes ? p.indexes.map((i) => { if (!changes[i]) throw new Error(`${p.run} 没有第 ${i} 条改动`); return changes[i]! }) : changes
  })
  // 单页、盲评和命令行也不能把另一主题的选择静默覆盖。普通补丁沿用原有合并顺序。
  const entries=groups.flatMap((group,run)=>group.map((change,index)=>({run,index,change})))
  const conflict=combinationConflict(entries,!project)
  const palette=project?.palette
  if (palette) {
    if (!conflict) throw new Error('颜色选择已变化，请重新比较')
    const {a,b}=conflict
    groups[a.run][a.index]=chosenInk(groups[a.run][a.index],palette.choice)
    groups[b.run].splice(b.index,1)
  } else if (conflict) {
    const target=({run,index}:typeof conflict.a)=>changeTarget(groups[run]![index]!)
    throw new Error((conflict.reason ?? '同一处选了不同的值')+'。请在 '+target(conflict.a)+' 和 '+target(conflict.b)+' 中保留一条。')
  }
  const changes = mergeChanges(...groups)
  if (!changes.length) throw new Error('没有选中任何改动')
  const run = newRun(caseId, 'merge')
  run.changes = changes
  run.parent = picks.map((p) => p.run).join('+')
  if (project) run.combination = picks.map(({run, indexes}, i) => ({run, indexes:indexes ?? groups[i]!.map((_, j) => j)}))
  return stably(c0, run, async (b) => {
    // 来自不同屏的改动，每一屏都要核对；截图用第一屏。
    const [first, ...rest] = [...bases.keys()].sort((x, y) => x - y), notes: Finding[] = []
    const shoot = async (screen: number) => {
      const c: Case = { ...c0, screen }, base = await renderBase(b, c)
      if (project) {
        const hash=sha256(base.png)
        if (palette && palette.originals[screen]!==hash) throw new Error('原页面已变化，请重新比较文字色')
        if ([...bases.get(screen)!].some(sha=>sha!==hash)) notes.push({
          rule:'baseline-changed',level:'warn',message:`第 ${screen} 屏：当前页面和原方案的改前画面不同，请对照截图确认改动的位置。`
        })
      }
      return { c, base, next: await render(b, c, { changes, audit: true, spacing:!!palette?.spec, ref: base }) }
    }
    const { c, base, next } = await shoot(first!)
    for (const n of rest) { const r = await shoot(n); notes.push(...verify(r.c, r.base, r.next).map(f => ({ rule: f.rule, level: f.level, message: `第 ${n} 屏：${findingText(f)}` }))) }
    if (first! > 1) run.screen = first
    if (project?.stopped()) throw new Error('已停止')
    run.baselineSha = sha256(base.png)
    const removed=await pruneChecked(b,c,base,run,next)
    if (palette) {
      if (project.stopped()) throw new Error('已停止')
      palette.validate()
      if (removed.length || notes.some(n=>n.rule==='baseline-changed'))
        throw new Error('页面或勾选的改动已变化，请重新比较文字色')
      run.combinationInk=true
    }
    finish(run, base, next, [...removed, ...verify(c, base, next), ...notes],palette?.spec)
    saveRun(run)
    return run
  })
}

/** 案例的当前画面。连同页面字体一起取，用来归纳设计规范。 */
export async function snapshot(caseId: string): Promise<{ m: Measurement; png: Buffer; hints: string[] }> {
  const c = loadCase(caseId)
  return withCaseBrowser(c, async (b) => { const s = await renderBase(b, c); return { m: s.m, png: s.png, hints: s.doubts.map((f) => f.message) } })
}

/** 某一版改动生效后的画面数据。 */
export async function rendered(caseId: string, changes: ResolvedChange[]): Promise<Measurement> {
  const c = loadCase(caseId)
  return withCaseBrowser(c, async (b) => { const base = await renderBase(b, c); return (await render(b, c, { changes, ref: base })).m })
}

// 旧稿补测必须与已保存的原图逐字节一致。禁止拿当前页面替换历史证据。
export async function restoreStyles(run:Run, stopped:()=>boolean) {
  const c=loadCase(run.case)
  if (c.source.kind!=='url' || !run.changes.length) throw new Error('请选择有样式改动的项目方案')
  const dir=runDir(run.case,run.id)
  await withCaseBrowser(c, async b=>{
    const target={...c,screen:run.screen ?? c.screen}
    const base=await renderBase(b,target)
    const next=await render(b,target,{changes:run.changes,ref:base})
    if (stopped()) throw new Error('已停止')
    if (!next.png.equals(readFileSync(storedPath(join(dir,'after.png'))))) throw new Error('补测画面与原方案不同，未保存样式，请重新出稿后再核对')
    if (existsSync(storedPath(join(dir,'shared-styles.json')))) throw new Error('已有样式记录，请重新检查')
    saveStyles(run,next.m,next.png,next.dark)
  })
}

/** 把已通过页面的改动带到另一个页面：同一个组件（类名路径、状态、原值都相同）用同样的改法。没有共用组件时返回 null。 */
export async function carry(caseId: string, approved: ResolvedChange[]): Promise<Run | null> {
  const c = loadCase(caseId), run = newRun(caseId, 'merge')
  return stably(c, run, async (b) => {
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
    finish(run, base, next, [...await pruneChecked(b,c,base,run,next), ...verify(c, base, next)])
    saveRun(run)
    return run
  }).then((r) => (r.error?.kind === 'nothing_shared' ? null : r))
}

/** 设计稿在这个地址上还原得出来吗；还原得出来就给出目标画面，供改完源码后比对。 */
export async function target(caseId: string, url: string, changes: ResolvedChange[], size?: Size): Promise<ComparedPage & { png: Buffer; baseAudit: AuditItem[]; basePointer: PointerBlock[]; baseControls?:Control[]; baseMotion?:MotionSample[]; dead: string[]; misfit: boolean }> {
  const c0 = loadCase(caseId)
  if (c0.source.kind !== 'url') throw new Error('只能核对运行中的页面')
  const c: Case = { ...c0, viewport: { ...c0.viewport, ...size }, source: { ...c0.source, url } }
  return withCaseBrowser(c, async (b) => {
    const base = await renderBase(b, c, { compare: 'project' }), next = await render(b, c, { changes, ref: base, compare: 'project' })
    noteVariableLinks(next,base,'styled')
    noteVariableSubmissions(next,base,'styled')
    // 原值已经不是出设计稿时的那个，或者改了不生效，都说明页面变过。
    const now = new Map(base.m.nodes.map((n) => [n.selector, n])), dead = new Set(splitEffective(next.m, changes,{dark:next.dark}).dead.flatMap(x=>x.selectors.map(s=>x.property+'|'+s)))
    const off = changes.filter((x) => x.selectors.some(s=>dead.has(x.property+'|'+s)) || x.selectors.some((s) => { const n = now.get(s); return !n || currentValue(n.style, x.property) !== x.from }))
    return { m: next.m, fields: next.fields, submission: next.submission, links: next.links, png: next.png, baseAudit: base.audit, basePointer:base.pointer, baseControls:base.controls, imageNames:base.imageNames, baseMotion:base.m.motion, misfit: misfit(base.m), dead: off.map((x) => `${x.label} 的 ${x.property}`) }
  })
}

/** 页面导航里通往的其他页面。只取导航区的普通链接，跳过退出、删除、导出这类打开就会起作用的地址。 */
export async function neighbours(caseId: string, url: string): Promise<string[]> {
  const c0 = loadCase(caseId)
  if (c0.source.kind !== 'url') return []
  const c: Case = { ...c0, source: { ...c0.source, url } }
  return withCaseBrowser(c, async (b) => {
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
  return withCaseBrowser(c, async (b) => { const s = await renderBase(b, c, { compare: 'project' }); return { m: s.m, fields: s.fields, submission: s.submission, links: s.links, png: s.png, audit: s.audit, pointer:s.pointer, controls:s.controls, imageNames:s.imageNames, at: s.at } }).catch(() => null)
}

/** 打开改完源码的页面，逐个元素和目标画面比对。 */
export async function compareWith(caseId: string, url: string, want: ComparedPage & { png: Buffer; baseAudit: AuditItem[]; basePointer:PointerBlock[]; baseControls?:Control[]; baseMotion?:MotionSample[] }): Promise<{ png: Buffer; broken: string[]; diffs: string[]; pixels: number; accessibility: Finding[] }> {
  const c0 = loadCase(caseId)
  if (c0.source.kind !== 'url') throw new Error('只能核对运行中的页面')
  const c: Case = { ...c0, viewport: { ...c0.viewport, width: want.m.width, height: want.m.height }, source: { ...c0.source, url } }
  return withCaseBrowser(c, async (b) => {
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
async function renderDesign(b: Browser, c: Case, html: string, keyboard = false, spacing=false) {
  const next = await render(b, c, { html, audit: true, keyboard, controls:true, spacing })
  return { m: next.m, png: next.png, blocked: next.blocked, findings: designFindings(next) }
}

function designFindings(next: Shot) {
  const findings = [...structuralFindings(next.m, next.blocked), ...designOverlaps(next.m)]
  findings.push(...brokenControlErrors(next.controls), ...auditFindings(next.audit), ...pointerFindings(next.pointer), ...next.focus)
  return condense(findings)
}

type ReadingOptions = { supplement?: boolean; size?: Size; dark?: boolean; screen?: number; progress?: (s: string) => void }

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
  return captureReading(c, readingDir(caseId, runId), options.progress, {html, run, plan:run?.recheck, supplement:options.supplement})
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

// 预览和正式检查共用同一套浏览器测量。预览不保存报告，也不生成本地文字比对密钥。
async function sampleReading(b:Browser,c:Case,
  {html,changes,progress,plan,stamp,stopped,preview,themeBase}:{themeBase?:ThemeFrame;preview?:boolean;html?:string;changes?:ResolvedChange[];progress?:ReadingOptions['progress'];plan?:Recheck;stamp?:boolean;stopped?:()=>boolean}) {
  const reading=preview?'preview':true
  const measurements=new Map<string,Measurement>()
  const { width, height, scale } = c.viewport
  checkSize(c.viewport, scale)
  const screenshots = new Map<string, Buffer>()
  const tests: ReadingReport['tests'] = []
  let contrast: ReadingReport['contrast']
  const { page } = await open(b, c, html)
  try {
    const live = !html && c.source.kind === 'url'
    if (changes && html === undefined) {
      await page.addStyleTag({ content: toCss(changes, true) })
      if (live) await calm(page)
    }
    const checkTheme=themeBase ? await switchPageTheme(page,themeBase,await measure(page,reading),live) : undefined
    // 仅实际要配对的画面需要点击范围。恢复字号时的稳定性检查仍只测文字。
    const {m:base} = await measureAt(page,undefined,{reading,spacing:true}), basePointer = await pointerBlocks(page)
    measurements.set('normal',base)
    screenshots.set('normal', await page.screenshot({ animations: 'disabled' }))
    checkTheme?.(base)
    progress?.('正在检查原字号对比度')
    const watched=watchedColors(plan,{width,height,screen:c.screen ?? 1,dark:c.colorScheme==='dark'})
    contrast=await readingContrast(page, base, watched, stamp || watched.length ? c.id : undefined)
    for (const mode of readingModes) {
      if (stopped?.()) throw new Error('已停止')
      progress?.(mode === 'large' ? '正在检查大字' : '正在检查文字间距')
      const reset = await adjustText(page, mode)
      try {
        if (live) await calm(page)
        const { m: next } = await measureAt(page, base, { reading, spacing:true })
        const blocked = pointerFindings(await pointerBlocks(page),basePointer)
        const targets=preview?[]:readingTargetFindings(base,next)
        tests.push({ mode, findings: [...readingFindings(base, next, mode), ...condense([...blocked,...targets])] })
        measurements.set(mode,next)
        screenshots.set(mode, await page.screenshot({ animations: 'disabled' }))
        checkTheme?.(next)
      } finally {
        await reset.evaluate(restore => restore())
        await reset.dispose()
      }
      if (live) await calm(page)
      await scrollPage(page, base.top)
      if (check(base, await measure(page, reading), STILL).length) throw new Error('恢复字号后页面已变化，无法可靠比较，请等页面稳定后重试')
    }
  } finally { await page.context().close() }
  const report: ReadingReport = { width, height, screen: c.screen ?? 1, dark: c.colorScheme === 'dark', checkedAt: Date.now(), tests, contrast }
  return {report,screenshots,measurements}
}

async function captureReading(c: Case, dir: string, progress: ((s: string) => void) | undefined,
  {html,run,plan,supplement}:{html?:string;run?:Run;plan?:Recheck;supplement?:boolean}): Promise<ReadingReport> {
  const {report,screenshots}=await withCaseBrowser(c, b=>sampleReading(b,c,{html,changes:run?.changes,progress,plan,stamp:!!run}))
  progress?.('正在保存阅读检查')
  report.imageHashes = Object.fromEntries([...screenshots].map(([mode, png]) => [mode, sha256(png)]))
  if (supplement && run) {
    const latest=loadReading(run.case,run.id), key=readingKey(report)
    if (!latest && readingFiles.some(file=>existsSync(storedPath(join(dir,file)))))
      throw new Error('已有阅读截图缺少检查记录，请先手动核对这一版')
    if ((latest && readingKey(latest)===key) || existsSync(storedPath(join(dir,'history',key))))
      throw new Error('已有这组阅读记录，请重新对照方案')
  }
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
  const whole = run.kind === 'design' || run.mode === 'html'
  const html = whole && run.status !== 'failed' ? readFileSync(storedPath(join(runDir(caseId, runId), 'candidate.html')), 'utf8') : undefined
  if (!html && !run.changes.length) throw new Error(`${runId} 没有可核对的整页方案或属性补丁`)
  return { run, c, html }
}

/** 先确定全部尺寸，网页端可在写任何截图前校验对应的文件路径。 */
export async function planFit(caseId: string, runId: string | undefined, sizes: Size[], breakpoints: boolean, colorScheme?: Case['colorScheme']) {
  if (!breakpoints) return { sizes, note: undefined }
  const { c, html, run } = fitSource(caseId, runId)
  return withCaseBrowser(c, async (b) => {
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
  supplement?: VariantGap
  legacyDesign?: () => string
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
export function fit(caseId: string, runId: string | undefined, sizes: Size[], colorScheme?: Case['colorScheme'], progress?: FitProgress, note?: string, legacyDesign?: () => string) {
  return runFit(caseId, sizes, {runId, colorScheme, progress, note, legacyDesign})
}

function watchedGaps(run:Run,m:Measurement) {
  if (!Array.isArray(run.gapWatch) || !run.gapWatch.length) return
  const watched=new Set(run.gapWatch),selected=new Set<string>()
  for (const node of m.nodes) if (node.gapFlow) {
    for (const axis of ['column-gap','row-gap']) {
      const key=gapKey(node.selector,axis)
      if (watched.has(sha256(key))) selected.add(key)
    }
  }
  return selected
}

// 同一容器在小屏上可能换轴。复查两轴的误触风险，裁切则只归到实际修正的方向。
function fitGapFindings(run:Run,m:Measurement) {
  const watched=watchedGaps(run,m)
  const rows=run.designAudit?.rows.filter(r=>r.gapAxis) ?? []
  const selected=new Set(watched)
  if (rows.length) {
    const containers=new Map(m.nodes.filter(n=>n.gapFlow).map(n=>[n.gapFlow!.path,n]))
    for (const row of rows) {
      const owner=containers.get(row.locations[0].path)
      if (!owner || watched && !['column-gap','row-gap'].some(axis=>watched.has(gapKey(owner.selector,axis)))) continue
      selected.add(gapKey(owner.selector,row.gapAxis!))
    }
  }
  return repairedGapFindings(m,selected,watched)
}

async function runFit(caseId: string, sizes: Size[], {runId, colorScheme, progress, note, baseline, legacyDesign, supplement}: FitOptions) {
  const { run, c: c0, html } = fitSource(caseId, runId)
  const spec = designForFit(c0,run,legacyDesign)
  const spacing=!!spec || !!run?.gapWatch?.length
  const root = fitDir(caseId, runId), scan = storedPath(join(root, 'scan.json'))
  const manifest = !run && storedPath(join(root, 'batch.json'))
  const scheme = colorScheme ?? c0.colorScheme
  const targets = sizes.map(s => {
    checkSize(s, c0.viewport.scale)
    const size = `${s.width}x${s.height}${scheme === 'dark' ? '-dark' : ''}`, dir = join(root, size)
    for (const file of ['before.png', 'after.png', 'result.json']) storedPath(join(dir, file))
    return { size, dir, target: { ...c0, viewport: { ...s, scale: c0.viewport.scale }, colorScheme: scheme } }
  })
  const results: SizeShot[] = await withCaseBrowser(c0, (b) => batches(targets, async ({ size, dir, target }) => {
    const c = supplement ? {...target,screen:supplement.screen} : run ? await follow(b, target, run) : target
    if (html && run?.kind === 'design') {
      const next = await renderDesign(b, c, html, false, spacing)
      const findings=[...next.findings,...condense(fitGapFindings(run,next.m))]
      return { size, screen: c.screen, findings, dir, after: next.png, designAudit: fitAudit(run,spec,next.m) }
    }
    try {
      const compare = html ? 'rewrite' : undefined
      const base = await renderBase(b, c, { controls: !run, compare })
      if (!run) return { size, screen: c.screen, controls: base.controls, imageNames:base.imageNames, ...originalFindings(base), dir, after: base.png }
      if (supplement) {
        const file=storedPath(join(fitDir(caseId,supplement.source),size,'before.png'))
        if (!existsSync(file) || !readFileSync(file).equals(base.png))
          throw new Error('这一尺寸的原页面与另一版出稿时不同，请重新检查两版')
      }
      const next = await render(b, c, html ? { html, audit: true, spacing, compare } : { changes: run.changes, audit: true, spacing, ref: base })
      const checks = html
        ? rewriteFindings(c,base,next,findDirection(c,run.direction!).properties.concat(run.designRepair?.properties ?? []))
        : verify(c,base,next)
      const { dead } = splitEffective(next.m, run.changes,{dark:next.dark})
      checks.push(...fitGapFindings(run,next.m))
      // 原页面在这个尺寸下就已经不正常，改动合不合格都说明不了什么。
      const wide = misfit(base.m) ? [{ rule: 'too-wide', level: 'warn' as const, message: `原页面在这个尺寸下就不是完整布局，核对结论不可靠。${c.source.kind === 'html' ? '快照和导入的页面不会重新运行脚本，由脚本决定的布局不会跟着变；请按这个尺寸另建案例' : '请先看 before.png'}` }] : []
      const findings = condense([...wide, ...checks, ...(dead.length ? [{ rule: 'patch-ineffective', level: 'warn' as const, message: `${dead.length} 条改动在这个尺寸下没有生效或元素不存在` }] : [])])
      return { size, screen: c.screen, findings, dir, before: base.png, after: next.png, designAudit: fitAudit(run,spec,next.m), positions: html ? undefined : changeBoxes(run, base.m, next.m) }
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
  if (supplement) {
    if (!results[0]?.after) throw new Error('页面不稳定，未能补查这一尺寸')
    const dir=storedPath(results[0].dir)
    if (existsSync(dir)) throw new Error('此尺寸已有文件，请重新检查这一版')
    // 截图和记录一起就绪后才发布，写入失败时下次仍可补查。
    mkdirSync(root,{recursive:true})
    const tmp=mkdtempSync(join(root,'.saving-'))
    try {
      const [item]=saveFitResults([{...results[0],dir:tmp}],checkedAt)
      renameSync(tmp,dir)
      return [{...item,dir}]
    } finally {rmSync(tmp,{recursive:true,force:true})}
  }
  const saved = saveFitResults(results, checkedAt)
  if (manifest && saved.length) writeJson(manifest, { checkedAt, sizes:saved.map(row => row.size) })
  if (note) writeJson(scan, note)
  else rmSync(scan, { force: true })
  return saved
}

type SizeShot = Pick<FitRecord, 'designAudit'|'findings'|'positions'|'settings'|'issues'|'delta'|'controls'|'imageNames'> & {
  size: string; screen?: number; dir: string; before?: Buffer; after?: Buffer
}
function saveFitResults(results: SizeShot[], checkedAt = Date.now()) {
  return results.map(({ size, screen, findings, dir, before, after, designAudit, positions, issues, settings, delta, controls, imageNames }) => {
    mkdirSync(dir, { recursive: true })
    for (const [file, png] of [['before.png',before],['after.png',after]] as const) {
      if (png) writeFileSync(join(dir, file), png)
      else rmSync(join(dir, file), { force: true })
    }
    writeJson(join(dir, 'result.json'), { findings, screen: screen ?? 1, checkedAt, shot: Boolean(after), designAudit, positions, issues, settings, delta, controls, imageNames } satisfies FitRecord)
    return { size, screen:screen ?? 1, findings, dir, delta, designAudit }
  })
}

/** 逐组补齐两版之间的缺项。每组单独保存，停止或重试不改已完成的组。 */
export async function fillVariantChecks(caseId:string, gaps:VariantGap[], progress:(label:string)=>void,
  project?:{design:()=>string; checkedSize:(key:string)=>Size|undefined}) {
  const c=loadCase(caseId)
  const first=loadRun(caseId,gaps[0].run)
  if (first.kind!=='design') {
    progress('正在核对出稿时的原页面')
    const base=await withCaseBrowser(c, b=>renderBase(b,{...c,screen:first.screen ?? c.screen}))
    if (sha256(base.png)!==first.baselineSha) throw new Error('原页面与出稿时不同，未补查，请按最新页面重新出稿')
  }
  for (const [i,job] of gaps.entries()) {
    const step=()=>progress('正在补齐检查 '+(i+1)+'/'+gaps.length+' · '+job.label)
    step()
    const {width,height,dark,screen}=job
    const run=loadRun(caseId,job.run)
    if (run.case!==caseId || run.id!==job.run || run.status==='failed' || run.replaced) throw new Error('方案已变更，请重新对照')
    if (job.kind==='reading') {
      storedPath(join(runDir(caseId,run.id),'candidate.html'))
      await reading(caseId,run.id,{size:{width,height},screen,dark,progress:step,supplement:true})
    } else {
      const key=width+'x'+height+(dark?'-dark':'')
      if (project && (!project.checkedSize(key) || run.fit?.some(s=>s.size===key))) throw new Error('检查尺寸已变更，请重新对照')
      const [item]=await runFit(caseId,[{width,height}],{runId:run.id,colorScheme:dark?'dark':'light',
        progress:step,supplement:job,legacyDesign:project?.design})
      if (project) {
        const {size,findings,designAudit}=item
        run.fit=[...run.fit ?? [],{size,findings,designAudit,shot:true,...(screen>1?{screen}:{})}]
        saveRun(run)
      }
    }
  }
}

/** 找出在任一尺寸下越界的改动并撤掉，存成新版本；原运行不变。 */
export async function fitFix(caseId: string, runId: string, sizes: { width: number; height: number }[], colorScheme?: Case['colorScheme'], legacyDesign?: () => string): Promise<Run> {
  const from = loadRun(caseId, runId), c0 = loadCase(caseId)
  const spec = designForFit(c0,from,legacyDesign)
  if (!from.changes.length) throw new Error(`${runId} 没有可撤回的属性补丁，请去掉 --fix`)
  for (const size of sizes) checkSize(size, c0.viewport.scale)
  const run = newRun(caseId, 'merge')
  run.changes = from.changes
  run.parent = runId
  return stably(c0, run, async (b) => {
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
        designAudit: after && spec ? auditDesign(spec,after.m) : undefined,
        positions: before && after ? changeBoxes(run, before.m, after.m) : undefined })
    }
    all.forEach((c, i) => {
      if (usable[i]) return
      const f: Finding = { rule: 'too-wide', level: 'warn', message: `${name(c)}：原页面在这个尺寸下就不是完整布局，没有核对` }
      notes.push(f)
      keep(c, [f])
    })
    all = all.filter((_, i) => usable[i]); bases = bases.filter((_, i) => usable[i])
    const shoot = (i: number) => render(b, all[i]!, { changes: run.changes, audit: true, spacing:!!spec, ref: bases[i]! })
    for (let i = 0; i < all.length; i++) {
      if (!verify(all[i]!, bases[i]!, await shoot(i)).some(trimmable)) continue
      notes.push(...(await trim(b, all[i]!, bases[i]!, run, new Set())).map((f) => ({ ...f, message: `${name(all[i]!)}：${f.message}` })))
    }
    // 撤回可能影响先前的尺寸，最后全部重新核对。
    let last = await batches(all, (_, i) => shoot(i))
    const removed = await pruneChecked(b,all[0]!,bases[0]!,run,last[0]!)
    // 主尺寸未生效的选择器有可能只在窄屏生效，截图要和最终保留的改动一致。
    if (removed.length) {
      last = await batches(all, (_, i) => shoot(i))
      await confirmThemeChanges(b,all[0]!,bases[0]!,last[0]!,run.changes)
    }
    for (let i = 1; i < all.length; i++) {
      const c = all[i]!, findings = condense(verify(c, bases[i]!, last[i]!))
      keep(c, findings, bases[i]!, last[i]!)
      notes.push(...findings.filter(f => f.level === 'fail' || f.rule.startsWith('axe-')).map(f => ({ rule: f.rule, level: f.level, message: `${name(c)}：${findingText(f)}` })))
    }
    // 通过修正稿后，源码核对仍需覆盖发现问题的尺寸。使用这次修正后的截图和结论。
    saveFitResults(shots)
    run.fit = shots.map(({ size, screen, findings, after, designAudit }) => ({ size, ...(screen && screen>1 ? {screen}:{}), findings, designAudit, shot: Boolean(after) }))
    run.baselineSha = sha256(bases[0]!.png)
    finish(run, bases[0]!, last[0]!, [...notes, ...removed, ...verify(all[0]!, bases[0]!, last[0]!)],spec)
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
  return withCaseBrowser(c, async (b) => {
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
  return withCaseBrowser(c, async (b) => {
    try {
      const html = parseHtml(res.text), next = await renderDesign(b, c, html, true, !!spec)
      writeFileSync(join(runDir(caseId, run.id), 'candidate.html'), html)
      writeFileSync(join(runDir(caseId, run.id), 'after.png'), next.png)
      run.blockedRequests = next.blocked
      if (spec) recordDesign(run,spec,next.m)
      run.findings = [...next.findings,...condense(fitGapFindings(run,next.m))]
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
