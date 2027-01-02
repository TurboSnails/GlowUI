import { auditDesign, blockedButtonPairs, eligibleInk, inkBackground, jointGaps, lockedButtonChoice, nearbyColors, recommendInk, type AuditTargets, type DesignAudit, type InkBackground } from './design-audit.ts'
import { hex } from './designmd.ts'
import { check, contrast, minimumContrast, onScreen, shiftWarning, type Finding } from './check.ts'
import { colorMath } from './color-math.ts'
import { clippedGapAxis, clippedTargets, gapKey, mergeGapHints, targetCrowding, type ButtonTargets, type GapHints, type TargetTrace } from './target-spacing.ts'
import type { Measurement, Node } from './measure.ts'
import { currentValue, DIRECTIONS, RADIUS_PROPERTIES, resolveChanges, type Change, type ResolvedChange, type ThemeColors } from './patch.ts'

// 仅按规范修正时允许精确到单角，沿用整体圆角的调幅，不扩大模型的可写范围。
const overall=DIRECTIONS.find(d=>d.id==='overall')!
const direction={...overall,properties:[...overall.properties,...RADIUS_PROPERTIES],
  maxDelta:{...overall.maxDelta,...Object.fromEntries(RADIUS_PROPERTIES.map(k=>[k,overall.maxDelta['border-radius']]))}}

export type DesignPick = { index: number; value: string; themes?: ThemeColors; buttonScope?:string; buttonSubset?:string; buttonLocked?:string; buttonGap?:string }
export const pickLimit=12

// 联动建议只在对应的排列间距一起提交时有效，调整范围必须匹配服务端计划。
function buttonPlan(report:DesignAudit,row:DesignAudit['rows'][number],picks:DesignPick[],locked?:string,gap?:string,subset?:string) {
  if (gap===undefined) {
    if (locked) return lockedButtonChoice(row,locked)
    return row.buttonAlternates?.find(p=>p.slots.join(',')===subset) ?? row.buttonAlternative
  }
  const owner=row.buttonFor===undefined?undefined:report.rows[row.buttonFor]
  if (!owner?.gapRisk || typeof gap!=='string' || !jointGaps(owner,row).includes(gap) ||
      !picks.some(p=>p?.index===row.buttonFor && p.value===gap))
    throw new Error('联动的排列间距已变化，请重新试算按钮内边距')
  return locked?lockedButtonChoice(row,locked,owner,gap):row.jointAlternatives?.[gap]
}

