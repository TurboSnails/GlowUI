// 分享清单只使用规则、实测尺寸和数字位置。不要拼入页面文字、路径、原始提示或导入记录中的自定义名称。
import { existsSync,writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { byViewport,groupFindings,sampleKey,sampleName,schemeName } from './comparison-issues.ts'
import type { ComparisonDelta } from './comparison-recheck.ts'
import type { ComparisonSet,Report } from './scene.ts'
import type { Finding } from './check.ts'
import { ruleLabel } from './rule-label.ts'

const advice:[RegExp,string][]=[
  [/^overflow-x$/, '在对应宽度滚到页面右侧，排查超宽元素和固定宽度。'],
  [/contrast/, '在对应配色下核对文字与背景的对比度，留意图片和半透明背景。'],
  [/^link-/, '核对链接是否可见、目标地址和打开方式是否符合预期。'],
  [/^tab-excluded$/, '核对负 tabindex 或 inert 区域是否影响键盘操作，检查是否有等效入口。'],
  [/^tab-backtrack$/, '按 Tab 走到这两步，再按 Shift+Tab 返回，确认焦点移动符合操作顺序。'],
  [/^(tab-|focus-)/, '分别用 Tab 和 Shift+Tab 走查操作顺序，确认焦点可见且没有被遮挡。'],
  [/^pointer-/, '点击目标的中心和边缘，核对实际响应的控件。'],
  [/^field-radio/, '在测试页依次选择两个选项，检查第一项是否应当保持选中。'],
  [/^field-label/, '点击标签，核对获得焦点或被选中的控件。'],
  [/^field-(upload|accept|capture)/, '用测试文件核对文件类型、张数和相机入口。'],
  [/^field-(autofill|keyboard)/, '用测试资料在手机上检查键盘类型和自动填充。'],
  [/^form-/, '在测试环境分别按 Enter 和点击提交，核对目标与提交字段。'],
  [/^field-/, '用相同测试数据核对可填写状态、可选项和校验结果。'],
  [/^details-(exclusive|independent)/, '依次展开两个标题，核对前一项是否应自动收起。'],
  [/^details-/, '先核对初始展开状态，再用空格切换标题，检查展开后的内容。'],
  [/^overlay-/, '用 Enter 打开弹层，核对内容、关闭操作和焦点返回位置。'],
  [/^image-name-|^axe-.*img|^axe-image-alt/, '用读屏软件按图片导航，核对每张图与其说明。'],
  [/^control-|^axe-/, '用键盘和读屏软件核对名称、提示及操作是否与画面一致。'],
  [/^reduced-motion$/, '启用减少动态效果后重载，检查动画能否暂停或隐藏。'],
  [/^asset-|^image-broken/, '补齐两版依赖的本地素材后重新比较。'],
  [/^text-|^clipped$/, '对照两版的文字、顺序和换行，检查是否有内容被隐藏或裁切。'],
  [/^structure$/, '核对两版出现和消失的元素，检查布局切换条件。'],
  [/^image-size$/, '用相同的视口和截图倍率重新截图。'],
]

function position(f:Finding) {
  if (f.rule==='tab-backtrack' && f.locations?.length===2 && f.locations.every(p=>Number.isSafeInteger(p.tabStep)))
    return f.locations.map(p=>'Tab '+p.tabStep).join(' → ')
  const step=f.locations?.[0]
  if (step && Number.isSafeInteger(step.tabStep)) return (step.source==='previous'?'改前':'改后')+(step.tabStep?' Tab '+step.tabStep:'初始焦点')
  const first=f.locations?.find(p=>p.box)
  const ordinal=f.ordinal && Number.isSafeInteger(f.ordinal)?'第 '+f.ordinal+' 个'+(f.rule.startsWith('link-')?'链接':f.rule==='field-label'?'标签':'控件'):''
  if (!first?.box) return ordinal
  const {x,y,w,h}=first.box
  const index=(center:number)=>Math.max(0,Math.min(2,Math.floor(center*0.03)))
  const area=['左上','上方','右上','左侧','中央','右侧','左下','下方','右下'][index(y+h/2)*3+index(x+w/2)]
  return [(first.source==='previous'?'改前':'改后')+'画面'+area,ordinal].filter(Boolean).join(' · ')
}

function changes(delta:ComparisonDelta) {
  const count=(items:ComparisonDelta['added'])=>items.reduce((n,item)=>n+(item.count ?? 1),0)
  const rows=['### 复查变化','',
    '本次新增 '+count(delta.added)+' · 仍检出 '+count(delta.kept)+' · 本次未检出 '+count(delta.absent)]
  // 已消失的条目不再作为待办。旧记录可以包含未知规则，只展示本机认识的名称。
  const absent=Map.groupBy(delta.absent,({rule})=>ruleLabel(rule)===rule?'其他检查项':ruleLabel(rule))
  if (absent.size) rows.push('')
  for (const [label,items] of absent) {
    const sizes=[...new Set(items.sort(byViewport).map(sampleName))]
    rows.push('- 本次未检出'+label+' · '+sizes.join('、'))
  }
  rows.push('',(delta.legacy?'旧记录仅按检查项对照。':'按尺寸和配色分别统计，有位置时逐处计数。')+'未检出不代表已修复。','')
  return rows
}

export function comparisonChecklist(report:Report|ComparisonSet) {
  const record=report.recheck
  const rows='results' in report ? [...report.results].sort(byViewport) : [{...report,size:record?.rows[0]?.size ?? ''}]
  const groups=groupFindings(rows)
  const paired=report.colorScheme==='both'
  const lookup=new Map(rows.map(r=>[sampleKey(paired?r:{size:r.size}),r]))
  const verdict={pass:'通过',manual:'需人工确认',fail:'不通过'}[report.verdict]
  const lines=['## GlowUI 界面检查 · '+verdict,'']
  let coverage=''
  if (record) {
    const screens=[...new Set(rows.map(r=>sampleName({size:r.size})))]
    const sizes=screens.length>4 ? screens.length+' 个尺寸' : screens.join('、')
    if (screens.length>4) coverage='实测尺寸包括 '+screens.join('、')+'。'
    const keyboard=record.tabs?'最多检查 '+record.tabs+' 个焦点':'跳过键盘检查'
    lines.push('实测 '+sizes+' · '+schemeName(report.colorScheme ?? record.colorScheme ?? 'light')+' · '+keyboard,'')
    const partial=rows.filter(r=>r.keyboard && (!r.keyboard.beforeComplete || !r.keyboard.afterComplete))
    for (const [extend,items] of Map.groupBy(partial,r=>!!r.keyboard?.coverage?.canExtend)) {
      const scope=items.map(r=>sampleName(paired?r:{size:r.size})).join('、')
      lines.push(scope+' 键盘路径未走完。'+(extend?'可提高到 100 个焦点后重新比较。':'请继续手动核对。'),'')
    }
  }
  const delta='delta' in report ? report.delta : undefined
  const added=Map.groupBy(delta?.added ?? [],hit=>hit.rule)
  if (delta) lines.push(...changes(delta))
  if (!groups.length) lines.push('本次未检出需要处理的变化。')
  for (const level of ['fail','warn'] as const) {
    const list=groups.filter(g=>g.level===level)
      .sort((a,b)=>Number(added.has(b.rule))-Number(added.has(a.rule)))
    if (!list.length) continue
    lines.push(level==='fail'?'### 不通过':'### 需人工确认','')
    for (const {matches,label,rule} of list) {
      const fresh=new Set(added.get(rule)?.map(sampleKey))
      const sizes=(severity:string)=>matches.filter(m=>m.level===severity)
        .map(m=>sampleName(m)+(fresh.has(sampleKey(m))?'（有新增）':'')).join('、')
      const secondary=level==='fail' && sizes('warn')
      const scope=record?' · '+sizes(level)+(secondary?' · 需确认 '+secondary:''):''
      lines.push('- [ ] **'+label+'**'+scope)
      const action=advice.find(([pattern])=>pattern.test(rule))?.[1] ?? '并排查看两版画面，核对变化是否在预期范围内。'
      let example=''
      const examples=fresh.size ? [...matches].sort((a,b)=>Number(fresh.has(sampleKey(b)))-Number(fresh.has(sampleKey(a)))) : matches
      for (const m of examples) {
        if (m.level!==level) continue
        const row=lookup.get(sampleKey(m))!
        const where=m.indexes.map(i=>row.findings[i]!).filter(f=>f.level===level).map(position).find(Boolean)
        if (where) {
          example='示例见'+(matches.length>1?' '+sampleName(m)+' ':'')+where+'。'
          break
        }
      }
      lines.push('  - '+example+action)
    }
    lines.push('')
  }
  if (coverage) {
    if (lines.at(-1)) lines.push('')
    lines.push(coverage)
  }
  return lines.join('\n').trimEnd()+'\n'
}

export function checklistPath(output:string) {
  if (!/\.(md|markdown)$/i.test(output)) throw new Error('--markdown 请指定新的 .md 文件，或用 - 写到标准输出')
  const path=resolve(output)
  if (existsSync(path)) throw new Error('检查清单文件已存在，请换个文件名')
  return path
}

export function saveChecklist(path:string,markdown:string) {
  writeFileSync(path,markdown,{flag:'wx',mode:0o600})
}
