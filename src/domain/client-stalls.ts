/**
 * 浏览器那头的「页面冻住」记录。只进不出：追加写 `data/client-stalls.ndjson`，人用 `tail` 看。
 *
 * 起因是 2026-10-14 用户报「画布突然无响应，点什么都没用，只能强行关掉再进」——
 * 整页冻住、当时助手在跑。照原话在预演上跑了一整轮（看视频 → 写文本卡），主线程一下都没停；
 * 公网那部片子上开着放 60 秒、单击双击卡、开助手面板，也一下都没停。复现不出来，
 * 而浏览器冻住的那一刻主线程自己什么都说不出来，所以由一个 Worker 替它说（canvas.ts 的 stallWatch）。
 *
 * 三条自我约束：
 *   - **只记，不改任何行为。** 它是体检，不是修复 —— 报上来的东西决定下一步改哪儿。
 *   - **有上限。** 单条 32 KB、每人每小时 30 条、文件过 5 MB 滚一份旧的。
 *     一个死循环里的页面会一直报，不能让它把磁盘写满。
 *   - **不收内容。** 足迹里只有事件种类、工具名、长度和元素的类名，不收提示词和回复原文。
 */
import { appendFileSync, renameSync, statSync } from 'node:fs'
import { resolve } from 'node:path'
import { config } from '../config.ts'

const FILE = () => resolve(config.dataDir, 'client-stalls.ndjson')
const MAX_FILE = 5 * 1024 * 1024
const PER_HOUR = 30
const recent = new Map<string, number[]>()

const clip = (v: unknown, n: number) => (typeof v === 'string' ? v.slice(0, n) : typeof v === 'number' || typeof v === 'boolean' ? v : null)

/** 收一条。返回 false = 这个人这一小时报得太多了，丢掉 */
export function recordClientStall(sub: string, ua: string, body: Record<string, unknown>): boolean {
  const now = Date.now()
  const mine = (recent.get(sub) ?? []).filter((t) => now - t < 3600_000)
  if (mine.length >= PER_HOUR) return false
  mine.push(now)
  recent.set(sub, mine)
  const trail = Array.isArray(body.trail)
    // 第 4 格是 Worker 并起来的连发次数（10-16 加），没有就只有三格
    ? body.trail.slice(-60).map((c) => (Array.isArray(c) ? c.slice(0, 4).map((x) => clip(x, 160)) : null))
    : []
  const frames = Array.isArray(body.frames)
    ? body.frames.slice(0, 10).map((s) => (s && typeof s === 'object'
      ? Object.fromEntries(Object.entries(s as Record<string, unknown>).slice(0, 12).map(([k, v]) => [k.slice(0, 40), clip(v, 200)]))
      : null))
    : []
  const ctx = body.ctx && typeof body.ctx === 'object'
    ? Object.fromEntries(Object.entries(body.ctx as Record<string, unknown>).slice(0, 20).map(([k, v]) => [k.slice(0, 40), clip(v, 200)]))
    : {}
  const line = JSON.stringify({
    at: new Date(now).toISOString(), sub, ua: ua.slice(0, 200),
    phase: clip(body.phase, 20), ms: clip(body.ms, 20), ctx, trail, frames,
  })
  try {
    if (statSync(FILE()).size > MAX_FILE) renameSync(FILE(), FILE() + '.1')
  } catch { /* 还没有这个文件 */ }
  appendFileSync(FILE(), line + '\n', { mode: 0o600 })
  console.log(`[stall] ${sub} ${String(body.phase)} ${String(body.ms)}ms film=${String((ctx as Record<string, unknown>).film ?? '')}`)
  return true
}
