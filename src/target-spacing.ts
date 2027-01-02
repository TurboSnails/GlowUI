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
type Clearance={margin:number;distance:number;limit:12|24;center?:'a'|'b'}
function clearance(a:Box,b:Box):Clearance {
  const distance = (r:Box,t:Box) => Math.hypot(
    Math.max(0,t.x-cx(r),cx(r)-t.x-t.w),
    Math.max(0,t.y-cy(r),cy(r)-t.y-t.h))
  const fromA=small(a)?distance(a,b):Infinity, fromB=small(b)?distance(b,a):Infinity
  const edge = Math.min(fromA,fromB)
  const centers = small(a) && small(b) ? Math.hypot(cx(a)-cx(b),cy(a)-cy(b)) : Infinity
  return centers-24 <= edge-12 ? {margin:centers-24,distance:centers,limit:24} :
    {margin:edge-12,distance:edge,limit:12,center:fromA<=fromB?'a':'b'}
}

// 两次都量到边缘时，也要确认量的是同一控件的中心。
function comparableDistance(previous:Clearance|undefined,current:Clearance) {
  if (previous?.limit===current.limit && previous.center===current.center && Number.isFinite(previous.distance))
    return previous.distance
}

export type TargetPair = {before:Rect[];after:Rect[];detail:string;gap?:{index:number;minimum:number}}
type Risk = {a:Box;b:Box;gap:ReturnType<typeof clearance>;remaining?:ReturnType<typeof clearance>;hint?:TargetPair['gap'];gapRisk?:Finding['gapRisk']}
const bySeverity=(x:Risk,y:Risk)=>x.gap.margin-y.gap.margin ||
  Math.min(x.a.y,x.b.y)-Math.min(y.a.y,y.b.y) || x.a.x-y.a.x
const displayLimit=50

// 控件被裁掉后不会再进入间距计算。不能把这种情况当成间距已修好。
// 仅在重放期间按两个按钮的结构路径和物理方向匹配，不将路径写入间距实测记录。
export type ButtonTargets=Map<string,Map<string,{index:number;css:number;unchanged?:true}>>

// 整组与局部试算使用相同的按钮集合。保留内边距的邻居也可能被挤动。
export function buttonShift(before:Measurement,after:Measurement,buttons:ButtonTargets) {
  if (!buttons.size || before.width!==after.width || before.height!==after.height) return
  const locate=(m:Measurement)=>{
    const found=new Map<string,Node>()
    for (const n of m.nodes) {
      const path=n.tapBox?.path
      if (!path || !buttons.has(path)) continue
      if (n.tag!=='button' || found.has(path)) return
      found.set(path,n)
    }
    if (found.size===buttons.size) return found
  }
  const start=locate(before),end=locate(after)
  if (!start || !end) return
  let maximum=0
  for (const [path,a] of start) {
    const b=end.get(path)!
    if (a.selector!==b.selector || a.kind!==b.kind || a.text!==b.text || a.image!==b.image) return
    maximum=Math.max(maximum,Math.abs(a.tapBox!.x-b.tapBox!.x),Math.abs(a.tapBox!.y-b.tapBox!.y))
  }
  if (Number.isFinite(maximum)) return maximum
}

type SelectedGaps=ReadonlyMap<string,number>|ReadonlySet<string>
export function clippedTargets(before:Measurement,after:Measurement,selected?:SelectedGaps,buttons?:ButtonTargets):Finding | undefined {
  const clipped=after.nodes.filter(n=>n.clippedTapPath)
  if (!clipped.length && !buttons?.size) return
  const visible=new Set(before.nodes.flatMap(n=>n.tapBox?[n.tapBox.path]:[]))
  const watched=selected?.size ? clippedOnAxis(after,selected) : undefined
  const affected=clipped.filter(n=>visible.has(n.clippedTapPath!) || watched?.(n))
  if (affected.length) return clipFinding(after,affected,affected.every(n=>visible.has(n.clippedTapPath!)))
  if (buttons?.size) {
    const present=new Set(boxes(after).map(b=>b.path))
    for (const path of buttons.keys()) if (visible.has(path) && !present.has(path))
      return {rule:'pointer-clipped',level:'warn',message:'调整内边距后无法确认原按钮仍可点按，请检查裁切或遮挡。'}
  }
}

