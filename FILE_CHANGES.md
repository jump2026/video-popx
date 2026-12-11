# 文件变更清单

**分支：** `feature/source-proxy-architecture`  
**更新：** 2026-10-28

本文档记录所有需要新增、修改、删除的文件。

---

## 1. 新增文件

### 阶段 O1：安装引导与本地认证

```
src/setup/
├── index.ts              # /setup 路由处理主入口
├── state.ts              # 安装状态管理（读写 instance.json）
├── single.ts             # 单用户账号创建与密码哈希
└── multi.ts              # 多用户 OIDC 配置保存

web/
└── setup.ts              # /setup 页面 HTML 生成

tests/
└── setup.test.ts         # 安装引导单元测试
```

### 阶段 O2：源站连接配置

```
src/source/
├── config.ts             # 源站连接配置读写（instance.json）
├── errors.ts             # 统一错误码定义
└── verify.ts             # skey 校验（调用 /v1/agent/self）

web/
└── admin-source.ts       # 后台"源站连接"页面 HTML

tests/
└── source-config.test.ts # 源站连接配置单元测试
```

### 阶段 O3：源站代理客户端

```
src/source/
├── client.ts             # 代理客户端核心（所有 source* 函数）
├── routes.ts             # 路由适配层（Agent、媒体、LLM）
├── types.ts              # 源站协议类型定义
└── stream.ts             # SSE 流式转发工具

tests/
├── mock-source/
│   ├── server.ts         # Mock 源站服务器
│   ├── skeys.json        # 测试用 skey 数据
│   └── scenarios/        # 各种测试场景
└── source-client.test.ts # 代理客户端单元测试
```

### 阶段 O5：文档

```
docs/
├── DEPLOYMENT.md         # 部署指南
├── SOURCE_PROXY.md       # 源站代理架构说明
└── SECURITY.md           # 安全策略（更新）

IMPLEMENTATION_PLAN.md    # 实施计划（本仓库）
IMPLEMENTATION_CHECKLIST.md  # 验收检查表
FILE_CHANGES.md           # 本文件
```

---

## 2. 修改文件

### 阶段 O1：安装引导与本地认证

#### `src/mode.ts`
**变更内容：**
```typescript
// 新增函数
export function isInitialized(): boolean
export function requireSetup(): boolean

// 修改函数
export function runMode(): RunMode  // 从 instance.json 读取，不再自动推断
```

**原因：** 增加安装状态检查，模式从配置文件读取而非环境变量推断

---

#### `src/auth/standalone.ts`
**变更内容：**
```typescript
// 删除自动 signIn 逻辑（第 99-143 行）
// 新增密码登录处理
export async function standalonePasswordLogin(ctx: Ctx): Promise<boolean>
export async function standaloneLoginPage(ctx: Ctx): Promise<void>
```

**原因：** 从"无密码自动 owner"改为真正的密码登录

**删除代码：**
- 第 99-143 行：`standaloneLogin()` 中的自动 signIn
- 第 56 行：`owner()` 函数中的自动创建用户

**新增代码：**
- 密码验证：`verifyPassword(username, password)`
- 密码哈希：使用 `crypto.scrypt`

---

#### `src/config.ts`
**变更内容：**
```typescript
// 新增配置读取
export interface InstanceConfig {
  initialized: boolean
  mode: 'single' | 'multi'
  sourceBaseUrl?: string
  sourceKeyId?: string
  sourceSkeyCiphertext?: string
  sourceSkeyUpdatedAt?: number
  createdAt: number
}

export function instanceConfig(): InstanceConfig
export function sourceConfig(): SourceConfig | null
```

**原因：** 增加实例配置和源站连接配置读取

---

#### `src/server.ts`
**变更内容：**
- 第 ~100 行：增加 `/setup` 路由检查
- 第 ~3000 行：增加 `/admin/source` 路由
- 第 ~3100 行：增加 `/api/admin/source` 路由
- 未初始化实例：所有页面重定向到 `/setup`

**原因：** 增加安装引导和源站连接管理入口

---

### 阶段 O2：源站连接配置

#### `web/account.ts`
**变更内容：**
```typescript
// 后台菜单增加"源站连接"
const adminMenu = [
  { path: '/account', label: '账号设置' },
  { path: '/admin/source', label: '源站连接' },  // 新增
  { path: '/admin/users', label: '用户管理' },
  // ...
]
```

