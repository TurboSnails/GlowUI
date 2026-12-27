import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openStatic, withBrowser } from '../src/browser.ts'
import { compareKeyboard, walkKeyboard } from '../src/keyboard.ts'

const html = (body: string, style = '') => `<!doctype html><html lang="zh"><meta charset="utf-8"><title>订单</title>
<style>button{width:100px;height:44px;margin:8px}button:focus-visible{outline:3px solid green}${style}</style><main>${body}</main></html>`
const buttons = '<button id="private-1">查看</button><button id="private-2">编辑</button><button id="private-3">确认</button>'
const walk = (source: string, tabs?: number) => withBrowser(async b => {
  const { page } = await openStatic(b, source, { width: 390, height: 500 })
  try { return await walkKeyboard(page, { tabs }) } finally { await page.context().close() }
})

test('静态画面不变，实际 Tab 少一步且两处失去焦点提示。CLI 不输出属性、截图和输入值，能限制或跳过', t => {
  const dir = mkdtempSync(join(tmpdir(), 'glowui-keyboard-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const a = join(dir, 'a.html'), b = join(dir, 'b.html')
  const form = buttons + '<input value="private-value" aria-label="编号">'
  writeFileSync(a, html(form))
  writeFileSync(b, html(form.replace('id="private-2"', 'id="private-2" tabindex="-1"'), 'button:focus-visible{outline:none}'))
  const cli = (...args: string[]) => spawnSync(process.execPath, ['src/cli.ts', 'check', a, b, '--json', ...args], { encoding:'utf8' })
  const result = cli()
  assert.equal(result.status, 3, result.stderr + result.stdout)
  assert.doesNotMatch(result.stdout, /private-|preview|<input|<button/)
  const { keyboard, findings } = JSON.parse(result.stdout)
  assert.deepEqual(findings.map((f: any) => f.rule), ['focus-invisible', 'tab-removed', 'focus-invisible'])
  assert.equal(keyboard.rows[2].after.step, 2)
  assert.equal(keyboard.rows[3].after.status, 'manual')
  const skip = cli('--tabs', '0')
  assert.equal(skip.status, 0, skip.stdout)
  assert.equal(JSON.parse(skip.stdout).keyboard, undefined)
  assert.match(cli('--tabs', '101').stderr, /--tabs/)
})

test('按键进入首屏外的按钮，背景色和阴影也能标出焦点。仅完整路径才推断焦点消失', async () => {
  const old = await walk(html(buttons), 3)
  const page = html(buttons, `button:focus-visible{outline:none;background:#fed}
    button:last-child{display:block;margin-top:920px}
    button:last-child:focus-visible{background:ButtonFace;box-shadow:0 0 0 4px #124}`)
  const next = await walk(page, 3)
  assert.ok(next.complete)
  assert.deepEqual(next.stops.map(s => s.status), ['changed', 'changed', 'changed'])
  assert.deepEqual(compareKeyboard(next, old).findings, [])
  const sample = await walk(page, 2)
  assert.equal(sample.complete, false)
  assert.deepEqual(compareKeyboard(sample, old).findings, [])
})

test('同样数量的焦点问题换了位置，按控件比较。重排只提醒相对顺序改变，初始焦点不当作完整路径', async () => {
  const old = await walk(html(buttons, 'button:first-child:focus-visible{outline:none}'))
  const next = await walk(html(buttons.replace('id="private-2"', 'id="private-2" tabindex="1"'), 'button:last-child:focus-visible{outline:none}'))
  assert.deepEqual(next.stops.map(s => s.id), ['private-2', 'private-1', 'private-3'])
  const result = compareKeyboard(next, old)
  assert.deepEqual(result.findings.map(f => f.rule), ['tab-order', 'focus-invisible'])
  assert.match(result.findings[1].locations![0].path, /button:nth-of-type\(3\)/)
  assert.doesNotMatch(JSON.stringify(result), /private-/)
  const initial = await walk(html(buttons.replace('id="private-2"', 'id="private-2" autofocus')))
  assert.equal(initial.stops[0].step, 0)
  assert.equal(initial.complete, false)
  assert.ok(!compareKeyboard(initial, old).findings.some(f => f.rule === 'tab-removed'))
})

test('固定栏完全遮挡与部分遮挡分开判断，首份静态初稿也有提醒', async () => {
  const page = await walk(html('<button>编辑</button><button>确认</button><footer></footer>', `
    button{position:absolute;left:0;bottom:0;margin:0}button+button{left:130px;bottom:36px}
    footer{position:fixed;bottom:0;left:0;right:0;height:50px;background:#ddd;z-index:2}`))
  assert.deepEqual(page.stops.map(s => s.status), ['obscured','changed'])
  assert.deepEqual(compareKeyboard(page).findings.map(f => f.rule), ['focus-obscured'])
  assert.deepEqual(compareKeyboard(page, page).findings, [])
})

test('同类控件从一个增加到两个，原按钮继续匹配，不提示移除或改变顺序', async () => {
  const old = await walk(html('<button>保存</button>'))
  const next = await walk(html('<button>保存</button><button>取消</button>'))
  const result = compareKeyboard(next, old)
  assert.deepEqual(result.findings, [])
  assert.equal(result.keyboard.rows.length, 2)
  assert.equal(result.keyboard.rows[0].after?.step, 1)
})

test('页面禁止内联样式仍能检查，视口外的焦点不可见', async () => {
  const page = await walk('<meta http-equiv="Content-Security-Policy" content="style-src \'none\'"><button>编辑</button>')
  assert.ok(page.complete)
  assert.equal(page.stops[0].status, 'changed')
  const hidden = await walk(html('<button style="position:absolute;left:-500px">保存</button>'))
  assert.equal(hidden.stops[0].status, 'obscured')
})

test('严格样式策略下从命令行完成测量和实际 Tab 检查', t => {
  const dir = mkdtempSync(join(tmpdir(), 'glowui-static-'))
  t.after(() => rmSync(dir, {recursive:true,force:true}))
  const file = join(dir,'page.html')
  writeFileSync(file,`<!doctype html><html lang="zh"><meta http-equiv="Content-Security-Policy" content="style-src 'none'"><title>订单</title><main><button>确定</button></main>`)
  const result = spawnSync(process.execPath, ['src/cli.ts','check',file,file,'--json'], {encoding:'utf8'})
  assert.equal(result.status,0,result.stderr)
  assert.equal(JSON.parse(result.stdout).keyboard.rows[0].after.status,'changed')
})
