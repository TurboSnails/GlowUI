// 网页和离线报告共用无脚本视图。每张图只嵌入一次，局部画面引用同一份 SVG 图源。
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { comparisonChecklist } from './comparison-checklist.ts'
import { changeCrop } from './change-crop.ts'
import { escape } from './report-changes.ts'
import { byViewport, groupFindings, sampleKey, sampleName, schemeName } from './comparison-issues.ts'
import { deltaView } from './comparison-recheck.ts'
import { findingText, locationLabels, secondaryAnnotation, type Finding } from './check.ts'
import { optionExamples } from './select-options.ts'
import type { Rect } from './measure.ts'
import type { KeyboardReport } from './keyboard.ts'
import { ruleLabel } from './rule-label.ts'
import type { ComparisonSet, Report } from './scene.ts'
import type { VisualDiff } from './visual-diff.ts'

const num = (value:number) => value.toLocaleString('zh-CN')
const size = (p:VisualDiff['before']) => p.width+'×'+p.height
const viewBox = (r:Rect) => `${r.x} ${r.y} ${r.w} ${r.h}`
const whole = (p:VisualDiff['before']) => ({x:0,y:0,w:p.width,h:p.height})

function around(r:Rect,p:VisualDiff['before'],minWidth=160) {
  const w = Math.min(p.width,Math.max(minWidth,r.w+Math.max(48,Math.min(160,r.w)),(r.h+24)*1.7))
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
function finding(f:Finding,v:VisualDiff,prefix:string,perLocation=false) {
  const showPathBelow=perLocation || f.rule.startsWith('axe-') && (f.locations?.length ?? 0)>3
  let surface:Rect|undefined, binding:Rect|undefined
  const related=f.rule==='tab-backtrack' || f.locations?.[0]?.annotation==='imageA' || f.locations?.[0]?.annotation==='panelA' || f.rule==='field-radio-merge' || f.rule==='field-radio-split' || f.rule==='overlay-target'
  if ((related || f.rule==='field-label') && f.locations?.length===2 && f.locations.every(p=>p.box && !p.source)) {
    const {width,height}=v.after
    const crop=changeCrop(f.locations.map(p=>p.box!),width/height,related?1.4:2.2,128*100/width)
    binding={x:crop.x*width/100,y:crop.y*height/100,w:crop.w*width/100,h:crop.h*height/100}
  }
  const crops = (f.locations??[]).map((place,i)=>{
    const {box,pointer,source,annotation,path,buttonOrdinal}=place
    const button=Number.isSafeInteger(buttonOrdinal) ? '第 '+buttonOrdinal+' 个按钮' : ''
    const previous=source==='previous', p=previous?v.before:v.after
    if (!box || ![box.x,box.y,box.w,box.h].every(n=>Number.isFinite(n)&&n>=0&&n<=100) || !box.w || !box.h) {
      return showPathBelow && path ? '<code>未在截图中标出　'+(button?button+'　':'')+escape(path)+'</code>' : ''
    }
    const r = {x:box.x*p.width/100,y:box.y*p.height/100,w:box.w*p.width/100,h:box.h*p.height/100}
    const step=Number.isSafeInteger(place.tabStep) ? (place.tabStep?'Tab '+place.tabStep:'初始焦点') : ''
    const label = annotation ? locationLabels[annotation] : pointer ? locationLabels[pointer] :
      (previous?'改前位置':'改后位置')+(step?' · '+step:' '+(i+1))+(button?' · '+button:'')
    if (pointer==='surface') surface=r
    // 并排核对控件和命中区域时尽量使用同一取景，过大的控件单独放大命中位置。
    const focus=pointer==='hit' && surface && surface.w<=320 && surface.h<=240 ? surface : r
    const style=secondaryAnnotation(annotation) || pointer==='hit'?' class="vd-hit"':''
    // 复查时同类小控件外观可能完全相同，带上相邻文字和该处的路径，便于分辨。
    const route=showPathBelow && path ? '<code>'+escape(path)+'</code>' : ''
    const bounds=binding ?? around(focus,p,(step || showPathBelow) && !pointer ? 390 : 160)
    return `<details${style}><summary aria-label="查看${label}，${escape(f.message)}">查看${label}</summary>${picture(label,bounds,'<use href="#'+prefix+'vd-'+(previous?'before':'after')+'"/>'+rect(r))}${route}</details>`
  }).join('')
  const examples = f.options ? `<dl aria-label="变化的选项">${optionExamples(f.options).map(e=>
    `<div><dt>${escape(e.label)}</dt><dd>${escape(e.where)}</dd></div>`).join('')}</dl>
    <small>序号按选项在网页中的顺序计算，包含隐藏和禁用项。</small>` : ''
  const hint=f.testHint ? `<span class="vd-test"><strong>复查方法</strong>${escape(f.testHint)}</span>` : ''
  const text=showPathBelow ? f.message : findingText(f,false)
  return `<li>${f.level==='fail'?'不通过':'待确认'} · ${escape(text)}${hint}${examples}${crops}</li>`
}

const labels={pass:'通过',fail:'不通过',manual:'需要人看'}

// 复查已在分组里列出所有位置，常规提示只放摘要，避免重复嵌入每一处的视图。
function reportItems(report:Report) {
  return report.review ? report.findings : report.visual?.findings ?? report.findings
}

// 离线还原采集到的路径。只投影步数、状态、结构路径和已分享截图中的位置，
// 不引用用户在单页工具中勾选的局部焦点特写。两个顺序各用一个 tbody，读屏顺序也随之切换。
function keyboardTable(walk:KeyboardReport,v:VisualDiff,prefix:string) {
  const {rows,beforeComplete,afterComplete}=walk
  if (!rows.length) return '<p class="vd-empty">两份网页均未找到 Tab 焦点。</p>'
  const count=(key:'before'|'after',complete:boolean)=>rows.filter(r=>r[key]).length+' 处'+(complete?'':'（部分）')
  const partial=beforeComplete && afterComplete ? '' :
    '<p class="walk-limit">只检查了部分路径。'+escape(walk.coverage?.note ?? '未采集到的控件仍可能在剩余步骤中。')+'</p>'
  const states={changed:'画面有变化',unchanged:'画面无变化',manual:'请手动查看',obscured:'可能被遮挡'}
  const kinds=new Map(Object.entries({a:'链接',button:'按钮',input:'输入控件',select:'选择框',textarea:'文本框',summary:'折叠标题'}))
  const cell=(row:KeyboardReport['rows'][number],side:'before'|'after')=>{
    const step=row[side], old=side==='before'
    const warning=old ? '' : row.issues.map(rule=>escape(ruleLabel(rule))).join(' · ')
    const sideLabel='<span class="walk-side" aria-hidden="true">'+(old?'改前':'改后')+'</span>'
    if (!step) {
      const complete=old?beforeComplete:afterComplete
      const note=complete?'路径中未找到':'未采集到'
      return warning ? '<td class="walk-alert">'+sideLabel+'<strong>已移出路径</strong></td>' : '<td>'+sideLabel+note+'</td>'
    }
    const name=step.step ? 'Tab '+step.step : '初始焦点'
    const tag=step.path.split(' > ').at(-1)!.split(':')[0]
    const kind=kinds.get(tag) ?? ''
    const page=v[side], box=step.box
    let view='<small>截图中未标出</small>'
    if (box && [box.x,box.y,box.w,box.h].every(n=>Number.isFinite(n)&&n>=0&&n<=100) && box.w && box.h) {
      const r={x:box.x*page.width/100,y:box.y*page.height/100,w:box.w*page.width/100,h:box.h*page.height/100}
      const label=(old?'改前':'改后')+' '+name+' '+kind+'的位置'
      view=picture(label,around(r,page,390),'<use href="#'+prefix+'vd-'+side+'"/>'+rect(r))
    }
    return `<td${warning?' class="walk-alert"':''}><div>${sideLabel}<kbd>${escape(name)}</kbd> ${kind}</div>
      <small>${escape(states[step.status])}</small><div class="walk-shot">${view}</div>
      ${warning?'<strong>'+warning+'</strong>':''}<code>${escape(step.path)}</code></td>`
  }
  const entries=rows.map(r=>({step:r.after?.step ?? Infinity,
    html:'<tr'+(r.issues.length?' class="walk-issue"':'')+'>'+cell(r,'before')+cell(r,'after')+'</tr>'}))
  const byAfter=[...entries].sort((a,b)=>a.step-b.step)
  const reorder=byAfter.some((entry,i)=>entry!==entries[i])
  const sort=reorder ? `<div role="radiogroup" aria-label="Tab 路径排序">
    <label><input type="radio" name="${prefix}walk-order" value="before" checked><span>按改前顺序</span></label>
    <label><input type="radio" name="${prefix}walk-order" value="after"><span>按改后顺序</span></label></div>` : ''
  const risks=rows.filter(r=>r.issues.length).length
  const shots=rows.some(r=>r.before?.box || r.after?.box)
  const option=(key:string,label:string)=>'<label><input type="checkbox" class="walk-'+key+'"> '+label+'</label>'
  const body=(list:typeof entries,order:string)=>'<tbody class="walk-'+order+'">'+list.map(e=>e.html).join('')+'</tbody>'
  return `<details class="vd-walk"><summary><b>Tab 路径</b><span>改前 ${count('before',beforeComplete)} → 改后 ${count('after',afterComplete)}</span></summary>
    ${partial}<div class="walk-tools">${sort}
      ${risks && risks<rows.length ? option('filter','只看提醒') : ''}
      ${shots?option('images','显示截图位置'):''}${option('paths','显示元素路径')}</div>
    <p class="walk-note">${reorder?'另一版未匹配的步骤列在末尾。':''}画面变化仍需人工确认。${shots?'位置框标在按键前的截图上。':'当前截图中没有可标出的位置。'}</p>
    <table aria-label="改动前后的键盘路径"><thead><tr><th scope="col">改动前</th><th scope="col">改动后</th></tr></thead>
      ${body(entries,'before')}${reorder?body(byAfter,'after'):''}</table></details>`
}

function pageBody(report:Report,prefix='',size='') {
  const v=report.visual
  if (!v) throw new Error('未生成带图对照')
  const items=reportItems(report)
  const first=items.find(f=>f.level==='fail') ?? items[0]
  const summary=first ? `<p class="reason">${escape(first.message)}</p>` : ''
  const jump=first ? `<a href="#${prefix}findings">查看检查提示 ↓</a>` : ''
  return `<div class="result"><h2>${size && escape(size.replace('x','×'))+' · '}${labels[report.verdict]}</h2>${jump}</div>${summary}
    <small>截图可能包含私密内容，分享前请核对。</small>
    ${report.keyboard?keyboardTable(report.keyboard,v,prefix):''}
    <div class="fileView">${viewer(v,prefix)}</div>
    ${items.length?`<h2 id="${prefix}findings" tabindex="-1">检查提示</h2><ol class="vd-findings">${items.map(f=>finding(f,v,prefix)).join('')}</ol>`:''}`
}

// 网页和下载报告按宽度浏览，命令行仍保留用户指定的顺序。
export function comparisonView(set:ComparisonSet) {
  const paired=set.colorScheme==='both'
  const results = [...set.results].sort(byViewport).map(r=>({...r,caption:sampleName(paired?r:{size:r.size})}))
  const positions=new Map(results.map((r,i)=>[sampleKey(paired?r:{size:r.size}),i]))
  const selected = results.findIndex(r => r.verdict === set.verdict)
  const counts = (['fail','manual','pass'] as const).flatMap(verdict => {
    const count = results.filter(r => r.verdict===verdict).length
    return count ? [count+' 个'+labels[verdict]] : []
  })
  const groups=groupFindings(results).map(group=>{
    const sizes=group.matches.map(sampleName).join('、')
    const status=(['fail','warn'] as const).flatMap(level=>{
      const list=group.matches.filter(m=>m.level===level).map(sampleName)
      return list.length ? [(level==='fail'?'不通过':'需确认')+' '+list.join('、')] : []
    })
    const description=status.length===1 ? (group.level==='fail'?'不通过':'需确认') : status.join('，')
    const matches=group.matches.map(m=>({...m,position:positions.get(sampleKey(m))!}))
    return {...group,matches,sizes,description}
  })
  const scope=paired ? results.length/2+' 个尺寸 × 2 种配色' : results.length+' 个尺寸'
  const summaryDelta=set.delta && deltaView(set.delta)
  const delta=summaryDelta && {...summaryDelta,rows:summaryDelta.rows.map(row=>({
    ...row,items:row.items.map(item=>({...item,position:positions.get(sampleKey(item))!}))
  }))}
  return {results,selected,groups,paired,delta,summary:scope+' · '+counts.join('，')}
}

// 按问题展开时只引用已有截图，不复制图片，也不改变下方所选尺寸。
function issueIndex({results,groups,paired}:ReturnType<typeof comparisonView>) {
  if (results.length<2 || !groups.length) return ''
  const ticks=results.map(r=>{
    const [width,height]=r.size.split('x')
    return `<span>${escape(width)}<small>×${escape(height)}</small>${paired?`<small>${schemeName(r.colorScheme!)}</small>`:''}</span>`
  }).join('')
  const rows=groups.map(group=>{
    const at=new Map(group.matches.map(m=>[m.position,m]))
    const cells=results.map(({caption},i)=>`<i class="${at.get(i)?.level ?? ''}" title="${escape(caption)}"></i>`).join('')
    const samples=results.map((r,i)=>{
      const m=at.get(i)
      if (!m) return ''
      const items=m.indexes.map(j=>finding(reportItems(r)[j]!,r.visual!,'s'+i+'-')).join('')
      return `<div class="issue-sample"><strong class="issue-size">${escape(r.caption)}</strong><ol class="vd-findings">${items}</ol></div>`
    }).join('')
    return `<details class="issue-row"><summary><span>${escape(group.label)}</span>
      <span class="issue-track" aria-hidden="true">${cells}</span><span>${group.matches.length} ${paired?'项':'个尺寸'}</span>
      <small>${escape(group.sizes)}<span>，${escape(group.description)}</span></small></summary>${samples}</details>`
  }).join('')
  return `<details class="issue-index"><summary>按问题查看<span>${groups.length} 类</span></summary>
    <div class="issue-key">${paired?'每个尺寸两格，左浅右深':'每格代表一个实测尺寸，从窄到宽'}<span>不通过</span><span>需确认</span></div>
    <div class="issue-axis" aria-hidden="true">检查项<div>${ticks}</div><span>${paired?'涉及项数':'涉及尺寸'}</span></div>${rows}</details>`
}

function recheckView({delta,results}:ReturnType<typeof comparisonView>) {
  if (!delta) return ''
  const {title,note,rows,extra}=delta
  const details=rows.map(({kind,label,count,items})=>{
    const n=`<span>${label}</span><strong>${count}</strong>`
    if (!count) return `<div>${n}</div>`
    const list=items.map(item=>{
      const row=results[item.position]!
      const examples=kind==='absent'?undefined:row.review?.[kind]
      const action=kind==='added'?'查看新增详情':'查看仍检出的详情'
      const proof=examples?.length ? `<details class="delta-proof"><summary aria-label="${action}，${escape(item.label)}">${action}</summary>
        <ol class="vd-findings">${examples.map(f=>finding(f,row.visual!,'s'+item.position+'-',true)).join('')}</ol></details>` : ''
      return `<li><b>${escape(item.label)}</b>${escape(item.text)}${proof}</li>`
    }).join('')
    return `<details class="${kind}" open><summary>${n}</summary><ul>${list}</ul></details>`
  }).join('')
  return `<div class="check-delta"><strong>${title}</strong><p>${escape(note)}</p>${details}
    ${extra.length?`<p>新补查的尺寸单独查看　${escape(extra.map(s=>s.replace('x','×')).join('、'))}</p>`:''}</div>`
}

function sections(set:ComparisonSet) {
  const view=comparisonView(set)
  const {results,selected,summary,paired}=view
  if (results.length===1) {
    const one=results[0]!
    return `<div class="vd-batch">${set.note?`<small>${escape(set.note)}</small>`:''}
      ${recheckView(view)}
      <section>${pageBody(one,'s0-',one.caption)}</section></div>`
  }
  const widest=Math.max(...results.map(r=>parseInt(r.size,10)))
  const buttons=results.map((r,i)=>{
    const label=paired ? schemeName(r.colorScheme!) : escape(r.caption)
    const name=paired ? ` aria-label="${escape(r.caption)} ${labels[r.verdict]}"` : ''
    const radio=`<label class="${r.verdict}" style="--ratio:${parseInt(r.size,10)/widest}"><input type="radio" name="viewport" value="${i}"${name} ${selected===i?'checked':''}><span>${label}<b>${labels[r.verdict]}</b></span></label>`
    if (!paired) return radio
    return i%2 ? radio+'</div>' : `<div class="scheme-pair"><strong>${escape(r.size.replace('x','×'))}</strong>`+radio
  }).join('')
  const show=results.map((_,i)=>`.vd-batch:has(.compare-widths input[value="${i}"]:checked) #page-${i}{display:block}`).join('')
  return `<style>.vd-batch section{display:none}${show}@media print{.vd-batch section{display:block;break-before:page}}</style>
    <div class="vd-batch"><h2>${summary}</h2>
    ${set.note?`<small>${escape(set.note)}</small>`:''}
    ${recheckView(view)}
    ${issueIndex(view)}
    <div class="compare-widths" role="radiogroup" aria-label="选择检查尺寸${paired?'和配色':''}">${buttons}</div>
    ${results.map((r,i)=>`<section id="page-${i}">${pageBody(r,'s'+i+'-',r.caption)}</section>`).join('')}</div>`
}

function recordDownload(report:Report|ComparisonSet,checklist:string) {
  const record=report.recheck
  if (!record) throw new Error('只有比较两个 HTML 文件时才能附带复查记录')
  const data=Buffer.from(JSON.stringify({recheck:record}))
  if (data.length>40e6) throw new Error('复查记录超过 40 MB，请改用 --json 单独保存')
  const sizes=new Set(record.rows.map(row=>row.size)).size
  const tabs=record.tabs?'最多检查 '+record.tabs+' 个焦点':'跳过键盘检查'
  return `<aside class="record"><div><strong>可直接导入这份报告复查</strong>
    <small>${sizes} 个尺寸 · ${schemeName(record.colorScheme ?? 'light')} · ${tabs}</small></div>
    <div class="downloads"><a download="glowui-recheck.json" href="data:application/json;base64,${data.toString('base64')}">下载复查记录</a>${checklist}</div></aside>`
}

export function visualReport(report:Report|ComparisonSet,embedRecheck=false) {
  const batch='results' in report
  const v=batch?report.results[0]?.visual:report.visual
  if (!v) throw new Error('未生成带图对照')
  const checklist='<a download="glowui-checklist.md" href="data:text/markdown;base64,'+Buffer.from(comparisonChecklist(report)).toString('base64')+'">下载检查清单</a>'
  const type = {html:'HTML',png:'PNG',uitree:'Roborazzi'}[v.kind]
  const title = type+' 文件对照'+(report.colorScheme ? ' · '+schemeName(report.colorScheme) : '')
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
    <meta name="viewport" content="width=device-width,initial-scale=1"><title>GlowUI · ${title}</title>
    <style>body{margin:0;background:#f4f5f3;color:#18241d;font:16px/1.65 "PingFang SC",sans-serif;overflow-wrap:anywhere}
    main{max-width:960px;margin:auto;padding:clamp(16px,4vw,48px)}h1{font-size:1rem}h2{font-size:1.5rem;margin:12px 0}ol{padding-left:1.6em}
    .record,.result{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:0 14px}
    .record{border-block:1px solid #849187;padding:10px 0;margin:16px 0;font-size:15px}
    .record small{display:block;font-size:14px;font-variant-numeric:tabular-nums}
    .record .downloads{display:flex;flex-wrap:wrap;gap:0 22px}
    .record a{padding:8px 0;color:inherit;text-underline-offset:4px}
    .vd-title{display:flex;flex-wrap:wrap;gap:4px 16px;align-items:center;justify-content:space-between}
    .vd-title a{color:inherit;text-underline-offset:4px;padding:6px 0;font-size:14px}
    @media print{.record,.vd-title a{display:none}}
    .result a{padding:8px 0;color:inherit;text-underline-offset:4px;font-size:15px}
    .reason{margin:0 0 12px;padding-left:12px;border-left:3px solid #b64c20}
    [id$=findings]{scroll-margin-top:16px}
    li{margin-bottom:12px}li svg{display:block;max-width:100%;max-height:45vh}summary{cursor:pointer}
    @media(prefers-color-scheme:dark){body{background:#16191b;color:#eceff0}.reason{border-color:#ffaf85}}</style>
    <style>${batch?readFileSync(new URL('./comparison-sizes.css',import.meta.url),'utf8'):''}</style>
    ${(batch?report.results:[report]).some(r=>r.keyboard)?'<style>'+readFileSync(new URL('./keyboard-report.css',import.meta.url),'utf8')+'</style>':''}
    <style id="vd-style">${readFileSync(new URL('./visual-report.css',import.meta.url),'utf8')}</style></head>
    <body><main><div class="vd-title"><h1>GlowUI　/　${title}</h1>${embedRecheck?'':checklist}</div>${embedRecheck?recordDownload(report,checklist):''}${batch?sections(report):pageBody(report)}
    </main></body></html>`
}

export function saveVisualReport(report:Report|ComparisonSet,output:string,embedRecheck=false) {
  if (!/\.html?$/i.test(output)) throw new Error('--visual 请指定新的 HTML 文件')
  const path = resolve(output)
  try { writeFileSync(path,visualReport(report,embedRecheck),{flag:'wx',mode:0o600}) }
  catch(e) {
    if ((e as NodeJS.ErrnoException).code==='EEXIST') throw new Error('对照报告文件已存在，请换个文件名')
    throw e
  }
  return path
}
