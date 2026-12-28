import type { Control } from './controls.ts'
import type { Finding, IssueLocation } from './check.ts'
import { exclusiveChanges } from './exclusive-groups.ts'
import { fromOriginal } from './interaction-pairs.ts'

export type Disclosure={
  group:number; open:boolean; key:string; media:boolean
  contentVariable?:true; openVariable?:true; groupVariable?:true
}
type Panel=Control & {disclosure:Disclosure}
type Pair={from:Panel;to:Panel;ordinal:number}

export function panelPairs(matches:{from:Control;to:Control;ordinal:number}[],before:Control[]) {
  const panels=matches.filter((p):p is Pair=>!!p.from.disclosure && !!p.to.disclosure)
  if (panels.length>1) {
    const order=new Map(before.map((c,i)=>[c,i]))
    panels.sort((a,b)=>order.get(a.from)!-order.get(b.from)!)
  }
  return panels
}

const groups=(pairs:Pair[])=>exclusiveChanges(pairs,p=>p.from.disclosure.group,p=>p.to.disclosure.group)
export function noteVariablePanels(pairs:Pair[]) {
  for (const {from,to} of pairs) {
    const a=from.disclosure,b=to.disclosure
    if (a.open!==b.open) a.openVariable=true
    if (a.key!==b.key || a.media!==b.media) a.contentVariable=true
  }
  for (const {members} of groups(pairs)) for (const {from} of members) from.disclosure.groupVariable=true
}

function header({from,to}:Pair,annotation:'panelA'|'panelB'):IssueLocation {
  const location={...to.location,annotation}
  fromOriginal(location,from.location.path)
  return location
}

export function* panelChanges(pairs:Pair[]):Generator<Pair & {finding:Finding}> {
  for (const pair of pairs) {
    const {from,to,ordinal}=pair, a=from.disclosure,b=to.disclosure
    const label='第 '+ordinal+' 个折叠标题',locations=[to.location]
    const testHint='用 Tab 移到标题，按 Enter 或空格展开，核对正文和可用操作。'
    if (a.open!==b.open) {
      const variable=a.openVariable || b.openVariable
      yield {...pair,finding:{rule:variable?'details-variable':'details-open',level:'warn',locations,
        message:label+(variable?'的初始状态在重复加载时不稳定。':b.open?'下的内容改为默认展开。':'下的内容改为默认收起。'),
        testHint:'重新加载两版页面，在操作前核对哪些内容应该直接显示。'}}
    }
    // 两边都展开时，正文交给已有的可见文字对照。
    if (a.open && b.open || a.key===b.key) continue
    const variable=a.contentVariable || b.contentVariable, empty=!b.key && !b.media
    yield {...pair,finding:{rule:variable?'details-variable':empty?'details-empty':'details-content',
      level:empty && !variable?'fail':'warn',locations,testHint,
      message:label+(variable?'下的正文在重复加载时不稳定。':empty?'下的正文已消失，未找到替代图片或控件。':'下的文字已变化，请核对展开后的内容。')}}
  }
  for (const {a,b,merge} of groups(pairs)) {
    const variable=[a,b].some(p=>p.from.disclosure.groupVariable || p.to.disclosure.groupVariable)
    const label='第 '+a.ordinal+' 和第 '+b.ordinal+' 个折叠标题'
    yield {...a,finding:{
      rule:variable?'details-variable':merge?'details-exclusive':'details-independent',level:'warn',
      message:label+(variable?'的联动方式在重复加载时不稳定。':merge?'原本可以同时展开，现在展开一个会自动收起另一个。':'原本只能展开一个，现在可以同时展开。'),
      testHint:'先按 Enter 展开标题 A，再用空格展开标题 B，确认是否需要同时查看两段内容。',
      locations:[header(a,'panelA'),header(b,'panelB')],
    }}
  }
}
