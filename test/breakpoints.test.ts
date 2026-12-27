import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mediaWidths, planWidths, scanPlan, scanSize, transitions } from '../src/breakpoints.ts'
import { openStatic, withBrowser } from '../src/browser.ts'

test('布局切换点按整数宽度取相邻两侧，识别传统写法、范围、分数字号和相等条件', () => {
  assert.deepEqual(transitions(['(min-width: 48em)', '(max-width: 767.98px)', '(768px <= width)']), [768])
  assert.deepEqual(transitions(['(40rem < width <= 55em)', '(width < 1100.1px)', '(width > 1350px)']), [641, 881, 1101, 1351])
  assert.deepEqual(transitions(['(width: 390px)', '(width = 820px)', '(width: 900.5px)']), [390, 391, 820, 821])
  assert.deepEqual(transitions(['(min-device-width: 900px)', '(height: 800px)', '(width < 300px)', '(width > 1600px)']), [])
  assert.deepEqual(scanSize('768x900-dark', true), { width: 768, height: 900 })
  for (const k of ['768x900-dark', '768x900/..', '768x0900', '1610x900', '0x900']) assert.equal(scanSize(k, false), undefined)
})

test('限制加查数量，成对保留切换点，复用已有尺寸，并说明未读取的样式表', () => {
  const asked = [{ width: 320, height: 900 }, { width: 820, height: 1180 }]
  const queries = Array.from({ length: 20 }, (_, i) => `(min-width: ${400 + i * 60}px)`)
  const plan = scanPlan({ queries, inaccessible: 1 }, asked)
  const extra = plan.sizes.slice(asked.length).map((s) => s.width)
  assert.equal(extra.length, 8)
  assert.ok(extra.includes(1540))
  for (let i = 0; i < extra.length; i += 2) assert.equal(extra[i]! + 1, extra[i + 1])
  assert.match(plan.note, /20 .*4 .*1 份样式表无法读取/)
  const empty = scanPlan({ queries: [], inaccessible: 0 }, [])
  assert.deepEqual(empty.sizes, [{ width: 320, height: 900 }])
  assert.match(empty.note, /未找到/)
})

test('浏览器从嵌套规则和样式表媒体条件中取宽度，跳过打印样式和注释', async () => {
  await withBrowser(async (browser) => {
    const { page } = await openStatic(browser, `<!doctype html>
      <style media="(width < 1200px)">html{font-size:20px}</style>
      <style>@media print and (width < 600px){p{color:red}}
      /* @media (width > 500px) {} */
      @layer shop {@supports(display:grid) {@media (47.9375rem <= width < 48rem) {main{width:900px}}}}</style>
      <main>订单</main>`, { width: 1440, height: 900 })
    try { assert.deepEqual(transitions((await mediaWidths(page)).queries), [767, 768, 1200]) }
    finally { await page.context().close() }
  })
})

test('可读取导入和动态添加的样式，跨域样式只报告数量，不另发请求', async () => {
  await withBrowser(async (browser) => {
    const page = await browser.newPage()
    try {
      const requests: string[] = []
      await page.route('**/*', (route) => {
        const url = route.request().url()
        requests.push(url)
        if (url.endsWith('.css')) return route.fulfill({ contentType: 'text/css', body: '@media (min-width:60rem){p{color:red}}' })
        return route.fulfill({ contentType: 'text/html', body: `<!doctype html>
          <link rel="stylesheet" href="https://cdn.invalid/theme.css">
          <style>@import "/base.css"; @media (min-width:32em){p{color:green}}</style>
          <p>订单</p>` })
      })
      await page.goto('https://local.invalid/')
      await page.evaluate(() => {
        const sheet = new CSSStyleSheet()
        sheet.replaceSync('@media (width > 1200px){p{color:blue}}')
        document.adoptedStyleSheets = [sheet]
      })
      const before = requests.slice()
      const media = await mediaWidths(page)
      assert.equal(media.inaccessible, 1)
      assert.deepEqual(transitions(media.queries), [512, 960, 1201])
      assert.deepEqual(requests, before)
    } finally { await page.close() }
  })
})

