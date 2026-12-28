// 不依赖生成流程的前后检查：HTML、Roborazzi 导出的原生界面，或两张截图。
import { existsSync, readFileSync } from 'node:fs'
import { dirname } from 'node:path'
import pixelmatch from 'pixelmatch'
import { PNG } from 'pngjs'
import { comparisonRecord, comparisonRow, comparisonDelta, verifiedRecord, type CheckRow, type ReviewExamples, type ComparisonRecord, type ComparisonDelta } from './comparison-recheck.ts'
import { auditOrigins } from './interaction-pairs.ts'
import { sampleKey, schemeName, type SchemeMode } from './comparison-issues.ts'
import { motionFindings } from './motion.ts'
import { assetFindings, assetHistory, missingAssets, type AssetStamp } from './comparison-assets.ts'
import { collectImageNames, imageNameFindings } from './image-names.ts'
import { collectControls, semanticFindings } from './controls.ts'
import { pointerBlocks, pointerFindings } from './pointer.ts'
import { auditFindings, auditPage, distinctAudit } from './audit.ts'
import { openStatic, withBrowser, type ColorScheme } from './browser.ts'
import { check, condense, DEFAULT_CHECK, guard, unexplained, type Finding } from './check.ts'
import { compareKeyboard, DEFAULT_TABS, walkKeyboard, type KeyboardOptions, type KeyboardReport } from './keyboard.ts'
import { visualDiff, type VisualDiff } from './visual-diff.ts'
import { scanPlan, widthEvidence, type Size } from './breakpoints.ts'
import { measureComparison } from './measure.ts'
import { linkFindings } from './link-comparison.ts'
import { fieldFindings, coverFields } from './form-comparison.ts'
import { fixedButtons } from './fixed-buttons.ts'

export type Verdict = 'pass' | 'fail' | 'manual'
export type Report = { review?:ReviewExamples; colorScheme?:ColorScheme; recheck?:ComparisonRecord; verdict: Verdict; findings: Finding[]; keyboard?: KeyboardReport; visual?:VisualDiff & {findings?:Finding[]} }
export type SceneNode = { tag: string | null; text: string; box: { x: number; y: number; w: number; h: number }; allowed: boolean }

const report = (findings: Finding[]): Report => ({ findings: condense(findings), verdict: findings.some((f) => f.level === 'fail') ? 'fail' : findings.length ? 'manual' : 'pass' })

/** uitree 的 bounds 是窗口像素；减去根节点左上角再乘 scale 才是图片坐标。 */
export function readUiTree(json: any, allow: string[] = []): SceneNode[] {
  const [ox, oy] = json.root.bounds, k = json.capture?.scale ?? 1, out: SceneNode[] = []
  const walk = (n: any, inherited: boolean) => {
    const [l, t, r, b] = n.bounds, allowed = inherited || allow.includes(n.testTag)
    const text = String(n.properties?.Text ?? n.properties?.ContentDescription ?? '').replace(/^\[([\s\S]*)\]$/, '$1')
    out.push({ tag: n.testTag ?? null, text, box: { x: Math.round((l - ox) * k), y: Math.round((t - oy) * k), w: Math.round((r - l) * k), h: Math.round((b - t) * k) }, allowed })
    for (const c of n.children ?? []) walk(c, allowed)
  }
  walk(json.root, false)
  return out
}

function crop(p: PNG, b: SceneNode['box']): PNG {
  const x = Math.max(0, b.x), y = Math.max(0, b.y), w = Math.max(1, Math.min(b.w, p.width - x)), h = Math.max(1, Math.min(b.h, p.height - y))
  const out = new PNG({ width: w, height: h })
  PNG.bitblt(p, out, x, y, w, h, 0, 0)
  return out
}

