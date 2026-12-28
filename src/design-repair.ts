import { auditDesign, type AuditTargets, type DesignAudit } from './design-audit.ts'
import { hex } from './designmd.ts'
import { onScreen } from './check.ts'
import type { Measurement, Node } from './measure.ts'
import { currentValue, DIRECTIONS, resolveChanges, type Change, type ResolvedChange } from './patch.ts'

export type DesignPick = { index: number; value: string }

// 外部只能选择已有行和目标值，不能提交选择器、样式名或新样式。
export function designPicks(report: DesignAudit | undefined, input: unknown): DesignPick[] {
  if (!report || !Array.isArray(input) || !input.length || input.length > 12) throw new Error('请勾选需要修正的偏差')
  const seen = new Set<number>()
  return input.map(item => {
    const index = item?.index, value = item?.value
    const row = Number.isSafeInteger(index) && report.rows[index]
    if (!row || row.status !== 'review' || seen.has(index)) throw new Error('请选择不同的待核对项')
    // 旧报告未保存选项。正式打补丁前还会按当前实测值核对完整的规则。
    if (typeof value !== 'string' || !(row.choices ?? row.expected.split('、')).includes(value)) throw new Error('请选择规范中列出的目标值')
    seen.add(index)
    return {index,value}
  })
}

export function designPatch(spec: string, m: Measurement, locked: string[], report: DesignAudit, picks: DesignPick[]) {
  const targets: AuditTargets = new Map()
  const measured = auditDesign(spec, m, targets)
  const byNode = new Map<Node, Change[]>()
  let count = 0
  for (const {index,value} of picks) {
    const old = report.rows[index]!
    const row = measured.rows.find(x => x.status === 'review' && x.label === old.label && x.actual === old.actual && x.expected === old.expected)
    if (!row || row.count !== old.count || JSON.stringify(row.locations) !== JSON.stringify(old.locations))
      throw new Error('偏差的位置或数量已变化，请重新出稿后再修正')
    if (!row.choices?.includes(value)) throw new Error('这项偏差不能直接修正，请选择可用的规范值')
    count += row.count
    for (const {node,properties} of targets.get(row)!) {
      if (!byNode.has(node)) byNode.set(node,[])
      for (const property of properties) byNode.get(node)!.push({ref:node.ref, property, value, reason:'按设计规范修正' + row.label})
    }
  }
  const protectedNodes = new Set(locked)
  const direction = DIRECTIONS.find(x => x.id === 'overall')!
  const changes: ResolvedChange[] = []
  for (const [node, requests] of byNode) {
    // 普通微调会把同类一起改，这里只允许命中的元素，保留其余角色和屏外的样式。
    const { accepted, rejected } = resolveChanges({...m,nodes:[node]}, direction, requests, s => protectedNodes.has(s))
    if (rejected.length) throw new Error('无法修正所选偏差，' + rejected[0]!.why)
    changes.push(...accepted)
  }
  if (!changes.length) throw new Error('没有找到能直接修正的偏差')
  return {changes, summary:{groups:picks.length,count,previous:report.review}}
}

export function verifyDesignPatch(m: Measurement, changes: ResolvedChange[]) {
  const nodes = new Map(m.nodes.map(n => [n.selector,n]))
  for (const change of changes) {
    const node = nodes.get(change.selectors[0]!)
    if (!node || !onScreen(m,node)) throw new Error('修正后目标移出当前屏，请减少选择后再试')
    const actual = currentValue(node.style,change.property)
    const applied = change.property.endsWith('color') ? hex(actual)?.toUpperCase() === change.value :
      !actual.includes(' ') && Math.abs(parseFloat(actual) - parseFloat(change.value)) < 0.02
    if (!applied) throw new Error('修正后未达到目标值，请检查页面样式或减少选择后再试')
  }
}
