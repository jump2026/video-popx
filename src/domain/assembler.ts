import { resolve } from 'node:path'
import { config } from '../config.ts'
import { artifacts, assets } from '../db/index.ts'
import {
  COMPOSE_FRESH_TEXT, COMPOSE_STALE_TEXT, composeEdited, composeStale,
  hashComposeOut, promptTrackState,
} from './dirty.ts'
import { hasMentions, resolveMentions, SHOT_WORLD, slotsOf } from './mentions.ts'
import type { ResolvedPrompt, SlotGroup } from './mentions.ts'
import type { Asset, Film, Shot } from './types.ts'

/**
 * 提示词组装器 —— 整个系统的命门。
 *
 * **一条规则：资产只贡献「名字 + 参考图」，描述一个字都不进提示词。**
 *
 * 这条是 2026-08-10 改的，改之前是反过来的 ——
 * 每一镜把用到的每个资产的整段 `description` 展开进去，理由是「单一事实源」。
 * 拿真库数了才知道这条理由已经把系统压垮：344 次生成里，AI 写的核心中位数
 * 103 字，实际送出去的中位数 857 字、p90 2719 字、最长 4211 字；那条 4211 字的
 * 里面 AI 只占 55 字（1.3%），六个角色的描述占 2128 字，一个道具占 1108 字。
 * 而失败率随长度陡升：<1000 字 31%，2000–3000 字 **77%**；还有 4 条是被渠道
 * 直接按字数顶回来的（「提示词不能超过 4000 个字符」「最多 2000 字符」）。
 *
 * 所以连续性改由这两件事扛，不再靠复述文字：
 *   1. **参考图**：角色长什么样、场景在哪儿，靠附件里的图锚定 —— 图像模态本来就比
 *      文字准，重复描述反而给模型多一份可以自由发挥的余地；
 *   2. **AI 自己写的那句**：`imagePrompt` 就是最终提示词的主体，谁写就是谁的，
 *      服务端不替它补。风格该说的话，让写分镜表的人写进这一句里。
 *
 * 资产的名字还在（`【角色】林默、阿七`）—— 名字短、且提示词里点名的就是它，
 * 留着不花什么钱。描述留在资产库里给人和 AI 读，是**它们生成参考图时**的依据，
 * 不再逐镜复述一遍。
 *
 * 推论（很重要）：**没有参考图的资产，现在是彻底不起作用的**。
 * 改之前它至少还有文字在起作用，现在一点都没有 —— 所以 `unanchored` 这一列
 * 从「提醒」升级成了「这一镜必然做不对」，`generate.ts` 里出图前会先把它补掉。
 *
 * 静帧定死画面，视频只负责运动 —— 所以两段提示词的分工必须严格：
 * 画面提示词描述「看到什么」，运动提示词只描述「怎么动」。
 */

export interface AssembledImage {
  prompt: string
  /** 参考图绝对路径，送进图片模型的 attachments */
  referenceImages: string[]
  /** 参与组装的资产，UI 上标出来让人知道这一镜受谁影响 */
  usedAssets: Asset[]
  /**
   * 声明了、但一张参考图都没有的资产名。
   *
   * 这一列存在的理由：**没有参考图的资产是静默失效的**。
   * `usedAssets` 里照样有它，画布上那个节点也连着线 —— 一切看起来都对，
   * 只有 attachments 里少一张，而少的那张恰恰是「长得像谁」「在哪儿」的唯一图像锚。
   * 实测过一次：三镜都挂了同一个场景资产，因为它 refImages=0，三镜各自想象了一条街，
   * 风格对了但根本不是同一个地方，而全程没有任何提示。
   *
   * 资产描述让权之后这条更狠了：那时候它至少还有一段文字在起作用，
   * 现在提示词里只剩一个名字，等于**完全没起作用**。
   * 所以这里要把它抬到调用方看得见的地方，让人在花钱之前就知道锚是空的。
   */
  unanchored: string[]
}

export interface AssembledVideo {
  prompt: string
  /** 有台词时不能关同期声 */
  needsAudio: boolean
}

const abs = (p: string) => (p.startsWith('/') ? p : resolve(config.dataDir, p))

function section(label: string, body: string | undefined | null): string | null {
  const v = (body ?? '').trim()
  return v ? `【${label}】${v}` : null
}

