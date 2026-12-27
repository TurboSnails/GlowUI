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

## 在单页工具里对照

1. 点“比较两个文件”，分别选改动前后的 HTML。默认每边检查前 24 个焦点，最多 100 个。长页面可以中途停止。命令行用 `--tabs 50` 调整，设为 0 跳过。
2. 需要看实际样式时，勾选显示焦点截图。[自定义选择框](aria-options.md)不单独附焦点截图。按钮和链接周围的文字也可能入镜，展示前请核对内容。每边最多附 1 MiB 局部截图。更换文件会清空结果并取消勾选。命令行和默认网页结果均不附截图。
3. 展开“Tab 路径”。每行对应一个控件，按改前的顺序排列，新增项在末尾。沿改后列标出的按键次数复现。显示“部分”时，可能已达上限、页面自动设置了初始焦点或浏览器重复停留在同一控件上。改后路径不完整时，不推断控件已消失。

## 如何判断

| 规则 | 线索 | 如何复核 |
| --- | --- | --- |
| `tab-removed` | 改前的控件在改后的路径里找不到 | 核对是否移除、禁用或改为用方向键操作 |
| `tab-order` | 两边都能到达的控件相对顺序改变 | 检查顺序能否跟上当前任务和阅读方向 |
| `focus-invisible` | 控件获得焦点与失焦时，局部画面相同 | 检查轮廓、背景、阴影或其他可见提示 |
| `focus-obscured` | 控件落在视口外、透明、没有面积，或九个采样点均无法命中 | 检查固定栏、弹层或滚动容器是否遮住整个控件 |

比较时先按 ID 配对，再根据结构路径匹配。大量调整 DOM 或复用 ID 可能配错。结果只提醒新增风险。使用 `--json` 时，`keyboard.rows` 保留两边的步数、结构路径和画面状态，`beforeComplete` 和 `afterComplete` 表示各自是否走完整条路径。初始焦点记作第 0 步。输入光标可能已经提示焦点，编辑框等标为手动查看。

从需求出初稿或从截图还原时，也会在首次渲染的尺寸检查前 24 个焦点，提醒看不见或可能被遮挡的位置。提醒不淘汰方案，不额外调用 AI。换尺寸、网址和运行中的项目不会自动按键。

能按 Tab 到达按钮，鼠标仍可能点不到它。[打印面单示例](pointer-checks.md#点击穿过按钮)在手机尺寸下保留了键盘路径，却因样式继承失去鼠标操作。

## 依据与限制

- [WCAG 焦点可见](https://www.w3.org/WAI/WCAG21/Understanding/focus-visible.html)允许多种提示方式。GlowUI 让 Chrome 实际按 Tab，比较控件周围 12 像素内的画面。极淡的提示也能造成像素变化，远处的提示可能落在截图外。
- [WCAG 焦点不被遮挡](https://www.w3.org/WAI/WCAG22/Understanding/focus-not-obscured-minimum)关注控件完全被遮挡的情形。命中测试会受透明遮罩、指针穿透和不规则轮廓影响，需对照实际画面。
- [WAI-ARIA 键盘交互指南](https://www.w3.org/WAI/ARIA/apg/practices/keyboard-interface/)介绍了复合控件内部的导航。这里只检查禁止脚本的静态页面和正向 Tab，仍需人工验证弹窗、方向键、反向导航和实际激活行为。
- [Chiou 等人在 ESEC/FSE 2021 的研究](https://2021.esec-fse.org/details/fse-2021-papers/50/Detecting-and-Localizing-Keyboard-Accessibility-Failures-in-Web-Applications)讨论了键盘可访问性故障的检测与定位。GlowUI 借鉴按交互路径定位问题的思路，提供可复现的步数和位置。通过检查不能证明页面符合全部无障碍要求。
