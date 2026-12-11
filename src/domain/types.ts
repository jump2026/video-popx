/**
 * 影片工程的领域模型。
 *
 * 三层结构：
 *   Asset（默认属于一部影片；只有明确发布到共享库后才能跨影片复用）
 *     ↑ 按 id 引用
 *   Film → Shot[]（分镜行，只存引用，提示词在生成时组装）
 *     ↓
 *   Artifact（产物，带版本，可重抽）
 */

/**
 * prop（道具）单独成一类而不是塞进场景描述里：
 * 道具是会跨镜移动的 —— 同一把伞在第 1 镜收着、第 5 镜撑开，
 * 挂在场景描述上就没法只改它一处而让每一镜跟着变。
 */
export type AssetKind = 'character' | 'location' | 'prop' | 'style'

/** 运行期要校验外部传进来的 kind（HTTP 接口），类型本身编译完就没了 */
export const ASSET_KINDS: AssetKind[] = ['character', 'location', 'prop', 'style']

export interface Asset {
  id: string
  kind: AssetKind
  name: string
  /** 角色：外貌、服装、发型、妆造、配饰；场景：环境、材质、时代；道具：材质颜色磨损；风格：摄影语言、色调、胶片感 */
  description: string
  /** 参考图（相对 data 目录的路径），角色一致性的锚点 */
  refImages: string[]
  /** 归谁。**null = 所有者**（发令牌之前建的东西没有这一列可填），见 db/index.ts 的迁移注释 */
  ownerSub: string | null
  /** 默认归属的影片。null 只用于尚未归档到项目的历史数据。 */
  filmId: string | null
  /** 是否由用户明确发布到共享资产库。共享库只提供显式导入，不会静默进入别的项目。 */
  shared: number
  /** 从共享库导入时记录源资产；普通资产和历史资产为 null。 */
  sourceAssetId: string | null
  createdAt: number
  updatedAt: number
}

/** 视频档位：草稿用便宜模型只看运动对不对，成片才上贵的 */
export type VideoTier = 'draft' | 'final'

/**
 * 首页那面墙上的一块 —— 作者按下「分享到首页」之后存下来的**快照**。
 *
 * 「快照，不是活项目」：复制的人根本不去读作者的项目。
 * 所以作者后面接着改自己的片子，墙上这块**不跟着变**；
 * 要顶上去得再按一次「更新分享」。
 *
 * `filmId` 是 ON DELETE SET NULL：作者把源项目删了，墙上这块照样活着 ——
 * 它本来就是一份独立的拷贝，跟着一起消失反而是把已经送出去的东西收回来。
 * 那之后它只能被撤下，不能再更新（没有源了）。
 */
export interface Share {
  id: string
  /** 作者的源项目。null = 源项目已经删了 */
  filmId: string | null
  /** 作者。**null = 所有者**，同 `Film.ownerSub` */
  ownerSub: string | null
  title: string
  logline: string
  /** 封面（相对 data 目录，落在 `shares/<id>/` 里） */
  cover: string | null
  nodeCount: number
  shotCount: number
  /** 被复制过几次。墙上显示的那个数 */
  copies: number
  /**
   * 被点过几个赞。**现数的，不是列** —— 一人一行在 `share_likes` 里，COUNT 出来。
   *
   * 存成列就要在两处维护同一个数（表加一行、列加一），而这个数只有墙上那颗 ♡ 看。
   * 同 `Skill.users` 的处理。
   */
  likes: number
  /**
   * 审核状态。**首页那面墙只挂 `approved`**，另外两态只有作者自己和所有者看得见。
   *
   * 为什么要这道闸：墙是公开的，一块投上去所有人都看得到，
   * 而分享出去的是**快照**，撤下来也追不回已经复制走的那些。
   * 所有者自己发的直接 `approved` —— 让他审自己是空转。
   */
  status: 'pending' | 'approved' | 'rejected'
  /** 谁审的（sub）。空 = 还没人审过，或者是所有者自己发的免审那条 */
  reviewedBy: string | null
  reviewedAt: number
  /** 驳回理由。作者在自己的卡上看得见，不然他不知道该改什么 */
  reviewNote: string
  /** 展示的那几条视频，按播放顺序（2026-10-13 起作者 / 管理员自己挑，最多 9 条）。老数据是空数组，墙上照旧播 hls 目录 */
  videos: ShareVideo[]
  /** 别人能不能「用这个模板」复制整张画布。关掉时不拷画布、不存快照 */
  template: boolean
  /** 代发的管理员 sub；作者自己发的是 null */
  publishedBy: string | null
  createdAt: number
  updatedAt: number
}

/** 一条展示视频。path 落在 `shares/<id>/` 里（公开、不可撤销，同快照里的图） */
export interface ShareVideo {
  path: string
  title: string
  /** cut = 成片（剪辑卡 / 智能剪辑的输出），video = 视频卡 */
  kind: 'cut' | 'video'
  nodeId: string | null
}

/**
 * 快照本体。存成 JSON 文本挂在 `shares.snapshot` 上。
 *
 * 一条硬规矩：**不带作者的私货。**
 * 绑到作者资产 / 影片的引用一律断开，媒体文件全部拷进 `shares/<id>/`，
 * 一个都不指向作者目录 —— 否则复制的人一打开就是一墙 403（`mediaAllowed` 按主人判），
 * 或者更糟：顺着引用摸到别人的资产。
 *
 * 原来还有第二条「只带图不带视频」，2026-08-26 撤了 —— 撤的理由在 `share.ts` 文件头。
 */
