import { readFileSync } from 'node:fs'
import type { Finding } from './check.ts'
import { byViewport } from './comparison-issues.ts'
import { ruleLabel } from './rule-label.ts'
import { sha256 } from './store.ts'

type CheckRow = {size:string; rules:string[]}
export type ComparisonRecord = {version:1; tabs:number; rows:CheckRow[]; key:string}
type Hit = {size:string; rule:string}
export type ComparisonDelta = {matched:number; kept:Hit[]; absent:Hit[]; added:Hit[]; extra:string[]}

// 只保留复查所需的实测尺寸和检查项。摘要用于发现基准、设置或记录误换，不作签名。
function record(html:string,allow:string[],tabs:number,rows:CheckRow[]):ComparisonRecord {
  const key=sha256(JSON.stringify([sha256(html),[...new Set(allow)].sort(),tabs,rows]))
  return {version:1,tabs,rows,key}
}

export function comparisonRecord(html:string,allow:string[],tabs:number,results:{size:string;findings:Finding[]}[]) {
  return record(html,allow,tabs,results.map(r=>({size:r.size,rules:[...new Set(r.findings.map(f=>f.rule))]})))
}

export function loadComparisonRecord(file:string):unknown {
  try {
    const data=JSON.parse(readFileSync(file,'utf8'))
    if (data?.recheck) return data.recheck
  } catch { /* 统一报错，不把无效文件里的正文带到日志中。 */ }
  throw new Error('无法读取复查记录，请使用多尺寸 check --json 保存的文件')
}

export function verifiedRecord(input:unknown,html:string,allow:string[],tabs?:number):ComparisonRecord {
  const r=input as Partial<ComparisonRecord>|null
  const invalid=()=>{throw new Error('复查记录不完整，请重新比较两个 HTML 文件')}
  if (r?.version!==1 || typeof r.key!=='string' || typeof r.tabs!=='number' || !Number.isInteger(r.tabs) ||
      r.tabs<0 || r.tabs>100 || !Array.isArray(r.rows) || !r.rows.length) return invalid()
  const seen=new Set<string>()
  const rows=r.rows.map(row=>{
    if (typeof row?.size!=='string' || seen.has(row.size) || !Array.isArray(row.rules) ||
        row.rules.some(rule=>typeof rule!=='string'|| !/^[a-z0-9_-]+$/i.test(rule)) ||
        new Set(row.rules).size!==row.rules.length) return invalid()
    seen.add(row.size)
    return {size:row.size,rules:row.rules}
  })
  if (tabs!==undefined && tabs!==r.tabs) throw new Error('复查时的 Tab 步数与上次不同，请去掉 --tabs 或使用相同的步数')
  const checked=record(html,allow,r.tabs,rows)
  if (r.key!==checked.key) throw new Error('复查记录、改前 HTML 或允许变化的范围与上次不同，请核对或重新比较')
  return checked
}

export function comparisonDelta(before:ComparisonRecord,after:ComparisonRecord) {
  const delta:ComparisonDelta={matched:0,kept:[],absent:[],added:[],extra:[]}
  const old=new Map(before.rows.map(r=>[r.size,new Set(r.rules)]))
  for (const {size,rules} of [...after.rows].sort(byViewport)) {
    const prior=old.get(size)
    if (!prior) {delta.extra.push(size);continue}
    delta.matched++
    for (const rule of rules) (prior.delete(rule)?delta.kept:delta.added).push({size,rule})
    for (const rule of prior) delta.absent.push({size,rule})
  }
  if (delta.matched!==before.rows.length) throw new Error('上次的尺寸未全部复查，无法对照')
  return delta
}

export function deltaView(d:ComparisonDelta) {
  const rows=([['added','本次新增'],['kept','仍检出'],['absent','本次未检出']] as const).map(([kind,label])=>{
    const bySize=new Map<string,string[]>()
    for (const {size,rule} of d[kind]) {
      if (!bySize.has(size)) bySize.set(size,[])
      bySize.get(size)!.push(ruleLabel(rule))
    }
    return {kind,label,count:d[kind].length,items:[...bySize].map(([size,names])=>({size,text:names.join('、')}))}
  })
  return {title:`已复查上次的 ${d.matched} 个尺寸`,rows,extra:d.extra}
}
