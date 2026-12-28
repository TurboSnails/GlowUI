// 只读浏览器解析的原生按钮命令。检查页面时不打开浮层，不派发 click 或 command。
import type { Page } from 'playwright-core'
import type { Finding, IssueLocation } from './check.ts'
import { fromOriginal } from './interaction-pairs.ts'
import { sha256 } from './store.ts'

const actions={toggle:'切换浮层',show:'显示浮层',hide:'隐藏浮层','show-modal':'打开模态对话框',close:'关闭对话框','request-close':'请求关闭对话框'}
type Action=keyof typeof actions
type Broken='form'|'target'|'kind'
export type Overlay={
  action:Action; mode?:string; id?:string; content?:string
  broken?:Broken
}
export type OverlaySample={location:IssueLocation; overlay?:Overlay|null; overlayVariable?:Change; overlayUnavailable?:true}
type Sample=OverlaySample

// 另一版中仍有原目标，才有依据说按钮指向了另一个弹层。整页 ID 集合不写进复查记录。
const inventory=new WeakMap<Overlay,Set<string>>()

function inspect(paths:string[]) {
  const panels=new Map<Element,number>()
  const data:{id:string;text:string;mode?:string}[]=[]
  function record(target:Element) {
    const index=panels.get(target)
    if (index!==undefined) return index
    const text:string[]=[]
    const walker=document.createTreeWalker(target,NodeFilter.SHOW_TEXT)
    while (walker.nextNode()) {
      const node=walker.currentNode
      if (!node.parentElement?.closest('script,style,template,textarea,option,[hidden]')) text.push(node.textContent ?? '')
    }
    const i=data.push({id:Element.prototype.getAttribute.call(target,'id') ?? '',text:text.join('').replace(/\s+/g,' ').trim(),
      mode:target instanceof HTMLElement ? target.popover ?? undefined : undefined})-1
    panels.set(target,i)
    return i
  }
  type Result={action:Action; panel?:number; broken?:Broken}
  const items=paths.map((path):Result|null=>{
    const button=document.querySelector(path)
    if (!(button instanceof HTMLButtonElement || button instanceof HTMLInputElement)) throw new Error('按钮已改变')
    if (button instanceof HTMLInputElement && !['button','reset','submit','image'].includes(button.type)) return null
    const command=button instanceof HTMLButtonElement ? button.command : ''
    const commandTarget=button instanceof HTMLButtonElement ? button.commandForElement : null
    const useCommand=!!commandTarget || !button.hasAttribute('popovertarget')
    let action:Action
    if (useCommand) {
      if (command==='show-modal' || command==='close' || command==='request-close') action=command
      else if (command==='toggle-popover' || command==='show-popover' || command==='hide-popover') action=command.split('-')[0] as Action
      else return null
    } else action=button.popoverTargetAction==='show' || button.popoverTargetAction==='hide' ? button.popoverTargetAction : 'toggle'
    // 表单内省略 type 时，按钮即使解析到了命令目标，也可能提交表单或忽略命令。
    if (button.form && button.getAttribute('type')?.toLowerCase()!=='button') return {action,broken:'form'}
    const target=useCommand ? commandTarget : button.popoverTargetElement
    if (!target) return {action,broken:'target'}
    const dialog=action==='show-modal' || action==='close' || action==='request-close'
    if (dialog ? !(target instanceof HTMLDialogElement) : !(target instanceof HTMLElement) || target.popover===null) {
      return {action,broken:'kind'}
    }
    return {action,panel:record(target)}
  })
  const ids=Array.from(document.querySelectorAll('[popover][id],dialog[id]'),el=>Element.prototype.getAttribute.call(el,'id') ?? '').filter(Boolean)
  return {items,ids,data}
}

export async function collectOverlays(page:Page,buttons:Sample[]) {
  if (!buttons.length) return
  const {items,ids,data}=await page.evaluate(inspect,buttons.map(c=>c.location.path))
  const targets=new Set(ids.map(id=>sha256(id)))
  const panels=data.map(p=>({id:p.id?sha256(p.id):undefined,content:sha256(p.text),mode:p.mode}))
  items.forEach((item,i)=>{
    if (!item) return
    const {panel,...info}=item
    const overlay={...info,...(panel===undefined?{}:panels[panel])}
    inventory.set(overlay,targets)
    buttons[i]!.overlay=overlay
  })
}

