import { issueLocation, type Finding, type IssueLocation } from './check.ts'
import type { GroupTarget, Measurement, Node } from './measure.ts'
import { fromOriginal } from './interaction-pairs.ts'
import { sha256 } from './store.ts'

// null 表示未读到，空字符串表示没有生效的组名。旧记录没有 groups。
export type ControlGroup={path:string; key:string|null; hints?:IssueLocation[]}
type Sample={location:IssueLocation; role?:string; groups?:ControlGroup[]; groupsVariable?:true}
type Target={target:GroupTarget; group:ControlGroup}

export function groupTargets(nodes:Map<string,Node>,controls:Sample[]) {
  const groups=new Map<string,Target>()
  for (const control of controls) {
    if (control.role!=='radio' && control.role!=='checkbox') continue
    // 同题多个选项共用一次协议读取。外层题干与内层小题都可能有名称。
    control.groups=(nodes.get(control.location.path)?.groupTargets ?? []).map(target=>{
      const path=target.path
      if (!groups.has(path)) groups.set(path,{target,group:{path,key:null}})
      return groups.get(path)!.group
    })
  }
  return groups
}

type AXGroup={
  ignored:boolean
  role?:{value?:unknown}
  name?:{value?:unknown; sources?:{superseded?:boolean; value?:unknown; attribute?:string; nativeSource?:string}[]}
}
export function readGroupName({target,group}:Target,ax:AXGroup,m:Measurement,nodes:Map<string,Node>) {
  const role=ax.role?.value
  const name=!ax.ignored && (role==='group' || role==='radiogroup')
    ? String(ax.name?.value ?? '').replace(/\s+/g,' ').trim() : ''
  group.key=name?sha256(name):''
  if (!name) return
  // aria-label 覆盖 legend 时，不能把画面上的 legend 标成组名来源。
  const source=ax.name?.sources?.find(s=>s.value && !s.superseded)
  const paths=source?.attribute==='aria-labelledby'?target.labels:
    source?.nativeSource==='legend' && target.legend?[target.legend]:[]
  const hints:IssueLocation[]=[]
  for (const path of new Set(paths)) {
    const node=nodes.get(path)
    if (!node?.seen) continue
    const hint=issueLocation(m,node,node.shownRect ?? node.rect)
    if (hint.box) hints.push({...hint,path})
    if (hints.length===3) break
  }
  if (hints.length) group.hints=hints
}

export function noteVariableGroups(from:Sample,to:Sample) {
  if (!from.groups || !to.groups) return
  const names=(groups:ControlGroup[])=>JSON.stringify(groups.map(g=>g.key).filter(k=>k!==''))
  if (names(from.groups)!==names(to.groups)) from.groupsVariable=true
}

export function* groupFindings(from:Sample,to:Sample,label:string,previous:boolean,reported:Set<string>):Generator<Finding> {
  if (!from.groups || !to.groups) return
  const before=from.groups.filter(g=>g.key!=='')
  if (!before.length) return
  const after=to.groups.filter(g=>g.key!=='')
  for (const [index,old] of before.entries()) {
    // 题目层级不变时逐层比较，不能让内外两层标题互换后相互抵消。
    // 新增或移除一层时，先保留仍能匹配的名称。
    const next=before.length===after.length ? after[index] : after.find(g=>g.key===old.key)
    if (reported.has(old.path) || old.key && old.key===next?.key) continue
    reported.add(old.path)
    if (old.key===null || after.some(g=>g.key===null)) {
      yield {rule:'control-group-unavailable',level:'warn',locations:[to.location],
        message:label+'的分组名称未能完整读取，请手动核对。'}
      continue
    }
    if (from.groupsVariable || to.groupsVariable) {
      yield {rule:'control-group-variable',level:'warn',locations:[to.location],
        message:label+'的分组名称在重复加载时也会变化，请在相同状态下核对。'}
      continue
    }
    const locations:IssueLocation[]=previous ? [
      {...from.location,source:'previous',annotation:'described'},
      ...(old.hints ?? []).map((hint):IssueLocation=>({...hint,source:'previous',annotation:'groupHint'})),
    ] : [to.location]
    // 复查按原分组定位，同一选项可能同时失去两层题干。
    if (previous) fromOriginal(locations[0]!,old.path)
    const changed=next || after.some(g=>!before.some(o=>o.key===g.key))
    yield {rule:'control-group',level:'warn',locations,
      message:label+'所在的分组名称'+(changed?'发生变化':'已丢失')+'。请核对选项对应的题目。',
      testHint:'开启读屏，用 Tab 进入这组选项，核对听到的题目和选项是否与画面一致。'}
  }
}
