import type { Finding } from './check.ts'
import type { DesignAudit } from './design-audit.ts'
import type { ReadingReport } from './reading.ts'
import type { Run } from './store.ts'

// 只向界面传同一页内部的分组编号，不传原图摘要。初稿共用同一份需求。
export function variantBasis() {
  const groups=new Map<string,number>()
  return (r:Run) => {
    if (r.kind==='design') return 'design'
    if (!r.baselineSha || r.kind==='rebuild') return
    if (!groups.has(r.baselineSha)) groups.set(r.baselineSha,groups.size)
    return (r.mode==='html'?'html':'patch')+'-'+groups.get(r.baselineSha)
  }
}

type Alert=Pick<Finding,'rule'|'level'|'message'>
export type Variant={
  id:string; name:string; status:Run['status']; basis?:string; screen:number; recent?:boolean
  designSha?:string|null; designAudit?:DesignAudit; findings:Alert[]
  fit?:Run['fit']; fits?:{key:string;shots:boolean;screen?:number;findings:Alert[];designAudit?:DesignAudit}[]
  reading?:ReadingReport; history?:{key:string;report:ReadingReport}[]
  recheck?:{error?:string;total:number;covered:number;colorAlerts?:number}
}
type Shot={size?:string;mode?:string;record?:string;t?:number;width?:number}
type Example={text:string; key?:string; size?:string; scope?:string; locations?:DesignAudit['rows'][number]['locations']}
type Cell={summary:string; examples:Example[]; shot?:Shot; metrics:Map<string,number>; detail?:Map<string,string>; labels?:Map<string,number>; total?:number; blocked?:boolean; uncertain?:boolean}

