# 剪辑字幕字面

五个参考置顶字体随包提供。浏览器使用 WOFF2，FFmpeg/libass 从本目录加载同源 OTF/TTF；不修改机器字体配置。浏览器族名带 `SC ` 前缀，避免覆盖全站 Inter。

来源：

- https://github.com/adobe-fonts/source-han-sans/blob/release/SubsetOTF/CN/SourceHanSansCN-Regular.otf
- https://github.com/google/fonts/tree/main/ofl/notosanssc
- https://github.com/google/fonts/tree/main/ofl/notoserifsc
- https://github.com/google/fonts/tree/main/ofl/roboto
- https://github.com/google/fonts/tree/main/ofl/inter

许可原文为各 LICENSE 文件。源文件及交付文件 SHA256 在 manifest.json。Noto／Roboto／Inter 使用 fontTools 4.63.0 将可变字体固定到 wght=400、其他轴默认值，随后转 WOFF2。保留完整字符集以支持任意用户字幕；不从用户文字生成固定子集。菜单目前只接通这五种，未声称覆盖参考的完整字体库。
