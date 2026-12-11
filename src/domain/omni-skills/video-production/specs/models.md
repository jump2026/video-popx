# 选型与能力（specs/models.md）

## 1. 先读场景，再筛选模型

顺序：读取当前卡片、真实入边与有效产物 → 确认素材角色和用户明确要求保留的参数 → `list_models(kind=video, requirements=当前需求)` → 检查候选和排除原因 → 用户指定只验证指定 ID，否则在合格候选中按用户偏好、影片默认确定 → 写卡后核对 notes 并重读参数 → 按既有授权规则执行。

只看目录时传 requirements=null。不按熟悉的型号、供应商名称、Skill 示例或目录先后猜能力。Skill 作者用的模型不等于用户指定；不复制源站供应商凭据或内部路由。

## 2. 明确输入角色

- `image-to-video`：确定的首帧，mode=first_frame，恰好一张。
- `first-last-frame`：确定的首尾帧，mode=first_last_frame，恰好两张。
- `reference-images`：角色、风格等内容参考，mode=references。
- `video-reference` / `audio-reference`：参考视频 / 音频；不能用续写或旧 raw edit 能力代替。
- `video-edit`：目录明确声明已接入的参考视频编辑，不自动转换成旧 mode=edit。
- `video-extend`：原生续写；仍遵守原任务身份协议，不能把任意 URL 或抽尾帧新生视频冒充原生续写。
- `image-reference` 只为旧调用兼容，新流程必须区分首帧和内容参考。素材角色不明时先澄清；不可把两张图悄悄减为一张，也不能把内容参考转成首帧。

## 3. 同一套场景要求

`task` 必填。其余字段没有明确要求时为 null（strict 工具中仍需列出全部字段）：needs、qualityPriorities、mode、referenceImageCount、referenceVideoCount、referenceAudioCount、durationSeconds、aspectRatio、resolution、generateAudio、numInferenceSteps、loraVariant、seed、negativePrompt、webSearch、watermark、autoDuration、promptLength、model、excludedModelIds、candidateLimit。

素材数量来自已核实的有效产物，不是边数；首尾帧计入图片数。没有素材写 0，未知写 null。用户明确的 false 和 seed=0 必须保留。没有声音要求时不得因 UI 默认而补 generateAudio=false。promptLength 是 Unicode 码点数，不必发送完整提示词。

## 4. 能力、限制和健康分开

消费 `generationCapabilities`（Agent 目录「能力」）的 popxtv-video-capabilities-v1；true 支持、false 不支持、null/缺失未知。未知不满足必须具备的能力或参数。

referenceLimits 的 known 按 max 检查（0 明确不支持）；unlimited 明确不限数量；unknown 未核实，不能当不限。首帧和内容参考是不同角色，即便内容参考 max=0 也可能支持首帧。blockedModes 不得复活。不同 variants 的模式、分辨率和固定步数不能拼成不存在的组合。

nativeAudio 表示始终有声，不等于开关；不能满足明确静音。模型不接受 generateAudio 时不得为实现有声擅自添加开关。limits 里的大小、格式、时长、纯音频、首帧画幅仍适用；数量不能证明真实文件编码或内容审核通过。

selectable=true 的健康 unknown 项仍可选，须告知未验证；停用/冷却不可新选，旧协议沿用有效正向确认。30 分钟测试失败标签只是提示。能力适配不等于健康，报价缺失不是免费，也不能由五秒价推算其它时长。

## 5. 用户指定或换模型

指定精确 model 时只验证它；排除模型放 excludedModelIds，不经昵称/别名重引。无合格候选就报告 capability/parameter unknown、unsupported、版本冲突或许可限制，请用户决定；不换模型、不降分辨率、不改明确秒数、不删素材。

偏好和默认也必须满足当前要求；不合格则解释，不能以偏好之名跳过筛选。换模型前区分旧模型私参和用户要求保留的参数，后者任何删改都需用户选择。

## 6. 写卡、承接和失败

推荐只读，不建卡、不改卡、不下单。写卡后检查回执 notes 并重读关键字段；既有归一化如已退档/清字段必须告知，不能宣称其余参数不变，也不自动生成。总表记录精确模型 ID、来源、输入角色、参数、版本、能力和健康边界。

跨镜承接按真实能力和用户选择确定，不按型号写死。没有原生续写不授权自动改成尾帧承接。镜头拆分/合并见 specs/storyboard.md，提示词见 specs/prompt-video.md；明确时长或素材要求有冲突先确认，不自动重规划。

已有 jobId/requestId 保留查原单；submission_unknown 只核查原任务。网络超时/504 不代表能力不支持，审核拒绝不授权改词换模型。sampleRequired/samplePlan 只是建议，不授权收费样片、自动重试或替换订单。

## 7. English boundary

Read actual inputs first, distinguish a literal first frame from content references, and match explicit requirements against the public capability contract. Unknown is not supported. Capability fit is not verified channel health. Preserve exact model IDs, variant IDs, user names and prompts. Never change a requested parameter, switch models, retry or submit a paid sample automatically.

## 生成失败与后端换模

普通源站媒体在内置画布助手内由后端统一换模，首次后最多额外10次。不得为续写或审核失败自行换模；收到 generationRetry 就报告结果，不再重开预算。无兼容项、无精确报价、手动换模待确认或任务未确认时停止；保留全部原始输入和参数。外部 HTTP/MCP/CLI run 不启用此循环。
