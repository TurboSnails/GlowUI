// 一条样式可以命中多个元素。按路径配对，不能按屏内位置或 e 编号猜测。
import { closeSync, existsSync, openSync, readFileSync, readSync } from 'node:fs'
import { join } from 'node:path'
import { issueLocation } from './check.ts'
import { currentValue } from './patch.ts'
import type { Measurement, Rect } from './measure.ts'
import { runDir, storedPath, type FitRecord, type Run } from './store.ts'

export type ChangePosition = { before?: Rect; after?: Rect; from?: string; value?: string; order: number }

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
