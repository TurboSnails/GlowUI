import type { Page } from 'playwright-core'
import { sha256 } from './store.ts'
import type { MissingAssets, ObserveAsset } from './browser.ts'
import type { Finding } from './check.ts'

export const assetKinds=['style','image','font'] as const
type Kind=typeof assetKinds[number]
export const assetNames={style:'样式表',image:'图片',font:'字体'}
type Gaps=Record<Kind,number>
export type AssetStamp=Partial<Record<Kind,string>>

// 一次比较的每侧各有一份历史。只核对本次浏览器请求过的本地文件，不扫描素材目录。
// 一个文件可能被多个页面或断点探测重复读取，前后取到不同内容时不发布混合结果。
export function assetHistory(side:'改前'|'改后') {
  const known=new Map<string,string>()
  const changed=new Set<Kind>()
  return function start() {
    const files:Record<Kind,Set<string>>={style:new Set(),image:new Set(),font:new Set()}
    const observe:ObserveAsset=(path,type,bytes)=>{
      const kind=type==='text/css'?'style':type.startsWith('font/')?'font':'image'
      const value=bytes ? sha256(bytes) : 'missing'
      if (known.has(path) && known.get(path)!==value) changed.add(kind)
      known.set(path,value)
      files[kind].add(sha256(JSON.stringify([path,value])))
    }
    function finish():AssetStamp|undefined {
      if (changed.size) throw new Error('比较期间'+side+'的'+[...changed].map(k=>assetNames[k]).join('、')+'发生变化，请等文件保存完成后重新比较')
      const stamp:AssetStamp={}
      for (const kind of assetKinds) {
        // 只保存每类素材的合并摘要，消除请求顺序和重复加载的影响。
        if (files[kind].size) stamp[kind]=sha256([...files[kind]].sort().join(''))
      }
      return Object.keys(stamp).length ? stamp : undefined
    }
    return {observe,finish}
  }
}

// Chrome 也会请求未生效的媒体样式和预加载资源。只在当前页面内匹配地址，报告只返回数量。
export async function missingAssets(page:Page,missing:MissingAssets):Promise<Gaps> {
  return page.evaluate(({stylesheet,image})=>{
    const unavailable=new Set(stylesheet), styles=new Set<string>(), seen=new Set<CSSStyleSheet>()
    const active=(media:string)=>!media || matchMedia(media).matches
    function visit(sheet:CSSStyleSheet|null,href:string) {
      if (sheet?.disabled || (sheet && seen.has(sheet))) return
      if (!sheet || unavailable.has(href)) {styles.add(href);return}
      seen.add(sheet)
      let rules:CSSRuleList
      try {rules=sheet.cssRules} catch {return}
      for (const rule of rules) {
        if (!(rule instanceof CSSImportRule) || !active(rule.media.mediaText)) continue
        if (rule.supportsText && !CSS.supports(rule.supportsText)) continue
        try { visit(rule.styleSheet,new URL(rule.href,sheet.href ?? document.baseURI).href) }
        catch { styles.add(rule.href) }
      }
    }
    for (const node of document.querySelectorAll<HTMLLinkElement|HTMLStyleElement>('link[rel~="stylesheet" i],style')) {
      if (node.disabled || !active(node.media)) continue
      if (node instanceof HTMLLinkElement) {
        if (!node.href || node.relList.contains('alternate')) continue
        visit(node.sheet,node.href)
      } else if (node.sheet) visit(node.sheet,'')
    }
    const images=new Set<string>()
    for (const img of document.images) {
      if (!img.currentSrc || !img.complete || img.naturalWidth || !img.getClientRects().length) continue
      images.add(img.currentSrc)
    }
    // 背景图、伪元素等没有 HTMLImageElement。排除仅由预加载标签发起的图片请求。
    if (image.length) {
      const lost=new Set(image)
      for (const entry of performance.getEntriesByType('resource') as PerformanceResourceTiming[]) {
        if (lost.has(entry.name) && ['css','image','input','video'].includes(entry.initiatorType)) images.add(entry.name)
      }
    }
    const fonts=[...document.fonts].filter(f=>f.status==='error' || f.status==='loading')
    return {style:styles.size,image:images.size,font:fonts.length}
  },missing)
}

export function assetFindings(before:Gaps,after:Gaps):Finding[] {
  const out:Finding[]=[]
  const hints={
    style:'请补齐 CSS 和它导入的样式表，再核对布局及切换点。',
    image:'请检查图片和背景图的相对路径，确认文件能正常打开。',
    font:'浏览器可能使用替代字体。请检查字体文件，再核对折行和间距。',
  }
  for (const key of assetKinds) {
    if (!before[key] && !after[key]) continue
    out.push({rule:'asset-'+key,level:'warn',
      message:assetNames[key]+'未加载，改前 '+before[key]+' 项，改后 '+after[key]+' 项。',
      testHint:hints[key]+(out.length?'':'文件比较不会联网补取素材。')})
  }
  return out
}
