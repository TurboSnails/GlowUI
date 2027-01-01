import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { withBrowser } from '../src/browser.ts'
import { measure, type Measurement } from '../src/measure.ts'
import { clippedTargets, crowdedTargets, gapKey, mergeGapHints, targetCrowding } from '../src/target-spacing.ts'

test('竖排控件交换位置后仍按原控件配对，原图缺一项时不猜位置',async()=>{
  await withBrowser(async b=>{
    const page=await b.newPage({viewport:{width:400,height:800},deviceScaleFactor:2})
    try {
      await page.setContent(`<style>body{margin:0;display:flex;flex-direction:column;gap:12px}
        button{width:20px;height:20px;border:0}</style><button>上</button><button>下</button>`)
      const before=await measure(page,'preview')
      await page.addStyleTag({content:'body{gap:0}button:first-child{order:1}'})
      const after=await measure(page,'preview')
      const [pair]=targetCrowding(before,after)!.pairs
      assert.deepEqual(pair.before.map(b=>b.y),[0,4])
      assert.deepEqual(pair.after.map(b=>b.y),[2.5,0])
      await page.addStyleTag({content:'button:last-child{visibility:hidden}'})
      const missing=await measure(page,'preview')
      assert.deepEqual(targetCrowding(missing,after)?.pairs[0],{...pair,before:[]})
    } finally {await page.close()}
  })
})

test('小控件的圆与圆、圆与相邻矩形分别按 24 和 12 CSS 像素判断，保留亚像素精度',async()=>{
  await withBrowser(async b=>{
    for (const scale of [1,2]) {
      const page=await b.newPage({viewport:{width:360,height:740},deviceScaleFactor:scale})
      try {
        await page.setContent(`<style>button{border:0;padding:0;position:absolute;top:32px;left:32px;width:20px;height:20px}</style>
          <button id="private">甲</button><button>乙</button>`)
        const sample=async(x:number,y=0,w=20,h=20)=>{
          await page.locator('button').last().evaluate((e,{x,y,w,h})=>{
            e.style.cssText='left:'+(32+x)+'px;top:'+(32+y)+'px;width:'+w+'px;height:'+h+'px'
          },{x,y,w,h})
          return measure(page,'preview')
        }
        const safe=await sample(24)
        assert.equal(crowdedTargets(safe,safe),undefined)
        const near=await sample(23.984375)
        assert.match(crowdedTargets(safe,near)!.message,/中心相距 23\.98px/)
        const close=await sample(20)
        assert.equal(crowdedTargets(close,close),undefined)
        assert.equal(crowdedTargets(close,near),undefined)
        assert.match(crowdedTargets(near,close)!.message,/中心相距 20px/)
        assert.equal(crowdedTargets(safe,await sample(22,0,36,36)),undefined)
        const pair=crowdedTargets(safe,await sample(21,0,36,36))!
        assert.match(pair.message,/边缘 11px.*12px/)
        assert.equal(pair.locations?.length,2)
        assert.doesNotMatch(JSON.stringify(pair),/private|甲|乙/)
        assert.equal(crowdedTargets(safe,await sample(22,10)),undefined)
        assert.match(crowdedTargets(safe,await sample(22,9))!.message,/中心相距/)
        // 中心相距超过 24px，但圆仍碰到另一个方形按钮的角。
        assert.match(crowdedTargets(safe,await sample(20,14))!.message,/边缘 10\.77px/)
        // 两个矮而宽的控件中心相距很远，仍要检查小控件的圆是否碰到对方的边。
        assert.match(crowdedTargets(safe,await sample(0,20,120,16))!.message,/边缘 10px/)
      } finally {await page.close()}
    }
  })
})

