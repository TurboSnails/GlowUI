# 从差异图找到改错的数字

一份城市徒步列表从“328 条路线”变成了“326 条路线”。两张图有 1,914 个像素不同。展开第一处局部对照，就能读到具体变化。虚线框会覆盖部分笔画，取消“显示区域框”可以看清原文。

![在差异图下方并排读到改前的 328 条路线和改后的 326 条路线](file-comparison.png)

## 在单页工具里试用

1. 打开“比较两个文件”，分别选择 [base.png](../test/fixtures/roborazzi/base.png) 和 [text-changed.png](../test/fixtures/roborazzi/text-changed.png)。两侧都选择了 PNG 时默认显示带图对照。点“开始比较”。
2. 红色标出变化像素。切换“改前”和“改后”可以原位核对，也可以选“并排”。用键盘时按 Tab 进入查看方式，再用方向键切换。窄屏上两张局部截图上下排列。
3. 点“下载带图对照”，用近期版本的浏览器打开保存的 HTML 文件。断网、禁用 JavaScript 时仍能看图、切换和展开局部。桌面与手机下载的都是同一份报告。
4. 再试一次，在每一侧同时选中同名的 PNG 和 `.uitree.json`。只用 PNG 时，结果为“需要人看”。加上 Roborazzi 的界面树，GlowUI 能读出文字已改，结果为“不通过”。

比较两个 HTML 文件时，请选好检查尺寸和系统配色（默认浅色）。[深色窄屏示例](compare-sizes.md#深色窄屏少了确认支付)演示了如何查找特定配色下消失的操作。需要截图时，手动勾选“显示带图对照和变化区域”。每个尺寸各截取改前、改后的视口。选“都查”会[把两种配色的结果放进同一份报告](compare-sizes.md#一次查完浅色和深色)，每个尺寸共四张截图。勾选“多选尺寸”和“补查两份网页的布局切换点”，可以[找出只在中间宽度消失的配送链接](compare-sizes.md)。比如[透明层挡住打印按钮](pointer-checks.md)时，画面没有变化，仍可在有位置的提示中分别查看按钮和拦截层。

下载后可[离线重走 Tab 路径](keyboard.md#在离线报告里重走-tab-路径)，查看每个控件的步数和截图位置，或只看提醒。逐步焦点特写仅在单页工具里单独开启，下载文件沿用原版和改版截图。

如果两边看起来一样，但排版都不对，请查看是否有资源未加载的提示。点击“补选素材”可以分别补充两边的本地文件夹。[按示例核对文件层级](comparison-assets.md)。

即使报告显示“未检出像素变化”，也要查看检查提示。截图会固定动画，GlowUI 在固定前检查是否新增了持续动效。[看取件按钮的动效检查和复查](reduced-motion.md)

列表里有重复的下载入口时，可以[核对哪一行的凭证指错了](course-bookings.md)。这个例子只给订单行加了测试标识。

**只想分享问题和复查步骤**时，点“分享检查清单”。带图报告顶部也能单独下载 [Markdown 清单](comparison-checklist.md)。分享前请分清文件，HTML 仍然包含完整截图。

**以后还要复查同一批尺寸**时，勾选“在带图对照中附上复查记录”，或给 `--visual` 加上 `--embed-recheck`。下次可把报告直接交给“导入复查记录”或 `--against`。默认关闭，仅适用于两个 HTML 文件。[看支付入口修订前后的复查示例](comparison-recheck.md#直接用带图对照复查)

**分享前检查所有尺寸的完整截图和提示文字。** HTML 对照图默认遮盖测到的表单输入区，正文和图片里的姓名、订单号仍可能出现。PNG 和 Roborazzi 不会自动遮盖。收起局部或切换视图不会从文件中移除截图。[试试只读输入框和表单遮盖](form-comparison.md)。文件比较在本机完成，不调用 AI。换文件会清空页面上的旧结果，已经下载的文件仍留在本地。

## 在终端复现

从仓库根目录运行。第一条检查返回 3，第二条返回 2。两个文件都能直接打开。

```sh
dir="$(mktemp -d)"
sample=test/fixtures/roborazzi
node src/cli.ts check "$sample/base.png" "$sample/text-changed.png" --visual "$dir/image.html" --json
node src/cli.ts check "$sample/base.uitree.json" "$sample/text-changed.uitree.json" --visual "$dir/tree.html"
```

`--visual` 只创建新的 HTML 文件。单尺寸与 `--json` 合用时，`visual` 给出绝对路径、变化像素数、区域总数和局部坐标，不把图片写到标准输出。上述 PNG 示例的第一个区域从左上角起向右 78 像素、向下 122 像素，宽 150、高 38。尺寸不同时仅显示两张原图，JSON 省略 `pixels`。

## 怎样读结果

- PNG 和 Roborazzi 的整图使用 [pixelmatch](https://github.com/mapbox/pixelmatch) 的阈值 0，计入抗锯齿差异。Roborazzi 的检查结论另按元素与允许范围判断，整图会显示允许范围内的变化。
- HTML 沿用网页检查的阈值 0.02，忽略部分抗锯齿差异。建议在同一机器、浏览器和字体环境下截图，见 [Playwright 视觉比较说明](https://playwright.dev/docs/test-snapshots)。
- 参考[按区域查看视觉回归差异的研究](https://www.jstage.jst.go.jp/article/ipsjjip/28/0/28_268/_article/-char/en)，GlowUI 用 8×8 像素网格把相邻的变化归在一起，斜向也算相邻。每组按实际变化像素取边界。相近的控件可能合在一组，一个控件也可能分成几组。差异图保留全部变化点，局部最多列出变化像素最多的 12 组。区域大小不代表问题严重程度。
- 带图对照限制每张图 3,200 万像素，重编码后的两张 PNG 和差异图合计最多 24 MiB。超过限制可以缩小图片或关闭带图选项。
