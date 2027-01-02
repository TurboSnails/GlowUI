// 从真实渲染结果取数：可见文字、图片、几何和样式。检查与提示词都基于这份数据，不做 HTML 关键词统计。
import type { ImageName } from './image-names.ts'
import type { ComparedLink, Destination } from './link-comparison.ts'
import { settleAnimations, type MotionSample } from './motion.ts'
import { ariaOptions } from './aria-options.ts'
import type { Binding, EnterRoute, Submission, SubmissionRoute } from './form-submission.ts'
import type { Choice } from './select-options.ts'
import type { InputLimits } from './input-limits.ts'
import type { FilePicker } from './file-picker.ts'
import type { InputHints } from './input-hints.ts'
import type { Page } from 'playwright-core'
import { pauseTransitions } from './browser.ts'
import { rememberAuditAnchors, rememberIdentifiers } from './interaction-pairs.ts'

export const STYLE_PROPS = [
  'font-size', 'font-weight', 'line-height', 'letter-spacing', 'color', 'opacity',
  'background-color', 'background-image',
  'padding-top', 'padding-right', 'padding-bottom', 'padding-left',
  'margin-top', 'margin-right', 'margin-bottom', 'margin-left', 'row-gap', 'column-gap',
  'border-top-width', 'border-right-width', 'border-bottom-width', 'border-left-width',
  'border-top-color', 'border-right-color', 'border-bottom-color', 'border-left-color',
  'border-top-left-radius', 'border-top-right-radius', 'border-bottom-right-radius', 'border-bottom-left-radius', 'box-shadow',
  'text-align', 'justify-content', 'align-items', 'max-width', 'min-height', 'font-variant-numeric',
] as const

export type Rect = { x: number; y: number; w: number; h: number }
export type GroupTarget = {path:string; labels:string[]; legend?:string}
export type Node = {
  /** 渲染顺序编号，仅在同一份测量里有效。 */
  ref: string
  selector: string
  /** 阅读检查使用不含 ID 的结构路径，用于把标注对应到当前元素。 */
  structure?: string
  control?: boolean
  /** 规范验收和修正时记录可命中控件的精确视口坐标。间距边界不能按截图倍率或四舍五入后的框判断。 */
  tapBox?: Rect & { path:string }
  /** 位移检查所需的未舍入坐标。可复用 tapBox 或常规矩形时省略。 */
  shiftBox?: Rect
  /** 隐藏溢出导致控件外框被裁切，供修正前后按结构配对。 */
  clippedTapPath?: string
  /** 单边裁切时记录实际容器和可尝试收紧的对侧内边距。仅用于预览试算。 */
  tapClip?: {owner:string; padding:string; amount:number}
  tabEntry?: {kind:string; excluded?:'inert'|'tabindex'}
  graphic?: boolean
  /** 仅记录结构路径。空数组也可能有 aria-description 或 title 提供的说明。 */
  descriptionTargets?: string[]
  errorTargets?:string[]
  groupTargets?:GroupTarget[]
  tag: string
  /** 最近的语义区域，仅用于分组展示。 */
  region: string
  /** 自身与上层的标签和类名。路径相同且样式相同的元素视为同类。 */
  kind: string
  /** 元素自身的文字，不含子元素。 */
  text: string
  image: string | null
  imageBroken: boolean
  /** SVG 用到 currentColor，文字颜色会改变图标外观。 */
  usesColor: boolean
  rect: Rect
  /** 只有元素被滚动区或祖先容器部分裁切时才记录可见部分。 */
  shownRect?: Rect
  /** 没有被滚动区或裁切容器完全挡住。 */
  seen: boolean
  /** 固定或吸附在屏幕上，不随内容滚动。 */
  pinned: boolean
  /** 自身文字的外框，已去掉行框上下的空白。 */
  textRect: Rect | null
  /** 扣掉滚动区和裁切容器遮住的部分后，文字真正露出来的范围。 */
  shownText: Rect | null
  /** 文字被自身或祖先裁切的像素数，取最大方向。 */
  clipped: number
  /** 阅读检查中，同一元素连续两行的文字框明显互相侵入。 */
  tightLines?: boolean
  /** 只在阅读检查中记录各方向是否放不下，不导出测得的字宽。 */
  readingControl?:{kind:'select'|'button'|'placeholder'|'value';horizontal:boolean;vertical:boolean;selection?:string}
  /** 文字下方最近的不透明纯色；遇到图片或渐变时为 null，不猜。 */
  backdrop: string | null
  /** 提供文字底色的最近不透明元素。与文字自身的稳定 ID 可以不同。 */
  backdropOwner?: string
  /** 仅用于设计规范核对，不加入补丁分组和样式变动判断。 */
  sharedControl?: string
  /** 控件内部唯一一处标签的节点序号，多处时为 -1。 */
  sharedLabel?: number
  designComponent?: string
  designTypography?: string
  fontFamily?: string
  gapLayout?: boolean
  /** 核对规范和预览时将按钮对应到排列容器。固定单行还可估算裁切前的间距上限。 */
  gapFlow?: {path:string; vertical:boolean; cap?:{axis:string; maximum:number}}
  style: Record<string, string>
  /** 选中、勾选、展开等语义状态。 */
  state: string
  /** 自身和祖先上会遮挡或改写可见内容的样式。 */
  veil: string
  /** 表格单元格在第几列，从 1 起。 */
  col?: number
  /** 它表示的内容：自身文字；图标、圆点和外框则取里面或紧挨着的短文字。用来只改“已取消”这样的某一种。 */
  about?: string
}
export type PageTheme = {source:'data-theme'|'data-bs-theme'|'class';dark:boolean}
/** top：当前滚动到的位置。节点坐标是整页坐标。step：翻一屏滚动多少。lead：滚动区上方固定不动的高度。 */
export type Measurement = { pageTheme?:PageTheme; rootFontSize?: number; tabFlows?:Record<string,string>; width: number; height: number; top: number; step?: number; lead?: number; scrollWidth: number; scrollHeight: number; nodes: Node[]; motion?:MotionSample[] }

export const screens = (m: Measurement) => 1 + Math.max(0, Math.ceil((m.scrollHeight - m.height) / (m.step ?? m.height)))

/** 后台和 App 式页面常常整页不滚，内容在一个占据大半画面的滚动区里。找到它，之后当作整页滚动对待。在页面里运行，不能引用外部变量。 */
export function findScroller(): Element | null {
  const W = innerWidth, H = innerHeight
  if (document.documentElement.scrollHeight - H > H * 0.1) return null
  let best: Element | null = null, most = W * H * 0.5
  for (const e of document.body.querySelectorAll('*')) {
    if (e.scrollHeight - e.clientHeight <= H * 0.1 || !/auto|scroll/.test(getComputedStyle(e).overflowY) || e instanceof HTMLTextAreaElement) continue
    const r = e.getBoundingClientRect(), area = Math.max(0, Math.min(r.right, W) - Math.max(r.left, 0)) * Math.max(0, Math.min(r.bottom, H) - Math.max(r.top, 0))
    if (area > most && e.checkVisibility({ visibilityProperty: true, opacityProperty: true })) { best = e; most = area }
  }
  return best
}
const MAIN = 'data-glowui-main'
/** 只在页面刚打开时认一次，之后样式改动不会换成别的滚动区。 */
export const markScroller = (page: Page) => page.evaluate(`(() => { const d = document.documentElement; if (d.hasAttribute('${MAIN}-done')) return; d.setAttribute('${MAIN}-done', ''); (${findScroller})()?.setAttribute('${MAIN}', '') })()`)

