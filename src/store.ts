// 案例与运行记录都是普通文件夹。案例是输入，runs/ 是证据，互不覆盖。
import { createHash, randomBytes } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'
import type { DesignAudit } from './design-audit.ts'
import type { GapProof } from './target-spacing.ts'
import type { AgentId, AgentResult } from './agents.ts'
import type { Recheck } from './recheck.ts'
import type { ChangePosition } from './positions.ts'
import type { Finding } from './check.ts'
import type { ImageName } from './image-names.ts'
import type { Control } from './controls.ts'
import type { FitComparison, Issue } from './fit-comparison.ts'
import type { Mode } from './generate.ts'
import type { Direction, ResolvedChange } from './patch.ts'

export type Source =
  | { kind: 'html'; path: string }
  | { kind: 'url'; url: string; waitFor?: string; /** 登录状态文件，只在本机。 */ login?: string }
  | { kind: 'image'; path: string; origin: 'device' | 'reconstructed' | 'fixture'; regions?: { id: string; x: number; y: number; w: number; h: number }[] }
  | { kind: 'brief'; path: string; reference?: string }

export type Case = {
  id: string
  title: string
  source: Source
  viewport: { width: number; height: number; scale: number }
  /** 命中的元素及其后代不可修改。 */
  locked: string[]
  /** 微调第几屏，默认第 1 屏。 */
  screen?: number
  /** 渲染前隐藏的元素，用于弹窗、Cookie 提示。 */
  hide?: string[]
  /** 目标平台，只影响导出清单里的单位提示。 */
  platform: 'web' | 'android' | 'ios'
  /** 按深色模式渲染，默认浅色。 */
  colorScheme?: 'light' | 'dark'
  /** 新需求用 CPU 光栅化。缺省时沿用出稿时的 Chrome 默认设置。 */
  raster?: 'cpu'
  directions?: Direction[]
  check?: { maxShift?: number; maxHeightChange?: number }
}

export type RunKind = 'tune' | 'design' | 'rebuild' | 'merge'
export type ThemeRecord = {
  mode:'page'|'system'; dark:boolean; indexes:number[]
  before:string; after:string; positions:string
  /** 出稿后可能重新设置案例。旧稿未记录时沿用案例配置。 */
  capture?: {width:number;height:number;screen:number;systemDark:boolean}
}
export type Run = {
  id: string; case: string; kind: RunKind; createdAt: string
  status: 'candidate' | 'rejected' | 'failed'
  error?: { kind: string; message: string }
  direction?: string; mode?: Mode; notes?: string; scope?: string; parent?: string
  /** 这版项目设计稿的思路，供看稿时对照。 */
  concept?: string
  /** 用户已确认用实测通过的规范色替换来源中两条冲突的文字色。 */
  combinationInk?: boolean
  /** 项目页明确勾选的来源。被剔除的无效改动另记在 rejectedChanges。 */
  combination?: { run: string; indexes: number[] }[]
  /** 整页模式下的生成路径；同一 pairId 的两次运行输入一致，可直接对比。 */
  generator?: 'direct' | 'openui'; pairId?: string
  agent?: { id: AgentId; version: string; model: string | null; usage: unknown; durationMs: number; exitCode: number | null }
  /** 保存出稿时的核对结果，后续修改规范不能改变历史结论。 */
  designAudit?: DesignAudit
  designRepair?: { groups: number; count: number; previous: number; properties?: string[]; gapProof?:GapProof }
  /** 本次修正的排列容器与轴的摘要。换尺寸复查时只比对，不保存或执行额外的选择器。 */
  gapWatch?: string[]
  /** 发送的设计规范摘要。null 表示未附规范，旧记录没有这个字段。 */
  designSha?: string | null
  baselineSha?: string
  /** 微调的是第几屏；没有就是第 1 屏。 */
  screen?: number
  /** 模型看过实际画面后又补改了一次，两版里没用上的那一版，不展示。 */
  replaced?: boolean
  findings: Finding[]
  /** 主画面颜色未变时，保存实测发生改变的另一主题与对应改动序号。 */
  themeProof?: ThemeRecord[]
  /** 本次运行的全部生效改动（含父版本）。 */
  changes: ResolvedChange[]
  rejectedChanges?: { ref: string; property: string; value: string; why: string }[]
  blockedRequests?: string[]
  recheck?: Recheck
  fitNote?: string
  fit?: ({ size: string; screen?: number } & Pick<FitRecord, 'findings'|'shot'|'designAudit'>)[]
}

export const ROOT = resolve(process.env.GLOWUI_HOME ?? process.cwd())
export const storedPath = (path: string) => {
  if (!path || path.includes('\0') || resolve(path) !== path || !path.startsWith(ROOT + sep)) throw new Error('文件位置不正确，请重新选择')
  for (let p = path; p !== ROOT; p = resolve(p, '..')) {
    const stat = lstatSync(p, { throwIfNoEntry: false })
    if (stat?.isSymbolicLink()) throw new Error('文件夹或文件指向了别处，请检查记录')
  }
  return path
}

