// 首页：选项目、选用哪个 AI、接着做以前的。每个项目在自己的地址上打开。
import { execFile } from 'node:child_process'
import { chmodSync, existsSync, globSync, lstatSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join, matchesGlob, relative, sep } from 'node:path'
import { promisify } from 'node:util'
import { AGENTS, BIN, ownAgents, stopAgents } from './agents.ts'
import { withBrowser } from './browser.ts'
import { devCommand, freePort } from './devserver.ts'
import { doctor, installed, tryAgent } from './doctor.ts'
import { createProject, deleteProject, foundFile, isProject, listProjects, loadProject, projectDir, saveProject, shotFile, stale, type Project } from './project.ts'
import { lab } from './lab.ts'
import { image, json, serve } from './serve.ts'
import { ROOT, sha256, writeJson } from './store.ts'
import { studio, type Studio } from './studio.ts'

const run = promisify(execFile)
const SIZES = { desktop: { width: 1440, height: 900 }, tablet: { width: 820, height: 1180 }, phone: { width: 390, height: 844 } }
const PREFS = join(ROOT, 'projects', 'home.json')

function addressOf(value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || value.includes('\0')) throw new Error('请先选一个项目文件夹，或粘贴网页地址')
  const address = value.trim().replace(/^(['"])(.*)\1$/, '$2').replace(/^~(?=\/|$)/, homedir()).replace(/^(?=(localhost|127\.0\.0\.1)(:\d+)?(\/|$))/i, 'http://')
  if (/^https?:\/\//i.test(address)) {
    const url = URL.parse(address)
    if (!url || url.username || url.password) throw new Error('请粘贴完整的网页地址，去掉用户名和密码')
    return url.href
  }
  if (/^\w+:\/\/|^git@/.test(address)) throw new Error('请选本地文件夹，或填写以 http:// 或 https:// 开头的网址')
  try { if (statSync(address).isDirectory()) return realpathSync(address) } catch { /* 路径不存在或没有权限 */ }
  throw new Error('找不到文件夹，请检查路径和访问权限，或重新选择')
}

function modelOf(value: unknown) {
  if (value == null || value === '') return undefined
  if (typeof value !== 'string' || value.length > 200 || /[\x00-\x1f\x7f]/.test(value) || value.trim().startsWith('-')) throw new Error('请检查模型名称，或留空使用默认模型')
  return value.trim() || undefined
}

const frameworks = [
  ['Next.js', 'next'], ['Nuxt', 'nuxt|nuxi'], ['Astro', 'astro'], ['Angular', '@angular/core|ng serve'],
  ['SvelteKit', '@sveltejs/kit'], ['Svelte', 'svelte'], ['Vue', 'vue|vue-cli-service'], ['React', 'react|react-scripts'],
  ['Gatsby', 'gatsby'], ['Docusaurus', '@docusaurus/core|docusaurus'], ['Vite', 'vite'], ['Webpack', 'webpack'], ['Rsbuild', '@rsbuild/core|rsbuild'],
]
function projectInfo(path: string) {
  const file = join(path, 'package.json')
  let pkg, command: string | null = null, message = ''
  try {
    pkg = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {}
    if (!pkg || typeof pkg !== 'object' || Array.isArray(pkg) || Object.values(pkg.scripts ?? {}).some((s) => typeof s !== 'string')) throw new SyntaxError()
    command = devCommand(path, 0)?.replace(/\b0\b/g, '$PORT') ?? null
  } catch (e) {
    message = e instanceof SyntaxError ? '读不懂 package.json，请检查里面的格式' : !existsSync(file) ? '没有找到 package.json 或 index.html，请选网页项目所在的文件夹' : '没有找到启动命令，请选带 dev、start、serve 或 develop 的项目，或先启动项目再粘贴网址'
  }
  const tools = [...Object.keys(pkg?.dependencies ?? {}), ...Object.keys(pkg?.devDependencies ?? {}), ...Object.values(pkg?.scripts ?? {})].join(' ')
  const framework = command ? frameworks.find(([, names]) => new RegExp(`(?:^|\\s)(?:${names})(?=\\s|$)`).test(tools))?.[0] ?? '网页项目' : message ? '' : '静态网页'
  let installed = false, at = path
  for (;;) {
    if (statSync(join(at, 'node_modules'), { throwIfNoEntry: false })?.isDirectory()) { installed = true; break }
    if (existsSync(join(at, '.git')) || dirname(at) === at) break
    at = dirname(at)
  }
  if (command && !installed) message = `还没安装依赖，请在项目里运行 ${command.split(' ')[0]} install，再重新检查`
  return { path, ok: !message, framework, command, installed, message, pkg }
}

function workspaces(root: string, pkg: any) {
  const file = join(root, 'pnpm-workspace.yaml'), list = pkg?.workspaces?.packages ?? pkg?.workspaces
  if (!existsSync(file) && !Array.isArray(list)) return null
  const patterns: string[] = Array.isArray(list) ? list.filter((x) => typeof x === 'string') : []
  if (existsSync(file)) {
    const yaml = readFileSync(file, 'utf8').replace(/#.*$/gm, '').replace(/^[ \t]*\r?\n/gm, '')
    const block = yaml.match(/^packages:\s*(?:\[([^\]]*)\]|((?:[ \t]*-.*(?:\n|$))+))/m)
    const entries = block?.[1]?.split(',') ?? block?.[2]?.split('\n').map((s) => s.replace(/^\s*-\s*/, '')) ?? ['**']
    patterns.push(...entries.map((s) => s.trim().replace(/^(['"])(.*)\1$/, '$2')))
  }
  const include: string[] = [], exclude: string[] = []
  for (const raw of patterns) {
    const pattern = raw.replace(/^!/, '').replace(/^\.\//, '').replace(/\/+$/, '')
    if (!pattern || pattern.startsWith('/') || /[\\\0]|\.\./.test(pattern)) continue
    if (raw.startsWith('!')) exclude.push(pattern)
    else include.push(pattern)
  }
  if (!include.length) return []
  const dirs = globSync(include, { cwd: root, withFileTypes: true, exclude: (d) => d.isSymbolicLink() || d.name === 'node_modules' || d.name === '.git' })
  return dirs.filter((d) => d.isDirectory()).map((d) => join(d.parentPath, d.name)).filter((path) => {
    const sub = relative(root, path).split(sep).join('/')
    return sub && !sub.startsWith('../') && !exclude.some((p) => matchesGlob(sub, p)) && realpathSync(path) === path && lstatSync(join(path, 'package.json'), { throwIfNoEntry: false })?.isFile()
  }).sort().flatMap((path) => {
    const { pkg, ...info } = projectInfo(path)
    return info.command ? [info] : []
  })
}

export async function inspect(value: unknown) {
  const path = addressOf(value)
  if (path.startsWith('http')) return { path, ok: true, url: true, message: '只有网址，能出设计稿，但不能改源码' }
  let info, children
  try {
    const { pkg, ...project } = projectInfo(path)
    info = project
    children = workspaces(path, pkg)
  } catch { throw new Error('读不了这个文件夹，请检查访问权限和项目配置，再重新检查') }
  const git = (...args: string[]) => run('git', ['--no-optional-locks', '-c', 'core.fsmonitor=false', ...args], { cwd: path, timeout: 10_000, maxBuffer: 64e6 })
  const repo = await git('rev-parse', '--show-toplevel').then(() => true, () => false)
  const dirty = repo ? await git('status', '--porcelain', '-z', '--untracked-files=all', '--ignore-submodules=all').then(({ stdout }) => {
    const entries = stdout.split('\0')
    let count = 0
    for (let i = 0; i < entries.length - 1; i++) { count++; if (/^[RC]/.test(entries[i])) i++ }
    return count
  }, () => null) : null
  return { ...info, git: repo, dirty, children }
}

/** 系统自带的选文件夹窗口。取消时返回 null。 */
async function pickFolder(): Promise<string | null> {
  const [cmd, args]: [string, string[]] = process.platform === 'darwin'
    ? ['osascript', ['-e', 'tell current application to activate', '-e', 'POSIX path of (choose folder with prompt "选择网页项目所在的文件夹")']]
    : ['zenity', ['--file-selection', '--directory', '--title=选择网页项目所在的文件夹']]
  return run(cmd, args).then((r) => r.stdout.trim().replace(/(.)\/$/, '$1') || null, (e) => { if (e.code === 'ENOENT') throw new Error('打不开选择窗口，请直接粘贴文件夹路径'); return null })
}

const stage = (p: Project) => !p.pages.length || !p.want ? '还没说要改什么' : !p.settled ? '正在回答问题' : p.pages.some((x) => !x.approved) ? '正在看设计稿' : stale(p) ? '设计已经变了，请重新改到项目里' : p.applied?.merged ? `已合并到 ${p.applied.merged.into}` : p.applied ? '已改到新分支，等你合并' : '设计已通过，可以改到项目里'
const cover = (p: Project) => [...p.pages.map((x) => shotFile(p, x)), foundFile(p, 0)].find((f) => existsSync(f))

const quoted = (s: string) => `'${s.replaceAll("'", `'\\''`)}'`
const LOGO = `<body style="margin:0;background:transparent"><svg width="512" height="512" viewBox="0 0 1024 1024"><rect x="100" y="100" width="824" height="824" rx="186" fill="#b4421c"/><rect x="270" y="290" width="484" height="76" rx="38" fill="#fff"/><rect x="270" y="434" width="330" height="76" rx="38" fill="#fff" opacity=".6"/><rect x="270" y="578" width="196" height="156" rx="44" fill="#fff" opacity=".35"/><circle cx="650" cy="656" r="104" fill="#fff"/></svg>`
/** 做一个能双击打开的 Mac 应用。它在后台启动 GlowUI 并打开首页；已经在运行时只打开首页。 */
export async function makeApp(folder = join(homedir(), 'Applications')): Promise<string> {
  if (process.platform !== 'darwin') throw new Error('双击图标目前只支持 Mac。其他系统请用 npm start 打开')
  const app = join(folder, 'GlowUI.app'), id = 'local.glowui.launcher', plist = join(app, 'Contents', 'Info.plist')
  if (existsSync(app) && !(existsSync(plist) && readFileSync(plist, 'utf8').includes(id))) throw new Error(`${app} 已经存在，而且不是 GlowUI 生成的，没有覆盖`)
  rmSync(app, { recursive: true, force: true })
  for (const d of ['MacOS', 'Resources']) mkdirSync(join(app, 'Contents', d), { recursive: true })
  writeFileSync(plist, `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleName</key><string>GlowUI</string><key>CFBundleIdentifier</key><string>${id}</string>
<key>CFBundleExecutable</key><string>GlowUI</string><key>CFBundleIconFile</key><string>icon</string>
<key>CFBundlePackageType</key><string>APPL</string><key>CFBundleShortVersionString</key><string>1.0</string><key>LSUIElement</key><true/>
</dict></plist>
`)
  // 从访达启动的程序拿不到终端里的 PATH，找不到 claude、pnpm 等命令，所以记下现在的。
  const main = join(app, 'Contents', 'MacOS', 'GlowUI'), cli = join(import.meta.dirname, 'cli.ts')
  writeFileSync(main, `#!/bin/sh
export PATH=${quoted(process.env.PATH ?? '')} GLOWUI_HOME=${quoted(ROOT)}
if [ ! -x ${quoted(process.execPath)} ] || [ ! -f ${quoted(cli)} ]; then
  osascript -e 'display alert "GlowUI 打不开" message "Node.js 或 GlowUI 的位置变了。请在 GlowUI 文件夹里运行一次 npm start，再从首页重新生成图标。"'
  exit 1
fi
cd ${quoted(ROOT)} && mkdir -p projects && nohup ${quoted(process.execPath)} ${quoted(cli)} home --background >> projects/home.log 2>&1 &
`)
  chmodSync(main, 0o755)
  const png = join(app, 'Contents', 'Resources', 'icon.png')
  // 没有图标也能用，画不出来就算了。
  await withBrowser(async (b) => { const page = await b.newPage({ viewport: { width: 512, height: 512 } }); await page.setContent(LOGO); await page.screenshot({ path: png, omitBackground: true }); await page.close() })
    .then(() => run('sips', ['-s', 'format', 'icns', png, '--out', join(app, 'Contents', 'Resources', 'icon.icns')])).catch(() => {})
  return app
}

/** 每个项目尽量用固定的端口：浏览器按地址记住通知授权和页面上的选择。 */
const portOf = (id: string) => freePort(20000 + parseInt(sha256(id).slice(0, 6), 16) % 9000)

/** idleMs：这么久没有网页开着、也没有任务在跑，就自己退出。 */
export async function home(port: number, o: { idleMs?: number; onQuit?: () => void } = {}): Promise<{ url: string; close: () => Promise<void> }> {
  const open = new Map<string, Promise<Studio>>(), now = new Map<string, Studio>()
  const removing = new Set<string>(), testing = {}, checked = (id: unknown) => {
    if (typeof id !== 'string' || !isProject(id)) throw new Error('找不到这个项目，请刷新首页')
    if (removing.has(id)) throw new Error('正在删除这个项目，请稍等')
    const dir = projectDir(id)
    if ([dirname(dir), dir, join(dir, 'project.json')].some((f) => lstatSync(f).isSymbolicLink()) || loadProject(id).id !== id) throw new Error('项目记录有问题，请检查项目编号和目录')
    return id
  }
  const enter = async (id: string) => {
    checked(id)
    if (!open.has(id)) { const s = portOf(id).then((port) => studio(id, port, server.url)); open.set(id, s); s.then((x) => now.set(id, x), () => open.delete(id)) }
    return { url: (await open.get(id)!).url }
  }
  let picking: Promise<string | null> | null = null
  let checking = false, probing = false, tools: ReturnType<typeof lab> | null = null, tool: Awaited<ReturnType<typeof lab>> | null = null
  const quit = async () => { clearInterval(timer); stopAgents(testing); await Promise.all([...now.values(), ...(tool ? [tool] : [])].map((s) => s.close())); server.close() }
  const server = await serve({
    port, page: readFileSync(new URL('./home.html', import.meta.url)),
    get(url, res) {
      if (url.pathname === '/api/state') {
        let last: { agent?: string; size?: string } = {}
        try { last = JSON.parse(readFileSync(PREFS, 'utf8')) } catch { /* 第一次用 */ }
        const at = (p: Project) => statSync(join(projectDir(p.id), 'project.json')).mtimeMs
        const projects = listProjects().sort((a, b) => at(b) - at(a))
        json(res, 200, {
          glowui: true, tool: tool?.busy() ?? null, last, mac: process.platform === 'darwin', agents: AGENTS.map((id) => ({ id, ok: installed(id) })),
          recent: [...new Set(projects.flatMap((p) => p.root ? [p.root] : []))],
          projects: projects.map((p) => ({ id: p.id, name: p.name || (p.root ? basename(p.root) : p.url) || p.id, where: p.root ?? p.url, pages: p.pages.map((x) => x.path), agent: p.agent, want: p.want, stage: stage(p), busy: now.get(p.id)?.busy() ?? null, at: at(p), cover: Boolean(cover(p)) })),
        })
        return true
      }
      if (url.pathname === '/img') { const p = listProjects().find((x) => x.id === url.searchParams.get('id')), f = p && cover(p); if (!f) return false; image(res, f); return true }
      return false
    },
    actions: {
      // 连点两下也只开一个选择窗口。
      async pick() { try { return { path: await (picking ??= pickFolder()) } } finally { picking = null } },
      inspect: (b) => inspect(b.path ?? b.address),
      async doctor() {
        if (checking || probing) throw new Error('正在检查运行环境，请稍等')
        checking = true
        try { return await doctor() } finally { checking = false }
      },
      async probe(b) {
        if (checking || probing) throw new Error('正在检查运行环境，请稍等')
        const agent = AGENTS.find((a) => a === b.agent)
        if (!agent || !installed(agent)) throw new Error('请先安装要试用的 AI，再检查运行环境')
        const model = modelOf(b.model)
        probing = true
        try { return await ownAgents(testing, () => tryAgent(agent, model)) } finally { probing = false }
      },
      rename(b) {
        const id = checked(b.id)
        if (typeof b.name !== 'string' || b.name.length > 100 || /[\x00-\x1f\x7f]/.test(b.name)) throw new Error('请填写一行名称，最多 100 个字')
        saveProject(loadProject(id), b.name.trim())
      },
      async delete(b) {
        const id = checked(b.id)
        removing.add(id)
        try {
          const s = await open.get(id)
          if (s?.busy()) throw new Error('这个项目还在忙，请等任务结束或在项目里点“停止”，再删除')
          if (s) { await s.close(); open.delete(id); now.delete(id) }
          deleteProject(id)
        } finally { removing.delete(id) }
      },
      async create(b) {
        const agent = AGENTS.find((a) => a === b.agent), size = b.size ?? 'desktop'
        if (!agent) throw new Error('请选用哪个 AI 来设计')
        if (!installed(agent)) throw new Error(`这台电脑上没有找到 ${BIN[agent]} 命令，请先安装并登录`)
        const address = addressOf(b.address), model = modelOf(b.model)
        const custom = size === 'custom'
        if (typeof size !== 'string' || (!custom && !Object.hasOwn(SIZES, size))) throw new Error('请重新选择画面尺寸')
        const { width, height } = custom ? b : SIZES[size as keyof typeof SIZES]
        if (!Number.isInteger(width) || width < 320 || width > 2560 || !Number.isInteger(height) || height < 320 || height > 2000) throw new Error('请填写整数尺寸，宽 320 到 2560，高 320 到 2000')
        // 上次选了同一个文件夹但什么都没填，就接着用，不再多建一个。
        const options = { agent, model, viewport: { width, height, scale: 2 }, colorScheme: b.dark ? 'dark' as const : undefined }
        const blank = listProjects().find((x) => x.root === address && !x.want && (!open.has(x.id) ||
          x.agent === agent && x.model === model && x.viewport.width === width && x.viewport.height === height && x.colorScheme === options.colorScheme))
        if (blank) checked(blank.id)
        const p: Project = blank ?? createProject(address, options)
        // 已经打开的项目只在设置相同时接着用。
        if (blank && !open.has(blank.id)) saveProject({ ...blank, ...options })
        writeJson(PREFS, { agent, size, ...(custom ? { width, height } : {}) })
        return enter(p.id)
      },
      open: (b) => enter(b.id),
      async lab() {
        tools ??= portOf('lab').then((port) => lab(port, server.url))
        try { tool = await tools } catch (e) { tools = null; throw e }
        return { url: tool.url }
      },
      app: async () => { const at = await makeApp(); run('open', ['-R', at]).catch(() => {}); return { path: at } },
      quit() { setTimeout(() => quit().finally(() => o.onQuit?.()), 100) },
    },
  })
  const timer = setInterval(() => {
    const all = [...now.values(), ...(tool ? [tool] : [])], seen = Math.max(server.seen(), ...all.map((s) => s.seen()))
    if (o.idleMs && !probing && !checking && !removing.size && !all.some((s) => s.busy()) && performance.now() - seen > o.idleMs) quit().finally(() => o.onQuit?.())
  }, 30_000)
  timer.unref()
  return { url: server.url, close: quit }
}
