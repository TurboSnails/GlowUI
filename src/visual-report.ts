// 网页和离线报告共用无脚本视图。每张图只嵌入一次，局部画面引用同一份 SVG 图源。
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { escape } from './report-changes.ts'
import { byViewport, groupFindings } from './comparison-issues.ts'
import { deltaView, type ComparisonDelta } from './comparison-recheck.ts'
import { findingText, locationLabels, type Finding } from './check.ts'
import { optionExamples } from './select-options.ts'
import type { Rect } from './measure.ts'
import type { ComparisonSet, Report } from './scene.ts'
import type { VisualDiff } from './visual-diff.ts'

const num = (value:number) => value.toLocaleString('zh-CN')
const size = (p:VisualDiff['before']) => p.width+'×'+p.height
const viewBox = (r:Rect) => `${r.x} ${r.y} ${r.w} ${r.h}`
const whole = (p:VisualDiff['before']) => ({x:0,y:0,w:p.width,h:p.height})

function around(r:Rect,p:VisualDiff['before']) {
  const w = Math.min(p.width,Math.max(160,r.w+Math.max(48,Math.min(160,r.w)),(r.h+24)*1.7))
  const h = Math.min(p.height,Math.max(r.h+40,Math.min(180,w/2.6)))
  return {x:Math.max(0,Math.min(p.width-w,r.x+(r.w-w)/2)),y:Math.max(0,Math.min(p.height-h,r.y+(r.h-h)/2)),w,h}
}
function rect(r:Rect) {
  return `<rect x="${r.x}" y="${r.y}" width="${r.w}" height="${r.h}" vector-effect="non-scaling-stroke"/>`
}
function picture(label:string, bounds:Rect, content:string) {
  return `<svg role="img" aria-label="${escape(label)}" viewBox="${viewBox(bounds)}" style="aspect-ratio:${bounds.w}/${bounds.h}">${content}</svg>`
}
function pair(v:VisualDiff, prefix:string, crop?:Rect) {
  const part = crop ? '局部' : ''
  return '<div class="vd-pair">' + (['before','after'] as const).map((key,i) => {
    const label = ['改前','改后'][i]!
    const bounds = crop ? around(crop,v[key]) : whole(v[key])
    return `<div><small>${label}　${crop ? '' : size(v[key])}</small>${picture(label+part+'截图',bounds,
      '<use href="#'+prefix+'vd-'+key+'"/>' + (crop ? rect(crop) : ''))}</div>`
  }).join('')+'</div>'
}

