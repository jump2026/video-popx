/**
 * 画布动词条上那几颗按钮的**名册**（2026-09-16）。
 *
 * 在这之前，「条上有哪几颗、叫什么、排第几、前面有没有那条竖线」全写死在
 * `src/web/canvas.ts` 的 `nbarHTML` 里 —— 要给「打光」挂个「限免」角标、
 * 要把「深度图」挪到「九宫格」后面，都得改前端代码再重启，而重启是对所有人发布。
 *
 * 所以这一份是**唯一的真身**：
 *
 *   · 这儿定 id / 默认名字 / 默认说明 / 默认次序 / 分隔线 —— **但不定角标**；
 *   · 后台「画布工具」那一页往 `canvas_tool_prefs` 里写覆盖值（顺序、名字、说明、角标、停用）；
 *   · `canvasToolbar()` 把两份合起来，随 `/api/node-specs` 下发；
 *   · `nbarHTML` 只负责**画**，一个次序、一个角标都不再自己决定。
 *
 * **id 就是 `data-vb`**（禁用的那几颗没有 data-vb，但 `soon()` 的第一个参数是同一个字符串）。
 * 改 id 等于把后台存的那行覆盖作废 —— 跟 `model_prefs` 的 modelId 同一条规矩，别改。
 *
 * `bill` 标记渠道调用类型；本地工具定价已停用，旧价规则仅保留历史。
 *
 * **角标一颗默认值都没有**（2026-09-16 用户拍板）。原来「人像质感调节」自带一枚 NEW，
 * 那是默认值带过来的，不是所有者自己上的新 ——
 * 挂着就成了条上一句永远为真的假话：所有者没发过这个版本，它却一直挂着「新」。
 * 挂不挂、挂什么字、什么时候摘，是所有者对自己节奏的判断，只能在后台配。
 * 于是这儿也不需要「明确不挂」那个哨兵值了 —— 没有默认值可压，空着就是不挂。
 */
import { canvasToolPrefs, type CanvasToolPref } from '../db/index.ts'
import { type ToolPriceRule } from './tool-pricing.ts'

/** 一组 = 一种卡的动词条。分组跟 `nbarHTML` 的分发一字对一字 */
export const CANVAS_TOOL_GROUPS = [
  { key: 'image', label: '图片 / 素材卡', hint: '选中一张图时浮出来的那条' },
  { key: 'video', label: '视频卡', hint: '视频、成片、装了 mp4 的素材卡' },
  { key: 'audio', label: '音频卡', hint: '音频卡上那条' },
  { key: 'script', label: '脚本卡', hint: '脚本卡头顶那条' },
  { key: 'storyboard', label: '分镜卡', hint: '旧版分镜表的存量兼容卡' },
] as const

export type ToolGroup = (typeof CANVAS_TOOL_GROUPS)[number]['key']

/**
 * 这一颗**把钱花在哪儿**。
 *
 * 归类只认**代码级证据**（哪个函数、哪一行真打了上游或真 `llmSpend.add`），
 * **不许照名册里那句「不花点数」** —— 那几句是按钮上的说明，不是账。用户 2026-09-16 的原话：
 * 「不管扣不扣点的功能，我们都要能够配置，因为我们的上游只要调用了就会收费」。
 *
 * 归错一颗的后果是**真金白银地漏收**：一颗实际烧 token 的被标成 `local`，
 * 后台那一格就永远印着「上游不收钱」，所有者一辈子发现不了。
 */
export type ToolBill =
  /** 走渠道出图 / 出片，任务落 `artifacts`。 */
  | 'upstream'
  /** 调用大模型并记录 Token 用量，由所选渠道结算。 */
  | 'llm'
  /** 本机（服务端 ffmpeg 或浏览器）干活，上游一分不收。**不可配** */
  | 'local'

export interface CanvasTool {
  /** `data-vb`。**唯一的真身**，后台存的覆盖值挂在它上面 */
  id: string
  /** 条上印的字。icon 为真的那几颗条上只有图标，这个名字只在后台列表里用 */
  label: string
  /** 鼠标停上去那句（`title`） */
  tip: string
  /**
   * 钱花在哪儿。**故意是必填的** —— 加一颗新按钮时 `tsc` 就会逼着写这一栏，
   * 比任何运行时的闸都早、都准。漏一颗的代价见 `ToolBill` 那段。
   */
  bill: ToolBill
  /**
   * 这一栏是**怎么判出来的**：哪个文件哪一行。后台那一屏把它印在价格格旁边，
   * 所有者点进去就知道钱花在哪儿，不用信我们一句空话。
   */
  billWhy: string
  /** 条上只有一颗图标，没有文字 */
  icon?: boolean
  /** 前面画一条竖线。**跟着这颗走** —— 后台把它挪到哪儿，竖线就跟到哪儿 */
  sep?: boolean
  /** 待开发：条上是灰的，按下去什么都不会发生。后台能排位置，开关照样拨得动 */
  soon?: boolean
}

