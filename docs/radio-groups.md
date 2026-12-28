# 选择需要收据，为什么电话联系的答案消失了？

[配送偏好页](../test/fixtures/delivery-options.html)默认勾选“需要电话联系”和“不需要收据”。把第二题“是”的 `name` 从 `receipt` 改成 `call`，两版的初始截图、Tab 路径和读屏快照都相同。只要点一下“需要收据”下的“是”，就能看出差别。

| 点选之后 | 电话联系 | 需要收据 |
| --- | --- | --- |
| 原版 | 是 | 是 |
| 误用第一题的名称 | 未选 | 是、否同时选中 |
| 单独取一个新名称 | 是 | 是、否同时选中 |

在 Chrome 模拟触屏下，320、390、768 像素宽度都能复现。键盘也能验证。在第一题的“否”上按右箭头，原版回到本题的“是”，误用第一题名称的版本会跳到第二题的“是”。

## 查看两对选项

用单页工具比较两个 HTML 文件，勾选带图对照。在“查看两个选项”里用 Tab 和空格切换 A、B，Esc 返回。离线报告里可以同时展开两幅局部图。下面的截图标记改后页面中相互影响的位置，保留了操作前的勾选状态。

| 选项 A 在第一题 | 选项 B 在第二题 |
| --- | --- |
| ![红框标出电话联系的“是”](radio-first.png) | ![蓝色虚线框标出需要收据的“是”](radio-second.png) |

同一处改动影响了两条选择规则。修复时要分别确认。

- **单选组合并**（`field-radio-merge`）。第 1 和第 3 个单选框原本能分别选中。现在选 B 会取消 A。两道题应使用不同的名称。
- **单选组拆分**（`field-radio-split`）。第 3 和第 4 个单选框原本互斥。现在“是”和“否”能同时选中。把收据题的两个选项都设为 `name="receipt"`，并核对所属表单。

## 从仓库复现

在仓库根目录逐条运行。第一次检查返回 2，检出两处。第二次只解决跨题取消，返回 2，仍检出单选组拆分。最后用原文件模拟完整修订版，返回 0。两次复查都使用第一份报告。

```sh
dir=$(mktemp -d)
sample=test/fixtures/delivery-options.html
sed 's/name="receipt" value="yes"/name="call" value="yes"/' "$sample" > "$dir/cut.html"
node src/cli.ts check "$sample" "$dir/cut.html" --size 390x844 --visual "$dir/first.html" --embed-recheck
sed 's/name="receipt" value="yes"/name="other" value="yes"/' "$sample" > "$dir/partial.html"
node src/cli.ts check "$sample" "$dir/partial.html" --against "$dir/first.html"
node src/cli.ts check "$sample" "$sample" --against "$dir/first.html" --visual "$dir/fixed.html"
```

## 判断依据与范围

[HTML 标准的单选框规则](https://html.spec.whatwg.org/multipage/input.html#radio-button-state-(type=radio))要求同组控件在同一棵树中，具有相同表单归属或都没有表单归属，并且名称非空、完全相同。GlowUI 读取浏览器解析出的 `form` 归属，允许字段通过 `form` 属性关联到容器以外的表单。单纯整组改名不会触发互斥变化，涉及提交名称的变化仍由[表单提交检查](form-comparison.md)报告。

比较 HTML、整页改写和项目核对时，GlowUI 仅分析原生单选框的关系，不执行点击或提交。每个合并后的组、每个被拆开的原组各展示一对可复现变化的选项。对照时优先使用稳定 ID 或测试标识，再按剩余同类选项的顺序匹配。复查按原来那对选项的位置计数。报告只显示序号和结构位置，不打印分组名称和选项值。分享截图前仍要核对可见内容。

序号按改后页面中可核对的原生单选框顺序计算。禁用、位于 `inert` 区域内或完全隐藏且没有可见标签的选项不参与。只有自定义 ARIA 角色、脚本控制的互斥、影子 DOM 和框架内部的选项需手动检查。没有稳定标识时增删或重排选项可能影响对应关系。

验证方法参考了 [Yuan、Cohen 和 Memon 关于 GUI 交互上下文的研究](https://www.cs.umd.edu/~atif/papers/YuanCohenMemonTSE2011-abstract.html)。[自动化测试](../test/radio-groups.test.ts)先确认原有选择，再触发另一个选项，检查两道题各自保留了哪些答案。测试还枚举了四个单选框的 15 种分组方式，两两对照 225 次，用浏览器实际点选后的状态核实报告。自定义单选组的键盘操作还可参照 [WAI-ARIA 单选组模式](https://www.w3.org/WAI/ARIA/apg/patterns/radio/)。
