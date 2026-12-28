import {test} from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {mkdtempSync,mkdirSync,readFileSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {compareFiles,compareSizes} from '../src/scene.ts'

function files(t:{after:(fn:()=>void)=>void},head:string,body=''){
  const dir=mkdtempSync(join(tmpdir(),'glowui-assets-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const doc='<!doctype html><html lang="zh"><title>配送</title>'+head+'<main><h1>配送状态</h1>'+body+'</main></html>'
  const write=(side:string)=>{
    mkdirSync(join(dir,side))
    const path=join(dir,side,'index.html')
    writeFileSync(path,doc)
    return path
  }
  return {a:write('a'),b:write('b'),dir}
}

test('画面相同也要报告两边缺少的样式、背景和字体，离线报告、命令行不带资源地址',t=>{
  const {a,b,dir}=files(t,`<link rel="stylesheet" href="secret.css?order=parcel123">
  <style>@import "https://private.invalid/customer.css";
  @font-face{font-family:order;src:url('private.woff2')}body{font-family:order;background:url('private.png')}</style>`)
  const out=join(dir,'view.html')
  const run=spawnSync(process.execPath,['src/cli.ts','check',a,b,'--visual',out,'--json','--tabs','0'],{encoding:'utf8'})
  assert.equal(run.status,3,run.stderr)
  const data=JSON.parse(run.stdout)
  assert.equal(data.verdict,'manual')
  assert.equal(data.visual.pixels,0)
  assert.deepEqual(data.findings.map((f:any)=>f.rule),['asset-style','asset-image','asset-font'])
  assert.match(data.findings[0].message,/样式表.*改前 2.*改后 2/)
  const report=readFileSync(out,'utf8')
  assert.match(report,/样式表.*改前 2.*改后 2/)
  assert.equal(data.visual.path,out)
  assert.doesNotMatch(run.stdout.replace(out,'')+run.stderr+report,/secret\.css|parcel123|private\.|customer\.css|glowui-assets-/)
})

test('仅检查当前生效的样式条件，嵌套导入缺失按尺寸和配色归类，补齐后按原条件复查',async t=>{
  const {a,b,dir}=files(t,`<link rel="stylesheet" href="main.css"><link rel="stylesheet" href="print.css" media="print">
    <link rel="preload" href="unused.png" as="image"><style>@import "paper.css" print;</style>`)
  writeFileSync(join(dir,'a','main.css'),'body{color:#222}')
  writeFileSync(join(dir,'b','main.css'),'@import url("night.css?x=1") (prefers-color-scheme:dark) and (max-width:420px);body{color:#222}')
  const batch=await compareSizes(a,b,[],['390x580','800x580'],{bothSchemes:true,tabs:0})
  assert.deepEqual(batch.results.map(r=>r.verdict),['pass','manual','pass','pass'])
  assert.match(batch.results[1]!.findings[0]!.message,/样式表.*改前 0.*改后 1/)
  writeFileSync(join(dir,'b','night.css'),'/* ok */')
  const next=await compareSizes(a,b,[],[],{against:batch.recheck})
  assert.equal(next.verdict,'pass')
  assert.deepEqual(next.delta!.absent,[{size:'390x580',colorScheme:'dark',rule:'asset-style'}])
})

test('损坏的内嵌图片和解码失败的字体不算加载成功，新增坏图仍不通过',async t=>{
  const {a,b}=files(t,`<style>@font-face{font-family:face;src:url('data:font/woff2;base64,AAAA')}body{font-family:face}</style>`,
    '<img src="data:image/png;base64,AAAA" width=32 height=32 alt="配送">')
  const same=await compareFiles(a,b,[],'390x580',{tabs:0})
  assert.deepEqual(same.findings.map(f=>f.rule),['asset-image','asset-font'])
  writeFileSync(a,readFileSync(a,'utf8').replace('data:image/png;base64,AAAA','data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%2232%22 height=%2232%22/%3E'))
  const broken=await compareFiles(a,b,[],'390x580',{tabs:0})
  assert.equal(broken.verdict,'fail')
  assert.ok(broken.findings.some(f=>f.rule==='image-broken'))
})
