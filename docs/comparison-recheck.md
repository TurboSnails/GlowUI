# 断点删掉了，767 像素处还有溢出吗？

配送页的初版只在 767 像素宽时出现横向滚动。修订版删掉了媒体查询，改用随窗口宽度变化的计算式。在 767 像素处，内容仍然比窗口宽 83 像素。

| 检查方式 | 实测尺寸数 | 检查了 767×900 | 结果 |
| --- | ---: | --- | --- |
| 初版，补查布局切换点 | 6 | 是 | 横向溢出 |
| 修订版，重新查找切换点 | 3 | 否 | 抽查的 3 个尺寸通过 |
| 同一份修订版，沿用初版尺寸 | 6 | 是 | 仍检出横向溢出 |
| 移除引起溢出的样式，再次复查 | 6 | 是 | 6 个尺寸通过 |

![复查报告显示 767×900 仍检出横向溢出，另 5 个尺寸通过](comparison-recheck.png)

## 在单页工具里复查

1. 打开“比较两个文件”，选两份 HTML。多选电脑和手机，勾选“补查两份网页的布局切换点”，点“开始比较”。
2. 点“选择修订版”，保留“改动前”文件，只替换“改动后”文件。改后素材需要重新选择。表单原文、带图对照和键盘截图选项会重置。需要下载时，重新勾选“显示带图对照和变化区域”。
3. 点“复查上次的 6 个尺寸”。按钮上标有上次的配色，旁边列出尺寸和检出项数。复查沿用上次的尺寸和配色，即使上方更改了选择也一样。若想根据新文件重新找切换点，用“开始比较”。

每次比较完成后，本页会更新复查记录。切换工具、刷新页面、换掉改前文件或素材、改动 Tab 步数或允许变化的范围，都会清空当前记录。

## 下次继续复查

1. 在比较结果里点“下载复查记录”，保存 `glowui-recheck.json`。把这次用的改前网页和素材另行留好。如果填写过“允许变化的部分”，也请记下这些选择器。
2. 再次打开“比较两个文件”，选择原始 HTML、修订版和各自的素材。在“更多选项”中填回上次允许变化的范围。原来留空的，继续留空。
3. 点“导入复查记录”，选中 JSON。GlowUI 会核对改前 HTML 和允许变化的范围。导入失败不会替换已有记录，可核对后重新选择文件。
4. 查看上次的实测尺寸、配色、键盘检查步数及检出项数。需要截图时重新勾选相应选项。点“复查上次的 … 个尺寸”才会开始比较并核对素材。点“移除记录”只清空本页的记录，下载的文件仍在。

![导入后，390×844 的浅色和深色各有三项待复查，本次会核对改前素材](import-recheck.png)

“开始比较”仍使用表单里的设置。比如导入时表单写着 24 个焦点，记录里是 0，点“复查上次的 … 个尺寸”会跳过键盘检查，点“开始比较”会检查最多 24 个焦点。

网页和命令行可以互用记录。把下载的文件放到两个 HTML 旁边，可以这样运行。若之前限制过范围，请同时传入相同的 `--allow`。

```sh
node src/cli.ts check 原始.html 修订版.html --against glowui-recheck.json --json > 本次.json
```

- 单页工具也可导入上面的 `本次.json`。浏览器只从报告中取出 `recheck`，连同本次选择的改前 HTML 和允许范围交给本机 GlowUI 校验。单页工具最多导入 40 MB 的 JSON、13 个不同尺寸，双配色最多 26 行。更大的报告可继续用命令行复查。
- “下载复查记录”仅保存检查参数、规则编号、可用的序号和校验摘要，不含网页原文、截图、文件名或选择器原文。规则和出现次数仍可能透露界面特征。完整的命令行报告可能包含页面文字。只需交接复查条件时，优先分享单页工具下载的小文件。

## 直接用带图对照复查

想同时保留截图和复查条件时，可以只保存一份报告。