export function compareScenes(a: { nodes: SceneNode[]; image: PNG }, b: { nodes: SceneNode[]; image: PNG }, maxShift = DEFAULT_CHECK.maxShift): Finding[] {
  const out: Finding[] = [], add = (rule: string, level: Finding['level'], message: string) => out.push({ rule, level, message })
  const ta = a.nodes.filter((n) => n.text), tb = b.nodes.filter((n) => n.text)
  const same = ta.length === tb.length && ta.every((n, i) => n.text === tb[i]!.text)
  if (!same) {
    const left = tb.map((n) => n.text), missing: string[] = []
    for (const n of ta) { const i = left.indexOf(n.text); i < 0 ? missing.push(n.text) : left.splice(i, 1) }
    add('text-changed', 'fail', missing.length || left.length ? `文字变化：少了“${missing.join('、')}”，多了“${left.join('、')}”` : '文字顺序变化')
  }
  if (a.nodes.length !== b.nodes.length || a.nodes.some((n, i) => n.tag !== b.nodes[i]!.tag)) { add('structure', 'fail', `界面结构变化：${a.nodes.length} → ${b.nodes.length} 个节点`); return out }
  a.nodes.forEach((n, i) => {
    const m = b.nodes[i]!, name = n.text || n.tag || `节点 ${i}`
    if (n.allowed || !n.text) return
    if (m.box.h < n.box.h - 1 || m.box.w < n.box.w - 1) return add('clipped', 'fail', `“${name}”变小，可能被裁切：${n.box.w}×${n.box.h} → ${m.box.w}×${m.box.h}`)
    if (m.box.w !== n.box.w || m.box.h !== n.box.h) return add('resized', 'fail', `范围外的“${name}”尺寸变化：${n.box.w}×${n.box.h} → ${m.box.w}×${m.box.h}`)
    const dx = m.box.x - n.box.x, dy = m.box.y - n.box.y
    if (Math.max(Math.abs(dx), Math.abs(dy)) > maxShift) add('layout-shift', 'fail', `“${name}”位移 ${dx},${dy}px，超过 ${maxShift}px`)
    // 按各自位置裁出来比，整体下移不会误报成像素变化。
    const p = crop(a.image, n.box), q = crop(b.image, m.box)
    if (p.width === q.width && p.height === q.height) {
      const d = pixelmatch(p.data, q.data, undefined, p.width, p.height, { threshold: 0.1 })
      if (d && n.text === m.text) add('pixels', 'fail', `范围外的“${name}”外观变化（${d} 像素）`)
    }
  })
  // 文字节点之外的像素（图标、背景、边框）树里没有信息，只能交给人看。
  if (a.image.width === b.image.width && a.image.height === b.image.height) {
    const mask = (p: PNG) => { const c = new PNG({ width: p.width, height: p.height }); p.data.copy(c.data); return c }
    const x = mask(a.image), y = mask(b.image)
    for (const n of [...a.nodes, ...b.nodes]) if (n.text || n.allowed) for (const c of [x, y]) for (let j = Math.max(0, n.box.y); j < Math.min(c.height, n.box.y + n.box.h); j++) c.data.fill(0, (j * c.width + Math.max(0, n.box.x)) * 4, (j * c.width + Math.min(c.width, n.box.x + n.box.w)) * 4)
    const d = pixelmatch(x.data, y.data, undefined, x.width, x.height, { threshold: 0.1 })
    if (d) add('other-pixels', 'warn', `文字以外有 ${d} 像素变化，请对照截图确认图标、背景和边框`)
  } else add('image-size', 'warn', `截图尺寸变化：${a.image.width}×${a.image.height} → ${b.image.width}×${b.image.height}，请确认图标、背景和边框`)
  return out
}

function png(p:string, visual=false) {
  const bytes = readFileSync(p)
  if (bytes.length<24 || (visual && bytes.readUInt32BE(16)*bytes.readUInt32BE(20)>32e6)) throw new Error('PNG 无效或超过 3200 万像素，请换一张小图')
  return PNG.sync.read(bytes)
}
type CompareOptions = KeyboardOptions & { colorScheme?:ColorScheme; visual?:boolean; showFields?:boolean }
function checkOptions(options:CompareOptions, html:boolean) {
  if (options.colorScheme && !html) throw new Error('--dark 仅适用于 HTML 文件，截图已固定配色')
  if (options.showFields && (!html || !options.visual)) throw new Error('--show-fields 仅用于 HTML 文件的带图对照')
  const tabs = options.tabs ?? DEFAULT_TABS
  if (html && (!Number.isInteger(tabs) || tabs < 0 || tabs > 100)) throw new Error('--tabs 需为 0 到 100 的整数')
}

