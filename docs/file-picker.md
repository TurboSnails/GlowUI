# 选择照片时只能选一张

[退货登记示例](../test/fixtures/return-proof.html)写着“可同时选择多张”。若改版时删除了文件框上的 `multiple`，选择器就会变成单选。入口看起来完全一样，Tab 也仍然能到达。

在单页工具里比较两份 HTML，勾选“显示带图对照和变化区域”，点“查看位置”。报告会框出用户实际点击的“选择照片”标签。下面这次改动还把文件类型筛选从图片改成了 PDF。

![窄屏离线报告显示多选变单选，框出选择照片标签，并提示复查文件类型](file-picker.png)

## 复现两种故障

在仓库根目录运行。两条检查命令分别返回 2，生成独立的离线报告。

```sh
dir="$(mktemp -d)"
sample=test/fixtures/return-proof.html
sed 's/accept="image\/\*" multiple/accept="application\/pdf"/' "$sample" > "$dir/one.html"
sed 's/for="proof"/for="missing"/' "$sample" > "$dir/broken.html"
node src/cli.ts check "$sample" "$dir/one.html" --size 390x844 --visual "$dir/compare.html" --json > "$dir/one.json"
node src/cli.ts check "$sample" "$dir/broken.html" --size 390x844 --visual "$dir/lost.html" --json > "$dir/broken.json"
```

- `compare.html` 的两张截图相差 0 像素，两个 Tab 步骤均无新增问题。要恢复多选，在文件框上加回 `multiple`。要恢复原来的选择范围，检查 `accept`。
- `lost.html` 里的标签仍在，但 `for` 找不到对应的文件框。把它改回与文件框的 `id` 一致。若标签已经移除，报告会提供改前位置。

用 [Tab 检查](keyboard.md)还能发现焦点环消失。下面的命令只移除焦点轮廓，返回 3。用户仍能按 Tab 到达文件框，但看不到当前的焦点位置。

```sh
sed 's/outline:3px solid #185440/outline:none/' "$sample" > "$dir/nofocus.html"
node src/cli.ts check "$sample" "$dir/nofocus.html" --size 390x844
```

## 怎样判断是否需要修复

| 提示 | 核对方式 |
| --- | --- |
| `field-upload` 上传入口变化 | 检查标签关联、启用状态、表单、单选与多选，以及 `webkitdirectory` 是否把选择对象改成了文件夹。检查可见的文件框及可见标签关联的隐藏文件框。 |
| `field-accept` 文件类型筛选变化 | 在目标设备确认测试文件能否出现在选择器里。扩展名和 MIME 类型使用不区分 ASCII 大小写的集合比较，忽略重复项、顺序与首尾空白。扩展名与 MIME 类型的对应关系由设备决定。 |
| `field-capture` 拍摄偏好变化 | 当 `accept` 使用图片、视频或音频 MIME 类型时，检查 `capture` 的前置、后置或设备默认偏好。仅有扩展名时不推断拍摄能力。 |

同一文件框可以通过多个标签打开。每个入口都检查关联，重复的文件框设置只提示一次。标签的 `for`、文件框的 `id` 一起改名且仍指向同一操作时，不会仅因改名报错。多个相似入口调序时建议保留唯一的测试标识。

文件选择方式或关联变化会让 HTML 对照不通过。项目复查会要求修复选中页面上的这类问题，抽查的关联页只列提醒。文件筛选和拍摄偏好属于设备提示，只需人工确认。查看[项目复查流程](responsive-testing.md#截图相同为什么还会停止提交)。

## 取件码的手机键盘变了

[自助取件页](../test/fixtures/pickup-code.html)需要输入 6 位数字。下面的改动把软键盘提示改成文本，移除了回车键的“完成”提示和一次性验证码自动填充提示。

```sh
dir="$(mktemp -d)"
sample=test/fixtures/pickup-code.html
sed 's/inputmode="numeric"/inputmode="numeric" enterkeyhint="done" autocomplete="one-time-code"/' "$sample" > "$dir/mobile.html"
sed 's/inputmode="numeric"/inputmode="text"/' "$sample" > "$dir/plain.html"
node src/cli.ts check "$dir/mobile.html" "$dir/plain.html" --size 390x844 --visual "$dir/keyboard.html"
```

该命令返回 3。报告用 `field-keyboard` 和 `field-autofill` 分别列出两类提示，建议在目标手机和输入法上用测试资料核对。软键盘的回车键文案与[按 Enter 时实际触发的提交操作](form-comparison.md#确认预约却发往草稿地址)分开检查。

![深色报告在取件码输入框上框出位置，列出数字键盘和验证码自动填充提示变化](mobile-input-hints.png)

会核对可编辑的文本框、数字框、多行文本框和可编辑区域的 `inputmode`、`enterkeyhint`。对支持的原生字段也会读取浏览器识别的 `autocomplete`，包括表单的默认开关。忽略自定义 `section-*` 名称，无法据此判断分组是否合理。

## 检查边界与依据

GlowUI 不打开文件选择器、不读取文件列表、不拍摄、不上传，也不会读取手机上的短信或自动填充数据。提示不包含筛选字符串、私有标识和实际输入值。页面里显示的文字、截图及项目源码仍需在分享前检查。脚本调用的选择器、系统权限、拖放上传和服务端校验需要另行测试。

- 浏览器通过 [label.control](https://developer.mozilla.org/en-US/docs/Web/API/HTMLLabelElement/control) 解析关联。示例按 [MDN 的文件选择器说明](https://developer.mozilla.org/en-US/docs/Web/API/File_API/Using_files_from_web_applications#using_a_label_element_to_trigger_a_hidden_file_input_element)保留键盘入口，把焦点轮廓画到标签上。
- 文件选择规则参考 [HTML 的文件上传状态](https://html.spec.whatwg.org/multipage/input.html#file-upload-state-(type=file))、[目录选择](https://developer.mozilla.org/en-US/docs/Web/API/HTMLInputElement/webkitdirectory)和 [W3C 媒体采集规范](https://www.w3.org/TR/html-media-capture/)。
- 手机提示参考 [inputmode](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Global_attributes/inputmode)、[enterkeyhint](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Global_attributes/enterkeyhint)、[autocomplete](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Attributes/autocomplete) 和 [web.dev 的短信验证码表单实践](https://web.dev/articles/sms-otp-form)。
- [Seckler 等人的表单可用性实验](https://research.google/pubs/designing-usable-web-forms-empirical-evaluation-of-web-form-improvement-guidelines/)把任务完成时间和提交尝试次数纳入评估。这里关注提交前的操作差异。[上传测试](../test/file-picker.test.ts)在独立样例里检查浏览器选择器的多选状态，[键盘提示测试](../test/input-hints.test.ts)核对提示变化及其定位。
