// 在单独的规划页探测 CSS 容器条件。只改视口和临时样式，不为每个探测点截图、重新打开页面。
import type { Page } from 'playwright-core'

export type ContainerQuery = { name: string; query: string; selectors: string[]; media: string[] }
type Reading = { width: number; active: string; guides: string }
const MAX_READS = 64, MAX_RULES = 24, MAX_TARGETS = 512

// 例如 (width: 520px) 在区间两端都不成立。拆出两个单调条件引导二分，
// 最后仍要求完整的原条件发生变化，避免把跳过 520px 的布局误报为切换。
function guides(query: string) {
  // 单个上限或下限已能引导二分，避免为等号另一侧的无效切换额外探测。
  if (/^\(\s*(?:(?:min|max)-(?:width|inline-size)\s*:|(?:width|inline-size)\s*[<>]=?)\s*[\d.]+(?:px|r?em)\s*\)$/i.test(query)) return []
  const parts = new Set<string>()
  for (const m of query.matchAll(/(?:min-|max-)?\b(width|inline-size)\b/gi)) {
    const left = query.slice(0, m.index).match(/([\d.]+(?:px|r?em))\s*(?:[<>]=?|=)\s*$/i)
    const right = query.slice(m.index + m[0].length).match(/^\s*(?:[<>]=?|:|=)\s*([\d.]+(?:px|r?em))\b/i)
    for (const value of [left?.[1], right?.[1]]) {
      if (!value) continue
      for (const op of ['>=', '>']) parts.add(`(${m[1]} ${op} ${value})`)
    }
  }
  return parts.size ? [...parts] : undefined
}

export async function containerEdges(page: Page, rules: ContainerQuery[], min: number, max: number, height: number, media: number[]) {
  const initial = page.viewportSize()
  const edges: number[] = []
  let partial = rules.length > MAX_RULES
  const conditions = rules.slice(0, MAX_RULES).map(r => ({ ...r, guides: guides(r.query) }))
  const probe = await page.evaluateHandle(({ conditions, limit, prefix }) => {
    const sheet = new CSSStyleSheet()
    const checks: { elements: Element[]; names: string[]; media: MediaQueryList[] }[] = []
    let incomplete = false
    for (const rule of conditions) {
      if (!limit) { incomplete = true; break }
      const targets = new Set<Element>()
      for (const selector of rule.selectors) {
        try {
          for (const el of document.querySelectorAll(selector)) {
            if (targets.size >= limit) { incomplete = true; break }
            targets.add(el)
          }
        } catch { incomplete = true }
      }
      if (!targets.size) continue
      const names: string[] = []
      if (!rule.guides || rule.guides.length > 8) incomplete = true
      const selector = ':is(' + rule.selectors.join(',') + ')'
      for (const condition of [rule.query, ...(rule.guides ?? []).slice(0, 8)]) {
        const key = prefix + '-' + sheet.cssRules.length
        // 由浏览器按实际容器、书写方向、字号和子像素尺寸判断。重置继承，以免嵌套容器串值。
        try {
          const name = rule.name ? CSS.escape(rule.name) : ''
          sheet.insertRule(`${selector} { ${key}: 0 }`, sheet.cssRules.length)
          sheet.insertRule(`@container ${name} ${condition} { ${selector} { ${key}: 1 } }`, sheet.cssRules.length)
          names.push(key)
        } catch { incomplete = true; break }
      }
      if (names.length) checks.push({ elements: [...targets], names, media: rule.media.map(m => matchMedia(m)) })
      limit -= targets.size
    }
    document.adoptedStyleSheets.push(sheet)
    return {
      incomplete, count: checks.length,
      remove() { document.adoptedStyleSheets = document.adoptedStyleSheets.filter(s => s !== sheet) },
      read() {
        let active = '', guides = ''
        for (const { elements, names, media } of checks) {
          const applies = media.every(m => m.matches)
          for (const element of elements) {
            const style = getComputedStyle(element)
            for (const [i, name] of names.entries()) {
              const value = style.getPropertyValue(name).trim() === '1' ? '1' : '0'
              if (i === 0) active += applies ? value : '0'
              else guides += value
            }
          }
        }
        return { active, guides }
      },
    }
  }, { conditions, limit: MAX_TARGETS, prefix: '--glowui-' + crypto.randomUUID() })
  try {
    const { count, incomplete } = await probe.evaluate(p => ({ count: p.count, incomplete: p.incomplete }))
    partial ||= incomplete
    if (!count) return { edges, partial }
    let reads = 0
    const sample = async (width: number): Promise<Reading> => {
      await page.setViewportSize({ width, height })
      reads++
      return { width, ...await probe.evaluate(p => p.read()) }
    }
    // 粗采样也覆盖媒体切换处，捕捉侧栏展开、网格换列引起的非单调变化。
    const seeds = new Set(Array.from({ length: 9 }, (_, i) => min + Math.round((max - min) * i / 8)))
    for (const w of media.slice(0, 8)) { seeds.add(w - 1); seeds.add(w) }
    const queue: [Reading, Reading][] = []
    const compare = (a: Reading, b: Reading) => {
      if (a.width + 1 === b.width) {
        if (a.active !== b.active) edges.push(b.width)
      } else if (a.active !== b.active || a.guides !== b.guides) queue.push([a, b])
    }
    let prev: Reading | undefined
    for (const width of [...seeds].sort((a, b) => a - b)) {
      const next = await sample(width)
      if (prev) compare(prev, next)
      prev = next
    }
    // 先把已经缩小的区间查完，避免预算耗尽时每个切换点都只查到一半。
    // 同样长的区间优先补空白处，与最终截图的抽样策略一致。
    while (queue.length && reads < MAX_READS) {
      const distance = (a: Reading) => Math.min(a.width - min, ...edges.map(w => Math.abs(w - a.width)))
      queue.sort(([a, b], [c, d]) => (b.width - a.width) - (d.width - c.width) || distance(c) - distance(a))
      const [a, b] = queue.shift()!
      const mid = await sample(Math.floor((a.width + b.width) / 2))
      compare(a, mid)
      compare(mid, b)
    }
    return { edges, partial: partial || queue.length > 0 }
  } finally {
    await probe.evaluate(p => p.remove())
    await probe.dispose()
    if (initial) await page.setViewportSize(initial)
  }
}