export interface ShareSnapshot {
  v: 1
  film: {
    title: string
    logline: string
    aspectRatio: string
    imageQuality: string
    resolution: string
    imageModel: string
    draftVideoModel: string
    finalVideoModel: string
  }
  /** 分镜行。`key` 是作者那边的镜头 id，只当占位符用，落地时换成新 id */
  shots: (Record<string, unknown> & { key: string })[]
  /**
   * 画布，按张带。`key` 是作者那边的画布 id（同样只当占位符）。
   *
   * **老快照没有这一格**，读出来 undefined = 整份摊在新片那张「画布 1」上 ——
   * 那正是 2026-09-03 之前的行为，对已经发出去的模板来说就是它们的真实情况，
   * 所以不升 `v`。不带的后果是三张画布的片子复制过去成了一张：
   * 卡片彼此叠着、边照连，看着像画布炸了。
   */
  canvases?: { key: string; name: string }[]
  /** 节点。id 也是占位符，同上；`refId` 指镜头时填的是 `key` */
  nodes: {
    id: string
    /** 这张卡在哪张画布上（`canvases[].key`）。老快照没有 —— 全落默认那张 */
    canvas?: string | null
    type: string
    name: string
    x: number
    y: number
    w: number | null
    h: number | null
    parentId: string | null
    z: number
    refKind: 'shot' | 'film' | null
    refId: string | null
    params: Record<string, unknown>
    data: Record<string, unknown>
  }[]
  /** 边。**顺序即 createdAt 顺序**，首帧尾帧、拼片顺序全靠它 */
  edges: { sourceId: string; targetId: string; sourceHandle: string; targetHandle: string }[]
  /**
   * 画面 —— 图和视频都在这一份里。挂在哪个节点上（以及它绑的那一镜），
   * 路径已经是 `shares/<id>/…`。
   *
   * `node` 可以是 null：分镜表里选中的那一版**不一定有节点绑着它**
   * （CLI 跑出来的片子就是这样，画布上一个镜头卡都没有）。
   * 那种也要带 —— 故事板那一屏靠它，少了就是复制过去一片空。
   */
  pics: {
    node: string | null
    shot: string | null
    /**
     * 图还是视频。**老快照没有这一格**，读出来是 undefined，按图处理 ——
     * 08-26 之前发布的模板全是纯图，那个默认值就是它们的真实情况，所以不用升 `v`。
     */
    kind?: 'image' | 'video'
    /**
     * 视频的档位；图是 null。
     *
     * 填的是**产物行自己的 tier**，不是节点 `params.tier` 声明的那个 ——
     * 两者可以不一样，理由见 `share.ts` 的 `mediaOf()`。
     */
    tier?: VideoTier | null
    model: string
    prompt: string
    path: string
  }[]
}

/**
 * Skill —— 一条可复用的「怎么做」。画布 Agent 那个 `/` 菜单、Skill 面板、Skill 大库
 * 里列的每一条都是它。
 *
 * 工作流型存的是节点图 + 参数 + 提示词；指导型存按任务路由的专业规则模块。
 * 前者是用户 2026-08-14 拍的板，后者只作用于被引用的那一轮，不能冒充图纸。
 * 为什么不只存提示词：只有提示词的话，「这条 Skill 怎么做」就全指望执行它的那个模型
 * 自己想明白该摆哪些节点 —— 换个模型、换个心情，摆出来的图就不一样。
 * 存了节点图，这条 Skill 就是**确定的**：谁来执行都是同一张图。
 *
 * 而且这样一来它不依赖我们的 AI：用户自己的 Claude 读 `/api/skills/<id>`
 * 拿到的是一份能直接 `POST /api/films/<id>/graph` 的 op 数组
 * （`graph` 就是 `GraphOp[]` 原文），照着摆就行。这是「Skill 是数据不是咒语」的全部意思。
 *
 * 跟 `Share` 的分工：Share 是**一部片的快照**（成品，给人复制回去看），
 * Skill 是**一套做法**（工作流是空图纸，指导型是规则层）。两者都能公开，但公开的东西不一样。
 */
/**
 * text = 文字型（一份 SKILL.md 说明书 + 可选的其余文件）。
 * 2026-10-01 用户拍板「只用文字型，图纸型下线」：workflow 只剩老数据，任何入口都不再列、不再落地、不再新建。
 */
export type SkillKind = 'workflow' | 'guidance' | 'text'
/** 产出类型：文本 / 图片 / 视频 / 音频。guidance 是官方指导那两条自己的角标 */
export type SkillOutput = 'image' | 'video' | 'audio' | 'text' | 'guidance'
/** 文字型 Skill 的一份文件。根上那份 `SKILL.md` 存在 `Skill.prompt`，这里只放其余的 */
export interface SkillFile { path: string; content: string }

/**
 * 一份文字型 Skill 的全部内容 —— 草稿里存的、编辑弹窗里改的、保存时写回 `skills` 那一行的，都是这个形状。
 * 字段：name / description / useScenario / inputType / outputContent / resultType / markdown，
 * 上限同编辑弹窗：名称 24、介绍 30、三栏各 200、每份文件 20000。
 */
export interface SkillTextContent {
  name: string
  description: string
  useScenario: string
  inputType: string
  outputContent: string
  resultType: 'image' | 'video' | 'audio' | 'text'
  /** 根上那份 SKILL.md */
  markdown: string
  /** 其余文件（references/xxx.md 这种），可以没有 */
  files: SkillFile[]
  /** 英文短名（Skill 助手起的），新建时拿来当 slug；中文名剥不出 slug 时就靠它 */
  key?: string
  /**
   * 封面（选填，只有图片 / 视频类型才有）。
   * 存的是 `/media/skill-covers/<文件>` —— 服务端从用户上传区拷过去的那一份（见 server.ts skillCoverIn），
   * 卡片上直接当 img src 用，和官方指导型的外链封面同一个字段（skills.cover）。
   */
  cover?: string | null
}

