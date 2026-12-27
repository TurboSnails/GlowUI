// 离线检查报告只组合保存过的检查，不打开网站、不执行方案代码。文字版不读取截图。
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { mainPositions, type ChangePosition } from './positions.ts'
import { changeList, escape, fullImage, type Evidence } from './report-changes.ts'
import { recheckResult } from './recheck.ts'
import { locationLabels, type Finding } from './check.ts'
import { comparisonExamples, comparisonText, type FitComparison } from './fit-comparison.ts'
import { readingDir, readingModes, type ReadingReport } from './reading.ts'
import { fitDir, runDir, savedFit, storedPath, type Case, type Run } from './store.ts'

type Section = {
  fitKey?: string
  title: string
  size: string
  date?: string | number
  findings: Finding[]
  rejected?: boolean
  shot?: string
  before?: string
  command?: string
  delta?: FitComparison
  comparison?: { main:boolean; rows?:ChangePosition[][]; old?:boolean }
}
function data<T>(file: string): T | undefined {
  if (existsSync(storedPath(file))) return JSON.parse(readFileSync(file, 'utf8'))
}
const sizeLabel = (key: string, screen?: number) => key.replace('x', '×').replace('-dark', '') + (key.endsWith('-dark') ? ' 深色' : ' 浅色') + (screen ? ` · 第 ${screen} 屏` : '')
const keyFor = (w: number, h: number, dark: boolean) => `${w}x${h}${dark ? '-dark' : ''}`
const argsFor = (key: string) => ' --size ' + key.replace('-dark', ' --dark')
function sections(c: Case, run: Run | undefined, project: boolean, changes: boolean, images: boolean) {
  const list: Section[] = [], target = c.id + (run ? ' ' + run.id : '')
  if (run) {
    if (run.status === 'failed') throw new Error('请选择有结果的方案')
    const dir = runDir(c.id, run.id)
    const key = keyFor(c.viewport.width, c.viewport.height, c.colorScheme === 'dark')
    list.push({ title: '方案生成时', size: sizeLabel(key, run.screen ?? c.screen ?? 1), date: run.createdAt, findings: run.findings,
      comparison: changes ? {main:true,...mainPositions(run,images)} : undefined,
      rejected: run.status === 'rejected', shot: join(dir, 'after.png'), before: run.kind === 'design' ? undefined : join(dir, 'before.png') })
  }
  const fit = fitDir(c.id, run?.id)
  // 项目页只导出本页当前列出的尺寸。命令行和单页还包含逐次追加的尺寸。
  const previous = new Map(run?.fit?.map(f => [f.size, f]))
  const keys = new Set(previous.keys())
  if (!project && existsSync(storedPath(fit))) for (const name of readdirSync(fit)) keys.add(name)
  for (const key of [...keys].sort((a,b) => a.localeCompare(b, 'en', { numeric: true }))) {
    if (!/^\d+x\d+(-dark)?$/.test(key)) continue
    const path = join(fit, key), old = previous.get(key)
    const check = savedFit(path, data) ?? (old && { ...old, screen: undefined, checkedAt: undefined })
    if (!check) continue
    const available = check.shot && (!project || old?.shot) && !check.findings.some(f => f.rule === 'unstable_page')
    const delta = !run && 'delta' in check ? check.delta : undefined
    list.push({ fitKey:key, title: delta ? '原尺寸复查' : '换尺寸', size: sizeLabel(key, check.screen), date: check.checkedAt, findings: check.findings, delta,
      comparison: changes ? {main:false, rows: available && 'positions' in check ? check.positions : undefined} : undefined,
      command: 'glowui fit ' + target + argsFor(key), shot: available ? join(path, 'after.png') : undefined,
      before: (available && run && run.kind !== 'design') || delta?.shot ? join(path, 'before.png') : undefined })
  }
  const dir = readingDir(c.id, run?.id), report = data<ReadingReport>(join(dir, 'report.json'))
  if (report) {
    const key = keyFor(report.width, report.height, report.dark)
    for (const mode of readingModes) {
      const test = report.tests.find(t => t.mode === mode)
      if (test) list.push({ title: mode === 'large' ? '字号 200%' : '加大间距', size: sizeLabel(key, report.screen),
        date: report.checkedAt, findings: test.findings, command: 'glowui reading ' + target + argsFor(key),
        shot: join(dir, mode + '.png'), before: join(dir, 'normal.png') })
    }
  }
  if (!list.length) throw new Error('请先检查原页面的尺寸、大字和间距，或指定一个方案')
  return { list, review: run && recheckResult(run, report) }
}

