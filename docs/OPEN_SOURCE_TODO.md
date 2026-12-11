# 开源发行 TODO

- 核查日期：2026-12-09
- 本地基线：`master` / `438956c`
- 本清单区分源码发行、手工打包、Docker 镜像和真实服务验收。未注明证据的事项均未视为完成；既有本地 Git 改动不属于本次 TODO 结项范围。

## 本轮已补齐

- 将 Transformers 从 `4.2.0` 升至 `4.3.2`，锁定 `onnxruntime-node@1.30.0`、`adm-zip@0.6.1`、`sharp@0.35.6`；在临时干净目录按锁文件 `npm ci` 后 `npm audit --audit-level=moderate` 为 0 项。依赖树和公告见本任务修补报告（`OPEN_SOURCE_PATCH_REPORT.md`）。Node 24 满足 sharp `>=20.9.0` 要求。
- CI 的 npm audit 不再容错，并为 Gitleaks checkout 全部 Git 历史。当前发行文件扫描发现的三条只在示例文档中的测试值已替换为占位文本；merge-inclusive 全历史中的七条提交级发现（四个位置，含合并提交重复）经逐条核实为历史测试值，并用精确 commit/path/rule/line 指纹忽略。扫描工具、校验和、范围与结果见修补报告。
- 修正贡献指南失效引用及虚构联系人；安全策略和行为准则明确报告渠道未配置，避免把未经验证的邮箱或仓库链接当作有效入口。
- 根 NOTICE 汇总新增 Skill 来源及证据限制；为 Docker build context 增加备份目录和本机 Codegraph 缓存排除。README 保持简洁，并按当前 Node 24、安装、运行、登录与监听实现编写。
- 源站默认地址、后台输入提示、环境变量示例和 Docker 文档已统一为 `https://sea-e06ab6c341.host.popx.com`；连接迁移已有本地检查证据，尚未验证新源站真实接口。
- CI 增加 `main` 分支触发，将视频能力、换模、最终回执、源站识图及图片附件隔离等 8 项离线检查接入自动化，移除未执行 lint 的空任务。生成停止检查在导入应用模块前设置隔离 DATA_DIR，CI 数据目录使用 `/tmp`。8 项离线检查、后台 Chromium 交互、CI YAML、类型和模板检查通过，详见修补报告的 2026-12-09 续查记录。这是本地验证，未声称 jumpw 已运行 GitHub Actions。

## 同步到 jumpw 前的状态

- 当前开发目录仍是接手时的 `master` / `438956c`，本轮没有切分支、提交、合并或推送；既有功能和发布修补仍在工作树，不能把本地检查通过当作已同步。
- 目标地址为 `https://git.jumpw.com/pt/testopensource.git` 的 `main`。2026-12-09 在当前仓库只读查询远端仍提示需要认证；旧发布副本的只读查询也未成功。当前终端未能取得可用认证，不能据此认定账号没有仓库权限；后续须通过既有安全凭据机制完成认证，再只读核对远端最新历史。
- 发行文件应从 Git 清单构造独立目录，排除本机配置、数据、依赖、缓存及未纳入范围的 `attachments/OPEN_SOURCE_TODO.md` 原始附件；保留全部拟发行功能新文件，不直接压缩工作目录。该附件的指示未作为额外发布授权。
- Git 同步、匿名公开发行和 Docker 发行分别记录；下列授权资料与公开入口尚未闭合，Docker 和首次启动验收也尚未执行。

## 剩余阻断项

### 1. 公开匿名克隆入口及真实受理渠道

- **负责人类型**：仓库所有者／社区维护者。
- **所需输入**：确定最终公开仓库 URL、匿名克隆权限、接收安全报告和行为准则举报的真实私密渠道、一般支持入口及维护响应承诺。
- **步骤**：配置公开访问与私密报告入口；用未登录环境测试 clone 和安全报告提交流程；填入 `CONTRIBUTING.md`、`SECURITY.md`、`CODE_OF_CONDUCT.md` 的实际链接与联系人，并检查 GitHub Security Advisory 等入口的权限设置。
- **验收条件**：未登录用户能克隆；安全报告和行为举报都能送达授权维护者且不会公开；文档链接与响应承诺经过实际验证。
- **证据位置**：上述三份文档及维护者的匿名克隆、私密报告验收记录。