function clippedOnAxis(m:Measurement,selected:SelectedGaps) {
  const containers=new Map(m.nodes.filter(n=>n.gapFlow).map(n=>[n.selector,n.gapFlow!]))
  return ({tapClip,clippedTapPath}:Node)=>{
    if (!tapClip || !clippedTapPath) return false
    const flow=containers.get(tapClip.owner)
    return flow && selected.has(gapKey(tapClip.owner,clippedGapAxis(flow,tapClip.padding)))
  }
}

function clipFinding(after:Measurement,affected:Node[],compared:boolean):Finding | undefined {
  if (!affected.length) return
  const {rect,shownRect}=affected[0]
  let detail=''
  if (affected.length===1 && shownRect) {
    if (rect.w-shownRect.w>0.5) detail='控件宽 '+rect.w+'px，可见 '+shownRect.w+'px。'
    else if (rect.h-shownRect.h>0.5) detail='控件高 '+rect.h+'px，可见 '+shownRect.h+'px。'
  }
  return {
    rule:'pointer-clipped',level:'warn',
    message:affected.length+(compared?' 个原本可见的控件':' 个控件')+'被容器裁切。'+detail+'请检查间距和容器尺寸。',
    locations:affected.slice(0,6).map(n=>({...issueLocation(after,n,n.shownRect ?? n.rect),path:n.clippedTapPath!}))
  }
}

// 同一个容器的两条轴可能分别属于不同的规范项。另存时只保留键的摘要。
export const gapKey=(selector:string,property:string)=>JSON.stringify([selector,property])
export function clippedGapAxis(flow:NonNullable<Node['gapFlow']>,padding:string) {
  const horizontal=padding==='padding-left' || padding==='padding-right'
  return horizontal!==flow.vertical?'column-gap':'row-gap'
}
export type GapHints=Map<string,number>
export function mergeGapHints(into:GapHints,from:GapHints) {
  for (const [key,value] of from) into.set(key,Math.max(value,into.get(key) ?? 0))
}

function gapHint(a:Box,b:Box,shortfall:number,layouts:Map<string,Node>) {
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
    const css=parseFloat(current)
    return {key,css,minimum:css+shortfall,path,axis}
  }
}

const percent=(m:Measurement,{x,y,w,h}:Box)=>({x:100*x/m.width,y:100*y/m.height,w:100*w/m.width,h:100*h/m.height})

export type ButtonBox=Rect & {
  axis?:'x'|'y'
  targets?:{box:Rect;picks:{index:number;unchanged?:true}[]}[]
}

// 用每张图自己的命中框取景。保留参与检查的邻居，只有实际应用的修正项能画标记。
export function buttonBox(m:Measurement,buttons?:ButtonTargets):ButtonBox|undefined {
  if (!buttons?.size) return
  const taps=m.nodes.flatMap(n=>n.tag==='button' && n.tapBox?[n.tapBox]:[])
  const group=taps.filter(b=>buttons.has(b.path))
  if (group.length!==buttons.size || new Set(group.map(b=>b.path)).size!==buttons.size) return
  let x=m.width,y=m.height,right=0,bottom=0
  for (const b of group) {
    x=Math.min(x,b.x)
    y=Math.min(y,b.y)
    right=Math.max(right,b.x+b.w)
    bottom=Math.max(bottom,b.y+b.h)
  }
  const bounds={x:x*100/m.width,y:y*100/m.height,w:(right-x)*100/m.width,h:(bottom-y)*100/m.height}
  if (group.length>64) return bounds
  // 序号只用于同一父容器内完整且不重叠的单行或单列。换行、缺项时仍可标出实测位置。
  const parent=(path:string)=>path.slice(0,path.lastIndexOf(' > '))
  const owner=parent(group[0].path)
  const complete=group.every(b=>parent(b.path)===owner) && m.nodes.every(n=>{
    if (n.tag!=='button' || !n.seen) return true
    const path=n.tapBox?.path ?? n.structure ?? n.clippedTapPath ?? n.selector
    return !path.startsWith('#') && (parent(path)!==owner || buttons.has(path))
  })
  let axis:ButtonBox['axis']
  if (complete) {
    if (group.every(b=>b.y<=cy(group[0]) && b.y+b.h>cy(group[0]))) {
      group.sort((a,b)=>a.x-b.x)
      if (group.every((b,i)=>!i || group[i-1].x+group[i-1].w<=b.x)) axis='x'
    } else if (group.every(b=>b.x<=cx(group[0]) && b.x+b.w>cx(group[0]))) {
      group.sort((a,b)=>a.y-b.y)
      if (group.every((b,i)=>!i || group[i-1].y+group[i-1].h<=b.y)) axis='y'
    }
  }
  return {...bounds,axis,targets:group.map(b=>({box:percent(m,b),
    picks:[...buttons.get(b.path)!.values()].map(({index,unchanged})=>({index,unchanged}))}))}
}
type Space={axis:'x'|'y';px:number;boxes:Rect[];centerDistance?:number}
export type TargetTrace={paths:[string,string];current:Space}
export type MeasuredSpace={pair:number;current:Space;actual:Space}

