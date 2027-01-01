// 单页工具：列表只看记录名，打开一份才读它的方案。
import { withGapAlerts } from './design-audit.ts'
import { variantBasis, variantPlan } from './variants.ts'
import { displayRunChange, themeChange } from './theme-proof.ts'
import { positions } from './positions.ts'
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { accessSync, constants, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { delimiter, dirname, extname, join, resolve, sep } from 'node:path'
import { AGENTS, BIN, ownAgents, stopAgents, type AgentId } from './agents.ts'
import { assetExtensions, withBrowser } from './browser.ts'
import { create, designInput } from './cases.ts'
import { lintDesign } from './designmd.ts'
import { fitVerdict, trimmable, type Finding } from './check.ts'
import { comparisonExamples, comparisonText, lastBatch } from './fit-comparison.ts'
import { changelog, exportRun } from './export.ts'
import { saveReport } from './report.ts'
import { saveScript } from './freeze.ts'
import { BOOST, DIRECTIONS, toCss } from './patch.ts'
import { PreviewSnapshots } from './preview-snapshots.ts'
import { accept, design, fillVariantChecks, fit, fitFix, merge, planFit, readingBatch, rebuild, previewAll, previewDesign, repairDesign, repeatFit, snapshot, tune } from './pipeline.ts'
import { readingDir, readingFiles, readingEvidence, readingHistory, type ReadingReport } from './reading.ts'
import { loadReview, serve as review } from './review.ts'
import { comparisonChecklist } from './comparison-checklist.ts'
import { comparisonView, visualReport } from './visual-report.ts'
import { readComparisonFile, verifiedRecord } from './comparison-recheck.ts'
import { compareFiles, compareSizes, type Report } from './scene.ts'
import { optionExamples } from './select-options.ts'
import { image, inspectionPage, json, JsonStream, serve } from './serve.ts'
import { fitDir, savedFit, storedPath, caseDir, loadCase, loadRun, ROOT, runDir, runsDir, saveCase, sha256, writeJson, type Case, type Run } from './store.ts'

const idPattern = /^[a-z0-9][a-z0-9_-]{0,63}$/i
const sizePattern = /^([1-9]\d{0,3})x([1-9]\d{0,3})$/
const fail = (s: string): never => { throw new Error(s) }
const text = (v: unknown, limit: number, what: string) => {
  if (typeof v !== 'string' || v.length > limit) fail(`请填写${what}，最多 ${limit} 个字`)
  return (v as string).trim()
}
const title = (v: unknown) => text(v, 100, '名称') || fail('请给这份记录起个名字')
function lines(value: unknown, label: string, limit = 50) {
  const list = typeof value === 'string' ? value.split(/\r\n?|\n/) : value
  if (!Array.isArray(list)) return fail(`请在“${label}”里每行填一项`)
  const out: { value: string; where: string }[] = []
  for (const [i, raw] of list.entries()) {
    const where = `“${label}”第 ${i + 1} 行`
    if (typeof raw !== 'string' || /[\x00-\x08\x0a-\x1f\x7f]/.test(raw)) return fail(where + '有无效字符，请重新填写')
    if (!raw.trim()) continue
    if (raw.length > 500) return fail(where + '太长，请缩短到 500 个字以内')
    if (out.length >= limit) return fail(where + `超出上限，最多填 ${limit} 项`)
    out.push({ value: raw.trim(), where })
  }
  return out
}
async function selectors(...groups: ReturnType<typeof lines>[]) {
  const all = groups.flat()
  if (!all.length) return
  const bad = await withBrowser(async (browser) => {
    const page = await browser.newPage()
    try {
      return await page.evaluate((list) => list.findIndex((s) => {
        try { document.querySelector(s); return false } catch { return true }
      }), all.map((x) => x.value))
    } finally { await page.context().close() }
  })
  if (bad >= 0) return fail(all[bad]!.where + '的选择器写法有误，请检查括号和符号，例如 .header')
}
const values = (list: ReturnType<typeof lines>) => list.map((x) => x.value)
async function rules(b: any) {
  const lock = lines(b.lock ?? b.locked ?? [], '不许改动的部分'), hide = lines(b.hide ?? [], '要隐藏的部分')
  const wait = lines(b.waitFor ?? b['wait-for'] ?? '', '等这个元素出现再截图', 1)
  await selectors(lock, hide, wait)
  return { lock: values(lock), hide: values(hide), waitFor: wait[0]?.value }
}
function modelOf(value: unknown) {
  if (value == null || value === '') return undefined
  if (typeof value !== 'string' || value.length > 200 || /[\x00-\x1f\x7f]/.test(value) || value.trim().startsWith('-')) return fail('请检查模型名称，或留空使用默认模型')
  return value.trim() || undefined
}
function size(v: unknown, scale = 1) {
  const m = typeof v === 'string' && v.match(sizePattern)
  if (!m || +m[1]! > 8192 || +m[2]! > 8192 || +m[1]! * +m[2]! * scale ** 2 > 32e6) return fail('请填写宽和高，最大边长 8192 像素。画面太大时请调低倍率')
  return { width: +m[1]!, height: +m[2]! }
}
const installed = (a: AgentId) => (process.env.PATH ?? '').split(delimiter).some((d) => {
  if (!d) return false
  const f = join(d, BIN[a])
  try { accessSync(f, constants.X_OK); return statSync(f).isFile() } catch { return false }
})
const directions = (c: Case) => [...(c.directions ?? DIRECTIONS)].sort((a, b) => Number(b.id === 'overall') - Number(a.id === 'overall')).map(({ id, title }) => ({ id, title }))

function filename(f: any) {
  if (typeof f?.name !== 'string' || !/^[^/\\\x00-\x1f\x7f]+$/.test(f.name) || /^\.{1,2}$/.test(f.name) || Buffer.byteLength(f.name) > 255) return fail('文件名有问题，请重新选择文件')
  return f.name as string
}
function bytes(data: unknown) {
  if (typeof data !== 'string') return fail('读不到文件，请重新选择')
  const body = Buffer.from(data, 'base64')
  if (body.toString('base64') !== data) return fail('文件内容有问题，请重新选择')
  return body
}
// 上传文件只取后缀，磁盘上的名字由服务端决定。
function upload(dir: string, name: string, f: any, kind: 'html' | 'image' | 'compare') {
  filename(f)
  if (typeof f.data !== 'string' || !f.data.trim()) return fail('请选择一个有内容的文件')
  const ext = extname(f.name).toLowerCase(), file = join(dir, name + ext)
  if (kind !== 'image' && (ext === '.html' || kind === 'html' && ext === '.mhtml')) writeFileSync(file, f.data)
  else {
    if (kind === 'html' || ext !== '.png' && (kind !== 'image' || !['.jpg', '.jpeg'].includes(ext))) return fail('请选用页面上列出的文件格式')
    const body = bytes(f.data)
    if (!body.subarray(0, 8).toString('hex').startsWith(ext === '.png' ? '89504e470d0a1a0a' : 'ffd8ff')) return fail('图片内容和文件名对不上，请重新选择 PNG 或 JPG 图片')
    writeFileSync(file, body)
  }
  return file
}
function savedPage(dir: string, b: any) {
  const file = upload(dir, 'page', b.file, 'html')
  if (b.assets === undefined) return file
  if (!file.endsWith('.html') || !Array.isArray(b.assets) || !b.assets.length || b.assets.length > 1000) return fail('请选 HTML 同名的素材文件夹，最多 1000 个文件')
  const folder = join(dir, 'page_files')
  mkdirSync(folder)
  for (const asset of b.assets) {
    const path = join(folder, filename(asset))
    if (existsSync(path)) return fail('素材文件名重复，请重新选择文件夹')
    writeFileSync(path, bytes(asset.data), { flag: 'wx' })
  }
  return file
}
function checkRecordSize(record: any) {
  // 单页工具最多选 4 个尺寸，另有 9 个切换点样本。双配色时每个尺寸有两行。
  if (!Array.isArray(record?.rows) || !record.rows.length || record.rows.length>(record.version===3?26:13))
    return fail('请使用上次比较的完整尺寸记录复查，单页工具最多复查 13 个尺寸')
  for (const row of record.rows) size(row?.size)
}

// 两版可以有同名样式表。每一侧的 HTML 只能加载这一侧临时目录中的素材。
function comparison(root: string, side: string, input: any, assets:unknown) {
  const dir=join(root,side)
  mkdirSync(dir)
  const file=comparisonFile(dir,side,input)
  if (assets===undefined) return file
  if (!file.endsWith('.html') || !Array.isArray(assets) || !assets.length || assets.length>1000)
    return fail('每份 HTML 最多附带 1000 个样式、图片和字体文件')
  for (const asset of assets) {
    if (typeof asset?.path!=='string' || !assetExtensions.includes(extname(asset.path).toLowerCase()))
      return fail('比较网页时只支持样式表、图片和字体文件')
    const parts=asset.path.split('/')
    if (parts.length>64 || parts.some((part:string)=>part.startsWith('.'))) return fail('请检查素材文件夹的层级和文件名')
    const path=join(dir,...parts.map((name:string)=>filename({name})))
    const body=bytes(asset.data)
    try {
      mkdirSync(dirname(path),{recursive:true})
      writeFileSync(path,body,{flag:'wx'})
    } catch {return fail('素材路径重复或无法写入，请检查素材文件夹')}
  }
  return file
}
// 示例和命令行教程使用同一份 HTML，走和用户文件相同的比较、复查和临时文件清理流程。
function checkoutExample(against:unknown) {
  const source=readFileSync(new URL('../examples/night-checkout.html',import.meta.url),'utf8')
  const before={name:'checkout.html',data:source.replace('display: none','display: block')}
  const after=against===undefined ? {name:'checkout.html',data:source} : before
  return {before,after,visual:true,...(against===undefined?{sizes:['390x844'],bothSchemes:true}:{against})}
}

function comparisonFile(dir: string, side: string, input: any) {
  const list = Array.isArray(input) ? input : [input]
  if (list.length === 1 && !/\.uitree\.json$/i.test(filename(list[0]))) return upload(dir, side, list[0], 'compare')
  const tree = list.find((f) => /\.uitree\.json$/i.test(filename(f))), pic = list.find((f) => /\.png$/i.test(filename(f)))
  if (list.length !== 2 || !tree || !pic || tree.name.replace(/\.uitree\.json$/i, '') !== pic.name.slice(0, -4) || pic.name.length === 4) return fail('请在每一侧一起选择同名的 .uitree.json 和 .png 文件')
  if (typeof tree.data !== 'string' || !tree.data.trim()) return fail('请重新选择有内容的 .uitree.json 文件')
  upload(dir, side, pic, 'compare')
  const file = join(dir, side + '.uitree.json')
  writeFileSync(file, tree.data)
  return file
}
async function temporary<T>(fn: (dir: string) => Promise<T>) {
  mkdirSync(ROOT, { recursive: true })
  const dir = mkdtempSync(join(ROOT, '.glowui-'))
  try { return await fn(dir) } finally { rmSync(dir, { recursive: true, force: true }) }
}

function message(s: string) {
  if (/not logged in|please (log|sign) ?in|unauthorized|authentication/i.test(s)) return '所选 AI 需要登录。请先登录，再点重试'
  if (/^回答里没有|^JSON 缺少|^CLI 没有返回|^CLI 正常退出/.test(s)) return 'AI 没有给出可用的结果，请点重试'
  if (/^CLI 表示看不到图片/.test(s)) return '所选 AI 看不到图片，请换一个能看图的 AI 再点重试'
  if (/^超过 \d+ 秒/.test(s)) return '等待 AI 回答超时，请点重试'
  if (/^请求过大/.test(s)) return '文件太大，请换小一点的文件再试'
  if (/^没有选中任何改动/.test(s)) return '请先勾选要保留的改动'
  if (/^前后两个文件/.test(s)) return '请选两张 PNG 图、两个 HTML 文件，或两组同名的界面文件和截图'
  if (/^--tabs/.test(s)) return '每个网页的焦点数需为 0 到 100 的整数'
  if (/^--allow/.test(s)) return s.replace('--allow', '允许变化的部分') + '。请检查改动前的网页和选择器'
  if (/^范围选择器没有命中/.test(s)) return s + '。请在改后画面重新点选，或检查选择器'
  if (/waitForSelector/.test(s)) return '等不到指定的元素，请检查网址和“等这个元素出现再截图”里的选择器'
  if (/^没有可编辑基线|^还没有.*基线/.test(s)) return '请先确认一版可编辑页面，再开始微调'
  if (/^模型没有给出可用/.test(s)) return 'AI 没有给出可用的改动，请调整要求再试'
  if (/跳到了登录页|网站返回 (401|403)|密码框/.test(s)) return '这个页面可能需要登录。请在浏览器里登录后，按“登录后的页面怎么保存”里的步骤上传网页'
  if (/--freeze/.test(s)) return '页面每次打开都不一样。请重新用网址新建，勾选“存一份不变的快照”'
  if (/--hide/.test(s)) return s.split('。')[0] + '。请在“更多选项”的“要隐藏的部分”里填入上面的选择器，再微调'
  if (/--fetch/.test(s)) return s.split('。加 --fetch')[0] + '。请重新上传，勾选“从原网站补取缺的图片和字体”'
  if (/browserType.launch|Executable doesn|Chrome.*not found/.test(s)) return '打不开 Chrome，请检查是否已安装，再点重试'
  if (/net::|page.goto/.test(s)) return '打不开这个页面，请检查网址和网页服务是否正常，再点重试'
  if (/^页面没有第/.test(s)) return s + '。请改一下屏数再试'
  if (/^已停止/.test(s)) return '已停止'
  if (/^无法读取页面快照/.test(s)) return '打不开这份网页快照，请重新保存为 MHTML 文件再上传'
  if (/^\w+Error|^Cannot read|^Unexpected |^Invalid /.test(s)) return '文件格式有问题，请检查文件后再试'
  if (/^\[\w+\]|^CLI |^模型返回/.test(s)) return 'AI 没有给出可用的结果，请检查所选 AI 和模型名称，再点重试'
  if (/^[a-zA-Z]/.test(s)) return '处理失败，请检查文件和所选 AI 是否能正常使用，再点重试'
  return s.replace(/可用 --screen 指定第几屏/g, '可以在微调时选第几屏').replace(/用 --size 换成更宽的画面/g, '新建一份更宽的画面')
    .replace(/加了 --dark/g, '已选深色').replace(/用 --notes 说明/g, '在修改要求里说明').replace(/候选/g, '方案')
    .replace(/请先看 before.png/g, '请先看改前截图').replace(/另建案例/g, '新建记录')
    .replace(/glowui save-script 输出的脚本/g, '“登录后的页面怎么保存”里复制的脚本')
}
const findings = (all: Finding[]) => all.map(({ rule, level, message: s, testHint, locations, options, hitArea, gapRisk }) => ({
  rule, level, message:message(s), testHint, locations, hitArea, gapRisk, ...(options ? {optionExamples:optionExamples(options)} : {}),
}))
type Retry = { picks: { run: string; indexes: number[] }[] } | { fix: string; dark?: boolean }

// 同一份文件没变时复用解析结果，轮询不用反复读取长需求或大清单。
function files() {
  const cache = new Map<string, { stamp: string; data: unknown }>()
  const safe = storedPath
  const read = <T>(path: string, get: () => T) => {
    const stat = lstatSync(safe(path), { throwIfNoEntry: false })
    if (!stat?.isFile()) return
    const stamp = `${stat.ino}:${stat.ctimeMs}:${stat.size}`, old = cache.get(path)
    if (old?.stamp === stamp) return old.data as T
    const data = get()
    cache.set(path, { stamp, data })
    return data
  }
  const data = <T>(path: string) => read<T>(path, () => JSON.parse(readFileSync(path, 'utf8')))
  const dirs = (path: string) => existsSync(safe(path)) ? readdirSync(path, { withFileTypes: true }).filter((d) => d.isDirectory() && idPattern.test(d.name)).map((d) => d.name) : []
  const one = (id: string) => {
    if (typeof id !== 'string' || !idPattern.test(id)) return fail('找不到这份记录，请重新选择')
    const dir = safe(caseDir(id)), c = read(join(dir, 'case.json'), () => loadCase(id))
    if (!c || c.id !== id || !c.source || !c.viewport) return fail('找不到这份记录，请重新选择')
    return c
  }
  const projects = () => new Set(dirs(join(ROOT, 'projects')).flatMap((id) => {
    const p = data<{ pages?: { case: string }[] }>(join(ROOT, 'projects', id, 'project.json'))
    return p?.pages?.map((x) => x.case) ?? []
  }))
  function records() {
    const skip = projects(), list = []
    for (const folder of ['cases', 'private']) for (const id of dirs(join(ROOT, folder))) {
      if (skip.has(id) || caseDir(id) !== join(ROOT, folder, id)) continue
      try {
        const c = one(id)
        const measured = ['html','url'].includes(c.source.kind) && existsSync(safe(fitDir(id)))
        list.push({ id, title: c.title, kind: c.source.kind, ...(measured ? { measured } : {}), private: folder === 'private', at: statSync(join(ROOT, folder, id)).birthtimeMs })
      } catch { /* 跳过不完整的记录 */ }
    }
    return list.sort((a, b) => b.at - a.at)
  }
  function get(id: string) {
    if (projects().has(id)) return fail('请回首页打开这个项目')
    const c = one(id), dir = caseDir(id), src = c.source
    safe(runsDir(id))
    safe(join(runsDir(id), 'review.json'))
    const local = (path: string) => {
      if (typeof path !== 'string' || !resolve(dir, path).startsWith(dir + sep)) return fail('文件不在这份记录里，请检查文件位置')
      safe(join(dir, path))
    }
    if (src.kind === 'url') {
      if (!/^https?:\/\//i.test(src.url)) return fail('请检查网址，需以 http:// 或 https:// 开头')
    } else local(src.path)
    if (src.kind === 'brief' && src.reference) local(src.reference)
    if (src.kind === 'image' && src.regions?.some((x) => !idPattern.test(x.id))) return fail('截图里的素材名称有问题，请检查原文件')
    return c
  }
  const run = (id: string, rid: string) => {
    if (typeof rid !== 'string' || !idPattern.test(rid)) return fail('找不到这个方案，请重新选择')
    const r = read(join(runDir(id, rid), 'run.json'), () => loadRun(id, rid))
    if (!r || r.id !== rid || r.case !== id) return fail('找不到这个方案，请重新选择')
    return r
  }
  const runs = (id: string) => dirs(runsDir(id)).filter((rid) => existsSync(safe(join(runDir(id, rid), 'run.json')))).sort().map((rid) => run(id, rid))
  const forget = (id: string) => {
    for (const path of cache.keys()) if (path.startsWith(caseDir(id) + sep) || path.startsWith(runsDir(id) + sep)) cache.delete(path)
  }
  return { safe, read, data, get, records, run, runs, forget }
}

export async function lab(port: number, home?: string): Promise<{ url: string; busy(): string | null; seen(): number; close(): Promise<void> }> {
  const snapshots=new PreviewSnapshots()
  const owner = {}, db = files(), reviews = new Map<string, Awaited<ReturnType<typeof review>>>()
  let busy: string | null = null, job: Promise<void> = Promise.resolve(), closed = false
  const work = <T>(label: string, fn: () => Promise<T>) => {
    if (closed || busy) return fail('正在处理，请稍等')
    snapshots.clear()
    busy = label
    const task = ownAgents(owner, fn).catch((e) => fail(message(e.message))).finally(() => { busy = null })
    // 关闭时只需要等任务结束，避免一直引用上次返回的完整截图。
    job = task.then(() => {}, () => {})
    return task
  }
  const stop = () => { if (busy) { busy = '正在停止'; stopAgents(owner) } }
  const agent = (a: unknown) => AGENTS.find((x) => x === a && installed(x)) ?? fail('请先选择这台电脑上已安装的 AI')
  const meta = (id: string) => db.safe(join(caseDir(id), 'lab.json'))
  const designFile = (id: string) => db.safe(join(caseDir(id), 'DESIGN.md'))
  const designState = (id: string) => {
    const path = designFile(id)
    return db.read(path, () => {
      const text = readFileSync(path, 'utf8')
      const issues = text.length <= 50000 && /^---[ \t]*\r?\n/.test(text) ? lintDesign(text) : []
      return { text, sha: text ? sha256(text) : null, issues }
    }) ?? { text: '', sha: null, issues: [] }
  }
  function checkDesign(id: string, expected: unknown) {
    const current = designState(id)
    if (current.sha !== expected) fail('设计规范已更新，请核对当前版本后再操作')
    return current.text
  }
  const nowFile = (id: string) => db.safe(join(caseDir(id), 'now.png'))
  const details = (id: string) => db.data<{ accepted?: string; hints?: string[] }>(meta(id)) ?? {}
  const ready = (c: Case) => ['url', 'html'].includes(c.source.kind) || existsSync(db.safe(join(caseDir(c.id), 'baseline.html')))
  const retryFile = (r: Run) => db.safe(join(runDir(r.case, r.id), 'retry.json'))
  const combined = (r: Run, retry: Retry) => {
    if (r.status === 'failed') writeJson(retryFile(r), retry)
    return { run: r.id }
  }
  const reports = (id:string,run?:string) => {
    const dir=readingDir(id,run), reading=db.data<ReadingReport>(join(dir,'report.json'))
    return reading ? {reading, history:readingHistory(dir,file=>db.data<ReadingReport>(file))} : {}
  }
  const scanFile = (id: string, run?: string) => db.safe(join(fitDir(id, run), 'scan.json'))
  const fits = (id: string, r?: Run) => {
    const dir = db.safe(fitDir(id, r?.id))
    return existsSync(dir) ? readdirSync(dir).filter((k) => /^\d+x\d+(-dark)?$/.test(k)).flatMap((key) => {
      const result = savedFit(join(dir, key), db.data)
      if (!result) return []
      const f = result.findings
      const names = !r || r.kind === 'design' ? ['after.png'] : ['before.png', 'after.png']
      const shots = result.shot && !f.some(x => x.rule === 'unstable_page') && names.every(name => existsSync(db.safe(join(dir, key, name))))
      const fix = shots && !!r?.changes.length && f.some(trimmable) && !f.some((x) => x.rule === 'too-wide')
      const old = !r && 'delta' in result && result.delta
      const delta = old ? { text:comparisonText(old), examples:comparisonExamples(old), checkedAt:old.checkedAt, source:old.source,
        shot:old.shot && existsSync(db.safe(join(dir,key,'before.png'))), reason:old.reason,
        added:old.added.count, kept:old.kept.count, absent:old.absent.count } : undefined
      return [{ key, ...(result.screen && result.screen>1?{screen:result.screen}:{}), verdict:fitVerdict(f, !r), findings:findings(f), shots, fix, checkedAt:result.checkedAt,
        designAudit: r && 'designAudit' in result ? result.designAudit : undefined, delta }]
    }) : []
  }
  const runChecks = (r:Run) => {
    const layouts=fits(r.case,r), saved=reports(r.case,r.id)
    const designAudit=withGapAlerts(r.designAudit,layouts.filter(x=>x.shots),
      [saved.reading,...(saved.history ?? []).map(x=>x.report)])
    return {fits:layouts,...saved,designAudit}
  }
  const view = (id: string) => {
    const c = db.get(id), src = c.source, dir = caseDir(id), { accepted, hints } = details(id)
    const list = db.runs(id).filter((r) => !r.replaced), dirs = directions(c), basis=variantBasis()
    return {
      id, title: c.title, kind: src.kind, viewport: c.viewport, dark: c.colorScheme === 'dark', private: dir === join(ROOT, 'private', id),
      now: existsSync(nowFile(id)), ...reports(id), ready: ready(c), accepted, hints, directions: dirs, url: src.kind === 'url' ? src.url : undefined,
      fits: fits(id), fitNote: db.data<string>(scanFile(id)),
      locked: c.locked, hide: c.hide ?? [], rewrite: src.kind !== 'url' && !list.some((r) => r.kind === 'tune' && r.status !== 'failed'),
      design: src.kind === 'brief' ? designState(id) : undefined,
      brief: src.kind === 'brief' ? db.read(join(dir, src.path), () => readFileSync(join(dir, src.path), 'utf8')) : undefined,
      reference: src.kind === 'image' || src.kind === 'brief' && !!src.reference,
      runs: list.map((r, i) => ({
        id: r.id, basis:basis(r), kind: r.kind, mode: r.mode, status: r.status, designSha: r.designSha, designRepair: r.designRepair, screen: r.screen ?? 1, parent: r.parent,
        name: `方案 ${i + 1} · ` + (r.designRepair ? '规范修正' : r.kind === 'design' ? r.direction || '初稿' : r.kind === 'rebuild' ? '还原' : r.kind === 'merge' ? '组合' : dirs.find((x) => x.id === r.direction)?.title ?? '微调') + (r.mode === 'html' ? r.generator === 'openui' ? ' · OpenUI' : ' · 整页重写' : ''),
        retry: r.status === 'failed' && (r.kind !== 'merge' || existsSync(retryFile(r))),
        before: r.status !== 'failed' && existsSync(db.safe(join(runDir(id, r.id), 'before.png'))),
        error: r.status === 'failed' ? message(r.error?.message ?? '没有得到结果，请点重试') : undefined, findings: findings(r.findings), ...runChecks(r), fitNote: db.data<string>(scanFile(id, r.id)),
        changes: r.changes.map((_,i)=>displayRunChange(r,i)),
      }))
    }
  }

  const repairSource = (b: any) => {
    const c = db.get(b.id), r = db.run(c.id,b.run)
    if (c.source.kind !== 'brief') return fail('请选择从需求设计的方案')
    db.safe(join(caseDir(c.id),'baseline.html'))
    const {designAudit,fits:sizes}=runChecks(r)
    return {r:{...r,designAudit},sizes,spec:checkDesign(c.id,r.designSha)}
  }
  const actions = {
    stop,
    create: (b: any) => work('正在保存页面', () => temporary(async (dir) => {
      const scale = b.scale ?? 2
      if (typeof scale !== 'number' || !(scale > 0 && scale <= 4)) return fail('画面倍率要大于 0，最多 4 倍')
      size(b.size, scale)
      const platform = b.platform ?? 'web'
      if (!['web', 'android', 'ios'].includes(platform)) return fail('请选择网页、安卓或 iOS')
      if (b.fetch === true && b.kind !== 'html') return fail('请先上传保存的网页，再勾选补取图片和字体')
      const { lock, hide, waitFor } = await rules(b)
      if (waitFor && b.kind !== 'url') return fail('请先选网址，再填写要等的元素')
      const opts: Parameters<typeof create>[1] = { title: title(b.title), size: b.size, scale: String(scale), platform, origin: 'device', private: true, dark: b.dark === true, lock, hide, fetch: b.fetch === true }
      switch (b.kind) {
        case 'html': opts.html = savedPage(dir, b); break
        case 'image': opts.image = upload(dir, 'image', b.file, 'image'); break
        case 'brief':
          if (b.design !== undefined) opts.design = designInput(b.design)
          opts.brief = join(dir, 'brief.md')
          writeFileSync(opts.brief, text(b.brief, 50000, '需求') || fail('请写一下想做什么页面'))
          if (b.reference) opts.reference = upload(dir, 'reference', b.reference, 'image')
          break
        case 'url': {
          const address = text(b.url, 4096, '网址')
          if (!/^https?:\/\//i.test(address) || !URL.canParse(address)) return fail('请填写以 http:// 或 https:// 开头的完整网址')
          opts.url = address; opts.freeze = b.freeze === true; opts['wait-for'] = waitFor; break
        }
        default: return fail('请先选择页面来源')
      }
      db.safe(join(ROOT, 'private'))
      db.safe(join(ROOT, 'cases'))
      db.safe(join(ROOT, 'runs'))
      let id: string
      do { id = 'page-' + randomBytes(8).toString('hex') } while (existsSync(caseDir(id)) || existsSync(runsDir(id)))
      const hints: string[] = []
      try {
        await create(id, opts, (s) => {
          if (s.startsWith('  ? ') || s.includes('\n  ? ')) hints.push(...s.split('  ? ').slice(1).map((x) => message(x.trim())))
          if (s.startsWith('只复制了')) hints.push('只保存了网页文件。若缺少图片或样式，请改用单个网页快照上传')
        })
        writeJson(meta(id), { hints })
        // 和优化项目时一样，允许为了留白和主次挪动位置。
        saveCase({ ...loadCase(id), check: { maxShift: 1e6, maxHeightChange: 1200 } })
        // 先拍下现在的样子，让人确认导入对了。拍不到也能继续。
        if (b.kind === 'html' || b.kind === 'url') await snapshot(id).then(({ png }) => writeFileSync(nowFile(id), png), () => {})
      } catch (e) { rmSync(join(ROOT, 'private', id), { recursive: true, force: true }); throw e }
      return { id }
    })),
    saveDesign: (b: any) => work('正在保存设计规范', async () => {
      const c = db.get(b.id)
      if (c.source.kind !== 'brief' || caseDir(c.id) !== join(ROOT, 'private', c.id)) return fail('只能修改本机私有需求的设计规范')
      const spec = designInput(b.design), path = designFile(c.id)
      checkDesign(c.id, b.designSha)
      if (spec) {
        const tmp = path + '.' + randomBytes(8).toString('hex') + '.tmp'
        writeFileSync(tmp, spec, { flag: 'wx' })
        try { renameSync(tmp, path) } finally { rmSync(tmp, { force: true }) }
      } else rmSync(path, { force: true })
      return designState(c.id)
    }),
    rename: (b: any) => work('正在改名', async () => {
      const c = db.get(b.id)
      saveCase({ ...c, title: title(b.title) })
    }),
    rules: (b: any) => work('正在保存选项', async () => {
      const c = db.get(b.id), { lock, hide } = await rules({ lock: b.lock ?? b.locked ?? c.locked, hide: b.hide ?? c.hide })
      saveCase({ ...c, locked: lock, hide })
      db.forget(c.id)
    }),
    delete: (b: any) => work('正在删除', async () => {
      const { id } = db.get(b.id)
      if (caseDir(id) !== join(ROOT, 'private', id) || b.confirm !== true) return fail('请确认要删除的是自己保存的记录')
      reviews.get(id)?.close(); reviews.delete(id); db.forget(id)
      rmSync(caseDir(id), { recursive: true }); rmSync(runsDir(id), { recursive: true, force: true })
    }),
    importCheck(b: any) {
      checkRecordSize(b.against)
      if (typeof b.html!=='string' || !b.html.trim()) return fail('请选择改前 HTML 文件')
      const allow=values(lines(b.allow ?? [], '允许变化的部分'))
      return {recheck:verifiedRecord(b.against,b.html,allow)}
    },
    compare: (input: any) => work('正在比较', () => temporary(async (dir) => {
      const b=input.example===true?checkoutExample(input.against):input
      const before = comparison(dir, 'before', b.before, b.beforeAssets), after = comparison(dir, 'after', b.after, b.afterAssets)
      if (extname(before) !== extname(after)) return fail('请选两张 PNG 图、两个 HTML 文件，或两组界面文件和截图')
      const embed=b.embedRecheck===true
      if (embed && (b.visual!==true || !before.endsWith('.html'))) return fail('只有比较两个 HTML 并显示带图对照时才能附带复查记录')
      const scan=b.breakpoints===true, repeat=b.against!==undefined
      if (repeat) {
        if (b.sizes!==undefined || b.size!==undefined || scan) return fail('请使用上次比较的完整尺寸记录复查')
        checkRecordSize(b.against)
      }
      const widths=repeat?[]:b.sizes===undefined?[b.size]:b.sizes
      if (!Array.isArray(widths) || (!widths.length && !scan && !repeat) || widths.length>4) return fail('请选一到四个尺寸，或勾选布局切换检查')
      const sizes=[...new Set(widths.map(x=>{size(x);return x as string}))]
      const allow = lines(b.allow ?? [], '允许变化的部分')
      if (before.endsWith('.html')) await selectors(allow)
      if (before.endsWith('.png') && allow.length) return fail('只有截图时无法指定范围，请清空“允许变化的部分”或换成网页文件')
      const progress=(label:string)=>{
        if (busy === '正在停止' || closed) throw new Error('已停止')
        busy=label
      }
      const options={colorScheme:b.dark===true?'dark' as const:undefined,tabs:b.tabs,previews:b.previews===true,visual:b.visual===true,showFields:b.showFields===true}
      const verdict={pass:'通过',fail:'不通过',manual:'需要人看'}
      const describe=(r:Report)=>({colorScheme:r.colorScheme,keyboard:r.keyboard,verdict:verdict[r.verdict],findings:findings(r.visual?.findings ?? r.findings)})
      if (repeat || scan || sizes.length>1 || b.bothSchemes===true) {
        const result=await compareSizes(before,after,values(allow),sizes,{...options,bothSchemes:b.bothSchemes===true,against:b.against,breakpoints:scan,progress})
        progress('正在整理比较结果')
        const {summary,selected,results,groups,delta}=comparisonView(result)
        return {summary,selected,groups,checklist:comparisonChecklist(result),colorScheme:result.colorScheme,verdict:verdict[result.verdict],note:result.note,
          recheck:result.recheck,delta,
          results:results.map(r=>({size:r.size,caption:r.caption,...describe(r),
            review:r.review && {added:findings(r.review.added),kept:findings(r.review.kept)}})),visual:options.visual?visualReport(result,embed):undefined}
      }
      let furthest=0
      const result=await compareFiles(before,after,values(allow),sizes[0]!,{...options,onStep(step){
        furthest=Math.max(furthest,step)
        progress('正在比较键盘路径，Tab 第 '+furthest+' 步')
      }})
      progress('正在整理比较结果')
      return {...describe(result),checklist:comparisonChecklist(result),recheck:result.recheck,visual:result.visual && visualReport(result,embed)}
    })),
    previewAll: (b:any)=>{
      if (closed || busy) return fail('正在处理，请稍等')
      const source=()=>{
        const {r,spec,sizes}=repairSource(b)
        return {parent:r,spec,sizes}
      }
      return new JsonStream(previewAll(source,b.picks,b.sizes,()=>closed || !!busy,message,b.capture===true?snapshots:undefined,b.probe===true,b.probeIndices))
    },
    previewDesign: async (b: any) => {
      if (closed || busy) return fail('正在处理，请稍等')
      const {r,spec} = repairSource(b)
      try { return await previewDesign(r,spec,b.picks,()=>closed || !!busy,b.size,b.mode,snapshots,b.snapshot,b.trial) }
      catch (e) { return fail(message((e as Error).message)) }
    },
    repairDesign: (b: any) => work('正在修正设计偏差', async () => {
      const {r,spec} = repairSource(b)
      const fixed = await repairDesign(r,spec,b.picks,() => busy === '正在停止' || closed)
      return { run:fixed.id }
    }),
    accept: (b: any) => work('正在确认', async () => {
      const c = db.get(b.id), r = db.run(c.id, b.run)
      if (r.status !== 'candidate' || !(c.source.kind === 'brief' && r.kind === 'design' || c.source.kind === 'image' && r.kind === 'rebuild')) return fail('请选择通过检查的初稿或还原结果')
      db.safe(join(runDir(c.id, r.id), 'candidate.html'))
      db.safe(join(caseDir(c.id), 'baseline.html'))
      db.safe(meta(c.id))
      accept(c.id, r.id); writeJson(meta(c.id), { ...details(c.id), accepted: r.id })
    }),
    merge: (b: any) => work('正在组合改动', async () => {
      const { id } = db.get(b.id)
      if (!Array.isArray(b.picks) || !b.picks.length) return fail('请先勾选要保留的改动')
      const picks = b.picks.map((p: any) => {
        const r = db.run(id, p?.run)
        if (r.status !== 'candidate' || !Array.isArray(p.indexes) || !p.indexes.length || p.indexes.some((n: number) => !Number.isInteger(n) || n < 0 || n >= r.changes.length)) return fail('请选择通过检查的改动')
        return { run: r.id, indexes: p.indexes }
      })
      return combined(await merge(id, picks), { picks })
    }),
    reading: (b: any) => work('正在检查阅读设置', async () => {
      const c = db.get(b.id), r = b.run === undefined ? undefined : db.run(c.id, b.run)
      if (r) db.safe(join(runDir(c.id, r.id), 'candidate.html'))
      db.safe(join(caseDir(c.id), 'baseline.html'))
      for (const file of readingFiles) db.safe(join(readingDir(c.id, r?.id), file))
      const viewport = b.size === undefined ? undefined : size(b.size, c.viewport.scale)
      if (b.dark !== undefined && typeof b.dark !== 'boolean') return fail('请选择浅色或深色')
      if (b.screen!==undefined) {
        const {reading:latest,history}=reports(c.id,r?.id)
        const saved=[latest,...(history ?? []).map(x=>x.report)]
        if (!saved.some(x=>x && x.screen===b.screen && x.width===viewport?.width && x.height===viewport.height && x.dark===b.dark))
          return fail('阅读检查设置已变化，请重新选择')
      }
      const batch = readingBatch(c.id, r?.id, { size: viewport, dark:b.dark, screen:b.screen, scheme:b.scheme, progress: label => {
        if (busy === '正在停止' || closed) throw new Error('已停止')
        busy = label
      } })
      try {
        await batch.check()
      } catch (e) {
        if (!batch.reports.length || busy === '正在停止' || closed) throw e
        return {partial:message((e as Error).message)}
      }
    }),
    fillVariants: (b:any) => work('正在补齐检查',async()=>{
      const page=view(b.id)
      const plan=variantPlan(page.runs,page.design?.sha,b)
      db.safe(join(caseDir(page.id),'baseline.html'))
      await fillVariantChecks(page.id,plan,label=>{
        if (busy==='正在停止' || closed) throw new Error('已停止')
        busy=label
      })
    }),
    repeatFit: (b: any) => work('正在检查尺寸', async () => {
      const c = db.get(b.id), source = db.get(b.against)
      if (b.run !== undefined || !Number.isSafeInteger(b.checkedAt) || !['html','url'].includes(source.source.kind)) return fail('请重新选择对照记录')
      await repeatFit(c.id, source.id, (done,total) => {
        if (busy === '正在停止' || closed) throw new Error('已停止')
        busy = `正在检查尺寸，已完成 ${done}/${total}`
      }, b.checkedAt)
    }),
    fit: (b: any) => work('正在检查尺寸', async () => {
      const c = db.get(b.id), r = b.run === undefined ? undefined : db.run(c.id, b.run)
      if (r && (r.status === 'failed' || (!r.changes.length && r.kind !== 'design' && r.mode !== 'html'))) return fail('请选择整页方案或有改动的方案')
      if (r && r.kind !== 'design' && (c.source.kind === 'brief' || c.source.kind === 'image')) db.safe(join(caseDir(c.id),'baseline.html'))
      const scan = b.breakpoints === true
      if (!Array.isArray(b.sizes) || (!b.sizes.length && !scan) || b.sizes.length > 4) return fail('请选一到四个尺寸，或勾选布局切换检查')
      const requested = [...new Set<unknown>(b.sizes)].map((s) => size(s, c.viewport.scale))
      const scheme = b.dark === true ? 'dark' : c.colorScheme
      const { sizes, note } = await planFit(c.id, r?.id, requested, scan, scheme)
      await fit(c.id, r?.id, sizes, scheme, (done, total) => {
        if (busy === '正在停止' || closed) throw new Error('已停止')
        busy = `正在检查尺寸，已完成 ${done}/${total}`
      }, note)
    }),
    fitFix: (b: any) => work('正在去掉有问题的改动', async () => {
      const c = db.get(b.id), r = db.run(c.id, b.run)
      const dark = b.dark === true || c.colorScheme === 'dark'
      const sizes = fits(c.id, r).filter((x) => x.fix && x.key.endsWith('-dark') === dark).map((x) => size(x.key.replace(/-dark$/, ''), c.viewport.scale))
      if (!sizes.length) return fail('请先换尺寸检查，发现问题后再试')
      return combined(await fitFix(c.id, r.id, sizes, dark ? 'dark' : undefined), { fix: r.id, dark })
    }),
    copy: (b: any) => {
      const c = db.get(b.id), r = db.run(c.id, b.run)
      if (r.status === 'failed') return fail('请选择有结果的方案')
      if (b.kind === 'changes') return { text: changelog(c, r, loadReview(c.id).scores[r.id]) }
      if (b.kind !== 'css' || !r.changes.length) return fail('这版没有可复制的样式改动')
      const comment = r.changes.some((x) => x.strong) ? `/* ${BOOST} 用来压过页面自带的 !important。直接改源码时，改掉原来那条规则即可，不需要它。 */\n` : ''
      return { text: comment + toCss(r.changes) + '\n' }
    },
    report: (b: any) => work('正在保存检查报告', async () => {
      const c = db.get(b.id), r = b.run === undefined ? undefined : db.run(c.id, b.run)
      const path = saveReport(c, r, b.images === true, {changes:b.changes === true, readings:b.readings === true})
      if (process.platform === 'darwin') spawn('open', ['-R', path], { stdio: 'ignore' }).on('error', () => {})
      return { path }
    }),
    export: (b: any) => work('正在导出', async () => {
      const { id } = db.get(b.id), r = db.run(id, b.run), dir = runDir(id, r.id)
      if (r.status === 'failed') return fail('请选择有结果的方案')
      for (const f of ['before.png', 'after.png', 'diff.png', 'candidate.html', 'export/changes.md', 'export/changes.css', 'export/changes.json', 'export/after.png', 'export/before.png', 'export/diff.png', 'export/candidate.html']) db.safe(join(dir, f))
      const path = exportRun(id, r.id)
      if (process.platform === 'darwin') spawn('open', ['-R', path], { stdio: 'ignore' }).on('error', () => {})
      return { path }
    }),
    review: (b: any) => work('正在打开盲评', async () => {
      const { id } = db.get(b.id)
      db.runs(id)
      if (!reviews.has(id)) reviews.set(id, await review(id, 0))
      return { url: reviews.get(id)!.url }
    }),
  }
  const generate = (kind: 'rebuild' | 'design' | 'tune', b: any, retry?: Run) => work({ rebuild: '正在还原页面', design: '正在出初稿', tune: '正在微调' }[kind], async () => {
    const c = db.get(b.id), id = c.id, a = agent(b.agent), notes = text(b.notes ?? '', 5000, '修改要求')
    const made: string[] = []
    const save = (r: Run) => { made.push(r.id) }
    if (kind === 'rebuild') {
      if (c.source.kind !== 'image') return fail('请选择一张截图')
      db.safe(join(caseDir(id), 'assets'))
      for (const region of c.source.regions ?? []) db.safe(join(caseDir(id), 'assets', region.id + '.png'))
      save(await rebuild(id, { agent: a, notes }))
    } else if (kind === 'design') {
      if (c.source.kind !== 'brief') return fail('请选择一份需求')
      const concepts = b.concepts ?? []
      if (!Array.isArray(concepts) || concepts.length > 3) return fail('最多写三个想法')
      const ideas = concepts.map((v) => text(v, 1000, '设计想法')).filter(Boolean)
      // 一次请求下的多版方案共用刚刚核对过的内容，避免文件中途变化。
      const spec = b.designSha === undefined ? undefined : checkDesign(id, b.designSha)
      for (const r of await Promise.all((ideas.length ? ideas : [undefined]).map((concept) => design(id, { agent: a, notes, concept, design: spec })))) save(r)
    } else {
      if (!ready(c)) return fail('请先确认一版可编辑页面')
      const parent = b.parent === undefined ? undefined : db.run(id, b.parent)
      if (parent && (!parent.changes.length || parent.status === 'failed')) return fail('请选一版有改动的方案')
      const screen = b.screen ?? parent?.screen ?? c.screen ?? 1
      if (!Number.isSafeInteger(screen) || screen < 1 || screen > 10000) return fail('请填写第几屏，从 1 开始')
      const dirs = b.directions
      const available = directions(c)
      if (!Array.isArray(dirs) || !dirs.length || dirs.some((d) => !available.some((x) => x.id === d))) return fail('请至少选一个微调方向')
      const model = modelOf(b.model), range = lines(b.scope ?? '', '只改这个局部', 1), scope = range[0]?.value
      if (scope && !parent) return fail('请先选一版有改动的方案，再点“在这一版上继续改”')
      const mode = b.mode ?? 'patch'
      if (mode !== 'patch' && mode !== 'html') return fail('请重新选择微调方式')
      if (mode === 'html' && (c.source.kind === 'url' || parent || screen !== 1 || !retry && db.runs(id).some((r) => r.kind === 'tune' && r.status !== 'failed'))) return fail('整页重写只用于静态网页第一次微调的第 1 屏，请取消勾选后再试')
      const via = b.via ?? 'direct'
      if (via !== 'direct' && (via !== 'direct,openui' || mode !== 'html')) return fail('请先选择整页重写，再勾选同时用 OpenUI 出一版')
      await selectors(range)
      const spec = c.source.kind === 'brief' && b.designSha !== undefined ? checkDesign(id, b.designSha) : undefined
      const ways: ('direct' | 'openui')[] = via === 'direct,openui' ? ['direct', 'openui'] : [retry?.generator ?? 'direct']
      const jobs = [...new Set<string>(dirs)].flatMap((direction) => {
        const pairId = ways.length > 1 ? randomBytes(4).toString('hex') : retry?.pairId
        return ways.map((via) => tune(id, { agent: a, direction, notes, screen, parent: parent?.id, scope, model, mode, via, pairId, design: spec }))
      })
      const results = await Promise.all(jobs)
      for (const r of results) {
        if (r.status === 'failed') writeJson(retryFile(r), { model })
        save(r)
      }
      return { made, success: results.every((r) => r.status === 'candidate') }
    }
    return { made }
  })
  // 出稿要几分钟，浏览器等不了那么久。先答复一个号码，网页凭它继续等结果。
  const waiting = new Map<number, Promise<unknown>>()
  let ticket = 0
  const soon = async (n:number) => {
    let timer:NodeJS.Timeout | undefined
    try {
      const value = await Promise.race([waiting.get(n),new Promise(resolve=>{timer=setTimeout(()=>resolve({later:n}),30_000)})])
      // 带图报告可能很大，返回后无需再为轮询保留这份副本。
      if (value && typeof value==='object' && 'visual' in value && value.visual) waiting.delete(n)
      return value
    } finally { clearTimeout(timer) }
  }
  const later = (f: (b: any) => unknown) => async (b: any) => {
    const n = ++ticket, task = (async () => f(b))()
    waiting.set(n, task)
    // 结果留一会儿给网页来取。
    task.catch(() => {}).finally(() => setTimeout(() => waiting.delete(n), 120_000).unref())
    return soon(n)
  }
  const server = await serve({
    port, limit: 64e6, page: inspectionPage('lab').replace('/* asset extensions */',JSON.stringify(assetExtensions))
      .replace('/* readComparisonFile */',()=>readComparisonFile.toString()),
    actions: Object.fromEntries(Object.entries({
      ...actions,
      design: (b: any) => generate('design', b), rebuild: (b: any) => generate('rebuild', b), tune: (b: any) => generate('tune', b),
      retry(b: any) {
        const c = db.get(b.id), r = db.run(c.id, b.run)
        if (r.status !== 'failed') return fail('请选择失败的方案')
        if (r.kind === 'merge') {
          const retry = db.data<Retry>(retryFile(r))
          if (!retry) return fail('请重新勾选改动，再点组合')
          return 'fix' in retry ? actions.fitFix({ id: c.id, run: retry.fix, dark: retry.dark }) : actions.merge({ id: c.id, picks: retry.picks })
        }
        const model = r.kind === 'tune' ? db.data<{ model?: string }>(retryFile(r))?.model : undefined
        return generate(r.kind, { id: c.id, agent: b.agent, designSha: b.designSha, notes: r.notes, concepts: [r.direction ?? ''], directions: [r.direction], screen: r.screen, parent: r.parent, scope: r.scope, mode: r.mode, model }, r)
      },
    }).map(([k, f]) => [k, k === 'previewDesign' || k === 'previewAll' ? f : later(f)])),
    async get(url, res) {
      const q = url.searchParams, id = q.get('id')
      if (url.pathname === '/api/state') {
        const selected = id === null ? null : view(id)
        json(res, 200, { home, busy, last: db.data<{ agent?: string }>(join(ROOT, 'projects', 'home.json'))?.agent, agents: AGENTS.map((id) => ({ id, ok: installed(id) })), records: db.records(), selected })
        return true
      }
      if (url.pathname === '/api/result') {
        const n = Number(q.get('n'))
        if (!waiting.has(n)) return fail('没等到结果，请刷新页面看看')
        json(res, 200, await soon(n) ?? {})
        return true
      }
      if (url.pathname === '/api/script') { json(res, 200, { text: saveScript }); return true }
      if (url.pathname === '/api/fit-batch') {
        const c = db.get(id!)
        const { latest, rows, dark } = lastBatch(c.id)
        json(res, 200, { checkedAt:latest, sizes:rows.map(x => x.size), dark })
        return true
      }
      if (url.pathname === '/api/elements' || url.pathname === '/api/positions' || url.pathname === '/api/themeChange') {
        const c = db.get(id!), r = db.run(c.id, q.get('run')!)
        if (!r.changes.length || r.status === 'failed') return fail('请先选一版有改动的方案')
        if (url.pathname === '/api/positions' || url.pathname === '/api/themeChange') {
          const size = q.get('size')
          if (size !== null && !fits(c.id, r).some(f => f.key === size && f.shots)) return fail('没有这个尺寸的截图')
          json(res, 200, url.pathname === '/api/themeChange' ? themeChange(r,q) : positions(r, q.get('change'), size))
        } else json(res, 200, db.data(join(runDir(c.id, r.id), 'elements.json')) ?? [])
        return true
      }
      if (url.pathname !== '/img') return false
      const c = db.get(id!), kind = q.get('kind'), key = q.get('size')
      let file: string
      if (kind === 'reading' && key === null) {
        const run = q.has('run') ? db.run(c.id, q.get('run')!).id : undefined
        file=readingEvidence(readingDir(c.id,run),q.get('mode'),q.get('record'),q.get('t'))
      } else if ((kind === 'original' || kind === 'previous') && !q.has('run') && key !== null) {
        const row = fits(c.id).find(f => f.key === key)
        if (!(kind === 'original' ? row?.shots : row?.delta?.shot)) return fail('没有这个尺寸的截图')
        file = join(fitDir(c.id), key, kind === 'original' ? 'after.png' : 'before.png')
      } else if (kind === 'reference' && !q.has('run') && !q.has('size')) {
        const path = c.source.kind === 'image' ? c.source.path : c.source.kind === 'brief' ? c.source.reference : undefined
        if (!path || !/\.(png|jpe?g)$/i.test(path)) return fail('没有这张图')
        file = join(caseDir(c.id), path)
      } else if (kind === 'now' && !q.has('run') && !q.has('size')) file = nowFile(c.id)
      else {
        const r = db.run(c.id, q.get('run')!)
        if (r.status === 'failed' || kind !== 'before' && kind !== 'after') return fail('没有这张图')
        if (key !== null && !fits(c.id, r).some((f) => f.key === key && f.shots)) return fail('没有这个尺寸的截图')
        file = join(runDir(c.id, r.id), key ? join('fit', key) : '', kind + '.png')
      }
      image(res, db.safe(file))
      return true
    },
  })
  return {
    url: server.url, busy: () => busy, seen: server.seen,
    async close() {
      snapshots.clear()
      closed = true; server.close(); stop()
      await job
      for (const r of reviews.values()) r.close()
      reviews.clear()
    },
  }
}
