// 对照 axe 的规则和目标元素，避免修好一处时抵消另一处新问题。
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import type axe from 'axe-core'
import type { Page } from 'playwright-core'
import type { Finding, IssueLocation } from './check.ts'

const require = createRequire(import.meta.url)
const AXE = readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8')
const rules: Record<string, { help: string }> = require('axe-core/locales/zh_CN.json').rules
const help: Record<string, string> = {
  'color-contrast': '文字与背景对比度不足，请拉开两者的明暗差距',
  'button-name': '请给按钮加上能说明操作的文字或无障碍名称',
  'link-name': '请给链接加上能说明去向的文字或无障碍名称',
  'autocomplete-valid': '请核对输入框的 autocomplete 属性是否符合填写内容',
  'image-alt': '请为图片提供替代文字，纯装饰图片可用空 alt 属性',
  label: '请给表单控件关联能说明用途的标签',
}

export type AuditItem = { id: string; help: string; nodes: { key: string; location: IssueLocation }[] }

export async function auditPage(page: Page): Promise<AuditItem[]> {
  await page.evaluate(AXE)
  return page.evaluate(async () => {
    const engine = (globalThis as typeof globalThis & { axe: typeof axe }).axe
    const { violations } = await engine.run(document, {
      resultTypes: ['violations'], runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
      elementRef: true, ancestry: true,
    })
    return violations.map(({ id, help, nodes }) => ({
      id, help, nodes: nodes.map(({ target, ancestry, element }) => {
        // target 可能包含属性值，仅在内存中比对。报告只留结构路径，不留正文、输入值或 HTML。
        const trail = ancestry?.flat().join(' › ') ?? ''
        const path = trail && /^[a-z0-9_ >›:()-]+$/i.test(trail) ? trail : ''
        const location: IssueLocation = { path }
        const key = JSON.stringify(target)
        // 页面级提示、子框架、屏外内容没有对应的局部截图。使用视口百分比，适应不同截图倍率。
        if (element && element.ownerDocument === document && !['HTML', 'BODY'].includes(element.tagName)) {
          const r = element.getBoundingClientRect()
          const left = Math.max(0, r.left), top = Math.max(0, r.top)
          const width = Math.min(innerWidth, r.right) - left, height = Math.min(innerHeight, r.bottom) - top
          if (width > 0 && height > 0) location.box = {
            x: left * 100 / innerWidth, y: top * 100 / innerHeight,
            w: width * 100 / innerWidth, h: height * 100 / innerHeight,
          }
        }
        return { key, location }
      }),
    }))
  })
}

/** 无原版时报告所有命中。每条规则保留最多三处示例，但比对和计数使用全部目标。 */
export function auditFindings(next: AuditItem[], base?: AuditItem[]): Finding[] {
  const findings: Finding[] = []
  for (const item of next) {
    const previous = new Set(base?.find(a => a.id === item.id)?.nodes.map(n => n.key))
    const added = item.nodes.filter(n => !previous.has(n.key))
    if (!added.length) continue
    const examples = added.filter(n => n.location.box)
    const locations = [...examples, ...added.filter(n => !n.location.box)].slice(0, 3).map(n => n.location)
    const advice = help[item.id] ?? rules[item.id]?.help ?? item.help
    findings.push({ rule: 'axe-' + item.id, level: 'warn', locations,
      message: `${base ? '新增 ' : ''}${added.length} 处无障碍问题。${advice}` })
  }
  return findings
}
