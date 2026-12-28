import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { withBrowser } from '../src/browser.ts'
import { measurePage, type ComparedPage } from '../src/measure.ts'
import { fieldFindings } from '../src/form-comparison.ts'
import { compareFiles, compareSizes } from '../src/scene.ts'
import { visualReport } from '../src/visual-report.ts'

const source=readFileSync('test/fixtures/delivery-options.html','utf8')
const moved=source.replace('name="receipt"','name="call"')
const split=source.replace('name="receipt"','name="private-new"')
const secret=/private-|需要随包裹|电话联系|\breceipt\b|privatevalue/
const mergeRule='field-radio-merge',splitRule='field-radio-split'

test('一个选项移组，截图、Tab 和读屏快照不变，点选后取消另一题并允许同题多选',async t=>{
  await withBrowser(async b=>{
    const page=await b.newPage()
    try {
      const snapshots=[]
      for (const html of [source,moved,split]) {
        await page.setContent(html)
        snapshots.push(await page.locator('main').ariaSnapshot())
        const radio=page.locator('input')
        const selected=()=>radio.evaluateAll(list=>list.map(el=>Number((el as HTMLInputElement).checked)).join(''))
        assert.equal(await selected(),'1001')
        await radio.nth(2).click()
        assert.equal(await selected(),html===source?'1010':html===moved?'0011':'1011')
      }
      assert.equal(new Set(snapshots).size,1)
    } finally {await page.context().close()}
  })
  const dir=mkdtempSync(join(tmpdir(),'glow-radio-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const a=join(dir,'a.html'),b=join(dir,'b.html')
  writeFileSync(a,source)
  writeFileSync(b,moved)
  const report=await compareFiles(a,b,[],'390x844',{visual:true})
  assert.equal(report.visual?.pixels,0)
  assert.ok(report.keyboard!.rows.every(r=>r.issues.length===0))
  assert.equal(report.verdict,'fail')
  assert.deepEqual(report.findings.map(f=>f.rule),[mergeRule,splitRule])
  const [joined,separate]=report.findings
  assert.match(joined!.message,/第 1 和第 3 个.*取消/)
  assert.match(separate!.message,/第 3 和第 4 个.*同时选中/)
  for(const f of report.findings) {
    assert.equal(f.level,'fail')
    assert.deepEqual(f.locations!.map(p=>p.annotation),['radioA','radioB'])
    assert.ok(f.locations!.every(p=>p.box && !p.source))
    assert.match(f.testHint!,/name/)
  }
  const html=visualReport(report)
  assert.match(html,/查看选项 A[\s\S]*查看选项 B[\s\S]*#vd-after/)
  assert.doesNotMatch(JSON.stringify(report)+html,secret)
  writeFileSync(b,split)
  const again=await compareSizes(a,b,[],[],{against:report.recheck})
  assert.deepEqual(again.delta!.kept,[{rule:splitRule,size:'390x844',count:1}])
  assert.deepEqual(again.delta!.absent,[{rule:mergeRule,size:'390x844',count:1}])
  assert.deepEqual(again.delta!.added,[])
  const done=await compareSizes(a,a,[],[],{against:report.recheck})
  assert.equal(done.verdict,'pass')
  assert.equal(done.delta!.absent.length,2)
})

test('按实际 form 归属和非空名称比较互斥关系，支持隐藏选项的标签，整组改名、重排和切换默认项不误报',async()=>{
  await withBrowser(async b=>{
    const page=await b.newPage()
    try {
      const read=async(body:string,mode:'project'|'rewrite'='project')=>{
        await page.setContent('<!doctype html><main>'+body+'</main>')
        await page.evaluate(()=>{
          for(const type of ['click','input','change','focus','submit','invalid'])
            document.addEventListener(type,()=>document.body.dataset.event=type,true)
        })
        const snapshot=await measurePage(page,false,true,mode)
        assert.equal(await page.locator('body').getAttribute('data-event'),null)
        return snapshot
      }
      const radio=(id:string,name:string,attrs='')=>'<input type=radio id="private-'+id+'" value="privatevalue" name="'+name+'" '+attrs+'>'
      const a=radio('a','private-one'),b=radio('b','private-one'),c=radio('c','private-two'),d=radio('d','private-two')
      const base=await read(a+b+c+d)
      const check=async(body:string,old=base)=>{
        const changes=fieldFindings(old,await read(body,'rewrite'),'project').filter(x=>x.rule.startsWith('field-radio-'))
        assert.doesNotMatch(JSON.stringify(changes),secret)
        return changes.map(x=>x.rule)
      }
      assert.deepEqual(await check(c+a+d+b),[])
      assert.deepEqual(await check((a+b).replaceAll('private-one','new-group')+c+d),[])
      assert.deepEqual(await check(a+b.replace('type=radio','type=radio checked')+c+d),[])
      for (const next of [b.replace('private-one',''),b.replace('name="private-one"',''),b.replace('private-one','PRIVATE-one')]) {
        assert.deepEqual(await check(a+next+c+d),[splitRule])
      }
      assert.deepEqual(await check(a+b+(c+d).replaceAll('private-two','private-one')),[mergeRule])
      const forms='<form id="private-x"></form><form id="private-y"></form>'
      const one=radio('a','same','form="private-x"'),two=radio('b','same','form="private-y"')
      const separate=await read(forms+one+two)
      assert.deepEqual(await check(forms+one+two,separate),[])
      assert.deepEqual(await check(forms+one+two.replace('private-y','private-x'),separate),[mergeRule])
      const hidden='<label for="private-b">开启</label>'+radio('b','private-one','hidden')
      const change=fieldFindings(await read(a+hidden),await read(a+hidden.replace('private-one','other')))
      assert.deepEqual(change.map(f=>f.rule),[splitRule])
      assert.match(change[0]!.locations![1]!.path,/label$/)
      assert.ok(change[0]!.locations![1]!.box)
      for (const attr of ['hidden','disabled','inert']) {
        const off=radio('b','private-one',attr)
        assert.deepEqual(await check(a+off.replace('private-one','other'),await read(a+off)),[])
      }
      const fake='<span role="radio" aria-checked="false" name="one">测试</span>'
      assert.deepEqual(await check(fake.replace('one','two')+fake,await read(fake+fake)),[])
    } finally {await page.context().close()}
  })
})

test('大组拆开只提示一对，重排后沿用原选项定位，修复后识别另一组的新变化',async()=>{
  const {comparisonRow}=await import('../src/comparison-recheck.ts')
  await withBrowser(async b=>{
    const page=await b.newPage()
    try {
      const read=async(split:number,reverse=false)=>{
        const items=Array.from({length:80},(_,i)=>{
          const group=Math.floor(i/40)
          const name=split===group?'option-'+i:'shared-'+group
          return '<input type="radio" data-testid="private-'+i+'" name="'+name+'">'
        })
        await page.setContent('<main>'+(reverse?items.reverse():items).join('')+'</main>')
        return measurePage(page,false,true,'file')
      }
      const before=await read(-1)
      const check=async(group:number,reverse=false)=>{
        const changed=fieldFindings(before,await read(group,reverse)).filter(x=>x.rule.startsWith('field-radio-'))
        assert.deepEqual(changed.map(f=>f.rule),[splitRule])
        const result=comparisonRow('390x844',changed)
        assert.equal(result.targets!.length,1)
        assert.doesNotMatch(JSON.stringify(changed)+JSON.stringify(result),/private-|shared-|option-/)
        return result.targets![0]!.key
      }
      const first=await check(0)
      assert.equal(first,await check(0,true))
      assert.notEqual(first,await check(1))
    } finally {await page.context().close()}
  })
})

test('四个单选框的 15 种分组两两对照，报告的每对选项都能用浏览器点击复现',async()=>{
  const {radioFindings}=await import('../src/radio-groups.ts')
  await withBrowser(async b=>{
    const page=await b.newPage()
    try {
      // 组号按首次出现顺序分配，去掉只改名的等价情况。
      let partitions=[[0]]
      for (let i=1;i<4;i++) partitions=partitions.flatMap(ids=>
        Array.from({length:Math.max(...ids)+2},(_,id)=>[...ids,id]))
      assert.equal(partitions.length,15)
      const samples:{data:ComparedPage;matrix:boolean[][]}[]=[]
      for (const ids of partitions) {
        await page.setContent(ids.map(id=>'<input type="radio" name="group-'+id+'">').join(''))
        const data=await measurePage(page,false,true,'project')
        // 独立依据是选择 B 后 A 的实际状态，不从 name 推导期望结果。
        const matrix=await page.evaluate(()=>{
          const inputs=[...document.querySelectorAll('input')]
          return inputs.map(a=>inputs.map(b=>{
            inputs.forEach(el=>el.checked=false)
            a.click()
            b.click()
            return a===b || !a.checked
          }))
        })
        samples.push({data,matrix})
      }
      for (const a of samples) for (const next of samples) {
        const diff=radioFindings(a.data,next.data)
        for (const [original,current,rule] of [[a,next,mergeRule],[next,a,splitRule]] as const) {
          const groups=new Set<string>()
          original.matrix.forEach((row,i)=>row.forEach((exclusive,j)=>{
            if (!exclusive && current.matrix[i]![j]) groups.add(current.matrix[i]!.join(','))
          }))
          const reported=diff.filter(f=>f.rule===rule)
          assert.equal(reported.length,groups.size)
          for (const f of reported) {
            const [x,y]=f.locations!.map(l=>Number(l.path.match(/nth-of-type\((\d+)\)/)![1])-1)
            assert.equal(original.matrix[x!]![y!],false)
            assert.equal(current.matrix[x!]![y!],true)
            assert.ok(groups.delete(current.matrix[x!]!.join(',')))
          }
        }
      }
    } finally {await page.context().close()}
  })
})
