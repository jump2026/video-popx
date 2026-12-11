import { generationStopMessage } from '../pipeline/model-fallback.ts'
import { generationRetryReceipt, GenerationRetryStopped, type GenerationRetryReceipt } from './generation-retry.ts'
import { interruptSubmissions } from '../pipeline/submission.ts'
import { renderEditorTimeline, type TimelineSource } from '../pipeline/smart-cut-timeline.ts'
import { normalizeTimelineShape } from '../web/smart-cut-shape.js'
import { compositionSize } from '../web/smart-cut-overlay.js'
import { generationAlreadyCompleted } from '../pipeline/result-delivery.ts'
import { probeMedia } from '../pipeline/breakdown.ts'
import { existsSync } from 'node:fs'
import { mkdir, rm } from 'node:fs/promises'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { randomUUID } from 'node:crypto'
import { planSmartCut, renderSmartCut } from '../pipeline/smart-cut.ts'
import { validateSmartCut } from './smart-cut.ts'
import { relative, resolve } from 'node:path'
import { archive, localizeAll } from '../archive.ts'
import { config, paths } from '../config.ts'
import { channelOf } from '../credentials.ts'
import { MEDIA_UNAVAILABLE } from '../source/media.ts'
import { sourceVideoInputMode } from '../source/video-input.ts'
import { artifactCandidates, artifacts, assets, db, defaultAudioModel, edges, films, nodes, shots, users, type Scope } from '../db/index.ts'
import { assembleFilm } from '../pipeline/assemble.ts'
import { runBreakdown as runBreakdownPipeline } from '../pipeline/breakdown.ts'
import { runScriptPipeline } from '../pipeline/script.ts'
import { runTextPipeline } from '../pipeline/text.ts'
import {
  collectOne,
  generatePortrait,
  isCollecting,
  produceAudio,
  produceModel3d,
  audioGenModel,
  produceImage,
  produceLongVideo,
  produceSegmentRetake,
  produceVideo,
  refund,
  resumeUnfinished,
  settle,
  toolCharged,
  toolStamp,
  type GenOptions,
  type AudioSpec,
  type RetakeSegment,
  type VideoSpec,
} from '../pipeline/generate.ts'
import { toolOfNode } from './tool-pricing.ts'
import { discover, discoverAudio } from '../gateway/client.ts'
import { estimatePoints } from '../gateway/llm.ts'
import { imageExtraValues, portraitModel } from '../gateway/params.ts'
import { supportsVideoEdit } from '../gateway/seedance.ts'
import { assembleImagePrompt, assembleVideoPrompt } from './assembler.ts'
import { quoteOne } from './quote.ts'
import { landBreakdown } from './breakdownLand.ts'
import { expandGroupSources } from './group-sources.ts'
import { allAssets, cardAssets, landScriptCard } from './scriptCard.ts'
import { fileKind, nodeKind, VIDEO_EXT } from './media.ts'
import { type CameraPreset, hasMentions, resolveMentions, type SlotGroup, slotsOf } from './mentions.ts'
import { framesOf, modeSpec } from './modes.ts'
import { applyOps, ensureGraph, filmRatio } from './graph.ts'
import { boxOf } from './groups.ts'
import { resolvePortraitAsset } from './portraits.ts'
import { isNodeType, NODE_SPECS, videoSoundMode } from './nodeTypes.ts'
import { videoResolutionForTier } from './video-mode.ts'
import { audioHoldPoints, isHidden } from './models.ts'
import { facesName, model3dCardQuote, model3dChainSteps, model3dVariantParams, uvSchemesOf, viewsFor, type Model3dInputs } from './model3d.ts'
import { tripoConfigured } from '../gateway/tripo.ts'
// 这一条和 `playbooks.ts` 里的 `import { outputFile } from './run.ts'` 构成一个环。
// ESM 撑得住（两边都只在函数体里用对方，模块初始化那一刻谁都不碰谁），
// 但它是真的环 —— 这里只取纯函数，模块初始化阶段不执行。
import { assertToolbarPlaybookAvailable, getPlaybook, playbookPrompt, type PortraitPick } from './playbooks.ts'
import type { Artifact, GraphEdge, GraphNode, NodeRun, Shot, VideoTier } from './types.ts'

/**
 * 画布的执行层：点一个节点的「运行」，或者把整张图跑一遍。
 *
 * 这里是节点参数**真正生效**的地方。在此之前画布上填的模型、画幅、时长、提示词
 * 只是存着好看 —— 生成走的是 `generateStill/generateMotion`，那两个只读影片和分镜配置。
 * 参数填了不生效比不让填更坏：人以为自己调过了。
 *
 * 三条规矩：
 *   1. 参数优先级永远是「节点 params → 绑定的分镜/影片配置 → 兜底」。
 *      节点没填的字段才回落，不是反过来。
 *   2. 状态写进 `node.data.run`，且**只在真的变了才写**。画布 4 秒轮询一次，
 *      每轮改一次时间戳会让内容指纹每轮都变，正在播的视频会被重建掐断。
 *   3. 同一个节点、同一部片同时只能有一次运行在跑。重复下单就是重复扣费，
 *      而**网关那边没有幂等键可用** —— 所以这道闸只能长在我们这边，而且要长两层：
 *      内存里的 `runningNodes`（挡同一进程内的并发，**并且让想等它的人等得到** ——
 *      存的是那一发的 promise，不是光一个 id，见 `ensureUpstream`），加库里的 `inFlightOrder`
 *      （挡「等待超时提前返回」和「重启之后」这两种内存闸盖不住的）。
 *      两层都在 `runNode` 里，于是三个入口共用同一道，不管是谁调的。
 */

// ---------------------------------------------------------------- 运行中的闸

const runningNodes = new Map<string, Promise<NodeRunResult>>()
const runningFilms = new Set<string>()
const ffprobe = promisify(execFile)

type PortraitFaceBox = { x: number; y: number; width: number; height: number }

async function cropPortraitFace(source: string, face: PortraitFaceBox, index: number): Promise<string> {
  const probe = await ffprobe('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'json', source])
  const stream = JSON.parse(probe.stdout).streams?.[0]
  const width = Number(stream?.width), height = Number(stream?.height)
  if (!width || !height) throw new Error('无法读取人脸参考图尺寸')
  const x = Math.max(0, Math.min(width - 2, Math.floor(face.x * width)))
  const y = Math.max(0, Math.min(height - 2, Math.floor(face.y * height)))
  const w = Math.max(2, Math.min(width - x, Math.ceil(face.width * width)))
  const h = Math.max(2, Math.min(height - y, Math.ceil(face.height * height)))
  const dir = resolve(config.dataDir, 'tmp', 'portrait-faces')
  await mkdir(dir, { recursive: true })
  const out = resolve(dir, `${randomUUID()}-${index}.png`)
  await ffprobe('ffmpeg', ['-y', '-i', source, '-vf', `crop=${w}:${h}:${x}:${y}`, '-frames:v', '1', out])
  return out
}

export class AlreadyRunning extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'AlreadyRunning'
  }
}

/**
 * 「这张卡这一次没什么可跑的」—— **不是失败**。
 *
 * 和 `spec.runnable === false` 那道闸是同一件事，只是判据在参数里而不在类型上：
 * 一张要求空着的文本卡就是便签，跳过它是正当结果。
 *
 * 分成两类是因为卡面差别很大：failed 会在卡顶挂一条**红条**，
 * 而这种卡永远跑不成功（便签就该是便签），那条红条**再也不会被清掉**。
 * 2026-08-23 截图时撞见的：一张好好的便签顶着「失败」，像是坏了。
 *
 * 界面上按钮已经是 disabled 的，所以人点不到这条路；
 * 会走到这儿的是 **`run_nodes` 批量跑**（框一批卡里混着便签）
 * 和 HTTP / Agent 直接按 nodeId 调 —— 那两处正好都该「跳过」而不是「报错」。
 */
export class NothingToRun extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'NothingToRun'
  }
}

export const isNodeRunning = (nodeId: string) => runningNodes.has(nodeId)

/**
 * **一单最多算「在飞」多久。** 这么久以外的不再拦：这种只可能是网关那边把任务弄丢了、
 * 永远不给终态 —— 再拦下去这个节点就锁死了，一辈子重跑不了。
 *
 * **这条必须比 `GIVE_UP_MS` 长，那是个不变量，不是巧合。**
 * 正常情况下先到的是 `expireStale` 那条死线：它判死、退钱、把卡涂红，
 * 于是这条产物不再 `unfinished`，拦自然就松了 —— 用户看得见发生了什么。
 * 这条只是「万一 `expireStale` 没生效」的兜底。
 * 要是反过来（这条比死线短），中间那段时间就成了一个**没人说话的重复下单窗口**：
 * 单还在网关那边跑、卡还写着「运行中」，而闸已经放开了，用户点一下就是再扣一次点。
 *
 * 2026-09-03 用户把死线从 1 小时改成 24 小时，这条跟着从 6 小时抬到 25 小时。
 * 抬它不是另做一件事，是**保住原来的顺序** —— 不抬的话上面那个窗口正好有 18 小时。
 */
const IN_FLIGHT_MS = 25 * 60 * 60 * 1000

/**
 * 这个节点身上还有没有一条**单真下出去了、结果还没收回来**的产物。
 *
 * 判据在产物行上，不在 `node.data.run` 上。下单发生在 `setRun(running)` **之后**，
 * 进程死在这两步中间时节点身上 artifactId / jobId **都还是 null**，产物行却已经带着
 * jobId 在网关那边跑着（`orphanRun` 那个 2026-08-22 的现场）。只看节点会正好放过
 * 最贵的那一种；而 `unstickRuns()` 对它是按规矩跳过的（留给巡检），
 * 所以「开机之后就干净了」也不成立。
 *
 * 反过来，节点记着 jobId 的那种这儿一样认得出来 —— `syncNodeRun` 保证两边同步，
 * 产物被 `expireStale` 判死时节点也跟着变 failed。一处判据，不用对两份。
 */
export const inFlightOrder = (nodeId: string): Artifact | null =>
  artifacts
    .forNode(nodeId)
    .find(
      (a) =>
        a.jobId && (a.status === 'pending' || a.status === 'running') &&
        Date.now() - a.createdAt < IN_FLIGHT_MS,
    ) ?? null

export const isFilmRunning = (filmId: string) => runningFilms.has(filmId)

// ---------------------------------------------------------------- 状态

/**
 * 写一次运行状态。内容没变就一个字节都不写 —— 见文件头第 2 条。
 * 读的是最新的行而不是调用方手里那份：一次运行里要写好几次，中间节点可能被改过名。
 */
function setRun(nodeId: string, run: Omit<NodeRun, 'at'>): NodeRun | null {
  const cur = nodes.get(nodeId)
  if (!cur) return null
  const prev = cur.data.run as NodeRun | undefined
  if (
    prev &&
    prev.status === run.status &&
    prev.artifactId === run.artifactId &&
    prev.jobId === run.jobId &&
    prev.points === run.points &&
    prev.message === run.message
  ) {
    return prev
  }
  const next: NodeRun = { ...run, at: Date.now() }
  nodes.update(nodeId, { data: { ...cur.data, run: next } })
  return next
}

const blank = { artifactId: null, jobId: null, points: null, message: null }

/**
 * 产物状态 → 卡片上那条状态条。
 *
 * **「还没收回来」不等于「失败」。** 网关那边一条视频跑过 20 分钟，我们这边的轮询
 * 就先松手了（`waitForJob` 的默认超时），产物行照样留着 `running` 和 jobId 等着再收。
 * 原来这里一句 `art.status === 'completed' ? 'done' : 'failed'`，
 * 把这种「还在跑」一律涂成红的失败 —— 用户看到失败，唯一能点的是「重跑」，
 * 于是为同一条片子再付一次钱，而先前那条其实十分钟后就出好了，只是没人去取。
 */
const runStatusOf = (a: { status: string }): NodeRun['status'] =>
  a.status === 'completed' ? 'done' : a.status === 'failed' ? 'failed' : 'running'

/**
 * 把一条产物的最新状态贴回它所属的节点。巡检收到东西之后要调，否则卡片上那条
 * 「还在跑」永远不会自己变成完成 —— 画布只认 `node.data.run`。
 *
 * 只认领自己那一条：节点上记的 artifactId 不是它就不动。中间用户可能又跑了一次，
 * 那次的状态才是当前的，不能被一条迟到的旧任务盖掉。
 *
 * jobId 那半边必须**两边都非空**才算认上。原来写的是 `prev.jobId !== a.jobId`，
 * 两个都是 null 时 `null !== null` 为假 —— 于是「下单没成功的产物」和
 * 「下单没成功的节点」会互相认领，谁碰上谁就算谁的。平时撞不上是因为
 * 没有 jobId 的产物根本进不了巡检（`unfinished()` 滤掉了），
 * 而 `expireStale()` 恰好就是专门来捞这一种的。
 */
export function syncNodeRun(a: Artifact): boolean {
  if (!a.nodeId) return false
  const cur = nodes.get(a.nodeId)
  const prev = cur?.data.run as NodeRun | undefined
  if (!cur || !prev) return false
  if (prev.artifactId !== a.id && !(a.jobId && prev.jobId === a.jobId) && !orphanRun(prev, a)) return false
  const status = runStatusOf(a)
  if (prev.status === status && status !== 'done' && prev.message === a.error) return false
  setRun(a.nodeId, {
    status,
    artifactId: a.id,
    jobId: a.jobId,
    points: a.points,
    message: status === 'done' ? null : a.error,
  })
  return true
}

/**
 * 第三条认领路径：**这条产物属于一个无主的运行中节点。** 2026-08-22 补的。
 *
 * 上面那两条（artifactId 对上、jobId 对上）都要求节点身上**记着**点什么，
 * 而 `runNode` 开跑那一刻写进去的是 `{...blank, status:'running'}` ——
 * artifactId 和 jobId **都是 null**，真值要等 dispatch 返回才补。
 * 于是「下了单、进程没了」留下的节点，两条路一条都走不通：
 * 巡检把片子收回来了、文件落盘了、点数结算了，`syncNodeRun` 却一句
 * `return false` 把它扔掉，卡片永远停在「生成中…」。
 *
 * 现场（用户 2026-08-22 报「这个视频明明已经好了，却没有取完回来完成的状态」）：
 *
 *     节点 0c65cc58「T台走秀·二次元游戏觉醒 8-16秒」 run={running, artifactId:null, jobId:null, at 14:52:56}
 *     产物 a68c4d1c  14:52:57 建 → 15:31:58 completed，8 点，文件在盘上
 *     14:54 我提交、14:55 重启（ship 的在途闸只拦「没拿到 jobId」的那种，
 *           这条有 jobId，钱是安全的，所以放行 —— 那个判断没错，错的是这儿接不住）
 *
 * `unstickRuns()` 也接不住：它只在开机跑一次，而开机那一刻这条产物还在 running，
 * 它照规矩「留给巡检」跳过了；等真收回来已经是 39 分钟后，没有第二次开机。
 * 同一张画布上另外两个节点没事，正因为它们的 `runNode` **活到了返回**
 * （`waitForJob` 20 分钟超时后补上了 artifactId/jobId），第一条路就通了。
 *
 * 认领条件写紧三道，避免一条迟到的旧产物去认一次新的运行：
 *   1. 节点确实是「运行中且什么都没记」—— 记了东西的走前两条路，不归这儿；
 *   2. 产物是这次运行开始之后才建的（`createdAt >= at`）；
 *   3. 产物是这个节点名下**最新**的那条 —— 超长视频一节点多产物，只让最后一段作数。
 *
 * 顺带补上的一个洞：`expireStale()` 判死之后也调 `syncNodeRun`，
 * 在这之前无主节点连那条死线（当时 1 小时，现在 24）都豁免了 —— 产物写成 failed，卡片照转不误。
 */
function orphanRun(prev: NodeRun, a: Artifact): boolean {
  if (prev.status !== 'running' || prev.artifactId || prev.jobId) return false
  if (a.createdAt < prev.at) return false
  const newest = artifacts.forNode(a.nodeId!).sort((x, y) => y.createdAt - x.createdAt)[0]
  return newest?.id === a.id
}

/** 每张图上一次自动去取的时刻。画布 4 秒轮询一次，不能让它变成 4 秒查一次网关 */
const lastReap = new Map<string, number>()

/**
 * 打开/刷新画布时顺手去取一次没收完的东西。**不下单、不扣点，只是拿已有的 jobId 再问一次网关。**
 *
 * 为什么挂在「刷新」上而不是给一颗按钮：卡上没画面的时候，人本来就会刷新一下看看好了没 ——
 * 那一下就该是「去取」。多一颗按钮等于要求用户先知道「超时不等于失败」这件事，
 * 而这件事本来就是我们该自己知道的。
 *
 * 三层节流，缺一层都会变成对网关的连发：
 *  1. 同一张图 15 秒内只发起一次（画布 4 秒轮一次，不掐就是 4 倍流量）；
 *  2. 每条产物只等 6 秒就撒手，等不到留给 5 分钟一次的巡检 —— 这是挂在页面请求上的，
 *     不能让一次 GET 拖 20 分钟；
 *  3. `collect()` 里的 collecting 集合保证同一条产物同时只有一个收件人。
 *
 * 整个过程不阻塞页面：调用方拿不到也不等它的结果，收到了下一次轮询自然就看见画面了。
 */
export function reapFilmSoon(filmId: string, opts: GenOptions = {}, everyMs = 15000): void {
  /*
   * 节点侧的兜底放在 15 秒节流**外面**，每次拉数据都跑。
   * 它一次网关都不问，只是拿库里已经躺着的产物状态去对节点上那行 run
   * （几条带索引的小查询），节流对它没有意义；
   * 而「画面早就好了、卡片还在转」这件事的止损窗口恰好就是这一下 —— 画布 4 秒轮一次。
   */
  unstickRuns(filmId)
  const now = Date.now()
  if (now - (lastReap.get(filmId) ?? 0) < everyMs) return
  lastReap.set(filmId, now)
  const stuck = artifacts.unfinished().filter((a) => a.filmId === filmId)
  if (!stuck.length) {
    // 一条都没有也要判一次死：没有 jobId 的那种进不了 unfinished()，
    // 全靠这一句才轮得到它（见 staleUnfinished 的注释）
    expireStale(filmId)
    return
  }
  void (async () => {
    // 慢任务不堵住整张画布；最多三个收件人，保留 collect 的单任务互斥。
    let next = 0
    const worker = async () => {
      for (;;) {
        const a = stuck[next++]
        if (!a) return
        const got = await collectOne(a.id, opts, 6000).catch(() => null)
        if (got) syncNodeRun(got)
      }
    }
    await Promise.all(Array.from({ length: Math.min(3, stuck.length) }, worker))
    // 判死放在收完之后：先给它最后一次机会，网关这会儿要是出结果了就按成功算
    expireStale(filmId)
  })()
}

/**
 * 一单最多等多久 —— **超过这个岁数还没回来的，判失败。**
 *
 * 2026-08-18 用户提的：朽木露琪亚有一条 H3 视频三十多分钟没动静，
 * 「我想把视频素材卡的时间上限设置为一个小时，只要是超过一个小时的视频素材卡还没有返回的都报失败」。
 *
 * 在这之前**整条链路上没有任何放弃的界限**，这不是疏忽是三处各自正确的决定叠出来的：
 *   - `waitForJob` 的 20 分钟只是**这一次等待**的上限，超时故意不判失败、jobId 留着；
 *   - `unfinished()` 不带岁数条件，于是巡检会一直问下去；
 *   - `unstickRuns()` 明写「还没收完的留着」，因为把在跑的涂成失败等于骗用户重跑重付。
 * 三条合起来的效果是：上游要是干脆不回话，那张卡**永远**转圈。所以缺的正是这一道。
 *
 * 为什么一档就够、不按图片/视频分：视频是最慢的一档，图片比它快一个数量级。
 * 按最慢的定，对快的只会更宽松。
 *
 * **2026-09-03 用户把它从 1 小时改成 24 小时。** 改的是「等不到」这条线，
 * 不是别的：巡检、退款、措辞一个字没动。
 * 一小时那版当初是照「视频实测几分钟量级」定的，而这条线判死之后**钱要退、卡要红**，
 * 判早了的代价是把一单还在跑的活当场宣布死亡 —— 用户看见的是失败，
 * 于是去重跑，而重跑就是重新下单重新扣点。放宽到 24 小时是把这个方向的误伤压到最小：
 * 它本来就只该抓「上游干脆不回话」那一种，不该跟慢任务抢时间。
 */
const GIVE_UP_MS = 24 * 60 * 60 * 1000
/** 视频卡等待上限由 VIDEO_GENERATION_TIMEOUT_MINUTES 配置，默认 60 分钟。 */
const VIDEO_GIVE_UP_MS = config.videoGenerationTimeoutMinutes * 60 * 1000

/**
 * **图片单独一条线：15 分钟。** 2026-10-13 用户定的。
 *
 * 依据是近 60 天 3324 张成功的图，从下单到收齐**没有一张超过 15 分钟**
 * （最慢 gpt-image-2 487 秒，flare 427 秒，Midjourney 约 5 分钟）；
 * 生成完到文件收齐 p99 是 30 秒、最慢不到 5 分钟。图片比视频快一个数量级，
 * 套着视频那条 24 小时，就是让一张早就不会来的图在卡上「生成中」挂一整天。
 * 那 21 张就是这么挂了三四个星期的（上游出了图、两个下载地址都 404、网关备份也失败）。
 *
 * 代价写在这儿：判死之后上游才跑完的那一单，网关照样扣部署方的点；用户这边不扣、可以直接重跑。
 * 按历史数据这件事一次都还没发生过。
 */
const IMAGE_GIVE_UP_MS = 15 * 60 * 1000

/** 这一类产物等多久算「不会来了」，以及给人看的那几个字 */
export const giveUpOf = (kind: string): { ms: number; label: string } =>
  kind === 'image' ? { ms: IMAGE_GIVE_UP_MS, label: '15 分钟' }
    : kind === 'video' ? { ms: VIDEO_GIVE_UP_MS, label: config.videoGenerationTimeoutMinutes + ' 分钟' }
      : { ms: GIVE_UP_MS, label: '24 小时' }

/**
 * 把超过时限（图片 15 分钟、视频按环境配置，其余 24 小时）还没回来的产物判成失败。
 * 源站任务只标记本地等待超时，保留任务号；不推断源站终态或退款状态。
 *
 * 措辞是这个函数最要紧的部分，不是它的逻辑。用户看到「失败」的第一反应是重跑，
 * 而重跑 = 重新下单 = 再扣一次点。所以两种情况的话必须分开说：
 *   - 有 jobId：钱可能真花了（网关对失败任务照样报点数），退款走 `refund()`；
 *     这一单在上游可能还挂着，jobId 写进错误里留个凭据。
 *   - 图片/视频没有 jobId：先按提交中断处理，不能据此断言未受理或上游未扣费。
 */
