// 仅报告浏览器识别的标准提示。操作系统、输入法和用户偏好仍能改变实际表现。
export type InputHints={mode?:string; enter?:string; fill?:string}

const keyboard=new Map(Object.entries({
  none:'不弹出',text:'文本',decimal:'小数',numeric:'数字',tel:'电话',search:'搜索',email:'邮箱',url:'网址',
}))
const action=new Map(Object.entries({
  enter:'换行',done:'完成',go:'前往',next:'下一项',previous:'上一项',search:'搜索',send:'发送',
}))
function describe(map:Map<string,string>,a?:string,b?:string) {
  const old=map.get(a ?? '') ?? '自动', now=map.get(b ?? '') ?? '自动'
  return old===now?'':`从“${old}”变为“${now}”`
}

export function hintChanges(a?:InputHints,b?:InputHints) {
  const changes:{rule:string;message:string;testHint:string}[]=[]
  if (!a || !b) return changes
  const mode=describe(keyboard,a.mode,b.mode), enter=describe(action,a.enter,b.enter)
  if (mode || enter) changes.push({
    rule:'field-keyboard',message:[mode && '软键盘提示'+mode,enter && '回车键提示'+enter].filter(Boolean).join('、'),
    testHint:'在目标手机点入此项，核对键盘布局和回车键标识。按键提示不能说明实际提交行为。',
  })
  if (a.fill!==b.fill) {
    const otp=(s?:string)=>s?.split(' ').includes('one-time-code')
    const message=otp(a.fill) && !otp(b.fill)?'移除一次性验证码自动填充提示':
      !otp(a.fill) && otp(b.fill)?'新增一次性验证码自动填充提示':
      b.fill==='off'?'改为请求关闭自动填充':a.fill==='off'?'取消关闭自动填充的请求':'自动填充用途变化'
    changes.push({rule:'field-autofill',message:message+'（autocomplete）',
      testHint:'在目标设备用测试资料核对自动填充建议和对应字段，避免使用真实账号或验证码。'})
  }
  return changes
}
