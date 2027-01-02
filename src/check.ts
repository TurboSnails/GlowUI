// 硬性检查：对比原版与候选的渲染测量。fail 直接淘汰，warn 交人确认。
import { colorMath } from './color-math.ts'
import { optionExamples, type OptionDiff } from './select-options.ts'
import type { Measurement, Node, Rect } from './measure.ts'
import { currentValue, type ResolvedChange } from './patch.ts'

export const locationLabels = {tabFrom:'上一步焦点',tabTo:'下一步焦点',described:'原控件',hint:'原说明',errorHint:'原错误提示',groupHint:'原分组标题',formLabel:'表单标签',labelTarget:'关联控件',imageA:'图片 A',imageB:'图片 B',panelA:'标题 A',panelB:'标题 B',radioA:'选项 A',radioB:'选项 B',opener:'改动按钮',sameOverlay:'同目标按钮',target:'被挡控件',blocker:'拦截元素',ignored:'待查控件',ancestor:'外层元素',surface:'控件范围',hit:'命中区域'} as const

/** 位置框使用截图宽高的百分比，原点在左上角。 */
type Annotation = 'tabFrom'|'tabTo'|'described'|'hint'|'errorHint'|'groupHint'|'formLabel'|'labelTarget'|'imageA'|'imageB'|'panelA'|'panelB'|'radioA'|'radioB'|'opener'|'sameOverlay'
export function secondaryAnnotation(annotation?:Annotation) {
  return annotation!==undefined && !['tabFrom','described','formLabel','radioA','imageA','panelA','opener'].includes(annotation)
}
export type IssueLocation = {
  path: string; box?: Rect
  /** 阅读检查中，同一元素在本次原字号截图上的坐标。 */
  normalBox?: Rect
  /** 缺名按钮在当前主文档所有原生按钮中的序号，从 1 开始。 */
  buttonOrdinal?:number
  /** 实际按 Tab 的次数。回跳两端都保留步数，便于逐键复查。 */
  tabStep?:number
  /** 内容消失时，标回原字号或上次检查的截图。 */
  source?: 'normal' | 'previous'
  /** 同批次中仍有该操作的尺寸。 */
  neighbor?: string
  pointer?: Exclude<keyof typeof locationLabels, Annotation>
  annotation?: Annotation
}
type Dimensions = { width:number; height:number }
export type HitArea = { kind:'child'|'edge'; center:boolean; target:Dimensions; hit:Dimensions }
export type ColorUse = { background:string; minimum:number; ratio:number; location:IssueLocation }
export type ColorSample = {
  inkTextKey?:string
  text:string; background:string; ratio:number; minimum:number; suggestion?:{text:string;ratio:number}
  shared?:{uses:ColorUse[]; total:number; common?:string; incompatible:boolean}
}
export type Finding = { colorSample?:ColorSample; rule: string; level: 'fail' | 'warn'; message: string; testHint?:string; locations?: IssueLocation[]; options?:OptionDiff; hitArea?:HitArea; ordinal?:number
  /** 阅读复查按同一对控件、同一种距离比较。24 对应中心距，12 对应中心到边缘。 */
  gapRisk?: {path:string;axis:string;minimum:number;shortfall?:number}
  shift?: {count:number;maximum:number;limit:number}
  targetSpacing?: {distance:number;limit:12|24;previous?:number}
}
export function fitVerdict(findings: Finding[], original = false) {
  if (findings.some(f => f.rule === 'too-wide' || f.rule === 'unstable_page')) return '无法判断'
  if (findings.some(f => f.level === 'fail')) return '不通过'
  return original && findings.length ? '待确认' : '通过'
}
/** 终端、导出和跨屏摘要无法显示定位框，给出元素路径。 */
export function findingText(f: Finding, examples=true): string {
  const paths = f.locations?.filter(p => p.path).map(p => (p.annotation ? locationLabels[p.annotation]+' ' : p.pointer === 'target' ? '控件 ' : p.pointer ? locationLabels[p.pointer]+' ' : '') + p.path)
  const message=paths?.length ? f.message + '（' + paths.join('、') + '）' : f.message
  if (!examples || !f.options) return message
  return message+'。'+optionExamples(f.options).map(e=>e.label+' '+e.where).join('，')
}

