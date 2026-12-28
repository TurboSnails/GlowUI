import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { PNG } from 'pngjs'
import { withBrowser } from '../src/browser.ts'

const sample=(edge:number)=>`<!doctype html><html lang="zh"><title>发货</title>
<style>body{margin:16px}main{max-width:500px}a{display:block;padding:16px;color:#fff;background:#184b37}
@media(max-width:${edge}px){a{display:none}}</style><main><h1>出库清单</h1>
<input aria-label="备注" value="private-note"><a href="/private-path">打印面单</a></main></html>`
const cli=(...args:string[])=>spawnSync(process.execPath,['src/cli.ts','check',...args],{encoding:'utf8'})
function files(){
  const dir=mkdtempSync(join(tmpdir(),'glowui-sizes-'))
  const a=join(dir,'a.html'),b=join(dir,'b.html'),out=join(dir,'results.html')
  writeFileSync(a,sample(639))
  writeFileSync(b,sample(767))
  return {a,b,out,clean:()=>rmSync(dir,{recursive:true,force:true})}
}

test('多尺寸 HTML 对照合并结论，只在中间宽度消失的操作优先定位，单份报告可断网切换',async t=>{
  const {a,b,out,clean}=files()
  t.after(clean)
  const result=cli(a,b,'--size','390x844,640x900,1280x800,390x844','--visual',out,'--json')
  assert.equal(result.status,2,result.stderr)
  assert.doesNotMatch(result.stdout,/base64|private-/)
  const data=JSON.parse(result.stdout)
  assert.equal(data.verdict,'fail')
  assert.deepEqual(data.results.map((r:any)=>[r.size,r.verdict]),[['390x844','pass'],['640x900','fail'],['1280x800','pass']])
  assert.equal(data.visual.path,out)
  assert.equal(data.results[0].visual.covered.before,1)
  assert.equal(data.results[1].keyboard.rows.length,2)
  assert.ok(data.results[1].findings.some((f:any)=>f.rule==='link-changed'))
  const content=readFileSync(out,'utf8')
  assert.doesNotMatch(content,/private-|<script/i)
  assert.equal((content.match(/<image id=/g)??[]).length,6)
  await withBrowser(async browser=>{
    const page=await browser.newPage({offline:true,javaScriptEnabled:false,viewport:{width:340,height:780}})
    page.setDefaultTimeout(5000)
    try{
      await page.goto(pathToFileURL(out).href)
      const visible=page.locator('.fileView:visible')
      assert.equal(await visible.count(),1)
      assert.match(await visible.innerText(),/640×900/)
      const choice=page.getByRole('radio',{name:/640×900.*不通过/})
      assert.equal(await choice.isChecked(),true)
      await visible.getByText('并排',{exact:true}).first().click()
      await choice.focus()
      await page.keyboard.press('ArrowRight')
      assert.match(await visible.innerText(),/1280×800/)
      assert.equal(await visible.locator('.vd-modes input:checked').inputValue(),'0')
      await page.keyboard.press('ArrowLeft')
      assert.equal(await visible.locator('.vd-modes input:checked').inputValue(),'3')
      const active=page.locator('.vd-batch section:visible')
      await active.getByRole('link',{name:/查看检查提示/}).click()
      assert.equal(await active.locator(':target').innerText(),'检查提示')
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),340)
      await page.emulateMedia({media:'print'})
      assert.equal(await visible.count(),3)
      assert.ok(await page.locator('.vd-batch section').evaluateAll(sections=>sections.every(section=>
        [...section.querySelectorAll('use')].every(use=>section.querySelector(use.getAttribute('href')!)))))
      assert.equal(await page.evaluate(()=>{const ids=[...document.querySelectorAll('[id]')].map(e=>e.id);return ids.length===new Set(ids).size}),true)
    } finally{await page.close()}
  })
})

test('比较两份文件的布局切换点，合并改前和改后条件，再对相邻像素各查一次', t=>{
  const {a,b,clean}=files()
  t.after(clean)
  const result=cli(a,b,'--size','640x900','--breakpoints','--tabs','0','--json')
  assert.equal(result.status,2,result.stderr)
  const data=JSON.parse(result.stdout)
  assert.match(data.note,/2 个布局切换点/)
  assert.deepEqual(data.results.map((r:any)=>r.size).sort(),['320x900','639x900','640x900','767x900','768x900'])
  assert.deepEqual(data.results.filter((r:any)=>r.verdict==='fail').map((r:any)=>r.size).sort(),['640x900','767x900'])
  assert.ok(data.results.every((r:any)=>!r.keyboard && !r.visual))
})

