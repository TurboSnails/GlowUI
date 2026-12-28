// 只使用提交时保留的核对结果。导出不运行项目、不读取当前源码或设计稿。
import { sha256 } from './store.ts'
import { basename, join } from 'node:path'
import { locationLabels, type Finding, type IssueLocation } from './check.ts'
import { colorMath } from './color-math.ts'
import { evidenceDir, loadProject, projectDir, stale, type AppliedSize } from './project.ts'
import { readingEvidence, readingImage, readingKey } from './reading.ts'
import { readingLabel, type AppliedReading } from './recheck.ts'
import { escape } from './report-changes.ts'
import { reportHead, reportMedia, saveHtml } from './report-media.ts'

type Pic=ReturnType<ReturnType<typeof reportMedia>['image']>
type Row={
  page:string; title:string; hint?:string; state:0|1|2|3; shots:0|2|6
  pageIndex?:number; related?:boolean; reading?:boolean; render:()=>string
}
const verdict=['发现问题','未能核对','需确认','未见异常']
const {label:ratio}=colorMath()
const time=(date:string|number)=>new Date(date).toLocaleString('zh-CN',{hour12:false,timeZone:'UTC'})+' UTC'
const pathLabel=(path:string)=>path.split(/[?#]/)[0] || '/'
const paragraph=(text:unknown)=>`<p>${escape(text)}</p>`

function deliveryRows(id:string, images:boolean, commit?:string) {
  const project=loadProject(id), result=project.applied
  if (!result || !result.approvals || !result.evidence || !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(result.commit))
    throw new Error('缺少本次提交的核对记录，请先改到项目里')
  if (project.id!==id || stale(project) || (commit!==undefined && commit!==result.commit))
    throw new Error('提交或通过稿已变化，请刷新并核对当前版本')
  const dir=evidenceDir(project)
  const {image,position,figure}=reportMedia(images,'请减少选中项或关闭附图')
  const {imageHashes}=result
  const snapshot=(path?:string)=>{
    if (!path || !images) return
    const hash=imageHashes?.[basename(path)]
    if (imageHashes && !hash) return
    return image(path,hash)
  }
  const rows:Row[]=[]
  let place=0, missing=0
  const pair=(left:Pic,right:Pic,a='通过稿',b='实际页')=>{
    if (!images) return ''
    missing+=Number(!left)+Number(!right)
    return `<div class="shots">${figure(left,a)}${figure(right,b)}</div>`
  }
  const locate=(pic:Pic,p:IssueLocation,label:string)=>{
    const kind=p.annotation?locationLabels[p.annotation]:p.pointer?locationLabels[p.pointer]:''
    return position(pic,p,'place-'+place++,kind?'查看'+kind:label,kind)
  }
  function findings(items:Finding[],pic?:Pic,previous?:Pic,normal?:Pic,labels:string[]=[]) {
    if (!items.length) return ''
    return '<ol>'+items.map((f,i)=>{
      const links=f.locations?.map(p=>{
        const prior=p.source==='previous', original=p.source==='normal'
        const view=prior?previous:original?normal:pic
        const ref=normal && p.normalBox ? locate(normal,{path:p.path,box:p.normalBox},'查看原字号位置') : ''
        return ref+locate(p.neighbor ? undefined : view,p,prior?'查看改前位置':original?'查看原字号位置':'查看位置')
      }).join('') ?? ''
      const info=[labels[i],f.level==='fail'?'发现问题':'请复核',f.rule].filter(Boolean).join(' · ')
      return `<li><small>${escape(info)}</small>${escape(f.message)}${f.testHint?paragraph(f.testHint):''}${links}</li>`
    }).join('')+'</ol>'
  }
  function screen(page:string,title:string,data:Pick<AppliedSize,'pixels'|'diffs'> & Partial<AppliedSize>,before?:string,after?:string,related=false) {
    if (data.skipped) {
      rows.push({page,title,state:1,shots:0,render:()=>paragraph(data.skipped)})
      return
    }
    const {preview=[],accessibility=[],pixels,diffs}=data
    const state=accessibility.some(f=>f.level==='fail') || (related && diffs.length) ? 0 :
      !Number.isFinite(pixels) ? 1 : related || diffs.length || accessibility.length || preview.length || pixels>=0.001 ? 2 : 3
    const detail=Number.isFinite(pixels) ? '像素差异 '+(pixels>0 && pixels<0.0001?'不足 0.01':(pixels*100).toFixed(2))+'%' : '没有可靠的像素对照'
    const hint=diffs.length ? diffs.length+' 处差异' : accessibility.length ? accessibility.length+' 条检查提醒'
      : preview.length ? '通过稿已有提示' : state===2 ? detail : undefined
    rows.push({page,title,state,hint,related,shots:2,render:()=>{
      const left=snapshot(before),right=snapshot(after)
      return paragraph(detail)+diffs.map(paragraph).join('')+
        findings(accessibility,right,related?left:undefined)+
        (preview.length?'<h3>通过稿已有提示</h3>'+findings(preview,left):'')+
        (related?pair(left,right,'改前','改后'):pair(left,right))
    }})
  }
  function reading(page:string,folder:string,r:AppliedReading,key:string|null) {
    const title='阅读检查 · '+readingLabel(r)
    const modes=['normal','large','spacing'] as const
    const names=['原字号','字号 200%','加大间距']
    const valid=key===null || key===readingKey(r)
    const checks=r.colorChecks ?? []
    const modesToCheck=modes.map((mode,i)=>({
      mode,name:names[i],test:mode==='normal'?r.contrast:r.tests.find(t=>t.mode===mode)
    }))
    const concerns=modesToCheck.filter(({test})=>test?.findings.length).map(g=>g.name)
    if (checks.some(c=>c.status!=='match')) concerns.unshift('指定色')
    const state=!valid || modesToCheck.some(g=>!g.test?.comparison) ? 1 : concerns.length ? 2 : 3
    rows.push({page,title,state,hint:concerns.join('、'),shots:6,reading:true,render:renderReading})
    function renderReading() {
      const groups=modesToCheck.map(({mode,name,test})=>{
        let path:string|undefined
        if (images && valid) {
          try { path=readingEvidence(folder,mode,key,String(r.checkedAt)) }
          catch { /* 缺图或时间不匹配时继续保留文字，不能借用其他组。 */ }
        }
        const actual=image(path,r.imageHashes?.[mode])
        const design=images && valid && r.design?.images.includes(mode) ?
          image(readingImage(join(folder,'design',readingKey(r)),mode),r.design.imageHashes?.[mode]) : undefined
        return {test,actual,design,name}
      })
      let content=paragraph((r.design?'通过稿 '+time(r.design.checkedAt)+' · ':'')+'实际页 '+time(r.checkedAt))
      // 先收集后两种模式指向原字号的位置，再生成三组图片。
      const details=groups.map(({test,actual,design,name},i)=>{
        let html=`<h3>${name}</h3>`
        if (!test || !test.comparison || !valid) {
          html+=paragraph('缺少可靠对照，请人工确认。')
        }
        if (i===0) for (const c of checks) {
          const reason={match:'两边均采用指定色',different:'实际页与指定色不同',unknown:'指定色未能核对',content:'原位置内容待确认',
            design:'实际页采用指定色，与通过稿不同',contrast:'实际页对比度不足'}[c.status]
          const line=(title:string,row:typeof c.actual,pic:Pic)=>row ?
            paragraph(`${title} ${row.text} · 背景 ${row.background} · ${ratio(row.ratio)}（至少 ${row.minimum}:1）`)+locate(pic,row,'查看'+title+'位置') :
            paragraph(title+'未能测量')
          html+=`<div class="cmd"><strong class="v${c.status==='match'?3:2}">${escape(reason)} · 指定 ${escape(c.requested)}</strong>${line('通过稿',c.design,design)}${line('实际页',c.actual,actual)}</div>`
        }
        if (!test) return html
        const labels=test.comparison?.matches.map(m=>({actual:'仅实际页',same:'通过稿也有',uncertain:'位置待确认',
          worse:'比通过稿加重，原为 '+m.before,less:'比通过稿减轻，原为 '+m.before}[m.state]))
        if (test.findings.length) {
          html+=findings(test.findings,actual,undefined,groups[0].actual,labels)
        } else if (test.comparison) html+=paragraph(i===0?'实际页原字号下未检出对比度提醒。':name+'后未检出新增问题。')
        if (test.comparison?.absent.length) html+=paragraph('仅通过稿检出 · '+test.comparison.absent.join('、'))
        return html
      })
      groups.forEach(({actual,design},i)=>{content+=details[i]+pair(design,actual)})
      return content
    }
  }

  for (const [i,p] of result.pages.entries()) {
    const start=rows.length
    const x=project.pages.find(item=>item.path===p.path)
    if (!x || !/^[a-z0-9][a-z0-9_-]{0,63}$/i.test(x.case) || result.approvals[x.case]!==x.approved)
      throw new Error('页面和提交记录不匹配，请重新核对')
    const page=(i+1)+' · '+pathLabel(p.path), prefix=join(dir,x.case)
    const v=result.viewport
    screen(page,v?`主尺寸 · ${v.width}×${v.height} ${v.dark?'深色':'浅色'}`:'主尺寸',p,
      prefix+'.expected.png',prefix+'.applied.png')
    for (const s of p.sizes ?? []) {
      const file=!s.skipped && /^\d+x\d+(-dark)?$/.test(s.size) ? prefix+'.'+s.size : undefined
      screen(page,'换尺寸 · '+s.size.replace('x','×').replace('-dark',' 深色'),s,
        file && file+'.expected.png',file && file+'.actual.png')
    }
    const folder=prefix+'.reading'
    if (p.reading) reading(page,folder,p.reading,null)
    for (const r of p.readingHistory ?? []) reading(page,folder,r.report,r.key)
    if (p.readingError) rows.push({page,title:'阅读检查未完成',state:1,shots:0,render:()=>paragraph(p.readingError)})
    for (const row of rows.slice(start)) row.pageIndex=i
  }
  for (const [i,p] of (result.others ?? []).entries()) {
    screen(pathLabel(p.path),'关联页面',{...p,diffs:p.broken},join(dir,`other-${i}.before.png`),
      join(dir,`other-${i}.after.png`),true)
  }
  const shared=result.shared
  if (shared?.length) rows.push({page:'共用文件',title:'其他应用可能受影响',state:2,shots:0,render:()=>shared.map(f=>`<code>${escape(f)}</code>`).join('')})
  rows.sort((a,b)=>a.state-b.state)
  // 绑定项目和本次核对记录，避免旧清单里的编号误选新页面。
  const version=sha256(JSON.stringify([id,result.commit,result.evidence,result.pages,result.others,result.shared,result.viewport]))
  const items=rows.map(({page,title,hint,state,shots},i)=>({
    key:sha256(version+'-'+i).slice(0,12),page,title,hint,shots,review:state!==3,verdict:verdict[state]
  }))
  return {result,rows,items,missing:()=>missing}
}

export function listDeliveryItems(id:string,commit?:string) {
  return deliveryRows(id,false,commit).items
}

export function saveDeliveryReport(id:string, images=false, commit?:string, selection?:unknown) {
  const plan=deliveryRows(id,images,commit)
  const {result,items}=plan
  let selected=items
  if (selection==='review') {
    selected=items.filter(item=>item.review)
    if (!selected.length) throw new Error('本次没有需要复核的项目')
  } else if (selection!==undefined) {
    if (!Array.isArray(selection) || !selection.length) throw new Error('请至少选择一项核对记录')
    const keys=new Set(selection)
    selected=items.filter(item=>keys.has(item.key))
    if (selected.length!==selection.length) throw new Error('选择有重复或已失效，请重新查看核对清单')
  }
  const partial=selected.length!==items.length
  const keys=new Set(selected.map(item=>item.key))
  // 先缩小范围，再读取截图、登记定位点和生成正文。
  const rows=plan.rows.filter((_,i)=>keys.has(items[i].key)).map(row=>({...row,content:row.render()}))
  const missing=plan.missing()
  const pages=new Set(rows.flatMap(row=>row.pageIndex===undefined?[]:[row.pageIndex]))
  const relatedCount=rows.filter(row=>row.related).length
  const readingCount=rows.filter(row=>row.reading).length
  const status=(row:Row)=>`<strong class="v${row.state}">${verdict[row.state]}</strong>`
  const total=rows.filter(r=>r.state!==3).length
  const html=reportHead('源码交付核对 · '+id)+`
    <header><div class="bar"><b>GlowUI　/　源码交付核对</b><span>${images?'附可用截图':'纯文字版'}</span></div>
      <h1>${escape(id)}</h1>
      <p>${escape(result.branch)} · ${escape(time(result.at))} · ${result.files.length} 个文件</p>
      <code>${escape(result.commit)}</code>
      ${partial?paragraph('节选 · 仅包含 '+rows.length+' / '+items.length+' 项，以下统计仅限所选范围。'):''}
      <b>${pages.size} 个页面${relatedCount?' · '+relatedCount+' 个关联页面':''} · ${readingCount} 组阅读检查 · ${total} 项需要复核</b>
    </header>
    ${result.pages.some((p,i)=>pages.has(i) && p.latestReadingOnly)?paragraph('本次只复查了各页最新一组阅读设置，未核对更早的组。'):''}
    ${missing?paragraph(missing+' 张截图缺失或无法核实，已保留文字结果。'):''}
    <p>记录只对应上方提交。目录按复核优先级排列，关联页面与改前画面对照，其余页面与通过稿对照。自动检查可能遗漏问题，分享前请检查敏感信息。</p>
    <nav aria-label="核对目录">${rows.map((row,i)=>`<a href="#item-${i}">${status(row)}<span>${escape(row.page)}</span><span>${escape(row.title)}${row.hint?`<small>${escape(row.hint)}</small>`:''}</span></a>`).join('')}</nav>
    ${rows.map((row,i)=>`<section id="item-${i}" tabindex="-1"><div class="bar">${status(row)}<span>${escape(row.page)}</span><a href="#top">回到目录 ↑</a></div>
      <h2>${escape(row.title)}</h2>${row.content}</section>`).join('')}
    </main></body></html>`
  const scope=partial?'-selection-'+sha256([...keys].join(',')).slice(0,12):''
  return saveHtml(join(projectDir(id),'delivery-'+result.commit+scope+(images?'-images':'')+'.html'),html)
}