export async function compareFiles(before: string, after: string, allow: string[], size: string, options: CompareOptions = {}): Promise<Report> {
  for (const f of [before, after]) if (!existsSync(f)) throw new Error(`找不到 ${f}`)
  const kind = (f: string) => (/\.uitree\.json$/i.test(f) ? 'uitree' : /\.html?$/i.test(f) ? 'html' : /\.png$/i.test(f) ? 'png' : null)
  const k = kind(before)
  if (!k || k !== kind(after)) throw new Error('前后两个文件需为同一类型：.html、.uitree.json 或 .png')
  if (k==='html') {
    // 单尺寸沿用原有的顶层结果，同时保留完整的复查记录。
    const {results,recheck}=await compareSizes(before,after,allow,[size],options)
    const {size:_,...one}=results[0]!
    return {...one,recheck}
  }
  checkOptions(options,false)
  if (k === 'uitree') {
    const scene = (f: string) => { const image = f.replace(/\.uitree\.json$/i, '.png'); if (!existsSync(image)) throw new Error(`缺少同名截图 ${image}`); return { nodes: readUiTree(JSON.parse(readFileSync(f, 'utf8')), allow), image: png(image, options.visual) } }
    const a = scene(before), b = scene(after)
    const result = report(compareScenes(a,b))
    if (options.visual) result.visual = visualDiff(a.image,b.image,k)
    return result
  }
  const a = png(before,options.visual), b = png(after,options.visual)
  const visual = options.visual ? visualDiff(a,b,k) : undefined
  const pixels = a.width !== b.width || a.height !== b.height ? undefined :
    visual?.pixels ?? pixelmatch(a.data,b.data,undefined,a.width,a.height,{threshold:0,includeAA:true})
  const result = report(pixels === undefined ? [{rule:'image-size',level:'warn',message:'截图尺寸不同，无法逐像素对齐'}] :
    pixels ? [{rule:'pixels-only',level:'warn',message:`${pixels} 像素不同。只有截图时读不到文字和结构，内容是否改变需要人确认`}] : [])
  if (visual) result.visual = visual
  return result
}

const webFile=(file:string,side:'改前'|'改后')=>({html:readFileSync(file,'utf8'),root:dirname(file),track:assetHistory(side)})
type WebFile=ReturnType<typeof webFile>
function compareSize(text:string):Size {
  if (!/^[1-9]\d*x[1-9]\d*$/.test(text)) throw new Error('--size 格式为 390x844 或 390x844,1280x800')
  const [width,height]=text.split('x').map(Number) as [number,number]
  if (width>8192 || height>8192 || width*height>32e6) throw new Error('检查尺寸无效或过大，请调整宽高')
  return {width,height}
}

