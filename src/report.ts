// 离线检查报告只组合保存过的检查，不打开网站、不执行方案代码。文字版不读取截图。
import { existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs'
import { reportHead, reportMedia, saveHtml } from './report-media.ts'
import { join } from 'node:path'
import { themeFiles, themeName } from './theme-proof.ts'
import { mainPositions, type ChangePosition } from './positions.ts'
import { checkedGapProof, type GapProof } from './target-spacing.ts'
import { changeList, escape, gapRecord, type Evidence } from './report-changes.ts'
import { recheckResult } from './recheck.ts'
import { locationLabels, type Finding } from './check.ts'
import { comparisonExamples, comparisonText, type FitComparison } from './fit-comparison.ts'
import { readingDir, readingHistory, readingModes, type ReadingReport } from './reading.ts'
import { fitDir, runDir, savedFit, storedPath, type Case, type Run, type ThemeRecord } from './store.ts'

type Section = {
  primary?: boolean
  proof?: GapProof
  designAudit?: Run['designAudit']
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
function sections(c: Case, run: Run | undefined, project: boolean, changes: boolean, images: boolean, readings: boolean) {
  const list: Section[] = [], target = c.id + (run ? ' ' + run.id : '')
  if (run) {
    if (run.status === 'failed') throw new Error('请选择有结果的方案')
    const dir = runDir(c.id, run.id)
    const proof = checkedGapProof(run.designRepair?.gapProof)
    const key = proof ? keyFor(proof.width,proof.height,proof.dark) : keyFor(c.viewport.width, c.viewport.height, c.colorScheme === 'dark')
    const theme = run.themeProof?.find(p=>p.mode==='page') ?? run.themeProof?.[0]
    const size = theme ? themeSize(c,run,theme,true) : sizeLabel(key,proof?.screen ?? run.screen ?? c.screen ?? 1)
    list.push({ primary:true, proof, title: '方案生成时', size, date: run.createdAt, findings: run.findings, designAudit:run.designAudit,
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
      designAudit: run && 'designAudit' in check ? check.designAudit : undefined,
      comparison: changes ? {main:false, rows: available && 'positions' in check ? check.positions : undefined} : undefined,
      command: 'glowui fit ' + target + argsFor(key), shot: available ? join(path, 'after.png') : undefined,
      before: (available && run && run.kind !== 'design') || delta?.shot ? join(path, 'before.png') : undefined })
  }
  const dir = readingDir(c.id, run?.id), report = data<ReadingReport>(join(dir, 'report.json'))
  const stored = report && readings ? readingHistory(dir) : []
  for (const item of report ? [{key:'',report},...stored] : []) {
    const folder=item.key ? join(dir,'history',item.key) : dir
    const r=item.report, key=keyFor(r.width,r.height,r.dark)
    const screen=run?.screen ?? c.screen ?? 1
    const extra=(!r.dark && c.colorScheme==='dark' ? ' --light' : '') + (screen!==r.screen ? ' --screen '+r.screen : '')
    const label=sizeLabel(key,r.screen)+(stored.length ? item.key ? ' · 历史' : ' · 最新' : '')
    if (r.contrast?.findings.length) list.push({title:'原字号对比度',size:label,
      date:r.checkedAt,findings:r.contrast.findings,command:'glowui reading '+target+argsFor(key)+extra,
      shot:join(folder,'normal.png')})
    for (const mode of readingModes) {
      const test=r.tests.find(t=>t.mode===mode)
      if (test) list.push({ title: mode === 'large' ? '字号 200%' : '加大间距', size:label,
        date:r.checkedAt, findings:test.findings, command:'glowui reading '+target+argsFor(key)+extra,
        shot:join(folder,mode+'.png'), before:join(folder,'normal.png') })
    }
  }
  if (!list.length) throw new Error('请先检查原页面的尺寸、大字和间距，或指定一个方案')
  return { list, review: run && recheckResult(run, report, stored.map(item => item.report), !readings) }
}

const verdicts = ['不通过', '无法判断', '待确认', '未发现问题']
function rank(s: Section) {
  if (s.findings.some(f => ['too-wide', 'unstable_page'].includes(f.rule))) return 1
  if (s.rejected || s.findings.some(f => f.level === 'fail')) return 0
  return s.findings.length || s.delta?.reason ? 2 : 3
}
const dateLabel = (date?: number | string) => date ? new Date(date).toLocaleString('zh-CN', { hour12: false, timeZone: 'UTC' }) + ' UTC' : '时间未记录'

function themeSize(c:Case,run:Run,item:ThemeRecord,main=false) {
  const {width,height,screen,systemDark}=item.capture ?? {
    ...c.viewport,screen:run.screen ?? c.screen ?? 1,systemDark:c.colorScheme==='dark'
  }
  const name=themeName({mode:item.mode,dark:main?!item.dark:item.dark})
  const system=item.mode==='page' ? (systemDark?' · 系统深色':' · 系统浅色') : ''
  return `${name}${system} · ${width}×${height} · 第 ${screen} 屏`
}

// 同一次出稿的补充画面不单独计作检查。每组图只嵌入一次，只给对应的改动追加实测值。
function themeViews(c:Case,run:Run,media:ReturnType<typeof reportMedia>,images:boolean,changes:boolean) {
  const evidence:Evidence[]=[]
  if (!images && !changes) return {evidence,html:''}
  const html=(run.themeProof ?? []).map(item=>{
    const files=themeFiles(run,item),name=themeName(item),section='theme-'+item.mode
    const title=themeSize(c,run,item)
    const picture=(side:'before'|'after')=>{
      if (!images) return
      const pic=item[side] && media.image(files[side],item[side])
      if (!pic) throw new Error('主题截图或位置已变化，请重新检查')
      return pic
    }
    const before=picture('before'),after=picture('after')
    if (changes) evidence.push({main:false,title,section,before,after,rows:files.positions(),theme:{name,indexes:item.indexes}})
    const method=item.mode==='page'?'模拟页面主题开关，系统配色保持不变':'切换浏览器的系统配色偏好'
    return `<div class="theme-shots" id="${section}" tabindex="-1">
      <div class="bar"><h3>${escape(title)}</h3>${changes?'<a href="#changes">改动清单 ↑</a>':''}</div>
      <p>${method}。主画面中保持原色的文字在这里发生了变化。</p>
      ${images?`<div class="shots">${media.figure(before,name+'改前',changes)}${media.figure(after,name+'改后',changes)}</div>`:''}
    </div>`
  }).join('')
  return {evidence,html}
}

/** 同一张原字号截图只嵌入一次。用页内链接和 :target 标位置，离线阅读无需运行脚本。 */
function render(c: Case, run: Run | undefined, { list, review }: ReturnType<typeof sections>, images: boolean) {
  const media=reportMedia(images)
  const {image,figure,position}=media
  const changed = (s: Section) => Boolean(s.delta?.added.count || s.delta?.absent.count || s.delta?.overflow)
  list.sort((a,b) => rank(a) - rank(b) || Number(changed(b)) - Number(changed(a)))
  const rows = list.map((s, i) => {
    const reading = s.before?.endsWith('normal.png'), shot = image(s.shot,s.proof?.shot), before = image(s.before)
    const entries = s.findings.map((f, j) => {
      const positions=f.locations?.flatMap(p=>{
        if (!reading || !before || !p.normalBox) return [p]
        const normal:typeof p={path:p.path,box:p.normalBox,source:'normal'}
        return p.box && shot ? [normal,p] : [normal]
      })
      const places = positions?.map(({ path, box, source, neighbor, pointer, annotation, normalBox }, k) => {
        const id = `place-${i}-${j}-${k}`
        // 同一个宽度可能已经重查过。只从此次报告里取同一批的图。
        const other = neighbor && s.date ? list.find(x => x.fitKey === neighbor && x.date === s.date) : undefined
        const pic = neighbor ? image(other?.shot) : source === 'normal' || source === 'previous' ? before : shot
        const kind = annotation ? locationLabels[annotation] : pointer ? locationLabels[pointer] : ''
        const label = kind ? '查看' + kind : neighbor ? '查看 ' + parseInt(neighbor,10) + 'px 位置' :
          source === 'previous' ? '查看对照位置' : source === 'normal' ? '查看原位置' : normalBox && reading ? '查看'+s.title+'时的位置' : '查看位置'
        return position(pic,{path,box,pointer,annotation},id,label,kind)
      }).join('') ?? ''
      const label = f.rule === 'unstable_page' || f.rule === 'too-wide' ? '无法判断' : f.level === 'fail' ? '不通过' : '待确认'
      return `<li><small>${label} · ${escape(f.rule)}</small>${escape(f.message)}${places}</li>`
    }).join('')
    const audit = s.designAudit
    const auditLabel = !audit ? '' : audit.review + audit.match + audit.unknown ?
      `规范待核对 ${audit.review} · 符合 ${audit.match} · 无法判断 ${audit.unknown}` : '规范需人工核对'
    const deviations = audit?.rows.filter(x=>x.status!=='match' || x.gapRisk).map((row,j)=>{
      const advice = row.recommendation ? '　推荐 ' + escape(row.recommendation.value) + '（' + escape(row.recommendation.reason) + '）' : row.gapNote?'　'+escape(row.gapNote):''
      const places = row.locations.map((place,k)=>position(shot,place,`audit-${i}-${j}-${k}`,'查看位置')).join('')
      return `<li><small>${row.status==='review'?'待核对':row.gapRisk?'符合规范，留意误触':'无法判断'} · ${escape(row.count)} 处</small>${escape(row.label)}　实测 ${escape(row.actual)}　规范 ${escape(row.expected)}${advice}${places}</li>`
    }).join('')
    const auditDetails = audit ? `<details class="audit"><summary>${escape(auditLabel)}</summary>
      <p>出稿规范 ${escape(run?.designSha?.slice(0,8) ?? '')}。每类最多列出 12 组偏差或无法判断的项目，独立于布局检查结论。</p>
      ${audit.note ? `<p>${escape(audit.note)}</p>` : ''}${deviations ? `<ol>${deviations}</ol>` : ''}</details>` : ''
    return { s, i, shot, before, reading, entries, auditDetails, auditLabel }
  })
  // 目录按检查结论排序。改动清单先给出仅在另一主题下生效的证据，再列主画面和各宽度。
  const evidence: Evidence[] = rows.flatMap(({s,i,shot,before})=>s.comparison ? [{
    ...s.comparison, title:(s.comparison.main?'主画面 · ':'')+s.size, section:'check-'+i, before, after:shot,
    warning:rank(s)<2 ? verdicts[rank(s)] : undefined,
  }] : []).sort((a,b)=>Number(b.main)-Number(a.main) || a.title.localeCompare(b.title,'zh',{numeric:true}))
  const themes=run ? themeViews(c,run,media,images,evidence.length>0) : {evidence:[],html:''}
  const ledger = run && evidence.length ? changeList(run,[...themes.evidence,...evidence],images) : ''
  const content = rows.map(({ s, i, shot, before, reading, entries, auditDetails }) => {
    const status = rank(s)
    const proof = s.proof
    const delta = s.delta, examples = delta ? comparisonExamples(delta) : []
    return `<section id="check-${i}" tabindex="-1">
      <div class="bar"><strong class="v${status}">${verdicts[status]}</strong><span>${dateLabel(s.date)}</span><a href="#top">回到目录 ↑</a>${s.comparison ? '<a class="back-changes" href="#changes">改动清单 ↑</a>' : ''}</div>
      <h2>${s.title} <span>${escape(s.size)}</span></h2>
      ${s.command ? `<code class="cmd">${escape(s.command)}</code>` : ''}
      ${delta ? `<p>对照时间 ${dateLabel(delta.checkedAt)}<br><strong>${escape(comparisonText(delta))}</strong></p>
        ${examples.length ? `<details><summary>按规则和位置核对，每类最多三处</summary>${examples.map(ex => `<p>${escape(ex)}</p>`).join('')}</details>` : ''}` : ''}
      ${s.title==='原字号对比度' ? '<p>按原字号检查文字和背景。建议色按不透明纯色估算，需在网页上重新核对。</p>' : ''}
      ${reading ? `<p>${s.title === '字号 200%' ? '保持视口宽度，将各元素的字号翻倍。' : '将行高、段后距、字距和词距分别提高到至少 1.5、2、0.12 和 0.16 倍字号。'}只报告新增问题。</p>` : ''}
      ${entries ? `<ol>${entries}</ol>` : !auditDetails ? `<p>${verdicts[status]}</p>` : ''}
      ${auditDetails}
      ${proof?gapRecord(proof,shot,images):''}
      ${images ? `<div class="shots">${s.before ? figure(before, reading ? '原字号' : delta ? '对照' : '改前', !!s.comparison) : ''}${figure(shot, s.title==='原字号对比度' ? '原字号' : reading ? s.title : delta ? '本次' : run ? '方案' : '原页面', !!s.comparison || !!proof)}</div>` : ''}
      ${s.primary ? themes.html : ''}
    </section>`
  }).join('')
  const title = escape(c.title), count = list.filter(s => rank(s) < 3).length
  const flagged = list.filter(s => s.designAudit && (s.designAudit.review || s.designAudit.unknown || s.designAudit.note)).length
  return `${reportHead(c.title+' · 检查报告')}<header><div class="bar"><b>GlowUI　/　检查报告</b><span>${images ? '附可用截图' : '纯文字版'}</span></div>
    <h1>${title}</h1><p>${escape(c.id)}　/　${run ? '方案 ' + escape(run.id) : '原页面'}　·　${list.length} 项检查，${count} 项需要复核</p>
    ${flagged ? `<p>另有 ${flagged} 份设计规范记录含偏差或需人工判断。详见各尺寸下的规范验收结果。</p>` : ''}</header>
    ${review ? `<h2>按原设置复查</h2><p>${review.error && !review.partial ? '复查未完成，下方保留已有的检查记录。' : review.total === 0 ? '当前导出范围内没有原计划的复查项。' : (review.partial ? '部分复查未完成。' : '') + '已复查 ' + review.covered + '/' + review.total + ' 项尺寸和阅读设置，其中 ' + review.flagged + ' 项有提示。'}</p>
    ${review.colorAlerts ? `<p>${review.colorAlerts} 处指定色不同或未能核对。</p>` : ''}
    ${review.contrastAlerts ? `<p>另有 ${review.contrastAlerts} 组原字号对比度需确认。</p>` : ''}
    ${review.resumed ? '<p>本轮补查沿用了部分已完成的记录，请留意各项的检查时间。</p>' : ''}
    ${review.omitted ? `<p>另有 ${review.omitted} 组阅读设置未包含在本报告中。导出时可以选择包含其他阅读检查。</p>` : ''}
    ${review.results.length ? `<ol>${review.results.map(t => `<li><small>${escape(t.label)}</small>${escape(t.issue)}　<strong>${escape(t.status)}</strong>${t.color ? `<br>${escape(t.color)}` : ''}</li>`).join('')}</ol>` : ''}` : ''}
    ${ledger ? `<p><a class="jump" href="#changes">查看 ${run!.changes.length} 条样式改动及各尺寸实测值 ↓</a></p>` : ''}
    <nav aria-label="检查目录">${list.map((s,i) => `<a href="#check-${i}"><strong class="v${rank(s)}">${verdicts[rank(s)]}</strong><span>${s.title}</span><span>${escape(s.size)}${rows[i].auditLabel ? `<small>${escape(rows[i].auditLabel)}</small>` : ''}${s.delta ? `<small>${escape(comparisonText(s.delta))}</small>` : ''}</span></a>`).join('')}</nav>
    <p>仅汇总已保存的结果。各项可能在不同时间检查，复查命令需要原案例和相应运行记录。自动检查不能证明符合无障碍标准。${images ? '点元素路径可标出位置，点标记返回。' : ''}</p>
    ${ledger}${content}</main></body></html>`
}

export function saveReport(c: Case, run: Run | undefined, images: boolean, options: boolean | {project?: boolean; changes?: boolean; readings?:boolean} = {}) {
  const {project=false,changes=false,readings=false} = typeof options === 'boolean' ? {project:options} : options
  if (changes && !run?.changes.length) throw new Error('请指定有逐条样式改动的方案')
  if (run && run.case !== c.id) throw new Error('方案与案例不匹配')
  const html = render(c, run, sections(c, run, project, changes, images, readings), images)
  const dir = run ? runDir(c.id, run.id) : readingDir(c.id)
  const out = storedPath(join(dir, 'checks' + (readings ? '-readings' : '') + (changes ? '-changes' : '') + (images ? '-images' : '') + '.html'))
  if (!run) mkdirSync(dir, { recursive:true })
  return saveHtml(out,html)
}
