# 验收检查清单

**分支：** `feature/source-proxy-architecture`  
**更新：** 2026-10-28

本文档是所有阶段的详细验收标准。每个检查项必须通过后才能进入下一阶段。

---

## 阶段 O0：盘点与设计 ✅

- [x] 完成当前代码状态盘点
- [x] 识别所有需要改造的模块
- [x] 创建实施计划文档
- [x] 创建文件变更清单
- [x] 创建本验收检查清单
- [x] 创建新分支 `feature/source-proxy-architecture`

---

## 阶段 O1：安装引导与本地认证

### O1.1 未初始化实例行为

- [ ] 首次启动服务，访问任意页面（除 `/setup`、`/health`、静态资源）重定向到 `/setup`
- [ ] `/setup` 显示产品说明："AI 请求由官方源站执行；本开源站不保存供应商密钥"
- [ ] `/setup` 不出现"生成 skey""自动连接"等按钮
- [ ] 未完成 setup 时，直接访问 `/api/*` 返回 401 或 503

**验证命令：**
```bash
DATA_DIR=/tmp/popxtv-test-o1 npm start &
curl http://localhost:3000/ | grep -q "Location: /setup"
curl http://localhost:3000/api/films | jq .error.code  # 应为 "NOT_INITIALIZED"
```

---

### O1.2 单用户部署模式

#### 表单验证
- [ ] username 非空，3-32 位，只允许字母数字下划线
- [ ] password 最少 12 位
- [ ] passwordConfirm 必须与 password 一致
- [ ] 密码长度不足时显示明确错误："密码至少 12 位"

#### 密码存储
- [ ] 使用 `crypto.scrypt` 哈希，参数 N=16384、r=8、p=1
- [ ] salt 32 字节随机生成
- [ ] 数据库/配置文件只保存 `passwordHash`、`salt`、`hashParams`
- [ ] 绝不保存明文密码或可逆加密密码

**验证命令：**
```bash
# 创建所有者账号
curl -X POST http://localhost:3000/setup \
  -H 'Content-Type: application/json' \
  -d '{"mode":"single","username":"admin","password":"SecurePass123","passwordConfirm":"SecurePass123"}'

# 检查数据库
sqlite3 /tmp/popxtv-test-o1/.popxtv.db "SELECT username, passwordHash, salt FROM owner_credentials"
# passwordHash 应以 $ 开头，salt 应为 44 字符 base64

# 检查明文不存在
sqlite3 /tmp/popxtv-test-o1/.popxtv.db ".dump" | grep -i "SecurePass123"
# 应无输出
```

#### 登录行为
- [ ] 完成 setup 后跳转到 `/oauth/login`
- [ ] 登录页显示用户名和密码输入框
- [ ] 正确密码登录成功，设置 HttpOnly Cookie
- [ ] 错误密码返回 401，错误信息不泄漏用户是否存在
- [ ] 登录限频：同一 IP 每分钟最多 10 次尝试
- [ ] Cookie 包含 `HttpOnly; SameSite=Lax`，HTTPS 下包含 `Secure`

**验证命令：**
```bash
# 正确密码
curl -X POST http://localhost:3000/oauth/login \
  -H 'Content-Type: application/json' \
  -d '{"username":"admin","password":"SecurePass123"}' \
  -c cookies.txt -v | grep "set-cookie"

# 错误密码
curl -X POST http://localhost:3000/oauth/login \
  -d '{"username":"admin","password":"wrong"}' | jq .error
# 应为 {"code":"INVALID_CREDENTIALS","message":"用户名或密码错误"}

# 限频
for i in {1..15}; do
  curl -X POST http://localhost:3000/oauth/login \
    -d '{"username":"admin","password":"wrong"}'
done | tail -1 | jq .error.code
# 应为 "RATE_LIMITED"
```

#### 会话管理
- [ ] 登录后可以访问 `/api/films` 等需认证的接口
- [ ] 注销后 Cookie 失效，再次访问返回 401
- [ ] 重启服务后会话仍有效（会话持久化到数据库）

---

### O1.3 多用户部署模式

#### 表单验证
- [ ] OIDC_ISSUER 必须是 HTTPS URL
- [ ] OIDC_CLIENT_ID 非空
- [ ] OIDC_CLIENT_SECRET 非空，最少 16 位
- [ ] OIDC_REDIRECT_URI 必须是完整 URL，且 path 为 `/oauth/callback`
- [ ] OIDC_SCOPE 至少包含 `openid`