// 浏览器与测试共用。不同条件、不同类别各自比较，不能拿一个宽度的改善抵消另一处退步。
export function compareVariants(a:Variant,b:Variant,design?:string|null) {
  const reasons=new Set<string>()
  if (!a.basis || !b.basis) reasons.add('缺少原稿记录，无法确定比较起点。')
  else if (a.basis!==b.basis || a.screen!==b.screen) reasons.add('原稿、屏次或出稿方式不同。')
  if (a.recent===false || b.recent===false) reasons.add('包含更改项目要求前的方案。')
  if (a.designSha!==b.designSha || (design!==undefined && a.designSha!==design))
    reasons.add('设计规范版本不一致，请用同一份现行规范出稿。')
  if ([a,b].some(r=>r.recheck && (r.recheck.error || r.recheck.covered<r.recheck.total)))
    reasons.add('还有未完成的复查，请先补查。')
  if ([a,b].some(r=>r.recheck?.colorAlerts)) reasons.add('指定文字色仍需人工确认。')
  const canFill=!reasons.size
  const fitScopes=new Map<string,string>()
  const differentScreens=new Set<string>()
  function checks(items:Alert[],shot?:Shot):Cell {
    const metrics=new Map<string,number>()
    const uncertain=items.some(f=>['no-text','unstable_page','too-wide','contrast-review'].includes(f.rule))
    const detail=new Map<string,string>()
    for (const f of items) {
      const level=f.level==='fail'?2:1
      if (level<=(metrics.get(f.rule) ?? 0)) continue
      metrics.set(f.rule,level)
      detail.set(f.rule,f.message.length>42?f.message.slice(0,42)+'…':f.message)
    }
    const fails=[...metrics.values()].filter(n=>n===2).length
    const warnings=metrics.size-fails
    const summary=uncertain ? '无法判断' : [fails && fails+' 类不通过',warnings && warnings+' 类需留意'].filter(Boolean).join('，') || '未发现问题'
    return {summary,examples:items.map(f=>({text:f.message})),metrics,detail,shot,uncertain,blocked:fails>0}
  }
  function collect(r:Variant) {
    const cells=new Map<string,Cell>()
    function audit(scope:string,d?:DesignAudit,size?:string,hasShot=true) {
      if (!d && !r.designSha) return
      const total=d && d.review+d.unknown+d.match
      const summary=total ? d!.review+' 项待核对 / 共 '+total+' 项'+(d!.unknown?'，'+d!.unknown+' 项未知':'') : '无可核对项'
      const rows=(d?.rows ?? []).filter(x=>x.status!=='match')
      const examples:Example[]=[]
      if (d?.note) examples.push({text:d.note})
      // 验收记录每类只展示前 12 组。明细不全时只用已保存的完整总数。
      const labels=new Map<string,number>()
      for (const x of rows) {
        const key=(x.status==='review'?'待核对':'未知')+'（'+x.label+'）'
        labels.set(key,(labels.get(key) ?? 0)+x.count)
        examples.push({key,size,scope:scope.trim(),locations:hasShot?x.locations:undefined,
          text:x.label+' · 实测 '+x.actual+'，预期 '+x.expected+'（'+x.count+' 处）'})
      }
      const complete=d && rows.reduce((n,x)=>n+x.count,0)===d.review+d.unknown
      cells.set(scope+'规范',{summary,examples,total,labels:complete?labels:undefined,uncertain:!total || !!d?.note,
        metrics:new Map([['待核对',d?.review ?? 0],['未知',d?.unknown ?? 0]])})
    }
    const main=checks(r.findings,{})
    if (r.status!=='candidate') {
      main.blocked=true
      main.summary='未通过主画面检查'
    }
    cells.set('主画面',main)
    audit('主画面',r.designAudit)
    const sizes=r.fits ?? r.fit?.map(x=>({key:x.size,shots:x.shot,screen:x.screen,findings:x.findings,designAudit:x.designAudit})) ?? []
    for (const x of sizes) {
      const scope=x.key.replace('x','×').replace('-dark',' 深色')+((x.screen ?? 1)>1?' 第'+x.screen+'屏':'')
      const previous=fitScopes.get(x.key)
      if (previous && previous!==scope) {
        differentScreens.add(previous)
        differentScreens.add(scope)
        reasons.add(x.key.replace('x','×').replace('-dark',' 深色')+' 布局记录来自不同屏次，请手动核对两版画面。')
      }
      fitScopes.set(x.key,scope)
      const item=checks(x.findings,x.shots ? {size:x.key,width:parseInt(x.key,10)} : undefined)
      if (!x.shots) { item.uncertain=true; item.summary='缺少截图' }
      cells.set(scope,item)
      audit(scope+' ',x.designAudit,x.key,!!x.shots)
    }
    function reading(report:ReadingReport,record?:string) {
      const scope=report.width+'×'+report.height+(report.dark?' 深色':' 浅色')+' 第'+report.screen+'屏 · '
      const add=(mode:string,name:string,items?:Alert[])=>{
        cells.set(scope+name,items ? checks(items,{mode,record,t:report.checkedAt,width:report.width})
          : {summary:'未检查',examples:[],metrics:new Map(),uncertain:true})
      }
      add('normal','文字对比度',report.contrast?.findings)
      add('large','字号 200%',report.tests.find(t=>t.mode==='large')?.findings)
      add('spacing','加大间距',report.tests.find(t=>t.mode==='spacing')?.findings)
    }
    if (r.reading) reading(r.reading)
    for (const h of r.history ?? []) reading(h.report,h.key)
    return cells
  }
  const left=collect(a),right=collect(b)
  const better=[new Set<string>(),new Set<string>()]
  const evidence:{text:string;example?:Example}[][]=[[],[]]
  const rows=[...new Set([...left.keys(),...right.keys()])].map(scope=>{
    const x=left.get(scope),y=right.get(scope)
    if (!x || !y) {
      if (!differentScreens.has(scope.replace(/ 规范$/,''))) reasons.add('检查范围不同，请补齐表中未检查的项目。')
    }
    else if (x.uncertain || y.uncertain) reasons.add('有项目无法判断，请核对记录或重新检查。')
    else if (x.total!==y.total) reasons.add('规范验收的项目数不同，不能直接比较偏差数。')
    else {
      const [lset,rset]=x.labels && y.labels ? [x.labels,y.labels] : [x.metrics,y.metrics]
      for (const key of new Set([...lset.keys(),...rset.keys()])) {
        const l=lset.get(key) ?? 0, r=rset.get(key) ?? 0
        if (l===r) continue
        const i=l<r?0:1
        better[i].add(scope)
        if (x.total!==undefined) {
          // 只有完整的逐属性统计才能把推荐理由关联到另一版的具体示例。
          const example=(i===0?y:x).examples.find(e=>e.key===key && e.locations?.some(p=>p.box))
          evidence[i].push({text:scope+'少 '+Math.abs(l-r)+' 项'+key,example})
        }
        else {
          const example=(i===0?y:x).detail?.get(key)
          evidence[i].push({text:scope+(Math.min(l,r)>0?'仅提醒，另一版未通过':'未检出另一版的提示')+'（'+example+'）'})
        }
      }
    }
    return {scope,cells:[x,y]}
  })
  const blocked=[left,right].map(list=>[...list.values()].some(x=>x.blocked))
  const ahead=better.map(s=>[...s])
  let choice:number|undefined
  let title:string
  if (reasons.size) title='暂不推荐'
  else if (blocked.every(Boolean)) title='两版都有未通过的检查'
  else if (better.every(s=>s.size)) title='两版各有取舍'
  else if (!better.some(s=>s.size)) title='按现有指标未分出优劣'
  else {
    const i=better[0].size ? 0 : 1
    if (blocked[i]) title='仍有未通过的检查'
    else {
      choice=i
      const name=[a,b][i].name
      title='建议先看'+(name.length>42?name.slice(0,42)+'…':name)
    }
  }
  return {choice,title,canFill,reasons:[...reasons],rows,ahead,blocked,evidence}
}

