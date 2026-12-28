import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'
import { withBrowser } from '../src/browser.ts'
import { comparisonRecord, readComparisonFile, verifiedRecord } from '../src/comparison-recheck.ts'
import { compareFiles } from '../src/scene.ts'
import { visualReport } from '../src/visual-report.ts'

const cli=(...args:string[])=>spawnSync(process.execPath,['src/cli.ts','check',...args],{encoding:'utf8'})
const sample='test/fixtures/order-links.html'

test('离线对照可按需附带复查记录，断网禁脚本仍能下载，命令行直接复查同一批尺寸和配色',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'glow-attachment-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const file=join(dir,'初版.html'),report=join(dir,'对照.html'),plain=join(dir,'复查.html')
  writeFileSync(file,readFileSync(sample,'utf8').replace('</style>','@media(prefers-color-scheme:dark){a{display:none}}</style>'))
  const result=cli(sample,file,'--size','390x844,768x900','--both-schemes','--tabs','0','--visual',report,'--embed-recheck','--json')
  assert.equal(result.status,2,result.stderr)
  const {recheck}=JSON.parse(result.stdout)
  assert.equal(recheck.rows.length,4)
  assert.doesNotMatch(readFileSync(report,'utf8'),/<script|parcel=6831/i)
  await withBrowser(async browser=>{
    const page=await browser.newPage({offline:true,javaScriptEnabled:false,viewport:{width:320,height:770}})
    page.setDefaultTimeout(6000)
    try {
      await page.goto(pathToFileURL(report).href)
      assert.match(await page.innerText('.record'),/2 个尺寸.*浅色和深色.*跳过键盘检查/)
      const link=page.getByRole('link',{name:'下载复查记录'})
      await link.focus()
      const [download]=await Promise.all([page.waitForEvent('download'),link.press('Enter')])
      assert.equal(download.suggestedFilename(),'glowui-recheck.json')
      const json=readFileSync(await download.path(),'utf8')
      assert.deepEqual(JSON.parse(json),{recheck})
      assert.doesNotMatch(json,/配送|parcel|6831|body|href|data:image|private|\/tmp\//)
      assert.equal(page.url(),pathToFileURL(report).href)
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),320)
    } finally {await page.context().close()}
  })
  const fixed=cli(sample,sample,'--against',report,'--visual',plain,'--json')
  assert.equal(fixed.status,0,fixed.stderr)
  const data=JSON.parse(fixed.stdout)
  assert.equal(data.delta.matched,2)
  assert.equal(data.results.length,4)
  assert.ok(data.delta.absent.some((i:{colorScheme:string})=>i.colorScheme==='dark'))
  assert.doesNotMatch(readFileSync(plain,'utf8'),/recheck|data:application\/json|下载复查记录/)
  assert.match(cli(sample,sample,'--against',plain).stderr,/没有附带复查记录/)
  assert.match(cli(sample,sample,'--embed-recheck').stderr,/--visual/)
  const png='test/fixtures/roborazzi/base.png'
  assert.match(cli(png,png,'--visual',report,'--embed-recheck').stderr,/HTML/)
})

test('长记录分段读到链接末尾，不解析后续网页，损坏、外链或篡改的记录不能进入复查',async()=>{
  const result=await compareFiles(sample,sample,[],'390x844',{visual:true,tabs:0})
  const original=readFileSync(sample,'utf8')
  const rules=Array.from({length:11000},(_,i)=>'example-'+i)
  const recheck=comparisonRecord(original,[],0,[{size:'390x844',rules,targets:[]}])
  const html=visualReport({...result,recheck},true)
  const bytes=Buffer.from(JSON.stringify({recheck})).toString('base64')
  assert.ok(bytes.length>131072)
  const header=html.slice(0,html.indexOf(bytes)+bytes.length+2)
  let last=0
  class ReadTrace extends Blob {
    override slice(start=0,end=this.size) {
      last=end
      return super.slice(start,end)
    }
    override text():Promise<string> {throw new Error('不应整份读取')}
  }
  const file=new ReadTrace([header,'<script>bad()</script>',new Uint8Array(42e6)])
  const actual=await readComparisonFile(file,40e6)
  assert.deepEqual(actual,recheck)
  assert.ok(last<=Buffer.byteLength(header)+65536)
  assert.throws(()=>verifiedRecord(actual,original+' ',[]),/改前 HTML/)
  for (const body of [header.replace(bytes,'https://example.org/secret'),header.slice(0,-12),header.replace(bytes,'AAAA'),
    header.replace('data:application/json','data:text/html'),'<html>secret</html>']) {
    await assert.rejects(readComparisonFile(new Blob([body])),e=>/复查/.test(String(e)) && !/secret/.test(String(e)))
  }
  const raw=JSON.stringify({recheck})
  assert.deepEqual(await readComparisonFile(new Blob([raw])),recheck)
  await assert.rejects(readComparisonFile(new Blob([raw]),40),/太大/)
})
