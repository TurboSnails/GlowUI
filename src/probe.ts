// 读图探针：答案只在本进程内存和调用目录之外的记录里，CLI 只拿到图片和问题。
import { randomInt } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runAgent, type AgentId, type AgentResult } from './agents.ts'
import { openStatic, withBrowser } from './browser.ts'

const ALPHABET = 'ACDEFHJKLMNPQRTUVWXY34679'
const DIRECTIONS = ['left', 'right', 'above', 'below'] as const
export type Direction = (typeof DIRECTIONS)[number]
export type ProbeAnswer = { code: string; direction: Direction }

export const PROBE_PROMPT = `仅读取附件图片。原样抄写图片中的六位短码，并判断圆形位于方形的左、右、上还是下。
输出 JSON，字段 code 为字符串，direction 取 left、right、above、below。看不到图片时只输出 IMAGE_UNAVAILABLE。
不要读取其他文件，不要使用命令或 OCR 工具。`

export function randomAnswer(): ProbeAnswer {
  return {
    code: Array.from({ length: 6 }, () => ALPHABET[randomInt(ALPHABET.length)]).join(''),
    direction: DIRECTIONS[randomInt(4)]!,
  }
}

export function probeHtml({ code, direction }: ProbeAnswer): string {
  const [cx, cy] = { left: [110, 230], right: [290, 230], above: [200, 150], below: [200, 310] }[direction]!
  const [sx, sy] = { left: [290, 230], right: [110, 230], above: [200, 310], below: [200, 150] }[direction]!
  return `<body style="margin:0;background:#fff"><svg width="400" height="380" xmlns="http://www.w3.org/2000/svg">
<text x="200" y="70" text-anchor="middle" font-family="Menlo,monospace" font-size="48" fill="#222">${code}</text>
<circle cx="${cx}" cy="${cy}" r="36" fill="#2f6fde"/><rect x="${sx! - 34}" y="${sy! - 34}" width="68" height="68" fill="#d9480f"/></svg></body>`
}

export function gradeProbe(expected: ProbeAnswer, text: string): boolean {
  try {
    const got = JSON.parse(text.match(/\{[\s\S]*\}/)![0])
    return got.code === expected.code && got.direction === expected.direction
  } catch { return false }
}

export type ProbeRecord = { agent: AgentId; passed: boolean; expected: ProbeAnswer; result: AgentResult }

export async function probe(agent: AgentId, model?: string, timeoutMs = 180_000): Promise<ProbeRecord> {
  const expected = randomAnswer()
  const dir = mkdtempSync(join(tmpdir(), 'glowui-probe-'))
  try {
    const image = join(dir, 'input.png')
    writeFileSync(image, await withBrowser(async (b) => (await openStatic(b, probeHtml(expected), { width: 400, height: 380 })).page.screenshot()))
    const result = await runAgent({ agent, model, timeoutMs, image, system: '你只负责回答关于图片的问题。', prompt: PROBE_PROMPT })
    return { agent, expected, result, passed: result.ok && gradeProbe(expected, result.text) }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}
