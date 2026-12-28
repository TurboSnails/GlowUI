// 阅读设置只作用于本次检查的浏览器页面。先读完原始计算值，再统一覆盖，避免嵌套 em 逐层翻倍。
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from 'playwright-core'
import { condense, cutOff, issueLocation, overlapPairs, overflowFinding, type Finding, type IssueLocation } from './check.ts'
import type { Measurement, Node } from './measure.ts'
import { runDir, runsDir, storedPath } from './store.ts'

/** 单次请求中的配色顺序。旧客户端未指定 scheme 时仍沿用原来的设置。 */
export function readingSchemes(scheme: unknown, fallback?: boolean) {
  if (scheme === undefined) return [fallback]
  if (scheme === 'both') return [false, true]
  if (scheme === 'light' || scheme === 'dark') return [scheme === 'dark']
  throw new Error('请选择浅色、深色或两种都查')
}

export const readingModes = ['large', 'spacing'] as const
export type ReadingMode = typeof readingModes[number]
// 比对标记只留在本地记录内，网页与命令行只需要结论和可见的测量值。
export const publicReadingField=(key:string,value:unknown)=>key==='inkTextKey' ? undefined : value
export type ObservedColor = { path:string; inkTextKey?:string; box?:IssueLocation['box']; text:string; background:string; ratio:number; minimum:number }
export type ReadingReport = {
  width: number; height: number; screen: number; dark: boolean; checkedAt: number
  imageHashes?: Partial<Record<ReadingMode | 'normal', string>>
  /** 在原字号画面独立检测，旧记录没有此项。 */
  contrast?: {
    findings: Finding[]
    /** 只记录用户指定了文字色的原位置。通过的颜色也要保留，以便核对实测结果。 */
    observed?: ObservedColor[]
  }
  tests: { mode: ReadingMode; findings: Finding[] }[]
}
export const readingDir = (id: string, run?: string) => run === undefined ? join(runsDir(id), '.reading') : join(runDir(id, run), 'reading')
export const readingFiles = ['normal.png', 'large.png', 'spacing.png', 'report.json']
export function readingImage(dir: string, mode: string | null) {
  if (mode !== 'normal' && mode !== 'large' && mode !== 'spacing') throw new Error('没有这张阅读检查截图')
  return join(dir, mode + '.png')
}
const recordPattern=/^[1-9]\d*x[1-9]\d*-(light|dark)-p[1-9]\d*$/
export function readingKey(r: ReadingReport) {
  if (![r.width,r.height,r.screen,r.checkedAt].every(n=>Number.isSafeInteger(n) && n>0) || typeof r.dark!=='boolean')
    throw new Error('阅读检查记录无效，请检查尺寸和时间')
  return r.width+'x'+r.height+(r.dark?'-dark':'-light')+'-p'+r.screen
}
function readReport(path:string):ReadingReport|undefined {
  return existsSync(storedPath(path)) ? JSON.parse(readFileSync(path,'utf8')) : undefined
}
export function loadReading(id: string, run?: string) {
  return readReport(join(readingDir(id, run),'report.json'))
}

// 最新一组继续使用原路径，兼容旧案例。这里只列出其余条件，每组保留一次。
export function readingHistory(dir:string, read=readReport) {
  const root=storedPath(join(dir,'history'))
  if (!existsSync(root)) return []
  return readdirSync(root,{withFileTypes:true}).flatMap(entry=>{
    if (!entry.isDirectory() || !recordPattern.test(entry.name)) return []
    const report=read(join(root,entry.name,'report.json'))
    if (!report || readingKey(report)!==entry.name) return []
    return [{key:entry.name,report}]
  }).sort((a,b)=>b.report.checkedAt-a.report.checkedAt)
}