/**
 * 草稿。Skill 助手每写一版都落在这儿，用户点「保存」才写进 `skills`。
 * skillId 不为空 = 改已有那一条的草稿（保存写回那一条）；为空 = 保存时新建。
 * transcript 是 Skill 助手跟用户的往返，下一轮接着问靠它（不去聊天历史里猜）。
 */
export interface SkillDraft {
  id: string
  ownerSub: string
  sessionId: string | null
  skillId: string | null
  mode: 'create' | 'update' | 'test'
  content: SkillTextContent | null
  /** ask = 这一条是助手摆出去等他答的题（下一句进来时提醒主 Agent 把原话交回给它） */
  transcript: { role: 'assistant' | 'user'; text: string; ask?: boolean }[]
  /** interview = 还在问、没写出东西；draft = 有一版了；applied = 已经保存进 skills */
  status: 'interview' | 'draft' | 'applied'
  version: number
  createdAt: number
  updatedAt: number
}
export type SkillGuidanceTask = 'always' | 'image' | 'video' | 'acting'

/**
 * 指导型 Skill 的一块可按任务装入上下文的规则。
 *
 * `tasks` 不是给模型看的自然语言标签，而是服务端的确定性路由键：用户这一轮只在改静帧，
 * 就没有理由把表演和对白那几页也塞进去。`always` 是无论任务形状都必须带的总则。
 */
export interface SkillGuidanceModule {
  id: string
  name: string
  summary: string
  tasks: SkillGuidanceTask[]
  prompt: string
}

export interface SkillGuidance {
  /** 内置规则修订号。官方规则升级时用它把活库里的旧版安全推进一版。 */
  revision: number
  /** 画布 Agent 的生效范围；session = 启用后持续到用户明确关闭或换会话。 */
  scope: 'session'
  modules: SkillGuidanceModule[]
}

export interface Skill {
  id: string
  /** 斜杠名，全局唯一，`/` 菜单和芯片认它。形状如 `film-director` */
  slug: string
  /** 作者。**null = 内置**（17 条玩法工作流 + 官方指导），同 `Film.ownerSub` 的口径 */
  ownerSub: string | null
  /** workflow = 节点图；guidance = 会话级专业规则，不摆节点。老数据迁移后全部是 workflow。 */
  kind: SkillKind
  name: string
  /** 一行小字。面板每行第二层、大库卡片上那两行截断的描述 */
  blurb: string
  /**
   * 下面三栏是三字段契约：详情弹窗上就是「使用场景 / 如何使用 / 产出」三行。
   * 它们回答的是「**我该不该用这条、要递给它什么、会拿回什么**」。
   *
   * 这三栏不只是**给人看的说明书**，也是**给机器看的接口** —— 用户自己的 Claude 读 `/api/skills` 挑 Skill，
   * 光有 `blurb` 那一句话它只能猜；有了 `needs` 它才知道要先准备哪些素材，
   * 有了 `yields` 它才知道跑完该拿什么去接下一步。
   * `briefForAgent` 把这三栏原样念给执行者，就是为了这个。
   *
   * 三栏都可以是空字符串（老数据、随手存的草稿），**空就不渲染那一行**，不要填占位话术。
   */
  /** 使用场景：什么时候该用这条 */
  scenario: string
  /** 需要你给什么：源图几张、要不要参考图、要写哪些设定（界面上叫「如何使用」） */
  needs: string
  /** 产出什么：几张图 / 几段视频、分辨率、能不能直接接下一步 */
  yields: string
  /** 封面（相对 data 目录，落在 `skills/<id>/` 里）。null = 前端画个占位 */
  cover: string | null
  /** 分类芯片，见 `SKILL_CATEGORIES` */
  category: SkillCategory
  /**
   * 封面右上那枚黑底角标：这条 Skill 产出的是什么。
   * **跟 `yields` 不是一回事** —— 这个是给角标用的枚举，`yields` 是给人和机器读的一句话。
   */
  output: SkillOutput
  /** 给执行者看的提示词。Agent 把它当这一轮的任务书 */
  prompt: string
  /**
   * 节点图。**`GraphOp[]` 原文**，里面的 id 是这条 Skill 自己的局部名
   * （`src`/`gen1` 这种），落地时统一换成新 uuid —— 换的逻辑在 `domain/skills.ts` 的
   * `instantiate`，跟 `ShareSnapshot` 那套占位符 id 是同一个套路。
   */
  graph: unknown[]
  /**
   * 参数默认值（模型、清晰度、比例…）。
   *
   * **不校验也不锁死**：CLAUDE.md 那条「不要在调用方写死模型」在这儿同样成立 ——
   * 存的时候不管网关有没有这个模型，用的时候拿 `/api/models` 现对一遍，
   * 对不上就落回网关默认值并在返回里说清楚（`power/validate` 干的就是这件事）。
   * 写死会让一条去年存的 Skill 在模型下架之后直接跑不动。
   */
  params: Record<string, unknown>
  /** 只给 guidance。workflow 为 null，不能把它塞进 params 冒充节点默认值。 */
  guidance: SkillGuidance | null
  /** private = 只有自己看得见；public = 上了大库那面墙 */
  visibility: 'private' | 'public'
  /** 每存一次 +1。历史留在 `skill_versions` 里，改坏了能翻回去 */
  version: number
  /**
   * 用过的人数（去重）和总次数。大库卡片上那个 👥 显示前者。
   *
   * `users` 不是列，是 `skill_uses` 现 COUNT 出来的。
   */
  users: number
  uses: number
  /** 1 = 内置，不能删也不能改（想改就「另存为我的」）。0 = 用户自己产的 */
  builtin: number
  createdAt: number
  updatedAt: number
}

/**
 * 分类芯片：大库那一行。
 */