function resolveAssets(shot: Shot, film: Film) {
  const characters = shot.characterIds
    .map((id) => assets.get(id))
    .filter((a): a is Asset => a !== null && a.kind === 'character')
  const props = shot.propIds
    .map((id) => assets.get(id))
    .filter((a): a is Asset => a !== null && a.kind === 'prop')
  const location = shot.locationId ? assets.get(shot.locationId) : null
  const style = film.styleAssetId ? assets.get(film.styleAssetId) : null
  return { characters, props, location, style }
}

/**
 * 组装静帧提示词。
 *
 * 进得来的只有两种东西：
 *   - **写分镜表的人自己填的字段**（画面、景别、动作、神情、场景标签、光线）——
 *     谁写就是谁的，服务端原样送出，不改写不扩写；
 *   - **资产的名字**（不是描述）。
 *
 * 资产的描述、风格的描述，一个字都不进来 —— 理由见文件头。
 */
export function assembleImagePrompt(shot: Shot, film: Film): AssembledImage {
  const { characters, props, location, style } = resolveAssets(shot, film)

  const core = shot.imagePrompt.trim() || shot.plotDescription.trim()
  /**
   * **付费档「智能合成」跑过的行，提示词原样送出，一个段都不往外包。**
   *
   * 这一行的 `imagePrompt` 那时候躺的是**成品**（`pipeline/compose.ts` 写的），
   * 不是「画面那一段的料」。再往外套 `【景别】【角色】【道具】…` 等于在一份
   * 结构完整的提示词外面再糊一层壳，两套结构互相打架 —— 成品里已经把景别、
   * 角色、光线写进正文了，外面那几段是同一件事的第二遍，而模型读到两遍会当成两件事。
   *
   * 参考图那一半**照旧**：合成改的是文字，不是这一镜挂了谁。
   * `unanchored` 也照旧报 —— 没有定妆照的资产在付费档下同样是空锚，
   * 甚至更要紧：成品里把长相写进了正文，模型会照着文字自由发挥得更起劲。
   */

  // 名字，不是描述。长相靠 referenceImages 里的图锚，不靠这儿复述一遍
  const names = (list: Asset[]) => list.map((a) => a.name.trim()).filter(Boolean).join('、')
  // 场景同理：地点给名字，`sceneTags` 是写分镜表的人自己填的，照原样带上
  const sceneBits = [location?.name.trim(), shot.sceneTags.trim()].filter(Boolean).join('；')
  // 道具对称：资产名 + 那一列关键词串。`propTags` 以前一个字都没进过提示词
  const propBits = [names(props), shot.propTags.trim()].filter(Boolean).join('；')
  /*
   * 第 1 段「镜头规格」= 景别 + 机位 +（可选）时长 ——
   * 机位和景别是同一类取景决策，并进来。
   */
  const framing = [shot.shotSize.trim(), shot.cameraAngle.trim(), shot.durationSeconds > 0 ? `${shot.durationSeconds} 秒` : '']
    .filter(Boolean).join('，')
  /*
   * 动作和神情**没有自己的段**了，折进「画面内容」。
   *
   * 单开两个段头没有判据；而「把这两列的内容丢掉」又是真丢信息（表里它们是填了的）。
   * 折进正文两头都不欠：段结构不变，内容一个字不少。
   */
  const content = [core, shot.characterAction.trim(), shot.emotion.trim()].filter(Boolean).join('；')

  /*
   * 段的名字和**次序**（十段）：
   *
   *   镜头规格 / 画面内容 / 角色 / 场景 / 道具 / 光影氛围 / 运镜 / 对白与旁白 / 声音 / 视觉风格
   *
   * 2026-08-31 之前是另一套次序、另一套段名，而且**静帧这条路上没有运镜、
   * 没有对白、没有声音这三段**。那三段在静帧上看着"没用"，照样发。
   * 顺序本身也不是随手排的：视频那条把景别、光影从第 1、第 6 沉到第 9、第 10，
   * 图片这条把景别提到第 1 —— 同一个模板换段落顺序。
   */
  const lines = shot.promptMode === 'ai' && shot.imagePrompt.trim() ? [shot.imagePrompt.trim()] : [
    section('镜头规格', framing),
    section('画面内容', content),
    section('角色', names(characters)),
    section('场景', sceneBits),
    section('道具', propBits),
    section('光影氛围', shot.lightingAndAtmosphere),
    section('运镜', shot.cameraMovement),
    section('对白与旁白', speech(shot)),
    section('声音', shot.audioEffects),
    // 风格也只给名字。风格资产没有参考图（`styleOnly`），所以它现在只剩这一点分量 ——
    // 要让风格真的起作用，就把那句话写进 `imagePrompt` 里，手册 §3 写了这件事
    section('视觉风格', style?.name),
    // 明确排除会破坏「单帧可动画」前提的产物。
    // 和 `compose.ts` 的 HOUSE_IMAGE_LINE 同一句话、同一个理由
    '【要求】单一连续画面的电影剧照，不要分格、不要拼图、不要字幕文字水印、不要画框边框。',
  ].filter((l): l is string => l !== null)

  const usedAssets = [...characters, ...props, ...(location ? [location] : []), ...(style ? [style] : [])]

  return {
    prompt: lines.join('\n'),
    // 顺序即优先级：模型的 attachments 有上限，排在后面的会被截掉。
    // **改这个顺序就得同步改下面的 `shotRefs`** —— 提示词里 `{{Image 2}}` 落到第几张，
    // 算的就是这两处的对应关系；漂了之后是花钱换回一张改错了对象的图。
    // 本镜专用参考帧排最前（它定构图，比资产参考图更具体），然后是角色（长得像谁，
    // 漂了最刺眼），道具、场景次之。
    // 去重但保序 —— 同一张图被两个资产共用时送两遍只是白占附件位。
    referenceImages: [
      ...new Set(
        [
          ...(shot.referenceImage ? [shot.referenceImage] : []),
          ...characters.flatMap((c) => c.refImages),
          ...props.flatMap((p) => p.refImages),
          ...(location?.refImages ?? []),
          // 这里**故意**没有 style：风格样板画的是什么完全随机，送进去等于多给一条
          // 无关的视觉线索。理由和取舍写在 `run.ts` 的 `styleOnly` 上，别再加回来。
          // （`asset portrait` 那句「之后每一镜自动带上」对风格是假的 —— 要修的是那句话。）
        ].map(abs),
      ),
    ],
    usedAssets,
    // 风格不算：它本来就只走文字通道，没有参考图是正常状态，报出来是假警告。
    unanchored: usedAssets.filter((a) => a.kind !== 'style' && a.refImages.length === 0).map((a) => a.name),
  }
}

