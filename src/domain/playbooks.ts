import { randomUUID } from 'node:crypto'
import { assets, nodes, shots } from '../db/index.ts'
import { imageOptions } from '../gateway/params.ts'
import { refusedImageRatios } from './refusals.ts'
import { modelPrefs } from '../db/index.ts'
import { discover } from '../gateway/client.ts'
import { applyOps, type GraphOp } from './graph.ts'
import { NODE_SPECS } from './nodeTypes.ts'
import { outputFile } from './run.ts'
import type { GraphNode } from './types.ts'

/**
 * 玩法 —— 「选中一张图 → 挑个玩法 → 旁边长出一个新节点」。
 *
 * 下面每一条的 scene / label / explain / 入参要求 / 清晰度 / 画质 / 比例 / showIn
 * 是一份固定配置，不是随手分的。
 *
 * `multi_camera_grid_9` 和 `multi_camera_grid_9_4k` 不是同一条的两档分辨率，
 * 是两条独立的玩法：后者清晰度只有 4K、没有画质项、而且 `showIn` 只有 `agent_slash`。
 * `product_turnaround_3view` 也只有 `showIn: ["agent_slash"]`，斜杠菜单里看不见它。
 *
 * 这件事本身**不需要任何新的网关能力** ——
 * 玩法 = 一段预置提示词 + 一张源图，剩下的还是一次普通的出图。
 * 所以下面 `prompt` 那一栏能改、能加。
 *
 * 执行后**新建一个节点**放在源节点旁边，
 * 源图一个字节都不动 —— 玩法是「照着这张图再画一张」，不是「把这张图改掉」。
 *
 * 四条写模板的规矩，每一个都守着：
 *
 *   1. **一张图里的多格，不是多张图。** PopX 网关没有 `n` 参数，一次调用只回一张，
 *      所以「三视图」必须写成「一张图里横向排三格」。写成「生成三张」只会得到一张里挑一个视角。
 *   2. **先锚人/物/景，再说排版。** 「以参考图中的…为唯一依据」必须在第一句。
 *      反过来先写排版，模型会照着排版重新想象一个角色 —— 那就跟连续性这件事对着干了。
 *   3. **背景、光线、比例写死。** 设定图的价值全在「同一套条件下的对照」，
 *      每格换个背景就变成几张不相干的图，拿去当参考反而引入漂移。
 *   4. **明说不要文字。** 模型很爱在设定稿和分镜格上加标注、镜号、尺寸线，那些字它写不对，
 *      而这张图接下来是要当参考图用的，一串乱码会被下一镜学过去。
 */

/**
 * 菜单分组：名字、顺序、以及每组装哪几条。
 *
 * 顺序在这里就定死，面板不再自己排 —— 面板按高度折列，
 * 换个顺序整块面板的形状就变了，那不该是渲染时的偶然结果。
 */
export type PlaybookGroup = '分镜叙事' | '质感调节' | '空间与机位' | '设定图'

/** 面板上从上到下的组序 */
export const PLAYBOOK_GROUPS: PlaybookGroup[] = ['分镜叙事', '质感调节', '空间与机位', '设定图']

/** 每组的 category key */
export const PLAYBOOK_GROUP_KEYS: Record<PlaybookGroup, string> = {
  分镜叙事: 'storyboard',
  质感调节: 'textureTune',
  空间与机位: 'space',
  设定图: 'design',
}

/**
 * 入参要求 —— 这是玩法输入框的**真正规则**，对齐每条 preset 的 `inputRequirement`。
 *
 * 上一版是我拍脑袋分的「必填 / 选填 / 没有输入框」，其中 9 条连输入框都没给。
 * 真实规则只有三种：
 *
 *   - `prompt`          必须填文字，不看有没有图（两条故事板）
 *   - `prompt_or_image` 文字和参考图至少给一样（10 条）
 *   - `image`           必须有图，文字可留空（5 条）
 *
 * 十七条**每一条都有输入框**。「点击生成，直接…」那个句式说明默认走法是不填字直接点，
 * 但框在那儿，是给想补一句的人用的。
 */
export type PlaybookInputRequirement = 'prompt' | 'prompt_or_image' | 'image'

/**
 * 这条玩法在哪儿露脸（`showIn`）。四个值，`all` 展开成全部四个。
 *
 *   - `editor_slash`     提示词框里打 `/` 弹出的菜单
 *   - `editor_preset`    生成器卡上的预设入口（我们还没做这个入口）
 *   - `toolbar_dropdown` 图片节点动词条上的下拉
 *   - `agent_slash`      只有 Agent 能调，界面上看不见
 */
export type PlaybookSurface = 'editor_slash' | 'editor_preset' | 'toolbar_dropdown' | 'agent_slash'

const ALL_SURFACES: PlaybookSurface[] = ['editor_slash', 'editor_preset', 'toolbar_dropdown', 'agent_slash']

/**
 * 一组互斥选项 + 默认值。
 */
export interface PlaybookChoice {
  options: string[]
  default: string
}

/**
 * 这个玩法适合挂在什么图上。四种资产 kind，加上镜头静帧。
 *
 * 有这一栏，是因为选中一个节点时那条悬浮条只放得下三四个 —— 十七个平铺等于没挑。
 * 判断写在这里而不是画布里：**这是「哪个玩法配哪种图」的领域知识，不是页面布局**，
 * 而且用户的 AI 也要用它来决定该主动推荐哪一个（`/api/playbooks` 会带出去）。
 * 写死在前端就等于只有网页能用。
 */
export type PlaybookSuit = 'character' | 'prop' | 'location' | 'style' | 'shot'

/** 一个玩法。`prompt` 是完整的手写提示词，执行时原样送出去（`promptMode: 'manual'`）。 */
export interface Playbook {
  id: string
  /** scene 标识。不参与任何逻辑 */
  scene: string
  label: string
  /** 不在四个分类里的（只有 Agent 能调）是 null */
  group: PlaybookGroup | null
  /**
   * 面板条目里那一行小字（hover 才淡入）= `explain`。
   * **一行，放不下就截** —— 条目高 52 是死的，标题 18 + 描述 16 正好填满。
   */
  blurb: string
  /** 长的那句：这个玩法什么时候用、换来什么。CLI、`/api/playbooks`、详情弹窗读它 */
  hint: string
  /** 提示词框里那句灰字（不限长） */
  placeholder: string
  /** 文字和图各是必须还是可选 */
  inputRequirement: PlaybookInputRequirement
  /** 清晰度（1K/2K/4K）。每条自己覆盖，不是模型默认值。人像质感那条没有 */
  resolution?: PlaybookChoice
  /**
   * 画质（标准/高）。**我们这边是死数据，只随 `/api/playbooks` 带出去。**
   * 原因写在 `gateway/params.ts`：质量类参数在网关那边是平价的，
   * `imageParams` 每次都顶到最强档，所以这儿摆一个「标准/高」的选择器等于摆个假开关。
   */
  quality?: PlaybookChoice
  /** 比例。十七条全是**单值**，也就是玩法把画幅锁死了 */
  ratio?: PlaybookChoice
  /**
   * 这条玩法认哪几个出图模型，`default` 是首选，落不进 `options` 就取 `options[0]`。
   *
   * **这不是「写死模型」**（CLAUDE.md「花钱这件事」）—— 是一份**偏好序**，
   * 落地那一刻拿 `/api/models` 的实际清单过一遍（`resolvePlaybookModel`），
   * 一个都不在就整个不写 `model`、回落影片默认值。启用了哪些模型仍然是网关说了算。
   *
   * 为什么非有不可：用户 2026-08-31 那张九宫格出来完全是两回事，根因是它跑在 `gpt-image-2` 上 ——
   * 玩法自己没带模型偏好。
   */
  models: PlaybookChoice
  /** 这条玩法在哪几个位置露脸 */
  showIn: PlaybookSurface[]
  /** 菜单里挂 NEW 角标 */
  isNew?: boolean
  /** 新节点的名字后缀，画布上一眼能看出它是谁的玩法产物 */
  suffix: string
  prompt: string
  /**
   * 一张参考图都没接的时候用这一版。
   *
   * 为什么非要两版：十七段 `prompt` 每一段的第一句都是「以参考图中的…为唯一依据」。
   * `prompt` / `prompt_or_image` 那 12 条允许纯文生，
   * 放开之后，没图时那句话就指向空气 ——
   * 模型收到「以参考图为唯一依据」而附件是空的，出来的是一张跑偏的图，钱照扣。
   * 所以放开闸和写这一版是**同一件事**的两半，缺一半比不做更坏。
   *
   * `image` 那 5 条不需要（没图它们本来就该被拦住），所以这一栏是可选的。
   * 换哪一版是在**跑那一刻**决定的，不在挑玩法那一刻 —— 理由见 `src/domain/run.ts` 的 runImage。
   */
  promptNoRef?: string
}

/** 追加说明拼在模板后面时的抬头。集中在这儿，十七条不用各写一遍 */
const BRIEF_HEAD = '本次要表现的内容：'

/** 1K/2K/4K，默认 4K —— 十七条里十一条是这个，抽出来省得抄十一遍 */
const RES_4K: PlaybookChoice = { options: ['1K', '2K', '4K'], default: '4K' }
/** 标准/高，默认高 —— 除了 720 全景（只有标准）和两条没有 model 段的，其余都是这个 */
const QUAL_HIGH: PlaybookChoice = { options: ['medium', 'high'], default: 'high' }
/** 十七条的比例全是单值。除了 720 全景（2:1）都是 16:9 */
const R169: PlaybookChoice = { options: ['16:9'], default: '16:9' }

