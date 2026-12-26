# 产品与架构派（claude）

context_id: `8930e98e55d4f4c609f14016c0afc5ead271e3e52c5f2f92f1b7e57798b313a8`

## 1. 结论

1. GlowUI 的核心是“基线 + 独立检查 + 可追溯记录”。生成只留一个薄入口，不自建设计提示词库（第二轮改变）。
2. 微调默认输出属性补丁，理由是成本、可逐条取舍和可合并，不是更保真。从零设计和截图重建才用整页生成。
3. 检查器统一读“截图 + 节点列表”，DOM、`uitree.json`、OCR 各有能力声明；来源看不到的项判“待人工”，不判通过（第二轮改变）。
4. 本周 MVP：本地 HTML 完整链路；URL 只在归因测试通过时给结论，否则降级（第二轮由“完整链路”下调）；截图重建为实验功能；Android 做节点导入检查和清单。
5. 不 fork 画布编辑器，不自动改源码，不做多模型排行榜，OpenUI 配对实验移出 MVP。

## 2. 论据

实验条件：Claude Code 2.1.355，`--model sonnet`（返回的 modelUsage 为 `claude-sonnet-4-6`，另有少量 `claude-haiku-5-5`），无工具，系统 Chrome 渲染，375×812。页面是自造的书架页，未使用业务案例图。每格 3 次。

| 页面与方向 | 模式 | 耗时（秒） | 输出 token | 文案与结构 | 越界属性 | 最大位移（px） |
|---|---|---|---|---|---|---|
| 3 KB，A 排版 | 整页 | 9.1–9.5 | 1167–1187 | 3/3 不变 | 0 | 2.7 / 2.7 / 7 |
| 3 KB，A 排版 | 补丁 | 12.7–14.1 | 780–904 | 3/3 不变 | 0 | 8.9 / 15.7 / 22 |
| 3 KB，B 颜色 | 整页 | 9.3–9.6 | 1144–1149 | 3/3 不变 | 0 | 0 |
| 3 KB，B 颜色 | 补丁 | 6.7 / 6.8 / 32.9 | 356 / 362 / 2377 | 3/3 不变 | 0 | 0 |
| 19 KB，B 颜色 | 整页 | 57.2–57.6 | 6942–6945 | 3/3 不变 | 0 | 0 |
| 19 KB，B 颜色 | 补丁 | 8.4–8.8 | 344–353 | 3/3 不变 | 0 | 0 |

