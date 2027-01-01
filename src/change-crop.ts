import type { Rect } from './measure.ts'

// 两张截图使用相同的取景范围，改动造成的位置变化也能看出来。
export function changeCrop(boxes: Rect[], ratio: number, aspect = 1.8, sidePadding = 5, verticalPadding = 5): Rect {
  const x = Math.min(...boxes.map(b=>b.x)), y = Math.min(...boxes.map(b=>b.y))
  const right = Math.max(...boxes.map(b=>b.x+b.w)), bottom = Math.max(...boxes.map(b=>b.y+b.h))
  const height = bottom-y+2*verticalPadding
  const width = Math.max(right-x+2*sidePadding, 30, height*1.6/ratio)
  const w = Math.min(100,width), h = Math.min(100,Math.max(height,w*ratio/aspect,18))
  const start = (a:number,b:number,l:number) => Math.max(0,Math.min(100-l,(a+b-l)/2))
  return {x:start(x,right,w),y:start(y,bottom,h),w,h}
}
