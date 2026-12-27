// 表单、控件名称和按钮值只供本次比较。输出只使用序号、结构路径和浏览器规范化后的方法。
import { align, issueLocation, type Finding } from './check.ts'
import type { Measurement, Node } from './measure.ts'

export type Binding = {
  index:number
  owner:number
  ordinal:number
  kind:'field'|'submit'|'image'|'reset'
  name:string
  disabled:boolean
  value?:string
  method?:'GET'|'POST'|'DIALOG'
  skipValidation?:boolean
}
export type Submission = { forms:string[]; bindings:Binding[] }
type Snapshot = { m:Measurement; submission:Submission }

function ownerIndex(snapshot:Submission) {
  const ids=new Map<string,number>()
  snapshot.forms.forEach((id,i)=>{ if (id) ids.set(id,ids.has(id)?-1:i) })
  const used=[...new Set(snapshot.bindings.map(b=>b.owner))].sort((a,b)=>a-b)
  return { ids, used:new Map(used.map((owner,i)=>[owner,i])) }
}

// 优先使用两边都唯一的表单 id。框架每次分配新 id 时按文档顺序核对。
// 插入没有可见控件的表单会改变序号，此时只比较实际关联了控件的表单。
function matchOwners(a:Submission,b:Submission) {
  const left=ownerIndex(a), right=ownerIndex(b)
  return (old:number,now:number) => {
    const id=a.forms[old]!, next=b.forms[now]!
    if (left.ids.get(id)===old && (right.ids.get(id) ?? -1)>=0) return id===next
    if (right.ids.get(next)===now && (left.ids.get(next) ?? -1)>=0) return false
    if (a.forms.length!==b.forms.length && left.used.size===right.used.size) return left.used.get(old)===right.used.get(now)
    return old===now
  }
}

function differences(previous:Binding, current:Binding) {
  const changes:string[]=[]
  const kind={field:'输入字段',submit:'提交按钮',image:'图片提交按钮',reset:'重置按钮'}
  if (previous.kind!==current.kind) changes.push(`从${kind[previous.kind]}变为${kind[current.kind]}`)
  if (previous.name!==current.name) changes.push(!current.name?'失去提交名称（name）':!previous.name?'新增提交名称（name）':'提交名称变化（name）')
  if (previous.kind===current.kind && current.kind!=='field') {
    if (previous.disabled!==current.disabled) changes.push(current.disabled?'按钮已禁用':'按钮已启用')
    if (previous.name && previous.name===current.name && previous.value!==current.value) changes.push('按钮提交值变化')
    if (previous.method!==current.method) changes.push(`提交方法从 ${previous.method} 变为 ${current.method}`)
    if (previous.skipValidation!==current.skipValidation) changes.push(current.skipValidation?'提交时跳过浏览器校验':'提交时恢复浏览器校验')
  }
  return changes
}

export function submissionFindings(before:Snapshot,after:Snapshot):Finding[] {
  const a=before.submission, b=after.submission
  if (!a.bindings.length && !b.bindings.length) return []
  const sameOwner=matchOwners(a,b)
  // 只对齐原生控件，同时保留失去表单关联的节点，避免整页布局变化扩大匹配范围。
  const controls=(m:Measurement)=>({...m,nodes:m.nodes.filter(n=>/^(input|select|textarea|button)$/.test(n.tag))})
  const pairs=align(controls(before.m),controls(after.m))
  const remaining=new Map(b.bindings.map(entry=>[after.m.nodes[entry.index]!,entry]))
  const findings:Finding[]=[]
  const add=(binding:Binding,changes:string[],node:Node|undefined)=>{
    const position=node && issueLocation(after.m,node,node.shownRect ?? node.rect)
    if (position && node) position.path=node.structure ?? node.selector
    const who=binding.kind==='field'?'字段':'按钮'
    findings.push({rule:'field-binding',level:'fail',message:`第 ${binding.owner+1} 个表单 · ${who} ${binding.ordinal} ${changes.join('、')}`,
      ...(position ? {locations:[position]} : {})})
  }
  for (const previous of a.bindings) {
    const node=pairs.get(before.m.nodes[previous.index]!)
    const current=node && remaining.get(node)
    if (!current || !node) {
      const lost=previous.kind==='field'?'不再关联表单':previous.kind==='reset'?'不再重置表单':'不再提交表单'
      add(previous,[lost],node)
      continue
    }
    remaining.delete(node)
    const changes=differences(previous,current)
    if (!sameOwner(previous.owner,current.owner)) {
      changes.unshift(previous.owner===current.owner?'关联到不同的表单':`改为关联第 ${current.owner+1} 个表单`)
    }
    if (changes.length) add(previous,changes,node)
  }
  for (const [node,current] of remaining) {
    add(current,[current.kind==='field'?'新增表单关联':current.kind==='reset'?'新增重置操作':'新增提交操作'],node)
  }
  return findings
}
