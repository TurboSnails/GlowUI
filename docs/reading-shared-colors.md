# 改了时间的颜色，入场须知还看得清吗？

[预约凭证](../test/fixtures/receipt-contrast.html)上的时间和入场须知共用 `--note: #888888`。在项目页或单页工具里检查大字和间距，选“原字号”，找到白底上的时间，点“在 2 组背景上试色”。切换检查记录时，试色窗口只使用当前记录里的颜色、门槛和位置。

## 窄屏要分别设色

390×844 下，时间在白底上只有 3.54∶1。“单处建议”把它加深到 `#767676`，对比度就达到 4.54∶1。但如果直接改共享变量，深灰底的入场须知会从 **4.59∶1 降到 3.58∶1**。在这两个背景上，没有同一种不透明文字色能同时达到 4.5∶1。

![窄屏下，全局套用白底的建议色会让深灰底的文字低于门槛](reading-color-conflict.png)

点第二组的“查看位置”，可以在原字号截图上找到入场须知。按 Esc 回到试色窗口，再按一次返回原来的按钮。截图始终保留检查时的颜色。这个例子只需单独加深白底上的时间。

## 宽屏能共用一个色值

820×1180 下，入场须知的背景变成了浅灰。点“共用建议”试用 `#565656`，白底和浅灰底分别达到 7.33∶1 和 4.57∶1。

![共用建议在两个浅色背景上都达到正文门槛](reading-color-common.png)

也可以用取色器，或者输入 3 位、6 位十六进制颜色，可省略开头的 `#`。结果随输入更新，点“复制色值”可复制完整的六位色值。试色在本地完成，不会调用模型、修改源文件或覆盖检查记录。直接关闭窗口会丢弃临时输入。项目页中，点第一组样例下的“用此色将这处加入修改清单”，可以[指定这一处的颜色并在新稿上实测](revising-checks.md#修改原字号下的文字颜色)。单页工具只提供试色和复制。

## 用命令行验证

在仓库根目录运行。下面使用临时目录。两次阅读检查预期都返回 3，表示有提醒。

```sh
dir=$(mktemp -d)
sample=test/fixtures/receipt-contrast.html
GLOWUI_HOME="$dir" node src/cli.ts new receipt --html "$sample" --size 390x844 --scale 1
GLOWUI_HOME="$dir" node src/cli.ts reading receipt
GLOWUI_HOME="$dir" node src/cli.ts reading receipt --size 820x1180
GLOWUI_HOME="$dir" node src/cli.ts report receipt --readings --images
```

先验证全局改色的风险。新副本的阅读检查仍返回 3，问题位置从 `section > p` 移到了 `footer > p`。

```sh
sed 's/#888888/#767676/' "$sample" > "$dir/global.html"
GLOWUI_HOME="$dir" node src/cli.ts new global --html "$dir/global.html" --size 390x844 --scale 1
GLOWUI_HOME="$dir" node src/cli.ts reading global
```

接着从原文件另做一个副本。默认只改时间，700 像素以上两处正文都用深灰色。两组复查均返回 0。

```sh
sed 's|</style>|section p{color:#767676}@media(min-width:700px){main p{color:#565656}}</style>|' "$sample" > "$dir/fixed.html"
GLOWUI_HOME="$dir" node src/cli.ts new fixed --html "$dir/fixed.html" --size 390x844 --scale 1
GLOWUI_HOME="$dir" node src/cli.ts reading fixed
GLOWUI_HOME="$dir" node src/cli.ts reading fixed --size 820x1180
```

## “共用”能说明什么？

- **相同的文字色可能来自不同样式。** 这里只把原字号下计算出的不透明 RGB 与检测色一致的文字放在一起。每种背景与门槛的组合保留一个位置。同一背景上的大字和正文门槛不同，也会分组。图片、渐变和透明叠加等复杂情况还需[人工核对](reading-contrast.md)。
- **试色范围有限。** 每条提醒最多列出 24 组，优先保留采用单处建议后会从达标变为不足的组合。用 `reading --json` 可查看 `contrast.findings[].colorSample.shared`，其中 `uses` 是列出的组合，`total` 是测得的组合总数。若有截断，达标计数与 `common` 只涵盖列出的组合。
- **“没有共用色”和“暂未找到”含义不同。** 根据 [WCAG 2.2 的对比度公式](https://www.w3.org/TR/WCAG22/#dfn-contrast-ratio)，每种背景都能算出允许的文字相对亮度范围。只有这些范围没有交集时才标记 `incompatible`。有交集时，先沿原色到黑、白的方向试色，再尝试中性灰。这些路径未必覆盖所有可用的 RGB。门槛判断用[未经四舍五入的计算值](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html)。

在选色时直接展示其他位置的结果，这一交互参考了 Siu 等人关于创作过程中即时反馈的研究 [ColorA11Y](https://arxiv.org/abs/2608.23852)。试色给出的是固定背景下的估算，实际修改后请按原来的尺寸和配色重新检查。
