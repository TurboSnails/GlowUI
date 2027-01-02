// 一条样式可以命中多个元素。按路径配对，不能按屏内位置或 e 编号猜测。
import { closeSync, existsSync, openSync, readFileSync, readSync } from 'node:fs'
import { join } from 'node:path'
import { issueLocation, shiftRect, type Finding } from './check.ts'
import { currentValue } from './patch.ts'
import type { ButtonTargets } from './target-spacing.ts'
import type { Measurement, Node, Rect } from './measure.ts'
import { runDir, storedPath, type FitRecord, type Run } from './store.ts'

export type ChangePosition = { before?: Rect; after?: Rect; from?: string; value?: string; order: number }

type ShiftPoint={box:Rect;dx:number;dy:number}
export type ShiftProof=({limit:number}|{neighbor:true;preserved?:true}) & {points:[ShiftPoint,ShiftPoint]}

export type NeighborReading={full:number;partial:number;proof:ShiftProof}

// 字号对照要同时看到已选文字与试算文字。每张图独立取可见文字外框，不把路径或文案交给截图缓存。
export function fontBounds(m:Measurement,selectors:ReadonlySet<string>):Rect|undefined {
  if (selectors.size<2) return
  const found=new Set<string>()
  let left=100,top=100,right=0,bottom=0
  for (const n of m.nodes) {
    if (!selectors.has(n.selector)) continue
    if (found.has(n.selector) || !n.shownText) return
    const box=issueLocation(m,n,n.shownText).box
    if (!box) return
    found.add(n.selector)
    left=Math.min(left,box.x)
    top=Math.min(top,box.y)
    right=Math.max(right,box.x+box.w)
    bottom=Math.max(bottom,box.y+box.h)
  }
  if (found.size===selectors.size) return {x:left,y:top,w:right-left,h:bottom-top}
}

function visiblePosition(m:Measurement,n:Node) {
  if (!n.seen || n.shownRect) return
  const {x,y,w,h}=shiftRect(m,n)
  if (![x,y,w,h].every(Number.isFinite) || x<0 || y<0 || w<=0 || h<=0 || x+w>m.width || y+h>m.height) return
  return {key:JSON.stringify([n.selector,n.tag,n.kind,n.text,n.image]),x,y,w,h}
}

function shiftPoint(width:number,height:number,original:Rect,r:Rect):ShiftPoint {
  return {box:{x:100*r.x/width,y:100*r.y/height,w:100*r.w/width,h:100*r.h/height},
    dx:r.x-original.x,dy:r.y-original.y}
}

const displacement=({dx,dy}:ShiftPoint)=>Math.max(Math.abs(dx),Math.abs(dy))

// 局部和整组都通过时，找出相对原稿位移增加最多的组外元素。
// 匹配信息仅用于本轮重放，截图缓存只接收两个数值框和位移。
export function trackNeighbors(base:Measurement,full:Measurement,buttons:ButtonTargets) {
  const {width,height}=base
  if (!buttons.size || ![width,height].every(n=>Number.isFinite(n) && n>0) ||
      full.width!==width || full.height!==height) return
  function collect(m:Measurement) {
    const found=new Map<string,ReturnType<typeof visiblePosition>>()
    for (const n of m.nodes) {
      const path=n.tapBox?.path ?? n.structure ?? n.selector
      if (!path || !(n.text || n.image || n.tapBox)) continue
      let owner=path
      while (!buttons.has(owner) && owner.includes(' > ')) owner=owner.slice(0,owner.lastIndexOf(' > '))
      if (buttons.has(owner)) continue
      found.set(path,found.has(path)?undefined:visiblePosition(m,n))
    }
    return found
  }
  const originals=collect(base),starts=collect(full)
  const pairs=[...originals].flatMap(([path,origin])=>{
    const first=starts.get(path)
    return origin && first && origin.key===first.key?[{path,origin,a:shiftPoint(width,height,origin,first)}]:[]
  })
  if (!pairs.length) return
  // 编号只对应本次重放的同一张画面。重新检查时要能找到所有曾被推远的元素。
  function* moves(m:Measurement) {
    if (m.width!==width || m.height!==height) return
    const ends=collect(m)
    for (const [index,{path,origin,a}] of pairs.entries()) {
      const last=ends.get(path)
      if (last?.key!==origin.key) continue
      const b=shiftPoint(width,height,origin,last)
      yield {index,a,b,from:displacement(a),to:displacement(b)}
    }
  }
  return (partial:Measurement)=>{
    const affected=new Set<number>()
    let largest=0,target=-1,best:NeighborReading|undefined
    for (const {index,a,b,from,to} of moves(partial)) {
      if (to<=from) continue
      affected.add(index)
      if (to-from>largest) {
        target=index
        largest=to-from
        best={full:from,partial:to,proof:{neighbor:true,points:[a,b]}}
      }
    }
    if (!best) return
    const recheck=(next:Measurement)=>{
      let found=0,result:NeighborReading|undefined
      for (const {index,a,b,from,to} of moves(next)) {
        if (to>from) return
        if (affected.has(index)) found++
        if (index===target) result={full:from,partial:to,proof:{neighbor:true,preserved:true,points:[a,b]}}
      }
      if (found===affected.size) return result
    }
    return {...best,recheck}
  }
}

