# 按钮看得见，为什么点不到

[打印面单示例](../test/fixtures/shipping-overlay.html)有个透明进度层。小于 480 像素时，它盖住整个操作栏。按钮看上去正常，但指针先命中了进度层。在这个示例中，给已经隐藏的进度层设置 `pointer-events: none` 可以恢复操作。修复前后的截图逐字节相同。

| 被挡控件 | 拦截元素 |
| --- | --- |
| ![实线框标出确认打印按钮](pointer-target.png) | ![虚线框标出包含透明进度层的整个操作栏](pointer-blocker.png) |

## 在单页工具中排查

1. 新建网页文件并导入 `test/fixtures/shipping-overlay.html`。展开“检查原页面”，保留手机 390×844，勾选“加查 320 像素窄屏和布局切换处”。点击“检查原页面尺寸”。
2. 选中 479×900，点击“查看拦截位置”。在“被挡控件”和“拦截元素”之间切换，核对实线框和虚线框里的内容。弹窗只读取保存的截图。按 Esc 返回，切到 480×900 对照。
3. 浏览器把伪元素归到所属元素。这个例子里的拦截路径是 `body > main > footer`。检查它的 `::after`，可以看到透明度为 0，仍然接收指针事件。标记框是所属元素的位置，伪元素本身的范围可能不同。
4. 在文件副本里把 `pointer-events: auto` 改成 `pointer-events: none`，作为新记录导入，按原尺寸复查。需要请同事判断时保存[附图报告](offline-report.md)，离线也能分别定位控件和拦截元素。文字版会列出两条结构路径。

也可以直接[比较两个文件](file-comparison.md)。把修正版放在改动前，原示例放在改动后，选择手机尺寸并开启带图对照。即使未检出像素变化，也能点“查看拦截位置”核对改后截图。

真实项目还要确认拦截是否有意为之。提交中、加载中或需要用户确认时，拦截可能是必要的。优先检查状态结束后是否移除了遮罩，以及固定底栏有没有给正文留出足够空间。避免把整个操作栏设为不接收指针事件。

## 从终端验证

在仓库根目录中执行。最后一条命令返回退出码 3 表示有待确认项，检查记录已经写入临时目录。

```sh
export GLOWUI_HOME="$(mktemp -d)"
sed 's/pointer-events: auto/pointer-events: none/' test/fixtures/shipping-overlay.html > "$GLOWUI_HOME/fixed.html"
node src/cli.ts new print --html test/fixtures/shipping-overlay.html --private --scale 1
node src/cli.ts new fixed --html "$GLOWUI_HOME/fixed.html" --private --scale 1
node src/cli.ts fit print --size 390x844 --breakpoints
```

在同一终端里导出报告并复查。最后一行把修正版放在前面，模拟引入回归。即使关闭了 Tab 路径检查，HTML 比较仍会报告新增的点击拦截并返回 3。仅两张 PNG 无法推断事件接收情况。

```sh
node src/cli.ts report print --images
node src/cli.ts fit fixed --against print
node src/cli.ts check "$GLOWUI_HOME/fixed.html" test/fixtures/shipping-overlay.html --size 390x844 --tabs 0
```

| 原页面检查 | 320×900 | 390×844 | 479×900 | 480×900 |
| --- | --- | --- | --- | --- |
| 透明进度层仍拦截指针 | 待确认 | 待确认 | 待确认 | 通过 |
| 透明进度层不接收事件 | 通过 | 通过 | 通过 | 通过 |

在独立的本地示例中，我们还给按钮加了点击计数器，分别在按钮宽高的 10%、50%、90% 交点发送鼠标点击。320、390、478、479 像素下，原版每个宽度收到 0/9 次，480、481、820 像素下收到 9/9 次。修正版所有宽度都是 9/9。这个实验只用于验证示例。GlowUI 的指针检查本身不发送点击、移动鼠标或提交表单。

## 点击穿过按钮

上面的修复只改了进度层。假如把同样的 `pointer-events: none` 写在整个操作栏上，按钮也会继承它。在本机 Chrome 里，390 像素宽时按 Tab 再按回车仍能触发按钮，鼠标点按钮中央却没有反应。改前和改后的截图相差 0 个像素。

| 点“查看局部”放大按钮 | 切到“外层元素”检查操作栏 |
| --- | --- |
| ![在局部截图中读到红框内的确认打印](pointer-zoom.png) | ![蓝色虚线框圈出同样不接收点击的操作栏](pointer-ancestor.png) |

在仓库根目录运行下面的命令，生成两份样例和离线对照。也可以把这两份 HTML 放进单页工具的“比较两个文件”，选手机尺寸并打开带图对照。

```sh
dir="$(mktemp -d)"
sed 's/pointer-events: auto/pointer-events: none/' test/fixtures/shipping-overlay.html > "$dir/good.html"
sed 's/footer::after {.*}/footer { pointer-events: none }/' "$dir/good.html" > "$dir/bad.html"
node src/cli.ts check "$dir/good.html" "$dir/bad.html" --size 390x844,480x844 --breakpoints --visual "$dir/print.html"
```

本例在 320、390、479 像素宽时提示需要人工确认，480 像素时通过。命令返回 3。网页中点“查看控件位置”，核对“待查控件”和“外层元素”。外层标出的是沿父级往上、连续具有相同计算值的最外层元素。要找出实际生效的 CSS 声明，请在浏览器开发者工具中检查样式继承。

