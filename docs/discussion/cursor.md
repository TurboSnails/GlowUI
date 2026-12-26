# 反方与原生端（cursor）

context `8930e98e…13a8`（v0001，校验通过）。日期 2026-12-26。实验目录 `/tmp/glowui-cursor.Sz6P`，未改全局配置。

## 1. 结论（第 2 轮后更新）

1. **不该做又一个 UI 设计工具。** 画布、设计规则库、整页生成已被 Impeccable、Open Design、Onlook 覆盖，且都能接用户自己的 CLI。
2. **值得做的是可逐条取舍的微调。** 最小范围为"属性补丁 + 改动检查 + 对比页 + 一页手册"。第 1 轮我只主张护栏，已改。
3. **检查是配套，不是核心卖点。** 现成工具会漏掉 328→326，但真实模型 18 次生成没改坏文案，不能宣称"模型经常改坏"。
4. **Android 本周可进入检查，不进入生成。** Roborazzi 无需模拟器即可给出截图和 UI 树，夹具已放入 `test/fixtures/roborazzi/`。

## 2. 论据

### 2.1 现成工具已经覆盖了什么（反方最强的部分）

| 工具 | 许可 / 最近 push | 覆盖 | 来源 |
|---|---|---|---|
| Impeccable 4.13.21 | Apache-2.0 / 12-26 | `polish` 明写"保留内容、行为和范围外的一切"；自带 `android.md`、`ios.md`、`audit.native.md` | 一手来源：[skill/reference](https://github.com/pbakaus/impeccable/tree/main/skill/reference) |
| Open Design 0.27.4 | Apache-2.0 / 12-26 | 本机 claude/codex/cursor-agent 作引擎；有 `od-design-refine`、截图转原型示例；`craft/typography.md` 有 CJK 行高和字距规则 | 一手来源：[仓库](https://github.com/nexu-io/open-design) |
| Onlook 2.0.2 | Apache-2.0 / 12-24 | 桌面应用，打开真实仓库，跑自己的 dev server，在 worktree 副本里改；接 Claude Code 或 Codex | 一手来源：[README](https://github.com/onlook-dev/onlook) |
| OpenPencil 0.19.0 | MIT / 12-26 | 设计编辑器，导出 JSX/Tailwind | 一手来源：[README](https://github.com/open-pencil/open-pencil) |
| OP Studio 0.11.0（原 ZSeven-W/openpencil） | MIT / 12-25 | 可导出 Compose、SwiftUI、Flutter 代码 | 一手来源：[README](https://github.com/ZSeven-W/op-studio) |

- 两个 "OpenPencil" 是不同项目，调研文档要分开写。（一手来源：上表两个仓库）
- 画布导出 Compose 是新代码，不是对已有 Composable 的最小 diff，对"微调已有 App"帮助有限。（推断）

### 2.2 它们在哪里失效

| 缺口 | 结果 | 标记 |
|---|---|---|
| 锁定内容 | `comp-diff`：328→326 总分 100%（所在区 97%）；转账/VIP 对调 100%（所在区 98%）；卡片内容下移 3px 99%。三次都是 match、exit 0 | 已实测 |
| 同上，公平说明 | `comp-diff` 设计用途是"成品像不像设计稿"，自己也提示"数字只排序，裁图才定论"。它没坏，只是不能当内容锁 | 一手来源：[COMP-FIDELITY.md](https://github.com/pbakaus/impeccable/blob/main/docs/COMP-FIDELITY.md) |
| Open Design 内容锁 | 有 content locks，但我只在提示词里找到，代码里按 `contentLock` 等三种写法搜索无命中 | 已实测（源码检索，非穷尽） |
| 仅截图输入 | `impeccable detect x.png` 报 UTF-8 错误，exit 1。Open Design 的截图示例要求"看不清的文字换成合理内容"，与锁定文案直接冲突 | 已实测 / 一手来源：[SKILL.md](https://github.com/nexu-io/open-design/blob/main/plugins/spec/examples/import-screenshot-to-prototype/SKILL.md) |
| 原生检测 | 含 9sp 浅灰字、20dp 点击区、紫粉渐变的 `.kt`：0 条发现，并声明只做了正则扫描。`audit.native.md` 也写明 `detect` 不适用于原生 | 已实测 |
| 中文排版 | 同类问题写成中文 HTML 能查出 5 条；但行高 1.0 和 -1px 字距没报。Open Design 有规则，未见自动检查 | 已实测（单样例） |
| 盲评 | Impeccable、Open Design、Onlook 选定目录检索 blind/anonym，未见盲评功能 | 已实测（源码检索，非穷尽） |
| 追溯 | Onlook 靠 Git，Impeccable 存审计快照；未见"提示词 + 模型 + 前后截图 + 人的取舍"合成一条记录 | 推断 |

### 2.3 原生端开源件

| 项目 | 许可 / 最近 push | 结论 | 理由 |
|---|---|---|---|
| [Roborazzi](https://github.com/takahirom/roborazzi) 1.84.0 | Apache-2.0 / 12-25 | **采用** | JVM 截图 + `uitree.json`；文档主用例就是"让 AI agent 证明 UI 改动真的生效" |
| [Paparazzi](https://github.com/cashapp/paparazzi) 2.0.0-alpha06 | Apache-2.0 / 12-25 | 备选 | 同样免设备；最新 release 是 alpha。项目已在用就沿用 |
| [ComposablePreviewScanner](https://github.com/sergio-sastre/ComposablePreviewScanner) 0.11.1 | MIT / 12-13 | 参考 | 批量把 `@Preview` 变成截图用例，省手写测试 |
| [mobile-mcp](https://github.com/mobile-next/mobile-mcp) 1.0.24 | Apache-2.0 / 12-25 | **采用（无源码时）** | 从运行中的 iOS/Android 取截图和元素坐标。避开其云设备功能 |
| [Compose Hot Reload](https://github.com/JetBrains/compose-hot-reload) 1.4.0-alpha01 | Apache-2.0 / 12-21 | 暂不采用 | 要求 Compose Multiplatform 工程，Android 目标标为 experimental |
| [android/skills](https://github.com/android/skills) 1.0.29 | Apache-2.0 / 12-24 | 参考 | Google 官方；偏迁移、性能、测试搭建，没有视觉微调 skill |
| [material-3-skill](https://github.com/hamen/material-3-skill) 1.1.1 | MIT / 07-15 | 参考 | Compose 为主，自述部分内容来自模型训练数据；品牌化 App 套 M3 会改掉原风格（后半句为推断） |
| [OmniParser](https://github.com/microsoft/OmniParser) 2.0.1 | 仓库 CC-BY-4.0；新检测权重 MIT，旧 Ultralytics 权重 AGPL | 不采用 | 要 Python 环境和模型权重；仅核对文案时系统 OCR 就够 |
| [swift-snapshot-testing](https://github.com/pointfreeco/swift-snapshot-testing) 1.19.7 | MIT / 10-21 | 参考 | iOS 截图基线，未跑 |
| [MobileBuildMCP](https://github.com/getsentry/MobileBuildMCP) 2.7.1（原 XcodeBuildMCP） | MIT / 12-23 | 参考 | agent 构建并运行 iOS，未跑 |

版本与日期来自 GitHub API（一手来源）；能力列除注明外来自各仓库 README。

### 2.4 原生链路实测

最小 Compose 工程：AGP 8.13.2、Kotlin 2.2.21、Robolectric 4.16、Roborazzi 1.84.0、JDK 21。一张中文卡片，改 4 次。前两次失败是我的配置错误（包名无点号、测试 home 目录不存在），修正后通过。之后 4 次改动连同比较共 21 秒（已实测，极小工程，不能外推到真实业务工程）。

| 改动 | UI 树 | 像素 | 14 行护栏原型（只允许动 `subtitle`） |
|---|---|---|---|
| 副标题颜色加深 | **无差异** | 205 px，全在允许区 | PASS |
| 副标题 10→11sp、上下各加 2dp | 位移可读：`count` 下移 9px | 图高变化，无法直接比 | PASS |
| 328→326 | 文案差异可读 | 173 px，全部越界 | **FAIL，正确** |
| 限高导致裁切 | `count` 高 59→26 | 图高变化 | **FAIL，正确** |

结论：树看不到颜色，像素说不清改了什么，**两者必须一起用**。（已实测）

### 2.5 只有截图时

macOS Vision OCR（断网、无模型下载）读案例图：328→326 和转账/VIP 对调都读得出来，中文文案基本完整。噪声也有：单位"场"在一张图里漏读，另一张读成"汤"。所以 OCR 差异只能标"待人工确认"，不能自动淘汰。（已实测，4 张图）

## 3. 对 MVP 的具体主张（第 1 轮原文，以第 1、4 节为准）

**"不做"的最强版本**：Web 仓库用 Onlook 或 Impeccable `polish`，新设计用 Open Design，Android 用 Impeccable + Roborazzi，写一页手册就结束。这些项目每天在更新，自建生成器很快会落后。

**"做"的最强版本**：上述工具都让模型自己声明"没动别的"。用户要的是克制微调，最贵的错误是悄悄改数字、换入口、裁文字。这一步可以确定性检查，且我没找到现成的通用实现。

**最小值得做的东西**：`glowui check <before> <after> --allow <区域>`，输出通过、失败、待人工确认三态。

1. 统一输入为 `截图 + 节点列表（文案、边界、标识）`。三个来源：Web 用浏览器 DOM，Android 用 Roborazzi `uitree.json`，纯截图用 OCR。
2. 四项检查：文案与顺序、越界像素、裁切、允许区外的位移。尺寸变化时按节点对齐后再比，不能像我的原型那样跳过。
3. 每次运行存一个文件夹：前后图、节点、提示词、CLI 与模型、diff、人的取舍。
4. 对比页只要并排、原位切换、隐藏来源三项。
5. 生成只留一个薄入口：调用户选的 CLI，可附带现成 skill。

**砍掉**：wandb/openui 对比实验移出 MVP（最近 push 11-05，它回答的是研究问题，不是用户的两个入口）；画布、Compose 代码生成、三家 CLI 全跑、自建设计规则库。

**验收加一条**：必须带"坏样本"测试。328→326、入口对调、裁切这三种若判通过，MVP 不算完成。

**手册必须写明**：截图生成的 HTML 只是提案；原生改动要在真实 Composable 上做，再用 Roborazzi 复核。

## 4. 质询与回应

第 2–3 节在读同伴稿之前写成，保留原样。我向 codex、claude 各发一条质询，均因对方已结算被拒（`dispatch_inactive`），未重试；以下质询由 coordinator 转交，不算实时双向讨论。

### 4.1 属性补丁生成器是否算入最小范围？

**算入，我改主意。** 只有护栏时，用户没有东西可护。现成 skill 直接改文件，没见到逐条接受、合并的输出；claude 实测了 A、B 两份补丁无冲突合并。有两个限制：

- 对 URL 立即有用：注入样式即可看结果，但 CSP、动态页面还没测。
- 对"只有截图"不够用：补丁需要可编辑的基线，得先重建 HTML 并由人确认。这条链路仍应标实验功能。

### 4.2 低错误率是否削弱"护栏是核心价值"？

**削弱，收回"核心价值"。** claude 的整页 9 次、补丁 9 次，文案与结构都没坏。护栏保留，理由如下：

- 0/9 不等于 0。假设各次独立，95% 置信上限约 28%；合并 18 次约 15%。样本只有一个模型、两份简单页面。（推断，按二项分布计算）
- 几何问题并不少见：同一实验里排版补丁最多位移 22px，属性白名单管不住。
- 改错数字或入口很难肉眼发现，后果却重；检查本身便宜。

需要如实报告：把"手工坏样本检出率"和"真实生成违规率"分开写。前者只证明检查器能用。若累计运行后违规率仍接近 0，就不再扩展检查规则。

### 4.3 移出 openui 对比会丢掉什么？

会丢掉 PRD 首要问题的答案："同一模型经过 OpenUI 后，能否比直接用 CLI 更好地保留原设计？"所以我改为**延后，不删除**：

1. 运行记录现在就留 `generator` 和 `pairId` 两个字段。
2. 主链路跑通后，只做方向 A 一对，共 2 次生成调用，用同一 CLI、模型、图片和检查。
3. **两边都必须输出整页 HTML。** 若拿 OpenUI 整页去比直接补丁，测到的是输出格式差异，不是 OpenUI 的作用。
4. 只报告单例结果；一方失败也计入。PRD 要求的三对留到这一对有信息量之后。

### 4.4 `uitree.json` 字段（已实测，Roborazzi 1.84.0）

| 问题 | 答案 |
|---|---|
| 文案 | `properties.Text`，外带方括号，如 `"[存款]"`。无障碍描述在 `ContentDescription`。可点击行会把子节点文案合并到自己身上 |
| 边界 | `bounds: [左, 上, 右, 下]`，窗口像素 |
| 相对父节点？ | **否**。加 40dp/50dp 外边距后，根节点从 `[80,100,…]` 起，子节点同一坐标系 |
| 换算到图片 | `(bounds − 根节点左上角) × capture.scale`。我的 14 行原型没减根节点，只因夹具从 0,0 开始才正确 |
| density | **文件里没有**。同一界面 xhdpi 宽 240、xxhdpi 宽 360，必须由调用方另行提供，否则不能换算 dp |
| 看不到 | 颜色、字号、字重；**省略号截断也看不到**，树里仍是完整文案，要靠截图或人工确认 |

夹具五组：`base`、`color`、`type`、`text-changed`、`clipped`，说明见 [README](../../test/fixtures/roborazzi/README.md)。

### 4.5 其他修正与未收敛点

- 第 3 节"没找到现成实现"要收窄：codex 发现 Impeccable `detect --before/--kept` 能查出删掉的按钮，只是漏掉正文数字。
- 位移检查从附带信息升为必做项。
- 三份文稿一致：不 fork 画布，不自动改源码，生成 HTML 不等于改了原生代码。

| 交 coordinator 决定 | 我的主张 | 对方文稿 |
|---|---|---|
| Android 本周做到哪 | 只读 `uitree.json` + 截图做检查，不生成、不写回 | claude：只登记和导出清单；codex：导出建议，由原应用回归确认 |
| 快照格式 | 平台无关节点（标识、文案、边界），样式可选，density 必填或标未知 | claude：CSS 选择器 + 计算值，按输入类型分检查器 |
| MVP 大小 | 一个 CLI、一条本地 HTML 链路先通，URL 随后 | claude：10 个命令，本地 HTML 与 URL 两条完整链路 |

## 5. 未验证项

- 没在真实业务工程跑 Roborazzi；依赖网络、登录态、自定义 View 的页面接入成本未知。
- 没启动 Onlook、Open Design、OpenPencil、OP Studio 界面，结论来自 README 和源码检索。
- mobile-mcp、Paparazzi、Hot Reload、所有 iOS 工具未运行；本机当时没有连接 Android 设备。
- 没有用真实模型跑 `polish`，不知道它实际违反内容锁的频率。这是决定护栏价值的关键数字，建议 MVP 每次运行都累计。
- 护栏原型靠 `testTag` 匹配节点；现有工程多半没有标签，需要改用文案加位置匹配，未做。
- 深色模式、大字体、Android XML View 未测。省略号截断目前没有自动检查办法。
- 补丁生成器我没有运行，4.1 依据的是 claude 的实测和 coordinator 给出的规模。
