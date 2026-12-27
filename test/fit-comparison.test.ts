import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { FitRecord } from '../src/store.ts'
import type { Finding } from '../src/check.ts'

const home = mkdtempSync(join(tmpdir(),'glowui-repeat-'))
process.env.GLOWUI_HOME = home
after(() => rmSync(home,{recursive:true,force:true}))
const { compareFit, comparisonText, comparisonExamples, issueIndex, lastBatch } = await import('../src/fit-comparison.ts')
const { fit, repeatFit } = await import('../src/pipeline.ts')
const { saveCase, caseDir, fitDir } = await import('../src/store.ts')
const record = (findings: Finding[] = []): FitRecord => ({screen:1,checkedAt:123,shot:true,findings})
const example = readFileSync(new URL('./fixtures/container-orders.html', import.meta.url),'utf8')
const fixed = example.replace('max-width: 519px','width < 519px')
const page = (id:string, text:string) => {
  saveCase({id,title:id,source:{kind:'html',path:'orders.html'},viewport:{width:390,height:844,scale:1},locked:[],platform:'web'})
  const file = join(caseDir(id),'orders.html')
  writeFileSync(file,text)
  return file
}

test('同规则按完整路径逐一配对，计数相同但第四处变化也要报，不保留原始目标值', () => {
  const issues = (paths:string[]) => issueIndex([], [{id:'button-name',help:'',nodes:paths.map(path=>({key:'private-id',location:{path}}))}])
  const old = issues(['a','b','c','d','a'])
  const next = issues(['b','a','c','e','a'])
  const delta = compareFit({...record(),issues:old},{...record(),issues:next})
  assert.deepEqual([delta.added.count,delta.kept.count,delta.absent.count],[1,4,1])
  assert.deepEqual(delta.added.examples,[{rule:'axe-button-name',paths:['e']}])
  assert.deepEqual(delta.absent.examples.map(x=>x.paths),[['d']])
  assert.equal(delta.kept.examples.length,3)
  assert.doesNotMatch(JSON.stringify([old,delta]),/private-id/)
  const overlap = (a:string,b:string): Finding => ({rule:'text-overlap',level:'warn',message:'遮挡',locations:[{path:a},{path:b}]})
  assert.equal(compareFit(record([overlap('a','b')]),record([overlap('b','a')])).kept.count,1)
})

test('横向溢出按页面计，换了边缘元素仍报告两次测量值，缺少证据不能宣称消失', () => {
  const overflow = (n:number) => record([{rule:'overflow-x',level:'fail',message:'横向溢出 '+n+'px',locations:[{path:'p'+n}]}])
  assert.match(comparisonText(compareFit(overflow(120),overflow(30))), /新增 0 · 仍存在 1 · 本次未检出 0.*120px → 30px/)
  const warn = (rule:string,message='') => record([{rule,level:'warn',message}])
  for (const previous of [
    {...overflow(120),shot:false}, {...overflow(120),screen:2}, warn('empty'),warn('external-request'),
    warn('axe-label','5 处无障碍问题'),warn('text-overlap','同类问题共 6 处'),warn('unstable_page'),
  ]) {
    const delta = compareFit(previous, record())
    assert.ok(delta.reason)
    assert.equal(delta.absent.count,0)
  }
  assert.ok(compareFit({...record(),settings:'a'},{...record(),settings:'b'}).reason)
})

