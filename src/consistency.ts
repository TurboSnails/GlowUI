// 只保存对照需要的计算样式与截图坐标。页面文案、元素 ID 和完整类名路径不进入记录。
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { issueLocation, onScreen } from './check.ts'
import { hex } from './designmd.ts'
import type { Measurement, Node, Rect } from './measure.ts'
import type { Project } from './project.ts'
import { loadRun, runDir, sha256, storedPath, writeJson, type Run } from './store.ts'

type Values = Record<string,string>
type Group = { key:string; name:string; marked:boolean; count:number; boxes:Rect[]; values:Values; mixed:string[] }
type Evidence = { width:number; height:number; dark:boolean; image:string; groups:Group[] }
type ComparedPage = { page:number; evidence:Evidence }
type Sample = { page:number; count:number; boxes:Rect[]; values:Values }
type Difference = { name:string; marked:boolean; samples:Sample[] }

const sides = ['top','right','bottom','left']
const corners = ['top-left','top-right','bottom-right','bottom-left']
function shorthand([a,b,c,d]:string[]) {
  return b!==d ? [a,b,c,d].join(' ') : a!==c ? [a,b,c].join(' ') : a!==b ? a+' '+b : a
}
function styles(n:Node, typography:boolean, label:Node|undefined):Values {
  const s=n.style, values:Values={}
  if (label?.text && (typography || (!n.designTypography && !label.designTypography))) {
    const text=label.style
    values['字号']=text['font-size']
    values['字重']=text['font-weight']
    values['行高']=text['line-height']
    values['字距']=text['letter-spacing']
    if (label.fontFamily) values['首选字体']=label.fontFamily.split(',')[0].trim().replace(/^['"]|['"]$/g,'')
  }
  if (!typography) {
    const color=(v:string)=>hex(v)?.toUpperCase() ?? v
    if (label?.text) values['文字颜色']=color(label.style.color)
    else if (n.usesColor) values['文字颜色']=color(s.color)
    if (s['background-image']==='none') values['背景色']=color(s['background-color'])
    values['内边距']=shorthand(sides.map(k=>s['padding-'+k]))
    values['圆角']=shorthand(corners.map(k=>s['border-'+k+'-radius']))
    if (n.gapLayout) values['排列间距']=s['row-gap']+' '+s['column-gap']
  }
  return values
}

export function styleEvidence(m:Measurement,png:Buffer,dark:boolean):Evidence {
  const groups=new Map<string,Group>()
  for (const n of m.nodes) {
    if (!onScreen(m,n) || n.rect.w<=1 || n.rect.h<=1) continue
    if (!n.designTypography && !n.designComponent && !n.sharedControl) continue
    const {box}=issueLocation(m,n,n.shownRect ?? n.rect)
    if (!box) continue
    const label=n.sharedLabel===undefined ? n : m.nodes[n.sharedLabel]
    const visibleLabel=label && onScreen(m,label) ? label : undefined
    function add(kind:string,identity:string,name:string) {
      const key=sha256(JSON.stringify([kind,identity,n.state]))
      const values=styles(n,kind==='type',visibleLabel)
      let group=groups.get(key)
      if (!group) {
        const state=n.state.split(' ').filter(part=>/^(checked|selected|disabled|aria-[a-z]+=(true|false|page|step|location|date|time|mixed))$/.test(part)).join(' ')
        group={key,name:state ? name+'（'+state+'）' : name,marked:kind!=='control',count:0,boxes:[],values,mixed:[]}
        groups.set(key,group)
      } else {
        // 同一页有多个变体时，只跳过有歧义的属性，其他仍可核对。
        for (const prop of Object.keys(group.values)) {
          if (group.values[prop]!==values[prop]) {
            if (Object.hasOwn(values,prop)) group.mixed.push(prop)
            delete group.values[prop]
          }
        }
      }
      group.count++
      if (group.boxes.length<6) group.boxes.push(box!)
    }
    if (n.designTypography && visibleLabel?.text) add('type',n.designTypography,'排版 · '+n.designTypography)
    if (n.designComponent) add('component',n.designComponent,'组件 · '+n.designComponent)
    else if (n.sharedControl) add('control',JSON.stringify([n.kind,n.sharedControl]),'同结构控件 · '+n.kind.split('>').at(-1)!.slice(0,64))
  }
  return {width:m.width,height:m.height,dark,image:sha256(png),groups:[...groups.values()]}
}

export function compareStyles(pages:ComparedPage[], focus?:number) {
  const matches=new Map<string,{page:number;group:Group}[]>()
  for (const {page,evidence} of pages) for (const group of evidence.groups) {
    if (!matches.has(group.key)) matches.set(group.key,[])
    matches.get(group.key)!.push({page,group})
  }
  let compared=0, ambiguous=0
  const differences:Difference[]=[]
  for (const hits of matches.values()) {
    if (hits.length<2 || (focus!==undefined && !hits.some(x=>x.page===focus))) continue
    if (hits.some(x=>x.group.mixed.length)) ambiguous++
    const first=hits[0].group
    const common=Object.keys(first.values).filter(k=>hits.every(x=>Object.hasOwn(x.group.values,k)))
    if (!common.length) continue
    compared++
    const keys=common.filter(k=>hits.some(x=>x.group.values[k]!==first.values[k]))
    if (!keys.length) continue
    differences.push({name:first.name,marked:first.marked,samples:hits.map(({page,group})=>({
      page,count:group.count,boxes:group.boxes,values:Object.fromEntries(keys.map(k=>[k,group.values[k]])),
    }))})
  }
  differences.sort((a,b)=>Number(b.marked)-Number(a.marked) || b.samples.length-a.samples.length)
  return {compared,ambiguous,differences}
}

function validGroups(groups:Group[]) {
  if (!Array.isArray(groups)) return false
  const keys=new Set<string>()
  for (const g of groups) {
    if (!g || typeof g.key!=='string' || keys.has(g.key) || typeof g.name!=='string' || typeof g.marked!=='boolean'
      || !Number.isSafeInteger(g.count) || g.count<1 || !Array.isArray(g.mixed)
      || !g.values || typeof g.values!=='object' || Array.isArray(g.values) || Object.values(g.values).some(v=>typeof v!=='string')
      || !Array.isArray(g.boxes) || g.boxes.length!==Math.min(g.count,6)
      || g.boxes.some(b=>!b || ![b.x,b.y,b.w,b.h].every(Number.isFinite) || b.x<0 || b.y<0 || b.w<=0 || b.h<=0 || b.x+b.w>100.001 || b.y+b.h>100.001)) return false
    keys.add(g.key)
  }
  return true
}

const file=(r:Run)=>storedPath(join(runDir(r.case,r.id),'shared-styles.json'))
export function saveStyles(r:Run,m:Measurement,png:Buffer,dark:boolean) {
  writeJson(file(r),styleEvidence(m,png,dark))
}

export function projectStyles(p:Project, focus?:{page:number;run:Run}) {
  const selected=p.pages.flatMap((x,page)=>{
    const run=page===focus?.page ? focus.run.id : x.approved
    return run ? [{page,path:x.path,run}] : []
  })
  if (selected.length<2) throw new Error('请先通过另一页的方案，再对照跨页样式')
  const size=p.viewport,dark=p.colorScheme==='dark'
  const pages:ComparedPage[]=[], skipped:{page:number;reason:string;missing?:boolean}[]=[]
  for (const {page,run:id} of selected) {
    try {
      const x=p.pages[page]
      const run=loadRun(x.case,id)
      if (run.id!==id || run.case!==x.case || run.status==='failed' || run.replaced) throw new Error()
      const path=file(run)
      if (!existsSync(path)) { skipped.push({page,reason:'缺少出稿时的样式记录',missing:true}); continue }
      const evidence:Evidence=JSON.parse(readFileSync(path,'utf8'))
      if (evidence.width!==size.width || evidence.height!==size.height || evidence.dark!==dark) {
        skipped.push({page,reason:'尺寸或配色不同'}); continue
      }
      if (evidence.image!==sha256(readFileSync(storedPath(join(runDir(run.case,run.id),'after.png'))))) {
        skipped.push({page,reason:'截图已变化'}); continue
      }
      if (!validGroups(evidence.groups)) throw new Error()
      pages.push({page,evidence})
    } catch { skipped.push({page,reason:'无法读取样式记录或截图'}) }
  }
  const result=compareStyles(pages,focus?.page)
  return {...result,skipped,selected,checked:pages.length,width:size.width,height:size.height,dark}
}
