# 用 Tab 重走改版前后的操作路径

订单页的三个按钮看起来没变。改版后，第二次按 Tab 却从“查看详情”直接跳到“确认收货”，还看不出焦点在哪。下面的例子可以在本地复现。

```sh
dir=$(mktemp -d)
cat > "$dir/before.html" <<'HTML'
<!doctype html><html lang="zh"><meta charset="utf-8"><title>订单</title>
<style>
button { width:100px; height:44px; margin:8px }
button:focus-visible { outline:3px solid green }
</style>
<main><button>查看详情</button><button>编辑</button><button>确认收货</button></main>
HTML
sed 's/outline:3px solid green/outline:none/;s/<button>编辑/<button tabindex="-1">编辑/' "$dir/before.html" > "$dir/after.html"
node src/cli.ts check "$dir/before.html" "$dir/after.html" --size 390x844
```

结果应为“需人工确认”，退出码为 3。改前有 3 处焦点，改后有 2 处。给“编辑”恢复默认 Tab 顺序，并补回清晰的焦点样式后，再跑一次确认。

当按钮能用键盘访问，鼠标却点不到时，可以同时查看[点击拦截检查](pointer-checks.md)。这项检查读取截图时的命中顺序，Tab 检查则在焦点移动后重新观察控件。

如果[上传入口](file-picker.md)把文件框裁到 1 像素或设为透明，且只有一个可见的关联标签，GlowUI 会在标签区域比较获得焦点和失去焦点时的画面。Tab 路径仍记录实际获得焦点的文件框，不额外导出这块区域的焦点截图。

## 在单页工具里对照

1. 点“比较两个文件”，分别选改动前后的 HTML。默认每边检查前 24 个焦点，最多 100 个。长页面可以中途停止。命令行用 `--tabs 50` 调整，设为 0 跳过。
2. 需要看实际样式时，勾选显示焦点截图。[自定义选择框](aria-options.md)不单独附焦点截图。按钮和链接周围的文字也可能入镜，展示前请核对内容。每边最多附 1 MiB 局部截图。更换文件会清空结果并取消勾选。命令行和默认网页结果均不附截图。
3. 展开“Tab 路径”。默认按改前顺序对齐。如果两种排序不同，可切到“按改后顺序”，照右栏逐步操作。勾选“显示元素路径”可查看控件的结构位置。
4. 显示“部分”时，可能已达上限、页面自动设置了初始焦点或浏览器重复停留在同一控件上。改后路径不完整时，不推断控件已消失。

如果末尾的按钮还没走到，先看“Tab 路径未走完”里的原因。达到步数上限时，可[提高到 100 个焦点，核对第 27 步的提交按钮](keyboard-coverage.md)。

## 换行后找回丢失的取消按钮

[课程订单页](course-bookings.md)原本先显示陶泥课，后显示植物课。每行都能依次按 Tab 到达下载链接、人数框和取消按钮。新版把植物课挪到第一行，还给陶泥课的取消按钮加了 `tabindex="-1"`。这次要查的是原先第 3 步的按钮。新版第 3 步仍有一个长得一样的按钮，它属于植物课。

在仓库根目录运行下面的命令，生成换行后的文件和带图报告。

```sh
dir=$(mktemp -d)
sample=test/fixtures/course-bookings.html
awk '/<li data-testid="booking-clay"/ {hold=1}
     hold {row=row $0 ORS; if (/<\/li>/) hold=0; next}
     /<\/ul>/ {printf "%s",row}
     {print}' "$sample" > "$dir/moved.html"
sed 's/aria-label="取消陶泥捏塑"/tabindex="-1" aria-label="取消陶泥捏塑"/' "$dir/moved.html" > "$dir/lost.html"
node src/cli.ts check "$sample" "$dir/lost.html" --size 390x844 \
  --visual "$dir/report.html" --markdown "$dir/review.md" --json > "$dir/result.json"
```

命令会因文字顺序变化返回 2。打开单页工具，用示例原稿和 `lost.html` 比较，选择 390×844 并勾选“显示带图对照和变化区域”。展开 **Tab 路径**，选择 **按改后顺序**。

- 改后第 1 到 3 步对应改前第 4 到 6 步。它们随植物课移到了第一行。
- 陶泥课的下载链接和人数框移到第 4、5 步。原来的第 3 步列在表尾，标为“已移出路径”。点 **查看改前位置**，能看到原来可以用键盘到达的按钮。按 Esc 回到该行。
- 若把步数上限设为 3，两边走到的是两笔不同订单。表中会显示“未采集到”，不据此判断取消按钮已经移出路径。

![按改后顺序查看，表尾是原来第 3 步的取消按钮，可直接查看改前位置](tab-orders.png)

把 `review.md` 分享给复核人员，清单会指向“改前 Tab 3”。`report.html` 中打开“查看改前位置 · Tab 3”，可以对照课程名称。默认仍遮盖人数。

![缩略图里陶泥捏塑课程的取消按钮带虚线框](tab-orders-before.png)

上面的 `moved.html` 保留了两行调序，取消按钮仍可按 Tab 到达。用它模拟修复版，沿用刚才的记录复查。

