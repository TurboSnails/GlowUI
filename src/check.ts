// 硬性检查：对比原版与候选的渲染测量。fail 直接淘汰，warn 交人确认。
import type { Measurement, Node, Rect } from './measure.ts'
import { currentValue, type ResolvedChange } from './patch.ts'

export type Finding = { rule: string; level: 'fail' | 'warn'; message: string }
export type CheckOptions = { maxShift: number; maxHeightChange: number }
export const DEFAULT_CHECK: CheckOptions = { maxShift: 12, maxHeightChange: 24 }

const texts = (m: Measurement) => m.nodes.filter((n) => n.text)
const images = (m: Measurement) => m.nodes.filter((n) => n.image)
const norm = (s: string) => s.replace(/\s+/g, '')
/** 两个方向都压住多少像素，取较小值。 */
const overlap = (a: Rect, b: Rect) => Math.min(Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y))

export function luminance(color: string): number | null {
  const m = color.match(/^rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?\)$/)
  if (!m || (m[4] !== undefined && Number(m[4]) < 1)) return null
  const [r, g, b] = [m[1], m[2], m[3]].map((v) => { const c = Number(v) / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4 })
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
}
export function contrast(node: Node): number | null {
  if (!node.backdrop) return null
  const a = luminance(node.style['color']!), b = luminance(node.backdrop)
  return a === null || b === null ? null : (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
}

function overlapPairs(list: Node[]): Set<string> {
  const out = new Set<string>()
  for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
    const a = list[i]!.textRect, b = list[j]!.textRect
    if (a && b && overlap(a, b) > 1) out.add(`${i}|${j}`)
  }
  return out
}

export function check(base: Measurement, next: Measurement, opt: CheckOptions = DEFAULT_CHECK): Finding[] {
  const out: Finding[] = []
  const add = (rule: string, level: Finding['level'], message: string) => out.push({ rule, level, message })
  const bt = texts(base), nt = texts(next)
  const sameText = bt.length === nt.length && bt.every((n, i) => norm(n.text) === norm(nt[i]!.text))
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
  if (next.scrollWidth > Math.max(base.scrollWidth, next.width)) add('overflow-x', 'fail', `出现横向溢出：${next.scrollWidth}px`)
  const dh = next.scrollHeight - base.scrollHeight
  if (Math.abs(dh) > opt.maxHeightChange) add('height', 'warn', `页面高度变化 ${dh > 0 ? '+' : ''}${dh}px`)
  if (sameText) {
    const known = overlapPairs(bt)
    for (const p of overlapPairs(nt)) if (!known.has(p)) { const [i, j] = p.split('|').map(Number); add('text-overlap', 'fail', `文字重叠：“${nt[i!]!.text}”与“${nt[j!]!.text}”`) }
    bt.forEach((b, i) => {
      const n = nt[i]!
      if (n.clipped > b.clipped + 1) add('text-clipped', 'fail', `文字被裁切 ${n.clipped}px：“${n.text}”`)
      if (n.veil !== b.veil) add('veil', 'warn', `“${n.text}”的遮罩、裁剪或变形样式有变化，请确认文字仍完整可见`)
      const lh = (x: Node) => Number.parseFloat(x.style['line-height']!) || Number.parseFloat(x.style['font-size']!) * 1.4
      if (b.textRect && n.textRect && Math.round(n.textRect.h / lh(n)) > Math.max(1, Math.round(b.textRect.h / lh(b)))) add('text-wrap', 'warn', `新增折行：“${n.text}”`)
      const cb = contrast(b), cn = contrast(n)
      if (cb !== null && cn !== null && cn < 4.5 && cn < cb - 0.1) add('contrast', 'warn', `对比度下降 ${cb.toFixed(2)} → ${cn.toFixed(2)}：“${n.text}”`)
    })
    const moved = [...bt.map((b, i) => [b, nt[i]!] as const), ...(bi.length === ni.length ? bi.map((b, i) => [b, ni[i]!] as const) : [])]
      .map(([b, n]) => ({ b, d: Math.max(Math.abs(b.rect.x - n.rect.x), Math.abs(b.rect.y - n.rect.y)) })).filter((m) => m.d > opt.maxShift)
    if (moved.length) { const worst = moved.sort((a, b) => b.d - a.d)[0]!; add('layout-shift', 'fail', `${moved.length} 个元素位移超过 ${opt.maxShift}px，最大 ${worst.d.toFixed(0)}px：${worst.b.text || worst.b.selector}`) }
  }
  return out
}

/** 补丁写进去了但计算值没变，说明被更高优先级的样式盖住或元素已不在。 */
export function ineffective(next: Measurement, changes: ResolvedChange[]): Finding[] {
  const dead = changes.filter((c) => { const n = next.nodes.find((x) => x.selector === c.selector); return !n || currentValue(n.style, c.property) === c.from })
  return dead.length ? [{ rule: 'patch-ineffective', level: 'fail', message: `${dead.length} 条改动没有生效，例如 ${dead[0]!.label} 的 ${dead[0]!.property}` }] : []
}

/** 测量结果完全一致但像素变了：检查器看不懂的变化，不能当作通过。 */
export function unexplained(base: Measurement, next: Measurement, pixelRatio: number): Finding[] {
  const view = (m: Measurement) => JSON.stringify(m.nodes.map(({ rect, text, image, style }) => [rect, text, image, style]))
  return pixelRatio > 0 && view(base) === view(next) ? [{ rule: 'unexplained-pixels', level: 'warn', message: `画面有 ${(pixelRatio * 100).toFixed(2)}% 像素变化，但测量不到原因，请对照差异图确认` }] : []
}
