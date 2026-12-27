// 只读已经渲染的页面，不点击、不聚焦。控件名称只在内存中使用，报告只使用结构路径。
import type axe from 'axe-core'
import type { Page } from 'playwright-core'
import { issueLocation, type Finding, type IssueLocation } from './check.ts'
import { collectDescriptions, descriptionFinding, type Description } from './control-descriptions.ts'
import type { Measurement } from './measure.ts'
import { sha256 } from './store.ts'

const roles = {
  button:'按钮', link:'链接', checkbox:'复选框', radio:'单选框', switch:'开关', tab:'选项卡',
  combobox:'组合框', listbox:'列表框', textbox:'输入框', searchbox:'搜索框', slider:'滑块',
  spinbutton:'数值框', menuitem:'菜单项', menuitemcheckbox:'复选菜单项', menuitemradio:'单选菜单项',
}
export type Control = {
  role:keyof typeof roles; key:string; location:IssueLocation
  // 旧记录只有角色与名称的联合摘要，无法区分空名称和改名。
  description?:Description
  named?:boolean; textKey?:string; anchor?:string; variable?:true
}

// auditPage 已注入 axe。复用测量得到的裁切范围，纵向移出首屏的控件仍可参与配对。
export async function collectControls(page:Page, m:Measurement): Promise<Control[] | undefined> {
  const candidates = m.nodes.filter(n => {
    if (!n.control || !n.seen) return false
    const r = n.shownRect ?? n.rect
    return r.w > 0 && r.h > 0 && r.x < m.width && r.x + r.w > 0 &&
      r.y + r.h > 0 && r.y < m.scrollHeight && (!n.pinned || r.y < m.top + m.height && r.y + r.h > m.top)
  })
  if (!candidates.length) return []
  const names = await page.evaluate(({paths, roles}) => {
    const engine = (globalThis as typeof globalThis & { axe: typeof axe }).axe
    // 当前 axe-core 的类型声明没有列出 getRole。
    const aria = engine.commons.aria as typeof engine.commons.aria & {getRole(el:Element):string | null}
    engine.setup(document)
    try {
      return paths.flatMap((path,i) => {
        const el = document.querySelector(path)
        if (!el) throw new Error('测量后页面结构已变化')
        if (el.matches(':disabled') || el.closest('[inert],[aria-disabled="true" i]')) return []
        const role = aria.getRole(el)
        if (!role || !roles.includes(role)) return []
        const name = engine.commons.text.accessibleText(el).replace(/\s+/g,' ').trim()
        const text = el instanceof HTMLElement && !el.matches('input,select,textarea,[contenteditable]')
          ? el.innerText.replace(/\s+/g,' ').trim() : ''
        return [{i,role,name,text}]
      })
    } catch {
      // 动态页面在测量后换了节点、选择器无法解析等情况，不能把不完整的清单当成零个控件。
      return undefined
    } finally { engine.teardown() }
  }, {paths:candidates.map(n => n.structure ?? n.selector),roles:Object.keys(roles)})
  const controls = names?.map(({i,role,name,text}) => {
    const n = candidates[i]!, location = issueLocation(m,n,n.shownRect ?? n.rect)
    location.path = n.structure ?? n.selector
    const key = sha256(JSON.stringify([role, name || null, name ? null : location.path]))
    const anchor = /^#[a-z_-]+$/i.test(n.selector) ? sha256(n.selector) : undefined
    return {role:role as keyof typeof roles, key, location, named:!!name, textKey:sha256(text), anchor, description:{key:''}}
  })
  if (controls) await collectDescriptions(page,m,controls)
  return controls
}

// 同名操作可能出现多次。只有两版中各自唯一，才有依据指向另一个控件。
function uniqueControls(controls:Control[]) {
  const result = new Map<string,Control|null>()
  for (const c of controls) result.set(c.key,result.has(c.key) ? null : c)
  return result
}

// 名称集合相同也可能贴错了按钮。按唯一的稳定 ID 或结构位置配对，再核对可见文字。
function* alignedControls(before:Control[], after:Control[]) {
  const index = new Map(before.map(c=>[c.anchor ?? c.location.path,c]))
  const ordinals = new Map<string,number>()
  for (const to of after) {
    const ordinal = (ordinals.get(to.role) ?? 0) + 1
    ordinals.set(to.role,ordinal)
    const from = index.get(to.anchor ?? to.location.path)
    if (!from?.textKey || from.textKey !== to.textKey) continue
    yield {from,to,ordinal,role:from.role!==to.role}
  }
}

// 只把两边都有名称的变化算作改名，空名称交给 axe 的缺名检查。
const renamedControl = (from:Control,to:Control) => from.named && to.named && from.key!==to.key
export function controlChanges(before:Control[], after:Control[], previous=true) {
  const changes:{from:Control; to:Control; ordinal:number; finding:Finding}[] = []
  for (const {from,to,ordinal,role} of alignedControls(before,after)) {
    if (!role) {
      const finding = descriptionFinding(from,to,`第 ${ordinal} 个${roles[to.role]}`,previous)
      if (finding) changes.push({from,to,ordinal,finding})
    }
    if (!role && !renamedControl(from,to)) continue
    const variable = from.variable || to.variable
    changes.push({from,to,ordinal,finding:{
      rule:variable ? 'control-variable' : role ? 'control-role' : 'control-name', level:'warn', locations:[to.location],
      message:variable ? `重复加载时，第 ${ordinal} 个${roles[to.role]}的角色或无障碍名称不稳定，请在相同状态下核对。`
        : role ? `控件角色从${roles[from.role]}变为${roles[to.role]}，请核对操作和键盘行为。`
        : `第 ${ordinal} 个${roles[to.role]}的无障碍名称已变化，请核对读屏时的名称与操作是否相符。`,
    }})
  }
  const renamed = changes.filter(c=>c.finding.rule==='control-name')
  if (renamed.length > 1) {
    const old = uniqueControls(before), current = uniqueControls(after)
    const byControl = new Map(renamed.map(c=>[c.from,c]))
    for (const {from,to,ordinal,finding} of renamed) {
      const other = old.get(to.key)
      const pair = other && byControl.get(other)
      if (pair && old.get(from.key) === from && current.get(to.key) === to && current.get(from.key) === pair.to) {
        finding.message = `第 ${ordinal} 个${roles[to.role]}的无障碍名称可能和第 ${pair.ordinal} 个互换了。请核对两个控件的读屏提示。`
      }
    }
  }
  return changes
}

