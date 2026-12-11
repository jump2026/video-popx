# PopxTV 开源站源站代理架构改造实施计划

**分支：** `feature/source-proxy-architecture`  
**日期：** 2026-10-28  
**状态：** 计划阶段，源站接口伪实现

---

## 1. 总体目标

将 `/root/PopxTV-Open-Source` 从"直连 AI 供应商"改造为"开源业务工作台 + 官方源站代理客户端"。

### 核心原则

1. **安装不生成 skey**：首次引导只配置本地认证模式
2. **浏览器不接触 skey**：所有源站请求由后端发起
3. **删除供应商直连**：不保留 LLM/生成网关/provider 直连路径
4. **单一代理入口**：所有 AI 请求通过 `src/source/client.ts` 调用源站
5. **源站不可用时阻断**：返回明确错误，不自动回退直连

---

## 2. 实施阶段与交付物

### 阶段 O0：盘点与设计（已完成）

**交付物：**
- ✅ 当前代码状态盘点
- ✅ 需改造模块清单
- ✅ 本文档（实施计划）
- ✅ `IMPLEMENTATION_CHECKLIST.md`（验收检查表）
- ✅ `FILE_CHANGES.md`（文件变更清单）

---

### 阶段 O1：安装引导与本地认证

**目标：** 实现 `/setup` 首次引导，配置单用户或多用户本地认证

#### 新增文件
```
src/setup/
  ├── index.ts              # /setup 路由处理
  ├── state.ts              # 安装状态管理
  ├── single.ts             # 单用户账号创建
  └── multi.ts              # 多用户 OIDC 配置

web/
  └── setup.ts              # /setup 页面 HTML
```

#### 修改文件
- `src/mode.ts`：增加 `isInitialized()` 和安装状态检查
- `src/auth/standalone.ts`：改造为真正的密码登录，删除自动 signIn
- `src/server.ts`：增加 setup 路由，未初始化时重定向到 `/setup`
- `src/config.ts`：增加 `instanceConfig` 读取 `DATA_DIR/instance.json`

#### 功能要求
1. **首次访问**：未初始化实例进入 `/setup`，显示产品说明
2. **模式选择**：`single`（单用户）或 `multi`（多用户），选择后锁定
3. **单用户**：
   - 表单：username、password、passwordConfirm
   - 密码最少 12 位，使用 `crypto.scrypt` 哈希
   - 创建 `local:owner` 用户，保存到 SQLite
   - 哈希参数：salt 32 字节、N=16384、r=8、p=1
4. **多用户**：
   - 表单：OIDC_ISSUER、CLIENT_ID、CLIENT_SECRET、REDIRECT_URI、SCOPE
   - 保存到 `DATA_DIR/instance.json`，权限 600
   - 不验证 OIDC 配置（留到首次登录）
5. **完成安装**：写 `instance.json.initialized = true`，跳转登录页

#### 验收标准
- [ ] 新安装必须进入 `/setup`，不能跳过
- [ ] single 模式要求设置所有者密码，不接受空密码
- [ ] multi 模式要求填写完整 OIDC 参数
- [ ] 重启后 `initialized` 状态保留，不重新进入 setup
- [ ] 密码只保存哈希，数据库无明文密码
- [ ] 模式初始化后普通请求不能修改（需管理员重置）

---

### 阶段 O2：源站连接配置

**目标：** 后台"源站连接"页面，管理员手工配置 BaseURL 和 skey

#### 新增文件
```
src/source/
  ├── config.ts             # 源站连接配置读写
  ├── errors.ts             # 统一错误码
  └── verify.ts             # skey 校验（调用源站 /v1/agent/self）

web/
  └── admin-source.ts       # 后台"源站连接"页面 HTML
```

#### 修改文件
- `src/server.ts`：增加 `/admin/source` 和 `/api/admin/source` 路由
- `src/config.ts`：增加 `sourceConfig()` 读取源站连接配置
- `web/account.ts`：后台菜单增加"源站连接"入口

#### 功能要求
1. **页面字段**：
   - `sourceBaseUrl`：只允许 HTTPS（开发可允许 localhost）
   - `skey`：密码输入框，提交后不回显完整值
   - 显示：skeyId、状态、scope、过期时间、最后校验时间
2. **操作**：
   - 测试连接：调用 `/v1/agent/self`，10 秒超时
   - 保存：校验成功后写 `instance.json`，加密或 chmod 600
   - 清除：删除连接配置，立即阻断 AI 请求
3. **校验规则**：
   - BaseURL 协议：生产只接受 HTTPS
   - 禁止内网地址：127.0.0.1、10.0.0.0/8、172.16.0.0/12、192.168.0.0/16
   - skey 格式：`skey_live_` 前缀，长度 > 32
   - scope 最低要求：`catalog:read`、`agent:use`、`media:submit`、`media:read`
