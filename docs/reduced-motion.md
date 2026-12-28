# 截图相同，取件按钮为什么还在动？

取件页改版后，设计师想让“确认取件”按钮在窄屏深色模式下轻轻左右移动。但用户已经在系统开启“减少动态效果”，按钮仍会无限循环。截图为了稳定对照会固定动画，两张图的变化像素为 0。GlowUI 在固定之前读取浏览器的动画信息，提示人工复核。

![离线报告提示元素无限循环移动，并在静止截图中框出确认取件按钮](reduced-motion.png)

## 怎么核对

在单页工具的“比较两个文件”中，选择两份 HTML，选择手机尺寸和“都查”，再勾选“显示带图对照和变化区域”。在结果中展开“按问题查看”，选“减少动态效果后仍有动画”。点“查看位置”可在截图中定位。下载的离线报告中也可以用键盘展开对应的局部截图。

检查提示标出动效所属的元素。请在源页面检查动画是否承担必要功能，例如显示操作进度。若它与其他内容同时出现，检查能否暂停、停止或隐藏。复核时可以先用开发者工具模拟减少动态效果，无需让对动效敏感的用户观看原动画。

可以把静止样式作为默认状态，只在用户没有要求减少动态效果时启用装饰动画。先确认移除动画后，按钮仍然清晰可见、位置正确、可以操作。

```css
@media (prefers-reduced-motion: no-preference) {
  .pickup-ready { animation: nudge 600ms ease-out 1; }
}
```

## 用仓库样例复现

在仓库根目录逐行执行。第一条检查预期返回 3，表示需要人工核对。第二条直接用上一份离线报告复查，预期返回 0。示例只调整 CSS，跳过 Tab 走查，避免把其他问题混进来。

```sh
dir=$(mktemp -d)
sample=test/fixtures/pickup-code.html
sed 's|</style>|@keyframes nudge {50%{transform:translateX(12px)}} @media(max-width:400px) and (prefers-color-scheme:dark){button{animation:nudge 1s infinite}}</style>|' "$sample" > "$dir/animated.html"
sed 's|</style>|@media(prefers-reduced-motion:reduce){button{animation:none}}</style>|' "$dir/animated.html" > "$dir/fixed.html"
node src/cli.ts check "$sample" "$dir/animated.html" --tabs 0 --size 390x844,420x844 --both-schemes --visual "$dir/first.html" --embed-recheck
node src/cli.ts check "$sample" "$dir/fixed.html" --against "$dir/first.html" --visual "$dir/review.html"
```

| 检查条件 | 初版 | 加入减少动态效果规则后 |
| --- | --- | --- |
| 390×844 浅色 | 通过 | 通过 |
| 390×844 深色 | 按钮无限循环移动，需人工确认 | 本次未检出 |
| 420×844 浅色、深色 | 均通过 | 均通过 |

`--json` 中的规则编号为 `reduced-motion`。报告的 `locations` 给出结构路径和可用的位置框，`testHint` 给出复查方法。定位到伪元素时标出它所属的元素，SVG 内部动效标出图形。记录不包含动画名称和关键帧原文。

## 识别范围

- GlowUI 使用浏览器的 `prefers-reduced-motion: reduce` 环境。原网页多尺寸检查、初稿和截图还原会提示测到的持续动效。两份 HTML 对照、整页改写和项目源码核对只提醒新增情况。同一结构位置上的动效种类改变、从长期有限播放变为无限循环，也会提醒。仅改变速度、幅度或方向可能不会提示。元素调序可能影响匹配。
- 读取文档时间线中处于运行状态的关键帧动画。根据持续时间、迭代次数、负延迟和播放速率估算，筛选超过 5 秒或无限循环的移动、旋转、缩放、变形、背景位置变化和反复改变透明度。正延迟本身不算播放时长。暂停、关键帧值相同、一次性淡入淡出不会触发这项提醒。
- 提示以测量时的状态和关键帧为依据。静止后没有可测量节点的元素可能漏掉，透明背景的位置变化或应用中途主动停止的效果也可能需要排除。不会操作页面来触发交互，不检查滚动时间线、纯 CSS 过渡、视频、GIF、画布逐帧绘制或闪烁频率。静态 HTML 比较不执行上传页面的脚本。
- 检查不自动判断动画是否有必要、是否与其他内容同时出现，或暂停控件是否可用。请保留人工核对步骤。即使没有检出，也不能据此宣称符合无障碍标准。

## 设计依据

[WCAG 2.2 对暂停、停止和隐藏的说明](https://www.w3.org/WAI/WCAG22/Understanding/pause-stop-hide.html)给出了自动播放、时间、同时展示和必要性等条件。这里借用 5 秒作为筛选阈值，配合 [W3C 的 CSS 减少动效技术 C39](https://www.w3.org/WAI/WCAG22/Techniques/css/C39) 检查系统偏好。两者的适用条件不同，检测结果只作复核线索。[Vigo 等人对自动化无障碍测试的研究](https://doi.org/10.1145/2461121.2461124)也讨论了仅靠自动化测试的局限。

实现使用浏览器的 [getAnimations()](https://developer.mozilla.org/en-US/docs/Web/API/Document/getAnimations)、[getComputedTiming()](https://developer.mozilla.org/en-US/docs/Web/API/AnimationEffect/getComputedTiming) 和 [getKeyframes()](https://developer.mozilla.org/en-US/docs/Web/API/KeyframeEffect/getKeyframes)。只有实际生成的动画才会参与检测，这样写在其他配色或宽度条件下的规则就不会干扰当前结果。
