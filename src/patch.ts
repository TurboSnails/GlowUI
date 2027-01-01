// 微调以“属性补丁”表达：模型只能提议改哪个元素的哪个属性，文字、图片和结构不在它的可写范围内。
import type { Measurement, Node, PageTheme } from './measure.ts'

export type Change = { ref: string; property: string; value: string; reason: string }
export type ThemeColors = {light:string;dark:string;source?:PageTheme['source']}
/** selectors 是这条改动覆盖的全部同类元素。 */
/** strong：页面自带更强的 !important，导出时也要抬高优先级才会生效。 */
/** kind、state：元素自身与上层的标签和类名、选中等状态，用来在源码和其他页面里找到同一个组件。 */
export type ResolvedChange = Change & { selectors: string[]; from: string; label: string; region: string; themes?: ThemeColors; strong?: boolean; kind?: string; state?: string; col?: number; /** 只改内容是它的那几个。 */ is?: string }

/** value 保留主画面实测目标，交付给开发者时列出两种配色。 */
export function changeTarget({themes,value}:ResolvedChange) {
  if (!themes) return value
  const mode=themes.source==='class'?'html.dark / html.light':themes.source?'html 的 '+themes.source:'prefers-color-scheme'
  return '浅色 '+themes.light+' / 深色 '+themes.dark+'（'+mode+'）'
}

// 改动清单只公开目标颜色和主题来源，不传元素路径。旧版理由里附加的两档值已在目标栏展示。
export function displayChange({label,property,from,value,reason,themes}:ResolvedChange) {
  const item={label,property,from,value,reason}
  if (!themes) return item
  const {light,dark,source}=themes
  const suffix='（浅色 '+light+'，深色 '+dark+'）'
  if (reason?.endsWith(suffix)) item.reason=reason.slice(0,-suffix.length)
  return {...item,themes:{light,dark,source}}
}

/** 同类元素：结构路径、样式、状态和锁定情况都相同。列表里的每一行只需要改一次，首屏外的行也会一起变。 */
export function groupNodes(m: Measurement, locked: (selector: string) => boolean): Node[][] {
  const by = new Map<string, Node[]>()
  for (const n of m.nodes) {
    const key = [n.kind, JSON.stringify(n.style), n.state, locked(n.selector), n.text !== ''].join('|'), g = by.get(key)
    g ? g.push(n) : by.set(key, [n])
  }
  return [...by.values()]
}

export type Direction = {
  id: string
  title: string
  /** 给模型的意图说明。 */
  intent: string
  properties: string[]
  /** 数值属性单次允许变化的最大幅度；字重无单位，其余为像素。 */
  maxDelta: Record<string, number>
  /** 不限于小步微调：允许明显改变观感。 */
  bold?: boolean
}

const SPACING = ['padding-top', 'padding-right', 'padding-bottom', 'padding-left', 'margin-top', 'margin-right', 'margin-bottom', 'margin-left', 'row-gap', 'column-gap']
/** 上限的单位。 */
export const unit = (property: string) => (property === 'font-weight' ? '' : 'px')
const spacingDelta = (n: number) => Object.fromEntries(SPACING.map((p) => [p, n]))

/** 不动结构就能调的排布。 */
const LAYOUT = ['text-align', 'justify-content', 'align-items', 'max-width', 'min-height', 'font-variant-numeric']
const EDGES = ['top', 'right', 'bottom', 'left']
export const DIRECTIONS: Direction[] = [
  {
    id: 'type', title: '排版与留白', intent: '只调字号、字重、行高、字距和间距，改善辅助文字的阅读和主次关系。保持配色、边框和阴影。',
    properties: ['font-size', 'font-weight', 'line-height', 'letter-spacing', ...SPACING],
    maxDelta: { 'font-size': 2, 'font-weight': 200, 'line-height': 6, 'letter-spacing': 1, ...spacingDelta(4) },
  },
  {
    id: 'color', title: '颜色与对比', intent: '只调文字、背景和选中态的颜色层次，保持品牌色相。不动任何尺寸和排版。',
    properties: ['color', 'background-color', 'border-color'], maxDelta: {},
  },
  {
    id: 'surface', title: '卡片与边界', intent: '只调圆角、细边框颜色和阴影，让层次清楚而不厚重。不动文字、配色和布局。',
    properties: ['border-radius', 'border-color', 'box-shadow'], maxDelta: { 'border-radius': 6 },
  },
  {
    id: 'overall', title: '整体优化', bold: true, intent: '综合调整字号、字重、行高、间距、颜色、圆角、边框颜色和阴影，让主次分明、节奏统一、易读。',
    properties: ['font-size', 'font-weight', 'line-height', 'letter-spacing', ...SPACING, 'color', 'background-color', 'border-color', ...EDGES.map((k) => `border-${k}-color`), ...EDGES.map((k) => `border-${k}-width`), 'border-radius', 'box-shadow', ...LAYOUT],
    maxDelta: { ...Object.fromEntries(EDGES.map((k) => [`border-${k}-width`, 4])), 'font-size': 16, 'font-weight': 300, 'line-height': 24, 'letter-spacing': 2, ...spacingDelta(24), 'border-radius': 16 },
  },
]