/**
 * 默认名册。**次序就是条上从左到右的次序**，出处是 `nbarHTML` 里那几段。
 *
 * 图片那条的两条竖线（一条在打光和九宫格之间，一条在四颗图标钮之前）是排版，
 * 不按「花不花钱」挪 —— 按花不花钱挪过一次，已经改回来了。
 */
export const CANVAS_TOOLS: Record<ToolGroup, CanvasTool[]> = {
  image: [
    { id: 'tone', label: '人像质感调节', tip: '人像调节 / 情绪调节 —— 照着这张图重画一张，要出图',
      bill: 'upstream', billWhy: '玩法 portrait-texture，走 run.ts 的出图管道' },
    { id: 'image-depth', label: '深度图', tip: '生成静态深度图，可选择 1K / 2K / 4K；本地处理，不花点数',
      bill: 'local', billWhy: 'image-depth.ts:136 写的是 execution:browser、points:0，全程没有网关调用' },
    /* 2026-10-27：图片卡上的「转 3D」。这一下只建卡连线不下单；钱花在那张 3D 卡的 ↑ 上，按 Tripo 价目 */
    { id: 'to3d', label: '转 3D', tip: '在右边建一张 3D 卡并连好线：挑个场景再按 ↑ 才下单',
      bill: 'local', billWhy: 'canvas.ts 的 m3FromImage 只发一批 addNode / addEdge；扣钱的是 3D 卡自己的运行（gateway/tripo.ts），不经过这颗' },
    { id: 'pano', label: '全景', tip: '把这张场景图展开成 720° 全景',
      bill: 'upstream', billWhy: '玩法 panorama-720，走 run.ts 的出图管道' },
    { id: 'angle', label: '多角度', tip: '按指定水平 / 垂直角度生成一张角度图',
      bill: 'upstream', billWhy: '玩法 multiple-angles，走 run.ts 的出图管道' },
    { id: 'light', label: '打光', tip: '保持人物与场景不变，只调整光线、色温和轮廓光',
      bill: 'upstream', billWhy: '玩法 cinematic-lighting，走 run.ts 的出图管道' },
    { id: 'grid', label: '九宫格', tip: '分镜、推演、设定图、三视图…剩下的玩法都在这儿，要出图', sep: true,
      bill: 'upstream', billWhy: '玩法菜单总入口，每条玩法都走 run.ts 的出图管道' },
    { id: 'hd', label: '高清', tip: '高清放大：选择超分模型与放大倍数',
      bill: 'upstream', billWhy: 'generate.ts 的 startImageOperation，上游超分模型' },
    { id: 'element', label: '元素编辑', tip: '在图上点出要改的东西',
      bill: 'upstream', billWhy: 'generate.ts 的 startImageOperation，上游图像编辑模型' },
    { id: 'layers', label: '图层分离', tip: '框出要拆成单独图层的物体',
      bill: 'upstream', billWhy: 'generate.ts 的 startImageOperation，上游分层模型' },
    { id: 'split', label: '宫格切分', tip: '把这张宫格图切成一张张单图。本地裁的，不花点数',
      bill: 'local', billWhy: '服务端按格子裁图，没有网关调用' },
    { id: 'draw', label: '标注', tip: '标注（不花点数）', icon: true, sep: true,
      bill: 'local', billWhy: '浏览器里画，存回来就完了' },
    { id: 'turn', label: '旋转', tip: '旋转（不花点数）', icon: true,
      bill: 'local', billWhy: '本机转图' },
    { id: 'download', label: '下载', tip: '把这张图存到本地', icon: true,
      bill: 'local', billWhy: '发一次已经生成好的文件' },
    { id: 'full', label: '预览', tip: '预览这张图', icon: true,
      bill: 'local', billWhy: '纯前端放大' },
  ],
  video: [
    /* 成片的「重拼」在这儿，不在卡上 —— 只有 video-clip 那种卡会出现它，别的视频卡没有 */
    { id: 'reclip', label: '重拼', tip: '按当前的连边顺序 / 精剪时间线再拼一遍。拼接不花点数',
      bill: 'local', billWhy: '拼接本身是本机 ffmpeg；它带出来的缺失片段各自按那张卡自己的价收' },
    { id: 'video-hd', label: '高清', tip: '创建高清增强视频',
      bill: 'upstream', billWhy: 'domain/video-enhance.ts:100，上游视频增强' },
    /* 2026-09-21 改了这两句的描述：这件事不再是「重新生成」——
       圈出来的每一段是把那一段视频本身送去编辑（Seedance 2.5 的视频编辑）。
       tip 是我们写的一句（意思对齐 home-phone-top2-08-29.json 里同一颗的说明）。 */
    { id: 'retake', label: '片段重拍', tip: '圈出一段，只改这一段',
      bill: 'upstream', billWhy: '建一张 params.segSrc 的视频卡；跑起来一段一单，走上游的视频编辑' },
    { id: 'breakdown', label: '逐帧拉片', tip: '拆解视频',
      bill: 'llm', billWhy: 'run.ts 的 breakdown，按 LLM token 报价，站里先掏' },
    /*
     * 2026-09-19 解灰。原来写着「上游尚未开放视频字幕擦除」——
     * 那句对**模型**成立（discover() 的 imageOperations 里 inpaint 是图片的，
     * resultType: image，视频侧没有擦除通道），但对**这件事**不成立：
     * ffmpeg 自带 delogo，拿框四周一圈像素往里插值，本来就是干这个的。
     * 两条二级里框选那条一分钱不花，智能那条只有「找字幕在哪」那一问要钱。
     */
    { id: 'desub', label: '智能去字幕', tip: '自动擦掉画面里的中英文字幕',
      bill: 'llm', billWhy: '框选擦除全本机 0 点；智能擦除只有定位那一发过视觉模型' },
    { id: 'asplit', label: '音视频分离', tip: '提取音轨与无声视频，不花点数',
      bill: 'local', billWhy: 'edit/separate-av(-local)，本机 ffmpeg 或浏览器分离' },
    { id: 'vedit', label: '主体消除', tip: '上游尚未开放视频主体编辑', soon: true,
      bill: 'upstream', billWhy: '开通之后是上游的视频编辑，今天还按不动' },
    { id: 'download', label: '下载', tip: '把这段视频存到本地', icon: true, sep: true,
      bill: 'local', billWhy: '发一次已经生成好的文件' },
    { id: 'full', label: '全屏', tip: '全屏播放', icon: true,
      bill: 'local', billWhy: '纯前端播放' },
  ],
  audio: [
    { id: 'audio-trim', label: '截取', tip: '截取音频',
      bill: 'local', billWhy: 'edit/audio(-local)，本机 ffmpeg' },
    { id: 'audio-speed', label: '变速', tip: '调整音频速度',
      bill: 'local', billWhy: 'edit/audio(-local)，本机 ffmpeg' },
    { id: 'audio-smart', label: '智能切分', tip: '按歌词和节拍自动切段',
      bill: 'local', billWhy: '整段跑在浏览器 Worker 里（/director/audio-smart-worker.js），不打服务端也不打上游' },
    /*
     * 这一颗是**有条件**花钱的，全条上独一份。
     * 前端先拿本地正则 `parseAudioCuts` 硬解（audio-edit-core.js:24-42），
     * 「12-30秒」那类写法一次都不烧；只有解析器抛出「请写明…」才回落到
     * POST edit/audio-plan 那条（server.ts:8075，gpt-5.6-sol + llmSpend.add）。
     * 所以配了价也只该收**真烧了的那一次**，不是每按一下。
     */
    { id: 'audio-custom', label: '自定义切分', tip: '用文字描述切分要求',
      bill: 'llm', billWhy: '本地正则解不动时才回落到 server.ts:8075 的 gpt-5.6-sol，有条件花钱' },
    { id: 'download', label: '下载', tip: '下载音频', icon: true, sep: true,
      bill: 'local', billWhy: '发一次已经生成好的文件' },
  ],
  script: [
    { id: 'regen', label: '重新生成', tip: '重新生成这份脚本',
      bill: 'llm', billWhy: 'run.ts 重跑脚本，按 LLM token 记账' },
    // 脚本卡浮条四颗，顺序同规格（script-v2-2026-09-24.md §1）：重新生成 | 批量生成分镜 | 批量生视频 | ⬇
    { id: 'sc-board', label: '批量生成分镜', tip: '按合成好的分镜提示词建一组分镜图生成器，建好后在画布上整组跑',
      bill: 'upstream', billWhy: '这一下只建组不下单；整组执行时按图片模型真扣点' },
    { id: 'sc-video', label: '批量生视频', tip: '按视频提示词建一组视频生成器，建好后在画布上整组跑',
      bill: 'upstream', billWhy: '这一下只建组不下单；整组执行时按视频模型真扣点' },
    { id: 'sc-csv', label: '下载', tip: '把镜头表导成 CSV 存到本地（带 BOM，Excel 直接开）。本地生成，不花点数', icon: true, sep: true,
      bill: 'local', billWhy: '拿卡上已有的镜头拼一段文本' },
  ],
  storyboard: [
    { id: 'imgset', label: '生成分镜', tip: '这是旧版分镜表的存量兼容卡，不再承载新脚本流程。请在脚本卡上按三阶段操作', soon: true,
      bill: 'upstream', billWhy: '存量兼容卡，按不动；真按下去是成批出图' },
    { id: 'sbcsv', label: '导出 CSV', tip: '把分镜导成 CSV 存到本地（带 BOM，Excel 直接开）。本地生成，不花点数', icon: true, sep: true,
      bill: 'local', billWhy: '拿库里已有的分镜拼一段文本' },
  ],
}

