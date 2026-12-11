# 单用户模式使用指南

PopxTV 支持**单用户模式**（single-user / standalone）和**多用户模式**（multi-user / OIDC），本文档说明单用户模式的使用方法。

---

## 什么是单用户模式？

单用户模式适合**个人使用**和**局域网小团队**场景，无需配置 OIDC 登录服务，开箱即用。

**特点**：
- 首次访问进入设置向导，创建所有者账号和密码
- 后续访问通过用户名和密码登录
- 会话持久化，30 天免登录
- 数据存储在本地 SQLite（默认 `./data/`）
- 默认只监听 `127.0.0.1`（本机访问）

---

## 快速开始

### 1. 安装依赖

```bash
npm install
```

### 2. 启动服务

```bash
npm start
```

服务会自动以**单用户模式**启动，监听 `http://127.0.0.1:3000`。

### 3. 首次访问

在浏览器打开 `http://localhost:3000`，会自动跳转到 `/setup` 设置向导：

1. 输入**用户名**（建议使用英文字母、数字和下划线）
2. 输入**密码**（至少 4 位可打印 ASCII 字符，以大写字母开头，包含至少一个数字和一个特殊符号）
3. 确认密码
4. 点击"创建账号"

创建成功后会自动登录，进入工作台首页。

### 4. 后续访问

后续访问会要求登录：

1. 输入用户名和密码
2. 点击"登录"
3. 会话有效期 30 天，期间无需重复登录

---

## 配置说明

### 环境变量

单用户模式**无需配置任何环境变量**即可启动，以下配置为可选项：

#### 数据目录

```bash
DATA_DIR=./data  # 默认：./data
```

存储数据库、媒体文件、配置等。

#### 端口

```bash
PORT=3000  # 默认：3000
```

HTTP 服务监听端口。

#### 监听地址

```bash
HOST=127.0.0.1  # 默认（单用户模式）：127.0.0.1
```

- 不设置 `HOST`：单用户模式默认只监听 `127.0.0.1`（本机），多用户模式监听 `0.0.0.0`（对外）
- 设置 `HOST=0.0.0.0`：允许局域网访问（**注意安全风险**）

#### 生成服务配置

```bash
# PopX 生成网关
POPX_API_BASE=https://gpt-image-2.cdn.popx.com
POPX_GENERATION_API_KEY=<你的密钥>

# 文本 / 视觉大模型中转
LLM_BASE_URL=https://ai.popx.com/v1
LLM_API_KEY=<你的密钥>
LLM_MODEL=<模型名称>
```

密钥也可以在**后台管理 → 密钥**页面填写，无需写入环境变量。

#### 运行模式（可选）

```bash
POPX_MODE=single  # 显式指定单用户模式
```

不设置时，系统会根据是否配置 OIDC 自动判断：
- 未配置 OIDC → 单用户模式
- 已配置 OIDC → 多用户模式

---

## 安全建议

### 密码安全

- 新建密码至少 4 位可打印 ASCII 字符，以大写字母开头，包含至少一个数字和一个特殊符号；空格不计作特殊符号
- 规则更新不会重设既有账号的密码，已有密码仍按原哈希验证
- 密码使用 **scrypt** 哈希存储，不会明文保存
- 登录限频：每个 IP 每分钟最多 10 次尝试

### 网络安全

单用户模式默认只监听 `127.0.0.1`（本机），外部无法访问。如果需要局域网访问：

#### 方法 1：反向代理（推荐）

通过 Nginx、Caddy 等反向代理，配置 HTTPS 和访问控制：

```nginx
server {
    listen 443 ssl;
    server_name popxtv.local;
    
    ssl_certificate /path/to/cert.pem;
    ssl_certificate_key /path/to/key.pem;
    
    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
    }
}
```

#### 方法 2：直接对外（不推荐）

设置 `HOST=0.0.0.0`，服务会监听所有网卡：

```bash
HOST=0.0.0.0 npm start
```

**风险**：
- 局域网内任何人都可访问
- 如果端口暴露到公网，存在安全风险
- 建议配合防火墙限制访问来源

---

## 数据管理

### 数据目录结构

```
data/
├── db.sqlite           # 主数据库
├── credentials.json    # 密钥配置（权限 600）
├── instance.json       # 实例配置
├── media/              # 媒体文件
├── thumbnails/         # 缩略图
└── cache/              # 缓存
```

### 备份

定期备份 `data/` 目录即可：

```bash
# 停止服务
pkill -f "node.*server.ts"

# 备份
tar -czf popxtv-backup-$(date +%Y%m%d).tar.gz data/

# 重启服务
npm start
```

### 恢复

```bash
# 停止服务
pkill -f "node.*server.ts"

# 解压备份
tar -xzf popxtv-backup-20261028.tar.gz

# 重启服务
npm start
```

---

## 登出与重新登录

### 登出

点击右上角头像 → "退出登录"，或访问 `/oauth/logout`。

### 修改密码

目前版本暂不支持在界面修改密码。如需修改，可以删除数据库后重新初始化：

```bash
# 停止服务
pkill -f "node.*server.ts"

# 备份数据
cp data/db.sqlite data/db.sqlite.bak

# 删除所有者账号（或删除整个数据库）
sqlite3 data/db.sqlite "DELETE FROM users WHERE role='owner';"
sqlite3 data/db.sqlite "DELETE FROM owner_credentials;"

# 重启服务，会重新进入设置向导
npm start
```

**注意**：删除所有者账号后，现有项目仍然存在，但会失去所有权标记。

---

## 切换到多用户模式

如果需要切换到多用户模式（OIDC 登录），配置以下环境变量：

```bash
POPX_MODE=multi

# OIDC 配置（三项必填）
OIDC_ISSUER=https://your-oidc-provider.com
OIDC_CLIENT_ID=<客户端 ID>
OIDC_CLIENT_SECRET=<客户端密钥>
OIDC_REDIRECT_URI=https://your-domain.com/oauth/callback
OIDC_SCOPE="openid profile"

# 第一个登录的用户成为超管
OWNER_USERNAME=alice
```

重启服务后，会进入多用户模式，使用 OIDC 登录。

---

## 常见问题

### 1. 忘记密码怎么办？

目前版本暂不支持密码重置。可以删除数据库中的所有者账号（见上文"修改密码"），重新初始化。

### 2. 如何添加其他用户？

单用户模式只支持一个所有者账号。如需多用户，请切换到多用户模式（OIDC）。

### 3. 会话什么时候失效？

会话有效期 30 天。30 天后需要重新登录。

### 4. 如何查看日志？

```bash
# 前台运行（查看实时日志）
npm start

# 后台运行（日志写入文件）
npm start > popxtv.log 2>&1 &
```

### 5. 服务启动失败怎么办？

检查：
1. Node.js 版本是否 24 或更高：`node --version`
2. 端口是否被占用：`lsof -i :3000`（Linux/macOS）或 `netstat -ano | findstr :3000`（Windows）
3. 数据目录是否有写入权限：`ls -ld data/`

---

## 进一步阅读

- [README.md](../README.md) - 项目概览
- [DOCKER.md](DOCKER.md) - Docker 部署
- [PROVIDERS.md](PROVIDERS.md) - 生成服务配置
- [CHANGELOG.md](../CHANGELOG.md) - 更新记录

---

**文档版本**：2026-10-29  
**适用版本**：PopxTV v2026100819081+
