import { openAsBlob } from 'node:fs'
import type { Finding, IssueLocation } from './check.ts'
import { byViewport, sampleKey, sampleName, type Sample, type SchemeMode } from './comparison-issues.ts'
import { ruleLabel } from './rule-label.ts'
import { sha256 } from './store.ts'
import { assetKinds, assetNames, type AssetStamp } from './comparison-assets.ts'
import { comparisonPath } from './interaction-pairs.ts'

type Target = {rule:string; key:string; ordinal?:number}
export type CheckRow = Sample & {rules:string[]; targets?:Target[]; assets?:AssetStamp}
export type ComparisonRecord = {version:1|2|3; tabs:number; rows:CheckRow[]; key:string; colorScheme?:SchemeMode}
export type ReviewExamples={added:Finding[];kept:Finding[]}
type Hit = Sample & {rule:string; count?:number; ordinals?:number[]; previousOrdinals?:number[]}
export type ComparisonDelta = {matched:number; kept:Hit[]; absent:Hit[]; added:Hit[]; extra:string[]; legacy?:boolean; assetTypes?:string[]}

// 页面级溢出和最大位移只列排查线索。说明文字、拦截层和命中框也不单独算控件。
function locations(f:Finding):IssueLocation[][] {
  const all=f.locations ?? []
  if (f.rule==='overflow-x' || f.rule==='layout-shift' || !all.length) return []
  if (f.rule.startsWith('axe-')) return all.map(l=>[l])
  if (f.rule.startsWith('pointer-') || f.rule==='overlay-target' || f.rule==='field-label' || f.rule==='control-group' || f.rule==='control-description' || f.rule==='control-error') return [[all[0]!]]
  return [all]
}

// 位置不完整时，计数和展开的内容都按整项对照。
function byRule(legacy:boolean,was:boolean,is:boolean,hadKeys:boolean,hasKeys:boolean) {
  return legacy || was && !hadKeys || is && !hasKeys
}

// axe 把同一规则的多个位置放在一条提示里，新旧位置需要分别取出。
// 其他提示的多个框可能是同一次操作的两个对象，应当一起保留。
function collectExamples(examples:ReviewExamples,findings:Finding[],previous:CheckRow,coarse:Set<string>,fresh:Map<string,Set<IssueLocation>>) {
  const was=new Set(previous.rules),indexed=new Set(previous.targets?.map(t=>t.rule))
  for (const f of findings) {
    const {rule}=f
    if (byRule(!previous.targets,was.has(rule),true,indexed.has(rule),!coarse.has(rule))) {
      const message=rule.startsWith('axe-')?f.message.replace(/^新增 (?=\d+ 处无障碍问题。)/,''):f.message
      examples[was.has(rule)?'kept':'added'].push({...f,message})
      continue
    }
    const kind=(p:IssueLocation)=>fresh.get(rule)?.has(p)?'added':'kept'
    if (!rule.startsWith('axe-')) {
      examples[kind(f.locations![0]!)].push(f)
      continue
    }
    for (const [key,locations] of Map.groupBy(f.locations!,kind)) {
      const message=f.message.replace(/^(新增 )?\d+ 处无障碍问题。/,locations.length+' 处无障碍问题。')
      examples[key].push({...f,message,locations})
    }
  }
}

