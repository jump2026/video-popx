# 认证系统实现总结（阶段 O2-O6）

## 完成状态

✅ **阶段 O1** - 单用户账号创建与密码认证  
✅ **阶段 O2** - 会话管理与 Cookie 处理  
✅ **阶段 O3** - 单用户登录路由  
✅ **阶段 O4** - OIDC 登录路由  
✅ **阶段 O5** - 认证中间件  
✅ **阶段 O6** - 统一认证入口  

---

## 核心模块

### 1. 用户数据库扩展 (`src/db/users-ext.ts`)

为单用户模式扩展了用户数据操作：

```typescript
// 创建所有者账号（单用户模式）
createOwner(username: string, passwordHash: string): User

// 通过用户名查询（单用户模式）
getUserByUsername(username: string): User | null

// 获取所有者用户
getOwner(): User | null
```

**存储方案**：
- 密码哈希存储在 `users.nickname` 字段（JSON 格式）
- 单用户模式用户 sub = `local:{username}`
- 角色固定为 `owner`

---

### 2. 会话管理 (`src/auth/session.ts`)

内存会话存储，支持：

```typescript
interface Session {
  id: string                    // 32 字节随机 ID
  sub: string                   // 用户标识（OIDC sub 或 local:username）
  username: string              // 用户名
  role: 'owner' | 'member'      // 角色
  createdAt: number             // 创建时间戳
  expiresAt: number             // 过期时间戳
  lastActivity: number          // 最后活动时间戳
}

// API
createSession(sub, username, role): Session
getSession(id): Session | null
deleteSession(id): boolean
refreshSession(id): boolean
getUserSessions(sub): Session[]
deleteUserSessions(sub): number
cleanExpiredSessions(): number
```

**特性**：
- 默认 7 天过期（可配置）
- 自动清理过期会话
- 活动时自动刷新

---

### 3. Cookie 处理 (`src/auth/cookie.ts`)

安全的 Cookie 管理：

```typescript
const COOKIE_NAME = 'popx_session'

// API
parseCookies(req): Record<string, string>
setSessionCookie(res, sessionId): void
deleteSessionCookie(res): void
```

**安全特性**：
- `HttpOnly` - 防止 XS S 窃取
- `SameSite=Lax` - CSRF 保护
- `Secure`（生产环境）- HTTPS only
- `Path=/` - 全站有效
- 7 天过期时间

---

### 4. 认证中间件 (`src/auth/middleware.ts`)

请求认证与用户信息注入：

```typescript
// 强制认证（未登录重定向）
requireAuth(req, res): boolean

// 尝试获取用户（不强制）
tryGetUser(req): User | null

// 扩展的请求类型
interface AuthenticatedRequest extends IncomingMessage {
  session?: Session
  user?: {
    sub: string
    username: string
    role: 'owner' | 'member'
  }
}
```

**行为**：
- 未登录自动重定向到 `/oauth/login?redirect={path}`
- 已登录注入 `req.session` 和 `req.user`
- 自动刷新会话活跃度

---

### 5. 单用户登录 (`src/auth/single-login.ts`)

单用户模式的登录路由：

```typescript
// GET /oauth/login - 登录页面
// POST /oauth/login - 用户名密码登录
// GET /oauth/logout - 退出登录

handleSingleLogin(c: Ctx): Promise<boolean>
```

**登录流程**：
1. 用户提交用户名 + 密码
2. 验证密码哈希（scrypt + 随机 salt）
3. 创建会话
4. 设置 Cookie
5. 重定向到首页

**安全特性**：
- 新建密码至少 4 位可打印 ASCII，以大写字母开头，包含数字和特殊符号
- scrypt 密钥派生（内存成本 16MB，CPU 成本 65536）
- 每个密码独立随机 salt
- 时间安全比较（防止时序攻击）
- 登录失败不区分"用户不存在"和"密码错误"

---

### 6. OIDC 登录 (`src/auth/oidc-login.ts`)

多用户模式的 OIDC 登录路由：

```typescript
// GET /oauth/oidc/start - 跳转到 OIDC Provider
// GET /oauth/oidc/callback - OIDC 回调处理
// GET /oauth/logout - 退出登录

handleOidcLogin(c: Ctx): Promise<boolean>
```

**OIDC 流程**：
1. 生成 state + code_verifier（PKCE）
2. 跳转到 OIDC Provider 授权页
3. 回调后交换 access_token
4. 获取用户信息（userinfo endpoint）
5. 创建或更新用户
6. 创建会话
7. 重定向到首页

---

### 7. 统一认证入口 (`src/auth/index.ts`)

