// 不依赖生成流程的前后检查：HTML、Roborazzi 导出的原生界面，或两张截图。
import { existsSync, readFileSync } from 'node:fs'
import { dirname } from 'node:path'
import pixelmatch from 'pixelmatch'
import { PNG } from 'pngjs'
import { openStatic, withBrowser } from './browser.ts'
import { check, DEFAULT_CHECK, unexplained, type Finding } from './check.ts'
import { measure } from './measure.ts'

export type Verdict = 'pass' | 'fail' | 'manual'
export type Report = { verdict: Verdict; findings: Finding[] }
export type SceneNode = { tag: string | null; text: string; box: { x: number; y: number; w: number; h: number }; allowed: boolean }

const report = (findings: Finding[]): Report => ({ findings, verdict: findings.some((f) => f.level === 'fail') ? 'fail' : findings.length ? 'manual' : 'pass' })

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

const png = (p: string) => PNG.sync.read(readFileSync(p))
export async function compareFiles(before: string, after: string, allow: string[], size: string): Promise<Report> {
  for (const f of [before, after]) if (!existsSync(f)) throw new Error(`找不到 ${f}`)
  const kind = (f: string) => (/\.uitree\.json$/i.test(f) ? 'uitree' : /\.html?$/i.test(f) ? 'html' : /\.png$/i.test(f) ? 'png' : null)
  const k = kind(before)
  if (!k || k !== kind(after)) throw new Error('前后两个文件需为同一类型：.html、.uitree.json 或 .png')
  if (k === 'uitree') {
    const scene = (f: string) => { const image = f.replace(/\.uitree\.json$/i, '.png'); if (!existsSync(image)) throw new Error(`缺少同名截图 ${image}`); return { nodes: readUiTree(JSON.parse(readFileSync(f, 'utf8')), allow), image: png(image) } }
    return report(compareScenes(scene(before), scene(after)))
  }
  if (k === 'png') {
    const a = png(before), b = png(after)
    if (a.width !== b.width || a.height !== b.height) return report([{ rule: 'image-size', level: 'warn', message: '截图尺寸不同，无法对比' }])
    const d = pixelmatch(a.data, b.data, undefined, a.width, a.height, { threshold: 0 , includeAA: true })
    return d ? report([{ rule: 'pixels-only', level: 'warn', message: `${d} 像素不同。只有截图时读不到文字和结构，内容是否改变需要人确认` }]) : report([])
  }
  const [width, height] = size.split('x').map(Number) as [number, number]
  return withBrowser(async (b) => {
    const shot = async (f: string) => { const { page } = await openStatic(b, readFileSync(f, 'utf8'), { width, height }, 1, dirname(f)); return { m: await measure(page), image: PNG.sync.read(await page.screenshot({ animations: 'disabled' })), allowed: allow.length ? await page.evaluate((l) => l.map((s) => document.querySelectorAll(s).length), allow) : [] } }
    const x = await shot(before), y = await shot(after), findings = check(x.m, y.m)
    allow.forEach((s, i) => { if (!x.allowed[i]) throw new Error(`--allow 没有命中元素：${s}`) })
    if (allow.length) {
      const inside = await (async () => { const { page } = await openStatic(b, readFileSync(before, 'utf8'), { width, height }, 1, dirname(before)); return new Set(await page.evaluate(({ l, all }) => all.filter((s) => { const e = document.querySelector(s); return e && l.some((r) => e.closest(r)) }), { l: allow, all: x.m.nodes.map((n) => n.selector) })) })()
      if (x.m.nodes.length === y.m.nodes.length) x.m.nodes.forEach((n, i) => { const m = y.m.nodes[i]!; if (inside.has(n.selector)) return; const p = Object.keys(n.style).filter((k2) => n.style[k2] !== m.style[k2]); if (p.length) findings.push({ rule: 'out-of-scope', level: 'fail', message: `范围外的“${n.text || n.selector}”改了 ${p.join('、')}` }) })
    }
    const same = x.image.width === y.image.width && x.image.height === y.image.height
    const d = same ? pixelmatch(x.image.data, y.image.data, undefined, x.image.width, x.image.height, { threshold: 0.02 }) : 0
    return report([...findings, ...unexplained(x.m, y.m, d / (x.image.width * x.image.height))])
  })
}
