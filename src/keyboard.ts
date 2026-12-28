// 仅用于禁止脚本的静态页面。在原始截图和测量之后运行，Tab 会滚动页面并改变焦点。
import type { Page } from 'playwright-core'
import { pauseTransitions } from './browser.ts'
import { issueLocation, type Finding, type IssueLocation } from './check.ts'
import type { Measurement, Node } from './measure.ts'
import { fromOriginal, uniquePairs } from './interaction-pairs.ts'

export const DEFAULT_TABS = 24
export type KeyboardOptions = { tabs?: number; previews?: boolean; onStep?: (step: number) => void }
type Status = 'changed' | 'unchanged' | 'obscured' | 'manual'
type Step = { step: number; path: string; status: Status; preview?: string; box?: IssueLocation['box'] }
type Stop = Step & { id: string; anchor:string }
type StopReason = 'limit'|'initial'|'repeated'
type Walk = { stops: Stop[]; complete: boolean; reason?:StopReason }
type Row = { before?: Step; after?: Step; issues: string[] }
export type KeyboardReport = {
  beforeComplete: boolean; afterComplete: boolean; rows: Row[]
  coverage?: {before?:StopReason; after?:StopReason; canExtend:boolean; note:string}
}

function focusedTarget() {
  const e = document.activeElement
  if (!e || e === document.body || e === document.documentElement) return null
  const parts: string[] = [], ancestry: string[] = []
  let transparent = [document.body, document.documentElement].some(el => getComputedStyle(el).opacity === '0')
  for (let n: Element | null = e; n && n !== document.body; n = n.parentElement) {
    if (getComputedStyle(n).opacity === '0') transparent = true
    const tag = /^[a-z][a-z0-9-]*$/.test(n.localName) ? n.localName : '*'
    const children = n.parentElement ? Array.from(n.parentElement.children) : []
    // 与测量阶段的完整 DOM 索引一致，隐藏兄弟和不同标签也计入 nth-child。
    ancestry.unshift(children.length>1 ? tag+':nth-child('+(children.indexOf(n)+1)+')' : tag)
    const siblings = children.filter(child => child.localName === tag)
    parts.unshift(siblings.length > 1 ? tag + ':nth-of-type(' + (siblings.indexOf(n) + 1) + ')' : tag)
  }
  const own=e.getBoundingClientRect()
  // 文件框经常裁成 1px，焦点环画在关联标签上。只在唯一可见标签处观察变化，
  // Tab 配对仍用实际获得焦点的输入框，不导出上传区域的局部截图。
  const labels=e instanceof HTMLInputElement && e.type==='file' && (transparent || own.width<=1 || own.height<=1)
    ? [...(e.labels ?? [])].filter(l=>l.checkVisibility({opacityProperty:true,visibilityProperty:true}) && l.getClientRects().length)
    : []
  const proxy=labels.length===1?labels[0]:undefined
  const r=proxy?.getBoundingClientRect() ?? own
  const left = Math.max(0, r.left), right = Math.min(innerWidth, r.right)
  const top = Math.max(0, r.top), bottom = Math.min(innerHeight, r.bottom)
  const visible = right > left && bottom > top && (!!proxy || !transparent)
  // 命中测试只能提供线索。可穿透的控件或透明遮罩无法靠命中点判定。
  const points = [0.05, 0.5, 0.95]
  const covered = visible && getComputedStyle(proxy ?? e).pointerEvents !== 'none' && points.every(x => points.every(y => {
    const hit = document.elementFromPoint(left + x * (right - left), top + y * (bottom - top))
    return !e.contains(hit) && !proxy?.contains(hit)
  }))
  const manual = e.matches('textarea,iframe,video,audio') || (e instanceof HTMLElement && e.isContentEditable)
    || (e instanceof HTMLInputElement && !['checkbox', 'radio', 'submit', 'reset', 'image', 'button'].includes(e.type))
  const x = Math.max(0, Math.floor(left) - 12), y = Math.max(0, Math.floor(top) - 12)
  const clip = { x, y, width: Math.min(innerWidth, Math.ceil(right) + 12) - x, height: Math.min(innerHeight, Math.ceil(bottom) + 12) - y }
  // 单独走查时也不能借用隐藏副本的 ID。带编号的完整 ID 保留原来的后备匹配。
  const value = Element.prototype.getAttribute.call(e,'id')
  const id = value && document.querySelectorAll('#'+CSS.escape(value)).length===1 ? value : ''
  return { id, anchor:['html','body',...ancestry].join(' > '), path: ['body', ...parts].join(' > '), clip, manual:manual && !proxy, obscured: !visible || covered, scrollX, scrollY,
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
    if (!target) return initial ? {stops,complete:false,reason:'initial'} : {stops,complete:true}
    const { id, path, clip } = target
    if (stops.some(s => s.path === path)) return {stops,complete:false,reason:'repeated'}
    if (stops.length >= limit) return {stops,complete:false,reason:'limit'}
    options.onStep?.(step)
    const stop: Stop = { step, path, id, anchor:target.anchor, status: target.obscured ? 'obscured' : 'manual' }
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

// 相邻两步的最近公共容器。跨列回到顶部、换行回到行首都可以是自然的阅读顺序，
// 只有两个布局项在另一轴上充分对齐，且实际焦点也沿同一方向回跳时才提醒。
function backtracks({m,nodes,locate}:ReturnType<typeof positions>, stops: Stop[]) {
  const jumps = new Map<Stop, {from: Stop; direction:string; locations:IssueLocation[]}>()
  if (!m.tabFlows) return jumps
  const aligned = (x:number, w:number, y:number, h:number) =>
    Math.min(x+w,y+h)-Math.max(x,y) >= Math.min(w,h)/2
  for (let i=1; i<stops.length; i++) {
    const from=stops[i-1], to=stops[i]
    if (!from.step || from.status==='obscured' || to.status==='obscured') continue
    const a=nodes.get(from.path), b=nodes.get(to.path)
    if (!a?.seen || !b?.seen || a.pinned || b.pinned) continue
    const left=from.path.split(' > '), right=to.path.split(' > ')
    let common=0
    while (common<left.length && left[common]===right[common]) common++
    if (common===left.length || common===right.length) continue
    const flow=m.tabFlows[left.slice(0,common).join(' > ')]
    if (!flow) continue
    const first=nodes.get(left.slice(0,common+1).join(' > '))?.rect
    const second=nodes.get(right.slice(0,common+1).join(' > '))?.rect
    if (!first || !second) continue
    let direction=''
    if (aligned(first.x,first.w,second.x,second.w) && second.y+second.h<=first.y && b.rect.y+b.rect.h<=a.rect.y) {
      direction='上'
    } else if (aligned(first.y,first.h,second.y,second.h) && aligned(a.rect.y,a.rect.h,b.rect.y,b.rect.h)) {
      if (flow==='ltr' && second.x+second.w<=first.x && b.rect.x+b.rect.w<=a.rect.x) direction='左'
      if (flow==='rtl' && first.x+first.w<=second.x && a.rect.x+a.rect.w<=b.rect.x) direction='右'
    }
    if (direction) jumps.set(to,{from,direction,locations:[locate(from,'tabFrom'),locate(to,'tabTo')]})
  }
  return jumps
}

// 优先匹配两份完整文档中的同一控件。只看按到的焦点会把截断、隐藏或禁止 Tab 的
// 控件错配给占据原位置的另一项。两个方向都预留位置，未走到的焦点不进入配对。
function matchStops(before:Walk, after:Walk, origins?:Map<string,string>) {
  const pairs = new Map<Stop, Stop>()
  const pending = new Set(after.stops)
  const reserved = new Set(origins?.values())
  if (origins) {
    const oldByAnchor = new Map(before.stops.map(s=>[s.anchor,s]))
    for (const next of after.stops) {
      const original = origins.get(next.anchor)
      const old = original && oldByAnchor.get(original)
      if (old) { pairs.set(old,next); pending.delete(next) }
    }
  }
  // 同类兄弟从一个变成多个时，原路径中的 button 和 button:nth-of-type(1) 指向相同位置。
  const position = (s: Stop) => s.path.replace(/:nth-of-type\(1\)/g, '')
  // 完整索引中能使用的稳定 ID 已经参与消歧，不能再用冲突的 ID 覆盖结果。
  const fallbackId = (s:Stop) => origins && s.id.length>1 && /^[a-z]+([-_][a-z]+)*$/i.test(s.id) ? '' : s.id
  for (const key of [fallbackId, position]) {
    for (const old of before.stops) {
      if (pairs.has(old) || reserved.has(old.anchor) || !key(old)) continue
      const next = [...pending].find(s => !origins?.has(s.anchor) && key(s) === key(old))
      if (next) { pairs.set(old, next); pending.delete(next) }
    }
  }
  return {pairs,pending}
}

function positions(m:Measurement) {
  const nodes=new Map(m.nodes.map(n=>[n.structure ?? n.selector,n]))
  const locate=(s:Stop,annotation?:'tabFrom'|'tabTo'):IssueLocation=>{
    const n=nodes.get(s.path)
    const box=n && issueLocation(m,n,n.shownRect ?? n.rect).box
    return {path:s.path,tabStep:s.step,annotation,box}
  }
  return {m,nodes,locate}
}

type Layout={before:Measurement; after:Measurement; origins:Map<string,string>}
type Coverage = NonNullable<KeyboardReport['coverage']>
function incomplete(before:Walk,after:Walk):Coverage|undefined {
  if (before.complete && after.complete) return
  const notes:string[]=[]
  const limit=before.reason==='limit'?before.stops.length:after.reason==='limit'?after.stops.length:0
  const canExtend=limit>0 && limit<100
  for (const reason of ['limit','initial','repeated'] as const) {
    const sides=[before.reason===reason?'改前':'',after.reason===reason?'改后':''].filter(Boolean)
    if (!sides.length) continue
    const why=reason==='limit'?'达到 '+limit+' 个焦点的上限':reason==='initial'?'有初始焦点，前面的控件可能未经过':'重复到达同一位置'
    notes.push(sides.join('、')+why+'。')
  }
  notes.push(canExtend?'可将上限提高到 100 个焦点后重新比较。':'请在原网页上用 Tab 和 Shift+Tab 手动核对其余入口。')
  return {before:before.reason,after:after.reason,canExtend,note:notes.join('')}
}

// 仅补充局部走查没有覆盖的设置变化。以同一控件的原始位置复查，
// 不把推断加入按键序列，也不重复报告已通过两条路径确认的 tab-removed。
function excludedEntries(layout:Layout,before:Walk,after:Walk,coverage:Coverage) {
  const path=(n:Node)=>n.structure ?? n.selector
  const eligible=(n:Node)=>n.tabEntry && n.seen
  const left=layout.before.nodes.filter(eligible), right=layout.after.nodes.filter(eligible)
  const findings:Finding[]=[]
  if (!right.some(n=>n.tabEntry!.excluded)) return findings
  const {pairs,conflict}=uniquePairs(left,right)
  const used=new Set(pairs.values())
  const available=new Map(right.filter(n=>!used.has(n)).map(n=>[path(n),n]))
  const original=new Set(before.stops.map(s=>s.path))
  const reached=new Set(after.stops.filter(s=>s.step>0).map(s=>s.path))
  for (const old of left) {
    if (old.tabEntry!.excluded || (before.complete && !original.has(path(old))) ||
        (after.complete && original.has(path(old)))) continue
    const now=pairs.get(old) ?? (conflict?undefined:available.get(path(old)))
    if (!now?.tabEntry?.excluded || now.tabEntry.kind!==old.tabEntry!.kind || reached.has(path(now))) continue
    const reason=now.tabEntry.excluded==='inert'?'处于 inert 区域内':'的 tabindex 变为负数'
    const position=issueLocation(layout.after,now,now.shownRect ?? now.rect)
    position.path=path(now)
    fromOriginal(position,old)
    findings.push({rule:'tab-excluded',level:'warn',locations:[position],
      message:now.tabEntry.kind+reason+'，可能无法再用 Tab 到达。按键走查未覆盖完整路径。',
      testHint:coverage.canExtend?'提高焦点上限后重新比较，检查是否仍能用键盘完成操作。':'在原网页上用 Tab 和 Shift+Tab 核对入口，也请检查是否有等效键盘操作。'})
  }
  return findings
}

export function compareKeyboard(after: Walk, before: Walk = { stops: [], complete: true }, layout?: Layout) {
  const {pairs,pending}=matchStops(before,after,layout?.origins)
  const oldPosition=layout && positions(layout.before), newPosition=layout && positions(layout.after)
  const original = oldPosition && backtracks(oldPosition,before.stops)
  const current = newPosition && backtracks(newPosition,after.stops)
  const findings: Finding[] = []
  const rows: Row[] = []
  // 路径表使用按键前的原图坐标，滚动到屏外的控件没有标记。内部配对字段不随报告导出。
  const safe = (s:Stop,position?:ReturnType<typeof positions>):Step => {
    const {step,path,status,preview}=s
    const box=position?.locate(s).box
    return {step,path,status,...(preview?{preview}:{}),...(box?{box}:{})}
  }
  let last = -1
  function append(old?: Stop, next?: Stop, previous?: Stop) {
    const issues: string[] = []
    rows.push({ before: old && safe(old,oldPosition), after: next && safe(next,newPosition), issues })
    const warn = (rule: string, message: string, locations?:IssueLocation[]) => {
      if (!locations) {
        const location:IssueLocation = next
          ? newPosition?.locate(next) ?? {path:next.path}
          : {...oldPosition?.locate(old!),path:old!.path,source:'previous'}
        if (next) fromOriginal(location,old?.path)
        locations=[location]
      }
      issues.push(rule)
      findings.push({ rule, level: 'warn', message, locations })
    }
    const label = (s: Stop) => s.step ? '第 ' + s.step + ' 次按 Tab' : '页面初始焦点'
    if (!next) {
      if (after.complete) warn('tab-removed', '改前' + label(old!) + ' 可到达的控件已不在路径中，请核对是否移除、禁用或另有键盘入口')
      return
    }
    if (old) {
      if (next.step < last) warn('tab-order', label(next) + ' 到达的控件顺序改变，原为' + label(old) + '，请核对阅读顺序')
      last = Math.max(last, next.step)
      // 只补充两边实际经过同一对相邻控件的情况。变序、初始焦点和截断处不猜测。
      const jump=current?.get(next)
      if (jump && previous && previous.step && pairs.get(previous)===jump.from && !original?.has(old)) {
        fromOriginal(jump.locations[0],previous.path)
        fromOriginal(jump.locations[1],old.path)
        warn('tab-backtrack', '从 Tab '+jump.from.step+' 到 Tab '+next.step+'，焦点向'+jump.direction+'回跳。请核对操作顺序是否容易跟随。',jump.locations)
      }
    }
    if (old?.status === next.status || (!old && !before.complete)) return
    if (next.status === 'unchanged') warn('focus-invisible', label(next) + ' 时，控件获得焦点前后画面相同，请确认焦点位置是否清晰')
    if (next.status === 'obscured') warn('focus-obscured', label(next) + ' 时，控件可能被遮挡或不可见，请检查浮层和滚动区域')
  }
  before.stops.forEach((old,i) => append(old, pairs.get(old), before.stops[i-1]))
  for (const next of pending) append(undefined, next)
  const coverage=incomplete(before,after)
  if (layout && coverage) findings.push(...excludedEntries(layout,before,after,coverage))
  const keyboard: KeyboardReport = { beforeComplete: before.complete, afterComplete: after.complete, rows, ...(coverage?{coverage}:{}) }
  return { keyboard, findings }
}
