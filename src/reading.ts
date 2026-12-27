// 阅读设置只作用于本次检查的浏览器页面。先读完原始计算值，再统一覆盖，避免嵌套 em 逐层翻倍。
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from 'playwright-core'
import { condense, cutOff, issueLocation, overlapPairs, overflowFinding, type Finding } from './check.ts'
import type { Measurement, Node } from './measure.ts'
import { runDir, runsDir } from './store.ts'

export const readingModes = ['large', 'spacing'] as const
export type ReadingMode = typeof readingModes[number]
export type ReadingReport = {
  width: number; height: number; screen: number; dark: boolean; checkedAt: number
  tests: { mode: ReadingMode; findings: Finding[] }[]
}
export const readingDir = (id: string, run?: string) => run === undefined ? join(runsDir(id), '.reading') : join(runDir(id, run), 'reading')
export const readingFiles = ['normal.png', 'large.png', 'spacing.png', 'report.json']
export function readingImage(dir: string, mode: string | null) {
  if (mode !== 'normal' && mode !== 'large' && mode !== 'spacing') throw new Error('没有这张阅读检查截图')
  return join(dir, mode + '.png')
}
export function loadReading(id: string, run: string): ReadingReport | undefined {
  const path = join(readingDir(id, run), 'report.json')
  return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : undefined
}

export async function adjustText(page: Page, mode: ReadingMode) {
  return page.evaluateHandle(async mode => {
    const changes: { el: HTMLElement; original: string | null; props: [string, number][] }[] = []
    for (const el of [document.body, ...document.body.querySelectorAll('*')]) {
      if (!(el instanceof HTMLElement) || /^(SCRIPT|STYLE|LINK|META|TEMPLATE|NOSCRIPT)$/.test(el.tagName)) continue
      const s = getComputedStyle(el), size = parseFloat(s.fontSize)
      if (!size || s.display === 'none') continue
      const props: [string, number][] = []
      if (mode === 'large') props.push(['font-size', size * 2])
      else {
        const floor = (key: string, multiple: number) => {
          const current = parseFloat(s.getPropertyValue(key))
          if (!Number.isFinite(current) || current < multiple * size) props.push([key, multiple * size])
        }
        floor('line-height', 1.5)
        floor('letter-spacing', 0.12)
        floor('word-spacing', 0.16)
        if (el.tagName === 'P') floor('margin-block-end', 2)
      }
      if (props.length) changes.push({ el, original: el.getAttribute('style'), props })
    }
    for (const { el, props } of changes) for (const [key, value] of props) el.style.setProperty(key, value + 'px', 'important')
    // 触发布局后等待本次字号实际使用的字体。
    void document.body.offsetHeight
    await Promise.race([document.fonts.ready, new Promise(done => setTimeout(done, 5000))])
    return () => {
      for (const { el, original } of changes) {
        // Chrome 会延迟同步 style 属性，直接 removeAttribute 有时会留下 style=""，影响 [style] 选择器。
        if (original === null) {
          el.getAttribute('style')
          el.removeAttribute('style')
        } else el.setAttribute('style', original)
      }
    }
  }, mode)
}

const label = (n: Node) => /^(input|textarea|select|option)$/.test(n.tag) ? '表单控件' : `“${n.text.slice(0, 40)}”`

/** 字放大后下移、折行和页面变长都是正常的。只报原先没有或变严重的内容损失风险。 */
export function readingFindings(base: Measurement, next: Measurement, mode: ReadingMode): Finding[] {
  const findings: Finding[] = []
  const warn = (rule: string, message: string, nodes: Node[] = []) => findings.push({
    rule, level: 'warn', message, locations: nodes.map(n => issueLocation(next, n)),
  })
  const text = base.nodes.filter(n => n.text && n.rect.w > 2 && n.rect.h > 2)
  if (!text.length) warn('no-text', '没有找到可测量的文字，请查看截图')
  if (next.scrollWidth > Math.max(next.width, base.scrollWidth)) findings.push(overflowFinding(next, 'warn'))
  const by = new Map(next.nodes.map(n => [n.selector, n]))
  const after = text.map(n => by.get(n.selector))
  for (const [i, before] of text.entries()) {
    const n = after[i]
    if (!n?.text || n.text !== before.text) {
      findings.push({ rule: 'text-missing', level: 'warn', message: `${label(before)} 消失或内容变化，请确认是否仍能读到`,
        locations: [{ ...issueLocation(base, before), source: 'normal' }] })
      continue
    }
    if (n.tightLines && !before.tightLines) warn('lines-overlap', `${label(n)} 的行距过小，相邻两行可能重叠`, [n])
    if (n.clipped > cutOff(before) + 1) warn('text-clipped', `${label(n)} 被裁切 ${n.clipped}px`, [n])
    if (mode === 'large' && parseFloat(n.style['font-size']!) + 0.1 < 2 * parseFloat(before.style['font-size']!)) {
      warn('text-size', `${label(n)} 没有放大到原来的两倍，请查看截图`, [n])
    }
  }
  const known = overlapPairs(base, text)
  for (const pair of overlapPairs(next, after)) {
    if (known.has(pair)) continue
    const [i, j] = pair.split('|').map(Number), a = after[i!]!, b = after[j!]!
    warn('text-overlap', `${label(a)} 与${label(b)} 可能重叠`, [a, b])
  }
  return condense(findings)
}
