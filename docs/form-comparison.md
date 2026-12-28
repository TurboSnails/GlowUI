# 画面没变，收件人却改不了

在[预约送货示例](../test/fixtures/delivery-form.html)中，给收件人输入框加上 `readonly`。收件人姓名仍在，按 Tab 也能把焦点移到输入框，但配送员无法更正姓名。

用“比较两个文件”检查这两份 HTML，结果为“不通过”。点“查看位置”能找到收件人一栏。带图对照中，灰色区域遮住收件人、送货时段和备注，字段上方的标签仍能帮助定位。

![离线报告并排列出两张遮盖后的截图，标出变成只读的收件人栏](form-comparison.png)

## 自己试一次

在仓库根目录运行，示例使用虚构数据。最后一条命令返回 2，打开生成的 `check.html`，展开“检查提示”下面的“查看改后位置”。

```sh
dir="$(mktemp -d)"
form=test/fixtures/delivery-form.html
sed 's/id="name" value/id="name" readonly value/' "$form" > "$dir/locked.html"
node src/cli.ts check "$form" "$dir/locked.html" --size 390x650 --visual "$dir/check.html" --json
```

在输出里，`field-changed` 给出了第几个控件变为只读、结构路径和改后位置。两张截图各遮盖 3 个区域，`visual.pixels` 为 0。去掉 `--visual` 仍会检出同一个问题。

如果配送备注写到一半就输不进去了，请看[输入长度、格式、范围和步长](input-limits.md)。如果某个送货时段选不到，请看[未展开的选择框怎样核对所有选项](select-options.md)。

