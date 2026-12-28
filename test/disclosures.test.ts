import { test,after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync,writeFileSync,mkdtempSync,rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
const home=mkdtempSync(join(tmpdir(),'glow-disclosures-'))
process.env.GLOWUI_HOME=home
after(()=>rmSync(home,{recursive:true,force:true}))
const {withBrowser}=await import('../src/browser.ts')
const {measure,measureComparison}=await import('../src/measure.ts')
const {auditPage}=await import('../src/audit.ts')
const {collectControls,semanticFindings,noteVariableControls}=await import('../src/controls.ts')
const {compareFiles,compareSizes}=await import('../src/scene.ts')
const {visualReport}=await import('../src/visual-report.ts')
const source=readFileSync('test/fixtures/pickup-faq.html','utf8')
const single=source.replaceAll(/<details id="private-(east|west)"/g,'$& name="private-shops"')
const text='每天 07:00 至 22:00，松林路 16 号。'
const secret=/private-|07:00|22:00|隔日|重新发送取件码|周一至周六|privatevalue/

test('折叠标题像素和键盘路径不变，依次展开第二项后第一项自动关闭，按组定位复查',async()=>{
  await withBrowser(async browser=>{
    const p=await browser.newPage()
    try {
      for(const html of [source,single]) {
        await p.setContent(html)
        const headers=p.locator('summary')
        await headers.nth(0).press('Enter')
        await headers.nth(1).press('Space')
        assert.deepEqual(await p.locator('details').evaluateAll(list=>list.map(el=>(el as HTMLDetailsElement).open)),[html===source,true,false])
      }
    } finally {await p.context().close()}
  })
  const a=join(home,'a.html'),b=join(home,'b.html')
  writeFileSync(a,source)
  writeFileSync(b,single)
  const report=await compareFiles(a,b,[],'390x844',{visual:true})
  assert.equal(report.visual!.pixels,0)
  assert.ok(report.keyboard!.rows.every(r=>r.issues.length===0))
  assert.equal(report.verdict,'manual')
  assert.deepEqual(report.findings.map(f=>f.rule),['details-exclusive'])
  const [issue]=report.findings
  assert.match(issue!.message,/第 1 和第 2 个.*自动收起/)
  assert.deepEqual(issue!.locations!.map(l=>l.annotation),['panelA','panelB'])
  assert.ok(issue!.locations!.every(l=>l.box && l.path.endsWith(' > summary')))
  const offline=visualReport(report)
  assert.match(offline,/查看标题 A[\s\S]*查看标题 B[\s\S]*#vd-after/)
  assert.match(offline,/复查方法.*空格/)
  assert.doesNotMatch(JSON.stringify(report)+offline,secret)
  const reverse=await compareFiles(b,a,[],'390x844',{tabs:0})
  assert.deepEqual(reverse.findings.map(f=>f.rule),['details-independent'])
  const done=await compareSizes(a,a,[],[],{against:report.recheck})
  assert.equal(done.verdict,'pass')
  assert.deepEqual(done.delta!.absent,[{rule:'details-exclusive',size:'390x844',count:1}])
})

test('直接文字和段落写法都不会泄漏折叠内容，区分文字变化、完全空白和仍有非文字内容',async()=>{
  const a=join(home,'raw.html'),b=join(home,'next.html')
  const plain=source.replace('<p>'+text+'</p>',text)
  for(const [base,next,rule] of [
    [source,source.replace(text,''),'details-empty'],
    [plain,plain.replace(text,'隔日送达'),'details-content'],
    [plain,plain.replace(text,'<svg aria-label="路线图"></svg>'),'details-content'],
    [plain,source,''],
  ] as const){
    writeFileSync(a,base)
    writeFileSync(b,next)
    const report=await compareFiles(a,b,[],'390x844',{visual:true,tabs:0})
    assert.equal(report.visual!.pixels,0)
    assert.deepEqual(report.findings.map(f=>f.rule),rule?[rule]:[])
    assert.equal(report.verdict,rule==='details-empty'?'fail':rule?'manual':'pass')
    assert.doesNotMatch(JSON.stringify(report)+visualReport(report),secret)
  }
})

test('按有效标题和非空名称判断，能识别重排、缺省标题和动态页面，检查不展开面板',async()=>{
  await withBrowser(async browser=>{
    const p=await browser.newPage()
    try {
      const read=async(html:string)=>{
        await p.setContent(html)
        await p.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))))
        await p.evaluate(()=>{
          for(const event of ['toggle','beforetoggle','click','focus'])
            document.addEventListener(event,()=>document.body.dataset.event=event,true)
        })
        const {m}=await measureComparison(p)
        await auditPage(p)
        const controls=await collectControls(p,m)
        assert.ok(controls)
        assert.equal(await p.locator('body').getAttribute('data-event'),null)
        assert.doesNotMatch(JSON.stringify(controls),secret)
        return controls
      }
      await p.setContent('<main><details><summary>时间</summary>07:00</details></main>')
      assert.doesNotMatch(JSON.stringify(await measure(p)),secret)
      const base=await read(source)
      assert.equal(base.length,3)
      const changes=async(html:string,old=base)=>semanticFindings(old,await read(html)).filter(f=>f.rule.startsWith('details-')).map(f=>f.rule)
      assert.deepEqual(await changes(source.replaceAll('<details','<details name=""')),[])
      assert.deepEqual(await changes(single.replace('private-shops','Private-shops')),[])
      assert.deepEqual(await changes(source.replace(text,text+'<input value="privatevalue"><script type="application/json">"privatevalue"</script>')),[])
      const grouped=await read(single)
      assert.deepEqual(await changes(single.replaceAll('private-shops','group-24'),grouped),[])
      assert.deepEqual(await changes(source.replace('<details','<details open')),['details-open'])
      const parts=single.match(/<details[\s\S]*?<\/details>/g)!
      assert.deepEqual(await changes(parts.reverse().join(''),grouped),[])
      assert.deepEqual(await changes(single,base.map(({disclosure,...old})=>old)),[])
      const demo='<details>甲</details><details>乙</details>'
      assert.deepEqual(await changes(demo.replaceAll('<details','<details name="test"'),await read(demo)),['details-exclusive'])
      const doubled='<details><summary>标题</summary><summary>额外文字</summary>其他</details>'
      assert.equal((await read(doubled)).length,1)
      noteVariableControls(base,await read(source.replace(text,'明天')))
      assert.deepEqual(await changes(source.replace(text,'')),['details-variable'])
      assert.deepEqual(await changes(single),['details-exclusive'])
      noteVariableControls(grouped,await read(source))
      assert.deepEqual(await changes(source,grouped),['details-variable'])
    } finally {await p.context().close()}
  })
})

