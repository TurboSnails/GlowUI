import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { extname, join } from 'node:path'
import { createRequire } from 'node:module'
import type { Browser, Page } from 'playwright-core'
import pixelmatch from 'pixelmatch'
import { PNG } from 'pngjs'
import { runAgent, type AgentId } from './agents.ts'
import { openStatic, openUrl, withBrowser } from './browser.ts'
import { check, DEFAULT_CHECK, ineffective, unexplained, type Finding } from './check.ts'
import { designPrompt, parseHtml, rebuildPrompt, tunePrompt, type Mode } from './generate.ts'
import { viaOpenUI } from './openui.ts'
import { measure, type Measurement } from './measure.ts'
import { DIRECTIONS, mergeChanges, parseChanges, resolveChanges, toCss, type Direction, type ResolvedChange } from './patch.ts'
import { baselineHtml, caseDir, loadCase, loadRun, newRun, runDir, saveExchange, saveRun, sha256, type Case, type Run } from './store.ts'

const BIN: Record<AgentId, string> = { claude: 'claude', codex: 'codex', cursor: 'cursor-agent' }
export function agentVersion(a: AgentId): string {
  try { return execFileSync(BIN[a], ['--version'], { encoding: 'utf8', timeout: 20_000 }).trim().split('\n')[0]! } catch { return '未安装' }
}

type Shot = { m: Measurement; png: Buffer; blocked: string[]; lockedSelectors: string[]; audit: AuditItem[] }

export type AuditItem = { id: string; help: string; count: number }
const AXE = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8')
async function axe(page: Page): Promise<AuditItem[]> {
  await page.evaluate(AXE)
  return page.evaluate(async () => (await (globalThis as any).axe.run(document, { resultTypes: ['violations'], runOnly: ['wcag2a', 'wcag2aa', 'wcag22aa'] })).violations
    .map((v: any) => ({ id: v.id, help: v.help, count: v.nodes.length })))
}

/** 渲染基线，或基线 + CSS 补丁，或一份完整的候选 HTML。 */
async function render(b: Browser, c: Case, o: { css?: string; html?: string; locked?: string[]; audit?: boolean } = {}): Promise<Shot> {
  const { scale, ...size } = c.viewport
  const { page, blocked } = c.source.kind === 'url' && !o.html
    ? { page: await openUrl(b, c.source.url, size, scale, c.source.waitFor), blocked: [] }
    : await openStatic(b, o.html ?? baselineHtml(c), size, scale, caseDir(c.id))
  if (o.css) await page.addStyleTag({ content: o.css })
  const m = await measure(page)
  const audit = o.audit ? await axe(page) : []
  const lockedSelectors = o.locked?.length ? await page.evaluate(({ list, nodes }) => {
    const roots = list.flatMap((s) => [...document.querySelectorAll(s)])
    return nodes.filter((s) => { const el = document.querySelector(s); return el && roots.some((r) => r.contains(el)) })
  }, { list: o.locked, nodes: m.nodes.map((n) => n.selector) }) : []
  const png = await page.screenshot({ animations: 'disabled' })
  await page.context().close()
  return { m, png, blocked, lockedSelectors, audit }
}

export function diffPng(a: Buffer, b: Buffer): { png: Buffer; ratio: number; identical: boolean } | null {
  const x = PNG.sync.read(a), y = PNG.sync.read(b)
  if (x.width !== y.width || x.height !== y.height) return null
  const out = new PNG({ width: x.width, height: x.height })
  const n = pixelmatch(x.data, y.data, out.data, x.width, x.height, { threshold: 0.02, alpha: 0.25 })
  return { png: PNG.sync.write(out), ratio: n / (x.width * x.height), identical: x.data.equals(y.data) }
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
  const d = diffPng(base.png, next.png)
  if (d) writeFileSync(join(dir, 'diff.png'), d.png)
  if (d && run.kind !== 'rebuild') findings.push(...unexplained(base.m, next.m, d.ratio))
  run.blockedRequests = next.blocked
  run.findings = findings
  if (next.blocked.length > base.blocked.length) run.findings.push({ rule: 'external-request', level: 'fail', message: `候选请求了外部资源：${next.blocked.slice(0, 3).join('、')}` })
  for (const a of next.audit) {
    const before = base.audit.find((x) => x.id === a.id)?.count ?? 0
    if (a.count > before) run.findings.push({ rule: `axe-${a.id}`, level: 'warn', message: `无障碍问题增加 ${before} → ${a.count}：${a.help}` })
  }
  if (d?.identical) run.findings.push({ rule: 'no-change', level: 'fail', message: '候选与原版像素完全相同' })
  run.status = run.findings.some((f) => f.level === 'fail') ? 'rejected' : 'candidate'
  return run
}

