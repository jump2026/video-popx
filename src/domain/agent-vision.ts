import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { localize } from '../archive.ts'
import { config } from '../config.ts'
import { channelOf } from '../credentials.ts'
import { cachedSourceModels, matchSourceModel } from '../source/catalog.ts'
import { shrink } from '../pipeline/breakdown.ts'

/**
 * **读图片卡就看得到画面**（2026-10-11）。
 *
 * 读节点详情那一件对图片节点**把图本身附在返回里**，不另设看图工具。
 * 我们原来读卡只回「有画面: true」，要看得另调 look_at —— 那一件另花钱、手动模式要弹确认卡，
 * 按需加载那阵子还得先加载，10-10、10-11 两位用户都卡在这一步上。
 *
 * 怎么附：工具结果在我们的管线里是一段文字（Responses 转 chat 那一层也只认字符串），
 * 所以图挂在这一步全部工具结果**后面**，单独一条用户消息（同剧本那位的参考图，`screenplayImageInput`）。
 * 只附在**这一趟**的输入里、不落库：图按 640 宽缩过一张约 200～300 token，
 * 落进历史就是每条消息都背着；之后要再看，再读一次就是。
 *
 * look_at 留着：视频要按时长抽帧、素材库里的件不在画布上。
 * 源站渠道只依据当前目录确认视觉能力，必要时交给源站声明的默认视觉模型代看。
 */

export type ReadImage = { name: string; file: string }

/** 一步最多附几张。按 look_at 一次能比的张数再宽一点，免得一步把上下文撑满 */
export const READ_IMAGE_MAX = 6

/**
 * 自定义渠道看得见图的助手底座。源站渠道不使用这份历史名单，只认当前目录。
 * **看不见的接进来，送图就是整发请求被拒**，所以只给验过的附图：
 * - 10-11 用 `scripts/probe-vision.ts` 在 /responses 上真发（同一张图，回答里说得出只有看了图才知道的东西）：
 *   doubao-seed-2-1-pro-260628（auto）、gpt-6.1-sol（高可用）、grok-4.7（default）。
 *   doubao 那发要把输出额度放到 4000 才有正文（300 全烧在思考上，回 200 但一个字没有）。
 * - gpt-5.6-sol：全站默认底座，拉片 / look_at 兜底一直在用。
 * 不在表里的照旧不附图、read_node 那一格写明「用 look_at」。它用自己的底座看成过一次（`noteSees`），
 * 这个进程里就算验过了 —— 后台换了新底座不用回来改这张表。
 */
const SEES = new Set(['doubao-seed-2-1-pro-260628', 'gpt-6.1-sol', 'grok-4.7', 'gpt-5.6-sol'])

export function canSee(model: string): boolean {
  // 源站能力只认当前连接的有效目录，不能被本地旧名单或另一渠道的成功记录覆盖。
  if (channelOf('llm') === 'popxtv') {
    const models = cachedSourceModels()
    const id = matchSourceModel(models, model)
    return models.find(m => m.id === id)?.vision === true
  }
  return SEES.has(model)
}

/** look_at 用会话自己的底座看成了一次（没换全站底座兜底）：这一位确实看得见 */
export function noteSees(model: string): void {
  if (model && channelOf('llm') === 'custom') SEES.add(model)
}

export const IMAGE_FILE = /\.(png|jpe?g|webp|gif)$/i

/** 把这一步读到的图片卡缩好、拼成一条用户消息；一张都缩不出来就回 null（read_node 的文字结果照常在） */
export async function readImagesInput(items: readonly ReadImage[], signal?: AbortSignal): Promise<Record<string, unknown> | null> {
  if (!items.length) return null
  const dir = await mkdtemp(join(tmpdir(), 'popx-read-'))
  try {
    const parts: Record<string, unknown>[] = []
    const lost: string[] = []
    for (const [i, it] of items.entries()) {
      try {
        const small = join(dir, `r${i}.jpg`)
        await localize(it.file) // 本机只做临时中转：图可能只在云上
        await shrink(it.file, small, config.llm.frameWidth, signal)
        const uri = 'data:image/jpeg;base64,' + (await readFile(small)).toString('base64')
        parts.push({ type: 'input_text', text: `第 ${i + 1} 张：「${it.name}」` }, { type: 'input_image', image_url: uri })
      } catch {
        lost.push(it.name)
      }
    }
    if (!parts.length) return null
    return {
      role: 'user',
      content: [
        { type: 'input_text', text: '［read_node 附图］上面读到的图片卡的画面，按读到的先后排。这是系统附上的，不是用户发的话；'
          + '只在这一趟看得到，之后要再看就再读一次。'
          + (lost.length ? `「${lost.join('」「')}」的图这次没取到，别猜它长什么样，要看用 look_at。` : '') },
        ...parts,
      ],
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}
