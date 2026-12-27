// 从真实渲染结果取数：可见文字、图片、几何和样式。检查与提示词都基于这份数据，不做 HTML 关键词统计。
import type { ComparedLink, Destination } from './link-comparison.ts'
import { ariaOptions } from './aria-options.ts'
import type { Binding, Submission } from './form-submission.ts'
import type { Choice } from './select-options.ts'
import type { Page } from 'playwright-core'
import { pauseTransitions } from './browser.ts'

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
export type Node = {
  /** 渲染顺序编号，仅在同一份测量里有效。 */
  ref: string
  selector: string
  /** 阅读检查使用不含 ID 的结构路径，用于把标注对应到当前元素。 */
  structure?: string
  control?: boolean
  /** 仅记录结构路径。空数组也可能有 aria-description 或 title 提供的说明。 */
  descriptionTargets?: string[]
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
  /** 文字下方最近的不透明纯色；遇到图片或渐变时为 null，不猜。 */
  backdrop: string | null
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
/** top：当前滚动到的位置。节点坐标是整页坐标。step：翻一屏滚动多少。lead：滚动区上方固定不动的高度。 */
export type Measurement = { width: number; height: number; top: number; step?: number; lead?: number; scrollWidth: number; scrollHeight: number; nodes: Node[] }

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
  options?:Choice[]; selection?:string; incomplete?:'missing'|'loading'|'empty'|'partial'
  disabled?:boolean; writable?:boolean; required?:boolean; multiple?:boolean
}

export async function measure(page: Page, forReading = false, withPaths = false): Promise<Measurement> {
  return (await measurePage(page,forReading,withPaths)).m
}

export function measureComparison(page:Page) {
  return measurePage(page,false,true,'file')
}