/** 运行中的页面可能自己在变。基线两次测量不一致时，后续差异无法归因给补丁。 */
async function drift(b: Browser, c: Case, base: Shot): Promise<string | null> {
  if (c.source.kind !== 'url') return null
  const again = await render(b, c), f = check(base.m, again.m, { maxShift: 1, maxHeightChange: 1 })
  return f.length ? `未打补丁时页面两次渲染就不一致：${f[0]!.message}。请固定数据或状态，或改用静态基线` : null
}

const failed = (run: Run, kind: string, message: string) => { run.status = 'failed'; run.error = { kind, message }; saveRun(run); return run }

async function ask(run: Run, agent: AgentId, req: { system: string; prompt: string }, o: { image?: string; model?: string; timeoutMs?: number }) {
  const res = await runAgent({ agent, ...req, ...o })
  run.agent = { id: agent, version: agentVersion(agent), model: res.model, usage: res.usage, durationMs: res.durationMs, exitCode: res.exitCode }
  saveExchange(run, req, res)
  return res
}

export type TuneOptions = { direction: string; agent: AgentId; mode?: Mode; model?: string; notes?: string; parent?: string; scope?: string; timeoutMs?: number; via?: 'direct' | 'openui'; pairId?: string }

export async function tune(caseId: string, o: TuneOptions): Promise<Run> {
  const c = loadCase(caseId), direction = findDirection(c, o.direction), mode = o.mode ?? 'patch'
  if (mode === 'html' && (c.source.kind === 'url' || o.parent || o.scope)) throw new Error('整页模式只支持静态基线的首次生成；URL、局部迭代请用 patch')
  const via = o.via ?? 'direct'
  if (via === 'openui' && mode !== 'html') throw new Error('OpenUI 路径只输出整页 HTML，请加 --mode html')
  const parent = o.parent ? loadRun(caseId, o.parent) : null
  if (parent && !parent.changes.length) throw new Error('父版本没有属性补丁，不能在它上面迭代')
  const run = newRun(caseId, 'tune')
  Object.assign(run, { direction: direction.id, mode, notes: o.notes, scope: o.scope, parent: o.parent, generator: via, pairId: o.pairId })
  return withBrowser(async (b) => {
    const base = await render(b, c, { locked: c.locked, audit: true })
    const unstable = await drift(b, c, base)
    if (unstable) return failed(run, 'unstable_page', unstable)
    const from = parent ? await render(b, c, { css: toCss(parent.changes), locked: c.locked }) : base
    run.baselineSha = sha256(base.png)
    const image = join(runDir(caseId, run.id), 'input.png')
    writeFileSync(image, from.png)
    let scoped: Set<string> | null = null
    if (o.scope) {
      const r = await render(b, c, { locked: [o.scope] })
      scoped = new Set(r.lockedSelectors)
      if (!scoped.size) return failed(run, 'bad_scope', `范围选择器没有命中元素：${o.scope}`)
    }
    const lockedSet = new Set(from.lockedSelectors)
    const locked = (s: string) => lockedSet.has(s) || (scoped !== null && !scoped.has(s))
    const req = tunePrompt({ mode, measurement: from.m, direction, locked, notes: o.notes, ...(mode === 'html' ? { html: baselineHtml(c) } : {}) })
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
        finish(run, base, next, check(base.m, next.m, { ...DEFAULT_CHECK, ...c.check }))
      } else {
        const { accepted, rejected } = resolveChanges(from.m, direction, parseChanges(res.text), locked)
        run.rejectedChanges = rejected
        if (!accepted.length) return failed(run, 'no_valid_change', '模型没有给出可用的改动')
        run.changes = mergeChanges(parent?.changes ?? [], accepted)
        const next = await render(b, c, { css: toCss(run.changes), audit: true })
        const after = await drift(b, c, base)
        if (after) return failed(run, 'unstable_page', after)
        finish(run, base, next, [...ineffective(next.m, run.changes), ...check(base.m, next.m, { ...DEFAULT_CHECK, ...c.check })])
      }
    } catch (e) { return failed(run, 'parse_failed', (e as Error).message) }
    saveRun(run)
    return run
  })
}

