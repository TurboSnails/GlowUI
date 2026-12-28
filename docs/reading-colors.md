# 只在深色下，取书时段显示不全

[松果书店的预约页](reading-controls.md)把表单控件改成了自适应宽度，但深色主题里还留着一条 `select{width:210px}`。在 390×844 的手机上，原字号下两种配色都能读到“周六下午两点至四点”。放大到 200% 后，只有深色下拉框看不到结束时间。

| 浅色，能看到“四点” | 拖动分隔线，右边的深色下拉框提前结束 |
| --- | --- |
| ![浅色下字号翻倍后仍完整显示取书时段](reading-light.png) | ![同一屏、同一字号，深色下拉框的箭头挡在结束时间前](reading-themes.png) |

## 同一处怎么对照

1. 在项目页打开方案，或在单页工具中展开“检查原页面”。将“阅读检查尺寸”设为 390×844，选**两种都查**，点“检查大字和间距”。GlowUI 先检查浅色，再检查深色。实时网址会分别加载两次，检查本身不用 AI。
2. 在已保存的两行记录里看“字号 200%”这一列。点“需确认”所在行，选择“字号 200%”，再点**滑动对照浅色和深色**。拖动竖线或按左右方向键。End 显示完整浅色图，Home 显示完整深色图，Esc 关闭。
3. 换成“原字号”，核对问题在放大前是否已经存在。只有同一个页面或方案、同样的宽高和屏次才会配对。也可以分两次单独检查，比较前请核对两张图的时间和内容。
4. 如果第二组加载失败，浅色记录已经保存。点错误提示旁的“重试”只查深色。关闭工具后，可以重新选同一尺寸和深色再检查。重查成功会更新对应记录，如需保留旧图，请先[导出带图报告](offline-report.md)。

## 两张图看起来一样

GlowUI 用 [Playwright 的配色模拟](https://playwright.dev/docs/emulation#color-scheme-and-media)设置浏览器偏好。网页可以用 [`prefers-color-scheme`](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/At-rules/@media/prefers-color-scheme) 响应这一偏好。网站如果只听自己的主题开关，或者上传的快照已固定样式，两组画面可能相同。工具不会替你切换网站账号里的主题。

新检查会保存各张 PNG 的摘要。当前模式下两份摘要相同，页面会提示“保存时两张截图相同”。旧记录缺少摘要时仍能滑动对照。这个提示只涉及当前截图，屏外内容可能不同。

[ChromaEyes 研究](https://conf.researchr.org/details/issta-2026/issta-2026-research-papers/56/ChromaEyes-Detecting-Inconsistencies-of-User-Interface-Elements-between-Light-and-Da)指出，主题切换本身就会产生大量预期的视觉差异。GlowUI 分别用每种配色自己的原字号作基准来检查文字损失。两张图颜色不同不会触发裁切提醒。[原字号对比度](reading-contrast.md)按配色独立检查。两个主题从一开始就存在的缺字仍需人工核对。

## 从命令行复现和验证修复

在仓库根目录运行以下命令。生成的 `book.html` 也可以直接导入单页工具。第一次检查预期返回 3，表示有提醒。如果终端遇到非零退出码就停止，请分步执行。

```sh
dir=$(mktemp -d)
node - "$dir/book.html" <<'JS'
const fs = require('node:fs')
const sample = fs.readFileSync('test/fixtures/pickup-reading.html', 'utf8')
const css = `
  h1{font-size:26px}
  input,select,input[type=submit]{width:100%}
  @media(prefers-color-scheme:dark){
    body{background:#162522;color:#fcf6e7}
    header{color:#e4b590}
    select,input{color:inherit;background:#243832}
    ::placeholder{color:#d2ccbd}
    select{width:210px}
    input[type=submit]{color:#163931;background:#a0dec2}
  }
`
fs.writeFileSync(process.argv[2], sample.replace('</style>', css + '</style>'))
JS
GLOWUI_HOME="$dir" node src/cli.ts new book --html "$dir/book.html" --size 390x844 --scale 1
GLOWUI_HOME="$dir" node src/cli.ts reading book --both-schemes
GLOWUI_HOME="$dir" node src/cli.ts report book --readings --images
```

这份带图报告包含六张截图，每组各有原字号、字号 200% 和加大间距三张。默认报告只导出最新一组，完整跑完后是深色。加 `--readings` 才会包含[其他已保存的设置](reading-history.md)。

删除深色主题里的固定宽度，让下拉框沿用表单的宽度，然后检查新副本。

```sh
sed 's/select{width:210px}//' "$dir/book.html" > "$dir/fixed.html"
GLOWUI_HOME="$dir" node src/cli.ts new fixed --html "$dir/fixed.html" --size 390x844 --scale 1
GLOWUI_HOME="$dir" node src/cli.ts reading fixed --both-schemes --json
```

本机 Chrome 上第二次检查退出码为 0，四项都没有新增提醒。双配色的 JSON 包含 `colorScheme: "both"` 和 `results` 数组，按浅色、深色排列，任一组有提醒就返回 3。单配色仍返回一份报告对象。只补查深色时用 `--dark` 替换 `--both-schemes`。
