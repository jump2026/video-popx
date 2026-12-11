/**
 * 提示词里的素材引用 `{{Image N}}` —— 送出去之前把它翻译成模型听得懂的话。
 *
 * 为什么需要这一层：画布上那枚药丸解决的是**人**的问题（「第二张图」指得明确、
 * 连线一改编号跟着改）。可模型收不到药丸，它只收到一串字。所以真下单之前
 * 必须把令牌换成模型认得的说法，否则用户花几十块钱换回来的是一张
 * 画面里写着「Image 2」的图 —— 这种错还特别难查，因为提示词框里看着一切正常。
 *
 * **N 是入边序号，不是「第几张图」。** 入边里可能夹着文本节点、分镜节点、
 * 被剔掉的风格资产，它们都不会变成附件。所以这儿要做的是一次映射：
 * 第 N 条入边 → 它在真正送出去的那批参考图里排第几（K），再写成「图 K」。
 * 两套编号并存是这件事唯一的难点，也是唯一会静悄悄出错的地方。
 *
 * 指不着东西的令牌（边被删了、上游根本不出图）**不静默丢弃**：换成上游的名字，
 * 并回一条 note 说清楚。丢弃的话，用户那句话会少一个词而他不会知道。
 *
 * **两种指法，出口是同一个。** 2026-08-20 加了第二种：`{{Node "林夏"}}` 按名字、
 * `{{Node <节点id>}}` 按 id（见 `MENTION_NODE_RE`）。按序号那种是给画布上的人用的
 * —— 他有药丸可点；按名字那种是给**没有药丸的那两个读者**用的：用户自己的 AI 和莎莎。
 * 两种都落到同一句「图 K」上，所以下游一个字都不用改。
 *
 * 两种的**失败处置故意不一样**，这是唯一要记住的区别：
 * 序号指不着 → 说一声照样跑（老行为，一个字没变）；
 * 名字/id 指不明白 → **拦下不跑**（`ResolvedPrompt.errors`）。
 * 因为写序号的人手边有画布能对，而写名字的是个隔着 HTTP 的 AI ——
 * 它「以为指对了」的那一次，代价是一张几十块钱、改错了对象的图。
 */

/**
 * 六种令牌：`Mixed` `Image` `Portrait` `CameraPreset` `Audio` `Element`。
 * 每一种指向的东西：
 *
 * | 令牌 | 指向 |
 * |---|---|
 * | `Image` / `Mixed` / `Portrait` | 入边那份视觉引用清单 |
 * | `Element` | 连进来的角色资产，同一份入边 |
 * | `Audio` | 参考音频那份清单（2026-08-13 补） |
 * | `CameraPreset` | 节点上同名的那份清单（2026-08-10 补） |
 *
 * `CameraPreset`：**运镜从来没走过模型参数**，它就是这一层的活儿 ——
 * 预设 → 一句话 → 胶囊 → 拼进 prompt。网关那边一个字段都不用加。
 *
 * `Audio`：我们确实一个音频**生成**模型都没有，但参考音频压根不用生成：视频模型自己收
 * `referenceAudios[]`，拉片抽出来的那段音乐连过去就是。
 * 「不能生成」和「不能引用」是两件事，混起来的代价是用户 @ 了一段配乐，
 * 我们把那个词从他的提示词里摘掉，还告诉他这儿指不着东西。
 *
 * **这条的出处 2026-09-16 改过一次，别再照着旧话去查上游。** 原文写的是
 * 「H3 / H3 2K 都报 `maxReferenceAudios: 3`」，今天数了一遍实时清单：
 * 34 个视频模型**全部**报 `maxReferenceAudios: null`，`maxReferenceImages` /
 * `maxReferenceVideos` 也一样是 null —— 上游这三栏现在一个数都不给。
 * 真正的 9 / 3 / 3 是我们**照官方文档自己补的**（`gateway/minimax.ts` 的
 * `applyOfficialMinimaxH3`、`gateway/limits.ts` 的 `officialSeedance` 那一支）。
 * 结论没变（同日实测：一张音频卡连进视频卡，`referenceAudios[]` 真的发出去了），
 * 变的是**谁说的** ——
 * 写成「上游报的」会让下一个人去清单里找那个 3，找不到就以为能力没了。
 *
 * **不认识的令牌绝不能原样送出去**，这是这个文件存在的全部理由：
 * 花括号进了模型，画面里就可能真的写着「Portrait 2」，而提示词框里看着一切正常。
 * 所以下面那条 `\w+` 是**兜底**的 —— 认不出的种类照样被摘掉，只是换成一句人话加一条 note。
 */
