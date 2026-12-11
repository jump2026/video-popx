# PopxTV Docker 部署指南

有两份 compose 文件：

| 文件 | 用途 | 运行模式 |
|---|---|---|
| `docker-compose.yml` | 自己用：单机版，带代码热重载 | 单机版，首次访问创建所有者账号 |
| `docker-compose.prod.yml` | 给多人用：生产镜像加 nginx | multi，用 OIDC 登录 |

前置要求：Docker 20.10+、Docker Compose 2.24+（`env_file` 的 `required: false` 写法需要它）。

### Windows、macOS 与 Linux 的脚本兼容

Windows 请使用 Docker Desktop 的 Linux 容器模式，直接在 PowerShell、CMD 或终端执行 `docker compose`；入口脚本由容器内的 `/bin/sh` 执行，不要求宿主机安装 Bash。仓库通过 `.gitattributes` 固定 `.sh` 和 Dockerfile 的 LF 换行，`.editorconfig` 约定这些文件使用 UTF-8、LF。

镜像在复制源码后、切换到非 root 用户前，将入口脚本的 CRLF / CR、UTF-8 BOM，以及带 BOM 的 UTF-16 LE / BE 转为无 BOM 的 UTF-8 / LF，再执行 `sh -n` 检查语法。无法识别的编码或 NUL 字节会使构建明确失败，避免容器在 `set -eu` 处退出。已有检出或手工编辑可能绕过 Git 换行规则，因此保留此构建兜底。

遇到 `set: Illegal option`、`/bin/sh^M` 或入口脚本编码错误时，保存为 UTF-8 / LF，并在需要更新服务时重新构建镜像；只重启旧容器不会重新执行构建修复。不需要删除数据卷。Windows 的文件变动通知问题另见下方「开发」，与入口脚本编码不同。

## 镜像构建与用户侧初始化

本项目由 Node.js 24 直接运行 TypeScript，不增加单独的编译步骤。镜像构建安装系统工具并复制源码，不包含开发机的 `node_modules`、MiniMax 下载内容、数据库备份或私有配置。

构建完成后，容器入口先初始化，再执行应用命令：

1. 在 `/opt/popxtv-runtime` 取得排他锁，以 `node` 用户按锁文件运行 `npm ci`。生产模式省略开发依赖，开发模式包含开发依赖；安装脚本策略从 `package.json` 和 `.npmrc` 同步。
2. 将固定提交的 MiniMax H3 Skill 下载到该目录的 `skills/minimax-h3`，校验文件哈希，并要求许可证非空。Skill 正文完整但缺许可证时只补许可证；许可或下载失败会阻止启动。MiniMax 内容由用户侧获取，使用仍受其社区许可约束。
3. 初始化成功后释放锁，通过 `exec` 交接原命令。应用读取独立下载目录，不受开发环境只读 `./assets` 挂载遮蔽；默认仍监听 `0.0.0.0:3000`。

首次启动需要访问 npm registry、GitHub 和许可证来源，初始化期间页面尚未就绪，可用 `docker compose logs -f popxtv` 查看进度。健康检查预留 15 分钟初始化宽限；这不是对慢网络下载时间的保证。没有完整缓存时不能离线首次启动。

两份 compose 分别持久化 `popxtv_runtime_dev` / `popxtv_runtime_prod` 卷；`popxtv_data` 继续保存业务数据库和产物，初始化不会清理业务卷。`/app/node_modules` 指向运行卷内的依赖目录。重复启动会核对源码清单、锁文件、安装策略、Node 版本、平台、架构和必需包版本，一致时不重新安装；Skill 每次校验，完整时不联网。包缺失、版本不符或清单变化时重装依赖，下载失败保留原 Skill 安装。此校验不是对每个已安装 npm 文件进行字节级完整性审计。

运行卷应由 `node` 用户读写，且不要供不同版本的并行实例共用。直接 `docker run` 时可自行将命名卷挂到 `/opt/popxtv-runtime`；不挂卷时缓存仅随当前容器保留。`docker compose down -v` 会删除声明的业务卷和运行卷，不能将其当作普通更新命令。网络或限流失败时，原有 restart 策略可能再次执行初始化；请先停止该容器、排查网络后再启动，不要持续撞限流。