test('只在改后使用容器查询时也能查出临界宽度的溢出，并按宽度输出文字结论', t=>{
  const {a,b,clean}=files()
  t.after(clean)
  const html=readFileSync('test/fixtures/container-orders.html','utf8')
  writeFileSync(a,html.replaceAll('@container orders','@media').replaceAll('519px','638px').replace('min-width: 638px','min-width: 639px'))
  writeFileSync(b,html)
  const result=cli(a,b,'--size','390x844','--breakpoints','--tabs','0')
  assert.equal(result.status,2,result.stderr+result.stdout)
  assert.match(result.stdout,/容器.*638–639、639–640/)
  assert.match(result.stdout,/按问题查看（实测尺寸）[\s\S]*横向溢出  ✗ 639x900/)
  assert.match(result.stdout,/639x900  不通过[\s\S]*横向溢出/)
  assert.match(result.stdout,/640x900  通过/)
})

test('尺寸选项不适用或超过图像预算时不留下半份报告',t=>{
  const {a,b,out,clean}=files()
  t.after(clean)
  const png='test/fixtures/roborazzi/base.png'
  for(const result of [
    cli(png,png,'--breakpoints','--visual',out),
    cli(a,b,'--size','390x844,0x100','--visual',out),
    cli(a,b,'--size','4096x4096,4096x4097','--visual',out),
  ]) assert.equal(result.status,1,result.stderr)
  assert.throws(()=>readFileSync(out),{code:'ENOENT'})
})

test('多尺寸未生成对照图时拒绝显示字段原文',t=>{
  const {a,b,clean}=files()
  t.after(clean)
  const result=cli(a,b,'--size','390x844,640x900','--show-fields')
  assert.equal(result.status,1,result.stdout)
  assert.match(result.stderr,/--show-fields.*带图/)
})

test('仅宽屏需要人看时退出码为 3，报告先定位宽屏',t=>{
  const {a,b,out,clean}=files()
  t.after(clean)
  const html='<!doctype html><html lang="zh"><title>订单</title><style>button{width:48px;height:48px}@media(max-width:639px){button{display:none}}</style><main><h1>订单</h1><button aria-label="操作"></button></main></html>'
  writeFileSync(a,html)
  writeFileSync(b,html.replace(' aria-label="操作"',''))
  const result=cli(a,b,'--size','390x844,820x1180','--visual',out,'--json')
  assert.equal(result.status,3,result.stderr+result.stdout)
  const data=JSON.parse(result.stdout)
  assert.equal(data.verdict,'manual')
  assert.deepEqual(data.results.map((r:any)=>r.verdict),['pass','manual'])
  assert.match(readFileSync(out,'utf8'),/name="viewport" value="1" checked><span>820×1180<b>需要人看/)
})

