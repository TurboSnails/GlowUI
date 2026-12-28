// 把通过的设计稿改进用户项目的源码。全程在一份独立副本（git worktree）里进行，
// 核对一致后提交到新分支；用户自己的工作目录和当前分支不会被碰到。
import { execFile, spawnSync } from 'node:child_process'
import { constants, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, relative } from 'node:path'
import { promisify } from 'node:util'
import { runAgent } from './agents.ts'
import { freePort, startDev, type Running } from './devserver.ts'
import { applyPrompt } from './generate.ts'
import { motionFindings } from './motion.ts'
import { imageNameFindings } from './image-names.ts'
import { semanticFindings } from './controls.ts'
import { pointerFindings } from './pointer.ts'
import { auditFindings } from './audit.ts'
import { linkFindings } from './link-comparison.ts'
import { fieldFindings } from './form-comparison.ts'
import { damaged } from './check.ts'
import { loadReading, readingDir, readingEvidence, readingHistory, readingImage, readingKey, readingModes, type ReadingReport } from './reading.ts'
import { compareReading, type Recheck } from './recheck.ts'
import { appliedReading, compareWith, diffPng, glance, neighbours, target } from './pipeline.ts'
import { designFile, designText, evidenceDir, projectDir, projectSizes, saveProject, stale, type Applied, type AppliedPage, type AppliedSize, type Project } from './project.ts'
import { loadRun, sha256 } from './store.ts'

const run = promisify(execFile)
const git = async (cwd: string, ...args: string[]) => (await run('git', args, { cwd, maxBuffer: 64e6 })).stdout.trimEnd()
const lines = (s: string) => s.split('\n').filter(Boolean)
const PROTECTED = /(^|\/)(package\.json|package-lock\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?|\.env[^/]*|\.git[^/]*|\.npmrc)$|(^|\/)(\.github|\.husky|node_modules)\//

/** 各级 node_modules 的位置，不进入它们内部。 */
function modules(root: string, depth = 4): string[] {
  return readdirSync(root, { withFileTypes: true }).flatMap((d) => {
    const at = join(root, d.name)
    if (d.name === 'node_modules') return [at]
    return d.isDirectory() && !d.name.startsWith('.') && depth > 0 ? modules(at, depth - 1) : []
  })
}
/** macOS 和支持的 Linux 文件系统上是写时复制，几乎不占空间。 */
const clone = (from: string, to: string) => run('cp', process.platform === 'darwin' ? ['-Rc', from, to] : ['-R', '--reflink=auto', from, to])

/** 原来就符合项目 Prettier 排版的文件，改完后照样整理。原来不符合的不动，免得混进无关改动。 */
async function format(tree: string, root: string, files: string[]): Promise<void> {
  let at = root
  while (at !== tree && !existsSync(join(at, 'node_modules/.bin/prettier'))) at = dirname(at)
  const mine = files.filter((f) => existsSync(join(tree, f)))
  const bin = join(at, 'node_modules/.bin/prettier')
  if (!existsSync(bin) || !mine.length) return
  const now = new Map(mine.map((f) => [f, readFileSync(join(tree, f))]))
  const messy = new Set<string>()
  try {
    await git(tree, 'checkout', '-q', 'HEAD', '--', ...mine)
    // 有不符合的文件时退出码是 1，清单在标准输出里；不认识的文件类型跳过。
    const out = await run(bin, ['--ignore-unknown', '--list-different', ...mine], { cwd: tree }).then((r) => r.stdout, (e) => { if (e.code !== 1) throw e; return String(e.stdout) })
    for (const f of lines(out)) messy.add(f)
  } catch { return } finally { for (const [f, text] of now) writeFileSync(join(tree, f), text) }
  const tidy = mine.filter((f) => !messy.has(f))
  if (tidy.length) await run(bin, ['--ignore-unknown', '--log-level=silent', '--write', ...tidy], { cwd: tree }).catch(() => {})
}