export type FitRecord = {
  designAudit?: DesignAudit
  findings: Finding[]; screen: number; checkedAt: number; shot: boolean; positions?: ChangePosition[][]
  issues?: Issue[]; controls?: Control[]; imageNames?:ImageName[]; settings?: string; delta?: FitComparison
}
/** 早期单页工具只保存了问题列表。 */
export function savedFit(dir: string, data: <T>(path: string) => T | undefined) {
  const result = data<FitRecord>(join(dir, 'result.json'))
  if (result) return result
  const findings = data<Finding[]>(join(dir, 'lab.json'))
  return findings && { findings, screen: undefined, checkedAt: undefined, shot: !findings.some(f => f.rule === 'unstable_page') }
}

const ID = /^[a-z0-9][a-z0-9_-]{0,63}$/i
const safe = (id: string) => { if (!ID.test(id)) throw new Error(`编号只能用字母、数字、- 和 _：${id}`); return id }
const readJson = (p: string) => JSON.parse(readFileSync(p, 'utf8'))
export const writeJson = (p: string, v: unknown) => writeFileSync(p, JSON.stringify(v, null, 2) + '\n')
export const sha256 = (d: string | Buffer) => createHash('sha256').update(d).digest('hex')

export const caseDir = (id: string) => {
  const here = join(ROOT, 'cases', safe(id)), priv = join(ROOT, 'private', id)
  return !existsSync(here) && existsSync(priv) ? priv : here
}
export const runsDir = (id: string) => join(ROOT, 'runs', safe(id))
export const runDir = (caseId: string, runId: string) => join(runsDir(caseId), safe(runId))
/** 原网页的检查不创建方案，也不占用任何合法的运行编号。 */
export const fitDir = (id: string, run?: string) => run === undefined ? join(runsDir(id), '.fit') : join(runDir(id, run), 'fit')

export function loadCase(id: string): Case {
  const p = join(caseDir(id), 'case.json')
  if (!existsSync(p)) throw new Error(`找不到案例 ${id}（${p}）`)
  return { locked: [], platform: 'web', ...readJson(p) }
}
export const saveCase = (c: Case, dir = caseDir(c.id)) => { mkdirSync(dir, { recursive: true }); writeJson(join(dir, 'case.json'), c) }

/** 可编辑基线：html 案例用原文件，其余类型用被接受的 baseline.html。 */
export function baselineHtml(c: Case): string {
  const p = c.source.kind === 'html' ? c.source.path : 'baseline.html', full = join(caseDir(c.id), p)
  if (!existsSync(full)) throw new Error(c.source.kind === 'image' ? '还没有可编辑基线。先运行 rebuild，核对后用 accept 确认。' : c.source.kind === 'brief' ? '还没有基线。先运行 design，选中一版后用 accept 确认。' : `找不到 ${full}`)
  return readFileSync(full, 'utf8')
}

export function newRun(caseId: string, kind: RunKind): Run {
  const id = new Date().toISOString().slice(5, 19).replace(/[-:T]/g, '') + '-' + randomBytes(2).toString('hex')
  mkdirSync(runDir(caseId, id), { recursive: true })
  return { id, case: caseId, kind, createdAt: new Date().toISOString(), status: 'failed', findings: [], changes: [] }
}
export const saveRun = (r: Run) => writeJson(join(runDir(r.case, r.id), 'run.json'), r)
export function loadRun(caseId: string, runId: string): Run {
  const file = join(runDir(caseId, runId), 'run.json')
  if (!existsSync(file)) throw new Error(`找不到运行 ${runId}，用 glowui list ${caseId} 查看编号`)
  const r = readJson(file)
  // 0.1.0 的记录每条改动只有一个 selector。
  for (const c of r.changes) c.selectors ??= [c.selector]
  return r
}
export function listRuns(caseId: string): Run[] {
  if (!existsSync(runsDir(caseId))) return []
  return readdirSync(runsDir(caseId)).filter((d) => existsSync(join(runsDir(caseId), d, 'run.json'))).sort().map((d) => loadRun(caseId, d))
}

export function saveExchange(r: Run, req: { system: string; prompt: string }, res: AgentResult) {
  const dir = runDir(r.case, r.id)
  writeFileSync(join(dir, 'request.md'), `# system\n\n${req.system}\n\n# prompt\n\n${req.prompt}\n`)
  writeFileSync(join(dir, 'response.md'), res.text)
  // 原始事件流里的图片已在 case 中，去掉大段 base64；argv 只留参数，不重复提示词。
  writeFileSync(join(dir, 'raw.log'), [res.argv.map((a) => (a.length > 200 ? `<${a.length} 字符>` : a)).join(' '), res.stdout.replace(/[A-Za-z0-9+/=]{2000,}/g, '<base64>'), res.stderr].join('\n---\n'))
}
