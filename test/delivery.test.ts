import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PNG } from 'pngjs'
import type { Project } from '../src/project.ts'

const home=mkdtempSync(join(tmpdir(),'glowui-delivery-'))
process.env.GLOWUI_HOME=home
after(()=>rmSync(home,{recursive:true,force:true}))
const {sha256}=await import('../src/store.ts')
const {listDeliveryItems,saveDeliveryReport}=await import('../src/delivery.ts')
const {projectDir,evidenceDir,saveProject}=await import('../src/project.ts')
const png=PNG.sync.write(new PNG({width:390,height:844}))

function fixture(id:string) {
  const p:Project={
    id,pages:['/buy?token=secret','/about#private'].map((path,i)=>({path,case:id+'-'+i,approved:'r',hints:[]})),
    want:'private input',agent:'claude',viewport:{width:390,height:844,scale:1},answers:[],outOfScope:[],questions:[]
  }
  p.applied={commit:'a'.repeat(40),branch:'feature/<script>',files:['private.txt'],note:'private note',at:'2026-12-22T00:00:00Z',
    evidence:'applied-abc123',approvals:Object.fromEntries(p.pages.map(x=>[x.case,'r'])),
    pages:[{path:p.pages[0].path,pixels:0,diffs:[],latestReadingOnly:true,
      sizes:[{size:'767x900',diffs:['宽度差异'],pixels:0.12,accessibility:[],preview:[{rule:'text-clipped',level:'warn',message:'原来就有'}]},
        {size:'390x844',skipped:'布局不完整',pixels:0,diffs:[],preview:[],accessibility:[]}]},
      {path:p.pages[1].path,pixels:0,diffs:[],readingError:'320×740 深色 · 页面在变化'}],
    others:[{path:'/cart?token=secret',broken:['文字消失'],pixels:0.3,accessibility:[{rule:'missing-label',level:'warn',message:'<img onerror=alert(1)>',
      locations:[{path:'body > button',box:{x:12,y:4,w:8,h:7},source:'previous'}]}]}],shared:['ui/button.css']}
  saveProject(p)
  const dir=evidenceDir(p)
  mkdirSync(dir)
  return {p,dir}
}

test('交付报告按提交导出所有页面，保留跳过原因和原有提醒，转义文字并省略查询、片段及模型说明',()=>{
  const {p,dir}=fixture('delivery')
  const cli=spawnSync(process.execPath,['src/cli.ts','delivery',p.id],{encoding:'utf8',env:process.env})
  assert.equal(cli.status,0,cli.stderr)
  const file=cli.stdout.trim(), text=readFileSync(file,'utf8')
  assert.equal(file,join(projectDir(p.id),'delivery-'+p.applied!.commit+'.html'))
  assert.match(text,/2 个页面/)
  assert.match(text,/12\.00%/)
  assert.match(text,/通过稿已有提示[\s\S]*原来就有/)
  assert.match(text,/布局不完整/)
  assert.match(text,/320×740 深色 · 页面在变化/)
  assert.match(text,/最新一组阅读设置/)
  assert.match(text,/ui\/button.css/)
  assert.match(text,/&lt;img onerror=alert\(1\)&gt;/)
  assert.doesNotMatch(text,/private|token=|secret|<img |<script>|data:image|截图不可用/)
  assert.match(text,/<nav[^>]*><a [^>]*><strong class="v0">发现问题<\/strong><span>\/cart/)
  for(const path of ['delivery-0.applied','other-0.before','other-0.after']) writeFileSync(join(dir,path+'.png'),png)
  const withImages=saveDeliveryReport(p.id,true)
  const html=readFileSync(withImages,'utf8')
  assert.equal(html.match(/<img /g)?.length,3)
  assert.match(html,/5 张截图缺失/)
  assert.match(html,/查看改前位置/)
  assert.match(html,/<figcaption>改前<\/figcaption><div><img [^>]+><a /)
  assert.equal(readFileSync(file,'utf8'),text)
  renameSync(dir,dir+'-archived')
  assert.equal(readFileSync(withImages,'utf8'),html)
})

test('文字交付报告不碰截图，拒绝链接、超限截图和失效的通过稿，失败不破坏已有报告',()=>{
  const {p,dir}=fixture('guard')
  const path=join(dir,'guard-0.applied.png')
  const good=saveDeliveryReport(p.id,true)
  const saved=readFileSync(good)
  symlinkSync(good,path)
  assert.ok(existsSync(saveDeliveryReport(p.id)))
  assert.throws(()=>saveDeliveryReport(p.id,true),/指向了别处/)
  rmSync(path)
  writeFileSync(path,png)
  truncateSync(path,65*1024*1024)
  assert.throws(()=>saveDeliveryReport(p.id,true),/64 MB/)
  assert.throws(()=>saveDeliveryReport(p.id,false,'other'),/已变化/)
  p.pages[0].approved='next'
  saveProject(p)
  assert.throws(()=>saveDeliveryReport(p.id),/已变化/)
  assert.deepEqual(readFileSync(good),saved)
  delete p.applied
  saveProject(p)
  assert.throws(()=>saveDeliveryReport(p.id),/缺少/)
})