const COLOR = String.raw`(?:#[0-9a-f]{3,8}|(?:rgb|hsl|oklch|oklab)a?\([\d.,%\s/deg-]+\)|transparent)`
const LENGTH = String.raw`-?\d*\.?\d+(?:px)?`
// 颜色写在前面（浏览器输出的格式）或后面都合法，inset 可在首尾。
const OFFSET = String.raw`${LENGTH}(?:\s+${LENGTH}){1,3}`
const SHADOW = String.raw`(?:(?:inset\s+)?(?:${OFFSET}\s+${COLOR}|${COLOR}\s+${OFFSET})(?:\s+inset)?)`
const VALUE: [RegExp, RegExp][] = [
  [/color$/, new RegExp(`^${COLOR}$`, 'i')],
  [/^font-weight$/, /^[1-9]00$/],
  [/^box-shadow$/, new RegExp(String.raw`^(?:none|${SHADOW}(?:\s*,\s*${SHADOW})*)$`, 'i')],
  [/^font-variant-numeric$/, /^(?:normal|tabular-nums)$/],
  [/^text-align$/, /^(?:left|center|right|start|end)$/],
  [/^(?:justify-content|align-items)$/, /^(?:flex-start|flex-end|start|end|center|space-between|stretch|baseline)$/],
  [/^max-width$/, /^(?:none|\d+px)$/],
  [/^margin-(?:left|right)$/, /^(?:auto|-?\d*\.?\d+px)$/],
  [/^border-.*-radius$/, /^\d*\.?\d+px$/],
  [/.*/, /^-?\d*\.?\d+px$/],
]

export const RADIUS_PROPERTIES=['border-top-left-radius','border-top-right-radius','border-bottom-right-radius','border-bottom-left-radius']
const corners = (style: Record<string, string>) => RADIUS_PROPERTIES.map(k=>style[k] ?? '0px')

// 已保存的整体圆角补丁使用单值或四值。按 CSS 左上起顺时针顺序映射到各角。
export function radiusValues(value:string) {
  const [a,b=a,c=a,d=b]=value.trim().split(/\s+/)
  return [a,b,c,d]
}
/** 真正画出来的边，宽度为 0 的不算。 */
const borderColors = (style: Record<string, string>) => [...new Set(EDGES.filter((k) => Number.parseFloat(style[`border-${k}-width`] ?? '0') > 0).map((k) => style[`border-${k}-color`]!))]

export function currentValue(style: Record<string, string>, property: string): string {
  if (property === 'border-radius') { const c = corners(style); return new Set(c).size === 1 ? c[0]! : c.join(' ') }
  if (property === 'border-color') return borderColors(style).join(' ')
  return style[property] ?? ''
}

/** 模型自己承认没做到的要求。 */
export const parseUnmet = (text: string): string[] => { try { const j = JSON.parse(text.match(/```(?:json)?\s*([\s\S]*?)```/)?.[1] ?? text.match(/\{[\s\S]*\}/)?.[0] ?? '{}'); return Array.isArray(j.unmet) ? j.unmet.map(String).filter(Boolean).slice(0, 8) : [] } catch { return [] } }

export function parseChanges(text: string): Change[] {
  const body = text.match(/```(?:json)?\s*([\s\S]*?)```/)?.[1] ?? text.match(/\{[\s\S]*\}/)?.[0]
  if (!body) throw new Error('回答里没有 JSON')
  const list = JSON.parse(body).changes
  if (!Array.isArray(list)) throw new Error('JSON 缺少 changes 数组')
  return list.map((c: any) => ({ ref: String(c.ref), property: String(c.property), value: String(c.value).trim(), reason: String(c.reason ?? '') }))
}

