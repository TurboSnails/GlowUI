// 文件对照和项目复查共用，在页面内按元素关联弹层。只读 DOM，不展开菜单或修改选中项。
import type { ComparedField } from './measure.ts'
import type { Choice } from './select-options.ts'

type Widget = Omit<ComparedField,'index'|'extra'> & {areas:DOMRect[]}
export function ariaOptions() {
  const combo='[role~="combobox" i],[aria-haspopup="listbox" i]'
  const list='[role~="listbox" i]', option='[role~="option" i]', group='[role~="group" i]'
  const fields=new Map<Element,Widget>(), protectedRoots=new Set<Element>()
  const triggers=[...document.body.querySelectorAll(combo)].filter(el=>
    !el.matches('select,option,[aria-haspopup="tree" i],[aria-haspopup="grid" i],[aria-haspopup="dialog" i]'))
  const lists=[...document.body.querySelectorAll(list)].filter(el=>!(el instanceof HTMLSelectElement))
  if (!triggers.length && !lists.length) return {fields,protectedRoots}

  // 不把失效或重复的 id 当成可靠关联。id 仅用于当前页面内部查找。
  const ids=new Map<string,Element|null>()
  for(const el of document.querySelectorAll('[id]')) ids.set(el.id,ids.has(el.id)?null:el)
  const refs=(el:Element,attr:string)=>(el.getAttribute(attr)??'').split(/\s+/).filter(Boolean).map(id=>ids.get(id))
  const yes=(el:Element,attr:string)=>el.getAttribute(attr)?.toLowerCase()==='true'
  const clean=(s:string|null)=>s?.replace(/\s+/g,' ').trim()??''
  const label=(el:Element)=>clean(refs(el,'aria-labelledby').map(n=>n?.textContent).join(' ')) || clean(el.getAttribute('aria-label'))
  const visible=(el:Element)=>{
    const r=el.getBoundingClientRect()
    return r.width>0 && r.height>0 && el.checkVisibility({opacityProperty:true,visibilityProperty:true})
  }
  const claimed=new Set<Element>()
  // 旧式组合框可能把列表放在触发器内部。未选中项的文字不属于输入值。
  function triggerValue(trigger:Element, popup?:Element) {
    if (trigger===popup) return ''
    if (trigger instanceof HTMLInputElement) return JSON.stringify([trigger.value,trigger.value?'':trigger.placeholder])
    const nodes=document.createTreeWalker(trigger,NodeFilter.SHOW_TEXT)
    const text:string[]=[]
    for(let node=nodes.nextNode();node;node=nodes.nextNode()) {
      const parent=node.parentElement
      if (parent && !popup?.contains(node) && !parent.closest(list) && visible(parent)) text.push(node.textContent??'')
    }
    return clean(text.join(' '))
  }

  function collect(trigger:Element, popup?:Element, anchor=trigger) {
    const areas:DOMRect[]=[]
    const protect=(el:Element)=>{
      protectedRoots.add(el)
      if (!visible(el)) return
      const range=document.createRange()
      range.selectNodeContents(el)
      areas.push(el.getBoundingClientRect(),...[...range.getClientRects()].filter(r=>r.width && r.height))
    }
    protect(trigger)
    const input=anchor instanceof HTMLInputElement
    const widget:Widget={
      type:input ? anchor.type : trigger===popup ? 'listbox' : 'combobox',
      value:triggerValue(anchor,popup),
      disabled:anchor.matches(':disabled') || !!anchor.closest('[aria-disabled="true" i],[inert]'),
      required:(input && anchor.willValidate && anchor.matches(':required')) || yes(trigger,'aria-required') || yes(anchor,'aria-required'),
      writable:!yes(trigger,'aria-readonly') && !yes(anchor,'aria-readonly') && (!input || anchor.matches(':read-write')),
      areas,
    }
    fields.set(anchor,widget)
    if (!popup) {widget.incomplete='missing';return}
    claimed.add(popup)
    if (popup!==trigger) protect(popup)
    widget.multiple=yes(popup,'aria-multiselectable')
    const items=new Set([...popup.querySelectorAll(option)].filter(el=>el.closest(list)===popup))
    for (const el of refs(popup,'aria-owns')) {
      if (!el || !el.matches(option+','+group)) {widget.incomplete='missing';continue}
      if (!popup.contains(el)) protect(el)
      if (el.matches(option)) items.add(el)
      else for(const child of el.querySelectorAll(option)) items.add(child)
    }
    if (yes(popup,'aria-busy') || yes(trigger,'aria-busy')) widget.incomplete='loading'
    if (!items.size) widget.incomplete??='empty'
    const options:Choice[]=[], selected:string[]=[]
    for (const item of items) {
      const size=item.getAttribute('aria-setsize'), pos=item.getAttribute('aria-posinset')
      if ((size!==null && Number(size)!==items.size) || (pos!==null && Number(pos)!==options.length+1)) widget.incomplete??='partial'
      // 折叠时弹层自身和外层容器可能隐藏，选项是否可用只检查到弹层内侧。
      const container=item.closest(group)
      const section=container && (popup.contains(container) || !popup.contains(item)) ? label(container) : null
      let hidden=false,disabled=false
      for(let el:Element|null=item;el && el!==popup;el=el.parentElement) {
        disabled ||= yes(el,'aria-disabled') || el.matches(':disabled')
        hidden ||= yes(el,'aria-hidden') || el.hasAttribute('inert') || getComputedStyle(el).display==='none'
        if(!popup.contains(item) && (el===container || !container)) break
      }
      // 自定义 option 没有规范规定的提交值。id、data-* 和焦点均不能代替它。
      const text=clean(item.textContent), name=JSON.stringify([label(item)||text,text])
      options.push({label:name,group:section,value:'',disabled,hidden})
      if (yes(item,'aria-selected') || yes(item,'aria-checked')) selected.push(JSON.stringify([section,name]))
    }
    if (!widget.incomplete) {
      widget.options=options
      widget.selection=JSON.stringify(selected)
    }
  }

  for(const el of triggers) {
    if(!visible(el) || fields.has(el)) continue
    // 组合框角色有时标在外层容器。只有一个可见输入框时，用它的原始值、位置及编辑状态。
    const editors=[...el.querySelectorAll('input')].filter(input=>visible(input) && !input.closest(list))
    const anchor=editors.length===1?editors[0]!:el
    const source=el.hasAttribute('aria-controls') || el.hasAttribute('aria-owns') ? el : anchor
    const attr=source.hasAttribute('aria-controls')?'aria-controls':'aria-owns'
    const linked=source.hasAttribute(attr) ? refs(source,attr) : [...el.querySelectorAll(list)]
    const choices=linked.filter((e):e is Element=>!!e && e.matches(list) && !(e instanceof HTMLSelectElement))
    collect(el,choices.length===1?choices[0]:undefined,anchor)
  }
  for(const el of lists) if (!claimed.has(el) && visible(el)) collect(el,el)
  return {fields,protectedRoots}
}
