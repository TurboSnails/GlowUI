import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {compareSizes} from '../src/scene.ts'
import {visualReport} from '../src/visual-report.ts'
import {withBrowser} from '../src/browser.ts'
import {measureComparison} from '../src/measure.ts'
import {auditOrigins} from '../src/interaction-pairs.ts'

type Options={missing?:string; changed?:string; actions?:string[]; marked?:boolean}
function orders(order:string,{missing,changed,actions=['send','delete'],marked=false}:Options={}) {
  const rows=order.split('').map(id=>{
    const buttons=actions.map(action=>'<button type="button"'+(marked?' data-testid="private-'+action+'"':'')+
      (missing===id+action?'':' aria-label="private-'+id+action+'"')+'></button>').join('')
    const target=changed===id?'other':id
    return '<li data-testid="private-row-'+id+'">'+id+
      '<a href="/private-'+target+'">下载</a><input aria-label="数量" name="private-qty-'+id+'" value="'+
      (changed===id?'9':id==='A'?'1':'2')+'"><div>'+buttons+'</div></li>'
  })
  return '<!doctype html><html lang="zh"><title>订单</title><style>li,li div{display:flex;align-items:center;gap:8px}li{padding:10px}button,a,input{height:44px;width:52px}</style><main><h1>全部订单</h1><form><ul>'+rows.join('')+'</ul></form></main></html>'
}

test('订单换行后核对同一行的下载地址、数量和缺名操作，实际变化仍定位到当前行',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'glow-rows-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const a=join(dir,'a.html'),b=join(dir,'b.html')
  writeFileSync(a,orders('AB'))
  writeFileSync(b,orders('AB',{missing:'Adelete'}))
  const first=await compareSizes(a,b,[],['390x844'],{tabs:0})
  const check=async(options:Options)=>{
    writeFileSync(b,orders('BA',options))
    return compareSizes(a,b,[],[],{against:first.recheck,visual:true})
  }
  const next=await check({missing:'Adelete'})
  const issues=next.results[0]!.findings
  assert.deepEqual(issues.filter(f=>['link-changed','field-changed','field-binding','control-name'].includes(f.rule)).map(f=>f.rule),[])
  for(const rule of ['link-order','field-order']) assert.ok(issues.some(f=>f.rule===rule))
  const rule='axe-button-name',size='390x844'
  assert.deepEqual(next.delta!.kept.filter(x=>x.rule===rule),[{rule,size,count:1,ordinals:[4],previousOrdinals:[2]}])
  assert.match(next.results[0]!.review!.kept.find(f=>f.rule===rule)!.locations![0]!.path,/li:nth-child\(2\).*button:nth-child\(2\)/)
  for(const [missing,ordinal] of [['Bdelete',2],['Asend',3]] as const) {
    const result=await check({missing,changed:'A'})
    assert.deepEqual(result.delta!.added.filter(x=>x.rule===rule).map(x=>x.ordinals),[[ordinal]])
    assert.deepEqual(result.delta!.absent.filter(x=>x.rule===rule).map(x=>x.ordinals),[[2]])
    assert.equal(result.verdict,'fail')
    for(const rule of ['link-changed','field-changed']){
      const changes=result.results[0]!.findings.filter(f=>f.rule===rule)
      assert.deepEqual(changes.map(f=>f.ordinal),[2])
      assert.match(changes[0]!.locations![0]!.path,/li:nth-of-type\(2\)/)
    }
    assert.doesNotMatch(JSON.stringify(result)+visualReport(result),/private-/)
  }
})

test('每行可重复使用相同的操作标识，行和操作一起调序仍跟随原按钮',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'glow-local-actions-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const a=join(dir,'a.html'),b=join(dir,'b.html')
  writeFileSync(a,orders('AB',{marked:true}))
  writeFileSync(b,orders('AB',{marked:true,missing:'Adelete'}))
  const first=await compareSizes(a,b,[],['390x844'],{tabs:0})
  writeFileSync(b,orders('BA',{marked:true,missing:'Adelete',actions:['delete','send']}))
  const next=await compareSizes(a,b,[],[],{against:first.recheck})
  const [hit]=next.delta!.kept.filter(h=>h.rule==='axe-button-name')
  assert.deepEqual(hit?.ordinals,[3])
  assert.deepEqual(hit?.previousOrdinals,[2])
  assert.ok(!next.results[0]!.findings.some(f=>f.rule==='control-name'))
  assert.doesNotMatch(JSON.stringify(next),/private-/)
})

