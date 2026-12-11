# PopxTV 单机版执行文档

**日期**：2026-10-26
**状态**：阶段 A、C 已完成（`node scripts/check-standalone.ts` 39 条通过）；阶段 B 等服务端

D1–D4 均按"推荐"执行。A6 和原写法有一处出入：卡片上给的是文字引导（去哪儿充值 / 去哪儿换 key），没有单独的充值按钮。S4 的充值直达链接上线后再加按钮。

**读者**：
- PopxTV 客户端开发：看第 1–4 节、第 6–7 节。
- PopX 官方服务端：看第 1 节、第 5 节、第 6 节。

---

## 0. 待拍板事项

下面四项还没定。没有新意见时，按"推荐"一栏执行。

| 编号 | 事项 | 推荐 | 不按推荐的影响 |
|---|---|---|---|
| D1 | 用户管一把 key 还是两把 | 一把，生成网关和大模型中转通用（依赖服务端 S5）。S5 上线前，后台先放两栏 | 两把 key 时，界面和认领流程都要处理两份 |
| D2 | 首个 key 什么时候申请 | 用户在后台点「获取免费 key」时申请 | 启动时自动申请：开源用户容易把它看作偷偷联网注册，装了不用的实例也会各领一把空 key |
| D3 | 环境变量和界面里填的 key 冲突时谁优先 | 环境变量优先。界面上显示"由环境变量管理"，不能改 | 界面优先：运维改了 `.env` 却不生效，排查困难 |
| D4 | 局域网访问 | 默认只允许本机访问。设了 `STANDALONE_PASSWORD` 才允许局域网访问，访问时要输密码 | 不设密码就开放：同一网络里的任何人都是 owner，花的是这把 key 的钱 |

---

## 1. 目标与范围

### 1.1 用户要走通的路径

1. **安装**：执行 `docker compose up -d`，打开 http://localhost:3000，直接进入后台，身份是 owner（最高权限）。不需要注册或登录。
2. **首次使用**：后台提示"还没有 key"。用户点「获取免费 key」，拿到一把 0 额度的 key。此时能看到模型清单和价格，但不能生成。
3. **充值**：用户点生成，提示额度不足，页面引导用户去 webdev.popx.com 注册并认领这把 key，然后充值。充完回到 PopxTV 直接能用，不用重启。
4. **换 key**：后台「密钥」页粘贴新 key，校验通过后立即生效。

### 1.2 不在范围内

- 多用户模式（配了 OIDC 的部署）：行为保持不变。
- 接入 PopX 以外的生成服务（Replicate、ComfyUI 等）。
- 云端归档：单机版默认只存本地盘。

### 1.3 前置条件

Docker 修复要先提交。改动包括：[Dockerfile](../Dockerfile)、[.dockerignore](../.dockerignore)、两个 compose 文件。验证结果：生产镜像和开发 compose 都能启动，`/health` 返回正常。

---

## 2. 总体设计

### 2.1 运行模式

新增环境变量 `POPX_MODE`，取值 `standalone` 或 `multi`：

| 情况 | 生效模式 |
|---|---|
| 显式设了 `POPX_MODE` | 按设的值。设成 `multi` 但没配齐 OIDC 时，启动报错退出（沿用现有检查） |
| 没设，且配齐了 OIDC（`OIDC_CLIENT_ID`、`OIDC_CLIENT_SECRET`、`OIDC_REDIRECT_URI`） | `multi`，现有部署行为不变 |
| 没设，也没配齐 OIDC | `standalone` |

启动日志第一行打印生效的模式。

### 2.2 key 的来源和优先级

两类 key：生成网关 key（现在是 `gpi_live_…`）和大模型中转 key（现在是 `sk-…`）。D1 定为一把之后，两类填同一个值。

读取顺序：
1. 环境变量（`POPX_GENERATION_API_KEY` / `POPX_API_KEY`，`LLM_API_KEY`）
2. `DATA_DIR/credentials.json`（后台界面写入）
3. 都没有：视为未配置，沿用现在"没配 key"的降级行为

### 2.3 首次获取 key 的时序

