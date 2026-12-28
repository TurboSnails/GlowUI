import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { compareSizes } from '../src/scene.ts'
import { verifiedRecord } from '../src/comparison-recheck.ts'

function sample(t:{after:(fn:()=>void)=>void},head:string) {
  const dir=mkdtempSync(join(tmpdir(),'glow-baseline-assets-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const html='<!doctype html><html lang="zh"><title>结算</title>'+head+
    '<main><h1>确认订单</h1><a href="/pay">确认支付</a></main></html>'
  for (const side of ['base','new']) {
    mkdirSync(join(dir,side,'css'),{recursive:true})
    writeFileSync(join(dir,side,'index.html'),html)
  }
  return {dir,html,a:join(dir,'base','index.html'),b:join(dir,'new','index.html')}
}

test('改前 HTML 不变但嵌套 CSS 被替换，命令行拒绝把问题报成消失，输出不带素材路径',t=>{
  const {dir,a,b}=sample(t,'<link rel="stylesheet" href="css/main.css">')
  const mobile=(side:string)=>join(dir,side,'css','私密订单.css')
  for (const side of ['base','new']) writeFileSync(join(dir,side,'css','main.css'),'@import "私密订单.css?order=hidden123";')
  writeFileSync(mobile('base'),'a{display:block}')
  writeFileSync(mobile('new'),'@media(max-width:510px){a{display:none}}')
  const cli=(...args:string[])=>spawnSync(process.execPath,['src/cli.ts','check',a,b,'--json',...args],{encoding:'utf8'})
  const first=cli('--size','390x844,820x980','--tabs','0')
  assert.equal(first.status,2,first.stderr)
  const log=join(dir,'first.json'), report=join(dir,'wrong.html')
  writeFileSync(log,first.stdout)
  writeFileSync(mobile('base'),readFileSync(mobile('new')))
  const next=cli('--against',log,'--visual',report)
  assert.equal(next.status,1,next.stderr)
  assert.match(next.stderr,/390.*844.*改前.*样式表.*重新比较/)
  assert.equal(next.stdout,'')
  assert.equal(existsSync(report),false)
  assert.doesNotMatch(first.stdout+next.stderr,/私密订单|hidden123|glow-baseline-assets/)
})

test('改前目录搬家和无关文件变化不影响复查，改后样式允许更新，摘要绑定内容且不能删改',async t=>{
  const {dir,a,b,html}=sample(t,'<link rel="stylesheet" href="css/theme.css">')
  const css='a{display:block}'
  writeFileSync(join(dir,'base','css','theme.css'),css)
  writeFileSync(join(dir,'new','css','theme.css'),'a{display:none}')
  const before=await compareSizes(a,b,[],['390x844'],{tabs:0,bothSchemes:true})
  const moved=join(dir,'moved')
  cpSync(join(dir,'base'),moved,{recursive:true})
  writeFileSync(join(moved,'css','unrelated.css'),'a{display:none}')
  writeFileSync(join(dir,'new','css','theme.css'),css)
  const after=await compareSizes(join(moved,'index.html'),b,[],[],{against:before.recheck,visual:true})
  assert.equal(after.verdict,'pass')
  assert.equal(after.delta!.absent.filter(h=>h.rule==='link-changed').length,2)
  const saved=JSON.parse(JSON.stringify(before.recheck))
  assert.match(saved.rows[0].assets.style,/^[0-9a-f]{64}$/)
  for (const assets of [undefined,null,{}, {style:'bad'}, {style:'1'.repeat(64)}, {other:'x'}]) {
    const bad=structuredClone(saved)
    bad.rows[0].assets=assets
    assert.throws(()=>verifiedRecord(bad,html,[]),/复查记录/)
  }
})

test('双配色检查按实测素材校验，深色专用图片换成同长度文件时只点明深色',async t=>{
  const {dir,a,b}=sample(t,'<style>@media(prefers-color-scheme:dark){main{background-image:url(secret.svg)}}</style>')
  const svg=(color:string)=>'<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><path fill="'+color+'" d="M0 0H10V10H0Z"/></svg>'
  for (const side of ['base','new']) writeFileSync(join(dir,side,'secret.svg'),svg('#eeeeee'))
  const before=await compareSizes(a,b,[],['390x720'],{tabs:0,bothSchemes:true})
  writeFileSync(join(dir,'base','secret.svg'),svg('#dddddd'))
  await assert.rejects(compareSizes(a,b,[],[],{against:before.recheck}),/深色.*改前.*图片/)
})

test('缺失的字体后来可读，或改前样式在同一批检查中途变化时，不能沿用不一致的基准',async t=>{
  const {dir,a,b}=sample(t,'<style>@font-face{font-family:abc;src:url(test.woff2)}body{font-family:abc}</style><link rel="stylesheet" href="css/a.css">')
  const css=join(dir,'base','css','a.css')
  writeFileSync(css,'main{display:block}')
  const before=await compareSizes(a,b,[],['390x844'],{tabs:0})
  writeFileSync(join(dir,'base','test.woff2'),'invalid font')
  await assert.rejects(compareSizes(a,b,[],[],{against:before.recheck}),/改前.*字体/)
  await assert.rejects(compareSizes(a,b,[],['390x844','820x980'],{tabs:0,progress(label){
    if (label.includes('2/2')) writeFileSync(css,'main{display:flex}')
  }}),/比较期间.*改前.*样式表/)
})

test('默认单尺寸 HTML JSON 可直接复查，原有顶层结果和截图路径保留，旧的无素材摘要不会被误用',async t=>{
  const {dir,a,b,html}=sample(t,'<link rel="stylesheet" href="css/base.css">')
  const css=(side:string)=>join(dir,side,'css','base.css')
  writeFileSync(css('base'),'a{display:block}')
  writeFileSync(css('new'),'a{display:none}')
  const log=join(dir,'saved.json'), out=join(dir,'single.html')
  const first=spawnSync(process.execPath,['src/cli.ts','check',a,b,'--dark','--json','--visual',out],{encoding:'utf8'})
  assert.equal(first.status,2,first.stderr)
  const data=JSON.parse(first.stdout)
  assert.equal(data.results,undefined)
  assert.equal(data.visual.path,out)
  assert.ok(data.findings.some((f:any)=>f.rule==='link-changed'))
  assert.equal(data.recheck.rows[0].size,'375x812')
  writeFileSync(log,first.stdout)
  writeFileSync(css('new'),'a{display:block}')
  const next=spawnSync(process.execPath,['src/cli.ts','check',a,b,'--against',log,'--json'],{encoding:'utf8'})
  assert.equal(next.status,0,next.stderr)
  const result=JSON.parse(next.stdout)
  assert.deepEqual(result.delta.assetTypes,['样式表'])
  assert.equal(result.colorScheme,'dark')
  assert.equal(result.delta.matched,1)
  assert.ok(result.delta.absent.some((h:any)=>h.rule==='link-changed'))
  const {comparisonRecord}=await import('../src/comparison-recheck.ts')
  const old=comparisonRecord(html,[],0,[{size:'375x812',rules:[],targets:[]}])
  await assert.rejects(compareSizes(a,b,[],[],{against:old}),/上次没有改前样式表的记录/)
})
