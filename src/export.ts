import { readThemeProof, themeName } from './theme-proof.ts'
import { findingText } from './check.ts'
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { BOOST, changeTarget, displayChange, toCss, type ResolvedChange } from './patch.ts'
import { loadCase, loadRun, runDir, writeJson, type Case, type Run } from './store.ts'
import { loadReview } from './review.ts'

const cell = (s: string) => s.replace(/\|/g, '\\|').replace(/\n/g, ' ')
function native(c: Case, x: ResolvedChange): string {
  const px = x.value.match(/^(-?[\d.]+)px$/)?.[1]
  if (!px) return '待源码核对'
  const text = /font-size|line-height|letter-spacing/.test(x.property)
  return c.platform === 'android' ? `约 ${px}${text ? 'sp' : 'dp'}，待源码核对` : `约 ${px}pt，待源码核对`
}

export function changelog(c: Case, run: Run, score?: unknown): string {
  const regions = [...new Set(run.changes.map((x) => x.region))], app = c.platform !== 'web'
  const lines = [`# 改动清单 · ${c.title}`, '', `- 案例：${c.id}，运行：${run.id}`, `- 画布：${c.viewport.width}×${c.viewport.height}（CSS 像素）${run.screen ? `，第 ${run.screen} 屏` : ''}`,
    `- 来源：${run.agent ? `${run.agent.id} ${run.agent.version}，模型 ${run.agent.model ?? '未确认'}` : `合并自 ${run.parent}`}`, `- 状态：${run.status === 'candidate' ? '通过硬性检查' : '未通过硬性检查，不建议采用'}`, '',
    '这是网页预览上的建议值，不代表目标代码已经修改。', '']
  if (run.mode === 'html') lines.push('这一版是整页重写，没有逐条属性记录。请对照截图人工提取改动。', '')
  for (const proof of run.themeProof ?? []) lines.push(`${themeName(proof)}下的文字色变化见 [改前](theme-${proof.mode}-before.png) 和 [改后](theme-${proof.mode}-after.png)。`, '')
  for (const r of regions) {
    lines.push(`## ${r}`, '', `| 元素 | 属性 | 原值 | 建议值 |${app ? ' 原生参考 |' : ''} 理由 |`, `|---|---|---|---|${app ? '---|' : ''}---|`)
    for (const x of run.changes.filter((y) => y.region === r)) lines.push(`| ${cell(x.label)} | ${x.property} | ${cell(x.from)} | ${cell(changeTarget(x))} |${app ? ` ${native(c, x)} |` : ''} ${cell(displayChange(x).reason)} |`)
    lines.push('')
  }
  const strong = run.changes.filter((x) => x.strong)
  if (strong.length) lines.push(`> ${strong.length} 条改动被页面自带的 \`!important\` 压着，落地时要改原来的规则：${strong.map((x) => cell(`${x.label} 的 ${x.property}`)).join('、')}`, '')
  lines.push('## 自动检查', '', ...(run.findings.length ? run.findings.map((f) => `- ${f.level === 'fail' ? '不通过' : '待确认'}：${findingText(f)}`) : ['- 没有发现问题']), '')
  if (score) lines.push('## 评审', '', '```json', JSON.stringify(score, null, 2), '```', '')
  lines.push('## 落地前回归', '', '- [ ] 改动的组件是否被其他页面共用', '- [ ] 深色模式', '- [ ] 小屏与大字体', '- [ ] 长文案、空数据、登录与未登录等状态', '')
  return lines.join('\n')
}

export function exportRun(caseId: string, runId: string): string {
  const c = loadCase(caseId), run = loadRun(caseId, runId), from = runDir(caseId, runId), out = join(from, 'export')
  if (run.status === 'failed') throw new Error(`这次运行失败了，没有可导出的内容：${run.error?.message}`)
  const proofs=(run.themeProof ?? []).map(p=>({mode:p.mode,...readThemeProof(run,p.indexes[0]!)}))
  mkdirSync(out, { recursive: true })
  for (const {mode,before,after} of proofs) {
    writeFileSync(join(out,'theme-'+mode+'-before.png'),before)
    writeFileSync(join(out,'theme-'+mode+'-after.png'),after)
  }
  for (const f of ['before.png', 'after.png', 'diff.png', 'candidate.html']) if (existsSync(join(from, f))) copyFileSync(join(from, f), join(out, f))
  writeFileSync(join(out, 'changes.md'), changelog(c, run, loadReview(caseId).scores[runId]))
  const strong = run.changes.some((x) => x.strong)
  writeFileSync(join(out, 'changes.css'), (strong ? `/* ${BOOST} 用来压过页面自带的 !important。直接改源码时，改掉原来那条规则即可，不需要它。 */\n` : '') + toCss(run.changes) + '\n')
  writeJson(join(out, 'changes.json'), run.changes)
  return out
}