**原因：** 后台增加源站连接入口

---

### 阶段 O3：源站代理客户端

#### `src/domain/agent.ts`
**变更内容：**
```typescript
// 第 ~2600 行：agentConverse() 中的 LLM 调用
// 原代码：
import { respond } from '../gateway/llm.ts'
const response = await respond(input)

// 新代码：
import { sourceLlmResponses } from '../source/client.ts'
const response = await sourceLlmResponses(input)
```

**原因：** Agent 中转改为调用源站代理

**影响范围：** 所有调用 `gateway/llm.ts` 的地方

---

#### `src/domain/run.ts`
**变更内容：**
```typescript
// 第 ~500 行：生成下单
// 原代码：
import { produceImage } from '../pipeline/generate.ts'
const jobId = await produceImage(params)

// 新代码：
import { sourceMediaRequest } from '../source/client.ts'
const result = await sourceMediaRequest('/v1/images', {
  method: 'POST',
  body: JSON.stringify(params)
})
```

**原因：** 生成下单改为调用源站媒体接口

**影响范围：** `produceImage`、`produceVideo`、`produceAudio` 所有调用点

---

#### `src/pipeline/generate.ts`
**变更内容：**
```typescript
// 整个文件改造：
// 1. 删除直接调用 gateway/client.ts
// 2. 改为调用 source/client.ts
// 3. 保留本地任务状态管理
// 4. 保留 mediaScheduler 轮询逻辑

// 示例：
// 原代码：
import { createOrder } from '../gateway/client.ts'
const { jobId } = await createOrder(input)

// 新代码：
import { sourceMediaRequest } from '../source/client.ts'
const { jobId } = await sourceMediaRequest('/v1/images', {
  method: 'POST',
  body: JSON.stringify(input)
})
```

**原因：** 生成流水线改为调用源站

---

### 阶段 O4：业务路由迁移

#### `src/server.ts` (大量路由修改)

**修改路由清单：**

```typescript
// POST /api/agent
// 原代码：调用 domain/agent.ts -> gateway/llm.ts
// 新代码：调用 domain/agent.ts -> source/client.ts
// 修改位置：第 ~2600 行

// POST /api/images
// 原代码：调用 pipeline/generate.ts -> gateway/client.ts
// 新代码：调用 source/client.ts
// 修改位置：第 ~3500 行

// POST /api/videos
// 类似上面
// 修改位置：第 ~3600 行

// GET /api/models
// 原代码：调用 gateway/client.ts discover()
// 新代码：调用 sourceModels()
// 修改位置：第 ~2800 行

// GET /api/orders/:id
// 原代码：调用 gateway/client.ts getOrder()
// 新代码：调用 sourceMediaRequest('/v1/orders/:id')
// 修改位置：第 ~3700 行
```

**通用模式：**
```typescript
// 在每个 AI/Agent/媒体路由开头增加源站连接检查
const sourceConn = sourceConfig()
if (!sourceConn || !sourceConn.skey) {
  return json(res, SOURCE_NOT_CONFIGURED_ERROR, 503)
}
```

---

### 阶段 O5：文档更新

#### `README.md`
**删除章节：**
- "不配 OIDC 时自动进单机版"（第 8 行）
- "key 可以在「后台管理 → 密钥」里填"（第 9 行）
- "key 和充值：到 https://webdev.popx.com 注册账号、创建 key、充值"（第 10 行）

**新增章节：**
```markdown
## 首次安装

1. 启动服务：
   ```bash
   docker compose up -d
   # 或
   npm start
   ```

2. 打开 http://localhost:3000，进入首次安装引导：
   - 选择部署模式：单用户或多用户
   - 单用户：设置所有者账号和密码（最少 12 位）
   - 多用户：配置 PopX OIDC 参数

3. 登录后，到"后台管理 → 源站连接"配置官方源站：
   - 源站地址：`https://源站域名`
   - skey：从官方源站 Agent 管理页面获取

