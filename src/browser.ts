import { readFile } from 'node:fs/promises'
import { extname, resolve, sep } from 'node:path'
import { chromium, type Browser, type BrowserContextOptions, type Page } from 'playwright-core'

/** macOS 上多个 Chrome 同时启动和退出时，临时签名副本（code_sign_clone）会被互相清掉，启动偶发崩溃。只重试启动。 */
async function launch(): Promise<Browser> {
  const executablePath = process.env.GLOWUI_CHROME
  for (let i = 1; ; i++) {
    try { return await chromium.launch(executablePath ? { executablePath } : { channel: 'chrome' }) } catch (e) {
      if (i === 4 || !/code_sign_clone/.test(String(e))) throw e
      await new Promise((r) => setTimeout(r, 300 * i))
    }
  }
}

/** 用本机已安装的 Chrome，不下载浏览器。 */
export async function withBrowser<T>(fn: (browser: Browser) => Promise<T>): Promise<T> {
  const browser = await launch()
  try { return await fn(browser) } finally { await browser.close() }
}

export type Size = { width: number; height: number }
const ORIGIN = 'http://glowui.invalid'
const TYPES: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.svg': 'image/svg+xml', '.css': 'text/css', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf' }

const context = (size: Size, scale: number, extra: BrowserContextOptions): BrowserContextOptions =>
  ({ viewport: size, deviceScaleFactor: scale, reducedMotion: 'reduce', locale: 'zh-CN', ...extra })

// 用 CSP 而不是关掉 JS：页面自带脚本不执行，但 axe-core 等检查代码仍能用定时器。
const CSP = "script-src 'none'; object-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none'"

/** 打开静态或生成的 HTML：禁止脚本，只放行素材目录内的文件，其余请求全部拦截并记录。 */
export async function openStatic(browser: Browser, html: string, size: Size, scale = 1, assetRoot?: string): Promise<{ page: Page; blocked: string[] }> {
  const page = await (await browser.newContext(context(size, scale, {}))).newPage()
  const blocked: string[] = []
  const root = assetRoot && resolve(assetRoot)
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url())
    if (url.origin === ORIGIN && url.pathname === '/') return route.fulfill({ headers: { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': CSP }, body: html })
    if (url.origin === ORIGIN && root) {
      const file = resolve(root, '.' + decodeURIComponent(url.pathname)), type = TYPES[extname(file).toLowerCase()]
      if (type && file.startsWith(root + sep)) try { return await route.fulfill({ contentType: type, body: await readFile(file) }) } catch { /* 落到拦截 */ }
    }
    blocked.push(url.origin === ORIGIN ? url.pathname : url.href)
    return route.abort()
  })
  await page.goto(ORIGIN + '/', { waitUntil: 'load' })
  return { page, blocked }
}

/** 打开用户自己的运行中页面。只读：不点击、不提交。 */
export async function openUrl(browser: Browser, url: string, size: Size, scale = 1, waitFor?: string): Promise<Page> {
  const page = await (await browser.newContext(context(size, scale, { bypassCSP: true }))).newPage()
  await page.goto(url, { waitUntil: 'load', timeout: 45_000 })
  if (waitFor) await page.waitForSelector(waitFor, { timeout: 20_000 })
  else await page.waitForLoadState('networkidle', { timeout: 5_000 }).catch(() => {})
  return page
}
