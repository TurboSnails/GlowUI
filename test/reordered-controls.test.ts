import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {compareSizes,compareFiles} from '../src/scene.ts'
import {deltaView} from '../src/comparison-recheck.ts'
import {visualReport} from '../src/visual-report.ts'

const links=[
  '<a data-testid="private-delivery" href="/private-order">查看配送</a>',
  '<a data-testid="private-receipt" href="/private-file">下载收据</a>',
]
const fields=[
  '<input id="private-user" aria-label="名字" name="private-first" value="Lin">',
  '<input id="private-district" aria-label="区域" name="private-second" value="West">',
]
function html(a:string[],b:string[]) {
  return '<!doctype html><html lang="zh"><title>订单</title><style>a,input{display:block;margin:12px;width:220px;height:44px}</style><main><h1>配送</h1>'+
    a.join('')+'<form>'+b.join('')+'</form></main></html>'
}
const base=html(links,fields), moved=html(links.toReversed(),fields.toReversed())
const change=(source:string)=>source.replace('/private-order','/private-other').replace('Lin','Ren')
const files=()=>{
  const dir=mkdtempSync(join(tmpdir(),'glow-reorder-')), a=join(dir,'old.html'), b=join(dir,'new.html')
  return {a,b,clean:()=>rmSync(dir,{recursive:true,force:true})}
}
const watched=['field-changed','link-changed','field-binding','control-name']

test('链接、字段和提交名跟随同一控件移动，保留顺序提示；同一问题跟着移动时仍检出，换控件才算新增',async t=>{
  const {a,b,clean}=files()
  t.after(clean)
  writeFileSync(a,base)
  writeFileSync(b,moved)
  const result=await compareFiles(a,b,[],'390x844',{tabs:0})
  assert.deepEqual(result.findings.filter(f=>watched.includes(f.rule)).map(f=>f.rule),[])
  assert.ok(result.findings.some(f=>f.rule==='text-order'))
  assert.ok(result.findings.some(f=>f.rule==='field-order'))
  writeFileSync(b,change(base))
  const first=await compareSizes(a,b,[],['390x844','820x1180'],{tabs:0})
  writeFileSync(b,change(moved))
  const next=await compareSizes(a,b,[],[],{against:JSON.parse(JSON.stringify(first.recheck)),visual:true})
  for (const rule of ['field-changed','link-changed']) {
    assert.deepEqual(next.delta!.kept.filter(h=>h.rule===rule).map(h=>[h.ordinals,h.previousOrdinals]),[[[2],[1]],[[2],[1]]])
    assert.ok(![...next.delta!.added,...next.delta!.absent].some(h=>h.rule===rule))
    const matching=next.results[0]!.findings.filter(f=>f.rule===rule)
    assert.equal(matching.length,1)
    assert.match(matching[0]!.locations![0]!.path,/nth-of-type\(2\)$/)
    assert.ok(matching[0]!.locations![0]!.box)
  }
  assert.match(JSON.stringify(deltaView(next.delta!)),/上次第 1 个/)
  assert.match(visualReport(next),/第 2 个链接.*上次第 1 个/)
  assert.doesNotMatch(JSON.stringify(next)+visualReport(next),/private-|"Lin"|"West"|"Ren"/)
  writeFileSync(b,moved.replace('/private-file','/private-other').replace('West','East'))
  const other=await compareSizes(a,b,[],[],{against:first.recheck})
  for(const rule of ['field-changed','link-changed']){
    assert.ok(!other.delta!.kept.some(h=>h.rule===rule))
    assert.equal(other.delta!.added.filter(h=>h.rule===rule).length,2)
    assert.equal(other.delta!.absent.filter(h=>h.rule===rule).length,2)
  }
})