export async function gitState(p: Project): Promise<{ top: string; dirty: string[] }> {
  if (!p.root) throw new Error('只给了网址，没有源码可改。请用本地项目文件夹重新开始')
  const top = await git(p.root, 'rev-parse', '--show-toplevel').catch(() => { throw new Error('这个项目还没有用 Git 管理。改源码前需要能随时退回，请先 git init 并提交一次') })
  await git(top, 'rev-parse', 'HEAD').catch(() => { throw new Error('这个项目还没有任何提交，请先提交一次') })
  // 项目页会在合并期间继续轮询。状态查询不应为刷新 stat 缓存而抢占 index.lock。
  return { top, dirty: lines(await git(top, '--no-optional-locks', 'status', '--porcelain')).map((l) => l.slice(3)) }
}

/** 这次改动的代码差异，给用户在网页里看。 */
export async function patchText(p: Project): Promise<string> {
  if (!p.applied) throw new Error('还没有改到项目里')
  return git((await gitState(p)).top, 'show', '--format=', p.applied.commit)
}

/** 只合并用户看过的那次提交，分支可能已经被改过。 */
export async function mergeApplied(p: Project): Promise<void> {
  if (!p.applied) throw new Error('还没有改到项目里')
  if (stale(p)) throw new Error('设计已经变了，请重新改到项目里')
  const { top } = await gitState(p), into = await git(top, 'branch', '--show-current')
  if (!into) throw new Error('项目当前不在任何分支上，请先切换到要合并到的分支')
  if (into === p.applied.branch) throw new Error(`项目当前就在 ${into} 上，不需要合并`)
  // 用户自己正在合并时不插手，否则失败后的退回会把他的进度也取消。
  const merging = () => git(top, 'rev-parse', '-q', '--verify', 'MERGE_HEAD').catch(() => '')
  if (await merging()) throw new Error('项目里有一次没做完的合并，请先处理完')
  const commit = await git(top, 'rev-parse', '--verify', '--end-of-options', p.applied.commit + '^{commit}').catch(() => { throw new Error('找不到上次改好的提交，请重新改到项目里') })
  try { await git(top, 'merge', '--no-ff', '-m', `合并 ${p.applied.branch}`, commit) } catch (e) {
    if (await merging() === commit) await git(top, 'merge', '--abort').catch(() => {})
    const why = e as { stdout?: string; stderr?: string }
    throw new Error(`没能合并到 ${into}，项目保持原样。原因：${`${why.stderr ?? ''}\n${why.stdout ?? ''}`.trim().slice(0, 600)}`)
  }
  p.applied.merged = { into, commit: await git(top, 'rev-parse', '--short', 'HEAD') }
  saveProject(p)
}

// 只从同一组、同一次设计稿检查取图。后续重查同一设置不能换掉本次对照的左图。
function readingProof(source: string, record: string | null, design: ReadingReport, actual: ReadingReport, dir: string, plan?:Recheck) {
  const report = compareReading(design, actual, plan)
  if (!report.design) return report
  const target = join(dir, 'design', readingKey(actual))
  for (const mode of ['normal', ...readingModes]) {
    try {
      const file = readingEvidence(source, mode, record, String(design.checkedAt))
      mkdirSync(target, { recursive: true })
      copyFileSync(file, readingImage(target, mode), constants.COPYFILE_FICLONE)
      report.design.images.push(mode)
    } catch { /* 旧稿缺图或已经更新，仍可核对其他模式。 */ }
  }
  return report
}

