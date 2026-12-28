// 对照分组关系，不要求组名跨版本稳定。每个合并或拆分的组只取一对证据。
export function* exclusiveChanges<T>(pairs:T[],before:(pair:T)=>number,after:(pair:T)=>number) {
  for (const merge of [true,false]) {
    const group=merge?after:before, other=merge?before:after
    for (const members of Map.groupBy(pairs,group).values()) {
      const a=members[0]!, b=members.find(p=>other(p)!==other(a))
      if (b) yield {a,b,merge,members}
    }
  }
}
