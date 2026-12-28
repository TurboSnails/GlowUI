# 深色模式下，能看清入场时间吗？

[松林美术馆的预约页](../test/fixtures/ticket-contrast.html)有一行“周六下午两点至四点”。在 390×844 下，放大字号和加大间距都没有导致文字丢失。但原字号下，深色主题的时间文字与背景的对比度只有 **3.31∶1**，低于普通正文的 4.5∶1 门槛。

![原字号截图局部，框出深色下对比度不足的入场时间](reading-contrast-location.png)

## 查看和试色

1. 把示例 HTML 导入单页工具，展开“检查原页面”。选择 390×844 和“两种都查”，点“检查大字和间距”。在项目页也可以直接检查一版方案。
2. 选择标有“原字号对比度需确认”的深色记录，点“原字号”。“查看位置”能在该组原图上标出元素。屏幕以外的文字可能只有路径。
3. 在[当前色和试色预览](reading-contrast-preview.png)里核对文字颜色。此例背景为 `#142c27`，当前文字为 `#657c76`。只改深色主题下的 `time`，试用 `#7f928d` 后，计算值约为 4.508∶1。实际页面光照、字体粗细等仍会影响阅读体验，可以再试更亮的颜色。
4. 项目页可以把测得的对比度不足[加入修改清单](revising-checks.md)。清单会带上原尺寸、配色、屏次、可用的元素路径、测量值和目标值。手动试色和检查都不用 AI，提交修改才会调用模型。试色不会改写页面。

点“自定义试色”可以输入自己的色值。遇到同一文字色用于多种背景时，按钮会显示组数。打开后可逐组核对，直接定位到原本合格、改色后可能看不清的位置。[看预约凭证的两种情况](reading-shared-colors.md)。

### 为什么有时没有建议色

- **测得对比度不足**。GlowUI 在本次原字号画面运行 axe-core 的 `color-contrast` 检查。能取得可靠的色值和门槛时，会在同一个背景上显示文字色建议。普通正文通常要求 4.5∶1，大号文字通常要求 3∶1。具体例外和大号文字定义见 [W3C 对 WCAG 2.2 第 1.4.3 条的说明](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html)。
- **需要人工核对**。文字与背景接近同色、背景含渐变或图片时，工具可能无法判定。对于 axe-core 返回的待核对位置，只说明原因，不给出确定的改色建议，也不自动将它列为可交给模型修复的缺陷。图片中的文字、装饰文字和复杂叠层仍需人工辨认。[W3C 讨论了自动化检测的限制](https://www.w3.org/TR/accessibility-conformance-challenges/)。
- **未检出提示**。这一结论限于本次原字号下实际检查到的内容。动态页面、悬停状态、网站自己的主题开关都可能改变画面。老记录没有这项数据时，重新检查才会得到结果。

试色思路参考 [Inverse Color Contrast Checker](https://doi.org/10.1145/3441852.3476529)。GlowUI 固定背景色，在 sRGB 中分别向黑、白逐步混合文字色，按最终的 8 位色值计算对比度，取两条路径中变化较小的可用样例。门槛判断使用未四舍五入的数值。透明度、遮罩和文本阴影都可能让实际效果偏离这个纯色估算。请修改副本后复测，尤其要留意同一个设计变量影响的其他组件。

## 在命令行复现

从仓库根目录运行。第三条命令预期返回 3，如果终端遇到非零退出码就停止，请分步执行。

```sh
dir=$(mktemp -d)
sample=test/fixtures/ticket-contrast.html
GLOWUI_HOME="$dir" node src/cli.ts new visit --html "$sample" --size 390x844 --scale 1
GLOWUI_HOME="$dir" node src/cli.ts reading visit --both-schemes
GLOWUI_HOME="$dir" node src/cli.ts report visit --readings --images
```

命令行 JSON 中，每组的 `contrast.findings` 独立于 `tests` 里的大字和间距。低对比度提醒使用 `axe-color-contrast`，待人工核对使用 `contrast-review`。两类提醒都会使阅读检查返回 3。位置和试色数据不包含页面原文。整份报告的其他提醒和截图仍可能含有敏感信息。

离线报告有对比度提醒时会单独列出“原字号对比度”，并复用同一张原图。上面的两组记录共六张图。修改副本后再检查两种配色。

```sh
sed 's/#657c76/#7f928d/' "$sample" > "$dir/fixed.html"
GLOWUI_HOME="$dir" node src/cli.ts new fixed --html "$dir/fixed.html" --size 390x844 --scale 1
GLOWUI_HOME="$dir" node src/cli.ts reading fixed --both-schemes --json
```

本机 Chrome 实测退出码变为 0，两组的对比度、大字和间距均未检出提醒。可以对照[改前](reading-contrast-before.png)和[改后](reading-contrast-after.png)的深色截图。