test('表格换行后重排同一格内的不同链接，唯一文字仍能识别原操作，真实地址对调会被发现',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'glow-row-links-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const a=join(dir,'a.html'),b=join(dir,'b.html')
  const table=(ids:string,flip=false)=>'<!doctype html><html lang="zh"><title>文件</title><main><h1>清单</h1><table><tbody>'+
    ids.split('').map(id=>{
      const open='<a href="/'+id+'-open">'+id+' 查看</a>'
      const save='<a href="/'+id+'-save">'+id+' 保存</a>'
      return '<tr id="row-'+id+'"><td>'+(flip?save+open:open+save)+'</td></tr>'
    }).join('')+'</tbody></table></main></html>'
  writeFileSync(a,table('AB'))
  const links=async(source:string)=>{
    writeFileSync(b,source)
    const r=await compareSizes(a,b,[],['390x844'],{tabs:0})
    return r.results[0]!.findings.filter(f=>f.rule==='link-changed')
  }
  assert.deepEqual(await links(table('BA',true)),[])
  const swapped=table('BA',true).replace(/A-(open|save)/g,(_,action)=>action==='save'?'A-open':'A-save')
  assert.deepEqual((await links(swapped)).map(x=>x.ordinal).sort(),[3,4])
})

test('列表行的局部标识按最近一层计算，隐藏副本、重复行和内嵌无标识的列表都不能借用外层标识',async()=>{
  await withBrowser(async browser=>{
    const page=await browser.newPage()
    try {
      const measure=async(markup:string)=>{
        await page.setContent('<!doctype html><main>'+markup+'</main>')
        return (await measureComparison(page)).m
      }
      const row=(name:string,child:string)=>'<div role="listitem" data-testid="private-row-'+name+'">'+child+'</div>'
      const action='<button data-testid="send">发送</button>'
      const nested='<ul><li><button>发送</button></li></ul>'
      const first=await measure(row('left',action+nested)+row('right',action))
      const newer=await measure(row('right',action)+row('left',action+nested))
      const buttons=(a:typeof first,b:typeof first)=>[...auditOrigins(a,b)].filter(([path])=>path.includes('button'))
      assert.equal(buttons(first,newer).length,2)
      const duplicate=await measure(row('right',action)+row('left',action+'<section hidden>'+action+'</section>'+nested))
      const matched=buttons(first,duplicate)
      assert.equal(matched.length,1)
      assert.match(matched[0]![0],/div:nth-child\(1\)/)
      assert.match(matched[0]![1],/div:nth-child\(2\)/)
      assert.equal(buttons(first,await measure(row('left',action)+row('left',action))).length,0)
      // 一行被删后，另一行的操作标识从行内唯一变成全页唯一。
      assert.equal(buttons(first,await measure(row('right',action))).length,1)
      const direct='<button id="unique-child">发送</button>'
      const before=await measure(row('left',direct)+row('right','<button>发送</button>'))
      const after=await measure(row('left','<button>发送</button>')+row('right',direct))
      assert.match(buttons(before,after)[0]![0],/div:nth-child\(2\)/)
      const sendA='<button id="send-a" data-testid="send">发送</button>'
      const sendB='<button id="send-b" data-testid="send">发送</button>'
      const one=await measure(row('left',sendA)+row('right',sendB))
      const two=await measure(row('left',sendB)+row('right',sendA))
      const directMatches=buttons(one,two)
      assert.equal(directMatches.length,2)
      assert.ok(directMatches.every(([current,old])=>current!==old))
      assert.doesNotMatch(JSON.stringify(first),/data-testid|private-row-|row-path:|row-test:/)
    } finally {await page.context().close()}
  })
})
