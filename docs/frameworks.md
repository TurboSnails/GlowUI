# 开源框架调研：设计新界面、微调已有界面

查验日期 2026-12-26。星数、许可和更新日期来自 GitHub API。“跑过”指本项目在本机实际运行过；其余结论来自各仓库 README、许可文件或源码。

## 先看这个：按你手上有什么来选

| 你手上有 | 建议组合 |
|---|---|
| 能启动的 Web 项目，想打磨 | **Impeccable**（`critique`、`polish`、`live`）改，**GlowUI `check`** 核对有没有误改 |
| 能启动的 Web 项目，想在画布上看着改 | **Onlook**，它在 worktree 副本里改真实仓库 |
| 只有一张截图 | **GlowUI** `rebuild` → 人工确认 → `tune` |
| 已上线的 Android（Compose） | GlowUI 出改动清单 → 在真实 Composable 上改 → **Roborazzi** 截图和界面树 → **GlowUI `check`** |
| 从零设计，要快 | **GlowUI `design`**，或 **Open Design** 的模板与工作台 |
| 从零设计，要能编辑的设计稿 | **OpenPencil** 或 **Penpot** |
| 想让 AI 一直守住品牌风格 | 用 `glowui project` 自动整理一份 **DESIGN.md**，或自己写一份放进项目 |

## 1. 微调已经做好的界面