test('CLI 用旧记录最近一批复查新文件，保留消失的切换点、原图和新图，普通检查清除旧对照', async () => {
  const cli = (...args:string[]) => spawnSync(process.execPath,['src/cli.ts',...args],{encoding:'utf8'})
  page('shop',example); page('revision',fixed)
  await fit('shop',undefined,[{width:800,height:700}],'dark')
  await fit('shop',undefined,[638,639,640].map(width=>({width,height:900})))
  const before = join(fitDir('shop'),'639x900','after.png')
  const png = readFileSync(before)
  const checked = cli('fit','revision','--against','shop','--json')
  assert.equal(checked.status,0,checked.stdout+checked.stderr)
  const results = JSON.parse(checked.stdout).results
  assert.deepEqual(results.map((x:any)=>x.size),['638x900','639x900','640x900'])
  assert.deepEqual(results[1].delta.overflow,{from:61,to:0})
  const dir = join(fitDir('revision'),'639x900')
  assert.deepEqual(readFileSync(join(dir,'before.png')),png)
  assert.notDeepEqual(readFileSync(join(dir,'after.png')),png)
  assert.deepEqual(readFileSync(before),png)
  const html = (images:boolean) => readFileSync(cli('report','revision',...images?['--images']:[]).stdout.trim(),'utf8')
  assert.match(html(false),/本次未检出 1.*61px → 0px/)
  assert.doesNotMatch(html(false),/data:image|800×700/)
  const attached = html(true)
  assert.equal(attached.match(/data:image\/png;base64,/g)?.length,6)
  assert.match(attached,/<figcaption>对照<\/figcaption>[\s\S]*<figcaption>本次<\/figcaption>/)
  for (const args of [['--dark'],['--size','380x700'],['--breakpoints'],['--fix'],['run']]) {
    assert.equal(cli('fit','revision','--against','shop',...args).status,1)
  }
  await fit('revision',undefined,[{width:639,height:900}])
  assert.ok(!existsSync(join(dir,'before.png')))
  assert.ok(!JSON.parse(readFileSync(join(dir,'result.json'),'utf8')).delta)
})

test('同一记录复查保留原深色、宽高，拒绝过期批次，中途停止不改动旧结果，缺图降级', async () => {
  const file = page('local',example)
  await fit('local',undefined,[320,638,639,640].map(width=>({width,height:900})),'dark')
  const {latest} = lastBatch('local')
  const dir = join(fitDir('local'),'639x900-dark')
  const saved = () => ['result.json','after.png'].map(name=>readFileSync(join(dir,name)))
  const old = saved()
  writeFileSync(file,fixed)
  assert.throws(() => repeatFit('local','local',undefined,latest-1),/已更新/)
  await assert.rejects(repeatFit('local','local',done=>{if(done===3) throw Error('已停止')}),/已停止/)
  assert.deepEqual(saved(),old)
  assert.ok(!existsSync(join(dir,'before.png')))
  rmSync(join(fitDir('local'),'320x900-dark','after.png'))
  const result = await repeatFit('local','local',undefined,latest)
  assert.equal(result.length,4)
  assert.match(result[0]!.delta?.reason ?? '',/截图缺失/)
  assert.equal(result[2]!.size,'639x900-dark')
  assert.equal(result[2]!.delta?.absent.count,1)
  assert.deepEqual(readFileSync(join(dir,'before.png')),old[1])
  assert.notEqual(lastBatch('local').latest,latest)
})

test('批次内有尺寸结果丢失不能静默跳过',async () => {
  page('partial',example)
  await fit('partial',undefined,[638,639,640].map(width=>({width,height:900})))
  rmSync(join(fitDir('partial'),'639x900','result.json'))
  assert.throws(()=>lastBatch('partial'),/不完整/)
})

const shipping = readFileSync(new URL('./fixtures/shipping.html', import.meta.url),'utf8')
const complete = shipping.replace('width <= 639px','width < 639px')
test('只在切换处丢失发货操作，首查和复查均须提醒，正常换布局不提醒', async () => {
  page('split', shipping); page('joined', complete)
  const sizes = [640,638,639].map(width=>({width,height:900}))
  const checked = await fit('split',undefined,sizes)
  assert.deepEqual(checked.map(x=>x.findings.map(f=>f.rule)),[[],[],['control-gap']])
  assert.match(checked[2]!.findings[0]!.message,/638.*640/)
  const output = await repeatFit('joined','split')
  assert.ok(output.every(x=>!x.findings.length))
  assert.equal(output[1]!.delta?.absent.count,1)
  const next = await repeatFit('split','joined')
  assert.equal(next[1]!.delta?.added.count,1)
  assert.equal(next[1]!.findings.length,1)
  assert.match(comparisonExamples(next[1]!.delta!)[0]!,/638px 路径.*button:nth-of-type\(1\)/)
  assert.match(next[1]!.findings[0]!.locations![0]!.path,/button:nth-of-type\(2\)/)
  assert.equal(next[1]!.findings[0]!.locations?.[0]?.source,'previous')
  assert.ok(next[1]!.findings[0]!.locations?.[0]?.box)
})