4. **权限**：
   - single：只有 `local:owner` 可访问
   - multi：只有 admin 可访问
   - 只接受 Cookie 会话，不接受 skey Bearer 自我管理
5. **存储**：
   - 优先：`DATA_DIR/instance.json`（加密或 600 权限）
   - 回退：环境变量 `POPX_SOURCE_SKEY`（只读，页面标记"由环境变量管理"）
   - 明文 skey 不进日志、响应、错误页

#### 验收标准
- [ ] 安装后未配置源站时，页面显示"请配置源站连接"
- [ ] 无效 skey 不能保存为"已连接"
- [ ] 源站返回 401/403 时标记"凭据无效"
- [ ] 源站超时/5xx 时标记"源站不可用"，不标记已连接
- [ ] 普通用户不能访问配置页面
- [ ] 环境变量配置的 skey 页面显示只读，不能覆盖
- [ ] skey 不出现在浏览器 Network 面板或开发者工具

---

### 阶段 O3：源站代理客户端

**目标：** 实现 `src/source/client.ts`，统一代理所有 AI/Agent 请求

#### 新增文件
```
src/source/
  ├── client.ts             # 代理客户端核心
  ├── routes.ts             # 路由适配（Agent、媒体、LLM）
  ├── errors.ts             # 错误转换（已在 O2）
  ├── types.ts              # 源站协议类型定义
  └── mock-server.ts        # 测试用 mock 源站（不提交）
```

#### 核心 API
```typescript
// src/source/client.ts

export async function sourceSelf(): Promise<SourceSelfResponse>
export async function sourceCapabilities(): Promise<SourceCapabilities>
export async function sourceModels(): Promise<SourceModel[]>

export async function sourceAgentSession(input: AgentSessionInput): Promise<AgentSession>
export async function sourceAgentMessage(id: string, input: AgentMessageInput): Promise<void>
export async function sourceAgentEvents(id: string): AsyncIterable<AgentEvent>

export async function sourceMediaRequest(path: string, init: RequestInit): Promise<Response>
export async function sourceStream(path: string, init: RequestInit): AsyncIterable<Uint8Array>
export async function sourceUpload(path: string, body: ReadableStream): Promise<UploadResult>

export async function sourceLlmResponses(input: LlmInput): Promise<Response>
export async function sourceLlmChat(input: ChatInput): Promise<Response>
```

#### 客户端规则
1. **配置来源**：
   - 只从后端 `sourceConfig()` 读取 BaseURL 和 skey
   - 不接受浏览器传入的 origin 或 Authorization
2. **请求头**：
   - `Authorization: Bearer <skey>`（从不记录）
   - `X-Request-Id: req_<uuid>`（每次生成）
   - `User-Agent: PopxTV-OSS/<version>`
3. **路径白名单**：
   ```typescript
   const ALLOWED_PATHS = [
     '/v1/agent/self',
     '/v1/agent/capabilities',
     '/v1/models',
     '/v1/images/*',
     '/v1/videos/*',
     '/v1/audio/*',
     '/v1/agent/sessions',
     '/v1/agent/sessions/:id/*',
     '/v1/responses',
     '/v1/chat/completions',
   ]
   ```
4. **错误处理**：
   - 401/403 → `SOURCE_UNAUTHORIZED`（提示配置 skey）
   - 404 → `SOURCE_NOT_FOUND`
   - 429 → `SOURCE_RATE_LIMITED`（返回 retry-after）
   - 5xx/timeout → `SOURCE_UNAVAILABLE`（不自动重试 POST）
   - 网络错误 → `SOURCE_NETWORK_ERROR`
5. **幂等重试**：
   - 只重试 GET、HEAD、OPTIONS
   - POST 只在明确携带 `Idempotency-Key` 时重试
   - 最多重试 2 次，指数退避（1s、2s）
6. **流式转发**：
   - SSE 使用背压，不缓冲完整响应
   - 保存 `clientJobId -> sourceJobId` 映射
   - 断线不自动重连，由前端决定

#### 修改文件（将所有直连改为调用 source client）
- `src/domain/agent.ts`：Agent 中转改为 `sourceLlmResponses()`
- `src/domain/run.ts`：生成下单改为 `sourceMediaRequest()`
- `src/gateway/llm.ts`：**整个文件标记为废弃或删除**
- `src/gateway/client.ts`：**整个文件标记为废弃或删除**
- `src/pipeline/generate.ts`：调用改为 source client