```
浏览器              PopxTV 服务            PopX 官方
  │ 点「获取免费 key」   │                     │
  ├────────────────────>│ POST /v1/keys/anonymous (S1)
  │                     ├────────────────────>│
  │                     │<── key + 认领码 ─────┤
  │                     │ 写 credentials.json  │
  │<── 认领链接 + 二维码 ┤                     │
  │ 打开 webdev.popx.com/claim?code=… (S2)    │
  ├──────────────────────────────────────────>│ 注册/登录 → 绑定到账号
  │ 充值 (S4)                                  │
  ├──────────────────────────────────────────>│
  │ 回到 PopxTV          │ GET /v1/keys/self (S3) 查余额
  │                     ├────────────────────>│
  │<── 显示余额，可以生成 ┤                     │
```

key 在认领前后保持不变，客户端不用换 key。

---

## 3. 客户端任务：阶段 A（不依赖服务端）

阶段 A 做完后：起容器直接进后台。用户在 webdev.popx.com 手动建好 key，粘贴进来就能用。

### A1 运行模式开关

- **改动**：
  - [src/config.ts](../src/config.ts) 增加 `config.mode`，判定规则见 2.1。
  - [src/server.ts:919](../src/server.ts#L919) 的检查"对外监听必须配齐 OIDC"改为只在 `multi` 模式下生效。
- **验收**：
  - 不配 OIDC 时，`node src/server.ts` 能启动，日志打印 `standalone`。
  - 配齐 OIDC 时，日志打印 `multi`，行为和现在一致。

### A2 自动以 owner 登录

- **改动**（[src/server.ts](../src/server.ts)）：
  - 单机模式下，认证闸门（约 3106 行 `if (!me)`）之前加一步：请求没带有效会话时，取现有 owner；没有 owner 就新建一个本地 owner，然后发会话 cookie。
  - 本地 owner 的字段：`sub=local:owner`，`username=owner`。新建时调用现有的 `users.upsert(claims, 'owner')`，规则见 [src/db/index.ts:3612](../src/db/index.ts#L3612)。已经有 owner 的库（例如从多用户模式切过来的）直接用那个 owner，不新建。
  - `/oauth/login` 在单机模式下直接发会话并跳回 `returnTo`，不再去 PopX。前端三处跳转 `/oauth/login` 的代码（`canvas.ts`、`home.ts`、`page.ts`）因此不用改。
  - 单机模式下不显示登录页 `LOGIN_PAGE`。
  - `/mcp`、Bearer 令牌、签名链接这几条认证路径不变，自动登录只补"浏览器没有会话"这一种情况。
- **验收**：
  - 空库首次打开 `/`，直接进主页，`/api/me` 返回 `role: owner`。
  - 刷新后还是同一个用户。
  - `/oauth/login` 返回 302，跳回站内地址。

### A3 访问控制（对应 D4）

- **改动**：
  - [src/server.ts:12107](../src/server.ts#L12107)：单机模式下，`HOST` 默认改为 `127.0.0.1`。
  - 设了 `STANDALONE_PASSWORD` 时，A2 的自动登录改成先显示密码页。密码用 `timingSafeEqual` 比较；对登录接口按 IP 限频，例如每分钟 10 次。
  - 单机模式监听非本机地址、又没设密码时，启动日志打印醒目警告。
  - Docker 场景：容器内 supervisor 必须监听 `0.0.0.0`，所以限制放在 compose 层，端口改为 `127.0.0.1:3000:3000`。
- **验收**：
  - 设了密码时，没有会话的请求进入密码页。密码错误返回 401，连续错 10 次后被限频。
  - compose 启动后，从局域网其他机器访问 3000 端口连不上。

### A4 密钥存储

- **改动**：
  - 新建 `src/credentials.ts`：读写 `DATA_DIR/credentials.json`，权限 600。写入时先写临时文件再 rename，避免写坏；读出后缓存在内存里。
  - 这个文件不 import [src/config.ts](../src/config.ts)，`DATA_DIR` 自己解析。原因：config 要 import 它，反过来就成了循环依赖。
  - 文件内容：`{ generationKey, llmKey, installId, claim: { code, url, expiresAt }, updatedAt }`。
  - [src/config.ts](../src/config.ts) 里这几处取值改成按 2.2 的顺序读：`generation.configured`、`generation.apiKey`、`llm.apiKey`、`llmReady`、`agentGroupKeys` 中 `agentGroup` 那一条。
  - 已核实的读取点：生成网关只有 [src/gateway/client.ts:60](../src/gateway/client.ts#L60)；大模型有 [src/gateway/llm.ts](../src/gateway/llm.ts) 的 `routeFor`（235 行）、`/api/status`（820 行）、2872 行。这些地方都经过 config，不直接读环境变量，所以不用改。
- **验收**：
  - 只有文件、没有环境变量时，出图和对话都能用。
  - 两边都有时，用环境变量的值。
  - 文件权限是 600。

### A5 后台「密钥」页和接口

- **接口**（只有 owner 能调；`/api/admin/*` 已有 owner 判断，挂在下面即可）：
  - `GET /api/admin/credentials`：返回每类 key 的打码值（只露前 8 位和后 4 位）、来源（`env` / `file` / `none`），以及余额（阶段 B 接上 S3 后才有）。
  - `PUT /api/admin/credentials`：参数 `{ kind: 'generation' | 'llm', key }`。先用新 key 调上游校验：生成网关调 `/v1/images/models`，大模型中转调 `/api/status`；S3 上线后改为调 S3。校验通过才写文件。来源是 `env` 时拒绝写入，返回 409。
  - `DELETE /api/admin/credentials/:kind`：清除文件里的这一类 key。
- **换 key 后要清的缓存**：模型清单（[src/gateway/catalog.ts](../src/gateway/catalog.ts)）、价格表（`llm.ts` 的 `pricing()`），以及其他按 key 缓存的进程内数据。目标是不重启就生效。
- **界面**：加在后台（[src/web/admin-ui.ts](../src/web/admin-ui.ts)）。每类 key 一行，显示打码值、来源标签、「更换」和「清除」按钮。
- **安全**：
  - 响应体、日志、错误信息里都不能出现完整 key。上游报错如果回显了 key，转发前先打码。
  - `PUT` 请求只接受 `application/json`。
- **验收**：
  - 接口返回里搜不到完整 key。
  - 换 key 后不重启，下一次出图用的就是新 key。
  - 校验失败时不写文件。

### A6 额度不足引导

- **改动**：
  - [src/gateway/client.ts](../src/gateway/client.ts) 的 `GatewayError`，以及 [src/gateway/llm.ts:156](../src/gateway/llm.ts#L156) 识别 quota 错误的地方：增加一个统一判断 `isInsufficientBalance(err)`。S7 上线前，按 HTTP 402 或报错正文里的 `quota` / `insufficient` / `余额` 来判断；S7 上线后，改为按错误码判断。
  - 判定为额度不足时，画布卡片和对话里显示"额度不足"，附带充值按钮。按钮链接用 S4 返回的 `rechargeUrl`；S4 上线前，先指向 webdev.popx.com 首页。
  - Agent 的工具调用遇到这种错误时，返回一句明确的话："key 额度不足，需要到后台充值"。这样 Agent 会照实转告用户，不会反复重试。
- **验收**：用一把 0 额度的 key 出图，卡片上出现充值按钮；Agent 不重试，直接告诉用户。

### A7 Docker 和配置样例

- [docker-compose.yml](../docker-compose.yml)：
  - 端口改为 `127.0.0.1:3000:3000`。
  - Ollama 改为可选 profile（`docker compose --profile ollama up`），默认不启动。
  - 删掉写死的 `LLM_BASE_URL=http://ollama:11434/v1` 等变量，改为默认走 PopX 中转。
- [.env.example](../.env.example)：最前面放"单机版最少配置"，写明不配也能启动、key 在后台填。OIDC、充值、部署这几组移到后面，标注"多用户部署才需要"。
- **验收**：在一台干净的机器上，`git clone` 后执行 `docker compose up -d`，打开浏览器直接进入后台。

### A8 回归检查

新建 `scripts/check-standalone.ts`。参照 [scripts/check-boot.ts](../scripts/check-boot.ts) 的做法，每次用一份全新的空库。覆盖这些情况：
1. 不配 OIDC 时以单机模式启动，`/api/me` 返回 owner。
2. 已有 owner 的库，自动登录后还是那个 owner，不会新建第二个。
3. 设了 `STANDALONE_PASSWORD`：没有会话时返回密码页，密码错误返回 401。
4. `credentials` 接口：返回值打码；来源是 env 时写入返回 409。
5. 配齐 OIDC 时以多用户模式启动，没有会话的请求得到登录页。这一项用来确认现有部署不受影响。

---

## 4. 客户端任务：阶段 B（依赖服务端）和阶段 C（收尾）

### B1 一键获取 0 额度 key（依赖 S1）

- 后台「密钥」页在没有 key 时显示「获取免费 key」按钮。
- 点击后，服务端调 S1，请求带上 `installId` 和客户端版本号。`installId` 是首次启动时生成的随机 UUID，存在 `credentials.json`。
- 返回的 key 写入文件，认领码和认领链接也一起存下。
- 同一个 `installId` 重复点击时，S1 返回同一把 key，所以客户端不用自己防重复。
- **验收**：空库点一次按钮，模型清单能拉下来；启动日志里不再出现"清单没拉下来"。

### B2 认领引导（依赖 S2）

- key 还没认领时，「密钥」页显示认领链接和二维码（用现有依赖 `qrcode`，见 [src/pay/qr.ts](../src/pay/qr.ts)），并说明步骤：注册或登录 webdev.popx.com → 认领 → 充值。
- 认领码过期后，提供「重新生成认领码」按钮（调 S6b）。
- **验收**：用认领链接完成认领后，刷新「密钥」页，状态变为"已绑定到 xxx 账号"。

### B3 余额显示（依赖 S3）

- 「密钥」页和顶栏显示余额。只有 owner 看得到。
- 余额取值缓存 60 秒。出现一次额度不足错误后立即刷新。
- **验收**：在 webdev.popx.com 充值后，60 秒内余额更新。

### B4 合并为一把 key（依赖 S5，对应 D1）

- 「密钥」页只保留一栏，写入时同时填 `generationKey` 和 `llmKey`。文件格式不变，以后要拆回两把也方便。
- 环境变量增加 `POPX_KEY`，同时作用于两类 key；`POPX_GENERATION_API_KEY` 和 `LLM_API_KEY` 继续兼容，并且比 `POPX_KEY` 优先。

### B5 key 轮换（依赖 S6）

- 「密钥」页加「作废并换新」按钮：调 S6，拿到新 key 后写入文件，旧 key 立即失效。

### C1 单机模式隐藏多用户功能

单机模式下隐藏这些入口，代码保留，切回 `multi` 模式就恢复：
- 充值、商城（[src/pay/](../src/pay/)、`shop.ts`）
- 成员管理、权限组（`/api/admin/perms`、`/api/admin/groups`）
- PopX 开放部署（`scripts/deploy-*.sh` 的文档入口）
- 站内点数显示：owner 本来就按 `billing=popx` 计费，不扣站内点数

### C2 文档

- 更新 [README.md](../README.md) 的"快速开始"，改成单机版三步。
- [docs/DOCKER.md](DOCKER.md)：
  - 删掉不存在的 `.env.example.local` 和 `.env.example.opensource`。
  - 回调地址改为 `/oauth/callback`。
- 按实际进度重写 [docs/OPEN_SOURCE_PREPARATION.md](OPEN_SOURCE_PREPARATION.md) 的状态表。

---

## 5. 服务端任务（PopX 官方）

下面的路径、字段名都是建议，最终以服务端定稿为准。定稿后请同步回这份文档。客户端只依赖其中的语义。

所有接口都由 PopxTV 服务端调用（服务器对服务器），不从浏览器直接调用，所以不需要 CORS。只开放 HTTPS。

### S1 签发匿名 0 额度 key

```
POST /v1/keys/anonymous
请求：{ "installId": "<uuid>", "client": "popxtv", "version": "0.1.0" }
响应 200：{
  "key": "…",
  "claimCode": "ABCD-1234",
  "claimUrl": "https://webdev.popx.com/claim?code=ABCD-1234",
  "claimExpiresAt": 1798000000
}
```

- **幂等**：同一个 `installId`，key 还在有效期内时，返回同一把 key。
- **限频**：按来源 IP 限频，例如每小时 5 次。`installId` 由客户端生成，不可信，不能拿它做防滥用。
- **0 额度 key 的权限**：
  - 允许：读取模型清单（`/v1/images/models`、`/v1/videos/models`、`/v1/audio/models`）、价格（`/api/pricing`、`/api/status`）、S3。
  - 不允许：所有扣费接口，统一返回 S7 的 402。
- **过期**：长期没认领、也没使用的匿名 key 可以回收，例如 30 天。回收后返回 401，客户端会提示用户重新获取。

### S2 认领页

```
GET https://webdev.popx.com/claim?code=ABCD-1234
```

- 没登录：先走注册或登录，完成后回到这个页面。
- 已登录：显示"把这台 PopxTV 的 key 绑定到你的账号"，用户确认后完成绑定。
- 绑定后 key 的值不变，余额从此计入该账号。
- 认领码只能用一次。过期或已用过时，页面要说明原因，并提示用户回到 PopxTV 重新生成（S6b）。
- 认领完成后，页面直接给出充值入口（S4）。

### S3 查询 key 的状态和余额

```
GET /v1/keys/self
请求头：Authorization: Bearer <key>
响应 200：{
  "status": "active" | "revoked" | "expired",
  "claimed": true,
  "account": "user***",
  "balance": { "points": 1234.5, "currency": "CNY", "yuan": 123.45 },
  "rechargeUrl": "https://webdev.popx.com/recharge?key_id=…"
}
响应 401：key 无效或已作废
```

- `account` 只返回打码后的账号名。
- 客户端用它来：校验新填的 key（A5）、显示余额（B3）。
- 现状：生成网关的 `/v1/account`、`/v1/pricing` 都返回 404（见 [src/config.ts:259](../src/config.ts#L259) 的注释），目前没有任何接口能查到余额。

### S4 充值直达链接

- 格式例如 `https://webdev.popx.com/recharge?key_id=<keyId>`，由 S3 的 `rechargeUrl` 返回。
- 链接里不能带 key 本身，只能带 key 的 ID。
- 打开后先要求登录，登录后直接进入"给这把 key 所属账号充值"的页面。

### S5 一把 key 同时能用生成网关和大模型中转

- **现状**：两个系统各签各的 key。
  - 生成网关：`gpt-image-2.cdn.popx.com`，key 形如 `gpi_live_…`
  - 大模型中转：`ai.popx.com`，一套 New API，key 形如 `sk-…`
  - [src/config.ts](../src/config.ts) 的注释里写明了两者不能混用。
- **需要的**：S1 签出的同一把 key，在两个系统上都能用，扣同一个账号的余额。
- **如果做不到**：S1 改为一次返回两把 key（`generationKey`、`llmKey`），S3 分别返回两边的余额。客户端会按两把 key 处理（D1）。
- **还要确认**：大模型中转按分组（`auto`、`default` 等）绑定 key。匿名 key 默认绑定哪个分组，由服务端决定，并告知客户端。

### S6 key 轮换与作废；S6b 重新生成认领码

```
POST /v1/keys/self/rotate     (Bearer 旧 key) → { "key": "<新 key>" }，旧 key 立即失效
POST /v1/keys/self/revoke     (Bearer key)    → 204
POST /v1/keys/self/claim-code (Bearer key)    → { "claimCode", "claimUrl", "claimExpiresAt" }
```

- webdev.popx.com 的账号后台也要能看到、作废名下的 key。这是 key 泄露、而 PopxTV 那台机器已经不在手上时的唯一补救办法。
- `claim-code` 只对还没认领的 key 有效；已认领的 key 调用时返回 409。

### S7 统一错误格式

生成网关和大模型中转用同一套格式：

| 情况 | HTTP 状态码 | `code` | 附带字段 |
|---|---|---|---|
| 余额不足（包括 0 额度 key 调扣费接口） | 402 | `insufficient_balance` | `rechargeUrl` |
| key 无效、已作废、已过期 | 401 | `invalid_key` / `revoked_key` / `expired_key` | — |
| 匿名 key 签发被限频 | 429 | `rate_limited` | `retryAfter`（秒） |

响应体：`{ "error": { "code": "…", "message": "…", "rechargeUrl": "…" } }`。

- `message` 里不能回显 key。
- 现状：大模型中转余额不足时，返回的是 New API 原生错误，客户端只能从正文里匹配 `quota` / `insufficient` 这些字样（[src/gateway/llm.ts:156](../src/gateway/llm.ts#L156)）。

### S8 非功能要求

- key 只能出现在请求头里，不能出现在 URL 和日志里。
- 匿名签发的防滥用靠 IP 限频，加上 0 额度本身花不了钱。剩下的代价只是存储，可以接受。
- 接口要带版本号（`/v1/`），以后改字段时，老客户端不受影响。

---

## 6. 依赖关系与排期

### 6.1 客户端任务和服务端接口的对应

| 客户端任务 | 依赖的服务端接口 | 服务端没好之前的做法 |
|---|---|---|
| A1–A4、A7、A8 | 无 | — |
| A5 校验新 key | S3 | 调 `/v1/images/models` 和 `/api/status`，能调通就算有效 |
| A6 额度不足引导 | S4、S7 | 从报错正文里匹配关键字；充值链接先指向 webdev.popx.com 首页 |
| B1 一键获取 key | S1 | 不显示按钮，只能手动粘贴 key |
| B2 认领引导 | S2、S6b | 无 |
| B3 余额显示 | S3 | 不显示余额 |
| B4 合并为一把 key | S5 | 「密钥」页保留两栏 |
| B5 key 轮换 | S6 | 只能在 webdev.popx.com 上手动换，再粘贴回来 |

### 6.2 里程碑

| 里程碑 | 内容 | 规模 | 完成标志 |
|---|---|---|---|
| M0 | 提交 Docker 修复 | 小 | 已验证，待提交 |
| M1 | 阶段 A 全部完成 | 中 | 干净机器上 `docker compose up -d` 后直接进后台；手动粘贴 key 后能出图、能对话；`check-standalone.ts` 通过 |
| M2 | 服务端 S1、S3、S5、S7 上线 | 服务端评估 | 客户端用测试环境调通 |
| M3 | 阶段 B 完成 | 中 | 1.1 节的四条用户路径全部走通 |
| M4 | 阶段 C 完成 | 小 | 文档更新；单机模式下看不到充值和成员入口 |

服务端 S2、S4、S6 可以晚于 M2，但都要在 M3 之前上线。

---

## 7. 风险与注意事项

- **自动登录的暴露面**：能连上端口的人就是 owner。A3 的默认值（只听本机，compose 端口绑定 `127.0.0.1`）是唯一的防线。改这些默认值之前，要先评估影响。
- **现有部署不能被误切到单机模式**：判定规则依赖"OIDC 是否配齐"。线上部署如果某个 OIDC 变量拼错了，会被判成单机模式，所有人自动成为 owner。对策：
  - 线上部署显式设 `POPX_MODE=multi`。
  - A8 的第 5 项检查覆盖这种情况。
  - 发布前看一眼启动日志第一行打印的模式。
- **从单机切到多用户**：本地 owner（`sub=local:owner`）会继续当 owner。OIDC 那边配的 `OWNER_USERNAME` 不会再升为 owner（[src/db/index.ts:3612](../src/db/index.ts#L3612) 只在还没有 owner 时才升级）。要换人当 owner，需要手动处理，写进 C2 的文档。
- **备份会带上 key**：`credentials.json` 在 `DATA_DIR` 里，[docs/DOCKER.md](DOCKER.md) 的备份脚本会把它一起打包。文档里要提醒用户：备份文件和 key 一样要保密。
- **0 额度 key 能看到什么**：如果 S1 不允许 0 额度 key 读模型清单，用户在充值前看不到有哪些模型可用。这会影响第一次使用的体验，服务端定 S1 权限时请考虑这一点。

