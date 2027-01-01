#!/usr/bin/env node
import { checklistPath, comparisonChecklist, saveChecklist } from './comparison-checklist.ts'
import { comparisonText, comparisonExamples } from './fit-comparison.ts'
import { findingText, fitVerdict, type Finding } from './check.ts'
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { AGENTS, type AgentId } from './agents.ts'
import { create, readDesignInput } from './cases.ts'
import { cliDoctor } from './doctor.ts'
import { exportRun } from './export.ts'
import { listDeliveryItems, saveDeliveryReport } from './delivery.ts'
import { saveReport } from './report.ts'
import { saveScript } from './freeze.ts'
import { accept, design, fit, fitFix, merge, planFit, repeatFit, readingBatch, rebuild, tune } from './pipeline.ts'
import { publicReadingField, readingDir, readingKey } from './reading.ts'
import { deltaView, loadComparisonRecord } from './comparison-recheck.ts'
import { groupFindings, schemeName, sampleName } from './comparison-issues.ts'
import { saveVisualReport } from './visual-report.ts'
import { compareFiles, compareSizes, type Report } from './scene.ts'
import { freePort } from './devserver.ts'
import { home, makeApp } from './home.ts'
import { projectStyles } from './consistency.ts'
import { createProject, isProject, listProjects, loadProject } from './project.ts'
import { serve } from './review.ts'
import { studio } from './studio.ts'
import { listRuns, loadCase, loadRun, type Run } from './store.ts'