#### 配置存储
- [ ] 配置保存到 `DATA_DIR/instance.json`，权限 600
- [ ] CLIENT_SECRET 可选加密存储（使用 `POPX_SOURCE_CONFIG_KEY`）
- [ ] 浏览器只看到"OIDC 已配置"，看不到 SECRET

**验证命令：**
```bash
# 配置 OIDC
curl -X POST http://localhost:3000/setup \
  -H 'Content-Type: application/json' \
  -d '{
    "mode":"multi",
    "oidcIssuer":"https://webdev.popx.com/open-oidc",
    "oidcClientId":"test-client",
    "client_secret":"<test-secret>",
    "oidcRedirectUri":"http://localhost:3000/oauth/callback",
    "oidcScope":"openid profile"
  }'

# 检查文件权限
ls -l /tmp/popxtv-test-o1/instance.json
# 应为 -rw------- (600)

# 检查 SECRET 不在响应中
curl http://localhost:3000/api/admin/config | jq .oidc.clientSecret
# 应为 null 或 "***"
```

#### OIDC 登录流程
- [ ] 访问 `/oauth/login` 重定向到 OIDC 授权端点
- [ ] 授权后回调 `/oauth/callback`，exchange code 为 token
- [ ] 验证 id_token 签名（JWKS）
- [ ] 验证 nonce、iss、aud、exp
- [ ] 调用 UserInfo 获取用户信息
- [ ] 以 OIDC `sub` 作为用户唯一标识

**注意：** 此阶段只验证配置保存，OIDC 完整流程在真实环境测试。

---

### O1.4 模式锁定

- [ ] 完成 setup 后，`instance.json.mode` 不能通过 API 修改
- [ ] 尝试 `PUT /api/admin/config` 修改 mode 返回 403
- [ ] 切换模式必须：删除 `instance.json` + 重启 + 重新 setup

**验证命令：**
```bash
# 尝试修改模式
curl -X PUT http://localhost:3000/api/admin/config \
  -H 'Content-Type: application/json' \
  -H "Cookie: $(cat cookies.txt)" \
  -d '{"mode":"multi"}' | jq .error.code
# 应为 "MODE_LOCKED"
```

---

### O1.5 安全检查

- [ ] 密码明文不出现在日志文件
- [ ] 密码明文不出现在错误响应
- [ ] 密码哈希不出现在 API 响应
- [ ] Git 历史不包含真实密码
- [ ] `instance.json` 在 `.gitignore` 中

**验证命令：**
```bash
# 检查日志
grep -r "SecurePass123" /tmp/popxtv-test-o1/logs/
# 应无输出

# 检查响应
curl http://localhost:3000/api/admin/users | jq '.users[].passwordHash'
# 应为 null 或不存在该字段

# 检查 .gitignore
grep "instance.json" /root/PopxTV-Open-Source/.gitignore
# 应有输出
```

---

### O1.6 TypeScript & 代码质量

- [ ] `npm run typecheck` 无错误
- [ ] ESLint 无警告
- [ ] 新增代码有完整注释
- [ ] 所有 TODO/FIXME 已清理或有 issue 跟踪

---

## 阶段 O2：源站连接配置

### O2.1 后台页面访问

#### 权限检查
- [ ] single 模式：只有 `local:owner` 可以访问 `/admin/source`
- [ ] multi 模式：只有 admin 角色可以访问
- [ ] 普通用户访问返回 403
- [ ] 未登录访问返回 401 → 跳转 `/oauth/login`
- [ ] Bearer token 不能访问（只接受 Cookie）

**验证命令：**
```bash
# owner 访问（应成功）
curl http://localhost:3000/admin/source \
  -H "Cookie: $(cat owner-cookies.txt)" | grep -q "源站连接"

# 普通用户访问（应 403）
curl http://localhost:3000/admin/source \
  -H "Cookie: $(cat user-cookies.txt)" -w "%{http_code}" | grep 403

# Bearer token 访问（应 403）
curl http://localhost:3000/admin/source \
  -H "Authorization: Bearer test-token" -w "%{http_code}" | grep 403
```

---

### O2.2 源站连接配置表单

#### 字段验证
- [ ] sourceBaseUrl 必须是 HTTPS URL
- [ ] 开发模式允许 `http://localhost`
- [ ] 生产模式拒绝 `http://`（除非显式开发开关）
- [ ] 禁止内网地址：127.0.0.1/8、10.0.0.0/8、172.16.0.0/12、192.168.0.0/16、169.254.0.0/16
- [ ] 禁止非标准端口的公网地址（可选）
- [ ] skey 格式：`skey_live_` 前缀，长度 > 32
- [ ] skey 不包含空白字符

