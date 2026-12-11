import { LlmError, respond, type LlmUsage } from '../gateway/llm.ts'

/**
 * 付费档「智能合成」。
 *
 * 分镜行上有个「生成方式」开关，两档：
 *
 *   - **自动拼接**：浏览器里现拼，不花钱。段头固定、空字段整段丢掉、资产只出 `@名字`。
 *     这一档在 `domain/assembler.ts`。
 *   - **智能合成**：服务端打一发模型，写出**成品**提示词。视频那条是七段式，
 *     每一段里还有「禁止」负面清单和可测量的量。
 *
 * 两档的差距不是「详细一点」：视频提示词 115~150 字 vs 452~2649 字，
 * 多出来的是**分段、禁止、约束、站位、音效**这五样。
 *
 * ## 七段是服务端钉死的，不是模型的文风
 *
 * 这个文件的分工是刻意的：**模板由我们拼，只有内容问模型**。
 * 模型回一份结构化 JSON（角色身高、场景、分段、约束…），七段的骨架、
 * 那三行固定样板、风格尾巴、首镜那句话，全部在下面的 `renderVideoPrompt` 里拼死。
 * 让模型自由写七段的话，它会漏段、改名、把 `---` 写成别的 —— 骨架本来就不该由模型负责。
 *
 * ## 硬不变量：分段首尾相接、正好铺满时长
 *
 * 块块相接、0 起、末块终点 == 行上标的时长。
 * 这条当死规矩 —— `fitSegments` 会把模型给的边界**改到**
 * 满足它，改了就说一声。不改的话，模型偶尔给出 `0-3 / 5-8` 这种带缝的分段，
 * 而视频模型读到缝会自己填戏。
 *
 * 块数：**6~12 秒清一色 2 块，15 秒才 3 块**。
 */

/**
 * 一批最多几镜。超过 20 行切批发，价格几批分别算完加起来。
 *
 * 这条线不是性能考虑，是**连贯性的边界**：一批内的所有镜是同一次模型调用出来的，
 * 所以风格自己对齐、「前一个分镜描述」接得上；跨批就接不上了，
 * 得靠 `context` 把别的行原样带过去。
 */
export const COMPOSE_MAX_SHOTS = 20

/** 上下文行上限 100，同一个数（最多带 100 行只读、不重算的兄弟行） */
export const COMPOSE_MAX_CONTEXT = 100

/**
 * 「参考图使用规则」那三行。
 *
 * 它是**无条件**出现的：跟输入无关，是模板里写死的一段。
 *
 * 它压的是图生图最常见的三种跑偏：跟着参考图的角度走、跟着参考图的构图走、
 * 多视图参考图被当成多个实例画出来。道具那行点名的书、信、手机、门窗这一串，
 * 是有正反面、多视图一进去就容易画反的东西。
 *
 * **三视图定妆照正好是这个形状**（`asset portrait` 出的就是多视图），
 * 所以这三行少不了。
 */
export const REFERENCE_IMAGE_RULES = [
  '角色参考图：只取图中角色的长相与装扮，角度、构图、姿势、表情一律不跟；如果是多视图设定稿，画面里这个角色只能出现一次（剧情明确要分身除外）。',
  '场景参考图：只取图中场景的位置、尺度、形状和结构关系，角度、构图、人物站位不跟；氛围、色调、光影、元素风格按剧情需要取用；如果是多视角或全景拼图，空间结构要合理、合乎常识，不能出现镜像或重复复制的画面。',
  '道具参考图：只取图中道具的大小、形状和结构，角度、构图、摆放位置不跟；如果是多视图，道具和角色、场景的关系要合乎常理 —— 书、信、手机、显示器、电脑、门窗、贴纸、壁画这类分正反面或角度差别明显的东西，要按正反面的道理摆，从多视图里挑对应的正面、背面或侧面来用。',
].join('\n')

/** 首镜那一段写什么：首镜没有「上一镜」，换成这一句（三家模型和 37 条真实产出都是这个形状） */
export const OPENING_LINE = '本镜是开场第一镜。'

/**
 * 这一镜切几块：
 * 6 秒→2、8 秒→2、10 秒→2、12 秒→2、15 秒→3。
 * 规律是「默认 2 块，长镜头才多切」，不是「有几个动作切几块」。
 *
 * 3 秒及以下那一档是**外推**：一件事都装不满两块的时候切 1 块。
 * 外推的只有这一档，标出来免得下一个人当成量到的数。
 */