```sh
node src/cli.ts check "$sample" "$dir/moved.html" --against "$dir/result.json" \
  --visual "$dir/fixed.html" --markdown "$dir/fixed.md" --json > "$dir/fixed.json"
```

改前第 3 步现在对应改后第 6 步。“移出 Tab 路径”列在“本次未检出”，三处 Tab 顺序变化仍在。文字顺序也仍有变化，退出码为 2。

## 在离线报告里重走 Tab 路径

把上例的 `report.html` 发给复核人员前，先核对两张截图中的个人信息。接收人只需一份 HTML 文件，无需原网页、网络连接或 JavaScript。打开文件，展开截图上方的 **Tab 路径**。

1. 先看采集范围。上例显示“改前 6 处 → 改后 5 处”。有“部分”时请保留未采集的可能性。若两边都没有焦点，报告会单独说明。设置 `--tabs 0` 会跳过此项。
2. 用 Tab 移到排序选项，按右方向键切换到 **按改后顺序**。从新版第 1 步往下读，左栏给出它在旧版中的步数。两种顺序相同的报告会省略这个选项。切换尺寸再返回时，会保留原先选择。
3. 用空格勾选 **显示截图位置**。改前第 4 步与改后第 1 步都框住植物课的下载链接。图中沿用按键前的截图和原有的字段遮盖设置。虚线框只标位置，实际获得焦点后的可见效果需在原页面上核对。
4. 勾选 **只看提醒**，可以把六行缩到四行。三行发生了顺序变化，另一行是被移出的陶泥课取消按钮。只有部分行带提醒时才显示这个筛选项。取消勾选后可以继续查看正常步骤。
5. 勾选 **显示元素路径**，查看每个控件在两版里的结构位置。对于焦点滚动后才进入屏幕、截图中无法定位的步骤，报告会保留按键次数和路径。需要编辑网页时，可将这些线索交给开发者复查。

![离线查看四条键盘提醒，改前和改后的截图并排显示，两版人数都已遮盖](tab-report.png)

手机上勾选“显示截图位置”后，每对控件上下排列。原来的取消按钮仍有位置，改后只显示“已移出路径”。

![窄屏显示改前 Tab 3 的取消按钮和改后已移出路径的提示](tab-report-mobile.png)

### 报告里保存了哪些信息