/** 把页面（或主滚动区）滚到某个位置，返回实际位置。 */
export async function scrollPage(page: Page, y: number): Promise<number> {
  await markScroller(page)
  return page.evaluate(([y, main]) => {
    const e = document.querySelector(`[${main}]`)
    if (!e) { scrollTo({ top: y as number, behavior: 'instant' }); return scrollY }
    e.scrollTo({ top: y as number, behavior: 'instant' }); return e.scrollTop
  }, [y, MAIN] as const)
}

// 只在文件对照或改源码核对期间持有。原文不进入比较用的 Measurement 或检查提示。
export type ComparedField = {
  index:number; type:string; value:string; checked?:boolean; extra?:Rect[]
  limits?:InputLimits
  hints?:InputHints
  options?:Choice[]; selection?:string; incomplete?:'missing'|'loading'|'empty'|'partial'
  disabled?:boolean; writable?:boolean; required?:boolean; multiple?:boolean
}

// 阅读报告使用结构路径。修正预览也测量行距和控件，但要沿用出稿时的 CSS 选择器。
export type ReadingMeasurement = boolean | 'preview'
export async function measure(page: Page, forReading:ReadingMeasurement = false, withPaths = false): Promise<Measurement> {
  return (await measurePage(page,forReading,withPaths)).m
}

export function measureComparison(page:Page) {
  return measurePage(page,false,true,'file')
}

