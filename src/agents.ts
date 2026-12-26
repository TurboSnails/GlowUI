// 本机已登录 CLI 的适配层。只调用用户选定的那一个，失败不切换供应商。
import { spawn } from 'node:child_process'
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export const AGENTS = ['claude', 'codex', 'cursor'] as const
export type AgentId = (typeof AGENTS)[number]

export type FailureKind =
  | 'not_installed' | 'not_logged_in' | 'permission_denied' | 'network'
  | 'timeout' | 'no_image' | 'empty_output' | 'cli_error'

export type AgentRequest = {
  agent: AgentId
  system: string
  prompt: string
  /** PNG 或 JPG；复制成中性文件名后才交给 CLI。 */
  image?: string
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

const BIN: Record<AgentId, string> = { claude: 'claude', codex: 'codex', cursor: 'cursor-agent' }

export function classifyFailure(output: string): FailureKind {
  if (/not logged in|please (log|sign) ?in|unauthorized|\b401\b|authentication/i.test(output)) return 'not_logged_in'
  if (/EPERM|EACCES|operation not permitted|permission denied/i.test(output)) return 'permission_denied'
  if (/ENOTFOUND|ECONNRE|ETIMEDOUT|network|api_retry|fetch failed|stream disconnected/i.test(output)) return 'network'
  return 'cli_error'
}

type Raw = { code: number | null; stdout: string; stderr: string; timedOut: boolean; spawnError?: NodeJS.ErrnoException }

function exec(bin: string, args: string[], stdin: string, cwd: string, timeoutMs: number): Promise<Raw> {
  return new Promise((resolve) => {
    // detached：超时时连同 CLI 派生的子进程一起结束。
    const child = spawn(bin, args, { cwd, detached: true })
    let stdout = '', stderr = '', timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      try { process.kill(-child.pid!, 'SIGKILL') } catch { child.kill('SIGKILL') }
    }, timeoutMs)
    child.stdout.on('data', (d) => (stdout += d))
    child.stderr.on('data', (d) => (stderr += d))
    child.stdin.on('error', () => {})
    child.stdin.end(stdin)
    child.on('error', (spawnError) => { clearTimeout(timer); resolve({ code: null, stdout, stderr, timedOut, spawnError }) })
    child.on('close', (code) => { clearTimeout(timer); resolve({ code, stdout, stderr, timedOut }) })
  })
}

const jsonLines = (s: string): any[] =>
  s.split('\n').flatMap((l) => { try { return [JSON.parse(l)] } catch { return [] } })

function command(req: AgentRequest, image: string | undefined) {
  const model = req.model ? ['--model', req.model] : []
  if (req.agent === 'claude') {
    const content: unknown[] = []
    if (image) content.push({ type: 'image', source: { type: 'base64', media_type: mediaType(req.image!), data: readFileSync(image).toString('base64') } })
    content.push({ type: 'text', text: req.prompt })
    return {
      args: ['-p', '--safe-mode', '--strict-mcp-config', '--no-session-persistence', '--tools', '', '--system-prompt', req.system,
        '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', ...model],
      stdin: JSON.stringify({ type: 'user', message: { role: 'user', content } }) + '\n',
    }
  }
  if (req.agent === 'codex') {
    return {
      args: ['exec', '--json', '--ephemeral', '--skip-git-repo-check', '--sandbox', 'read-only', ...model, ...(image ? ['--image', image] : []), '-'],
      stdin: `${req.system}\n\n${req.prompt}`,
    }
  }
  const read = image ? `\n\n先用 Read 工具查看图片 ${image}，再回答。看不到图片时只输出 IMAGE_UNAVAILABLE。` : ''
  return {
    args: ['-p', '--trust', '--mode', 'ask', '--output-format', 'stream-json', ...model, `${req.system}\n\n${req.prompt}${read}`],
    stdin: '',
  }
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
    let image: string | undefined
    if (req.image) {
      image = join(cwd, mediaType(req.image) === 'image/jpeg' ? 'input.jpg' : 'input.png')
      copyFileSync(req.image, image)
    }
    const { args, stdin } = command(req, image)
    const raw = await exec(BIN[req.agent], args, stdin, cwd, req.timeoutMs ?? 300_000)
    const parsed = parseOutput(req.agent, raw.stdout)
    const base = {
      text: parsed.text, model: parsed.model ?? req.model ?? null, usage: parsed.usage, durationMs: Date.now() - started,
      exitCode: raw.code, argv: [BIN[req.agent], ...args], stdout: raw.stdout, stderr: raw.stderr,
    }
    const fail = (failure: FailureKind, error: string): AgentResult => ({ ...base, ok: false, failure, error })
    if (raw.spawnError) return fail(raw.spawnError.code === 'ENOENT' ? 'not_installed' : 'cli_error', raw.spawnError.message)
    if (raw.timedOut) return fail('timeout', `超过 ${(req.timeoutMs ?? 300_000) / 1000} 秒`)
    if (raw.code !== 0 || parsed.error) {
      const detail = parsed.error ?? (raw.stderr.trim().slice(-600) || `exit ${raw.code}`)
      return fail(classifyFailure(`${detail}\n${raw.stderr}`), detail)
    }
    if (!parsed.text.trim()) return fail('empty_output', 'CLI 正常退出但没有内容')
    if (/^\s*IMAGE_UNAVAILABLE\s*$/.test(parsed.text)) return fail('no_image', 'CLI 表示看不到图片')
    return { ...base, ok: true }
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
}