/*
 * 三个模型 id 只在这儿出现一次，别的地方一律引这三个常量 ——
 * 网关哪天换名字，改这三行就够，不用去十七条里找。
 */
const M_PRO = 'gemini-3-pro-image'
const M_IMG2 = 'gpt-image-2'
const M_FLASH = 'gemini-3.1-flash-image'
const M_IMG25 = 'gpt-image-2.5-flare'
const M_IMG25_ALT = 'gpt-image-2.5-sunburst'
/** 图片工具栏统一回退顺序：GPT Image 2.5 → Nano Banana Pro → GPT Image 2。 */
const MODELS_ALL: PlaybookChoice = { options: [M_IMG25, M_IMG25_ALT, M_PRO, M_IMG2], default: M_IMG25 }
const MODELS_TOOLBAR_FALLBACK = MODELS_ALL
/** 只认 image2 那一个 —— 两块故事板 */
const MODELS_IMG2: PlaybookChoice = { options: [M_IMG2], default: M_IMG2 }
/** 全景也采用同一回退策略，运行时仍按网关实际能力筛选。 */
const MODELS_NO_PRO: PlaybookChoice = { options: [M_IMG25, M_IMG25_ALT, M_IMG2], default: M_IMG25 }

/**
 * 九宫格那两条（普通 / 4K）用的是同一段提示词，只有清晰度不同。
 *
 * **这十七段里一个 Markdown 记号都不许有。** 它们是 `promptMode: 'manual'` 原样送出去的，
 * 收件人是出图模型不是聊天窗 —— 2026-08-31 从用户那张 9宫格 卡里读出来的是
 * 「九格拍的是 **同一个瞬间**」，星号连着送进了 gpt-image-2。星号在出图提示词里
 * 要么是噪声、要么被当成字面要求，两种都不是我们想要的，而屏幕上完全看不出来
 * （提示词框把它渲染成粗体，看着正是「重点标出来了」）。
 * 十七段扫过一遍，只有这一段中过招，已改。
 */
const GRID_9_PROMPT = [
  '以参考图中的角色与场景为唯一依据，保持人物外貌、服装、场景结构、光线方向与色温完全一致。',
  '在一张图里排成 3 行 3 列共 9 格，九格拍的是同一个瞬间，只有机位不同：',
  '依次为大远景、全景、中景、中近景、近景、特写、过肩镜头、俯视镜头、仰视镜头。',
  '九格的时间点完全相同 —— 人物的姿势、表情、道具位置在每一格里都一样，只是从不同距离和角度看。',
  '统一的电影感写实风格，同一光线，同一色调。',
  '画面中不出现任何文字、机位名称、水印或格线编号。',
].join('\n')

