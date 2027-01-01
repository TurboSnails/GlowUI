// 优化现成项目的网页界面：填要求、回答问题、看设计稿、通过、改到项目里，都在一页完成。
import { withGapAlerts } from './design-audit.ts'
import { variantBasis, variantPlan } from './variants.ts'
import { projectStyles } from './consistency.ts'
import { optionExamples } from './select-options.ts'
import { displayRunChange, themeChange } from './theme-proof.ts'
import { positions } from './positions.ts'
import { randomUUID } from 'node:crypto'
import { execFile, spawn } from 'node:child_process'
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { chromium } from 'playwright-core'
import { listDeliveryItems, saveDeliveryReport } from './delivery.ts'
import { apply, gitState, mergeApplied, patchText } from './apply.ts'
import { ownAgents, stopAgents, type AgentResult } from './agents.ts'
import { probeMessage } from './doctor.ts'
import type { Login } from './browser.ts'
import type { Running } from './devserver.ts'
import { answer, approve, connect, describe, designFile, designIssues, designText, discover, draft, foundFile, interview, loadProject, loginFile, look, pageRuns, pointTo, projectDir, projectSizes, evidenceDir, saveProject, shotFile, stale, type PageState, type Project } from './project.ts'
import { image, inspectionPage, json, JsonStream, serve } from './serve.ts'
import { exportRun } from './export.ts'
import { saveReport } from './report.ts'
import { toCss } from './patch.ts'
import type { Finding } from './check.ts'
import { plannedReadings, readingLabel, recheckPlan, recheckResult, revisionChoices, revisionNotes, type PendingChecks, type Recheck } from './recheck.ts'
import { loadReading, readingDir, readingEvidence, readingHistory, readingImage, readingKey, type ReadingReport } from './reading.ts'
import { combinationPlan, selectedReadings, sourceKey } from './combination.ts'
import { PreviewSnapshots } from './preview-snapshots.ts'
import { compareCombinationInk, replayCombinationInk, type InkReplay, fillVariantChecks, fit, fitFix, restoreStyles, planFit, reading, readingBatch, previewAll, previewDesign, repairDesign, merge as mergeStyles } from './pipeline.ts'
import { loadCase, runDir, storedPath, saveRun, sha256, type Run } from './store.ts'

const index = (i: unknown, length: number) => {
  if ((typeof i !== 'number' && typeof i !== 'string') || !/^(0|[1-9]\d*)$/.test(String(i)) || Number(i) >= length) throw new Error('找不到这一项，请刷新页面再试')
  return Number(i)
}
const dir = (r: Run) => runDir(r.case, r.id)
// 沿用其他页面的中间结果只在没有正式方案时显示，尺寸修正也能单独选用。
export function visibleRuns(all: Run[], approved?: string): Run[] {
  const ready = all.filter((r) => r.status !== 'failed' && !r.replaced)
  const visible = ready.filter((r) => r.kind === 'tune' || r.parent || r.id === approved)
  return visible.length ? visible : ready
}
export function appendPages(p: Project, pages: string[]) {
  if (!p.settled || !p.pages.length || p.pages.some((x) => !x.approved)) throw new Error('请先通过所有页面')
  const old = p.pages
  describe(p, p.want, [...old.map((x) => x.path), ...pages])
  if (p.pages.length === old.length) throw new Error('请选一个还没优化过的页面')
}
type Element = { selector: string; text: string; tag: string; x: number; y: number; w: number; h: number }
function elements(r: Run): Element[] {
  const file = join(dir(r), 'elements.json')
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : []
}

export function feedback(r: Run | undefined, notes: unknown, marks: unknown): string {
  if (typeof notes !== 'string' || notes.length > 5000) throw new Error('文字意见请控制在 5000 字以内')
  if (!Array.isArray(marks) || marks.length > 20) throw new Error('一次最多标注 20 处')
  if (!marks.length) return notes.trim()
  if (!r) throw new Error('请先选要修改的方案')
  const nodes = elements(r), png = readFileSync(join(dir(r), 'after.png'))
  const w = png.readUInt32BE(16), h = png.readUInt32BE(20), { scale } = loadCase(r.case).viewport
  return [notes.trim(), ...marks.map((m, i) => {
    if (typeof m?.text !== 'string' || !m.text.trim() || m.text.length > 500) throw new Error('每处意见要写 1 到 500 个字')
    const { x, y } = m
    if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0 || x >= w || y >= h) throw new Error('标注超出了图片，请重新点选')
    const n = m.node == null ? undefined : nodes[index(m.node, nodes.length)]
    if (n && (x < n.x || y < n.y || x >= n.x + n.w || y >= n.y + n.h)) throw new Error('标注位置与元素不符，请重新点选')
    // ⟦选择器⟧ 在出稿时换成模型看到的元素编号，见 pipeline.ts 的 pointed。
    const where = n ? `⟦${n.selector}⟧ 文字“${n.text.slice(0, 200)}”` : `画面上 [${Math.round(x / scale)},${Math.round(y / scale)}] 处，坐标和元素清单里的一致`
    return `第 ${i + 1} 处（${where}）：${m.text.trim()}`
  })].filter(Boolean).join('\n')
}