export function suggestBlocks(durationSeconds: number): number {
  const d = Math.round(durationSeconds)
  if (d <= 3) return 1
  if (d <= 12) return 2
  if (d <= 18) return 3
  return Math.min(5, 3 + Math.floor((d - 18) / 6))
}

/** 送进去的一行。名字用中文键是给模型读的，这一层只管把 `Shot` 摊平 */
export interface ComposeShotIn {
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
  characters: { name: string; description: string }[]
  location: { name: string; description: string } | null
  props: { name: string; description: string }[]
}

export interface ComposeInput {
  /** 要重算的这一批，**最多 20**（`COMPOSE_MAX_SHOTS`），调用方负责切批 */
  shots: ComposeShotIn[]
  /** 同一部片里另外那些行，只读、不重算。跨批的连贯全靠它 */
  context: ComposeShotIn[]
  /** 全片视觉风格。空着模型会自己编一个，见 `visualStyle` 那段 */
  visualStyle: string
  /** 剧本原文（有就给，帮它写「前一个分镜描述」时不至于只能抄字段） */
  storyText?: string
  /**
   * 这一发换个底座跑。不传 = 全站默认（`config.llm.model`）。
   *
   * 批量窗脚上有一颗模型下拉，选了得有地方去，所以这个参数得从这一层开始有。
   *
   * **上面的调用方传的是「助手名」不是型号**：型号一个字都不进浏览器
   *（用户 2026-08-23 拍的板，`config.ts` 的 `agents` 那段），
   * 名字→型号在服务端查。到了这一层已经是型号了。
   */
  model?: string
  signal?: AbortSignal
  onNote?: (message: string) => void
}

export interface ComposedSegment {
  startSeconds: number
  endSeconds: number
  visual: string
  forbid: string
  constraint: string
  blocking: string
  camera: string
  audio: string
}

export interface ComposedShot {
  shotNumber: number
  /** 成品静帧提示词（含 `[视觉风格：…]` 尾巴） */
  imagePrompt: string
  /** 成品运动提示词（七段式） */
  videoPrompt: string
  segments: ComposedSegment[]
  /** 这一镜出场的角色和模型给它们编的身高，回给界面看 */
  characters: { name: string; height: string }[]
}

export interface ComposeResult {
  shots: ComposedShot[]
  /** 这一批实际用的风格串。用户没填时模型会编一个，编的那个也要如实报出来 */
  visualStyle: string
  model: string
  usage: LlmUsage
  /** 这一发的真实成本（元）和该收的点数，都按回包 usage 算 —— 一个数都不预估 */
  yuan: number | null
  points: number
  notes: string[]
}

/**
 * 输出必须走 JSON schema，而且 `strict: true` 下**每一层**都要写全 `required`
 * 和 `additionalProperties: false`（同 `script.ts` 的 SCRIPT_SCHEMA，少一处中转直接 400）。
 *
 * **键名一律 ASCII。** 想过用「画面 / 禁止 / 约束」当键——读起来跟成品一样——
 * 但这份 schema 要穿过中转、经过 `JSON.parse`、再被 `strict` 逐键比对，
 * 中间任何一层对非 ASCII 键处理不一致都会变成一次「模型什么都干不了」，
 * 而症状离原因很远（`check-tools.ts` 那条教训的同一族）。中文只出现在 description 里。
 */