export type CheckOptions = { maxShift: number; maxHeightChange: number }
export const DEFAULT_CHECK: CheckOptions = { maxShift: 12, maxHeightChange: 24 }

const texts = (m: Measurement) => m.nodes.filter((n) => n.text)
const images = (m: Measurement) => m.nodes.filter((n) => n.image)
const norm = (s: string) => s.replace(/\s+/g, '')
/** 两个方向都压住多少像素，取较小值。 */
const overlap = (a: Rect, b: Rect) => Math.min(Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y))

const {light,ratio} = colorMath()
export function luminance(color: string): number | null {
  const m = color.match(/^rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?\)$/)
  if (!m || (m[4] !== undefined && Number(m[4]) < 1)) return null
  return light([Number(m[1]),Number(m[2]),Number(m[3])])
}
export function minimumContrast(node: Node) {
  const size = Number.parseFloat(node.style['font-size'])
  return size >= 24 || (size >= 18.66 && Number(node.style['font-weight']) >= 700) ? 3 : 4.5
}
export function contrast(node: Node): number | null {
  if (!node.backdrop) return null
  const a = luminance(node.style['color']!), b = luminance(node.backdrop)
  return a === null || b === null ? null : ratio(a,b)
}

/** 会影响该元素外观的样式。没有文字就不看字体，没有边框就不看边框色，避免继承值造成误报。 */
function visibleStyle(n: Node): Record<string, string> {
  return Object.fromEntries(Object.entries(n.style).filter(([p]) => {
    if (/^(font-|line-height|letter-spacing)/.test(p)) return n.text !== ''
    if (p === 'color') return n.text !== '' || n.usesColor
    // 布局属性的结果就是位置，由位移检查负责；继承下来的 text-align 不代表外观变了。
    if (/^(text-align|justify-content|align-items|max-width|min-height)$/.test(p)) return false
    const side = p.match(/^border-(top|right|bottom|left)-color$/)?.[1]
    return !side || Number.parseFloat(n.style[`border-${side}-width`]!) > 0
  }))
}
export const styleDiff = (a: Node, b: Node): string[] => { const x = visibleStyle(a), y = visibleStyle(b); return [...new Set([...Object.keys(x), ...Object.keys(y)])].filter((p) => x[p] !== y[p]) }

/** 把两次渲染的元素一一对应。数量不同时按标签、文字和图片做最长公共子序列，不靠下标硬配。 */
export function align(base: Measurement, next: Measurement): Map<Node, Node> {
  const a = base.nodes, b = next.nodes, key = (n: Node) => `${n.tag}|${norm(n.text)}|${n.image}`
  if (a.length === b.length && a.every((n, i) => n.tag === b[i]!.tag)) return new Map(a.map((n, i) => [n, b[i]!]))
  const ka = a.map(key), kb = b.map(key), w = b.length + 1, t = new Uint32Array((a.length + 1) * w)
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) t[i * w + j] = ka[i] === kb[j] ? t[(i + 1) * w + j + 1]! + 1 : Math.max(t[(i + 1) * w + j]!, t[i * w + j + 1]!)
  const out = new Map<Node, Node>()
  for (let i = 0, j = 0; i < a.length && j < b.length;) {
    if (ka[i] === kb[j]) out.set(a[i++]!, b[j++]!)
    else t[(i + 1) * w + j]! >= t[i * w + j + 1]! ? i++ : j++
  }
  return out
}

/** 受保护的元素（锁定的，或允许范围之外的）最终外观必须不变，不论改动是直接写的还是从父元素继承来的。 */
export function guard(base: Measurement, next: Measurement, isProtected: (n: Node) => boolean, rule: 'locked-changed' | 'out-of-scope'): Finding[] {
  const pairs = align(base, next), who = rule === 'locked-changed' ? '锁定的' : '范围外的', out: Finding[] = [], lost: Node[] = []
  for (const n of base.nodes) {
    if (!isProtected(n)) continue
    const m = pairs.get(n)
    if (!m) { lost.push(n); continue }
    const props = styleDiff(n, m)
    if (props.length) out.push({ rule, level: 'fail', message: `${who}“${n.text || n.selector}”外观变化：${props.join('、')}` })
  }
  if (lost.length) out.push({ rule, level: lost.some((n) => n.text || n.image) ? 'fail' : 'warn', message: `${lost.length} 个${who}元素对应不上，例如 ${lost[0]!.text || lost[0]!.selector}` })
  return out
}

