// 优化现成项目的完整流程：提问 → 设计稿 → 通过 → 改源码。用假的 claude，不联网、不耗额度。
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'

const home = realpathSync(mkdtempSync(join(tmpdir(), 'glowui-proj-'))), bin = join(home, 'bin'), log = join(home, 'calls.log')
process.env.GLOWUI_HOME = home
process.env.PATH = bin + delimiter + process.env.PATH
mkdirSync(bin)
// 提问时返回 ASK；出设计稿时按 PLAN 改；改源码时执行 EDIT 里的替换。
writeFileSync(join(bin, 'claude'), `#!${process.execPath}
const fs = require('node:fs')
if (process.argv.includes('--version')) { console.log('fake'); process.exit(0) }
let s = ''; process.stdin.on('data', (d) => (s += d)).on('end', () => {
  const content = JSON.parse(s).message.content, text = content.at(-1).text, editing = process.argv.includes('acceptEdits')
  const kind = editing ? 'edit' : text.includes('outOfScope') ? 'ask' : 'tune'
  fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ kind, text, images: content.length - 1, env: fs.existsSync('.env'), cwd: process.cwd() }) + '\\n')
  if (process.env.SLOW && text.includes(process.env.SLOW)) return setTimeout(() => {}, 60000)
  let out = ''
  if (kind === 'ask') out = JSON.stringify({ overview: '像一本账本', dos: ['一'], donts: ['二'], concepts: JSON.parse(process.env.TEST_CONCEPTS ?? '[]'), outOfScope: [], questions: text.includes('不要再提问') || text.includes('已经问过的') ? [] : [{ question: '谁在用？', why: '因为', options: [{ label: '店员', effect: '松' }, { label: '老板', effect: '紧' }], recommended: 1 }] })
  else if (kind === 'tune' && text.includes('实际效果') && process.env.BACK) out = process.env.BACK.replace(/<(\\w+)>/, (_, tag) => text.match(new RegExp('(e\\\\d+) <' + tag + '>'))[1])
  else if (kind === 'tune') out = JSON.stringify({ unmet: JSON.parse(process.env.UNMET ?? '[]'), changes: Object.entries(JSON.parse(process.env.PLAN)).flatMap(([tag, css]) => { const ref = text.match(new RegExp('(e\\\\d+) <' + tag + '>'))?.[1]; return ref ? Object.entries(css).map(([property, value]) => ({ ref, property, value, reason: '' })) : [] }) })
  else { const steps = JSON.parse(process.env.EDIT), n = fs.readFileSync(${JSON.stringify(log)}, 'utf8').split('"kind":"edit"').length - 2; for (const [f, a, b] of steps[Math.min(n, steps.length - 1)]) { if (b === null) fs.rmSync(f); else fs.writeFileSync(f, (fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '').replace(a, b)) } out = '改好了' }
  console.log(JSON.stringify({ type: 'system', model: 'fake' })); console.log(JSON.stringify({ type: 'result', result: out, usage: {} }))
})
`)
chmodSync(join(bin, 'claude'), 0o755)
const P = await import('../src/project.ts')
const { newRun, saveRun } = await import('../src/store.ts')
const { apply, gitState, mergeApplied } = await import('../src/apply.ts')
const { studio } = await import('../src/studio.ts')
const { devCommand, freePort, startDev } = await import('../src/devserver.ts')
const { writeEdits } = await import('../src/agents.ts')
const { loginFor, openUrl, withBrowser } = await import('../src/browser.ts')
const { measure } = await import('../src/measure.ts')
const { lintDesign, tokensOf, writeDesign } = await import('../src/designmd.ts')

const calls = () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [])
const git = (cwd: string, ...a: string[]) => execFileSync('git', a, { cwd, encoding: 'utf8' }).trim()
// 故意不用 nav 标签：不少项目的导航只是普通 div。
const NAV = '<div class="bar"><a href="/index.html">首页</a><a href="/more.html">更多</a><a href="/same.html">一样</a><a href="/logout.html">走了</a></div>'
function site(name: string): string {
  const dir = join(home, name)
  mkdirSync(dir)
  const page = (body: string) => `<!doctype html><title>t</title><link rel="stylesheet" href="/a.css">${NAV}${body}`
  writeFileSync(join(dir, 'index.html'), page('<h1>订单</h1><p>三笔待发货</p><button>新建</button>'))
  writeFileSync(join(dir, 'set.html'), page('<h2>设置</h2><p>店铺名称</p>'))
  writeFileSync(join(dir, 'more.html'), page('<h1>更多内容</h1>'))
  writeFileSync(join(dir, 'same.html'), '<!doctype html><title>t</title><p>没用公共样式</p>')
  writeFileSync(join(dir, 'a.css'), '*{margin:0}body{font:14px/20px sans-serif;color:#333}h1{font-size:16px;line-height:24px}p{color:#999}.bar a{color:#06c}button{background:#1890ff;color:#fff;border:1px solid #1890ff;padding:4px}')
  writeFileSync(join(dir, '.gitignore'), '.env\n')
  writeFileSync(join(dir, '.env'), 'KEY=SECRET')
  git(dir, 'init', '-q'); git(dir, 'config', 'user.name', 't'); git(dir, 'config', 'user.email', 't@example.invalid'); git(dir, 'add', '-A'); git(dir, 'commit', '-qm', 'init')
  return dir
}
const make = (dir: string, pages = ['/index.html']) => P.createProject(dir, { agent: 'claude', viewport: { width: 600, height: 400, scale: 1 }, want: '太挤', pages })
/** 走到第一页的设计稿通过为止。 */
async function ready(dir: string, pages?: string[]) {
  const p = make(dir, pages), s = await P.connect(p)
  P.pointTo(p, s.url); await P.look(p); await P.interview(p, true)
  const runs = await P.draft(p, p.pages[0]!)
  await P.approve(p, p.pages[0]!, runs[0]!.id)
  await s.stop()
  return p
}
const PLAN = { h1: { 'font-size': '24px' }, a: { color: '#0a4a8a' }, p: { color: '#555555' } }

test('旧项目接着最大编号分配，跳过已有目录，移除页面后也不重用编号', () => {
  const p = make(home, ['/a', '/b'])
  delete p.pageNumber
  for (const [i, dir] of ['cases', 'private', 'runs'].entries()) mkdirSync(join(home, dir, p.id + '-' + (i + 3)), { recursive: true })
  P.describe(p, p.want, ['/a', '/c'])
  assert.deepEqual(p.pages.map((x) => x.case), [p.id + '-1', p.id + '-6'])
  P.describe(p, p.want, ['/a'])
  const saved = P.loadProject(p.id)
  P.describe(saved, p.want, ['/a', '/c'])
  assert.equal(saved.pages[1]!.case, p.id + '-7')
})

test('只给网址时保留查询和页内路由，手动选页优先', () => {
  const options = { agent: 'claude' as const, viewport: { width: 600, height: 400, scale: 1 } }
  for (const path of ['/#/orders', '/app#/orders', '/?tab=1', '/app?tab=1#/orders']) {
    const p = P.createProject('http://localhost:3000' + path, options)
    assert.equal(p.url, 'http://localhost:3000')
    assert.deepEqual(p.pages.map((x) => x.path), [path])
  }
  assert.equal(P.createProject('http://localhost:3000/#/orders', { ...options, pages: ['/a'] }).pages[0]!.path, '/a')
})

test('仅改页面保留通过和回答，改要求清除旧决定，历史设计稿仍可查看', () => {
  const p = make(home), x = p.pages[0]!
  P.pointTo(p, 'http://localhost:3000')
  const old = newRun(x.case, 'tune')
  old.createdAt = '2020-01-01T00:00:00.000Z'; old.status = 'candidate'; saveRun(old)
  x.approved = old.id
  x.concepts = ['突出订单', '突出待发货']
  p.answers = [{ question: '谁在用？', answer: '店员' }]
  p.settled = true; p.feedback = { [x.path]: ['突出按钮'] }
  writeFileSync(P.designFile(p), '旧约定')
  P.describe(p, ' 太挤 ', [x.path, '/b'])
  assert.equal(p.pages[0]!.approved, old.id)
  assert.equal(p.pages[1]!.concepts, undefined)
  assert.equal(p.answers.length, 1)
  P.describe(p, '颜色太浅', [x.path, '/b'])
  const saved = P.loadProject(p.id)
  assert.equal(saved.pages[0]!.concepts, undefined)
  assert.ok(saved.wantAt! > old.createdAt)
  assert.deepEqual([saved.settled, saved.answers, saved.questions, saved.feedback, saved.pages[0]!.approved], [false, [], [], undefined, undefined])
  assert.equal(existsSync(P.designFile(p)), false)
  assert.equal(P.pageRuns(saved.pages[0]!)[0]!.id, old.id)
})

test('项目轮询能识别未提交的文件，仅读取状态时不写回 Git 索引',async()=>{
  const dir=site('read-only-status'), p=make(dir)
  // 只改变时间戳，让普通 git status 有机会更新 stat 缓存，同时留下一个真实改动。
  utimesSync(join(dir,'a.css'),1000000000,1000000000)
  writeFileSync(join(dir,'more.html'),'改动')
  const index=join(dir,'.git','index'), before=readFileSync(index)
  const state=await gitState(p)
  assert.deepEqual(state.dirty,['more.html'])
  assert.ok(before.equals(readFileSync(index)),'状态查询不应写回索引')
})

