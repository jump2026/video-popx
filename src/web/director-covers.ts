/**
 * 随包发的导演封面（导演分镜那七位的卡面，2026-09-23）。
 *
 * 为什么自己发、不挂外链：HELL GRIND 那张挂的是 higgsfield 的 CDN，用户那边能开；
 * 这七张原图挑自 Wikimedia Commons，而 upload/thumb.wikimedia.org 在大陆**多半打不开**——
 * 卡面上七个碎图标比没有封面更糟。所以下载、居中裁成 720 方图、JPEG 0.86 存进 assets/directors/，
 * 按 fonts.ts 那一套发：启动读一次进内存、白名单查表、不拼路径、不鉴权、immutable 一年。
 *
 * 出处（都是 Commons 上的公开授权图，挑选过程在 2026-09-23 那次提交说明里）：
 *   auto-director            Samyang 12mm T2,2 Cine.jpg
 *   tvc-director             Casio Edifice WR100M, 1811051918, ako.jpg
 *   suspense-drama-director  Dark alley (3367176352).jpg
 *   spoken-sales-director    Shure MV7 microphone.jpg
 *   animation-plot-director  彼 (he, anime-style illustration).png
 *   documentary-director     Cameraman audacieux.jpg
 *   beat-sync-mv-director    Beach-Please-2022-crowd-stage-lights-night-performance.jpg
 *
 * 换图就换文件名（同 fonts 的规矩，immutable 才成立）。
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

export const DIRECTOR_COVER_PATH = '/assets/directors/'

const NAMES = [
  'auto-director', 'tvc-director', 'suspense-drama-director', 'spoken-sales-director',
  'animation-plot-director', 'documentary-director', 'beat-sync-mv-director',
]

/** URL 路径 → assets/directors/ 下的文件名 */
export const DIRECTOR_COVERS: Record<string, string> = Object.fromEntries(
  NAMES.map((n) => [DIRECTOR_COVER_PATH + n + '.jpg', n + '.jpg']),
)

export const directorCoverUrl = (slug: string): string => DIRECTOR_COVER_PATH + slug + '.jpg'

const DIR = resolve(import.meta.dirname, '..', '..', 'assets', 'directors')

const CACHE = new Map<string, Buffer>()
for (const [path, name] of Object.entries(DIRECTOR_COVERS)) {
  try {
    CACHE.set(path, readFileSync(resolve(DIR, name)))
  } catch (err) {
    console.warn(`[covers] 读不到 ${resolve(DIR, name)}：${(err as Error).message} —— ${path} 会发 404，卡面露底色`)
  }
}

export const directorCoverBytes = (path: string): Buffer | undefined => CACHE.get(path)