export const PLAYBOOKS: Playbook[] = [
  // ------------------------------------------------------------ 分镜叙事 storyboard
  {
    id: 'storyboard-blocking',
    scene: 'storyboard_canvas_skill_new',
    label: '调度故事板',
    group: '分镜叙事',
    blurb: '带走位箭头的调度草图',
    hint: '带运动轨迹箭头的调度草图，六格。人往哪走、镜头往哪推，一张图说清 —— 开拍前对调度用这个。',
    placeholder: '写一段 10~15 秒能演完的小戏，可以加上角色、场景、道具、动作、走位、对白或参考图，会整理成 4~6 格中文手绘调度分镜',
    inputRequirement: 'prompt',
    // 这条的清晰度只给 2K / 4K，没有 1K —— 六格草图 1K 下箭头就糊了
    resolution: { options: ['2K', '4K'], default: '4K' },
    quality: QUAL_HIGH,
    ratio: R169,
    showIn: ['editor_slash', 'editor_preset'],
    models: MODELS_IMG2,
    isNew: true,
    suffix: '调度板',
    prompt: [
      '以参考图中的角色与场景为唯一依据，保持人物外貌、服装、场景结构与光线完全一致。',
      '在一张图里排成 2 行 3 列共 6 格的调度故事板，按时间先后从左到右、从上到下。',
      '每一格是同一场戏的一个调度阶段：画出人物在场景中的位置与朝向，并用清晰的白色箭头标出这一格里人物的移动方向，用另一种颜色的箭头标出镜头的运动方向。',
      '统一用单色调的草图风格（灰度线稿加淡淡的明暗块），不追求成片质感，重点是位置关系和运动方向看得懂。',
      '各格的场景视角保持连贯，不要跳到不相干的空间。',
      '画面中不出现任何文字、镜号、水印或说明标注，箭头之外没有别的符号。',
    ].join('\n'),
  },
  {
    id: 'storyboard-beats',
    scene: 'storyboard_canvas_skill',
    label: '故事板',
    group: '分镜叙事',
    blurb: '一段剧情的连续分镜',
    hint: '一段完整剧情的六格连续分镜，成片质感。比调度板好看，用来给人看「这段戏长什么样」。',
    placeholder: '写一段 10~15 秒能演完的小戏，会整理成 4~8 格连续分镜，太长会自动挑出关键情节。附上角色三视图、美术设定图，再把要求写清楚，效果更好。',
    inputRequirement: 'prompt',
    resolution: { options: ['2K', '4K'], default: '4K' },
    quality: QUAL_HIGH,
    ratio: R169,
    showIn: ['editor_slash', 'editor_preset'],
    models: MODELS_IMG2,
    isNew: true,
    suffix: '故事板',
    prompt: [
      '以参考图中的角色与场景为唯一依据，保持人物五官、发型、服装、配饰、场景结构与光线色温完全一致。',
      '在一张图里排成 2 行 3 列共 6 格的连续分镜，按时间先后从左到右、从上到下，讲完一段完整的戏。',
      '六格之间刻意变化景别与机位：不要连着三格用同一个景别，至少包含一个特写、一个中景、一个全景。',
      '所有格共用同一时间、同一光线方向与同一色调，看得出是同一场戏的连续片段。',
      '电影感的写实风格，浅景深，画面干净。',
      '画面中不出现任何文字、镜号、字幕、水印或分镜格编号。',
    ].join('\n'),
  },
  {
    id: 'storyboard-grid-25',
    scene: 'continuous_storyboard_grid_25',
    label: '25宫格连贯分镜',
    group: '分镜叙事',
    blurb: '25 格连续分镜长图',
    hint: '5×5 共 25 格的长分镜。一整场戏从头到尾铺在一张图上，用来看节奏和信息密度。',
    placeholder: '直接点生成，就从这张图往下推演 25 格剧情；也可只写文字或另给参考图。',
    inputRequirement: 'prompt_or_image',
    resolution: RES_4K,
    quality: QUAL_HIGH,
    ratio: R169,
    showIn: ALL_SURFACES,
    models: MODELS_ALL,
    suffix: '25宫格',
    prompt: [
      '以参考图中的角色与场景为唯一依据，保持人物五官、发型、服装、配饰、场景结构与光线色温完全一致。',
      '在一张图里排成 5 行 5 列共 25 格的连贯分镜，按时间先后从左到右、从上到下，讲完一整场戏。',
      '相邻格之间的时间跨度均匀，动作连得上；景别有节奏地变化，不要连续多格重复同一景别。',
      '所有格共用同一场景、同一光线方向与同一色调，看得出是同一场戏。',
      '每格画面简洁，主体清晰 —— 格子小，塞太多东西就什么都看不清。',
      '电影感的写实风格。画面中不出现任何文字、镜号、字幕、水印或格线编号。',
    ].join('\n'),
  },
  {
    id: 'story-beat-4',
    scene: 'story_beat_grid_4',
    label: '剧情推演四宫格',
    group: '分镜叙事',
    blurb: '往下推演四格剧情',
    hint: '从这一张图往下推四步，看故事能怎么走。想不出下一镜拍什么的时候用它。',
    placeholder: '直接点生成，就从这张图往下推演 4 格剧情；也可只写文字或另给参考图。',
    inputRequirement: 'prompt_or_image',
    resolution: RES_4K,
    quality: QUAL_HIGH,
    ratio: R169,
    showIn: ALL_SURFACES,
    models: MODELS_ALL,
    suffix: '四格推演',
    prompt: [
      '以参考图为这段戏的第一个画面，保持人物外貌、服装、场景结构与光线完全一致。',
      '在一张图里排成 2 行 2 列共 4 格，按时间先后从左到右、从上到下，推演接下来最合理的四个剧情节拍。',
      '四格之间要有真正的情节推进 —— 人物的动作、情绪或所处位置必须变化，不能是同一个姿势的四个角度。',
      '所有格共用同一场景、同一光线方向与同一色调。',
      '电影感的写实风格，浅景深。',
      '画面中不出现任何文字、镜号、字幕或水印。',
    ].join('\n'),
  },
  {
    id: 'frame-forward',
    scene: 'frame_prediction_plus_3s',
    label: '画面推演 - 3秒后',
    group: '分镜叙事',
    blurb: '这一帧三秒之后',
    hint: '这一帧往后三秒会变成什么样。转视频之前用它探一下动作方向，比直接买一段视频便宜得多。',
    placeholder: '按物理常理，推出 3 秒后会发生什么。',
    inputRequirement: 'image',
    resolution: RES_4K,
    quality: QUAL_HIGH,
    ratio: R169,
    showIn: ALL_SURFACES,
    models: MODELS_ALL,
    suffix: '+3秒',
    prompt: [
      '以参考图为起始画面，画出这一刻之后大约 3 秒的那一帧。',
      '人物外貌、服装、场景结构、光线方向与色调保持完全一致 —— 这是同一个镜头里的后一帧，不是另一场戏。',
      '只让画面里正在发生的动作自然向前推进：人物的姿势、重心、视线、手上的动作，以及场景中运动物体的位置，都往前走 3 秒该走到的地方。',
      '机位可以有极轻微的变化（相当于手持的自然晃动），但不换机位、不换景别。',
      '与参考图完全相同的摄影质感与色调。',
      '画面中不出现任何文字、时间码或水印。',
    ].join('\n'),
  },
  {
    id: 'frame-back',
    scene: 'frame_prediction_minus_5s',
    label: '画面推演 - 5秒前',
    group: '分镜叙事',
    blurb: '这一帧五秒之前',
    hint: '这一帧的五秒之前长什么样。用来补前置镜头 —— 有了结果画面，反推一个进场镜头。',
    placeholder: '按物理常理，倒推 5 秒前是怎么开始的。',
    inputRequirement: 'image',
    resolution: RES_4K,
    quality: QUAL_HIGH,
    ratio: R169,
    showIn: ALL_SURFACES,
    models: MODELS_ALL,
    suffix: '-5秒',
    prompt: [
      '以参考图为结果画面，画出这一刻之前大约 5 秒的那一帧。',
      '人物外貌、服装、场景结构、光线方向与色调保持完全一致 —— 这是同一个镜头里的前一帧，不是另一场戏。',
      '把画面里正在发生的动作往回倒推：人物回到 5 秒前所处的位置与姿势，手上的动作退回未完成的状态，场景中被改变过的物体回到原样。',
      '机位可以有极轻微的变化（相当于手持的自然晃动），但不换机位、不换景别。',
      '与参考图完全相同的摄影质感与色调。',
      '画面中不出现任何文字、时间码或水印。',
    ].join('\n'),
  },

  // ------------------------------------------------------------ 质感调节 textureTune
  {
    id: 'portrait-texture',
    scene: 'portrait_texture_adjustment',
    label: '人像质感调节',
    group: '质感调节',
    blurb: '去 AI 感，补人物质感和光影',
    hint: '降 AI 感：皮肤毛孔、碎发、布料纹理补回来，塑料光泽去掉。构图和长相一点不动。五组强度自己调。',
    placeholder: '给一张图或写几句，挑好质感强度，人物会更自然、更像真拍的',
    inputRequirement: 'prompt_or_image',
    // 十七条里**唯一**没有 model 段的：它不覆盖清晰度/画质/比例，
    // 换成了下面 PORTRAIT_OPTIONS 那五组三档 + 一张情绪表
    showIn: ['editor_slash', 'editor_preset'],
    models: MODELS_ALL,
    isNew: true,
    suffix: '质感版',
    prompt: [
      '重绘参考图，构图、人物姿势、五官长相、服装、背景、光线方向全部保持完全一致 —— 这是同一张照片的质感修复，不是重新创作。',
      '只提升皮肤与材质的真实感：补回皮肤毛孔与细微纹理、面部绒毛与额角碎发、嘴唇的自然干湿变化、布料的织物纹理与自然褶皱。',
      '去掉过度磨皮造成的塑料光泽与蜡质感，去掉不自然的均匀高光，去掉边缘的锐化光晕。',
      '保留原有的明暗关系与色调，只让高光到阴影的过渡更柔和连续。',
      '真实摄影质感，中长焦人像镜头，自然的浅景深。',
      '画面中不出现任何文字、水印或修图标注。',
    ].join('\n'),
  },
  {
    id: 'cinematic-lighting',
    scene: 'cinematic_lighting_correction',
    label: '电影级光影校正',
    group: '质感调节',
    blurb: '把光打出电影感',
    hint: '把平光的图调成有光位、有层次的电影画面。人和场景不变，只动光。',
    placeholder: '直接点生成，就把这张图校成电影光，景别和视角一并调；可加文字或参考图。',
    inputRequirement: 'image',
    resolution: RES_4K,
    quality: QUAL_HIGH,
    ratio: R169,
    showIn: ALL_SURFACES,
    models: MODELS_TOOLBAR_FALLBACK,
    suffix: '光影版',
    prompt: [
      '重绘参考图，构图、人物姿势、五官长相、服装、场景陈设全部保持完全一致 —— 只重做光线，不改内容。',
      '按电影布光重新打光：确立一个明确的主光方向并让它在人物面部形成清晰的明暗交界，补一盏低强度的辅光收住暗部，加一道轮廓光把主体从背景里剥出来。',
      '提升明暗层次：暗部保留细节不死黑，高光不过曝，中间调过渡连续。',
      '统一色温：冷暖对冲的电影调色，光源的颜色要说得通（窗外是冷调，室内灯是暖调）。',
      '加入轻微的胶片颗粒与自然的镜头暗角。真实摄影质感，浅景深。',
      '画面中不出现任何文字、水印或调色标注。',
    ].join('\n'),
  },

  // ------------------------------------------------------------ 空间与机位 space
  {
    id: 'multiple-angles',
    scene: 'multiple_angles',
    label: '多角度',
    group: '空间与机位',
    blurb: '指定机位出一张角度图',
    hint: '调整水平环绕、垂直俯仰和缩放，生成当前主体的指定机位。',
    placeholder: '先选机位，再生成',
    inputRequirement: 'image',
    resolution: { options: ['1K'], default: '1K' },
    quality: { options: ['medium'], default: 'medium' },
    ratio: R169,
    showIn: ['editor_slash', 'editor_preset'],
    models: { options: [M_IMG25, M_IMG25_ALT, M_PRO, M_IMG2], default: M_IMG25 },
    suffix: '多角度',
    prompt: [
      '保持参考图主体的身份、外观、服装、材质与光线完全一致，按指定机位生成一张角度图。',
      '如果画面出现鞋履或其他产品细节，必须保持鞋面纹理、鞋头轮廓、鞋底厚度与纹路、鞋带/扣件、标志、颜色和材质完全一致，不得换款、简化、重设计或改变遮挡关系。',
      '只改变相机机位、水平环绕、垂直俯仰与景别，其他内容不变。',
    ].join('\n'),
  },
  {
    id: 'panorama-720',
    scene: '720_panoramic',
    label: '720全景',
    group: '空间与机位',
    blurb: '场景摊成全景图',
    hint: '把这个场景摊成一张 2:1 的全景图，前后左右一次看全。定场之前用它把空间关系定下来，后面每一镜的方位就有据可依。',
    placeholder: '直接点生成，就把这张场景图转成 720° 全景；也可只写文字或另给参考图。',
    inputRequirement: 'prompt_or_image',
    // 全场唯一一条默认 2K 而不是 4K 的（全景图本来就宽，4K 那条边太长），
    // 也是唯一一条画质只给「标准」的
    resolution: { options: ['1K', '2K', '4K'], default: '2K' },
    quality: { options: ['medium'], default: 'medium' },
    ratio: { options: ['2:1'], default: '2:1' },

    showIn: ['editor_slash', 'editor_preset'],
    models: MODELS_NO_PRO,
    suffix: '全景',
    prompt: [
      '以参考图中的场景为唯一依据，保持建筑结构、墙面与地面材质、家具款式与摆放位置、光源类型与色温完全一致。',
      '画一张这个场景的等距圆柱投影全景图（equirectangular），宽高比 2:1，水平方向覆盖完整的 360 度，垂直方向从地面覆盖到天花板。',
      '相机位于场景中央、视平线高度，水平线保持在画面正中且笔直，越靠近上下边缘拉伸越强 —— 这是这种投影本来的样子，不要修正它。',
      '参考图里已经出现过的墙面、家具与光源，按它们在真实空间里的方位排布；参考图没拍到的那几面，按同一套材质、同一套光线补全。',
      '画面中没有人物，全场共用同一时间、同一光线方向与同一色调。',
      '画面中不出现任何文字、标注、水印或接缝线。',
    ].join('\n'),
  },
  {
    id: 'multi-camera-9',
    scene: 'multi_camera_grid_9',
    label: '多机位九宫格',
    group: '空间与机位',
    blurb: '同一瞬间九个机位',
    hint: '同一个瞬间的九个机位，一张图铺开。挑机位用的 —— 看中哪一格，照着它写 shotSize 和 cameraAngle。',
    placeholder: '直接点生成，就从这张图出约 9 个不同角度和景别；清晰度跟所选模型走。',
    inputRequirement: 'image',
    resolution: RES_4K,
    quality: QUAL_HIGH,
    ratio: R169,
    showIn: ALL_SURFACES,
    models: MODELS_ALL,
    suffix: '九机位',
    prompt: GRID_9_PROMPT,
  },

  // ------------------------------------------------------------ 设定图 design
  {
    id: 'character-face-turnaround',
    scene: 'character_face_turnaround_3view',
    label: '角色脸部三视图',
    group: '设定图',
    blurb: '一张图出脸部三视图',
    hint: '同一张脸的正面 / 45 度 / 正侧面头部特写。脸是最容易漂的地方，这张专门锚它。',
    placeholder: '直接点生成，就从这张图出白底三视图，带一张正脸特写；可加文字或参考图。',
    inputRequirement: 'prompt_or_image',
    // 设定图里唯一一条默认 2K 的。三个头部特写占满一张 16:9，4K 是浪费
    resolution: { options: ['1K', '2K', '4K'], default: '2K' },
    quality: QUAL_HIGH,
    ratio: R169,
    showIn: ALL_SURFACES,
    models: MODELS_ALL,
    suffix: '脸部三视图',
    prompt: [
      '以参考图中的角色为唯一依据，保持五官比例、发型、发色、肤色、妆容、耳饰等配饰完全一致。',
      '在一张图里横向排列同一张脸的三个头部特写：左为正面，中为四分之三侧面（面向画面右侧 45 度），右为正侧面（90 度）。',
      '三个视图的头部大小、眼睛高度、镜头焦距完全一致；表情中性，视线平视，嘴部自然闭合。',
      '纯净的浅灰色背景，均匀柔和的正面打光，无浓重阴影，无逆光。',
      '角色设定稿风格，五官、发际线、皮肤质感清晰可辨。',
      '画面中不出现任何文字、标注、水印或参考线。',
    ].join('\n'),
  },
  {
    id: 'character-sheet',
    scene: 'character_setting_sheet',
    label: '角色设定图',
    group: '设定图',
    blurb: '角色主视觉加细节拆解',
    hint: '一幅全身主视觉 + 头部 / 服装 / 随身物三格拆解。比三视图多的是细节，定完妆之后收一份「档案」。',
    placeholder: '直接点生成，就从这张图出一整张角色设定图；可加文字或参考图。',
    inputRequirement: 'prompt_or_image',
    resolution: RES_4K,
    quality: QUAL_HIGH,
    ratio: R169,
    showIn: ['editor_slash', 'editor_preset', 'toolbar_dropdown'],
    models: MODELS_ALL,
    suffix: '角色设定图',
    prompt: [
      '以参考图中的角色为唯一依据，保持五官、发型、发色、服装款式与颜色、配饰完全一致。',
      '在一张图里排成一页角色设定稿：左侧一幅较大的全身主视觉（正面站姿，全身入画）；',
      '右侧竖排三格拆解 —— 上格为头部特写（表情中性），中格为上衣与配饰的局部细节，下格为鞋履或随身道具的局部细节。',
      '所有格共用同一打光方向与同一色调，人物比例前后一致。',
      '纯净的浅灰色背景，均匀柔和的打光，无浓重投影。角色设定稿风格。',
      '画面中不出现任何文字、标注、水印或参考线。',
    ].join('\n'),
  },
  {
    id: 'character-turnaround',
    scene: 'character_turnaround_3view',
    label: '角色三视图',
    group: '设定图',
    blurb: '正、侧、背三面加正脸',
    hint: '同一个角色的正面 / 正侧面 / 背面全身站姿，一张图三格。做完当参考图挂回资产，后面每一镜的服装和身形都有据可依。',
    placeholder: '直接点生成，就从这张图出白底三视图，带一张正脸特写；可加文字或参考图。',
    inputRequirement: 'prompt_or_image',
    resolution: RES_4K,
    quality: QUAL_HIGH,
    ratio: R169,
    showIn: ALL_SURFACES,
    models: MODELS_ALL,
    suffix: '三视图',
    prompt: [
      '以参考图中的角色为唯一依据，保持五官、发型、发色、服装款式与颜色、配饰完全一致。',
      '在一张图里横向排列同一角色的三个全身视图：左为正面（面向镜头），中为正侧面（面向画面右侧，转身 90 度），右为背面。',
      '三个视图共用同一条地平线，人物身高、比例、镜头距离完全一致；站姿放松自然，双臂自然下垂。',
      '纯净的浅灰色背景，无投射阴影，均匀柔和的正面打光，无环境反射。',
      '角色设定稿风格，线条清晰，服装褶皱与配饰细节可辨认。',
      '画面中不出现任何文字、标注、水印或参考线。',
    ].join('\n'),
  },
  {
    id: 'scene-sheet',
    scene: 'scene_setting_sheet',
    label: '场景设定图',
    group: '设定图',
    // 说明文字别从 character_setting_sheet 复制过来忘了改。
    // 这个 bug 不跟（README §5）
    blurb: '场景全景加关键局部',
    hint: '一幅场景全景 + 三处关键局部。同一个场景在不同镜头里跳墙面跳灯光时，先出这张。',
    placeholder: '直接点生成，就从这张图出一整张场景设定图；可加文字或参考图。',
    inputRequirement: 'prompt_or_image',
    resolution: RES_4K,
    quality: QUAL_HIGH,
    ratio: R169,
    showIn: ['editor_slash', 'editor_preset', 'toolbar_dropdown'],
    models: MODELS_ALL,
    suffix: '场景设定图',
    prompt: [
      '以参考图中的场景为唯一依据，保持建筑结构、墙面与地面材质、家具款式与摆放位置、光源类型与色温完全一致。',
      '在一张图里排成一页场景设定稿：上方一幅较宽的主视觉（场景全景，视平线高度，广角）；',
      '下方横排三格拆解 —— 依次为场景中三处关键局部的近景：主要家具、主要光源、以及最有辨识度的那处陈设。',
      '四格共用同一时间、同一天气、同一光线方向，色调统一。画面中没有人物。',
      '场景设定稿风格，材质与光影可辨认。',
      '画面中不出现任何文字、标注、水印或平面图符号。',
    ].join('\n'),
  },
  {
    id: 'product-sheet',
    scene: 'product_setting_sheet',
    label: '产品设定图',
    group: '设定图',
    // 同上
    blurb: '产品主视觉加材质结构',
    hint: '一幅主视觉 + 材质 / 结构 / 配色三格拆解。道具要出现在特写镜头里时，先用它把质感定下来。',
    placeholder: '直接点生成，就从这张图出一整张产品设定图；可加文字或参考图。',
    inputRequirement: 'prompt_or_image',
    resolution: RES_4K,
    quality: QUAL_HIGH,
    ratio: R169,
    showIn: ['editor_slash', 'editor_preset', 'toolbar_dropdown'],
    models: MODELS_ALL,
    suffix: '产品设定图',
    prompt: [
      '以参考图中的产品为唯一依据，保持外形、比例、材质、颜色、标志与表面细节完全一致。',
      '在一张图里排成一页产品设定稿：左侧一幅较大的主视觉（四分之三角度，棚拍）；',
      '右侧竖排三格拆解 —— 上格为材质与表面工艺的微距特写，中格为关键结构或接缝的局部，下格为同一产品不同配色的并排对照。',
      '所有格共用同一光源方向与同一背景。纯白色背景，柔和棚拍布光，轻微的接触阴影。',
      '产品设定稿风格，材质与工艺细节清晰。',
      '画面中不出现任何文字、标注、水印或尺寸线。',
    ].join('\n'),
  },

  // ------------------------------------------------------- 不在分类里，只有 Agent 能调
  /*
   * 这两条 `showIn` 只有 `agent_slash`：斜杠菜单、生成器卡预设、动词条下拉里都看不见，
   * 只有 Agent（我们这边是 CLI / `/api/playbooks`）能点名调。
   * 我们保持同样的可见性 —— 画布上少两条，CLI 和用户的 AI 那头一条不少。
   */
  {
    id: 'multi-camera-9-4k',
    scene: 'multi_camera_grid_9_4k',
    label: '多机位九宫格4K',
    group: null,
    blurb: '同一瞬间九个机位',
    hint: '和多机位九宫格同一张图，清晰度锁死 4K —— 九格里每一格都要拿去当参考图时用这条。',
    placeholder: '直接点生成，就从这张图出约 9 个不同角度和景别；清晰度跟所选模型走。',
    inputRequirement: 'image',
    // 全场唯一一条清晰度只有一档、而且没有画质项的
    resolution: { options: ['4K'], default: '4K' },
    ratio: R169,
    showIn: ['agent_slash'],
    models: MODELS_ALL,
    suffix: '九机位4K',
    prompt: GRID_9_PROMPT,
  },
  {
    id: 'product-turnaround',
    scene: 'product_turnaround_3view',
    label: '产品三视图',
    group: null,
    blurb: '产品多角度加细节放大',
    hint: '同一件产品的正 / 侧 / 背，外加两处细节放大。道具要在多镜里认得出是同一件时用它。',
    placeholder: '直接点生成，就出这件产品的细节特写；也可只写文字或另给参考图。',
    inputRequirement: 'prompt_or_image',
    resolution: RES_4K,
    quality: QUAL_HIGH,
    ratio: R169,
    showIn: ['agent_slash'],
    models: MODELS_ALL,
    suffix: '产品三视图',
    prompt: [
      '以参考图中的产品为唯一依据，保持外形、比例、材质、颜色、标志与表面细节完全一致。',
      '在一张图里排布同一件产品的多角度视图：上排横向三格，依次为正面、正侧面、背面；下排横向两格，为两处关键细节的局部放大。',
      '所有视图共用同一光源方向与同一材质表现，产品在各格中的大小一致。',
      '纯白色背景，柔和的棚拍布光，轻微的地面接触阴影，无环境反射。',
      '产品设定稿风格，材质与工艺细节清晰。',
      '画面中不出现任何文字、标注、水印或尺寸线。',
    ].join('\n'),
  },
]

