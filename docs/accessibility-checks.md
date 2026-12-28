# 找到改版后新增的无障碍问题

订单页有两个图标按钮。改版前，“排序”没有无障碍名称。改版后给它补了名称，却把“筛选”的名称删掉了。两张截图一样，两次检查也都只发现一个按钮缺名称。GlowUI 会指出后一个按钮，方便检查这次改动。

## 自己试一下

下面的例子在临时目录里创建两个 HTML 文件。按钮用相同的背景和尺寸，只有提供给辅助技术的名称发生变化。

```sh
dir=$(mktemp -d)
cat > "$dir/before.html" <<'HTML'
<!doctype html><html lang="zh"><title>订单</title>
<style>button{width:40px;height:40px}</style>
<main><h1>订单</h1>
<button id="sort"></button>
<button id="filter" aria-label="筛选"></button>
</main></html>
HTML
sed 's/id="sort"/id="sort" aria-label="排序"/;s/ aria-label="筛选"//' "$dir/before.html" > "$dir/after.html"
node src/cli.ts check "$dir/before.html" "$dir/after.html" --size 390x844 --json
```

这次检查应返回 `manual`，退出码为 3，规则是 `axe-button-name`。位置以 `button:nth-child(3)` 结尾，因为标题是第一个子元素。给“筛选”补回名称后重跑，两个按钮都有名称，就不再报这条。单独比较上传的文件时，勾选带图对照可以在截图上定位。未带图时只展示路径，比较完成后清理临时文件。

## 在截图里定位

- 单页工具、项目页和盲评页的方案有对应截图时，点“查看位置”。有多个位置时，点全图里的虚线框，或从中间的下拉框按序号和方位选择。“上一处”和“下一处”可循环切换，按 Esc 回到原按钮。换尺寸后打开的是该尺寸、该配色的截图。
- 每条规则按所有命中元素计数。比较两个 HTML 文件并生成带图对照时，可以核对每个有位置的无障碍问题。命令行摘要、常规 JSON 的 `findings` 和方案检查最多保留三个示例，优先显示截图内的位置。页面级提示、屏外元素、不同屏幕汇总的提示可能只有文字或结构路径。旧方案没有记录位置时，可以重新换尺寸检查。
- 命令行和导出的 `changes.md` 包含可用的元素路径。`check --json` 的 `findings[].locations[]` 里有 `path` 和可选的 `box`。位置以画面左上角为原点，`x`、`w` 按宽度百分比，`y`、`h` 按高度百分比，范围为 0 到 100。
- 在项目里改完源码后，分别检查已选页面和从导航中抽查的关联页面。即使截图像素完全相同，也会报告新增问题。这些提醒不触发额外的模型调用，不自动撤回改动，也不阻止用户合并。

## 直接找到第 30 个座位

[剧场选座页](../test/fixtures/theatre-seats.html)有六排，每排五个座位。按钮上可见的“F5”对读屏软件隐藏，原来靠按钮名称提供“第 6 排 5 座”。删掉所有按钮名称后，截图像素不变，读屏用户却难以区分 30 个按钮。

在仓库根目录运行下面的命令。第一步生成故意缺少名称的版本，第二步比较文件，预期退出码为 3。

```sh
dir=$(mktemp -d)
sample=test/fixtures/theatre-seats.html
sed -E 's/ aria-label="第[^"]+"//g' "$sample" > "$dir/next.html"
node src/cli.ts check "$sample" "$dir/next.html" --size 390x844 --tabs 0 --visual "$dir/seats.html"
```