// gap 是轨道间距。轨道伸展后，两个可点击外框之间的实际空白可能更大。
function space(m:Measurement,a:Box,b:Box):Space|undefined {
  const x=Math.max(a.x-b.x-b.w,b.x-a.x-a.w)
  const y=Math.max(a.y-b.y-b.h,b.y-a.y-a.h)
  if ((x>=0)===(y>=0)) return
  const gap=clearance(a,b)
  return {axis:x>=0?'x':'y',px:Math.max(x,y),boxes:[percent(m,a),percent(m,b)],
    ...(gap.limit===24 && Number.isFinite(gap.distance)?{centerDistance:gap.distance}:{})}
}

// 仅在本轮试算期间按结构路径匹配。裁切、换行导致轴改变或只剩一项时，省略这对读数。
export function measureSpaces(m:Measurement,traces?:TargetTrace[]):MeasuredSpace[] {
  if (!traces?.length) return []
  const taps=new Map(m.nodes.flatMap(n=>n.tapBox?[[n.tapBox.path,n.tapBox] as const]:[]))
  return traces.flatMap(({paths,current},pair)=>{
    const a=taps.get(paths[0]),b=taps.get(paths[1])
    const actual=a && b && space(m,a,b)
    return actual?.axis===current.axis?[{pair,current,actual}]:[]
  })
}

const boxes=(m:Measurement)=>m.nodes.flatMap(n=>n.tapBox?[n.tapBox]:[])
const layoutsOf=(m:Measurement)=>new Map(m.nodes.filter(n=>n.gapFlow).map(n=>[n.gapFlow!.path,n]))

// 初次推荐和复查使用同一组几何判定。按影响范围的左边界排序，排除不可能相交的远处控件。
function* nearbyPairs(targets:Box[],shrink=0) {
  if (!targets.some(small)) return
  targets.sort((a,b)=>left(a)-left(b))
  for (const [i,a] of targets.entries()) {
    const end=right(a)+shrink
    for (let j=i+1;j<targets.length && left(targets[j])<end;j++) {
      const b=targets[j]
      if (!small(a) && !small(b)) continue
      const gap=clearance(a,b)
      if (gap.margin<shrink) yield {a,b,gap}
    }
  }
}

export function initialGapHints(m:Measurement,maxShrink:number,
  crowded?:(key:string,a:string,b:string,shortfall:number)=>void):GapHints {
  const gaps:GapHints=new Map(),layouts=layoutsOf(m)
  if (!layouts.size) return gaps
  const controls=boxes(m)
  // 两个完整尺寸的按钮也可能在手机上变小。0 只保留可追踪的轴，不代表已发现风险。
  // 按结构顺序看相邻项，方向仍由外框和最近公共容器确定。全量风险另按几何距离扫描。
  for (let i=1;i<controls.length;i++) {
    const hint=gapHint(controls[i-1],controls[i],0,layouts)
    if (hint) gaps.set(hint.key,0)
  }
  // 原稿恰好相切时余量为零。初选要考虑缩小后可能引入的风险，复查仍只报实测不足。
  for (const {a,b,gap} of nearbyPairs(controls,maxShrink)) {
    const hint=gapHint(a,b,-gap.margin,layouts)
    if (hint && gap.margin<0) crowded?.(gapKey(hint.path,hint.axis),a.path,b.path,-gap.margin)
    if (hint && hint.minimum>0) gaps.set(hint.key,Math.max(hint.minimum,gaps.get(hint.key) ?? 0))
  }
  return gaps
}