#### 验收标准
- [ ] 浏览器只请求开源站自己的域名
- [ ] 开源站服务端只请求源站（抓包验证）
- [ ] 供应商域名和 Authorization 不出现在浏览器
- [ ] 源站返回 401 时，AI 请求统一返回 `SOURCE_NOT_CONFIGURED` 错误
- [ ] 源站超时不自动重复 POST 付费请求
- [ ] SSE 流式响应正常，断线不死锁
- [ ] 同一 jobId 重复查询不触发重复计费

---

### 阶段 O4：业务路由迁移

**目标：** 将所有 AI/Agent/生成路由改为调用 source client

#### 迁移清单
| 原路由 | 改造方式 | 调用目标 |
|--------|---------|---------|
| `POST /api/agent` | 保留开源站会话管理，LLM 调用改为 source client | `sourceLlmResponses()` |
| `POST /api/images` | 参数验证后转发到源站 | `sourceMediaRequest('/v1/images')` |
| `POST /api/videos` | 参数验证后转发到源站 | `sourceMediaRequest('/v1/videos')` |
| `POST /api/audio` | 参数验证后转发到源站 | `sourceMediaRequest('/v1/audio')` |
| `GET /api/models` | 直接转发到源站 | `sourceModels()` |
| `GET /api/pricing` | 直接转发到源站 | `sourceCapabilities()` |
| `GET /api/orders/:id` | 查询源站任务状态 | `sourceMediaRequest('/v1/orders/:id')` |
| `POST /api/orders/:id/cancel` | 取消源站任务 | `sourceMediaRequest('/v1/orders/:id/cancel')` |

#### 保留的本地业务
- 项目列表 `/api/films`
- 画布数据 `/api/films/:id/canvas`
- 本地上传 `/api/uploads`
- 用户设置 `/api/account/prefs`
- 静态资源 `/assets/*`、`/fonts/*`

#### 删除/废弃的文件
```
src/gateway/
  ├── llm.ts                    # 删除（LLM 直连）
  ├── client.ts                 # 删除（生成网关直连）
  ├── qwen-image.ts             # 删除（Qwen 直连）
  ├── byteplus-image.ts         # 删除（BytePlus 直连）
  ├── direct-seedance.ts        # 删除（Seedance 直连）
  ├── minimax.ts                # 删除（MiniMax 直连）
  ├── providers.ts              # 删除（provider 插件）
  └── load-providers.ts         # 删除

src/auth/
  └── credentials-route.ts      # 删除（供应商 key 管理）

src/
  └── credentials.ts            # 删除（供应商 key 存储）
```

#### 无源站连接时的统一错误
```typescript
// src/source/errors.ts
export const SOURCE_NOT_CONFIGURED_ERROR = {
  error: {
    code: 'SOURCE_NOT_CONFIGURED',
    message: '请到后台管理 → 源站连接配置源站 BaseURL 和 skey'
  }
}
```

所有 AI/Agent/模型/计费/远端任务路由在未配置或无效源站时返回此错误。

#### 验收标准
- [ ] Agent 对话正常（通过 source client 调用源站 LLM）
- [ ] 图片生成正常（通过 source client 调用源站媒体接口）
- [ ] 视频生成正常（通过 source client 调用源站媒体接口）
- [ ] 任务查询正常（通过 source client 查询源站任务状态）
- [ ] 未配置源站时，所有 AI 请求返回 `SOURCE_NOT_CONFIGURED`
- [ ] 本地业务（项目、画布、设置）不受影响
- [ ] 删除的供应商直连模块不能通过任何路径访问

---

### 阶段 O5：文档与配置更新

**目标：** 重写 README、.env.example、DATA_FLOW.md，说明新架构

#### 更新文件
- `README.md`：
  - 删除"自行配置生成和 LLM key"说明
  - 增加"连接官方源站"说明
  - 增加首次安装引导流程
- `.env.example`：
  - 删除 `LLM_API_KEY`、`POPX_GENERATION_API_KEY`、`QWEN_IMAGE_*`、`POPX_PROVIDERS`
  - 增加 `POPX_SOURCE_BASE_URL`、`POPX_SOURCE_SKEY`（可选，注释说明优先后台配置）
  - 保留 `POPX_MODE`、`STANDALONE_PASSWORD`、OIDC 配置
- `DATA_FLOW.md`：
  - 重写为"浏览器 → 开源站认证 → skey 代理 → 源站 Agent/AI → 结果"
  - 删除 LLM provider、生成网关、供应商直连说明
- `SECURITY.md`：
  - 增加"开源站不保存供应商密钥"
  - 增加"skey 只在后端，浏览器不接触"
  - 增加安全漏洞报告邮箱（待填）
- `docs/DEPLOYMENT.md`（新增）：
  - 单用户部署流程
  - 多用户部署流程
  - 源站连接配置

