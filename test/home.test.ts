import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AgentResult } from '../src/agents.ts'

const root = realpathSync(mkdtempSync(join(tmpdir(), 'glowui-home-'))), bin = join(root, 'bin'), log = join(root, 'calls')
process.env.GLOWUI_HOME = root
process.env.TMPDIR = root
mkdirSync(bin)
symlinkSync(execFileSync('which', ['git'], { encoding: 'utf8' }).trim(), join(bin, 'git'))
process.env.PATH = bin
for (const cmd of ['claude', 'codex']) writeFileSync(join(bin, cmd), `#!${process.execPath}
if (process.argv.includes('--version')) { console.log('fake-${cmd}'); process.exit(0) }
import('node:fs').then(fs => fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify(process.argv) + '\\n'))
setTimeout(() => console.log(JSON.stringify({ type: 'result', is_error: true, result: 'not logged in' })), 200)
`, { mode: 0o755 })
const { home, inspect } = await import('../src/home.ts')
const { withBrowser } = await import('../src/browser.ts')
const { doctor, probeMessage } = await import('../src/doctor.ts')
const { createProject, deleteProject, loadProject, projectDir, saveProject } = await import('../src/project.ts')
after(async () => {
  // 共用的浏览器在最后一次使用后延迟关闭。
  await new Promise((r) => setTimeout(r, 500))
  rmSync(root, { recursive: true, force: true, maxRetries: 3 })
})

const folder = (name: string, pkg?: object) => {
  const dir = join(root, name)
  mkdirSync(dir, { recursive: true })
  if (pkg) writeFileSync(join(dir, 'package.json'), JSON.stringify(pkg))
  return dir
}
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' })
const front = async () => {
  const h = await home(0)
  const call = async (name: string, body?: object) => {
    const r = await fetch(h.url + 'api/' + name, body ? { method: 'POST', headers: { origin: h.url.slice(0, -1) }, body: JSON.stringify(body) } : {})
    return await r.json() as any
  }
  return { call, close: h.close }
}

test('只读检查：按锁文件提示安装，统计未提交的文件，网址不用联网', async () => {
  const dir = folder('web', { scripts: { dev: 'vite && touch started' }, dependencies: { vue: '3' } })
  git(dir, 'init', '-q')
  writeFileSync(join(dir, 'pnpm-lock.yaml'), '')
  const d = await inspect(dir)
  assert.ok('git' in d)
  assert.deepEqual([d.ok, d.framework, d.command, d.git, d.dirty, d.installed], [false, 'Vue', 'pnpm run dev', true, 2, false])
  assert.match(d.message, /pnpm install/)
  assert.equal(existsSync(join(dir, 'started')), false)
  assert.equal(existsSync(join(dir, '.git/index')), false)
  assert.match((await inspect('https://example.invalid/a')).message, /不能改源码/)
  await assert.rejects(inspect('file:///tmp'), /网址/)
  await assert.rejects(inspect('http://'), /网页地址/)
  const plain = folder('plain')
  writeFileSync(join(plain, 'index.html'), '')
  assert.equal((await inspect(plain)).ok, true)
  assert.equal((await inspect(folder('empty'))).ok, false)
  writeFileSync(join(plain, 'package.json'), '{')
  assert.match((await inspect(plain)).message, /格式/)
})

test('多包仓库只列出有启动命令的子项目，沿用根目录的锁文件和依赖', async () => {
  const dir = folder('repo', { workspaces: { packages: ['apps/*', '!apps/skip', '../web'] } })
  folder('repo/node_modules')
  writeFileSync(join(dir, 'yarn.lock'), '')
  const web = folder('repo/apps/shop', { scripts: { start: 'next start' } })
  folder('repo/apps/library', { scripts: { build: 'tsc' } })
  folder('repo/apps/skip', { scripts: { dev: 'vite' } })
  symlinkSync(join(root, 'web'), join(dir, 'apps/outside'))
  const first = await inspect(dir)
  assert.ok('children' in first)
  assert.deepEqual(first.children?.map((x) => x.path), [web])
  assert.equal(first.children?.[0].command, 'yarn run start -p $PORT')
  assert.equal(first.children?.[0].installed, true)
  writeFileSync(join(dir, 'package.json'), '{}')
  writeFileSync(join(dir, 'pnpm-workspace.yaml'), "packages:\n  - 'apps/*'\n  - '!apps/skip'\n")
  writeFileSync(join(dir, 'pnpm-lock.yaml'), '')
  const next = await inspect(dir)
  assert.ok('children' in next)
  assert.deepEqual(next.children?.map((x) => x.path), [web])
  assert.equal(next.children?.[0].command, 'pnpm run start -p $PORT')
})