/** 这一镜「指得着」的一样东西 —— 提示词里 `{{Image N}}` / `{{Node "…"}}` 能落到的那些 */
export interface ShotRef {
  /** 资产 id；本镜专用参考帧没有资产，借用镜头 id */
  id: string
  /** 资产名。参考帧没有名字，所以是 null —— 它只能按 `{{Image N}}` 的编号指 */
  name: string | null
  label: string
  /** 它贡献给 `referenceImages` 的**第一张**（绝对路径）。不出图就是 null */
  file: string | null
}

/**
 * 这一镜挂着的素材，**顺序和 `assembleImagePrompt` 的 `referenceImages` 严格一致**。
 *
 * 存在的理由：分镜表那条路上的 `{{Image 2}}` / `{{Node "林夏"}}` 得知道「第 N 样」
 * 对应最终附件里的第几张，而算这件事的唯一依据就是上面那个数组的排法。
 * 所以它长在这儿，不长在 `generate.ts` —— **动上面那个数组的顺序时，这儿要一起动**，
 * 隔着一个文件的话，改的人看不见它，而漂了之后的症状是
 * 「把图 2 的外套换成风衣」改的是另一张图，钱照花、错得静悄悄。
 *
 * 一个资产可能贡献好几张定妆照，这儿只记第一张 —— `slotsOf` 要的就是第一张，
 * 它自己会去 `referenceImages` 里查这张排第几（去重、多图那两种错位都在它那儿处理）。
 *
 * 风格资产带进来是**故意的**：它有 id 有名字，指得着；只是它一张图都不送
 * （见上面那段「这里故意没有 style」），于是 `file` 查不到位置、`slot` 为 null，
 * 落到「不是会被送出去的素材，已按名字写进提示词」那一支。
 * 不带的话，用户 @ 了风格，我们回一句「这一镜没挂这个素材」—— 那是句假话。
 */
