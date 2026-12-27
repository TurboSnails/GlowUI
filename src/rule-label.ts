const labels: Record<string,string> = {
  'control-description':'读屏说明变化', 'control-description-variable':'读屏说明不稳定', 'control-description-unavailable':'未能读取说明',
  'pointer-blocked':'点击被拦截', 'pointer-none':'控件未接收点击', 'pointer-small-area':'可点击区域偏小', 'control-variable':'控件语义不稳定', 'control-name':'无障碍名称变化', 'control-role':'控件角色变化', 'control-gap':'切换处缺少操作入口', 'control-missing':'操作入口未匹配',
  'overflow-x':'横向溢出', 'text-clipped':'文字裁切', 'text-overlap':'文字重叠', 'offscreen-text':'文字超出画面',
  'not-dark':'未切换深色', covered:'页面遮挡', restless:'画面变动',
  'axe-button-name':'按钮名称', 'axe-color-contrast':'对比度', 'axe-link-name':'链接名称', 'axe-image-alt':'图片替代文字',

  'text-missing':'文字缺失','text-added':'新增文字','text-order':'文字顺序变化','text-wrap':'文字新增折行',
  'state-changed':'控件状态变化','image-changed':'图片变化','image-ratio':'图片比例变化','image-broken':'图片加载失败',
  'out-of-scope':'超出修改范围','layout-shift':'元素位移','unexplained-pixels':'未解释的画面变化',
  structure:'元素数量变化',height:'页面高度变化',veil:'遮罩或裁切变化',contrast:'对比度下降','contrast-lost':'对比度跌破阈值',
  'link-changed':'链接变化','link-variable':'链接不稳定','field-binding':'提交设置变化','field-count':'控件数量变化',
  'field-changed':'表单控件变化','field-options-incomplete':'选项未完整核对','controls-unavailable':'控件未完整核对',
  'tab-removed':'移出 Tab 路径','tab-order':'Tab 顺序变化','focus-invisible':'焦点不可见','focus-obscured':'焦点被遮挡',
  'axe-label':'表单标签缺失','axe-autocomplete-valid':'自动填充属性','axe-aria-valid-attr-value':'ARIA 属性值',
}
export const ruleLabel = (rule:string) => Object.hasOwn(labels,rule) ? labels[rule]! : rule
