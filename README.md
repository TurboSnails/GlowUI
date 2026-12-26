# GlowUI

设计新界面，或微调已经做好的界面。用你已登录的 Claude Code、Codex 或 Cursor 生成方案，自动核对内容有没有被改坏，再由你盲评、挑选、组合和导出。

需要 Node.js 22.18 以上和本机 Chrome。不需要 API key。

```sh
npm install
npm link                      # 可选；不装就把 glowui 换成 node src/cli.ts
glowui doctor --probe         # 确认哪条 CLI 真能看图
```

## 微调已有界面

```sh
glowui new shop --url http://localhost:3000 --size 375x812     # 或 --html 页面.html
glowui tune shop --dir type,color,surface --agent claude       # 三个方向各一版
glowui review shop                                             # 对比、评分、勾选组合
glowui export shop <运行编号>                                  # 截图、CSS、改动清单
```

三个内置方向：`type` 排版与留白，`color` 颜色与对比，`surface` 圆角、边框与阴影。每个方向只能改自己的属性，幅度有上限。可在 `case.json` 的 `directions` 里自定义，`locked` 里写不许动的选择器。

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

- **直接淘汰**：文字、数字、顺序、图片或选中态变化，图片变形，新增裁切、重叠、横向溢出，位移超过 12px，请求外部资源，改动没有生效。
- **交你确认**：新增折行，对比度下降，页面高度变化，新增无障碍问题，遮罩类样式变化，以及测量不出原因的像素变化。

## 边界

- 导出的是网页预览上的建议值，不会改你的源码。Android 的 sp、dp 要对照源码确认。
- 一次只看一个尺寸和一种状态。深色模式、大字体、登录态要另建案例。
- 只看首屏。更长的页面把 `--size` 的高度调大。
- 省略号截断在原生界面树里看不到，要看截图。
- 通过检查只说明没改坏，不说明更好看。

## 目录

`cases/` 案例，`private/` 不公开的案例，`runs/` 每次运行的提示词、原始回答、截图和检查结果。后两个不进 Git。

[框架调研](docs/frameworks.md) · [讨论纪要](docs/discussion/README.md)

## 许可

[Apache-2.0](LICENSE)。`vendor/openui/` 来自 wandb/openui，同为 Apache-2.0，来源和改动见[说明](vendor/openui/README.md)。
