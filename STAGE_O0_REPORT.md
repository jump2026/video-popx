# 源站代理架构改造 - 实施准备完成报告

**日期：** 2026-10-28  
**分支：** `feature/source-proxy-architecture`  
**标签：** `stage-o0`  
**状态：** ✅ 阶段 O0 完成，已就绪进入实施

---

## 一、已完成工作总结

### 1.1 文档阅读与理解

已完整阅读并理解以下所有必需文档：

✅ **开源站实施文档**
- `/root/docs_opensource/OPEN_SOURCE_IMPLEMENTATION.md`（开源站实施细则）
- `/root/docs_opensource/OPEN_SOURCE_RELEASE_PLAN.md`（开源发布计划）
- `/root/PopxTV-Open-Source/README.md`
- `/root/PopxTV-Open-Source/DATA_FLOW.md`（当前架构）

✅ **源站实施文档**
- `/root/docs_opensource/SOURCE_IMPLEMENTATION.md`（源站代理接口契约）
- `/root/docs_opensource/IMPLEMENTATION_DOCS.md`（文档索引）

✅ **关键源码盘点**
- `src/mode.ts` - 运行模式判定
- `src/auth/standalone.ts` - 单机版认证（当前无密码自动 owner）
- `src/auth/oidc.ts` - 多用户 OIDC 认证
- `src/credentials.ts` - 供应商密钥存储（需删除）
- `src/auth/credentials-route.ts` - 后台密钥管理（需删除）
- `src/gateway/llm.ts` - LLM 直连（需删除）
- `src/gateway/client.ts` - 生成网关直连（需删除）
- `src/server.ts` - 主服务入口（需大量修改）

### 1.2 当前架构分析

**识别的问题：**
1. ⚠️ 单机版当前是"无密码自动 owner"（`auth/standalone.ts:99-143`）
2. ⚠️ 开源站直接保存和使用供应商 API key（`credentials.ts`）
3. ⚠️ 开源站直接调用 `ai.popx.com` LLM 中转（`gateway/llm.ts`）
4. ⚠️ 开源站直接调用生成网关（`gateway/client.ts`）
5. ⚠️ 支持 Qwen、BytePlus、provider 插件等多种供应商直连
6. ⚠️ `.env.example` 包含供应商 key 配置模板
7. ⚠️ 未初始化实例自动创建 `local:owner`，无首次引导
8. ⚠️ `DATA_FLOW.md` 描述的是供应商直连架构

**工作树状态：**
- ✅ Git 干净（只有未跟踪的 `DATA_FLOW.md`）
- ✅ 已创建新分支 `feature/source-proxy-architecture`
- ✅ 无冲突的用户改动

### 1.3 交付的文档

✅ **`IMPLEMENTATION_PLAN.md`**（本仓库）
- 6 个实施阶段详细计划
- 时间估算：15-20 天
- 风险识别与缓解措施
- 回退计划

✅ **`FILE_CHANGES.md`**
- 新增文件清单（~20 个）
- 修改文件清单（~15 个）
- 删除文件清单（~15 个）
- 依赖变更和环境变量对照表

✅ **`IMPLEMENTATION_CHECKLIST.md`**
- 200+ 项验收检查清单
- 每个阶段的详细验收标准
- 验证命令和单元测试示例
- 安全检查清单

---

## 二、实施阶段概览

### 阶段 O0：盘点与设计 ✅（已完成）
- ✅ 完成代码盘点
- ✅ 创建实施计划
- ✅ 创建验收检查清单
- ✅ 创建分支并打标签

### 阶段 O1：安装引导与本地认证（预计 2-3 天）
**核心任务：**
- 实现 `/setup` 首次安装引导页面
- 单用户：所有者账号密码（scrypt 哈希）
- 多用户：OIDC 参数配置
- 模式初始化后锁定

**关键文件：**
- `src/setup/` 目录（新增）
- `web/setup.ts` 页面（新增）
- `src/mode.ts`（修改）
- `src/auth/standalone.ts`（重写）

### 阶段 O2：源站连接配置（预计 2 天）
**核心任务：**
- 后台"源站连接"管理页面
- skey 校验（调用 `/v1/agent/self`）
- 安全存储（加密或 chmod 600）
- 权限控制（只允许管理员）

**关键文件：**
- `src/source/config.ts`（新增）
- `src/source/verify.ts`（新增）
- `web/admin-source.ts`（新增）

