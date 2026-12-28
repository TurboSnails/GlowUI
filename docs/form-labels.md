# 为什么点“是”却选中了“否”？

[配送偏好页](../test/fixtures/delivery-options.html)的第二道题询问是否需要收据。改版时如果把“是”的 `for` 复制成了“否”的控件 ID，点左边的圆圈仍能选“是”，点旁边的“是”字却会选中右边的圆圈。

在 390 × 844 下，实测改前改后相差 0 像素，Tab 都有 3 个停靠点。两个单选框都有独立的 `aria-label`，Playwright 无障碍快照也相同。浏览器测试在两版中分别点击“是”字，原版选中了“是”，改后选中了“否”。在 Chrome 模拟触屏上，320、390 和 768 像素宽度下结果一致。改后点左侧文字会选“否”，点左侧圆圈仍能选“是”。GlowUI 的标签检查只读取浏览器解析出的关联，不点击标签、不填写或提交表单。

| 红框标出“是”的点击区域 | 蓝色虚线框标出它关联的“否” |
| --- | --- |
| ![表单标签在左边的“是”上](form-label.png) | ![实际关联的单选框在右边的“否”上](form-label-target.png) |

## 查看与复查

在单页工具中选择“比较两个文件”，依次上传两份 HTML，勾选带图对照。点“查看标签和控件”，按 Tab 移到“关联控件”，按空格切换。两处标记共用改后截图，按 Esc 回到提示。离线报告中分别展开“查看表单标签”和“查看关联控件”也能核对。只有一侧能在截图上定位时，只显示可用的标记。

在仓库根目录逐条执行。第一条检查返回 2，报告 `field-label`。第二条用原版模拟修订版，沿用上次的尺寸和配色，返回 0。两处定位框对应一个标签，复查显示“本次未检出 1 处”。

```sh
dir=$(mktemp -d)
sample=test/fixtures/delivery-options.html
sed 's/for="private-receipt-yes"/for="private-receipt-no"/' "$sample" > "$dir/cut.html"
node src/cli.ts check "$sample" "$dir/cut.html" --size 390x844 --visual "$dir/first.html" --embed-recheck
node src/cli.ts check "$sample" "$sample" --against "$dir/first.html" --visual "$dir/fixed.html"
```

## 修正关联

- 将“是”的 `for` 恢复为 `private-receipt-yes`，确认它与相应单选框的 `id` 一致且 ID 唯一。重复 ID 可能让浏览器先找到别的元素。也可以把控件放入对应的 `label` 中。参见 [HTML 标签关联规则](https://html.spec.whatwg.org/multipage/forms.html#the-label-element)。
- 在没有真实业务副作用的测试页，先选中另一项，再分别点文字和圆圈。两次应选中同一项。对于文本框，检查点标签后光标落在哪里。文字和控件的关联有助于扩大可点区域，参见 [W3C 表单标签指南](https://www.w3.org/WAI/tutorials/forms/labels/)。
- 同时核对[题目和选项的读屏名称](control-groups.md)。[Seckler 等人的表单可用性研究](https://doi.org/10.1145/2556288.2557265)综合考察了完成时间、提交尝试和眼动等指标。这里用真实点击验证选项归属，不能据此推算用户的完成速度。

## 如何判断

GlowUI 读取 [HTMLLabelElement.control](https://developer.mozilla.org/en-US/docs/Web/API/HTMLLabelElement/control)，分别匹配两版的标签和控件。标签优先使用稳定标识，再尝试唯一的显示文字和结构位置。目标优先使用两版唯一的 ID 或测试标识，剩余目标只在同类型数量一致且标识无冲突时按顺序配对。

- 原先可用的标签已失去关联、指向其他控件，或关联的隐藏开关已被禁用，文件检查判为不通过。仅更换 ID 且关联保持一致时不会单独报错。常规可见字段的禁用状态另由[表单控件检查](form-comparison.md)处理。
- 找不到原标签或无法确定两版目标是否对应时，提示人工核对。标签序号按对应页面中有布局框的标签顺序计算。重新排序同名标签或无稳定标识的同类控件时，结果可能有误。
- 适用于两份 HTML、整页改写和改源码后的项目核对。支持原生输入框、按钮、选择框和多行文本框，包括可见标签关联的隐藏单选框与复选框。[文件选择入口](file-picker.md)另行检查。
- 这项比较无法判断两版都存在的错误，也不会执行自定义点击逻辑。标签中的链接、脚本拦截和覆盖层可能改变实际操作。提示不含标签原文、字段值或 ID，截图中仍可见题目和选项，分享前请核对。
