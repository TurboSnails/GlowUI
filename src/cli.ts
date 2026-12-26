#!/usr/bin/env node
import { randomBytes } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { basename, extname, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { AGENTS, type AgentId } from './agents.ts'
import { withBrowser } from './browser.ts'
import { exportRun } from './export.ts'
import { accept, agentVersion, design, merge, rebuild, tune } from './pipeline.ts'
import { probe } from './probe.ts'
import { compareFiles } from './scene.ts'
import { serve } from './review.ts'
import { listRuns, loadCase, ROOT, saveCase, writeJson, type Case, type Run, type Source } from './store.ts'

const HELP = `GlowUI：设计新界面，或微调已经做好的界面

  glowui doctor [--probe] [--agent claude|codex|cursor]   检查 CLI 与浏览器；--probe 做一次真实读图测试
  glowui new <案例> --html 文件 | --url 地址 | --image 截图 | --brief 需求.md
         [--size 375x812] [--scale 2] [--platform web|android|ios] [--lock 选择器]... [--private]

  已有界面：
  glowui tune <案例> --dir type,color,surface --agent claude [--mode patch|html] [--via direct,openui] [--notes 文字]
         [--from 运行 --scope 选择器]                      在某一版上只改一个局部
  glowui rebuild <案例> --agent claude                     截图 → 可编辑基线（需 accept 确认）

  新界面：
  glowui design <案例> --agent claude [--concept 主张]...  需求 → 整页初稿（每个主张一版）

  glowui accept <案例> <运行>                              确认某版为基线，之后可以 tune
  glowui review <案例> [--port 4310]                       并排、切换、滑动对比与盲评
  glowui merge <案例> 运行[:序号,序号] ...                 组合不同方案的改动
  glowui export <案例> <运行>                              导出截图、CSS 和改动清单
  glowui list <案例>

  glowui check <改动前> <改动后> [--allow 选择器或 testTag]...
         独立检查，不需要案例。支持 .html、Roborazzi 的 .uitree.json（同名 .png）、.png
         退出码：0 通过，2 不通过，3 需人工确认

--agent 必填，只用你指定的 CLI，失败不会换成别的。`

const { values: v, positionals: [cmd, caseId, ...rest] } = parseArgs({
  allowPositionals: true,
  options: {
    html: { type: 'string' }, url: { type: 'string' }, image: { type: 'string' }, brief: { type: 'string' },
    size: { type: 'string', default: '375x812' }, scale: { type: 'string', default: '2' }, platform: { type: 'string', default: 'web' },
    title: { type: 'string' }, lock: { type: 'string', multiple: true, default: [] }, private: { type: 'boolean' }, 'wait-for': { type: 'string' }, origin: { type: 'string', default: 'device' },
    dir: { type: 'string', default: 'type' }, agent: { type: 'string' }, mode: { type: 'string', default: 'patch' }, model: { type: 'string' },
    notes: { type: 'string' }, from: { type: 'string' }, scope: { type: 'string' }, concept: { type: 'string', multiple: true }, via: { type: 'string', default: 'direct' }, allow: { type: 'string', multiple: true, default: [] }, json: { type: 'boolean' }, timeout: { type: 'string', default: '600' },
    port: { type: 'string', default: '4310' }, probe: { type: 'boolean' }, help: { type: 'boolean', short: 'h' },
  },
})
const oneOf = <T extends string>(x: string | undefined, list: readonly T[], name: string): T => { if (!list.includes(x as T)) throw new Error(`${name} 需为 ${list.join('、')}`); return x as T }
const agent = (): AgentId => oneOf(v.agent, AGENTS, '--agent')
const need = (x: string | undefined, what: string) => { if (!x) throw new Error(`缺少${what}\n\n${HELP}`); return x }

function show(r: Run) {
  const tag = { candidate: '可评审', rejected: '淘汰', failed: '失败' }[r.status]
  console.log(`${r.id}  ${tag}  ${r.kind}${r.direction ? ' ' + r.direction : ''}${r.mode === 'html' ? ` html/${r.generator}` : ''}${r.changes.length ? `  ${r.changes.length} 处改动` : ''}${r.agent ? `  ${Math.round(r.agent.durationMs / 1000)}s ${r.agent.model ?? r.agent.id + ' 模型未确认'}` : ''}`)
  if (r.error) console.log(`  [${r.error.kind}] ${r.error.message}`)
  for (const f of r.findings) console.log(`  ${f.level === 'fail' ? '✗' : '?'} ${f.message}`)
  if (r.rejectedChanges?.length) console.log(`  已挡下 ${r.rejectedChanges.length} 条越界改动`)
}

async function doctor() {
  console.log(`目录      ${ROOT}\nNode      ${process.version}`)
  console.log(`Chrome    ${await withBrowser(async (b) => b.version()).catch((e) => `不可用：${e.message.split('\n')[0]}`)}`)
  for (const a of v.agent ? [agent()] : AGENTS) {
    console.log(`${a.padEnd(9)} ${agentVersion(a)}`)
    if (!v.probe) continue
    const r = await probe(a, v.model), dir = join(ROOT, 'runs', '_probe')
    mkdirSync(dir, { recursive: true })
    writeJson(join(dir, `${Date.now()}-${a}.json`), { agent: a, passed: r.passed, expected: r.expected, answer: r.result.text, failure: r.result.failure, error: r.result.error, model: r.result.model, durationMs: r.result.durationMs })
    console.log(`          读图${r.passed ? '通过' : '未通过'}，${(r.result.durationMs / 1000).toFixed(1)}s${r.result.error ? `，[${r.result.failure}] ${r.result.error}` : ''}`)
    if (!r.passed) process.exitCode = 1
  }
}

function create(id: string) {
  const given = (['html', 'url', 'image', 'brief'] as const).filter((k) => v[k])
  if (given.length !== 1) throw new Error('--html、--url、--image、--brief 需要且只能给一个')
  const kind = given[0]!, dir = join(ROOT, v.private ? 'private' : 'cases', id)
  if (existsSync(join(ROOT, 'cases', id)) || existsSync(join(ROOT, 'private', id))) throw new Error(`案例 ${id} 已存在，换个名字以免混淆旧结果`)
  const size = v.size!.match(/^(\d+)x(\d+)$/)
  if (!size) throw new Error('--size 格式为 375x812')
  let source: Source
  if (kind === 'url') {
    const u = new URL(v.url!)
    if (!/^https?:$/.test(u.protocol)) throw new Error('--url 只支持 http 和 https')
    source = { kind, url: u.href, ...(v['wait-for'] ? { waitFor: v['wait-for'] } : {}) }
  } else {
    const file = resolve(v[kind]!)
    if (!existsSync(file)) throw new Error(`找不到 ${file}`)
    if (kind === 'image' && !/\.(png|jpe?g)$/i.test(file)) throw new Error('--image 只支持 PNG 和 JPG')
    const name = kind === 'image' ? 'reference' + extname(file).toLowerCase() : kind === 'html' ? 'source.html' : 'brief.md'
    mkdirSync(dir, { recursive: true })
    copyFileSync(file, join(dir, name))
    source = kind === 'image' ? { kind, path: name, origin: oneOf(v.origin, ['device', 'reconstructed', 'fixture'], '--origin'), regions: [] } : { kind, path: name }
    if (kind === 'html') console.log(`只复制了 ${basename(file)}。它引用的本地图片和样式请放进 ${dir}`)
  }
  const c: Case = { id, title: v.title ?? id, source, viewport: { width: +size[1]!, height: +size[2]!, scale: Number(v.scale) }, locked: v.lock!, platform: oneOf(v.platform, ['web', 'android', 'ios'], '--platform') }
  saveCase(c, dir)
  console.log(`已创建 ${dir}`)
  if (kind === 'image') console.log('照片、标志、图标等请在 case.json 的 source.regions 里标出 {id,x,y,w,h}，会直接裁用原图。')
}

async function main() {
  if (v.help || !cmd) return console.log(HELP)
  if (cmd === 'doctor') return doctor()
  if (cmd === 'check') {
    const r = await compareFiles(resolve(need(caseId, '改动前的文件')), resolve(need(rest[0], '改动后的文件')), v.allow!, v.size!)
    if (v.json) console.log(JSON.stringify(r, null, 2))
    else { console.log({ pass: '通过', fail: '不通过', manual: '需人工确认' }[r.verdict]); for (const f of r.findings) console.log(`  ${f.level === 'fail' ? '✗' : '?'} ${f.message}`) }
    process.exitCode = { pass: 0, fail: 2, manual: 3 }[r.verdict]
    return
  }
  const id = need(caseId, '案例名'), common = { model: v.model, notes: v.notes, timeoutMs: Number(v.timeout) * 1000 }
  const done = (runs: Run[]) => { runs.forEach(show); if (runs.every((r) => r.status === 'failed')) process.exitCode = 1 }
  switch (cmd) {
    case 'new': return create(id)
    case 'tune': { const a = agent(), mode = oneOf(v.mode, ['patch', 'html'], '--mode'); const vias = v.via!.split(',').map((x) => oneOf(x, ['direct', 'openui'] as const, '--via'))
      return done(await Promise.all(v.dir!.split(',').flatMap((direction) => { const pairId = vias.length > 1 ? randomBytes(4).toString('hex') : undefined; return vias.map((via) => tune(id, { ...common, agent: a, direction, mode, via, pairId, parent: v.from, scope: v.scope })) }))) }
    case 'rebuild': return done([await rebuild(id, { ...common, agent: agent() })])
    case 'design': { const a = agent(); return done(await Promise.all((v.concept ?? [undefined]).map((concept) => design(id, { ...common, agent: a, concept })))) }
    case 'accept': return console.log(`基线已更新：${accept(id, need(rest[0], '运行编号'))}`)
    case 'merge': return done([await merge(id, rest.map((p) => { const [run, idx] = p.split(':'); return { run: run!, ...(idx ? { indexes: idx.split(',').map(Number) } : {}) } }))])
    case 'export': return console.log(exportRun(id, need(rest[0], '运行编号')))
    case 'list': { loadCase(id); const all = listRuns(id); all.forEach(show); if (!all.length) console.log('还没有运行记录'); return }
    case 'review': { const s = await serve(id, Number(v.port)); return console.log(`评审页：${s.url}\n按 Ctrl+C 结束`) }
    default: throw new Error(`没有这个命令：${cmd}\n\n${HELP}`)
  }
}
main().catch((e) => { console.error(e.message); process.exitCode = 1 })