export function expireStale(filmId?: string): number {
  const interrupted = interruptSubmissions(filmId)
  for (const id of interrupted) syncNodeRun(artifacts.get(id)!)
  const now = Date.now()
  const dead = artifacts
    // 视频可配置为少于 15 分钟，先按图片和视频中更短的上限捞，再按各自时限筛。
    .staleUnfinished(now - Math.min(IMAGE_GIVE_UP_MS, VIDEO_GIVE_UP_MS))
    .filter((a) => now - a.createdAt > giveUpOf(a.kind).ms)
    .filter((a) => (filmId ? a.filmId === filmId : true))
    /*
     * 「上游已出图、文件收不到」原来在这儿是豁免的：只退避、永不判死。2026-10-13 撤掉 ——
     * 那 21 张就是这么挂了三四个星期，每单试了五百多次、一次都没收回来，
     * 卡上还一直写着「无需重新生成」。收件慢是有上限的：图片最慢不到 5 分钟、视频 2.87 小时，
     * 都远在各自那条线里，所以过了线还没收到的就不是「慢」了。
     */
    .filter((a) => a.jobId || !['image', 'video'].includes(a.kind))
    /**
     * **「正收着」不是缓刑。** 这里原来写的是 `!isCollecting(a.id)`，理由是
     * 「可能就差最后一下落盘」—— 听着对，跑起来是把这条死线整个废掉了：
     * 开机那句「恢复 N 个未完成任务」（`resumeUnfinished`）会把每一条未完成的都塞进
     * `collecting`，而它给每条的等待上限是 `waitForJob` 的默认值 **20 分钟**。
     * 于是 60 分钟的线实际变成 80 分钟，且第一轮巡检必然扑空 ——
     * 2026-08-18 用户那三条（151/114/95 分钟）就是这么一直转到重启之后还在转的。
     *
     * 只保留有钱在里面的那一种：`points` 有值 = 网关已经报过点数，
     * 这条要么正在落盘要么刚结算，这时候判死+退款会和收件人抢账。
     * `points` 为空的（一次结果都没报回来）没有任何账可抢，到点就该死。
     * 万一判死之后网关又出了结果，`persist()` 会把它改回 completed —— 自愈的，不会卡住。
     */
    .filter((a) => !(isCollecting(a.id) && a.points != null))
  let n = interrupted.length
  for (const a of dead) {
    const mins = Math.round((Date.now() - a.createdAt) / 60000)
    artifacts.patch(a.id, { status: 'failed' })
    // 退款要在写错误之前跑完：钱到底退没退回去，决定了下面那句话怎么写。
    // 没结算过的（points 为空、settled=0）这里返回 0，那就一个字都别提退款
    const back = refund(artifacts.get(a.id)!)
    // points 为空 = 网关一次结果都没报回来 = 这笔钱根本没结算过，可以把话说死；
    // points 有值但退回 0，那是所有者（他花的是自己的 PopX 点，不走内部账），别乱许诺
    const money = back ? `已退回 ${back} 点。` : a.points ? '' : '这一单没有结算过点数，没有扣你的钱。'
    // 「超过 N 分钟/小时上限」这几个字别改：generate.ts 的 CHANNEL_NOT_DOWN 和 failure.ts 的 ours 都靠它认出
    // 这是我们自己掐的 —— 认不出的话，带「上游」二字的这句会被当成渠道挂了，当场换渠道重新下一单
    const limit = giveUpOf(a.kind).label
    const waited = mins < 120 ? `${mins} 分钟` : mins < 2880 ? `${Math.round(mins / 60)} 小时` : `${Math.round(mins / 1440)} 天`
    const source = a.params.aiChannel === 'popxtv' || a.jobId?.startsWith('pj_')
    const msg = source && a.jobId
      ? `源站任务待核对（本地等待超过 ${limit}上限；任务号：${a.jobId}）：` +
        (generationAlreadyCompleted(a.params) ? '源站已生成结果，但本地尚未接收完成。' : '本地尚未取得生成结果，源站任务可能仍在运行。') +
        '本地超时不代表源站已取消或退款；请按原任务核对结果与计费，不要自动重发或换模型重新下单。'
      : !a.jobId
      ? `当初没有下单成功（没有 jobId），却在「运行中」挂了 ${mins} 分钟，按失败处理。` +
        `没有扣点，重跑一次就行。`
      : generationAlreadyCompleted(a.params)
        ? `上游已经出了结果，但文件 ${waited}一直没收回来，超过 ${limit}上限，按失败处理。${money}` +
          '这一单不会再来了，要的话直接重跑（重跑是重新下单）。'
        : `上游 ${waited}没有返回结果，超过 ${limit}上限，按失败处理。${money}` +
          `任务在网关那边可能还挂着（jobId ${a.jobId}），重跑是重新下单、重新扣点。`
    artifacts.patch(a.id, { error: msg })
    syncNodeRun(artifacts.get(a.id)!)
    n++
  }
  return n
}

/**
 * 巡检：把还挂着 jobId 的任务收回来，收到的再贴回画布节点。
 *
 * 光有 `resumeUnfinished()` 不够 —— 它只在启动时跑一次。任务超时之后如果没人重启服务，
 * 那条片子就在网关那边跑完了、扣了点，而画布上永远是一张空卡。
 */
export async function reapUnfinished(opts: GenOptions = {}): Promise<number> {
  /**
   * **判死在续收之前。** 反过来写试过一轮，是错的：`resumeUnfinished` 给每条的等待
   * 上限是 20 分钟，判死排在它后面就等于把 60 分钟的线拖成 80 分钟，
   * 而且这一轮里那几条还全被 `collecting` 挡着（见 `expireStale` 里那段注释）。
   * 「先给最后一次机会」这个想法对，但机会得是几秒级的（`reapFilmSoon` 那条 6 秒），
   * 不能是二十分钟 —— 到点就是到点。
   */
  let touched = expireStale()
  /*
   * 贴回画布这件事**挂在每一条产物自己身上**（`resumeUnfinished` 的第二个参数），
   * 不是等整批回来再一起贴。原来写成后者，于是同一批里最慢的那条决定所有人的等待 ——
   * 现场和数字记在 `unstickRuns` 上面那段。
   */
  await resumeUnfinished(opts, (a) => { if (syncNodeRun(a)) touched++ })
  // 最后再从**节点那一侧**扫一遍：上面走的全是「还没收完的产物」这条路，
  // 而已经写成 completed 的产物早就退出那个集合了，只有这一句够得着它们
  touched += unstickRuns()
  return touched
}

/**
 * 把卡在「运行中」的僵尸节点收干净。
 *
 * **2026-08-27：从「开机跑一次」改成「反复跑」** —— 开机、每轮巡检、以及画布每次
 * 拉数据（`reapFilmSoon`，按 filmId 收窄）。这是本文件里唯一**从节点这一侧**出发的扫描，
 * 其余几条（`reapFilmSoon` / `reapUnfinished`）全是从 `artifacts.unfinished()` 出发的 ——
 * 而一条产物只要写成 completed 就永远退出那个集合。于是「产物已完成、节点上那行 run
 * 没跟着改」这个状态一旦形成，**没有任何一条路会再回来看它一眼**，只能等下一次重启。
 *
 * 当天的现场（用户报「明明已经生成好了，却还是显示生成中还在计时」）：
 *
 *     三视图｜白色露琪亚   产物 12:29:55 建 → 12:33:45 completed（图在盘上）
 *                          节点 run 却到 12:50:34 才变 done —— 中间空转 16 分 49 秒
 *     帧15｜镜4·伊莎被甩飞  产物 12:33:06 completed，节点 12:50:27 才 done —— 17 分 21 秒
 *
 * 三个节点是**同一秒**一起变的 = 一道批次栅栏放行（见 `reapUnfinished` 里那段）。
 * 那道栅栏这次一并拆了；这个函数是它的兜底，**两件都要有**：
 * 栅栏管的是「收回来的贴快点」，它管的是「压根没人来贴的那些」。
 *
 * 反复跑安全吗 —— 靠的是下面那句 `runningNodes.has(n.id)`。`runNode` 里
 * `setRun(running)` 到 `runningNodes.set` 之间**只有同步代码**（那句 IIFE 一路同步跑到
 * `dispatch` 的第一个 await 就交还控制权），定时器和请求回调都插不进这条缝。
 *
 * 怎么来的：`runNode` 先 `setRun(running)`，再去下单。这两步之间进程要是没了
 * （容器重启就是发布，所以这事每次上线都发生一遍），那条 `running` 就永远留在库里 ——
 * 内存里的 `runningNodes` 闸清了、人能重跑，可卡片上那行字不会自己变。
 * `syncNodeRun` 也救不了它：那条要求节点记着的 artifactId／jobId 对得上，
 * 而僵尸节点上这两个都是 null（下单还没发生就死了）。
 *
 * 2026-08-10 有一部片的画布上就留了两个：「第1镜 静帧」到现在还转着圈，
 * 底下一条产物都没有；「温暖写实科技感」的图其实早就出好了，卡片却还写着运行中。
 *
 * 两种收法，看它底下到底有没有东西：
 *   - 有产物 → 认领回来，该 done 的 done、该 failed 的 failed；
 *   - 没产物 → 判定这一次没跑成，说清楚「没有下单、没有扣点」。
 *     **这句必须说准**：用户看到「失败」的第一反应是重跑，而重跑要花钱。
 *     真花了钱的那种是上一条路（有产物），不会走到这儿来。
 */
export function unstickRuns(filmId?: string): number {
  const interrupted = interruptSubmissions(filmId)
  for (const id of interrupted) syncNodeRun(artifacts.get(id)!)
  let fixed = interrupted.length
  for (const n of nodes.running(filmId)) {
    const prev = n.data.run as NodeRun | undefined
    if (!prev) continue
    // 这个进程自己正在跑的不能动 —— 它是真的在跑
    if (runningNodes.has(n.id)) continue
    const own = artifacts.forNode(n.id).sort((x, y) => y.createdAt - x.createdAt)[0]
    if (own) {
      /*
       * 还没收完的留着：巡检会接着收，现在改成失败等于骗用户去重跑重付。
       * 这句成立**依赖 `syncNodeRun` 的第三条认领路径**（`orphanRun`）——
       * 在那条补上之前，这里跳过的节点收回来也贴不回去，等于永远转圈。
       */
      if (own.status === 'pending' || own.status === 'running') continue
      setRun(n.id, {
        status: runStatusOf(own),
        artifactId: own.id,
        jobId: own.jobId,
        points: own.points,
        message: own.status === 'completed' ? null : own.error,
      })
    } else {
      // 「多半是」而不是「是」：改成反复跑之后，理论上不止重启一条路能走到这儿；
      // 而这句话真正要说准的是后半截 —— 没有下单、没有扣点，那一条不受影响
      setRun(n.id, { ...blank, status: 'failed', message: '上次运行没跑起来（多半是服务重启打断的），没有下单也没有扣点，重跑一次就行' })
    }
    fixed++
  }
  return fixed
}

const note = (opts: GenOptions, message: string) => opts.onEvent?.({ type: 'note', message })

// ---------------------------------------------------------------- 上游

/** 一条入边带过来的东西。都可能为空 —— 上游还没跑就是这样。 */
export interface Upstream {
  edge: GraphEdge
  node: GraphNode
  /** 上游产物文件的绝对路径。要单张的口（首帧、尾帧）用它 */
  file: string | null
  /** 上游全部产物。要参考的口用它 —— 一个角色资产天生就是好几张定妆照 */
  files: string[]
  /** 上游提供的文字（文本 / 剧本节点） */
  text: string | null
  /** 上游是分镜行出口时，指到的那一镜 */
  shot: Shot | null
}

const abs = (rel: string | null | undefined) => (rel ? resolve(config.dataDir, rel) : null)

/**
 * 一个节点当前拿得出手的产物。
 *
 * 绑了镜头/资产的节点按镜头/资产查 —— 那才是成片装配认的那份账，
 * 也是 CLI 跑出来的产物能被画布看见的原因。没绑的按节点自己查。
 */
export function outputFile(n: GraphNode): string | null {
  return outputFiles(n)[0] ?? null
}

/**
 * 一个节点拿得出手的**全部**产物。
 *
 * 为什么要这个而不是只留 `outputFile`：资产节点的「输出」天生是多张 ——
 * 一个角色有正面、侧面、背面好几张定妆照，`assembleImagePrompt` 送的是
 * `refImages` **全部**。而画布这条路以前走 `refImages.at(-1)`，**只送最后一张**。
 * 于是同一个角色，CLI 跑送 6 张锚，画布上点「运行」送 1 张。
 *
 * 这正是 `styleOnly` 那段注释里说过的那件事 —— 「两条路对同一镜给出不同结果，
 * 这件事本身比那张样图更糟」—— 在另一个地方又发生了一次。所以这次连根改：
 * 需要单张的地方（首帧、尾帧）取第一张，需要参考的地方取全部。
 *
 * 排序即优先级：自己跑出来的定妆照排在用户手填的 refImages 前面（新的更准），
 * 选中的排在没选中的前面。附件有上限，排在后面的会被截掉。
 */
export function outputFiles(n: GraphNode): string[] {
  const one = (p: string | null | undefined) => (p ? [abs(p)!] : [])
  /*
   * 图片操作是这张卡自己的派生版本。绑镜头/资产的图片卡，以及装着用户原图的
   * upload 卡，都必须先认它；否则卡面说“抠图完成”，下游连线却仍喂旧图。
   * 普通 diffusion 不走这条，镜头/资产仍以各自领域表为真相。
   */
  const ownImage = (n.type === 'image' || n.type === 'upload')
    ? artifacts.selectedForNode(n.id, 'image', null)
    : null
  if (ownImage?.path && ownImage.params.operation && ownImage.params.operation !== 'diffusion') {
    return one(ownImage.path)
  }
  // 素材节点没有产物，它的「输出」就是用户传上来的那张图本身。
  // 网上进来的路径入库时已经过 safeRef（server.ts 的 graph 路由），这里可以直接展开。
  // `pop node set --set path=` 那条不过闸，是所有者自己的机器、他手上本来就有 shell
  if (n.type === 'upload') return one(typeof n.params.path === 'string' ? n.params.path : null)
  if (n.type === 'image') {
    if (n.refKind === 'shot' && n.refId) return one(artifacts.selected(n.refId, 'image', null)?.path)
    if (n.refKind === 'asset' && n.refId) {
      const own = artifacts
        .forAsset(n.refId)
        .filter((a) => a.status === 'completed' && a.path)
        .sort((a, b) => Number(b.selected) - Number(a.selected) || b.variant - a.variant)
        .map((a) => a.path!)
      const declared = assets.get(n.refId)?.refImages ?? []
      return [...new Set([...own, ...declared])].map((p) => abs(p)!)
    }
    return one(artifacts.selectedForNode(n.id, 'image', null)?.path)
  }
  if (n.type === 'video') {
    const tier = (n.params.tier as VideoTier) ?? 'draft'
    if (n.refKind === 'shot' && n.refId) return one(artifacts.selected(n.refId, 'video', tier)?.path)
    return one(artifacts.selectedForNode(n.id, 'video', tier)?.path)
  }
  /**
   * 音频节点的「输出」也是它手里那个文件本身，跟素材节点同理。
   *
   * 这一支 2026-08-13 才补上，在那之前它返回的是空数组 —— 也就是说，
   * 拉片拆出来的那几段音乐落成音频节点之后，**连出去的线什么都不喂**：
   * 卡上画着一条线，`nodeInputs` 拿到的 `files` 是空的，
   * 参考音频那一路（`referenceAudios[]`）永远收不到东西。
   */
  if (n.type === 'video-clip') return one(typeof n.data.output === 'string' ? n.data.output : null)
  if (n.type === 'audio') return one(typeof n.params.path === 'string' ? n.params.path : null)
  /*
   * 3D 卡对下游喂的是**一张图**：在预览里点过「用这个角度」就是那一张，没点过是 Tripo 渲的预览图。
   * 模型文件本身只喂给下游的 3D 卡（后处理），走 `modelFileOf`，不走这里 ——
   * 不然连到图片卡的线会把一个 GLB 当参考图送进网关。
   */
  if (n.type === 'model3d') {
    /*
     * 这两格在 data 里，**data 不过校验**（谁都能写进任意字符串），而这里展开出来的路径会被当参考图读字节送出去。
     * 所以只认本片目录下的图：预览图是 saveModel3d 落的、选定角度是 POST /api/model3d/view 落的，都在 films/<本片>/ 里
     */
    const inFilm = (p: string | null) =>
      p && p.startsWith(`films/${n.filmId}/`) && !p.includes('..') && /\.(png|jpe?g|webp)$/i.test(p) ? p : null
    return one(inFilm(str(n.data.viewImage)) ?? inFilm(str(n.data.poster)))
  }
  return []
}

/** 3D 卡手里的模型文件（GLB / FBX…，绝对路径）。没出模型是 null */
export function modelFileOf(n: GraphNode): string | null {
  return n.type === 'model3d' ? abs(str(n.params.path)) : null
}

/**
 * 画布要显示的产物行。绑了镜头/资产的节点返回 null ——
 * 那两种前端已经从 shots / assets 里读得到，再送一份只会让同一张图有两个来源。
 *
 * **「绑了镜头」只看 `n.refKind`，不看产物上的 shotId。** 那两个不是一件事：
 * 产物的 shotId 是 `shotOf()` 从上游继承来的，节点自己可以一个镜头都没绑。
 * 把这一条混起来的后果见 `artifacts.selectedForNode()` 上那段注释 ——
 * 卡片会对着盘上真实存在的视频一直说「还没有视频」。
 */
export function nodeArtifact(n: GraphNode) {
  if (n.refKind) return null
  if (n.type === 'image') return artifacts.selectedForNode(n.id, 'image', null)
  if (n.type === 'upload') {
    const a = artifacts.selectedForNode(n.id, 'image', null)
    return a?.params.operation && a.params.operation !== 'diffusion' ? a : null
  }
  if (n.type === 'video') {
    return artifacts.selectedForNode(n.id, 'video', (str(n.params.tier) as VideoTier | null) ?? 'draft')
  }
  /* 3D：最近一单出完的那个模型（产物行 kind=model3d、tier 恒为 null）。整片数据的点数、模型、来历都认它 */
  if (n.type === 'model3d') return artifacts.selectedForNode(n.id, 'model3d', null)
  return null
}

/** 节点提供的文字。分镜节点不在此列 —— 它给的是「哪一镜」，不是一段话。 */
function outputText(n: GraphNode): string | null {
  const v = n.type === 'script'
    ? n.params.content
    : n.type === 'text'
      ? n.params.text
      : n.data.officialStyleId && typeof n.data.stylePrompt === 'string'
        ? n.data.stylePrompt
        : null
  const s = typeof v === 'string' ? v.trim() : ''
  return s || null
}

/**
 * 把所有入边解析成上游。顺序按边的创建时间，成片节点靠它决定拼接顺序。
 *
 * 上游是组（脚本卡生成的分镜图组 / 视频组才有出口）时，喂下去的是组里的卡，
 * 按组内顺序展开、同一条边（`group-sources.ts`）。
 */
export function nodeInputs(nodeId: string): Upstream[] {
  return edges
    .incoming(nodeId)
    .sort((a, b) => a.createdAt - b.createdAt)
    .flatMap((edge) => {
      const src = nodes.get(edge.sourceId)
      if (!src) return []
      const list = src.type === 'group' ? expandGroupSources([src], nodes.list(src.filmId, src.canvasId)) : [src]
      const shotId = edge.sourceHandle.startsWith('row:') ? edge.sourceHandle.slice(4) : null
      return list.filter((node) => node.id !== nodeId).map((node) => {
        const files = outputFiles(node)
        return {
          edge,
          node,
          file: files[0] ?? null,
          files,
          text: outputText(node),
          shot: shotId ? shots.get(shotId) ?? null : node.refKind === 'shot' && node.refId ? shots.get(node.refId) ?? null : null,
        }
      })
    })
}

/**
 * 上游按**东西的种类**分，不再按端口分。
 *
 * 端口已经没有类型了（`nodeTypes.ts` 文件头写了为什么），所以原来那句
 * `on(ups, 'ref')` / `on(ups, 'first')` 没有了依据 —— 现在一条边连到哪儿都是 `in`。
 * 「这条线是首帧还是参考图」由**模式 + 顺序**决定，见 `modes.ts` 的 `framesOf`。
 *
 * `pics` 认的是「这种节点出画面」，**不看它此刻有没有出来**。
 * 挑不掉的原因是顺序：第一张图还没跑出来就把它从队里删掉，第二张会顶上去当首帧 ——
 * 用户看着连的是 A→B，跑出来锚在 B 上。宁可判「首帧拿不到」拦下来（下面 runVideo 那段），
 * 也不能悄悄换一张。这也让它和 `modes.ts` 的 `countInputs` 口径一致（都只看类型）。
 *
 * 分镜节点也走 `in` 进来，但它给的是「哪一镜」不是一张图，所以不在此列。
 *
 * **种类按 `nodeKind` 判，不按节点类型判**（2026-08-13）。原来这儿写的是
 * `PICTURE = {'image','upload'}`，也就是「素材节点一律算图」—— 可素材节点手里
 * 躺的可能是一段 mp4。那种线以前会一路走到 `referenceImages[]` 里去：
 * 用户连的是「照这段的运镜来」，我们送出去的是一张模型解不开的「图」，
 * 而钱照扣。现在图归图、片归片、声归声，各走各的字段。
 */
const pics = (ups: Upstream[]) => ups.filter((u) => nodeKind(u.node) === 'image')
const vids = (ups: Upstream[]) => ups.filter((u) => nodeKind(u.node) === 'video')
const sounds = (ups: Upstream[]) => ups.filter((u) => nodeKind(u.node) === 'audio')
const texts = (ups: Upstream[]) => ups.map((u) => u.text).filter((t): t is string => Boolean(t))

/**
 * 这条上游是不是「只出文字、不出图」的风格资产。
 *
 * 风格样板那张图是拿 **「内容不重要，色调质感才是重点」** 这句提示词生出来的，
 * 所以它画的是什么完全随机 —— 一部 Fate 题材的片子里，「写实电影感」的样图是一条雨夜街道。
 * 把它当参考图送进战场那一镜，等于顺口告诉模型「另外再参考一下这条街」。
 *
 * `assembleImagePrompt` 早就是这么判的（风格进提示词，不进 referenceImages）。
 * 历史自动铺链曾把风格资产连到每一镜的参考口；现在新流程不再生成那种链，
 * 这里仍过滤历史边，保证旧项目重跑时不会把随机风格样图当内容参考图。
 *
 * 修的是送不送，不是那条边。边留着是对的：它说的是「这一镜用这套风格」，那是真话，
 * 画布上也该看得见。真想拿一张图当视觉参考，路子是素材节点或本镜参考帧，
 * 那两样都是用户明确指定的图，不是我们随手生的样板。
 */
