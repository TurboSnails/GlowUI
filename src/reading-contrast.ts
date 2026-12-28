// 原字号的文字可读性独立于放大后的布局变化。只保留色值、位置和用于本地比对的内容标记。
import { createHmac, randomBytes } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { runsDir, storedPath } from './store.ts'
import type axe from 'axe-core'
import type { Page } from 'playwright-core'
import { loadAxe } from './audit.ts'
import { colorMath } from './color-math.ts'
import { condense, issueLocation, type ColorSample, type ColorUse, type Finding, type IssueLocation } from './check.ts'
import type { ObservedColor } from './reading.ts'
import type { Measurement } from './measure.ts'

const {rgb,light,ratio,measure,label} = colorMath()
const color = (channels:number[]) => '#'+channels.map(v=>v.toString(16).padStart(2,'0')).join('')
type Constraint = Pick<ColorUse,'background'|'minimum'>

/** 每个背景排除中间一段亮度。只要存在交集，便不能因试色路径有限就断言无解。 */
export function sharedText(text:string, uses:Constraint[]) {
  const limits=uses.map(({background,minimum})=>({bg:light(rgb(background)),minimum}))
  let intervals=[[0,1]]
  for (const {bg,minimum} of limits) {
    const dark=(bg+0.05)/minimum-0.05, bright=(bg+0.05)*minimum-0.05
    intervals=intervals.flatMap(([lo,hi])=>[[lo,Math.min(hi,dark)],[Math.max(lo,bright),hi]])
      .filter(([lo,hi])=>lo<=hi+1e-12)
    if (!intervals.length) return {incompatible:true}
  }
  const source=rgb(text)
  let best:{text:string;distance:number}|undefined
  const tryColor=(candidate:number[])=>{
    const fg=light(candidate)
    if (!limits.every(({bg,minimum})=>ratio(fg,bg)>=minimum)) return false
    const distance=candidate.reduce((sum,v,k)=>sum+(v-source[k])**2,0)
    if (!best || distance<best.distance) best={text:color(candidate),distance}
    return true
  }
  // 沿两个混色方向寻找接近原色的可用色。窄亮度区间也试中性灰。
  for (const end of [0,255]) {
    for (let i=0;i<=255;i++) {
      if (tryColor(source.map(v=>Math.round(v+(end-v)*i/255)))) break
    }
  }
  if (!best) for (let v=0;v<=255;v++) tryColor([v,v,v])
  return {incompatible:false,common:best?.text}
}

export function suggestText(text:string,background:string,minimum:number) {
  const next=sharedText(text,[{background,minimum}]).common
  if (next) return {text:next,ratio:measure(next,background)}
}

function groupColors(sample:ColorSample, location:IssueLocation, other:ColorUse[]) {
  const next=sample.suggestion!
  const {background,minimum,ratio:original}=sample
  const uses:ColorUse[]=[{background,minimum,ratio:original,location}]
  // 每种背景和门槛只保留一个例子，优先可定位的文字。原问题始终排第一。
  const others=new Map<string,ColorUse>()
  for (const use of other) {
    if (use.background===background && use.minimum===minimum) continue
    const key=use.background+'|'+use.minimum
    const previous=others.get(key)
    if (!previous || (!previous.location.box && use.location.box)) others.set(key,use)
  }
  if (!others.size) return ''
  // 试色后才跌破门槛的例子最重要，其次是仍不合格的例子。
  const priority=(use:ColorUse)=>measure(next.text,use.background)>=use.minimum ? 2 : use.ratio>=use.minimum ? 0 : 1
  const ranked=Array.from(others.values(),use=>({use,rank:priority(use)*2+Number(!use.location.box)}))
  uses.push(...ranked.sort((a,b)=>a.rank-b.rank).slice(0,23).map(row=>row.use))
  const total=others.size+1
  const {common,incompatible}=sharedText(sample.text,uses)
  sample.shared={uses,total,common,incompatible}
  const risk=uses.find(u=>measure(next.text,u.background)<u.minimum)
  const note=risk ? `统一改色后，在 ${risk.background} 上将从 ${risk.ratio}:1 变为 ${label(measure(next.text,risk.background))}，低于 ${risk.minimum}:1。` : ''
  const advice=incompatible ? '没有一种纯色文字能满足这些门槛，请分开设色。'
    : common ? `试用 ${common} 可满足列出的 ${uses.length} 组门槛。` : '未找到合适的共用色，请分别试色。'
  return '同一文字色可能来自不同样式。'+note+advice+(total>uses.length ? `仅核对了 ${total} 组中的 ${uses.length} 组。` : '')
}

// 文字只用来确认同一位置是否换了内容。每个案例独立的本地密钥不随报告或模型请求传递。
function contentKey(caseId?:string) {
  let key:Buffer | undefined
  return (node:Measurement['nodes'][number])=>{
    if (!caseId || !node.text || ['input','textarea','select'].includes(node.tag)) return
    if (!key) {
      const file=storedPath(join(runsDir(caseId),'.reading-key'))
      if (!existsSync(file)) {
        try { writeFileSync(file,randomBytes(32),{flag:'wx',mode:0o600}) }
        catch (e) { if ((e as NodeJS.ErrnoException).code!=='EEXIST') throw e }
      }
      key=readFileSync(file)
    }
    if (key.length!==32) return
    return createHmac('sha256',key).update(JSON.stringify([node.selector,node.text])).digest('hex')
  }
}

