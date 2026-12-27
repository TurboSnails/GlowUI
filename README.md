# GlowUI

优化已经做好的项目，或设计新界面。用你已登录的 Claude Code、Codex 或 Cursor 生成方案，自动核对内容有没有被改坏，再由你盲评、挑选、组合和导出。

需要 Node.js 22.18 以上和本机 Chrome。不需要 API key。

```sh
npm install
npm link                      # 可选；不装就把 glowui 换成 node src/cli.ts
glowui doctor --probe         # 确认哪条 CLI 真能看图
```

## 优化一个现成的项目

给出项目文件夹、要改的页面和一句要求，其余在浏览器里完成。不需要懂设计。

```sh
glowui project ~/code/shop --agent claude --page /orders --page /settings --want "列表太挤，按钮分不清主次"
```

1. **提问**：它看过页面后，用大白话问你几个问题，例如谁在用、最常做什么。每题都有建议答案，不确定就用建议的，也可以随时让它别再问。
2. **设计稿**：第一个页面出两版，每版出完会看着实际画面对照要求补漏。左边能切换改前、改后和并排。表格可以只改某一列，长得一样的状态、等级、分类也能按内容分别改色。哪里不满意直接写，会在这一版上继续改；做不到的要求会写明，不会略过。通过第一页后，其他页面沿用同一套风格，共用的导航和按钮改法一致。
3. **改到项目**：全部通过后才会动源码。它在一份独立副本（git worktree）里按项目原有的写法改，启动项目，把真实页面和你通过的设计稿逐个元素比对，不一致就再修，最后提交到新分支 `glowui/<编号>`。你正在用的分支和文件不会被碰到，要不要合并由你决定。

- 项目要能用 `dev`、`start` 或 `serve` 脚本启动，并已装好依赖。项目已经在运行时加 `--url http://localhost:5173`；命令推断不对时用 `--command`。
- 页面要登录：点“打开登录窗口”，在弹出的独立浏览器里登录。登录状态只存在本机的 `projects/`，不进 Git。
- 只给网址也能出设计稿，但没有源码可改。
- 等得太久或发现说错了：点“停止”，正在跑的 CLI 会一起结束，已经出好的方案保留。
- 关掉以后用 `glowui project <编号>` 接着做。
- 默认按电脑屏幕 1440×900 设计，用 `--size` 换尺寸。