/** 整页重写没有逐条白名单，只能事后看有没有动到本次方向之外的属性。 */
export function offDirection(base: Measurement, next: Measurement, allowed: string[]): Finding[] {
  const ok = (p: string) => allowed.includes(p) || (/^border-.*-radius$/.test(p) && allowed.includes('border-radius')) || (/^border-.*-color$/.test(p) && allowed.includes('border-color'))
  const hit = [...align(base, next)].map(([a, b]) => ({ a, props: styleDiff(a, b).filter((p) => !ok(p)) })).filter((x) => x.props.length)
  return hit.length ? [{ rule: 'off-direction', level: 'warn', message: `${hit.length} 个元素改了本次方向之外的属性，例如“${hit[0]!.a.text || hit[0]!.a.selector}”的 ${hit[0]!.props.join('、')}` }] : []
}

/** 只给读屏软件的文字藏在 1px 的盒子里，不算裁切。 */
export const cutOff = (n: Node) => (n.rect.w <= 2 || n.rect.h <= 2 ? 0 : n.clipped)

/** 正文滚动时会从固定的弹窗下面经过，滚开就能看到，不算重叠。顶部固定栏压住开头的内容滚不出来，仍然算。 */
function scrollsClear(m: Measurement, a: Node, b: Node): boolean {
  if (a.pinned === b.pinned) return false
  const p = (a.pinned ? a : b).shownText!, t = (a.pinned ? b : a).shownText!
  const up = p.y - m.top > m.height * 0.3 && m.scrollHeight - m.height - m.top >= t.y + t.h - p.y
  return up || m.top >= p.y + p.h - t.y
}

/** 画面高度内有多大比例的文字伸到了右边界之外。 */
export function offRight(m: Measurement): number {
  const list = m.nodes.filter((n) => n.text && n.rect.w > 2 && n.rect.h > 2 && n.rect.y - m.top < m.height && n.rect.y + n.rect.h > m.top && n.rect.x + n.rect.w > 0)
  return list.length < 5 ? 0 : list.filter((n) => n.rect.x + n.rect.w > m.width + 4).length / list.length
}

/** 整体布局装不进画面。个别表格、图表比画面宽很常见，不算。 */
export function misfit(m: Measurement): boolean {
  if (offRight(m) > 0.3) return true
  if (m.scrollWidth <= m.width * 1.25) return false
  return m.nodes.filter((n) => n.seen && /^(div|main|section|article|header|footer|nav|aside|ul|form)$/.test(n.tag) && n.rect.y - m.top < m.height && n.rect.y + n.rect.h > m.top && n.rect.x < m.width && n.rect.x + n.rect.w > m.width * 1.1).length >= 5
}

export function overlapPairs(m: Measurement, list: (Node | undefined)[]): Set<string> {
  const out = new Set<string>()
  for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
    const a = list[i]?.shownText, b = list[j]?.shownText
    if (a && b && overlap(a, b) > 1 && !scrollsClear(m, list[i]!, list[j]!)) out.add(`${i}|${j}`)
  }
  return out
}

export function issueLocation(m: Measurement, n: Node, r = n.shownText ?? n.rect): IssueLocation {
  const x = Math.max(0, r.x), y = Math.max(0, r.y - m.top)
  const w = Math.min(m.width, r.x + r.w) - x, h = Math.min(m.height, r.y + r.h - m.top) - y
  const result: IssueLocation = { path: n.selector }
  if (n.seen && w > 0 && h > 0) result.box = { x: 100 * x / m.width, y: 100 * y / m.height, w: 100 * w / m.width, h: 100 * h / m.height }
  return result
}

/** 标出右缘与页面宽度一致的元素，优先显示当前屏。仅是复查线索，不能断定该元素导致溢出。 */
export function overflowFinding(m: Measurement, level: Finding['level'] = 'fail'): Finding {
  const locations = m.nodes.filter(n => n.seen && n.rect.w > 0 && Math.abs(n.rect.x + n.rect.w - m.scrollWidth) <= 0.5)
    .map(n => issueLocation(m, n, n.rect)).sort((a,b) => Number(!!b.box) - Number(!!a.box)).slice(0, 3)
  return { rule: 'overflow-x', level, message: overflowMessage(m), locations }
}