/**
 * 无参考图版，写成「旧句 → 新句」的对照表。
 *
 * 上面十七段模板每一段的开头都是「以参考图中的…为唯一依据」/「重绘参考图…」。
 * `prompt` / `prompt_or_image` 那 12 条在**空节点**上本来就该能挑能跑
 * （置灰只由模型决定），放开之后，
 * 没接图时那句话就指向空气 —— 模型收到「以参考图为唯一依据」而附件是空的，
 * 出来的是一张跑偏的图，钱照扣。所以放开闸和写这一版是同一件事的两半。
 *
 * `image` 那 5 条不在表里（frame-forward / frame-back / cinematic-lighting /
 * multi-camera-9 / multi-camera-9-4k）—— 它们没图本来就该被拦住，
 * 拦的地方是画布上按 ↑ 那一刻（canvas.ts 的 pbShort）。
 *
 * **为什么是对照表，不是把整段抄成两份**：抄两份的话，改一句正文就得记得改另一份，
 * 迟早对不上，而对不上的代价是花钱出一张按错设定画的图。
 * 第一个元素是**旧句的开头**（用来认出是哪一行），整行替换成第二个元素。
 * 认不出来就在启动时抛 —— 模板改了一个字这里就该跟着改，
 * 静默退回带参考图那版比崩掉坏得多（每轮收尾都要真启动一次服务，所以只会崩在本地）。
 */
