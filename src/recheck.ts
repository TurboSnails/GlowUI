// 在同一方案的实际检查结果里选问题。浏览器提交检查键和可选的文字色，复现条件和元素位置从本地记录读取。
import { colorMath } from './color-math.ts'
import type { Finding } from './check.ts'
import { readingModes, type ObservedColor, type ReadingReport } from './reading.ts'
import { sha256, type Run } from './store.ts'

type Setting = Pick<ReadingReport, 'width' | 'height' | 'dark' | 'screen'>
type Target = { scope: string; label: string; rule: string; paths: string[]; amount?: string; colorHint?: string; requestedColor?: string; inkTextKey?:string; neighbor?: string }
export type PendingChecks = { sizes: string[]; readings: Setting[] }
export type Recheck = {
  /** 整轮结束前持久化未完成的条件，避免中断后把旧图当作本次结果。 */
  pending?: PendingChecks
  resumed?: boolean
  sizes: string[]; targets: Target[]; error?: string
  /** 最新一组保留原字段，兼容已有复查和组合方案。 */
  reading?: Setting; otherReadings?: Setting[]
  failedReadings?: { setting: Setting; reason: string }[]
}
export const readingLabel = (s: Setting) =>
  `${s.width}×${s.height} ${s.dark ? '深色' : '浅色'}${s.screen > 1 ? ' 第 ' + s.screen + ' 屏' : ''}`
const scopeFor = (s: Setting, mode: string) => `${s.width}x${s.height}-${s.dark ? 'dark' : 'light'}-p${s.screen}:${mode}`
export const watchedColors = (plan:Recheck | undefined, setting:Setting) =>
  plan?.targets.filter(t=>t.requestedColor && t.scope===scopeFor(setting,'normal')).flatMap(t=>t.paths) ?? []
const settings = ({width,height,screen,dark}: Setting) => ({width,height,screen,dark})
export const plannedReadings = (plan: Recheck) => plan.reading ? [...(plan.otherReadings ?? []), plan.reading] : []

const rules: Record<string, string> = {
  'pointer-crowded':'相邻控件可能误触','pointer-clipped':'控件被容器裁切',
  'pointer-blocked': '点击被拦截', 'pointer-none': '控件未接收点击（pointer-events: none）', 'pointer-small-area': '可点击区域偏小', 'overflow-x': '横向溢出', 'text-clipped': '文字裁切', 'text-overlap': '文字重叠', 'text-missing': '文字消失',
  'text-wrap': '新增折行', 'lines-overlap': '行距过小', 'text-size': '文字放大不足', 'layout-shift': '元素位移过大',
  'select-truncated':'下拉框选项显示不全','placeholder-truncated':'提示文字显示不全',
  'button-truncated':'按钮文字被截断','field-scroll':'输入内容需要滚动才能读完',
  contrast: '对比度下降', 'contrast-lost': '对比度跌破阈值', 'axe-color-contrast': '文字对比度不足',
}
const sizeLabel = (size: string) => size.replace('x', '×').replace('-dark', ' 深色')
const different = (a: Setting, b: Setting) => a.width !== b.width || a.height !== b.height || a.dark !== b.dark || a.screen !== b.screen
function paths(f: Finding) {
  const list = f.locations?.map(l => l.path).filter(Boolean) ?? []
  if (f.rule === 'pointer-none' || f.rule === 'pointer-small-area') return list.slice(0,1)
  return f.rule === 'pointer-blocked' ? list : list.sort()
}

function pixels(f: Finding) {
  if (f.rule === 'overflow-x') return f.message.match(/^横向溢出 (\d+(?:\.\d+)?px)/)?.[1]
  if (f.rule === 'text-clipped') return f.message.match(/裁切 (\d+(?:\.\d+)?px)(?:（同类问题共 \d+ 处）)?(?:：|$)/)?.[1]
}

function spacingOf(f:Finding) {
  const s=f.targetSpacing
  if (f.rule==='pointer-crowded' && s && (s.limit===12 || s.limit===24) &&
      Number.isFinite(s.distance) && s.distance>=0 && s.distance<s.limit) return s
}
const distanceLabel=(n:number)=>Math.floor(n*1000)/1000+'px'