**验证命令：**
```bash
# 有效配置
curl -X POST http://localhost:3000/api/admin/source \
  -H "Cookie: $(cat cookies.txt)" \
  -d '{"baseUrl":"https://source.example.com","skey":"EXAMPLE_TEST_VALUE"}' \
  | jq .ok
# 应为 true

# 无效协议
curl -X POST http://localhost:3000/api/admin/source \
  -d '{"baseUrl":"http://source.example.com","skey":"skey_live_..."}' \
  | jq .error.code
# 应为 "INVALID_BASE_URL"

# 内网地址
curl -X POST http://localhost:3000/api/admin/source \
  -d '{"baseUrl":"https://192.168.1.100","skey":"skey_live_..."}' \
  | jq .error.code
# 应为 "PRIVATE_ADDRESS_DENIED"

# skey 格式错误
curl -X POST http://localhost:3000/api/admin/source \
  -d '{"baseUrl":"https://source.example.com","skey":"invalid"}' \
  | jq .error.code
# 应为 "INVALID_SKEY_FORMAT"
```

---

### O2.3 源站连接校验

#### /v1/agent/self 调用
- [ ] 提交配置前调用 `${baseUrl}/v1/agent/self`
- [ ] 超时 10 秒
- [ ] 请求头包含 `Authorization: Bearer <skey>`
- [ ] 成功响应：status 200，返回 `{keyId, status:"active", scopes:[], ...}`
- [ ] 失败响应：401/403/404/5xx

#### scope 检查
- [ ] 必须包含：`catalog:read`、`agent:use`、`media:submit`、`media:read`
- [ ] 缺少任一 scope 返回错误："skey 缺少必要权限：catalog:read"
- [ ] 可选 scope：`project:read`、`project:write`、`storage:read`、`storage:write`

**验证命令（Mock 源站）：**
```bash
# 启动 mock 源站
npm run test:mock-source &

# 有效 skey
curl -X POST http://localhost:3000/api/admin/source \
  -d '{"baseUrl":"http://localhost:9000","skey":"skey_live_test_valid"}' \
  | jq .status
# 应为 "active"

# 无效 skey
curl -X POST http://localhost:3000/api/admin/source \
  -d '{"baseUrl":"http://localhost:9000","skey":"skey_live_test_invalid"}' \
  | jq .error.code
# 应为 "SOURCE_UNAUTHORIZED"

# 不足 scope
curl -X POST http://localhost:3000/api/admin/source \
  -d '{"baseUrl":"http://localhost:9000","skey":"skey_live_test_limited"}' \
  | jq .error.code
# 应为 "INSUFFICIENT_SCOPE"
```

---

### O2.4 配置存储

#### 存储位置
- [ ] 配置保存到 `DATA_DIR/instance.json`
- [ ] 或环境变量 `POPX_SOURCE_SKEY`（只读）
- [ ] 文件权限 600（chmod 检查）
- [ ] 可选：skey 加密存储（使用 `POPX_SOURCE_CONFIG_KEY`）

#### 存储内容
- [ ] `sourceBaseUrl`：完整 URL
- [ ] `sourceKeyId`：从 `/v1/agent/self` 响应获取
- [ ] `sourceSkeyCiphertext`：加密后的 skey（或明文，取决于实现）
- [ ] `sourceSkeyUpdatedAt`：配置更新时间戳
- [ ] 不保存完整 skey 明文到数据库

**验证命令：**
```bash
# 保存配置
curl -X POST http://localhost:3000/api/admin/source \
  -H "Cookie: $(cat cookies.txt)" \
  -d '{"baseUrl":"https://source.example.com","skey":"EXAMPLE_TEST_VALUE"}'

# 检查文件
cat /tmp/popxtv-test-o2/instance.json | jq '{sourceBaseUrl, sourceKeyId, sourceSkeyUpdatedAt}'
# 应有这三个字段

# 检查权限
ls -l /tmp/popxtv-test-o2/instance.json | awk '{print $1}'
# 应为 -rw-------

# skey 不在响应中
curl http://localhost:3000/api/admin/source -H "Cookie: $(cat cookies.txt)" \
  | jq .skey
# 应为 null
```

---

### O2.5 环境变量优先级

- [ ] `POPX_SOURCE_SKEY` 环境变量存在时，页面显示"由环境变量管理"
- [ ] 环境变量配置的 skey 不能通过 API 修改
- [ ] 尝试修改返回 409："此项由环境变量管理，无法在界面修改"

