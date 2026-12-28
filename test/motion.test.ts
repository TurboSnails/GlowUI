import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createServer } from 'node:http'
import type { FitRecord } from '../src/store.ts'

const dir=mkdtempSync(join(tmpdir(),'glow-motion-'))
process.env.GLOWUI_HOME=dir
after(()=>rmSync(dir,{recursive:true,force:true}))
const {compareSizes,compareFiles}=await import('../src/scene.ts')
const {visualReport}=await import('../src/visual-report.ts')
const {openStatic,withBrowser}=await import('../src/browser.ts')
const {measure}=await import('../src/measure.ts')
const {motionFindings}=await import('../src/motion.ts')
const {fit,structuralFindings,compareWith,target}=await import('../src/pipeline.ts')
const {caseDir,saveCase}=await import('../src/store.ts')
const sample=readFileSync('test/fixtures/pickup-code.html','utf8')
const css=(s:string)=>sample.replace('</style>',s+'</style>')
const movement='@keyframes private-move {50%{transform:translateX(12px)}}'
const effect='animation:private-move 1s infinite'
const loop=movement+'@media(max-width:400px) and (prefers-color-scheme:dark){button{'+effect+'}}'
const size={width:390,height:844}

test('深色窄屏新增循环动画，截图完全一致仍提示复核，按位置复查区分移动的目标和已移除的动画',async()=>{
  const a=join(dir,'original.html'),b=join(dir,'edited.html')
  writeFileSync(a,sample)
  writeFileSync(b,css(loop))
  const result=await compareSizes(a,b,[],['390x844','420x844'],{tabs:0,bothSchemes:true,visual:true})
  assert.deepEqual(result.results.map(r=>r.verdict),['pass','manual','pass','pass'])
  assert.equal(result.results[1]!.visual!.pixels,0)
  const finding=result.results[1]!.findings[0]!
  assert.equal(finding.rule,'reduced-motion')
  assert.equal(finding.level,'warn')
  assert.match(finding.message,/元素移动.*无限循环/)
  assert.equal(finding.locations![0]!.path,'body > main > button')
  assert.ok(finding.locations![0]!.box)
  const html=visualReport(result)
  assert.match(html,/复查方法.*减少动态效果/)
  assert.doesNotMatch(html+JSON.stringify(result.recheck),/private-move|private-hint|translateX\(12px\)/)
  const same=await compareFiles(b,b,[],'390x844',{tabs:0,colorScheme:'dark'})
  assert.equal(same.verdict,'pass')
  writeFileSync(b,css(loop.replace('button','p')))
  const next=await compareSizes(a,b,[],[],{against:result.recheck})
  assert.equal(next.delta!.added[0]!.colorScheme,'dark')
  assert.equal(next.delta!.absent[0]!.rule,'reduced-motion')
  assert.equal(next.delta!.kept.length,0)
  assert.doesNotMatch(JSON.stringify(next),/private-hint/)
  writeFileSync(b,css(loop+'@media(prefers-reduced-motion:reduce){button{animation:none}}'))
  const fixed=await compareSizes(a,b,[],[],{against:result.recheck})
  assert.equal(fixed.verdict,'pass')
  assert.equal(fixed.delta!.absent.length,1)
})

test('读取实际关键帧与播放时长，忽略暂停、隐藏、延时、静止帧和单次淡入，覆盖装饰和内嵌图形',async()=>{
  const styles=movement+`
    @keyframes turn{to{rotate:360deg}}
    @keyframes grow{to{scale:1.2}}
    @keyframes pulse{50%{opacity:.2}}
    @keyframes same{from{transform:translateX(0)}to{transform:translateX(0)}}
    label{animation:private-move 1s 5 20s}
    label::after{content:"隐藏";display:inline-block;opacity:0;animation:turn 2s infinite}
    input{animation:private-move 8s -4s}
    h1{animation:private-move 1s infinite paused, pulse 60s, same 1s infinite}
    header{animation:turn 1s 6}
    svg path{animation:grow 4s infinite}
    button::after{content:"→";display:inline-block;animation:private-move 1s infinite}
    p{animation:pulse 2s 4}
    aside{display:none;animation:turn 1s infinite}
    footer{visibility:hidden;animation:turn 1s infinite}`
  await withBrowser(async b=>{
    const {page}=await openStatic(b,css(styles)+'<aside>隐藏</aside><footer>占位</footer>',size)
    const m=await measure(page)
    const list=motionFindings(m)
    assert.deepEqual(list.map(f=>f.locations![0]!.path.split(' > ').at(-1)),['header','svg','p','button'])
    assert.match(list[0]!.message,/旋转.*超过 5 秒/)
    assert.match(list[1]!.message,/图形内部缩放/)
    assert.match(list[2]!.message,/透明度/)
    assert.match(list[3]!.message,/后置装饰移动/)
    assert.deepEqual(structuralFindings(m,[]).filter(f=>f.rule==='reduced-motion'),list)
    assert.deepEqual(motionFindings(m,m.motion),[])
    assert.doesNotMatch(JSON.stringify(list),/private|pulse|grow/)
    await page.emulateMedia({reducedMotion:'no-preference'})
    await page.reload()
    assert.deepEqual(motionFindings(await measure(page)),[])
  })
})

test('原网页多尺寸检查保存动效位置和复查索引，深色宽屏没有窄屏动画',async()=>{
  const id='station'
  saveCase({id,title:id,source:{kind:'html',path:'index.html'},viewport:{...size,scale:1},locked:[],platform:'web'})
  writeFileSync(join(caseDir(id),'index.html'),css(loop))
  const [phone,desktop]=await fit(id,undefined,[size,{width:950,height:700}],'dark')
  assert.ok(phone!.findings.some(f=>f.rule==='reduced-motion'))
  const saved:FitRecord=JSON.parse(readFileSync(join(phone!.dir,'result.json'),'utf8'))
  assert.ok(saved.issues?.some(i=>i.rule==='reduced-motion' && i.paths.includes('body > main > button')))
  assert.ok(!desktop!.findings.some(f=>f.rule==='reduced-motion'))
})

test('源码核对只提醒新增的持续动画，原有动效不因截图前固定画面而重复告警',async t=>{
  let html=css(movement+'button{'+effect+'}')
  const server=createServer((_,res)=>{res.setHeader('Content-Type','text/html; charset=utf-8');res.end(html)})
  await new Promise<void>(ok=>server.listen(0,'127.0.0.1',ok))
  t.after(()=>{server.closeAllConnections();server.close()})
  const address=server.address()
  assert.ok(address && typeof address==='object')
  const url='http://127.0.0.1:'+address.port+'/',id='live-motion'
  saveCase({id,title:id,source:{kind:'url',url},viewport:{...size,scale:1},locked:[],platform:'web'})
  const goal=await target(id,url,[])
  assert.equal(goal.baseMotion?.length,1)
  html=css(movement+'button,p{'+effect+'}')
  const result=await compareWith(id,url,goal)
  assert.equal(result.pixels,0)
  const warnings=result.accessibility.filter(f=>f.rule==='reduced-motion')
  assert.deepEqual(warnings.map(f=>f.locations![0]!.path),['body > main > p'])
})