function styleOnly(u: Upstream): boolean {
  if (u.node.data.officialStyleId && typeof u.node.data.stylePrompt === 'string') return true
  if (u.node.refKind !== 'asset' || !u.node.refId) return false
  return assets.get(u.node.refId)?.kind === 'style'
}

/** 报价按实际去重附件计数，资产节点可能展开多张图。只读，不生成上游。 */
export function imageReferenceCount(node: GraphNode): number {
  const ups = nodeInputs(node.id)
  const refs = pics(ups).filter(u => node.params.referenceMode === 'style' || !styleOnly(u)).flatMap(u => u.files)
  const shot = shotOf(node, ups)
  if (shot?.referenceImage && node.params.promptMode !== 'manual') refs.push(abs(shot.referenceImage)!)
  if (node.refKind === 'asset' && node.refId) {
    const own = new Set(artifacts.forAsset(node.refId).map(a => a.path).filter(Boolean))
    for (const path of assets.get(node.refId)?.refImages ?? []) if (!own.has(path)) refs.push(abs(path)!)
  }
  return new Set(refs.filter(Boolean)).size
}

/**
 * 提示词里的 `{{Image N}}` → 「图 K」/「视频 K」/「音频 K」。没有引用就一个字都不动。
 *
 * `groups` 是**这一次真正会送出去的附件**，分种类各一份、顺序就是发出去的顺序 ——
 * 网关那边本来就是三个独立字段（`referenceImages[]` / `referenceVideos[]` /
 * `referenceAudios[]`），编号自然也各数各的。混成一串连续编号的话，
 * 「视频 2」会指到模型手里的第 1 段视频上，而这种错在提示词框里看着完全正常。
 * 对不上的引用不闷着：note 会顺着 onEvent 出现在运行日志里。
 *
 * **`{{Node "名字"}}` 指不明白就抛，不下单。** 和上面那种「说一声照样跑」不同，
 * 理由在 `mentions.ts` 头上：按序号写的人手边有画布能对，按名字写的是隔着 HTTP
 * 的 AI，它「以为指对了」的那一次代价是一张改错了对象的图。
 * 抛的位置和 `playbookGate` 一样在 `produceImage` / `produceVideo` **之前** ——
 * 没建任务，也就没有扣点。
 */
function withMentions(
  prompt: string,
  ups: Upstream[],
  groups: SlotGroup[],
  opts: GenOptions,
  presets: CameraPreset[] = [],
): string {
  if (!hasMentions(prompt)) return prompt
  const slots = slotsOf(
    ups,
    groups,
    (u) => u.files[0] ?? null,
    // name 是**真名**，没起名就是 null；label 是兜了底的显示名。两个不能合并 ——
    // 合了的话两个没起名的出图节点会共享 label「出图」，按名字指认就指错了
    (u) => ({ id: u.node.id, name: u.node.name || null, label: u.node.name || NODE_SPECS[u.node.type].label }),
  )
  const r = resolveMentions(prompt, slots, presets)
  for (const m of r.notes) note(opts, m)
  if (r.errors.length) throw new Error(r.errors.join('\n'))
  return r.prompt
}

/**
 * 节点上那份运镜预设。`{{CameraPreset N}}` 里的 N 就是这个数组的下标 +1。
 *
 * 出图节点没有这一格（`nodeTypes.ts` 只给了视频节点），所以它那边永远是空的 ——
 * 图片提示词里写了运镜胶囊会被摘掉并说一句，而不是静悄悄少一个词。
 */
function presetsOf(n: GraphNode): CameraPreset[] {
  const v = n.params.cameraPresets
  return Array.isArray(v) ? (v as CameraPreset[]) : []
}

/** 节点自己绑的镜头，没绑就看上游给了哪一镜 */
function shotOf(n: GraphNode, ups: Upstream[]): Shot | null {
  if (n.refKind === 'shot' && n.refId) return shots.get(n.refId)
  return ups.find((u) => u.shot)?.shot ?? null
}

const str = (v: unknown): string | null => {
  const s = typeof v === 'string' ? v.trim() : ''
  return s || null
}

/** 节点参数里的数字。空格子、`""`、`NaN` 一律当没填 —— 没填的意思是「用模型默认」，不是 0 */
const num = (v: unknown): number | undefined => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN
  return Number.isFinite(n) && n > 0 ? n : undefined
}

/** seed 的 0 是合法值，不能复用上面只收正数的 num。 */
const uint = (v: unknown): number | undefined => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN
  return Number.isInteger(n) && n >= 0 ? n : undefined
}

// ---------------------------------------------------------------- 单节点

/** Same upstream files as runVideo; an unfinished source is unknown, not a discount. */
export function videoReferencePresence(node: GraphNode): boolean | undefined {
  const inputs = vids(nodeInputs(node.id))
  if (inputs.some(u => u.files.length > 0)) return true
  return inputs.length ? undefined : false
}

/**
 * **跑这一张卡大概要几点。** 三个入口共用这一份。
 *
 * 抽出来是因为它极容易和 `dispatch` 挑模型那几行走散：卡上写「首选模型 3 点」、
 * 真跑的是影片成片档的另一个模型，那张卡就是在骗人。原本这段只长在画布 Agent 的
 * `run_node.quote` 里，CLI 补画布命令时要报同一个数 —— 抄一份过去就是埋下第二处会漂的地方。
 *
 * **算不出来就回 null，别兜一个看着像真的数字。** 拼片这类只烧本地 ffmpeg 的
 * 也回 null，那不是 0：ffmpeg 那份固定项照样在账上。
 *
 * 报高不报低：卡上写 0.4 点、真扣 0.6 点是骗人，写 0.6 真扣 0.4 不是。
 */
export async function quoteNode(node: GraphNode): Promise<number | null> {
  if (node.type === 'video-clip' && node.params.smartCut && node.data.smartCutManual === true) return 0
  /*
   * 拉片走的是**中转那边的 token 钱**，跟图片 / 视频不是一本账，所以它在问网关之前就分岔。
   * 帧数按 20 估 —— 跟 `GET /api/breakdown/quote` 的默认值同一个数（一段一分钟的片子
   * 实测切出来的量级）。真实帧数要 probe 一遍源片才知道，为了报个价先去读文件不值当，
   * 而固定开销占大头、0 帧和 40 帧之间也只差 1.4 点（`look_at.quote` 同一条口径）。
   */
  if (node.type === 'breakdown' || (node.type === 'video-clip' && node.params.smartCut)) {
    if (!config.llmReady) return null
    // 拉不到价目表就回 null 显示「?」，别兜一个看着像真的数字
    return await estimatePoints(node.params.smartCut ? 60 : Math.min(config.llm.maxFrames, 20)).catch(() => null)
  }
  /*
   * 音频：一口价的（music-3.0 / music-cover 各 11 点）报得出；按字计费的（speech 两条）报 null ——
   * `pointRate` 25/40 的单位上游没说（`gateway/types.ts` AudioModel 上记着实测），
   * 编一个单位算出来的数会比「?」更害人。实扣以 chargedPoints 为准，跑完卡上会写真数。
   */
  if (node.type === 'audio') {
    const { models, modelDefault } = await discoverAudio().catch(() => ({ models: [], modelDefault: undefined }))
    // 和 runAudio 同一条回落（卡上 → 后台配的默认 → 网关默认）。原来这儿跳过了后台那一档，报的价和真跑的不是同一个模型
    const id = str(node.params.model) ?? defaultAudioModel() ?? modelDefault ?? ''
    const m = models.find((x) => x.id === id)
    if (!m) return null
    // 按时长（seed-audio）：出多长事前不知道，报冻结额那个上限 —— 报高不报低
    if (m.billingType === 'per_duration') return audioHoldPoints(m)
    return m.billingType === 'fixed' && typeof m.fixedPoints === 'number' && m.fixedPoints > 0 ? m.fixedPoints : null
  }
  /*
   * 3D：价目表是 Tripo 文档上写死的（没有报价接口），跟真跑同一个 planModel3d 算 ——
   * 卡上 ⚡ 的数和送出去的参数是同一份。没写描述、没连源这种「下不了单」的报 null（显示「?」）
   */
  if (node.type === 'model3d') {
    if (!tripoConfigured()) return null
    // 还没建出来的流水线、写了的几个面数、展 UV 的几套方案都算进这一张：按下 ↑ 是一次付全部的钱，闸和卡上的 ⚡ 都该看见总数
    try { return model3dCardQuote(node.params, model3dInputs(node), model3dChainPending(node)).points } catch { return null }
  }
  // 其余报不出价的类型在**问网关之前**就回 null：拼片、便签、素材卡本来就没有报价这回事，
  // 为它们发一次 discover 只是让「跑一张文本卡要几点」这种问句挂在网络上等
  if (node.type !== 'image' && node.type !== 'video') return null
  const film = films.get(node.filmId)
  if (!film) return null
  const d = await discover()
  /*
   * 绑资产的卡跑的是 `generatePortrait`，模型是 `portraitModel()` 现挑的
   * （可用图片模型里最贵的那个），**不是卡上 params.model 那一格**。
   * 照 params.model 报价就是骗人：2026-08-20 现场那张卡上写着 gemini-3-pro-image，
   * 真跑出来的是 gpt-image-2，报出去的点数跟实际扣的是两个数。
   *
   * 这一句必须留在这一层：`quoteOne` 只看得见节点参数，看不见「这张卡会走定妆照那条路」。
   */
  // 卡上写了模型就是它（dispatch 把 params.model 传给 generatePortrait，它排在现挑之前）；原来这里一律按现挑的报，卡上选了模型时报价和实扣对不上（10-11 审计）
  const model = node.type === 'image' && node.refKind === 'asset'
    ? (str(node.params.model) ?? await portraitModel(film.imageModel || d.imageModelDefault || '', (id) => isHidden('image', id)))
    : null
  /*
   * 剩下的算术一律交给 `domain/quote.ts` —— **全站只有那一处算得**。
   * 2026-09-04 之前这儿自己算，于是漏了两件它早就会的事：
   * 时长没吸附到模型的可选档（要 5 秒、只有 4/6 秒，按 5 报），
   * 以及超长视频按一条报（真下的是 37 单）。后者在按条计费的模型上是报 1/37 的价。
   */
  // 720 全景是固定的等距圆柱投影契约；即使旧客户端或 API 调用方把
  // aspectRatio 改成别的值，报价也必须按真正会送出的 2:1 计算。
  const quoteParams = node.data?.playbook === 'panorama-720'
    ? { ...(node.params as Record<string, unknown>), aspectRatio: '2:1' }
    : node.params as Record<string, unknown>
  const quoted = quoteOne({
    type: node.type,
    referenceImageCount: node.type === 'image' ? imageReferenceCount(node) : undefined,
    hasVideoInput: node.type === 'video' ? videoReferencePresence(node) : undefined,
    model,
    params: quoteParams,
    editing: node.type === 'image' && edges.incoming(node.id).some((edge) => {
      const source = nodes.get(edge.sourceId)
      return Boolean(source && nodeKind(source) === 'image')
    }),
    film: {
      imageModel: film.imageModel,
      imageQuality: film.imageQuality,
      draftVideoModel: film.draftVideoModel,
      finalVideoModel: film.finalVideoModel,
      resolution: film.resolution,
    },
  }, d).points
  // PopX fallback routes emit one image per request; the toolbar panorama
  // batches four independent requests to produce a four-candidate result.
  return node.data?.playbook === 'panorama-720' && quoted != null ? quoted * 4 : quoted
}

/**
 * 整张图跑一次大概要几点 —— 给「够不够下这一单」那道闸用的。
 *
 * 跳过判断跟 `runChain` 抄的是同一套（`only` 过滤、`runnable=false` 的不算、
 * 没带 force 且已经有产物的不算），不然报出来的价跟真要跑的不是同一件事。
 *
 * **这个数一定报低不报高**，跟卡上那句报价刚好相反 ——
 * 卡上那个是给人看的，报低了等于骗人；这个是拿去**挡人**的，
 * 报高会把余额其实够的人挡在门外，那比放一单进来更坏。
 * 于是两处有意报低：
 *
 * 1. `runChain` 的跳过判断是**逐层、跑之前**算的（上一层刚出的产物会改变下一层的答案），
 *    这儿只能拿当下状态算一遍，所以「现在有产物、真跑起来会被上游顶掉重跑」的节点算成 0；
 * 2. 报不出价的节点（拉片没配中转、渠道全下架、时长为 0）算成 0，
 *    而不是让整张图的估价作废 —— 一个节点估不出来不该连累其余十个。
 */
/**
 * 跑这张卡时 `ensureUpstream` 会顺带补跑哪些上游：连进来、还没出货、能跑、眼下也没人在跑的，逐层往上找（上游自己跑起来也会补它的上游）。
 * 判据跟 `ensureUpstream` 同一套 —— 走散了，报的价就跟真下的单不是一回事。
 * 只有图、视频、拉片三类走 `ensureUpstream`（文本 / 音频 / 脚本 / 拼片在 `dispatch` 里先分派掉了），别的卡的上游不算。
 *
 * 10-11 审计查出来的：画布 Agent 的 run_node 只按本卡报价、过每日上限，补跑上游那几发真下单却不进确认卡、不过上限。
 */
export function upstreamToRun(node: GraphNode): GraphNode[] {
  const out = new Map<string, GraphNode>()
  const walk = (n: GraphNode) => {
    if (n.type !== 'image' && n.type !== 'video' && n.type !== 'breakdown' && n.type !== 'model3d') return
    for (const u of nodeInputs(n.id)) {
      if (u.file || u.text || u.shot) continue
      // 同 ensureUpstream：3D → 3D 有模型文件就算有货，不会被补跑，也就不该报这一笔
      if (n.type === 'model3d' && u.node.type === 'model3d' && modelFileOf(u.node)) continue
      if (u.node.type === 'screenplay' || !NODE_SPECS[u.node.type]?.runnable) continue
      if (runningNodes.has(u.node.id) || out.has(u.node.id)) continue
      out.set(u.node.id, u.node)
      walk(u.node)
    }
  }
  walk(node)
  return [...out.values()]
}

/** 本卡加上会顺带补跑的上游，一共大概几点。报不出价的上游按 0 算，本卡报不出就整个回 null（卡上显示「?」） */
export async function quoteWithUpstream(node: GraphNode): Promise<{ points: number | null; upstream: GraphNode[] }> {
  const upstream = upstreamToRun(node)
  const own = await quoteNode(node).catch(() => null)
  if (own == null) return { points: null, upstream }
  let sum = own
  for (const u of upstream) sum += (await quoteNode(u).catch(() => null)) ?? 0
  return { points: Math.round(sum * 100) / 100, upstream }
}

export async function quoteChain(
  filmId: string,
  opts: { force?: boolean; only?: string[]; canvasId?: string } = {},
): Promise<number> {
  let sum = 0
  // canvasId 要跟 runChain 那边同口径：报的价和真跑的必须是同一批卡，
  // 否则闸按整部片的总额拦，而实际只跑一张画布
  for (const n of nodes.list(filmId, opts.canvasId)) {
    if (opts.only?.length && !opts.only.includes(n.id)) continue
    if (!NODE_SPECS[n.type].runnable) continue
    if (!opts.force && n.type !== 'video-clip' && outputFile(n)) continue
    sum += (await quoteNode(n).catch(() => null)) ?? 0
  }
  return Math.round(sum * 100) / 100
}


export interface NodeRunResult {
  generationRetry?: GenerationRetryReceipt
  nodeId: string
  status: NodeRun['status']
  artifactId: string | null
  points: number | null
  message: string | null
  /**
   * 这一发里被网关能力改掉的参数，原样一条不吞。
   *
   * 以前它们只走 `opts.onEvent` —— 画布上滚一遍状态条、CLI 打进 stdout，
   * 然后就没了。于是三个入口里**只有所有者本人**看得见「时长 15s 不在支持列表，
   * 取最接近的 8s」这种话：莎莎的工具回包里没有，用户自带的 AI 走 HTTP 也拿不到。
   * 实证是 2026-08-30 那部片 —— 至少三镜的秒数被吸过档，当天 160 条
   * `agent_messages` 里「不在支持列表」出现 **0 次**，她一路以为 15 秒生效了。
   *
   * `editBack` 那条注释早就把道理写对了：「notes 里是被夹过的参数，**必须原样交出去**
   * —— 吞掉的话模型会以为它要的那个数生效了」。剪辑那四件工具照做了，
   * 花钱的这条路没有。这里补上，让三处读者拿到同一份事实。
   */
  notes: string[]
}

/**
 * 跑一个节点。
 *
 * 花钱的路径有四条，钱花在哪一步不一样：
 * image / video 走网关，**下单之前**就知道要花多少（网关报价）；
 * breakdown / script 走文本中转，**跑完**才知道（token 用量事前只能估），
 * 所以那两条是先落一条空占位的产物行、跑完再把真实点数补进去。
 * video-clip 拼片是本地 ffmpeg，不花钱，也**不落产物行**
 * （成片走目录扫描那条路，理由和踩过的坑写在 `runClip` 里）。
 * 其余类型要么是素材（upload/storyboard），要么是纯视图（group），
 * 一律记成 skipped 而不是报错 —— 整张图跑的时候它们本来就该被跳过。
 *
 * **同一条道理还有一个参数版**：`text` 类型是能跑的，但要求空着的那张就是便签，
 * 跑它一样该记 skipped。那一档由 `NothingToRun` 从 dispatch 里抛上来（见它的注释）。
 */
export async function runNode(nodeId: string, opts: GenOptions = {}): Promise<NodeRunResult> {
  const node = nodes.get(nodeId)
  if (!node) throw new Error(`节点 ${nodeId} 不存在`)
  const spec = NODE_SPECS[node.type]

  /*
   * 顺手把 note 抄一份留下来（见 `NodeRunResult.notes`）。**只抄不拦** ——
   * 原来的 onEvent 照旧透传，画布的状态条和 CLI 的 stdout 一个字不少。
   */
  const notes: string[] = []
  const outer = opts.onEvent
  opts = {
    ...opts,
    onEvent: (e) => {
      if (e.type === 'note') notes.push(e.message)
      outer?.(e)
    },
  }

  const skip = (message: string): NodeRunResult => {
    setRun(node.id, { ...blank, status: 'skipped', message })
    return { nodeId: node.id, status: 'skipped', artifactId: null, points: null, message, notes }
  }
  if (!spec.runnable) return skip(`${spec.label}节点不用运行`)
  // 3D 生成卡写了几个面数：这一下是「每个面数一张卡、一起跑」，先拆成同级卡（每张再各自走下面那条流水线）
  if (node.type === 'model3d' && model3dVariantParams(node.params).length) return runModel3dVariants(node.id, opts)
  // 3D 生成卡带着场景流水线、还没建过：这一下是「跑整条」，交给流水线（它建好后面的卡，再从末端往回跑）
  if (node.type === 'model3d' && model3dChainPending(node)) return runModel3dPipeline(node.id, opts)

  if (runningNodes.has(node.id)) {
    throw new AlreadyRunning(`「${node.name || spec.label}」正在运行，等它跑完 —— 重复下单会重复扣费`)
  }
  /**
   * 上面那道闸只盖得住「**这个进程此刻**正等着它」。盖不住的有两种，
   * 而这两种恰好都是**单已经真下出去了**的那一种：
   *   一、`runNode` 在 `status:'running'` 上就返回了 —— `waitForJob` 等满 20 分钟就松手，
   *      而视频跑半小时不稀奇；`finally` 当场把它从集合里摘掉，单还在网关那边跑着。
   *   二、进程重启（在这儿重启就是发布，一天好几回），集合是空的、库里那行还在。
   * 两种情况下再跑一次都是重新下单重新扣点。
   *
   * 在这之前拦它的只有话术：工具结果里那句「单已下，别重跑」、卡上那行「运行中」。
   * 话术拦的是**读得懂它的读者**，而三个入口里有两个的读者是语言模型。
   */
  const flight = inFlightOrder(node.id)
  if (flight) {
    throw new AlreadyRunning(
      `「${node.name || spec.label}」上一单还在网关那边跑（jobId ${flight.jobId}），` +
        '再跑一次就是重新下单重新扣点。等它：后台巡检会凭 jobId 把结果收回来；' +
        `下单起 ${giveUpOf(flight.kind).label}还没回来会按本地超时处理；请先核对原任务结果与计费，再决定是否重新生成。`,
    )
  }
  setRun(node.id, { ...blank, status: 'running' })
  /*
   * 登记的是**这一发本身**，不是一个「有人在跑」的布尔。
   * 差别只在 `ensureUpstream` 那一处：一批卡共用同一个还没出的上游时，
   * 第一张把它跑起来，后面几张能拿到这个 promise 就等得到；
   * 拿不到就只剩「判自己失败」一条路 —— 2026-08-26 之前就是后者。
   */
  const running = (async (): Promise<NodeRunResult> => {
    try {
      const art = await dispatch(node, opts)
      // dispatch 返回 null = 本地任务（拼片），没有 artifact 行
      if (!art) {
        const done = setRun(node.id, { ...blank, status: 'done' })
        return { nodeId: node.id, status: 'done', artifactId: null, points: null, message: done?.message ?? null, notes }
      }
      const status = runStatusOf(art)
      const retry = generationRetryReceipt(art.params.generationRetry)
      const message = status === 'done' ? null : (art.error ?? '') + (retry && status !== 'running' ? '\n' + generationStopMessage(retry.stop) : '')
      /*
       * 失败退了款的那一单，实扣是 0。art.points 留的是下单那一刻的价（对账、退款都要它），不能拿来报「扣了」：
       * 10-08 一批 6 张 Seedance 2.5 全被上游拒（判参考图像真人），6 单都退了，run_nodes 却回「扣了 616 点」。
       */
      const points = artifacts.get(art.id)?.refunded ? 0 : art.points
      setRun(node.id, { status, artifactId: art.id, jobId: art.jobId, points, message })
      return { nodeId: node.id, status, artifactId: art.id, points, message, notes, generationRetry: generationRetryReceipt(art.params.generationRetry) }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      // 「没什么可跑的」不是失败，走跳过那一档，卡上不挂红条（见 NothingToRun）
      if (err instanceof NothingToRun) return skip(message)
      setRun(node.id, { ...blank, status: 'failed', message })
      return { nodeId: node.id, status: 'failed', artifactId: null, points: null, message, notes, ...(err instanceof GenerationRetryStopped ? { generationRetry: err.receipt } : {}) }
    }
  })()
  /*
   * **登记要赶在 `dispatch` 摸到下游之前。** 上面那句 IIFE 一调就同步跑到
   * 第一个 await（`dispatch` 里可能一路同步走到 `ensureUpstream`），
   * 那时候本节点还没进表 —— 不过等它的人等的是**上游**的那一发，键不一样，撞不上。
   * 真要紧的是这一句必须紧跟着，中间不能插 await。
   */
  runningNodes.set(node.id, running)
  try {
    return await running
  } finally {
    runningNodes.delete(node.id)
  }
}

