# 只在中间宽度消失的配送链接

[北仓配送页](../test/fixtures/order-links.html)里的“查看配送详情”原本从 640 像素起可见。一次改动把显示门槛提到了 768 像素。对比手机和电脑，两版完全一致。选中 640×900 并切到“并排”，就能看到新版少了绿色的配送链接。

![7 个尺寸有 2 个不通过，640 像素下左边有绿色的查看配送详情链接，右边直接进入进度记录](compare-sizes.png)

## 复现这次改动

在仓库根目录执行以下命令。两份样例和对照报告写入临时目录，原文件保持不变。

```sh
dir="$(mktemp -d)"
sample=test/fixtures/order-links.html
sed 's|</style>|@media(max-width:639px){.track{display:none}}</style>|' "$sample" > "$dir/before.html"
sed 's/639px/767px/' "$dir/before.html" > "$dir/after.html"
node src/cli.ts check "$dir/before.html" "$dir/after.html" --size 390x844,1440x900 --tabs 0 --breakpoints --visual "$dir/compare.html"
```

命令会输出报告路径并返回 2。去掉 `--breakpoints` 和 `--visual "$dir/compare.html"` 再跑一次，只检查指定的手机和电脑尺寸，返回 0。示例用 `--tabs 0` 跳过键盘检查，省略这个参数后会对每个尺寸的两份文件各检查最多 24 个焦点。

| 检查宽度（像素） | 改前 | 改后 | 结论 |
| --- | --- | --- | --- |
| 320、390、639 | 隐藏 | 隐藏 | 通过 |
| 640、767 | 可见 | 隐藏 | 不通过 |
| 768、1440 | 可见 | 可见 | 通过 |

为核对抽查结果，我们在本机 Chrome 里把两个页面的视口高度都固定为 900 像素，从 320 到 1600 像素逐一检查链接是否占据布局空间。在 1,281 个整数宽度中，恰好有 128 个宽度的显示状态不同，连续分布在 640 至 767 像素。本例的两个失败点正好落在区间两端。其他页面要确认整个区间，需要另外测量中间宽度。

在单页工具打开“比较两个文件”，分别选择刚生成的 `before.html` 和 `after.html`。勾选“多选尺寸”，选中电脑和手机，再勾选“补查两份网页的布局切换点”和“显示带图对照和变化区域”。把焦点数设为 0，点“开始比较”。

- 网页和离线报告都按宽度排列。短横线表示相对宽度。先显示最窄的未通过尺寸，没有失败项时优先显示需要人看的尺寸。用方向键切换，每个尺寸会记住上次选择的查看方式。
- 在链接已移除的提示下点“查看对照位置”，能看到它消失前的位置。选 768×900 核对，链接又出现了。
- 下载的文件包含所有尺寸的完整视口截图。表单输入区默认遮盖，正文和图片仍可能含有个人信息。分享前请逐项检查。网页上的逐步焦点截图不会写入离线文件。

同时出现多类问题时，展开[按问题查看](issue-index.md)，可在同一行找到各个命中尺寸，无需逐个切换。

## 接入自动检查

`--size` 用英文逗号分隔，重复尺寸在每种配色下只检查一次。多尺寸或使用 `--breakpoints`、`--both-schemes` 时，`--json` 返回总的 `verdict`、按规则汇总的 `groups` 和逐项的 `results`。先按传入顺序列出指定尺寸，再列出自动补查尺寸。每项含 `size`、`verdict`、`findings` 和启用的检查详情。带图时，顶层 `visual.path` 给出报告路径，单项 `visual` 给出变化统计和局部坐标。图片只写入报告。单尺寸、单配色且未开启补查时，首次比较保留原有顶层字段，并附带 `recheck`。使用 `--against` 后统一在 `results` 中查看各尺寸详情。

任一项 `fail` 则返回 2。没有失败项但有 `manual` 时返回 3。全部 `pass` 返回 0。参数或运行错误返回 1。带图时每个尺寸按宽乘高计入预算，查两种配色时计两次，合计最多 3200 万像素，超过时请分批检查。PNG 和 Roborazzi 只比较原始尺寸。

## 为什么合并两版的切换点