test('合并只使用记录的提交，遇到真正的冲突才撤回，保留用户自己的合并', async () => {
  const dir = site('merge'), p = make(dir), x = p.pages[0]!
  const into = git(dir, 'branch', '--show-current')
  git(dir, 'switch', '-qc', 'glowui/merge')
  writeFileSync(join(dir, 'a.css'), '设计稿'); git(dir, 'commit', '-qm', '设计稿', 'a.css')
  const commit = git(dir, 'rev-parse', 'HEAD')
  writeFileSync(join(dir, 'extra'), '其他改动'); git(dir, 'add', 'extra'); git(dir, 'commit', '-qm', '其他改动')
  git(dir, 'switch', '-q', into)
  p.applied = { branch: 'glowui/merge', commit, at: '', files: ['a.css'], note: '', pages: [], approvals: { [x.case]: 'a' } }
  await assert.rejects(mergeApplied(p), /设计已经变了/)
  x.approved = 'b'
  await assert.rejects(mergeApplied(p), /设计已经变了/)
  x.approved = 'a'
  assert.equal(P.stale(p), false)
  P.describe(p, p.want, [x.path, '/b'])
  assert.equal(P.stale(p), true)
  P.describe(p, p.want, [x.path])
  delete p.applied.approvals
  assert.equal(P.stale(p), false)
  writeFileSync(join(dir, 'a.css'), '自己的改动'); git(dir, 'commit', '-qm', '自己的改动', 'a.css')
  await assert.rejects(mergeApplied(p), /没能合并/)
  assert.equal(existsSync(join(dir, '.git/MERGE_HEAD')), false)
  assert.equal(readFileSync(join(dir, 'a.css'), 'utf8'), '自己的改动')
  assert.throws(() => git(dir, 'merge', '--no-edit', commit))
  await assert.rejects(mergeApplied(p), /没做完的合并/)
  assert.equal(git(dir, 'rev-parse', 'MERGE_HEAD'), commit)
  git(dir, 'merge', '--abort')
  git(dir, 'revert', '--no-edit', 'HEAD')
  await mergeApplied(p)
  assert.equal(git(dir, 'rev-parse', 'HEAD^2'), commit)
  assert.equal(existsSync(join(dir, 'extra')), false)
})

