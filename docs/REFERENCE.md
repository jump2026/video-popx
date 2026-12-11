# 配置与运维参考

首次安装请从 [README](../README.md) 开始。本文保留详细配置、实现边界和排查说明；各项本地验证不代表真实源站或生产环境已验收。

## 渠道与安装补充

两个渠道互不回退。PopxTV 的费用从签发 skey 的源站账号扣，本地不再扣第二份；余额不足会明确提示到源站充值。

自定义渠道也由所配置 Key 的供应商结算。本站不再提供模型加价、本地点数预扣、余额门槛或点数充值；不用填写点数汇率。模型目录和任务中的渠道报价、实收及退款信息继续保留，未知费用不当成免费。历史账单和旧余额保留，只供核对，不作为新调用的门槛。详见 [渠道结算与历史账单](PROVIDER_BILLING.md)。
PopxTV 的对话和媒体生成请求都经源站代理。参考素材、首尾帧、图片编辑、视频增强、翻唱等扩展能力，仅在当前源站协议及模型目录明确开放时启用；未开放的入口置灰并说明原因。自定义的 Qwen、Seedance、BytePlus、插件仅在媒体选自定义时生效。

LLM 模型名、能力、默认模型和首选协议从源站目录解析。源站明确给出空默认值时不会自行另选，也不会回退自定义渠道。不能把本机 mock 通过视为远端能力已可用。安装后登录、渠道配置和第一次创作的完整路径见 [首次创作指南](ONBOARDING.md)。

### 多用户部署
首次安装可在向导配置 OIDC，保存到 `DATA_DIR/instance.json`，重启后继续生效。环境变量逐项优先；多用户模式缺少有效配置时拒绝启动。单用户模式始终需要账号密码，不自动发所有者会话。生产 compose 见 [docs/DOCKER.md](DOCKER.md)。

## 配置

安装与渠道设置可以在后台保存，也可用环境变量覆盖，见 [`.env.example`](../.env.example)。主要几组：

| 分组 | 变量 | 说明 |
|---|---|---|
| 服务 | `PORT` `HOST` `DATA_DIR` | 监听地址、运行时数据目录（SQLite + 产物 + 后台填的 key） |
| 运行模式 | `POPX_MODE` | 单机版（`single`）或多用户模式（`multi`）。不设时自动判断 |
| 渠道选择 | `POPX_LLM_CHANNEL` `POPX_MEDIA_CHANNEL` | 各自 `popxtv` / `custom`，环境变量设置后后台只读 |
| 源站连接 | `POPX_SOURCE_BASE_URL` `POPX_SOURCE_SKEY` | 默认源站地址、源站签发的 skey |
| 配置加密 | `POPX_CONFIG_RSA_PRIVATE_KEY_FILE` `POPX_SOURCE_CONFIG_KEY` | 可选的 RSA 私钥挂载路径；旧版 AES 环境密钥兼容读取 |
| 生成网关 | `POPX_API_BASE` `POPX_GENERATION_API_KEY` | 仅媒体自定义渠道，后台「AI 渠道」也可填写 |
| 视频等待上限 | `VIDEO_GENERATION_TIMEOUT_MINUTES` | 单位分钟，默认 60，范围 1–1440；留空或无效值回退到 60 |
| 其他生成来源 | `QWEN_IMAGE_*` `POPX_PROVIDERS` | 自部署 Qwen、自己写的 provider 插件。网关可以不配，见 [docs/PROVIDERS.md](PROVIDERS.md) |
| 大模型 | `LLM_BASE_URL` `LLM_API_KEY` `LLM_MODEL` | OpenAI 兼容接口，Agent 和文本分析用。key 也可以在后台填 |
| 登录 | `OIDC_*` `OWNER_USERNAME` | 多用户模式用。首个以 `OWNER_USERNAME` 登录的用户成为超管 |
| 私有归档 | 复用源站 skey；需 storage:read / storage:write 和 storageArchive | 可选 |
| 模型费用 | 由所选渠道结算；本站不售卖或扣除本地点数 | 无需配置本地充值 |
| 部署 | `POPX_OPEN_DEPLOY_*` `POPX_DEPLOY_REGION` | `scripts/deploy-*.sh` 使用 |

视频超时可在 `.env` 设置 `VIDEO_GENERATION_TIMEOUT_MINUTES=60`，修改后重新加载服务生效。从本地产物记录创建时计时，已有未完成视频也适用新上限，不重新计时。这里只改变开源站的等待上限，不取消源站任务、不确认源站退款；应保留原任务号核对结果与计费。单次轮询等待的 20 分钟和提交请求的超时不由此项控制。