export function readingEvidence(dir:string, mode:string|null, key:string|null, time:string|null) {
  if (key!==null && !recordPattern.test(key)) throw new Error('没有这份阅读检查')
  const record=key===null ? dir : join(dir,'history',key)
  const report=readReport(join(record,'report.json'))
  if (!report || (key!==null && (readingKey(report)!==key || !time)) || (time!==null && String(report.checkedAt)!==time))
    throw new Error('阅读检查已更新，请刷新记录')
  const path=storedPath(readingImage(record,mode))
  if (!existsSync(path)) throw new Error('阅读检查截图不可用')
  return path
}

// 写完新报告和全部截图后再换位。只移动四个已知文件，保留同目录的离线报告。
export function saveReading(dir:string, report:ReadingReport, images:Map<string,Buffer>) {
  const key=readingKey(report), latest=readReport(join(dir,'report.json'))
  const old=latest && readingKey(latest)
  const history=storedPath(join(dir,'history'))
  mkdirSync(dir,{recursive:true})
  const tmp=mkdtempSync(join(dir,'.saving-'))
  const moves:[string,string][]=[]
  const move=(from:string,to:string)=>{
    renameSync(from,to)
    moves.push([to,from])
  }
  let cleanup=true
  try {
    for (const mode of ['normal',...readingModes]) {
      const data=images.get(mode)
      if (!data) throw new Error('阅读检查截图不完整')
      writeFileSync(join(tmp,mode+'.png'),data,{mode:0o600})
    }
    writeFileSync(join(tmp,'report.json'),JSON.stringify(report,null,2)+'\n',{mode:0o600})
    const archive=old && old!==key ? storedPath(join(history,old)) : undefined
    if (archive) mkdirSync(archive,{recursive:true})
    for (const name of readingFiles) {
      const next=storedPath(join(history,key,name)), current=storedPath(join(dir,name))
      const target=archive ? storedPath(join(archive,name)) : join(tmp,'old-'+name)
      for (const file of [next,current]) {
        const stat=lstatSync(file,{throwIfNoEntry:false})
        if (stat && !stat.isFile()) throw new Error('阅读检查文件异常，请检查保存目录')
      }
      // 已保存的同尺寸结果在本次成功后退出历史。失败时按反向顺序全部还原。
      if (existsSync(next)) move(next,join(tmp,'replaced-'+name))
      if (existsSync(target)) throw new Error('上次阅读检查记录冲突，请检查保存目录')
      if (existsSync(current)) move(current,target)
      move(join(tmp,name),current)
    }
  } catch (error) {
    cleanup=false
    for (const [from,to] of moves.reverse()) renameSync(from,to)
    cleanup=true
    throw error
  } finally {
    if (cleanup) rmSync(tmp,{recursive:true,force:true})
  }
}

export async function adjustText(page: Page, mode: ReadingMode) {
  return page.evaluateHandle(async mode => {
    const changes: { el: HTMLElement; original: string | null; props: [string, number][] }[] = []
    for (const el of [document.body, ...document.body.querySelectorAll('*')]) {
      if (!(el instanceof HTMLElement) || /^(SCRIPT|STYLE|LINK|META|TEMPLATE|NOSCRIPT)$/.test(el.tagName)) continue
      const s = getComputedStyle(el), size = parseFloat(s.fontSize)
      if (!size || s.display === 'none') continue
      const props: [string, number][] = []
      if (mode === 'large') props.push(['font-size', size * 2])
      else {
        const floor = (key: string, multiple: number) => {
          const current = parseFloat(s.getPropertyValue(key))
          if (!Number.isFinite(current) || current < multiple * size) props.push([key, multiple * size])
        }
        floor('line-height', 1.5)
        floor('letter-spacing', 0.12)
        floor('word-spacing', 0.16)
        if (el.tagName === 'P') floor('margin-block-end', 2)
      }
      if (props.length) changes.push({ el, original: el.getAttribute('style'), props })
    }
    for (const { el, props } of changes) for (const [key, value] of props) el.style.setProperty(key, value + 'px', 'important')
    // 触发布局后等待本次字号实际使用的字体。
    void document.body.offsetHeight
    await Promise.race([document.fonts.ready, new Promise(done => setTimeout(done, 5000))])
    return () => {
      for (const { el, original } of changes) {
        // Chrome 会延迟同步 style 属性，直接 removeAttribute 有时会留下 style=""，影响 [style] 选择器。
        if (original === null) {
          el.getAttribute('style')
          el.removeAttribute('style')
        } else el.setAttribute('style', original)
      }
    }
  }, mode)
}

