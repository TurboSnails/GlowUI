# 配送备注只能写到一半

配送员要填 `GATE 12B`。页面改版后，备注框的 `maxlength` 从 120 缩短到 6。默认备注仍然显示，按 Tab 也能进入，重新输入时却只留下 `GATE 1`。浏览器在输入时已经截断了文字，读取 `validity.tooLong` 仍可能得到 `false`。

在单页工具里选择“比较两个文件”，勾选“显示带图对照和变化区域”。报告会告诉你在测试页输入 7 个英文字母，比较两版实际保留的长度。点“查看位置”能找到备注栏。导出的离线报告也有这条复查方法，可以用键盘展开定位图。

![检查提示显示长度上限从 120 降至 6，建议输入 7 个英文字母，并框出已经遮盖的配送备注栏](input-limits.png)

## 复现和修复

在仓库根目录运行以下命令，使用[虚构预约数据](../test/fixtures/delivery-form.html)。

```sh
dir="$(mktemp -d)"
sample=test/fixtures/delivery-form.html
sed 's/<textarea /<textarea maxlength="120" /' "$sample" > "$dir/base.html"
sed 's/maxlength="120"/maxlength="6"/' "$dir/base.html" > "$dir/short.html"
node src/cli.ts check "$dir/base.html" "$dir/short.html" --size 390x844 --json --visual "$dir/report.html" > "$dir/check.json"
```

最后一条命令返回 2。打开 `report.html`，可以看到第 3 个表单控件的变化。检查结果中 `visual.pixels` 为 0，四个 Tab 步骤都没有新增问题。去掉带图选项或设置 `--tabs 0` 仍会检查输入限制。

下面的命令先保存两个尺寸的检查记录，再恢复原来的长度上限，按原尺寸复查。

```sh
node src/cli.ts check "$dir/base.html" "$dir/short.html" --size 390x844,1280x800 --tabs 0 --json > "$dir/multi.json"
sed 's/maxlength="6"/maxlength="120"/' "$dir/short.html" > "$dir/restored.html"
node src/cli.ts check "$dir/base.html" "$dir/restored.html" --against "$dir/multi.json" --json --visual "$dir/clean.html" > "$dir/clean.json"
```

第一次比较返回 2，修复后的比较返回 0。两种尺寸的“本次未检出”都会列出第 3 个表单控件的长度变化。若字段调换了位置，报告会[按能对应上的原字段复查](reordered-controls.md)。

## 如何读提示

| 规则 | 排查方法 |
| --- | --- |
| `field-length` 输入长度 | 查看文本类输入框和多行文本框的 `minlength`、`maxlength`。用英文字母试填可以避开有些表情占多个 UTF-16 码元的问题。 |
| `field-format` 输入格式 | 查看 `pattern` 的内容和转义。缺少属性或表达式语法无效时不应用该规则，空表达式会限制非空输入。用一条原来能通过和一条原来会被拒绝的示例核对。 |
| `field-range` 取值范围 | 核对数字、滑块、日期、月份、周、时间和本地日期时间的 `min`、`max`。用原边界和邻近值试填。时间范围可以跨午夜。 |
| `field-step` 输入步长 | 查看 `step`、`min` 和原始 `value`。同样是步长 2，起点为 3 时可填 5，起点改为 4 时就不行。设为 `any` 会移除步长限制。 |

读取限制时只检查有布局框且参与浏览器校验的原生输入框和多行文本框。禁用、只读、必填、内容和选项变化另有[表单检查](form-comparison.md)。浏览器解析后相同的数值和时间写法不会单独报错，例如 `1.0` 和 `1`、`09:10:00` 和 `09:10`。两条有效正则表达式只要写法改变就会提示，是否接受完全相同的输入仍需人工确认。

同一套检查用于 HTML 文件比较、静态整页重写和[项目源码复查](responsive-testing.md#截图相同为什么还会停止提交)。提示保留输入长度和变化方向，不附带格式表达式、数字和日期边界或输入原文。截图中其他位置的文字、代码和补丁仍可能含有敏感信息。

## 验证依据

GlowUI 不会在用户页面试填、触发校验或提交订单。它读取浏览器解析后的属性，使用脱离文档的控件换算时间与数值。脚本动态校验、字段间依赖、界面提示和后端规则需要在实际应用中验证。

- 长度和步长依据 MDN 的 [maxlength](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Attributes/maxlength)、[minlength](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Attributes/minlength) 和 [step](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Attributes/step) 说明。格式语法依据 [HTML 标准关于 pattern 的规则](https://html.spec.whatwg.org/multipage/input.html#the-pattern-attribute)。
- [Alian 等人关于表单测试生成的研究](https://arxiv.org/abs/2402.00950)通过逐项违反约束来构造测试。这里借鉴这种方法，在[独立浏览器样例](../test/input-limits.test.ts)里每次改变一条限制，用实际可输入长度和浏览器校验结果核对提示。可运行 `node --test test/input-limits.test.ts` 复现。