type Match = { state: 'actual' | 'same' | 'uncertain' | 'worse' | 'less'; before?: string }
type Compared = { comparison?: { matches: Match[]; absent: string[] } }
type ColorProof = {
  requested:string; path:string; design?:ObservedColor; actual?:ObservedColor
  status:'match'|'different'|'unknown'|'content'|'contrast'|'design'
}
export type AppliedReading = Omit<ReadingReport, 'tests' | 'contrast'> & {
  design?: { checkedAt: number; images: string[]; imageHashes?:ReadingReport['imageHashes'] }
  colorChecks?:ColorProof[]
  contrast?: NonNullable<ReadingReport['contrast']> & Compared
  tests: (ReadingReport['tests'][number] & Compared)[]
}

function observedAt(rows:ObservedColor[] | undefined, path:string) {
  const matches=rows?.filter(row=>row.path===path)
  return matches?.length===1 ? matches[0] : undefined
}

// 源码可能使用另一种同样达标的颜色。核对用户选择、通过稿和实际页，三者不互相替代。
function checkColors(plan:Recheck, design:ReadingReport, actual:ReadingReport):ColorProof[] {
  const scope=scopeFor(design,'normal')
  const incomplete=plan.failedReadings?.some(f=>!different(f.setting,design)) ||
    (plan.pending ? plan.pending.readings.some(s=>!different(s,design)) : !!plan.error)
  return plan.targets.filter(t=>t.scope===scope && t.requestedColor && t.paths.length===1).map(t=>{
    const requested=t.requestedColor!, path=t.paths[0]
    const before=incomplete ? undefined : observedAt(design.contrast?.observed,path)
    const after=observedAt(actual.contrast?.observed,path)
    const status= !before?.inkTextKey || !after?.inkTextKey ? 'unknown'
      : before.inkTextKey!==after.inkTextKey || (t.inkTextKey && t.inkTextKey!==before.inkTextKey) ? 'content'
      : after.text!==requested ? 'different'
      : before.text!==after.text ? 'design'
      : after.ratio<after.minimum ? 'contrast' : 'match'
    return {requested,path,design:before,actual:after,status}
  })
}

// 同类提示可能只保存了前三个例子。只有整个规则没有命中时才说一方未检出。
// 结构路径用于比对位置，不以动态文案、截图坐标或列表序号判断问题是否相同。
export function compareReading(design: ReadingReport, actual: ReadingReport, plan?:Recheck): AppliedReading {
  if (different(design, actual)) return actual
  function compare<T extends {findings:Finding[]}>(test:T, before?:Finding[]):T & Compared {
    const now = test.findings
    if (!before || [...before, ...now].some(f => f.rule === 'no-text' || f.rule==='contrast-review')) return test
    const absent = [...new Set(before.map(f => f.rule))]
      .filter(rule => !now.some(f => f.rule === rule) && Object.hasOwn(rules, rule)).map(rule => rules[rule]!)
    const matches = now.map((f): Match => {
      const similar = before.filter(b => b.rule === f.rule)
      if (!similar.length) return { state: 'actual' }
      const locations = paths(f)
      const same = (b: Finding) => b.rule === f.rule && JSON.stringify(paths(b)) === JSON.stringify(locations)
      const exact = similar.filter(same)
      if (!locations.length || exact.length !== 1 || now.filter(same).length !== 1) return { state: 'uncertain' }
      if (f.rule==='pointer-crowded') {
        const a=spacingOf(exact[0]!),b=spacingOf(f)
        if (!a || !b || a.limit!==b.limit || locations.length!==2) return {state:'uncertain'}
        if (a.distance!==b.distance) return {state:b.distance<a.distance?'worse':'less',before:distanceLabel(a.distance)}
      }
      const old=exact[0]!.colorSample, current=f.colorSample
      if (old && current && old.minimum===current.minimum && old.ratio!==current.ratio)
        return {state:current.ratio<old.ratio?'worse':'less',before:old.ratio+':1'}
      const from = pixels(exact[0]!), to = pixels(f)
      if (from && to && parseFloat(from) !== parseFloat(to)) {
        return { state: parseFloat(from) < parseFloat(to) ? 'worse' : 'less', before: from }
      }
      return { state: 'same' }
    })
    return { ...test, comparison: { matches, absent } }
  }
  const tests = actual.tests.map(test => {
    const prior=design.tests.filter(t=>t.mode===test.mode)
    return compare(test,prior.length===1 ? prior[0].findings : undefined)
  })
  const contrast=actual.contrast && compare(actual.contrast,design.contrast?.findings)
  const colorChecks=plan && checkColors(plan,design,actual)
  return { ...actual, tests, ...(contrast ? {contrast} : {}), ...(colorChecks?.length ? {colorChecks} : {}), design: {checkedAt: design.checkedAt, images: [], imageHashes:design.imageHashes} }
}