const HELP = `GlowUI：设计新界面，或优化已经做好的界面

  打开网页界面，全部操作都在里面点：
  glowui                                                   选项目、选页面、看设计稿、改到项目里
  glowui app                                               做一个双击就能打开的图标（Mac，放在用户的“应用程序”里）

  也可以直接用命令开始（在浏览器里回答问题、看设计稿，通过后改到项目的新分支）：
  glowui project <项目文件夹|网址|编号> --agent claude|codex|cursor
         [--page /orders]... [--want "列表太挤，按钮分不清主次"]   也可以在打开的网页里填
         [--url http://localhost:5173]                     项目已经自己启动时，给出地址
         [--command "pnpm dev:web --port \$PORT"]          启动命令推断不对时，自己指定
         [--size 1440x900] [--dark]
  glowui project                                           列出做过的项目，用编号可以接着做
  glowui consistency <项目编号> [--json]                    对照已通过页面的组件样式
  glowui delivery <项目编号> --list [--json]                列出核对项编号、结论和截图数上限
  glowui delivery <项目编号> [--only-review | --items 编号,编号] [--images]  保存交付核对报告

  以下是单独的步骤：

  glowui doctor [--probe] [--agent claude|codex|cursor]   检查 CLI 与浏览器；--probe 做一次真实读图测试
  glowui new <案例> --html 文件(.html 或 .mhtml) | --url 地址 | --image 截图 | --brief 需求.md
         [--size 375x812] [--scale 2] [--platform web|android|ios] [--lock 选择器]... [--hide 选择器]... [--dark] [--private]
         [--design-md DESIGN.md]                          配合 --brief：复制规范到案例，生成和微调时发给所选 AI
         [--fetch]                                         配合 --html：保存的网页缺字体或图片时，从原网站补取（不带登录信息）
         [--freeze]                                        配合 --url：存成静态快照，适合一直在变的页面

  glowui save-script                                       输出一段脚本。登录后的页面另存之前，粘贴到浏览器控制台运行

  已有界面：
  glowui tune <案例> --dir type,color,surface --agent claude [--mode patch|html] [--via direct,openui] [--notes 文字]
         [--screen 2]                                      微调第几屏，默认第 1 屏
         [--from 运行 --scope 选择器]                      在某一版上只改一个局部
  glowui rebuild <案例> --agent claude                     截图 → 可编辑基线（需 accept 确认）

  新界面：
  glowui design <案例> --agent claude [--concept 主张]...  需求 → 整页初稿（每个主张一版）

  glowui accept <案例> <运行>                              确认某版为基线，之后可以 tune
  glowui review <案例> [--port 4310]                       并排、切换、滑动对比与盲评
  glowui merge <案例> 运行[:序号,序号] ...                 组合不同方案的改动
  glowui reading <案例> [运行编号] [--size 390x844] [--dark | --light | --both-schemes] [--screen 屏次] [--json]
         检查原字号对比度，再分别检查字号 200% 和加大间距。省略运行编号时检查原页面，不用 AI。需人工确认时退出码为 3
  glowui fit <案例> [运行编号] [--size 768x1024,1280x800] [--dark] [--breakpoints] [--json | --fix]
         --breakpoints 加查 320px 窄屏和 CSS 布局切换前后（@media、@container），最多额外检查 9 个尺寸
         省略运行编号直接检查网页文件或网址，不调用模型。--fix 仅用于微调，撤掉越界的改动，存成新版本
         不通过退出码 2，无法判断退出码 3。原页面单独检查时，只有提醒也返回 3
  glowui fit <当前案例> --against <对照案例> [--json]
         按对照案例最近一批原页面尺寸和配色复查。可以填同一个案例。对照截图会保存在当前记录中
  glowui report <案例> [运行编号] [--images] [--changes] [--readings]     保存离线检查报告，可选截图和逐条样式对照
         --readings 同时导出其他尺寸、配色和屏次的阅读检查，默认只含最新一组
  glowui export <案例> <运行>                              导出截图、CSS 和改动清单
  glowui list <案例>

  glowui check <改动前> <改动后> [--allow 选择器或 testTag]... [--tabs 步数] [--dark | --both-schemes] [--visual 对照.html [--show-fields] [--embed-recheck]] [--json]
         --markdown 清单.md 保存仅含检查项和复查步骤的清单，--markdown - 将清单写到标准输出
         --both-schemes 在每个尺寸分别比较浅色和深色，可合并下载一份报告
         --dark 模拟系统偏好深色，默认按浅色比较两个 HTML 文件
         --against 上次.json 沿用上次的配色和全部 HTML 尺寸，可加 --breakpoints 补查新切换点
         --against 可读取复查 JSON、check --json 输出或附带复查记录的对照 HTML，单尺寸也适用
         --embed-recheck 在两个 HTML 的 --visual 报告中附带可单独下载的复查记录
         复查会核对改前网页加载的本地样式表、图片和字体，请保留原有文件
         HTML 可用 --size 390x844,1280x800 比较多个尺寸，--breakpoints 合并两份页面的布局切换点
         --visual 把所有尺寸的完整截图和检查结果另存为一份离线对照，不覆盖已有文件
         HTML 对照图默认遮盖表单内容，--show-fields 显示原文，密码框始终遮盖
         HTML 核对输入长度、格式、范围、步长、错误提示关联、提交地址和按 Enter 时的默认操作，检查不会提交表单
         还会核对上传入口，软键盘、自动填充、文件筛选和拍摄偏好变化会提示在目标设备复查
         比较 HTML 时也核对新增无障碍问题，--json 输出元素路径和位置
         截图前检查开启“减少动态效果”后新增的持续动画，需人工确认
         独立检查，不需要案例。支持 .html、Roborazzi 的 .uitree.json（同名 .png）、.png
         退出码：0 通过，2 不通过，3 需人工确认

--agent 必填，只用你指定的 CLI，失败不会换成别的。`

