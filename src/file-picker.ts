// 上传入口可能是标签，也可能直接是原生文件框。文件名、筛选原文和标识不参与报告。
import { issueLocation, type Finding } from './check.ts'
import { matchOwners, type Submission } from './form-submission.ts'
import { fromOriginal, interactionPairs } from './interaction-pairs.ts'
import type { Measurement, Node } from './measure.ts'

export type FilePicker = {
  ordinal:number; labels:number[]; index?:number; keys:string[]
  owner?:number; name:string; disabled:boolean; required:boolean
  multiple:boolean; directory:boolean; accept:string; capture:string|null
}
type Snapshot={m:Measurement;submission:Submission}

function filters(p:FilePicker) {
  const items=p.accept.split(',').map(s=>s.trim().replace(/[A-Z]/g,c=>c.toLowerCase()))
  return new Set(items.filter(s=>s.startsWith('.') || /^[^\s/;,]+\/[^\s/;,]+$/.test(s)))
}

function device(p:FilePicker,types:Set<string>) {
  if (p.capture===null || ![...types].some(s=>/^(image|video|audio)\//.test(s))) return '未指定'
  const mode=p.capture.toLowerCase()
  return mode==='user'?'前置':mode==='environment'?'后置':'设备默认'
}

function triggers(page:Snapshot) {
  const byNode=new Map<Node,FilePicker>()
  for (const picker of page.submission.uploads) for (const i of picker.labels) byNode.set(page.m.nodes[i]!,picker)
  for (const picker of page.submission.uploads) if (picker.index!==undefined) byNode.set(page.m.nodes[picker.index]!,picker)
  return byNode
}

function knownTargets(s:Submission) {
  const targets=new Map<string,FilePicker|null>(s.unlinkedFiles.map(key=>[key,null]))
  for (const p of s.uploads) for (const key of p.keys) targets.set(key,p)
  return targets
}

export function pickerFindings(before:Snapshot,after:Snapshot):Finding[] {
  const a=before.submission,b=after.submission
  if (!a.uploads.length && !b.uploads.length) return []
  const sameOwner=matchOwners(a,b)
  const oldKeys=knownTargets(a),newKeys=knownTargets(b)
  const left=triggers(before), right=triggers(after)
  // 同时保留改后失去关联的标签，才能在原来的入口处展示问题。
  const labels=(s:Snapshot)=>({...s.m,nodes:s.m.nodes.filter(n=>n.tag==='label')})
  const inputs=(s:Snapshot)=>({...s.m,nodes:s.m.nodes.filter(n=>n.tag==='input')})
  const {pairs}=interactionPairs(labels(before),labels(after),true)
  for (const [old,now] of interactionPairs(inputs(before),inputs(after)).pairs) pairs.set(old,now)
  const out:Finding[]=[], compared=new Set<FilePicker>()
  const add=(old:Node|undefined,now:Node|undefined,p:FilePicker,rule:string,message:string,testHint:string)=>{
    const n=now ?? old!
    const pos=issueLocation(now?after.m:before.m,n,n.shownRect ?? n.rect)
    pos.path=n.structure ?? n.selector
    if (!now) pos.source='previous'
    else fromOriginal(pos,old)
    out.push({rule,level:rule==='field-upload'?'fail':'warn',ordinal:p.ordinal,
      message:`第 ${p.ordinal} 个上传入口，${message}`,testHint,locations:[pos]})
  }
  const association='检查标签的 for 和文件框的 id，或把文件框放在对应标签内。'
  for (const [old,x] of left) {
    const now=pairs.get(old),y=now && right.get(now)
    if (!now || !y) {
      add(old,now,x,'field-upload',now?'不再关联文件框':'已移除',association)
      continue
    }
    right.delete(now)
    const changes:string[]=[]
    if (old.tag==='label' && (x.keys.some(k=>newKeys.has(k) && newKeys.get(k)!==y) ||
        y.keys.some(k=>oldKeys.has(k) && oldKeys.get(k)!==x))) changes.push('改为关联其他文件框')
    // 同一文件框可关联多个标签。每个入口都要查关联，设置变化只在首个入口报告。
    if (compared.has(y)) {
      if (changes.length) add(old,now,y,'field-upload',changes.join('、'),association)
      continue
    }
    compared.add(y)
    if (x.directory!==y.directory) changes.push(y.directory?'从选择文件改为选择文件夹':'从选择文件夹改为选择文件')
    if (!x.directory && !y.directory && x.multiple!==y.multiple) changes.push(y.multiple?'从单选变为多选':'从多选变为单选')
    // 可见文件框已有通用字段检查。隐藏文件框的行为需要从标签补查。
    if (x.index===undefined && y.index===undefined) {
      if (x.disabled!==y.disabled) changes.push(y.disabled?'文件框已禁用':'文件框已启用')
      if (x.required!==y.required) changes.push(y.required?'改为必填':'不再必填')
      if (x.owner===undefined || y.owner===undefined) {
        if (x.owner!==y.owner) changes.push(y.owner===undefined?'失去表单关联':'新增表单关联')
      } else if (!sameOwner(x.owner,y.owner)) changes.push('改为关联其他表单')
      else if (x.name!==y.name) changes.push(y.name?'提交名称变化':'失去提交名称')
    }
    if (changes.length) add(old,now,y,'field-upload',changes.join('、'),
      '在测试页点选入口，核对关联字段、可选择的项目和数量，无需提交。')
    const first=filters(x),second=filters(y)
    if (first.size!==second.size || [...first].some(s=>!second.has(s))) {
      add(old,now,y,'field-accept','文件类型筛选变化（accept）',
        '在目标设备打开选择器，核对原有文件类型是否仍可见。筛选提示无法保证上传成功。')
    }
    const was=device(x,first),is=device(y,second)
    if (was!==is) add(old,now,y,'field-capture',`拍摄偏好从${was}变为${is}（capture）`,
      '在目标手机核对拍摄或录音入口和默认设备，无需拍摄或上传。')
  }
  for (const [node,p] of right) add(undefined,node,p,'field-upload','新增文件选择操作',association)
  return out
}
