import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PNG } from 'pngjs'
import type { Measurement, Node } from '../src/measure.ts'

const home = mkdtempSync(join(tmpdir(), 'glowui-positions-'))
process.env.GLOWUI_HOME = home
after(()=>rmSync(home,{recursive:true,force:true}))
const { changeBoxes, fontBounds, positions, trackNeighbors, trackShift } = await import('../src/positions.ts')
const { caseDir, newRun, saveRun, runDir, saveCase, writeJson } = await import('../src/store.ts')
const { fit, merge } = await import('../src/pipeline.ts')
const { withBrowser } = await import('../src/browser.ts')
const { auditPage } = await import('../src/audit.ts')
const { serve } = await import('../src/review.ts')
const { lab } = await import('../src/lab.ts')

const change = (selectors: string[]) => ({ ref:'e1', label:'加入购物袋', property:'background-color', from:'rgb(28, 43, 63)',
  value:'#00654f', selectors, region:'main', reason:'让购买入口更醒目' })
const node = (selector:string,x:number,y:number) => ({selector,seen:true,rect:{x,y,w:20,h:20}} as Node)
const shot = (top:number,...nodes:Node[]) => ({top,width:200,height:100,nodes} as Measurement)

test('按选择器匹配两张截图的坐标，分别扣除滚动量，保留只有一侧可见的元素',()=>{
  const r = newRun('boxes','tune')
  r.status='candidate'
  r.changes=[change(['#repeated','#after','#before','#outside'])]
  const before = shot(200,node('#before',10,290),node('#repeated',40,212),node('#outside',0,400))
  const after = shot(207,node('#after',-10,207),node('#repeated',60,223),node('#outside',0,406))
  writeJson(join(runDir(r.case,r.id),'positions.json'),changeBoxes(r,before,after))
  const view = positions(r,'0')
  assert.equal(view.old,false)
  assert.equal(view.total,4)
  assert.deepEqual(JSON.parse(JSON.stringify(view.pairs)),[
    {order:0,before:{x:20,y:12,w:10,h:20},after:{x:30,y:16,w:10,h:20}},
    {order:1,after:{x:0,y:0,w:5,h:20}},
    {order:2,before:{x:5,y:90,w:10,h:10}},
  ])
  for (const key of [null,'-1','1','0.0','']) assert.throws(()=>positions(r,key))
})