test('复查按角色和名称逐一匹配，忽略改序和纵向移动，识别同数替换、禁用和裁切，不存名称或表单值', async () => {
  const build = (html:string) => '<!doctype html><html lang="zh-CN"><title>测试</title><style>button,input{margin:5px}</style><main><h1>工作台</h1>'+html+'</main></html>'
  const shared = '<label>用户邮箱<input value="MAIL-SECRET"></label><div inert><button>未启用</button></div>'
  const file = page('actions',build(shared+'<button id="private-action">旧操作</button><button>撤销</button><button>锁定</button><button>调整</button><a href="/secret-token">详情</a><button>撤销</button>'))
  const dir = join(fitDir('actions'),'640x700')
  await fit('actions',undefined,[{width:640,height:700}])
  const original = readFileSync(join(dir,'result.json'),'utf8')
  assert.doesNotMatch(original,/private-action|旧操作|调整|撤销|用户邮箱|MAIL-SECRET|secret-token/)
  assert.equal(JSON.parse(original).controls.length,7)
  writeFileSync(file,build(shared.replace('MAIL-SECRET','changed')+'<button>新操作</button><button>撤销</button><button disabled>锁定</button><div style="overflow:hidden;width:0"><button>调整</button></div><div style="margin-top:990px"><a href="/detail" aria-label="详情">详情</a></div>'))
  const result = (await repeatFit('actions','actions'))[0]!
  assert.equal(result.delta?.added.count,5,JSON.stringify(result))
  const lost = result.findings.filter(f=>f.rule==='control-missing')
  assert.equal(lost.length,4)
  assert.ok(lost.every(f=>f.locations?.[0]?.source==='previous' && f.locations[0].box))
  assert.match(lost[3]!.locations![0]!.path,/button:nth-of-type\(5\)/)
  const again = (await repeatFit('actions','actions'))[0]!
  assert.equal(again.delta?.absent.count,0)
  assert.deepEqual(again.findings.map(f=>f.rule),['text-clipped'])
  assert.equal(again.delta?.kept.count,1)
})

test('同高同配色且两侧均可核对时才检查窄区间，缺图和旧版记录不推断操作变化', async () => {
  const {reviewOriginal} = await import('../src/fit-comparison.ts')
  const control = {key:'a',role:'link' as const,location:{path:'body > a'}}
  const left = {...record(),size:'638x900',controls:[control,control,control]}
  const middle = {...record(),size:'639x900',controls:[control],issues:[]}
  const right = {...record(),size:'644x900',controls:[control,control]}
  const rows = [left,middle,right]
  assert.equal(reviewOriginal(rows,middle).findings.length,1)
  for (const other of [{size:'645x900'},{size:'640x901'},{size:'640x900-dark'},{controls:[control]},{findings:[{rule:'external-request',level:'warn' as const,message:''}]}]) {
    assert.deepEqual(reviewOriginal([left,middle,{...right,...other}],middle).findings,[])
  }
  const skipped = reviewOriginal([middle],middle,record())
  assert.equal(skipped.delta?.controlsSkipped,true)
  assert.equal(skipped.delta?.added.count,0)
  assert.match(comparisonText(skipped.delta!),/未对照操作入口/)
  assert.equal(reviewOriginal([middle],middle,{...left,shot:false}).findings.length,0)
  assert.equal(reviewOriginal([middle],middle,{...left,findings:[{rule:'covered',level:'warn',message:''}]}).findings.length,0)
})