/** 逐条校验。越界的改动连同原因退回，不静默修正。 */
export function resolveChanges(base: Measurement, direction: Direction, changes: Change[], locked: (selector: string) => boolean = () => false) {
  const accepted: ResolvedChange[] = []
  const rejected: (Change & { why: string })[] = []
  const seen = new Set<string>()
  const groups = groupNodes(base, locked)
  // 先处理改全部同类的，再处理只改某一列的，最后是只改某种内容的，后者覆盖前者。
  const narrow = (c: Change) => (c.ref.includes('=') ? 2 : c.ref.endsWith('@col') ? 1 : 0)
  for (const c of [...changes].sort((a, b) => narrow(a) - narrow(b))) {
    const reject = (why: string) => rejected.push({ ...c, why })
    const [, ref = '', at, said] = c.ref.match(/^(\w+)(@col)?(?:=([\s\S]+))?$/) ?? [], column = Boolean(at), is = said?.replace(/\s+/g, ' ').trim(), node = base.nodes.find((n) => n.ref === ref)
    if (!node) { reject('元素不存在'); continue }
    if (locked(node.selector)) { reject('元素已锁定'); continue }
    if (!direction.properties.includes(c.property)) { reject(`方向“${direction.title}”不允许改 ${c.property}`); continue }
    if (!VALUE.find(([p]) => p.test(c.property))![1].test(c.value)) { reject(`值不合法：${c.value}`); continue }
    if (column && !node.col) { reject('不是表格单元格，不能按列改'); continue }
    if (c.value === 'auto' && !direction.bold) { reject(`值不合法：${c.value}`); continue }
    const group = groups.find((g) => g.includes(node))!.filter((n) => (!column || n.col === node.col) && (!is || n.about === is))
    if (!group.length) { reject(`同类里没有内容是“${is}”的`); continue }
    const key = `${group[0]!.ref}${column ? `@${node.col}` : ''}${is ? `=${is}` : ''}|${c.property}`
    if (seen.has(key)) { reject('同一属性重复修改'); continue }
    const from = currentValue(node.style, c.property)
    let value = c.value
    if (c.property === 'border-color' && borderColors(node.style).length !== 1) { reject(from ? '各边颜色不同，不能整体改' : '元素没有边框'); continue }
    if (c.property === 'border-radius' && from.includes('%')) { reject('百分比圆角不能按像素改'); continue }
    if (c.property === 'border-radius' && corners(node.style).some(v=>v.includes(' '))) { reject('椭圆圆角不能按单一半径改'); continue }
    if (from === 'auto' && !direction.bold) { reject('自动外边距决定了元素的位置，小步微调不动它'); continue }
    const max = direction.maxDelta[c.property]
    if (max !== undefined) {
      // line-height: normal 没有像素值，按字号的 1.2 倍估算；其余 normal 等价于 0。
      const before = (c.property === 'border-radius' ? Math.max(...corners(node.style).map(Number.parseFloat)) : Number.parseFloat(from)) || (c.property === 'line-height' ? Number.parseFloat(node.style['font-size']!) * 1.2 : 0)
      const delta = Math.abs(Number.parseFloat(c.value) - before)
      if (delta > max + 0.05) { const u = unit(c.property); reject(`变化 ${Number(delta.toFixed(1))}${u} 超过上限 ${max}${u}`); continue }
    }
    // 只有部分角是圆角时，保持直角不变。
    if (c.property === 'border-radius' && from.includes(' ')) value = corners(node.style).map((x) => (Number.parseFloat(x) ? c.value : '0px')).join(' ')
    if (from === value) { reject('与原值相同'); continue }
    seen.add(key)
    accepted.push({ ...c, ref, value, selectors: group.map((n) => n.selector), from, label: (is ? `内容是“${is}”的 ${group[0]!.tag}` : node.text || node.tag) + (column ? ` 所在的第 ${node.col} 列` : '') + (group.length > 1 ? ` 等 ${group.length} 处同类` : ''), region: node.region, kind: node.kind, ...(node.state ? { state: node.state } : {}), ...(column ? { col: node.col! } : {}), ...(is ? { is } : {}) })
  }
  return { accepted, rejected }
}

