import { spawnSync } from 'node:child_process'
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { PNG } from 'pngjs'
import type { Case } from '../src/store.ts'

const home = mkdtempSync(join(tmpdir(), 'glowui-report-'))
process.env.GLOWUI_HOME = home
after(() => rmSync(home, { recursive:true, force:true }))
const { newRun, runDir, writeJson, saveRun, saveCase } = await import('../src/store.ts')
const { saveReport } = await import('../src/report.ts')
const { withBrowser } = await import('../src/browser.ts')
const { auditPage } = await import('../src/audit.ts')
const c: Case = {
  id:'shop', title:'小店 <测试>', viewport:{width:390,height:844,scale:1}, locked:[], platform:'web',
  source:{kind:'url',url:'https://store.invalid/?token=secret',login:'/private/login.json'}
}
const png = PNG.sync.write(new PNG({width:390,height:844}))
const location = { path:'main > button', box:{x:10,y:30,w:50,h:10} }

test('文字报告按严重程度排序，保留旧版结果，未检查和检查中断不显示为通过', () => {
  const run = newRun(c.id, 'tune'), dir = runDir(c.id, run.id)
  assert.throws(() => saveReport(c,run,false), /有结果/)
  assert.throws(() => saveReport(c,undefined,false), /先检查/)
  run.status = 'candidate'
  run.notes = 'private feedback'
  run.fit = [{ size: '1280x900', findings: [{ rule:'overflow-x', level:'fail', message:'越界' }], shot:true }]
  const fit = join(dir, 'fit')
  for (const key of ['321x900','320x900-dark','768x900']) mkdirSync(join(fit,key), {recursive:true})
  writeJson(join(fit,'320x900-dark','lab.json'), [{rule:'too-wide',level:'warn',message:'旧检查'}])
  writeJson(join(fit,'321x900','result.json'), { screen:3, checkedAt:Date.now(), shot:false, findings:[{rule:'unstable_page',level:'fail',message:'页面不稳定'}] })
  for (const key of ['321x900','768x900']) writeFileSync(join(fit,key,'after.png'), png)
  const out = saveReport(c,run,false), html = readFileSync(out,'utf8')
  assert.match(html,/4 项检查，3 项需要复核/)
  assert.match(html,/不通过[\s\S]*1280×900[\s\S]*无法判断[\s\S]*320×900 深色[\s\S]*321×900 浅色 · 第 3 屏/)
  assert.ok(html.includes('glowui fit shop ' + run.id + ' --size 320x900 --dark'))
  assert.match(html,/旧检查/)
  assert.doesNotMatch(html,/768×900|<img|private feedback|secret|login.json/)
  const withImages = saveReport(c,run,true)
  assert.notEqual(withImages, out)
  assert.equal(readFileSync(out,'utf8'), html)
  const result = readFileSync(withImages,'utf8')
  assert.doesNotMatch(result,/<img/)
  assert.match(result,/截图不可用/)
})

test('只复制一个 HTML 文件，断网且关闭脚本仍可按键定位，嵌入的文字不会变成标签', async () => {
  const run = newRun(c.id, 'design'), dir = runDir(c.id,run.id)
  run.status = 'candidate'
  run.findings = [{ rule:'axe-button-name', level:'warn', message:'<script>bad()</script> & "按钮"', locations:[location, {path:'<input>'}] }]
  writeFileSync(join(dir,'after.png'), png)
  writeFileSync(join(dir,'candidate.html'), '<b>private html</b>')
  const file = join(home, '独立报告.html')
  copyFileSync(saveReport(c,run,true), file)
  rmSync(dir, {recursive:true})
  await withBrowser(async b => {
    for (const width of [320,1100]) {
      const page = await b.newPage({viewport:{width,height:700}, colorScheme:width === 320 ? 'dark':'light', offline:true, javaScriptEnabled:width > 320})
      try {
        const requests: string[] = []
        page.on('request',r => requests.push(r.url()))
        await page.goto(pathToFileURL(file).href)
        assert.equal(await page.locator('script,input').count(),0)
        assert.match(await page.locator('li').innerText(),/<script>bad\(\)<\/script> & "按钮"/)
        assert.doesNotMatch(await page.content(), /private html|secret|login.json/)
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
        assert.equal(await page.locator('img').evaluate(el => (el as HTMLImageElement).naturalWidth), 390)
        // axe 本身需要浏览器执行脚本，窄屏用例完全关闭脚本验证原生导航。
        if (width > 320) assert.deepEqual((await auditPage(page)).map(x => x.id), [])
        await page.locator('.location').press('Enter')
        const mark = await page.locator('figure a:target').boundingBox(), image = await page.locator('img').boundingBox()
        assert.ok(mark && image)
        assert.ok(Math.abs(mark.x - image.x - image.width * .1) < 1)
        assert.ok(Math.abs(mark.y - image.y - image.height * .3) < 1)
        assert.ok(Math.abs(mark.width - image.width * .5) < 1)
        await page.keyboard.press('Enter')
        assert.equal(await page.locator('.location:target').count(),1)
        assert.deepEqual(requests, [pathToFileURL(file).href])
      } finally { await page.close() }
    }
  })
})