**验证命令：**
```bash
# 设置环境变量
export POPX_SOURCE_SKEY="skey_live_env_managed"
npm start &

# 检查页面
curl http://localhost:3000/admin/source -H "Cookie: $(cat cookies.txt)" \
  | grep -q "由环境变量管理"

# 尝试修改
curl -X POST http://localhost:3000/api/admin/source \
  -H "Cookie: $(cat cookies.txt)" \
  -d '{"baseUrl":"https://source.example.com","skey":"skey_live_new"}' \
  | jq .error.code
# 应为 "ENV_MANAGED"
```

---

### O2.6 连接状态展示

#### 页面显示
- [ ] 未配置：显示"未配置"，提示"请配置源站连接"
- [ ] 校验中：显示加载动画
- [ ] 已连接：显示绿色勾，keyId、scope、最后校验时间
- [ ] 凭据无效：显示红色叉，"源站返回 401"
- [ ] 已撤销：显示"skey 已被撤销"
- [ ] 源站不可用：显示"连接超时或 5xx"

#### 测试连接按钮
- [ ] 点击"测试连接"重新调用 `/v1/agent/self`
- [ ] 成功显示最新状态
- [ ] 失败显示具体错误（脱敏后）

---

### O2.7 清除连接

- [ ] 点击"清除连接"弹出确认对话框
- [ ] 确认后删除 `instance.json` 中的源站配置
- [ ] 删除后页面显示"未配置"
- [ ] 删除后所有 AI 请求立即返回 `SOURCE_NOT_CONFIGURED`

**验证命令：**
```bash
# 清除配置
curl -X DELETE http://localhost:3000/api/admin/source \
  -H "Cookie: $(cat cookies.txt)"

# 检查配置文件
cat /tmp/popxtv-test-o2/instance.json | jq .sourceBaseUrl
# 应为 null

# AI 请求应阻断
curl -X POST http://localhost:3000/api/agent \
  -H "Cookie: $(cat cookies.txt)" \
  -d '{"message":"test"}' | jq .error.code
# 应为 "SOURCE_NOT_CONFIGURED"
```

---

### O2.8 安全检查

- [ ] 完整 skey 不出现在浏览器 Network 面板
- [ ] 完整 skey 不出现在服务端日志
- [ ] 完整 skey 不出现在错误响应
- [ ] 只显示打码值：`skey_live_ak_01H••••••••`（前 8 位 + 后 4 位）
- [ ] CSRF token 保护 POST/DELETE 请求

**验证命令：**
```bash
# 检查响应
curl http://localhost:3000/api/admin/source -H "Cookie: $(cat cookies.txt)" \
  | jq .skeyMasked
# 应为 "skey_liv••••cret"

# 检查日志
grep -r "skey_live_ak_01H_secret" /tmp/popxtv-test-o2/logs/
# 应无输出
```

---

## 阶段 O3：源站代理客户端

### O3.1 客户端初始化

- [ ] `sourceConfig()` 正确读取 `instance.json`
- [ ] 未配置源站时 `sourceConfig()` 返回 `null`
- [ ] skey 解密正确（如果加密存储）
- [ ] 客户端初始化时不发送任何网络请求

---

### O3.2 请求头

- [ ] 所有源站请求包含 `Authorization: Bearer <skey>`
- [ ] 所有源站请求包含 `X-Request-Id: req_<uuid>`
- [ ] 所有源站请求包含 `User-Agent: PopxTV-OSS/<version>`
- [ ] `Authorization` 头不记录到日志
- [ ] `X-Request-Id` 用于请求追踪和错误关联

**验证命令（Mock 源站）：**
```bash
# 启动记录请求头的 mock 源站
npm run test:mock-source --log-headers &

# 调用代理
curl -X POST http://localhost:3000/api/agent \
  -H "Cookie: $(cat cookies.txt)" \
  -d '{"message":"test"}'

# 检查 mock 日志
cat /tmp/mock-source.log | jq .headers
# 应包含 Authorization、X-Request-Id、User-Agent
# Authorization 值不应在开源站日志中
```

---

### O3.3 路径白名单

- [ ] 只允许以下路径前缀：
  - `/v1/agent/*`
  - `/v1/models`
  - `/v1/images/*`
  - `/v1/videos/*`
  - `/v1/audio/*`
  - `/v1/responses`
  - `/v1/chat/completions`
- [ ] 尝试访问其他路径返回 `FORBIDDEN_PATH`

