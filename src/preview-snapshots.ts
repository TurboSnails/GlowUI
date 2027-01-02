// 每个工具实例只保留最近一次预览或批量检查的截图，不保留页面、DOM 或测量节点。
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { previewFeedback } from './design-repair.ts'
import type { Rect } from './measure.ts'
import type { ShiftProof } from './positions.ts'
import type { ReadingMode } from './reading.ts'
import type { ButtonBox, MeasuredSpace, TargetPair } from './target-spacing.ts'
import { previewRegions } from './visual-diff.ts'
import { sha256, storedPath } from './store.ts'

type Mode = 'normal' | ReadingMode
type GapLocation = {index:number;size:string;mode:Mode;pair:number}
type Frame = { png:Buffer; before:Buffer; width:number; height:number; boxes:Rect[]; targetPairs?:TargetPair[]; buttonBox?:ButtonBox }
type Details = Omit<ReturnType<typeof previewFeedback>,'targetPairs'|'firstWarningBoxes'> & {
  canTry:boolean; pageDark?:boolean; review:number; previous:number
}
type Frames = {normal:Frame} & Partial<Record<ReadingMode,Frame>>
type Option = 'padding'|'deferred'|'buttons'|'font'
type Comparison = {size:string;mode:Mode;trial:number;kind:Option|'both';hasShift?:true}
type ButtonMarks={boxes:Rect[];axis?:'x'|'y';positions?:number[];total:number}
type OptionShot={png:Buffer;spaces:MeasuredSpace[];boxes:Rect[];marks?:ButtonMarks[];shift?:ShiftProof}
type Spacing={axis:'x'|'y';px:number[];boxes:Rect[];centers?:number[]}
type Trial = {spacings?:Spacing[];mode:Mode;png:Buffer;boxes:Rect[];before?:Buffer;kind?:Comparison['kind'];marks?:ButtonMarks[];shift?:ShiftProof}
type Entry = { frames:Frames; details:Details; bytes:number; trials?:Map<number,Trial> }
const limit=16*1024*1024

// 一处问题至多涉及两个矩形。仅复制截图内的百分比坐标，不保留节点、路径或文字。
function visibleBoxes(boxes:Rect[]) {
  return boxes.slice(0,2).flatMap(({x,y,w,h})=>{
    if (![x,y,w,h].every(Number.isFinite)) return []
    const left=Math.max(x,0),top=Math.max(y,0)
    const width=Math.min(100-left,w+Math.min(0,x)),height=Math.min(100-top,h+Math.min(0,y))
    return width>0 && height>0?[{x:left,y:top,w:width,h:height}]:[]
  })
}

// 只标注两份选择中有差别的修正项。两侧必须完整，不能因丢失一个框而误报“保留原值”。
function buttonMarks(first:ButtonBox,last:ButtonBox,indices:number[],original=false) {
  if (!first.targets?.length || first.targets.length!==last.targets?.length || first.targets.length>64) return
  const marks:ButtonMarks[]=[]
  for (const {axis,targets} of [first,last]) {
    const boxes:Rect[]=[],positions:number[]=[]
    let total=0
    for (const [i,{box:{x,y,w,h},picks}] of targets!.entries()) {
      if (![x,y,w,h].every(Number.isFinite) || x<0 || y<0 || w<=0 || h<=0 || x+w>100.000001 || y+h>100.000001) return
      const changed=picks.filter(p=>indices.includes(p.index))
      if (!changed.length) continue
      total++
      if (changed.every(p=>p.unchanged)) continue
      boxes.push({x,y,w,h})
      positions.push(i+1)
    }
    if (!boxes.length && !(original && !marks.length && total===targets!.length)) return
    marks.push({boxes,total,...(axis && total===targets!.length?{axis,positions}:{})})
  }
  if (marks[0].total===marks[1].total) return marks
}

export function verifyScreens(evidence:ReadonlyMap<string,string>) {
  for (const [file,hash] of evidence) {
    try {
      if (sha256(readFileSync(storedPath(file)))===hash) continue
    } catch { /* 已删除或已不可读的截图同样不能作为推荐依据。 */ }
    throw new Error('检查期间截图已变化，请刷新页面后重新检查。')
  }
}

export function encodeFrame({png,before,width,height,boxes,targetPairs}:Frame,includeBefore=true) {
  return {png:png.toString('base64'),width,height,boxes,targetPairs,...(includeBefore?{before:before.toString('base64')}:{})}
}