依赖与 Skill 初始化仅做安装和文件下载，不发起 AI 生成或部署请求。镜像内随源码分发的其他内置 Skill 保持原样。

---

## 单机版

```bash
git clone <仓库地址> popxtv
cd popxtv
docker compose up -d
```

打开 http://localhost:3000 ，首次访问会进入设置向导，创建所有者账号和密码。后续访问需要登录，不自动获得所有者会话。

到「后台管理 → AI 渠道」分别选择大模型、图片 / 视频 / 音频渠道：PopxTV 在「源站连接」粘贴源站签发的 skey（默认 BaseURL `https://sea-e06ab6c341.host.popx.com`）；自定义填写对应协议的 Key + BaseURL。两个渠道互不回退，PopxTV 从签发 skey 的源站账号扣费，本地不再扣第二份。源站未开放的参考素材、编辑、增强等功能会灰掉并说明原因。

需要写配置时，复制 `.env.example` 为 `.env` 再填。compose 会自动读取它，没有这个文件也能启动。

### 访问范围

应用 / supervisor 默认监听 `0.0.0.0:3000`，compose 的宿主机端口只绑定本机（`127.0.0.1:3000:3000`）。要让局域网访问，完成首次安装后将端口发布改成 `"3000:3000"`；生产访问应配置 HTTPS。

### 本地大模型（可选）

```bash
docker compose --profile ollama up -d
docker compose exec ollama ollama pull llama3.1:8b
```

然后在 `.env` 里设：

```bash
LLM_BASE_URL=http://ollama:11434/v1
POPX_LLM_CHANNEL=custom
LLM_API_KEY=ollama
LLM_MODEL=llama3.1:8b
LLM_AGENTS=Assistant:llama3.1:8b
```

画布助手要大量调用工具，本地小模型的表现差别很大。另外，PopxTV 按中转的价目表计费，价目表里没有的模型，助手会报"价目表里没有模型"。

### 开发

`src/` 和 `assets/` 以只读方式挂进容器，改代码后服务会自动重启。

Windows 宿主机上，容器收不到文件变动通知，要手动重启：

```bash
docker compose restart popxtv
```

常用命令：

```bash
docker compose logs -f popxtv     # 日志
docker compose exec popxtv sh     # 进容器
docker compose down               # 停止（数据卷保留）
```

---

## 多用户部署（生产）

`docker-compose.prod.yml` 里写死了 `POPX_MODE=multi`：OIDC 没配齐时服务拒绝启动，不会退回单机版。

### 1. 准备环境变量

```bash
cp .env.example .env.production
```

至少填这几项：

```bash
OIDC_ISSUER=https://你的-oidc-提供商
OIDC_CLIENT_ID=...
OIDC_CLIENT_SECRET=...
OIDC_REDIRECT_URI=https://你的域名/oauth/callback
OWNER_USERNAME=你的用户名        # 第一个以这个用户名登录的人成为超管

# AI 可部署后在后台配置；环境变量填写后对应项只读。
# POPX_SOURCE_BASE_URL=https://sea-e06ab6c341.host.popx.com
# POPX_SOURCE_SKEY=              # 填源站签发的 skey，不是 OIDC secret
# POPX_CONFIG_RSA_PRIVATE_KEY_FILE=/run/secrets/popxtv-config-rsa.pem  # 可选：已有私钥的容器挂载路径
# POPX_SOURCE_CONFIG_KEY=        # 兼容旧版 AES；旧密文迁移完成前保留原值
# POPX_LLM_CHANNEL=popxtv
# POPX_MEDIA_CHANNEL=popxtv
```

OIDC 提供商需要支持标准的 discovery（`/.well-known/openid-configuration`）、PKCE（S256）和 UserInfo。在提供商那边登记的回调地址要和 `OIDC_REDIRECT_URI` 完全一致。

### 2. SSL 证书

nginx 从 `./ssl/cert.pem` 和 `./ssl/key.pem` 读证书。

Let's Encrypt：

