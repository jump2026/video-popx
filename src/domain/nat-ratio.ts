import { execFile } from 'node:child_process'
import { mediaToolEnv } from '../net-env.ts'
import { existsSync } from 'node:fs'
import { isAbsolute, relative, resolve } from 'node:path'
import { promisify } from 'node:util'
import { config } from '../config.ts'
import { nodes } from '../db/index.ts'
import { cloudLocal } from '../archive.ts'

const run = promisify(execFile)

/**
 * **上传卡的真实宽高比由服务端量，不等浏览器回写。**（2026-10-11）
 *
 * 服务端排组、贴组框只看得见 `data.natRatio`（groups.ts 的 boxOf），没有就按片子画幅当横卡算。
 * 原来这一格只有浏览器在写：新传的图建卡时量好带上，老卡等画面加载完再补（canvas.ts 的 natHeal）。
 * 画布 Agent / 用户的 AI / CLI 按路径建的上传卡一格都没有 —— 有一部片的三张竖图角色副本
 * 就这样被当成 16:9 排成 2×2，组框 1422×884，第二行整截露在框外；浏览器那头又因为同一个文件量过一次，
 * 副本加载时直接跳过、一直没补上（同日两头都改）。
 */

/** 量一个工作区里的媒体文件，回宽 / 高（视频按旋转元数据摆正）；量不出来回 null，绝不抛 */
export async function measureRatio(path: string): Promise<number | null> {
  if (!path || /^[a-z]+:\/\//i.test(path)) return null
  const abs = isAbsolute(path) ? path : resolve(config.dataDir, path)
  const rel = relative(config.dataDir, abs)
  if (rel.startsWith('..') || isAbsolute(rel)) return null
  // ffprobe 只读本地缓存；缺失时通过源站鉴权恢复，不接触供应商 URL。
  const src = existsSync(abs) ? abs : await cloudLocal(rel).catch(() => null)
  if (!src) return null
  try {
    const { stdout } = await run('ffprobe', ['-v', 'error', '-select_streams', 'v:0',
      '-show_entries', 'stream=width,height:stream_side_data=rotation', '-of', 'json', src], { timeout: 15_000, env: mediaToolEnv(src) })
    const s = (JSON.parse(stdout) as { streams?: { width?: number; height?: number; side_data_list?: { rotation?: number }[] }[] }).streams?.[0]
    if (!s?.width || !s.height) return null
    const rot = Math.abs(Number(s.side_data_list?.find((d) => d.rotation !== undefined)?.rotation ?? 0)) % 180
    const r = rot === 90 ? s.height / s.width : s.width / s.height
    return Number.isFinite(r) && r >= 0.05 && r <= 20 ? Math.round(r * 10000) / 10000 : null
  } catch {
    return null
  }
}

/** 这几张卡里缺 natRatio 的上传卡，量出来给成 updateNode（不落库，交给调用方那一批一起写） */
export async function natRatioPatches(ids: readonly string[]): Promise<{ op: 'updateNode'; id: string; patch: { data: { natRatio: number } } }[]> {
  const out: { op: 'updateNode'; id: string; patch: { data: { natRatio: number } } }[] = []
  for (const id of ids) {
    const n = nodes.get(id)
    if (!n || n.type !== 'upload') continue
    if (Number((n.data as { natRatio?: unknown }).natRatio) > 0) continue
    const path = (n.params as { path?: unknown }).path
    const r = typeof path === 'string' ? await measureRatio(path) : null
    if (r) out.push({ op: 'updateNode', id, patch: { data: { natRatio: r } } })
  }
  return out
}