export function shotRefs(shot: Shot, film: Film): ShotRef[] {
  const { characters, props, location, style } = resolveAssets(shot, film)
  const of = (a: Asset): ShotRef => ({
    id: a.id,
    name: a.name.trim() || null,
    label: a.name.trim() || '没名字的资产',
    file: a.refImages[0] ? abs(a.refImages[0]) : null,
  })
  return [
    ...(shot.referenceImage
      ? [{ id: shot.id, name: null, label: '本镜参考帧', file: abs(shot.referenceImage) }]
      : []),
    ...characters.map(of),
    ...props.map(of),
    ...(location ? [of(location)] : []),
    ...(style ? [of(style)] : []),
  ]
}

/**
 * 分镜表这条路上的 `{{Image N}}` / `{{Node "林夏"}}` —— 翻译成模型听得懂的话。
 *
 * **2026-08-25 之前这条路根本不解析。** `hasMentions` 那一整段只长在画布的 `run.ts` 上，
 * 花括号写进 `imagePrompt` 就原样进模型：画面里可能真写着「Image 2」，
 * 而提示词框里看着一切正常，钱花完才看见。这是个既有洞、对 `{{Image N}}` 一样漏，
 * 不是新令牌带出来的。
 *
 * 解析的是**组装完的整句**而不是逐个字段 —— 于是 `imagePrompt`、`plotDescription`、
 * `characterAction`、`emotion`、`sceneTags`、`lightingAndAtmosphere` 一趟全覆盖，
 * 将来加一列也不用回来补。
 *
 * 放在这个文件而不是 `generate.ts`，是因为**预览也得走它**（见 `previewPrompts`）：
 * 一份在预览、一份在下单，两份迟早不一样，而不一样的那天没人会发现 ——
 * 预览页写着一句、真送出去的是另一句，比不给预览更坏。
 *
 * 它自己不抛异常，和 `resolveMentions` 一样把「该不该拦」当数据回给调用方：
 * 下单那条（`generate.ts`）在花钱之前抛，预览那条只是把话显示出来。
 *
 * @param groups 真正会送出去的附件。静帧是一组「图」；生视频这条路一张都不送
 *   （首帧走 `first_frame` 字段，不是附件），传空数组 —— 指得着的照样认得出来，
 *   只是都落在「不会被送出去」那一支，换成名字写进句子、附一条提示、照跑。
 */
export function resolveShotMentions(
  prompt: string,
  shot: Shot,
  film: Film,
  groups: readonly SlotGroup[],
): ResolvedPrompt {
  if (!hasMentions(prompt)) return { prompt, notes: [], errors: [] }
  const slots = slotsOf(shotRefs(shot, film), groups, (u) => u.file, (u) => u)
  // 运镜预设是画布节点上的清单，分镜表这边没有 —— 传空数组，`{{CameraPreset N}}` 会被摘掉
  // 并说一声。这条路的运镜走 `cameraMovement` 那一列，从来不走令牌
  return resolveMentions(prompt, slots, [], SHOT_WORLD)
}

/**
 * 静帧那一组附件的称呼。
 *
 * 拎出来是因为「图」这个字要在两处一致：下单那条（`generateStill`）和预览那条
 * （`previewPrompts`）。两边各写一个字面量的话，改一处就等于让预览又开始骗人。
 * 生视频这条路不送附件，所以用不上它。
 */
export const IMAGE_GROUP = (files: readonly string[]): SlotGroup[] => [{ unit: '图', files }]

/**
 * 组装运动提示词。
 *
 * 关键：first_frame 模式下首帧已经承载了全部画面信息，
 * 这里再复述一遍外貌和场景反而会让模型「重新想象」，引起漂移。
 * 所以只说动作、运镜、声音。
 *
 * @param anchor 这一单靠什么锚画面。`first` = 有首帧，优先用 `imageToVideoMotionPrompt`
 *   —— 分两条存的理由见 `types.ts`：有首帧和没首帧要说的话不一样，
 *   一句话满足不了两边。没填就退回 `motionPrompt`，所以不填的人什么都不用改。
 *   `refs` = 参考模式（图片参考 / 全能参考），有画面但没有第 0 帧；`none` = 纯文生。
 */
export type VideoAnchor = 'first' | 'refs' | 'none'

