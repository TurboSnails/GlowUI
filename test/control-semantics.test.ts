import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { compareFiles } from '../src/scene.ts'
import { openStatic, withBrowser } from '../src/browser.ts'

const volume = readFileSync(new URL('./fixtures/volume-controls.html',import.meta.url),'utf8')
const files = (t:TestContext, before:string, after:string) => {
  const dir = mkdtempSync(join(tmpdir(),'glowui-names-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const a = join(dir,'before.html'), b = join(dir,'after.html')
  writeFileSync(a,before)
  writeFileSync(b,after)
  return {a,b,visual:join(dir,'report.html')}
}

test('两个按钮的非空名称对调，像素和 Tab 路径不变也应逐个提示并保护名称', async t=>{
  const swapped = volume.replace(/降低|提高/g,s=>s==='降低'?'提高':'降低')
  const {a,b,visual} = files(t,volume,swapped)
  await withBrowser(async browser=>{
    for (const html of [volume,swapped]) {
      const {page} = await openStatic(browser,html,{width:390,height:844})
      try {
        const tree = await page.locator('section').ariaSnapshot()
        assert.deepEqual([...tree.matchAll(/button "([^"]+)"/g)].map(x=>x[1]),html===volume?['降低音量','提高音量']:['提高音量','降低音量'])
      } finally { await page.context().close() }
    }
  })
  const cli = spawnSync(process.execPath,['src/cli.ts','check',a,b,'--size','390x844','--visual',visual,'--json'],{encoding:'utf8'})
  assert.equal(cli.status,3,cli.stdout.slice(0,250)+cli.stderr)
  const data = JSON.parse(cli.stdout)
  assert.equal(data.verdict,'manual')
  assert.equal(data.visual.pixels,0)
  assert.deepEqual(data.findings.map((f:{rule:string})=>f.rule),['control-name','control-name'])
  assert.match(data.findings[0].message,/第 1 个按钮.*第 2 个互换/)
  assert.match(data.findings[1].message,/第 2 个按钮.*第 1 个互换/)
  assert.ok(data.findings[0].locations[0].box.x<data.findings[1].locations[0].box.x)
  assert.doesNotMatch(cli.stdout+readFileSync(visual,'utf8'),/降低音量|提高音量|textKey/)
  await withBrowser(async browser=>{
    const page=await browser.newPage({javaScriptEnabled:false,viewport:{width:390,height:844}})
    try {
      await page.goto(pathToFileURL(visual).href)
      const links=page.locator('.vd-findings summary')
      // Playwright 的 ARIA 快照会把原生 summary 简化为普通文本，直接检查 Chrome 的展开控件。
      const session=await page.context().newCDPSession(page)
      const tree=await session.send('Accessibility.getFullAXTree')
      const names=tree.nodes.filter(node=>node.role?.value==='DisclosureTriangle').map(node=>node.name?.value)
      for (const n of [1,2]) {
        const link=links.nth(n-1)
        await link.press('Enter',{timeout:3500})
        assert.ok(names.some(name=>name.includes('查看改后位置') && name.includes('第 '+n+' 个按钮')))
        assert.ok(await link.locator('..').locator('svg').isVisible())
      }
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390)
    } finally { await page.context().close() }
  })
})

test('按计算后的名称比较，隐藏引用、空格和等价标注不产生额外提醒', async t=>{
  const before = volume.replace('aria-label="降低音量"','aria-labelledby="private-name"').replace('</main>','<span hidden id="private-name">保存   草稿</span></main>')
  const {a,b} = files(t,before,volume.replace('降低音量','保存 草稿'))
  assert.equal((await compareFiles(a,b,[],'390x844')).verdict,'pass')
  writeFileSync(b,before.replace('保存   草稿','private-replacement'))
  const changed = await compareFiles(a,b,[],'390x844')
  assert.deepEqual(changed.findings.map(f=>f.rule),['control-name'])
  assert.doesNotMatch(JSON.stringify(changed),/private-|草稿/)
})

test('角色变化只提醒一次，跳过禁用的按钮和可见文字变化', async t=>{
  const before = volume.replace('<button aria-label="降低音量">−</button>','<div tabindex="0" role="button" aria-label="private-original">−</div>').replace('aria-label="提高音量"','disabled aria-label="提高音量"')
  const {a,b} = files(t,before,before.replace('role="button"','role="link"').replace('private-original','private-changed').replace('提高音量','降低音量'))
  const result = await compareFiles(a,b,[],'390x844')
  assert.deepEqual(result.findings.map(f=>f.rule),['control-role'])
  assert.match(result.findings[0]!.message,/按钮.*链接/)
  assert.doesNotMatch(JSON.stringify(result),/private-/)
  writeFileSync(b,before.replace('private-original','private-changed').replace('−','新'))
  assert.ok(!(await compareFiles(a,b,[],'390x844')).findings.some(f=>f.rule==='control-name'))
})

test('有稳定 ID 的同形按钮调序不误报，动态标注、旧记录和采集失败分别处理',async t=>{
  const before = volume.replace('aria-label="降低音量"','id="private-down" aria-label="降低音量"')
    .replace('aria-label="提高音量"','id="private-up" aria-label="提高音量"').replace(/>[−+]</g,'><')
  const after = before.replace(/down|up|降低|提高/g,s=>s==='down'?'up':s==='up'?'down':s==='降低'?'提高':'降低')
  const {a,b}=files(t,before,after)
  const result=await compareFiles(a,b,[],'390x844')
  assert.ok(!result.findings.some(f=>f.rule==='control-name'),JSON.stringify(result.findings))
  const {semanticFindings,noteVariableControls}=await import('../src/controls.ts')
  const old={role:'button' as const,location:{path:'body > button'},key:'x'}
  const first={...old,named:true,textKey:'same'}, second={...first,key:'y'}
  assert.deepEqual(semanticFindings([old],[second]),[])
  assert.equal(semanticFindings(undefined,[])[0]!.rule,'controls-unavailable')
  noteVariableControls([first],[second])
  assert.equal(semanticFindings([first],[second])[0]!.rule,'control-variable')
})

test('重复名称和三方轮换都不猜测两两互换',async()=>{
  const {semanticFindings}=await import('../src/controls.ts')
  const controls=(keys:string[])=>keys.map((key,i)=>({
    role:'button' as const,location:{path:'body > button:nth-of-type('+(i+1)+')'},key,named:true,textKey:String(i),
  }))
  for (const [from,to] of [
    [['a','b','a'],['b','a','a']],
    [['a','b','c'],['b','c','a']],
    [['a','b','c'],['b','a','b']],
  ]) {
    const findings=semanticFindings(controls(from!),controls(to!))
    assert.ok(findings.length>=2 && findings.every(f=>!f.message.includes('互换')))
  }
})
