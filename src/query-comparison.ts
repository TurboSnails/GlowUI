// 按原顺序比较，保留重复的参数名和原始编码。只标记同一页面重复加载时自行改变的值。
const name=(entry:string)=>entry.split('=',1)[0]

export function varyingParameters(a:string,b:string) {
  const x=a.split('&'), y=b.split('&')
  if (x.length!==y.length || x.some((v,i)=>name(v)!==name(y[i]!))) return undefined
  return x.flatMap((v,i)=>v!==y[i] ? [i] : [])
}

export function onlyVariableValues(a:string,b:string,left?:number[],right?:number[]) {
  if (!left?.length && !right?.length) return false
  return varyingParameters(a,b)?.every(i=>left?.includes(i) || right?.includes(i)) ?? false
}
