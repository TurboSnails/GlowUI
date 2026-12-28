import { existsSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { dirname, join } from 'node:path'
import { secondaryAnnotation, type IssueLocation } from './check.ts'
import { escape, fullImage } from './report-changes.ts'
import { sha256, storedPath } from './store.ts'

export function reportPngReader(limitHint:string) {
  let remaining=64*1024*1024
  return (path:string,expectedHash?:string)=>{
    if (!existsSync(storedPath(path))) return
    const stat = statSync(path)
    if (!stat.isFile()) return
    remaining -= stat.size
    if (remaining < 0) throw new Error('截图总计超过 64 MB，'+limitHint)
    const png = readFileSync(path)
    if (expectedHash && sha256(png)!==expectedHash) return
    if (png.length < 24 || png.toString('hex', 0, 8) !== '89504e470d0a1a0a') return
    const width = png.readUInt32BE(16), height = png.readUInt32BE(20)
    if (!width || !height) return
    return {png,width,height}
  }
}

/** 同一报告内复用截图。先登记全部位置再生成图，以便在断网且禁用脚本时往返。 */
export function reportMedia(images:boolean, limitHint='请保存不带截图的报告') {
  const pictures = new Map<string, { id: string; src: string; marks: string[]; ratio:number }>()
  const read=reportPngReader(limitHint)
  function image(path?: string, expectedHash?:string) {
    if (!images || !path) return
    const previous = pictures.get(path)
    if (previous) return previous
    const data=read(path,expectedHash)
    if (!data) return
    const {png,width,height}=data
    const pic = { id: 'pic-' + pictures.size, ratio:width/height, src: png.toString('base64'), marks: [] as string[] }
    pictures.set(path, pic)
    return pic
  }
  const used = new Set<string>()
  function figure(pic: ReturnType<typeof image>, label: string, compare=false) {
    if (!pic) return `<p>${label}截图不可用</p>`
    if (used.has(pic.id)) return `<p><a href="#${pic.id}">查看同次检查的${label}截图</a></p>`
    used.add(pic.id)
    const source = compare ? fullImage(pic,label) : `<img alt="${label}截图" src="data:image/png;base64,${pic.src}">`
    return `<figure id="${pic.id}"><figcaption>${label}</figcaption><div${compare ? ` style="width:min(100%,${pic.ratio*80}vh)"` : ''}>${source}${pic.marks.join('')}</div></figure>`
  }

  function position(pic:ReturnType<typeof image>, {path,box,annotation,pointer}:IssueLocation, id:string, label:string, kind='') {
    const code = `<code>${escape(path)}</code>`
    if (!pic || !box || ![box.x, box.y, box.w, box.h].every(n => Number.isFinite(n) && n >= 0 && n <= 100)) return (kind ? kind + '　' : '') + code
    pic.marks.push(`<a ${secondaryAnnotation(annotation) || pointer === 'blocker' || pointer === 'ancestor' || pointer === 'hit' ? 'class="blocker" ' : ''}id="${id}" tabindex="-1" href="#from-${id}" aria-label="返回问题 · ${escape(path)}" style="left:${box.x}%;top:${box.y}%;width:${box.w}%;height:${box.h}%"></a>`)
    return `<a class="location" id="from-${id}" href="#${id}">${label} ↗　${code}</a>`
  }
  return {image,figure,position}
}

export function reportHead(title:string) {
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
    <meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(title)}</title>
    <style>${readFileSync(new URL('./report.css', import.meta.url), 'utf8')}</style></head>
    <body><main id="top" tabindex="-1">`
}

export function saveHtml(out:string, html:string) {
  storedPath(out)
  const dir=dirname(out)
  const tmp = join(dir, randomUUID() + '.tmp')
  writeFileSync(tmp, html, { flag: 'wx', mode: 0o600 })
  try { renameSync(tmp, out) } finally { rmSync(tmp, { force: true }) }
  return out
}
