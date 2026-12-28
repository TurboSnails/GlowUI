// 对照原生单选框的互斥关系。每组取一对能复现变化的选项，避免逐对枚举。
import { exclusiveChanges } from './exclusive-groups.ts'
import { issueLocation, type Finding, type IssueLocation } from './check.ts'
import type { Form } from './form-comparison.ts'
import { fromOriginal } from './interaction-pairs.ts'
import { matchTargets, type NativeControl } from './native-controls.ts'
import type { Node } from './measure.ts'

type Choice={group:number; node:Node; ordinal:number}
type Pair={old:Choice; now:Choice}

function choices({m,submission:{native}}:Form) {
  const result=new Map<NativeControl,Choice>()
  if (!native) return result
  // 自绘选项常隐藏原生圆圈。只有还能找到可见标签时，才能给出可复查的入口。
  const labels=new Map<number,Node>()
  for (const {index,control} of native.entries) {
    const label=m.nodes[index]!
    if (control!==undefined && label.seen && !labels.has(control)) labels.set(control,label)
  }
  native.controls.forEach((target,i)=>{
    if (target.radioGroup===undefined || target.disabled) return
    const field=target.index===undefined ? undefined : m.nodes[target.index]
    const node=field?.seen ? field : labels.get(i)
    if (node) result.set(target,{group:target.radioGroup,node,ordinal:result.size+1})
  })
  return result
}

export function radioFindings(before:Form,after:Form):Finding[] {
  const original=choices(before), current=choices(after)
  if (original.size<2 || current.size<2) return []
  const matches=matchTargets([...original.keys()],[...current.keys()])
  // 以原顺序为准，重排后仍选同一对作为证据。
  const pairs:Pair[]=[]
  for (const [target,old] of original) {
    const match=matches.get(target)
    if (match) pairs.push({old,now:current.get(match)!})
  }
  const position=({old,now}:Pair,annotation:'radioA'|'radioB'):IssueLocation=>{
    const n=now.node
    const location={...issueLocation(after.m,n,n.shownRect ?? n.rect),path:n.structure ?? n.selector,annotation}
    fromOriginal(location,old.node)
    return location
  }
  const results:Finding[]=[]
  for (const {a,b,merge} of exclusiveChanges(pairs,p=>p.old.group,p=>p.now.group)) {
    const which='第 '+a.now.ordinal+' 和第 '+b.now.ordinal+' 个单选框'
    results.push({
      rule:merge?'field-radio-merge':'field-radio-split',level:'fail',
      message:which+(merge?'原本可以分别选择，现在选中一项会取消另一项。':'原本只能选一项，现在可以同时选中。'),
      testHint:'检查两个选项的 name 和所属表单。在测试页依次选择 A、B，确认 A '+(merge?'是否应该保留。':'是否应该取消。'),
      locations:[position(a,'radioA'),position(b,'radioB')],
    })
  }
  return results
}
