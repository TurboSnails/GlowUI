import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { spawnSync } from 'node:child_process'
import { withBrowser } from '../src/browser.ts'
import { measurePage } from '../src/measure.ts'
import { noteVariableSubmissions, submissionFindings } from '../src/form-submission.ts'
import { compareFiles, compareSizes } from '../src/scene.ts'

const base=readFileSync('test/fixtures/delivery-form.html','utf8')
  .replace('method="post"','method="post" action="/booking/save" enctype="multipart/form-data"')
const edited=base.replace('<button ','<button formaction="/booking/draft?channel=private-source" formenctype="text/plain" formtarget="_blank" ')
const secrets=/private-|\/booking\/|演示客户甲|到达前请先联系/

test('预约按钮像素与 Tab 路径不变，覆盖提交地址、窗口和编码仍会阻止通过，正文和地址不进报告',t=>{
  const dir=mkdtempSync(join(tmpdir(),'glow-submit-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const a=join(dir,'a.html'),b=join(dir,'b.html'),out=join(dir,'check.html')
  writeFileSync(a,base)
  writeFileSync(b,edited)
  const r=spawnSync(process.execPath,['src/cli.ts','check',a,b,'--size','390x844','--visual',out,'--json'],{encoding:'utf8'})
  assert.equal(r.status,2,r.stderr)
  const data=JSON.parse(r.stdout)
  assert.equal(data.visual.pixels,0)
  assert.deepEqual(data.keyboard.rows.map((row:any)=>row.issues),[[],[],[],[]])
  assert.equal(data.findings.length,1)
  const f=data.findings[0]
  assert.equal(f.rule,'form-destination')
  assert.match(f.message,/按钮 1.*路径.*查询参数.*打开方式.*编码/)
  assert.equal(f.locations[0].path,'body > main > button')
  assert.ok(f.locations[0].box)
  const html=readFileSync(out,'utf8')
  assert.match(html,/查看改后位置/)
  assert.doesNotMatch(r.stdout+html,secrets)
})

test('整页设置由按钮逐项覆盖，遵循空地址、base、GET 查询串、POST 编码与 dialog 规则',async()=>{
  await withBrowser(async browser=>{
    const page=await browser.newPage()
    const visits:string[]=[]
    try {
      await page.route('**/*',route=>{
        visits.push(route.request().url())
        return route.fulfill({contentType:'text/html',body:'<main></main>'})
      })
      await page.goto('https://orders.invalid/entry?old=1')
      const render=async(form:string,button='',head='',mode:'rewrite'|'project'='project')=>{
        await page.setContent(`<!doctype html><html><head>${head}</head><body><form ${form}><input name="action"><input name="method"><input name="target"><input name="enctype"><button ${button}>确认</button></form></body></html>`)
        await page.evaluate(()=>{ for (const type of ['formdata','submit','invalid','click','reset']) document.addEventListener(type,()=>document.body.dataset.event=type,true) })
        const sample=await measurePage(page,false,true,mode)
        assert.equal(await page.locator('body').getAttribute('data-event'),null)
        return sample
      }
      const post=await render('method="POST" action="/book?x=1"')
      const compare=async(...args:Parameters<typeof render>)=>submissionFindings(post,await render(...args))
      assert.deepEqual(await compare('method="post" action="https://ORDERS.invalid:443/a/../book?x=1" target="_SELF" enctype="invalid"'),[])
      assert.deepEqual(await compare('method="get" action="/other" target="_blank" enctype="text/plain"',
        'formmethod="POST" formaction="/book?x=1" formtarget="_self" formenctype="invalid"'),[])
      const head='<base href="https://private-site.invalid/other/" target="private-frame">'
      assert.deepEqual(submissionFindings(await render('method="post"','',head),
        await render('method="post" action="other"','formaction=""',head)),[])
      const changes=await compare('method="post" action="book?x=1#private-fragment"','',head)
      assert.equal(changes.length,1)
      assert.match(changes[0]!.message,/站点或协议.*路径.*片段.*打开方式/)
      assert.doesNotMatch(JSON.stringify(changes),secrets)
      assert.match((await compare('method="post" action="/book?x=2"','','','rewrite'))[0]!.message,/查询参数/)
      assert.deepEqual(submissionFindings(await render('action="/book?x=1"'),await render('action="/book?x=2" enctype="text/plain"')),[])
      assert.deepEqual(submissionFindings(await render('method="dialog"'),await render('method="dialog" action="/other" target="_blank"')),[])
      assert.deepEqual(visits,['https://orders.invalid/entry?old=1'])
    } finally {await page.context().close()}
  })
})

test('仅动态参数的值变动时提示人工确认，稳定参数、参数名或路径变化仍拦截，覆盖按钮和 Enter',async()=>{
  await withBrowser(async browser=>{
    const page=await browser.newPage()
    try {
      const render=async(path:string,button:string)=>{
        await page.setContent(`<!doctype html><form method="post" action="https://orders.invalid/${path}">
          <input name="q">${button}</form>`)
        return measurePage(page,false,true,'project')
      }
      for (const button of ['<button>预约</button>','']) {
        const base=await render('save?id=1&stamp=a',button)
        const other=await render('save?id=1&stamp=b',button)
        assert.equal(submissionFindings(base,other)[0]!.level,'fail')
        noteVariableSubmissions(base,other,'repeat')
        const styled=await render('save?id=1&stamp=c',button)
        noteVariableSubmissions(styled,base,'styled')
        const issues=submissionFindings(styled,other)
        assert.deepEqual(issues.map(f=>[f.rule,f.level]),[['form-variable','warn']])
        const different=await render('save?id=1&order=1',button)
        noteVariableSubmissions(different,base,'styled')
        assert.equal(submissionFindings(different,await render('save?id=1&order=2',button))[0]!.level,'fail')
        for (const address of ['save?id=2&stamp=d','save?id=1&key=d','draft?id=1&stamp=d']) {
          const changed=submissionFindings(styled,await render(address,button))
          assert.deepEqual(changed.map(f=>[f.rule,f.level]),[[button?'form-destination':'form-enter','fail']])
          assert.doesNotMatch(JSON.stringify(changed),/stamp|orders.invalid/)
        }
      }
    } finally {await page.context().close()}
  })
})

test('浏览器实测 Enter 使用表单外的首个隐藏提交按钮，默认 GET 与 POST 覆盖行为一致',async()=>{
  await withBrowser(async browser=>{
    const page=await browser.newPage()
    page.setDefaultTimeout(5000)
    try {
      await page.route('**/*',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><title>local</title>'}))
      const inspect=async(attrs:string)=>{
        await page.goto('https://orders.invalid/entry')
        await page.setContent(`<!doctype html><button hidden form="order" ${attrs}>default</button>
          <form id="order" action="/save?old=1"><input name="q" value="test"><button>save</button></form>`)
        const snapshot=await measurePage(page,false,true,'project')
        const request=page.waitForRequest(req=>req.isNavigationRequest())
        await page.locator('input').press('Enter')
        const sent=await request
        return {snapshot,sent}
      }
      const first=await inspect('')
      assert.equal(first.sent.method(),'GET')
      assert.equal(first.sent.url(),'https://orders.invalid/save?q=test')
      const second=await inspect('formaction="/draft?k=1" formmethod="post" formenctype="text/plain"')
      assert.equal(second.sent.method(),'POST')
      assert.equal(second.sent.url(),'https://orders.invalid/draft?k=1')
      assert.match(second.sent.headers()['content-type']!,/^text\/plain/)
      const issues=submissionFindings(first.snapshot,second.snapshot)
      assert.equal(issues.length,1)
      assert.equal(issues[0]!.rule,'form-enter')
      assert.match(issues[0]!.message,/Enter.*GET.*POST.*路径/)
    } finally {await page.context().close()}
  })
})

test('没有提交按钮或默认按钮发生变化时检查 Enter，禁用的首个按钮不能被第二个替代',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'glow-enter-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const a=join(dir,'a.html'),b=join(dir,'b.html')
  const html=(path:string,extra='')=>`<!doctype html><html lang="zh"><title>搜索</title><main><h1>搜索</h1>
    <form id="search" action="/${path}"><input name="q" aria-label="搜索"></form>${extra}</main></html>`
  const compare=async(left:string,right:string)=>{
    writeFileSync(a,left)
    writeFileSync(b,right)
    return (await compareFiles(a,b,[],'390x844',{tabs:0})).findings.filter(f=>f.rule==='form-enter')
  }
  const changed=await compare(html('one'),html('two'))
  assert.equal(changed.length,1)
  assert.match(changed[0]!.message,/Enter.*路径/)
  assert.match(changed[0]!.locations![0]!.path,/input$/)
  const another='<input form="search" name="r" aria-label="第二项">'
  assert.deepEqual(await compare(html('one',another),html('two',another)),[])
  const x='<button id="first" form="search" formaction="/one">确认</button>'
  const y='<button id="second" form="search" formaction="/two">确认</button>'
  assert.match((await compare(html('x',x+y),html('x',y+x)))[0]!.message,/Enter.*路径/)
  const disabled=x.replace('<button','<button disabled')
  assert.deepEqual(await compare(html('x',disabled+y),html('x',disabled+y.replace('/two','/three'))),[])
  const hidden=x.replace('<button','<button hidden')
  assert.match((await compare(html('x',hidden+y),html('x',hidden.replace('/one','/private-path')+y)))[0]!.message,/Enter.*路径/)
  const next=await compareSizes(a,b,[],['390x844','820x1180'],{tabs:0})
  assert.doesNotMatch(JSON.stringify(next),secrets)
})
