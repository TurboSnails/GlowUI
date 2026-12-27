import {test} from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {mkdtempSync,writeFileSync,readFileSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import { comparisonDelta, comparisonRecord, verifiedRecord } from '../src/comparison-recheck.ts'
const run=(...args:string[])=>spawnSync(process.execPath,['src/cli.ts','check',...args],{encoding:'utf8'})
const original=readFileSync('test/fixtures/order-links.html','utf8')
const at=(rule:string)=>original.replace('</style>',rule+'</style>')
const first=at('@media(width:767px){body::after{content:"";display:block;height:1px;width:850px}}')
const hidden=at('body::after{content:"";display:block;height:1px;width:max(0px,850px - 100 * abs(100vw - 767px))}')

test('按宽高和规则对照，重复发现只记一次，同宽不同高分开计数，缺测不能算作未检出',()=>{
  const row=(size:string,...rules:string[])=>({size,findings:rules.map(rule=>({rule,level:'fail' as const,message:'忽略正文'}))})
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