export const SKILL_CATEGORIES = [
  '推荐', '专业影视', '商业广告', '短剧漫剧', '动漫游戏', '音乐MV', '自媒体创作', '通用技能',
] as const
export type SkillCategory = (typeof SKILL_CATEGORIES)[number]

/**
 * 一条 Skill 的某一版。`update` 每次把**改之前**的那份压进来，所以
 * 最新一版永远在 `skills` 表里，这张表存的全是旧的 —— 跟 git 的 HEAD 与历史一个道理。
 */
export interface SkillVersion {
  id: string
  skillId: string
  version: number
  kind: SkillKind
  name: string
  blurb: string
  /** 三字段契约跟着一起存历史 —— 它们和 `blurb` 是同一层的东西，改坏了同样要能翻回去 */
  scenario: string
  needs: string
  yields: string
  prompt: string
  graph: unknown[]
  params: Record<string, unknown>
  guidance: SkillGuidance | null
  /** 谁改的、改之前长什么样。空字符串 = 没写说明 */
  note: string
  createdAt: number
}

/**
 * 文件夹 —— 项目管理页上跟项目卡并排的那种格子。
 *
 * **只有一层，不能套娃。** 「移动至文件夹」是个 140 宽的 Popover，
 * 里面平铺列文件夹名，没有第二级；文件夹卡的 ⋯ 菜单四条里也没有「移动至文件夹」。
 * 多做一层就立刻要回答「删掉父文件夹，子文件夹去哪」这种问题。
 *
 * 归属规则和 Film / Asset 同一套：**null = 所有者**。
 */
export interface Folder {
  id: string
  name: string
  /** 封面图（相对 data 目录的路径）。null = 用默认的那个文件夹形状 */
  cover: string | null
  ownerSub: string | null
  createdAt: number
  updatedAt: number
}

export interface Film {
  id: string
  title: string
  /** 一句话故事，写分镜时的总纲 */
  logline: string
  aspectRatio: string
  /** 静帧画质档位 '512'|'1K'|'2K'|'3K'|'4K'。只存语义，具体参数名由 gateway/params 按模型翻译 */
  imageQuality: string
  resolution: string
  imageModel: string
  draftVideoModel: string
  finalVideoModel: string
  /** 全片统一的风格资产 id。组装提示词时**只带名字进每一镜**，描述不带（见 `assembler.ts` 文件头） */
  styleAssetId: string | null
  /** 在哪个文件夹里。null = 没归档，直接摆在项目页根上 */
  folderId: string | null
  /**
   * 用户自己指定的封面（相对 data 目录的路径）。
   *
   * null **不等于没封面** —— 那时回落到「第一镜选中的静帧」，
   * 也就是 `GET /api/films` 一直在算的那个值。有这一列是因为卡片菜单里
   * 有「修改封面」，而自动算出来的那张常常不是人想给别人看的第一眼。
   */
  cover: string | null
  /**
   * 分镜进度游标，一行自由文本（`3/3（全部完成，Shot02已修订）`）。空 = 还没开工。
   *
   * 对应分镜表文件头那一行「# 游标: 3/3」。
   * 它回答的是「新开一条会话的 AI 从哪儿接着做」——
   * 「做完几镜」能从产物算出来，「用户要求返工 Shot02」算不出来，所以是文本不是数字。
   */
  progressCursor: string
  /** 归谁。**null = 所有者**，同 `Asset.ownerSub` */
  ownerSub: string | null
  /**
   * 被删掉的时刻，`0` = 还在。
   *
   * 删工程是**软删**：用户那边列表里没有了、按 id 也打不开，
   * 库里这一行连同分镜、节点、产物记录一个不少地留着，管理员在后台回收站看得到。
   * 判据和为什么在 `db/index.ts` 那段迁移注释里。
   */
  deletedAt: number
  /** 按下删除的那个人（不一定是片主 —— 所有者也删得动别人的片）。没删过就是 null */
  deletedBy: string | null
  /**
   * 最后一次有人（或助手）动这部片的时刻，管理后台「工程」页按它排（2026-10-12）。
   * `updatedAt` 答不了这个：改画布不刷它，后台补封面反倒会刷它。写入点在 db/index.ts 的 touchFilmActivity
   */
  lastActivityAt?: number
  /** 那一下是什么：canvas 改画布 / agent 助手对话 / image·video·audio 生成 / created 刚建 */
  lastActivityKind?: string
  createdAt: number
  updatedAt: number
}

/**
 * 情节里的某几个字，指的是画布上某个资产。
 *
 * **存的是文本片段本身，不是下标。** 理由很实在：用 offset 的话，用户在句子前面加两个字，
 * 后面所有引用就整体错位，指到半个词上。存文本片段，改完描述重新找一遍就行，
 * 找不到就是这个引用没了 —— 一个安静的降级，不会指错。
 */
export interface EntityRef {
  /** 情节里的原文片段，比如「黄昏的旧教室」 */
  text: string
  /**
   * 指向谁。优先是我们资产库里的真 id；
   * 也允许 `scene-1` / `char-2` 这种还没建成资产的语义占位
   * ——两种混着用，因为写分镜的时候资产往往还不存在。
   */
  assetId: string
}

/** 台词按句拆开，每句挂到说话的人身上。`kind` 区分对白和画外音 */
export interface DialogueLine {
  text: string
  /** 说话的人。资产 id 或角色名，解析规则同 EntityRef.assetId */
  characterRef: string
  kind: 'speech' | 'voiceover'
}

/**
 * 「已经出过的画面，还配不配得上现在这一行」。
 *
 * `synced` = 当前选中的产物就是在这一行现在这个样子下跑出来的；
 * `none` = 还没出过，或者出过但这一行后来改了。
 * 取值只有这两个，没有第三种。
 */
