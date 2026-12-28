// 只在一次对照中读取值。优先匹配唯一标识，再按剩余控件的顺序比较。
import { fromOriginal, reordered, uniquePairs } from './interaction-pairs.ts'
import { submissionFindings, type Submission } from './form-submission.ts'
import { compareOptions, optionSummary } from './select-options.ts'
import { limitChanges } from './input-limits.ts'
import { radioFindings } from './radio-groups.ts'
import { labelFindings } from './form-labels.ts'
import { pickerFindings } from './file-picker.ts'
import { hintChanges } from './input-hints.ts'
import type { PNG } from 'pngjs'
import { issueLocation, type Finding } from './check.ts'
import type { ComparedField, Measurement } from './measure.ts'

export type Form = {m:Measurement;fields:ComparedField[];submission:Submission}
const unknownOptions = {
  missing:'找不到唯一关联的列表或选项',
  empty:'未保存选项',
  loading:'列表仍在加载',
  partial:'仅保存了部分选项',
}
export function fieldFindings(before:Form,after:Form,scope:'file'|'project'='file'):Finding[] {
  return [...submissionFindings(before,after), ...controlFindings(before,after,scope), ...pickerFindings(before,after), ...labelFindings(before,after), ...radioFindings(before,after)]
}

function controlFindings(before:Form,after:Form,scope:'file'|'project'):Finding[] {
  const a=before.fields, b=after.fields
  const issues:Finding[]=[]
  if (a.length!==b.length) issues.push({
    rule:'field-count',level:'fail',message:`表单控件数量从 ${a.length} 变为 ${b.length}，请检查新增或缺失的控件`,
  })
  const left=a.map(f=>before.m.nodes[f.index]!), right=b.map(f=>after.m.nodes[f.index]!)
  const {pairs,conflict}=uniquePairs(left,right)
  if (conflict) issues.push({rule:'identity-conflict',level:'warn',message:'表单控件的 ID 和测试标识指向不同元素，请人工核对对应关系。'})
  if (a.length===b.length) {
    const taken=new Set(pairs.values()), remaining=right.filter(n=>!taken.has(n))
    let i=0
    for (const old of left) if (!pairs.has(old)) pairs.set(old,remaining[i++]!)
  }
  if (reordered(left,right,pairs)) issues.push({rule:'field-order',level:'warn',message:'表单控件顺序变化，请核对填写和键盘顺序。'})
  const originals=new Map(a.map((field,i)=>[pairs.get(left[i]!),field]))
  return issues.concat(b.flatMap((field,i):Finding[]=>{
    const previous=originals.get(right[i]!)
    if (!previous) return []
    const options=previous.options && field.options ? compareOptions(previous.options,field.options) : undefined
    const changes:string[]=[]
    if (field.type!==previous.type) changes.push('类型变化')
    else {
      if (field.disabled!==previous.disabled) changes.push(field.disabled?'已禁用':'已启用')
      else if (field.writable!==previous.writable) changes.push(field.writable?'恢复可编辑':'变为只读')
      else if (field.required!==previous.required) changes.push(field.required?'变为必填':'不再必填')
      if (field.multiple!==undefined && previous.multiple!==undefined && field.multiple!==previous.multiple) changes.push(field.multiple?'允许多值':'不再允许多值')
      if (field.checked!==previous.checked) changes.push('勾选状态变化')
      if (options) changes.push(optionSummary(options))
      if (Boolean(field.options || field.incomplete)!==Boolean(previous.options || previous.incomplete)) changes.push('关联列表变化')
      const selectionChanged=field.selection!==previous.selection && field.selection!==undefined && previous.selection!==undefined
      if (selectionChanged) changes.push('选中内容变化')
      if (field.value!==previous.value && (!selectionChanged || field.type!=='combobox')) {
        changes.push(field.type==='select' ? '选中内容变化' : '内容变化')
      }
    }
    const limits=limitChanges(previous.limits,field.limits)
    const hints=field.type===previous.type?hintChanges(previous.hints,field.hints):[]
    if (!changes.length && !limits.length && !hints.length && !field.incomplete && !previous.incomplete) return []
    const node=after.m.nodes[field.index]!
    const position=issueLocation(after.m,node,node.shownRect ?? node.rect)
    position.path=node.structure ?? node.selector
    fromOriginal(position,before.m.nodes[previous.index])
    const findings:Finding[]=[]
    if (changes.length) findings.push({rule:'field-changed',level:'fail',ordinal:i+1,message:`第 ${i+1} 个表单控件，${changes.join('、')}，请核对原页面`,locations:[position],...(options ? {options} : {})})
    for (const {rule,message,testHint} of limits) findings.push({rule,level:'fail',ordinal:i+1,testHint,
      message:`第 ${i+1} 个表单控件，${message}`,locations:[position]})
    for (const {rule,message,testHint} of hints) findings.push({rule,level:'warn',ordinal:i+1,testHint,
      message:`第 ${i+1} 个表单控件，${message}`,locations:[position]})
    // 项目只列出这次新出现的检查盲区，避免原有懒加载列表让每个关联页面都显示为受影响。
    if (scope==='file' ? previous.incomplete || field.incomplete : field.incomplete && field.incomplete!==previous.incomplete) {
      const why=[previous.incomplete && '改前'+unknownOptions[previous.incomplete],field.incomplete && '改后'+unknownOptions[field.incomplete]]
      findings.push({rule:'field-options-incomplete',level:'warn',ordinal:i+1,locations:[position],
        message:`第 ${i+1} 个表单控件，${why.filter(Boolean).join('，')}。无法核对完整选项，请在原页面展开列表确认。`})
    }
    return findings
  }))
}

// 仅在原始像素检查完成后调用。直接改写内存中的 RGBA，再编码两张图、生成差异图和局部对照。
export function coverFields(form:Form,other:Form,image:PNG,show:boolean) {
  const gray=Buffer.from([117,129,134,255])
  let count=0
  for (const [i,field] of form.fields.entries()) {
    if (field.checked!==undefined || (show && field.type!=='password')) continue
    const node=form.m.nodes[field.index]!
    if (!node.seen && !field.extra) continue
    let covered=false
    const areas = [node.shownRect ?? node.rect]
    if (field.extra) {
      // 两边的文字长度可能不同。同一位置用两边的范围，避免从差异图推断字长。
      const pair = other.fields[i], rect = pair && other.m.nodes[pair.index]!.rect
      const same = rect && rect.x===node.rect.x && rect.y-other.m.top===node.rect.y-form.m.top
      const extra = same && pair?.extra ? pair.extra : []
      for (const r of field.extra) areas.push({x:r.x-2,y:r.y-2,w:r.w+4,h:r.h+4})
      for (const r of extra) areas.push({x:r.x-2,y:r.y-2+form.m.top-other.m.top,w:r.w+4,h:r.h+4})
    }
    for (const r of areas) {
      const x=Math.max(0,Math.floor(r.x)), y=Math.max(0,Math.floor(r.y-form.m.top))
      const right=Math.min(image.width,Math.ceil(r.x+r.w)), bottom=Math.min(image.height,Math.ceil(r.y-form.m.top+r.h))
      if (right<=x || bottom<=y) continue
      for(let j=y;j<bottom;j++) image.data.fill(gray,(j*image.width+x)*4,(j*image.width+right)*4)
      covered=true
    }
    if (covered) count++
  }
  return count
}