test('删除前核对所有编号，保留源码、其他项目和同名公开记录', () => {
  const source = folder('source'), p = createProject(source, { id: 'shop', agent: 'claude', viewport: { width: 800, height: 600, scale: 2 }, pages: ['/', '/list'] })
  const keep = [source, folder('cases/shop-1'), folder('private/other-1'), folder('runs/other-1')]
  const remove = [projectDir(p.id), folder('private/shop-1'), folder('runs/shop-1'), folder('private/shop-2'), folder('runs/shop-2')]
  const file = join(projectDir(p.id), 'project.json')
  for (const bad of ['../other-1', 'other-1', 'shop-../../other-1', 'shop-' + '1'.repeat(70)]) {
    writeFileSync(file, JSON.stringify({ ...p, pages: [p.pages[0], { case: bad }] }))
    assert.throws(() => deleteProject(p.id))
    assert.ok(remove.every(existsSync))
  }
  writeFileSync(file, JSON.stringify({ ...p, id: '../other' }))
  assert.throws(() => deleteProject(p.id))
  writeFileSync(file, JSON.stringify(p))
  rmSync(remove[4], { recursive: true })
  symlinkSync(keep[0], remove[4])
  assert.throws(() => deleteProject(p.id))
  assert.ok(remove.every(existsSync))
  rmSync(remove[4], { recursive: true })
  deleteProject(p.id)
  assert.ok(keep.every(existsSync))
  assert.ok(!remove.some(existsSync))
})

test('环境检查给出版本和下一步，命令行输出保持原来的格式', async () => {
  const chrome = process.env.GLOWUI_CHROME
  process.env.GLOWUI_CHROME = join(root, 'missing-chrome')
  try {
    const d = await doctor()
    assert.equal(d.node.version, process.version)
    assert.equal(d.git.ok, true)
    assert.equal(d.chrome.ok, false)
    assert.deepEqual(d.agents.map((a) => [a.id, a.installed, a.version]), [['claude', true, 'fake-claude'], ['codex', true, 'fake-codex'], ['cursor', false, '']])
    assert.match(d.agents[2].help, /cursor-agent login/)
    const out = execFileSync(process.execPath, ['src/cli.ts', 'doctor', '--agent', 'codex'], { encoding: 'utf8' })
    assert.deepEqual(out.trim().split('\n').map((s) => s.replace(/不可用：.*/, '不可用')), [`目录      ${root}`, `Node      ${process.version}`, 'Chrome    不可用', 'codex     fake-codex'])
    assert.equal(existsSync(log), false)
  } finally { if (chrome) process.env.GLOWUI_CHROME = chrome; else delete process.env.GLOWUI_CHROME }
})

test('试用失败时提示登录、额度、超时或网络问题', () => {
  const msg = (failure: AgentResult['failure'], error = '') => probeMessage('codex', { failure, error } as AgentResult)
  assert.match(msg('not_logged_in'), /codex login/)
  assert.match(msg('cli_error', 'quota exceeded'), /额度/)
  assert.match(msg('timeout'), /等太久/)
  assert.match(msg('network'), /网络/)
})