function viewer(v:VisualDiff, prefix:string) {
  const {before:a,after:b,pixels,mask,regions,total} = v
  const source = (id:string,p:VisualDiff['before']) =>
    `<image id="${prefix}vd-${id}" width="${p.width}" height="${p.height}" href="data:image/png;base64,${p.data}"/>`
  const sources = `<svg aria-hidden="true" width="0" height="0" style="position:absolute"><defs>${source('before',a)}${source('after',b)}</defs></svg>`
  if (pixels===undefined) return sources + '<h3>尺寸不同，分别查看原图</h3>'+pair(v,prefix)
  const percent = 100*pixels/(a.width*a.height)
  const amount = percent>0 && percent<0.01 ? '不足 0.01%' : percent.toFixed(2)+'%'
  const title = pixels ? `${num(pixels)} 个像素变化 · ${amount}` : '未检出像素变化'
  const modes = mask ? ['差异图','改前','改后','并排'] : ['改前','改后','并排']
  const bar = modes.map((label,i)=>`<label><input type="radio" name="${prefix}vd-mode" value="${i}" ${i===0?'checked':''}><span>${label}</span></label>`).join('')
  const outline = regions.map(r=>rect(r)).join('')
  const frames = [
    mask && picture('差异图，变化点标红',whole(b),`<use href="#${prefix}vd-after" opacity=".24"/><image width="${b.width}" height="${b.height}" href="data:image/png;base64,${mask}"/>${outline}`),
    picture('改前截图',whole(a),'<use href="#'+prefix+'vd-before"/>'),
    picture('改后截图',whole(b),'<use href="#'+prefix+'vd-after"/>'),
    pair(v,prefix)
  ].filter(Boolean)
  const notice = [
    v.showFields && '已开启表单原文，分享前请检查截图中的个人信息。',
    v.covered && `灰色区域已遮盖${v.showFields?'密码框':'表单内容'}（改前 ${v.covered.before} 处，改后 ${v.covered.after} 处）。像素统计按遮盖后的画面计算，检查结论仍会核对原始值。`,
  ].filter(Boolean).join('')
  const privacy = notice ? `<p class="vd-privacy">${notice}</p>` : ''
  const caption = v.kind==='html' ? '按网页比较阈值统计，忽略部分抗锯齿差异。' :
    v.kind==='uitree' ? '整图差异含允许变化的区域，原生界面检查另按元素判断。' : '按原图尺寸逐像素比较。'
  const details = regions.map((r,i)=>{
    const position = ['左上','上方','右上','左侧','中央','右侧','左下','下方','右下'][
      3*Math.floor(3*(r.y+r.h/2)/b.height)+Math.floor(3*(r.x+r.w/2)/b.width)]
    return `<details ${i===0?'open':''}><summary>${i+1}　${position} · ${num(r.pixels)} 像素　<small>起点 (${r.x}, ${r.y})　${r.w}×${r.h}</small></summary>${pair(v,prefix,r)}</details>`
  }).join('')
  return `${sources}${privacy}<div class="vd-head"><h3>${title}</h3><small>${size(a)}</small></div>
    <small>${caption}${pixels ? '红色标出变化像素。' : '仍需核对结构和操作。'}</small>
    <div class="vd-controls"><div class="vd-modes" role="radiogroup" aria-label="查看方式">${bar}</div>
    ${mask ? '<label><input class="vd-outline" type="checkbox" checked> 显示区域框</label>' : ''}</div>
    <div class="vd-frames">${frames.map((frame,i)=>`<div class="vd-${i}">${frame}</div>`).join('')}</div>
    ${total ? `<h4>局部对照 · ${num(total)} 处${regions.length<total?'，列出变化像素最多的 '+regions.length+' 处':''}</h4>${details}` : ''}`
}

// 位置由网页检查器给出，消失的元素标回改前截图。Tab 走查时另行滚动过的位置没有框。
function finding(f:Finding,v:VisualDiff,prefix:string) {
  let surface:Rect|undefined
  const crops = (f.locations??[]).map(({box,pointer,source,annotation},i)=>{
    const previous=source==='previous', p=previous?v.before:v.after
    if (!box || ![box.x,box.y,box.w,box.h].every(n=>Number.isFinite(n)&&n>=0&&n<=100) || !box.w || !box.h) return ''
    const r = {x:box.x*p.width/100,y:box.y*p.height/100,w:box.w*p.width/100,h:box.h*p.height/100}
    const label = annotation ? locationLabels[annotation] : pointer ? locationLabels[pointer] : (previous?'改前位置 ':'改后位置 ')+(i+1)
    if (pointer==='surface') surface=r
    // 并排核对控件和命中区域时尽量使用同一取景，过大的控件单独放大命中位置。
    const focus=pointer==='hit' && surface && surface.w<=320 && surface.h<=240 ? surface : r
    const style=annotation==='hint' || pointer==='hit'?' class="vd-hit"':''
    return `<details${style}><summary aria-label="查看${label}，${escape(f.message)}">查看${label}</summary>${picture(label,around(focus,p),'<use href="#'+prefix+'vd-'+(previous?'before':'after')+'"/>'+rect(r))}</details>`
  }).join('')
  const examples = f.options ? `<dl aria-label="变化的选项">${optionExamples(f.options).map(e=>
    `<div><dt>${escape(e.label)}</dt><dd>${escape(e.where)}</dd></div>`).join('')}</dl>
    <small>序号按选项在网页中的顺序计算，包含隐藏和禁用项。</small>` : ''
  return `<li>${f.level==='fail'?'不通过':'待确认'} · ${escape(findingText(f,false))}${examples}${crops}</li>`
}