test('一页走完全程：提问、出稿、按意见修改、通过，源码改在新分支，工作目录原样', async () => {
  const dir = site('shop')
  process.env.PLAN = JSON.stringify(PLAN); process.env.UNMET = '["换图标：不能换"]'
  // 第一轮漏改了 p 的颜色，应当被比对发现并自动补上。
  process.env.EDIT = JSON.stringify([[['a.css', 'h1{font-size:16px', 'h1{font-size:24px'], ['a.css', '#06c', '#0a4a8a']], [['a.css', '#999', '#555555']]])
  const s = await studio(make(dir, ['/index.html', '/set.html']).id, 0)
  const state = async (): Promise<any> => { for (;;) { const d = await (await fetch(s.url + 'api/state')).json() as any; if (!d.busy) return d; await new Promise((r) => setTimeout(r, 200)) } }
  const post = async (name: string, b: unknown) => { const r = await fetch(s.url + 'api/' + name, { method: 'POST', headers: { origin: s.url.slice(0, -1) }, body: JSON.stringify(b) }); assert.ok(r.ok, await r.clone().text()); return state() }
  try {
    let d = await state()
    assert.equal(d.error, null)
    assert.deepEqual([d.questions.length, d.questions[0].recommended, d.settled], [1, 1, false])
    assert.equal(calls()[0].images, 2, '两个页面的截图都给了设计师')
    d = await post('answer', { round: d.round, answers: {} })
    assert.match(d.answers[0].answer, /老板（按建议）/)
    assert.equal(d.pages[0].runs.length, 2, '首页先出两版')
    for (const run of d.pages[0].runs) {
      assert.match(run.designSha, /^[0-9a-f]{64}$/)
      assert.ok(run.designAudit.rows.some((row: any) => row.label === '字号' && row.actual === '24px'))
    }
    assert.match(JSON.stringify(d.pages[0].runs[0].findings), /没做到：换图标/)
    assert.match(calls().at(-1).text, /像一本账本[\s\S]*谁在用？ 老板/, '规范和回答都带给了出稿的模型')
    process.env.UNMET = '[]'; process.env.PLAN = JSON.stringify({ h1: { 'font-size': '26px' } })
    d = await post('draft', { page: 0, from: d.pages[0].runs[0].id, notes: '标题再大点' })
    const last = d.pages[0].runs.at(-1)
    assert.deepEqual([last.from, last.changes.find((c: any) => c.property === 'font-size').from], [0, '16px'], '改动仍以原版为起点')
    d = await post('approve', { page: 0, run: d.pages[0].runs[0].id })
    // 第二页自动沿用导航的改法。
    assert.equal(d.error, null)
    assert.equal(d.pages[1].runs.length, 1)
    assert.ok(d.pages[1].runs[0].changes.some((c: any) => c.label.startsWith('首页') && c.value === '#0a4a8a'))
    d = await post('approve', { page: 1, run: d.pages[1].runs[0].id })
    writeFileSync(join(dir, '我的改动.txt'), '没提交')
    d = await post('apply', { designMd: true })
    assert.equal(d.error, null)
    assert.equal(d.applied.stale, false)
    assert.deepEqual(Object.values(d.applied.approvals), d.pages.map((x: any) => x.approved))
    assert.deepEqual(d.applied.pages.map((x: any) => x.diffs), [[], []])
    assert.deepEqual(d.applied.files, ['a.css', 'DESIGN.md'])
    assert.deepEqual(d.applied.others.map((x: any) => [x.path, x.broken]), [['/more.html', []]], '只报真的变了的页面，也不去碰退出链接')
    assert.equal((await fetch(s.url + 'img?other=0&kind=before')).status, 200)
    const edits = calls().filter((c) => c.kind === 'edit')
    assert.equal(edits.length, 2, '第一轮有遗漏，补了一轮')
    assert.match(edits[1].text, /“三笔待发货” 的 color 应为 rgb\(85, 85, 85\)，现在是 rgb\(153, 153, 153\)/)
    assert.ok(edits.every((e) => !e.env && !e.cwd.startsWith(dir)), '改代码时环境变量文件不在场，也不在用户目录里')
    assert.match(git(dir, 'show', `${d.applied.branch}:a.css`), /font-size:24px[\s\S]*#555555/)
    assert.equal(git(dir, 'status', '--porcelain', '-z').includes('a.css'), false)
    assert.match(readFileSync(join(dir, 'a.css'), 'utf8'), /h1\{font-size:16px/)
    assert.equal(git(dir, 'worktree', 'list').split('\n').length, 1, '副本已清理')
    assert.match(((await (await fetch(s.url + 'api/patch')).json()) as any).text, /\+.*font-size:24px/)
    // 会冲掉没提交的改动时，合并要原样退回。
    const mine = readFileSync(join(dir, 'a.css'), 'utf8')
    writeFileSync(join(dir, 'a.css'), mine + '/*没提交*/')
    const no = await post('merge', {})
    assert.match(no.error, /没能合并[\s\S]*a\.css/)
    assert.ok(readFileSync(join(dir, 'a.css'), 'utf8').endsWith('/*没提交*/'))
    writeFileSync(join(dir, 'a.css'), mine)
    d = await post('merge', {})
    assert.equal(d.error, null)
    assert.match(readFileSync(join(dir, 'a.css'), 'utf8'), /font-size:24px/)
    assert.deepEqual([d.applied.merged.into, d.applied.merged.commit], [git(dir, 'branch', '--show-current'), git(dir, 'rev-parse', '--short', 'HEAD')])
    git(dir, 'revert', '-m', '1', '--no-edit', d.applied.merged.commit)
    assert.equal(readFileSync(join(dir, 'a.css'), 'utf8'), mine, '页面上给的撤回办法有效')
  } finally { await s.close() }
})

test('改源码后核对已选和关联页面，像素没变也报告丢失的按钮名称、点击拦截与指针穿透，不追加模型调用', async () => {
  const dir = site('accessibility')
  for (const name of ['index.html', 'same.html']) {
    const file = join(dir, name)
    writeFileSync(file, readFileSync(file, 'utf8') + '<style>button{background:#133967;color:white;min-width:38px;min-height:38px}footer{position:relative;display:inline-block}footer::after{content:"";position:absolute;inset:0;pointer-events:none}</style><footer><button aria-label="菜单" style="width:40px;height:40px"></button></footer><section style="pointer-events: auto"><button>预览</button></section><button aria-label="private-old">+</button><button style="display:block;background:#133967;width:92px;height:44px;margin:10px" aria-describedby="private-desc">取件</button><div id="private-desc">出示短信</div>')
  }
  git(dir, 'commit', '-qam', '添加菜单')
  process.env.PLAN = JSON.stringify({ h1: { 'font-size': '24px' } })
  process.env.UNMET = '[]'
  const p = await ready(dir)
  writeFileSync(log, '')
  process.env.EDIT = JSON.stringify([[['a.css', 'h1{font-size:16px', 'h1{font-size:24px'],
    ...['index.html','same.html'].flatMap(name=>[[name,' aria-label="菜单"',''],[name,'pointer-events:none','pointer-events:auto'],[name,'pointer-events: auto','pointer-events: none'],[name,'aria-label="private-old"','aria-label="private-new"'],[name,' aria-describedby="private-desc"','']])]])
  const done = await apply(p)
  assert.deepEqual(done.pages[0]!.diffs, [])
  assert.deepEqual(done.pages[0]!.accessibility?.map(f => f.rule), ['axe-button-name','pointer-blocked','pointer-none','control-name','control-description'])
  const other = done.others?.find(x => x.path === '/same.html')
  assert.equal(other?.pixels, 0)
  assert.deepEqual(other?.accessibility?.map(f => f.rule), ['axe-button-name','pointer-blocked','pointer-none','control-name','control-description'])
  assert.equal(done.pages[0]!.accessibility!.at(-1)!.locations![0]!.source,undefined)
  assert.deepEqual(other!.accessibility!.at(-1)!.locations!.map(l=>l.source),['previous','previous'])
  assert.doesNotMatch(JSON.stringify([done.pages[0]!.accessibility,other?.accessibility]),/private-old|private-new|textKey|private-desc|出示短信/)
  assert.equal(calls().filter(c => c.kind === 'edit').length, 1)
})

test('改源码核对目标链接，跳转参数变化需要修正，动态签名和关联页只提醒', async t => {
  const dir=site('link-guard')
  for (const name of ['index.html','same.html']) {
    const file=join(dir,name)
    writeFileSync(file,readFileSync(file,'utf8')+
      '<main><a id="private-link" href="/details?order=private-original">查看详情</a></main>'+
      '<script>const a=document.querySelector("main a");a.href+="&nonce="+crypto.randomUUID();a.ariaLabel="查看详情 private-"+crypto.randomUUID()</script>')
  }
  git(dir,'commit','-qam','订单详情入口')
  process.env.PLAN=JSON.stringify({ h1:{'font-size':'24px'} })
  process.env.UNMET='[]'
  const p=await ready(dir)
  writeFileSync(log,'')
  process.env.EDIT=JSON.stringify([
    [['a.css','h1{font-size:16px','h1{font-size:24px'],['index.html','private-original','private-new'],['same.html','/details?','/changed?']],
    [['index.html','private-new','private-original']],
  ])
  const result=await apply(p)
  const edits=calls().filter(c=>c.kind==='edit')
  assert.equal(edits.length,2)
  assert.match(edits[1].text,/链接.*查询参数变化.*main > a/)
  assert.equal(result.pages[0]!.pixels,0)
  assert.ok(result.pages[0]!.accessibility?.some(f=>f.rule==='link-variable' && f.level==='warn'))
  assert.ok(result.pages[0]!.accessibility?.some(f=>f.rule==='control-variable' && f.level==='warn'))
  const other=result.others!.find(o=>o.path==='/same.html')!
  assert.equal(other.pixels,0)
  assert.ok(other.accessibility?.some(f=>f.rule==='link-changed' && f.level==='warn'))
  assert.ok(other.accessibility?.some(f=>f.rule==='control-variable' && f.level==='warn'))
  assert.doesNotMatch(JSON.stringify([edits,P.loadProject(p.id).applied]),/private-|nonce=/)
  const app=await studio(p.id,0)
  t.after(()=>app.close())
  await withBrowser(async b=>{
    const tab=await b.newPage({viewport:{width:390,height:844}})
    tab.setDefaultTimeout(7000)
    try {
      await tab.goto(app.url)
      const locate=tab.getByRole('button',{name:/查看位置.*链接.*路径变化/})
      await locate.waitFor()
      const related=tab.locator('.related-page').filter({has:locate})
      assert.match(await related.innerText(),/链接、无障碍提醒/)
      await locate.click()
      await tab.locator('#issueFrame i').waitFor()
      assert.match(await tab.innerText('#issuePath'),/body > main > a/)
      await tab.keyboard.press('Escape')
      await related.getByRole('button',{name:/查看位置.*重复加载时.*无障碍名称不稳定/}).click()
      await tab.locator('#issueFrame i').waitFor()
      assert.equal(await tab.innerText('#issueTitle'),'控件信息不稳定')
      assert.match(await tab.innerText('#issuePath'),/body > main > a/)
      assert.equal(await tab.evaluate(()=>document.documentElement.scrollWidth),390)
    } finally { await tab.close() }
  })
})

test('项目修复失效的上传入口后保留文件筛选和软键盘提醒，关联页只提醒，不带筛选原文',async()=>{
  const dir=site('upload-review')
  for (const name of ['index.html','same.html']) {
    const file=join(dir,name)
    writeFileSync(file,readFileSync(file,'utf8')+
      '<main><input hidden type="file" multiple id="private-photo" accept=".private-original">'+
      '<label for="private-photo">选照片</label><input inputmode="numeric" aria-label="单号"></main>')
  }
  git(dir,'commit','-qam','售后入口')
  process.env.PLAN=JSON.stringify({h1:{'font-size':'24px'}})
  process.env.UNMET='[]'
  const p=await ready(dir)
  writeFileSync(log,'')
  process.env.EDIT=JSON.stringify([
    [['a.css','h1{font-size:16px','h1{font-size:24px'],['index.html','for="private-photo"','for="private-missing"'],
      ['index.html','.private-original','.private-replacement'],['index.html','inputmode="numeric"','inputmode="text"'],
      ['same.html',' multiple','']],
    [['index.html','for="private-missing"','for="private-photo"']],
  ])
  const updated=await apply(p)
  const edits=calls().filter(c=>c.kind==='edit')
  assert.equal(edits.length,2)
  assert.match(edits[1].text,/不再关联文件框.*main > label/)
  const main=updated.pages[0]!.accessibility ?? []
  for (const rule of ['field-accept','field-keyboard']) assert.ok(main.some(f=>f.rule===rule && f.level==='warn'))
  const other=updated.others?.find(o=>o.path==='/same.html')
  assert.equal(other?.pixels,0)
  assert.ok(other?.accessibility?.some(f=>f.rule==='field-upload' && f.level==='warn'))
  assert.doesNotMatch(JSON.stringify([edits,P.loadProject(p.id).applied]),/private-/)
})

test('改源码核对表单：不可见的选项变动阻止提交，修好后保留关联页提醒，核对信息不带原值', async t => {
  const dir = site('form-guard')
  for (const name of ['index.html','same.html']) {
    const file = join(dir,name)
    writeFileSync(file, readFileSync(file,'utf8') +
      '<form id="private-delivery" method="post" action="/orders?id=private-order"></form><input id="private-street" name="private-key" form="private-delivery" aria-label="地址" value="private-address">' +
      '<button id="private-confirm" form="private-delivery">预约</button>' +
      '<textarea aria-label="备注" maxlength="120"></textarea>' +
      '<script>document.forms[0].action+="&private-stamp="+crypto.randomUUID()</script>' +
      '<select aria-label="配送"><option>自提</option><option value="private-code">private-label</option></select>' +
      '<button role="combobox" aria-expanded="false" aria-controls="slots" aria-label="时间">早上</button>' +
      '<ul id="slots" hidden role="listbox"><li role="option">早上</li><li role="option">private-slot</li></ul>')
  }
  git(dir,'commit','-qam','配送表单')
  process.env.PLAN = JSON.stringify({ h1: { 'font-size': '24px' } })
  process.env.UNMET = '[]'
  const p = await ready(dir)
  const style = ['a.css','h1{font-size:16px','h1{font-size:24px']
  const disable = (file:string) => [file,'<option value=', '<option disabled value=']
  writeFileSync(log,'')
  process.env.EDIT = JSON.stringify([[style,disable('index.html')],[]])
  await assert.rejects(apply(p), /没有提交.*可选项从 2 项减至 1 项/)
  assert.equal(git(dir,'branch','--list','glowui/*'),'')
  assert.doesNotMatch(readFileSync(log,'utf8'), /private-/)
  writeFileSync(log,'')
  process.env.EDIT = JSON.stringify([
    [style,['index.html','name="private-key"','readonly'],disable('same.html'),
      ['index.html','id=private-order','id=private-wrong'],['same.html','/orders?','/draft?'],
      ...['index.html','same.html'].map(name=>[name,'maxlength="120"','maxlength="6"']),
      ['same.html','form="private-delivery"',''],['index.html','id="slots"','id="slots" aria-busy="true"']],
    [['index.html','readonly','name="private-key"'],['index.html','id=private-wrong','id=private-order'],['index.html','maxlength="6"','maxlength="120"']],
  ])
  const done = await apply(p)
  const edits = calls().filter(c=>c.kind==='edit')
  assert.equal(edits.length,2)
  assert.match(edits[1].text,/第 1 个表单控件，变为只读/)
  assert.match(edits[1].text,/失去提交名称.*body > input/)
  assert.match(edits[1].text,/提交地址查询参数变化.*body > button/)
  assert.match(edits[1].text,/长度上限从 120 降至 6.*body > textarea/)
  assert.ok(done.pages[0]!.accessibility?.some(f=>f.rule==='form-variable' && f.level==='warn'))
  assert.ok(done.pages[0]!.accessibility?.some(f=>f.rule==='field-options-incomplete' && f.level==='warn'))
  const other = done.others?.find(x=>x.path==='/same.html')
  assert.equal(other?.pixels,0)
  assert.ok(other?.accessibility?.some(f=>f.rule==='field-binding' && f.level==='warn' && f.message.includes('不再关联表单')))
  assert.ok(other?.accessibility?.some(f=>f.rule==='form-destination' && f.level==='warn' && f.message.includes('提交路径变化')))
  const warning = other?.accessibility?.find(f=>f.rule==='field-changed')
  assert.equal(warning?.level,'warn')
  assert.match(warning!.message,/可选项从 2 项减至 1 项/)
  assert.ok(warning!.locations?.length)
  assert.doesNotMatch(JSON.stringify([edits,P.loadProject(p.id).applied]),/private-/)
  const studioPage = await studio(p.id,0)
  t.after(()=>studioPage.close())
  await withBrowser(async b => {
    const tab = await b.newPage({viewport:{width:390,height:844}})
    tab.setDefaultTimeout(6000)
    try {
      await tab.goto(studioPage.url)
      const locate = tab.getByRole('button',{name:/查看位置.*可选项从 2 项减至 1 项/})
      await locate.waitFor()
      const affected = tab.locator('.related-page').filter({has:locate})
      assert.match(await affected.locator('.related-title').innerText(),/same.html\s*表单提醒/)
      assert.match(await affected.innerText(),/复查方法.*7 个英文字母/)
      assert.match(await affected.locator('.choice-change').innerText(),/禁用.*改后第 2 项/)
      assert.equal(await tab.evaluate(()=>document.documentElement.scrollWidth),390)
      assert.equal(await locate.locator('..').locator('b').innerText(),'表单')
      await locate.click()
      const overlay = tab.locator('#issueFrame')
      await overlay.locator('i').waitFor()
      assert.match(await overlay.locator('img').getAttribute('src') ?? '',/other=.*kind=after/)
      assert.equal(await overlay.locator('img').evaluate((img:HTMLImageElement)=>img.naturalWidth),600)
    } finally { await tab.close() }
  })
  assert.equal(git(dir,'status','--porcelain'),'')
})

test('越界、内容被改、起点不一致都不提交，仓库保持原样', async () => {
  const dir = site('guard')
  process.env.PLAN = JSON.stringify({ h1: { 'font-size': '24px' } }); process.env.UNMET = '[]'
  const p = await ready(dir), size = ['a.css', 'h1{font-size:16px', 'h1{font-size:24px']
  const tryOut = async (...edit: unknown[][]) => { writeFileSync(log, ''); process.env.EDIT = JSON.stringify([edit]); return apply(p).then(() => '通过了', (e) => (e as Error).message) }
  assert.match(await tryOut(size, ['package.json', '', '{}']), /越界[\s\S]*package\.json/)
  assert.match(await tryOut(size, ['set.html', '', null]), /越界[\s\S]*set\.html/)
  assert.match(await tryOut(size, ['index.html', '三笔待发货', '四笔待发货']), /没有提交[\s\S]*三笔待发货/)
  assert.ok(existsSync(join(P.projectDir(p.id), 'applied.patch')))
  assert.match(await tryOut(['a.css', 'color:#333', 'color:#333;background:#eee']), /差得太多[\s\S]*background-color|差得太多[\s\S]*font-size/)
  writeFileSync(join(dir, '.git', 'hooks', 'pre-commit'), '#!/bin/sh\necho 检查没过 >&2; exit 1\n', { mode: 0o755 })
  assert.match(await tryOut(size), /没能提交[\s\S]*检查没过/)
  writeFileSync(join(dir, '.git', 'hooks', 'pre-commit'), '#!/bin/sh\nexit 0\n')
  // 像 Next.js 那样，一启动就改动和生成文件。
  p.command = `node -e "const fs=require('fs');fs.appendFileSync('set.html','x');fs.writeFileSync('AGENTS.md','x');require('http').createServer((q,r)=>{try{r.setHeader('content-type',q.url.endsWith('css')?'text/css':'text/html;charset=utf-8');r.end(fs.readFileSync('.'+q.url))}catch{r.end()}}).listen(process.env.PORT)"`
  writeFileSync(log, ''); process.env.EDIT = JSON.stringify([[size]])
  const done = await apply(p)
  assert.deepEqual([done.files, git(dir, 'diff', '--name-only', `HEAD..${done.branch}`)], [['a.css'], 'a.css'])
  git(dir, 'branch', '-D', done.branch); delete p.command
  writeFileSync(join(dir, 'a.css'), readFileSync(join(dir, 'a.css'), 'utf8').replace('h1{font-size:16px', 'h1{font-size:24px'))
  git(dir, 'commit', '-qam', '别人先改了')
  assert.match(await tryOut(size), /和出设计稿时不一样/)
  assert.deepEqual([git(dir, 'branch', '--list', 'glowui/*'), git(dir, 'worktree', 'list').split('\n').length], ['', 1])
})

test('两版分别按问答思路出稿，回看画面补漏后仍能追溯，修改意见不沿用旧思路', async (t) => {
  const dir = site('back')
  const concepts = ['拉开导航和订单标题的间距，方便从上到下读。', '加重待发货的数量，先看到手头还有多少单。']
  process.env.TEST_CONCEPTS = JSON.stringify(concepts)
  t.after(() => { delete process.env.TEST_CONCEPTS })
  const start = calls().length
  process.env.PLAN = JSON.stringify({ h1: { 'font-size': '24px' }, p: { 'font-weight': '400' } }); process.env.UNMET = '["说明一"]'
  process.env.BACK = JSON.stringify({ unmet: [], changes: [{ ref: '<p>', property: 'color', value: '#555555', reason: '' }] })
  const s = await studio(make(dir).id, 0), get = async () => { for (;;) { const d = await (await fetch(s.url + 'api/state')).json() as any; if (!d.busy) return d; await new Promise((r) => setTimeout(r, 200)) } }
  const post = async (n: string, b: object) => { await fetch(s.url + 'api/' + n, { method: 'POST', headers: { origin: s.url.slice(0, -1) }, body: JSON.stringify(b) }); return get() }
  try {
    await get()
    let d = await post('answer', { round: 0, last: true })
    assert.deepEqual(d.pages[0].runs.map((r: any) => r.concept).sort(), [...concepts].sort())
    const prompts = calls().slice(start).filter((c) => c.kind === 'tune').map((c) => c.text)
    assert.equal(prompts.length, 4)
    for (const idea of concepts) {
      assert.equal(prompts.filter((p) => p.includes(idea)).length, 2)
      assert.ok(!d.design.text.includes(idea))
    }
    assert.ok(prompts.every((p) => concepts.filter((idea) => p.includes(idea)).length === 1))
    assert.deepEqual(d.pages[0].runs.map((r: any) => [r.name, r.changes.map((c: any) => c.property)]), [['方案 A', ['font-size', 'color']], ['方案 B', ['font-size', 'color']]])
    assert.ok(!JSON.stringify(d.pages[0].runs[0].findings).includes('说明一'), '说明按补过之后的画面重写')
    assert.match(calls().at(-1).text, /font-weight: 400（与原值相同）[\s\S]*没做到：说明一/, '没用上的改动和当时的说明都交代给它')
    process.env.PLAN = JSON.stringify({ h1: { 'font-size': '28px' } }); process.env.BACK = '{"changes":[]}'
    d = await post('draft', { page: 0, from: d.pages[0].runs[1].id, notes: '再大' })
    assert.deepEqual([d.pages[0].runs.length, d.pages[0].runs[2].from], [3, 1])
    assert.equal(d.pages[0].runs[2].concept, undefined)
  } finally { delete process.env.BACK; await s.close() }
})

test('多包仓库：改到应用以外的共用文件时说明', async () => {
  const dir = site('mono')
  mkdirSync(join(dir, 'apps/a'), { recursive: true }); mkdirSync(join(dir, 'ui')); writeFileSync(join(dir, 'ui/x.css'), 'a{}')
  git(dir, 'mv', 'index.html', 'set.html', 'more.html', 'same.html', 'a.css', 'apps/a/'); git(dir, 'add', '-A'); git(dir, 'commit', '-qm', 'mono')
  // 假的 Prettier：认为 ui/x.css 原来就没排版过；整理时在末尾留个记号。
  mkdirSync(join(dir, 'node_modules/.bin'), { recursive: true })
  writeFileSync(join(dir, 'node_modules/.bin/prettier'), `#!${process.execPath}\nconst fs = require('fs'), a = process.argv, f = a.filter((x) => x.endsWith('.css')); if (a.includes('--write')) f.forEach((x) => fs.appendFileSync(x, '/*整理过*/')); else if (f.includes('ui/x.css')) { console.log('ui/x.css'); process.exit(1) }`, { mode: 0o755 })
  process.env.PLAN = JSON.stringify({ h1: { 'font-size': '24px' } }); process.env.UNMET = '[]'
  process.env.EDIT = JSON.stringify([[['apps/a/a.css', 'h1{font-size:16px', 'h1{font-size:24px'], ['ui/x.css', 'a{}', 'a{top:0}']]])
  const p = await ready(join(dir, 'apps/a')), done = await apply(p)
  assert.deepEqual([done.files, done.shared, done.pages[0]!.diffs], [['apps/a/a.css', 'ui/x.css'], ['ui/x.css'], []])
  const now = (f: string) => git(dir, 'show', `${done.branch}:${f}`)
  assert.ok(now('apps/a/a.css').includes('24px') && now('apps/a/a.css').endsWith('/*整理过*/'), '照项目自己的排版整理')
  assert.equal(now('ui/x.css'), 'a{top:0}', '原来没排版过的文件不混进无关改动')
})

test('等太久可以停：已经出来的那一版照常能用', async () => {
  const dir = site('slow')
  process.env.PLAN = JSON.stringify(PLAN); process.env.UNMET = '[]'; process.env.SLOW = '取向：大胆'
  const s = await studio(make(dir).id, 0), state = async () => await (await fetch(s.url + 'api/state')).json() as any
  const until = async (ok: (d: any) => boolean) => { for (;;) { const d = await state(); if (ok(d)) return d; await new Promise((r) => setTimeout(r, 200)) } }
  const post = (n: string, b = {}) => fetch(s.url + 'api/' + n, { method: 'POST', headers: { origin: s.url.slice(0, -1) }, body: JSON.stringify(b) })
  try {
    await until((d) => !d.busy)
    await post('answer', { round: 0, last: true })
    const early = await until((d) => d.pages[0].runs.length === 1)
    assert.ok(early.busy, '另一版还在出')
    const t = performance.now() // 电脑睡眠时不走
    await post('stop')
    const d = await until((x) => !x.busy)
    assert.equal(d.done.title, '已停止')
    assert.ok(performance.now() - t < 5000)
    assert.deepEqual([d.error, d.pages[0].runs.length, d.pages[0].runs[0].status], [null, 1, 'candidate'])
    process.env.SLOW = '在已有方案上的修改'
    await post('draft', { page: 0, from: d.pages[0].runs[0].id, notes: '再大' }); await new Promise((r) => setTimeout(r, 1500)); await post('stop')
    assert.equal((await until((x) => !x.busy)).error, '已停止')
    // 模型还没启动（正在截图准备）时点停止，也不能让它随后再跑起来。
    const t2 = performance.now()
    await post('draft', { page: 0, from: d.pages[0].runs[0].id, notes: '再大' }); await post('stop')
    assert.equal((await until((x) => !x.busy)).error, '已停止')
    assert.ok(performance.now() - t2 < 40000)
  } finally { delete process.env.SLOW; await s.close() }
})

test('启动命令按项目推断，说不清时给出办法', () => {
  const at = (n: string, pkg: object, lock = 'package-lock.json') => { const d = join(home, n); mkdirSync(d); writeFileSync(join(d, 'package.json'), JSON.stringify(pkg)); writeFileSync(join(d, lock), ''); return d }
  assert.equal(devCommand(at('d1', { scripts: { dev: 'vite' } }), 5), 'npm run dev -- --port 5 --strictPort')
  assert.equal(devCommand(at('d2', { scripts: { dev: 'next dev' } }, 'pnpm-lock.yaml'), 5), 'pnpm run dev -p 5')
  assert.equal(devCommand(at('d3', { scripts: { start: 'react-scripts start' } }, 'yarn.lock'), 5), 'yarn run start')
  assert.equal(devCommand(at('d4', { scripts: { dev: 'concurrently "vite" "node api"' } }), 5), 'npm run dev')
  assert.throws(() => devCommand(at('d5', { scripts: {}, dependencies: { a: '1' } }), 5), /--url/)
  assert.throws(() => P.createProject('https://github.com/a/b', { agent: 'claude', viewport: { width: 1, height: 1, scale: 1 } }), /克隆/)
})

test('端口上已有别的程序时换一个，绝不把它当成刚启动的项目', async () => {
  const { createServer } = await import('node:http')
  const other = createServer((_q, r) => r.end('别的程序'))
  await new Promise<void>((ok) => other.listen(0, ok)) // 监听全部地址，和 Next.js 一样
  const port = (other.address() as { port: number }).port, dir = join(home, 'busy')
  mkdirSync(dir); mkdirSync(join(dir, 'node_modules')); writeFileSync(join(dir, 'package.json'), '{"scripts":{"dev":"true"}}'); writeFileSync(join(dir, 'package-lock.json'), '')
  try {
    assert.notEqual(await freePort(port), port)
    await assert.rejects(startDev(dir, { port }), /已被占用/)
    const s = await startDev(dir, { port: await freePort(), command: `node -e "require('http').createServer((q,r)=>r.end('项目')).listen(process.env.PORT)"` })
    assert.equal(await (await fetch(s.url)).text(), '项目')
    await s.stop()
    await assert.rejects(fetch(s.url))
  } finally { other.close() }
})

test('代写修改：只写项目内的文件，有一处对不上就都不写', () => {
  const dir = join(home, 'edits'); mkdirSync(dir); writeFileSync(join(dir, 'a.txt'), 'one two'); writeFileSync(join(home, 'out.txt'), 'x')
  const give = (edits: object[]) => writeEdits(dir, '说明\n```json\n' + JSON.stringify({ edits, note: 'n' }) + '\n```')
  assert.throws(() => give([{ file: '../out.txt', old: 'x', new: 'y' }]), /不在项目内/)
  assert.throws(() => give([{ file: 'a.txt', old: 'one', new: '1' }, { file: 'a.txt', old: 'nope', new: '' }]), /对不上/)
  assert.equal(readFileSync(join(dir, 'a.txt'), 'utf8'), 'one two')
  assert.equal(give([{ file: 'a.txt', old: 'one', new: '1' }, { file: 'a.txt', old: 'two', new: '$&' }]), 'n')
  assert.equal(readFileSync(join(dir, 'a.txt'), 'utf8'), '1 $&')
})

test('只在原网站恢复会话，本机允许换端口，旧记录只给本机', () => {
  const file = join(home, 'session.json'), state = { cookies: [], origins: [], session: { sid: 'S' } }
  const get = (url: string) => loginFor(file, url).session
  writeFileSync(file, JSON.stringify(state))
  assert.deepEqual(get('https://example.com'), {})
  assert.deepEqual(get('http://127.0.0.1:3000'), state.session)
  writeFileSync(file, JSON.stringify({ ...state, origin: 'http://localhost:1' }))
  assert.deepEqual(get('http://127.0.0.1:2'), state.session)
  assert.deepEqual(get('https://example.com'), {})
  writeFileSync(file, JSON.stringify({ ...state, origin: 'https://example.com' }))
  assert.deepEqual(get('https://example.com/a'), state.session)
  for (const url of ['https://example.com:3000', 'http://example.com', 'https://other.example', 'http://localhost:1']) assert.deepEqual(get(url), {})
  assert.deepEqual(loginFor(file, 'https://example.com').state, { cookies: [], origins: [] })
})

test('登录状态换端口后仍有效；oklch 颜色换算成 rgb；DESIGN.md 通过官方校验', async () => {
  const file = join(home, 'login.json')
  writeFileSync(file, JSON.stringify({ cookies: [], origins: [{ origin: 'http://localhost:1', localStorage: [{ name: 'token', value: 'L' }] }], session: { sid: 'S' } }))
  assert.equal(loginFor(file, 'http://localhost:2/x').state.origins[0]!.origin, 'http://localhost:2')
  assert.equal(loginFor(file, 'https://example.com/').state.origins[0]!.origin, 'http://localhost:1', '不把本机的登录状态带给外部网站')
  const { createServer } = await import('node:http')
  const srv = createServer((_q, r) => { r.setHeader('content-type', 'text/html; charset=utf-8'); r.end('<!doctype html><title>t</title><p style="color:oklch(0.21 0.034 264.665);background:oklch(1 0 0)"></p><button style="background:#0b6bcb;color:#fff">保存</button><script>document.querySelector("p").textContent = localStorage.token + sessionStorage.sid</script>') })
  await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok))
  try {
    const url = `http://127.0.0.1:${(srv.address() as { port: number }).port}/`
    const m = await withBrowser(async (b) => { const page = await openUrl(b, url, { width: 400, height: 300 }, 1, undefined, 'light', undefined, file), r = await measure(page); await page.context().close(); return r })
    const n = m.nodes.find((x) => x.tag === 'p')!
    assert.deepEqual([n.text, n.style['color'], n.backdrop], ['LS', 'rgb(16, 24, 40)', 'rgb(255, 255, 255)'])
    const text = writeDesign('测试: "引号"', tokensOf([m]), { overview: '像账本', dos: ['a'], donts: ['b'] })
    assert.deepEqual(lintDesign(text), [])
    assert.match(text, /primary: "#0b6bcb"/)
  } finally { srv.close() }
})
test('表格可以只改某一列；一行里的元素可以推到最右', async () => {
  const { resolveChanges, mergeChanges, toCss, DIRECTIONS } = await import('../src/patch.ts')
  const { openStatic } = await import('../src/browser.ts')
  const row = (a: string, b: string) => `<tr><td>${a}</td><td>${b}</td></tr>`
  await withBrowser(async (b) => {
    const { page } = await openStatic(b, `<!doctype html><style>*{margin:0}table{width:400px}</style><div style="display:flex"><b>左</b><i>右</i></div><table>${row('甲', '1')}${row('乙', '22')}</table>`, { width: 500, height: 300 })
    const m = await measure(page), ref = (t: string) => m.nodes.find((n) => n.text === t)!.ref, bold = DIRECTIONS.find((d) => d.bold)!
    const change = (r: string, property: string, value: string) => ({ ref: r, property, value, reason: '' })
    const list = [change(ref('1') + '@col', 'text-align', 'right'), change(ref('1') + '@col', 'font-weight', '600'), change(ref('甲'), 'font-weight', '500'), change(ref('右'), 'margin-left', 'auto')]
    const { accepted, rejected } = resolveChanges(m, bold, [...list, change(ref('左') + '@col', 'color', '#111111')])
    assert.deepEqual(rejected.map((x) => x.why), ['不是表格单元格，不能按列改'])
    assert.equal(resolveChanges(m, DIRECTIONS[0]!, [list[3]!]).accepted.length, 0, '小步微调不放开')
    await page.addStyleTag({ content: toCss(mergeChanges(accepted), true) })
    const n = await measure(page), at = (t: string) => n.nodes.find((x) => x.text === t)!
    assert.deepEqual([at('甲'), at('1'), at('22')].map((x) => [x.style['font-weight'], x.style['text-align']]), [['500', 'start'], ['600', 'right'], ['600', 'right']])
    assert.equal(at('右').rect.x + at('右').rect.w, 500)
    assert.equal(at('右').style['margin-left'], 'auto', '如实报告自动外边距，而不是它占的像素')
    await page.context().close()
  })
})

