// 可选对照路径：执行 wandb/openui 上游的 createOrRefine 与 parseMarkdown，模型调用换成本机 CLI。
import { registerHooks } from 'node:module'
import type { AgentResult } from './agents.ts'

type Exchange = (req: { system: string; prompt: string }) => Promise<AgentResult>
let current: Exchange | null = null

/** 充当 openai SDK：把上游拼好的消息交给 CLI，再按流式格式返回。 */
export class OpenAI {
  chat = {
    completions: {
      create: async ({ messages }: { messages: { role: string; content: string | { type: string; text?: string }[] }[] }) => {
        const text = (c: (typeof messages)[number]['content']) => (typeof c === 'string' ? c : c.find((p) => p.type === 'text')!.text!)
        const res = await current!({ system: text(messages[0]!.content), prompt: text(messages[1]!.content) })
        return (async function* () { if (res.ok) yield { choices: [{ delta: { content: res.text } }] } })()
      },
    },
  }
}

let loaded: Promise<{ createOrRefine: Function; systemPrompt: string; parseMarkdown: Function }> | null = null
function load() {
  return (loaded ??= (async () => {
    const dir = new URL('../vendor/openui/', import.meta.url).href
    registerHooks({
      resolve(name, ctx, next) {
        if (ctx.parentURL?.startsWith(dir)) {
          if (name === 'openai') return { url: import.meta.url, shortCircuit: true }
          if (name === './html') return next('./html.js', ctx)
        }
        return next(name, ctx)
      },
    })
    const g = globalThis as any
    g.window ??= { location: new URL('http://glowui.invalid/') }
    g.document ??= { location: g.window.location }
    const api = await import(dir + 'openai.ts'), md = await import(dir + 'markdown.ts')
    return { createOrRefine: api.createOrRefine, systemPrompt: api.systemPrompt, parseMarkdown: md.parseMarkdown }
  })())
}

let queue: Promise<unknown> = Promise.resolve()
/** 上游用模块级单例，所以串行执行。返回上游解析后的 HTML。 */
export function viaOpenUI(o: { query: string; html: string; imageDataUrl: string; exchange: Exchange }): Promise<{ html: string; result: AgentResult }> {
  const job = queue.then(async () => {
    const up = await load()
    let result: AgentResult | null = null
    current = async (req) => (result = await o.exchange(req))
    const log = console.log
    console.log = () => {} // 上游会把整份 HTML 打到终端
    try {
      const markdown = await up.createOrRefine({ model: 'cli', systemPrompt: up.systemPrompt, query: o.query, temperature: 0.3, html: o.html, image: o.imageDataUrl, action: 'refine' }, () => {})
      return { html: result!.ok ? up.parseMarkdown(markdown).html ?? '' : '', result: result! }
    } finally { console.log = log; current = null }
  })
  queue = job.catch(() => {})
  return job
}
