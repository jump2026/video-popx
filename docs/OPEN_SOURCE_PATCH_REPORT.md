# 开源发布条件修补报告

核查基线 `438956c`，Node `v24.22.3` / npm `11.19.1`。本地修补已完成，保留了此前 45 个跟踪改动和 11 个未跟踪文件；修改前仅对本轮目标文件做了临时恢复快照（不随交付）。没有启动或重启既有服务，没有部署、发布、提交或推送。

## 本轮修改

- `package.json`、`package-lock.json`：Transformers `4.2.0 → 4.3.2`，锁文件解析到 `onnxruntime-node@1.30.0`、`adm-zip@0.6.1`、`sharp@0.35.6`；同步更新 sharp 安装脚本许可版本。消除了审计命中的公告范围：adm-zip GHSA-xcpc-8h2w-3j85、GHSA-vwc7-r8mq-g2x9、GHSA-7q85-xj36-vmfc、GHSA-rcw4-f5rp-g42v、GHSA-j5f4-cc29-5x44、GHSA-p634-w6r4-rjp2、GHSA-c6fg-446q-cg94、GHSA-8238-w5pm-2374；sharp GHSA-f88m-g3jw-g9cj、GHSA-rgj7-g3m4-5g8c、GHSA-wq5f-xc86-pv6w。升级前 `npm audit` 为 4 个 high 级受影响包，升级后为 0 项。sharp `0.35.6` 的 Node 要求为 `>=20.9.0`，符合本项目 Node 24 要求。
- `.github/workflows/ci.yml`：移除 npm audit 的 `continue-on-error`，安全扫描 checkout 使用 `fetch-depth: 0`。
- `.gitleaksignore`、`IMPLEMENTATION_CHECKLIST.md`：把当前文档中的测试凭据改为短占位符；历史中七条提交级测试值发现（四个位置、含 merge commit 重复）用精确提交、路径、规则和行号指纹豁免，没有宽泛目录忽略。`.dockerignore` 增加备份路径和 `.codegraph` 缓存排除。
- `CONTRIBUTING.md`、`SECURITY.md`、`CODE_OF_CONDUCT.md`：修正失效或未经验证的链接与占位联系方式，明确维护者须在公开前配置并测试匿名克隆、安全报告和行为举报入口。
- `NOTICE`、`docs/OPEN_SOURCE_TODO.md`、`docs/OPEN_SOURCE_PREPARATION.md`：补充 Skill 来源证据及仍未闭合的授权范围，替换陈旧整改状态为当前分项清单。README 经核对符合当前安装、Node 24、登录及监听实现，保持简洁。

## 验证结果

- 在隔离临时副本以 Node 24 执行干净 `npm ci`（94 个包）、`npm audit --audit-level=moderate`、目标依赖树检查、`npm run typecheck`、`node scripts/check-tpl.ts`（69 个模板文件 / 107 段模板）和 `npm run check:i18n`：全部通过。
- 对升级后的实际运行时做无模型下载的导入回归：Transformers `4.3.2` 可在 Node 24 导入；`sharp 0.35.6` 原生生成 PNG 成功（libvips `8.18.8`）；`onnxruntime-node` 可导入并导出 `InferenceSession`。
- 官方 Gitleaks `8.30.1` Linux x64 工具的发布校验和通过。发行文件扫描基于 `git ls-files -co --exclude-standard` 构造的临时源码副本：0 条发现。历史扫描使用 `-p -m -U0 --full-history --all` 纳入 merge commit diff，仓库非 shallow、本地可达 42 个提交，扫描 42 个提交、0 条未解释发现；精确豁免的七条提交级发现（四个位置）均为已有文档／脚本测试值。整工作目录的初次扫描曾命中忽略的本机 `data/` 数据库、凭据和私钥，因此不用于判断源码发行；这些 ignored 文件未进入发行清单副本。
- CI YAML 经临时 `yaml` 解析器校验；并断言安全审计步骤不容错、checkout 深度为 0。7 份修改相关 Markdown 中的 22 个本地链接目标全部存在。`git diff --check` 通过。
- 已读取 npm 发布包元数据和 tarball；Tripo npm 元数据标 MIT，但 tarball 不含 LICENSE。上游对应 `gitHead` 的 GitHub API 树及 `0.7.3` 原始 LICENSE 查询本轮返回 404。漫剧老李来源仓库的原始 MIT LICENSE 已从记录提交取证并记录 blob 与 SHA-256；它不能覆盖 NOTICE 所列六项上游吸收材料的权利链。八个 GLB 的文件大小和 SHA-256 已逐项列入 TODO，未将哈希当作许可证明。

## 尚不能证明

