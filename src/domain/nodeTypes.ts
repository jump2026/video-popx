import { modesFor } from './modes.ts'
import { MODEL3D_EXPORTS, MODEL3D_PURPOSES, TEXTURE_LABEL } from './model3d.ts'
import { ANIMATIONS, CONVERT_FORMATS, RIG_SPECS, RIG_TYPES, TEXTURE_TIERS, TRIPO_MODELS } from '../gateway/tripo-catalog.ts'
import { IMAGE_TIERS } from '../gateway/params.ts'
import type { NodeType } from './types.ts'
import { channelOf } from '../credentials.ts'

/**
 * 节点类型定义表 —— 画布上能建什么、每种有几个口、参数怎么填，只在这里说一次。
 *
 * 前端拿它渲染端口和检视面板，服务端拿它校验参数。两边同一份定义，
 * 不然「界面上能填的」和「后端肯收的」迟早对不上。
 *
 * 模型、时长、分辨率这些**不写死在这里**，只标 `optionsFrom`，
 * 实际选项运行时从网关的发现接口取 —— 部署环境启用哪些模型是它说了算，
 * 写死一份清单就等着某天用户选了个已下架的模型。
 *
 * **端口只有一进一出，而且没有类型。** 边的 `sourceHandle` 恒为 `source`、
 * `targetHandle` 恒为 `target`，没有第二种取值 ——
 * 不是「类型少」，是根本没有类型化端口这个概念。
 * 原来会判非法的 `image → text`、`video → image` 都是常规操作。
 * 「这条线是首帧还是参考图」改由**模式 + 入边顺序**决定，见 `modes.ts`。
 */

export interface Port {
  id: string
  label: string
}

export type OptionSource =
  | 'imageModels'
  | 'imageChannels'
  | 'imageParameters'
  | 'videoModels'
  | 'aspectRatios'
  /** 图片的清晰度档位。**按选中的图片模型现算**，不是四档写死的（见下面 quality 那格） */
  | 'imageSizes'
  | 'resolutions'
  | 'durations'
  /** 音频卡那三格：模型清单 / 系统音色（303 条）/ 所选音乐模型的 modes。都从 /v1/audio/* 现拉，见 gateway/client.ts 的 discoverAudio */
  | 'audioModels'
  | 'audioVoices'
  | 'audioModes'
  /** 音频生成（seed-audio）的输出格式 / 采样率：按所选模型能力发现的 audio_config 现算，采样率还跟着格式变 */
  | 'audioFormats'
  | 'audioSampleRates'
  /** 3D 卡的几何模型（Tripo）。清单在 gateway/tripo-catalog.ts —— Tripo 没有发现接口，文档里那几条就是全部 */
  | 'model3dModels'

export interface ParamOption {
  value: string
  label: string
  /** 结构上支持、当前不可用。选项照样列出来，但选不了，并说明原因 */
  disabled?: boolean
  /** 模式选项专用：这一档吃几张图 / 几条视频（`modes.ts` 的同名字段） */
  images?: [number, number]
  videos?: [number, number]
  /** 选项后面那颗青色小角标。只有「超长视频」一档带 */
  beta?: true
}

export type ParamField =
  | { key: string; label: string; type: 'text'; hint?: string; multiline?: boolean; default?: string; modelParameter?: boolean }
  | { key: string; label: string; type: 'number'; hint?: string; min?: number; max?: number; step?: number; default?: number; modelParameter?: boolean }
  | { key: string; label: string; type: 'bool'; hint?: string; default?: boolean; modelParameter?: boolean }
  | {
      key: string
      label: string
      type: 'select'
      hint?: string
      default?: string
      /** 二选一：写死的枚举，或运行时从网关拉 */
      options?: ParamOption[]
      optionsFrom?: OptionSource
      /**
       * `optionsFrom` 的格子写入时拿什么校验。
       *
       * 露在界面上的清单**仍然按模型现算**（那才是 `optionsFrom` 的意思），这一栏只是
       * 「再离谱也不该出现的值」那道底线：清单是运行时从网关拉的，`validateParams`
       * 是纯同步函数够不着它，于是这些格子过去一个字符串都不校验 —— 谁写进什么就存什么。
       */
      oneOf?: string[]
      modelParameter?: boolean
    }
  /**
   * 一份清单。值是数组，每一项是一个只有 `fields` 那几个键的字符串对象。
   *
   * 只有运镜预设用它。为什么不塞进 `text` 存一段 JSON：那样两头都要自己 parse，
   * 而 params 是原样发回前端、也原样收前端发来的东西的 —— 校验落在这一层才拦得住。
   */
  | {
      key: string
      label: string
      type: 'list'
      hint?: string
      fields: string[]
      max: number
      /**
       * 可以直接挑一条填进去的**现成清单**。只有运镜用它。
       *
       * 它跟着 `NODE_SPECS` 整个下发到 `/api/node-specs`，于是画布面板上那个「挑一条」
       * 和用户自带的 AI 读到的是同一份 —— 前端一个字都不用写死
       *（和模型清单「一律问网关」是同一条规矩：清单归数据，界面只负责画）。
       */
      presets?: readonly { name: string; tagLabel: string; prompt: string }[]
    }

export interface NodeSpec {
  type: NodeType
  label: string
  /** 检视面板顶部那句说明 */
  hint: string
  /**
   * 建节点和排版用的默认尺寸。
   *
   * 出画面的那三种（image / video / upload）写的是 **622×350**，
   * 因为节点是「**高恒定 350，宽 = 350 × 宽高比**」，
   * 622 就是 16:9 那一档（350×16/9 = 622.2）。画布上真正用的宽度由前端按这个节点
   * 当前的 aspectRatio 现算（`sizeOf`），这里的 622 是给两个**拿不到比例的地方**兜底的：
   * 服务端的 `layeredLayout` 排版，和 `nextFreeSpot` 找空位。
   * 两边不一致的后果是排版按 260 宽算间距、画布按 622 宽画节点 —— 整张图叠在一起。
   */
  size: { w: number; h: number }
  /**
   * 右下角那枚拉伸手柄挂不挂。**画布真读这一格**（canvas.ts 的 rsHandle）——
   * 从 2026-08-10 起才是这样：在那之前它是个纯声明，没有任何代码读过，
   * 而 canvas.ts 自己另存了一份 `TEXTY = ['text','script','custom']` 的硬编码。
   * 两份名单一活一死，死的那份还多列了 storyboard / video-clip 两种 ——
   * 用户报的「分组控件选中后不能拖着改大小」就是这本糊涂账的一笔。改这一格之前先想清楚：
   *
   * - 出画面的那几种（image / video / upload / video-clip）**必须是 false**。
   *   它们的尺寸是 `sizeOf` 按当前宽高比现算的（短边恒 350），存进 w/h 的值根本不认，
   *   给它们挂手柄就是挂一个拖了不动的东西。
   * - 文本节点常驻一枚手柄；分组的手柄是选中才挂上去的。
   */
  resizable: boolean
  /**
   * 拉伸下限。不写就退回「规格尺寸的一半」。
   *
   * 文本这一族写死 200×100：下限**不跟默认尺寸走**，
   * 宽 200、高 100，两个数不一样。我们原来一律 `size/2`，文本就成了 175×175 ——
   * 宽多 25、高多 75，一个只想留个标题条的卡压不扁。
   */
  minSize?: { w: number; h: number }
  inputs: Port[]
  outputs: Port[]
  /** storyboard 每一行额外挂一个出口，这样可以只把第 3 镜连到某个出图节点 */
  dynamicOutputs?: 'rows'
  params: ParamField[]
  /** 能不能点「运行」。text / script / group 是纯素材或纯视图 */
  runnable: boolean
}

/**
 * 一进一出，谁都一样。
 *
 * 标签写「输入」「输出」而不是「参考图」「首帧」—— 端口不再承诺自己收什么，
 * 承诺是模式给的。写着「首帧」却什么都收，比写「输入」更误导人。
 *
 * 分组在这儿是空的：手建的组不参与数据流，没有口。
 * 脚本卡生成的分镜图组 / 视频组例外，一进一出，在 `graph.ts` portSpec 里按 data 补上
 * （组带 sourceScriptNodeId 才有口，见 `groups.ts` groupHasPorts）。
 */
const IN: Port[] = [{ id: 'in', label: '输入' }]
const OUT: Port[] = [{ id: 'out', label: '输出' }]

/**
 * 生成模式。选项从 `modes.ts` 来，前端走 `/api/node-specs` 取，不在调用方写死。
 *
 * `images` / `videos` 那两对上下限也一起下发：面板要按「现在连了几张」把装不下的
 * 那几档标灰（连了图之后「文生视频」是灰的）。
 * 前端自己抄一份范围的话，改一次 `modes.ts` 就得记得改两处，迟早对不上。
 *
 * 这一份下发的是**世上有哪几档**。「这张卡上会看见哪几档」还要再筛一道 ——
 * 模型没声明的那一档根本不列，而那件事得知道当前选的是哪个模型，
 * 只有前端知道（模型是卡上另一格，随时在改）。所以筛在 `canvas.ts` 的 `modeAvail`。
 */
