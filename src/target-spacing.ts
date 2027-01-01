// WCAG 2.5.8 的间距例外。仅比较可见矩形的拥挤变化，不推断等效操作或最终合规性。
import type { Measurement, Node, Rect } from './measure.ts'
import type { Finding } from './check.ts'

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

export function crowdedTargets(before:Measurement, after:Measurement):Finding | undefined {
  const boxes = (m:Measurement) => m.nodes.flatMap(n=>n.tapBox ? [n.tapBox] : [])
  const targets = boxes(after)
  if (!targets.some(small)) return
  const original = new Map(boxes(before).map(b=>[b.path,b]))
  targets.sort((a,b)=>left(a)-left(b))
  let worst: {a:Box;b:Box;gap:ReturnType<typeof clearance>} | undefined
  for (const [i,a] of targets.entries()) {
    const end=right(a)
    for (let j=i+1;j<targets.length && left(targets[j])<end;j++) {
      const b=targets[j]
      if (!small(a) && !small(b)) continue
      const gap=clearance(a,b)
      if (gap.margin >= 0 || (worst && gap.margin>=worst.gap.margin)) continue
      const oldA=original.get(a.path),oldB=original.get(b.path)
      if (oldA && oldB && gap.margin>=clearance(oldA,oldB).margin) continue
      worst={a,b,gap}
    }
  }
  if (!worst) return
  const {a,b,gap}=worst
  const px=Math.floor(gap.distance*100)/100+'px'
  const detail=gap.limit===24 ? '两个小控件中心相距 '+px : '小控件中心距相邻控件边缘 '+px
  return {
    rule:'pointer-crowded',level:'warn',
    message:detail+'，不足 '+gap.limit+'px，可能误触。请增加控件尺寸或间距。',
    locations:[a,b].map(({path,x,y,w,h})=>({path,box:{x:100*x/after.width,y:100*y/after.height,w:100*w/after.width,h:100*h/after.height}}))
  }
}
