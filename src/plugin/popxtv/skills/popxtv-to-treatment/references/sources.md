# 从 PopxTV 拿素材：工具细节

这里写的是「怎么调」。调用参数以当次拿到的工具 schema 为准；下面的形状是写这份时的样子，对不上就以 schema 为准。

## 1. 项目和画布

- PopxTV 里「一部片」= 一个项目，项目下面可以有好几张画布。
- `list_projects { name, page, pageSize }`：`name` 是包含匹配，翻页看 `hasMore`。每条有 `id`、`title`、`updatedAt`。`project_list` 是同一份列表的下划线写法，`project_info { project_id }` 只读一部的详情，任用其一。
- `target_project { projectId, focusNodeId? }` 回项目头：`canvas`（这次落在哪张）、`canvases`（全部画布的 `id` 和 `name`）、`revision`、`projectContext`、`canvasUrl`。
- 怀疑手上的 `projectContext` 过时了（换了连接、隔了很久），用 `read_project_context` 核一遍。
- 之后的读调用带 `projectContext` 就落在选定的那张画布；只带 `projectId` 落在项目的默认画布（排在最前的那张）。`projectContext` 只在这次对话、这条授权里有效，换连接就重新 `target_project`。
- **用户说的是某张画布的名字**：先在 `canvases` 里找全等的名字，拿它的 `id` 当 `projectId` 再 `target_project` 一次，就选定了那张画布（之后带回的 `projectContext` 都落在它上面）。名字对不上就把 `canvases` 的名字列给用户问。**别拿默认那张冒充他说的那张。**
- **项目有好几张画布、用户报的是项目名**：默认那张读全；另外几张的名字记进内部清单，交付时说明这次读的是哪一张。从名字看最终作品明显在别的那张上（比如叫「终版」「成片」），就当成「哪一版算最终」的歧义，和别的问题攒在一起问一次。
- 用户贴的链接形如 `…/canvas?film=<项目 id>&canvas=<画布 id>`：直接拿 `canvas` 那串当 `projectId` 去 `target_project`，落的就是那张画布；链接里没有 `canvas` 就用 `film`。

## 2. 全量读

推荐顺序：

1. `get_project_snapshot { projectContext, section: "manifest" }`：目录。记下 `revision` 和每一段有几条（`sections`）。
2. 每段按需翻：`section` 取 `graph` / `scripts` / `assets` / `shots` / `media` / `timelines` / `relations` / `issues`；`offset` 从 0 起，`limit` 最大 200；**每一页都带同一个 `expectedRevision`**。
3. 某一页被拒（报错里带新的 revision）= 有人中途改了项目。没有「只补变了的那部分」这回事：从第 1 步重读，丢掉旧页。
4. 需要单张卡的全部参数、连线和媒体时用 `read_node { node }`；只要一张卡一行的清单用 `read_project { view: "nodes" }`，分组看 `view: "groups"`。
5. 脚本卡（分镜表）用 `read_script_v2 { node }`：`rows` 里有镜号、时长、画面描述、台词、景别、运镜、情绪、光线、对应的图卡 / 视频卡 id；`assets` 里有角色、场景、道具。
   剧本卡（`type: screenplay`，剧本创作模式写的文学剧本）先 `read_screenplay { node }` 拿目录（大纲、人物、场景、道具、各集正文的 path），
   再按 path 逐份 `read_screenplay_file { node, path }`。故事线、人物与场景设定优先从这里取；`draftContent` 不是 null 时照 `content`（正本）用。
6. 成片卡（智能剪辑卡）用 `read_timeline { node }`：看片段先后、各段取自哪张卡、导出的成片。
7. 所有媒体：`browse_project_media { offset, limit ≤60, expectedRevision }`，最新的在前；每条的 `resourceId` 才是身份，`source` 说明来自产物、上传、导出、候选还是资产定妆照。

`issues` 段会列出失败、还在跑的卡和断掉的连线，选版本时用得上。

## 3. 把媒体下到本地

- 工具回的 `url`（还有 `posterUrl`、`inspect_media` 的 `review` 那几条）是**带签名的临时链接，一小时内有效**，自己下载用：`curl -fL -o <本地路径> '<url>'`。
- 过期了（403 之类）就重读那张卡或那一页媒体拿新链接，别拼链接。
- 原件放工作目录（例如 `treatment-work/source/`），网页用的压缩副本另存进 `treatment/assets/...`；原件别覆盖。
- 签名链接只能出现在工作记录里。页面、使用说明、ZIP 里一律只用相对路径。
- 只下这部片里选中要用的东西，不去翻这台机器上无关的文件。

