// 本机网页共用的服务：只听本机地址，拒绝其他网站发来的请求。
import { publicReadingField } from './reading.ts'
import { colorMath } from './color-math.ts'
import { locationLabels } from './check.ts'
import { compareVariants, variantGaps } from './variants.ts'
import { changeCrop } from './change-crop.ts'
import { checkedGapProof, gapSampleText } from './target-spacing.ts'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { existsSync, readFileSync } from 'node:fs'

export const appMark = '<svg class="brand-mark" aria-hidden="true" width="512" height="512" viewBox="0 0 1024 1024"><rect x="100" y="100" width="824" height="824" rx="186" fill="#b4421c"/><rect x="270" y="290" width="484" height="76" rx="38" fill="#fff"/><rect x="270" y="434" width="330" height="76" rx="38" fill="#fff" opacity=".6"/><rect x="270" y="578" width="196" height="156" rx="44" fill="#fff" opacity=".35"/><circle cx="650" cy="656" r="104" fill="#fff"/></svg>'

export function workbenchPage(name:'home'|'lab'|'studio'|'review') {
  return readFileSync(new URL(`./${name}.html`, import.meta.url), 'utf8')
    .replace('/* workbench */',()=>readFileSync(new URL('./workbench.css',import.meta.url),'utf8'))
    .replace('<!-- app mark -->',appMark)
}

export function inspectionPage(name: 'lab' | 'studio' | 'review') {
  const part = ['locations', 'change-view', ...(name === 'review' ? [] : ['image-slider', 'color-preview', 'reading', 'report', 'design-audit', 'variants']), ...(name === 'studio' ? ['combination','consistency'] : [])].map(file => readFileSync(new URL(`./${file}.html`, import.meta.url), 'utf8')).join('\n')
  const tools = part.replace('/* changeCrop */', () => changeCrop.toString())
    .replace('/* gapSampleText */', () => gapSampleText.toString()+'\n'+checkedGapProof.toString())
    .replace('/* variantGaps */', () => variantGaps.toString())
    .replace('/* compareVariants */', () => compareVariants.toString())
    .replace('/* colorMath */', () => colorMath.toString())
    .replace('/* locationLabels */', () => JSON.stringify(locationLabels))
  return workbenchPage(name)
    .replace('/* comparison sizes */', () => readFileSync(new URL('./comparison-sizes.css',import.meta.url),'utf8'))
    .replace('<!-- inspection tools -->', () => tools)
}

export const json = (res: ServerResponse, code: number, v: unknown): void => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(v,publicReadingField)) }
export function image(res: ServerResponse, file: string): void {
  if (!existsSync(file)) return json(res, 404, { error: '没有这张图' })
  res.writeHead(200, { 'content-type': file.endsWith('.jpg') ? 'image/jpeg' : 'image/png', 'cache-control': 'no-store' }); res.end(readFileSync(file))
}
async function body(req: IncomingMessage, limit = 1e6): Promise<any> {
  req.setEncoding('utf8')
  let s = ''
  for await (const d of req) { s += d; if (s.length > limit) throw new Error('请求过大') }
  return JSON.parse(s || '{}')
}

export type Served = { port: number; url: string; /** 最近一次有网页来访的时间。 */ seen: () => number; close: () => void }

/** 较长的只读检查逐条返回小型 JSON，不在服务器上保留结果。 */
export class JsonStream {
  run:(send:(value:unknown)=>void, disconnected:()=>boolean)=>Promise<void>
  constructor(run:JsonStream['run']) {this.run=run}
  async write(res:ServerResponse) {
    res.writeHead(200,{'content-type':'application/x-ndjson; charset=utf-8','cache-control':'no-store'})
    const send=(value:unknown)=>{if (!res.destroyed) res.write(JSON.stringify(value,publicReadingField)+'\n')}
    try {await this.run(send,()=>res.destroyed)}
    catch {send({error:'检查中断，请重新检查。'})}
    finally {res.end()}
  }
}
/** page 是首页的 HTML；get 处理其余 GET，处理了就返回 true；actions 对应 POST /api/<名字>，返回值作为应答。 */
export async function serve(o: { port: number; limit?: number; page: string | Buffer; get: (url: URL, res: ServerResponse) => boolean | Promise<boolean>; actions: Record<string, (b: any) => unknown> }): Promise<Served> {
  let seen = performance.now()
  const server = createServer(async (req, res) => {
    res.setHeader('connection', 'close') // 电脑睡眠再醒来时，浏览器可能复用已被服务端关掉的长连接而报错；本机请求不需要长连接。
    try {
      const host = req.headers.host ?? '', actual = (server.address() as { port: number }).port
      // 防 DNS 重绑定与跨站提交。
      if (host !== `127.0.0.1:${actual}` && host !== `localhost:${actual}`) return json(res, 403, { error: '拒绝访问' })
      if (req.method === 'POST' && req.headers.origin !== `http://${host}`) return json(res, 403, { error: '拒绝跨站请求' })
      seen = performance.now()
      const url = new URL(req.url!, `http://${host}`)
      if (req.method === 'GET' && url.pathname === '/') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': "default-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'" }); return void res.end(o.page) }
      if (req.method === 'GET' && await o.get(url, res)) return
      const act = req.method === 'POST' ? url.pathname.match(/^\/api\/(\w+)$/)?.[1] : undefined
      if (act && Object.hasOwn(o.actions, act)) {
        const result=await o.actions[act]!(await body(req, o.limit))
        if (result instanceof JsonStream) return result.write(res)
        return json(res,200,result ?? {})
      }
      return json(res, 404, { error: '没有这个地址' })
    } catch (e) { return json(res, 400, { error: (e as Error).message }) }
  })
  await new Promise<void>((ok, no) => { server.on('error', no); server.listen(o.port, '127.0.0.1', ok) })
  const port = (server.address() as { port: number }).port
  return { port, url: `http://127.0.0.1:${port}/`, seen: () => seen, close: () => { server.closeAllConnections(); server.close() } }
}