// 在截取展示示例之前生成摘要。序号只作阅读提示，页面文字、坐标、地址和选择器原文不写入记录。
export function comparisonRow(size:string,findings:Finding[],previous?:CheckRow,examples?:ReviewExamples):CheckRow {
  const rules=new Set<string>(), coarse=new Set<string>(), targets=new Map<string,Target>()
  const known=new Set(previous?.targets?.map(t=>t.key))
  const fresh=new Map<string,Set<IssueLocation>>()
  for (const f of findings) {
    const {rule}=f
    rules.add(rule)
    if (coarse.has(rule)) continue
    const groups=locations(f)
    if (!groups.length) coarse.add(rule)
    for (const group of groups) {
      if (group.some(l=>!l.path)) {coarse.add(rule);break}
      // 标签从错绑变成被删掉时，仍属同一个原标签。旧版移出 Tab 的路径已是改前位置，补图不改变摘要。
      const paths=group.map(l=>[rule==='field-label' || rule==='tab-removed'?'current':l.source ?? 'current',comparisonPath(l).replace(/:nth-of-type\(1\)/g,'')])
      if (rule==='text-overlap') paths.sort((a,b)=>a[1]!.localeCompare(b[1]!,'en'))
      const key=sha256(JSON.stringify([rule,paths]))
      const ordinal=group[0]!.buttonOrdinal ?? f.ordinal
      targets.set(key,ordinal===undefined?{rule,key}:{rule,key,ordinal})
      if (previous?.targets && !known.has(key)) {
        if (!fresh.has(rule)) fresh.set(rule,new Set())
        fresh.get(rule)!.add(group[0]!)
      }
    }
  }
  if (examples && previous) collectExamples(examples,findings,previous,coarse,fresh)
  // 先记全量结果，再在每种规则内部把新位置移到示例前面，避免第五处变化被前三处旧问题遮住。
  if (fresh.size) {
    const rank=(rule:string)=>(a:IssueLocation,b:IssueLocation)=>Number(fresh.get(rule)?.has(b))-Number(fresh.get(rule)?.has(a))
    const indexes=new Map<string,number[]>()
    findings.forEach((f,i)=>{
      if (coarse.has(f.rule)) return
      if (f.rule.startsWith('axe-')) f.locations!.sort(rank(f.rule))
      else {
        if (!indexes.has(f.rule)) indexes.set(f.rule,[])
        indexes.get(f.rule)!.push(i)
      }
    })
    for (const [rule,positions] of indexes) {
      const order=rank(rule)
      const ordered=positions.map(i=>findings[i]!).sort((a,b)=>order(a.locations![0]!,b.locations![0]!))
      positions.forEach((i,j)=>{findings[i]=ordered[j]!})
    }
  }
  return {size,rules:[...rules],targets:[...targets.values()].filter(t=>!coarse.has(t.rule))}
}

// 旧版摘要没有版本号。新版包含版本，避免误把没有位置的旧记录当成完整索引。
function record(version:1|2|3,html:string,allow:string[],tabs:number,rows:CheckRow[],colorScheme:SchemeMode):ComparisonRecord {
  const data=[sha256(html),[...new Set(allow)].sort(),tabs,rows]
  // 旧记录一律由浅色页面生成，保留其校验方式。深色记录在旧版上也会拒绝按浅色复查。
  const scheme=colorScheme==='light' ? [] : [colorScheme]
  const key=sha256(JSON.stringify(version===1?data:[version,...scheme,...data]))
  return {version,tabs,rows,key,colorScheme}
}

export function comparisonRecord(html:string,allow:string[],tabs:number,rows:CheckRow[],colorScheme:SchemeMode='light') {
  return record(colorScheme==='both'?3:2,html,allow,tabs,rows,colorScheme)
}

// 这个读取器同时运行在命令行和单页工具中。只读文本，不能把导入的报告交给浏览器解析或打开。
export async function readComparisonFile(file:Blob,limit=Infinity):Promise<unknown> {
  const block=65536
  let text=await file.slice(0,block).text()
  if (text.trimStart().startsWith('<')) {
    // 下载链接固定在标题旁边，位于任何页面内容和截图之前。长记录按需续读。
    const marker='<a download="glowui-recheck.json" href="data:application/json;base64,'
    const pos=text.indexOf(marker)
    if (!text.startsWith('<!doctype html><html lang="zh-CN">') || pos<0)
      throw new Error('这份 HTML 没有附带复查记录，请选择复查 JSON 或带记录的对照报告')
    const start=pos+marker.length
    const max=4*Math.ceil(40e6/3)
    let end=text.indexOf('"',start)
    for (let offset=block;end<0 && offset<file.size && text.length-start<=max;offset+=block) {
      const chunk=await file.slice(offset,offset+block).text()
      const stop=chunk.indexOf('"')
      if (stop>=0) end=text.length+stop
      text+=chunk
    }
    if (end<0 || end-start>max) throw new Error('报告中的复查记录不完整或过大，请选择原始 JSON')
    const encoded=text.slice(start,end)
    try {
      const decoded=atob(encoded)
      if (decoded.length>40e6 || btoa(decoded)!==encoded) throw new Error()
      // 复查摘要只含 ASCII 格式的尺寸、规则、序号和摘要值。
      text=decoded
    } catch {throw new Error('报告中的复查记录损坏，请选择原始 JSON')}
  } else {
    if (file.size>limit) throw new Error('记录太大，请选择 40 MB 以内的复查记录')
    if (file.size>block) text=await file.text()
  }
  try {
    const data=JSON.parse(text)
    if (data?.recheck) return data.recheck
  } catch { /* 不把无效文件里的正文带到日志中。 */ }
  throw new Error('找不到复查记录，请选择复查 JSON、带记录的对照报告或比较 HTML 时的 check --json 文件')
}

export async function loadComparisonRecord(file:string) {
  let blob:Blob
  try {blob=await openAsBlob(file)}
  catch {throw new Error('无法读取复查记录，请检查文件路径')}
  return readComparisonFile(blob)
}

