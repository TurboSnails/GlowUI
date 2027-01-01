// WCAG 2.5.8 的间距例外。仅比较可见矩形的拥挤变化，不推断等效操作或最终合规性。
import type { Measurement, Node, Rect } from './measure.ts'
import { issueLocation, type Finding } from './check.ts'

type Box = NonNullable<Node['tapBox']>
const small = (r:Rect) => r.w < 24 || r.h < 24
const cx = (r:Rect) => r.x + r.w / 2
const cy = (r:Rect) => r.y + r.h / 2
const left = (r:Rect) => small(r) ? Math.min(r.x,cx(r)-12) : r.x
const right = (r:Rect) => small(r) ? Math.max(r.x+r.w,cx(r)+12) : r.x+r.w

// 直径 24px 的圆与另一目标的矩形、另一小目标的圆都要核对。正好相切时通过。
function clearance(a:Box,b:Box) {
  const distance = (r:Box,t:Box) => Math.hypot(
    Math.max(0,t.x-cx(r),cx(r)-t.x-t.w),
    Math.max(0,t.y-cy(r),cy(r)-t.y-t.h))
  const edge = Math.min(small(a) ? distance(a,b) : Infinity, small(b) ? distance(b,a) : Infinity)
  const centers = small(a) && small(b) ? Math.hypot(cx(a)-cx(b),cy(a)-cy(b)) : Infinity
  return centers-24 <= edge-12 ? {margin:centers-24,distance:centers,limit:24} :
    {margin:edge-12,distance:edge,limit:12}
}

export type TargetPair = {before:Rect[];after:Rect[];detail:string;gap?:{index:number;minimum:number}}
type Risk = {a:Box;b:Box;gap:ReturnType<typeof clearance>;hint?:TargetPair['gap']}
const bySeverity=(x:Risk,y:Risk)=>x.gap.margin-y.gap.margin ||
  Math.min(x.a.y,x.b.y)-Math.min(y.a.y,y.b.y) || x.a.x-y.a.x
const displayLimit=50

// 控件被裁掉后不会再进入间距计算。不能把这种情况当成间距已修好。
export function clippedTargets(before:Measurement,after:Measurement):Finding | undefined {
  const clipped=after.nodes.filter(n=>n.clippedTapPath)
  if (!clipped.length) return
  const visible=new Set(before.nodes.flatMap(n=>n.tapBox?[n.tapBox.path]:[]))
  const affected=clipped.filter(n=>visible.has(n.clippedTapPath!))
  if (!affected.length) return
  const {rect,shownRect}=affected[0]
  let detail=''
  if (affected.length===1 && shownRect) {
    if (rect.w-shownRect.w>0.5) detail='控件宽 '+rect.w+'px，可见 '+shownRect.w+'px。'
    else if (rect.h-shownRect.h>0.5) detail='控件高 '+rect.h+'px，可见 '+shownRect.h+'px。'
  }
  return {
    rule:'pointer-clipped',level:'warn',
    message:affected.length+' 个原本可见的控件被容器裁切。'+detail+'请检查间距和容器尺寸。',
    locations:affected.slice(0,6).map(n=>({...issueLocation(after,n,n.shownRect ?? n.rect),path:n.clippedTapPath!}))
  }
}

// 同一个容器的两条轴可能分别属于不同的规范项。键只在试算期间使用。
export const gapKey=(selector:string,property:string)=>JSON.stringify([selector,property])
export type GapHints=Map<string,number>
export function mergeGapHints(into:GapHints,from:GapHints) {
  for (const [key,value] of from) into.set(key,Math.max(value,into.get(key) ?? 0))
}

