# 放大后，取书时段还看得全吗？

[松果书店的取书表单](../test/fixtures/pickup-reading.html)里选中了“周六下午两点至四点”。在 390×844 的画面上，页面左右都没有溢出。字号放大到 200% 后，下拉框里只看得到开始时间的一部分。顾客无法直接核对什么时候取书。

## 在网页里核对同一处

1. 打开单页工具，导入示例，选择手机尺寸 390×844。展开“检查原页面”，点“检查大字和间距”。无需生成方案。
2. 在“字号 200%”下找到下拉框的提醒，点“查看位置并对照”。按 Tab 选择“原字号”或“字号 200%”，按空格切换。取景范围相同，标记会跟随控件移动。按 Esc 回到刚才的提醒。
3. 切到“加大间距”，再看选中项末尾的“点”。本机 Chrome 中，按钮和预约编号提示还能读全，时段末尾已经被截掉。

| 原字号 | 字号 200% |
| --- | --- |
| ![取书时段完整显示到下午四点](reading-select-before.png) | ![放大后下拉框下移，选项只露出周六下午两的部分文字](reading-select-large.png) |

“阅读检查尺寸”可从主尺寸、常用尺寸和已有截图的宽度中选择，也可以自定义。选好尺寸和配色后，再点“重新检查大字和间距”。不同尺寸和配色可以[切换查看并合并导出](reading-history.md)。如需保留同一设置下的多次结果，请先[保存离线报告](offline-report.md)并把文件复制到其他位置。阅读检查的截图会显示表单内容，分享前请逐张查看。

## 验证修复，也试一遍窄屏

从仓库根目录在临时目录中建立示例。第一轮阅读检查预期返回 3，表示需人工确认。在只要命令失败就退出的终端里，请分步运行。

```sh
dir=$(mktemp -d)
sample=test/fixtures/pickup-reading.html
GLOWUI_HOME="$dir" node src/cli.ts new book --html "$sample" --size 390x844 --scale 1
GLOWUI_HOME="$dir" node src/cli.ts reading book
GLOWUI_HOME="$dir" node src/cli.ts report book --images
```

把三个固定宽度的控件都改成占满表单。用同一份文件分别检查两种尺寸。

```sh
sed 's|</style>|input,select,input[type=submit]{width:100%}</style>|' "$sample" > "$dir/wide.html"
GLOWUI_HOME="$dir" node src/cli.ts new wide --html "$dir/wide.html" --size 390x844 --scale 1
GLOWUI_HOME="$dir" node src/cli.ts reading wide
GLOWUI_HOME="$dir" node src/cli.ts reading wide --size 320x740
```

在 390×844 下，两种设置都不再提示，退出码为 0。在 320×740 下，字号翻倍后仍有一条提醒，退出码为 3。原来表单两侧各留了屏幕宽度的 6%，控件占满表单也容不下全部文字。

下面的副本仅在窄屏收窄页面边距和下拉框内边距，保留文字与字号。最后一条检查在本机返回 0。放大后选项文字靠近箭头，还应试试其他字体、语言和更长的时间段。

```sh
sed 's|</style>|@media(max-width:370px){main{width:calc(100% - 12px)}select{padding-inline:0}}</style>|' "$dir/wide.html" > "$dir/narrow.html"
GLOWUI_HOME="$dir" node src/cli.ts new narrow --html "$dir/narrow.html" --size 320x740 --scale 1
GLOWUI_HOME="$dir" node src/cli.ts reading narrow
```

## 提醒的依据

[W3C 的 F69 示例](https://www.w3.org/WAI/WCAG22/Techniques/failures/F69)说明了文字放大后被截断的情形。[AccessiText 研究](https://ics.uci.edu/~seal/publications/2022_FSE_AccessiText.pdf)在 Android 上对照不同字号的画面和控件信息。GlowUI 在浏览器中独立检查字号和间距，只提示原先放得下、调整后某个方向放不下的控件，保留两次实测位置供核对。

| 检查项 | 复核重点 |
| --- | --- |
| `select-truncated` | 收起的原生单选下拉框里，当前选项能否读全。只检查当前选项 |
| `placeholder-truncated` | 空输入框或多行文本框里的提示是否完整。必要的填写要求宜放在输入框外 |
| `button-truncated` | 原生 `input` 提交、重置和普通按钮上的文字是否完整。普通 `button` 的正文沿用文字裁切检查 |
| `field-scroll` | 单行文本框或多行文本框新出现了滚动需求。请实际移动光标或滚动，确认能否读到末尾 |

输入内容和多行提示主要比较浏览器的[滚动宽度](https://developer.mozilla.org/en-US/docs/Web/API/Element/scrollWidth)与可见宽度，多行框也检查高度。单行占位提示和选中项可能不改变滚动宽度，因此还用 [measureText](https://developer.mozilla.org/en-US/docs/Web/API/CanvasRenderingContext2D/measureText) 按计算字体与字距估算尺寸。默认下拉箭头预留 12 个 CSS 像素，去掉系统外观时不额外预留。浏览器原生绘制、字体回退和自定义样式都会影响结果。

这些提醒不含字段原文、字宽或密码长度。密码、日期等特殊输入、列表式选择框、纵排和自绘控件内部需人工检查。未发现新增问题也可能是原字号下就有截断。请同时看原页面，确认能否选中正确的时段、读回编号并完成预约。
