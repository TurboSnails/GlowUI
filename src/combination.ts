// 浏览器只提交本页方案和改动序号。选择器、样式值和复查条件一律取自原记录。
import type { ReadingReport } from './reading.ts'
import type { Recheck } from './recheck.ts'
import { sha256, type Run } from './store.ts'

type Setting = NonNullable<Recheck['reading']>
type Entry = { run: string; index: number }
export function sourceKey(r: Run, report?: ReadingReport) {
  return sha256(JSON.stringify([r.case, r.id, r.changes, r.baselineSha, r.fit?.map(f => f.size), report?.checkedAt]))
}

export function combinationPlan(caseId: string, runs: Run[], input: unknown, read: (r: Run) => ReadingReport | undefined) {
  if (!Array.isArray(input) || !input.length || input.length > runs.length) throw new Error('请选择要保留的改动')
  const available = new Map(runs.filter(r => r.case === caseId && r.status === 'candidate' && !r.replaced).map(r => [r.id, r]))
  const sizes = new Set<string>(), readings = new Map<string, Setting>(), bases = new Set<string>()
  const touched = new Map<string, Entry & { value: string }>()
  let conflict: { a: Entry; b: Entry } | undefined
  const picks = input.map(item => {
    const r = available.get(item?.run)
    if (!r) throw new Error('请选择本页不同的、通过检查的方案')
    available.delete(r.id)
    const report = read(r)
    if (item.key !== sourceKey(r, report)) throw new Error('方案或检查记录已变化，请关闭后重新选择')
    const indexes: number[] = item.indexes
    if (!Array.isArray(indexes) || !indexes.length || indexes.length > r.changes.length ||
        indexes.some(i => !Number.isInteger(i) || !r.changes[i]) || new Set(indexes).size !== indexes.length)
      throw new Error('请选择清单中不同的改动')
    if (r.baselineSha) bases.add(r.baselineSha)
    for (const f of r.fit ?? []) sizes.add(f.size)
    if (report) {
      const {width, height, dark, screen} = report
      readings.set(width + '×' + height + (dark ? ' 深色' : ' 浅色') + (screen > 1 ? ' 第 ' + screen + ' 屏' : ''), {width, height, dark, screen})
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
  return { picks, readings, preview: { conflict, sizes:[...sizes], settings:[...readings.keys()], differentBases:bases.size > 1 } }
}