const GROUP_KEYS = CANVAS_TOOL_GROUPS.map((g) => g.key) as ToolGroup[]

export const isToolGroup = (v: unknown): v is ToolGroup =>
  typeof v === 'string' && (GROUP_KEYS as string[]).includes(v)

/** 这一组里有没有这颗 —— 后台写覆盖值之前先问它，别让库里长出条上根本没有的 id */
export const hasTool = (grp: ToolGroup, id: string): boolean =>
  CANVAS_TOOLS[grp].some((t) => t.id === id)

/**
 * **配得着价的那几颗**：`bill` 不是 `local` 的全在这儿，id → 它在哪一组。
 *
 * 存在的理由是**定价那条路只拿得到一个工具 id**（artifact 的 `params.tool`、
 * 报价请求里那个 `tool`），而覆盖值的主键是 `(grp, toolId)` ——
 * 这张表就是那一步的唯一翻译。
 *
 * 下面那句 `throw` 是**加载期的闸**，比任何脚本都早：
 * `download` / `full` 在三条上各有一份，主键才带着组；
 * 哪天有人给重名的其中一颗配上价，翻译就得在两组之间猜，而猜错就是收错钱。
 * 与其那时候悄悄猜，不如现在就起不来 —— 真要那么干，就得先给它一个组内唯一的 id。
 */
