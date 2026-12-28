# 订单调序后，哪张凭证指错了？

[课程订单页](../test/fixtures/course-bookings.html)有两行。陶泥捏塑预约 1 人，植物拓印预约 2 人。每行都有一个“下载凭证”链接、人数输入框和取消按钮。只有订单行有稳定的 `data-testid`。

初版删掉了陶泥课取消按钮的读屏名称。第二版把陶泥课移到第二行。人数、下载地址和取消按钮全都跟着订单移动。展开 **仍检出**，可以看到缺名问题从第 1 个按钮移到了第 2 个。文字、表单和链接顺序的变化单独列出，方便核对阅读与键盘顺序。

![第二版的复查结果显示顺序变化和从第一行移到第二行的缺名按钮](course-bookings-delta.png)

第三版改错了陶泥课的下载地址，两行现在都指向植物课的凭证。第二版和第三版的截图完全一样。复查第三版时，**本次新增** 里只有“链接变化（第 2 个链接）”。展开详情，点“查看位置”，就能看到第二行框出的下载入口。人数默认遮盖。

![手机端标出第二行陶泥捏塑的下载凭证，两个输入框均已遮盖](course-bookings-link.png)

[按改后顺序查看 Tab 路径](keyboard.md#换行后找回丢失的取消按钮)，可以查出哪一行的取消按钮无法再按 Tab 到达。如果只用 CSS 调换两行，可以[逐步检查从下方订单跳回上方的焦点](keyboard.md#订单换了位置按键顺序没变)。

## 在仓库里复现

在仓库根目录逐条运行。命令只在新建的临时目录里生成文件。示例跳过键盘走查，三次预期退出码依次为 3、2、2。第二次仍有文字顺序变化，第三次又增加了错误链接。

```sh
dir=$(mktemp -d)
sample=test/fixtures/course-bookings.html
sed 's/ aria-label="取消陶泥捏塑"//' "$sample" > "$dir/first.html"
awk '/<li data-testid="booking-clay"/ {hold=1}
     hold {row=row $0 ORS; if (/<\/li>/) hold=0; next}
     /<\/ul>/ {printf "%s",row}
     {print}' "$dir/first.html" > "$dir/moved.html"
sed 's@/ticket/clay.pdf@/ticket/print.pdf@' "$dir/moved.html" > "$dir/wrong.html"
node src/cli.ts check "$sample" "$dir/first.html" --size 390x844 --tabs 0 --json > "$dir/first.json"
node src/cli.ts check "$sample" "$dir/moved.html" --against "$dir/first.json" --json --visual "$dir/moved-report.html" > "$dir/moved.json"
node src/cli.ts check "$sample" "$dir/wrong.html" --against "$dir/moved.json" --json --visual "$dir/wrong-report.html" > "$dir/wrong.json"
```

用浏览器打开 `$dir/moved-report.html` 和 `$dir/wrong-report.html`。也可以在单页工具里选相同的原稿和 `first.html`，勾选“显示带图对照和变化区域”，选 390×844。首次比较后，按顺序选择 `moved.html`、`wrong.html` 并[复查上次的尺寸](comparison-recheck.md)。每次都保留最初的改前文件。

## 行内操作怎样对应

- 优先使用控件自己在页面中唯一的稳定标识。行标识采用[相同的唯一性规则](reordered-controls.md#怎么对应控件)。行可以是 `li`、`tr`、`article`，也可以是角色为 `listitem`、`row`、`article` 的元素。
- 若每行都使用 `data-testid="download"`，它可以在不同的行里重复，但在同一行里必须唯一。隐藏副本也会参与计数。两行调序，同时把下载按钮从行首移到行尾时，可以用行和操作两者的标识共同辨认。
- 控件没有自己的标识时，比较它在最近一行内的相对结构，包括同类兄弟元素的数量和顺序。链接在两版中均有唯一的直接文字时，文字比行内位置更优先。匹配时不使用待检查的下载地址、表单值和字段名。
- 嵌套列表只看最近的行。行标识缺失或重复时，仍会使用其他可用线索，不能据此断定两个控件一定属于同一笔订单。同行的同形按钮也互换位置时，请给每个不同的操作加上行内唯一的测试标识。
- 临时匹配用的行标识不加入复查记录。完整截图里仍可能出现订单信息，分享前请检查。

## 设计参考

[Playwright 的相对定位](https://playwright.dev/docs/locators#filter-by-childdescendant)和 [Testing Library 的 within](https://testing-library.com/docs/dom-testing-library/api-within/)都支持把查找限制在某个元素内部。[Similo 论文](https://arxiv.org/abs/2208.00677)研究了页面变化后用多种线索重新找到元素的问题。这里用稳定行标识缩小范围，再核对每个操作。