- **在单页工具中**，用上面的原稿和 `next.html` 比较，选 390×844，勾选“显示带图对照和变化区域”。点“查看位置”，再点截图最右下角的 F5，即可核对第 30 处。也可以按 Tab 到“跳到截图中的位置”，选择“30 / 30 · 右下方”。
- **查看局部时**，选择框和前后按钮仍可用。虚线框在返回全图后重新出现。序号只数本组能标在图上的位置，截图外的元素另列路径。框很密或重叠时，按序号选更准确。
- **在离线报告中**，打开 `seats.html`，跳到“检查提示”，展开“查看改后位置 30”。截图下的 `button:nth-child(30)` 指向 F5。复查时可在[本次新增和仍检出的各自详情里查看](comparison-recheck.md#七个加号看起来都一样)。

![定位窗口选中第 30 处，实线框圈出右下角的 F5，其他位置用虚线框标出](seat-locations.png)

如果修复时还调换了座位顺序，可以[核对哪些按钮仍然缺名](reordered-controls.md#修好一个座位又移动了它)。

## 报告怎么读

新设计的初稿和从截图还原的 HTML 没有可比的原页面，会列出本次检查命中的全部规则。微调、合并、换尺寸检查微调方案、源码复查和 HTML 文件比较，均在同一尺寸下对照原页面，只报告新增的规则与元素组合。换尺寸检查初稿仍会报告该尺寸下的所有命中规则。原来就存在的问题可能仍需修复。

检查采用本机 Chrome 和项目已安装的 axe-core，选用 `wcag2a`、`wcag2aa`、`wcag21a`、`wcag21aa`、`wcag22aa` 标签。这里报告的是 axe 返回的违规项。图片比较和 Android 界面树没有网页 DOM，不运行这一步。原有的文字对比度、裁切等硬性检查独立判断，仍可能淘汰某个方案。

两个按钮都有名称，也可能把名称标反了。GlowUI 会另行[对照改版前后的控件角色和无障碍名称](control-semantics.md)，也能[检查输入框的读屏说明是否丢失](control-descriptions.md)。两张图都填了 `alt` 也可能配错图片，参见[骑行路线图的替代文字核对](image-names.md)。

自动检查无法证明符合 WCAG。请用键盘走完主要操作，检查焦点顺序、可见性和弹窗关闭后的去向，并用读屏软件核对名称和状态。动态 ID、组件重新排序或选择器发生变化可能使同一问题看起来像新增问题。不同元素复用同一个目标选择器也可能漏报。脚本未运行的静态网页、折叠区域、尚未打开的菜单、外部框架都可能需要单独检查。

[指针命中检查](pointer-checks.md)可以发现部分透明层和固定栏拦截。它使用浏览器的命中顺序，与 axe 规则和 Tab 路径检查分开计算。

## 方法依据

[Shneiderman 关于信息可视化的论文](https://drum.lib.umd.edu/items/155a868e-fb83-4115-9899-9187ea8c0498)提出先看全局、再按需查看细节。这里用全图展示位置分布，用局部视图核对选中控件。位置切换参考 [WAI 的前后切换与直接选择建议](https://www.w3.org/WAI/tutorials/carousels/controls/)，保留原生 [select 控件](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/select)，让小框也有[等效的较大操作入口](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html)。

[Playwright 的无障碍测试文档](https://playwright.dev/docs/accessibility-testing#using-snapshots-to-allow-specific-known-issues)介绍了用规则和目标元素标记已知问题的方式。比较两个 HTML 文件时，GlowUI 优先用主文档中唯一的测试标识或稳定 ID 对应问题元素，也会结合[行内标识和结构](course-bookings.md)定位列表操作，其余情况用规则和 axe 的完整目标路径核对。依照 [axe-core API](https://github.com/dequelabs/axe-core/blob/develop/doc/API.md) 取得结构路径和元素引用，计算截图内的位置。无障碍定位记录不保存 HTML 片段、原始目标选择器或表单值。截图和原页面本身仍可能包含敏感内容，分享前需要检查。

Manca、Paternò 和 Santoro 的[无障碍评估工具透明度论文](https://www.w3.org/WAI/pages/about/projects/wai-coop/paper106.html)讨论了如何让使用者理解检查能力和结果的含义。这里区分新增问题、原有问题和人工核对项，定位窗口参考了 [WAI-ARIA 模态对话框模式](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/)。
