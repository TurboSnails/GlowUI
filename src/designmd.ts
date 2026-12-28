// DESIGN.md：把现有页面归纳成 Google design.md 格式（https://github.com/google-labs-code/design.md），并用它的官方校验器核对。
import { lint } from '@google/design.md/linter'
import { luminance } from './check.ts'
import type { Measurement } from './measure.ts'
import { currentValue } from './patch.ts'

type Level = { size: string; weight: string; line: string; chars: number; sample: string }
export type Tokens = { colors: Record<string, string>; type: Record<string, Level>; rounded: string[]; spacing: string[]; button: { bg: string; text: string; radius: string } | null }
export type Voice = { overview: string; dos: string[]; donts: string[] }

export const hex = (c: string) => {
  const m = c.match(/^rgba?\(([\d.]+), ([\d.]+), ([\d.]+)(?:, ([\d.]+))?\)$/)
  return !m || (m[4] !== undefined && +m[4] < 1) ? null : '#' + m.slice(1, 4).map((v) => Math.round(+v!).toString(16).padStart(2, '0')).join('')
}
const chroma = (h: string) => { const v = [1, 3, 5].map((i) => Number.parseInt(h.slice(i, i + 2), 16)); return Math.max(...v) - Math.min(...v) }
class Tally extends Map<string, number> {
  add(k: string | null, n = 1) { if (k) this.set(k, (this.get(k) ?? 0) + n) }
  top(n: number) { return [...this].sort((a, b) => b[1] - a[1]).slice(0, n).map(([k]) => k) }
}

/** 从渲染结果归纳：用得多的算规范，零星的不算。 */
export function tokensOf(list: Measurement[]): Tokens {
  const text = new Tally(), surface = new Tally(), line = new Tally(), accent = new Tally(), radius = new Tally(), space = new Tally(), levels = new Map<string, Level>(), buttons = new Tally()
  for (const n of list.flatMap((m) => m.nodes)) {
    const s = n.style, color = hex(s['color']!), bg = hex(s['background-color']!)
    if (n.text) {
      text.add(color, n.text.length)
      surface.add(n.backdrop && hex(n.backdrop))
      if (color && chroma(color) > 60) accent.add(color)
      const key = [s['font-size'], s['font-weight'], s['line-height']].join('|'), l = levels.get(key)
      l ? (l.chars += n.text.length) : levels.set(key, { size: s['font-size']!, weight: s['font-weight']!, line: s['line-height']!, chars: n.text.length, sample: n.text.slice(0, 16) })
    }
    if (bg) { surface.add(bg); if (chroma(bg) > 60) accent.add(bg, 3) }
    const edge = hex(currentValue(s, 'border-color'))
    line.add(edge)
    const r = currentValue(s, 'border-radius')
    if (/^[\d.]+px$/.test(r) && r !== '0px' && Number.parseFloat(r) < 100) radius.add(r)
    for (const p of ['padding-top', 'padding-left', 'margin-top', 'margin-bottom', 'row-gap', 'column-gap']) if (/^\d+px$/.test(s[p]!) && s[p] !== '0px') space.add(s[p]!)
    if (n.tag === 'button' && bg && color && chroma(bg) > 60) buttons.add([bg, color, /^[\d.]+px$/.test(r) ? r : '0px'].join('|'))
  }
  const colors: Record<string, string> = {}, put = (k: string, v?: string) => { if (v && !Object.values(colors).includes(v)) colors[k] = v }
  const [btn] = buttons.top(1), button = btn ? { bg: btn.split('|')[0]!, text: btn.split('|')[1]!, radius: btn.split('|')[2]! } : null
  const inks = text.top(8), plain = inks.filter((c) => chroma(c) <= 60)
  put('primary', button?.bg ?? accent.top(1)[0] ?? inks[0])
  put('surface', surface.top(1)[0]); surface.top(4).slice(1).forEach((c, i) => put(`surface-${i + 2}`, c))
  put('on-surface', plain[0]); plain.slice(1, 4).forEach((c, i) => put(`on-surface-${i + 2}`, c))
  line.top(2).forEach((c, i) => put(i ? `outline-${i + 1}` : 'outline', c))
  accent.top(5).forEach((c, i) => put(`accent-${i + 1}`, c))
  const sorted = [...levels.values()].sort((a, b) => b.chars - a.chars).slice(0, 8), body = sorted[0], type: Record<string, Level> = {}
  if (body) {
    type['body'] = body
    const px = (l: Level) => Number.parseFloat(l.size), rest = sorted.slice(1).sort((a, b) => px(b) - px(a) || +b.weight - +a.weight)
    rest.filter((l) => px(l) > px(body)).forEach((l, i) => (type[`heading-${i + 1}`] = l))
    rest.filter((l) => px(l) <= px(body)).forEach((l, i) => (type[`label-${i + 1}`] = l))
  }
  const asc = (l: string[]) => l.sort((a, b) => Number.parseFloat(a) - Number.parseFloat(b))
  return { colors, type, rounded: asc(radius.top(4)), spacing: asc(space.top(7)), button }
}

