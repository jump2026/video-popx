import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { config } from '../config.ts'
import { LlmError, respond, type LlmImage, type LlmUsage } from '../gateway/llm.ts'
import { framesFor } from './frames.ts'

/**
 * script-v2 的第一阶段：剧本原文 → 标题、风格、关键元素和结构化分镜行。
 *
 * 这一阶段**不写最终图片/视频提示词，也不创建生成节点**。提示词由第二阶段的
 * compose 流程单独生成；画布分镜图由第三阶段的「生成分镜」动作单独创建。
 * 把三步重新揉成一发，会让用户无法检查分镜结构，也会让画布 Agent 有机会把同一份
 * 已确认内容再交给另一个模型理解一次——这正是已经发生过的慢、贵和跑偏事故。
 *
 * 和拉片（`breakdown.ts`）对照着看会更清楚这一条的性格：
 * 拉片是「切」和「认」两半，模型那一半塌了还有 ffmpeg 切出来的骨架可交付，
 * 所以它解析失败照样收钱。这一条**全部产出都在模型那一发里** ——
 * 它塌了就是零交付，所以下面三种失败一律往上抛、由 `run.ts` 记 points 0。
 * 口径没变，还是那句「不能对没交付的东西收钱」，只是这条路上没有半成品可以兜。
 */

/**
 * 角色/场景/道具怎么描述：17 项一条不缺、全部量化。
 *
 * 抽成常量是因为它有两个调用方 —— 这儿的 system prompt，和画布 Agent 的
 * write_assets 工具说明。抄两遍必飘，而飘的后果是同一部片里
 * 「Agent 补的那个角色」和「脚本节点认出来的那个角色」描述精度不一样，
 * 出定妆照时一眼看得出是两个人。
 */
export const ASSET_RECIPE =
  '**照这个配方写角色**，一条也别缺、能量化的就给数：'
  + '姓名 + 身份 + 性别 + 年龄 + 身高 + 体型 + 发型发色 + 脸型 + 瞳色 + 肤色 + '
  + '上衣 + 下装 + 鞋 + 帽 + 配饰 + 眼神 + 记忆点（那道疤在哪、多长）。'
  + '「1.82 米」「20 厘米」「直径 1 厘米」这种数比「高挑」「修长」有用得多。'
  + '场景写空间尺度、材质、光源方向和色温、天气时辰；道具写尺寸、材质、磨损、颜色。'
  + '**不用写「几宫格 / 几视角 / 白底」那半截** —— 出定妆照时系统会自己拼上去。'

/**
 * 每一镜多长。同样是两个调用方（这儿 + write_storyboard 的工具说明），同样不抄两遍。
 *
 * 「不要给每一镜填同一个数」这句是有代价支撑的：这个数就是下单要付的秒数，
 * 按秒计价的模型上 15 秒是 5 秒的三倍钱。
 *
 * **2026-08-30 补的是反方向那半句：这么多秒得填进去多少东西。**
 * 起因是用户的用户那部片 —— 八镜中位 9 秒、一句台词没有，
 * 用户的原话是「一个好多秒的片段几乎没表达太多内容」。
 * 查下来不是内容写少了（每秒字数 10.1，正常），是秒数给多了一倍。
 *
 * 列说明里有「5~15 秒」这句，但**驱动秒数的从来不是那句范围**，
 * 是「这一镜写了几件事」。所以这条规矩要说的是后者。
 */