test('报告只读取本次记录内的图片，文字版跳过图片，拒绝改写链接指向的文件', () => {
  const r = newRun(c.id,'design'), dir = runDir(c.id,r.id)
  r.status = 'candidate'
  const external = join(home,'outside.png')
  writeFileSync(external,png)
  symlinkSync(external,join(dir,'after.png'))
  assert.throws(() => saveReport(c,r,true), /指向了别处/)
  assert.ok(existsSync(saveReport(c,r,false)))
  rmSync(join(dir,'after.png'))
  symlinkSync(external,join(dir,'checks-images.html'))
  assert.throws(() => saveReport(c,r,true), /指向了别处/)
  assert.deepEqual(readFileSync(external),png)
})

test('导出所选问题的复查结论，复查中断时保留旧记录，不带上旧元素路径或内部报错', () => {
  const run = newRun(c.id, 'tune')
  run.status = 'candidate'
  run.fit = [{ size:'767x900', findings:[], shot:true }]
  run.recheck = {sizes:['767x900'], targets:[{ scope:'767x900', label:'767×900', rule:'overflow-x', paths:['#private-id'], amount:'11px' }]}
  const report = () => readFileSync(saveReport(c,run,false,true),'utf8')
  const html = report()
  assert.match(html,/已复查 1\/1[\s\S]*767×900[\s\S]*横向溢出 11px[\s\S]*本次未检出/)
  assert.doesNotMatch(html,/private-id/)
  run.recheck.error = '报错 private-token'
  const partial = report()
  assert.match(partial,/复查未完成/)
  assert.doesNotMatch(partial,/本次未检出|private-token|private-id/)
})

function withChanges() {
  const run=newRun(c.id,'tune')
  run.status='candidate'
  run.changes=[{ref:'e1',property:'background-color',label:'购买 <script>bad()</script>',from:'#112233',value:'#00654f',
    selectors:['#private-1','#private-2'],region:'header',reason:'private rationale'}]
  return run
}

