// 地址、查询参数和文件名只随本次测量存在。提示中仅输出变化类别与结构位置。
import { issueLocation, type Finding } from './check.ts'
import { fromOriginal, interactionPairs, reordered, repeatMatches } from './interaction-pairs.ts'
import { onlyVariableValues, varyingParameters } from './query-comparison.ts'
import type { Measurement, Node } from './measure.ts'

const parts = {
  site:'站点或协议', path:'路径', query:'查询参数', hash:'片段', target:'打开方式', download:'下载设置',
}
type Part = keyof typeof parts
export type Destination = {
  site:string; path:string; query:string; hash:string; target:string; download:string|null
  anchored:boolean
}
export type ComparedLink = {
  index:number; ordinal:number; to:Destination|null
  variable?:Part[]
  varyingParams?:number[]
}
export type Navigation = {m:Measurement; links:ComparedLink[]}

const keys=Object.keys(parts) as Part[]
// 同一版项目会加载多次。动态签名的值不可靠，其他参数、链接路径和打开方式仍可独立判断。
export function noteVariableLinks(sample:Navigation,other:Navigation,mode:'repeat'|'styled') {
  const matches=repeatMatches(sample.m,sample.links,other.m,other.links)
  sample.links.forEach(link=>{
    const match=matches.get(link), a=link.to, b=match?.to
    if (!a || !b) return
    // 样式可能切换桌面与手机导航。只继承同一控件已有的波动，不把样式差异当作随机变化。
    if (mode==='styled') {
      if (match.variable) link.variable=match.variable
      if (match.varyingParams) link.varyingParams=match.varyingParams
      return
    }
    const variable=new Set<Part>()
    for (const k of keys) if (a[k]!==b[k]) {
      if (k==='query') {
        const varying=varyingParameters(a.query,b.query)
        if (varying) {
          link.varyingParams=varying
          continue
        }
      }
      variable.add(k)
    }
    if (variable.size) link.variable=[...variable]
  })
}

export function linkFindings(before:Navigation,after:Navigation):Finding[] {
  if (!before.links.length && !after.links.length) return []
  const anchors=(s:Navigation)=>({...s.m,nodes:s.links.map(l=>s.m.nodes[l.index]!)})
  const a=anchors(before), b=anchors(after)
  const {pairs,conflict}=interactionPairs(a,b,true)
  const origins=new Map([...pairs].map(([old,node])=>[node,old]))
  const remaining=new Map(after.links.map(l=>[after.m.nodes[l.index]!,l]))
  const out:Finding[]=[]
  if (conflict) out.push({rule:'identity-conflict',level:'warn',message:'链接的 ID 和测试标识指向不同元素，请人工核对对应关系。'})
  if (reordered(a.nodes,b.nodes,pairs)) out.push({rule:'link-order',level:'warn',message:'链接顺序变化，请核对阅读和键盘顺序。'})
  function add(link:ComparedLink, node:Node|undefined, message:string, manual=false) {
    const anchor=node ?? before.m.nodes[link.index]!
    const position=issueLocation(node?after.m:before.m,anchor,anchor.shownRect ?? anchor.rect)
    position.path=anchor.structure ?? anchor.selector
    if (!node) position.source='previous'
    else fromOriginal(position,origins.get(node))
    out.push({rule:manual?'link-variable':'link-changed',level:manual?'warn':'fail',
      message:`第 ${link.ordinal} 个链接 · ${message}`,ordinal:link.ordinal,locations:[position]})
  }
  for (const old of before.links) {
    const node=pairs.get(before.m.nodes[old.index]!), fresh=node && remaining.get(node)
    if (node) remaining.delete(node)
    if (!old.to) {
      if (fresh?.to) add(fresh,node,'新增跳转地址')
      continue
    }
    if (!fresh?.to) { add(old,node,node?'失去跳转地址':'已移除，请核对原页面'); continue }
    const a=old.to,b=fresh.to, changes:string[]=[], uncertain:string[]=[]
    for (const k of keys) {
      if (a[k]===b[k]) continue
      if (old.variable?.includes(k) || fresh.variable?.includes(k) || (k==='query' && onlyVariableValues(a.query,b.query,old.varyingParams,fresh.varyingParams))) {
        uncertain.push(parts[k])
      } else if (k==='download') {
        changes.push(b.download===null?'不再指定下载':a.download===null?'改为指定下载':'建议下载文件名变化')
      } else changes.push(parts[k]+'变化')
    }
    if (a.anchored && !b.anchored && a.hash===b.hash && a.path===b.path && a.site===b.site && a.query===b.query) changes.push('页内目标消失')
    if (changes.length) add(fresh,node,changes.join('、'))
    else if (uncertain.length) add(fresh,node,uncertain.join('、')+'随加载变化，请手动确认',true)
  }
  for (const [node,link] of remaining) if (link.to) add(link,node,'新增链接')
  return out
}
