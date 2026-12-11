# MediaBunny 依赖调查报告

## 概述

**日期**：2026-09-29  
**调查对象**：mediabunny 和 @mediabunny/mp3-encoder  
**目的**：评估专利风险

---

## 基本信息

| 项目 | mediabunny |
|------|-----------|
| **版本** | 1.55.7 |
| **作者** | Vanilagy (dpayr@musica-viva.de) |
| **许可证** | MPL-2.0 (Mozilla Public License 2.0) |
| **仓库** | https://github.com/Vanilagy/mediabunny |
| **官网** | https://mediabunny.dev/ |
| **描述** | Pure TypeScript media toolkit for reading, writing, and converting media files, directly in the browser |

---

## MP3 编码器实现

### 技术栈

根据官方文档（https://mediabunny.dev/guide/extensions/mp3-encoder）：

- **实现方式**：使用 **LAME MP3 Encoder 3.100** 的 WASM 构建
- **架构**：
  - Worker 线程运行 LAME WASM
  - 主线程与 Worker 通信传递音频数据
  - SIMD-enabled 构建以提高性能
- **性能**：编码 5 秒音频约 90ms（实时速度的 55 倍）
- **大小**：WASM 文件 gzip 压缩后约 130 KB

### 关键发现

✅ **使用的是 LAME（开源实现），而非专有实现**

❌ **官方文档没有提及任何专利问题**

---

## 专利风险分析

### LAME MP3 编码器的专利状况

| 方面 | 详情 |
|------|------|
| **LAME 许可证** | LGPL (GNU Lesser General Public License) |
| **专利持有方** | Fraunhofer IIS, Thomson (现属 Technicolor) |
| **主要专利到期** | 2017 年 4 月（美国最后专利到期）|
| **当前状态** | 核心专利已过期，但可能存在边缘专利 |

### MP3 专利时间线

- **1989-1995**：MP3 技术开发（Fraunhofer IIS）
- **1994-1998**：专利申请高峰期
- **2017-04-23**：美国最后一项核心专利到期（US 5,579,430）
- **2012-2017**：欧洲各国专利陆续到期

### 风险评估

| 使用场景 | 风险等级 | 说明 |
|---------|---------|------|
| **个人/学术** | 🟢 极低 | 核心专利已过期 |
| **开源项目** | 🟢 低 | LAME 广泛使用，无已知诉讼 |
| **小型商业** | 🟡 低到中 | 边缘专利理论风险，但实际诉讼罕见 |
| **大型商业/SaaS** | 🟡 中 | 建议咨询专利律师 |

---

## MPL-2.0 许可证的专利问题

### MPL-2.0 的限制

**关键问题**：MPL-2.0 **没有明确的专利授权条款**

- MIT/Apache 2.0 有明确的专利授予（Grant of Patent License）
- MPL-2.0 仅涉及版权，不涉及专利
- 这意味着 mediabunny 作者没有授予专利许可

### 实际影响

对于 PopxTV 项目：

1. ✅ **版权层面**：MPL-2.0 允许使用、修改、分发
2. ⚠️ **专利层面**：
   - mediabunny 本身只是封装（TypeScript 代码），不涉及算法专利
   - 真正的专利风险在 **LAME（底层实现）**
   - LAME 是 LGPL，同样没有专利授权

3. 🎯 **结论**：
   - mediabunny 不增加额外的专利风险
   - 风险来源是 MP3 格式本身
   - 由于核心专利已过期，实际风险较低

---

## 替代方案建议

### 短期方案（继续使用 mediabunny）

✅ **可行性**：高  
✅ **风险**：低到中等  
✅ **成本**：零

**理由**：
- MP3 核心专利已过期
- LAME 是业界标准，广泛使用
- 没有已知的针对 LAME 用户的诉讼案例

**建议**：
- 添加 PATENTS.md 免责声明（已完成）
- 在文档中说明专利风险
- 商业化前咨询专利律师

### 中期方案（迁移到免费编解码器）

#### 选项 1：Opus

| 方面 | 详情 |
|------|------|
| **许可证** | BSD + 专利免费承诺 |
| **专利** | Xiph.Org, IETF 免版税授权 |
| **音质** | 优于 MP3（同等码率） |
| **浏览器支持** | Chrome, Firefox, Edge, Safari 15+ |
| **文件大小** | 比 MP3 小 20-30% |

**实现方式**：
```typescript
// 浏览器原生支持
const mediaRecorder = new MediaRecorder(stream, {
  mimeType: 'audio/webm;codecs=opus'
});
```

#### 选项 2：AAC

⚠️ **不推荐**：AAC 仍受专利保护（Via Licensing）

#### 选项 3：混合方案

```typescript
// 优先使用 Opus，回退到 MP3
const preferredCodecs = [
  'audio/webm;codecs=opus',
  'audio/ogg;codecs=opus',
  'audio/mpeg' // MP3 fallback
];

const supportedCodec = preferredCodecs.find(
  codec => MediaRecorder.isTypeSupported(codec)
);
```

---

## 长期建议

### 技术路线图

**第一阶段**（当前）：
- ✅ 添加 LICENSE（Apache 2.0）
- ✅ 添加 PATENTS.md 免责声明
- ✅ 在文档中说明专利风险

**第二阶段**（3-6 个月）：
- 🔄 实现 Opus 编码支持（优先）
- 🔄 在 UI 中让用户选择编解码器
- 🔄 默认使用 Opus，提供 MP3 兼容选项

**第三阶段**（商业化前）：
- 📋 咨询专利律师
- 📋 评估具体使用场景的风险
- 📋 如需使用 H.264 等专利编解码器，获取授权

### 编解码器策略矩阵

| 用途 | 推荐编解码器 | 原因 |
|------|-------------|------|
| **导出音频** | Opus > MP3 | 免费、音质更好 |
| **导出视频** | VP9/AV1 > H.264 | 免费、避免专利风险 |
| **浏览器播放** | 原生支持格式 | 无需编码 |
| **兼容性优先** | MP3/H.264 | 最广泛支持（需承担风险）|

---

## 总结

### 当前状态

✅ **mediabunny 使用 LAME（开源实现）**  
✅ **MP3 核心专利已于 2017 年过期**  
⚠️ **MPL-2.0 不提供专利授权**  
⚠️ **可能存在边缘专利风险**  

### 风险等级

- **个人/开源使用**：🟢 **低风险**（可安全使用）
- **商业使用**：🟡 **中等风险**（建议咨询律师）

### 建议行动

1. ✅ **立即**：使用 Apache 2.0 + PATENTS.md（已完成）
2. ⏳ **3 个月内**：添加 Opus 编码支持
3. ⏳ **商业化前**：咨询专利律师

### 参考资料

- [LAME 官网](https://lame.sourceforge.io/)
- [MP3 专利状态（Wikipedia）](https://en.wikipedia.org/wiki/MP3#Licensing,_ownership_and_legislation)
- [Fraunhofer IIS 声明](https://www.iis.fraunhofer.de/en/ff/amm/broadcast-streaming/mp3.html)
- [Opus 编解码器](https://opus-codec.org/)
- [Mozilla MPL-2.0 FAQ](https://www.mozilla.org/en-US/MPL/2.0/FAQ/)

---

**报告编写人**：Claude  
**最后更新**：2026-09-29
