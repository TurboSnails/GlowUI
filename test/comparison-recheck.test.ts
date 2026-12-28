import {test} from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {mkdtempSync,writeFileSync,readFileSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import type { Finding } from '../src/check.ts'
import { comparisonDelta, comparisonRecord, comparisonRow, deltaView, verifiedRecord, type CheckRow, type ReviewExamples } from '../src/comparison-recheck.ts'
const run=(...args:string[])=>spawnSync(process.execPath,['src/cli.ts','check',...args],{encoding:'utf8'})
const original=readFileSync('test/fixtures/order-links.html','utf8')
const at=(rule:string)=>original.replace('</style>',rule+'</style>')
const first=at('@media(width:767px){body::after{content:"";display:block;height:1px;width:850px}}')
const hidden=at('body::after{content:"";display:block;height:1px;width:max(0px,850px - 100 * abs(100vw - 767px))}')

test('按宽高和规则对照，重复发现只记一次，同宽不同高分开计数，缺测不能算作未检出',()=>{
  const row=(size:string,...rules:string[])=>comparisonRow(size,rules.map(rule=>({rule,level:'fail' as const,message:'忽略正文'})))
  const saved=comparisonRecord(original,['a','h1','a'],12,[row('767x900','overflow-x','overflow-x'),row('767x844','link-changed')])
  const before=verifiedRecord(saved,original,['h1','a'])
  const after=comparisonRecord(original,['h1','a'],12,[row('767x844','overflow-x'),row('767x900','overflow-x','overflow-x')])
  assert.deepEqual(comparisonDelta(before,after),{
    matched:2,extra:[],kept:[{size:'767x900',rule:'overflow-x'}],
    added:[{size:'767x844',rule:'overflow-x'}],absent:[{size:'767x844',rule:'link-changed'}]
  })
  assert.throws(()=>comparisonDelta(before,{...after,rows:after.rows.slice(1)}),/未全部复查/)
  assert.throws(()=>verifiedRecord({...saved,rows:[...saved.rows,...saved.rows]},original,['a','h1']),/不完整/)
})

test('断点消失后按旧尺寸复查，保留失败证据，并能再次检查修复和另行发现的新断点',t=>{
  const dir=mkdtempSync(join(tmpdir(),'glow-replay-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const a=join(dir,'before.html'), b=join(dir,'next.html'), record=join(dir,'report.json'), out=join(dir,'check.html')
  writeFileSync(a,original)
  writeFileSync(b,first)
  const baseline=run(a,b,'--size','390x844,1440x900','--breakpoints','--tabs','0','--json')
  assert.equal(baseline.status,2,baseline.stderr)
  const base=JSON.parse(baseline.stdout)
  assert.equal(base.results.length,6)
  assert.ok(base.recheck)
  assert.doesNotMatch(JSON.stringify(base.recheck),/6831|查看配送|body|href|截图|private|message|html|path/i)
  writeFileSync(record,baseline.stdout)
  writeFileSync(b,hidden)
  const second=run(a,b,'--against',record,'--json','--visual',out)
  assert.equal(second.status,2,second.stderr)
  const result=JSON.parse(second.stdout)
  assert.deepEqual(result.results.map((r:any)=>r.size),base.results.map((r:any)=>r.size))
  assert.ok(result.results.every((r:any)=>!r.keyboard))
  assert.deepEqual(result.delta.kept,[{size:'767x900',rule:'overflow-x'}])
  assert.equal(result.delta.matched,6)
  assert.match(readFileSync(out,'utf8'),/仍检出[\s\S]*767×900[\s\S]*横向溢出/)
  writeFileSync(record,second.stdout)
  writeFileSync(b,at('@media(width:795px){body::after{content:"";display:block;height:1px;width:900px}}'))
  const next=run(a,b,'--against',record,'--breakpoints','--json')
  assert.equal(next.status,2,next.stderr)
  const updated=JSON.parse(next.stdout)
  assert.deepEqual(updated.delta.absent,result.delta.kept)
  assert.deepEqual(updated.delta.added,[])
  assert.deepEqual(updated.delta.extra,['794x900','795x900','796x900'])
  assert.ok(updated.results.some((r:any)=>r.size==='795x900' && r.verdict==='fail'))
  writeFileSync(b,original)
  const fixed=run(a,b,'--against',record)
  assert.equal(fixed.status,0,fixed.stderr)
  assert.match(fixed.stdout,/本次未检出.*767x900.*横向溢出/)
})

test('损坏的旧记录、不同原文件和冲突参数不允许悄悄改用默认尺寸',t=>{
  const dir=mkdtempSync(join(tmpdir(),'glow-replay-check-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const a=join(dir,'before.html'), b=join(dir,'next.html'), record=join(dir,'report.json')
  writeFileSync(a,original)
  writeFileSync(b,first)
  const valid=run(a,b,'--size','767x900,800x900','--tabs','0','--json')
  assert.equal(valid.status,2)
  writeFileSync(record,valid.stdout)
  for(const args of [['--tabs','1'],['--size','390x844'],['--allow','main']]) {
    const result=run(a,b,'--against',record,...args)
    assert.equal(result.status,1,result.stderr)
    assert.match(result.stderr,/复查|--against/)
  }
  writeFileSync(a,original+'<!--changed-->')
  assert.equal(run(a,b,'--against',record).status,1)
  writeFileSync(a,original)
  for(const invalid of ['{}','not-json',valid.stdout.replaceAll('767x900','766x900')]){
    writeFileSync(record,invalid)
    const result=run(a,b,'--against',record)
    assert.equal(result.status,1,result.stderr)
    assert.match(result.stderr,/复查|对照记录/)
  }
})

test('同一规则从配送链接换到收据链接，保留新增和未检出两条证据，兼容只有规则的旧记录',t=>{
  const dir=mkdtempSync(join(tmpdir(),'glow-link-recheck-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const a=join(dir,'a.html'),b=join(dir,'b.html'),record=join(dir,'report.json'),out=join(dir,'second.html')
  writeFileSync(a,original)
  writeFileSync(b,original.replace('parcel=6831','parcel=9876'))
  const first=run(a,b,'--size','390x844,820x1180','--tabs','0','--json')
  const base=JSON.parse(first.stdout)
  assert.equal(base.recheck.version,2)
  assert.doesNotMatch(JSON.stringify(base.recheck),/parcel|body|receipt|配送|href|nth-of-type|path/i)
  writeFileSync(record,first.stdout)
  writeFileSync(b,original.replace('/receipt.pdf','/other.pdf'))
  const second=run(a,b,'--against',record,'--visual',out,'--json')
  assert.equal(second.status,2,second.stderr)
  const {delta}=JSON.parse(second.stdout)
  assert.deepEqual(delta.kept,[])
  for(const [kind,ordinal] of [['added',3],['absent',1]] as const){
    assert.deepEqual(delta[kind],['390x844','820x1180'].map(size=>({size,rule:'link-changed',count:1,ordinals:[ordinal]})))
  }
  const view=readFileSync(out,'utf8')
  assert.match(view,/本次新增[\s\S]*第 3 个链接[\s\S]*本次未检出[\s\S]*第 1 个链接/)
  assert.doesNotMatch(view,/parcel=|receipt\.pdf|other\.pdf|<script/i)
  base.recheck.rows[0].targets[0].ordinal=100
  writeFileSync(record,JSON.stringify(base))
  assert.equal(run(a,b,'--against',record).status,1)
  const legacy={version:1,tabs:0,rows:[{size:'390x844',rules:['link-changed']},{size:'820x1180',rules:['link-changed']}],
    key:'d74565f04d01fbce3b60ffa9904175e7ca7257ea8de512be10b05dad89b4495c'}
  writeFileSync(record,JSON.stringify({recheck:legacy}))
  assert.match(run(a,b,'--against',record,'--dark').stderr,/配色.*--dark/)
  const old=run(a,b,'--against',record)
  assert.equal(old.status,2,old.stderr)
  assert.match(old.stdout,/旧记录.*按检查项/)
  assert.match(old.stdout,/仍检出 2/)
})

test('截取示例前对照所有链接和无障碍位置，原本排在最后的新增问题优先可见',async t=>{
  const {compareSizes}=await import('../src/scene.ts')
  const dir=mkdtempSync(join(tmpdir(),'glow-examples-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const a=join(dir,'a.html'),b=join(dir,'b.html')
  const page=(broken:number[])=>'<!doctype html><html lang="zh"><title>订单</title><style>button{height:44px;width:44px}</style><main><h1>订单</h1>'+
    [1,2,3,4,5,6].map(i=>`<p><button id="private-${i}" ${broken.includes(i)?'':'aria-label="查看"'}></button><a href="/${broken.includes(i)?'other':'receipt'}">下载</a></p>`).join('')+'</main></html>'
  writeFileSync(a,page([]))
  writeFileSync(b,page([1,2,3,4,5]))
  const first=await compareSizes(a,b,[],['390x844','820x1180'],{tabs:0})
  assert.equal(first.recheck.rows[0]!.targets?.filter(t=>t.rule==='axe-button-name').length,5)
  assert.doesNotMatch(JSON.stringify(first.recheck),/private|下载|查看|receipt|other|button:nth/)
  writeFileSync(b,page([1,2,3,4,6]))
  const next=await compareSizes(a,b,[],[],{against:first.recheck})
  for(const rule of ['link-changed','axe-button-name']) {
    assert.deepEqual(next.delta!.added.filter(h=>h.rule===rule).map(h=>h.count),[1,1])
    assert.deepEqual(next.delta!.absent.filter(h=>h.rule===rule).map(h=>h.count),[1,1])
    assert.deepEqual(next.delta!.kept.filter(h=>h.rule===rule).map(h=>h.count),[4,4])
  }
  const review=next.results[0]!.review!
  assert.deepEqual(review.added.filter(f=>f.rule==='link-changed').map(f=>f.ordinal),[6])
  assert.deepEqual(review.kept.filter(f=>f.rule==='link-changed').map(f=>f.ordinal),[1,2,3,4])
  const actual=next.results[0]!.findings
  const links=actual.filter(f=>f.rule==='link-changed')
  assert.equal(links.length,3)
  assert.match(links[0]!.message,/第 6 个链接/)
  const axe=actual.find(f=>f.rule==='axe-button-name')!
  assert.equal(axe.locations?.length,3)
  assert.match(axe.locations![0]!.path,/p:nth-child\(7\)/)
})

test('只换说明、遮挡层、溢出线索或位置顺序不算新问题，定位缺失时整项回退，记录不含原文',()=>{
  const item=(rule:string,...paths:string[])=>({rule,level:'warn' as const,message:'私有消息',locations:paths.map(path=>({path}))})
  const record=(before:boolean)=>comparisonRecord(original,[],0,[comparisonRow('400x900',[
    item('control-description','body > input',before?'#note':'#welcome'),
    item('pointer-blocked',before?'body > button':'body > button:nth-of-type(1)',before?'#cover':'#menu'),
    item('overflow-x',before?'#wide':'#wider'),item('layout-shift',before?'#old':'#new'),
    item('field-changed','#private'),item('field-changed',before?'#second':''),
    before?item('text-overlap','#one','#two'):item('text-overlap','#two','#one')
  ])])
  const first=record(true)
  assert.doesNotMatch(JSON.stringify(first),/私有消息|private|second|#|button|input/)
  const delta=comparisonDelta(first,record(false))
  assert.deepEqual([delta.added,delta.absent],[[],[]])
  assert.deepEqual(delta.kept.map(r=>[r.rule,r.count]),[
    ['control-description',1],['pointer-blocked',1],['overflow-x',undefined],
    ['layout-shift',undefined],['field-changed',undefined],['text-overlap',1]
  ])
})

test('旧版浅色记录可继续复查，篡改、遗漏或混合深色记录的配色会被拒绝',()=>{
  const rows=[comparisonRow('390x844',[])]
  const light=comparisonRecord(original,[],0,rows)
  const dark=comparisonRecord(original,[],0,rows,'dark')
  const prior=verifiedRecord({...light,colorScheme:undefined},original,[])
  assert.equal(prior.colorScheme,'light')
  assert.throws(()=>comparisonDelta(prior,dark),/配色/)
  for (const invalid of [{...dark,colorScheme:undefined},{...dark,colorScheme:'light'},{...light,colorScheme:'dark'},{...light,colorScheme:'auto'}])
    assert.throws(()=>verifiedRecord(invalid,original,[]),/复查记录/)
})

test('双配色复查保留同宽不同高，新增尺寸按宽高计一次，缺少任意配色即拒绝',()=>{
  const pair=(size:string)=>(['light','dark'] as const).map(colorScheme=>({
    ...comparisonRow(size,[{rule:'overflow-x',level:'fail',message:'越界'}]),colorScheme
  }))
  const rows=[...pair('390x844'),...pair('390x600')]
  const paired=comparisonRecord(original,[],0,rows,'both')
  const next=comparisonRecord(original,[],0,[...rows,...pair('390x700')],'both')
  const delta=comparisonDelta(verifiedRecord(paired,original,[]),next)
  assert.equal(delta.matched,2)
  assert.deepEqual(delta.extra,['390x700'])
  assert.deepEqual(delta.kept.map(h=>[h.size,h.colorScheme]),[
    ['390x600','light'],['390x600','dark'],['390x844','light'],['390x844','dark']
  ])
  for (const invalid of [rows.slice(1),[rows[0]!,rows[0]!],rows.map(r=>({...r,colorScheme:undefined}))]) {
    assert.throws(()=>verifiedRecord(comparisonRecord(original,[],0,invalid,'both'),original,[]),/复查记录/)
  }
  assert.throws(()=>verifiedRecord({...paired,colorScheme:'dark'},original,[]),/复查记录/)
})

test('复查结果分开保留本次新增和仍检出的位置，旧摘要和页面级规则按整项对照',()=>{
  const reviewExamples=(findings:Finding[],previous:CheckRow)=>{
    const review:ReviewExamples={added:[],kept:[]}
    comparisonRow(previous.size,[...findings],previous,review)
    return review
  }
  const item=(rule:string,...paths:string[])=>({rule,level:'warn' as const,message:'检查位置',locations:paths.map(path=>({path}))})
  const old=comparisonRow('390x844',[item('field-label','a','before'),item('overflow-x','x'),item('link-changed','b')])
  const now=[item('field-label','a','after'),item('overflow-x','y'),item('link-changed','c'),item('link-changed','b')]
  const result=reviewExamples(now,old)
  assert.deepEqual(result.added,[now[2]])
  assert.deepEqual(result.kept,[now[0],now[1],now[3]])
  assert.deepEqual(reviewExamples(now,{size:old.size,rules:old.rules}),{added:[],kept:now})
  const incomplete=[item('link-changed','c'),item('link-changed','')]
  assert.deepEqual(reviewExamples(incomplete,old),{added:[],kept:incomplete})
  assert.equal(reviewExamples([item('image-name-swap','left','right')],old).added[0]?.locations?.length,2)
  // 同一控件的两个问题共用定位对象，只有新出现的检查项应进新增组。
  const existing=item('link-changed','b')
  const added={...existing,rule:'control-description'}
  assert.deepEqual(reviewExamples([existing,added],old),{added:[added],kept:[existing]})
  const axe={...item('axe-button-name','1','2'),message:'新增 2 处无障碍问题。按钮缺名'}
  const legacy=reviewExamples([axe],{size:old.size,rules:[axe.rule]})
  assert.equal(legacy.kept[0]?.message,'2 处无障碍问题。按钮缺名')
})

test('同一张图七个缺名按钮分别定位，复查记录不含示例，断网关闭脚本可查看第七处',async t=>{
  const {compareSizes}=await import('../src/scene.ts')
  const {visualReport}=await import('../src/visual-report.ts')
  const {withBrowser}=await import('../src/browser.ts')
  const {pathToFileURL}=await import('node:url')
  const dir=mkdtempSync(join(tmpdir(),'glow-review-positions-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const a='test/fixtures/workshop-list.html',b=join(dir,'b.html'),report=join(dir,'review.html')
  const sample=readFileSync(a,'utf8')
  writeFileSync(b,sample.replace(/ aria-label="加入[^"]+"/g,(label,i)=>i<sample.indexOf('13:00')?'':label))
  const first=await compareSizes(a,b,[],['390x844'],{tabs:0})
  writeFileSync(b,sample.replace(/ aria-label="加入[^"]+"/g,''))
  const direct=await compareSizes(a,b,[],['390x844'],{tabs:0,visual:true})
  assert.equal(direct.results[0]!.findings[0]!.locations?.length,3)
  assert.equal(visualReport(direct).match(/<summary aria-label="查看改后位置 /g)?.length,7)
  const result=await compareSizes(a,b,[],[],{against:first.recheck,visual:true})
  assert.deepEqual(result.delta?.added,[{size:'390x844',rule:'axe-button-name',count:4,ordinals:[4,5,6,7]}])
  assert.deepEqual(result.delta?.kept,[{size:'390x844',rule:'axe-button-name',count:3,ordinals:[1,2,3]}])
  const row=result.results[0]!
  assert.equal(row.visual!.pixels,0)
  assert.equal(row.findings[0]!.locations!.length,3)
  const paths=(numbers:readonly number[])=>numbers.map(i=>'html > body > main > ul:nth-child(4) > li:nth-child('+i+') > button:nth-child(2)')
  for(const [kind,numbers] of [['added',[4,5,6,7]],['kept',[1,2,3]]] as const){
    const [issue]=row.review![kind]
    assert.deepEqual(issue!.locations!.map(p=>p.path),paths(numbers))
    assert.doesNotMatch(issue!.message,/新增 7|7 处/)
  }
  assert.doesNotMatch(JSON.stringify(result.recheck),/nth-child|review|草木|html >|button-name".*path/)
  const html=visualReport(result)
  const cropped=structuredClone(result)
  delete cropped.results[0]!.review!.added[0]!.locations!.at(-1)!.box
  assert.match(visualReport(cropped),/未在截图中标出[^<]+li:nth-child\(7\)/)
  assert.equal(html.match(/data:image\/png;base64,/g)?.length,2)
  assert.doesNotMatch(html,/加入草木|加入蓝晒|<script/i)
  writeFileSync(report,html)
  await withBrowser(async browser=>{
    const p=await browser.newPage({offline:true,javaScriptEnabled:false,viewport:{width:320,height:820}})
    try {
      await p.goto(pathToFileURL(report).href)
      const proof=p.locator('.added .delta-proof')
      await proof.locator(':scope > summary').press('Enter')
      const marks=proof.locator('.vd-findings details')
      assert.equal(await marks.count(),4)
      await marks.nth(3).locator('summary').press('Space')
      const crop=marks.nth(3).locator('svg')
      assert.ok(await crop.isVisible())
      assert.equal((await crop.getAttribute('viewBox'))?.split(' ')[2],'390')
      assert.match(await marks.nth(3).locator('code').innerText(),/li:nth-child\(7\)/)
      assert.doesNotMatch(await proof.innerText(),/li:nth-child\(4\)/)
      assert.equal(await crop.locator('use').getAttribute('href'),'#s0-vd-after')
      assert.equal(await p.locator('.kept .delta-proof .vd-findings details').count(),3)
      assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),320)
    } finally {await p.context().close()}
  })
})

test('大批按钮同时前移时按连续范围显示，只要中间有跳号或换序就保留逐项对照',()=>{
  const ordinals=Array.from({length:29},(_,i)=>i+1)
  const previous=ordinals.map(n=>n+1)
  const show=(previousOrdinals:number[])=>deltaView({matched:1,added:[],absent:[],extra:[],
    kept:[{size:'390x844',rule:'axe-button-name',count:29,ordinals,previousOrdinals}]
  }).rows.find(r=>r.kind==='kept')!.items[0]!.text
  assert.equal(show(previous),'按钮名称（第 1 至 29 个按钮，上次第 2 至 30 个）')
  assert.doesNotMatch(show(previous.with(25,32)),/至/)
  assert.doesNotMatch(show(previous.toReversed()),/至/)
})