test('首页：选项目后列出页面和小图；两个项目互不影响，停一个不会停掉另一个', async () => {
  const { home: front } = await import('../src/home.ts'), a = site('home-a'), c = site('home-b')
  process.env.PLAN = JSON.stringify({ h1: { 'font-size': '24px' } }); process.env.UNMET = '[]'; process.env.SLOW = '只停这个'
  const h = await front(0), call = async (base: string, n: string, b?: object) => { const r = await fetch(base + 'api/' + n, b ? { method: 'POST', headers: { origin: base.slice(0, -1) }, body: JSON.stringify(b) } : {}); return { ok: r.ok, ...(await r.json()) as any } }
  const until = async (base: string, ok: (d: any) => boolean) => { for (;;) { const d = await call(base, 'state'); if (ok(d)) return d; await new Promise((r) => setTimeout(r, 100)) } }
  try {
    assert.match((await call(h.url, 'create', { address: a })).error, /用哪个 AI/)
    assert.match((await call(h.url, 'create', { address: join(home, '没有'), agent: 'claude' })).error, /找不到文件夹/)
    const one = (await call(h.url, 'create', { address: a, agent: 'claude' })).url, d = await until(one, (x) => !x.busy)
    assert.deepEqual(d.found.map((x: any) => [x.path, x.name, x.shot]), [['/', '首页', true], ['/index.html', '首页', true], ['/more.html', '更多', true], ['/same.html', '一样', true]], '不去碰退出链接')
    assert.equal((await fetch(one + 'img?found=2')).headers.get('content-type'), 'image/jpeg')
    assert.equal((await call(h.url, 'create', { address: a, agent: 'claude' })).url, one, '没填完的接着用，不多建一个')
    const two = (await call(h.url, 'create', { address: c, agent: 'claude' })).url; await until(two, (x) => !x.busy)
    await call(one, 'describe', { want: '只停这个', pages: ['/index.html'] }); await call(two, 'describe', { want: '太挤', pages: ['/index.html'] })
    await until(one, (x) => /设计师/.test(x.busy ?? '')); await until(two, (x) => /设计师/.test(x.busy ?? '') || x.questions.length)
    await call(one, 'stop', {})
    const [x, y] = await Promise.all([until(one, (z) => !z.busy), until(two, (z) => !z.busy)])
    assert.deepEqual([x.error, y.error, y.questions.length], ['已停止', null, 1])
    const all = await call(h.url, 'state')
    assert.deepEqual(all.projects.filter((z: any) => /^home-/.test(z.id)).map((z: any) => [z.id, z.stage]).sort(), [['home-a', '正在回答问题'], ['home-b', '正在回答问题']])
  } finally { delete process.env.SLOW; await h.close() }
})