/** 相当于 6 个 id 的优先级，不影响匹配范围。 */
export const BOOST = ':not(#_#_#_#_#_#_)'
/** boost 只用于预览：抬高优先级，压过页面自带的 !important。导出的 CSS 保持干净。 */
export function toCss(changes: ResolvedChange[], boost = false): string {
  const by = new Map<string, string[]>(), dark = new Map<string, string[]>()
  for (const c of changes) {
    const selectors = c.selectors.map((s) => (boost || c.strong ? `${s}${BOOST}` : s))
    // 只从白名单生成固定选择器，给组里的每个目标加前缀，避免逗号后面的元素脱离主题。
    if (c.themes?.source) {
      for (const mode of ['light','dark'] as const) {
        const attr=c.themes.source==='data-theme'?'data-theme':'data-bs-theme'
        const root=c.themes.source==='class'?(mode==='light'?':root:not(.dark)':':root.dark'):`:root[${attr}="${mode}"]`
        const key=selectors.map(s=>root+' '+s).join(',\n')
        by.set(key,[...(by.get(key) ?? []), `  color: ${c.themes[mode]} !important;`])
      }
      continue
    }
    const k = selectors.join(',\n')
    by.set(k, [...(by.get(k) ?? []), `  ${c.property}: ${c.themes?.light ?? c.value} !important;`])
    if (c.themes) dark.set(k,[...(dark.get(k) ?? []), `  ${c.property}: ${c.themes.dark} !important;`])
  }
  const rules=(groups:typeof by)=>[...groups].map(([s, lines]) => `${s} {\n${lines.join('\n')}\n}`).join('\n')
  return rules(by)+(dark.size?'\n@media (prefers-color-scheme: dark) {\n'+rules(dark)+'\n}':'')
}

// 一组元素拆开后，第一项可能已经不在组里。沿用能对应的原标签，避免继续显示旧数量。
function subset(c: ResolvedChange, selectors: string[], previous?: ResolvedChange): ResolvedChange {
  if (selectors.length === c.selectors.length) return c
  let label = c.label
  if (selectors[0] !== c.selectors[0] && !c.is) {
    label = previous && previous.selectors[0] === selectors[0] && !previous.col && !previous.is && !c.col
      ? previous.label : c.col ? `第 ${c.col} 列` : c.kind?.split('>').at(-1)?.split('.')[0] || '元素'
  }
  label = label.replace(/ 等 \d+ 处同类$/, '') + (selectors.length > 1 ? ` 等 ${selectors.length} 处同类` : '')
  return { ...c, selectors, label }
}

// 只有单角与整体写法落在同一元素时才拆开，其他元素继续使用原来的简写和分组。
function expandOverlappingRadii(changes:ResolvedChange[]) {
  const separate=new Set(changes.filter(c=>RADIUS_PROPERTIES.includes(c.property)).flatMap(c=>c.selectors))
  if (!separate.size) return changes
  return changes.flatMap(change=>{
    if (change.property!=='border-radius') return [change]
    const selected=change.selectors.filter(s=>separate.has(s))
    if (!selected.length) return [change]
    const other=change.selectors.filter(s=>!separate.has(s))
    const part=subset(change,selected)
    const before=radiusValues(change.from),after=radiusValues(change.value)
    const expanded=RADIUS_PROPERTIES.map((property,i)=>({...part,property,from:before[i],value:after[i]}))
    return other.length?[subset(change,other),...expanded]:expanded
  })
}

/** 同一元素同一属性以后者为准。后续微调可能把原值不同的元素并成一组，必须逐个保留最早原值。 */
export function mergeChanges(...groups: ResolvedChange[][]): ResolvedChange[] {
  let out: ResolvedChange[] = []
  for (const c of expandOverlappingRadii(groups.flat())) {
    const mine = new Set(c.selectors), origins = new Map<string, ResolvedChange>()
    out = out.flatMap(x => {
      if (x.property !== c.property || !x.selectors.some(s => mine.has(s))) return [x]
      for (const s of x.selectors) if (mine.has(s)) origins.set(s, x)
      const left = x.selectors.filter(s => !mine.has(s))
      return left.length ? [subset(x, left)] : []
    })
    if (!origins.size) { out.push(c); continue }
    const byFrom = new Map<string, string[]>()
    for (const s of c.selectors) {
      const from = origins.get(s)?.from ?? c.from
      if (!byFrom.has(from)) byFrom.set(from, [])
      byFrom.get(from)!.push(s)
    }
    for (const [from, selectors] of byFrom) out.push({ ...subset(c, selectors, origins.get(selectors[0]!)), from })
  }
  // 拆开简写后，不要把未变化的直角写进预览，另存时也无需再将其判为无效改动。
  return out.filter(c=>!RADIUS_PROPERTIES.includes(c.property) || c.from!==c.value)
}