// 预览只返回分模式的风险类别，不传位置、页面文案或本地比对标记。
export function readingPreviewRisks(before:ReadingReport, after:ReadingReport) {
  const result=compareReading(before,after)
  function describe(test: {findings:Finding[]} & Compared) {
    const groups=new Map<string,Set<string>>()
    for (const [i,f] of test.findings.entries()) {
      const state=test.comparison?.matches[i]?.state
      const change=state==='actual'?'新增':state==='worse'?'加重':state==='same'?'仍有':state==='less'?'减轻':'请核对'
      const label=rules[f.rule] ?? (f.rule==='contrast-review'?'对比度无法判断':f.rule==='no-text'?'未找到可测文字':'阅读风险')
      if (!groups.has(change)) groups.set(change,new Set())
      groups.get(change)!.add(label)
    }
    return [...groups].map(([change,labels])=>{
      const issues=[...labels].join('、')
      return change==='加重' || change==='减轻' ? issues+'有所'+change : change+issues
    }).join('，')
  }
  return [
    {mode:'normal',label:'原字号',risk:result.contrast && describe(result.contrast)},
    ...result.tests.map(test=>({mode:test.mode,label:test.mode==='large'?'字号 200%':'加大间距',risk:describe(test)}))
  ].filter(item=>item.risk).map(({mode,label,risk})=>({mode,message:label+' · '+risk+'。'}))
}

function conditions(run: Run, report?: ReadingReport, history: ReadingReport[] = []) {
  const map = new Map<string, { findings: Finding[]; label: string; checkedAt?: number; observed?: ObservedColor[] }>()
  for (const item of run.fit ?? []) {
    if (item.shot && !item.findings.some(f => ['too-wide','unstable_page'].includes(f.rule))) {
      map.set(item.size, {findings:item.findings, label:sizeLabel(item.size)})
    }
  }
  for (const r of report ? [report, ...history] : []) {
    if (r.contrast && !r.tests.some(t=>t.findings.some(f=>f.rule==='no-text')))
      map.set(scopeFor(r,'normal'),{...r.contrast,label:readingLabel(r)+' · 原字号对比度',checkedAt:r.checkedAt})
    for (const test of r.tests) {
      if (test.findings.some(f => f.rule === 'no-text')) continue
      const label = readingLabel(r) + ' · ' + (test.mode === 'large' ? '字号 200%' : '加大间距')
      map.set(scopeFor(r,test.mode), {findings:test.findings, label, checkedAt:r.checkedAt})
    }
  }
  return map
}

// 只传可验证的色值和操作建议，不转发检查消息或其他位置的页面内容。
const hex=(value:unknown):value is string=>typeof value==='string' && /^#[0-9a-f]{6}$/i.test(value)
const {measure,label:ratioLabel}=colorMath()
function contrastHint(sample: Finding['colorSample']) {
  if (!sample || !hex(sample.text) || !hex(sample.background)) return
  const context=`。文字 ${sample.text}，背景 ${sample.background}`
  const {shared}=sample
  if (!shared) return context
  if (shared.incompatible) return context+'。同色文字在不同背景上的门槛冲突，请按背景分别设色，避免全局替换'
  if (hex(shared.common) && shared.total===shared.uses.length) {
    return context+`。如果确实共用样式，可试用 ${shared.common}，并复查其他背景`
  }
  return context+'。请核对其他背景上的同色文字，避免全局替换'
}

