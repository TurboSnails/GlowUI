// 优化现成项目的网页界面：填要求、回答问题、看设计稿、通过、改到项目里，都在一页完成。
import { spawn } from 'node:child_process'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { apply, gitState } from './apply.ts'
import { allowAgents, stopAgents } from './agents.ts'
import type { Login } from './browser.ts'
import type { Running } from './devserver.ts'
import { answer, approve, connect, describe, designFile, designIssues, designText, draft, interview, loadProject, loginFile, look, pageRuns, pointTo, projectDir, saveProject, shotFile, type PageState, type Project } from './project.ts'
import { loadRun, runDir, type Run } from './store.ts'

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'
async function body(req: IncomingMessage): Promise<any> {
  let s = ''
  for await (const d of req) { s += d; if (s.length > 1e6) throw new Error('请求过大') }
  return JSON.parse(s || '{}')
}

/** 打开一个看得见的 Chrome 让用户自己登录。用独立的空白资料，不碰用户平时的浏览器。 */
async function openLogin(p: Project, url: string): Promise<{ done: () => Promise<void> }> {
  const exe = process.env.GLOWUI_CHROME, b = await chromium.launch({ headless: false, ...(exe ? { executablePath: exe } : { channel: 'chrome' }) })
  const ctx = await b.newContext({ viewport: null, locale: 'zh-CN' }), page = await ctx.newPage()
  const keep = async () => {
    const state = await ctx.storageState(), at = ctx.pages().find((x) => new URL(x.url()).origin === new URL(url).origin)
    const session = at ? await at.evaluate(() => ({ ...sessionStorage })) as Record<string, string> : {}
    writeFileSync(loginFile(p), JSON.stringify({ ...state, session } satisfies Login), { mode: 0o600 })
    chmodSync(loginFile(p), 0o600)
  }
  await page.goto(url).catch(() => {})
  // 用户可能直接关掉窗口，所以边用边存。
  const timer = setInterval(() => { keep().catch(() => {}) }, 2000)
  b.on('disconnected', () => clearInterval(timer))
  return { done: async () => { clearInterval(timer); if (b.isConnected()) { await keep(); await b.close() } } }
}

