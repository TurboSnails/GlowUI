// 本机已登录 CLI 的适配层。只调用用户选定的那一个，失败不切换供应商。
import { AsyncLocalStorage } from 'node:async_hooks'
import { spawn } from 'node:child_process'
import { copyFileSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve, sep } from 'node:path'

export const AGENTS = ['claude', 'codex', 'cursor'] as const
export type AgentId = (typeof AGENTS)[number]

export type FailureKind =
  | 'not_installed' | 'not_logged_in' | 'permission_denied' | 'network'
  | 'timeout' | 'stopped' | 'no_image' | 'empty_output' | 'cli_error'

export type AgentRequest = {
  agent: AgentId
  system: string
  prompt: string
  /** PNG 或 JPG；复制成中性文件名后才交给 CLI。 */
  image?: string | string[]
  /** 在这个目录里读写源码。不给就完全不碰文件。 */
  editIn?: string
  model?: string
  timeoutMs?: number
}

export type AgentResult = {
  ok: boolean
  text: string
  failure?: FailureKind
  error?: string
  /** CLI 自己报告的模型；拿不到就是 null，不猜。 */
  model: string | null
  usage: unknown
  durationMs: number
  exitCode: number | null
  argv: string[]
  stdout: string
  stderr: string
}

export const BIN: Record<AgentId, string> = { claude: 'claude', codex: 'codex', cursor: 'cursor-agent' }

export function classifyFailure(output: string): FailureKind {
  if (/not logged in|please (log|sign) ?in|unauthorized|\b401\b|authentication/i.test(output)) return 'not_logged_in'
  if (/EPERM|EACCES|operation not permitted|permission denied/i.test(output)) return 'permission_denied'
  if (/ENOTFOUND|ECONNRE|ETIMEDOUT|network|api_retry|fetch failed|stream disconnected/i.test(output)) return 'network'
  return 'cli_error'
}

/** 中途按 Ctrl+C 时，独立进程组里的 CLI 不会自己停，要一起结束，免得继续耗额度。 */
const running = new Map<number, object | undefined>(), owner = new AsyncLocalStorage<object>()
process.on('exit', () => { for (const pid of running.keys()) try { process.kill(-pid, 'SIGKILL') } catch { /* 已经退出 */ } })

const stopped = new Set<number>()
const held = new WeakSet<object>()
/** 用户不想等了：结束这个项目正在进行的全部调用，已经拿到的结果和别的项目不受影响。还没启动的（例如正在截图准备）也拦住。 */
export function stopAgents(who: object): void { held.add(who); for (const [pid, k] of running) if (k === who) { stopped.add(pid); try { process.kill(-pid, 'SIGKILL') } catch { /* 已经退出 */ } } }

/** 记下 fn 里发起的调用属于谁，供 stopAgents 使用。 */
export function ownAgents<T>(who: object, fn: () => T): T { held.delete(who); return owner.run(who, fn) }

type Raw = { code: number | null; stdout: string; stderr: string; timedOut: boolean; stopped?: boolean; spawnError?: NodeJS.ErrnoException }

function exec(bin: string, args: string[], stdin: string, cwd: string, timeoutMs: number): Promise<Raw> {
  return new Promise((resolve) => {
    // detached：超时时连同 CLI 派生的子进程一起结束。
    const child = spawn(bin, args, { cwd, detached: true })
    let stdout = '', stderr = '', timedOut = false
    if (child.pid) running.set(child.pid, owner.getStore())
    child.on('exit', () => running.delete(child.pid!))
    const timer = setTimeout(() => {
      timedOut = true
      try { process.kill(-child.pid!, 'SIGKILL') } catch { child.kill('SIGKILL') }
    }, timeoutMs)
    child.stdout.on('data', (d) => (stdout += d))
    child.stderr.on('data', (d) => (stderr += d))
    child.stdin.on('error', () => {})
    child.stdin.end(stdin)
    child.on('error', (spawnError) => { clearTimeout(timer); resolve({ code: null, stdout, stderr, timedOut, spawnError }) })
    child.on('close', (code) => { clearTimeout(timer); resolve({ code, stdout, stderr, timedOut, stopped: stopped.delete(child.pid!) }) })
  })
}

const jsonLines = (s: string): any[] =>
  s.split('\n').flatMap((l) => { try { return [JSON.parse(l)] } catch { return [] } })

function command(req: AgentRequest, images: string[], cwd: string) {
  const model = req.model ? ['--model', req.model] : []
  if (req.agent === 'claude') {
    const content: unknown[] = []
    for (const p of images) content.push({ type: 'image', source: { type: 'base64', media_type: mediaType(p), data: readFileSync(p).toString('base64') } })
    content.push({ type: 'text', text: req.prompt })
    return {
      args: ['-p', '--safe-mode', '--strict-mcp-config', '--no-session-persistence',
        // 没有运行命令的工具；acceptEdits 只自动放行工作目录内的修改，目录外的读写会被拒绝。
        // 不用 --restricted：它会忽略用户自己的模型和强度设置。
        ...(req.editIn ? ['--tools', 'Read,Edit,Write,Grep,Glob', '--permission-mode', 'acceptEdits'] : ['--tools', '']), '--system-prompt', req.system,
        '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', ...model],
      stdin: JSON.stringify({ type: 'user', message: { role: 'user', content } }) + '\n',
    }
  }
  if (req.agent === 'codex') {
    return {
      args: ['exec', '--json', '--ephemeral', '--skip-git-repo-check', '--sandbox', req.editIn ? 'workspace-write' : 'read-only', ...model, ...images.flatMap((p) => ['--image', p]), '-'],
      stdin: `${req.system}\n\n${req.prompt}`,
    }
  }
  const read = images.length ? `\n\n先用 Read 工具依次查看图片 ${images.join('、')}，再回答。看不到图片时只输出 IMAGE_UNAVAILABLE。` : ''
  return {
    args: ['-p', '--trust', '--mode', 'ask', ...(req.editIn ? ['--add-dir', cwd] : []), '--output-format', 'stream-json', ...model, `${req.system}\n\n${req.prompt}${read}${req.editIn ? BY_TEXT : ''}`],
    stdin: '',
  }
}