export function revisionChoices(run: Run, report?: ReadingReport, history: ReadingReport[] = [], issueKeys?: Map<Finding,string>) {
  const items = new Map<string, Target & { message: string; level: Finding['level']; sample?:Finding['colorSample'] }>()
  for (const [scope, {findings,label,checkedAt}] of conditions(run, report, history)) {
    for (const f of findings) {
      if (!Object.hasOwn(rules, f.rule)) continue
      // 普通换尺寸依赖本轮修正的容器，另一次出稿不一定能重放。阅读模式总会重新测量。
      if ((f.rule==='pointer-crowded' || f.rule==='pointer-clipped') && !scope.includes(':')) continue
      const gap=spacingOf(f)
      const amount = gap ? (gap.limit===24?'中心相距 ':'中心距相邻控件边缘 ')+distanceLabel(gap.distance)+'，参考下限 '+gap.limit+'px'
        : f.hitArea ? `控件 ${f.hitArea.target.width}×${f.hitArea.target.height}，命中区域约 ${f.hitArea.hit.width}×${f.hitArea.hit.height}`
        : f.colorSample ? `${f.colorSample.ratio}:1，目标至少 ${f.colorSample.minimum}:1` : pixels(f)
      const item = { scope, label, rule: f.rule, paths: paths(f), amount, colorHint: contrastHint(f.colorSample), level: f.level, message: f.message }
      const key = sha256(JSON.stringify([run.case, run.id, checkedAt, item]))
      items.set(key, {...item,sample:f.colorSample})
      issueKeys?.set(f,key)
    }
  }
  return items
}

export function recheckPlan(run: Run, report: ReadingReport | undefined, keys: unknown, history: ReadingReport[] = []): Recheck {
  if (!Array.isArray(keys) || keys.length > 12) throw new Error('一次最多选择 12 个不同的检查问题')
  const selected=new Set<string>()
  const choices = revisionChoices(run, report, history)
  const checked = conditions(run)
  const targets = keys.map(entry => {
    const key=typeof entry==='string' ? entry : entry?.key
    if (selected.has(key)) throw new Error('一次最多选择 12 个不同的检查问题')
    selected.add(key)
    const item = choices.get(key)
    if (!item) throw new Error('检查结果已变化，请重新选择问题')
    const { message, level, sample, ...target } = item
    if (typeof entry!=='string') {
      if (target.rule!=='axe-color-contrast' || !target.scope.endsWith(':normal') || target.paths.length!==1 ||
          !sample || !hex(sample.background) || ![3,4.5].includes(sample.minimum) || !hex(entry.color))
        throw new Error('请重新选择试色位置和六位十六进制文字色')
      const color=entry.color.toLowerCase()
      if (measure(color,sample.background)<sample.minimum) throw new Error('指定文字色未达到这处背景的对比度门槛')
      target.requestedColor=color
      target.inkTextKey=sample.inkTextKey
      target.colorHint=`。此处背景 ${sample.background}，指定文字色 ${color}，仅修改这个位置，避免全局替换。若其他条件下无法兼顾，请在 unmet 说明`
    }
    // 只有相邻一像素、同高同配色且实测可靠的宽度才能作为对照。
    const size = target.scope.match(/^(\d+)(x\d+(?:-dark)?)$/)
    const neighbor = size && [1, -1].map(delta => (+size[1] + delta) + size[2]).find(key => {
      const other = checked.get(key)?.findings
      return other && !other.some(f => f.rule === target.rule || f.rule === 'patch-ineffective' || f.level === 'fail')
    })
    return neighbor ? { ...target, neighbor } : target
  })
  const sizes = run.fit?.map(s => s.size) ?? []
  // 只保存复现条件，不保留原文和截图。按旧到新重放，保持原来最新一组的位置。
  const plan: Recheck = { sizes, reading: report && settings(report), targets }
  if (report && history.length) plan.otherReadings = history.map(settings).reverse()
  return plan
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
    return '- ' + t.label + '，' + refs + rules[t.rule] + (t.amount ? ' ' + t.amount : '') + (t.colorHint ?? '') + neighbor
  })
  return ['请优先处理这些实测问题，保持其他尺寸和原字号下的可读性。位置是排查线索，请核实原因。', ...lines,
    '只改允许的样式，不隐藏内容、不缩小到难以阅读、不禁用文字放大。无法解决的写入 unmet。'].join('\n')
}

// 分开核对“颜色是否一致”和“对比度是否有问题”。改了背景或字号也可能消除提醒。
function colorResult(target:Target, observed?:ObservedColor[]) {
  const wanted=target.requestedColor
  if (!wanted) return {}
  const row=observedAt(observed,target.paths[0])
  if (!row) return {color:`指定 ${wanted}，未能核对原位置的文字色`,colorAlert:true}
  if (target.inkTextKey && target.inkTextKey!==row.inkTextKey) return {color:`指定 ${wanted}，原位置的文字已变化或无法核对，请查看截图`,colorAlert:true}
  const match=row.text===wanted ? '与指定色一致' : '与指定色不一致'
  return {
    color:`指定 ${wanted}，实测 ${row.text}，${match}。背景 ${row.background}，对比度 ${ratioLabel(row.ratio)}（至少 ${row.minimum}:1）`,
    colorAlert:row.text!==wanted
  }
}