export type PromptState = 'synced' | 'none'

/**
 * **提示词自己**那一格的状态 —— 跟上面 `PromptState` 是两件事，别混。
 *
 * 上面那个管「已经跑出来的画面还新不新鲜」，这一个管「这段字到没到位」，四档：
 *   `none` 未生成 · `synced` 已生成 · `stale` 需重算 · `generating` 合成中
 *
 * 行上同名的 `imagePromptState` 在 `dirty.ts` 开头解释过，指的是**产物新鲜度**，不是这一个。
 * 所以这一个不落库、只在下发给界面的那份预览里算出来（`assembler.ts`）——
 * 落一列同名的进去，两个含义迟早会被下一个人拌在一起。
 */
export type PromptTrackState = 'none' | 'synced' | 'stale' | 'generating'

/**
 * 这一行的两段提示词是**怎么来的** —— 对应分镜行上那个「生成方式」开关。
 *
 * `assemble` = 免费档「自动拼接」：`assembler.ts` 拿这一行的各列现拼，
 *   不花钱、永远跟着字段走。这是默认，也是我们唯一有过的那一档。
 * `ai` = 付费档「智能合成」：`pipeline/compose.ts` 打一发模型，写出**成品**提示词
 *   （视频那条是七段式：出场角色 / 背景场景 / 参考图使用规则 / 前一个分镜描述 /
 *   分段描述 / 输出约束 / 视觉风格），落在 `imagePrompt` 和 `imageToVideoMotionPrompt` 上。
 *   这时候组装器**原样送出**，不再往外包 `【景别】【角色】` 那些段 ——
 *   包了就是在成品外面再套一层壳，两套结构互相打架。
 *
 * 为什么要存这一格：两档写的是同一个字段，而 `imagePrompt`
 * 一直只是「画面」那一段的料，外面还有一层拼装。所以「这一格里躺的是料还是成品」
 * 必须是可判的，否则同一个字段两种含义，组装器无从下手。
 */
export type PromptMode = 'assemble' | 'ai'

/**
 * 一行 = 一个镜头。字段划分对齐专业分镜表：
 * 把 lightingAndAtmosphere、emotion、shotSize 拆成独立字段而不是揉进一句提示词，
 * 是为了能「扫列」检查连续性 —— 光线跨镜漂移是 AI 视频最明显的破绽。
 */
export interface Shot {
  id: string
  filmId: string
  shotNumber: number
  durationSeconds: number

  /** 情节 / 画面描述 */
  plotDescription: string
  /** 景别：特写 / 近景 / 中景 / 全景 / 远景 */
  shotSize: string
  /** 机位角度：平视 / 仰视 / 俯视。定的是静帧的取景，所以进画面提示词 */
  cameraAngle: string
  /** 运镜：固定 / 推镜 / 拉远 / 左摇 / 右摇 / 上升 / 环绕 / 手持轻晃…… 只影响运动，所以进视频提示词 */
  cameraMovement: string
  /** 角色动作与表演定位 */
  characterAction: string
  /** 微表情及心理状态 */
  emotion: string
  /** 场景环境描述 */
  sceneTags: string
  /** 灯光布局与环境氛围 —— 连续性最关键的一列 */
  lightingAndAtmosphere: string
  /** 音效 / 环境音 */
  audioEffects: string
  /** 角色台词及语气 */
  dialogue: string

  /** 出场角色（Asset.id），组装时展开成完整外貌描述并附参考图 */
  characterIds: string[]
  /** 场景资产（Asset.id） */
  locationId: string | null
  /** 本镜出现的道具（Asset.id） */
  propIds: string[]

  /**
   * 这一镜专用的参考帧图（绝对路径或相对 data 目录）。
   * 资产参考图管「长得像谁」，这张管「构图像这样」——
   * 想复刻某个机位、某个姿势、某张实拍照时用，优先级排在资产参考图之前。
   */
  referenceImage: string | null

  /** 静帧生成提示词。留空则由组装器从上面各字段自动合成 */
  imagePrompt: string
  /** 运动提示词，喂给视频模型 */
  motionPrompt: string
  /**
   * 图生视频专用的运动提示词。留空则退回 `motionPrompt`。
   *
   * 分两条存，道理在 `assembler.ts` 里已经写过：
   * 有首帧的时候，长相、服装、场景都已经在画面里了，再复述一遍反而让模型「重新想象」；
   * 没首帧的时候这些又必须说。同一句话满足不了两边。
   */
  imageToVideoMotionPrompt: string

  /** 情节里哪几个字指的是哪个资产 */
  plotDescriptionEntityRefs: EntityRef[]
  /** 最终静帧提示词里的实体位置。和上面那条一样是「哪几个字指谁」，只是标在成品提示词上 */
  finalImagePromptEntityRefs: EntityRef[]
  /** 最终运动提示词里的实体位置 */
  finalVideoPromptEntityRefs: EntityRef[]
  /** 台词拆成句。`dialogue` 那一栏仍是人读的原文，两者都留着 */
  dialogueLines: DialogueLine[]
  /** 旁白 / 画外音。和台词分开：一个要对口型，一个不要 */
  voiceover: string
  /** 道具关键词串，和 `sceneTags` 对称 */
  propTags: string

  /**
   * 上次「画面产出对得上这一行」时，画面相关字段的 8 位哈希。
   * 和 `imagePromptState` 一起用：状态说有没有同步过，哈希说同步的是不是现在这一版。
   * 只比哈希不够 —— 「从没生成过」和「生成过又改回来了」哈希是一样的。
   */
  textHash: string
  /** 同上，运动 / 声音相关字段的哈希，配 `videoPromptState` */
  payloadHash: string
  imagePromptState: PromptState
  videoPromptState: PromptState

