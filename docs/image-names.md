# 两张路线图的说明互换了

在[周末骑行页](../test/fixtures/cycle-routes.html)里，沿河线要过桥，林荫线要绕湖。互换两幅地图的 `alt` 之后，两张图仍有名称，初始截图相差 0 像素。用读屏软件查看沿河线，却会听到去公园的路线。

## 在报告里定位

单页工具中选“比较两个文件”，勾选带图对照。结果中选“查看两张图片”，用 Tab 移到“图片 B”，按空格切换标记。按 Esc 会返回问题列表。离线 HTML 中可以同时展开两处位置。

| 图片 A · 沿河线 | 图片 B · 林荫线 |
| --- | --- |
| ![实线框标出沿河线地图](image-name-river.png) | ![虚线框标出林荫线地图](image-name-forest.png) |

回到改后网页，用读屏软件按图片导航，听两幅图的说明是否与相邻标题、路线和终点对应。也可在 Chrome 开发者工具中选中图片，查看无障碍面板里计算出的名称及其来源。若改了 `alt` 却没听到变化，检查 `aria-labelledby` 和 `aria-label` 是否提供了另一个名称。参见 [W3C 无障碍名称计算规则](https://www.w3.org/TR/accname-1.2/)。

## 从仓库复现

在仓库根目录逐条执行。第一次检查返回 3，提醒人工核对。第二次用原文件模拟修订版，沿用报告中的尺寸和配色，返回 0。两张图组成一对，显示“本次未检出 1 处”。

```sh
dir=$(mktemp -d)
sample=test/fixtures/cycle-routes.html
sed 's/南门向东过桥，沿河到灯塔/占位/;s/南门向北进公园，绕湖到茶室/南门向东过桥，沿河到灯塔/;s/占位/南门向北进公园，绕湖到茶室/' "$sample" > "$dir/changed.html"
node src/cli.ts check "$sample" "$dir/changed.html" --size 390x844 --visual "$dir/new.html" --embed-recheck
node src/cli.ts check "$sample" "$sample" --against "$dir/new.html" --visual "$dir/clear.html"
```

## 哪些变化需要核对

| 提示 | 为什么出现 |
| --- | --- |
| `image-name-swap` | 两个原有名称在两版中各自唯一，且分别出现在对方的图片上。两处合为一条提醒。 |
| `image-name-lost` | 图片仍可见，原有名称却被清空，或图片从无障碍树中被隐藏。若缺名已由 axe 报告，沿用原提示。 |
| `image-name-changed` | 同一张图的名称发生其他变化。重复名称不会被判为互换。 |
| `image-name-uncertain` | 名称未能读取，或重复加载时名称不稳定、两版又有差异。请用相同数据重试。 |

换一种方式提供相同名称，或给原本无名的图补上说明，都不会触发这些变化提醒。原有的缺少替代文字检查仍会执行。

[Stangl 等人关于图片说明需求的研究](https://www.microsoft.com/en-us/research/publication/person-shoes-tree-is-the-person-naked-what-people-with-vision-impairments-want-in-image-descriptions/)指出，读者想了解的信息取决于图片所处的场景。对选路线的人来说，图片的颜色通常不如去向和途中地标有用。若相邻正文已完整描述路线，空 `alt` 可以避免重复朗读。请结合 [W3C 图片决策树](https://www.w3.org/WAI/tutorials/images/decision-tree/)判断是否保留变化。复杂路线还可在图边提供完整文字指引。

## 检查边界

- 比较 HTML 文件、整页改写、核对项目源码和原网页跨次复查时，读取 Chrome 无障碍树中图片的名称。覆盖测量到的 `img`、内嵌 `svg` 和 `role="img"`。按钮、链接和折叠标题内的图标交给外层控件的名称检查，参见 [W3C 功能图片指南](https://www.w3.org/WAI/tutorials/images/functional/)。
- 配对优先使用两版中各自唯一的素材摘要。它基于已选中的图片地址或 SVG 结构，无法证明图像文件的字节相同。其余图片在同次对照中还可按唯一 ID 或测试标识配对，最后尝试同位置、同素材。原网页跨次复查需要两版都存有图片信息。
- 无法判断文字是否准确，也不能证明符合 [WCAG 非文本内容要求](https://www.w3.org/WAI/WCAG22/Understanding/non-text-content.html)。两版都配错、地址和结构同时变化、普通 CSS 背景图、脚本尚未加载的内容和跨框架图片都可能漏报。SVG 内部内容变化还会触发原有的图片变化检查。
- 本机复查记录保存名称和素材摘要、结构位置与检查标记。此项提示和离线报告不打印读到的名称、素材地址或摘要。截图及其他检查仍可能含可见文字，分享前请核对。

[浏览器回归测试](../test/image-names.test.ts)覆盖名称互换、隐藏、等效改写、重复素材、图片调序、读屏引用和跨次复查。