test('规范预览仅比较完整可见且中心能点的独立控件，排除禁用、被挡、行内链接和另有标签的控件',async()=>{
  await withBrowser(async b=>{
    const page=await b.newPage({viewport:{width:320,height:740}})
    try {
      await page.setContent(`<style>body{margin:0}button,[role=button]{display:block;padding:0;width:20px;height:20px;border:0}</style>
        <button disabled></button><div inert><button></button></div>
        <button style="pointer-events:none"></button><button aria-disabled="true"></button>
        <label><button></button>确认</label><a href="#">正文链接</a>
        <button style="position:absolute;left:-1px;top:300px"></button>
        <button style="position:absolute;left:0;top:800px"></button>
        <div style="overflow:hidden;height:14px"><button></button></div>
        <button style="position:absolute;left:0;top:400px"></button>
        <div style="position:absolute;left:0;top:400px;width:20px;height:20px;background:white"></div>
        <div role="button"><span>甲</span></div><button>乙</button>`)
      const sample=await measure(page,'preview')
      assert.deepEqual(sample.nodes.filter(n=>n.tapBox).map(n=>n.tag),['div','button'])
      assert.ok(!(await measure(page)).nodes.some(n=>n.tapBox))
      assert.ok(!(await measure(page,true)).nodes.some(n=>n.tapBox))
    } finally {await page.close()}
  })
})

test('寄存柜实测命中，中心向相邻按钮偏 11px 时只有 2px 留白会点到另一项',async()=>{
  await withBrowser(async b=>{
    const page=await b.newPage({viewport:{width:320,height:740},hasTouch:true})
    try {
      await page.setContent(readFileSync(new URL('./fixtures/locker-size.html',import.meta.url),'utf8'))
      await page.evaluate(()=>{
        document.querySelectorAll('button').forEach((button,i)=>button.addEventListener('click',()=>document.body.dataset.last=String(i)))
      })
      const samples:Measurement[]=[]
      for (const px of [4,2,8]) {
        await page.addStyleTag({content:'button{padding:'+px+'px}'})
        samples.push(await measure(page,'preview'))
        const box=await page.locator('button').first().boundingBox()
        assert.equal(box?.width,16+2*px)
        await page.locator('body').evaluate(el=>el.removeAttribute('data-last'))
        await page.touchscreen.tap(box!.x+box!.width/2+11,box!.y+box!.height/2)
        assert.equal(await page.locator('body').getAttribute('data-last'),px===2?'1':'0')
      }
      assert.match(crowdedTargets(samples[0],samples[1])!.message,/20px/)
      assert.equal(crowdedTargets(samples[0],samples[2]),undefined)
    } finally {await page.close()}
  })
})

test('密集控件只保留最拥挤的 50 对，仍统计全部风险并纳入试算，稳定风险不重复计数',async()=>{
  await withBrowser(async b=>{
    const page=await b.newPage({viewport:{width:600,height:720}})
    try {
      await page.setContent(`<style>body{margin:0;display:grid;grid-template-columns:repeat(10,60px);grid-auto-rows:60px}
        div{display:flex;gap:6px}button{padding:0;border:0;width:18px;height:18px}
        div:first-child{gap:0}</style>`+'<div><button></button><button></button></div>'.repeat(111))
      const before=await measure(page,'preview')
      await page.addStyleTag({content:'div{gap:5px}div:last-child{gap:0}'})
      const after=await measure(page,'preview')
      const layouts=after.nodes.filter(n=>n.tag==='div' && n.gapFlow)
      const hidden=gapKey(layouts.at(-2)!.selector,'column-gap'), visible=gapKey(layouts.at(-1)!.selector,'column-gap')
      const crowd=targetCrowding(before,after,new Map([[hidden,0],[visible,1]]))!
      assert.match(crowd.message,/110 对控件.*最拥挤的 50 对/)
      assert.equal(crowd.pairs.length,50)
      assert.equal(crowd.findings.length,50)
      assert.equal(crowd.selectors.size,220)
      assert.match(crowd.pairs[0].detail,/18px/)
      assert.match(crowd.pairs[1].detail,/23px/)
      assert.ok(crowd.pairs[0].after[0].y>90)
      assert.deepEqual(crowd.pairs[0].gap,{index:1,minimum:6})
      assert.equal(crowd.gaps.get(hidden),6)
      assert.ok(!crowd.pairs.some(p=>p.gap?.index===0))
      assert.doesNotMatch(JSON.stringify(crowd.pairs),/button|selector|path/)
    } finally {await page.close()}
  })
})

