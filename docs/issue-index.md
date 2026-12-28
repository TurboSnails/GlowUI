# 一次看清哪些尺寸有同类问题

同一张配送页，有的宽度找不到“查看配送详情”，有的宽度需要横向滚动。逐个切换尺寸很难看出两种问题分别在哪里出现。展开 **按问题查看**，沿着“链接变化”和“横向溢出”两行看，就能选出要复查的尺寸。

![9 个实测尺寸的对照。链接变化集中在 640 和 767 像素，横向溢出出现在 1200 和 1440 像素](issue-index.png)

## 自己试一下

在仓库根目录执行下面的命令。它用[配送页](../test/fixtures/order-links.html)生成两份文件。新版将显示配送链接的最小宽度从 640 像素改为 768 像素，在窄屏降低了导航文字对比度，还在宽屏给标题设了过大的固定宽度。

```sh
dir=$(mktemp -d)
sample=test/fixtures/order-links.html
sed 's|</style>|@media(max-width:639px){.track{display:none}}</style>|' "$sample" > "$dir/before.html"
sed -e 's/639px/767px/' -e 's|</style>|@media(max-width:767px){nav a{color:#a2aba8}}@media(min-width:1200px){h1{width:1650px}}</style>|' "$dir/before.html" > "$dir/after.html"
node src/cli.ts check "$dir/before.html" "$dir/after.html" --size 390x844,1440x900 --tabs 0 --breakpoints --visual "$dir/compare.html" --json > "$dir/output.json"
```

预期退出码为 2。打开 `$dir/compare.html`，展开“按问题查看”，再展开“链接变化”。在 767×900 下展开“查看改前位置”，可以直接看到消失的绿色链接。关闭脚本也能操作，按 Tab 移到标题后按空格或回车展开。下方当前选中的尺寸和之前的对照方式保持不变。

在单页工具中，按[多尺寸比较的步骤](compare-sizes.md)上传这两份文件。有截图时，“查看对照位置”会打开该尺寸的旧图。按 Esc 返回，点“查看该尺寸”才会切换下方的完整结果。未勾选带图对照时可以查看文字和可用的元素路径。

## 如何读图

| 检查项 | 实测命中尺寸 | 下一步 |
| --- | --- | --- |
| 链接变化 | 640×900、767×900 | 对照 639×900 和 768×900，确认链接的显示条件 |
| 横向溢出 | 1200×900、1440×900 | 对照 1199×900，检查标题宽度 |
| 对比度 | 320×900、390×844、639×900、640×900、767×900 | 检查窄屏导航链接的前景色和背景色 |

每列代表一次实测，按宽度、再按高度升序排列。[两种配色都查](compare-sizes.md#一次查完浅色和深色)时，每个尺寸有两列，左侧浅色，右侧深色。整条为不通过，半高条为需确认，细线表示该尺寸下没有这条提示。手机屏幕较窄时，每行直接列出命中的宽高。相邻两格不代表中间每个宽度都测过。

同一检查项在同一尺寸和配色下出现多次，只占一格。若同时出现两种级别，取较严重的一种。展开后仍能看到该尺寸报告中保留的各条提示。同一次改动可能触发“文字缺失”“链接变化”和“元素数量变化”。图里的 6 类指检查规则数，不代表需要修 6 个独立问题。全部通过时不显示这份汇总。

## 命令行与自动化

去掉 `--json` 和输出重定向可以看到文字汇总。加 `--json` 后，多尺寸结果的 `groups` 按不通过优先、再按命中尺寸数从多到少排列。每项含 `rule`、`label`、`level` 和 `matches`。单配色时每个匹配项的 `size` 对应一条 `results`，双配色时需同时匹配 `size` 和 `colorScheme`。`level` 是该规则在这个尺寸的最严重级别，`indexes` 是这条结果中 `findings` 的从零开始的下标。原有 `results` 顺序和单尺寸格式不变。

下面的命令只列出与链接变化有关的尺寸和提示条数。

```sh
node -e "const r=require(process.argv[1]); console.log(r.groups.find(g=>g.rule==='link-changed')?.matches.map(m=>[m.size,m.colorScheme??r.colorScheme,m.indexes.length]))" "$dir/output.json"
```

分组不额外运行页面检查，不复制截图。离线文件仍包含完整截图，分享前请核对敏感内容。

需要发给开发者时，可把这 6 类检查项[整理成 Markdown 待办清单](comparison-checklist.md)，直接贴到合并请求里。拿到修订版后，可以[按原来这批尺寸复查](comparison-recheck.md)，直接展开[新增或仍检出的位置](comparison-recheck.md#七个加号看起来都一样)。

## 设计参考

[Walsh 等人的 ReDeCheck 论文](https://philmcminn.com/publications/walsh2017a.pdf)讨论了响应式布局问题可能只出现在很窄的宽度范围内。这里保留离散的检查结果，便于选择需要进一步测量的位置。[Shneiderman 的信息可视化论文](https://hci.stanford.edu/courses/cs448b/papers/shneiderman96eyes.pdf)启发了先看分布、再按需展开细节的设计。图中以高度和文字补充颜色，参考了 [W3C 关于颜色使用的说明](https://www.w3.org/WAI/WCAG22/Understanding/use-of-color.html)。
