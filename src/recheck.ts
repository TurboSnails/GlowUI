// 在同一方案的实际检查结果里选问题。浏览器只提交键，复现条件和元素位置从本地记录读取。
import type { Finding } from './check.ts'
import type { ReadingReport } from './reading.ts'
import { sha256, type Run } from './store.ts'

type Setting = Pick<ReadingReport, 'width' | 'height' | 'dark' | 'screen'>
type Target = { scope: string; label: string; rule: string; paths: string[]; amount?: string; neighbor?: string }
export type Recheck = { sizes: string[]; reading?: Setting; targets: Target[]; error?: string }

const rules: Record<string, string> = {
  'pointer-blocked': '点击被拦截', 'pointer-none': '控件未接收点击（pointer-events: none）', 'pointer-small-area': '可点击区域偏小', 'overflow-x': '横向溢出', 'text-clipped': '文字裁切', 'text-overlap': '文字重叠', 'text-missing': '文字消失',
  'text-wrap': '新增折行', 'lines-overlap': '行距过小', 'text-size': '文字放大不足', 'layout-shift': '元素位移过大',
  contrast: '对比度下降', 'contrast-lost': '对比度跌破阈值', 'axe-color-contrast': '文字对比度不足',
}
const sizeLabel = (size: string) => size.replace('x', '×').replace('-dark', ' 深色')
const different = (a: Setting, b: Setting) => a.width !== b.width || a.height !== b.height || a.dark !== b.dark || a.screen !== b.screen
function paths(f: Finding) {
  const list = f.locations?.map(l => l.path).filter(Boolean) ?? []
  if (f.rule === 'pointer-none' || f.rule === 'pointer-small-area') return list.slice(0,1)
  return f.rule === 'pointer-blocked' ? list : list.sort()
}
function conditions(run: Run, report?: ReadingReport) {
  const map = new Map<string, Finding[]>()
  for (const item of run.fit ?? []) {
    if (item.shot && !item.findings.some(f => ['too-wide','unstable_page'].includes(f.rule))) map.set(item.size, item.findings)
  }
  for (const test of report?.tests ?? []) if (!test.findings.some(f => f.rule === 'no-text')) map.set(test.mode, test.findings)
  return map
}

export function revisionChoices(run: Run, report?: ReadingReport) {
  const items = new Map<string, Target & { message: string; level: Finding['level'] }>()
  for (const [scope, findings] of conditions(run, report)) {
    const label = report && ['large', 'spacing'].includes(scope)
      ? `${report.width}×${report.height}${report.dark ? ' 深色' : ''}${report.screen > 1 ? ' 第 ' + report.screen + ' 屏' : ''} · ${scope === 'large' ? '字号 200%' : '加大间距'}`
      : sizeLabel(scope)
    for (const f of findings) {
      if (!Object.hasOwn(rules, f.rule)) continue
      const amount = f.hitArea ? `控件 ${f.hitArea.target.width}×${f.hitArea.target.height}，命中区域约 ${f.hitArea.hit.width}×${f.hitArea.hit.height}`
        : f.rule === 'overflow-x' ? f.message.match(/^横向溢出 (\d+(?:\.\d+)?px)/)?.[1]
        : f.rule === 'text-clipped' ? f.message.match(/裁切 (\d+(?:\.\d+)?px)(?:：|$)/)?.[1] : undefined
      const item = { scope, label, rule: f.rule, paths: paths(f), amount, level: f.level, message: f.message }
      items.set(sha256(JSON.stringify([run.id, item])), item)
    }
  }
  return items
}

export function recheckPlan(run: Run, report: ReadingReport | undefined, keys: unknown): Recheck {
  if (!Array.isArray(keys) || keys.length > 12 || new Set(keys).size !== keys.length) throw new Error('一次最多选择 12 个不同的检查问题')
  const choices = revisionChoices(run, report)
  const checked = conditions(run, report)
  const targets = keys.map(key => {
    const item = choices.get(key)
    if (!item) throw new Error('检查结果已变化，请重新选择问题')
    const { message, level, ...target } = item
    // 只有相邻一像素、同高同配色且实测可靠的宽度才能作为对照。
    const size = target.scope.match(/^(\d+)(x\d+(?:-dark)?)$/)
    const neighbor = size && [1, -1].map(delta => (+size[1] + delta) + size[2]).find(key => {
      const other = checked.get(key)
      return other && !other.some(f => f.rule === target.rule || f.rule === 'patch-ineffective' || f.level === 'fail')
    })
    return neighbor ? { ...target, neighbor } : target
  })
  const sizes = run.fit?.map(s => s.size) ?? []
  const reading = report && { width: report.width, height: report.height, screen: report.screen, dark: report.dark }
  return { sizes, reading, targets }
}

// 附上宽度、设置和位置。模型收到的是主画面中能对应上的元素编号，不把网页原文转成修改指令。
export function revisionNotes(plan: Recheck) {
  if (!plan.targets.length) return ''
  const lines = plan.targets.map(t => {
    const refs = t.paths.slice(0, 3).map((p,i) => {
      if (!/^[a-z0-9 #>:_()-]{1,300}$/i.test(p)) return ''
      const name = t.rule === 'pointer-blocked' ? (i ? '拦截元素' : '被挡控件') : ''
      return name + '⟦' + p + '⟧ '
    }).join('')
    const neighbor = t.neighbor ? '。相邻的 ' + sizeLabel(t.neighbor) + ' 未检出同类问题，修改后也要保留该尺寸的布局' : ''
    return '- ' + t.label + '，' + refs + rules[t.rule] + (t.amount ? ' ' + t.amount : '') + neighbor
  })
  return ['请优先处理这些实测问题，保持其他尺寸和原字号下的可读性。位置是排查线索，请核实原因。', ...lines,
    '只改允许的样式，不隐藏内容、不缩小到难以阅读、不禁用文字放大。无法解决的写入 unmet。'].join('\n')
}

/** 比较同一个条件下的同类提示。新结果缺失、尺寸不同或元素可能未命中时，不声称问题消失。 */
export function recheckResult(run: Run, report?: ReadingReport) {
  const plan = run.recheck
  if (!plan) return
  const checks = conditions(run, report)
  if (plan.reading && (!report || different(plan.reading, report))) {
    checks.delete('large')
    checks.delete('spacing')
  }
  const requested = [...plan.sizes, ...(plan.reading ? ['large', 'spacing'] : [])]
  const covered = requested.filter(key => checks.has(key)).length
  const flagged = requested.filter(key => checks.get(key)?.length).length
  const results = plan.targets.map(target => {
    const findings = checks.get(target.scope)
    const similar = findings?.filter(f => f.rule === target.rule)
    const same = similar?.some(f => target.paths.length && JSON.stringify(paths(f)) === JSON.stringify(target.paths))
    const status = plan.error ? '复查未完成' : !findings ? '无法判断' : same ? '原位置仍有提示' : similar?.length ? '同类提示仍在'
      : findings.some(f => f.rule === 'patch-ineffective') ? '部分改动未生效' : '本次未检出'
    return { label: target.label, issue: rules[target.rule] + (target.amount ? ' ' + target.amount : ''), status }
  })
  return { total: requested.length, covered, flagged, results, error: plan.error }
}
