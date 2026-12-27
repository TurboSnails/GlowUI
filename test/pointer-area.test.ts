import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { spawnSync } from 'node:child_process'
import { openStatic, withBrowser } from '../src/browser.ts'
import { pointerBlocks, pointerFindings } from '../src/pointer.ts'

const sample=readFileSync(new URL('./fixtures/shipping-area.html',import.meta.url),'utf8')
const normal=sample.replace('pointer-events:none','pointer-events:auto')

test('看得见整个按钮，只有小箭头能点。即使像素和键盘路径没变也能按宽度定位', async t=>{
  const dir=mkdtempSync(join(tmpdir(),'glowui-area-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const a=join(dir,'a.html'),b=join(dir,'b.html'),out=join(dir,'report.html')
  writeFileSync(a,normal)
  writeFileSync(b,sample)
  const run=spawnSync(process.execPath,['src/cli.ts','check',a,b,'--size','390x844,480x844','--json','--visual',out],{encoding:'utf8'})
  assert.equal(run.status,3,run.stderr+run.stdout)
  const [narrow,wide]=JSON.parse(run.stdout).results
  assert.equal(wide.verdict,'pass')
  assert.equal(narrow.visual.pixels,0)
  assert.equal(narrow.keyboard.rows[0].after.step,1)
  assert.deepEqual(narrow.findings.map((f:any)=>f.rule),['pointer-small-area'])
  const [risk]=narrow.findings
  assert.match(risk.message,/152×48.*12×10.*中心/)
  assert.deepEqual(risk.locations.map((l:any)=>l.pointer),['surface','hit'])
  assert.equal(Math.round(risk.locations[1].box.w*3.9),12)
  assert.equal(Math.round(risk.locations[1].box.h*8.44),10)
  assert.doesNotMatch(run.stdout,/确认打印|北仓|base64/)
  const html=readFileSync(out,'utf8')
  assert.match(html,/查看控件范围/)
  assert.match(html,/查看命中区域/)
  await withBrowser(async browser=>{
    const page=await browser.newPage({offline:true,javaScriptEnabled:false,viewport:{width:360,height:800}})
    page.setDefaultTimeout(5000)
    try {
      await page.goto(pathToFileURL(out).href)
      const active=page.locator('.vd-batch section:visible')
      for(const label of ['查看控件范围','查看命中区域']) await active.getByText(label,{exact:true}).click()
      const views=active.locator('.vd-findings svg:visible')
      assert.equal(await views.count(),2)
      assert.equal(await views.first().getAttribute('viewBox'),await views.last().getAttribute('viewBox'))
      assert.equal(Number(await active.locator('.vd-hit rect').getAttribute('width')).toFixed(1),'12.0')
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),360)
    } finally {await page.context().close()}
  })
})

test('四个方向分别只留 7 像素可点，能和完全覆盖、24 像素留边、正常按钮区分',async()=>{
  await withBrowser(async browser=>{
    const {page}=await openStatic(browser,`<style>
      body{margin:0}section{position:relative;width:160px;height:56px;margin:20px}
      button{display:block;width:100%;height:100%;border:none;padding:0}
      section::after{content:"";position:absolute;inset:0}
    </style>`+['right:7px','left:7px','top:7px','bottom:7px','right:24px','bottom:24px','','display:none']
      .map((rule,i)=>`<section><button>保存</button></section><style>section:nth-of-type(${i+1})::after{${rule}}</style>`).join(''),
    {width:390,height:844},2)
    try {
      const blocks=await pointerBlocks(page)
      const issues=pointerFindings(blocks)
      assert.deepEqual(issues.map(f=>f.rule),[...Array(4).fill('pointer-small-area'),'pointer-blocked'])
      const boxes=issues.slice(0,4).map(f=>f.locations![1]!.box!)
      assert.deepEqual(boxes.map(r=>[Math.round(r.w*3.9),Math.round(r.h*8.44)]),[[7,56],[7,56],[160,7],[160,7]])
      assert.deepEqual(boxes.map(r=>[Math.round(r.x*3.9),Math.round(r.y*8.44)]),[[173,20],[20,96],[20,172],[20,297]])
      assert.deepEqual(pointerFindings(blocks,blocks),[])
    } finally {await page.context().close()}
  })
})

test('小目标的中心命中与实际范围分开记录，排除正常子元素、关联标签、伪元素和视口裁切',async()=>{
  await withBrowser(async browser=>{
    const {page}=await openStatic(browser,`<style>
      body{margin:0}
      button{width:152px;height:48px;pointer-events:none;position:relative;display:block;border:none;margin:0}
      i{position:absolute;left:71px;top:19px;width:10px;height:10px;pointer-events:auto}
      .reset i{left:0;top:0;width:24px;height:24px}
      .pseudo:before{content:"";position:absolute;inset:0;pointer-events:auto}
      .clip{overflow:hidden;height:34px}
    </style>
    <button id="private"><i></i></button>
    <button class="reset"><i></i></button>
    <button class="pseudo"><i></i></button>
    <button id="alt"><i></i></button><label for="alt">保存</label>
    <button style="margin-left:-30px"><i></i></button>
    <div class="clip"><button><i></i></button></div>
    <button disabled><i></i></button>
    <button><i style="left:0;top:0"></i><i style="left:110px;top:28px"></i></button>`,{width:390,height:844})
    try {
      const result=pointerFindings(await pointerBlocks(page))
      assert.equal(result.length,1)
      assert.deepEqual(result[0]!.hitArea,{kind:'child',center:true,target:{width:152,height:48},hit:{width:10,height:10}})
      assert.doesNotMatch(JSON.stringify(result),/private|保存/)
    } finally {await page.context().close()}
  })
})

test('不同截图倍率、四种遮挡方向、网格的亚像素偏移下逐像素核对 0 到 30 像素留边',async()=>{
  const cases=Array.from({length:31},(_,n)=>['left','top','right','bottom'].map(edge=>({edge,n}))).flat()
  const html=`<style>
    body{display:grid;grid-template-columns:repeat(4,1fr);gap:1.25px}
    div{width:154px;height:48px;position:relative;margin:6px}
    button{width:100%;height:100%;border:none}aside{position:absolute;inset:0;opacity:0}
  </style>`+cases.map(({edge,n})=>`<div><button>操作</button><aside style="${edge}:${n}px"></aside></div>`).join('')
  await withBrowser(async browser=>{
    for(const scale of [1,2]){
      const {page}=await openStatic(browser,html,{width:800,height:2100},scale)
      try {
        const blocks=await pointerBlocks(page)
        const byPath=new Map(pointerFindings(blocks).map(f=>[f.locations![0]!.path,f]))
        for(const [i,{edge,n}] of cases.entries()){
          const result=byPath.get(`body > div:nth-of-type(${i+1}) > button`)
          const note=`${edge} ${n}px @${scale}x`
          if (n===0) assert.equal(result?.rule,'pointer-blocked',note)
          else if (n>=24) assert.equal(result,undefined,note)
          else {
            assert.equal(result?.rule,'pointer-small-area',note)
            const hit=result!.hitArea!.hit
            assert.equal(edge==='left'||edge==='right'?hit.width:hit.height,n,note)
          }
        }
        assert.deepEqual(pointerFindings(blocks,blocks),[])
      } finally {await page.context().close()}
    }
  })
})