const COMPOSE_SCHEMA = {
  name: 'composed_prompts',
  schema: {
    type: 'object',
    additionalProperties: false,
    required: ['visualStyle', 'shots'],
    properties: {
      visualStyle: {
        type: 'string',
        description: '这一批统一用的视觉风格串。给了就原样抄回来，没给就自己定一句，'
          + '**整批只能有一个**（这一批里每一镜都要用同一句）。',
      },
      shots: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: [
            'shotNumber', 'imagePrompt', 'characters', 'scene',
            'previousShot', 'segments', 'outputConstraints',
          ],
          properties: {
            shotNumber: { type: 'number', description: '第几镜，照抄输入里的' },
            imagePrompt: {
              type: 'string',
              description: '静帧提示词正文，**一段连续的话**，长度按画面创作需要决定。'
                + '写「看到什么」：景别、机位、构图、人在哪儿朝哪儿、穿什么、光线、质感。'
                + '**不要**写运镜、不要写时间推移、不要写声音 —— 那些是视频那一条的事。'
                + '**不要**自己加 `[视觉风格：…]` 尾巴，系统会拼上去。',
            },
            characters: {
              type: 'array',
              description: '这一镜出场的角色。没有角色就给空数组',
              items: {
                type: 'object',
                additionalProperties: false,
                required: ['name', 'height'],
                properties: {
                  name: { type: 'string', description: '角色名，照抄资产名' },
                  height: {
                    type: 'string',
                    description: '身高，**必须给一个具体的数**，像「1.65米」。'
                      + '资产描述里没写就自己按年龄体型定一个，然后整片一直用这个数。',
                  },
                },
              },
            },
            scene: {
              type: 'string',
              description: '背景场景一句话。**带上可测量的量**（「礁石高约1.5米」'
                + '「四周建筑高30-50米」），不要只写「宽阔的」「远处的」',
            },
            previousShot: {
              type: 'string',
              description: '上一镜发生了什么，2~4 句，从上一镜的字段重新写（不要抄它的成品提示词）。'
                + '**这一镜是第一镜就给空字符串**，系统会替换成固定那句。',
            },
            segments: {
              type: 'array',
              description: '把这一镜按节拍切成几块。边界必须从 0 开始、块块首尾相接、'
                + '最后一块的终点正好等于这一镜的秒数，中间不许留缝。',
              items: {
                type: 'object',
                additionalProperties: false,
                required: [
                  'startSeconds', 'endSeconds', 'visual', 'forbid',
                  'constraint', 'blocking', 'camera', 'audio',
                ],
                properties: {
                  startSeconds: { type: 'number', description: '这一块从第几秒开始' },
                  endSeconds: { type: 'number', description: '到第几秒结束' },
                  visual: { type: 'string', description: '这几秒里发生什么。**别把「画面：」这三个字写进来**，段头是系统加的' },
                  forbid: {
                    type: 'string',
                    description: '负面清单，列 4~6 件**这一块最容易跑偏**的事。**别带段头**'
                      + '（人物凭空多出来、衣服变色、道具消失、口型对不上、镜头抖、突然转场…）',
                  },
                  constraint: {
                    type: 'string',
                    description: '这一块必须守住的正面要求，**别带段头**，'
                      + '**能给数就给数**（前倾约30度、间距约5米、陷入约5厘米）',
                  },
                  blocking: {
                    type: 'string',
                    description: '谁在画面哪一侧、面朝哪儿。没有角色写「无」。**别带段头**',
                  },
                  camera: { type: 'string', description: '这一块镜头怎么动。**别带段头**' },
                  audio: { type: 'string', description: '这一块听到什么。没有写「无」。**别带段头**' },
                },
              },
            },
            outputConstraints: {
              type: 'array',
              description: '整镜的输出约束，**写 5 条**（系统会再补一条兜底，凑成 6 条）。'
                + '写的是整镜必须守住的东西：形象一致、场景锚定、台词必须说出口、'
                + '身高比例、色调统一……**不要**跟上面每块的「约束」重复。',
              items: { type: 'string' },
            },
          },
        },
      },
    },
  },
}

const INSTRUCTIONS = `你是分镜提示词合成器。给你一张分镜表里的若干行，你把每一行写成两段**成品**提示词。

**你只负责内容，不负责版式。** 七段骨架、段之间的分隔、「参考图使用规则」那三行、
结尾的视觉风格尾巴，全部由系统拼装 —— 你按 JSON schema 交零件就行，一个字的段头都别自己写。

三条硬规矩：

1. **分段必须铺满这一镜的秒数**：从 0 开始，块块首尾相接，最后一块终点正好等于秒数，不许留缝。
2. **能测量的量优先于形容词**。「身高1.65米」「间距约5米」「前倾约30度」「陷入湿沙约5厘米」
   胜过「高大的」「不远处」「用力地」。角色身高必须给数；同一个角色在这一批里只能有一个身高。
3. **「禁止」那一行不是凑数**。它列的是视频模型在这几秒里最容易自己加戏的地方 ——
   凭空多出一个人、衣服变色、道具消失、口型和台词对不上、镜头突然变焦、中途转场。
   照着这一块的画面内容具体写，不要写通用套话。

还有几条：

- 角色的外貌**要写进正文**（约六十五岁、身形消瘦、灰色宽大雨衣），不要只写名字 ——
  参考图管长相，文字管「这一镜里它是什么状态」，两条都要。写得紧凑，别整段复述资产描述。
- 分镜行上填了什么就用什么：景别、机位、运镜、光影、音效、台词一个都别丢；
  **台词要原样出现在对应那一块的「画面」或「音效」里**，一个字都不能改。
- 空着的字段自己补一个合理的，不要写「无」「未指定」占位（只有「站位与朝向」和「音效」
  在真的没有时写「无」）。
- 提示词长度按这一镜的创作需要决定，不设统一字数目标；完整保留人物、动作、镜头、光影和声音设计。
  真实硬限制以所选模型的明确参数为准，不把建议或其他模型的限制套过来。`