test('按实际书写模式和共同容器推算对应轴，按钮带独立 ID 或包装层也能归属到同一组',async()=>{
  await withBrowser(async b=>{
    const page=await b.newPage({viewport:{width:350,height:620},deviceScaleFactor:2})
    try {
      const hints=new Map<string,number>()
      for (const writing of ['horizontal-tb','vertical-rl']) for (const direction of ['row-reverse','column']) {
        await page.setContent(`<style>
          #wrapper{display:grid;gap:8px}
          #pair{display:flex;flex-direction:${direction};writing-mode:${writing};gap:8px;width:max-content}
          button{display:block;width:16px;height:16px;padding:0;border:0}
        </style>
        <main id="wrapper"><div id="pair">
          <span><button id="minus"></button></span><span><button id="plus"></button></span>
        </div></main>`)
        const before=await measure(page,'preview')
        assert.ok(!(await measure(page)).nodes.some(n=>n.gapFlow))
        const change=await page.addStyleTag({content:'#pair{gap:7.5px}'})
        const after=await measure(page,'preview')
        const result=targetCrowding(before,after)!
        assert.deepEqual([...result.gaps],[[gapKey('#pair',direction==='column'?'row-gap':'column-gap'),8]])
        assert.doesNotMatch(JSON.stringify(result.pairs),/pair|minus|plus|wrapper/)
        mergeGapHints(hints,result.gaps)
        await change.evaluate(el=>el.textContent='#pair{gap:7px}button{width:15px;height:15px}')
        mergeGapHints(hints,targetCrowding(before,await measure(page,'preview'))!.gaps)
      }
      assert.deepEqual([...hints.values()],[9,9])
      // 一个普通包装层内的按钮变窄，外侧网格也有 gap，不能错误归给它。
      await page.setContent('<style>main{display:grid;gap:5px}button{border:0;width:24px;height:24px;padding:0}</style><main><div><button></button><button></button></div></main>')
      const from=await measure(page,'preview')
      await page.addStyleTag({content:'button{width:20px;height:20px}'})
      assert.equal(targetCrowding(from,await measure(page,'preview'))!.gaps.size,0)
    } finally {await page.close()}
  })
})

test('只有新增的不可滚动裁切会给原本完整的控件报风险，完全裁掉也不能漏报',async()=>{
  await withBrowser(async b=>{
    const page=await b.newPage({viewport:{width:360,height:600}})
    try {
      await page.setContent('<style>main{width:32px;height:32px}button{display:block;border:0;width:24px;height:24px}</style><main><button></button></main>')
      const sample=async(overflow:string,offset:number)=>{
        await page.locator('main').evaluate((e,{overflow,offset})=>{
          e.style.overflow=overflow
          e.firstElementChild!.setAttribute('style','transform:translateY('+offset+'px)')
        },{overflow,offset})
        return measure(page,'preview')
      }
      const safe=await sample('hidden',8),partial=await sample('clip',12)
      assert.ok(clippedTargets(safe,partial)?.locations?.[0].box)
      assert.equal(clippedTargets(partial,partial),undefined)
      assert.equal(clippedTargets(safe,await sample('auto',12)),undefined)
      assert.equal(clippedTargets(safe,await sample('scroll',12)),undefined)
      assert.equal(clippedTargets(safe,await sample('hidden',40))?.rule,'pointer-clipped')
    } finally {await page.close()}
  })
})