test('跨次复查只保留正文摘要，标题换位置后仍能比对同一组并导出',async()=>{
  const {fit,repeatFit}=await import('../src/pipeline.ts')
  const {caseDir,fitDir,saveCase,loadCase}=await import('../src/store.ts')
  const {saveReport}=await import('../src/report.ts')
  const id='pickup-faq',size={width:390,height:844}
  saveCase({id,title:id,source:{kind:'html',path:'index.html'},viewport:{...size,scale:1},locked:[],platform:'web'})
  const file=join(caseDir(id),'index.html')
  writeFileSync(file,source)
  await fit(id,undefined,[size])
  const json=readFileSync(join(fitDir(id),'390x844','result.json'),'utf8')
  const panel=JSON.parse(json).controls[0].disclosure
  assert.match(panel.key,/^[a-f0-9]{64}$/)
  assert.doesNotMatch(json,secret)
  const panels=single.match(/<details[\s\S]*?<\/details>/g)!
  writeFileSync(file,single.replace(/<details[\s\S]*?<\/details>/g,()=>panels.pop()!))
  const [first]=await repeatFit(id,id)
  assert.equal(first!.delta!.added.count,1)
  assert.deepEqual(first!.findings.map(f=>f.rule),['details-exclusive'])
  assert.match(first!.findings[0]!.message,/第 3 和第 2 个/)
  const html=readFileSync(saveReport(loadCase(id),undefined,true),'utf8')
  assert.doesNotMatch(html,secret)
  assert.ok(!html.includes(panel.key))
  assert.match(html,/查看标题 A[\s\S]*查看标题 B/)
})

test('不同父容器、空格、大小写与缺省名称的分组判断和实际展开结果一致',async()=>{
  await withBrowser(async browser=>{
    const p=await browser.newPage()
    try {
      const names=[null,'',' ','A','A ','a','B','A',' ','A ','a','B']
      await p.setContent(names.map((name,i)=>'<div><details'+(name===null?'':' name="'+name+'"')+'><summary>位置 '+i+'</summary>正文</details></div>').join(''))
      const {m}=await measureComparison(p)
      await auditPage(p)
      const panels=(await collectControls(p,m))!.map(c=>c.disclosure!.group)
      assert.equal(panels.length,names.length)
      const actual=await p.evaluate(()=>{
        const sections=[...document.querySelectorAll('details')]
        return sections.map(a=>sections.map(b=>{
          a.open=true
          if (a===b) return true
          b.open=true
          return !a.open
        }))
      })
      assert.deepEqual(panels.map(a=>panels.map(b=>a===b)),actual)
    } finally {await p.context().close()}
  })
})