export type GapSample={
  index:number;css:number;axis:Space['axis'];px:number;previous:number
  distance:number;priorDistance?:number;limit:number;before:Rect[];after:Rect[];padding?:true;singleButton?:true
}

// 各画面各保留一对。先看余量最小的画面，余量相同时优先展示原先更拥挤的一对。
// 必须能回到取得该读数的原始画面。超出截图预算时不使用其他画面替代。
export function gapSampleGroup<T extends GapSample & {size:string}>(group:T[],captured:string[]) {
  const margin=(x:T)=>x.distance-x.limit
  const previous=(x:T)=>(x.priorDistance ?? x.distance)-x.limit
  const first=group.toSorted((a,b)=>margin(a)-margin(b) || previous(a)-previous(b))[0]
  if (!first || !captured.includes(first.size)) return
  const others=group.filter(x=>x!==first && captured.includes(x.size))
  return {...first,...(others.length?{others}:{})}
}

export type GapProof={
  shot:string;width:number;height:number;screen:number;dark:boolean
  samples:(Omit<GapSample,'index'|'before'> & {label:string;from:number})[]
}

// 运行文件可在工具外编辑。只有已知的规范名称和有效的百分比位置才用于标注截图。
export function checkedGapProof(proof?:GapProof) {
  if (!proof || typeof proof.shot!=='string' || !/^[a-f0-9]{64}$/.test(proof.shot) || typeof proof.dark!=='boolean' ||
      ![proof.width,proof.height,proof.screen].every(n=>Number.isSafeInteger(n) && n>0) ||
      !Array.isArray(proof.samples) || !proof.samples.length || proof.samples.length>12) return
  for (const item of proof.samples) {
    const labels=item?.padding===true?['按钮内边距（左右）','按钮内边距（上下）']:['排列间距','排列间距（列）','排列间距（行）']
    if (!item || !labels.includes(item.label) || (item.padding!==undefined && item.padding!==true) ||
        (item.singleButton!==undefined && (!item.padding || item.singleButton!==true)) ||
        !['x','y'].includes(item.axis) || ![12,24].includes(item.limit) || item.distance<item.limit ||
        (item.priorDistance!==undefined && (!Number.isFinite(item.priorDistance) || item.priorDistance<0)) ||
        ![item.from,item.css,item.px,item.previous,item.distance].every(n=>Number.isFinite(n) && n>=0) ||
        !Array.isArray(item.after) || item.after.length!==2 || !item.after.every(r=>r &&
          [r.x,r.y,r.w,r.h].every(n=>Number.isFinite(n) && n>=0) && r.w>0 && r.h>0 &&
          r.x+r.w<=100.00001 && r.y+r.h<=100.00001)) return
  }
  return proof
}

// 预览、保存记录和离线报告共用读数单位与精度。
export function gapSampleText(sample:Omit<GapSample,'index'|'before'>) {
  const px=(n:number)=>+(n.toFixed(3))+'px'
  const {axis,previous,css,distance,limit}=sample
  const detail=limit===24?'两个小控件中心相距 ':'小控件中心距相邻控件边缘 '
  const prior=sample.priorDistance===undefined || px(sample.priorDistance)===px(distance)?'':'原为 '+px(sample.priorDistance)+'，'
  const difference=sample.px-css
  return {title:px(css)+'，实测外框间距 '+px(sample.px),
    note:sample.singleButton?'这对按钮中，只有一个改了内边距。':sample.padding || Math.abs(difference)<0.001?'':'外框间距比设置值'+(difference>0?'大 ':'小 ')+px(Math.abs(difference))+'。对齐方式、网格轨道或外边距都可能影响实际距离。',
    detail:detail+px(distance)+'（'+prior+'参考下限 '+limit+'px）',
    comparison:(axis==='x'?'水平':'垂直')+'外框间距'+(previous===sample.px?'保持 ':' '+px(previous)+' → ')+px(sample.px)}
}

