// 微调以“属性补丁”表达：模型只能提议改哪个元素的哪个属性，文字、图片和结构不在它的可写范围内。
import type { Measurement } from './measure.ts'

export type Change = { ref: string; property: string; value: string; reason: string }
export type ResolvedChange = Change & { selector: string; from: string; label: string; region: string }

export type Direction = {
  id: string
  title: string
  /** 给模型的意图说明。 */
  intent: string
  properties: string[]
  /** 数值属性单次允许变化的最大像素数。 */
  maxDelta: Record<string, number>
}

const SPACING = ['padding-top', 'padding-right', 'padding-bottom', 'padding-left', 'margin-top', 'margin-right', 'margin-bottom', 'margin-left', 'row-gap', 'column-gap']
const spacingDelta = (n: number) => Object.fromEntries(SPACING.map((p) => [p, n]))

export const DIRECTIONS: Direction[] = [
  {
    id: 'type', title: '排版与留白', intent: '只调字号、字重、行高、字距和间距，改善辅助文字的阅读和主次关系。保持配色、边框和阴影。',
    properties: ['font-size', 'font-weight', 'line-height', 'letter-spacing', ...SPACING],
    maxDelta: { 'font-size': 2, 'line-height': 6, 'letter-spacing': 1, ...spacingDelta(4) },
  },
  {
    id: 'color', title: '颜色与对比', intent: '只调文字、背景和选中态的颜色层次，保持品牌色相。不动任何尺寸和排版。',
    properties: ['color', 'background-color', 'border-top-color'], maxDelta: {},
  },
  {
    id: 'surface', title: '卡片与边界', intent: '只调圆角、细边框颜色和阴影，让层次清楚而不厚重。不动文字、配色和布局。',
    properties: ['border-radius', 'border-color', 'box-shadow'], maxDelta: { 'border-radius': 6 },
  },
]

const COLOR = String.raw`(?:#[0-9a-f]{3,8}|(?:rgb|hsl|oklch|oklab)a?\([\d.,%\s/deg-]+\)|transparent)`
const LENGTH = String.raw`-?\d*\.?\d+(?:px)?`
const VALUE: [RegExp, RegExp][] = [
  [/color$/, new RegExp(`^${COLOR}$`, 'i')],
  [/^font-weight$/, /^[1-9]00$/],
  [/^box-shadow$/, new RegExp(String.raw`^(?:none|(?:inset\s+)?(?:${LENGTH}\s+){2,4}${COLOR}(?:\s*,\s*(?:inset\s+)?(?:${LENGTH}\s+){2,4}${COLOR})*)$`, 'i')],
  [/.*/, /^-?\d*\.?\d+px$/],
]

const EXPAND: Record<string, string> = { 'border-radius': 'border-top-left-radius', 'border-color': 'border-top-color' }
export const currentValue = (style: Record<string, string>, property: string) => style[EXPAND[property] ?? property] ?? ''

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
  for (const c of changes) {
    const reject = (why: string) => rejected.push({ ...c, why })
    const node = base.nodes.find((n) => n.ref === c.ref)
    if (!node) { reject('元素不存在'); continue }
    if (locked(node.selector)) { reject('元素已锁定'); continue }
    if (!direction.properties.includes(c.property)) { reject(`方向“${direction.title}”不允许改 ${c.property}`); continue }
    if (!VALUE.find(([p]) => p.test(c.property))![1].test(c.value)) { reject(`值不合法：${c.value}`); continue }
    const key = `${c.ref}|${c.property}`
    if (seen.has(key)) { reject('同一属性重复修改'); continue }
    const from = currentValue(node.style, c.property)
    const max = direction.maxDelta[c.property]
    if (max !== undefined) {
      // line-height: normal 没有像素值，按字号的 1.2 倍估算；其余 normal 等价于 0。
      const before = Number.parseFloat(from) || (c.property === 'line-height' ? Number.parseFloat(node.style['font-size']!) * 1.2 : 0)
      const delta = Math.abs(Number.parseFloat(c.value) - before)
      if (delta > max + 0.05) { reject(`变化 ${delta.toFixed(1)}px 超过上限 ${max}px`); continue }
    }
    if (from === c.value) { reject('与原值相同'); continue }
    seen.add(key)
    accepted.push({ ...c, selector: node.selector, from, label: node.text || node.tag, region: node.region })
  }
  return { accepted, rejected }
}

export function toCss(changes: ResolvedChange[]): string {
  const by = new Map<string, string[]>()
  for (const c of changes) by.set(c.selector, [...(by.get(c.selector) ?? []), `  ${c.property}: ${c.value} !important;`])
  return [...by].map(([s, lines]) => `${s} {\n${lines.join('\n')}\n}`).join('\n')
}

/** 按顺序叠加多组改动：同一元素同一属性以后者为准，原值取最早一次。 */
export function mergeChanges(...groups: ResolvedChange[][]): ResolvedChange[] {
  const out = new Map<string, ResolvedChange>()
  for (const c of groups.flat()) {
    const key = `${c.selector}|${c.property}`, first = out.get(key)
    out.set(key, first ? { ...c, from: first.from } : c)
  }
  return [...out.values()]
}
