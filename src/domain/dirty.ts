import { createHash } from 'node:crypto'
import type { PromptState, PromptTrackState, Shot } from './types.ts'

/**
 * 「这一镜已经出过的画面，还配不配得上现在这一行」。
 *
 * 行上有 `textHash` / `payloadHash` 和 `imagePromptState` /
 * `videoPromptState`，四个字段合起来干这一件事。
 * **含义按这条管线定**：
 *
 * 最终提示词是**跑的时候现拼的**（`assembler.ts`），
 * 永远跟得上，脏不了 —— 真正会跟不上的是**已经跑出来的那张图**。
 * 所以这四个字段回答的是「产物还新鲜吗」。
 *
 * 这件事只记在一个地方 —— 行上。节点要显示就来行上读。
 *
 * ## 一个哈希 + 一个状态，怎么不互相打架
 *
 * `textHash` 存的是**上次同步那一刻**的哈希，编辑时**不动它**；
 * 状态则每次写入都重算：`textHash` 和此刻这一行的哈希相等就是 `synced`，否则 `none`。
 *
 * 这样「改坏了又改回来」会自动回到 `synced` —— 内容一模一样，凭什么还算脏。
 * 反过来，如果编辑时顺手把 `textHash` 更新掉，那改回来也回不去了。
 *
 * 空 `textHash` = 从没同步过，恒为 `none`。这就是状态字段不能省的原因：
 * 「从没生成过」和「生成过又改回来了」两种情况，光看哈希是一样的。
 *
 * 这个模块**一行数据库都不碰**，理由同 `modes.ts`：`db/index.ts` 要在建表之前用它。
 */

/** 8 位十六进制 */
function h8(parts: unknown[]): string {
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 8)
}

/**
 * 喂静帧的那些字段。跟 `assembler.ts` 的 `assembleImagePrompt` 读的是同一批 ——
 * 那边少读一个字段，这边就得跟着删，否则会为一个根本不影响画面的改动报脏。
 *
 * 影片级的东西（风格资产、画幅、模型）**不算**：那是整片的事，
 * 改一次会把所有镜头一起标脏，而用户改的明明只是全局设置。
 */
export function hashImageSide(s: Shot): string {
  return h8([
    s.imagePrompt, s.plotDescription, s.shotSize, s.cameraAngle, s.characterAction,
    s.emotion, s.sceneTags, s.propTags, s.lightingAndAtmosphere,
    s.characterIds, s.locationId, s.propIds, s.referenceImage,
    // 2026-08-31 加的四样：静帧提示词补了【运镜】【对白与旁白】
    //【声音】三段，第 1 段【镜头规格】里还带了秒数。
    // 上面那句「那边少读一个字段这边就得跟着删」反过来也成立 —— 多读了就得跟着加，
    // 否则改了运镜、改了台词，已经出过的那张图不会翻脏
    s.cameraMovement, s.dialogue, s.dialogueLines, s.voiceover, s.audioEffects,
    s.durationSeconds,
  ])
}

/**
 * 喂视频的那些字段，对应 `assembleVideoPrompt`。`characterAction` 两边都算，它确实两边都读。
 *
 * 末尾那个 `textHash` 不是笔误：视频是拿静帧当首帧跑出来的，
 * **改了图那侧再重出一次图，已经跑好的视频就配不上新首帧了**。
 * 把静帧那侧的盖章戳记进视频的哈希，这层依赖就自己成立了 ——
 * 光改行不会翻脏（改行只动状态不动戳），改完又重出图才会。
 *
 * 照不到的一格：**参数一个字没改、纯粹再抽一次图**。戳记算的是内容，
 * 内容没变戳记就没变，视频还是 `synced`，可那张首帧确实换人了。
 * 要接这一格得把产物 id 也算进去，而产物 id 一进哈希，「改回去还能回到 synced」
 * 就没了 —— 拿一个天天用的行为换一个边角，不值。
 */