test('旧稿使用真实 PNG 尺寸换算，找不到元素时不按文字找替身',()=>{
  const r=newRun('old','tune'), dir=runDir(r.case,r.id)
  r.status='candidate'
  r.changes=[change(['#order','#missing'])]
  writeJson(join(dir,'elements.json'),[
    {selector:'#order',text:'敏感文字',x:32,y:1800,w:96,h:80},
    {selector:'#other',text:'加入购物袋',x:16,y:100,w:180,h:40},
  ])
  assert.deepEqual(positions(r,'0').pairs,[])
  writeFileSync(join(dir,'after.png'),PNG.sync.write(new PNG({width:640,height:2000})))
  const view=positions(r,'0')
  assert.equal(view.old,true)
  assert.equal(view.pairs.length,1)
  assert.equal(view.pairs[0]!.before,undefined)
  assert.deepEqual(view.pairs[0]!.after,{x:5,y:90,w:15,h:4})
  assert.doesNotMatch(JSON.stringify(view),/#order|敏感文字/)
})

test('单页和盲评使用同一份实拍对照，支持局部放大、换位置、隐藏标记和键盘返回',async t=>{
  const id='compare', dir=caseDir(id)
  mkdirSync(dir,{recursive:true})
  writeFileSync(join(dir,'source.html'),`<!doctype html><html lang="zh"><title>器物商店</title>
    <style>body{margin:0;background:#f6f5ef;color:#192b31;font:16px/1.5 system-ui}main{margin:36px auto;width:680px}
    h1{margin:0 0 20px}article{display:flex;align-items:center;justify-content:space-between;padding:20px;
      border-bottom:1px solid #cbcfc6;background:white}button{color:white;background:#1c2b3f;font:inherit;padding:10px 18px;border:0;border-radius:6px}
    aside{height:22px;overflow:hidden;margin-top:36px}footer{margin-top:900px}
    @media(prefers-color-scheme:dark){body{background:#151515}article{color:#192b31}}
    @media(max-width:500px){main{width:auto;margin:8px}article{display:block}button{display:block;background:#00654f}#second{display:none}}
    </style>
    <main><h1>随行杯</h1><article>轻量保温杯　·　磨砂白　　¥ 129<button id="first">加入购物袋</button></article>
    <article>陶瓷咖啡杯　·　青瓷绿　　¥ 99<button id="second">加入购物袋</button></article>
    <aside><button id="clipped">加入购物袋</button></aside>
    <footer><button id="below">加入购物袋</button></footer></main></html>`)
  saveCase({id,title:'器物商店',source:{kind:'html',path:'source.html'},platform:'web',viewport:{width:980,height:620,scale:2},locked:[]})
  const original=newRun(id,'tune')
  original.changes=[change(['#first','#second','#clipped','#below']),{
    ref:'e2',label:'随行杯',region:'main',property:'color',selectors:['body > main > h1'],from:'rgb(25, 43, 49)',
    value:'#563411',themes:{light:'#563411',dark:'#FFEEDD'},reason:'按设计规范修正文字颜色（浅色 #563411，深色 #FFEEDD）'
  }]
  original.direction='color'
  saveRun(original)
  const r=await merge(id,[{run:original.id}])
  assert.equal(r.status,'candidate',JSON.stringify(r.findings))
  assert.equal(r.changes.length,2)
  const places=positions(r,'0')
  assert.equal(places.pairs.length,3)
  assert.ok(Math.abs(places.pairs[2]!.after!.h*6.2-22)<0.1)
  await fit(id,r.id,[{width:390,height:844}],'dark')
  const mobile=positions(r,'0','390x844-dark')
  assert.deepEqual(mobile.pairs.map(p=>p.order),[0,2])
  assert.equal(mobile.pairs[0]!.from,'rgb(0, 101, 79)')
  assert.equal(mobile.pairs[0]!.value,mobile.pairs[0]!.from)
  assert.notDeepEqual(mobile.pairs[0]!.before,places.pairs[0]!.before)
  assert.throws(()=>positions(r,'0','../'))
  const review=await serve(id,0), tool=await lab(0)
  t.after(async()=>{review.close();await tool.close()})
  const data=await (await fetch(review.url+'api/data')).json()
  const url=review.url+'api/positions?change=0&key='+encodeURIComponent(data.candidates[0].key)
  const response=await (await fetch(url)).text()
  assert.deepEqual(JSON.parse(response),JSON.parse(JSON.stringify(places)))
  assert.ok(!response.includes(r.id))
  assert.doesNotMatch(response,/#first|#second|加入购物袋|selector/)
  assert.equal((await fetch(review.url+'api/positions?change=0&key='+r.id)).status,400)
  await withBrowser(async browser=>{
    for (const [app,width] of [[review,1120],[tool,320]] as const) {
      const tab=await browser.newPage({viewport:{width,height:800},colorScheme:width===320?'dark':'light'})
      tab.setDefaultTimeout(10000)
      const errors:string[]=[]
      tab.on('pageerror',e=>errors.push(e.message))
      await tab.goto(app.url)
      if (app===tool) {
        await tab.locator('#records [data-id="compare"]').click()
        await tab.locator('#changeTitle').click()
      }
      const link=tab.getByRole('button',{name:/看对照，加入购物袋/})
      await link.click()
      const modal=tab.locator('#changeDialog')
      await modal.getByText(/第 1 \/ 3 处，另有 1 处未显示/).waitFor()
      assert.ok(await modal.evaluate(d=>d.scrollWidth<=d.clientWidth))
      assert.deepEqual((await auditPage(tab)).map(i=>i.id),[])
      const tops=await modal.locator('.change-tools button').evaluateAll(buttons=>buttons.map(b=>b.getBoundingClientRect().top))
      assert.equal(new Set(tops).size,1)
      const marker=modal.locator('i').last()
      // 检查框内的实拍像素，防止缩放时框和图片一起偏到另一行。
      const screen=PNG.sync.read(await tab.screenshot())
      for (const [i,rgb] of ['1c2b3f','00654f'].entries()) {
        const box=await modal.locator('i').nth(i).boundingBox()
        assert.ok(box)
        const offset=(Math.round(box.y+box.height/2)*screen.width+Math.round(box.x+box.width*.08))*4
        assert.equal(screen.data.toString('hex',offset,offset+3),rgb)
      }
      const first=await marker.boundingBox()
      assert.ok(first && first.width>40)
      await modal.getByText('下一处').click()
      await modal.getByText(/第 2 \/ 3/).waitFor()
      if (app===tool) {
        await modal.getByLabel('对照尺寸').selectOption('390x844-dark')
        await modal.getByText(/上一个元素在此尺寸下不可见/).waitFor()
        assert.ok(await modal.getByText(/第 1 \/ 2 处/).isVisible())
        assert.deepEqual(await modal.locator('figcaption code').allTextContents(),['rgb(0, 101, 79)','rgb(0, 101, 79)'])
        await modal.getByText('下一处').click()
        await modal.getByText('这个元素在两张截图中的属性值相同。').waitFor()
        await modal.getByLabel('对照尺寸').selectOption('')
        await modal.getByText(/第 3 \/ 3 处/).waitFor()
        await modal.getByText('上一处').click()
      }
      await modal.getByText('看整屏').click()
      assert.ok((await marker.boundingBox())!.width<first.width)
      await modal.getByText('隐藏标记').click()
      assert.equal(await marker.isVisible(),false)
      await tab.keyboard.press('Escape')
      assert.equal(await modal.isVisible(),false)
      assert.ok(await link.evaluate(b=>document.activeElement===b))
      assert.equal(await tab.locator('.change input:checked').count(),0)
      const title=tab.getByRole('checkbox',{name:/随行杯.*浅色 #563411.*深色 #FFEEDD.*跟随系统/})
      await title.waitFor()
      assert.doesNotMatch(await title.locator('..').innerText(),/（浅色 #563411，深色 #FFEEDD）/)
      await tab.getByRole('button',{name:/看对照，随行杯/}).click()
      await modal.getByText(/第 1 \/ 1 处/).waitFor()
      assert.match(await modal.locator('#changeDesc').textContent() ?? '',/浅色 #563411.*深色 #FFEEDD.*跟随系统/)
      assert.equal(await modal.locator('figcaption code').last().innerText(),'rgb(86, 52, 17)')
      if (app===tool) {
        await modal.getByLabel('对照尺寸').selectOption('390x844-dark')
        await modal.locator('figcaption code').filter({hasText:'rgb(255, 238, 221)'}).waitFor()
      }
      assert.ok(await modal.evaluate(d=>d.scrollWidth<=d.clientWidth))
      assert.deepEqual(errors,[])
      await tab.close()
    }
  })
})

test('位移对照固定起点告警的元素，分别扣除滚动量，缺图、遮挡或身份不明时省略',()=>{
  const path='nav > a:nth-of-type(1)'
  const link=(x:number,y:number)=>({...node('#account',x,y),structure:path,text:'个人资料'})
  const source=shot(200,link(10,232)),start=shot(204,link(9,220))
  const failure={level:'fail' as const,rule:'layout-shift',message:'隐私',locations:[{path}],shift:{count:2,maximum:16,limit:12}}
  const compare=trackShift(source,start,failure)!
  const next=link(12,341)
  const proof=compare(shot(300,node('#other',10,311),next))
  assert.deepEqual(proof,{limit:12,points:[
    {box:{x:4.5,y:16,w:10,h:20},dx:-1,dy:-16},
    {box:{x:6,y:41,w:10,h:20},dx:2,dy:9}
  ]})
  assert.doesNotMatch(JSON.stringify(proof),/account|资料|nav|隐私|selector|path/)
  assert.equal(compare(shot(300,link(10,332)))!.points[1].dy,0)
  assert.equal(compare(shot(300,link(10,344)))!.points[1].dy,12)
  for (const frame of [shot(300),shot(300,next,next),shot(300,link(10,345)),shot(300,link(-1,340)),
    shot(300,{...next,text:'不同内容'}),shot(300,{...next,selector:'#other'}),shot(300,{...next,seen:false}),
    shot(300,{...next,shownRect:next.rect}),shot(300,link(NaN,340)),{...shot(300,next),width:210}])
    assert.equal(compare(frame),undefined)
  assert.equal(trackShift(source,start,{...failure,shift:{...failure.shift,maximum:15}}),undefined)
  assert.equal(trackShift(source,shot(204,link(9,220),link(9,220)),failure),undefined)
})

test('日期栏只在 320px 超限，滚动后按浏览器实测值判断，截图倍率不改变读数',async()=>{
  const {measurePage}=await import('../src/measure.ts')
  const {readingShift}=await import('../src/check.ts')
  const html=readFileSync(new URL('./fixtures/week-picker.html',import.meta.url),'utf8')
    .replace('width: 14px','width: 14.3125px')
    .replace('</style>','body{padding-top:192px;height:1600px}</style>')
  await withBrowser(async browser=>{
    for (const scale of [1,2]) {
      const page=await browser.newPage({deviceScaleFactor:scale})
      try {
        await page.setContent(html)
        const frame=async(gap:string,pad:number)=>{
          await page.evaluate(([gap,pad])=>{
            document.querySelector('nav')!.style.columnGap=gap
            document.querySelectorAll('button:nth-child(even)').forEach(b=>(b as HTMLElement).style.paddingInline=pad+'px')
            scrollTo(0,160)
          },[gap,pad] as const)
          const {m}=await measurePage(page,'preview',true,undefined,true)
          const {x,y}=await page.locator('a').evaluate(a=>a.getBoundingClientRect().toJSON())
          assert.equal(m.top,160)
          return {m,x,y}
        }
        for (const width of [319,320,321]) {
          await page.setViewportSize({width,height:640})
          const base=await frame('8px',0)
          const trial=await frame('calc(9.72px - abs(100vw - 320px) * 0.04)',0)
          const distance=trial.x-base.x
          assert.equal(distance>12,width===320)
          const finding=readingShift(base.m,trial.m)
          if (width!==320) {
            assert.equal(finding,undefined)
            continue
          }
          assert.equal(finding?.shift.maximum,distance)
          const good=await frame('8.75px',1)
          const proof=trackShift(base.m,trial.m,finding!)!(good.m)!
          assert.deepEqual(proof.points.map(p=>[p.dx,p.dy]),[[distance,0],[good.x-base.x,0]])
          assert.equal(proof.points[0].box.y,100*trial.y/640)
        }
      } finally {await page.close()}
    }
  })
})

test('组外位移比较选增量最大的同一元素，排除按钮及子节点、身份不明和裁切位置，不回传原文',()=>{
  const group='body > nav > button'
  const buttons=new Map([[group,new Map()]])
  const text=(x:number,y:number)=>({...node('#private',x,y),text:'内部内容'})
  const picture=(x:number,y:number)=>({...node('#thumbnail',x,y),image:'private.png'})
  const inside=(x:number,y:number)=>({...node('#title',x,y),text:'时长',structure:group+' > span'})
  const base=shot(200,text(40,210),picture(60,220),inside(10,220))
  const full=shot(230,text(31,240),picture(60,251),inside(10,250))
  const partial=shot(300,text(30,310),picture(60,315.75),inside(22,320))
  const compare=trackNeighbors(base,full,buttons)!
  const {recheck,...outcome}=compare(partial)!
  assert.equal(recheck(partial),undefined)
  // 文字位移从 9 到 10。图片位移从 1 到 4.25，增量更大，滚动量不应影响结果。
  assert.deepEqual(outcome,{full:1,partial:4.25,proof:{neighbor:true,points:[
    {box:{x:30,y:21,w:10,h:20},dx:0,dy:1},
    {box:{x:30,y:15.75,w:10,h:20},dx:0,dy:-4.25}
  ]}})
  assert.doesNotMatch(JSON.stringify(outcome),/private|thumbnail|内部|时长|selector/)
  const moved=text(51,310)
  for (const next of [base,full,shot(300,inside(25,320)),shot(300,text(49,310)),
    shot(300,moved,moved),shot(300,{...moved,text:'换了'}),shot(300,{...moved,shownRect:moved.rect}),
    shot(300,{...moved,seen:false}),shot(300,text(-1,310)),{...partial,height:99}])
    assert.equal(compare(next),undefined)
  assert.equal(trackNeighbors(shot(0,text(40,10),text(40,10)),full,buttons),undefined)
})

test('按钮内部即使另有稳定 ID 和图标，也不会冒充组外受影响元素',async()=>{
  const {measure}=await import('../src/measure.ts')
  await withBrowser(async browser=>{
    const page=await browser.newPage()
    try {
      await page.setContent('<button id="date"><span id="time">1</span><svg id="clock" width="12" height="12"><circle r="4"/></svg></button>')
      const base=await measure(page,'preview')
      const path=base.nodes.find(n=>n.tag==='button')!.tapBox!.path
      const track=trackNeighbors(base,base,new Map([[path,new Map()]]))
      await page.addStyleTag({content:'button{padding-inline:10px}'})
      assert.equal(track?.(await measure(page,'preview')),undefined)
    } finally {await page.close()}
  })
})

test('换一组按钮时重新核对先前被推远的所有元素，不能通过隐藏原元素或移动别处来消除提醒',()=>{
  const buttons=new Map([['nav > button',new Map()]])
  const label=(x:number)=>({...node('#fees',x,20),text:'计费规则'})
  const pic=(x:number)=>({...node('#icon',x,20),image:'icon.png'})
  const note=(x:number)=>({...node('#note',x,20),text:'预约须知'})
  const base=shot(0,label(40),pic(80),note(120)),full=shot(0,label(41),pic(80),note(123))
  const result=trackNeighbors(base,full,buttons)!(shot(0,label(44),pic(82),note(123)))!
  const good=result.recheck(shot(0,label(40),pic(80),note(121)))!
  assert.equal(good.full,1)
  assert.equal(good.partial,0)
  assert.deepEqual(good.proof.points.map(p=>p.dx),[1,0])
  assert.doesNotMatch(JSON.stringify(good),/fees|icon|计费|预约|selector|path/)
  for (const next of [
    shot(0,label(41),note(123)),shot(0,label(41),pic(80),pic(80)),shot(0,label(42),pic(80)),
    shot(0,label(41),pic(80),note(124)),shot(0,label(41),pic(81)),shot(0,label(41),pic(-1)),
    shot(0,{...label(41),text:'其他规则'},pic(80)),{...full,width:201}
  ]) assert.equal(result.recheck(next),undefined)
})

test('字号对照按当前画面的文字取景，跳过缺失、重复和不可见的目标，不泄露内容',()=>{
  const title={...node('#title',10,210),shownText:{x:20,y:210,w:70,h:20},text:'预约'}
  const body={...node('#body',20,240),shownText:{x:40,y:240,w:80,h:10},text:'凭证'}
  const targets=new Set(['#title','#body'])
  assert.deepEqual(fontBounds(shot(200,body,node('#other',0,217),title),targets),{x:10,y:10,w:50,h:40})
  assert.equal(fontBounds(shot(200,body),targets),undefined)
  assert.equal(fontBounds(shot(200,body,title,title),targets),undefined)
  assert.equal(fontBounds(shot(200,body,{...title,seen:false}),targets),undefined)
  assert.equal(fontBounds(shot(0,body,title),targets),undefined)
  assert.equal(fontBounds(shot(200,body,title),new Set(['#title'])),undefined)
})