### 阶段 O3：源站代理客户端（预计 3-4 天）
**核心任务：**
- 实现统一的代理客户端 `src/source/client.ts`
- SSE 流式转发
- 幂等重试
- 任务状态映射

**关键文件：**
- `src/source/client.ts`（新增）
- `src/source/routes.ts`（新增）
- `src/source/stream.ts`（新增）
- `tests/mock-source/`（新增，测试用）

### 阶段 O4：业务路由迁移（预计 4-5 天）
**核心任务：**
- 所有 AI/Agent 路由改为调用 source client
- 删除供应商直连模块（15+ 个文件）
- 统一错误处理

**影响范围：**
- `src/server.ts`（大量路由修改）
- `src/domain/agent.ts`（Agent 中转）
- `src/domain/run.ts`（生成下单）
- `src/pipeline/generate.ts`（流水线）
- 删除 `src/gateway/llm.ts`、`client.ts` 等

### 阶段 O5：文档更新（预计 1 天）
**核心任务：**
- 重写 README.md、.env.example、DATA_FLOW.md
- 更新 SECURITY.md
- 新增 DEPLOYMENT.md、SOURCE_PROXY.md

### 阶段 O6：测试与验收（预计 2-3 天）
**核心任务：**
- 单元测试（覆盖率 > 80%）
- 集成测试
- Mock 源站场景测试
- 安全扫描
- 回归测试

---

## 三、关键决策记录

### 3.1 架构原则

1. **浏览器不接触 skey**：所有源站请求由后端发起，Bearer 认证只在服务端
2. **不保留供应商直连**：删除所有 gateway 直连代码，不留回退路径
3. **安装不生成 skey**：首次引导只配置本地认证，skey 由管理员手工配置
4. **单一代理入口**：所有 AI 请求通过 `src/source/client.ts`
5. **源站不可用时阻断**：返回 `SOURCE_NOT_CONFIGURED` 错误，不自动回退

### 3.2 安全决策

1. **密码哈希**：使用 `crypto.scrypt`（N=16384, r=8, p=1）
2. **skey 存储**：优先加密存储，或 chmod 600 保护
3. **日志脱敏**：skey、密码、Authorization 不进日志
4. **权限检查**：双重检查（Cookie + 角色），不接受 Bearer 自我管理

### 3.3 伪实现假设

由于源站 `/root/PopxTV` 的 skey 接口尚未实现，本次改造基于以下假设：

1. **源站接口**：假设 `/v1/agent/self`、`/v1/agent/sessions` 等接口已实现
2. **skey 格式**：`skey_live_<keyId>_<secret>`
3. **scope 定义**：`catalog:read`、`agent:use`、`media:submit`、`media:read`
4. **测试方式**：使用 mock 源站服务器验收

**注意：** 真实源站接口实现后，需要联调验证。

---

## 四、风险识别与缓解

### 高风险项

| 风险 | 影响 | 缓解措施 |
|------|------|---------|
| 源站接口未实现 | 开源站改造完成后无法联调 | 使用 mock 源站验收，文档标注"伪实现" |
| 密码哈希不当 | 暴力破解风险 | 使用业界标准参数，32 字节 salt |
| skey 泄漏 | 安全漏洞 | 代码审查、secret scanner、scrub 函数 |
| 业务中断 | 现有功能受影响 | 新分支开发，逐阶段验收，保留回退点 |

### 中风险项

| 风险 | 影响 | 缓解措施 |
|------|------|---------|
| SSE 流式转发 | 内存泄漏 | Node Readable 背压，限制并发 |
| 幂等重试 | 重复扣费 | 明确幂等规则，只重试带 Idempotency-Key 的 POST |
| 权限绕过 | 普通用户访问源站配置 | 双重检查，不接受 Bearer 自我管理 |

---

## 五、下一步建议

### 5.1 立即可以开始的工作（不依赖源站）

✅ **推荐优先执行：阶段 O1（安装引导与本地认证）**

**原因：**
1. 不依赖源站接口
2. 是后续所有阶段的基础
3. 可以独立验收
4. 风险较低（纯本地认证）

**预期产出：**
- `/setup` 首次引导页面
- 单用户密码登录
- 多用户 OIDC 配置保存
- 模式锁定机制

**验收标准：**
- 新安装必须进入 `/setup`
- 单用户密码最少 12 位，使用 scrypt 哈希
- 多用户 OIDC 参数保存到 `instance.json`
- 重启后状态保留
- 密码明文不进数据库和日志

### 5.2 需要等待源站接口的工作

⏸️ **暂缓执行：阶段 O2、O3（源站连接和代理客户端）**

