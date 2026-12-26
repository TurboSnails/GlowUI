来自 [wandb/openui](https://github.com/wandb/openui/tree/42d7ab4ab6650433486dfb12eb3783c393a3e475)，Apache-2.0，许可见 LICENSE。

- `openai.ts`、`markdown.ts`：上游 `frontend/src/api/openai.ts` 和 `frontend/src/lib/markdown.ts` 原文，未修改。
- `html.js`：只取上游 `escapeHTML` 并去掉类型标注。

GlowUI 只运行这两个前端模块，把 `openai` 导入换成本机 CLI 适配器。完整的 OpenUI 服务没有启动。
