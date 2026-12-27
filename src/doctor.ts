import { execFile } from 'node:child_process'
import { accessSync, constants, mkdirSync, statSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import { promisify } from 'node:util'
import { AGENTS, BIN, type AgentId, type AgentResult } from './agents.ts'
import { withBrowser } from './browser.ts'
import { agentVersion } from './pipeline.ts'
import { probe } from './probe.ts'
import { ROOT, writeJson } from './store.ts'

const run = promisify(execFile)
const chromeVersion = () => withBrowser(async (b) => b.version()).catch((e) => `不可用：${e.message.split('\n')[0]}`)
const login = { claude: 'claude auth login', codex: 'codex login', cursor: 'cursor-agent login' }
const install = { claude: 'npm install -g @anthropic-ai/claude-code', codex: 'npm install -g @openai/codex', cursor: '' }
export const installed = (a: AgentId) => (process.env.PATH ?? '').split(delimiter).some((d) => {
  if (!d) return false
  const file = join(d, BIN[a])
  try { accessSync(file, constants.X_OK); return statSync(file).isFile() } catch { return false }
})

async function version(cmd: string) {
  return run(cmd, ['--version'], { timeout: 20_000 }).then((r) => (r.stdout || r.stderr).trim().split('\n')[0], () => '')
}

export async function doctor() {
  const [major, minor] = process.versions.node.split('.').map(Number)
  const node = { ok: major > 22 || major === 22 && minor >= 18, version: process.version, help: '请安装 Node.js 22.18 或更新版本，再重新打开 GlowUI。' }
  const [browser, gitVersion, agents] = await Promise.all([chromeVersion(), version('git'), Promise.all(AGENTS.map(async (id) => {
    const present = installed(id), v = present ? await version(BIN[id]) : ''
    const help = present ? `请在终端运行 ${BIN[id]} --version 检查安装情况，再试一次。` : install[id] ? `请在终端运行 ${install[id]}，再运行 ${login[id]} 登录。` : `请按官方说明安装 Cursor 命令行工具，再运行 ${login[id]} 登录。`
    return { id, installed: present, ok: Boolean(v), version: v, help }
  }))])
  const chrome = { ok: !browser.startsWith('不可用'), version: browser.startsWith('不可用') ? '' : browser, help: '请按官方说明安装或更新 Chrome。如果已安装，请检查 GLOWUI_CHROME 指向的浏览器路径，再重新打开 GlowUI。' }
  const git = { ok: Boolean(gitVersion), version: gitVersion, help: '请按官方说明安装 Git，再重新打开 GlowUI。' }
  return { node, chrome, git, agents }
}

export function probeMessage(agent: AgentId, r: AgentResult): string {
  const detail = [r.error, r.stderr, r.stdout, r.text].join(' ')
  if (/quota|rate.limit|usage.limit|credit|insufficient.balance|too many requests|\b429\b|额度|限额/i.test(detail)) return '可能已用完额度或请求太频繁。请查看账号用量，等额度恢复后再试。'
  if (r.failure === 'not_logged_in' || /login required|log in|sign in|auth required|未登录/i.test(detail)) return `请在终端运行 ${login[agent]} 登录，再试一次。`
  if (r.failure === 'timeout' || /timed? ?out|超时/i.test(detail)) return '等太久了。请检查网络，稍后再试。'
  if (r.failure === 'network') return '连不上服务。请检查网络和代理设置，再试一次。'
  if (r.failure === 'not_installed') return `找不到 ${BIN[agent]}，请按官方说明安装，再检查运行环境。`
  if (r.failure === 'permission_denied') return `请检查 ${BIN[agent]} 的执行权限和账号权限，再试一次。`
  if (r.failure === 'stopped') return '已停止，可以再试一次。'
  if (r.ok || r.failure === 'no_image') return '没能读对图片。请换成支持看图的模型（首页“更多选项”里填），再试一次。'
  return `没有收到有效回答。请在终端检查 ${BIN[agent]} 能否正常运行，确认模型名称后再试。`
}

export async function tryAgent(agent: AgentId, model?: string) {
  const start = Date.now()
  try {
    const { passed, result } = await probe(agent, model)
    return { passed, durationMs: Date.now() - start, message: passed ? '能读懂图片' : probeMessage(agent, result) }
  } catch {
    return { passed: false, durationMs: Date.now() - start, message: '没能准备好测试图片。请检查 Chrome 能否启动，再试一次。' }
  }
}

export async function cliDoctor(v: { agent?: AgentId; probe?: boolean; model?: string }) {
  console.log(`目录      ${ROOT}\nNode      ${process.version}`)
  console.log(`Chrome    ${await chromeVersion()}`)
  for (const a of v.agent ? [v.agent] : AGENTS) {
    console.log(`${a.padEnd(9)} ${agentVersion(a)}`)
    if (!v.probe) continue
    const r = await probe(a, v.model), dir = join(ROOT, 'runs', '_probe')
    mkdirSync(dir, { recursive: true })
    writeJson(join(dir, `${Date.now()}-${a}.json`), { agent: a, passed: r.passed, expected: r.expected, answer: r.result.text, failure: r.result.failure, error: r.result.error, model: r.result.model, durationMs: r.result.durationMs })
    console.log(`          读图${r.passed ? '通过' : '未通过'}，${(r.result.durationMs / 1000).toFixed(1)}s${r.result.error ? `，[${r.result.failure}] ${r.result.error}` : ''}`)
    if (!r.passed) process.exitCode = 1
  }
}
