// 核对出稿时同一屏的计算样式，不从按钮文案、颜色或 DOM 顺序猜测设计角色。
import { lint, type DesignSystemState, type ResolvedColor, type ResolvedDimension } from '@google/design.md/linter'
import { issueLocation, minimumContrast, onScreen, type Finding, type IssueLocation } from './check.ts'
import { colorMath, oklab } from './color-math.ts'
import { DIRECTIONS, RADIUS_PROPERTIES } from './patch.ts'
import { hex } from './designmd.ts'
import { gapKey, initialGapHints, type GapHints } from './target-spacing.ts'
import type { Measurement, Node } from './measure.ts'

type Status = 'review' | 'unknown' | 'match'
type Recommendation = { value: string; reason: string }
type CrowdedPair = [left:string,right:string,shortfall:number | undefined,minimum?:number]
type ButtonPair = [left:number,right:number,shortfall:number,minimum?:number]
type ButtonChoice = {value:string;slots:number[]}
type Row = {
  status:Status; label:string; actual:string; expected:string; count:number; locations:IssueLocation[]
  recommendation?:Recommendation; choices?:string[]; gapNote?:string; gapProbe?:string; retryGap?:true
  /** 等距字号按大、小两档主动试算。两档都不预填。 */
  fontProbe?:[string,string]
  /** 已符合规范的间距只跟踪实测排列轴。出现误触后才记录估算下限并开放试算。 */
  gapAxis?:string; gapRisk?:number
  /** 行列同值时，另一方向单独试算。它复用这条验收记录，不再计入符合数。 */
  sharedGapIndex?:number
  /** 间距档位不足时，试算同组按钮的内边距，不增加验收计数。 */
  buttonFor?:number
  /** 主画面命中的位置和跨画面合并后实际选择的位置。编号按原验收组顺序，不能由请求扩展。 */
  buttonMain?:number[]; buttonSlots?:number[]
  buttonPairs?:ButtonPair[]; mainPairCount?:number; buttonAlternative?:ButtonChoice; jointAlternative?:ButtonChoice
  /** 首选局部方案未通过时，按拥挤关系交替调整的备选范围。 */
  buttonAlternates?:ButtonChoice[]
  /** 每档排列间距有独立的按钮范围。键只取自这一组的规范值。 */
  jointAlternatives?:Record<string,ButtonChoice>
}
export type DesignAudit = Record<Status, number> & { rows: Row[]; note?: string; pageTheme?:Measurement['pageTheme']; spacingBySide?:true }
type AuditTarget = { node: Node; properties: string[] }
export type AuditTargets = Map<Row, AuditTarget[]>
const empty = (note: string): DesignAudit => ({ match: 0, review: 0, unknown: 0, rows: [], note })
const sides = ['top','right','bottom','left']
const sideNames = ['上','右','下','左']
const dimensionsByKind = {
  padding: { keys: sides.map(k => 'padding-' + k), names: sideNames },
  margin: { keys: sides.map(k => 'margin-' + k), names: sideNames },
  gap: { keys: ['row-gap','column-gap'], names: ['行','列'] },
  radius: { keys: RADIUS_PROPERTIES, names: ['左上','右上','右下','左下'] },
}
const px = (x: number) => +x.toFixed(3) + 'px'
const family = (s: string) => s.split(',')[0]!.trim().replace(/^['"]|['"]$/g, '')
const color = (c: ResolvedColor) => (c.a ?? 1) === 1 ? c.hex.slice(0,7).toUpperCase() : null
const actualColor = (s: string) => hex(s)?.toUpperCase() ?? null
const actualPx = (s: string) => /^-?[\d.]+px$/.test(s) ? s : null
const unique = <T>(items: T[]) => [...new Set(items)]
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase() ||
  (a.endsWith('px') && b.endsWith('px') && Math.abs(parseFloat(a) - parseFloat(b)) < 0.02)

const {measure: contrastRatio} = colorMath()
const limits = DIRECTIONS.find(d => d.id === 'overall')!.maxDelta

function closest(candidates:{value:string; distance:number}[]) {
  candidates.sort((a,b) => a.distance - b.distance)
  const [best,second] = candidates
  if (!best || (second && second.distance - best.distance < 1e-6)) return
  return best.value
}

export type InkBackground={color:string|null;minimum:number}
export function inkBackground(node:Node):InkBackground {
  return {color:node.backdrop && actualColor(node.backdrop), minimum:minimumContrast(node)}
}

/** 推荐和解释使用同一套近似色范围，避免把超出色差限制的值归因于对比度。 */
export function nearbyColors(actual:string, choices:string[]) {
  const origin = oklab(actual)
  return choices.map(value => ({
    value, distance: Math.hypot(...oklab(value).map((x,i) => x - origin[i])),
  })).filter(x => x.distance <= 0.08)
}

/** 区分没有通用色和多个通用色并列，后者仍留给用户选择。 */
export function eligibleInk(actual:string, choices:string[], backgrounds:InkBackground[]) {
  if (!backgrounds.length || !choices.length) return []
  return nearbyColors(actual,choices).filter(x => backgrounds.every(b => b.color && contrastRatio(x.value,b.color) >= b.minimum))
}

/** 初次推荐和切换预览时共用同一试色范围，复核时使用修正后的字号、字重和背景。 */
export function recommendInk(actual:string, choices:string[], backgrounds:InkBackground[]) {
  return closest(eligibleInk(actual,choices,backgrounds))
}

// 只为同组所有元素都可选的值排序。推荐不参与判定，也不改变可手选的规范值。
function recommend(row: Row, hits: AuditTarget[], minimum:number, maximum:number): Recommendation | undefined {
  if (!row.choices || row.choices.length < 2) return
  const property = hits[0].properties[0]
  if (property === 'color') {
    const value=recommendInk(row.actual,row.choices,hits.map(x=>inkBackground(x.node)))
    return value ? {value,reason:'接近原色，当前各处对比度达标'} : undefined
  }
  // 背景可能覆盖多层子元素，不能只看自身的文字颜色。
  const limit = limits[RADIUS_PROPERTIES.includes(property)?'border-radius':property]
  if (limit === undefined) return
  const candidates=row.choices.map(value => ({
    value, distance: Math.abs(parseFloat(value) - parseFloat(row.actual)),
  })).filter(x => x.distance <= limit)
  const fits=candidates.filter(x=>parseFloat(x.value)>=minimum && parseFloat(x.value)<=maximum)
  const value=closest(fits)
  const constrained=minimum>parseFloat(row.actual) || candidates.some(x=>parseFloat(x.value)<minimum)
  if (value) {
    const reason=constrained?'按控件大小估算，间距至少需 '+px(minimum):
      fits.length<candidates.length?'按容器余量估算，间距最多可用 '+px(maximum):'最接近实测值'
    return {value,reason}
  }
  if (property==='font-size' && fits.length>=2) {
    // closest 已按距离排序；这里仅处理同为最近且都在微调范围内的两档。
    const [a,b]=fits.map(x=>x.value)
    row.fontProbe=parseFloat(a)>parseFloat(b)?[a,b]:[b,a]
  }
}

export function auditDesign(text: string, m: Measurement, targets?: AuditTargets, spacingBySide = true, watched?:ReadonlySet<string>, legacyGaps=false): DesignAudit {
  if (!/^---[ \t]*\r?\n/.test(text.trimStart())) return empty('仅有文字说明时请人工核对。可在 DESIGN.md 开头添加 YAML 色板或排版规则。')
  try {
    const { designSystem, summary } = lint(text.trimStart())
    const hits: AuditTargets = targets ?? new Map()
    let gaps:GapHints|undefined
    const pairs=new Map<string,CrowdedPair[]>()
    const hints=()=>gaps ??= initialGapHints(m,Math.max(limits['row-gap'],limits['column-gap']),(key,a,b,shortfall)=>{
      const group=pairs.get(key) ?? []
      group.push([a,b,shortfall])
      pairs.set(key,group)
    })
    const result = compare(designSystem, m, hits, spacingBySide, summary.errors?undefined:watched, summary.errors || legacyGaps?undefined:hints,pairs)
    if (m.pageTheme) result.pageTheme=m.pageTheme
    if (summary.errors) {
      result.note = '规范有格式错误，仅列出可解析的项目。请核对 DESIGN.md。'
      return result
    }
    for (const row of result.rows) {
      if (row.status !== 'review') continue
      const group=hits.get(row)!
      let minimum=-Infinity,maximum=Infinity
      if (group[0].properties.some(p=>p==='column-gap' || p==='row-gap')) {
        const gaps=hints()
        for (const {node,properties} of group) for (const property of properties) {
          minimum=Math.max(minimum,gaps.get(gapKey(node.selector,property)) ?? 0)
          const cap=node.gapFlow?.cap
          if (cap?.axis===property) maximum=Math.min(maximum,cap.maximum)
        }
      }
      const suggestion = recommend(row, group, minimum, maximum)
      if (suggestion) row.recommendation = suggestion
      else if (minimum>0 || Number.isFinite(maximum)) {
        const risks=[]
        if (minimum>parseFloat(row.actual)) risks.push('原有控件可能误触。估算间距至少需 '+px(minimum))
        else if (row.choices?.some(v=>parseFloat(v)<minimum)) risks.push('按原布局估算，间距小于 '+px(minimum)+' 可能误触')
        if (row.choices?.some(v=>parseFloat(v)>maximum)) risks.push('保持原内边距时，间距超过 '+px(maximum)+' 可能裁切控件')
        if (risks.length) {
          row.gapNote=risks.join('。')+'。请预览核对。'
          // 仅供主动试算，不写入推荐或用户选择。先实测可放下的近邻档，才能定位误触并试算加选内边距。
          if (row.choices && row.choices.length>1) {
            const distance=(v:string)=>Math.abs(parseFloat(v)-parseFloat(row.actual))
            const options=row.choices.filter(v=>distance(v)<=limits[group[0].properties[0]])
            options.sort((a,b)=>Number(parseFloat(a)>maximum)-Number(parseFloat(b)>maximum) || distance(a)-distance(b))
            if (options.length) row.gapProbe=options[0]
          }
        }
      }
    }
    return result
  } catch {
    // 验收属于补充信息，规范无法解析时仍保留生成好的画面。
    return empty('无法解析设计规范，请检查 DESIGN.md 中的格式和引用。')
  }
}

function componentInk(d:DesignSystemState,n:Node) {
  const component = n.designComponent && d.components.get(n.designComponent)
  const ink=component ? component.properties.get('textColor') : undefined
  return ink===undefined ? null : [typeof ink==='object' && ink.type==='color' ? color(ink) : null]
}

// 组合试色也要遵守已匹配的组件文字色，不能只从待修正行读取备选值。
export function designInkOptions(text:string) {
  if (!/^---[ \t]*\r?\n/.test(text.trimStart())) return
  try {
    const {designSystem:d,summary}=lint(text.trimStart())
    if (summary.errors) return
    const palette=unique([...d.colors.values()].map(color).filter(v=>v!==null))
    return (node:Node):string[]=>{
      if (node.designComponent && !d.components.has(node.designComponent)) return []
      return componentInk(d,node)?.filter(v=>v!==null) ?? palette
    }
  } catch { return }
}

const wider=(row:Row)=>row.choices?.filter(v=>parseFloat(v)>parseFloat(row.actual)) ?? []

function gapAlert(row:Row,minimum:number,source:string):Row {
  // 只确定试算起点，实际布局可能吸收间距变化。通过重放后才能试用。
  const options=wider(row)
  const gapProbe=options.find(v=>parseFloat(v)>=minimum) ?? options.at(-1)
  const note=source+'控件可能误触。按控件大小估算，间距至少需 '+px(minimum)+'。'
  return {...row,gapRisk:minimum,gapProbe,gapNote:note+(gapProbe?'':'没有可加宽的规范值，请核对控件尺寸。')}
}

type GapLayout = {findings:Finding[];key?:string;size?:string;screen?:number}
type GapReading = {tests:{mode?:string;findings:Finding[]}[];width?:number;height?:number;screen?:number;dark?:boolean}

// 只在读取记录时合并提醒。每个容器的行列各取最高下限，保留该次测量的尺寸与阅读设置。
export function withGapAlerts(report:DesignAudit|undefined,layouts:GapLayout[],readings:(GapReading|undefined)[]) {
  if (!report?.rows.some(r=>r.gapAxis)) return report
  const risks=new Map<string,{minimum:number;source:string;pairs:CrowdedPair[]}>()
  const caption=(size:string,dark:boolean,screen=1)=>size ?
    size+(dark?' 深色':' 浅色')+(screen>1?' 第 '+screen+' 屏':''):'已查画面'
  const collect=(findings:Finding[],source:string)=>{
    for (const f of findings) {
      const gap=f.gapRisk
      if (f.rule!=='pointer-crowded' || !gap || !Number.isFinite(gap.minimum) ||
          f.locations?.length!==2 || !f.locations.every(p=>p.path.startsWith(gap.path+' > '))) continue
      const key=gapKey(gap.path,gap.axis)
      const risk=risks.get(key) ?? {minimum:0,source,pairs:[]}
      if (gap.minimum>risk.minimum) { risk.minimum=gap.minimum; risk.source=source }
      risk.pairs.push([f.locations[0].path,f.locations[1].path,gap.shortfall,gap.minimum])
      risks.set(key,risk)
    }
  }
  for (const layout of layouts) {
    const size=layout.key ?? layout.size ?? ''
    collect(layout.findings,caption(size.replace('x','×').replace('-dark',''),size.endsWith('-dark'),layout.screen))
  }
  for (const reading of readings) if (reading) {
    const size=reading.width && reading.height?reading.width+'×'+reading.height:''
    for (const test of reading.tests) {
      const mode=test.mode==='large'?' · 字号 200%':test.mode==='spacing'?' · 加大间距':''
      collect(test.findings,caption(size,!!reading.dark,reading.screen)+mode)
    }
  }
  const rows=report.rows.map(row=>{
    if (!row.gapAxis) return row
    const risk=risks.get(gapKey(row.locations[0].path,row.gapAxis))
    return risk && risk.minimum>(row.gapRisk ?? 0) ? gapAlert(row,risk.minimum,risk.source+' · ') : row
  })
  for (const [index,row] of rows.entries()) {
    if (row.buttonFor===undefined || !row.choices?.length) continue
    const owner=rows[row.buttonFor]
    if (!owner?.gapRisk || !owner.gapAxis) continue
    const risk=risks.get(gapKey(owner.locations[0].path,owner.gapAxis))
    const main=row.buttonMain ?? (report.rows[row.buttonFor].gapRisk && row.count===2?[0,1]:[])
    const {slots,edges}=affectedButtons(row.locations,risk?.pairs,main,row.buttonPairs)
    // 旧记录可能只有命中编号，缺少每一对的实测缺口。此时保留整组试算。
    const paired=new Set(row.buttonPairs?.flatMap(([a,b])=>[a,b]))
    const complete=main.every(i=>paired.has(i)) && edges.every(([,,d])=>Number.isFinite(d) && d>0)
    const shortfall=complete?edges.reduce((n,[,,d])=>Math.max(n,d),0):owner.gapRisk-parseFloat(owner.actual)
    if (slots.length<2) continue
    // 两个同宽按钮每侧增加 1px 时，中心距通常增加 2px。固定尺寸和伸缩布局必须重放。
    const need=parseFloat(row.actual)+Math.max(0,shortfall)/2
    const gapProbe=row.choices.find(v=>parseFloat(v)>=need) ?? row.choices.at(-1)
    const many=row.count>2
    const alternative=complete && slots.length>2 && gapProbe?sharedButtons(slots,edges,row.actual,gapProbe,row.choices):undefined
    const alternates=alternative && gapProbe?alternatingButtons(slots,edges,row.actual,gapProbe,alternative):[]
    const jointAlternatives:Record<string,ButtonChoice>={}
    if (complete && slots.length>2) for (const gap of jointGaps(owner,row)) {
      const choice=jointButtons(slots,edges,row.actual,row.choices,owner.actual,gap)
      if (choice) jointAlternatives[gap]=choice
    }
    // 保留试算起点对应的旧字段，旧版面板只能联动这一档。
    const joint=owner.gapProbe && jointAlternatives[owner.gapProbe]
    const scope=many?'只调整实测拥挤的 '+slots.length+' 个按钮，':'两个按钮'
    rows[index]={...row,gapProbe,count:slots.length,locations:slots.map(i=>row.locations[i]),buttonPairs:complete?edges:undefined,
      mainPairCount:row.buttonPairs?.length ?? 0,
      ...(many?{buttonSlots:slots}:{}),...(alternative?{buttonAlternative:alternative}:{}),
      ...(alternates.length?{buttonAlternates:alternates}:{}),
      ...(joint?{jointAlternative:joint}:{}),
      ...(Object.keys(jointAlternatives).length?{jointAlternatives}:{}),
      gapNote:'保留原排列间距。'+scope+'每侧先试 '+gapProbe+'，以复查结果为准。'}
  }
  return {...report,rows}
}

function compare(d: DesignSystemState, m: Measurement, targets: AuditTargets, spacingBySide: boolean, watched:ReadonlySet<string>|undefined, hints:(()=>GapHints)|undefined, pairs:Map<string,CrowdedPair[]>): DesignAudit {
  const total: DesignAudit = { match: 0, review: 0, unknown: 0, rows: [] }
  const groups = new Map<string, Row>()
  const otherAxes = new Map<Row, Row>()
  const length = (x: ResolvedDimension, em?: number) => {
    if (x.unit === 'px') return px(x.value)
    if (x.unit === 'rem' && m.rootFontSize !== undefined) return px(x.value * m.rootFontSize)
    if (em !== undefined && (x.unit === '' || x.unit === 'em')) return px(x.value * em)
    return null
  }
  const palette = unique([...d.colors.values()].map(color))
  const spacing = unique([...d.spacing.values()].map(x => length(x)))
  if (spacing.length && spacingBySide) total.spacingBySide = true
  const rounded = unique([...d.rounded.values()].map(x => length(x)))
  const types = [...d.typography.values()]
  function record(n: Node, label: string, actual: string, expected: string, status: Status, scope?:true|string) {
    total[status]++
    const key = JSON.stringify([status,label,actual,expected,scope])
    let row = groups.get(key)
    if (!row) {
      row = { status, label, actual, expected, count: 0, locations: [] }
      groups.set(key, row)
    }
    row.count++
    if (row.locations.length < 6) {
      const location=issueLocation(m,n,n.shownRect ?? n.rect)
      // 阅读检查用结构路径定位控件。用相同的路径核对其所属容器，即使容器有独立 ID。
      if (scope && n.gapFlow) location.path=n.gapFlow.path
      row.locations.push(location)
    }
    return row
  }
  for (const n of m.nodes) {
    if (!onScreen(m,n) || n.rect.w <= 1 || n.rect.h <= 1) continue
    const s = n.style
    function check(label: string, actual: string | null, values: (string | null)[], properties: string[], reason = '无法换算') {
      if (!values.length) return
      const available = unique(values.filter(v => v !== null))
      const hit = actual !== null && available.some(v => same(actual,v))
      const status = hit ? 'match' : actual === null || values.includes(null) ? 'unknown' : 'review'
      const expected = available.slice(0,8).join('、') + (available.length > 8 ? ' 等 ' + available.length + ' 档' : '') +
        (values.includes(null) ? '（含无法换算的值）' : '')
      // 旧版成稿会把两轴或多个容器的同值项合并。只在重放旧记录时沿用当时的范围。
      if (!hints && watched?.size && hit && spacingBySide && label.startsWith('排列间距') && !values.includes(null)) {
        const axes=properties.filter(p=>watched.has(gapKey(n.selector,p)))
        if (axes.length) {
          const distance=(v:string)=>parseFloat(v)-parseFloat(actual)
          const choices=available.filter(v=>!same(v,actual) && Math.abs(distance(v))<=limits[axes[0]])
          if (choices.length) {
            const title=axes.length===2?'排列间距':axes[0]==='column-gap'?'排列间距（列）':'排列间距（行）'
            const row=record(n,title,actual,expected,'match',true)
            row.retryGap=true
            row.choices=choices
            // 先试更宽的一档。起点不算推荐，仍须重放所有已保存的画面。
            row.gapProbe=choices.toSorted((a,b)=>Number(distance(a)<0)-Number(distance(b)<0) ||
              Math.abs(distance(a))-Math.abs(distance(b)))[0]
            if (!targets.has(row)) targets.set(row,[])
            targets.get(row)!.push({node:n,properties:axes})
            return
          }
        }
      }
      // 主画面可能横排、手机竖排。容器必须能定位一对控件，未使用的轴仅在另一画面实测有风险时才开放。
      if (hit && hints && spacingBySide && n.gapFlow && label.startsWith('排列间距') && !values.includes(null)) {
        const gaps=hints()
        const minimum=(axis:string)=>gaps.get(gapKey(n.selector,axis)) ?? -1
        const retry=(axis:string)=>watched?.has(gapKey(n.selector,axis)) ?? false
        if (dimensionsByKind.gap.keys.some(axis=>minimum(axis)>=0 || retry(axis))) {
          const current=parseFloat(actual)
          const title=(axis:string)=>axis==='column-gap'?'排列间距（列）':'排列间距（行）'
          const track=(row:Row,axis:string)=>{
            row.gapAxis=axis
            const distance=(v:string)=>parseFloat(v)-current
            const again=retry(axis)
            row.choices=available.filter(v=>!same(v,actual) && (again || distance(v)>0) && Math.abs(distance(v))<=limits[axis])
              .sort((a,b)=>parseFloat(a)-parseFloat(b))
            if (again && row.choices.length) {
              row.retryGap=true
              row.gapProbe=row.choices.find(v=>distance(v)>0) ?? row.choices.at(-1)
            }
            if (minimum(axis)>current) Object.assign(row,gapAlert(row,minimum(axis),'主画面'))
            if (row.choices.length) targets.set(row,[{node:n,properties:[axis]}])
            return row
          }
          const [first,second]=properties.toSorted((a,b)=>Number(retry(b))-Number(retry(a)) || minimum(b)-minimum(a))
          const row=track(record(n,title(first),actual,expected,'match',n.gapFlow.path),first)
          if (second) otherAxes.set(row,track({label:title(second),actual,expected,status:'match',count:1,locations:row.locations},second))
          return
        }
      }
      const row = record(n,label,actual ?? reason,expected,status)
      if (status !== 'review') return
      // 完整命中只在内存里用于推荐和修正，不受截图示例数限制。
      const options = properties.length ? available.filter(v => properties[0] === 'font-weight' ? /^[1-9]00$/.test(v) : true) : []
      row.choices = row.choices?.filter(v => options.includes(v)) ?? options
      if (!targets.has(row)) targets.set(row, [])
      targets.get(row)!.push({node:n, properties})
    }
    const component = n.designComponent && d.components.get(n.designComponent)
    const role = n.designTypography && d.typography.get(n.designTypography)
    if (n.designComponent && !component) record(n,'组件标注',n.designComponent,'规范中未找到对应组件','unknown')
    if (n.designTypography && !role) record(n,'排版标注',n.designTypography,'规范中未找到对应排版','unknown')
    const props = component ? component.properties : undefined
    const bg = props?.get('backgroundColor'), radius = props?.get('rounded')
    const name = n.designComponent + ' · '
    // 缺失的属性沿用全局值，声明了却无法解析的引用必须保留为未知。
    const bgRule = bg === undefined ? null : [typeof bg === 'object' && bg.type === 'color' ? color(bg) : null]
    const textRule = componentInk(d,n)
    const radiusRule = radius === undefined ? null : [typeof radius === 'object' && radius.type === 'dimension' ? length(radius) : null]
    const image = s['background-image'] && s['background-image'] !== 'none'
    const fill = s['background-color']
    if (image || bgRule || (fill && fill !== 'rgba(0, 0, 0, 0)')) {
      check((bgRule ? name : '') + '背景色', image ? null : actualColor(fill), bgRule ?? palette, ['background-color'], image ? '图片或渐变' : '非不透明纯色')
    }
    if (n.text) {
      check((textRule ? name : '') + '文字颜色', actualColor(s.color), textRule ?? palette, ['color'], '非不透明纯色')
      const prefix = role ? n.designTypography + ' · ' : ''
      const size = s['font-size']
      check(prefix + '字号', actualPx(size), (role ? [role] : types).flatMap(x => x.fontSize ? [length(x.fontSize)] : []), ['font-size'])
      // 未标注的文字只与同字号的规则对照。任一候选未限制该属性时，不能据此要求统一。
      const peers = role ? [role] : types.filter(x => !x.fontSize || same(length(x.fontSize) ?? '', size))
      if (peers.every(x => x.fontWeight !== undefined))
        check(prefix + '字重', s['font-weight'], peers.map(x => String(x.fontWeight)), ['font-weight'])
      if (peers.every(x => x.lineHeight))
        check(prefix + '行高', actualPx(s['line-height']), peers.map(x => length(x.lineHeight!, parseFloat(size))), ['line-height'], s['line-height'])
      if (peers.every(x => x.fontFamily))
        check(prefix + '首选字体', n.fontFamily ? family(n.fontFamily) : null, peers.map(x => family(x.fontFamily!)), [])
    }
    // 同一元素四边用相同数值只算一次。0 表示不设置间距或圆角。
    function dimensions(label: string, kind: keyof typeof dimensionsByKind, values: (string | null)[], includeZero = false) {
      if (!values.length) return
      const { keys, names } = dimensionsByKind[kind]
      const radius = kind === 'radius'
      for (const value of unique(keys.map(k => s[k]))) {
        if (!value || value === 'auto' || value === 'normal' || (!includeZero && parseFloat(value) <= 0)) continue
        const matching = keys.filter(k => s[k] === value)
        // 位置参与分组和重放校验。四边同值仍是一组，横纵留白互不影响。
        const all = matching.length === keys.length
        let title = label
        if (!all && (radius || spacingBySide)) {
          const where = matching.map(k => names[keys.indexOf(k)]).join(radius ? '、' : '')
          title += '（' + (where === '右左' ? '左右' : where) + '）'
        }
        check(title, actualPx(value), values, radius && all ? ['border-radius'] : matching, value)
      }
    }
    dimensions((radiusRule ? name : '') + '圆角', 'radius', radiusRule ?? rounded, !!radiusRule)
    dimensions('内边距', 'padding', spacing)
    dimensions('外边距', 'margin', spacing)
    if (n.gapLayout) dimensions('排列间距', 'gap', spacing)
  }
  if (!groups.size) return empty('当前画面没有可核对的样式。请检查规范中的颜色、排版、间距或圆角定义。')
  for (const status of ['review','unknown','match'] as const) {
    total.rows.push(...[...groups.values()].filter(x => x.status === status)
      .sort((a,b) => Number(!!(b.retryGap || b.gapRisk))-Number(!!(a.retryGap || a.gapRisk)) || b.count - a.count).slice(0,12))
  }
  // 追加固定的试算行，避免切换检查记录后，一个方向上的旧勾选被当作另一个方向的选择。
  const alternates:Row[]=[]
  total.rows.forEach((row,sharedGapIndex)=>{
    const peer=otherAxes.get(row)
    if (peer) {
      peer.sharedGapIndex=sharedGapIndex
      alternates.push(peer)
    }
  })
  total.rows.push(...alternates)
  if (total.rows.some(row=>row.gapAxis))
    buttonActions(total.rows,m,targets,spacing,pairs)
  return total
}

// 按实测控件对合并，不按 DOM 顺序猜相邻关系。多个画面命中同一按钮时只选一次。
function affectedButtons(locations:IssueLocation[],pairs:CrowdedPair[]=[],main:number[]=[],previous:ButtonPair[]=[]) {
  const indices=new Map(locations.map((item,i)=>[item.path,i]))
  const used=new Set(main), edges=previous.slice()
  for (const [a,b,shortfall,minimum] of pairs) {
    const left=indices.get(a),right=indices.get(b)
    if (left===undefined || right===undefined || left===right) continue
    used.add(left).add(right)
    edges.push(minimum===undefined?[left,right,shortfall ?? 0]:[left,right,shortfall ?? 0,minimum])
  }
  return {slots:[...used].sort((a,b)=>a-b),edges}
}

// 小范围交叉换位时，比较“调整一个按钮”和“保留它、调整全部邻居”。
// 每次只递归未覆盖的部分。孤立点不必改，只有一个邻居时优先改邻居。
function coverCrossings(group:number[],neighbors:Map<number,Set<number>>):number[] {
  const active=new Set(group)
  let pivot=-1, adjacent:number[]=[]
  for (const i of group) {
    const links=[...neighbors.get(i)!].filter(j=>active.has(j))
    if (links.length===1) {
      const [only]=links
      return [only,...coverCrossings(group.filter(j=>j!==i && j!==only),neighbors)]
    }
    if (links.length>adjacent.length) {pivot=i;adjacent=links}
  }
  if (!adjacent.length) return []
  const include=[pivot,...coverCrossings(group.filter(i=>i!==pivot),neighbors)]
  if (include.length<=adjacent.length) return include
  const exclude=[...adjacent,...coverCrossings(group.filter(i=>i!==pivot && !neighbors.get(pivot)!.has(i)),neighbors)]
  return include.length<=exclude.length?include:exclude
}

// 去掉树枝后，按互不相连的按钮组处理。简单环只需断开一处，沿环隔一个选一个。
function coverCycles(remaining:Map<number,Set<number>>,keep:Set<number>) {
  const seen=new Set<number>()
  for (const [start,links] of remaining) {
    if (!links.size || seen.has(start)) continue
    const group=new Set([start])
    for (const i of group) {
      seen.add(i)
      for (const j of remaining.get(i)!) group.add(j)
    }
    const nodes=[...group]
    if (nodes.every(i=>remaining.get(i)!.size===2)) {
      let previous=-1,current=start
      for (let k=0;k<nodes.length;k++) {
        if (k%2===0) keep.add(current)
        const [a,b]=remaining.get(current)!
        const next=k===0?Math.min(a,b):a===previous?b:a
        previous=current
        current=next
      }
    } else if (nodes.length<=20) {
      for (const i of coverCrossings(nodes.sort((a,b)=>a-b),remaining)) keep.add(i)
    } else {
      // 大型交叉组限制计算量。每保留一个按钮就选中其全部邻居，保证每对至少有一端调整。
      for (const i of nodes.sort((a,b)=>a-b)) if (!keep.has(i))
        for (const j of remaining.get(i)!) keep.add(j)
    }
  }
}

// 每条边代表一对实测拥挤的按钮。不同画面重复命中时合并邻居，保留最大的缺口。
function sharedButtons(slots:number[],edges:ButtonPair[],actual:string,probe:string,choices:string[],locked=new Set<number>()) {
  const neighbors=new Map(slots.map(i=>[i,new Set<number>()]))
  for (const [i,j] of edges) {
    if (i===j || !neighbors.has(i) || !neighbors.has(j)) return
    neighbors.get(i)!.add(j)
    neighbors.get(j)!.add(i)
  }
  // 画面回传顺序不应改变同成本方案的取舍。
  for (const [i,links] of neighbors) neighbors.set(i,new Set([...links].sort((a,b)=>a-b)))
  const delta=(value:string)=>parseFloat(value)-parseFloat(actual)
  let cost=locked.size?Infinity:slots.length*delta(probe), best:Row['buttonAlternative']
  for (const value of choices) {
    const increase=delta(value)
    if (increase<delta(probe) || edges.some(([,,d])=>d>2*increase)) continue
    // 锁定一侧时，另一侧必须独自补足缺口。两侧都锁定时没有可用解。
    if (locked.size && edges.some(pair=>buttonDeficit(pair,increase,locked)>0)) continue
    const remaining=new Map(slots.map(i=>[i,new Set(neighbors.get(i))]))
    const keep=new Set<number>()
    function select(i:number,ends?:number[]) {
      if (keep.has(i)) return
      keep.add(i)
      for (const j of remaining.get(i)!) {
        const other=remaining.get(j)!
        other.delete(i)
        if (other.size===1) ends?.push(j)
      }
      remaining.get(i)!.clear()
    }
    // 一端加宽仍不够的边两端都要改。独立的一对沿用对称调整。
    for (const [i,j,d] of edges) {
      if (locked.has(i)) select(j)
      else if (locked.has(j)) select(i)
      else if (d>increase || (neighbors.get(i)!.size===1 && neighbors.get(j)!.size===1)) {
        select(i)
        select(j)
      }
    }
    const ends=slots.filter(i=>remaining.get(i)!.size===1)
    // 从外向内消去已覆盖的边。端点只有一个邻居，选择邻居还能覆盖下一对。
    for (const i of ends) {
      const adjacent=remaining.get(i)!
      if (adjacent.size===1) select(adjacent.values().next().value!,ends)
    }
    coverCycles(remaining,keep)
    const selected=slots.filter(i=>keep.has(i))
    // 同样的总增量优先少动按钮。是否真的减少位移还需在每个画面复查。
    const growth=selected.length*increase
    if (growth<cost || (growth===cost && selected.length<(best?.slots.length ?? slots.length))) {
      best={value,slots:selected}
      cost=growth
    }
  }
  return best
}

// 交替加宽可以把增量分散到两端。按跨画面的相邻关系二分，不假设 DOM 顺序就是排列顺序。
// 独立的一对、单端补不齐缺口或无法二分的连通分量沿用首选。整组最多再试两个范围。
function alternatingButtons(slots:number[],edges:ButtonPair[],actual:string,probe:string,first:ButtonChoice) {
  const increase=parseFloat(first.value)-parseFloat(actual)
  const neighbors=new Map(slots.map(i=>[i,new Set<number>()]))
  const forced=new Set<number>()
  for (const [a,b,d] of edges) {
    neighbors.get(a)!.add(b)
    neighbors.get(b)!.add(a)
    if (d>increase) forced.add(a).add(b)
  }
  const colors=new Map<number,boolean>(),fixed=new Set<number>()
  for (const start of slots) {
    if (colors.has(start)) continue
    const group=new Set([start])
    colors.set(start,false)
    let keep=false
    for (const i of group) {
      if (forced.has(i)) keep=true
      for (const j of neighbors.get(i)!) {
        if (colors.get(j)===colors.get(i)) keep=true
        else if (!colors.has(j)) {
          colors.set(j,!colors.get(i))
          group.add(j)
        }
      }
    }
    if (keep || group.size<=2) for (const i of group) fixed.add(i)
  }
  const original=new Set(first.slots),budget=slots.length*(parseFloat(probe)-parseFloat(actual))
  return [true,false].flatMap(color=>{
    const selected=slots.filter(i=>fixed.has(i)?original.has(i):colors.get(i)===color)
    if (selected.length===slots.length || selected.length*increase>budget || selected.join(',')===first.slots.join(',')) return []
    return [{value:first.value,slots:selected}]
  }).sort((a,b)=>a.slots.length-b.slots.length)
}

// 与试算共用同一缺口公式。每对只列限制最严格的一次，保留它实际出现的画面。
function buttonDeficit([i,j,d]:ButtonPair,increase:number,fixed:Set<number>) {
  return d-increase*(Number(!fixed.has(i))+Number(!fixed.has(j)))
}
export function blockedButtonPairs(row:Row,locked:string) {
  const fixed=new Set(locked.split(',').map(Number))
  const max=Math.max(...(row.choices ?? []).map(parseFloat))
  const increase=max-parseFloat(row.actual)
  const pairs=new Map<string,{slots:number[];locked:number[];shortfall:number;remaining:number;main:boolean}>()
  if (Number.isFinite(increase) && increase>0) row.buttonPairs?.forEach((pair,index)=>{
    const [a,b,shortfall]=pair
    const remaining=buttonDeficit(pair,increase,fixed)
    const key=Math.min(a,b)+','+Math.max(a,b)
    if (remaining<=(pairs.get(key)?.remaining ?? 0)) return
    const slots=[a,b]
    pairs.set(key,{slots,locked:slots.filter(i=>fixed.has(i)),shortfall,remaining,main:index<(row.mainPairCount ?? 0)})
  })
  const items=[...pairs.values()].sort((a,b)=>b.remaining-a.remaining)
  return {max,total:items.length,items:items.slice(0,12)}
}

// 按钮编号来自验收组。只有所有已查画面的缺口齐全时才允许为锁定项缩小范围。
export function lockedButtonChoice(row:Row,locked:string,owner?:Row,gap=owner?.gapProbe) {
  if (row.buttonFor===undefined || !row.buttonPairs?.length || !row.gapProbe || !row.choices) return
  const slots=row.buttonSlots ?? [0,1]
  const fixed=new Set(locked.split(',').map(Number))
  if (!locked || slots.filter(i=>fixed.has(i)).join(',')!==locked) return
  if (owner) return gap?jointButtons(slots,row.buttonPairs,row.actual,row.choices,owner.actual,gap,fixed):undefined
  return sharedButtons(slots,row.buttonPairs,row.actual,row.gapProbe,row.choices,fixed)
}

// 间距重复多次时，退一档可能避免整排位移过大。档位多时优先保留能用
// 单端或双端内边距补齐最大缺口的首档，限制每组要计算的覆盖方案数。
export function jointGaps(owner:Row,row:Row) {
  const {gapProbe,gapRisk}=owner
  if (!gapProbe || !gapRisk) return []
  const limit=6
  const gaps=wider(owner).filter(v=>parseFloat(v)<=parseFloat(gapProbe) && parseFloat(v)<gapRisk)
  if (gaps.length<=limit) return gaps
  const keep=new Set([gaps.at(-1)!])
  for (const value of row.choices ?? []) {
    const increase=parseFloat(value)-parseFloat(row.actual)
    for (const n of [1,2]) {
      const minimum=gapRisk-n*increase
      const first=gaps.find(v=>parseFloat(v)>=minimum)
      if (first) keep.add(first)
      if (keep.size===limit) return [...keep]
    }
    if (increase>=gapRisk-parseFloat(gaps[0])) break
  }
  return [...new Set([...keep,...gaps])].slice(0,limit)
}

// 手机和大字布局可能使用不同的原间距。用每对自己的估算下限扣掉新间距，
// 仅主画面以原间距和缺口还原下限。已拉开的两端即使都锁定也不必改。
function jointButtons(slots:number[],pairs:ButtonPair[],actual:string,choices:string[],from:string,gap:string,fixed?:Set<number>) {
  const next=parseFloat(gap),original=parseFloat(from)
  const edges:ButtonPair[]=[]
  let worst=0
  for (const [a,b,d,minimum] of pairs) {
    const remaining=(minimum ?? original+d)-next
    if (remaining<=0) continue
    edges.push([a,b,remaining])
    worst=Math.max(worst,remaining)
  }
  const probe=choices.find(value=>2*(parseFloat(value)-parseFloat(actual))>=worst)
  if (edges.length && probe) return sharedButtons(slots,edges,actual,probe,choices,fixed)
}

function buttonActions(rows:Row[],m:Measurement,targets:AuditTargets,spacing:(string|null)[],pairs:Map<string,CrowdedPair[]>) {
  const containers=new Map(m.nodes.filter(n=>n.gapFlow).map(n=>[n.gapFlow!.path,n.gapFlow!]))
  const buttons=new Map<string,Node[]>()
  for (const n of m.nodes) if (n.tapBox && n.tag==='button') {
    const path=n.tapBox.path, owner=path.slice(0,path.lastIndexOf(' > '))
    const group=buttons.get(owner) ?? []
    group.push(n)
    buttons.set(owner,group)
  }
  // 旧稿只记录无更宽档位的组。新组排在它们之后，保留原行号和跨画面的勾选。
  const owners=rows.map((row,buttonFor)=>({row,buttonFor,wider:!!wider(row).length}))
  owners.sort((a,b)=>Number(a.wider)-Number(b.wider)).forEach(({row,buttonFor})=>{
    if (!row.gapAxis) return
    const path=row.locations[0].path, flow=containers.get(path), children=buttons.get(path)
    if (!flow || !children || children.length<2) return
    const horizontal=(row.gapAxis==='column-gap')!==flow.vertical
    const properties=horizontal?['padding-left','padding-right']:['padding-top','padding-bottom']
    const groups=new Map<string,Node[]>()
    for (const node of children) {
      const actual=actualPx(node.style[properties[0]])
      if (!actual || node.style[properties[1]]!==actual) continue
      // 已有偏差由原验收组修正，不能再生成一份重叠的补丁。
      if (parseFloat(actual)!==0 && !spacing.some(v=>v && same(v,actual))) continue
      const group=groups.get(actual) ?? []
      group.push(node)
      groups.set(actual,group)
    }
    for (const [actual,group] of groups) {
      if (group.length<2) continue
      const choices=spacing.filter((v):v is string=>!!v && !same(v,actual) && parseFloat(v)>parseFloat(actual) &&
        parseFloat(v)-parseFloat(actual)<=limits[properties[0]]).sort((a,b)=>parseFloat(a)-parseFloat(b))
      if (!choices.length) continue
      const locations=group.map(n=>({...issueLocation(m,n,n.rect),path:n.tapBox!.path}))
      const {slots,edges}=affectedButtons(locations,pairs.get(gapKey(path,row.gapAxis)))
      const action:Row={status:'match',buttonFor,label:horizontal?'按钮内边距（左右）':'按钮内边距（上下）',
        actual,expected:row.expected,count:group.length,choices,locations,
        buttonMain:slots,...(edges.length?{buttonPairs:edges}:{})}
      targets.set(action,group.map(node=>({node,properties})))
      rows.push(action)
    }
  })
}
