/**
 * 超长视频拆几段 —— **这个算术全站只有这一处**。
 *
 * 原来它有两份：`pipeline/generate.ts` 的 `longPlan`（真下单走它）和
 * `web/canvas.ts` 的 `longOf`（面板上那根滑杆的刻度、报价走它）。
 * 两份的注释里各写着一句「必须和另一头算出同一个数」——
 * 需要靠注释互相叮嘱的两份代码，就是迟早会分叉的两份代码。
 *
 * 2026-09-04 把报价收拢到 `domain/quote.ts` 时，
 * 顺手把它抽出来：`generate.ts` 和 `quote.ts` 现在 import 同一个函数。
 * 面板那根滑杆的刻度也是 `stops`，一并从这里出。
 */

import type { VideoModel } from '../gateway/types.ts'

/**
 * 超长视频的总长上限（秒）。
 */
export const LONG_MAX_SECONDS = 300

export interface LongPlan {
  /** 一段多长 */
  seg: number
  /** 拆几段 —— **每一段都是一次真下单、真扣点** */
  segments: number
  /** 总长，永远落在 seg 的整数倍上 */
  total: number
  /** 滑杆能停的所有刻度 */
  stops: number[]
}

/**
 * 一条超长视频拆成几段、每段多长。
 *
 * 段长取模型**最长**的那一档（不是默认档）：段数越少接缝越少，
 * 而每一段都是一次下单，钱花在画面上比花在切换上值。
 *
 * 总长只能落在段长的整数倍上 —— 面板上那根滑杆的刻度也是这么排的，
 * 这样「写着 296 秒」和「跑出来 296 秒」永远是同一个数（Veo 8 秒 × 37 段）。
 *
 * 没设过时长就给四段起步：一上来就 300 秒是三百来点。
 *
 * 返回 null = 这个模型没报可用时长，算不了。
 */
export function longPlan(m: VideoModel, wantSeconds: number): LongPlan | null {
  const durs = (m.durations ?? []).map(Number).filter((v) => v > 0)
  if (!durs.length) return null
  const seg = Math.max(...durs)
  const stops: number[] = []
  for (let s = seg; s <= LONG_MAX_SECONDS; s += seg) stops.push(s)
  if (!stops.length) stops.push(seg)
  const want = wantSeconds > 0 ? wantSeconds : stops[Math.min(3, stops.length - 1)]!
  const total = stops.reduce((best, s) => (Math.abs(s - want) < Math.abs(best - want) ? s : best))
  return { seg, segments: Math.round(total / seg), total, stops }
}
