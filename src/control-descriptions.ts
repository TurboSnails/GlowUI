// 读 Chrome 实际暴露的说明，避免自行拼接 ID 或把已用于命名的 title 再算成说明。
import type { Page } from 'playwright-core'
import { issueLocation, type Finding, type IssueLocation } from './check.ts'
import { groupTargets, readGroupName, type ControlGroup } from './control-groups.ts'
import type { Measurement } from './measure.ts'
import { readControlError, type ControlError } from './control-errors.ts'
import { sha256 } from './store.ts'

export type Description = {
  /** 空字符串表示已检查且没有说明，null 表示采集失败。旧记录缺少整个字段。 */
  key:string|null
  hints?:IssueLocation[]
  variable?:true
}

export async function collectDescriptions(page:Page, m:Measurement, controls:{location:IssueLocation; description:Description; error?:ControlError; role?:string; groups?:ControlGroup[]}[]) {
  const nodes = new Map(m.nodes.map(n=>[n.structure ?? n.selector,n]))
  const groups=groupTargets(nodes,controls)
  const byPath=new Map(controls.filter(c=>{
    const node=nodes.get(c.location.path)
    if (node?.descriptionTargets) c.description.key=null
    if (node?.errorTargets && c.error) c.error.key=null
    return node?.descriptionTargets || node?.errorTargets
  }).map(c=>[c.location.path,c]))
  const targets=[...byPath.keys(),...groups.keys()]
  if (!targets.length) return
  const session = await page.context().newCDPSession(page).catch(()=>null)
  if (!session) return
  try {
    const {root} = await session.send('DOM.getDocument',{depth:0})
    // 不传输整棵无障碍树。限制并发，尤其是同页有大量含 title 的链接时。
    for (let i=0;i<targets.length;i+=16) {
      // 单个控件被替换时仍然读取其他控件。为失败的控件保留 null，不能推断说明已丢失。
      await Promise.allSettled(targets.slice(i,i+16).map(async path=>{
        const {nodeId} = await session.send('DOM.querySelector',{nodeId:root.nodeId,selector:path})
        if (!nodeId) return
        const {nodes:ax} = await session.send('Accessibility.getPartialAXTree',{nodeId,fetchRelatives:false})
        if (!ax.length) return
        const group=groups.get(path)
        if (group) return readGroupName(group,ax[0]!,m,nodes)
        const {description,error}=byPath.get(path)!
        const measured=nodes.get(path)!
        const properties=ax[0]!.properties ?? []
        if (measured.errorTargets && error && !ax[0]!.ignored) {
          // 单独处理错误关系，不能因其中一段提示读取失败而丢掉普通读屏说明。
          try {Object.assign(error,await readControlError(session,properties,measured.errorTargets,m,nodes))}
          catch {error.key=null}
        }
        if (!measured.descriptionTargets) return
        const text = String(ax[0]!.description?.value ?? '').replace(/\s+/g,' ').trim()
        description.key = text ? sha256(text) : ''
        if (!text || !ax[0]!.properties?.some(p=>p.name==='describedby')) return
        const hints:IssueLocation[] = []
        for (const path of measured.descriptionTargets) {
          const n=nodes.get(path)
          if (!n?.seen) continue
          const hint=issueLocation(m,n,n.shownRect ?? n.rect)
          if (hint.box) hints.push({...hint,path})
          if (hints.length===3) break
        }
        if (hints.length) description.hints=hints
      }))
    }
  } catch {
    // 协议不可用或结构在测量后改变，未读到的控件保留“无法判断”。
  } finally { await session.detach().catch(()=>{}) }
}

type Sample = {location:IssueLocation; description?:Description}
export function descriptionFinding(from:Sample,to:Sample,label:string,previous:boolean):Finding|undefined {
  const old=from.description, next=to.description
  if (!old || !next || old.key==='' || old.key===next.key && old.key!==null) return
  if (old.key===null || next.key===null) return {
    rule:'control-description-unavailable',level:'warn',locations:[to.location],
    message:label+'的读屏说明未能完整读取，请手动核对。',
  }
  if (old.variable || next.variable) return {
    rule:'control-description-variable',level:'warn',locations:[to.location],
    message:label+'的读屏说明在重复加载时也会变化，请在相同状态下核对。',
  }
  const locations:IssueLocation[]=previous ? [
    {...from.location,source:'previous',annotation:'described'},
    ...(old.hints ?? []).map((hint):IssueLocation=>({...hint,source:'previous',annotation:'hint'})),
  ] : [to.location]
  return {
    rule:'control-description',level:'warn',locations,
    message:label+'的读屏说明'+(next.key?'发生变化':'已丢失')+'。请核对说明内容和关联方式。',
  }
}
