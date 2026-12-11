---
name: popxtv
description: 用 PopxTV 操作影片、画布、资产、分镜、图片视频生成和剪辑；支持 HELL GRIND 导演规则、工程绑定和任务恢复。
---

# PopxTV

<!-- popxtv-skill-version: {{VERSION}} -->

这是能力目录。按当前任务读取下面对应文件，不要一次加载全部参考资料。

## 开工与恢复

已知任务类型时用 `doctor --task image|video|acting|all`，一次返回检查结果和相关导演规则，避免再次调用 guidance show。只有版本更新、上下文丢失或任务类型改变后才重读。

CLI：`node <本 Skill 目录>/scripts/popxtv.mjs`，下文简称 `popxtv`。Node.js 18 或更新版本，无需 npm 依赖。

1. 在用户工程目录运行 `popxtv doctor`：检查连接、版本、工程绑定、未完成任务和已启用的导演规则。提示升级时运行 `popxtv update`，然后重读本入口。连不上、或报「接入地址用不上」，多半是站点换过域名：本机凭据里那个地址改不了，让用户回 PopxTV 接入页复制新链接重装，项目与任务保留。
2. 已有绑定直接使用；需要换项目才执行 `popxtv project use <影片ID> [--canvas <画布ID>]`。不同工程独立保存 `.popxtv/project.json`。
3. doctor 返回已启用规则时，按当前任务运行 `popxtv guidance show --task image|video|acting|all`，读出 always 和相关模块。新会话、上下文压缩或恢复后也照此执行。不要把“已启用”当作已经读过规则。
4. 未完成任务使用 `popxtv jobs`、`popxtv resume <任务ID>`，不要重新创建同一批生成。

## 执行

发布时返回 503 / RELEASE_DRAINING 表示本次写入未接收；保留原任务和幂等键，等待后再操作。网络中断的写入结果可能未知，先查询原任务。新版提示、刷新网页和重新读取 Skill 都不是重做生成的授权。

