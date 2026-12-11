# 更新记录

格式参照 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)。

## [未发布]

### 新增
- **单机版账号系统**：首次访问时进入设置向导，创建所有者账号和密码。后续访问需要登录。密码使用 scrypt 哈希存储，会话持久化到 SQLite，支持 30 天免登录。
- **运行模式** `POPX_MODE`（`single` / `multi`）。不设时按 OIDC 是否配齐自动判断；显式设 `multi` 但 OIDC 没配齐时拒绝启动。
- **后台「密钥」页**：填写和更换生成服务、大模型中转的 key。保存前先拿新 key 校验上游，换完立即生效，不用重启。key 存在 `DATA_DIR/credentials.json`（权限 600），环境变量优先。
- **生成来源接口**（provider）：PopX 网关之外的生成服务可以写成 provider 接入，也可以用 `POPX_PROVIDERS` 作为插件加载。见 [docs/PROVIDERS.md](docs/PROVIDERS.md)。
- `scripts/fetch-minimax-skills.ts`：按需下载 MiniMax H3 官方 Skill。
- 回归检查：`scripts/check-standalone.ts`、`scripts/check-providers.ts`，已接入 CI。
- Dependabot（npm、GitHub Actions、Docker 基础镜像，每周一次）。
- `.gitleaks.toml`：已核实的误报白名单，CI 的密钥扫描用它。

### 变更
- **PopX 生成网关改为可选**：没配网关 key、但配了其他 provider（如自部署 Qwen）时，只用 provider 的模型，网关一次都不请求。
- 单机版隐藏多用户入口：积分超市、会员、成员管理、审核、权限、财务中心、数据分析。登出功能保留。多用户模式不变。
- 单机版的失败提示改为指向「后台管理 → 密钥」和 webdev.popx.com，不再说"联系管理员"。
- 单机版默认监听 `127.0.0.1`；Docker 开发 compose 只把端口绑到本机；生产 compose 锁定 `POPX_MODE=multi`。
- Ollama 改为可选 profile（`docker compose --profile ollama up`），不再默认启动。
- `QWEN_IMAGE_BASE` 不再有默认地址，要和 `QWEN_IMAGE_API_KEY` 一起配。
- MiniMax H3 那 9 条 Skill 的目录不存在时，启动只打一行提示，不再刷九行警告。
- `.env.example` 按单机版重排；README、DOCKER.md 重写；NOTICE 补齐第三方组件。
- **废弃** `STANDALONE_PASSWORD` 环境变量（单机版改为账号密码登录）。

### 修复
- Docker 构建：`npm ci` 卡在 onnxruntime-node 下载（`.npmrc` 没拷进镜像）；开发镜像里 SQLite 打不开（`/data` 属主不对）；生产构建多复制一层 node_modules。
- 补 `.dockerignore`，宿主机的 node_modules、data、.env、.git 不再进镜像。
- 文档里的 OIDC 回调地址改为实际的 `/oauth/callback`。

### 安全
- 去掉代码注释里的生产出网 IP 和内网服务地址。