export class PreviewSnapshots {
  private entries=new Map<string,Entry>()
  private current?:{token:string;key:string;evidence?:ReadonlyMap<string,string>}
  private expiry?:NodeJS.Timeout

  clear() {
    clearTimeout(this.expiry)
    this.entries.clear()
    this.entries=new Map()
    this.current=undefined
  }

  private publish(key:string,evidence?:ReadonlyMap<string,string>) {
    if (!this.entries.size) return
    const token=(evidence?'batch/':'')+randomUUID()
    this.current={token,key,evidence}
    this.expiry=setTimeout(()=>this.clear(),90_000).unref()
    return token
  }

  save(key:string,frames:Record<Mode,Frame>,details:Details) {
    this.clear()
    const bytes=frameBytes(frames)
    if (bytes>limit) return
    this.entries.set('',{frames,details,bytes})
    return this.publish(key)
  }

  // 流式检查未完成时不发凭据。另一轮开始后，迟到的旧结果不能覆盖新截图。
  beginBatch() {
    this.clear()
    const entries=this.entries
    let used=0,nextTrial=0,generation=0,buttonBytes=0
    const verified=new Map<Option,Map<Entry,Map<Mode,OptionShot>>>()
    return {
      capture:(size:string,frames:Frames,details:Details)=>{
        if (entries!==this.entries || this.current || entries.has(size) || nextTrial || generation) return
        const bytes=frameBytes(frames)
        if (bytes>limit) return
        if (used+bytes>limit && details.warnings.length) {
          let available=limit-used
          const evict:string[]=[]
          for (const [id,item] of entries) {
            if (item.details.warnings.length) continue
            evict.push(id)
            available+=item.bytes
            if (available>=bytes) break
          }
          if (available<bytes) return
          for (const id of evict) entries.delete(id)
          used=limit-available
        }
        if (used+bytes>limit) return
        entries.set(size,{frames,details,bytes})
        used+=bytes
      },
      // 所选画面全部收齐后才试算。只存未通过档的结果图，左图复用同条件的当前选择。
      captureTrial:(size:string,mode:Mode,png:Buffer,boxes:Rect[]=[])=>{
        const entry=entries.get(size)
        // 某一画面未通过，作废此前暂存的同一候选。已提交的其他建议仍可查看。
        generation++
        if (entries!==this.entries || this.current || !entry?.frames[mode] || used+png.length>limit || entry.frames[mode].png.equals(png)) return
        const trial=++nextTrial
        entry.trials ??= new Map()
        entry.trials.set(trial,{mode,png,boxes:visibleBoxes(boxes)})
        used+=png.length
        return trial
      },
      // 每个候选独立暂存，整轮复查通过才占用剩余预算。后续试算不接收迟到的旧画面。
      beginOption:(kind:Option,indices:number[]=[],replaceButtons=false)=>{
        const id=++generation,shots=new Map<Entry,Map<Mode,OptionShot>>()
        const replace=kind==='buttons' && replaceButtons
        const active=()=>generation===id && entries===this.entries && !this.current && (replace || !verified.has(kind))
        let bytes=0
        return {
          capture:(size:string,mode:Mode,png:Buffer,spaces:MeasuredSpace[]=[],buttonBox?:ButtonBox,shift?:ShiftProof,fontBoxes?:[Rect,Rect])=>{
            const entry=entries.get(size),frame=entry?.frames[mode]
            if (!active() || !entry || !frame || shots.get(entry)?.has(mode)) return
            // 两种建议都可能与某个尺寸的当前选择完全相同。
            const match=[frame.png,frame.before,verified.get('padding')?.get(entry)?.get(mode)?.png].find(p=>p?.equals(png))
            if (!match) {
              if (used+bytes+png.length>limit) return
              bytes+=png.length
            }
            if (!shots.has(entry)) shots.set(entry,new Map())
            const original=kind==='padding' && indices.length>0
            const boxes=kind==='font' && fontBoxes?visibleBoxes(fontBoxes):
              (kind==='buttons' || original) && frame.buttonBox && buttonBox?visibleBoxes([frame.buttonBox,buttonBox]):[]
            const marks=kind!=='font' && boxes.length===2?buttonMarks(frame.buttonBox!,buttonBox!,indices,original):undefined
            shots.get(entry)!.set(mode,{png:match ?? png,spaces,boxes:boxes.length===2?boxes:[],marks,shift})
          },
          commit:()=>{
            if (!active()) return
            // 复核时两套图共用原预算。通过后整套替换，不能让缺图的模式沿用旧标记。
            if (kind==='buttons') {
              used-=buttonBytes
              buttonBytes=bytes
            }
            used+=bytes
            verified.set(kind,shots)
            generation++
          }
        }
      },
      finish:(key:string,evidence:ReadonlyMap<string,string>,minimums?:ReadonlyMap<number,number>)=>{
        if (entries!==this.entries || this.current) return
        const token=this.publish(key,evidence)
        if (!token) return
        // 按已保留的画面和最终排序定位。最大值对应的截图或控件对若被截去，不能用较小值顶替。
        const locations=new Map<number,GapLocation>()
        if (minimums?.size) for (const [size,{frames}] of entries) {
          for (const mode of ['normal','large','spacing'] as const) {
            frames[mode]?.targetPairs?.forEach(({gap},pair)=>{
              if (gap && !locations.has(gap.index) && gap.minimum===minimums.get(gap.index))
                locations.set(gap.index,{index:gap.index,size,mode,pair})
            })
          }
        }
        const options:Comparison[]=[]
        const padding=verified.get('padding'),deferred=verified.get('deferred'),buttons=verified.get('buttons'),font=verified.get('font')
        const kind=padding && deferred?'both':padding?'padding':deferred?'deferred':font?'font':'buttons'
        if (verified.size) for (const [size,entry] of entries) {
          for (const mode of ['normal','large','spacing'] as const) {
            const left=kind==='both'?deferred!.get(entry)?.get(mode):undefined
            const before=kind==='both'?left?.png:entry.frames[mode]?.png
            const right=(padding ?? deferred ?? font ?? buttons)?.get(entry)?.get(mode)
            if (!before || !right || before.equals(right.png)) continue
            // 两个方案可能各自丢失不同的控件。只能匹配同一画面原来同一对的两次测量。
            const spacings=right.spaces.flatMap(({pair,current,actual})=>{
              const a=left?left.spaces.find(m=>m.pair===pair)?.actual:current
              if (!a || a.axis!==actual.axis) return []
              // 按钮加宽时，外框间距缩小和中心距增加可能同时发生。两侧都按中心距判断时才可比。
              const centers=a.centerDistance!==undefined && actual.centerDistance!==undefined ?
                [a.centerDistance,actual.centerDistance]:undefined
              if (a.px===actual.px && (!centers || centers[0]===centers[1])) return []
              return [{axis:a.axis,px:[a.px,actual.px],boxes:[...a.boxes,...actual.boxes],...(centers?{centers}:{})}]
            })
            const trial=++nextTrial
            entry.trials ??=new Map()
            // 两个建议互比时，左图已不是触发告警的试算起点。
            const shift=left?undefined:right.shift
            entry.trials.set(trial,{mode,before,png:right.png,kind,boxes:right.boxes,spacings,marks:right.marks,shift})
            options.push({size,mode,kind,trial,...(shift?{hasShift:true as const}:{})})
          }
        }
        return {token,sizes:[...entries.keys()],...(locations.size?{gapLocations:[...locations.values()]}:{}),
          ...(options.length?{options}:{})}
      },
      discard:()=>{
        if (entries===this.entries && !this.current) this.clear()
      }
    }
  }

