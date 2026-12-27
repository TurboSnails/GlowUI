// 把运行中的页面冻结成 source.html + 本地素材。用于轮播、随机推荐等一直在变的页面，也可离线复查。
// Chrome 的 MHTML 快照负责取得渲染后的 DOM 和样式；它不含字体，字体取自加载时的响应。
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { holdClock, openStatic, openUrl, runClock, SCROLL, withBrowser, type ColorScheme, type Size } from './browser.ts'
import { check } from './check.ts'
import { findScroller, measure, type Measurement } from './measure.ts'

const EXT: Record<string, string> = {
  'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif', 'image/avif': 'avif', 'image/svg+xml': 'svg', 'image/x-icon': 'ico', 'image/vnd.microsoft.icon': 'ico', 'text/css': 'css',
  'font/woff2': 'woff2', 'font/woff': 'woff', 'font/ttf': 'ttf', 'application/font-woff2': 'woff2', 'application/font-woff': 'woff', 'application/x-font-ttf': 'ttf',
}
const HELD = 'glowui-held-style'
/** 保存的网页里没写原地址时的占位。 */
const UNKNOWN = 'https://saved.invalid/'
/** from：样式文件原来的地址。保存到 _files 之后，里面的相对地址要按它解析。 */
type Part = { url: string; type: string; body: Buffer; from?: string }

function decode(body: string, encoding: string): Buffer {
  if (encoding === 'base64') return Buffer.from(body, 'base64')
  if (encoding !== 'quoted-printable') return Buffer.from(body)
  return Buffer.from(body.replace(/=\r?\n/g, '').replace(/=([0-9A-F]{2})/gi, (_, h) => String.fromCharCode(Number.parseInt(h, 16))), 'latin1')
}

export function parseMhtml(text: string): Part[] {
  const boundary = text.match(/boundary="([^"]+)"/)?.[1]
  if (!boundary) throw new Error('无法读取页面快照')
  return text.split(`--${boundary}`).slice(1, -1).map((raw) => {
    const at = raw.search(/\r?\n\r?\n/), head = raw.slice(0, at).replace(/\r?\n[ \t]+/g, ' ')
    const header = (n: string) => head.match(new RegExp(`^${n}:\\s*(.+?)\\s*$`, 'im'))?.[1] ?? ''
    const id = header('Content-ID').replace(/^<|>$/g, '')
    return { url: header('Content-Location') || `cid:${id}`, type: header('Content-Type').split(';')[0]!.toLowerCase(), body: decode(raw.slice(at).replace(/^\r?\n\r?\n/, ''), header('Content-Transfer-Encoding').toLowerCase()) }
  })
}

const unescape = (s: string) => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')

