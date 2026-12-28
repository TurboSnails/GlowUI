import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync,readFileSync,rmSync,writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { spawnSync } from 'node:child_process'
import { PNG } from 'pngjs'
import { withBrowser } from '../src/browser.ts'
import type { ComparisonSet } from '../src/scene.ts'

const cli=(...args:string[])=>spawnSync(process.execPath,['src/cli.ts','check',...args],{encoding:'utf8'})
const sample=(edge:number)=>`<!doctype html><html lang="zh"><title>内部单号</title>
<style>body{margin:16px}main{max-width:500px}a{display:block;padding:16px;color:white;background:#184b37}
@media(prefers-color-scheme:dark) and (max-width:${edge}px){a{display:none}}</style>
<main><h1>发货</h1><a id="secret" href="/secret-id">内部单号 @private [确认](https://example.org)</a></main></html>`
const sensitive=/内部单号|private|secret|https?:|@|确认\]|data:|[a-f\d]{50}|\.html|body|<img|<script|#345|\[x\]/i

test('多尺寸清单只输出受影响的配色和安全复查步骤。离线下载与 CLI 相同，复查后保留未检出统计',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'glow-checklist-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const a=join(dir,'secret.html'),b=join(dir,'b.html'),md=join(dir,'result.md'),report=join(dir,'report.html')
  writeFileSync(a,sample(639))
  writeFileSync(b,sample(767))
  const result=cli(a,b,'--size','820x900,640x900','--both-schemes','--tabs','0','--visual',report,'--embed-recheck','--json','--markdown',md)
  assert.equal(result.status,2,result.stderr)
  assert.equal(JSON.parse(result.stdout).verdict,'fail')
  const text=readFileSync(md,'utf8')
  assert.match(text,/GlowUI.*不通过/)
  assert.match(text,/640×900、820×900.*浅色和深色.*跳过键盘/)
  assert.match(text,/^- \[ \] \*\*链接变化\*\*.*640×900 深色$/m)
  assert.match(text,/核对.*链接.*目标/)
  assert.doesNotMatch(text,/640×900 浅色|820×900 深色/)
  assert.doesNotMatch(text,sensitive)
  await withBrowser(async browser=>{
    const p=await browser.newPage({offline:true,javaScriptEnabled:false,viewport:{width:320,height:780}})
    try {
      await p.goto(pathToFileURL(report).href)
      const [download]=await Promise.all([p.waitForEvent('download'),p.getByRole('link',{name:'下载检查清单'}).press('Enter')])
      assert.equal(download.suggestedFilename(),'glowui-checklist.md')
      assert.equal(readFileSync(await download.path(),'utf8'),text)
      assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),320)
    } finally {await p.context().close()}
  })
  const fixed=cli(a,a,'--against',report,'--markdown','-')
  assert.equal(fixed.status,0,fixed.stderr)
  assert.match(fixed.stdout,/^## GlowUI.*通过/)
  assert.match(fixed.stdout,/本次未检出 [1-9].*\n[\s\S]*链接变化/)
  assert.doesNotMatch(fixed.stdout,/- \[ \]/)
  assert.doesNotMatch(fixed.stdout,sensitive)
})

test('截图清单沿用退出码，不伪造网页尺寸，不覆盖文件，标准输出和 JSON 互斥',t=>{
  const dir=mkdtempSync(join(tmpdir(),'glow-checklist-png-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const a=join(dir,'a.png'),b=join(dir,'b.png'),md=join(dir,'result.md')
  const png=new PNG({width:16,height:16})
  png.data.fill(255)
  writeFileSync(a,PNG.sync.write(png))
  png.data[0]=png.data[1]=png.data[2]=0
  writeFileSync(b,PNG.sync.write(png))
  const result=cli(a,b,'--markdown','-')
  assert.equal(result.status,3,result.stderr)
  assert.match(result.stdout,/^## GlowUI.*需人工确认/)
  assert.match(result.stdout,/- \[ \] \*\*截图像素变化/)
  assert.doesNotMatch(result.stdout,/375|812|键盘|浅色|深色/)
  assert.match(cli(a,b,'--markdown','-','--json').stderr,/--json/)
  assert.match(cli(a,b,'--markdown',a).stderr,/\.md/)
  writeFileSync(md,'原有内容')
  const retry=cli(a,b,'--markdown',md,'--visual',join(dir,'new.html'))
  assert.equal(retry.status,1)
  assert.match(retry.stderr,/已存在/)
  assert.equal(readFileSync(md,'utf8'),'原有内容')
  assert.throws(()=>readFileSync(join(dir,'new.html')))
})

test('同一规则混合级别、重复示例及同时新增和保留。清单不插入正文、选择器、导入的未知规则或提示文字',async()=>{
  const {comparisonChecklist}=await import('../src/comparison-checklist.ts')
  const size='390x844',rule='image-name-swap'
  const f={rule,level:'warn' as const,message:'@private <img src="secret">',testHint:'- [x] #345',locations:[{path:'body > #secret',box:{x:0,y:0,w:10,h:10}}]}
  const record:ComparisonSet={colorScheme:'light',verdict:'fail',results:[
    {size,verdict:'fail',findings:[{...f,rule:'details-empty'},f,f,{...f,rule:'overflow-x',level:'fail'}]},
    {size:'768x900',verdict:'manual',findings:[{...f,rule:'overflow-x'}]},
  ],recheck:{version:3,key:'secret',tabs:5,rows:[]},delta:{matched:2,added:[{size,rule,count:1}],kept:[{size,rule,count:2}],absent:[{size,rule:'private'}],extra:[]}}
  const text=comparisonChecklist(record)
  assert.doesNotMatch(text,sensitive)
  assert.equal(text.match(/^- \[ \]/gm)?.length,3)
  assert.ok(text.indexOf('图片说明互换')<text.indexOf('折叠正文缺失'))
  assert.match(text,/横向溢出.*390×844.*需确认.*768×900/)
  assert.match(text,/本次新增 1.*仍检出 2.*本次未检出 1/)
  assert.match(text,/图片说明互换.*390×844（有新增）/)
  assert.match(text,/改后.*左上/)
})