const verdicts = ['不通过', '无法判断', '待确认', '未发现问题']
function rank(s: Section) {
  if (s.findings.some(f => ['too-wide', 'unstable_page'].includes(f.rule))) return 1
  if (s.rejected || s.findings.some(f => f.level === 'fail')) return 0
  return s.findings.length || s.delta?.reason ? 2 : 3
}
const dateLabel = (date?: number | string) => date ? new Date(date).toLocaleString('zh-CN', { hour12: false, timeZone: 'UTC' }) + ' UTC' : '时间未记录'

/** 同一张原字号截图只嵌入一次。用页内链接和 :target 标位置，离线阅读无需运行脚本。 */
function render(c: Case, run: Run | undefined, { list, review }: ReturnType<typeof sections>, images: boolean) {
  const pictures = new Map<string, { id: string; src: string; marks: string[]; ratio:number }>()
  let remaining = 64 * 1024 * 1024
  function image(path?: string) {
    if (!images || !path) return
    const previous = pictures.get(path)
    if (previous) return previous
    if (!existsSync(storedPath(path))) return
    const stat = statSync(path)
    if (!stat.isFile()) return
    remaining -= stat.size
    if (remaining < 0) throw new Error('截图总计超过 64 MB，请保存不带截图的报告')
    const png = readFileSync(path)
    if (png.length < 24 || png.toString('hex', 0, 8) !== '89504e470d0a1a0a') return
    const width = png.readUInt32BE(16), height = png.readUInt32BE(20)
    if (!width || !height) return
    const pic = { id: 'pic-' + pictures.size, ratio:width/height, src: png.toString('base64'), marks: [] as string[] }
    pictures.set(path, pic)
    return pic
  }
  const changed = (s: Section) => Boolean(s.delta?.added.count || s.delta?.absent.count || s.delta?.overflow)
  list.sort((a,b) => rank(a) - rank(b) || Number(changed(b)) - Number(changed(a)))
  const rows = list.map((s, i) => {
    const reading = s.before?.endsWith('normal.png'), shot = image(s.shot), before = image(s.before)
    const entries = s.findings.map((f, j) => {
      const places = f.locations?.map(({ path, box, source, neighbor, pointer, annotation }, k) => {
        const id = `place-${i}-${j}-${k}`
        // 同一个宽度可能已经重查过。只从此次报告里取同一批的图。
        const other = neighbor && s.date ? list.find(x => x.fitKey === neighbor && x.date === s.date) : undefined
        const pic = neighbor ? image(other?.shot) : source === 'normal' || source === 'previous' ? before : shot
        const kind = annotation ? locationLabels[annotation] : pointer ? locationLabels[pointer] : ''
        const label = kind ? '查看' + kind : neighbor ? '查看 ' + parseInt(neighbor,10) + 'px 位置' :
          source === 'previous' ? '查看对照位置' : source === 'normal' ? '查看原位置' : '查看位置'
        const code = `<code>${escape(path)}</code>`
        if (!pic || !box || ![box.x, box.y, box.w, box.h].every(n => Number.isFinite(n) && n >= 0 && n <= 100)) return (kind ? kind + '　' : '') + code
        pic.marks.push(`<a ${annotation === 'hint' || pointer === 'blocker' || pointer === 'ancestor' || pointer === 'hit' ? 'class="blocker" ' : ''}id="${id}" tabindex="-1" href="#from-${id}" aria-label="返回问题 · ${escape(path)}" style="left:${box.x}%;top:${box.y}%;width:${box.w}%;height:${box.h}%"></a>`)
        return `<a class="location" id="from-${id}" href="#${id}">${label} ↗　${code}</a>`
      }).join('') ?? ''
      const label = f.rule === 'unstable_page' || f.rule === 'too-wide' ? '无法判断' : f.level === 'fail' ? '不通过' : '待确认'
      return `<li><small>${label} · ${escape(f.rule)}</small>${escape(f.message)}${places}</li>`
    }).join('')
    return { s, i, shot, before, reading, entries }
  })
  // 目录按检查结论排序，改动清单固定先看主画面，再按宽度对照。
  const evidence: Evidence[] = rows.flatMap(({s,i,shot,before})=>s.comparison ? [{
    ...s.comparison, title:(s.comparison.main?'主画面 · ':'')+s.size, section:i, before, after:shot,
    warning:rank(s)<2 ? verdicts[rank(s)] : undefined,
  }] : []).sort((a,b)=>Number(b.main)-Number(a.main) || a.title.localeCompare(b.title,'zh',{numeric:true}))
  const ledger = run && evidence.length ? changeList(run,evidence,images) : ''
  const used = new Set<string>()
  function figure(pic: ReturnType<typeof image>, label: string, compare=false) {
    if (!pic) return `<p>${label}截图不可用</p>`
    if (used.has(pic.id)) return `<p><a href="#${pic.id}">查看同次检查的${label}截图</a></p>`
    used.add(pic.id)
    const source = compare ? fullImage(pic,label) : `<img alt="${label}截图" src="data:image/png;base64,${pic.src}">`
    return `<figure id="${pic.id}"><figcaption>${label}</figcaption><div${compare ? ` style="width:min(100%,${pic.ratio*80}vh)"` : ''}>${source}${pic.marks.join('')}</div></figure>`
  }
  const content = rows.map(({ s, i, shot, before, reading, entries }) => {
    const status = rank(s)
    const delta = s.delta, examples = delta ? comparisonExamples(delta) : []
    return `<section id="check-${i}" tabindex="-1">
      <div class="bar"><strong class="v${status}">${verdicts[status]}</strong><span>${dateLabel(s.date)}</span><a href="#top">回到目录 ↑</a>${s.comparison ? '<a class="back-changes" href="#changes">改动清单 ↑</a>' : ''}</div>
      <h2>${s.title} <span>${escape(s.size)}</span></h2>
      ${s.command ? `<code class="cmd">${escape(s.command)}</code>` : ''}
      ${delta ? `<p>对照时间 ${dateLabel(delta.checkedAt)}<br><strong>${escape(comparisonText(delta))}</strong></p>
        ${examples.length ? `<details><summary>按规则和位置核对，每类最多三处</summary>${examples.map(ex => `<p>${escape(ex)}</p>`).join('')}</details>` : ''}` : ''}
      ${reading ? `<p>${s.title === '字号 200%' ? '保持视口宽度，将各元素的字号翻倍。' : '将行高、段后距、字距和词距分别提高到至少 1.5、2、0.12 和 0.16 倍字号。'}只报告新增问题。</p>` : ''}
      ${entries ? `<ol>${entries}</ol>` : `<p>${verdicts[status]}</p>`}
      ${images ? `<div class="shots">${s.before ? figure(before, reading ? '原字号' : delta ? '对照' : '改前', !!s.comparison) : ''}${figure(shot, reading ? s.title : delta ? '本次' : run ? '方案' : '原页面', !!s.comparison)}</div>` : ''}
    </section>`
  }).join('')
  const title = escape(c.title), count = list.filter(s => rank(s) < 3).length
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
    <meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} · 检查报告</title>
    <style>${readFileSync(new URL('./report.css', import.meta.url), 'utf8')}</style></head>
    <body><main id="top" tabindex="-1"><header><div class="bar"><b>GlowUI　/　检查报告</b><span>${images ? '附可用截图' : '纯文字版'}</span></div>
    <h1>${title}</h1><p>${escape(c.id)}　/　${run ? '方案 ' + escape(run.id) : '原页面'}　·　${list.length} 项检查，${count} 项需要复核</p></header>
    ${review ? `<h2>按原设置复查</h2><p>${review.error ? '复查未完成，下方保留已有的检查记录。' : '已复查 ' + review.covered + '/' + review.total + ' 项尺寸和阅读设置，其中 ' + review.flagged + ' 项有提示。'}</p>
    ${review.results.length ? `<ol>${review.results.map(t => `<li><small>${escape(t.label)}</small>${escape(t.issue)}　<strong>${escape(t.status)}</strong></li>`).join('')}</ol>` : ''}` : ''}
    ${ledger ? `<p><a class="jump" href="#changes">查看 ${run!.changes.length} 条样式改动及各尺寸实测值 ↓</a></p>` : ''}
    <nav aria-label="检查目录">${list.map((s,i) => `<a href="#check-${i}"><strong class="v${rank(s)}">${verdicts[rank(s)]}</strong><span>${s.title}</span><span>${escape(s.size)}${s.delta ? `<small>${escape(comparisonText(s.delta))}</small>` : ''}</span></a>`).join('')}</nav>
    <p>仅汇总已保存的结果。各项可能在不同时间检查，复查命令需要原案例和相应运行记录。自动检查不能证明符合无障碍标准。${images ? '点元素路径可标出位置，点标记返回。' : ''}</p>
    ${ledger}${content}</main></body></html>`
}

export function saveReport(c: Case, run: Run | undefined, images: boolean, options: boolean | {project?: boolean; changes?: boolean} = {}) {
  const {project=false,changes=false} = typeof options === 'boolean' ? {project:options} : options
  if (changes && !run?.changes.length) throw new Error('请指定有逐条样式改动的方案')
  if (run && run.case !== c.id) throw new Error('方案与案例不匹配')
  const html = render(c, run, sections(c, run, project, changes, images), images)
  const dir = run ? runDir(c.id, run.id) : readingDir(c.id)
  const out = storedPath(join(dir, 'checks' + (changes ? '-changes' : '') + (images ? '-images' : '') + '.html'))
  if (!run) mkdirSync(dir, { recursive:true })
  const tmp = join(dir, randomUUID() + '.tmp')
  writeFileSync(tmp, html, { flag: 'wx', mode: 0o600 })
  try { renameSync(tmp, out) } finally { rmSync(tmp, { force: true }) }
  return out
}