/** 返回 null 表示这次运行不产生 artifact 行（成片拼接是本地活儿） */
async function dispatch(node: GraphNode, opts: GenOptions) {
  /*
   * **这一下是条上哪颗按出来的**，从节点自己身上读，不收浏览器报上来的。
   * 往下一路传到 artifact 的 params，结算时按所有者给那颗配的价收钱。
   * 认不出来（普通图片卡、普通视频卡、CLI 跑的）就是 null = 按上游，跟今天一样。
   */
  opts = { ...opts, tool: opts.tool ?? toolOfNode(node) }
  /**
   * 「跑不了」这句话要在 `ensureUpstream` **之前**说。
   *
   * 那一步会把没产物的上游一路跑出来 —— 那是真花钱的。放在后面的话，
   * 对一个我们还接不住的节点按一次运行，会先烧掉上游几十块，再回一句「还不能运行」。
   */
  const RUNNABLE = ['image', 'video', 'video-clip', 'breakdown', 'script', 'text', 'audio', 'model3d']
  if (!RUNNABLE.includes(node.type)) throw new Error(`${NODE_SPECS[node.type].label}节点还不能运行`)
  if (channelOf('generation') === 'popxtv' && ['image', 'video', 'audio'].includes(node.type)) {
    /*
     * S7 已经会把本地文件上传成源站 workspace 的 as_ 素材，再按
     * firstFrame / referenceImages / referenceVideos / referenceAudios 提交。
     * 这里原来的旧总闸把所有非文本入边一律判成“不支持”，导致请求根本没到源站：
     * 换 MiniMax、Omni、Seedance、Veo 都只会得到同一句本地错误。
     *
     * 仍要保留花钱前的保护：连进来的生成卡还没有产物时不能为了下游视频先自动跑它。
     * 已经有文件的参考交给 runImage / runVideo / runAudio 按实时模型目录验证和提交。
     */
    const inputs = nodeInputs(node.id)
    const pending = inputs.filter(u => nodeKind(u.node) && !u.files.length)
    if (pending.length) throw new Error('连进来的参考素材还没有产物：' + pending.map(u => '「' + (u.node.name || u.node.type) + '」').join('、') + '。先生成或上传这些素材，本次未提交生成。')
    if (node.params.mode === 'cover') throw new Error(MEDIA_UNAVAILABLE.references)
    if (node.type === 'video') {
      const mode = str(node.params.modeType)
      const images = pics(inputs), videos = vids(inputs), audios = sounds(inputs)
      const selected = mode ? modeSpec(mode) : undefined
      if (mode && (!selected || selected.on !== 'video')) throw new Error('本地下单前校验：未知的视频模式；本次未提交生成。')
      if (selected && (images.length < selected.images[0] || images.length > selected.images[1]
        || videos.length < selected.videos[0] || videos.length > selected.videos[1])) {
        throw new Error('本地下单前校验：「' + selected.label + '」的素材数量不符；请检查连线，本次未提交生成。')
      }
      const film = films.get(node.filmId)!
      const tier = opts.tier ?? str(node.params.tier) ?? 'draft'
      const modelId = str(node.params.model) ?? (tier === 'final' ? film.finalVideoModel : film.draftVideoModel)
      const model = (await discover()).videoModels.find(m => m.id === modelId)
      if (!model) throw new Error('源站没有开放这个模型，请重新选择源站目录中的模型；本次未提交生成。')
      if (mode === 'longVideo' && !model.modes.includes('extend')) {
        throw new Error('本地下单前校验：当前卡片选择了超长续拍（longVideo），但源站目录未声明该模型支持 extend。单段短片请明确改为文生视频或图生视频；本次未提交生成。')
      }
      const framed = framesOf(mode, images)
      const requestMode = mode === 'text2video' ? 'text' : mode === 'singleImage2video' ? 'first_frame'
        : mode === 'frames2video' ? (images.length > 1 ? 'first_last_frame' : 'first_frame')
          : mode === 'image2video' || mode === 'videoEdit2video' ? 'references'
            : mode === 'mixed2video' ? (images.length || videos.length || audios.length ? 'references' : 'text') : undefined
      sourceVideoInputMode(model, { mode: requestMode, firstFrame: framed.first?.file, lastFrame: framed.last?.file,
        referenceImages: framed.refs.flatMap(u => u.files), referenceVideos: videos.flatMap(u => u.files), referenceAudios: audios.flatMap(u => u.files) })
    }
  }
  if (node.type === 'image') assertToolbarPlaybookAvailable(node.data.playbook, node.data.playbookPortrait)
  /**
   * 脚本节点在 `ensureUpstream` **之前**分派，理由和上面那段是同一条：
   * 那一步会把没产物的上游一路真跑出来（真花钱），而拆一段剧本只要上游的**文字**，
   * 不该为此先烧掉上游一张图。要文字用 `nodeInputs()` 就够了，它不跑任何东西。
   */
  /* 本机只做临时中转（2026-10-15）：上游的图 / 视频 / 音频可能已经从本机删了、只在云上。
     下面每一条路都要读这些文件的字节（送网关当参考、ffmpeg 拼、给模型看图），先一次拉齐 */
  const withLocal = async (ups: Upstream[]) => { await localizeAll(ups.flatMap((u) => u.files)); return ups }
  if (node.type === 'script') { await withLocal(nodeInputs(node.id)); return runScript(node, opts) }
  /**
   * 文本节点同样跳过 `ensureUpstream`，但理由**比脚本节点更硬**：
   * 它连着的上游多半就是图，
   * 走 `ensureUpstream` 的话，跑一张几分钱的文本卡会顺手触发上游几十块的出图 ——
   * **成本倒挂两个数量级**，而用户按的是这张卡上的按钮。
   * 上游图没出的处置在 `runText` 里：拦下来让他自己去跑，不替他花钱。
   */
  if (node.type === 'text') { await withLocal(nodeInputs(node.id)); return runText(node, opts) }
  /**
   * 音频卡也跳过 `ensureUpstream`，理由同文本卡：它从上游只要**文字**（文本卡连过来当要念的词 /
   * 曲风描述），跑一张一毛钱的语音卡不该顺手触发上游几十块的出图。
   * 上游的音频 / 图片就算连着也不喂 —— 网关这四个模型一个都不收参考音频。
   */
  if (node.type === 'audio') return runAudio(node, await withLocal(nodeInputs(node.id)), opts)
  if (node.type === 'video-clip' && node.params.smartCut) { await withLocal(nodeInputs(node.id)); return runSmartCut(node, opts) }
  // Plain assembly only joins existing selected videos; it must never generate missing inputs.
  if (node.type === 'video-clip') return runClip(node, await withLocal(nodeInputs(node.id)), opts)
  const ups = await withLocal(await ensureUpstream(node, opts))
  if (node.type === 'model3d') return runModel3d(node, ups, opts)
  if (node.type === 'image') return runImage(node, ups, opts)
  if (node.type === 'video') return runVideo(node, ups, opts)
  if (node.type === 'breakdown') return runBreakdown(node, ups, opts)
  return runClip(node, ups, opts)
}

/**
 * 把连进来、但上游还没有产物的那些边补齐。
 *
 * 画布上一条线就是一句承诺：「这个喂给那个」。线在、货没到，是这个产品最贵的一类 bug ——
 * 所有者实测踩到的原话是「都已经有连线逻辑了，没图竟然直接走了下一步参考帧」。
 * 以前只有生视频的首帧口做了检查（连了没图就抛错），参考图口、尾帧口、成片素材口
 * 一律 `.filter(Boolean)` 静默丢掉：画布上三条线都在，实际送出去零张参考图，
 * 钱照花，而没有任何一处说过话。
 *
 * 修法不是把那三个口也改成抛错 —— 那只是把我们的技术债换个地方摆给用户看。
 * 一条边连着，就说明用户已经表达过「我要这个」；上游没跑是**我们**该做的事没做完，
 * 不是他该处理的问题。所以：**自己跑上游，跑完接着往下走。**
 *
 * 边界有两条，都不能越：
 *   1. 只补连进来的那些，不顺着图乱跑 —— 自动花钱的范围必须等于用户点的那一下的必要前提。
 *   2. 只补**没有**产物的；已有产物一律不动。重抽是明确要求，不是副作用。
 * 上游自己也缺上游时靠 `runNode` 递归补，成环那关建边时就挡过了，不会无限下去。
 *
 * 补不了的（素材节点的图被删了、文本节点是空的）只能说出来 —— 那是数据没了，
 * 不是我们能自己长出来的东西。
 */
async function ensureUpstream(node: GraphNode, opts: GenOptions): Promise<Upstream[]> {
  const ups = nodeInputs(node.id)
  /*
   * `shot` 也算有货：分镜行那条边带过来的是「哪一镜」，本来就没有文件也没有文本。
   * 3D → 3D 那条边要的是模型文件（modelFileOf），不是预览图：上游 3D 卡有模型、只是没有预览图
   * （拖进来的 GLB 还没渲预览、Tripo 那单没回预览图又没源可借），照旧算有货 ——
   * 不然它会被当成「没出货」补跑一遍：生成卡就是重新下单、再扣一次钱（11-02 预演一张没预览图的源卡被补跑，挂了一条红的「生成失败」）
   */
  const modelFed = (u: Upstream) => node.type === 'model3d' && u.node.type === 'model3d' && Boolean(modelFileOf(u.node))
  const empty = ups.filter((u) => !u.file && !u.text && !u.shot && !modelFed(u))
  if (!empty.length) return ups

  let filled = false
  for (const u of empty) {
    const spec = NODE_SPECS[u.node.type]
    const label = u.node.name || spec.label
    // 剧本 → 图那条边只是「照这部剧本做的」，本来就不喂东西，不算空线
    if (u.node.type === 'screenplay') continue
    if (!spec.runnable) {
      note(opts, `${label} 没有可用的产物，这条线这次是空的`)
      continue
    }
    /*
     * **共用的上游要等，不能判自己失败。**
     *
     * `run_nodes` 一批并发 3 张，三张静帧接的是同一个还没出的风格资产：
     * 第一张进 `runNode` 把它跑起来，第二、三张进来时它已经在 `runningNodes` 里，
     * 于是 `runNode` 抛 `AlreadyRunning`，这个异常一路穿出去，
     * 把**下游那张卡**判成 failed —— 2026-08-26 就是这么三张全灭的。
     * 现场：「第2镜 静帧 → failed：「雪夜电影感」正在运行，等它跑完 —— 重复下单会重复扣费」。
     *
     * 那句话本身没错，它是给**直接按运行**的人看的（按两下就是下两次单）。
     * 错的是把它套在「我需要它，而它正好有人在跑」上：这时候正确的事是等那一发，
     * 不是重下、也不是失败。
     *
     * 等的是**同一个 promise**，所以不会有第二次下单，钱只花一份。
     */
    const inFlight = runningNodes.get(u.node.id)
    if (inFlight) {
      note(opts, `${label} 已经在跑了，等它出来（不重下单）`)
      const r = await inFlight.catch((err: unknown) => ({
        status: 'failed' as const, message: err instanceof Error ? err.message : String(err),
      }))
      if (r.status === 'failed') note(opts, `${label} 没跑成：${r.message ?? '原因不明'}`)
      else filled = true
      continue
    }
    note(opts, `${label} 还没出，先把它跑出来`)
    const r = await runNode(u.node.id, opts)
    if (r.status === 'failed') note(opts, `${label} 没跑成：${r.message ?? '原因不明'}`)
    else filled = true
  }
  // 跑完要重新解析：`file` 是解析那一刻查出来的，上面刚落的产物不在旧那份里
  return filled ? nodeInputs(node.id) : ups
}

// ---------------------------------------------------------------- 出图节点

/**
 * 玩法模板换成「一张参考图都没接」那一版（`Playbook.promptNoRef`）。
 *
 * **判在这儿，不判在挑玩法那一刻。** 挑的时候节点上可能还没连图、之后又连上，
 * 也可能挑完把边删了。把文案冻死在 `params.prompt` 里，这两种情况各错一半，
 * 而错的样子是「模型收到一句指向空气的话」——「以参考图中的角色为唯一依据」
 * 而附件是空的。出来的图跑偏，钱照扣，日志里看不出原因。
 *
 * 只换开头那一截模板，人写在后面的话原样留着。认那一截靠 `data.playbookPrompt`
 * 逐字比对 —— 和卡上那枚芯片是同一个判据（`src/web/canvas.ts` 的 pbHead）。
 * 所以人在框里把模板改动过一个字，这儿就不动它了：那时候那段话已经是他的，不是模板了。
 */
function playbookNoRef(node: GraphNode, prompt: string, hasRef: boolean): string {
  if (hasRef) return prompt
  const head = typeof node.data.playbookPrompt === 'string' ? node.data.playbookPrompt : ''
  if (!head || !prompt.startsWith(head)) return prompt
  const pb = getPlaybook(typeof node.data.playbook === 'string' ? node.data.playbook : '')
  // 没有无参考图版的那 5 条（`inputRequirement: 'image'`）走不到这儿 —— 它们在 runNode
  // 那道闸上就被拦住了。真走到了也不换：宁可送出那句「以参考图为准」，
  // 也不要悄悄换成一段谁都没审过的话
  if (!pb?.promptNoRef) return prompt
  const portrait = (node.data.playbookPortrait ?? null) as PortraitPick | null
  return playbookPrompt(pb, null, portrait, false) + prompt.slice(head.length)
}

/**
 * 玩法差料就别下单 —— 按 `inputRequirement` 拦在花钱之前。
 *
 * **这道闸必须在服务端，不能只在画布上。** 画布那道（`src/web/canvas.ts` 的 pbShort）
 * 靠 `/api/playbooks` 那份清单判，清单没拉回来的时候它放行；而 CLI / 用户自己的 AI
 * 走 REST 那条路上根本没有画布。两头都放行的结果是：一条 `inputRequirement: 'image'`
 * 的玩法（下一帧、上一帧、光影、九宫格）在一张参考图都没有的节点上跑起来，
 * 送出去的提示词写着「以参考图中的最后一帧为唯一依据」而附件是空的 ——
 * 模型只能瞎编，钱照扣。2026-08-14 预演时就是这么发现的：清单还没加载，pbShort 回空串。
 *
 * 判据是 `refImages` 而不是「这个节点自己有没有图」：真正送出去的就是这一批。
 * 节点自己那张**不进参考图**（`refs` 只收上游），所以「卡上有图」不等于「模型看得见图」。
 *
 * 拦下来抛 Error，位置在 `produceImage` 之前 —— 没建任务，也就没有扣点。
 */
function playbookGate(node: GraphNode, prompt: string, refImages: readonly string[]): void {
  const pb = getPlaybook(typeof node.data.playbook === 'string' ? node.data.playbook : '')
  if (!pb) return
  const head = typeof node.data.playbookPrompt === 'string' ? node.data.playbookPrompt : ''
  // 模板那一整段不算「写了要演什么」：那是我们插进去的，不是人写的
  const txt = (prompt.startsWith(head) ? prompt.slice(head.length) : prompt).trim()
  const img = refImages.length > 0
  if (pb.inputRequirement === 'image' && !img) {
    throw new Error(`「${pb.label}」是照着一张图再画一张：先从别的节点连一张图进来`)
  }
  if (pb.inputRequirement === 'prompt' && !txt) {
    throw new Error(`「${pb.label}」必须先写一句这次要演什么 —— 光有一张图，模型不知道该往哪儿演`)
  }
  if (pb.inputRequirement === 'prompt_or_image' && !txt && !img) {
    throw new Error(`「${pb.label}」还差料：写一句要演什么，或者连一张参考图进来，两样有一样就能跑`)
  }
}