源站 skey 在 `DATA_DIR/source.json`，自定义凭据在 `credentials.json`，安装配置在 `instance.json`，文件权限为 600；新保存的业务密钥始终加密。仅首次安装时选择自动生成 RSA 私钥或导入已有私钥；安装后的后台不再显示加密设置、私钥指纹或服务器文件路径。旧版 AES 环境密钥仍可兼容。私钥丢失时由运维恢复原件，不生成替代钥匙、不降级明文。详细迁移、备份、恢复和挂载说明见 [配置文件加密](CONFIG_ENCRYPTION.md)。

源站媒体会先持久化「本地用户 / 请求 → 幂等键 → pj_ 任务号」。未知提交不能直接重新生成，应由原请求所属用户通过 `POST /api/source-media/requests/:localRef/resume`（已认证的本地身份、JSON）沿用原请求续接；已有任务号时只查询。源站产物通过检查本地归属的 `/api/source-media/jobs/:id/outputs/:n` 读取，不向浏览器提供 skey 或源站签名地址。切换源站连接前请先核对在途任务。

## 命令行

```bash
npm run pop -- <命令>      # 例如 npm run pop -- film ls
```

`.claude/skills/popxtv/SKILL.md` 是给 Claude Code 用的操作手册，把工程目录作为工作目录打开即可使用。

## 目录结构

```
src/
  server.ts        HTTP 服务入口
  cli.ts           pop 命令行
  config.ts        环境变量与默认值
  db/              SQLite schema 与迁移
  domain/          画布、节点、Agent、Skill、计费等业务逻辑
  pipeline/        生成、剪辑、拉片、链接导入等流水线
  gateway/         生成网关、大模型、存储等外部接口客户端
  source/          源站客户端、错误协议、模型目录、媒体幂等台账
  auth/ pay/       OIDC 登录、历史支付兼容
  web/             前端页面（服务端直出，无打包）
  remote/          远程 CLI 技能包
assets/            随包字体、封面、导演台模型、剪辑预设素材
scripts/           回归检查（check-*）、诊断与部署脚本
```

## 检查

```bash
npm run typecheck
node scripts/check-tpl.ts
node scripts/check-standalone.ts    # 不启动应用的安装 / 登录 / OIDC 回归
node scripts/check-onboarding.ts    # 离线引导状态、权限与操作入口
node scripts/check-onboarding-browser.ts # Chromium 离线页面，桌面 / 手机宽度
node scripts/check-source-llm.ts    # 127.0.0.1 mock；临时 DATA_DIR
node scripts/check-source-media.ts  # 127.0.0.1 mock；需要 ffmpeg
node scripts/check-source-config.ts # 127.0.0.1 mock；保存 / 切换 / 清除 / 不回退
node scripts/check-<名字>.ts
```

以上 source 检查只验证本机 mock 协议，不代表与真实源站联调通过。其他 `check-*.ts` 有的会启动应用或调用外部服务，执行前先读脚本，并单独指定数据目录：

```bash
DATA_DIR=/tmp/popxtv-check node scripts/check-tools.ts
```

## 部署（PopX 开放部署）

启动方式默认是 `npm start`、端口 3000；要改就写本机的 `.popx/deploy.json`（已被 git 忽略），例如
`{"port": 3000, "startCommand": "npm start"}`。凭据配好后：

```bash
scripts/deploy-start.sh      # 首次启动
scripts/deploy-status.sh     # 查询部署状态
scripts/deploy-restart.sh    # 重启（即发布）
scripts/deploy-logs.sh 300   # 最近日志
```

## 第三方资源

随包字体、MediaPipe 模型、ammo.js 物理引擎、Video Depth Anything 等第三方文件的来源与许可证见各自目录下的 README / LICENSE：

- `assets/fonts/`、`assets/fonts/smart-cut/`
- `assets/director/`、`assets/director/physics/`
- `scripts/depth/LICENSE-Video-Depth-Anything`

完整清单见 [NOTICE](../NOTICE)。

**不随仓库分发、按需下载的：**
- MiniMax H3 官方 Skill（MiniMax H3 Community License）：`node scripts/fetch-minimax-skills.ts`，下到 `assets/skills/minimax-h3/`，会尝试下载许可证原文，失败会明确提示。不下载也能用，只是少这 9 条 Skill。
- 音频分离、语音识别、视频深度的模型：`scripts/audio/setup.sh`、`scripts/audio/setup-smart.py`、`scripts/depth/setup.sh`，装到 `.tools/`。视频深度默认下 Small 模型（Apache-2.0），Base / Large 是 CC-BY-NC-4.0，不能商用。

