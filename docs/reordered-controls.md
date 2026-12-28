# 收件人移到第二位，只读问题还在吗？

预约送货页原来先填收件人，再选送货时段。初版误把收件人设为只读。修订版又把时段选择框移到最上面。这时第 1 个控件已经换了，收件人仍然无法编辑。

![两个尺寸都检出收件人从第 1 个移到第 2 个，顺序变化单独列在本次新增中](reordered-controls.png)

在“仍检出”一栏能看到“第 2 个表单控件，上次第 1 个”。在单页工具点尺寸，找到“变为只读”，点“查看位置”，会标出修订版里的收件人输入框。若只想核对位置，保留表单遮盖即可。

## 自己试一下

在仓库根目录逐条运行。第一步给[预约送货页](../test/fixtures/delivery-form.html)的收件人加上只读属性。第二步把收件人的标签和输入框一起移到时段选项后面。两次检查预期都返回 2。

```sh
dir=$(mktemp -d)
sample=test/fixtures/delivery-form.html
sed 's/<input id="name"/<input readonly id="name"/' "$sample" > "$dir/first.html"
awk '/<label for="name">/ { label=$0; next }
     /<input readonly/ { field=$0; next }
     { print }
     /<\/select>/ { print label; print field }' "$dir/first.html" > "$dir/second.html"
node src/cli.ts check "$sample" "$dir/first.html" --size 390x844,820x1180 --tabs 0 --json > "$dir/first.json"
node src/cli.ts check "$sample" "$dir/second.html" --against "$dir/first.json" --visual "$dir/form.html" --json > "$dir/second.json"
```

打开 `$dir/form.html`。两个尺寸分别有一条文字顺序变化和一条表单控件顺序变化，所以“本次新增”为 4。两个尺寸都仍有收件人只读问题，所以“仍检出”为 2。要查看前后位置，读 `second.json` 中 `delta.kept` 的 `previousOrdinals` 和 `ordinals`。两者按下标对应，只有序号改变时才补上旧序号。

## 怎么对应控件

每次都用同一份改前 HTML。GlowUI 在单次比较中寻找对应元素，把问题归到改前页面的结构位置，当前截图和序号始终来自当前版本。已移除的链接会标到改前截图上。

| 页面里能找到的线索 | 处理方式 |
| --- | --- |
| 两版都存在且各自唯一的 `data-testid` 或稳定 `id` | 优先对应到相同标识。隐藏副本也参与唯一性检查。 |
| ID 和测试标识分别指向不同控件 | 放弃冲突的标识配对。链接和输入字段会提示人工确认。 |
| 只有所在的行有稳定标识 | 在[同一订单行](course-bookings.md)内，按行内唯一的测试标识或相对结构区分操作。 |
| 缺少标识的链接 | 优先用两版中都只出现一次的直接文字，再看行内位置。其余结合顺序、标签和内容配对。 |
| 剩余输入字段数量一致 | 按剩余字段顺序比较。总数不一致时报告数量变化，只继续核对能明确对应的字段。 |
| 控件已对应，顺序变化 | 单独提示检查阅读、填写和键盘顺序。继续核对实际目标、内容、状态和提交设置。 |

配对不使用正在核对的链接地址、输入值或提交名称。复查记录只存位置摘要和可用的序号，不保存测试标识原文。完整报告和截图仍可能包含其他页面内容。

## 修好一个座位又移动了它

[选座页](../test/fixtures/theatre-seats.html)上有 30 个按钮。初版把所有座位的读屏名称删掉了。修订版恢复 A1 的名称，却把它从第一位移到了末尾。只看位置会以为原来的最后一个座位 F5 已经修好。

![复查报告显示上次第 1 个按钮本次未检出，原先第 2 至 30 个按钮的缺名问题仍在，文字顺序变化单列](seat-recheck.png)

| 复查分组 | 实际发生的事 |
| --- | --- |
| 本次未检出 | 上次第 1 个按钮 A1 已有名称 |
| 仍检出 | 上次第 2 至 30 个按钮仍缺名称，现在排在第 1 至 29 位 |
| 本次新增 | 页面上的文字顺序改变，仍需核对 |