/** 一段给模型看的现状摘要。 */
export const facts = (t: Tokens) => [
  `颜色：${Object.entries(t.colors).map(([k, v]) => `${k} ${v}`).join('，')}`,
  `文字：${Object.entries(t.type).map(([k, l]) => `${k} ${l.size}/${l.line} w${l.weight}（如“${l.sample}”）`).join('，')}`,
  `圆角：${t.rounded.join('、') || '无'}；间距：${t.spacing.join('、') || '无'}`,
].join('\n')

const q = (s: string) => JSON.stringify(s)
export function writeDesign(name: string, t: Tokens, v: Voice, decided: string[] = []): string {
  const group = (k: string, lines: string[]) => (lines.length ? [`${k}:`, ...lines.map((l) => `  ${l}`)] : [])
  const at = (c: string) => { const k = Object.entries(t.colors).find(([, x]) => x === c)?.[0]; return k ? `{colors.${k}}` : c }
  const dark = luminance('rgb(' + [1, 3, 5].map((i) => Number.parseInt((t.colors['surface'] ?? '#ffffff').slice(i, i + 2), 16)).join(', ') + ')')! < 0.2
  return [
    '---', `name: ${q(name)}`, `description: ${q(v.overview.replace(/\s+/g, ' ').slice(0, 200) || name)}`,
    ...group('colors', Object.entries(t.colors).map(([k, x]) => `${k}: ${q(x)}`)),
    ...group('typography', Object.entries(t.type).flatMap(([k, l]) => [`${k}:`, `  fontSize: ${l.size}`, `  fontWeight: ${l.weight}`, ...(/px$/.test(l.line) ? [`  lineHeight: ${l.line}`] : [])])),
    ...group('rounded', t.rounded.map((r, i) => `r${i + 1}: ${r}`)),
    ...group('spacing', t.spacing.map((r, i) => `s${i + 1}: ${r}`)),
    ...(t.button ? group('components', ['button-primary:', `  backgroundColor: ${q(at(t.button.bg))}`, `  textColor: ${q(at(t.button.text))}`, `  rounded: ${t.button.radius}`]) : []),
    '---', '', `# ${name}`, '', '## Overview', '', v.overview || '（待补充）', '',
    ...(decided.length ? ['已经和项目负责人确认：', '', ...decided.map((d) => `- ${d}`), ''] : []),
    '## Colors', '', `${dark ? '深色' : '浅色'}界面。强调色 {colors.primary} 只用于最重要的操作和当前位置。`, '', ...Object.entries(t.colors).map(([k, x]) => `- **${k}** ${x}`), '',
    '## Typography', '', ...Object.entries(t.type).map(([k, l]) => `- **${k}** ${l.size}，字重 ${l.weight}，行高 ${l.line}，例如“${l.sample.replace(/\s+/g, ' ')}”`), '',
    ...(t.spacing.length ? ['## Layout', '', `间距只取这几档：${t.spacing.join('、')}。`, ''] : []),
    ...(t.rounded.length ? ['## Shapes', '', `圆角只取这几档：${t.rounded.join('、')}。`, ''] : []),
    ...(v.dos.length || v.donts.length ? ["## Do's and Don'ts", '', ...v.dos.map((d) => `- **Do** ${d}`), ...v.donts.map((d) => `- **Don't** ${d}`), ''] : []),
  ].join('\n')
}

/** 官方校验器的结论，只留需要处理的。 */
export function lintDesign(text: string): { level: 'error' | 'warning'; message: string }[] {
  try { return lint(text).findings.flatMap((f) => (f.severity === 'info' || f.rule === 'orphaned-tokens' ? [] : [{ level: f.severity, message: (f.path ? f.path + '：' : '') + f.message }])) } catch (e) { return [{ level: 'error', message: (e as Error).message }] }
}