文字很小时，点“查看局部”放大当前标记附近的截图。点“返回全图”恢复上下文。标记本身已经占满画面时无法继续放大。离线文件中可以在检查提示下分别展开两处局部截图。

### 怎样区分点不到和不容易点

我们在 390×844 的 Chrome 视口中，给十组本地按钮样例加上点击计数器。每次先用 Tab 和回车，再点按钮中央。有替代位置时，还会点一次图标或标签。十组样例都能用键盘触发，鼠标结果如下。

| 按钮样例 | 点击中央 | 其他位置 | GlowUI 提示 |
| --- | --- | --- | --- |
| 正常按钮、按钮恢复 `auto`、伪元素恢复 `auto` | 有反应 | 未测 | 无 |
| 透明层覆盖按钮 | 无反应 | 未测 | 点击被拦截 |
| 外层继承到按钮、按钮自身设置 `none`、设置 `none` 且关联标签隐藏 | 无反应 | 未测 | 控件未接收点击 |
| 只有 174×19 像素的内部文字恢复 `auto` | 有反应 | 未测 | 可点击区域偏小 |
| 只有 12×10 像素的小图标恢复 `auto` | 无反应 | 图标有反应 | 可点击区域偏小 |
| 按钮不接收点击，但另有关联标签 | 无反应 | 标签有反应 | 无 |

[Exploring Fitts’ Law in Web Browsing](https://www.eecis.udel.edu/~hnw/paper/fitts-www15.pdf)研究了实际网页浏览中的指向操作。核对时应留意可点区域的大小和距离。上表中，按钮内部只剩文字或图标可以点击时，可以[查看命中范围和样例实测结果](hit-area.md)。

## 怎样判断

- 只在当前截图视口中检查按钮、链接、常用表单控件、折叠标题和常见交互角色。常规检查先对每个可见矩形取最多九点，分别在宽高的 8%、50%、92% 处。跨行链接逐行取样。只要任意一点命中控件、内部图标或文字、关联的原生标签，就不报这一项。
- 对其余采样点检查浏览器命中顺序。至少三个点能找到位于其他元素下方的目标控件时才提醒。圆角、裁切或变换产生的空白不作为拦截证据。多个元素同时挡住控件时，展示第一个有证据的点上最先命中的元素。
- 控件计算得到 `pointer-events: none` 时，浏览器会把它从命中栈中排除。GlowUI 单独检查它与视口相交的部分，排除已被滚动区完全裁去的控件。子元素或关联的原生标签仍能命中时，跳过这条提示。只有小块子元素或被遮挡后的一条窄边能命中时，另做[可点击区域检查](hit-area.md)。
- 原页面、初稿和截图重建的网页会列出当前命中的提示。HTML 前后比较、样式微调、大字与间距检查，以及[改到项目后的核对](responsive-testing.md#改到项目后原先查过的宽度还会再查吗)只提醒新增问题。拦截按“控件路径、拦截元素路径”比较，穿透按控件路径比较。把同一条样式从操作栏移到按钮本身，原页面复查仍会标为“仍存在”。项目页可以勾选换尺寸或阅读检查中发现的问题继续修改。这是人工核对项，不会单独触发模型修正或阻止提交。
- 命令行 JSON 里，`pointer-blocked` 的位置标签为 `target` 和 `blocker`。`pointer-none` 的位置标签为 `ignored`，有同样样式的外层时还会附上 `ancestor`。坐标以截图宽高的百分比表示。这些规则都不记录元素 ID、链接地址、表单值和按钮文案。其他提示与截图仍可能包含页面内容。
- 部分遮挡、极小区域、屏外或未展开的内容、事件被脚本取消、事件代理、影子 DOM 和嵌套框架都需要另行确认。跳过已禁用、标为隐藏或不可交互的控件，以及可见模态框外的背景控件。可以另做[键盘检查](keyboard.md)和[操作入口缺失检查](control-checks.md)。

## 参考方法

[CSS UI 规范的指针命中规则](https://drafts.csswg.org/css-ui-4/#pointer-events-control)解释了为什么跳过指针命中仍允许键盘聚焦，以及子元素恢复 `auto` 后如何触发外层处理。GlowUI 借助 [Intersection Observer 的裁切计算](https://developer.mozilla.org/en-US/docs/Web/API/Intersection_Observer_API#clipping_and_the_intersection_rectangle)排除视口外和完全被裁去的区域。浏览器未在 500 毫秒内返回交叉矩形时，改用视口与控件的重叠范围。若仍发现问题，会提示“未确认裁切范围”，请核对控件是否被容器裁去。

[WebDriver 的交互判定](https://www.w3.org/TR/webdriver2/#interactability)关注视口内中心点及其命中顺序，[Playwright 的事件接收检查](https://playwright.dev/docs/actionability#receives-events)也考虑点击位置上方的其他元素。GlowUI 用 [elementsFromPoint](https://developer.mozilla.org/en-US/docs/Web/API/Document/elementsFromPoint) 查询叠放顺序，并增加周边采样来减少局部遮挡造成的误报。采样位置和最低点数是本项目的经验选择。

[Nass 等人在 ICST 2023 的论文](https://arxiv.org/abs/2301.03863)讨论了多个重叠的 DOM 节点如何构成用户所见的同一控件。这里把文字和图标等子节点视作控件的一部分，避免将正常的视觉重叠当作点击拦截。