test('命令行检查未确认初稿，三个预设尺寸正常，只在 767px 溢出并有文字遮挡', (t) => {
  const home = mkdtempSync(join(tmpdir(), 'glowui-scan-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const cli = (...args: string[]) => spawnSync(process.execPath, ['src/cli.ts', ...args], { env: { ...process.env, GLOWUI_HOME: home }, encoding: 'utf8' })
  const brief = join(home, 'brief.md')
  writeFileSync(brief, '订单页')
  const create = cli('new', 'shop', '--brief', brief, '--scale', '1')
  assert.equal(create.status, 0, create.stderr)
  const dir = join(home, 'runs', 'shop', 'draft')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'run.json'), JSON.stringify({ case: 'shop', id: 'draft', kind: 'design', status: 'candidate', changes: [], findings: [] }))
  writeFileSync(join(dir, 'candidate.html'), `<!doctype html><html lang="zh"><title>小店</title>
    <style>body{margin:0}@media (width:767px){main{width:900px;min-height:60px}p{position:absolute;left:0;top:0}}
    main{container:orders/inline-size}@container orders (min-width:670px){p{font-weight:700}}</style>
    <main><p>订单</p><p>商品</p></main></html>`)
  const scan = cli('fit', 'shop', 'draft', '--size', '390x844,820x1180,1440x900', '--breakpoints')
  assert.equal(scan.status, 2, scan.stderr + scan.stdout)
  assert.match(scan.stdout, /容器.*669–670/)
  for (const size of ['390x844', '820x1180', '1440x900', '320x900', '669x900', '670x900', '766x900', '768x900']) assert.ok(scan.stdout.includes(size + '  通过'), scan.stdout)
  assert.match(scan.stdout, /767x900  不通过[\s\S]*横向溢出 133px[\s\S]*相互遮挡/)
  assert.ok(existsSync(join(dir, 'fit', '767x900', 'after.png')))
  const report = cli('report', 'shop', 'draft')
  assert.equal(report.status, 0, report.stderr)
  const html = readFileSync(report.stdout.trim(), 'utf8')
  assert.match(html, /不通过[\s\S]*767×900[\s\S]*glowui fit shop draft --size 767x900[\s\S]*横向溢出 133px/)
  assert.doesNotMatch(html, /<img|<script/)
  const saved = JSON.parse(readFileSync(join(dir,'fit','767x900','result.json'),'utf8'))
  const box = saved.findings.find((f: any) => f.rule === 'overflow-x').locations[0]
  assert.equal(box.path,'body > main')
  assert.equal(box.box.w,100)
  assert.equal(saved.findings.find((f: any) => f.rule === 'text-overlap').locations.length,2)
})

test('容器切换点按真实内容宽度定位，支持命名、相对字号、边框、内边距和嵌套容器', async () => {
  await withBrowser(async (browser) => {
    const { page } = await openStatic(browser, `<!doctype html><style>
      html{font-size:10px}body{margin:0}main{container:orders / inline-size; font-size:20px;
        box-sizing:border-box;width:calc(100% - 200px); padding:20px;border:3px solid}
      section{container-type:inline-size;width:50%}
      @layer shop {
        @container orders (inline-size:26em){p{color:red}}
        @container (28rem < width <= 280.5px){p{color:green}}
      }
      @container orders (width:600px){.absent{color:red}}
      @container missing (width:700px){p{color:blue}}
      @media print {@container orders (width:500px){p{color:green}}}
      </style><main><section><p>订单</p></section></main>`, { width: 1440, height: 800 })
    try {
      const plan = await planWidths(page, [])
      // 766 - 200 - 46 = 26em；(807 - 200 - 46) / 2 = 280.5px。
      assert.deepEqual(plan.sizes.map(s => s.width), [320, 765, 766, 767, 806, 807, 808])
      assert.match(plan.note, /容器.*765.*766.*807/)
      assert.deepEqual(page.viewportSize(), { width: 1440, height: 800 })
      assert.equal(await page.evaluate(() => document.adoptedStyleSheets.length), 0)
    } finally { await page.context().close() }
  })
})

test('容器查询按实例分开查，忽略根本到不了的等值条件，合并与媒体查询重合的边界', async () => {
  await withBrowser(async (browser) => {
    const { page } = await openStatic(browser, `<!doctype html><style>
      body{margin:0}section{container-type:inline-size;width:50%}section+section{width:calc(100% - 300px)}
      @container(min-width:500px){p{color:red}}
      @container(width:420.25px){p{font-weight:bold}}
      @media(min-width:800px){p{margin:10px}}
      </style><section><p>订单</p></section><section><p>待支付</p></section>`, { width: 390, height: 844 })
    try {
      const plan = await planWidths(page, [{width:800,height:900}])
      assert.deepEqual(plan.sizes.map(s => s.width), [800, 320, 799, 999, 1000])
      assert.match(plan.note, /2 个布局切换点/)
    } finally { await page.context().close() }
  })
})

test('微调把容器切换推迟 24px，原版、改版两处都抽查，探测不残留补丁', async () => {
  await withBrowser(async browser => {
    const { page } = await openStatic(browser, `<!doctype html>
      <style>body{margin:0}aside{container:summary/inline-size;padding:16px}
      @container summary (min-width:480px){strong{display:block}}</style>
      <aside><strong>合计</strong></aside>`, { width: 1440, height: 900 })
    try {
      const plan = await planWidths(page, [], 'aside{padding-left:40px!important}')
      assert.deepEqual(plan.sizes.map(s => s.width), [320, 511, 512, 535, 536])
      assert.match(plan.note, /511–512、535–536/)
      assert.equal(await page.locator('aside').evaluate(el => getComputedStyle(el).paddingLeft), '16px')
      assert.equal(await page.locator('style').count(), 1)
    } finally { await page.context().close() }
  })
})

