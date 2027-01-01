// 浏览器只提交本页方案和改动序号。选择器、样式值和复查条件一律取自原记录。
import { mergeChanges, RADIUS_PROPERTIES, radiusValues, type ResolvedChange } from './patch.ts'
import type { ReadingReport } from './reading.ts'
import { readingLabel, type Recheck } from './recheck.ts'
import { sha256, type Run } from './store.ts'

type Setting = NonNullable<Recheck['reading']>
type Entry<T=string> = { run: T; index: number }
type ThemeDifference = {reason:string; mode?:'light'|'dark'}
type Conflict<T> = {a:Entry<T>;b:Entry<T>} & Partial<ThemeDifference>

// value 只代表主画面。切换方式和两档值相同，即使两份原稿停在不同主题也能共用。
function themeDifference(a:ResolvedChange,b:ResolvedChange):ThemeDifference|undefined {
  const x=a.themes,y=b.themes
  if (!x || !y) return {reason:'一条使用单色，另一条按主题切换'}
  if (x.source!==y.source) return {reason:'主题切换方式不同'}
  if (x.light!==y.light && x.dark!==y.dark) return {reason:'浅色和深色的文字颜色都不同'}
  if (x.light!==y.light) return {reason:'浅色下的文字颜色不同',mode:'light'}
  if (x.dark!==y.dark) return {reason:'深色下的文字颜色不同',mode:'dark'}
}

// 逐个元素核对，整体边框颜色和圆角也会改到单边或单角。仅返回首对冲突的行号，不把选择器带到界面。
export function combinationConflict<T>(entries:(Entry<T> & {change:ResolvedChange})[],themesOnly=false):Conflict<T>|undefined {
  const touched=new Map<string,{entry:Entry<T>;change:ResolvedChange;value:string}>()
  for (const {run,index,change} of entries) {
    const {property,selectors}=change
    if (themesOnly && property!=='color') continue
    const properties=property==='border-color'?['top','right','bottom','left'].map(edge=>'border-'+edge+'-color'):
      property==='border-radius'?RADIUS_PROPERTIES:[property]
    const radii=property==='border-radius'?radiusValues(change.value):undefined
    const entry={run,index}
    for (const [i,prop] of properties.entries()) for (const selector of selectors) {
      const value=radii?.[i] ?? change.value
      const key=prop+':'+selector, prior=touched.get(key)
      if (prior) {
        if (change.themes || prior.change.themes) {
          const difference=themeDifference(prior.change,change)
          if (difference) return {a:prior.entry,b:entry,...difference}
        } else if (!themesOnly && prior.value!==value) return {a:prior.entry,b:entry}
      }
      touched.set(key,{entry,change,value})
    }
  }
}

function signals(report: ReadingReport) {
  const found = (mode: 'large' | 'spacing') => {
    const test = report.tests.find(t => t.mode === mode)
    return !test || test.findings.some(f => f.rule === 'no-text') ? null : test.findings.length > 0
  }
  return {large:found('large'), spacing:found('spacing'), ...(report.contrast?.findings.length ? {contrast:true} : {})}
}

export function sourceKey(r: Run, report?: ReadingReport, history: ReadingReport[] = []) {
  const readings = report && [report, ...history].map(s => [readingLabel(s), s.checkedAt, signals(s)])
  return sha256(JSON.stringify([r.case, r.id, r.changes, r.baselineSha, r.screen, r.fit?.map(f => [f.size,f.screen]), readings]))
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
  const sizes = new Set<string>(), bases = new Map<number,string>()
  let differentBases=false
  const groups = new Map<string, { setting: Setting; checkedAt: number; sources: ({run:string} & ReturnType<typeof signals>)[] }>()
  const entries:(Entry & {change:ResolvedChange})[]=[]
  const selected:Run[]=[]
  const picks = input.map(item => {
    const r = available.get(item?.run)
    if (!r) throw new Error('请选择本页不同的、通过检查的方案')
    available.delete(r.id)
    selected.push(r)
    const report = read(r), older = report ? history(r) : []
    if (item.key !== sourceKey(r, report, older)) throw new Error('方案或检查记录已变化，请关闭后重新选择')
    const indexes: number[] = item.indexes
    if (!Array.isArray(indexes) || !indexes.length || indexes.length > r.changes.length ||
        indexes.some(i => !Number.isInteger(i) || !r.changes[i]) || new Set(indexes).size !== indexes.length)
      throw new Error('请选择清单中不同的改动')
    if (r.baselineSha) {
      const screen=r.screen ?? 1
      if (bases.has(screen) && bases.get(screen)!==r.baselineSha) differentBases=true
      bases.set(screen,r.baselineSha)
    }
    for (const f of r.fit ?? []) sizes.add(f.size)
    for (const entry of report ? [report, ...older] : []) {
      const {width, height, dark, screen, checkedAt} = entry, label = readingLabel(entry)
      const group = groups.get(label) ?? {setting:{width,height,dark,screen}, checkedAt, sources:[]}
      group.checkedAt = Math.max(group.checkedAt, checkedAt)
      group.sources.push({run:r.id, ...signals(entry)})
      groups.set(label,group)
    }
    const sorted = [...indexes].sort((a, b) => a - b)
    for (const index of sorted) entries.push({run:r.id,index,change:r.changes[index]!})
    return {run:r.id, indexes:sorted}
  })
  const conflict=combinationConflict(entries)
  const ordered = [...groups].sort(([,a],[,b]) => a.checkedAt - b.checkedAt)
  const readings = new Map(ordered.map(([label,g]) => [label,g.setting]))
  const readingGroups = ordered.map(([label,g]) => ({label, sources:g.sources})).reverse()
  const trial=conflict && inkChoices(entries,conflict)
  return { picks, readings, trial:trial && {...trial,selected}, preview: { conflict, ...(trial?{compareInk:true}:{}), sizes:[...sizes], settings:[...readings.keys()], readingGroups, differentBases } }
}

// 两边仅撤下一条冲突选择。若还有别的冲突，无法确定余下样式，不能按顺序覆盖后试算。
function inkChoices(entries:(Entry & {change:ResolvedChange})[],conflict:Conflict<string>) {
  const find=(e:Entry)=>entries.find(x=>x.run===e.run && x.index===e.index)!
  const a=find(conflict.a),b=find(conflict.b)
  if (a.change.property!=='color' || b.change.property!=='color') return
  const keep=(drop:typeof a)=>{
    const kept=entries.filter(x=>x!==drop)
    if (combinationConflict(kept)) return
    return mergeChanges(kept.map(x=>x.change))
  }
  const left=keep(b),right=keep(a)
  if (left && right) return {a:{ink:a.change,changes:left},b:{ink:b.change,changes:right}}
}
