# 开源站视频能力选型实施报告

日期：2026-11-26。依据：`/root/PopxTV/docs/OPEN_SOURCE_VIDEO_CAPABILITIES_GUIDE.md` 与 `video-capability-selection.md`。

源站交付标识：`60bbc088`（交接说明记录；本轮没有确认公网部署）。开源站实施基线：`438956c`，实现尚在本地工作区，未新增提交、推送、合并远端、启动、重启或部署服务。此前管理页翻译的七个未提交文件保留原样，未纳入本轮内容。

后续阶段已增加内置助手的源站媒体冷却与有界换模，见 [SOURCE_MODEL_FALLBACK.md](SOURCE_MODEL_FALLBACK.md)。下文“没有修改生成/重试、没有新增数据库迁移”的陈述仅描述视频能力选型阶段，不代表后续换模阶段的工作区范围。

## 1. 已实现的链路

1. 现有 source client 获取视频目录，按原连接身份、缓存分区与刷新规则保存快照。
2. `src/source/video-capabilities.ts` 运行时白名单解析 `popxtv-video-capabilities-v1`；不构造源站能力，不依赖供应商识别，不请求外网。
3. `src/source/media.ts` 保留已解析契约及 `generationCapabilitiesStatus=valid/missing/invalid`；公共输入限制也按白名单保留。
4. `src/domain/video-recommend.ts` 共享匹配能力、精确参数、素材数量与版本组合，再沿用已有控件评分和返回结构。
5. 真实画布 `list_models`、HTTP 推荐处理段、两个 MCP 入口和本机 CLI 使用同一字段与推荐器。
6. 原有输入限制压缩仍可无损展开；`list_models` 不再在 30K 字处切断能力 JSON。超过 240K 字显式返回不完整错误，要求缩小查询，不给半份目录制造结论。

没有新增供应商凭据、直连接口、必填环境变量、目录请求路径或数据库迁移。没有更改生成提交、轮询、幂等、退款、重试和本地写卡归一化实现。

### 接口与字段

- 源站：仍为 `GET /v1/videos/models`、`catalog:read`；兼容原 `models/items` 包装，不另建目录调用。
- 本站 `GET /api/models`：`video[].generationCapabilities` 及状态字段。
- 画布 `list_models`：`requirements` 为 strict nullable 对象；目录条目「能力」包含完整契约。非 video/all 禁止传入非空视频要求。
- HTTP：`POST /api/models/recommend-video`。
- MCP：`recommend_video_models`、`search_models(action=recommend-video)`，从同一属性表转发，保留 false/0。
- CLI：`pop models --json`、`pop models recommend ... --json`。

要求字段共用 `RECOMMEND_PROPERTIES`：task、needs、qualityPriorities、durationSeconds、aspectRatio、resolution、mode、referenceImageCount、referenceVideoCount、referenceAudioCount、generateAudio、numInferenceSteps、loraVariant、seed、negativePrompt、webSearch、watermark、autoDuration、promptLength、model、excludedModelIds、candidateLimit。

## 2. 语义与兼容边界

- true/false/null 保持支持/不支持/未知；缺契约、未知版本或非法结构不落回型号猜测。历史目录仍显示，新场景推荐返回 `capability-contract-unverified`。
- 已知数量 0、正数、明确 unlimited 和 unknown 分开；首帧/首尾帧不套用内容参考图片上限。
- 明确 false、seed=0 均保留；原生有声不能满足静音。检查声音时说明原生有声不接受额外开关，不代替调用方添加参数。
- 模式、blockedModes、能力有矛盾时返回 `catalog-conflict`。不同版本的模式、分辨率或固定采样条件不能拼接。
- source 模型只用源站契约；自定义网关保留旧字段的显式能力兼容，不增加按供应商/型号推断。
- `selectable`、健康与有效期继续由现有 availability 函数判断；测试失败提醒不新增禁选。匹配结果的 selection 与 pricing 分列，未知价格不补 0，不推算其它时长。
- 用户指定精确 model 时不推荐替代项；excludedModelIds 按精确 ID 排除，不作昵称/别名替换。
- 新契约的 videoEdit 表示源站参考视频编辑能力。它不改变旧 `sourceJobId + mode=edit/extend` 协议，也不解锁本站原先禁用的旧片段编辑 UI/路由。公共旧 videoEdit 开关与新 contract 内的 source 能力保持不同含义。