/**
 * 把模型给的边界**改到**满足硬不变量：0 起、块块相接、末块终点 == 这一镜的秒数。
 *
 * 为什么是「改」不是「拒」：这一发的 token 已经烧掉了，为了几个对不齐的数字整批作废，
 * 用户付了钱什么都没拿到。而这几个数怎么改是确定的（等比缩放到时长上），
 * 不需要再问一次模型。改了要说一声 —— 见 `notes`。
 *
 * @param duration 这一镜的秒数。0 = 未定，那就认模型给的总长（这时候没有可对齐的目标）
 */
export function fitSegments(
  raw: { startSeconds: number; endSeconds: number }[],
  duration: number,
): { start: number; end: number }[] {
  if (!raw.length) return []
  // 先按起点排好，再把终点整成单调递增的一串 —— 后面所有算法都建立在「有序」上
  const sorted = [...raw].sort((a, b) => a.startSeconds - b.startSeconds)
  let cuts: number[] = []
  for (const s of sorted) {
    const e = Math.max(Number(s.endSeconds) || 0, (cuts.at(-1) ?? 0) + 0.001)
    cuts.push(e)
  }
  const total = cuts.at(-1) ?? 0
  const target = duration > 0 ? duration : Math.max(1, Math.round(total))
  // 块数比秒数还多的时候，等比缩放会算出一堆 0 长度的块 —— 直接砍到一秒一块
  let n = cuts.length
  if (n > target) {
    n = Math.max(1, Math.round(target))
    cuts = cuts.slice(0, n)
  }
  const out: { start: number; end: number }[] = []
  let prev = 0
  for (let i = 0; i < n; i++) {
    // 等比缩放到 [0, target]，再钉住「每块至少 1 秒」和「后面还得放得下」这两头
    const scaled = total > 0 ? (cuts[i]! / total) * target : ((i + 1) / n) * target
    const min = prev + 1
    const max = target - (n - 1 - i)
    const end = i === n - 1 ? target : Math.min(Math.max(Math.round(scaled), min), max)
    out.push({ start: prev, end })
    prev = end
  }
  return out
}

/**
 * 段头去重。**这是 2026-08-30 第一次真跑当场量出来的**：模型把段头连着内容一起写回来了，
 * 拼出来是 `画面：画面：远景平视…`、`禁止：禁止：…`，六行全中。
 * 根因是 schema 的 description 里每一条都写着「「画面：」这一行」，模型照着抄了个头。
 *
 * description 已经改成「别把段头写进来」，但那只降低概率不消灭它 ——
 * **段头是我们钉死的东西，模型本来就碰不到**，所以这儿硬剥一层：
 * 值的开头只要是那个标签加冒号（全角半角都算），就去掉，重复几层剥几层。
 */
const unlabel = (label: string, v: string) => {
  let t = v.trim()
  const re = new RegExp(`^${label}\\s*[：:]\\s*`)
  // 上限 3 次：真出现三层以上就不是「抄了个头」而是别的毛病了，留着让人看见
  for (let i = 0; i < 3 && re.test(t); i++) t = t.replace(re, '').trim()
  return t
}

/** 输出约束那一列同理：编号是我们加的，模型自己又写一个就成了「1. 1. …」 */
const unnumber = (v: string) => v.trim().replace(/^\d+\s*[.、)）:：]\s*/, '').trim()