**DESIGN.md**：问答和通过的结果会整理成一份 [Google DESIGN.md](https://github.com/google-labs-code/design.md) 格式的设计规范，用它的官方校验器检查，出稿和改源码都以它为依据。最后一步可以勾选把它放进项目，以后用 AI 写新页面时会沿用同一套风格。项目里已经有 DESIGN.md 时，以你的为准，不会改写。

## 单独微调一个页面

```sh
glowui new shop --url http://localhost:3000 --size 375x812     # 或 --html 页面.html
glowui tune shop --dir type,color,surface --agent claude       # 三个方向各一版
glowui tune shop --dir type --agent claude --screen 2          # 长页面：调第 2 屏
glowui review shop                                             # 对比、评分、勾选组合
glowui fit shop <运行编号> --size 768x1024,1280x800             # 换尺寸再核对，不耗模型额度；加 --fix 自动撤掉越界的改动
glowui export shop <运行编号>                                  # 截图、CSS、改动清单
```

三个内置方向：`type` 排版与留白，`color` 颜色与对比，`surface` 圆角、边框与阴影。每个方向只能改自己的属性，幅度有上限。可在 `case.json` 的 `directions` 里自定义，`locked` 里写不许动的选择器。

- 同类元素（例如列表的每一行）会一起改，首屏外的也包括在内，不会只改其中一个。
- 改动累加后位移超限、造成遮挡，或把达标文字改到无障碍对比度以下时，自动逐条试撤，尽量多保留，撤了什么会列出来。被页面样式盖住、没有生效的改动也会从清单剔除。
- 看深色模式：新建案例时加 `--dark`。
- 登录后才能看到的页面，从自己的浏览器里存出来再导入：
  1. 打开页面，用开发者工具的设备模式调到案例的宽度，刷新。要深色就先切到深色。
  2. 运行 `glowui save-script | pbcopy`，把脚本粘贴到控制台运行。它只在这个页面里滚动加载，并把脚本加上的样式写进 HTML；跳过这步，不少组件会丢样式。
  3. 另存为“网页，全部”，再 `glowui new shop --html 页面.html --private`。同名的 `_files` 文件夹会一起导入，脚本、隐藏字段和页面令牌不会存进案例。
  4. 提示缺字体或图片时，加 `--fetch` 从原网站补取，请求不带登录信息。

  “网页，单个文件”（`.mhtml`）也能导入，但会丢掉一部分组件样式和边框。
- 有登录弹窗或 Cookie 提示挡住界面：新建案例时加 `--hide '选择器'`。大半个首屏被盖住时会提醒，并给出选择器。
- 有轮播、随机推荐等一直在变的内容：新建案例时加 `--freeze`，把页面存成本地静态快照，之后不再联网。快照与原页面有差异会列出来。隐藏字段、密码和页面令牌不会存，但看得见的内容都会存；含账号信息的页面同时加 `--private`。

只改一处：

```sh
glowui tune shop --dir color --agent claude --from <运行编号> --scope '.subtitle' --notes '只加深副标题'
```

## 只有截图

```sh
glowui new home --image 截图.png --size 375x812 --platform android --private
# 在 private/home/case.json 的 source.regions 标出照片、标志、图标的位置，它们会直接裁自原图
glowui rebuild home --agent claude     # 还原成可编辑页面
glowui accept home <运行编号>          # 你对照原图确认后，才能继续 tune
```

`--private` 的案例存在 `private/`，不进 Git。截图会发给你选的 CLI，先去掉账号、余额等信息。

## 设计新界面

```sh
glowui new plants --brief 需求.md
glowui design plants --agent claude --concept '今日清单，文字为主' --concept '按房间走一圈'
glowui accept plants <运行编号>        # 选中一版，之后可以 tune
```

案例目录里放一份 [DESIGN.md](https://github.com/google-labs-code/design.md)，生成时会遵守它。

## 只做检查

不管界面是谁改的，都可以单独核对：

```sh
glowui check 改前.html 改后.html --allow '.subtitle'
glowui check base.uitree.json new.uitree.json --allow subtitle   # Android，需同名 .png
```

退出码 0 通过，2 不通过，3 需人工确认，可以放进 CI。Android 文件由 Roborazzi 生成：`gradle recordRoborazziDebug -Proborazzi.dumpUiTree=true`。

配合 Impeccable：先让 agent 在副本上运行 `/impeccable polish`，再用 `glowui check` 比较前后。

## 它会检查什么

- **直接淘汰**：文字、数字、顺序、图片或选中态变化，图片变形，新增裁切、重叠、横向溢出，位移超过 12px，请求外部资源，锁定元素的外观有任何变化（包括从父元素继承来的），所有改动都没有生效。
- **交你确认**：新增折行，对比度下降，页面高度变化，新增无障碍问题，遮罩类样式变化，改动小到肉眼看不出，以及测量不出原因的像素变化。

## 边界

- 项目优化只改样式：字号、间距、颜色、圆角、边框、阴影和对齐，也能把一行里的元素推到最右。增删或移动模块、改文字、换图标都不做。长相一样的同类元素默认一起改，也可以只改表格的某一列或某一种内容（例如“已取消”），不能只改其中某一个。
- 逐个元素核对的是你列出的页面。被公共组件带动的其他页面，会从导航里最多找 6 个，列出改前改后的截图和缺字、重叠、裁切；导航里没有的页面查不到。
- 单独微调导出的是网页预览上的建议值，不会改你的源码。Android 的 sp、dp 要对照源码确认。
- 每个案例只按一个尺寸和一种状态微调。其他尺寸和深色模式用 `fit` 复查（深色加 `--dark`）；大字体、登录态要另建案例。
- 一次只看一屏，默认第 1 屏；长页面用 `--screen 2` 调后面的屏，各屏的改动可以组合，组合时每一屏都会核对。报告会写明还有多少段文字没参与。
- 用 `--url` 时页面时间固定，“3 分钟前”之类的文字不会造成误判。页面偶尔换一种状态会自动重新加载；一直在变的页面（轮播、随机推荐）会报 `unstable_page`，请用 `--freeze`。
- `--freeze` 把内嵌页面（iframe）、视频和画布存成当时的画面，里面的文字不参与微调。走动中的轮播停在存下的那一刻。快照不执行脚本，靠脚本切换的响应式布局在 `fit` 里不会变；整体布局因此装不下时，`fit` 显示“无法判断”，请按那个尺寸另建案例。
- 省略号截断在原生界面树里看不到，要看截图。
- 通过检查只说明没改坏，不说明更好看。

## 目录

`cases/` 案例，`private/` 不公开的案例，`runs/` 每次运行的提示词、原始回答、截图和检查结果，`projects/` 项目优化的进度、设计规范和登录状态。后三个不进 Git。

[框架调研](docs/frameworks.md) · [讨论纪要](docs/discussion/README.md)

## 许可

[Apache-2.0](LICENSE)。`vendor/openui/` 来自 wandb/openui，同为 Apache-2.0，来源和改动见[说明](vendor/openui/README.md)。
