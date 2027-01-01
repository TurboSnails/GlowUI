import {readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {PNG} from 'pngjs'
import {issueLocation, matchesTheme, onScreen,type Finding} from './check.ts'
import type {Measurement,Node} from './measure.ts'
import {displayChange,type ResolvedChange} from './patch.ts'
import {changeBoxes,checkedPositions,type ChangePosition} from './positions.ts'
import {runDir,sha256,storedPath,type Run,type ThemeRecord} from './store.ts'

type Frame={m:Measurement;png:Buffer}
export type ThemeProof=Pick<ThemeRecord,'mode'|'dark'> & {
  capture:NonNullable<ThemeRecord['capture']>
  before:Frame;after:Frame;selectors:Set<string>;findings:Finding[]
}

// 整张截图可能因为同选的字号而变化。只比较撤下待证实的颜色前后，同一文字框内的像素。
function changedText(m:Measurement,node:Node,a:PNG,b:PNG) {
  const box=issueLocation(m,node,node.shownText ?? node.textRect ?? node.rect).box
  if (!box || a.width!==b.width || a.height!==b.height) return false
  const x=Math.max(0,Math.floor(box.x*a.width/100)),y=Math.max(0,Math.floor(box.y*a.height/100))
  const end=Math.min(a.width,Math.ceil((box.x+box.w)*a.width/100))
  for (let row=y;row<Math.min(a.height,Math.ceil((box.y+box.h)*a.height/100));row++) {
    const left=(row*a.width+x)*4,right=(row*a.width+end)*4
    if (!a.data.subarray(left,right).equals(b.data.subarray(left,right))) return true
  }
  return false
}

export function provenSelectors(main:Measurement,base:Frame,without:Frame,after:Frame,items:ResolvedChange[],dark:boolean) {
  const by=(m:Measurement)=>new Map(m.nodes.map(n=>[n.selector,n]))
  const initial=by(main),before=by(base.m),control=by(without.m),actual=by(after.m)
  const a=PNG.sync.read(without.png),b=PNG.sync.read(after.png)
  const selectors=new Set<string>()
  for (const c of items) for (const key of c.selectors) {
    const n=actual.get(key),old=before.get(key),other=control.get(key),ref=initial.get(key)
    if (!n?.text || !old || !ref || !other || !onScreen(after.m,n) || !onScreen(base.m,old)) continue
    if ([old,other,ref].some(x=>x.kind!==n.kind || x.text!==n.text)) continue
    if (!matchesTheme(after.m,n,c,dark) || n.style.color===old.style.color || n.style.color===other.style.color) continue
    if (changedText(after.m,n,a,b)) selectors.add(key)
  }
  return selectors
}

export function saveThemeProof(run:Run,proof:ThemeProof) {
  const {mode,dark,before,after,selectors}=proof
  const indexes=run.changes.flatMap((c,i)=>c.themes && c.selectors.some(s=>selectors.has(s))?[i]:[])
  if (!indexes.length) return
  const save=(file:string,bytes:Buffer)=>{
    writeFileSync(storedPath(join(runDir(run.case,run.id),'theme-'+mode+'-'+file)),bytes,{mode:0o600})
    return sha256(bytes)
  }
  const positions=Buffer.from(JSON.stringify(changeBoxes(run,before.m,after.m)))
  const item={mode,dark,indexes,capture:proof.capture,before:save('before.png',before.png),after:save('after.png',after.png),positions:save('positions.json',positions)}
  run.themeProof??=[]
  run.themeProof.push(item)
  return item
}

function verified(path:string,hash:string) {
  try {
    const bytes=readFileSync(storedPath(path))
    if (sha256(bytes)===hash) return bytes
  } catch { /* 盲评不暴露实际文件路径和方案编号。 */ }
  throw new Error('主题截图或位置已变化，请重新检查')
}

// 纯文字报告只读取实测值。带图报告通过统一的图片读取器核对摘要并计入总量限制。
export function themeFiles(run:Run,item:ThemeRecord) {
  if (!['page','system'].includes(item.mode) || !item.indexes.length ||
      !item.indexes.every(i=>Number.isInteger(i) && run.changes[i]?.themes && !!run.changes[i].themes?.source===(item.mode==='page')))
    throw new Error('没有这条改动的另一主题截图')
  const prefix=join(runDir(run.case,run.id),'theme-'+item.mode+'-')
  return {
    before:prefix+'before.png',after:prefix+'after.png',
    positions:()=>JSON.parse(verified(prefix+'positions.json',item.positions).toString('utf8')) as ChangePosition[][]
  }
}

export function readThemeProof(run:Run,index:number) {
  const item=run.themeProof?.find(p=>p.indexes.includes(index))
  if (!item) throw new Error('没有这条改动的另一主题截图')
  const files=themeFiles(run,item)
  return {before:verified(files.before,item.before),after:verified(files.after,item.after),positions:files.positions()[index]}
}

export function themeName({mode,dark}:Pick<ThemeProof,'mode'|'dark'>) {
  return (mode==='page'?'页面':'系统')+(dark?'深色':'浅色')
}

export function displayRunChange(run:Run,index:number) {
  const change=displayChange(run.changes[index]!)
  const proof=run.themeProof?.find(p=>p.indexes.includes(index))
  return proof?{...change,alternate:themeName(proof)}:change
}

export function themeChange(run:Run,q:URLSearchParams) {
  const value=q.get('change')
  if (run.status==='failed' || q.has('size') || !value || !/^(0|[1-9]\d*)$/.test(value)) throw new Error('请选择有另一主题截图的改动')
  const index=Number(value)
  const {before,after,positions}=readThemeProof(run,index)
  return {old:false,total:run.changes[index]!.selectors.length,pairs:checkedPositions(run,index,positions),
    images:{before:before.toString('base64'),after:after.toString('base64')}}
}
