# Roborazzi 夹具

自制 Compose 卡片（"城市徒步"）的 5 组截图和 UI 树，用来测试改动检查。不含业务素材。

| 文件（`.png` + `.uitree.json`） | 相对 `base` 的改动 | 允许只改 `subtitle` 时的预期 |
|---|---|---|
| `base` | 原版 | 通过 |
| `color` | `subtitle` 颜色 `#AAB4C5` → `#6B7890` | 通过。UI 树与 `base` 完全相同，只有像素能看出 |
| `type` | `subtitle` 字号 10sp → 11sp，上下各加 2dp | 通过，应报告 `count` 下移 9px、图高 201 → 210 |
| `text-changed` | `328 条路线` → `326 条路线` | 失败：文案变化 |
| `clipped` | 卡片高度限为 84dp | 失败：`count` 高 59 → 26，图高 201 → 168 |

## 读取 `uitree.json`

- 文案在 `properties.Text`，外面带一层方括号，例如 `"[城市徒步]"`。
- `bounds` 是 `[左, 上, 右, 下]`，单位为窗口像素，不是相对父节点，也不是 dp。
- 换算到图片：`(bounds − 根节点左上角) × capture.scale`。这 5 组的根节点都在 0,0。
- 文件里没有 density。这 5 组由 `xhdpi` 生成，density 为 2.0，即 1dp = 2px。
- 没有颜色、字号、字重，也不会标出省略号截断。

## 生成环境

2026-12-26，macOS arm64，JDK 21，Gradle 9.2.1，AGP 8.13.2，Kotlin 2.2.21，Compose BOM 2025.06.01，Robolectric 4.16（SDK 34，NATIVE 图形模式），Roborazzi 1.84.0，限定符 `w360dp-h640dp-xhdpi`。

```shell
gradle :app:recordRoborazziDebug -Proborazzi.dumpUiTree=true
```

`base` 的源码：

```kotlin
@Composable fun Card() {
  Column(Modifier.testTag("card").width(300.dp).background(Color.White, RoundedCornerShape(12.dp)).padding(16.dp)) {
    Text("城市徒步", Modifier.testTag("title"), fontSize = 18.sp)
    Text("CITY WALK", Modifier.testTag("subtitle"), fontSize = 10.sp, color = Color(0xFFAAB4C5))
    Text("328 条路线", Modifier.testTag("count"), fontSize = 20.sp, color = Color(0xFF4A7BD0))
  }
}
```

测试用 `onNodeWithTag("card").captureRoboImage(...)` 截取整张卡片。

## 许可

卡片源码和文案为本项目自制，无第三方素材。生成工具 [Roborazzi](https://github.com/takahirom/roborazzi) 为 Apache-2.0，[Robolectric](https://github.com/robolectric/robolectric) 的 LICENSE 以 MIT 开头（GitHub 识别为 NOASSERTION）；这里只存输出文件，不含它们的代码。