async function runImage(node: GraphNode, ups: Upstream[], opts: GenOptions) {
  if (node.data.isImageDepthOutput) throw Error('这是静态深度图结果节点，请使用下方“确认生成”或深度图接口')
  // 官方数字人 / 真人素材卡只给国际视频模型当参考（domain/portraits.ts）：图片模型拿到的会是预览图，不是那份素材
  const portraitUp = ups.find((u) => typeof u.node.data?.portraitAssetId === 'string')
  if (portraitUp) throw new Error(`「${portraitUp.node.name}」是官方人像素材，只能连进国际档（intl-）视频卡当参考，不能拿去出图。断开这条线再跑；本次没下单`)
  const film = films.get(node.filmId)!

  // 绑资产的图片节点跑的是定妆照：构图模板是写死的，跑完还要登记回资产的参考图，
  // 这套逻辑在 generatePortrait 里，没必要在这儿抄一遍
  if (node.refKind === 'asset' && node.refId) {
    const blocked = assets.mutationBlock(node.refId, node.filmId)
    if (blocked) {
      throw new Error(`${blocked}。这张卡不能替别的项目重写定妆图；请导入共享资产副本后再生成`)
    }
    /*
     * **卡上设的东西要跟着过去。** 这条 early return 排在读参数之前，
     * 原来是把 `{ ...opts, nodeId }` 直接扔过去就完事 —— 于是卡上选的模型、
     * 清晰度、以及连进这张卡的参考图，一件都没到 `generatePortrait` 手里。
     * 结果是：换了模型不生效（还是走它自己挑的那个）、连了图不生效（一张没送）。
     * 屏幕上三样都显示着，所以没人会怀疑它们没生效。
     *
     * 参考图这儿只送**连进来的**那几张；资产自己挂的锚由 `generatePortrait`
     * 从 `asset.refImages` 取（它还要负责把我们自己历次的产物剔掉，理由在那边）。
     * 风格资产照旧剔掉，判据跟下面那条主路一模一样（见 styleOnly）。
     */
    const styleMode = node.params.referenceMode === 'style'
    const wired = pics(ups).filter((u) => styleMode || !styleOnly(u)).flatMap((u) => u.files)
    return generatePortrait(node.refId, {
      ...opts,
      nodeId: node.id,
      model: str(node.params.model) ?? opts.model,
      quality: str(node.params.quality) ?? opts.quality,
      imageExtra: imageExtraValues(node.params),
      imageChannel: str(node.params.channel),
      refImages: [...(opts.refImages ?? []), ...wired],
    })
  }

  const shot = shotOf(node, ups)
  const manual = node.params.promptMode === 'manual'
  const written = str(node.params.prompt)
  const fromText = texts(ups)

  // 参考图 = 连进来的每一张图。没有「参考图口」这回事了 ——
  // 图片类的上游全是参考图，一张不连就是文生图（模式会自己变成 text2image）。
  // 风格资产在这一步被剔掉，理由见 styleOnly
  const refUps = pics(ups)
  const styleUps = refUps.filter(styleOnly)
  const styleMode = node.params.referenceMode === 'style'
  if (styleUps.length && !styleMode) {
    opts.onEvent?.({
      type: 'note',
      message: `风格资产（${styleUps.map((u) => u.node.name).join('、')}）只出文字不出图，样图没有当参考图送出`,
    })
  }
  // `files` 不是 `file`：一个角色资产连进来是它**全部**的定妆照，跟 CLI 送的一样多
  // MJ / NIJI 明确选了 referenceMode=style 时，风格资产的样图才真正作为附件送；
  // 普通图片模型仍沿用上面的安全规则，只吃风格描述、不吃内容随机的样图。
  const refs = refUps.filter((u) => styleMode || !styleOnly(u)).flatMap((u) => u.files)

  let prompt: string
  if (manual) {
    if (!written) throw new Error('提示词来源选了「手写」，但提示词是空的')
    prompt = written
  } else if (shot) {
    // 自动拼接：分镜字段拼出主体，上游文本和框里手写的那段作为补充追加在后面。
    // `written` 原来在这一支里是**被丢掉的** —— 卡上那个提示词框写了字、存下去了、
    // 屏幕上也显示着，运行时却一个字都没送出去（自动模式 + 绑了分镜的节点全中）。
    // 接在后面而不是顶掉自动那段：分镜那几列该送的照送，人补的那句也送到
    const a = assembleImagePrompt(shot, film)
    prompt = [a.prompt, ...fromText, written].filter(Boolean).join('\n')
    /*
     * **参考图不再并上「这一镜引用了谁」那批。**（2026-08-30）
     *
     * 原来这儿是 `refs.push(...a.referenceImages)` —— 边上连了什么只能**加**、不能**减**，
     * 于是画布上删掉「林夏」那条线，跑出来她照样在：`assembleImagePrompt` 会从
     * `shot.characterIds` 里再把她展开一遍。当场验过这件事
     * （把 5 条边全删光，送出去的还是同样那 3 张）。
     *
     * 连了线 = 吃了这个输入，是同一件事。
     *
     * 分镜表那边的资产现在由 `syncShotAssetEdges` 在改分镜的那一刻落成真的边，
     * 所以这一路拿到的还是同一批图 —— 变的是「谁说了算」：画布上删一条线，
     * 这一镜就真的不要她了。
     *
     * **本镜专用参考帧是例外，它照旧送。** 它不是资产、画布上没有对应的节点，
     * 进来的通道是分镜行那条边本身（那条边喂的就是「这一镜」，参考帧是这一行的一部分）。
     * 顺序也照 `assembler.ts` 那条注释排在最前：它定构图，比资产参考图更具体。
     */
    if (shot.referenceImage) refs.unshift(abs(shot.referenceImage)!)
  } else {
    // 没绑分镜的游离节点，只能靠上游文本或自己写的提示词
    prompt = [...fromText, written].filter(Boolean).join('\n')
    if (!prompt) throw new Error('这个节点既没绑分镜，上游也没有文本，不知道要画什么')
  }

  /*
   * 官方风格预设不是一张无含义的参考图：它同时带超管配置的风格提示词。
   * 自动模式已经从 fromText 带进来；手写模式刻意不吃普通文本上游，但风格语义仍必须
   * 生效，所以在最终提示词上兜一次去重。MJ/NIJI 另外还会把样图作为 style 附件送出。
   */
  const officialStylePrompts = styleUps
    .map((u) => typeof u.node.data.stylePrompt === 'string' ? u.node.data.stylePrompt.trim() : '')
    .filter(Boolean)
  for (const stylePrompt of [...new Set(officialStylePrompts)]) {
    if (!prompt.includes(stylePrompt)) prompt += `\n[官方风格：${stylePrompt}]`
  }

  // 同一张图连了两次（既是分镜资产又手连了一条）只送一份
  let refImages = [...new Set(refs)]

  // 情绪调节是独立的 image2image 协议。先识别人脸，再把原图和每张
  // 人脸裁图一起送给 expression_adjustment；不能把它悄悄当成人像质感模板。
  const portrait = (node.data.playbookPortrait ?? null) as Record<string, unknown> | null
  const emotion = typeof portrait?.emotion === 'string' ? portrait.emotion.trim() : ''
  if (node.data.playbook === 'portrait-texture' && emotion) {
    if (!refImages.length) throw new Error('情绪调节需要一张原图')
    const rawFaces = Array.isArray(portrait?.faceBoxes) ? portrait.faceBoxes : []
    const faces = rawFaces.filter((f): f is PortraitFaceBox => {
      if (!f || typeof f !== 'object') return false
      const q = f as Record<string, unknown>
      return [q.x, q.y, q.width, q.height].every((v) => typeof v === 'number' && Number.isFinite(v)) &&
        Number(q.width) > 0 && Number(q.height) > 0
    })
    if (!faces.length) throw new Error('尚未识别到人物，请重新打开情绪调节并选择人物')
    const source = refImages[0]
    const facePaths = await Promise.all(faces.map((f, i) => cropPortraitFace(source, f, i)))
    refImages = [...new Set([source, ...facePaths])]
    // faceList is expressed in the source image's actual pixels. Do
    // not assume the common 2048x1152 sample: uploaded cards may be portrait,
    // square, or any custom delivery size.
    const meta = await ffprobe('ffprobe', ['-v', 'error', '-select_streams', 'v:0',
      '-show_entries', 'stream=width,height', '-of', 'json', source])
    const stream = JSON.parse(meta.stdout).streams?.[0]
    const sourceWidth = Number(stream?.width), sourceHeight = Number(stream?.height)
    if (!sourceWidth || !sourceHeight) throw new Error('无法读取原图尺寸，不能提交情绪调节')
    const pixelFaces = faces.map((f) => [
      Math.round(f.x * sourceWidth), Math.round(f.y * sourceHeight),
      Math.round((f.x + f.width) * sourceWidth), Math.round((f.y + f.height) * sourceHeight),
    ])
    // 下单提示词：参考图一是原图；之后每张是一张脸的裁图，配上它在原图里的像素框和目标表情
    const expressionPrompt = [
      '参考图一是原图，以它为准。',
      ...pixelFaces.map((coords, i) => `参考图${i + 2}是原图中坐标${JSON.stringify(coords)}处的人脸，把这张脸改成「${emotion}」的表情。`),
    ].join('')
    const result = await produceImage({
      shotId: shot?.id ?? null, nodeId: node.id, filmId: film.id,
      model: str(node.params.model) ?? 'gpt-image-2', prompt: expressionPrompt,
      aspectRatio: '16:9', quality: str(node.params.quality) ?? '2K',
      channel: str(node.params.channel), extra: imageExtraValues(node.params),
      refImages, cropTo: '16:9', tag: node.name || '情绪调节',
      requestParams: {
        scene: 'expression_adjustment', count: 1,
        modeType: 'image2image', selectedExpression: faces.map(() => emotion), faceList: pixelFaces,
        quality: 'medium', ratio: '16:9', resolution: '2K', imageList: refImages,
      },
    }, opts)
    return result
  }
  // 玩法差料就别下单（理由见 playbookGate）。两件事都用去重之后的 refImages 判 ——
  // 它就是真正会送出去的那批附件
  playbookGate(node, prompt, refImages)
  // 一张参考图都没有的玩法节点：换成无参考图那一版模板（理由见 playbookNoRef）
  prompt = playbookNoRef(node, prompt, refImages.length > 0)
  // 提示词里的 @N 换成「图 K」。**必须在去重之后算**，K 说的是它在附件里排第几
  prompt = withMentions(prompt, ups, [{ unit: '图', files: refImages }], opts, presetsOf(node))

  // 全景玩法只接受 2:1。这里再兜一道服务端闸，覆盖旧卡、CLI 和手写 API
  // 改过参数的情况，确保报价、请求和最终产物三者一致。
  const aspectRatio = node.data?.playbook === 'panorama-720'
    ? '2:1'
    : str(node.params.aspectRatio) ?? film.aspectRatio
  if (node.data?.playbook === 'multiple-angles') {
    const horizontal = Number(node.data?.horizontalAngle ?? 0)
    const vertical = Number(node.data?.verticalAngle ?? 0)
    const zoom = Number(node.data?.zoom ?? 5)
    prompt = `以参考图中的主体为唯一依据。设计不变，人物身份、五官、发型、服装、鞋子的鞋面轮廓、鞋头形状、鞋底厚度、鞋带、材质、颜色、标志与磨损痕迹、道具、场景结构、时间氛围、光线方向、色温和摄影质感全部保持不变，只调整摄影机角度。不要重新设计、替换、简化或补画鞋子，不要改变左右脚关系和遮挡关系。严格按机位参数生成：水平环绕 ${horizontal}°，垂直俯仰 ${vertical}°，缩放 ${zoom}/10。${prompt}`
  }
  const imageSpec = {
      shotId: shot?.id ?? null,
      nodeId: node.id,
      filmId: film.id,
      model: str(node.params.model) ?? film.imageModel,
      prompt,
      aspectRatio,
      // 节点自己那格清晰度盖过影片设置。玩法建的节点就带着这一格
      // （每条玩法的默认清晰度不一样，见 `playbooks.ts`），留空才回落到影片
      quality: str(node.params.quality) ?? film.imageQuality,
      // 留空 = 挑最便宜的可用渠道。指名是为了换清晰度，不是为了换价钱（见 ImageSpec.channel）
      channel: str(node.params.channel),
      extra: imageExtraValues(node.params),
      refImages,
      cropTo: aspectRatio,
      tag: node.name || (shot ? `第 ${shot.shotNumber} 镜静帧` : '出图节点'),
      requestParams: node.data?.playbook === 'panorama-720'
        ? { scene: '720_panoramic', count: 4, ratio: '2:1', resolution: '2K', quality: 'medium' }
        : node.data?.playbook === 'multiple-angles'
          ? {
            scene: 'multiple-angles', modeType: 'image2image',
            horizontal_angle: String(Number(node.data?.horizontalAngle ?? 0)),
            vertical_angle: String(Number(node.data?.verticalAngle ?? 0)),
            zoom: String(Number(node.data?.zoom ?? 5)),
          }
          : undefined,
      billingPoints: ['multiple-angles', 'cinematic-lighting'].includes(String(node.data?.playbook)) ? 2 : undefined,
    }
  const first = await produceImage(imageSpec, opts)
  // The reference 720° tool always returns four candidates. The currently
  // available PopX image routes accept the scene contract but emit one image,
  // so run three sibling jobs and fold their verified files into the primary
  // artifact. Sibling rows are detached from the card after settlement; the
  // primary row remains the single durable batch/selection record.
  if (node.data?.playbook === 'panorama-720' && first?.status === 'completed' &&
      first.path && artifactCandidates(first).length < 4 && !first.params.panoramaBatch) {
    const candidates = [...artifactCandidates(first)]
    if (!candidates.length && first.path) {
      candidates.push({ index: 0, path: first.path, mimeType: 'image/png', width: 0, height: 0, size: '' })
    }
    let totalPoints = Number(first.points) || 0
    for (let i = candidates.length; i < 4; i++) {
      const sibling = await produceImage({ ...imageSpec,
        prompt: `${imageSpec.prompt}\n这是全景候选 ${i + 1}，保持同一空间与同一投影，生成独立候选。`,
      }, opts)
      if (sibling.status !== 'completed' || !sibling.path) continue
      const sourceCandidate = artifactCandidates(sibling)[0]
      candidates.push(sourceCandidate || {
        index: i, path: sibling.path, mimeType: 'image/png', width: 0, height: 0, size: '',
      })
      totalPoints += Number(sibling.points) || 0
      artifacts.patch(sibling.id, { nodeId: null })
      artifacts.mergeParams(first.id, {
        panoramaBatch: { requested: 4, received: candidates.length, lastCompletedAt: Date.now() },
      })
    }
    artifacts.mergeParams(first.id, {
      candidates: candidates.slice(0, 4).map((c, i) => ({ ...c, index: i })),
      candidateResultCount: candidates.length,
      candidateReceivedCount: candidates.length,
      panoramaBatch: { requested: 4, received: candidates.length, completedAt: Date.now() },
    })
    artifacts.patch(first.id, { points: totalPoints })
    return artifacts.get(first.id) ?? first
  }
  return first
}

// ---------------------------------------------------------------- 生视频节点

async function runVideo(node: GraphNode, ups: Upstream[], opts: GenOptions) {
  if (node.data.videoEnhance) throw Error('这是高清结果节点，请使用高清设置中的报价与确认，不要作为普通视频生成')
  if (node.data.isDepthMapRefOutput) throw Error('这是深度视频结果节点，请使用下方“确认提取”或深度提取接口')
  const film = films.get(node.filmId)!
  const shot = shotOf(node, ups)
  const own = (str(node.params.tier) as VideoTier | null) ?? 'draft'
  // 顶栏批量指定的档位盖过节点自己的，但只盖这一次，且必须说出来
  const tier = opts.tier ?? own
  if (opts.tier && opts.tier !== own) {
    note(opts, `${node.name || '生视频'}：这次按${tier === 'final' ? '成片' : '草稿'}档跑（顶栏指定），节点参数没动`)
  }

  /**
   * 首帧、尾帧从**入边顺序**里认，不再从端口名认。
   *
   * `nodeInputs` 已经按边的创建时间排好了，所以「先连的那张是首帧」——
   * 入边本身无序，顺序要单独存。
   * 只有 `frames2video` 会用到第二张当尾帧，「图片参考 / 全能参考」两档没有首帧、
   * 连进来的图全是参考图（`framesOf` 的注释里写了这是踩出来的）。
   */
  const wiredPics = pics(ups)
  const framed = framesOf(str(node.params.modeType), wiredPics)
  const firstFrame = framed.first?.file ?? null
  const lastFrame = framed.last?.file ?? null

  /**
   * 首帧只有一条来源：连进来的图。都没有的话要区分两种情况 ——
   *   连了首帧却还是没有 → `ensureUpstream` 已经试过把它跑出来了，走到这儿说明真跑不出来
   *     （渠道挂了、素材图被删了）。这时候拦下来：这笔钱花出去必然是一段没有锚点的画面。
   *   压根没连首帧 → 用户就是要文生视频，放行但说清楚。
   *
   * 参考模式没有首帧，锚点由 `refImages` 提供，所以下面那道闸看的是
   * 「**一张图都没落地**」而不是「没有首帧」—— 否则图片参考每次都被自己拦死。
   */
  // `files` 不是 `file`：一个角色资产连进来是它**全部**的定妆照，跟出图那一路送得一样多。
  // 同一张连两次只送一份 —— 去重必须在算 @N 映射之前，K 说的是它在附件里排第几
  const refImages = [...new Set(framed.refs.flatMap((u) => u.files))]

  /**
   * 参考视频、参考音频：跟参考图**一样按入边顺序收**，只是各走各的字段。
   *
   * 「全能参考」那一档：每一条带 `mediaType`，图和片混在同一份清单里排序。
   * 我们以前只有图那一份：连进来的 mp4 被 `pics` 当成图，
   * 于是「照这段的运镜来」这句意图，送出去是一张模型读不开的附件。
   *
   * 条数上限、单条时长、合计时长的裁剪都在 `produceVideo` 里按**模型声明**做
   * （`capRefs` / `fitTimedRefs`），这一层只管把东西按种类分好、原样交上去 ——
   * 裁剪要看模型是谁，而模型这时候还没解析出来。
   */
  const refVideos = [...new Set(vids(ups).flatMap((u) => u.files))]

  /**
   * 片段重拍卡（`params.segSrc` 有值就是，见 `nodeTypes.ts` 的 `SEG_FIELDS`）。
   *
   * **整条源片从参考视频里摘出去** —— 它是被编辑的对象，而且从来不整条送。
   * `produceSegmentRetake` 按段裁开，**每段自己那一小条**才当参考视频送去编辑
   * （Seedance 2.5 原生的视频编辑，段本来就被 4–30 秒罩着，正好是官方对
   * 编辑输入的要求）。
   * 整条留在 `refVideos` 里的话要过 `capRefs` / `fitTimedRefs` 那道时长闸
   * （Seedance 2.5 是 30 秒、2.0 系列 15 秒），而用户 2026-09-19 报的
   * 「30 秒的片子上片段重拍不行」就是撞在那儿：那时候服务端压根不认这几个参数，
   * 整条源片被当成一段参考视频送去重新生成一条，既报错又不是他要的东西。
   * 公开接口只收 4–30 秒，所以按段送。
   *
   * 认源片认的是**节点 id 不是文件路径**：源片那张卡随时可能被重跑换掉文件
   * （`nodeTypes.ts` 里 `segSrc` 存 id 的理由就是这个），所以先按 id 找那条上游，
   * 找不到才退回「连进来的第一段视频」。
   */
  const segSrc = str(node.params.segSrc)
  let retake: { source: string; segments: RetakeSegment[] } | null = null
  if (segSrc) {
    const wired = vids(ups)
    const srcUp = wired.find((u) => u.node.id === segSrc) ?? wired[0]
    const source = srcUp ? videoFrom(srcUp)?.path ?? null : null
    if (!source) {
      throw new Error(
        '片段重拍找不到源片：这张卡要重拍的是上游那段视频，'
        + '但那条线上现在没有可播放的视频。先把源片那张卡跑出来，或者重新连一条线。',
      )
    }
    const rows = Array.isArray(node.params.segRanges) ? node.params.segRanges : []
    retake = {
      source,
      // a/b 存进库是两位小数的**字符串**（`validateParams` 的 list 那一支把每一格
      // 都 String() 过），所以这儿必须 Number() 一遍再用
      segments: rows.map((raw) => {
        const r = (raw ?? {}) as Record<string, unknown>
        return { a: Number(r.a), b: Number(r.b), prompt: String(r.p ?? '') }
      }).filter((s) => Number.isFinite(s.a) && Number.isFinite(s.b) && s.b > s.a),
    }
  }
  const refAudios = [...new Set(sounds(ups).flatMap((u) => u.files))]

  /*
   * 官方数字人 / 授权真人素材卡（domain/portraits.ts，10-19）：卡上的预览照常留在上面三份清单里，
   * 本地校验（时长、尺寸、格式）都对它做；这里只记一张「预览 → asset://」的表，下单那一刻 produceVideo 换过去。
   * 认不回来（撤下、停用、到期、没认证、卡上的图被换过）就在这儿拦，一点没花。
   */
  const portraitRefs: Record<string, string> = {}
  for (const u of ups) {
    const id = str(u.node.data?.portraitAssetId)
    const file = u.files[0]
    if (!id || !file) continue
    const r = resolvePortraitAsset(id, file, opts.userId)
    portraitRefs[r.preview] = r.uri
    if (r.preview === firstFrame || r.preview === lastFrame) {
      throw new Error(`「${u.node.name}」是官方人像素材，只能当参考，不能当首帧 / 尾帧。把这张视频卡的模式改成全能参考再跑；本次没下单`)
    }
  }

  /*
   * **首帧只认连进来的图。**（2026-08-30 用户拍板）
   *
   * 原来这儿还有一条兜底：一张参考图都没有时，拿绑定镜头当前选中的那张静帧当首帧。
   * 那条兜底让「删掉 静帧→视频 那条边」这个动作**什么都不改变** ——
   * 边被删了，同一张图照样从绑定那本账里走进来（当场验过）。
   * 边即真相之后它就是重复的一本账：正常接好的画布上，上游那张静帧节点
   * 吐出来的本来就是同一张图（两边都是 `artifacts.selected(shot,'image')`），
   * 所以拆掉它对接好线的画布是零影响；只有**线被删掉**的那种情况会变 ——
   * 那时候它本来就该按文生视频跑，下面那句 note 会说出来。
   */
  const first = firstFrame
  // 参考视频也是锚 —— 它比一张图给的信息还多（有动态）。少算它的话，
  // 「只连了一段参考视频」会被判成「什么锚都没有」，然后报一句文生视频
  const anchored = Boolean(first) || refImages.length > 0 || refVideos.length > 0

  if (!anchored && wiredPics.length) {
    const who = wiredPics.map((u) => u.node.name || NODE_SPECS[u.node.type].label).join('、')
    throw new Error(`参考图一张都拿不到（${who} 没出得来），这一段先不下单 —— 没有锚点的画面等于白花钱`)
  }
  if (!anchored && !refAudios.length) {
    note(opts, `${node.name || '生视频'}：没有首帧也没有参考图，按文生视频跑，连续性不保证`)
  }

  const manual = node.params.promptMode === 'manual'
  const written = str(node.params.prompt)
  const fromText = texts(ups)
  const videoModel = str(node.params.model)
    ?? (tier === 'final' ? film.finalVideoModel : film.draftVideoModel)
  // 卡上那颗「生成音频」（见 nodeTypes.ts）。
  // 所有视频模型新卡/清空值默认开。
  const sound = videoSoundMode(node.params.enableSound, videoModel)

  let prompt: string
  /*
   * 同期声的内容推断先从 null（不表态）开始，最后再由卡片档位覆盖。
   * 所有视频模型新卡档位是 on，所以最终会明确请求有声；用户主动选 auto 时，
   * 才保留这里的推断或交给模型默认。false 只来自明确选择 off。
   *
   * 2026-09-01 之前这儿写的是 `false`，而下面只有「绑了分镜」那一支会给它赋值 ——
   * 于是画布上手写提示词的卡、靠上游文本卡的卡、压根没绑分镜的卡，一律静音，
   * 而同一颗按钮从 Agent 那边（走分镜、那一镜有台词）跑就有声。
   * 用户同事报的就是这个：seedance 2.0 fast，画布卡没声、Agent 有声。
   */
  let wantAudio: boolean | null = null
  if (manual) {
    if (!written) throw new Error('提示词来源选了「手写」，但运动提示词是空的')
    prompt = written
  } else if (shot) {
    /**
     * 下单之前那道闸：这一镜**一个字的运动描述都没有**就不下单（2026-08-31）。
     *
     * 现场：那天 18:00:38，画布 Agent 一批下单三镜、每镜 60 点，
     * 而三条分镜的 `motionPrompt` 当时全是空的。`assembleVideoPrompt` 于是兜底
     * 拼出「画面保持稳定，仅有轻微自然动态。」—— 而其余各栏（运镜、景别、
     * 视觉风格、要求）照常填满，**产物上完全看不出这是兜底**。
     * 两条 10 秒战斗镜头就这么出成了近乎静止的画面（帧间差 5.69 / 6.57，
     * 补上提示词重跑之后是 3.77 / 8.19），
     * 净浪费 120 点。她九分钟后自己回头把三条补上了 —— 也就是说她知道要补，
     * 只是系统在第一次下单时**没有拦她**。
     *
     * 兜底那句留着（手编档确实有「就是不动」的镜头，那时用户会自己把话写进去），
     * 但下单这条路不该走到它：真想要静止，写一句「画面保持稳定」进 motionPrompt，
     * 一秒钟的事，而这道闸挡下的是「谁都没想过这一镜要动什么」。
     *
     * 上游文本卡和卡上手写框任一有字都放行 —— 那两处也是运动描述的正当来源
     *（下面 `prompt` 就是三者拼起来的）。
     */
    if (
      !shot.imageToVideoMotionPrompt.trim() && !shot.motionPrompt.trim()
      && !shot.characterAction.trim() && !fromText.length && !written
    ) {
      throw new Error(
        `第${shot.shotNumber}镜没有任何运动描述（运动提示词、图生视频提示词、分镜「动作」三格全空，`
        + '上游也没有文本卡），这一段先不下单 —— 拼出来的【画面内容】只会是'
        + '「画面保持稳定，仅有轻微自然动态。」，花的是整段视频的钱、买的是一张几乎不动的画面。'
        + '先用 write_shot 把这一镜要动什么写进 motionPrompt 再来（真要静止就照实写一句）。',
      )
    }
    // written 接在后面，理由同 runImage 那一支：运镜胶囊就写在这个框里，
    // 丢掉它等于「面板选了、卡上看得见、送出去没有」
    const a = assembleVideoPrompt(shot, film, first ? 'first' : refImages.length ? 'refs' : 'none')
    prompt = [a.prompt, ...fromText, written].filter(Boolean).join('\n')
    // 有台词/旁白/音效才**主动**开；没有的话仍然是「不表态」而不是「要静音」——
    // 一镜没台词不等于用户想要一段哑片，环境音本来就是这种镜头最常要的东西
    if (a.needsAudio) wantAudio = true
  } else {
    prompt = [...fromText, written].filter(Boolean).join('\n')
    if (!prompt) throw new Error('这个节点既没绑分镜，上游也没有文本，不知道要它动成什么样')
  }

  /**
   * @N 换成「图 K」/「视频 K」/「音频 K」，K 是它在**真正送出去那批附件**里的下标
   * （`mentions.ts`）。
   *
   * 这一行原来只喂 `[first, lastFrame]`，配的注释是「别的图都进不了模型」——
   * 那句话是真的，但它描述的是一个 bug 而不是一条设计。参考图现在一路送到网关了，
   * 所以这儿也得跟着给全，否则用户 @ 第 3 张，提示词里换回来的是一个名字。
   *
   * 三份清单的顺序必须和 `produceVideo` 里的拼法一致：
   * 图那份是首帧、尾帧、然后参考图；片和声各自照入边顺序。
   */
  prompt = withMentions(
    prompt,
    ups,
    [
      { unit: '图', files: [first, lastFrame, ...refImages].filter((f): f is string => Boolean(f)) },
      { unit: '视频', files: refVideos },
      { unit: '音频', files: refAudios },
    ],
    opts,
    presetsOf(node),
  )

  const duration = Number(node.params.durationSeconds)
  const spec: VideoSpec = {
    shotId: shot?.id ?? null,
    nodeId: node.id,
    filmId: film.id,
    tier,
    model: videoModel,
    prompt,
    // 节点自己设的画幅优先，跟出图节点那条（上面 aspectRatio）是同一条规矩。
    // 原来这儿写死跟着影片走，而卡上那颗设置胶囊一直在画比例线框 ——
    // 参考图在 fitReference 里就是照这个数垫的，所以它是真的会兑现，不是摆设
    aspectRatio: str(node.params.aspectRatio) ?? film.aspectRatio,
    resolution: str(node.params.resolution) ?? videoResolutionForTier(tier, film.resolution),
    // 都没有就传 0 = 「你按模型默认档来」。**这里不能自己兜成 5** ——
    // 画布上那格显示的是模型默认（H3 是 15 秒），本地兜 5 就成了「写着 15 跑成 5」
    durationSeconds: Number.isFinite(duration) && duration > 0 ? duration : (shot?.durationSeconds ?? 0),
    /*
     * 卡上那一格盖过上面推出来的：**用户点了就是用户说了算**。
     * 三档照 `nodeTypes.ts` 的 `enableSound`：所有视频模型新卡默认 on；auto 保持上面的推导（多半是 null），
     * on/off 直接表态。模型收不收得下这个字段是 `resolveMotion` 的事，
     * 它会把「按了关但这个模型关不掉」写成一条 note。
     */
    wantAudio: sound === 'on' ? true : sound === 'off' ? false : wantAudio,
    firstFrame: first,
    lastFrame,
    refImages,
    // 片段重拍把源片摘出去（上面那段说了为什么）：整条源片没有一次送出去的时候，
    // 是 produceSegmentRetake 按段裁开、每段单独当参考视频送去编辑的。
    // 整条留在这儿只会去撞参考视频那道时长闸
    refVideos: retake ? [] : refVideos,
    refAudios,
    ...(Object.keys(portraitRefs).length ? { portraits: portraitRefs } : {}),
    // 采样步数：只有本地部署的模型报这一栏（H3 是 4–48）。填了但模型没有这一档，
    // `resolveMotion` 会说一声「这次没送」，而不是硬送去换一个 unsupported_parameter
    inferenceSteps: num(node.params.numInferenceSteps),
    seed: uint(node.params.seed),
    negativePrompt: str(node.params.negativePrompt) ?? undefined,
    webSearch: typeof node.params.webSearch === 'boolean' ? node.params.webSearch : undefined,
    autoDuration: node.params.autoDuration === true,
    tag: node.name || (shot ? `第 ${shot.shotNumber} 镜` : '生视频节点'),
  }

  /**
   * 超长视频分到别的路上去。**判的是节点上存着的 `modeType`，不是入边推出来的** ——
   * 它的 0 图 0 片跟文生视频完全重合，从入料怎么推都推不出来。
   * `modes.ts` 里它排在数组最后，也是为了让 `pickMode` 永远选不到它 ——
   * 一条五分钟三百来点，那必须是人点出来的。
   *
   * 2026-08-21 之前这儿还有一条 `videoEdit`，走 `forceMode:'edit'` + `sourceJobId`
   * （拿上一单的任务 id 当底子改）。整档换成了 `videoEdit2video`：
   * 1 图 + 1 片、两样都当参考素材送，走的就是下面这条普通路，不需要分支 ——
   * `spec.refImages` / `spec.refVideos` 上面已经装好了。
   * 代价写在提交信息里：网关的 `edit` 模式从此在产品里没有入口。
   */
  /*
   * 视频续写（做片编排的「向后延长视频{{前镜}}，进行续写：」）：Seedance 2.5 按提示词把任务判成 extend，
   * extend 的画幅只收 `adaptive`（跟着源片走），送 16:9 就整单被拒（10-01 预演 v8 分镜 2：
   * 「Seedance identified your task as video extension… `ratio` must be `adaptive`」）。
   * 判据只认这句定式开头 + 真连了参考视频 + 这个模型会做视频编辑，三样缺一不动 —— 普通全能参考照旧按卡上的画幅送
   */
  if (!retake && refVideos.length && videoModel && supportsVideoEdit(videoModel) && /^向后延长视频/.test((written ?? '').trim())) {
    spec.aspectRatio = 'adaptive'
  }
  const modeType = str(node.params.modeType)
  if (modeType === 'longVideo') return produceLongVideo(spec, opts)
  if (retake) return produceSegmentRetake(spec, retake.source, retake.segments, opts)
  return produceVideo(spec, opts)
}