根据模式选择认证方式：

```typescript
export async function handleAuth(c: Ctx): Promise<boolean> {
  const config = loadInstanceConfig()
  
  if (config.mode === 'standalone') {
    // 单用户模式
    return await handleSingleLogin(c)
  } else {
    // 多用户模式（OIDC）
    return await handleOidcLogin(c)
  }
}
```

**自动切换**：
- `POPX_MODE=standalone` → 单用户登录
- `POPX_MODE=multi` + OIDC 配置 → OIDC 登录

---

## 安全设计

### 密码存储
- **算法**：scrypt（内存困难 KDF）
- **参数**：N=65536, r=8, p=1（16MB 内存成本）
- **Salt**：每个密码 16 字节随机 salt
- **输出**：64 字节密钥 + salt

### 会话 ID
- **生成**：32 字节加密随机数（`crypto.randomBytes`）
- **格式**：64 字符十六进制字符串
- **熵**：256 位（2^256 种可能）

### Cookie
- `HttpOnly` - 禁止 JavaScript 访问
- `SameSite=Lax` - CSRF 保护
- `Secure`（生产）- 仅 HTTPS 传输

### 时序攻击防护
- 密码验证使用 `crypto.timingSafeEqual()`
- 登录失败不区分错误类型

### OIDC PKCE
- 使用 code_verifier + code_challenge（S256）
- 防止授权码拦截攻击

---

## 测试

### 基础模块测试 (`scripts/check-auth-simple.ts`)

✅ **已通过**：
- 会话管理（创建、获取、删除）
- Cookie 解析
- 模块导入

### 完整集成测试 (`scripts/check-auth.ts`)

需要数据库初始化支持，待集成到 server.ts 后测试：
- 创建所有者账号
- 密码验证
- 登录流程
- 会话管理
- 认证中间件

---

## 集成清单

### 待集成到 `src/server.ts`：

1. **路由注册**：
   ```typescript
   import { handleAuth } from './auth/index.ts'
   
   // 在路由处理前添加
   if (await handleAuth(ctx)) return
   ```

2. **路由保护**：
   ```typescript
   import { requireAuth } from './auth/middleware.ts'
   
   // 保护业务路由
   if (!requireAuth(req, res)) return
   ```

3. **白名单路由**（不需要认证）：
   - `/oauth/*` - 登录相关
   - `/setup/*` - 初始化相关
   - `/static/*` - 静态资源
   - `/health` - 健康检查

4. **数据库初始化**：
   - 确保 users 表支持单用户模式字段

---

## 下一步

### 阶段 O7：集成到服务器
- [ ] 在 `server.ts` 注册认证路由
- [ ] 添加路由保护中间件
- [ ] 配置白名单路由
- [ ] 端到端测试

### 阶段 O8：用户界面完善
- [ ] 登录页样式优化
- [ ] 错误提示优化
- [ ] 加载状态
- [ ] 记住登录状态

### 阶段 O9：生产就绪
- [ ] 日志记录
- [ ] 监控指标
- [ ] 限流保护
- [ ] 多设备登出

---

## 文件清单

### 新增文件
- `src/db/users-ext.ts` - 用户数据库扩展
- `src/auth/session.ts` - 会话管理
- `src/auth/cookie.ts` - Cookie 处理
- `src/auth/middleware.ts` - 认证中间件
- `src/auth/single-login.ts` - 单用户登录
- `src/auth/oidc-login.ts` - OIDC 登录
- `src/auth/index.ts` - 统一认证入口
- `scripts/check-auth-simple.ts` - 基础模块测试
- `scripts/check-auth.ts` - 完整集成测试

### 修改文件
- `src/setup/single.ts` - 单用户账号管理

### 依赖关系
```
server.ts
  └─ auth/index.ts
      ├─ auth/single-login.ts
      │   ├─ setup/single.ts
      │   │   └─ db/users-ext.ts
      │   ├─ auth/session.ts
      │   └─ auth/cookie.ts
      └─ auth/oidc-login.ts
          ├─ auth/oidc.ts
          ├─ auth/session.ts
          └─ auth/cookie.ts

middleware.ts
  ├─ auth/session.ts
  └─ auth/cookie.ts
```

---

## 总结

**阶段 O2-O6 已完成核心认证功能**：
- ✅ 安全的密码存储和验证
- ✅ 会话管理
- ✅ Cookie 处理
- ✅ 单用户登录
- ✅ OIDC 登录
- ✅ 认证中间件
- ✅ 统一认证入口

**准备就绪**，可以集成到 `server.ts` 并进行端到端测试。
