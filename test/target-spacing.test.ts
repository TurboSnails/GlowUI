import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { withBrowser } from '../src/browser.ts'
import { measure, type Measurement } from '../src/measure.ts'
import { crowdedTargets } from '../src/target-spacing.ts'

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