注意：
- 安装过程不会自动生成 skey
- 开源站不保存供应商密钥，所有 AI 请求由源站执行
```

---

#### `.env.example`
**删除变量：**
```bash
# ── 删除这些行 ──
POPX_API_BASE=https://gpt-image-2.cdn.popx.com
# POPX_GENERATION_API_KEY=

LLM_BASE_URL=https://ai.popx.com/v1
# LLM_API_KEY=
# LLM_MODEL=
# LLM_DEFAULT_API_KEY=
# LLM_HIGH_API_KEY=

# QWEN_IMAGE_BASE=
# QWEN_IMAGE_API_KEY=
# POPX_PROVIDERS=./my-providers/comfyui.ts
```

**新增变量：**
```bash
# ── 源站连接（优先在后台管理页面配置，不要写在这里）
# POPX_SOURCE_BASE_URL=https://源站域名
# POPX_SOURCE_SKEY=skey_live_...
```

---

#### `DATA_FLOW.md`
**完全重写**，新内容：
```markdown
# PopxTV 开源站数据流

## 总体架构

```
┌─────────────┐
│  浏览器 UI  │
└──────┬──────┘
       │ HTTPS (Cookie 会话)
       ▼
┌─────────────────────────────┐
│  开源站后端 (PopxTV-OSS)     │
│  - 本地认证（single/multi）  │
│  - 项目/画布/会话管理        │
│  - 源站代理客户端            │
└──────┬──────────────────────┘
       │ HTTPS (Bearer skey)
       ▼
┌─────────────────────────────┐
│  官方源站 (PopxTV)           │
│  - Agent/LLM 代理           │
│  - 媒体生成代理              │
│  - 真实供应商凭据            │
└──────┬──────────────────────┘
       │ 供应商 API
       ▼
┌─────────────────────────────┐
│  AI 供应商                   │
│  - Claude / GPT / ...       │
│  - 图片/视频生成服务         │
└─────────────────────────────┘
```

## 关键原则

1. **浏览器不接触 skey**：所有源站请求由开源站后端发起
2. **开源站不保存供应商密钥**：只保存源站下发的 skey
3. **源站是唯一 AI 入口**：开源站不直连任何供应商
4. **安装不生成 skey**：由管理员在后台手工配置

## 数据流详解

[... 重写所有章节，去掉供应商直连部分 ...]
```

---

## 3. 删除文件

### 阶段 O4：删除供应商直连模块

```
src/gateway/
├── llm.ts                    # 删除（LLM 直连）
├── client.ts                 # 删除（生成网关直连）
├── qwen-image.ts             # 删除（Qwen 直连）
├── byteplus-image.ts         # 删除（BytePlus 直连）
├── direct-seedance.ts        # 删除（Seedance 直连）
├── minimax.ts                # 删除（MiniMax 直连）
├── providers.ts              # 删除（provider 插件）
├── load-providers.ts         # 删除
├── image-pricing.ts          # 删除（直连价格计算）
└── seedance.ts               # 删除（Seedance 适配）

src/auth/
└── credentials-route.ts      # 删除（供应商 key 管理）