test('双击图标：生成的应用能启动首页；不覆盖别人的同名应用', { skip: process.platform !== 'darwin' }, async () => {
  const { makeApp } = await import('../src/home.ts'), dir = join(home, "it's apps")
  const app = await makeApp(dir), main = join(app, 'Contents/MacOS/GlowUI')
  execFileSync('plutil', ['-lint', join(app, 'Contents/Info.plist')]); execFileSync('sh', ['-n', main])
  assert.ok(existsSync(join(app, 'Contents/Resources/icon.icns')))
  assert.equal(await makeApp(dir), app, '自己生成的可以重新生成')
  writeFileSync(join(app, 'Contents/Info.plist'), '别的应用')
  await assert.rejects(makeApp(dir), /不是 GlowUI 生成的/)
})

test('比对颜色时按透明度折算：几乎透明的底色差几级不算不一致', async () => {
  const { mismatches } = await import('../src/check.ts'), { openStatic } = await import('../src/browser.ts')
  await withBrowser(async (b) => {
    const at = async (bg: string) => { const { page } = await openStatic(b, `<!doctype html><p style="background:${bg}">字</p>`, { width: 300, height: 100 }), m = await measure(page); await page.context().close(); return m }
    const want = await at('rgba(231,0,11,.06)')
    assert.deepEqual(mismatches(want, await at('rgba(238,0,17,.06)')).diffs, [])
    assert.equal(mismatches(want, await at('rgba(231,0,11,.2)')).diffs.length, 1)
    assert.equal(mismatches(await at('rgb(231,0,11)'), await at('rgb(238,0,17)')).diffs.length, 1, '不透明时照样算')
  })
})