const MENTION_RE = /\{\{\s*(\w+)\s+(\d+)\s*\}\}/g

/**
 * 上面那条要的是「词 + 空格 + 数字」，可真实提示词里的花括号远不止这一种写法：
 * `{{Panorama1}}`（没空格）、`{{图片1}}`（中文，`\w` 是 `[A-Za-z0-9_]`）、
 * `{{Prop_Beer}}`（具名不带序号）、`{{magic:i-NfNEXkfAYc_1:2}}`、
 * `{{SlashPreset:multi_camera_grid_9}}`（冒号分段）。
 * 过不了就一个字不动地发给模型，于是画面里真的可能写着「Panorama1」，
 * 而提示词框里看着一切正常 —— 这正是这个文件开头那段说的、最难查的那种错，
 * 还是花了钱之后才看见。
 *
 * 所以精确那条走完之后再兜一遍：**只要还剩花括号就摘掉**，里面的字留下，
 * 并回一条 note 说清哪一处被摘了。留字不丢字，和下面「不认识的种类」那一支同一个口径 ——
 * 丢字的话用户那句话会少一截而他不会知道。
 *
 * `{1,80}` 是个闸。已知最长的形状是 `{{SlashPreset:multi_camera_grid_9}}`（35 字符），
 * 80 留了一倍多余量。
 * 不设上限的话，提示词里两个不相干的花括号会被当成一整段吞掉中间所有的字。
 *
 * 已知还差一步（**不在这一轮**）：`{{SlashPreset:xxx}}` 里那个 xxx 就是我们
 * `playbooks.ts` 里的 `scene`，本来能展开成整段模板。没做是因为展开会改变真正发出去的内容，
 * 那是花钱的事，得单独拍板。这一轮先保证它不带着花括号出门。
 */
const MENTION_ANY = /\{\{[^{}]{1,80}\}\}/g

/**
 * 按**名字**或**节点 id** 指认，而不是按入边序号：`{{Node "林夏"}}` / `{{Node <节点id>}}`。
 *
 * 为什么非有不可：上面那套 `{{Image N}}` 的 N 是**入边序号**，画布上人有药丸可点、
 * 悬停还能看见缩略图，所以无所谓；**可用户的 AI 和莎莎手上没有药丸** ——
 * 它们得先把入边顺序数对才能指对东西。更糟的是 `nodeInputs`（`run.ts`）
 * 按边的 `createdAt` 排序、并且会**静默剔除源节点已删的边**，于是删一条线之后
 * `{{Image 2}}` 悄悄改指另一张图，而那句话一个字都没变。几十块钱一张图的事。
 *
 * 写法：**带双引号 = 展示名，不带 = 节点 id**。引号判别放在 JS 里做不放进正则，
 * 为的是能按「你是漏了引号还是真写了个 id」给出不同的话。
 *
 * **三条顺序约束，动之前先看清楚：**
 * - 必须跑在 `MENTION_ANY` 之前 —— 否则兜底那遍先把它摘成 `Node "林夏"`；
 * - 必须跑在 `MENTION_RE` 之前 —— 否则 `{{Node 2}}` 被它吃成「不认识的种类」，
 *   而按上面那条规矩那是个**没加引号的 id**，该报错并提示补引号；
 * - 不会误吃节点 id：id 走 `randomUUID()`（`db/index.ts`），带连字符，
 *   `MENTION_RE` 的 `(\d+)` 永远匹配不上。
 *
 * 上限 120 比 `MENTION_ANY` 的 80 宽：`Node ` + 36 位 uuid 已经 41，
 * 再加一个长名字很容易顶到 80。两个上限不一样，所以 `hasMentions`
 * 和 `mentionTokens` 都得**两条都问一遍**，只问一条会漏。
 */
const MENTION_NODE_RE = /\{\{\s*[Nn]ode\s+([^{}]{1,120})\}\}/g

