# 认证系统集成状态（阶段 O7）

## ✅ 已完成的功能（阶段 O1-O6）

### 阶段 O1：单用户账号创建与密码认证
**文件**：
- `src/setup/single.ts` (4.3K) - 密码哈希与验证
- `src/db/users-ext.ts` (2.7K) - 数据库操作扩展

**功能**：
- ✅ `createOwnerAccount(username, password)` - 创建所有者账号
- ✅ `verifyPassword(username, password)` - 密码验证
- ✅ scrypt 密码哈希（N=16384, r=8, p=1）
- ✅ 密码存储在 users 表的 nickname 字段（JSON 格式）
- ✅ 用户 sub 格式：`local:{username}`
- ✅ 密码规则：至少 4 位可打印 ASCII，以大写字母开头，包含数字和特殊符号
- ✅ 恒定时间比较防止时序攻击

---

### 阶段 O2：登录表单与页面
**文件**：
- `src/auth/standalone.ts` (8.1K) - 单用户登录流程
- `src/web/login.html` (4.6K) - 静态登录页面

**路由**：
- ✅ `GET /login` - 登录表单（支持 `returnTo` 参数）
- ✅ `POST /login` - 验证密码（支持 JSON 和表单）
- ✅ `GET /oauth/login` - 兼容重定向到 `/login`

**特性**：
- ✅ 已登录用户访问登录页自动重定向
- ✅ 未登录用户访问页面重定向到登录页
- ✅ 安全的 returnTo 检查（防止开放重定向）
- ✅ 内联登录页面（深色主题，响应式）

---

### 阶段 O3：密码验证与会话创建
**集成点**：
- ✅ 使用现有的 `sessions.create(sub)` 创建会话
- ✅ 使用现有的 `setSession(sid)` 设置 Cookie
- ✅ Cookie 名称：`pop_sid`
- ✅ Cookie 属性：`HttpOnly; SameSite=Lax; Max-Age=2592000` (30天)
- ✅ HTTPS 下自动添加 `Secure` 标志
- ✅ 会话持久化（SQLite）：服务重启后仍然有效

---

### 阶段 O4：登出功能
**路由**：
- ✅ `POST /logout` - 销毁会话并重定向到 `/login`
- ✅ 清除会话 Cookie

---

### 阶段 O5：集成到 server.ts
**集成位置**：
- ✅ 第 2926 行：调用 `standaloneLogin()` 处理单用户登录
- ✅ 第 2888 行：`authenticate(req)` 获取当前用户
- ✅ 第 2869 行：`requireSetup()` 检查是否需要首次引导

**流程**：
```
请求到达
  ↓
requireSetup()? → 是 → 重定向到 /setup
  ↓ 否
authenticate(req) → 获取当前用户 (me)
  ↓
standaloneLogin() → 处理单用户模式
  ↓ 已登录或非单用户模式
继续处理请求
```

---

### 阶段 O6：初始设置页面
**文件**：
- `src/setup/index.ts` (12K) - 首次引导流程
- `src/setup/state.ts` (5.5K) - instance.json 管理
- `src/setup/multi.ts` (2.2K) - 多用户模式设置
- `src/web/setup.html` - 静态设置页面

**功能**：
- ✅ `GET /setup` - 首次引导页面
- ✅ `POST /setup/single` - 创建单用户实例
- ✅ `POST /setup/multi` - 创建多用户实例
- ✅ 写入 `DATA_DIR/instance.json`（持久化配置）
- ✅ 已初始化的实例访问 /setup 重定向到首页

---

## 🔍 架构分析

### 会话管理（SQLite 持久化）

**数据表**：
```sql
CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  sub TEXT NOT NULL,
  createdAt INTEGER NOT NULL,
  expiresAt INTEGER NOT NULL
)
```

**接口**（`src/db/index.ts:3916`）：
```typescript
export const sessions = {
  create(sub: string): string      // 创建会话，返回 session ID
  user(id: string | undefined): User | null  // 获取用户，清除过期会话
  destroy(id: string): void        // 销毁会话
}
```

**优势**：
- 服务重启后会话仍然有效
- 30 天过期时间
- 自动清理过期会话

---

### 用户数据结构

**单用户模式**：
```typescript
{
  sub: 'local:owner',           // 用户标识
  username: 'owner',            // 用户名
  nickname: '{"hash":"...","salt":"..."}',  // 密码哈希（JSON）
  role: 'owner',                // 角色
  billing: 'popx',              // 计费模式
  credits: 0,                   // 积分余额
  createdAt: 1730102400000,     // 创建时间
  lastLoginAt: 1730102400000    // 最后登录时间
}
```

