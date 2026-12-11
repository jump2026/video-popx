/**
 * 图生 3D 之前看一眼输入图（**只提醒，不拦**）：Tripo 文档对输入的要求是「主体清晰、背景干净、遮挡少、至少 256×256」，
 * 送一张背景很杂的街拍进去，钱照扣，出来的模型连地面、路人一起长出来。专家的习惯是花钱前先看图，这里替人看两件
 * 本机就看得出来的事：
 *
 *   · 太小：短边不到 256（Tripo 的建议下限）；
 *   · 背景杂：四周一圈像素的明暗起伏大（纯色 / 摄影棚背景、抠过图的透明底都很平）。
 *
 * 判法是本机 ffmpeg 缩成 32×32 灰度图量四周一圈，不花钱、不调模型，几十毫秒。阈值是拿纯色底的渲染图（标准差 ≈ 0）
 * 和街拍（40 上下）量出来的，取 30：宁可漏报一张，也别把干净的图说成杂的 —— 说错一次，人就不信这行字了。
 * 「人物要 T / A 字站姿」这种要看懂画面的，本机看不出来，写在角色动画场景的说明里，不在这儿猜。
 */
import { execFile } from 'node:child_process'
import { statSync } from 'node:fs'
import { promisify } from 'node:util'

const run = promisify(execFile)
const cache = new Map<string, string[]>()

const MIN_SIDE = 256
const BUSY = 30
const GRID = 32

async function inspectOne(path: string): Promise<{ w: number; h: number; busy: number | null; alpha: boolean } | null> {
  try {
    const { stdout } = await run('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height,pix_fmt', '-of', 'csv=p=0', path], { timeout: 15_000 })
    const [w, h, fmt] = stdout.trim().split(',')
    const alpha = /a/.test(String(fmt).replace(/^gray$/, ''))
    const { stdout: raw } = await run('ffmpeg', ['-v', 'error', '-i', path, '-frames:v', '1', '-vf', `scale=${GRID}:${GRID}:flags=area,format=gray`, '-f', 'rawvideo', 'pipe:1'],
      { encoding: 'buffer', timeout: 15_000, maxBuffer: GRID * GRID * 4 }) as unknown as { stdout: Buffer }
    let busy: number | null = null
    if (raw.length >= GRID * GRID && !alpha) {
      const ring: number[] = []
      for (let y = 0; y < GRID; y++) for (let x = 0; x < GRID; x++) {
        if (x < 2 || y < 2 || x >= GRID - 2 || y >= GRID - 2) ring.push(raw[y * GRID + x]!)
      }
      const mean = ring.reduce((s, v) => s + v, 0) / ring.length
      busy = Math.sqrt(ring.reduce((s, v) => s + (v - mean) ** 2, 0) / ring.length)
    }
    return { w: Number(w) || 0, h: Number(h) || 0, busy, alpha }
  } catch {
    return null
  }
}

/** 每张图一两句提醒（「第 N 张」按连线顺序数）。看不了的图不说话 */
export async function model3dImageChecks(images: string[]): Promise<string[]> {
  const out: string[] = []
  for (const [i, p] of images.slice(0, 4).entries()) {
    let key = p
    try { const st = statSync(p); key = `${p}|${st.size}|${st.mtimeMs}` } catch { continue }
    let lines = cache.get(key)
    if (!lines) {
      const r = await inspectOne(p)
      const who = images.length > 1 ? `第 ${i + 1} 张图` : '这张图'
      lines = []
      if (r && r.w && r.h && Math.min(r.w, r.h) < MIN_SIDE) lines.push(`${who}只有 ${r.w}×${r.h}，Tripo 建议短边至少 ${MIN_SIDE}；先在图片卡上「高清」放大一下更稳`)
      if (r && r.busy != null && r.busy > BUSY) lines.push(`${who}背景比较杂：主体在干净的纯色背景上，出来的模型才不会把背景也长出来。先抠图或换成白底更稳`)
      cache.set(key, lines)
    }
    out.push(...lines)
  }
  return out
}
