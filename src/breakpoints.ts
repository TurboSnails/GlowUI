// 根据浏览器已经解析的 CSS 找布局可能变化的宽度。只做抽样，不把媒体查询当成故障。
import type { Page } from 'playwright-core'
import { containerEdges, type ContainerQuery } from './container-queries.ts'

export type Size = { width: number; height: number }
const scanHeight = 900
const MIN = 320, MAX = 1600, LIMIT = 9

export function scanSize(key: string, dark: boolean): Size | undefined {
  const width = Number.parseInt(key, 10)
  if (width >= MIN && width <= MAX && key === `${width}x${scanHeight}${dark ? '-dark' : ''}`) return { width, height: scanHeight }
}

/** 只读当前文档的样式，不额外请求跨域文件。也看嵌套的 @layer、@supports 和 @import。 */
export async function mediaWidths(page: Page) {
  return page.evaluate(() => {
    const seen = new Set<CSSStyleSheet>(), queries = new Set<string>()
    const containers = new Map<string, ContainerQuery>()
    let inaccessible = 0
    const collect = (media: MediaList) => {
      for (const query of media) {
        if (/^\s*(?:only\s+)?print\b/i.test(query)) continue
        if (/\bwidth\b/i.test(query)) queries.add(query)
      }
    }
    // 同一个条件可能由许多工具类分别声明。按条件和外层媒体规则合并，保留各自的命中元素。
    function target(container: CSSContainerRule, media: string[], selector: string) {
      const name = container.containerName, query = container.containerQuery
      if (!/\b(width|inline-size)\b/i.test(query)) return
      const key = JSON.stringify([name, query, media])
      if (!containers.has(key)) containers.set(key, { name, query, media, selectors: [] })
      containers.get(key)!.selectors.push(selector)
    }
    function walk(rules: CSSRuleList, media: string[], container?: CSSContainerRule, parent?: string) {
      for (const rule of rules) {
        if (rule instanceof CSSSupportsRule && !CSS.supports(rule.conditionText)) continue
        if (rule instanceof CSSMediaRule) collect(rule.media)
        if (rule instanceof CSSImportRule) {
          collect(rule.media)
          if (rule.styleSheet) visit(rule.styleSheet, media)
        }
        if (rule instanceof CSSStyleRule) {
          const selector = parent && rule.selectorText.startsWith('&') ? ':is(' + parent + ')' + rule.selectorText.slice(1) : rule.selectorText
          if (container && rule.style.length) target(container, media, selector)
          if (rule.cssRules?.length) walk(rule.cssRules, media, container, selector)
          continue
        }
        if (container && parent && typeof CSSNestedDeclarations !== 'undefined' && rule instanceof CSSNestedDeclarations) target(container, media, parent)
        if ('cssRules' in rule) {
          const scope = typeof CSSContainerRule !== 'undefined' && rule instanceof CSSContainerRule ? rule : container
          walk((rule as CSSGroupingRule).cssRules, rule instanceof CSSMediaRule ? [...media, rule.conditionText] : media, scope, parent)
        }
      }
    }
    function visit(sheet: CSSStyleSheet, media: string[] = []) {
      if (sheet.disabled || seen.has(sheet)) return
      seen.add(sheet)
      collect(sheet.media)
      let rules: CSSRuleList
      try { rules = sheet.cssRules } catch { inaccessible++; return }
      walk(rules, sheet.media.mediaText ? [...media, sheet.media.mediaText] : media)
    }
    for (const sheet of [...document.styleSheets, ...document.adoptedStyleSheets]) visit(sheet)
    return { queries: [...queries], inaccessible, containers: [...containers.values()] }
  })
}