### 2. 八个人物 GLB 再分发权

- **负责人类型**：生成资产的账号持有人／项目所有者；必要时由法务核阅。
- **所需输入**：每个模型生成时使用的 Tripo 账号和套餐、生成日期、适用服务条款版本及允许公开下载／修改／再分发的条款或权利人书面确认。
- **步骤**：逐个对应模型和生成记录，核对发行方式及许可范围；若不能确认，决定在公开发行前移除对应模型或替换为许可明确的资源，并同步调整默认加载、清单和缺失提示。不得仅据现有 SHA-256 或本地来源说明推定许可。
- **验收条件**：八项均有可追溯再分发依据，或已从拟发行包移除并通过缺失资源回归；NOTICE 和资产说明准确。
- **证据位置**：`assets/director/characters/README.md`、`sources.json`、本 TODO 和最终发行清单。当前逐项摘要：

| 文件 | 大小 | SHA-256 |
|---|---:|---|
| `male.glb` | 2,106,516 | `37753af2502861dc91ce38b893276e27e425ee367e56f22e2e27e84a90523dec` |
| `female.glb` | 2,606,908 | `6409cc9bcfe0fa2087c79965399c7f5e5de4e875a84e0c7d77b2e87203423a18` |
| `muscular.glb` | 2,041,480 | `b10bf1a4073810068e4527edf649c6a5ad050c0abb6e25d96fc1d49b624fcfe5` |
| `slim.glb` | 2,090,544 | `9c91e26976353fd1a09c1c2d13ab28ac9baa71e201973bcf12e2b775b699a835` |
| `teen.glb` | 2,114,088 | `98e8813b3dfd01f66bbb84e76a462e4c154c5d5d897b064eaa63e0cbce82ce9b` |
| `child.glb` | 2,086,120 | `0c7cc54817ab42e26f9f80f0aa64091ea3805cdb6f6bf9c5b9ae5c2634c0ee73` |
| `broad.glb` | 2,013,920 | `92f445cc9b983cecdcf0aedf85837753597a8183198b8f0a96c3aa2655dec094` |
| `chibi.glb` | 2,087,468 | `6d71502f00dd39a825070a7fcff9ec7d41a4d7e58fb645e09e8545a46a9220e4` |

### 3. 漫剧老李六项吸收材料授权链

- **负责人类型**：上游作者／材料权利人及项目所有者；必要时由法务核阅。
- **所需输入**：材料原作者、可公开引用的原始版本和许可，或针对 PopxTV 源码、Skill 与镜像发行范围的书面再分发授权；如属用户提供材料，需提交者声明其权利来源和授权范围。
- **本轮原始来源核查**：GitHub API 可读取 `manju-laoli-skill` 记录提交的 `LICENSE`（blob `af3d443ac2edc66dd0eb990c4a8fac2a604df222`，SHA-256 `016457fec8798111fb307c02ef9f035c4ca7923fbcb3a0aa5176fb3ec765b6e4`），其 MIT 文本版权行是 `Short-Drama Director Suite contributors`；`short-drama-factory` 记录提交的 `LICENSE`（blob `23c40c8923d384002bb67bbd183b639e6eb06d7f`，SHA-256 `d7d8a34a23e119bc5ccf6eab451ade58a379a8a217a8b25525ad11599e84c938`）版权行是 `lixiaoxiao9888-create (老李)`。这些是作者仓库的许可证证据，不解决 NOTICE 所列六项上游吸收材料的独立权利链。
- **步骤**：逐项核查上游仓库和原始材料，不把上游本地 MIT LICENSE 等同于其吸收材料都已授权。无证据时由所有者决定移除、替换或暂缓包含，并检查 Skill 引用和清单。
- **验收条件**：六项各自有权利链证据，或从所有拟发行边界移除；许可证、NOTICE 与内容对应。
- **证据位置**：`assets/skills/manju-laoli/NOTICE`、对应源文件和本 TODO。待确认项为：
  1. `sd-combat-engine/references/combat-intensity-guardrails.md`（NOTICE 记为 `huhe-combat-director V2.1`）。
  2. `sd-combat-engine/references/vfx-rendering-mandate.md`（同上）。
  3. `sd-combat-engine/references/impact-frame-and-banlist.md`（NOTICE 记为用户提供的玄幻一镜到底参考稿）。
  4. `sd-xuanhuan-engine/references/epic-battlefield-protocols.md`（同上）。
  5. `sd-combat-engine/references/combat-cheatsheet.md`（NOTICE 记为 `script-writing-studio 04b`）。
  6. `sd-xuanhuan-engine/SKILL.md`（NOTICE 记为 `xuanhuan-combat-director V2.6.0 Ultimate`）。

