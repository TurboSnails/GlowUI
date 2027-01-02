import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { withBrowser } from '../src/browser.ts'
import { measure, measurePage, type Measurement } from '../src/measure.ts'
import { buttonBox, buttonShift, clippedTargets, crowdedTargets, gapKey, gapSampleGroup, gapSamples, measureSpaces, mergeGapHints, targetCrowding, type ButtonTargets, type TargetTrace } from '../src/target-spacing.ts'

test('竖排控件交换位置后仍按原控件配对，原图缺一项时不猜位置',async()=>{
  await withBrowser(async b=>{
    const page=await b.newPage({viewport:{width:400,height:800},deviceScaleFactor:2})
    try {
      await page.setContent(`<style>body{margin:0;display:flex;flex-direction:column;gap:12px}
        button{width:20px;height:20px;border:0}</style><button>上</button><button>下</button>`)
      const before=await measure(page,'preview')
      await page.addStyleTag({content:'body{gap:0}button:first-child{order:1}'})
      const after=await measure(page,'preview')
      const buttons:ButtonTargets=new Map()
      for (const n of before.nodes) if (n.tapBox)
        buttons.set(n.tapBox.path,new Map([['y',{index:3,css:2,...(buttons.size?{unchanged:true}:{})}]]))
      const group=buttonBox(after,buttons)!
      assert.equal(group.axis,'y')
      assert.deepEqual(group.targets?.map(t=>[t.box.y,!!t.picks[0].unchanged]),[[0,true],[2.5,false]])
      assert.doesNotMatch(JSON.stringify(group),/button|nth-of-type|path/)
      const [pair]=targetCrowding(before,after)!.pairs
      assert.deepEqual(pair.before.map(b=>b.y),[0,4])
      assert.deepEqual(pair.after.map(b=>b.y),[2.5,0])
      await page.addStyleTag({content:'button:last-child{visibility:hidden}'})
      const missing=await measure(page,'preview')
      assert.equal(buttonBox(missing,buttons),undefined)
      assert.deepEqual(targetCrowding(missing,after)?.pairs[0],{...pair,before:[]})
    } finally {await page.close()}
  })
})