export const SHOT_DURATION_RULE =
  'durationSeconds 按这一镜的内容自己定 —— 一句台词说完要多久、这个动作走完要多久，'
  + '各镜本来就不该一样长，**不要给每一镜填同一个数**；'
  + '这个数就是这一镜下单要付的秒数，按秒计价的模型上 15 秒是 5 秒的三倍钱。'
  + '**参照数（从 374 条真实分镜行统计出来的）**：'
  + '中位 4 秒，78% 在 5 秒及以下，8 秒以上只占 10%。'
  + '每秒装 7~12 个字的「画面描述 + 角色动作」，这个密度几乎是常数 ——'
  + '4 秒那档写 33 字 4 拍，8 秒写 97 字 6 拍，12 秒写 110 字 8 拍。'
  + '**反过来用**：这一镜只有一件事要发生，那它就是 3~5 秒，不是 10 秒；'
  + '想给 10 秒，就得真写得出 100 字、七八拍的连续动作，写不出来就把秒数降下来。'
  + '还有一条：台词随镜头变长而消失（4 秒那档 78% 有台词，8 秒 13%，10 秒以上 0%）——'
  + '**长镜头是留给纯动作和空镜的，不是留给「多演一点戏」的**；有台词的镜头基本都在 3~5 秒。'
  + '用户给了总时长（「做个 40 秒的」）就按它分：40 秒分成 10 镜 × 4 秒，加起来正好对上。'
  /*
   * 2026-08-31 补。用户要「零点几秒级的节奏」，我们三处口径一个字都没有，
   * 于是她只能去调秒数（而最短档是 3 秒，调不下去）—— 病根是把「镜头多长」
   * 当成了唯一的节奏旋钮。节拍也可以写在**提示词里**。
   */
  + '**还有一层节奏在提示词里面，不在秒数上**：有一类提示词带「镜头内部的时间码」，'
  + '而且全出现在 3~5 秒的短镜里，不在长镜里 —— 越短越要交代哪一秒发生什么。'
  + '写法示例：「前 4 秒雨滴悬在半空、几乎静止，**到第 5 秒**突然恢复正常速度砸向地面」（5 秒的镜）、'
  + '「快速跳切，**每 0.5 秒**桌上就多出一只空酒杯……**3 秒内**整张长桌被摆满」（3.5 秒的镜）、'
  + '「画面骤然黑屏，**静止 0.5 秒后**一行白字从左到右逐字浮现」（4 秒的镜）。'
  + '**所以他要「零点几秒级」「快切」「有顿挫」，答案不是把秒数往下压**'
  + '（按秒计价的模型最短也就 3~4 秒，压不到零点几），'
  + '是这一镜照旧 3~4 秒、30 字上下、4 拍，然后**把每半秒发生什么逐条写进提示词** ——'
  + '秒数决定这一镜有多长，时间码决定这一镜里面有多密，是两个旋钮。'

export interface ScriptAssetOut {
  kind: string
  name: string
  description: string
  /** 这个元素就是哪张入边图（`src_img_N`）；没对上 / 这次没送图 = 空串 */
  sourceImageRef: string
}

export interface ScriptShotOut {
  shotNumber: number
  durationSeconds: number
  plotDescription: string
  shotSize: string
  cameraAngle: string
  cameraMovement: string
  characterAction: string
  emotion: string
  sceneTags: string
  lightingAndAtmosphere: string
  audioEffects: string
  dialogue: string
  characters: string[]
  location: string
  props: string[]
}

export interface ScriptResult {
  title: string
  styleDescription: string
  assets: ScriptAssetOut[]
  shots: ScriptShotOut[]
  model: string
  usage: LlmUsage
  /** 这一发该收几点，按回包 usage 折算 */
  points: number
  /** 一路上的实话：丢了哪个引用、镜号重排过没有。会原样报给用户 */
  notes: string[]
}

export interface ScriptInput {
  /** 剧本原文 */
  script: string
  /** 库里已经有的资产，让它复用名字而不是另起一个 */
  known?: { kind: string; name: string; description: string }[]
  signal?: AbortSignal
  onNote?: (message: string) => void
  /** 画布 Agent 触发时跟随当前助手；不传 = 人手/CLI 的全站默认线路。 */
  model?: string
  groupName?: string
  /** 只识别元素，不生成分镜行。 */
  recognizeAssetsOnly?: boolean
  /** 用户对改编、节奏或风格的补充要求。 */
  requirements?: string
  /**
   * 连进这张卡的图（入边按顺序编成 `src_img_1…`）。
   * 模型看图写元素，认出哪个元素就是哪张图，就把那张图的编号回在 `sourceImageRef` 上。
   */
  sourceImages?: { refId: string; name: string; file: string }[]
}

