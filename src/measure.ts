// 从真实渲染结果取数：可见文字、图片、几何和样式。检查与提示词都基于这份数据，不做 HTML 关键词统计。
import type { Page } from 'playwright-core'

export const STYLE_PROPS = [
  'font-size', 'font-weight', 'line-height', 'letter-spacing', 'color', 'opacity',
  'background-color', 'background-image',
  'padding-top', 'padding-right', 'padding-bottom', 'padding-left',
  'margin-top', 'margin-right', 'margin-bottom', 'margin-left', 'row-gap', 'column-gap',
  'border-top-width', 'border-top-color', 'border-top-style',
  'border-top-left-radius', 'border-top-right-radius', 'border-bottom-right-radius', 'border-bottom-left-radius', 'box-shadow',
] as const

export type Rect = { x: number; y: number; w: number; h: number }
export type Node = {
  /** 渲染顺序编号，仅在同一份测量里有效。 */
  ref: string
  selector: string
  tag: string
  /** 最近的语义区域，仅用于分组展示。 */
  region: string
  /** 元素自身的文字，不含子元素。 */
  text: string
  image: string | null
  imageBroken: boolean
  rect: Rect
  /** 自身文字的外框，已去掉行框上下的空白。 */
  textRect: Rect | null
  /** 文字被自身或祖先裁切的像素数，取最大方向。 */
  clipped: number
  /** 文字下方最近的不透明纯色；遇到图片或渐变时为 null，不猜。 */
  backdrop: string | null
  style: Record<string, string>
  /** 选中、勾选、展开等语义状态。 */
  state: string
  /** 自身和祖先上会遮挡或改写可见内容的样式。 */
  veil: string
}
export type Measurement = { width: number; height: number; scrollWidth: number; scrollHeight: number; nodes: Node[] }