1. 选择两个 HTML，勾选“显示带图对照和变化区域”，再勾选“在带图对照中附上复查记录”。完成比较后点“下载带图对照”。
2. 下次选好改前网页、修订版、素材和允许范围，点“导入复查记录”，直接选择下载的 HTML。原样保存报告即可，文件可以改名。
3. 如果只想把复查条件发给同事，可以离线打开自己生成的报告，在顶部点“下载复查记录”。下载的 JSON 和网页端单独下载的记录内容相同。完整 HTML 含所有截图，分享前请核对。

![离线对照顶部可下载复查记录，390×844 浅色通过，深色缺少确认支付](attached-recheck.png)

**普通报告默认不附记录。** 只有顶部写着“可直接导入这份报告复查”的文件才能这样使用。换文件、换素材、关闭带图对照或成功导入后，附加选项会重置。下一份报告需要继续携带记录时，请重新勾选。PNG 和 Roborazzi 比较不提供复查记录。

在仓库根目录逐条运行下面的命令。第一次检查在深色下发现支付入口消失，预期退出码为 2。第二次用原始文件模拟恢复入口的修订版，直接从第一份 HTML 读取检查条件，浅色和深色都通过，退出码为 0。

```sh
dir=$(mktemp -d)
sample=test/fixtures/night-checkout.html
sed '/@container receipt/d' "$sample" > "$dir/base.html"
node src/cli.ts check "$dir/base.html" "$sample" --size 390x844 --both-schemes --tabs 0 --visual "$dir/first.html" --embed-recheck
node src/cli.ts check "$dir/base.html" "$dir/base.html" --against "$dir/first.html" --visual "$dir/review.html"
```

`--embed-recheck` 仅用于比较两个 HTML 并指定 `--visual` 的情况。上面的 `review.html` 没有附带记录。若要继续用它复查，生成时也要加上 `--embed-recheck`。

导入按文本分段读取报告开头的下载链接，不打开 HTML、不执行脚本，也不将报告里的截图发送给本机服务。40 MB 限制针对附带的 JSON，整份 HTML 可以更大。编辑器重新排版、另存网页或平台过滤下载链接，都可能使记录无法提取。请保留 GlowUI 直接生成的文件。记录校验不能证明截图真实或来源可信，收到来历不明的 HTML 时请勿直接打开。

## 改前网页没变，样式表换了

只测 390×844 时，改后网页的支付入口消失。如果误把新版样式复制到改前目录，两边都没有入口，画面看起来一样。GlowUI 会停止复查，提示改前的样式表与上次不同。恢复最初的样式后再复查，就能区分入口仍然缺失和入口已经恢复。

![单尺寸复查已核对改前样式表，修订版与改前都显示确认支付，之前的三条提示本次未检出](baseline-assets.png)

下面四次检查依次模拟首次发现问题、误改基准、恢复基准和修好新版。命令只改动新建的临时目录。在仓库根目录逐条执行，预期退出码为 2、1、2、0。

```sh
dir=$(mktemp -d)
mkdir -p "$dir/base/styles" "$dir/new/styles"
cat > "$dir/base/index.html" <<'HTML'
<!doctype html><html lang="zh"><title>支付</title>
<link rel="stylesheet" href="styles/main.css">
<main><h1>确认订单</h1><a href="/pay">确认支付</a></main></html>
HTML
cp "$dir/base/index.html" "$dir/new/index.html"
echo '@import "mobile.css";' > "$dir/base/styles/main.css"
cp "$dir/base/styles/main.css" "$dir/new/styles/main.css"
echo 'a{display:block}' > "$dir/base/styles/mobile.css"
echo '@media(max-width:510px){a{display:none}}' > "$dir/new/styles/mobile.css"

node src/cli.ts check "$dir/base/index.html" "$dir/new/index.html" --size 390x844 --tabs 0 --json > "$dir/first.json"

cp "$dir/new/styles/mobile.css" "$dir/base/styles/mobile.css"
node src/cli.ts check "$dir/base/index.html" "$dir/new/index.html" --against "$dir/first.json"

echo 'a{display:block}' > "$dir/base/styles/mobile.css"
node src/cli.ts check "$dir/base/index.html" "$dir/new/index.html" --against "$dir/first.json"

cp "$dir/base/styles/mobile.css" "$dir/new/styles/mobile.css"
node src/cli.ts check "$dir/base/index.html" "$dir/new/index.html" --against "$dir/first.json" --visual "$dir/review.html"
```

