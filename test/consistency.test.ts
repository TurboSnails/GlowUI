import { test } from 'node:test'
import assert from 'node:assert/strict'
import { withBrowser } from '../src/browser.ts'
import { measure } from '../src/measure.ts'
import { compareStyles, styleEvidence } from '../src/consistency.ts'

test('跨页按标注和同结构控件对照，忽略文案、状态、屏外内容和单页多值',async()=>{
  await withBrowser(async b=>{
    const p=await b.newPage({viewport:{width:420,height:740}})
    try {
      async function shot(second:boolean) {
        await p.setContent(`<!doctype html><style>
          body{margin:0}button,p{margin:0;border:0;font:16px/24px sans-serif}
          .action{background:${second?'#004455':'#006655'};padding:${second?12:8}px 16px}
          .choice{font-size:${second?20:16}px}
          .panel{border-radius:${second?10:6}px}
          .mixed{padding:8px}.mixed + .mixed{padding:${second?8:14}px}
          p{font-size:${second?14:16}px}
        </style>
        <div data-design-component="order-card" class="panel ${second?'grid':'list'}">
          <p id="private-id" data-design-typography="body">private-label</p>
        </div>
        <nav><button class="action" id="hidden-name">提交</button>${second?'':'<button class="action">取消</button>'}</nav>
        <button class="choice" aria-pressed="${second}">选项</button>
        <button class="mixed">一</button><button class="mixed">二</button>
        <button style="padding:${second?4:10}px">不同用途</button>
        <p style="margin-top:900px" data-design-typography="offscreen">屏外</p>`)
        return styleEvidence(await measure(p),await p.screenshot(),false)
      }
      const a=await shot(false), b=await shot(true)
      const result=compareStyles([{page:0,evidence:a},{page:1,evidence:b}])
      assert.equal(result.differences.length,3)
      assert.doesNotMatch(JSON.stringify([a,result]),/private-label|private-id|hidden-name|offscreen/)
      const action=result.differences.find(g=>!g.marked)!
      assert.deepEqual(action.samples.map(s=>s.count),[2,1])
      assert.deepEqual(action.samples.map(s=>s.boxes.length),[2,1])
      assert.deepEqual(action.samples.map(s=>s.values['内边距']),['8px 16px','12px 16px'])
      assert.deepEqual(action.samples.map(s=>s.values['背景色']),['#006655','#004455'])
      assert.ok(result.differences.some(g=>g.name.includes('order-card') && g.samples[0].values['圆角']==='6px'))
      assert.ok(result.differences.some(g=>g.name.includes('body') && g.samples[1].values['字号']==='14px'))
      assert.ok(result.ambiguous>0)
      assert.equal(compareStyles([{page:0,evidence:a},{page:1,evidence:a}]).differences.length,0)
      assert.equal(compareStyles([{page:0,evidence:a},{page:1,evidence:b},{page:2,evidence:{...a,groups:[]}}],2).compared,0)
    } finally {await p.close()}
  })
})

test('跨页读取按钮内部唯一可见标签的实际样式，多段文字不猜主标签',async()=>{
  await withBrowser(async b=>{
    const page=await b.newPage({viewport:{width:420,height:740}})
    try {
      async function capture(pageIndex:number) {
        await page.setContent(`<!doctype html><style>
          button{font-size:18px}span{font-size:${pageIndex?14:16}px;color:${pageIndex?'#113355':'#224466'}}
        </style>
        <button class="buy"><span>提交</span><b hidden>其他</b></button>
        <button data-design-component="cancel"><span>取消</span></button>
        <button data-design-typography="aux"><span>辅助</span></button>
        <button class="more"><span>更多</span><b>3</b></button>`)
        return {page:pageIndex,evidence:styleEvidence(await measure(page),await page.screenshot(),false)}
      }
      const result=compareStyles([await capture(0),await capture(1)])
      assert.equal(result.differences.length,3)
      const type=result.differences.find(g=>g.name==='排版 · aux')!
      assert.deepEqual(type.samples.map(s=>s.values),[{'字号':'16px'},{'字号':'14px'}])
      for (const group of result.differences.filter(g=>g!==type)) {
        assert.doesNotMatch(group.name,/more/)
        assert.deepEqual(group.samples[0].values,{'字号':'16px','文字颜色':'#224466'})
        assert.deepEqual(group.samples[1].values,{'字号':'14px','文字颜色':'#113355'})
      }
    } finally {await page.close()}
  })
})
