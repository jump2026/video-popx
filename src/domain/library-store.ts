/**
 * 资源库（公共资源库）的文件和索引。**这个模块不碰数据库**：入库脚本要 import 它，
 * 而 db/index.ts 一被 import 就在生产库上跑迁移（CLAUDE.md「动过 db/index.ts 就先演练」那条坑），脚本不该沾上。
 *
 * 为什么是一份 JSON 不是一张表：条目只由入库脚本整批写、所有人只读，没有并发写；
 * 不建表就不用迁移，热交接时新老两个进程读同一份文件也不打架。
 *
 * 磁盘上长这样（都在 dataDir 下）：
 *
 *   library/<id>.<ext>          原图。id 是内容 sha256 的前 12 位 —— 同一张图入两次还是一个文件，
 *                               换了图就是新 id，所以文件**永不改写**，浏览器可以缓存一年
 *   library/t/<id>-<w>.webp     四档预览（TIERS），入库时一次做完，不走 /media?w= 的现做 + 24 小时缓存
 *   library/index.json          条目清单
 *
 * 不上云（同风格库 styles/，local-cache.ts 文件头「不属于上云范围的」那一类）：这是平台自己的内容，
 * 不是用户的东西；丢了拿原始压缩包重跑一遍入库脚本就回来了，id 由内容决定，画布上已经放下的卡照样认得。
 */
import { existsSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

/** 预览档：256 / 512 给网格（浏览器按格子宽 × 像素比自己挑），1024 给画布卡，2048 给大图预览 —— 2048 的 webp 约 76 KB，原图 PNG 2.5 MB */
export const LIB_TIERS = [256, 512, 1024, 2048] as const

export interface LibItem {
  id: string
  /** 角色名，文件名括号前那段 */
  name: string
  /** 作品名，文件名括号里那段（文件名里不能有冒号，「Re_」入库时改回「Re:」） */
  work: string
  /** 原图相对 dataDir 的路径：library/<id>.png */
  file: string
  w: number
  h: number
  bytes: number
  /** 32 像素宽的占位小图（data:image/webp;base64,…），两百来字节，随清单一起到，大图没来之前先有个轮廓 */
  ph: string
  /** 哪一批进来的（「300英雄·第一批」） */
  batch: string
  /** 画风。以后同一批角色出别的画风，就是同名同作品、style 不同的另一条 */
  style: string
  added: number
}

export interface LibIndex { version: string; updatedAt: number; items: LibItem[] }

export const libDir = (dataDir: string) => resolve(dataDir, 'library')
export const libIndexPath = (dataDir: string) => resolve(libDir(dataDir), 'index.json')
/** 第 w 档预览的相对路径（相对 dataDir） */
export const libTierRel = (id: string, w: number) => `library/t/${id}-${w}.webp`
/** 原图路径 → 条目 id；不是库里的文件回 null */
export const libIdOf = (rel: string): string | null => /^library\/([0-9a-f]{12})\.(png|jpe?g|webp)$/.exec(rel)?.[1] ?? null

let cache: { at: number; dir: string; index: LibIndex } | null = null

/** 读清单。按文件 mtime 缓存：入库脚本写完，下一次请求就是新的，不用重启 */
export function readLibIndex(dataDir: string): LibIndex {
  const p = libIndexPath(dataDir)
  if (!existsSync(p)) return { version: '0', updatedAt: 0, items: [] }
  const at = statSync(p).mtimeMs
  if (cache && cache.at === at && cache.dir === dataDir) return cache.index
  const index = JSON.parse(readFileSync(p, 'utf8')) as LibIndex
  cache = { at, dir: dataDir, index }
  return index
}

/** 写清单：先写临时文件再改名，读的那边永远拿到一份完整的 */
export function writeLibIndex(dataDir: string, index: LibIndex) {
  const p = libIndexPath(dataDir)
  const tmp = `${p}.${process.pid}.tmp`
  writeFileSync(tmp, JSON.stringify(index))
  renameSync(tmp, p)
}