const labels={pass:'通过',fail:'不通过',manual:'需要人看'}

function pageBody(report:Report,prefix='',size='') {
  const v=report.visual
  if (!v) throw new Error('未生成带图对照')
  const first=report.findings.find(f=>f.level==='fail') ?? report.findings[0]
  const summary=first ? `<p class="reason">${escape(first.message)}</p>` : ''
  const jump=first ? `<a href="#${prefix}findings">查看检查提示 ↓</a>` : ''
  return `<div class="result"><h2>${size && escape(size.replace('x','×'))+' · '}${labels[report.verdict]}</h2>${jump}</div>${summary}
    <small>截图可能包含私密内容，分享前请核对。</small>
    <div class="fileView">${viewer(v,prefix)}</div>
    ${report.findings.length?`<h2 id="${prefix}findings" tabindex="-1">检查提示</h2><ol class="vd-findings">${report.findings.map(f=>finding(f,v,prefix)).join('')}</ol>`:''}`
}

// 网页和下载报告按宽度浏览，命令行仍保留用户指定的顺序。
export function comparisonView(set:ComparisonSet) {
  const results = [...set.results].sort(byViewport)
  const selected = results.findIndex(r => r.verdict === set.verdict)
  const counts = (['fail','manual','pass'] as const).flatMap(verdict => {
    const count = results.filter(r => r.verdict===verdict).length
    return count ? [count+' 个'+labels[verdict]] : []
  })
  const groups=groupFindings(results).map(group=>{
    const sizes=group.matches.map(m=>m.size.replace('x','×')).join('、')
    const status=(['fail','warn'] as const).flatMap(level=>{
      const list=group.matches.filter(m=>m.level===level).map(m=>m.size.replace('x','×'))
      return list.length ? [(level==='fail'?'不通过':'需确认')+' '+list.join('、')] : []
    })
    const description=status.length===1 ? (group.level==='fail'?'不通过':'需确认') : status.join('，')
    return {...group,sizes,description}
  })
  return {results,selected,groups,summary:results.length+' 个尺寸 · '+counts.join('，')}
}

// 按问题展开时只引用已有截图，不复制图片，也不改变下方所选尺寸。
function issueIndex(results:ComparisonSet['results'],groups:ReturnType<typeof comparisonView>['groups']) {
  if (results.length<2 || !groups.length) return ''
  const ticks=results.map(r=>{
    const [width,height]=r.size.split('x')
    return `<span>${escape(width)}<small>×${escape(height)}</small></span>`
  }).join('')
  const rows=groups.map(group=>{
    const at=new Map(group.matches.map(m=>[m.size,m]))
    const cells=results.map(({size})=>`<i class="${at.get(size)?.level ?? ''}" title="${escape(size.replace('x','×'))}"></i>`).join('')
    const samples=results.map((r,i)=>{
      const m=at.get(r.size)
      if (!m) return ''
      const items=m.indexes.map(j=>finding(r.findings[j]!,r.visual!,'s'+i+'-')).join('')
      return `<div class="issue-sample"><strong class="issue-size">${escape(r.size.replace('x','×'))}</strong><ol class="vd-findings">${items}</ol></div>`
    }).join('')
    return `<details class="issue-row"><summary><span>${escape(group.label)}</span>
      <span class="issue-track" aria-hidden="true">${cells}</span><span>${group.matches.length} 个尺寸</span>
      <small>${escape(group.sizes)}<span>，${escape(group.description)}</span></small></summary>${samples}</details>`
  }).join('')
  return `<details class="issue-index"><summary>按问题查看<span>${groups.length} 类</span></summary>
    <div class="issue-key">每格代表一个实测尺寸，从窄到宽<span>不通过</span><span>需确认</span></div>
    <div class="issue-axis" aria-hidden="true">检查项<div>${ticks}</div><span>涉及尺寸</span></div>${rows}</details>`
}

