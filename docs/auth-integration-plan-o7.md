# 认证系统集成方案（阶段 O7）

## 集成策略

### 方案选择：扩展现有数据库会话系统

**原因**：
1. 现有系统已基于 SQLite 实现持久化会话
2. 30 天过期时间适合生产使用
3. 服务重启后会话仍然有效（更好的用户体验）
4. 现有代码已依赖 `sessions.create()` / `sessions.user()` / `sessions.destroy()` 接口

**修改范围**：
- ✅ 保留现有 `sessions` 对象（src/db/index.ts）
- ✅ 扩展 users 表支持单用户模式
- ✅ 添加登录路由处理
- ✅ 添加认证中间件

---

## 集成步骤

### 步骤 1：数据库迁移（已完成 ✓）

已有的 users 表使用 `sub` 作为主键，支持 OIDC。单用户模式使用：
- `sub = 'local:{username}'`
- 密码哈希存储在 `nickname` 字段（JSON 格式）
- `role = 'owner'`

### 步骤 2：添加登录路由到 server.ts

在 server.ts 中添加路由处理：

```typescript
// ================================================================
// 阶段 O2-O6：认证路由（登录/登出）
// ================================================================
if (path.startsWith('/oauth/')) {
  const handled = await handleAuthRoutes({
    req, res, url, path, method,
    readJson, json,
    sessions,  // 使用现有的 sessions 对象
    users,     // 使用现有的 users 对象
  })
  if (handled) return
}
```

### 步骤 3：添加路由保护

在需要认证的路由前添加：

```typescript
// 白名单路由（不需要认证）
const whitelistedPaths = [
  '/oauth/',
  '/setup/',
  '/assets/',
  '/fonts/',
  '/health',
]

const isWhitelisted = whitelistedPaths.some(prefix => 
  prefix.endsWith('/') ? path.startsWith(prefix) : path === prefix
)

if (!isWhitelisted && !me) {
  // 未登录，重定向到登录页
  const redirectUrl = encodeURIComponent(path + url.search)
  res.writeHead(302, { 
    location: `/oauth/login?redirect=${redirectUrl}`,
    'cache-control': 'no-store'
  })
  res.end()
  return
}
```

### 步骤 4：简化认证模块

由于使用现有的 `sessions` 对象，我们的认证模块需要简化为：

**简化版 handleAuthRoutes（适配现有系统）**：
- 接收现有的 `sessions` 和 `users` 对象
- 调用 `sessions.create(sub)` 创建会话
- 调用 `sessions.destroy(id)` 销毁会话
- 设置 Cookie 名称为 `pop_sid`（与现有系统一致）

---

## 修改清单

### 新增文件
- [x] `src/auth/routes.ts` - 统一认证路由处理（简化版）
- [ ] `src/auth/middleware-compat.ts` - 与现有系统兼容的中间件

### 修改文件
- [ ] `src/server.ts` - 添加认证路由和保护
- [ ] `src/setup/single.ts` - 确保与 db/index.ts 集成

### 弃用文件（不再需要）
- `src/auth/session.ts` - 使用数据库版本
- `src/auth/cookie.ts` - 使用 server.ts 现有的 Cookie 处理
- `src/auth/middleware.ts` - 需要适配现有的 `authenticate()` 函数

---

## 现有系统分析

### Cookie 处理（server.ts）

```typescript
// 949行：Cookie 名称
const SESSION_COOKIE = 'pop_sid'

// 1160行：设置 Cookie
`${SESSION_COOKIE}=${id}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${30 * 86400}` +
  (req.socket.encrypted ? '; Secure' : '')

// 3081行：删除 Cookie
'set-cookie': `${SESSION_COOKIE}=; Path=/; HttpOnly; Max-Age=0`
```

### 认证函数（server.ts:969）

```typescript
function authenticate(req: IncomingMessage): {
  user: User | null
  viaToken: boolean
  token: string | null
  grant?: { id: string; scopes: string[] }
}
```

流程：
1. 检查 MCP dispatch 头
2. 检查媒体签名
3. 检查上传签名
4. **检查会话 Cookie** ← 这里是我们的集成点
5. 检查 Bearer token

### 已有会话对象（db/index.ts:3916）

```typescript
export const sessions = {
  create(sub: string): string
  user(id: string | undefined): User | null
  destroy(id: string): void
}
```

---

## 集成点

### 1. 登录路由（新增）

**位置**：server.ts 第 2887 行之后（setup 处理之后）

```typescript
// 阶段 O2-O6：认证路由
if (path.startsWith('/oauth/')) {
  // 处理登录/登出
}
```

### 2. 路由保护（修改）

**位置**：server.ts 第 2888 行（authenticate 调用之后）

添加未登录重定向逻辑。

### 3. Cookie 处理（复用）

**位置**：server.ts 现有的 Cookie 设置代码

统一使用 `SESSION_COOKIE = 'pop_sid'`。

---

## 兼容性考虑

### OIDC 模式（已有）
- 使用 OIDC 流程登录
- `sub` 来自 OIDC provider
- 调用 `sessions.create(sub)` 创建会话

### 单用户模式（新增）
- 用户名密码登录
- `sub = 'local:{username}'`
- 调用 `sessions.create(sub)` 创建会话

### 两种模式统一
- 都使用同一个 `sessions` 对象
- 都使用同一个 `SESSION_COOKIE`
- 都使用同一个 `authenticate()` 函数

---

## 下一步

1. 创建简化的 `src/auth/routes.ts`
2. 修改 `src/server.ts` 添加路由
3. 测试端到端流程

---

## 优势

✅ **最小侵入**：只添加路由，不改现有认证逻辑  
✅ **持久化会话**：服务重启后会话仍然有效  
✅ **统一接口**：OIDC 和单用户模式使用相同的 sessions 对象  
✅ **向后兼容**：不影响现有 OIDC 登录流程  
✅ **生产就绪**：基于已测试的数据库会话系统
