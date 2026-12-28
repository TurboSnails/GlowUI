import { uniquePairs } from './interaction-pairs.ts'

export type NativeControl={index?:number; kind:string; disabled:boolean; radioGroup?:number}
export type NativeControls={
  entries:{index:number; control?:number; wrapped:boolean; caption:string}[]
  controls:NativeControl[]
}

export function matchTargets(a:NativeControl[],b:NativeControl[]) {
  const {pairs,conflict}=uniquePairs(a,b)
  if (conflict) return pairs
  // 没有稳定 ID 时按同类型中的顺序补配。新增按钮不会影响输入框的对应关系。
  const taken=new Set(pairs.values())
  const left=Map.groupBy(a.filter(t=>!pairs.has(t)),t=>t.kind)
  const right=Map.groupBy(b.filter(t=>!taken.has(t)),t=>t.kind)
  for (const [kind,old] of left) {
    const next=right.get(kind)
    if (next?.length===old.length) old.forEach((t,i)=>pairs.set(t,next[i]!))
  }
  return pairs
}