type Change='target'|'broken'|'mode'|'action'|'content'
function change(a:Overlay|null,b:Overlay|null):Change|undefined {
  if (b?.broken) return a?.broken===b.broken ? undefined : 'broken'
  if (a?.broken) return
  if (a?.action!==b?.action) return 'action'
  if (!a || !b) return
  if (a.id!==b.id && (a.id && inventory.get(b)?.has(a.id) || b.id && inventory.get(a)?.has(b.id))) return 'target'
  if (a.mode!==b.mode) return 'mode'
  if (a.content!==b.content) return 'content'
}

export function noteVariableOverlay(a:Sample,b:Sample) {
  if (a.overlay===undefined || b.overlay===undefined) return
  const variation=change(a.overlay,b.overlay) ?? change(b.overlay,a.overlay)
  if (variation) a.overlayVariable=variation
}

const testHint='在测试页用 Enter 操作按钮，检查弹出的内容、关闭方式和焦点返回位置。'
const reasons={form:'在表单中没有声明 type="button"，原生弹层操作不会生效',target:'找不到关联的弹层',kind:'关联元素不支持指定的弹层操作'}

export function brokenOverlay(button:Sample,label:string):Finding {
  return {rule:'overlay-broken',level:'warn',locations:[button.location],testHint,
    message:label+reasons[button.overlay!.broken!]+'。请检查按钮类型和目标关联。'}
}

export function overlayButtons(controls:(Sample & {role:string})[]) {
  const openers=new Map<string,Sample[]>()
  for (const c of controls) {
    const o=c.overlay
    if (c.role!=='button' || !o?.id || !['show','toggle','show-modal'].includes(o.action)) continue
    if (!openers.has(o.id)) openers.set(o.id,[])
    openers.get(o.id)!.push(c)
  }
  return openers
}

export function unavailableOverlay(button:Sample,label:string):Finding {
  return {rule:'overlay-unavailable',level:'warn',locations:[button.location],testHint,
    message:label+'的弹层信息未能完整读取，请手动检查。'}
}

export function overlayFinding(from:Sample,to:Sample,label:string,openers:Map<string,Sample[]>):Finding|undefined {
  if (from.overlayUnavailable || to.overlayUnavailable) return unavailableOverlay(to,label)
  const a=from.overlay,b=to.overlay
  if (a===undefined || b===undefined) return
  const what=change(a,b)
  if (!what) return
  const locations:IssueLocation[]=[to.location]
  // 时刻、库存等文字随加载变化，不影响对按钮目标或操作丢失的判断。
  const unstable=(c:Sample)=>c.overlayVariable && (c.overlayVariable===what || !['content','mode'].includes(c.overlayVariable))
  if (unstable(from) || unstable(to)) return {
    rule:'overlay-variable',level:'warn',locations,testHint,message:label+'的弹层在重复加载时也有变化，请在相同状态下核对。'}
  if (what==='broken') return {...brokenOverlay(to,label),level:a && !a.broken?'fail':'warn'}
  const kind=b?.action==='show-modal' || b?.action==='close' || b?.action==='request-close'?'对话框':'浮层'
  const buttons=b?.id && openers.get(b.id)
  if (what==='target' && buttons && buttons.length===2 && buttons.includes(to)) {
    const other=buttons.find(c=>c!==to)!
    const first:IssueLocation={...to.location,annotation:'opener'}
    fromOriginal(first,from.location.path)
    locations.splice(0,1,first,{...other.location,annotation:'sameOverlay'})
  }
  const message={
    action:a && b?'的操作从“'+actions[a.action]+'”变为“'+actions[b.action]+'”':a?'不再提供“'+actions[a.action]+'”操作':'新增了“'+actions[b!.action]+'”操作',
    target:'改为关联另一个'+kind+(locations.length===2?'，与另一按钮共用同一目标':''),
    content:'关联的'+kind+'文字发生变化',
    mode:'关联的浮层模式已改变，请核对点按外部和 Esc 能否关闭',
  }[what]
  return {rule:'overlay-'+what,level:what==='target' || what==='action' && a?'fail':'warn',message:label+message+'。',testHint,locations}
}