const modeField = (t: NodeType): ParamField => ({
  key: 'modeType',
  label: '模式',
  type: 'select',
  hint: '连线变了会自动跟着改；手选的会留住，直到入边装不下它',
  options: modesFor(t).map((s) => ({
    value: s.mode, label: s.label, images: s.images, videos: s.videos, ...(s.beta ? { beta: true as const } : {}),
  })),
})

/**
 * 提示词来源。
 *
 * 原来这儿还有第三档「智能合成（未开通）」—— 拿文本模型把分镜揉成一句提示词。
 * 2026-08-22 按决定 2 删了，**删对了但当时写的理由是错的**：
 * 那句「PopX 渠道一个文本模型都没有」说的是 PopX **图片视频网关**，
 * 而这活走的是中转 `config.llm`（脚本节点和文本节点一直在走），
 * 主语错了。
 *
 * 删它站得住的真理由只有一条：**下拉里摆一个永远选不中的东西**，
 * 只会让人反复去点它，然后怀疑是不是自己没开会员。
 * 至于要不要把它当**能选中的**第三档加回来（规则拼 → 模型揉），
 * 那是另一件事，得先想清楚多花的那次 token 换来什么，现在没做。
 *
 * 那一档删掉之后，两句文案就开始骗人了，2026-08-22 一起改掉：
 *
 *   · 「（不消耗点数）」是冲着智能合成写的对照（那一档消耗积分）。
 *     对照组没了，这个括号就变成在暗示**另一档要花钱** —— 而手写同样一点都不花。
 *   · 「（用下面的提示词字段）」指的是检视面板里排在它下面的那个框。这一格现在
 *     还长在**画布的设置浮层**里，浮层里没有任何提示词字段，「下面」是空的。
 *
 * 换成两句只讲真实差别的话：差别是**要不要把自己以外的东西拼进来**
 * （分镜字段 + 上游文本节点，见 run.ts 的 manual 分支），不是花不花钱、也不是写在哪儿。
 */
const PROMPT_MODE: ParamField = {
  key: 'promptMode',
  label: '提示词来源',
  type: 'select',
  default: 'auto',
  hint: '自动拼接会把分镜字段和上游文本节点一起拼进来；只用我写的就只发提示词框里那句',
  options: [
    { value: 'auto', label: '自动拼接' },
    { value: 'manual', label: '只用我写的' },
  ],
}

/** 这条只认型号 id，不拿“支持同期声”冒充 Seedance 品牌。 */
export function isSeedanceVideoModel(modelId: unknown): boolean {
  return typeof modelId === 'string' && /seedance/i.test(modelId)
}

/** 所有视频模型未显式选择时默认开；保留用户主动选择的 auto/off。 */
export function videoSoundMode(raw: unknown, _modelId?: unknown): 'on' | 'off' | 'auto' {
  if (raw === 'on' || raw === 'off' || raw === 'auto') return raw
  if (channelOf('generation') === 'popxtv') return 'auto'
  return 'on'
}

/**
 * 富文本条第一颗「背景色」落的就是这一格。
 *
 * 它染的是**卡片整块的实底色**，不是选中文字的高亮。九个键对应色盘的九色；
 * 「无」不占键位 —— 清空走 null，跟其它参数一个口径。
 * 键→卡底的实色表在 web/canvas.ts 的 TBG 里：那是一组写死的 token，
 * 试过用色板色加透明度合成，红色 R 通道要 .11、G 通道要 .175 才对得上，算不出来。
 */
const BG: ParamField = {
  key: 'bg',
  label: '背景色',
  type: 'select',
  options: [
    { value: 'red', label: '红' },
    { value: 'orange', label: '橙' },
    { value: 'yellow', label: '黄' },
    { value: 'green', label: '绿' },
    { value: 'cyan', label: '青' },
    { value: 'blue', label: '蓝' },
    { value: 'purple', label: '紫' },
    { value: 'magenta', label: '品红' },
    { value: 'gray', label: '灰' },
  ],
}

/**
 * 运镜预设。
 *
 * 视频节点的 `params.cameraPresets` 是一份清单，提示词里用 `{{CameraPreset N}}` 胶囊引第 N 条。
 * 一条长这样 `{"prompt":"Camera dolly in…","name":"镜头前推","tagLabel":"镜头前推"}` ——
 * **运镜从来没走过模型参数**，它就是「送出去之前把胶囊换成那句话」，
 * 所以网关这边一个字段都不用加。
 *
 * 三个键都留着（`name` / `tagLabel` / `prompt`）而不是精简成两个：
 * 存档字段和对方的结构同形，导进来的数据能直接用。
 *
 * 〔2026-08-10 → 2026-08-26〕`prompt` 那一句原本**留空**；08-26 起改成下面
 * `OFFICIAL_CAMERA_PRESETS` 那份**可选清单**（不是默认值）—— 见那儿的注释。
 */

/**
 * 官方运镜 23 条。
 *
 * 为什么值得有这份清单：这一句是**真送给视频模型的提示词**，不是界面文案。
 * 英文运镜术语加一句「机位动不动」的说明，模型照做的成功率比中文「固定镜头」四个字高一大截。
 * 我们的「运镜」栏是自由文本，灵活，但把「该写什么」整个推给了用户 ——
 * 有这份清单，他挑一条就有个能用的底子。
 *
 * **是清单不是默认值**：新建视频节点的 `cameraPresets` 仍旧是空的。
 * 挂不挂、挂哪条是用户的事，我们只负责别让他对着空框发呆。
 */
export const OFFICIAL_CAMERA_PRESETS = [
  { name: '固定镜头', tagLabel: '固定镜头', prompt: 'Static tripod shot: the camera does not move at all; only the subject moves inside the fixed frame.' },
  { name: '跟随拍摄', tagLabel: '镜头跟随拍摄', prompt: 'Tracking shot from behind: the camera follows the subject as it moves.' },
  { name: '盘旋抬升', tagLabel: '镜头盘旋上升', prompt: 'The camera circles around while rising like a crane, ending on a high overhead view of the whole scene.' },
  { name: '盘旋下降', tagLabel: '镜头盘旋下降', prompt: 'The camera circles while craning down from a wide establishing view, settling into a close-up of the subject.' },
  { name: '镜头上摇', tagLabel: '镜头上摇', prompt: 'Tilt up: the camera stays in place and pivots upward.' },
  { name: '镜头下摇', tagLabel: '镜头下摇', prompt: 'Tilt down: the camera stays in place and pivots downward.' },
  { name: '镜头左摇', tagLabel: '镜头左摇', prompt: 'Pan left: the camera stays in place and swivels horizontally to the left.' },
  { name: '镜头右摇', tagLabel: '镜头右摇', prompt: 'Pan right: the camera stays in place and swivels horizontally to the right.' },
  { name: '镜头上升', tagLabel: '镜头垂直上升', prompt: 'Pedestal up: the whole camera rises straight up without tilting.' },
  { name: '镜头下降', tagLabel: '镜头垂直上降', prompt: 'Pedestal down: the whole camera lowers straight down without tilting.' },
  { name: '镜头左移', tagLabel: '镜头向左平移', prompt: 'Truck left: the camera slides sideways to the left.' },
  { name: '镜头右移', tagLabel: '镜头向右平移', prompt: 'Truck right: the camera slides sideways to the right.' },
  { name: '镜头前推', tagLabel: '镜头前推', prompt: 'Push in: the camera physically travels forward toward the subject.' },
  { name: '镜头后移', tagLabel: '镜头后移', prompt: 'Pull back: the camera physically travels backward, away from the subject.' },
  { name: '变焦推进', tagLabel: '镜头变焦推进', prompt: 'Lens zoom in; the camera body stays put.' },
  { name: '变焦拉远', tagLabel: '镜头变焦拉远', prompt: 'Lens zoom out; the camera body stays put.' },
  { name: '柯克变焦', tagLabel: '希区柯克变焦', prompt: 'Dolly zoom (vertigo effect): camera travel and lens zoom run in opposite directions, so the subject holds its size while the background warps.' },
  { name: '环绕拍摄', tagLabel: '镜头360°环绕', prompt: 'Orbit: the camera travels a full 360-degree circle around the subject.' },
  { name: '滚筒旋转', tagLabel: '镜头滚筒前推', prompt: 'The camera pushes forward while rolling a full 360 degrees around its lens axis (barrel roll).' },
  { name: '第一视角', tagLabel: '第一人称视角', prompt: "Point-of-view shot: we see through the character's own eyes, first-person." },
  { name: '无人机', tagLabel: '无人机视角', prompt: 'First-person drone flight (FPV), a cinematic flying camera.' },
  { name: '高空航拍', tagLabel: '高空航拍视角', prompt: 'Aerial view from high altitude: a slow, wide, very steady cinematic sweep.' },
  { name: '手持拍摄', tagLabel: '手持拍摄', prompt: 'Handheld camera with a natural, slight shake.' },
] as const