- **当前不达到公开发行就绪**：八个 GLB、漫剧老李六项吸收材料及 Tripo CLI 改写材料仍缺权利链或明确的移除／替换决定；TODO 已逐项给出责任方、所需材料、验收条件和证据位置。
- 最终匿名克隆 URL、真实安全和举报受理渠道及其送达测试须由仓库所有者配置。本轮不猜邮箱、不更改仓库可见性或权限。
- 环境未安装 Docker；未做真实镜像构建、内容清单、卷权限、联网初始化和重建验收。未执行 `npm start` 或测试 `npm install && npm start` 首次设置流程；这些精确步骤和通过条件已列入 TODO。
- 依赖安装与原生运行时回归在 Linux x64 / Node 24 完成；本轮未做 Windows、macOS 或其他 CPU 架构实机安装验证，也未下载语音模型或调用真实外部服务。
- Gitleaks 扫描覆盖当前发行清单和本地所有 refs 的可达历史；没有确认远端不可达的其他分支、PR refs 或最终公开仓库历史。

## 2026-12-09 续查：补齐发布检查接线

接续目标是开源发布准备，没有重复修改已完成的源站地址迁移及媒体功能。当前工作目录为 `/root/PopxTV-Open-Source`，分支为接手时的 `master`，HEAD 仍为 `438956c`；本轮 Node 为 `v24.22.1`，与上文依赖升级验收环境分开记录。保留所有既有未提交改动。

### 本轮改动

- `.github/workflows/ci.yml`：push / pull_request 增加 `main`；接入工具 schema、视频能力与推荐、串行换模、生成停止、最终回执防重复、源站视觉及图片附件隔离，共 8 项离线检查。CI 显式隔离 DATA_DIR 到 `/tmp`。移除只安装依赖、未执行任何 lint 的空 job；没有宣称已完成 ESLint 接入。
- `scripts/check-agent-generation-stop.ts`：第一条 import 引入已有 `gate-env.ts`，避免直接运行此检查时通过静态依赖打开业务数据库。
- 本文及 `OPEN_SOURCE_TODO.md`：记录当前证据和剩余事项。源站默认地址已在先前本地改动中统一为 `https://sea-e06ab6c341.host.popx.com`，本轮仅核对 diff。

### 本轮实测

8 项检查各自使用 `/tmp` 独立 DATA_DIR，不加载业务 `.env`；额外 preload 禁止真实 fetch、socket connect 与端口监听，子进程继承保护。测试自行安装的 fetch fixture 只返回内存模拟数据。

| 检查 | 结果 |
| --- | --- |
| `check-tools.ts` | 83 件 strict 工具、1 件动态工具、剧本 17 件和导演 9 件 schema 通过 |
| `check-source-video-capabilities.ts` | 114 条断言通过；仅模拟目录 GET，无生成 |
| `check-agent-recommend-video.ts` | 能力匹配、排序、排除和参数校验通过 |
| `check-source-model-fallback.ts` | 465 条断言通过；37 次模拟 POST、33 次模拟查询、24 次模拟余额读取，无真实请求或本地扣费 |
| `check-agent-generation-stop.ts` | 生成停止、串行截断和未确认状态提示通过 |
| `check-agent-auto-rerun.ts` | 实际助手循环、后端最终回执防嵌套重试通过 |
| `check-source-agent-vision.ts` | 源站视觉声明、元数据读取、授权代看、空值默认和失败不回退通过 |
| `check-agent-read-images.ts` | 按能力附图、工具结果顺序和图片不持久化通过 |

- `check-admin-agents-browser.ts`：Chromium 离线文件页面、拦截 API、无应用监听。深浅色主题各在 1440 / 390px 下通过确认、取消、Esc、配置变化保护、焦点与布局检查；中文／英文确认状态分别在两种宽度下通过。没有登录真实服务，也没有进行生成。
- CI 使用临时安装的 `yaml@2.8.2` 解析，语法、重复键、`main` 触发、30 个引用脚本路径、新增 8 项检查、隔离目录、审计不容错及安全扫描完整 checkout 均通过。解析器安装在 `/tmp`，未改变项目依赖或运行中的 node_modules。
- `npm run typecheck`、`node scripts/check-tpl.ts`（69 个模板文件 / 107 段模板）、`git diff --check` 通过。上述依赖升级、审计和 Gitleaks 的既有证据沿用原记录，本轮未将其标作重新执行。
- 可复查的临时结果：`/tmp/popxtv-release-ci-pq0skutd/results.json`、`ci-structure.json` 及各检查日志；持久结论以本报告为准，临时文件不随源码发行。
- 已从 `git ls-files -co --exclude-standard` 生成 1,244 个文件的候选发行清单和逐文件 SHA-256，位于同一临时目录的 `release-manifest.json`、`release-files.sha256`。排除未纳入范围的原始附件，并确认清单不含 `.env`、本机数据、私钥、依赖、缓存或下载型 MiniMax Skill；`.env.example` 保留。候选清单仍保留上述待核权利的资产并明确标记，未打包、提交或公开。

### 当前边界与剩余事项

