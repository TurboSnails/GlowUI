// 只查询当前视口的命中顺序。真实网址也不会点击、移动鼠标、滚屏或触发聚焦。
import type { Page } from 'playwright-core'
import type { Finding, HitArea, IssueLocation } from './check.ts'

export type PointerBlock =
  | { target: IssueLocation; blocker: IssueLocation; kind?: 'blocked' }
  | { target: IssueLocation; ancestor?: IssueLocation; kind:'none'; uncertainClip?:boolean }
  | { target: IssueLocation; kind:'small'; area: IssueLocation; hitArea: HitArea }

export async function pointerBlocks(page: Page): Promise<PointerBlock[]> {
  return page.evaluate(async () => {
    const selectors = [
      'a[href]', 'button', 'input', 'select', 'textarea', 'summary',
      ...['button','link','checkbox','radio','switch','tab','combobox','listbox','textbox','searchbox',
        'slider','spinbutton','menuitem','menuitemcheckbox','menuitemradio'].map(role => '[role~="' + role + '" i]'),
    ].join(',')
    const visible = (el: Element) => el.checkVisibility({ opacityProperty:true, visibilityProperty:true })
    const modals = [...document.querySelectorAll('dialog:modal,[aria-modal="true" i]')].filter(visible)
    const points = [0.5,0.08,0.92]
    const paths = new Map<Element,string>()
    const path = (el:Element):string => {
      if (el === document.documentElement) return 'html'
      if (el === document.body) return 'body'
      const saved = paths.get(el)
      if (saved) return saved
      const parent = el.parentElement!
      const siblings = [...parent.children].filter(c=>c.localName===el.localName)
      const tag = /^[a-z][a-z0-9-]*$/.test(el.localName) ? el.localName : '*'
      const part = siblings.length > 1 ? tag + ':nth-of-type(' + (siblings.indexOf(el)+1) + ')' : tag
      const result = path(parent) + ' > ' + part
      paths.set(el,result)
      return result
    }
    const inView = (r:DOMRectReadOnly) => {
      const left = Math.max(0,r.left), top = Math.max(0,r.top)
      return {left,top,w:Math.min(innerWidth,r.right)-left,h:Math.min(innerHeight,r.bottom)-top}
    }
    const location = (el:Element, rect=el.getBoundingClientRect()):IssueLocation => {
      const {left,top,w,h} = inView(rect)
      const result:IssueLocation = {path:path(el)}
      if (w>0 && h>0) result.box = {x:100*left/innerWidth, y:100*top/innerHeight, w:100*w/innerWidth, h:100*h/innerHeight}
      return result
    }
    const eligible = (el:Element) => el.isConnected && !el.matches(':disabled')
      && !el.closest('[inert],[aria-disabled="true" i],[aria-hidden="true" i]')
      && (!modals.length || modals.some(m=>m.contains(el))) && visible(el)
    const receives = (part:Element, root:Element) => {
      for (const r of part.getClientRects()) {
        const {left,top,w,h}=inView(r)
        if (w<=0 || h<=0) continue
        for (const u of points) for (const v of points) {
          const hit=document.elementFromPoint(left+w*u,top+h*v)
          if (hit && root.contains(hit)) return true
        }
      }
      return false
    }
    const reachable = (root:Element) => {
      // 有些图标或文字自行恢复了 auto，点击它们仍能触发外层按钮。小图标可能不在九个点上。
      if (receives(root,root)) return true
      for (const part of root.querySelectorAll('*')) {
        if (getComputedStyle(part).pointerEvents !== 'none' && receives(part,root)) return true
      }
      return false
    }
    const labelWorks = (el:Element) => {
      const labels = el instanceof HTMLButtonElement || el instanceof HTMLInputElement
        || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement ? el.labels : null
      return labels && [...labels].some(reachable)
    }
    // 24px 是复核线索。这里测的是大控件中缩水的命中区域，不判断 WCAG 合规性。
    const minimum=24
    const fits = (r:DOMRect) => r.width>=minimum && r.height>=minimum && r.left>=0 && r.top>=0
      && r.right<=innerWidth && r.bottom<=innerHeight
    const smallArea = (el:Element,r:DOMRect,area:DOMRect,kind:HitArea['kind'],child?:Element):PointerBlock => {
      const dimensions=(box:DOMRect)=>({width:Math.round(box.width),height:Math.round(box.height)})
      const center=el.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2))
      const mark=location(child??el,area)
      if (!child) mark.path=''
      return {kind:'small',target:location(el),area:mark,hitArea:{kind,center,target:dimensions(r),hit:dimensions(area)}}
    }

    // 中心被挡时从四边中点向内找。只有一边可用、三条剖面的边界一致才标成窄条。
    // 伪元素在命中栈中显示为父级，不能依据父级包围框推算遮挡宽度。
    const strip = (el:Element,r:DOMRect):PointerBlock|true|undefined => {
      const sample=(side:number,depth:number,across:number)=>{
        // 以控件自身的边为原点，按整数像素格取样，保留网格布局产生的亚像素偏移。
        const length=side<2?r.width:r.height
        const d=side%2===0?depth-1:length-depth
        const x=r.left+(side<2?d:r.width*across), y=r.top+(side<2?r.height*across:d)
        const hit=document.elementFromPoint(x,y)
        return !!hit && (el.contains(hit)||hit.closest('label')?.control===el)
      }
      const sides=[0,1,2,3].filter(side=>sample(side,1,0.5))
      if (!sides.length) return
      // 只要补查点能命中，就不再将它归为完全被挡。
      const side=sides[0]!
      if (sides.length>1 || labelWorks(el)) return true
      let low=1, high=minimum
      if (sample(side,high,0.5)) return true
      while (high-low>1) {
        const mid=Math.floor((low+high)/2)
        if (sample(side,mid,0.5)) low=mid
        else high=mid
      }
      for (const across of [0.25,0.5,0.75]) {
        if (!sample(side,1,across) || !sample(side,low,across) || sample(side,high,across)) return true
        for (const at of [0.5,0.75,0.92]) {
          const depth=Math.round(at*(side<2?r.width:r.height))
          if (depth>low && sample(side,depth,across)) return true
        }
      }
      const area=new DOMRect(side===1?r.right-low:r.left,side===3?r.bottom-low:r.top,
        side<2?low:r.width,side<2?r.height:low)
      return smallArea(el,r,area,'edge')
    }
    // 统计实际可以命中的子元素，包含多个独立图标。命中分散时不把它们当成一个小目标。
    const childArea = (el:Element,r:DOMRect) => {
      let part:Element|undefined
      let left=r.right,top=r.bottom,right=r.left,bottom=r.top
      for (const child of el.querySelectorAll('*')) {
        if (getComputedStyle(child).pointerEvents==='none' || !receives(child,child)) continue
        const b=child.getBoundingClientRect()
        if (b.left<r.left || b.top<r.top || b.right>r.right || b.bottom>r.bottom) return
        left=Math.min(left,b.left);top=Math.min(top,b.top)
        right=Math.max(right,b.right);bottom=Math.max(bottom,b.bottom)
        if (Math.round(right-left)>=minimum && Math.round(bottom-top)>=minimum) return
        // SVG 的 path 和外层 svg 都可能命中，路径保留共同的子元素。
        if (!part) part=child
        else if (!part.contains(child)) part=el
      }
      if (!part || right<=left || bottom<=top || (right-left)*(bottom-top)>r.width*r.height/2) return
      // 伪元素可在子元素框之外恢复命中，此时不根据小图标作推断。
      for (const u of points) for (const v of points) {
        const x=r.left+r.width*u,y=r.top+r.height*v
        if ((x<left || x>right || y<top || y>bottom) && el.contains(document.elementFromPoint(x,y))) return
      }
      return smallArea(el,r,new DOMRect(left,top,right-left,bottom-top),'child',part)
    }
    const ignored: Element[] = []
    const inspect = (el:Element):PointerBlock|undefined => {
      if (!eligible(el)) return
      if (getComputedStyle(el).pointerEvents === 'none') {
        const {w,h}=inView(el.getBoundingClientRect())
        if (w>=2 && h>=2) ignored.push(el)
        return
      }
      let blocker: Element | undefined, blocked = 0
      // 跨行链接的包围框可能包含大块空白。逐行查看，任何一个点仍能操作就不作完全拦截提示。
      for (const r of el.getClientRects()) {
        const {left:x,top:y,w,h}=inView(r)
        if (w < 2 || h < 2) continue
        for (const u of points) for (const v of points) {
          const stack = document.elementsFromPoint(x + w*u,y + h*v)
          const hit = stack[0]
          if (!hit) continue
          // 内部图标、文字以及原生关联标签都可以把操作交给控件。
          if (el.contains(hit) || hit.closest('label')?.control === el) return
          // 圆角、裁切、旋转留下的空白没有命中目标，不能据此断言有别的层挡住了它。
          if (!stack.includes(el)) continue
          if (u===0.5 && v===0.5 && fits(r) && el.getClientRects().length===1) {
            const edge=strip(el,r)
            if (edge) return edge===true ? undefined : edge
          }
          blocker ??= hit
          blocked++
        }
      }
      if (blocker && blocked >= 3) return {target:location(el),blocker:location(blocker)}
    }
    const found:PointerBlock[] = []
    for (const el of document.body.querySelectorAll(selectors)) {
      const block = inspect(el)
      if (block) found.push(block)
    }
    if (!ignored.length) return found

    // pointer-events:none 会使控件从命中栈中消失。通过浏览器的交叉矩形排除滚动区裁切，
    // 不临时修改网页样式。部分后台页面不会及时绘制，保留视口内线索并说明限制。
    const intersections = new Map<Element,DOMRectReadOnly>()
    if (typeof IntersectionObserver === 'function') await new Promise<void>(resolve=>{
      const finish = () => { clearTimeout(timeout); observer.disconnect(); resolve() }
      const observer = new IntersectionObserver(entries=>{
        for (const entry of entries) intersections.set(entry.target,entry.intersectionRect)
        if (intersections.size===ignored.length) finish()
      })
      const timeout = setTimeout(finish,500)
      for (const el of ignored) observer.observe(el)
    })
    for (const el of ignored) {
      if (!eligible(el) || getComputedStyle(el).pointerEvents!=='none') continue
      const intersection = intersections.get(el)
      const {w,h}=inView(intersection ?? el.getBoundingClientRect())
      if (w<2 || h<2 || labelWorks(el)) continue
      const rect=el.getBoundingClientRect()
      if (reachable(el)) {
        if (intersection && fits(rect) && el.getClientRects().length===1
            && w>=rect.width-0.5 && h>=rect.height-0.5) {
          const area=childArea(el,rect)
          if (area) found.push(area)
        }
        continue
      }
      // 仅指出同样计算为 none 的最外层元素，无法从计算值断言声明的来源。
      let ancestor:Element|undefined
      for (let p=el.parentElement; p && getComputedStyle(p).pointerEvents==='none'; p=p.parentElement) ancestor=p
      found.push({kind:'none',target:location(el),ancestor:ancestor && location(ancestor),uncertainClip:!intersection})
    }
    return found
  })
}