/** 从多个候选里挑选改动合成新版本。不混入原候选的评分。 */
export async function merge(caseId: string, picks: { run: string; indexes?: number[] }[]): Promise<Run> {
  const c = loadCase(caseId)
  const groups: ResolvedChange[][] = picks.map((p) => {
    const { changes } = loadRun(caseId, p.run)
    if (!changes.length) throw new Error(`${p.run} 没有属性补丁，不能合并`)
    return p.indexes ? p.indexes.map((i) => { if (!changes[i]) throw new Error(`${p.run} 没有第 ${i} 条改动`); return changes[i]! }) : changes
  })
  const changes = mergeChanges(...groups)
  if (!changes.length) throw new Error('没有选中任何改动')
  const run = newRun(caseId, 'merge')
  run.changes = changes
  run.parent = picks.map((p) => p.run).join('+')
  return withBrowser(async (b) => {
    const base = await render(b, c, { audit: true }), unstable = await drift(b, c, base)
    if (unstable) return failed(run, 'unstable_page', unstable)
    const next = await render(b, c, { css: toCss(changes), audit: true }), after = await drift(b, c, base)
    if (after) return failed(run, 'unstable_page', after)
    run.baselineSha = sha256(base.png)
    finish(run, base, next, [...ineffective(next.m, changes), ...check(base.m, next.m, { ...DEFAULT_CHECK, ...c.check })])
    saveRun(run)
    return run
  })
}

function structuralFindings(m: Measurement, blocked: string[]): Finding[] {
  const out: Finding[] = []
  if (!m.nodes.some((n) => n.text)) out.push({ rule: 'empty', level: 'fail', message: '页面没有可见文字' })
  if (m.scrollWidth > m.width) out.push({ rule: 'overflow-x', level: 'fail', message: `横向溢出：${m.scrollWidth}px` })
  if (blocked.length) out.push({ rule: 'external-request', level: 'fail', message: `请求了未提供的资源：${blocked.slice(0, 3).join('、')}` })
  for (const n of m.nodes) if (n.clipped > 1) out.push({ rule: 'text-clipped', level: 'warn', message: `文字被裁切：“${n.text}”` })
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
  const req = designPrompt({ size, brief: readFileSync(join(dir, src.path), 'utf8'), design: existsSync(designMd) ? readFileSync(designMd, 'utf8') : undefined, concept: o.concept, notes: o.notes, hasImage: Boolean(src.reference) })
  const res = await ask(run, o.agent, req, { ...(src.reference ? { image: join(dir, src.reference) } : {}), model: o.model, timeoutMs: o.timeoutMs })
  if (!res.ok) return failed(run, res.failure!, res.error!)
  return withBrowser(async (b) => {
    try {
      const html = parseHtml(res.text), next = await render(b, c, { html })
      writeFileSync(join(runDir(caseId, run.id), 'candidate.html'), html)
      writeFileSync(join(runDir(caseId, run.id), 'after.png'), next.png)
      run.blockedRequests = next.blocked
      run.findings = structuralFindings(next.m, next.blocked)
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