  /**
   * 这一行的提示词是拼出来的还是模型写出来的。默认 `assemble`（免费档），
   * 跑过一次 `pipeline/compose.ts` 之后变 `ai`。
   * 人手改回 `imagePrompt` 不会自动切回来 —— 改的是成品，成品还是成品。
   */
  promptMode: PromptMode
  /**
   * 上次「智能合成」那一刻，**送进模型的那些格子**的 8 位哈希（`dirty.ts` 的 `hashComposeSide`）。
   * 和上面 `textHash` 是同一个套路，管的东西不同：那个管「画面还新鲜吗」，
   * 这个管「合成出来的那段字还配得上这一行吗」。
   * 免费档恒为空 —— 现拼的提示词过不了期。
   */
  composeHash: string
  /**
   * 上次「智能合成」**写出来的那两段字**本身的 8 位哈希（`dirty.ts` 的 `hashComposeOut`）。
   *
   * 上面 `composeHash` 算的是**输入**，这一格算的是**产出** —— 两格缺一不可，
   * 因为它们回答的是两个不同的问题：
   *   `composeHash` 对不上 → 行改过了，这段字过期了（`composeStale`）；
   *   `composeOutHash` 对不上 → **这段字被人手改过**（`composeEdited`）。
   *
   * 加它是为了 merge 档（批量重算提示词时保留手编版）——
   * 「保留手编版」这件事，前提是认得出哪一行是手编的。
   * 认法用哈希不用一个「改过了」的开关：开关要在每一条写路径上记得打，
   * 漏一条就永远认不出来；哈希是算出来的，漏不了，而且「改坏了又改回来」会自动不算手编。
   *
   * 免费档恒为空 —— 那一档的 `imagePrompt` 非空本身就是手写覆盖（`assembler.ts` 那条），
   * 不需要再拿哈希认一遍。
   */
  composeOutHash: string

  createdAt: number
  updatedAt: number
}

/**
 * `breakdown` 是**账**不是产物。
 *
 * 逐帧拉片切出来的分镜帧和片段是本地 ffmpeg 出的，一分钱没花，但它们得有产物行 ——
 * 画布上的图 / 视频节点只认 `artifacts.selectedForNode`，没有行就等于那张图不存在。
 * 那些行 `points` 记 0（跟 `copyToNode` 同一个道理：这一步没有再花一分钱）。
 * 音轨不在此列：音频节点自己那一格 `params.path` 就是它的画面，不走产物那条路。
 *
 * 真花钱的是问模型那一发 —— 它没有文件，只有 token 和点数，就是这一种。
 * 少了它，这笔钱只能挂在某个帧上冒充「这张图花了 4 点」，日限和账单都对不上。
 *
 * `script` 是同一类账：脚本节点跑一次（剧本 → 元素表 + 分镜表）也只烧 token、
 * 不产文件。这一列是 `TEXT NOT NULL` 没有 CHECK，所以加它是纯类型改动，不用迁移。
 *
 * `text` 同上（2026-08-23）：文本节点跑一次也只烧 token，产出是卡上那段字。
 * 它和 `script` 的差别只在产出落到哪儿 —— 分镜表 vs 自己的 params.text。
 */
/** `audio` 2026-09-21 起有了：上游上了四个音频模型，音频卡自己能出声了（`pipeline/generate.ts` 的 produceAudio） */
export type ArtifactKind = 'image' | 'video' | 'audio' | 'breakdown' | 'script' | 'text' | 'animation' | 'model3d'
export type ArtifactStatus = 'pending' | 'running' | 'completed' | 'failed'

/**
 * 同一图片任务里的一个本地候选。它不是一条新的 Artifact，也不增加 variant。
 * index 沿用网关返回值；path 才是后续画布、下载、归档使用的稳定地址。
 */
export interface ArtifactCandidate {
  index: number
  path: string
  mimeType: string
  width: number
  height: number
  size: string
  /** 上游对这一格真实开放的后续操作；不能按模型名猜。 */
  availableActions?: string[]
  actionable?: boolean
}

/**
 * 一次生成的产物。同一镜头的多次重抽 = 多条 variant，
 * selected 标记当前采用的那条。永远不覆盖，抽坏了能退回去。
 */
export interface Artifact {
  /** Local/source archive state; never replaces generation or billing state. */
  archive?: { objectId: string | null; state: string; error: string | null; size?: number; localAvailable?: boolean }
  id: string
  /** 属于某一镜时有值 */
  shotId: string | null
  filmId: string | null
  /** 属于某个资产时有值（角色定妆照）。与 shotId 二选一。 */
  assetId: string | null
  /**
   * 由画布上哪个节点跑出来的。
   *
   * 绑了镜头的节点两个都有值：产物照旧按镜头归档（版本、选中、成片装配都靠它），
   * nodeId 只是「谁点的这一下」的记录。没绑镜头的节点（自己填提示词那种）
   * 就只有 nodeId —— 版本和选中改按节点算，否则所有游离产物会挤在同一个作用域里互相顶掉。
   */
  nodeId: string | null
  kind: ArtifactKind
  /** video 专用：draft / final；image 恒为 null */
  tier: VideoTier | null
  variant: number
  status: ArtifactStatus
  /** 网关 jobId，断线后凭它继续查，绝不重复创建 */
  jobId: string | null
  model: string
  /** 本次实际送出的完整提示词，可见可改是产品的核心承诺 */
  prompt: string
  /** 本次调用的完整参数快照 */
  params: Record<string, unknown>
  /** 落盘相对路径 */
  path: string | null
  /** 网关返回的实际扣点，不是估算 */
  points: number | null
  /**
   * **上游真收了多少**，`points` 是**我们向用户收了多少** —— 两本账（2026-09-16）。
   *
   * `null` = 跟 `points` 一样，也就是「没配过价、上游收多少扣多少」，
   * 这是绝大多数行的样子（历史行全是，今天新生成的也是，除非所有者给那颗工具配了价）。
   * 只有配过价、两个数真的不一样时才写进来 —— 写满的话六千多行历史数据要回填，
   * 而回填本身会把「没配过」和「配了但刚好一样」搅成一件事。
   *
   * 想知道某一单赚了多少：`(points ?? 0) - (upstreamPoints ?? points ?? 0)`。
   */
  upstreamPoints: number | null
  /**
   * 这笔钱**从用户余额里真扣过**（`pipeline/generate.ts` 的 settle）。
   * 所有者本人和走 popx 账的用户恒为 false —— 那两种 points 照记、余额不动。
   */
  settled: boolean
  /** 失败之后**退回去过**（同一处的 refund）。失败单退款是常态，不是例外 */
  refunded: boolean
  error: string | null
  /** 当前采用的那一版。同一 shot+kind+tier 下至多一个 true */
  selected: boolean
  /** 谁触发的这次生成（User.sub）。null = 本机 CLI，即所有者本人 */
  userId: string | null
  createdAt: number
  updatedAt: number
}