export const BILLABLE_TOOLS: ReadonlyMap<string, ToolGroup> = (() => {
  const m = new Map<string, ToolGroup>()
  for (const g of CANVAS_TOOL_GROUPS) {
    for (const t of CANVAS_TOOLS[g.key]) {
      if (t.bill === 'local') continue
      const had = m.get(t.id)
      if (had) throw new Error(`画布工具「${t.id}」在 ${had} 和 ${g.key} 两组里都要收钱，` +
        '而定价只按 id 认人 —— 给其中一颗换个唯一的 id')
      m.set(t.id, g.key)
    }
  }
  return m
})()

/** 这颗配得着价吗（`local` 的配不着）。后台那一屏和 PATCH 校验用的是同一句判断 */
export const billableTool = (id: string): ToolGroup | null => BILLABLE_TOOLS.get(id) ?? null

/**
 * 这颗现在配的是什么价。**服务端自己查库** ——
 * 报价那条路照 `/api/quote/nodes` 对影片设置的办法办（`server.ts:5377-5439`
 * 只从库里读、不信请求体）：**绝不让浏览器把倍率传上来**，
 * 否则改一行请求体就能给自己打骨折。
 *
 * `null` = 按上游，也就是没配过。`local` 那几颗永远是 `null`。
 */
export function toolPriceRule(toolId: unknown, prefs?: Map<string, CanvasToolPref>): ToolPriceRule | null {
  // Provider pricing is authoritative; saved local multipliers are retired.
  return null
}

/** 合并之后的一颗：名册那份 + 后台那份覆盖值 */
export interface ResolvedTool extends CanvasTool {
  /** 合出来的角标。名册不给默认值，所以**非空 = 后台配过**，不用再发一个 tagSet */
  tag: string
  /** 后台停用了 —— 条上不摆出来 */
  hidden: boolean
  /** 名字 / 说明是不是被后台顶过（后台那一屏拿它区分「占位符」和「写过的值」） */
  labelSet: boolean
  tipSet: boolean
  /** 竖线是后台按的，不是名册给的 —— 那一屏拿它区分「跟着名册」和「我按过」 */
  sepSet: boolean
  /**
   * 耗点那两栏，原样发给后台那一屏。**只发给管理员那条接口**，
   * `canvasToolbar()` 不带它 —— 画布那边一个字都不该知道价是怎么算的。
   */
  priceMode: string
  priceValue: number
}