const { values: v, positionals: [cmd, caseId, ...rest], tokens } = parseArgs({
  tokens: true,
  allowPositionals: true,
  options: {
    html: { type: 'string' }, url: { type: 'string' }, image: { type: 'string' }, brief: { type: 'string' }, 'design-md': { type: 'string' },
    markdown: { type: 'string' }, visual: { type: 'string' }, 'show-fields': { type: 'boolean' }, 'embed-recheck': { type: 'boolean' }, against: { type: 'string' }, tabs: { type: 'string' }, size: { type: 'string' }, page: { type: 'string', multiple: true, default: [] }, want: { type: 'string' }, command: { type: 'string' }, scale: { type: 'string', default: '2' }, platform: { type: 'string', default: 'web' },
    title: { type: 'string' }, lock: { type: 'string', multiple: true, default: [] }, hide: { type: 'string', multiple: true }, private: { type: 'boolean' }, dark: { type: 'boolean' }, 'both-schemes': { type: 'boolean' }, freeze: { type: 'boolean' }, fetch: { type: 'boolean', default: false }, fix: { type: 'boolean' }, breakpoints: { type: 'boolean' }, screen: { type: 'string' }, 'wait-for': { type: 'string' }, origin: { type: 'string', default: 'device' },
    dir: { type: 'string', default: 'type' }, agent: { type: 'string' }, mode: { type: 'string', default: 'patch' }, model: { type: 'string' },
    notes: { type: 'string' }, from: { type: 'string' }, scope: { type: 'string' }, concept: { type: 'string', multiple: true }, via: { type: 'string', default: 'direct' }, allow: { type: 'string', multiple: true, default: [] }, images: { type: 'boolean' }, readings: {type:'boolean'}, light: {type:'boolean'}, changes: { type: 'boolean' }, json: { type: 'boolean' }, timeout: { type: 'string', default: '600' },
    list:{type:'boolean'}, 'only-review':{type:'boolean'}, items:{type:'string',multiple:true},
    port: { type: 'string', default: '4310' }, probe: { type: 'boolean' }, background: { type: 'boolean' }, help: { type: 'boolean', short: 'h' },
  },
})
const oneOf = <T extends string>(x: string | undefined, list: readonly T[], name: string): T => { if (!list.includes(x as T)) throw new Error(`${name} 需为 ${list.join('、')}`); return x as T }
const agent = (): AgentId => oneOf(v.agent, AGENTS, '--agent')
const need = (x: string | undefined, what: string) => { if (!x) throw new Error(`缺少${what}\n\n${HELP}`); return x }

function printFindings(findings:Finding[]) {
  for (const f of findings) {
    console.log(`  ${f.level === 'fail' ? '✗' : '?'} ${findingText(f)}`)
    if (f.testHint) console.log('    复查方法　'+f.testHint)
  }
}

function printDesignAudit(a: Run['designAudit'], scope: string) {
  if (a) {
    console.log('  设计规范验收（' + scope + '）  待核对 ' + a.review + '  符合 ' + a.match + '  无法判断 ' + a.unknown)
    if (a.note) console.log('    ' + a.note)
    for (const row of a.rows.filter(x => x.status !== 'match')) {
      const suggestion = row.recommendation
      const advice = suggestion ? '  推荐 ' + suggestion.value + '（' + suggestion.reason + '）' : ''
      console.log('    ' + (row.status === 'review' ? '待核对' : '无法判断') + '  ' + row.label + '  实测 ' + row.actual + '  规范 ' + row.expected + advice + '  共 ' + row.count + ' 处，例如 ' + row.locations[0]!.path)
    }
  }
}

function show(r: Run) {
  const tag = { candidate: '可评审', rejected: '淘汰', failed: '失败' }[r.status]
  console.log(`${r.id}  ${tag}  ${r.kind}${r.direction ? ' ' + r.direction : ''}${r.screen ? ` 第${r.screen}屏` : ''}${r.mode === 'html' ? ` html/${r.generator}` : ''}${r.changes.length ? `  ${r.changes.length} 处改动` : ''}${r.agent ? `  ${Math.round(r.agent.durationMs / 1000)}s ${r.agent.model ?? r.agent.id + ' 模型未确认'}` : ''}`)
  if (r.error) console.log(`  [${r.error.kind}] ${r.error.message}`)
  printFindings(r.findings)
  printDesignAudit(r.designAudit,'出稿时当前屏')
  if (r.rejectedChanges?.length) console.log(`  已挡下 ${r.rejectedChanges.length} 条越界或无效的改动`)
}

async function doctor() {
  return cliDoctor({ agent: v.agent ? agent() : undefined, probe: v.probe, model: v.model })
}

const browse = (url: string) => { spawn(process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'explorer' : 'xdg-open', [url], { stdio: 'ignore', detached: true }).on('error', () => {}).unref() }