/**
 * 指着「连进来的一份素材」的那几种，走入边编号。
 *
 * 六种令牌里除了 `CameraPreset` 全在这儿 —— 它们指的是**同一份入边**，
 * 编号也只有一套（药丸上那个角标）。所以令牌叫什么不决定它指哪一条，
 * 位置才决定；叫什么只影响我们怎么称呼它（见 `MentionSlot.unit`）。
 *
 * **`Video` 是第七种**（2026-08-21 补）。
 *
 * 补它的直接理由是**文档早就教了却没接**：
 * `src/web/skill.md` 那张「三种写法」表里写着 `{{Image 2}}` `{{Video 1}}` `{{Audio 1}}`，
 * 三个例子并排，而 `Audio` 在这个集合里、`Video` 不在 —— 于是用户的 AI 照着文档写一句
 * `{{Video 1}}`，会走到「不认识的种类」那一支，被摘成裸文字 `Video 1` 送进模型。
 * 这正是本文件开头说的那种最难查的错：提示词框里看着一切正常，钱花完才看见画面里写着字。
 * 存量里还没人踩到，是因为旧的「视频编辑」0 图 1 片、片走 `sourceJobId` 根本不进这条路；
 * 换成现在这套之后，这一档**每一单都图片混连**，它就从少见变成必经。
 */
const REF_KINDS = new Set(['Image', 'Mixed', 'Portrait', 'Element', 'Video', 'Audio'])

/** Preserve input identity when graph edits remove or reorder incoming edges.
 * Numbered tokens in PopxTV use the shared incoming-edge list, regardless of
 * their type label. Explicit prompt writes in the same batch already describe
 * the resulting graph and must not pass through this remapping.
 */
export function remapInputMentions(prompt: string, before: readonly string[], after: readonly string[]): string {
  if (before.length === after.length && before.every((id, i) => id === after[i])) return prompt
  return prompt.replace(/\{\{\s*(Image|Mixed|Portrait|Element|Video|Audio)\s+(\d+)\s*\}\}/g, (token, kind: string, number: string) => {
    const id = before[Number(number) - 1]
    if (!id) return token // A pre-existing invalid token must never bind to a new input.
    const index = after.indexOf(id)
    return index < 0 ? '' : `{{${kind} ${index + 1}}}`
  })
}

/** 没有对应清单的那几种：说清楚它原来是干嘛的，别猜成某条入边 */
const NO_LIST: Record<string, string> = {}

/** 运镜预设的一条。三个键和对方的存档结构同形，导进来的数据能直接用 */
export interface CameraPreset {
  name?: string
  tagLabel?: string
  prompt?: string
}

export interface MentionSlot {
  /** 这条入边在画布上的编号（1 起，和缩略图角标、@N 是同一套数） */
  no: number
  /** 上游节点的 id。`{{Node <id>}}` 查的就是它 —— 改名不影响，重名也分得开 */
  id: string
  /**
   * 上游节点的**真名**，没起名就是 null。`{{Node "…"}}` 查的是它。
   *
   * 和下面的 `label` 分开存是有原因的：`label` 兜了底
   * （`u.node.name || NODE_SPECS[…].label`），于是两个没起名的出图节点
   * 会共享同一个 label「出图」—— 拿它当查名字的键必错，而错法是
   * **静悄悄指到另一张图上**。
   */
  name: string | null
  /** 它在真正送出去的**同类**素材里排第几（1 起）。没被送出去就是 null */
  slot: number | null
  /**
   * 怎么称呼它 —— 「图」「视频」「音频」。
   *
   * 编号是**分种类各数各的**，因为附件到网关那边就是分开三个字段发的
   * （`referenceImages[]` / `referenceVideos[]` / `referenceAudios[]`）。
   * 一条视频排在第 1 个视频位上，跟前面送了几张图没有关系 ——
   * 混在一起连续编号的话，「视频 3」会指到模型手里的第 1 段视频上。
   */
  unit: string
  /** 兜底用的名字。slot 为 null 时写它 */
  label: string
}