const CAMERA_PRESETS: ParamField = {
  key: 'cameraPresets',
  label: '运镜',
  type: 'list',
  fields: ['name', 'tagLabel', 'prompt'],
  max: 24,
  hint: '一条 = 一个名字 + 一句真送给模型的话。提示词里写 {{CameraPreset N}} 引第 N 条',
  presets: OFFICIAL_CAMERA_PRESETS,
}

/*
 * 片段重拍那三格（2026-08-22）。片段重拍卡就是**一张普通视频卡**，
 * 只多带这三格：源片、源片时长、要重拍的那几段。
 *
 * **2026-09-19 起这三格是真出口，不是记账**：每段带自己的起止和一句 prompt。
 * `produceSegmentRetake` 读的就是 `segRanges`：按段裁开、每段把那一小条
 * 视频本身送去编辑（Seedance 2.5 的视频编辑）。
 * 仍然不需要新的网关模式 —— 编辑走的是现成的「全能参考」档。
 *
 * `segSrc` 同时兼任记号：有值就说明这张卡是片段重拍卡，生成条顶上要摆胶片条。
 * 存 id 而不是路径，是因为源片可能被重跑换了文件（存当时那个 mp4 的话，
 * 换了就对不上；存 id 永远指向「那张卡现在这条」）。
 */
const SEG_FIELDS: ParamField[] = [
  { key: 'segSrc', label: '重拍源', type: 'text', hint: '源视频节点 id。有值这张卡就是片段重拍卡' },
  { key: 'segDur', label: '源片时长', type: 'number', min: 0, max: 100000, step: 0.01 },
  /*
   * `p` 是**这一段自己那句描述**，**每段一句**（2026-09-19 加的）。原来这儿只有 a/b，
   * 于是描述只能拍平进整张卡的 prompt —— 那样用户没法只改第 3 段。
   */
  { key: 'segRanges', label: '重拍片段', type: 'list', fields: ['a', 'b', 'p'], max: 5, hint: '一条 = 一段的起止秒数 + 这一段要改成什么' },
]