async function compareHTML(before:WebFile,after:WebFile,allow:string[],viewport:Size,options:CompareOptions,capture:(all:Finding[],stamp?:AssetStamp)=>void):Promise<Report> {
  const tabs = options.tabs ?? DEFAULT_TABS
  return withBrowser(async (b) => {
    const shot = async (f: WebFile) => {
      const trace=f.track()
      const { page,missing } = await openStatic(b, f.html, viewport, 1, f.root, options.colorScheme, trace.observe)
      try {
        const snapshot = await measureComparison(page), {m} = snapshot
        const inside = await page.evaluate(({ l, all }) => ({ missing: l.filter((s) => !document.querySelector(s)), hit: all.filter((s) => l.some((r) => document.querySelector(s)?.closest(r))) }), { l: allow, all: m.nodes.map((n) => n.selector) })
        const image = PNG.sync.read(await page.screenshot({ animations: 'disabled' }))
        const assets=await missingAssets(page,missing)
        const audit = await auditPage(page,m), pointer = await pointerBlocks(page)
        const controls = await collectControls(page,m)
        const imageNames=await collectImageNames(page,m,audit)
        const restoreButtons=options.visual && !options.showFields ? await fixedButtons(page,snapshot,image) : undefined
        const walk = tabs ? await walkKeyboard(page, options) : undefined
        return { ...snapshot, imageNames, image, restoreButtons, inside, audit:distinctAudit(audit,controls), pointer, controls, walk, assets, trace }
      } finally { await page.context().close() }
    }
    // 两边共用进度回调和临时目录，停止时要等两边都释放页面，避免旧任务继续改写状态。
    const [a, z] = await Promise.allSettled([shot(before), shot(after)])
    if (a.status === 'rejected') throw a.reason
    if (z.status === 'rejected') throw z.reason
    const x = a.value, y = z.value, findings = check(x.m, y.m)
    if (x.inside.missing.length) throw new Error(`--allow 没有命中元素：${x.inside.missing.join('、')}`)
    if (allow.length) { const hit = new Set(x.inside.hit); findings.push(...guard(x.m, y.m, (n) => !hit.has(n.selector), 'out-of-scope')) }
    const same = x.image.width === y.image.width && x.image.height === y.image.height
    const compare = () => same ? pixelmatch(x.image.data, y.image.data, undefined, x.image.width, x.image.height, { threshold: 0.02 }) : 0
    const changes = [...fieldFindings(x,y), ...linkFindings(x,y)]
    findings.push(...assetFindings(x.assets,y.assets),...changes)
    // 保留原始检查结果，带图报告的像素统计只使用分享版本。
    const original = options.visual && (x.fields.length || y.fields.length) ? compare() : undefined
    let visual:VisualDiff|undefined
    if (options.visual) {
      const before=coverFields(x,y,x.image,options.showFields===true), after=coverFields(y,x,y.image,options.showFields===true)
      x.restoreButtons?.()
      y.restoreButtons?.()
      visual=visualDiff(x.image,y.image,'html')
      if (before || after) visual.covered={before,after}
      if (options.showFields && (x.fields.length || y.fields.length)) visual.showFields=true
    }
    const d = original ?? visual?.pixels ?? compare()
    const origins=auditOrigins(x.m,y.m)
    const audit=auditFindings(y.audit,x.audit,Infinity,origins)
    findings.push(...motionFindings(y.m,x.m.motion), ...audit, ...pointerFindings(y.pointer,x.pointer), ...semanticFindings(x.controls,y.controls), ...imageNameFindings(x.imageNames,y.imageNames))
    // 原始字段内容和顺序在测量正文里被遮盖。软键盘、链接和提交配置等变化不能解释像素差异。
    const changedFields=changes.some(f=>['field-changed','field-count','field-order'].includes(f.rule))
    if (!changedFields) findings.push(...unexplained(x.m, y.m, d / (x.image.width * x.image.height)))
    const focus = x.walk && y.walk ? compareKeyboard(y.walk,x.walk,{before:x.m,after:y.m,origins}) : undefined
    if (focus) findings.push(...focus.findings)
    y.trace.finish()
    capture(findings,x.trace.finish())
    const result = report(findings)
    // 带图查看保留全部无障碍位置，终端和 JSON 仍只列前三处。复查分组在截取前已经完成。
    if (visual) result.visual=visual
    if (audit.some(f=>(f.locations?.length ?? 0)>3)) {
      if (result.visual) result.visual.findings=result.findings
      result.findings=result.findings.map(f=>f.rule.startsWith('axe-') ? {...f,locations:f.locations?.slice(0,3)} : f)
    }
    result.colorScheme = options.colorScheme ?? 'light'
    if (focus) result.keyboard = focus.keyboard
    return result
  })
}

export type ComparisonSet = {
  colorScheme:SchemeMode
  results:(Report & {size:string})[]
  verdict:Verdict
  recheck:ComparisonRecord
  delta?:ComparisonDelta
  note?:string
}

type SetOptions = CompareOptions & {
  bothSchemes?:boolean
  against?:unknown
  breakpoints?: boolean
  progress?:(label:string)=>void
}

async function planComparison(files:WebFile[],requested:Size[],schemes:ColorScheme[],progress:SetOptions['progress']) {
  return withBrowser(async browser=>{
    const media={queries:[] as string[],inaccessible:0}, containers={edges:[] as number[],partial:false}
    // 合并两份文件在每种配色下的断点，保证每个抽样宽度都能成对核对。
    for (const colorScheme of schemes) {
      for (const [i,file] of files.entries()) {
        progress?.('正在查找改'+(i?'后':'前')+'页面的布局切换点 · '+schemeName(colorScheme))
        const trace=file.track()
        const {page}=await openStatic(browser,file.html,requested[0] ?? {width:390,height:844},1,file.root,colorScheme,trace.observe)
        try {
          const probe=await widthEvidence(page)
          media.queries.push(...probe.media.queries)
          media.inaccessible+=probe.media.inaccessible
          containers.edges.push(...probe.found.edges)
          containers.partial ||= probe.found.partial
        } finally {await page.context().close()}
        trace.finish()
      }
    }
    return scanPlan(media,requested,containers)
  })
}