export interface ShotWithArtifacts extends Shot {
  image: Artifact | null
  draft: Artifact | null
  final: Artifact | null
  variants: Artifact[]
}

// ---------------------------------------------------------------- 画布节点图

/**
 * 节点类型。
 *
 * **这里的每一种都是真能跑起来的。**「渠道没有的能力不画成灰占位，是整块不存在」
 * 这条规矩到今天仍然作数。
 *
 * `audio` 曾经因为这条规矩被整块删掉（PopX 音频模型 0 个，建出来是个跑不了的壳）。
 * 2026-08-12 加回来了，而且**一天都没当过占位品**：逐帧拉片的音乐维度会真切出
 * 一段 wav 落成这种节点。它现在是「产物节点」不是「生成节点」——
 * 卡上没有运行按钮，因为音源仍然只能从已有视频里抽，不能凭空生成。
 *
 * `breakdown` 是逐帧拉片。它是唯一一种**吃视频、吐一堆别的节点**的类型：
 * 跑一次会往画布上落若干 image / video / audio 节点和几个组，自己什么产物都不留。
 *
 * `group` 是分组框 —— 只存在于画布，不参与执行。
 * `upload` 是用户自己传上来的素材：不生成、不花钱，只是把一张图或一段视频摆进图里。
 * `link` 是同一件事的另一条入口：贴一条 B 站 / 小红书 / 直链地址，抓回来的东西
 * 变成挂在它下游的独立 `upload` / `audio` 卡 —— 它自己只是那条链接的落脚点。
 *
 * 这份名单里原来还有个 `custom`（便签）。2026-08-16 删了：线上 0 个节点 0 条边，
 * 文本节点把它的活全接了，理由记在 `nodeTypes.ts` 原来那一格上。
 */
export type NodeType =
  | 'director'
  | 'text'
  | 'upload'
  | 'link'
  | 'image'
  | 'video'
  | 'audio'
  | 'script'
  | 'storyboard'
  | 'video-clip'
  | 'breakdown'
  | 'group'
  | 'screenplay'
  /** 3D 模型（Tripo，2026-10-26）。形状照我们自己的卡推（domain/model3d.ts 文件头） */
  | 'model3d'

/**
 * 节点可以「绑定」到一条已有的领域数据上。
 *
 * 这是必须要有的：
 * 我们的生成管线是按 shot / asset 组织的（提示词拼接、产物版本、扣点记账全挂在上面），
 * 节点图如果自带一套平行的数据，同一个镜头就会有两份真相。
 * 所以节点只持有引用；没绑定的节点（便签、分组、手动加的图）refKind 为 null。
 */
export type NodeRefKind = 'shot' | 'asset' | 'film'

/**
 * 一部片子里的一张画布。film 相当于工作空间。
 */
export interface Canvas {
  id: string
  filmId: string
  name: string
  /** 手工排序用，小的在前。新建的取 max+1 —— 不靠 createdAt 排，那样将来想拖动就没地方记 */
  sortOrder: number
  createdAt: number
  updatedAt: number
}

export interface GraphNode {
  id: string
  filmId: string
  /** 落在哪张画布上。老库回填成本片第一张（见 db/index.ts 的多画布迁移） */
  canvasId: string
  type: NodeType
  /** 显示名。改名走 `--name`，不进 params */
  name: string
  x: number
  y: number
  /** null = 用该类型的默认尺寸。只有挂了拉伸手柄的那几种会写（text / script / group，见 NodeSpec.resizable） */
  w: number | null
  h: number | null
  /** 所在分组。删组不删子节点，只是解除归属 */
  parentId: string | null
  /** 层级，大的在上。新建节点取当前最大值 +1 */
  z: number
  refKind: NodeRefKind | null
  refId: string | null
  /** 走 schema 校验的参数 */
  params: Record<string, unknown>
  /** 不校验的自由字段 */
  data: Record<string, unknown>
  createdAt: number
  updatedAt: number
}

/**
 * 连边。边就是数据流：上游节点的产物喂给下游。
 * 端口名区分同一节点上的多个入口（比如 image 节点的「参考图」和「提示词」）。
 */
export interface GraphEdge {
  id: string
  filmId: string
  /** 落在哪张画布上。老库回填成本片第一张（见 db/index.ts 的多画布迁移） */
  canvasId: string
  sourceId: string
  sourceHandle: string
  targetId: string
  targetHandle: string
  createdAt: number
}