test('探测受限时仍检查媒体条件，保留窄屏和九个尺寸上限', async () => {
  await withBrowser(async browser => {
    const { page } = await openStatic(browser, `<!doctype html>
      <style>body{margin:0}main{container-type:inline-size}
      @media (min-width: 1599px){p{color:red}}
      ${Array.from({length:32}, (_, i) => `@container (width >= ${380 + i * 30}px){p{color:green}}`).join('')}
      </style><main><p>订单</p></main>`, { width: 1440, height: 900 })
    try {
      const plan = await planWidths(page, [])
      const widths = plan.sizes.map(s => s.width)
      assert.ok(widths.includes(320) && widths.includes(1598) && widths.includes(1599))
      assert.ok(widths.length > 3 && widths.length <= 9, plan.note)
      assert.match(plan.note, /部分探测/)
    } finally { await page.context().close() }
  })
})

test('原生嵌套规则按配色和支持情况生效，多个同条件工具类共用一次探测', async () => {
  await withBrowser(async browser => {
    const { page } = await openStatic(browser, `<!doctype html>
      <style>body{margin:0}section{container:card/inline-size;margin:0 17px}
      @supports (display:unknown){@container card (width:555px){p{color:red}}}
      @media (prefers-color-scheme:dark){
        .total{@container card (width:600px){font-size:18px}}
        @container card (min-width:700px){@supports (display:grid){span{color:white}}}
      }
      ${Array.from({ length: 30 }, (_, i) => `.tool-${i} { @container card (min-width:390px) { & p { color: red } } }`).join('')}
      </style><section class="tool-29"><p class="total"><span>支付</span></p></section>`, { width: 1440, height: 900 })
    try {
      const light = await planWidths(page, [])
      assert.deepEqual(light.sizes.map(s => s.width), [320, 423, 424])
      await page.emulateMedia({ colorScheme: 'dark' })
      const dark = await planWidths(page, [])
      assert.deepEqual(dark.sizes.map(s => s.width), [320, 423, 424, 633, 634, 635, 733, 734])
      assert.doesNotMatch(dark.note, /部分探测/)
    } finally { await page.context().close() }
  })
})

test('原始网页无需出稿即可检查和离线交付，命令行按实际视口输出 JSON，拒绝修正原文件', t => {
  const home = mkdtempSync(join(tmpdir(), 'glowui-original-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const cli = (...args: string[]) => spawnSync(process.execPath, ['src/cli.ts', ...args], { env: { ...process.env, GLOWUI_HOME: home }, encoding: 'utf8' })
  const file = join(process.cwd(), 'test/fixtures/container-orders.html')
  const create = cli('new', 'shop', '--html', file, '--size', '390x844', '--scale', '1')
  assert.equal(create.status, 0, create.stderr)
  assert.match(cli('fit', 'shop', '--fix').stderr, /--fix.*微调/)
  for (const size of ['0x900', '8193x800', '8192x8192']) assert.equal(cli('fit', 'shop', '--size', size).status, 1)
  const checked = cli('fit', 'shop', '--breakpoints', '--size', '638x900,638x900', '--json')
  assert.equal(checked.status, 2, checked.stderr + checked.stdout)
  const { results, note } = JSON.parse(checked.stdout)
  assert.match(note, /容器.*638–639、639–640/)
  assert.equal(results.length, 6)
  assert.deepEqual(results.filter((r: any) => r.verdict === '不通过').map((r: any) => r.size), ['639x900'])
  const bad = results.find((r: any) => r.size === '639x900')
  assert.match(bad.findings.find((f: any) => f.rule === 'overflow-x').message, /横向溢出 61px/)
  assert.ok(existsSync(join(home, 'runs', 'shop', '.fit', '639x900', 'after.png')))
  const out = cli('report', 'shop', '--images')
  assert.equal(out.status, 0, out.stderr)
  const html = readFileSync(out.stdout.trim(), 'utf8')
  assert.match(html, /原页面.*6 项检查/)
  assert.match(html, /glowui fit shop --size 639x900[\s\S]*横向溢出 61px/)
  assert.doesNotMatch(html, /方案生成时|改前截图|<script/)
  assert.equal(html.match(/data:image\/png;base64,/g)?.length, 6)
  assert.equal(cli('list', 'shop').stdout.trim(), '还没有运行记录')
  const summary = join(home, 'runs', 'shop', '.fit', 'scan.json')
  assert.equal(JSON.parse(readFileSync(summary,'utf8')),note)
  const good = cli('fit', 'shop', '--size', '640x900')
  assert.equal(good.status, 0, good.stdout)
  assert.ok(!existsSync(summary))
  const dark = cli('fit', 'shop', '--size', '640x900', '--dark', '--json')
  assert.equal(dark.status, 3, dark.stdout)
  assert.equal(JSON.parse(dark.stdout).results[0].verdict, '待确认')
  assert.match(dark.stdout, /not-dark/)
})
