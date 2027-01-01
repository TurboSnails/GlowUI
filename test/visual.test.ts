import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { crc32 } from 'node:zlib'
import { PNG } from 'pngjs'
import { visualReport } from '../src/visual-report.ts'
import { previewRegions } from '../src/visual-diff.ts'
import { compareFiles } from '../src/scene.ts'

const example = 'test/fixtures/roborazzi/'
const cli = (...args:string[]) => spawnSync(process.execPath,['src/cli.ts','check',...args],{encoding:'utf8'})
test('两张 PNG 原结论不变，附图时能定位两处离散变化和角落的单像素',async t=>{
  const dir = mkdtempSync(join(tmpdir(),'glowui-visual-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const a = join(dir,'a.png'), b = join(dir,'b.png')
  const png = new PNG({width:113,height:60})
  png.data.fill(255)
  writeFileSync(a,PNG.sync.write(png))
  for (const [x,y] of [[112,59],[6,3],[8,3],[17,9],[4,38],[4,39]]) png.data[(y*png.width+x)*4]=0
  writeFileSync(b,PNG.sync.write(png))
  const preview=previewRegions(readFileSync(a),readFileSync(b))!
  assert.equal(preview.total,3)
  assert.deepEqual(preview.boxes.at(-1),{x:11200/113,y:5900/60,w:100/113,h:100/60})
  const oversize=Buffer.from(readFileSync(a))
  oversize.writeUInt32BE(150000,16)
  assert.equal(previewRegions(oversize,oversize),undefined)
  assert.equal(previewRegions(readFileSync(a),oversize),undefined)
  const plain = await compareFiles(a,b,[],'')
  const {visual,...withImages} = await compareFiles(a,b,[],'',{visual:true})
  assert.deepEqual(withImages,plain)
  assert.equal(plain.verdict,'manual')
  assert.ok(visual)
  assert.equal(visual.pixels,6)
  assert.equal(visual.total,3)
  assert.deepEqual(visual.regions,[
    {x:6,y:3,w:12,h:7,pixels:3},{x:4,y:38,w:1,h:2,pixels:2},{x:112,y:59,w:1,h:1,pixels:1}
  ])
  const same = (await compareFiles(a,a,[],'',{visual:true})).visual!
  assert.equal(same.pixels,0)
  assert.ok(!same.mask)
  writeFileSync(b,PNG.sync.write(new PNG({width:90,height:90})))
  const mismatch = await compareFiles(a,b,[],'',{visual:true})
  assert.equal(mismatch.verdict,'manual')
  assert.equal(mismatch.visual?.pixels,undefined)
  assert.ok(!mismatch.visual?.mask)
  assert.deepEqual(mismatch.visual?.regions,[])
  const html = visualReport(mismatch)
  assert.match(html,/尺寸不同，分别查看原图/)
  assert.doesNotMatch(html,/name="vd-mode"|未检出像素变化/)
})

test('零散变化保留总数及完整差异图，局部按像素数取前十二处',async t=>{
  const dir = mkdtempSync(join(tmpdir(),'glowui-noise-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const a = join(dir,'a.png'), b = join(dir,'b.png')
  const png = new PNG({width:321,height:8})
  png.data.fill(255)
  writeFileSync(a,PNG.sync.write(png))
  for (let x=0;x<=320;x+=16) png.data[x*4]=0
  png.data[(320+321)*4]=0
  writeFileSync(b,PNG.sync.write(png))
  const v = (await compareFiles(a,b,[],'',{visual:true})).visual!
  assert.equal(v.total,21)
  assert.equal(v.regions.length,12)
  assert.equal(v.regions[0]!.x,320)
  assert.equal(v.regions[1]!.x,0)
  assert.equal(v.pixels,22)
  const mask = PNG.sync.read(Buffer.from(v.mask!,'base64'))
  assert.equal(mask.data.filter((a,i)=>i%4===3 && a!==0).length,22)
})

test('命令行另存离线对照，不覆盖文件，JSON 不含图像，保留原生文字检查和退出码', t=>{
  const dir = mkdtempSync(join(tmpdir(),'glowui-cli-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const output = join(dir,'compare.html')
  const args = [example+'base.uitree.json',example+'text-changed.uitree.json','--json','--visual']
  const result = cli(...args,output)
  assert.equal(result.status,2,result.stderr)
  const {verdict,findings,visual} = JSON.parse(result.stdout)
  assert.equal(verdict,'fail')
  assert.ok(findings.some((f:{rule:string})=>f.rule==='text-changed'))
  assert.deepEqual(visual,{path:output,pixels:1914,total:1,regions:[{x:78,y:122,w:150,h:38,pixels:1914}]})
  assert.ok(result.stdout.length<2000)
  const html = readFileSync(output,'utf8')
  assert.match(html,/328 条路线.*326 条路线/)
  assert.equal(html.match(/data:image\/png;base64,/g)?.length,3)
  assert.doesNotMatch(html,/<script/i)
  writeFileSync(output,'原文件')
  assert.match(cli(...args,output).stderr,/已存在/)
  assert.equal(readFileSync(output,'utf8'),'原文件')
  assert.match(cli(...args,join(dir,'bad.png')).stderr,/HTML/)
  assert.equal(cli(example+'base.png',example+'text-changed.png','--visual',join(dir,'image.html')).status,3)
  assert.equal(cli(example+'base.png',example+'base.png','--visual',join(dir,'same.html')).status,0)
})

test('离线文件将提示文字和路径按纯文本展示，不嵌入上传文件的附加内容',async t=>{
  const dir = mkdtempSync(join(tmpdir(),'glowui-escape-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const path = join(dir,'source.png')
  const original = readFileSync(example+'base.png')
  // 在 IEND 前加入有效的 PNG 文本块。
  const text = Buffer.from('tEXtComment\0private-note')
  const size = Buffer.alloc(4), checksum = Buffer.alloc(4)
  size.writeUInt32BE(text.length-4)
  checksum.writeUInt32BE(crc32(text))
  writeFileSync(path,Buffer.concat([original.subarray(0,-12),size,text,checksum,original.subarray(-12)]))
  const result = await compareFiles(path,path,[],'',{visual:true})
  result.findings.push({rule:'sample',level:'warn',message:'</li><script>alert(1)</script>',locations:[{path:'<img src="https://example.org/">'}]})
  const html = visualReport(result)
  assert.doesNotMatch(html,/<script|<img\b/i)
  assert.match(html,/&lt;script&gt;/)
  assert.match(html,/&lt;img src=&quot;/)
  assert.ok(!Buffer.from(result.visual!.after.data,'base64').includes('private-note'))
})