test('插入同名控件时检查仍能确定的原字段，提交名错位和内容变化定位到新位置',async t=>{
  const {a,b,clean}=files()
  t.after(clean)
  writeFileSync(a,base)
  const extra='<input id="private-extra" aria-label="名字" name="private-extra" value="new">'
  writeFileSync(b,html(links,[extra,fields[1]!,fields[0]!.replace('Lin','Ren').replace('private-first','private-invalid')]))
  const result=await compareFiles(a,b,[],'390x844',{tabs:0})
  assert.ok(result.findings.some(f=>f.rule==='field-count'))
  assert.deepEqual(result.findings.filter(f=>f.rule==='field-changed').map(f=>f.ordinal),[3])
  const changed=result.findings.filter(f=>f.rule==='field-binding' && f.message.includes('名称变化'))
  assert.equal(changed.length,1)
  assert.match(changed[0]!.message,/字段 1（现为第 3 个）/)
  assert.match(changed[0]!.locations![0]!.path,/input:nth-of-type\(3\)$/)
  assert.doesNotMatch(JSON.stringify(result),/private-/)
})

test('重复标识、隐藏副本和相互冲突的标识不能让目标变化静默通过',async t=>{
  const {a,b,clean}=files()
  t.after(clean)
  const one='<a data-testid="private-same" href="/first">查看</a>'
  const two='<a data-testid="private-same" href="/second">查看</a>'
  const byId=[one.replace('private-same','private-a').replace('<a ','<a id="private-left" '),
    two.replace('private-same','private-b').replace('<a ','<a id="private-right" ')]
  const duplicates='<div hidden data-testid="private-a"></div><div hidden data-testid="private-b"></div>'
  const anchors=byId.map(s=>s.replace(/ id="[^"]+"/,''))
  for(const [left,right] of [
    [html([one,two],[]),html([two,one],[])],
    [html(byId,[]),html(byId.toReversed(),[]).replace(/private-left|private-right/g,id=>id==='private-left'?'private-right':'private-left')],
    [html(anchors,[])+duplicates,html(anchors.toReversed(),[])+duplicates]
  ] as const){
    writeFileSync(a,left)
    writeFileSync(b,right)
    const result=await compareFiles(a,b,[],'390x844',{tabs:0})
    assert.equal(result.verdict,'fail')
    assert.equal(result.findings.filter(f=>f.rule==='link-changed').length,2)
    if(left.includes('private-left')) assert.ok(result.findings.some(f=>f.rule==='identity-conflict'))
  }
})

test('不靠链接目标配对，同一地址跟着文字移动时无误报，目标互换仍会发现',async t=>{
  const {a,b,clean}=files()
  t.after(clean)
  const plain=links.map(s=>s.replace(/ data-testid="[^"]+"/,''))
  writeFileSync(a,html(plain,[]))
  writeFileSync(b,html(plain.toReversed(),[]))
  const result=await compareFiles(a,b,[],'390x844',{tabs:0})
  assert.ok(!result.findings.some(f=>f.rule==='link-changed'))
  writeFileSync(b,html(plain.toReversed(),[]).replace(/private-order|private-file/g,name=>name==='private-order'?'private-file':'private-order'))
  const changed=await compareFiles(a,b,[],'390x844',{tabs:0})
  assert.equal(changed.findings.filter(f=>f.rule==='link-changed').length,2)
})

test('同形按钮使用唯一测试标识配对，跨位置的改名仍检出，名称和标识不进入记录',async t=>{
  const {a,b,clean}=files()
  t.after(clean)
  const down='<button data-testid="private-minus" aria-label="private-lower"></button>'
  const up='<button data-testid="private-plus" aria-label="private-higher"></button>'
  const renamed=down.replace('private-lower','private-change')
  writeFileSync(a,html([down,up],[]))
  writeFileSync(b,html([renamed,up],[]))
  const first=await compareSizes(a,b,[],['390x844','820x1180'],{tabs:0})
  writeFileSync(b,html([up,renamed],[]))
  const next=await compareSizes(a,b,[],[],{against:first.recheck})
  assert.deepEqual(next.delta!.kept.filter(h=>h.rule==='control-name').map(h=>h.count),[1,1])
  assert.ok(![...next.delta!.added,...next.delta!.absent].some(h=>h.rule==='control-name'))
  const renamedControls=next.results[0]!.findings.filter(f=>f.rule==='control-name')
  assert.equal(renamedControls.length,1)
  assert.match(renamedControls[0]!.message,/第 2 个按钮/)
  assert.doesNotMatch(JSON.stringify(next),/private-/)
})

test('项目重复加载时，同名链接换位不会把稳定订单号当作动态参数，标识只在内存里配对',async()=>{
  const {withBrowser}=await import('../src/browser.ts')
  const {measurePage}=await import('../src/measure.ts')
  const {noteVariableLinks,linkFindings}=await import('../src/link-comparison.ts')
  await withBrowser(async browser=>{
    const page=await browser.newPage()
    try {
      await page.route('**/*',route=>route.fulfill({contentType:'text/html',body:'<main></main>'}))
      await page.goto('https://orders.invalid/')
      const read=async(reverse:boolean,signature:string,order:string)=>{
        const list=[
          `<a data-testid="private-order" href="/details?item=${order}">查看</a>`,
          `<a data-testid="private-tracking" href="/details?item=${signature}">查看</a>`,
        ]
        await page.setContent(html(reverse?list.toReversed():list,[]))
        const sample=await measurePage(page,false,true,'project')
        assert.doesNotMatch(JSON.stringify(sample),/private-order|private-tracking/)
        return sample
      }
      const base=await read(false,'one','fixed')
      noteVariableLinks(base,await read(true,'two','fixed'),'repeat')
      assert.equal(base.links[0]!.varyingParams,undefined)
      assert.deepEqual(base.links[1]!.varyingParams,[0])
      const styled=await read(true,'three','fixed')
      noteVariableLinks(styled,base,'styled')
      const result=linkFindings(styled,await read(true,'four','broken'))
      assert.deepEqual(result.map(f=>[f.ordinal,f.rule,f.level]),[[1,'link-variable','warn'],[2,'link-changed','fail']])
    } finally {await page.context().close()}
  })
})

test('无障碍复查跟随按钮移动，同一位置换成另一个缺名按钮要分开统计',async t=>{
  const {a,b,clean}=files()
  t.after(clean)
  const seat=(key:string,named=true)=>'<button data-testid="private-'+key+'"'+(named?' aria-label="选座"':'')+'></button>'
  const row=(...nodes:string[])=>html([],['<button hidden>备用</button>',...nodes])
  const left=seat('left'),right=seat('right')
  writeFileSync(a,row(left,right))
  writeFileSync(b,row(seat('left',false),right))
  const initial=await compareSizes(a,b,[],['390x844'],{tabs:0})
  const check=async(...buttons:string[])=>{
    writeFileSync(b,row(...buttons))
    return compareSizes(a,b,[],[],{against:JSON.parse(JSON.stringify(initial.recheck)),visual:true})
  }
  const moved=await check(right,seat('left',false))
  const rule='axe-button-name',size='390x844'
  assert.deepEqual(moved.delta!.kept.filter(x=>x.rule===rule),[{rule,size,count:1,ordinals:[3],previousOrdinals:[2]}])
  assert.match(moved.results[0]!.review!.kept.find(f=>f.rule===rule)!.locations![0]!.path,/button:nth-child\(3\)$/)
  assert.match(visualReport(moved),/第 3 个按钮，上次第 2 个/)
  assert.doesNotMatch(JSON.stringify(moved)+visualReport(moved),/private-|选座/)
  const changed=await check(seat('right',false),left)
  assert.deepEqual(changed.delta!.added.filter(x=>x.rule===rule),[{rule,size,count:1,ordinals:[2]}])
  assert.deepEqual(changed.delta!.absent.filter(x=>x.rule===rule),[{rule,size,count:1,ordinals:[2]}])
  assert.ok(!changed.delta!.kept.some(x=>x.rule===rule))
  assert.match(visualReport(changed),/按钮名称（上次第 2 个按钮）/)
  const inserted=await check('<button></button>',seat('left',false),right)
  assert.deepEqual(inserted.delta!.added.filter(x=>x.rule===rule).map(x=>x.ordinals),[[2]])
  assert.deepEqual(inserted.delta!.kept.filter(x=>x.rule===rule).map(x=>x.ordinals),[[3]])
  const both=await check(seat('right',false),seat('left',false))
  const fixed=await compareSizes(a,a,[],[],{against:both.recheck})
  assert.deepEqual(fixed.delta!.absent.filter(x=>x.rule===rule).map(x=>x.ordinals),[[2,3]])
})

test('旧的缺名按钮改了外层结构和 id 仍可按唯一测试标识识别，另一按钮新丢名称仍能报出',async t=>{
  const {a,b,clean}=files()
  t.after(clean)
  const old='<button id="private-old" data-testid="private-left"></button>'
  const relocated='<section><button id="private-new" data-testid="private-left"></button></section>'
  const other='<button id="private-other" aria-label="预约"></button>'
  writeFileSync(a,html([],[old,other]))
  writeFileSync(b,html([],[other,relocated]))
  const changed=await compareFiles(a,b,[],'390x844',{tabs:0})
  assert.ok(!changed.findings.some(f=>f.rule==='axe-button-name'))
  writeFileSync(b,html([],['<button id="private-other"></button>',relocated]))
  const result=await compareFiles(a,b,[],'390x844',{tabs:0})
  const finding=result.findings.find(f=>f.rule==='axe-button-name')!
  assert.match(finding.message,/新增 1 处/)
  assert.match(finding.locations![0]!.path,/form:nth-child\(2\) > button:nth-child\(1\)$/)
  assert.doesNotMatch(JSON.stringify(result),/private-/)
})

test('稳定 ID 能跨旧版无序号的记录复查，隐藏副本和冲突标识不会抢走位置',async t=>{
  const {comparisonRecord}=await import('../src/comparison-recheck.ts')
  const {auditOrigins}=await import('../src/interaction-pairs.ts')
  const {measureComparison}=await import('../src/measure.ts')
  const {withBrowser}=await import('../src/browser.ts')
  const {a,b,clean}=files()
  t.after(clean)
  const button='<button id="private-left" aria-label="预约"></button>'
  const broken=button.replace(' aria-label="预约"','')
  const other='<button id="private-right" aria-label="提醒"></button>'
  const source=html([],[button,other])
  writeFileSync(a,source)
  writeFileSync(b,html([],[broken,other]))
  const first=await compareSizes(a,b,[],['390x844'],{tabs:0})
  const rows=first.recheck.rows.map(r=>({...r,targets:r.targets!.map(({rule,key})=>({rule,key}))}))
  const old=comparisonRecord(source,[],0,rows)
  writeFileSync(b,html([],[other,broken]))
  const next=await compareSizes(a,b,[],[],{against:old})
  assert.deepEqual(next.delta?.kept.filter(h=>h.rule==='axe-button-name'),[
    {size:'390x844',rule:'axe-button-name',count:1,ordinals:[2]}
  ])
  await withBrowser(async browser=>{
    const page=await browser.newPage()
    try {
      const measure=async(body:string)=>{
        await page.setContent(html([],[body]))
        return (await measureComparison(page)).m
      }
      const seat=(id:string,test:string)=>'<button id="'+id+'" data-testid="'+test+'"></button>'
      const first=seat('left','seat-a'),second=seat('right','seat-b')
      const original=await measure(first+second)
      const conflict=await measure(seat('left','seat-b')+seat('right','seat-a'))
      assert.equal(auditOrigins(original,conflict).size,0)
      const hidden=await measure(second+first+'<div hidden>'+first+'</div>')
      const pairs=auditOrigins(original,hidden)
      assert.equal(pairs.size,1)
      assert.match([...pairs.values()][0]!,/button:nth-child\(2\)$/)
      const shadow=await measure('<div><template shadowrootmode="open">'+first+'</template></div>')
      assert.equal(auditOrigins(original,shadow).size,0)
    } finally {await page.context().close()}
  })
})
