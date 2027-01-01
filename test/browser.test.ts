import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { openStatic, withBrowser, withCaseBrowser } from '../src/browser.ts'
import type { Case } from '../src/store.ts'

const legacy: Case = {
  id: 'pickup', title: '取书凭证', source: { kind: 'brief', path: 'brief.md' },
  viewport: { width: 320, height: 740, scale: 2 }, locked: [], platform: 'web'
}
const fresh: Case = { ...legacy, raster: 'cpu' }

test('新需求与旧稿同时复查时，各自复用同一渲染方式，网页不跟随需求的设置', async () => {
  await withBrowser(async original => {
    await withCaseBrowser(fresh, async current => {
      assert.notEqual(current, original)
      await withCaseBrowser({ ...fresh, colorScheme: 'dark' }, async b => assert.equal(b, current))
      await withCaseBrowser(legacy, async b => assert.equal(b, original))
      await withCaseBrowser({ ...fresh, source: { kind: 'url', url: 'https://example.invalid' } }, async b => assert.equal(b, original))
    })
  })
})

test('取书凭证在窄屏保留底部圆角，多次重绘修正前后的截图各自相同', async () => {
  const html = readFileSync(new URL('./fixtures/pickup-corners.html', import.meta.url), 'utf8')
  const { scale, ...size } = fresh.viewport
  await withCaseBrowser(fresh, async browser => {
    const capture = async () => {
      const { page } = await openStatic(browser, html, size, scale)
      try {
        const before = await page.screenshot()
        await page.addStyleTag({ content: 'header{border-top-left-radius:16px;border-top-right-radius:16px}' })
        assert.equal(await page.locator('header').evaluate(e => getComputedStyle(e).borderRadius), '16px 16px 8px 8px')
        return { before, after: await page.screenshot() }
      } finally { await page.context().close() }
    }
    const first = await capture()
    assert.ok(!first.before.equals(first.after))
    for (let i = 0; i < 5; i++) {
      const next = await capture()
      assert.ok(first.before.equals(next.before))
      assert.ok(first.after.equals(next.after))
    }
  })
})
