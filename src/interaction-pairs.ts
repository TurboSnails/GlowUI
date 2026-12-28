// 标识只在同一次渲染的对象上有效，不写进 Measurement、报告或复查记录。
import { align, type IssueLocation } from './check.ts'
import type { Measurement, Node } from './measure.ts'

const identifiers=new WeakMap<object,string[]>()

export function rememberIdentifiers(node:object,keys:string[]) {
  identifiers.set(node,keys)
}

// 文件比较中，改前完全正常的节点也要参与匹配，否则无法区分移位和换了对象。
type AuditAnchor={path:string}
const auditAnchors=new WeakMap<Measurement,AuditAnchor[]>()

export function rememberAuditAnchors(m:Measurement,anchors:[string,string[]][]) {
  auditAnchors.set(m,anchors.map(([path,keys])=>{
    const anchor={path}
    rememberIdentifiers(anchor,keys)
    return anchor
  }))
}

export function auditOrigins(before:Measurement,after:Measurement) {
  const {pairs}=uniquePairs(auditAnchors.get(before) ?? [],auditAnchors.get(after) ?? [])
  const origins=new Map<string,string>()
  for (const [old,current] of pairs) origins.set(current.path,old.path)
  return origins
}

export function inheritIdentifiers(node:Node,control:object) {
  const keys=identifiers.get(node)
  if (keys) identifiers.set(control,keys)
}

// 标识已经在完整 DOM 中去重。两种标识指向不同对象时，不让其中一个抢走另一条匹配。
export function uniquePairs<T extends object>(before:T[],after:T[]) {
  const index=new Map<string,T>()
  for (const item of after) for (const key of identifiers.get(item) ?? []) index.set(key,item)
  const options=new Map<T,Set<T>>(), used=new Map<T,number>()
  for (const old of before) {
    const matches=new Set<T>()
    for (const key of identifiers.get(old) ?? []) {
      const item=index.get(key)
      if (item) matches.add(item)
    }
    for (const item of matches) used.set(item,(used.get(item) ?? 0)+1)
    if (matches.size) options.set(old,matches)
  }
  const pairs=new Map<T,T>()
  for (const [old,matches] of options) {
    const [item]=matches
    if (item && matches.size===1 && used.get(item)===1) pairs.set(old,item)
  }
  return {pairs,conflict:options.size!==pairs.size}
}

export function reordered<T>(before:T[],after:T[],pairs:Map<T,T>) {
  const order=new Map(after.map((item,i)=>[item,i]))
  let previous=-1
  for (const item of before) {
    const match=pairs.get(item)
    if (match===undefined) continue
    const index=order.get(match)!
    if (index<previous) return true
    previous=index
  }
  return false
}

// 链接和上传标签没有标识时，再尝试直接文字。文字必须在两版中各出现一次，目标不参与配对。
function labels(nodes:Node[],keyOf:(n:Node)=>string) {
  const index=new Map<string,Node|null>()
  for (const node of nodes) {
    const key=keyOf(node)
    if (key) index.set(key,index.has(key)?null:node)
  }
  return index
}

export function interactionPairs(before:Measurement,after:Measurement,useText:boolean | ((n:Node)=>string)=false) {
  const {pairs,conflict}=uniquePairs(before.nodes,after.nodes)
  const used=new Set(pairs.values())
  if (useText && !conflict) {
    // 行内顺序比唯一文字弱。先保留明确标识，文字无法对应时再试同行相对位置。
    const structural=new Map<Node,Node>()
    for (const [a,b] of pairs) if (identifiers.get(a)?.every(key=>key.startsWith('row-path:'))) {
      structural.set(a,b)
      pairs.delete(a)
      used.delete(b)
    }
    const keyOf=typeof useText==='function'?useText:(n:Node)=>n.text.trim()
    const right=labels(after.nodes,keyOf)
    for (const [text,old] of labels(before.nodes,keyOf)) {
      const item=right.get(text)
      if (old && item && !pairs.has(old) && !used.has(item)) {
        pairs.set(old,item)
        used.add(item)
      }
    }
    for (const [a,b] of structural) if (!pairs.has(a) && !used.has(b)) {
      pairs.set(a,b)
      used.add(b)
    }
  }
  const left=before.nodes.filter(n=>!pairs.has(n)), right=after.nodes.filter(n=>!used.has(n))
  if (left.length && right.length) {
    for (const [a,b] of align({...before,nodes:left},{...after,nodes:right})) pairs.set(a,b)
  }
  return {pairs,conflict}
}

// 对照图仍按现有坐标标注。复查时用同一份改前 HTML 的对应位置，新增节点单独区分。
const originalPaths=new WeakMap<IssueLocation,string>()
export function fromOriginal(position:IssueLocation,original?:Node|string) {
  const path=typeof original==='string' ? original : original?.structure ?? original?.selector
  originalPaths.set(position,path ?? 'added:'+position.path)
}
export const comparisonPath=(position:IssueLocation)=>originalPaths.get(position) ?? position.path

// 同一版重复加载时只信任稳定标识或相同结构路径，避免把无关控件的波动带到下一轮。
export function repeatMatches<T extends {index:number}>(before:Measurement,left:T[],after:Measurement,right:T[]) {
  const matches=new Map<T,T>()
  const path=(node:Node)=>node.structure ?? node.selector
  const {pairs}=uniquePairs(left.map(x=>before.nodes[x.index]!),right.map(x=>after.nodes[x.index]!))
  const byNode=new Map(right.map(x=>[after.nodes[x.index]!,x]))
  const taken=new Set(pairs.values())
  const byPath=new Map(right.filter(x=>!taken.has(after.nodes[x.index]!)).map(x=>[path(after.nodes[x.index]!),x]))
  for (const item of left) {
    const node=before.nodes[item.index]!, paired=pairs.get(node)
    const match=paired?byNode.get(paired):byPath.get(path(node))
    if (match) matches.set(item,match)
  }
  return matches
}