**验证命令：**
```typescript
// src/source/client.ts 单元测试
describe('path whitelist', () => {
  it('should allow /v1/agent/self', async () => {
    await sourceSelf() // 应成功
  })
  
  it('should deny /admin/users', async () => {
    await expect(
      sourceMediaRequest('/admin/users')
    ).rejects.toThrow('FORBIDDEN_PATH')
  })
})
```

---

### O3.4 错误处理

#### 状态码映射
- [ ] 401 → `SOURCE_UNAUTHORIZED`："skey 无效或已撤销"
- [ ] 403 → `SOURCE_FORBIDDEN`："权限不足"
- [ ] 404 → `SOURCE_NOT_FOUND`："资源不存在"
- [ ] 429 → `SOURCE_RATE_LIMITED`："请求过于频繁"，返回 `retry-after`
- [ ] 5xx → `SOURCE_UNAVAILABLE`："源站暂时不可用"
- [ ] 网络错误 → `SOURCE_NETWORK_ERROR`："无法连接到源站"

**验证命令（Mock 源站场景）：**
```bash
# 401 场景
curl -X POST http://localhost:9000/api/mock/scenarios/unauthorized
curl -X POST http://localhost:3000/api/agent -d '{"message":"test"}' \
  | jq .error.code
# 应为 "SOURCE_UNAUTHORIZED"

# 429 场景
curl -X POST http://localhost:9000/api/mock/scenarios/ratelimit
curl -X POST http://localhost:3000/api/agent -d '{"message":"test"}' \
  | jq '{code: .error.code, retryAfter: .error.retryAfter}'
# code 应为 "SOURCE_RATE_LIMITED"，retryAfter 应为数字

# 5xx 场景
curl -X POST http://localhost:9000/api/mock/scenarios/error500
curl -X POST http://localhost:3000/api/agent -d '{"message":"test"}' \
  | jq .error.code
# 应为 "SOURCE_UNAVAILABLE"
```

---

### O3.5 幂等重试

#### 重试规则
- [ ] GET、HEAD、OPTIONS 自动重试，最多 2 次
- [ ] POST、PUT、DELETE 不自动重试
- [ ] 带 `Idempotency-Key` 的 POST 可以重试
- [ ] 重试间隔：1s、2s（指数退避）
- [ ] 超时不算重试次数（timeout 是单独配置）

**验证命令：**
```typescript
// 单元测试
describe('idempotent retry', () => {
  it('should retry GET on 500', async () => {
    mockSource.get('/v1/models')
      .times(1).reply(500)
      .times(1).reply(200, {models: []})
    
    const result = await sourceModels()
    expect(result).toBeDefined()
    expect(mockSource.isDone()).toBe(true)
  })
  
  it('should NOT retry POST without Idempotency-Key', async () => {
    mockSource.post('/v1/images')
      .times(1).reply(500)
    
    await expect(
      sourceMediaRequest('/v1/images', {method: 'POST', body: '{}'})
    ).rejects.toThrow('SOURCE_UNAVAILABLE')
    
    // 只调用一次
    expect(mockSource.isDone()).toBe(true)
  })
  
  it('should retry POST with Idempotency-Key', async () => {
    mockSource.post('/v1/images')
      .matchHeader('Idempotency-Key', 'test-key')
      .times(1).reply(500)
      .times(1).reply(200, {jobId: '123'})
    
    const result = await sourceMediaRequest('/v1/images', {
      method: 'POST',
      body: '{}',
      headers: {'Idempotency-Key': 'test-key'}
    })
    expect(result.jobId).toBe('123')
  })
})
```

---

### O3.6 SSE 流式转发

#### Agent 对话流
- [ ] `sourceAgentEvents(sessionId)` 返回 AsyncIterable
- [ ] 正确解析 `data:` 行
- [ ] 正确处理 `event:` 类型
- [ ] 遇到 `data: [DONE]` 停止迭代
- [ ] 网络断线抛出错误，不死锁
- [ ] 背压：下游消费速度慢时不缓冲完整响应

**验证命令：**
```typescript
// 流式测试
describe('SSE stream', () => {
  it('should stream agent events', async () => {
    const events = []
    for await (const event of sourceAgentEvents('sess-123')) {
      events.push(event)
      if (event.type === 'done') break
    }
    expect(events.length).toBeGreaterThan(0)
    expect(events[events.length - 1].type).toBe('done')
  })
  
  it('should handle disconnect gracefully', async () => {
    mockSource.get('/v1/agent/sessions/sess-123/events')
      .delayConnection(1000)
      .reply(200, function() {
        this.req.destroy()  // 模拟断线
      })
    
    await expect(async () => {
      for await (const event of sourceAgentEvents('sess-123')) {
        // 应该抛出错误
      }
    }).rejects.toThrow('SOURCE_NETWORK_ERROR')
  })
})
```

