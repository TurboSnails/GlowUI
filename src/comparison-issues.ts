import type { Finding } from './check.ts'
import { ruleLabel } from './rule-label.ts'
import type { ColorScheme } from './browser.ts'

export type SchemeMode = ColorScheme | 'both'
export type Sample = {size:string; colorScheme?:ColorScheme}
export const sampleKey=({size,colorScheme}:Sample)=>colorScheme ? size+'-'+colorScheme : size
export const schemeName=(scheme:SchemeMode)=>scheme==='both'?'浅色和深色':scheme==='dark'?'深色':'浅色'
export const sampleName=({size,colorScheme}:Sample)=>size.replace('x','×')+(colorScheme?' '+schemeName(colorScheme):'')
type Row = Sample & {findings:Finding[]}
type Level = Finding['level']
type Match = Sample & {level:Level; indexes:number[]}
export type IssueGroup = {rule:string; label:string; level:Level; matches:Match[]}

export function byViewport(a:Sample,b:Sample) {
  const [aw,ah]=a.size.split('x').map(Number), [bw,bh]=b.size.split('x').map(Number)
  return aw!-bw! || ah!-bh! || Number(a.colorScheme==='dark')-Number(b.colorScheme==='dark')
}

// 按检查规则汇总，不推测共同原因或未检查的宽度。索引指向该尺寸已展示的 findings。
export function groupFindings(rows:Row[]):IssueGroup[] {
  const groups=new Map<string,IssueGroup>()
  const paired=new Set(rows.map(r=>r.colorScheme)).size>1
  for (const {size,findings,colorScheme} of [...rows].sort(byViewport)) {
    const matches=new Map<string,Match>()
    findings.forEach(({rule,level},i)=>{
      let match=matches.get(rule)
      if (!match) {
        match={size,...(paired?{colorScheme}:{}),level,indexes:[]}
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