export type ComparedPage = {m:Measurement; imageNames?:ImageName[]; fields:ComparedField[]; submission:Submission; links:ComparedLink[]}
export async function measurePage(page:Page,forReading:ReadingMeasurement,withPaths:boolean,mode?:'file'|'project'|'rewrite',spacing=false):Promise<ComparedPage> {
  // 过渡动画没走完时读到的是旧值，会把生效的改动误判为没生效。
  await pauseTransitions(page)
  await markScroller(page)
  // 淡入动画的第一帧是全透明的，这时测量会以为内容不见了。与截图的处理一致：有终点的走到终点，无限循环的回到静止状态。
  const animations=await page.evaluateHandle(settleAnimations)
  const widgets=mode && mode!=='rewrite' ? await page.evaluateHandle(ariaOptions).catch(async e=>{await animations.dispose(); throw e}) : null
  const {identities,nativeKeys,anchors,...result}=await page.evaluate(([props, mainAttr, reading, paths, capture, aria, animated, targets]: readonly [readonly string[], string, ReadingMeasurement, boolean, 'file'|'project'|'rewrite'|undefined, ReturnType<typeof ariaOptions>|null, ReturnType<typeof settleAnimations>, boolean]) => {
    const comparing = capture==='rewrite' ? undefined : capture
    const main = document.querySelector(`[${mainAttr}]`), down = scrollY + (main?.scrollTop ?? 0)
    const round = (n: number) => Math.round(n * 10) / 10
    // 文件对照的遮盖和定位以截图左沿为零点，冻结网页可能恢复了横向滚动位置。
    const leftOffset = comparing==='file' ? 0 : scrollX
    const box = (r: DOMRect) => ({ x: round(r.x + leftOffset), y: round(r.y + down), w: round(r.width), h: round(r.height) })
    // 框架自动生成的 id（如 React 的 _r_p_、rc-tabs-3）每次加载都会变，只用纯单词的 id。
    const stableId = (id: string) => /^[a-z]+([-_][a-z]+)*$/i.test(id) && id.length > 1
    const selectorOf = (el: Element, structural = reading===true): string => {
      const parts: string[] = []
      for (let e: Element | null = el; e && e !== document.documentElement; e = e.parentElement) {
        if (!structural && stableId(e.id) && document.querySelectorAll('#' + CSS.escape(e.id)).length === 1) { parts.unshift('#' + CSS.escape(e.id)); break }
        const tag = e.tagName.toLowerCase()
        const same = e.parentElement ? [...e.parentElement.children].filter((c) => c.tagName === e!.tagName) : [e]
        parts.unshift(same.length > 1 ? `${tag}:nth-of-type(${same.indexOf(e) + 1})` : tag)
      }
      return parts.join(' > ')
    }
    const measuredSelectors=new WeakMap<Element,string>()
    const backdropOf = (el: Element) => {
      let unknown=false
      for (let e: Element | null = el; e; e = e.parentElement) {
        const s = getComputedStyle(e)
        if (s.backgroundImage !== 'none' || Number(s.opacity) < 1) unknown=true
        const bg = rgb(s.backgroundColor), alpha = bg.match(/^rgba\(.*,\s*([\d.]+)\)$/)
        // 透明叠层下仍要知道哪个底色受到了修改，但不猜合成后的对比度。
        if (!alpha) return {backdrop:unknown?null:bg,backdropOwner:measuredSelectors.get(e)}
        if (Number(alpha[1]) > 0) unknown=true
      }
      return {backdrop:unknown?null:'rgb(255, 255, 255)'}
    }
    const regionOf = (el: Element): string => {
      const r = el.closest('[data-region],header,nav,section,article,aside,footer,main')
      return r ? r.getAttribute('data-region') || r.getAttribute('aria-label') || r.id || r.tagName.toLowerCase() : 'page'
    }
    const kindOf = (el: Element) => {
      const parts: string[] = []
      for (let e: Element | null = el; e && e !== document.body && parts.length < 6; e = e.parentElement) parts.unshift([e.tagName.toLowerCase(), ...[...e.classList].sort()].join('.'))
      return parts.join('>')
    }
    const digest = (t: string) => { let h = 5381; for (const ch of t.replace(/\s+/g, ' ').trim()) h = ((h * 33) ^ ch.charCodeAt(0)) >>> 0; return h.toString(36) }
    /** 图表库每次给内部元素随机编号。自己定义的编号按出现顺序统一；引用外部图标（use href="#icon-x"）的照常比较。 */
    const shapeOf = (el: Element) => {
      const ids = [...el.querySelectorAll('[id]')].map((e) => e.id).filter(Boolean), at = new Map(ids.map((id, i) => [id, `@${i}`]))
      return el.innerHTML.replace(/(\sid="|href="#|url\((?:&quot;|["'])?#)([^"')&]+)/g, (m, head, id) => (at.has(id) ? head + at.get(id) : m)).replace(/\sclass="[^"]*"/g, (c) => c.replace(/[\w-]*\d{3,}[\w-]*/g, ''))
    }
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
    /** Web Component 画在影子 DOM 里的文字。外层自己的文字只有被 slot 接住才会显示。 */
    const shadowText = (root: ShadowRoot | Element): string => [...root.childNodes].map((n) => {
      if (n.nodeType === 3) return n.textContent
      if (!(n instanceof Element) || ['STYLE', 'SCRIPT', 'TEMPLATE'].includes(n.tagName) || !n.checkVisibility()) return ''
      return (n.shadowRoot ? shadowText(n.shadowRoot) : '') + shadowText(n)
    }).join(' ')
    /** 真正会裁切该元素的容器。绝对定位会越过未定位的祖先，固定定位越过全部；body 的滚动属于视口。 */
    const clipsOf = (el: Element) => {
      const out: { el:Element; o: CSSStyleDeclaration; b: DOMRect }[] = []
      let skip = false
      for (let e: Element | null = el; e && e !== document.body; e = e.parentElement) {
        const o = getComputedStyle(e)
        if (skip && o.position === 'static' && o.transform === 'none') continue
        skip = false
        if (o.overflowX !== 'visible' || o.overflowY !== 'visible') out.push({ el:e, o, b: e.getBoundingClientRect() })
        if (o.position === 'fixed') break
        skip = o.position === 'absolute'
      }
      return out
    }
    const pinned = (el: Element) => { if (main && !main.contains(el)) return true; for (let e: Element | null = el; e; e = e.parentElement) if (/fixed|sticky/.test(getComputedStyle(e).position)) return true; return false }
    // Tailwind 4 等会算出 oklch()、color()，统一换成 rgb，对比度才算得出来，模型也更好理解。
    const known = new Map<string, string>(), pen = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true })
    const rgb = (v: string) => v.replace(/\b(?:oklch|oklab|lab|lch|color)\([^()]*\)/g, (c) => {
      if (known.has(c)) return known.get(c)!
      let out = c
      if (pen) { pen.clearRect(0, 0, 1, 1); pen.fillStyle = c; pen.fillRect(0, 0, 1, 1); const [r, g, b, a] = pen.getImageData(0, 0, 1, 1).data; out = a === 255 ? `rgb(${r}, ${g}, ${b})` : `rgba(${r}, ${g}, ${b}, ${Math.round(a! / 2.55) / 100})` }
      known.set(c, out)
      return out
    })
    const nodes: any[] = [], fields:ComparedField[] = [], motion:MotionSample[]=[]
    const identities:[number,string[]][]=[]
    // 不可见副本也会让标识产生歧义。沿用选择器的 ID 筛选，排除框架生成的动态编号。
    const unique=new Map<string,Element|null>()
    if (capture) for (const el of document.querySelectorAll('[id],[data-testid]')) {
      const test=Element.prototype.getAttribute.call(el,'data-testid'), id=Element.prototype.getAttribute.call(el,'id')
      for (const key of [test?.trim() && 'test:'+test,id && stableId(id) && 'id:'+id]) {
        if (key) unique.set(key,unique.has(key)?null:el)
      }
    }
    const byElement=new Map<Element,string[]>()
    for (const [key,el] of unique) if (el) {
      if (!byElement.has(el)) byElement.set(el,[])
      byElement.get(el)!.push(key)
    }
    // 列表和表格中，同一操作的测试标识可以逐行复用。先确定最近的行，再在行内辨认控件。
    // 独立的全局标识仍然优先。内部嵌套的无标识行不能借用外层行的身份。
    if (capture && byElement.size) {
      const rows='li,tr,article,[role="row" i],[role="listitem" i],[role="article" i]'
      const groups=new Map<Element,Map<string,Element|null>>()
      const steps=new Map<Element,string>()
      function step(el:Element) {
        if (!steps.has(el)) {
          const siblings=Array.from(el.parentElement!.children)
          const totals=new Map<string,number>(),seen=new Map<string,number>()
          for (const node of siblings) totals.set(node.localName,(totals.get(node.localName) ?? 0)+1)
          for (const node of siblings) {
            const tag=node.localName,index=(seen.get(tag) ?? 0)+1
            seen.set(tag,index)
            steps.set(node,tag+':'+index+'/'+totals.get(tag))
          }
        }
        return steps.get(el)!
      }
      for (const el of document.querySelectorAll('a,button,input,select,textarea,label,summary,img,svg,[role],[data-testid],[tabindex],[contenteditable]')) {
        if (Element.prototype.matches.call(el,rows)) continue
        const row=Element.prototype.closest.call(el,rows)
        if (!row || !byElement.has(row)) continue
        const test=Element.prototype.getAttribute.call(el,'data-testid')
        let local:string
        if (test?.trim()) local='test:'+test
        else {
          if (byElement.has(el) || stableId(Element.prototype.getAttribute.call(el,'id') ?? '')) continue
          const path:string[]=[]
          for (let node=el;node!==row;node=node.parentElement!) path.push(step(node))
          local='path:'+JSON.stringify(path)
        }
        if (!groups.has(row)) groups.set(row,new Map())
        const children=groups.get(row)!
        children.set(local,children.has(local)?null:el)
      }
      for (const [row,children] of groups) {
        for (const [local,el] of children) if (el) {
          // 全局 ID 对应的控件即使跨行移动，也不应被同名的局部操作留在原行。
          if (byElement.get(el)?.some(key=>key.startsWith('id:'))) continue
          const prefix=local.startsWith('path:') ? 'row-path:' : 'row-test:'
          const scoped=byElement.get(row)!.map(key=>prefix+JSON.stringify([key,local]))
          byElement.set(el,[...(byElement.get(el) ?? []),...scoped])
        }
      }
    }
    // axe 的 ancestry 按所有同级元素编号，与样式选择器的 nth-of-type 不同。
    // 缓存父路径和同级序号，长列表中每组兄弟节点只遍历一次。
    const anchors:[string,string[]][]=[]
    if (capture==='file' && byElement.size) {
      const paths=new Map<Element,string>(),order=new Map<Element,number>()
      const ancestry=(el:Element):string=>{
        const known=paths.get(el)
        if (known) return known
        const parent=el.parentElement
        let name=el.localName
        if (parent && parent.children.length>1 && name!=='body' && name!=='head') {
          if (!order.has(el)) Array.from(parent.children).forEach((child,i)=>order.set(child,i+1))
          name+=':nth-child('+order.get(el)+')'
        }
        const path=parent ? ancestry(parent)+' > '+name : name
        paths.set(el,path)
        return path
      }
      for (const [el,keys] of byElement) anchors.push([ancestry(el),keys])
    }
    const owners = new Map((capture ? [...document.querySelectorAll('form')] : []).map((form,i)=>[form,i]))
    // 表单可能有名为 id、method 的字段。读取原生属性避免被同名控件覆盖。
    const attr = (form:HTMLFormElement,key:string) => Element.prototype.getAttribute.call(form,key)
    const submission:Submission = { forms:[...owners.keys()].map(form=>attr(form,'id') ?? ''), bindings:[], uploads:[], unlinkedFiles:[] }
    const nativeKeys:[number,string[]][]=[]
    const labelNodes=new Map<HTMLLabelElement,number>()
    const controlNodes=new Map<Element,number>()
    const files=new Map<HTMLInputElement,FilePicker>()
    // 可见标签可以调用没有布局框的文件选择器。只读取原生关联和设置，不访问文件列表。
    function recordUpload(el:Element,index:number) {
      const control=el instanceof HTMLLabelElement?el.control:el
      if (!(control instanceof HTMLInputElement) || control.type!=='file') return
      let picker=files.get(control)
      if (!picker) {
        picker={
          ordinal:files.size+1,labels:[],keys:byElement.get(control) ?? [],
          owner:control.form ? owners.get(control.form) : undefined,name:control.name,
          disabled:control.matches(':disabled'),required:control.required,
          multiple:control.multiple,directory:control.webkitdirectory,
          accept:control.accept,capture:control.getAttribute('capture'),
        }
        files.set(control,picker)
        submission.uploads.push(picker)
      }
      if (el===control) picker.index=index
      else picker.labels.push(index)
    }
    const sequence = new Map<number,{fields:number;buttons:number}>()
    type Button=HTMLButtonElement|HTMLInputElement
    const defaults=new Map<HTMLFormElement,Button>(), visibleButtons=new Map<Button,number>()
    const textInputs=new Set<HTMLInputElement>(), countsByForm=new Map<HTMLFormElement,number>()
    // 默认按钮按文档顺序确定，包括隐藏的、禁用的和通过 form 属性关联的按钮。
    if (owners.size) for (const el of document.querySelectorAll<Button>('input,button')) {
      const form=el.form
      if (!form) continue
      if ((el.type==='submit' || el.type==='image') && !defaults.has(form)) defaults.set(form,el)
      if (el instanceof HTMLInputElement && /^(text|search|tel|url|email|password|number)$/.test(el.type)) {
        countsByForm.set(form,(countsByForm.get(form) ?? 0)+1)
        if (!el.matches(':disabled')) textInputs.add(el)
      }
    }
    function route(form:HTMLFormElement,button?:Button):SubmissionRoute {
      const setting=(name:string)=>button?.getAttribute('form'+name) ?? attr(form,name)
      const method=setting('method')?.toLowerCase()
      const result:SubmissionRoute={
        method:method==='post'?'POST':method==='dialog'?'DIALOG':'GET',
        skipValidation:!!button?.formNoValidate || attr(form,'novalidate')!==null
      }
      if (result.method==='DIALOG') return result
      const target=setting('target') ?? defaultTarget ?? ''
      // 空 action 指向当前文档，不能用 base 代替。HTTP GET 会重建查询串。
      const dest=resolveTarget(setting('action') || location.href,target,null,result.method)
      result.site=dest.site
      result.path=dest.path
      result.query=dest.query
      result.hash=dest.hash
      result.target=dest.target
      if (result.method==='POST') {
        const type=setting('enctype')?.toLowerCase()
        result.encoding=type==='multipart/form-data' || type==='text/plain'?type:'application/x-www-form-urlencoded'
      }
      return result
    }
    const enterRoutes=new Map<HTMLFormElement,EnterRoute|null>()
    function enterRoute(form:HTMLFormElement):EnterRoute|null {
      if (enterRoutes.has(form)) return enterRoutes.get(form)!
      const button=defaults.get(form)
      let value:EnterRoute|null=null
      if (button ? !button.matches(':disabled') : countsByForm.get(form)===1) {
        value={route:route(form,button)}
        if (button?.name) {
          value.name=button.name
          if (button.type==='submit') value.value=button.value
        }
      }
      enterRoutes.set(form,value)
      return value
    }
    function recordBinding(el:Element,index:number) {
      if (!(el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement || el instanceof HTMLButtonElement)) return
      const form=el.form, owner=form && owners.get(form)
      if (!form || owner==null || el.type==='button') return
      const kind=el.type==='submit' || el.type==='image' || el.type==='reset' ? el.type : 'field'
      const counts=sequence.get(owner) ?? {fields:0,buttons:0}
      const ordinal=kind==='field' ? ++counts.fields : ++counts.buttons
      sequence.set(owner,counts)
      const entry:Binding={index,owner,ordinal,kind,name:kind==='reset'?'':el.name,disabled:el.matches(':disabled')}
      // 只读 DOM。new FormData(form) 会运行应用的 formdata 监听器。
      if ((kind==='submit' || kind==='image') && (el instanceof HTMLInputElement || el instanceof HTMLButtonElement)) {
        if (kind==='submit' && el.name) entry.value=el.value
        visibleButtons.set(el,index)
        entry.route=route(form,el)
      }
      if (el instanceof HTMLInputElement && textInputs.has(el)) entry.enter=enterRoute(form)
      submission.bindings.push(entry)
    }
    const links:ComparedLink[]=[]
    let ordinal=0, base=document.baseURI
    // 静态页面的 CSP 禁止 base 改写素材请求。只在内存中解析作者为链接指定的基准地址。
    if (capture && capture!=='project') {
      const declared=document.querySelector('base[href]')?.getAttribute('href')
      if (declared) try {
        const url=new URL(declared,location.href)
        if (!['javascript:','data:'].includes(url.protocol)) base=url.href
      } catch { /* 无效基准按页面地址解析 */ }
    }
    const defaultTarget=capture && document.querySelector('base[target]')?.getAttribute('target')
    function destination(el:HTMLAnchorElement):Destination|null {
      const raw=el.getAttribute('href')
      if (raw===null) return null
      return resolveTarget(raw,el.getAttribute('target') ?? defaultTarget ?? '',el.getAttribute('download'))
    }
    function resolveTarget(raw:string,target:string,download:string|null,method?:SubmissionRoute['method']):Destination {
      const open=/^_(self|blank|parent|top)$/i.test(target)?target.toLowerCase():target || '_self'
      try {
        const url=new URL(raw,base)
        if (method==='GET' && ['http:','https:','data:'].includes(url.protocol)) url.search=''
        // 各轮开发服务器端口可能不同，站内链接只需比较相对本站的目标。
        const origin=url.origin===location.origin?'':url.origin==='null'?url.protocol:url.origin
        const site=JSON.stringify([origin,url.username,url.password])
        // URL.hash 和 URL.search 会丢掉空的分隔符。href="#" 和 href="" 的导航行为不同。
        const pageURL=url.href.split('#',1)[0]!, hash=url.href.slice(pageURL.length)
        const query=pageURL.includes('?') ? pageURL.slice(pageURL.indexOf('?')) : ''
        let anchored=false
        if (!method && hash && pageURL===location.href.split('#',1)[0]) {
          let id=hash.slice(1).split(':~:')[0]!
          try { id=decodeURIComponent(id) } catch { /* 保留字面值 */ }
          anchored=!!id && (id.toLowerCase()==='top' || !!document.getElementById(id) || [...document.getElementsByName(id)].some(n=>n instanceof HTMLAnchorElement))
        }
        return {site,path:url.pathname,query,hash,target:open,download,anchored}
      } catch { return {site:'invalid',path:raw,query:'',hash:'',target:open,download,anchored:false} }
    }
    // 让浏览器解析日历、时间和小数。探测用的输入框不挂入文档，也不改动页面自己的字段。
    const probes=new Map<string,HTMLInputElement>()
    function numeric(type:string,raw:string|null) {
      if (!raw) return
      let probe=probes.get(type)
      if (!probe) {
        probe=document.createElement('input')
        probe.type=type
        probes.set(type,probe)
      }
      probe.value=raw
      const n=probe.valueAsNumber
      return Number.isFinite(n)?n:undefined
    }
    function limits(el:HTMLInputElement|HTMLTextAreaElement):InputLimits|undefined {
      if (!el.willValidate) return
      const type=el.type
      if (/^(textarea|text|search|email|password|tel|url)$/.test(type)) {
        const data:InputLimits={type}
        if (el.minLength>0) data.minLength=el.minLength
        if (el.maxLength>=0) data.maxLength=el.maxLength
        const pattern=el instanceof HTMLInputElement ? el.getAttribute('pattern') : null
        // HTML 仅应用有效的 v 模式表达式。只编译语法，不在用户输入上执行匹配。
        if (pattern!==null) try {new RegExp(pattern,'v');data.pattern=pattern} catch { /* 浏览器忽略无效表达式 */ }
        return data
      }
      if (!(el instanceof HTMLInputElement) || !/^(number|range|date|week|month|time|datetime-local)$/.test(type)) return
      const parser=type==='range'?'number':type
      const min=numeric(parser,el.min), max=numeric(parser,el.max)
      const data:InputLimits={type,min:min ?? (type==='range'?0:undefined),max:max ?? (type==='range'?100:undefined)}
      if (el.step.toLowerCase()!=='any') {
        const time=type==='time' || type==='datetime-local'
        const scale=time?1000:type==='week'?604800000:type==='date'?86400000:1
        const step=numeric('number',el.step)
        data.step=(step && step>0?step:time?60:1)*scale
        data.base=min ?? numeric(parser,el.getAttribute('value')) ?? (type==='week'?-259200000:0)
      }
      return data
    }
    function inputHints(el:HTMLElement):InputHints|undefined {
      const keys={mode:el.inputMode,enter:el.enterKeyHint}
      if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement)) {
        return el.isContentEditable?keys:undefined
      }
      if (el.matches(':disabled') || el.closest('[inert]') || ('readOnly' in el && el.readOnly)) return
      const text=/^(textarea|text|search|email|password|tel|url|number)$/.test(el.type)
      if (!text && !(el instanceof HTMLSelectElement) && !/^(date|week|month|time|datetime-local)$/.test(el.type)) return
      // 使用浏览器规范化后的有效令牌。section-* 是页面自定义的分组名，不作为用户数据用途。
      const inherited=el.form && attr(el.form,'autocomplete')?.toLowerCase()==='off'?'off':'on'
      const fill=el.autocomplete.replace(/^section-\S+ /,'') || inherited
      return text?{...keys,fill}:{fill}
    }
    const groupCache=new Map<Element,GroupTarget>()
    function choiceGroups(el:Element) {
      const groups:GroupTarget[]=[]
      for (let parent=el.parentElement;parent;parent=parent.parentElement) {
        if (!parent.matches('fieldset,[role~="group" i],[role~="radiogroup" i]')) continue
        let target=groupCache.get(parent)
        if (!target) {
          const legend=parent.querySelector(':scope > legend')
          const labels=(parent.getAttribute('aria-labelledby') ?? '').split(/\s+/).filter(Boolean)
            .map(id=>document.getElementById(id)).filter(e=>e && document.body.contains(e)).map(e=>selectorOf(e!,true))
          target={path:selectorOf(parent,true),labels,legend:legend?selectorOf(legend,true):undefined}
          groupCache.set(parent,target)
        }
        groups.push(target)
      }
      return groups
    }
    // about 用于按文字选中同类元素。避免从上层的 textContent 带出已收起的正文。
    const folded=new Set<Element>()
    if (!comparing) for (const section of document.querySelectorAll('details:not([open])')) {
      for (let e:Element|null=section;e && !folded.has(e);e=e.parentElement) folded.add(e)
    }
    // 静态文件对照用截图时的布局核对 Tab 路径，按键后的滚动和焦点样式不改变原坐标。
    const tabFlows:Record<string,string>={}
    const noteFlow=(path:string,s:CSSStyleDeclaration)=>{
      if (s.writingMode==='horizontal-tb' && /^(inline-)?(flex|grid)$/.test(s.display)) tabFlows[path]=s.direction
    }
    if (comparing==='file') noteFlow('body',getComputedStyle(document.body))
    // 只在文件对照的真实按键未走完时使用这些线索。不从 tabindex 推算 Tab 步数。
    // 复合控件经常只保留一个 Tab 入口，内部的方向键切换需人工检查。
    const composites=['toolbar','tablist','listbox','tree','grid','treegrid','menu','menubar','radiogroup','combobox']
      .map(role=>'[role~="'+role+'" i]').join(',')
    const tabEntry=(el:Element):Node['tabEntry']=>{
      if (!(el instanceof HTMLElement) || !el.matches('button,a[href],input,select,textarea,details > summary:first-of-type,[tabindex]') ||
          el.matches(':disabled,input[type="radio" i],input[type="hidden" i]') || el.closest(composites)) return
      const submit=(el instanceof HTMLButtonElement || el instanceof HTMLInputElement) && el.form && (el.type==='submit' || el.type==='image')
      const kind=submit?'提交按钮':el.localName==='button'?'按钮':el.localName==='a'?'链接':
        el.matches('input,select,textarea')?'表单控件':el.localName==='summary'?'折叠标题':'控件'
      return {kind,excluded:el.closest('[inert]')?'inert':el.tabIndex<0?'tabindex':undefined}
    }
    // 原生表单内部的字形不属于 DOM Range。可滚动的输入内容取浏览器实测值，
    // 空框提示和收起的选择框通常不增加 scrollWidth，用当前字体估算单行宽度。
    const readControl=(el:Element,s:CSSStyleDeclaration):Node['readingControl']=>{
      if (!(el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement) ||
          el.clientWidth<=2 || el.clientHeight<=2 || s.writingMode!=='horizontal-tb') return
      const horizontal=el.scrollWidth>el.clientWidth+1
      const vertical=el.scrollHeight>el.clientHeight+1
      let content:string, kind:'select'|'button'|'placeholder'
      if (el instanceof HTMLSelectElement) {
        if (el.multiple || el.size>1 || s.appearance==='base-select') return
        content=el.selectedOptions[0]?.label.trim().replace(/\s+/g,' ') ?? ''
        kind='select'
      } else if (el instanceof HTMLInputElement && ['submit','button','reset'].includes(el.type)) {
        // 空 value 的默认提交文案由浏览器决定。
        if (!el.value) return {kind:'button',horizontal,vertical:false}
        content=el.value
        kind='button'
      } else {
        if (el instanceof HTMLInputElement && !['text','email','url','tel','search'].includes(el.type)) return
        if (el.value) return {kind:'value',horizontal,vertical:el instanceof HTMLTextAreaElement && vertical}
        if (!el.matches(':placeholder-shown') || !el.placeholder.trim()) return
        if (el instanceof HTMLTextAreaElement) return {kind:'placeholder',horizontal,vertical}
        content=el.placeholder
        kind='placeholder'
      }
      if (!content) return
      const font=kind==='placeholder'?getComputedStyle(el,'::placeholder'):s
      if (font.textTransform!=='none' || font.visibility!=='visible' || font.opacity==='0') return
      if (!pen) return
      pen.font=font.font || [font.fontStyle,font.fontWeight,font.fontSize,font.fontFamily].join(' ')
      pen.letterSpacing=font.letterSpacing==='normal'?'0px':font.letterSpacing
      pen.wordSpacing=font.wordSpacing==='normal'?'0px':font.wordSpacing
      const metrics=pen.measureText(content)
      // Chrome 单行输入的 clientWidth 已扣除左右内边距。默认下拉箭头在本机占 16px，
      // 给不同平台留余量，只预留 12px。自绘选择框的内边距已经由页面控制。
      const arrow=kind==='select' && s.appearance==='auto'?12:0
      const width=kind==='placeholder'?el.clientWidth:el.clientWidth-parseFloat(s.paddingLeft)-parseFloat(s.paddingRight)-arrow
      const height=el.clientHeight-parseFloat(s.paddingTop)-parseFloat(s.paddingBottom)
      return {kind,...(kind==='select'?{selection:digest(content)}:{}),horizontal:kind==='button'?horizontal:metrics.width>width+2,
        vertical:metrics.actualBoundingBoxAscent+metrics.actualBoundingBoxDescent>height+2}
    }
    const editors = new Set<HTMLElement>()
    const sharedSelector='button,a[href],input,select,textarea,[role="button"],[role="link"],[role="tab"]'
    const tapSelector='button,a[href],summary,input:is([type=button i],[type=submit i],[type=reset i],[type=image i]),[role~="button" i],[role~="link" i],[role~="tab" i],[role~="switch" i],[role~="menuitem" i]'
    // 仅估算从起点排列、不会伸缩的单排控件。按末端实测余量均分，保留小数和内边距。
    function gapCap(el:Element,r:DOMRect,s:CSSStyleDeclaration) {
      if (!s.display.includes('flex') || s.flexWrap!=='nowrap' || !['normal','flex-start'].includes(s.justifyContent) ||
          s.writingMode!=='horizontal-tb' || s.transform!=='none') return
      const x=s.flexDirection.startsWith('row')
      if (!['hidden','clip'].includes(x?s.overflowX:s.overflowY)) return
      const gap=x?s.columnGap:s.rowGap
      if (!gap.endsWith('px') || el.children.length<2) return
      const reverse=s.flexDirection.endsWith('reverse')!==(x && s.direction==='rtl')
      let room=Infinity
      for (const child of el.children) {
        if (!child.matches(tapSelector)) return
        const c=getComputedStyle(child), box=child.getBoundingClientRect()
        if (!box.width || !box.height || c.flexShrink!=='0' || c.flexGrow!=='0' ||
            c.position!=='static' || c.transform!=='none') return
        const free=x ? reverse?box.left-r.left-parseFloat(s.borderLeftWidth):r.right-box.right-parseFloat(s.borderRightWidth)
          : reverse?box.top-r.top-parseFloat(s.borderTopWidth):r.bottom-box.bottom-parseFloat(s.borderBottomWidth)
        room=Math.min(room,free)
      }
      if (room>=0) return {axis:x?'column-gap':'row-gap',maximum:parseFloat(gap)+room/(el.children.length-1)}
    }
    function tapBox(el:Element,r:DOMRect,s:CSSStyleDeclaration) {
      if (r.left<0 || r.top<0 || r.right>innerWidth || r.bottom>innerHeight ||
          s.display==='inline' || s.pointerEvents==='none' || !el.matches(tapSelector) ||
          el.matches(':disabled') || el.closest('[inert],[aria-disabled="true" i]') ||
          el.parentElement?.closest(tapSelector) || el.getClientRects().length!==1) return
      if ((el instanceof HTMLButtonElement || el instanceof HTMLInputElement) && el.labels?.length) return
      if (!el.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2))) return
      return {x:r.left,y:r.top,w:r.width,h:r.height,path:selectorOf(el,true)}
    }
    const sharedControls=new Map<Element,number>()
    for (const el of document.body.querySelectorAll('*')) {
      if (aria && el.parentElement && aria.protectedRoots.has(el.parentElement)) aria.protectedRoots.add(el)
      if (['SCRIPT', 'STYLE', 'LINK', 'META', 'TITLE', 'TEMPLATE', 'NOSCRIPT'].includes(el.tagName)) continue
      if (el instanceof SVGElement && el.ownerSVGElement) continue
      const r = el.getBoundingClientRect()
      if (!r.width || !r.height || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue
      const s = getComputedStyle(el)
      let own = el instanceof HTMLTextAreaElement || el instanceof HTMLDetailsElement && !el.open ? [] : [...el.childNodes].filter((n) => n.nodeType === 3 && n.textContent!.trim())
      if (capture && el instanceof HTMLAnchorElement) {
        const to=destination(el)
        links.push({index:nodes.length,ordinal:to?++ordinal:0,to})
      }
      const input = el instanceof HTMLInputElement
      const password = input && el.type==='password'
      const field = input || el instanceof HTMLTextAreaElement ? el.value || el.placeholder : ''
      const originalText = password ? (el.value ? '密码框' : el.placeholder) : undefined
      let protectedText = originalText
      if (owners.size) recordBinding(el,nodes.length)
      if (capture) {
        const index = nodes.length
        if (input || el instanceof HTMLLabelElement) recordUpload(el,index)
        if (el instanceof HTMLLabelElement) labelNodes.set(el,index)
        if (input || el.matches('textarea,select,button')) controlNodes.set(el,index)
        const widget=aria?.fields.get(el)
        if (widget) {
          const {areas,...data}=widget
          fields.push({index,...data,extra:areas.map(box)})
          protectedText='自定义选择框'
        } else if (aria?.protectedRoots.has(el)) {
          protectedText=''
        } else if (input && !['button','reset','submit','image'].includes(el.type)) {
          const toggle = el.type==='radio' || el.type==='checkbox'
          fields.push({index,type:el.type,value:JSON.stringify([el.value,el.value ? '' : el.placeholder]),...(toggle ? {checked:el.checked} : {})})
          protectedText = toggle ? '选项' : password ? '密码框' : '输入框'
        } else if (el instanceof HTMLTextAreaElement) {
          fields.push({index,type:'textarea',value:JSON.stringify([el.value,el.value ? '' : el.placeholder])})
          protectedText = '多行输入框'
        } else if (el instanceof HTMLSelectElement) {
          // 原生下拉框未展开时，选项通常没有布局框。读取浏览器实际解析的列表和分组。
          const options=[...el.options].map(o=>{
            const group=o.closest('optgroup')
            return {
              value:o.value, label:o.label || o.text, group:group?.label ?? null,
              disabled:o.matches(':disabled'),
              hidden:getComputedStyle(o).display==='none' || (!!group && getComputedStyle(group).display==='none'),
            }
          })
          fields.push({index,type:'select',options,value:JSON.stringify([...el.selectedOptions].map(o=>[o.value,o.label]))})
          protectedText = '选择框'
        } else if (el.closest('select')) {
          protectedText = '选项'
        } else if (el.closest('[contenteditable]:not([contenteditable="false" i])')) {
          let root = el instanceof HTMLElement ? el : el.parentElement!
          while (root.parentElement?.isContentEditable) root = root.parentElement
          if (!editors.has(root)) {
            editors.add(root)
            // 子节点可能溢出编辑框，或在 display:contents 下自己排版。
            const range = document.createRange()
            range.selectNodeContents(root)
            const extra = [...range.getClientRects()].map(box)
            fields.push({index,type:'editable',value:root.innerText,extra,hints:inputHints(root)})
          }
          protectedText = '编辑区'
        }
        const current = fields.at(-1)
        if (current?.index===index && (input || el instanceof HTMLTextAreaElement)) current.limits=limits(el)
        if (current?.index===index && (input || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement)) current.hints=inputHints(el)
        // 整页重写继续沿用原页面的正文检查和提示词，另行比较表单。
        if (!comparing) protectedText=originalText
        if (!widget && current?.index===index && (input || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement)) {
          // 浏览器决定 readonly、required 和禁用的实际效果，包括来自 fieldset 的禁用。
          current.disabled = el.matches(':disabled')
          current.writable = el.matches(':read-write')
          current.required = el.willValidate && el.matches(':required')
          // 文件框的多选由上传入口核对，需同时判断文件夹模式和关联标签。
          current.multiple = (el instanceof HTMLSelectElement || (input && el.type==='email')) && el.multiple
        }
      }
      const clips = clipsOf(el)
      const seen = clips.every(({ o, b }) => (o.overflowX === 'visible' || (r.right > b.left + 1 && r.left < b.right - 1)) && (o.overflowY === 'visible' || (r.bottom > b.top + 1 && r.top < b.bottom - 1)))
      let shownRect
      if (seen && clips.length) {
        let {left,top,right,bottom} = r
        for (const {o,b} of clips) {
          if (o.overflowX !== 'visible') { left = Math.max(left,b.left); right = Math.min(right,b.right) }
          if (o.overflowY !== 'visible') { top = Math.max(top,b.top); bottom = Math.min(bottom,b.bottom) }
        }
        if (left !== r.left || top !== r.top || right !== r.right || bottom !== r.bottom)
          shownRect = box(new DOMRect(left,top,Math.max(0,right-left),Math.max(0,bottom-top)))
      }
      let textRect: DOMRect | null = null, shownText: DOMRect | null = null, clipped = 0
      let tightLines = false
      if (own.length && el.shadowRoot) { const r = document.createRange(); r.setStartBefore(own[0]!); r.setEndAfter(own.at(-1)!); if (!r.getBoundingClientRect().width) own = [] }
      if (own.length) {
        const range = document.createRange()
        range.setStartBefore(own[0]!); range.setEndAfter(own.at(-1)!)
        // 行框比字形高（中文字体约 1.4em），上下各收 0.2em 才接近实际笔画，否则紧凑排版会误报重叠和裁切。
        const r0 = range.getBoundingClientRect(), inset = Math.min(r0.height / 4, Number.parseFloat(s.fontSize) * 0.2)
        textRect = new DOMRect(r0.x, r0.y + inset, r0.width, r0.height - inset * 2)
        let [x0, y0, x1, y1] = [textRect.left, textRect.top, textRect.right, textRect.bottom]
        for (const { o, b } of clips) {
          if (o.overflowX !== 'visible') { x0 = Math.max(x0, b.left); x1 = Math.min(x1, b.right) }
          if (o.overflowY !== 'visible') { y0 = Math.max(y0, b.top); y1 = Math.min(y1, b.bottom) }
          if (/hidden|clip/.test(o.overflowX)) clipped = Math.max(clipped, textRect.right - b.right, b.left - textRect.left)
          if (/hidden|clip/.test(o.overflowY)) clipped = Math.max(clipped, textRect.bottom - b.bottom, b.top - textRect.top)
        }
        // 只比较文字自身的行框，忽略同一行中并排的片段和嵌入元素。
        if (reading && s.writingMode === 'horizontal-tb') {
          let prev: DOMRect | undefined
          for (const part of own) {
            range.selectNodeContents(part)
            for (const line of range.getClientRects()) {
              if (!line.width || !line.height) continue
              const dy = prev ? line.top - prev.top : 0
              if (prev && dy > 1 && dy < Math.min(prev.height, line.height) * 0.7 &&
                  Math.min(prev.right, line.right) - Math.max(prev.left, line.left) > 1) tightLines = true
              prev = line
            }
          }
        }
        if (x1 > x0 && y1 > y0) shownText = new DOMRect(x0, y0, x1 - x0, y1 - y0)
      }
      const before = pseudo(el, '::before'), after = pseudo(el, '::after')
      const isImg = el instanceof HTMLImageElement
      const about = comparing ? undefined : [el, el.parentElement, el.parentElement?.parentElement].map((e) => (e && !folded.has(e) ? e.textContent ?? '' : '').replace(/\s+/g, ' ').trim()).find(Boolean)
      const bg = s.backgroundImage.match(/url\("?([^")]+)/)?.[1] ?? null
      // 项目核对仍用原选择器匹配已通过的 CSS，提示里的控件路径另取 structure。
      const selector = selectorOf(el,reading===true || (comparing==='file' && protectedText!==undefined))
      measuredSelectors.set(el,selector)
      // 功能图由外围控件的名称检查负责，避免给同一个按钮重复报错。
      const graphic=paths && el.matches('img,svg,[role~="img" i]') &&
        !el.closest('button,a[href],summary,[role~="button" i],[role~="link" i]') &&
        !el.parentElement?.closest('[role~="img" i]')
      const disclosure = paths && el.matches('details > summary:first-of-type,details:not(:has(> summary))')
      const control = disclosure || paths && el.matches('button,a[href],input,select,textarea,[role]')
      const identity=byElement.get(el) ?? (disclosure && el.localName==='summary' ? byElement.get(el.parentElement!) : undefined)
      const readingControl=reading && seen ? readControl(el,s) : undefined
      const tap=targets && seen && !shownRect && tapBox(el,r,s)
      let clippedTap=false,tapClip:Node['tapClip']
      if (targets && (!seen || shownRect) && el.matches(tapSelector)) {
        const cut=(element:Element,padding:string,amount:number)=>{
          if (amount<=0.5) return
          const owner=measuredSelectors.get(element)
          // 多个裁切边界时无法仅按一个方向推算，仍保留原有裁切告警。
          tapClip=!clippedTap && owner?{owner,padding,amount}:undefined
          clippedTap=true
        }
        for (const {el:container,o,b} of clips) {
          if (/^(hidden|clip)$/.test(o.overflowX)) {
            cut(container,'padding-left',r.right-b.right)
            cut(container,'padding-right',b.left-r.left)
          }
          if (/^(hidden|clip)$/.test(o.overflowY)) {
            cut(container,'padding-top',r.bottom-b.bottom)
            cut(container,'padding-bottom',b.top-r.top)
          }
        }
      }
      const entry=comparing==='file' && seen ? tabEntry(el) : undefined
      if (identity && (entry || graphic || control || el instanceof HTMLLabelElement || el instanceof HTMLAnchorElement || fields.at(-1)?.index===nodes.length)) identities.push([nodes.length,identity])
      const descriptionTargets = control && el.matches('[aria-describedby],[aria-description],[title]')
        ? [...new Set((el.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean))]
          .map(id=>document.getElementById(id)).filter(e=>!!e && e!==el && document.body.contains(e)).map(e=>selectorOf(e!,true))
        : undefined
      const groupTargets=control && el.matches('input:is([type=radio],[type=checkbox]),[role~="radio" i],[role~="checkbox" i]')
        ? choiceGroups(el) : undefined
      const errorTargets=control && el.matches('[aria-invalid],[aria-errormessage]')
        ? [...new Set((el.getAttribute('aria-errormessage') ?? '').split(/\s+/).filter(Boolean))].map(id=>{
            const target=document.getElementById(id)
            return target && target!==el && document.body.contains(target) ? selectorOf(target,true) : ''
          })
        : undefined
      // 按钮内带独立 ID 的图标和文字也要能回到所属按钮，避免重复计入组外位移。
      const structure = selector.startsWith('#') && (paths || targets && el.closest('button')) ? selectorOf(el,true) : undefined
      const gapLayout=/flex|grid/.test(s.display)
      const gapFlow=targets && gapLayout && (s.rowGap!=='normal' || s.columnGap!=='normal') ?
        {path:structure ?? (selector.startsWith('#')?selectorOf(el,true):selector), vertical:s.writingMode!=='horizontal-tb',cap:gapCap(el,r,s)} : undefined
      if (comparing==='file') noteFlow(structure ?? selector,s)
      const effects=animated.get(el)
      if (effects && seen) motion.push({index:nodes.length,path:selectorOf(el,true),effects})
      const shared=(el.classList.length || el.hasAttribute('data-design-component') || el.hasAttribute('data-design-typography')) && el.matches(sharedSelector)
      if (shared) sharedControls.set(el,nodes.length)
      else if (seen && own.length && shownText && sharedControls.size) {
        const owner=el.parentElement?.closest(sharedSelector)
        const index=owner && sharedControls.get(owner)
        if (typeof index==='number') {
          const control=nodes[index]
          control.sharedLabel=control.sharedLabel===undefined && !control.text ? nodes.length : -1
        }
      }
      const rect=box(r), x=r.x+leftOffset
      // 先舍入再相减会把 12.03125px 误判成 12px。纵坐标直接取视口值，避免重复扣除滚动量。
      const shiftBox=tap ? leftOffset!==0 :
        x!==rect.x || r.y!==rect.y-round(down) || r.width!==rect.w || r.height!==rect.h
      nodes.push({
        ...(shiftBox ? {shiftBox:{x,y:r.y,w:r.width,h:r.height}} : {}),
        ...(structure ? {structure} : {}),
        ...(entry ? {tabEntry:entry} : {}),
        ...(graphic ? {graphic:true} : {}),
        ...(control ? {control:true, descriptionTargets, errorTargets, groupTargets} : {}),
        ref: 'e' + nodes.length, selector, tag: el.tagName.toLowerCase(),
        region: regionOf(el), kind: kindOf(el),
        sharedControl: shared && el.classList.length
          ? JSON.stringify([el.getAttribute('role'),el.getAttribute('type')]) : undefined,
        designComponent: el.getAttribute('data-design-component') || undefined,
        designTypography: el.getAttribute('data-design-typography') || undefined,
        fontFamily: s.fontFamily, gapLayout, ...(gapFlow?{gapFlow}:{}),
        text: protectedText ?? (before.text + ' ' + (own.map((n) => n.textContent).join(' ') || field) + ' ' + (el.shadowRoot ? shadowText(el.shadowRoot) : '') + ' ' + after.text).replace(/\s+/g, ' ').trim(),
        image: isImg ? el.currentSrc || el.src : el.tagName.toLowerCase() === 'svg' ? 'svg:' + digest(shapeOf(el)) : bg ?? before.image ?? after.image,
        usesColor: el.tagName.toLowerCase() === 'svg' && /currentcolor/i.test(el.outerHTML),
        imageBroken: isImg && el.naturalWidth === 0,
        rect, ...(shownRect ? { shownRect } : {}), seen, pinned: pinned(el), textRect: textRect && box(textRect), shownText: shownText && box(shownText), clipped: round(Math.max(0, clipped)),
        ...(tightLines ? { tightLines } : {}),
        ...(readingControl ? {readingControl} : {}),
        ...(tap ? {tapBox:tap} : {}),
        ...(clippedTap ? {clippedTapPath:selectorOf(el,true),tapClip} : {}),
        ...(own.length ? backdropOf(el) : {backdrop:null}), state: aria?.protectedRoots.has(el) && !aria.fields.has(el) ? '' : stateOf(el), veil: veilOf(el), ...(el instanceof HTMLTableCellElement ? { col: el.cellIndex + 1 } : {}), ...(about && about.length <= 24 ? { about } : {}),
        // margin: auto 会被报成实际占的像素，甚至是 0，看不出元素其实是被推过去的。
        style: Object.fromEntries(props.map((p) => [p, /^margin-(left|right)$/.test(p) && String(el.computedStyleMap().get(p)) === 'auto' ? 'auto' : rgb(s.getPropertyValue(p))])),
      })
    }
    if (capture && (labelNodes.size || document.querySelector('input[type=radio]'))) {
      // 以浏览器解析出的实际目标为准。保留没有布局框的原生开关，避免漏掉自绘选项。
      const elements=[...document.querySelectorAll('input:not([type=hidden]),textarea,select,button')]
      const ids=new Map(elements.map((el,i)=>[el,i]))
      // 同一文档内，原生单选分组取决于浏览器解析的表单归属和非空 name。
      // 用首个成员的本页编号表示组。没有 name 的单选框各自独立。
      const radios=new Map<HTMLFormElement|null,Map<string,number>>()
      function radioGroup(el:Element,i:number) {
        if (!(el instanceof HTMLInputElement) || el.type!=='radio' || el.closest('[inert]')) return
        if (!el.name) return i
        const form=el.form
        if (!radios.has(form)) radios.set(form,new Map())
        const groups=radios.get(form)!
        if (!groups.has(el.name)) groups.set(el.name,i)
        return groups.get(el.name)
      }
      const controls=elements.map((el,i)=>{
        const keys=byElement.get(el)
        if (keys) nativeKeys.push([i,keys])
        const kind=el instanceof HTMLInputElement?el.type:el.localName
        return {index:controlNodes.get(el),kind,disabled:el.matches(':disabled'),radioGroup:radioGroup(el,i)}
      })
      const entries=[...labelNodes].map(([el,index])=>{
        const target=el.control
        const text=el.innerText.trim()
        return {index,control:target ? ids.get(target) : undefined,wrapped:!!target && el.contains(target),caption:text?digest(text):''}
      })
      submission.native={entries,controls}
    }
    // 隐藏的备用文件框没有可见入口，只用于核对标签是否改指了另一个已有目标。
    if (files.size) for (const [el,keys] of byElement) {
      if (el instanceof HTMLInputElement && el.type==='file' && !files.has(el)) submission.unlinkedFiles.push(...keys)
    }
    for (const [form,enter] of enterRoutes) {
      const button=defaults.get(form)
      if (button && enter) enter.button=visibleButtons.get(button)
    }
    const d = document.documentElement
    // 只识别根元素上唯一且明确的主题标记。组件局部属性及自定义主题名不代表整页。
    const markers:PageTheme[]=[]
    for (const source of ['data-theme','data-bs-theme','class'] as const) {
      for (const mode of ['light','dark']) {
        if (source==='class' ? d.classList.contains(mode) : d.getAttribute(source)===mode)
          markers.push({source,dark:mode==='dark'})
      }
    }
    return { identities,nativeKeys,anchors,fields, submission, links, m:{ ...(markers.length===1?{pageTheme:markers[0]}:{}),rootFontSize: parseFloat(getComputedStyle(d).fontSize), ...(Object.keys(tabFlows).length?{tabFlows}:{}), ...(motion.length?{motion}:{}),width: innerWidth, height: innerHeight, top: round(down), step: main?.clientHeight ?? innerHeight, lead: main ? round(main.getBoundingClientRect().top) : 0, scrollWidth: d.scrollWidth, scrollHeight: d.scrollHeight + (main ? main.scrollHeight - main.clientHeight : 0), nodes } }
  }, [STYLE_PROPS, MAIN, forReading, withPaths || !!mode, mode, widgets, animations, spacing || forReading==='preview'] as const).finally(()=>Promise.all([widgets?.dispose(),animations.dispose()]))
  if (anchors.length) rememberAuditAnchors(result.m,anchors)
  for (const [index,keys] of nativeKeys) rememberIdentifiers(result.submission.native!.controls[index]!,keys)
  for (const [index,keys] of identities) rememberIdentifiers(result.m.nodes[index],keys)
  return result
}