// 仅解释已检查的同一对控件。用余量比较中心距离和中心到边缘的距离，不能直接比较两种读数。
export function gapSamples(before:Measurement,after:Measurement,selected:ReadonlyMap<string,number>,buttons?:ButtonTargets) {
  const result=new Map<number,GapSample>()
  if (!selected.size && !buttons?.size) return result
  const original=new Map(boxes(before).map(b=>[b.path,b]))
  const layouts=layoutsOf(after),prior=layoutsOf(before)
  for (const {a,b,gap} of nearbyPairs(boxes(after),24)) {
    if (gap.margin<0) continue
    const hint=gapHint(a,b,0,layouts)
    if (!hint) continue
    const axis=a.x+a.w<=b.x || b.x+b.w<=a.x?'x':'y'
    const padding=buttons?.get(a.path)?.get(axis)
    const other=buttons?.get(b.path)?.get(axis)
    const pair=padding && other?.index===padding.index && !(padding.unchanged && other.unchanged)?padding:undefined
    const owner=selected.get(hint.key)
    if (!pair && owner===undefined) continue
    const x=original.get(a.path),y=original.get(b.path)
    if (!x || !y || gapHint(x,y,0,prior)?.key!==hint.key) continue
    const from=space(before,x,y),to=space(after,a,b)
    if (!from || !to || from.axis!==to.axis) continue
    const priorDistance=comparableDistance(clearance(x,y),gap)
    // 同一对按钮可以同时证明排列间距和内边距两项调整。各组仍独立保留余量最小的一对。
    for (const index of [owner,pair?.index]) {
      if (index===undefined) continue
      const best=result.get(index)
      if (best && best.distance-best.limit<=gap.margin) continue
      const pad=pair?.index===index?pair:undefined
      result.set(index,{index,css:pad?.css ?? hint.css,axis:to.axis,px:to.px,previous:from.px,
        ...(pad?{padding:true as const}:{}),
        ...(pad && (pad.unchanged || other?.unchanged)?{singleButton:true as const}:{}),
        ...(priorDistance!==undefined && priorDistance!==gap.distance?{priorDistance}:{}),
        distance:gap.distance,limit:gap.limit,before:from.boxes,after:to.boxes})
    }
  }
  return result
}

export function targetCrowding(before:Measurement,after:Measurement,targetsByGap?:ReadonlyMap<string,number>,traces?:TargetTrace[],buttons?:ButtonTargets) {
  return collectCrowding(after,{before,targetsByGap,traces,buttons})
}

// 换尺寸没有同尺寸的父方案。只报告所选方向上的实测风险，不判断变化方向。
export function repairedGapFindings(after:Measurement,selected:ReadonlySet<string>,repaired?:ReadonlySet<string>):Finding[] {
  if (!selected.size) return []
  const affected=repaired?.size?after.nodes.filter(clippedOnAxis(after,repaired)):[]
  const clipped=clipFinding(after,affected,false)
  const crowded=collectCrowding(after,{selected})
  return [...(crowded?.findings ?? []),...(clipped?[clipped]:[])]
}

// 正式阅读检查比较原字号与调节后的画面。修正预览另行按相同阅读设置对照两个方案。
export function readingTargetFindings(before:Measurement,after:Measurement):Finding[] {
  const crowded=collectCrowding(after,{before,reading:true})
  const clipped=clippedTargets(before,after)
  if (clipped) {
    const original=new Map(boxes(before).map(b=>[b.path,b]))
    for (const place of clipped.locations ?? []) {
      const old=original.get(place.path)
      if (old) place.normalBox=percent(before,old)
    }
  }
  return [...(crowded?.findings ?? []),...(clipped?[clipped]:[])]
}