/**
 * 输出必须走 JSON schema。
 *
 * `strict: true` 要求**每一层**都写全 `required` 和 `additionalProperties: false`，
 * 少一处中转直接 400 —— 那一发不烧 token，但也就什么都拿不到
 * （和 `breakdown.ts` 的 NAMING_SCHEMA 同一条教训）。
 *
 * 十七格全部必填、没有可选项：strict 下「可选」得写成 type: ['string','null']，
 * 换来的是每一格都要判空。这里一律用空串表示「这一镜没有」，
 * `applyStoryboard` 本来就把空串当没写（它那份 fields() 全是 ?? 空串）。
 */
const SCRIPT_SCHEMA = {
  name: 'script_breakdown',
  schema: {
    type: 'object',
    additionalProperties: false,
    required: ['title', 'styleDescription', 'assets', 'shots'],
    properties: {
      title: { type: 'string', description: '为这份脚本拟一个简短标题' },
      styleDescription: { type: 'string', description: '整片统一的视觉风格描述' },
      assets: {
        type: 'array',
        description: '这部片里的关键元素。分镜里引用的每一个名字都必须在这里出现过',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['kind', 'name', 'description'],
          properties: {
            kind: {
              type: 'string',
              enum: ['character', 'location', 'prop', 'style'],
              description: '角色 / 场景 / 道具 / 整片风格',
            },
            name: { type: 'string', description: '名字，40 字以内。这是分镜引用它的钥匙，全片必须一字不差地统一' },
            description: { type: 'string', description: '能直接拿去出定妆照的一段画面描述，不是剧情简介' },
          },
        },
      },
      shots: {
        type: 'array',
        description: '整张分镜表，按叙事顺序',
        items: {
          type: 'object',
          additionalProperties: false,
          required: [
            'shotNumber', 'durationSeconds', 'plotDescription', 'shotSize', 'cameraAngle',
            'cameraMovement', 'characterAction', 'emotion', 'sceneTags', 'lightingAndAtmosphere',
            'audioEffects', 'dialogue', 'characters', 'location', 'props',
          ],
          properties: {
            shotNumber: { type: 'integer', description: '第几镜，从 1 开始连续' },
            durationSeconds: { type: 'integer', description: '这一镜多少秒，5~15。各镜不该一样长' },
            plotDescription: { type: 'string', description: '这一镜画面上发生了什么，一两句话说完' },
            shotSize: { type: 'string', description: '景别：远景 / 全景 / 中景 / 近景 / 特写 之一' },
            cameraAngle: { type: 'string', description: '机位：平视 / 俯视 / 仰视 / 过肩 / 主观 之类' },
            cameraMovement: { type: 'string', description: '运镜：静止 / 推 / 拉 / 摇 / 移 / 跟 / 环绕 之类' },
            characterAction: { type: 'string', description: '人物动作。没人就留空串' },
            emotion: { type: 'string', description: '情绪基调，四五个字' },
            sceneTags: { type: 'string', description: '场景关键词，顿号分隔' },
            lightingAndAtmosphere: { type: 'string', description: '光线与氛围：光源方向、色温、天气时辰' },
            audioEffects: { type: 'string', description: '音效提示。没有就留空串' },
            dialogue: { type: 'string', description: '这一镜的台词原文。没有就留空串' },
            characters: {
              type: 'array',
              items: { type: 'string' },
              description: '这一镜出场的角色名，必须来自上面的 assets',
            },
            location: { type: 'string', description: '这一镜的场景名，必须来自上面的 assets。没有就留空串' },
            props: {
              type: 'array',
              items: { type: 'string' },
              description: '这一镜的道具名，必须来自上面的 assets',
            },
          },
        },
      },
    },
  },
} as const

/**
 * 这一发带了图，元素那一格多一个必填的 `sourceImageRef`（没对上填空串，和上面十七格同一个口径）。
 * 只在带图时加，不带图的那一发 schema 一字不变 —— 绝大多数脚本卡没有入边图，
 * 别让它们为一格永远填空串的字段多付 token。
 */
function scriptSchema(refs: string[]): { name: string; schema: Record<string, unknown> } {
  const base = SCRIPT_SCHEMA as unknown as { name: string; schema: Record<string, any> }
  if (!refs.length) return base
  const schema = structuredClone(base.schema)
  const item = schema.properties.assets.items
  item.required = [...item.required, 'sourceImageRef']
  item.properties.sourceImageRef = {
    type: 'string',
    enum: ['', ...refs],
    description: '这个元素就是哪一张连进来的图（填它的编号）；哪张都不是就填空串',
  }
  return { name: base.name, schema }
}