### 输入与写卡

`src/domain/video-requirements.ts` 提供只读的已解析素材适配器：接收有效产物身份和明确输入角色，检查首尾帧互斥、缺失素材与旧任务身份，输出真实数量，保留显式参数。

它不负责从边数猜素材、联网验证文件或替助手推断角色。当前 `list_models.requirements` 由调用方在读取卡片和有效素材后提供；没有新增自动遍历画布并改卡的入口。UI/影片默认不能无条件当成用户的硬要求。

运行时系统规则及 Skill 要求写卡后检查 notes、重读关键字段，有归一化变化必须说明。**本轮没有重写写卡路径，不能宣称程序会强制每次模型调用都执行这条创作规则。** 真实助手是否遵循该顺序仍需授权后的人工验收。

## 3. Skill 和说明同步

- `src/domain/omni-skills/video-production/specs/models.md`：改为场景先行、精确匹配，移除型号/渠道硬编码承接表与静默退档指令。
- `src/domain/agent.ts`：list_models strict schema、运行时匹配、选型规则及写卡回执说明；删除“告知后自行按较低参数继续”的视频规则。
- `src/web/skill.md`、`.claude/skills/popxtv/SKILL.md`、`src/mcp/text/tools.md`：完整参数、精确输入角色、选择/健康边界、失败停止规则；增加英文边界说明。
- CLI 参数注册表和帮助同步；未新增不存在的英文 Skill 文件。

## 4. 离线验收记录

所有检查均不加载业务 `.env`。数据库相关脚本使用 `/tmp` 的独立 DATA_DIR。回归批次额外装载网络保护：禁止真实 fetch（每个目录测试只能显式替换为 fixture）、socket connect 及 Server.listen；CLI 子进程继承保护。

| 检查 | 实际结果 |
|---|---|
| npm run typecheck | 通过 |
| check-tpl.ts | 通过，保持模板字符串约定 |
| check-css.ts | 通过 |
| check-tools.ts / check-agent-schema.ts | 通过，真实 strict 工具 schema 无漏字段 |
| check-source-video-capabilities.ts | 114 条断言通过；矩阵、真实 Agent/HTTP 处理段/API 投影/MCP/CLI |
| check-agent-recommend-video.ts | 原评分与排除回归通过；旧源站缺契约预期更新为未核实 |
| check-agent-media-catalog.ts | 217 项通过；真实 Agent、目录选择许可和 CLI 兼容 |
| check-agent-model-catalog.ts | 无损展开/不变异/回放通过；fixture 8120 → 5295 字 |
| check-source-catalog-sync.ts | 122 项通过；隔离、并发、失败、429、许可撤销 |
| check-source-video-input.ts | 通过；现有提交前角色校验未改变 |
| check-model-test-status.ts | 通过；提示时效及非禁选行为未改变 |
| npm run check:i18n | 八项现有检查通过；无新增页面布局或控件 |
| git diff --check | 通过 |

三个旧 VM 测试已补入实际中文翻译函数；它们此前在多语言代码下缺少 window/runtime。目录审计的公开视频字段白名单也已同步，不把新消费字段误报为供应商未知字段。

### C01–C28 对照

