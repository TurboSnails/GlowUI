import { readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { extname, relative, resolve, sep } from 'node:path'
import type { Case } from './store.ts'
import { chromium, type Browser, type BrowserContextOptions, type Page, type Response } from 'playwright-core'

/** macOS 上多个 Chrome 同时启动和退出时，临时签名副本（code_sign_clone）会被互相清掉，启动偶发崩溃。只重试启动。 */
async function launch(args: string[]): Promise<Browser> {
  const executablePath = process.env.GLOWUI_CHROME
  for (let i = 1; ; i++) {
    try { return await chromium.launch(executablePath ? { executablePath, args } : { channel: 'chrome', args }) } catch (e) {
      if (i === 4 || !/code_sign_clone/.test(String(e))) throw e
      await new Promise((r) => setTimeout(r, 300 * i))
    }
  }
}

/** 用本机已安装的 Chrome，不下载浏览器。 */
function browserPool(args: string[]) {
  let shared: Promise<Browser> | null = null, users = 0, idle: NodeJS.Timeout | undefined
  /** 并行和连续的任务共用一个实例，空闲片刻后关闭。各任务用独立 context，互不影响。 */
  return async function use<T>(fn: (browser: Browser) => Promise<T>): Promise<T> {
    users++
    clearTimeout(idle)
    try {
      let browser = await (shared ??= launch(args))
      if (!browser.isConnected()) browser = await (shared = launch(args))
      return await fn(browser)
    } catch (e) {
      if (shared && !(await shared.then((b) => b.isConnected(), () => false))) shared = null
      throw e
    } finally {
      if (--users === 0) idle = setTimeout(() => { const b = shared; shared = null; b?.then((x) => x.close(), () => {}) }, 200)
    }
  }
}

// 同一张圆角卡片在 GPU 上重绘时边缘可能相差一个色阶。按案例隔离进程，
// 旧稿仍用原来的光栅化方式，截图重放始终逐字节核对。
export const withBrowser = browserPool([])
const withCpuRaster = browserPool(['--disable-gpu-rasterization'])
export function withCaseBrowser<T>(c: Case, fn: (browser: Browser) => Promise<T>): Promise<T> {
  return c.source.kind === 'brief' && c.raster === 'cpu' ? withCpuRaster(fn) : withBrowser(fn)
}

export type ColorScheme = 'light' | 'dark'
export type Size = { width: number; height: number }
export const SCROLL = 'data-glowui-scroll'
const ORIGIN = 'http://glowui.invalid'
const TYPES: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.avif': 'image/avif', '.ico': 'image/x-icon', '.gif': 'image/gif', '.svg': 'image/svg+xml', '.css': 'text/css', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf' }

export const assetExtensions = Object.keys(TYPES)
export type ObserveAsset = (path:string,contentType:string,bytes:Buffer|undefined)=>void
export type MissingAssets = {image:string[]; stylesheet:string[]}

const context = (size: Size, scale: number, extra: BrowserContextOptions): BrowserContextOptions =>
  ({ viewport: size, deviceScaleFactor: scale, reducedMotion: 'reduce', locale: 'zh-CN', ...extra })

// 用 CSP 而不是关掉 JS：页面自带脚本不执行，但 axe-core 等检查代码仍能用定时器。
const CSP = "script-src 'none'; object-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none'"

