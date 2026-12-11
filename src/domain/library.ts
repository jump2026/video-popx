/**
 * 公共资源库：所有登录用户都能看、都能用（2026-10-24 用户拍板，不分认证 / 会员）。
 * 第一批是「300英雄」的 119 张动漫角色设定板，文件名「角色名（作品名）」就是全部元数据 —— 不打标签，只靠模糊搜索（library-search.ts）。
 *
 * 三个入口同一份：画布 / 首页的网格（GET /api/library 整份清单，浏览器里自己搜）、画布助手 public_library、
 * 用户的 AI（HTTP / MCP）和 CLI（GET /api/library?q= 服务端搜，POST /films/<id>/library/place 放卡）。
 *
 * 放到画布上是一张普通的素材卡（upload），`params.path` 直接指库里的原图 —— 不复制：
 * 文件按内容命名、永不改写（library-store.ts），谁的画布引用它都一样。`data.library` 记着它是库里哪一条，
 * 卡上不显示作品名，助手读卡时靠它知道「这是哪部作品的谁」。
 *
 * 这些图是**角色设定板**（左边全身、右边脸 / 正背面 / 道具几格），是参考图不是画面：连进生成卡的参考口用，别当首帧。
 */
import { config } from '../config.ts'
import { canvases, films, nodes } from '../db/index.ts'
import { applyOps, groupNodesByName } from './graph.ts'
import { pinyinMap, pinyinTableOf, prepareLibrary, searchLibrary, type Prepared } from './library-search.ts'
import { readLibIndex, type LibItem } from './library-store.ts'
import { PINYIN_TABLE } from './pinyin-table.ts'
import { randomUUID } from 'node:crypto'

const PY = pinyinMap(PINYIN_TABLE)
const zh = new Intl.Collator('zh-CN')

let memo: { version: string; items: LibItem[]; prepared: Prepared<LibItem>[]; py: string } | null = null

/**
 * 排好序的清单 + 搜索要的预处理。按清单版本缓存（入库脚本一写，版本就变）。
 *
 * 默认顺序：作品里条目多的排前（Fate 12、海贼王 8…），同作品挨着，作品内按名字拼音 ——
 * 不搜的时候翻下去是一部一部的，而不是 119 张按入库先后乱排。
 */
function lib() {
  const index = readLibIndex(config.dataDir)
  if (memo && memo.version === index.version) return memo
  const count = new Map<string, number>()
  for (const x of index.items) count.set(x.work, (count.get(x.work) ?? 0) + 1)
  const items = [...index.items].sort((a, b) =>
    (count.get(b.work)! - count.get(a.work)!) || zh.compare(a.work, b.work) || zh.compare(a.name, b.name) || a.style.localeCompare(b.style))
  const chars = items.flatMap((x) => Array.from(x.name + x.work))
  memo = { version: index.version, items, prepared: prepareLibrary(items, PY), py: pinyinTableOf(chars, PY) }
  return memo
}

/** 给网格的整份清单。py 是库里用到的字的读音：浏览器自带的那张只有国标六千多字，「纏」这种得这儿补 */
export function libraryList() {
  const m = lib()
  return {
    version: m.version,
    items: m.items.map(({ id, name, work, file, w, h, ph, batch, style }) => ({ id, name, work, file, w, h, ph, batch, style })),
    py: m.py,
  }
}

/** 服务端搜（助手 / 用户的 AI / CLI）。空词 = 按默认顺序列前 limit 条 */
export function librarySearch(q: string, limit = 20) {
  const hits = searchLibrary(lib().prepared, q, PY)
  return {
    total: hits.length,
    items: hits.slice(0, Math.max(1, Math.min(200, limit))).map((h) => ({
      id: h.item.id, name: h.item.name, work: h.item.work, style: h.item.style, path: h.item.file, w: h.item.w, h: h.item.h,
      ...(q.trim() ? { score: h.score } : {}),
    })),
  }
}

export const libraryItem = (id: string): LibItem | null => lib().items.find((x) => x.id === id) ?? null

export class LibraryError extends Error {}

/**
 * 放到画布上。服务端摆位置；多于一张时打成一个组（4 张以内一行、多了宫格，同助手 / CLI 打组的默认排法）。
 * 画布上已经有同一张图的不再放，原样回给调用方（「已在画布」），免得点两次堆出两张。
 */
export function placeLibrary(filmId: string, ids: string[], opts: { canvasId?: string | null; group?: string | null } = {}) {
  if (!films.get(filmId)) throw new LibraryError(`影片 ${filmId} 不存在`)
  const want = [...new Set(ids)].map((id) => [id, libraryItem(id)] as const)
  const missing = want.filter(([, x]) => !x).map(([id]) => id)
  if (missing.length) throw new LibraryError(`库里没有这几条：${missing.join(' ')}。先搜一遍，用回来的 id`)
  if (!want.length) throw new LibraryError('没说要放哪几条')
  if (want.length > 60) throw new LibraryError('一次最多放 60 张')
  const cid = opts.canvasId || canvases.defaultId(filmId)
  const on = nodes.list(filmId, cid)
  const had = new Map<string, string>()
  for (const n of on) {
    const p = (n.params as { path?: unknown } | null)?.path
    if (typeof p === 'string') had.set(p, n.id)
  }
  const fresh = want.map(([, x]) => x!).filter((x) => !had.has(x.file))
  const made = fresh.map(() => randomUUID())
  if (fresh.length) {
    applyOps(filmId, fresh.map((x, i) => ({
      op: 'addNode' as const,
      node: {
        id: made[i]!, type: 'upload', name: x.name,
        params: { path: x.file },
        data: { natRatio: Math.round((x.w / x.h) * 10000) / 10000, library: { id: x.id, name: x.name, work: x.work, style: x.style } },
      },
    })), { canvasId: cid })
  }
  let group: { id: string; name: string } | null = null
  if (made.length > 1) {
    /* groupNodesByName 是「按名字找组，没有才建」—— 第二批再叫「资源库」会并进第一批、两批一起重排。
       放卡要的是新的一组，重名就往后编号 */
    const base = (opts.group || '资源库').trim().slice(0, 36) || '资源库'
    const taken = new Set(on.filter((n) => n.type === 'group').map((n) => (n.name ?? '').trim()))
    let name = base
    for (let k = 2; taken.has(name); k++) name = `${base} ${k}`
    const g = groupNodesByName(filmId, name, made, { layout: made.length <= 4 ? 'row' : 'grid' })
    group = { id: g.id, name: g.name }
  }
  return {
    nodes: fresh.map((x, i) => ({ id: made[i]!, name: x.name, work: x.work, libraryId: x.id })),
    existing: want.map(([, x]) => x!).filter((x) => had.has(x.file)).map((x) => ({ id: had.get(x.file)!, name: x.name, libraryId: x.id })),
    group,
  }
}