test('长得一样的元素可以按内容分开改，图标跟着旁边的文字走', async () => {
  const { resolveChanges, mergeChanges, toCss, DIRECTIONS } = await import('../src/patch.ts')
  const { outline } = await import('../src/generate.ts')
  const { openStatic } = await import('../src/browser.ts')
  const icon = '<svg width="8" height="8"><circle r="4" fill="currentColor"/></svg>'
  await withBrowser(async (b) => {
    const { page } = await openStatic(b, `<!doctype html>${['完成', '取消', '完成', '取消', '排队'].map((t) => `<div class="s">${icon}<span>${t}</span></div>`).join('')}`, { width: 500, height: 300 })
    const m = await measure(page), bold = DIRECTIONS.find((d) => d.bold)!, span = m.nodes.find((n) => n.tag === 'span')!.ref, svg = m.nodes.find((n) => n.tag === 'svg')!.ref
    assert.match(outline(m, bold, () => false), new RegExp(`${svg} <svg>.*${svg}=完成（2 个），${svg}=取消（2 个），${svg}=排队（1 个）`))
    const change = (ref: string, value: string) => ({ ref, property: 'color', value, reason: '' })
    // 不论先后，只改一种的都盖过改全部的。
    const { accepted, rejected } = resolveChanges(m, bold, [change(span + '=取消', '#888888'), change(span, '#111111'), change(svg + '=取消', '#999999'), change(span + '=没有', '#222222')])
    assert.deepEqual(rejected.map((x) => x.why), ['同类里没有内容是“没有”的'])
    assert.deepEqual(accepted.map((x) => [x.is, x.selectors.length]), [[undefined, 5], ['取消', 2], ['取消', 2]])
    await page.addStyleTag({ content: toCss(mergeChanges(accepted), true) })
    const n = await measure(page), colors = (tag: string) => n.nodes.filter((x) => x.tag === tag).map((x) => x.style['color'])
    const [ink, grey, light, black] = ['rgb(17, 17, 17)', 'rgb(136, 136, 136)', 'rgb(153, 153, 153)', 'rgb(0, 0, 0)']
    assert.deepEqual([colors('span'), colors('svg')], [[ink, grey, ink, grey, ink], [black, light, black, light, black]])
    await page.context().close()
  })
})
after(async () => {
  await new Promise((r) => setTimeout(r, 400))
  rmSync(home, { recursive: true, force: true, maxRetries: 3 })
})

test('静态网页只接受本机地址，解码失败和指向目录外的链接都读不到文件', async () => {
  const { symlinkSync } = await import('node:fs')
  const { get } = await import('node:http')
  const root = mkdirSync(join(home, 'static', 'site'), { recursive: true })!
  writeFileSync(join(root, 'index.html'), '首页')
  writeFileSync(join(home, 'static', 'other.html'), '外部文件')
  symlinkSync(root, join(home, 'static', 'alias'))
  symlinkSync('index.html', join(root, 'inside.html'))
  symlinkSync('../other.html', join(root, 'outside.html'))
  symlinkSync('..', join(root, 'parent'))
  const s = await startDev(join(home, 'static', 'alias'), { port: 0 })
  const status = (path: string, host: string) => new Promise<number>((ok, no) => {
    get(s.url + path, { headers: { host } }, (res) => { res.resume(); ok(res.statusCode!) }).on('error', no)
  })
  try {
    for (const path of ['/outside.html', '/outside', '/parent/other.html', '/parent/other', '/%2e%2e%2fother.html']) assert.equal((await fetch(s.url + path)).status, 404)
    for (const path of ['/%', '/%E0%A4%A', '/%00']) assert.equal((await fetch(s.url + path)).status, 400)
    const port = new URL(s.url).port
    for (const host of ['example.invalid', 'localhost.example.invalid', '127.0.0.1.example.invalid']) assert.equal(await status('/', host + ':' + port), 403)
    assert.equal(await status('/', 'localhost:' + port), 200)
    assert.equal(await (await fetch(s.url + '/inside.html')).text(), '首页')
  } finally { await s.stop() }
})

test('自动找页面跳过可能执行操作的链接，保留列表、管理和复数名词', async () => {
  const { navLinks } = await import('../src/browser.ts')
  await withBrowser(async (b) => {
    const page = await b.newPage()
    try {
      await page.route('**/*', (route) => route.fulfill({ contentType: 'text/html', body: '<nav></nav>' }))
      await page.goto('http://127.0.0.1/')
      const keep = [['/orders','取消订单列表'], ['/refunds','退款管理'], ['/exports','导出记录'], ['/payments','付款记录'], ['/payment','账单'], ['/repayment','账单'], ['/downloads','文件'], ['/cancelled','已取消列表']]
      const skip = ['cancel','delete','remove','destroy','logout','signout','pay','confirm','approve','reject','export','download','unsubscribe','sign-out','log_out'].map((x) => ['/orders/' + x + '.html', '详情'])
      skip.push(['/a?action=delete','详情'], ['/#/pay','查看'], ['/' + encodeURIComponent('删除'),'查看'], ['/danger','查看'], ['/danger','退出'])
      for (const word of ['取消','删除','移除','退出','注销','支付','付款','确认','提交','审批','同意','拒绝','下载','导出','Cancel','Delete','Pay']) skip.push(['/item' + skip.length, word + '订单'])
      await page.evaluate((links) => {
        for (const [href, text] of links) {
          const a = document.createElement('a')
          a.href = href!; a.textContent = text!
          document.querySelector('nav')!.append(a)
        }
      }, [...keep, ...skip])
      assert.deepEqual(await navLinks(page), keep.map(([path, text]) => ({ path, text })))
    } finally { await page.context().close() }
  })
})