[Walsh 等人对响应式布局回归的研究](https://onlinelibrary.wiley.com/doi/10.1002/stvr.1748)讨论了在多个宽度下比较网页版本。这里用 [Playwright 设置浏览器视口](https://playwright.dev/docs/emulation)，读取两版的媒体查询并探测容器查询。只看新版的样式会漏掉旧版开始显示链接的 640 像素。

自动补查在 320 到 1600 像素之间选取宽度，高度固定为 900 像素，包含 320 像素窄屏，最多增加 9 个尺寸。切换点多时只抽取部分相邻宽度。每次比较的是**相同尺寸下的两个版本**。两版都缺失的链接不会触发新增回归。需要排查同一版本不同宽度下的入口时，请使用[原页面检查](control-checks.md)。高度条件、内容折行等情形请[补查自定义尺寸](responsive-testing.md)。

## 深色窄屏少了确认支付

在首页点[体验订单页示例](getting-started.md#先试一次比较和复查)，可直接运行下面的手机尺寸比较和复查，无需创建文件。

[订单页样例](../examples/night-checkout.html)有一条写错的深色样式。只要订单卡片宽度不超过 360 像素，支付链接就会被隐藏。卡片两侧各留 24 像素，因此视口宽度从 408 到 409 像素时，链接重新出现。单看浅色页面或宽屏页面都看不出问题。

![在浅色浏览器中打开深色对照报告，390 像素宽时改前有确认支付，改后只剩金额](night-checkout.png)

在单页工具选择“比较两个文件”，用下面生成的 before.html 做改前文件，用样例做改后文件。选“手机”和“深色”，勾选“显示带图对照和变化区域”，比较后选“并排”。再勾选“补查两份网页的布局切换点”，可在 408 和 409 像素之间切换。

从仓库根目录运行以下命令。三次比较预期依次返回 0、2、0。第二次查出回归，第三次用原页面模拟恢复支付入口，复查会继承深色偏好。

```sh
dir=$(mktemp -d)
sample=examples/night-checkout.html
sed 's/display: none/display: block/' "$sample" > "$dir/before.html"
node src/cli.ts check "$dir/before.html" "$sample" --size 390x844
node src/cli.ts check "$dir/before.html" "$sample" --size 390x844 --dark --breakpoints --visual "$dir/night.html" --json > "$dir/night.json"
node src/cli.ts check "$dir/before.html" "$dir/before.html" --against "$dir/night.json"
```

为验证临界点，我们在 Chrome 中固定高度 844 像素，逐一检查 320 到 480 像素的 161 个整数宽度。浅色下两版始终可见。深色下，新版仅在 320 到 408 像素这 89 个宽度缺少支付链接。日常检查只抽测报告中列出的尺寸。

### 配色怎样影响结果

- GlowUI 用 [Playwright 的配色模拟](https://playwright.dev/docs/emulation#color-scheme-and-media)让两份网页在加载时收到相同的系统偏好。使用 [prefers-color-scheme](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/At-rules/@media/prefers-color-scheme) 的样式会相应生效。只靠站内开关切换主题时，请先保存对应状态的 HTML。PNG 和 Roborazzi 截图不能切换配色。
- [ChromaEyes 的网页明暗主题研究](https://conf.researchr.org/details/issta-2026/issta-2026-research-papers/56/ChromaEyes-Detecting-Inconsistencies-of-User-Interface-Elements-between-Light-and-Da)讨论了如何识别跨主题的元素缺失和外观变化。GlowUI 在每种配色内对照改动前后同一操作的文字、链接、键盘路径和画面。若改前和改后都缺少按钮，比较可能通过。
- 报告标题标注的是检查时模拟的偏好。阅读报告的设备可以使用另一种配色，已保存的截图不会随之改变。

## 一次查完浅色和深色

选好两份 HTML 后，在“系统配色”里选“都查”，勾选“补查两份网页的布局切换点”和“显示带图对照和变化区域”。每个尺寸有两个结果，按方向键可以从同一尺寸的浅色切到深色。“按问题查看”也按左浅右深排列，展开“链接变化”即可定位对应配色的截图。

![四个实测尺寸各有浅色和深色两格，只有 320、390、408 像素的深色结果缺少支付链接](both-schemes.png)

下面的命令先比较订单页，再模拟一个错误修订。修订版恢复了深色下的支付入口，却把隐藏规则移到了浅色下。两次都有 3 项不通过，展开复查摘要能看到浅色新增、深色未检出。两条检查命令都预期返回 2。

```sh
dir=$(mktemp -d)
sample=examples/night-checkout.html
sed 's/display: none/display: block/' "$sample" > "$dir/before.html"
sed 's|</style>|@media(prefers-color-scheme:light){@container receipt (max-width:360px){a{display:none}}}</style>|' "$dir/before.html" > "$dir/revision.html"
node src/cli.ts check "$dir/before.html" "$sample" --size 390x844 --both-schemes --breakpoints --tabs 0 --visual "$dir/first.html" --json > "$dir/first.json"
node src/cli.ts check "$dir/before.html" "$dir/revision.html" --against "$dir/first.json" --visual "$dir/review.html" --json > "$dir/review.json"
```

![同一个支付链接从深色缺失变成浅色缺失，复查分栏显示对应的尺寸和配色](both-schemes-recheck.png)

**为什么只有 3 组不通过，却有 9 条新增提示？** 这个样例在 3 个宽度分别触发文字缺失、元素数量变化、链接变化。复查按提示计数，顶部按尺寸与配色组合计数。开启 Tab 检查后，还会检查键盘路径。

- 带 `--both-schemes` 时，即使只选一个尺寸，也会返回 `results`。同一尺寸先浅色后深色，用 `size` 和 `colorScheme` 一起找记录。`--dark` 仅查深色，两种选项不能同时使用。
- [复查](comparison-recheck.md)沿用两种配色。两次比较分别在各自的浅色、深色画面里找回归。若要判断同一个版本的两种主题是否提供相同功能，还需要人工核对。
- [Kuhn 等人的组合测试研究](https://tsapps.nist.gov/publication/get_pdf.cfm?pub_id=910001)讨论了多个条件相互作用才触发的故障。这里先合并两种配色下改前、改后的断点，再对抽中的每个尺寸完整测试两种配色。这样即使断点只出现在深色样式里，仍有同宽的浅色结果可对照。没有抽到的宽度和页面状态仍需另测。