test('首页保存自定义尺寸和模型，最近文件夹去重，改名后保存进度不丢名字，删除关闭服务', async () => {
  const { call, close } = await front()
  try {
    const address = folder('中文项目'), opts = { address, agent: 'claude', model: '  demo  ', size: 'custom', width: 320, height: 2000 }
    assert.equal((await call('inspect', { path: address })).ok, false)
    for (const size of [{ width: 319 }, { height: 2001 }, { width: '400' }, { height: 500.5 }]) assert.match((await call('create', { ...opts, ...size })).error, /尺寸/)
    const { url } = await call('create', opts)
    const p = loadProject('project')
    assert.deepEqual(p.viewport, { width: 320, height: 2000, scale: 2 })
    assert.equal(p.model, 'demo')
    assert.equal((await call('create', opts)).url, url)
    const other = await call('create', { ...opts, agent: 'codex', size: 'phone', model: '' })
    assert.notEqual(other.url, url)
    assert.equal(loadProject('project-2').agent, 'codex')
    assert.equal(loadProject('project-2').model, undefined)
    assert.equal(loadProject('project-2').viewport.width, 390)
    assert.deepEqual(await call('delete', { id: 'project-2' }), {})
    await call('create', opts)
    createProject(address, { id: 'second', agent: 'codex', viewport: p.viewport })
    const d = await call('state')
    assert.deepEqual(d.recent, [address])
    assert.equal(d.projects[0].name, '中文项目')
    assert.deepEqual(d.last, { agent: 'claude', size: 'custom', width: 320, height: 2000 })
    await call('rename', { id: p.id, name: '  新名字  ' })
    saveProject(p)
    assert.equal(loadProject(p.id).name, '新名字')
    assert.match((await call('delete', { id: '../project' })).error, /找不到/)
    assert.match((await call('rename', { id: ['project'], name: '错误' })).error, /找不到/)
    assert.deepEqual(await call('delete', { id: p.id }), {})
    await assert.rejects(fetch(url))
    assert.ok(existsSync(address) && existsSync(projectDir('second')))
  } finally { await close() }
})

test('试用只调用选中的命令，试用中不能重复点', async (t) => {
  const { call, close } = await front()
  try {
    assert.match((await call('probe', { agent: '../claude' })).error, /安装/)
    const d = await call('doctor', {})
    if (!d.chrome.ok) return t.skip('本机 Chrome 不可用')
    const first = call('probe', { agent: 'claude', model: 'demo' })
    await new Promise((r) => setTimeout(r, 50))
    assert.match((await call('probe', { agent: 'codex' })).error, /稍等/)
    const result = await first
    assert.equal(result.passed, false)
    assert.match(result.message, /claude auth login/)
    assert.ok(result.durationMs > 0)
    const args = JSON.parse(readFileSync(log, 'utf8'))
    assert.equal(args[args.indexOf('--model') + 1], 'demo')
  } finally { await close() }
})

test('合并期间首页显示忙，不能删除，退出等到提交记录写好', async () => {
  const { call, close } = await front()
  const dir = folder('merging'), started = join(dir, '.git', 'started'), release = join(dir, '.git', 'release')
  try {
    git(dir, 'init', '-q'); git(dir, 'config', 'user.name', 't'); git(dir, 'config', 'user.email', 't@example.invalid')
    git(dir, 'commit', '--allow-empty', '-qm', 'init')
    const into = git(dir, 'branch', '--show-current').trim()
    git(dir, 'switch', '-qc', 'glowui/merging')
    writeFileSync(join(dir, 'index.html'), '设计稿'); git(dir, 'add', 'index.html'); git(dir, 'commit', '-qm', '设计稿')
    const commit = git(dir, 'rev-parse', 'HEAD').trim()
    git(dir, 'switch', '-q', into)
    writeFileSync(join(dir, '.git/hooks/pre-merge-commit'), `#!${process.execPath}
const fs = require('node:fs')
fs.writeFileSync('.git/started', '')
const timer = setInterval(() => { if (fs.existsSync('.git/release')) clearInterval(timer) }, 20)
setTimeout(() => process.exit(1), 10000).unref()
`, { mode: 0o755 })
    const p = createProject(dir, { agent: 'claude', viewport: { width: 600, height: 400, scale: 1 }, want: '太挤', pages: ['/'] })
    const x = p.pages[0]!
    x.ready = p.settled = true; x.approved = 'a'
    p.applied = { branch: 'glowui/merging', commit, at: '', files: [], note: '', pages: [], approvals: { [x.case]: 'a' } }
    saveProject(p)
    const { url } = await call('open', { id: p.id })
    const post = (name: string) => fetch(url + 'api/' + name, { method: 'POST', headers: { origin: url.slice(0, -1) }, body: '{}' })
    assert.ok((await post('merge')).ok)
    for (let i = 0; i < 100 && !existsSync(started); i++) await new Promise((r) => setTimeout(r, 20))
    assert.ok(existsSync(started))
    assert.match((await call('state')).projects.find((x: any) => x.id === p.id).busy, /合并/)
    assert.match((await call('delete', { id: p.id })).error, /还在忙/)
    assert.equal((await post('loginDone')).status, 400)
    assert.equal((await post('merge')).status, 400)
    const quitting = close()
    await new Promise((r) => setTimeout(r, 650))
    assert.equal((await post('retry')).status, 400)
    writeFileSync(release, '')
    await quitting
    assert.equal(loadProject(p.id).applied?.merged?.into, into)
  } finally { if (existsSync(started)) writeFileSync(release, ''); await close() }
})