- 只读查询 jumpw 当前仓库仍需认证；旧发布副本也未能读取远端。因此尚未重新核对远端 HEAD，没有提交、合并或推送。
- 既有 GLB、漫剧老李吸收材料、Tripo 改写材料的授权资料，以及匿名克隆和私密受理渠道仍按 TODO 等待所有者输入；本轮未代作权利归属决定。
- 真实首次安装登录、Docker 和源站契约联调仍未验收；自动换模对 `upstream_task_failed` 等公开字段的要求见 `SOURCE_MODEL_FALLBACK.md`。只有本地 fixture 通过不能证明线上已提供字段。
- 本轮没有启动、重启或部署服务，没有真实 LLM、上传或收费请求，没有修改源站仓库。GitHub Actions 接线已检查，但没有取得托管平台实际 CI 运行结果。


## 2026-12-09 接手续查：可重建候选包与干净安装

### 当前核对与修改

接手时重新实测分支 `master`、完整 HEAD 前缀 `438956c`，最近提交为全站中英文完善、助手测试确认保护、配置加密/结算/账户体验等；不是沿用历史分支判断。原有 56 个跟踪改动和功能新增文件均保留。本轮没有提交或推送；将来发布目标为 `https://git.jumpw.com/pt/testopensource.git` 的 `main`，须先读取并保留远端历史。

- 新增 `scripts/prepare-release-candidate.ts`：从 NUL 分隔的 Git 文件列表复制候选源码，拒绝已有目标目录及源符号链接，排除配置、数据、依赖、缓存和附件；生成逐文件大小、SHA-256 及授权待核标记。该脚本不判定发行许可，不扫描历史、不安装、不启动或发布。
- `SECURITY.md`：按现有 `src/config-encryption.ts`、源站配置与凭据保存实现更新 RSA/AES 静态加密说明；移除无依据的假想漏洞示例和固定修复期限，避免与“尚未承诺时限”冲突；公告渠道不再假定为 GitHub。
- 更新 TODO 的终端认证表述和本轮验收分层；未修改模板或媒体运行逻辑。

### 本轮重新执行的证据

- Node `v24.22.1` / npm `11.19.1`。首份候选目录 `/tmp/popxtv-handoff-20261209-candidate`：1,245 个源码文件，70 项文件标记为授权范围待核（包含许可与说明文件，不等于 70 项独立侵权发现），其中人物 GLB 恰为 8 个；逐文件哈希复核全部一致。原始附件仅按路径排除，没有打开内容。
- 在该副本执行 `npm install --no-fund --no-audit`：94 个包成功安装，`package-lock.json` 与开发目录逐字节一致；`npm audit --audit-level=moderate`：0 项。安装期间只有依赖获取，没有应用启动、模型下载或收费调用。
- 当前工作树 `npm run typecheck`、`node scripts/check-tpl.ts` 通过：69 个模板文件 / 107 段模板。
- 候选副本 11 项回归全部退出 0：`check-docker-bootstrap.ts`、`check-fetch-minimax-skills.ts`、`check-tools.ts`、`check-source-video-capabilities.ts`、`check-agent-recommend-video.ts`、`check-source-model-fallback.ts`、`check-agent-generation-stop.ts`、`check-agent-auto-rerun.ts`、`check-source-agent-vision.ts`、`check-agent-read-images.ts`、`check-config-encryption.ts`。每项独立 `/tmp` DATA_DIR，不使用 `--env-file`；预加载保护阻断真实 fetch、socket connect 与端口监听，fixture 自行替换内存 fetch。Docker 壳层只交接哨兵命令，不运行应用。结果 `/tmp/popxtv-handoff-checks-raf464t0/results.json`，临时文件不承诺持久存在。
- 匿名目标仓库 smart-HTTP GET 返回 401；当前终端 `git ls-remote` 无法取得认证密码，因此没有远端 HEAD 证据，不代表账号没有权限。没有打印凭据或改凭据机制。
- 默认源站 `/ai.txt`、`/llms.txt`、`/openapi.json` 无认证 GET 均返回 401；只记录状态，未保存或输出响应正文、Key 或 Authorization。未读取源站仓库；无法由此核对 `generationCapabilities` 或 `upstream_task_failed / switch_model` 的真实公开映射。

### 本轮未闭合的验收

素材/改写授权仍按 TODO 等待权利证据或所有者发行决定；安全和行为举报的真实私密入口仍未提供，也未发送测试报告。没有重新执行历史 Gitleaks 扫描；旧报告结果不是本轮新扫描结果。Docker 可执行程序不存在；禁止启动服务的约束下，未做 Docker build/run、npm start、首次设置、登录或真实源站联调。未修改 `/root/PopxTV`，未读 `.env` 全文或真实凭据，未处理 `attachments/OPEN_SOURCE_TODO.md`，无服务启动、重启、部署、收费请求、Git 提交或推送。