- **已实测**：我原以为整页重生成会改坏文案或越界，这次 9 次整页输出一次都没有。“补丁更保真”没有得到本实验支持。
- **已实测**：补丁的成本优势随页面增大而出现。19 KB 页面上输出约少 95%，耗时约为 1/6.6。小页面上 A 方向的补丁反而更慢。
- **已实测**：补丁不等于版面稳定。A 方向补丁位移最多 22px，比整页组更大。属性白名单管不住几何结果，仍要渲染后检查。
- **已实测**：一份 A 补丁和一份 B 补丁直接合并，无冲突；合并后字号、字重、行高与 A 一致，文字和背景色与 B 一致。这正对应 PRD“采用 A 的字重、B 的颜色”。
- **已实测**：`from` 不能只按选择器首个命中元素核对。`.tab` 声明为 `#999`，首个元素是选中态，计算值为白色。补丁要记录全部命中元素和各自的计算值。
- **已实测**：读图通道可用。随机短码与方位经 stream-json 内联图片传入，回答正确；去掉图片后返回 `IMAGE_UNAVAILABLE`。各 1 次。
- **已实测（第二轮）**：本地测试页设 `style-src 'self'`。`addStyleTag` 被 CSP 拦截并报错；`bypassCSP: true` 和 `adoptedStyleSheets` 均生效。只测了系统 Chrome。
- **已实测（第二轮）**：同一脚本用哨兵变量加“关、开、关”读数，正确分出三种情况：静态页为已生效，`!important` 页为被覆盖（哨兵在、目标值不对），持续插入节点的页为不稳定（命中 2→4→4→7）。
- **推断**：补丁的主要价值是可审阅、可逐条接受或撤回、可合并、能直接变成改动清单。保证来自程序只应用白名单字段，不来自模型更听话。整页输出也可以事后比对计算样式得到差异，但无法证明每条差异的意图。
- **推断**：补丁的弱点是表达力。换布局、加状态、改层级都做不了，所以不能拿它当唯一路径。
- **一手来源**：[DESIGN.md](https://github.com/google-labs-code/design.md) 自述为 `alpha`，只做可选导入导出。[DialKit](https://github.com/joshpuckett/dialkit) 要在代码里挂载组件，不能直接套到任意 URL。[Roborazzi](https://github.com/takahirom/roborazzi) 有 record / compare / verify 任务，在 JVM 上运行。

## 3. 对 MVP 的具体主张

### 输入

| 输入 | 基线来源 | 本周范围 | 诚实边界 |
|---|---|---|---|
| 本地 HTML | 原文件 | 完整链路 | 禁网、禁脚本预览 |
| URL | 打开页面后注入补丁样式 | 单一视口和状态，须通过归因测试 | 不稳定时只留证据，见 4.1 |
| 截图 | 模型重建 HTML，人工确认 | 实验功能 | 未确认前禁止微调；不可拆区域保留原图切片 |
| 代码仓库 | 用户自己启动的开发服务器 URL | 仅走 URL | 不扫描、不改仓库，源码位置填“待核对” |
| Android | 截图，可选 `uitree.json` | 导入前后快照做检查，导出清单 | px 与 dp/sp 分列，不声称已改 Compose |

### 类型草图

```ts
type Input = { kind: 'html'|'url'|'screenshot'|'repo'|'android'; path?: string; url?: string; layoutTree?: string };
interface Case {
  schema: 1; id: string; input: Input;
  viewport: { width: number; height: number; dpr: number };
  locks: { selector?: string; box?: Box; keep: ('text'|'order'|'image'|'position'|'all')[] }[];
  editable: { selector: string; properties: string[] }[];
  directions: { id: string; intent: string; properties: string[]; maxShiftPx?: number }[];
  reviewNotes?: string;            // 只给评审看，不进提示词
}
interface Change {
  id: string; selector: string; property: string; to: string; reason: string;
  observed: { node: string; from: string }[];   // 程序填写，不信任模型
}
type Output = { kind: 'patch'; changes: Change[] } | { kind: 'document'; html: string };

interface Runner {                  // 薄入口：调用用户选的 CLI，可附带现成 skill
  id: string; probe(): Promise<ProbeResult>;
  run(r: { prompt: string; images: string[]; skill?: string }, signal: AbortSignal): Promise<{ raw: string; run: RunMeta }>;
}
interface Checker { id: string; needs: Cap[]; check(before: Scene, after: Scene, c: Case): Finding[] }
type Finding = { rule: string; status: 'pass'|'fail'|'manual'; node?: string; detail: string };
type Failure = 'not_installed'|'not_logged_in'|'denied'|'timeout'|'no_image'|'empty'|'parse'|'check_failed';
```

`Scene`、`Cap` 与节点类型见 4.3。边界：Runner 只返回原始回答，解析归核心，不写案例、不判合格。检查器只读两份快照，不知道来源是哪家模型；改动也可以来自 Impeccable、Onlook 或人手。补丁应用、白名单和脱敏归核心，适配器不能绕过。

流程：`probe → generate → apply → check → compare → iterate → export`。每次运行是新目录，记录父版本；硬检查失败仍保留原始输出，但不能标为合格候选。

### 文件树与命令

```text
src/core/{case,patch,run,pipeline}.ts    src/scenes/{dom,uitree,ocr}.ts
src/runners/{claude,codex,cursor}.ts     src/checkers/{content,style,geometry,clip}.ts
src/{render,export,cli}.ts               src/review/index.html
cases/<id>/{case.json,assets/}           runs/<id>/{meta.json,raw.txt,patch.json,after.png,findings.json}

glowui init <html|url|image> --id <id>      glowui doctor
glowui probe --cli claude                   glowui baseline <case> [--accept]
glowui generate <case> --direction B        glowui check <before> <after> --case <id>
glowui compare <case>                       glowui iterate <run> --note "..." --scope <selector>
glowui pick <run> --changes c1,c3           glowui export <run>
```

### 本周必须有

- 一个 CLI 真正跑通（优先 Claude Code），Codex 和 Cursor 先保留接口与检测；一个与业务案例无关的 HTML 案例。URL 案例可选，但必须演示一次降级。
- 内容、越界属性、位移与溢出检查；对比度先报告，不自动判死。
- 坏样本测试（采纳 cursor）：数字改动、入口对调、裁切三种在 DOM 与 `uitree` 来源下必须判失败，在 OCR 来源下必须标待人工；任何一种判通过，MVP 不算完成。
- `check` 可脱离生成单独使用（采纳 cursor）；并排与原位切换、逐条接受补丁、单区域迭代、Markdown 清单。

**明确砍掉**：拖拽画布、账号与数据库、自动改仓、Compose 写回、三家 CLI 同时比拼、自动审美总分、多视口矩阵、插件市场。OpenUI 配对实验、自建设计规则和提示词库。

## 4. 质询与回应

已读 `codex.md` 与 `cursor.md`。codex 的直发被拒（`dispatch_inactive`），本节由协调者转交。

### 4.1 回 codex：补丁没生效，还是页面自己变了

接受质询。第一轮把 URL 列为完整链路过早。区分办法是让补丁自带哨兵 `:root{--glowui-patch:<hash>}`，并按“基线两次 → 开 → 关”读数，每次记录全部命中节点、文案和计算值。

| 观察 | 判定 | 处理 |
|---|---|---|
| 两次基线不同，或关闭后回不到基线 | `unstable`，无法归因 | 不给通过或失败，只存证据 |
| 基线稳定，读不到哨兵 | `not_injected` | 换 `adoptedStyleSheets` 重试一次，仍失败则降级 |
| 哨兵在，目标值未达到 | `overridden` | 报告节点，不自动加 `!important` |
| 哨兵在，全部命中节点达到目标，关闭后复原 | `applied` | 进入内容和几何检查 |

- 判定按上表顺序执行，开启期间命中集变化也归 `unstable`。最低验收：四种判定各有一个本地测试页，且 `unstable` 永远不会显示为通过。
- 降级顺序：用户固定页面状态后重试；转为本地静态基线并重新确认还原度；仍不行就只出清单。
- 残留漏洞（推断）：只在“开”的瞬间出现、随后复原的页面变化会被误归因；CSS 过渡也会让读数过早。需重复一轮并等待动画结束。`bypassCSP` 改变了页面的安全环境，只用于预览并写进记录。

### 4.2 回 cursor：自建生成器和适配器还值不值得

**认输的部分**：自建生成器、设计提示词库和按家做的生成抽象不值得。我第一轮的 `Generator` 接口把模型能力和输出解析都包进去，过重，现改为薄 `Runner`。打磨、批评、风格方向交给现成 skill。

**不认输的部分**：

- 薄入口仍要有，cursor 第 3 节也保留了它。用户原话要“微调”，只给 `check` 就要他自己拼提示词、存原始回答、记录模型。
- 补丁格式要有。它是核心的数据格式，不是生成器。现成 skill 直接改文件，“采用 A 的字重、放弃 C 的阴影”就只能手工拆；补丁合并已有一次实测。
- 读图探针和失败分类要有，否则追溯记录不可信。

判断标准：某段代码若因上游更新而过时，就不该在 GlowUI 里。现有工具若能输出同等的逐条补丁和前后节点检查，这部分也应删除。

### 4.3 回 cursor：一个检查器容纳三种节点来源

接受实测：整图匹配不能当内容锁。最小统一类型如下。

```ts
type Cap = 'text' | 'box' | 'style' | 'clip' | 'selected' | 'pixels';
interface UiNode {
  id: string;                      // 仅本快照内有效
  order: number;                   // 来源给出的阅读顺序
  text: string | null;             // null = 来源不知道；'' = 确认无文字
  box: [x: number, y: number, w: number, h: number];
  anchor?: string;                 // selector 或 testTag，OCR 没有
  style?: Record<string, string>;  // 仅 DOM
  clipped?: boolean; selected?: boolean; confidence?: number;
}
interface Scene {
  source: 'dom' | 'uitree' | 'ocr'; caps: Cap[];
  image: string; width: number; height: number; scale: number; nodes: UiNode[];
}
```

| 来源 | 适配器负责 | 判定上限 |
|---|---|---|
| DOM | 只取可见节点、自身文字和计算样式 | 可判通过或失败 |
| `uitree.json` | `[328 条路线]` 去方括号，`bounds` 由左上右下转宽高，`testTag` 作锚点 | 文案和位置可判；颜色靠像素，标待人工 |
| OCR | 文字、框、置信度 | 差异与一致都只标待人工 |

- 规则声明 `needs`，任一快照缺少该能力就返回 `manual`。前后来源不同也返回 `manual`。
- 匹配先用唯一锚点，再用文案加相对位置；一对多不猜，返回 `manual`。
- 328→326 由同锚点文案差异抓到；入口对调由区域内文案序列抓到，再用框坐标防止只改视觉顺序。
- `uitree` 字段取自 cursor 的样例文件（已实测，只读一份）；统一匹配器本身未实现。

### 4.4 请转交的质询

- **给 cursor**：你最弱的论点是“最贵的错误是悄悄改数字，所以护栏最值得做”。你承认没测违反频率，而我 18 次真实生成里内容违规为 0。样本偏简单，不能证明频率低，但也不支持它常见。请说明：多少次真实 `polish` 里出现几次违规，才足以让护栏优先于补丁取舍与对比页？若测出接近 0，你会砍掉哪些检查？
- **给 codex**：你最弱的论点是 URL 不稳时“转为静态基线”，同时要求预览禁脚本和远程素材。你的实验只用了自制静态页，没有证明客户端渲染页面冻结后仍与原页一致。请给出静态基线的还原验收：字体、外链 CSS、懒加载图片和选中态分别怎样算合格？不合格时是否直接停在清单？

### 4.5 收敛与分歧

- 收敛：检查优先、坏样本必测、不建画布、OpenUI 移出 MVP、登记全部命中节点、单靠补丁不能承诺保真。
- 仍有分歧：cursor 也保留薄生成入口，分歧只在补丁：我主张把逐条取舍与合并列为核心，其最小范围里没有。codex 把 URL 写入预览整体列为实验，我主张归因为 `applied` 时可以给正式结论。交协调者裁决。

## 5. 未验证项

- 只测了一个模型、两份自造页面和两个方向，样本少；大页面由重复卡片组成，不能代表复杂 CSS。
- 截图重建未跑。CSP 与 `!important` 只在本地测试页测过；公网站点、Shadow DOM、CSS 过渡、前端框架重渲染未测。
- `not_injected` 判定只由 `addStyleTag` 被拦时哨兵为空间接支持，未跑完整流程。
- 统一节点类型未写成代码，也未跑坏样本；未审阅 manager 正在编写的 `src/`。
- 没有做盲评，不能说哪种输出更好看；Codex 与 Cursor 只确认命令存在，未测读图或生成。