export async function readingContrast(page:Page, base:Measurement, watched:string[]=[], caseId?:string) {
  const stamp=contentKey(caseId)
  await loadAxe(page)
  const results=await page.evaluate(async ({paths,watched})=>{
    const engine=(globalThis as typeof globalThis & {axe:typeof axe}).axe
    const {violations,incomplete,passes}=await engine.run(document,{
      runOnly:['color-contrast'],resultTypes:['violations','incomplete','passes'],elementRef:true,ancestry:true
    })
    const elements=new Map<Element,number>()
    const track=new Set(watched)
    const requested=new Set<Element>()
    if (violations.length || incomplete.length || track.size) paths.forEach((path,index)=>{
      if (!violations.length && !incomplete.length && !track.has(path)) return
      try {
        const el=document.querySelector(path)
        if (el) elements.set(el,index)
        if (el && track.has(path)) requested.add(el)
      } catch { /* 非标准标签无法查询时，仍可显示 axe 给出的结构路径。 */ }
    })
    const details=(node:axe.NodeResult)=>node.any.find(c=>c.id==='color-contrast')?.data
    const failedColors=new Set(violations.flatMap(v=>v.nodes.map(n=>details(n)?.fgColor)))
    return [violations,incomplete,passes].flatMap((items,group)=>items.flatMap(item=>item.nodes
      .filter(n=>group!==2 || (n.element && requested.has(n.element)) || failedColors.has(details(n)?.fgColor)).map(n=>{
      const data=details(n)
      const trail=n.ancestry?.flat().join(' › ') ?? ''
      const hex=(value:unknown)=>typeof value==='string' && /^#[0-9a-f]{6}$/i.test(value) ? value.toLowerCase() : undefined
      const minimum=data?.expectedContrastRatio==='4.5:1' ? 4.5 : data?.expectedContrastRatio==='3:1' ? 3 : undefined
      const ratio=typeof data?.contrastRatio==='number' && data.contrastRatio>=1 && data.contrastRatio<=21 ? data.contrastRatio : undefined
      return {index:n.element && elements.get(n.element),path:/^[a-z0-9_ >›:()-]+$/i.test(trail)?trail:'',
        passed:group===2, uncertain:group===1, reason:data?.messageKey, text:hex(data?.fgColor),background:hex(data?.bgColor),minimum,ratio}
    })))
  },{paths:base.nodes.map(n=>n.selector),watched})
  const observed:ObservedColor[]=[]
  const byText=new Map<string,ColorUse[]>()
  const eligible=new Set<IssueLocation>()
  const findings:Finding[]=[]
  for (const {index,path,passed,uncertain,reason,text,background,minimum,ratio} of results) {
    const node=index===undefined ? undefined : base.nodes[index]
    const locations=[node ? issueLocation(base,node) : {path}]
    if (uncertain) {
      const why=reason==='equalRatio' ? '文字与背景的对比度约为 1:1' :
        reason==='bgGradient' ? '文字下方有渐变' : reason==='bgImage' ? '文字下方有图片' :
        reason==='shortTextContent' ? '内容只有一个字符' : '无法可靠测量文字与背景'
      findings.push({rule:'contrast-review',level:'warn',locations,message:why+'，请在原字号截图上人工核对。'})
      continue
    }
    // axe 可能给出透明前景的混合色。只有原始文字色一致，才加入跨背景试算。
    if (text && background && minimum && ratio && !reason && node &&
        node.style.color?.replaceAll(' ','')==='rgb('+rgb(text).join(',')+')') {
      if (watched.includes(node.selector)) observed.push({path:node.selector,inkTextKey:stamp(node),box:locations[0].box,text,background,minimum,ratio:measure(text,background)})
      const rows=byText.get(text) ?? []
      rows.push({background,minimum,ratio,location:locations[0]})
      byText.set(text,rows)
      eligible.add(locations[0])
    }
    if (passed) continue
    const finding:Finding={rule:'axe-color-contrast',level:'warn',locations,message:'原字号文字对比度不足，请检查背景和文字效果。'}
    findings.push(finding)
    if (!text || !background || !ratio || !minimum || reason || ratio>=minimum) continue
    finding.colorSample={text,background,ratio,minimum,inkTextKey:node && stamp(node)}
    finding.message=`文字 ${text} 与背景 ${background} 的对比度为 ${ratio}:1，低于 ${minimum}:1。`
  }
  // 屏内优先。长列表只保留少量例子，避免动态内容淹没其他检查。
  const examples=condense(findings.sort((a,b)=>Number(!!b.locations?.[0].box)-Number(!!a.locations?.[0].box)))
  for (const finding of examples) {
    const sample=finding.colorSample
    if (!sample) continue
    const next=suggestText(sample.text,sample.background,sample.minimum)
    if (next) {
      sample.suggestion=next
      finding.message+=`按不透明纯色估算，可试用 ${next.text}（${label(next.ratio)}）。`
      const place=finding.locations![0]
      if (eligible.has(place)) finding.message+=groupColors(sample,place,byText.get(sample.text)!)
    }
  }
  return {findings:examples,...(watched.length?{observed}:{})}
}