const INSTRUCTIONS = [
  '你是编剧兼分镜师。完成脚本卡的第一阶段：输出标题、统一风格、关键元素表和结构化分镜行。',
  '全部用中文。按 JSON schema 输出。',
  '',
  '**第一条铁律**：分镜里 characters / location / props 写下的每一个名字，',
  '都必须在 assets 里一字不差地出现过。差一个字这一镜就连不上它，人物会一镜一个样。',
  '所以先把元素表想全，再写分镜；分镜里想提到一个新角色，就回头把它补进元素表。',
  '',
  '**元素怎么写**：description 是**能直接拿去出定妆照的一段画面描述**，不是剧情简介。',
  '这段字以后每一镜都会带着它，写得含糊，人物就会一镜一个样。',
  ASSET_RECIPE,
  '',
  '**分镜怎么写**：' + SHOT_DURATION_RULE,
  '**不要生成最终图片提示词或视频提示词。**这一阶段只把故事拆成可检查、可编辑的行；',
  '最终提示词会在下一阶段由单独的提示词合成动作生成。',
  '',
  '每一镜都要**自足**：不要写「同上」「如前」「这个场景」这类指代 ——',
  '每一格都会单独喂给出图模型，它看不到上一镜写了什么。',
  '宁可写得具体（「女剑客侧脸，冷白光从左侧打来」）也不要写得安全（「人物特写」）。',
].join('\n')

/**
 * 跑一次脚本拆解。
 *
 * 只发一次请求、**上层不要重发** —— 备用模型链已经在 `llm.ts` 的 `sendChain` 里做过了，
 * 在这之上再包一层重试就是同一堵墙上撞两次，还多烧一份 token。
 */
