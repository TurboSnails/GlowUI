// 仅用于禁止脚本的静态页面。在原始截图和测量之后运行，Tab 会滚动页面并改变焦点。
import type { Page } from 'playwright-core'
import { pauseTransitions } from './browser.ts'
import type { Finding } from './check.ts'

export const DEFAULT_TABS = 24
export type KeyboardOptions = { tabs?: number; previews?: boolean; onStep?: (step: number) => void }
type Status = 'changed' | 'unchanged' | 'obscured' | 'manual'
type Step = { step: number; path: string; status: Status; preview?: string }
type Stop = Step & { id: string }
type Walk = { stops: Stop[]; complete: boolean }
type Row = { before?: Step; after?: Step; issues: string[] }
export type KeyboardReport = { beforeComplete: boolean; afterComplete: boolean; rows: Row[] }

function focusedTarget() {
  const e = document.activeElement
  if (!e || e === document.body || e === document.documentElement) return null
  const parts: string[] = []
  let transparent = [document.body, document.documentElement].some(el => getComputedStyle(el).opacity === '0')
  for (let n: Element | null = e; n && n !== document.body; n = n.parentElement) {
    if (getComputedStyle(n).opacity === '0') transparent = true
    const tag = /^[a-z][a-z0-9-]*$/.test(n.localName) ? n.localName : '*'
    const siblings = n.parentElement ? Array.from(n.parentElement.children).filter(child => child.localName === tag) : []
    parts.unshift(siblings.length > 1 ? tag + ':nth-of-type(' + (siblings.indexOf(n) + 1) + ')' : tag)
  }
  const r = e.getBoundingClientRect()
  const left = Math.max(0, r.left), right = Math.min(innerWidth, r.right)
  const top = Math.max(0, r.top), bottom = Math.min(innerHeight, r.bottom)
  const visible = right > left && bottom > top && !transparent
  // 命中测试只能提供线索。可穿透的控件或透明遮罩无法靠命中点判定。
  const points = [0.05, 0.5, 0.95]
  const covered = visible && getComputedStyle(e).pointerEvents !== 'none' && points.every(x => points.every(y => {
    const hit = document.elementFromPoint(left + x * (right - left), top + y * (bottom - top))
    return !e.contains(hit)
  }))
  const manual = e.matches('textarea,iframe,video,audio') || (e instanceof HTMLElement && e.isContentEditable)
    || (e instanceof HTMLInputElement && !['checkbox', 'radio', 'submit', 'reset', 'image', 'button'].includes(e.type))
  const x = Math.max(0, Math.floor(left) - 12), y = Math.max(0, Math.floor(top) - 12)
  const clip = { x, y, width: Math.min(innerWidth, Math.ceil(right) + 12) - x, height: Math.min(innerHeight, Math.ceil(bottom) + 12) - y }
  return { id: e.id, path: ['body', ...parts].join(' > '), clip, manual, obscured: !visible || covered, scrollX, scrollY,
    preview: visible && e.matches('button,a[href]') && !e.closest('[contenteditable],[role~="combobox" i],[role~="listbox" i],[role~="option" i],[aria-haspopup="listbox" i]') }
}