// ---------------------------------------------------------------- 音频节点

/**
 * 出声。卡上那格 `prompt` 是主料（语音：要念的字；音乐：曲风描述），上游文本卡的内容接在它前面 ——
 * 和视频卡拼 `[...fromText, written]` 是同一条规矩。
 * 模型不填就用网关报的默认（`/v1/audio/models` 的 `default`，今天是 music-3.0）。
 * 音色 / 语速那几格只有语音模型读，模式 / 歌词只有音乐模型读，分支在 `produceAudio` 里按模型的 modes 判。
 */
async function runAudio(node: GraphNode, ups: Upstream[], opts: GenOptions) {
  const film = films.get(node.filmId)!
  const written = str(node.params.prompt)
  const fromText = texts(ups)
  const referenceAudioPath = sounds(ups).map((u) => u.file).find((p): p is string => Boolean(p)) ?? null
  /* 音频生成的参考：连进来的音频卡还没出声就说清楚是哪张，不悄悄少送一段 —— 少一段，出来的声音就不像他要的那个人 */
  const pending = sounds(ups).filter((u) => !u.file)
  const referenceAudioPaths = sounds(ups).map((u) => u.file).filter((p): p is string => Boolean(p))
  const prompt = [...fromText, written].filter(Boolean).join('\n')
  // 音频生成只挂参考音频、不写字也能下（produceAudioGen 自己拦「两样都没有」），别的模型照旧要字
  if (!prompt && !referenceAudioPaths.length) {
    throw new Error('这张音频卡没有文字：语音要念的字、或音乐的曲风描述，写在卡下面那个框里，或者从上游文本卡连过来。这一单没下')
  }
  // 卡上没选：先看后台「模型 → 音频」配的默认，没配过才是网关报的 default（画布 audioModelDefault 同一条规矩）
  const audioCatalog = await discoverAudio()
  const configuredDefault = defaultAudioModel()
  const model = str(node.params.model) ?? (audioCatalog.models.some(m => m.id === configuredDefault) ? configuredDefault : null) ?? audioCatalog.modelDefault ?? ''
  const spec: AudioSpec = {
    nodeId: node.id,
    filmId: film.id,
    model,
    prompt,
    voiceId: str(node.params.voiceId),
    speed: num(node.params.speed),
    pitch: num(node.params.pitch),
    vol: num(node.params.vol),
    emotion: str(node.params.emotion),
    mode: str(node.params.mode),
    lyrics: str(node.params.lyrics),
    referenceAudioPath,
    referenceAudioPaths,
    format: str(node.params.format),
    language: str(node.params.language),
    sampleRate: num(node.params.sampleRate),
    speechRate: num(node.params.speechRate),
    loudnessRate: num(node.params.loudnessRate),
    pitchRate: num(node.params.pitchRate),
    tag: node.name || '音频',
  }
  if (pending.length) {
    const { models } = await discoverAudio()
    const m = models.find((x) => x.id === model)
    if (m && audioGenModel(m)) {
      throw new Error('连进来的音频卡还没有声音：' + pending.map((u) => '「' + (u.node.name || '音频') + '」').join('、') + '。先把它跑出来或断开那条线，这一单没下')
    }
  }
  return produceAudio(spec, opts)
}

// ---------------------------------------------------------------- 3D 节点

/**
 * 把入边拆成 3D 卡要的三样：文字、图、源模型（domain/model3d.ts 的 Model3dInputs）。
 * 图里**不含**上游 3D 卡 —— 它在 nodeKind 上算「出图」（对图片 / 视频卡喂预览图），
 * 对 3D 卡它是后处理的源，两件事不能混成一张参考图。报价和真跑都从这儿拆，口径一个。
 */
export function model3dInputs(node: GraphNode, ups: Upstream[] = nodeInputs(node.id)): Model3dInputs {
  const src = ups.find((u) => u.node.type === 'model3d')?.node ?? null
  return {
    texts: texts(ups),
    images: pics(ups).filter((u) => u.node.type !== 'model3d' && !styleOnly(u)).map((u) => u.file).filter((p): p is string => Boolean(p)),
    lineage: str(node.params.op) === 'texture' && src ? model3dLineage(src) : null,
    source: src ? {
      name: src.name || '3D',
      path: modelFileOf(src),
      taskId: str(src.data.tripoTaskId),
      op: str(src.data.op) ?? (str(src.params.op) ?? null),
      rigType: str(src.data.rigType),
      size: Array.isArray(src.data.size) && src.data.size.length === 3 ? src.data.size as [number, number, number] : null,
      rawSize: Array.isArray(src.data.rawSize) && src.data.rawSize.length === 3 ? src.data.rawSize as [number, number, number] : null,
      faces: typeof src.data.faces === 'number' ? src.data.faces : null,
      quads: typeof src.data.quads === 'number' ? src.data.quads : null,
    } : null,
  }
}

/**
 * 一张 3D 卡往上找到出它的那张生成卡（顺着第一条 3D 入边走：展 UV ← 减面 ← 生成），拿那张卡的参考图（连同正 / 背 / 左方向）和描述。
 * 贴图卡自己没连图、没写字时，planModel3d 拿它补参考（model3d.ts Model3dInputs.lineage 那段说了为什么）。
 * 走到拖进来的模型（没有生成卡）、或者绕回自己，就到此为止
 */
function model3dLineage(start: GraphNode): Model3dInputs['lineage'] {
  const seen = new Set<string>()
  let n: GraphNode | undefined = start
  while (n && n.type === 'model3d' && !seen.has(n.id)) {
    seen.add(n.id)
    const ups = nodeInputs(n.id)
    if (!str(n.params.op)) {
      const files = pics(ups).filter((u) => u.node.type !== 'model3d' && !styleOnly(u)).map((u) => u.file).filter((p): p is string => Boolean(p)).slice(0, 4)
      const prompt = [str(n.params.prompt), ...texts(ups)].filter(Boolean).join('\n')
      return files.length || prompt ? { name: n.name || '3D', images: files, views: viewsFor(files.length, n.params.views), prompt } : null
    }
    n = ups.find((u) => u.node.type === 'model3d')?.node
  }
  return null
}

/**
 * 出 3D。参数怎么变成 Tripo 请求体、哪些组合被改掉，全在 `planModel3d`；这里只管拆入边、记事、下单。
 * 连了图但图还没出来的，`ensureUpstream` 已经替他跑过了（线在、货没到是我们的事）；
 * 跑过还是空的那几张说清楚是哪张，不悄悄少送 —— 多视图少一面，出来的模型就是另一个形状。
 */
async function runModel3d(node: GraphNode, ups: Upstream[], opts: GenOptions) {
  const blind = pics(ups).filter((u) => u.node.type !== 'model3d' && !u.file)
  if (blind.length) {
    throw new Error('连进来的图还没有画面：' + blind.map((u) => '「' + (u.node.name || NODE_SPECS[u.node.type].label) + '」').join('、') + '。先把它跑出来或断开那条线，这一单没下')
  }
  const inputs = model3dInputs(node, ups)
  // 源模型、贴图卡沿用的生成卡参考图都可能只在云上（本机只做临时中转），下单前拉回本机
  await localizeAll([...(inputs.source?.path ? [inputs.source.path] : []), ...(inputs.lineage?.images ?? [])])
  const spec = { nodeId: node.id, filmId: node.filmId, params: node.params, inputs, tag: node.name || '3D' }
  const k = uvSchemesOf(node.params)
  return k > 1 ? produceModel3dSchemes(spec, k, opts) : produceModel3d(spec, opts)
}

/**
 * 展 UV 一次出几套方案（model3d.ts MAX_UV_SCHEMES、model3d-land.ts 文件头）：几单同样的 /mesh/uv 一起下，
 * 每单一条产物行、各自扣点、各自失败退款；第一套落地就先用它，其余落地后在卡上挑（改 uvPick）。
 * 回给 runNode 的是「当前用的那一套」那条产物，点数换成这几单实扣的合计 —— runNode 拿它报「这一轮扣了几点」，
 * 只报一套的价就是少报（库里每条产物行各记各的，这里不改库）。
 * 一套都没下成就照第一个错抛（runNode 记失败）；下成了几套就算成，没出来的那几套说一句
 */
async function produceModel3dSchemes(spec: Parameters<typeof produceModel3d>[0], k: number, opts: GenOptions) {
  const batch = randomUUID()
  note(opts, `${spec.tag}：一次出 ${k} 套 UV 方案（每套一单），先出来的那套先用上，全出来后在卡上挑`)
  const settled = await Promise.allSettled(Array.from({ length: k }, (_, i) => produceModel3d({ ...spec, scheme: { batch, index: i, of: k } }, opts)))
  if (opts.dryRun) return null as unknown as Artifact
  const arts = settled.flatMap((r) => (r.status === 'fulfilled' && r.value ? [artifacts.get(r.value.id) ?? r.value] : []))
  if (!arts.length) throw (settled.find((r) => r.status === 'rejected') as PromiseRejectedResult | undefined)?.reason ?? new Error('几套 UV 方案一套都没下成')
  const ok = arts.filter((a) => a.status !== 'failed')
  const lost = k - ok.length
  if (lost) {
    const why = settled.map((r) => (r.status === 'rejected' ? (r.reason instanceof Error ? r.reason.message : String(r.reason)) : r.value?.status === 'failed' ? r.value.error : null)).find(Boolean)
    note(opts, `${spec.tag}：${k} 套里 ${lost} 套没出来${why ? `（${why}）` : ''}，没出来的不扣点`)
  }
  const cur = nodes.get(spec.nodeId)?.data.modelArtifactId
  const primary = arts.find((a) => a.id === cur) ?? arts.find((a) => a.status === 'completed') ?? ok[0] ?? arts[0]!
  const points = Math.round(arts.reduce((s, a) => s + (a.refunded || a.status === 'failed' ? 0 : a.points ?? 0), 0) * 100) / 100
  return { ...primary, points }
}

/**
 * 一次出几个面数（照 Tripo Studio 智能网格的「生成数量 + 各模型面数」，model3d.ts MAX_FACE_VARIANTS 那段）：
 *   1. 这张生成卡做第一个面数（faceLimit 写成它、faceLimits 清掉、卡名带上面数），其余每个面数在它下面长一张同级的生成卡
 *      （参数照抄、入边照连、各写各的面数）—— 每张都是普通的生成卡：场景带着流水线的各自建、各自跑，之后各自重跑、各自接后处理、各自导出；
 *   2. 几张一起跑，每张走 runNode（扣点、每日上限、在途单闸、失败退款全是原来那套）。连着的图卡还没出货的，
 *      第一张把它跑起来，后面几张等同一发（ensureUpstream），不会重复下单。
 * 生成卡 data.faceVariants 记下这次长出来的那几张：流水线视图（model3dPipelineView）把它们算进同一套交付，
 * 用户的 AI 等交付、画布 Agent 回报进度看到的就是几个面数的全部。
 * 为什么不放进一张卡里叠着挑（展 UV 方案那样）：几个面数是几个独立的模型（Tripo Studio 里也是各成一个项目），
 * 做游戏的常常几个都要（PC 一档、手游一档），每个都要能单独导出、单独接绑骨。
 * 下不了的单（没写描述也没连图……）在建卡之前照 planModel3d 抛，画布上一张卡都不多。
 */
export async function runModel3dVariants(genId: string, opts: GenOptions = {}): Promise<NodeRunResult> {
  const gen = nodes.get(genId)
  if (!gen || gen.type !== 'model3d') throw new Error(`3D 卡 ${genId} 不存在`)
  const started = Date.now()
  const units = model3dVariantParams(gen.params)
  const quote = model3dCardQuote(gen.params, model3dInputs(gen), model3dChainPending(gen))
  // 面数用夹过之后真送出去的那个（P1 写 5 万会夹成 2 万）：卡名、卡上那一格都写真的，夹了说一句
  const faces = quote.variants.map((v, i) => v.faces || Number(units[i]!.faceLimit))
  const clamped = faces.map((f, i) => (f !== Number(units[i]!.faceLimit) ? `${units[i]!.faceLimit} → ${f}` : '')).filter(Boolean)
  const base = (gen.name || '3D').replace(/·[\d.]+[万千]?面$/, '')
  const ids = faces.slice(1).map(() => randomUUID())
  const ins = edges.incoming(gen.id).sort((a, b) => a.createdAt - b.createdAt)
  const ops: Parameters<typeof applyOps>[1] = [{
    op: 'updateNode', id: gen.id,
    patch: { name: (base + '·' + facesName(faces[0]!)).slice(0, 80), params: { faceLimit: faces[0], faceLimits: null }, data: { ...gen.data, faceVariants: ids } },
  }]
  const spots = variantSpots(gen, ids.length)
  ids.forEach((id, i) => {
    const params: Record<string, unknown> = { ...units[i + 1]!, faceLimit: faces[i + 1], faceLimits: null }
    delete params.path
    ops.push({ op: 'addNode', node: {
      id, type: 'model3d', name: (base + '·' + facesName(faces[i + 1]!)).slice(0, 80), params,
      // 在组里的跟进同一个组（组自己排）；不在组里的摆在生成卡正下方一列
      ...(gen.parentId ? { parentId: gen.parentId } : spots[i] ? { x: spots[i]!.x, y: spots[i]!.y } : {}),
    } })
    for (const e of ins) ops.push({ op: 'addEdge', edge: { sourceId: e.sourceId, targetId: id, sourceHandle: e.sourceHandle, targetHandle: e.targetHandle } })
  })
  applyOps(gen.filmId, ops, { canvasId: gen.canvasId })
  note(opts, `${base}：${faces.length} 个面数（${faces.map(facesName).join(' / ')}），这张做第一个，下面长了 ${ids.length} 张同级卡，一起跑`
    + (clamped.length ? `；超出模型区间的夹过了（${clamped.join('、')}）` : ''))
  const results = await Promise.all([gen.id, ...ids].map((id) => runNode(id, opts).catch((err): NodeRunResult => ({
    nodeId: id, status: 'failed', artifactId: null, points: null, message: err instanceof Error ? err.message : String(err), notes: [],
  }))))
  const failed = results.find((r) => r.status === 'failed')
  const genRun = nodes.get(gen.id)?.data.run as NodeRun | undefined
  return {
    nodeId: gen.id,
    status: failed ? 'failed' : results.some((r) => r.status === 'running') ? 'running' : 'done',
    artifactId: genRun?.artifactId ?? null,
    points: Math.round(results.reduce((s, r) => s + (r.points ?? 0), 0) * 100) / 100,
    message: failed ? failed.message : null,
    notes: [
      ...results.flatMap((r) => r.notes),
      '几个面数的卡：' + [gen.id, ...ids].map((id, i) => { const n = nodes.get(id); return `「${n?.name ?? id}」${results[i]?.status ?? '没跑'}` }).join('、'),
      `用时 ${Math.round((Date.now() - started) / 1000)} 秒`,
    ],
  }
}

/**
 * 几张同级卡摆在哪：生成卡正下方一列（行距同画布整理的 60），撞上别的卡（组框也算）就再往下让一格。
 * 摆不下（往下 12 格都有东西）的那张回 undefined，交给 applyOps 的网格去找空地
 */