### 4. Tripo CLI 原始版权及改写材料授权

- **负责人类型**：Tripo CLI 发布方／权利人和项目所有者；必要时由法务核阅。
- **所需输入**：`tripo-cli@0.7.3` 对应原始 LICENSE、准确版权声明，及场景资料和 Skill 改写可再分发的权利依据。
- **已收集证据**：npm 元数据的 `gitHead` 为 `d1f5ba9471c5e441e1d2e829803f2ae799b80e2a`，dist integrity 为 `sha512-PjBi7iQfOqnEfjUtZZdPjdVB0VETsLQsU+m+ZG2631HlBm6e7nN1yobJD7mWCJjd4OTIevyUuEry3vFZr7FaOA==`，标注 MIT；该版本 npm tarball 不含 LICENSE 文件。GitHub API 对应 `gitHead` 树和 tag `0.7.3` 的原始 LICENSE 查询均返回 404。本轮未取得原始版权文本；这只记录当前可复核的取证结果，不否定发布方另有许可材料。
- **步骤**：向发布方取得与确切版本匹配的版权和许可原文，并确认改写材料的可再分发范围；若无法取得，所有者决定移除／重写受影响材料或暂缓纳入。不得把 npm SPDX 字段、README 声明或本地按标准文本补写的 LICENSE 当作版权人及完整授权链证明。
- **验收条件**：原始许可、版权人、版本和改写来源可相互核对；NOTICE 与本地许可文件经核验准确，或受影响内容不再进入发行包。
- **证据位置**：`assets/skills/tripo-cli/{NOTICE,LICENSE}`、npm 包元数据及本 TODO；改写涉及 `src/domain/model3d.ts`、`src/domain/omni-skills/3d-asset/SKILL.md`。

## 按发行方式验收

### 源码仓库与源码 ZIP

- **负责人类型**：发行维护者。
- **所需输入**：最终公开仓库地址、经许可确认的发行文件集合。
- **步骤**：用未登录环境测试 clone 和源码 ZIP；检查公开 tag 内容及 Git 可达历史；核对项目自有资产、第三方声明、配置模板和扫描报告。Git 忽略的 `data/`、本机 `.git/config`、认证凭据与 `.env` 不因存在于开发机而视作已进入源码发行；本轮扫描只以 Git 可发行文件清单和本地可达历史为范围。
- **验收条件**：匿名访问可用；发行文件与许可清单一致；secret scan 无未解释发现；不把本机忽略数据误报为源码泄露。
- **证据位置**：最终 tag、公开 clone/ZIP 检查记录、Gitleaks CI 与本轮报告。

### 手工整目录打包

- **负责人类型**：制作压缩包的发行人员。
- **所需输入**：将要交付的确切工作树和压缩工具。
- **步骤**：不要直接压缩开发工作目录。优先从审核后的 Git 发行清单构建临时目录，再打包；解包后列出全部文件，搜索 `.env`、密钥、数据库、备份、`node_modules`、`.git`、`.cache`、`.codegraph` 和下载型 Skill，并复查新增资产许可。
- **验收条件**：包内文件逐项与批准的发行清单一致，无本机配置、运行数据或未经许可内容。
- **证据位置**：最终压缩包文件清单和扫描记录。

### Docker 镜像

- **负责人类型**：容器发行维护者。
- **所需输入**：Docker Engine / Compose、干净检出、镜像仓库与测试环境。
- **步骤**：在干净检出执行 `docker build -t popxtv:release-check .`；检查镜像文件清单及层中不含凭据、数据库备份、开发机依赖和预下载 MiniMax Skill；使用全新运行卷执行 `docker compose up -d --build`，验收用户侧依赖与 Skill 初始化、重复运行、失败恢复、挂载权限和重建恢复。完成后停止临时容器并清理测试资源。
- **验收条件**：构建上下文与镜像均通过内容检查；首次初始化、重复启动、失败阻断、卷权限和重建结果符合 `docs/DOCKER.md`。
- **证据位置**：镜像摘要、文件清单、容器测试日志（脱敏）和 `docs/DOCKER.md` 验收记录。当前环境无 Docker，以上命令本轮未执行。