function collectCrowding(after:Measurement,{before,targetsByGap,traces,reading,selected,buttons}:{
  buttons?:ButtonTargets
  before?:Measurement;targetsByGap?:ReadonlyMap<string,number>;traces?:TargetTrace[];reading?:boolean;selected?:ReadonlySet<string>
}) {
  const original=new Map(before?boxes(before).map(b=>[b.path,b] as const):[])
  const layouts=layoutsOf(after)
  const gaps:GapHints=new Map()
  const risks:Risk[]=[], paths=new Set<string>()
  let count=0,remainingCount=0
  for (const {a,b,gap} of nearbyPairs(boxes(after))) {
    const oldA=original.get(a.path),oldB=original.get(b.path)
    const old=oldA && oldB && clearance(oldA,oldB)
    const remaining=old && gap.margin>=old.margin?old:undefined
    // 普通比较只报新增或加重。主动修正了这一轴时，仍有缺口的方案不能通过试算。
    // 只有本次成对调整的按钮需要消除原有风险。与第三个控件之间新增或加重的风险仍然要拦下。
    const first=buttons?.get(a.path), second=buttons?.get(b.path)
    const adjusted=first && second && [...first].some(([axis,pick])=>second.get(axis)?.index===pick.index)
    if (remaining && !adjusted && !targetsByGap?.size) continue
    const estimate=layouts.size?gapHint(a,b,-gap.margin,layouts):undefined
    if (selected && (!estimate || !selected.has(estimate.key))) continue
    const index=estimate && targetsByGap?.get(estimate.key)
    if (remaining && !adjusted && index===undefined) continue
    if (remaining) remainingCount++
    if (estimate) gaps.set(estimate.key,Math.max(estimate.minimum,gaps.get(estimate.key) ?? 0))
    const hint=estimate && index!==undefined?{index,minimum:estimate.minimum}:undefined
    paths.add(a.path).add(b.path)
    count++
    const gapRisk=estimate && (reading || selected) ?
      {path:estimate.path,axis:estimate.axis,minimum:estimate.minimum,shortfall:-gap.margin}:undefined
    risks.push({a,b,gap,hint,remaining,gapRisk})
    // 密集网格可能产生大量相邻组合。只限制展示与另存，不截断计数和试算依据。
    if (risks.length===displayLimit*2) risks.sort(bySeverity).splice(displayLimit)
  }
  if (!count) return
  const selectors=new Set(after.nodes.flatMap(n=>n.tapBox && paths.has(n.tapBox.path)?[n.selector]:[]))
  const findings:Finding[]=[], pairs:TargetPair[]=[]
  const limit=count>displayLimit?'仅列出最拥挤的 '+displayLimit+' 对。':''
  for (const {a,b,gap,hint,remaining,gapRisk} of risks.sort(bySeverity).slice(0,displayLimit)) {
    const precision=reading?1000:100
    const px=(value:number)=>Math.floor(value*precision)/precision+'px'
    const oldA=original.get(a.path),oldB=original.get(b.path)
    const previous=reading && oldA && oldB ? clearance(oldA,oldB) : remaining
    const comparable=comparableDistance(previous,gap)
    const prior=comparable!==undefined && px(comparable)!==px(gap.distance)?px(comparable)+' → ':''
    const detail=(remaining?'原有风险仍在。':'')+(gap.limit===24?'两个小控件中心相距 ':'小控件中心距相邻控件边缘 ')+
      prior+px(gap.distance)+'，不足 '+gap.limit+'px'
    // 仅关联规范行号和数值，不传控件标识。原图找不齐同一对时，不用新图位置猜测原位置。
    const pair={
      before:before && oldA && oldB ? [percent(before,oldA),percent(before,oldB)] : [],
      after:[percent(after,a),percent(after,b)],detail,...(hint?{gap:hint}:{})
    }
    if (hint && traces) {
      const current=space(after,a,b)
      if (current) traces.push({paths:[a.path,b.path],current})
    }
    pairs.push(pair)
    const prefix=count===1?'':'第 '+pairs.length+' / '+count+' 对 · '
    findings.push({
      rule:'pointer-crowded',level:'warn',
      ...(gapRisk?{gapRisk}:{}),
      ...(reading?{targetSpacing:{distance:gap.distance,limit:gap.limit,previous:comparable}}:{}),
      message:prefix+detail+'，可能误触。请增加控件尺寸或间距。'+(pairs.length===1?limit:''),
      locations:[a,b].map(({path},i)=>({path,box:pair.after[i],...(reading && pair.before[i]?{normalBox:pair.before[i]}:{})}))
    })
  }
  const existing=remainingCount?'其中 '+remainingCount+' 对所选间距仍有原有风险。':''
  const message=count===1?findings[0].message:count+' 对控件可能误触。'+existing+(limit || '请从最拥挤的一对开始核对。')
  return {selectors,findings,pairs,message,gaps}
}

// 保留单个检查结果的入口，返回风险最高的一对。
export function crowdedTargets(before:Measurement,after:Measurement):Finding | undefined {
  return targetCrowding(before,after)?.findings[0]
}