test('按问题列出离散的实测尺寸，同宽不同高度各自保留，报告不复制图片和原文',async t=>{
  const {a,b,out,clean}=files()
  t.after(clean)
  const base=sample(0)
  writeFileSync(a,base)
  writeFileSync(b,base.replace('</style>','@media(max-height:700px),(min-width:960px){a{display:none}}</style>'))
  const result=cli(a,b,'--size','960x900,390x844,390x600,820x900','--tabs','0','--json','--visual',out)
  assert.equal(result.status,2,result.stderr)
  const data=JSON.parse(result.stdout)
  assert.deepEqual(data.results.map((r:any)=>r.size),['960x900','390x844','390x600','820x900'])
  assert.ok(Array.isArray(data.groups))
  const links=data.groups.find((g:any)=>g.rule==='link-changed')
  assert.deepEqual(links.matches.map((m:any)=>m.size),['390x600','960x900'])
  assert.doesNotMatch(JSON.stringify(data.groups),/private-|打印面单|message|path|base64/)
  for (const g of data.groups) for (const m of g.matches) {
    const row=data.results.find((r:any)=>r.size===m.size)
    assert.deepEqual(m.indexes,row.findings.flatMap((f:any,i:number)=>f.rule===g.rule?[i]:[]))
  }
  const html=readFileSync(out,'utf8')
  assert.equal((html.match(/<image id=/g)??[]).length,8)
  assert.doesNotMatch(html,/private-|<script/i)
  await withBrowser(async browser=>{
    const page=await browser.newPage({offline:true,javaScriptEnabled:false,viewport:{width:320,height:780},colorScheme:'dark'})
    page.setDefaultTimeout(5000)
    try{
      await page.goto(pathToFileURL(out).href)
      const group=page.locator('.issue-index')
      await group.locator(':scope > summary').press('Enter')
      const row=group.locator('.issue-row').filter({hasText:'链接变化'})
      const session=await page.context().newCDPSession(page)
      for (const width of [1024,320]) {
        await page.setViewportSize({width,height:780})
        const {nodes}=await session.send('Accessibility.getFullAXTree')
        const disclosure=nodes.find(x=>x.role?.value==='DisclosureTriangle' && x.name?.value?.startsWith('链接变化'))
        assert.match(disclosure?.name?.value,/链接变化\s+2 个尺寸\s+390×600、960×900.*不通过/)
      }
      await row.locator(':scope > summary').press('Space')
      assert.deepEqual(await row.locator('.issue-size').allTextContents(),['390×600','960×900'])
      assert.deepEqual(await row.locator('.issue-track i').evaluateAll(c=>c.map(n=>n.className)),['fail','','','fail'])
      const entry=row.locator('.issue-sample').last()
      await entry.locator('summary').first().press('Enter')
      const shot=entry.locator('details[open] svg')
      assert.equal(await shot.locator('use').getAttribute('href'),'#s3-vd-before')
      const crop=await shot.getAttribute('viewBox')
      const original=await page.locator('#s3-vd-before').getAttribute('href')
      assert.ok(crop && original?.startsWith('data:image/png;base64,'))
      assert.ok(await shot.isVisible())
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),320)
      assert.ok(await page.getByRole('radio',{name:/390×600.*不通过/}).isChecked())
      // SVG 边界落在小数像素时，截图最外侧可能包含相邻 summary 的焦点框。
      const inside=async()=>{
        const image=PNG.sync.read(await shot.screenshot())
        const inner=new PNG({width:image.width-2,height:image.height-2})
        PNG.bitblt(image,inner,1,1,inner.width,inner.height,0,0)
        const center=(Math.floor(inner.height/2)*inner.width+Math.floor(inner.width/2))*4
        assert.equal(inner.data.readUInt32BE(center),0x184b37ff,'应实际显示改前链接的绿色背景')
        return inner.data
      }
      const first=await inside()
      await page.getByRole('radio',{name:/960×900.*不通过/}).press('Space')
      assert.ok(await page.getByRole('radio',{name:/960×900.*不通过/}).isChecked())
      assert.equal(await shot.locator('use').getAttribute('href'),'#s3-vd-before')
      assert.equal(await shot.getAttribute('viewBox'),crop)
      assert.equal(await page.locator('#s3-vd-before').getAttribute('href'),original)
      assert.ok(first.equals(await inside()),'未选尺寸和当前尺寸的同一局部截图应一致')
    } finally {await page.context().close()}
  })
})

test('跨尺寸汇总按规则和完整尺寸计数，优先展示失败项并保留每条提示的索引',async()=>{
  const {groupFindings}=await import('../src/comparison-issues.ts')
  const warn={level:'warn' as const,rule:'out-of-scope',message:'private-content'}
  const fail={...warn,level:'fail' as const}
  const other={...warn,rule:'text-wrap'}
  const rows=[
    {size:'900x900',findings:[warn,other,warn,fail]},
    {size:'320x800',findings:[other]},
    {size:'390x844',findings:[other,warn]},
    {size:'390x600',findings:[{...fail,rule:'overflow-x'}]},
  ]
  const groups=groupFindings(rows)
  assert.deepEqual(groups.map(g=>g.rule),['out-of-scope','overflow-x','text-wrap'])
  assert.deepEqual(groups[0]!.matches,[{size:'390x844',level:'warn',indexes:[1]},{size:'900x900',level:'fail',indexes:[0,2,3]}])
  assert.deepEqual(rows.map(r=>r.size),['900x900','320x800','390x844','390x600'])
  assert.doesNotMatch(JSON.stringify(groups),/private-content/)
  assert.deepEqual(groupFindings([{size:'320x800',findings:[]}]),[])
})

test('深色偏好驱动 HTML 截图、键盘和容器断点，复查不因省略 --dark 漏掉支付入口',t=>{
  const {a,b,out,clean}=files()
  t.after(clean)
  const html=readFileSync('test/fixtures/night-checkout.html','utf8')
  writeFileSync(a,html.replace('display: none','display: block'))
  writeFileSync(b,html)
  const args=[a,b,'--size','390x680','--json']
  const light=cli(...args)
  assert.equal(light.status,0,light.stderr)
  const dark=cli(...args,'--dark','--visual',out)
  assert.equal(dark.status,2,dark.stderr)
  const one=JSON.parse(dark.stdout)
  assert.equal(one.colorScheme,'dark')
  assert.ok(one.findings.some((f:any)=>f.rule==='link-changed'))
  assert.equal(one.keyboard.rows[0].after,undefined)
  assert.ok(one.visual.pixels>0)
  assert.match(readFileSync(out,'utf8'),/HTML 文件对照 · 深色/)
  const batch=cli(...args,'--dark','--breakpoints','--tabs','0')
  assert.equal(batch.status,2,batch.stderr)
  const data=JSON.parse(batch.stdout)
  assert.equal(data.colorScheme,'dark')
  assert.equal(data.recheck.colorScheme,'dark')
  assert.ok(data.results.some((r:any)=>r.size==='408x900' && r.verdict==='fail'))
  assert.ok(data.results.some((r:any)=>r.size==='409x900' && r.verdict==='pass'))
  const log=out+'.json'
  writeFileSync(log,batch.stdout)
  const next=cli(a,b,'--against',log,'--json')
  assert.equal(next.status,2,next.stderr)
  const {delta}=JSON.parse(next.stdout)
  assert.ok(delta.kept.some((h:any)=>h.rule==='link-changed'))
  assert.deepEqual(delta.absent,[])
  const png='test/fixtures/roborazzi/base.png'
  assert.match(cli(png,png,'--dark').stderr,/--dark.*HTML/)
})