test('正在找页面时拒绝删除，等项目空闲后才可以删除', async (t) => {
  if (!(await doctor()).chrome.ok) return t.skip('本机 Chrome 不可用')
  const { call, close } = await front()
  try {
    const address = folder('busy')
    writeFileSync(join(address, 'index.html'), '<h1>首页</h1>')
    const { url } = await call('create', { address, agent: 'claude' })
    assert.match((await call('delete', { id: 'busy' })).error, /还在忙/)
    assert.ok(existsSync(projectDir('busy')))
    for (let i = 0; i < 100; i++) {
      const state = await (await fetch(url + 'api/state')).json() as any
      if (!state.busy) break
      await new Promise((r) => setTimeout(r, 50))
    }
    assert.deepEqual(await call('delete', { id: 'busy' }), {})
    assert.ok(existsSync(join(address, 'index.html')))
  } finally { await close() }
})

test('首页轮询时保留展开的选项和正在输入的名字，确认删除前保留记录', async (t) => {
  const h = await home(0)
  try {
    if (!(await doctor()).chrome.ok) return t.skip('本机 Chrome 不可用')
    await withBrowser(async (b) => {
      const page = await b.newPage({ colorScheme: 'dark', viewport: { width: 390, height: 840 } })
      page.setDefaultTimeout(5000)
      try {
        await page.goto(h.url)
        await page.getByText('检查运行环境').click()
        await page.locator('#checks').getByText(/fake-claude/).waitFor()
        assert.equal(await page.locator('#checks').getByText('试一次').count(), 2)
        await page.getByText('最近用过的文件夹').click()
        await page.locator('#folders button', { hasText: loadProject('second').root! }).click()
        await page.getByText(/没有找到 package.json/).waitFor()
        await page.getByText('更多选项').click()
        await page.locator('#model').fill('demo')
        await page.getByText('自定义').click()
        assert.equal(await page.locator('#width').isVisible(), true)
        const card = page.locator('#item-second')
        await card.getByText('改名').click()
        const name = card.getByLabel('项目名称')
        await name.fill('<img src=x>')
        createProject(folder('third'), { id: 'third', agent: 'claude', viewport: loadProject('second').viewport })
        await page.locator('#item-third').waitFor()
        assert.equal(await name.inputValue(), '<img src=x>')
        assert.equal(await name.evaluate((n) => n === document.activeElement), true)
        assert.equal(await page.locator('#model').inputValue(), 'demo')
        assert.equal(await page.locator('#folders').isVisible(), true)
        assert.equal(await page.locator('#checks').isVisible(), true)
        await name.press('Enter')
        await card.getByText('<img src=x>', { exact: true }).waitFor()
        assert.equal(await card.locator('img').count(), 0)
        await card.getByText('删除', { exact: true }).click()
        await card.getByText('确认删除').waitFor()
        assert.ok(existsSync(projectDir('second')))
        await card.getByText('确认删除').click()
        await card.waitFor({ state: 'detached' })
        assert.equal(existsSync(projectDir('second')), false)
      } finally { await page.close() }
    })
  } finally { await h.close() }
})

