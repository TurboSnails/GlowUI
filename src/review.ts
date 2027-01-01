// 本地盲评：评分提交前，接口不返回方向之外的任何来源信息。
import { displayRunChange, themeChange } from './theme-proof.ts'
import { positions } from './positions.ts'
import { randomInt } from 'node:crypto'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { findDirection, merge } from './pipeline.ts'
import { inspectionPage } from './serve.ts'
import { listRuns, loadCase, runDir, runsDir, writeJson, type Run } from './store.ts'

export type Score = { readability: number; hierarchy: number; brand: number; finish: number; verdict: 'adopt' | 'partial' | 'reject'; note: string; at: string }
type Review = { labels: Record<string, string>; scores: Record<string, Score> }
const file = (id: string) => join(runsDir(id), 'review.json')
export const loadReview = (id: string): Review => (existsSync(file(id)) ? JSON.parse(readFileSync(file(id), 'utf8')) : { labels: {}, scores: {} })
const saveReview = (id: string, r: Review) => { mkdirSync(runsDir(id), { recursive: true }); writeJson(file(id), r) }

/** 首次出现时随机编号，之后保持不变。 */
function labelled(id: string): { review: Review; runs: Run[] } {
  const review = loadReview(id)
  const runs = listRuns(id).filter((r) => (r.kind === 'tune' || r.kind === 'merge' || r.kind === 'design') && r.status !== 'failed')
  const fresh = runs.filter((r) => !review.labels[r.id])
  for (let i = fresh.length - 1; i > 0; i--) { const j = randomInt(i + 1); [fresh[i], fresh[j]] = [fresh[j]!, fresh[i]!] }
  let n = Object.keys(review.labels).length
  for (const r of fresh) review.labels[r.id] = `方案 ${++n}`
  if (fresh.length) saveReview(id, review)
  return { review, runs }
}

export function reviewData(id: string) {
  const c = loadCase(id), { review, runs } = labelled(id)
  return {
    case: { id: c.id, title: c.title, viewport: c.viewport, source: c.source.kind },
    failed: listRuns(id).filter((r) => r.status === 'failed').length,
    candidates: runs.map((r) => {
      const score = review.scores[r.id] ?? null
      return {
        key: review.labels[r.id]!, direction: r.kind === 'merge' ? '组合版' : r.kind === 'design' ? '新设计' : findDirection(c, r.direction!).title + (r.screen ? ` 第${r.screen}屏` : ''),
        status: r.status, findings: r.findings, score, hasBefore: r.kind !== 'design',
        changes: r.changes.map((x, index) => ({ index, region: x.region, ...displayRunChange(r,index) })),
        reveal: score ? { run: r.id, kind: r.kind, mode: r.mode, agent: r.agent?.id, model: r.agent?.model ?? null, seconds: r.agent ? Math.round(r.agent.durationMs / 1000) : null } : null,
      }
    }).sort((a, b) => a.key.localeCompare(b.key, 'zh', { numeric: true })),
  }
}

const runOf = (id: string, key: string) => {
  const hit = Object.entries(loadReview(id).labels).find(([, v]) => v === key)
  if (!hit) throw new Error('没有这个方案')
  return hit[0]
}

export function saveScore(id: string, key: string, s: any): void {
  const n = (v: unknown) => { if (!Number.isInteger(v) || (v as number) < 1 || (v as number) > 5) throw new Error('评分需为 1 到 5 的整数'); return v as number }
  if (!['adopt', 'partial', 'reject'].includes(s?.verdict)) throw new Error('请选择结论')
  const run = runOf(id, key), review = loadReview(id)
  if (listRuns(id).find((r) => r.id === run)?.status === 'rejected' && s.verdict !== 'reject') throw new Error('未通过硬性检查的方案不能采用')
  review.scores[run] = { readability: n(s.readability), hierarchy: n(s.hierarchy), brand: n(s.brand), finish: n(s.finish), verdict: s.verdict, note: String(s.note ?? '').slice(0, 2000), at: new Date().toISOString() }
  saveReview(id, review)
}

async function body(req: IncomingMessage): Promise<any> {
  let s = ''
  for await (const d of req) { s += d; if (s.length > 1e6) throw new Error('请求过大') }
  return JSON.parse(s || '{}')
}

export function serve(id: string, port: number): Promise<{ url: string; close: () => void }> {
  loadCase(id)
  const page = inspectionPage('review')
  const json = (res: ServerResponse, code: number, v: unknown) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(v)) }
  const server = createServer(async (req, res) => {
    res.setHeader('connection', 'close') // 电脑睡眠再醒来时，浏览器可能复用已被服务端关掉的长连接而报错；本机请求不需要长连接。
    try {
      const host = req.headers.host ?? '', actual = (server.address() as { port: number }).port
      // 防 DNS 重绑定与跨站提交。
      if (host !== `127.0.0.1:${actual}` && host !== `localhost:${actual}`) return json(res, 403, { error: '拒绝访问' })
      if (req.method === 'POST' && req.headers.origin !== `http://${host}`) return json(res, 403, { error: '拒绝跨站请求' })
      const url = new URL(req.url!, `http://${host}`)
      if (req.method === 'GET' && url.pathname === '/') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': "default-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'" }); return res.end(page) }
      if (req.method === 'GET' && url.pathname === '/api/data') return json(res, 200, reviewData(id))
      if (req.method === 'GET' && (url.pathname === '/api/positions' || url.pathname === '/api/themeChange')) {
        if (url.searchParams.has('size')) throw new Error('盲评只显示主画面')
        const rid = runOf(id, url.searchParams.get('key') ?? '')
        const r = listRuns(id).find(y => y.id === rid && y.case === id)
        if (!r) throw new Error('没有这个方案')
        return json(res, 200, url.pathname === '/api/themeChange' ? themeChange(r,url.searchParams) : positions(r, url.searchParams.get('change')))
      }
      if (req.method === 'GET' && url.pathname === '/img') {
        const kind = url.searchParams.get('kind') ?? ''
        if (!['before', 'after', 'diff'].includes(kind)) return json(res, 404, { error: '没有这张图' })
        const p = join(runDir(id, runOf(id, url.searchParams.get('key') ?? '')), `${kind}.png`)
        if (!existsSync(p)) return json(res, 404, { error: '没有这张图' })
        res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'no-store' }); return res.end(readFileSync(p))
      }
      if (req.method === 'POST' && url.pathname === '/api/score') { const b = await body(req); saveScore(id, b.key, b.score); return json(res, 200, reviewData(id)) }
      if (req.method === 'POST' && url.pathname === '/api/merge') {
        const b = await body(req)
        const r = await merge(id, (b.picks as { key: string; indexes: number[] }[]).map((p) => ({ run: runOf(id, p.key), indexes: p.indexes })))
        labelled(id)
        return json(res, 200, { ...reviewData(id), created: loadReview(id).labels[r.id] ?? null, error: r.error?.message })
      }
      return json(res, 404, { error: '没有这个地址' })
    } catch (e) { return json(res, 400, { error: (e as Error).message }) }
  })
  return new Promise((ok, no) => { server.on('error', no); server.listen(port, '127.0.0.1', () => ok({ url: `http://127.0.0.1:${(server.address() as { port: number }).port}/`, close: () => { server.closeAllConnections(); server.close() } })) })
}