export type ComparedPage = {m:Measurement; fields:ComparedField[]; submission:Submission; links:ComparedLink[]}
export async function measurePage(page:Page,forReading:boolean,withPaths:boolean,mode?:'file'|'project'|'links'):Promise<ComparedPage> {
  // 过渡动画没走完时读到的是旧值，会把生效的改动误判为没生效。
  await pauseTransitions(page)
  await markScroller(page)
  // 淡入动画的第一帧是全透明的，这时测量会以为内容不见了。与截图的处理一致：有终点的走到终点，无限循环的回到静止状态。
  await page.evaluate(() => {
    for (const a of document.getAnimations()) if (a.timeline instanceof DocumentTimeline) try { if (a.effect!.getComputedTiming().endTime === Infinity) a.cancel(); else a.finish() } catch { /* 倒放或停住的动画不能直接结束 */ }
  })
  const widgets=mode && mode!=='links' ? await page.evaluateHandle(ariaOptions) : null
  return page.evaluate(([props, mainAttr, reading, paths, capture, aria]: readonly [readonly string[], string, boolean, boolean, 'file'|'project'|'links'|undefined, ReturnType<typeof ariaOptions>|null]) => {
    const comparing = capture==='links' ? undefined : capture
    const main = document.querySelector(`[${mainAttr}]`), down = scrollY + (main?.scrollTop ?? 0)
    const round = (n: number) => Math.round(n * 10) / 10
    // 文件对照的遮盖和定位以截图左沿为零点，冻结网页可能恢复了横向滚动位置。
    const leftOffset = comparing==='file' ? 0 : scrollX
    const box = (r: DOMRect) => ({ x: round(r.x + leftOffset), y: round(r.y + down), w: round(r.width), h: round(r.height) })
    // 框架自动生成的 id（如 React 的 _r_p_、rc-tabs-3）每次加载都会变，只用纯单词的 id。
    const stableId = (id: string) => /^[a-z]+([-_][a-z]+)*$/i.test(id) && id.length > 1
    const selectorOf = (el: Element, structural = reading): string => {
      const parts: string[] = []
      for (let e: Element | null = el; e && e !== document.documentElement; e = e.parentElement) {
        if (!structural && stableId(e.id) && document.querySelectorAll('#' + CSS.escape(e.id)).length === 1) { parts.unshift('#' + CSS.escape(e.id)); break }
        const tag = e.tagName.toLowerCase()
        const same = e.parentElement ? [...e.parentElement.children].filter((c) => c.tagName === e!.tagName) : [e]
        parts.unshift(same.length > 1 ? `${tag}:nth-of-type(${same.indexOf(e) + 1})` : tag)
      }
      return parts.join(' > ')
    }
    const backdropOf = (el: Element): string | null => {
      for (let e: Element | null = el; e; e = e.parentElement) {
        const s = getComputedStyle(e)
        if (s.backgroundImage !== 'none' || Number(s.opacity) < 1) return null
        const bg = rgb(s.backgroundColor), alpha = bg.match(/^rgba\(.*,\s*([\d.]+)\)$/)
        if (!alpha) return bg
        if (Number(alpha[1]) > 0) return null
      }
      return 'rgb(255, 255, 255)'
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
      const out: { o: CSSStyleDeclaration; b: DOMRect }[] = []
      let skip = false
      for (let e: Element | null = el; e && e !== document.body; e = e.parentElement) {
        const o = getComputedStyle(e)
        if (skip && o.position === 'static' && o.transform === 'none') continue
        skip = false
        if (o.overflowX !== 'visible' || o.overflowY !== 'visible') out.push({ o, b: e.getBoundingClientRect() })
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
    const nodes: any[] = [], fields:ComparedField[] = []
    const owners = new Map((comparing ? [...document.querySelectorAll('form')] : []).map((form,i)=>[form,i]))
    // 表单可能有名为 id、method 的字段。读取原生属性避免被同名控件覆盖。
    const attr = (form:HTMLFormElement,key:string) => Element.prototype.getAttribute.call(form,key)
    const submission:Submission = { forms:[...owners.keys()].map(form=>attr(form,'id') ?? ''), bindings:[] }
    const sequence = new Map<number,{fields:number;buttons:number}>()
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
        const method=(el.getAttribute('formmethod') ?? attr(form,'method'))?.toLowerCase()
        entry.method=method==='post'?'POST':method==='dialog'?'DIALOG':'GET'
        entry.skipValidation=el.formNoValidate || attr(form,'novalidate')!==null
      }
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
      const target=el.getAttribute('target') ?? defaultTarget ?? ''
      const open=/^_(self|blank|parent|top)$/i.test(target)?target.toLowerCase():target || '_self'
      const download=el.getAttribute('download')
      try {
        const url=new URL(raw,base)
        // 各轮开发服务器端口可能不同，站内链接只需比较相对本站的目标。
        const origin=url.origin===location.origin?'':url.origin==='null'?url.protocol:url.origin
        const site=JSON.stringify([origin,url.username,url.password])
        // URL.hash 和 URL.search 会丢掉空的分隔符。href="#" 和 href="" 的导航行为不同。
        const pageURL=url.href.split('#',1)[0]!, hash=url.href.slice(pageURL.length)
        const query=pageURL.includes('?') ? pageURL.slice(pageURL.indexOf('?')) : ''
        let anchored=false
        if (hash && pageURL===location.href.split('#',1)[0]) {
          let id=hash.slice(1).split(':~:')[0]!
          try { id=decodeURIComponent(id) } catch { /* 保留字面值 */ }
          anchored=!!id && (id.toLowerCase()==='top' || !!document.getElementById(id) || [...document.getElementsByName(id)].some(n=>n instanceof HTMLAnchorElement))
        }
        return {site,path:url.pathname,query,hash,target:open,download,anchored}
      } catch { return {site:'invalid',path:raw,query:'',hash:'',target:open,download,anchored:false} }
    }
    const editors = new Set<HTMLElement>()
    for (const el of document.body.querySelectorAll('*')) {
      if (aria && el.parentElement && aria.protectedRoots.has(el.parentElement)) aria.protectedRoots.add(el)
      if (['SCRIPT', 'STYLE', 'LINK', 'META', 'TITLE', 'TEMPLATE', 'NOSCRIPT'].includes(el.tagName)) continue
      if (el instanceof SVGElement && el.ownerSVGElement) continue
      const r = el.getBoundingClientRect()
      if (!r.width || !r.height || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue
      const s = getComputedStyle(el)
      let own = el instanceof HTMLTextAreaElement ? [] : [...el.childNodes].filter((n) => n.nodeType === 3 && n.textContent!.trim())
      if (capture && el instanceof HTMLAnchorElement) {
        const to=destination(el)
        links.push({index:nodes.length,ordinal:to?++ordinal:0,to})
      }
      const input = el instanceof HTMLInputElement
      const password = input && el.type==='password'
      const field = input || el instanceof HTMLTextAreaElement ? el.value || el.placeholder : ''
      let protectedText = password ? (el.value ? '密码框' : el.placeholder) : undefined
      if (comparing) {
        const index = nodes.length
        recordBinding(el,index)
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
            fields.push({index,type:'editable',value:root.innerText,extra})
          }
          protectedText = '编辑区'
        }
        const current = fields.at(-1)
        if (!widget && current?.index===index && (input || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement)) {
          // 浏览器决定 readonly、required 和禁用的实际效果，包括来自 fieldset 的禁用。
          current.disabled = el.matches(':disabled')
          current.writable = el.matches(':read-write')
          current.required = el.willValidate && el.matches(':required')
          current.multiple = (el instanceof HTMLSelectElement || (input && ['file','email'].includes(el.type))) && el.multiple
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
      const about = comparing ? undefined : [el, el.parentElement, el.parentElement?.parentElement].map((e) => (e?.textContent ?? '').replace(/\s+/g, ' ').trim()).find(Boolean)
      const bg = s.backgroundImage.match(/url\("?([^")]+)/)?.[1] ?? null
      // 项目核对仍用原选择器匹配已通过的 CSS，提示里的控件路径另取 structure。
      const selector = selectorOf(el,reading || (comparing==='file' && protectedText!==undefined))
      const control = paths && el.matches('button,a[href],input,select,textarea,[role]')
      const descriptionTargets = control && el.matches('[aria-describedby],[aria-description],[title]')
        ? [...new Set((el.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean))]
          .map(id=>document.getElementById(id)).filter(e=>!!e && e!==el && document.body.contains(e)).map(e=>selectorOf(e!,true))
        : undefined
      nodes.push({
        ...(paths && selector.startsWith('#') ? { structure: selectorOf(el, true) } : {}),
        ...(control ? {control:true, descriptionTargets} : {}),
        ref: 'e' + nodes.length, selector, tag: el.tagName.toLowerCase(),
        region: regionOf(el), kind: kindOf(el),
        text: protectedText ?? (before.text + ' ' + (own.map((n) => n.textContent).join(' ') || field) + ' ' + (el.shadowRoot ? shadowText(el.shadowRoot) : '') + ' ' + after.text).replace(/\s+/g, ' ').trim(),
        image: isImg ? el.currentSrc || el.src : el.tagName.toLowerCase() === 'svg' ? 'svg:' + digest(shapeOf(el)) : bg ?? before.image ?? after.image,
        usesColor: el.tagName.toLowerCase() === 'svg' && /currentcolor/i.test(el.outerHTML),
        imageBroken: isImg && el.naturalWidth === 0,
        rect: box(r), ...(shownRect ? { shownRect } : {}), seen, pinned: pinned(el), textRect: textRect && box(textRect), shownText: shownText && box(shownText), clipped: round(Math.max(0, clipped)),
        ...(tightLines ? { tightLines } : {}),
        backdrop: own.length ? backdropOf(el) : null, state: aria?.protectedRoots.has(el) && !aria.fields.has(el) ? '' : stateOf(el), veil: veilOf(el), ...(el instanceof HTMLTableCellElement ? { col: el.cellIndex + 1 } : {}), ...(about && about.length <= 24 ? { about } : {}),
        // margin: auto 会被报成实际占的像素，甚至是 0，看不出元素其实是被推过去的。
        style: Object.fromEntries(props.map((p) => [p, /^margin-(left|right)$/.test(p) && String(el.computedStyleMap().get(p)) === 'auto' ? 'auto' : rgb(s.getPropertyValue(p))])),
      })
    }
    const d = document.documentElement
    return { fields, submission, links, m:{ width: innerWidth, height: innerHeight, top: round(down), step: main?.clientHeight ?? innerHeight, lead: main ? round(main.getBoundingClientRect().top) : 0, scrollWidth: d.scrollWidth, scrollHeight: d.scrollHeight + (main ? main.scrollHeight - main.clientHeight : 0), nodes } }
  }, [STYLE_PROPS, MAIN, forReading, withPaths || !!mode, mode, widgets] as const).finally(()=>widgets?.dispose())
}