src/
└── credentials.ts            # 删除（供应商 key 存储）
```

**删除策略：**
1. 先标记为 `@deprecated`，增加迁移提示
2. 所有调用点改为 `src/source/client.ts` 后再删除
3. Git 保留历史记录，不使用 `git rm --cached`

**保留文件（不删除）：**
```
src/gateway/
├── catalog.ts                # 保留（可能有通用逻辑）
├── limits.ts                 # 保留（限制检查）
├── media-download.ts         # 保留（下载工具）
├── media-scheduler.ts        # 保留（任务轮询）
├── params.ts                 # 保留（参数验证）
├── storage.ts                # 保留（存储接口）
└── types.ts                  # 保留（类型定义）
```

---

## 4. 依赖变更

### 删除的 npm 包（待确认）

检查是否仅用于直连供应商，如果是则删除：

```json
// package.json
{
  "dependencies": {
    // 可能删除的包（需逐个确认用途）
    // "@anthropic-ai/sdk": "...",  // 如果只用于 LLM 直连
    // "openai": "...",              // 如果只用于 LLM 直连
  }
}
```

**删除流程：**
1. `grep -r "package-name" src/` 确认无其他用途
2. `npm uninstall package-name`
3. `npm audit` 检查安全漏洞
4. 更新 `package-lock.json`

### 新增的 npm 包（可能）

```json
{
  "devDependencies": {
    "supertest": "^6.3.3",      // API 测试
    "express": "^4.18.2"        // Mock 源站服务器（仅 tests/）
  }
}
```

---

## 5. 环境变量变更对照表

| 旧变量 | 新变量 | 变更说明 |
|--------|--------|---------|
| `POPX_API_BASE` | ❌ 删除 | 不再直连生成网关 |
| `POPX_GENERATION_API_KEY` | ❌ 删除 | 不再保存供应商 key |
| `LLM_BASE_URL` | ❌ 删除 | 不再直连 LLM 中转 |
| `LLM_API_KEY` | ❌ 删除 | 不再保存 LLM key |
| `QWEN_IMAGE_BASE` | ❌ 删除 | 不再支持 Qwen 直连 |
| `QWEN_IMAGE_API_KEY` | ❌ 删除 | 不再保存 Qwen key |
| `POPX_PROVIDERS` | ❌ 删除 | 不再支持 provider 插件 |
| - | `POPX_SOURCE_BASE_URL` | ✅ 新增（源站地址） |
| - | `POPX_SOURCE_SKEY` | ✅ 新增（源站 key，可选） |
| `POPX_MODE` | `POPX_MODE` | ✅ 保留（但从配置文件读取） |
| `STANDALONE_PASSWORD` | `STANDALONE_PASSWORD` | ❌ 删除（改用所有者密码） |
| `OIDC_*` | `OIDC_*` | ✅ 保留（多用户模式） |

---

## 6. 数据库迁移

### 新增表

#### `instance_config`（可能使用文件代替）
如果使用 SQLite 而非 `instance.json`：
```sql
CREATE TABLE instance_config (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updatedAt INTEGER NOT NULL
);
```

#### `owner_credentials`（单用户密码）
```sql
CREATE TABLE owner_credentials (
  id INTEGER PRIMARY KEY CHECK (id = 1),  -- 单行表
  username TEXT NOT NULL,
  passwordHash TEXT NOT NULL,
  salt TEXT NOT NULL,
  hashParams TEXT NOT NULL,  -- JSON: {N, r, p}
  createdAt INTEGER NOT NULL,
  updatedAt INTEGER NOT NULL
);
```

### 修改表

#### `users` 表
可能需要增加：
```sql
ALTER TABLE users ADD COLUMN passwordHash TEXT;
ALTER TABLE users ADD COLUMN passwordSalt TEXT;
```

---

## 7. Git 提交策略

### 分支结构
```
master
  └─ feature/source-proxy-architecture
       ├─ stage-o1  (tag)
       ├─ stage-o2  (tag)
       ├─ stage-o3  (tag)
       ├─ stage-o4  (tag)
       └─ stage-o5  (tag)
```

### 提交规范
```
feat(setup): 实现首次安装引导页面
feat(auth): 单用户密码登录
feat(source): 源站连接配置
feat(source): 源站代理客户端核心
refactor(agent): 迁移到源站代理
refactor(gateway): 删除供应商直连模块
docs: 更新 README 和 DATA_FLOW
test: 增加源站代理单元测试
```

### 提交顺序
1. 每个阶段在独立 commit
2. 每个文件一个 commit，方便回退
3. 测试与实现在同一 commit
4. 删除文件单独 commit，便于审查

---

## 8. Code Review 检查点

### 安全检查
- [ ] 密码明文不出现在日志
- [ ] skey 不出现在响应、日志、错误页
- [ ] 密码哈希使用安全参数
- [ ] 环境变量不包含真实凭据
- [ ] `instance.json` 权限为 600

### 功能检查
- [ ] 所有 AI 路由已迁移到 source client
- [ ] 未配置源站时返回明确错误
- [ ] 源站超时不重复 POST
- [ ] SSE 流式转发正常
- [ ] 本地业务不受影响

### 代码质量
- [ ] TypeScript 无错误
- [ ] ESLint 通过
- [ ] 无 TODO 或 FIXME
- [ ] 注释清晰完整
- [ ] 测试覆盖关键路径

---

**最后更新：** 2026-10-28  
**文件总数：** 新增 ~20 个，修改 ~15 个，删除 ~15 个