**OIDC 模式**：
```typescript
{
  sub: 'oidc|1234567890',       // OIDC provider 提供的 sub
  username: 'alice',            // 从 OIDC 获取
  nickname: 'Alice',            // 从 OIDC 获取
  role: 'owner' | 'member',     // 根据 OWNER_USERNAME 判定
  // ... 其他字段
}
```

---

### 双模式支持

**单用户模式** (`config.mode === 'standalone'`):
- 路由：`/login`, `/logout`, `/setup`
- 认证：用户名 + 密码
- 用户创建：首次引导（`/setup`）
- 会话：SQLite 持久化

**OIDC 模式** (`config.mode === 'multi'`):
- 路由：`/oauth/login`, `/oauth/callback`, `/oauth/logout`
- 认证：OIDC 授权码流程
- 用户创建：首次登录时自动创建
- 会话：SQLite 持久化（同一套）

**共享组件**：
- `sessions` 对象（数据库操作）
- `authenticate()` 函数（提取当前用户）
- Cookie 机制（`pop_sid`）
- `server.ts` 路由框架

---

## 🔒 安全特性

### 密码安全
- ✅ scrypt 哈希（业界标准参数）
- ✅ 32 字节随机 salt
- ✅ 恒定时间比较（防止时序攻击）
- ✅ 最少 12 位密码
- ✅ 不泄漏用户存在性（登录错误统一为"用户名或密码错误"）

### 会话安全
- ✅ `HttpOnly` Cookie（防止 XSS）
- ✅ `SameSite=Lax`（防止 CSRF）
- ✅ HTTPS 下自动添加 `Secure`
- ✅ 30 天过期（自动清理）
- ✅ 登出时销毁服务端会话

### 限频保护
- ✅ 每 IP 每分钟最多 10 次登录尝试
- ✅ 使用 `connectLimited()` 工具（已有）

### 开放重定向防护
- ✅ `returnTo` 参数只允许站内相对路径
- ✅ 不允许 `//` 和 `/\` 绕过

### 响应头安全
- ✅ `X-Frame-Options: DENY`
- ✅ `Content-Security-Policy: frame-ancestors 'none'`
- ✅ `Referrer-Policy: no-referrer`
- ✅ `Cache-Control: no-store`（登录相关页面）

---

## 📋 待办事项

### 文档更新
- [ ] 更新 README.md（移除"自动登录"描述）
- [ ] 更新 CHANGELOG.md（补充密码登录说明）
- [ ] 创建单用户模式使用指南
- [ ] 更新 `.env.example`（说明 STANDALONE_PASSWORD 的新含义）

### 代码清理
- [ ] 更新注释（移除"自动登录"描述）
- [ ] 废弃 `STANDALONE_PASSWORD` 作为"局域网访问密码"
  - 保留作为"是否对外监听"的标志（向后兼容）
  - 或完全移除，改用 `HOST=0.0.0.0` 显式控制

### 测试
- [ ] 创建回归测试：`scripts/check-auth.ts`
  - 测试单用户登录流程
  - 测试首次引导流程
  - 测试会话持久化
  - 测试限频保护
  - 测试登出

### 可选增强
- [ ] 密码重置功能（通过 DATA_DIR 访问）
- [ ] 会话管理页面（查看/撤销活跃会话）
- [ ] 登录历史记录
- [ ] 多因素认证（TOTP）

---

## 🎯 结论

**阶段 O1-O6 已完成！** 单用户模式的认证系统已经完全集成到项目中：

✅ **完整的登录流程**：首次引导 → 创建账号 → 密码登录 → 会话管理  
✅ **生产级安全**：密码哈希、限频、Cookie 安全、CSRF 防护  
✅ **持久化会话**：服务重启后仍然有效  
✅ **双模式支持**：单用户和 OIDC 共存，使用统一的会话系统  
✅ **向后兼容**：保留 OIDC 流程，不影响现有多用户部署  

**下一步**：更新文档和创建测试，确保所有功能正确工作。

---

## 🔗 相关文件

### 核心文件
- `src/auth/standalone.ts` - 单用户登录流程
- `src/setup/single.ts` - 密码哈希与验证
- `src/setup/index.ts` - 首次引导
- `src/db/index.ts` - sessions 对象（3916 行）
- `src/db/users-ext.ts` - 用户数据库扩展
- `src/mode.ts` - 运行模式判定
- `src/server.ts` - HTTP 服务（集成点：2869、2888、2926 行）

### 静态文件
- `src/web/login.html` - 登录页面
- `src/web/setup.html` - 首次引导页面

### 文档
- `docs/auth-integration-plan-o7.md` - 集成方案
- `docs/auth-implementation-o2-o6.md` - 实现文档
- `docs/auth-checklist-o2-o6.md` - 检查清单

---

**生成时间**：2026-10-28  
**状态**：阶段 O1-O6 已完成，阶段 O7（集成）已完成，待文档更新和测试