export async function runScriptPipeline(input: ScriptInput): Promise<ScriptResult> {
  if (!config.llmReady) {
    throw new Error('这台工作台还没配文本中转，脚本节点跑不了。可以自己写分镜；画布 Agent 也能直接整理并写入资产和分镜行')
  }
  const script = input.script.trim()
  if (!script) throw new Error('脚本节点是空的。把剧本正文填进去再跑')

  const notes: string[] = []
  const note = (m: string) => {
    notes.push(m)
    input.onNote?.(m)
  }

  const lines = [`剧本原文（${script.length} 字）：`, '', script]
  if (input.requirements?.trim()) lines.push('', '用户补充要求：', input.requirements.trim())
  if (input.recognizeAssetsOnly) {
    lines.push('', '**本次只识别关键元素**：shots 必须返回空数组；仍需给出 title 和 styleDescription。')
  }
  if (input.known?.length) {
    lines.push(
      '',
      '资产库里已经有这些元素。**剧本里出现的同一个人 / 同一个地方，名字照抄这里的，别另起一个** ——',
      '名字不一样库里就会多出一个重复的资产，而两边的定妆照对不上：',
      ...input.known.map((k) => `· [${k.kind}] ${k.name}${k.description ? '：' + k.description.slice(0, 60) : ''}`),
      '它们的 description 已经写好了，重复出现在 assets 里时原样带上就行，不用重写。',
    )
  }

  /*
   * 连进来的图。一张图送一帧，640 宽（和拉片、文本卡同一个宽）。
   * 超了上限就直说，不悄悄截断 —— 截断的后果是模型对着半套画面写元素，而用户以为它看全了。
   */
  const srcs = input.sourceImages ?? []
  if (srcs.length > config.llm.maxFrames) {
    throw new Error(`连进来 ${srcs.length} 张图，超过一次能送的上限（${config.llm.maxFrames}）。断掉几条线再跑`)
  }
  const images: LlmImage[] = []
  if (srcs.length) {
    const dir = await mkdtemp(join(tmpdir(), 'popx-script-'))
    try {
      for (const [i, p] of srcs.entries()) {
        const got = await framesFor(p.file, dir, `s${i}`, input.signal ?? new AbortController().signal)
        images.push(got.images[0])
      }
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => {})
    }
    lines.push(
      '',
      `连进来 ${srcs.length} 张图，按顺序就是随信附上的第 1…${srcs.length} 张：`,
      ...srcs.map((p, i) => `· 第 ${i + 1} 张 = ${p.refId}「${p.name}」`),
      '剧本里的角色 / 场景 / 道具如果就是其中某张图画的，**照图写它的 description**（外貌、服装、材质以图为准），',
      '并把那张图的编号填进这个元素的 sourceImageRef；哪张都对不上就填空串。',
    )
    note(`看了连进来的 ${srcs.length} 张图`)
  }

  /**
   * 上限给足。`max_output_tokens` 只是天花板，不按它收钱（按回包 usage 收），
   * 而顶到上限回来的是半截 JSON —— 那才是真白花。一镜十七格约 300~400 token。
   *
   * **底数 8000 → 16000（2026-08-24）**：原来那个数只按正文估，
   * 可 `max_output_tokens` 是**推理 + 正文一起**扣的天花板 —— 推理模型先花几千
   * 想完再开口，正文就被挤没了。实测 `doubao-seed-2.0-pro` 跑这份 2.5k 字的剧本，
   * 按老公式给到 10380 仍然 `incomplete(length)`，一镜都没落地；
   * 而 `gpt-5.6-sol` 的 `reasoning_tokens` 是 0，同一个公式下从来没顶到过 ——
   * 于是这条 bug 在只接 OpenAI 系的那一年里根本不会现身。
   * 换底座这件事第一个撞上的就是它，先把余量留出来。
   */
  const maxOutputTokens = Math.min(32000, 16000 + script.length * 2)

  let r
  try {
    r = await respond({
      instructions: INSTRUCTIONS,
      text: lines.join('\n'),
      images: images.length ? images : undefined,
      schema: scriptSchema(srcs.map((p) => p.refId)),
      maxOutputTokens,
      // 拉片那边是 low（看图起名字），这一条要一次把元素表和分镜表对齐，值得多想一层
      effort: 'medium',
      signal: input.signal,
      model: input.model,
      groupName: input.groupName,
      longOutput: true,
      onRetry: (info) => input.onNote?.(
        `脚本解析线路暂时没回，第 ${info.attempt} 次等待中（已等 ${Math.max(1, Math.round(info.elapsedMs / 1000))} 秒）`,
      ),
    })
  } catch (err) {
    /**
     * 两种失败，分开说话。
     * `spent` 为真 = token 已经烧掉但没拿到结果；为假 = 中转直接拒了，一分钱没花。
     * 两种都往上抛（这条路上零交付，见文件头），但错误里得说清是哪一种 ——
     * 不然用户看到「失败」不知道该不该心疼那笔钱。
     */
    if (err instanceof LlmError && err.spent) {
      throw new Error(`模型那一发烧了 token 但没拿到结果：${err.message}。这一发不向你计费`)
    }
    throw err
  }

  let raw: { title?: unknown; styleDescription?: unknown; assets?: unknown; shots?: unknown }
  try {
    raw = JSON.parse(r.text) as typeof raw
  } catch {
    // token 已经烧掉了，但一个字都没落到画布上，所以照旧不收钱（run.ts 记 points 0）
    throw new Error(`模型回的不是合法 JSON，这一发什么都没拿到（${r.text.slice(0, 120)}）。这一发不向你计费`)
  }

  const assets = normalizeAssets(Array.isArray(raw.assets) ? raw.assets : [], note, new Set(srcs.map((p) => p.refId)))
  const shots = normalizeShots(Array.isArray(raw.shots) ? raw.shots : [], assets, note)
  if (!input.recognizeAssetsOnly && !shots.length) {
    throw new Error('模型一镜都没写出来。换一段更具体的剧本再试，这一发不向你计费')
  }

  return {
    title: String(raw.title ?? '').trim().slice(0, 80) || '未命名脚本',
    styleDescription: String(raw.styleDescription ?? '').trim().slice(0, 2000),
    assets, shots, model: r.pricing.model, usage: r.usage, points: r.points, notes,
  }
}