/** 初稿没有原版可对照，可能是有意叠放的文字，只提醒看稿者。 */
export function designOverlaps(m: Measurement): Finding[] {
  const visible = texts(m).filter((n) => n.shownText)
  return [...overlapPairs(m, visible)].map((pair) => {
    const [i, j] = pair.split('|').map(Number)
    return { rule: 'text-overlap', level: 'warn', locations: [issueLocation(m, visible[i!]!), issueLocation(m, visible[j!]!)], message: `请检查文字是否相互遮挡：“${visible[i!]!.text.slice(0, 50)}”和“${visible[j!]!.text.slice(0, 50)}”` }
  })
}

export const overflowMessage = (m: Measurement) => `横向溢出 ${m.scrollWidth - m.width}px（页面宽 ${m.scrollWidth}px，画面宽 ${m.width}px）`

/** 只看首屏：列表每行长高 1px 时，屏外元素累计位移很大是正常的，由页面高度变化提示。 */
export const onScreen = (m: Measurement, n: Node) => n.seen && n.rect.y - m.top < m.height && n.rect.y - m.top + n.rect.h > 0 && n.rect.x < m.width && n.rect.x + n.rect.w > 0

/** 同一规则命中很多次时只保留前三条，避免长页面刷屏。 */
export function condense(list: Finding[]): Finding[] {
  const n = new Map<string, number>(), key = (f: Finding) => `${f.rule}|${f.level}`
  for (const f of list) n.set(key(f), (n.get(key(f)) ?? 0) + 1)
  const seen = new Map<string, number>()
  return list.flatMap((f) => {
    const k = key(f), i = (seen.get(k) ?? 0) + 1, total = n.get(k)!
    seen.set(k, i)
    return total <= 4 || i < 3 ? [f] : i === 3 ? [{ ...f, message: `${f.message}（同类问题共 ${total} 处）` }] : []
  })
}

const sameWords=(bt:Node[],nt:Node[])=>bt.length===nt.length && bt.every((n,i)=>norm(n.text)===norm(nt[i].text))

export function shiftRect(m:Measurement,n:Node):Rect {
  return n.shiftBox ?? n.tapBox ?? {...n.rect,y:n.rect.y-m.top}
}

function shiftPixels(px:number,limit:number) {
  const rounded=Math.round(px*100)/100
  // 很小的超限也要能从数字看出来。
  return rounded>limit?rounded:px
}

function shiftFinding(base:Measurement,next:Measurement,limit:number,bt:Node[],nt:Node[],bi:Node[],ni:Node[]) {
  let count=0,maximum=limit,largest:Node|undefined,original:Node|undefined
  function compare(b:Node,n:Node) {
    if (!onScreen(base,b)) return
    const from=shiftRect(base,b),to=shiftRect(next,n)
    const d=Math.max(Math.abs(from.x-to.x),Math.abs(from.y-to.y))
    if (d>limit) count++
    if (d>maximum) {maximum=d;largest=n;original=b}
  }
  bt.forEach((b,i)=>compare(b,nt[i]))
  // 带背景图的文字已按文字序列核对过。
  if (bi.length===ni.length) bi.forEach((b,i)=>{if (!b.text) compare(b,ni[i])})
  if (!largest || !original) return
  const target=largest.structure?{...largest,selector:largest.structure}:largest
  return {rule:'layout-shift',level:'fail' as const,locations:[issueLocation(next,target)],shift:{count,maximum,limit},
    message:count+' 个元素位移超过 '+limit+'px，最大 '+shiftPixels(maximum,limit)+'px：'+(original.text || original.structure || original.selector)}
}

// 仅对同一种阅读设置的修正前后画面比较。放大文字本身造成的重排不在此处检查。
export function readingShift(before:Measurement,after:Measurement) {
  const a=texts(before),b=texts(after)
  if (sameWords(a,b)) return shiftFinding(before,after,DEFAULT_CHECK.maxShift,a,b,images(before),images(after))
}

