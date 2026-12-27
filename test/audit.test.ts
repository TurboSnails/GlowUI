import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { compareFiles } from '../src/scene.ts'

const html = (names: boolean[]) => `<!doctype html><html lang="zh"><title>订单页</title>
  <style>button{width:40px;height:40px}</style><main><h1>订单</h1>
  ${names.map((named, i) => `<button id="private-${i}" ${named ? 'aria-label="操作"' : ''}></button>`).join('')}
  <input value="private-value" id="private-id" aria-label="订单号"></main></html>`

test('单独检查 HTML，两个按钮交换无障碍名称，画面和问题总数一样也要提醒，并指出新位置', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'glowui-check-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const a = join(dir, 'before.html'), b = join(dir, 'after.html')
  writeFileSync(a, html([false, true, false]))
  writeFileSync(b, html([true, false, false]))
  const cli = spawnSync(process.execPath, ['src/cli.ts', 'check', a, b, '--json', '--size', '390x844'], { encoding: 'utf8' })
  assert.equal(cli.status, 3, cli.stderr + cli.stdout)
  assert.doesNotMatch(cli.stdout, /private-|<button/)
  const report = JSON.parse(cli.stdout)
  assert.equal(report.verdict, 'manual')
  assert.equal(report.findings.length, 1)
  const f = report.findings[0]
  assert.equal(f.rule, 'axe-button-name')
  assert.match(f.message, /新增 1 处.*按钮/)
  assert.equal(f.locations.length, 1)
  assert.match(f.locations[0].path, /button:nth-child\(3\)$/)
  assert.ok(f.locations[0].box.x > 10)
  writeFileSync(b, html([true, true, false]))
  assert.equal((await compareFiles(a, b, [], '390x844')).verdict, 'pass')
})

test('总数下降仍报告新位置，原有问题不重复报，另检查 WCAG 2.1 的自动填充属性', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'glowui-check-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const a = join(dir, 'before.html'), b = join(dir, 'after.html')
  writeFileSync(a, html([false, false, true]))
  writeFileSync(b, html([true, true, false]).replace('<input ', '<input autocomplete="bogus" '))
  const report = await compareFiles(a, b, [], '390x844')
  assert.equal(report.verdict, 'manual')
  assert.deepEqual(report.findings.map(f => f.rule).sort(), ['axe-autocomplete-valid', 'axe-button-name'])
  assert.doesNotMatch(JSON.stringify(report), /private-|<input/)
})