test('同名图片被替换时仅保留可验证的截图，阅读历史不能借用最新一组的截图',()=>{
  const {p,dir}=fixture('proof')
  const {applied:a}=p
  const target='proof-0.expected.png',actual='proof-0.applied.png'
  writeFileSync(join(dir,target),png)
  writeFileSync(join(dir,actual),png)
  const hash=sha256(png)
  a!.imageHashes={[target]:hash,[actual]:hash}
  const folder=join(dir,'proof-0.reading')
  const history=join(folder,'history','320x740-light-p1')
  const design=join(folder,'design','320x740-light-p1')
  mkdirSync(history,{recursive:true})
  mkdirSync(design,{recursive:true})
  const report={width:320,height:740,dark:false,screen:1,checkedAt:1234,tests:[],imageHashes:{normal:hash},
    design:{checkedAt:1000,images:['normal'],imageHashes:{normal:hash}}}
  a!.pages[0].readingHistory=[{key:'320x740-light-p1',report}]
  writeFileSync(join(folder,'report.json'),JSON.stringify(report))
  writeFileSync(join(folder,'normal.png'),png)
  writeFileSync(join(history,'report.json'),JSON.stringify({...report,checkedAt:1235}))
  writeFileSync(join(history,'normal.png'),png)
  const changed=PNG.sync.write(new PNG({width:100,height:200}))
  writeFileSync(join(design,'normal.png'),changed)
  writeFileSync(join(dir,actual),changed)
  saveProject(p)
  const file=saveDeliveryReport(p.id,true)
  const html=readFileSync(file,'utf8')
  assert.equal(html.match(/<img /g)?.length,1)
  assert.doesNotMatch(html,/inkTextKey/)
  assert.ok(!html.includes(changed.toString('base64')))
  writeFileSync(join(history,'report.json'),JSON.stringify(report))
  writeFileSync(join(design,'normal.png'),png)
  writeFileSync(join(dir,actual),png)
  assert.equal(readFileSync(saveDeliveryReport(p.id,true),'utf8').match(/<img /g)?.length,4)
})

test('仅在选中范围读取截图和生成目录，节选保留提交信息并单独保存',()=>{
  const {p,dir}=fixture('subset')
  const full=saveDeliveryReport(p.id)
  const original=readFileSync(full,'utf8')
  symlinkSync(full,join(dir,'subset-0.expected.png'))
  writeFileSync(join(dir,'subset-1.applied.png'),png)
  const items=listDeliveryItems(p.id)
  assert.equal(items.length,7)
  assert.equal(items.filter(x=>x.review).length,5)
  assert.doesNotMatch(JSON.stringify(items),/token|private|secret|文字消失|ui\/button/)
  const keys=items.filter(x=>x.page.endsWith('/about')).map(x=>x.key)
  const path=saveDeliveryReport(p.id,true,undefined,keys)
  const excerpt=readFileSync(path,'utf8')
  assert.equal(path,saveDeliveryReport(p.id,true,undefined,keys.toReversed()))
  assert.match(path,/-selection-[0-9a-f]{12}-images.html$/)
  assert.match(excerpt,/节选 · 仅包含 2 \/ 7 项/)
  assert.match(excerpt,/1 个页面 · 0 组阅读检查 · 1 项需要复核/)
  assert.match(excerpt,/1 张截图缺失/)
  assert.match(excerpt,/页面在变化/)
  assert.equal(excerpt.match(/<section /g)?.length,2)
  assert.equal(excerpt.match(/<img /g)?.length,1)
  assert.doesNotMatch(excerpt,/\/buy|\/cart|767×900|最新一组|共用文件|ui\/button|文字消失|原来就有/)
  assert.equal(readFileSync(full,'utf8'),original)
  assert.throws(()=>saveDeliveryReport(p.id,true),/指向了别处/)
})

test('选择清单过期、空白、混有未知编号或没有待复核项时不导出',()=>{
  const {p}=fixture('scope')
  const key=listDeliveryItems(p.id)[0].key
  for (const bad of [null,{},[],false,'',key,[key,key],[key,42],[key,'../file']])
    assert.throws(()=>saveDeliveryReport(p.id,false,undefined,bad),/选择/)
  p.applied!.commit='b'.repeat(40)
  saveProject(p)
  assert.throws(()=>saveDeliveryReport(p.id,false,undefined,[key]),/已失效/)
  p.applied!.pages=p.applied!.pages.map(({path})=>({path,pixels:0,diffs:[]}))
  delete p.applied!.shared
  delete p.applied!.others
  saveProject(p)
  assert.throws(()=>saveDeliveryReport(p.id,false,undefined,'review'),/没有需要复核/)
  assert.ok(!existsSync(join(projectDir(p.id),'delivery-'+p.applied!.commit+'.html')))
})

test('命令行可以按清单编号或复核结论导出，互斥参数报错',()=>{
  const {p}=fixture('pick')
  const cli=(...args:string[])=>spawnSync(process.execPath,['src/cli.ts','delivery',p.id,...args],{encoding:'utf8',env:process.env})
  const list=cli('--list','--json')
  assert.equal(list.status,0,list.stderr)
  const items=listDeliveryItems(p.id)
  assert.equal(list.stdout.trim(),JSON.stringify(items,null,2))
  const pick=cli('--items',items.slice(0,2).map(x=>x.key).join(','))
  assert.equal(pick.status,0,pick.stderr)
  assert.match(readFileSync(pick.stdout.trim(),'utf8'),/节选 · 仅包含 2 \/ 7 项/)
  const review=cli('--only-review')
  assert.equal(review.status,0,review.stderr)
  const text=readFileSync(review.stdout.trim(),'utf8')
  assert.match(text,/节选 · 仅包含 5 \/ 7 项/)
  assert.doesNotMatch(text,/未见异常|主尺寸/)
  assert.notEqual(cli('--only-review','--items',items[0].key).status,0)
  assert.notEqual(cli('--scope','review').status,0)
  assert.ok(!existsSync(join(projectDir(p.id),'delivery-'+p.applied!.commit+'.html')))
})
