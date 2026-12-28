// 表单、控件名称和按钮值只供本次比较。输出只使用序号、结构路径和浏览器规范化后的方法。
import { issueLocation, type Finding } from './check.ts'
import { fromOriginal, interactionPairs, repeatMatches } from './interaction-pairs.ts'
import { onlyVariableValues, varyingParameters } from './query-comparison.ts'
import type { Measurement, Node } from './measure.ts'
import type { NativeControls } from './native-controls.ts'
import type { FilePicker } from './file-picker.ts'

export type SubmissionRoute = {
  method:'GET'|'POST'|'DIALOG'
  skipValidation:boolean
  site?:string; path?:string; query?:string; hash?:string; target?:string
  varyingParams?:number[]
  encoding?:'application/x-www-form-urlencoded'|'multipart/form-data'|'text/plain'
}

export type EnterRoute = {
  route:SubmissionRoute
  button?:number
  name?:string; value?:string
}

export type Binding = {
  index:number
  owner:number
  ordinal:number
  kind:'field'|'submit'|'image'|'reset'
  name:string
  disabled:boolean
  value?:string
  route?:SubmissionRoute
  enter?:EnterRoute|null
}
export type Submission = { forms:string[]; bindings:Binding[]; uploads:FilePicker[]; unlinkedFiles:string[]; native?:NativeControls }
type Snapshot = { m:Measurement; submission:Submission }

// 只在同一版重复加载时识别随机值，套样式后沿用已知位置。结构、方法和参数名仍须一致。
export function noteVariableSubmissions(sample:Snapshot,other:Snapshot,mode:'repeat'|'styled') {
  const matches=repeatMatches(sample.m,sample.submission.bindings,other.m,other.submission.bindings)
  function mark(a?:SubmissionRoute,b?:SubmissionRoute) {
    if (!a || a.method!=='POST') return
    delete a.varyingParams
    if (!b || b.method!=='POST' || !a.query || !b.query || a.site!==b.site || a.path!==b.path) return
    const indices=varyingParameters(a.query,b.query)
    if (indices) a.varyingParams=mode==='styled'?b.varyingParams:indices
  }
  for (const [a,b] of matches) {
    mark(a.route,b.route)
    mark(a.enter?.route,b.enter?.route)
  }
}

function ownerIndex(snapshot:Submission) {
  const ids=new Map<string,number>()
  snapshot.forms.forEach((id,i)=>{ if (id) ids.set(id,ids.has(id)?-1:i) })
  const owners=snapshot.bindings.map(b=>b.owner)
  for (const p of snapshot.uploads) if (p.labels.length && p.owner!==undefined) owners.push(p.owner)
  const used=[...new Set(owners)].sort((a,b)=>a-b)
  return { ids, used:new Map(used.map((owner,i)=>[owner,i])) }
}

// 优先使用两边都唯一的表单 id。框架每次分配新 id 时按文档顺序核对。
// 插入没有可见控件的表单会改变序号，此时只比较实际关联了控件的表单。
export function matchOwners(a:Submission,b:Submission) {
  const left=ownerIndex(a), right=ownerIndex(b)
  return (old:number,now:number) => {
    const id=a.forms[old]!, next=b.forms[now]!
    if (left.ids.get(id)===old && (right.ids.get(id) ?? -1)>=0) return id===next
    if (right.ids.get(next)===now && (left.ids.get(next) ?? -1)>=0) return false
    if (a.forms.length!==b.forms.length && left.used.size===right.used.size) return left.used.get(old)===right.used.get(now)
    return old===now
  }
}

function methodChanges(a:SubmissionRoute,b:SubmissionRoute) {
  const changes:string[]=[]
  if (a.method!==b.method) changes.push(`提交方法从 ${a.method} 变为 ${b.method}`)
  if (a.skipValidation!==b.skipValidation) changes.push(b.skipValidation?'提交时跳过浏览器校验':'提交时恢复浏览器校验')
  return changes
}

// 只输出变化类别。表单可能把令牌、用户编号等放在路径、查询串或目标窗口名中。
function destinationChanges(a:SubmissionRoute,b:SubmissionRoute) {
  const changes:string[]=[]
  if (a.method==='DIALOG' || b.method==='DIALOG') return {changes,variable:false}
  const variable=a.query!==b.query && onlyVariableValues(a.query ?? '',b.query ?? '',a.varyingParams,b.varyingParams)
  if (a.site!==b.site) changes.push('提交站点或协议变化')
  if (a.path!==b.path) changes.push('提交路径变化')
  if (a.method===b.method && a.query!==b.query && !variable) changes.push('提交地址查询参数变化')
  if (a.hash!==b.hash) changes.push('提交地址片段变化')
  if (a.target!==b.target) changes.push('提交结果打开方式变化')
  if (a.encoding && b.encoding && a.encoding!==b.encoding) changes.push(`提交编码从 ${a.encoding} 变为 ${b.encoding}`)
  return {changes,variable}
}