| 项目 | 许可 | 星数 | 更新 | 结论 |
|---|---|---:|---|---|
| [Impeccable](https://github.com/pbakaus/impeccable) | Apache-2.0 | 131k | 12-26 | **推荐**。24 个打磨指令，63 条不用模型的检测规则。`detect` 跑过。注意：把 328 改成 326 后 `comp-diff` 仍判 100% match，不能当内容锁 |
| [Onlook](https://github.com/onlook-dev/onlook) | Apache-2.0 | 28.7k | 12-24 | **推荐给 Web 项目**。桌面应用，接 Claude Code 或 Codex。未启动界面，源码构建要求 Bun ≥ 1.4.2 |
| [React Grab](https://github.com/aidenybai/react-grab) | MIT | 7.8k | 12-11 | 可选。点选元素，把组件和源码位置交给 agent |
| [DialKit](https://github.com/joshpuckett/dialkit) | MIT | 1.6k | 12-24 | 可选。给自己的前端代码加调参滑块，需要改代码接入 |
| [tweakcn](https://github.com/jnsahaj/tweakcn) | Apache-2.0 | 10.7k | 09-03 | 可选，仅限 shadcn/ui 主题 |
| [unslop](https://github.com/heydamir/unslop) | CC-BY-4.0 | 34k | 12-18 | 参考。清理 AI 味的审查清单 |
| [unslop-anything](https://github.com/erkamyaman/unslop-anything) | MIT | 5.3k | 12-25 | 参考。自述覆盖移动端界面 |
| [Layrr](https://github.com/narnia-sh/layrr) | MIT | 267 | 05-10 | 参考，更新较慢 |
| [stagewise](https://github.com/stagewise-io/stagewise) | **AGPL-3.0** | 6.8k | 12-17 | 可以用，不要把代码并进闭源产品 |
| [Agentation](https://github.com/benjitaylor/agentation) | **PolyForm Shield** | 5.7k | 12-05 | 可以用，许可禁止拿来做竞争产品，因此没有集成 |
| [Frontman](https://github.com/frontman-ai/frontman) | Apache-2.0，另有商业与补充条款 | 750 | 12-24 | 用前逐个目录核对许可 |
| [VisBug](https://github.com/GoogleChromeLabs/ProjectVisBug) | Apache-2.0 | 5.8k | 08-03 | **已归档**，只参考交互 |

## 2. 设计新界面

| 项目 | 许可 | 星数 | 更新 | 结论 |
|---|---|---:|---|---|
| [Open Design](https://github.com/nexu-io/open-design) | Apache-2.0 | 114k | 12-26 | **推荐**。本地工作台，可用已登录的 Claude Code、Codex、Cursor。源码启动需要 Node 24 和 pnpm。未完整构建 |
| [OpenPencil](https://github.com/open-pencil/open-pencil) | MIT | 11.1k | 12-26 | **推荐需要设计稿的人**。能读写 `.fig`，带 MCP |
| [OP Studio](https://github.com/ZSeven-W/op-studio) | MIT | 8.1k | 12-25 | 可选。原名也叫 OpenPencil，与上一个不是同一项目。可导出 Compose、SwiftUI |
| [Penpot](https://github.com/penpot/penpot) | MPL-2.0 | 63.8k | 12-26 | 团队协作设计，可自托管 |
| [draw-ui](https://github.com/oil-oil/draw-ui) | **没有许可文件** | 581 | 11-25 | 中文 skill，思路好。许可不明，只参考 |
| [screenshot-to-code](https://github.com/abi/screenshot-to-code) | MIT | 81.9k | 11-15 | 截图转代码。通常要自备 API key |
| [wandb/openui](https://github.com/wandb/openui) | Apache-2.0 | 23.1k | 11-05 | 已作为可选对照路径接入，见第 5 节 |
| [Superdesign](https://github.com/superdesigndev/superdesign) | **AGPL + 商业** | 7.7k | 06-29 | 不采用 |

## 3. 让 agent 更懂设计

| 项目 | 许可 | 星数 | 结论 |
|---|---|---:|---|
| [DESIGN.md](https://github.com/google-labs-code/design.md) | Apache-2.0 | 30.3k | **推荐**。已接入：`glowui project` 会生成、校验并遵守它，`design` 也会读取案例目录里的那份。自述仍是 alpha |
| [Awesome DESIGN.md](https://github.com/VoltAgent/awesome-design-md) | MIT | 147k | 现成品牌风格样例，用来学写法，别直接套别家品牌 |
| [Dembrandt](https://github.com/dembrandt/dembrandt) | MIT | 4.4k | 可选。从运行页面提取设计值。跑过，漏掉了一处关键灰字，结果要人核对 |
| [UI UX Pro Max](https://github.com/nextlevelbuilder/ui-ux-pro-max-skill) | MIT | 172k | 可选 skill |
| [taste-skill](https://github.com/Leonxlnx/taste-skill) | MIT | 134k | 可选 skill |
| [Emil Kowalski skills](https://github.com/emilkowalski/skills) | MIT | 68k | 可选 skill |
| [Hallmark](https://github.com/Nutlope/hallmark) | MIT | 72.8k | 可选 skill，也能审查已有页面 |
| [Material 3 skill](https://github.com/hamen/material-3-skill) | MIT | 1.7k | 只适合本来就用 Material 的 App，品牌化 App 套上去容易改掉原风格 |

同类 skill 装一两个就够。规则互相冲突时，输出反而更平庸（这是判断，没有对比实验）。

## 4. 检查有没有改坏

| 项目 | 许可 | 结论 |
|---|---|---|
| [Playwright](https://github.com/microsoft/playwright) | Apache-2.0 | **已集成**，渲染和测量 |
| [pixelmatch](https://github.com/mapbox/pixelmatch) | ISC | **已集成**。单靠它不够：把“12 天”改成“99 天”只差 9 个像素 |
| [axe-core](https://github.com/dequelabs/axe-core) | MPL-2.0 | **已集成**，只提示新增的无障碍问题 |
| [Roborazzi](https://github.com/takahirom/roborazzi) | Apache-2.0 | **推荐给 Android**。不用模拟器，输出截图和界面树。跑过，`check` 可直接读取 |
| [Paparazzi](https://github.com/cashapp/paparazzi) | Apache-2.0 | 项目已在用就继续用 |
| [mobile-mcp](https://github.com/mobile-next/mobile-mcp) | Apache-2.0 | 没有源码时从真机取截图和元素 |
| [ComposablePreviewScanner](https://github.com/sergio-sastre/ComposablePreviewScanner) | MIT | 批量把 `@Preview` 变成截图用例 |
| [swift-snapshot-testing](https://github.com/pointfreeco/swift-snapshot-testing) | MIT | iOS 参考，未跑 |
| [BackstopJS](https://github.com/garris/BackstopJS)、[reg-suit](https://github.com/reg-viz/reg-suit) | MIT | 网页视觉回归，适合放进 CI |
| [OmniParser](https://github.com/microsoft/OmniParser) | CC-BY-4.0，旧权重 AGPL | 不采用，太重 |

## 5. OpenUI 是否更能保留原设计

PRD 的首要问题。做了**一对**：同一界面、同一方向（排版）、同一模型 `claude-opus-5-6`，两边都输出整页 HTML。

| | 直接调用 | 经 OpenUI 上游模块 |
|---|---:|---:|
| 硬性检查 | 通过 | 通过 |
| 耗时 | 18 秒 | 28 秒 |
| 输出 token | 2173 | 3364 |

两张图几乎一样。这一例没有看出 OpenUI 的好处，成本更高。只有一例，不能推广；PRD 要求的三对加盲评还没做。只运行了 OpenUI 前端的 `createOrRefine` 和 `parseMarkdown`，没有启动完整服务。

更多同类工具见 [awesome-ai-design](https://github.com/jangtrinh/awesome-ai-design)。