/**
 * **不要背景音乐靠这一句，不靠关声音**（2026-10-07）。
 *
 * 画布规矩是「同期声默认开、背景音乐不加」，两件事分开管（规矩 35；编排 `prompt-video.md` 的「声音」那条
 * 末尾写「不加背景音乐。」）。分镜这条路原来一句都不写，又在没台词时把整条音轨关掉 ——
 * 环境声、音效跟着没了，背景音乐倒没人管。声音那头改到 generate.ts 的 wantAudio，这头补这一句。
 *
 * 这一镜自己写了要音乐（音效 / 旁白 / 运动描述里提到音乐、配乐、某种曲子），就不补 —— 那是他要的。
 * 判据宁宽勿严：漏补只是回到原来的样子，补错是跟他写的那句打架。
 */
export const NO_BGM = '不加背景音乐。'
const MUSIC = /音乐|配乐|bgm|乐曲|爵士|摇滚|钢琴曲|交响|歌/i

/**
 * 一段视频提示词末尾补「不加背景音乐。」—— 提到了音乐（要的或者已经写了不要的）就原样返回。
 * 分镜接口（这个文件）和用户 AI / CLI 写的视频卡（card-writes.ts）共用同一个判据，2026-10-08 收进来。
 */
export function withNoBgm(prompt: string): string {
  const t = prompt.trimEnd()
  if (!t || MUSIC.test(t)) return prompt
  return /[。！？.!?]$/.test(t) ? `${t}${NO_BGM}` : `${t}。${NO_BGM}`
}

export function assembleVideoPrompt(
  shot: Shot,
  film: Film,
  anchor: VideoAnchor = 'first',
): AssembledVideo {
  const hasFirstFrame = anchor === 'first'
  const written = hasFirstFrame
    ? shot.imageToVideoMotionPrompt.trim() || shot.motionPrompt.trim()
    : shot.motionPrompt.trim()
  /**
   * 兜底那句是给「就是不动」的镜头留的，**不是给「没人写过」的镜头留的**。
   * 两种情况在这儿长得一模一样，所以分不出来的那一半交给下单前那道闸去挡：
   * `run.ts` 的 runVideo 里，三格全空且上游也没文本就拒绝下单（2026-08-31 的现场
   * 和为什么在那儿写着）。这儿照旧兜底，因为 preview_prompt、手编档、
   * 拼片预览都会走到这一行，那些地方拒绝没有意义。
   */
  const motion = written || shot.characterAction.trim() || '画面保持稳定，仅有轻微自然动态。'

  /**
   * 同静帧那条：合成过的行原样送出。
   *
   * 这儿更要紧一点 —— 七段式里**自带**运镜、台词、音效和「输出约束」，
   * 而下面那份会再拼一遍 `【运镜】【台词】【声音】` 和一句【要求】。
   * 尤其那句「保持首帧的人物长相、服装、场景与光线不变」跟七段里逐块的
   * 「约束 / 禁止」是同一件事说两遍，措辞还不一样 —— 模型只会挑一个听。
   *
   * `needsAudio` 照旧从字段算，不从成品里猜：有没有台词是**这一行**说的，
   * 不是提示词长什么样说的。
   */
  const wantsMusic = MUSIC.test([written, shot.audioEffects, shot.voiceover].join('\n'))
  if (shot.promptMode === 'ai' && written) {
    return {
      prompt: wantsMusic ? written : `${written}\n${NO_BGM}`,
      needsAudio: Boolean(speech(shot).trim() || shot.voiceover.trim() || shot.audioEffects.trim()),
    }
  }

  const { characters, props, location, style } = resolveAssets(shot, film)
  const names = (list: Asset[]) => list.map((a) => a.name.trim()).filter(Boolean).join('、')
  const sceneBits = [location?.name.trim(), shot.sceneTags.trim()].filter(Boolean).join('；')
  const propBits = [names(props), shot.propTags.trim()].filter(Boolean).join('；')
  const framing = [shot.shotSize.trim(), shot.cameraAngle.trim()].filter(Boolean).join('，')

  /*
   * 段名和**次序**（十一段）：时序规格 / 画面内容 / 角色 / 场景 / 道具 / 运镜 / 对白与旁白 / 声音 /
   * 景别 / 光影氛围 / 视觉风格。
   *
   * **和图片那条比，景别从第 1 沉到第 9、光影从第 6 沉到第 10、运镜从第 7 提到第 6** ——
   * 这是刻意排的：视频多半从首帧生成，景别和光影已经被首帧定死了，
   * 放在开头只会跟运动指令抢注意力；运镜是视频独有的，所以往前提。
   *
   * 2026-08-31 补齐的是**中间那七段**。在这之前只发运镜 / 运动 / 台词 / 旁白 /
   * 声音，角色、场景、道具、景别、光影、视觉风格一个字都不提 —— 有首帧时那是对的
   *（首帧已经承载了这些，复述反而让模型重新想象），**没首帧（文生视频 / 参考模式）时
   * 那是在丢信息**。
   * 不分首帧与否，一律发这十一段，靠的正是上面那个次序来避免抢注意力。
   */
  const lines = [
    /**
     * 秒数进提示词。模型是按提示词里写了多少事去分配这几秒的：
     * 参数里的 8 秒它看不见，提示词里的「8 秒」它看得见。
     *
     * 2026-08-30 补进来时它叫【时长】、排在最末；2026-08-31 改成【时序规格】、排第 1
     * （这一段只有时长，景别不在这儿）。
     *
     * 写的是分镜行上的秒数。**它可能不是最终下单的那个数**
     * （模型只认 4/6/8 时 `resolveMotion` 会吸档），那条缝由回传的
     * `NodeRunResult.notes` 补 —— 被改了要让写这张表的人知道，而不是在这儿偷偷改。
     */
    shot.durationSeconds > 0 ? `【时序规格】${shot.durationSeconds} 秒` : null,
    section('画面内容', motion),
    section('角色', names(characters)),
    section('场景', sceneBits),
    section('道具', propBits),
    section('运镜', shot.cameraMovement),
    section('对白与旁白', speech(shot)),
    section('声音', shot.audioEffects),
    section('景别', framing),
    section('光影氛围', shot.lightingAndAtmosphere),
    section('视觉风格', style?.name),
    /**
     * 这一句原来不分模式，一律写「保持首帧的……不变」。
     * 参考模式下没有首帧，那句话是在让模型去锚一个不存在的东西 ——
     * 用户拿表情表 + 场景图跑图片参考，回来的是表情表在动，这句话是帮凶之一。
     * 三种锚点说三种话，一句都不编：没锚点时**不提**长相服装场景，
     * 因为那时候「保持不变」根本没有指涉物。
     */
    anchor === 'first'
      ? '【要求】保持首帧的人物长相、服装、场景与光线不变，单镜头连续拍摄，不要转场、不要剪辑、不要画面跳变。'
      : anchor === 'refs'
        ? '【要求】人物长相与服装以参考图为准，场景以参考图为准，单镜头连续拍摄，不要转场、不要剪辑、不要画面跳变。'
        : '【要求】单镜头连续拍摄，不要转场、不要剪辑、不要画面跳变。',
  ].filter((l): l is string => l !== null)
  if (!wantsMusic) lines[lines.length - 1] += NO_BGM

  return {
    prompt: lines.join('\n'),
    needsAudio: Boolean(speech(shot).trim() || shot.voiceover.trim() || shot.audioEffects.trim()),
  }
}