export function measure(page: Page): Promise<Measurement> {
  return page.evaluate((props: readonly string[]) => {
    const round = (n: number) => Math.round(n * 10) / 10
    const box = (r: DOMRect) => ({ x: round(r.x + scrollX), y: round(r.y + scrollY), w: round(r.width), h: round(r.height) })
    const selectorOf = (el: Element): string => {
      const parts: string[] = []
      for (let e: Element | null = el; e && e !== document.documentElement; e = e.parentElement) {
        if (e.id && document.querySelectorAll('#' + CSS.escape(e.id)).length === 1) { parts.unshift('#' + CSS.escape(e.id)); break }
        const tag = e.tagName.toLowerCase()
        const same = e.parentElement ? [...e.parentElement.children].filter((c) => c.tagName === e!.tagName) : [e]
        parts.unshift(same.length > 1 ? `${tag}:nth-of-type(${same.indexOf(e) + 1})` : tag)
      }
      return parts.join(' > ')
    }
    const backdropOf = (el: Element): string | null => {
      for (let e: Element | null = el; e; e = e.parentElement) {
        const s = getComputedStyle(e)
        if (s.backgroundImage !== 'none' || Number(s.opacity) < 1) return null
        const alpha = s.backgroundColor.match(/^rgba\(.*,\s*([\d.]+)\)$/)
        if (!alpha) return s.backgroundColor
        if (Number(alpha[1]) > 0) return null
      }
      return 'rgb(255, 255, 255)'
    }
    const regionOf = (el: Element): string => {
      const r = el.closest('[data-region],header,nav,section,article,aside,footer,main')
      return r ? r.getAttribute('data-region') || r.getAttribute('aria-label') || r.id || r.tagName.toLowerCase() : 'page'
    }
    const digest = (t: string) => { let h = 5381; for (const ch of t.replace(/\s+/g, ' ').trim()) h = ((h * 33) ^ ch.charCodeAt(0)) >>> 0; return h.toString(36) }
    const pseudo = (el: Element, which: string) => {
      const p = getComputedStyle(el, which), text = p.content.match(/^"((?:[^"\\]|\\.)*)"/)?.[1] ?? ''
      return p.content === 'none' || p.display === 'none' ? { text: '', image: null } : { text, image: p.backgroundImage.match(/url\("?([^")]+)/)?.[1] ?? p.content.match(/url\("?([^")]+)/)?.[1] ?? null }
    }
    const stateOf = (el: Element) => [
      ...['aria-current', 'aria-selected', 'aria-checked', 'aria-pressed', 'aria-expanded', 'aria-disabled'].filter((a) => el.hasAttribute(a)).map((a) => `${a}=${el.getAttribute(a)}`),
      ...((el as HTMLInputElement).checked ? ['checked'] : []), ...((el as HTMLOptionElement).selected ? ['selected'] : []), ...((el as HTMLInputElement).disabled ? ['disabled'] : []),
    ].join(' ')
    const VEIL: [string, string][] = [['clip-path', 'none'], ['mask-image', 'none'], ['filter', 'none'], ['transform', 'none'], ['text-transform', 'none'], ['text-overflow', 'clip'], ['-webkit-line-clamp', 'none'], ['-webkit-text-security', 'none'], ['-webkit-text-fill-color', '']]
    const veilOf = (el: Element) => {
      const out: string[] = []
      for (let e: Element | null = el; e; e = e.parentElement) {
        const s = getComputedStyle(e)
        for (const [p, normal] of VEIL) { const v = s.getPropertyValue(p); if (v && v !== normal && !(p === '-webkit-text-fill-color' && v === s.color)) out.push(`${p}:${v}`) }
      }
      return out.join(';')
    }
    const nodes: any[] = []
    for (const el of document.body.querySelectorAll('*')) {
      if (['SCRIPT', 'STYLE', 'LINK', 'META', 'TITLE', 'TEMPLATE', 'NOSCRIPT'].includes(el.tagName)) continue
      if (el instanceof SVGElement && el.ownerSVGElement) continue
      const r = el.getBoundingClientRect()
      if (!r.width || !r.height || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue
      const s = getComputedStyle(el)
      const own = [...el.childNodes].filter((n) => n.nodeType === 3 && n.textContent!.trim())
      const field = el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement ? el.value || el.placeholder : ''
      let textRect: DOMRect | null = null, clipped = 0
      if (own.length) {
        const range = document.createRange()
        range.setStartBefore(own[0]!); range.setEndAfter(own.at(-1)!)
        // 行框比字形高（中文字体约 1.4em），上下各收 0.2em 才接近实际笔画，否则紧凑排版会误报重叠和裁切。
        const r0 = range.getBoundingClientRect(), inset = Math.min(r0.height / 4, Number.parseFloat(s.fontSize) * 0.2)
        textRect = new DOMRect(r0.x, r0.y + inset, r0.width, r0.height - inset * 2)
        for (let e: Element | null = el; e && e !== document.documentElement; e = e.parentElement) {
          const o = getComputedStyle(e), b = e.getBoundingClientRect()
          if (o.overflowX !== 'visible' && o.overflowX !== 'auto' && o.overflowX !== 'scroll') clipped = Math.max(clipped, textRect.right - b.right, b.left - textRect.left)
          if (o.overflowY !== 'visible' && o.overflowY !== 'auto' && o.overflowY !== 'scroll') clipped = Math.max(clipped, textRect.bottom - b.bottom, b.top - textRect.top)
        }
      }
      const before = pseudo(el, '::before'), after = pseudo(el, '::after')
      const isImg = el instanceof HTMLImageElement
      const bg = s.backgroundImage.match(/url\("?([^")]+)/)?.[1] ?? null
      nodes.push({
        ref: 'e' + nodes.length, selector: selectorOf(el), tag: el.tagName.toLowerCase(),
        region: regionOf(el),
        text: (before.text + ' ' + (own.map((n) => n.textContent).join(' ') || field) + ' ' + after.text).replace(/\s+/g, ' ').trim(),
        image: isImg ? el.currentSrc || el.src : el.tagName.toLowerCase() === 'svg' ? 'svg:' + digest(el.innerHTML) : bg ?? before.image ?? after.image,
        imageBroken: isImg && el.naturalWidth === 0,
        rect: box(r), textRect: textRect && box(textRect), clipped: round(Math.max(0, clipped)),
        backdrop: own.length ? backdropOf(el) : null, state: stateOf(el), veil: veilOf(el),
        style: Object.fromEntries(props.map((p) => [p, s.getPropertyValue(p)])),
      })
    }
    const d = document.documentElement
    return { width: innerWidth, height: innerHeight, scrollWidth: d.scrollWidth, scrollHeight: d.scrollHeight, nodes }
  }, STYLE_PROPS)
}
