# 自提点不能选，还是页面没存全？

[预约自提示例](../test/fixtures/pickup-options.html)默认显示城东站。页面把三个站点放在主内容之外的列表中，由自提点按钮控制。保存的 HTML 保留了列表和折叠状态，没有应用脚本。

## 两种看上去一样的结果

**城北站被禁用。** 改前、改后的列表都包含三个站点，第二项多了 `aria-disabled="true"`。两张图完全相同，报告仍能定位对应的选择框。开发者可以展开原页面，核对第二个站点的配置。

![可选项由三项减为两项，报告给出禁用项序号和自提点按钮位置](pickup-options.png)

**页面只存了三个站点。** 如果选项声明总数为 25，文件中却只有 3 项，就无法凭这份文件判断其余站点能否选择。报告会提示人工确认。建议先在应用里展开列表并检查数据是否载入，再保存两个相同状态的页面。虚拟滚动列表可能始终只保留一部分节点，需要在原应用中复查。

![缺少完整列表时提示待确认，定位到同一个按钮](pickup-partial.png)

## 在终端或单页工具中复现

从仓库根目录执行。两次检查分别返回 2 和 3。两份 HTML 报告都可以断网打开。

```sh
dir="$(mktemp -d)"
base=test/fixtures/pickup-options.html
sed 's/>城北站</ aria-disabled="true">城北站</' "$base" > "$dir/off.html"
sed 's/role="option"/role="option" aria-setsize="25"/g' "$base" > "$dir/partial.html"

node src/cli.ts check "$base" "$dir/off.html" --size 390x650 --visual "$dir/off-check.html" --json
node src/cli.ts check "$base" "$dir/partial.html" --size 390x650 --visual "$dir/partial-check.html" --json
```

在单页工具中点“比较两个文件”，把示例放在改动前，分别选择生成的 `off.html`、`partial.html` 作为改动后。勾选“显示带图对照和变化区域”，点“查看位置”。折叠列表标在触发控件上，独立显示的列表标在列表本身。组合框角色声明在外层容器、内部只有一个可见输入框时，会标出这个输入框，并检查它的内容和只读状态。

## 怎样判断

- `field-changed` 表示已发现表单变化。可核对的选项会附带[总数、可选数量和变化序号](select-options.md#怎样读序号和数量)。选项的可访问名称线索、文字、所属分组和选中状态都参与比较。不会从自定义组件的 ID 或 `data-*` 猜测后端提交值。
- `field-options-incomplete` 表示列表未保存、引用不明确、仍在加载或有部分加载迹象。报告会指出是哪一侧，跳过无法核实的选项增删。已知的其他字段错误仍会单独报告。若页面没有声明总数、位置或加载状态，工具可能无法识别缺失数据。
- 检查支持声明了 `role="combobox"` 或 `aria-haspopup="listbox"` 的触发器，以及独立的 `role="listbox"`。参照 [WAI-ARIA 组合框模式](https://www.w3.org/WAI/ARIA/apg/patterns/combobox/)，优先读取 `aria-controls`，也识别旧式 `aria-owns` 和内嵌列表。弹层收起时仍然核对文件中存在的选项。
- 参照 [WAI-ARIA 列表框模式](https://www.w3.org/WAI/ARIA/apg/patterns/listbox/)，读取 `role="option"`、分组、`aria-selected` 或 `aria-checked`。仅移动 `aria-activedescendant` 指向的焦点不会当成改选。对有 `aria-setsize`、`aria-posinset` 的列表，会核对声明和实际保存的项是否相符。
- 选项比较只读静态 HTML。树、网格、对话框、没有声明语义的组件和后台接口不在检查范围内。参考[使用验收测试验证 ARIA 组件的研究](https://www.researchgate.net/publication/283537858_Acceptance_tests_for_validating_ARIA_requirements_in_widgets)，上线前还应在运行中的应用里实际检查能否展开、选择、取消和返回焦点。

**分享前请检查截图。** 默认遮盖识别到的自定义选择框及可见列表，变化明细只给序号。开启表单原文后，截图可能显示站点名称。控件外的标签、重复显示的内容和未识别的组件仍可能入镜。详见[表单截图范围](form-comparison.md#分享前检查什么)。
