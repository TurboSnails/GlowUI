import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PNG } from 'pngjs'
import { withBrowser } from '../src/browser.ts'
import { measure, type Measurement, type Node } from '../src/measure.ts'
import { InkSamples } from '../src/ink-samples.ts'

test('高倍屏滚到第二屏取图，按较差位置核对两版，内容或坐标变化后不沿用旧图',async()=>{
  await withBrowser(async browser=>{
    const page=await browser.newPage({viewport:{width:390,height:500},deviceScaleFactor:2})
    try {
      await page.setContent(`<!doctype html><html lang="zh"><title>时间表</title>
        <style>body{margin:0;background:#123456;font:16px/2 system-ui;height:1000px}
        main{position:absolute;top:500px;width:100%;height:500px;background:white}
        p{margin:40px 0;padding:30px 20px}#private-time{background:#dddddd}</style>
        <main><p>出发</p><p id="private-time">到站时间</p></main></html>`)
      await page.evaluate(()=>scrollTo(0,500))
      const capture=async(value:string)=>{
        await page.evaluate(color=>document.body.style.color=color,value)
        return {m:await measure(page,'preview'),png:await page.screenshot({scale:'css',animations:'disabled'})}
      }
      const a=await capture('#888888'),b=await capture('#666666')
      assert.equal(a.m.top,500)
      const keys=new Set(a.m.nodes.filter(n=>n.text).map(n=>n.selector))
      assert.equal(keys.size,2)
      const samples=new InkSamples()
      samples.pair(0,keys,keys,a,b)
      const {samples:frames,sampleImages}=samples.finish(1,2)
      assert.doesNotMatch(JSON.stringify(frames),/private-time|到站时间|selector|identity/)
      const site=frames[0][0]
      assert.equal(site.versions[0].background,'#DDDDDD')
      const image=PNG.sync.read(Buffer.from(sampleImages[site.versions[0].image],'base64'))
      assert.equal(image.width,site.width)
      assert.deepEqual([...image.data.slice(0,3)],[221,221,221])
      assert.ok(site.mark.width>0 && site.mark.left+site.mark.width<=100)
      assert.ok(site.mark.top>0 && site.mark.top<100)
      const ok=await capture('#333333')
      samples.add(0,ok,2)
      assert.equal(samples.finish(1,3).samples[0][0].versions[2].text,'#333333')
      samples.discard(2)
      await page.locator('#private-time').evaluate(n=>n.textContent='发车时间')
      samples.add(0,await capture('#444444'),2)
      assert.deepEqual(samples.finish(1,3).samples,[[]])
      assert.equal(samples.finish(1,3).sampleGaps[0][0].reason,'alignment')
      await page.locator('#private-time').evaluate(n=>{n.textContent='到站时间';n.style.marginLeft='12px'})
      samples.add(0,await capture('#555555'),2)
      assert.deepEqual(samples.finish(1,3).samples,[[]])
      assert.equal(samples.finish(1,3).sampleGaps[0][0].reason,'alignment')
      assert.equal(samples.finish(1,2).samples[0][0].versions.length,2)
    } finally {await page.context().close()}
  })
})

// 同一取景，每张图仅改变一块颜色。图块的编码长度由 PNG 实测得出。
function frame(gray:number,stamp:number) {
  const sheet=new PNG({width:280,height:80})
  sheet.data.fill(255)
  for(let i=0;i<10;i++) sheet.data[4*(40*280+50+i)]=stamp
  const node:Node={selector:'#time',text:'预约',kind:'p',seen:true,rect:{x:40,y:30,w:56,h:20},
    ref:'e1',tag:'p',region:'main',image:null,imageBroken:false,usesColor:false,pinned:false,
    textRect:null,shownText:null,clipped:0,state:'',veil:'',
    style:{color:'rgb('+[gray,gray,gray].join(', ')+')','font-size':'16px'},backdrop:'rgb(255, 255, 255)'}
  const m:Measurement={width:280,height:80,scrollWidth:280,scrollHeight:80,top:0,nodes:[node]}
  return {m,png:PNG.sync.write(sheet)}
}

