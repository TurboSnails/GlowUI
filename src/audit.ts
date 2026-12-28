// 对照 axe 的规则和目标元素，避免修好一处时抵消另一处新问题。
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import type axe from 'axe-core'
import type { Page } from 'playwright-core'
import { fromOriginal } from './interaction-pairs.ts'
import type { Measurement } from './measure.ts'
import type { Control } from './controls.ts'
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

export type AuditItem = { id: string; help: string; nodes: { key: string; location: IssueLocation; hiddenErrorPath?:string }[] }

export async function loadAxe(page: Page) {
  await page.evaluate(AXE)
}

export async function auditPage(page: Page,m?:Measurement): Promise<AuditItem[]> {
  await loadAxe(page)
  const errors=m?.nodes.filter(n=>n.errorTargets?.length).map(n=>n.structure ?? n.selector) ?? []
  return page.evaluate(async paths => {
    const engine = (globalThis as typeof globalThis & { axe: typeof axe }).axe
    const { violations } = await engine.run(document, {
      resultTypes: ['violations'], runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
      elementRef: true, ancestry: true,
    })
    const buttons=new Map<Element,number>()
    if (violations.some(v=>v.id==='button-name')) document.querySelectorAll('button').forEach((el,i)=>buttons.set(el,i+1))
    return violations.map(({ id, help, nodes }) => ({
      id, help, nodes: nodes.map(({ target, ancestry, element, any, all, none }) => {
        // target 可能包含属性值，仅在内存中比对。报告只留结构路径，不留正文、输入值或 HTML。
        const trail = ancestry?.flat().join(' › ') ?? ''
        const path = trail && /^[a-z0-9_ >›:()-]+$/i.test(trail) ? trail : ''
        const location: IssueLocation = { path }
        if (id==='button-name' && element && buttons.has(element)) location.buttonOrdinal=buttons.get(element)!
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
        const checks=[...any,...all,...none]
        const onlyHidden=id==='aria-valid-attr-value' && checks.length===1 &&
          checks[0]!.id==='aria-errormessage' && checks[0]!.data?.messageKey==='hidden'
        if (onlyHidden && element?.ownerDocument===document) {
          const hiddenErrorPath=paths.find(path=>element.matches(path))
          if (hiddenErrorPath) return {key,location,hiddenErrorPath}
        }
        return { key, location }
      }),
    }))
  },errors)
}

// 同一控件只有“提示被隐藏”这一项时用具体的错误关联提示。保留其他 ARIA 属性问题。
export function distinctAudit(audit:AuditItem[],controls?:Control[]):AuditItem[] {
  const broken=new Set(controls?.filter(c=>c.error?.broken).map(c=>c.location.path))
  if (!broken.size) return audit
  return audit.map(item=>({...item,nodes:item.nodes.filter(n=>!n.hiddenErrorPath || !broken.has(n.hiddenErrorPath))}))
    .filter(item=>item.nodes.length)
}

/** 默认只展示三处示例。生成复查记录时，先按所有新增目标建立索引。 */
export function auditFindings(next: AuditItem[], base?: AuditItem[], limit=3, origins?:Map<string,string>): Finding[] {
  const reserved=new Set(origins?.values())
  const findings: Finding[] = []
  for (const item of next) {
    const old=base?.find(a=>a.id===item.id)?.nodes ?? []
    const paths=new Set(old.map(n=>n.location.path))
    const previous=new Set(old.filter(n=>!reserved.has(n.location.path)).map(n=>n.key))
    const added=item.nodes.filter(({location,key})=>{
      const original=origins?.get(location.path)
      if (original) {
        fromOriginal(location,original)
        return !paths.has(original)
      }
      // 控件移走后，顶替它的新节点不能再占用它的旧位置。
      if (reserved.has(location.path)) fromOriginal(location,undefined)
      return !previous.has(key)
    })
    if (!added.length) continue
    const examples = added.filter(n => n.location.box)
    const locations = [...examples, ...added.filter(n => !n.location.box)].slice(0, limit).map(n => n.location)
    const advice = help[item.id] ?? rules[item.id]?.help ?? item.help
    findings.push({ rule: 'axe-' + item.id, level: 'warn', locations,
      message: `${base ? '新增 ' : ''}${added.length} 处无障碍问题。${advice}` })
  }
  return findings
}