const NO_REF_SWAPS: Record<string, Array<[string, string]>> = {
  'storyboard-blocking': [[
    '以参考图中的角色与场景',
    '没有参考图，角色与场景按下面那段内容自己定；一旦定下来，六格之间人物外貌、服装、场景结构与光线必须完全一致。',
  ]],
  'storyboard-beats': [[
    '以参考图中的角色与场景',
    '没有参考图，角色与场景按下面那段内容自己定；一旦定下来，六格之间人物五官、发型、服装、配饰、场景结构与光线色温必须完全一致。',
  ]],
  'storyboard-grid-25': [[
    '以参考图中的角色与场景',
    '没有参考图，角色与场景按下面那段内容自己定；一旦定下来，二十五格之间人物五官、发型、服装、配饰、场景结构与光线色温必须完全一致。',
  ]],
  'story-beat-4': [[
    '以参考图为这段戏的第一个画面',
    '没有参考图，第一格那个画面按下面那段内容自己定；四格之间人物外貌、服装、场景结构与光线必须完全一致。',
  ]],
  // 这条要换四句：它整段是「修一张已有的照片」，没有那张照片的时候
  // 「重绘」「只提升」「去掉」「保留原有」全都没有宾语
  'portrait-texture': [
    [
      '重绘参考图',
      '没有参考图，人物、构图、服装与背景按下面那段内容自己定 —— 要的不是花样，是一张看起来像真照片的人像。',
    ],
    [
      '只提升皮肤与材质',
      '皮肤与材质要有真实感：看得见皮肤毛孔与细微纹理、面部绒毛与额角碎发、嘴唇的自然干湿变化、布料的织物纹理与自然褶皱。',
    ],
    [
      '去掉过度磨皮',
      '不要过度磨皮的塑料光泽与蜡质感，不要不自然的均匀高光，不要边缘的锐化光晕。',
    ],
    [
      '保留原有的明暗关系',
      '明暗关系与色调自己定一套并守住，高光到阴影的过渡柔和连续。',
    ],
  ],
  // 第四句原本讲「参考图拍到的这几面照排、没拍到的补全」，没图时整句作废
  'panorama-720': [
    [
      '以参考图中的场景',
      '没有参考图，场景按下面那段内容自己定：建筑结构、墙面与地面材质、家具款式与摆放位置、光源类型与色温，全场只用一套，前后不许改。',
    ],
    [
      '参考图里已经出现过的墙面',
      '四面墙、家具与光源按在真实空间里说得通的方位排布，360 度绕一圈每一面都要补全，不许有一面是空白或糊过去的。',
    ],
  ],
  'character-face-turnaround': [[
    '以参考图中的角色',
    '没有参考图，角色按下面那段内容自己定；三个视图之间五官比例、发型、发色、肤色、妆容、耳饰等配饰必须完全一致。',
  ]],
  'character-sheet': [[
    '以参考图中的角色',
    '没有参考图，角色按下面那段内容自己定；主视觉与三格拆解之间五官、发型、发色、服装款式与颜色、配饰必须完全一致。',
  ]],
  'character-turnaround': [[
    '以参考图中的角色',
    '没有参考图，角色按下面那段内容自己定；正面、正侧面、背面三格之间五官、发型、发色、服装款式与颜色、配饰必须完全一致。',
  ]],
  'scene-sheet': [[
    '以参考图中的场景',
    '没有参考图，场景按下面那段内容自己定；主视觉与三格局部之间建筑结构、墙面与地面材质、家具款式与摆放位置、光源类型与色温必须完全一致。',
  ]],
  'product-sheet': [[
    '以参考图中的产品',
    '没有参考图，产品按下面那段内容自己定；主视觉与三格拆解之间外形、比例、材质、颜色、标志与表面细节必须完全一致。',
  ]],
  'product-turnaround': [[
    '以参考图中的产品',
    '没有参考图，产品按下面那段内容自己定；五个视图之间外形、比例、材质、颜色、标志与表面细节必须完全一致。',
  ]],
}

for (const pb of PLAYBOOKS) {
  const swaps = NO_REF_SWAPS[pb.id]
  if (!swaps) continue
  const lines = pb.prompt.split('\n')
  for (const [head, line] of swaps) {
    const hit = lines.reduce<number[]>((a, l, i) => (l.startsWith(head) ? [...a, i] : a), [])
    if (hit.length !== 1) {
      throw new Error(
        `玩法「${pb.id}」的无参考图版对不上模板了：以「${head}」开头的行找到 ${hit.length} 条，`
        + '应该正好 1 条。模板改过了就把 NO_REF_SWAPS 里这条一起改。',
      )
    }
    lines[hit[0]] = line
  }
  pb.promptNoRef = lines.join('\n')
}

export const getPlaybook = (id: string): Playbook | null =>
  PLAYBOOKS.find((p) => p.id === id) ?? null

/** 这条玩法在这个位置露不露脸 */
export const showsIn = (pb: Playbook, where: PlaybookSurface): boolean => pb.showIn.includes(where)

/** 玩法把画幅锁死了；没有 ratio 段的（人像质感）回落到影片设置 */
export const aspectRatioOf = (pb: Playbook): string => pb.ratio?.default ?? ''

// ---------------------------------------------------------------- 人像质感调节的专属面板

/**
 * 人像质感调节是十七条里**唯一**一条点开不是普通提示词框的。
 *
 * 它没有 `model` 段（不覆盖清晰度/画质/比例），换成了五组三档（`PORTRAIT_OPTIONS`）
 * 和一张情绪表。
 *
 * **每一档背后那句提示词在 `PORTRAIT_PHRASE` 里** —— 档位名只是界面上的词，提示词自己写。
 */
export interface PortraitGroup {
  title: string
  key: string
  options: string[]
  default: string
}

export const PORTRAIT_OPTIONS: PortraitGroup[] = [
  { title: '人景融合', key: 'subject_scene_fusion', options: ['轻度对齐', '自然融合', '深度融合'], default: '自然融合' },
  { title: '光影融合', key: 'lighting_fusion', options: ['柔和补光', '自然匹配', '氛围强化'], default: '自然匹配' },
  { title: '皮肤', key: 'skin_texture', options: ['清透修饰', '自然肤质', '真实肌理'], default: '自然肤质' },
  { title: '纹理', key: 'surface_texture', options: ['柔和纹理', '自然纹理', '颗粒质感'], default: '自然纹理' },
  { title: '锐度', key: 'sharpness', options: ['柔焦', '标准清晰', '高清锐化'], default: '标准清晰' },
]

/** 十五个档位各自意味着什么 */
const PORTRAIT_PHRASE: Record<string, string> = {
  轻度对齐: '人物与背景各自保留原有的明暗和色彩，只把交界处的边缘过渡对齐，不做整体统一。',
  自然融合: '人物与背景统一到同一档光比、同一个色温、同一种颗粒，边缘有自然的环境光溢出。',
  深度融合: '人物完全融进环境光里：接受背景的反射光与色彩渗透，轮廓边缘吃进环境，像同一次曝光拍下来的。',
  柔和补光: '用一盏低强度的柔光把暗部整体提起来，压平光比，不留硬阴影。',
  自然匹配: '光位、光比、色温全照参考图原有的来，只把高光到阴影的过渡修连续。',
  氛围强化: '加强主光方向与轮廓光，拉开明暗层次，让光本身成为画面的一部分。',
  清透修饰: '皮肤干净通透，保留少量毛孔，去掉瑕疵与油光。',
  自然肤质: '毛孔、细纹、面部绒毛按真人比例保留，油光与干湿变化自然。',
  真实肌理: '毛孔、纹理、色斑、皮下血色一点都不削减，接近未修图的原始肤质。',
  柔和纹理: '布料与表面的纹理柔和内敛，不抢主体。',
  自然纹理: '布料织纹、发丝、表面材质按真实拍摄的清晰度呈现。',
  颗粒质感: '加入均匀的胶片颗粒，表面材质带明显的粗粝手感。',
  柔焦: '整体轻微柔焦，高光有柔和的扩散。',
  标准清晰: '焦点区域清晰锐利，离焦区域自然衰减。',
  高清锐化: '焦点区域的高频细节拉满，睫毛、发丝、织纹的边缘清晰可数。',
}

/**
 * 情绪表：二十五个名字，四个轴标签（上激动 / 下平静 / 左亲近 / 右疏离）。
 *
 * 二维图上每个情绪落在哪个坐标**没有定**。所以这一版先做成一列可选的名字，
 * 那张按 激动/平静 × 亲近/疏离 摆开的散点图等拿到坐标再说 ——
 * 自己编一套坐标出来，就又是一件「想当然」。
 */
export const PORTRAIT_EMOTION_AXES = { top: '激动', bottom: '平静', left: '亲近', right: '疏离' }

export const PORTRAIT_EMOTIONS: string[] = [
  '欣然愉悦', '骤然错愕', '惊魂未定', '心跳骤停', '暴怒沉怒',
  '浅然莞尔', '难以置信', '受惊后退', '强忍悲戚', '隐忍愠怒',
  '含情凝望', '欲言又止', '淡然自若', '警觉审视', '眉宇凝霜',
  '满眼宠溺', '万般无奈', '触景伤情', '隐忍心伤', '冷眼漠然',
  '积郁憋闷', '默然垂泪', '疲惫失神', '哀悼压抑', '疏离冷淡',
]