```bash
sudo certbot certonly --standalone -d 你的域名
mkdir -p ssl
sudo cp /etc/letsencrypt/live/你的域名/fullchain.pem ssl/cert.pem
sudo cp /etc/letsencrypt/live/你的域名/privkey.pem ssl/key.pem
```

只用于测试的自签名证书：

```bash
mkdir -p ssl
openssl req -x509 -nodes -days 365 -newkey rsa:2048 \
  -keyout ssl/key.pem -out ssl/cert.pem -subj "/CN=你的域名"
```

### 3. 改 nginx 配置

把 `nginx.conf` 里的 `server_name your-domain.com` 换成你的域名。

### 4. 构建并启动

```bash
docker compose -f docker-compose.prod.yml build
docker compose -f docker-compose.prod.yml up -d
docker compose -f docker-compose.prod.yml logs -f popxtv
```

启动日志里应该有一行 `运行模式：multi`。

popxtv 容器的 3000 端口只绑定宿主机本机，对外只走 nginx 的 80 和 443 端口。

---

## 数据

数据库、生成的图片和视频、后台填写的 key 都在数据卷里：

- 单机版：`popxtv-open-source_popxtv_data`（卷名前缀是项目目录名）
- 生产：`<目录名>_popxtv_data`

用 `docker volume ls` 查看实际的卷名。

备份：

```bash
docker run --rm -v <卷名>:/data:ro -v "$(pwd)/backups":/backup \
  alpine tar czf /backup/popxtv-$(date +%Y%m%d).tar.gz -C /data .
```

**备份文件含私有配置**（`credentials.json`、`source.json`、`instance.json`）和任务台账，要按密钥级别保密。新安装默认 RSA 私钥位于 `DATA_DIR/private/config-rsa-private.pem`，请将原私钥与密文配置分别安全保管；整个数据卷备份可能同时包含两者。使用外部私钥挂载时须单独备份原文件；旧版 AES 密文仍需原 `POPX_SOURCE_CONFIG_KEY`。丢失原密钥将无法解密。迁移、挂载和恢复步骤见 [配置文件加密](CONFIG_ENCRYPTION.md)。

恢复：

```bash
docker run --rm -v <卷名>:/data -v "$(pwd)/backups":/backup \
  alpine tar xzf /backup/popxtv-20261026.tar.gz -C /data
```

---

## 故障排查

| 现象 | 原因和处理 |
|---|---|
| 页面提示"只允许本机访问" | 单机版未初始化前只能从本机访问。首次设置完成后可从局域网登录 |
| 日志里有 `多用户模式必须配齐 OIDC…` 后退出 | 设了 `POPX_MODE=multi`，但 OIDC 三项没配齐 |
| 提示 `SOURCE_NOT_CONFIGURED` | 到「后台管理 → 源站连接」配置 BaseURL + skey |
| 提示源站凭据无效 / 撤销 / 过期 | 重新签发并验证 skey；不会回退自定义渠道 |
| PopxTV 提示余额不足（402） | 给签发 skey 的源站账号充值；媒体沿用原请求 / 幂等键续接 |
| 自定义渠道提示缺 key | 到「后台管理 → AI 渠道」填该类自定义 Key + BaseURL |
| 提交结果未知 / `submission_unknown` | 不点重新生成；原请求所属用户用原 localRef 续接，已有 pj_ 时只查询 |
| OIDC secret 无法解密 | 恢复原 RSA 私钥 / 外部挂载或旧版 `POPX_SOURCE_CONFIG_KEY`；实例保持安装锁定 |
| `unable to open database file` | 数据卷属主不对。执行 `docker compose run --rm --no-deps --user root --entrypoint chown popxtv -R node:node /data` |
| 首次启动停留在安装依赖 | 看 `[docker-init]` 日志及 npm 日志；核对 registry 网络、锁文件和安装脚本策略，应用会在安装成功后才启动 |
| Skill 下载或许可证下载失败 | 核对 GitHub / Hugging Face 网络；先停止重启循环，遵守限流提示，恢复后重新启动；不会执行不完整安装后的应用命令 |
| `/opt/popxtv-runtime` 权限不足 | 运行卷应归 node 用户；先停止应用，再用一次性容器修复此卷属主。不要修改业务数据或放宽到全员可写 |