export type VariantGap = {
  key:string; run:string; source:string; kind:'fit'|'reading'; label:string
  width:number; height:number; screen:number; dark:boolean
}

// 同一组阅读设置一次生成三张图。已存在的记录哪怕不完整也不能当作空白覆盖。
export function variantGaps(a:Variant,b:Variant) {
  const missing:VariantGap[]=[]
  const sizes=(r:Variant)=>r.fits ?? r.fit?.map(x=>({key:x.size,screen:x.screen,shots:x.shot,findings:x.findings})) ?? []
  const readings=(r:Variant)=>[...(r.history ?? []).map(x=>x.report),...(r.reading?[r.reading]:[])]
  const keyOf=(r:ReadingReport)=>r.width+'x'+r.height+(r.dark?'-dark':'-light')+'-p'+r.screen
  function gaps(target:Variant,source:Variant) {
    const seen=new Set(sizes(target).map(x=>x.key))
    const read=new Set(readings(target).map(keyOf))
    function add(kind:VariantGap['kind'],width:number,height:number,dark:boolean,screen:number) {
      if (![width,height,screen].every(n=>Number.isSafeInteger(n) && n>0) || width>8192 || height>8192 || screen>10000 || typeof dark!=='boolean') return
      const key=[target.id,kind,width,height,Number(dark),screen].join('/')
      const label=(kind==='fit'?'布局 ':'阅读 ')+width+'×'+height+(dark?' 深色':' 浅色')+' 第'+screen+'屏'
      missing.push({key,run:target.id,source:source.id,kind,width,height,dark,screen,label})
    }
    for (const f of sizes(source)) {
      const match=/^([1-9]\d{0,3})x([1-9]\d{0,3})(-dark)?$/.exec(f.key)
      if (!match || seen.has(f.key) || !f.shots || f.findings.some(x=>x.rule==='unstable_page' || x.rule==='too-wide')) continue
      seen.add(f.key)
      add('fit',Number(match[1]),Number(match[2]),!!match[3],f.screen ?? 1)
    }
    for (const r of readings(source).sort((a,b)=>a.checkedAt-b.checkedAt)) {
      const key=keyOf(r)
      if (read.has(key) || !r.contrast || !['large','spacing'].every(mode=>r.tests.some(t=>t.mode===mode))) continue
      read.add(key)
      add('reading',r.width,r.height,r.dark,r.screen)
    }
  }
  gaps(a,b)
  gaps(b,a)
  return missing
}

// 只接受界面已展示的缺项。真正的尺寸、配色、屏次全部由服务端当前记录推导。
export function variantPlan(runs:Variant[],design:string|null|undefined,body:{runs?:unknown;keys?:unknown},resume=false) {
  if (!Array.isArray(body.runs) || body.runs.length!==2 || body.runs[0]===body.runs[1]) throw new Error('请选择本页两个不同的方案')
  const [a,b]=body.runs.map(id=>runs.find(r=>r.id===id && r.status!=='failed'))
  if (!a || !b || !compareVariants(a,b,design).canFill) throw new Error('请选择本页可对照的两个方案')
  const plan=variantGaps(a,b)
  const keys=body.keys
  if (!plan.length || !Array.isArray(keys) || (resume ? plan.some(x=>!keys.includes(x.key)) : JSON.stringify(keys)!==JSON.stringify(plan.map(x=>x.key))))
    throw new Error('检查范围已变化，请重新对照方案')
  return plan
}
