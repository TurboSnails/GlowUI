import type { Finding } from './check.ts'
import { ruleLabel } from './rule-label.ts'

type Row = {size:string; findings:Finding[]}
type Level = Finding['level']
type Match = {size:string; level:Level; indexes:number[]}
export type IssueGroup = {rule:string; label:string; level:Level; matches:Match[]}

export function byViewport(a:Pick<Row,'size'>,b:Pick<Row,'size'>) {
  const [aw,ah]=a.size.split('x').map(Number), [bw,bh]=b.size.split('x').map(Number)
  return aw!-bw! || ah!-bh!
}

// 按检查规则汇总，不推测共同原因或未检查的宽度。索引指向该尺寸已展示的 findings。
export function groupFindings(rows:Row[]):IssueGroup[] {
  const groups=new Map<string,IssueGroup>()
  for (const {size,findings} of [...rows].sort(byViewport)) {
    const matches=new Map<string,Match>()
    findings.forEach(({rule,level},i)=>{
      let match=matches.get(rule)
      if (!match) {
        match={size,level,indexes:[]}
        matches.set(rule,match)
      }
      match.indexes.push(i)
      if (level==='fail') match.level='fail'
    })
    for (const [rule,match] of matches) {
      let group=groups.get(rule)
      if (!group) {
        group={rule,label:ruleLabel(rule),level:match.level,matches:[]}
        groups.set(rule,group)
      }
      if (match.level==='fail') group.level='fail'
      group.matches.push(match)
    }
  }
  return [...groups.values()].sort((a,b)=>Number(b.level==='fail')-Number(a.level==='fail') || b.matches.length-a.matches.length)
}