- 下载文件复用两版已有的截图。单页工具里勾选的逐步焦点特写仅用于当次预览。生成离线报告时不会嵌入这些特写。开启 `--show-fields` 的报告可能包含表单原文。
- `--json` 中的 `keyboard.rows[].before.box` 和 `after.box` 只在原图能定位时提供，`x`、`y`、`w`、`h` 是相对该版截图的百分比。下载复查记录不会附带路径表。
- 排序参考 [W3C 的阅读顺序技术说明](https://www.w3.org/WAI/WCAG22/Techniques/css/C27)，用两组表格行保存两种顺序，只显示选中的一组。改前和改后各有[列标题](https://www.w3.org/WAI/tutorials/tables/two-headers/)，排序使用[单选项键盘操作](https://www.w3.org/WAI/ARIA/apg/patterns/radio/)。

## 订单换了位置，按键顺序没变

[课程订单](course-bookings.md)里，陶泥课和植物课各有三个操作。把植物课用 CSS 放到顶部，两版都能按 Tab 到达六个控件。第三次按键停在下方陶泥课的取消按钮，第四次却回到上方植物课的“下载凭证”。检查时先看操作属于哪一行，再决定这样的顺序会不会让人选错课程。

在仓库根目录运行下面的示例。

```sh
dir=$(mktemp -d)
sample=test/fixtures/course-bookings.html
sed 's@</style>@ul{display:flex;flex-direction:column} li:last-child{order:-1}</style>@' "$sample" > "$dir/reverse.html"
node src/cli.ts check "$sample" "$dir/reverse.html" --size 390x844 \
  --visual "$dir/focus.html" --markdown "$dir/focus.md"
```

最大位移为 152 像素，超过默认阈值，命令退出码为 2。清单另列一项 **Tab 焦点回跳**，标出 Tab 3 → Tab 4，交给人确认。打开 `focus.html`，展开“查看上一步焦点”和“查看下一步焦点”，可对照同一块画面。

在单页工具里比较这两个文件，点击“查看焦点回跳”。用两个按钮切换标记，按 Esc 回到检查结果。再到实际页面用 Shift+Tab 走回去，检查能否追踪到原来那一行。如果两行确实要交换阅读顺序，可在 HTML 中调换完整订单，再检查一遍。

![手机端选中 Tab 4，上方植物拓印的下载入口带有虚线框，两行人数均已遮盖](tab-backtrack.png)

### 哪些情况会提示

- 只比较两份 HTML 文件中能配对、且两次都按相同顺序连续到达的两个焦点。改后新出现的回跳标在落点行。复查时这两步算一项，JSON 中两处位置的 `tabStep` 给出按键次数。
- 使用按键前的截图坐标。两个控件最近的公共容器须为横排书写的 Flex 或 Grid。上下排列的布局项横向至少对齐较窄一项的一半，才检查是否向上跳。同排控件按容器书写方向检查向左或向右的逆向移动。跨列、换行和重叠位置可能无法判断。
- 跳过初始焦点、固定或吸附的控件、被遮挡的焦点和没有测量到的位置。只走到第三步就停止时，不会推断第四步。截图外的位置只给路径。
- [CSS Flexbox 规范](https://www.w3.org/TR/css-flexbox-1/#order-accessibility)解释了视觉排列与顺序导航的关系。[WCAG 2.4.3](https://www.w3.org/WAI/WCAG22/Understanding/focus-order.html)允许多种符合任务逻辑的顺序。仅凭焦点回跳无法判定违规。
- [NavA11y 预印本第 3.1 节](https://arxiv.org/html/2611.41283v2#S3.SS1)分别考察源码顺序、实际 Tab 路径与视觉位置。GlowUI 采用逐步核对的方式，便于在短表单或订单列表里复现具体的一次跳转。

## 如何判断

| 规则 | 线索 | 如何复核 |
| --- | --- | --- |
| `tab-removed` | 改前的控件在改后的路径里找不到 | 核对是否移除、禁用或改为用方向键操作 |
| `tab-excluded` | 路径未走完，未确认的入口新增了负 `tabindex` 或进入 `inert` 区域 | 扩大范围或手动复查，确认能否到达该入口 |
| `tab-order` | 两边都能到达的控件相对顺序改变 | 检查顺序能否跟上当前任务和阅读方向 |
| `tab-backtrack` | 两次连续按键之间新增视觉回跳 | 核对两个焦点分别属于哪一行、哪一步操作 |
| `focus-invisible` | 控件获得焦点与失焦时，局部画面相同 | 检查轮廓、背景、阴影或其他可见提示 |
| `focus-obscured` | 控件落在视口外、透明、没有面积，或九个采样点均无法命中 | 检查固定栏、弹层或滚动容器是否遮住整个控件 |

两份 HTML 的完整页面会先按唯一测试标识、稳定 ID 和[行内操作](course-bookings.md)匹配。即使对应项被隐藏、禁用或排在采集上限之后，也为它保留对应关系。其余焦点会尝试原有的完整 ID 匹配（包括带编号的唯一 ID），最后按结构位置对齐。标识冲突、复用或大量调整 DOM 后仍可能配错。复查优先使用改前控件的位置识别同一问题，截图标注使用问题所在版本的实际位置。

使用 `--json` 时，`keyboard.rows` 保留两边的步数、结构路径和画面状态，`beforeComplete` 和 `afterComplete` 表示各自是否走完整条路径。初始焦点记作第 0 步。输入光标可能已经提示焦点，编辑框等标为手动查看。

从需求出初稿或从截图还原时，也会在首次渲染的尺寸检查前 24 个焦点，提醒看不见或可能被遮挡的位置。提醒不淘汰方案，不额外调用 AI。换尺寸、网址和运行中的项目不会自动按键。

能按 Tab 到达按钮，鼠标仍可能点不到它。[打印面单示例](pointer-checks.md#点击穿过按钮)在手机尺寸下保留了键盘路径，却因样式继承失去鼠标操作。

## 依据与限制

- [W3C G202](https://www.w3.org/WAI/WCAG22/Techniques/general/G202)关注各项功能能否通过键盘操作。某个按钮移出 Tab 路径时，还要检查是否有等效键盘入口。
- [Playwright 定位指南](https://playwright.dev/docs/locators#locate-by-test-id)介绍了测试标识的用途。[Similo 研究](https://arxiv.org/abs/2208.00677)讨论了跨版本重新定位元素的困难。这里先利用完整页面中的明确对应关系，结构位置只用于后备匹配。
- [WCAG 焦点可见](https://www.w3.org/WAI/WCAG21/Understanding/focus-visible.html)允许多种提示方式。GlowUI 让 Chrome 实际按 Tab，比较控件周围 12 像素内的画面。极淡的提示也能造成像素变化，远处的提示可能落在截图外。
- [WCAG 焦点不被遮挡](https://www.w3.org/WAI/WCAG22/Understanding/focus-not-obscured-minimum)关注控件完全被遮挡的情形。命中测试会受透明遮罩、指针穿透和不规则轮廓影响，需对照实际画面。
- [WAI-ARIA 键盘交互指南](https://www.w3.org/WAI/ARIA/apg/practices/keyboard-interface/)介绍了复合控件内部的导航。这里只检查禁止脚本的静态页面和正向 Tab，仍需人工验证弹窗、方向键、反向导航和实际激活行为。
- [Chiou 等人在 ESEC/FSE 2021 的研究](https://2021.esec-fse.org/details/fse-2021-papers/50/Detecting-and-Localizing-Keyboard-Accessibility-Failures-in-Web-Applications)讨论了键盘可访问性故障的检测与定位。GlowUI 借鉴按交互路径定位问题的思路，提供可复现的步数和位置。通过检查不能证明页面符合全部无障碍要求。