/** 人像质感面板只包含 PORTRAIT_OPTIONS 的五组档位。情绪调节是独立任务。 */
export type PortraitPick = Record<string, string>

/**
 * 把五组质感档位拼成追加在模板后面的几句话。
 *
 * 没挑的组走默认值 —— 五组是**always 有值**的（每组都带 `default`），
 * 不是「不选就不管」。少送一组，出来的质感就随模型心情。
 */
export function portraitLines(pick: PortraitPick | null | undefined): string {
  const p = pick ?? {}
  const out: string[] = []
  for (const g of PORTRAIT_OPTIONS) {
    const raw = typeof p[g.key] === 'string' ? p[g.key]!.trim() : ''
    const v = g.options.includes(raw) ? raw : g.default
    const phrase = PORTRAIT_PHRASE[v]
    if (phrase) out.push(`${g.title}（${v}）：${phrase}`)
  }
  return out.join('\n')
}

/**
 * 哪个玩法配哪种图。
 *
 * 写成一张单独的表而不是每个对象各挂一个字段：**这张表是要横着读的** ——
 * 「选中一个道具节点该推哪几个」这个问题，答案得一眼看全，
 * 散在十七个对象里就得翻十七次。没列进来的 id 表示「哪儿都不特别合适」。
 */
const SUITS: Record<string, PlaybookSuit[]> = {
  'panorama-720': ['location', 'shot'],
  'character-turnaround': ['character'],
  'character-face-turnaround': ['character'],
  'character-sheet': ['character'],
  'product-turnaround': ['prop'],
  'product-sheet': ['prop'],
  'scene-sheet': ['location'],
  'portrait-texture': ['character', 'shot'],
  'cinematic-lighting': ['location', 'style', 'shot'],
  'storyboard-beats': ['shot'],
  'storyboard-blocking': ['shot'],
  'storyboard-grid-25': ['shot'],
  'multi-camera-9': ['shot'],
  'multi-camera-9-4k': ['shot'],
  'story-beat-4': ['shot'],
  'frame-forward': ['shot'],
  'frame-back': ['shot'],
}

/** 这个玩法适合挂在什么图上。给 `/api/playbooks` 用，画布和用户的 AI 都照它挑 */
export const suitsOf = (id: string): PlaybookSuit[] => SUITS[id] ?? []

/**
 * 拼出这次真正要送的提示词。
 *
 * `brief` 是用户那句「演什么」。它必须**追加在模板后面**而不是替换模板 ——
 * 模板里那些「一张图 2 行 3 列」「不要出现文字」是这个玩法之所以成立的骨架，
 * 用户写的是内容。两者换个位置，出来的就是一张普通的图。
 *
 * 人像质感那五组档位插在模板和 brief 中间：它们说的是「怎么画」，
 * 和模板是一类；brief 说的是「画什么」，永远在最后。
 *
 * `hasRef=false` 换成无参考图那一版模板（见 `Playbook.promptNoRef`）。缺省是 true ——
 * 十七条里十二条能纯文生，但玩法的常态仍然是「照着一张图再画一张」，
 * 而**默认值填错方向的代价是不对称的**：默认带图、少数场合多说一句「参考图」是废话；
 * 默认不带图、真接了图却不提它，模型会把那张图当空气。
 */
export function playbookPrompt(
  pb: Playbook,
  brief?: string | null,
  portrait?: PortraitPick | null,
  hasRef = true,
): string {
  assertToolbarPlaybookAvailable(pb.id, portrait)
  const parts = [hasRef ? pb.prompt : (pb.promptNoRef ?? pb.prompt)]
  if (pb.id === 'portrait-texture') {
    const lines = portraitLines(portrait)
    if (lines) parts.push(lines)
  }
  const b = typeof brief === 'string' ? brief.trim() : ''
  if (b) parts.push(`${BRIEF_HEAD}${b}`)
  return parts.join('\n')
}

// ---------------------------------------------------------------- 执行

/**
 * 执行玩法时的可预期错误。带 `status` 是为了 HTTP 那头能直接用 ——
 * 「这个节点还没有图」是 409 不是 500，调用方据此决定是重试还是先去跑上游。
 */
export class PlaybookError extends Error {
  status: number
  constructor(message: string, status: number) {
    super(message)
    this.name = 'PlaybookError'
    this.status = status
  }
}

/** 已确认是错误的旧流程，禁止继续创建或运行收费替代任务。
 * 保留既有草稿和产物；完成独立协议后再替换此闸。
 */
export function assertToolbarPlaybookAvailable(id: unknown, portrait?: unknown): void {
  if (id === 'multi-angle') {
    throw new PlaybookError('多角度尚未接入专用角度模型，旧版四图草稿不能作为多角度任务运行', 409)
  }
  const p = portrait && typeof portrait === 'object' ? portrait as Record<string, unknown> : null

}

/**
 * 找源图节点。
 *
 * 画布那头手里是节点 id，但走 REST/CLI 做片子的那头手里只有**镜头 id、镜号或资产名** ——
 * 它压根没打开过画布。为了那一头得先去 `/graph` 里翻出节点 id 才能用玩法，
 * 等于把画布的内部结构变成用玩法的前提。所以这里四种都认。
 */
export function playbookSource(filmId: string, key: string): GraphNode | null {
  const k = key.trim()
  if (!k) return null
  const direct = nodes.get(k)
  if (direct && direct.filmId === filmId) return direct

  const pool = nodes.list(filmId).filter((n) => n.type === 'image' || n.type === 'upload')
  const shot = shots.get(k) ?? (/^\d+$/.test(k) ? shots.byNumber(filmId, Number(k)) : null)
  if (shot) return pool.find((n) => n.refKind === 'shot' && n.refId === shot.id) ?? null

  // 资产按 id 或名字，但只在当前项目里认。过去这里从全库按名字拿第一条，
  // 两部片都有「林夏」时会先拿到别人的 id，随后在本片节点池里永远匹配不到。
  const local = assets.list(undefined, { filmId })
  const asset = local.find((a) => a.id === k || a.name === k)
  if (asset) return pool.find((n) => n.refKind === 'asset' && n.refId === asset.id) ?? null
  return null
}

/**
 * 玩法新节点放哪：源节点右边一个身位，占了就往下挪。
 *
 * 新节点正好盖在源图上是最糟的结果 —— 用户会以为原图被替换掉了，
 * 而「原图必须留着」正是玩法这套交互的全部意义。
 */
function playbookSpot(filmId: string, src: GraphNode) {
  const box = NODE_SPECS.image.size
  // 只躲**同一张画布**上的卡。拿整部片去躲的话，别张画布上那张看不见的卡
  // 会把这一张顶开一行，人看着就是「凭空空了一格」
  const others = nodes.list(filmId, src.canvasId)
  const hit = (x: number, y: number) =>
    others.some((n) => Math.abs(n.x - x) < box.w * 0.8 && Math.abs(n.y - y) < box.h * 0.8)
  const x = src.x + (src.w || NODE_SPECS[src.type].size.w) + 60
  let y = src.y
  for (let i = 0; i < 40 && hit(x, y); i++) y += box.h + 40
  return { x, y }
}

export interface PlaybookInput {
  /** 用户那句「演什么」。`inputRequirement: 'prompt'` 的两条必填 */
  brief?: string | null
  /**
   * 只落卡，那句话等会儿在卡上写 —— 画布走的就是这条路。
   *
   * 挑一条玩法之后画布上直接长出节点和生成器卡，人是**对着卡**把话补完再按运行的，
   * 所以「必须先写一句」这道闸在建节点这一步拦不住任何事故，只会让卡根本落不下来。
   * 拦的位置往后挪到花钱那一步：节点上打一个 `playbookNeedsBrief`，
   * 卡上那颗运行按钮见到它就不让按（见 `src/web/canvas.ts` 的 runNode）。
   */
  draft?: boolean
  /** 整段换掉提示词。换了就完全按它的来，模板不再拼进去 */
  prompt?: string | null
  /** 指定出图模型，不填走影片设置 */
  model?: string | null
  /** 清晰度档位。不填走这条玩法自己的默认值 */
  resolution?: string | null
  /** 人像质感那五组档位 + 情绪。只有 `portrait-texture` 读它 */
  portrait?: PortraitPick | null
  /** 多角度编辑器参数，单位为度；仅 multiple-angles 读取。 */
  horizontalAngle?: number | null
  verticalAngle?: number | null
  zoom?: number | null
  /** 打光编辑器参数；仅 cinematic-lighting 读取。 */
  lightBrightness?: number | null
  lightColor?: string | null
  lightMain?: string | null
  lightVector?: number[] | null
  lightRim?: boolean | null
  lightSmart?: boolean | null
  lightBrief?: string | null
  lightPreset?: string | null
  lightingIntensity?: number | null
  colorTemperature?: number | null
  lightDirection?: number | null
  preserveSubject?: boolean | null
}

/**
 * 玩法要往节点上写的那一份 `params` / `data`。
 *
 * 抽出来是因为有**三条终点**要写同一份东西：
 *
 * | 入口 | 终点 |
 * |---|---|
 * | 卡上打 `/`、卡上「预设」 | 就地：芯片插进**本卡**的提示词框 |
 * | 动词条九宫格 ⌄、条上「全景」 | 旁边落一张新卡 + 蓝边 + 源图当参考图 1 |
 * | 内置 Skill 的图纸（`seedBuiltins`） | 一个图片节点，提示词预置好、等人接源图 |
 *
 * 以前只有第二条，于是这份字面量长在 `addNode` 里。别的路要用只能把它抄一遍，
 * 而抄一遍就一定会走散 —— 走散的后果是同一条玩法从不同入口进去出来的图不一样，
 * 且没人会怀疑到「入口」上去。**第三条就是这么走散的**：`seedBuiltins` 自己拼了一份
 * `{ playbook, prompt, resolution, aspectRatio }`，三个键全错（`playbook` 是 `data` 的键、
 * 清晰度叫 `quality`、少了 `promptMode: 'manual'`），于是 17 条内置 Skill
 * 一条都 instantiate 不出来，`use_skill` 跟着一起死。所以它现在也走这儿。
 *
 * 抛错的位置也在这儿：`needsBrief` 是玩法自己的规则，不是某一条终点的规则。
 * 图纸那条路传 `draft: true` 绕开它 —— 跟画布一样，那句话是落卡之后在卡上补的。
 */