/** 打开静态或生成的 HTML：禁止脚本，只放行素材目录内的文件，其余请求全部拦截并记录。 */
export async function openStatic(browser: Browser, html: string, size: Size, scale = 1, assetRoot?: string, colorScheme: ColorScheme = 'light', observe?:ObserveAsset): Promise<{ page: Page; blocked: string[]; missing:MissingAssets }> {
  const page = await (await browser.newContext(context(size, scale, { colorScheme }))).newPage()
  const blocked: string[] = []
  const missing:MissingAssets={image:[],stylesheet:[]}
  const root = assetRoot && resolve(assetRoot)
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url())
    if (url.origin === ORIGIN && url.pathname === '/') return route.fulfill({ headers: { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': CSP }, body: patient(html) })
    if (url.origin === ORIGIN && root) {
      let file: string|undefined
      try { file = resolve(root, '.' + decodeURIComponent(url.pathname)) } catch { /* 地址编码有误，按缺失资源处理。 */ }
      if (file && file.startsWith(root + sep)) {
        const type = TYPES[extname(file).toLowerCase()]
        if (type) {
          const body = await readFile(file).catch(()=>undefined)
          observe?.(relative(root,file),type,body)
          if (body) return route.fulfill({ contentType: type, body: type === 'text/css' ? patient(body.toString('utf8')) : body })
        }
      }
    }
    const kind=route.request().resourceType()
    if (kind==='image' || kind==='stylesheet') missing[kind].push(url.href)
    blocked.push(url.origin === ORIGIN ? url.pathname : url.href)
    return route.abort()
  })
  await page.goto(ORIGIN + '/', { waitUntil: 'load' })
  // 冻结的页面用这个属性记下内部滚动区的位置。
  if (html.includes(SCROLL)) await page.evaluate((k) => { for (const e of document.querySelectorAll(`[${k}]`)) { const [x, y] = e.getAttribute(k)!.split(',').map(Number); e.scrollTo({ left: x, top: y, behavior: 'instant' }) } }, SCROLL)
  await settle(page)
  return { page, blocked, missing }
}

/**
 * 时钟和“3 分钟前”会让两次渲染不一致，但时间一直不动，靠 Date.now() 推进的图表动画又会停在第一帧。
 * 所以加载时从同一时刻起照常走，测量前跳到约定的时刻停住：动画立即走完，每次渲染看到的时间也相同。
 */
const NOW = Date.now(), CLOCK = '__glowuiClock'
const clockScript = `(() => {
  const D = Date, perf = performance, clock = { at: ${NOW}, since: 0, read: -1e9, held: false }
  // 走时按整秒跳：加载快慢差几毫秒时，页面写出来的时间仍相同。
  const now = () => (clock.read = perf.now(), clock.held) ? clock.at : clock.at + Math.floor((perf.now() - clock.since) / 1000) * 1000
  Object.defineProperty(globalThis, '${CLOCK}', { value: { idle: () => perf.now() - clock.read, run() { if (clock.held) { clock.held = false; clock.since = perf.now() } }, hold() { clock.at = ${NOW} + (clock.turns = (clock.turns ?? 0) + 1) * 30000; clock.held = true } } })
  const F = new Proxy(D, {
    construct: (t, args, target) => Reflect.construct(t, args.length ? args : [now()], target),
    apply: (t) => new t(now()).toString(),
    get: (t, k) => (k === 'now' ? now : Reflect.get(t, k)),
  })
  D.prototype.constructor = F
  globalThis.Date = F
  // 演示数据、随机推荐也会让前后两张图不一样，固定随机数的种子。加密用的随机数不受影响。
  // 每个脚本文件各用一串：统计脚本的执行先后不定，共用会打乱图表拿到的数。
  const seeds = new Map()
  let calls = 0
  const caller = () => {
    if (++calls > 20000) return ''
    const limit = Error.stackTraceLimit
    Error.stackTraceLimit = 3
    const line = String(new Error().stack).split('\\n')[3] ?? ''
    Error.stackTraceLimit = limit
    return line.replace(/^.*?((https?|file|data|blob):)/, '$1').replace(/(:\\d+)+\\)?$/, '')
  }
  Math.random = () => {
    const key = caller(), seed = ((seeds.get(key) ?? 0x2f6e2b1) + 0x6d2b79f5) | 0
    seeds.set(key, seed)
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
})()`
type Clock = { run(): void; hold(): void; idle(): number }
export const runClock = (page: Page) => page.evaluate((k) => (globalThis as unknown as Record<string, Clock>)[k]?.run(), CLOCK)
/** 停住时间后，页面上的数字还会不会自己再刷新一次。true 的地址以后每次都等到刷新完。 */
const refreshes = new Map<string, boolean>()
export const markRestless = (url: string) => { refreshes.set(url, true) }
export async function holdClock(page: Page, url: string): Promise<void> {
  const ticking = await page.evaluate((k) => ((globalThis as unknown as Record<string, Clock>)[k]?.idle() ?? Infinity) < 1500, CLOCK)
  // 停两次：有的图表第一段动画结束后才开始第二段。
  for (let i = 0; i < 2; i++) await page.evaluate(async (k) => {
    (globalThis as unknown as Record<string, Clock>)[k]?.hold()
    await new Promise((done) => { setTimeout(done, 300); requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(done))) })
  }, CLOCK)
  // 一直在读时间的页面（时钟、滚动的数字），要等它自己下一次刷新到停住的时刻。
  // 第一次遇到时多看几秒，确认它不会再变，之后就不用等了。
  if (refreshes.get(url) ?? ticking) {
    const before = await page.evaluate(() => document.body.innerText)
    const changed = await page.waitForFunction((t) => document.body.innerText !== t, before, { timeout: 4500 }).then(() => true, () => false)
    if (changed) { refreshes.set(url, true); await page.waitForTimeout(1000) } else if (!refreshes.has(url)) refreshes.set(url, false)
  }
}