在“仍检出”里打开最后一处，框住的是修订版的第 29 个按钮 F5。A1 在它右边。下载的 JSON 中，`delta.kept` 里同一下标的 `ordinals` 和 `previousOrdinals` 分别记录本次和上次的位置。前后都连续递增时，报告把序号合并成范围，JSON 保留每一处。

在仓库根目录逐条执行下面的命令。第一步给原稿里的按钮加上唯一测试标识。首次检查返回 3，复查从带记录的 HTML 读取上次结果，因文字顺序变化返回 2。最后打开 `$dir/review.html`。

```sh
dir=$(mktemp -d)
sample=test/fixtures/theatre-seats.html
sed -E 's/<button (.*)>([A-F][1-5])<\/span>/<button data-testid="seat-\2" \1>\2<\/span>/' "$sample" > "$dir/base.html"
sed -E 's/ aria-label="第[^"]+"//g' "$dir/base.html" > "$dir/unnamed.html"
awk '/>A1<\/span>/ {first=$0;next} /<\/section>/ {print first} {print}' "$dir/base.html" > "$dir/moved.html"
sed -E '/>A1<\/span>/!s/ aria-label="第[^"]+"//g' "$dir/moved.html" > "$dir/repaired.html"
node src/cli.ts check "$dir/base.html" "$dir/unnamed.html" --size 390x844 --tabs 0 --json --visual "$dir/before.html" --embed-recheck > "$dir/before.json"
node src/cli.ts check "$dir/base.html" "$dir/repaired.html" --against "$dir/before.html" --visual "$dir/review.html" --json > "$dir/review.json"
```

比较两个 HTML 文件时，主文档中带有唯一 `data-testid` 或稳定 ID 的元素可以按标识对应。标识重复、互相冲突或找不到对应关系时，比较沿用 axe 的目标信息，复查主要依赖结构位置，调序后可能误判。对于[只有订单行有标识的页面](course-bookings.md)，还可以在同一行内匹配操作。旧记录缺少按钮序号时仍可复查，报告不会猜测上次的序号。

`buttonOrdinal` 按主文档中所有原生 `button` 的 DOM 顺序从 1 计数，包括隐藏和禁用的按钮。它和截图窗口里的示例序号、键盘焦点顺序可能不同。子框架和影子树中的按钮没有这个主文档序号。

## 哪些情况需要人工看

- ID 只接受由英文字母组成、可用连字符或下划线分隔、总长度至少为 2 的名称。带数字的 ID 会被跳过。项目已有稳定测试标识时可以沿用，例如 `data-testid="recipient-1"`。
- 同一标识被复用到另一个业务对象、只有图标或嵌套文字的链接、重复文案和没有标识的同形字段，都可能匹配不准。重新设计列表时，请核对每个入口是否仍指向正确的业务对象。
- 两次都在同一控件上触发同一规则，只说明这项检查仍有发现。要了解具体变化，请打开当前详情。若上一份记录由仅按结构位置匹配的早期版本生成，建议用同一版本重新检查两次。
- 例子用 `--tabs 0` 隔离顺序问题。验收前去掉这个选项，两轮都重新检查[键盘路径](keyboard.md)。

## 设计参考

[跨版本追踪静态告警的研究](https://arxiv.org/abs/2103.13548)分析了告警匹配的误差。[Playwright 的无障碍测试建议](https://playwright.dev/docs/accessibility-testing#using-snapshots-to-allow-specific-known-issues)强调只保留识别问题需要的信息。这里在比较期间用唯一标识建立对应关系，复查记录只保存原结构位置的摘要和可用序号。报告沿用 [axe 的 ancestry 路径](https://github.com/dequelabs/axe-core/blob/develop/doc/API.md)，以便直接找到当前元素。

[Playwright 的定位建议](https://playwright.dev/docs/locators)介绍了测试标识和文档顺序定位的取舍。[MDN 的 ID 说明](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Global_attributes/id)强调标识在整份文档中唯一。[Similo 论文](https://arxiv.org/abs/2208.00677)研究了页面演进后如何使用多种线索重新找到元素。GlowUI 采用可逐项核对的标识和文字规则，证据冲突时保留人工确认提示。
