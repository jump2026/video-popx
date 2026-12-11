import { existsSync } from 'node:fs'
import { readdir, stat } from 'node:fs/promises'
import { basename, extname, relative, resolve } from 'node:path'
import { ensureLocal } from '../archive.ts'
import { config, paths } from '../config.ts'
import { artifacts, nodes, shots, storedFiles } from '../db/index.ts'
import { outputFiles } from './run.ts'
import type { Film, VideoTier } from './types.ts'
import type { ZipEntry } from '../zip.ts'

/*
 * 一部片打包带走这件事，三个入口都要办：
 * HTTP 的 `GET /api/films/:id/zip`、画布 Agent 的 `download_film`（它给的是同一条链接）、
 * 本机 CLI 的 `pop zip`。2026-08-26 从 `server.ts` 抠出来放这儿，
 * 就是为了别抄第二遍 —— 抄一遍就意味着「按画布装」这种修补只会落在其中一处，
 * 而这一条正是它原本的毛病：`filmBundle` 只认分镜表，画布做的片子打出来是个空壳。
 */

/** 已拼好的成片。目录里翻，不入库 —— ffmpeg 产物是可再生的，没必要建账 */
export async function listOutputs(filmId: string): Promise<{ tier: string; path: string; size: number; at: number }[]> {
  const dir = paths.out(filmId)
  const byPath = new Map<string, { tier: string; path: string; size: number; at: number }>()
  const put = (n: string, size: number, at: number) => {
    if (!/\.(mp4|webm)$/i.test(n)) return
    const path = relative(config.dataDir, resolve(dir, n)).split('\\').join('/')
    if (!byPath.has(path)) byPath.set(path, { tier: n.includes('-final') ? 'final' : 'draft', path, size, at })
  }
  try {
    for (const n of await readdir(dir)) {
      try { const s = await stat(resolve(dir, n)); put(n, s.size, s.mtimeMs) } catch { /* 正被删 */ }
    }
  } catch { /* 本机没有这个目录 */ }
  /* 本机只做临时中转（2026-10-15）：已经传上云、本机删掉了的成片也要列出来 —— 只翻本机目录的话它们就从画布上消失了。
     云端账本里 films/<id>/out/ 底下的就是；时间用上云那一刻（本机那份的 mtime 已经没了） */
  const prefix = relative(config.dataDir, dir).split('\\').join('/') + '/'
  for (const r of storedFiles.under(prefix)) {
    if (!r.key.slice(prefix.length).includes('/')) put(r.key.slice(prefix.length), r.size, r.uploadedAt)
  }
  return [...byPath.values()].sort((a, b) => b.at - a.at)
}

/** 能安全当文件夹名 / 文件名用的一段字。片名是用户填的，里面什么都可能有 */
export const zipSafe = (s: string) =>
  s.replace(/[/\\:*?"<>|\x00-\x1f]+/g, '_').replace(/^\.+/, '_').trim().slice(0, 60) || '影片'

const stamp = (ms: number) =>
  new Date(ms).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })

/**
 * 按**显示宽度**补空格，不是按字符数。
 *
 * 中日韩的字在等宽字体里占两格，而 `padEnd` 数的是码元 ——
 * 拿它排一张「镜01-静帧.jpg」这种列，出来的表格是斜的。
 * 清单是用户解开包之后第一个打开的文件，斜的第一眼就显得糙。
 */
const cjk = /[ᄀ-ᅟ⺀-꓏ꥠ-꥿가-힣豈-﫿︰-﹯＀-｠￠-￦]/
const width = (s: string) => [...s].reduce((n, c) => n + (cjk.test(c) ? 2 : 1), 0)
const padTo = (s: string, w: number) => s + ' '.repeat(Math.max(1, w - width(s)))

/**
 * 一部片的交付物清单，`GET /api/films/:id/zip` 照着它打包。
 *
 * **只装选中的那一版**：每镜当前选中的静帧 + 当前选中的视频，加上已经拼好的成片。
 * 不装历史版本 —— 重抽过五次的片子会变成五倍大，而那四版正是用户看过之后没选的。
 * 想要某一版就去画布上先把它选中，这也保证了「包里的东西 == 页面上看到的东西」。
 *
 * 缺东西不算失败，记进 `notes` 一并写在清单里。一个装了 8 镜、少 2 镜的包，
 * 比一个「有一镜没出图所以整包给你 400」有用得多。
 */