**原因：**
1. 依赖源站 `/v1/agent/self` 接口
2. 依赖源站 skey 签发流程
3. 需要真实联调验证

**准备工作：**
- 设计 mock 源站接口（`tests/mock-source/server.ts`）
- 定义源站协议类型（`src/source/types.ts`）
- 准备单元测试框架

### 5.3 并行可做的工作

✅ **可以并行：文档准备（阶段 O5 部分）**

- 起草新版 README.md
- 设计 `/setup` 页面 UI
- 编写部署文档骨架
- 准备安全扫描工具配置

---

## 六、Git 工作流

### 当前分支结构
```
master (fabf806)
  └─ feature/source-proxy-architecture (ae0cd91)
       └─ stage-o0 (tag)
```

### 提交策略
1. 每个阶段完成打标签：`stage-o1`、`stage-o2`、...
2. 每个文件一个 commit，方便回退
3. Commit 消息格式：`feat(scope): description`
4. 删除文件单独 commit

### 回退策略
- 阶段内回退：`git reset --hard HEAD~N`
- 阶段间回退：`git checkout stage-oN`
- 完全回退：`git checkout master`

---

## 七、验收检查摘要

阶段 O0 验收清单（已完成）：
- [x] 完成当前代码状态盘点
- [x] 识别所有需要改造的模块
- [x] 创建实施计划文档
- [x] 创建文件变更清单
- [x] 创建验收检查清单
- [x] 创建新分支并打标签

全部 200+ 项检查清单详见 `IMPLEMENTATION_CHECKLIST.md`。

---

## 八、关键指标

### 代码改动规模
- **新增文件**：~20 个
- **修改文件**：~15 个
- **删除文件**：~15 个（主要是 gateway 供应商直连）
- **预计代码行变更**：+5000/-8000

### 时间估算
- **总工作量**：15-20 天
- **关键路径**：O1 → O2 → O3 → O4
- **可并行工作**：O5（文档）可与 O4 并行

### 测试目标
- **单元测试覆盖率**：> 80%
- **集成测试场景**：> 10 个
- **Mock 源站场景**：7 个（success/401/403/429/timeout/500/disconnect）

---

## 九、联系与协作

### 源站接口联调

当源站 `/root/PopxTV` 的 skey 接口实现完成后，需要：

1. **接口契约冻结**：
   - `/v1/agent/self` 响应格式
   - `/v1/agent/sessions` 创建会话格式
   - `/v1/images`、`/v1/videos`、`/v1/audio` 创建任务格式
   - 错误码定义

2. **联调环境准备**：
   - 源站测试环境 URL
   - 测试用 skey（有完整 scope）
   - 测试用账号（用于申请 skey）

3. **联调验收**：
   - 开源站到源站的完整调用链
   - 源站 401/403/429/5xx 错误处理
   - SSE 流式转发
   - 任务状态轮询

### 问题反馈

如果在实施过程中发现：
- 源站接口契约与文档不一致
- 开源站需要调整架构
- 新的安全问题

请及时更新：
- `IMPLEMENTATION_PLAN.md`
- `IMPLEMENTATION_CHECKLIST.md`
- 相关技术文档

---

## 十、总结

✅ **阶段 O0 已完成**，所有实施准备工作已就绪。

📋 **交付物：**
- `IMPLEMENTATION_PLAN.md`：完整的 6 阶段实施计划
- `FILE_CHANGES.md`：新增/修改/删除文件清单
- `IMPLEMENTATION_CHECKLIST.md`：200+ 项验收检查清单
- 新分支 `feature/source-proxy-architecture` 已创建
- 标签 `stage-o0` 已打

🚀 **建议下一步：**
开始执行 **阶段 O1：安装引导与本地认证**

这是不依赖源站接口、可以独立验收的第一步，也是后续所有工作的基础。

---

**报告生成时间：** 2026-10-28  
**最后更新：** 2026-10-28  
**报告人：** Claude Code (Opus 5.5)

---

**附录：快速命令参考**

```bash
# 查看当前分支和标签
git log --oneline --graph --decorate

# 切换到 master
git checkout master

# 继续开发（切换回 feature 分支）
git checkout feature/source-proxy-architecture

# 查看实施计划
cat IMPLEMENTATION_PLAN.md

# 查看验收检查清单
cat IMPLEMENTATION_CHECKLIST.md | grep "阶段 O1"

# 开始阶段 O1 的开发
# （创建 src/setup/ 目录，实现首次引导）
```