#### 验收标准
- [ ] README 不再提及 BYOK 或供应商直连
- [ ] `.env.example` 无供应商 key 模板
- [ ] `DATA_FLOW.md` 只描述源站代理架构
- [ ] 文档明确说明"安装不生成 skey，管理员在后台配置"

---

### 阶段 O6：测试与验收

**目标：** Mock 源站测试，验证权限、撤销、幂等、计费隔离

#### 测试用 Mock 源站
```
tests/mock-source/
  ├── server.ts             # Express mock 服务器
  ├── skeys.json            # 测试用 skey 数据
  ├── scenarios/
  │   ├── success.ts        # 成功场景
  │   ├── unauthorized.ts   # 401/403 场景
  │   ├── timeout.ts        # 超时场景
  │   └── ratelimit.ts      # 429 场景
  └── README.md
```

#### 测试脚本
```bash
# 隔离数据目录测试
DATA_DIR=/tmp/popxtv-oss-test npm run test:source-proxy

# 测试覆盖
npm run test:setup             # 安装引导
npm run test:auth-single       # 单用户认证
npm run test:auth-multi        # 多用户认证
npm run test:source-config     # 源站连接配置
npm run test:source-client     # 代理客户端
npm run test:agent-proxy       # Agent 对话
npm run test:media-proxy       # 媒体生成
```

#### 验收检查清单
详见 `IMPLEMENTATION_CHECKLIST.md`。

---

## 3. 时间估算

| 阶段 | 估算工作量 | 关键风险 |
|------|-----------|---------|
| O0 盘点与设计 | 1 天 | ✅ 已完成 |
| O1 安装引导与本地认证 | 2-3 天 | 密码哈希安全性 |
| O2 源站连接配置 | 2 天 | skey 存储安全性 |
| O3 源站代理客户端 | 3-4 天 | SSE 流式转发、幂等重试 |
| O4 业务路由迁移 | 4-5 天 | 大量调用点改造、回归测试 |
| O5 文档与配置更新 | 1 天 | - |
| O6 测试与验收 | 2-3 天 | Mock 源站联调 |
| **总计** | **15-20 天** | |

---

## 4. 风险与缓解

### 高风险项
1. **源站接口未实现**
   - 风险：开源站改造完成后无真实源站可联调
   - 缓解：使用 mock 源站验收，文档明确标注"伪实现"状态

2. **密码哈希安全性**
   - 风险：scrypt 参数不当导致暴力破解
   - 缓解：使用业界标准参数（N=16384、r=8、p=1），32 字节 salt

3. **skey 泄漏**
   - 风险：日志、错误页、响应中泄漏完整 skey
   - 缓解：代码审查、secret scanner、全局 scrub 函数

4. **业务中断**
   - 风险：改造过程中破坏现有功能
   - 缓解：在新分支开发，保留回退点，逐阶段验收

### 中风险项
1. **SSE 流式转发**
   - 风险：背压处理不当导致内存泄漏
   - 缓解：使用 Node Readable 背压机制，限制并发连接

2. **幂等重试**
   - 风险：重试逻辑错误导致重复扣费
   - 缓解：明确幂等规则，只重试带 Idempotency-Key 的 POST

3. **权限检查**
   - 风险：普通用户绕过权限访问源站配置
   - 缓解：双重检查（Cookie + 管理员角色），不接受 Bearer 自我管理

---

## 5. 回退计划

如果发现关键问题无法解决：

1. **阶段内回退**：`git reset --hard` 回退到阶段起点
2. **阶段间回退**：切换到上一阶段的 commit
3. **完全回退**：`git checkout master`，放弃整个分支

关键决策点：
- O1 完成后：本地认证是否安全可用？
- O3 完成后：源站代理客户端是否稳定？
- O4 完成后：业务路由迁移是否完整？

每个阶段完成后打 tag：`stage-o1`、`stage-o2`、...

---

## 6. 后续工作（不在本次改造范围）

1. **真实源站联调**：等待 `/root/PopxTV` 源站接口实现
2. **账务对账**：开源站计费与源站计费一致性验证
3. **监控告警**：源站连接状态、错误率、响应时间
4. **文档完善**：API 参考、故障排查、贡献指南
5. **CI/CD**：自动化测试、secret scan、Docker 镜像发布

---

## 7. 参考文档

- `/root/docs_opensource/OPEN_SOURCE_IMPLEMENTATION.md` - 开源站实施细则
- `/root/docs_opensource/SOURCE_IMPLEMENTATION.md` - 源站代理契约
- `/root/docs_opensource/OPEN_SOURCE_RELEASE_PLAN.md` - 开源发布计划
- `IMPLEMENTATION_CHECKLIST.md` - 验收检查清单
- `FILE_CHANGES.md` - 文件变更清单

---

**最后更新：** 2026-10-28  
**当前状态：** 阶段 O0 已完成，等待开始 O1
