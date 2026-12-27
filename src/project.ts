// 优化一个现成的项目：问清楚 → 出设计稿 → 人工通过。改源码在 apply.ts。
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { runAgent, type AgentId } from './agents.ts'
import { facts, lintDesign, tokensOf, writeDesign, type Voice } from './designmd.ts'
import { freePort, startDev, type Running } from './devserver.ts'
import { interviewPrompt, parseInterview, type Answer, type Question } from './generate.ts'
import type { Measurement } from './measure.ts'
import { mergeChanges, type ResolvedChange } from './patch.ts'
import { carry, rendered, snapshot, tune } from './pipeline.ts'
import { listRuns, loadRun, ROOT, saveCase, saveRun, writeJson, type Case, type Run } from './store.ts'

export type PageState = { path: string; case: string; hints: string[]; approved?: string; ready?: boolean }
export type Applied = { branch: string; commit: string; at: string; files: string[]; note: string; pages: { path: string; diffs: string[]; pixels: number }[]; /** 多包仓库里，改到了这个应用以外的共用文件。 */ shared?: string[]; /** 没列出、但被公共组件带动的页面。 */ others?: { path: string; broken: string[]; pixels: number }[] }
export type Project = {
  id: string
  /** 本地项目目录；只给了网址时没有，能出设计稿但不能改源码。 */
  root?: string
  /** 用户自己启动的地址。没有就由 GlowUI 启动。 */
  url?: string
  command?: string
  port?: number
  agent: AgentId; model?: string
  viewport: Case['viewport']; colorScheme?: 'light' | 'dark'
  want: string
  pages: PageState[]
  answers: Answer[]
  /** 正等着回答的问题。 */
  questions: Question[]
  voice?: Voice; outOfScope: string[]
  settled?: boolean
  /** 每个页面从看稿到通过之间提过的意见。 */
  feedback?: Record<string, string[]>
  applied?: Applied
}

const PROJECTS = join(ROOT, 'projects')
export const projectDir = (id: string) => { if (!/^[a-z0-9][a-z0-9_-]{0,40}$/i.test(id)) throw new Error(`编号只能用字母、数字、- 和 _：${id}`); return join(PROJECTS, id) }
const file = (id: string) => join(projectDir(id), 'project.json')
export const isProject = (id: string) => /^[a-z0-9][a-z0-9_-]{0,40}$/i.test(id) && existsSync(file(id))
export const loadProject = (id: string): Project => { if (!existsSync(file(id))) throw new Error(`找不到项目 ${id}`); return JSON.parse(readFileSync(file(id), 'utf8')) }
export const saveProject = (p: Project) => { mkdirSync(projectDir(p.id), { recursive: true }); writeJson(file(p.id), p) }
export const listProjects = () => (existsSync(PROJECTS) ? readdirSync(PROJECTS).filter(isProject).map(loadProject) : [])
export const loginFile = (p: Project) => join(projectDir(p.id), 'login.json')

export function createProject(address: string, o: Pick<Project, 'agent' | 'viewport'> & Partial<Pick<Project, 'model' | 'colorScheme' | 'url' | 'command' | 'want'>> & { id?: string; pages?: string[] }): Project {
  let root: string | undefined, url = o.url && new URL(o.url).origin, name: string, pages = o.pages ?? []
  if (/^(https?:\/\/(www\.)?(github|gitlab|gitee|bitbucket)\.(com|org)\/[^/]+\/[^/]+|git@)/.test(address)) throw new Error('这是代码仓库的地址。请先克隆到本机、装好依赖并确认能跑起来，再把本地文件夹给我')
  if (/^https?:\/\//.test(address)) {
    const u = new URL(address)
    url = u.origin; name = u.hostname
    if (!pages.length && u.pathname !== '/') pages = [u.pathname + u.search]
  } else {
    if (!existsSync(address) || !statSync(address).isDirectory()) throw new Error(`找不到文件夹 ${address}`)
    root = realpathSync(resolve(address)); name = basename(root)
  }
  const slug = (o.id ?? name.replace(/[^a-z0-9]+/gi, '-').replace(/^-+|-+$/g, '').slice(0, 24).toLowerCase()) || 'project'
  let id = slug
  for (let n = 2; !o.id && isProject(id); n++) id = `${slug}-${n}`
  if (isProject(id)) throw new Error(`项目 ${id} 已存在`)
  const p: Project = { id, ...(root ? { root } : {}), ...(url ? { url } : {}), ...(o.command ? { command: o.command } : {}), agent: o.agent, ...(o.model ? { model: o.model } : {}), viewport: o.viewport, ...(o.colorScheme ? { colorScheme: o.colorScheme } : {}), want: o.want ?? '', pages: [], answers: [], questions: [], outOfScope: [] }
  describe(p, p.want, pages)
  return p
}