export async function walkKeyboard(page: Page, options: KeyboardOptions = {}): Promise<Walk> {
  const limit = options.tabs ?? DEFAULT_TABS
  const stops: Stop[] = []
  let remaining = 1024 * 1024
  await page.mouse.move(-1, -1)
  await pauseTransitions(page, true)
  const initial = await page.evaluate(focusedTarget)
  for (let step = initial ? 0 : 1; ; step++) {
    if (step) await page.keyboard.press('Tab')
    const target = step ? await page.evaluate(focusedTarget) : initial
    if (!target) return { stops, complete: !initial }
    const { id, path, clip } = target
    if (stops.length >= limit || stops.some(s => s.path === path)) return { stops, complete: false }
    options.onStep?.(step)
    const stop: Stop = { step, path, id, status: target.obscured ? 'obscured' : 'manual' }
    stops.push(stop)
    // 输入光标本身可以提示焦点。也不对超大区域做像素推断。
    if (target.manual || clip.width * clip.height > 1_000_000 || clip.width <= 0 || clip.height <= 0) continue
    const preview = options.previews && target.preview && remaining > 0
    if (target.obscured && !preview) continue
    const capture = () => page.screenshot({ clip, scale: 'css', animations: 'disabled', caret: 'hide',
      mask: target.preview ? [page.locator('input,textarea,select,[contenteditable],[role~="combobox" i],[role~="listbox" i],[role~="option" i],[aria-haspopup="listbox" i]')] : [], maskColor: '#888' })
    const focused = await capture()
    if (preview && focused.length <= remaining) {
      stop.preview = focused.toString('base64')
      remaining -= focused.length
    }
    if (target.obscured) continue
    // Chrome 在 blur 后仍记住顺序导航的起点。原地比较，避免把 Tab 触发的滚动算作焦点样式。
    const stable = await page.evaluate(({ scrollX: x, scrollY: y }) => {
      const el = document.activeElement
      if (!(el instanceof HTMLElement || el instanceof SVGElement)) return false
      el.blur()
      return document.activeElement !== el && scrollX === x && scrollY === y
    }, { scrollX: target.scrollX, scrollY: target.scrollY })
    if (stable) stop.status = focused.equals(await capture()) ? 'unchanged' : 'changed'
  }
}

// id 只用于内存中的配对，报告不带属性、控件名称或输入值。先匹配稳定 id，再匹配结构位置。
export function compareKeyboard(after: Walk, before: Walk = { stops: [], complete: true }) {
  const pairs = new Map<Stop, Stop>()
  const pending = new Set(after.stops)
  // 同类兄弟从一个变成多个时，原路径中的 button 和 button:nth-of-type(1) 指向相同位置。
  const position = (s: Stop) => s.path.replace(/:nth-of-type\(1\)/g, '')
  for (const key of [(s: Stop) => s.id, position]) {
    for (const old of before.stops) {
      if (pairs.has(old) || !key(old)) continue
      const next = [...pending].find(s => key(s) === key(old))
      if (next) { pairs.set(old, next); pending.delete(next) }
    }
  }
  const findings: Finding[] = []
  const rows: Row[] = []
  const safe = ({ id, ...step }: Stop) => step
  let last = -1
  function append(old?: Stop, next?: Stop) {
    const issues: string[] = []
    rows.push({ before: old && safe(old), after: next && safe(next), issues })
    const warn = (rule: string, message: string) => {
      issues.push(rule)
      findings.push({ rule, level: 'warn', message, locations: [{ path: (next ?? old)!.path }] })
    }
    const label = (s: Stop) => s.step ? '第 ' + s.step + ' 次按 Tab' : '页面初始焦点'
    if (!next) {
      if (after.complete) warn('tab-removed', '改前' + label(old!) + ' 可到达的控件已不在路径中，请核对是否移除、禁用或另有键盘入口')
      return
    }
    if (old) {
      if (next.step < last) warn('tab-order', label(next) + ' 到达的控件顺序改变，原为' + label(old) + '，请核对阅读顺序')
      last = Math.max(last, next.step)
    }
    if (old?.status === next.status || (!old && !before.complete)) return
    if (next.status === 'unchanged') warn('focus-invisible', label(next) + ' 时，控件获得焦点前后画面相同，请确认焦点位置是否清晰')
    if (next.status === 'obscured') warn('focus-obscured', label(next) + ' 时，控件可能被遮挡或不可见，请检查浮层和滚动区域')
  }
  for (const old of before.stops) append(old, pairs.get(old))
  for (const next of pending) append(undefined, next)
  const keyboard: KeyboardReport = { beforeComplete: before.complete, afterComplete: after.complete, rows }
  return { keyboard, findings }
}