## 4. 看图、看片、听不了音频

`inspect_media { node }` 只回**存下来的元数据**（`width`、`height`、`durationSeconds`、`format`、`videoCodec`、`audioCodec`、`fps`、`hasAudio`、`model`），`null` 是不知道、不是没有。它不分析画面、不转写语音。所以：

- **图片**：`review.preview`（1024 宽）适合快速过一遍，挑定之后下 `review.original` 打开细看。`show_generation_result` 也会附一张预览图。
- **视频**：`review.poster` 是首帧，`review.filmstrip` 是 12 格胶片条——两样都只是采样，据此写的内容只能说「画面时点」，不能说看完了整段。机器上有 `ffprobe` / `ffmpeg` 就自己量、自己截：

  ```bash
  ffprobe -v error -show_entries format=duration -of csv=p=0 clip.mp4      # 时长（秒）
  ffmpeg -v error -ss 12.4 -i clip.mp4 -frames:v 1 -q:v 2 f_12.4.jpg       # 截第 12.4 秒
  ffmpeg -v error -i clip.mp4 -vf fps=1 -q:v 3 frames/%03d.jpg             # 每秒一帧，供挑选
  ```

  没有这两个工具，就只用首帧和胶片条，并在内部记录里写明。
- **音频**：这边没有听辨能力。歌词只从文字来源拿（用户给的、文字卡、脚本卡台词、项目简介）；时长用元数据或 `ffprobe`；段落起止时间没有文字依据的，一律写「估算」或「待确认」。

## 5. 助手对话

/mcp 列不出一部片的全部助手会话，也读不到整段对话。只有知道 `runId` / `agentSession` 的会话，`get_agent_status` 能给出她最后一句话、最近几步和待答的问题。对话是可有可无的辅助材料。

## 6. 路线 B 的调用

```text
create_project   { name, idempotencyKey, description? }            → project.projectId / projectContext
upload_ticket    { file_name, file_size }                          → parts[]（按 index 从 0 起逐片 POST，不能并发）
upload_complete  { path（最后一片响应里的）, upload_id }             → file_ref
create_node      { projectContext, name, nodeType: "audio",
                   params: { path: file_ref }, idempotencyKey }    → 一张音频卡
search_skill_templates { query }                                   → items[].selection
run_agent        { projectContext, message: 用户原话,
                   autoGenerate, idempotencyKey, skills?: [selection] }  → runId, agentSession
get_agent_status { runId }                                         → status / pendingQuestion / pendingApprovals
```

- 幂等键：每件事一个，断线重发用**同一个**；改了参数才换新键。`create_project` 用同一个键重发不会建出第二部。
- 上传：音频卡收 mp3 / wav / flac / ogg，单个不超过 64 MB。某片回 409 时，响应里的 `expect` 说从第几片接着发。
- `message` 是用户自己的话，原样放；分段长度、模型、清晰度这类要求只有用户自己说了才会出现在里面。
- `skills` 最多一条，放搜到的 `selection` 原样；不确定就不放。
- `get_agent_status` 的四种状态：
  - `running`：还在做。出片要几分钟，别查得太勤，隔半分钟到一分钟看一次就够（每条授权每分钟最多 60 次调用）；想给用户讲讲做到哪了用 `show_agent_progress`，它会附几张新图。
  - `waiting_for_user`：把她的题原样转给用户；拿到回答用 `answer_agent_questions { feedback: {"type":"multi","answers":{…}}, toolCallId, runId }`，题号、选项号照状态里抄，用户自己写的话放 `custom_text`。别替用户编答案。
  - `waiting_for_approval`：有要花钱的步骤，先问用户；同意了才回 `{"type":"single","question":"确认","answer":{"key":"approve"}}`。不同意就把他的原话用 `steer_agent_run` 告诉她。
  - `idle`：这一轮停了。去读画布核结果，别只信她最后那句话。
- 用户中途改主意：`steer_agent_run { message: 用户原话, idempotencyKey, runId }`。要她停：`stop_agent_run`，再查到状态不是 `running` 才算停了；已经下到上游的出图出片单停不下来，照常扣点。
- 她做着的时候，你不在这部片上建卡、改卡、跑任务。
- 验结果：`get_project_snapshot` 重读一遍；每条新视频 `inspect_media` 看 `model`、`width`/`height`、`durationSeconds`；拿不到就记「未核实」。请求里写了什么，不能当作实际用了什么的证明。