- 单页工具更换改前网页、素材文件夹或路径起点时，会清空上次记录。只换改后素材可以复查。若改前文件确实需要更新，请用“开始比较”建立新基准。
- 每种尺寸和配色分别核对浏览器请求过的本地样式表、图片和字体，包括嵌套导入、预加载和当时找不到的文件。对照的是相对路径、文件字节和能否读取。搬动整个目录、修改文件时间或改动从未请求过的文件不会影响复查。内容变化即使只涉及注释，也需要重新建立基准。
- 复查记录只保存每类素材的合并摘要，不保存文件名、路径、地址参数或文件内容。若旧记录缺少本次要核对的素材摘要，先重新比较。旧版自包含 HTML 记录可继续使用。摘要不覆盖系统安装的字体、远程服务器上的文件和浏览器版本。
- 同一批检查中，同一侧的同一个文件若两次读到的内容不同，也会停止比较。请等构建完成后再开始。基准不一致时不会生成带图报告，命令行重定向仍可能创建空文件，请勿覆盖原始记录。

## 用仓库样例复现

在仓库根目录逐条运行。示例跳过键盘检查，方便单独观察布局。第一次和第三次检查预期返回 2，启用了遇错退出时请单独处理这个返回值。

```sh
dir=$(mktemp -d)
sample=test/fixtures/order-links.html
sed 's|</style>|@media (width:767px){body::after{content:"";display:block;height:1px;width:850px}}</style>|' "$sample" > "$dir/v1.html"
sed 's|</style>|body::after{content:"";display:block;height:1px;width:max(0px,850px - 100 * abs(100vw - 767px))}</style>|' "$sample" > "$dir/v2.html"

node src/cli.ts check "$sample" "$dir/v1.html" --size 390x844,1440x900 --breakpoints --tabs 0 --json > "$dir/first.json"
node src/cli.ts check "$sample" "$dir/v2.html" --size 390x844,1440x900 --breakpoints --tabs 0
node src/cli.ts check "$sample" "$dir/v2.html" --against "$dir/first.json" --visual "$dir/review.html" --json > "$dir/second.json"
node src/cli.ts check "$sample" "$sample" --against "$dir/second.json"
```

用浏览器打开 `$dir/review.html` 查看截图。最后一步用原文件模拟移除了溢出样式的版本。要在复查时兼顾新增的切换点，给 `--against` 加上 `--breakpoints`。新补查的尺寸参与本次通过与否的判断，单独列在 `delta.extra` 中，下一次可随新记录一起复查。

## 两次各错一个链接

初版把第 1 个链接“查看配送详情”的订单号改错了。修订版恢复订单号，却把第 3 个链接“下载收据”指向了另一份文件。两份页面看起来一样，每个尺寸也都只有一个链接变化。按位置复查后，第 3 个链接列入“本次新增”，第 1 个链接列入“本次未检出”。这次检查了手机和平板，因此两栏各有 2 条记录。

![两个尺寸都标出了第 3 个链接的新问题和第 1 个链接的旧问题](comparison-positions.png)

```sh
dir=$(mktemp -d)
sample=test/fixtures/order-links.html
sed 's|parcel=6831|parcel=9876|' "$sample" > "$dir/v1.html"
sed 's|/receipt.pdf|/other.pdf|' "$sample" > "$dir/v2.html"
node src/cli.ts check "$sample" "$dir/v1.html" --size 390x844,820x1180 --tabs 0 --json > "$dir/first.json"
node src/cli.ts check "$sample" "$dir/v2.html" --against "$dir/first.json" --json --visual "$dir/view.html" > "$dir/second.json"
```

两次预期退出码都是 2。在单页工具里，点“本次新增”下的尺寸可直接查看该尺寸的检查结果。单页工具和离线报告都能直接展开“查看新增详情”核对位置。

## 七个加号看起来都一样

[周末课程表](../test/fixtures/workshop-list.html)每行有一个加号。初版删掉了前 3 个按钮的读屏名称，修订版又删掉后 4 个。两版的加号看起来都一样。要核对新增的最后一处，可以这样找。