test('局部图额度按完整对照分配，后出现的未达标行优先，失败试色释放空间',()=>{
  const keys=new Set(['#time'])
  const fill=(s:InkSamples)=>{
    s.pair(0,keys,keys,frame(55,1),frame(65,2))
    s.pair(1,keys,keys,frame(177,3),frame(161,4))
  }
  const large=new InkSamples()
  fill(large)
  const bytes=large.finish(2,2).sampleImages.reduce((n,x)=>n+x.length,0)
  const s=new InkSamples(bytes)
  fill(s)
  const before=s.finish(2,2)
  assert.deepEqual(before.samples.map(x=>x.length),[1,1])
  s.add(0,frame(45,5),2)
  s.add(1,frame(45,6),2)
  s.discard(2)
  assert.deepEqual(s.finish(2,2),before)
  s.add(0,frame(42,7),2)
  s.add(1,frame(42,8),2)
  s.commit(2)
  const result=s.finish(2,3)
  assert.deepEqual(result.samples.map(x=>x.length),[0,1])
  assert.equal(result.sampleGaps[0][0].reason,'budget')
  assert.equal(result.sampleImages.length,3)
  assert.ok(result.sampleImages.join('').length<=bytes)
  assert.equal(result.samples[1][0].versions[2].text,'#2A2A2A')
  const small=new InkSamples(Math.ceil(bytes*0.6))
  fill(small)
  assert.deepEqual(small.finish(2,2).samples.map(x=>x.length),[0,1])
})

test('跨画面相同 PNG 只传一份，仍保留每处独立的分数和版本顺序',()=>{
  const keys=new Set(['#time']),s=new InkSamples()
  const a=frame(88,9),b=frame(144,10)
  s.pair(0,keys,keys,a,b)
  s.pair(1,keys,keys,b,a)
  const result=s.finish(2,2)
  assert.equal(result.sampleImages.length,2)
  assert.deepEqual(result.samples.map(x=>x[0].versions.map(v=>v.image)),[[0,1],[1,0]])
  assert.deepEqual(result.samples.map(x=>x[0].versions.map(v=>v.pass)),[[true,false],[false,true]])
  assert.doesNotMatch(JSON.stringify(result.samples),/png|#time|预约/)
})

test('三组配色逐轮复测时保留完整的最差画面，中间一次失败不改变已入选图片',()=>{
  const keys=new Set(['#time'])
  const frames=Array.from({length:8},(_,i)=>[frame(40+i*10,10*i),frame(55+i*10,10*i+1)])
  const bytes=new InkSamples()
  bytes.pair(0,keys,keys,frames[0][0],frames[0][1])
  const limit=bytes.finish(1,2).sampleImages.join('').length*4
  const s=new InkSamples(limit)
  frames.forEach(([a,b],i)=>s.pair(i,keys,keys,a,b))
  for (const column of [2,3,4]) {
    const before=s.finish(frames.length,column)
    frames.forEach((_,i)=>s.add(i,frame(88,100+10*i+column),column))
    s.discard(column)
    assert.deepEqual(s.finish(frames.length,column),before)
    frames.forEach((_,i)=>s.add(i,frame(77,10*i+column),column))
    s.commit(column)
    const result=s.finish(frames.length,column+1)
    assert.ok(result.sampleImages.join('').length<=limit)
    assert.ok(result.samples[7].length)
    assert.equal(result.samples[0].length,0)
    assert.ok(result.samples.flat().every(site=>site.versions.length===column+1))
    assert.equal(result.sampleImages.length,result.samples.flat().length*(column+1))
  }
})

test('同类文字颜色和分数完全相同时，按实测元素标出多个规范色，位置变化后不借用相邻截图',()=>{
  const shot=(stamp:number,shift=0)=>{
    const result=frame(75,stamp)
    const first=result.m.nodes[0]
    result.m.nodes.push({...first,ref:'e2',selector:'#arrival',rect:{...first.rect,x:150+shift}})
    return result
  }
  const keys=new Set(['#time','#arrival'])
  const samples=new InkSamples()
  samples.pair(0,keys,keys,shot(1),shot(2),new Set(['#arrival']))
  samples.markLowest(0,0,'#arrival')
  samples.markLowest(0,1,'#arrival')
  samples.add(0,shot(3),2)
  samples.commit(2)
  samples.add(0,shot(4),3)
  samples.commit(3)
  const [first,second]=samples.finish(1,4).samples[0]
  assert.equal(first.lowest,undefined)
  assert.equal(second.supplemental,true)
  assert.deepEqual(second.lowest,[0,1])
  assert.ok(second.mark.left>first.mark.left)
  assert.doesNotMatch(JSON.stringify([first,second]),/arrival|#time|预约|selector/)
  samples.add(0,shot(5,6),4)
  samples.commit(4)
  const moved=samples.finish(1,5)
  assert.equal(moved.samples[0].length,1)
  assert.equal(moved.samples[0][0].lowest,undefined)
  assert.deepEqual(moved.sampleGaps[0],[{related:false,lowest:[0,1],reason:'alignment'}])
})
