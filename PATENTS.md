# 专利声明

## 音视频编解码专利说明

本项目（PopxTV）是一个 AI 影片工作台，涉及音视频的处理、编辑和生成功能。这些功能使用的编解码技术可能受到专利保护。

### 涉及的编解码技术

本项目通过以下方式处理音视频：

1. **MP3 音频编码**
   - 使用 `@mediabunny/mp3-encoder`（基于 LAME 3.100 的 WASM 构建）
   - LAME 是开源 MP3 编码器
   - MP3 核心专利已于 2017 年到期，但可能仍存在边缘专利

2. **视频处理**
   - 依赖外部工具 FFmpeg 进行视频编辑、转码和导出
   - FFmpeg 支持多种编解码器（H.264、H.265、VP9、AV1 等）
   - 这些编解码器可能受专利保护

3. **浏览器原生编解码**
   - 使用 WebCodecs API（专利责任由浏览器厂商承担）
   - MediaRecorder API（同上）

### 专利风险

以下编解码技术受到已知专利池保护：

| 技术 | 专利持有方 | 商业使用是否需要授权 |
|------|-----------|---------------------|
| H.264/AVC | MPEG LA | ✅ 需要（免费用户除外）|
| H.265/HEVC | MPEG LA, HEVC Advance | ✅ 需要 |
| AAC | Via Licensing | ✅ 需要 |
| MP3 | Fraunhofer/Thomson（主要专利已过期）| ⚠️ 可能需要（边缘专利）|
| VP9 | Google/AOMedia | ✅ 免费（有专利授权）|
| AV1 | AOMedia | ✅ 免费（有专利授权）|
| Opus | Xiph.Org/IETF | ✅ 免费（免版税）|

### 免责声明

**本项目不提供任何编解码器专利授权。**

- 本项目的源代码以 Apache License 2.0 发布
- Apache 2.0 许可证中的专利授权**仅适用于本项目自身的代码**
- **不包括**第三方编解码器（LAME、FFmpeg 中的编解码器等）的专利授权
- 使用本项目进行商业活动的用户需自行评估专利风险并获取必要的许可

### 不同使用场景的专利考虑

#### 个人/学术使用
- 风险：低
- 说明：专利持有者通常不会针对个人非商业使用提起诉讼

#### 开源项目/非营利组织
- 风险：低到中等
- 说明：某些专利池（如 MPEG LA H.264）对免费分发有例外条款

#### 商业使用（小规模）
- 风险：中等
- 说明：需要评估具体使用场景，建议咨询专利律师

#### 商业使用（大规模/SaaS）
- 风险：高
- **建议**：
  - 联系 MPEG LA 获取 H.264 许可（如使用）
  - 或使用免版税编解码器（VP9、AV1、Opus）
  - 咨询专利律师

### 减少专利风险的建议

#### 对于部署者

1. **优先使用免版税编解码器**
   ```bash
   # FFmpeg 配置建议
   # 视频：使用 VP9 或 AV1 代替 H.264
   ffmpeg -i input.mp4 -c:v libvpx-vp9 output.webm
   
   # 音频：使用 Opus 代替 MP3 或 AAC
   ffmpeg -i input.mp3 -c:a libopus output.opus
   ```

2. **如果必须使用专利编解码器**
   - 评估您的使用场景
   - 访问 [MPEG LA](https://www.mpegla.com/) 了解许可要求
   - 咨询知识产权律师

3. **使用浏览器原生 API**
   - WebCodecs API 和 MediaRecorder 的专利责任由浏览器厂商承担
   - 但输出格式仍受编解码器专利限制

#### 对于贡献者

- 不要提交使用专利算法的代码实现
- 如果需要支持专利编解码器，通过外部库（FFmpeg、LAME）调用
- 在 Pull Request 中说明是否引入新的专利风险

### 依赖项的许可证和专利状况

| 依赖项 | 许可证 | 专利授权 | 说明 |
|--------|--------|----------|------|
| @mediabunny/mp3-encoder | MPL-2.0 | ❌ 无 | 使用 LAME（LGPL），无专利授权 |
| mediabunny | MPL-2.0 | ❌ 无 | 视频封装/解封装 |
| @huggingface/transformers | Apache-2.0 | ✅ 有 | AI 模型，有专利保护 |
| @mediapipe/tasks-vision | Apache-2.0 | ✅ 有 | Google 提供专利授权 |
| FFmpeg（外部）| LGPL/GPL | ❌ 无 | 编解码器需单独授权 |

### 进一步了解

- [MPEG LA - H.264/AVC 许可](https://www.mpegla.com/programs/avc-h-264/)
- [MPEG LA - HEVC 许可](https://www.mpegla.com/programs/hevc/)
- [FFmpeg 法律问题说明](https://ffmpeg.org/legal.html)
- [LAME MP3 编码器](https://lame.sourceforge.io/)
- [AOMedia 专利许可](https://aomedia.org/license/patent-license/)

### 联系方式

如果您对本项目的专利问题有疑问，请通过 GitHub Issues 联系维护者。

**注意：本文档不构成法律建议。在做出重要的商业决策前，请咨询专业的知识产权律师。**

---

*最后更新：2026 年 9 月*