// 两边都量相对原稿的位移。只追踪起点告警里的同一个元素，建议方案的最大位移可能来自别处。
export function trackShift(base:Measurement,start:Measurement,finding:Finding) {
  const path=finding.locations?.[0]?.path,shift=finding.shift
  if (!path || !shift || finding.rule!=='layout-shift') return
  const {width,height}=base
  if (![width,height,shift.limit,shift.maximum].every(Number.isFinite) || width<=0 || height<=0 ||
      shift.limit<0 || shift.maximum<=shift.limit) return
  const locate=(m:Measurement)=>{
    if (m.width!==width || m.height!==height) return
    const hits=m.nodes.filter(n=>(n.structure ?? n.selector)===path)
    if (hits.length!==1) return
    return visiblePosition(m,hits[0])
  }
  const original=locate(base),current=locate(start)
  if (!original || !current || original.key!==current.key ||
      Math.abs(Math.max(Math.abs(current.x-original.x),Math.abs(current.y-original.y))-shift.maximum)>1e-6) return
  const {limit}=shift
  return (next:Measurement):ShiftProof|undefined=>{
    const last=locate(next)
    if (!last || last.key!==original.key) return
    const a=shiftPoint(width,height,original,current),b=shiftPoint(width,height,original,last)
    if (displacement(a)>limit && displacement(b)<=limit)
      return {limit,points:[a,b]}
  }
}

export function changeBoxes(run: Run, before: Measurement, after: Measurement): ChangePosition[][] {
  const map = (m: Measurement) => new Map(m.nodes.map(n => [n.selector,n]))
  const a = map(before), b = map(after)
  return run.changes.map(c => c.selectors.flatMap((key,order) => {
    const prev = a.get(key), next = b.get(key)
    const left = prev && issueLocation(before,prev,prev.shownRect ?? prev.rect).box
    const right = next && issueLocation(after,next,next.shownRect ?? next.rect).box
    if (!left && !right) return []
    return [{ order, before:left, after:right,
      from: prev?.style && left ? currentValue(prev.style,c.property) : undefined,
      value: next?.style && right ? currentValue(next.style,c.property) : undefined }]
  }))
}

// 早期记录只有改后的标注文件，坐标单位是截图像素，包括高倍图和长图。
function legacy(dir: string, run: Run): ChangePosition[][] {
  const file = storedPath(join(dir,'elements.json')), png = storedPath(join(dir,'after.png'))
  if (!existsSync(file) || !existsSync(png)) return []
  const header = Buffer.alloc(24), fd = openSync(png,'r')
  try {
    if (readSync(fd, header, 0, header.length, 0) !== header.length || header.toString('hex',0,8) !== '89504e470d0a1a0a') return []
  } finally { closeSync(fd) }
  const width = header.readUInt32BE(16), height = header.readUInt32BE(20)
  if (!width || !height) return []
  const elements: (Rect & {selector:string})[] = JSON.parse(readFileSync(file,'utf8'))
  const by = new Map(elements.map(e => [e.selector,e]))
  return run.changes.map(c => c.selectors.flatMap((selector,order) => {
    const box = by.get(selector)
    if (!box) return []
    const {x,y,w,h} = box
    return [{order,after:{x:100*x/width,y:100*y/height,w:100*w/width,h:100*h/height}}]
  }))
}

// 盲评接口也共用这个出口。仅返回所选行的几何信息和对应属性值，不转发标注原文和选择器。
function visible(box?: Rect): Rect | undefined {
  if (!box || ![box.x,box.y,box.w,box.h].every(Number.isFinite)) return
  const x = Math.max(0,box.x), y = Math.max(0,box.y)
  const w = Math.min(100,box.x + box.w) - x, h = Math.min(100,box.y + box.h) - y
  if (w>0 && h>0) return {x,y,w,h}
}

export function mainPositions(run: Run, includeLegacy: boolean) {
  const dir = runDir(run.case,run.id), file = storedPath(join(dir,'positions.json'))
  if (existsSync(file)) return { old:false, rows:JSON.parse(readFileSync(file,'utf8')) as ChangePosition[][] }
  // 纯文字报告不打开旧稿的 PNG，也不读带页面原文的标注。
  return {old:true, rows:includeLegacy ? legacy(dir,run) : undefined}
}

export function checkedPositions(run: Run, index: number, saved?: ChangePosition[]) {
  const change = run.changes[index]
  if (!change || !Array.isArray(saved)) return []
  const pairs: ChangePosition[] = []
  const seen = new Set<number>()
  for (const item of saved) {
    if (!Number.isInteger(item?.order) || !change.selectors[item.order] || seen.has(item.order)) continue
    const before = visible(item.before), after = visible(item.after)
    const from = before && typeof item.from === 'string' ? item.from : undefined
    const value = after && typeof item.value === 'string' ? item.value : undefined
    if (before || after) {
      seen.add(item.order)
      pairs.push({order:item.order,before,after,from,value})
    }
  }
  return pairs
}

export function positions(run: Run, index: string | null, size: string | null = null) {
  const change = index && /^(0|[1-9]\d*)$/.test(index) && run.changes[Number(index)]
  if (!change || run.status === 'failed') throw new Error('找不到这条改动，请重新选择')
  const dir = runDir(run.case,run.id)
  let rows: ChangePosition[][] | undefined, old = true
  if (size !== null) {
    if (!/^\d+x\d+(-dark)?$/.test(size)) throw new Error('找不到这个尺寸')
    const file = storedPath(join(dir,'fit',size,'result.json'))
    if (existsSync(file)) {
      const result: FitRecord = JSON.parse(readFileSync(file,'utf8'))
      if (result.shot) rows = result.positions
    }
    old = !rows
  } else {
    const main = mainPositions(run,true)
    rows = main.rows
    old = main.old
  }
  return {old,total:change.selectors.length,pairs:checkedPositions(run,Number(index),rows?.[Number(index)])}
}