### Node 本机运行

- **负责人类型**：发行维护者／外部验收者。
- **所需输入**：干净目录、Node.js 24+、npm、FFmpeg/ffprobe 和 fontconfig；启动所需外部身份或 AI 配置。
- **步骤**：在干净检出执行 `npm install && npm start`，按首次设置创建账号，验证默认监听 `0.0.0.0:3000`、密码登录和健康使用流程；关闭该验收进程。不要将启动验收等同于真实供应商功能验收。
- **验收条件**：依赖安装、应用启动、首次设置和登录通过；功能依赖按 mock、离线或真实渠道分别记录。本轮未启动既有服务；临时目录只做安装、审计和静态回归。
- **证据位置**：干净环境运行记录与 `docs/DOCKER.md` / `docs/REFERENCE.md`。

## 可选维护

- **依赖维护者**：持续运行 `npm audit --audit-level=moderate`；检查 Node 24 和各平台原生包兼容性，发布锁文件变更时运行对应回归。证据：`package.json`、`package-lock.json`、CI。
- **仓库维护者**：输入为受支持的 GitHub Actions 和 Gitleaks 版本；定期检查 action 版本、Gitleaks 规则、依赖公告和发行历史扫描。验收：CI 使用全历史且无未解释发现，只对人工确认的具体误报使用精确指纹。证据：`.github/workflows/ci.yml`、`.gitleaks.toml`、`.gitleaksignore` 与 CI 运行记录。
- **文档维护者**：输入为已验证的实现变更、最终链接、许可和发行结果；随实现更新 README、CONTRIBUTING、SECURITY、CODE_OF_CONDUCT、NOTICE 和本清单。验收：文档与实际流程一致，尚未确认的地址、授权、外部服务或镜像结果仍明确标作未完成。证据：对应文档及发行记录。


## 2026-12-09 接手续查（本轮新证据）

- 重新核对仍为 `master / 438956c`；接手时 56 个跟踪文件有改动，另有功能和文档新增文件。未提交、切分支、合并或推送，目标仍为 jumpw 仓库的 `main`。
- 新增 `scripts/prepare-release-candidate.ts`，可在仓库根目录执行 `node scripts/prepare-release-candidate.ts /tmp/一个不存在的候选目录`。它仅复制 Git 跟踪及非忽略新增文件，排除私有配置、运行数据、依赖、缓存和整个 `attachments/`；不读取或处理原始附件。输出 `source/`、逐文件 SHA-256 清单和 JSON 清单，明确 `approvedForPublication: false`，标记待核授权的文件。已有输出目录拒绝覆盖，符号链接拒绝复制。它不是授权审核、secret scan 或 Git 历史导出；不要直接将候选包公开。
- 在独立候选副本以 Node `v24.22.1` / npm `11.19.1` 执行实际 `npm install --no-fund --no-audit`，94 个包安装成功；锁文件与开发目录一致。随后 `npm audit --audit-level=moderate` 为 0 项。这完成了干净安装子项，**没有执行 npm start、首次设置或登录验收**。
- 重新运行类型检查、模板检查和 11 项离线回归，全部通过；Docker 初始化及下载恢复仅为 mock。详见修补报告本轮记录。
- 未登录 Git smart-HTTP 入口返回 401，带现有终端认证配置的 `git ls-remote --symref … HEAD refs/heads/main` 报无法取得密码，远端 HEAD 仍未知。匿名克隆验收未通过；未改认证配置或仓库可见性，不推断账号权限。
- 不携带认证对默认源站 `/ai.txt`、`/llms.txt`、`/openapi.json` 的 GET 均返回 401，未取得可核对的公开文档。这不证明相关契约存在或不存在；须源站维护者提供公开契约及对应版本，或安排仅限只读目录/既有任务的授权核对。不能用本地 fixture 代替。
- 授权材料和私密受理地址仍缺所有者输入；没有擅自移除、替换或批准待核资产。Docker 命令仍不可用；当前约束禁止启动服务，所以首次运行和容器运行验收继续待办，不从其他电脑绕过约束启动。
