// 两个试算稿必须核对同一批文字，避免只比较冲突行的首个元素。
import { contrast, minimumContrast, onScreen } from './check.ts'
import { colorMath } from './color-math.ts'
import { hex } from './designmd.ts'
import type { Measurement, Node } from './measure.ts'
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

function score(nodes:Map<string,Node>,targets:Set<string>,ink:ResolvedChange) {
  let worst:{text:string;background:string;minimum:number;ratio:number;related:boolean}|undefined
  for (const selector of targets) {
    const n=nodes.get(selector)!
    const ratio=contrast(n),minimum=minimumContrast(n)
    const text=hex(n.style.color),background=n.backdrop && hex(n.backdrop)
    if (ratio===null || !text || !background) return
    // 混合正文和大字时，列出相对于各自门槛余量最少的位置。先按原始比值判定，再格式化。
    if (!worst || ratio/minimum<worst.ratio/worst.minimum) worst={text:text.toUpperCase(),background:background.toUpperCase(),minimum,ratio,related:!ink.selectors.includes(selector)}
  }
  if (worst) return {...worst,pass:worst.ratio>=worst.minimum,ratio:label(worst.ratio)}
}

export function compareInks(trial:InkTrial,base:Measurement,a:Measurement,b:Measurement,dark:boolean,original:Measurement) {
  const before=visible(base),left=visible(a),right=visible(b)
  const main=new Map(original.nodes.map(n=>[n.selector,n]))
  const targets=new Set([...trial.a.ink.selectors,...trial.b.ink.selectors])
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