export interface ResolvedPrompt {
  prompt: string
  /** 说给用户听的话，一条都没有就是全部对上了 */
  notes: string[]
  /**
   * **别下单**的理由。非空就该在花钱之前抛出去（调用方 `run.ts` 的 `withMentions` 负责抛）。
   *
   * 和 `notes` 的界线是**「知不知道你指的是哪一条」**：
   * 知道是哪条、只是它恰好不会被送出去（文本节点、上游还没跑）—— 那是 note，照跑；
   * 不知道是哪条（重名、找不到、写法不对）—— 那是 error，拦下。
   * 因为猜错的代价不是「少一个词」，是**花钱换回一张改错了对象的图**。
   *
   * 这一层自己不抛异常：它是纯函数，也是全仓最该被单独测的那一段
   * （`scripts/check-mentions.ts`）。要不要拦是调用方的事。
   */
  errors: string[]
}

export interface MentionNameRepair {
  from: string
  to: string
  nodeId: string
}

/**
 * 把机器写入提示词时用的唯一简称补成入边节点的真名。
 *
 * 这不是宽松模糊猜名字：只收两种可确定的小错 —— 真名以简称开头且后面紧跟
 * 语义分隔符，或者长名字等长且仅错一个字；候选还必须恰好一个。
 * `酒店` 不会猜成 `酒店大床房`，`A1` 也不会猜成 `A2`；
 * `A5｜酒店大床房` 可以补成 `A5｜酒店大床房·场景设定`。
 * 有两个候选、没有候选、漏双引号、按 id 指认都原样留下，继续交给
 * `resolveMentions` 的严格校验报错。
 *
 * 另收一种（2026-10-11）：**引号里写的是一张已连进来的卡的 id**（`{{Node "f48ee284-…"}}`）。
 * 约定是「引号里写名字、id 不加引号」，可工具说明教带引号的名字、编排模板写不带引号的 id，
 * 底座常把两样拼在一起 —— 有一发六张卡全连对了，就因为这个整批退回，报错还说「没有连进这个节点」。
 * id 精确等于入边上某张卡就补成它的真名（名字重了就补成不带引号的 id），不是猜。
 *
 * 只提供纯函数；是否允许修补由写入入口决定。用户手工编辑和真正下单仍不会
 * 偷偷猜引用。
 */
export function repairUnambiguousNodeMentionNames(
  prompt: string,
  slots: readonly MentionSlot[],
): { prompt: string; repairs: MentionNameRepair[] } {
  const repairs: MentionNameRepair[] = []
  MENTION_NODE_RE.lastIndex = 0
  const out = prompt.replace(MENTION_NODE_RE, (all, raw: string) => {
    const key = raw.trim()
    const quoted = key.length >= 2 && key.startsWith('\"') && key.endsWith('\"')
    if (!quoted) return all
    const from = key.slice(1, -1).trim()
    if (!from || slots.some((s) => s.name === from)) return all
    const byId = slots.find((s) => s.id === from)
    if (byId) {
      const unique = !!byId.name && slots.filter((s) => s.name === byId.name).length === 1
      repairs.push({ from, to: unique ? byId.name! : from, nodeId: byId.id })
      return unique ? `{{Node \"${byId.name}\"}}` : `{{Node ${from}}}`
    }

    let hits = new Map<string, MentionSlot>()
    for (const slot of slots) {
      const to = slot.name ?? ''
      if (!to.startsWith(from)) continue
      const rest = to.slice(from.length)
      const head = rest[0] ?? ''
      if (!(head && (/\s/.test(head) || '·｜|:：/／—–_（(【['.includes(head)))) continue
      hits.set(slot.id, slot)
    }
    // 名字够长时容一处等长单字笔误。短编号/短名不碰，避免 A1 被猜成 A2。
    if (hits.size === 0 && [...from].length >= 8) {
      hits = new Map<string, MentionSlot>()
      const left = [...from]
      for (const slot of slots) {
        const right = [...(slot.name ?? '')]
        if (right.length !== left.length) continue
        let different = 0
        for (let i = 0; i < left.length && different <= 1; i++) {
          if (left[i] !== right[i]) different++
        }
        if (different === 1) hits.set(slot.id, slot)
      }
    }
    if (hits.size !== 1) return all
    const hit = [...hits.values()][0]!
    const to = hit.name!
    repairs.push({ from, to, nodeId: hit.id })
    return `{{Node \"${to}\"}}`
  })
  return { prompt: out, repairs }
}

