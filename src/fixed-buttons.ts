import type {Page} from 'playwright-core'
import {PNG} from 'pngjs'
import type {ComparedPage,Rect} from './measure.ts'

// 灰框直接画在最终截图上，有时会把滚动区上方的固定按钮一起涂掉。
// 只采用已隐藏原生字段的画面，还要确认按钮整块区域与原始画面逐像素相同。
export async function fixedButtons(page:Page,{m,fields}:ComparedPage,original:PNG) {
  if (!fields.length || fields.some(f=>f.extra || !['input','select','textarea'].includes(m.nodes[f.index].tag))) return
  const region=(index:number):Rect=>{
    const n=m.nodes[index],r=n.shownRect ?? n.rect
    const x=Math.max(0,Math.floor(r.x)), y=Math.max(0,Math.floor(r.y-m.top))
    return {x,y,w:Math.min(original.width,Math.ceil(r.x+r.w))-x,h:Math.min(original.height,Math.ceil(r.y+r.h-m.top))-y}
  }
  const masks=fields.filter(f=>f.checked===undefined && m.nodes[f.index].seen).map(f=>region(f.index)).filter(r=>r.w>0 && r.h>0)
  if (!masks.length) return
  const buttons:Rect[]=[]
  m.nodes.forEach((node,i)=>{
    if (node.tag!=='button' || !node.seen || !node.pinned) return
    const r=region(i)
    if (r.w>0 && r.h>0 && masks.some(a=>r.x<a.x+a.w && r.y<a.y+a.h && a.x<r.x+r.w && a.y<r.y+r.h)) buttons.push(r)
  })
  if (!buttons.length) return

  const sheet=await page.evaluateHandle(()=>{
    const style=new CSSStyleSheet()
    style.replaceSync('input,select,textarea{transition:none!important;animation:none!important;opacity:0!important}')
    document.adoptedStyleSheets=[...document.adoptedStyleSheets,style]
    return style
  }).catch(()=>undefined)
  if (!sheet) return
  try {
    const hidden=()=>page.evaluate(()=>[...document.querySelectorAll('input,select,textarea')].every(el=>getComputedStyle(el).opacity==='0'))
    if (!await hidden()) return
    const clean=PNG.sync.read(await page.screenshot({animations:'disabled'}))
    if (clean.width!==original.width || clean.height!==original.height || !await hidden()) return
    const same=buttons.filter(({x,y,w,h})=>{
      for (let row=y;row<y+h;row++) {
        const start=(row*original.width+x)*4,end=start+w*4
        if (!original.data.subarray(start,end).equals(clean.data.subarray(start,end))) return false
      }
      return true
    })
    if (!same.length) return
    // 只在双方完成常规灰框遮盖后写回，避免更改原始像素检查。
    return ()=>{for(const {x,y,w,h} of same) PNG.bitblt(clean,original,x,y,w,h,x,y)}
  } catch {
    // 不能验证时保留全部灰框。
    return
  } finally {
    await sheet.evaluate(style=>{document.adoptedStyleSheets=document.adoptedStyleSheets.filter(s=>s!==style)})
    await sheet.dispose()
  }
}