/** 比较同一个条件下的同类提示。新结果缺失、尺寸不同或元素可能未命中时，不声称问题消失。 */
export function recheckResult(run: Run, report?: ReadingReport, history: ReadingReport[] = [], latestOnly = false) {
  const plan = run.recheck
  if (!plan) return
  const checks = conditions(run, report, history)
  const all = plannedReadings(plan)
  const included = latestOnly && report ? all.filter(s => !different(s,report)) : all
  // 保留原有大字和间距的计数。只有明确选择修改对比度时，才将它计入进度。
  const scopes = (s:Setting) => {
    const keys=readingModes.map(mode=>scopeFor(s,mode)), normal=scopeFor(s,'normal')
    if (plan.targets.some(t=>t.scope===normal)) keys.push(normal)
    return keys
  }
  const requested = [...plan.sizes, ...included.flatMap(scopes)]
  const allModes = ['normal',...readingModes]
  const failed = new Set(plan.failedReadings?.flatMap(({setting}) => allModes.map(mode => scopeFor(setting,mode))))
  if (plan.pending) {
    for (const key of plan.pending.sizes) failed.add(key)
    for (const setting of plan.pending.readings) for (const mode of allModes) failed.add(scopeFor(setting,mode))
  } else if (plan.error) {
    // 老版本被中断时没有逐项进度，不能辨别哪些记录是在中断前生成的。
    for (const key of requested) failed.add(key)
    for (const s of included) failed.add(scopeFor(s,'normal'))
  }
  for (const key of failed) checks.delete(key)
  const remaining = {
    sizes: plan.sizes.filter(key => !checks.has(key)),
    // 两种阅读模式共用同一原字号截图，缺一项时要成组检查。
    readings: included.filter(s => scopes(s).some(key => !checks.has(key)))
  }
  const covered = requested.filter(key => checks.has(key)).length
  const flagged = requested.filter(key => checks.get(key)?.findings.length).length
  const contrastAlerts=included.map(s=>scopeFor(s,'normal')).filter(k=>!requested.includes(k) && checks.get(k)?.findings.length).length
  const results = plan.targets.flatMap(target => {
    // 旧记录只有模式名，仍须按计划中的尺寸匹配，不能直接借用当前最新一组。
    const scope = plan.reading && (target.scope === 'large' || target.scope === 'spacing')
      ? scopeFor(plan.reading,target.scope) : target.scope
    if (latestOnly && !requested.includes(scope)) return []
    const findings = checks.get(scope)?.findings
    const similar = findings?.filter(f => f.rule === target.rule)
    const same = similar?.some(f => target.paths.length && JSON.stringify(paths(f)) === JSON.stringify(target.paths))
    const status = failed.has(scope) ? '复查未完成' : !findings ? '无法判断' : same ? '原位置仍有提示' : similar?.length ? '同类提示仍在'
      : findings.some(f => f.rule==='contrast-review') ? '对比度需人工核对'
      : findings.some(f => f.rule === 'patch-ineffective') ? '部分改动未生效' : '本次未检出'
    const color=colorResult(target,checks.get(scope)?.observed)
    return { label: target.label, issue: rules[target.rule] + (target.amount ? ' ' + target.amount : ''), status, ...color }
  })
  const colorAlerts=results.filter(t=>t.colorAlert).length
  const partial = plan.failedReadings?.filter(f => included.some(s => !different(s,f.setting)))
    .map(({setting,reason}) => readingLabel(setting)+' · '+reason).join('。')
  const error = plan.error || partial
  const count = remaining.sizes.length + remaining.readings.length
  const canResume = count > 0 && count < plan.sizes.length + included.length
  return { total: requested.length, covered, flagged, ...(colorAlerts ? {colorAlerts} : {}), ...(contrastAlerts ? {contrastAlerts} : {}), results, omitted: all.length - included.length,
    remaining: canResume ? remaining : undefined, resumed: plan.resumed, error, partial: !!error && covered > 0 }
}
