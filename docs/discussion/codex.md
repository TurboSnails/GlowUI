# GlowUI 实测派讨论稿 · 2026-12-26

## 1. 结论

- 【推断】先做可复核的局部微调。新设计与旧 UI 共用渲染和评审，旧 UI 额外锁定内容、素材、状态和允许变化的属性。
- 【推断】第二轮收窄到 Playwright 和 pixelmatch 两项必接。只写用户所选 CLI 的调用和记录，已有 skill 可提供候选，不自建设计规则库。
- 【已实测】“12 天”变“99 天”仍通过 Impeccable 保留检查，像素只差 9 点。GlowUI 的 check() 能拦正文变更，却漏掉伪元素数字、选中态、裁切和等长 SVG 替换。
- 【推断】自研优先做可逐条取舍、可追溯的补丁及低成本内容核对。截图只产出可评审候选，源代码补丁需要独立验证。

## 2. 论据

【已实测】快照 v0001 校验通过。macOS，Node 24.12.0，临时 HOME、npm 缓存与浏览器目录，无账号、无案例图上传。用 npm install --ignore-scripts 安装下表固定版本，npx 调用本地包。以下日期均为查验日 2026-12-26。

### 六项候选的实测与接法（最终优先级见第 4 节）

| 一手来源（文档与许可） | 已实测版本 | 推断 · 接法及范围 |
|---|---|---|
| [Playwright](https://github.com/microsoft/playwright#readme) · [Apache-2.0](https://github.com/microsoft/playwright/blob/HEAD/LICENSE) | 1.66.1 | npm，两个入口共用浏览器渲染、截图、读取区域尺寸和可见文本 |
| [axe-core](https://github.com/dequelabs/axe-core-npm/tree/HEAD/packages/playwright) · [封装](https://github.com/dequelabs/axe-core-npm/blob/HEAD/LICENSE)及[引擎](https://github.com/dequelabs/axe-core/blob/HEAD/LICENSE)均为 MPL-2.0 | @axe-core/playwright 4.14.1，axe-core 4.14.1 | npm，复用页面检查可访问性，单列无法自动判定的项 |
| [pixelmatch](https://github.com/mapbox/pixelmatch#readme) · [ISC](https://github.com/mapbox/pixelmatch/blob/HEAD/LICENSE) | 8.0.0 | npm，输出局部差异图，服务于锁区复核 |
| [Impeccable](https://github.com/pbakaus/impeccable#readme) · [Apache-2.0](https://github.com/pbakaus/impeccable/blob/HEAD/LICENSE) | 4.13.21 | 本地 npx 子进程，读取 JSON 作为建议，不注册全局 skill 或自动改写 |
| [Dembrandt](https://github.com/dembrandt/dembrandt#readme) · [MIT](https://github.com/dembrandt/dembrandt/blob/HEAD/LICENSE) | 0.49.0 | 仅作外部提取参考，人工确认后再导入设计值 |
| [Google DESIGN.md](https://github.com/google-labs-code/design.md#readme) · [Apache-2.0](https://github.com/google-labs-code/design.md/blob/HEAD/LICENSE) | @google/design.md 0.5.0 | 可选 npx 子进程，校验新设计输入或提取出的规范 |

### 实验 A · 手写页面、截图还原与纯位图

【已实测】自制中文书架单页，375×536，嵌套白卡、渐变标题、10px 的 #ddd 白底正文、18×18 按钮并取消焦点描边。静态 HTML 无框架。用 Playwright 截此页，再看图手写绝对定位、内联样式的 div 片段作对照。命令均为 `npx impeccable detect <目标> --json`。

| 已实测目标 | 退出码 | 实际结果 |
|---|---:|---|
| site/index.html | 2 | 7 条，gradient-text ×2、low-contrast、undersized-ui-text、overused-font、nested-cards、ai-color-palette |
| http://127.0.0.1:19465/ 加 `--viewport 375x536` | 2 | 5 条，gradient-text、low-contrast、undersized-ui-text、nested-cards、ai-color-palette |
| rebuild.html 手写还原 | 2 | gradient-text、low-contrast、undersized-ui-text |
| bitmap.html 仅包一张 img | 0 | `[]` |
| orig.png 原始截图 | 1 | `Error: cannot scan orig.png: stream did not contain valid UTF-8` |

- 【已实测】`npx impeccable detect --element '#more' site/index.html --json` 退出 0，却有 `meets24px:false`、`outlineSuppressed:true`。普通扫描未报这两项。不要跨子命令统一解读退出码。
- 【已实测】在同一路径用 `npx impeccable detect --before test.html` 存档，修改正文数字后 `--kept test.html` 返回 0、`wiring kept (2 items)`。再删按钮返回 1，缺 button 和 id。存档的 content 只有两条标题。
- 【推断】还原成含可读 DOM 的 HTML 即可得到一些建议。纯图片的空报告应标为不可检查，截图还原丢失的按钮语义也需复核。

### 实验 B · 同一网页的规范与渲染结果

- 【已实测】`python3 -m http.server 19465 --bind 127.0.0.1 --directory site` 后运行 `npx dembrandt http://127.0.0.1:19465/ --no-headed-fallback --design-md --wcag --json-only`，退出 0。首次自动下载 Chromium v1248 等文件。默认视口 1920×1080，摘要 2 色、4 个文字样式。JSON 的三组对比度中，#ddd 白底为 1.36，passAA=false。
- 【已实测】`npx @google/design.md lint output/127.0.0.1/DESIGN.md --format json` 退出 0，0 错 0 警告 1 提示。导出的三种语义色不含 #ddd，也无该组件前景/背景配对。
- 【已实测】同命令检查自制 bad.md，缺失引用 `{colors.missing}` 和上述低对比色对分别触发 broken-ref 错误和 contrast-ratio 警告，总计 1 错 2 警告 3 提示，退出 1。移除坏引用、改用 #333 后退出 0，仍有缺少 typography 的警告。
- 【推断】规范可用于给模型指定风格。页面检查仍要在目标尺寸执行，提取结果不能自动覆盖项目原规范。

### 实验 C · 哪种差异值得拦截

- 【已实测】`node verify.mjs` 用 Playwright 显式指定上述 Chromium Headless Shell，375×536、DPR 1、拦截外部请求。AxeBuilder.analyze() 在原稿报 color-contrast。将 #ddd 改成 #444 后 violations 为空，incomplete 仍有 color-contrast。
- 【已实测】pngjs 7 解码，pixelmatch 阈值 0.1、默认忽略抗锯齿时，同页重截、只改 12→99、只改灰字各差 0、9、146 像素。阈值 0 并开启 includeAA 后分别为 0、70、281。总面积 201,000 像素。
- 【推断】若设全图 1% 上限，这两项都会放行。颜色方向应允许后者、拦住前者。只对同渲染环境下的锁定素材用严格差分，跨平台文字栅格化差异交给人看。

### 现成工作台能替代多少

- 【一手来源】OpenDesign [Apache-2.0](https://github.com/nexu-io/open-design/blob/43b970b4769fb848cb8e551e2b03a8d587cf3cfb/LICENSE)，[源码启动](https://github.com/nexu-io/open-design/blob/43b970b4769fb848cb8e551e2b03a8d587cf3cfb/QUICKSTART.md)需 Node 24.x、pnpm 10.33.2、pnpm install、pnpm tools-dev run web，会起 daemon 与 Web。可使用现有本地 Agent CLI。
- 【一手来源】[od 源码](https://github.com/nexu-io/open-design/blob/43b970b4769fb848cb8e551e2b03a8d587cf3cfb/apps/daemon/src/cli.ts#L8832-L8878) 的 `od run redesign --path <目录> --agent <id> --follow --json` 会导入目录并调用 /api/runs。[od lint](https://github.com/nexu-io/open-design/blob/43b970b4769fb848cb8e551e2b03a8d587cf3cfb/apps/daemon/src/cli.ts#L930-L950) 可无模型运行，仍依赖 daemon。[重设计 skill](https://github.com/nexu-io/open-design/tree/43b970b4769fb848cb8e551e2b03a8d587cf3cfb/skills/redesign-skill) 有单独 [MIT 许可](https://github.com/nexu-io/open-design/blob/43b970b4769fb848cb8e551e2b03a8d587cf3cfb/skills/redesign-skill/LICENSE)。
- 【已实测】在取得的根 package.json 目录 `corepack pnpm --version` 为 10.33.2。`which od` 是 /usr/bin/od。仅下载启动脚本后 `node apps/daemon/bin/od.mjs --help` 报 `OpenDesign daemon dist entry not found`，提示 pnpm bootstrap。此为未构建探测，不能据此判定完整安装失败。
- 【一手来源】Onlook [Apache-2.0](https://github.com/onlook-dev/onlook/blob/82402817babd73d42ae4ad4e7f1184424c708bb6/LICENSE)，[Mac 源码指南](https://github.com/onlook-dev/onlook/blob/82402817babd73d42ae4ad4e7f1184424c708bb6/SOURCE_BUILD.md) 要 Git、Xcode CLI、Node 24、Bun ≥1.4.2，依次 `bun install --frozen-lockfile --cpu='*'`、`bun run build`、`bun dev`。源码桌面版无需 Onlook 账号或云密钥，对话需 Claude Code 或 Codex 账号。[文档](https://github.com/onlook-dev/onlook#readme)描述本地 Git、开发服务器与画布。
- 【已实测】`node scripts/check-node.mjs` 退出 0，`bun -v` 为 1.3.12，低于要求。未升级或启动 Electron。
- 【推断】二者只参考。OpenDesign 值得后续做可选重设计对照，先验证目录导入边界。Onlook 可借鉴并排状态与 worktree，所查[根脚本](https://github.com/onlook-dev/onlook/blob/82402817babd73d42ae4ad4e7f1184424c708bb6/package.json)及构建指南未给出独立无界面设计命令。

### repos.tsv 之外的存量 UI 候选

- 【一手来源】[Project Wallace CSS Analyzer](https://github.com/projectwallace/css-analyzer#readme) · [MIT](https://github.com/projectwallace/css-analyzer/blob/HEAD/license)，支持按需收集 CSS 指标。
- 【已实测】`node verify.mjs` 中调用 @projectwallace/css-analyzer 10.2.1 的 analyze + colors/font_sizes，得到 8 种颜色写法（white 与 #fff 分列），字号仅 10px。该版声明 Node ≥22.18。
- 【推断】仓库不能启动时可做只读盘点，没法推导继承样式或真实视觉权重。观察到颜色写法数与渲染结果不同，暂缓接入。
- 【一手来源】[Storybook](https://github.com/storybookjs/storybook#readme) · [MIT](https://github.com/storybookjs/storybook/blob/HEAD/LICENSE)，隔离组件及边界状态。[VisBug 原仓](https://github.com/GoogleChromeLabs/ProjectVisBug) · [Apache-2.0](https://github.com/GoogleChromeLabs/ProjectVisBug/blob/HEAD/LICENSE)，支持浏览器直接微调，GitHub 标为归档。
- 【推断】已有 Storybook 的项目直接传入本地 story 预览 URL，省去重建状态。VisBug 只参考点选及键盘微调交互。

## 3. 对 MVP 的具体主张

1. 【推断】先跑通一条用户选定 CLI。每次随机图探针，同模型同传图方式通过再生成，保存版本、输入摘要、原始响应、失败及耗时。新设计接需求和可选 DESIGN.md，输出独立静态稿。
2. 【推断】旧页面先有基线。截图由人圈定锁区并确认文字或整块裁片，首份 HTML 先验还原度。已有 DOM 固定状态后，程序为每条补丁记录 `{region, property, observed:[{node, from}], to}`。命中集、旧值不符或属性越界就拒绝，保持基线可回退。
3. 【推断】在隔离预览中禁脚本、远程素材和表单。对照独立验收清单逐区比可见文字、数字、顺序、选中态、裁切、素材和实际几何。把未覆盖项写成“待人审”。只给通过硬检查的方案盲评，允许全部放弃。
4. 【推断】导出单项变更、前后截屏及证据。已有 Web 代码只给可审阅补丁。Android 给出元素、属性、原值、目标及待验证状态，px 不直接当 dp/sp。由原应用截图和交互回归确认。

## 4. 质询与回应

### 回应 Cursor · 第一轮把有用的工具都算进了首批

【推断】采纳[反方意见](cursor.md)，撤回首批四项的建议。Dembrandt、DESIGN.md、axe-core 都无法直接回答“用户锁定的数字、入口和选中状态是否保留”。以下是六项的最终优先级。

| 优先级 | 工具 | 推断 · 取舍理由 |
|---|---|---|
| MVP 必接 | Playwright | 同视口渲染，读取节点、文本、状态和几何，供 GlowUI 逐项比较。 |
| MVP 必接 | pixelmatch | 给锁区生成局部差异图，让人看到 DOM 测量漏掉的变化，禁止用全图相似度判合格。 |
| 可选 | Impeccable | detect 提供视觉建议，polish 可经用户的 Agent 生成候选，验收独立执行。 |
| 可选 | axe-core | 报告可访问性回退，用于人审，不能替代业务核对。 |
| 可选 | Google DESIGN.md | 仅当用户已有规范或从零设计时校验令牌引用。 |
| 只参考 | Dembrandt | 需要运行页面和额外浏览器下载，本次提取还遗漏了关键灰字，MVP 不自动调用。 |

### 回应 Cursor · 可以接 polish，保留一个薄的 CLI 入口

- 【已实测】4.13.21 的 `npx impeccable polish --help` 输出 `Unknown command: "polish"`，`npx impeccable help` 却列出 `/polish`。[命令说明](https://github.com/pbakaus/impeccable#readme)和 [polish 指南](https://github.com/pbakaus/impeccable/blob/HEAD/skill/reference/polish.md)把它定义为由 Agent 执行的技能。detect 本身只做检查。
- 【推断】若用户选定的 CLI 支持并已加载该 skill，复制允许处理的 HTML 与素材到隔离目录，另存只读基线。限定本轮区域和属性，让 CLI 在副本做 polish，记录实际模型、skill 版本、提示和文件差异。无法确认技能执行时标为普通 CLI 候选，禁止自动换工具。
- 【推断】副本目录本身不能限制工具权限。限制写入范围，拒绝脚本、外链及范围外文件。整页修改先转成允许的属性差异，在原基线上重放并复测；无法等价重放就保留人工对照，禁止自动合入。仅比截图还会漏掉行为和状态变化。
- 【推断】接受复用设计能力。保留 CLI 入口的理由是从零设计、读图探针、失败记录和可复现输入都要有归属。只拿到前后文件也允许独立 check，未取得的生成信息标未知。

### 回应 Claude · 低频错误是否值得防

- 【一手来源】[Claude 实验表](claude.md)中整页组 9 次均未破坏文案结构。19 KB 重复卡片颜色组，补丁输出 344–353 token，整页 6942–6945，约省 95%。小页排版组补丁反而更慢。
- 【推断】我收回“识别业务错误是首要自研理由”。人为改坏样本只能测检查器会漏什么，不能估计模型改坏的频率。补丁更直接的收益是逐项采纳、撤销、大页输出节省和来源追溯。
- 【推断】仍保留廉价的文字、顺序、状态核对。金额或入口错一次就可能抵消许多次节省。低风险新设计不强加旧文案锁。按真实运行分别记录拦截、误报、人工耗时和漏检，再决定是否投入复杂 OCR 或跨页面语义匹配。

### 第二轮复现 · 直接调用现有检查器

【已实测】临时目录运行 `node check2.mjs`，只读导入 [check.ts](../../src/check.ts) 和 [measure.ts](../../src/measure.ts)，shasum 前缀分别为 `f25b06ae`、`4a85f367`。沿用实验 C 渲染环境和像素阈值。两页分别执行 `page.setContent(html)`、等待 fonts.ready、`await measure(page)`，再 `check(base, next)` 用默认参数。下表仅测这两个函数，未经过补丁白名单或完整 CLI。

【已实测】书架页含 `<p>剩余 12 天</p>`（10px、#ddd 白底）和 `<nav><a aria-current="page">借阅</a> <a>收藏</a></nav>`，`nav [aria-current]{color:blue}`。每行独立从其基线修改，像素数仅记录本次渲染。

| 已实测改动及复现方法 | check() | 差异像素 |
|---|---|---:|
| 正文 12→99 | text-missing、text-added 均 fail | 9 |
| 对调两个完整 a 节点 | text-order fail | 719 |
| #ddd→#444 | []，符合预期 | 146 |
| 仅把 aria-current 移到“收藏” | []，漏报 | 461 |
| 给 p 加 `clip-path:inset(0 95% 0 0)`，画面只剩“剩余” | []，漏报 | 28 |
| 两页都用 `剩余 <b></b> 天`，令 `p b::before` 的 content 从 "12" 变 "99" | []，两次都读成“剩余 天” | 7 |
| 32×32 内联 SVG 的 path d 从 `M2 2 L30 16 L2 30 Z` 换为等长的 `M30 2 L2 16 L30 30Z`，右箭头变左箭头 | []，漏报 | 338 |

【推断】优先按稳定节点比较 aria-current、aria-selected 和实际 checked 等状态。SVG 比内容摘要，当前只记 innerHTML 长度。伪元素内容及 clip-path 暂不能可靠测量时，若落在锁区且发生像素变化，转为待人审。不要把空 findings 显示为全部已核实。

### URL 质询与讨论记录

- 【已实测】第一轮保存后读到 [Claude 稿](claude.md)。对方提议本周完成 URL 注入，但列明未测真实 URL。我的质询是，遇到 CSP 拦截或选择器命中集变化，如何区分补丁没生效与页面变化，最低验收和降级条件是什么？
- 【推断】我建议注入前连续两次核对同一组节点、状态和计算值，已漂移就停止。注入后若节点稳定而计算值未达目标，标记未生效。状态不稳定则标记无法归因，仅留证据，转为静态基线或人工复核。URL 写入预览暂列实验。
- 【推断】读到对方的多命中案例后，我修改了第 3 节的补丁方案。单个 from 只适用于唯一节点。改为程序登记全部命中节点及各自计算值，逐个验收，同时检查继承影响。对方记录排版补丁最多位移 22px，支持保留独立几何检查。不能仅凭使用补丁就承诺更保真。
- 【一手来源】[Claude 第 4.1 节](claude.md)改为用哨兵和“基线两次、开、关”区分不稳定、未注入、被覆盖和已生效。我接受这个归因条件。仍建议在四种本地夹具跑通前把 URL 列作实验，跑通后仅对已生效且能复原的当前视口和状态出结论。
- 【推断】回应 Claude 第 4.4 节。静态副本要先和**稳定的在线原页**比。同浏览器、视口、DPR、滚动位置和数据状态，脚本与外网禁用后再渲染两次。两次自洽只能证明可重复，还要逐项核对原页。

| 项目 | 推断 · 静态还原最低验收 |
|---|---|
| 字体 | 两侧等待 fonts.ready，核对实际使用的字形字体、字重、折行与文字框，字体回退或无法确认时不自动通过。 |
| 外链 CSS | 只保留获准本地化的样式和资源。离线无缺失请求，锁区计算样式、伪元素、可见性和几何与原页一致。 |
| 懒加载图片 | 在目标视口等待原图解码，逐张核对素材摘要、固有尺寸、裁切及锁区像素，空占位或未加载不算还原。 |
| 选中态 | 将当前值冻结进 HTML，逐项比对 checked、selected、aria-current、aria-selected 及视觉高亮；只有高亮而无可读状态时需人确认。 |

【推断】任一项失败或原页没有稳定基线，停在截图证据和清单，不发微调合格结论。若人另行接受重建稿，给它新基线编号，不能宣称与原 URL 等价。以上还原条件尚未在真实动态网站验证。

【已实测】首轮直发遭拒，未重试。第二轮经协调者转交并阅读两方更新稿后在此回答。快照 context_id 为 `8930e98e55d4f4c609f14016c0afc5ead271e3e52c5f2f92f1b7e57798b313a8`。

```text
error: dispatch_inactive: Dispatch ctx_f829a3875f85 is completed; its worker will never read that mailbox. To give this worker more work: orca orchestration send --to dispatch:ctx_f829a3875f85 --subject '...' --body '...'. Only --type status, dispatch or handoff continues a worker; status is the default. Orchestration mutation request ID: ada52ef6-f14f-459a-8575-70bbf1da9686.
```

## 5. 未验证项

- 【未验证】没有通过真实 Agent 运行 polish 或测量它的改坏率。第二轮四项漏报只针对当时版本的 measure + check，无法推断完整流程是否会放行。

- 【已实测范围】只在本机自制页面及合成截图上跑过这些检查。未测业务案例图、账户 CLI 生成、读图探针、真实网站动态状态、Android 迁移或工程源码回写。
- 【未验证】OpenDesign 和 Onlook 仅查源码与启动前提，未完整构建、运行 daemon 或桌面。Storybook 与 VisBug 未安装。未测 Node 22 各小版本、不同浏览器、跨机器像素稳定性、盲评偏好。
- 【未验证】上述许可证为所查仓库或指定子目录的声明，尚未逐项审查传递依赖和分发素材。
