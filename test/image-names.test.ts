import { test,after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync,writeFileSync,mkdtempSync,rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

const home=mkdtempSync(join(tmpdir(),'glow-images-'))
process.env.GLOWUI_HOME=home
after(()=>rmSync(home,{recursive:true,force:true}))
const {withBrowser}=await import('../src/browser.ts')
const {compareFiles,compareSizes}=await import('../src/scene.ts')
const {visualReport}=await import('../src/visual-report.ts')
const file='test/fixtures/cycle-routes.html'
const source=readFileSync(file,'utf8')
const river='南门向东过桥，沿河到灯塔',forest='南门向北进公园，绕湖到茶室'
const swapped=source.replace(river,'__').replace(forest,river).replace('__',forest)
const secret=/private-|灯塔|茶室|过桥|公园|privatevalue|data:image\/svg/
const next=join(home,'new.html')
const compare=(html:string)=>{
  writeFileSync(next,html)
  return compareFiles(file,next,[],'390x844',{tabs:0,visual:true})
}

test('两幅线路图名称互换，像素未变，按一对定位、导出和复查',async()=>{
  await withBrowser(async b=>{
    const page=await b.newPage()
    try {
      for (const html of [source,swapped]) {
        await page.setContent(html)
        assert.equal(await page.getByRole('img').count(),2)
        assert.match(await page.locator('img').first().ariaSnapshot(),new RegExp(html===source?river:forest))
      }
    } finally {await page.context().close()}
  })
  const report=await compare(swapped)
  assert.equal(report.visual!.pixels,0)
  assert.equal(report.verdict,'manual')
  assert.deepEqual(report.findings.map(f=>f.rule),['image-name-swap'])
  const issue=report.findings[0]!
  assert.match(issue.message,/第 1 和第 2 张图.*互换/)
  assert.deepEqual(issue.locations!.map(p=>p.annotation),['imageA','imageB'])
  assert.ok(issue.locations!.every(p=>p.box && p.path.includes('img:nth-of-type')))
  const offline=visualReport(report)
  assert.match(offline,/查看图片 A[\s\S]*查看图片 B[\s\S]*#vd-after/)
  assert.doesNotMatch(JSON.stringify(report)+offline,secret)
  const clear=await compareSizes(file,file,[],[],{against:report.recheck})
  assert.deepEqual(clear.delta!.absent,[{rule:'image-name-swap',size:'390x844',count:1}])
})

test('读取实际无障碍名称，识别读屏隐藏、空 alt 和改名，跳过等效改写与纯装饰，缺 alt 沿用 axe 提示',async()=>{
  const alt='alt="'+river+'"'
  for (const [change,rule] of [
    ['alt=""','image-name-lost'],
    [alt+' role="presentation"','image-name-lost'],
    [alt+' aria-hidden="true"','image-name-lost'],
    [alt+' aria-label="privatevalue"','image-name-changed'],
    ['aria-label="'+river+'" alt="privatevalue"',''],
    ['title="'+river+'"',''],
    ['','axe-image-alt'],
  ] as const) {
    const report=await compare(source.replace(alt,change))
    assert.equal(report.visual!.pixels,0)
    assert.deepEqual(report.findings.map(f=>f.rule),rule?[rule]:[],change)
    assert.doesNotMatch(JSON.stringify(report)+visualReport(report),secret)
  }
  const doubled=await compare(source.replace(river,forest))
  assert.deepEqual(doubled.findings.map(f=>f.rule),['image-name-changed'])
  const decorative=join(home,'decorative.html')
  writeFileSync(decorative,source.replace(alt,'alt=""'))
  const added=await compareFiles(decorative,file,[],'390x844',{tabs:0})
  assert.deepEqual(added.findings,[])
})

test('跨次复查保存名称摘要，换容器后仍按原图识别，分享时不包含图名、标识和摘要',async()=>{
  const {fit,repeatFit}=await import('../src/pipeline.ts')
  const {caseDir,fitDir,saveCase,loadCase}=await import('../src/store.ts')
  const {saveReport}=await import('../src/report.ts')
  const id='cycle-routes',size={width:390,height:844}
  saveCase({id,title:id,source:{kind:'html',path:'index.html'},viewport:{...size,scale:1},locked:[],platform:'web'})
  const input=join(caseDir(id),'index.html')
  writeFileSync(input,source)
  await fit(id,undefined,[size])
  const json=readFileSync(join(fitDir(id),'390x844','result.json'),'utf8')
  const entry=JSON.parse(json).imageNames[0]
  assert.match(entry.name,/^[a-f0-9]{64}$/)
  assert.doesNotMatch(json,secret)
  writeFileSync(input,swapped.replace(/<img[\s\S]*?<\/svg>">/g,'<div>$&</div>'))
  const [result]=await repeatFit(id,id)
  assert.deepEqual(result!.findings.map(f=>f.rule),['image-name-swap'])
  assert.equal(result!.delta!.added.count,1)
  const html=readFileSync(saveReport(loadCase(id),undefined,true),'utf8')
  assert.doesNotMatch(html,secret)
  assert.ok(!html.includes(entry.name))
  assert.match(html,/查看图片 A[\s\S]*查看图片 B/)
})

test('优先跟随图片，区分固定槽位、同名素材、隐藏引用、内嵌图和动态名称',async()=>{
  const {measureComparison}=await import('../src/measure.ts')
  const {collectImageNames,imageNameFindings,noteVariableImages}=await import('../src/image-names.ts')
  await withBrowser(async browser=>{
    const p=await browser.newPage()
    try {
      const read=async(html:string)=>{
        await p.setContent(html)
        const {m}=await measureComparison(p)
        const images=await collectImageNames(p,m,[])
        assert.doesNotMatch(JSON.stringify(images),secret)
        return images
      }
      const base=await read(source)
      const contents=source.match(/ alt="[\s\S]*?<\/svg>">/g)!
      const moved=source.replace(/ alt="[\s\S]*?<\/svg>">/g,()=>contents.pop()!)
      assert.deepEqual(imageNameFindings(base,await read(moved)),[])
      const dup=source.replace('</main>',source.match(/<img[\s\S]*?<\/svg>">/)![0]+'</main>')
      assert.deepEqual(imageNameFindings(await read(dup),await read(dup.replace(river,'__').replace(forest,river).replace('__',forest))).map(f=>f.rule),
        ['image-name-changed','image-name-changed'])
      const attr='alt="'+river+'"'
      const named=source.replace(attr,'aria-labelledby="label" alt=""').replace('</main>','<span hidden id="label">'+river+'</span></main>')
      assert.deepEqual(imageNameFindings(base,await read(named)),[])
      assert.equal(imageNameFindings(base,await read(named.replace(river,'privatevalue')))[0]!.rule,'image-name-changed')
      const svg='<svg width="64" height="64" role="img" aria-label="图"><circle cx="30" cy="30" r="24"/></svg>'
      const standalone='<div>'+svg+'</div><button>'+svg+'</button><a href="/">'+svg+'</a>'
      assert.equal((await read(standalone)).length,1)
      assert.equal(imageNameFindings(await read(standalone),await read(standalone.replace('<div>','<div aria-hidden="true">')))[0]!.rule,'image-name-lost')
      noteVariableImages(base,await read(source.replace(river,'privatevalue')))
      const change=imageNameFindings(base,await read(source.replace(attr,'alt=""')))
      assert.deepEqual(change.map(f=>f.rule),['image-name-uncertain'])
      const unknown=base.map(i=>({...i,name:null}))
      assert.ok(imageNameFindings(unknown,unknown).every(f=>f.rule==='image-name-uncertain'))
      assert.equal(imageNameFindings(unknown,unknown).length,2)
      assert.deepEqual(imageNameFindings(undefined,base),[])
    } finally {await p.context().close()}
  })
})
