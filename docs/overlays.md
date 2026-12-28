# 点东区取件时间，怎么打开了西区的时间表？

[巷口驿站的网点页](../test/fixtures/pickup-popover.html)上，两个按钮各自打开一个原生浮层。把东区按钮的 `popovertarget` 改成西区浮层的 ID，两版的初始截图相差 0 像素，Tab 都停靠两次。用 Enter 激活第一个按钮，改后却显示了西区的营业时间。

## 看哪里

在单页工具里选择“比较两个文件”，勾选带图对照。选择“查看两个按钮”，按 Tab 移到“同目标按钮”，按空格切换。两处标记都在改后截图上，Esc 返回问题列表。离线报告可以分别展开这两处。

| 红框标出改动的东区按钮 | 蓝色虚线框标出也打开西区浮层的按钮 |
| --- | --- |
| ![东区取件时间按钮的位置](overlay-trigger.png) | ![西区取件时间按钮的位置](overlay-shared.png) |

当改动按钮和另一个可见按钮共同指向一个目标，并且能唯一确定另一个按钮时，报告会并列标出它们。其他情况下只定位改动按钮。两个按钮本来就共用一个浮层时，不会因为共享关系本身出现提示。

## 从仓库复现

在仓库根目录逐条执行。第一次检查返回 2，提示“弹层目标变化”。第二次用原文件模拟修订版，沿用第一份报告的尺寸和配色，返回 0。复查按改动按钮计数，显示“本次未检出 1 处”。

```sh
dir=$(mktemp -d)
sample=test/fixtures/pickup-popover.html
sed 's/popovertarget="private-east">查看东区/popovertarget="private-west">查看东区/' "$sample" > "$dir/changed.html"
node src/cli.ts check "$sample" "$dir/changed.html" --size 390x844 --visual "$dir/new.html" --embed-recheck
node src/cli.ts check "$sample" "$sample" --against "$dir/new.html" --visual "$dir/clear.html"
```

在示例里，把东区按钮的 `popovertarget` 恢复为 `private-east`。用键盘分别打开两个浮层，核对标题、时间和关闭按钮。再用 Esc 关闭，检查焦点位置。若按钮在表单内，明确设置 `type="button"`，避免触发提交或重置。参见 [HTML 按钮规范](https://html.spec.whatwg.org/multipage/form-elements.html#the-button-element)和 [MDN 浮层使用指南](https://developer.mozilla.org/en-US/docs/Web/API/Popover_API/Using)。

## 怎么理解检查结果

| 检查项 | 含义 |
| --- | --- |
| `overlay-target` | 按钮指向了另一个目标。原目标在新版仍可找到，或新目标在原版已经存在。 |
| `overlay-action` | 显示、隐藏、切换浮层或打开、关闭对话框的操作发生变化。仅新增原生弹层操作时提醒人工核对。 |
| `overlay-broken` | 目标不存在、目标类型与命令不符，或表单内按钮类型导致弹层命令不能按预期生效。 |
| `overlay-mode` | 浮层模式发生变化。检查点按外部或按 Esc 的关闭行为。 |
| `overlay-content` | 弹层内的文字摘要发生变化。请确认是否为预期的内容更新。 |
| `overlay-variable`、`overlay-unavailable` | 重复加载时结果有变化，或未能读到完整信息。需要在相同状态下人工确认。 |

比较 HTML、整页改写和核对选中项目页时，原有操作失效、切换目标或改变动作会判为不通过。已经失效的声明在原网页、初稿及截图还原检查里会提示核对。项目中的其他关联页只提醒。原网页跨次复查需要两版记录都包含弹层信息。

## 覆盖范围

- 读取 Chrome 解析的 `popoverTargetElement`、`popoverTargetAction`、`commandForElement` 和 `command`。包括符合条件的按钮型输入框和原生按钮。识别 `show-popover`、`hide-popover`、`toggle-popover`、`show-modal`、`close` 和 `request-close`。详见 [HTML 浮层规范](https://html.spec.whatwg.org/multipage/popover.html)及 [MDN 按钮命令目标](https://developer.mozilla.org/en-US/docs/Web/API/HTMLButtonElement/commandForElement)。
- 比较已匹配、可用且文字保持一致的按钮。只改 ID 且两版找不到并存目标时，不会仅凭 ID 改动认定错绑。文字比较合并多余空白，跳过脚本、样式、模板、文本域、下拉选项和标记为 `hidden` 的内容。CSS 隐藏的文字仍可能参与。
- 检查只读当前页面，不触发点击或展开弹层。不会验证脚本监听器、自定义命令、动态加载的内容、已打开后的排版、焦点管理或被遮挡的关闭入口。对一直指错目标的按钮，两版对照也可能无法发现。
- 本机记录保留操作、模式和匹配用的摘要。报告不打印这项检查读取的目标 ID、弹层正文或摘要。截图和其他内容检查仍可能包含可见文字。

[基于界面状态变化分析网页交互的研究](https://doi.org/10.1145/2109205.2109208)说明了通过触发操作观察后续状态的方法。[项目测试](../test/overlays.test.ts)在独立页面实际触发 122 种按钮及表单组合，核对浏览器打开的是浮层、模态对话框还是两者都没有打开。
