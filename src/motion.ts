import { issueLocation, type Finding } from './check.ts'
import type { Measurement } from './measure.ts'

type Effect = {
  part: 'element' | 'before' | 'after' | 'svg'
  kind: 'movement' | 'rotation' | 'scale' | 'transform' | 'background' | 'opacity'
  loop: boolean
}
export type MotionSample = { index:number; path:string; effects:Effect[] }

// 本函数由浏览器直接执行。先记下仍在播放的效果，再按截图规则固定画面。
// 只在页面内用元素对象关联，不带出关键帧、动画名、样式值或控件文字。
export function settleAnimations() {
  const motion=new Map<Element,Effect[]>()
  const reduce=matchMedia('(prefers-reduced-motion: reduce)').matches
  const inspect=(animation:Animation,effect:KeyframeEffect,timing:ComputedEffectTiming)=>{
    if (!reduce || animation instanceof CSSTransition || animation.playState!=='running' || !animation.playbackRate) return
    const duration=Number(timing.activeDuration)
    const active=duration+Math.min(0,timing.delay ?? 0)+Math.min(0,timing.endDelay ?? 0)
    if (!(active/Math.abs(animation.playbackRate)>5000)) return
    const target=effect.target
    if (!target || !target.checkVisibility({visibilityProperty:true})) return
    const pseudo=effect.pseudoElement
    if (pseudo && pseudo!=='::before' && pseudo!=='::after') return
    if (pseudo) {
      const style=getComputedStyle(target,pseudo)
      if (style.display==='none' || style.visibility!=='visible' || ['none','normal'].includes(style.content)) return
    }
    const svg=target instanceof SVGElement && target.ownerSVGElement
    const host=svg || target
    const part:Effect['part']=svg?'svg':pseudo==='::before'?'before':pseudo==='::after'?'after':'element'
    const loop=duration===Infinity
    const frames=effect.getKeyframes()
    const values=new Map<string,Set<string>>()
    for (const frame of frames) for (const [prop,value] of Object.entries(frame)) {
      if (typeof value!=='string' || !/^(transform|translate|rotate|scale|offsetDistance|top|bottom|left|right|backgroundPosition[XY]?|opacity)$/.test(prop)) continue
      if (!values.has(prop)) values.set(prop,new Set())
      values.get(prop)!.add(value)
    }
    for (const [prop,steps] of values) {
      if (steps.size<2) continue
      let kind:Effect['kind']='movement'
      if (prop==='opacity') kind='opacity'
      else if (prop.startsWith('background')) kind='background'
      else if (prop==='rotate') kind='rotation'
      else if (prop==='scale') kind='scale'
      else if (prop==='transform') {
        const names=[...steps].filter(step=>step!=='none')
        if (names.every(step=>/^rotate\w*\([^()]*\)$/.test(step))) kind='rotation'
        else if (names.every(step=>/^scale\w*\([^()]*\)$/.test(step))) kind='scale'
        else if (!names.every(step=>/^translate\w*\([^()]*\)$/.test(step))) kind='transform'
      }
      // 单次淡入、淡出不算反复变化。
      if (kind==='opacity' && !(Number(timing.iterations)>1)) continue
      const list=motion.get(host) ?? []
      const same=list.find(e=>e.part===part && e.kind===kind)
      if (same) same.loop ||= loop
      else list.push({part,kind,loop})
      motion.set(host,list)
    }
  }
  for (const animation of document.getAnimations()) {
    if (!(animation.timeline instanceof DocumentTimeline) || !(animation.effect instanceof KeyframeEffect)) continue
    const timing=animation.effect.getComputedTiming()
    try {inspect(animation,animation.effect,timing)} catch { /* 浏览器可能不支持读取部分效果的关键帧。 */ }
    try {
      if (timing.endTime===Infinity) animation.cancel()
      else animation.finish()
    } catch { /* 倒放或停住的动画不能直接结束。 */ }
  }
  // 伪元素没有独立的测量节点。排除本来就透明的装饰，保留会自行改变透明度的动画。
  for (const [host,effects] of motion) {
    const visible=effects.filter(e=>e.part==='element' || e.part==='svg' || e.kind==='opacity' ||
      Number(getComputedStyle(host,'::'+e.part).opacity)>0)
    if (visible.length) motion.set(host,visible)
    else motion.delete(host)
  }
  return motion
}

const labels={movement:'移动',rotation:'旋转',scale:'缩放',transform:'变形',background:'背景滚动',opacity:'反复改变透明度'}
const parts={element:'元素',before:'前置装饰',after:'后置装饰',svg:'图形内部'}
export function motionFindings(m:Measurement,prior:MotionSample[]=[]):Finding[] {
  if (!m.motion?.length) return []
  const previous=new Map(prior.map(entry=>[entry.path,entry.effects]))
  const findings:Finding[]=[]
  for (const {index,path,effects} of m.motion) {
    const earlier=previous.get(path) ?? []
    const added=effects.filter(e=>!earlier.some(p=>e.part===p.part && e.kind===p.kind && (!e.loop || p.loop)))
    if (!added.length) continue
    const node=m.nodes[index]!
    const details=added.map(e=>parts[e.part]+labels[e.kind]+(e.loop?'（无限循环）':'（超过 5 秒）'))
    findings.push({rule:'reduced-motion',level:'warn',locations:[{...issueLocation(m,node,node.rect),path}],
      message:'开启“减少动态效果”后仍有持续动画：'+details.join('、'),
      testHint:'截图已固定动画。请在系统开启“减少动态效果”后重载页面，确认动效是否必要，以及能否暂停、停止或隐藏。'})
  }
  return findings
}
