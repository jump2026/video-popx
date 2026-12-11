/**
 * 「分享到首页」和「用这个模板」。
 *
 * 投到首页的是一份快照：**别人复制的是那份快照，不是作者的活项目**。
 * 作者接着改自己的片子，墙上那块不跟着变。
 * 「使用此模板」按下去是在复制者名下建一个「<原名> - 副本」，再把快照灌进去。
 *
 * 这个文件就是那两件事：
 *
 * - `buildSnapshot()` —— 把一部片压成一份**自带图、不指向作者任何东西**的快照
 * - `restoreSnapshot()` —— 把快照在复制者名下摊成一部真片子
 *
 * 后台那颗「复制工程给某个账号」（`copyFilm()`）走的是**同一条链**，
 * 只是快照的图落在新片自己的目录里、不落 `shares/`（下一段）。
 *
 * ## 为什么图必须拷贝，不能引用
 *
 * `mediaAllowed()` 把 `films/<id>/…` 按影片主人判、`assets/<id>-…` 按资产主人判、
 * `uploads/<sub>/…` 按目录名判。快照里但凡留一条指向作者目录的路径，
 * 复制的人打开就是一墙 403 —— 更糟的是反过来：万一哪天那道闸松了，
 * 顺着引用就摸到了别人的私有资产。所以图一律拷进一个**新目录**，
 * 落哪个目录由调用方给（`buildSnapshot(film, bucket)`），**这不是整不整齐的事，是谁看得见**：
 *
 * - 投到墙上的落 `shares/<分享id>/` —— `mediaAllowed` 对 `shares/` 是所有登录用户放行，
 *   那一层目录名的意思就是「这些是作者自己按下按钮公开出去的」。
 * - 后台复制给某个账号的落 `films/<新片id>/` —— 按新片主判，跟收件人自己跑出来的图同一道闸。
 *   **这一档要是图省事落进 `shares/`，等于把一部私有工程对全站放行**，
 *   而按下复制的人只想把片子给一个人。
 *
 * ## 两样东西故意不带
 *
 * 1. **资产绑定**（`characterIds` / `locationId` / `propIds` / 各种 entityRefs / 风格资产）。
 *    那些 id 在复制者库里根本不存在，带过去就是一堆指向虚空的引用。
 *    组装好的提示词文本是带的 —— 人物长什么样已经写在字里了，那是作者的手艺，不是他的私货。
 * 2. **运行状态**（`data.run` / `data.output`）。谁跑过、花了多少、拼出过哪条成片，
 *    是作者账上的事。复制者的画布该是「还没跑过」的样子。
 *
 * ## 视频原来也不带，2026-08-26 撤了
 *
 * 原来的理由是「视频动辄几百 MB，墙上那块是给人照着开工的模板，不是成片分发」。
 * 撤的理由是当天用户报的现场：三个人从首页复制走了同一部片，
 * 作者从成员页进去看，**16 个视频节点全是空卡**。
 * 图带了、提示词带了、连线带了，唯独最贵的那一格是空的 ——
 * 复制的人拿到的不是「照着开工的模板」，是一部**看不出原来长什么样**的片子。
 * 模板的价值恰恰在「你能看见它跑出来是什么效果」，看不见就没人愿意照着开工。
 *
 * 带的仍然只有**画布上那张卡此刻显示的那一版**（`mediaOf()`），
 * 重抽历史一版不带 —— 跟图的规矩一字不差。**成片（`video-clip`）仍然不带**：
 * 它是作者的交付物不是模板的一部分，而且它压根没有产物行（`listOutputs()` 是扫目录）。
 */

import { createHash, randomUUID } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, statSync } from 'node:fs'
import { basename, resolve } from 'node:path'
import { ensureLocal, present, queueArchive } from './archive.ts'
import { config } from './config.ts'
import { artifacts, assets, canvases, db, edges, films, nodes, shots } from './db/index.ts'
import type { Artifact, Film, GraphNode, ShareSnapshot, ShareVideo, Shot, VideoTier } from './domain/types.ts'

/**
 * 快照里不带的自由字段：全是「作者跑过什么」的痕迹。
 *
 * 和创建副本摘的那几格是同一份名单（`server.ts` 的 graph 入口、`canvas.ts` 的
 * `dataCarry`）—— 复制别人的工程和复制自己的节点，落到手上都该是「还没跑过」的样子。
 * `lastRun` / `delivery` 是拉片卡跑完写下的那一段，复制过去底下一个产物都没有。
 */