test('源码只在 767px 溢出也要修正，大字检查复用已通过方案的设置，截图只来自最终一轮', { timeout: 150_000 }, async t => {
  const dir = site('checked-layout')
  const file = join(dir,'index.html')
  writeFileSync(file,readFileSync(file,'utf8')+'<select aria-label="配送"><option>自提</option><option>快递</option></select>')
  // 使用随字号增大的行高，只在 320px 引入裁切，避免两组都有固定行高导致的重叠。
  const css = join(dir,'a.css')
  writeFileSync(css, readFileSync(css,'utf8') + 'body,h1{line-height:1.6}body{box-sizing:border-box;padding:12px}.bar a{margin-right:6px}')
  git(dir,'commit','-qam','配送方式')
  process.env.PLAN = JSON.stringify({ h1: { 'font-size': '24px' } })
  process.env.UNMET = '[]'
  const p = await ready(dir), page = p.pages[0]!
  const { loadRun, runDir } = await import('../src/store.ts')
  const { fit, reading } = await import('../src/pipeline.ts')
  const approved = loadRun(page.case, page.approved!), source = await P.connect(p)
  P.pointTo(p, source.url)
  try {
    const checked = await fit(page.case, approved.id, [{ width:767, height:900 }])
    approved.fit = checked.map(({size,findings}) => ({ size, findings, shot:true }))
    saveRun(approved)
    await reading(page.case, approved.id, { size: { width:320, height:740 }, dark:false })
    await reading(page.case, approved.id, { size: { width:390, height:700 }, dark:true })
  } finally { await source.stop() }
  const reviewDir = runDir(page.case, approved.id)
  const review = () => ['run.json','fit/767x900/after.png','reading/report.json','reading/large.png','reading/history/320x740-light-p1/large.png'].map(f => readFileSync(join(reviewDir,f)))
  const original = review()
  const size = ['a.css','h1{font-size:16px','h1{font-size:24px']
  const wrong = '@media(width:767px){body{width:900px}option+option{display:none}}'
  const clip = '@media(width:320px){p{white-space:nowrap;width:112px;overflow:hidden}}'
  writeFileSync(log, '')
  process.env.EDIT = JSON.stringify([[size, ['a.css','', wrong + clip]], [['a.css',wrong,'']]])
  const result = await apply(p)
  const edits = calls().filter(c => c.kind === 'edit')
  assert.equal(edits.length, 2, '主尺寸没有问题也应修正换尺寸后的溢出')
  assert.match(edits[1].text,/767x900.*横向溢出 133px/)
  assert.match(edits[1].text,/767x900.*可选项从 2 项减至 1 项/)
  assert.doesNotMatch(git(dir, 'show', result.branch + ':a.css'), /width:900px/)
  assert.deepEqual(result.pages[0]!.sizes?.map(s => [s.size,s.diffs,s.pixels]), [['767x900',[],0]])
  const read = result.pages[0]!.reading!
  assert.deepEqual([read.width, read.height, read.dark], [390,700,true])
  assert.ok(read.tests.every(t => !t.findings.length), JSON.stringify(read.tests))
  assert.equal(result.pages[0]!.readingError, undefined)
  const history = result.pages[0]!.readingHistory!
  assert.deepEqual(history.map(r => r.key), ['320x740-light-p1'])
  const narrow = history[0]!.report
  assert.ok(narrow.tests[0]!.findings.some(f => f.rule === 'text-clipped' && f.message.includes('三笔待发货')), JSON.stringify(narrow.tests))
  assert.deepEqual(narrow.tests[0]!.comparison?.matches,[{state:'actual'}])
  assert.deepEqual(narrow.design?.images,['normal','large','spacing'])
  assert.deepEqual(review(),original)
  assert.equal(git(dir, 'status', '--porcelain'),'')
  assert.equal(git(dir, 'worktree', 'list').split('\n').length,1)
  // 从磁盘重新打开项目，只能取这次提交已核对的尺寸和阅读截图。
  const studioPage = await studio(p.id, 0)
  t.after(() => studioPage.close())
  const image = (params: string, commit = result.commit) => fetch(studioPage.url + 'img?page=0&commit=' + commit + '&' + params)
  const query = 'kind=actual&size=767x900'
  const png = Buffer.from(await (await image(query)).arrayBuffer())
  assert.equal(png.readUInt32BE(16),767)
  assert.deepEqual(png,Buffer.from(await (await image('kind=expected&size=767x900')).arrayBuffer()))
  assert.equal((await image(query,'old')).status,400)
  const archived = 'kind=actualReading&mode=large&record=320x740-light-p1'
  const shot = archived + '&t=' + narrow.checkedAt
  assert.equal((await image(shot,'old')).status,400)
  const designShot = shot.replace('actualReading','designReading')
  const draft = join(reviewDir,'reading/history/320x740-light-p1/large.png')
  // 同一版方案如果后来重新检查，提交时的左图仍须保持不变。
  try {
    writeFileSync(draft, original[3]!)
    assert.deepEqual(Buffer.from(await (await image(designShot)).arrayBuffer()),original.at(-1))
  } finally { writeFileSync(draft, original.at(-1)!) }
  for (const invalid of [designShot.replace('light','dark'),designShot.replace('large','../'),designShot.split('&t=')[0]!,
      designShot + '&run=' + approved.id,designShot.replace(String(narrow.checkedAt),'1')]) {
    assert.equal((await image(invalid)).status,400)
  }
  for (const invalid of [archived, archived + '&t=1',shot.replace('light','dark'),shot + '&size=767x900',
    shot + '&run=' + approved.id,shot.replace('320x740-light-p1','..'), 'kind=actualReading&mode=large&t=1','kind=actual&size=766x900','kind=actual&size=../','kind=actualReading&mode=wrong',query + '&run=' + approved.id]) {
    assert.equal((await image(invalid)).status,400)
  }
  await withBrowser(async b => {
    const tab = await b.newPage({ viewport:{width:1240,height:880} })
    tab.setDefaultTimeout(6000)
    try {
      await tab.goto(studioPage.url)
      await tab.locator('.sizeCheck summary').click()
      assert.equal(await tab.locator('.sizeCheck img').count(),2)
      await tab.getByRole('button',{name:'滑动核对这个尺寸'}).click()
      const pair = tab.getByRole('dialog',{name:/767×900/})
      const slider = pair.getByRole('slider')
      await slider.press('ArrowRight')
      assert.equal(await slider.inputValue(),'51')
      assert.match(await pair.locator('img').first().getAttribute('src') ?? '', /kind=expected/)
      await tab.keyboard.press('Escape')
      assert.doesNotMatch(await tab.locator('aside').innerText(), /object HTML/)
      assert.match(await tab.locator('aside').innerText(), /阅读设置需确认/)
      const only = tab.getByLabel(/只复查每页最新一组阅读设置，跳过其余 1 组/)
      assert.equal(await only.isChecked(), false)
      const records = tab.getByRole('group',{name:'已保存的阅读检查'})
      const pic = tab.locator('.reading img')
      await tab.setViewportSize({width:320,height:820})
      const columns = await tab.locator('.reading .read-row').evaluateAll(rows => rows.map(row =>
        Array.from(row.children, el => Math.round(el.getBoundingClientRect().left))))
      assert.equal(columns[0]!.length,3)
      assert.deepEqual(columns[0],columns[1])
      await tab.setViewportSize({width:1240,height:880})
      await pic.evaluate((i:HTMLImageElement) => i.decode())
      assert.equal(await pic.evaluate((i:HTMLImageElement) => i.naturalWidth),390)
      await records.getByRole('button',{name:/390×700 深色/}).press('ArrowDown')
      assert.equal(await records.getByRole('button',{name:/320×740 浅色/}).getAttribute('aria-pressed'),'true')
      await tab.getByText('仅在实际页检出',{exact:true}).waitFor()
      await tab.getByRole('button',{name:'与设计稿滑动对比'}).click()
      const contrast = tab.getByRole('dialog',{name:/320×740 浅色.*字号 200%/})
      await contrast.getByRole('slider').press('ArrowLeft')
      assert.equal(await contrast.getByRole('slider').inputValue(),'49')
      const shots=contrast.locator('img')
      for (const [i,kind] of ['designReading','actualReading'].entries()) {
        const picture=shots.nth(i)
        await picture.evaluate((img:HTMLImageElement)=>img.decode())
        assert.equal(await picture.evaluate((img:HTMLImageElement)=>img.naturalWidth),320)
        assert.match(await picture.getAttribute('src') ?? '',new RegExp('kind='+kind+'.*record=320x740-light-p1.*mode=large'))
      }
      await tab.keyboard.press('Escape')
      await tab.getByRole('button',{name:/查看位置.*三笔待发货.*裁切/}).click()
      const overlay = tab.locator('#issueFrame')
      await overlay.locator('i').waitFor()
      assert.match(await overlay.locator('img').getAttribute('src') ?? '',/kind=actualReading.*mode=large/)
      assert.equal(await overlay.locator('img').evaluate((i: HTMLImageElement) => i.naturalWidth),320)
      await tab.locator('#issuePair').getByRole('button',{name:'原字号'}).press('Space')
      await overlay.locator('i').waitFor()
      assert.match(await overlay.locator('img').getAttribute('src') ?? '',/kind=actualReading.*record=320x740-light-p1.*mode=normal/)
      await tab.keyboard.press('Escape')
      await only.check()
      writeFileSync(log,'')
      process.env.EDIT = JSON.stringify([[size]])
      await tab.getByRole('button',{name:'重新改到项目里'}).click()
      await tab.getByText('本次只复查了通过稿最新一组阅读设置。').waitFor({timeout:60000})
      const last = P.loadProject(p.id).applied!.pages[0]!
      assert.equal(last.reading?.width,390)
      assert.equal(last.readingHistory,undefined)
      assert.equal(await records.count(),0)
      assert.equal((await image(shot)).status,400)
      assert.equal((await image(designShot)).status,400)
      assert.deepEqual(review(),original)
    } finally { await tab.close() }
  })
})

test('额外尺寸一直溢出时保留补丁，不提交，也不覆盖上次成功的截图', { timeout: 90000 }, async () => {
  const dir = site('failed-sizing')
  process.env.PLAN = JSON.stringify({ h1: { 'font-size': '24px' } })
  process.env.UNMET = '[]'
  const p = await ready(dir), page = p.pages[0]!
  const { loadRun } = await import('../src/store.ts')
  const approved = loadRun(page.case,page.approved!)
  approved.fit = [{ size:'390x844', shot:true, findings:[] }]
  saveRun(approved)
  const first = ['a.css','h1{font-size:16px','h1{font-size:24px']
  writeFileSync(log,'')
  process.env.EDIT = JSON.stringify([[first]])
  const ok = await apply(p), evidence = P.evidenceDir(p)
  const snapshot = () => ['.applied.png','.390x844.actual.png','.390x844.expected.png'].map(part => readFileSync(join(evidence,page.case + part)))
  const original = snapshot()
  const fail = '@media(width:390px){body{width:700px}}'
  writeFileSync(log,'')
  process.env.EDIT = JSON.stringify([[first,['a.css','',fail]],[]])
  await assert.rejects(apply(p),/没有提交.*390x844.*横向溢出 310px/)
  assert.equal(git(dir,'branch','--list','glowui/*'),ok.branch)
  assert.equal(P.loadProject(p.id).applied?.commit,ok.commit)
  assert.deepEqual(snapshot(),original)
  assert.match(readFileSync(join(P.projectDir(p.id),'applied.patch'),'utf8'), /width:700px/)
  assert.equal(git(dir,'worktree','list').split('\n').length,1)
})