test('分主题文字色在离线报告和源码修改要求中同时列出两档值',async()=>{
  const r=withChanges()
  Object.assign(r.changes[0],{property:'color',value:'#808080',themes:{light:'#737373',dark:'#808080'}})
  const html=readFileSync(saveReport(c,r,false,{changes:true}),'utf8')
  const {changeList}=await import('../src/generate.ts')
  for (const text of [html,changeList(r.changes)]) assert.match(text,/浅色 #737373 \/ 深色 #808080（prefers-color-scheme）/)
  assert.doesNotMatch(html,/private-1|rationale/)
})

test('改动清单单独选择，文字版不读截图，不展示标注、意见和无效位置',()=>{
  const r=withChanges(), dir=runDir(r.case,r.id)
  assert.throws(()=>saveReport(c,undefined,false,{changes:true}),/逐条样式/)
  writeJson(join(dir,'positions.json'),[[
    {order:0,from:'first',value:'second',before:location.box,after:location.box},
    {order:0,from:'duplicate',before:location.box},
    {order:1,from:'invalid',before:{...location.box,x:'<script>'}},
    {order:2,from:'outside',before:location.box}
  ]])
  symlinkSync(join(home,'private.png'),join(dir,'after.png'))
  const plain = saveReport(c,r,false)
  const text = saveReport(c,r,false,{changes:true})
  assert.notEqual(plain,text)
  assert.doesNotMatch(readFileSync(plain,'utf8'),/购买|background-color/)
  const html=readFileSync(text,'utf8')
  assert.match(html,/购买 &lt;script&gt;/)
  assert.match(html,/first → second/)
  assert.doesNotMatch(html,/<script|<img|<image|<svg|#private|duplicate|invalid|outside|rationale/)
  assert.throws(()=>saveReport(c,r,true,{changes:true}),/指向了别处/)
  rmSync(join(dir,'positions.json'))
  assert.match(readFileSync(saveReport(c,r,false,{changes:true}),'utf8'),/没有位置记录/)
})

test('离线对照复用原图，关闭脚本后仍可核对像素、切换标记、按尺寸追查',async()=>{
  const r=withChanges(), dir=runDir(r.case,r.id)
  const box={x:65,y:40,w:20,h:10}, pair={order:1,from:'rgb(17, 34, 51)',value:'rgb(0, 101, 79)',before:box,after:box}
  const fill=(path:string,color:string)=>{
    const pic=new PNG({width:390,height:844})
    pic.data.fill(255)
    for(let y=338;y<422;y++) for(let x=254;x<331;x++) pic.data.writeUInt32BE(parseInt(color+'ff',16),4*(y*390+x))
    writeFileSync(path,PNG.sync.write(pic))
  }
  fill(join(dir,'before.png'),'112233')
  fill(join(dir,'after.png'),'00654f')
  writeJson(join(dir,'positions.json'),[[pair]])
  r.findings=[{level:'warn',rule:'text-wrap',message:'测试',locations:[location]}]
  const fit=join(dir,'fit','320x900-dark')
  mkdirSync(fit,{recursive:true})
  writeJson(join(fit,'result.json'),{screen:1,shot:true,checkedAt:1,findings:[],positions:[[{...pair,from:pair.value}]]})
  const path=join(home,'离线核对.html')
  const original=saveReport(c,r,true)
  copyFileSync(saveReport(c,r,true,{changes:true}),path)
  assert.doesNotMatch(readFileSync(original,'utf8'),/购买/)
  rmSync(dir,{recursive:true})
  const html=readFileSync(path,'utf8')
  assert.equal(html.match(/data:image\/png;base64,/g)?.length,2)
  assert.doesNotMatch(html,/<script|#private|rationale|secret|login.json/)
  await withBrowser(async browser=>{
    for(const width of [320,1120]){
      const page=await browser.newPage({viewport:{width,height:860},offline:true,javaScriptEnabled:width>320,colorScheme:width>320?'light':'dark'})
      page.setDefaultTimeout(5000)
      const requests:string[]=[]
      page.on('request',req=>requests.push(req.url()))
      await page.goto(pathToFileURL(path).href)
      await page.locator('.jump').press('Enter')
      await page.locator('.change-card>summary').press('Enter')
      const row=page.locator('.sample')
      assert.match(await row.first().innerText(),/主画面.*390×844/)
      assert.match(await row.last().innerText(),/320×900 深色[\s\S]*实测值相同[\s\S]*缺少匹配的截图/)
      await page.locator('.comparison>summary').press('Enter')
      assert.equal(await page.locator('.crops rect:visible').count(),4)
      assert.ok(await page.getByText('第 2 处').first().isVisible())
      await page.keyboard.press('Tab')
      await page.keyboard.press('Space')
      assert.equal(await page.locator('.crops rect:visible').count(),0)
      for(const [i,color] of ['112233','00654f'].entries()){
        const image=PNG.sync.read(await page.locator('.crops svg').nth(i).screenshot())
        const offset=4*(Math.floor(image.height/2)*image.width+Math.floor(image.width*.62))
        assert.equal(image.data.toString('hex',offset,offset+3),color)
        assert.equal(image.data.toString('hex',4*(image.width*10+10),4*(image.width*10+10)+3),'ffffff')
      }
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width)
      if(width>320) assert.deepEqual((await auditPage(page)).map(x=>x.id),[])
      await row.first().locator('a').press('Enter')
      await page.locator('.location').press('Enter')
      const mark=await page.locator('figure a:target').boundingBox(), shot=await page.locator('figure svg').last().boundingBox()
      assert.ok(mark && shot && Math.abs(mark.width-shot.width*.5)<1)
      assert.deepEqual(requests,[pathToFileURL(path).href])
      await page.close()
    }
  })
})


test('命令行组合两个独立选项，旧稿仅框改后，四种版本各自保存',()=>{
  const run=withChanges(), dir=runDir(run.case,run.id)
  run.status='rejected'
  saveCase(c)
  saveRun(run)
  for(const kind of ['before','after']) writeFileSync(join(dir,kind+'.png'),png)
  writeJson(join(dir,'elements.json'),[{selector:'#private-1',x:25,y:25,w:100,h:50,text:'hidden order'}])
  const cli=(...args:string[])=>spawnSync(process.execPath,['src/cli.ts','report',c.id,...args],{encoding:'utf8'})
  const files=new Set()
  for(const flags of [[],['--images'],['--changes'],['--images','--changes']]){
    const result=cli(run.id,...flags)
    assert.equal(result.status,0,result.stderr)
    const path=result.stdout.trim(), html=readFileSync(path,'utf8')
    files.add(path)
    assert.equal(html.includes('id="changes"'),flags.includes('--changes'))
    assert.equal(html.includes('data:image/png;base64,'),flags.includes('--images'))
    assert.doesNotMatch(html,/private-1|hidden order|rationale/)
    if(flags.length===2) {
      assert.match(html,/旧稿未记录改前位置/)
      assert.match(html,/请勿直接采用/)
    }
  }
  assert.equal(files.size,4)
  assert.notEqual(cli('--changes').status,0)
})

test('系统深色两条改色共用一对截图，按勾选项分别验证位置和图片，缺失或被替换时保留上次报告',async()=>{
  const {sha256}=await import('../src/store.ts')
  const r=withChanges(),dir=runDir(r.case,r.id)
  const ink={...r.changes[0]!,property:'color',from:'#303030',value:'#303030',themes:{light:'#303030',dark:'#EDEDED'}}
  r.changes=[ink,{...ink,label:'另一条',selectors:['#private-3']}]
  const pair={order:0,from:'#828282',value:'#EDEDED',before:location.box,after:location.box}
  const rows=JSON.stringify([[pair],[{...pair,from:'#898989'}]])
  const file=(s:string)=>join(dir,'theme-system-'+s)
  writeFileSync(file('positions.json'),rows)
  r.themeProof=[{mode:'system',dark:true,indexes:[0,1],positions:sha256(rows),before:sha256(png),after:sha256(png)}]
  const report=(images:boolean,changes:boolean)=>readFileSync(saveReport(c,r,images,{changes}),'utf8')
  symlinkSync(join(home,'private.png'),file('before.png'))
  const text=report(false,true)
  assert.equal(text.match(/变化在系统深色/g)?.length,2)
  assert.match(text,/#828282/)
  assert.match(text,/#898989/)
  assert.doesNotMatch(text,/<svg|<image|<img|#private|rationale|data:image/)
  assert.throws(()=>report(true,true),/指向了别处|主题截图/)
  unlinkSync(file('before.png'))
  for(const side of ['before.png','after.png']) writeFileSync(file(side),png)
  const full=report(true,true)
  assert.equal(full.match(/data:image\/png;base64,/g)?.length,2)
  assert.equal(full.match(/<use href=/g)?.length,4)
  writeFileSync(file('positions.json'),'[]')
  assert.throws(()=>report(false,true),/主题截图或位置已变化/)
  const onlyImages=report(true,false)
  assert.equal(onlyImages.match(/data:image\/png;base64,/g)?.length,2)
  assert.doesNotMatch(onlyImages,/#828282|#898989|购买|另一条|id="changes"/)
  writeFileSync(file('positions.json'),rows)
  writeFileSync(file('after.png'),PNG.sync.write(new PNG({width:1,height:1})))
  assert.throws(()=>report(true,true),/主题截图或位置已变化/)
  assert.equal(readFileSync(join(dir,'checks-changes-images.html'),'utf8'),full)
  unlinkSync(file('before.png'))
  assert.throws(()=>report(true,false),/主题截图或位置已变化/)
  assert.doesNotMatch(report(false,false),/购买|#828282|<image|<svg/)
})

test('间距实测使用同一次成稿，离线禁用脚本可看两个标记，文字版和换图后不嵌图',async()=>{
  const run=newRun(c.id,'design'),dir=runDir(c.id,run.id),file=join(dir,'after.png')
  const {sha256}=await import('../src/store.ts')
  const image=new PNG({width:390,height:844})
  for (let i=0;i<image.data.length;i+=4) image.data.writeUInt32BE(0x145758ff,i)
  const data=PNG.sync.write(image)
  const after=[{x:10,y:20,w:4,h:2},{x:16,y:20,w:4,h:2}]
  const proof={width:390,height:844,screen:1,dark:false,shot:sha256(data),samples:[
    {label:'排列间距（列）',axis:'x' as const,from:8,css:7,px:8,previous:8,distance:24,limit:24,after}
  ]}
  run.status='candidate'
  run.designRepair={groups:1,count:1,previous:1,gapProof:proof}
  // 导出前用户改了案例设置，生成时的条件仍应与主画面读数一致。
  const changed:Case={...c,viewport:{...c.viewport,width:360},colorScheme:'dark',screen:2}
  const report=(images:boolean)=>readFileSync(saveReport(changed,run,images),'utf8')
  const text=report(false)
  assert.match(text,/主画面间距实测 · 390×844 浅色 · 第 1 屏/)
  assert.doesNotMatch(text,/360×844 深色 · 第 2 屏/)
  assert.match(text,/外框间距保持 8px/)
  assert.match(text,/比设置值大 1px/)
  assert.doesNotMatch(text,/<svg|<image|data:image|查看成稿中的两个控件/)
  assert.ok(!text.includes(proof.shot))
  writeFileSync(file,data)
  const full=report(true)
  assert.equal(full.match(/data:image\/png;base64,/g)?.length,1)
  const offline=join(home,'间距实测.html')
  writeFileSync(offline,full)
  writeFileSync(file,png)
  const stale=report(true)
  assert.match(stale,/成稿截图缺失或已变化/)
  assert.match(stale,/中心相距 24px（参考下限 24px）/)
  const sample=run.designRepair.gapProof!.samples[0]
  for (const invalid of [-1,NaN,Infinity]) {
    sample.priorDistance=invalid
    assert.doesNotMatch(report(false),/主画面间距实测/)
  }
  delete sample.priorDistance
  sample.singleButton=true
  assert.doesNotMatch(report(false),/主画面间距实测/)
  sample.padding=true
  sample.label='按钮内边距（左右）'
  assert.match(report(false),/这对按钮中，只有一个改了内边距/)
  delete sample.singleButton
  delete sample.padding
  sample.label='排列间距（列）'
  assert.doesNotMatch(stale,/data:image|<use |查看成稿中的两个控件/)
  proof.samples[0].label='<img src=x onerror="alert(1)">'
  assert.doesNotMatch(report(true),/onerror|主画面间距实测/)
  proof.samples[0].label='排列间距（列）'
  after[0].x=-5
  assert.doesNotMatch(report(false),/主画面间距实测/)
  rmSync(dir,{recursive:true})
  await withBrowser(async b=>{
    for(const width of [320,1100]){
      const page=await b.newPage({viewport:{width,height:800},offline:true,javaScriptEnabled:false})
      try {
        const requests:string[]=[]
        page.on('request',r=>requests.push(r.url()))
        await page.goto(pathToFileURL(offline).href)
        const record=page.locator('.saved-gaps')
        await record.locator('summary').press('Enter')
        assert.equal(await record.locator('rect:visible').count(),2)
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width)
        await record.getByRole('checkbox',{name:'隐藏标记'}).check()
        assert.equal(await record.locator('rect:visible').count(),0)
        const crop=PNG.sync.read(await record.locator('svg').screenshot())
        // 截图边缘可能包含 SVG 的描边，取图像中心验证离线引用的原图。
        const center=4*(Math.floor(crop.height/2)*crop.width+Math.floor(crop.width/2))
        assert.equal(crop.data.toString('hex',center,center+3),'145758')
        assert.deepEqual(requests,[pathToFileURL(offline).href])
      } finally {await page.close()}
    }
  })
})