MiniMax Skill 下载遇到 ECONNRESET，表示下载连接被重置。脚本对临时网络/服务错误最多尝试3次；正文下载域名持续失败后，改用同一固定提交的 GitHub 官方 Blob API，并校验文件哈希。全部 Skill 下载完成前保留原目录，不会自动重启应用。

重复执行会先按本地清单校验固定提交和全部文件哈希，完整时不联网、不消耗 GitHub API 配额。旧安装没有清单时，首次需要获取一次官方文件树；文件完整即保存清单并跳过正文下载。有缺失或损坏时只补对应文件。只有需要重新下载全部正文时才加 `--force`，不要把它当作解决403的办法。

如果已知 raw.githubusercontent.com 无法访问，可直接使用：

~~~bash
node scripts/fetch-minimax-skills.ts --github-api
~~~

`--github-api` 只绕过正文下载域名，不能绕过 GitHub API 限流。返回403时，脚本会区分已确认限流与原因未确认的拒绝访问；已确认限流且返回恢复时间时，会显示北京时间，请等待恢复，不要无限重跑。

只有配置了可用的 HTTPS_PROXY 时，才加 NODE_USE_ENV_PROXY=1；它不会创建代理，也不能修复失效的代理。许可证下载失败会单独警告，请按提示查看原许可；完整本地安装缺少 LICENSE 时，重复执行只警告，不会为补许可证重新下载全部 Skill。

## 许可证

本项目采用 [Apache License 2.0](../LICENSE) 开源。

### 专利说明

本项目涉及音视频编解码技术，这些技术可能受专利保护。详细的专利风险说明和免责声明请参见 [PATENTS.md](../PATENTS.md)。

**重要提示**：
- Apache 2.0 许可证的专利授权仅适用于本项目自身的代码
- 不包括第三方编解码器（MP3、H.264 等）的专利授权
- 商业使用者需自行评估专利风险并获取必要的许可


存储归档只走开源后端 → 源站 `/v1/storage/objects`，不再读取 `POPX_OPEN_STORAGE_*` 供应商凭据。协议兼容 `capabilities.sourceVersion/version`，归档要求 >=2026.10.30.2。源站归档失败不影响生成结算，本地文件保留；生成引用仍用 `as_` / `pj_`，不能传 `so_`。浏览器沿用受保护 `/media` 路由，缺失文件经源站鉴权、校验 SHA256 后恢复到缓存，不返回供应商 URL。大文件归档流式发送，单文件上限 500MiB；超过上限保留本地并明确报错。

`pop storage status` 检查声明与权限；`pop storage migrate`（或 `sync`）默认只预览，显式 `--apply` 才备份映射并上传存量文件，保留本地原文件和旧云副本。`pop storage pull [前缀]` 从当前连接的映射恢复；冷归档用 `pop storage restore <本地逻辑路径> --days 1 --tier Standard` 发起恢复，再 `storage restore-status <路径>` 查询。云对象删除单独用 `storage rm <路径> --yes-delete <同一路径>`，不等同于本地缓存淘汰。

所有者可在「后台管理 → 云存储」查看连接、缺失权限、工作空间登记用量、当前文件映射/归档队列及分页源站对象，并预览存量迁移。文件恢复到本地、冷归档解冻（Standard，1天）需显式操作；迁移执行、缓存淘汰和云端删除仍通过 CLI。连接在「AI 渠道」配置，复用同一份 skey，无需供应商存储密钥。读取列表/用量需 storage:read；归档写入另需 storage:write 和源站 storageArchive 能力。配置失效时可用的登记信息仍可查看，操作失败展示安全错误码和 requestId，写操作不自动重试。

PopxTV 的模型清单会把源站公开的可用状态、冷却时间、输入限制、分辨率/画幅/时长和价格说明传给内置助手；清单顺序不是推荐，默认标记来自本地实例/影片设置。`unknown` 不代表健康或生成已验证，缺价不按免费处理，失败后不会自动换模型或重新下单。

迁移前应备份开源站数据库、私有源站连接配置及源站数据库/对象元数据；迁移命令生成的 `DATA_DIR/backups/source-storage-*.json` 只包含安全连接元数据、映射和队列，不包含 skey。只备份云端字节无法恢复归属。切换 BaseURL、Key 或 workspace 后旧映射隔离；Key 轮换后的映射迁移需核对同一 workspace，不能自动挪用旧对象。旧直连 Seedance/BytePlus 素材桥依赖公网存储外链，当前置灰并说明源站未提供此能力。

本轮存储协议仅本地实现和 mock 验证，尚未部署或完成真实云端上传、恢复、删除验收。
