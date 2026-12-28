// 输入值、正则表达式和业务边界只留在测量结果里。报告只列长度、方向和属性名。
export type InputLimits = {
  type:string
  minLength?:number; maxLength?:number; pattern?:string
  min?:number; max?:number; step?:number; base?:number
}

function length(label:string,attr:string,a?:number,b?:number) {
  if (a===b) return ''
  const change=a===undefined?'新增'+label+' '+b:b===undefined?'移除'+label+' '+a:
    label+'从 '+a+(b>a?' 升至 ':' 降至 ')+b
  return change+'（'+attr+'）'
}

function bound(label:string,attr:string,a?:number,b?:number) {
  if (a===b) return ''
  const change=a===undefined?'新增'+label:b===undefined?'移除'+label:label+(b>a?'提高':'降低')
  return change+'（'+attr+'）'
}

function lengthHint(a:InputLimits,b:InputLimits) {
  if (a.maxLength!==b.maxLength) {
    const n=Math.min(a.maxLength ?? Infinity,b.maxLength ?? Infinity)+1
    const input=n<=1000?`输入 ${n} 个英文字母`:'粘贴超过较小上限的测试文本'
    return `在两版中清空此项，${input}，比较实际保留的长度。`
  }
  const n=Math.max(a.minLength ?? 0,b.minLength ?? 0)-1
  return n>0 && n<=1000?`在两版中输入 ${n} 个英文字母，检查是否提示内容过短。`:'在两版中输入相同的短文本，核对最短长度要求。'
}

export function limitChanges(a?:InputLimits,b?:InputLimits) {
  const changes:{rule:string;message:string;testHint:string}[]=[]
  if (!a || !b || a.type!==b.type) return changes
  function add(rule:string,testHint:string,...items:string[]) {
    const message=items.filter(Boolean).join('、')
    if (message) changes.push({rule,message,testHint})
  }
  if (a.minLength!==b.minLength || a.maxLength!==b.maxLength) {
    add('field-length',lengthHint(a,b),length('长度下限','minlength',a.minLength,b.minLength),length('长度上限','maxlength',a.maxLength,b.maxLength))
  }
  if (a.pattern!==b.pattern) {
    const what=a.pattern===undefined?'新增格式限制':b.pattern===undefined?'移除格式限制':'格式限制变化'
    add('field-format','分别试一条符合原格式和一条不符合原格式的示例，比较两版的校验结果。',what+'（pattern）')
  }
  add('field-range','在两版中试填原来的边界值和相邻的值，比较可选范围。',bound('下限','min',a.min,b.min),bound('上限','max',a.max,b.max))
  const stepHint='在两版中试填原来允许的两个相邻值，检查是否仍能通过校验。'
  if (a.step!==b.step) {
    const what=a.step===undefined?'新增步长限制':b.step===undefined?'移除步长限制':'步长变化'
    add('field-step',stepHint,what+'（step）')
  } else if (a.step && a.min===b.min && a.base!==undefined && b.base!==undefined && a.base!==b.base) {
    // 默认值也可以决定步长起点。相差整倍步长时允许的取值相同。
    const n=(a.base-b.base)/a.step
    if (Math.abs(n-Math.round(n))>1e-8) add('field-step',stepHint,'步长起点变化（value）')
  }
  return changes
}
