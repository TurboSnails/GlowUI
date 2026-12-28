// 复查时只重放原页面最近一批的视口。结果按规则和结构路径核对，不保存 axe 的原始选择器。
import { ruleLabel } from './rule-label.ts'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import type { AuditItem } from './audit.ts'
import { condense, type Finding } from './check.ts'
import { imageNameFindings } from './image-names.ts'
import { controlChanges, controlFindings, controlGaps, missingControls, reliableControls, type ControlSample } from './controls.ts'
import { fitDir, storedPath, type FitRecord } from './store.ts'

export type Issue = { rule: string; paths: string[]; neighbor?: string }
type Group = { count: number; examples: Issue[] }
export type FitComparison = {
  checkedAt: number
  source?: string
  shot: boolean
  reason?: string
  controlsSkipped?: boolean
  overflow?: { from: number; to: number }
  added: Group
  kept: Group
  absent: Group
}

function issue(f: Finding): Issue {
  // 横向溢出的右缘元素只用于排查，发生变化时仍是同一处整页溢出。
  const paths = f.rule === 'overflow-x' ? [] : (f.locations ?? []).map(l => l.path).filter(Boolean)
  // 外层样式来源只是定位线索，移到控件自身时问题仍在。
  if (f.rule === 'pointer-none' || f.rule === 'pointer-small-area') paths.splice(1)
  else if (f.rule !== 'pointer-blocked') paths.sort()
  // 窄屏和宽屏可能分别使用了不同的 DOM 节点。缺口本身按较窄侧的结构路径比对。
  const neighbor = f.locations?.[0]?.neighbor
  return neighbor ? { rule:f.rule, paths, neighbor } : { rule:f.rule, paths }
}

export function issueIndex(findings: Finding[], audit: AuditItem[]): Issue[] {
  const items = findings.filter(f => !f.rule.startsWith('axe-')).map(issue)
  for (const entry of audit) for (const node of entry.nodes) {
    items.push({ rule: 'axe-' + entry.id, paths: node.location.path ? [node.location.path] : [] })
  }
  return items
}

// 旧记录中的截断示例不能当成完整清单。
function index(record: FitRecord) {
  if (record.issues) return record.issues
  const items: Issue[] = []
  for (const f of record.findings) {
    if (/同类问题共 \d+ 处/.test(f.message)) return
    if (f.rule.startsWith('axe-')) {
      if (Number.parseInt(f.message,10) !== f.locations?.length) return
      for (const l of f.locations) items.push({ rule:f.rule, paths:l.path ? [l.path] : [] })
    } else items.push(issue(f))
  }
  return items
}

const group = (): Group => ({ count:0, examples:[] })
function add(g: Group, item: Issue) {
  g.count++
  if (g.examples.length < 3) g.examples.push(item)
}
const overflow = (r: FitRecord) => {
  const f = r.findings.find(f => f.rule === 'overflow-x')
  return f ? Number(f.message.match(/横向溢出 ([\d.]+)px/)?.[1]) : 0
}

export function compareFit(before: FitRecord, after: FitRecord): FitComparison {
  const result: FitComparison = { checkedAt:before.checkedAt, shot:before.shot, added:group(), kept:group(), absent:group() }
  const skip = (reason: string) => ({ ...result, reason })
  if (!before.shot || !after.shot || [...before.findings, ...after.findings].some(f => ['unstable_page','too-wide','empty','login','external-request'].includes(f.rule))) {
    return skip('截图缺失、页面不稳定或内容可能不完整')
  }
  if (before.screen !== after.screen) return skip('两次检查的屏数不同')
  if (before.settings && after.settings && before.settings !== after.settings) return skip('截图倍率或隐藏元素设置不同')
  const old = index(before), now = index(after)
  if (!old || !now) return skip('旧检查只记录了部分示例')
  const counts = new Map<string, number>()
  const key = (x: Issue) => JSON.stringify([x.rule, x.paths])
  for (const item of old) counts.set(key(item), (counts.get(key(item)) ?? 0) + 1)
  for (const item of now) {
    const k = key(item), n = counts.get(k) ?? 0
    if (n) { add(result.kept, item); counts.set(k, n - 1) }
    else add(result.added, item)
  }
  for (const item of old) {
    const k = key(item), n = counts.get(k) ?? 0
    if (n) { add(result.absent, item); counts.set(k, n - 1) }
  }
  const from = overflow(before), to = overflow(after)
  if (Number.isFinite(from + to) && (from || to)) result.overflow = { from, to }
  return result
}