export const NODE_SPECS: Record<NodeType, NodeSpec> = {
  director: {
    type: 'director', label: '导演台', hint: '在 3D 空间搭建场景、编排机位与动画，截图作为生成参考。',
    size: { w: 480, h: 300 }, resizable: false, inputs: IN, outputs: OUT, params: [], runnable: false,
  },
  /*
   * 剧本（剧本创作的产物卡）。
   *
   * **卡上不存正文**：data 里只有目录（script_content.vfs_paths）、work_key、一句 file_desc；
   * 正文是工作区里那一组 md。
   *
   * 不能手动建、不能跑：它只由剧本创作会话发出第一句话时建出来（＋ 菜单里也没有这一项）。
   *
   * **有一个出口，但卡上不画「＋」**（2026-09-29 起）：
   * 浮条「生成角色图」交给自由创作之后，每张角色图卡都连一条「剧本 → 图」的边；
   * 选中剧本卡时两侧却没有 ⊕ —— 人拖不出线，Agent 建的边照样从右侧连出去。
   * 这条边只表达「这张图是照这部剧本做的」，不往下游喂东西（run.ts 的 outputText 对它回 null）。
   */
  screenplay: {
    type: 'screenplay', label: '剧本',
    hint: '剧本创作的产物：故事大纲、人物、场景、道具和分集剧本。双击或点「编辑」打开编辑器。',
    size: { w: 640, h: 350 }, resizable: false, inputs: [], outputs: OUT, params: [], runnable: false,
  },
  text: {
    type: 'text',
    label: '文本',
    /**
     * **两档用法，一张卡。** 填了「要求」就能跑，不填就是手打便签。
     * 理由和 `upload` 一张卡同时收图和视频是同一条：
     * 用户心里那件事是「画布上放一段文字」，不该因为「这段字是谁写的」拆成两种卡。
     *
     * 2026-08-23 从 `runnable: false` 改成能跑的。原来那个理由
     * （「没文本模型」）**主语错了** ——
     * 说的是 PopX 图片视频网关，可这条路走的是中转 `config.llm`。
     * 脚本节点 2026-08-18 已经这么改过一次，这是同一个错判的第二处。
     *
     * 「要求」和「正文」必须是**两格**，不能合成一格：产出要写回卡上，
     * 而合成一格的话第一次跑完就把要求覆盖掉了 —— 第二次跑会拿上一次的产出当要求，
     * 用户看到的是「这张卡越跑越离题」，根本想不到是自己的指令被吃了。
     */
    hint: '一段文字。填了「要求」就能跑（也能看上游的图写字），不填就是手打便签。连到下游当提示词用。',
    /**
     * 150 → 180 → 280 → **350×350**。
     *
     * 前三版：180 给 `textFoot` 让位，280 是「装下空态四条最少要多少」（264 向上取整）。
     *
     * 350×350，卡内左右各让 24。空态那一块在里面是**居中**的，不是从顶上往下排：
     * 占位图标 90 + 间距 16 + 「尝试：」块 184（标签 20 + 间距 8 + 四条 156）= 290，
     * 348 的内容区上下各余 29。卡内还有一条 32 高的标题栏，318 里余 14，照样居中。
     *
     * 存量卡认自己的 `n.h`，不受影响；拉小之后靠 `.n-b:has(.n-try)` 那条滚动兜底。
     */
    size: { w: 350, h: 350 },
    resizable: true,
    minSize: { w: 200, h: 100 },
    inputs: IN,
    outputs: OUT,
    params: [
      { key: 'text', label: '正文', type: 'text', multiline: true, default: '' },
      {
        key: 'prompt',
        label: '要求',
        type: 'text',
        multiline: true,
        default: '',
        hint: '要生成什么。空着这张卡就只是便签，不会跑。例：把上游这张图反推成一句出图提示词',
      },
      BG,
    ],
    runnable: true,
  },
  upload: {
    type: 'upload',
    /**
     * **图和视频都收。** 原来只收图 —— 逐帧拉片那颗按钮要的是「上传一段视频」，
     * 而画布上唯一能承接「用户自己的素材」的就是这一种节点。
     * 收视频只是把 `sniffImage` 换成认视频魔数，落盘、鉴权、归档三条路一条都没变。
     */
    label: '素材',
    hint: '你自己传上来的图或视频。连到下游当画面素材用。不花点数。',
    size: { w: 622, h: 350 },
    resizable: false,
    inputs: IN,
    outputs: OUT,
    /**
     * `path` 是 `POST /api/uploads` 返回的那条相对路径。
     *
     * 它最终会被当附件送去网关，所以**服务端收 params 时必须过 `safeRef`** ——
     * 光靠这里的类型校验只能保证它是个字符串，拦不住 `../../.env`。
     * 前端从不让人手填这一格，但接口是公开的，不能假设调用方是我们自己的页面。
     */
    params: [{ key: 'path', label: '素材路径', type: 'text', hint: 'POST /api/uploads 返回的 path（图或视频）' }],
    runnable: false,
  },
  /** 链接导入：卡外可编辑标题，解析后展开素材和清晰度选择区。 */
  link: {
    type: 'link',
    label: '链接导入',
    hint: '贴一条 B 站 / 小红书 / 抖音链接，或图片视频直链，下回来变成挂在它下游的独立素材卡。不花点数。',
    size: { w: 420, h: 160 },
    resizable: false,
    inputs: [],
    outputs: OUT,
    params: [{
      key: 'url',
      label: '链接',
      type: 'text',
      hint: '视频页 / 笔记页地址，或一条图片视频直链。App 分享出来的整段话可以直接粘',
    }],
    runnable: false,
  },
  audio: {
    type: 'audio',
    label: '音频',
    /**
     * `runnable: true`（2026-09-21 起）：上游上了四个音频模型（speech-2.8-hd / -turbo、music-3.0 / music-cover），
     * 下面那段「网关里没有音频模型」的历史照原样留着，它解释的是这张卡为什么曾经跑不起来。
     *
     * 一张卡两种形态：
     * `path` 空着是 350×350 的**生成卡**（卡下面挂生成条：模型 / 音色 / 设置 / 发送），
     * 出完声或拖进来一份 mp3 就是 350×148 的**资源卡**（顶上挂截取 / 变速 / 切分那条）。
     *
     * ---- 下面是 2026-09-16 那一版的原话 ----
     * `runnable: false`，但**理由只有一条：我们的网关里没有音频模型**。
     *
     * 这儿原来写的是「产物节点，不是生成节点」，2026-09-16 推翻：它本来就该是一张音频生成卡。
     *
     * 中转的 370 个模型里没有一个能做音源分离（46 个音频相关命中全是 TTS / ASR /
     * omni / 音乐生成），所以这张卡自己跑不起来。等哪天网关上了音频模型，
     * 该改的是 `runnable`。
     *
     * 2026-08-12 之前这一种是不存在的（`types.ts` 里写着当年删它的理由）。
     * 加回来的条件当时就写好了：「将来音频模型上架了再加回来，那时它一天都不用当占位品」——
     * 现在它一天都没当过占位品，建出来就有内容：除了拉片抽音轨，
     * 2026-09-16 起直接拖一份 mp3 进画布（或走 `POST /api/uploads`）也是这张卡。
     */
    hint: '一段声音。空着是生成卡：填字、选模型（语音配音色，音乐配模式）按运行就出声，花钱；'
      + '拖一份 mp3 进画布也是一张；也能由逐帧拉片、音视频分离、人声或背景音提取产出。',
    size: { w: 350, h: 148 },
    resizable: false,
    inputs: IN,
    outputs: OUT,
    /**
     * 只有一格路径。
     *
     * 「从源片第几秒到第几秒抽的」这件事留在
     * `data.sourceIn` / `data.sourceOut`，**不做成可填的参数**：填了也不会重切一遍，
     * 而一个填了不生效的输入框比不让填更坏。同理，图 / 片产物的时间码也在 data 上。
     */
    params: [
      { key: 'path', label: '音频路径', type: 'text', hint: '相对 data 目录的路径（POST /api/uploads 返回的 path）。有它就是资源卡；生成出来的声音也落在这一格' },
      { key: 'model', label: '模型', type: 'select', optionsFrom: 'audioModels' },
      /*
       * 一格 `prompt` 两种用法，按所选模型分：语音模型念它，音乐模型照它写曲。
       * 不拆成两格：换模型不换框；上游那头也是同一个意思的两个字段名（text / prompt），
       * 在 produceAudio 里分流。
       */
      { key: 'prompt', label: '文字', type: 'text', multiline: true, hint: '语音模型：要念的字。音乐模型：想要的曲风和感觉。上游文本卡的内容会接在前面' },
      /*
       * 音色只有语音模型读。**默认 female-shaonv（少女音色）**
       * （上游自己的默认是 male-qn-qingse，见 gateway/types.ts）。
       * 清单里没有这一条时 produceAudio 会先拦，不会送一个上游收了才失败的 id。
       */
      { key: 'voiceId', label: '音色', type: 'select', optionsFrom: 'audioVoices', default: 'female-shaonv', hint: '只有语音模型用' },
      /*
       * 语速 / 音调 / 音量三格的范围是 MiniMax T2A 接口的公开取值域（speed 0.5–2、pitch −12–12、vol 0–10），
       * 默认值取的是上游回包 parameters 里自己填的（1 / 0 / 1，2026-09-21 实拉）。
       */
      { key: 'speed', label: '语速', type: 'number', min: 0.5, max: 2, step: 0.01, default: 1, hint: '只有语音模型用；1 是原速' },
      { key: 'pitch', label: '音调', type: 'number', min: -12, max: 12, step: 1, default: 0, hint: '只有语音模型用；0 是原调' },
      { key: 'vol', label: '音量', type: 'number', min: 0.1, max: 10, step: 0.1, default: 1, hint: '只有语音模型用；1 是原音量' },
      /*
       * 情绪：上游默认 `calm`（回包里自己填的）。可选档是 MiniMax T2A 公开的那几档，文案是直译。
       */
      {
        key: 'emotion', label: '情绪', type: 'select', default: 'calm', hint: '只有语音模型用',
        options: [
          { value: 'calm', label: '平静' },
          { value: 'neutral', label: '中性' },
          { value: 'happy', label: '开心' },
          { value: 'sad', label: '悲伤' },
          { value: 'angry', label: '愤怒' },
          { value: 'fearful', label: '害怕' },
          { value: 'disgusted', label: '厌恶' },
          { value: 'surprised', label: '惊讶' },
        ],
      },
      /*
       * 音乐模型那一档：music-3.0 是 instrumental / lyrics / auto-lyrics，music-cover 只有 cover。
       * 清单按所选模型的 `modes` 现算，不在这儿写死 —— 上游哪天多一档，这一格自己就多一行。
       */
      { key: 'mode', label: '生成模式', type: 'select', optionsFrom: 'audioModes', hint: '音乐模型用；翻唱需先处理参考音频' },
      { key: 'lyrics', label: '演唱歌词', type: 'text', multiline: true, hint: '仅「带歌词」填写；上限 3500 字' },
      /*
       * 音频生成（seed-audio-1.0，10-24 接）那一档：格式 / 采样率 / 语速 / 音量 / 音调。
       * 取值域是上游能力发现 audio_config 报的（10-24 实拉：格式 wav/mp3/pcm/ogg_opus 默认 mp3、采样率随格式、默认 48000，
       * 语速 / 音量 −50–100、音调 −12–12，默认都是 0）。这儿的 min / max 只是界面上的杆，真校验在 produceAudioGen 读能力发现。
       * 不填就不送，用上游默认。「语言」上游这个模型没报，不画。
       */
      /*
       * 语种（设置浮层第一组「中文 / 英文」）：上游这个模型没开语种参数、照提示词的语言出声，
       * 选的语种和提示词不一样时，下单前用文本模型先翻再送（domain/prompt-translate.ts）。标准版本身只会中英两种，所以只这两档
       */
      {
        key: 'language', label: '语种', type: 'select', hint: '只有音频生成模型用；不选就跟着提示词的语言出声。选了而和提示词不是一种语言时，先翻译再送',
        options: [{ value: 'zh', label: '中文' }, { value: 'en', label: '英文' }],
      },
      { key: 'sampleRate', label: '采样率', type: 'select', optionsFrom: 'audioSampleRates', hint: '只有音频生成模型用；可选档跟着格式变，不填是 24k' },
      { key: 'format', label: '输出格式', type: 'select', optionsFrom: 'audioFormats', hint: '只有音频生成模型用；不填是 wav' },
      { key: 'speechRate', label: '语速', type: 'number', min: -50, max: 100, step: 1, default: 0, hint: '只有音频生成模型用；0 是原速' },
      { key: 'loudnessRate', label: '音量', type: 'number', min: -50, max: 100, step: 1, default: 0, hint: '只有音频生成模型用；0 是原音量' },
      { key: 'pitchRate', label: '音调', type: 'number', min: -12, max: 12, step: 1, default: 0, hint: '只有音频生成模型用；0 是原调' },
    ],
    runnable: true,
  },
  /*
   * 3D 模型（Tripo，2026-10-26）。形状照我们自己的卡推，用户拍板：
   *   · 空卡和图片 / 视频卡一样大（622×350），出了模型也不变尺寸，免得生成完把旁边的卡挤乱；
   *   · 一张卡两种形态（照音频卡）：`path` 空着是生成卡，有了 GLB 就是资源卡；
   *   · 模式按入边判：没图文生、一张图生、2–4 张多视图；上游是 3D 卡就是后处理，做哪样看 `op`；
   *   · 后处理一律不动源卡、在右边新长一张（同剪辑 / 高清），所以 op 写在**新卡**上。
   * 对下游喂的是它的预览图（media.ts 的 nodeKind 把它算成出图的卡），对 3D 卡喂的是模型本身。
   * 参数怎么变成 Tripo 请求体、哪些组合会被改掉，全在 domain/model3d.ts。
   */
  model3d: {
    type: 'model3d',
    label: '3D',
    hint: '一个 3D 模型（Tripo）。空着是生成卡：写一句描述、或连一到四张图（正 / 背 / 左 / 右）按运行，花钱；'
      + '连一张 3D 卡进来再选贴图 / 绑骨 / 动作 / 减面 / 拆件 / 展 UV / 转格式，就是对它做后处理。拖一个 .glb 进画布也是一张。',
    size: { w: 622, h: 350 },
    resizable: false,
    inputs: IN,
    outputs: OUT,
    params: [
      { key: 'path', label: '模型路径', type: 'text', hint: '相对 data 目录的路径。有它就是资源卡；生成出来的模型也落在这一格' },
      {
        key: 'op', label: '操作', type: 'select', default: '',
        hint: '空着 = 生成（按入边判文生 / 图生 / 多视图）；其余是对连进来的那张 3D 卡做后处理',
        options: [
          { value: '', label: '生成' }, { value: 'texture', label: '贴图' }, { value: 'rig', label: '绑骨' }, { value: 'animate', label: '动作' },
          { value: 'decimate', label: '减面' }, { value: 'segment', label: '拆件' }, { value: 'complete', label: '补全' }, { value: 'uv', label: '展 UV' },
          { value: 'convert', label: '转格式' },
        ],
      },
      { key: 'prompt', label: '描述', type: 'text', multiline: true, default: '', hint: '文生 3D 用（最多 1024 字）；连了图就只看图。上游文本卡的字会接在后面' },
      {
        key: 'purpose', label: '用途', type: 'select', default: '',
        hint: '场景（照 Tripo 的场景表）：一次配好模型、贴图、面数，还带后面的步骤（角色动画会接着绑骨、套动作）和交付格式。只补空着的格子',
        options: [...MODEL3D_PURPOSES.map((p) => ({ value: p.id, label: p.label })),
          // 10-26 那版的老 id：老卡上存着，写卡校验得认；算的时候一律按「默认」（model3d.ts 场景表上面那段说了为什么），界面上不列
          { value: 'game-character', label: '默认（旧 id）' }, { value: 'game-prop', label: '默认（旧 id）' }, { value: 'showcase', label: '默认（旧 id）' }],
      },
      {
        key: 'exportTo', label: '交付到', type: 'select', default: '',
        hint: '生成卡上：最后交什么格式（按场景就留空）。Unity / Unreal 交 FBX、骨骼按它们的命名；Godot / Blender / 网页交 GLB。转格式卡上：转成什么',
        options: [{ value: '', label: '按场景' }, ...MODEL3D_EXPORTS.map((e) => ({ value: e.id, label: e.label }))],
      },
      { key: 'animations', label: '动作', type: 'text', default: '', hint: '套哪几个动作（角色动画场景的生成卡、动作卡都用它）：逗号分隔的 preset id（idle 这样不带前缀也认），最多 5 个，一次重定向出一个文件、里面每个一段；空着是待命 + 走路，none = 只绑骨' },
      { key: 'chainOff', label: '只生成', type: 'bool', default: false, hint: '打开就只出模型，不接场景后面的步骤（绑骨、动作、转格式）' },
      { key: 'model', label: '模型', type: 'select', optionsFrom: 'model3dModels', oneOf: TRIPO_MODELS.map((m) => m.id), hint: '留空按场景，再空是 H3.1。没特别要求别换版本（Tripo 的建议）' },
      {
        key: 'texture', label: '贴图', type: 'select', default: '',
        hint: '留空按场景；不要贴图出白模、便宜一档',
        options: [{ value: '', label: '按场景' }, ...TEXTURE_TIERS.map((t) => ({ value: t, label: TEXTURE_LABEL[t] }))],
      },
      { key: 'pbr', label: '材质', type: 'bool', default: true, hint: 'true = PBR（底色 + 金属度 / 粗糙度 / 法线，进引擎打光）；false = 手绘 · 无光照（只出一张底色贴图，配 Unlit / 卡通着色器用）。同价' },
      { key: 'delight', label: '去光处理', type: 'bool', default: false, hint: '贴图前先把参考图里的明暗、投影去掉，出干净的底色（引擎里重新打光、卡通渲染用）；默认关（照 Tripo 官网），手绘 · 无光照要的就是图里画好的明暗。同价' },
      {
        key: 'geometry', label: '几何', type: 'select', default: '', hint: '精细 +20 积分；只有 H 系列有',
        options: [{ value: '', label: '按场景' }, { value: 'standard', label: '标准' }, { value: 'detailed', label: '精细' }],
      },
      { key: 'faceLimit', label: '面数', type: 'number', min: 0, max: 2_000_000, step: 1, hint: '0 / 留空 = 自适应；超出模型区间会夹回去并说明' },
      {
        key: 'faceLimits', label: '多个面数', type: 'text', default: '',
        hint: '生成卡一次出几个面数：逗号分隔 2–4 个（例如 20000,7000,50000），每个面数一单、各自计费。按运行后这张卡做第一个，其余在它下面长成同级的生成卡；写了它 faceLimit 不看',
      },
      { key: 'autoSize', label: '真实尺寸', type: 'bool', hint: '按现实大小缩放（米），进导演台、游戏引擎尺寸就对' },
      { key: 'quad', label: '四边面', type: 'bool', default: false, hint: '拓扑：false 三角面 / true 四边面。生成卡 H 系列 / P2 有（P1 没有），开了 Tripo 只出 FBX、流水线另转一份三角面 GLB；减面卡、转格式卡（转 FBX 时重新拓扑成四边面）也收' },
      { key: 'smartLowPoly', label: '智能低模', type: 'bool', default: false, hint: 'H 系列；手工风格的干净低模，复杂模型偶尔失败' },
      { key: 'parts', label: '分部件', type: 'bool', default: false, hint: 'H 系列；出可拆的部件，不能带贴图' },
      { key: 'negativePrompt', label: '不要什么', type: 'text', default: '', hint: '文生 3D 用，最多 255 字' },
      { key: 'modelSeed', label: '几何种子', type: 'number', min: 0, max: 2_147_483_647, step: 1 },
      { key: 'textureSeed', label: '贴图种子', type: 'number', min: 0, max: 2_147_483_647, step: 1, hint: '几何种子不变、只换它，得到同一个形状换一套皮' },
      { key: 'views', label: '视角', type: 'text', default: '', hint: '多视图时每张图是哪一面，按入边顺序逗号分隔：front,back,left,right。不写按 正,背,左,右' },
      { key: 'sidecar', label: '附带副本', type: 'bool', default: false, hint: '转格式卡用：这一份是附带的（四边面 FBX 另转的三角面 GLB），上游那张照样算交付物' },
      { key: 'texturePrompt', label: '贴图描述', type: 'text', multiline: true, default: '', hint: '贴图卡用；连了参考图就按图来' },
      {
        key: 'rigType', label: '骨架', type: 'select', default: '', hint: '留空先让 Tripo 免费检查一遍、按它推荐的来',
        options: [{ value: '', label: '自动' }, ...RIG_TYPES.map((t) => ({ value: t, label: t }))],
      },
      {
        key: 'rigSpec', label: '骨骼命名', type: 'select', default: 'tripo', hint: '只对双足人形有效；要进 Unity / Unreal / Mixamo 就选对应那个',
        options: RIG_SPECS.map((s) => ({ value: s, label: s })),
      },
      {
        key: 'animation', label: '动作（旧）', type: 'select', default: '', hint: '10-27 之前一张动作卡一个动作时的那一格，老卡照认；新写一律用 animations',
        options: [{ value: '', label: '—' }, ...ANIMATIONS.map((a) => ({ value: a.id, label: a.label }))],
      },
      { key: 'inPlace', label: '原地', type: 'bool', default: true, hint: '走 / 跑这些移动类动作原地播放（默认开：位移交给游戏的角色控制器、导演台的走位）；关掉 = 根运动，动作自己带着人往前走' },
      {
        key: 'completionMode', label: '补全方式', type: 'select', default: 'ai_completion',
        options: [{ value: 'ai_completion', label: 'AI 补全' }, { value: 'quick_cap', label: '快速封口' }],
      },
      {
        key: 'uvCount', label: '方案数', type: 'select', default: '1',
        hint: '展 UV 卡一次出几套 UV 方案（每套一单 20 点，布局各不相同），出来挑一套用（uvPick）',
        options: [{ value: '1', label: '1 套' }, { value: '2', label: '2 套' }, { value: '3', label: '3 套' }, { value: '4', label: '4 套' }],
      },
      { key: 'bake', label: '保留贴图', type: 'bool', default: true, hint: '展 UV 卡用：把原贴图烘到新 UV 上；关掉只出带新 UV 的白模（之后要重新贴图）' },
      {
        key: 'uvPick', label: '采用方案', type: 'number', min: 1, max: 4, step: 1,
        hint: '展 UV 卡出了几套方案时用哪一套（1 起）。改它卡上的模型就换成那一套，下游接着用它；不重新下单、不扣点',
      },

      {
        key: 'format', label: '格式', type: 'select', default: '', hint: '转格式卡用；留空按「导出到」',
        options: [{ value: '', label: '按导出到' }, ...CONVERT_FORMATS.map((f) => ({ value: f, label: f }))],
      },
      { key: 'pivotBottom', label: '轴心放底部', type: 'bool', hint: '轴心移到底面中心，放进引擎就站在地上' },
      { key: 'height', label: '高度（米）', type: 'number', min: 0, max: 1000, step: 0.01, hint: '模型多高：出来的 GLB 直接缩到这个高度（缩进数据里，根节点照旧是 1），转格式也按它缩。空着按原尺寸；绑过骨的人形空着按 1.8 米' },
      { key: 'textureSize', label: '贴图尺寸', type: 'select', default: '', options: [{ value: '', label: '原样' }, { value: '1024', label: '1K' }, { value: '2048', label: '2K' }, { value: '4096', label: '4K' }], hint: '转格式时把贴图缩到这个尺寸（手游常用 2K）' },
      { key: 'flattenBottom', label: '底面压平', type: 'bool', hint: '转 STL / 3MF 时把底面压平，FDM 打印更好粘床' },
      { key: 'vertexColors', label: '顶点色', type: 'bool', hint: '转 3MF / OBJ / GLTF 时带顶点色（彩色打印用）' },
    ],
    runnable: true,
  },
  script: {
    type: 'script',
    /** 叫「脚本」，不是「剧本」 */
    label: '脚本',
    /** 用户手动使用；结构、提示词、分镜图是三个显式阶段。 */
    hint: '整片的脚本。第一步生成标题、风格、关键元素和结构化分镜行；'
      + '第二步单独合成提示词；第三步确认后生成分镜图。画布 Agent 不会创建或运行这张卡。',
    /**
     * 200 → 240：卡底多了一行运行按钮（`canvas.ts` 的 `scriptFoot`）。
     * 画布上正文那块是 `flex:1`、按钮行是 `flex:none`，高度不补的话被挤掉的是正文
     * 而不是按钮 —— 一张 200 高的卡加完只剩两行字，看着像内容被吞了。
     * 手拉过尺寸的卡认它自己的 `n.h`，不受这儿影响（`sizeOf` 那条 `n.h || spec.size.h`）。
     *
     * 300×240 → **350×350**（2026-08-24）：文本卡 08-23 已经是这个数，
     * 脚本卡当时漏了，于是同一张画布上两张纯文字卡一大一小。
     * 高度这一笔也得跟着够：空态那块（占位图 90 + 16 + 「尝试：」三条 20+8+3×36+2×4 = 136）
     * 合 242，再加卡内标题栏 32 和 scriptFoot 那 40，240 装不下，350 才够。
     *
     * **`resizable` 照旧留着**：这张卡的正文是**整部剧本** ——
     * 几千字塞进一个不能拉大的 350 方框里，等于把它做成一个只能滚动的窄井。
     */
    size: { w: 350, h: 350 },
    resizable: true,
    minSize: { w: 200, h: 100 },
    inputs: IN,
    outputs: OUT,
    params: [
      { key: 'content', label: '脚本正文', type: 'text', multiline: true, default: '' },
      /* 生成器卡那个框：写的就是故事本身 */
      { key: 'prompt', label: '剧情描述', type: 'text', multiline: true, default: '' },
      { key: 'requirements', label: '创作要求', type: 'text', multiline: true, default: '',
        hint: '节奏、改编方向、受众或视觉要求；原始故事会另外保留' },
      { key: 'recognizeAssetsOnly', label: '仅识别元素', type: 'bool', default: false,
        hint: '只更新角色、场景、道具和风格，不改分镜行' },
      /**
       * 这道闸是给钱和已出的画面留的。
       *
       * `applyStoryboard` 覆盖的是**整张表**：新表比旧表短，多出来的旧镜连节点一起收走，
       * 而 `artifacts.shotId` 是 ON DELETE CASCADE —— 那些镜上已经出好的图和视频记录
       * 跟着一起没。几十块钱的东西，不能是「点错一次运行」的后果。
       * 所以片子里已经有分镜时默认拒跑，要覆盖得先在这儿点头。
       */
      { key: 'overwrite', label: '允许覆盖已有分镜', type: 'bool', default: false,
        hint: '这部片已经有分镜表时必须勾上。覆盖会连同多出来的旧镜头和它们已出的画面一起收走' },
      BG,
    ],
    runnable: true,
  },
  storyboard: {
    type: 'storyboard',
    label: '分镜表',
    hint: '整部片的分镜。每一行可以单独连到出图节点。',
    size: { w: 560, h: 320 },
    resizable: false,
    /** 历史只读节点。新写入已禁止创建；这些端口仅供旧项目继续显示。 */
    inputs: [{ id: 'in', label: '出处（存档，不参与生成）' }],
    outputs: [{ id: 'out', label: '全部分镜' }],
    dynamicOutputs: 'rows',
    params: [],
    runnable: false,
  },
  image: {
    type: 'image',
    // 名字是名词不是动词：加节点菜单里这两条就叫「图片」「视频」。
    // type 键不动，动的只是给人看的那个字
    label: '图片',
    hint: '按分镜生成静帧。连进来的图都是参考图，一张不连就是文生图。重抽会留成多个版本。',
    size: { w: 622, h: 350 },
    resizable: false,
    inputs: IN,
    outputs: OUT,
    params: [
      modeField('image'),
      { key: 'model', label: '模型', type: 'select', optionsFrom: 'imageModels' },
      { key: 'aspectRatio', label: '画幅', type: 'select', optionsFrom: 'aspectRatios' },
      /*
       * 清晰度。**这一格是玩法要的** —— 十七条玩法每一条都自己覆盖清晰度
       * （角色脸部三视图默认 2K、720 全景默认 2K、
       * 多机位九宫格4K 锁死 4K，其余默认 4K），而在这之前我们只有影片级的一个
       * `imageQuality`，玩法那份覆盖值落不了地。
       *
       * 档位名（512/1K/2K/4K）是**我们自己的语义档位**（`gateway/params.ts` 的
       * `TIER_LONG_EDGE`），不是网关下发的模型参数 —— 各个模型接受什么尺寸由那一层现翻译。
       *
       * 但**列哪几档得问模型**，这一条 2026-08-13 才改对：原来四档写死在这儿，
       * 而 gemini-3-pro-image 的 `imageSize` 只报 1K/2K/4K，gpt-image-2 有个
       * 0.65 MP 的像素下限（512 那一档换算过去够不着）。选了一个模型给不出的档，
       * 翻译层会静静退到 2K，而页面上还写着 512 —— 又一处「显示≠下单」。
       * 现在清单由 `imageOptions` 按模型 schema 现算，这一格只留 `optionsFrom`。
       */
      {
        key: 'renderQuality', label: '画质', type: 'select',
        default: 'high',
        options: [
          { value: 'low', label: '低画质' },
          { value: 'medium', label: '标准画质' },
          { value: 'high', label: '高画质' },
        ],
        hint: '只有模型目录声明 quality 时显示',
      },
      { key: 'quality', label: '清晰度', type: 'select', optionsFrom: 'imageSizes', oneOf: IMAGE_TIERS, hint: '留空跟随影片设置' },
      {
        key: 'imageCount', label: '生成数量', type: 'select',
        default: '1',
        options: [
          { value: '1', label: '1张' },
          { value: '2', label: '2张' },
          { value: '3', label: '3张' },
          { value: '4', label: '4张' },
          { value: '5', label: '5张' },
          { value: '6', label: '6张' },
          { value: '7', label: '7张' },
          { value: '8', label: '8张' },
          { value: '9', label: '9张' },
          { value: '10', label: '10张' },
          { value: '11', label: '11张' },
          { value: '12', label: '12张' },
          { value: '13', label: '13张' },
          { value: '14', label: '14张' },
          { value: '15', label: '15张' },
        ],
        hint: '组图实际张数由模型决定，不超过所选上限',
      },
      /*
       * 渠道。留空 = 挑最便宜的可用渠道，绝大多数时候就该留空。
       *
       * 这一格存在的理由是**清晰度不是模型的属性，是「模型 + 渠道」的属性**：
       * 同一个 Nano Banana Pro，渠道Y 上请 2K/4K 回来的都是 1376x768（比 1080p 还小，
       * 2 点/张），而更贵的渠道未必这样。价钱页面上标着，让人自己权衡 ——
       * 藏起来的话，「为什么我的 2K 出来只有 1376 宽」就永远是个查不出来的问题。
       */
      { key: 'channel', label: '渠道', type: 'select', optionsFrom: 'imageChannels', hint: '留空自动挑最便宜的' },
      /*
       * 模型专属参数。字段名是稳定的网关协议，是否显示、枚举、默认值和范围全读
       * `/api/node-specs.imageModels[].parameters`，不按 Midjourney 版本写死。
       * 非 MJ/NIJI 模型不会显示；换模型后留在节点里的旧值也不会被生成层送出去。
       */
      { key: 'background', label: '背景', type: 'select', optionsFrom: 'imageParameters', modelParameter: true, hint: '透明背景只支持 PNG/WebP' },
      { key: 'outputFormat', label: '输出格式', type: 'select', optionsFrom: 'imageParameters', modelParameter: true, hint: '按模型实时能力显示' },
      { key: 'outputCompression', label: '压缩质量', type: 'number', min: 0, max: 100, step: 1, modelParameter: true, hint: '仅 JPEG/WebP 显示' },
      { key: 'inputFidelity', label: '编辑保真度', type: 'select', optionsFrom: 'imageParameters', modelParameter: true, hint: '有参考图时显示；同价默认高保真' },
      { key: 'watermark', label: 'AI 水印', type: 'bool', modelParameter: true, hint: '默认关闭' },
      { key: 'speedMode', label: '生成速度', type: 'select', optionsFrom: 'imageParameters', modelParameter: true, hint: '部分渠道专属；留空用模型默认' },
      { key: 'hd', label: '原生高清', type: 'bool', modelParameter: true, hint: '留空用模型默认' },
      { key: 'stylize', label: '风格化', type: 'number', min: 0, max: 1000, step: 10, modelParameter: true, hint: '留空用模型默认' },
      { key: 'chaos', label: '变化度', type: 'number', min: 0, max: 100, step: 1, modelParameter: true, hint: '留空用模型默认' },
      { key: 'seed', label: '随机种子', type: 'number', min: 0, max: 4294967295, step: 1, modelParameter: true, hint: '留空则每次随机' },
      { key: 'style', label: '风格模式', type: 'select', optionsFrom: 'imageParameters', modelParameter: true, hint: '留空用模型默认' },
      { key: 'draft', label: '草图模式', type: 'bool', modelParameter: true, hint: '留空用模型默认' },
      { key: 'referenceMode', label: '参考图用途', type: 'select', optionsFrom: 'imageParameters', modelParameter: true, hint: '部分渠道专属；留空用模型默认' },
      { key: 'webSearch', label: '联网搜索', type: 'bool', modelParameter: true, hint: '只有模型目录声明 webSearch 时显示' },
      PROMPT_MODE,
      { key: 'prompt', label: '提示词', type: 'text', multiline: true, hint: '留空则用自动拼接的结果' },
    ],
    runnable: true,
  },
  video: {
    type: 'video',
    label: '视频',
    hint: '把静帧动起来。不连就是文生视频；连了画面默认全能参考（都当参考图）。要它严格从某张图接着往下走，自己改成图生视频或首尾帧。',
    size: { w: 622, h: 350 },
    resizable: false,
    inputs: IN,
    outputs: OUT,
    params: [
      modeField('video'),
      /*
       * 档位。**卡上没有这一格的入口**（2026-08-14 起）——
       * 用户指着浮层里那排「草稿（便宜）/ 成片 / 跟着影片」说「草稿」「跟着影片」根本不懂。
       * 于是画布那颗删了（canvas.ts 的 openPop 模型分支）。
       *
       * 字段本身一个字都没动，因为**它不是一颗按钮，是整条流水线的口径**：
       * 选哪个产物（artifacts.selectedForNode(id,'video',tier)）、用草稿还是成片的模型
       * （film.draftVideoModel / finalVideoModel）、720p 还是影片分辨率、
       * 分镜表那两列、顶栏「看哪一档」、CLI 的 --tier、跑一次时的 opts.tier 覆盖，
       * 全读这一格。删字段等于把两档模式整个拆掉，那不是用户要的 ——
       * 他要的是卡上别摆一个他不懂的选择器。
       */
      {
        key: 'tier',
        label: '档位',
        type: 'select',
        default: 'draft',
        options: [
          { value: 'draft', label: '草稿（便宜）' },
          { value: 'final', label: '成片' },
        ],
      },
      { key: 'model', label: '模型', type: 'select', optionsFrom: 'videoModels' },
      /*
       * 画幅这一格原来只有出图节点有，生视频节点是直接跟着影片走的。
       * 补上是因为设置胶囊上那个比例线框我们一直在画 ——
       * 画着一个改不了的值，比不画更容易让人以为自己点坏了。
       * 顺序按胶囊念出来的次序排：画幅 · 分辨率 · 时长。
       */
      { key: 'aspectRatio', label: '画幅', type: 'select', optionsFrom: 'aspectRatios' },
      { key: 'resolution', label: '分辨率', type: 'select', optionsFrom: 'resolutions' },
      /*
       * 时长上限 300 而不是 60 —— 「超长视频」那一档要的就是这个数（5 分钟）。
       *
       * 它不是「一单能下 300 秒」：网关那边最长的模型一单也就 8 秒，
       * 五分钟是 37 段 `extend` 接龙再拼起来的（`produceLongVideo`）。
       * 但这一格存的是**整条片子的总长**，卡上那根滑杆也是按总长排刻度的，
       * 校验卡在 60 的话，滑到 296 秒会被服务端 400 顶回来 —— 而那正是这一档的常用值。
       * 单段仍然逃不掉模型自己的档位表，`resolveMotion` 会把它对齐。
       */
      { key: 'durationSeconds', label: '时长（秒）', type: 'number', min: 1, max: 300, step: 1 },
      /*
       * 采样步数。**只有本地部署的模型有这一栏**（MiniMax-H3 报 4–48），
       * 所以取值范围不写死在这儿：前端按选中模型的 `inferenceSteps` 现算 min/max，
       * 模型没有这一栏就整格不画（`optionsFor` 那边判的）。
       * 留空 = 用模型自己的默认（H3 是 20），不是 0。
       */
      { key: 'numInferenceSteps', label: '采样步数', type: 'number', min: 1, max: 200, step: 1, hint: '留空用模型默认；步数越高越慢' },
      {
        key: 'seed', label: '随机种子', type: 'number', step: 1, modelParameter: true,
        hint: '只有模型目录声明 seed 时显示；留空则每次随机',
      },
      /*
       * 生成音频（`enableSound`）。
       *
       * 补它是因为在这之前**画布上的视频卡永远是静音的**：这一栏原来不存在，
       * 服务端只从「这一镜有没有台词」推（run.ts 的 `wantAudio`），
       * 而那段代码只在「节点绑了分镜」那一支里跑 —— 手写提示词的、
       * 靠上游文本卡的、纯画布玩法的，一律推成 false。生产库里的账是干净的对照：
       * 绑了分镜的单子 79 次送过 `generateAudio:true`，
       * **不绑分镜的 440 单一次都没有**，全是显式的 false。
       *
       * 三档而不是两档（开/关），多出来的「自动」保留原来的不表态语义：
       * 这一栏不送，走模型自己的 `defaults.generateAudio`。
       * 所有视频模型默认 on，只有用户明确要静音才写 off。
       * 模型不接受音频开关时由网关能力适配，不发送不支持的字段。
       * 「没表态」和「要静音」仍然分得开，理由同画幅的自动档。
       */
      {
        key: 'enableSound',
        label: '生成音频',
        type: 'select',
        default: 'on',
        hint: '所有视频模型默认开。只有明确要静音才关；实际音频能力以模型为准',
        options: [
          { value: 'auto', label: '自动' },
          { value: 'on', label: '开' },
          { value: 'off', label: '关' },
        ],
      },
      {
        key: 'negativePrompt', label: '负面提示词', type: 'text', multiline: true, modelParameter: true,
        hint: '只有模型目录声明 negativePrompt 时显示',
      },
      {
        key: 'webSearch', label: '联网搜索', type: 'bool', modelParameter: true,
        hint: '只有模型目录声明 webSearch 时显示',
      },
      {
        key: 'autoDuration', label: '智能时长', type: 'bool', modelParameter: true,
        hint: '让模型按内容决定时长；只有模型目录声明 autoDuration 时显示',
      },
      PROMPT_MODE,
      { key: 'prompt', label: '运动提示词', type: 'text', multiline: true, hint: '留空则用自动拼接的结果' },
      CAMERA_PRESETS,
      ...SEG_FIELDS,
    ],
    runnable: true,
  },
  'video-clip': {
    type: 'video-clip',
    label: '成片',
    hint: '把上游视频拼成一条。只连边 = 按顺序接；写时间线 = 精剪。',
    size: { w: 360, h: 260 },
    /** 这一轮它进了 PIC_TYPES（尺寸按比例现算），所以手拉那份值没人认 —— 只能 false */
    resizable: false,
    // 口不挑东西了（见文件头），但 runClip 拼的仍然只有视频轨 ——
    // 连进来的图和文本会被它跳过，不是报错。
    inputs: IN,
    outputs: OUT,
    params: [
      { key: 'cutExportFormat', label: '导出格式', type: 'select', default: 'MP4', options: [{value:'MP4',label:'MP4'},{value:'WEBM',label:'WEBM'}] },
      { key: 'smartCut', label: '智能剪辑', type: 'bool', default: false },
      { key: 'prompt', label: '剪辑要求', type: 'text', multiline: true },
      { key: 'cutMode', label: '剪辑模式', type: 'select', default: 'default', options: [
        { value: 'default', label: '默认模式' },
        { value: 'explainerVideo', label: '讲解视频' },
        { value: 'batchAd', label: '批量广告' },
        { value: 'talkingHeadVideo', label: '口播视频' },
        { value: 'smartMixCut', label: '素材混剪' },
      ] },
      { key: 'aspectRatio', label: '画面比例', type: 'select', default: '16:9', options: ['21:9','16:9','9:16','1:1','4:3','3:4'].map(value => ({value,label:value})) },
      { key: 'resolution', label: '分辨率', type: 'select', default: '720P', options: ['480P','720P','1080P'].map(value => ({value,label:value})) },
      { key: 'duration', label: '目标时长（秒）', type: 'number', default: 30, min: 0, max: 300 },
      /*
       * 跟视频节点那格 tier 是同一件东西、同一个结论（见上面那段长注释）：
       * **卡上没有入口**，字段留着。两处过滤在 canvas.ts 的 setKeys 和 openPop 通用分支，
       * 都是 `k !== 'tier'` —— 也就是说这是 video-clip 声明的**唯一**参数，
       * 过滤完 setKeys 为空，成片卡底行那颗「设置」胶囊根本不出。
       *
       * 删不掉的原因是 validateParams 按 spec.params 白名单收参数：
       * 拿掉声明，graph.ts 建节点时写的 `params:{tier:'draft'}` 当场被拒
       * （「成片节点没有参数 tier」），CLI / 接口也再没法改档。
       * 而 clipOut 选产物、run.ts 的 clipFile、assemble.ts 拼哪一档，读的都是它。
       *
       * 同一轮把 clipBody 那颗起手按钮的名字也去掉了档位（原来念「拼草稿」）——
       * 卡上改不动，名字就不该跟着一个改不动的值变。
       */
      {
        key: 'tier',
        label: '用哪一档素材',
        type: 'select',
        default: 'draft',
        options: [
          { value: 'draft', label: '草稿' },
          { value: 'final', label: '成片' },
        ],
      },
    ],
    runnable: true,
  },
  breakdown: {
    type: 'breakdown',
    label: '逐帧拉片',
    hint: '把一段视频拆成风格、运镜、音频三份。连一段视频进来，勾维度，跑出分镜帧 / 运镜参考切片 / 音轨。'
      + '帧是每个镜头一张，切片是**挑出来的几段**（不是每镜一段），音轨一条。',
    /**
     * 320 宽是死的，**351 高是假的** —— 卡的真高按源片宽高比现算
     * （`224 + clamp(120, 294×比例, 320)`，
     * 16:9 的片子正好 350.78）。这里的 351 只给两个**拿不到源片比例的地方**兜底：
     * 服务端排版和找空位，跟 image / video 那三种的 622×350 是同一个道理。
     */
    size: { w: 320, h: 351 },
    resizable: false,
    inputs: IN,
    outputs: OUT,
    /**
     * 三个维度，拆成三个 bool 进 params 而不是存一个数组 ——
     * 数组进不了这套 schema 校验（`ParamField` 没有多选类型），而这三个开关
     * 是**会被 HTTP 直接改**的东西，不校验就等于开着口子。
     *
     * **默认三个全关**。
     */
    params: [
      { key: 'storyboard', label: '分镜', type: 'bool', default: false, hint: '每个镜头抽一张代表帧，按叙事段落分组' },
      { key: 'cameraMoves', label: '动态', type: 'bool', default: false, hint: '挑 5–8 段值得看运镜的切成真片段，每段 4–10 秒' },
      { key: 'musicRef', label: '音乐', type: 'bool', default: false, hint: '抽音轨，挑出最带劲的 10 秒' },
    ],
    runnable: true,
  },
  /*
   * 这儿原来是 `custom`（便签）。2026-08-16 删掉，线上 391 个节点里它占 0 个、0 条边。
   *
   * 它是画布刚起步、还没有文本节点的时候补的一个「写给自己看的」类型。
   * 文本节点加进来之后两件事重了 —— 文本节点还带富文本条和九色底，
   * 便签只剩四色 class 一个差别。留着的成本不是那 26 行，是它出现在
   * ＋菜单、`list_node_types`（Agent 原样读 NODE_SPECS）、审片页分栏三个地方。
   *
   * 删的时候一起摘的：canvas.ts 的 4 条 .t-custom 配色、n-h 那条合并选择器、
   * 文本体那一支、c-<色> 的 class、＋菜单第三组；board.ts 的 BD_TXT；types.ts 的联合类型。
   * 那颗卷角图标留着改叫 `style`，现在是「风格库」那一行的脸。
   */
  group: {
    type: 'group',
    label: '分组',
    hint: '框住一批节点一起挪。删掉框不会删里面的节点。',
    size: { w: 520, h: 360 },
    resizable: true,
    inputs: [],
    outputs: [],
    params: [
      {
        key: 'color',
        label: '颜色',
        type: 'select',
        default: 'slate',
        options: [
          { value: 'slate', label: '灰' },
          { value: 'blue', label: '蓝' },
          { value: 'purple', label: '紫' },
          { value: 'amber', label: '琥珀' },
        ],
      },
    ],
    runnable: false,
  },
}