test('补改中途失败时，按前一轮源码复查，无法判断的尺寸不算通过', {timeout:90000}, async () => {
  const dir = site('partial-edit')
  process.env.PLAN = JSON.stringify({ h1: { 'font-size': '24px' } })
  process.env.UNMET = '[]'
  const p = await ready(dir), page = p.pages[0]!
  const { loadRun } = await import('../src/store.ts')
  const approved = loadRun(page.case,page.approved!)
  approved.fit = [{size:'390x844',shot:false,findings:[{rule:'unstable_page',level:'fail',message:'一直在变'}]}]
  saveRun(approved)
  writeFileSync(log,'')
  // 旧设置超出当前截图上限，仍需继续复查有效设置。
  const { readingDir, saveReading } = await import('../src/reading.ts')
  const images = new Map(['normal','large','spacing'].map(k => [k,Buffer.from('test')]))
  for (const width of [9000,390]) saveReading(readingDir(page.case,approved.id),
    {width,height:740,dark:false,screen:1,checkedAt:Date.now(),tests:[]},images)
  rmSync(join(readingDir(page.case,approved.id),'spacing.png'))
  // 第二轮写完一个文件后因删除不存在的文件退出。
  process.env.EDIT = JSON.stringify([[['a.css','h1{font-size:16px','h1{font-size:23px']],
    [['same.html','没用公共样式','中断前的脏数据'], ['missing.html','',null]]])
  const ok = await apply(p)
  assert.equal(calls().filter(c => c.kind === 'edit').length,2)
  assert.ok(ok.pages[0]!.sizes![0]!.skipped)
  assert.match(ok.pages[0]!.readingError ?? '', /9000×740 浅色 第 1 屏.*尺寸无效/)
  assert.equal(ok.pages[0]!.reading?.width,390)
  assert.deepEqual(ok.pages[0]!.reading?.design?.images,['normal','large'])
  assert.equal(ok.pages[0]!.reading?.tests[0].comparison,undefined)
  assert.equal(ok.pages[0]!.readingHistory,undefined)
  assert.ok(ok.pages[0]!.diffs.some(d => d.includes('font-size')))
  assert.ok(!ok.others?.some(o => o.path === '/same.html'))
  assert.match(git(dir,'show',ok.branch + ':a.css'),/font-size:23px/)
  assert.match(git(dir,'show',ok.branch + ':same.html'),/没用公共样式/)
})

test('源码指定色独立于对比度，复查同一页两组历史条件并定位两边的原图', {timeout:120000}, async t=>{
  const dir=site('ink-delivery')
  const css=join(dir,'a.css')
  writeFileSync(css,readFileSync(css,'utf8').replace('#1890ff','#15569a')+'body,h1{line-height:1.6}')
  git(dir,'commit','-qam','排版')
  process.env.PLAN=JSON.stringify({p:{color:'#555555'}})
  process.env.UNMET='[]'
  const p=await ready(dir), x=p.pages[0]!
  const {loadRun}=await import('../src/store.ts')
  const {reading}=await import('../src/pipeline.ts')
  const {revisionChoices,recheckPlan}=await import('../src/recheck.ts')
  const approved=loadRun(x.case,x.approved!)
  const from=newRun(x.case,'tune')
  from.status='candidate'
  from.changes=[{ref:'e1',property:'color',value:'#999999',from:'#999999',selectors:['p'],reason:'测试',label:'订单',region:'body'}]
  saveRun(from)
  const source=await P.connect(p)
  P.pointTo(p,source.url)
  try {
    const small={size:{width:320,height:740},dark:false}, large={size:{width:390,height:700},dark:true}
    const first=await reading(x.case,from.id,small), second=await reading(x.case,from.id,large)
    const choices=[...revisionChoices(from,second,[first])].filter(([,v])=>v.paths[0]==='body > p' && v.rule==='axe-color-contrast')
    assert.equal(choices.length,2)
    approved.recheck=recheckPlan(from,second,choices.map(([key])=>({key,color:'#555555'})),[first])
    saveRun(approved)
    const design=await reading(x.case,approved.id,small)
    assert.equal(design.contrast?.observed?.[0].text,'#555555')
    assert.ok(design.contrast?.observed?.[0].inkTextKey)
    await reading(x.case,approved.id,large)
  } finally {await source.stop()}
  writeFileSync(log,'')
  process.env.EDIT=JSON.stringify([[['a.css','p{color:#999}','p{color:#555}@media(width:320px){p{color:#37495b}}']]])
  const result=await apply(p)
  assert.equal(calls().filter(c=>c.kind==='edit').length,1)
  const item=result.pages[0]!
  assert.equal(item.readingError,undefined)
  assert.equal(item.reading?.colorChecks?.[0].status,'match')
  const history=item.readingHistory![0]!.report
  assert.equal(history.contrast?.findings.length,0)
  const proof=history.colorChecks![0]
  assert.equal(proof.status,'different')
  assert.equal(proof.design?.text,'#555555')
  assert.equal(proof.actual?.text,'#37495b')
  assert.doesNotMatch(JSON.stringify(proof),/三笔待发货/)
  assert.equal(git(dir,'status','--porcelain'),'')
  assert.equal(git(dir,'worktree','list').split('\n').length,1)
  const s=await studio(p.id,0)
  t.after(()=>s.close())
  const view=await (await fetch(s.url+'api/state')).text()
  assert.doesNotMatch(view,/inkTextKey/)
  await withBrowser(async browser=>{
    const tab=await browser.newPage({viewport:{width:320,height:820}})
    tab.setDefaultTimeout(6000)
    try {
      await tab.goto(s.url)
      const panel=tab.locator('.reading')
      await panel.getByText('通过稿和实际页均采用指定色').waitFor()
      const delivery=tab.locator('.deliveryBox')
      assert.ok(!await delivery.getByLabel('附上截图').isChecked())
      const outdated=await fetch(s.url+'api/delivery',{method:'POST',headers:{origin:s.url.slice(0,-1)},body:JSON.stringify({commit:'old'})})
      assert.equal(outdated.status,400)
      await delivery.getByLabel('附上截图').check()
      await delivery.getByRole('button',{name:'保存交付核对报告'}).click()
      await delivery.getByText(/images\.html/).waitFor()
      const report=join(P.projectDir(p.id),'delivery-'+result.commit+'-images.html')
      const html=readFileSync(report,'utf8')
      assert.doesNotMatch(html,/inkTextKey|截图缺失|截图不可用/)
      assert.equal(html.match(/<img /g)?.length,14)
      const scope=delivery.locator('summary')
      await scope.press('Enter')
      await delivery.getByRole('button',{name:'清空'}).click()
      const save=delivery.getByRole('button',{name:'保存交付核对报告'})
      assert.ok(await save.isDisabled())
      await delivery.getByRole('button',{name:'只选需复核'}).press('Enter')
      assert.match(await scope.innerText(),/1 \/ 3 项 · 最多 6 张图/)
      assert.equal(await delivery.evaluate(e=>e.scrollWidth<=e.clientWidth),true)
      await tab.route('**/api/delivery',route=>route.fulfill({status:400,json:{error:'截图总计超过 64 MB，请减少选中项或关闭附图'}}),{times:1})
      await save.click()
      await delivery.getByText(/超过 64 MB/).waitFor()
      assert.match(await scope.innerText(),/1 \/ 3 项/)
      await scope.press('Enter')
      await save.click()
      const saved=await delivery.getByText(/selection-.*images\.html/).innerText()
      const excerpt=readFileSync(saved.replace(/^已保存到 /,''),'utf8')
      assert.match(excerpt,/节选 · 仅包含 1 \/ 3 项/)
      assert.match(excerpt,/#37495b/)
      assert.doesNotMatch(excerpt,/390×700|主尺寸|未见异常<\/strong>/)
      assert.equal(excerpt.match(/<img /g)?.length,6)
      assert.equal(readFileSync(report,'utf8'),html)
      const {pathToFileURL}=await import('node:url')
      const {auditPage}=await import('../src/audit.ts')
      const offline=await browser.newPage({offline:true,javaScriptEnabled:false,viewport:{width:320,height:820}})
      try {
        await offline.goto(pathToFileURL(report).href)
        const section=offline.locator('section').filter({hasText:'实际页与指定色不同'})
        assert.match(await section.innerText(),/320×740 浅色/)
        assert.match(await section.innerText(),/指定 #555555/)
        assert.match(await section.innerText(),/实际页原字号下未检出对比度提醒/)
        assert.equal(await section.locator('.cmd .v2').count(),1)
        assert.match(await section.innerText(),/#37495b/)
        for (const side of ['通过稿','实际页']) {
          const link=section.getByRole('link',{name:new RegExp('查看'+side+'位置')})
          await link.press('Enter')
          assert.equal(await section.locator('figure:has(:target) figcaption').innerText(),side)
          await offline.keyboard.press('Enter')
          assert.equal(await link.evaluate(e=>e===document.activeElement),true)
        }
        assert.equal(await offline.evaluate(()=>document.documentElement.scrollWidth),320)
        assert.equal(await offline.locator('script').count(),0)
      } finally {await offline.close()}
      const audit=await browser.newPage({offline:true,viewport:{width:1100,height:800}})
      try {
        await audit.goto(pathToFileURL(report).href)
        assert.deepEqual((await auditPage(audit)).map(i=>i.id),[])
      } finally {await audit.close()}
      assert.match(await tab.locator('aside').innerText(),/指定文字色需确认/)
      const small=panel.getByRole('button',{name:/320×740 浅色.*1 处指定色需确认/})
      await small.press('Enter')
      const color=panel.locator('.read-ink')
      assert.match(await color.innerText(),/实际页与指定色不同/)
      assert.match(await color.innerText(),/#37495b/)
      assert.equal(await tab.evaluate(()=>document.documentElement.scrollWidth),320)
      for (const [name,kind] of [['通过稿','designReading'],['实际页','actualReading']]) {
        const button=color.getByRole('button',{name:new RegExp('查看位置.*'+name)})
        await button.press('Enter')
        const shot=tab.locator('#issueFrame img')
        await tab.locator('#issueFrame i').waitFor()
        await shot.evaluate((img:HTMLImageElement)=>img.decode())
        const src=await shot.getAttribute('src') ?? ''
        assert.match(src,new RegExp('kind='+kind))
        assert.match(src,/record=320x740-light-p1/)
        assert.match(src,/mode=normal/)
        await tab.keyboard.press('Escape')
        assert.ok(await button.evaluate(e=>document.activeElement===e))
      }
    } finally {await tab.close()}
  })
})