---

### O3.7 任务状态映射

#### clientJobId -> sourceJobId
- [ ] 创建任务时保存映射：`jobMappings.set(clientJobId, sourceJobId)`
- [ ] 查询任务时使用映射：`sourceMediaRequest('/v1/orders/' + sourceJobId)`
- [ ] 映射持久化到数据库（重启后仍可查询）
- [ ] 任务完成后不删除映射（用于历史查询）

**验证命令：**
```bash
# 创建任务
CLIENT_JOB_ID=$(curl -X POST http://localhost:3000/api/images \
  -H "Cookie: $(cat cookies.txt)" \
  -d '{"prompt":"test"}' | jq -r .clientJobId)

# 检查映射
sqlite3 /tmp/popxtv-test-o3/.popxtv.db \
  "SELECT sourceJobId FROM job_mappings WHERE clientJobId = '$CLIENT_JOB_ID'"
# 应有输出

# 查询任务
curl http://localhost:3000/api/orders/$CLIENT_JOB_ID \
  -H "Cookie: $(cat cookies.txt)" | jq .status
# 应返回任务状态
```

---

### O3.8 超时配置

- [ ] 连接超时：5 秒
- [ ] 读取超时：30 秒（普通请求）
- [ ] 读取超时：120 秒（长视频生成）
- [ ] SSE 流：无固定超时，由心跳保持
- [ ] 超时后抛出 `SOURCE_TIMEOUT` 错误

---

## 阶段 O4：业务路由迁移

### O4.1 Agent 对话

- [ ] `POST /api/agent` 改为调用 `sourceLlmResponses()`
- [ ] 流式响应正常（SSE）
- [ ] 工具调用结果正确返回
- [ ] 未配置源站时返回 `SOURCE_NOT_CONFIGURED`
- [ ] 源站 401 时返回 `SOURCE_UNAUTHORIZED`
- [ ] 本地会话管理不受影响（agentSessions、agentMessages）

**验收命令：**
```bash
# Agent 对话
curl -X POST http://localhost:3000/api/agent \
  -H "Cookie: $(cat cookies.txt)" \
  -H "Content-Type: application/json" \
  -d '{"sessionId":"test-sess","message":"你好"}' \
  | jq .response
# 应有正常响应

# 检查不请求旧 gateway
netstat -an | grep "ai.popx.com"
# 应无输出
```

---

### O4.2 图片生成

- [ ] `POST /api/images` 改为调用 `sourceMediaRequest('/v1/images')`
- [ ] 返回 clientJobId
- [ ] 任务状态轮询正常
- [ ] 产物下载正常
- [ ] 未配置源站时返回 `SOURCE_NOT_CONFIGURED`

**验收命令：**
```bash
# 生成图片
JOB_ID=$(curl -X POST http://localhost:3000/api/images \
  -H "Cookie: $(cat cookies.txt)" \
  -d '{"prompt":"a cat","model":"flux-pro"}' | jq -r .clientJobId)

# 查询状态
curl http://localhost:3000/api/orders/$JOB_ID \
  -H "Cookie: $(cat cookies.txt)" | jq .status
# 应为 "pending" 或 "running" 或 "completed"

# 下载产物（完成后）
curl http://localhost:3000/api/orders/$JOB_ID/download \
  -H "Cookie: $(cat cookies.txt)" -o /tmp/test.png
ls -lh /tmp/test.png
# 应有文件
```

---

### O4.3 视频生成

- [ ] `POST /api/videos` 改为调用 `sourceMediaRequest('/v1/videos')`
- [ ] 任务状态轮询正常
- [ ] 产物下载正常
- [ ] 支持图生视频（reference image）
- [ ] 支持参考视频（全能参考）

---

### O4.4 音频生成

- [ ] `POST /api/audio` 改为调用 `sourceMediaRequest('/v1/audio')`
- [ ] 任务状态轮询正常
- [ ] 产物下载正常
- [ ] 音色列表正常

---

### O4.5 模型列表

- [ ] `GET /api/models` 改为调用 `sourceModels()`
- [ ] 返回图片模型列表
- [ ] 返回视频模型列表
- [ ] 返回音频模型列表
- [ ] 未配置源站时返回空列表或明确错误

---

### O4.6 本地业务不受影响