function gapHint(a:Box,b:Box,shortfall:number,layouts:Map<string,Node>,hints:GapHints,targets?:ReadonlyMap<string,number>) {
  // 只有一条轴分离时才推测方向。斜对角和重叠的控件仍告警，不推算间距。
  const horizontal=a.x+a.w<=b.x || b.x+b.w<=a.x
  const vertical=a.y+a.h<=b.y || b.y+b.h<=a.y
  if (horizontal===vertical) return
  // 从结构路径找最近公共祖先，不能用 #id 前缀推断父子关系。若两个控件
  // 同处某个普通包装层内，包装层外的排列间距不会直接分开它们。
  let path=a.path
  while (path.includes(' > ')) {
    path=path.slice(0,path.lastIndexOf(' > '))
    if (!b.path.startsWith(path+' > ')) continue
    const owner=layouts.get(path)
    if (!owner?.gapFlow) return
    const axis=horizontal!==owner.gapFlow.vertical?'column-gap':'row-gap'
    const current=owner.style[axis]
    if (!current?.endsWith('px')) return
    const key=gapKey(owner.selector,axis)
    // 按控件大小不变、间距增加多少就分开多少估算。换行、轨道伸缩等由重放验证。
    const minimum=parseFloat(current)+shortfall
    hints.set(key,Math.max(minimum,hints.get(key) ?? 0))
    const index=targets?.get(key)
    return index===undefined?undefined:{index,minimum}
  }
}

export function targetCrowding(before:Measurement,after:Measurement,targetsByGap?:ReadonlyMap<string,number>) {
  const boxes=(m:Measurement)=>m.nodes.flatMap(n=>n.tapBox?[n.tapBox]:[])
  const targets=boxes(after)
  if (!targets.some(small)) return
  const original=new Map(boxes(before).map(b=>[b.path,b]))
  const layouts=new Map(after.nodes.filter(n=>n.gapFlow).map(n=>[n.gapFlow!.path,n]))
  const gaps:GapHints=new Map()
  targets.sort((a,b)=>left(a)-left(b))
  const risks:Risk[]=[], paths=new Set<string>()
  let count=0
  for (const [i,a] of targets.entries()) {
    const end=right(a)
    for (let j=i+1;j<targets.length && left(targets[j])<end;j++) {
      const b=targets[j]
      if (!small(a) && !small(b)) continue
      const gap=clearance(a,b)
      if (gap.margin>=0) continue
      const oldA=original.get(a.path),oldB=original.get(b.path)
      if (oldA && oldB && gap.margin>=clearance(oldA,oldB).margin) continue
      paths.add(a.path).add(b.path)
      const hint=layouts.size?gapHint(a,b,-gap.margin,layouts,gaps,targetsByGap):undefined
      count++
      risks.push({a,b,gap,hint})
      // 密集网格可能产生大量相邻组合。只限制展示与另存，不截断计数和试算依据。
      if (risks.length===displayLimit*2) risks.sort(bySeverity).splice(displayLimit)
    }
  }
  if (!count) return
  const selectors=new Set(after.nodes.flatMap(n=>n.tapBox && paths.has(n.tapBox.path)?[n.selector]:[]))
  const percent=(m:Measurement,{x,y,w,h}:Box)=>({x:100*x/m.width,y:100*y/m.height,w:100*w/m.width,h:100*h/m.height})
  const findings:Finding[]=[], pairs:TargetPair[]=[]
  const limit=count>displayLimit?'仅列出最拥挤的 '+displayLimit+' 对。':''
  for (const {a,b,gap,hint} of risks.sort(bySeverity).slice(0,displayLimit)) {
    const px=Math.floor(gap.distance*100)/100+'px'
    const detail=(gap.limit===24?'两个小控件中心相距 ':'小控件中心距相邻控件边缘 ')+px+'，不足 '+gap.limit+'px'
    const oldA=original.get(a.path),oldB=original.get(b.path)
    // 仅关联规范行号和数值，不传控件标识。原图找不齐同一对时，不用新图位置猜测原位置。
    const pair={
      before:oldA && oldB ? [percent(before,oldA),percent(before,oldB)] : [],
      after:[percent(after,a),percent(after,b)],detail,...(hint?{gap:hint}:{})
    }
    pairs.push(pair)
    const prefix=count===1?'':'第 '+pairs.length+' / '+count+' 对 · '
    findings.push({
      rule:'pointer-crowded',level:'warn',
      message:prefix+detail+'，可能误触。请增加控件尺寸或间距。'+(pairs.length===1?limit:''),
      locations:[a,b].map(({path},i)=>({path,box:pair.after[i]}))
    })
  }
  const message=count===1?findings[0].message:count+' 对控件可能误触。'+(limit || '请从最拥挤的一对开始核对。')
  return {selectors,findings,pairs,message,gaps}
}

// 保留单个检查结果的入口，返回风险最高的一对。
export function crowdedTargets(before:Measurement,after:Measurement):Finding | undefined {
  return targetCrowding(before,after)?.findings[0]
}
