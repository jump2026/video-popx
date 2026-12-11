/**
 * 剧本设定器（题材 / 画风封面）和导演分镜（官方角色 / 自定义预设头像）的图，随包发。
 *
 * 题材 / 画风封面只用文字提示词画，文件名带 -v2（immutable，换图就换名）。
 * 导演头像（director/、director-preset/，文件名带 -3d）是彩色 3D 卡通，一位一个人设和主色，缩到转轮上 90px 也分得开。
 * 「没设头像」的兜底用「电影」那张预设头像，见 director-mode.ts 的 DIRECTOR_AVATAR_FALLBACK。
 *
 * 发法同 director-covers.ts / fonts：启动读一次进内存、白名单查表、不拼路径、不鉴权、immutable 一年。
 * 白名单就是下面四个目录的文件清单 —— 请求路径只拿来查 Map，从不拼进文件路径。
 * 换图就换文件名（immutable 才成立）。
 */
import { readdirSync, readFileSync } from 'node:fs'
import { extname, resolve } from 'node:path'

export const COVER_PATH = '/assets/covers/'

const DIR = resolve(import.meta.dirname, '..', '..', 'assets', 'covers')
// skills：内置文字型 Skill 的封面（2026-10-15 MiniMax H3 那 9 条，从官方仓库 assets/*.gif 截的一帧，见 assets/skills/minimax-h3/NOTICE；
// 10-17 official-* 三条是我们自己生成的，来源没有许可证，不截源仓库的图）
const GROUPS = ['genre', 'style', 'director', 'director-preset', 'skills']
const TYPES: Record<string, string> = { '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg' }

const CACHE = new Map<string, { buf: Buffer; type: string }>()
for (const g of GROUPS) {
  let names: string[] = []
  try {
    names = readdirSync(resolve(DIR, g))
  } catch (err) {
    console.warn(`[covers] 读不到 ${resolve(DIR, g)}：${(err as Error).message} —— 这一组封面会发 404`)
  }
  for (const n of names) {
    const type = TYPES[extname(n)]
    if (type) CACHE.set(COVER_PATH + g + '/' + n, { buf: readFileSync(resolve(DIR, g, n)), type })
  }
}

export const coverFile = (path: string): { buf: Buffer; type: string } | undefined => CACHE.get(path)
