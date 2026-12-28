// 浏览器只提交本页方案和改动序号。选择器、样式值和复查条件一律取自原记录。
import type { ReadingReport } from './reading.ts'
import { readingLabel, type Recheck } from './recheck.ts'
import { sha256, type Run } from './store.ts'

type Setting = NonNullable<Recheck['reading']>
type Entry = { run: string; index: number }
function signals(report: ReadingReport) {
  const found = (mode: 'large' | 'spacing') => {
    const test = report.tests.find(t => t.mode === mode)
    return !test || test.findings.some(f => f.rule === 'no-text') ? null : test.findings.length > 0
  }
  return {large:found('large'), spacing:found('spacing'), ...(report.contrast?.findings.length ? {contrast:true} : {})}
}

export function sourceKey(r: Run, report?: ReadingReport, history: ReadingReport[] = []) {
  const readings = report && [report, ...history].map(s => [readingLabel(s), s.checkedAt, signals(s)])
  return sha256(JSON.stringify([r.case, r.id, r.changes, r.baselineSha, r.fit?.map(f => f.size), readings]))
}

/** 旧窗口传 reading，新窗口传 readings。只接受这次实际选中来源的条件，不能由客户端拼出新尺寸。 */
export function selectedReadings(available: Map<string, Setting>, input: {reading?: unknown; readings?: unknown}) {
  const names = input.readings !== undefined ? input.readings : input.reading === undefined ? [] : [input.reading]
  if ((input.readings !== undefined && input.reading !== undefined) || !Array.isArray(names) ||
      names.length > available.size || (!names.length && available.size) || new Set(names).size !== names.length ||
      names.some(name => typeof name !== 'string' || !available.has(name))) {
    throw new Error('请从所选方案中勾选有效的阅读设置')
  }
  // 按原检查时间复查，确保最近的一组仍在新稿首位。
  const chosen = new Set(names)
  const settings = [...available].filter(([label]) => chosen.has(label)).map(([,s]) => s)
  const reading = settings.pop()
  return { reading, ...(settings.length ? {otherReadings:settings} : {}) }
}

export function combinationPlan(caseId: string, runs: Run[], input: unknown, read: (r: Run) => ReadingReport | undefined,
    history: (r: Run) => ReadingReport[] = () => []) {
  if (!Array.isArray(input) || !input.length || input.length > runs.length) throw new Error('请选择要保留的改动')
  const available = new Map(runs.filter(r => r.case === caseId && r.status === 'candidate' && !r.replaced).map(r => [r.id, r]))
  const sizes = new Set<string>(), bases = new Set<string>()
  const groups = new Map<string, { setting: Setting; checkedAt: number; sources: ({run:string} & ReturnType<typeof signals>)[] }>()
  const touched = new Map<string, Entry & { value: string }>()
  let conflict: { a: Entry; b: Entry } | undefined
  const picks = input.map(item => {
    const r = available.get(item?.run)
    if (!r) throw new Error('请选择本页不同的、通过检查的方案')
    available.delete(r.id)
    const report = read(r), older = report ? history(r) : []
    if (item.key !== sourceKey(r, report, older)) throw new Error('方案或检查记录已变化，请关闭后重新选择')
    const indexes: number[] = item.indexes
    if (!Array.isArray(indexes) || !indexes.length || indexes.length > r.changes.length ||
        indexes.some(i => !Number.isInteger(i) || !r.changes[i]) || new Set(indexes).size !== indexes.length)
      throw new Error('请选择清单中不同的改动')
    if (r.baselineSha) bases.add(r.baselineSha)
    for (const f of r.fit ?? []) sizes.add(f.size)
    for (const entry of report ? [report, ...older] : []) {
      const {width, height, dark, screen, checkedAt} = entry, label = readingLabel(entry)
      const group = groups.get(label) ?? {setting:{width,height,dark,screen}, checkedAt, sources:[]}
      group.checkedAt = Math.max(group.checkedAt, checkedAt)
      group.sources.push({run:r.id, ...signals(entry)})
      groups.set(label,group)
    }
    // 对每一行实际覆盖的元素核对。整体边框颜色也会改到单边。一次解决一对，避免枚举全部组合。
    const sorted = [...indexes].sort((a, b) => a - b)
    for (const index of sorted) {
      if (conflict) break
      const {property, value, selectors} = r.changes[index]!
      const properties = property === 'border-color' ? ['top','right','bottom','left'].map(edge => 'border-' + edge + '-color') : [property]
      for (const prop of properties) for (const selector of selectors) {
        const key = prop + ':' + selector, prior = touched.get(key)
        if (prior && prior.value !== value && !conflict) conflict = { a: {run: prior.run, index: prior.index}, b: {run:r.id, index} }
        touched.set(key, {run:r.id, index, value})
      }
    }
    return {run:r.id, indexes:sorted}
  })
  const ordered = [...groups].sort(([,a],[,b]) => a.checkedAt - b.checkedAt)
  const readings = new Map(ordered.map(([label,g]) => [label,g.setting]))
  const readingGroups = ordered.map(([label,g]) => ({label, sources:g.sources})).reverse()
  return { picks, readings, preview: { conflict, sizes:[...sizes], settings:[...readings.keys()], readingGroups, differentBases:bases.size > 1 } }
}