/** 清晰度的高低序。`auto` 是「多大都给」，排在最高 */
const SIZE_RANK: Record<string, number> = { '1K': 1, '2K': 2, '4K': 4, auto: 9 }

/**
 * 把这条玩法的模型偏好序落到**这套部署真给得出的**模型上。
 *
 * 为什么不直接用 `pb.models.default`：那三个 id 只是偏好，
 * 而「启用了哪些模型、各自能出多大」是网关说了算（CLAUDE.md「花钱这件事」）。
 *
 * **「在清单里」不等于「给得出」，这一条是 2026-08-31 花了五次失败换来的。**
 * 那天把十四条的首选换成 `gemini-3-pro-image`，
 * `/api/models` 里它 `available: true`、两条通道也 available，看着完全正常 ——
 * 可它的 `imageSize` 是 **1K**，而这十四条里十三条锁着 2K/4K。
 * 结果是分发器压根找不到能在 4K 上跑它的通道，报
 * `No available channel for model gemini-3-pro-image-preview`；
 * 降到 1K 重试也还是失败（超时 / 拿不到图数据）。五次全挂、扣点 0，
 * 但**玩法在用户那儿就是一张图都出不来** —— 比出一张不像的图坏得多。
 *
 * 所以现在过两道，不是一道：
 *
 *   1. **在不在清单里**（原来只有这一道）
 *   2. **它的清晰度上限够不够这条玩法锁的那档** ——
 *      玩法没锁（`portrait-texture` 跟随影片）就拿**这套部署默认模型**的上限当底线，
 *      免得「跟随影片」这一档偷偷把用户降到 1K。
 *
 * 两道都过不去就返回空串，**一个字都不写**，回落影片自己的默认模型
 * （`playbookPatch` 里 `...(model ? { model } : {})`）。
 * 宁可跑影片默认值，也不要为了守偏好序去点一个这套部署给不出的模型。
 *
 * **没有把「gemini 坏了」写死**：判据全部现取自 `/api/models`。
 * 哪天网关上这个模型能出 4K 了，偏好序自己就会重新生效。
 */
export async function resolvePlaybookModel(pb: Playbook, want?: string | null): Promise<string> {
  let d: Awaited<ReturnType<typeof discover>> | null = null
  try {
    d = await discover()
  } catch {
    return ''
  }
  const ceil = (id: string): number => {
    const m = d!.imageModels.find((x) => x.id === id)
    if (!m) return -1
    const raw = (m as { imageSize?: string; size?: string }).imageSize ??
      (m as { imageSize?: string; size?: string }).size ?? ''
    return SIZE_RANK[raw] ?? 0
  }
  // 玩法锁了就按锁的；调用方传了 --resolution 就按传的；都没有 → 用部署默认模型的上限当底线
  const need = SIZE_RANK[want ?? pb.resolution?.default ?? ''] ??
    (d.imageModelDefault ? ceil(d.imageModelDefault) : 0)
  const ok = (id: string) => live(id) && ceil(id) >= Math.max(need, 0)
  /*
   * **画幅是硬条件，清晰度是偏好。**
   *
   * 2026-09-16 用户报「720全景有问题」：卡上一行橙字「画幅 2:1 不受当前模型支持，
   * 可选：1:1 / 16:9 / 9:16 / 3:2 / 2:3 / 3:1 / 1:3」，按不下去。
   * 根因就在这儿 —— 这个函数只按清晰度挑模型，挑中了 gpt-image-2.5-flare，
   * 而全景这条锁死 2:1，flare 给不出，于是卡当场废掉。
   * 同���条玩法的可选里 gpt-image-2 是支持 2:1 的，只是没人问过它。
   *
   * 两者冲突时先保画幅：低一档清晰度还能出图，画幅对不上是**一张都出不来**。
   * 比例清单一律现取自模型自己的 schema（imageOptions），不写死 ——
   * 用提示词控画幅的那一族（Seedream）报的是我们那张通用表，本来就含 2:1。
   */
  const ratio = pb.ratio?.default ?? ''
  /*
   * 后台停用的模型直接出局。2026-09-16 撞到过：画幅那一关筛出 Seedream 之后，
   * 挑中的是 doubao-seedream-4-0-250828，而它在这套部署的「管理 → 模型」里是关着的 ——
   * 下单那一刻才会被 assertUsable 拦下，报「已经在后台停用」，
   * 也就是说卡还是跑不出图，只是换了一句话。挑的时候就该避开。
   */
  const prefs = modelPrefs.map()
  const live = (id: string) => !prefs.get('image:' + id)?.hidden
  const ratioOk = (id: string) => {
    if (!live(id)) return false
    if (!ratio) return true
    const m = d!.imageModels.find((x) => x.id === id)
    if (!m) return false
    // 实测被拒过的一律出局 —— 声明里有不算数（refusals.ts 那段记了是怎么验出来的）
    if (refusedImageRatios(id).has(ratio)) return false
    const list = imageOptions(m).aspectRatios
    // 一个比例都不报的模型 = 这一栏它不收，送过去也不会被拒，不算挡路
    return !list.length || list.includes(ratio)
  }
  const both = [pb.models.default, ...pb.models.options].find((id) => ratioOk(id) && ok(id))
  if (both) return both
  const byRatio = [pb.models.default, ...pb.models.options].find(ratioOk)
  if (byRatio) return byRatio
  /*
   * 玩法自己那张单子里**一个都出不了这个画幅**时，去全清单里找。
   *
   * 2026-09-16 花点数验出来的：720全景锁 2:1，而它单子里三条（flare / sunburst / gpt-image-2）
   * 在这套部署上没有一条真出得了 2:1 ——
   *   · flare / sunburst 的声明里就没有 2:1；
   *   · gpt-image-2 声明里有，但它下面**每一条渠道**都顶回 400 channel_parameter_unsupported
   *     （ip233 明说只给 1:1/16:9/9:16/4:3/3:4；x08、ip233_ge_gpt 什么都不声明、照样拒）。
   *     同日拿「纯 2:1、不带任何 scene 参数」的一发做过对照，一样被拒 —— 是画幅的事，不是玩法的事。
   * 而 doubao-seedream-5-0-260128 真出得了：实测 2880×1440，比例 2.000，扣 2 点。
   *
   * 所以这一步不是「换个便宜的」，是**「这条玩法还能不能跑」** ——
   * 画幅对不上是一张都出不来，宁可换一族模型也要把它跑出来。
   */
  const anyRatio = d.imageModels.map((m) => m.id).find((id) => ratioOk(id) && ok(id))
    ?? d.imageModels.map((m) => m.id).find(ratioOk)
  if (anyRatio) return anyRatio
  if (ok(pb.models.default)) return pb.models.default
  return pb.models.options.find(ok) ?? ''
}