// 预览只传数值，不回传原文或选择器。
export function shiftWarning({count,limit,maximum}:NonNullable<Finding['shift']>) {
  return count+' 个元素位移超过 '+limit+'px，最大位移 '+shiftPixels(maximum,limit)+'px。'
}

export function check(base: Measurement, next: Measurement, opt: CheckOptions = DEFAULT_CHECK): Finding[] {
  const out: Finding[] = []
  const add = (rule: string, level: Finding['level'], message: string, ...nodes: Node[]) => {
    const f: Finding = { rule, level, message }
    if (nodes.length) f.locations = nodes.map(n => issueLocation(next, n))
    out.push(f)
    return f
  }
  const bt = texts(base), nt = texts(next)
  const sameText = sameWords(bt,nt)
  if (!sameText) {
    const left = nt.map((n) => norm(n.text)), missing: string[] = []
    for (const n of bt) { const i = left.indexOf(norm(n.text)); i < 0 ? missing.push(n.text) : left.splice(i, 1) }
    if (missing.length) add('text-missing', 'fail', `缺少文字：${missing.join('、')}`)
    if (left.length) add('text-added', 'fail', `多出文字：${left.join('、')}`)
    if (!missing.length && !left.length) add('text-order', 'fail', '文字顺序变化')
  }
  const states = (m: Measurement) => m.nodes.filter((n) => n.state).map((n) => `${n.state} ${norm(n.text)}`)
  if (states(base).join('|') !== states(next).join('|')) add('state-changed', 'fail', `选中或勾选状态变化：${states(base).join('、') || '无'} → ${states(next).join('、') || '无'}`)
  const bi = images(base), ni = images(next)
  if (bi.length !== ni.length || bi.some((n, i) => n.image !== ni[i]!.image)) add('image-changed', 'fail', `图片序列变化：${bi.length} → ${ni.length}`)
  else bi.forEach((n, i) => {
    const r = ni[i]!.rect
    if (n.rect.h && r.h && Math.abs(n.rect.w / n.rect.h - r.w / r.h) > 0.03 * (n.rect.w / n.rect.h) && n.tag === 'img') add('image-ratio', 'fail', `图片比例变化：${n.selector}`)
  })
  const broken = ni.filter((n) => n.imageBroken).length
  if (broken > bi.filter((n) => n.imageBroken).length) add('image-broken', 'fail', `${broken} 张图片无法显示`)
  if (base.nodes.length !== next.nodes.length) {
    const [less, more] = base.nodes.length < next.nodes.length ? [base, next] : [next, base], count = Map.groupBy(less.nodes, (n) => n.kind + n.text)
    const odd = more.nodes.find((n) => !count.get(n.kind + n.text)?.pop())
    add('structure', 'warn', `元素数量变化：${base.nodes.length} → ${next.nodes.length}${odd ? `（${more === next ? '多了' : '少了'} ${odd.text ? `“${odd.text.slice(0, 20)}”` : odd.kind.split('>').at(-1)}）` : ''}，请确认没有多余或缺失的装饰`)
  }
  if (next.scrollWidth > Math.max(base.scrollWidth, next.width)) out.push(overflowFinding(next))
  const dh = next.scrollHeight - base.scrollHeight
  if (Math.abs(dh) > opt.maxHeightChange) add('height', 'warn', `页面高度变化 ${dh > 0 ? '+' : ''}${dh}px`)
  if (sameText) {
    const known = overlapPairs(base, bt)
    for (const p of overlapPairs(next, nt)) if (!known.has(p)) { const [i, j] = p.split('|').map(Number); add('text-overlap', 'fail', `文字重叠：“${nt[i!]!.text}”与“${nt[j!]!.text}”`, nt[i!]!, nt[j!]!) }
    bt.forEach((b, i) => {
      const n = nt[i]!
      if (b.rect.w > 2 && b.rect.h > 2 && n.clipped > b.clipped + 1) add('text-clipped', 'fail', `文字被裁切 ${n.clipped}px：“${n.text}”`, n)
      if (n.veil !== b.veil) add('veil', 'warn', `“${n.text}”的遮罩、裁剪或变形样式有变化，请确认文字仍完整可见`, n)
      const lh = (x: Node) => Number.parseFloat(x.style['line-height']!) || Number.parseFloat(x.style['font-size']!) * 1.4
      if (b.textRect && n.textRect && Math.round(n.textRect.h / lh(n)) > Math.max(1, Math.round(b.textRect.h / lh(b)))) add('text-wrap', 'warn', `新增折行：“${n.text}”`, n)
      const cb = contrast(b), cn = contrast(n)
      if (cb !== null && cn !== null) {
        const need = minimumContrast(n)
        if (cb >= need && cn < need) add('contrast-lost', 'warn', `对比度跌破 ${need}：${cb.toFixed(2)} → ${cn.toFixed(2)}：“${n.text}”`, n)
        else if (cn < need && cn < cb - 0.1) add('contrast', 'warn', `对比度下降 ${cb.toFixed(2)} → ${cn.toFixed(2)}：“${n.text}”`, n)
      }
    })
    const moved=shiftFinding(base,next,opt.maxShift,bt,nt,bi,ni)
    if (moved) out.push(moved)
  }
  return out
}

