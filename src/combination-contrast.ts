// 两个试算稿必须核对同一批文字，避免只比较冲突行的首个元素。
import { contrast, minimumContrast, onScreen } from './check.ts'
import { colorMath } from './color-math.ts'
import { designInkOptions, eligibleInk, inkBackground } from './design-audit.ts'
import { hex } from './designmd.ts'
import type { Measurement, Node, PageTheme } from './measure.ts'
import type { ResolvedChange } from './patch.ts'
import type { combinationPlan } from './combination.ts'

export type InkTrial=NonNullable<ReturnType<typeof combinationPlan>['trial']>
const {label}=colorMath()
const visible=(m:Measurement)=>new Map(m.nodes.filter(n=>onScreen(m,n) && n.text).map(n=>[n.selector,n]))

// 只接受与目标一致的不透明颜色。旧方案的单色值可能是短十六进制或 rgb()。
function expected(ink:ResolvedChange,m:Measurement,dark:boolean) {
  const t=ink.themes
  if (t?.source) {
    if (m.pageTheme?.source!==t.source) return
    dark=m.pageTheme.dark
  }
  const value=t?(dark?t.dark:t.light):ink.value
  return (hex(value) ?? value.replace(/^#([a-f\d])([a-f\d])([a-f\d])$/i,'#$1$1$2$2$3$3')).toUpperCase()
}

export function inkScore(n:Node) {
  const ratio=contrast(n),minimum=minimumContrast(n)
  const text=hex(n.style.color),background=n.backdrop && hex(n.backdrop)
  if (ratio===null || !text || !background) return
  return {text:text.toUpperCase(),background:background.toUpperCase(),minimum,ratio,pass:ratio>=minimum}
}

type InkScore=NonNullable<ReturnType<typeof inkScore>>
export function displayScore<T extends InkScore & {selector?:string}>({ratio,selector,...value}:T) {
  return {...value,ratio:label(ratio)}
}

function score(nodes:Map<string,Node>,targets:Set<string>,ink:ResolvedChange) {
  let worst:(InkScore & {related:boolean;selector:string})|undefined
  for (const selector of targets) {
    const n=nodes.get(selector)
    if (!n) return
    const value=inkScore(n)
    if (!value) return
    // 混合正文和大字时，列出相对于各自门槛余量最少的位置。先按原始比值判定，再格式化。
    if (!worst || value.ratio/value.minimum<worst.ratio/worst.minimum) worst={...value,selector,related:!ink.selectors.includes(selector)}
  }
  return worst
}

// 每行已取相对门槛最弱的一处。跨画面仍用未截断的比值，避免把正文与大字按绝对值排序。
export function inkMargin(rows:{ratio:number;minimum:number}[]) {
  if (!rows.length) throw new Error('没有已验证的画面')
  const index=rows.reduce((i,r,j)=>r.ratio/r.minimum<rows[i].ratio/rows[i].minimum?j:i,0)
  const {ratio,minimum}=rows[index]
  return {index,percent:Math.floor(1000*ratio/minimum-1000)/10}
}

type InkPair={a:{ink:ResolvedChange};b:{ink:ResolvedChange}}
export function compareInks(trial:InkPair,base:Measurement,a:Measurement,b:Measurement,dark:boolean,original:Measurement,watched=new Set<string>()) {
  const before=visible(base),left=visible(a),right=visible(b)
  const main=new Map(original.nodes.map(n=>[n.selector,n]))
  const targets=watched
  for (const key of [...trial.a.ink.selectors,...trial.b.ink.selectors]) targets.add(key)
  for (const [ink,after,nodes] of [[trial.a.ink,a,left],[trial.b.ink,b,right]] as const) {
    if (base.pageTheme?.source!==after.pageTheme?.source || base.pageTheme?.dark!==after.pageTheme?.dark)
      return {error:'页面主题发生变化'}
    const color=expected(ink,after,dark)
    for (const selector of ink.selectors) {
      const n=nodes.get(selector), saved=main.get(selector)
      if (!n || !saved || n.kind!==saved.kind || n.text!==saved.text) return {error:'目标不可见或内容有变化'}
      if (!color || hex(n.style.color)?.toUpperCase()!==color) return {error:'文字色未生效或主题标记不符'}
    }
  }
  // 继承文字色、currentColor 底色和其他勾选的字号都可能改变原本可读的文字。
  for (const selector of new Set([...before.keys(),...left.keys(),...right.keys()])) {
    const n=before.get(selector),x=left.get(selector),y=right.get(selector)
    if (!n || !x || !y || x.text!==n.text || y.text!==n.text || x.kind!==n.kind || y.kind!==n.kind)
      return {error:'两版可见文字不一致'}
    if ([x,y].some(v=>v.style.color!==n.style.color || v.backdrop!==n.backdrop || minimumContrast(v)!==minimumContrast(n))) targets.add(selector)
  }
  const first=score(left,targets,trial.a.ink),second=score(right,targets,trial.b.ink)
  if (!first || !second) return {error:'无法确认文字颜色或背景'}
  return {a:first,b:second,count:targets.size}
}

export type InkChoice=Pick<ResolvedChange,'value'|'themes'>
export function chosenInk(ink:ResolvedChange,choice:InkChoice):ResolvedChange {
  return {...ink,value:choice.value,themes:choice.themes,reason:'两版文字色均有未达标画面，改用逐屏实测通过的规范色'}
}

// 每档必须兼顾两个来源。按较大的色差排序，避免勾选顺序影响结果。
function rankedShared(frames:Map<string,number>[],limit:number) {
  if (!frames.length) return []
  return [...frames[0].keys()].map(value=>({value,
    cost:Math.max(...frames.map(frame=>frame.get(value) ?? Infinity))}))
    .filter(x=>Number.isFinite(x.cost)).sort((a,b)=>a.cost-b.cost || a.value.localeCompare(b.value)).slice(0,limit)
}

type RankedInk={choice:InkChoice;light:number;dark:number}

export function paletteTrial(trial:InkTrial,spec?:string) {
  const a=trial.a.ink,b=trial.b.ink
  // 范围或主题开关不同，不能代替用户决定应影响哪些文字、何时切换。
  if (!spec || a.themes?.source!==b.themes?.source || !!a.themes!==!!b.themes ||
      a.selectors.length!==b.selectors.length || a.selectors.some(s=>!b.selectors.includes(s))) return
  const options=designInkOptions(spec)
  if (!options) return
  const frames:{dark:boolean;source?:PageTheme['source'];costs:Map<string,number>}[]=[]
  return {
    add(left:Measurement,right:Measurement,systemDark:boolean) {
      const source=a.themes?a.themes.source:left.pageTheme?.source
      const dark=source?!!left.pageTheme?.dark:systemDark
      const keys=new Set(a.selectors)
      const nodes=[left,right].flatMap(m=>m.nodes.filter(n=>keys.has(n.selector)))
      const backgrounds=nodes.map(inkBackground)
      const costs=new Map<string,number>()
      frames.push({dark,source,costs})
      if (nodes.length!==keys.size*2) return
      const rules=nodes.map(options)
      const choices=rules[0].filter(v=>rules.every(rule=>rule.includes(v)))
      const first=expected(a,left,systemDark),second=expected(b,right,systemDark)
      if (!first || !second) return
      const eligible=new Map(eligibleInk(first,choices,backgrounds).map(x=>[x.value,x.distance]))
      for (const {value,distance} of eligibleInk(second,[...eligible.keys()],backgrounds))
        costs.set(value,Math.max(distance,eligible.get(value)!))
    },
    // 只剔除失败画面实际用到的颜色，另一主题仍可沿用它。
    exclude(index:number,choice:InkChoice) {
      const frame=frames[index]
      const value=choice.themes?(frame.dark?choice.themes.dark:choice.themes.light):choice.value
      if (!frame.costs.delete(value)) throw new Error('候选色与检查画面不符，请重新比较。')
      return value
    },
    ranked(limit:number):RankedInk[] {
      if (!frames.length) return []
      if (!a.themes) {
        const common=rankedShared(frames.map(f=>f.costs),limit)
        if (common.length) return common.map(({value,cost})=>({choice:{value},light:cost,dark:cost}))
      }
      const source=frames[0].source
      if (frames.some(f=>f.source!==source)) return []
      // 每档只取预算内的前几名，避免展开整张色板的所有组合。
      const group=(dark:boolean)=>rankedShared(frames.filter(f=>f.dark===dark).map(f=>f.costs),limit)
      const light=group(false),dark=group(true)
      return light.flatMap(l=>dark.map(d=>({
        choice:{value:frames[0].dark?d.value:l.value,themes:{light:l.value,dark:d.value,...(source?{source}:{})}},
        light:l.cost,dark:d.cost
      }))).sort((x,y)=>Math.max(x.light,x.dark)-Math.max(y.light,y.dark) || (x.light+x.dark)-(y.light+y.dark))
    }
  }
}