const showFile = (path: string, reveal = false) => new Promise<void>((ok, fail) => {
  execFile(process.platform === 'darwin' ? 'open' : 'xdg-open', reveal ? ['-R', path] : [path], (e) => e ? fail(new Error('打不开文件夹，请按页面上的路径手动打开')) : ok())
})
function message(m: string, agent: Project['agent']) {
  const kind = m.match(/^\[(\w+)\] ?(.*)/s)
  if (kind) return probeMessage(agent, { failure: kind[1], error: kind[2] } as AgentResult)
  if (/跳到了登录页|打开的是登录、验证或错误页/.test(m)) return '这个页面可能需要登录。请点“打开登录窗口”，登录好以后回来继续'
  if (/not_installed|ENOENT|command not found/i.test(m)) return '找不到需要的程序，请检查项目启动命令和选用的 AI 工具'
  if (/^browserType\./.test(m)) return '打不开 Chrome，请确认已经安装，再点重试'
  if (/^page\.|^fetch failed/i.test(m)) return '打不开页面，请检查项目是否在运行、页面地址是否正确，再点重试'
  if (/^Error:|^browser|^Unexpected|^Invalid URL/i.test(m)) return '操作失败，请检查项目和选用的 AI 工具，再重试'
  return m.replace(/请重新建案例并加 --freeze.*/s, '页面内容一直在变，等数据加载完再点重试')
    .replace(/加 --freeze 重建可以避免/g, '请等页面稳定后再试').replace(/请先看 before.png/g, '请查看改前截图')
    .replace(/可用 --screen 指定第几屏/g, '和这一屏同类的元素会一起改').replace(/可用 --notes 说明/g, '请在修改意见里说明')
    .replace(/用 --size 换成更宽的画面/g, '在首页选更宽的画面').replace(/加了 --dark/g, '选了深色模式')
    .replace(/再加 --url 告诉我地址/g, '再回到第一步填入地址')
    .replace(/可以在自己的浏览器里登录后.*--html 导入/g, '请点“打开登录窗口”').replace(/候选/g, '方案').replace(/补丁/g, '改动')
}
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'
/** 打开一个看得见的 Chrome 让用户自己登录。用独立的空白资料，不碰用户平时的浏览器。 */
async function openLogin(p: Project, url: string): Promise<{ done: () => Promise<void> }> {
  const exe = process.env.GLOWUI_CHROME, b = await chromium.launch({ headless: false, ...(exe ? { executablePath: exe } : { channel: 'chrome' }) })
  const ctx = await b.newContext({ viewport: null, locale: 'zh-CN' }), page = await ctx.newPage()
  const keep = async () => {
    const state = await ctx.storageState(), origin = new URL(url).origin, at = ctx.pages().find((x) => new URL(x.url()).origin === origin)
    const session = at ? await at.evaluate(() => ({ ...sessionStorage })) as Record<string, string> : {}
    writeFileSync(loginFile(p), JSON.stringify({ ...state, origin, session } satisfies Login), { mode: 0o600 })
    chmodSync(loginFile(p), 0o600)
  }
  await page.goto(url).catch(() => {})
  // 用户可能直接关掉窗口，所以边用边存。
  const timer = setInterval(() => { keep().catch(() => {}) }, 2000)
  b.on('disconnected', () => clearInterval(timer))
  return { done: async () => { clearInterval(timer); if (b.isConnected()) { await keep(); await b.close() } } }
}