test('复查识别非空名称互换和改名，标记新版位置且不重复算作入口丢失', async ()=>{
  const volume = readFileSync(new URL('./fixtures/volume-controls.html',import.meta.url),'utf8')
  const file = page('volume',volume)
  await fit('volume',undefined,[{width:390,height:844}])
  writeFileSync(file,volume.replace(/降低|提高/g,s=>s==='降低'?'提高':'降低'))
  const swapped = (await repeatFit('volume','volume'))[0]!
  assert.deepEqual(swapped.findings.map(f=>f.rule),['control-name','control-name'])
  assert.equal(swapped.delta?.added.count,2)
  assert.ok(swapped.findings.every(f=>f.locations?.[0]?.box && !f.locations[0].source))
  writeFileSync(file,volume.replace('降低音量','提高音量').replace('提高音量">+','private-other">+'))
  const changed = (await repeatFit('volume','volume'))[0]!
  assert.deepEqual(changed.findings.map(f=>f.rule),['control-name'])
  assert.equal(changed.delta?.added.count,1)
  const record = readFileSync(join(fitDir('volume'),'390x844','result.json'),'utf8')
  assert.doesNotMatch(record,/降低音量|提高音量|private-other/)
  const {saveReport} = await import('../src/report.ts')
  const {loadCase} = await import('../src/store.ts')
  const html = readFileSync(saveReport(loadCase('volume'),undefined,true),'utf8')
  assert.match(html,/无障碍名称变化/)
  assert.doesNotMatch(html,/降低音量|提高音量|private-other|textKey/)
  for (const {key,textKey} of JSON.parse(record).controls) {
    assert.ok(!html.includes(key) && !html.includes(textKey))
  }
  assert.deepEqual((await repeatFit('volume','volume'))[0]!.findings,[])
})

test('复查只计一次读屏说明变化，旧记录缺少说明时不推断，报告不保存说明原文或摘要',async()=>{
  const original=readFileSync(new URL('./fixtures/pickup-code.html',import.meta.url),'utf8')
    .replace('<p id="private-hint">','<p hidden id="private-hint">private-instructions ')
  const file=page('instructions',original)
  const stored=join(fitDir('instructions'),'390x844','result.json')
  await fit('instructions',undefined,[{width:390,height:844}])
  const json=readFileSync(stored,'utf8')
  const baseline=JSON.parse(json)
  const key=baseline.controls[0].description.key
  assert.match(key,/^[0-9a-f]{64}$/)
  assert.doesNotMatch(json,/private-|取件短信/)
  writeFileSync(file,original.replace(' aria-describedby="private-hint"',''))
  const result=(await repeatFit('instructions','instructions'))[0]!
  assert.equal(result.delta?.added.count,1)
  assert.deepEqual(result.findings.map(f=>f.rule),['control-description'])
  assert.equal(result.findings[0]!.locations![0]!.source,'previous')
  const {saveReport}=await import('../src/report.ts')
  const {loadCase}=await import('../src/store.ts')
  const html=readFileSync(saveReport(loadCase('instructions'),undefined,true),'utf8')
  assert.match(html,/查看原控件/)
  assert.ok(!html.includes(key))
  assert.doesNotMatch(html,/private-|取件短信/)
  assert.deepEqual((await repeatFit('instructions','instructions'))[0]!.findings,[])
  writeFileSync(file,original)
  await fit('instructions',undefined,[{width:390,height:844}])
  const legacy=JSON.parse(readFileSync(stored,'utf8'))
  delete legacy.controls[0].description
  writeFileSync(stored,JSON.stringify(legacy))
  writeFileSync(file,original.replace(' aria-describedby="private-hint"',''))
  assert.deepEqual((await repeatFit('instructions','instructions'))[0]!.findings,[])
})