export function verifiedRecord(input:unknown,html:string,allow:string[],tabs?:number):ComparisonRecord {
  const r=input as Partial<ComparisonRecord>|null
  const invalid=()=>{throw new Error('复查记录不完整，请重新比较两个 HTML 文件')}
  if ((r?.version!==1 && r?.version!==2 && r?.version!==3) || typeof r.key!=='string' || typeof r.tabs!=='number' || !Number.isInteger(r.tabs) ||
      r.tabs<0 || r.tabs>100 || !Array.isArray(r.rows) || !r.rows.length) return invalid()
  const scheme=r.colorScheme===undefined?'light':r.colorScheme
  if (r.version===3 ? scheme!=='both' : scheme!=='light' && !(scheme==='dark' && r.version===2)) return invalid()
  const seen=new Set<string>()
  const rows=r.rows.map(row=>{
    if (typeof row?.size!=='string' || !Array.isArray(row.rules) ||
        row.rules.some(rule=>typeof rule!=='string'|| !/^[a-z0-9_-]+$/i.test(rule)) ||
        new Set(row.rules).size!==row.rules.length) return invalid()
    if (r.version===3 ? row.colorScheme!=='light' && row.colorScheme!=='dark' : row.colorScheme!==undefined) return invalid()
    const key=sampleKey(row)
    if (seen.has(key)) return invalid()
    seen.add(key)
    const result:CheckRow={size:row.size,rules:row.rules}
    if (r.version!==1) {
      if (!Array.isArray(row.targets)) return invalid()
      const rules=new Set(row.rules), keys=new Set<string>()
      result.targets=row.targets.map(t=>{
        if (!rules.has(t?.rule) || typeof t.key!=='string' || !/^[a-f0-9]{64}$/.test(t.key) || keys.has(t.key) ||
            (t.ordinal!==undefined && (!Number.isSafeInteger(t.ordinal) || t.ordinal<1))) return invalid()
        keys.add(t.key)
        return {rule:t.rule,key:t.key,ordinal:t.ordinal}
      })
    }
    if (r.version===3) result.colorScheme=row.colorScheme
    if (row.assets!==undefined) {
      const assets=row.assets
      if (r.version===1 || !assets || typeof assets!=='object' || Array.isArray(assets)) return invalid()
      result.assets={}
      for (const kind of assetKinds) if (Object.hasOwn(assets,kind)) {
        const value=assets[kind]
        if (typeof value!=='string' || !/^[a-f0-9]{64}$/.test(value)) return invalid()
        result.assets[kind]=value
      }
      const count=Object.keys(result.assets).length
      if (!count || count!==Object.keys(assets).length) return invalid()
    }
    return result
  })
  if (r.version===3 && seen.size!==new Set(rows.map(r=>r.size)).size*2) return invalid()
  if (tabs!==undefined && tabs!==r.tabs) throw new Error('复查时的 Tab 步数与上次不同，请去掉 --tabs 或使用相同的步数')
  const checked=record(r.version,html,allow,r.tabs,rows,scheme)
  if (r.key!==checked.key) throw new Error('复查记录、改前 HTML 或允许变化的范围与上次不同，请核对或重新比较')
  return checked
}

function compareRow(delta:ComparisonDelta,before:CheckRow,after:CheckRow) {
  const sample:Sample=after.colorScheme?{size:after.size,colorScheme:after.colorScheme}:{size:after.size}
  const old=Map.groupBy(before.targets ?? [],t=>t.rule)
  const now=Map.groupBy(after.targets ?? [],t=>t.rule)
  const was=new Set(before.rules), is=new Set(after.rules)
  for (const rule of new Set([...is,...was])) {
    // 同一规则只要有一条找不到位置，就按整项核对，避免把缺少定位误报为消失。
    if (byRule(!!delta.legacy,was.has(rule),is.has(rule),old.has(rule),now.has(rule))) {
      const list=!was.has(rule)?delta.added:!is.has(rule)?delta.absent:delta.kept
      list.push({...sample,rule})
      continue
    }
    const original=new Map(old.get(rule)?.map(t=>[t.key,t]))
    const previous=new Map(original)
    const added:Target[]=[], kept:Target[]=[]
    for (const t of now.get(rule) ?? []) (previous.delete(t.key)?kept:added).push(t)
    const add=(list:Hit[],items:Target[])=>{
      if (!items.length) return
      const hit:Hit={...sample,rule,count:items.length}
      if (items.every(t=>t.ordinal!==undefined)) {
        hit.ordinals=items.map(t=>t.ordinal!)
        if (list===delta.kept && items.every(t=>original.get(t.key)?.ordinal!==undefined) &&
            items.some(t=>original.get(t.key)?.ordinal!==t.ordinal)) hit.previousOrdinals=items.map(t=>original.get(t.key)!.ordinal!)
      }
      list.push(hit)
    }
    add(delta.added,added)
    add(delta.kept,kept)
    add(delta.absent,[...previous.values()])
  }
}

