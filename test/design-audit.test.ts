import { test } from 'node:test'
import assert from 'node:assert/strict'
import { withBrowser } from '../src/browser.ts'
import { designPatch, designPicks, verifyDesignPatch } from '../src/design-repair.ts'
import { toCss } from '../src/patch.ts'
import { measure } from '../src/measure.ts'
import { auditDesign } from '../src/design-audit.ts'

const spec = `---
name: Shop
colors:
  primary: "#205F48"
  surface: "#fff"
  ink: "#192532"
typography:
  body:
    fontFamily: "Noto Sans SC"
    fontSize: 1rem
    fontWeight: 400
    lineHeight: 1.5
  title:
    fontSize: 24px
spacing:
  base: 8px
  large: 1rem
rounded:
  small: 4px
  large: 8px
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.surface}"
    rounded: "{rounded.large}"
---
# Shop`

test('按浏览器的根字号解析 rem，明确指定的组件与文字角色优先于全局取值', async () => {
  await withBrowser(async b => {
    const p = await b.newPage({viewport:{ width:390, height:640 }})
    try {
      await p.setContent(`<!doctype html><style>
        html{font-size:18px}body{margin:0}
        p{font:400 1rem/1.5 "Noto Sans SC",sans-serif;color:#192532;margin:0;padding:8px 1rem}
        button{background:#192532;color:#fff;border:0;border-radius:4px;padding:11px}
        </style><p data-design-typography="body">订单</p>
        <p data-design-typography="body" style="font-size:24px">数量</p>
        <button data-design-component="button-primary">支付</button>
        <p hidden style="font-size:99px">隐藏</p><p style="margin-top:900px;font-size:91px">屏外</p>`)
      const report = auditDesign(spec, await measure(p))
      const has = (status:string, actual:string, expected:string) => report.rows.some(x => x.status===status && x.actual===actual && x.expected===expected)
      assert.ok(has('match','18px','18px'))
      assert.ok(has('match','27px','27px'))
      assert.ok(has('review','24px','18px'))
      assert.ok(has('review','#192532','#205F48'))
      assert.ok(has('review','4px','8px'))
      assert.ok(has('review','11px','8px、18px'))
      assert.ok(report.rows.every(x=>x.locations[0]?.box))
      assert.doesNotMatch(JSON.stringify(report),/99px|91px|订单|支付/)
      const picks = report.rows.flatMap((x,index) => x.status==='review' && (x.label.startsWith('button-primary · ') || x.label==='内边距') ? [{index,value:x.choices![0]!}] : [])
      const patch = designPatch(spec,await measure(p),[],report,designPicks(report,picks))
      assert.equal(patch.summary.count,3)
      await p.addStyleTag({content:toCss(patch.changes,true)})
      const next = await measure(p)
      verifyDesignPatch(next,patch.changes)
      const fixed = auditDesign(spec, next)
      assert.ok(fixed.review < report.review)
      assert.ok(fixed.rows.some(x=>x.status==='match' && x.actual==='#205F48'))
    } finally { await p.close() }
  })
})

test('无标注时不把金额专属的字重套到按钮上，缺失的组件引用也不能靠全局色板判为符合', async () => {
  await withBrowser(async b => {
    const p = await b.newPage()
    try {
      await p.setContent('<!doctype html><button data-design-component="button-primary" style="font:400 16px Arial;background:#205F48">确认</button>')
      const rules = spec.replace('    fontWeight: 400','').replace('    fontSize: 24px','    fontSize: 24px\n    fontWeight: 600')
      const m = await measure(p)
      const result = auditDesign(rules, m)
      assert.ok(!result.rows.some(x => x.label === '字重'))
      const broken = auditDesign(rules.replace('{colors.primary}', '{colors.missing}'), m)
      assert.ok(broken.rows.some(x => x.status === 'unknown' && x.label.includes('背景色')))
      assert.ok(!broken.rows.some(x => x.status === 'match' && x.label.includes('背景色')))
    } finally { await p.close() }
  })
})

test('长列表合并相同偏差并保留总数，渐变、半透明与无法解析的规范不作合格结论', async () => {
  await withBrowser(async b => {
    const p = await b.newPage()
    try {
      await p.setContent('<style>body{margin:0}span{font-size:12px;color:rgba(0,0,0,.5);background:linear-gradient(red,blue)}</style>' + '<span>条</span>'.repeat(30))
      const m = await measure(p)
      const report = auditDesign(spec,m)
      const row = report.rows.find(x=>x.actual==='12px')
      assert.equal(row?.count,30)
      assert.ok(row!.locations.length < 30)
      assert.ok(report.unknown >= 30)
      // 旧版只保存了规范值与示例位置，仍须重新定位整组，包括示例之外的锁定项。
      delete row!.choices
      const picks = designPicks(report,[{index:report.rows.indexOf(row!),value:'16px'}])
      const patch = designPatch(spec,m,[],report,picks)
      assert.equal(patch.changes.length,30)
      const last = patch.changes.at(-1)!.selectors[0]!
      assert.throws(()=>designPatch(spec,m,[last],report,picks),/锁定/)
      await p.addStyleTag({content:toCss(patch.changes,true)})
      verifyDesignPatch(await measure(p),patch.changes)
      for (const invalid of ['正文清晰，主色 #205F48','---\ncolors: [\n---','---\ncolors:\n  primary: invalid\n---']) {
        const result = auditDesign(invalid,m)
        assert.ok(result.note)
        assert.equal(result.match + result.review,0)
      }
      assert.ok(auditDesign(spec,{...m,nodes:[]}).note)
    } finally { await p.close() }
  })
})