test('换行或同排存在禁用按钮时不报序号，超过 64 个按钮仍能取景且不展示残缺标记',async()=>{
  await withBrowser(async b=>{
    const page=await b.newPage({viewport:{width:400,height:800}})
    try {
      await page.setContent(`<style>nav{display:flex;flex-wrap:wrap;width:100px}
        button{width:20px;height:20px;padding:0;flex:none}</style>
        <nav>${'<button>1</button>'.repeat(65)}</nav><footer><button disabled>2</button></footer>`)
      async function inspect() {
        const m=await measure(page,'preview')
        const buttons:ButtonTargets=new Map()
        for (const n of m.nodes) if (n.tapBox)
          buttons.set(n.tapBox.path,new Map([['x',{index:1,css:2}]]))
        return buttonBox(m,buttons)!
      }
      const many=await inspect()
      assert.equal(many.h,32.5)
      assert.equal(many.targets,undefined)
      await page.addStyleTag({content:'nav button:nth-child(n+7){display:none}'})
      const wrapped=await inspect()
      assert.equal(wrapped.axis,undefined)
      assert.equal(wrapped.targets?.length,6)
      await page.addStyleTag({content:'nav{width:120px}'})
      assert.equal((await inspect()).axis,'x')
      await page.locator('nav button').nth(2).evaluate(el=>el.setAttribute('disabled',''))
      const partial=await inspect()
      assert.equal(partial.axis,undefined)
      assert.equal(partial.targets?.length,5)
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

test('试算只追踪原先拥挤的那对控件，换轴、隐藏和裁切后不沿用外框间距',async()=>{
  await withBrowser(async b=>{
    const page=await b.newPage({viewport:{width:320,height:740},deviceScaleFactor:2})
    try {
      await page.setContent(`<style>
        #pair{display:flex;flex-direction:column;gap:10px;width:max-content}
        button{flex:none;width:16px;height:16px;padding:0;border:none}
      </style><div id="pair"><button></button><button></button></div><button></button>`)
      const original=await measure(page,'preview')
      const edit=await page.addStyleTag({content:'#pair{gap:6.25px}'})
      const read=async(css:string)=>{
        await edit.evaluate((el,text)=>el.textContent=text,css)
        return measure(page,'preview')
      }
      const traces:TargetTrace[]=[]
      targetCrowding(original,await measure(page,'preview'),new Map([[gapKey('#pair','row-gap'),1]]),traces)
      assert.equal(traces.length,1)
      const [sample]=measureSpaces(await read('#pair{gap:10px}button+button{margin-top:3.5px}'),traces)
      assert.equal(sample.current.axis,'y')
      assert.equal(sample.current.px,6.25)
      assert.equal(sample.actual.px,13.5)
      assert.equal(sample.current.centerDistance,22.25)
      assert.equal(sample.actual.centerDistance,29.5)
      const [larger]=measureSpaces(await read('#pair{gap:10px}button{width:28px;height:28px}'),traces)
      assert.equal(larger.actual.centerDistance,undefined)
      assert.ok(Math.abs(sample.actual.boxes[1].y-sample.actual.boxes[0].y-100*29.5/740)<1e-6)
      assert.doesNotMatch(JSON.stringify(sample),/path|button|selector/)
      for (const css of ['#pair{flex-direction:row}','button+button{display:none}',
        '#pair{height:34px;overflow:hidden}','button+button{position:relative;left:32px}']) {
        assert.deepEqual(measureSpaces(await read(css),traces),[],css)
      }
    } finally {await page.close()}
  })
})

test('只复核已勾选间距的原有风险，变好但不足仍需提示，正好相切才通过',async()=>{
  await withBrowser(async b=>{
    const page=await b.newPage()
    try {
      await page.setContent(`<style>nav{display:flex;column-gap:6.5px;margin:12px}
        button{width:16px;height:16px;padding:0;border:0}</style>
        <nav id="days"><button></button><button></button></nav>
        <nav id="other"><button></button><button></button></nav>`)
      const from=await measure(page,'preview')
      const selected=new Map([[gapKey('#days','column-gap'),3]])
      await page.addStyleTag({content:'#days{column-gap:7px}'})
      const next=await measure(page,'preview')
      assert.equal(targetCrowding(from,next),undefined)
      assert.equal(targetCrowding(from,next,new Map([[gapKey('#days','row-gap'),3]])),undefined)
      const risk=targetCrowding(from,next,selected)!
      assert.equal(risk.pairs.length,1)
      assert.deepEqual(risk.pairs[0].gap,{index:3,minimum:8})
      assert.equal(risk.gaps.size,1)
      assert.match(risk.message,/原有.*22.5px.*23px.*不足 24px/)
      assert.match(targetCrowding(from,from,selected)!.message,/原有/)
      await page.addStyleTag({content:'#days{column-gap:8px}'})
      assert.equal(targetCrowding(from,await measure(page,'preview'),selected),undefined)
    } finally {await page.close()}
  })
})

test('优先核对距离下限最近的画面，同余量时看原先更拥挤的一对，截图缺失时不替换',()=>{
  const main={size:'',mode:'normal',index:3,css:8,axis:'x' as const,previous:8,px:8,distance:24,limit:24,before:[],after:[]}
  const large={...main,size:'reading',mode:'large',priorDistance:20}
  const spacing={...large,mode:'spacing',distance:25,priorDistance:18}
  const phone={...main,size:'320x740',distance:12.5,limit:12,priorDistance:8}
  const group=[main,large,spacing,phone]
  const result=gapSampleGroup(group,['','reading'])
  assert.equal(result?.mode,'large')
  assert.deepEqual(result?.others,[main,spacing])
  assert.equal(gapSampleGroup(group,['',phone.size]),undefined)
  assert.deepEqual(gapSampleGroup(group,['reading'])?.others,[spacing])
  assert.deepEqual(gapSampleGroup([main,phone],['']),main)
  assert.equal(gapSampleGroup([spacing,phone],['reading',phone.size])?.size,phone.size)
})

test('同组按实际余量找最近阈值的一对，保留亚像素，换轴、隐藏和未选方向都不定位',async()=>{
  await withBrowser(async b=>{
    const page=await b.newPage({viewport:{width:360,height:750},deviceScaleFactor:2})
    try {
      await page.setContent(`<style>nav{display:flex;flex-direction:column;row-gap:3px;margin:12px}
        button{flex:none;width:16px;height:16px;border:0;padding:0}
        #mixed button+button{width:24px;height:24px}
        #small button{height:20px}</style>
        <nav id="mixed"><button id="secret"></button><button></button></nav>
        <nav id="small"><button></button><button></button></nav>`)
      const from=await measure(page,'preview')
      const mixed=gapKey('#mixed','row-gap'),small=gapKey('#small','row-gap')
      const both=new Map([[mixed,0],[small,0]])
      const read=async(css:string)=>{
        await page.addStyleTag({content:css})
        return measure(page,'preview')
      }
      const fixed=await read('nav{row-gap:4.125px}#small{row-gap:4.0625px}')
      const closest=gapSamples(from,fixed,both).get(0)!
      assert.equal(closest.priorDistance,23)
      assert.equal(closest.distance,24.0625)
      assert.equal(closest.limit,24)
      const pair=gapSamples(from,fixed,new Map([[mixed,3]])).get(3)!
      assert.equal(pair.axis,'y')
      assert.equal(pair.priorDistance,11)
      assert.equal(pair.distance,12.125)
      assert.equal(pair.limit,12)
      assert.equal(pair.previous,3)
      assert.equal(pair.px,4.125)
      assert.doesNotMatch(JSON.stringify(pair),/secret|mixed|path|button/)
      assert.equal(gapSamples(from,fixed,new Map([[gapKey('#mixed','column-gap'),3]])).size,0)
      assert.equal(gapSamples(from,from,both).size,0)
      // 原来两个小按钮量中心距，修正后其中一个变大，只能量到边缘。
      const resized=await read('#small button+button{width:24px;height:24px}')
      const changed=gapSamples(from,resized,new Map([[small,1]])).get(1)!
      assert.equal(changed.limit,12)
      assert.equal(changed.priorDistance,undefined)
      const swapped=await read('#small button:first-child{width:24px;height:24px}#small button+button{width:16px;height:18px}')
      assert.equal(gapSamples(resized,swapped,new Map([[small,1]])).get(1)!.priorDistance,undefined)
      assert.equal(gapSamples(from,await read('#small{visibility:hidden}#mixed{flex-direction:row;column-gap:8px}'),
        new Map([...both,[gapKey('#mixed','column-gap'),0]])).size,0)
    } finally {await page.close()}
  })
})

test('两端对齐的 Flex 和 Grid 保留实际空白，横竖排、反向、屏幕倍率与小数宽度不影响读数',async()=>{
  await withBrowser(async browser=>{
    for (const deviceScaleFactor of [1,2]) {
      const page=await browser.newPage({viewport:{width:390,height:844},deviceScaleFactor})
      try {
        for (const writing of ['horizontal-tb','vertical-rl']) for (const dir of ['ltr','rtl'])
          for (const layout of ['flex','grid']) for (const width of [40,40.5,43]) {
            await page.setContent(`<style>
              nav{display:${layout};grid-auto-flow:column;justify-content:space-between;writing-mode:${writing};
                  direction:${dir};inline-size:${width}px;column-gap:8px}
              button{padding:0;border:0;width:16px;height:16px;flex:none}
            </style><nav><button></button><button></button></nav>`)
            const before=await measure(page,'preview')
            await page.addStyleTag({content:'nav{column-gap:7px}'})
            const key=gapKey(before.nodes.find(n=>n.tag==='nav')!.selector,'column-gap')
            const sample=gapSamples(before,await measure(page,'preview'),new Map([[key,4]])).get(4)
            assert.ok(sample,JSON.stringify({writing,dir,layout,width,deviceScaleFactor}))
            assert.equal(sample.css,7)
            assert.equal(sample.axis,writing==='horizontal-tb'?'x':'y')
            assert.equal(sample.previous,width-32)
            assert.equal(sample.px,width-32)
            assert.equal(sample.priorDistance,undefined)
            assert.equal(sample.distance,width-16)
            assert.equal(sample.limit,24)
          }
      } finally {await page.close()}
    }
  })
})

test('阅读模式只报新增或加重的误触，原本两个大按钮不虚构中心距，裁切时保留完整原位置',async()=>{
  const {readingTargetFindings}=await import('../src/target-spacing.ts')
  await withBrowser(async b=>{
    const page=await b.newPage({viewport:{width:360,height:680}})
    try {
      await page.setContent('<style>nav{display:flex;overflow:clip;gap:4px}button{flex:none;padding:0;border:0;width:var(--s);height:var(--s)}</style><nav id="payment"><button id="minus"></button><button></button></nav>')
      async function sample(size:number,width=120) {
        await page.locator('nav').evaluate((el,[s,w])=>el.setAttribute('style','--s:'+s+'px;width:'+w+'px'),[size,width])
        return (await measurePage(page,true,false,undefined,true)).m
      }
      const big=await sample(26),small=await sample(18),tiny=await sample(16)
      const [warning]=readingTargetFindings(big,small)
      assert.doesNotMatch(warning.message,/Infinity|NaN|→/)
      assert.match(warning.message,/中心相距 22px/)
      assert.equal(warning.targetSpacing?.previous,undefined)
      assert.ok(warning.locations?.every(l=>l.box && l.normalBox))
      assert.doesNotMatch(JSON.stringify(warning),/payment|minus/)
      assert.deepEqual(readingTargetFindings(tiny,small),[])
      assert.deepEqual(readingTargetFindings(small,small),[])
      assert.deepEqual(readingTargetFindings(small,tiny)[0].targetSpacing,{distance:20,limit:24,previous:22})
      const [clipped]=readingTargetFindings(big,await sample(26,49))
      assert.equal(clipped.rule,'pointer-clipped')
      const p=clipped.locations![0]
      assert.ok(p.normalBox && p.box && p.normalBox.w>p.box.w)
      await page.locator('button').last().evaluate(el=>el.setAttribute('disabled',''))
      assert.deepEqual(readingTargetFindings(big,await sample(16)),[])
    } finally {await page.close()}
  })
})

test('按钮内边距复查只要求本对消除旧风险，和第三个控件靠得更近仍须拦下',async()=>{
  await withBrowser(async b=>{
    const page=await b.newPage()
    try {
      await page.setContent(`<style>button{border:0;padding:0;display:block}
        #submit{width:80px;height:30px}
        nav{display:flex;gap:8px}nav button{box-sizing:content-box;width:14px;height:16px}</style>
        <button id="submit"></button><nav><button></button><button></button></nav>`)
      const before=await measure(page,'preview')
      const paths=before.nodes.flatMap(n=>n.tapBox && n.selector!=='#submit'?[n.tapBox.path]:[])
      assert.equal(paths.length,2)
      const buttons=new Map(paths.map(path=>[path,new Map([['x',{index:3,css:1}]])]))
      const review=(next:Measurement)=>targetCrowding(before,next,undefined,undefined,buttons)
      assert.equal(review(before)?.pairs.length,1)
      await page.addStyleTag({content:'nav button{padding-inline:1px}'})
      const fixed=await measure(page,'preview')
      assert.equal(review(fixed),undefined)
      await page.addStyleTag({content:'nav{margin-top:-1px}'})
      const worse=review(await measure(page,'preview'))
      assert.equal(worse?.pairs.length,2)
      assert.ok(worse?.selectors.has('#submit'))
    } finally {await page.close()}
  })
})

test('整组和局部方案按同一组按钮比较，计入未改动的邻居，控件缺失、重复或换名时放弃比较',async()=>{
  const html=readFileSync(new URL('./fixtures/visit-periods.html',import.meta.url),'utf8')
  await withBrowser(async browser=>{
    const page=await browser.newPage({deviceScaleFactor:2})
    try {
      for (const width of [390,320]) {
        await page.setViewportSize({width,height:740})
        const frame=async(css:string)=>{
          await page.setContent(html)
          if (css) await page.addStyleTag({content:css})
          return measure(page,'preview')
        }
        const base=await frame(''),full=await frame('button{padding-inline:1px}')
        const partial=await frame('button:nth-child(2),button:nth-child(3){padding-inline:2px}')
        const nodes=base.nodes.filter(n=>n.tag==='button')
        const buttons:ButtonTargets=new Map(nodes.map((node,i)=>[node.tapBox!.path,
          new Map([['x',{index:0,css:2,...(i===0 || i===3?{unchanged:true as const}:{})}]])]))
        assert.equal(buttonShift(base,full,buttons),width===390?4:6)
        assert.equal(buttonShift(base,partial,buttons),width===390?4:8)
        const item=partial.nodes.find(n=>n.tag==='button')!
        for (const m of [{...partial,nodes:partial.nodes.filter(n=>n!==item)},
          {...partial,nodes:[...partial.nodes,item]}, {...partial,width:width+1},
          {...partial,nodes:partial.nodes.map(n=>n===item?{...n,text:'已售完'}:n)}])
          assert.equal(buttonShift(base,m,buttons),undefined)
      }
    } finally {await page.close()}
  })
})
