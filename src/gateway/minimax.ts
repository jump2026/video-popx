import type { VideoModel } from './types.ts'

/**
 * MiniMax H3 官方视频接口的输入限制。
 *
 * 这些不是从 PopX 渠道目录猜出来的：官方 H3 V2 文档明确规定了请求体、
 * 图片/视频/音频文件、尺寸、比例、编码和帧率。模型目录没有这些字段时，
 * 仍然要把官方规则带到生成层，否则只能等 multipart 请求返回 413/400。
 *
 * ---- 2026-09-22 复核官方名单，改了判据 ----
 *
 * 用户当天定的口径：**所有模型的对接和报错以官方 MiniMax / 官方 Seedance 的规则为准。**
 * 照这条把官方「创建视频任务」接口重新读了一遍，`model` 只有两个值：
 * `MiniMax-H3` 和 `MiniMax-H3-Max`；`resolution` 只有 `480P` / `768P` / `2K`；
 * **没有 LoRA 参数，没有采样步数**。对着网关目录里 9 条 minimax 系逐条比：
 *
 * | 目录 id | 自报 | 是不是官方 |
 * |---|---|---|
 * | `MiniMax-H3-Official-768P` / `-2K` | 768p / 2k | 是（H3） |
 * | `MiniMax-H3-Max-Official-480P` / `-768P` | 480p / 768p | 是（H3-Max） |
 * | `MiniMax-H3` | **512p** + `inferenceSteps:[4..48]` | **不是** —— 官方没有 512P，也没有步数这个参数 |
 * | `MiniMax-H3-Fast` | 768p + **544p** + 5 条 `loraVariants` | **不是** —— 官方名单里没有这个模型 |
 * | `minimax-h3-768p` / `-2k` / `-4k` | 4k | **不是** —— 官方最高 2K |
 *
 * 上一版的判据有两处错，**方向相反**：
 *   1. 裸 `MiniMax-H3` 被当成官方（`s === 'minimax-h3'` 那一支），于是 `limits.ts`
 *      拿官方的 64MB / 30MB / 256–5760px / 帧率那整套硬限去卡一个自部署实例。
 *   2. `-Official-` 的 H3-Max 两条被 `s.includes('minimax-h3-max')` 一刀切掉，
 *      而它们恰恰是官方的。
 *
 * 现在只认**分销层自己打的 `-official-` 中缀** —— 那是目录里唯一能把官方线路
 * 和自部署实例分开的记号，比按名字前缀猜靠得住。认不出的一律不套官方规则：
 * 少套最多是少一层事前校验，套错了是拿别人的限制去拦一个不守它的模型。
 */
export interface MiniMaxH3Spec {
  match: string
  family: string
  resolution: string
  /** 官方允许的时长闭区间。H3 是 4–15，**H3-Max 不支持 4 秒**，所以是 5–15 */
  durations: [number, number]
  /**
   * 收不收多模态参考（`reference_image` / `_video` / `_audio`）。
   *
   * 只有 H3 收。H3-Max 那两条官方线路在网关目录里自报的 `modes` 就只有
   * text / first_frame / first_last_frame，**没有 references** —— 上一版注释里
   * 「Max 版本不含多模态参考能力」这句话是对的，错的只是据此把整条判成非官方。
   * 所以拆成两件事：**是不是官方**看 id，**收不收多模态参考**看这一栏。
   */
  multimodalRefs: boolean
}

const OFFICIAL: MiniMaxH3Spec[] = [
  { match: 'minimax-h3-official-768p', family: 'MiniMax H3 官方 768P', resolution: '768p', durations: [4, 15], multimodalRefs: true },
  { match: 'minimax-h3-official-2k', family: 'MiniMax H3 官方 2K', resolution: '2k', durations: [4, 15], multimodalRefs: true },
  { match: 'minimax-h3-max-official-480p', family: 'MiniMax H3 Max 官方 480P', resolution: '480p', durations: [5, 15], multimodalRefs: false },
  { match: 'minimax-h3-max-official-768p', family: 'MiniMax H3 Max 官方 768P', resolution: '768p', durations: [5, 15], multimodalRefs: false },
]

export function officialMinimaxH3(id: string): MiniMaxH3Spec | null {
  const s = String(id).toLowerCase()
  return OFFICIAL.find((o) => s === o.match || s.includes(o.match)) ?? null
}

/** Apply only fields needed by the capability/validation layers. */
export function applyOfficialMinimaxH3(models: VideoModel[]): VideoModel[] {
  return models.map((m) => {
    const o = officialMinimaxH3(m.id)
    if (!o) return m
    const [lo, hi] = o.durations
    // 官方区间外的档位剔掉；网关少报的档位不补 —— 和 applyOfficialSeedance 同一条自我约束
    const durations = m.durations.filter((d) => d >= lo && d <= hi)
    return {
      ...m,
      // 参考数量只覆盖收多模态参考的那两条；H3-Max 保留网关自报的值，
      // 免得在一个没有 references 模式的模型上写着「最多 9 张参考图」
      ...(o.multimodalRefs ? { maxReferenceImages: 9, maxReferenceVideos: 3, maxReferenceAudios: 3 } : {}),
      durations: durations.length ? durations : m.durations,
    }
  })
}