/** 七段拼装。**段头、顺序、分隔线都在这儿钉死**，模型碰不到 */
export function renderVideoPrompt(input: {
  characters: { name: string; height: string }[]
  scene: string
  previousShot: string
  segments: ComposedSegment[]
  outputConstraints: string[]
  visualStyle: string
}): string {
  const seg = (s: ComposedSegment) => [
    `${s.startSeconds}-${s.endSeconds}秒：`,
    `画面：${unlabel('画面', s.visual)}`,
    `禁止：${unlabel('禁止', s.forbid)}`,
    `约束：${unlabel('约束', s.constraint)}`,
    `站位与朝向：${unlabel('站位与朝向', s.blocking)}`,
    `运镜：${unlabel('运镜', s.camera)}`,
    `音效：${unlabel('音效', s.audio)}`,
  ].join('\n')

  return [
    `出场角色：\n${input.characters.length
      ? input.characters.map((c) => `${c.name}，身高${c.height}`).join('\n')
      : '无角色出场'}`,
    `背景场景：\n${unlabel('背景场景', input.scene)}`,
    `参考图使用规则：\n${REFERENCE_IMAGE_RULES}`,
    input.previousShot.trim()
      ? `前一个分镜描述：\n${unlabel('前一个分镜描述', input.previousShot)}`
      : OPENING_LINE,
    `当前分镜的分段描述：\n${input.segments.map(seg).join('\n\n')}`,
    `输出约束：\n${input.outputConstraints.map((c, i) => `${i + 1}. ${unnumber(c)}`).join('\n')}`,
  ].join('\n\n---\n\n') + `\n\n[视觉风格：${input.visualStyle}]`
}

/**
 * 兜底约束。
 *
 * 「不要转场、不要剪辑」在这条渠道上是硬需求：
 * 免费档那边 `assembler.ts` 每一单都带着同样意思的一句【要求】，
 * 换成付费档就把这道闸撤了，等于花更多钱换来更容易跑偏的产出。
 *
 * 放在最后一条、由我们拼而不是让模型写：模型漏写的那几次没人看得出来，
 * 而漏了的后果是一段 8 秒里剪了三刀。
 * 模型写 5 条 + 这一条，一共 6 条。
 */
const HOUSE_CONSTRAINT = '单镜头连续拍摄，不要转场、不要剪辑、不要画面跳变，全程保持同一机位逻辑。'

/** 静帧那边同理：防拼图/分格/水印这句，免费档每一单都带，付费档也带 */
const HOUSE_IMAGE_LINE = '单一连续画面的电影剧照，不要分格、不要拼图、不要字幕文字水印、不要画框边框。'

/** 摊平成给模型读的一行。字段全空的列直接不出现 —— 出现了反而教它写「无」 */
function describeShot(s: ComposeShotIn, forContext: boolean): string {
  const kv = (k: string, v: string) => (v.trim() ? `${k}：${v.trim()}` : null)
  const named = (list: { name: string; description: string }[]) =>
    list.map((a) => (a.description.trim() ? `${a.name}（${a.description.trim()}）` : a.name)).join('；')
  const lines = [
    kv('情节', s.plotDescription),
    kv('景别', s.shotSize),
    kv('机位', s.cameraAngle),
    kv('运镜', s.cameraMovement),
    kv('角色动作', s.characterAction),
    kv('神情', s.emotion),
    kv('场景标签', s.sceneTags),
    kv('光影氛围', s.lightingAndAtmosphere),
    kv('音效', s.audioEffects),
    kv('台词', s.dialogue),
    s.characters.length ? `出场角色：${named(s.characters)}` : null,
    s.location ? `场景资产：${named([s.location])}` : null,
    s.props.length ? `道具：${named(s.props)}` : null,
  ].filter((l): l is string => l !== null)
  const head = forContext
    ? `〔上下文·第 ${s.shotNumber} 镜〕${s.durationSeconds > 0 ? `${s.durationSeconds} 秒` : '秒数未定'}`
    : `〔第 ${s.shotNumber} 镜〕${s.durationSeconds > 0 ? `${s.durationSeconds} 秒` : '秒数未定'}`
      + `，切 ${suggestBlocks(s.durationSeconds || 4)} 块`
  return [head, ...lines].join('\n')
}