  read(token:string,key:string,mode:Mode,size='',trial?:number) {
    const current=this.current
    if (!current || current.token!==token) {
      if (token.startsWith('batch/')) throw new Error('本次检查的截图已过期，请重新测量。')
      return
    }
    if (key!==current.key) throw new Error('检查记录或修正内容已变化，请重新测量。')
    const entry=this.entries.get(size),frame=entry?.frames[mode]
    if (!entry || !frame) throw new Error('请选择本次检查的画面和阅读模式。')
    if (current.evidence) verifyScreens(current.evidence)
    if (trial!==undefined) {
      const shot=entry.trials?.get(trial)
      if (!shot || shot.mode!==mode) throw new Error('请选择本次检查中对应的试算画面。')
      const before=shot.before ?? frame.png
      return {...encodeFrame({...frame,before,png:shot.png,boxes:shot.boxes,targetPairs:undefined}),
        trial,kind:shot.kind,spacings:shot.spacings,marks:shot.marks,shift:shot.shift,
        differences:shot.kind?previewRegions(before,shot.png):undefined,snapshot:token,reused:true,fromBatch:true}
    }
    return {...entry.details,...encodeFrame(frame),snapshot:token,reused:true,fromBatch:!!current.evidence}
  }
}

function frameBytes(frames:Frames) {
  return Object.values(frames).reduce((n,f)=>n+f.png.length+f.before.length,0)
}