function variantSpots(gen: GraphNode, count: number): ({ x: number; y: number } | undefined)[] {
  const ratio = filmRatio(gen.filmId)
  const taken = nodes.list(gen.filmId, gen.canvasId).map((n) => boxOf(n, ratio))
  const me = boxOf(gen, ratio)
  const hit = (a: { x: number; y: number; w: number; h: number }) => taken.some((b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h)
  const out: ({ x: number; y: number } | undefined)[] = []
  let y = me.y + me.h + 60
  for (let i = 0; i < count; i++) {
    let spot: { x: number; y: number } | undefined
    for (let r = 0; r < 12 && !spot; r++, y += me.h + 60) {
      const box = { x: me.x, y, w: me.w, h: me.h }
      if (!hit(box)) { spot = { x: box.x, y: box.y }; taken.push(box) }
    }
    out.push(spot)
    if (spot) y = spot.y + me.h + 60
  }
  return out
}

/** 这张 3D 生成卡的场景流水线还没建：生成卡、没关「只生成」、场景带着步骤、data 里没记过建过 */
export function model3dChainPending(n: GraphNode): boolean {
  return n.type === 'model3d' && !str(n.params.op) && !n.data.chainBuilt && model3dChainSteps(n.params).length > 0
}

/**
 * 场景流水线（照 Tripo CLI 的 `tripo make --for <场景>`，一次跑完）：
 *   1. 在生成卡右边把后面几步建成卡、连好线（后处理一律不动源卡、在右边新长 —— 和画布上手点是同一个形状），
 *      生成卡记下 chainBuilt / chainIds，之后再按它的 ↑ 只重跑它自己；
 *   2. 从每一张末端卡往回跑：`runNode(末端)` 的 ensureUpstream 会先把生成卡、绑骨卡这些上游跑出来，
 *      所以扣点、每日上限、在途单闸、失败退款全是原来那套，一行没多写。
 * 中途哪一步失败，后面接着它的那几张会在下单前说「上游还没有模型」，一点不扣。
 * 返回值挂在生成卡上：状态看最后一张，点数是这一趟所有卡实扣的合计，notes 里列出每张卡。
 */
export async function runModel3dPipeline(genId: string, opts: GenOptions = {}): Promise<NodeRunResult> {
  const gen = nodes.get(genId)
  if (!gen || gen.type !== 'model3d') throw new Error(`3D 卡 ${genId} 不存在`)
  const started = Date.now()
  let ids = Array.isArray(gen.data.chainIds) ? (gen.data.chainIds as string[]).filter((id) => nodes.get(id)) : []
  if (model3dChainPending(gen)) {
    const steps = model3dChainSteps(gen.params)
    ids = steps.map(() => randomUUID())
    const base = gen.name || '3D'
    const ops: Parameters<typeof applyOps>[1] = []
    steps.forEach((st, i) => {
      const parent = st.parent < 0 ? gen.id : ids[st.parent]!
      ops.push({ op: 'addNode', near: parent, node: { id: ids[i], type: 'model3d', name: base + '·' + st.label, params: { op: st.op, ...st.params } } })
      ops.push({ op: 'addEdge', edge: { sourceId: parent, targetId: ids[i]!, sourceHandle: 'out', targetHandle: 'in' } })
    })
    ops.push({ op: 'updateNode', id: gen.id, patch: { data: { ...gen.data, chainBuilt: true, chainIds: ids } } })
    applyOps(gen.filmId, ops, { canvasId: gen.canvasId })
    note(opts, `${base}：按场景接了 ${steps.length} 步（${steps.map((s) => s.label).join(' → ')}），从末端往回跑`)
  }
  // 末端 = 没有被别的步骤当上游的那几张；没有后续步骤（只重跑生成卡）就跑生成卡自己
  const parents = new Set(edges.list(gen.filmId).filter((e) => ids.includes(e.targetId)).map((e) => e.sourceId))
  const leaves = ids.filter((id) => !parents.has(id))
  const results: NodeRunResult[] = []
  const shared = [gen.id, ...ids.filter((id) => parents.has(id))]
  const sharedFailed = () => shared.find((id) => (nodes.get(id)?.data.run as NodeRun | undefined)?.status === 'failed')
  for (const id of leaves.length ? leaves : [gen.id]) {
    /*
     * 几张交付卡共用上游（生成卡、绑骨卡）。上游这一趟已经失败了，下一张交付卡的 ensureUpstream 会把它**再下一单** ——
     * 失败的单会退钱，可审核类的失败照样再被拒一次、白等一轮。所以共享的上游一失败就停，剩下的卡原样留着，
     * 改好之后按生成卡的 ↑（或那张卡自己的 ↑）再跑
     */
    const bad = sharedFailed()
    if (bad) {
      note(opts, `「${nodes.get(bad)?.name ?? bad}」没跑成，后面 ${leaves.length - results.length} 张交付卡这次没下单（不会扣钱）`)
      break
    }
    // 生成卡这时已经记过 chainBuilt，runNode 不会再转回流水线
    results.push(await runNode(id, opts))
  }
  const all = [gen.id, ...ids]
  const spent = all.reduce((sum, id) => {
    const a = artifacts.selectedForNode(id, 'model3d', null)
    return a && a.createdAt >= started && !a.refunded ? sum + (a.points ?? 0) : sum
  }, 0)
  const failed = results.find((r) => r.status === 'failed')
  const genRun = nodes.get(gen.id)?.data.run as NodeRun | undefined
  return {
    nodeId: gen.id,
    status: failed ? 'failed' : results.some((r) => r.status === 'running') ? 'running' : 'done',
    artifactId: genRun?.artifactId ?? null,
    points: Math.round(spent * 100) / 100,
    message: failed ? failed.message : null,
    notes: [
      ...results.flatMap((r) => r.notes),
      '流水线的卡：' + all.map((id) => { const n = nodes.get(id); const run = n?.data.run as NodeRun | undefined; return `「${n?.name ?? id}」${run?.status ?? '没跑'}` }).join('、'),
    ],
  }
}

/**
 * 一条 3D 流水线现在什么样（生成卡 + 它建出来的那几张）：每张卡跑到哪了、手里是什么文件、几面、多高、朝哪。
 * 三个入口都读这一份 —— 画布 Agent 回报进度、用户的 AI 等交付、CLI 打印，说法一个。
 * `deliverables` 是末端那几张（没有被流水线里别的卡当上游的）：它们就是这次要交的东西。
 */
export function model3dPipelineView(genId: string) {
  const gen = nodes.get(genId)
  if (!gen || gen.type !== 'model3d') return null
  /*
   * 几条流水线：生成卡自己那条，外加一次出几个面数时长出来的同级卡（data.faceVariants，runModel3dVariants）各一条 ——
   * 每条 = 那张生成卡 + 它建出来的卡（chainIds）。几个面数是同一次 ↑ 的交付，等交付的人要等全
   */
  const chainOf = (rid: string) => {
    const r = nodes.get(rid)
    return r ? [rid, ...(Array.isArray(r.data.chainIds) ? (r.data.chainIds as string[]) : [])].filter((id) => nodes.get(id)) : []
  }
  const roots = [gen.id, ...(Array.isArray(gen.data.faceVariants) ? (gen.data.faceVariants as string[]) : [])].filter((id) => nodes.get(id)?.type === 'model3d')
  const lines = roots.map(chainOf)
  const ids = lines.flat()
  /* 附带的副本（四边面 FBX 另转的 GLB，model3d.ts quadOut）不算「把上游用掉了」：上游那张 FBX 照样是交付物 */
  const sidecar = (id: string) => [true, 'true'].includes(nodes.get(id)?.params.sidecar as never)
  const parents = new Set(edges.list(gen.filmId).filter((e) => ids.includes(e.targetId) && ids.includes(e.sourceId) && !sidecar(e.targetId)).map((e) => e.sourceId))
  /* 一条线上只有生成卡（和附带副本）的，生成卡本身就是交付物 */
  const solo = new Set(lines.filter((l) => l.every((id) => id === l[0] || sidecar(id))).map((l) => l[0]))
  const rootSet = new Set(roots)
  const cards = ids.map((id) => {
    const n = nodes.get(id)!
    const run = n.data.run as NodeRun | undefined
    const a = artifacts.selectedForNode(id, 'model3d', null)
    const size = Array.isArray(n.data.size) ? (n.data.size as number[]) : null
    return {
      id, name: n.name, op: str(n.params.op) ?? '', status: run?.status ?? (str(n.params.path) ? 'done' : 'idle'),
      message: run?.status === 'failed' ? run.message ?? null : null,
      points: a && !a.refunded ? a.points : null,
      path: str(n.params.path), format: str(n.data.format),
      faces: typeof n.data.faces === 'number' ? n.data.faces : null,
      size, height: size ? size[1] : null,
      rigged: Boolean(n.data.rigged), rigType: str(n.data.rigType), joints: typeof n.data.joints === 'number' ? n.data.joints : 0,
      animations: Array.isArray(n.data.animations) ? n.data.animations : [],
      /** 每段动作的名字和秒数（一张动作卡里几段都在这儿） */
      clips: Array.isArray(n.data.clips) ? n.data.clips : [],
      /** 交付前按「高度」缩过（米）；null = Tripo 原样的尺寸 */
      scaledTo: typeof n.data.scaledTo === 'number' ? n.data.scaledTo : null,
      poster: str(n.data.viewImage) ?? str(n.data.poster),
      /** 模型面朝哪个轴（Tripo 出的是 +X；画布查看器里点过「转向」就是改过的那一个） */
      front: str(n.data.front) ?? '+x',
      leaf: !parents.has(id) && (!rootSet.has(id) || solo.has(id)),
    }
  })
  const busy = cards.some((c) => c.status === 'running')
  return {
    genId: gen.id, filmId: gen.filmId, scenario: str(gen.params.purpose) ?? '', exportTo: str(gen.params.exportTo) ?? '',
    /** 几个面数各一张生成卡（只有一个面数时就是 [生成卡]） */
    variants: roots,
    pending: model3dVariantParams(gen.params).length > 0 || roots.some((id) => model3dChainPending(nodes.get(id)!)),
    done: !busy && cards.filter((c) => c.leaf).every((c) => c.status === 'done'),
    failed: cards.some((c) => c.status === 'failed'),
    busy,
    points: Math.round(cards.reduce((s, c) => s + (c.points ?? 0), 0) * 100) / 100,
    cards,
    deliverables: cards.filter((c) => c.leaf),
  }
}

// ---------------------------------------------------------------- 成片节点

/**
 * 拼片。拼的是**连进来的那些**视频节点，按连边先后顺序 ——
 * 只连了第 1、3 镜就只拼这两条。只有系统随分镜生成的全片卡在没有入边时
 * 才回落到按分镜拼全片；用户手建的第二、第三张成片卡没有入边就明确报错，
 * 不能偷偷变成第一张卡的同义副本。
 *
 * **「视频」不等于「video 节点」。** 用户自己拖一段 mp4 进画布，落下来的是
 * `upload` 节点（`params.path` 指着那个文件），和模型生成的 `video` 节点是两种类型。
 * 原来这儿只按 `type` 挑，于是这种段落被**静默丢掉**：
 * 2026-08-13「本地H3测试」的成片卡连了四段（参考2 / 参考1 / 视频-副本 / 视频），
 * 前两段是用户传上来的 mp4，拼出来只有后两段 —— 报的还是「拼了 2 段」，
 * 一句没提另外两段去哪了。用户看到的是「片子从第三段开始」，
 * 于是报成「拼片不按我的连线顺序」：**顺序一直是对的，是前两段根本没上车。**
 *
 * 所以现在按「这条线上有没有一段视频」挑，不按节点类型挑；挑剩下的还要说出来。
 *
 * 精剪（每段裁多长、音量）是下一件事，现在一段就是一整条。
 */
async function runClip(node: GraphNode, ups: Upstream[], opts: GenOptions) {
  // Historical tier settings on the destination never override selected source resources.
  // 口不挑东西了，所以这里自己挑：连进来的图和文本拼不进视频轨，跳过而不是报错。
  // **素材节点要看它传的是什么** —— 用户手上的 mp4 拖进来就是 upload 节点，
  // 只按 type 挑会把它整段丢掉（见函数头那段）。
  const sources = ups.filter(
    (u) => u.node.type === 'video' || u.node.type === 'video-clip' || uploadedVideo(u.node),
  )

  // 挑剩下的那些说出来。以前是一声不吭地丢掉 —— 而画布上那条线还在，
  // 用户看着四条线拼出两段，只会以为是「顺序错了」，根本想不到有两段没进去。
  const skipped = ups.filter((u) => !sources.includes(u))
  if (skipped.length) {
    note(
      opts,
      `这几条线不是视频，没拼进去：${skipped.map((u) => u.node.name || NODE_SPECS[u.node.type].label).join('、')}`,
    )
  }

  const clips = sources.map((u) => ({
    label: u.node.name || u.node.id.slice(0, 8),
    // Always join the version shown on the connected source card.
    file: outputFile(u.node),
  }))

  /*
   * `key` 传节点 id，不再靠 `suffix: node.name` 认人：成片节点重名太常见了
   * （Agent 建的卡一批都叫「成片」）；连着上游却没起名的更狠 —— suffix 是空串，
   * 这些卡一起写 `{片名}-{档位}.mp4`，谁后跑谁赢，而它们拼的是各自不同的片段。
   *
   * 连了上游的每张卡都用节点 id 分开落盘；只有系统全片卡能在没有入边时走分镜表。
   * 手建卡把空 clips 明确传下去，让组装器报“还没有上游”，不能静默拼成另一张全片。
   */
  const wholeFilmCard = node.refKind === 'film' && node.refId === node.filmId
  const r = await assembleFilm(
    node.filmId,
    undefined,
    clips.length
      ? { clips, suffix: node.name, key: node.id }
      : wholeFilmCard
        ? {}
        : { clips: [] },
  )
  note(
    opts,
    [
      `${node.name || '成片'}：拼了 ${r.shots} 段，共 ${r.durationSeconds} 秒`,
      r.missing.length ? `缺 ${r.missing.join('、')}` : '',
      r.reencoded ? '（片段规格不一致，已重新编码）' : '',
    ].filter(Boolean).join('，'),
  )

  /*
   * 路径记在 `data.output` 这一格，**成片不进 artifacts** —— 这是当初拍的板，不是漏写。
   * 拼片是本机 ffmpeg、不花一分点数，而 artifacts 是「花过钱的东西」那张表。
   *
   * 成片在界面上靠的是**另一条路**：`server.ts` 的 `listOutputs(filmId)` 直接翻
   * `films/<id>/out/*.mp4`，跟着 `GET /api/films/:id` 的 `outputs` 发出去，
   * 画布的 `clipOut(n)` 和导出弹窗读的都是它。所以它不入库也一条都不会丢。
   *
   * ⚠ 2026-08-16 我在这儿栽过一次，留个记号免得下一轮再栽：
   * 我数了 `artifacts` 里 nodeId 指向 video-clip 的行 —— 0 条 —— 就得出
   * 「线上 7 部成片全找不回来」，还照这个结论真去补了一遍产物行。
   * **查错了地方**：`listOutputs` 是目录扫描，压根不经过这张表。
   * 补出来的那行只能落在账本上、写着 0 点（对不上任何钱），
   * 还多一个跟磁盘可能不同步的副本（手删了 mp4，行还写着 completed 带路径），
   * 于是当天就撤了。
   * 结论：**下次想动这里之前，先看 `listOutputs` 和 `clipOut`**。
   * 「artifacts 里没有」≠「用户看不见」。
   *
   * 顺带记两条真读这一格的地方，别改成读产物行：`outputFile()`（重拼时取当前选择）
   * 和 `videoFrom()`（成片当上游喂给下游时取哪个文件）。
   */
  const cur = nodes.get(node.id)
  if (cur) nodes.update(node.id, { data: { ...cur.data, output: r.path, outputAt: Date.now() } })
  return null
}

async function runSmartCut(node: GraphNode, opts: GenOptions) {
  const manual = node.data.smartCutManual === true
  const modeKey = String(node.params.cutMode || 'default')
  if (!manual && modeKey !== 'default') throw Error('此模式由 Agent 编排执行，请先读取 smart-cut-task；写好时间线后设置 smartCutManual=true 再导出')
  const settings = { modeKey, prompt: String(node.params.prompt || ''), aspectRatio: String(node.params.aspectRatio || '16:9'), resolution: String(node.params.resolution || '720P'), duration: Number(node.params.duration ?? 30) }
  const ups = nodeInputs(node.id)
  const inputs = ups.flatMap(u => {
    const video = videoFrom(u)
    const audio = manual ? u.files.find(f=>fileKind(f)==='audio') : undefined
    if (!video && !audio) {if(manual)return [];throw Error('请连接已生成或上传完成的视频或音频素材：' + u.node.name)}
    return [{nodeId:u.node.id,name:video?.name||u.node.name,path:video?.path||audio!}]
  })
  if (!manual) validateSmartCut(settings, inputs.map(s => ({nodeId:s.nodeId,kind:'video',slotKey:'video'})))
  if (!manual && !config.llmReady) throw Error('智能剪辑需要配置视觉模型')
  const dir = paths.out(node.filmId)
  await mkdir(dir,{recursive:true})
  const format = manual ? String(node.params.cutExportFormat || 'MP4') : 'MP4'
  if (!['MP4','WEBM'].includes(format)) throw Error('导出格式无效')
  const output = resolve(dir,'smart-cut-'+node.id+'-'+randomUUID()+'.'+format.toLowerCase())
  const a = artifacts.create({filmId:node.filmId,nodeId:node.id,kind:'video',model:manual?'ffmpeg':config.llm.model,prompt:settings.prompt,params:{...settings,smartCut:true,manual},userId:opts.userId??null})
  artifacts.patch(a.id,{status:'running'})
  const ctl = new AbortController()
  breakdownAborts.set(node.id,ctl)
  const off = opts.signal ? onAbort(opts.signal,()=>ctl.abort(opts.signal!.reason)) : null
  const onNote = (message:string) => note(opts,message)
  let previousData: GraphNode['data'] | undefined
  try {
    const plan = manual ? null : await planSmartCut({sources:inputs,prompt:settings.prompt,duration:settings.duration,workDir:dir,signal:ctl.signal,onNote})
    const manualSources: TimelineSource[] = []
    if (manual) for (const source of inputs) {
      const metadata = await probeMedia(source.path,ctl.signal)
      manualSources.push({...source,...metadata,kind:metadata.width?'video':'audio'})
    }
    const info = manual
      ? await renderEditorTimeline({sources:manualSources,timeline:node.data.clipTimelineData,...settings,format,output,workDir:dir,signal:ctl.signal,onNote})
      : await renderSmartCut({...plan!,...settings,output,workDir:dir,signal:ctl.signal,onNote})
    ctl.signal.throwIfAborted()
    const path = relative(config.dataDir,output)
    await archive(path)
    const cur = nodes.get(node.id)
    if (!cur) throw Error('智能剪辑节点已被删除')
    if (Number(cur.data.smartCutRevision || 0) !== Number(node.data.smartCutRevision || 0)) throw Error('导出期间时间线被其他窗口修改，请重新导出')
    ctl.signal.throwIfAborted()
    previousData = cur.data
    let startTime = 0
    // AI 排出来的片段直接写成剪辑台的形状（一条视频轨首尾相接），打开剪辑台就能接着改
    const timeline = {...(manual ? (info as Awaited<ReturnType<typeof renderEditorTimeline>>).timeline : normalizeTimelineShape({clips:plan!.segments.map(segment => {
      const clip = {...segment,id:randomUUID(),type:'video',zIndex:0,startTime,speed:1,decibel:0,sourceDuration:plan!.sources.find(s=>s.nodeId===segment.sourceNodeId)!.duration}
      startTime += segment.duration
      return clip
    })},{composition:compositionSize(settings.aspectRatio)})),sourceNodeIds:inputs.map(source=>source.nodeId)}
    const clips = timeline.clips
    nodes.update(node.id,{data:{...cur.data,output:path,outputAt:Date.now(),natRatio:info.width/info.height,clipTimelineData:timeline,smartCutRevision:Number(cur.data.smartCutRevision||0)+1,smartCutManual:false}})
    artifacts.patch(a.id,{status:'completed',path,points:plan?.points??0,error:null})
    const saved = artifacts.get(a.id)!
    settle(saved)
    onNote('智能剪辑完成：'+clips.length+' 个片段，'+info.duration.toFixed(1)+' 秒')
    /* 手动时间线导出（剪辑台导出、助手合片、改完时间线再导出）都把成片落到下游那张成片视频卡上，见 landFilmCard。
       落不上不算导出失败：片子已经在智能剪辑卡上了，只是少一张卡，说一声 */
    if (manual) {
      try {
        const {landFilmCard} = await import('./edit.ts')
        const film = await landFilmCard(nodes.get(node.id)!, output, {durationSeconds:info.duration,width:info.width,height:info.height}, opts.userId ?? null)
        onNote((film.created ? '成片已放到新卡「' : '成片已更新到「') + film.name + '」')
      } catch (error) {
        onNote('成片卡没落上：' + (error instanceof Error ? error.message : String(error)) + '；片子在智能剪辑卡上')
      }
    }
    return saved
  } catch(error) {
    const current = nodes.get(node.id)
    if (previousData && current?.data.output === relative(config.dataDir,output)) nodes.update(node.id,{data:previousData})
    const charged = artifacts.get(a.id)
    if (charged?.settled) refund(charged)
    artifacts.patch(a.id,{status:'failed',points:0,error:error instanceof Error?error.message:String(error)})
    await rm(output,{force:true})
    throw error
  } finally {off?.();breakdownAborts.delete(node.id)}
}

// ---------------------------------------------------------------- 逐帧拉片节点

/**
 * 正在跑的拉片，按节点 id 存着它的取消开关。
 *
 * 取消不是**只把前端的 loading 关掉**（那样服务端照跑、产物照落、钱照花）——
 * 这个 controller 一路传进每一发 ffmpeg 的 `execFile` 和中转那一发 fetch，
 * abort 是真把子进程杀掉、真把请求断掉。
 *
 * 只对**没花钱**的那一半有意义，这也是它值得做的原因：切割那一半是本机 CPU，
 * 停了就是省下时间；模型那一发一旦发出去，取消不取消 token 都烧了，账照记。
 */
const breakdownAborts = new Map<string, AbortController>()

/** 取消一次拉片。返回有没有真的在跑 —— 没在跑就别对用户说「已取消」 */
export function cancelBreakdown(nodeId: string): boolean {
  const c = breakdownAborts.get(nodeId)
  if (!c) return false
  c.abort(new Error('用户取消了这次处理'))
  return true
}

/** 这个上游能不能给出一段视频（不是一张图）。走的是文件名后缀（`media.ts`），和前端 `isVidPath` 同一套 */
function videoFrom(u: Upstream): { path: string; name: string } | null {
  const name = u.node.name || NODE_SPECS[u.node.type].label
  if (u.node.type === 'video-clip') {
    const p = u.node.data.output
    return typeof p === 'string' && VIDEO_EXT.test(p) ? { path: resolve(config.dataDir, p), name } : null
  }
  const f = u.files.find((p) => VIDEO_EXT.test(p))
  return f ? { path: f, name } : null
}

/**
 * 拉一次片。
 *
 * 跟另外两条花钱的路（`runImage` / `runVideo`）不一样的地方，全在「钱在哪一步花的」上：
 * 那两条是**下单之前**就知道要花多少（网关报价），这条是**跑完**才知道
 * （token 用量事前只能估）。所以产物行先落一条空的占位，跑完再把真实点数补进去 ——
 * 中途进程没了的话留下的是一条 `failed` 且 `points: 0` 的行，
 * 那句「没有下单也没有扣点」对这条路来说是真话（`unstickRuns`）。
 */
async function runBreakdown(node: GraphNode, ups: Upstream[], opts: GenOptions) {
  const src = ups.flatMap((u) => videoFrom(u) ?? []).at(0)
  if (!src) throw new Error('左边那个口上没有连着视频。连一段过来，或者点卡片右上角的 ⇄ 换一段')
  if (!existsSync(src.path)) throw new Error(`${src.name} 指着的视频文件不在了：${src.path}`)

  const dims = {
    storyboard: node.params.storyboard === true,
    cameraMoves: node.params.cameraMoves === true,
    musicRef: node.params.musicRef === true,
  }
  const on = [
    dims.storyboard ? '分镜' : '',
    dims.cameraMoves ? '动态' : '',
    dims.musicRef ? '音乐' : '',
  ].filter(Boolean)
  if (!on.length) throw new Error('三个拆解维度一个都没勾，拆出来会是空的')

  /**
   * 账先开一条。**这一条是这次拉片唯一花钱的地方** ——
   * 切出来的帧和片段各有一条 0 点的产物行（`breakdownLand.ts` 的 `zeroArtifact`），
   * 那些是为了让画布看得见文件，不是账。
   */
  const a = artifacts.create({
    filmId: node.filmId,
    nodeId: node.id,
    kind: 'breakdown',
    model: config.llmReady ? config.llm.model : 'ffmpeg',
    prompt: `逐帧拉片：${on.join('、')}`,
    params: { dims, source: relative(config.dataDir, src.path), sourceName: src.name,
      ...toolStamp(opts.tool) },
    userId: opts.userId ?? null,
  })
  artifacts.patch(a.id, { status: 'running' })

  const ctl = new AbortController()
  breakdownAborts.set(node.id, ctl)
  // 上层传下来的取消（整图跑那一路）也要能停住这一发
  const off = opts.signal ? onAbort(opts.signal, () => ctl.abort(opts.signal!.reason)) : null
  try {
    const r = await runBreakdownPipeline({
      filmId: node.filmId,
      source: src.path,
      sourceName: src.name,
      dims,
      signal: ctl.signal,
      onNote: (m) => note(opts, m),
    })

    // 落库整件事包在一个事务里：半张画布比一张空画布难收拾得多。
    // `node:sqlite` 没有 better-sqlite3 那个 `db.transaction()` 包装，写法跟 `applyOps` 一致
    db.exec('BEGIN')
    let landed
    try {
      landed = landBreakdown(node, r, opts.userId ?? null)
      db.exec('COMMIT')
    } catch (err) {
      db.exec('ROLLBACK')
      throw err
    }
    note(
      opts,
      `拉片完成：${landed.nodes} 个产物、${landed.groups} 个分组` +
        (r.named ? `，名字由 ${r.model} 起` : '，名字是客观值（没配文本模型中转）'),
    )

    /**
     * 切出来的文件归档。
     *
     * 这一层原来**整个没有归档**（2026-08-26 对账查出来的：`breakdown/` 170 MB
     * 全在本地、云上一份没有），`domain/edit.ts` 的 `archiveLanded` 是同一件事的另一半。
     * 「反正 ffmpeg 能重切」不成立：重切的前提是**源视频还在**，
     * 而源视频是花过钱的产物 —— 恰恰是最该只留一份在云上的那类东西。
     *
     * 放在事务外、`settle` 之前：等它传完任务才算真完成。拉片本来就是分钟级的活，
     * 多等这几十秒的比例不高，换的是「画布上有卡 = 云上有文件」这句话永远成立。
     */
    for (const p of [...r.frames, ...r.clips, ...r.audios]) await archive(p.path)

    /* 烧 token 那条也过一遍定价 —— 它不经过 persist()，漏在这儿的话
       「逐帧拉片」那颗配了价不生效，而后台看着配上了 */
    artifacts.patch(a.id, { status: 'completed', points: toolCharged(a, r.points), error: null })
    const saved = artifacts.get(a.id)!
    settle(saved)
    return saved
  } catch (err) {
    const aborted = ctl.signal.aborted
    const message = aborted
      ? '这次拉片被取消了。ffmpeg 已经停下，切了一半的文件留在盘上没有落到画布'
      : err instanceof Error
        ? err.message
        : String(err)
    /**
     * 失败也可能是**花过钱的**：模型那一发烧了 token 之后解析失败就是这种
     * （`llm.ts` 的 `LlmError.spent`）。那一条走的是 `runBreakdown` 内部的 note，
     * 走到这儿来的都是没拿到结果的路，`points` 记 0 —— 不能对没交付的东西收钱。
     */
    artifacts.patch(a.id, { status: 'failed', points: 0, error: message })
    throw new Error(message)
  } finally {
    off?.()
    breakdownAborts.delete(node.id)
  }
}

/**
 * 「这一发算谁的资产」。
 *
 * 资产按「项目 + 项目主人」存，所以脚本节点建的资产和
 * `applyStoryboard` 解析名字必须用同一个 film scope，不然会出现
 * 「刚建的资产自己查不到、整张分镜被拒收」。口径照 `server.ts` 的 `scopeOf`：
 * 代管者打开成员的片也只能看成员在这部片里的资产；无主老片才兼容所有者旧数据。
 */
function scopeFor(filmId: string): Scope {
  const film = films.get(filmId)
  if (film?.ownerSub) {
    return { sub: film.ownerSub, orphans: users.get(film.ownerSub)?.role === 'owner', filmId }
  }
  const owner = users.owner()?.sub
  return { ...(owner ? { sub: owner } : {}), orphans: true, filmId }
}

/**
 * 跑 script-v2 第一阶段：剧本原文 → 标题、风格、关键元素 + 结构化分镜行。
 * 最终提示词和画布生成节点都不在这一阶段产生。
 *
 * 钱的性格和拉片一样（跑完才知道花了多少，所以先落一条空占位再补点数），
 * 但**失败的处置不一样**：拉片模型那一半塌了还有 ffmpeg 切出来的骨架可交付，
 * 这一条全部产出都在模型那一发里，塌了就是零交付 —— 一律 `points: 0`。
 * 口径没变，还是「不能对没交付的东西收钱」。
 */
async function runScript(node: GraphNode, opts: GenOptions) {
  /*
   * 2026-09-24 起这张卡是「脚本 NEW」：**镜头和资产存在卡上**（scriptCard.ts），
   * 不再整张覆盖片子的分镜表 —— 所以原来那道「会覆盖现有 N 镜」的闸没有对象了，一起拿掉。
   * 同一张卡重新生成会覆盖它自己的镜头和提示词，那句确认在前端（scriptv2.ts 的 scv2Run）。
   *
   * `text` 也认：早期从文本节点改过来的卡正文存在 params.text。
   * 故事的来源依次是：卡上正文 → 上游文字 → 生成器卡那个框（那个框的占位就是让人写剧情 ——
   * 框里写的就是故事本身）。
   */
  const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
  const own = str(node.params.content) || str(node.params.text)
  const ins = nodeInputs(node.id)
  const upstream = ins.map((u) => u.text).filter(Boolean).join('\n\n')
  /*
   * 入边的图：有画面的才算（nodeId + url 都在），
   * 按连线先后编成 src_img_1…，模型回来的 sourceImageRef 落成资产的 linkedNodeId（landScriptCard）。
   * 资产图本来就连着这张卡，所以重新生成时它们也在里面 —— 模型照图认回原来那个资产。
   */
  const seenImg = new Set<string>()
  const sourceImages = ins.filter((u) => u.file && nodeKind(u.node) === 'image' && !seenImg.has(u.node.id) && seenImg.add(u.node.id))
    .map((u, i) => ({ refId: `src_img_${i + 1}`, nodeId: u.node.id, name: u.node.name || NODE_SPECS[u.node.type].label, file: u.file! }))
  const asked = str(node.params.prompt)
  const script = own || upstream || asked
  if (!script.trim()) throw new Error('描述剧情片段、故事，或者连一段剧本文字进来，再生成分镜脚本')
  const recognizeAssetsOnly = node.params.recognizeAssetsOnly === true
  // 框里的字已经当成故事用了，就不再当「补充要求」重复送一遍
  const requirements = str(node.params.requirements) || (script === asked ? '' : asked)

  // 让模型沿用这张卡已有的角色名：重新生成时同名资产接得上原来那张出图卡
  const known = allAssets(cardAssets(node)).map((a) => ({
    kind: a.role === 'scene' ? 'location' : a.role, name: a.name, description: a.description,
  }))

  // 账先开一条。这一发是这次运行唯一花钱的地方 —— 它没有文件，只有 token
  const a = artifacts.create({
    filmId: node.filmId,
    nodeId: node.id,
    kind: 'script',
    model: opts.textModel || config.llm.model,
    prompt: `拆脚本：${script.slice(0, 60)}`,
    params: { chars: script.length, recognizeAssetsOnly, ...toolStamp(opts.tool) },
    userId: opts.userId ?? null,
  })
  artifacts.patch(a.id, { status: 'running' })

  try {
    const r = await runScriptPipeline({
      script,
      known,
      signal: opts.signal,
      onNote: (m) => note(opts, m),
      model: opts.textModel,
      groupName: opts.textGroupName,
      recognizeAssetsOnly,
      requirements,
      sourceImages,
    })

    const landed = landScriptCard(node, r, script, {
      keepRows: recognizeAssetsOnly,
      refNodes: new Map(sourceImages.map((x) => [x.refId, x.nodeId])),
    })
    note(
      opts,
      recognizeAssetsOnly
        ? `元素识别完成：${landed.assets} 个元素（未改镜头）`
        : `脚本生成完成：${landed.rows} 个镜头、${landed.assets} 个资产；下一步在「打开脚本节点」里确认镜头、准备资产、合成提示词`,
    )

    /* 同拉片：这条也不经过 persist()，定价得自己过一遍 */
    artifacts.patch(a.id, { status: 'completed', points: toolCharged(a, r.points), error: null })
    const saved = artifacts.get(a.id)!
    settle(saved)
    return saved
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    // 零交付一律不收钱。模型烧过 token 的那种也一样 —— 画布上一个字都没多，
    // 那笔 token 是我们自己吃掉的（`pipeline/script.ts` 文件头写了为什么这条路没有半成品可兜）
    artifacts.patch(a.id, { status: 'failed', points: 0, error: message })
    throw new Error(message)
  }
}

/**
 * 文本节点：一句「要求」+ 上游的文字和画面 → 一段文字，写回卡上的正文。
 *
 * 2026-08-23 建。为什么这张卡今天才能跑、以及为什么「要求」和「正文」是两格，
 * 都记在 `nodeTypes.ts` 的 text 定义和 `pipeline/text.ts` 文件头。
 */
async function runText(node: GraphNode, opts: GenOptions) {
  const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
  const instruction = str(node.params.prompt)
  if (!instruction) {
    throw new NothingToRun(
      '这张文本卡的「要求」是空的 —— 没有要求它就只是一张便签，不用跑。'
      + '想让它生成文字，在卡的参数里填上要求（比如「把上游这张图反推成一句出图提示词」）',
    )
  }

  // `nodeInputs` 只解析、不跑任何东西，所以到这儿一分钱没花
  const ups = nodeInputs(node.id)

  /**
   * 上游有画面节点、但画面还没出 —— **拦下来，不替他跑**。
   *
   * 这是 `dispatch` 里跳过 `ensureUpstream` 那条决定的另一半。静默降级成纯文生文更坏：
   * 用户连了一张图、按了按钮、拿回一段没看图写出来的字，而卡上没有任何地方说
   * 「那张图我没看」—— 他只会觉得这个模型眼神不好，然后反复重跑。
   */
  const blind = ups.filter((u) => nodeKind(u.node) && !u.file)
  if (blind.length) {
    const names = blind.map((u) => `「${u.node.name || NODE_SPECS[u.node.type].label}」`).join('、')
    throw new Error(
      `${names} 还没有画面，这张卡看不到它。先把它跑出来再跑这张 —— `
      + '不自动替你跑是因为出图比这张卡贵两个数量级，那笔钱该由你自己按下去',
    )
  }

  const pictures = ups
    .filter((u) => u.file && (nodeKind(u.node) === 'image' || nodeKind(u.node) === 'video'))
    .map((u) => ({ name: u.node.name || NODE_SPECS[u.node.type].label, file: u.file! }))
  const upstreamTexts = texts(ups)

  // 账先开一条。这一发没有文件，只有 token
  const a = artifacts.create({
    filmId: node.filmId,
    nodeId: node.id,
    kind: 'text',
    model: opts.textModel || config.llm.model,
    prompt: instruction.slice(0, 200),
    params: { pictures: pictures.length, upstreamTexts: upstreamTexts.length },
    userId: opts.userId ?? null,
  })
  artifacts.patch(a.id, { status: 'running' })

  try {
    const r = await runTextPipeline({
      instruction,
      upstreamTexts,
      pictures,
      signal: opts.signal,
      onNote: (m) => note(opts, m),
      model: opts.textModel,
      groupName: opts.textGroupName,
    })

    /*
     * 产出写回**正文**那一格，「要求」原样留着 —— 所以这张卡可以反复重跑，
     * 每一次都拿同一句要求去跑，不会越跑越离题（`nodeTypes.ts` 里写了合成一格会怎么坏）。
     * 读回来再写是因为跑这一发的几十秒里，用户可能改过卡上别的格。
     */
    const cur = nodes.get(node.id)
    if (cur) nodes.update(node.id, { params: { ...cur.params, text: r.text } })

    note(opts, `写完了：${r.text.length} 字${r.frames ? `（看了 ${r.frames} 帧）` : ''}`)
    artifacts.patch(a.id, { status: 'completed', points: r.points, error: null })
    const saved = artifacts.get(a.id)!
    settle(saved)
    return saved
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    // 零交付不收钱，口径和 runScript 一致
    artifacts.patch(a.id, { status: 'failed', points: 0, error: message })
    throw new Error(message)
  }
}

/** `AbortSignal` 上挂一次性监听，返回摘掉它的函数 —— 不摘的话长跑的 signal 会越挂越多 */
function onAbort(signal: AbortSignal, fn: () => void): () => void {
  if (signal.aborted) {
    fn()
    return () => {}
  }
  signal.addEventListener('abort', fn, { once: true })
  return () => signal.removeEventListener('abort', fn)
}

/**
 * 素材节点上传的是不是一段视频 —— 是的话返回那条相对路径。
 *
 * 上传那一步已经按魔数认过一次了，但认的是「是不是图或片」；到这一层要分辨的是
 * 「是图还是片」，那就只能看路径后缀 —— 和拉片那边的 `videoFrom`、
 * `modes.ts` 数入边用的是同一份判断（`media.ts` 的 `fileKind`）。
 */
function uploadedVideo(n: GraphNode): string | null {
  if (n.type !== 'upload') return null
  const p = typeof n.params.path === 'string' ? n.params.path : null
  return p && fileKind(p) === 'video' ? p : null
}

// ---------------------------------------------------------------- 整张图

export interface ChainResult {
  ran: NodeRunResult[]
  points: number
  failed: number
}

/**
 * 跑整张图：按拓扑**层**，上游整层跑完下游才开始，**同一层之内并发**。
 *
 * 边在创建时就挡掉了成环（`wouldCycle`），所以这里可以放心当有向无环图走。
 * 已经有产物的节点默认跳过 —— 整图跑一次是几十块钱的事，
 * 「重跑」必须是明确要求，不能是点错一次按钮的后果。
 *
 * **并发是 2026-08-18 补的**，在这之前这里是一层 `for` 一个 `await`，
 * 严格一张接一张。用户报的原话是「剧本已经有了，素材卡也准备好了，提示词也写好了，
 * 它不会发起并发任务，好像都是在做串行任务，这样是否科学，是否很慢」。答案是不科学：
 * 12 镜的片子在这条路上是 24 个节点（静帧 12 + 视频 12）串着跑，
 * 静帧一张 45 秒、视频一条两三分钟 —— 40 分钟起。
 * 而**分镜表那条路早就是并发的**（`pipeline/generate.ts` 的 `generateStills` 池 4、
 * `generateMotions` 池 3，那里写着「12 镜串行要 9 分钟，必须并发」），
 * 也就是说同一件事，走分镜表 9 分钟、走画布 40 分钟。这种「两条路对同一件事给出不同答案」
 * 是这个工程里反复出现的那类 bug，这次连根改掉。
 *
 * 为什么按层而不是整张图一把撒出去：下游要吃上游的产物。
 * 同一层的节点之间没有边（这就是层的定义），所以并发是安全的；
 * `ensureUpstream` 那条补货路径也因此在层内无事可做。
 *
 * 池子 3 不是 4：这条路上跑的多半是视频（贵），和 `generateMotions` 取同一个数。
 * 一层里既有图又有片时也照 3 走 —— 宁可慢一点，别让中转整条 429。
 */
const CHAIN_POOL = 3

export async function runChain(
  filmId: string,
  opts: GenOptions & { force?: boolean; only?: string[]; canvasId?: string } = {},
): Promise<ChainResult> {
  if (!films.get(filmId)) throw new Error(`影片 ${filmId} 不存在`)
  if (runningFilms.has(filmId)) {
    throw new AlreadyRunning('这部片正在跑整张图，等它跑完 —— 重复下单会重复扣费')
  }
  runningFilms.add(filmId)
  try {
    /*
     * `canvasId` 把这一趟关在一张画布里。**这是花钱的边界，不是显示的边界** ——
     * 多画布之后不限定的话，「跑完这张图的空节点」会连用户另开的那张废案一起跑掉，
     * 而他正看着的画布上一张卡都没多。整图跑一次是几十块钱的事，不能跑到他没看着的纸上去。
     * 锁仍然是整部片一把（runningFilms）：两张画布同时跑，产物和扣费会绞在一起。
     */
    const list = nodes.list(filmId, opts.canvasId)
    const levels = topoLevels(list, edges.list(filmId, opts.canvasId))
    const ran: NodeRunResult[] = []
    let points = 0
    let failed = 0

    for (const level of levels) {
      /*
       * 跳过判断留在层内、跑之前算，**不预先算一张待跑清单**：
       * 上一层刚跑出来的产物会改变这一层「有没有产物」的答案（比如视频节点
       * 是不是已经拿到了首帧），提前算等于拿旧状态决定花不花钱。
       */
      const todo = level.filter((n) => {
        if (opts.only?.length && !opts.only.includes(n.id)) return false
        if (!NODE_SPECS[n.type].runnable) return false
        if (!opts.force && n.type !== 'video-clip' && outputFile(n)) {
          note(opts, `${n.name || NODE_SPECS[n.type].label}：已有产物，跳过`)
          return false
        }
        return true
      })
      if (!todo.length) continue
      if (todo.length > 1) note(opts, `这一层 ${todo.length} 个节点，并发 ${CHAIN_POOL} 一起跑`)

      let cursor = 0
      const worker = async () => {
        for (;;) {
          const i = cursor++
          if (i >= todo.length) return
          const n = todo[i]!
          /*
           * 用户自己正在卡上点运行的时候，这里会撞上 `AlreadyRunning`（runNode 抛的）。
           * **不能让它冒到整图那一层去** —— 那会把整张图剩下的全废掉，
           * 而那一发其实正常跑着。当成「这个节点这一轮跳过」记下来就好。
           */
          try {
            const r = await runNode(n.id, opts)
            ran.push(r)
            points += r.points ?? 0
            if (r.status === 'failed') failed++
          } catch (err) {
            const message = err instanceof Error ? err.message : String(err)
            ran.push({ nodeId: n.id, status: 'skipped', artifactId: null, points: null, message, notes: [] })
            note(opts, `${n.name || NODE_SPECS[n.type].label}：${message}`)
          }
        }
      }
      await Promise.all(Array.from({ length: Math.min(CHAIN_POOL, todo.length) }, worker))
    }
    return { ran, points: Math.round(points * 100) / 100, failed }
  } finally {
    runningFilms.delete(filmId)
  }
}

/**
 * 拓扑**分层**（Kahn，一次剥一整层）。第 0 层是没有入边的那些，第 1 层是只依赖第 0 层的……
 * 同一层内两两之间必定没有边，所以层内可以并发跑（见 `runChain`）。
 *
 * 有环时把剩下的**当作最后一层**接在后面而不是抛错 —— 连边那关已经挡过环了，
 * 这里再挡一次只会让一张历史遗留的坏图彻底跑不了。那一层内部可能真有依赖，
 * 但它本来就是坏图，串行也一样解不开。
 */
function topoLevels(list: GraphNode[], raw: GraphEdge[]): GraphNode[][] {
  const indeg = new Map(list.map((n) => [n.id, 0]))
  const next = new Map<string, string[]>()
  // 组 → 卡 这条边的真实依赖是「组里每一张 → 卡」（nodeInputs 就是这么喂的），排层也得这么排
  const byIdAll = new Map(list.map((n) => [n.id, n]))
  const links = raw.flatMap((e) => {
    const src = byIdAll.get(e.sourceId)
    if (src?.type !== 'group') return [e]
    // 组连回自己的成员不算那张喂自己（nodeInputs 同样排掉），不排的话它自环、永远排不进层
    return expandGroupSources([src], list).filter((m) => m.id !== e.targetId).map((m) => ({ ...e, sourceId: m.id }))
  })
  for (const e of links) {
    if (!indeg.has(e.sourceId) || !indeg.has(e.targetId)) continue
    indeg.set(e.targetId, indeg.get(e.targetId)! + 1)
    next.set(e.sourceId, [...(next.get(e.sourceId) ?? []), e.targetId])
  }
  const byId = new Map(list.map((n) => [n.id, n]))
  const out: GraphNode[][] = []
  const seen = new Set<string>()
  let layer = list.filter((n) => indeg.get(n.id) === 0)
  while (layer.length) {
    for (const n of layer) seen.add(n.id)
    out.push(layer)
    const nextLayer: GraphNode[] = []
    for (const n of layer) {
      for (const id of next.get(n.id) ?? []) {
        indeg.set(id, indeg.get(id)! - 1)
        if (indeg.get(id) === 0 && !seen.has(id)) nextLayer.push(byId.get(id)!)
      }
    }
    layer = nextLayer
  }
  const rest = list.filter((n) => !seen.has(n.id))
  if (rest.length) out.push(rest)
  return out
}

/**
 * 把一批 id 里的**分组 id 展开成组内子节点**，对上组工具条上那颗「整组执行」。
 *
 * 语义跟 `POST /api/films/:id/run` 的 `only` 对齐，也跟 `skill.md` 教用户 AI 的那条对齐。
 * 2026-08-26 从 `agent.ts` 抠到这儿，因为 CLI 的 `pop node run` 也要它 ——
 * 在那之前 CLI 只能一次一张、不认组 id，而用户在画布上说的「把这一组重跑」指的就是那个框。
 *
 * 两处跟服务端不一样，都是「点名跑这几张」这个语境自己的性质，不是漏对齐：
 *
 * 1. **不 runnable 的子节点当场剔掉**（服务端只剔分组自己）。
 *    `runChain` 是按层跑的，混进去一个便签只是多一条 skipped 记录；
 *    而调用方那头有张数上限，一个便签就占掉一格真能跑的卡。
 * 2. **展开出来的、已经有画面的那几张默认不跑**，跟 `runChain` 不带 `force` 时同一条判断。
 *    理由是 CLAUDE.md 那条：「重跑必须是明确要求」。分界线画在**点没点名**上 ——
 *    传一个组 id 是「把这组里空的补上」，传具体 nodeId 是「就跑这张」，
 *    后者本身就是那个明确要求（失败重跑正是走它）。
 */
export function expandRunTargets(
  filmId: string,
  rawIds: string[],
): { ids: string[]; groups: string[]; hadOutput: string[]; notRunnable: number } {
  /*
   * 按 id 直接认节点，**不按默认画布认**。原来是 ensureGraph(filmId) 一张图 —— 那只是这部片的第一张画布，
   * 卡在第二张画布上就报「不在这部片里」（10-17 一条会话 7 次，跑卡全被退回）。分组展开时再取那组所在画布的图
   */
  const canvasNodes = new Map<string, GraphNode[]>()
  const nodesOn = (canvasId: string | null | undefined): GraphNode[] => {
    const key = canvasId ?? ''
    if (!canvasNodes.has(key)) canvasNodes.set(key, ensureGraph(filmId, canvasId ?? null).nodes)
    return canvasNodes.get(key)!
  }
  const spec = (type: string) => (isNodeType(type) ? NODE_SPECS[type] : undefined)
  const ids: string[] = []
  const groups: string[] = []
  const hadOutput: string[] = []
  const seen = new Set<string>()
  let notRunnable = 0
  const push = (id: string) => { if (!seen.has(id)) { seen.add(id); ids.push(id) } }

  for (const id of rawIds) {
    const n = nodes.get(id)
    if (!n || n.filmId !== filmId) throw new Error(`节点 ${id} 不在这部片里`)
    if (n.type !== 'group') { push(id); continue }
    groups.push(n.name || '分组')
    const kids = nodesOn(n.canvasId).filter((m) => m.parentId === n.id)
    if (!kids.length) throw new Error(`「${n.name || '分组'}」这个组里一个节点都没有`)
    for (const m of kids) {
      if (!spec(m.type)?.runnable) { notRunnable++; continue }
      if (outputFile(m)) { hadOutput.push(m.name || spec(m.type)?.label || m.id); continue }
      push(m.id)
    }
  }
  return { ids, groups, hadOutput, notRunnable }
}