// 实测 cursor-agent 的沙箱拦不住对项目外的写入，所以它只读源码，修改由这里核对路径后代写。
const BY_TEXT = `

你现在是只读模式，不能直接改文件。读完源码后，把全部修改写进最后一个 JSON 代码块，由程序代为写入：
\`\`\`json
{"edits":[{"file":"相对当前目录的路径","old":"文件里原样存在、且只出现一次的片段","new":"替换成的内容"}],"note":"两三句说明"}
\`\`\``
export function writeEdits(root: string, text: string): string {
  const body = [...text.matchAll(/```json\s*([\s\S]*?)\n```/g)].at(-1)?.[1]
  if (!body) throw new Error('回答里没有修改清单')
  const { edits, note } = JSON.parse(body), base = realpathSync(root), files = new Map<string, string>()
  if (!Array.isArray(edits) || !edits.length) throw new Error('修改清单是空的')
  for (const e of edits) {
    const at = resolve(base, String(e.file))
    if (!existsSync(at) || !realpathSync(at).startsWith(base + sep)) throw new Error(`修改清单里的文件不存在或不在项目内：${e.file}`)
    const now = files.get(at) ?? readFileSync(at, 'utf8'), parts = now.split(String(e.old))
    if (!e.old || parts.length !== 2) throw new Error(`${e.file} 里有一处修改对不上原文`)
    files.set(at, parts.join(String(e.new)))
  }
  // 全部核对过才写，避免只改一半。
  for (const [at, content] of files) writeFileSync(at, content)
  return String(note ?? '')
}

export const mediaType = (path: string) => (/\.jpe?g$/i.test(path) ? 'image/jpeg' : 'image/png')

export function parseOutput(agent: AgentId, stdout: string): { text: string; model: string | null; usage: unknown; error?: string } {
  const events = jsonLines(stdout)
  if (agent === 'codex') {
    const text = events.filter((e) => e.type === 'item.completed' && e.item?.type === 'agent_message').map((e) => e.item.text).at(-1) ?? ''
    const failed = events.findLast((e) => e.type === 'turn.failed' || e.type === 'error')
    return {
      text, model: null, usage: events.findLast((e) => e.type === 'turn.completed')?.usage ?? null,
      ...(failed && !text ? { error: failed.error?.message ?? failed.message ?? 'codex turn failed' } : {}),
    }
  }
  const result = events.findLast((e) => e.type === 'result')
  const model = events.find((e) => e.type === 'system' && e.model)?.model ?? null
  if (!result) return { text: '', model, usage: null, error: 'CLI 没有返回 result 事件' }
  return { text: result.result ?? '', model, usage: result.usage ?? null, ...(result.is_error ? { error: String(result.result ?? result.subtype) } : {}) }
}

export async function runAgent(req: AgentRequest): Promise<AgentResult> {
  const cwd = mkdtempSync(join(tmpdir(), 'glowui-'))
  const started = Date.now()
  try {
    const images = [req.image ?? []].flat().map((from, i) => {
      const to = join(cwd, `input${i ? i + 1 : ''}${mediaType(from) === 'image/jpeg' ? '.jpg' : '.png'}`)
      copyFileSync(from, to)
      return to
    })
    const { args, stdin } = command(req, images, cwd)
    const raw: Raw = held.has(owner.getStore() ?? req) ? { code: null, stdout: '', stderr: '', timedOut: false, stopped: true } : await exec(BIN[req.agent], args, stdin, req.editIn ?? cwd, req.timeoutMs ?? 300_000)
    const parsed = parseOutput(req.agent, raw.stdout)
    const base = {
      text: parsed.text, model: parsed.model ?? req.model ?? null, usage: parsed.usage, durationMs: Date.now() - started,
      exitCode: raw.code, argv: [BIN[req.agent], ...args], stdout: raw.stdout, stderr: raw.stderr,
    }
    const fail = (failure: FailureKind, error: string): AgentResult => ({ ...base, ok: false, failure, error })
    if (raw.spawnError) return fail(raw.spawnError.code === 'ENOENT' ? 'not_installed' : 'cli_error', raw.spawnError.message)
    if (raw.stopped) return fail('stopped', '已停止')
    if (raw.timedOut) return fail('timeout', `超过 ${(req.timeoutMs ?? 300_000) / 1000} 秒`)
    if (raw.code !== 0 || parsed.error) {
      const detail = parsed.error ?? (raw.stderr.trim().slice(-600) || `exit ${raw.code}`)
      return fail(classifyFailure(`${detail}\n${raw.stderr}`), detail)
    }
    if (!parsed.text.trim()) return fail('empty_output', 'CLI 正常退出但没有内容')
    if (/^\s*IMAGE_UNAVAILABLE\s*$/.test(parsed.text)) return fail('no_image', 'CLI 表示看不到图片')
    if (req.editIn && req.agent === 'cursor') try { return { ...base, ok: true, text: writeEdits(req.editIn, parsed.text) } } catch (e) { return fail('cli_error', (e as Error).message) }
    return { ...base, ok: true }
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
}