/**
 * 提示词里所有的花括号令牌，排过序 —— 给「改写前后有没有把引用弄丢」那种比对用。
 *
 * `server.ts` 的扩写接口原来自己手抄了一份 `MENTION_RE` 的正则副本，
 * 于是这条防线只认「词+空格+数字」：LLM 把 `{{Node "林夏"}}`（还有 `{{Panorama1}}`
 * 这类野写法）删掉时，两边数出来都是空，比对通过、令牌静悄悄没了。
 * 而丢引用这件事**下一次运行才会发现，那时钱已经花了**。所以口径收在这儿一份。
 *
 * 两条正则都要问：它们的长度上限不一样（80 / 120），只问一条会漏长名字那种。
 */
export function mentionTokens(s: string): string[] {
  MENTION_ANY.lastIndex = 0
  MENTION_NODE_RE.lastIndex = 0
  const all = [...(s.match(MENTION_ANY) ?? []), ...(s.match(MENTION_NODE_RE) ?? [])]
  return [...new Set(all)].sort()
}

/**
 * 提示词里有没有引用。没有就整条路都不用走。
 *
 * 判据是 MENTION_ANY 而不是 MENTION_RE：只要还剩一对花括号就得走这一趟。
 * 原来只判精确那条，于是 `{{Panorama1}}` 这类在这儿就被判成「没有引用」，
 * 兜底正则写得再好也轮不到它 —— 闸在这一行上。
 *
 * `MENTION_NODE_RE` 也得问一遍，不是多余：它的上限是 120，`MENTION_ANY` 是 80，
 * 于是一个七十几字的节点名会让 `{{Node "…"}}` 只被前者认出来。
 * 漏在这一行的后果最重 —— 整条解析路径根本不会被走到，花括号原样进模型。
 */
export const hasMentions = (prompt: string): boolean => {
  MENTION_ANY.lastIndex = 0
  MENTION_NODE_RE.lastIndex = 0
  return MENTION_ANY.test(prompt) || MENTION_NODE_RE.test(prompt)
}

/**
 * 同一套令牌，两条路上「能指着谁」是两件事 —— 报错的话得跟着换。
 *
 * 画布上，能指的是**连进这个节点的上游**，指不着就去拉一条线；
 * 分镜表上（`generateStill` / `generateMotion` 那条路），能指的是**这一镜挂着的素材**，
 * 指不着就去 `characters` / `props` / `location` 里把名字写上。
 * 两句话里没有一个词是通用的。
 *
 * 拆出来的理由是 CLAUDE.md 那条规则 5：**判据不是「这条经验有没有用」，是读者够不够得着。**
 * 拿画布那句去报分镜表的错，读者会去找一条根本不存在的「线」——
 * 而他真正该改的那一栏，一个字都没提到。够不着的经验不是被省略了，是会被误用。
 *
 * 六个字段全是拼进句子的碎片、不是整句，为的是让两条路的**句式**保持一样 ——
 * 句式一变，`scripts/check-mentions.ts` 里那些断言就只能各写一份，而两份断言迟早会各自漂。
 */
export interface MentionWorld {
  /** 一样都指不着的时候怎么说 */
  none: string
  /** 罗列现有候选的前缀 */
  list: string
  /** 候选池怎么称呼：`${pool}里有 2 个都叫「林夏」` */
  pool: string
  /** 名字指不着：`叫「林夏」的${miss}` */
  miss: string
  /** id 指不着：`没有 id 是「x」的${idMiss}` */
  idMiss: string
  /** 怎么才能让它指得着 —— **只能写这条路的读者手上真做得到的那个动作** */
  fix: string
}

/** 画布：能指的是连进这个节点的上游。默认值，所以老调用方一个字都不用改 */
export const CANVAS_WORLD: MentionWorld = {
  none: '这个节点现在一条上游都没连进来',
  list: '现在连进来的是：',
  pool: '连进这个节点的上游',
  miss: '节点没有连进这个节点',
  idMiss: '节点连进这个节点',
  fix: '先把它连进来（画布上拉一条线，或者 addEdge）再引用',
}

/** 分镜表：能指的是这一镜挂着的素材（本镜参考帧 + 角色 / 道具 / 场景 / 风格） */
export const SHOT_WORLD: MentionWorld = {
  none: '这一镜现在一样素材都没挂上',
  list: '这一镜挂着的是：',
  pool: '这一镜挂着的素材',
  miss: '素材没有挂在这一镜上',
  idMiss: '素材挂在这一镜上',
  fix: '先把它挂上去（这一镜的 characters / props / location 里写上它的名字）再引用',
}

