// 报告不执行脚本。每张整屏截图只存一次，用同一文件里的 SVG 引用查看不同的局部。
import { changeCrop } from './change-crop.ts'
import { changeTarget } from './patch.ts'
import type { Rect } from './measure.ts'
import { checkedPositions, type ChangePosition } from './positions.ts'
import { gapSampleText, type GapProof } from './target-spacing.ts'
import type { Run } from './store.ts'

export const escape = (value: unknown) => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
type Picture = { id: string; ratio: number }
export type Evidence = {
  main: boolean; title: string; section: string; warning?: string
  theme?: {name:string; indexes:number[]}
  before?: Picture; after?: Picture
  old?: boolean; rows?: ChangePosition[][]
}

export function fullImage(pic: Picture & {src:string}, label: string) {
  return `<svg class="original" role="img" aria-label="${label}截图" viewBox="0 0 100 100" preserveAspectRatio="none" style="aspect-ratio:${pic.ratio}">
    <image id="src-${pic.id}" width="100" height="100" preserveAspectRatio="none" href="data:image/png;base64,${pic.src}"/></svg>`
}

function cropImage(pic: Picture, side: string, crop: Rect, box: Rect | undefined, old: boolean) {
  const note = box ? '' : old ? '旧稿未记录改前位置' : '该侧没有可见位置'
  const rect = box && `x="${box.x}" y="${box.y}" width="${box.w}" height="${box.h}" vector-effect="non-scaling-stroke"`
  return `<div><b>${side}</b> <small>${note}</small>
    <svg role="img" aria-label="${side}局部截图" viewBox="${crop.x} ${crop.y} ${crop.w} ${crop.h}" preserveAspectRatio="none" style="aspect-ratio:${pic.ratio*crop.w/crop.h}">
      <use href="#src-${pic.id}"/>${rect ? `<rect ${rect} stroke="white" stroke-width="5"/><rect ${rect} stroke="#ce320d" stroke-width="2"/>` : ''}
    </svg></div>`
}

// 成稿只有一侧的截图。共用报告内的原图，纯文字版不读图，缺图时只保留历史读数。
export function gapRecord(proof:GapProof, pic:Picture|undefined, images:boolean) {
  const items=proof.samples.map((sample,i)=>{
    const {detail,comparison,note}=gapSampleText(sample)
    const text=`<b>${escape(sample.label)} ${sample.from}px → ${sample.css}px</b>
      <div>${comparison}</div><small>${detail}</small>${note?`<small>${note}</small>`:''}`
    if (!pic) return `<div class="observed">${text}</div>`
    const crop=changeCrop(sample.after,pic.ratio)
    const marks=sample.after.map(b=>`<rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" vector-effect="non-scaling-stroke" stroke="#14756c" stroke-width="2"/>`).join('')
    return `<div class="observed">${text}<details class="comparison">
      <summary>查看成稿中的两个控件</summary>
      <input type="checkbox" id="gap-hide-${i}"><label for="gap-hide-${i}">隐藏标记</label>
      <div class="crops"><svg role="img" aria-label="成稿控件间距局部截图" viewBox="${crop.x} ${crop.y} ${crop.w} ${crop.h}" preserveAspectRatio="none" style="aspect-ratio:${pic.ratio*crop.w/crop.h}">
      <use href="#src-${pic.id}"/>${marks}</svg></div></details></div>`
  })
  return `<div class="saved-gaps"><h3>主画面间距实测 · ${proof.width}×${proof.height} ${proof.dark?'深色':'浅色'} · 第 ${proof.screen} 屏</h3>
    <p>对比上一个方案与本次成稿，每组展示一对控件。其他尺寸和阅读模式需单独复查。</p>
    ${images && !pic?'<p>成稿截图缺失或已变化，仅显示保存时的读数。</p>':''}${items.join('')}</div>`
}

// 只为纯色加色块。样式中不接受 URL、变量或任意 CSS 片段。
function show(value?:string) {
  if (!value) return '未记录'
  const color = /^(?:#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})|rgba?\([\d.,% /]+\))$/i.test(value)
  return color ? `<span class="paint"><i aria-hidden="true" style="background-color:${value}"></i>${escape(value)}</span>` : escape(value)
}

function measurement(e: Evidence, p: ChangePosition, id:string, images:boolean) {
  const same = p.from && p.from === p.value
  const value = `<span>第 ${p.order+1} 处</span> <code>${show(p.from)} → ${show(p.value)}</code>${same ? '<small>实测值相同</small>' : ''}`
  const a = e.before, b = e.after
  if (!images || !a || !b || a.ratio !== b.ratio) {
    return `<div class="observed">${value}${images ? '<small>缺少匹配的截图</small>' : ''}</div>`
  }
  const crop = changeCrop([p.before,p.after].filter((v):v is Rect=>!!v),a.ratio)
  return `<details class="comparison">
    <summary>${value} <b>局部对照</b></summary>
    <input id="${id}" type="checkbox"> <label for="${id}">隐藏标记</label>
    <div class="crops">${cropImage(a,'改前',crop,p.before,!!e.old)}${cropImage(b,'改后',crop,p.after,false)}</div>
  </details>`
}

export function changeList(run:Run, evidence:Evidence[], images:boolean) {
  const cards = run.changes.map((c,i) => {
    const samples = evidence.filter(e=>!e.theme || e.theme.indexes.includes(i))
    const alternate = samples.find(e=>e.theme)?.theme
    const measurements = samples.map(e => {
      const saved = e.rows?.[i], pairs = checkedPositions(run,i,saved)
      const missing = !saved || e.old && !pairs.length ? '没有位置记录' : '这屏没有可标出的位置'
      return `<div class="sample">
        <a href="#${e.section}">${escape(e.title)}</a>
        ${e.warning ? `<strong class="v1">${e.warning}</strong>` : ''}
        ${pairs.length ? `<small>可见 ${pairs.length} / ${c.selectors.length} 处</small>` : `<small>${missing}</small>`}
        ${pairs.map(p=>measurement(e,p,`hide-${i}-${e.section}-${p.order}`,images)).join('')}
      </div>`
    }).join('')
    return `<li><details class="change-card">
      <summary><strong>${escape(c.label)}</strong> <code>${escape(c.property)}</code>
      ${alternate ? `<b class="theme-note">变化在${escape(alternate.name)}</b>` : ''}
      <span>建议值　${alternate ? '' : show(c.from)+' → '}${show(changeTarget(c))}</span></summary>
      ${c.strong ? '<p>页面有优先级更高的样式，落地时请核对原规则。</p>' : ''}
      ${measurements}</details></li>`
  }).join('')
  return `<section id="changes" tabindex="-1">
    <div class="bar"><b>${run.changes.length} 条样式改动</b><a href="#top">回到目录 ↑</a></div>
    <h2>改动清单</h2>
    ${run.status==='rejected' ? '<strong class="v0">本方案未通过硬性检查，请勿直接采用。</strong>' : ''}
    <p>展开查看各尺寸的实测值。元素按清单顺序编号，屏外元素可能跳号。建议值仍需在实际项目中核对。${images ? '点“局部对照”查看同一范围的截图。' : ''}</p>
    <ol class="ledger">${cards}</ol>
  </section>`
}