export function noteVariableControls(sample?:Control[], other?:Control[]) {
  if (!sample || !other) return
  for (const {from,to,role} of alignedControls(sample,other)) {
    if (role || renamedControl(from,to)) from.variable=true
    if (from.description && to.description && from.description.key!==to.description.key) from.description.variable=true
  }
}

export function semanticFindings(before?:Control[], after?:Control[], previous=true):Finding[] {
  if (!before || !after) return [{rule:'controls-unavailable',level:'warn',message:'未能完整对照控件角色和无障碍名称，请手动核对。'}]
  return controlChanges(before,after,previous).map(change=>change.finding)
}

// 同名控件逐个核对。先保留仍在原位置的，再允许其余控件调序、换容器或滚到下一屏。
export function missingControls(before:Control[], after:Control[]): Control[] {
  let pending = before
  const available = new Set(after)
  for (const exact of [true,false]) {
    const byKey = new Map<string, Control[]>()
    const key = (c:Control) => exact ? c.key + ':' + c.location.path : c.key
    for (const c of available) {
      const k = key(c)
      if (!byKey.has(k)) byKey.set(k,[])
      byKey.get(k)!.push(c)
    }
    pending = pending.filter(c => {
      const match = byKey.get(key(c))?.pop()
      if (!match) return true
      available.delete(match)
      return false
    })
  }
  return pending
}

export type ControlSample = { size:string; controls?:Control[]; findings:Finding[] }
type Gap = { control:Control; finding:Finding }
const incomplete = new Set(['unstable_page','too-wide','empty','login','external-request','restless','covered'])
export const reliableControls = (row:Pick<ControlSample,'controls'|'findings'>) =>
  row.controls && !row.findings.some(f => incomplete.has(f.rule)) ? row.controls : undefined

/** 限同高同配色，在最多 5 个整数宽度的小区间内找两端都有、中间减少的操作。只报告实测过的尺寸。 */
export function controlGaps(rows:ControlSample[], row:ControlSample): Gap[] {
  const now = reliableControls(row)
  if (!now) return []
  const [width, height] = row.size.split('x'), limit = 5
  const near = rows.flatMap(other => {
    const [w,h] = other.size.split('x')
    const controls = reliableControls(other)
    if (height !== h || !controls || width === w || Math.abs(+w - +width) > limit) return []
    return [{size:other.size, width:+w, extra:missingControls(controls,now)}]
  }).sort((a,b) => Math.abs(a.width - +width) - Math.abs(b.width - +width))
  const gaps: Gap[] = []
  // 每个同名操作最多取两个端点的较小数量，优先采用距离近的证据。
  const seen = new Map<string,number>()
  for (const right of near.filter(x=>x.width > +width)) {
    const counts = new Map<string,number>()
    for (const c of right.extra) counts.set(c.key,(counts.get(c.key) ?? 0)+1)
    for (const left of near.filter(x=>x.width < +width && right.width-x.width-1 <= limit)) {
      const occurrence = new Map<string,number>()
      for (const control of left.extra) {
        const i = (occurrence.get(control.key) ?? 0)+1
        occurrence.set(control.key,i)
        if (i > (counts.get(control.key) ?? 0) || i <= (seen.get(control.key) ?? 0)) continue
        seen.set(control.key,i)
        gaps.push({control, finding:{ rule:'control-gap', level:'warn',
          message:`${left.width} 和 ${right.width} 像素宽时都有的${roles[control.role]}，在此宽度未匹配到。请核对切换条件和替代入口。`,
          locations:[{...control.location,neighbor:left.size}] }})
      }
    }
  }
  return gaps
}

// 同一控件既在切换处缺失又在复查时消失，只提醒一次。能定位时优先标回同尺寸的对照图。
export function controlFindings(gaps:Gap[], lost:Control[]) {
  const pending = new Map<string,Control[]>()
  for (const control of lost) {
    if (!pending.has(control.key)) pending.set(control.key,[])
    pending.get(control.key)!.push(control)
  }
  const previous = (c:Control): IssueLocation => ({...c.location,source:'previous'})
  const local = gaps.map(({control,finding}) => {
    const old = pending.get(control.key)?.shift()
    return old ? {...finding, locations:[previous(old)]} : {...finding, message:finding.message+'路径来自较窄的页面。'}
  })
  const relative:Finding[] = [...pending.values()].flat().map(c => ({
    rule:'control-missing', level:'warn', locations:[previous(c)],
    message:`对照页的${roles[c.role]}未匹配到，请确认是否改名、隐藏、禁用或移入菜单。`,
  }))
  return {local,relative}
}
