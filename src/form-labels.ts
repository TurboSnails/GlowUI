// 原生标签的点击目标与读屏名称是两件事。只比较浏览器已解析的关系，不触发事件。
import { issueLocation, type Finding, type IssueLocation } from './check.ts'
import type { Submission } from './form-submission.ts'
import type { Measurement, Node } from './measure.ts'
import { fromOriginal, interactionPairs } from './interaction-pairs.ts'
import { matchTargets } from './native-controls.ts'

type Snapshot={m:Measurement;submission:Submission}

function location(m:Measurement,n:Node,annotation:'formLabel'|'labelTarget'):IssueLocation {
  return {...issueLocation(m,n,n.shownRect ?? n.rect),path:n.structure ?? n.selector,annotation}
}

export function labelFindings(before:Snapshot,after:Snapshot):Finding[] {
  const a=before.submission.native, b=after.submission.native
  if (!a?.entries.length) return []
  // 标题文字可能嵌在 span、b 等节点里，优先按不重复的显示文字配对。
  const captions=new Map<Node,string>()
  const labels=({m,submission}:Snapshot)=>({...m,nodes:(submission.native?.entries ?? []).map(e=>{
    const n=m.nodes[e.index]!
    captions.set(n,e.caption)
    return n
  })})
  const {pairs}=interactionPairs(labels(before),labels(after),n=>captions.get(n)!)
  const targets=matchTargets(a.controls,b?.controls ?? [])
  const current=new Map(b?.entries.map((e,i)=>[after.m.nodes[e.index]!,{ordinal:i+1,entry:e,target:e.control===undefined?undefined:b.controls[e.control]}]))
  const out:Finding[]=[]
  for (const [i,entry] of a.entries.entries()) {
    if (entry.control===undefined) continue
    const old=before.m.nodes[entry.index]!, from=a.controls[entry.control]!
    // 上传入口单独比较，包含目录、筛选和拍摄偏好。
    if (from.kind==='file' || !old.seen || from.disabled) continue
    const node=pairs.get(old), match=node && current.get(node), to=match?.target
    const expected=targets.get(from)
    let message:string,level:Finding['level']='fail'
    if (!node || !match || !node.seen) {
      level='warn'
      message='未匹配到原来的可见标签'
    } else if (!to) message='不再关联原生控件'
    else if (!expected) {
      level='warn'
      message='无法确认是否仍关联原来的控件'
    } else if (expected!==to) {
      // 两个同名选项连同包裹它们的标签一起移动，点击仍作用于标签内部的控件。
      if (entry.wrapped && match.entry.wrapped && entry.caption===match.entry.caption) continue
      message='改为关联其他控件'
    } else if (to.disabled && from.index===undefined && to.index===undefined) message='关联的控件已禁用'
    else continue
    const present=node?.seen && match!==undefined
    const label=present ? location(after.m,node,'formLabel') : location(before.m,old,'formLabel')
    if (present) fromOriginal(label,old)
    else label.source='previous'
    const locations=[label]
    if (present && to?.index!==undefined) locations.push(location(after.m,after.m.nodes[to.index]!,'labelTarget'))
    const ordinal=present ? match.ordinal : i+1
    out.push({rule:'field-label',level,ordinal,locations,
      message:(present?'':'改前')+'第 '+ordinal+' 个标签，'+message+'。请核对点击文字时的操作。',
      testHint:'检查 label 的 for 和控件的 id，或确认控件嵌在对应标签内。在测试页核对点文字后选中或聚焦的控件。'})
  }
  return out
}