test('首页画幅按实际预设和深浅色更新，键盘选择保留焦点，窄屏支持自定义尺寸',async t=>{
  if (!(await doctor()).chrome.ok) return t.skip('本机 Chrome 不可用')
  const h=await home(0)
  t.after(()=>h.close())
  await withBrowser(async b=>{
    const page=await b.newPage({viewport:{width:320,height:800},colorScheme:'light'})
    page.setDefaultTimeout(5000)
    try {
      await page.goto(h.url)
      const frame=page.locator('#frame'),dimensions=page.locator('#dimensions')
      const preset=(label:string)=>page.locator('#sizes').getByRole('button',{name:label})
      for (const [label,width,height] of [['电脑',1440,900],['平板',820,1180],['手机',390,844]] as const) {
        const button=preset(label)
        await button.press('Enter')
        assert.equal(await button.evaluate(e=>e===document.activeElement),true)
        assert.equal(await button.getAttribute('aria-pressed'),'true')
        assert.equal(await dimensions.textContent(),width+' × '+height+' 像素 · 浅色')
        const box=await frame.boundingBox()
        assert.ok(box && Math.abs(box.width-box.height*width/height)<1)
      }
      await page.getByLabel('按深色模式设计').check()
      assert.equal(await dimensions.textContent(),'390 × 844 像素 · 深色')
      await preset('自定义').click()
      await page.locator('#width').fill('319')
      assert.ok(await frame.isHidden())
      await page.locator('#width').fill('375')
      await page.locator('#height').fill('812')
      assert.equal(await dimensions.textContent(),'375 × 812 像素 · 深色')
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),320)
      await page.locator('#go').click()
      assert.equal(await page.evaluate(()=>document.activeElement?.id),'address')
      await page.getByLabel('项目文件夹或网址').fill('https://example.invalid')
      await page.locator('#result').getByText(/不能改源码/).waitFor()
      await page.locator('#agents').getByRole('button',{name:'Codex'}).press('Space')
      const request=page.waitForRequest(r=>r.url()===h.url+'api/create')
      await page.route('**/api/create',r=>r.fulfill({status:400,json:{error:'测试到此结束'}}))
      await page.locator('#go').click()
      assert.deepEqual((await request).postDataJSON(),{
        address:'https://example.invalid',agent:'codex',size:'custom',dark:true,width:375,height:812,model:''
      })
    } finally {await page.close()}
  })
})

test('首页直达单页工具的比较和三种来源，不自动发送文件或发起 AI 操作',async t=>{
  if (!(await doctor()).chrome.ok) return t.skip('本机 Chrome 不可用')
  const h=await home(0)
  t.after(()=>h.close())
  await withBrowser(async b=>{
    const page=await b.newPage({viewport:{width:1100,height:800}})
    const posts:string[]=[]
    page.on('request',r=>{if (r.method()==='POST') posts.push(r.url())})
    page.setDefaultTimeout(6000)
    try {
      await page.goto(h.url)
      for (const tool of ['compare','html','image','brief']) {
        await page.locator('[data-tool="'+tool+'"]').click()
        await page.waitForURL(url=>url.searchParams.get('tool')===tool)
        await page.locator('#home').waitFor()
        assert.equal(await page.locator('#compare').isVisible(),tool==='compare')
        assert.equal(await page.locator('#new').isVisible(),tool!=='compare')
        if (tool!=='compare') {
          assert.equal(await page.locator('#sources [aria-pressed=true]').getAttribute('data-kind'),tool)
          assert.ok(await page.locator('#'+tool).isVisible())
        }
        await page.locator('#home').click()
        await page.waitForURL(h.url)
      }
      assert.deepEqual(posts,Array(4).fill(h.url+'api/lab'))
    } finally {await page.close()}
  })
})