function recheckView(delta:ComparisonDelta) {
  const {title,rows,extra}=deltaView(delta)
  const details=rows.map(({kind,label,count,items})=>{
    const n=`<span>${label}</span><strong>${count}</strong>`
    if (!count) return `<div>${n}</div>`
    const list=items.map(i=>`<li><b>${escape(i.size.replace('x','×'))}</b>${escape(i.text)}</li>`).join('')
    return `<details class="${kind}" open><summary>${n}</summary><ul>${list}</ul></details>`
  }).join('')
  return `<div class="check-delta"><strong>${title}</strong><p>每个尺寸按检查项计数，未检出不代表已修复。</p>${details}
    ${extra.length?`<p>新补查的尺寸单独查看　${escape(extra.map(s=>s.replace('x','×')).join('、'))}</p>`:''}</div>`
}

function sections(set:ComparisonSet) {
  const {results,selected,summary,groups}=comparisonView(set)
  const widest=Math.max(...results.map(r=>parseInt(r.size,10)))
  const buttons=results.map((r,i)=>`<label class="${r.verdict}" style="--ratio:${parseInt(r.size,10)/widest}"><input type="radio" name="viewport" value="${i}" ${selected===i?'checked':''}><span>${escape(r.size.replace('x','×'))}<b>${labels[r.verdict]}</b></span></label>`).join('')
  const show=results.map((_,i)=>`.vd-batch:has(.compare-widths input[value="${i}"]:checked) #page-${i}{display:block}`).join('')
  return `<style>.vd-batch section{display:none}${show}@media print{.vd-batch section{display:block;break-before:page}}</style>
    <div class="vd-batch"><h2>${summary}</h2>
    ${set.note?`<small>${escape(set.note)}</small>`:''}
    ${set.delta?recheckView(set.delta):''}
    ${issueIndex(results,groups)}
    <div class="compare-widths" role="radiogroup" aria-label="选择检查尺寸">${buttons}</div>
    ${results.map((r,i)=>`<section id="page-${i}">${pageBody(r,'s'+i+'-',r.size)}</section>`).join('')}</div>`
}

export function visualReport(report:Report|ComparisonSet) {
  const batch='results' in report
  const v=batch?report.results[0]?.visual:report.visual
  if (!v) throw new Error('未生成带图对照')
  const type = {html:'HTML',png:'PNG',uitree:'Roborazzi'}[v.kind]
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
    <meta name="viewport" content="width=device-width,initial-scale=1"><title>GlowUI · ${type} 文件对照</title>
    <style>body{margin:0;background:#f4f5f3;color:#18241d;font:16px/1.65 "PingFang SC",sans-serif;overflow-wrap:anywhere}
    main{max-width:960px;margin:auto;padding:clamp(16px,4vw,48px)}h1{font-size:1rem}h2{font-size:1.5rem;margin:12px 0}ol{padding-left:1.6em}
    .result{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:0 14px}
    .result a{padding:8px 0;color:inherit;text-underline-offset:4px;font-size:15px}
    .reason{margin:0 0 12px;padding-left:12px;border-left:3px solid #b64c20}
    [id$=findings]{scroll-margin-top:16px}
    li{margin-bottom:12px}li svg{display:block;max-width:100%;max-height:45vh}summary{cursor:pointer}
    @media(prefers-color-scheme:dark){body{background:#16191b;color:#eceff0}.reason{border-color:#ffaf85}}</style>
    <style>${batch?readFileSync(new URL('./comparison-sizes.css',import.meta.url),'utf8'):''}</style>
    <style id="vd-style">${readFileSync(new URL('./visual-report.css',import.meta.url),'utf8')}</style></head>
    <body><main><h1>GlowUI　/　${type} 文件对照</h1>${batch?sections(report):pageBody(report)}
    </main></body></html>`
}

export function saveVisualReport(report:Report|ComparisonSet,output:string) {
  if (!/\.html?$/i.test(output)) throw new Error('--visual 请指定新的 HTML 文件')
  const path = resolve(output)
  try { writeFileSync(path,visualReport(report),{flag:'wx',mode:0o600}) }
  catch(e) {
    if ((e as NodeJS.ErrnoException).code==='EEXIST') throw new Error('对照报告文件已存在，请换个文件名')
    throw e
  }
  return path
}
