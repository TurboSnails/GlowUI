// 选项原文仅在本次比较中使用。返回给单页工具、终端和离线文件的只有数量与序号。
export type Choice = {value:string; label:string; group:string|null; disabled:boolean; hidden:boolean}

const labels = {
  removed:'移除', added:'新增', disabled:'禁用', enabled:'启用', hidden:'隐藏', shown:'恢复显示',
  value:'提交值变化', label:'显示文字变化', group:'分组变化', order:'顺序变化',
}
type Change = {kind:keyof typeof labels; count:number; before?:number; after?:number}
type Counts = {total:number; available:number}
export type OptionDiff = {before:Counts; after:Counts; changes:Change[]}

function counts(list:Choice[]):Counts {
  return {total:list.length,available:list.filter(o=>!o.hidden && !o.disabled).length}
}

export function compareOptions(before:Choice[],after:Choice[]):OptionDiff|undefined {
  // 先匹配相同的选项，再处理状态、分组、提交值和文案变化。每个索引只能用一次。
  const paired=new Map<number,number>(), used=new Set<number>()
  const match = (key:(o:Choice)=>string, ordered=false) => {
    const reverse=ordered && before.length>after.length
    const [short,long]=reverse ? [after,before] : [before,after]
    const slots=new Map<string,number[]>()
    for(let i=long.length-1;i>=0;i--) {
      if ((reverse ? paired : used).has(i)) continue
      const k=key(long[i]!)
      if (!slots.has(k)) slots.set(k,[])
      slots.get(k)!.push(i)
    }
    let start=0
    short.forEach((o,i)=>{
      if ((reverse ? used : paired).has(i)) return
      const candidates=slots.get(key(o))
      if (!candidates) return
      while (ordered && candidates.length && candidates.at(-1)!<start) candidates.pop()
      const j=candidates.pop()
      if (j===undefined) return
      paired.set(reverse?j:i,reverse?i:j)
      used.add(reverse?i:j)
      start=j+1
    })
  }
  // 同一选项可能在列表首尾各出现一次。先从左到右保留仍按原顺序出现的项，
  // 再用未消费的索引识别重排。不分配与两边长度乘积成正比的对照表。
  const identity=(o:Choice)=>JSON.stringify([o.value,o.label,o.group,o.disabled,o.hidden])
  if (before.length===after.length) {
    // 同名同值的兄弟项只有一个被禁用时，未变化的那个应该留在原位置。
    before.forEach((item,i)=>{
      if (identity(item)!==identity(after[i]!)) return
      paired.set(i,i)
      used.add(i)
    })
    if (paired.size===before.length) return
  } else match(identity,true)
  match(identity)
  match(o=>JSON.stringify([o.value,o.label,o.group]))
  match(o=>JSON.stringify([o.value,o.label]))
  match(o=>JSON.stringify([o.value,o.group]))
  match(o=>JSON.stringify([o.label,o.group]))

  const changes=new Map<Change['kind'],Change>()
  function record(kind:Change['kind'],i?:number,j?:number) {
    const found=changes.get(kind)
    if(found) { found.count++; return }
    const first:Change={kind,count:1}
    if(i!==undefined) first.before=i+1
    if(j!==undefined) first.after=j+1
    changes.set(kind,first)
  }
  // 只看仍然配对的项的相对次序，避免一次插入造成后面整列都被报为移动。
  const order=after.map((_,j)=>j).filter(j=>used.has(j))
  let rank=0
  before.forEach((a,i)=>{
    const j=paired.get(i)
    if (j===undefined) return record('removed',i)
    const b=after[j]!
    if (a.disabled!==b.disabled) record(b.disabled?'disabled':'enabled',i,j)
    if (a.hidden!==b.hidden) record(b.hidden?'hidden':'shown',i,j)
    if (a.value!==b.value) record('value',i,j)
    if (a.label!==b.label) record('label',i,j)
    if (a.group!==b.group) record('group',i,j)
    if (order[rank++]!==j) record('order',i,j)
  })
  after.forEach((_,j)=>{ if (!used.has(j)) record('added',undefined,j) })
  if (!changes.size) return
  return {before:counts(before),after:counts(after),changes:[...changes.values()]}
}

export function optionSummary(diff:OptionDiff) {
  const a=diff.before.available,b=diff.after.available
  const count = a===b ? `可选项仍为 ${a} 项` : `可选项从 ${a} 项${b<a?'减至':'增至'} ${b} 项`
  return count+'（'+diff.changes.map(c=>labels[c.kind]+' '+c.count+' 项').join('、')+'）'
}

export function optionExamples(diff:OptionDiff) {
  return diff.changes.map(({kind,count,before,after})=>{
    const where=[before && `改前第 ${before} 项`,after && `改后第 ${after} 项`].filter(Boolean).join(' → ')
    return {label:labels[kind],where:count>1?'例如'+where:where}
  })
}