export function hashVideoSide(s: Shot): string {
  return h8([
    s.motionPrompt, s.imageToVideoMotionPrompt, s.cameraMovement, s.characterAction,
    s.dialogue, s.dialogueLines, s.voiceover, s.audioEffects, s.durationSeconds,
    // 2026-08-31 加的七样：视频提示词补齐了角色 / 场景 / 道具 / 景别 /
    // 光影氛围 / 视觉风格。同上，读了就得算进来
    s.shotSize, s.cameraAngle, s.sceneTags, s.propTags, s.lightingAndAtmosphere,
    s.characterIds, s.locationId, s.propIds,
    s.textHash,
  ])
}

const state = (stamped: string, now: string): PromptState =>
  stamped !== '' && stamped === now ? 'synced' : 'none'

/**
 * 每次写行都过一遍：哈希原样留着，两个状态按当下重算。
 *
 * 故意**不**在这里更新哈希 —— 更新哈希是「同步」这个动作的事，见 `stampSynced`。
 */
export function restate(s: Shot): Shot {
  return {
    ...s,
    imagePromptState: state(s.textHash, hashImageSide(s)),
    videoPromptState: state(s.payloadHash, hashVideoSide(s)),
  }
}

/**
 * 产物跑出来了：把这一刻的哈希盖上去，于是这一行变成「已同步」。
 *
 * @param side 图跑完了盖 `image`，视频跑完了盖 `video`。分开盖是因为它俩常常不同时 ——
 *   改一句台词只该让视频变脏，静帧不该跟着掉档。
 */
export function stampSynced(s: Shot, side: 'image' | 'video'): Shot {
  const next: Shot = { ...s }
  if (side === 'image') next.textHash = hashImageSide(s)
  else next.payloadHash = hashVideoSide(s)
  return restate(next)
}

/**
 * ## 付费档那一份「成品提示词」还配不配得上现在这一行
 *
 * 上面三个哈希管的是**产物**（图 / 视频跟不跟得上行），这一个管的是**提示词本身**。
 *
 * 为什么原来不需要、现在需要：原来的判断是「提示词不用标脏，现拼永远最新」——
 * 那句话只对免费档成立。跑过一次「智能合成」之后，`imagePrompt` / `motionPrompt`
 * 里躺的是一段**冻住的字**，改景别改台词都不会动它一个标点。
 * 没有这一格的话，用户改完行、直接出图，花的钱买回来的是照旧本写的画面，
 * 而界面上没有任何地方提过一句 —— 下面那两句话拦的就是这件事。
 *
 * 算的是**送进模型的那些格子**（`domain/compose.ts` 的 `toComposeIn` 读哪些就是哪些），
 * 不含 `imagePrompt` / `motionPrompt` —— 那两条是这一发的**产出**，
 * 把产出算进指纹的话，写回去的那一刻自己就把自己标脏了。
 *
 * 照不到的一格：**资产的描述被改了**（送进模型的是名字 + 描述，这儿只算 id）。
 * 跟 `hashImageSide` 同一个取舍，理由也一样 —— 一个角色描述改一个字就把全片
 * 每一镜标脏，噪声压过信号。
 */
export function hashComposeSide(s: Shot): string {
  return h8([
    s.durationSeconds, s.plotDescription, s.shotSize, s.cameraAngle, s.cameraMovement,
    s.characterAction, s.emotion, s.sceneTags, s.lightingAndAtmosphere, s.audioEffects,
    s.dialogue, s.characterIds, s.locationId, s.propIds,
  ])
}

/**
 * 这一行的成品提示词过期了没有。免费档恒 false —— 现拼的东西过不了期。
 *
 * 空 `composeHash` 也算不过期：那是 2026-08-30 加这一列之前合成的老行，
 * 我们不知道它当时的输入长什么样。**把「不知道」显示成「已过期」是在造谣**，
 * 而这条谣的代价是让人白花一次合成的钱。
 */
export function composeStale(s: Shot): boolean {
  return s.promptMode === 'ai' && s.composeHash !== '' && s.composeHash !== hashComposeSide(s)
}

/**
 * 单镜级的脏 / 净两句话。
 *
 * 抠成常量是因为它要在四个地方说：网页的分镜行、`pop prompt`、画布 Agent 的
 * `preview_prompt`、HTTP 随 shot 下发的那一份。抄四遍的话迟早四种说法，
 * 而 CLAUDE.md 那条「口径也要同步」管的正是这个。
 */