/** 报错时把「现在到底能指着谁」一并说了 —— 读这句话的多半是 AI，够它自己改对，省一趟往返 */
function roster(slots: readonly MentionSlot[], world: MentionWorld): string {
  if (!slots.length) return world.none
  const show = slots.slice(0, 6).map((s) => (s.name ? `「${s.name}」` : `${s.label}（@${s.no}，没起名）`))
  return `${world.list}${show.join('、')}${slots.length > 6 ? ` 等 ${slots.length} 条` : ''}`
}

/**
 * 一枚 `{{Node …}}` 该换成什么，以及该不该拦下这一单。
 *
 * 判定只有一条线：**知不知道你指的是哪一条入边。**
 * 知道 → 走和 `{{Image N}}` 完全相同的出口（「图 K」），或者它不出附件时写名字 + note；
 * 不知道 → `error`，调用方在花钱之前抛掉。中间没有「差不多就它吧」这一档 ——
 * 猜错的代价是花钱换回一张改错了对象的图，而提示词框里看着一切正常。
 */
function resolveNodeRef(
  all: string,
  raw: string,
  slots: readonly MentionSlot[],
  world: MentionWorld,
): { text: string; note?: string; error?: string } {
  const key = raw.trim()
  const quoted = key.length >= 2 && key.startsWith('"') && key.endsWith('"')

  // 指着某一条了 —— 剩下的和 `{{Image N}}` 那支一模一样，共用同一个出口
  const land = (hit: MentionSlot, how: string): { text: string; note?: string } => {
    if (hit.slot) return { text: `${hit.unit} ${hit.slot}` }
    return {
      text: hit.name ?? hit.label,
      note: `提示词里的 ${all}（${how}）不是会被送出去的素材，已按名字写进提示词`,
    }
  }

  if (quoted) {
    const name = key.slice(1, -1).trim()
    if (!name) return { text: '', error: `提示词里的 ${all} 双引号里是空的，没说要指哪个节点` }
    const hits = slots.filter((s) => s.name === name)
    // 重名不猜：整条写入中止并报错，告知同名数量
    if (hits.length > 1) {
      const ids = hits.map((s) => `{{Node ${s.id}}}`).join('  或  ')
      return {
        text: name,
        error: `提示词里的 ${all} 说不清指哪一个：${world.pool}里有 ${hits.length} 个都叫「${name}」。`
          + `改成按 id 指名道姓 —— ${ids} —— 或者给其中一个改个名`,
      }
    }
    if (!hits.length) {
      return {
        text: name,
        error: `提示词里的 ${all} 指不着：叫「${name}」的${world.miss}。${roster(slots, world)}。${world.fix}`,
      }
    }
    return land(hits[0], `名字「${name}」`)
  }

  // 不带引号 = 节点 id
  const hit = slots.find((s) => s.id === key)
  if (hit) return land(hit, `id ${key}`)

  // 最常见的那种手滑：名字写对了，引号忘了。直接把正确写法给出来
  const missQuote = slots.find((s) => s.name === key)
  if (missQuote) {
    return {
      text: key,
      error: `提示词里的 ${all} 少了双引号 —— 不带引号的那一串会被当成节点 id。`
        + `「${key}」是节点名，要写成 {{Node "${key}"}}`,
    }
  }
  return {
    text: key,
    error: `提示词里的 ${all} 指不着：没有 id 是「${key}」的${world.idMiss}。${roster(slots, world)}。`
      + '按名字指认要用双引号包起来，像 {{Node "林夏"}}',
  }
}

/**
 * 把令牌换成「图 K」/「视频 K」/「音频 K」。
 *
 * 「图 K」是中文多图模型认的写法（「把图 1 的人物放进图 2 的场景」），
 * 也是我们送附件的顺序 —— 附件是按 refImages 数组顺序发的，所以 K 就是数组下标 +1。
 * 视频和音频同理，各自在自己那份清单里数（见 `MentionSlot.unit`）。
 */