/**
 * 一个节点最近一次运行的状态，存在 `node.data.run` 里。
 *
 * 为什么不另开一张表：它是**画布的显示状态**，和节点一起读、一起删，
 * 前端已经在轮询节点了。真账（花了多少点、产物在哪）在 artifacts 表，
 * 这里只是指过去的一根手指 —— 丢了不影响对账。
 *
 * `at` 只在状态真的变了才更新：画布 4 秒轮询一次，
 * 每轮都改时间戳的话内容指纹每轮都变，正在播的视频会被重建掐断。
 */
export interface NodeRun {
  status: 'running' | 'done' | 'failed' | 'skipped'
  at: number
  artifactId: string | null
  jobId: string | null
  points: number | null
  /** 失败原因，或跳过/降级的说明 */
  message: string | null
}

/** video-clip 节点的时间线 */
export interface TimelineClip {
  id: string
  /** 素材来自哪个上游节点 */
  sourceNodeId: string
  /** 在成片时间轴上的起点（秒） */
  startTime: number
  /** 用多长（秒） */
  duration: number
  /** 从素材的第几秒开始取 */
  sourceOffset: number
  /** 素材总长，用来限制 offset + duration */
  sourceDuration: number
  /** 音量增益（dB），0 = 原样 */
  decibel: number
}

export interface ClipTimelineData {
  clips: TimelineClip[]
  muted: boolean
  volume: number
  /** 成片裁剪范围，null = 整条 */
  cropRange: { start: number; end: number } | null
}

/**
 * 素材库 —— 用户**主动存下来**的一张图 / 一条片。
 *
 * 跟 `Asset` 是两件事，别混：
 * `Asset` 是角色 / 场景 / 道具 / 风格这类**创作元素**，有描述、进提示词、被分镜按名字引用；
 * `MediaAsset` 就是一个文件，它唯一的意思是「这张我想留着，以后别的片子还要用」。
 *
 * **默认是空的。** 这是跟我们老行为最大的分别 —— 老资产页把「这个账号所有工程的产物」
 * 一次铺出来，现在是一件都没有，直到用户主动点了「保存到我的资产」。
 * 所以这张表存的不是产物流水，是一份**挑选的结果**，库里原本没有任何字段能表达它
 * （artifacts 的 selected / settled / refunded 全是别的意思，探过了）。
 */
/**
 * 素材里的一条（2026-10-11：一件素材是一包节点）。
 * 文件类（图 / 视频 / 音频）记路径，文本类记正文；name 是存进来时那张卡的名字（插芯片时显示「素材名 · 条目名」）。
 */
export interface MediaItem {
  kind: 'image' | 'video' | 'audio' | 'text'
  /** 文件类才有，相对 data 目录，同 MediaAsset.path */
  path?: string
  /** 文本类才有 */
  text?: string
  name?: string
  /** 音频 / 视频的时长（秒），存进来时知道才有 */
  seconds?: number
}

export interface MediaAsset {
  id: string
  /**
   * 这一包的**主条目**是什么：有图片 / 视频就取第一条图片 / 视频，否则取第一条。
   * 老代码（list_media / look_at / pop media / skill.md）只认 kind + path，照旧能用 ——
   * 真实类型由服务端嗅魔数认，不看后缀
   */
  kind: 'image' | 'video' | 'audio' | 'text'
  name: string
  /** 主条目的路径（文本主条目是空串），相对 data 目录，跟 `Asset.refImages` 一个口径。**不拷文件**，跟原产物指向同一个文件 */
  path: string
  /** 整包条目。老行（10-11 之前存的）读出来自动是只装主条目那一条的包 */
  items: MediaItem[]
  /** 标签名（默认标签用中文名，自定义标签就是名字本身） */
  tags: string[]
  /** 在哪个文件夹里。**null = 「待分类资产」** —— 那个文件夹是前端画出来的，表里没有它 */
  folderId: string | null
  /** 从哪部片、哪张卡存进来的。只做溯源，**不参与任何查询过滤**（素材是跨工程的） */
  srcFilmId: string | null
  srcNodeId: string | null
  /** 归谁。null = 所有者，同 `Asset.ownerSub` */
  ownerSub: string | null
  createdAt: number
  updatedAt: number
}

/**
 * 官方风格库的一张预设。
 *
 * 它不是用户项目里的 style 资产，也不是模型 LoRA：超管配置一张公开样图和一段
 * 真正会进生成提示词的风格描述，用户引用时把这两份快照一起落到画布节点。
 */
export interface OfficialStyleContent {
  images: { id: string; path: string; prompt: string; promptKind: 'original' | 'ocr' | 'curated' | 'inferred' | 'none' }[]
  model: string
  originalText: string
  promptKind: 'original' | 'ocr' | 'curated' | 'inferred' | 'none'
  source: { url: string; author: string; platform: string; likes: number | null; collectedAt: number | null }
}

export interface OfficialStyle {
  id: string
  name: string
  category: string
  description: string
  prompt: string
  coverPath: string
  tags: string[]
  content: OfficialStyleContent
  enabled: boolean
  sort: number
  createdAt: number
  updatedAt: number
}

/** 素材只有图和片两种，运行期要校验外部传进来的值 */
export const MEDIA_KINDS: MediaAsset['kind'][] = ['image', 'video']

/**
 * 素材文件夹。**最多两层**（顶层 ＋ 一层子文件夹）。
 *
 * 「待分类资产」不在这张表里：它是 folderId 为空那批的显示外壳，
 * 由前端懒建 —— 一件都没有的时候连这个文件夹都不出现。
 */
export interface MediaFolder {
  id: string
  name: string
  /** null = 顶层。两层封顶，所以 parentId 指向的那行自己的 parentId 必须是 null */
  parentId: string | null
  ownerSub: string | null
  createdAt: number
  updatedAt: number
}
