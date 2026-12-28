# 把检查结果贴进合并请求

[配送页](../test/fixtures/order-links.html)在 9 个实测尺寸上有 19 条提示。分享检查清单后，开发者可以从 6 个待办项开始，先看不通过的文字、链接和横向溢出，再查对比度与元素数量。

![单页工具预览 Markdown 清单，链接变化给出了两个实测尺寸和改前链接的位置](comparison-checklist.png)

## 选择合适的文件

| 要做的事 | 用哪个文件 |
| --- | --- |
| 在问题单或合并请求里列出待办 | 检查清单 `.md`，按规则合并，保留尺寸、配色、位置示例和复查步骤 |
| 查看新旧截图、元素路径和完整提示 | [带图对照](file-comparison.md) `.html`，含全部截图，分享前请检查敏感信息 |
| 下次沿用原尺寸和设置复查 | [复查记录](comparison-recheck.md) `.json` 或附带记录的对照 HTML，另需保留改前网页 |

在“比较两个文件”里选好文件并开始比较。结果出来后，选择 **分享检查清单**，预览后按“复制 Markdown”或“下载 .md”。浏览器不允许写入剪贴板时会选中全文，方便手动复制。按 Esc 返回原按钮。清单只在本机生成，没有自动发布或发送步骤。

拿到离线报告的人可以直接点顶部的“下载检查清单”。即使断网或禁用 JavaScript 也能下载。清单不含页面原文、输入内容、选择器、素材地址、截图或复查摘要。实测尺寸、问题类型、位置和序号仍会透露界面特征，分享前请预览。

## 复现这份清单

在仓库根目录逐条运行。前两步创建一处只在中间宽度消失的链接、窄屏对比度变化和宽屏溢出。第一次检查返回 2，生成清单和带记录的报告。第二次用原文件模拟修订版，沿用 9 个尺寸，返回 0。

```sh
dir=$(mktemp -d)
sample=test/fixtures/order-links.html
sed 's|</style>|@media(max-width:639px){.track{display:none}}</style>|' "$sample" > "$dir/before.html"
sed -e 's/639px/767px/' -e 's|</style>|@media(max-width:767px){nav a{color:#a2aba8}}@media(min-width:1200px){h1{width:1650px}}</style>|' "$dir/before.html" > "$dir/after.html"
node src/cli.ts check "$dir/before.html" "$dir/after.html" --size 390x844,1440x900 --tabs 0 --breakpoints --markdown "$dir/list.md" --visual "$dir/combined.html" --embed-recheck
node src/cli.ts check "$dir/before.html" "$dir/before.html" --against "$dir/combined.html" --markdown -
```

[查看完整的示例清单](comparison-checklist-example.md)。命令中 `--tabs 0` 跳过了键盘检查，实际项目可去掉该选项。

## 如何读清单

- **先看不通过**。同一级别里，复查有新增的类别排在前面，然后按涉及的实测组合数排序。同一规则在各尺寸严重程度不同时，只列一个待办，在同一行单列需确认的尺寸。
- **看位置和步骤**。链接变化可能只出现在 640×900 和 767×900。按第一处位置示例检查改前画面上方的第一个链接，再核对改后是否仍有对应入口。位置是提示框中心所在的大致区域。需要精确定位时打开带图报告。
- **分清三种计数**。示例里 19 条是各尺寸的展示提示，6 项是按规则整理的待办。复查恢复原页面时会出现“本次未检出 24”，因为同一条对比度提示可以指向多个位置。复查在每个尺寸和配色下分别统计，能定位时逐处计数。未检出仍需确认是否按预期修复。
- **检查覆盖范围**。超过四个尺寸时，完整实测列表放在文末。清单只列实际检查的组合。比较 PNG 或 Android 界面树时，不会附加网页视口、配色或键盘结论。

## 命令行和 CI

`--markdown 文件名.md` 只创建新文件，可以同时用 `--json` 输出机器可读的结果。`--markdown -` 在标准输出中只写清单，不能与 `--json` 同用。两种方式都保留原退出码，0 表示通过，1 表示执行出错，2 表示不通过，3 表示需要人工确认。

在已经安装项目依赖和 Chrome 的 GitHub Actions 环境中，可以把结果追加到当前步骤的摘要。请按项目设置实际的文件路径和尺寸。

```sh
node src/cli.ts check before.html after.html --size 390x844,1440x900 --both-schemes --markdown - >> "$GITHUB_STEP_SUMMARY"
```

该命令保留非零退出码，默认也会让需要人工确认的步骤失败。发布策略由项目决定。用法参见 [GitHub 任务列表](https://docs.github.com/en/get-started/writing-on-github/getting-started-with-writing-and-formatting-on-github/basic-writing-and-formatting-syntax#task-lists)和 [GitHub Actions 步骤摘要](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-commands#adding-a-job-summary)。

[Bettenburg 等人关于缺陷报告的研究](https://web.eecs.umich.edu/~weimerw/2024-481F/readings/bugreport.pdf)指出，复现步骤对开发者尤其有用。清单把实测环境和复查步骤放在同一个待办项里。键盘操作参考了 [W3C 模态对话框模式](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/)，复制失败的处理参考了 [MDN 剪贴板说明](https://developer.mozilla.org/en-US/docs/Web/API/Clipboard/writeText)。