/**
 * 一组的最终次序与文案。
 *
 * 排序口径跟 `model_prefs` 一样：**配过的按 sort 排在前，没配过的保持名册原序排在后。**
 * 上一版名册里新加的一颗（比如哪天补了「主体消除」）不会因为库里没有它就掉到中间，
 * 也不会把所有者排好的顺序顶乱。
 */
export function resolveGroup(grp: ToolGroup, prefs?: Map<string, CanvasToolPref>): ResolvedTool[] {
  const m = prefs ?? canvasToolPrefs.map()
  const list = CANVAS_TOOLS[grp].map((t, i) => {
    const p = m.get(`${grp}:${t.id}`)
    return {
      tool: {
        ...t,
        label: p && p.label ? p.label : t.label,
        tip: p && p.tip ? p.tip : t.tip,
        /* 角标整个是配出来的，名册里一颗默认值都没有 —— 空着就是不挂 */
        tag: p ? p.tag : '',
        /* 竖线是三态：-1 没配过就照名册，0/1 是所有者按过的 */
        sep: p && p.sep >= 0 ? p.sep === 1 : !!t.sep,
        hidden: !!p && p.hidden,
        labelSet: !!p && p.label !== '',
        tipSet: !!p && p.tip !== '',
        sepSet: !!p && p.sep >= 0,
        /* local 那几颗就算库里真存了价也一律当没配过 —— 它们根本不该有价，
           而「库里有、界面上配不着」是那种一年都发现不了的错账 */
        priceMode: '',
        priceValue: 0,
      } as ResolvedTool,
      /* 没配过的先占个位，下面按名册里它前一颗的位置补 */
      sort: p ? p.sort : NaN,
      i,
    }
  })
  /*
   * 没配过的那颗**跟在名册里它前一颗的后面**（前一颗也没配过就接着往前找；一颗都没配过的组照名册原序）。
   * 原来是一律排到最后：所有者把整条配过一遍之后，新加的按钮（10-27 的「转 3D」）会落在条的最右边、图标钮后面，
   * 而名册里它明明写在「深度图」旁边。配过的位置一颗不动，只有新来的照名册插进去。
   */
  let prev = -1
  for (const x of list) {
    if (Number.isNaN(x.sort)) x.sort = prev + 0.5 + x.i / 10000
    prev = x.sort
  }
  list.sort((a, b) => a.sort - b.sort || a.i - b.i)
  return list.map((x) => x.tool)
}

/**
 * 下发给画布的那一份 —— **只发画得着的**：停用的直接不出现，
 * 前端拿不到就画不出来，不用再在浏览器里判一次。
 *
 * 形状是「组 → id → 那颗」，因为 `nbarHTML` 是按 id 现查的（它那几段分支
 * 决定了某一颗这一次出不出，比如深度图卡上没有「深度图」），
 * 发数组让它自己转 map 等于每选中一张卡就转一次。
 */
export interface ToolbarEntry {
  sort: number
  label: string
  tip: string
  /**
   * **所有者真的写过这句说明**，而不是名册里那句默认的。
   *
   * 条上有两颗的说明是**现算的**：「重新生成」那句写的是脚本这会儿能不能跑，
   * 「导出 CSV」那句里带着这张卡现在有几镜。它们比名册里那句通用的准，
   * 所以默认值压不过它们 —— 但所有者亲手写的一句压得过。
   * 三层的次序是：**写过的 > 现算的 > 名册默认**，而这个布尔就是分开前两层的那一刀。
   * 名字没有这个问题（一颗都不是现算的），所以不发 labelSet。
   */
  tipSet: boolean
  tag: string
  sep: boolean
}

export function canvasToolbar(): Record<string, Record<string, ToolbarEntry>> {
  const prefs = canvasToolPrefs.map()
  const out: Record<string, Record<string, ToolbarEntry>> = {}
  for (const g of GROUP_KEYS) {
    const one: Record<string, ToolbarEntry> = {}
    resolveGroup(g, prefs).forEach((t, i) => {
      if (t.hidden) return
      one[t.id] = { sort: i, label: t.label, tip: t.tip, tipSet: t.tipSet, tag: t.tag, sep: !!t.sep }
    })
    out[g] = one
  }
  return out
}