const SAVE = '可以在自己的浏览器里打开它，另存为“网页，全部”，再用 --html 文件.html 新建案例'

/** 没登录时多数网站会跳到登录页并照常返回 200。只在地址变了、且新页面有密码框时才算；直接给登录页地址不受影响。 */
async function refuseLogin(page: Page, asked: string): Promise<void> {
  const where = (u: string) => { const x = new URL(u); return x.host.replace(/^www\./, '') + x.pathname.replace(/\/$/, '') + (/^#!?\//.test(x.hash) ? x.hash.replace(/\?.*$/, '') : '') }
  const now = page.url()
  if (where(now) === where(asked) || !(await page.locator('input[type=password]:visible').count())) return
  await page.context().close()
  const at = new URL(now)
  throw new Error(`页面跳到了登录页 ${at.origin}${at.pathname}，不是目标页面。${SAVE}；要调的就是登录页时，直接用它的地址`)
}

/** 用户在 GlowUI 打开的窗口里登录后留下的状态。只存在本机。 */
export type Login = { cookies: any[]; origins: { origin: string; localStorage: { name: string; value: string }[] }[]; origin?: string; session?: Record<string, string> }
const local = (u: string) => /^(localhost|127\.0\.0\.1|\[::1\])$/.test(new URL(u).hostname)
/** 开发服务器换了端口，浏览器会当成另一个网站，把本机地址的登录状态搬到当前端口。 */
export function loginFor(file: string, url: string): { state: Omit<Login, 'session' | 'origin'>; session: Record<string, string> } {
  const { session = {}, origin, ...state } = JSON.parse(readFileSync(file, 'utf8')) as Login, to = new URL(url).origin
  const same = origin === to || (local(url) && (origin === undefined || local(origin)))
  return { session: same ? session : {}, state: { ...state, origins: state.origins.map((o) => (local(o.origin) && local(url) ? { ...o, origin: to } : o)) } }
}

/** 打开用户自己的运行中页面。只读：不点击、不提交。 */
export async function openUrl(browser: Browser, url: string, size: Size, scale = 1, waitFor?: string, colorScheme: ColorScheme = 'light', onResponse?: (r: Response) => void, login?: string): Promise<Page> {
  const kept = login ? loginFor(login, url) : null
  const page = await (await browser.newContext(context(size, scale, { bypassCSP: true, colorScheme, ...(kept ? { storageState: kept.state } : {}) }))).newPage()
  if (kept && Object.keys(kept.session).length) await page.addInitScript(({ origin, values }) => { if (location.origin === origin) for (const [k, v] of Object.entries(values)) sessionStorage.setItem(k, v) }, { origin: new URL(url).origin, values: kept.session })
  await page.addInitScript(clockScript)
  if (onResponse) page.on('response', onResponse)
  const sheets: Promise<{ url: string; text: string } | null>[] = []
  page.on('response', (r) => { if (r.request().resourceType() === 'stylesheet' && r.ok()) sheets.push(r.text().then((text) => ({ url: r.url(), text }), () => null)) })
  // 个别第三方请求可能一直不结束，不为它放弃整页。
  const status = (await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45_000 }))?.status() ?? 200
  // 404 页也可能是要设计的界面，放行；拒绝访问和服务器错误时，看到的不是用户要调的页面。
  if ([401, 403, 407, 429].includes(status) || status >= 500) {
    await page.context().close()
    if (status >= 500) throw new Error(`网站返回 ${status}，服务器暂时无法处理请求。请检查项目是否正常运行，恢复后重试`)
    if (status === 429) throw new Error('网站返回 429，请求过多。请稍后重试')
    if (status === 407) throw new Error('网站返回 407，请检查网络代理的认证设置后重试')
    throw new Error(`网站返回 ${status}，打开的是登录、验证或错误页，不是目标页面。${SAVE}`)
  }
  await page.waitForLoadState('load', { timeout: 20_000 }).catch(() => {})
  // 指定了等待元素时以它为准；等不到，再看是不是被带到了登录页。
  if (waitFor) await page.waitForSelector(waitFor, { timeout: 20_000 }).catch(async (e) => { await refuseLogin(page, url); throw e })
  else await page.waitForLoadState('networkidle', { timeout: 5_000 }).catch(() => {})
  // 开发服务器冷启动时网络会先静下来一阵，脚本还没画出任何东西。真的空白页等满时间后照常往下走。
  if (!waitFor) await page.waitForFunction(() => document.body && (document.body.innerText.trim() || document.body.querySelector('img,svg,canvas,video,input')), undefined, { timeout: 8_000 }).catch(() => {})
  if (!waitFor) await refuseLogin(page, url)
  await settleFonts(page, (await Promise.all(sheets)).filter((x) => x !== null))
  await page.evaluate(() => {
    // 贴着屏幕顶边的细加载条（NProgress、react-top-loading-bar 等）只在加载时出现，收起的时机每次不同，不属于设计。
    for (const e of document.querySelectorAll<HTMLElement>('body [style], #nprogress, #nprogress *')) {
      const s = getComputedStyle(e), r = e.getBoundingClientRect()
      if (e.id === 'nprogress' || (s.position === 'fixed' && r.top <= 0 && r.height <= 5 && !e.textContent!.trim() && /width|transform/.test(e.getAttribute('style') ?? ''))) e.style.setProperty('display', 'none', 'important')
    }
  })
  await holdClock(page, url)
  return page
}