/**
 * 「对白与旁白」这一段 —— 拆过句的按「谁：说什么」逐行写，没拆过的用原来那一整段，
 * 末尾接上 `voiceover` 那一列。
 *
 * **台词和旁白合成一段、旁白用 `[旁白]` / `[旁白·{speaker}]` 前缀。**
 * 原来是【台词】【旁白】两段、画外音写成「谁（画外）」。
 */
function speech(shot: Shot): string {
  const voiced = (who: string) => (who ? `[旁白·${who}]` : '[旁白]')
  const lines = shot.dialogueLines.length
    ? shot.dialogueLines.map((l) => {
        const who = l.characterRef ? (assets.get(l.characterRef)?.name ?? l.characterRef) : ''
        const label = l.kind === 'voiceover' ? voiced(who) : who
        return label ? `${label}：${l.text}` : l.text
      })
    : shot.dialogue.trim()
      ? [shot.dialogue.trim()]
      : []
  const vo = shot.voiceover.trim()
  return [...lines, vo ? `${voiced('')}：${vo}` : ''].filter(Boolean).join('\n')
}

/**
 * 供 UI 预览：这一镜实际会送出去的两段提示词长什么样。
 *
 * 有没有首帧要**当场查**，不能默认有：没出图的那一镜走的是文生视频那条路，
 * 用的是 `motionPrompt` 而不是 `imageToVideoMotionPrompt`。
 * 预览页写着一句、真送出去的是另一句，比不给预览更坏。
 */
