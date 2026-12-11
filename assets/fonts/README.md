# 随包发的字面

## 为什么仓库里会有字体二进制

我们的字体栈是 `-apple-system, BlinkMacSystemFont, "PingFang SC", Inter, "Noto Sans SC",
"Microsoft YaHei", sans-serif`。在 **Windows 上前五项一个都不在**
（`-apple-system` / `BlinkMacSystemFont` 是 Mac 的别名，`PingFang SC` 是 Mac 自带，
`Inter` 和 `Noto Sans SC` 得自己装），于是整段落空、一路掉到 `Microsoft YaHei` ——
**连拉丁字母和数字都由 YaHei 来画**，而 YaHei 的拉丁比正常无衬线字明显更粗更宽。

也就是说：**栈里写了 `Inter` 却不发这个字面，等于这一项没写。**

所以这里自己托管 Inter：在任何机器上拉丁字母都落在 Inter 上，只有汉字才掉到系统字体。

## 这两个文件是什么

| 文件 | 来处 | 校验 |
|---|---|---|
| `Inter-latin-variable.woff2` | `@fontsource-variable/inter@5.3.0` 的 `files/inter-latin-wght-normal.woff2` | 48256 字节，SHA256 `3100e775e8616cd2611beecfa23a4263d7037586789b43f035236a2e6fbd4c62` |
| `LICENSE-Inter.txt` | 同一个包的 `LICENSE`（SIL Open Font License 1.1） | 4477 字节 |

这儿放的是上游包的原件，`cmp` 无差异。文件名用的是 `Inter-latin-variable`（不是 Fontsource 的原名），
`@font-face` 里的 `url()` 与之对应。

## 许可怎么守

SIL OFL 1.1 允许随产品分发，条件是**把许可原文一起带上**，且不能把字体本身当商品卖。
`LICENSE-Inter.txt` 就是为这条存在的，**别删**。
字体名也不能改（OFL 的保留名称条款只约束改造后的衍生字体，我们没改，原样发即可）。

## 加/换字面的时候

1. 只切需要的区段。这份是 **latin 子集**（`unicode-range` 见四份页面壳里的 `@font-face`），
   48 KB；全量可变字体是 800 KB 上下，为了几个拉丁字母不值得。
2. 汉字**不要随包发**：常用字子集也是几 MB 一份，而 Windows / Mac 都自带够用的中文字面，
   栈里那两项（`PingFang SC` / `Microsoft YaHei`）已经解决了。
3. 新加一份就往 `src/server.ts` 的字体路由白名单里加一条 —— 那条路由**只发白名单里的名字**，
   不是把这个目录整个开出去。