- [ ] `GET /api/films` 正常（项目列表）
- [ ] `GET /api/films/:id/canvas` 正常（画布数据）
- [ ] `POST /api/uploads` 正常（本地上传）
- [ ] `GET /api/account/prefs` 正常（用户设置）
- [ ] 静态资源 `/assets/*`、`/fonts/*` 正常

---

### O4.7 统一错误响应

所有 AI/Agent 路由在源站不可用时返回：
```json
{
  "error": {
    "code": "SOURCE_NOT_CONFIGURED",
    "message": "请到后台管理 → 源站连接配置源站 BaseURL 和 skey"
  }
}
```

**验收命令：**
```bash
# 清除源站配置
curl -X DELETE http://localhost:3000/api/admin/source \
  -H "Cookie: $(cat cookies.txt)"

# 所有 AI 请求应阻断
for endpoint in /api/agent /api/images /api/videos /api/audio /api/models; do
  curl -X POST http://localhost:3000$endpoint \
    -H "Cookie: $(cat cookies.txt)" \
    -d '{}' | jq .error.code
done
# 所有输出应为 "SOURCE_NOT_CONFIGURED"
```

---

### O4.8 删除供应商直连模块

- [ ] `src/gateway/llm.ts` 已删除
- [ ] `src/gateway/client.ts` 已删除
- [ ] `src/gateway/qwen-image.ts` 已删除
- [ ] `src/gateway/byteplus-image.ts` 已删除
- [ ] `src/gateway/direct-seedance.ts` 已删除
- [ ] `src/gateway/minimax.ts` 已删除
- [ ] `src/gateway/providers.ts` 已删除
- [ ] `src/gateway/load-providers.ts` 已删除
- [ ] `src/auth/credentials-route.ts` 已删除
- [ ] `src/credentials.ts` 已删除
- [ ] 代码中无 `import ... from './gateway/llm.ts'`
- [ ] 代码中无 `import ... from './gateway/client.ts'`

**验收命令：**
```bash
# 检查删除
ls src/gateway/llm.ts 2>&1 | grep "No such file"
ls src/gateway/client.ts 2>&1 | grep "No such file"
ls src/credentials.ts 2>&1 | grep "No such file"

# 检查导入
grep -r "from './gateway/llm'" src/
grep -r "from '../gateway/client'" src/
# 应无输出
```

---

## 阶段 O5：文档与配置更新

### O5.1 README.md

- [ ] 删除"单机版一行都不用填就能启动"
- [ ] 删除"key 可以在后台「密钥」里填"
- [ ] 删除"key 和充值：到 https://webdev.popx.com 注册账号"
- [ ] 增加"首次安装引导"章节
- [ ] 增加"连接官方源站"章节
- [ ] 明确说明"安装不生成 skey，管理员在后台配置"
- [ ] 明确说明"开源站不保存供应商密钥"

---

### O5.2 .env.example

- [ ] 删除 `POPX_API_BASE`
- [ ] 删除 `POPX_GENERATION_API_KEY`
- [ ] 删除 `LLM_BASE_URL`
- [ ] 删除 `LLM_API_KEY`
- [ ] 删除 `LLM_MODEL`
- [ ] 删除 `LLM_DEFAULT_API_KEY`
- [ ] 删除 `LLM_HIGH_API_KEY`
- [ ] 删除 `QWEN_IMAGE_BASE`
- [ ] 删除 `QWEN_IMAGE_API_KEY`
- [ ] 删除 `POPX_PROVIDERS`
- [ ] 增加 `POPX_SOURCE_BASE_URL`（注释：可选，优先后台配置）
- [ ] 增加 `POPX_SOURCE_SKEY`（注释：可选，优先后台配置）
- [ ] 删除 `STANDALONE_PASSWORD`（改用所有者密码）
- [ ] 保留 `POPX_MODE`、`OIDC_*`

**验收命令：**
```bash
# 检查删除
grep "LLM_API_KEY" .env.example
grep "POPX_GENERATION_API_KEY" .env.example
# 应无输出

# 检查新增
grep "POPX_SOURCE_BASE_URL" .env.example
grep "POPX_SOURCE_SKEY" .env.example
# 应有输出
```

---

### O5.3 DATA_FLOW.md

- [ ] 重写总体架构图（删除供应商直连）
- [ ] 删除"LLM provider"章节
- [ ] 删除"生成网关"章节
- [ ] 删除"供应商凭据"章节
- [ ] 增加"源站代理"章节
- [ ] 增加"skey 管理"章节
- [ ] 所有流程图只显示"浏览器 → 开源站 → 源站 → AI"

---

### O5.4 SECURITY.md