export function pointerFindings(next:PointerBlock[], before:PointerBlock[] = []):Finding[] {
  const key = (p:PointerBlock) => JSON.stringify([p.target.path,p.kind??'blocked','blocker' in p?p.blocker.path:null])
  const known = new Set(before.map(key))
  return next.filter(p=>!known.has(key(p))).map((p):Finding => {
    if (p.kind==='small') {
      const {kind,center,target,hit}=p.hitArea
      const where=kind==='edge'?'边缘':'子元素'
      const help=kind==='edge'?'请核对遮挡范围。':'请核对控件及内部元素的 pointer-events。'
      return {
        rule:'pointer-small-area',level:'warn',hitArea:p.hitArea,
        message:`控件为 ${target.width}×${target.height} 像素，${where}命中范围约 ${hit.width}×${hit.height} 像素。中心${center?'能':'未'}命中。${help}`,
        locations:[{...p.target,pointer:'surface'},{...p.area,pointer:'hit'}],
      }
    }
    if (p.kind==='none') {
      const locations:IssueLocation[]=[{...p.target,pointer:'ignored'}]
      if (p.ancestor) locations.push({...p.ancestor,pointer:'ancestor'})
      return {
        rule:'pointer-none',level:'warn',locations,
        message:'控件的 pointer-events: none 让点击穿过了它。'+
          (p.ancestor?'外层元素也有相同设置，请检查样式继承。':'请确认这个控件是否应当允许点击。')+
          (p.uncertainClip?'浏览器未确认裁切范围，请核对控件是否可见。':''),
      }
    }
    return {
      rule:'pointer-blocked',level:'warn',
      message:'控件的采样点都被其他元素拦截。请核对浮层、固定栏或伪元素是否挡住了点击。',
      locations:[{...p.target,pointer:'target'},{...p.blocker,pointer:'blocker'}],
    }
  })
}