test('两种配色在相同断点成对实测，离线报告按配色定位，复查区分同一链接换到另一种配色',async t=>{
  const {a,b,out,clean}=files()
  t.after(clean)
  const html=readFileSync('test/fixtures/night-checkout.html','utf8')
  writeFileSync(a,html.replace('display: none','display: block'))
  writeFileSync(b,html)
  const first=cli(a,b,'--both-schemes','--size','390x844','--breakpoints','--tabs','0','--visual',out,'--json')
  assert.equal(first.status,2,first.stderr)
  const data=JSON.parse(first.stdout)
  assert.equal(data.colorScheme,'both')
  const widths=['390x844','320x900','408x900','409x900']
  assert.deepEqual(data.results.map((r:any)=>[r.size,r.colorScheme,r.verdict]),
    widths.flatMap(w=>[[w,'light','pass'],[w,'dark',w==='409x900'?'pass':'fail']]))
  assert.deepEqual(data.groups.find((g:any)=>g.rule==='link-changed').matches.map((m:any)=>[m.size,m.colorScheme]),
    [['320x900','dark'],['390x844','dark'],['408x900','dark']])
  assert.equal(data.recheck.version,3)
  assert.doesNotMatch(first.stdout,/base64/)
  await withBrowser(async browser=>{
    const page=await browser.newPage({offline:true,javaScriptEnabled:false,viewport:{width:320,height:760}})
    page.setDefaultTimeout(5000)
    try {
      await page.goto(pathToFileURL(out).href)
      const active=page.locator('.vd-batch section:visible h2').first()
      assert.match(await active.innerText(),/320×900.*深色.*不通过/)
      await page.getByRole('radio',{name:/320×900.*深色.*不通过/}).press('ArrowLeft')
      assert.match(await active.innerText(),/320×900.*浅色.*通过/)
      await page.locator('.issue-index>summary').click()
      const row=page.locator('.issue-row').filter({hasText:'链接变化'})
      await row.locator(':scope > summary').click()
      assert.deepEqual(await row.locator('.issue-size').allTextContents(),['320×900 深色','390×844 深色','408×900 深色'])
      assert.equal(await row.locator('use').first().getAttribute('href'),'#s1-vd-before')
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),320)
      await page.emulateMedia({media:'print'})
      assert.equal(await page.locator('.fileView:visible').count(),8)
    }finally {await page.context().close()}
  })
  const log=out+'.json'
  writeFileSync(log,first.stdout)
  writeFileSync(b,html.replace('display: none','display: block').replace('</style>',
    '@media(prefers-color-scheme:light){@container receipt (max-width:360px){a{display:none}}}</style>'))
  const next=cli(a,b,'--against',log,'--json')
  assert.equal(next.status,2,next.stderr)
  const {delta}=JSON.parse(next.stdout)
  assert.equal(delta.matched,4)
  assert.deepEqual(delta.kept,[])
  for (const [list,scheme] of [[delta.added,'light'],[delta.absent,'dark']])
    assert.deepEqual(list.filter((h:any)=>h.rule==='link-changed').map((h:any)=>h.colorScheme),Array(3).fill(scheme))
  assert.match(cli(a,b,'--against',log,'--dark').stderr,/配色/)
  data.recheck.rows.pop()
  writeFileSync(log,JSON.stringify(data))
  assert.match(cli(a,b,'--against',log).stderr,/复查记录/)
})

test('同时检查两种配色时合计像素预算，拒绝互斥参数和固定截图',t=>{
  const {a,b,out,clean}=files()
  t.after(clean)
  assert.match(cli(a,b,'--both-schemes','--size','4096x4096','--visual',out).stderr,/3200 万像素/)
  assert.match(cli(a,b,'--both-schemes','--dark').stderr,/--both-schemes.*--dark/)
  const png='test/fixtures/roborazzi/base.png'
  assert.match(cli(png,png,'--both-schemes').stderr,/HTML/)
  assert.throws(()=>readFileSync(out),{code:'ENOENT'})
})
