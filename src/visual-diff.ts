// 文件对照仅在明确需要截图时生成。像素区域解释“哪里变了”，不改变内容和无障碍检查结论。
import pixelmatch from 'pixelmatch'
import { PNG } from 'pngjs'
import type { Rect } from './measure.ts'

type Region = Rect & { pixels:number }
type Shot = { width:number; height:number; data:string }
export type VisualDiff = {
  covered?: {before:number;after:number}
  showFields?:boolean
  before: Shot; after: Shot; mask?:string; pixels?:number
  regions:Region[]; total:number; kind:'html' | 'png' | 'uitree'
}

const TILE = 8, LIMIT = 12
// 用小网格归组，按实际变化的像素边界裁框。遍历只保留最大的几组，避免噪点图产生大量 JS 对象。
export function diffRegions(mask:PNG) {
  const {width,height,data} = mask
  const cols = Math.ceil(width/TILE), rows = Math.ceil(height/TILE)
  const length = cols*rows
  const counts = new Uint8Array(length), bounds = new Uint8Array(length*4)
  for (let y=0, offset=3; y<height; y++) {
    const start = Math.floor(y/TILE)*cols
    for (let x=0; x<width; x++, offset+=4) {
      if (!data[offset]) continue
      const k = start+Math.floor(x/TILE), p = k*4, dx=x%TILE, dy=y%TILE
      if (!counts[k]++) {
        bounds[p] = bounds[p+2] = dx
        bounds[p+1] = dy
      } else {
        bounds[p] = Math.min(bounds[p]!,dx)
        bounds[p+2] = Math.max(bounds[p+2]!,dx)
      }
      bounds[p+3] = dy
    }
  }
  const regions:Region[] = []
  let total = 0
  const queue = new Uint32Array(length)
  for (let first=0; first<length; first++) {
    if (!counts[first]) continue
    let pixels = 0, x=width, y=height, right=0, bottom=0, tail=0
    const visit = (k:number) => {
      if (!counts[k]) return
      pixels += counts[k]!
      counts[k] = 0
      queue[tail++] = k
    }
    visit(first)
    for (let head=0; head<tail; head++) {
      const k = queue[head]!, col = k%cols, row = Math.floor(k/cols)
      x = Math.min(x,col*TILE+bounds[k*4]!)
      y = Math.min(y,row*TILE+bounds[k*4+1]!)
      right = Math.max(right,col*TILE+bounds[k*4+2]!)
      bottom = Math.max(bottom,row*TILE+bounds[k*4+3]!)
      for (let j=Math.max(0,row-1); j<=Math.min(rows-1,row+1); j++)
        for (let i=Math.max(0,col-1); i<=Math.min(cols-1,col+1); i++) visit(j*cols+i)
    }
    total++
    if (regions.length===LIMIT && pixels<regions[LIMIT-1]!.pixels) continue
    regions.push({x,y,w:right-x+1,h:bottom-y+1,pixels})
    regions.sort((a,b)=>b.pixels-a.pixels || a.y-b.y || a.x-b.x)
    if (regions.length>LIMIT) regions.pop()
  }
  return {regions,total}
}

function changeMask(a:PNG,b:PNG,exact:boolean) {
  const mask = new PNG({width:a.width,height:a.height})
  // diffMask 只写变化点，其余像素必须初始化为透明。
  mask.data.fill(0)
  const pixels = pixelmatch(a.data,b.data,mask.data,a.width,a.height,{
    threshold:exact?0:0.02, includeAA:exact, diffMask:true, diffColor:[216,47,8]
  })
  return {mask,pixels}
}

// 只在用户点开建议时解码浏览器截图。超大图保留整屏对照，不另存遮罩或重编码原图。
export function previewRegions(before:Buffer,after:Buffer) {
  if (before.length<24 || after.length<24) return
  const width=before.readUInt32BE(16),height=before.readUInt32BE(20)
  if (!width || !height || width*height>8_000_000 || width!==after.readUInt32BE(16) || height!==after.readUInt32BE(20)) return
  const {mask,pixels}=changeMask(PNG.sync.read(before),PNG.sync.read(after),true)
  if (!pixels) return
  const {regions,total}=diffRegions(mask)
  return {total,boxes:regions.map(({x,y,w,h})=>({x:100*x/width,y:100*y/height,w:100*w/width,h:100*h/height}))}
}

export function visualDiff(a:PNG,b:PNG,kind:VisualDiff['kind']):VisualDiff {
  let remaining = 24*1024*1024
  const encode = (image:PNG) => {
    // 重新编码，避免复制上传图片附带的文本和其他元数据。
    const bytes = PNG.sync.write(image)
    remaining -= bytes.length
    if (remaining<0) throw new Error('对照图合计超过 24 MB，请缩小图片或关闭带图对照')
    return bytes.toString('base64')
  }
  const shot = (image:PNG) => ({width:image.width,height:image.height,data:encode(image)})
  const result:VisualDiff = {kind,before:shot(a),after:shot(b),regions:[],total:0}
  if (a.width!==b.width || a.height!==b.height) return result
  const {mask,pixels}=changeMask(a,b,kind!=='html')
  result.pixels=pixels
  if (result.pixels) {
    result.mask = encode(mask)
    Object.assign(result,diffRegions(mask))
  }
  return result
}