/** 切换处的缺口属于页面本身。只相对于上一版缺失的操作不进入下一次对照的问题清单。 */
export function reviewOriginal(rows:ControlSample[], current:FitRecord & {size:string}, before?:FitRecord) {
  const gaps = controlGaps(rows,current)
  const issues = current.issues?.concat(issueIndex(gaps.map(g=>g.finding),[]))
  const delta = before && compareFit(before,{...current,issues})
  const from = before && reliableControls(before), to = reliableControls(current)
  const comparable = delta && !delta.reason && from && to
  const changes = comparable ? controlChanges(from,to) : []
  // 已在新版定位的改名或角色变化不再报入口丢失，也不占用其他同名控件的匹配名额。
  const matched = new Set(changes.flatMap(c=>[c.from,c.to]))
  const lost = comparable ? missingControls(from.filter(c=>!matched.has(c)),to.filter(c=>!matched.has(c))) : []
  const {local,relative} = controlFindings(gaps,lost)
  // 错误提示或弹层引用失效已计入本页检查，不再追加同一条对照提示。
  relative.push(...changes.map(c=>c.finding).filter(f=>f.rule!=='control-error-broken' && f.rule!=='overlay-broken' && f.rule!=='overlay-unavailable'))
  if (comparable) relative.push(...imageNameFindings(before?.imageNames,current.imageNames))
  if (delta && !delta.reason) {
    if (!from || !to) delta.controlsSkipped = true
    for (const f of relative) add(delta.added,issue(f))
  }
  return {issues,delta,findings:current.findings.concat(condense([...local,...relative]))}
}

export function comparisonText(delta: FitComparison) {
  if (delta.reason) return '无法对照，' + delta.reason
  const amount = delta.overflow
  return `新增 ${delta.added.count} · 仍存在 ${delta.kept.count} · 本次未检出 ${delta.absent.count}` +
    (amount ? `　横向溢出 ${amount.from}px → ${amount.to}px` : '') + (delta.controlsSkipped ? '　未对照操作入口' : '')
}

export function comparisonExamples(delta: FitComparison) {
  if (delta.reason) return []
  return (['added','kept','absent'] as const).flatMap((k,i) => delta[k].examples.map(item =>
    ['新增','仍存在','本次未检出'][i] + ' · ' + ruleLabel(item.rule) +
    (item.neighbor ? '（' + parseInt(item.neighbor,10) + 'px 路径）' : '') +
    (item.paths.length ? '　' + item.paths.join('、') : '')))
}

export function lastBatch(id: string, expected?: number) {
  const dir = storedPath(fitDir(id))
  // 新记录按整批清单核对，不能因丢了一个目录就悄悄少查一个尺寸。旧记录按时间分组。
  const manifest = storedPath(join(dir, 'batch.json'))
  const batch: { sizes:string[]; checkedAt:number } | undefined = existsSync(manifest) ? JSON.parse(readFileSync(manifest,'utf8')) : undefined
  const sizes = batch?.sizes ?? (existsSync(dir) ? readdirSync(dir) : [])
  const entries = sizes.flatMap(size => {
    const match = size.match(/^([1-9]\d{0,3})x([1-9]\d{0,3})(-dark)?$/)
    if (!match) return []
    const file = storedPath(join(dir, size, 'result.json'))
    if (!existsSync(file)) return []
    const record: FitRecord = JSON.parse(readFileSync(file,'utf8'))
    if (!Number.isSafeInteger(record.checkedAt) || record.checkedAt <= 0) return []
    return [{size, width:+match[1]!, height:+match[2]!, dark:!!match[3], record}]
  })
  const latest = entries.reduce((at,x) => Math.max(at,x.record.checkedAt),0)
  if (batch && (entries.length !== sizes.length || new Set(sizes).size !== sizes.length || entries.some(x => x.record.checkedAt !== batch.checkedAt))) {
    throw new Error('上次的尺寸检查记录不完整，请重新检查原页面')
  }
  if (!latest) throw new Error('请先检查一次原页面尺寸')
  if (expected !== undefined && latest !== expected) throw new Error('对照记录已更新，请重新选择')
  const rows = entries.filter(x => x.record.checkedAt === latest).sort((a,b) => a.width-b.width || a.height-b.height)
  const dark = rows[0]!.dark
  if (rows.some(x => x.dark !== dark)) throw new Error('同一批检查包含不同配色，请重新检查原页面')
  return { latest, dark, rows }
}