/**
 * 打一发，把这一批的成品提示词写出来。
 *
 * 失败口径跟 `script.ts` 一样：这条路上**没有半成品可以交付**，
 * 三种失败一律往上抛，由调用方记 0 点。`spent` 为真时要在错误里说清
 * 「token 烧了但什么都没拿到」—— 用户看到「失败」得知道该不该心疼那笔钱。
 */
export async function composePrompts(input: ComposeInput): Promise<ComposeResult> {
  if (!input.shots.length) throw new Error('一镜都没给，没什么可合成的')
  if (input.shots.length > COMPOSE_MAX_SHOTS) {
    throw new Error(`一批最多 ${COMPOSE_MAX_SHOTS} 镜，给了 ${input.shots.length} 镜。分批发`)
  }

  const notes: string[] = []
  const note = (m: string) => {
    notes.push(m)
    input.onNote?.(m)
  }

  const context = input.context.slice(0, COMPOSE_MAX_CONTEXT)
  const text = [
    input.visualStyle.trim()
      ? `全片视觉风格：${input.visualStyle.trim()}`
      : '全片视觉风格：**没填**。你自己定一句，整批统一，然后原样填进 visualStyle。',
    input.storyText?.trim() ? `\n剧本原文（节选）：\n${input.storyText.trim().slice(0, 4000)}` : '',
    `\n要合成的 ${input.shots.length} 镜：\n`,
    input.shots.map((s) => describeShot(s, false)).join('\n\n'),
    context.length
      ? `\n\n同一部片里另外这些行，**只是给你接前后文用的，不要给它们写提示词**：\n\n`
        + context.map((s) => describeShot(s, true)).join('\n\n')
      : '',
  ].filter(Boolean).join('\n')

  /*
   * 输出预算。一镜的七段零件约 700~1200 token，20 镜顶格就是 2.4 万 ——
   * 加上推理那一份（和正文共用这一份天花板，见 `script.ts` 那段教训）留到 32000。
   * 顶到上限回来的是半截 JSON，那才是真白花。
   */
  const maxOutputTokens = Math.min(32000, 4000 + input.shots.length * 1400)

  let r
  try {
    r = await respond({
      instructions: INSTRUCTIONS,
      text,
      schema: COMPOSE_SCHEMA as unknown as { name: string; schema: Record<string, unknown> },
      maxOutputTokens,
      // 一批要同时对齐风格、接上「前一个分镜描述」、还要把秒数铺满，值得多想一层
      effort: 'medium',
      model: input.model,
      signal: input.signal,
      longOutput: true,
    })
  } catch (err) {
    if (err instanceof LlmError && err.spent) {
      throw new Error(`模型那一发烧了 token 但没拿到结果：${err.message}。这一发不向你计费`)
    }
    throw err
  }

  let raw: { visualStyle?: unknown; shots?: unknown }
  try {
    raw = JSON.parse(r.text) as typeof raw
  } catch {
    throw new Error(`模型回的不是合法 JSON，这一发什么都没拿到（${r.text.slice(0, 120)}）。这一发不向你计费`)
  }

  const style = String(raw.visualStyle ?? '').trim() || input.visualStyle.trim()
  if (!input.visualStyle.trim() && style) {
    /*
     * 不填风格时编一个，但要说出来 —— 静默编的话，用户根本不知道自己片子的风格是模型顺手定的。
     * 「先编一个、再锁死」那条链上，唯一能让人插手的时刻就是现在。
     */
    note(`全片没填视觉风格，这一批统一用模型定的这句：「${style}」。不想要就去片子设置里填一个真的，再合成一次`)
  }

  const byNumber = new Map(input.shots.map((s) => [s.shotNumber, s]))
  const out: ComposedShot[] = []
  for (const x of Array.isArray(raw.shots) ? raw.shots : []) {
    const o = (x ?? {}) as Record<string, unknown>
    const n = Number(o.shotNumber)
    const src = byNumber.get(n)
    if (!src) {
      note(`模型多写了一个第 ${n} 镜，这一批里没有这一行，丢掉了`)
      continue
    }
    const chars = (Array.isArray(o.characters) ? o.characters : []).map((c) => {
      const v = (c ?? {}) as Record<string, unknown>
      return { name: String(v.name ?? '').trim(), height: String(v.height ?? '').trim() }
    }).filter((c) => c.name)

    const rawSegs = (Array.isArray(o.segments) ? o.segments : []).map((g) => {
      const v = (g ?? {}) as Record<string, unknown>
      return {
        startSeconds: Number(v.startSeconds) || 0,
        endSeconds: Number(v.endSeconds) || 0,
        visual: String(v.visual ?? '').trim(),
        forbid: String(v.forbid ?? '').trim(),
        constraint: String(v.constraint ?? '').trim(),
        blocking: String(v.blocking ?? '').trim() || '无',
        camera: String(v.camera ?? '').trim(),
        audio: String(v.audio ?? '').trim() || '无',
      }
    }).filter((g) => g.visual)
    if (!rawSegs.length) {
      note(`第 ${n} 镜一个分段都没写出来，这一镜没合成`)
      continue
    }

    const fitted = fitSegments(rawSegs, src.durationSeconds)
    const before = rawSegs.map((g) => `${g.startSeconds}-${g.endSeconds}`).join(' / ')
    const after = fitted.map((g) => `${g.start}-${g.end}`).join(' / ')
    if (before !== after) {
      /*
       * 说清楚是哪一种「不对」。08-30 第一次真跑逮到的是**小数**那一种
       * （`0-3.5 / 3.5-7`）—— 那串其实 0 起、相接、也铺满了 7 秒，只是不是整秒。
       * 原来那句一律写「对不上这一镜的 N 秒」，读者会去查根本不存在的缺口。
       * 分段边界一律整成整秒。
       */
      const total = rawSegs.at(-1)?.endSeconds ?? 0
      const fits = Math.abs(total - src.durationSeconds) < 0.01 && rawSegs[0]?.startSeconds === 0
      note(`第 ${n} 镜的分段边界${fits ? '不是整秒' : `对不上这一镜的 ${src.durationSeconds || '未定'} 秒`}`
        + `（${before}），已经改成 ${after}`)
    }
    const segments: ComposedSegment[] = fitted.map((g, i) => ({
      ...rawSegs[Math.min(i, rawSegs.length - 1)]!,
      startSeconds: g.start,
      endSeconds: g.end,
    }))

    const constraints = (Array.isArray(o.outputConstraints) ? o.outputConstraints : [])
      .map((c) => String(c ?? '').trim()).filter(Boolean)
    // 兜底那条永远在最后一条，永远由我们拼 —— 理由见 HOUSE_CONSTRAINT
    constraints.push(HOUSE_CONSTRAINT)

    const body = String(o.imagePrompt ?? '').trim()
    if (!body) {
      note(`第 ${n} 镜的静帧提示词是空的，这一镜没合成`)
      continue
    }
    // 风格尾巴永远在最末 —— 它是去不掉的第 7 段。防拼图那句垫在它前面
    const imagePrompt = `${body}${/[。！？.!?]$/.test(body) ? '' : '。'}${HOUSE_IMAGE_LINE}[视觉风格：${style}]`
    const videoPrompt = renderVideoPrompt({
      characters: chars,
      scene: String(o.scene ?? '').trim() || src.sceneTags.trim() || '未指定',
      previousShot: String(o.previousShot ?? '').trim(),
      segments,
      outputConstraints: constraints,
      visualStyle: style,
    })
    /*
     * 长度是要在花钱**之后、下单之前**说的话：渠道有硬上限（踩过「提示词不能超过
     * 4000 个字符」被整单顶回来），而合成这一发的钱已经花了。现在说一声，
     * 用户还来得及把这一镜手工剪短，而不是等出图那一下被拒。
     */
    for (const [what, s] of [['静帧', imagePrompt], ['运动', videoPrompt]] as const) {
      if (s.length > 3500) note(`第 ${n} 镜的${what}提示词有 ${s.length} 字，逼近渠道 4000 字上限，出图前先剪一剪`)
    }

    out.push({ shotNumber: n, imagePrompt, videoPrompt, segments, characters: chars })
  }

  if (!out.length) throw new Error('模型一镜都没写出来。这一发的 token 已经烧了，但一个字都没落库')
  for (const s of input.shots) {
    if (!out.some((o) => o.shotNumber === s.shotNumber)) note(`第 ${s.shotNumber} 镜没合成出来，它还是原来的拼接档`)
  }

  return { shots: out, visualStyle: style, model: r.pricing.model, usage: r.usage, yuan: r.yuan, points: r.points, notes }
}
