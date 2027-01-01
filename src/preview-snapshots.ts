// 每个工具实例只保留最近一次预览或批量检查的截图，不保留页面、DOM 或测量节点。
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { previewFeedback } from './design-repair.ts'
import type { Rect } from './measure.ts'
import type { ReadingMode } from './reading.ts'
import type { TargetPair } from './target-spacing.ts'
import { sha256, storedPath } from './store.ts'

type Mode = 'normal' | ReadingMode
type Frame = { png:Buffer; before:Buffer; width:number; height:number; boxes:Rect[]; targetPairs?:TargetPair[] }
type Details = Omit<ReturnType<typeof previewFeedback>,'targetPairs'> & {
  canTry:boolean; pageDark?:boolean; review:number; previous:number
}
type Frames = {normal:Frame} & Partial<Record<ReadingMode,Frame>>
type Entry = { frames:Frames; details:Details; bytes:number }
const limit=16*1024*1024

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
    let used=0
    return {
      capture:(size:string,frames:Frames,details:Details)=>{
        if (entries!==this.entries || this.current || entries.has(size)) return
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
      finish:(key:string,evidence:ReadonlyMap<string,string>)=>{
        if (entries!==this.entries || this.current) return
        const token=this.publish(key,evidence)
        return token?{token,sizes:[...entries.keys()]}:undefined
      },
      discard:()=>{
        if (entries===this.entries && !this.current) this.clear()
      }
    }
  }

  read(token:string,key:string,mode:Mode,size='') {
    const current=this.current
    if (!current || current.token!==token) {
      if (token.startsWith('batch/')) throw new Error('本次检查的截图已过期，请重新测量。')
      return
    }
    if (key!==current.key) throw new Error('检查记录或修正内容已变化，请重新测量。')
    const entry=this.entries.get(size),frame=entry?.frames[mode]
    if (!entry || !frame) throw new Error('请选择本次检查的画面和阅读模式。')
    if (current.evidence) verifyScreens(current.evidence)
    return {...entry.details,...encodeFrame(frame),snapshot:token,reused:true,fromBatch:!!current.evidence}
  }
}

function frameBytes(frames:Frames) {
  return Object.values(frames).reduce((n,f)=>n+f.png.length+f.before.length,0)
}