点选项后另一道题的答案被清空，请检查[单选框分组](radio-groups.md)。点选项文字时选错了另一项，可以[核对标签实际关联的控件](form-labels.md)。若点击“选择照片”没有反应，请看[用可见标签核对上传入口](file-picker.md)。还可以核对[软键盘和自动填充提示](file-picker.md#取件码的手机键盘变了)。

## 输入正常，提交时却丢了收件人

在预约送货示例里，删除收件人输入框的 `name`，把“确认预约”按钮的 `type` 从 `submit` 改成 `button`。四个控件的焦点顺序不变，收件人姓名仍能编辑。浏览器按原生规则收集数据时会跳过这个输入框，点击按钮也不会再触发原生提交。

```sh
dir="$(mktemp -d)"
form=test/fixtures/delivery-form.html
sed 's/ name="recipient"//;s/type="submit"/type="button"/' "$form" > "$dir/changed.html"
node src/cli.ts check "$form" "$dir/changed.html" --size 390x650 --visual "$dir/report.html" --json
```

最后一条命令返回 2。可以看到 `visual.pixels` 为 0，另有两条 `field-binding`。在单页工具里选这两个文件，勾选“显示带图对照和变化区域”，点“查看位置”。下载的报告会在顶部显示首条失败原因。点“查看检查提示”，再展开“查看改后位置”即可定位。断网和禁用脚本时也能用键盘操作。

![报告首屏显示字段失去提交名称，下面的像素检查显示未检出变化](form-submission.png)

### 核对哪些提交设置

| 看到的提示 | 在源码里检查什么 |
| --- | --- |
| 失去提交名称、提交名称变化 | 查看对应字段的 `name`。标签、占位文字和 `id` 都不能替代它。 |
| 不再关联表单、改为关联其他表单 | 查看控件的 `form` 属性和目标表单的 `id`。控件可以放在表单外面，也可以属于另一个表单。 |
| 不再提交、变成重置、按钮提交值变化 | 查看按钮类型、禁用状态、名称和提交值。同一表单内的两个按钮可能提交不同操作。 |
| 提交方法变化、跳过浏览器校验 | 先看按钮的 `formmethod` 和 `formnovalidate`，再看表单上的 `method` 和 `novalidate`。 |

表单按文档顺序编号，测量到的字段和按钮在各自表单内分别编号。改动前后都有唯一且相同的表单 ID 时优先按它匹配，动态 ID 会退回顺序匹配。多个匿名表单整体重排、同类字段大量增删时请核实对应关系。提示只列出序号、变化和结构路径，字段名、表单 ID 和按钮提交值不写入这类提示。

[项目改源码复查](responsive-testing.md#截图相同为什么还会停止提交)也使用这项检查。选中页面仍有差异时会停止提交代码。抽查的关联页面显示提醒，供合并前核实。

## 确认预约却发往草稿地址

复制一个“存草稿”按钮，把文字改成“确认预约”，却忘了删掉它的 `formaction`。即使表单上的 `action` 仍然正确，点击后也可能把预约发到草稿地址。

```sh
dir="$(mktemp -d)"
sample=test/fixtures/delivery-form.html
sed 's/method="post"/method="post" action="\/booking\/save" enctype="multipart\/form-data"/' "$sample" > "$dir/base.html"
sed 's|<button |<button formaction="/booking/draft?channel=private-source" formenctype="text/plain" formtarget="_blank" |' "$dir/base.html" > "$dir/after.html"
node src/cli.ts check "$dir/base.html" "$dir/after.html" --size 390x844 --json --visual "$dir/compare.html" > "$dir/result.json"
```

命令返回 2。两张截图都遮盖了 3 处输入，差异为 0 像素，4 步 Tab 顺序没有新增问题。打开 `compare.html`，在“检查提示”里展开“查看改后位置”，可见第一个按钮同时改了提交路径、查询参数、打开方式和编码。移除示例按钮的 `formaction`、`formtarget` 和 `formenctype`，它就会重新使用表单的设置。

![离线报告用虚线框标出确认预约按钮，列出提交目标和编码的变化](form-destination.png)

| 报告里的规则 | 如何排查 |
| --- | --- |
| `form-destination` | 先查按钮的覆盖属性，再查表单的 `action`、`target`、`enctype` 和文档的 `<base>`。空提交地址指向当前文档。HTTP GET 会用表单数据替换查询串，POST 会保留地址中的查询串。 |
| `form-enter` | 从标出的输入框找到关联表单，按文档顺序查第一个属于它的提交按钮，包括表单外和隐藏的按钮。第一个按钮禁用时不会自动改用第二个。 |
| `form-variable` | 项目复查时，若同一页重复加载只有某些查询参数值自行变化，会提示人工确认。同一地址中稳定的订单号被改动，仍会判为不通过。比较两个静态文件时没有重复加载证据，会直接报告差异。 |

没有提交按钮时，若表单只有一个文本、搜索、电话、网址、邮箱、密码或数字输入框，也可能按 Enter 提交。可见默认按钮已经报告的变化会合并到按钮处。只有默认操作另有变化时，才会在输入框处单独提示。即使设置 `--tabs 0` 也会检查这些属性。

提交目标检查适用于 HTML 文件比较、静态整页重写和项目源码复查。提示只列出变化类别、标准编码或方法、序号和结构位置，不写入提交地址、参数值或窗口名。页面正文、截图或原始 HTML 仍可能含有这些内容。

### 哪些情况需要实测

检查范围是浏览器测量到的原生输入框、文本域、选择框及提交和重置按钮。检查器不会点击或提交表单。平台对 Enter 的支持、字段校验、隐藏字段、脚本拦截、动态拼装的请求和后端处理仍需在实际应用里验证。未勾选的复选框和禁用字段也可能不出现在请求里。

地址和默认按钮的判断依据是 HTML 标准的[提交算法](https://html.spec.whatwg.org/multipage/form-control-infrastructure.html#form-submission-algorithm)和[隐式提交规则](https://html.spec.whatwg.org/multipage/form-control-infrastructure.html#implicit-submission)。[Halfond、Anand 和 Orso 的研究](https://viterbi-web.usc.edu/~halfond/papers/halfond09issta.pdf#page=1)讨论了应用接口如何随参数值和执行路径变化。项目的[浏览器测试](../test/form-destination.test.ts)在独立样例中拦截全部请求，用实际按 Enter 后的 URL、方法和内容类型核对判断。

实现依据 [HTML 标准的数据条目构建规则](https://html.spec.whatwg.org/multipage/form-control-infrastructure.html#constructing-the-entry-list)、[MDN 的表单关联说明](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Attributes/form)和[按钮属性说明](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/button)。检查只读浏览器解析后的关联和属性，避免在用户页面构造 `FormData` 时[触发应用的 formdata 监听器](https://developer.mozilla.org/en-US/docs/Web/API/HTMLFormElement/formdata_event)。[Halfond 与 Orso 的研究](https://faculty.cc.gatech.edu/~orso/papers/halfond.orso.ESEC-FSE07.pdf)讨论了可见输入无法覆盖的应用接口，这也是页面核对之外仍需验证真实请求的原因。

## 怎样核对内容

- 如果只需定位控件，保留默认遮盖。HTML 比较在本机核对字段原值，字段变化提示不会列出输入值或选项原文。优先按唯一测试标识或稳定 ID 配对，数量一致时再按顺序核对剩余字段。数量变化时报告 `field-count`，仍会检查能明确对应的原字段。[查看收件人换位示例](reordered-controls.md)
- 如果要确认输入区内的文字排版，在“显示带图对照和变化区域”下勾选“在对照图中显示表单原文”，或在上述命令里改用新文件名并加 `--show-fields`。这会让完整截图和差异图显示原文，密码框仍然遮盖。取消带图或更换文件后，页面会清除显示原文的选择。
- 检查器会比较测量到的输入框、多行文本框、选择框和可编辑区域，核对类型、内容、选中项、勾选状态、禁用、只读、必填和多值设置。按钮文字继续按页面正文检查。检查不输入数据、不提交表单，也无法判断后端会怎样校验。浏览器仍能聚焦[只读控件](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Attributes/readonly)，[必填](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Attributes/required)和[多值](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Attributes/multiple)也只对适用的控件生效。

自定义下拉列表也可以检查。参见[自提点示例](aria-options.md)，了解列表关联、未保存全部选项时的提示以及位置标记。

## 分享前检查什么

遮盖发生在生成 HTML 文件对照图时。GlowUI 先对原页面检查，再把截图中测到的字段区域替换成灰色像素，最后用处理后的画面生成差异图和局部图。取消“显示区域框”只影响虚线。复选框和单选按钮仍显示勾选状态。

默认遮盖时，固定或吸附的原生按钮有时会挡住背后的输入框。若页面只含原生表单字段，GlowUI 会尝试隐藏字段再截一张图。只有确认隐藏生效、按钮整块区域的像素完全相同，才从隐藏了字段的图里取回按钮画面。[查看报名表底部的提交按钮](keyboard-coverage.md)

**请逐张检查后再分享。** 正文、标签、图像、画布、未识别的自定义控件、表单外重复出现的值和特殊绘制效果仍可能包含敏感信息。单独上传 PNG、Roborazzi 截图，以及其他工作流导出的截图没有这项表单遮盖。需要对外分享时，优先在源文件中使用示例数据。

设计参考了 [OWASP 关于日志敏感信息的建议](https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html#data-to-exclude)与 [CAPED 预印本对截图隐私和任务证据的讨论](https://arxiv.org/abs/2606.12666)。这里直接取浏览器测到的控件范围，保留周围标签和问题位置，不需要模型识别图片。