const ALLOWED_KINDS = ['character', 'location', 'prop', 'style']

/** 元素表洗一遍：kind 认不出的丢掉、名字空的丢掉、同名的合并 */
function normalizeAssets(list: unknown[], note: (m: string) => void, refs: Set<string> = new Set()): ScriptAssetOut[] {
  const out: ScriptAssetOut[] = []
  const seen = new Map<string, ScriptAssetOut>()
  for (const x of list) {
    const o = (x ?? {}) as Record<string, unknown>
    const name = String(o.name ?? '').trim().slice(0, 40)
    if (!name) continue
    const kind = String(o.kind ?? '')
    if (!ALLOWED_KINDS.includes(kind)) {
      note(`元素「${name}」的类型是「${kind}」，不是角色/场景/道具/风格里的一种，跳过了`)
      continue
    }
    const description = String(o.description ?? '').trim().slice(0, 2000)
    // 只认这一发真送过的编号，模型编出来的 src_img_9 当没写
    const ref = String(o.sourceImageRef ?? '').trim()
    const sourceImageRef = refs.has(ref) ? ref : ''
    const had = seen.get(name)
    if (had) {
      // 同名重复：留描述长的那一份。模型偶尔会把同一个人写两遍，一详一略
      if (description.length > had.description.length) had.description = description
      if (!had.sourceImageRef) had.sourceImageRef = sourceImageRef
      continue
    }
    const a = { kind, name, description, sourceImageRef }
    seen.set(name, a)
    out.push(a)
  }
  return out
}

/**
 * 分镜表洗一遍。做两件事，两件都必须做在落库**之前**：
 *
 *   1. **镜号重排成 1…N**。模型偶尔跳号或者从 0 开始，而 `applyStoryboard`
 *      是按镜号就地改的 —— 号乱了就会在库里留下空洞，画布上是一排断号的卡。
 *   2. **把引用不到元素表的名字摘掉**，摘的每一个都记一条 note。
 *      不摘的话 `applyStoryboard` 会整张拒收，一发全白花；
 *      也不能顺手替它建一个空资产 —— 资产库是**跨片共享**的（按人不按片），
 *      往里塞一个模型顺口编出来的「路人甲」，以后每部片的元素列表里都躺着它。
 */
function normalizeShots(list: unknown[], assets: ScriptAssetOut[], note: (m: string) => void): ScriptShotOut[] {
  const known = new Set(assets.map((a) => a.name))
  const s = (v: unknown) => String(v ?? '').trim()
  const arr = (v: unknown, no: number, what: string) => {
    const names = (Array.isArray(v) ? v : []).map((x) => s(x)).filter(Boolean)
    for (const n of names) {
      if (!known.has(n)) note(`第 ${no} 镜的${what}「${n}」不在元素表里，这一镜没连它（画面描述里还留着）`)
    }
    return [...new Set(names.filter((n) => known.has(n)))]
  }

  return list.map((x, i) => {
    const o = (x ?? {}) as Record<string, unknown>
    const no = i + 1
    const loc = s(o.location)
    if (loc && !known.has(loc)) note(`第 ${no} 镜的场景「${loc}」不在元素表里，这一镜没连它（画面描述里还留着）`)
    const d = Number(o.durationSeconds)
    return {
      shotNumber: no,
      // 0 = 「未定」，走模型默认档。别在这儿替用户决定一镜五秒（同 storyboard.ts 的 fields）
      durationSeconds: Number.isFinite(d) && d > 0 ? Math.min(60, Math.round(d)) : 0,
      plotDescription: s(o.plotDescription),
      shotSize: s(o.shotSize),
      cameraAngle: s(o.cameraAngle),
      cameraMovement: s(o.cameraMovement),
      characterAction: s(o.characterAction),
      emotion: s(o.emotion),
      sceneTags: s(o.sceneTags),
      lightingAndAtmosphere: s(o.lightingAndAtmosphere),
      audioEffects: s(o.audioEffects),
      dialogue: s(o.dialogue),
      characters: arr(o.characters, no, '角色'),
      location: loc && known.has(loc) ? loc : '',
      props: arr(o.props, no, '道具'),
    }
  }).filter((r) => r.plotDescription)
}