export function playbookPatch(pb: Playbook, input: PlaybookInput, from: string | null) {
  const brief = typeof input.brief === 'string' ? input.brief.trim() : ''
  // `prompt` 那两条（两块故事板）必须有一句「演什么」—— 别的两种要求都能被图或文字满足。
  // `draft` 那条路例外：卡先落下来，这句话在卡上补（见 PlaybookInput.draft）
  const needsBrief = pb.inputRequirement === 'prompt' && !brief
  if (needsBrief && !input.draft) {
    throw new PlaybookError(`「${pb.label}」必须先写一句要演什么 —— 光有一张图，模型不知道该往哪儿演`, 400)
  }
  const written = typeof input.prompt === 'string' ? input.prompt.trim() : ''
  const model = typeof input.model === 'string' ? input.model.trim() : ''

  // 清晰度：调用方指定的优先，否则用这条玩法自己的默认值。
  // 玩法给不出（人像质感没有 model 段）就留空，回落到影片设置
  const asked = typeof input.resolution === 'string' ? input.resolution.trim() : ''
  const resolution = pb.resolution
    ? (pb.resolution.options.includes(asked) ? asked : pb.resolution.default)
    : ''
  // 空画幅 = 这个玩法不锁比例（十七条里只有人像质感是这样）。
  // 那种时候**一个字都不写**，而不是写成空串：空串在 validateParams 那儿等于「清空」，
  // 就地那条路上会把人自己挑的画幅悄悄抹掉
  const ratio = aspectRatioOf(pb)

  /*
   * 模板那一截单独记一份。
   *
   * 画布的提示词框里，这一截不是一段字而是**一枚芯片**（`src/web/canvas.ts` 的 promptHTML）：
   * 芯片认得出自己代表哪一段，靠的就是拿它跟提示词开头逐字比。
   * 所以这儿存的必须是「不带那句 brief 的模板全文」，人在卡上接着写的话跟在它后面。
   *
   * 存的是**带参考图**那一版，哪怕这一刻一张图都没接 —— 换版是跑那一刻的事
   * （`src/domain/run.ts` 的 runImage）。冻在这儿的话，挑玩法之后再接一张图就错了，
   * 而芯片靠逐字比对认自己，版本一换芯片当场散成一屏字。
   */
  const head = written ? '' : playbookPrompt(pb, null, input.portrait)
  return {
    head,
    params: {
      promptMode: 'manual',
      prompt: written || playbookPrompt(pb, brief, input.portrait),
      ...(ratio ? { aspectRatio: ratio } : {}),
      ...(resolution ? { quality: resolution } : {}),
      ...(model ? { model } : {}),
    } as Record<string, unknown>,
    /*
     * 记一笔是谁生的。前端据此在节点上打玩法标签，AI 回头也认得出。
     *
     * 用不上的键写 `null` 而不是省掉：`updateNode` 的 `data` 是**合并**不是覆盖
     * （`graph.ts` 那个 case），省掉等于把上一条玩法的 `playbookPortrait` /
     * `playbookNeedsBrief` 留在节点上 —— 换了玩法之后齿轮里还亮着上一条的档位。
     */
    data: {
      playbook: pb.id,
      playbookLabel: pb.label,
      playbookFrom: from,
      playbookPrompt: head || null,
      playbookPh: head ? pb.placeholder : null,
      // 卡上那颗运行按钮据此拦人：这条玩法的模板里那段剧情还空着，跑出来必然是废图
      playbookNeedsBrief: needsBrief || null,
      // 五组档位当时挑的是什么。芯片上那颗齿轮点开要把当前档位点亮
      playbookPortrait: input.portrait ?? null,
      ...(pb.id === 'multiple-angles' ? {
        horizontalAngle: Number.isFinite(input.horizontalAngle) ? input.horizontalAngle : 0,
        verticalAngle: Number.isFinite(input.verticalAngle) ? input.verticalAngle : 0,
        zoom: Number.isFinite(input.zoom) ? input.zoom : 5,
      } : {}),
      ...(pb.id === 'cinematic-lighting' ? {
        // 新面板这一组（2026-09-16）
        lightBrightness: Number.isFinite(input.lightBrightness) ? input.lightBrightness : 50,
        lightColor: input.lightColor ?? null,
        lightMain: input.lightMain ?? (input.lightVector ? null : 'front'),
        lightVector: input.lightVector ?? null,
        lightRim: input.lightRim === true,
        lightSmart: input.lightSmart === true,
        lightBrief: input.lightBrief ?? null,
        lightPreset: input.lightPreset ?? null,
        lightingIntensity: Number.isFinite(input.lightingIntensity) ? input.lightingIntensity : 50,
        colorTemperature: Number.isFinite(input.colorTemperature) ? input.colorTemperature : 50,
        lightDirection: Number.isFinite(input.lightDirection) ? input.lightDirection : 0,
        preserveSubject: input.preserveSubject !== false,
      } : {}),
    } as Record<string, unknown>,
  }
}

/**
 * 卡上挑一条玩法：**就地**把玩法写进这个节点，不建新节点、不连边、不改上游。
 *
 * 这是卡上那条路 —— 挑一条玩法只往同一张卡 642×96 的提示词框里
 * 插一枚 134×24 的芯片，画布上一个节点都不多。以前这条路被接到了
 * `createPlaybookNode` 上，于是「在卡上挑一条玩法」变成了「在旁边长一张卡」，
 * 空节点还会被那道 409 拦住说「先出图」。
 *
 * **这儿不查有没有图**，是这个函数存在的一半理由：12 条 `prompt` /
 * `prompt_or_image` 在空节点上是亮的，能不能跑是**跑那一刻**按 `inputRequirement` 判的事。
 */
export function applyPlaybookToNode(
  filmId: string,
  node: GraphNode,
  pb: Playbook,
  input: PlaybookInput = {},
): { node: GraphNode; undo: GraphOp[] } {
  // 只有出图节点有提示词框。素材节点、文本节点、视频节点身上没有这块地方可写 ——
  // 硬写进去的话，玩法模板会存在一个界面上根本显示不出来的字段里
  if (node.type !== 'image') {
    throw new PlaybookError(`玩法要写进出图节点的提示词框，${NODE_SPECS[node.type].label}节点没有这块地方`, 400)
  }
  const patch = playbookPatch(pb, input, null)

  /*
   * 人自己写的那截留着。
   *
   * 框里现在可能已经有一枚旧芯片（换玩法）也可能只有人写的话（打 `/` 唤起的那条路，
   * 前端已经把「/查询」几个字抹掉了）。旧芯片要**换掉**不能叠 ——
   * 两段模板前后脚送出去，出来的是一张两种结构打架的图。
   */
  const prev = typeof node.data.playbookPrompt === 'string' ? node.data.playbookPrompt : ''
  const cur = typeof node.params.prompt === 'string' ? node.params.prompt : ''
  const kept = prev && cur.startsWith(prev) ? cur.slice(prev.length) : cur
  if (patch.head) {
    /*
     * 「人写的那截」和「调用方这一发带来的 brief」得**都留下**。
     *
     * 原来这儿是 `patch.head + kept`，把 `playbookPatch` 已经拼好的那句 brief
     * 整段扔了 —— 画布上没事（前端从不带 brief），但 REST / 用户自己的 AI 那头
     * 带着 `{target:'self', brief:'…'}` 进来就是**静默丢句子**，
     * 而且是会花钱的那种丢：brief 有值 ⇒ `playbookNeedsBrief` 判成 null ⇒
     * 卡上那道闸不拦了 ⇒ 拿着一段「剧情还空着」的模板真出一张废图。
     *
     * `tail` 就是 `playbookPatch` 拼在模板后面的那一截（`\n这次演什么：…`）。
     * 已经在框里的不再追加 —— 同一发调两次（重试、AI 手抖）不该越叠越长。
     */
    const tail = String(patch.params.prompt ?? '').slice(patch.head.length)
    const dup = tail.trim() !== '' && kept.includes(tail.trim())
    patch.params.prompt = patch.head + kept + (dup ? '' : tail)
  }

  /*
   * 逆操作**必须带出去**。这儿原来是 `applyOps(...)` 一句话，算好的 undo 当场扔掉，
   * 于是「斜杠插一枚芯片 / 把提示词整段换成玩法模板」在画布上按 ⌘Z 毫无反应 ——
   * 而这一步改的恰恰是最想反悔的那样东西（整段提示词被模板顶掉了）。
   * 摘芯片那条路（前端 pbClear）一直走 doOps，所以能撤；套上去的这条不能，
   * 一边能撤一边不能，比两边都不能更难理解。
   */
  const undo = applyOps(filmId, [
    { op: 'updateNode', id: node.id, patch: { params: patch.params, data: patch.data } },
  ], { canvasId: node.canvasId })
  return { node: nodes.get(node.id) ?? node, undo }
}

/**
 * 建一个玩法节点：源节点原封不动，旁边长出一个出图节点，源图连进它的参考图口。
 *
 * 这是**动词条**那条路。它跟卡上那条不一样的地方在于
 * 它会把源图挂成参考图 1 —— 所以它**确实**要求手里有一张源图，下面那道 409 是对的，
 * 不要跟着 `applyPlaybookToNode` 一起拆（走到这儿的两头是动词条和 CLI/REST，
 * 两头手里都必然有一张图）。
 *
 * **只建节点，不下单。** 出图是调用方拿着返回的节点 id 再决定的事 ——
 * 界面上误点一次、AI 多调一次接口，都不应该等于扣一次费。
 */
export function createPlaybookNode(
  filmId: string,
  src: GraphNode,
  pb: Playbook,
  input: PlaybookInput = {},
): { node: GraphNode; undo: GraphOp[] } {
  if (src.type !== 'image' && src.type !== 'upload') {
    throw new PlaybookError(`玩法要从一张图开始，${NODE_SPECS[src.type].label}节点给不出图`, 400)
  }
  if (!outputFile(src)) {
    throw new PlaybookError('这个节点还没有图。先把它跑出来，或者换一个已经有图的节点', 409)
  }
  const patch = playbookPatch(pb, input, src.id)
  const spot = playbookSpot(filmId, src)
  /*
   * **节点和边一批发**，id 由这儿出（`crypto.randomUUID`，跟画布 addNode 同一招）。
   *
   * 原来是分两次 applyOps：先建节点、从逆操作里把 id 抠出来，再连边，边失败就手写一句
   * `removeNode` 收回去。并成一批之后那段手写回滚可以整个删掉 —— `applyOps` 本身就在
   * 一个事务里（graph.ts 的 `db.exec('BEGIN')`），中间任何一步报错前面的全回滚，
   * 收拾得比手写那句干净：手写那句自己也可能失败，失败了就真在图上留一个空壳。
   *
   * 真正的理由在撤销：分两批意味着两条 undo，⌘Z 一次只退回一条 ——
   * 先剩下一个连着线的孤儿节点，那不是他刚才做的动作。画布 addNode 那条路
   * 早就写明了这一点（canvas.ts `@param link` 那段注释），这儿是同一件事。
   */
  const id = randomUUID()
  // 新卡落在**源图那张画布**上，不是这部片的第一张 —— 玩法是「从这张图旁边长一张出来」，
  // 长到别处去等于凭空消失
  const undo = applyOps(filmId, [
    {
      op: 'addNode',
      node: {
        id,
        type: 'image',
        name: `${src.name || NODE_SPECS[src.type].label}·${pb.suffix}`,
        x: spot.x,
        y: spot.y,
        params: patch.params,
        data: patch.data,
      },
    },
    {
      op: 'addEdge',
      edge: { sourceId: src.id, targetId: id, sourceHandle: 'out', targetHandle: 'in' },
    },
  ], { canvasId: src.canvasId })
  const node = nodes.get(id)
  if (!node) throw new PlaybookError('建节点失败', 500)
  return { node, undo }
}