- [ ] 增加"开源站不保存供应商密钥"
- [ ] 增加"skey 只在后端，浏览器不接触"
- [ ] 增加"密码使用 scrypt 哈希"
- [ ] 增加"instance.json 权限 600"
- [ ] 增加安全漏洞报告邮箱
- [ ] 增加负责任披露政策

---

### O5.5 新增文档

- [ ] `docs/DEPLOYMENT.md`：单用户和多用户部署流程
- [ ] `docs/SOURCE_PROXY.md`：源站代理架构说明
- [ ] `docs/TROUBLESHOOTING.md`：常见问题排查

---

## 阶段 O6：测试与验收

### O6.1 单元测试

- [ ] `tests/setup.test.ts` 覆盖所有安装场景
- [ ] `tests/source-config.test.ts` 覆盖所有配置场景
- [ ] `tests/source-client.test.ts` 覆盖所有代理场景
- [ ] 测试覆盖率 > 80%

**验收命令：**
```bash
npm test -- --coverage
# 应显示覆盖率报告
```

---

### O6.2 集成测试

- [ ] 安装 → 登录 → 配置源站 → Agent 对话 完整流程
- [ ] 安装 → 登录 → 配置源站 → 图片生成 完整流程
- [ ] 源站连接失败场景
- [ ] 源站 401/403 场景
- [ ] 源站超时场景
- [ ] 源站 5xx 场景

**验收命令：**
```bash
npm run test:integration
# 应全部通过
```

---

### O6.3 Mock 源站场景

- [ ] success：所有请求正常响应
- [ ] unauthorized：401 场景
- [ ] forbidden：403 场景
- [ ] ratelimit：429 场景
- [ ] timeout：超时场景
- [ ] error500：5xx 场景
- [ ] disconnect：断线场景

---

### O6.4 安全扫描

- [ ] Secret scanner 检查工作树
- [ ] Secret scanner 检查 Git 历史
- [ ] Secret scanner 检查 Docker 镜像层（如果构建）
- [ ] ESLint security 插件检查
- [ ] npm audit 无高危漏洞

**验收命令：**
```bash
# Secret scanner
git secrets --scan
git secrets --scan-history

# npm audit
npm audit --audit-level=high
# 应无高危漏洞

# ESLint security
npx eslint --ext .ts src/
# 应无安全警告
```

---

### O6.5 性能测试

- [ ] Agent 对话延迟 < 源站延迟 + 100ms
- [ ] 图片生成下单延迟 < 1s
- [ ] SSE 流式转发无明显延迟
- [ ] 并发 10 个 Agent 会话不死锁
- [ ] 内存泄漏检查（运行 1 小时）

---

### O6.6 回归测试

- [ ] 现有功能不受影响（项目、画布、设置）
- [ ] 现有数据兼容（老版本数据库升级）
- [ ] 现有 API 兼容（前端不需要修改）

---

## 最终交付检查清单

### 代码质量
- [ ] `npm run typecheck` 无错误
- [ ] `npm run lint` 无警告
- [ ] 所有单元测试通过
- [ ] 所有集成测试通过
- [ ] 测试覆盖率 > 80%

### 安全检查
- [ ] 无真实密钥、skey、密码在代码中
- [ ] 无真实密钥、skey、密码在 Git 历史中
- [ ] 无真实密钥、skey、密码在日志中
- [ ] `.env`、`instance.json`、`DATA_DIR/` 在 `.gitignore`
- [ ] Secret scanner 通过
- [ ] npm audit 无高危漏洞

### 文档完整性
- [ ] README.md 准确反映新架构
- [ ] .env.example 无供应商直连配置
- [ ] DATA_FLOW.md 只描述源站代理
- [ ] SECURITY.md 包含安全报告渠道
- [ ] 部署文档完整可复现

### 功能验收
- [ ] 首次安装引导正常
- [ ] 单用户密码登录正常
- [ ] 多用户 OIDC 登录正常（真实环境）
- [ ] 源站连接配置正常
- [ ] Agent 对话正常
- [ ] 图片生成正常
- [ ] 视频生成正常
- [ ] 音频生成正常
- [ ] 未配置源站时明确阻断
- [ ] 本地业务不受影响

### Git 提交
- [ ] 每个阶段打 tag：`stage-o1`、`stage-o2`、...
- [ ] Commit 消息清晰规范
- [ ] 无 fixup/squash 未整理的提交
- [ ] 无大文件、二进制文件在历史中

---

**最后更新：** 2026-10-28  
**检查项总数：** 200+  
**当前通过：** 6/200+ (阶段 O0)