const DROP_DATA_KEYS = new Set(['run', 'output', 'outputAt', 'lastRun', 'delivery'])

/**
 * 把一个文件拷进 `data/<bucket>/`，返回新的相对路径；取不到就 null。
 *
 * **落点有两种，差别是「谁看得见」不是「放哪儿整齐」**：
 *
 * - `shares/<分享id>` —— 投到首页那面墙的。`mediaAllowed` 对 `shares/` 是
 *   **所有登录用户一律放行**，这正是墙上那块人人打得开的原因。
 * - `films/<新片id>` —— 后台「复制工程给某个账号」的。这一档**不能落进 shares/**：
 *   那是把一部私有工程的图和视频顺手对全站放行了，而按下复制的人只想把片子给一个人。
 *   落在新片自己的目录里，`mediaAllowed` 就按新片主判，跟他自己跑出来的图同一道闸。
 *
 * 名字是 `<路径哈希 8 位>-<原文件名>`：
 * 产物文件名是 `01-image-v1.jpg` 这种**片内唯一、跨片重名**的形状，直接用会互相盖掉。
 * 用源路径的哈希做前缀，同一个源文件永远落到同一个名字上 ——
 * 于是「更新分享」重复跑不会堆出一堆同图异名，而**换了内容一定换名字**
 * （重抽出来的图是新文件新路径），已经复制走的人手上那张不会被悄悄换掉。
 */
async function copyIn(bucket: string, rel: string | null | undefined): Promise<string | null> {
  if (!rel || typeof rel !== 'string') return null
  // 本地没有就先从对象存储回源。拉不回来就当这张图没有 —— 快照宁可缺一张，不能带一条断链
  if (!(await ensureLocal(rel))) return null
  const src = resolve(config.dataDir, rel)
  if (!existsSync(src)) return null
  const safe = basename(rel).replace(/[^\w.-]+/g, '_')
  const destRel = `${bucket}/${createHash('sha1').update(rel).digest('hex').slice(0, 8)}-${safe}`
  const dest = resolve(config.dataDir, destRel)
  if (!existsSync(dest)) copyFileSync(src, dest)
  /*
   * 上云**排队**，不在这儿等（2026-10-15 改）。原来是 `await archive()`：发布一条带几百 MB 视频的作品，
   * 请求要一直挂到每个文件都传完对象存储，动辄一两分钟 —— 前端 45 秒就当它断了自动重发、用户也会再点，
   * 于是后台冒出好几条一模一样的申请（10-15 生产上《来电以后 · MV》4 条，间隔 57–92 秒）。
   * `queueArchive` 是落库的队列（生成产物也走它）：重启接着传、失败 30 秒后重试，本地那份一直在，不会丢。
   */
  queueArchive(destRel)
  return destRel
}

/** 一格画面：路径 + 出处，外加「是图还是视频、哪一档」 */
type Pick = { path: string; model: string; prompt: string; kind: 'image' | 'video'; tier: VideoTier | null }

/** 节点声明的视频档位。和 `run.ts` 的 `nodeArtifact()`、`canvas.ts` 的 `picPath()` 同一个取法 */
function tierOf(n: GraphNode): VideoTier {
  const v = typeof n.params.tier === 'string' ? n.params.tier.trim() : ''
  return v === 'final' ? 'final' : 'draft'
}

/**
 * 声明的那一档没跑出来就退到另一档 —— `picPath()` 就是这么显示的。
 * 快照要跟**画面**一致，不是跟节点参数一致。
 */
function pickVideo(get: (t: VideoTier) => Artifact | null, want: VideoTier): Artifact | null {
  return want === 'final' ? (get('final') ?? get('draft')) : (get('draft') ?? get('final'))
}

/**
 * 画布上这个节点此刻显示的那一格画面 —— 图或视频。
 * 五支和 canvas.ts 的 `picPath()` 一一对应。
 *
 * **`tier` 填的是产物行自己的档位，不是节点 `params.tier` 声明的那个。**
 * 两者会不一样：卡上写着 final、但只有草稿跑出来过时，画布显示的是草稿（上面那个回退）。
 * 这时候落地要是照声明写成 final，复制的人那边 `s.final` 就有了值、指着一个草稿档的文件，
 * 而真正的 final 从此再也补不进去 —— 他跑一版 final 出来，
 * 排序上还得跟这条假的争 `variant`。所以一律以**实际那条产物**为准。
 */