/** 改写地址并返回要落盘的文件。取不到的资源改成空地址，之后不会再联网。 */
export function unpack(parts: Part[], extra: Part[] = []): { html: string; files: Map<string, Buffer>; missing: Set<string> } {
  const page = parts[0]!, byUrl = new Map<string, Part>(), files = new Map<string, Buffer>(), names = new Map<Part, string>(), missing = new Set<string>()
  // 快照重新输出样式时会丢掉含变量的简写（border: var(--w) solid），样式文件以收到的原文为准。
  const raw = extra.filter((p) => p.type === 'text/css')
  for (const p of [...extra, ...parts.slice(1), ...raw]) byUrl.set(p.url, p)
  // “网页，全部”的素材按文件名找：各浏览器对地址的转义不同，用户也可能给文件改过名。
  const tail = (url: string) => { try { return decodeURIComponent(url.replace(/[?#].*$/, '')).match(/_files\/([^/]+)$/)?.[1] } catch { return undefined } }
  const byTail = new Map(parts.slice(1).flatMap((p) => { const t = tail(p.url); return t ? [[t, p] as const] : [] }))
  const local = (ref: string, base: string, from?: string): string | null => {
    let url = ref
    try { if (!ref.startsWith('cid:')) url = new URL(ref, base.startsWith('cid:') ? page.url : base).href } catch { return null }
    if (from && !byUrl.has(url) && !byTail.has(tail(url) ?? '')) try { url = new URL(ref, from).href } catch { return null }
    const part = byUrl.get(url) ?? byUrl.get(url.replace(/#.*$/, '')) ?? byTail.get(tail(url) ?? ''), ext = part && EXT[part.type]
    if (!part && /^https?:/.test(url) && !url.startsWith(UNKNOWN)) missing.add(url.replace(/#.*$/, ''))
    if (!part || !ext) return null
    let name = names.get(part)
    if (!name) {
      name = `assets/${names.size + 1}.${ext}`
      names.set(part, name)
      files.set(name, ext === 'css' ? Buffer.from(css(part.body.toString('utf8'), part.url, '', part.from)) : part.body)
    }
    return name + (url.match(/#.*$/)?.[0] ?? '')
  }
  /** prefix：样式文件本身就在 assets/ 里，行内样式不在。 */
  const css = (s: string, base: string, prefix: string, from?: string) => {
    const to = (u: string) => {
      const shot = u.length > 2000 ? u.match(/^data:image\/png;base64,(.+)$/)?.[1] : null
      if (shot && !byUrl.has(u)) byUrl.set(u, { url: u, type: 'image/png', body: Buffer.from(shot, 'base64') })
      if (!shot && /^(data:|#)/i.test(u)) return u
      const l = local(u, base, from); return l ? prefix + l.replace(/^assets\//, '') : 'data:,' }
    return s.replace(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)"']*))\s*\)/g, (_, a, b, c) => `url("${to((a ?? b ?? c).trim())}")`)
      .replace(/(@import\s+)(?:"([^"]*)"|'([^']*)')/g, (_, k, a, b) => `${k}"${to(a ?? b)}"`)
  }
  const styles: string[] = []
  const source = page.body.toString('utf8').replace(new RegExp(`<${HELD}>([\\s\\S]*?)</${HELD}>`, 'g'), (_, s: string) => `<!--${HELD}${styles.push(css(unescape(s), page.url, 'assets/')) - 1}-->`)
  const html = source.replace(/<([a-z][\w-]*)((?:\s+[^\s=>"]+(?:="[^"]*")?)*)\s*(\/?)>/gi, (whole, tag: string, attrs: string, slash: string) => {
    const t = tag.toLowerCase(), get = (n: string) => { const m = attrs.match(new RegExp(`\\s${n}="([^"]*)"`, 'i')); return m ? unescape(m[1]!) : null }
    // meta 和隐藏输入框里常有 CSRF 令牌、用户编号，与外观无关，一律不存。
    if (t === 'base' || (t === 'meta' && !/^viewport$/i.test(get('name') ?? '') && !/^content-type$/i.test(get('http-equiv') ?? '') && get('charset') === null)) return ''
    if (t === 'input' && /^hidden$/i.test(get('type') ?? '')) return ''
    if (t === 'input' && /^password$/i.test(get('type') ?? '')) attrs = attrs.replace(/\svalue="[^"]*"/i, '')
    if (t === 'link' && !/\bstylesheet\b/i.test(get('rel') ?? '')) return ''
    const drop = /^(iframe|frame|object|embed|video|audio|script)$/.test(t)
    const out = attrs.replace(/\s(src|href|xlink:href|poster|data|srcset|style|shadowmode|nonce|integrity|crossorigin|loading|srcdoc|on\w+)="([^"]*)"/gi, (m, n: string, raw: string) => {
      const name = n.toLowerCase(), value = unescape(raw)
      if (name === 'shadowmode') return ` shadowrootmode="${raw}"`
      if (name === 'style') return ` style="${css(value, page.url, 'assets/').replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"`
      if (/^(nonce|integrity|crossorigin|loading|srcdoc|on)/.test(name)) return ''
      if (name === 'srcset') {
        const [ref, density = ''] = value.trim().split(/\s+/), hit = t === 'img' && /^[\d.]+x$/.test(density) ? local(ref!, page.url) : null
        return hit ? ` srcset="${hit} ${density}"` : ''
      }
      if (name === 'data' && t !== 'object') return m
      if (name.endsWith('href') && !/^(link|image|use|feimage)$/.test(t)) return m
      if (/^(data:|#)/i.test(value)) return m
      const hit = name === 'poster' || !drop ? local(value, page.url) : null
      return hit ? ` ${n}="${hit}"` : name === 'src' && t === 'img' ? ` ${n}="data:,"` : ''
    })
    return `<${tag}${out}${slash ? ' /' : ''}>`
  }).replace(new RegExp(`<!--${HELD}(\\d+)-->`, 'g'), (_, i) => `<style>${styles[+i]!.replace(/<\/(?=style)/gi, '<\\/')}</style>`)
  // 不补文档类型：原页面没有时就是怪异模式，补上会改变排版。
  return { html, files, missing }
}

/** 图片换成了本地文件名，核对时不比较地址。 */
const plain = (m: Measurement): Measurement => ({ ...m, nodes: m.nodes.map((n) => (n.image ? { ...n, image: 'img' } : n)) })

/** 从头滚到尾再回到顶部，让懒加载的内容出来。 */
async function walk(find: typeof findScroller) {
  const e = find() ?? document.scrollingElement!, step = Math.min(e.clientHeight, innerHeight) / 2, end = Math.min(e.scrollHeight, innerHeight * 40)
  for (let y = 0; y < end; y += step) { e.scrollTo({ top: y, behavior: 'instant' }); await new Promise((done) => setTimeout(done, 250)) }
  e.scrollTo({ top: 0, behavior: 'instant' })
}

/** 在用户自己的浏览器里、另存之前运行。浏览器只存 HTML 里写着的东西，脚本加上的样式、输入的内容和画布都要先写进去。 */
async function prepare() {
  const wait = (ms: number) => new Promise((done) => setTimeout(done, ms))
  await walk(findScroller)
  for (const i of document.images) i.loading = 'eager'
  await Promise.race([Promise.all([...document.images].filter((i) => !i.complete).map((i) => new Promise((done) => { i.addEventListener('load', done); i.addEventListener('error', done) }))), wait(10_000)])
  await wait(500)
  let styles = 0
  const rules = (x: CSSStyleSheet) => [...x.cssRules].map((r) => r.cssText).join('\n')
  const visit = (root: Document | ShadowRoot) => {
    for (const e of root.querySelectorAll('*')) if (e.shadowRoot) visit(e.shadowRoot)
    for (const e of root.querySelectorAll('style')) {
      if (!e.sheet || e.sheet.disabled) continue
      const c = new CSSStyleSheet(), now = rules(e.sheet)
      try { c.replaceSync(e.textContent ?? '') } catch { continue }
      if (rules(c) !== now) { e.textContent = now; styles++ }
    }
    const adopted = root.adoptedStyleSheets.filter((x) => !x.disabled).map(rules).join('\n')
    if (adopted) { const e = document.createElement('style'); e.textContent = adopted; (root instanceof Document ? root.body : root).append(e); styles++ }
    // 浏览器会把样式地址换成本地文件名，原地址不记下来就找不到它引用的字体。
    for (const e of root.querySelectorAll<HTMLLinkElement>('link[rel~=stylesheet]')) e.setAttribute('data-glowui-from', e.href)
    for (const e of root.querySelectorAll('input')) { if (!/^(password|hidden|file)$/.test(e.type)) e.setAttribute('value', e.value); e.toggleAttribute('checked', e.checked) }
    for (const e of root.querySelectorAll('textarea')) e.textContent = e.value
    for (const e of root.querySelectorAll('canvas')) try { e.style.background = `url("${e.toDataURL()}") 0 0 / 100% 100% no-repeat` } catch { /* 画了别的网站的图，不让读 */ }
  }
  visit(document)
  document.documentElement.setAttribute('data-glowui-ready', '')
  console.log(`可以保存了：把网页另存为“网页，全部”。补写了 ${styles} 处脚本加上的样式。`)
}
export const saveScript = `(async () => {\n${findScroller}\n${walk}\n${prepare}\nawait prepare()\n})()`

/** 保存下来的文件常常没有扩展名（如头像），按内容判断类型。 */
export function sniff(b: Buffer, name = ''): string {
  const h = b.subarray(0, 12).toString('latin1'), text = b.subarray(0, 1000).toString('utf8')
  if (h.startsWith('\x89PNG')) return 'image/png'
  if (h.startsWith('\xff\xd8\xff')) return 'image/jpeg'
  if (h.startsWith('GIF8')) return 'image/gif'
  if (h.startsWith('RIFF') && h.endsWith('WEBP')) return 'image/webp'
  if (/^.{4}ftypavi[fs]/s.test(h)) return 'image/avif'
  if (h.startsWith('\0\0\x01\0') && !/\.ttf$/i.test(name)) return 'image/x-icon'
  if (h.startsWith('wOF2')) return 'font/woff2'
  if (h.startsWith('wOFF')) return 'font/woff'
  if (h.startsWith('\0\x01\0\0')) return 'font/ttf'
  if (/\.css$/i.test(name)) return 'text/css'
  return /^\s*(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*(<!DOCTYPE svg[^>]*>\s*)?<svg[\s>]/i.test(text) ? 'image/svg+xml' : ''
}

/** 老页面会按原来的编码（如 GBK）保存。 */
function text(b: Buffer): string {
  const label = b.subarray(0, 4096).toString('latin1').match(/charset\s*=?\s*["']?\s*([\w-]+)/i)?.[1] ?? 'utf-8'
  try { return new TextDecoder(label).decode(b) } catch { return b.toString('utf8') }
}

/** “网页，全部”：HTML 加同名的 _files 文件夹。先由浏览器解析成规整的写法，再与快照走同一套清理。 */
async function readComplete(file: string, folder: string): Promise<{ parts: Part[]; blank: number; bare: number }> {
  const raw = text(readFileSync(file)), url = raw.match(/<!-- saved from url=\(\d+\)(https?:\/\/\S+) -->/)?.[1] ?? UNKNOWN
  const { html, sheets, blank, bare } = await withBrowser(async (b) => {
    const page = await b.newPage()
    return page.evaluate(({ raw, tag, url }) => {
      const doc = new DOMParser().parseFromString(raw, 'text/html'), sheets: [string, string][] = []
      let blank = 0, bare = 0
      const visit = (root: Document | DocumentFragment) => {
        for (const e of root.querySelectorAll('script,noscript')) e.remove()
        const comments = doc.createTreeWalker(root, NodeFilter.SHOW_COMMENT), found: Node[] = []
        while (comments.nextNode()) found.push(comments.currentNode)
        for (const c of found) c.parentNode?.removeChild(c)
        blank += [...root.querySelectorAll<HTMLElement>('iframe,video,canvas')].filter((e) => !e.style.backgroundImage).length
        // 空的 <style>、没有任何样式的组件，多半是样式由脚本加上、没存下来。
        bare += [...root.querySelectorAll('style')].filter((x) => !x.textContent!.trim()).length
        if (root instanceof DocumentFragment && root.querySelector('div,button,span,a,ul,p') && !root.querySelector('style,link[rel~=stylesheet]')) bare++
        // 浏览器把站内链接都写成了完整网址，会对不上 a[href^="#"]、a[href^="http"] 这类样式，改回站内写法。
        for (const a of root.querySelectorAll('a[href],area[href]')) try {
          const to = new URL(a.getAttribute('href')!), at = new URL(url)
          if (to.origin === at.origin) a.setAttribute('href', to.hash && to.pathname + to.search === at.pathname + at.search ? to.hash : to.pathname + to.search + to.hash)
        } catch { /* 本来就是相对地址 */ }
        for (const l of root.querySelectorAll('link[rel~=stylesheet]')) { sheets.push([l.getAttribute('href') ?? '', l.getAttribute('data-glowui-from') ?? '']); l.removeAttribute('data-glowui-from') }
        for (const x of root.querySelectorAll('style')) {
          const e = doc.createElement(tag), media = x.getAttribute('media')
          e.textContent = media && media !== 'all' ? `@media ${media}{${x.textContent}}` : x.textContent
          x.replaceWith(e)
        }
        for (const t of root.querySelectorAll('template')) if (t.hasAttribute('shadowrootmode')) visit(t.content); else t.remove()
      }
      visit(doc)
      if (doc.documentElement.hasAttribute('data-glowui-ready')) { bare = 0; doc.documentElement.removeAttribute('data-glowui-ready') }
      const type = doc.doctype && new XMLSerializer().serializeToString(doc.doctype)
      return { html: (type ? type + '\n' : '') + doc.documentElement.outerHTML, sheets, blank, bare }
    }, { raw, tag: HELD, url })
  })
  // 浏览器不改写样式文件里的相对地址，也不记它原来在哪。页面里别处提到过就用那个，否则当作与页面同级。
  const origin = (name: string) => {
    const file = name.replace(/\(\d+\)(?=\.\w+$)/, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const hit = [...raw.matchAll(new RegExp(`(?:https?:)?[\\w./:@%+~-]*/${file}(?![\\w.-])`, 'g'))].map((m) => m[0]).find((u) => !u.includes('_files/'))
    try { return new URL(hit ?? url, url).href } catch { return url }
  }
  const css = new Map(sheets.map(([h, from]) => { try { return [decodeURIComponent(h).split('/').pop()!, from] } catch { return [h, from] } }))
  const files = readdirSync(folder, { withFileTypes: true }).filter((e) => e.isFile()).map(({ name }): Part => {
    const body = readFileSync(join(folder, name)), type = css.has(name) ? 'text/css' : sniff(body, name)
    const at = new URL(`x_files/${encodeURIComponent(name)}`, url).href
    return type === 'text/css' ? { url: at, type, body: Buffer.from(text(body)), from: css.get(name) || origin(name) } : { url: at, type, body }
  })
  return { parts: [{ url, type: 'text/html', body: Buffer.from(html) }, ...files], blank, bare }
}

/** 从原网站补取没存下来的字体和图片。不带登录信息；取不到就算了。 */
async function download(urls: string[]): Promise<Part[]> {
  const got: Part[] = [], queue = urls.slice(0, 300)
  await Promise.all(Array.from({ length: 8 }, async () => {
    for (let url = queue.shift(); url; url = queue.shift()) try {
      const r = await fetch(url, { signal: AbortSignal.timeout(10_000) })
      if (!r.ok || Number(r.headers.get('content-length')) > 20e6) { await r.body?.cancel(); continue }
      const body = Buffer.from(await r.arrayBuffer()), mime = (r.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase()
      const type = sniff(body, new URL(url).pathname) || (mime === 'text/css' ? mime : '')
      if (type) got.push({ url, type, body })
    } catch { /* 取不到 */ }
  }))
  return got
}

/** 浏览器“另存为”的网页：.mhtml，或带 _files 文件夹的 .html。返回需要告诉用户的事。 */
export async function importSaved(file: string, dir: string, online: boolean): Promise<string[]> {
  const folder = savedFolder(file), notes: string[] = []
  const { parts, blank, bare } = folder ? await readComplete(file, folder) : { parts: parseMhtml(readFileSync(file, 'utf8')), blank: 0, bare: 0 }
  let out = unpack(parts)
  const first = out.missing.size
  // 补来的样式文件可能又引用别的文件，多取两轮。
  const tried = new Set<string>()
  for (let i = 0; online && i < 3; i++) {
    const want = [...out.missing].filter((u) => !tried.has(u))
    for (const u of want) tried.add(u)
    const got = await download(want)
    if (!got.length) break
    parts.push(...got); out = unpack(parts)
  }
  mkdirSync(join(dir, 'assets'), { recursive: true })
  for (const [name, body] of out.files) writeFileSync(join(dir, name), body)
  writeFileSync(join(dir, 'source.html'), out.html)
  if (!folder) notes.push('.mhtml 会丢掉一部分组件样式和边框。画面与原页面不同时，请改存为“网页，全部”再导入')
  if (out.missing.size) {
    const hosts = [...new Set([...out.missing].map((u) => new URL(u).host))]
    notes.push(`样式引用的 ${out.missing.size} 个字体或图片${online ? '没有取到' : '不在保存的文件里'}（${hosts.slice(0, 3).join('、')}${hosts.length > 3 ? ' 等' : ''}）${online ? '' : '。加 --fetch 重建可从原网站补取，不带登录信息'}`)
  }
  if (first > out.missing.size) notes.push(`已从原网站补取 ${first - out.missing.size} 个字体或图片`)
  if (blank) notes.push(`${blank} 处内嵌页面、视频或画布没有画面，会显示为空白`)
  if (bare) notes.push(`${bare} 处样式可能是脚本加上的，浏览器没有存下来。画面不对时，先在页面的控制台运行 glowui save-script 输出的脚本，再另存`)
  return notes
}

/** .html 旁边由浏览器一起存下的素材文件夹。 */
export function savedFolder(file: string): string | null {
  const folder = file.replace(/\.html?$/i, '_files')
  return folder !== file && existsSync(folder) ? folder : null
}

type Options = { size: Size; scale: number; waitFor?: string; colorScheme?: ColorScheme }

/** 返回与原页面的差异说明；空数组表示一致。有差异多半是页面当时还没加载稳，重存一次并保留更接近的那份。 */
export async function freeze(url: string, dir: string, o: Options): Promise<string[]> {
  const first = await once(url, dir, o)
  if (!first.length) return first
  const again = mkdtempSync(join(tmpdir(), 'glowui-freeze-'))
  try {
    const second = await once(url, again, o).catch(() => null)
    if (!second || second.length >= first.length) return first
    rmSync(join(dir, 'assets'), { recursive: true, force: true })
    cpSync(again, dir, { recursive: true })
    return second
  } finally { rmSync(again, { recursive: true, force: true }) }
}

async function once(url: string, dir: string, o: Options): Promise<string[]> {
  return withBrowser(async (b) => {
    const seen: Promise<Part | null>[] = []
    const page = await openUrl(b, url, o.size, o.scale, o.waitFor, o.colorScheme, (r) => {
      const type = r.request().resourceType()
      if (type !== 'font' && type !== 'image' && type !== 'stylesheet') return
      const mime = (r.headers()['content-type'] ?? '').split(';')[0]!.trim().toLowerCase(), byExt = r.url().match(/\.(woff2?|ttf)(?:$|\?)/i)?.[1]?.toLowerCase()
      const kind = EXT[mime] ? mime : byExt ? `font/${byExt}` : ''
      if (r.ok() && kind) seen.push(r.body().then((body) => ({ url: r.url(), type: kind, body }), () => null))
    })
    // 很多页面滚到才加载内容。从头到尾滚一遍再回到顶部；无限加载的页面以最初的高度为限，最多 40 屏。
    await runClock(page)
    await page.evaluate(`(${walk})(${findScroller})`)
    await page.waitForLoadState('networkidle', { timeout: 5_000 }).catch(() => {})
    // 还没滚到的懒加载图片，快照里没有。
    await page.evaluate(async () => {
      for (const i of document.images) i.loading = 'eager'
      const wait = [...document.images].filter((i) => !i.complete)
      await Promise.race([Promise.all(wait.map((i) => new Promise((done) => { i.addEventListener('load', done); i.addEventListener('error', done) }))), new Promise((done) => setTimeout(done, 10_000))])
      // 用户看到的输入内容在属性里没有，补进去才能存下来；密码除外。
      for (const e of document.querySelectorAll('input')) { if (!/^(password|hidden|file)$/.test(e.type)) e.setAttribute('value', e.value); e.toggleAttribute('checked', e.checked) }
      for (const e of document.querySelectorAll('textarea')) e.textContent = e.value
    })
    await holdClock(page, url)
    // 内嵌页面、视频和画布无法存成 DOM，把当时的画面垫在元素背后。
    const shots = await page.locator('iframe:visible, video:visible, canvas:visible').all()
    let blank = Math.max(0, shots.length - 20)
    // 截图时只留这个元素：盖在上面的文字若一起截进去，微调移动文字后会出现重影。
    const alone = '*{visibility:hidden!important}html,body{background:transparent!important}[data-glowui-shot] *{visibility:visible!important}:has([data-glowui-shot]){opacity:1!important;filter:none!important}'
    // 先取全部句柄，截图过程中其他元素不可见，不能再按可见性查找。
    const handles = await Promise.all(shots.slice(0, 20).map((x) => x.elementHandle({ timeout: 5000 }).catch(() => null)))
    // 不用 screenshot 的 style 选项：它会作用到内嵌页面里，把内容一起藏掉。
    const hide = handles.length ? await page.addStyleTag({ content: alone }) : null
    for (const el of handles) {
      if (!el) { blank++; continue }
      try {
        await el.evaluate((e) => { e.setAttribute('data-glowui-shot', ''); (e as HTMLElement).style.setProperty('visibility', 'visible', 'important') })
        const png = await el.screenshot({ timeout: 5000, animations: 'disabled', omitBackground: true })
        await el.evaluate((e, src) => { for (const [k, v] of [['background-image', `url("${src}")`], ['background-size', '100% 100%'], ['background-origin', 'border-box'], ['background-repeat', 'no-repeat']]) (e as HTMLElement).style.setProperty(k!, v!, 'important') }, `data:image/png;base64,${png.toString('base64')}`)
      } catch { blank++ }
      await el.evaluate((e) => { e.removeAttribute('data-glowui-shot'); (e as HTMLElement).style.removeProperty('visibility') }).catch(() => {})
    }
    await hide?.evaluate((e) => (e as Element).remove())
    // 截图会滚动页面，回到顶部后等目录高亮之类的状态复位。
    if (shots.length) { await page.evaluate(() => scrollTo(0, 0)); await page.waitForTimeout(500) }
    // 原页面自己就没加载完时，快照与它“一致”没有意义，要单独说明。
    const state = await page.evaluate(() => ({ done: document.readyState === 'complete', missing: [...document.images].filter((i) => !i.naturalWidth && i.checkVisibility() && i.getBoundingClientRect().width > 2).length }))
    // 等页面安静下来再存；一直在动的页面等几次就算了。
    let live = plain(await measure(page))
    for (let i = 0; i < 6; i++) {
      await page.waitForTimeout(400)
      const now = plain(await measure(page)), same = !check(live, now, { maxShift: 1, maxHeightChange: 1 }).length
      live = now
      if (same) break
    }
    // 响应式图片只留浏览器实际选用的那张，并保留像素密度，否则没有固定宽高的图会变大。
    await page.evaluate(async (scroll) => {
      for (const e of document.querySelectorAll('*')) if (e !== document.scrollingElement && e !== document.body && (e.scrollLeft || e.scrollTop)) e.setAttribute(scroll, `${e.scrollLeft},${e.scrollTop}`)
      // 脚本能在 <p> 里放块级元素，写成 HTML 再解析时 <p> 会被提前关闭，换成外观相同的 <span>。
      const block = 'p,div,ul,ol,dl,table,h1,h2,h3,h4,h5,h6,section,article,aside,header,footer,nav,main,form,pre,figure,blockquote,hr,fieldset,details'
      for (const e of [...document.querySelectorAll(block.split(',').map((t) => `p ${t}`).join(','))].reverse()) {
        const s = getComputedStyle(e), span = document.createElement('span'), keep = ['display', 'margin', 'padding', 'font-size', 'font-weight', 'white-space'].map((k) => [k, s.getPropertyValue(k)] as const)
        for (const a of e.attributes) span.setAttribute(a.name, a.value)
        for (const [k, v] of keep) span.style.setProperty(k, v)
        span.append(...e.childNodes)
        e.replaceWith(span)
      }
      await Promise.all([...document.images].map(async (i) => {
        let src = i.currentSrc
        if (!src || !i.naturalWidth) return
        const probe = new Image(), width = i.naturalWidth
        probe.src = src
        await Promise.race([probe.decode().catch(() => {}), new Promise((done) => setTimeout(done, 3000))])
        if (src.startsWith('blob:')) src = await fetch(src).then((r) => r.blob()).then((b) => new Promise<string>((done) => { const f = new FileReader(); f.onload = () => done(String(f.result)); f.readAsDataURL(b) })).catch(() => src)
        const density = probe.naturalWidth ? probe.naturalWidth / width : 1
        i.removeAttribute('sizes'); i.removeAttribute('srcset')
        i.setAttribute('src', src)
        if (Math.abs(density - 1) > 0.01 && !src.startsWith('data:')) i.setAttribute('srcset', `${src} ${density}x`)
      }))
    }, SCROLL)
    // 快照会丢掉脚本注入的样式（adoptedStyleSheets）和组件内部的 <style>，先放进占位元素，拆包时还原。
    await page.evaluate((tag) => {
      const visit = (root: Document | ShadowRoot) => {
        for (const e of root.querySelectorAll('*')) if (e.shadowRoot) visit(e.shadowRoot)
        const hold = (text: string) => { const e = document.createElement(tag); e.textContent = text; return e }
        const rules = (x: CSSStyleSheet) => [...x.cssRules].map((r) => r.cssText).join('\n')
        // 原文与当前规则一致就用原文；被脚本改写过的（CSS-in-JS）用当前规则。
        const same = (text: string, sheet: CSSStyleSheet) => { try { const c = new CSSStyleSheet(); c.replaceSync(text); return rules(c) === rules(sheet) } catch { return false } }
        for (const x of root.querySelectorAll('style')) {
          if (!x.sheet || x.sheet.disabled || (x.media && x.media !== 'all')) continue
          const text = x.textContent ?? ''
          if (same(text, x.sheet)) x.replaceWith(hold(text))
          else if (!(root instanceof Document)) x.replaceWith(hold(rules(x.sheet)))
        }
        const adopted = root.adoptedStyleSheets.filter((x) => !x.disabled).map(rules).join('\n')
        if (adopted) (root instanceof Document ? root.body : root).append(hold(adopted))
      }
      visit(document)
    }, HELD)
    const { data } = await (await page.context().newCDPSession(page)).send('Page.captureSnapshot', { format: 'mhtml' })
    const { html, files } = unpack(parseMhtml(data), (await Promise.all(seen)).filter((x) => x !== null))
    await page.context().close()
    mkdirSync(join(dir, 'assets'), { recursive: true })
    for (const [name, body] of files) writeFileSync(join(dir, name), body)
    writeFileSync(join(dir, 'source.html'), html)
    const { page: again } = await openStatic(b, html, o.size, o.scale, dir, o.colorScheme)
    const notes = check(live, plain(await measure(again)), { maxShift: 2, maxHeightChange: 8 }).map((f) => f.message)
    await again.context().close()
    if (!state.done) notes.push('保存时页面还没有加载完，内容可能不全，建议网络稳定后重建')
    if (state.missing) notes.push(`原页面有 ${state.missing} 张图片没有加载出来`)
    if (blank) notes.push(`${blank} 处内嵌页面、视频或画布没有存到画面，会显示为空白`)
    return notes
  })
}