export function resolveMentions(
  prompt: string,
  slots: MentionSlot[],
  presets: readonly CameraPreset[] = [],
  world: MentionWorld = CANVAS_WORLD,
): ResolvedPrompt {
  const notes: string[] = []
  const errors: string[] = []
  const byNo = new Map(slots.map((s) => [s.no, s]))

  /*
   * 第一遍：按名字 / id 指认。**必须排在下面精确那遍前面**，
   * 理由（三条）写在 MENTION_NODE_RE 头上，别调顺序。
   */
  MENTION_NODE_RE.lastIndex = 0
  const named = prompt.replace(MENTION_NODE_RE, (all, raw: string) => {
    const r = resolveNodeRef(all, raw, slots, world)
    if (r.error) errors.push(r.error)
    if (r.note) notes.push(r.note)
    return r.text
  })

  /* 同一个节点里好几枚都指不着时，「现在连进来的是……」和修法只在最后一条说一次（2026-10-12）。
     原来每枚都带一整份：有一次一张卡六枚指不着，同一份名单重复六遍，一条报错 1.6 万字 —— 全进了上下文 */
  const who = roster(slots, world)
  const withRoster = errors.map((e) => e.includes(who))
  const lastWith = withRoster.lastIndexOf(true)
  for (let i = 0; i < errors.length; i++) {
    if (withRoster[i] && i !== lastWith) errors[i] = errors[i]!.replace('。' + who + '。' + world.fix, '').replace('。' + who + '。', '。')
  }

  MENTION_RE.lastIndex = 0
  const out = named.replace(MENTION_RE, (all, kind: string, n: string) => {
    const no = Number(n)

    /*
     * 运镜：换成这个节点第 no 条预设里那句话。**它不走入边**，走节点自己的清单。
     *
     * 那句话可以是空的 —— 我们不预置句表，所以「建了一条、
     * 名字填了、句子还没写」是正常状态而不是故障。这种时候退回用名字：
     * 那四个字是用户自己写的，跟分镜表「运镜」栏里那句「缓慢推近」是同一种东西，
     * 送出去是有效的；但要说一声，否则他以为送出去的是自己没写的那句英文。
     */
    if (kind === 'CameraPreset') {
      const p = presets[no - 1]
      if (!p) {
        notes.push(`提示词里的 ${all} 指不着运镜预设（这儿只有 ${presets.length} 条），已摘掉`)
        return ''
      }
      const sentence = (p.prompt ?? '').trim()
      if (sentence) return sentence
      const name = (p.tagLabel || p.name || '').trim()
      if (name) {
        notes.push(`运镜「${name}」还没填那句给模型的话，这次送出去的就是「${name}」这几个字`)
        return name
      }
      notes.push(`提示词里的 ${all} 那条预设是空的（名字和句子都没填），已摘掉`)
      return ''
    }

    // 我们没有这份清单：不猜成某条入边（猜错了是花钱换一张改错了的图），
    // 换成一句说得清的话，并把「原来那儿写的是什么」告诉用户
    if (kind in NO_LIST) {
      notes.push(`提示词里的 ${all} 是${NO_LIST[kind]}，我们这边指不着，已从提示词里摘掉`)
      return ''
    }
    if (!REF_KINDS.has(kind)) {
      notes.push(`提示词里的 ${all} 不是我们认识的引用写法，已摘掉花括号只留文字`)
      return `${kind} ${no}`
    }

    const hit = byNo.get(no)
    if (hit?.slot) return `${hit.unit} ${hit.slot}`
    if (hit) {
      notes.push(`提示词里的 @${no}（${hit.label}）不是会被送出去的素材，已按名字写进提示词`)
      return hit.label
    }
    notes.push(`提示词里的 @${no} 指不着任何入边（连线被删过？），已按字面留在提示词里`)
    return `@${no}`
  })

  /*
   * 兜底那一遍（MENTION_ANY 上面那段写了为什么非有不可）。
   * 放在精确那遍**之后**：认得出的先按编号翻译好，剩下的才轮到这儿摘花括号。
   */
  const out2 = out.replace(MENTION_ANY, (all) => {
    const inner = all.slice(2, -2).trim()
    if (!inner) {
      notes.push(`提示词里有一对空花括号 ${all}，已摘掉`)
      return ''
    }
    notes.push(`提示词里的 ${all} 不是我们认识的引用写法，已摘掉花括号只留「${inner}」`)
    return inner
  })
  return { prompt: out2, notes, errors }
}