// 当前画面是否显示了这档目标值，与这一档相对原版是否有变化是两个问题。
export function matchesTheme(m:Measurement,node:Node,c:ResolvedChange,dark:boolean) {
  const pair=c.themes
  if (!pair || c.property!=='color') return false
  if (pair.source) {
    if (m.pageTheme?.source!==pair.source) return false
    dark=m.pageTheme.dark
  }
  const target=dark?pair.dark:pair.light
  if (!/^#[\da-f]{6}$/i.test(target)) return false
  return node.style.color==='rgb('+colorMath().rgb(target).join(', ')+')'
}

/** 区分真正生效的改动。没生效说明被页面样式盖住，或元素在这次加载里不存在；这些不该出现在交付清单里。 */
export function splitEffective(next: Measurement, changes: ResolvedChange[], theme?:{dark:boolean;changedColors?:ReadonlySet<string>}): { live: ResolvedChange[]; dead: ResolvedChange[] } {
  const by = new Map(next.nodes.map((n) => [n.selector, n])), live: ResolvedChange[] = [], dead: ResolvedChange[] = []
  for (const c of changes) {
    const works = (s: string) => {
      const n=by.get(s)
      if (!n) return false
      if (!c.themes || !theme) return currentValue(n.style,c.property)!==c.from
      return matchesTheme(next,n,c,theme.dark) && (!theme.changedColors || theme.changedColors.has(s))
    }
    const on = c.selectors.filter(works)
    if (on.length) live.push(on.length === c.selectors.length ? c : { ...c, selectors: on })
    if (on.length < c.selectors.length) dead.push({ ...c, selectors: c.selectors.filter((s) => !works(s)) })
  }
  return { live, dead }
}

/** 撤掉个别改动就能恢复的问题：几何越界，或把原本达标的文字改得不达标。 */
const GEOMETRY = new Set(['layout-shift', 'text-overlap', 'text-clipped', 'overflow-x', 'image-ratio'])
export const trimmable = (f: Finding) => f.rule === 'contrast-lost' || (f.level === 'fail' && GEOMETRY.has(f.rule))

/** 测量结果完全一致但像素变了：检查器看不懂的变化，不能当作通过。 */
export function unexplained(base: Measurement, next: Measurement, pixelRatio: number): Finding[] {
  const view = (m: Measurement) => JSON.stringify(m.nodes.map(({ rect, text, image, style }) => [rect, text, image, style]))
  return pixelRatio > 0 && view(base) === view(next) ? [{ rule: 'unexplained-pixels', level: 'warn', message: `画面有 ${(pixelRatio * 100).toFixed(2)}% 像素变化，但测量不到原因，请对照差异图确认` }] : []
}

/** 没列出的页面被公共组件带动后，有没有坏：缺字、重叠、裁切、溢出。样子变了是预期的，由人看图确认。 */
export const damaged = (before: Measurement, after: Measurement) => condense(check(before, after, { maxShift: Infinity, maxHeightChange: Infinity }).filter((f) => f.level === 'fail' || f.rule === 'contrast-lost')).map((f) => f.message)

/** 源码改完后的页面和设计稿差在哪里。broken：内容变了或布局坏了；diffs：外观还没对上，按元素列出目标值和现值。 */
export function mismatches(want: Measurement, got: Measurement): { broken: string[]; diffs: string[] } {
  const broken = check(want, got, { maxShift: Infinity, maxHeightChange: Infinity }).filter((f) => f.level === 'fail').map((f) => f.message)
  // 越透明，色值的差别越看不出来，按透明度折算后再比。
  const seen = (v: string) => v.replace(/rgba\(([\d.]+), ?([\d.]+), ?([\d.]+), ?([\d.]+)\)/g, (_, r, g, b, o) => `rgba(${r * o}, ${g * o}, ${b * o}, ${o})`)
  const near = (a0: string, b0: string) => {
    const a = seen(a0), b = seen(b0)
    const x = a.match(/-?[\d.]+/g) ?? [], y = b.match(/-?[\d.]+/g) ?? []
    // 字号、圆角差半个像素，颜色差 2 级，肉眼分不出。
    return a.replace(/-?[\d.]+/g, '') === b.replace(/-?[\d.]+/g, '') && x.length === y.length && x.every((v, i) => Math.abs(+v - +y[i]!) <= (/rgb/.test(a) ? (i === 3 ? 0.03 : 2) : 0.5))
  }
  const groups = new Map<string, { names: string[]; line: string }>(), moved: string[] = []
  for (const [a, b] of align(want, got)) {
    const name = a.text ? `“${a.text.slice(0, 24)}”` : `<${a.kind.split('>').at(-1)!.split('.').slice(0, 3).join('.')}>`
    // 间距和行高只影响位置，下面比的是文字和色块最终落在哪里，不比写法。
    const at = (n: Node, p: string) => (/^border-(color|radius)$/.test(p) ? currentValue(n.style, p) : n.style[p]!)
    // 四条边、四个角一起变时合成一条。
    let props = styleDiff(a, b)
    for (const [re, all] of [[/^border-\w+-color$/, 'border-color'], [/^border-\w+-\w+-radius$/, 'border-radius']] as const) if (props.filter((p) => re.test(p)).length === 4 && !/ (?=rgb|\d)/.test(at(a, all).replace(/, /g, ',') + at(b, all).replace(/, /g, ','))) props = [...props.filter((p) => !re.test(p)), all]
    for (const p of props) {
      if (/^(padding|margin|row-gap|column-gap|line-height|letter-spacing)/.test(p) || near(at(a, p), at(b, p))) continue
      const line = `${p} 应为 ${at(a, p)}，现在是 ${at(b, p)}`, key = `${a.kind}|${line}`, g = groups.get(key)
      g ? g.names.push(name) : groups.set(key, { names: [name], line })
    }
    // 没有底色、边框和图片的容器，大小变了也看不见，由里面的内容代表。
    const s = a.style, boxed = a.image !== null || s['background-color'] !== 'rgba(0, 0, 0, 0)' || s['box-shadow'] !== 'none' || currentValue(s, 'border-color') !== '' || /^(input|textarea|select)$/.test(a.tag)
    for (const [x, y] of [...(boxed ? [[a.rect, b.rect]] : []), ...(a.textRect && b.textRect ? [[a.textRect, b.textRect]] : [])] as [Rect, Rect][]) {
      if (!onScreen(want, a) || Math.max(...(['x', 'y', 'w', 'h'] as const).map((k) => Math.abs(x[k] - y[k]))) <= 2) continue
      moved.push(`${name}（${a.kind.split('>').at(-1)}）${x === a.rect ? '' : '的文字'}位置和大小应为 [${x.x},${x.y} ${x.w}×${x.h}]，现在是 [${y.x},${y.y} ${y.w}×${y.h}]`)
      break
    }
  }
  const styles = [...groups.values()].map((g) => `${g.names[0]}${g.names.length > 1 ? ` 等 ${g.names.length} 处` : ''} 的 ${g.line}`)
  // 上面的元素高了几像素，下面会全部跟着错位。文档顺序里最先错的最接近原因，只列前几个。
  return { broken, diffs: [...styles, ...moved.slice(0, 12), ...(moved.length > 12 ? [`另有 ${moved.length - 12} 个元素跟着错位`] : [])] }
}
