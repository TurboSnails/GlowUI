// 对照浏览器实际计算的图片名称。保留被读屏忽略的可见图，才能识别改版后变成装饰的情况。
import type {Page} from 'playwright-core'
import type {AuditItem} from './audit.ts'
import {issueLocation,type Finding,type IssueLocation} from './check.ts'
import {fromOriginal,inheritIdentifiers,uniquePairs} from './interaction-pairs.ts'
import type {Measurement} from './measure.ts'
import {sha256} from './store.ts'

export type ImageName={
  location:IssueLocation
  asset:string
  /** 空串表示没有向辅助技术提供名称，null 表示未能读取。 */
  name:string|null
  audited?:true
  variable?:true
}

export async function collectImageNames(page:Page,m:Measurement,audit:AuditItem[]) {
  const images:ImageName[]=[]
  for (const node of m.nodes) {
    if (!node.graphic || !node.seen) continue
    const r=node.shownRect ?? node.rect
    if (r.w<=0 || r.h<=0 || r.x>=m.width || r.x+r.w<=0 || r.y+r.h<=0 || r.y>=m.scrollHeight) continue
    const location=issueLocation(m,node,r)
    location.path=node.structure ?? node.selector
    const image:ImageName={location,asset:node.image?sha256(node.image):'',name:null}
    inheritIdentifiers(node,image)
    images.push(image)
  }
  if (!images.length) return images
  const session=await page.context().newCDPSession(page).catch(()=>null)
  if (!session) return images
  try {
    const {root}=await session.send('DOM.getDocument',{depth:0})
    const lookup=async (selector:string)=>(await session.send('DOM.querySelector',{nodeId:root.nodeId,selector})).nodeId
    // axe 路径用 nth-child，测量路径用 nth-of-type。以同一次会话里的节点去重。
    const paths=audit.filter(a=>['image-alt','svg-img-alt','role-img-alt'].includes(a.id))
      .flatMap(a=>a.nodes.map(n=>n.location.path).filter(Boolean))
    const audited=new Set<number>()
    for (let i=0;i<paths.length;i+=16) {
      await Promise.allSettled(paths.slice(i,i+16).map(async path=>audited.add(await lookup(path))))
    }
    for (let i=0;i<images.length;i+=16) {
      await Promise.allSettled(images.slice(i,i+16).map(async image=>{
        const nodeId=await lookup(image.location.path)
        if (!nodeId) return
        if (audited.has(nodeId)) image.audited=true
        const {nodes:[ax]}=await session.send('Accessibility.getPartialAXTree',{nodeId,fetchRelatives:false})
        if (!ax) return
        const name=ax.ignored ? '' : String(ax.name?.value ?? '').replace(/\s+/g,' ').trim()
        image.name=name?sha256(name):''
      }))
    }
  } catch {
    // 会话失效时保留未读标记，不能据此断言说明被删除。
  } finally {await session.detach().catch(()=>{})}
  return images
}

function unique(images:ImageName[],key:'asset'|'name') {
  const index=new Map<string,ImageName|null>()
  for (const image of images) {
    const value=image[key]
    if (value) index.set(value,index.has(value)?null:image)
  }
  return index
}

// 名称是待核对的内容，不参与图片配对。换容器时，唯一素材可以跟随原图移动。
function match(before:ImageName[],after:ImageName[]) {
  const pairs=new Map<ImageName,ImageName>()
  const taken=new Set<ImageName>()
  const assets=unique(after,'asset')
  for (const [key,a] of unique(before,'asset')) {
    const b=assets.get(key)
    if (a && b) {
      pairs.set(a,b)
      taken.add(b)
    }
  }
  // 列表重排时，id 可能固定在槽位上。仅为剩下的图片使用标识。
  const rest=uniquePairs(before.filter(a=>!pairs.has(a)),after.filter(b=>!taken.has(b)))
  for (const [a,b] of rest.pairs) {
    pairs.set(a,b)
    taken.add(b)
  }
  const paths=new Map(after.filter(b=>!taken.has(b)).map(b=>[b.location.path,b]))
  for (const a of before) {
    if (pairs.has(a)) continue
    const b=paths.get(a.location.path)
    if (b && b.asset===a.asset) pairs.set(a,b)
  }
  return pairs
}

export function noteVariableImages(before?:ImageName[],repeat?:ImageName[]) {
  if (!before || !repeat) return
  for (const [a,b] of match(before,repeat)) if (a.name!==b.name) a.variable=true
}

export function imageNameFindings(before?:ImageName[],after?:ImageName[]):Finding[] {
  if (!before?.length || !after?.length) return []
  const pairs=match(before,after),done=new Set<ImageName>()
  const old=unique(before,'name'),current=unique(after,'name')
  const number=new Map(after.map((image,i)=>[image,i+1]))
  const findings:Finding[]=[]
  function position(a:ImageName,b:ImageName,annotation?:'imageA'|'imageB') {
    const location={...b.location,annotation}
    fromOriginal(location,a.location.path)
    return location
  }
  const testHint='用读屏软件按图片导航，核对说明能否传达图中的关键信息。若相邻文字已完整说明，可保留装饰图。'
  for (const a of before) {
    const b=pairs.get(a)
    if (!b || done.has(a) || a.name==='' || b.audited || a.name!==null && a.name===b.name) continue
    const label='第 '+number.get(b)+' 张图'
    const locations=[position(a,b)]
    if (a.name===null || b.name===null || a.variable || b.variable) {
      findings.push({rule:'image-name-uncertain',level:'warn',locations,testHint,
        message:label+'的替代文字未能稳定读取，请在相同状态下核对。'})
      continue
    }
    const other=old.get(b.name),target=other && pairs.get(other)
    if (other && target && !other.variable && !target.variable && old.get(a.name)===a &&
        current.get(b.name)===b && current.get(a.name)===target) {
      done.add(other)
      findings.push({rule:'image-name-swap',level:'warn',
        message:'第 '+number.get(b)+' 和第 '+number.get(target)+' 张图的替代文字可能互换了。请逐一核对图片和说明。',
        testHint:'用读屏软件依次查看图片 A 和 B，核对各自的说明。检查 alt、aria-label 和 aria-labelledby 指向的文字。',
        locations:[position(a,b,'imageA'),position(other,target,'imageB')]})
      continue
    }
    findings.push({rule:b.name?'image-name-changed':'image-name-lost',level:'warn',locations,testHint,
      message:label+(b.name?'的替代文字已变化，请确认说明与图片相符。':'仍然可见，读屏时却不再有原来的说明。请确认是否改成了装饰图。')})
  }
  return findings
}
