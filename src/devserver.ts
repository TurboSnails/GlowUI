// 启动用户项目自己的开发服务器，只用项目里写好的脚本。
import { spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { readFile, realpath, stat } from 'node:fs/promises'
import { createServer } from 'node:http'
import { connect, createServer as tcp } from 'node:net'
import { dirname, extname, join, resolve, sep } from 'node:path'

export type Running = { url: string; stop: () => Promise<void> }
const live = new Set<number>()
const kill = (pid: number, signal: NodeJS.Signals) => { try { process.kill(-pid, signal) } catch { /* 已经退出 */ } }
process.on('exit', () => { for (const pid of live) kill(pid, 'SIGKILL') })

/** 有没有程序在这个端口应答。不能靠“能不能监听”判断：别人监听全部地址时，macOS 仍允许再监听 127.0.0.1。 */
const answers = (port: number) => Promise.all(['127.0.0.1', '::1'].map((host) => new Promise<boolean>((done) => { const s = connect(port, host); s.once('connect', () => { s.destroy(); done(true) }); s.once('error', () => done(false)) }))).then((x) => x.some(Boolean))
export async function freePort(prefer?: number): Promise<number> {
  if (prefer && !(await answers(prefer))) return prefer
  return new Promise((done, no) => { const s = tcp(); s.once('error', no); s.listen(0, '127.0.0.1', () => { const { port } = s.address() as { port: number }; s.close(() => done(port)) }) })
}

function upward(from: string, names: string[]): string | null {
  for (let d = resolve(from); ; d = dirname(d)) {
    for (const n of names) if (existsSync(join(d, n))) return n
    if (existsSync(join(d, '.git')) || dirname(d) === d) return null
  }
}

/** 从 package.json 推断启动命令。返回 null 表示纯静态目录。 */
export function devCommand(root: string, port: number): string | null {
  const file = join(root, 'package.json')
  if (!existsSync(file)) {
    if (existsSync(join(root, 'index.html'))) return null
    throw new Error(`${root} 里没有 package.json 或 index.html。这个文件夹是网页项目的根目录吗？多包仓库请给出具体的子目录`)
  }
  const pkg = JSON.parse(readFileSync(file, 'utf8')), scripts = pkg.scripts ?? {}
  const name = ['dev', 'start', 'serve', 'develop'].find((k) => scripts[k])
  if (!name) { if (existsSync(join(root, 'index.html')) && !pkg.dependencies) return null; throw new Error('package.json 里没有 dev、start 或 serve 脚本。请先自己启动项目，再加 --url 告诉我地址') }
  const lock = upward(root, ['pnpm-lock.yaml', 'yarn.lock', 'bun.lock', 'bun.lockb', 'package-lock.json'])
  const pm = lock?.startsWith('pnpm') ? 'pnpm' : lock?.startsWith('yarn') ? 'yarn' : lock?.startsWith('bun') ? 'bun' : 'npm'
  const script: string = scripts[name]
  // 一次启动多个程序的脚本，参数会加到错误的那个上，只靠 PORT 环境变量。
  const flag = /&&|\|\||concurrently|npm-run-all|turbo|run-p/.test(script) ? '' : /\bvite\b/.test(script) ? `--port ${port} --strictPort` : /\bnext\b/.test(script) ? `-p ${port}` : /\b(astro|nuxt|nuxi|ng serve|webpack|vue-cli-service|rsbuild|gatsby|docusaurus)\b/.test(script) ? `--port ${port}` : ''
  return `${pm} run ${name}${flag ? `${pm === 'npm' ? ' --' : ''} ${flag}` : ''}`
}

const MIME: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.woff': 'font/woff' }
async function serveFiles(root: string, port: number): Promise<Running> {
  const base = await realpath(root), s = createServer(async (q, r) => {
    r.setHeader('connection', 'close') // 同 studio：睡眠唤醒后不复用旧连接
    const actual = (s.address() as { port: number }).port, host = q.headers.host?.toLowerCase()
    if (host !== `127.0.0.1:${actual}` && host !== `localhost:${actual}`) return r.writeHead(403).end()
    let path: string
    try { path = decodeURIComponent(new URL(q.url!, 'http://x').pathname) } catch { return r.writeHead(400).end() }
    if (path.includes('\0')) return r.writeHead(400).end()
    const file = resolve(base, '.' + path)
    const type = MIME[extname(file) || '.html']
    if ((file !== base && !file.startsWith(base + sep)) || !Object.hasOwn(MIME, extname(file) || '.html') || /(^|\/)\./.test(path)) return r.writeHead(404).end()
    for (const f of extname(file) ? [file] : [join(file, 'index.html'), file + '.html']) try {
      const real = await realpath(f)
      if (!real.startsWith(base + sep) || !(await stat(real)).isFile()) continue
      const body = await readFile(real)
      return r.writeHead(200, { 'content-type': type }).end(body)
    } catch { /* 试下一个 */ }
    r.writeHead(404).end()
  })
  await new Promise<void>((ok, no) => { s.once('error', no); s.listen(port, '127.0.0.1', ok) })
  return { url: `http://127.0.0.1:${(s.address() as { port: number }).port}`, stop: async () => { s.closeAllConnections(); s.close() } }
}

/** command 里可以用 $PORT。 */
export async function startDev(root: string, o: { port: number; command?: string; timeoutMs?: number }): Promise<Running> {
  const command = o.command ?? devCommand(root, o.port)
  if (command === null) return serveFiles(root, o.port)
  if (existsSync(join(root, 'package.json')) && !upward(root, ['node_modules'])) throw new Error(`${root} 还没有安装依赖，请先安装再试`)
  // 端口上已经有别的程序时，后面会把它误当成刚启动的项目。
  if (await answers(o.port)) throw new Error(`端口 ${o.port} 已被占用`)
  const child = spawn(command, { cwd: root, shell: true, detached: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, PORT: String(o.port), BROWSER: 'none', NO_COLOR: '1', FORCE_COLOR: '0',
    // pnpm 默认会在启动前检查依赖并自动安装。只启动，不动依赖。
    pnpm_config_verify_deps_before_run: 'false', npm_config_verify_deps_before_run: 'false' } })
  let out = '', ended: string | null = null
  const hear = (d: Buffer) => (out = (out + d.toString().replace(/\x1b\[[0-9;]*[A-Za-z]/g, '')).slice(-20_000))
  child.stdout.on('data', hear); child.stderr.on('data', hear)
  child.on('error', (e) => (ended = e.message)); child.on('exit', (code) => { ended ??= `退出码 ${code}`; live.delete(child.pid!) })
  if (child.pid) live.add(child.pid)
  const stop = async () => {
    if (ended === null) {
      kill(child.pid!, 'SIGTERM')
      for (let i = 0; i < 30 && ended === null; i++) await new Promise((r) => setTimeout(r, 100))
    }
    kill(child.pid!, 'SIGKILL') // 脚本自己退出了，它启动的程序可能还在。
  }
  const tail = () => out.trim().split('\n').filter((l) => !/^\s+at .*[:(]/.test(l)).slice(-12).join('\n')
  const deadline = Date.now() + (o.timeoutMs ?? 120_000)
  while (Date.now() < deadline) {
    if (ended !== null) { await stop(); throw new Error(`项目没有启动起来（${command}，${ended}）：\n${tail()}`) }
    // 先信它自己打印的地址，端口可能没按我们给的来。
    const said = [...out.matchAll(/https?:\/\/(?:localhost|127\.0\.0\.1|\[::1?\]|0\.0\.0\.0):(\d+)/g)].map((m) => Number(m[1]))
    // 它没按我们给的端口来时，只认自己打印出来的，不去猜。
    for (const port of said.includes(o.port) || !said.length ? [o.port] : [said[0]!]) {
      const url = `http://localhost:${port}`
      if (ended === null && await fetch(url, { signal: AbortSignal.timeout(5000), redirect: 'manual' }).then(() => true, (e) => e.name === 'TimeoutError' && said.length > 0)) return { url, stop }
    }
    await new Promise((r) => setTimeout(r, 300))
  }
  await stop()
  throw new Error(`等了 ${(o.timeoutMs ?? 120_000) / 1000} 秒项目还没启动（${command}）：\n${tail()}`)
}