| 场景 | 证据与范围 |
|---|---|
| C01 | 新测试：source fixture → 快照/适配 → 实际 API 投影、Agent、完整 JSON；原目录压缩回归 |
| C02–C05 | 新测试：首帧/内容参考分开；extend 不顶替视频参考；旧 raw edit 不顶替已接入编辑能力 |
| C06–C08 | 新测试：blocked 冲突、null/缺字段、known 0/3、unlimited、unknown |
| C09 | 新测试：首帧/首尾帧数量与素材角色适配器；现有 source-video-input 回归 |
| C10–C11 | 新测试：明确静音、原生声音、未知声音、精确时长/画幅/分辨率 |
| C12–C15 | 新测试：同一版本组合、固定采样、seed 边界/0、false 开关、智能与固定时长冲突 |
| C16 | 新测试：纯音频禁止或权限未知均排除 |
| C17–C18 | 新测试：指定精确 ID 不替代，排除精确 ID，不解析别名重引 |
| C19–C21 | 新测试及 media-catalog/model-test-status：未知健康显式许可、停用/冷却/过期、提示不禁选 |
| C22–C23 | 新测试：非法/未知契约与字段注入；缺价保持 null，不推算 |
| C24 | 新测试：含能力契约的缓存与换连接在途响应隔离；catalog-sync 覆盖旧响应及 429/失败 |
| C25 | 新测试：真实画布、HTTP 处理段、API 投影、两 MCP、CLI 子进程；false/0 一致 |
| C26 | 新测试：匹配无对象变异、已解析素材适配、运行时检查 notes 的规则存在；未执行真实写卡/归一化工作流 |
| C27 | 新测试：零 artifact/source_jobs/credit_ledger、只有 mock GET；原任务/不确定提交策略沿用已有路径，不新增重发 |
| C28 | 新测试保留中文业务名称及精确 ID；机器状态/字段保持稳定；无新增 UI，本轮没有真实双语页面浏览器验收 |

不把上述纯函数/fixture 检查描述成真实源站联调、线上助手执行或供应商成功证明。

## 5. 可复现 fixture 示例

以下均为离线合成数据，不是现网目录或真实报价。

目录片段：

```json
{
  "id": "fixture-video",
  "selectable": true,
  "available": null,
  "availability": { "status": "unknown" },
  "generationCapabilitiesStatus": "valid",
  "generationCapabilities": {
    "contract": "popxtv-video-capabilities-v1",
    "support": { "imageToVideo": true, "imageReference": true },
    "referenceLimits": { "images": { "max": 3, "limitStatus": "known" } }
  }
}
```

这是展示片段，完整可解析契约见新测试的 `facts` fixture（包含 modes、blockedModes、完整 support/parameters/referenceLimits、variants/defaults）。

输入：

```json
{"task":"Keep existing inputs","mode":"first_frame","referenceImageCount":1,"referenceVideoCount":0,"referenceAudioCount":0,"durationSeconds":6,"aspectRatio":"16:9","resolution":"720p","generateAudio":false,"seed":0}
```

匹配输出片段：

```json
{"modelKey":"fixture-video","selection":{"可选":true,"可用":null},"pricing":{"pointRate":null,"pointsFor5s":null},"requestedValueChecks":[{"field":"generateAudio","requested":false,"status":"supported"}]}
```

若将 resolution 改成 fixture 未声明的 1080p，输出排除片段：

```json
{"modelKey":"fixture-video","reason":"requested-value-unsupported","requestedValueChecks":[{"field":"resolution","requested":"1080p","status":"unsupported","evidence":["720p","768p"]}]}
```

以上省略字段均为展示省略，不代表实际接口删除了其它能力、证据或检查。

## 6. 未完成的运行环境验收

1. 本轮没有请求真实源站；不能确认其运行服务已加载 `60bbc088` 或目录已包含新契约。
2. 取得访问安排后，只读核对源站实际 generationCapabilities 与本站目录/工具/推荐结果，记录构建标识和时间，不执行生成。
3. 服务按运维流程加载新代码后，再登录检验助手是否确实读取真实素材、区分输入角色、传 requirements 并复核写卡 notes；不能以这次离线工具测试代替。
4. 实际文件格式、时长、像素、内容审核与供应商接受情况仍由现有提交前/源站校验处理，数量和能力声明不能证明它们通过。
5. 本轮不升级旧任务、不换历史卡模型、不重新下单、不修改计费或退款。真实生成须用户另行授权。

## 7. 本地复查

使用 Node 24，不加 `--env-file`。每个涉及导入应用模块的检查都应隔离 DATA_DIR，并使用阻断真实网络/监听的 fixture。主要新增入口：

```bash
npm run typecheck
node scripts/check-tpl.ts
node scripts/check-source-video-capabilities.ts
```

其它脚本见上表。不要直接全跑包含会启动应用或发起生成的 check-all，也不要把本地验证进程指向业务 data。
