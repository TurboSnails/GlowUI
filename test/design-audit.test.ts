import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { withBrowser } from '../src/browser.ts'
import { buttonFallback, trialLimit, deferralPlans, designPatch, designPicks, fontContext, fontTrials, gapMinimums, inkTrial, lockedButtonProbes, paddingAfterClip, preservesReviews, previewFeedback, tryDimensions, verifyDesignPatch } from '../src/design-repair.ts'
import { mergeChanges, toCss } from '../src/patch.ts'
import { measure } from '../src/measure.ts'
import { auditDesign, blockedButtonPairs, withGapAlerts, type AuditTargets, type DesignAudit } from '../src/design-audit.ts'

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

test('数值推荐只选微调范围内唯一最近的一档，保留角色、等距和手动项', async () => {
  await withBrowser(async b => {
    const p = await b.newPage()
    try {
      await p.setContent(`<style>html{font-size:16px}body{margin:0}p{margin:0;padding:13px 12px;font:19px Arial;border-radius:5px}</style>
        <p>订单</p><p data-design-typography="body" style="font-size:23px;padding:60px;border-radius:3px 0">价格</p>`)
      const m = await measure(p)
      const report = auditDesign(spec, m)
      const row = (actual:string) => report.rows.find(x => x.status==='review' && x.actual===actual)!
      assert.equal(row('13px').recommendation?.value,'16px')
      assert.equal(row('19px').recommendation?.value,'16px')
      assert.equal(row('5px').recommendation?.value,'4px')
      assert.deepEqual(row('23px').choices,['16px'])
      assert.equal(row('12px').recommendation,undefined)
      assert.equal(row('60px').recommendation,undefined)
      assert.equal(row('3px').recommendation?.value,'4px')
      assert.equal(row('3px').label,'圆角（左上、右下）')
      assert.ok(report.rows.filter(x => x.status!=='review').every(x => !x.recommendation))
      const manual = designPicks(report,[{index:report.rows.indexOf(row('13px')),value:'8px'}])
      assert.equal(designPatch(spec,m,[],report,manual).changes[0]!.value,'8px')
    } finally { await p.close() }
  })
})

test('文字色按整组实测背景和字号筛选色板，包含第七处及无法判断的背景', async () => {
  const rules = '---\nname: Ink\ncolors:\n  ink: "#666666"\n  muted: "#797979"\n  paper: "#ffffff"\n---\n# Ink'
  await withBrowser(async b => {
    const p = await b.newPage()
    try {
      await p.setContent('<style>span{color:#787878;font-size:16px}</style>'+'<span>金额</span>'.repeat(7))
      const ink = async () => auditDesign(rules, await measure(p)).rows.find(x=>x.label==='文字颜色')!
      assert.equal((await ink()).recommendation?.value,'#666666')
      await p.addStyleTag({content:'span{font-size:24px}'})
      assert.equal((await ink()).recommendation?.value,'#797979')
      await p.addStyleTag({content:'span:last-child{background:#777}'})
      assert.equal((await ink()).recommendation,undefined)
      await p.addStyleTag({content:'span:last-child{background:linear-gradient(red,blue)}'})
      assert.equal((await ink()).recommendation,undefined)
      await p.addStyleTag({content:'span{color:#000}span:last-child{background:white}'})
      assert.equal((await ink()).recommendation,undefined)
    } finally { await p.close() }
  })
})

test('色板按视觉色差排序，多档背景色保留手动选择', async () => {
  const rules = '---\nname: Blue\ncolors:\n  teal: "#407080"\n  blue: "#406098"\n---\n# Blue'
  await withBrowser(async b => {
    const p = await b.newPage()
    try {
      await p.setContent('<p style="color:#406080;background:white">订单</p>')
      const report = auditDesign(rules,await measure(p))
      // RGB 数值上绿色通道相差 16，蓝色通道相差 24，转到 Oklab 后第二档更近。
      assert.equal(report.rows.find(x => x.label==='文字颜色')!.recommendation?.value,'#406098')
      const background = report.rows.find(x => x.label==='背景色')!
      assert.equal(background.recommendation,undefined)
      assert.deepEqual(background.choices,['#407080','#406098'])
    } finally { await p.close() }
  })
})