export async function studio(id: string, port: number): Promise<{ url: string; close: () => Promise<void> }> {
  const p = loadProject(id), page = readFileSync(new URL('./studio.html', import.meta.url))
  let halted = false, busy: string | null = null, error: string | null = null, site: Running | null = null, login: { done: () => Promise<void> } | null = null, job: Promise<void> = Promise.resolve()

  /** 一次只做一件事。失败时留在原地，把原因告诉用户。 */
  const work = (label: string, fn: () => Promise<void>) => {
    if (busy) throw new Error(`${busy}，请稍等`)
    busy = label; error = null; halted = false; allowAgents()
    // 等结果时人常常走开，Mac 空闲睡眠会让任务停在半路。只在干活期间阻止，屏幕照常熄灭。
    const awake = process.platform === 'darwin' ? spawn('caffeinate', ['-i', '-w', String(process.pid)], { stdio: 'ignore' }).on('error', () => {}) : null
    job = fn().catch((e) => { const m = (e as Error).message; error = /已停止$/.test(m) ? '已停止' : /跳到了登录页/.test(m) ? '这个页面要先登录才能看到。请点“打开登录窗口”，登录好以后回来继续' : m.replace(/请重新建案例并加 --freeze.*/s, '多半是页面上有一直在变的内容，或数据还没加载完，请点重试') }).finally(() => { busy = null; awake?.kill() })
  }
  const say = (s: string) => { if (halted) throw new Error('已停止'); busy = s }
  const prepare = async () => {
    if (!site) { say(p.url ? '正在连接项目' : '正在启动项目'); site = await connect(p) }
    pointTo(p, site.url)
    say('正在查看页面现在的样子')
    await look(p)
  }
  const ask = async (last = false) => {
    say(p.answers.length ? '设计师正在消化你的回答' : '设计师正在看页面、准备问题')
    if (await interview(p, last)) return
    await first()
  }
  const drafting = (x: PageState) => `正在为 ${x.path} 出设计稿，出完会对照要求再检查一遍，通常要三五分钟`
  const first = async () => { const x = p.pages.find((y) => !y.approved); if (x && !pageRuns(x).some((r) => r.status !== 'failed' && r.kind === 'tune')) { say(drafting(x)); await draft(p, x) } }
  const at = (i: unknown): PageState => { const x = p.pages[Number(i)]; if (!x) throw new Error('没有这个页面'); return x }

  /** 在哪一版上改的，跳过没有展示的中间版本。 */
  const origin = (all: Run[], r: Run) => { let y = all.find((z) => z.id === r.parent); while (y?.replaced) y = all.find((z) => z.id === y!.parent); return y?.id }
  const view = async () => {
    const source = p.root ? await gitState(p).then((g) => ({ ok: true, dirty: g.dirty.length }), (e) => ({ ok: false, why: (e as Error).message })) : { ok: false, why: '只给了网址，没有源码可改。用本地项目文件夹重新开始，通过后就能直接改到项目里' }
    return {
      id: p.id, root: p.root ?? null, url: site?.url ?? p.url ?? null, agent: p.agent, viewport: p.viewport, want: p.want, busy, error, source,
      loginOpen: login !== null, loggedIn: existsSync(loginFile(p)),
      questions: p.questions, answers: p.answers, settled: Boolean(p.settled), voice: p.voice ?? null, outOfScope: p.outOfScope,
      design: existsSync(designFile(p)) ? { text: designText(p), issues: designIssues(p) } : null,
      pages: p.pages.map((x) => {
        // 自动沿用其他页面的中间结果只有在它是唯一结果时才显示。
        const all = pageRuns(x), tuned = all.filter((r) => r.kind === 'tune' && r.status !== 'failed' && !r.replaced), runs = tuned.length ? tuned : all.filter((r) => r.status !== 'failed')
        return {
          path: x.path, hints: x.hints, ready: Boolean(x.ready), approved: x.approved ?? null,
          runs: runs.map((r, i) => ({ id: r.id, name: `方案 ${LETTERS[i] ?? i + 1}`, from: runs.findIndex((y) => y.id === origin(all, r)), status: r.status, findings: r.findings, changes: r.changes.map(({ label, region, property, from, value, reason }) => ({ label, region, property, from, value, reason })) })),
        }
      }),
      applied: p.applied ?? null,
    }
  }

  const actions: Record<string, (b: any) => void | Promise<void>> = {
    describe(b) {
      const want = String(b.want ?? '').slice(0, 5000), pages = (Array.isArray(b.pages) ? b.pages : []).map(String)
      if (!want.trim()) throw new Error('请写一句想怎么改')
      if (!pages.some((x: string) => x.trim())) throw new Error('至少填一个页面')
      work('正在准备', async () => { describe(p, want, pages); p.settled = false; await prepare(); await ask() })
    },
    answer(b) { work('正在提交回答', async () => { answer(p, b.answers ?? {}); await ask(Boolean(b.last)) }) },
    // 有一版已经出来时，停掉另一版就能先看它；其余步骤在下一个节点停下。
    stop() { if (!busy) return; halted = true; busy = '正在停止'; stopAgents() },
    retry() { work('正在重试', async () => { if (!site || p.pages.some((x) => !x.ready)) await prepare(); if (!p.settled && !p.questions.length) await ask(); else if (p.settled) await first() }) },
    draft(b) {
      const x = at(b.page), notes = String(b.notes ?? '').slice(0, 5000).trim()
      if (b.from && !notes) throw new Error('请写一下哪里不满意')
      const doing = b.from ? '正在按你的意见修改' : drafting(x)
      work(doing, async () => { if (!site) await prepare(); say(doing); await draft(p, x, { notes, from: b.from ? String(b.from) : undefined }) })
    },
    approve(b) { const x = at(b.page); work('正在记录', async () => { if (!site) await prepare(); await approve(p, x, String(b.run)); await first() }) },
    reopen(b) { if (busy) throw new Error('请稍等'); delete at(b.page).approved; saveProject(p) },
    apply(b) { work('正在改到项目里', async () => { await apply(p, { designMd: Boolean(b.designMd), say }) }) },
    async login() { if (login) return; if (!site) site = await connect(p); login = await openLogin(p, site.url + (p.pages[0]?.path ?? '/')) },
    async loginDone() { const l = login; login = null; await l?.done(); work('正在用登录后的状态重新查看页面', async () => { await prepare(); if (!p.settled && !p.questions.length) await ask() }) },
  }

  const json = (res: ServerResponse, code: number, v: unknown) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(v)) }
  const server = createServer(async (req, res) => {
    res.setHeader('connection', 'close') // 电脑睡眠再醒来时，浏览器可能复用已被服务端关掉的长连接而报错；本机请求不需要长连接。
    try {
      const host = req.headers.host ?? '', actual = (server.address() as { port: number }).port
      // 防 DNS 重绑定与跨站提交。
      if (host !== `127.0.0.1:${actual}` && host !== `localhost:${actual}`) return json(res, 403, { error: '拒绝访问' })
      if (req.method === 'POST' && req.headers.origin !== `http://${host}`) return json(res, 403, { error: '拒绝跨站请求' })
      const url = new URL(req.url!, `http://${host}`)
      if (req.method === 'GET' && url.pathname === '/') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': "default-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'" }); return res.end(page) }
      if (req.method === 'GET' && url.pathname === '/api/state') return json(res, 200, await view())
      if (req.method === 'GET' && url.pathname === '/img') {
        const other = url.searchParams.get('other')
        if (other !== null) {
          const f = join(projectDir(p.id), `other-${Number(other)}.${url.searchParams.get('kind') === 'before' ? 'before' : 'after'}.png`)
          if (!existsSync(f)) return json(res, 404, { error: '没有这张图' })
          res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'no-store' }); return res.end(readFileSync(f))
        }
        const x = at(url.searchParams.get('page')), run = url.searchParams.get('run'), kind = url.searchParams.get('kind')
        const f = run ? join(runDir(x.case, loadRun(x.case, run).id), kind === 'before' ? 'before.png' : 'after.png') : kind === 'applied' ? join(projectDir(p.id), `${x.case}.applied.png`) : shotFile(p, x)
        if (!existsSync(f)) return json(res, 404, { error: '没有这张图' })
        res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'no-store' }); return res.end(readFileSync(f))
      }
      const act = req.method === 'POST' ? url.pathname.match(/^\/api\/(\w+)$/)?.[1] : undefined
      if (act && Object.hasOwn(actions, act)) { await actions[act]!(await body(req)); return json(res, 200, await view()) }
      return json(res, 404, { error: '没有这个地址' })
    } catch (e) { return json(res, 400, { error: (e as Error).message }) }
  })
  await new Promise<void>((ok, no) => { server.on('error', no); server.listen(port, '127.0.0.1', ok) })
  // 命令行里已经给全了要求，直接开始；重新打开时接着上次的进度。
  if (p.want && p.pages.length && !p.pages.every((x) => x.ready)) work('正在准备', async () => { await prepare(); await ask() })
  return {
    url: `http://127.0.0.1:${(server.address() as { port: number }).port}/`,
    close: async () => { await login?.done().catch(() => {}); await (site as Running | null)?.stop(); server.closeAllConnections(); server.close(); await Promise.race([job, new Promise((r) => setTimeout(r, 500))]) },
  }
}
