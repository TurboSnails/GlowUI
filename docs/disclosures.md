# 点开西区，东区的营业时间怎么收起来了？

在[取件指南](../test/fixtures/pickup-faq.html)里，用户要比较两个网点的营业时间。给前两个 `details` 加上相同的 `name` 后，390 × 844 截图相差 0 像素，Tab 仍会停靠三次。但先展开东区再展开西区时，东区会自动收起。

一次只看一个答案时，互斥展开可能符合设计意图。要比较多个网点时，用户就得记住上一段的时间。[GOV.UK 的折叠面板指南](https://design-system.service.gov.uk/components/accordion/)和 [Nielsen Norman Group 的交互案例](https://www.nngroup.com/articles/accordions-on-desktop/)都讨论了同时查看多段内容的需求。GlowUI 把这类变化留给人确认。

## 核对两个标题

在单页工具里选“比较两个文件”，勾选带图对照。在结果中选“查看两个标题”，按 Tab 移到“标题 B”，再按空格。两处标记共用同一块截图，按 Esc 返回列表。离线报告也可以展开两处位置。

| 标题 A · 东区 | 标题 B · 西区 |
| --- | --- |
| ![红框定位到松林路网点](disclosure-east.png) | ![蓝色虚线框定位到长堤路网点](disclosure-west.png) |

回到实际页面，让两个面板都收起。用 Tab 移到东区，按 Enter 展开。再移到西区，按空格展开，检查东区的时间是否仍可见。键盘操作可参考 [W3C 折叠面板模式](https://www.w3.org/WAI/ARIA/apg/patterns/accordion/)。

## 从仓库复现

在仓库根目录逐条运行。第一次返回 3，提示“面板自动收起”。第二次用原文件模拟修订版，继承上一次的尺寸和配色，返回 0。两个标题构成一组，报告显示“本次未检出 1 处”。

```sh
dir=$(mktemp -d)
sample=test/fixtures/pickup-faq.html
sed 's/<details id="private-east"/<details name="private-shops" id="private-east"/;s/<details id="private-west"/<details name="private-shops" id="private-west"/' "$sample" > "$dir/changed.html"
node src/cli.ts check "$sample" "$dir/changed.html" --size 390x844 --visual "$dir/new.html" --embed-recheck
node src/cli.ts check "$sample" "$sample" --against "$dir/new.html" --visual "$dir/clear.html"
```

再试一次删掉营业时间，保留标题和空段落。这次返回 2，提示“折叠正文缺失”。

```sh
sed 's/每天 07:00 至 22:00，松林路 16 号。//' "$sample" > "$dir/empty.html"
node src/cli.ts check "$sample" "$dir/empty.html" --size 390x844
```

## 如何判断

| 检查项 | 核对内容 |
| --- | --- |
| `details-exclusive`、`details-independent` | 已配对的两个面板改为互斥，或改为允许同时展开。每个合并或拆分的组给出一对可复现的标题。 |
| `details-open` | 加载完成时，面板的展开状态发生变化。 |
| `details-content` | 至少一版收起时，正文文字发生变化。文字换成图片或控件也需要核对。 |
| `details-empty` | 原本有正文，现在没有文字，也没有检测到替代媒体或控件。 |
| `details-variable` | 重复加载时观察到相应内容、初始状态或互斥关系不稳定。请在相同数据和状态下复查。 |

根据 [HTML 规范](https://html.spec.whatwg.org/multipage/interactive-elements.html#the-details-element)，同一棵树里 `name` 相同且非空的原生折叠面板相互排斥，允许跨父容器。大小写和空格会影响分组。整组一起改名但成员关系没变，就没有互斥提示。需要同时展开时，移除共享的 `name` 即可。

## 检查范围

- 只读当前页面，按可见可用的首个直接子元素 `summary` 配对。没有显式标题时取 `details` 自身。标题文字变了或面板藏在另一层收起的面板中时，可能无法单独比较。原网页跨次复查需要两版都保存了面板信息。
- 正文合并多余空白，排除标题、脚本、样式、模板、表单值和带 `hidden` 的内容。仅用 CSS 隐藏的字仍可能参与。两版都已展开时由可见内容检查处理。只更换图片、脚本加载的正文、自定义折叠控件以及展开后才出现的排版问题需要另行检查。
- 本机控件记录保留分组序号、状态和正文摘要。这项提示不展示面板 ID、分组名、正文或摘要。截图和其他检查仍可能包含可见信息。
- [自动化界面状态测试研究](https://people.ece.ubc.ca/amesbah/resources/papers/tse11.pdf)讨论了通过操作前后的状态验证界面行为。[项目测试](../test/disclosures.test.ts)用浏览器实际执行键盘操作，并逐对核对 12 个面板的展开结果。日常检查不会自动展开被测页面。
