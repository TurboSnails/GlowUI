// 对照图只在同一次比较中使用。按两版中相对余量最小的位置取样，所有版本沿用相同取景。
import { PNG } from 'pngjs'
import { issueLocation } from './check.ts'
import { displayScore, inkScore } from './combination-contrast.ts'
import type { Measurement, Node, Rect } from './measure.ts'
import { sha256 } from './store.ts'

type Shot={m:Measurement;png?:Buffer}
type Version=ReturnType<typeof displayScore> & {png:string}
type Place={key:string;identity:string;related:boolean;crop:Rect;box:Rect;versions:Version[];rank:number;limitedAt?:number;lowest?:number[];supplemental?:boolean}
const maxBytes=8*1024*1024

function area(m:Measurement,n:Node) {
  const box=issueLocation(m,n).box
  if (!box) return
  const axis=(from:number,length:number,size:number,min:number,max:number)=>{
    const span=Math.min(size,max,Math.max(min,Math.ceil(length*size/100)+40))
    const start=Math.min(size-span,Math.max(0,Math.floor((from+length/2)*size/100-span/2)))
    return [start,span]
  }
  const [x,w]=axis(box.x,box.w,m.width,240,520)
  const [y,h]=axis(box.y,box.h,m.height,60,144)
  const pixels={x:box.x*m.width/100,y:box.y*m.height/100,w:box.w*m.width/100,h:box.h*m.height/100}
  return {crop:{x,y,w,h},box:pixels,identity:sha256(JSON.stringify([n.kind,n.text,box,m.width,m.height]))}
}

// 相邻标签和正文可在同一张图内看全时，切换核对位置只移动标记。
function align(a:Place,b:Place) {
  const x=Math.min(a.crop.x,b.crop.x),y=Math.min(a.crop.y,b.crop.y)
  const w=Math.max(a.crop.x+a.crop.w,b.crop.x+b.crop.w)-x,h=Math.max(a.crop.y+a.crop.h,b.crop.y+b.crop.h)-y
  if (w<=520 && h<=144 && w<a.crop.w+b.crop.w && h<a.crop.h+b.crop.h) a.crop=b.crop={x,y,w,h}
}

function mark({box,crop}:Place) {
  const x=Math.max(0,box.x-crop.x)
  return {left:100*x/crop.w,width:100*(Math.min(crop.w,box.x+box.w-crop.x)-x)/crop.w,
    top:100*Math.min(crop.h-5,box.y+box.h-crop.y+5)/crop.h}
}

export class InkSamples {
  private frames:Place[][]=[]
  private ranked:Place[]=[]
  private limit:number

  constructor(limit=maxBytes) {this.limit=limit}

  // 目标和关联文字分别选一处，不能拿 A 的标题和 B 的标签直接对照。
  pair(index:number,targets:Set<string>,watched:Set<string>,a:Shot,b:Shot,focus=new Set<string>()) {
    const places:Place[]=[]
    this.frames[index]=places
    if (!a.png || !b.png) return
    const best=new Map<boolean,{node:Node;rank:number;m:Measurement}>()
    for (const {m} of [a,b]) for (const node of m.nodes) {
      if (!watched.has(node.selector)) continue
      const value=inkScore(node)
      if (!value) continue
      const related=!targets.has(node.selector),rank=value.ratio/value.minimum
      if (rank<(best.get(related)?.rank ?? Infinity)) best.set(related,{node,rank,m})
    }
    for (const related of [false,true]) {
      const item=best.get(related)
      if (!item) continue
      const pos=area(item.m,item.node)
      if (pos) places.push({...pos,key:item.node.selector,related,versions:[],rank:item.rank})
    }
    if (places.length===2) align(places[0],places[1])
    // 补图时，候选色余量最低的位置可能与 A、B 两版都不同。只为这些位置增加取景。
    for (const key of focus) {
      const saved=places.find(p=>p.key===key)
      if (saved) {saved.rank=-1;continue}
      const node=a.m.nodes.find(n=>n.selector===key)
      const pos=node && area(a.m,node)
      if (pos) places.push({...pos,key,related:!targets.has(key),versions:[],rank:-1,supplemental:true})
    }
    this.ranked.push(...places)
    this.ranked.sort((x,y)=>x.rank-y.rank)
    this.capture(index,a,0)
    this.capture(index,b,1)
    this.commit(1)
  }

  // 对外仅传对应的规范色序号，不回传元素选择器。
  markLowest(index:number,option:number,key:string) {
    const place=this.frames[index]?.find(p=>p.key===key)
    if (place) (place.lowest??=[]).push(option)
  }

  private capture(index:number,{m,png}:Shot,column:number) {
    if (!png) return
    let image:PNG|undefined
    const cuts=new Map<Rect,string>()
    for (const place of this.frames[index] ?? []) {
      if (place.versions.length!==column) continue
      const node=m.nodes.find(n=>n.selector===place.key)
      if (!node || area(m,node)?.identity!==place.identity) continue
      const value=inkScore(node)
      if (!value) continue
      image??=PNG.sync.read(png)
      if (image.width!==m.width || image.height!==m.height) return
      let bytes=cuts.get(place.crop)
      if (!bytes) {
        const {x,y,w,h}=place.crop
        const cut=new PNG({width:w,height:h})
        PNG.bitblt(image,cut,x,y,w,h,0,0)
        bytes=PNG.sync.write(cut).toString('base64')
        cuts.set(place.crop,bytes)
      }
      place.versions.push({...displayScore(value),png:bytes})
    }
  }

  // 以同一位置的完整对照为单位，按实测比值相对要求的余量依次保留。
  // 试色途中只淘汰本轮新增列，避免失败的候选挤掉已核实的局部图。
  private fit(column:number,trial:boolean) {
    const saved=new Map<string,string>()
    let left=this.limit
    for (const p of this.ranked) {
      if (p.versions.length!==column+1) {
        if (!trial) p.versions.length=0
        continue
      }
      const extra=new Set(p.versions.map(v=>v.png).filter(png=>!saved.has(png)))
      let bytes=0
      for (const png of extra) bytes+=png.length
      if (bytes>left) {
        p.limitedAt=column
        p.versions.length=trial?column:0
        continue
      }
      left-=bytes
      for (const png of extra) saved.set(png,png)
      // 相同截图复用同一个字符串，分数和标记仍与各自的画面绑定。
      for (const v of p.versions) v.png=saved.get(v.png)!
    }
  }

  add(index:number,shot:Shot,column:number) {
    this.capture(index,shot,column)
    this.fit(column,true)
  }

  commit(column:number) {this.fit(column,false)}

  discard(column:number) {
    for (const place of this.ranked) {
      place.versions.splice(column)
      if (place.limitedAt!==undefined && place.limitedAt>=column) delete place.limitedAt
    }
  }

  finish(count:number,columns:number) {
    const images=new Map<string,number>()
    const encode=({png,...score}:Version)=>{
      if (!images.has(png)) images.set(png,images.size)
      return {...score,image:images.get(png)!}
    }
    const rows=Array.from({length:count},(_,i)=>this.frames[i] ?? [])
    const samples=rows.map(places=>places.filter(p=>p.versions.length===columns)
      .map(p=>({related:p.related,versions:p.versions.map(encode),width:p.crop.w,mark:mark(p),lowest:p.lowest,supplemental:p.supplemental})))
    const sampleGaps=rows.map(places=>places.filter(p=>p.versions.length!==columns)
      .map(p=>({related:p.related,lowest:p.lowest,reason:p.limitedAt===undefined?'alignment':'budget'})))
    return {samples,sampleImages:[...images.keys()],sampleGaps}
  }
}