/** 一批同类的附件：`unit` 是称呼，`files` 是真正会送出去的那几个文件、顺序即发送顺序 */
export interface SlotGroup {
  unit: string
  files: readonly string[]
}

/**
 * 最后一道网：真下单之前，句子里不许再剩花括号 —— 不管这句话是谁组装的。
 *
 * 上面那些函数解决的是「翻译得对不对」，这一条解决的是**「有没有人翻译过」**。
 * 两件事分开，是因为 2026-08-25 之前的洞正是后一种：`resolveMentions` 写得好好的，
 * 只是 `pipeline/generate.ts` 那条路压根没调它，于是花括号原样进模型 ——
 * 而提示词框里看着一切正常，画面里可能真写着「Image 2」，钱花完才看见。
 *
 * 所以它挂在 `produceImage` / `produceVideo` 上：那两个是**所有**出图出片的必经之路
 * （和 `markShotSynced` 挂在那儿是同一条理由）。挂在上层任何一处，都会漏掉另外几条路，
 * 而漏掉的表现是「有的提示词干净有的带花括号」这种查起来很费劲的毛病。
 *
 * **它只摘不拦。** 走到这儿说明前面该翻译的都翻译过了，剩下的要么是没人认领的野写法
 * （`{{Panorama1}}`），要么是这条路上本来就没有清单可指（定妆照那条 ——
 * 参考图就是它自己，没有「别的素材」可引）。这种时候抛异常等于把一件本来干得成的事挡住，
 * 而摘掉花括号之后那句话照样成立。要拦的那种（指名道姓却指不着）在上游就抛掉了。
 */
export function stripMentions(prompt: string): { prompt: string; notes: string[] } {
  if (!hasMentions(prompt)) return { prompt, notes: [] }
  const notes: string[] = []
  const one = (all: string) => {
    const inner = all.slice(2, -2).trim()
    notes.push(
      inner
        ? `送出去之前发现 ${all} 没人认领（这条路上没有可引用的素材清单），已摘掉花括号只留「${inner}」`
        : `送出去之前发现一对空花括号 ${all}，已摘掉`,
    )
    return inner
  }
  MENTION_NODE_RE.lastIndex = 0
  MENTION_ANY.lastIndex = 0
  // 两条都要跑：它们的长度上限不一样（120 / 80），只跑一条会把长名字那种漏出去
  return { prompt: prompt.replace(MENTION_NODE_RE, one).replace(MENTION_ANY, one), notes }
}

/**
 * 从「入边清单」和「真正会送出去的那几批文件」算出映射表。
 *
 * 口径是**在最终附件数组里查它的第一份素材排第几**，不是「数前面有几个上游」。
 * 差别在两处真实存在的地方：一个角色资产贡献的是它全部的定妆照（好几张），
 * 而 `refImages` 送出去之前还会去一次重（同一张图连两次只送一份）。
 * 按上游个数算的话，这两种情况下所有编号都会错位 —— 而错位之后
 * 「把图 2 的外套换成风衣」改的是另一张图，钱照花。
 *
 * 分组是 2026-08-13 补的：生视频现在同时送图、片、声三份清单，每份在网关那边是
 * 独立字段、独立编号。哪一组在前不影响结果 —— 一个文件只会出现在一组里。
 *
 * **不只画布在用。** 2026-08-25 起分镜表那条路也走它：「上游」换成「这一镜挂着的素材」，
 * 顺序照 `assembler.ts` 的 `shotRefs`。两条路共用同一段编号逻辑，
 * 是为了别在第二处重算一遍「第 N 样 → 第 K 张附件」—— 那件事错了是花钱换错图。
 */
export function slotsOf<T>(
  ups: readonly T[],
  groups: readonly SlotGroup[],
  firstFileOf: (u: T) => string | null,
  ident: (u: T) => { id: string; name: string | null; label: string },
): MentionSlot[] {
  return ups.map((u, i) => {
    const f = firstFileOf(u)
    const g = f ? groups.find((x) => x.files.includes(f)) : undefined
    const at = f && g ? g.files.indexOf(f) : -1
    const { id, name, label } = ident(u)
    return {
      no: i + 1,
      id,
      name: name?.trim() || null,
      slot: at < 0 ? null : at + 1,
      unit: g?.unit ?? groups[0]?.unit ?? '图',
      label,
    }
  })
}
