import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,writeFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {compareSizes} from '../src/scene.ts'
import {comparisonChecklist} from '../src/comparison-checklist.ts'
import {visualReport} from '../src/visual-report.ts'

const rule='tab-backtrack'
function files(t:{after:(fn:()=>void)=>void}) {
  const dir=mkdtempSync(join(tmpdir(),'glow-tabs-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  return [join(dir,'a.html'),join(dir,'b.html')] as const
}

test('仅小屏用 CSS 交换两行，标出实际 Tab 回跳的两端。复查以连续两步为一项，截断和跳过均不推断',async t=>{
  const [a,b]=files(t)
  const original=readFileSync('test/fixtures/course-bookings.html','utf8')
  const flipped=original.replace('</style>','@media(max-width:450px){ul{display:flex;flex-direction:column} li:last-child{order:-1}}</style>')
  writeFileSync(a,original)
  writeFileSync(b,flipped)
  const first=await compareSizes(a,b,[],['390x844','820x900'],{visual:true})
  const jumps=first.results.flatMap(r=>r.findings.filter(f=>f.rule===rule))
  assert.equal(jumps.length,1)
  const [jump]=jumps
  assert.equal(jump.level,'warn')
  assert.match(jump.message,/3.*4.*上/)
  assert.deepEqual(jump.locations?.map(l=>l.annotation),['tabFrom','tabTo'])
  const [from,to]=jump.locations!
  assert.match(from.path,/li:nth-of-type\(1\).*button$/)
  assert.match(to.path,/li:nth-of-type\(2\).*a$/)
  assert.ok(from.box!.y>to.box!.y)
  assert.deepEqual(first.results.find(r=>r.size==='390x844')!.keyboard!.rows.map(r=>r.issues),[[],[],[],[rule],[],[]])
  const report=visualReport(first)
  assert.match(comparisonChecklist(first),/Tab 3 → Tab 4/)
  assert.match(report,/查看上一步焦点/)
  assert.match(report,/查看下一步焦点/)
  assert.doesNotMatch(report+JSON.stringify(first),/booking-clay|booking-print|ticket\/clay/)
  const again=await compareSizes(a,b,[],[],{against:first.recheck})
  assert.deepEqual(again.delta!.kept.filter(i=>i.rule===rule),[{size:'390x844',rule,count:1}])
  for (const tabs of [0,3,4]) {
    const {results:[r]}=await compareSizes(a,b,[],['390x844'],{tabs})
    assert.equal(r.findings.some(f=>f.rule===rule),tabs===4)
  }
  writeFileSync(a,flipped)
  assert.ok(!(await compareSizes(a,b,[],['390x844'])).results[0].findings.some(f=>f.rule===rule))
})

test('同排按容器方向判断，换行、多列、固定栏、正 tabindex 变序不重复报回跳',async t=>{
  const [a,b]=files(t)
  const page=(css:string,tab='')=>'<!doctype html><html lang="zh"><title>操作</title><style>button{width:96px;height:44px} main{display:flex;gap:8px}'+css+'</style><main id="private-row"><button id="private-one">一</button><button '+tab+'>二</button></main></html>'
  const check=async(css:string,tab='')=>{
    writeFileSync(a,page(''))
    writeFileSync(b,page(css,tab))
    const {results:[r]}=await compareSizes(a,b,[],['390x500'])
    return r.findings.filter(f=>f.rule===rule || f.rule==='tab-order')
  }
  assert.deepEqual(await check('main{direction:rtl}'),[])
  assert.match((await check('main{direction:rtl;flex-direction:row-reverse}'))[0].message,/右/)
  assert.match((await check('main{display:grid;grid-template-columns:1fr 1fr}button:first-child{order:2}'))[0].message,/左/)
  assert.deepEqual(await check('main{width:100px;flex-wrap:wrap}'),[])
  assert.deepEqual(await check('main{display:grid;grid-template-columns:1fr 1fr}button:first-child{grid-area:2/1}button:last-child{grid-area:1/2}'),[])
  assert.deepEqual(await check('main{position:fixed;flex-direction:row-reverse}'),[])
  assert.deepEqual((await check('','tabindex="1"')).map(f=>f.rule),['tab-order'])
})

test('两次跨屏回跳按按键前的截图定位，焦点和位移提示使用结构路径',async t=>{
  const [a,b]=files(t)
  const page=(flow:string)=>'<!doctype html><html lang="zh"><title>页面</title><style>body{display:flex;flex-direction:'+flow+
    ';gap:550px}button{width:100px;height:44px}</style><button id="private-first">第一项</button>'+
    '<button id="private-second">第二项</button><button id="private-third">第三项</button></html>'
  writeFileSync(a,page('column'))
  writeFileSync(b,page('column-reverse'))
  const report=await compareSizes(a,b,[],['390x500'],{visual:true})
  const {findings}=report.results[0]
  assert.equal(findings.find(f=>f.rule==='layout-shift')?.locations?.[0].path,'body > button:nth-of-type(1)')
  const jumps=findings.filter(f=>f.rule===rule)
  assert.deepEqual(jumps.map(f=>f.locations?.map(l=>[l.tabStep,!!l.box])),[
    [[1,false],[2,false]],[[2,false],[3,true]],
  ])
  assert.doesNotMatch(JSON.stringify(report)+visualReport(report),/private-/)
})