export async function apply(p: Project, o: { designMd?: boolean; latestReadingOnly?: boolean; say?: (s: string) => void } = {}): Promise<Applied> {
  const say = o.say ?? (() => {}), { checkedSize } = projectSizes(p)
  const pages = p.pages.map(x => {
    if (!x.approved) throw new Error(`${x.path} 还没有通过`)
    const { changes, fit, recheck } = loadRun(x.case, x.approved)
    const latest = loadReading(x.case, x.approved)
    // 按设计稿检查的先后顺序复查，沿用 saveReading 的归档方式。
    const readings = latest && !o.latestReadingOnly
      ? readingHistory(readingDir(x.case, x.approved)).reverse().map(item => item.report) : []
    if (latest) readings.push(latest)
    return { ...x, approved: x.approved, changes, fit, readings, recheck }
  })
  const { top, dirty } = await gitState(p), holder = realpathSync(mkdtempSync(join(tmpdir(), 'glowui-work-'))), tree = join(holder, 'work'), sub = relative(realpathSync(top), p.root!)
  const root = join(tree, sub)
  const previous = p.applied?.evidence ? evidenceDir(p) : null
  const evidence = mkdtempSync(join(projectDir(p.id), 'applied-'))
  let published = false
  // 中途退出也要把副本收掉，不在用户的仓库里留下登记。
  const sweep = () => { if (!published) rmSync(evidence, { recursive: true, force: true }); rmSync(holder, { recursive: true, force: true }); spawnSync('git', ['worktree', 'prune'], { cwd: top }) }
  process.once('exit', sweep)
  // 用户起的开发服务器还占着原端口时，这里会换一个。
  let server: Running | null = null
  const hidden: string[] = []
  const start = async () => {
    for (const f of hidden) if (existsSync(join(top, f))) { mkdirSync(dirname(join(tree, f)), { recursive: true }); copyFileSync(join(top, f), join(tree, f)) }
    server = await startDev(root, { port: await freePort(p.port), command: p.command })
    return server.url
  }
  const stop = async () => {
    if (!server) return
    await server.stop(); server = null
    for (const f of hidden) rmSync(join(tree, f), { force: true })
    // 有的框架一启动就改 tsconfig 或生成说明文件。退回到模型改完时的样子，不把它们混进提交。
    await git(tree, 'checkout', '-q', '--', '.').catch(() => {})
    await git(tree, 'clean', '-fdq', '-e', 'node_modules')
  }
  try {
    say('正在准备一份独立副本')
    await git(top, 'worktree', 'add', '--detach', tree, 'HEAD')
    for (const m of modules(top)) if (existsSync(dirname(join(tree, relative(top, m))))) await clone(m, join(tree, relative(top, m)))
    // 本地环境变量文件只在启动项目时放进去，模型改代码时不在场。
    hidden.push(...lines(await git(top, 'ls-files', '-o', '-i', '--exclude-standard')).filter((f) => /(^|\/)\.env[^/]*$/.test(f) && !f.includes('node_modules/')))

    say('正在核对副本和设计稿的起点是否一致')
    let url = await start()
    type Goal = Awaited<ReturnType<typeof target>>
    const goals: { main: Goal; sizes: { info: AppliedSize; want?: Goal }[] }[] = []
    for (const x of pages) {
      const g = await target(x.case, url + x.path, x.changes)
      if (g.dead.length > x.changes.length * 0.1) throw new Error(`${x.path} 和出设计稿时不一样，${x.changes.length} 处改动里有 ${g.dead.length} 处对不上（例如 ${g.dead[0]}）。${dirty.length ? `项目有 ${dirty.length} 个文件没提交，副本里只有已提交的内容，请先提交再试` : '可能是代码或数据变了，请重新出一次设计稿'}`)
      // 换尺寸后原本就可能使用另一套样式。和同尺寸的方案比，不套用主尺寸的原值。
      const sizes: (typeof goals)[number]['sizes'] = []
      for (const saved of x.fit ?? []) {
        const size = checkedSize(saved.size)
        const info: AppliedSize = { size: saved.size, preview: saved.findings, pixels: 0, diffs: [], accessibility: [] }
        if (!size || !saved.shot || saved.findings.some(f => f.rule === 'unstable_page' || f.rule === 'too-wide')) {
          sizes.push({ info: { ...info, skipped: '上次未能可靠检查这个尺寸，请重新检查设计稿' } })
          continue
        }
        say(`正在还原 ${x.path} 的 ${saved.size} 设计稿`)
        const want = await target(x.case, url + x.path, x.changes, size)
        if (want.misfit) {
          sizes.push({ info: { ...info, skipped: '改动前的页面在这个尺寸下布局已不完整' } })
          continue
        }
        writeFileSync(join(evidence, `${x.case}.${saved.size}.expected.png`), want.png)
        sizes.push({ info, want })
      }
      // 交付报告使用核对时还原的目标画面，不能从后来重查的方案目录借图。
      writeFileSync(join(evidence,`${x.case}.expected.png`),g.png)
      goals.push({ main: g, sizes })
    }
    // 公共组件会带动其他页面。从导航里找几个没列出的，改之前先留个底。
    const listed = new Set(p.pages.map((x) => x.path)), more = (await neighbours(pages[0]!.case, url + pages[0]!.path).catch(() => [])).filter((x) => !listed.has(x)).slice(0, 6)
    const others = (await Promise.all(more.map(async (path) => ({ path, before: await glance(pages[0]!.case, url + path) })))).filter((x) => x.before && !listed.has(x.before.at.replace(/^https?:\/\/[^/]+/, '')))
    await stop()

    type Compared = AppliedPage & { broken: string[]; repair: string[] }
    let result: Compared[] = [], note = '', files: string[] = [], best = Infinity, bestBroken = Infinity, selected = 0
    const restore = async (before: string) => {
      if (!before) throw new Error('无法恢复上一轮修改，已停止提交')
      await git(tree, 'reset', '--hard', '-q', 'HEAD')
      await git(tree, 'clean', '-fdq', '-e', 'node_modules')
      await git(tree, 'stash', 'apply', '--index', '-q', before)
      files = lines(await git(tree, 'diff', '--cached', '--name-only'))
    }
    for (let round = 1; round <= 3; round++) {
      const before = await git(tree, 'stash', 'create').catch(() => '')
      say(round === 1 ? '正在改源码' : `正在修正和设计稿不一致的地方（第 ${round} 轮）`)
      const res = await runAgent({ agent: p.agent, model: p.model, editIn: tree, timeoutMs: 1_200_000, ...applyPrompt({ pages: pages.map((x) => ({ name: x.path, changes: x.changes })), design: designText(p), ...(round > 1 ? { diffs: result.flatMap((r) => [...r.broken, ...r.repair].map((d) => `${r.path}：${d}`)).slice(0, 60) } : {}) }) })
      writeFileSync(join(projectDir(p.id), `apply.${round}.log`), [`${Math.round(res.durationMs / 1000)} 秒，模型 ${res.model ?? '未确认'}`, res.stdout, res.stderr].join('\n---\n'))
      if (!res.ok) {
        if (!selected || res.failure === 'stopped') throw new Error(`[${res.failure}] ${res.error}`)
        // 失败前可能已经改过文件。最终复查也要跑在已选中的那一版上。
        await restore(before)
        break
      }
      await git(tree, 'add', '-A', '--', '.', ':(exclude,glob)**/node_modules/**')
      files = lines(await git(tree, 'diff', '--cached', '--name-only'))
      const wrong = [...files.filter((f) => PROTECTED.test(f)), ...lines(await git(tree, 'diff', '--cached', '--name-only', '--diff-filter=D'))]
      if (wrong.length) throw new Error(`改动越界，已放弃：动了 ${wrong.slice(0, 5).join('、')}`)
      if (!files.length) throw new Error('模型没有改动任何文件')
      await format(tree, root, lines(await git(tree, 'diff', '--cached', '--name-only', '--diff-filter=M')))
      await git(tree, 'add', '-u')

      say('正在打开改完的页面，和设计稿逐个元素比对')
      const now: typeof result = []
      try {
        url = await start()
        for (const [i, x] of pages.entries()) {
          const goal = goals[i]!, path = url + x.path
          const c = await compareWith(x.case, path, goal.main)
          writeFileSync(join(holder, `${x.case}.${round}.png`), c.png)
          const broken = [...c.broken], repair = [...c.diffs], sizes: AppliedSize[] = []
          for (const { info, want } of goal.sizes) {
            if (!want) { sizes.push(info); continue }
            say(`正在核对 ${x.path} 的 ${info.size} 实际画面`)
            const shot = await compareWith(x.case, path, want).catch(e => { throw new Error(`${info.size}：${e.message}`) })
            writeFileSync(join(holder, `${x.case}.${info.size}.${round}.png`), shot.png)
            sizes.push({ ...info, pixels: shot.pixels, diffs: shot.diffs, accessibility: shot.accessibility })
            broken.push(...shot.broken.map(d => `${info.size}：${d}`))
            repair.push(...shot.diffs.map(d => `${info.size}：${d}`))
          }
          now.push({ path: x.path, broken, repair, diffs: c.diffs, pixels: c.pixels, accessibility: c.accessibility, sizes })
        }
      } catch (e) {
        // 页面没打开不能拿更少的差异条数赢过已核对的版本。
        say('正在确认核对结果')
        now.length = 0
        now.push(...pages.map(x => ({ path: x.path, broken: [`改完后页面打不开：${(e as Error).message.split('\n').slice(0, 6).join(' ')}`], diffs: [], repair: [], pixels: 1 })))
      }
      await stop()
      const failures = now.some(r => !r.sizes) ? Infinity : now.reduce((n, r) => n + r.broken.length, 0)
      const cost = now.reduce((n, r) => n + r.repair.length, 0)
      // 先保证内容和布局完整，再比较外观差异。截图也跟随最终选中的轮次。
      if (selected && (failures > bestBroken || (failures === bestBroken && cost >= best))) {
        await restore(before)
        break
      }
      selected = round; bestBroken = failures; best = cost; result = now; note = res.text.trim().slice(0, 2000)
      if (!failures && !cost) break
    }

    const patch = join(projectDir(p.id), 'applied.patch')
    writeFileSync(patch, await git(tree, 'diff', '--cached', '--binary') + '\n')
    const broken = result.flatMap((r) => r.broken.map((b) => `${r.path}：${b}`))
    const far = result.flatMap(r => [r, ...(r.sizes ?? []).map(s => ({ ...s, path: r.path + ' ' + s.size }))]).filter(r => r.pixels > 0.1 && r.diffs.length)
    if (!broken.length && far.length) throw new Error(`改完的页面和设计稿差得太多，没有提交：${far.map((r) => `${r.path} 有 ${Math.round(r.pixels * 100)}% 的画面不同，例如 ${r.diffs[0]}`).join('；')}。改动留在 ${patch}，可以自己看看，或者再试一次`)
    if (broken.length) throw new Error(`改完后页面有问题，没有提交：${broken.slice(0, 4).join('；')}。改动留在 ${patch}，可以自己看看`)

    for (const [i, x] of pages.entries()) {
      copyFileSync(join(holder, `${x.case}.${selected}.png`), join(evidence, `${x.case}.applied.png`))
      for (const item of result[i]!.sizes ?? []) if (!item.skipped) {
        copyFileSync(join(holder, `${x.case}.${item.size}.${selected}.png`), join(evidence, `${x.case}.${item.size}.actual.png`))
      }
    }
    // 阅读设置和导航里的其他页面只核对最终版本，不因人工确认项追加模型调用。
    const touched: NonNullable<Applied['others']> = []
    if (others.length || pages.some(x => x.readings.length)) try {
      say('正在复查最终版本')
      url = await start()
      for (const [i, x] of pages.entries()) if (x.readings.length) {
        const page = result[i]!, dir = join(evidence, x.case + '.reading'), errors: string[] = []
        for (const [j, settings] of x.readings.entries()) {
          const { width, height, dark, screen } = settings
          const name = `${width}×${height} ${dark ? '深色' : '浅色'} 第 ${screen} 屏`
          const progress = (label: string) => say(`${x.path} · ${j + 1}/${x.readings.length} ${name} · ${label}`)
          let actual: ReadingReport | undefined
          try {
            actual = await appliedReading(x.case, url + x.path, settings, dir, progress, x.recheck)
            const record = j === x.readings.length - 1 ? null : readingKey(settings)
            // saveReading 成功后才将前一组移入历史。失败时仍以最近的成功结果为主。
            if (page.reading) (page.readingHistory ??= []).unshift({key: readingKey(page.reading), report: page.reading})
            page.reading = readingProof(readingDir(x.case, x.approved), record, settings, actual, dir, x.recheck)
          } catch (e) {
            if (actual) page.reading = actual
            progress('正在确认阅读检查结果')
            errors.push(name + ' · ' + ((e as Error).message.split('\n')[0] || '页面未能稳定显示'))
          }
        }
        if (o.latestReadingOnly) page.latestReadingOnly = true
        if (errors.length) page.readingError = errors.join('。')
      }
      if (others.length) say('正在查看没列出的页面有没有受影响')
      for (const x of others) {
        const now = await glance(pages[0]!.case, url + x.path), d = now && diffPng(x.before!.png, now.png)
        if (!now || !d) continue
        // 选项变化、丢失无障碍名称都可能不改变像素。只提示人工核对，不因警告追加模型调用。
        const behavior = [...fieldFindings(x.before!, now, 'project'), ...linkFindings(x.before!,now)].map(f => ({ ...f, level: 'warn' as const }))
        const accessibility = [...behavior, ...motionFindings(now.m,x.before!.m.motion), ...auditFindings(now.audit, x.before!.audit), ...pointerFindings(now.pointer,x.before!.pointer), ...imageNameFindings(x.before!.imageNames,now.imageNames), ...semanticFindings(x.before!.controls,now.controls).map(f=>({...f,level:'warn' as const}))]
        if (d.ratio < 0.001 && !accessibility.length) continue
        const n = touched.push({ path: x.path, broken: damaged(x.before!.m, now.m), pixels: d.ratio, accessibility }) - 1
        writeFileSync(join(evidence, `other-${n}.before.png`), x.before!.png); writeFileSync(join(evidence, `other-${n}.after.png`), now.png)
      }
    } finally { await stop() }

    if (o.designMd && !existsSync(join(root, 'DESIGN.md'))) { copyFileSync(designFile(p), join(root, 'DESIGN.md')); await git(tree, 'add', '--', join(sub, 'DESIGN.md')); files.push(join(sub, 'DESIGN.md')) }
    // 记录最终选中轮次的截图，导出时能发现同名文件被替换。阅读截图沿用各组自己的校验值。
    const imageHashes=Object.fromEntries(readdirSync(evidence).filter(name=>name.endsWith('.png'))
      .map(name=>[name,sha256(readFileSync(join(evidence,name)))]))
    say('正在提交到新分支')
    const taken = lines(await git(top, 'branch', '--list', `glowui/${p.id}*`, '--format=%(refname:short)'))
    let branch = `glowui/${p.id}`
    for (let n = 2; taken.includes(branch); n++) branch = `glowui/${p.id}-${n}`
    await git(tree, 'switch', '-q', '-c', branch)
    try { await git(tree, 'commit', '-q', '-m', `界面优化：${p.pages.map((x) => x.path).join('、')}`, '-m', '按 GlowUI 里审核通过的设计稿修改。') } catch (e) {
      await git(tree, 'switch', '-q', '--detach'); await git(top, 'branch', '-D', branch)
      // 不绕过项目自己的提交检查。
      throw new Error(`代码已改好并核对过，但没能提交（多半是项目的提交检查没通过）：${String((e as { stderr?: string }).stderr || (e as Error).message).trim().slice(-600)}\n改动保存在 ${patch}，可以在项目里用 git apply 取用`)
    }
    p.applied = { branch, imageHashes, viewport:{width:p.viewport.width,height:p.viewport.height,dark:p.colorScheme==='dark'}, evidence: basename(evidence), commit: await git(tree, 'rev-parse', 'HEAD'), approvals: Object.fromEntries(pages.map((x) => [x.case, x.approved])), at: new Date().toISOString(), files, note, pages: result.map(({ broken, repair, ...page }) => page), others: touched, shared: sub ? files.filter((f) => !f.startsWith(sub + '/')) : [] }
    saveProject(p)
    published = true
    if (previous) { try { rmSync(previous, { recursive: true, force: true }) } catch { /* 不影响已保存的新结果。 */ } }
    return p.applied
  } finally {
    await stop().catch(() => {})
    await git(top, 'worktree', 'remove', '--force', tree).catch(() => {})
    process.off('exit', sweep)
    sweep()
  }
}
