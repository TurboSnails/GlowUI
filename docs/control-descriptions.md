# 说明文字还在，为什么读屏时找不到了

[巷口驿站的取件页](../test/fixtures/pickup-code.html)在输入框下方写着“输入取件短信中的 6 位数字。”如果改版时删掉 `aria-describedby`，这句话仍然看得见。焦点移到输入框时，浏览器却只能提供“取件码”这个名称，原先关联的填写说明已经丢失。

| 先看原来的输入框 | 再看它所引用的说明 |
| --- | --- |
| ![浅色界面，实线框标出取件码输入框](description-field.png) | ![深色界面，蓝色虚线框标出下方的 6 位数字填写说明](description-hint.png) |

## 复现和修复

在仓库根目录运行下面的命令。它在临时目录生成断开关联的副本，保留原始示例。

```sh
dir=$(mktemp -d)
sample=test/fixtures/pickup-code.html
sed 's/ aria-describedby="private-hint"//' "$sample" > "$dir/disconnected.html"
node src/cli.ts check "$sample" "$dir/disconnected.html" --size 390x844,820x1180 --visual "$dir/pickup.html" --json > "$dir/check.json"
```

两个尺寸均返回 `manual`，命令退出码为 3。我们用 Chrome 的完整无障碍树另行核对，发现两版的输入框名称相同，改后没有了说明。截图差异与键盘路径都没有提示这次变化。

| 视口 | 差异像素 | Tab 停靠点 | 新提醒 |
| --- | ---: | --- | --- |
| 390 × 844 | 0 | 2 → 2 | 输入框的读屏说明已丢失 |
| 820 × 1180 | 0 | 2 → 2 | 输入框的读屏说明已丢失 |

- 用浏览器打开 `$dir/pickup.html`，选择尺寸，按“查看检查提示”。展开“查看原控件”和“查看原说明”即可核对两处位置。离线报告关闭脚本也能看。
- 在单页工具的“比较两个文件”中，先选原始示例，再选 `disconnected.html`，勾选带图对照。点“查看原说明”打开改前截图，按 Tab 选择“原控件”或“原说明”，按空格切换。局部画面会保持不动。按“返回全图”查看周围内容，Esc 回到提示。
- 给输入框补回 `aria-describedby="private-hint"`，确认页面里有对应且唯一的说明节点。再与示例比较，这条提醒应该消失。若引用了多个节点，检查引用顺序是否符合阅读顺序。

## 哪些变化需要核对

`control-description` 表示原来非空的说明消失，或计算出的文字发生变化。只添加说明、调整多余空格、换成提供相同文字的另一种标注方式，都不会触发这条提醒。[控件名称与角色](control-semantics.md)单独核对。控件角色改变时，先检查角色。

`control-description-variable` 表示同一页面在重复加载时也会给出不同的说明。先核对数据和页面状态。`control-description-unavailable` 表示读取不完整，例如测量后节点被替换。这两种情况都不能断定说明已经丢失。

**定位时要看对版本。** 文件对比、静态页面整页重写、按原尺寸复查和改源码后抽查关联页时，标记使用改前截图。项目已选页保存的是套用样式后的设计稿，原坐标可能已经移动，因此只在改后实拍图上定位控件。隐藏节点也能提供说明，但不会在图上虚构位置。多段说明按引用顺序最多标出三处可见位置，使用“下一处”查看。

校验失败时，还要核对输入框是否仍能找到错误原因。普通说明和错误提示可以同时存在。[看取件码过期后错误关联断开的例子](control-errors.md)

## 范围和依据

- [W3C 表单填写说明](https://www.w3.org/WAI/tutorials/forms/instructions/#using-aria-describedby)介绍了如何把说明关联到字段。[名称与说明计算规范](https://www.w3.org/TR/accname-1.2/#mapping_additional_nd_description)列出了说明来源的优先级。GlowUI 检查带有 `aria-describedby`、`aria-description` 或 `title` 的可用控件，通过 [Chrome DevTools 协议](https://github.com/ChromeDevTools/devtools-protocol/blob/master/pdl/domains/Accessibility.pdl)读取对应节点的实际说明。未用于说明的备用文字变化不会单独触发本规则。
- 复用控件的稳定 ID 摘要或结构路径配对，要求控件自身显示的文字相同。改了 ID、整体重排、没有加载的内容、嵌套框架和影子 DOM 内部可能漏报。旧记录没有说明数据时不会推断丢失。需要时先重查基准页。
- 本机复查记录保留用于对照的说明摘要及可用的结构位置。摘要可以识别重复项。此规则的提示和分享报告不输出摘要、说明原文或引用 ID。截图里的可见文字和其他检查仍可能含有私密内容，分享前请检查。
- [Huq 等人在 CHI 2026 的研究](https://seal.ics.uci.edu/publications/2026_CHI.pdf)将自动化研究与盲人用户操作移动应用的观察结果相对照。这里的测试只证明浏览器给出了不同的信息。读屏软件是否朗读、什么时候朗读、文字是否足以指导填写，仍需在目标设备上实际验证。
