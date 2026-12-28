# 两组“是”和“否”，正在回答哪一道题？

[配送偏好示例](../test/fixtures/delivery-options.html)先问送达前是否需要电话联系，再问是否需要收据。如果第一组单选框误用了第二个标题的 ID，用户选择“是”时，听到的题目可能和实际保存的偏好不同。

在 390 × 844 视口实测，两版截图相差 0 像素，Tab 都有 3 个停靠点。Chrome 仍然识别出四个单选框，变化发生在它们所属的组上。

| 单选框 | 原来的分组名称 | 引用出错后的分组名称 |
| --- | --- | --- |
| 第 1、2 个 | 送达前需要电话联系吗？ | 需要随包裹附上收据吗？ |
| 第 3、4 个 | 需要随包裹附上收据吗？ | 需要随包裹附上收据吗？ |

## 查看证据

在单页工具里选择“比较两个文件”，上传两份 HTML，勾选“显示带图对照和变化区域”。选择“查看原分组标题”，用 Tab 移动到“原控件”或“原分组标题”，按空格切换。红框标记选项，蓝色虚线框标记改前与它关联的题目。Esc 返回提示。离线报告里可以分别展开这两个位置。

![配送偏好页面中，蓝色虚线框标出第一组单选框对应的原题目“送达前需要电话联系吗？”](control-groups.png)

## 从仓库复现

在仓库根目录逐条运行。第一次检查返回 3，需要人工确认。第二次用原文件模拟修订版，返回 0，显示“本次未检出 1 处”。“是”和“否”共用同一个题目，按一处统计。两题互换标题则会报两处。

```sh
dir=$(mktemp -d)
sample=test/fixtures/delivery-options.html
sed 's/aria-labelledby="private-call"/aria-labelledby="private-receipt"/' "$sample" > "$dir/cut.html"
node src/cli.ts check "$sample" "$dir/cut.html" --size 390x844 --visual "$dir/first.html" --embed-recheck
node src/cli.ts check "$sample" "$sample" --against "$dir/first.html" --visual "$dir/fixed.html"
```

## 如何处理

- 使用原生控件时，可以用 `fieldset` 包住同一题的选项，在第一个 `legend` 中写题目。每个选项仍需自己的 `label`。参见 [W3C 表单分组指南](https://www.w3.org/WAI/tutorials/forms/grouping/)。
- 使用 `role="radiogroup"` 时，检查组上的 `aria-labelledby` 是否指向本题唯一的标题 ID。示例中第一组应指向 `private-call`。同时核对每个选项的名称和选中状态。参见 [WAI-ARIA 单选组模式](https://www.w3.org/WAI/ARIA/apg/patterns/radio/)。
- 在真实页面开启读屏，用 Tab 进入第一题，确认题目、选项和选中状态。用方向键切换单选项，再进入第二题，检查两题能否区分。不同读屏软件和设置下，题目不一定会随每个选项重复。

同一份示例中，即使读屏名称正确，点击文字仍可能[选到另一个单选框](form-labels.md)。如果确实选中了预期选项，却同时取消了另一道题的答案，请检查[单选框的互斥关系](radio-groups.md)。

## 检查范围

| 提示 | 含义 |
| --- | --- |
| `control-group` | 已匹配的单选框或复选框原来有分组名称，现在名称消失或变化。先确认题意和选项归属是否按预期调整。 |
| `control-group-variable` | 重复加载时，分组名称也有波动。请先对齐页面数据和操作状态。 |
| `control-group-unavailable` | 没有完整读到分组信息。请手动核对。 |

GlowUI 对照可匹配的原生及自定义单选框、复选框，检查 DOM 祖先中的 `fieldset`、`group` 和 `radiogroup`。每组只读取一次 Chrome 无障碍树中的名称。嵌套题目会逐层核对。单纯换 ID、改变多余空白、增加组名或用等价标注方式保留原名，都不会单独触发提醒。旧记录没有分组数据时跳过这一项。

[表单标签关联研究](https://doi.org/10.1145/1866029.1866041)讨论了如何从多个候选标签推断控件对应的文字。这里直接使用浏览器计算出的名称。只有命名来源是能在截图中定位的 `legend` 或 `aria-labelledby` 目标时，才会标出原分组标题，最多显示三处。仅有 `aria-label` 时，查看原控件即可。

检查不会改变选项或提交表单。它无法判断一直关联错误的题目，也可能遗漏仅通过 `aria-owns` 连接的组、未显示或禁用的选项，以及改动后[无法对应的控件](control-semantics.md)。本机复查记录使用名称摘要和结构位置。这项提示不包含题目或 ID 原文，分享截图前仍需检查页面内容。