/** 打开首页。已经有一个在运行时直接用它。background：由双击图标启动，没人用了自己退出。 */
async function start() {
  const port = Number(v.port), show = process.stdout.isTTY || v.background, there = `http://127.0.0.1:${port}/`
  const same = await fetch(there + 'api/state', { signal: AbortSignal.timeout(3000) }).then((r) => r.json()).then((d: any) => d.glowui === true, () => false)
  if (same) { console.log(`GlowUI 已经在运行：${there}`); if (show) browse(there); return }
  const h = await home(await freePort(port), { onQuit: () => process.exit(0), ...(v.background ? { idleMs: 3_600_000 } : {}) })
  console.log(`在浏览器里打开：${h.url}\n按 Ctrl+C 结束`)
  if (show) browse(h.url)
  for (const sig of ['SIGINT', 'SIGTERM'] as const) process.once(sig, () => { h.close().finally(() => process.exit(0)) })
}

async function project(address: string | undefined) {
  if (!address) {
    const all = listProjects()
    return console.log(all.length ? all.map((p) => `${p.id}  ${p.applied ? `已改到分支 ${p.applied.branch}` : p.pages.length && p.pages.every((x) => x.approved) ? '已全部通过' : '进行中'}  ${p.root ?? p.url}  ${p.pages.map((x) => x.path).join('、')}`).join('\n') : '还没有项目')
  }
  let id = address
  if (!isProject(address)) {
    const m = (v.size ?? '1440x900').match(/^(\d+)x(\d+)$/)
    if (!m) throw new Error('--size 格式为 1440x900')
    id = createProject(address, { agent: agent(), model: v.model, viewport: { width: +m[1]!, height: +m[2]!, scale: Number(v.scale) }, ...(v.dark ? { colorScheme: 'dark' as const } : {}), url: v.url, command: v.command, want: v.want, pages: v.page }).id
  }
  const s = await studio(id, Number(v.port))
  console.log(`在浏览器里继续：${s.url}\n关掉以后接着做：glowui project ${id}\n按 Ctrl+C 结束`)
  if (process.stdout.isTTY) browse(s.url)
  for (const sig of ['SIGINT', 'SIGTERM'] as const) process.once(sig, () => { s.close().finally(() => process.exit(0)) })
}