/** 填写或改动要优化的页面与要求。页面第一个是主页面，先定它的样子，其余跟随。 */
export function describe(p: Project, want: string, pages: string[]): void {
  const paths = [...new Set(pages.map((x) => x.trim()).filter(Boolean).map((x) => { const u = /^https?:\/\//.test(x) ? new URL(x) : null; return u ? u.pathname + u.search + u.hash : x.startsWith('/') || x.startsWith('#') ? x.replace(/^#/, '/#') : '/' + x }))]
  p.want = want.trim()
  let n = Math.max(0, ...p.pages.map((x) => Number(x.case.match(/-(\d+)$/)?.[1] ?? 0)))
  p.pages = paths.map((path) => p.pages.find((x) => x.path === path) ?? { path, case: `${p.id}-${++n}`, hints: [] })
  saveProject(p)
}

/** 页面都从这个地址打开。 */
export async function connect(p: Project): Promise<Running> {
  if (p.url) {
    await fetch(p.url, { signal: AbortSignal.timeout(10_000), redirect: 'manual' }).catch(() => { throw new Error(`打不开 ${p.url}，请确认项目正在运行`) })
    return { url: p.url, stop: async () => {} }
  }
  const s = await startDev(p.root!, { port: await freePort(p.port), command: p.command })
  p.port = Number(new URL(s.url).port)
  saveProject(p)
  return s
}

/** 开发模式下框架自己加的角标和调试面板，不属于用户的界面。 */
const DEV_TOOLS = ['nextjs-portal', 'nuxt-devtools-frame', '#__vue-devtools-container__', '#vue-inspector-container', 'astro-dev-toolbar', '.tsqd-parent-container', '.TanStackRouterDevtools']

export function pointTo(p: Project, base: string): void {
  for (const x of p.pages) {
    saveCase({
      id: x.case, title: `${p.id} ${x.path}`, source: { kind: 'url', url: base + x.path, ...(existsSync(loginFile(p)) ? { login: loginFile(p) } : {}) },
      viewport: p.viewport, locked: [], hide: DEV_TOOLS, platform: 'web', ...(p.colorScheme ? { colorScheme: p.colorScheme } : {}),
      // 把按钮推到最右是合理要求，不限位移；重叠、裁切和溢出仍然拦下。
      check: { maxShift: 1e6, maxHeightChange: 1200 },
    }, join(ROOT, 'private', x.case))
  }
}

export const shotFile = (p: Project, x: PageState) => join(projectDir(p.id), `${x.case}.png`)
const measureFile = (p: Project, x: PageState) => join(projectDir(p.id), `${x.case}.json`)
const measured = (p: Project, x: PageState): Measurement => JSON.parse(readFileSync(measureFile(p, x), 'utf8'))

/** 看一遍每个页面现在的样子。 */
export async function look(p: Project): Promise<void> {
  await Promise.all(p.pages.map(async (x) => {
    const s = await snapshot(x.case)
    writeFileSync(shotFile(p, x), s.png)
    writeJson(measureFile(p, x), s.m)
    x.hints = s.hints; x.ready = true
  }))
  saveProject(p)
}

const ownDesign = (p: Project) => { const f = p.root && join(p.root, 'DESIGN.md'); return f && existsSync(f) ? readFileSync(f, 'utf8') : undefined }
export const designFile = (p: Project) => join(projectDir(p.id), 'DESIGN.md')
export const designText = (p: Project) => readFileSync(designFile(p), 'utf8')

/** 写 DESIGN.md。项目自己有就以它为准，只补上这次确认的内容。 */
function record(p: Project, list: Measurement[]): void {
  const own = ownDesign(p), decided = [...p.answers.map((a) => `${a.question} ${a.answer}`), ...Object.entries(p.feedback ?? {}).flatMap(([k, l]) => l.map((t) => `看过 ${k} 的设计稿后要求（与上文不同时以这条为准）：${t}`))], voice = p.voice ?? { overview: '', dos: [], donts: [] }
  writeFileSync(designFile(p), own ?? writeDesign(p.id, tokensOf(list), voice, decided))
}
export const designIssues = (p: Project) => (existsSync(designFile(p)) ? lintDesign(designText(p)) : [])

const ROUNDS = 3
/** 提问，或在信息足够时定下设计方向。返回 true 表示还有问题要回答。 */
export async function interview(p: Project, last = false): Promise<boolean> {
  const list = p.pages.map((x) => measured(p, x)), asked = p.answers.length
  const req = interviewPrompt({ want: p.want, pages: p.pages.map((x) => x.path), facts: facts(tokensOf(list)), design: ownDesign(p), answers: p.answers, last: last || asked >= ROUNDS * 3 })
  const res = await runAgent({ agent: p.agent, model: p.model, ...req, image: p.pages.slice(0, 4).map((x) => shotFile(p, x)) })
  if (!res.ok) throw new Error(`[${res.failure}] ${res.error}`)
  const r = parseInterview(res.text)
  p.voice = { overview: r.overview, dos: r.dos, donts: r.donts }
  p.outOfScope = r.outOfScope
  p.questions = last ? [] : r.questions
  p.settled = !p.questions.length
  record(p, list)
  saveProject(p)
  return !p.settled
}

export function answer(p: Project, given: Record<string, string>): void {
  for (const q of p.questions) {
    const text = String(given[q.id] ?? '').trim().slice(0, 1000)
    p.answers.push({ question: q.question, answer: text || `${q.options[q.recommended]!.label}（按建议）` })
  }
  p.questions = []
  saveProject(p)
}

export const STYLES = ['稳妥：保留现在的气质，把主次、留白和对齐做扎实', '大胆：和“稳妥”那版一眼就能分出来。少用线和框，改用留白与浅底色分组；标题和关键数字明显更大，次要文字退得更后']
const ready = (r: Run) => r.status === 'candidate'
export const pageRuns = (x: PageState) => (existsSync(join(ROOT, 'private', x.case, 'case.json')) ? listRuns(x.case) : [])

/** 出设计稿。没有通过检查的自动带着原因重做一次。 */
export async function draft(p: Project, x: PageState, o: { notes?: string; from?: string } = {}): Promise<Run[]> {
  const design = designText(p), one = async (notes: string, parent?: string) => {
    const go = (extra = '') => tune(x.case, { direction: 'overall', agent: p.agent, model: p.model, design, parent, notes: notes + extra, timeoutMs: 600_000 })
    let r = await go()
    if (r.status === 'rejected') r = await go(`\n上一次的方案被检查拦下，请避免：${r.findings.filter((f) => f.level === 'fail').map((f) => f.message).join('；')}`)
    if (!ready(r)) return r
    // 出稿时看不到改完的样子，说到却没做到的地方要看过实际画面才知道。
    const lost = (r.rejectedChanges ?? []).map((c) => `- ${c.ref} 的 ${c.property}: ${c.value}（${c.why}）`), said = r.findings.filter((f) => f.rule === 'unmet').map((f) => `- ${f.message}`)
    const seen = await tune(x.case, { direction: 'overall', agent: p.agent, model: p.model, design, parent: r.id, timeoutMs: 600_000, notes: `附件和清单是你刚出的这一版的实际效果。原来的要求：\n${notes}${lost.length ? `\n\n这些改动没有用上：\n${lost.join('\n')}` : ''}${said.length ? `\n\n你当时说明做不到或要留意的：\n${said.join('\n')}` : ''}\n\n逐条核对要求和规范里的效果有没有真的出现在画面里，再看有没有新毛病，例如没对齐、忽大忽小、该突出的没突出。只改这些地方，其余保持；没有要改的就返回空的 changes。unmet 按现在的画面重写。` })
    if (!ready(seen)) { if (seen.status === 'rejected') saveRun({ ...seen, replaced: true }); return r }
    saveRun({ ...r, replaced: true })
    return seen
  }
  // 用项目自带的 DESIGN.md 时，问答内容不在里面，单独带上。
  const want = () => `对方对整个项目的要求：${p.want}${ownDesign(p) ? p.answers.map((a) => `\n${a.question} ${a.answer}`).join('') : ''}`
  const others = p.pages.filter((y) => y !== x).map((y) => y.path)
  const only = others.length ? `\n这次只出 ${x.path} 这一页，${others.join('、')} 会另外单独出，与它们有关的要求不用写进 unmet。` : ''
  let made: Run[], base: Run | null = null
  if (o.from) made = [await one(`这是在已有方案上的修改。对方看过之后说：${o.notes}\n只改和这条意见有关的地方，其余保持。`, o.from)]
  else {
    const approved = p.pages.filter((y) => y !== x && y.approved).flatMap((y) => loadRun(y.case, y.approved!).changes)
    const shared = approved.length ? await carry(x.case, approved) : null
    if (shared && ready(shared)) base = shared
    if (approved.length) made = [await one(`${want()}${only}\n已经通过的其他页面是这样改的，这一页要看起来是同一套：\n${summary(approved)}${o.notes ? `\n补充：${o.notes}` : ''}`, base?.id)]
    else made = await Promise.all(STYLES.map((s) => one(`${want()}${only}\n这一版的取向：${s}${o.notes ? `\n补充：${o.notes}` : ''}`)))
  }
  // 沿用过来的改法已经够用，模型没有要补充的，就用沿用的那一版。
  if (base && made.every((r) => r.error?.kind === 'no_valid_change')) return [base]
  if (made.every((r) => r.status === 'failed')) throw new Error(made[0]!.error!.message)
  return made
}
const summary = (list: ResolvedChange[]) => mergeChanges(list).slice(0, 60).map((c) => `- ${c.label}：${c.property} ${c.from} → ${c.value}`).join('\n')

/** 通过一页。规范随之更新为改好之后的样子，后面的页面和源码都以它为准。 */
export async function approve(p: Project, x: PageState, runId: string): Promise<void> {
  const r = loadRun(x.case, runId)
  if (!ready(r)) throw new Error('这一版没有通过检查，不能采用')
  x.approved = runId
  // 看过设计稿后提的意见也是决定，写进规范，免得和最初的说法矛盾。
  const said: string[] = []
  for (let y: Run | undefined = r; y; y = y.parent ? pageRuns(x).find((z) => z.id === y!.parent) : undefined) { const t = y.notes?.match(/对方看过之后说：([\s\S]*)\n只改和这条意见有关/)?.[1]; if (t && !said.includes(t)) said.unshift(t) }
  p.feedback = { ...p.feedback, [x.path]: said }
  saveProject(p)
  record(p, await Promise.all(p.pages.map((y) => (y.approved ? rendered(y.case, loadRun(y.case, y.approved).changes) : measured(p, y))).slice(0, 8)))
}