/**
 * font-display: optional / fallback 只给字体约 100ms，赶不上就整页用后备字体，两次渲染会因此不同。
 * 统一等到网页字体，这也是用户有缓存后看到的样子。
 */
const patient = (css: string) => css.replace(/(font-display\s*:\s*)(?:optional|fallback)/gi, '$1block')
const settle = (page: Page) => page.evaluate(async () => {
  // content-visibility: auto 的内容在屏幕外不排版，高度和文字都量不到，先展开。hidden 是真的隐藏，不动。
  for (const e of document.querySelectorAll<HTMLElement>('body *')) if (getComputedStyle(e).getPropertyValue('content-visibility') === 'auto') e.style.setProperty('content-visibility', 'visible', 'important')
  document.body?.getBoundingClientRect()
  await Promise.race([document.fonts.ready, new Promise((done) => setTimeout(done, 5000))])
})

/** 运行中的页面不能改源文件，补一份同名、会等待的 @font-face 盖过原来的。 */
async function settleFonts(page: Page, sheets: { url: string; text: string }[]): Promise<void> {
  const inline = await page.evaluate(() => [...document.querySelectorAll('style')].map((e) => e.textContent ?? ''))
  const rules = [...sheets, ...inline.map((text) => ({ url: page.url(), text }))].flatMap(({ url, text }) =>
    (text.match(/@font-face\s*\{[^}]*\}/gi) ?? []).filter((r) => patient(r) !== r)
      .map((r) => patient(r).replace(/url\(\s*["']?(?!data:)([^"')]+)["']?\s*\)/gi, (m, u) => { try { return `url("${new URL(u, url).href}")` } catch { return m } })))
  if (rules.length) await page.addStyleTag({ content: rules.join('\n') })
  await settle(page)
}

// 仅供测量前暂停过渡。严格 CSP 下保留原样，不能因此跳过真正的样式补丁或隐藏要求。
export async function pauseTransitions(page: Page, instantScroll = false) {
  try {
    await page.addStyleTag({ content: '*,*::before,*::after{transition:none!important}' + (instantScroll ? '*{scroll-behavior:auto!important}' : '') })
  } catch (e) {
    if (!/Content Security Policy/i.test(String(e))) throw e
  }
}