export function comparisonDelta(before:ComparisonRecord,after:ComparisonRecord) {
  if ((before.colorScheme ?? 'light')!==(after.colorScheme ?? 'light')) throw new Error('复查配色与上次不同，无法对照')
  const delta:ComparisonDelta={matched:0,kept:[],absent:[],added:[],extra:[]}
  if (before.version===1) delta.legacy=true
  const old=new Map(before.rows.map(r=>[sampleKey(r),r]))
  const matched=new Set<string>(), extra=new Set<string>(), types=new Set<string>()
  for (const row of [...after.rows].sort(byViewport)) {
    const key=sampleKey(row), prior=old.get(key)
    if (!prior) {extra.add(row.size);continue}
    const different=assetKinds.filter(k=>prior.assets?.[k]!==row.assets?.[k])
    if (different.length) {
      const kinds=different.map(k=>assetNames[k]).join('、')
      const reason=prior.assets?'改前的'+kinds+'内容或可用状态与上次不同':'上次没有改前'+kinds+'的记录，无法确认基准一致'
      throw new Error(sampleName({...row,colorScheme:row.colorScheme ?? (after.colorScheme==='dark'?'dark':'light')})+' · '+reason+'。请恢复原有素材后复查，或重新比较')
    }
    for (const kind of assetKinds) if (row.assets?.[kind]) types.add(assetNames[kind])
    old.delete(key)
    matched.add(row.size)
    compareRow(delta,prior,row)
  }
  if (old.size) throw new Error('上次的尺寸未全部复查，无法对照')
  if (types.size) delta.assetTypes=[...types]
  delta.matched=matched.size
  delta.extra=[...extra]
  return delta
}

function describe({rule,count,ordinals,previousOrdinals}:Hit,absent:boolean) {
  const label=ruleLabel(rule)
  if (!count) return label
  if (!ordinals) return label+'（'+count+' 处）'
  const type=rule==='axe-button-name'?'按钮':rule==='field-label'?'标签':rule.startsWith('link-')?'链接':/^field-(upload|accept|capture)$/.test(rule)?'上传入口':'表单控件'
  const prior=absent && rule==='axe-button-name'?'上次':''
  const consecutive=(values:number[])=>values.every((n,i)=>n===values[0]!+i)
  if (count>4 && consecutive(ordinals) && (!previousOrdinals || consecutive(previousOrdinals))) {
    const range=(values:number[])=>'第 '+values[0]+' 至 '+values.at(-1)+' 个'
    return label+'（'+prior+range(ordinals)+type+(previousOrdinals?'，上次'+range(previousOrdinals):'')+'）'
  }
  const examples=previousOrdinals ? ordinals.slice(0,4).map((n,i)=>
    '第 '+n+' 个'+type+(n===previousOrdinals[i]?'':'，上次第 '+previousOrdinals[i]+' 个')).join('、')
    : prior+'第 '+ordinals.slice(0,4).join('、')+' 个'+type
  return label+'（'+examples+(count>4?'等 '+count+' 处':'')+'）'
}

export function deltaView(d:ComparisonDelta) {
  const rows=([['added','本次新增'],['kept','仍检出'],['absent','本次未检出']] as const).map(([kind,label])=>{
    const bySize=new Map<string,{sample:Sample; names:string[]}>()
    let count=0
    for (const hit of d[kind]) {
      const key=sampleKey(hit)
      if (!bySize.has(key)) bySize.set(key,{sample:hit,names:[]})
      bySize.get(key)!.names.push(describe(hit,kind==='absent'))
      count+=hit.count ?? 1
    }
    return {kind,label,count,items:[...bySize.values()].map(({sample,names})=>({size:sample.size,colorScheme:sample.colorScheme,label:sampleName(sample),text:names.join('、')}))}
  })
  const assets=d.assetTypes?.length?'已核对改前的'+d.assetTypes.join('、')+'内容和可用状态。':''
  const note=d.legacy?'旧记录缺少位置，仅按检查项对照。':'各尺寸和配色分别统计。能定位的逐处计数，整页问题或定位不全时按检查项计数。'
  return {title:`已复查上次的 ${d.matched} 个尺寸`,note:assets+note+'未检出不代表已修复。',rows,extra:d.extra}
}
