# 上午仍能预约，下午选项却没了

预约送货页面默认显示上午。如果下午时段被删掉、被禁用，或者对应的提交值变了，折叠的选择框看起来依旧正常。用 GlowUI 比较两份 HTML，能在不展开菜单、不提交订单的情况下定位这些变化。

下图中，第二项变为禁用，第三项的文字没变，但提交值变了。截图中的灰色块遮住了选中内容，虚线框标出要核对的选择框。

![离线检查提示列出被禁用的第二项和提交值变化的第三项，标记送货时段的位置](select-options.png)

## 用配送示例复现

从仓库根目录执行。示例里的收件人和时段都是虚构数据。

```sh
dir="$(mktemp -d)"
sed 's|</select>|<option value="evening">晚上 6–9 时</option></select>|' \
  test/fixtures/delivery-form.html > "$dir/before.html"
sed 's/value="pm"/value="pm" disabled/; s/value="evening"/value="late"/' \
  "$dir/before.html" > "$dir/after.html"
node src/cli.ts check "$dir/before.html" "$dir/after.html" \
  --size 390x650 --visual "$dir/check.html" --json
```

退出码为 2。打开 `check.html`，在“检查提示”中展开“查看改后位置”。也可以在单页工具里点“比较两个文件”，选择这两份 HTML。勾选带图对照后可点“查看位置”，不勾选也能看到序号。

| 改动 | 判断依据 | 去哪里核对 |
| --- | --- | --- |
| 第二项被禁用 | 总数仍为 3，可选项由 3 减为 2 | 该项及所在分组的 `disabled` |
| 第三项提交值变化 | 显示文字没有变化，同名项的值不同 | 该项的 `value` 和后端约定 |
| 只在开头插入一项 | 其余选项的相对顺序保持不变 | 只报告新增，不逐一报告位置后移 |

## 怎样读序号和数量

在 JSON 中找到带有 `options` 的 `field-changed` 提示。其 `locations` 指向选择框。提示中“第 2 个表单控件”指送货时段这个控件，下面的序号则从这个选择框的第一项开始数。

- `before` 和 `after` 分别提供选项总数 `total` 和可选数量 `available`。这里统计选项自身及分组的状态，整个选择框是否禁用另行比较。
- `changes` 中每类变化提供 `kind`、`count` 和一个示例。示例的 `before`、`after` 从 1 开始，按 [select.options](https://developer.mozilla.org/en-US/docs/Web/API/HTMLSelectElement/options) 的顺序，包含隐藏项和禁用项，分组标题不占序号。新增项只有改后序号，移除项只有改前序号。
- 类别包括新增和移除、禁用和启用、隐藏和恢复显示、文字、提交值、分组与顺序。一项可能有多种变化，不能把各类数量直接相加当作选项数。选项名称、分组文字和提交值不写入变化明细。[表单截图的遮盖范围](form-comparison.md#分享前检查什么)仍适用。

## 检查边界

GlowUI 检查静态 HTML 中测量到的原生 `select`，包含多选列表。只读浏览器解析出的控件属性，不请求后台数据。脚本加载的选项需要先保存到 HTML 中。使用 `combobox` 或 `listbox` 的组件请看[自提点示例](aria-options.md)。没有声明列表关系的搜索建议和业务校验不在范围内。若变动是有意调整营业时段，请核对原页面与业务需求后再判断。

[MDN 说明](https://developer.mozilla.org/en-US/docs/Web/API/HTMLOptionElement/disabled)中提到，禁用分组时，子选项自身的 `disabled` 属性可能仍为假。GlowUI 读取浏览器的 `:disabled` 匹配结果，并检查选项或分组的 `display: none`。可选数量不能保证选项在每个操作系统上都清晰可见。

比较思路参考了 [Memon 等人关于 GUI 状态和控件属性的研究](https://www.cs.umd.edu/~atif/pubs/MemonFSE2000-abstract.html)。这里以改前文件为基准。先保留未变化的项，再核对分组、值和文字。重复项按出现次数逐个匹配。若文字和值同时改变且无法配对，会显示为移除和新增。存在多个完全相同的选项时，示例序号只是一个候选位置。