function differences(previous:Binding, current:Binding) {
  const changes:string[]=[]
  const kind={field:'输入字段',submit:'提交按钮',image:'图片提交按钮',reset:'重置按钮'}
  if (previous.kind!==current.kind) changes.push(`从${kind[previous.kind]}变为${kind[current.kind]}`)
  if (previous.name!==current.name) changes.push(!current.name?'失去提交名称（name）':!previous.name?'新增提交名称（name）':'提交名称变化（name）')
  if (previous.kind===current.kind && current.kind!=='field') {
    if (previous.disabled!==current.disabled) changes.push(current.disabled?'按钮已禁用':'按钮已启用')
    if (previous.name && previous.name===current.name && previous.value!==current.value) changes.push('按钮提交值变化')
    if (previous.route && current.route) changes.push(...methodChanges(previous.route,current.route))
  }
  return changes
}

export function submissionFindings(before:Snapshot,after:Snapshot):Finding[] {
  const a=before.submission, b=after.submission
  if (!a.bindings.length && !b.bindings.length) return []
  const sameOwner=matchOwners(a,b)
  // 只对齐原生控件，同时保留失去表单关联的节点，避免整页布局变化扩大匹配范围。
  const controls=(m:Measurement)=>({...m,nodes:m.nodes.filter(n=>/^(input|select|textarea|button)$/.test(n.tag))})
  const {pairs}=interactionPairs(controls(before.m),controls(after.m))
  const origins=new Map([...pairs].map(([old,node])=>[node,old]))
  const remaining=new Map(b.bindings.map(entry=>[after.m.nodes[entry.index]!,entry]))
  // 先给出按钮本身的变化，再给出它对输入框按 Enter 的影响。
  const findings:Finding[]=[], enterFindings:Finding[]=[]
  const add=(binding:Binding,changes:string[],node:Node|undefined,current?:Binding,rule='field-binding')=>{
    const position=node && issueLocation(after.m,node,node.shownRect ?? node.rect)
    if (position && node) {
      position.path=node.structure ?? node.selector
      fromOriginal(position,origins.get(node))
    }
    const who=binding.kind==='field'?'字段':'按钮'
    const moved=current && current.ordinal!==binding.ordinal ? `（现为第 ${current.ordinal} 个）` : ''
    const output=rule==='form-enter'?enterFindings:findings
    output.push({rule,level:rule==='form-variable'?'warn':'fail',message:`第 ${binding.owner+1} 个表单 · ${who} ${binding.ordinal}${moved} ${changes.join('、')}`,
      ...(position ? {locations:[position]} : {})})
  }
  const enterChecked=new Set<number>()
  const variableQuery='提交地址的参数值随加载变化，请手动确认'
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
    if (changes.length) add(previous,changes,node,current)
    if (previous.route && current.route && !previous.disabled && !current.disabled) {
      const route=destinationChanges(previous.route,current.route)
      if (route.changes.length) add(previous,route.changes,node,current,'form-destination')
      else if (route.variable) add(previous,[variableQuery],node,current,'form-variable')
    }
    if (previous.kind!=='field' || current.kind!=='field' || enterChecked.has(previous.owner) ||
        !sameOwner(previous.owner,current.owner) || previous.enter===undefined || current.enter===undefined) continue
    const old=previous.enter, now=current.enter
    if (!old && !now) continue
    // 同一个可见按钮的变化已在按钮处报告。只有默认入口改变或不可见时才另列 Enter 差异。
    if (old?.button!==undefined && now?.button!==undefined &&
        pairs.get(before.m.nodes[old.button]!)===after.m.nodes[now.button]) continue
    const enter:string[]=[]
    if (!old || !now) enter.push(now?'可触发表单提交':'不再触发表单提交')
    else {
      const route=destinationChanges(old.route,now.route)
      enter.push(...methodChanges(old.route,now.route),...route.changes)
      if (old.name!==now.name || old.value!==now.value) enter.push('默认按钮提交数据变化')
      if (!enter.length && route.variable) {
        enterChecked.add(previous.owner)
        add(previous,['按 Enter 时'+variableQuery],node,current,'form-variable')
      }
    }
    if (enter.length) {
      enterChecked.add(previous.owner)
      add(previous,['按 Enter 时'+enter.join('、')],node,current,'form-enter')
    }
  }
  for (const [node,current] of remaining) {
    add(current,[current.kind==='field'?'新增表单关联':current.kind==='reset'?'新增重置操作':'新增提交操作'],node)
  }
  return findings.concat(enterFindings)
}