async function main() {
  if (v.help) return console.log(HELP)
  if ((v.list || v['only-review'] || v.items) && cmd!=='delivery') throw new Error('--list、--only-review、--items 仅用于 delivery')
  if (v['design-md'] !== undefined && (cmd !== 'new' || !v.brief)) throw new Error('--design-md 仅用于 new --brief')
  if (v.markdown!==undefined && cmd!=='check') throw new Error('--markdown 仅用于 check')
  if (v.readings && cmd!=='report') throw new Error('--readings 仅用于 report 导出阅读检查')
  if (v.light && (cmd!=='reading' || v.dark)) throw new Error('--light 仅用于 reading，请与 --dark 二选一')
  if (v['both-schemes'] && cmd!=='check' && cmd!=='reading') throw new Error('--both-schemes 仅用于 check 和 reading')
  if (cmd==='reading' && v['both-schemes'] && (v.light || v.dark)) throw new Error('--both-schemes 不能与 --light 或 --dark 一起使用')
  if (!cmd || cmd === 'home') return start()
  if (cmd === 'app') return console.log(`已放好：${await makeApp()}\n双击它就能打开 GlowUI，也可以拖到程序坞。`)
  if (cmd === 'project') return project(caseId)
  if (cmd === 'consistency') {
    if (rest.length || tokens.some(t=>t.kind==='option' && t.name!=='json')) throw new Error('用法：glowui consistency <项目编号> [--json]')
    const p=loadProject(need(caseId,'项目编号')), report=projectStyles(p)
    if (v.json) return console.log(JSON.stringify(report,null,2))
    console.log('跨页样式核对　已测 '+report.checked+'/'+report.selected.length+' 页　可比 '+report.compared+' 组　有差异 '+report.differences.length+' 组')
    for (const x of report.skipped) console.log('  未核对 '+p.pages[x.page].path+'　'+x.reason)
    if (report.ambiguous) console.log('  有 '+report.ambiguous+' 组在同页存在多种取值，已跳过这些属性')
    for (const group of report.differences) {
      console.log(group.name)
      for (const s of group.samples) console.log('  '+p.pages[s.page].path+'　'+Object.entries(s.values).map(([k,v])=>k+' '+v).join('，'))
    }
    return
  }
  if (cmd === 'delivery') {
    const id=need(caseId,'项目编号')
    const unsupported=tokens.find(t=>t.kind==='option' && !['list','json','items','only-review','images'].includes(t.name))
    if (unsupported?.kind==='option') throw new Error('delivery 不支持 '+unsupported.rawName+'，请用 --list 查看可选项目')
    if (rest.length || (v.json && !v.list) || (v.items && v['only-review']) ||
        (v.list && (v.images || v.items || v['only-review'])))
      throw new Error('用法：glowui delivery <项目编号> --list [--json] 或 glowui delivery <项目编号> [--only-review | --items 编号,编号] [--images]')
    if (v.list) {
      const items=listDeliveryItems(id)
      if (v.json) return console.log(JSON.stringify(items,null,2))
      for (const item of items) console.log([item.key,item.verdict,item.page,item.title,item.hint,'最多 '+item.shots+' 张图'].filter(Boolean).join('　'))
      return
    }
    const selection=v['only-review']?'review':v.items?.flatMap(value=>value.split(',').map(key=>key.trim()))
    return console.log(saveDeliveryReport(id,v.images===true,undefined,selection))
  }
  if (cmd === 'doctor') return doctor()
  if (cmd === 'save-script') return console.log(saveScript)
  if (cmd === 'check') {
    const a=resolve(need(caseId,'改动前的文件')), b=resolve(need(rest[0],'改动后的文件'))
    if (v['embed-recheck'] && (!v.visual || ![a,b].every(file=>/\.html?$/i.test(file))))
      throw new Error('--embed-recheck 仅用于比较两个 HTML 文件，请同时指定 --visual 对照.html')
    const stdout=v.markdown==='-'
    if (stdout && v.json) throw new Error('--markdown - 和 --json 不能同时写入标准输出，请指定 .md 文件')
    const markdown=v.markdown===undefined || stdout ? undefined : checklistPath(v.markdown)
    const against=v.against===undefined?undefined:await loadComparisonRecord(v.against)
    const options={against,bothSchemes:v['both-schemes'],colorScheme:v.dark?'dark' as const:undefined,tabs:v.tabs===undefined?undefined:Number(v.tabs),visual:v.visual!==undefined,showFields:v['show-fields'],breakpoints:v.breakpoints}
    const sizes=against===undefined || v.size!==undefined ? (v.size ?? '375x812').split(',') : []
    const group=against!==undefined || sizes.length>1 || v.breakpoints || options.bothSchemes
    const result=group ? await compareSizes(a,b,v.allow!,sizes,options) : await compareFiles(a,b,v.allow!,sizes[0]!,options)
    const path=options.visual?saveVisualReport(result,v.visual!,v['embed-recheck']):undefined
    if (markdown) saveChecklist(markdown,comparisonChecklist(result))
    const describe=({visual,...r}:Report)=>({...r,visual:visual && {
      pixels:visual.pixels,covered:visual.covered,total:visual.total,regions:visual.regions,
      ...(!group && path ? {path} : {}),
    }})
    const label={pass:'通过',fail:'不通过',manual:'需人工确认'}
    const print=(r:Report)=>{
      if (r.keyboard) {
        const { rows, beforeComplete, afterComplete } = r.keyboard
        const count = (n: number, complete: boolean) => n + ' 处' + (complete ? '' : '（仅部分路径）')
        console.log('  Tab 焦点路径  改前 ' + count(rows.filter(s => s.before).length, beforeComplete) + ' → 改后 ' + count(rows.filter(s => s.after).length, afterComplete))
        if (r.keyboard.coverage) console.log('    '+r.keyboard.coverage.note)
      }
      printFindings(r.findings)
    }
    const groups='results' in result ? groupFindings(result.results) : []
    if (stdout) process.stdout.write(comparisonChecklist(result))
    else if (v.json) console.log(JSON.stringify('results' in result ? {
      verdict:result.verdict, colorScheme:result.colorScheme, note:result.note, groups, recheck:result.recheck, delta:result.delta, results:result.results.map(describe),visual:path?{path}:undefined,
    } : describe(result),null,2))
    else {
      console.log(label[result.verdict]+(result.colorScheme ? ' · '+schemeName(result.colorScheme) : ''))
      if (path) console.log('  带图对照  '+path)
      if (markdown) console.log('  检查清单  '+markdown)
      if ('results' in result) {
        if (result.delta) {
          const {title,note,rows,extra}=deltaView(result.delta)
          console.log(title+'　'+note)
          for (const row of rows) console.log('  '+row.label+' '+row.count+'  '+row.items.map(i=>(i.colorScheme?i.label:i.size)+' '+i.text).join(' · '))
          if (extra.length) console.log('  新补查的尺寸单独列出  '+extra.join('、'))
        }
        if (result.note) console.log(result.note)
        if (groups.length && result.results.length>1) {
          console.log('按问题查看（实测尺寸）')
          for (const group of groups) console.log('  '+group.label+'  '+group.matches.map(m=>(m.level==='fail'?'✗ ':'? ')+(m.colorScheme?sampleName(m):m.size)).join('、'))
        }
        for(const r of result.results) {console.log((result.colorScheme==='both'?sampleName(r):r.size)+'  '+label[r.verdict]);print(r)}
      } else print(result)
    }
    process.exitCode={pass:0,fail:2,manual:3}[result.verdict]
    return
  }
  if (!(Number(v.timeout) > 0)) throw new Error('--timeout 需为正数（秒）')
  const id = need(caseId, '案例名'), common = { model: v.model, notes: v.notes, timeoutMs: Number(v.timeout) * 1000 }
  const done = (runs: Run[]) => { runs.forEach(show); if (runs.every((r) => r.status === 'failed')) process.exitCode = 1 }
  switch (cmd) {
    case 'new': return create(id, { ...v, design: v['design-md'] === undefined ? undefined : readDesignInput(v['design-md']) })
    case 'tune': { const screen = v.screen === undefined ? undefined : Number(v.screen); if (screen !== undefined && !(Number.isInteger(screen) && screen >= 1)) throw new Error('--screen 需为正整数')
      const a = agent(), mode = oneOf(v.mode, ['patch', 'html'], '--mode'); const vias = v.via!.split(',').map((x) => oneOf(x, ['direct', 'openui'] as const, '--via'))
      return done(await Promise.all(v.dir!.split(',').flatMap((direction) => { const pairId = vias.length > 1 ? randomBytes(4).toString('hex') : undefined; return vias.map((via) => tune(id, { ...common, agent: a, direction, mode, via, pairId, parent: v.from, scope: v.scope, screen })) }))) }
    case 'rebuild': return done([await rebuild(id, { ...common, agent: agent() })])
    case 'design': { const a = agent(); return done(await Promise.all((v.concept ?? [undefined]).map((concept) => design(id, { ...common, agent: a, concept })))) }
    case 'accept': return console.log(`基线已更新：${accept(id, need(rest[0], '运行编号'))}`)
    case 'merge': return done([await merge(id, rest.map((p) => { const [run, idx] = p.split(':'); return { run: run!, ...(idx ? { indexes: idx.split(',').map(Number) } : {}) } }))])
    case 'reading': {
      const m = v.size?.match(/^(\d+)x(\d+)$/)
      if (v.size !== undefined && !m) throw new Error('--size 格式为 390x844')
      const screen=v.screen===undefined ? undefined : Number(v.screen)
      if (screen!==undefined && (!Number.isSafeInteger(screen) || screen<1)) throw new Error('--screen 需为正整数')
      const both = v['both-schemes']
      const batch = readingBatch(id, rest[0], { size: m ? { width: +m[1]!, height: +m[2]! } : undefined,
        scheme: both ? 'both' : undefined, dark:v.light ? false : v.dark, screen })
      try {
        await batch.check()
      } catch (e) {
        if (!batch.reports.length) throw e
        throw new Error('浅色已保存。深色未完成，可换用 --dark 重试。' + (e as Error).message)
      }
      const reports = batch.reports.map(({imageHashes, ...report}) => report)
      if (v.json) console.log(JSON.stringify(both ? { colorScheme:'both', results:reports } : reports[0], publicReadingField, 2))
      else for (const report of reports) {
        const scheme = both ? (report.dark ? '深色  ' : '浅色  ') : ''
        const dir = readingDir(id, rest[0])
        const path = both && !report.dark ? resolve(dir, 'history', readingKey(report)) : dir
        console.log(`阅读检查  ${report.width}×${report.height}  ${scheme}${path}`)
        if (report.contrast) {
          console.log('原字号对比度  '+(report.contrast.findings.length?'需人工确认':'未检出提示'))
          for (const f of report.contrast.findings) console.log('  ? ' + findingText(f))
        }
        for (const test of report.tests) {
          console.log(`${test.mode === 'large' ? '字号 200%' : '加大间距'}  ${test.findings.length ? '需人工确认' : '未发现新增问题'}`)
          for (const f of test.findings) console.log('  ? ' + findingText(f))
        }
      }
      if (reports.some(report => report.contrast?.findings.length || report.tests.some(t => t.findings.length))) process.exitCode = 3
      return
    }
    case 'fit': {
      const run = rest[0], scheme = v.dark ? 'dark' : undefined
      if (v.against !== undefined && (run !== undefined || v.fix || v.dark || v.size !== undefined || v.breakpoints)) throw new Error('--against 直接使用原页面上次的尺寸和配色，请去掉运行编号、--size、--dark、--breakpoints 和 --fix')
      if (v.fix && !run) throw new Error('--fix 需要指定微调方案的运行编号')
      if (v.fix && v.json) throw new Error('--fix 与 --json 不能一起使用')
      const requested = [...new Set((v.size ?? '375x812').split(','))].map(x => {
        const m = x.match(/^([1-9]\d*)x([1-9]\d*)$/)
        if (!m) throw new Error('--size 格式为 768x1024,1280x800')
        return { width: +m[1]!, height: +m[2]! }
      })
      const { sizes, note } = await planFit(id, run, requested, Boolean(v.breakpoints), scheme)
      if (note && !v.json) console.log(note)
      if (v.fix) { const r = await fitFix(id, need(run, '运行编号'), sizes, scheme); if (r.status !== 'candidate') process.exitCode = 2; return done([r]) }
      const checks = v.against === undefined ? await fit(id, run, sizes, scheme, undefined, note) : await repeatFit(id, need(v.against,'对照案例'))
      const results = checks.map(({ size, dir, findings, delta, designAudit }) => {
        const verdict = fitVerdict(findings, run === undefined)
        if (verdict === '不通过') process.exitCode = 2
        else if (verdict !== '通过' || delta?.reason) process.exitCode ??= 3
        if (!v.json) {
          console.log(`${size}  ${verdict}  ${dir}`)
          if (delta) {
            console.log('  ' + comparisonText(delta))
            for (const text of comparisonExamples(delta)) console.log('    ' + text)
          }
          printFindings(findings)
          printDesignAudit(designAudit,size)
        }
        return { size, verdict, findings, delta, designAudit }
      })
      if (v.json) console.log(JSON.stringify({ note, results }, null, 2))
      return
    }
    case 'report': return console.log(saveReport(loadCase(id), rest[0] === undefined ? undefined : loadRun(id, rest[0]), Boolean(v.images), { changes: v.changes, readings:v.readings }))
    case 'export': return console.log(exportRun(id, need(rest[0], '运行编号')))
    case 'list': { loadCase(id); const all = listRuns(id); all.forEach(show); if (!all.length) console.log('还没有运行记录'); return }
    case 'review': { const s = await serve(id, Number(v.port)); return console.log(`评审页：${s.url}\n按 Ctrl+C 结束`) }
    default: throw new Error(`没有这个命令：${cmd}\n\n${HELP}`)
  }
}
main().catch((e) => { console.error(e.message); process.exitCode = 1 })