test('配色依据区分大字与正文，逐行取各处最小值，遇到未知背景不输出局部结论',async()=>{
  const rules='---\nname: Queue\ncolors:\n  quiet: "#777777"\n  close: "#767676"\n  strong: "#707070"\n---\n# Queue'
  await withBrowser(async b=>{
    const p=await b.newPage()
    try {
      await p.setContent('<style>p{font:16px/1.5 sans-serif;color:#787878}p:first-child{font-size:24px}p:last-child{background:#f8f8f8}</style><p>标题</p><p>订单</p><p id="private">凭证</p>')
      const m=await measure(p), report=auditDesign(rules,m)
      const index=report.rows.findIndex(x=>x.label==='文字颜色')
      const picks=[{index,value:'#777777'}], patch=designPatch(rules,m,[],report,picks)
      const trial=inkTrial(patch,picks)
      await p.addStyleTag({content:toCss(patch.changes,true)})
      const next=await measure(p)
      previewFeedback(m,next,next,patch,trial)
      const proof=trial.comparisons(trial.result().alternatives)
      assert.deepEqual(proof[0].columns.map(c=>c.value),['#777777','#767676','#707070'])
      assert.deepEqual(proof[0].rows.map(r=>[r.size,r.minimum,...r.cells.map(x=>x.ratio)]),[
        ['',3,'4.47:1','4.54:1','4.95:1'],
        ['',4.5,'4.21:1','4.27:1','4.66:1']
      ])
      assert.doesNotMatch(JSON.stringify(proof),/凭证|private|#F8F8F8|selector|nth-of-type/)
      await p.addStyleTag({content:'p:last-child{background:linear-gradient(red,blue)}'})
      previewFeedback(m,await measure(p),next,patch,trial,'320x740')
      assert.deepEqual(trial.comparisons([]),[])
    } finally {await p.close()}
  })
})

test('页面主题只识别明确的根标记，按类名切换时每个选择器都遵守页面主题',async()=>{
  const rules='---\nname: Order\ncolors:\n  gray: "#737373"\n  muted: "#808080"\n---\n# Order'
  await withBrowser(async browser=>{
    const page=await browser.newPage({colorScheme:'light'})
    try {
      for(const attrs of ['data-theme="custom"','class="light dark"','data-theme="light" data-bs-theme="dark"','class="highlight"']){
        await page.setContent('<html '+attrs+'><body><p data-theme="dark">局部</p></body></html>')
        assert.equal((await measure(page)).pageTheme,undefined)
      }
      await page.setContent('<html class="site dark"><style>p{color:#727272;background:white}.dark p{background:#121212}</style><p id="order">取件</p><p id="queue">排队</p></html>')
      const m=await measure(page), report=auditDesign(rules,m)
      assert.deepEqual(report.pageTheme,{source:'class',dark:true})
      const index=report.rows.findIndex(x=>x.label==='文字颜色')
      const pick={index,value:'#808080',themes:{light:'#737373',dark:'#808080',source:'class'}}
      const picks=designPicks(report,[pick])
      const {changes}=designPatch(rules,m,[],report,picks)
      const selectors=changes.flatMap(c=>c.selectors)
      assert.equal(selectors.length,2)
      const css=toCss([{...changes[0],selectors}])
      assert.doesNotMatch(css,/prefers-color-scheme/)
      await page.addStyleTag({content:css})
      for (const mode of ['dark','light','','dark']) {
        await page.evaluate(mode=>document.documentElement.className='site '+mode,mode)
        const values=await page.locator('p').evaluateAll(els=>els.map(el=>getComputedStyle(el).color))
        assert.deepEqual(values,Array(2).fill(mode==='dark'?'rgb(128, 128, 128)':'rgb(115, 115, 115)'))
      }
      await page.evaluate(()=>document.documentElement.className='site light')
      const other=await measure(page)
      assert.throws(()=>designPatch(rules,other,[],report,picks),/主题已变化/)
    } finally {await page.close()}
  })
})

test('分主题试色按浏览器偏好归组，同一主题内有冲突不拆分，手选通用色会移除旧主题规则',async()=>{
  const rules='---\nname: Order\ncolors:\n  paper: "#FFFFFF"\n  night: "#121212"\n  gray: "#737373"\n  muted: "#808080"\n---\n# Order'
  await withBrowser(async b=>{
    const page=await b.newPage()
    try {
      await page.setContent('<style>p{font:16px/1.5 sans-serif;background:white;color:#727272}</style><p>通知</p>')
      const from=await measure(page), report=auditDesign(rules,from)
      const index=report.rows.findIndex(x=>x.label==='文字颜色')
      const pick={index,value:'#737373'}, themes={light:'#737373',dark:'#808080'}
      const patch=designPatch(rules,from,[],report,[pick])
      const trial=inkTrial(patch,[pick])
      await page.addStyleTag({content:toCss(patch.changes)})
      const light=await measure(page)
      previewFeedback(from,light,light,patch,trial,'',false)
      await page.addStyleTag({content:'p{background:#121212}'})
      const dark=await measure(page)
      previewFeedback(from,dark,light,patch,trial,'390x844-dark',true)
      assert.deepEqual(trial.themeChanges([]),[{...pick,themes}])
      // 深色模式下也可能有白底内容，不能按底色把它错误地分到浅色模式。
      previewFeedback(from,light,light,patch,trial,'820x1180-dark',true)
      assert.deepEqual(trial.themeChanges([]),[])
      const pair=designPicks(report,[{...pick,themes}])
      const fixed=designPatch(rules,from,[],report,pair)
      assert.throws(()=>designPatch(rules,from,[],report,pair,true),/主画面/)
      assert.throws(()=>designPatch(rules,from,fixed.changes[0].selectors,report,pair),/锁定/)
      assert.match(toCss(fixed.changes),/prefers-color-scheme: dark/)
      assert.equal(toCss(mergeChanges(fixed.changes,patch.changes)),toCss(patch.changes))
    } finally {await page.close()}
  })
})

test('背景试算按实际底色来源分组，保留独立徽标，透明叠层和渐变不猜色',async()=>{
  const rules='---\nname: Ticket\ncolors:\n  paper: "#FFFFFF"\n  fog: "#EEEEEE"\n  ink: "#686868"\n  dark: "#222222"\n---\n# Ticket'
  await withBrowser(async b=>{
    const p=await b.newPage()
    try {
      for (const overlay of ['#222','rgba(0,0,0,.25)','linear-gradient(black,white)']) {
        await p.setContent('<style>button{background:#fcfcfc;font:16px/1.5 sans-serif}span{color:#747474}b{background:'+overlay+';color:#fff}</style><button id="receipt"><span id="caption">详情</span><b id="badge">3</b></button>')
        const m=await measure(p), report=auditDesign(rules,m)
        const index=report.rows.findIndex(r=>r.actual==='#FCFCFC')
        const picks=[{index,value:'#EEEEEE'}]
        const patch=designPatch(rules,m,[],report,picks)
        assert.deepEqual(patch.changes.map(c=>c.property),['background-color'])
        await p.addStyleTag({content:toCss(patch.changes,true)})
        const next=await measure(p), trial=inkTrial(patch)
        const caption=next.nodes.find(n=>n.selector==='#caption')!, badge=next.nodes.find(n=>n.selector==='#badge')!
        assert.equal(caption.backdropOwner,'#receipt')
        const result=previewFeedback(m,next,next,patch,trial)
        assert.doesNotMatch(JSON.stringify(result),/receipt|caption|badge|详情/)
        if (overlay==='#222') {
          assert.equal(badge.backdropOwner,'#badge')
          assert.deepEqual(trial.backgroundChanges(),[{index,value:'#FFFFFF'}])
          assert.equal(result.onlyContrast,true)
        } else {
          assert.equal(badge.backdropOwner,'#receipt')
          assert.equal(badge.backdrop,null)
          assert.match(result.warnings.join(''),/无法判断/)
          assert.equal(result.onlyContrast,false)
          assert.deepEqual(trial.backgroundChanges(),[])
        }
      }
    } finally {await p.close()}
  })
})

test('背景试算不能让同组另一处原本合格的文字跌破门槛',async()=>{
  const rules='---\nname: Ticket\ncolors:\n  middle: "#767676"\n  dark: "#707070"\n---\n# Ticket'
  await withBrowser(async b=>{
    const p=await b.newPage()
    try {
      await p.setContent('<style>p{background:#747474;color:black;font:16px/1.5 sans-serif}p+p{color:#f8f8f8}</style><p>订单</p><p>取件</p>')
      const m=await measure(p), report=auditDesign(rules,m)
      const index=report.rows.findIndex(r=>r.actual==='#747474')
      assert.equal(report.rows[index].count,2)
      const patch=designPatch(rules,m,[],report,[{index,value:'#707070'}])
      const trial=inkTrial(patch)
      await p.addStyleTag({content:toCss(patch.changes,true)})
      const next=await measure(p)
      const feedback=previewFeedback(m,next,next,patch,trial)
      assert.match(feedback.warnings.join(''),/4\.24:1/)
      assert.match(feedback.readings.join('')+feedback.warnings.join(''),/4\.5:1/)
      assert.deepEqual(trial.backgroundChanges(),[])
    } finally {await p.close()}
  })
})

test('加选文字颜色遵守组件指定色，保护同组锁定项、旧报告和未勾选的补丁范围',async()=>{
  const rules='---\nname: Queue\ncolors:\n  ink: "#737373"\n  alternative: "#767676"\ntypography:\n  body:\n    fontSize: 22px\ncomponents:\n  receipt:\n    textColor: "{colors.ink}"\n---\n# Queue'
  await withBrowser(async b=>{
    const p=await b.newPage()
    try {
      await p.setContent('<style>p{font:24.25px/38px sans-serif;margin:0;color:#888}p+p{font-size:22px}</style><p data-design-component="receipt">号码</p><p data-design-component="receipt">取件处</p><p>备注</p>')
      const m=await measure(p), report=auditDesign(rules,m)
      const picks=designPicks(report,[{index:report.rows.findIndex(x=>x.label==='字号'),value:'22px'}])
      const patch=designPatch(rules,m,[],report,picks)
      const index=report.rows.findIndex(x=>x.label==='receipt · 文字颜色')
      assert.deepEqual(patch.changes.map(c=>c.property),['font-size'])
      assert.equal(patch.summary.count,1)
      assert.deepEqual(patch.relatedInks.map(x=>x.index),[index])
      const [group]=patch.relatedInks
      assert.equal(group.selectors.length,2)
      assert.deepEqual(group.choices,['#737373'])
      assert.deepEqual(designPatch(rules,m,[group.selectors[1]],report,picks).relatedInks,[])
      await p.addStyleTag({content:toCss(patch.changes,true)})
      const next=await measure(p), trial=inkTrial(patch)
      previewFeedback(m,next,next,patch,trial)
      assert.deepEqual(trial.result().alternatives,[])
      assert.deepEqual(trial.result(true).alternatives,[{index,value:'#737373'}])
      report.rows[index].count++
      assert.deepEqual(designPatch(rules,m,[],report,picks).relatedInks,[])
      report.rows[index].count--
      delete report.rows[index].choices
      assert.deepEqual(designPatch(rules,m,[],report,picks).relatedInks,[])
    } finally {await p.close()}
  })
})

test('加选文字颜色的对比度说明排除未修改组的既有低对比度位置',async()=>{
  const rules='---\nname: Receipt\ncolors:\n  ink: "#727272"\n  muted: "#878787"\ntypography:\n  body:\n    fontSize: 22px\n---\n# Receipt'
  await withBrowser(async b=>{
    const p=await b.newPage()
    try {
      await p.setContent('<style>p{font:24.25px/38px sans-serif;color:#888;margin:0}p+p{color:#707070}p:last-child{font-size:22px;background:#bbb}</style><p>取号</p><p>订单</p><p>无需重复取号</p>')
      const m=await measure(p), report=auditDesign(rules,m)
      const font={index:report.rows.findIndex(x=>x.label==='字号'),value:'22px'}
      const ink={index:report.rows.findIndex(x=>x.actual==='#888888'),value:'#727272'}
      const patch=designPatch(rules,m,[],report,[font])
      assert.equal(patch.relatedInks.length,2)
      const trial=inkTrial(patch)
      await p.addStyleTag({content:toCss(patch.changes,true)})
      const next=await measure(p)
      previewFeedback(m,next,next,patch,trial)
      assert.deepEqual(trial.result(true).alternatives,[ink])
      const fixed=designPatch(rules,m,[],report,[font,ink]), verified=inkTrial(fixed)
      await p.addStyleTag({content:toCss(fixed.changes,true)})
      const after=await measure(p)
      assert.deepEqual(previewFeedback(m,after,after,fixed,verified).warnings,[])
      assert.deepEqual(trial.evidence(verified.minima),[{index:ink.index,minimum:4.5,before:'3.54:1',after:'4.81:1'}])
    } finally {await p.close()}
  })
})

test('试色考虑同时缩小的字号，无法复核所有目标时不提供替代色',async()=>{
  const rules='---\nname: Ink\ncolors:\n  ink: "#666666"\n  muted: "#797979"\ntypography:\n  body:\n    fontSize: 16px\n---\n# Ink'
  await withBrowser(async b=>{
    const p=await b.newPage()
    try {
      await p.setContent('<style>p{color:#787878;font-size:24px}</style><p>取件时间</p><p>请出示凭证</p>')
      const before=await measure(p), report=auditDesign(rules,before)
      const index=report.rows.findIndex(x=>x.label==='文字颜色')
      assert.equal(report.rows[index].recommendation?.value,'#797979')
      const picks=[{index,value:'#797979'},{index:report.rows.findIndex(x=>x.label==='字号'),value:'16px'}]
      const patch=designPatch(rules,before,[],report,picks)
      await p.addStyleTag({content:toCss(patch.changes,true)})
      const main=await measure(p)
      const result=previewFeedback(before,main,main,patch)
      // 缩小第一段会带动第二段上移。单看缩小后的静态画面，才只剩对比度风险。
      assert.match(result.warnings.join(''),/位移超过 12px，最大位移 [\d.]+px/)
      assert.doesNotMatch(result.warnings.join(''),/取件时间|请出示凭证/)
      assert.equal(result.onlyContrast,false)
      assert.equal(previewFeedback(main,main,main,patch).onlyContrast,true)
      assert.match(result.warnings.join(''),/低于 4\.5/)
      assert.deepEqual(result.alternatives,[{index,value:'#666666'}])
      const last=p.locator('p').last()
      await last.evaluate(el=>(el as HTMLElement).style.setProperty('color','#999','important'))
      const mismatch=previewFeedback(main,await measure(p),main,patch)
      assert.equal(mismatch.onlyContrast,false)
      assert.match(mismatch.warnings.join(''),/未达到修正值/)
      assert.deepEqual(mismatch.alternatives,[])
      await last.evaluate(el=>(el as HTMLElement).style.removeProperty('color'))
      await p.addStyleTag({content:'p:last-child{background:linear-gradient(red,blue)}'})
      const unsure=previewFeedback(main,await measure(p),main,patch)
      assert.equal(unsure.onlyContrast,false)
      assert.match(unsure.warnings.join(''),/无法判断/)
      assert.deepEqual(unsure.alternatives,[])
      await p.addStyleTag({content:'p:last-child{display:none}'})
      const partial=previewFeedback(main,await measure(p),main,patch)
      assert.equal(partial.onlyContrast,false)
      assert.match(partial.warnings.join(''),/不可见/)
      assert.deepEqual(partial.alternatives,[])
    } finally {await p.close()}
  })
})

test('窄屏预览标出新增裁切，不泄露文字，也不把原有裁切计为新增',async()=>{
  const rules='---\nname: Width\ntypography:\n  title:\n    fontSize: 24px\n---\n# Width'
  await withBrowser(async b=>{
    const p=await b.newPage({viewport:{width:820,height:640}})
    try {
      await p.setContent('<style>p{font:16px/30px monospace;overflow:hidden;white-space:nowrap}@media(max-width:400px){p{width:120px}}</style><p>1234567890</p>')
      const before=await measure(p), report=auditDesign(rules,before)
      const patch=designPatch(rules,before,[],report,[{index:report.rows.findIndex(x=>x.label==='字号'),value:'24px'}])
      const css=toCss(patch.changes,true)
      const style=await p.addStyleTag({content:css})
      const main=await measure(p)
      assert.deepEqual(previewFeedback(before,main,main,patch).warnings,[])
      await style.evaluate(el=>(el as Element).remove())
      await p.setViewportSize({width:320,height:740})
      const phone=await measure(p)
      await p.addStyleTag({content:css})
      const next=await measure(p)
      const warnings=previewFeedback(phone,next,main,patch).warnings
      assert.match(warnings.join(''),/裁切增加/)
      assert.doesNotMatch(warnings.join(''),/1234567890/)
      assert.deepEqual(previewFeedback(next,next,main,patch).warnings,[])
    } finally {await p.close()}
  })
})

test('试算轮流尝试不同属性，每组第一个合适值即停止，最多试六档',async()=>{
  const groups=[0,1,2].map(index=>[8,9,10,11,12].map(px=>({index,value:px+'px'})))
  const visited:string[]=[]
  const result=await tryDimensions(groups,async([{index,value}],step,limit)=>{
    visited.push(index+'-'+value)
    assert.equal(step,visited.length)
    assert.equal(limit,6)
    return index===1 || value==='10px'
  })
  assert.deepEqual(visited,['0-8px','1-8px','2-8px','0-9px','2-9px','0-10px'])
  assert.deepEqual(result,{tried:6,choices:[{index:1,value:'8px'},{index:0,value:'10px'}]})
  await assert.rejects(tryDimensions(groups,async()=>{throw new Error('已停止')}),/已停止/)
})

test('两项联动先试同一控件上的选项，按距离换档，首个通过的组合即停',async()=>{
  const groups=[[12],[16,14],[8,4]].map((values,index)=>values.map(n=>({index,value:n+'px'})))
  const targets=new Map([[0,new Set(['#other'])],[1,new Set(['#buy > span'])],[2,new Set(['#buy'])]])
  const tested:string[]=[]
  const match=await tryDimensions(groups,async(picks)=>{
    if (picks.length===1) return false
    tested.push(picks.map(p=>p.index+'='+p.value).join(','))
    return picks[0].index===1 && picks[1].value==='4px'
  },targets)
  assert.deepEqual(tested,['1=16px,2=8px','0=12px,1=16px','0=12px,2=8px','1=16px,2=4px'])
  assert.deepEqual(match,{choices:[],tried:5,pairsTried:4,pair:[groups[1][0],groups[2][1]]})
})

test('两项联动分别限制单项和组合次数，不重复或组合同一项，失败及中断不产生建议',async()=>{
  const groups=[0,1,2].map(index=>Array.from({length:40},(_,i)=>({index,value:i+'px'})))
  const seen=new Set()
  const result=await tryDimensions(groups,async(picks,step,limit)=>{
    assert.equal(limit,6)
    assert.ok(step>=1 && step<=limit)
    assert.equal(new Set(picks.map(p=>p.index)).size,picks.length)
    seen.add(JSON.stringify(picks))
    return false
  })
  assert.equal(seen.size,12)
  assert.deepEqual(result,{tried:6,pairsTried:6,choices:[]})
  await assert.rejects(tryDimensions(groups,async picks=>{
    if (picks.length===2) throw new Error('已停止')
    return false
  }),/已停止/)
})

test('只修正卡片的指定圆角，独立推荐同值不同角，保留其他角的响应式样式',async()=>{
  await withBrowser(async browser=>{
    const page=await browser.newPage({viewport:{width:640,height:520}})
    try {
      await page.setContent(`<!doctype html><style>
        section{height:54px;background:#fff;border-radius:9px 9px 0 5px}
        #other{border-radius:0 9px 9px 0}
        #all{border-radius:9px}
        #mixed{border-radius:25% 6px 48px 7px / 25% 6px 48px 10px}
        @media(max-width:400px){#sheet{border-bottom-left-radius:14px}}
      </style><section id="sheet">选择自提站</section><section id="other">配送范围</section>
      <section id="all">订单</section><section id="mixed">筛选</section>`)
      const m=await measure(page)
      const report=auditDesign(spec,m)
      const row=(label:string)=>report.rows.find(r=>r.status==='review' && r.label===label)!
      const top=row('圆角（左上、右上）')
      assert.equal(top.recommendation?.value,'8px')
      assert.equal(top.count,1)
      assert.equal(row('圆角（右上、右下）').recommendation?.value,'8px')
      assert.equal(row('圆角').recommendation?.value,'8px')
      assert.equal(row('圆角（左下）').recommendation?.value,'4px')
      assert.equal(row('圆角（右上）').recommendation,undefined)
      assert.equal(row('圆角（右下）').recommendation,undefined)
      for (const value of ['25%','7px 10px']) {
        const manual=report.rows.find(r=>r.actual===value)!
        assert.equal(manual.status,'unknown')
        assert.equal(manual.choices,undefined)
      }
      const plan=(r:typeof top,value:string,locks:string[]=[])=>designPatch(spec,m,locks,report,
        designPicks(report,[{index:report.rows.indexOf(r),value}]))
      assert.throws(()=>plan(row('圆角（右下）'),'8px'),/上限/)
      const patch=plan(top,'8px')
      assert.throws(()=>plan(top,'8px',patch.changes[0].selectors),/锁定/)
      assert.deepEqual(patch.changes.map(c=>c.property),['border-top-left-radius','border-top-right-radius'])
      assert.equal(patch.numbers.length,0)
      assert.doesNotMatch(toCss(patch.changes),/border-radius:|border-bottom/)
      await page.addStyleTag({content:toCss(patch.changes)})
      const after=await measure(page)
      verifyDesignPatch(after,patch.changes)
      assert.equal(auditDesign(spec,after).review,report.review-1)
      const radii=()=>page.locator('section').evaluateAll(nodes=>nodes.map(n=>getComputedStyle(n).borderRadius))
      assert.deepEqual((await radii()).slice(0,3),['8px 8px 0px 5px','0px 9px 9px 0px','9px'])
      await page.setViewportSize({width:390,height:520})
      assert.equal((await radii())[0],'8px 8px 0px 14px')
    } finally {await page.close()}
  })
})

test('相同间距按边与行列独立选择，保留其他方向的锁定、响应式取值和旧稿分组',async()=>{
  const rules='---\nname: Tickets\nspacing:\n  sm: 8px\n  md: 16px\n---\n# Tickets'
  await withBrowser(async b=>{
    const page=await b.newPage()
    try {
      await page.setContent(`<!doctype html><style>
        body{margin:0}
        article{padding:13px 8px;margin-top:13px}
        aside{padding:8px 13px;margin-left:13px}
        footer{padding:13px}
        nav,header{display:grid;grid-template-columns:repeat(2,1fr);gap:13px 8px}
        header{gap:8px 13px}
        @media(max-width:400px){article{padding-inline:24px}}
      </style><article>取件信息</article><aside>取件码</aside><footer>取件须知</footer>
        <nav><i>甲</i><i>乙</i><i>丙</i></nav><header><i>一</i><i>二</i><i>三</i></header>`)
      const m=await measure(page),report=auditDesign(rules,m)
      const rows=report.rows.filter(r=>r.status==='review')
      const names=['内边距（上下）','内边距（左右）','内边距','外边距（上）','外边距（左）','排列间距（行）','排列间距（列）']
      assert.deepEqual(rows.map(r=>r.label).sort(),names.sort())
      assert.equal(report.review,7)
      assert.ok(rows.every(r=>r.recommendation?.value==='16px' && r.count===1))
      const pick=(label:string)=>({index:report.rows.findIndex(r=>r.label===label),value:'16px'})
      const aside=m.nodes.find(n=>n.tag==='aside')!
      const chosen=['内边距（上下）','外边距（上）','排列间距（行）'].map(pick)
      const plan=designPatch(rules,m,[aside.selector],report,chosen)
      assert.deepEqual(plan.changes.map(c=>c.property).sort(),['margin-top','padding-bottom','padding-top','row-gap'])
      const moved=structuredClone(m)
      const card=moved.nodes.find(n=>n.tag==='article')!
      Object.assign(card.style,{'margin-top':'0px','margin-bottom':'13px'})
      assert.throws(()=>designPatch(rules,moved,[],report,[pick('外边距（上）')]),/位置或数量/)
      assert.throws(()=>designPatch(rules,m,[aside.selector],report,[pick('内边距（左右）')]),/锁定/)
      const old=auditDesign(rules,m,undefined,false)
      const index=old.rows.findIndex(x=>x.label==='内边距' && x.status==='review')
      assert.equal(old.rows[index].count,3)
      assert.equal(designPatch(rules,m,[],old,[{index,value:'16px'}]).changes.length,8)
      await page.addStyleTag({content:toCss(plan.changes)})
      const next=await measure(page)
      verifyDesignPatch(next,plan.changes)
      assert.equal(auditDesign(rules,next).review,4)
      await page.setViewportSize({width:320,height:740})
      assert.equal(await page.locator('article').evaluate(e=>getComputedStyle(e).padding),'16px 24px')
      assert.equal(await page.locator('aside').evaluate(e=>getComputedStyle(e).padding),'8px 13px')
      assert.equal(await page.locator('header').evaluate(e=>getComputedStyle(e).gap),'8px 13px')
      assert.equal(await page.locator('nav').evaluate(e=>getComputedStyle(e).gap),'16px 8px')
    } finally {await page.close()}
  })
})

test('风险控件排在勾选列表末尾时，优先试算这两组且不更改原选择顺序',async()=>{
  const groups=Array.from({length:8},(_,index)=>[{index,value:'8px'}])
  const targets=new Map(groups.map(([p])=>[p.index,new Set([p.index<6?'#banner':'#buy'+p.index])]))
  const order:number[][]=[]
  const result=await tryDimensions(groups,async picks=>{
    order.push(picks.map(p=>p.index))
    return picks.length===2
  },targets,new Set(['#buy6','#buy7']))
  assert.deepEqual(order,[[6],[7],[0],[1],[2],[3],[6,7]])
  assert.deepEqual(result.pair,[groups[6][0],groups[7][0]])
  assert.equal(groups[0][0].index,0)
})

const permutations=<T>(items:T[]):T[][]=>items.length?
  items.flatMap(t=>permutations(items.filter(x=>x!==t)).map(rest=>[t,...rest])):[[]]

test('购票页实测 16 种样式，五组偏差的 120 种勾选顺序都能试到唯一通过的搭配',async()=>{
  const html=readFileSync(new URL('./fixtures/ticket-quantities.html',import.meta.url),'utf8')
  const spec='---\nname: Tickets\nspacing:\n  thin: 2px\n  wide: 8px\n---\n# Tickets'
  await withBrowser(async b=>{
    const page=await b.newPage({viewport:{width:320,height:740}})
    try {
      await page.setContent(html)
      const from=await measure(page,'preview'), report=auditDesign(spec,from)
      const picks=report.rows.flatMap((r,index)=>r.status==='review'?[{index,value:r.recommendation!.value}]:[])
      const {numbers,numberTargets}=designPatch(spec,from,[],report,picks)
      assert.equal(numbers.length,5)
      assert.ok(numbers.every(group=>group.length===1))
      const plans=[[],...numbers,...numbers.flatMap((a,i)=>numbers.slice(i+1).map(b=>a.concat(b)))]
      const valid=new Set<string>(), crowded=new Set<string>()
      const key=(plan:{index:number}[])=>plan.map(x=>x.index).sort().join(',')
      for (const plan of plans) {
        const values=picks.map(p=>plan.find(r=>r.index===p.index) ?? p)
        const patch=designPatch(spec,from,[],report,values)
        await page.setContent(html)
        await page.addStyleTag({content:toCss(patch.changes,true)})
        const next=await measure(page,'preview')
        const result=previewFeedback(from,next,next,patch,undefined,'',false,plan.length?{}:{crowded})
        if (!result.warnings.length) valid.add(key(plan))
      }
      assert.equal(valid.size,1)
      const orders=permutations(numbers)
      assert.equal(orders.length,120)
      for (const order of orders) {
        const result=await tryDimensions(order,async plan=>valid.has(key(plan)),numberTargets,crowded)
        assert.ok(result.pair)
        assert.equal(result.pairsTried,1)
      }
    } finally {await page.close()}
  })
})

test('间距估算只重排已选组的规范值，整页复查不通过时继续试原顺序的其他档位',async()=>{
  const minimums=gapMinimums(new Map([['first',0],['second',0]]),new Map([['first',8],['second',9],['unselected',14]]))
  assert.deepEqual([...minimums],[[0,9]])
  const group=['8px','7px','12px','16px'].map(value=>({index:0,value}))
  const order:string[]=[]
  const result=await tryDimensions([group],async ([p])=>{
    order.push(p.value)
    return p.value==='8px'
  },new Map(),new Set(),minimums)
  assert.deepEqual(order,['12px','16px','8px'])
  assert.deepEqual(result.choices,[group[0]])
  assert.deepEqual(group.map(p=>p.value),['8px','7px','12px','16px'])
  const rejected=await tryDimensions([group],async()=>false,new Map(),new Set(),minimums)
  assert.deepEqual(rejected.choices,[])
})

test('暂缓时核对截图六处示例之外的偏差，拒绝转移到新位置或间接覆盖原值',async()=>{
  await withBrowser(async b=>{
    const page=await b.newPage()
    try {
      const inspect=async (early:string,late:string,header='8px')=>{
        await page.setContent('<style>div{padding-top:7px}header{padding-left:'+header+'}</style>'+
          '<header>日期</header>'+'<div>场次</div>'.repeat(6)+
          '<div style="padding-top:'+early+'">早场</div><div style="padding-top:'+late+'">晚场</div>')
        const m=await measure(page,'preview'), hits:AuditTargets=new Map()
        const report=auditDesign(spec,m,hits)
        return {m,hits,report}
      }
      const original=await inspect('7px','8px','5px')
      const {report,m}=original
      const picks=['7px','5px'].map(actual=>({index:report.rows.findIndex(r=>r.actual===actual),value:'8px'}))
      const held=designPatch(spec,m,[],report,picks).numberReviews.get(picks[0].index)
      assert.equal(held?.size,7)
      const moved=await inspect('8px','7px')
      assert.ok(moved.report.review<report.review)
      assert.equal(preservesReviews(original.hits,moved.hits),false)
      const missing=await inspect('8px','8px')
      assert.equal(preservesReviews(original.hits,missing.hits,held),false)
      const retained=await inspect('7px','8px')
      assert.equal(preservesReviews(original.hits,retained.hits,held),true)
    } finally {await page.close()}
  })
})

test('自习室有三处拥挤，实测两种日期栏各 27 种搭配，七组选择的顺序不影响可用建议',async()=>{
  const source=readFileSync(new URL('./fixtures/study-room.html',import.meta.url),'utf8')
  const spec='---\nname: Study\nspacing:\n  slim: 7px\n  wide: 12px\n---\n# Study'
  await withBrowser(async b=>{
    const page=await b.newPage({viewport:{width:320,height:740}})
    try {
      for (const fixed of [false,true]) {
        const html=fixed?source.replace('<main>','<main class="fixed">'):source
        await page.setContent(html)
        const m=await measure(page,'preview'), report=auditDesign(spec,m)
        const group=(px:number)=>({index:report.rows.findIndex(r=>r.actual===px+'px'),value:'7px'})
        const rest=[6.75,5.5,6.25,6.5].map(group), risks=[9,8,8.5].map(group)
        const original=[...rest,...risks], patch=designPatch(spec,m,[],report,original)
        const gaps=new Map<string,number>(), crowded=new Set<string>()
        const valid=new Set<string>()
        const key=(items:typeof original)=>items.map(x=>x.index+'='+x.value).sort().join(',')
        // 每组有保留原值、7px、12px 三种情况。先独立测出哪些能通过，再检查有限次试算的结果。
        for (let n=0;n<27;n++) {
          const picks=rest.concat(risks.flatMap((p,i)=>{
            const value=[7,12,0][Math.floor(n/3**i)%3]
            return value?[{...p,value:value+'px'}]:[]
          }))
          const change=designPatch(spec,m,[],report,picks)
          await page.setContent(html)
          await page.addStyleTag({content:toCss(change.changes,true)})
          const next=await measure(page,'preview')
          const outcome=previewFeedback(m,next,next,change,undefined,'',false,n===0?{crowded,gaps}:{})
          if (n===0) {
            assert.equal(outcome.targetPairs?.length,3)
            assert.deepEqual(outcome.firstWarningBoxes,outcome.targetPairs![0].after)
          }
          if (fixed && n===3) {
            assert.match(outcome.warnings[0],/控件被容器裁切/)
            assert.equal(outcome.targetPairs?.length,2)
            assert.equal(outcome.firstWarningBoxes?.length,1)
            assert.equal(outcome.firstWarningBoxes?.[0].w,100*12/320)
          }
          if (!outcome.warnings.length) valid.add(key(picks))
        }
        assert.equal(valid.size,fixed?4:8)
        const minimums=gapMinimums(patch.gapTargets,gaps)
        assert.equal(minimums.size,3)
        if (fixed) {
          // 不勾选时长，只留下四组无关项和两个风险项。六次试算不能全花在逐项取消上。
          const [floor,day,hours]=risks
          for (const last of [[floor,day],[day,floor]]) {
            const six=designPatch(spec,m,[],report,rest.concat(last))
            const plans=deferralPlans(six,crowded,gapMinimums(six.gapTargets,gaps))
            assert.equal(plans.length,6)
            assert.ok(plans.every(p=>p.index!==hours.index && !p.changes.some(x=>x.index===hours.index)))
            const plan=plans.find(p=>p.index===day.index && p.changes.length)
            assert.deepEqual(plan?.changes,[{index:floor.index,value:'12px'}])
            assert.ok(valid.has(key(rest.concat(plan!.changes))))
          }
        }
        const passes=(changes:typeof original,held?:number)=>valid.has(key(original
          .filter(p=>p.index!==held).map(p=>changes.find(q=>q.index===p.index) ?? p)))
        const expected=risks.filter(p=>!fixed || p.index!==risks[1].index).map(p=>({...p,value:'12px'}))
        // 复用浏览器测出的结果，按勾选顺序重排候选和目标映射。
        const orders=permutations(patch.numbers)
        assert.equal(orders.length,5040)
        for (const numbers of orders) {
          const numberTargets=new Map(numbers.map(([p])=>[p.index,patch.numberTargets.get(p.index)!]))
          let singles=0,combinations=0
          const result=await tryDimensions(numbers,async changes=>{
            if (changes.length===1) singles++
            else combinations++
            return passes(changes)
          },numberTargets,crowded,minimums)
          assert.ok(singles<=6 && combinations<=6)
          assert.equal(result.choices.length,0)
          assert.equal(result.pair,undefined)
          if (!fixed) {
            assert.equal(key(result.bundle ?? []),key(expected))
            continue
          }
          assert.equal(result.bundle,undefined)
          const plans=deferralPlans({...patch,numbers,numberTargets},crowded,minimums)
          assert.ok(plans.length<=6)
          const plan=plans.find(p=>passes(p.changes,p.index))
          assert.equal(plan?.index,risks[1].index)
          assert.equal(key(plan!.changes),key(expected))
        }
      }
    } finally {await page.close()}
  })
})

test('三组间距优先保留能通过的两项，整体试算未通过时仍继续验证其他搭配',async()=>{
  const groups=[0,1,2,3].map(index=>[{index,value:'12px'}])
  const minimums=new Map([[0,8],[1,9],[2,10],[3,13]])
  const run=(accept:string,steps:string[])=>tryDimensions(groups,async (picks,step,limit)=>{
    if (picks.length===1) return false
    const key=picks.map(p=>p.index).join('')
    steps.push(key)
    assert.equal(step,steps.length)
    assert.equal(limit,6)
    return key===accept
  },new Map(),new Set(),minimums)
  const early:string[]=[]
  assert.deepEqual((await run('02',early)).pair,[groups[0][0],groups[2][0]])
  assert.deepEqual(early,['01','02'])
  const later:string[]=[]
  const result=await run('03',later)
  assert.deepEqual(later,['01','02','12','012','03'])
  assert.deepEqual(result.pair,[groups[0][0],groups[3][0]])
  assert.equal(result.bundle,undefined)
  assert.equal(result.bundlesTried,1)
})

test('裁切后只试实际容器对侧的已选内边距，横排、反向和竖排按物理边判断',async()=>{
  const rules='---\nname: Toolbar\nspacing:\n  low: 2px\n  edge: 3px\n  initial: 7px\n  high: 12px\n---\n# Toolbar'
  await withBrowser(async browser=>{
    const page=await browser.newPage({viewport:{width:320,height:740},deviceScaleFactor:2})
    try {
      for (const [side,axis,css] of [
        ['left','column','width:47px'],
        ['right','column','width:47px;direction:rtl'],
        ['top','row','height:47px;flex-direction:column'],
        ['bottom','row','height:47px;flex-direction:column-reverse'],
        ['top','column','height:47px;writing-mode:vertical-rl'],
      ]) {
        const html='<!doctype html><style>button{width:16px;height:16px;flex:none;padding:0;border:0}'+
          '#bar{display:flex;box-sizing:border-box;overflow:hidden;'+css+';padding-'+side+':6.875px;'+axis+'-gap:8px}</style>'+
          '<header style="padding-left:6.75px">工具</header><div id="bar"><button></button><button></button></div>'
        await page.setContent(html)
        const before=await measure(page,'preview'),report=auditDesign(rules,before)
        const gap={index:report.rows.findIndex(r=>r.actual==='8px'),value:'12px'}
        const pad={index:report.rows.findIndex(r=>r.actual==='6.875px'),value:'7px'}
        const header={index:report.rows.findIndex(r=>r.actual==='6.75px'),value:'7px'}
        const selected=designPatch(rules,before,[],report,[header,pad,{...gap,value:'7px'}])
        const sample=async(value:string)=>{
          await page.setContent(html)
          const patch=designPatch(rules,before,[],report,[gap,header,{...pad,value}])
          await page.addStyleTag({content:toCss(patch.changes,true)})
          return measure(page,'preview')
        }
        const clipped=await sample('7px')
        const hint=paddingAfterClip(before,clipped,selected,gap)
        assert.deepEqual(hint,{index:pad.index,maximum:3,clipped:4},css)
        const other=designPatch(rules,before,[],report,[header,gap])
        assert.equal(paddingAfterClip(before,clipped,other,gap),undefined)
        assert.equal(paddingAfterClip(clipped,clipped,selected,gap),undefined)
        const valid=await sample('3px')
        assert.equal(paddingAfterClip(before,valid,selected,gap),undefined)
        assert.equal(valid.nodes.filter(n=>n.tapBox).length,2)
        const plans=await tryDimensions(selected.numbers,async picks=>{
          if (picks.length===1) return picks[0].index===gap.index?hint!:false
          return picks.length===2 && picks[0].index===gap.index && picks[1].index===pad.index && picks[1].value==='3px'
        },selected.numberTargets,new Set(),new Map([[gap.index,8]]))
        assert.deepEqual(plans.pair,[gap,{...pad,value:'3px'}])
        assert.equal(plans.pairsTried,1)
      }
    } finally {await page.close()}
  })
})

test('同组留白取更严格的上限，未通过不推荐，不重复或超额试算',async()=>{
  const groups=[[12],[12],[6,4,2],[6,4,2]].map((values,index)=>values.map(px=>({index,value:px+'px'})))
  const minimums=new Map([[0,8],[1,9]])
  const seen=new Set<string>()
  const result=await tryDimensions(groups,async(picks,step,limit)=>{
    assert.ok(step<=limit && limit<=6)
    if (picks.length===1) {
      const i=picks[0].index
      return i>1?false:{index:2,maximum:i?2.5:5,clipped:i?4.5:2}
    }
    const key=picks.map(p=>p.index+'='+p.value).sort().join(',')
    assert.ok(!seen.has(key))
    seen.add(key)
    return false
  },new Map(),new Set(),minimums)
  assert.deepEqual([...seen].slice(0,2),['0=12px,1=12px','0=12px,1=12px,2=2px'])
  assert.equal(seen.size,6)
  assert.equal(result.padding,undefined)
  assert.equal(result.bundle,undefined)
  assert.equal(result.pair,undefined)
})

test('关联内边距不能绕过第七处锁定、旧稿和规范选项，也不会进入原勾选项的组合',async()=>{
  const rules='---\nname: Toolbar\nspacing:\n  low: 2px\n  edge: 3px\n  initial: 7px\n  high: 12px\n---\n# Toolbar'
  await withBrowser(async browser=>{
    const page=await browser.newPage({viewport:{width:320,height:740}})
    try {
      await page.setContent('<!doctype html><style>button{width:16px;height:16px;flex:none;padding:0;border:0}'+
        'div,aside{padding-left:6.875px}div{display:flex;box-sizing:border-box;width:47px;overflow:hidden;column-gap:8px}</style>'+
        '<div id="bar"><button></button><button></button></div>'+'<aside>共享</aside>'.repeat(6))
      const m=await measure(page,'preview')
      const report=auditDesign(rules,m),legacy=auditDesign(rules,m,undefined,false)
      const pad=report.rows.findIndex(r=>r.actual==='6.875px')
      const gap={index:report.rows.findIndex(r=>r.actual==='8px'),value:'7px'}
      const last=m.nodes.filter(n=>n.tag==='aside').at(-1)!
      assert.equal(report.rows[pad].count,7)
      assert.equal(report.rows[pad].locations.length,6)
      const protectedPatch=designPatch(rules,m,[last.selector],report,[gap])
      assert.equal(protectedPatch.relatedPadding.size,0)
      const prior=designPatch(rules,m,[],legacy,[{index:legacy.rows.findIndex(r=>r.actual==='8px'),value:'7px'}])
      assert.equal(prior.relatedPadding.size,0)
      const drifted=structuredClone(report)
      drifted.rows[pad].count--
      assert.equal(designPatch(rules,m,[],drifted,[gap]).relatedPadding.size,0)
      report.rows[pad].choices=['2px','7px']
      const patch=designPatch(rules,m,[],report,[gap])
      assert.equal(patch.paddingTargets.size,0)
      assert.deepEqual([...patch.relatedPadding.values()],[[{index:pad,value:'2px'}]])
      assert.deepEqual(patch.changes.map(c=>c.property),['column-gap'])
      await page.addStyleTag({content:'#bar{column-gap:12px}'})
      const after=await measure(page,'preview')
      const wide={...gap,value:'12px'}
      assert.equal(paddingAfterClip(m,after,patch,wide),undefined)
      const hint=paddingAfterClip(m,after,patch,wide,true)
      assert.ok(hint)
      const proposals:unknown[]=[]
      const result=await tryDimensions(patch.numbers,async tested=>{
        assert.ok(tested.every(p=>p.index===gap.index))
        return tested[0].value===wide.value?hint:false
      },patch.numberTargets,new Set(),new Map([[gap.index,8]]),proposal=>proposals.push(proposal))
      assert.deepEqual(result,{tried:3,choices:[]})
      assert.deepEqual(proposals,[{changes:[wide,{index:pad,value:'2px'}],added:[pad],
        padding:[{gap:gap.index,index:pad,clipped:3.88}]}])
    } finally {await page.close()}
  })
})

test('原稿已拥挤时按整组实际控件估算间距，保留手选，最近一档仍有风险时不推荐',async()=>{
  await withBrowser(async b=>{
    const page=await b.newPage({viewport:{width:360,height:720},deviceScaleFactor:2})
    try {
      const rules='---\nname: Tickets\nspacing:\n  small: 7px\n  medium: 8px\n  wide: 12px\n---\n# Tickets'
      await page.setContent(`<style>nav{display:flex;gap:6.75px 6.5px;margin:12px}
        button{width:16px;height:16px;border:none;padding:0}
        nav:last-child button{width:14.25px}</style>`+
        '<nav><button></button><button></button></nav>'.repeat(8))
      const current=await measure(page,'preview')
      const report=auditDesign(rules,current)
      const row=report.rows.find(r=>r.actual==='6.5px')!
      assert.equal(row.count,8)
      assert.equal(row.locations.length,6)
      assert.equal(row.recommendation?.value,'12px')
      assert.match(row.recommendation!.reason,/估算.*9.75px/)
      assert.deepEqual(row.choices,['7px','8px','12px'])
      assert.equal(report.rows.find(r=>r.actual==='6.75px')?.recommendation?.value,'7px')
      const limited=auditDesign(rules.replace('12px','40px'),current).rows.find(r=>r.actual==='6.5px')!
      assert.equal(limited.recommendation,undefined)
      assert.match(limited.gapNote!,/9.75px/)
      await page.addStyleTag({content:'nav:last-child button{width:16px}'})
      const equal=auditDesign(rules,await measure(page,'preview')).rows.find(r=>r.actual==='6.5px')!
      assert.equal(equal.recommendation?.value,'8px')
    } finally {await page.close()}
  })
})

test('刚好相切的小控件不推荐缩小间距，保留手选，空间充足时仍选最近一档',async()=>{
  await withBrowser(async b=>{
    const page=await b.newPage()
    try {
      const rules='---\nname: Booking\nspacing:\n  small: 7px\n  wide: 12px\n---\n# Booking'
      async function row(css:string,design=rules) {
        await page.setContent(`<style>nav{display:flex;column-gap:8px}
          button{flex:none;width:16px;height:16px;border:none;padding:0}
          ${css}</style><nav><button></button><button></button></nav>`)
        return auditDesign(design,await measure(page,'preview')).rows.find(r=>r.label.startsWith('排列间距'))!
      }
      assert.equal((await row('')).recommendation?.value,'12px')
      assert.equal((await row('nav{writing-mode:vertical-rl}')).recommendation?.value,'12px')
      assert.equal((await row('nav{display:grid;grid-auto-flow:column;width:max-content}')).recommendation?.value,'12px')
      assert.equal((await row('button{width:17px}')).recommendation?.value,'7px')
      assert.equal((await row('button{width:20px}',rules.replace('12px','9px'))).recommendation,undefined)
      assert.equal((await row('',rules.replace('12px','9px'))).recommendation?.value,'9px')
      const short=await row('',rules.replace('12px','6px'))
      assert.equal(short.recommendation,undefined)
      assert.match(short.gapNote!,/小于 8px.*误触/)
      assert.doesNotMatch(short.gapNote!,/原有/)
      const constrained='nav{box-sizing:border-box;padding-inline-start:6.875px;overflow:hidden;width:47px;direction:rtl}'
      const blocked=await row(constrained)
      assert.equal(blocked.recommendation,undefined)
      assert.equal(blocked.gapProbe,'7px')
      assert.equal((await row(constrained,rules.replace('7px','2px'))).gapProbe,'2px')
      assert.equal((await row('',rules.replace('7px','44px').replace('12px','60px'))).gapProbe,undefined)
      assert.match(blocked.gapNote!,/误触.*裁切/)
      assert.deepEqual(blocked.choices,['7px','12px'])
      assert.equal((await row(constrained.replace('47px','51px'))).recommendation?.value,'12px')
      const capped=await row('button{width:20px}nav{width:48px;overflow:hidden}',rules.replace('12px','8.5px'))
      assert.equal(capped.recommendation?.value,'7px')
      assert.match(capped.recommendation!.reason,/容器.*8px/)
      assert.equal((await row('nav{flex-direction:column;column-gap:normal;row-gap:8px;height:40px;overflow:clip}')).recommendation,undefined)
      await row('nav{width:70px;overflow:hidden;flex-direction:row-reverse}')
      await page.locator('nav').evaluate(el=>el.append(document.createElement('button')))
      const three=await measure(page,'preview')
      const review=(limit:string)=>auditDesign(rules.replace('12px',limit),three).rows.find(r=>r.label==='排列间距（列）')!
      assert.equal(review('11px').recommendation?.value,'11px')
      assert.match(review('12px').gapNote!,/超过 11px.*裁切/)
    } finally {await page.close()}
  })
})

test('已符合的间距只能重选上次调整过的轴，同值的其他方向、容器和锁定项保持原样',async()=>{
  const {gapKey}=await import('../src/target-spacing.ts')
  const rules='---\nname: Day\nspacing:\n  small: 7px\n  normal: 8px\n  roomy: 12px\n  huge: 99px\n---\n# Day'
  await withBrowser(async b=>{
    const page=await b.newPage({viewport:{width:390,height:844}})
    try {
      await page.setContent('<style>nav{display:flex;gap:8px}button{border:none;width:16px;height:16px;padding:0}</style><nav id="date"><button></button><button></button></nav><nav id="time"><button></button><button></button></nav>')
      const m=await measure(page,'preview'), watch=new Set([gapKey('#date','column-gap')])
      const original=auditDesign(rules,m), report=auditDesign(rules,m,undefined,true,watch)
      assert.equal(original.review,0)
      assert.equal(report.match,original.match)
      assert.equal(report.review,0)
      assert.ok(!original.rows.some(r=>r.retryGap))
      const index=report.rows.findIndex(r=>r.retryGap)
      assert.ok(index>=0,JSON.stringify(report))
      const row=report.rows[index]
      assert.equal(row.status,'match')
      assert.equal(row.label,'排列间距（列）')
      assert.equal(row.count,1)
      assert.equal(row.locations[0].path,'body > nav:nth-of-type(1)')
      assert.deepEqual(row.choices,['7px','12px'])
      assert.equal(row.gapProbe,'12px')
      assert.equal(row.recommendation,undefined)
      const picks=designPicks(report,[{index,value:'12px'}])
      const patch=designPatch(rules,m,[],report,picks,false,watch)
      assert.deepEqual(patch.changes.map(c=>[c.selectors,c.property,c.from,c.value]),[[['#date'],'column-gap','8px','12px']])
      assert.throws(()=>designPicks(report,[{index,value:'8px'}]),/规范/)
      assert.throws(()=>designPicks(report,[{index,value:'99px'}]),/规范/)
      assert.throws(()=>designPicks(original,[{index:0,value:'12px'}]),/待核对/)
      assert.throws(()=>designPatch(rules,m,[],report,picks),/位置/)
      assert.throws(()=>designPatch(rules,m,['#date'],report,picks,false,watch),/锁定/)
      assert.throws(()=>designPatch(rules,m,[],report,picks,false,new Set([gapKey('#time','column-gap')])),/位置/)
      await page.addStyleTag({content:toCss(patch.changes,true)})
      const after=await measure(page,'preview')
      assert.deepEqual(after.nodes.filter(n=>n.tag==='nav').map(n=>[n.style['row-gap'],n.style['column-gap']]),[['8px','12px'],['8px','8px']])
      assert.equal(auditDesign(rules,after).review,0)
    } finally {await page.close()}
  })
})

test('首次验收的合规间距只对实测拥挤的方向试算，不联动同值的健康容器',async()=>{
  const rules='---\nname: Tickets\nspacing:\n  small: 7px\n  normal: 8px\n  room: 9px\n  wide: 12px\n---\n# Tickets'
  await withBrowser(async browser=>{
    const page=await browser.newPage({viewport:{width:320,height:740}})
    try {
      await page.setContent('<style>body{margin:0}nav{display:flex;gap:8px}button{border:0;padding:0;width:14px;height:14px}#time button{width:16px}</style><nav id="date"><button></button><button></button></nav><nav id="time"><button></button><button></button></nav>')
      const m=await measure(page,'preview')
      const report=auditDesign(rules,m)
      assert.equal(report.review,0)
      assert.equal(report.match,2)
      const index=report.rows.findIndex(r=>r.gapRisk)
      assert.ok(index>=0,JSON.stringify(report))
      const row=report.rows[index]
      assert.equal(row.status,'match')
      assert.equal(row.label,'排列间距（列）')
      assert.equal(row.count,1)
      assert.equal(row.gapProbe,'12px')
      assert.equal(row.recommendation,undefined)
      assert.match(row.gapNote!,/至少需 10px/)
      assert.deepEqual(row.choices,['9px','12px'])
      const narrow=auditDesign(rules.replace('  wide: 12px\n',''),m)
      assert.equal(narrow.rows.find(r=>r.gapRisk)?.gapProbe,'9px')
      const limited=auditDesign(rules.replace('  wide: 12px\n','').replace('  room: 9px\n',''),m)
      assert.match(limited.rows.find(r=>r.gapRisk)!.gapNote!,/没有可加宽/)
      assert.ok(!limited.rows.some(r=>r.gapProbe))
      const pick=(i:number,value:string)=>designPicks(report,[{index:i,value}])
      assert.throws(()=>pick(index,'7px'),/规范/)
      assert.throws(()=>pick(report.rows.findIndex(r=>r!==row),'12px'),/待核对/)
      const picks=pick(index,'12px')
      const patch=designPatch(rules,m,[],report,picks)
      assert.deepEqual(patch.changes.map(c=>[c.selectors,c.property,c.value]),[[['#date'],'column-gap','12px']])
      assert.throws(()=>designPatch(rules,m,['#date'],report,picks),/锁定/)
      await page.addStyleTag({content:toCss(patch.changes,true)})
      assert.ok(!auditDesign(rules,await measure(page,'preview')).rows.some(r=>r.gapRisk))
      assert.ok(!auditDesign(rules,m,undefined,false).rows.some(r=>r.gapRisk))
    } finally {await page.close()}
  })
})

test('按同一容器与方向合并阅读和窄屏下限，记录消失时不再开放调整，其他合规项不影响暂缓校验',async()=>{
  const rules='---\nname: Tour\nspacing:\n  base: 8px\n  wide: 10px\n  wider: 12px\n  max: 14px\n---\n# Tour'
  const {readingTargetFindings}=await import('../src/target-spacing.ts')
  await withBrowser(async b=>{
    const page=await b.newPage({viewport:{width:390,height:844}})
    try {
      await page.setContent('<style>body{margin:0}nav{display:flex;gap:8px}button{width:28px;height:28px;padding:0;border:none}</style><nav id="one"><button></button><button></button></nav>')
      const m=await measure(page,'preview'),before:AuditTargets=new Map(),after:AuditTargets=new Map()
      const audit=auditDesign(rules,m,before)
      const index=audit.rows.findIndex(r=>r.gapAxis)
      const sample=async(size:number)=>{
        await page.addStyleTag({content:'button{width:'+size+'px;height:'+size+'px}'})
        const next=await measure(page,'preview')
        return {findings:readingTargetFindings(m,next)}
      }
      const phone=await sample(14),large=await sample(12)
      const other=structuredClone(large)
      other.findings[0].gapRisk!.axis='row-gap'
      assert.equal(withGapAlerts(audit,[],[{tests:[other]}])!.rows[index].gapProbe,undefined)
      assert.equal(withGapAlerts(audit,[phone],[])!.rows[index].gapProbe,'10px')
      const both=withGapAlerts(audit,[phone],[{tests:[large]}])!
      assert.equal(both.rows[index].gapProbe,'12px')
      assert.equal(both.match,audit.match)
      assert.equal(both.review,audit.review)
      assert.ok(!audit.rows[index].gapRisk)
      const picks=designPicks(both,[{index,value:'12px'}])
      assert.throws(()=>designPicks(withGapAlerts(audit,[],[]),picks),/待核对/)
      const patch=designPatch(rules,m,[],both,picks)
      await page.addStyleTag({content:toCss(patch.changes,true)})
      auditDesign(rules,await measure(page,'preview'),after)
      assert.ok(preservesReviews(before,after))
    } finally {await page.close()}
  })
})

test('同一档间距横排转竖排，行列证据分开匹配，可单改或一起试用，符合只计一次',async()=>{
  const rules='---\nname: Departures\nspacing:\n  base: 8px\n  medium: 10px\n  wide: 12px\n---\n# Departures'
  const {readingTargetFindings}=await import('../src/target-spacing.ts')
  await withBrowser(async b=>{
    const page=await b.newPage({viewport:{width:390,height:844}})
    try {
      await page.setContent(`<style>body{margin:0}nav{display:flex;gap:8px}button{border:none;padding:0;width:16px;height:16px}
        @media(max-width:360px){nav{flex-direction:column-reverse}button{height:12px}}
        @media(min-width:500px){button{width:14px}}</style><nav id="travel"><button></button><button></button></nav>`)
      const m=await measure(page,'preview'),audit=auditDesign(rules,m)
      const get=async(width:number)=>{
        await page.setViewportSize({width,height:844})
        const next=await measure(page,'preview')
        return {findings:readingTargetFindings(m,next)}
      }
      const phone=await get(320),tablet=await get(600)
      assert.equal(phone.findings[0].gapRisk?.axis,'row-gap')
      assert.equal(tablet.findings[0].gapRisk?.axis,'column-gap')
      const vertical=withGapAlerts(audit,[phone],[])!,horizontal=withGapAlerts(audit,[tablet],[])!
      const both=withGapAlerts(audit,[phone],[{tests:[tablet]}])!
      const groups=(report:typeof audit)=>report.rows.filter(r=>r.gapRisk).map(r=>[r.gapAxis,r.gapProbe]).sort()
      assert.deepEqual(groups(vertical),[['row-gap','12px']])
      assert.deepEqual(groups(horizontal),[['column-gap','10px']])
      assert.deepEqual(groups(both),[['column-gap','10px'],['row-gap','12px']])
      for (const report of [audit,vertical,horizontal,both]) {
        assert.equal(report.match,1)
        assert.equal(report.review,0)
      }
      const row=vertical.rows.findIndex(r=>r.gapRisk),col=horizontal.rows.findIndex(r=>r.gapRisk)
      assert.notEqual(row,col)
      const picks=[{index:row,value:'12px'},{index:col,value:'10px'}]
      assert.throws(()=>designPicks(vertical,[picks[1]]),/待核对/)
      assert.throws(()=>designPicks(horizontal,[picks[0]]),/待核对/)
      const alone=designPatch(rules,m,[],vertical,designPicks(vertical,[picks[0]]))
      assert.deepEqual(alone.changes.map(x=>x.property),['row-gap'])
      const plan=designPatch(rules,m,[],both,designPicks(both,picks))
      assert.deepEqual(plan.changes.map(x=>[x.property,x.value]).sort(),[['column-gap','10px'],['row-gap','12px']])
      await page.addStyleTag({content:toCss(plan.changes,true)})
      assert.deepEqual((await get(320)).findings,[])
      assert.deepEqual((await get(600)).findings,[])
    } finally {await page.close()}
  })
})

test('成稿的同值行列可独立重选，跨容器同值不串改，旧稿保留原来的合组',async()=>{
  const {gapKey}=await import('../src/target-spacing.ts')
  const rules='---\nname: Train\nspacing:\n  base: 8px\n  room: 10px\n  wide: 12px\n---\n# Train'
  await withBrowser(async b=>{
    const page=await b.newPage()
    try {
      await page.setContent('<style>body{margin:0}nav{display:flex;gap:8px}button{width:16px;height:16px;border:none;padding:0}</style><nav id="time"><button></button><button></button></nav><nav id="station"><button></button><button></button></nav>')
      const m=await measure(page,'preview')
      const watch=new Set(['#time','#station'].flatMap(id=>['column-gap','row-gap'].map(axis=>gapKey(id,axis))))
      const report=auditDesign(rules,m,undefined,true,watch)
      const index=report.rows.findIndex(r=>r.gapAxis==='row-gap' && r.locations[0].path.endsWith('nav:nth-of-type(2)'))
      assert.equal(report.match,2)
      assert.equal(report.rows.filter(r=>r.retryGap).length,4)
      const change=(audit:typeof report,index:number)=>designPatch(rules,m,[],audit,designPicks(audit,[{index,value:'10px'}]),false,watch)
      assert.deepEqual(change(report,index).changes.map(c=>[c.selectors,c.property]),[[['#station'],'row-gap']])
      const legacy=auditDesign(rules,m,undefined,true,watch,true)
      const old=legacy.rows.findIndex(r=>r.retryGap)
      assert.equal(legacy.rows[old].label,'排列间距')
      assert.equal(legacy.rows[old].count,2)
      assert.equal(change(legacy,old).changes.length,4)
      const stale=structuredClone(report)
      stale.rows[index].gapAxis='column-gap'
      assert.throws(()=>change(stale,index),/位置/)
    } finally {await page.close()}
  })
})

test('间距已到上限时只试算当前两个按钮的内边距，固定宽度仍拥挤、按钮消失和锁定均不能放行',async()=>{
  const rules='---\nname: Buttons\nspacing:\n  thin: 1px\n  small: 2px\n  regular: 4px\n  max: 8px\n---\n# Buttons'
  await withBrowser(async browser=>{
    const page=await browser.newPage({viewport:{width:320,height:740}})
    try {
      for (const vertical of [false,true]) {
        const pair='<button><i></i></button><button><i></i></button>'
        await page.setContent(`<style>
          nav{display:flex;gap:8px;align-items:start;flex-direction:${vertical?'column':'row'}}
          button{border:none;padding:0;display:flex;flex:none}i{width:14px;height:14px}
          #other{position:relative;top:32px}#other i{width:20px;height:20px}</style><nav id="date">${pair}</nav><nav id="other">${pair}</nav>`)
        const before=await measure(page,'preview')
        const raw=auditDesign(rules,before)
        const report=withGapAlerts(raw,[],[])!
        assert.equal(report.match,2)
        assert.equal(report.review,0)
        const index=report.rows.findIndex(r=>r.buttonFor!==undefined && r.gapProbe)
        assert.ok(index>=0,JSON.stringify(report))
        const row=report.rows[index]
        assert.equal(row.label,vertical?'按钮内边距（上下）':'按钮内边距（左右）')
        assert.equal(row.gapProbe,'1px')
        assert.equal(row.count,2)
        const picks=designPicks(report,[{index,value:'1px'}])
        const patch=designPatch(rules,before,[],report,picks)
        assert.equal(patch.changes.length,4)
        assert.deepEqual([...new Set(patch.changes.map(c=>c.property))].sort(),vertical?['padding-bottom','padding-top']:['padding-left','padding-right'])
        assert.throws(()=>designPatch(rules,before,patch.changes[2].selectors,report,picks),/锁定/)
        // 只剩一侧可改时，每侧要从 1px 加到 2px。手选仍保留整组，另一排不参与。
        const locked=patch.changes[2].selectors
        const blank=new Set([index])
        assert.deepEqual(lockedButtonProbes(report,before,locked,picks,new Set()),picks)
        const probe=lockedButtonProbes(report,before,locked,picks,blank)
        assert.deepEqual(probe,[{index,value:'2px',buttonLocked:'1',buttonSubset:'0'}])
        assert.throws(()=>designPicks(report,[{...probe[0],value:'1px'}]),/按钮/)
        const one=designPatch(rules,before,locked,report,designPicks(report,probe))
        assert.equal(one.summary.count,1)
        assert.equal(one.buttonTargets.size,2)
        assert.equal(one.changes.length,2)
        assert.throws(()=>designPatch(rules,before,[],report,probe),/锁定.*变化/)
        const style=await page.addStyleTag({content:toCss(one.changes,true)})
        const widened=await measure(page,'preview')
        assert.deepEqual(previewFeedback(before,widened,widened,one).warnings,[])
        assert.equal(await page.locator('#date button').last().evaluate(el=>getComputedStyle(el).padding),'0px')
        await style.evaluate(el=>el.parentNode!.removeChild(el))
        assert.throws(()=>designPicks(report,[{index,value:'3px'}]),/规范/)
        assert.throws(()=>designPicks(report,[{index:report.rows.findIndex(r=>r.buttonFor!==undefined && !r.gapProbe),value:'1px'}]),/待核对/)
        await page.addStyleTag({content:toCss(patch.changes,true)})
        const after=await measure(page,'preview')
        assert.deepEqual(previewFeedback(before,after,after,patch).warnings,[])
        assert.equal(await page.locator('#other button').first().evaluate(el=>getComputedStyle(el).padding),'0px')
        await page.addStyleTag({content:'#date button{width:14px;height:14px}'})
        const fixed=await measure(page,'preview')
        assert.match(previewFeedback(before,fixed,fixed,patch).warnings.join(''),/22px.*不足 24px/)
        await page.addStyleTag({content:'#date button:last-child{display:none}'})
        const lost=await measure(page,'preview')
        assert.match(previewFeedback(before,lost,lost,patch).warnings.join(''),/无法确认/)
        assert.throws(()=>designPatch(rules,lost,[],report,picks),/位置或数量/)
      }
    } finally {await page.close()}
  })
})

test('连续日期只调整拥挤的按钮，合并共享项与不同画面，旧选择不能落到另一组日期',async()=>{
  const rules='---\nname: Calendar\nspacing:\n  thin: 1px\n  small: 2px\n  regular: 4px\n  max: 8px\n---\n# Calendar'
  const {repairedGapFindings,gapKey}=await import('../src/target-spacing.ts')
  await withBrowser(async b=>{
    const page=await b.newPage({viewport:{width:390,height:740}})
    try {
      await page.setContent(`<style>
        nav{display:flex;gap:8px;align-items:start}
        button{box-sizing:content-box;padding:0;border:none;height:16px;width:20px}
        #d1,#d2,#d3{width:14px}#d7{padding:2px}
        </style><nav id="week">${Array.from({length:7},(_,i)=>'<button id="d'+(i+1)+'"></button>').join('')}</nav>`)
      const m=await measure(page,'preview'),audit=auditDesign(rules,m)
      const main=withGapAlerts(audit,[],[])!
      const index=main.rows.findIndex(row=>row.buttonFor!==undefined && row.gapProbe)
      assert.ok(index>=0,JSON.stringify(main))
      const choice=(report:typeof main)=>({index,value:report.rows[index].gapProbe!,buttonScope:report.rows[index].buttonSlots?.join(',')})
      const first=choice(main)
      assert.deepEqual(first,{index,value:'1px',buttonScope:'0,1,2'})
      assert.equal(main.rows[index].count,3)
      const buttons=m.nodes.filter(n=>n.tag==='button').map(n=>n.selector)
      const patch=designPatch(rules,m,[buttons[3]],main,designPicks(main,[first]))
      assert.equal(patch.summary.count,3)
      assert.equal(patch.changes.length,6)
      assert.deepEqual([...patch.buttonTargets.keys()],main.rows[index].locations.map(x=>x.path))
      assert.deepEqual(new Set(patch.changes.flatMap(c=>c.selectors)),new Set(buttons.slice(0,3)))
      await page.addStyleTag({content:toCss(patch.changes,true)})
      const fixed=await measure(page,'preview')
      assert.deepEqual(previewFeedback(m,fixed,fixed,patch).warnings,[])
      await page.addStyleTag({content:'#d5,#d6{width:12px}'})
      const small=await measure(page,'preview')
      const findings=repairedGapFindings(small,new Set([gapKey('#week','column-gap')]))
      const both=withGapAlerts(audit,[{findings,key:'320x740'}],[{tests:[{mode:'large',findings}]}])!
      assert.equal(both.match,main.match)
      assert.equal(both.review,0)
      assert.equal(both.rows[index].count,5)
      assert.deepEqual(choice(both),{index,value:'2px',buttonScope:'0,1,2,4,5'})
      assert.throws(()=>designPicks(both,[first]),/按钮.*变化/)
      assert.throws(()=>designPicks(both,[{index,value:'2px'}]),/按钮.*变化/)
      const picks=designPicks(both,[choice(both)])
      assert.throws(()=>designPatch(rules,m,[buttons[5]],both,picks),/锁定/)
      const next=designPatch(rules,m,[buttons[3],buttons[6]],both,picks)
      assert.equal(next.changes.length,10)
      assert.deepEqual(new Set(next.changes.flatMap(c=>c.selectors)),new Set([0,1,2,4,5].map(i=>buttons[i])))
      assert.deepEqual(only(main),only(withGapAlerts(audit,[],[])!))
      function only(r:typeof main) { return r.rows[index].locations.map(x=>x.path) }
    } finally {await page.close()}
  })
})

test('左对齐预约栏位移过大时优先试共享按钮，仍复查未改动的邻居，并拒绝过期或自选范围',async()=>{
  const rules='---\nname: Week\nspacing:\n  thin: 1px\n  small: 2px\n  max: 8px\n---\n# Week'
  const {repairedGapFindings,gapKey,gapSamples,gapSampleText}=await import('../src/target-spacing.ts')
  const html=readFileSync(new URL('./fixtures/booking-days.html',import.meta.url),'utf8')
    .replace('justify-content: center','justify-content: start')
  await withBrowser(async b=>{
    const page=await b.newPage({viewport:{width:320,height:740}})
    try {
      await page.setContent(html)
      const main=await measure(page,'preview')
      const audit=auditDesign(rules,main)
      await page.setViewportSize({width:360,height:740})
      const second=await measure(page,'preview')
      const nav=second.nodes.find(n=>n.tag==='nav')!
      const findings=repairedGapFindings(second,new Set([gapKey(nav.selector,'column-gap')]))
      const report=withGapAlerts(audit,[{findings,key:'360x740'}],[])!
      const index=report.rows.findIndex(r=>r.buttonSlots)
      const pick={index,value:'2px',buttonScope:'0,1,2,4,5'}
      const full=designPatch(rules,main,[],report,designPicks(report,[pick]))
      const render=async(width:number,patch:typeof full,css='')=>{
        await page.setViewportSize({width,height:740})
        await page.setContent(html)
        await page.addStyleTag({content:toCss(patch.changes,true)+css})
        return measure(page,'preview')
      }
      const shifted=await render(320,full)
      const risk=previewFeedback(main,shifted,shifted,full)
      assert.equal(risk.layoutRisk,true)
      assert.match(risk.warnings.join(),/位移.*20px/)
      const candidate={...pick,buttonSubset:'1,4,5'}
      assert.deepEqual(full.numbers[0][0],candidate)
      for (const invalid of [{...candidate,buttonSubset:'0,4,5'},{...candidate,value:'1px'},{...candidate,buttonSubset:''}])
        assert.throws(()=>designPicks(report,[invalid]),/按钮.*变化/)
      const buttons=main.nodes.filter(n=>n.tag==='button')
      const chosen=designPicks(report,[candidate])
      assert.throws(()=>designPatch(rules,main,[buttons[1].selector],report,chosen),/锁定/)
      const patch=designPatch(rules,main,[buttons[0].selector],report,chosen)
      assert.equal(patch.summary.count,3)
      assert.equal(patch.changes.length,6)
      assert.deepEqual(patch.numbers,[])
      const fixed=await render(320,patch)
      assert.deepEqual(previewFeedback(main,fixed,fixed,patch).warnings,[])
      assert.deepEqual(previewFeedback(second,await render(360,patch),fixed,patch).warnings,[])
      const sample=gapSamples(main,fixed,patch.gapTargets,patch.buttonTargets).get(index)!
      assert.equal(sample.distance,24)
      assert.equal(sample.priorDistance,22)
      assert.match(gapSampleText(sample).note,/只有一个改了内边距/)
      const narrow=await render(320,patch,'nav button:nth-child(2){width:13px}')
      assert.match(previewFeedback(main,narrow,fixed,patch).warnings.join(),/误触/)
      const hidden=await render(320,patch,'nav button:first-child{pointer-events:none}')
      assert.match(previewFeedback(main,hidden,fixed,patch).warnings.join(),/可点按/)
    } finally {await page.close()}
  })
})

test('整周连续六对日期只改三个按钮，按实测顺序覆盖每一对，横排竖排都能减小位移',async()=>{
  const rules='---\nname: Week\nspacing:\n  thin: 1px\n  small: 2px\n  max: 8px\n---\n# Week'
  const {targetCrowding}=await import('../src/target-spacing.ts')
  const html=readFileSync(new URL('./fixtures/week-picker.html',import.meta.url),'utf8')
  await withBrowser(async b=>{
    const page=await b.newPage({viewport:{width:320,height:740}})
    try {
      for (const vertical of [false,true]) {
        await page.setContent(html)
        // 首个按钮挪到队尾，确保选择依据是实测位置而非 DOM 奇偶性。
        if (vertical) await page.addStyleTag({content:'nav{flex-direction:column}nav button{width:20px;height:14px;line-height:14px}nav a{order:2}button:first-child{order:1}'})
        const main=await measure(page,'preview')
        const report=withGapAlerts(auditDesign(rules,main),[],[])!
        const index=report.rows.findIndex(r=>r.buttonSlots)
        const row=report.rows[index]
        assert.equal(row.gapProbe,'1px')
        assert.equal(row.buttonPairs?.length,6)
        const pick={index,value:'1px',buttonScope:row.buttonSlots!.join(',')}
        const full=designPatch(rules,main,[],report,designPicks(report,[pick]))
        const style=await page.addStyleTag({content:toCss(full.changes,true)})
        const shifted=await measure(page,'preview')
        const link=(m:typeof main)=>m.nodes.find(n=>n.tag==='a')!.rect[vertical?'y':'x']
        assert.equal(link(shifted)-link(main),14)
        assert.match(previewFeedback(main,shifted,shifted,full).warnings.join(),/位移超过 12px/)
        await style.evaluate(el=>{el.parentNode!.removeChild(el)})
        const slots=vertical?[2,4,6]:[1,3,5]
        assert.deepEqual(row.buttonAlternative,{value:'2px',slots})
        const candidate={...pick,value:'2px',buttonSubset:slots.join(',')}
        assert.deepEqual(full.numbers[0][0],candidate)
        const patch=designPatch(rules,main,[],report,designPicks(report,[candidate]))
        assert.equal(patch.summary.count,3)
        assert.equal(patch.changes.length,6)
        await page.addStyleTag({content:toCss(patch.changes,true)})
        const fixed=await measure(page,'preview')
        assert.equal(link(fixed)-link(main),12)
        assert.deepEqual(previewFeedback(main,fixed,fixed,patch).warnings,[])
        assert.equal(targetCrowding(main,fixed,undefined,undefined,patch.buttonTargets),undefined)
        const centers=fixed.nodes.flatMap(n=>n.tag==='button' && n.tapBox?[vertical?n.tapBox.y+n.tapBox.h/2:n.tapBox.x+n.tapBox.w/2]:[]).sort((a,b)=>a-b)
        assert.deepEqual(centers.slice(1).map((c,i)=>c-centers[i]),[24,24,24,24,24,24])
      }
    } finally {await page.close()}
  })
})

test('整周日期在多画面有不同缺口时按最严格值覆盖，重复提醒不改变选择，旧记录保留整组',()=>{
  const slots=[0,1,2,3,4,5,6]
  const locations=slots.map(i=>({path:'nav > button:nth-of-type('+(i+1)+')'}))
  const report:DesignAudit={match:1,review:0,unknown:0,rows:[
    {status:'match',label:'排列间距（列）',actual:'8px',expected:'2px、8px',count:1,locations:[{path:'nav'}],gapAxis:'column-gap'},
    {status:'match',label:'按钮内边距（左右）',actual:'0px',expected:'2px、8px',count:7,locations,buttonFor:0,buttonMain:[],choices:['2px']}
  ]}
  const pair=(i:number,j:number,shortfall?:number)=>({
    rule:'pointer-crowded',level:'warn' as const,message:'误触',locations:[locations[i],locations[j]],
    gapRisk:{path:'nav',axis:'column-gap',minimum:8+(shortfall ?? 2),shortfall}
  })
  const normal=slots.slice(1).map(i=>pair(i-1,i,2))
  const choose=(more:typeof normal)=>withGapAlerts(report,[{findings:normal}],[{tests:[{mode:'large',findings:more}]}])!.rows[1]
  assert.deepEqual(choose(normal).buttonAlternative?.slots,[1,3,5])
  assert.deepEqual(choose([pair(0,6,2)]).buttonAlternative?.slots,[0,2,4,6])
  assert.equal(choose([pair(0,1)]).buttonAlternative,undefined)
  const old:DesignAudit={...report,rows:[{...report.rows[0],gapRisk:10},
    {...report.rows[1],buttonMain:slots,buttonPairs:[[0,1,2],[1,2,2]]}]}
  assert.equal(withGapAlerts(old,[],[])!.rows[1].buttonAlternative,undefined)
  // 穷举同一条日期栏上 64 种窄屏缺口组合，每种都与 128 个可能的按钮集合核对。
  const all=Array.from({length:128},(_,mask)=>slots.filter(i=>mask & (1<<i)))
  for (let mask=0;mask<64;mask++) {
    const harder=normal.flatMap((_,i)=>mask & (1<<i)?[pair(i+1,i,3)]:[])
    const enough=(set:number[])=>normal.every((_,i)=>
      mask & (1<<i)?set.includes(i) && set.includes(i+1):set.includes(i) || set.includes(i+1))
    const selected=choose(harder).buttonAlternative?.slots ?? slots
    assert.ok(enough(selected))
    assert.equal(selected.length,Math.min(...all.filter(enough).map(s=>s.length)))
    assert.deepEqual(choose([...harder,...normal]).buttonAlternative?.slots ?? slots,selected)
  }
  // 增加周日与周一的边，再逐一添加跨日换位形成的交叉关系。
  const ring=[...normal,pair(6,0,2)]
  const chords=slots.flatMap(i=>slots.filter(j=>j>i+1 && j-i<6).map(j=>[i,j]))
  for (let mask=0;mask<256;mask++) {
    const extra=chords.filter((_,k)=>mask & (1<<k)).map(([i,j])=>pair(i,j,2))
    const more=[pair(6,0,2),...extra]
    const selected=choose(more).buttonAlternative!.slots
    const enough=(set:number[])=>[...ring,...extra].every(edge=>edge.locations.some(p=>set.includes(locations.indexOf(p))))
    assert.ok(enough(selected))
    assert.equal(selected.length,Math.min(...all.filter(enough).map(s=>s.length)))
    assert.deepEqual(choose(more.reverse()).buttonAlternative?.slots,selected)
  }
})

test('上课日窄屏从周日开始，三个按钮的方案漏掉周日和周一，改四个能同时通过两种顺序',async()=>{
  const rules='---\nname: Classes\nspacing:\n  small: 2px\n  max: 8px\n---\n# Classes'
  const {repairedGapFindings,gapKey}=await import('../src/target-spacing.ts')
  const html=readFileSync(new URL('./fixtures/class-days.html',import.meta.url),'utf8')
  await withBrowser(async browser=>{
    const page=await browser.newPage()
    try {
      const render=async(width:number,css='')=>{
        await page.setViewportSize({width,height:740})
        await page.setContent(html)
        if (css) await page.addStyleTag({content:css})
        return measure(page,'preview')
      }
      const main=await render(390),small=await render(320)
      const audit=auditDesign(rules,main)
      const single=withGapAlerts(audit,[],[])!
      const index=single.rows.findIndex(r=>r.buttonSlots)
      const pick={index,buttonScope:'0,1,2,3,4,5,6',value:'2px'}
      const first={...pick,buttonSubset:'1,3,5'}
      const partial=designPatch(rules,main,[],single,designPicks(single,[first]))
      const changed=await render(320,toCss(partial.changes,true))
      assert.match(previewFeedback(small,changed,changed,partial).warnings.join(),/误触/)
      const nav=small.nodes.find(n=>n.tag==='nav')!
      const findings=repairedGapFindings(small,new Set([gapKey(nav.selector,'column-gap')]))
      const both=withGapAlerts(audit,[{findings,key:'320x740'}],[])!
      const all=designPatch(rules,main,[],both,designPicks(both,[pick]))
      const shifted=await render(390,toCss(all.changes,true))
      assert.match(previewFeedback(main,shifted,shifted,all).warnings.join(),/位移超过 12px，最大位移 14px/)
      const next=both.rows[index].buttonAlternative
      assert.equal(next?.slots.length,4)
      assert.throws(()=>designPicks(both,[first]),/按钮.*变化/)
      const candidate={...pick,buttonSubset:next!.slots.join(',')}
      assert.deepEqual(all.numbers[0][0],candidate)
      const plan=designPatch(rules,main,[],both,designPicks(both,[candidate]))
      const css=toCss(plan.changes,true)
      const fixed=await render(390,css)
      for (const [before,after] of [[main,fixed],[small,await render(320,css)]]) {
        assert.deepEqual(previewFeedback(before,after,fixed,plan).warnings,[])
        const buttons=after.nodes.filter(n=>n.tag==='button')
        const centers=buttons.map(n=>n.tapBox!.x+n.tapBox!.w/2).sort((a,b)=>a-b)
        assert.ok(centers.slice(1).every((c,i)=>c-centers[i]>=24))
        const original=before.nodes.filter(n=>n.tag==='button')
        assert.equal(Math.max(...buttons.map((n,i)=>Math.abs(original[i].rect.x-n.rect.x))),8)
      }
    } finally {await page.close()}
  })
})

test('跨屏形成的多个环独立处理，长环按实际相邻关系选择，大型交叉组仍覆盖每一对',()=>{
  const check=(lengths:number[],cross=false)=>{
    const size=lengths.reduce((sum,n)=>sum+n,0)
    const locations=Array.from({length:size},(_,i)=>({path:'nav > button:nth-of-type('+(i+1)+')'}))
    const pairs:[number,number,number][]=[]
    let offset=0
    for (const n of lengths) {
      for (let i=0;i<n;i++) {
        pairs.push([offset+i,offset+(i+1)%n,2])
        if (cross) pairs.push([offset+i,offset+(i+3)%n,2])
      }
      offset+=n
    }
    const report:DesignAudit={match:1,review:0,unknown:0,rows:[
      {status:'match',label:'列间距',actual:'8px',expected:'2px、8px',count:1,locations:[{path:'nav'}],gapAxis:'column-gap',gapRisk:10},
      {status:'match',label:'按钮',actual:'0px',expected:'2px、8px',count:size,locations,buttonFor:0,buttonMain:locations.map((_,i)=>i),buttonPairs:pairs,choices:['2px','8px']}
    ]}
    const choose=()=>withGapAlerts(report,[],[])!.rows[1].buttonAlternative!
    const {value,slots}=choose()
    assert.equal(value,'2px')
    assert.ok(slots.length<size)
    const kept=new Set(slots)
    assert.ok(pairs.every(([i,j])=>kept.has(i) || kept.has(j)))
    pairs.reverse()
    assert.deepEqual(choose().slots,slots)
    return slots.length
  }
  assert.equal(check([3,4,7,100,101]),2+2+4+50+51)
  assert.equal(check([6,10,20],true),18)
  check([21,53],true)
})

test('锁定冲突去重时取最大缺口，区分可改端数，保留亚像素和完整计数',()=>{
  const row:DesignAudit['rows'][number]={
    status:'match',label:'内边距',actual:'1px',expected:'2px、4px',choices:['4px','2px'],
    count:7,locations:[],mainPairCount:3,
    buttonPairs:[[0,1,2],[1,2,3],[4,5,6.25],[1,0,3],[1,2,3.125],[3,4,4],[5,6,1]]
  }
  const conflicts=blockedButtonPairs(row,'0,1,3')
  assert.equal(conflicts.max,4)
  assert.equal(conflicts.total,4)
  assert.deepEqual(conflicts.items,[
    {slots:[1,0],locked:[1,0],shortfall:3,remaining:3,main:false},
    {slots:[3,4],locked:[3],shortfall:4,remaining:1,main:false},
    {slots:[4,5],locked:[],shortfall:6.25,remaining:.25,main:true},
    {slots:[1,2],locked:[1],shortfall:3.125,remaining:.125,main:false}
  ])
  const many=blockedButtonPairs({...row,buttonPairs:Array.from({length:20},(_,i)=>[0,i+1,3+(i+1)/100])},'0')
  assert.equal(many.total,20)
  assert.equal(many.items.length,12)
  assert.deepEqual(many.items[0].slots,[0,20])
})

test('联动内边距按每张画面自己的原间距推算，64 种组合与全部按钮子集逐项核对',()=>{
  const slots=[0,1,2,3,4,5,6],all=Array.from({length:128},(_,mask)=>slots.filter(i=>mask & (1<<i)))
  const locations=slots.map(i=>({path:'nav > button:nth-of-type('+(i+1)+')'}))
  const report:DesignAudit={match:1,review:0,unknown:0,rows:[
    {status:'match',label:'排列间距（列）',actual:'8px',expected:'1px、8px、8.75px',count:1,locations:[{path:'nav'}],
      gapAxis:'column-gap',choices:['8.75px'],gapRisk:9.75,gapProbe:'8.75px'},
    {status:'match',label:'按钮内边距（左右）',actual:'0px',expected:'1px、8px、8.75px',count:7,locations,
      buttonFor:0,buttonMain:slots,buttonPairs:slots.slice(1).map(i=>[i-1,i,1.75]),choices:['1px','8px','8.75px']}
  ]}
  // 主画面原间距为 8px，手机上部分按钮对的原间距已经是 8.75px。
  // 即使两张画面的中心距缺口相同，手机上也不能再扣除 0.75px。
  const gap={index:0,value:'8.75px'}
  const base={index:1,value:'1px',buttonGap:gap.value,buttonScope:slots.join(','),buttonSubset:'1,3,5'}
  assert.deepEqual(designPicks(withGapAlerts(report,[],[]),[gap,base]),[gap,base])
  for (let mask=0;mask<64;mask++) {
    const findings=slots.slice(1).flatMap(i=>mask & (1<<(i-1))?[{
      level:'warn' as const,rule:'pointer-crowded',message:'日期',locations:[locations[i],locations[i-1]],
      gapRisk:{path:'nav',axis:'column-gap',minimum:10.5,shortfall:1.75}
    }]:[])
    const merged=withGapAlerts(report,[{findings}],[])!
    const row=merged.rows[1]
    assert.equal(row.buttonAlternative,undefined)
    assert.deepEqual(row.jointAlternatives?.[gap.value],row.jointAlternative)
    const selected=row.jointAlternative?.slots ?? slots
    const enough=(s:number[])=>slots.slice(1).every(i=>mask & (1<<(i-1))?
      s.includes(i-1) && s.includes(i):s.includes(i-1) || s.includes(i))
    assert.ok(enough(selected))
    assert.equal(selected.length,Math.min(...all.filter(enough).map(s=>s.length)))
    const reading=withGapAlerts(report,[],[{tests:[{mode:'large',findings:[...findings].reverse()}]}])!
    assert.deepEqual(row.jointAlternatives,reading.rows[1].jointAlternatives)
    if (mask) assert.throws(()=>designPicks(merged,[gap,base]),/按钮.*变化/)
    if (selected.length<slots.length) {
      const plan=[gap,{...base,buttonSubset:selected.join(',')}]
      assert.deepEqual(designPicks(merged,plan),plan)
    }
  }
  assert.equal(report.rows[1].jointAlternative,undefined)
})

test('密集的间距档位先试占用更小的组合，保留最大档，锁定及窄屏检查变化后按每档重新计算',async()=>{
  const html=readFileSync(new URL('./fixtures/week-picker.html',import.meta.url),'utf8').replace('width: 14px','width: 14.25px')
  const values=Array.from({length:11},(_,i)=>'  step'+i+': '+(8+i/8)+'px')
  const rules=['---','name: Week','spacing:','  thin: 1px',...values,'---','# Week'].join('\n')
  await withBrowser(async browser=>{
    const page=await browser.newPage({viewport:{width:390,height:844}})
    try {
      await page.setContent(html)
      const m=await measure(page,'preview')
      const raw=auditDesign(rules,m),report=withGapAlerts(raw,[],[])!
      const index=report.rows.findIndex(r=>r.gapRisk),probe={index,value:'9.25px'}
      const row=report.rows.find(r=>r.buttonFor===index)!
      const choose=(audit:DesignAudit,locked:string[]=[])=>buttonFallback(audit,m,locked,[probe],new Set([index]),audit.rows[index].gapRisk!)!
      const plans=choose(report)
      assert.equal(plans.length,trialLimit)
      assert.ok(!plans[0].gap)
      assert.ok(plans.some(p=>p.gap?.value===probe.value && p.pick.buttonSubset))
      assert.ok(plans.some(p=>p.gap?.value===probe.value && !p.pick.buttonSubset))
      const first=plans.find(p=>p.gap)!
      assert.equal(first.gap!.value,'8.75px')
      assert.equal(first.pick.buttonSubset,'1,3,5')
      for (const {gap,pick} of plans) {
        const picks=gap?[gap,pick]:[pick]
        assert.deepEqual(designPicks(report,picks),picks)
      }
      assert.equal(buttonFallback(report,m,[],[probe],new Set(),9.75),undefined)
      const buttons=m.nodes.filter(n=>n.tag==='button')
      const locked=choose(report,[buttons[0].selector]).find(p=>p.gap)!
      assert.equal(locked.gap!.value,'8.75px')
      assert.equal(locked.pick.buttonLocked,'0')
      assert.equal(locked.pick.buttonSubset,'1,3,5')
      assert.deepEqual(choose(report,buttons.slice(0,2).map(n=>n.selector)),[])
      const findings=row.locations.slice(1).map((location,i)=>({
        level:'warn' as const,rule:'pointer-crowded',message:'日期',locations:[row.locations[i],location],
        gapRisk:{path:report.rows[index].locations[0].path,axis:'column-gap',minimum:10,shortfall:1.25}
      }))
      const phone=withGapAlerts(raw,[{findings}],[])!
      const next=choose(phone).find(p=>p.gap)!
      assert.equal(next.gap!.value,'9px')
      assert.equal(next.pick.buttonSubset,'1,3,5')
      assert.throws(()=>designPicks(phone,[first.gap!,first.pick]),/联动的排列间距已变化/)
      assert.throws(()=>designPicks(phone,[locked.gap!,locked.pick]),/联动的排列间距已变化/)
    } finally {await page.close()}
  })
})

test('局部方案按拥挤关系交替选取，保留成对调整，遇到换位、锁定或旧记录时校验范围',()=>{
  const slots=[0,1,2,3,4,5]
  const locations=slots.map(i=>({path:'nav > button:nth-of-type('+(i+1)+')'}))
  const report:DesignAudit={match:2,review:0,unknown:0,rows:[
    {status:'match',label:'排列间距（列）',actual:'8px',expected:'8px',count:1,locations:[{path:'nav'}],gapAxis:'column-gap'},
    {status:'match',label:'按钮内边距（左右）',actual:'0px',expected:'1px、2px',count:6,locations,buttonFor:0,choices:['1px','2px']}
  ]}
  const pair=(i:number,j:number,shortfall?:number)=>({
    rule:'pointer-crowded',level:'warn' as const,message:'误触',locations:[locations[i],locations[j]],
    gapRisk:{path:'nav',axis:'column-gap',minimum:8+(shortfall ?? 2),shortfall}
  })
  // 按钮实际顺序 1、3、2、4。每一对只需其中一端增加 2px。
  const edges=[pair(0,2,2),pair(2,1,2),pair(1,3,2)]
  const choose=(findings:typeof edges)=>withGapAlerts(report,[{findings}],[])!
  const current=choose(edges),row=current.rows[1]
  assert.deepEqual(row.buttonAlternative,{value:'2px',slots:[1,2]})
  assert.deepEqual(row.buttonAlternates,[[2,3],[0,1]].map(slots=>({value:'2px',slots})))
  assert.deepEqual(choose([...edges,...edges].reverse()).rows[1].buttonAlternates,row.buttonAlternates)
  const pick={index:1,buttonScope:'0,1,2,3',value:'2px',buttonSubset:'2,3'}
  assert.deepEqual(designPicks(current,[pick]),[pick])
  for (const bad of [{...pick,buttonSubset:'1,3'},{...pick,value:'1px'},{...pick,buttonLocked:'2'}])
    assert.throws(()=>designPicks(current,[bad]),/按钮.*变化/)
  for (const extra of [pair(0,1,2),pair(0,2),pair(0,2,3)]) {
    const next=choose([...edges,extra])
    assert.equal(next.rows[1].buttonAlternates,undefined)
    assert.throws(()=>designPicks(next,[pick]),/按钮.*变化/)
  }
  // 独立的一对两端都要保留。单端翻倍后总增量高于整组时，不能再试。
  const more=[pair(0,2,1),pair(2,1,1),pair(1,3,1),pair(4,5,1)]
  assert.deepEqual(choose(more).rows[1].buttonAlternates?.map(x=>x.slots),[[2,3,4,5],[0,1,4,5]])
  assert.equal(choose([...edges,pair(4,5,2)]).rows[1].buttonAlternates,undefined)

  // 五个编号不连续的按钮，共 10 种配对。穷举跨画面可能合并出的拥挤关系。
  const ids=[0,1,2,4,5]
  const links=ids.flatMap((a,i)=>ids.slice(i+1).map(b=>[a,b]))
  for (let mask=0;mask<1<<links.length;mask++) {
    const grouped=links.filter((_,i)=>mask & (1<<i))
    const current=choose(grouped.map(([i,j])=>pair(i,j,1)))
    const row=current.rows[1],plans=row.buttonAlternates ?? []
    assert.ok(plans.length<=2)
    const seen=new Set([row.buttonAlternative?.slots.join(',')])
    for (const {slots,value} of plans) {
      const buttonScope=row.buttonSlots!.join(','),buttonSubset=slots.join(',')
      assert.ok(!seen.has(buttonSubset))
      seen.add(buttonSubset)
      assert.ok(slots.length<row.count && slots.length*parseFloat(value)<=row.count*parseFloat(row.gapProbe!))
      assert.ok(grouped.every(([a,b])=>slots.includes(a) || slots.includes(b)))
      const selection=[{index:1,value,buttonScope,buttonSubset}]
      assert.deepEqual(designPicks(current,selection),selection)
    }
  }
})

test('两个规范字号与实测值等距时提供试算入口，保留手选和角色限制，不把其他属性当成字号',async()=>{
  await withBrowser(async browser=>{
    const page=await browser.newPage()
    try {
      await page.setContent('<style>html{font-size:16px}p{font-size:20px;padding:12px}</style><p>取书码</p><p data-design-typography="title">来店时间</p>')
      const m=await measure(page)
      const rows=auditDesign(spec,m).rows
      const size=rows.find(r=>r.label==='字号')!
      assert.equal(size.recommendation,undefined)
      assert.deepEqual(size.fontProbe,['24px','16px'])
      assert.deepEqual(size.choices,['16px','24px'])
      assert.ok(rows.filter(r=>r!==size).every(r=>!r.fontProbe))
      const probe=(value:string)=>auditDesign(spec.replace('24px',value),m).rows.find(r=>r.label==='字号')!
      assert.equal(probe('23px').fontProbe,undefined)
      assert.equal(probe('23px').recommendation?.value,'23px')
      assert.equal(probe('20px').fontProbe,undefined)
      const outside=auditDesign(spec.replace('1rem','1px').replace('24px','39px'),m)
      assert.ok(outside.rows.every(r=>!r.fontProbe))
    } finally {await page.close()}
  })
})

test('字号组合按原值排序，优先保留相邻档差，跳过同档与倒序，候选受复查预算限制',()=>{
  const make=(sizes:number[])=>{
    const report:DesignAudit={review:sizes.length,match:0,unknown:0,rows:sizes.map(n=>({
      label:'字号',actual:n+'px',status:'review',locations:[],count:1,expected:'',
      fontProbe:[n+1+'px',n-1+'px'],
    }))}
    const picks=sizes.map((n,index)=>({index,value:n+1+'px'}))
    const options=sizes.map((n,index)=>[{index,value:n-1+'px'}])
    return {report,picks,options,blank:new Set(picks.map(p=>p.index))}
  }
  const {report,picks,options,blank}=make([17,21,19])
  assert.deepEqual(fontTrials(report,picks,blank,options),[
    [options[1][0],options[2][0],options[0][0]], [options[0][0]], [options[2][0],options[0][0]],
  ])
  assert.deepEqual(fontTrials(report,picks,new Set([2]),options),[options[2]])
  assert.deepEqual(fontTrials(report,picks,blank,options.slice(1)),[])
  assert.deepEqual(fontTrials(report,[...picks.slice(1),options[0][0]],blank,options),[])
  report.rows[0].fontProbe=undefined
  assert.deepEqual(fontTrials(report,picks,blank,options),[])
  const many=make(Array.from({length:12},(_,i)=>13+i*4))
  const plans=fontTrials(many.report,many.picks,many.blank,many.options)
  assert.equal(plans.length,trialLimit)
  assert.equal(plans[0].length,12)
  assert.equal(new Set(plans.map(p=>p.map(x=>x.index).join(','))).size,trialLimit)
})

test('已选字号只参与排序，不替换已选项或将大小对调标为推荐',()=>{
  const report:DesignAudit={review:3,match:0,unknown:0,rows:[17,19,21].map(n=>({
    label:'字号',actual:n+'px',status:'review',locations:[],count:1,expected:'',
    fontProbe:[n+1+'px',n-1+'px'],
  }))}
  const code={index:0,value:'18px'},lower={index:0,value:'16px'}
  const heading={index:1,value:'18px'},hero={index:2,value:'22px'}
  const held=[heading],values=[code,hero]
  const plans=fontTrials(report,[hero,...held,code],new Set([2,0]),[[{index:1,value:'20px'}],[{index:2,value:'20px'}],[lower]],held)
  assert.deepEqual(plans[0],[{index:2,value:'20px'},lower])
  assert.ok(plans.flat().every(p=>p.index!==1))
  const fit=fontContext(report,values,held,plans[0],false)
  assert.equal(fit.preferred,'alternative')
  assert.equal(fit.alternative,'exact')
  const conflict=fontContext(report,[code],[{index:1,value:'16px'}],[lower],false)
  assert.equal(conflict.start,'reversed')
  assert.equal(conflict.alternative,'merged')
  assert.equal(conflict.preferred,undefined)
  assert.equal(fontContext(report,[code],[{index:1,value:'19px'}],[lower],false).preferred,undefined)
  assert.equal(fontContext(report,[code],held,[lower],true).preferred,undefined)
})