// 用发生切换后的第一个整数宽度表示边界。例：max-width: 767.98px 与 min-width: 768px 都在 768 处切换。
export function transitions(queries: string[]): number[] {
  const edges = new Set<number>()
  const add = (value: string, unit: string, op: string) => {
    // Playwright 新建的 Chrome 上下文初始字号是 16px，媒体查询不跟随页面设置的根字号。
    const px = Number(value) * (unit === 'px' ? 1 : 16)
    if (op === '=' && !Number.isInteger(px)) return
    if (op === '>=' || op === '<' || op === '=') edges.add(Math.ceil(px))
    if (op === '>' || op === '<=' || op === '=') edges.add(Math.floor(px) + 1)
  }
  for (const raw of queries) {
    const query = raw.toLowerCase()
    for (const m of query.matchAll(/\(\s*(min-|max-)?width\s*:\s*([\d.]+)(px|r?em)\s*\)/g)) {
      add(m[2]!, m[3]!, m[1] === 'min-' ? '>=' : m[1] === 'max-' ? '<=' : '=')
    }
    // 两个方向分别读，兼容 40em <= width < 60em 这样的连续比较。
    for (const m of query.matchAll(/(?<![\w-])width\s*([<>]=?|=)\s*([\d.]+)(px|r?em)\s*\)/g)) add(m[2]!, m[3]!, m[1]!)
    for (const m of query.matchAll(/\(\s*([\d.]+)(px|r?em)\s*([<>]=?|=)\s*width\b/g)) {
      add(m[1]!, m[2]!, m[3]!.replace(/[<>]/, (c) => c === '<' ? '>' : '<'))
    }
  }
  return [...edges].filter((x) => x > MIN && x <= MAX).sort((a, b) => a - b)
}

export async function planWidths(page: Page, requested: Size[], patch?: string) {
  const {media,found}=await widthEvidence(page,patch)
  return scanPlan(media,requested,found)
}

/** 先收集两份文件各自的原始断点，合并后再分配同一批抽查宽度。 */
export async function widthEvidence(page: Page, patch?: string) {
  const media = await mediaWidths(page)
  if (!media.containers.length) return {media,found:{edges:[] as number[],partial:false}}
  const edges = transitions(media.queries)
  const probe = () => containerEdges(page, media.containers, MIN, MAX, scanHeight, edges)
  let found: Awaited<ReturnType<typeof containerEdges>> = { edges: [], partial: false }
  try {
    found = await probe()
    if (patch) {
      const style = await page.addStyleTag({ content: patch })
      try {
        const next = await probe()
        found.edges.push(...next.edges)
        found.partial ||= next.partial
      } finally { await style.evaluate(el => (el as Element).remove()) }
    }
  } catch {
    // 例如实时页面在 resize 时自行刷新。保留已经读到的媒体条件和原版结果。
    found.partial = true
  }
  return {media,found}
}

export function scanPlan(media: {queries: string[]; inaccessible: number}, requested: Size[], found?: Awaited<ReturnType<typeof containerEdges>>) {
  const edges = [...new Set([...transitions(media.queries), ...(found?.edges ?? [])])].sort((a, b) => a - b)
  const taken = new Set(requested.filter((s) => s.height === scanHeight).map((s) => s.width))
  const extra = new Set<number>()
  if (!taken.has(MIN)) extra.add(MIN)
  // 保留成对的截图。边界太多时分散抽样，避免把预算都用在手机宽度。
  while (extra.size < LIMIT) {
    const points = new Set([...taken, ...extra])
    let best: number[] = [], distance = -1
    for (const edge of edges) {
      const pair = [edge - 1, edge].filter((w) => !points.has(w))
      if (!pair.length || extra.size + pair.length > LIMIT) continue
      const nearest = Math.min(...[...points].map((p) => Math.abs(p - edge)))
      if (nearest > distance) { best = pair; distance = nearest }
    }
    if (!best.length) break
    best.forEach((w) => extra.add(w))
  }
  const selected = [...extra].sort((a, b) => a - b).map((width) => ({ width, height: scanHeight }))
  const widths = new Set([...taken, ...extra])
  const pairs = edges.filter((w) => widths.has(w - 1) && widths.has(w))
  const measured = pairs.filter(w => found?.edges.includes(w))
  const note = [
    '含 320 像素窄屏。',
    edges.length ? `共找到 ${edges.length} 个布局切换点，本次抽查其中 ${pairs.length} 个的相邻宽度。` : '未找到可抽查的布局切换宽度。',
    measured.length ? `容器切换对应的页面宽度为 ${measured.map(w => `${w - 1}–${w}`).join('、')} 像素。` : '',
    found?.partial ? '容器查询只完成部分探测，请用自定义尺寸补查。' : '',
    media.inaccessible ? `有 ${media.inaccessible} 份样式表无法读取。` : '',
  ].join('')
  return { sizes: [...requested, ...selected], note }
}