export const NODE_TYPES = Object.keys(NODE_SPECS) as NodeType[]

export const isNodeType = (v: unknown): v is NodeType =>
  typeof v === 'string' && Object.hasOwn(NODE_SPECS, v)

/** 建节点时的参数默认值。只填有 default 的，其余留空由执行时回落到影片设置 */
export function defaultParams(type: NodeType): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const f of NODE_SPECS[type].params) {
    if ('default' in f && f.default !== undefined) out[f.key] = f.default
  }
  if (channelOf('generation') === 'popxtv') {
    if (type === 'video') out.enableSound = 'auto'
    if (type === 'audio') for (const key of ['voiceId', 'speed', 'pitch', 'vol', 'emotion']) delete out[key]
  }
  return out
}

/**
 * 参数校验（`--set` 那一半）。
 *
 * 认不出的键直接报错而不是悄悄丢掉 —— 打错一个字母就静默失效，
 * 是那种要查半小时的 bug。写自由字段请用 data（`-u/--update`），那边不校验。
 *
 * 模型这类 `optionsFrom` 的选项不在这里对清单：可用模型是网关说了算的，
 * 本地存一份枚举迟早过期。填错了网关会拒，错误信息比我们编的准。
 */
export function validateParams(
  type: NodeType,
  patch: Record<string, unknown>,
): { ok: true; value: Record<string, unknown> } | { ok: false; error: string } {
  const spec = NODE_SPECS[type]
  const out: Record<string, unknown> = {}
  for (const [k, raw] of Object.entries(patch)) {
    const f = spec.params.find((p) => p.key === k)
    if (!f) {
      const known = spec.params.map((p) => p.key).join(' / ') || '（这个类型没有参数）'
      return { ok: false, error: `${spec.label}节点没有参数 ${k}。可用：${known}` }
    }
    // null 表示清空，回落到影片设置
    if (raw === null || raw === '') {
      out[k] = null
      continue
    }
    if (f.type === 'number') {
      const n = Number(raw)
      if (!Number.isFinite(n)) return { ok: false, error: `${f.label}要填数字` }
      if (f.min !== undefined && n < f.min) return { ok: false, error: `${f.label}不能小于 ${f.min}` }
      if (f.max !== undefined && n > f.max) return { ok: false, error: `${f.label}不能大于 ${f.max}` }
      out[k] = n
    } else if (f.type === 'bool') {
      out[k] = raw === true || raw === 'true' || raw === 1
    } else if (f.type === 'list') {
      if (!Array.isArray(raw)) return { ok: false, error: `${f.label}要给一个数组` }
      if (raw.length > f.max) return { ok: false, error: `${f.label}最多 ${f.max} 条` }
      // 逐项只留声明过的那几个键、一律当字符串收。
      // 原样存进去的话，`params` 就成了一个谁都能塞任意 JSON 的柜子 ——
      // 而它是会原封不动发回页面的，那就是一条存储型 XSS 的路。长度也顶死：
      // 一句运镜六十来个字符，600 是留足了的上限，不是估的下限
      out[k] = raw.map((it) => {
        const src = (it ?? {}) as Record<string, unknown>
        const one: Record<string, string> = {}
        for (const key of f.fields) one[key] = String(src[key] ?? '').slice(0, 600)
        return one
      })
    } else if (f.type === 'select') {
      const v = String(raw)
      if (f.options) {
        const opt = f.options.find((o) => o.value === v)
        if (!opt) {
          return { ok: false, error: `${f.label}只能是 ${f.options.map((o) => o.value).join(' / ')}` }
        }
        if (opt.disabled) {
          return { ok: false, error: `${f.label}的「${opt.label}」当前不可用` }
        }
      }
      /* 这个模型给不给得出这一档，要问实时清单（画布上那条黄字警告在做这件事）；
         这儿只拦「根本不是这一栏的词」—— 比如把画质的 high 写进清晰度。 */
      if (f.oneOf && !f.oneOf.includes(v)) {
        return { ok: false, error: `${f.label}只能是 ${f.oneOf.join(' / ')}（实际支持哪几档看所选模型）` }
      }
      out[k] = v
    } else {
      out[k] = String(raw)
    }
  }
  return { ok: true, value: out }
}