- `popxtv help`：完整客户端命令目录；`popxtv help <命令>`：具体参数。
- `popxtv request GET /api/...`：调用参考资料中的任意现有 API。写入用 `--input-file <JSON文件>`，不要猜接口字段。此命令不自动重试写请求。
- `popxtv node list` 返回摘要；`popxtv node show <ID或名字>` 才取详情。
- 建卡、连上游、直接跑一条命令：`popxtv node create <名字> --type image|video|audio|text --prompt "…" [--set 键=值]… [--left <上游>]… [--run]`；改卡 `popxtv node set <ID或名字> [--set …] [--left …] [--run]`，删卡 `popxtv node delete <ID或名字>`。卡片写名字或 ID 都行，重名时会让你改用 ID。服务端补默认（同期声开、清晰度 / 画幅 / 时长对齐、别名纠正）和网页、画布助手同一份，回包 `notes` 里是它替你改了什么。复杂的一批（多张卡、多条边）仍可用 `request POST /api/films/<片>/graph`。
- 自部署的 MiniMax-H3 能调**采样步数**：`request GET /api/models` 里看这个模型的 `inferenceSteps`（4–48），建卡 / 改卡带 `--set numInferenceSteps=30`。**只在用户明确要求时填**，步数越高越慢；别的模型没有这一栏，填了会被清掉。
- `popxtv upload <本地文件>` 流式上传参考素材；`popxtv download </api/...或/media/...> --output <本地文件>` 下载产物供检查。
- 3D 模型卡（`--type model3d`，Tripo）：用户明说要 3D 才建。要一个能用的资产，先读做法 `popxtv request GET "/api/agent-skill?name=popxtv/3d-asset"`，一次做一个用 `popxtv request POST /api/model3d/make --input-file …`（带 `"run":true` 跑完整条流水线；用户指着画布上一张空的 3D 卡就带 `"nodeId"`，在那张上做、别另建），再轮询 `GET /api/model3d/pipeline?film=…&nodeId=…` 到 `busy:false`；验收图用 `popxtv download "/api/model3d/sheet?film=…&nodeId=…" --output sheet.png` 取下来自己看（带动作的取动作卡那张，下面每段动作一行，看穿模、脚陷地；没看过别说没穿模）。场景、交付、生成、后处理、价目、验收和失败怎么办照参考资料「3D 模型（Tripo）」和接在它后面那几节「3D：…」「3D 卡：…」；用户给的 GLB / FBX 用 `popxtv upload` 传（自动走 3D 那条），模型文件用 `popxtv download /media/<path>?download=1 --output <本地文件>` 取。
- `popxtv batch <ID...>` 校验目标和依赖后直接提交，不先报价、不等点头；余额不够或到了每日上限由服务端 402 拦下，照实转告用户。默认并发3，逐张 `--concurrency 1`，指定数量填整数，“全部一起”用 `--concurrency all`。单批最多64张；单说“全部出”只扩大目标范围，不提高默认并发。出完把 finished 事件里的实扣点数告诉用户。
- **做片就是在画布上建卡、连线、跑卡、拼片**：`popxtv node create … --left … [--run]` 建卡连线，`popxtv batch` 跑一批，`popxtv request POST /api/films/<片>/assemble --input-file …`（`{"nodeIds":[…]}`）拼片。这里只讲怎么操作，怎么拍你按用户要的判断。服务端会替你补：令牌建片不写模型 / 清晰度就用所有者配的「AI 默认」；视频卡声音默认开（音效、人声都在）；视频卡提示词末尾补「不加背景音乐。」，用户要音乐就在提示词里写明，服务端就不补。网页上画布助手的做片方法在 `/api/agent-skill?name=popxtv/video-production`，可选参考，不是必须照做。
- 用户在画布上用了脚本卡：`popxtv script show <ID>` 读镜头行和资产，改行照参考资料里「脚本卡」一节写回那张卡；`popxtv script storyboard <ID>` 按行建分镜图组并逐张跑（没点名行时已有图的那几镜跳过，点名 rowIds 才重出）。用户在用分镜表的片接着用它（旧接口）；都没用就走上面那条主路。
- 每个已完成节点立即输出一条 JSON 事件；本地任务文件保留幂等键和状态。网络中断或进程退出后只恢复已有任务。上游真实生成时长和限流不由客户端保证。
- 新卡、提示词、连边先写成功再生成。首帧和依赖它的视频不能无序一起下单。失败先读 `fail.retry`：`changed` 的要改了再跑，原样重跑没用；`never` 的（额度、凭据）重跑没用；同一张卡最多重跑 3 次（改了再跑也算），还不行就停，把错误原话告诉用户。客户端本身不自动重试，重跑是你再发一次 `node run` / `batch`。换更贵的模型或更高的清晰度、重跑已有产物之前先问用户。
- 工具返回成功不等于视觉验收通过。读取真实素材后判断；不能看就明确说明。模拟测试不能写成真实生成。
- 用户想让网页上的画布助手把一整件事包下来做：照参考资料「把活交给画布助手」一节，用 `popxtv request` 给她开一条会话，再 `POST …/message` 把用户原话一字不改地交过去（带 `detach:true` 和一个固定的 `requestId`），之后轮询 `GET …?status=1` 跟进；她问的题原样转给用户，要花钱的确认先问过用户再点。这条路可走可不走，平常做片用不着经过她。

## HELL GRIND

`popxtv guidance enable film-director` 将官方导演绑定到当前工程，拉取规则并缓存版本；不是生成操作。`guidance show --task ...` 按任务返回相关模块。`guidance disable film-director` 关闭。每次开工 doctor 会检查远端版本；网络不可用时明确标记缓存状态。

凭据由安装器保存在用户配置目录，不能提交到工程。工程里不保存令牌；切项目不继承其他项目的导演和任务。运行时拒绝将认证头发给其他域名。

## 能力与参考目录

{{CATALOG}}