function mediaOf(n: GraphNode): Pick | null {
  const of = (a: Artifact | null): Pick | null =>
    a?.path
      ? { path: a.path, model: a.model, prompt: a.prompt, kind: a.kind as 'image' | 'video', tier: a.tier }
      : null
  // 素材节点的画面跟着 params.path 走，不再单挂一份；
  // 成片节点是扫 out/ 目录出来的（listOutputs），压根没有产物行，而且它不属于模板
  if (n.type === 'upload' || n.type === 'video-clip') return null
  if (n.refKind === 'asset') {
    const a = n.refId ? assets.get(n.refId) : null
    const p = a?.refImages[0]
    return p ? { path: p, model: '', prompt: a?.description ?? '', kind: 'image', tier: null } : null
  }
  if (n.refKind === 'shot') {
    if (!n.refId) return null
    const id = n.refId
    if (n.type !== 'video') return of(artifacts.selected(id, 'image', null))
    return of(pickVideo((t) => artifacts.selected(id, 'video', t), tierOf(n)))
  }
  if (n.type === 'video') return of(artifacts.selectedForNode(n.id, 'video', tierOf(n)))
  return of(artifacts.selectedForNode(n.id, 'image', null))
}

/**
 * 节点 `data` 里存着的本地文件路径，一律拷进新目录、换成新路径（拷不到就清成空串，同 params.path）。
 *
 * 原来只管 `params.path` 和产物，`data` 原样带走 —— 于是里面记着的作者目录跟着进了副本
 * （2026-10-03 全库扫出来的）：音频分离那两张卡的 `separationPath` 还指着原片的 `edit/…`；
 * 导演台卡的 `directorPreview` / `directorScene.shots[].url` 是作者 `uploads/<他>/` 里的图，
 * 复制给别人那人打开就裂（`mediaAllowed` 按目录名那个人判）。按字段名一个个补会再漏，所以按「长得像本地文件路径」整棵扫。
 * `shares/` `styles/` `skill-covers/` 本来就对所有登录用户放行，不拷。
 */