/** 隐藏弹窗、Cookie 提示等挡住界面的元素。选择器写错时直接报错，不静默忽略。 */
export async function hideOn(page: Page, selectors: string[] = []): Promise<void> {
  if (!selectors.length) return
  await page.evaluate((list) => { for (const s of list) try { document.querySelector(s) } catch { throw new Error(`隐藏用的选择器无效：${s}`) } }, selectors)
  await page.addStyleTag({ content: selectors.map((s) => `${s}{display:none!important}`).join('\n') })
}

/** 找出盖住首屏大半的弹层，返回可用于 --hide 的选择器。全屏固定的页面外壳（里面就是正文）不算。 */
export const coveredBy = (page: Page): Promise<string | null> => page.evaluate(() => {
  const W = innerWidth, H = innerHeight, name = (e: Element) => (e.id ? '#' + CSS.escape(e.id) : e.classList.length ? '.' + [...e.classList].slice(0, 2).map((c) => CSS.escape(c)).join('.') : null)
  const points = [.2, .5, .8].flatMap((x) => [.2, .5, .8].map((y) => document.elementFromPoint(W * x, H * y)))
  const count = new Map<Element, number>()
  for (const p of points) for (let e: Element | null = p; e && e !== document.body && e !== document.documentElement; e = e.parentElement) if (getComputedStyle(e).position === 'fixed') { count.set(e, (count.get(e) ?? 0) + 1) }
  for (const [e, n] of [...count].sort((a, b) => b[1] - a[1])) {
    if (n < 5) break
    const outside = [...document.body.querySelectorAll('*')].filter((x) => !e.contains(x) && !x.contains(e) && x.childElementCount === 0 && x.textContent!.trim() && x.checkVisibility({ visibilityProperty: true, opacityProperty: true })).filter((x) => { const r = x.getBoundingClientRect(); return r.width && r.bottom > 0 && r.top < H && r.right > 0 && r.left < W }).length
    if (outside >= 5) return name(e) ?? e.tagName.toLowerCase()
  }
  return null
})

/** 导航里通往的其他页面。跳过退出、删除、导出这类打开就会起作用的地址。 */
export async function navLinks(page: Page): Promise<{ path: string; text: string }[]> {
  const found = await page.evaluate(() => [...document.querySelectorAll<HTMLAnchorElement>('nav a[href], aside a[href], header a[href], [role=navigation] a[href], [role=menu] a[href]'),
    // 不少项目的侧栏和顶栏没有用语义标签，按位置认：贴着左边或顶边的一栏。
    ...[...document.querySelectorAll<HTMLAnchorElement>('a[href]')].filter((a) => { const r = a.getBoundingClientRect(); return r.width > 0 && (r.right <= Math.min(340, innerWidth * 0.3) || r.bottom <= 90) })]
    .filter((a) => a.origin === location.origin && !a.hasAttribute('download') && a.target !== '_blank').map((a) => ({ path: a.pathname + a.search + (/^#!?\//.test(a.hash) ? a.hash : ''), text: (a.textContent ?? '').replace(/\s+/g, ' ').trim(), name: a.innerText.trim().split('\n')[0]!.trim() })))
  const action = (s: string) => {
    const words = s.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/_/g, ' ')
    if (/\b(?:cancel|delete|remove|destroy|log[ -]?out|sign[ -]?out|pay|confirm|submit|approve|reject|export|download|unsubscribe|deactivate|revoke|dismiss|accept|deny|refund)\b/i.test(words)) return true
    return s.split(/[/?#&=]/).some((part) => {
      const label = part.replace(/\.html?$/i, '').replace(/\s*[（(]?\d+[)）]?$/, '')
      return /取消|删除|移除|退出|注销|登出|支付|付款|确认|提交|审批|同意|拒绝|下载|导出|退订|退款|撤销|作废/.test(label) && !/(?:列表|管理|记录|历史|中心|设置|明细|详情|状态|统计)$/.test(label)
    })
  }
  const blocked = new Set(found.filter(({ path, text }) => {
    try { return action(decodeURIComponent(path)) || action(text) } catch { return true }
  }).map((x) => x.path))
  const safe = found.filter((x) => !blocked.has(x.path))
  // 同一个地址常有标志和菜单两个链接，取有文字的。只取第一行，后面多半是未读数之类的角标。
  return [...Map.groupBy(safe, (x) => x.path)].map(([path, all]) => ({ path, text: all.find((x) => x.name)?.name ?? '' }))
}
