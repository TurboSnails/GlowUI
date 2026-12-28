import type { CDPSession } from 'playwright-core'
import { issueLocation, type Finding, type IssueLocation } from './check.ts'
import type { Measurement, Node } from './measure.ts'
import { sha256 } from './store.ts'

export type ControlError = {
  invalid:boolean
  // 空字符串表示没有生效的错误提示，null 表示未能确认。旧记录缺少整个字段。
  key:string|null
  broken?:true
  hints?:IssueLocation[]
  variable?:true
}

type Property = {name:string; value:{value?:unknown; relatedNodes?:{backendDOMNodeId:number}[]}}
type Sample = {location:IssueLocation; error?:ControlError}

// 只跟随 Chrome 当前暴露的错误关系。目标可能是嵌套的 alert，父节点本身通常没有名称。
export async function readControlError(session:CDPSession,properties:Property[],paths:string[],m:Measurement,nodes:Map<string,Node>):Promise<ControlError> {
  const invalid=properties.find(p=>p.name==='invalid')?.value.value
  if (!invalid || invalid==='false') return {invalid:false,key:''}
  const related=properties.find(p=>p.name==='errormessage')?.value.relatedNodes ?? []
  const targets=[...new Set(related.map(node=>node.backendDOMNodeId))]
  if (!targets.length) return {invalid:true,key:'',...(paths.length?{broken:true}:{})}
  const texts:string[]=[], hints:IssueLocation[]=[]
  for (const [index,backendNodeId] of targets.entries()) {
    const {nodes:tree}=await session.send('Accessibility.queryAXTree',{backendNodeId})
    // 忽略行内布局副本。相邻文字可能仅被隐藏装饰拆开，不能凭空插入空格。
    const text=tree.filter(n=>!n.ignored && n.role?.value!=='InlineTextBox')
      .map(n=>n.name?.value).filter(Boolean).join('').replace(/\s+/g,' ').trim()
    if (!text) continue
    texts.push(text)
    // 部分目标隐藏时，协议返回的次序不再与原引用一一对应，不能把框画到其他说明上。
    if (paths.length!==targets.length || hints.length>=3) continue
    const path=paths[index]!, node=nodes.get(path)
    if (!node?.seen) continue
    const hint=issueLocation(m,node,node.shownRect ?? node.rect)
    if (hint.box) hints.push({...hint,path})
  }
  return {invalid:true,key:texts.length?sha256(JSON.stringify(texts)):'',
    ...(texts.length<Math.max(paths.length,targets.length)?{broken:true}:{}),...(hints.length?{hints}:{})}
}

export function sameError(a:ControlError,b:ControlError) {
  return a.invalid===b.invalid && a.key===b.key && a.broken===b.broken
}

const testHint='请用相同的无效输入触发校验，移回控件，核对读屏提示是否说明错误和改正方法。'
export function brokenError(control:Sample,label:string):Finding {
  return {rule:'control-error-broken',level:'warn',locations:[control.location],testHint,
    message:label+'已标为无效，但关联的错误提示未能完整读取。请检查引用目标、可见性和提示内容。'}
}

export function errorFinding(from:Sample,to:Sample,label:string,previous:boolean):Finding|undefined {
  const old=from.error, next=to.error
  if (!old || !next) return
  if (old.key===null || next.key===null) return {rule:'control-error-unavailable',level:'warn',
    message:label+'的无效状态或错误提示未能完整核对。',locations:[to.location],testHint}
  if (sameError(old,next)) return
  if (old.variable || next.variable) return {rule:'control-error-variable',level:'warn',
    message:label+'的无效状态或错误提示在重复加载时也会变化，请在相同状态下核对。',locations:[to.location],testHint}
  if (next.broken) return brokenError(to,label)
  if (old.invalid!==next.invalid) return {rule:'control-invalid',level:'warn',locations:[to.location],testHint,
    message:label+(next.invalid?'现在标为无效。':'不再标为无效。')+'请确认两版的校验状态是否一致。'}
  if (!old.key || old.broken) return
  const locations:IssueLocation[]=previous ? [
    {...from.location,source:'previous',annotation:'described'},
    ...(old.hints ?? []).map((hint):IssueLocation=>({...hint,source:'previous',annotation:'errorHint'})),
  ] : [to.location]
  return {rule:'control-error',level:'warn',locations,testHint,
    message:label+'仍标为无效，'+(next.key?'关联的错误提示发生变化。':'原有的错误提示关联已断开，请核对是否用其他方式提供了说明。')}
}