test('首页能按需求、页面和项目名称搜索，轮询后保持筛选',async t=>{
  if (!(await doctor()).chrome.ok) return t.skip('本机 Chrome 不可用')
  const make=(name:string)=>createProject(folder(name),{id:name,agent:'codex',viewport:{width:1440,height:900,scale:1},want:'预约取书',pages:['/reserve']})
  make('bookshop')
  const h=await home(0)
  t.after(()=>h.close())
  await withBrowser(async b=>{
    const page=await b.newPage()
    page.setDefaultTimeout(6000)
    try {
      await page.goto(h.url)
      const search=page.getByRole('searchbox',{name:'搜索项目'})
      for (const query of ['预约','/RESERVE','BookShop']) {
        await search.fill(query)
        assert.deepEqual(await page.locator('.item:visible b').allTextContents(),['bookshop'])
      }
      await search.fill('空结果')
      await page.getByText(/没有匹配的项目/).waitFor()
      assert.equal(await page.locator('.item:visible').count(),0)
      await search.fill('预约')
      make('library')
      await page.locator('#item-library').waitFor()
      assert.equal(await search.inputValue(),'预约')
      assert.equal(await page.locator('#matches').textContent(),'找到 2 个项目')
      assert.equal(await page.locator('.item:visible').count(),2)
    } finally {await page.close()}
  })
})

test('未安装 AI 也能用订单示例比较两种配色、复查修复版，离开后清空示例结果',async t=>{
  if (!(await doctor()).chrome.ok) return t.skip('本机 Chrome 不可用')
  const h=await home(0)
  t.after(()=>h.close())
  await withBrowser(async b=>{
    const page=await b.newPage({viewport:{width:320,height:840},colorScheme:'dark'})
    const posts:string[]=[]
    page.on('request',r=>{ if (r.method()==='POST') posts.push(new URL(r.url()).pathname) })
    page.setDefaultTimeout(30000)
    await page.route('**/api/state',async route=>{
      const response=await route.fetch(), data=await response.json()
      for (const agent of data.agents) agent.ok=false
      await route.fulfill({response,json:data})
    })
    try {
      await page.goto(h.url)
      await page.getByText(/没找到可用的 AI/).waitFor()
      assert.equal(await page.locator('#agents button:enabled').count(),0)
      await page.getByRole('button',{name:'体验订单页示例'}).press('Enter')
      await page.getByRole('button',{name:'比较浅色和深色'}).press('Enter')
      const summary=page.locator('#report h2').first()
      assert.match(await summary.innerText(),/1 个不通过，1 个通过/)
      const shots=page.locator('.demo-pair img')
      assert.equal(await shots.count(),2)
      const same=()=>shots.evaluateAll(imgs=>imgs[0].getAttribute('src')===imgs[1].getAttribute('src'))
      assert.equal(await same(),false)
      assert.match(await page.innerText('#report'),/缺少文字：确认支付/)
      await page.locator('#report').getByRole('radio',{name:/390×844.*深色/}).press('ArrowLeft')
      assert.equal(await same(),true)
      await page.getByRole('button',{name:'复查修复版'}).press('Enter')
      assert.match(await page.innerText('.check-delta'),/本次未检出[\s\S]*390×844 深色/)
      assert.match(await summary.innerText(),/2 个通过/)
      await page.locator('#report').getByRole('radio',{name:/390×844.*浅色/}).press('ArrowRight')
      assert.equal(await same(),true)
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),320)
      await page.getByRole('button',{name:'比较自己的文件'}).click()
      assert.ok(await page.locator('#old').isVisible())
      assert.equal(await page.locator('#report').textContent(),'')
      assert.equal(await page.locator('#next').inputValue(),'')
      assert.ok(await page.locator('#repeatBox').isHidden())
      assert.deepEqual(posts,['/api/lab','/api/compare','/api/compare'])
    } finally {await page.close()}
  })
})
