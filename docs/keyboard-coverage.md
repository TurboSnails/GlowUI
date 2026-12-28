# 长表单末尾的提交按钮还能按 Tab 到达吗？

[团体报名表](../test/fixtures/group-registration.html)有 26 个姓名框。“提交名单”一直贴在屏幕底部，键盘却要走到第 27 步才能到达。给按钮加上 `tabindex="-1"`，两张截图仍然相同，默认检查的前 24 步也完全一样。

## 在单页工具里复查

1. 在仓库根目录运行下方命令生成 `cut.html`。选择“比较两个文件”，用报名表原稿和 `cut.html` 比较，选择 390×844 并勾选“显示带图对照和变化区域”。
2. 查看“Tab 入口设置变化”。这里能指出按钮的设置变了。实际按键还没走到按钮，所以没有标注步数。

   ![改后位置标出提交名单，按钮背后的姓名框已遮盖](keyboard-submit.png)

3. 点“提高到 100 个焦点并重查”。所有选中的尺寸和配色都会重新比较。完成后更新复查记录，失败或取消时仍可查看上次结果。

   ![改前和改后均达到 24 个焦点的上限，可以直接重查](keyboard-limit.png)

4. 展开“Tab 路径”。现在改前有 27 步，改后只有 26 步。“移出 Tab 路径”指向原来的第 27 步。移除按钮上的负 `tabindex`，再用相同范围复查，两边都应能到达“提交名单”。

按[旧记录复查](comparison-recheck.md)会保持记录里的检查上限。想扩大范围时，直接用两份文件开始新的比较，命令行也请去掉 `--against`。

## 从命令行复现

```sh
dir=$(mktemp -d)
sample=test/fixtures/group-registration.html
sed 's/<button /<button tabindex="-1" /' "$sample" > "$dir/cut.html"
node src/cli.ts check "$sample" "$dir/cut.html" --size 390x844 \
  --visual "$dir/sample.html" --markdown "$dir/sample.md"
node src/cli.ts check "$sample" "$dir/cut.html" --size 390x844 \
  --tabs 100 --visual "$dir/full.html" --json > "$dir/check.json"
```

两次命令都返回 3，表示需人工确认。第一次报告设置变化（`tab-excluded`），第二次由实际路径确认按钮消失（`tab-removed`）。仅仅达到上限不会改变退出码。`--tabs 0` 会跳过这两项检查。

模拟修复并按第二次的记录复查。

```sh
sed 's/ tabindex="-1"//' "$dir/cut.html" > "$dir/fixed.html"
node src/cli.ts check "$sample" "$dir/fixed.html" --against "$dir/check.json"
```

这次命令返回 0，沿用 100 个焦点的上限。两边的第 27 步都能到达提交按钮，原来的“移出 Tab 路径”会列在“本次未检出”中。

## 如何读取检查范围

使用 `--json`，可在路径未走完时读取 `keyboard.coverage`。`before` 和 `after` 分别说明哪一边达到上限（`limit`）、已有初始焦点（`initial`）或重复到达同一位置（`repeated`）。走完的一边省略该字段，两边都走完时省略整个 `coverage`。`canExtend` 表示是否能通过提高上限继续检查，`note` 给出原因和建议。

## 还需要手动检查什么

[NavA11y 预印本](https://arxiv.org/html/2611.41283v2#S3.SS1)讨论了按键路径被截断时的判断限制。GlowUI 记录实际停止原因。走到 100 个焦点仍未结束时，请在原页面用 Tab 和 Shift+Tab 检查剩余入口。

根据 [HTML 的 tabindex 规则](https://html.spec.whatwg.org/multipage/interaction.html#the-tabindex-attribute)，负值通常会让元素退出顺序导航，它仍可能通过脚本获得焦点。[inert 区域](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Global_attributes/inert)内的普通控件也无法获得焦点。路径不完整时，GlowUI 只对能配对、类型相同的可见入口补充这两种设置变化的提醒。

[工具栏等复合控件](https://www.w3.org/WAI/ARIA/apg/practices/keyboard-interface/)可能只保留一个 Tab 入口，内部用方向键移动。这里跳过常见的这类结构和单选按钮。请在实际应用中验证方向键、焦点恢复和等效提交操作。
