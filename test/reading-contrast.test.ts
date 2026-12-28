import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { withBrowser } from '../src/browser.ts'
import { measure } from '../src/measure.ts'
import { colorMath } from '../src/color-math.ts'
import { readingContrast, sharedText, suggestText } from '../src/reading-contrast.ts'

test('试色按最终 RGB 验证普通文字和大字号的不同门槛',()=>{
  assert.equal(suggestText('#999999','#ffffff',4.5)?.text,'#767676')
  assert.equal(suggestText('#999999','#ffffff',3)?.text,'#949494')
  assert.equal(suggestText('#657c76','#142c27',4.5)?.text,'#7f928d')
  assert.ok(suggestText('#657c76','#142c27',4.5)!.ratio>4.5)
  assert.equal(suggestText('#999999','#ffffff',22),undefined)
})

test('原字号对比度保留颜色、门槛和位置，同色与渐变仅提示核对，禁用和隐藏文字跳过',async()=>{
  await withBrowser(async browser=>{
    const page=await browser.newPage({viewport:{width:390,height:844}})
    try {
      await page.setContent(`<!doctype html><html lang="zh"><title>预约</title>
        <style>body{color:#999;background:white}button,a{color:white}button{background:white}</style>
        <main><h1>大标题</h1><p id="private-id">private-title</p><button disabled>隐藏操作</button>
        <a href="#private">同色链接</a><div style="background:linear-gradient(red,blue)">渐变</div>
        <p hidden>隐藏内容</p><p style="position:absolute;top:1600px;color:#777">折叠以下</p></main></html>`)
      const {findings:results}=await readingContrast(page,await measure(page,true))
      assert.doesNotMatch(JSON.stringify(results),/private|隐藏|同色链接|折叠以下|大标题/)
      const low=results.filter(f=>f.rule==='axe-color-contrast')
      assert.deepEqual(low.map(f=>f.colorSample?.minimum),[3,4.5,4.5])
      assert.deepEqual(low.map(f=>!!f.locations?.[0].box),[true,true,false])
      assert.equal(low[2].colorSample?.ratio,4.47)
      const manual=results.filter(f=>f.rule==='contrast-review')
      assert.equal(manual.length,2)
      assert.ok(manual.every(f=>!f.colorSample))
      assert.ok(manual.some(f=>f.message.includes('渐变')))
      assert.ok(manual.some(f=>f.message.includes('1:1')))
    } finally {await page.close()}
  })
})