const label = (n: Node) => /^(input|textarea|select|option)$/.test(n.tag) ? '表单控件' : `“${n.text.slice(0, 40)}”`

/** 字放大后下移、折行和页面变长都是正常的。只报原先没有或变严重的内容损失风险。 */
export function readingFindings(base: Measurement, next: Measurement, mode: ReadingMode): Finding[] {
  const findings: Finding[] = []
  const warn = (rule: string, message: string, nodes: Node[] = [], before?: Node) => {
    const locations = nodes.map(n => issueLocation(next, n))
    // 两次布局可能已重排。保留独立坐标，复查时仍按同一个结构位置计数。
    if (before && locations.length === 1) {
      const box = issueLocation(base, before).box
      if (box) locations[0].normalBox = box
    }
    findings.push({rule, level:'warn', message, locations})
  }
  const text = base.nodes.filter(n => (n.text || n.readingControl) && n.rect.w > 2 && n.rect.h > 2)
  if (!text.length) warn('no-text', '没有找到可测量的文字，请查看截图')
  if (next.scrollWidth > Math.max(next.width, base.scrollWidth)) findings.push(overflowFinding(next, 'warn'))
  const by = new Map(next.nodes.map(n => [n.selector, n]))
  const controlLabels={
    select:['select-truncated','下拉框收起时，当前选项可能显示不全。请核对能否区分不同选项。'],
    placeholder:['placeholder-truncated','空输入框的提示文字可能显示不全。请检查填写要求是否仍能读到。'],
    button:['button-truncated','按钮文字可能被截断。请检查是否能读清完整操作。'],
    value:['field-scroll','输入内容现在可能需要滚动才能读完。请检查能否查看完整内容。'],
  } as const
  const after = text.map(n => by.get(n.selector))
  for (const [i, before] of text.entries()) {
    const n = after[i]
    const a = before.readingControl, b = n?.readingControl
    if (!n || n.text !== before.text || (a?.selection && b && a.selection !== b.selection)) {
      findings.push({ rule: 'text-missing', level: 'warn', message: `${label(before)} 消失或内容变化，请确认是否仍能读到`,
        locations: [{ ...issueLocation(base, before), source: 'normal' }] })
      continue
    }
    if (a && b && a.kind === b.kind && ((b.horizontal && !a.horizontal) || (b.vertical && !a.vertical))) {
      const [rule, message] = controlLabels[b.kind]
      warn(rule, message, [n], before)
    }
    if (n.tightLines && !before.tightLines) warn('lines-overlap', `${label(n)} 的行距过小，相邻两行可能重叠`, [n], before)
    if (n.clipped > cutOff(before) + 1) warn('text-clipped', `${label(n)} 被裁切 ${n.clipped}px`, [n], before)
    if (mode === 'large' && parseFloat(n.style['font-size']!) + 0.1 < 2 * parseFloat(before.style['font-size']!)) {
      warn('text-size', `${label(n)} 没有放大到原来的两倍，请查看截图`, [n], before)
    }
  }
  const known = overlapPairs(base, text)
  for (const pair of overlapPairs(next, after)) {
    if (known.has(pair)) continue
    const [i, j] = pair.split('|').map(Number), a = after[i!]!, b = after[j!]!
    warn('text-overlap', `${label(a)} 与${label(b)} 可能重叠`, [a, b])
  }
  return condense(findings)
}