export type Studio = { url: string; busy: () => string | null; /** 最近一次有网页来访的时间。 */ seen: () => number; close: () => Promise<void> }
/** home 是全部项目的首页地址，从那里打开时可以回去。 */
export async function studio(id: string, port: number, home?: string): Promise<Studio> {
  const snapshots=new PreviewSnapshots()
  const inkDetails=new Map<string,{input:string;sourceHash:string;replay:InkReplay}>()
  const p = loadProject(id), page = inspectionPage('studio')
  let halted = false, busy: string | null = null, error: string | null = null, site: Running | null = null, login: { done: () => Promise<void> } | null = null, job: Promise<void> = Promise.resolve()

  let closing = false, failed: { retry: () => void; usesAI: boolean } | undefined, round = p.answers.length
  type Result = { fixed?: string; draft?: string }
  let started = 0, done: ({ id: number; title: string } & Result) | null = null
  const stopped = () => halted
  const say = (s: string) => { if (halted) throw new Error('已停止'); busy = s; started = Date.now() }
  /** 一次只做一件事。失败时留在原地，把原因告诉用户。 */
  const work = (label: string, fn: () => Promise<void | Result>, usesAI = true) => {
    if (busy) throw new Error(`${busy}，请稍等`)
    snapshots.clear()
    inkDetails.clear()
    failed = undefined; error = null; halted = false; say(label)
    // 等结果时人常常走开，Mac 空闲睡眠会让任务停在半路。只在干活期间阻止，屏幕照常熄灭。
    const awake = process.platform === 'darwin' ? spawn('caffeinate', ['-i', '-w', String(process.pid)], { stdio: 'ignore' }).on('error', () => {}) : null
    let result: void | Result
    job = ownAgents(p, fn).then((value) => { result = value }).catch((e) => {
      const m = (e as Error).message
      error = halted || /已停止$/.test(m) ? '已停止' : message(m, p.agent)
      if (error !== '已停止') failed = { retry: () => work(label, fn, usesAI), usesAI }
    }).finally(() => {
      const title = halted || error === '已停止' ? '已停止' : error ? '操作出错了' : busy?.includes('设计稿') || busy?.includes('意见') ? '设计稿好了' : p.questions.length && busy?.includes('问题') ? '问题准备好了' : '已完成'
      done = { id: Date.now(), title, ...result }; busy = null; awake?.kill()
    })
  }
  // 重开本地项目时，预览与后续操作可能同时需要启动开发服务器。
  let opening: Promise<Running> | undefined
  const openSite = () => opening ??= connect(p).then(async running => {
    if (closing) { await running.stop(); throw new Error('已停止') }
    return running
  }).finally(()=>{ opening = undefined })
  const prepare = async () => {
    if (site && !await fetch(site.url, { signal: AbortSignal.timeout(1000), redirect: 'manual' }).then((r) => { void r.body?.cancel(); return true }, () => false)) {
      await site.stop(); site = null
    }
    if (!site) { say(p.url ? '正在连接项目' : '正在启动项目'); site = await openSite() }
    pointTo(p, site.url)
    say('正在查看页面现在的样子')
    await look(p)
  }
  const find = async () => {
    if (!site) { say(p.url ? '正在连接项目' : '正在启动项目'); site = await openSite() }
    await discover(p, site.url, say)
  }
  const ask = async (last = false) => {
    say(p.answers.length ? '设计师正在消化你的回答' : '设计师正在看页面、准备问题')
    if (p.questions.length) round++
    if (await interview(p, last)) return
    await first()
  }
  const drafting = (x: PageState) => `正在为 ${x.path} 出设计稿，出完会对照要求再检查一遍，通常要三五分钟`
  const recent = (r: Run) => !p.wantAt || r.createdAt >= p.wantAt
  const first = async () => {
    const x = p.pages.find((y) => !y.approved)
    if (x && !pageRuns(x).some((r) => r.status !== 'failed' && (r.kind === 'tune' || r.parent) && recent(r))) {
      say(drafting(x)); await draft(p, x, { stopped })
    }
  }
  const resume = async () => { await prepare(); if (p.settled) await first(); else await ask() }
  const at = (i: unknown) => p.pages[index(i, p.pages.length)]!
  const getRun = (x: PageState, id: unknown) => {
    const r = pageRuns(x).find((r) => r.case === x.case && r.id === id && r.status !== 'failed')
    if (!r) throw new Error('找不到这个方案，请重新选择')
    return r
  }
  const { targets, checkedSize } = projectSizes(p)

  const readProgress = (label: string) => {
    if (halted || closing) throw new Error('已停止')
    say(label)
  }
  const savedSizes = (keys: string[]) => keys.map(key => {
    const size = checkedSize(key)
    if (!size) throw new Error('检查尺寸已失效，请重新检查')
    return size
  })
  const inspectSizes = async (r: Run, sizes: typeof targets, progress?: () => void) => {
    const results = await fit(r.case, r.id, sizes, undefined, (done, total) => {
      if (halted || closing) throw new Error('已停止')
      if (progress) progress()
      else busy = `正在检查其他尺寸，已完成 ${done}/${total}`
    }, undefined, () => designText(p))
    return results.map(({ size, screen, findings, dir, designAudit }) => ({
      size, ...(screen>1?{screen}:{}), designAudit, findings: findings.map(f => ({ ...f, message: message(f.message, p.agent) })),
      shot: !findings.some(f => f.rule === 'unstable_page') && existsSync(join(dir, 'after.png')),
    }))
  }
  const checkSizes = async (r: Run, sizes: typeof targets, note?: string) => {
    r.fit = await inspectSizes(r, sizes)
    r.fitNote = note
    saveRun(r)
  }
  // 出稿和复查分开存。即使网页在复查时下线，重试也只需打开网页，不再请求模型。
  const recheck = async (r: Run, plan: Recheck, options: {sizesAlreadyChecked?: boolean; remaining?: PendingChecks} = {}) => {
    const sizes = options.remaining?.sizes ?? (options.sizesAlreadyChecked ? [] : plan.sizes)
    const groups = options.remaining?.readings ?? plannedReadings(plan)
    const pending = { sizes: [...sizes], readings: [...groups] }
    plan.pending = pending
    if (options.remaining) plan.resumed = true
    else delete plan.resumed
    r.recheck = plan
    plan.error = '上次复查未完成'
    delete plan.failedReadings
    saveRun(r)
    try {
      readProgress('正在按原设置复查')
      if (!site) await prepare()
      // 仍在共用浏览器中每批并行核对三个宽度，逐个保存完成的记录。退出前等同批检查收尾。
      const records = new Map(r.fit?.map(f=>[f.size,f]))
      const order = [...new Set([...plan.sizes,...records.keys()])]
      const progress = () => readProgress(`正在检查其他尺寸，已完成 ${sizes.length - pending.sizes.length}/${sizes.length}`)
      for (let i=0; i<sizes.length; i+=3) {
        const batch = await Promise.allSettled(sizes.slice(i,i+3).map(async key => {
          const [item] = await inspectSizes(r, savedSizes([key]), progress)
          if (!item || item.size !== key) throw new Error('检查尺寸已失效，请重新检查')
          records.set(key,item)
          r.fit = order.flatMap(size => records.get(size) ?? [])
          r.fitNote = '沿用修改前检查的尺寸。'
          pending.sizes = pending.sizes.filter(s => s !== key)
          saveRun(r)
        }))
        const failed = batch.find(result => result.status === 'rejected')
        if (failed) throw failed.reason
      }
      for (const [i, setting] of groups.entries()) {
        const { width, height, screen, dark } = setting
        const progress = (label:string) => readProgress(`${i+1}/${groups.length} ${readingLabel(setting)} · ${label}`)
        progress('正在复查大字和间距')
        try {
          await reading(r.case, r.id, { size: { width, height }, screen, dark, progress })
          pending.readings = pending.readings.filter(s => s !== setting)
        } catch (e) {
          if (halted || closing) throw e
          const reason = message((e as Error).message, p.agent)
          if (!plan.failedReadings) plan.failedReadings = []
          plan.failedReadings.push({ setting, reason })
        }
        saveRun(r)
      }
      delete plan.pending
      delete plan.error
    } catch (e) {
      plan.error = halted || closing ? '复查已停止' : message((e as Error).message, p.agent)
    }
    saveRun(r)
  }
  // 网页只接受预设、这版实测过的切换点，以及这版已保存的阅读设置。
  const readingSizes = (r: Run, report?: ReadingReport) => {
    const options = new Map<string, { width: number; height: number; dark: boolean; screen: number }>()
    const add = ({ width, height }: typeof targets[number], dark = p.colorScheme === 'dark', screen = r.screen ?? 1) => {
      const key = width + 'x' + height + (dark ? '-dark' : '') + (screen > 1 ? '-p' + screen : '')
      options.set(key, { width, height, dark, screen })
      return key
    }
    const main = add(p.viewport)
    add({ width: 320, height: 740 })
    for (const size of targets) add(size)
    for (const item of r.fit ?? []) {
      const size = item.shot && checkedSize(item.size)
      if (size) add(size)
    }
    const history=report ? readingHistory(readingDir(r.case,r.id)) : []
    for (const {report:item} of history) add(item,item.dark,item.screen)
    const selected = report ? add(report, report.dark, report.screen) : main
    return { options, selected, history }
  }
  const inspections = (r: Run) => {
    const report = loadReading(r.case, r.id)
    const { options, selected, history } = readingSizes(r, report)
    const older = history.map(item => item.report), keys = new Map<Finding,string>()
    const choices = [...revisionChoices(r, report, older, keys)].map(([key, { label, message }]) => ({ key, label, message }))
    // 选项键只给项目界面，用同一份结果同时生成清单和截图旁的勾选框。
    const selections = (items:Finding[]) => items.map(f=>({...f,issueKey:keys.get(f)}))
    const selectable = (entry: ReadingReport) => ({ ...entry,
      contrast:entry.contrast && {...entry.contrast,findings:selections(entry.contrast.findings)},
      tests:entry.tests.map(t=>({...t,findings:selections(t.findings)})) })
    return { designAudit:withGapAlerts(r.designAudit,(r.fit ?? []).filter(x=>x.shot),[report,...older]),
      sourceKey: sourceKey(r, report, older), reading: report && selectable(report),
      history: history.map(item => ({key:item.key, report:selectable(item.report)})),
      readingSizes: [...options.keys()], readingSize: selected, choices, recheck: recheckResult(r, report, older) }
  }
  const repairRun = (b:{page:unknown;run:unknown}) => {
    const r=getRun(at(b.page),b.run)
    if (!r.designAudit?.rows.some(row=>row.gapAxis)) return r
    return {...r,designAudit:inspections(r).designAudit}
  }
  const olderReadings = (r:Run) => readingHistory(readingDir(r.case,r.id)).map(item => item.report)
  const revision = (r:Run, keys:unknown) => {
    const report = loadReading(r.case, r.id)
    const older = report ? olderReadings(r) : []
    return recheckPlan(r, report, keys, older)
  }

  /** 在哪一版上改的，跳过没有展示的中间版本。 */
  const origin = (all: Run[], r: Run) => { let y = all.find((z) => z.id === r.parent); while (y?.replaced) y = all.find((z) => z.id === y!.parent); return y?.id }
  const runName = (i: number) => `方案 ${LETTERS[i] ?? i + 1}`
  // 试用只确认比较过的组合。保存时从原记录重新试算，不接受浏览器传来的色值或选择器。
  const inkPreviews=new Map<string,{input:string;rank:number}>()
  const mixSpec=()=>existsSync(designFile(p))?designText(p):undefined
  const inkInput=(x:PageState,picks:unknown)=>sha256(JSON.stringify([x.case,picks,mixSpec()]))
  const inkKey=(input:string,proposal:unknown)=>sha256(JSON.stringify([input,proposal]))
  const combination = (x: PageState, picks: unknown) =>
    combinationPlan(x.case, visibleRuns(pageRuns(x), x.approved), picks, r => loadReading(r.case, r.id), olderReadings)
  const view = async () => {
    const spec = existsSync(designFile(p)) ? designText(p) : undefined
    const source = p.root ? await gitState(p).then((g) => ({ ok: true, dirty: g.dirty.length }), (e) => ({ ok: false, why: (e as Error).message })) : { ok: false, why: '只给了网址，没有源码可改。用本地项目文件夹重新开始，通过后就能直接改到项目里' }
    return {
      id: p.id, name: loadProject(p.id).name || (p.root ? basename(p.root) : new URL(p.url!).hostname), started, done, home: home ?? null, found: p.found ?? null, command: p.command ?? null, givenUrl: p.url ?? null, root: p.root ?? null, url: site?.url ?? p.url ?? null, agent: p.agent, viewport: p.viewport, want: p.want, busy, error, source,
      loginOpen: login !== null, loggedIn: existsSync(loginFile(p)), retryUsesAI: failed?.usesAI ?? true,
      round, questions: p.questions, answers: p.answers, settled: Boolean(p.settled), voice: p.voice ?? null, outOfScope: p.outOfScope,
      design: spec === undefined ? null : { text: spec, sha: sha256(spec), issues: designIssues(p) },
      pages: p.pages.map((x) => {
        const all = pageRuns(x), runs = visibleRuns(all, x.approved)
        const basis=variantBasis()
        return {
          path: x.path, hints: x.hints.map((h) => message(h, p.agent)), ready: Boolean(x.ready), approved: x.approved ?? null,
          runs: runs.map((r, i) => ({ id: r.id, basis:basis(r), screen:r.screen ?? 1, concept: r.concept, designSha: r.designSha, designRepair: r.designRepair, recent: recent(r), name: runName(i),
            combinationInk:r.combinationInk, sources: r.combination?.map(source => {
              const pos = runs.findIndex(y => y.id === source.run)
              return { name: pos < 0 ? '早期方案' : runName(pos), count: source.indexes.length }
            }),
            from: r.combination ? -1 : runs.findIndex((y) => y.id === origin(all, r)), status: r.status, ...inspections(r), fit: r.fit, fitNote: r.fitNote, findings: r.findings.map((f) => ({ ...f, message: message(f.message, p.agent) })), changes: r.changes.map((c,i) => ({ region:c.region, ...displayRunChange(r,i) })) })),
        }
      }),
      applied: p.applied ? {
        ...p.applied, stale: stale(p),
        others: p.applied.others?.map(o => ({
          ...o, accessibility: o.accessibility?.map(f => f.options ? { ...f, optionExamples: optionExamples(f.options) } : f),
        })),
      } : null,
    }
  }

  const actions: Record<string, (b: any) => unknown> = {
    describe(b) {
      if (!Array.isArray(b.pages) || b.pages.some((x: unknown) => typeof x !== 'string' || x.length > 2048 || /[\x00-\x1f\\]/.test(x) || /(?:^|\/)(?:\.|%2e){2}(?:\/|$)/i.test(x.split(/[?#]/)[0]!))) throw new Error('请填写有效的页面地址')
      const pages: string[] = b.pages, want = b.more ? p.want : String(b.want ?? '').slice(0, 5000)
      if (!want.trim()) throw new Error('请写一句想怎么改')
      if (!pages.some((x: string) => x.trim())) throw new Error('至少填一个页面')
      if (b.more === true) {
        let added = false
        work('正在准备', async () => {
          if (!added) { appendPages(p, pages); added = true }
          await resume()
        })
        return
      }
      work('正在准备', async () => {
        if (p.want !== want.trim() && p.questions.length) round++
        describe(p, want, pages)
        await resume()
      })
    },
    answer(b) {
      if (b.round !== round || !p.questions.length) throw new Error('问题已经更新，请看新的问题')
      work('正在提交回答', async () => {
        if (p.questions.length) { round += p.questions.length; answer(p, b.answers ?? {}) }
        if (p.settled) await first(); else await ask(Boolean(b.last))
      })
    },
    // 有一版已经出来时，停掉另一版就能先看它；其余步骤在下一个节点停下。
    stop() { if (!busy) return; halted = true; busy = '正在停止'; started = Date.now(); stopAgents(p) },
    retry() {
      if (failed) return failed.retry()
      work('正在重试', async () => { if (!p.pages.length || !p.want) return find(); if (!site || p.pages.some((x) => !x.ready)) await prepare(); if (!p.settled && !p.questions.length) await ask(); else if (p.settled) await first() })
    },
    async fillVariants(b) {
      if (busy) throw new Error('正在处理，请稍等')
      const page=index(b.page,p.pages.length), x=at(page)
      const plan=async(resume:boolean)=>{
        const data=await view()
        return variantPlan(data.pages[page].runs,data.design?.sha,b,resume)
      }
      let pending:Awaited<ReturnType<typeof plan>>|undefined=await plan(false)
      work('正在补齐检查',async()=>{
        const gaps=pending ?? await plan(true)
        pending=undefined
        if (!site) { site=await openSite(); pointTo(p,site.url) }
        await fillVariantChecks(x.case,gaps,readProgress,{design:()=>designText(p),checkedSize})
      },false)
    },
    consistency(b) {
      if (b.page===undefined && b.run===undefined) return projectStyles(p)
      const x=at(b.page)
      const run=visibleRuns(pageRuns(x),x.approved).find(r=>r.case===x.case && r.id===b.run)
      if (!run) throw new Error('请选择可查看的方案')
      return projectStyles(p,{page:index(b.page,p.pages.length),run})
    },
    restoreStyles(b) {
      const x=at(b.page)
      const run=visibleRuns(pageRuns(x),x.approved).find(r=>r.case===x.case && r.id===b.run)
      if (!run || existsSync(storedPath(join(dir(run),'shared-styles.json')))) throw new Error('请先重新检查跨页样式')
      work('正在补测 '+x.path+' 的样式',async()=>{
        if (!site) { site=await openSite(); pointTo(p,site.url) }
        await restoreStyles(run,()=>closing || halted)
      },false)
    },
    combination(b) {
      return combination(at(b.page), b.picks).preview
    },
    async compareInk(b) {
      if (busy) throw new Error('正在处理，请稍等')
      const x=at(b.page),input=inkInput(x,b.picks),spec=mixSpec()
      const source=()=>combination(x,b.picks)
      const {trial,readings}=source()
      if (!trial) throw new Error('请只保留一对文字色冲突后再比较')
      if (!site && !p.url) {site=await openSite();pointTo(p,site.url)}
      return new JsonStream(async(send,disconnected)=>{
        const stopped=()=>closing || !!busy || disconnected()
        try {
          const sourceHash=sha256(JSON.stringify(loadCase(x.case)))
          const replay:InkReplay={frames:[],choices:[]}
          const more=b.more===true
          const {proposal,alternatives,...result}=await compareCombinationInk(x.case,trial,[...readings.values()],checkedSize,send,stopped,spec,
            {more,samples:b.samples===true,replay})
          source() // 再次核对选择和检查记录，过期的结果不能推荐。
          if (input!==inkInput(x,b.picks)) throw new Error('方案或检查记录已变化，请重新比较')
          const preview=(item:NonNullable<typeof proposal>,index=0)=>{
            const key=inkKey(input,item)
            inkPreviews.delete(key)
            inkPreviews.set(key,{input,rank:index+1})
            if (inkPreviews.size>16) inkPreviews.delete(inkPreviews.keys().next().value!)
            const {value,themes,rows,margin}=item
            return {value,themes,rows,margin,key}
          }
          // 规范色的最低余量可能落在另一处同类文字上。对齐失败的旧位置不重复加载。
          if (result.samples) replay.frames=replay.frames.map((frame,i)=>{
            const gaps=result.sampleGaps![i]
            if (gaps.some(g=>g.reason==='budget')) return frame
            const known=[...result.samples![i],...gaps]
            if (frame && [...frame.spots.keys()].some(k=>!known.some(p=>p.lowest?.includes(k)))) return frame
          })
          const detailKey=replay.frames.some(Boolean)?randomUUID():undefined
          if (detailKey) {
            inkDetails.set(detailKey,{input,sourceHash,replay})
            if (inkDetails.size>8) inkDetails.delete(inkDetails.keys().next().value!)
          }
          send({...result,detailKey,proposal:proposal && preview(proposal),alternatives:alternatives?.map(preview)})
        } catch(e) {
          if (stopped()) return
          const reason=(e as Error).message
          send({error:reason.startsWith('原页面已变化') || reason.startsWith('方案或检查记录已变化') ? reason :
            '无法稳定复核全部画面，请核对页面、检查记录和主题开关。'})
        }
      })
    },
    inkDetail(b) {
      if (busy) throw new Error('正在处理，请稍等')
      const x=at(b.page),entry=inkDetails.get(b.detailKey)
      const stale='画面或选择已变化，请重新比较。'
      if (!entry) throw new Error('局部图记录已过期，请重新比较。')
      const source=()=>{
        if (inkDetails.get(b.detailKey)!==entry || entry.input!==inkInput(x,b.picks) ||
            entry.sourceHash!==sha256(JSON.stringify(loadCase(x.case)))) throw new Error(stale)
        const {trial}=combination(x,b.picks)
        if (!trial) throw new Error(stale)
        return trial
      }
      const {frames,choices}=entry.replay
      const record=frames[index(b.index,frames.length)]
      if (!record) throw new Error('此画面无法补图，请重新比较。')
      const trial=source()
      return new JsonStream(async(send,disconnected)=>{
        const stopped=()=>closing || !!busy || disconnected()
        try {
          const images=await replayCombinationInk(x.case,trial,record,choices,stopped)
          source()
          if (!stopped()) send({done:true,...images})
        } catch {
          if (!stopped()) send({error:'无法复现这次实测的画面，请重新比较。'})
        }
      })
    },
    async previewAll(b) {
      if (busy) throw new Error('正在处理，请稍等')
      const source=()=>{
        const parent=repairRun(b)
        const sizes=(parent.fit ?? []).map(x=>({key:x.size,screen:x.screen,shots:!!x.shot && !!checkedSize(x.size)}))
        return {parent,spec:designText(p),sizes}
      }
      const run=previewAll(source,b.picks,b.sizes,()=>closing || !!busy,m=>message(m,p.agent),b.capture===true?snapshots:undefined,b.probe===true,b.probeIndices)
      if (!site && !p.url) {site=await openSite();pointTo(p,site.url)}
      return new JsonStream(run)
    },
    async previewDesign(b) {
      if (busy) throw new Error('正在处理，请稍等')
      const r = repairRun(b)
      const key=r.designAudit?.pageTheme && typeof b.size==='string' && b.size.startsWith('theme/') ? b.size.slice(6) : b.size
      if (key!==undefined && !(b.size==='theme' && r.designAudit?.pageTheme) && (typeof key!=='string' || (!key.startsWith('reading/') && (!checkedSize(key) || !r.fit?.some(x=>x.size===key && x.shot)))))
        throw new Error('请选择已检查的尺寸')
      if (!site && !p.url) {
        site = await openSite()
        pointTo(p,site.url)
      }
      return previewDesign(r,designText(p),b.picks,()=>closing || !!busy,b.size,b.mode,snapshots,b.snapshot,b.trial)
    },
    repairDesign(b) {
      const r = repairRun(b)
      work('正在修正设计偏差', async () => {
        if (!site) await prepare()
        say('正在修正设计偏差并核对结果')
        const fixed = await repairDesign(r,designText(p),b.picks,stopped)
        const plan = revision(r,[])
        if (fixed.status === 'candidate' && (plan.sizes.length || plan.reading)) await recheck(fixed,plan)
        return { fixed:fixed.id }
      }, false)
    },
    combine(b) {
      const x = at(b.page)
      const selected = () => {
        const { picks, preview, readings, trial } = combination(x, b.picks)
        if (b.ink!==undefined) {
          if (!trial || typeof b.ink!=='string' || inkPreviews.get(b.ink)?.input!==inkInput(x,b.picks))
            throw new Error('试用的规范色已过期，请重新比较')
        } else if (preview.conflict) throw new Error((preview.conflict.reason ?? '同一处选了不同的值')+'，请先解决冲突')
        savedSizes(preview.sizes)
        return { picks, trial, readings, plan: {sizes:preview.sizes, targets:[], ...selectedReadings(readings,b)} }
      }
      selected()
      work('正在组合改动', async () => {
        if (!site) await prepare()
        say('正在组合改动，核对新画面')
        const { picks, plan, trial, readings } = selected()
        const confirm=async()=>{
          if (b.ink===undefined || !trial) return
          const spec=designText(p)
          say('正在逐屏复核试用的规范色')
          const rank=inkPreviews.get(b.ink)!.rank
          const {proposal,alternatives}=await compareCombinationInk(x.case,trial,[...readings.values()],checkedSize,()=>{},stopped,spec,
            {more:true,confirmThrough:rank})
          selected()
          const input=inkInput(x,b.picks)
          const choice=rank===1?proposal:alternatives?.[rank-1]
          if (!choice || inkKey(input,choice)!==b.ink) throw new Error('页面或规范色已变化，请重新比较')
          return {choice,spec,originals:choice.originals,validate:selected}
        }
        const palette=await confirm()
        const r = await mergeStyles(x.case, picks, { stopped, palette })
        if (r.status === 'failed') throw new Error(r.error?.message ?? '组合失败，请重新选择')
        if (r.status === 'candidate' && (plan.sizes.length || plan.reading)) await recheck(r, plan)
        return { fixed: r.id }
      }, false)
    },
    draft(b) {
      const x = at(b.page), from = b.from == null ? undefined : getRun(x, b.from)
      const notes = feedback(from, b.notes === undefined ? '' : b.notes, b.marks === undefined ? [] : b.marks)
      if (b.issues !== undefined && !Array.isArray(b.issues)) throw new Error('请重新选择检查问题')
      if (!from && b.issues?.length) throw new Error('请选择要修改的方案')
      const plan = from && (b.recheck === true || b.issues?.length) ? revision(from, b.issues ?? []) : undefined
      const checks = plan && revisionNotes(plan)
      if (from && !notes && !checks) throw new Error('请写下意见或选择要修改的检查问题')
      const doing = b.from ? '正在按你的意见修改' : drafting(x)
      const draftId = typeof b.draftId === 'string' && /^[a-z0-9-]{1,40}$/.test(b.draftId) ? b.draftId : undefined
      work(doing, async () => {
        if (!site) await prepare()
        say(doing)
        const made = await draft(p, x, { notes, checks, from: from?.id, stopped })
        const good = made.findLast((r) => r.status === 'candidate')
        // 改好的新方案直接摆出来，不停在原来那版。
        if (good) {
          if (plan && (plan.sizes.length || plan.reading)) await recheck(good, plan)
          return { draft: draftId, fixed: good.id }
        }
      })
    },
    recheck(b) {
      const r = getRun(at(b.page), b.run), plan = r.recheck
      if (!plan) throw new Error('这版没有需要复查的记录')
      if (b.remaining === true) {
        const report = loadReading(r.case,r.id)
        const review = recheckResult(r,report,report ? olderReadings(r) : [])
        if (!review?.remaining) throw new Error('补查范围已变，请刷新后重新查看')
        work('正在补查未完成的设置', () => recheck(r, plan, {remaining:review.remaining}), false)
      } else work('正在按原设置复查', () => recheck(r, plan), false)
    },
    reading(b) {
      const r = getRun(at(b.page), b.run)
      const setting = readingSizes(r, loadReading(r.case, r.id)).options.get(b.size)
      if ((b.size !== undefined || b.scheme !== undefined) && !setting) throw new Error('请从本方案的阅读检查尺寸中选择')
      const size = setting && { width: setting.width, height: setting.height }
      const batch = readingBatch(r.case, r.id, { size, screen: setting?.screen, scheme: b.scheme, dark: setting?.dark, progress: readProgress })
      work('正在检查阅读设置', async () => {
        if (!site) await prepare()
        try {
          await batch.check()
        } catch (e) {
          if (!batch.reports.length) throw e
          throw new Error('浅色已保存。深色未完成，重试时只查深色。' + message((e as Error).message, p.agent))
        }
      }, false)
    },
    fit(b) {
      const r = getRun(at(b.page), b.run)
      if (!r.changes.length) throw new Error('这一版没有可检查的改动，请换一版')
      work('正在检查其他尺寸', async () => {
        if (!site) await prepare()
        say(b.breakpoints === true ? '正在查找布局切换点' : '正在检查其他尺寸')
        const plan = await planFit(r.case, r.id, targets, b.breakpoints === true)
        await checkSizes(r, plan.sizes, plan.note)
      }, false)
    },
    fitFix(b) {
      const r = getRun(at(b.page), b.run)
      if (!r.fit?.some((s) => !s.findings.some((f) => f.rule === 'too-wide' || f.rule === 'unstable_page') && s.findings.some((f) => f.level === 'fail'))) throw new Error('请先检查其他尺寸，找到有问题的改动')
      work('正在去掉有问题的改动', async () => {
        if (!site) await prepare()
        say('正在去掉有问题的改动')
        const report = loadReading(r.case, r.id)
        const failures = [...revisionChoices(r, report)].filter(([, f]) => f.level === 'fail').map(([key]) => key)
        const plan = revision(r, failures.slice(0, 12))
        const checked = savedSizes(plan.sizes)
        const fixed = await fitFix(r.case, r.id, checked, undefined, () => designText(p))
        if (fixed.status === 'failed') throw new Error(fixed.error?.message ?? '没有修好，请重试')
        if (fixed.status === 'candidate') await recheck(fixed, plan, {sizesAlreadyChecked:true})
        return { fixed: fixed.id }
      }, false)
    },
    async delivery(b) {
      if (busy) throw new Error('请等当前操作完成再导出')
      if (!p.applied || b.commit!==p.applied.commit || stale(p)) throw new Error('核对结果已失效，请刷新页面')
      if (b.list===true) return {items:listDeliveryItems(p.id,b.commit)}
      const path=saveDeliveryReport(p.id,b.images===true,b.commit,b.selection)
      const shown=process.platform==='darwin' && await showFile(path,true).then(()=>true,()=>false)
      return {path,shown}
    },
    async export(b) {
      const r = getRun(at(b.page), b.run)
      if (busy) throw new Error('请等当前操作完成再导出')
      if (b.copyOnly === true) return { css: toCss(r.changes) + '\n' }
      if (b.report === true) {
        const scope = { ...r, fit: r.fit?.filter(s => checkedSize(s.size)) }
        const path = saveReport(loadCase(r.case), scope, b.images === true, {project:true, changes:b.changes === true, readings:b.readings === true})
        const shown = process.platform === 'darwin' && await showFile(path, true).then(() => true, () => false)
        return { path, shown }
      }
      const path = exportRun(r.case, r.id)
      const css = readFileSync(join(path, 'changes.css'), 'utf8')
      const shown = process.platform === 'darwin' && await showFile(path, true).then(() => true, () => false)
      return { path, css, shown }
    },
    async openProject() {
      if (!p.root) throw new Error('只有网址，无法打开项目文件夹')
      await showFile(p.root)
    },
    approve(b) { const x = at(b.page), r = getRun(x, b.run); work('正在记录', async () => { if (!site) await prepare(); await approve(p, x, r.id); await first() }) },
    reopen(b) { if (busy) throw new Error('请稍等'); delete at(b.page).approved; failed = undefined; error = null; saveProject(p) },
    // 自动启动不对时，由用户给出命令或已经在运行的地址。
    setup(b) {
      if (opening) throw new Error('正在启动项目，请稍等')
      const url = String(b.url ?? '').trim(), command = String(b.command ?? '').trim()
      if (url && (!/^https?:\/\//i.test(url) && url.includes('://') || /[\x00-\x1f\\]/.test(url))) throw new Error('请填写以 http 或 https 开头的地址')
      if (!p.root && !url) throw new Error('这个项目只有网址，不能留空')
      const origin = url ? new URL(/^https?:\/\//.test(url) ? url : `http://${url}`).origin : undefined
      work('正在启动项目', async () => {
        if (origin) p.url = origin; else delete p.url
        if (command) p.command = command; else delete p.command
        saveProject(p); await site?.stop(); site = null
        await find()
      }, false)
    },
    merge() {
      if (stale(p)) throw new Error('设计已经变了，请重新改到项目里')
      work('正在合并到当前分支', () => mergeApplied(p), false)
    },
    apply(b) { work('正在改到项目里', async () => { await apply(p, { designMd: Boolean(b.designMd), latestReadingOnly: b.latestReadingOnly === true, say }) }) },
    login() {
      if (login) return
      work('正在打开登录窗口', async () => {
        if (!site) site = await openSite()
        if (halted) return
        login = await openLogin(p, site.url + (p.pages[0]?.path ?? '/'))
      }, false)
    },
    loginDone() {
      work('正在用登录后的状态重新查看页面', async () => {
        const l = login; login = null; await l?.done()
        if (!p.pages.length || !p.want) return find()
        await resume()
      })
    },
  }

  const server = await serve({
    port, page, actions: Object.fromEntries(Object.entries(actions).map(([k, f]) => [k, async (b: any) => {
      if (closing) throw new Error('正在退出，请重新打开 GlowUI')
      if (!b || typeof b !== 'object' || Array.isArray(b)) throw new Error('请刷新页面再试')
      try { return await f(b) ?? view() } catch (e) { throw new Error(message((e as Error).message, p.agent)) }
    }])),
    async get(url, res) {
      const q = url.searchParams, kind = q.get('kind')
      if (url.pathname === '/api/state') { json(res, 200, await view()); return true }
      if (url.pathname === '/api/patch') { json(res, 200, { text: await patchText(p) }); return true }
      if (url.pathname === '/api/positions' || url.pathname === '/api/themeChange') {
        const x = at(q.get('page')), r = visibleRuns(pageRuns(x),x.approved).find(y => y.case === x.case && y.id === q.get('run'))
        if (!r) throw new Error('找不到这个方案，请重新选择')
        const size = q.get('size')
        if (size !== null && (!checkedSize(size) || !r.fit?.some(s => s.size === size && s.shot))) throw new Error('没有这个尺寸的截图')
        json(res, 200, url.pathname === '/api/themeChange' ? themeChange(r,q) : positions(r, q.get('change'), size))
        return true
      }
      if (url.pathname === '/api/elements') { json(res, 200, elements(getRun(at(q.get('page')), q.get('run')))); return true }
      if (url.pathname !== '/img') return false
      if (q.has('found')) image(res, foundFile(p, index(q.get('found'), p.found?.length ?? 0)))
      else if (q.has('other')) image(res, join(evidenceDir(p), `other-${index(q.get('other'), p.applied?.others?.length ?? 0)}.${kind === 'before' ? 'before' : 'after'}.png`))
      else {
        const x = at(q.get('page')), run = q.get('run')
        if (kind === 'actual' || kind === 'expected' || kind === 'actualReading' || kind === 'designReading') {
          const result = p.applied, item = result?.pages.find(y => y.path === x.path)
          if (!result?.evidence || !item || stale(p) || result.approvals?.[x.case] !== x.approved || run !== null ||
              q.get('commit') !== result.commit) throw new Error('核对结果已失效，请刷新页面')
          const dir = evidenceDir(p), size = q.get('size')
          if (kind === 'actualReading' || kind === 'designReading') {
            const key = q.get('record'), time = q.get('t')
            const report = key === null ? item.reading : item.readingHistory?.find(r => r.key === key)?.report
            if (!report || size !== null || (time !== null && time !== String(report.checkedAt))) throw new Error('没有这份阅读检查')
            const folder = join(dir, x.case + '.reading'), mode = q.get('mode')
            if (kind === 'designReading') {
              if (!time || !mode || !report.design?.images.includes(mode)) throw new Error('没有这张设计稿截图')
              image(res, storedPath(readingImage(join(folder, 'design', readingKey(report)), mode)))
            } else image(res, readingEvidence(folder, mode, key, time))
          } else {
            if (!size || !checkedSize(size) || !item.sizes?.some(s => s.size === size && !s.skipped)) throw new Error('没有这个尺寸的核对结果')
            image(res, storedPath(join(dir, `${x.case}.${size}.${kind}.png`)))
          }
          return true
        }
        if (run !== null) {
          const r = getRun(x, run), size = q.get('size')
          if (kind === 'reading' && size === null) {
            image(res,readingEvidence(readingDir(r.case,r.id),q.get('mode'),q.get('record'),q.get('t')))
            return true
          }
          if (kind !== 'before' && kind !== 'after') throw new Error('请选改前或改后画面')
          if (size !== null && (!checkedSize(size) || !r.fit?.some((s) => s.size === size && s.shot))) throw new Error('没有这个尺寸的截图')
          image(res, join(dir(r), size ? join('fit', size) : '', kind + '.png'))
        } else if (kind === 'applied' && p.applied) image(res, join(evidenceDir(p), `${x.case}.applied.png`))
        else if (kind === 'now') image(res, shotFile(p, x))
        else throw new Error('没有这张图')
      }
      return true
    },
  })
  // 命令行里已经给全了要求，直接开始；重新打开时接着上次的进度。
  if (p.want && p.pages.length && !p.pages.every((x) => x.ready)) work('正在准备', resume)
  // 还没选页面：先把项目跑起来，把能选的页面摆出来。
  else if (!p.want && !p.found) work('正在启动项目', find, false)
  return {
    url: server.url, busy: () => busy, seen: server.seen,
    close: async () => {
      snapshots.clear()
      inkDetails.clear()
      closing = halted = true
      stopAgents(p)
      if (busy) await Promise.race([job, new Promise((r) => setTimeout(r, 20_000).unref())])
      server.close()
      await login?.done().catch(() => {})
      await (site as Running | null)?.stop()
    },
  }
}
