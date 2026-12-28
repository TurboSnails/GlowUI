# 截图一样，为什么还要补选素材？

两份订单页 HTML 完全相同，都引用了 `assets/main.css`。新版样式表里有一条规则，会在手机上隐藏“确认支付”。只比较 HTML 时，浏览器把两边都画成了默认的蓝色链接，像素差异为零。GlowUI 会提示“样式表未加载，改前 1 项，改后 1 项”。

给两份网页各自补齐样式后，390 像素宽时能看到支付入口消失。820 像素宽时两版相同。

![补齐素材后在 390 像素宽时左侧有支付入口，右侧没有。820 像素宽时通过](comparison-assets-result.png)

## 在单页工具里选文件夹

1. 在“比较两个文件”里选好两份 HTML。展开“补充样式、图片和字体”。已经比较过的话，也可以点结果旁的“补选素材”。
2. 按网页引用的路径为两边分别选文件夹。以 `v1/订单.html` 引用 `assets/main.css` 为例，选 `v1/assets` 时保留文件夹名。选 `v1` 时勾选“HTML 在此文件夹内”，把 `v1` 当成路径起点。检测到同名 HTML 会自动勾选，可以手动更改。
3. 查看示例路径和跳过的文件数。下图里改前选了素材文件夹，改后选了上一级，跳过了其中的 HTML。两边得到的路径都是 `assets/main.css`，文件内容各自独立。
4. 选尺寸，点“开始比较”。样式表里也可能有断点，建议勾选“补查两份网页的布局切换点”。需要下载时勾选“显示带图对照和变化区域”。

![两个素材目录独立选择，显示可用素材数量、跳过文件数量和相对路径](comparison-assets.png)

更换 HTML 会清空对应一侧的素材。只更换改后素材可以按上次的尺寸和配色复查。改前素材或它的路径起点变化时，需重新比较。命令行也会[检查改前素材是否和上次一致](comparison-recheck.md#改前网页没变样式表换了)。选择文件夹使用浏览器的[目录相对路径](https://developer.mozilla.org/en-US/docs/Web/API/File/webkitRelativePath)，请在支持目录选择的浏览器中使用。

仅选择与页面相关的文件夹。单页工具会把其中支持的文件交给本机 GlowUI，包括没被引用的同类文件。支持 CSS、PNG、JPG、JPEG、WebP、AVIF、ICO、GIF、SVG、WOFF、WOFF2 和 TTF，跳过以点开头的文件和目录。每侧最多 1000 个素材，两份 HTML 和素材合计最多 40 MB。比较结束后删除临时副本。报告里的截图可能包含图片上的个人信息，分享前请检查。

## 在终端复现

在仓库根目录逐条运行。第一次返回 3，第二次返回 2。命令行从各自 HTML 所在的目录读取素材，无需额外参数。两份报告保存在临时目录里。

```sh
dir=$(mktemp -d)
mkdir -p "$dir/v1/assets" "$dir/v2/assets"
cat > "$dir/v1/订单.html" <<'HTML'
<!doctype html><html lang="zh"><title>订单</title><link href="assets/main.css" rel="stylesheet">
<main><h1>确认订单</h1><p>银叶桉 · 一束</p><a href="/pay">确认支付</a></main></html>
HTML
cp "$dir/v1/订单.html" "$dir/v2/订单.html"
node src/cli.ts check "$dir/v1/订单.html" "$dir/v2/订单.html" --size 390x844 --tabs 0 --visual "$dir/missing.html"
cat > "$dir/v1/assets/main.css" <<'CSS'
body{margin:28px 20px;background:#f6f5f1;color:#164137}
a{display:block;background:#174d39;color:#fff;border-radius:6px;padding:14px;text-align:center;text-decoration:none}
CSS
cp "$dir/v1/assets/main.css" "$dir/v2/assets/main.css"
echo '@media(max-width:410px){a{display:none}}' >> "$dir/v2/assets/main.css"
node src/cli.ts check "$dir/v1/订单.html" "$dir/v2/订单.html" --size 390x844,820x980 --tabs 0 --visual "$dir/loaded.html"
```

## 如何理解未加载提示

仅有资源提醒时，命令行返回 3，JSON 的 `verdict` 为 `manual`。新增坏图、缺少文字等已有失败项仍会返回 2。按尺寸和配色分别检查，不联网补取素材。每种提醒分别列出改前和改后的数量，地址、查询参数和素材文件名不会写入这些提示。

- `asset-style` 核对当前媒体条件下的样式表，沿 [CSS 导入规则](https://developer.mozilla.org/en-US/docs/Web/API/CSSImportRule/styleSheet)检查嵌套引用。打印样式或另一种配色专用的样式可能有请求，但在当前画面不生效。
- `asset-image` 检查有布局框、已完成加载但没有自然宽度的图片。[图片加载完成标志](https://developer.mozilla.org/en-US/docs/Web/API/HTMLImageElement/complete)也可能对坏图成立。另用[资源请求发起类型](https://developer.mozilla.org/en-US/docs/Web/API/PerformanceResourceTiming/initiatorType)识别被拦截的背景图等。只预加载的图片、未触发的懒加载图片不在此列。浏览器资源计时记录有限，较长页面的背景图可能漏报。
- `asset-font` 核对浏览器的[字体状态](https://developer.mozilla.org/en-US/docs/Web/API/FontFace/status)。加载报错或等待结束时仍在加载的字体会计入，未使用的字体声明不计入。

[Brunelle 等人对网页存档的研究](https://www.cs.odu.edu/~mln/pubs/jcdl-2014/jcdl-2014-brunelle-damage.pdf)表明，缺失资源的比例难以反映它们对页面的实际影响。这里用数量提示排查方向，具体影响要看页面。检查无法保证样式规则都有效、背景图内容都能解码，或页面脚本动态注入的内容完整。复查按资源类型跟踪提醒，无法确认前后缺的是否为同一个文件。
