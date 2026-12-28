import {after,test} from 'node:test'
import assert from 'node:assert/strict'
import {existsSync,mkdirSync,mkdtempSync,readFileSync,rmSync,symlinkSync,unlinkSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {PNG} from 'pngjs'
import {spawnSync} from 'node:child_process'
import type {ReadingReport} from '../src/reading.ts'
import type {Case} from '../src/store.ts'

const home=mkdtempSync(join(tmpdir(),'glow-reading-history-'))
process.env.GLOWUI_HOME=home
after(()=>rmSync(home,{recursive:true,force:true}))
const {saveCase,writeJson}=await import('../src/store.ts')
const {readingDir,readingHistory,readingEvidence,loadReading,saveReading}=await import('../src/reading.ts')
const {saveReport}=await import('../src/report.ts')
const report=(width:number,checkedAt:number,dark=false,screen=1):ReadingReport=>({
  width,height:740,screen,dark,checkedAt,tests:[
    {mode:'large',findings:width===320?[{rule:'select-truncated',level:'warn',message:'原时段显示不全',locations:[{path:'body > select',box:{x:12,y:20,w:30,h:5}}]}]:[]},
    {mode:'spacing',findings:[]},
  ],
})
const pictures=(width:number)=>{
  const png=PNG.sync.write(new PNG({width,height:740}))
  return new Map(['normal','large','spacing'].map(key=>[key,png]))
}
test('旧版阅读结果保留为另一组，重查同尺寸只替换该组，按配色、屏次区分，过期图片请求不串图',()=>{
  const id='old', dir=readingDir(id)
  mkdirSync(dir,{recursive:true})
  const old=report(320,1)
  writeJson(join(dir,'report.json'),old)
  for(const [key,data] of pictures(320)) writeFileSync(join(dir,key+'.png'),data)
  writeFileSync(join(dir,'checks.html'),'已分享')
  const put=(r:ReadingReport)=>saveReading(dir,r,pictures(r.width))
  put(report(390,2))
  const [saved]=readingHistory(dir)
  assert.deepEqual(saved.report,old)
  assert.equal(readFileSync(readingEvidence(dir,'normal',saved.key,'1')).readUInt32BE(16),320)
  assert.throws(()=>readingEvidence(dir,'normal',null,'1'))
  assert.throws(()=>readingEvidence(dir,'normal',saved.key,'2'))
  assert.throws(()=>readingEvidence(dir,'normal','../old','1'))
  assert.throws(()=>readingEvidence(dir,'../report',saved.key,'1'))
  put(report(390,3,true))
  put(report(390,4,true,2))
  put(report(320,5))
  put(report(320,6))
  assert.deepEqual(readingHistory(dir).map(r=>r.report.checkedAt),[4,3,2])
  assert.equal(loadReading(id)?.checkedAt,6)
  assert.throws(()=>readingEvidence(dir,'normal',saved.key,'1'))
  assert.equal(readFileSync(join(dir,'checks.html'),'utf8'),'已分享')
  assert.equal(readingHistory(readingDir(id,'run')).length,0)
})
test('保存失败、链接目录和缺图不会破坏原记录或拿其他尺寸的图补位',()=>{
  const id='safe',dir=readingDir(id)
  saveReading(dir,report(320,1),pictures(320))
  const bad=pictures(390)
  bad.delete('spacing')
  assert.throws(()=>saveReading(dir,report(390,2),bad))
  assert.deepEqual(loadReading(id),report(320,1))
  const victim=join(home,'victim')
  mkdirSync(victim)
  const history=join(dir,'history')
  if(existsSync(history)) rmSync(history,{recursive:true})
  symlinkSync(victim,history)
  assert.throws(()=>saveReading(dir,report(390,2),pictures(390)))
  assert.equal(readFileSync(join(dir,'normal.png')).readUInt32BE(16),320)
  assert.equal(loadReading(id)?.checkedAt,1)
  unlinkSync(history)
  rmSync(join(dir,'normal.png'))
  saveReading(dir,report(390,3),pictures(390))
  const [record]=readingHistory(dir)
  assert.throws(()=>readingEvidence(dir,'normal',record.key,'1'))
  const path=readingEvidence(dir,'large',record.key,'1')
  rmSync(path)
  symlinkSync(join(dir,'large.png'),path)
  assert.throws(()=>readingEvidence(dir,'large',record.key,'1'))
})
test('默认离线报告只导出最新阅读检查，主动包含历史才汇总，图和命令匹配各自的配色与尺寸',()=>{
  const c:Case={id:'orders',title:'取书',source:{kind:'html',path:'order.html'},colorScheme:'dark',locked:[],platform:'web',viewport:{width:390,height:740,scale:1}}
  saveCase(c)
  const dir=readingDir(c.id)
  saveReading(dir,report(320,1),pictures(320))
  saveReading(dir,report(390,2,true),pictures(390))
  const latest=saveReport(c,undefined,true)
  const before=readFileSync(latest,'utf8')
  assert.doesNotMatch(before,/320×740|原时段/)
  assert.equal(before.match(/<img /g)?.length,3)
  const all=saveReport(c,undefined,true,{readings:true})
  assert.notEqual(all,latest)
  const html=readFileSync(all,'utf8')
  assert.match(html,/320×740 浅色/)
  assert.match(html,/390×740 深色/)
  assert.match(html,/--size 320x740 --light/)
  assert.match(html,/--size 390x740 --dark/)
  assert.match(html,/原时段显示不全/)
  assert.equal(html.match(/<img /g)?.length,6)
  assert.equal(readFileSync(latest,'utf8'),before)
  const cli=spawnSync(process.execPath,['src/cli.ts','report',c.id,'--readings'],{encoding:'utf8'})
  assert.equal(cli.status,0,cli.stderr)
  const text=readFileSync(cli.stdout.trim(),'utf8')
  assert.match(text,/原时段显示不全/)
  assert.doesNotMatch(text,/<img /)
})

test('换位中途遇到已有文件会回滚，原来的两套图、报告和额外文件都在原处',()=>{
  const dir=readingDir('rollback')
  saveReading(dir,report(320,1),pictures(320))
  saveReading(dir,report(390,2),pictures(390))
  const occupied=join(dir,'history','390x740-light-p1')
  mkdirSync(occupied,{recursive:true})
  writeFileSync(join(occupied,'spacing.png'),'不覆盖')
  assert.throws(()=>saveReading(dir,report(320,3),pictures(320)),/冲突/)
  assert.equal(readFileSync(join(occupied,'spacing.png'),'utf8'),'不覆盖')
  assert.deepEqual(loadReading('rollback'),report(390,2))
  assert.deepEqual(readingHistory(dir).map(r=>r.report),[report(320,1)])
  for (const mode of ['normal','large','spacing']) {
    assert.equal(readFileSync(readingEvidence(dir,mode,null,'2')).readUInt32BE(16),390)
    assert.equal(readFileSync(readingEvidence(dir,mode,'320x740-light-p1','1')).readUInt32BE(16),320)
  }
})