export async function filmBundle(
  film: Film,
  tier: VideoTier,
): Promise<{ entries: ZipEntry[]; notes: string[]; shots: number; cards: number }> {
  const dir = zipSafe(film.title)
  const entries: ZipEntry[] = []
  const notes: string[] = []
  const rows: string[] = []

  /** 收一个文件进包。本地没有就先从云端拉回来 —— 容器换过一台之后 data/ 是空的 */
  const take = async (rel: string | null | undefined, name: string): Promise<string> => {
    if (!rel) return ''
    const full = resolve(config.dataDir, rel)
    if (!existsSync(full) && !(await ensureLocal(rel))) {
      notes.push(`${name} 的文件不在盘上也没从云端取回来，这一份没装进去`)
      return ''
    }
    const s = await stat(full)
    entries.push({ name: `${dir}/${name}`, file: full, size: s.size, mtime: s.mtimeMs })
    return name
  }

  const list = shots.list(film.id)
  const other: VideoTier = tier === 'final' ? 'draft' : 'final'
  for (const s of list) {
    const num = String(s.shotNumber).padStart(2, '0')
    const got: string[] = []

    const img = artifacts.selected(s.id, 'image', null)
    if (img?.path) got.push(await take(img.path, `镜${num}-静帧${extname(img.path)}`))
    else notes.push(`第 ${s.shotNumber} 镜还没出图`)

    // 要的那一档没有就退到另一档，但必须在清单里说出来 ——
    // 用户以为拿到的是成片档，回去剪辑才发现是草稿，那比少一个文件糟糕得多
    const want = artifacts.selected(s.id, 'video', tier)
    const vid = want ?? artifacts.selected(s.id, 'video', other)
    if (vid?.path) {
      const label = want ? tier : other
      got.push(await take(vid.path, `镜${num}-${label === 'final' ? '成片' : '草稿'}${extname(vid.path)}`))
      if (!want) notes.push(`第 ${s.shotNumber} 镜没有${tier === 'final' ? '成片' : '草稿'}档，装的是${other === 'final' ? '成片' : '草稿'}档`)
    } else {
      notes.push(`第 ${s.shotNumber} 镜还没有视频`)
    }

    rows.push(
      [
        String(s.shotNumber).padStart(2, ' '),
        // 0 = 还没定时长，印「—」；印 0s 会被当成「这一镜是零秒」
        (s.durationSeconds > 0 ? `${s.durationSeconds}s` : '—').padStart(4, ' '),
        padTo(got.filter(Boolean).join(' + ') || '（空）', 38),
        s.plotDescription.replace(/\s+/g, ' ').slice(0, 40),
      ].join('  '),
    )
  }

  /*
   * 画布做的片子**没有分镜表** —— 上面那圈一次都不转，包里就只剩清单和成片，
   * 卡上的图和视频一张都不装。用户点「打包下载」拿到的是个空壳，
   * 而画面明明就在画布上摆着。2026-08-26 补：这时候按**画布上的卡**装。
   *
   * 命名沿用 `?nodes=` 那条批量下载的「序号-卡名」，两条路解开包之后长得一样；
   * 序号跟着 `nodes.list` 的 z / createdAt 走，和画布上的堆叠顺序一致。
   *
   * 只在 `!list.length` 时走：有分镜表的片子按分镜装才是用户认的那个顺序，
   * 再把画布上同一批文件重装一遍只会让包平白翻倍。
   *
   * `tier` 在这条路上不起作用 —— 草稿/成片是**卡自己**的属性（`params.tier`），
   * 不是导出时挑的。清单里说一声，免得用户以为选了成片档却拿到草稿。
   */
  const fromCanvas = !list.length
  let cards = 0
  if (fromCanvas) {
    for (const n of nodes.list(film.id)) {
      const files = outputFiles(n)
      if (!files.length) continue
      cards += 1
      const seq = String(cards).padStart(2, '0')
      const label = zipSafe(n.name || n.type)
      const got: string[] = []
      for (const [k, full] of files.entries()) {
        const many = k > 0 ? `-${k + 1}` : ''
        got.push(await take(relative(config.dataDir, full), `${seq}-${label}${many}${extname(full)}`))
      }
      rows.push(
        [
          seq.padStart(3, ' '),
          padTo(got.filter(Boolean).join(' + ') || '（空）', 38),
          `${n.name || '（没名字）'} · ${n.type}`,
        ].join('  '),
      )
    }
    if (!cards) notes.push('画布上还没有任何卡跑出画面')
  }

  for (const o of await listOutputs(film.id)) {
    await take(o.path, `成片/${basename(o.path)}`)
  }

  const spend = artifacts.spend(film.id)
  const manifest = [
    film.title,
    film.logline || '（没写 logline）',
    '',
    `导出时间   ${stamp(Date.now())}`,
    fromCanvas
      ? '档位       跟每张卡自己的设定走（草稿/成片是卡上的属性，导出时不挑）'
      : `档位       ${tier === 'final' ? '成片' : '草稿'}`,
    // 没定时长的镜头单独报个数：把它们当 0 秒加进合计，那个「共 N 秒」就是错的
    fromCanvas
      ? `卡片       ${cards} 张有画面（这部片没有分镜表，按画布上的卡装）`
      : `镜头       ${list.length} 镜 · ${list.reduce((n, s) => n + s.durationSeconds, 0)} 秒`
        + (list.some((s) => !(s.durationSeconds > 0))
          ? `（其中 ${list.filter((s) => !(s.durationSeconds > 0)).length} 镜没定时长，按模型默认档跑）` : ''),
    `画幅       ${film.aspectRatio}`,
    `实际花费   ${spend.points} 点（静帧 ${spend.images} 张、视频 ${spend.videos} 条）`,
    '',
    fromCanvas ? `序号  ${padTo('文件', 38)}卡片` : `镜   秒  ${padTo('文件', 38)}情节`,
    ...rows,
    '',
    notes.length ? '需要留意：' : (fromCanvas ? '每张卡都齐了。' : '每一镜都齐了。'),
    ...notes.map((n) => `  · ${n}`),
    '',
    fromCanvas
      ? '装的是每张卡「当前选中」的那一版。想换版本，回画布上选中另一版再导一次。'
      : '装的是每一镜「当前选中」的那一版。想换版本，回画布上选中另一版再导一次。',
  ].join('\n')

  entries.unshift({
    name: `${dir}/清单.txt`,
    data: Buffer.from(manifest, 'utf8'),
    size: Buffer.byteLength(manifest, 'utf8'),
    mtime: Date.now(),
  })
  return { entries, notes, shots: list.length, cards }
}