1. 在复查结果的 **本次新增** 下，找到 390×844，展开 **查看新增详情**。这里的 4 处只包括下午的课程。**仍检出** 下的 3 处是上午的课程。
2. 单页工具里，复查时勾选带图对照。点 **查看位置**，从[位置选择框](accessibility-checks.md#直接找到第-30-个座位)选第 4 处，或直接点截图里 16:00“蓝晒明信片”旁的虚线框。这处标为“第 7 个按钮”，点“下一处”会回到 13:00。按 Esc 关闭，原来选中的尺寸和配色保持不变。没带截图时，可用提示里的元素路径查找。若部分按钮在截图范围外，展开详情后还会单列未标出的位置路径。
3. 打开下载的 HTML 对照报告，展开 **查看改后位置 4**。框旁的课程名和下方的 `li:nth-child(7)` 都指向第七行。离线查看时也可用 Tab 移动焦点，按空格展开。

![离线复查的 4 个新增位置中，第四处标出了 16:00 蓝晒明信片的加号，仍检出的 3 处另列](recheck-workshop.png)

在仓库根目录逐条执行下面的命令。前两次需要人工确认，预期退出码均为 3。最后用原稿模拟恢复名称，退出码为 0。打开 `$dir/detail.html` 查看上图。

```sh
dir=$(mktemp -d)
sample=test/fixtures/workshop-list.html
sed -E 's/ aria-label="加入(草木染布|陶泥捏塑|植物拓印)"//g' "$sample" > "$dir/first.html"
sed -E 's/ aria-label="加入[^"]+"//g' "$sample" > "$dir/next.html"
node src/cli.ts check "$sample" "$dir/first.html" --size 390x844 --tabs 0 --json > "$dir/first.json"
node src/cli.ts check "$sample" "$dir/next.html" --against "$dir/first.json" --visual "$dir/detail.html" --json > "$dir/current.json"
node src/cli.ts check "$sample" "$sample" --against "$dir/current.json" --json > "$dir/fixed.json"
```

完整 JSON 的 `results[].review.added` 和 `results[].review.kept` 分别保留两组提示。同一条无障碍提示可能有多个 `locations`，一个控件及其说明也可能有两个框，统计时请读 `delta`。常规的 `findings` 仍只列有限示例。单独下载的复查记录不含这些详情。若旧记录只保留了检查项，展开后只能看到当前线索，无法判断单个位置是否新增。**本次未检出** 没有当前问题可供定位。

## 怎么读结果

- 每个宽高组合分别计数。有完整位置时按规则和位置核对，同一规则在两个链接上出现就算两处。横向溢出、最大位移等整页问题，以及任一版位置不全的检查项，按规则计一次。点击被挡时核对目标控件，说明丢失时核对原控件。
- 链接和表单控件优先用唯一标识对应到改前页面，再按结构位置复查。序号发生变化时，`previousOrdinals` 会列出上次的序号。[查看控件调序示例](reordered-controls.md)。缺少可靠线索时，重排仍可能影响匹配，请展开[按问题查看](issue-index.md)核对。
- `delta.added` 表示本次新增，`kept` 表示仍检出，`absent` 表示本次未检出。数组按尺寸和规则分组，`count` 表示组内位置数，缺省时该项计一次。`ordinals` 列出链接、表单控件或[缺名按钮](reordered-controls.md#修好一个座位又移动了它)等对象的序号。只比较两次都测过的尺寸。未检出无法证明所有宽度都已修好。
- 可以用单页工具下载的复查记录、附带记录的 HTML 报告或两个 HTML 文件的 `check --json` 输出。默认尺寸、单一配色同样支持复查。旧报告若缺少 `recheck` 字段，需要重新生成。沿用相同的改前 HTML 和 `--allow` 范围，省略 `--tabs` 会继承上次步数。不能同时传 `--size`。每次写到新的 JSON 文件，避免重定向提前清空输入。
- `--against` 自动沿用记录的 `colorScheme`。没有此字段的旧记录沿用浅色，和 `--dark` 同时使用会提示冲突。要换配色，用同一对文件重新比较。[深色模式复查示例](compare-sizes.md#深色窄屏少了确认支付)。
- `recheck` 版本 2 保存配色、尺寸、规则编号、位置摘要、可用的序号、Tab 步数和校验摘要。读取版本 1 时只按检查项对照，输出会标明 `delta.legacy`。下一轮可用新生成的 JSON 按位置复查。
- [两种配色一起检查](compare-sizes.md#一次查完浅色和深色)时使用版本 3。每个尺寸有浅色和深色两行，复查必须保留完整的一对。`delta.matched` 和 `delta.extra` 按不同宽高统计，`added`、`kept` 和 `absent` 的条目另含 `colorScheme`。若同一处问题从深色移到浅色，深色列为本次未检出，浅色列为本次新增。
- 每个尺寸和配色用 `recheck.rows[].assets` 记录改前网页请求的本地素材摘要。没有此类请求时省略该字段。复查成功后，`delta.assetTypes` 列出核对过的素材类型。摘要用于发现误换记录或基准，无法验证来源。尽量固定浏览器和资源版本。完整 JSON 可能含页面文字、元素路径，带图报告可能含敏感截图，分享前请核对。

## 设计参考

[Tricorder 论文](https://research.google/pubs/tricorder-building-a-program-analysis-ecosystem/)讨论了如何把检查工具融入开发者的日常工作。这里将定位入口放在复查计数旁边。离线报告使用 [HTML 原生折叠控件](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/details)，单页工具监听 [toggle 事件](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/summary)，在第一次展开时才创建定位按钮。

[Datavzrd 论文](https://journals.plos.org/plosone/article?id=10.1371/journal.pone.0323079)介绍了把数据和展示界面放在同一份可独立使用的报告中的方法。这里将可选的复查记录放进 [data URL](https://developer.mozilla.org/en-US/docs/Web/URI/Reference/Schemes/data)，通过[原生下载链接](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/a#download)提供给读者。浏览器用 [Blob.slice()](https://developer.mozilla.org/en-US/docs/Web/API/Blob/slice) 分段读取，命令行通过 [Node.js 的 openAsBlob](https://nodejs.org/docs/latest-v22.x/api/fs.html#fsopenasblobpath-options) 复用相同的读取逻辑。

[Sandve 等人关于可复现计算的建议](https://journals.plos.org/ploscompbiol/article?id=10.1371/journal.pcbi.1003285)强调保留生成结果时的输入和参数。[W3C 隐私原则](https://www.w3.org/TR/privacy-principles/#data-minimization)建议尽量减少收集和使用的数据。因此，复查文件保留实测条件和输入摘要，由使用者另行保管原始网页和素材。浏览器通过 [Blob.text()](https://developer.mozilla.org/en-US/docs/Web/API/Blob/text) 读取选中的 JSON，下载后[释放临时链接](https://developer.mozilla.org/en-US/docs/Web/API/URL/revokeObjectURL_static)。

[Build Systems à la Carte](https://www.microsoft.com/en-us/research/wp-content/uploads/2018/03/build-systems-a-la-carte.pdf)讨论了记录实际依赖及其内容摘要的方法。[Gradle 对输入路径的处理](https://docs.gradle.org/current/userguide/build_cache_concepts.html)区分绝对路径和相对路径。这里保留网页内的引用关系，让同一份材料在不同目录下也能复查。

[GitHub 的 SARIF 结果匹配](https://docs.github.com/en/code-security/reference/code-scanning/sarif-files/sarif-support)和 [GitLab 的代码质量报告](https://docs.gitlab.com/ci/testing/code_quality/)使用指纹识别重复问题。[跨版本跟踪静态检查告警的研究](https://arxiv.org/abs/2103.13548)也讨论了匹配误差。这里把思路应用到结构位置，避免用可能包含订单号或输入内容的页面正文来配对。

[Walsh 等人的响应式布局回归研究](https://philmcminn.com/publications/walsh2015.pdf)讨论了页面修改前后随宽度变化的布局差异。这里复用上次实测的离散尺寸，同时保留之前通过的尺寸，以便发现新问题。重新运行已有检查的流程参考了 [Playwright 的失败用例重跑](https://playwright.dev/docs/test-cli)，环境一致性的建议参考了 [Playwright 视觉对照文档](https://playwright.dev/docs/test-snapshots)。