test('仅深色原字号有问题也要提醒，离线定位复用原图，应用建议色重测两种配色', async t=>{
  const home=mkdtempSync(join(tmpdir(),'glowui-color-'))
  t.after(()=>rmSync(home,{recursive:true,force:true}))
  const cli=(...args:string[])=>spawnSync(process.execPath,['src/cli.ts',...args],{encoding:'utf8',env:{...process.env,GLOWUI_HOME:home}})
  const setup=(id:string,file:string)=>assert.equal(cli('new',id,'--html',file,'--size','390x844','--scale','1').status,0)
  const sample='test/fixtures/ticket-contrast.html'
  setup('ticket',sample)
  const result=cli('reading','ticket','--both-schemes','--json')
  assert.equal(result.status,3,result.stderr)
  assert.doesNotMatch(result.stdout,/private-time|两点至四点/)
  const [light,dark]=JSON.parse(result.stdout).results
  assert.equal(light.contrast.findings.length,0)
  assert.ok([light,dark].every(r=>r.tests.every((t:any)=>!t.findings.length)))
  const [problem]=dark.contrast.findings
  assert.equal(problem.locations[0].path,'body > main > p:nth-of-type(2) > time')
  assert.equal(problem.colorSample.ratio,3.31)
  const output=cli('report','ticket','--readings','--images')
  assert.equal(output.status,0,output.stderr)
  await withBrowser(async b=>{
    const tab=await b.newPage({offline:true,javaScriptEnabled:false,viewport:{width:320,height:740}})
    try {
      await tab.goto(pathToFileURL(output.stdout.trim()).href)
      assert.equal(await tab.locator('img').count(),6)
      const row=tab.locator('section').filter({hasText:'原字号对比度'})
      assert.match(await row.innerText(),/深色/)
      assert.match(await row.innerText(),/#7f928d/)
      await row.locator('.location').press('Enter')
      assert.equal(await tab.locator('figure:has(:target) figcaption').innerText(),'原字号')
      assert.equal(await tab.evaluate(()=>document.documentElement.scrollWidth),320)
    } finally {await tab.close()}
  })
  const fixed=join(home,'fixed.html')
  writeFileSync(fixed,readFileSync(sample,'utf8').replace(problem.colorSample.text,problem.colorSample.suggestion.text))
  setup('fixed',fixed)
  const next=cli('reading','fixed','--both-schemes')
  assert.equal(next.status,0,next.stdout+next.stderr)
  assert.equal(next.stdout.match(/原字号对比度  未检出提示/g)?.length,2)
})

test('跨背景试色用未舍入的对比度验证候选色，只在亮度区间没有交集时判断冲突',()=>{
  const white={background:'#ffffff',minimum:4.5}
  const pair=(background:string,minimum=4.5)=>sharedText('#888888',[white,{background,minimum}])
  assert.ok(pair('#202020').incompatible)
  assert.equal(pair('#202020',3).common,'#767676')
  assert.equal(pair('#000000').common,'#767676')
  assert.equal(pair('#cccccc').common,'#565656')
  const math=colorMath()
  const gray=(v:number)=>'#'+v.toString(16).padStart(2,'0').repeat(3)
  const candidates=Array.from({length:256},(_,v)=>gray(v))
  for(const bg of candidates) {
    const {common,incompatible}=pair(bg)
    const valid=(c:string)=>math.measure(c,white.background)>=4.5 && math.measure(c,bg)>=4.5
    if(common) assert.ok(!incompatible && valid(common),bg)
    if(candidates.some(valid)) assert.ok(common,bg)
  }
})

test('同色文字合并重复背景，区分字号，过滤透明文字，截断时保留改色会引入的问题',async()=>{
  await withBrowser(async browser=>{
    const page=await browser.newPage({viewport:{width:390,height:844}})
    try {
      const many=Array.from({length:26},(_,i)=>'<div style="background:rgb('+i+',0,0)">private-row</div>').join('')
      await page.setContent(`<!doctype html><html lang="zh"><title>测试</title>
        <style>body{color:#888;background:white;font-size:16px}div{background:#202020}</style>
        <main><div id="private-id">private-title</div><div>重复位置</div><h1>大标题</h1>
        <p>正文</p><p style="color:rgba(255,255,255,.533333);background:black">透明文字</p>
        ${many}</main></html>`)
      const {findings:results}=await readingContrast(page,await measure(page,true))
      assert.doesNotMatch(JSON.stringify(results),/private|大标题|透明文字/)
      const [issue]=results
      const shared=issue.colorSample!.shared!
      assert.equal(shared.total,29)
      assert.equal(shared.uses.length,24)
      assert.ok(shared.incompatible)
      assert.deepEqual(shared.uses.slice(0,2).map(u=>u.background),['#ffffff','#202020'])
      assert.equal(shared.uses.filter(u=>u.background==='#202020').length,1)
      assert.ok(shared.uses.some(u=>u.background==='#ffffff' && u.minimum===3))
      assert.match(issue.message,/从 4.59:1 变为 3.58:1/)
      assert.match(issue.message,/29 组中的 24 组/)
    } finally {await page.close()}
  })
})

test('指定色复查只回传选中位置，原位置移除或文字透明时不猜测实测颜色',async()=>{
  await withBrowser(async browser=>{
    const page=await browser.newPage({viewport:{width:390,height:844}})
    const path='body > main > p'
    const check=async(html:string)=>{
      await page.setContent(`<!doctype html><html lang="zh"><title>实测颜色</title>
        <main style="color:#345b77;background:white"><h1>其他同色文字</h1>${html}</main></html>`)
      return readingContrast(page,await measure(page,true),[path])
    }
    try {
      const pass=await check('<p id="private-id">private-text</p>')
      assert.equal(pass.findings.length,0)
      assert.equal(pass.observed?.length,1)
      assert.equal(pass.observed?.[0].text,'#345b77')
      assert.doesNotMatch(JSON.stringify(pass),/private|其他同色文字/)
      assert.deepEqual((await check('<p style="color:rgba(0,0,0,.9)">已改为透明</p>')).observed,[])
      assert.deepEqual((await check('<div>移到别处</div>')).observed,[])
      const fail=await check('<p style="background:#456780">背景变化</p>')
      assert.equal(fail.findings[0].rule,'axe-color-contrast')
      assert.equal(fail.observed?.[0].text,'#345b77')
      assert.equal(fail.observed?.[0].background,'#456780')
    } finally {await page.close()}
  })
})