const LOCAL_MEDIA = /^(\/?media\/)?((?:films|uploads|assets|director-reference-snapshots)\/[^\s?#]+\.[A-Za-z0-9]{2,5})$/
async function takeDataPaths(v: unknown, take: (rel: string) => Promise<string | null>): Promise<unknown> {
  if (typeof v === 'string') {
    const m = LOCAL_MEDIA.exec(v)
    if (!m) return v
    const got = await take(decodeURIComponent(m[2]!))
    return got ? (m[1] ? '/media/' + got : got) : ''
  }
  if (Array.isArray(v)) { const out: unknown[] = []; for (const x of v) out.push(await takeDataPaths(x, take)); return out }
  if (v && typeof v === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) out[k] = await takeDataPaths(x, take)
    return out
  }
  return v
}

/** 深层换 id：`childNodeIds`、`sourceScriptNodeId`、时间线里的 `sourceNodeId`… 一次全覆盖 */
function remap(v: unknown, map: Map<string, string>): unknown {
  if (typeof v === 'string') return map.get(v) ?? v
  if (Array.isArray(v)) return v.map((x) => remap(x, map))
  if (v && typeof v === 'object') {
    return Object.fromEntries(Object.entries(v as Record<string, unknown>)
      .map(([k, x]) => [k, remap(x, map)]))
  }
  return v
}

/**
 * 把一部片压成快照。**会往 `data/<bucket>/` 写文件**（见 `copyIn` 那两种落点），所以是 async。
 *
 * 分镜行、节点、边、参数、当前这一版的图和视频全带；上面文件头那两样不带。
 */
export async function buildSnapshot(film: Film, bucket: string): Promise<ShareSnapshot> {
  mkdirSync(resolve(config.dataDir, bucket), { recursive: true })
  const take = (rel: string | null | undefined) => copyIn(bucket, rel)

  const snapShots: ShareSnapshot['shots'] = []
  for (const s of shots.list(film.id)) {
    const { id, filmId, createdAt, updatedAt, ...rest } = s
    void filmId, void createdAt, void updatedAt
    snapShots.push({
      ...rest,
      key: id,
      // 作者的资产 id 一律断开
      characterIds: [],
      locationId: null,
      propIds: [],
      plotDescriptionEntityRefs: [],
      finalImagePromptEntityRefs: [],
      finalVideoPromptEntityRefs: [],
      referenceImage: await take(s.referenceImage),
    })
  }

  /**
   * 画布。**一部片可以有好几张**，而节点和边各自记着自己在哪一张
   * （`nodes.canvasId`）。不带这一格的话，落地时全摊在新片那张「画布 1」上 ——
   * 三张画布的片子复制过去成了一张，卡片彼此叠在一起，边还照连。
   * 老快照没有这一格（读出来 undefined），那时的行为就是「全摊在第一张」，
   * 所以不用升 `v`：对它们来说那**就是**真实情况。
   */
  const snapCanvases = canvases.list(film.id).map((c) => ({ key: c.id, name: c.name }))

  const snapNodes: ShareSnapshot['nodes'] = []
  const pics: ShareSnapshot['pics'] = []
  for (const n of nodes.list(film.id)) {
    const params = { ...n.params }
    if (typeof params.path === 'string' && params.path) params.path = await take(params.path) ?? ''
    const data = await takeDataPaths(Object.fromEntries(
      Object.entries(n.data).filter(([k]) => !DROP_DATA_KEYS.has(k)),
    ), take) as Record<string, unknown>
    // 绑资产的节点降级成一张普通图卡：绑定断掉，名字和画面留着
    const asset = n.refKind === 'asset'
    snapNodes.push({
      id: n.id,
      canvas: n.canvasId,
      type: n.type,
      name: n.name,
      x: n.x,
      y: n.y,
      w: n.w,
      h: n.h,
      parentId: n.parentId,
      z: n.z,
      refKind: asset ? null : (n.refKind as 'shot' | 'film' | null),
      refId: asset ? null : n.refId,
      params,
      data,
    })
    const pic = mediaOf(n)
    const path = pic ? await take(pic.path) : null
    if (pic && path) {
      pics.push({
        node: n.id,
        shot: n.refKind === 'shot' ? n.refId : null,
        kind: pic.kind,
        tier: pic.tier,
        model: pic.model,
        prompt: pic.prompt,
        path,
      })
    }
  }

  /**
   * 分镜表里选中的那一版，画布上没有节点绑着的那些也要带。
   *
   * 不是补丁，是两条并行的入口：画布节点走上面那圈，故事板 / 分镜表走这一圈。
   * CLI 跑出来的片子画布上一个镜头卡都没有（真库里的《零点集合》就是），
   * 只按节点收的话，复制过去分镜表是全的、画面一格没有。
   *
   * 图和视频**各自去重**：同一镜可能画布上有静帧卡、却没有视频卡，
   * 合成一个 Set 的话那一镜的视频会被静帧顶掉。
   * 视频这一档按 `final > draft` 取，**只取一版** —— 跟画布卡一样不带重抽历史。
   */
  const has = (kind: 'image' | 'video') =>
    new Set(pics.filter((p) => (p.kind ?? 'image') === kind).map((p) => p.shot).filter(Boolean))
  const withPic = has('image')
  const withVid = has('video')
  for (const s of snapShots) {
    if (!withPic.has(s.key)) {
      const a = artifacts.selected(s.key, 'image', null)
      const path = a?.path ? await take(a.path) : null
      if (path) {
        pics.push({ node: null, shot: s.key, kind: 'image', tier: null, model: a!.model, prompt: a!.prompt, path })
      }
    }
    if (!withVid.has(s.key)) {
      const a = pickVideo((t) => artifacts.selected(s.key, 'video', t), 'final')
      const path = a?.path ? await take(a.path) : null
      if (path) {
        pics.push({ node: null, shot: s.key, kind: 'video', tier: a!.tier, model: a!.model, prompt: a!.prompt, path })
      }
    }
  }

  return {
    v: 1,
    film: {
      title: film.title,
      logline: film.logline,
      aspectRatio: film.aspectRatio,
      imageQuality: film.imageQuality,
      resolution: film.resolution,
      imageModel: film.imageModel,
      draftVideoModel: film.draftVideoModel,
      finalVideoModel: film.finalVideoModel,
    },
    shots: snapShots,
    canvases: snapCanvases,
    nodes: snapNodes,
    // **顺序就是数据**：首帧尾帧、拼片先后全靠入边顺序（modes.ts 的 framesOf）
    edges: edges.list(film.id)
      .sort((a, b) => a.createdAt - b.createdAt)
      .map((e) => ({
        sourceId: e.sourceId,
        targetId: e.targetId,
        sourceHandle: e.sourceHandle,
        targetHandle: e.targetHandle,
      })),
    pics,
  }
}

/** 封面：作者指定的那张 > 第一镜选中的静帧 > 快照里第一张图。同样拷进 shares/ */
export async function snapshotCover(film: Film, bucket: string, snap: ShareSnapshot):
  Promise<string | null> {
  if (film.cover) {
    const c = await copyIn(bucket, film.cover)
    if (c) return c
  }
  const first = shots.list(film.id)[0]
  const still = first ? artifacts.selected(first.id, 'image', null)?.path : null
  if (still) {
    const c = await copyIn(bucket, still)
    if (c) return c
  }
  return snap.pics[0]?.path ?? null
}

/**
 * **后台复制工程**：把 `src` 这部片在 `toSub` 名下重做一份。
 * 管理员把 A 作者的工程给 B（或者复制到自己名下）走的就是这一条。
 *
 * 走的是分享那套快照 —— 同一条链，不是另起一套：
 * `buildSnapshot` 把画布、节点、边、分镜行、当前这一版的图和视频压出来，
 * `restoreSnapshot` 在新账号名下摊开。差别只有**落点**：图拷进
 * `films/<新片id>/` 而不是 `shares/<id>/`，因为这一份不该对全站放行（见 `copyIn`）。
 *
 * **复制过去缺什么，得先知道再按**（都是快照本来就不带的，文件头两段写了为什么）：
 *
 * - **资产绑定**断开（人物 / 场景 / 道具 / 风格）。那些 id 在收件人库里不存在，
 *   带过去是一堆指向虚空的引用。组装好的提示词文本是带的 —— 人物长什么样已经写在字里。
 * - **运行状态和重抽历史**不带。每张卡带的是它此刻显示的那一版，
 *   收件人拿到的是一部「还没跑过」的片子。成片（video-clip）也不带。
 * - 片名缀「- 副本」，重名再往后编号（`copyTitle`）。
 *
 * 带的那些里最容易被忘掉的是**画布**：一部片可以有好几张，快照现在按张带
 * （`snap.canvases`），不然三张会摊成一张。
 */
export async function copyFilm(src: Film, toSub: string): Promise<Film> {
  /* 先要 id，才知道图往哪儿拷 —— 快照里的路径是拷完就定死的 */
  const id = randomUUID()
  const snap = await buildSnapshot(src, `films/${id}`)
  const film = restoreSnapshot(snap, toSub, id)
  /* 封面单独一趟：它不在 pics 里（可能是作者手挑的一张，也可能哪张卡都没绑） */
  const cover = await snapshotCover(src, `films/${id}`, snap)
  return cover ? films.update(film.id, { cover }) : film
}

/**
 * 这部片的成片文件（绝对路径），没有就 null。给首页那面墙转悬停预览片用。
 *
 * **成片存在 `node.data.output` 里，不在 `artifacts` 表**
 * （`run.ts:717`：拼片是本地 ffmpeg，不花钱，也不落产物行）。
 * 2026-08-26 我就是拿 `artifacts` 数成片，数出「33 张成片卡零产出」这个
 * 正好相反的结论，还据此建议用户去播首镜 —— 而用户手上最大那部成片有 339.5 MB。
 * 账本不对的时候，「没有」和「没查到」长得一模一样。`edit.ts` 的 `videoOfNode`
 * 早就把这一支单列出来了，注释里写的症状是「成片节点上点裁剪说找不到视频，
 * 而片子明明在盘上」—— 同一个坑，它踩在前面。
 *
 * 一张画布可以有**好几张**成片卡（用户那部《白瓷·伊莎登场战》就是两张），
 * **有几支就全都返回**，墙上那块会挨个播（用户 2026-08-27 拍的板）。
 *
 * 原来这儿只挑体积最大的一支，理由是「跑废的半成品常留在画布上」——
 * 那是替作者做主。他把两支都留在画布上，就是两支都算数；
 * 真有半成品，删掉它是他一步的事，而我们猜错了他没有任何办法纠正。
 *
 * 顺序按**画布上从左到右**（同一列再从上到下）—— 节点图的阅读方向就是这个，
 * 作者把哪一支摆在前面，播的顺序就是那个。不按体积、不按时间：
 * 那两个都是我们的判据，只有位置是他自己排的。
 */
export function filmClips(filmId: string): string[] {
  const found: { path: string; x: number; y: number }[] = []
  for (const n of nodes.list(filmId)) {
    if (n.type !== 'video-clip') continue
    const rel = (n.data as { output?: unknown }).output
    if (typeof rel !== 'string' || !/\.(mp4|mov|webm)$/i.test(rel)) continue
    const path = resolve(config.dataDir, rel)
    try {
      statSync(path)
    } catch {
      continue // 盘上没有了 —— 卡还在但文件被清过，当没有
    }
    // 同一个文件被两张卡指着（复制过一张卡）就只算一次，否则会连播两遍同一支
    if (found.some((f) => f.path === path)) continue
    found.push({ path, x: n.x, y: n.y })
  }
  return found.sort((a, b) => a.x - b.x || a.y - b.y).map((f) => f.path)
}

/**
 * 发布面板的候选（2026-10-13 用户拍板：作者 / 管理员自己挑展示哪几条视频、封面从画布选或上传）。
 *
 * 这份清单同时是**服务端校验的唯一依据**：提交上来的视频 / 封面路径必须在这里面（或是本人刚上传的封面），
 * 不然就能借发布把别人目录里的文件拷进公开的 shares/。
 *
 * - cuts：成片 —— 剪辑卡 / 智能剪辑的输出（node.data.output），跟 filmClips 同一个取法，盘上没有的不列；
 * - videos：视频卡此刻显示的那条（mediaOf，跟画布显示一致）；
 * - images：能当封面的图 —— 图片卡 / 资产卡显示的图、上传卡里的图片。
 * 每组按画布、再按从左到右排（节点图的阅读方向，同 filmClips）。
 */
export interface ShareCandidate { path: string; title: string; kind: 'cut' | 'video' | 'image'; nodeId: string; canvasId: string | null; x: number; y: number }
export function shareCandidates(filmId: string): { cuts: ShareCandidate[]; videos: ShareCandidate[]; images: ShareCandidate[] } {
  const cuts: ShareCandidate[] = [], videos: ShareCandidate[] = [], images: ShareCandidate[] = []
  const seen = new Set<string>()
  const add = (list: ShareCandidate[], n: GraphNode, path: string, kind: ShareCandidate['kind'], fallback: string) => {
    if (seen.has(kind + ':' + path)) return
    seen.add(kind + ':' + path)
    list.push({ path, title: (n.name || '').trim() || fallback, kind, nodeId: n.id, canvasId: n.canvasId ?? null, x: n.x, y: n.y })
  }
  for (const n of nodes.list(filmId)) {
    if (n.type === 'video-clip') {
      const rel = (n.data as { output?: unknown }).output
      if (typeof rel !== 'string' || !/\.(mp4|mov|webm)$/i.test(rel)) continue
      if (!present(rel)) continue // 本机只做临时中转：传上云、本机删了的成片照样能选（发布时 copyIn 会拉回来）
      add(cuts, n, rel, 'cut', '成片')
      continue
    }
    if (n.type === 'upload') {
      const p = typeof n.params.path === 'string' ? n.params.path : ''
      if (/\.(png|jpe?g|webp)$/i.test(p)) add(images, n, p, 'image', '上传的图')
      continue
    }
    const m = mediaOf(n)
    if (!m) continue
    if (m.kind === 'video') add(videos, n, m.path, 'video', '视频卡')
    else add(images, n, m.path, 'image', '图片')
  }
  const order = (a: ShareCandidate, b: ShareCandidate) => String(a.canvasId).localeCompare(String(b.canvasId)) || a.x - b.x || a.y - b.y
  return { cuts: cuts.sort(order), videos: videos.sort(order), images: images.sort(order) }
}

/**
 * 按发布面板的选择打包一条作品，落进 `shares/<id>/`（公开、不可撤销，同快照里的图）。
 * - 视频按所选顺序一条条拷进来；取不到就整单报错（宁可不发，不发一块不能播的卡）。
 * - 封面拷进来（前端已经裁成卡片比例、上传好了）。
 * - 开放模板才拍整张画布的快照；**选中的成片一起带进快照**，复制过去那张成片卡不再是空的
 *   （原来成片不进快照，复制的人拿到的是空成片卡 —— 当初的理由是「交付物不属于模板」，
 *   10-13 作者自己选了要展示它，它就该跟着走）。关掉模板就不拍快照、不拷画布里的任何文件。
 */
export async function packShare(o: { film: Film; id: string; picks: ShareCandidate[]; coverRel: string; template: boolean }): Promise<{ videos: ShareVideo[]; cover: string; snapshot: ShareSnapshot | null; nodeCount: number; shotCount: number }> {
  const bucket = `shares/${o.id}`
  mkdirSync(resolve(config.dataDir, bucket), { recursive: true })
  const videos: ShareVideo[] = []
  for (const p of o.picks) {
    const path = await copyIn(bucket, p.path)
    if (!path) throw new Error('「' + p.title + '」那条视频取不到文件，换一条再发')
    videos.push({ path, title: p.title, kind: p.kind === 'cut' ? 'cut' : 'video', nodeId: p.nodeId })
  }
  const cover = await copyIn(bucket, o.coverRel)
  if (!cover) throw new Error('封面取不到文件，重新选一张')
  if (!o.template) return { videos, cover, snapshot: null, nodeCount: 0, shotCount: 0 }
  const snap = await buildSnapshot(o.film, bucket)
  for (const v of videos) {
    if (v.kind !== 'cut' || !v.nodeId) continue
    const n = snap.nodes.find((x) => x.id === v.nodeId)
    if (n) n.data = { ...(n.data ?? {}), output: v.path }
  }
  return { videos, cover, snapshot: snap, nodeCount: snap.nodes.length, shotCount: snap.shots.length }
}

/** 「<原名> - 副本」，重名就往后编号 —— 片名在自己名下是唯一的（`films.byTitle`） */
function copyTitle(base: string, sub: string): string {
  const want = `${base}- 副本`.slice(0, 60)
  if (!films.byTitle(want, { sub })) return want
  for (let i = 2; i < 100; i++) {
    const t = `${want} ${i}`.slice(0, 60)
    if (!films.byTitle(t, { sub })) return t
  }
  return `${want} ${randomUUID().slice(0, 4)}`.slice(0, 60)
}

/**
 * 把快照在这个人名下摊成一部真片子。整批在一个事务里 ——
 * 中途失败留下半部片，比没复制成难收拾得多。
 *
 * 三件容易出错的事，都在这儿解决了：
 *
 * - **父子顺序**：`nodes.parentId` 上有外键，孩子先建就插不进去。所以先全建成无父的，
 *   再回头补 `parentId`。
 * - **`row:<镜头>` 那种端口名**：分镜组每一行一个出口，端口名里嵌着镜头 id，
 *   跟着换成新的，不然线接在不存在的口上。
 * - **边的顺序**：一批边在同一毫秒建完，`createdAt` 全相等，首帧尾帧就成了抽签。
 *   所以按快照顺序显式给 `createdAt`（`edges.create` 为此收这个参数）。
 */
export function restoreSnapshot(snap: ShareSnapshot, sub: string, id?: string, opts?: { title?: string; base?: string }): Film {
  const film = films.create({
    /* 落点 id 由调用方给：后台复制那条要**先知道新片 id**，
       快照里的图才拷得进 films/<新片id>/（见 copyIn 那两种落点）。
       分享导入那条不给，随机一个就行。 */
    id,
    /* 片名默认「原名- 副本」；TV Show「查看制作过程」摊的只读预览要用作品原名（tvshow-preview.ts）。
       从 TV Show 复制时「原名」是**作品标题**（base），不是作者那部源片的名字 —— 看的人只认得墙上那个标题，
       例：「某作品- 副本」 */
    title: opts?.title ?? copyTitle(opts?.base || snap.film.title, sub),
    logline: snap.film.logline,
    aspectRatio: snap.film.aspectRatio,
    imageQuality: snap.film.imageQuality,
    resolution: snap.film.resolution,
    imageModel: snap.film.imageModel,
    draftVideoModel: snap.film.draftVideoModel,
    finalVideoModel: snap.film.finalVideoModel,
    ownerSub: sub,
  })

  db.exec('BEGIN')
  try {
    /** 快照里的占位 id → 新库里的真 id。镜头和节点共用一张表，UUID 不会撞 */
    const map = new Map<string, string>()
    /**
     * 画布先建齐 —— 节点要落在对的那一张上。
     *
     * `films.create` 已经配了一张「画布 1」，所以第一张是**改名**不是新建：
     * 新建的话新片一进去就有一张永远空着的「画布 1」摆在最前面。
     * 老快照没有 `canvases`（08-26 之前的模板），`byCanvas` 就是空的，
     * 下面 `?? null` 让 `nodes.create` 自己去拿默认那张 —— 跟以前一模一样。
     */
    const byCanvas = new Map<string, string>()
    const cvs = snap.canvases ?? []
    if (cvs.length) {
      const first = canvases.list(film.id)[0]
      cvs.forEach((c, i) => {
        const row = i === 0 && first ? (canvases.rename(first.id, c.name) ?? first) : canvases.create(film.id, c.name)
        byCanvas.set(c.key, row.id)
      })
    }
    for (const s of snap.shots) {
      const { key, ...rest } = s
      const row = shots.create(film.id, { ...(rest as Partial<Shot>), id: randomUUID() })
      map.set(key, row.id)
    }
    for (const n of snap.nodes) {
      const id = randomUUID()
      map.set(n.id, id)
    }
    for (const n of snap.nodes) {
      nodes.create(film.id, {
        id: map.get(n.id)!,
        /* 认不出来的画布 key 走 undefined —— `nodes.create` 会落到第一张，
           那正是老快照（整份没有 canvases 这一格）该有的样子 */
        canvasId: (n.canvas ? byCanvas.get(n.canvas) : undefined) ?? undefined,
        type: n.type as GraphNode['type'],
        name: n.name,
        x: n.x,
        y: n.y,
        w: n.w,
        h: n.h,
        // 先不认爹，下一轮再补 —— 外键要求父节点已经在库里
        parentId: null,
        z: n.z,
        refKind: n.refKind,
        refId: n.refKind === 'film' ? film.id : n.refId ? map.get(n.refId) ?? null : null,
        params: n.params,
        data: remap(n.data, map) as Record<string, unknown>,
      })
    }
    for (const n of snap.nodes) {
      if (!n.parentId) continue
      const parent = map.get(n.parentId)
      if (parent) nodes.update(map.get(n.id)!, { parentId: parent })
    }

    const base = Date.now()
    const handle = (h: string) =>
      h.startsWith('row:') ? `row:${map.get(h.slice(4)) ?? h.slice(4)}` : h
    snap.edges.forEach((e, i) => {
      const sourceId = map.get(e.sourceId)
      const targetId = map.get(e.targetId)
      if (!sourceId || !targetId) return
      edges.create(film.id, {
        sourceId,
        targetId,
        sourceHandle: handle(e.sourceHandle),
        targetHandle: handle(e.targetHandle),
        createdAt: base + i,
      })
    })

    /**
     * 画面（图和视频）。文件本身**不再拷一份**，两边指同一个 `shares/<id>/…`：
     * 那些文件是公开的（`mediaAllowed` 放行 `shares/`），而且撤下分享也不删 ——
     * 一份图被 20 个人复制走就存 20 份，是拿盘换一个谁也看不见的整齐。
     * 带上视频之后这条更要紧了：一部片的视频是几百 MB 不是几百 KB。
     * `points` 记 0：复制没有花一分钱，这跟 `artifacts.copyToNode` 是同一条账规矩。
     */
    for (const p of snap.pics) {
      const nodeId = p.node ? map.get(p.node) ?? null : null
      const shotId = p.shot ? map.get(p.shot) ?? null : null
      // 两头都没接住就没有入口能找到它，`artifacts.create` 也会拒
      if (!nodeId && !shotId) continue
      const a = artifacts.create({
        shotId,
        filmId: film.id,
        nodeId,
        // 老快照没有这两格（08-26 之前发布的模板全是纯图），缺省就是它们的真实情况
        kind: p.kind ?? 'image',
        tier: p.tier ?? null,
        model: p.model,
        prompt: p.prompt,
        params: {},
        userId: sub,
      })
      artifacts.patch(a.id, { status: 'completed', path: p.path, points: 0 })
    }
    db.exec('COMMIT')
  } catch (e) {
    db.exec('ROLLBACK')
    // 片子行是在事务外建的，回滚带不走它 —— 留一部空片在人家项目页上比报错还费解。
    // 这儿要**真删**不是软删：这一行从头到尾没成立过，进回收站等于给管理员发一条假账
    try {
      films.purge(film.id)
    } catch {}
    throw e
  }
  return film
}