/** 顺序核对各尺寸；每个尺寸仍并行渲染改前和改后，完成或停止时释放两个页面。 */
export async function compareSizes(before:string,after:string,allow:string[],sizes:string[],options:SetOptions={}):Promise<ComparisonSet> {
  if (![before,after].every(path=>/\.html?$/i.test(path))) throw new Error('多尺寸和布局切换检查只适用于两个 HTML 文件')
  checkOptions(options,true)
  const a=webFile(before,'改前'), b=webFile(after,'改后')
  if (options.against!==undefined && sizes.length) throw new Error('复查使用上次的实测尺寸，--against 不能和 --size 同时使用')
  const prior=options.against===undefined ? undefined : verifiedRecord(options.against,a.html,allow,options.tabs)
  if (options.bothSchemes && options.colorScheme) throw new Error('--both-schemes 不能和 --dark 同时使用')
  const mode=options.bothSchemes?'both':options.colorScheme
  const colorScheme=prior?.colorScheme ?? mode ?? 'light'
  if (mode && mode!==colorScheme) throw new Error('复查配色与上次不同，请去掉配色选项（--dark、--both-schemes）后重试')
  const schemes:ColorScheme[]=colorScheme==='both'?['light','dark']:[colorScheme]
  const tabs=prior?.tabs ?? options.tabs ?? DEFAULT_TABS
  const requested=[...new Set(prior ? prior.rows.map(row=>row.size) : sizes)].map(compareSize)
  if (!requested.length && !options.breakpoints) throw new Error('请选择尺寸或检查布局切换点')
  const plan=options.breakpoints ? await planComparison([a,b],requested,schemes,options.progress) : {sizes:requested,note:undefined}
  if (options.visual && schemes.length*plan.sizes.reduce((sum,s)=>sum+s.width*s.height,0)>32e6)
    throw new Error('带图对照的尺寸合计超过 3200 万像素，请减少尺寸或分批比较')
  const results:ComparisonSet['results']=[], rows:CheckRow[]=[]
  const previous=new Map(prior?.rows.map(row=>[sampleKey(row),row]))
  const samples=plan.sizes.flatMap(viewport=>schemes.map(scheme=>({viewport,scheme})))
  for(const [i,{viewport,scheme}] of samples.entries()){
    const size=viewport.width+'x'+viewport.height
    const sample=colorScheme==='both'?{size,colorScheme:scheme}:{size}
    const label=`正在比较 ${i+1}/${samples.length} · ${size.replace('x','×')} · ${schemeName(scheme)}`
    options.progress?.(label)
    let furthest=0
    try {
      const baseline=previous.get(sampleKey(sample))
      const review:ReviewExamples|undefined=baseline?{added:[],kept:[]}:undefined
      const result=await compareHTML(a,b,allow,viewport,{...options,colorScheme:scheme,tabs,onStep(step){
        furthest=Math.max(furthest,step)
        options.progress?.(label+' · 比较键盘路径，Tab 第 '+furthest+' 步')
        options.onStep?.(step)
      }},(all,assets)=>{
        const row=comparisonRow(size,all,baseline,review)
        rows.push({...row,...sample,...(assets?{assets}:{})})
      })
      results.push({size,...result,...(review?{review}:{})})
    } catch (e) {
      if (samples.length===1) throw e
      throw new Error(size+' · '+schemeName(scheme)+' · '+(e as Error).message,{cause:e})
    }
  }
  const verdict=results.some(r=>r.verdict==='fail')?'fail':results.some(r=>r.verdict==='manual')?'manual':'pass'
  const recheck=comparisonRecord(a.html,allow,tabs,rows,colorScheme)
  return {results,colorScheme,verdict,note:plan.note,recheck,delta:prior && comparisonDelta(prior,recheck)}
}