export function previewPrompts(shot: Shot, film: Film) {
  const image = assembleImagePrompt(shot, film)
  // 分镜表这一路只有「有静帧」和「没静帧」两种，没有参考模式（那是画布节点的连法）
  const video = assembleVideoPrompt(shot, film, artifacts.selected(shot.id, 'image', null) ? 'first' : 'none')

  /*
   * 令牌也得在这儿翻一遍，理由就是上面那句「预览页写着一句、真送出去的是另一句」——
   * 2026-08-25 之前这儿正在犯它：预览显示 `{{Node "林夏"}}`，真送出去的是「图 1」。
   * 走的是和 `generateStill` / `generateMotion` **同一个函数**，不是照着写一遍。
   */
  const im = resolveShotMentions(image.prompt, shot, film, IMAGE_GROUP(image.referenceImages))
  const vi = resolveShotMentions(video.prompt, shot, film, [])
  const stale = composeStale(shot)
  return {
    /**
     * 这一行现在是哪一档，以及（付费档才有的）那段成品还配不配得上这一行。
     *
     * 摆进预览的返回值里，是因为四个面（网页分镜行、`pop prompt`、画布 Agent 的
     * `preview_prompt`、HTTP 随 shot 下发的那份）读的都是这一个函数 ——
     * 各自算一遍的话，同一镜在四个地方会给出四种说法。
     * 那两句话抠在 `dirty.ts`，四个面共用。
     */
    promptMode: shot.promptMode,
    composeStale: stale,
    composeNote: shot.promptMode === 'ai' ? (stale ? COMPOSE_STALE_TEXT : COMPOSE_FRESH_TEXT) : '',
    /**
     * 这段成品被人手改过没有。merge 档保住的就是它，界面上也要说一句 ——
     * 不说的话，「重新合成」按下去会把他自己写的那版冲掉，而他事先看不到任何提醒。
     */
    composeEdited: composeEdited(shot),
    /**
     * 两段各自的四档状态（未生成 / 已生成 / 需重算 / 合成中）。
     * `generating` 不在这儿判 —— 那是进程状态，由 `compose.ts` 的在跑清单叠上去。
     */
    promptStates: {
      image: promptTrackState(shot, im.prompt),
      video: promptTrackState(shot, vi.prompt),
    },
    /**
     * 「我保存的时候，库里还是我打开时看到的那一版吗」——
     * 面板里那两个框是自动保存的（500ms 防抖），而同一镜可能同时开在
     * 网页、画布、别人的浏览器上。指纹随预览一起下发，保存时带回来，对不上就拒绝写，
     * 界面显示 `dirty.ts` 的 PROMPT_CONFLICT_TEXT。
     *
     * 算的是**行上那三列的原文**，不是上面 `im.prompt` / `vi.prompt` —— 那两个是
     * 拼出来的、令牌翻译过的成品，免费档每次渲染都可能不一样，拿它当指纹会一直误报冲突。
     */
    fingerprint: hashComposeOut(shot),
    image: im.prompt,
    imageReferences: image.referenceImages,
    usedAssets: image.usedAssets.map((a) => ({ id: a.id, kind: a.kind, name: a.name })),
    video: vi.prompt,
    /**
     * 引用解析时说的话。**`mentionErrors` 非空 = 这一镜现在跑不了**，
     * `POST /still` / `/motion` 会在下单之前抛同样这几句 —— 一个点都不会扣。
     *
     * 和 `unanchored` 摆在一起是有道理的：两条都是「花钱之前就该知道」的事，
     * 而它们的区别正好是「会不会拦」——锚是空的照跑（只是会做不对），
     * 指不明白直接不跑（因为猜错就是花钱换回一张改错了对象的图）。
     */
    mentionNotes: [...im.notes, ...vi.notes],
    mentionErrors: [...im.errors, ...vi.errors],
    // `unanchored` 原本算出来之后在这儿被丢掉了 —— 上面 `AssembledImage` 那段注释
    // 写着「要把它抬到调用方看得见的地方，让人在花钱之前就知道锚是空的」，
    // 而这里正是唯一那个「花钱之前」的界面，反倒是全工程唯一一处把它算完扔掉的地方。
    // 2026-08-20 补上，三个入口（CLI `pop prompt`、`/api/shots` 下发、画布 Agent
    // 的 `preview_prompt`）一起拿到。
    unanchored: image.unanchored,
  }
}
