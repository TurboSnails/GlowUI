import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { openStatic, withBrowser } from '../src/browser.ts'
import { adjustText, readingFindings } from '../src/reading.ts'
import { measure } from '../src/measure.ts'

test('不生成方案也能查原页面，大字与间距分开检查，换行和位移本身不算问题', t => {
  const home = mkdtempSync(join(tmpdir(), 'glowui-reading-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const cli = (...args: string[]) => spawnSync(process.execPath, ['src/cli.ts', ...args], { encoding: 'utf8', env: { ...process.env, GLOWUI_HOME: home } })
  const html = join(home, 'order.html')
  writeFileSync(html, `<!doctype html><html lang="zh"><title>订单</title>
    <style>body{font:16px/1.3 system-ui}p{width:152px;overflow:hidden;white-space:nowrap}
    button{font:16px/1.4 system-ui;width:120px;padding:0;border:0;overflow:hidden;white-space:nowrap}
    .line{width:190px}</style>
    <main><h1>订单</h1><div class="line">欢迎查看本月账单明细</div><p>收货地址已同步更新</p>
    <button>确认收货</button><input type="password" value="private-value"></main></html>`)
  const create = cli('new', 'shop', '--html', html, '--size', '390x844', '--scale', '1')
  assert.equal(create.status, 0, create.stderr)
  const scan = cli('reading', 'shop', '--json')
  assert.equal(scan.status, 3, scan.stdout + scan.stderr)
  const report = JSON.parse(scan.stdout)
  assert.doesNotMatch(scan.stdout, /private-value|位移|折行/)
  assert.deepEqual(report.tests.map((x: any) => x.mode), ['large','spacing'])
  const [large, spacing] = report.tests
  assert.ok(large.findings.some((f: any) => f.rule === 'text-clipped' && f.message.includes('确认收货') && f.locations[0].box))
  assert.ok(spacing.findings.some((f: any) => f.rule === 'text-clipped' && f.message.includes('收货地址')))
  assert.ok(!spacing.findings.some((f: any) => f.message.includes('确认收货')))
  for (const name of ['normal.png','large.png','spacing.png','report.json']) assert.ok(existsSync(join(home,'runs','shop','.reading',name)))
})

test('嵌套字号只翻倍一次，原有宽行距不压缩，检查后恢复原样式', async () => {
  await withBrowser(async b => {
    const {page} = await openStatic(b, `<style>html{font-size:18px}section{font-size:1.5rem}
      p{font-size:0.8em;line-height:2;margin-block-end:3em;letter-spacing:.2em;word-spacing:.3em}
      span{font-size:0.75em}</style>
      <section><p style="color:red">Hello <span>World</span></p><button style="font-size:14px!important">确定</button></section>`, {width:390,height:640})
    try {
      const values = () => page.evaluate(() => Array.from(document.querySelectorAll('section,p,span,button'), e => {
        const s = getComputedStyle(e)
        return [s.fontSize,s.lineHeight,s.letterSpacing,s.wordSpacing,s.marginBlockEnd].map(v => parseFloat(v))
      }))
      const before = await values(), initial = await page.content()
      for (const mode of ['large','spacing'] as const) {
        const reset = await adjustText(page, mode)
        const after = await values()
        if (mode === 'large') after.forEach((row, i) => assert.ok(Math.abs(row[0]! - before[i]![0]! * 2) < 0.01))
        else {
          assert.deepEqual(after[1], before[1])
          assert.deepEqual(after[3]!.slice(0, 4), [14, 21, 1.68, 2.24])
        }
        await reset.evaluate(restore => restore())
        await reset.dispose()
        assert.equal(await page.content(), initial)
      }
    } finally { await page.context().close() }
  })
})

test('同段多行字挤在一起会提示，正常重排、原有裁切、屏幕阅读器专用文字不误报', async () => {
  await withBrowser(async b => {
    const {page} = await openStatic(b, `<style>p{width:145px;font:16px/1.4 system-ui;margin:40px 0}</style>
      <p style="line-height:19px">骑手即将到达，请保持手机畅通。</p>
      <p>可以正常换行阅读的文字</p>
      <span style="position:absolute;width:1px;height:1px;overflow:hidden">仅供读屏</span>
      <div style="width:28px;overflow:hidden;white-space:nowrap;font-size:14px">预先裁切</div>`, {width:390,height:620})
    try {
      const a = await measure(page,true)
      assert.deepEqual(readingFindings(a, a, 'spacing'), [])
      await adjustText(page,'large')
      const found = readingFindings(a, await measure(page,true), 'large')
      assert.ok(found.some(f => f.rule === 'lines-overlap' && f.message.includes('骑手') && f.locations?.[0]?.box))
      assert.ok(found.some(f => f.rule === 'text-clipped' && f.message.includes('预先裁切')))
      assert.doesNotMatch(JSON.stringify(found), /正常换行|仅供读屏/)
    } finally { await page.context().close() }
  })
})

test('容器切换后文字消失、跨元素遮挡和横向越界各自报告', async () => {
  await withBrowser(async b => {
    const {page} = await openStatic(b, `<!doctype html><style>
      main{width:10em;container-type:inline-size;font:16px/1.5 system-ui}
      @container (min-width:220px){.delivery{display:none}}
      section{position:relative}section span{position:absolute;top:0;white-space:nowrap}
    </style><main><div class="delivery">预计送达</div><section>
    <span>订单号</span><span style="left:70px">详情</span></section></main>`, {width:300,height:400})
    try {
      const base = await measure(page, true)
      await adjustText(page, 'large')
      const findings = readingFindings(base, await measure(page, true), 'large')
      assert.deepEqual(findings.map(f => f.rule).sort(), ['overflow-x','text-missing','text-overlap'])
      const prior = findings.find(f => f.rule === 'text-missing')!.locations?.[0]
      assert.equal(prior?.source, 'normal')
      assert.ok(prior?.box)
      assert.equal(findings.find(f => f.rule === 'text-overlap')!.locations?.length, 2)
    } finally { await page.context().close() }
  })
})

test('阅读命令一次核对两种配色，浅色独有的提醒也影响退出码，单组输出仍兼容旧脚本', t=>{
  const home=mkdtempSync(join(tmpdir(),'glowui-reading-both-'))
  t.after(()=>rmSync(home,{recursive:true,force:true}))
  const cli=(...args:string[])=>spawnSync(process.execPath,['src/cli.ts',...args],{encoding:'utf8',env:{...process.env,GLOWUI_HOME:home}})
  const path=join(home,'shop.html')
  writeFileSync(path,`<!doctype html><html lang="zh"><title>订单</title>
    <style>button{width:104px;white-space:nowrap;overflow:hidden;font:16px/1.5 system-ui}
    @media(prefers-color-scheme:dark){button{width:240px}}</style>
    <main><button>确认收货</button></main></html>`)
  const create=cli('new','shop','--html',path,'--size','390x844','--scale','1','--dark')
  assert.equal(create.status,0,create.stderr)
  const run=(...args:string[])=>cli('reading','shop','--size','320x740','--both-schemes',...args)
  for(const flag of ['--dark','--light']) assert.match(run(flag).stderr,/--both-schemes.*不能/)
  const pair=run('--json')
  assert.equal(pair.status,3,pair.stderr)
  const {colorScheme,results}=JSON.parse(pair.stdout)
  assert.equal(colorScheme,'both')
  assert.deepEqual(results.map((r:any)=>[r.width,r.height,r.dark,r.tests.length]),[[320,740,false,2],[320,740,true,2]])
  assert.ok(results[0].tests[0].findings.length)
  assert.deepEqual(results[1].tests.map((row:any)=>row.findings),[[],[]])
  assert.doesNotMatch(pair.stdout,/imageHashes/)
  const summary=run()
  assert.equal(summary.status,3,summary.stderr)
  const lines=summary.stdout.split('\n').filter(l=>l.startsWith('阅读检查'))
  assert.equal(lines.length,2)
  const dir=join(home,'runs','shop','.reading')
  assert.ok(lines[0].endsWith('浅色  '+join(dir,'history','320x740-light-p1')))
  assert.ok(lines[1].endsWith('深色  '+dir))
  for (const line of lines) assert.ok(existsSync(join(line.split('  ').at(-1)!,'large.png')))
  const single=cli('reading','shop','--json')
  assert.equal(single.status,0,single.stderr)
  assert.equal(JSON.parse(single.stdout).dark,true)
  assert.doesNotMatch(single.stdout,/imageHashes|results/)
})