// 外部只能选择已有行和目标值，不能提交选择器、样式名或新样式。
export function designPicks(report: DesignAudit | undefined, input: unknown): DesignPick[] {
  if (!report || !Array.isArray(input) || !input.length || input.length > pickLimit) throw new Error('请勾选需要修正的偏差')
  const seen = new Set<number>()
  return input.map(item => {
    const index = item?.index, value = item?.value
    const row = Number.isSafeInteger(index) && report.rows[index]
    const button=row && row.buttonFor!==undefined && report.rows[row.buttonFor]?.gapRisk
    if (!row || (row.status !== 'review' && !(row.status==='match' && (row.retryGap || (row.gapRisk || button) && row.gapProbe))) || seen.has(index)) throw new Error('请选择不同的待核对项')
    // 旧报告未保存选项。正式打补丁前还会按当前实测值核对完整的规则。
    if (typeof value !== 'string' || !(row.choices ?? row.expected.split('、')).includes(value)) throw new Error('请选择规范中列出的目标值')
    const buttonScope=row.buttonSlots?.join(',')
    if (item.buttonScope!==buttonScope) throw new Error('需调整的按钮已变化，请重新选择并试算')
    const {buttonSubset,buttonLocked,buttonGap}=item
    if (buttonGap!==undefined && !buttonSubset) throw new Error('联动的按钮范围已变化，请重新试算')
    if (buttonLocked!==undefined && (typeof buttonLocked!=='string' || !buttonLocked || !buttonSubset))
      throw new Error('锁定的按钮已变化，请重新试算')
    const plan=buttonPlan(report,row,input,buttonLocked,buttonGap,buttonSubset)
    if (buttonSubset!==undefined && (!plan || (!buttonScope && !buttonLocked) ||
        plan.slots.join(',')!==buttonSubset || value!==plan.value))
      throw new Error('需调整的按钮已变化，请重新选择并试算')
    seen.add(index)
    if (item.themes!==undefined) {
      const {light,dark,source}=item.themes ?? {}
      if (source!==report.pageTheme?.source) throw new Error('分主题修正方式与页面不符')
      if (!row.label.endsWith('文字颜色') || light===dark || ![light,dark].includes(value) ||
          ![light,dark].every(v=>typeof v==='string' && /^#[0-9A-F]{6}$/.test(v) && row.choices?.includes(v)))
        throw new Error('请为浅色和深色分别选择规范文字色')
      return {index,value,themes:{light,dark,...(source?{source}:{})}}
    }
    return {index,value,...(buttonScope?{buttonScope}:{}),...(buttonSubset?{buttonSubset}:{}),...(buttonLocked?{buttonLocked}:{}),...(buttonGap?{buttonGap}:{})}
  })
}

export class LockedButtonError extends Error {
  conflicts:{index:number} & ReturnType<typeof blockedButtonPairs>
  locked:string
  constructor(index:number,row:DesignAudit['rows'][number],locked:string) {
    super('保留锁定按钮后，现有内边距档位无法拉开所有拥挤的按钮。请核对按钮间距或尺寸。')
    this.locked=locked
    this.conflicts={index,...blockedButtonPairs(row,locked)}
  }
}

// 仅调整明确留空的试算项。用浏览器匹配出的真实锁定节点定位，不能拿 CSS 选择器字符串猜结构路径。
export function lockedButtonProbes(report:DesignAudit,m:Measurement,locked:string[],picks:DesignPick[],blank:Set<number>) {
  if (!locked.length || !blank.size) return picks
  const protectedNodes=new Set(locked)
  const paths=new Set(m.nodes.flatMap(n=>n.tapBox && protectedNodes.has(n.selector)?[n.tapBox.path]:[]))
  return picks.map(pick=>{
    const row=report.rows[pick.index]
    if (!blank.has(pick.index) || row.buttonFor===undefined || pick.buttonSubset || pick.value!==row.gapProbe) return pick
    const buttonLocked=row.locations.flatMap((p,i)=>paths.has(p.path)?[row.buttonSlots?.[i] ?? i]:[]).join(',')
    if (!buttonLocked) return pick
    if (!row.buttonPairs?.length) throw new Error('部分按钮已锁定，原记录缺少按钮间距数据，请重新检查。')
    const plan=lockedButtonChoice(row,buttonLocked)
    if (!plan) throw new LockedButtonError(pick.index,row,buttonLocked)
    return {...pick,value:plan.value,buttonSubset:plan.slots.join(','),buttonLocked}
  })
}

// 只替换留空试算的单个合规间距。多组按钮不能互相代替，锁定范围仍以实测为准。
export function buttonFallback(report:DesignAudit,m:Measurement,locked:string[],picks:DesignPick[],blank:Set<number>,minimum:number) {
  if (picks.length!==1 || !blank.has(picks[0].index)) return
  const gap=picks[0],owner=report.rows[gap.index]
  if (!owner.gapAxis || !owner.gapRisk || gap.value!==owner.gapProbe) return
  const groups=report.rows.flatMap((r,index)=>r.buttonFor===gap.index && r.gapProbe && r.buttonPairs?.length?
    [{index,value:r.gapProbe,...(r.buttonSlots?{buttonScope:r.buttonSlots.join(',')}:{})}]:[])
  if (groups.length!==1) return
  const [pick]=groups,row=report.rows[pick.index]
  const plans:{pick:DesignPick;gap?:DesignPick}[]=[]
  let buttonLocked:string|undefined
  try {
    const [start]=lockedButtonProbes(report,m,locked,groups,new Set([pick.index]))
    buttonLocked=start.buttonLocked
    const alt=row.buttonAlternative
    if (alt && !buttonLocked) plans.push({pick:{...pick,value:alt.value,buttonSubset:alt.slots.join(',')}})
    plans.push({pick:start})
  } catch (e) {
    if (!(e instanceof LockedButtonError)) throw e
    buttonLocked=e.locked
  }
  // 先只改内边距。联动时按一排按钮预计增加的宽度或高度排序。
  // 换行、伸缩和组外控件会改变实际位移，最终仍须复查每张画面。
  const joint:{pick:DesignPick;gap:DesignPick;growth:number}[]=[]
  for (const value of jointGaps(owner,row)) {
    const candidate={index:gap.index,value}
    const extra=(row.count-1)*(parseFloat(value)-parseFloat(owner.actual))
    const growth=(size:string,count:number)=>extra+2*count*(parseFloat(size)-parseFloat(row.actual))
    const plan=buttonPlan(report,row,[candidate],buttonLocked,value)
    if (plan) joint.push({gap:candidate,growth:growth(plan.value,plan.slots.length),
      pick:{...pick,value:plan.value,...(buttonLocked?{buttonLocked}:{}),buttonGap:value,buttonSubset:plan.slots.join(',')}})
    if (!buttonLocked) {
      const remaining=Math.max(minimum,owner.gapRisk)-parseFloat(value)
      const size=row.choices?.find(v=>2*(parseFloat(v)-parseFloat(row.actual))>=remaining)
      if (size) joint.push({gap:candidate,growth:growth(size,row.count),pick:{...pick,value:size}})
    }
  }
  joint.sort((a,b)=>a.growth-b.growth || parseFloat(a.gap.value)-parseFloat(b.gap.value))
  // 即使较小档位实测无效，仍保留原先最大档的复查机会。
  const widest=joint.filter(item=>item.gap.value===gap.value)
  const remaining=joint.filter(item=>item.gap.value!==gap.value).slice(0,trialLimit-plans.length-widest.length)
  const selected=new Set([...widest,...remaining])
  return plans.concat(joint.filter(item=>selected.has(item)))
}

export function designPatch(spec: string, m: Measurement, locked: string[], report: DesignAudit, picks: DesignPick[],mainDark=false,watched?:ReadonlySet<string>) {
  const targets: AuditTargets = new Map()
  // 旧稿的勾选项可能同时包含上下与左右，按原来的分组核对位置和命中数。
  const legacyGaps=report.rows.some(row=>row.retryGap && !row.gapAxis)
  const measured = auditDesign(spec, m, targets, report.spacingBySide === true,watched,legacyGaps)
  // 只用服务端记录的命中范围缩小实测组，后续仍须逐个核对位置、样式和锁定状态。
  for (const {index,buttonScope} of picks) {
    const old=report.rows[index]
    if (!old?.buttonSlots) continue
    const slots=old.buttonSlots, row=measured.rows[index]
    if (slots.join(',')!==buttonScope || old.buttonFor===undefined || row?.buttonFor!==old.buttonFor ||
        !slots.every((i,j)=>Number.isSafeInteger(i) && i>=0 && i<row.count && (!j || i>slots[j-1])))
      throw new Error('需调整的按钮位置或数量已变化，请重新试算')
    const hits=targets.get(row)!
    targets.set(row,slots.map(i=>hits[i]))
    row.locations=slots.map(i=>row.locations[i])
    row.count=slots.length
  }
  const pageTheme=report.pageTheme
  if (pageTheme && (pageTheme.source!==m.pageTheme?.source || pageTheme.dark!==m.pageTheme.dark))
    throw new Error('页面主题已变化，请重新出稿后再修正')
  const byNode = new Map<Node, Change[]>()
  const themed = new Map<Node,ThemeColors>()
  const inks:{index:number;actual:string;choices:string[];selectors:string[]}[]=[]
  const fills:typeof inks=[]
  const numbers:DesignPick[][]=[]
  const fontSizes:DesignPick[]=[]
  const numberTargets=new Map<number,Set<string>>()
  const numberReviews=new Map<number,Set<string>>()
  const gapTargets=new Map<string,number>()
  const paddingTargets=new Map<string,number>()
  const gapOwners=new Set<string>()
  const buttonTargets:ButtonTargets=new Map()
  const match=(old:DesignAudit['rows'][number])=>{
    return measured.rows.find(x=>x.status===old.status && x.gapAxis===old.gapAxis && x.retryGap===old.retryGap &&
      x.buttonFor===old.buttonFor &&
      (x.status==='review' || x.retryGap || old.gapRisk && x.gapAxis ||
        old.buttonFor!==undefined && old.gapProbe && report.rows[old.buttonFor]?.gapRisk) &&
      x.label===old.label && x.actual===old.actual && x.expected===old.expected &&
      x.count===old.count && JSON.stringify(x.locations)===JSON.stringify(old.locations))
  }
  let count = 0
  const protectedNodes = new Set(locked)
  for (const {index,value,themes,buttonScope,buttonSubset,buttonLocked,buttonGap} of picks) {
    const old = report.rows[index]!
    const row = match(old)
    if (!row)
      throw new Error('偏差的位置或数量已变化，请重新出稿后再修正')
    if (!row.choices?.includes(value)) throw new Error('这项偏差不能直接修正，请选择可用的规范值')
    if (buttonLocked!==undefined) {
      const actual=targets.get(row)!.flatMap(({node},i)=>protectedNodes.has(node.selector)?[old.buttonSlots?.[i] ?? i]:[]).join(',')
      if (actual!==buttonLocked) throw new Error('锁定的按钮已变化，请重新试算')
    }
    const alternative=buttonPlan(report,old,picks,buttonLocked,buttonGap,buttonSubset)
    const subset=buttonSubset!==undefined?new Set(alternative?.slots):undefined
    const slots=old.buttonSlots ?? [0,1]
    if (subset && (!subset.size || alternative?.value!==value ||
        alternative.slots.join(',')!==buttonSubset || !alternative.slots.every(i=>slots.includes(i))))
      throw new Error('需调整的按钮已变化，请重新选择并试算')
    // 缩小补丁范围时，未改动的邻居仍要参与误触、裁切与各画面实测。
    const hits=targets.get(row)!.filter(({node,properties},i)=>{
      if (row.buttonFor===undefined) return true
      const path=node.tapBox!.path
      const axes=buttonTargets.get(path) ?? new Map()
      const unchanged=subset && !subset.has(slots[i])
      axes.set(properties.includes('padding-left')?'x':'y',{index,css:parseFloat(value),...(unchanged?{unchanged:true}:{})})
      buttonTargets.set(path,axes)
      return !unchanged
    })
    count += subset?hits.length:row.count
    const property=hits[0].properties[0], choices=row.choices.filter(v=>old.choices?.includes(v) ?? false)
    if (themes) {
      if (themes.source!==pageTheme?.source || property!=='color' || value!==((pageTheme?.dark ?? mainDark)?themes.dark:themes.light) ||
          !choices.includes(themes.light) || !choices.includes(themes.dark)) throw new Error('分主题文字色与主画面或规范不符')
      for (const {node} of hits) themed.set(node,themes)
    }
    if (property==='color' || property==='background-color') {
      const groups=property==='color' ? inks : fills
      groups.push({index,actual:row.actual,choices,selectors:hits.map(t=>t.node.selector)})
    } else if (!property.endsWith('-radius') && direction.maxDelta[property]!==undefined) {
      if (property==='font-size') fontSizes.push({index,value})
      const distance=(v:string)=>Math.abs(parseFloat(v)-parseFloat(row.actual))
      // 已试用部分按钮后，其他档位不能悄悄扩大到全组。
      const others:DesignPick[]=subset?[]:choices.filter(v=>v!==value && distance(v)<=direction.maxDelta[property])
        .sort((a,b)=>distance(a)-distance(b)).map(value=>({index,value,...(buttonScope?{buttonScope}:{})}))
      if (alternative && buttonScope && !subset && choices.includes(alternative.value))
        others.unshift({index,value:alternative.value,buttonScope,buttonSubset:alternative.slots.join(',')})
      if (others.length) numbers.push(others)
      // 只有一档时没有可替换的值，但仍可试算暂缓本组。
      numberTargets.set(index,new Set(hits.map(hit=>hit.node.selector)))
      if (picks.length>1) numberReviews.set(index,reviewKeys(new Map([[row,hits]])))
      for (const {node,properties} of hits) for (const name of properties) {
        if (name==='row-gap' || name==='column-gap') {
          gapTargets.set(gapKey(node.selector,name),index)
          gapOwners.add(node.selector)
        }
        if (name.startsWith('padding-')) paddingTargets.set(gapKey(node.selector,name),index)
      }
    }
    for (const {node,properties} of hits) {
      if (!byNode.has(node)) byNode.set(node,[])
      for (const property of properties) byNode.get(node)!.push({ref:node.ref, property, value, reason:'按设计规范修正' + row.label})
    }
  }
  const changes: ResolvedChange[] = []
  for (const [node, requests] of byNode) {
    // 普通微调会把同类一起改，这里只允许命中的元素，保留其余角色和屏外的样式。
    const { accepted, rejected } = resolveChanges({...m,nodes:[node]}, direction, requests, s => protectedNodes.has(s))
    if (rejected.length) throw new Error('无法修正所选偏差，' + rejected[0]!.why)
    const themes=themed.get(node)
    if (themes) for (const change of accepted) if (change.property==='color') {
      change.themes=themes
      change.reason+='（浅色 '+themes.light+'，深色 '+themes.dark+'）'
    }
    changes.push(...accepted)
  }
  if (!changes.length) throw new Error('没有找到能直接修正的偏差')
  // 换尺寸后文字可能改用父元素底色，先保留可选组，重放时只为受影响的文字试色。
  const relatedInks:typeof inks=[]
  const typography=new Set(changes.filter(x=>x.property==='font-size' || x.property==='font-weight').flatMap(x=>x.selectors))
  if (typography.size || fills.length) for (const [index,old] of report.rows.entries()) {
    if (old.status!=='review' || !old.choices || picks.some(p=>p.index===index)) continue
    const row=match(old)
    if (!row?.choices) continue
    const hits=targets.get(row)!
    if (hits[0].properties[0]!=='color' || (!fills.length && !hits.some(t=>typography.has(t.node.selector))) ||
        hits.some(t=>protectedNodes.has(t.node.selector))) continue
    const choices=row.choices.filter(v=>old.choices!.includes(v))
    if (choices.length) relatedInks.push({index,actual:row.actual,choices,selectors:hits.map(t=>t.node.selector)})
  }
  // 额外留白与已选项分开。旧报告没有分边信息，无法核实连带修改的方向。
  const relatedPadding=new Map<string,DesignPick[]>()
  if (report.spacingBySide && gapOwners.size && picks.length<pickLimit) for (const [index,old] of report.rows.entries()) {
    if (old.status!=='review' || !old.choices || !old.label.startsWith('内边距') || numberTargets.has(index)) continue
    const row=match(old)
    if (!row?.choices) continue
    const hits=targets.get(row)!
    if (hits.some(t=>protectedNodes.has(t.node.selector))) continue
    const actual=parseFloat(row.actual)
    const options=row.choices.filter(value=>old.choices!.includes(value) && parseFloat(value)<actual &&
      actual-parseFloat(value)<=direction.maxDelta[hits[0].properties[0]]).map(value=>({index,value}))
    if (!options.length) continue
    for (const {node,properties} of hits) if (gapOwners.has(node.selector)) for (const property of properties)
      relatedPadding.set(gapKey(node.selector,property),options)
  }
  return {changes, inks, fills, typography, relatedInks, numbers, fontSizes, numberTargets, numberReviews, gapTargets, buttonTargets, paddingTargets, relatedPadding, pageTheme, summary:{groups:picks.length,count,previous:report.review}}
}

export const trialLimit=6

// 每个尺寸都从修正前的原图取数，按主画面的命中范围匹配。跨屏同组若分成不同字号，不用均值代替。
type FontReadings=Map<number,number|'mixed'|null>
export function measureFontSizes(m:Measurement,patch:Pick<ReturnType<typeof designPatch>,'fontSizes'|'numberTargets'>):FontReadings {
  const sizes:FontReadings=new Map()
  const visible=new Map<string,number|null>()
  for (const n of m.nodes) {
    if (!onScreen(m,n)) continue
    const value=n.style['font-size']
    const px=value?.endsWith('px')?Number(value.slice(0,-2)):NaN
    visible.set(n.selector,!visible.has(n.selector) && Number.isFinite(px) && px>0?px:null)
  }
  for (const {index} of patch.fontSizes) {
    const targets=patch.numberTargets.get(index)
    const found=new Set(Array.from(targets ?? [],selector=>visible.get(selector) ?? null))
    sizes.set(index,!found.size || found.has(null)?null:found.size===1?[...found][0]:'mixed')
  }
  return sizes
}

// 已选字号参与比较，但不能被试算替换。只比较涉及留空项的相邻档，不推测标题或正文角色。
function fontScore(report:DesignAudit,probes:DesignPick[],fixed:DesignPick[],measured?:FontReadings) {
  const levels=[...probes,...fixed].map(({index,value},i)=>({
    actual:measured?Number(measured.get(index)):parseFloat(report.rows[index].actual),value:parseFloat(value),fixed:i>=probes.length,
  })).sort((a,b)=>b.actual-a.actual)
  let reversed=0,merged=0,loss=0,split=false
  for (let i=1;i<levels.length;i++) {
    const a=levels[i-1],b=levels[i]
    if (a.fixed && b.fixed) continue
    const gap=a.value-b.value
    if (a.actual===b.actual) { split ||= gap!==0;continue }
    if (gap<0) reversed++
    if (gap===0) merged++
    loss+=Math.abs(gap-(a.actual-b.actual))
  }
  const state=reversed?'reversed':merged?'merged':split?'split':loss<1e-6?'exact':'ordered'
  return {reversed,merged,loss,state}
}

function compareFonts(a:ReturnType<typeof fontScore>,b:ReturnType<typeof fontScore>) {
  return a.reversed-b.reversed || a.merged-b.merged || (Math.abs(a.loss-b.loss)<1e-6?0:a.loss-b.loss)
}

// 逐画面比较已验证的方案。只在各处意见一致或打平时择优，相同尺寸的多份记录不投票。
export function fontContext(report:DesignAudit,probes:DesignPick[],fixed:DesignPick[],changes:DesignPick[]|undefined,risk:boolean,
  readings?:ReadonlyMap<string,FontReadings>) {
  const indices=[...probes,...fixed].map(p=>p.index).sort((a,b)=>parseFloat(report.rows[b].actual)-parseFloat(report.rows[a].actual))
  const other=changes && probes.map(p=>changes.find(c=>c.index===p.index) ?? p)
  const compare=(measured?:FontReadings)=>{
    if (measured && indices.some(i=>typeof measured.get(i)!=='number'))
      return {start:'uncertain',alternative:other?'uncertain':undefined,preferred:undefined}
    const start=fontScore(report,probes,fixed,measured)
    const alt=other && fontScore(report,other,fixed,measured)
    const diff=alt && !risk?compareFonts(start,alt):0
    const preferred=diff<0 && !start.reversed && !start.merged?'start':
      diff>0 && alt && !alt.reversed && !alt.merged?'alternative':undefined
    return {start:start.state,alternative:alt?.state,preferred}
  }
  const held=fixed.map(p=>p.index)
  const screens=Array.from(readings ?? [],([size,sizes])=>({
    size,values:indices.map(i=>sizes.get(i) ?? null),...compare(sizes),
  }))
  const changed=screens.find(screen=>screen.values.some((v,i)=>v!==parseFloat(report.rows[indices[i]].actual)))
  if (!changed) return {fixed:held,...compare()}
  const order=['exact','ordered','split','merged','reversed','uncertain']
  const worst=(side:'start'|'alternative')=>order[Math.max(...screens.map(screen=>order.indexOf(screen[side] ?? '')))]
  const start=worst('start'),alternative=other?worst('alternative'):undefined
  const preferences=new Set(screens.flatMap(s=>s.preferred?[s.preferred]:[]))
  const conflict=preferences.size>1
  const preferred=!conflict && [start,alternative].every(s=>!s || s==='exact' || s==='ordered')?[...preferences][0]:undefined
  return {fixed:held,indices,screens,start,alternative,conflict,preferred,focus:changed.size}
}

// 每个留空项只有两档，最多 12 组，实际渲染最多 6 次。优先保留大小顺序和相邻字号差。
export function fontTrials(report:DesignAudit,picks:DesignPick[],blank:ReadonlySet<number>,numbers:DesignPick[][],fixed:DesignPick[]=[]) {
  if (!blank.size || blank.size>pickLimit) return []
  const options=numbers.flat()
  const levels=[]
  for (const pick of picks) {
    const {index,value}=pick
    if (!blank.has(index)) continue
    const {actual,fontProbe}=report.rows[index]
    if (!fontProbe || fontProbe[0]!==value) return []
    const lower=options.find(p=>p.index===index && p.value===fontProbe[1])
    if (!lower) return []
    levels.push({actual:parseFloat(actual),upper:pick,lower})
  }
  if (levels.length!==blank.size) return []
  levels.sort((a,b)=>b.actual-a.actual)
  const plans:{changes:DesignPick[];score:ReturnType<typeof fontScore>}[]=[]
  for (let mask=1;mask<(1<<levels.length);mask++) {
    const changes:DesignPick[]=[],values:DesignPick[]=[]
    for (const [i,{upper,lower}] of levels.entries()) {
      const down=mask & (1<<i)
      if (down) changes.push(lower)
      values.push(down?lower:upper)
    }
    // 留空项彼此仍应区分。与已选值相同时保留试算机会，以免掩盖唯一能显示完整的档位。
    if (values.some((p,i)=>i>0 && parseFloat(p.value)>=parseFloat(values[i-1].value))) continue
    plans.push({changes,score:fontScore(report,values,fixed)})
  }
  return plans.sort((a,b)=>compareFonts(a.score,b.score) || a.changes.length-b.changes.length)
    .slice(0,trialLimit).map(x=>x.changes)
}

// 优先查同一元素和父子元素。这里只决定试算顺序，两个值能否一起使用仍要实际渲染。
function related(a:Set<string>,b:Set<string>) {
  function containsParent(children:Set<string>,parents:Set<string>) {
    for (const child of children) {
      let path=child
      while (path) {
        if (parents.has(path)) return true
        const last=path.lastIndexOf(' > ')
        if (last<0) break
        path=path.slice(0,last)
      }
    }
    return false
  }
  return containsParent(a,b) || containsParent(b,a)
}

function dimensionPairs(groups:DesignPick[][],targets:Map<number,Set<string>>,priority:Set<number>) {
  const pairs:{a:DesignPick[];b:DesignPick[];near:boolean;hits:number}[]=[]
  for (const [i,a] of groups.entries()) for (const b of groups.slice(i+1)) {
    const left=targets.get(a[0].index),right=targets.get(b[0].index)
    const hits=Number(priority.has(a[0].index))+Number(priority.has(b[0].index))
    pairs.push({a,b,hits,near:!!left && !!right && related(left,right)})
  }
  pairs.sort((x,y)=>y.hits-x.hits || Number(y.near)-Number(x.near))
  // 每组已按离原值的距离排序，先拿两边最近的一档，再逐步放宽。只构造本轮会测试的组合。
  const plan:DesignPick[][]=[]
  for (let rank=0;rank<trialLimit;rank++) {
    for (const {a,b} of pairs) for (let i=0;i<=rank;i++) {
      if (!a[i] || !b[rank-i]) continue
      plan.push([a[i],b[rank-i]])
      if (plan.length===trialLimit) return plan
    }
  }
  return plan
}

// 同一组可能覆盖多个容器、尺寸和阅读模式，取最高的估算值，不暴露选择器。
export function gapMinimums(targets:Map<string,number>,hints:GapHints) {
  const minimums=new Map<number,number>()
  for (const [key,value] of hints) {
    const index=targets.get(key)
    if (index!==undefined) minimums.set(index,Math.max(value,minimums.get(index) ?? 0))
  }
  return minimums
}

function rankDimensions(groups:DesignPick[][],targets:Map<number,Set<string>>,crowded:Set<string>,minimums:Map<number,number>) {
  // 两排按钮可能各需改一项。试算次数有限，先试直接作用在风险控件上的组。
  const priority=new Set<number>()
  if (crowded.size) for (const [index,nodes] of targets) if ([...nodes].some(s=>crowded.has(s))) priority.add(index)
  if (minimums.size) {
    // 只有已勾选、同方向且在微调范围内的值可以提前。估计不足的值保留在后面供实测。
    groups=groups.map(group=>{
      const index=group[0].index, minimum=minimums.get(index)
      if (!minimum) return group
      const enough=(p:DesignPick)=>parseFloat(p.value)>=minimum
      if (group.some(enough)) priority.add(index)
      return group.slice().sort((a,b)=>Number(enough(b))-Number(enough(a)))
    })
  }
  if (priority.size) groups=groups.slice().sort((a,b)=>Number(priority.has(b[0].index))-Number(priority.has(a[0].index)))
  // 仅组合实测有缺口、且存在能补足该缺口的规范档位。其他组选值不变。
  const gaps=groups.map(group=>group[0]).filter(p=>{
    const minimum=minimums.get(p.index)
    return minimum!==undefined && parseFloat(p.value)>=minimum
  })
  return {groups,priority,gaps}
}

// 完整方案没有通过才试暂缓一组。为其余拥挤位置的联动方案预留名额。
export function deferralPlans(patch:ReturnType<typeof designPatch>,crowded:Set<string>,minimums:Map<number,number>) {
  if (patch.summary.groups<2) return []
  const {groups,priority,gaps}=rankDimensions(patch.numbers,patch.numberTargets,crowded,minimums)
  const rank=(index:number)=>Number(priority.has(index) || minimums.has(index))
  const indexes=[...patch.numberTargets.keys()].sort((a,b)=>rank(b)-rank(a) ||
    patch.numberTargets.get(a)!.size-patch.numberTargets.get(b)!.size)
  const affected=indexes.filter(i=>minimums.has(i))
  const joint=affected.flatMap(index=>{
    const changes=gaps.filter(p=>p.index!==index)
    return changes.length===affected.length-1 && changes.length?[{index,changes}]:[]
  }).slice(0,trialLimit)
  const plans:{index:number;changes:DesignPick[]}[]=indexes.slice(0,trialLimit-joint.length).map(index=>({index,changes:[]}))
  plans.splice(Math.min(affected.length,plans.length),0,...joint)
  for (const index of indexes) for (const [pick] of groups) {
    if (plans.length===trialLimit) return plans
    if (index!==pick.index && !joint.some(p=>p.index===index && p.changes.length===1 && p.changes[0]===pick))
      plans.push({index,changes:[pick]})
  }
  return plans
}

// 逐个属性核对全部命中，避免其他位置出现的新偏差被总数下降掩盖。
function reviewKeys(targets:AuditTargets) {
  const result=new Set<string>()
  for (const [row,hits] of targets) if (row.status==='review') for (const {node,properties} of hits) {
    for (const prop of properties.length?properties:[row.label])
      result.add(JSON.stringify([node.selector,prop,row.actual,row.expected]))
  }
  return result
}

export function preservesReviews(before:AuditTargets,after:AuditTargets,held?:Set<string>) {
  const prior=reviewKeys(before), next=reviewKeys(after)
  for (const key of next) if (!prior.has(key)) return false
  // 其他改动可能通过继承或相对单位改变暂缓项。确认它在主画面仍为原值。
  if (held) for (const key of held) if (!next.has(key)) return false
  return true
}

type PaddingHint={index:number;maximum:number;clipped:number;extra?:DesignPick[]}
type PaddingEvidence={gap:number;index:number;clipped:number}
export type PaddingPlan={changes:DesignPick[];added:number[];padding:PaddingEvidence[]}

// 只在换了一档间距后试探同一容器的留白。试算时控件可能随布局移动，估计值不能代替整组复查。
export function paddingAfterClip(before:Measurement,after:Measurement,patch:ReturnType<typeof designPatch>,gap:DesignPick,includeRelated=false):PaddingHint|undefined {
  if (!patch.paddingTargets.size && !(includeRelated && patch.relatedPadding.size)) return
  const visible=new Set(before.nodes.flatMap(n=>n.tapBox?[n.tapBox.path]:[]))
  const containers=new Map(after.nodes.filter(n=>n.gapFlow).map(n=>[n.selector,n]))
  let hint:PaddingHint|undefined
  for (const {tapClip,clippedTapPath} of after.nodes) {
    if (!tapClip || !clippedTapPath || !visible.has(clippedTapPath)) continue
    const {owner,padding,amount}=tapClip, node=containers.get(owner)
    if (!node?.gapFlow) continue
    const axis=clippedGapAxis(node.gapFlow,padding)
    if (patch.gapTargets.get(gapKey(owner,axis))!==gap.index || node.style[axis]!==gap.value) continue
    const key=gapKey(owner,padding)
    const extra=includeRelated?patch.relatedPadding.get(key):undefined
    const index=patch.paddingTargets.get(key) ?? extra?.[0].index
    if (index===undefined || !node.style[padding]?.endsWith('px')) continue
    const maximum=parseFloat(node.style[padding])-amount
    if (maximum<0 || (hint && hint.index!==index)) return
    if (!hint || maximum<hint.maximum) hint={index,maximum,clipped:amount,...(extra?{extra}:{})}
  }
  return hint
}

type DimensionTrials={
  tried:number; choices:DesignPick[]
  pairsTried?:number; pair?:DesignPick[]
  bundlesTried?:number; bundle?:DesignPick[]
  padding?:PaddingEvidence[]
}

// 同一项影响多个容器时，取满足最严格上限的最大规范档。普通试算永远不混入未选组。
function fitPadding(groups:DesignPick[][],gaps:DesignPick[],hints:Map<number,PaddingHint>,includeRelated=false):PaddingPlan|undefined {
  const changes=new Map<number,DesignPick>(),added=new Set<number>(),padding:PaddingEvidence[]=[]
  for (const [gap,{index,maximum,clipped,extra}] of hints) {
    if (extra && !includeRelated) continue
    const options=extra ?? groups.find(group=>group[0].index===index)
    const pick=options?.filter(p=>parseFloat(p.value)<=maximum).sort((a,b)=>parseFloat(b.value)-parseFloat(a.value))[0]
    if (!pick) return
    if (!changes.has(index) || parseFloat(pick.value)<parseFloat(changes.get(index)!.value)) changes.set(index,pick)
    if (extra) added.add(index)
    padding.push({gap,index,clipped:Math.ceil(clipped*100)/100})
  }
  if (changes.size) return {changes:[...gaps,...changes.values()],added:[...added],padding}
}

// 单项未通过时优先尝试两项。若多组间距同时不足，在同一试算预算内留一次整体复核。
export async function tryDimensions(input:DesignPick[][], test:(picks:DesignPick[],step:number,limit:number)=>Promise<boolean|PaddingHint>,
  targets=new Map<number,Set<string>>(),crowded=new Set<string>(),minimums=new Map<number,number>(),
  considerPadding?:(plan:PaddingPlan)=>void):Promise<DimensionTrials> {
  const {groups,priority,gaps}=rankDimensions(input,targets,crowded,minimums)
  const limit=Math.min(trialLimit,groups.reduce((sum,group)=>sum+group.length,0))
  const choices:DesignPick[]=[]
  const hints=new Map<number,PaddingHint>()
  let tried=0
  for (let i=0;tried<limit;i++) {
    let pending=false
    for (const group of groups) {
      const pick=group[i]
      if (!pick || choices.some(x=>x.index===pick.index)) continue
      pending=true
      const outcome=await test([pick],++tried,limit)
      if (outcome===true) choices.push(pick)
      else if (outcome && gaps.includes(pick)) hints.set(pick.index,outcome)
      if (tried===limit) break
    }
    if (!pending) break
  }
  if (choices.length) return {tried,choices}
  if (considerPadding && [...hints.values()].some(h=>h.extra)) {
    const extra=fitPadding(groups,gaps,hints,true)
    if (extra?.added.length) considerPadding(extra)
  }
  if (groups.length<2) return {tried,choices}
  const plans=dimensionPairs(groups,targets,priority)
  const fit=fitPadding(groups,gaps,hints)
  const adjusted=fit?.changes
  if (gaps.length>2 || adjusted) {
    // 先试能满足估算的两项组合，再整组重放，最后才轮到无关项和其他档位。
    const priorityPlans=[...(gaps.length>=2?[gaps]:[]),...(adjusted?[adjusted]:[])]
    for (const plan of priorityPlans) {
      const duplicate=plans.findIndex(pair=>plan.length===2 && pair.every(p=>plan.includes(p)))
      if (duplicate>=0) plans.splice(duplicate,1)
    }
    const other=plans.findIndex(pair=>!pair.every(p=>gaps.includes(p)))
    plans.splice(Math.min(other<0?plans.length:other,trialLimit-priorityPlans.length),0,...priorityPlans)
    plans.splice(trialLimit)
  }
  const result:DimensionTrials & {pairsTried:number}={tried,choices,pairsTried:0}
  for (const [i,plan] of plans.entries()) {
    if (plan.length>2) result.bundlesTried=(result.bundlesTried ?? 0)+1
    else result.pairsTried++
    if (await test(plan,i+1,plans.length)!==true) continue
    if (plan===adjusted) result.padding=fit!.padding
    if (plan.length>2) result.bundle=plan
    else result.pair=plan
    break
  }
  return result
}

function applied(node:Node,change:ResolvedChange,dark?:boolean) {
  const actual = currentValue(node.style,change.property)
  const expected=change.themes && dark!==undefined ? (dark?change.themes.dark:change.themes.light) : change.value
  return change.property.endsWith('color') ? hex(actual)?.toUpperCase() === expected :
    !actual.includes(' ') && Math.abs(parseFloat(actual) - parseFloat(change.value)) < 0.02
}

// 只累计成对的颜色和对比度门槛，逐张释放截图和页面数据。必须先收齐全部约束再比较色差。
export function inkTrial(patch:ReturnType<typeof designPatch>,selected:DesignPick[]=[]) {
  const track=(ink:typeof patch.inks[number])=>({ink,risk:false,uncertain:false,constraints:new Map<string,InkBackground & {dark:boolean}>()})
  const groups=[...patch.inks,...patch.relatedInks].map(track)
  const surfaces=patch.fills.map(track)
  const owners=new Map(surfaces.flatMap(g=>g.ink.selectors.map(s=>[s,g] as const)))
  const minima=new Map<string,{index:number;minimum:number;ratio:number;dark?:boolean}>()
  let mainDark:boolean|undefined
  // 只有用户当前选择需要逐张解释。临时试算不保留画面、位置或逐张颜色记录。
  const picked=new Map(selected.map(x=>[x.index,x]))
  type Sample={size:string;dark:boolean;minimum:number;ratio:number;colors:Set<string>}
  const samples=new Map<number,Map<string,Sample>>()
  function record(group:ReturnType<typeof track>,node:Node,other:InkBackground,size:string,dark:boolean) {
    const {color,minimum}=other
    const ratio=contrast(node), index=group.ink.index, key=index+'/'+minimum
    if (!color || ratio===null) {group.uncertain=true;return}
    group.constraints.set(color+'/'+minimum+'/'+dark,{...other,dark})
    if (ratio<(minima.get(key)?.ratio ?? Infinity)) minima.set(key,{index,minimum,ratio})
    const byTheme=key+'/'+dark
    if (ratio<(minima.get(byTheme)?.ratio ?? Infinity)) minima.set(byTheme,{index,minimum,ratio,dark})
    if (!picked.has(index)) return
    if (!samples.has(index)) samples.set(index,new Map())
    const frames=samples.get(index)!, id=size+'/'+minimum
    const sample=frames.get(id) ?? {size,dark,minimum,ratio,colors:new Set<string>()}
    sample.ratio=Math.min(sample.ratio,ratio)
    sample.colors.add(color)
    frames.set(id,sample)
  }
  function include(nodes:Map<string,Node>, risks:Set<string>, different:Set<string>,size='',dark=false) {
    if (!size) mainDark=dark
    for (const group of groups) for (const selector of group.ink.selectors) {
      const node=nodes.get(selector)
      if (!node?.text || different.has(selector)) {group.uncertain=true;continue}
      if (risks.has(selector) && (patch.inks.includes(group.ink) || patch.typography.has(selector) ||
          (node.backdropOwner && owners.has(node.backdropOwner)))) group.risk=true
      record(group,node,inkBackground(node),size,dark)
    }
    // 换底色时反过来固定文字色。逐张收集所有受该底色影响的文字，包括当前达标的位置。
    for (const [selector,group] of owners) {
      if (!nodes.has(selector) || different.has(selector)) group.uncertain=true
    }
    if (owners.size) for (const node of nodes.values()) {
      const group=node.backdropOwner && owners.get(node.backdropOwner)
      if (!group || !node.text) continue
      if (risks.has(node.selector)) group.risk=true
      record(group,node,{color:hex(node.style.color),minimum:minimumContrast(node)},size,dark)
    }
  }
  // 同一主题的所有尺寸和阅读记录共用一档。即使通用色并列，也不能把它误报为主题冲突。
  function themeChanges(alternatives:DesignPick[],includeRelated=false) {
    if (mainDark===undefined) return []
    const themed=new Set(patch.changes.filter(c=>c.themes).flatMap(c=>c.selectors))
    const changes=[...alternatives]
    for (const {ink,risk,uncertain,constraints} of groups) {
      if (!risk || (!includeRelated && !patch.inks.includes(ink))) continue
      const index=ink.index
      if (uncertain || picked.get(index)?.themes || ink.selectors.some(s=>themed.has(s))) return []
      if (alternatives.some(x=>x.index===index)) continue
      // 排版试算和未勾选的文字组没有逐张配色表，使用这档字号、字重下实测的背景和门槛。
      const rows=[...constraints.values()]
      if (eligibleInk(ink.actual,ink.choices,rows).length) return []
      function forScheme(dark:boolean) {
        return recommendInk(ink.actual,ink.choices,rows.filter(row=>row.dark===dark))
      }
      const light=forScheme(false), dark=forScheme(true)
      if (!light || !dark) return []
      changes.push({index,value:mainDark?dark:light,themes:{light,dark,...(patch.pageTheme?{source:patch.pageTheme.source}:{})}})
    }
    return changes.some(x=>x.themes)?changes:[]
  }
  function comparisons(suggestions:DesignPick[]) {
    const {measure,label}=colorMath()
    return [...groups,...surfaces].flatMap(({ink,risk,uncertain})=>{
      const index=ink.index, pick=picked.get(index), frames=samples.get(index)
      if (!pick || pick.themes || !risk || uncertain || !frames || frames.size<2) return []
      const current=pick.value
      const rows=[...frames.values()]
      const suggested=suggestions.find(x=>x.index===index)
      // 找到最接近原色、部分条件合格却无法通用的一档。用完整精度判定，最后才格式化。
      function predict(value:string,sample:Sample) {
        let minimum=Infinity
        for (const color of sample.colors) minimum=Math.min(minimum,measure(value,color))
        return minimum
      }
      // 分主题时直接对照另一档套用到所有画面的结果，让用户看清为什么不能只换一次颜色。
      const themes=suggested?.themes
      const excluded=themes ? undefined : nearbyColors(ink.actual,ink.choices).sort((a,b)=>a.distance-b.distance).find(({value})=>{
        if (value===current || value===suggested?.value) return false
        const passes=rows.map(r=>predict(value,r)>=r.minimum)
        return passes.includes(true) && passes.includes(false)
      })
      if (!suggested && !excluded) return []
      const columns:{kind:string;value:string;themes?:ThemeColors}[]=[{kind:'selected',value:current}]
      if (excluded) columns.push({kind:'excluded',value:excluded.value})
      if (themes) columns.push({kind:'uniform',value:current===themes.dark?themes.light:themes.dark})
      if (suggested) columns.push({kind:'suggested',value:suggested.value,...(themes?{themes}:{})})
      return [{index,columns,rows:rows.map(sample=>({
        size:sample.size,minimum:sample.minimum,...(patch.pageTheme?{pageDark:sample.dark}:{}),
        cells:columns.map(c=>{
          const value=c.themes ? (sample.dark?c.themes.dark:c.themes.light) : c.value
          const ratio=c.kind==='selected'?sample.ratio:predict(value,sample)
          return {ratio:label(ratio),pass:ratio>=sample.minimum,...(c.themes?{value}:{})}
        })
      }))}]
    })
  }
  function backgroundChanges() {
    const changes:DesignPick[]=[]
    for (const {ink,risk,uncertain,constraints} of surfaces) {
      if (!risk) continue
      const value=!uncertain && recommendInk(ink.actual,ink.choices,[...constraints.values()])
      if (!value) return []
      changes.push({index:ink.index,value})
    }
    return changes
  }
  function result(includeRelated=false) {
    const alternatives:DesignPick[]=[], unresolved:{index:number;reason:string}[]=[]
    for (const {ink,risk,uncertain,constraints} of groups) {
      if (!risk || (!includeRelated && patch.relatedInks.includes(ink))) continue
      const value=!uncertain && recommendInk(ink.actual,ink.choices,[...constraints.values()])
      if (value) alternatives.push({index:ink.index,value})
      else unresolved.push({index:ink.index,reason:uncertain?
        '有画面无法确认目标或背景，请逐张核对。':'规范中找不到唯一且在全部画面达标的近似色，请分别设置浅色和深色样式，或调整背景。'})
    }
    return {alternatives,unresolved}
  }
  // 两次渲染按同一文字组、同一门槛比较最低实测值，避免拿大字和正文互比。
  function evidence(after:typeof minima,background=false,changes:DesignPick[]=[]) {
    const {label}=colorMath()
    const affected=new Set((background?surfaces:groups).filter(g=>g.risk).map(g=>g.ink.index))
    const themed=new Set(changes.filter(c=>c.themes).map(c=>c.index))
    return [...minima].flatMap(([key,{index,minimum,ratio,dark}])=>{
      if (themed.has(index)!==(dark!==undefined)) return []
      const next=after.get(key)
      return affected.has(index) && (dark!==undefined || ratio<minimum) && next && next.ratio>=minimum ?
        [{index,minimum,...(dark===undefined?{}:{dark}),before:label(ratio),after:label(next.ratio)}] : []
    })
  }
  const canTryBackground=()=>surfaces.some(g=>g.risk && g.ink.choices.length>1)
  const canTryColor=()=>canTryBackground() || groups.some(g=>g.risk && patch.relatedInks.includes(g.ink))
  return {include,result,minima,evidence,backgroundChanges,canTryColor,canTryBackground,comparisons,themeChanges}
}

// 预览只返回数值与提示，不把页面文字、元素路径或补丁内容发给浏览器。
export function previewFeedback(from:Measurement,next:Measurement,main:Measurement,patch:ReturnType<typeof designPatch>,
  batch?:ReturnType<typeof inkTrial>,size='',dark?:boolean,
  {readingRisks,crowded,gaps,traces,onShift}:{traces?:TargetTrace[];readingRisks?:{mode:string;message:string}[];crowded?:Set<string>;gaps?:GapHints;onShift?:(finding:Finding)=>void}={}) {
  const warnings:string[]=[]
  if (patch.pageTheme) {
    if (next.pageTheme?.source!==patch.pageTheme.source || from.pageTheme?.source!==patch.pageTheme.source || from.pageTheme.dark!==next.pageTheme.dark)
      throw new Error('页面主题标记不一致，请逐张检查')
    dark=next.pageTheme.dark
  }
  const previous=new Map(from.nodes.map(n=>[n.selector,n]))
  const readings:string[]=[]
  const visible=(m:Measurement)=>new Map(m.nodes.filter(n=>onScreen(m,n)).map(n=>[n.selector,n]))
  const current=visible(next), original=main===next?current:visible(main)
  const selected=new Set(patch.changes.flatMap(x=>x.selectors))
  const missing=[...selected].filter(s=>!current.has(s)).length
  if (missing) warnings.push('有 '+missing+' 个修正目标在这个画面不可见，请核对整屏。')
  const different=new Set<string>()
  for (const change of patch.changes) {
    const selector=change.selectors[0], a=original.get(selector), b=current.get(selector)
    if (b && (!a || a.kind!==b.kind || a.text!==b.text || !applied(b,change,dark))) different.add(selector)
  }
  if (different.size) warnings.push('有 '+different.size+' 个目标与主画面内容不同或未达到修正值，请核对整屏。')
  const risks=new Set<string>()
  let contrastWarnings=0
  const fillTargets=new Set(patch.fills.flatMap(fill=>fill.selectors))
  const inkTargets=new Set(patch.inks.flatMap(ink=>ink.selectors))
  const {label}=colorMath()
  function assess(nodes:Map<string,Node>,scope:string,inksOnly:boolean) {
    let unknown=0
    const ratios=new Map<number,number>()
    for (const [selector,n] of nodes) {
      if (!n.text || (inksOnly && !inkTargets.has(selector))) continue
      const old=previous.get(selector), need=minimumContrast(n)
      const onFill=n.backdropOwner && fillTargets.has(n.backdropOwner)
      if (!onFill && !selected.has(selector) && (!old || (old.style.color===n.style.color && old.backdrop===n.backdrop && minimumContrast(old)===need))) continue
      const ratio=contrast(n)
      if (ratio===null) { unknown++;continue }
      if (ratio<need) risks.add(selector)
      if (ratio<need || inkTargets.size || onFill) ratios.set(need,Math.min(ratio,ratios.get(need) ?? Infinity))
    }
    for (const [need,ratio] of ratios) {
      const message=scope+'文字对比度最低为 '+label(ratio)
      if (ratio<need) {
        contrastWarnings++
        warnings.push(message+'，低于 '+need+':1。')
      }
      else readings.push(message+'，达到 '+need+':1。')
    }
    if (unknown) warnings.push(scope+'有 '+unknown+' 处文字对比度无法判断，请检查背景。')
  }
  const trial=batch ?? inkTrial(patch)
  if (!batch && main!==next && inkTargets.size) {
    assess(original,'主画面',true)
    trial.include(original,risks,new Set())
  }
  assess(current,batch?'':main===next?'主画面':'所选画面',false)
  trial.include(current,risks,different,size,dark)
  const findings=check(from,next)
  const layout=new Set(findings.map(f=>f.rule))
  const prior=warnings.length
  const clipped=clippedTargets(from,next,patch.gapTargets,patch.buttonTargets)
  if (clipped) warnings.push((readingRisks?'原字号 · ':'')+clipped.message)
  const crowd=targetCrowding(from,next,patch.gapTargets,traces,patch.buttonTargets)
  // 对照图只解释首条警告，不能把后续的控件位置配给较早的对比度等问题。
  const firstWarningBoxes=prior ? undefined : clipped
    ? clipped.locations?.flatMap(l=>l.box?[l.box]:[]).slice(0,1) : crowd?.pairs[0].after
  if (crowd) {
    warnings.push((readingRisks?'原字号 · ':'')+crowd.message)
    if (crowded) for (const selector of crowd.selectors) crowded.add(selector)
    if (gaps) mergeGapHints(gaps,crowd.gaps)
  }
  if (layout.has('overflow-x')) warnings.push('页面横向溢出增加。')
  if (layout.has('text-clipped')) warnings.push('文字裁切增加。')
  if (layout.has('text-overlap')) warnings.push('出现新的文字重叠。')
  if (layout.has('text-wrap')) warnings.push('文字新增折行，请核对行距。')
  if (next.nodes.some(n=>n.tightLines && !previous.get(n.selector)?.tightLines))
    warnings.push('相邻两行文字可能重叠。')
  if (next.nodes.some(n=>{
    const a=previous.get(n.selector)?.readingControl, b=n.readingControl
    return a && b && a.kind===b.kind && ((b.horizontal && !a.horizontal) || (b.vertical && !a.vertical))
  })) warnings.push('控件内的文字可能显示不全。')
  const moved=findings.find(f=>f.rule==='layout-shift')
  if (moved?.shift) {
    warnings.push(shiftWarning(moved.shift))
    onShift?.(moved)
  }
  const layoutRisk=warnings.length>prior
  if (findings.some(f=>f.level==='fail' && !['overflow-x','text-clipped','text-overlap','layout-shift'].includes(f.rule)))
    warnings.push('内容、状态或布局出现其他变化，请检查整屏。')
  const onlyContrast=contrastWarnings>0 && contrastWarnings===warnings.length
  const modes=new Set(readingRisks?.map(r=>r.mode))
  if (readingRisks && (crowd || clipped)) modes.add('normal')
  if (readingRisks) warnings.push(...readingRisks.map(r=>r.message))
  return {warnings,alternatives:batch?[]:trial.result().alternatives,readings,layoutRisk,onlyContrast,
    canTryColor:trial.canTryColor(),targetPairs:crowd?.pairs,riskModes:[...modes],firstWarningBoxes}
}

export function verifyDesignPatch(m: Measurement, changes: ResolvedChange[]) {
  const nodes = new Map(m.nodes.map(n => [n.selector,n]))
  for (const change of changes) {
    const node = nodes.get(change.selectors[0]!)
    if (!node || !onScreen(m,node)) throw new Error('修正后目标移出当前屏，请减少选择后再试')
    if (!applied(node,change)) throw new Error('修正后未达到目标值，请检查页面样式或减少选择后再试')
  }
}