export const COMPOSE_STALE_TEXT = '分镜改过了，先重新合成提示词再生成'
export const COMPOSE_FRESH_TEXT = '和分镜一致，可以直接生成'

/**
 * ## 那段成品**被人手改过**没有
 *
 * 上面 `hashComposeSide` 算的是**送进模型的输入**，这一个算的是**模型写出来的产出**。
 * 两个哈希回答两件事，谁也替不了谁：
 *   输入对不上 → 行改了，字过期了（`composeStale`，界面上是「需重算」）；
 *   产出对不上 → **字被人改了**（`composeEdited`，merge 档要保住的就是它）。
 *
 * 为什么是 merge 档非有不可的一格：「批量重算提示词」要能串行重算所有镜头的提示词，
 * 同时**保留手编版**（merge 模式）。
 * 要「保留手编版」，先得认得出哪一版是手编的 —— 没有这一格的话，
 * merge 和不 merge 跑出来一模一样，那个开关就是个摆设。
 *
 * 三条一起算（静帧 + 两条运动），因为 `writeComposed` 是三条一起写的：
 * 只算静帧的话，用户只改了运动那一段就认不出来。
 */
export function hashComposeOut(s: Shot): string {
  return h8([s.imagePrompt, s.motionPrompt, s.imageToVideoMotionPrompt])
}

/**
 * 这一行的成品提示词被人手改过没有。
 *
 * 空 `composeOutHash` 一律算「没改过」，跟 `composeStale` 那条「空 = 不知道」的取舍
 * **方向正好相反**，故意的：
 *   那边把「不知道」当成过期，代价是让人白花一次合成的钱 → 所以不能；
 *   这边把「不知道」当成手编，代价是 merge **永远跳过**这一行、用户再也重算不了它，
 *   而且他看不出为什么 → 更不能。多算一次只是多花一点 token，认错了是死锁。
 */
export function composeEdited(s: Shot): boolean {
  return s.promptMode === 'ai' && s.composeOutHash !== '' && s.composeOutHash !== hashComposeOut(s)
}

/**
 * 单条提示词（静帧 / 运动各一条）在界面上的四档状态。
 *
 * 四个词：未生成 / 已生成 / 需重算 / 合成中。别在各处换说法 ——
 * 分镜行上那一格、面板里两段各自的徽标、批量窗里的行，读的都是这一个函数，
 * 各自判一遍就是四种说法。
 *
 * `generating` 不在这儿算：那是「此刻有没有一发在跑」，属于进程状态不属于行状态，
 * 由 `compose.ts` 那张在跑清单叠加上去。
 */
export function promptTrackState(s: Shot, text: string): PromptTrackState {
  if (!text.trim()) return 'none'
  return composeStale(s) ? 'stale' : 'synced'
}

/**
 * 徽标上那四个词，和「需重算」那一档的完整说明。
 *
 * `PROMPT_STALE_HINT` 跟 `COMPOSE_STALE_TEXT` 是**两句不同的话**，不是重复：
 * 那一句挂在分镜行和 `pop prompt` 上，
 * 这一句是徽标自己的 title。
 */
export const PROMPT_STATE_TEXT: Record<PromptTrackState, string> = {
  none: '未生成', synced: '已生成', stale: '需重算', generating: '合成中',
}
export const PROMPT_STALE_HINT = '脚本改过了，看看最终提示词要不要重新合成'

/**
 * 编辑器保存那两条回话：别处先改了（指纹对不上）/ 存失败。
 *
 * 放在这儿而不是 `web/page.ts` 里，是因为**服务端也要说这句** ——
 * `PUT /api/shots/:id/prompt` 指纹对不上时就把它放进回包，
 * 让 HTTP 面（用户自带的 AI）和界面听到的是同一句话。
 * 抄两份的话，改一句就只改得动一处。
 */
export const PROMPT_CONFLICT_TEXT = '这段刚在别处改过，重新打开再编辑'
export const PROMPT_SAVE_FAILED_TEXT = '保存失败，请重试'
