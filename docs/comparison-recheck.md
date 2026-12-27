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
2. 保留“改动前”文件，只替换“改动后”文件。表单原文、带图对照和键盘截图选项会重置。需要下载时，重新勾选“显示带图对照和变化区域”。
3. 点“复查上次的 6 个尺寸”。按钮旁列出上次的尺寸和检出项数。复查只使用这批尺寸。若想根据新文件重新找切换点，用“开始比较”。

每次完成比较都会更新本页的复查记录。切换工具、刷新页面、换掉改前文件、改动 Tab 步数或允许变化的范围后，需要重新比较。要跨会话保留记录，可用命令行。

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

## 怎么读结果

- 以宽、高和检查规则为单位计数。一个尺寸下两个链接变化计为一项。“仍检出”只表示同一尺寸仍触发该规则，具体元素、数量或严重程度可能变化。可展开[按问题查看](issue-index.md)核对。
- `delta.added` 表示本次新增，`kept` 表示仍检出，`absent` 表示本次未检出。只比较两次都测过的尺寸。未检出无法证明所有宽度都已修好。
- 使用多尺寸或带 `--breakpoints` 的 `check --json` 输出。旧报告若缺少 `recheck` 字段，需要重新生成。沿用相同的改前 HTML 和 `--allow` 范围，省略 `--tabs` 会继承上次步数。不能同时传 `--size`。每次写到新的 JSON 文件，避免重定向提前清空输入。
- `recheck` 只保留版本、尺寸、规则编号、Tab 步数和摘要。摘要用于发现误换记录或基准，无法验证来源，也无法发现外部样式、图片和字体变化。尽量固定浏览器和资源版本。完整 JSON 可能含页面文字、元素路径，带图报告可能含敏感截图，分享前请核对。

## 设计参考

[Walsh 等人的响应式布局回归研究](https://philmcminn.com/publications/walsh2015.pdf)讨论了页面修改前后随宽度变化的布局差异。这里复用上次实测的离散尺寸，同时保留之前通过的尺寸，以便发现新问题。重新运行已有检查的流程参考了 [Playwright 的失败用例重跑](https://playwright.dev/docs/test-cli)，环境一致性的建议参考了 [Playwright 视觉对照文档](https://playwright.dev/docs/test-snapshots)。
