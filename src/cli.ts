#!/usr/bin/env node
import { createHash, randomUUID } from 'node:crypto'
import { startAudioSeparation } from './domain/audio-separation.ts'
import { createVideoDepthDraft, cancelVideoDepth, listVideoDepthJobs, publicDepthJob } from './domain/video-depth.ts'
import { editAudioNode } from './domain/audio-edit.ts'
import { once } from 'node:events'
import { createWriteStream } from 'node:fs'
import { copyFile, mkdir, readFile, readdir, stat } from 'node:fs/promises'
import { extname, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { archive, localFiles, localize, purgeFilmFiles, restore } from './archive.ts'
import { config } from './config.ts'
import type { SourceAvailability } from './gateway/types.ts'
import { sourceModelConfirmed, sourceModelSelectable } from './gateway/availability.ts'
import { agentFiles, artifacts, assets, canvases, certifiedUsers, defaultAudioModel, edges, films, mediaAssets, mediaFolders, modelPrefs, nodes, shots, shotsWithArtifacts, skills, storedFiles, tokens, users } from './db/index.ts'
import { normFilePath as normPath } from './domain/files.ts'
import { detachAssetFromFilm } from './domain/assets.ts'
import { previewPrompts } from './domain/assembler.ts'
import { filmBundle, zipSafe } from './domain/bundle.ts'
import { composeFilmPrompts, editPromptTrack, revertToAssemble } from './domain/compose.ts'
import { headLines, readFilmFile } from './domain/files.ts'
import {
  editCrop, editDesub, editFrame, editSubtitle, editTransition, editSeparateAV, EDIT_LABEL, EDIT_TRANSITIONS, videoOfNode,
  type Cue, type EditLanded, type Transition,
} from './domain/edit.ts'
import { placePortrait, portraitView, visiblePortraits } from './domain/portraits.ts'
import { librarySearch, placeLibrary } from './domain/library.ts'
import { applyOps, ensureGraph, GROUP_SIDES, groupNodesByName, hiddenModelWrite, nodeInType, relayout, syncShotAssetEdges, type GraphOp, type GroupSide } from './domain/graph.ts'
import { normalizeCardWrites } from './domain/card-writes.ts'
import { groupCards, smallGroupHint } from './domain/group-cards.ts'
import { GROUP_LAYOUTS, type GroupLayout } from './domain/groups.ts'
import { NODE_SPECS, NODE_TYPES, OFFICIAL_CAMERA_PRESETS } from './domain/nodeTypes.ts'
import {
  aspectRatioOf, createPlaybookNode, getPlaybook, playbookPrompt, playbookSource, PLAYBOOKS,
  resolvePlaybookModel,
  PORTRAIT_EMOTIONS, PORTRAIT_OPTIONS,
} from './domain/playbooks.ts'
import { refusedVideoModes } from './domain/refusals.ts'
import { readFailure } from './domain/failure.ts'
import {
  expandRunTargets, model3dChainPending, model3dInputs, model3dPipelineView, modelFileOf, outputFile, quoteNode, runChain, runNode, upstreamToRun,
} from './domain/run.ts'
import {
  MAX_FACE_VARIANTS as MODEL3D_MAX_FACE_VARIANTS, MODEL3D_EXPORTS, MODEL3D_PURPOSES, model3dCardQuote, model3dCatalog, model3dChainCredits, model3dChainSteps, OP_LABEL as MODEL3D_OP_LABEL, planModel3d, type Model3dOp,
} from './domain/model3d.ts'
import { MODEL3D_DEFAULT, MODEL3D_MODELS, model3dFaces, model3dOpGuide, model3dPriceLines, model3dSwitches, model3dTables } from './domain/model3d-guide.ts'
import { model3dDeliverable, model3dMakeOps, model3dMakeQuote, type Model3dMakeInput } from './domain/model3d-make.ts'
import { modelSheetFile, sheetCaption } from './domain/model3d-render.ts'
import { ANIMATIONS as MODEL3D_ANIMATIONS, MAX_ANIMATIONS as MODEL3D_MAX_ANIMATIONS, TRIPO_POINTS_PER_CREDIT } from './gateway/tripo-catalog.ts'
import { MAX_UPLOAD, sniffImage } from './pipeline/media.ts'
import { tripoConfigured } from './gateway/tripo.ts'
import { applyCardEdit, cardAssets, cardRows, composeCard, materializeStoryboardCards } from './domain/scriptCard.ts'
import { screenplaySessions, draftPairs as screenplayDraftPairs } from './domain/screenplay.ts'
import { directorRoles } from './domain/director-mode.ts'
import { check } from './domain/skills.ts'
import { blockingErrors, COVER_TYPES, createTextSkill, normalizeTextContent, textContentOf } from './domain/skill-text.ts'
import { applyStoryboard, type StoryboardInput } from './domain/storyboard.ts'
import { SKILL_CATEGORIES, type Asset, type AssetKind, type Film, type GraphNode, type MediaFolder, type Shot, type Skill, type VideoTier } from './domain/types.ts'
import { discover, discoverAudio } from './gateway/client.ts'
import { loadProviderPlugins } from './gateway/load-providers.ts'
import {
  checkModels, imageControls, imageCounts, imageOptions, imagePoints, imageRenderQualities, imageResultCount, priceLabel,
} from './gateway/params.ts'
import { supportsVideoEdit } from './gateway/seedance.ts'
import { recommendVideoModels, RecommendError, recommendCliRequirements } from './domain/video-recommend.ts'
import { automaticModelCooldowns } from './domain/model-cooldown.ts'
import { importLink, previewLink } from './domain/link-import.ts'
import { DEFAULT_BREAKDOWN, linkJobLine, linkJobView, platformLabel, startLinkJob, waitLinkJob } from './domain/link-jobs.ts'
import { splitLinks } from './pipeline/link-source.ts'
import { decorate, audioGenInfo, audioPriceLabel, defaultVoiceId, isHidden, type Scene } from './domain/models.ts'
import { list as storageList, usage as storageUsage, storageStatus, restoreObject, restoreStatus, remove as storageRemove } from './gateway/storage.ts'
import { previewStorageMigration, applyStorageMigration } from './source/storage-migration.ts'
import { SourceError } from './source/errors.ts'
import { assembleFilm } from './pipeline/assemble.ts'
import { copyFilm } from './share.ts'
import { streamZip } from './zip.ts'
import {
  estimate,
  generateMotions,
  generatePortrait,
  generateStills,
  refund,
  resumeUnfinished,
  type PipelineEvent,
} from './pipeline/generate.ts'

/**
 * CLI —— 给人用，也给 Claude Code 用。
 * 所以每个命令都支持 --json：人看表格，Claude 读结构化输出。
 */

// 生成来源插件（POPX_PROVIDERS）：CLI 和服务看到的模型清单要是同一份
await loadProviderPlugins()

const argv = process.argv.slice(2)
/** 只有这几个是「名词 动词」两段式命令，其余命令的第二个位置参数是实参不是子命令 */
const TWO_WORD = new Set(['models', 'asset', 'film', 'storyboard', 'shot', 'node', 'edge', 'canvas', 'user', 'token', 'storage', 'file', 'skill', 'media', 'script', 'script-book', 'director', 'portrait', 'library', 'source'])

/**
 * 所有选项都显式声明并开 strict —— 非严格模式下 `--kind style` 会被当成布尔开关，
 * 而且打错的选项名会被静默忽略。生成是要花钱的，宁可报错也不能猜。
 */
const S = { type: 'string' } as const
const B = { type: 'boolean' } as const

const OPTIONS = {
  preview: B, apply: B, days: S, indices: S,
  // 链接导入参数，与画布上的链接卡保持一致
  trim: S, 'with-audio': B, 'with-text': B, breakdown: B,
  // pop node group … --layout grid|row|col --beside <卡> --side above|below|left|right（同画布 Agent 的 group_nodes）
  layout: S, beside: S, side: S,
  json: B, force: B, dry: B, yes: B, run: B, off: B, shared: B, 'allow-text': B,
  // pop assemble --card [--quick]：在画布上合（智能剪辑卡 + 成片卡；--quick 是硬切成片卡）
  card: B, quick: B,
  // pop film purge --yes-delete <片名>：真删的第二把钥匙。**不能用现成的 --yes**（那是个 boolean）——
  // 永久删除要的正是「你得把片名再打一遍」，一个 --yes 挡不住复制粘贴错行。HTTP 那面是 ?title=
  'yes-delete': S,
  // pop film ls --deleted：列回收站里那些（用户自己删掉、库里留着的），只读
  deleted: B,
  // pop models --all：连后台停用的那几条一起印（默认不印，跟另外两个入口一致）
  all: B,
  // pop compose --revert：退回免费的自动拼接档
  revert: B,
  // pop compose --merge：手编过的那几镜原样留着，只重算没被人动过的
  merge: B,
  // pop compose --agent 莎莎：让哪位助手跑这一发（名字，不是型号）
  agent: S,
  // pop prompt <片> <镜> --set-image / --set-video：手改这一镜的最终提示词
  'set-image': S, 'set-video': S,
  ref: { type: 'string', multiple: true },
  prop: { type: 'string', multiple: true },
  // 画布那一族：--set 是节点参数（可重复），--wire 是「从谁连一条边进来」（可重复）
  set: { type: 'string', multiple: true },
  wire: { type: 'string', multiple: true },
  // pop assemble 的 --node：可重复，顺序就是成片顺序（pop edit-video 也用它点素材）
  node: { type: 'string', multiple: true },
  // pop edit-video --clip：接着改哪张智能剪辑卡
  clip: S,
  type: S, near: S, parent: S, 'from-port': S, 'to-port': S,
  // --canvas：一部片有好几张画布时，这一条命令对着哪一张。不给 = 第一张
  // （`canvases.defaultId`，也就是多画布之前唯一那张），所以老命令一字不改照旧能跑
  canvas: S,
  kind: S, name: S, desc: S, film: S, target: S,
  // cursor 2026-08-26 摘了（游标搬进分镜表 md 的文件头）。这儿是 strict 模式，
  // 不声明就等于 `--cursor` 当场报错 —— 比留着让它静默写进一个没人读的字段好
  title: S, logline: S, style: S, ratio: S, quality: S, resolution: S,
  'image-model': S, 'draft-model': S, 'final-model': S,
  file: S, shots: S, concurrency: S, tier: S, model: S, out: S,
  // pop skill 那一族
  scope: S, blurb: S, scenario: S, needs: S, yields: S, category: S, prompt: S, cover: S,
  from: S, brief: S,
  plot: S, size: S, angle: S, camera: S, action: S, emotion: S, scene: S, lighting: S,
  audio: S, dialogue: S, 'image-prompt': S, 'motion-prompt': S, 'ref-image': S, duration: S,
  add: S,
  // 剪辑那一族（pop edit）。strict 模式下没声明的选项直接报错，别漏
  x: S, y: S, w: S, h: S, to: S, at: S, transition: S,
  'font-size': S, 'margin-bottom': S, outline: S,
  // pop script 那一族：--rows 点名镜头行（行 id 或镜号，逗号分隔），--assemble 走免费的自动拼接档
  rows: S, assemble: B,
  // pop models recommend：--priorities 看重的质量维度（逗号分隔），--limit 回几个候选（--needs / --duration / --ratio 沿用上面那几个）
  priorities: S, limit: S,
  mode:S,images:S,videos:S,audios:S,steps:S,variant:S,seed:S,
  'negative-prompt':S,'web-search':S,watermark:S,'auto-duration':S,'prompt-length':S,'exclude-models':S,
  // pop make3d：--for 场景、--anim 动作（逗号分隔，preset: 前缀可省，none = 只绑骨）、--height 资产高度（米）、--faces 几个面数（逗号分隔 2–4 个，每个一个模型一单）；交付沿用 --to，在哪张空 3D 卡上做沿用 --node
  for: S, anim: S, height: S, faces: S,
} as const

/**
 * 负数得先躲过 parseArgs：`--add -5` 里的 `-5` 会被当成没声明过的短选项，
 * strict 模式下直接抛栈 —— 而 `pop user credit --add <负数>` 是 HELP 里明写着支持的用法。
 * 这里只把「取值型选项后面紧跟的纯数字负数」并成 `--add=-5`；
 * 布尔选项后面的不动，打错的选项名也不动，该报的错照报。
 */
const NEGATIVE = /^-\d+(\.\d+)?$/
const takesValue = (tok: string) =>
  tok.startsWith('--') && !tok.includes('=') &&
  (OPTIONS as Record<string, { type: string }>)[tok.slice(2)]?.type === 'string'

const args = argv.flatMap((tok, i) => {
  if (NEGATIVE.test(tok) && takesValue(argv[i - 1] ?? '')) return [] // 已经并进上一个了
  const next = argv[i + 1]
  return takesValue(tok) && next && NEGATIVE.test(next) ? [`${tok}=${next}`] : [tok]
})

const parsed = (() => {
  try {
    return parseArgs({ args, allowPositionals: true, strict: true, options: OPTIONS })
  } catch (err) {
    // parseArgs 的原文是英文加一整段栈，对着 CLI 用户没意义，只留第一句
    const msg = err instanceof Error ? err.message.split('\n')[0]! : String(err)
    const bad = /Unknown option '(-[^']+)'/.exec(msg)?.[1] ?? ''
    console.error(`✗ ${NEGATIVE.test(bad) ? `${bad} 这样的负数要写成带等号的形式，比如 --add=${bad}` : msg}`)
    console.error('pop 看全部用法。')
    process.exit(1)
  }
})()
const { values: flags, positionals } = parsed
// 从已解析的位置参数识别命令，避免把 models --json / --all 的选项当成子命令。
const [group, sub] = positionals
const command = TWO_WORD.has(group ?? '') ? `${group} ${sub ?? ''}`.trim() : (group ?? '')

const f = flags as Record<string, string | boolean | string[] | undefined>
const str = (k: string) => (typeof f[k] === 'string' ? (f[k] as string) : undefined)
const num = (k: string) => (str(k) !== undefined ? Number(str(k)) : undefined)
const list = (k: string): string[] => {
  const v = f[k]
  return Array.isArray(v) ? v : typeof v === 'string' ? [v] : []
}
const shotNums = (): number[] | undefined =>
  str('shots')
    ?.split(',')
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isFinite(n))

const asJson = Boolean(f.json)
const out = (data: unknown, human: () => void) => {
  if (asJson) console.log(JSON.stringify(data, null, 2))
  else human()
}
const die = (msg: string): never => {
  console.error(`✗ ${msg}`)
  process.exit(1)
}

function needFilm(idOrTitle: string | undefined) {
  if (!idOrTitle) die('缺少影片（id 或标题）')
  const film = films.resolve(idOrTitle!)
  return film ?? die(`找不到影片「${idOrTitle}」。已有：${films.list().map((x) => x.title).join('、') || '（无）'}`)
}

/** CLI 没有登录会话，资产仍必须按目标项目的主人和 filmId 双重收窄。 */
function cliAssetScope(film: Film) {
  const owner = users.owner()?.sub
  if (film.ownerSub) return { sub: film.ownerSub, orphans: film.ownerSub === owner, filmId: film.id }
  return { ...(owner ? { sub: owner } : {}), orphans: true, filmId: film.id }
}

function cliAsset(ref: string | undefined, film: Film): Asset {
  if (!ref) die('缺少资产名或 id')
  const pool = assets.list(undefined, cliAssetScope(film))
  return pool.find((a) => a.id === ref || a.name === ref)
    ?? die(`当前项目找不到资产「${ref}」。先用 pop asset ls --film '${film.title}' 查看`)
}

/**
 * 这条命令对着哪一张画布。**所有碰画布的子命令都先过这一句。**
 *
 * 不给 `--canvas` 就是这部片的第一张（`canvases.defaultId`）——
 * 多画布之前只有那一张，所以老命令一个字不改，行为和以前完全一样。
 *
 * 认 id 也认名字：`--canvas 分镜纸` 比抄一串 uuid 好用，而画布名在一部片里
 * 本来就是人自己起的、他记得住的那个词。撞名了取第一张（`canvases.create`
 * 不拦重名，那是有意的：重名不影响任何一致性，拦下来只会挡住人）。
 */
function needCanvas(filmId: string, key: string | undefined): string {
  if (!key) return canvases.defaultId(filmId)
  const list = canvases.list(filmId)
  const hit = list.find((c) => c.id === key) ?? list.find((c) => c.name === key)
  return hit?.id
    ?? die(`这部片里没有叫「${key}」的画布。已有：${list.map((c) => c.name).join('、')}`)
}

/**
 * 画布上的一个节点。**收 id、id 的前几位，或者卡片上那个名字。**
 *
 * 敢按名字找，是因为名字在一部片里是唯一的（`graph.ts` 的 `uniqueNodeName` 落地保证）——
 * 给了影片就在那部片里找，没给就全库找，那时才可能跨片撞名，撞了就把候选列出来让人挑。
 * id 前缀是给人敲的：画布上的 id 是 uuid，`pop node ls` 里印的也只有前 8 位。
 */
function needNode(key: string | undefined, film?: Film): GraphNode {
  if (!key) die('缺少节点（id、id 的前几位，或者卡片上那个名字）')
  const k = key!
  const pool = film ? nodes.list(film.id) : films.list().flatMap((x) => nodes.list(x.id))
  const hit = pool.find((n) => n.id === k)
  if (hit) return hit
  const named = pool.filter((n) => n.name === k)
  const pre = named.length ? named : pool.filter((n) => n.id.startsWith(k))
  if (pre.length === 1) return pre[0]!
  if (pre.length > 1) {
    const who = pre.map((n) => `${n.id.slice(0, 8)} ${n.name || NODE_SPECS[n.type].label}`).join('、')
    return die(`「${k}」对上了 ${pre.length} 个：${who}${film ? '' : '。带上影片再找（pop node ls <影片>）'}`)
  }
  return die(`找不到节点「${k}」。pop node ls ${film ? film.title : '<影片>'} 看画布上有哪些`)
}

/** 脚本卡：别的类型当场拒，免得把一张图片卡的 data 当 rows 写坏 */
function needScript(key: string | undefined): GraphNode {
  const n = needNode(key)
  if (n.type !== 'script') die(`「${n.name || n.id.slice(0, 8)}」不是脚本卡（是 ${NODE_SPECS[n.type].label}）`)
  return n
}

/** --rows 收行 id 或镜号，逗号分隔；不给 = undefined（调用方当「全部」） */
function pickRows(n: GraphNode): string[] | undefined {
  const raw = str('rows')
  if (!raw) return undefined
  const rows = cardRows(n)
  return raw.split(',').map((t) => t.trim()).filter(Boolean).map((t) => {
    const hit = rows.find((r) => r.id === t) ?? (/^\d+$/.test(t) ? rows.find((r) => r.shotNumber === Number(t)) : undefined)
    return hit?.id ?? die(`脚本卡上没有「${t}」这一行（给行 id 或镜号，pop script show 看）`)
  })
}

/**
 * 一条 Skill。**收 id 或 slug（前面那个斜杠带不带都认）**，跟 HTTP 那条路一样。
 *
 * 只判「找不找得到」不判归属：CLI 是所有者自己那扇门，`skillFor`（画布 Agent 那边）
 * 那套可见性校验对他恒真 —— 抄一份过来只会在他自己的机器上拦他自己。
 */
function needSkill(key: string | undefined): Skill {
  if (!key) die('缺少 Skill（id 或 slug，例 /my-flow）')
  const k = key!.replace(/^\//, '')
  const x = skills.get(k) ?? skills.bySlug(k)
  if (!x) return die(`没有叫 ${k} 的 Skill。pop skill ls 看有哪些`)
  return x
}

/** 图纸里有几个节点。`graph` 是 `GraphOp[]` 原文，数 addNode 就行 */
const skillNodes = (graph: unknown[]): number =>
  graph.filter((o) => !!o && typeof o === 'object' && (o as { op?: string }).op === 'addNode').length

/**
 * `--set 键=值` 收成一份 params 补丁。
 *
 * 值一律当字符串交给 `validateParams`，数字/布尔由它按 schema 现翻译 ——
 * 在这儿猜类型的话，同一个 `--set duration=5` 在 CLI 和 HTTP 两条路上会走成两种东西。
 * `--set quality=` 是**清空**（回落到影片设置），跟画布上把那一格留白是同一件事。
 */
const paramPatch = (): Record<string, unknown> => {
  const out: Record<string, unknown> = {}
  for (const kv of list('set')) {
    const i = kv.indexOf('=')
    if (i <= 0) die(`--set 要写成「键=值」，比如 --set prompt="雨夜的街"。收到的是「${kv}」`)
    out[kv.slice(0, i).trim()] = kv.slice(i + 1)
  }
  return out
}

/** 一张卡印成一行。`pop node ls` 和 `pop node add` 完事之后共用 */
const nodeLine = (n: GraphNode) => {
  const spec = NODE_SPECS[n.type]
  const run = (n.data?.run as { status?: string; message?: string } | undefined)
  const tail = [
    outputFile(n) ? '有画面' : '',
    run && run.status && run.status !== 'done' ? `运行:${run.status}` : '',
  ].filter(Boolean).join(' ')
  return `  ${n.id.slice(0, 8)}  ${spec.label.padEnd(4)} ${(n.name || '（没名字）').padEnd(16)}` +
    ` (${Math.round(n.x)},${Math.round(n.y)})${tail ? '  ' + tail : ''}`
}

/** 3D 卡那一行读数：格式 · 面数 · 尺寸 · 骨骼 · 动作。没有的格子不印（拖进来的模型可能一个读数都没有） */
const model3dLine = (n: GraphNode) => {
  const d = n.data ?? {}
  const path = typeof n.params.path === 'string' && n.params.path ? n.params.path : ''
  if (!path) return '模型 还没有（生成卡）'
  const size = Array.isArray(d.size) ? (d.size as number[]).join('×') : ''
  const anims = Array.isArray(d.animations) ? (d.animations as string[]) : []
  // 每段动作带秒数（一张动作卡几段）；交付前按「高度」缩过的标一句
  const clips = Array.isArray(d.clips) ? (d.clips as { name?: unknown; duration?: unknown }[]).filter((c) => c && typeof c.name === 'string') : []
  const scaled = typeof d.scaledTo === 'number' && d.scaledTo > 0 ? d.scaledTo : null
  return '模型 ' + path + '  ' + [
    d.format ? String(d.format).toUpperCase() : '',
    typeof d.op === 'string' ? `出自${MODEL3D_OP_LABEL[d.op as Model3dOp] ?? d.op}` : '',
    typeof d.faces === 'number' ? `${d.faces} 面${Number(d.quads) > 0 ? `（四边面 ${d.quads}）` : ''}` : '',
    size ? `尺寸 ${size}` : '',
    // 高度（包围盒 Y）和朝向（Tripo 出的面朝 +X）：交付时最常问的两件
    Array.isArray(d.size) && Number.isFinite(Number((d.size as unknown[])[1])) ? `高 ${(d.size as number[])[1]}${scaled ? ` 米（按「高度」缩到 ${scaled}）` : ''}` : '',
    /\.glb$/i.test(path) || typeof d.front === 'string' ? `面朝 ${typeof d.front === 'string' && d.front ? d.front : '+x'}` : '',
    // 读数只有 GLB / 二进制 FBX 读得出：OBJ / USDZ / STL 那张的 rigged:false 是落卡时的默认值，不印「没绑骨」
    d.rigged === true ? `绑骨 ${Number(d.joints) || 0} 根${d.rigType ? `（${d.rigType}）` : ''}` : d.rigged === false && typeof d.faces === 'number' ? '没绑骨' : '',
    typeof d.faces !== 'number' && !/\.glb$/i.test(path) ? '（这个格式读不出读数，看上游那张 GLB）' : '',
    clips.length ? `动作 ${clips.map((c) => `${String(c.name)} ${Number(c.duration) || 0}s`).join('、')}` : anims.length ? `动作 ${anims.join('、')}` : '',
  ].filter(Boolean).join(' · ')
}

/** 3D 卡的验收图（白模四视图，model3d-render.ts）：只认 GLB；模型可能只在云上，先拉回本机。渲不出来回 null */
async function model3dSheetPath(n: GraphNode): Promise<string | null> {
  const model = modelFileOf(n)
  if (!model || !/\.glb$/i.test(model)) return null
  await localize(model).catch(() => false)
  return modelSheetFile(model, typeof n.data?.front === 'string' && n.data.front ? n.data.front : '+x').catch(() => null)
}

/** 卡上几段动作的名字（验收图下面那几行的顺序就是它）：data.clips 的名字，没有就 data.animations */
function model3dClipNames(n: GraphNode): string[] {
  const d = (n.data ?? {}) as Record<string, unknown>
  const clips = Array.isArray(d.clips) ? (d.clips as { name?: unknown }[]).map((c) => c?.name).filter((x): x is string => typeof x === 'string') : []
  return clips.length ? clips : Array.isArray(d.animations) ? (d.animations as unknown[]).filter((x): x is string => typeof x === 'string') : []
}

/**
 * 本机一张图落进 data/uploads/<所有者>/<内容哈希>.<扩展名>（跟 POST /api/uploads 同一个落法），画布从 /media/ 取得到。
 * 认图不信扩展名，看文件头；顺手传一份上云（本机只做临时中转）。
 */
async function ingestLocalImage(file: string): Promise<string> {
  const buf = await readFile(file).catch(() => null) ?? die(`读不到 ${file}`)
  if (buf.length > MAX_UPLOAD) die(`${file} 超过 ${MAX_UPLOAD >> 20} MB`)
  const ext = sniffImage(buf) ?? die(`${file} 认不出是图片（只收 png / jpg / webp / gif）`)
  const sub = users.owner()?.sub ?? die('这台机器还没有所有者，先跑一次 pop init')
  const rel = `uploads/${sub}/${createHash('sha256').update(buf).digest('hex').slice(0, 16)}.${ext}`
  await mkdir(resolve(config.dataDir, 'uploads', sub), { recursive: true })
  await copyFile(file, resolve(config.dataDir, rel))
  await archive(rel).catch(() => false)
  return rel
}

/**
 * `--image-model / --draft-model / --final-model` → 影片的三个模型列，顺手校验名字。
 *
 * 校验走的是跟 REST 同一个 `checkModels`（清单从网关实时拉）。以前这里不校验，
 * 打错一个字要等到出图那一刻、下单被网关拒了才知道。
 *
 * **给空串（`--image-model ''`）= 退回跟随后台默认**，不是「清空模型」。
 * 那三列不给就一个字不动。
 */
async function modelFlags() {
  const r = await checkModels({
    imageModel: str('image-model'),
    draftVideoModel: str('draft-model'),
    finalVideoModel: str('final-model'),
  }, { hidden: isHidden })
  if ('error' in r) die(r.error)
  return 'patch' in r ? r.patch : {}
}


const onEvent = (e: PipelineEvent) => {
  if (asJson) return
  if (e.type === 'note') console.log(`  · ${e.message}`)
  else if (e.type === 'queued') console.log(`  → 已下单 ${e.artifact.kind}${e.artifact.tier ? `/${e.artifact.tier}` : ''} v${e.artifact.variant} job=${e.jobId}${e.estimatedPoints ? ` ≈${e.estimatedPoints}点` : ''}`)
  else if (e.type === 'done') console.log(`  ✓ ${e.artifact.path} (${e.artifact.points ?? '?'} 点)`)
  else if (e.type === 'failed') {
    /*
     * 失败这一行跟画布、跟 HTTP 面说同一句话（domain/failure.ts）。
     * 三个入口口径一致那条（CLAUDE.md）：同一条上游报错，在画布上说「上游忙，等一会儿重跑」，
     * 在这儿只印一行原始码，那所有者和用户会得出不一样的结论 —— 而这一行恰恰是
     * 「要不要立刻重跑」的唯一依据。原文照旧印在后面，这儿的读者本来就读得懂。
     */
    const f = readFailure(e.error)
    console.log(`  ✗ ${e.artifact.kind} v${e.artifact.variant} · ${f.head}：${e.error}`)
    console.log(`    ${f.next}`)
  }
}

// ---------------------------------------------------------------- 命令

async function main() {
  switch (command) {
    /**
     * `pop models recommend "<这一镜>" [--needs a,b] [--priorities x,y] [--duration 秒] [--ratio 16:9] [--limit 3]`
     * —— 推荐视频模型（2026-10-14，recommend_video_models）。和 POST /api/models/recommend-video、
     * /mcp 那件是同一份打分（domain/video-recommend.ts）；只在后台开着的模型里挑。所有者天生算认证用户（perm.ts），
     * 所以「仅认证用户」那几条在这儿不排除 —— 同 pop models 那条「通告不拦」的口径。
     */
    case 'models recommend': {
      const d = await discover()
      const csv = (k: string) => str(k)?.split(',').map((x) => x.trim()).filter(Boolean)
      let r
      try {
        r = recommendVideoModels(decorate('video', d.videoModels, { sorted: false }), {
          ...recommendCliRequirements(positionals.slice(2).join(' '), f),
        }, { certified: true, cooldowns: automaticModelCooldowns('video', d.videoModels) })
      } catch (err) {
        if (err instanceof RecommendError) die(err.message)
        throw err
      }
      out(r, () => {
        const rq = r.requested
        console.log(`推荐视频模型（只看参数贴不贴，不是出片质量）：${r.task}`)
        console.log(`  必需：${rq.needs.join('、') || '无'}；看重：${rq.qualityPriorities.join('、') || '无'}`
          + (rq.durationSeconds !== undefined ? `；时长 ${rq.durationSeconds} 秒` : '') + (rq.aspectRatio ? `；画幅 ${rq.aspectRatio}` : ''))
        for (const c of r.candidates as { rank: number; modelName: string; modelKey: string; nickname?: string; controlFitScore: number; capabilities: string[]; reasons: string[] }[]) {
          console.log(`  ${c.rank}. ${c.nickname || c.modelName}（${c.modelKey}）  ${c.controlFitScore} 分`)
          console.log(`     能力：${c.capabilities.join('、')}`)
          for (const why of c.reasons) console.log(`     · ${why}`)
        }
        const ex = r.exclusions as { modelKey: string; reason: string; missingNeeds?: string[] }[]
        if (ex.length) console.log(`  排除 ${ex.length} 个：` + ex.slice(0, 12).map((x) => x.modelKey + (x.missingNeeds ? `（缺 ${x.missingNeeds.join('、')}）` : x.reason === 'requested-value-unsupported' ? '（时长 / 画幅不在可选档）' : '（仅认证用户）')).join('；') + (ex.length > 12 ? ' …' : ''))
        console.log(`  结论：${r.decision.reason}`)
        for (const w of r.warnings) console.log(`  ⚠ ${w}`)
      })
      break
    }
    case 'models': {
      const d = await discover(true)
      // 音频单独拉：老网关没有 /v1/audio，拉不到只少印一段，不拖垮图片 / 视频
      const ad = await discoverAudio(true).catch(() => null)
      /*
       * 后台停用的默认不印 —— 这份和另外两个入口是同一套清单，「藏了就是三处都没有」。
       * `--all` 印出来并标上「已停用」：所有者是那个按的停用键的人，他得能看见自己藏了什么。
       * 昵称起过就印昵称，后面跟一段灰的原名 —— 上游报错写的是原名，两个得能对上号。
       */
      const showAll = Boolean(flags.all)
      const skinned = <T extends { id: string; label?: string }>(scene: Scene, list: T[]) =>
        decorate(scene, list, { withHidden: showAll, withUnavailable: showAll })
      /*
       * 行尾那几个方括号。三处口径一致（画布下拉画胶囊、Agent 报「仅认证用户可用」），
       * 只是终端里画不出胶囊，改成方括号。
       *
       * 「仅认证用户」在 CLI 上**只是通告，不是拦阻** —— 本机 CLI 是所有者本人在用，
       * 而所有者天生算认证（domain/perm.ts 的 isCertified）。印出来是因为
       * 他得看得见自己标了哪几条，否则这份名单只有从后台那一屏才看得到。
       */
      const tag = (m: SourceAvailability & { viaSource?: boolean; hidden: boolean; badge: string; tag: string; certified: boolean }) =>
        [m.hidden ? '已停用' : '', m.certified ? '仅认证用户' : '', m.tag || '',
          m.viaSource && !sourceModelSelectable(m) ? '不可选' : m.viaSource && !sourceModelConfirmed(m) ? '未验证' : '',
          m.badge === '-' ? '不标资质' : m.badge ? `资质「${m.badge}」` : '']
          .filter(Boolean).map((t) => `  【${t}】`).join('')
      // `--json` 那头也要带上「会不会做视频编辑」：它是算出来的、不在网关原始清单里，
      // 而 SKILL.md 教的就是读这一栏挑片段重拍的模型（口径同 /api/models 的 videoEdit）
      const imageModels = skinned('image', d.imageModels), videoModels = skinned('video', d.videoModels), audioModels = ad ? skinned('audio', ad.models) : []
      out({ ...d, imageModels, videoModels: videoModels.map((m) => ({ ...m, videoEdit: !m.viaSource && supportsVideoEdit(m.id) })), audioModels, audioVoices: ad?.voices ?? [], audioModelDefault: ad?.modelDefault ?? null, model3d: model3dCatalog(tripoConfigured()), prefs: modelPrefs.list() }, () => {
        console.log('图片模型：')
        if (!imageModels.length) console.log('  暂无可选择的模型')
        for (const m of imageModels) {
          console.log('  输入限制：' + JSON.stringify(m.limits))
          const chans = d.channels.filter((c) => c.available && c.models.includes(m.id))
          const pts = chans.flatMap((c) => [
            c.modelPoints[m.id], ...Object.values(c.pointsBySpeed ?? {}), ...Object.values(c.hdPointsBySpeed ?? {}),
          ]).filter((n): n is number => typeof n === 'number' && n > 0)
          // 画幅和清晰度跟价格并排印：网页那两个面板早就按模型现算了，CLI 这边一直只有价格。
          // 没有独立参数不等于不能控：Seedream 按官方约定走提示词控制。
          const o = imageOptions(m)
          const cap = o.aspectRatioControl === 'prompt'
            ? `画幅 ${o.aspectRatios.join('/')}（提示词控制）`
            : o.aspectRatioControl === 'parameter'
              ? `画幅 ${o.aspectRatios.join('/') || '按像素约束现算'}（参数控制）`
              : '画幅控制未知（有参考图时跟参考图走）'
          const count = imageResultCount(m)
          const unit = count > 1 ? `点/次（一次 ${count} 张）` : '点/张'
          console.log(`  ${m.id.padEnd(30)} ${m.displayName}  ${pts.length ? `${Math.min(...pts)}~${Math.max(...pts)} ${unit}` : ''}${tag(m)}`)
          console.log(`  ${''.padEnd(30)} 清晰度 ${o.qualities.join('/') || '未知'}  ${cap}`)
          const render = imageRenderQualities(m)
          const counts = imageCounts(m)
          if (render.length || counts.length) {
            console.log(`  ${''.padEnd(30)} ` + [
              render.length ? `画质 ${render.join('/')}` : '',
              counts.length ? `原生组图 ${counts.join('/')} 张` : '',
            ].filter(Boolean).join('  '))
          }
          const controls = imageControls(m, chans.map((c) => c.protocol ?? ''))
          if (controls.length) {
            console.log(`  ${''.padEnd(30)} 专属参数 ${controls.map((p) => {
              const values = p.options?.map((x) => x.value).join('/')
              const range = p.min !== undefined || p.max !== undefined ? `${p.min ?? '…'}~${p.max ?? '…'}` : ''
              const channels = p.channelProtocols.length ? ` @${p.channelProtocols.join('/')}` : ''
              return `${p.key}${values ? `=${values}` : range ? `=${range}` : ''}${channels}`
            }).join('；')}`)
          }
          if (m.nickname) console.log(`  ${''.padEnd(30)} 昵称「${m.nickname}」，网关原名 ${m.label}`)
          if (m.description) console.log(`  ${''.padEnd(30)} ${m.description}`)
        }
        console.log('\n视频模型：')
        if (!videoModels.length) console.log('  暂无可选择的模型')
        for (const m of videoModels) {
          console.log('  输入限制：' + JSON.stringify(m.limits))
          // 「实测拒收」只在真有的时候印：声明了却下不了单的档，不标出来
          // 就等着照清单挑一个必炸的（判据见 domain/refusals.ts）
          const no = [...refusedVideoModes(m.id)]
          const tail = no.length ? `  实测拒收 ${no.join(',')}` : ''
          // 同期声三档，口径和画布 Agent 的 list_models、/api/node-specs 一致：
          // 能开关 = 视频卡上「生成音频」拨得动；原生带声 = 关不掉；没开关 = 模型自己定
          const snd = m.capabilities.generateAudio === true ? '同期声可开关'
            : m.capabilities.nativeAudio === true ? '原生带声（关不掉）'
              : '无同期声开关'
          // 提示词字数两头，口径同 list_models：只在真有的时候印，没有 = 不设限
          const len = [m.minPromptLength ? `不少于 ${m.minPromptLength} 字` : '', m.maxPromptLength ? `不超过 ${m.maxPromptLength} 字` : '']
            .filter(Boolean).join('、')
          // 渠道名：同名两条（seedance 的 渠道C / 官方）只能靠它分，价钱能差三倍
          const ch = (m as { channelLabel?: string }).channelLabel
          const base = m.displayName + (ch && !m.displayName.includes(ch) ? ` · ${ch}` : '')
          console.log(`  ${m.id.padEnd(34)} ${base.padEnd(22)} ${priceLabel(m)}${tag(m)}`)
          console.log(`  ${''.padEnd(34)} 时长 ${m.durations.join('/')}s  模式 ${m.modes.join(',')}  ${snd}${tail}`)
          const advanced = [
            m.capabilities.seed
              ? `随机种子 ${m.seedRange ? `${m.seedRange.min}–${m.seedRange.max}` : '支持'}`
              : '',
            m.capabilities.negativePrompt ? '负面提示词' : '',
            m.capabilities.webSearch ? '联网搜索' : '',
            m.capabilities.autoDuration ? '智能时长' : '',
            // 片段重拍靠它，而它不在 modes 里（官方那头是创建任务时的
            // omni_reference_task_type，默认 auto、模型自己判）。挑模型时没有它就没有判据
            supportsVideoEdit(m.id) ? '视频编辑（片段重拍）' : '',
            // 采样步数（10-14）：只有报了 inferenceSteps 的才印（目前只有自部署的 MiniMax-H3）；改卡用 --set numInferenceSteps=<步数>
            (m.inferenceSteps ?? []).length
              ? `采样步数 ${Math.min(...m.inferenceSteps!)}–${Math.max(...m.inferenceSteps!)}${m.defaults?.numInferenceSteps ? `（默认 ${m.defaults.numInferenceSteps}）` : ''}`
              : '',
          ].filter(Boolean)
          if (advanced.length) console.log(`  ${''.padEnd(34)} 高级能力 ${advanced.join(' / ')}`)
          /*
           * 参考素材那一行。原来 CLI 一个字都不印，而 SKILL.md 里写着「`pop models` 的
           * maxReferenceVideos」—— 只有 `--json` 那一头兑现得了，人眼那一头一直是空的。
           * 2026-09-04 补上，顺带把**时长窗**一起印：条数和时长是两件事，
           * 而时长现在按模型不一样（Seedance 2.5 是 2–30/30，其余多数 2–15/15）。
           */
          const rm = m.limits
          console.log(`  ${''.padEnd(34)} 参考素材 图 ${m.maxReferenceImages ?? '未公布'} / 视频 ${m.maxReferenceVideos ?? '未公布'} / 音频 ${m.maxReferenceAudios ?? '未公布'} 条`)
          if (rm?.timedMax != null) console.log(`  ${''.padEnd(34)} 参考视频 ${rm.timedMin}–${rm.timedMax}s、合计 ${rm.timedTotal}s`)
          if (rm?.audioDurationMax != null) console.log(`  ${''.padEnd(34)} 参考音频 ${rm.audioDurationMin}–${rm.audioDurationMax}s、合计 ${rm.audioTotal}s`)
          if (rm?.audioOnly != null) console.log(`  ${''.padEnd(34)} ${rm.audioOnly ? '支持' : '不支持'}仅音频参考`)
          if (len) console.log(`  ${''.padEnd(34)} 提示词${len}`)
          if (rm?.channelPromptMax != null) console.log(`  ${''.padEnd(34)} 渠道声明提示词 ${rm.channelPromptMax} 字（非官方硬上限；超出可能被渠道拒绝）`)
          if (m.nickname) console.log(`  ${''.padEnd(34)} 昵称「${m.nickname}」，网关原名 ${m.label}`)
          if (m.description) console.log(`  ${''.padEnd(34)} ${m.description}`)
        }
        /*
         * 音频模型（2026-09-21 上游上的四条）。口径同画布 / Agent 的 list_models：
         * 一口价直接印；按字计费印单价和计法（audioPriceLabel：每万字 pointRate 点、汉字算 2 个字、最低 0.1，10-14 花钱验准）。
         */
        console.log('\n音频模型：')
        if (!ad) console.log('  （拉不到：这套网关可能没开 /v1/audio）')
        /* 2026-09-22 起后台能配音频档：昵称 / 停用 / 默认 / 标记，这段跟图片 / 视频一样贴皮（skinned） */
        const aDefault = ad ? (defaultAudioModel() ?? ad.modelDefault) : null
        if (!audioModels.length) console.log('  暂无可选择的模型')
        for (const m of audioModels) {
          const gen = audioGenInfo(m)
          const kind = m.modes.includes('speech') ? '文字转语音'
            : gen ? '音频生成（人声 / 音效 / 音乐，可连音频卡当参考音频' + (gen.references?.max ? `，最多 ${gen.references.max} 段` : '') + (gen.references?.maxSeconds ? `、每段 ≤${gen.references.maxSeconds} 秒` : '') + '）'
            : '音乐生成'
          const name = m.nickname ? `${m.nickname}（${m.label ?? m.id}）` : (m.label ?? m.id)
          console.log(`  ${m.id.padEnd(34)} ${name.padEnd(22)} ${audioPriceLabel(m)}${m.id === aDefault ? '  【默认】' : ''}${tag(m)}`)
          console.log(`  ${''.padEnd(34)} ${kind}  模式 ${m.modes.join(',')}${m.maxPromptLength ? `  提示词不超过 ${m.maxPromptLength} 字` : ''}${m.description ? `  ${m.description}` : ''}`)
        }
        if (ad?.voices.length) {
          const dv = defaultVoiceId(ad.voices)
          const dn = dv ? ad.voices.find((v) => v.id === dv)?.name ?? dv : ''
          console.log(`  音色 ${ad.voices.length} 个（语音模型用）：不填 voiceId 默认「${dn}」（${dv}）；pop models --json 看全量，或 GET /api/audio/voices?q=关键词`)
        }
        /*
         * 3D 模型（Tripo，2026-10-26）。不走网关、不贴后台那层皮（后台模型页没有 3D 档），清单是 Tripo 文档里那几条。
         * 价、开关、后处理跟画布 Agent 的 list_models kind=model3d、MCP 的 get_model 念同一份（domain/model3d-guide.ts）
         */
        console.log('\n3D 模型（Tripo）：')
        if (!tripoConfigured()) console.log('  （没配 TRIPO_API_KEY，3D 卡建得出、跑不了）')
        else {
          for (const m of MODEL3D_MODELS) {
            const sw = model3dSwitches(m)
            console.log(`  ${m.id.padEnd(34)} ${m.label.padEnd(22)} ${m.description}${m.id === MODEL3D_DEFAULT ? '  【默认】' : ''}${m.preview ? '  【预览版】' : ''}`)
            console.log(`  ${''.padEnd(34)} ${model3dFaces(m)}  开关 ${sw.has.join(' / ') || '—'}${sw.lacks.length ? `（没有 ${sw.lacks.join(' / ')}）` : ''}`)
          }
          const t = model3dTables()
          console.log('  一次做一个资产：pop make3d <描述 | 图片…> --for <场景> --to <交付>（做法见 GET /api/agent-skill?name=popxtv/3d-asset）')
          console.log('  场景（--for，或 --set purpose=；只补空着的格子）：')
          for (const sc of t.purposes) {
            console.log(`    ${(sc.id || '（空）').padEnd(12)} ${sc.label}：${sc.hint}；${sc.steps.length ? '接着 ' + sc.steps.join(' → ') + '；' : ''}交 ${sc.deliver}；一套约 ${sc.points} 点（一张图起算）`)
            if (sc.notes.length) console.log(`    ${''.padEnd(12)} ${sc.notes.join('；')}`)
          }
          console.log('  交付（--to，或 --set exportTo=）：' + t.exports.map((e) => `${e.id}=${e.does}`).join('  '))
          for (const line of model3dPriceLines()) console.log('  ' + line)
          console.log('  后处理（新建一张 3D 卡、--wire 源 3D 卡、--set op=）：')
          for (const o of model3dOpGuide().filter((x) => x.op)) console.log(`    ${o.op.padEnd(9)} ${o.label}：${o.use}`)
          console.log('  动作（--anim，或 --set animation=）：' + t.animations.map((a) => `${a.id}（${a.label}${a.rig === 'biped' ? '' : '，' + a.rig}）`).join(' '))
        }
      })
      return
    }

    case 'asset add': {
      const film = needFilm(str('film'))
      const kind = str('kind') as AssetKind | undefined
      if (!kind || !['character', 'location', 'prop', 'style'].includes(kind)) die('--kind 必须是 character / location / prop / style')
      const name = str('name') ?? die('缺少 --name')
      // 分镜按名字引用资产，重名会让引用变歧义 —— 直接拦住，指向 asset set
      const dup = assets.byName(name, cliAssetScope(film))
      if (dup) {
        die(`当前项目已有同名资产「${name}」(${dup.kind} ${dup.id})。\n改描述用 pop asset set ${name} --film '${film.title}' --desc "..."`)
      }
      const a = assets.create({
        kind: kind!,
        name,
        description: str('desc') ?? '',
        refImages: list('ref').map((p) => resolve(p)),
        ownerSub: film.ownerSub ?? users.owner()?.sub ?? null,
        filmId: film.id,
      })
      out(a, () => console.log(`✓ ${a.kind} 「${a.name}」 ${a.id}`))
      return
    }

    /**
     * 改资产描述。
     *
     * **注意描述不再进每一镜的提示词了**（见 `domain/assembler.ts` 文件头）——
     * 它现在只是「画这个资产自己那张锚图」的依据。所以改完要 `asset portrait` 重出一张，
     * 新锚图顶掉旧参考图，之后重抽的镜头才拿得到改动。只改这一句等于什么都没改。
     */
    case 'asset set': {
      const film = needFilm(str('film'))
      const ref = positionals[2] ?? die('缺少资产名或 id')
      const a = cliAsset(ref, film)
      const blocked = assets.mutationBlock(a.id, film.id)
      if (blocked) die(`${blocked}。要从当前项目移除它用 pop asset detach ${ref} --film '${film.title}'`)
      const patch: Partial<Asset> = {}
      if (str('desc') !== undefined) patch.description = str('desc')!
      if (str('name') !== undefined) patch.name = str('name')!
      const refs = list('ref')
      if (refs.length) patch.refImages = [...a.refImages, ...refs.map((p) => resolve(p))]
      if (!Object.keys(patch).length) die('没有要改的字段（--desc / --name / --ref）')

      const after = assets.update(a.id, patch)
      const affected = films.list().flatMap((film) =>
        shots.list(film.id)
          .filter((s) => s.characterIds.includes(a.id) || s.propIds.includes(a.id) || s.locationId === a.id)
          .map((s) => `${film.title} 第${s.shotNumber}镜`),
      )
      const styled = films.list().filter((film) => film.styleAssetId === a.id).map((film) => `${film.title} 全片`)
      out({ asset: after, affects: [...affected, ...styled] }, () => {
        console.log(`✓ 「${after.name}」已更新`)
        const all = [...affected, ...styled]
        if (all.length) console.log(`影响 ${all.length} 处：${all.join('、')}\n下次生成才会用上新描述，要落到画面上得重抽`)
        else console.log('目前没有分镜引用它')
      })
      return
    }

    case 'asset portrait': {
      const film = needFilm(str('film'))
      const ref = positionals[2] ?? die('缺少资产名或 id')
      const a = cliAsset(ref, film)
      const blocked = assets.mutationBlock(a.id, film.id)
      if (blocked) die(`${blocked}。要改成自己的版本，先从共享库导入项目副本`)
      const m = await checkModels({ imageModel: str('model') }, { hidden: isHidden })
      if ('error' in m) die(m.error)
      const art = await generatePortrait(a.id, {
        dryRun: Boolean(f.dry),
        onEvent,
        model: 'patch' in m ? m.patch.imageModel : undefined,
      })
      const after = assets.get(a.id)!
      out({ artifact: art, asset: after }, () =>
        console.log(`\n${after.name} 现有 ${after.refImages.length} 张参考图，之后每一镜自动带上`),
      )
      return
    }

    case 'asset ls': {
      const kind = str('kind') as AssetKind | undefined
      const filmRef = str('film')
      const owner = users.owner()?.sub
      const all = f.shared
        ? assets.shared(kind, owner ? { sub: owner, orphans: true } : { orphans: true })
        : filmRef
          ? assets.list(kind, cliAssetScope(needFilm(filmRef)))
          : f.all
            ? assets.list(kind)
            : die('资产列表必须明确范围：--film <项目> 查看项目资产，--shared 查看共享库，--all 打开账号管理清单')
      out(all, () => {
        for (const a of all) console.log(`${a.kind.padEnd(10)} ${a.name.padEnd(14)} ${a.refImages.length} 参考图  ${a.description.slice(0, 50)}`)
      })
      return
    }

    /**
     * 删资产。**2026-08-25 补的** —— `DELETE /api/assets/:id` 早在，CLI 这边一直没有口，
     * 于是 `canvas.ts:15341` 那句「用 CLI 才能删数据」其实是句空话：CLI 也删不了资产。
     * 同一轮给画布 Agent 补了 `delete_asset`，三处这才真的对齐。
     *
     * 三处口径一个字不差：引用着就拦下并报出是哪几镜、定妆照不删、画布上的卡不跟着删
     * （卡会显示「资产已删除」，是设计好的状态）。理由写在 `agent.ts` 的 `delete_asset` 头上。
     */
    case 'asset rm': {
      const film = needFilm(str('film'))
      const ref = positionals[2]
      const a = cliAsset(ref, film)
      const blocked = assets.mutationBlock(a.id, film.id)
      if (blocked) die(`${blocked}。只解除当前项目引用用 pop asset detach ${ref} --film '${film.title}'`)
      // 不带作用域：这是完整性检查不是列表，别人片子里的引用一样会静悄悄少一块
      const used = films.list().flatMap((f) =>
        shots.list(f.id)
          .filter((s) => s.characterIds.includes(a.id) || s.locationId === a.id || s.propIds.includes(a.id))
          .map((s) => `${f.title} 第${s.shotNumber}镜`))
      const styled = films.list().filter((f) => f.styleAssetId === a.id).map((f) => `${f.title} 全片`)
      const refs = [...used, ...styled]
      if (refs.length) {
        die(`「${a!.name}」还被引用着，删不掉：${refs.join('、')}\n先改掉那几镜（pop shot set）或换掉风格（pop film set）再删`)
      }
      const cards = films.list().flatMap((f) => nodes.list(f.id))
        .filter((n) => n.refKind === 'asset' && n.refId === a.id)
      const kept = artifacts.forAsset(a.id).filter((x) => x.status === 'completed').length
      assets.remove(a.id)
      out({ deleted: a.id, name: a.name, portraitsKept: kept, danglingNodes: cards.map((n) => n.id) }, () => {
        console.log(`删了：${a.name}（${a.kind}）`)
        console.log(kept ? `定妆照 ${kept} 张还在盘上，没删 —— 那是真花过钱的` : '它还没出过定妆照')
        if (cards.length) console.log(`画布上还剩 ${cards.length} 张空卡（显示「资产已删除」），要收走去画布上删`)
      })
      return
    }

    case 'asset share': {
      const film = needFilm(str('film'))
      const ref = positionals[2]
      const a = cliAsset(ref, film)
      const blocked = assets.mutationBlock(a.id, film.id)
      if (blocked) die(blocked)
      if (a.filmId !== film.id) die('只有资产的来源项目能修改共享状态')
      const after = assets.update(a.id, { shared: f.off ? 0 : 1 })
      out(after, () => console.log(`✓ 「${after.name}」${after.shared ? '已发布到共享资产库' : '已移出共享资产库'}`))
      return
    }

    case 'asset import': {
      const film = needFilm(str('film'))
      const id = positionals[2] ?? die('缺少共享资产完整 id（先 pop asset ls --shared）')
      const src = assets.shared(undefined, cliAssetScope(film)).find((a) => a.id === id)
        ?? die(`共享资产库里没有「${id}」`)
      const made: Asset = (() => {
        try {
          return assets.importShared(src.id, film.id, film.ownerSub ?? users.owner()?.sub ?? null)
        } catch (e) {
          return die(e instanceof Error ? e.message : String(e))
        }
      })()
      out(made, () => console.log(`✓ 已把「${made.name}」导入《${film.title}》为独立副本 ${made.id}`))
      return
    }

    case 'asset detach': {
      const film = needFilm(str('film'))
      const ref = positionals[2]
      const a = cliAsset(ref, film)
      const result = detachAssetFromFilm(film.id, a.id)
      out({ asset: a.id, sourceAssetChanged: false, ...result }, () => {
        console.log(`✓ 已解除《${film.title}》对「${a.name}」的引用，源资产没有修改`)
        console.log(`  分镜 ${result.shots} 镜 / 资产卡 ${result.cards} 张 / 全片风格 ${result.style ? '已移除' : '未使用'}`)
      })
      return
    }

    /*
     * 素材库（2026-08-27 补）。**跟 asset 那一族是两回事，别混**：
     *
     *   pop asset —— 角色 / 场景 / 道具 / 风格。有名字有描述，分镜按名字引用它。
     *   pop media —— 一个**文件**。用户说「这张我想留着，换部片还要用」，跨影片，不进提示词。
     *
     * 三处对齐（CLAUDE.md 那条）：画布 Agent 有 list_media / save_media，
     * HTTP 面有 /api/media-assets 那一组，CLI 这边就是下面这几条。
     *
     * **一件都不花钱**：库里存的就是那条路径，不拷贝文件、不重新出图；
     * 删也只删这一行记录，盘上的文件原样留着（跟界面上那句提示同一个口径）。
     */
    case 'media ls': {
      const dir = str('dir')
      const folders = mediaFolders.list()
      // 三档跟 db 那边一样：不给 = 整个库，root = 待分类，给 id = 那个夹里的
      const folderId = !dir ? undefined : dir === 'root' ? null : (
        folders.find((x: MediaFolder) => x.id === dir || x.name === dir)?.id ?? die(`找不到素材文件夹「${dir}」`)
      )
      const all = mediaAssets.list({}, { folderId, limit: 500 })
      out({ folders, items: all }, () => {
        if (!dir) {
          for (const f of folders) {
            console.log(`[夹] ${f.name.padEnd(16)} ${f.id}  ${mediaAssets.count({}, f.id)} 件`)
          }
        }
        for (const m of all) {
          const where = m.folderId ? (folders.find((x: MediaFolder) => x.id === m.folderId)?.name ?? '?') : '待分类'
          console.log(`${m.kind.padEnd(6)} ${(m.name || '').padEnd(20)} ${where.padEnd(12)} ${m.path}`)
        }
        console.log(`共 ${mediaAssets.count({}, folderId)} 件`)
      })
      return
    }

    case 'media add': {
      const raw = positionals[2] ?? str('path') ?? die('缺少文件路径')
      // 存的是相对 media 根的那条路径 —— 跟 artifacts / 上传卡记的是同一种，
      // 这样界面上的 /media/... 直接就能开
      const path = normPath(raw)
      const folders = mediaFolders.list()
      const dir = str('dir')
      const folderId = !dir || dir === 'root' ? null : (
        folders.find((x: MediaFolder) => x.id === dir || x.name === dir)?.id ?? die(`找不到素材文件夹「${dir}」`)
      )
      const dup = mediaAssets.byPath(path)
      if (dup) {
        out(dup, () => console.log(`早就在素材库里了：${dup.name}（${dup.id}）`))
        return
      }
      const m = mediaAssets.create({
        kind: /\.(mp4|mov|webm|m4v)$/i.test(path) ? 'video' : /\.(mp3|wav|flac|ogg|m4a|aac)$/i.test(path) ? 'audio' : 'image',
        name: (str('name') ?? path.split('/').pop() ?? '素材').slice(0, 60),
        path,
        folderId,
        ownerSub: users.owner()?.sub ?? null,
      })
      out(m, () => console.log(`✓ 存进素材库：${m.name}（${m.kind}）${m.id}\n文件没有拷贝，库里记的是同一条路径`))
      return
    }

    /**
     * 从一条**网页地址**抓一份素材回来 —— 2026-09-16 补，三个入口里的 CLI 这一支
     * （画布上是「链接导入」卡，HTTP 面是 `POST /api/link-import`，
     * 画布 Agent 是 `import_from_link`，四条路共用 `domain/link-import.ts`）。
     *
     * 跟隔壁 `media add` 的分工：那条登记**盘上已经有的**一个文件，这条**先去把它取回来**。
     * 取回来之后照样登记进素材库 —— 敲 `pop media import` 的人要的就是「进我的库」，
     * 只打一条路径出来还得再敲一次 `media add`。
     *
     * **音频抓得下来，但进不了素材库**：`MediaAsset.kind` 只有 image / video 两种
     * （`types.ts:862`），不是这儿偷懒。路径照样打出来，能直接填进画布的音频卡。
     */
    case 'media import': {
      const raw = positionals[2] ?? str('url') ?? die('缺少链接。例：pop media import https://www.bilibili.com/video/BV1xx411c7mD')
      const sub = users.owner()?.sub ?? die('这台机器还没有所有者，先跑一次 pop init')
      if (flags.preview) {
        // 一段话里几条链接：逐条解析（这条不行不拖累其它几条）
        const many = splitLinks(raw)
        console.log(JSON.stringify(many.length > 1
          ? await Promise.all(many.map((one) => previewLink(sub, one).then((p) => ({ raw: one, ...p }), (e: unknown) => ({ raw: one, error: e instanceof Error ? e.message : String(e) }))))
          : await previewLink(sub, raw), null, 2))
        break
      }
      const trim = str('trim')
      const trimParts = trim ? trim.split(/[-~，,]/).map((x) => x.trim()) : null
      const trimArg = trimParts ? { start: Number(trimParts[0] || 0), end: trimParts[1] ? Number(trimParts[1]) : null } : null
      /*
       * --film：放上画布（10-28 起）。走跟画布 / 画布 Agent / 用户的 AI 同一个后台任务（domain/link-jobs.ts）：
       * 一张链接卡（--node 给了就用那张）、素材卡挂在它下游带出处；--audio 抽音轨、--text 抓文案、--breakdown 拉片（花点）。
       * 不给 --film 照旧只进素材库（下面那一段）
       */
      if (str('film') || list('node').length) {
        const nodeKey = list('node')[0]
        const filmRef = str('film')
        const linkNode = nodeKey ? needNode(nodeKey, filmRef ? needFilm(filmRef) : undefined) : null
        if (linkNode && linkNode.type !== 'link') die(`「${linkNode.name || linkNode.id.slice(0, 8)}」不是链接卡（是 ${NODE_SPECS[linkNode.type].label}）`)
        const film = linkNode ? films.get(linkNode.filmId)! : needFilm(filmRef)
        let job
        try {
          job = startLinkJob({
            owner: film.ownerSub ?? sub, filmId: film.id, origin: 'cli', linkNodeId: linkNode?.id ?? null,
            links: [{ url: raw, indices: str('indices') != null ? str('indices')!.split(',').map(Number) : null, quality: str('quality') != null ? Number(str('quality')) : null, trim: trimArg }],
            options: { audio: Boolean(flags['with-audio']), text: Boolean(flags['with-text']), breakdown: flags.breakdown ? DEFAULT_BREAKDOWN : null },
            name: str('name') ?? null,
          })
        } catch (e) { die(e instanceof Error ? e.message : String(e)) }
        let lastLine = ''
        const done = await waitLinkJob(job!.owner, job!.id, { maxMs: 60 * 60_000, onTick: (j) => {
          const line = linkJobLine(j)
          if (line !== lastLine && !flags.json) { lastLine = line; console.error('  · ' + line) }
        } })
        const v = linkJobView(done)
        out(v, () => {
          console.log(`${done.status === 'done' ? '✓' : done.status === 'partial' ? '△' : '✗'} 链接导入 ${done.status}（${done.id}），放在《${film.title}》`)
          for (const l of v.links) {
            console.log(`  从${platformLabel(l.platform as never)}${l.title ? `《${l.title}》` : ''}${l.author ? ` · ${l.author}` : ''}：${l.status}${l.error ? ' —— ' + l.error : ''}`)
            for (const it of l.items) console.log(`    ${it.kind.padEnd(6)} ${((it.bytes / 1048576).toFixed(2) + ' MB').padStart(10)}${it.width && it.height ? ` ${it.width}x${it.height}` : ''}${it.duration ? ` ${it.duration.toFixed(1)}s` : ''}  ${it.path}`)
            if (l.cards) {
              const names = (ids: (string | null)[]) => ids.filter(Boolean).map((id) => nodes.get(id!)?.name ?? id).join('、')
              console.log(`    卡：素材 ${names(l.cards.material)}${l.cards.audio.length ? `；音轨 ${names(l.cards.audio)}` : ''}${l.cards.text ? `；文案 ${names([l.cards.text])}` : ''}${l.cards.breakdown.length ? `；拉片 ${names(l.cards.breakdown)}` : ''}${l.cards.clip ? `；拼回整条 ${names([l.cards.clip])}` : ''}`)
            }
            for (const n of l.notes) console.log(`    注意：${n}`)
          }
          if (done.status === 'queued' || done.status === 'running') console.log('  还在后台下（服务器开着的话会接着下完）；pop media import 的进度用 --json 看 links[].stage')
        })
        if (done.status === 'error') process.exitCode = 1
        return
      }
      const folders = mediaFolders.list()
      const dir = str('dir')
      const folderId = !dir || dir === 'root' ? null : (
        folders.find((x: MediaFolder) => x.id === dir || x.name === dir)?.id ?? die(`找不到素材文件夹「${dir}」`)
      )
      // 报错原样抬出来：`link-source.ts` 里那几句（缺 xsec_token、机房 IP 被判成机器人）
      // 本来就是写给人看的中文，包一层「导入失败」只会把有用的那句挤掉
      const got = await importLink(sub, raw, { indices: str('indices') != null ? str('indices')!.split(',').map(Number) : null, quality: str('quality') != null ? Number(str('quality')) : null, trim: trimArg }).catch((e: unknown) => die(e instanceof Error ? e.message : String(e)))
      const base = str('name')
      const saved = got.items.map((it, i) => {
        const dup = mediaAssets.byPath(it.path)
        if (dup) return { item: it, media: dup }
        return {
          item: it,
          media: mediaAssets.create({
            kind: it.kind,
            name: ((base ? (got.items.length > 1 ? `${base} ${i + 1}` : base) : it.name) || '素材').slice(0, 60),
            path: it.path,
            folderId,
            ownerSub: sub,
          }),
        }
      })
      out({ platform: got.platform, title: got.title, note: got.note, items: saved }, () => {
        const where = platformLabel(got.platform)
        console.log(`✓ 从${where}抓回 ${got.items.length} 件${got.title ? `：《${got.title}》` : ''}`)
        for (const { item, media } of saved) {
          const size = `${(item.bytes / (1 << 20)).toFixed(2)} MB`
          const wh = item.width && item.height ? ` ${item.width}x${item.height}` : ''
          const dur = item.duration ? ` ${item.duration.toFixed(1)}s` : ''
          console.log(`  ${item.kind.padEnd(6)} ${size.padStart(9)}${wh}${dur}  ${item.path}`)
        }
        // 这条路不碰画布，所以不像画布 / 画布 Agent 那样自动拼回整条（理由在 SKILL.md 同一节）
        const parts = got.items.filter((it) => it.part).length
        if (parts > 1) console.log(`超过 500 MB，切成了 ${parts} 段（没重编码）。要整条：建成画布上的 upload 卡后按段序 pop assemble <片> --node … --card --quick`)
        if (got.note) console.log(`注意：${got.note}`)
      })
      return
    }

    case 'media mv': {
      const id = positionals[2] ?? die('缺少素材 id')
      const to = positionals[3] ?? die('缺少目标文件夹（id / 名字 / root）')
      const m = mediaAssets.get(id) ?? die(`找不到素材「${id}」`)
      const folderId = to === 'root' ? null : (
        mediaFolders.list().find((x: MediaFolder) => x.id === to || x.name === to)?.id ?? die(`找不到素材文件夹「${to}」`)
      )
      const after = mediaAssets.update(m!.id, { folderId })
      out(after, () => console.log(`挪好了：${m!.name} → ${to === 'root' ? '待分类' : to}`))
      return
    }

    case 'media rm': {
      const id = positionals[2] ?? die('缺少素材 id')
      const m = mediaAssets.get(id) ?? die(`找不到素材「${id}」`)
      mediaAssets.remove(m!.id)
      out({ deleted: m!.id, fileKept: true }, () => {
        console.log(`从素材库拿掉了：${m!.name}`)
        console.log('盘上的文件没删 —— 那可能是某一镜真花过钱的产物，还被画布引用着')
      })
      return
    }

    /** 命令只认两段（TWO_WORD），所以第三段动词在这儿分：pop media dir add|rm <名字> */
    case 'media dir': {
      const act = positionals[2] ?? 'ls'
      if (act === 'add') {
        const name = positionals[3] ?? str('name') ?? die('缺少文件夹名字')
        const f = mediaFolders.create({ name: name.slice(0, 40), ownerSub: users.owner()?.sub ?? null })
        out(f, () => console.log(`✓ 素材文件夹「${f.name}」 ${f.id}`))
        return
      }
      if (act === 'rm') {
        const ref = positionals[3] ?? die('缺少文件夹 id 或名字')
        const f = mediaFolders.list().find((x: MediaFolder) => x.id === ref || x.name === ref) ?? die(`找不到素材文件夹「${ref}」`)
        const n = mediaAssets.count({}, f.id)
        mediaFolders.remove(f.id)
        out({ deleted: f.id, moved: n }, () => {
          console.log(`删了文件夹「${f.name}」`)
          if (n) console.log(`里面 ${n} 件素材没删，掉回「待分类资产」了`)
        })
        return
      }
      if (act !== 'ls') die('素材文件夹只有 ls / add / rm 三个动作')
      const fs = mediaFolders.list()
      out(fs, () => {
        for (const f of fs) console.log(`${f.name.padEnd(16)} ${mediaAssets.count({}, f.id)} 件  ${f.id}`)
      })
      return
    }

    case 'film new': {
      const title = str('title') ?? positionals[2] ?? die('缺少 --title')
      const styleRef = str('style')
      const ownerSub = users.owner()?.sub ?? null
      const ownerScope = ownerSub ? { sub: ownerSub, orphans: true } : { orphans: true }
      const style = styleRef
        ? assets.shared('style', ownerScope).find((a) => a.id === styleRef || a.name === styleRef)
        : null
      if (styleRef && !style) die(`共享资产库里找不到风格「${styleRef}」。先在来源项目用 pop asset share 发布`)
      let film = films.create({
        title,
        logline: str('logline') ?? '',
        aspectRatio: str('ratio') ?? '16:9',
        imageQuality: str('quality') ?? '2K',
        resolution: str('resolution') ?? '1080p',
        ...(await modelFlags()),
        styleAssetId: null,
        ownerSub,
      })
      if (style) {
        const local = assets.importShared(style.id, film.id, ownerSub)
        film = films.update(film.id, { styleAssetId: local.id })
      }
      out(film, () => console.log(`✓ 影片「${film.title}」 ${film.id}`))
      return
    }

    /**
     * 建完之后改配置。原先只有 `film new` 能定模型，也就是说选错了只能删了重建 ——
     * 分镜、产物、画布全跟着陪葬。
     */
    case 'film set': {
      const film = needFilm(positionals[2])
      const styleRef = str('style')
      let styleAssetId: string | null | undefined
      if (styleRef !== undefined) {
        // `--style=` 或 `--style none` 是「取消全片风格」，跟「没提这个字段」要分开
        if (styleRef === '' || styleRef === 'none') styleAssetId = null
        else {
          const a = assets.list('style', cliAssetScope(film))
            .find((x) => x.id === styleRef || x.name === styleRef)
          if (!a) die(`找不到风格资产「${styleRef}」`)
          if (a!.kind !== 'style') die(`「${a!.name}」是 ${a!.kind} 资产，全片风格要用 kind=style 的`)
          styleAssetId = a!.id
        }
      }
      const patch = {
        ...(str('title') ? { title: str('title') } : {}),
        ...(str('logline') !== undefined ? { logline: str('logline') } : {}),
        // 这儿原来有个 --cursor（2026-08-25 加的，画布 Agent 那件 set_cursor 的同位物）。
        // 2026-08-26 一起摘了：游标改成写在分镜表 md 的文件头，
        // 而那些文件按用户 08-26 的拍板**只有画布 Agent 写得了**。
        // 详情看 src/domain/agent.ts 里 set_cursor 退役那段注释。
        ...(str('ratio') ? { aspectRatio: str('ratio') } : {}),
        ...(str('quality') ? { imageQuality: str('quality') } : {}),
        ...(str('resolution') ? { resolution: str('resolution') } : {}),
        ...(await modelFlags()),
        ...(styleAssetId !== undefined ? { styleAssetId } : {}),
      }
      if (!Object.keys(patch).length) die('没有要改的字段，看 pop help')
      const after = films.update(film.id, patch)
      out(after, () => {
        console.log(`✓ 《${after.title}》已更新`)
        console.log(`  模型：图 ${after.imageModel} / 草稿 ${after.draftVideoModel} / 成片 ${after.finalVideoModel}`)
        console.log('  只影响之后的生成，已有的图和视频不会变')
      })
      return
    }

    case 'film ls': {
      /*
       * `--deleted` = 回收站：用户在自己账号里删掉的那些。删片是**软删**
       *（`films.remove` 盖 deletedAt 戳，行和分镜/节点/产物一个不动），
       * 所以这一条列得出来的都还是完整的片子，`pop shot ls` 照旧打得开。
       *
       * 恢复走 `pop film restore`，真删走 `pop film purge`（都见它们自己那段）。
       */
      const bin = f['deleted'] === true
      const all = films.list(bin ? { deleted: 'only' } : {})
      out(all, () => {
        if (bin && !all.length) return console.log('回收站是空的。')
        for (const x of all) {
          const s = artifacts.spend(x.id)
          const when = bin ? `  ${new Date(x.deletedAt).toLocaleString('zh-CN')} 删` : ''
          console.log(`${x.title.padEnd(16)} ${shots.list(x.id).length} 镜  ${s.points} 点  ${x.id}${when}`)
        }
      })
      return
    }

    /**
     * `pop film restore <id|片名>` —— 把回收站里那一部放回**片主自己**的账号。
     *
     * 这条命令**天然就是超管**：它跑在所有者自己这台机器上、直接开的真库，
     * 没有会话也没有身份可判。HTTP 那面同一件事判的是 `isSuper`
     * （`POST /api/films/:id/restore`），两边是同一条口径的两种到达方式。
     *
     * 按名字找**只在回收站里找** —— `films.resolve` 过删除态（它必须过，
     * 不然删完再建的同名片会被它抢走），所以这里不能用 `needFilm`。
     */
    case 'film restore': {
      const key = positionals[2] ?? die('缺少影片（id 或标题）')
      const bin = films.list({ deleted: 'only' })
      const target = films.raw(key!) ?? bin.find((x) => x.title === key) ?? null
      if (!target) {
        die(`回收站里没有「${key}」。现在里面有：${bin.map((x) => x.title).join('、') || '（空的）'}`)
      }
      if (target!.deletedAt === 0) die(`《${target!.title}》本来就没被删`)
      const r = films.restore(target!.id)
      if (!r) die('恢复失败')
      out(r, () => {
        console.log(`✓ 《${r!.film.title}》已恢复，片主那边下次刷新就看得见`)
        if (r!.renamedFrom) {
          console.log(`  原名《${r!.renamedFrom}》—— 那个账号里已经有一部同名的了，所以改了名`)
        }
        console.log('  分镜、画布节点、连边、产物一个没动（它们本来就没动过）')
      })
      return
    }

    /**
     * `pop film copy <影片> [--to <账号>]` —— 把这部片复制一份，不传 `--to` 就是复制给片主自己。
     *
     * HTTP 那面是 `POST /api/films/:id/copy`（用户 2026-09-02 要的
     * 「复制到自己或者指定给某个账号」），两边同一条 `copyFilm`。
     * 差别只有一处，是**判权限的那一半在这儿不存在**：接口按收件人分闸
     *（给自己谁都行、给别人要超管），而 CLI 跑在所有者自己的机器上直接开真库，
     * 天然就是超管 —— 跟 `film restore` 上面那段同一个理由。
     *
     * **不带的东西照实打出来**（接口回包里那个 `dropped`）：资产绑定、运行状态、成片。
     * 快照本来就不带（`share.ts` 文件头），事先说过和复制完自己发现是两件事。
     */
    case 'film copy': {
      const film = needFilm(positionals[2])
      const who = str('to')
      const dest = who
        ? (users.list().find((x) => x.sub === who || x.username === who)
          ?? die(`找不到用户「${who}」，他得先登录过一次`))!
        : (users.owner() ?? die('库里还没有所有者，先登录一次'))!
      const copy = await copyFilm(film, dest.sub)
      out({ film: copy, to: { sub: dest.sub, name: dest.name || dest.username } }, () => {
        console.log(`✓ 《${film.title}》→ ${dest.name || dest.username || dest.sub.slice(0, 8)} 的《${copy.title}》`)
        console.log(`  ${copy.id}`)
        console.log('  不带过去：资产绑定（人物 / 场景 / 道具 / 风格）、运行状态与重抽历史、成片')
      })
      return
    }

    /**
     * `pop film purge <影片|id> --yes-delete <片名>` —— **真删**，按完谁也变不回来。
     *
     * 和 HTTP 那面（`DELETE /api/films/:id/purge`）是同一件事、同样三道闸，
     * 只有第一道换了形式：那边判 `isSuper`，这边跑在所有者机器上天然是超管
     *（同 `film restore`）。留下的两道一个字不减：
     *
     * 1. **只删回收站里的** —— 活着的片子按不动。
     *    **CLI 这头没有把它删进去的办法**，也不该有：`pop film rm` 是刻意空着的
     *    （这条是空着，不是欠着），删片是片主自己的决定。
     *    所以这道闸拦下来时报的是**他该走的路**（自己在网页上删），
     *    不是「先跑另一条命令」—— 指向一条不存在的命令，比不指还坏。
     * 2. **`--yes-delete` 要跟片名一字不差** —— 接口那边是 `?title=`。
     *    这不是啰嗦：一次复制粘贴错行就是一部片没了，而 CLI 比界面更容易错行。
     *
     * 跟 restore 一样按名字**只在回收站里找**（`films.resolve` 过删除态）。
     */
    case 'film purge': {
      const key = positionals[2] ?? die('缺少影片（id 或标题）')
      const bin = films.list({ deleted: 'only' })
      const target = films.raw(key!) ?? bin.find((x) => x.title === key) ?? null
      if (!target) {
        die(`回收站里没有「${key}」。现在里面有：${bin.map((x) => x.title).join('、') || '（空的）'}`)
      }
      if (target!.deletedAt === 0) {
        die(`《${target!.title}》还在人家账号里 —— 永久删除只清回收站。先让片主自己在网页上删掉它（CLI 没有删片这条命令，那是刻意的）`)
      }
      const sure = str('yes-delete')
      if (sure !== target!.title) {
        die(`要把片名原样传进 --yes-delete 才删得动：pop film purge ${key} --yes-delete '${target!.title}'`)
      }
      // 清点在前：行一删这些数就再也数不出来了
      const inv = {
        nodes: nodes.list(target!.id).length,
        shots: shots.list(target!.id).length,
        ...artifacts.spend(target!.id),
      }
      const gone = await purgeFilmFiles(target!.id)
      films.purge(target!.id)
      out({ purged: target!.id, title: target!.title, ...inv, ...gone }, () => {
        console.log(`✓ 《${target!.title}》已永久删除`)
        console.log(`  ${inv.nodes} 节点 / ${inv.shots} 镜 / ${inv.points} 点 / ${gone.files} 个文件 ${(gone.bytes / 1048576).toFixed(1)} MB`)
        console.log('  盘上和云上都清了。分享墙上那块（如果发过）是独立快照，不跟着走，要撤自己去撤')
      })
      return
    }

    case 'storyboard set': {
      const film = needFilm(positionals[2])
      const file = str('file') ?? die('缺少 --file shots.json')
      const raw = JSON.parse(await readFile(resolve(file!), 'utf8')) as StoryboardInput[]
      if (!Array.isArray(raw)) die('shots.json 必须是数组')

      // 角色/场景按名字引用，Claude 写起来自然；解析成 id 的逻辑与 HTTP 接口共用
      const r = applyStoryboard(film.id, raw, { scope: cliAssetScope(film), resolveRef: (p) => resolve(p) })
      if (!r.ok) {
        die(`分镜里引用了当前项目未登记的资产：${r.unknown.join('、')}\n先用 pop asset add --film '${film.title}' 建好（已有：${r.known.join('、') || '无'}）`)
      }
      const created = r.ok ? r.shots : []
      out(created, () => console.log(`✓ 「${film.title}」写入 ${created.length} 个分镜`))
      return
    }

    case 'shot ls': {
      const film = needFilm(positionals[2])
      const rows = shotsWithArtifacts(film.id)
      out(rows, () => {
        console.log(`「${film.title}」 ${rows.length} 镜\n`)
        console.log('镜  时长  景别    静帧 草稿 成片  情节')
        for (const r of rows) {
          const mark = (x: unknown) => (x ? ' ✓ ' : ' · ')
          console.log(
            // 时长 0 = 还没定（跑的时候按模型默认档）。印成「  0s」会被当成一个真数字
            `${String(r.shotNumber).padStart(2)}  ${(r.durationSeconds > 0 ? r.durationSeconds + 's' : '—').padStart(4)}  ${(r.shotSize || '-').padEnd(6)} ${mark(r.image)}  ${mark(r.draft)}  ${mark(r.final)}   ${r.plotDescription.slice(0, 40)}`,
          )
        }
      })
      return
    }

    case 'shot set': {
      const film = needFilm(positionals[2])
      const n = Number(positionals[3])
      const shot = shots.byNumber(film.id, n) ?? die(`第 ${n} 镜不存在`)
      const patch: Partial<Shot> = {}
      const map: Record<string, keyof Shot> = {
        plot: 'plotDescription', size: 'shotSize', angle: 'cameraAngle', camera: 'cameraMovement',
        action: 'characterAction', emotion: 'emotion',
        scene: 'sceneTags', lighting: 'lightingAndAtmosphere', audio: 'audioEffects',
        dialogue: 'dialogue', 'image-prompt': 'imagePrompt', 'motion-prompt': 'motionPrompt',
      }
      for (const [flag, field] of Object.entries(map)) {
        if (str(flag) !== undefined) Object.assign(patch, { [field]: str(flag) })
      }
      if (num('duration') !== undefined) patch.durationSeconds = num('duration')
      // 传空串是「清掉这一镜的参考帧」，不能 resolve('') —— 那会解成当前工作目录
      const refImg = str('ref-image')
      if (refImg !== undefined) patch.referenceImage = refImg.trim() ? resolve(refImg) : null
      // --prop 是整列替换而不是追加：一镜里有哪些道具是个完整清单，追加语义会让人删不掉东西
      const props = list('prop')
      if (props.length) {
        const pool = assets.list('prop', cliAssetScope(film))
        patch.propIds = props.map((n) => pool.find((a) => a.id === n || a.name === n)?.id ?? die(`当前项目找不到道具资产「${n}」`))
      }
      const updated = shots.update(shot.id, patch)
      // 画布上缺的那几条资产线跟着补，理由见 syncShotAssetEdges
      syncShotAssetEdges(shot.id)
      out(updated, () => console.log(`✓ 第 ${n} 镜已更新：${Object.keys(patch).join(', ')}`))
      return
    }

    case 'prompt': {
      const film = needFilm(positionals[1])
      const n = Number(positionals[2])
      let shot = shots.byNumber(film.id, n) ?? die(`第 ${n} 镜不存在`)
      /*
       * `--set-image` / `--set-video` —— 手改这一镜的最终提示词，跟网页面板里那两个框、
       * HTTP 的 `PUT /api/shots/<镜>/prompt`、Agent 的 `edit_prompt` 是同一件事、同一个函数。
       *
       * **改免费档那一镜会把它冻成付费档的存法**（理由在 `editPromptTrack` 上），
       * 所以要在这儿说一句 —— 不说的话，用户下次改景别会发现提示词一动不动，
       * 而他不知道是自己刚才那一改让它不跟着列走了。
       */
      const setImg = typeof f['set-image'] === 'string' ? f['set-image'] : undefined
      const setVid = typeof f['set-video'] === 'string' ? f['set-video'] : undefined
      if (setImg !== undefined || setVid !== undefined) {
        const was = shot.promptMode
        if (setImg !== undefined) shot = editPromptTrack(shot, film, 'image', setImg)
        if (setVid !== undefined) shot = editPromptTrack(shot, film, 'video', setVid)
        if (!f.json) {
          console.log(`第 ${n} 镜的${setImg !== undefined ? '静帧' : ''}${
            setImg !== undefined && setVid !== undefined ? ' / ' : ''}${
            setVid !== undefined ? '运动' : ''}提示词已改。`)
          if (was !== 'ai') {
            console.log('· 这一镜本来是自动拼接档（各列现拼）。手改之后**这两段字冻住了**，'
              + '之后再改景别、台词、资产都不会跟着变')
            console.log(`· 想回到跟着列走：pop compose ${film.title} --shots ${n} --revert（0 点）`
              + '，但那会把你刚写的这几段清掉')
          }
          console.log()
        }
      }
      const p = previewPrompts(shot, film)
      out(p, () => {
        /*
         * 先报是哪一档。**两档的字长得完全不一样**（拼的那份带【景别】【角色】这种方括号段头，
         * 合成的那份是七段式散文），不说一句的话，人只会以为提示词的风格自己变了。
         */
        console.log(p.promptMode === 'ai'
          ? '生成方式：智能合成（付费档，pop compose 写的成品；pop compose <片> --shots N --revert 退回去）'
          : '生成方式：自动拼接（免费档，各列现拼；pop compose 可以换成模型写的成品，花 token 的钱）')
        /*
         * 付费档才有的第二行：那段字是**冻住的**，改了行它不会跟着变。
         * 两句话是 dirty.ts 的两个常量，网页分镜行、画布 Agent 说的是同样这两句。
         */
        if (p.composeNote) console.log((p.composeStale ? '⚠ ' : '· ') + p.composeNote)
        console.log(`── 第 ${n} 镜 · 静帧提示词 ──\n${p.image}\n`)
        console.log(`参考图 ${p.imageReferences.length} 张：${p.imageReferences.join('\n         ') || '（无）'}`)
        console.log(`资产：${p.usedAssets.map((a) => `${a.name}(${a.kind})`).join('、') || '（无）'}`)
        // 空锚点要在花钱之前说出来：这几个资产的描述已经让权给参考图了，
        // 一张图都没有 = 提示词里只剩一个名字 = 模型自己想象，一镜一个样
        if (p.unanchored.length) console.log(`⚠ 没有参考图：${p.unanchored.join('、')}（这几个只剩名字在起作用）`)
        /*
         * `{{Node "林夏"}}` / `{{Image 2}}` 解析时说的话。和上面 `unanchored` 是同一类东西
         * ——「花钱之前就该知道」——只是这一类更硬：`mentionErrors` 非空 = 这一镜现在跑不了，
         * `pop still` 会在下单之前抛同样这几句，一个点都不扣。不印出来的话，
         * 用户看到的是一段翻译完的漂亮提示词，然后 `pop still` 突然报错，两件事对不上。
         */
        for (const m of p.mentionNotes) console.log(`· ${m}`)
        if (p.mentionErrors.length) {
          console.log(`\n✗ 提示词指不明白，这一镜现在跑不了（pop still 会在下单之前拦掉）：`)
          for (const m of p.mentionErrors) console.log(`  ${m}`)
        }
        console.log()
        console.log(`── 第 ${n} 镜 · 运动提示词 ──\n${p.video}`)
      })
      return
    }

    /**
     * `pop compose <片> [--shots 1,2] [--merge] [--revert] [--agent 名字]` —— **付费档**的提示词合成。
     *
     * 对应分镜行上那个「生成方式」开关：免费的「自动拼接」（我们一直只有这一档，
     * 也就是上面 `pop prompt` 预览的那份）和付费的「智能合成」。两档差的不是详略 ——
     * 付费档的运动提示词是七段式，里头有**按秒分段**、每段一条**禁止清单**、
     * **站位与朝向**、可测量的量。
     *
     * 花的是 token 的钱（比出一张图便宜两个数量级），**它不出图、不下单** ——
     * 写完画面还是旧的，要落到画面上得再 `pop still` / `pop motion`。
     *
     * 以前整片要 `--yes`；2026-09-25 用户拍板「报价去掉，不要影响效率」，
     * 跟 `pop motion` / `pop node run` 一起拿掉了。`--yes` 还认，只是不再是闸。
     *
     * 跟画布 Agent 的 `compose_prompts`、`POST /api/films/<片>/compose-prompts`
     * 走的是同一个函数（`src/domain/compose.ts`），三个入口一个口径。
     */
    case 'compose': {
      const film = needFilm(positionals[1])
      const only = shotNums()

      if (f.revert) {
        // 退回免费档：把合成出来的成品清掉，各列现拼那套自己就回来了。0 点，不用确认
        const want = only?.length ? new Set(only) : null
        const hit = shots.list(film.id)
          .filter((s) => (want ? want.has(s.shotNumber) : true) && s.promptMode === 'ai')
        for (const s of hit) revertToAssemble(s)
        const nums = hit.map((s) => s.shotNumber)
        /*
         * **一镜都没命中不是错**（没花钱、没写库，要的状态本来就已经在了）。
         * 原来这儿 die() 退 1，而 HTTP 那侧同样的情况回 200 —— 同一句话两种结果，
         * 从哪个门进来会得到不同的判断。2026-08-30 按「三处口径一致」统一成不报错，
         * 三处说的都是下面这一句。
         */
        /*
         * 退回去之后，**这几镜现拼出来是不是空的**要当场报一句。
         *
         * 免费档也报成功 / 跳过 / 失败三个数（行为见 prompting.md §10.13），
         * 和 HTTP 回包的 summary 同一句。为什么免费档也有「跳过」：
         * 拼接读的是行上那些列，**列全空的行拼出来就是空串**，得单独点出来。
         * 只报「退回了几镜」的话，用户会以为提示词回来了，直到 `pop still` 才发现是空的。
         * 失败恒为 0：本地拼接不发请求，没有会失败的一步。
         */
        const fresh = shots.list(film.id).filter((s) => (want ? want.has(s.shotNumber) : true))
        const empty = fresh.filter((s) => previewPrompts(s, film).image.trim() === '').map((s) => s.shotNumber)
        const successful = fresh.length - empty.length
        out({ reverted: nums, successful, skipped: empty.length, failed: 0 }, () => {
          if (!nums.length) console.log('这几镜本来就是自动拼接档，没什么可退的')
          else {
            console.log(`✓ 退回自动拼接档：第 ${nums.join('、')} 镜（0 点）`)
            console.log('  合成出来的那两段提示词已经清掉了，现在又由各列现拼。想要回来得再合成一次（要花钱）')
          }
          console.log(`  拼接完成：${successful} 镜成功、${empty.length} 镜跳过、0 镜失败`)
          if (empty.length) {
            console.log(`  ⚠ 第 ${empty.join('、')} 镜没东西可拼（行上那几列是空的）——`)
            console.log(`    先 pop shot ${film.title} <镜号> --set 把画面/角色/景别填上，再看 pop prompt`)
          }
        })
        return
      }

      const targets = only?.length ? only : shots.list(film.id).map((s) => s.shotNumber)
      if (f.dry) {
        // 按 token 计费，跑完才知道多少 —— 报「几镜」不报「几点」。编一个数比不报更坏
        console.log(`会用模型给 ${targets.length} 镜合成成品提示词（按用量计费，不出图、不下单）。去掉 --dry 就跑`)
        return
      }

      const r = await composeFilmPrompts(film, {
        shotNumbers: only?.length ? only : undefined,
        merge: f.merge === true,
        // 名字，不是型号。打错了 domain 层直接抛（名单也在那句错误里），不静悄悄按默认那位收钱
        agent: typeof f.agent === 'string' ? f.agent : undefined,
        // 本机 CLI 是所有者自己在用，记账落到所有者头上（同 `Asset.ownerSub` 的 null）
        sub: null,
        onNote: (m) => { if (!asJson) console.log(`· ${m}`) },
        onBatch: (b) => {
          if (!asJson && b.batches > 1) console.log(`—— 第 ${b.batch}/${b.batches} 批：第 ${b.shots.join('、')} 镜`)
        },
      })
      out(r, () => {
        /*
         * 三个数一起报，一个都不能省 —— 「跳过」和「失败」的下一步动作正好相反：
         * 跳过 = 手编版保住了（要的话去掉 --merge 重跑），失败 = 那几镜的字没变（补跑要再付一次钱）。
         * 合成一栏或者只报成功的话，这两件事在屏幕上长得一模一样。
         */
        console.log(`\n✓ 合成完成：${r.composed.length} 镜成功、${r.skipped.length} 镜跳过、${r.failed.length} 镜失败`
          + `，这一发 ${r.points} 点（${r.model || '一发都没发'}）`)
        if (r.composed.length) console.log(`  成功：第 ${r.composed.join('、')} 镜`)
        if (r.skipped.length) {
          console.log(`  跳过：第 ${r.skipped.join('、')} 镜 —— 手编过，--merge 档原样留着（想覆盖就去掉 --merge 重跑）`)
        }
        if (r.failed.length) console.log(`  失败：第 ${r.failed.join('、')} 镜 —— 送进去了没写回来，字还是老样子`)
        console.log(`  视觉风格：${r.visualStyle || '（没定）'}`)
        console.log('  只是把字写好了，画面还是旧的 —— pop prompt <片> <镜号> 看一眼写成了什么样，')
        console.log('  再决定要不要 pop still / pop motion 重跑（那一步才是大钱）。')
      })
      return
    }

    /**
     * 玩法 —— 对着一张已经出来的图，用一段预置提示词再画一张（三视图、故事板、光影校正…）。
     *
     * 源图**一个字节都不动**：新图长在画布上源节点的旁边，抽砸了删掉新节点就行。
     * 这跟网页端右键那个菜单是同一套代码（`src/domain/playbooks.ts`），
     * 所以这儿建出来的节点，用户打开画布就能看见、能接着往下连。
     */
    case 'playbook': {
      if (!positionals[1]) {
        const d = await discover().catch(() => null)
        const id = d?.imageModelDefault ?? d?.imageModels[0]?.id
        const pts = d && id ? imagePoints(d, id) : null
        out({ playbooks: PLAYBOOKS, pointsPerRun: pts }, () => {
          let group: string | null = ''
          for (const p of PLAYBOOKS) {
            // group 是 null 的那两条不在四个分类里，只有 Agent 能调 ——
            // 网页上看不见，CLI 这头看得见（CLI 就是那个 Agent）
            if (p.group !== group) {
              group = p.group
              console.log(`\n【${group ?? '仅 Agent 可调（网页上不出现）'}】`)
            }
            const need = p.inputRequirement === 'prompt' ? ' --brief 必填' : ''
            console.log(`  ${p.id.padEnd(26)} ${p.label}${need}`)
            console.log(`  ${' '.repeat(26)} ${p.hint}`)
            const pad = ' '.repeat(26)
            // 画幅是这条玩法锁死的，清晰度只有一档的时候也是锁死的 —— 都写出来，
            // 免得跑完才发现出的不是片子的比例
            const spec = [`画幅 ${aspectRatioOf(p) || '跟随影片'}`]
            if (p.resolution) {
              spec.push(p.resolution.options.length > 1
                ? `清晰度 ${p.resolution.options.join('/')}（默认 ${p.resolution.default}）`
                : `清晰度锁 ${p.resolution.default}`)
            }
            console.log(`  ${pad} ${spec.join(' · ')}`)
            // 五组三档只有这一条读，把键名打出来，不然 --portrait 那格没人知道怎么填
            if (p.id === 'portrait-texture') {
              for (const g of PORTRAIT_OPTIONS) {
                console.log(`  ${pad} --portrait ${g.key}=${g.options.join('|')}（默认 ${g.default}）`)
              }
              console.log(`  ${pad} --portrait emotion=<${PORTRAIT_EMOTIONS.length} 选 1>：` +
                `${PORTRAIT_EMOTIONS.slice(0, 5).join(' / ')} …`)
            }
          }
          console.log(`\n一个玩法 = 一次出图${pts ? `，约 ${pts} 点` : ''}。`)
          console.log('用法：pop playbook <影片> <玩法id> --from <镜号|资产名>' +
            ' [--brief "演什么"] [--resolution 2K] [--dry 只看会送出的提示词]')
        })
        return
      }
      const film = needFilm(positionals[1])
      const pb = getPlaybook(positionals[2] ?? '') ??
        die(`没有这个玩法。pop playbook 看全部；可选：${PLAYBOOKS.map((p) => p.id).join(' / ')}`)
      const key = str('from') ?? die('缺少 --from（镜号、资产名，或画布上的节点 id）')
      // CLI 建的片可能还没人打开过画布，节点得先铺出来
      ensureGraph(film.id)
      const src = playbookSource(film.id, key) ??
        die(`「${key}」找不到对应的图。--from 收镜号、资产名或节点 id`)

      const brief = str('brief')
      /*
       * 人像质感那五组三档 + 情绪，写成 `--portrait skin_texture=真实肌理,emotion=含情凝望`。
       * 键和取值 `pop playbook` 的清单里有，别的玩法不读这一格。
       *
       * 少写一组、或者写了个不在 options 里的值，那一组就走默认档（`portraitLines`）——
       * 这五组是 always 有值的，没有「关掉」这个状态。
       */
      const portrait: Record<string, string> = {}
      for (const kv of (str('portrait') ?? '').split(',')) {
        const i = kv.indexOf('=')
        if (i > 0) portrait[kv.slice(0, i).trim()] = kv.slice(i + 1).trim()
      }
      const pick = Object.keys(portrait).length ? portrait : null
      // 不先报价、不等 --yes（2026-09-25）；--dry 只看会送出的提示词和规格
      if (f.dry) {
        const d = await discover().catch(() => null)
        const id = d?.imageModelDefault ?? d?.imageModels[0]?.id
        const pts = d && id ? imagePoints(d, id) : null
        console.log(`「${pb.label}」← ${src.name || src.id.slice(0, 8)}`)
        console.log(`${pb.hint}\n`)
        // 画幅和清晰度是这条玩法自己锁的，不是影片设置 —— 不打出来，
        // 人会以为跑出来的会跟片子一个比例
        const lock = [
          `画幅 ${aspectRatioOf(pb) || '跟随影片'}`,
          `清晰度 ${pb.resolution ? (str('resolution') ?? pb.resolution.default) : '跟随影片'}`,
        ].join(' · ')
        console.log(`── 这条玩法锁定的规格 ──\n${lock}\n`)
        if (pb.inputRequirement === 'prompt' && !brief) {
          console.log('⚠ 这条玩法 --brief 必填，现在是空的。\n')
        }
        console.log(`── 会送出的提示词 ──\n${playbookPrompt(pb, brief, pick)}\n`)
        console.log(`一次出图${pts ? `约 ${pts} 点` : ''}，源图不动，新图长在旁边。去掉 --dry 就跑`)
        return
      }
      // undo 是给画布压撤销栈的，CLI 没有栈可压，丢掉是正当的
      const { node } = createPlaybookNode(film.id, src, pb, {
        brief, model: str('model') || await resolvePlaybookModel(pb, str('resolution')),
        resolution: str('resolution'), portrait: pick,
      })
      console.log(`✓ 节点「${node.name}」已建（${node.id}）`)
      const r = await runNode(node.id, { onEvent })
      out({ playbook: pb.id, node, run: r }, () => {
        if (r.status === 'done') console.log(`✓ 出图完成（${r.points ?? '?'} 点）。画布上能看到它，也能接着往下连。`)
        else console.log(`✗ ${r.message ?? r.status}。节点留着，改完提示词可以在画布上重跑。`)
      })
      return
    }

    case 'still': {
      const film = needFilm(positionals[1])
      const before = artifacts.spend(film.id).points
      const res = await generateStills(film.id, {
        only: shotNums(), force: Boolean(f.force), dryRun: Boolean(f.dry), onEvent,
        concurrency: num('concurrency') ?? 4,
      })
      const spend = artifacts.spend(film.id)
      const charged = Math.round((spend.points - before) * 100) / 100
      out({ results: res, spend, charged }, () => console.log(`\n完成。任务点数记录本次增加 ${charged}，本片累计记录 ${spend.points} 点；这不是本站扣费，渠道费用以原任务记录为准（${spend.images} 图 / ${spend.videos} 视频）`))
      return
    }

    case 'motion': {
      const film = needFilm(positionals[1])
      const tier = (str('tier') ?? 'draft') as VideoTier
      if (!['draft', 'final'].includes(tier)) die('--tier 必须是 draft 或 final')

      /*
       * 以前不带 `--yes` 只报价（「视频是图片的几十倍价钱，下单前一定要人确认」）。
       * 2026-09-25 用户拍板去掉报价这一步：兜底的是余额闸和每日上限，跑完报实扣。
       * 想先看个量级用 `--dry`。
       */
      const est = await estimate(film.id, tier)
      if (f.dry) console.log(`${tier === 'final' ? '成片' : '草稿'}视频：${est.shots} 镜，预计 ${est.videoPoints} 点（估算）`)
      const before = artifacts.spend(film.id).points
      const res = await generateMotions(film.id, tier, {
        only: shotNums(), force: Boolean(f.force), dryRun: Boolean(f.dry), onEvent,
        concurrency: num('concurrency') ?? 3,
        allowTextFallback: Boolean(f['allow-text']),
      })
      const spend = artifacts.spend(film.id)
      // Compatibility statistic only: recorded artifact-point delta, never a local debit.
      const charged = Math.round((spend.points - before) * 100) / 100
      out({ results: res, spend, charged, estimate: est }, () => console.log(`\n完成。任务点数记录本次增加 ${charged}，本片累计记录 ${spend.points} 点；这不是本站扣费，渠道费用以原任务记录为准`))
      return
    }

    /**
     * `pop assemble <片> [--node <id> …]` —— 拼成一条。**一个点数不花。**
     *
     * `--node` 可以重复，顺序就是成片顺序。它跟画布 Agent 的 `assemble_film`
     * 是同一件事（2026-08-26 一起补的，理由见 `agent.ts` 那件工具的注释）：
     * **画布上做的片子没有分镜表**，只有分镜那条路的话，这些片子在 CLI 这头也拼不了。
     */
    case 'assemble': {
      const film = needFilm(positionals[1])
      const tier = (str('tier') ?? 'final') as VideoTier
      const ids = list('node')
      /* --card：在画布上合（10-10 起和画布 Agent / HTTP 同一份，domain/assemble-card.ts）——
         默认智能剪辑卡 + 下游成片视频卡；加 --quick 是原来那张硬切成片卡 */
      if (f.card) {
        if (!ids.length) die('--card 要配 --node 点名合哪几张卡（顺序就是成片顺序）')
        for (const id of ids) { const n = nodes.get(id); if (!n || n.filmId !== film.id) die(`节点 ${id} 不在《${film.title}》里`) }
        const { assembleOnCanvas } = await import('./domain/assemble-card.ts')
        const r = await assembleOnCanvas({ filmId: film.id, canvasId: nodes.get(ids[0]!)!.canvasId, ids, name: str('name') ?? null, quick: f.quick === true, userId: null, onNote: (m) => console.error('  · ' + m) }).catch((e) => die(e instanceof Error ? e.message : String(e)))
        out(r, () => {
          console.log(r.mode === 'smart' ? `✓ 智能剪辑卡 ${r.cardId}${r.reused ? '（原卡重合）' : ''} → 成片卡 ${r.filmCardId ?? '（没落上）'}「${r.filmCardName ?? ''}」` : `✓ 快捷成片卡 ${r.cardId}「${r.cardName}」`)
          console.log(`  ${r.status}${r.message ? '：' + r.message : ''}${r.file ? '  ' + r.file : ''}`)
          if (r.missing.length) console.log(`  ⚠ 没视频、没合进去：${r.missing.join(', ')}`)
        })
        return
      }
      const clips = ids.map((id) => {
        const n = nodes.get(id)
        if (!n) die(`节点 ${id} 不在库里`)
        if (n!.filmId !== film.id) die(`节点 ${id} 不在《${film.title}》里`)
        // 手里没视频的落成 null，交给 assembleFilm 收进 missing —— 一张没跑完不该让整次白跑
        return { label: n!.name || n!.id.slice(0, 8), file: videoOfNode(n!)?.path ?? null }
      })
      const r = await assembleFilm(film.id, tier, clips.length
        ? { clips, suffix: '选段', key: createHash('sha1').update(ids.join('\n')).digest('hex').slice(0, 12) }
        : {})
      const unit = ids.length ? '段' : '镜'
      out(r, () => {
        console.log(`✓ ${r.path}`)
        console.log(`  ${r.shots} ${unit} / ${r.durationSeconds}s${r.reencoded ? ' （参数不一致，已重新编码）' : ' （流拷贝，无损）'}`)
        if (r.missing.length) console.log(`  ⚠ 缺 ${tier} 视频的${unit}：${r.missing.join(', ')}`)
      })
      return
    }

    /**
     * `pop edit-video <片> --brief "…" [--node <素材> …] [--clip <智能剪辑卡>]` —— 一句话剪一张智能剪辑卡：
     * 排段、转场、配乐、原声音量，导出并验收。跟画布 Agent 的 edit_video、HTTP 的 POST /films/:id/edit-video 同一份
     * （domain/video-edit.ts）。规划那一发按 token 记在所有者头上（llmSpend，kind=video_edit_plan），导出 0 点。
     */
    case 'edit-video': {
      const film = needFilm(positionals[1])
      const brief = str('brief') ?? die('缺 --brief：一句剪辑要求，比如 --brief "三段按顺序接，叠化过渡，配乐压低铺满全片"')
      const owner = users.owner()?.sub ?? die('这台机器还没有所有者，先跑一次 pop init')
      const { editVideoOnCanvas } = await import('./domain/video-edit.ts')
      const { respond } = await import('./gateway/llm.ts')
      const { llmSpend } = await import('./db/index.ts')
      const r = await editVideoOnCanvas({
        filmId: film.id, brief: brief!, sourceIds: list('node'), clipNodeId: str('clip') ?? null, userId: null,
        onNote: (m) => console.error('  · ' + m),
        planner: {
          models: [{}],
          ask: async (input) => {
            const x = await respond(input)
            llmSpend.add({ sub: owner!, kind: 'video_edit_plan', filmId: film.id, ref: film.id, model: x.pricing.model, inputTokens: x.usage.inputTokens, outputTokens: x.usage.outputTokens, cachedTokens: x.usage.cachedTokens, cacheWriteTokens: x.usage.cacheWriteTokens, yuan: x.yuan, points: x.points, latencyMs: x.timing.latencyMs, attempts: x.timing.attempts, routeGroup: x.timing.routeGroup })
            return x
          },
        },
      }).catch((e: unknown) => die(e instanceof Error ? e.message : String(e)))
      out(r, () => {
        if (r.status === 'question') {
          console.log(`？ 规划要先问清楚：${r.question}`)
          console.log('  画布没动。答了之后把回答写进 --brief 再跑一次')
          return
        }
        console.log(`${r.status === 'done' ? '✓' : '✗'} 剪辑卡 ${r.clipNodeId}${r.clipCreated ? '（新建）' : ''} → 成片卡 ${r.filmNodeId ?? '（没落上）'}${r.seconds != null ? `  ${r.seconds}s` : ''}`)
        if (r.summary) console.log(`  ${r.summary}`)
        for (const d of r.did) console.log(`  · ${d}`)
        for (const a of r.adjustments) console.log(`  ⚙ ${a}`)
        for (const x of r.notDone) console.log(`  ✗ 没做到：${x}`)
        for (const c of r.checks) console.log(`  ${c.pass ? '✓' : '✗'} ${c.check}：${c.detail}`)
        if (r.message) console.log(`  ${r.message}`)
      })
      return
    }

    /**
     * `pop edit <crop|desub|sub|xfade|frames> <节点id…>` —— 剪辑这几件。
     * **除了 desub 不给框那一档（要问一次视觉模型），其余一个点数不花。**
     *
     * 这是第一个**对着节点**下手的命令（别的都是对着影片或镜号），所以不走 `needFilm` ——
     * 节点 id 自己就带着影片，再让人报一遍片名是多余的一步。
     *
     * `userId` 传 null：本机 CLI 是所有者自己在用，产物行上记谁花了钱这件事
     * 在这儿没有意义（花的是 0 点）。REST 那条会记发请求的人。
     */
    case 'edit': {
      const what = positionals[1] ?? die('缺少剪辑动作：crop / desub / sub / xfade / frames')
      const nodeIds = positionals.slice(2).filter(Boolean)
      if (!nodeIds.length) die('缺少节点 id')
      const say = (r: EditLanded) => {
        console.log(`✓ ${EDIT_LABEL[r.op]}：新建 ${r.nodes.length} 个节点`)
        for (const n of r.nodes) console.log(`  · ${n.name}  ${n.path}`)
        if (r.durationSeconds) console.log(`  时长 ${r.durationSeconds.toFixed(2)}s`)
        // 夹过的地方一条都念出来。闷着的话人拿到的是个跟他想的不一样的东西
        for (const s of r.notes) console.log(`  · ${s}`)
        console.log('  0 点（本机 ffmpeg，网关没碰）')
      }
      if (what === 'depth' || what === 'depth-status' || what === 'depth-cancel') {
        const source=nodes.get(nodeIds[0]!)??die('源节点不存在')
        const owner=films.get(source.filmId)?.ownerSub??'local-cli'
        if(what==='depth-status') { const result={jobs:listVideoDepthJobs(owner,source.filmId)}; out(result,()=>console.log(JSON.stringify(result))); return }
        if(what==='depth-cancel') { const id=str('job')??die('请传 --job <任务id>'); if(!listVideoDepthJobs(owner,source.filmId).some(j=>j.id===id))die('任务不在这部片里'); console.log(JSON.stringify(cancelVideoDepth(owner,id))); return }
        const requestId=str('request-id')??randomUUID()
        const draft=await createVideoDepthDraft(owner,source.id,requestId)
        console.log('深度节点 '+draft.nodeId+'，任务 '+draft.id+'，续跑身份 '+requestId)
        out({job:publicDepthJob(draft),requiresBrowser:true},()=>console.log('已创建草稿，请在画布选中结果节点并确认提取；计算使用用户本机GPU/CPU。')); return
      } else if (what === 'vocals' || what === 'background') {
        const {job,done}=await startAudioSeparation('local-cli',nodeIds[0]!,what,randomUUID())
        await done
        if(!job.result)die(job.message||'音源分离未完成')
        out(job.result,()=>{console.log('✓ '+EDIT_LABEL[what]+'（BS-RoFormer 本机推理，0点）');for(const n of job.result!.nodes)console.log('  · '+n.name+'  '+n.path)})
      } else if (what === 'audio') {
        const file=str('file')??die('音频编辑需 --file <spec.json>，op为trim/speed/custom/smart；speed或groups填真实参数')
        const spec=JSON.parse(await readFile(resolve(file),'utf8'))
        const requestId=str('request-id')??randomUUID()
        const r=await editAudioNode(nodeIds[0]!,'local-cli',spec,requestId);out(r,()=>say(r))
      } else if (what === 'separate-av') {
        const r = await editSeparateAV(nodeIds[0]!,null)
        out(r,()=>say(r))
      } else if (what === 'crop') {
        const r = await editCrop({
          nodeId: nodeIds[0]!,
          x: num('x'), y: num('y'), w: num('w'), h: num('h'), from: num('from'), to: num('to'),
        }, null)
        out(r, () => say(r))
      } else if (what === 'desub') {
        const { eraseTarget } = await import('./pipeline/desub.ts')
        /*
         * 四个数给齐了就是框选擦除（0 点）；一个都不给就是智能擦除（先问视觉模型，那一发花钱）。
         * **不接受给一半** —— 少一个数的框在 delogo 那儿会被夹成一个意料之外的方块，
         * 而"擦错地方"要到看成片才发现。
         */
        const b = [num('x'), num('y'), num('w'), num('h')]
        const given = b.filter((v) => v !== undefined).length
        if (given && given < 4) die('框选擦除要 --x --y --w --h 四个都给（源片像素）；一个都不给就是让模型自己找')
        const r = await editDesub({
          nodeId: nodeIds[0]!,
          target: eraseTarget(str('target')),
          boxes: given === 4 ? [{ x: b[0]!, y: b[1]!, w: b[2]!, h: b[3]! }] : null,
        }, null)
        out(r, () => say(r))
      } else if (what === 'sub') {
        // 字幕清单只从文件读，不做命令行参数：一句台词里有逗号、引号、换行是常态，
        // 拼在命令行上迟早被 shell 吃掉一半
        const file = str('file') ?? die('字幕要 --file <cues.json>，格式 [{"start":0,"end":3,"text":"…"}]')
        const cues = JSON.parse(await readFile(resolve(file!), 'utf8')) as Cue[]
        if (!Array.isArray(cues) || !cues.length) die(`${file} 里没有字幕条目`)
        const r = await editSubtitle({
          nodeId: nodeIds[0]!,
          cues,
          style: { fontSize: num('font-size'), marginBottom: num('margin-bottom'), outline: num('outline') },
        }, null)
        out(r, () => say(r))
      } else if (what === 'xfade') {
        const t = str('transition')
        if (t && !EDIT_TRANSITIONS.includes(t as Transition)) {
          die(`转场只认这些：${EDIT_TRANSITIONS.join(' / ')}`)
        }
        const r = await editTransition({
          nodeIds, duration: num('duration'), transition: t as Transition | undefined,
        }, null)
        out(r, () => say(r))
      } else if (what === 'frames') {
        const at = (str('at') ?? 'first,last').split(',').map((s) => s.trim()).filter(Boolean)
          .map((s) => (s === 'first' || s === 'last' ? s : Number(s)))
        if (at.some((x) => typeof x === 'number' && !Number.isFinite(x))) die('--at 只认 first / last / 秒数')
        const r = await editFrame({ nodeId: nodeIds[0]!, at: at as ('first' | 'last' | number)[] }, null)
        out(r, () => say(r))
      } else {
        die(`剪辑没有「${what}」这一件。有的是 crop / desub / sub / xfade / frames`)
      }
      return
    }

    /**
     * `pop make3d <描述 | 图片路径…> [--for 场景] [--to 交付] [--anim idle,walk] [--height 米] [--faces 20000,7000,50000] [--film <片>] [--node <空 3D 卡>] [--name 名] [--set 键=值] [--dry]`
     * —— **一次做一个 3D 资产**（2026-10-27，照 Tripo 官方 CLI 的 `tripo make <prompt|image…> --for <scenario>`）。
     *
     * 跟另外两个入口是同一件事：画布 Agent 的 make_3d_asset、用户的 AI 的 POST /api/model3d/make（MCP 同名工具）。
     * 搭卡同一份（domain/model3d-make.ts）：图落成素材卡 → 3D 生成卡 → 连线；跑就是 runNode(生成卡)，
     * 它按场景把后面几步建成卡、从末端往回跑（run.ts 的流水线），扣点、失败退款全是 pop node run 那一套。
     *
     * 图是本机路径（CLI 跑在所有者机器上）：落进 data/uploads/<所有者>/ 再连，画布上看得见。
     * 不给 --film 就放进一部叫「3D 资产」的片（没有就建一部，不花钱）。
     * `--dry` 只印计划（每一步几点、合计、会被改掉的参数、输入图提醒），什么都不写、不花钱。
     * `--node <卡>`（10-27 晚）：画布上已有的一张空 3D 卡，就在它上面做、不另建（model3d-make.ts 的 targetOf）；片和画布跟着那张卡走。
     */
    case 'make3d': {
      const words: string[] = []
      const files: string[] = []
      for (const a of positionals.slice(1)) {
        if (/\.(png|jpe?g|webp|gif)$/i.test(a)) {
          const p = resolve(a)
          if (!(await stat(p).catch(() => null))?.isFile()) die(`图片 ${a} 不存在`)
          files.push(p)
        } else words.push(a)
      }
      const nodeKeys = list('node')
      if (nodeKeys.length > 1) die('--node 只给一张（要在上面做的那张空 3D 卡）')
      const filmRef = str('film')
      const target = nodeKeys[0] ? needNode(nodeKeys[0], filmRef ? needFilm(filmRef) : undefined) : null
      if (target && target.type !== 'model3d') die(`「${target.name || target.id.slice(0, 8)}」不是 3D 卡（是 ${NODE_SPECS[target.type].label}）；要拿它当输入图，给它的图片路径`)
      // 指定的卡上可能已经连着图、写着描述：那就什么都不用再给（下不了单的话报价那一步会说）
      if (!target && !words.length && !files.length) die('给一句描述，或者 1–4 张本机图片的路径。例：pop make3d 椅子.png --for game-mobile --to unity')
      if (files.length > 4) die(`最多 4 张图（正 / 背 / 左 / 右），给了 ${files.length} 张`)
      const purpose = str('for') ?? ''
      if (purpose && !MODEL3D_PURPOSES.some((p) => p.id === purpose)) {
        die(`没有「${purpose}」这个场景。可选：${MODEL3D_PURPOSES.filter((p) => p.id).map((p) => `${p.id}（${p.label}）`).join('、')}`)
      }
      const exportTo = str('to') ?? ''
      if (exportTo && !MODEL3D_EXPORTS.some((e) => e.id === exportTo)) {
        die(`没有「${exportTo}」这个交付去向。可选：${MODEL3D_EXPORTS.map((e) => `${e.id}（${e.label}）`).join('、')}`)
      }
      // none = 只绑骨、不套动作（model3d.ts animationsOf）；其余 preset: 前缀可省
      const rawAnims = (str('anim') ?? '').split(/[,，\s]+/).filter(Boolean)
      const noAnim = rawAnims.length === 1 && rawAnims[0] === 'none'
      const anims = noAnim ? ['none'] : rawAnims.map((x) => (x.startsWith('preset:') ? x : 'preset:' + x))
      const badAnim = noAnim ? [] : anims.filter((x) => !MODEL3D_ANIMATIONS.some((a) => a.id === x))
      if (badAnim.length) die(`没有这些动作：${badAnim.join('、')}。可选：${MODEL3D_ANIMATIONS.map((a) => a.id.replace(/^preset:/, '')).join(' / ')}；none = 只绑骨`)
      if (anims.length > MODEL3D_MAX_ANIMATIONS) die(`最多 ${MODEL3D_MAX_ANIMATIONS} 个动作（都在一张动作卡上、一个文件里各一段）`)
      const prompt = words.join(' ').trim()
      // 在指定卡上做时不给 --name 就沿用那张卡的名字（不拿图片文件名去改它）
      const name = str('name') ?? (target ? null : (files.length ? (files[0]!.split('/').pop() ?? '3D').replace(/\.[^.]+$/, '') : prompt.slice(0, 16)) || '3D')
      const height = num('height')
      if (height !== undefined && !(height > 0)) die('--height 是资产高度（米），要正数，例 --height 1.75')
      // --faces 20000,7000,50000：一次出几个面数（每个面数一个模型、一张卡、一单；model3d.ts MAX_FACE_VARIANTS）
      const faces = (str('faces') ?? '').split(/[,，\s]+/).filter(Boolean).map(Number)
      if (faces.some((x) => !(x > 0))) die('--faces 是逗号分隔的面数，例 --faces 20000,7000,50000')
      if (faces.length > MODEL3D_MAX_FACE_VARIANTS) die(`--faces 最多 ${MODEL3D_MAX_FACE_VARIANTS} 个面数`)
      const input = (images: string[]): Model3dMakeInput => ({
        nodeId: target?.id ?? null,
        name, purpose: purpose || null, exportTo: exportTo || null, animations: anims.length ? anims : null, faceLimits: faces.length ? faces : null,
        prompt: prompt || null, images: images.map((path) => ({ path })), params: { ...paramPatch(), ...(height ? { height } : {}) },
      })
      // 片：--node 那张卡在哪部就是哪部；否则 --film；都没给放进《3D 资产》
      const existing = target ? films.get(target.filmId) ?? die('那张卡所在的影片找不到了') : filmRef ? needFilm(filmRef) : films.byTitle('3D 资产')
      const shownName = name ?? target?.name ?? '3D'
      const printPlan = (q: Awaited<ReturnType<typeof model3dMakeQuote>>) => {
        console.log(`做「${shownName}」· 场景 ${q.scenario.label} · 交付 ${q.exportTo?.label ?? '按场景'}${target ? ` · 就在画布上那张「${target.name}」上做（不另建）` : ''}`)
        if (q.variants.length) console.log(`  ${q.variants.length} 个面数各出一个模型（每个一张卡、一单）：${q.variants.map((v) => `${v.faces} 面 ${v.points} 点`).join('、')}；下面是每一个的流水线`)
        console.log(`  ${q.label} · ${q.model} · ${q.own} 点`)
        for (const c of q.chain) console.log(`  → ${c.label}（${MODEL3D_OP_LABEL[c.op as Model3dOp] ?? c.op}）${c.points} 点`)
        console.log(`  合计约 ${q.points} 点（实扣以任务返回为准，失败的单不扣）`)
        if (height) console.log(`  高度 ${height} 米（落地的 GLB 直接缩到这个高度，转格式也按它）`)
        for (const n of q.notes) console.log(`  · ${n}`)
        for (const c of q.checks) console.log(`  ⚠ ${c}`)
        for (const n of q.scenario.notes) console.log(`  要点：${n}`)
      }
      if (f.dry) {
        // 本机路径直接算（planModel3d 只看张数，输入图提醒读的就是这几个文件），什么都不落
        const q = await model3dMakeQuote(existing?.id ?? '', input(files)).catch((err: unknown) => die(`下不了单：${err instanceof Error ? err.message : String(err)}`))
        out({ plan: q, film: existing?.id ?? null }, () => {
          printPlan(q)
          if (!tripoConfigured()) console.log('  ⚠ 没配 TRIPO_API_KEY，3D 卡跑不了')
          console.log(target ? `  会在《${existing?.title ?? '?'}》那张「${target.name}」上做。去掉 --dry 就做` : `  会放进《${existing?.title ?? '3D 资产'}》${existing ? '' : '（新建）'}。去掉 --dry 就做`)
        })
        return
      }
      if (!tripoConfigured()) die('没配 TRIPO_API_KEY，3D 卡跑不了')
      // 先把参数和计划核一遍（下不了的单在落图、建片之前就停）
      await model3dMakeQuote(existing?.id ?? '', input(files)).catch((err: unknown) => die(`下不了单：${err instanceof Error ? err.message : String(err)}`))
      const film = existing ?? films.create({ title: '3D 资产', ownerSub: users.owner()?.sub ?? null })
      // 在指定卡上做就落在它那张画布上（补的线、落成素材卡的图跟着它）
      const cid = target && !str('canvas') ? target.canvasId : needCanvas(film.id, str('canvas'))
      ensureGraph(film.id, cid)
      const rels: string[] = []
      for (const p of files) rels.push(await ingestLocalImage(p))
      const built = (() => {
        try { return model3dMakeOps(film.id, input(rels)) } catch (err) { return die(err instanceof Error ? err.message : String(err)) }
      })()
      applyOps(film.id, built.ops, { canvasId: cid })
      const plan = await model3dMakeQuote(film.id, input(rels))
      if (!asJson) {
        printPlan(plan)
        console.log(`  卡搭在《${film.title}》：生成卡 ${built.genId.slice(0, 8)}${built.reused ? '（用的是画布上那张，没另建）' : ''}，开跑`)
      }
      const r = await runNode(built.genId, { onEvent })
      const view = model3dPipelineView(built.genId)
      const gen = nodes.get(built.genId)!
      const sheet = await model3dSheetPath(gen)
      // 动作卡的验收图（下面每段动作一行）：穿模、脚陷地只有它看得出来
      const animSheets: { node: GraphNode; sheet: string }[] = []
      for (const c of view?.cards ?? []) {
        const n = c.op === 'animate' && c.status === 'done' ? nodes.get(c.id) : null
        const s = n ? await model3dSheetPath(n) : null
        if (n && s) animSheets.push({ node: n, sheet: s })
      }
      out({ film: film.id, node: built.genId, reused: built.reused, plan, run: r, pipeline: view, sheet, animSheets: animSheets.map((x) => ({ node: x.node.id, sheet: x.sheet })) }, () => {
        for (const c of view?.cards ?? []) {
          const mark = c.status === 'done' ? '✓' : c.status === 'failed' ? '✗' : '·'
          console.log(`  ${mark} ${c.name}（${c.op ? MODEL3D_OP_LABEL[c.op as Model3dOp] ?? c.op : '生成'}）${c.status}${c.points != null ? ` ${c.points} 点` : ''}${c.message ? `：${c.message}` : ''}`)
        }
        for (const d of (view?.deliverables ?? []).map((c) => model3dDeliverable(view!.cards, c))) {
          if (!d.path) continue
          const clips = (d.clips ?? []) as { name: string; duration: number }[]
          const bits = [
            d.format ?? '', d.faces != null ? `${d.faces} 面` : '', d.height != null ? `高 ${d.height}${d.heightIsSet ? ' 米（交付时缩放过）' : ''}` : '', `面朝 ${d.front}`,
            d.rigged ? `骨骼 ${d.rigType || '已绑'}${d.joints ? ` ${d.joints} 根` : ''}` : '',
            clips.length ? `动作 ${clips.map((c) => `${c.name} ${c.duration}s`).join('、')}（一个文件里 ${clips.length} 段）` : d.animations.length ? `动作 ${d.animations.join('、')}` : '',
            d.readFrom ? `（读数照上游「${d.readFrom}」）` : '',
          ].filter(Boolean)
          console.log(`  交付 ${resolve(config.dataDir, d.path)}\n       ${bits.join(' · ')}`)
        }
        if (sheet) console.log(`  验收图 ${sheet}（${sheetCaption(model3dClipNames(gen))}；自己读图，再看贴图预览 pop node show ${built.genId.slice(0, 8)}）`)
        for (const x of animSheets) {
          console.log(`  「${x.node.name}」验收图 ${x.sheet}（${sheetCaption(model3dClipNames(x.node))}；逐行看手臂穿没穿进身体、脚有没有陷地或滑步，没看过别说没穿模）`)
        }
        console.log(r.status === 'done' ? `✓ 做完，实扣 ${r.points ?? '?'} 点` : r.status === 'running'
          ? '· 还在跑（单已下，别重跑）。过一会儿 pop resume 收，或 pop node show 看'
          : `✗ ${r.message ?? r.status}。在失败的那张卡上 pop node run 原地重跑，别再 make3d —— 那会再搭一整套卡`)
        console.log('  高度是包围盒 Y：开了真实尺寸是米（Tripo 估的，会错），没开是归一化的；--height 定了的（或绑过骨的人形默认 1.8 米）GLB 和转出去的文件都缩到那个高度')
      })
      return
    }

    /**
     * `pop node` / `pop edge` —— **画布这一层**。2026-08-25 补的。
     *
     * 在这之前 `pop` 完全碰不到画布：它按「影片 / 镜号」组织
     * （`still` / `motion` / `assemble` 都是这条路），唯一会长出节点的是 `pop playbook`，
     * 而那是玩法顺手建的、不是通用能力。于是三个入口里 CLI 少一整块本事 ——
     * 所有者自己在本机反而干不了他的 AI 走 HTTP 就能干的事。
     *
     * **一律走 `applyOps`，不直接动 `nodes` / `edges` 表。** 改图只有那一条路：
     * 参数校验、端口校验、成环检查、名字唯一化、`{{Node …}}` 指得着没有、
     * 落点网格、连线之后重算模式 —— 全在里头。绕过去就是在 CLI 上开一套
     * 校验比另外两个入口松的写法，而它写进的是同一张画布。
     *
     * `undo` 照旧丢掉：CLI 一条命令一件事、跑完就退出，没有栈可压。
     */
    case 'node types': {
      const one = positionals[2]
      const want = one ? NODE_TYPES.filter((t) => t === one) : NODE_TYPES
      if (one && !want.length) die(`没有「${one}」这种节点。有的是：${NODE_TYPES.join(' / ')}`)
      const rows = want.map((t) => {
        const spec = NODE_SPECS[t]
        return {
          type: t, label: spec.label, hint: spec.hint, runnable: spec.runnable,
          inputs: spec.inputs.map((p) => p.id), outputs: spec.outputs.map((p) => p.id),
          params: spec.params.map((x) => ({ key: x.key, label: x.label, type: x.type })),
        }
      })
      out(rows, () => {
        for (const r of rows) {
          console.log(`\n${r.type}  ${r.label}${r.runnable ? '' : '（不用运行）'}`)
          console.log(`  ${r.hint}`)
          console.log(`  口：入 ${r.inputs.join('/') || '无'} · 出 ${r.outputs.join('/') || '无'}`)
          console.log(`  --set 认这些键：${r.params.map((x) => x.key).join(' / ') || '（没有参数）'}`)
        }
        // 模型 / 画幅这些 optionsFrom 的取值不在本地列 —— 启用了哪些是网关说了算
        console.log('\n模型 / 画幅 / 清晰度的可选值问 pop models，别照着记忆填。')
        console.log('运镜那份现成的清单：pop node lenses。')
      })
      return
    }

    /**
     * `pop node lenses` —— 常用运镜 23 条（2026-08-26）。
     *
     * 三入口对齐（CLAUDE.md 第 1 条）：画布是运镜面板上那颗「常用运镜」、
     * 画布 Agent 是 `list_camera_presets`、用户自带的 AI 走 `GET /api/node-specs`
     * 里 `cameraPresets.presets` 那一份 —— 都读 `OFFICIAL_CAMERA_PRESETS` 这一个数组。
     *
     * 不并进 `pop node types`：那条要印全部十几种卡，再塞 23 行英文就没法看了，
     * 而运镜只跟视频卡有关。
     */
    case 'node lenses': {
      const rows = OFFICIAL_CAMERA_PRESETS.map((p, i) => ({
        n: i + 1, name: p.name, tagLabel: p.tagLabel, prompt: p.prompt,
      }))
      out(rows, () => {
        for (const r of rows) {
          console.log(`${String(r.n).padStart(2)}. ${r.tagLabel.padEnd(8)} ${r.prompt}`)
        }
        console.log('\n挑几条整条写进视频卡：')
        console.log('  pop node set <节点> --set cameraPresets=\'[{"name":"镜头左摇",'
          + '"tagLabel":"镜头左摇","prompt":"Pan left: the camera stays in place and swivels horizontally to the left."}]\'')
        console.log('再在这张卡的提示词里写 {{CameraPreset 1}} —— 数的是**卡上那份数组**的第几条，')
        console.log('不是上面的序号。送出去之前它会被换成 prompt 那一句（运镜从来不是模型参数）。')
        console.log('这 23 条不是白名单：name 自己起、prompt 自己写英文都行。')
      })
      return
    }

    case 'node ls': {
      const film = needFilm(positionals[2])
      const g = ensureGraph(film.id, needCanvas(film.id, str('canvas')))
      const want = str('type')?.split(',').map((x) => x.trim()).filter(Boolean)
      // --name 跟画布 Agent 的 list_nodes name 同一轮补的（CLAUDE.md「三个入口能力一致」）：
      // 大小写不敏感的子串命中，两头一个口径
      const kw = str('name')?.trim().toLowerCase()
      const filtered = Boolean(want?.length || kw)
      // --type image 连素材图一起给，跟画布 Agent 走同一个 nodeInType（见它的注释）
      const types = want?.length ? new Set(want) : null
      const picked = filtered
        ? g.nodes.filter((n) => (!types || nodeInType(n, types))
          && (!kw || (n.name ?? '').toLowerCase().includes(kw)))
        : g.nodes
      out({ film: { id: film.id, title: film.title }, nodes: picked, edges: g.edges }, () => {
        console.log(`「${film.title}」画布：${g.nodes.length} 个节点 / ${g.edges.length} 条边` +
          (filtered ? `（筛出 ${picked.length} 个）` : ''))
        for (const n of picked) console.log(nodeLine(n))
        console.log('\n谁连谁看 pop edge ls；某一张卡的提示词全文看 pop node show <id>。')
      })
      return
    }

    /*
     * 一次可以给几个 id：`pop node show a1b2 c3d4 e5f6`。
     *
     * 2026-08-25 补的，跟画布 Agent 的 `read_node` 改成数组入参同一轮
     *（CLAUDE.md「三个入口能力一致」）。她那头的理由是钱和时间（一轮往返几十秒），
     * 这头纯粹是手顺：查一组卡不用敲三遍命令，`--json` 也一次拿全。
     */
    case 'node show': {
      const refs = positionals.slice(2)
      if (!refs.length) die('缺少节点 id（可以一次给几个）')
      const picked = refs.map((r) => needNode(r))
      const nameOf = (id: string) => nodes.get(id)?.name || id.slice(0, 8)
      const one = (n: GraphNode) => ({
        node: n,
        film: films.get(n.filmId),
        incoming: edges.incoming(n.id),
        outgoing: edges.outgoing(n.id),
        file: outputFile(n),
      })
      const all = picked.map(one)
      /* 3D 卡的验收图（服务端渲的白模四视图）：模型文件读不了，验收先看它。只认 GLB，第一次渲一两秒，之后走缓存 */
      const sheets = new Map<string, string | null>()
      for (const n of picked) if (n.type === 'model3d') sheets.set(n.id, await model3dSheetPath(n))
      out(all.length === 1 ? { ...all[0], ...(sheets.get(all[0]!.node.id) ? { sheet: sheets.get(all[0]!.node.id) } : {}) } : all, () => {
        for (const { node: n, film, incoming: ins, outgoing: outs, file } of all) {
          console.log(`${n.id}\n  ${NODE_SPECS[n.type].label}「${n.name}」  《${film?.title ?? '?'}》`)
          console.log(`  位置 (${Math.round(n.x)},${Math.round(n.y)})${n.parentId ? `  在分组 ${nameOf(n.parentId)}` : ''}`)
          if (n.refKind) console.log(`  绑定 ${n.refKind} ${n.refId}`)
          for (const [k, v] of Object.entries(n.params)) {
            if (v === null || v === '') continue
            console.log(`  ${k} = ${typeof v === 'string' ? v : JSON.stringify(v)}`)
          }
          // 3D 卡的读数在 data 上（landModelOnNode 写的）：模型文件你看不了，验收就看这一行和下面「画面」那张预览图
          if (n.type === 'model3d') console.log(`  ${model3dLine(n)}`)
          if (sheets.get(n.id)) {
            const names = model3dClipNames(n)
            console.log(`  验收图 ${sheets.get(n.id)}（${sheetCaption(names)}；自己读图${names.length ? '，动作行看手臂穿没穿进身体、脚有没有陷地或滑步' : ''}）`)
          }
          // 边 id 只有这儿和 pop edge ls 给，而 pop edge rm 只认边 id
          for (const e of ins) console.log(`  ← ${nameOf(e.sourceId)}  ${e.sourceHandle}→${e.targetHandle}  边 ${e.id.slice(0, 8)}`)
          for (const e of outs) console.log(`  → ${nameOf(e.targetId)}  ${e.sourceHandle}→${e.targetHandle}  边 ${e.id.slice(0, 8)}`)
          console.log(file ? `  画面 ${file}` : '  还没有画面')
        }
      })
      return
    }

    case 'node add': {
      const film = needFilm(positionals[2])
      // find 而不是 isNodeType：`die` 的 never 推不出窄化，直接从清单里挑到的那个就是 NodeType
      const want = str('type')
      const type = NODE_TYPES.find((t) => t === want)
        ?? die(want ? `没有「${want}」这种节点。可选：${NODE_TYPES.join(' / ')}` : `缺少 --type。可选：${NODE_TYPES.join(' / ')}`)
      // CLI 建的片可能还没人打开过画布，节点得先铺出来（跟 pop playbook 同一句）
      const cid = needCanvas(film.id, str('canvas'))
      ensureGraph(film.id, cid)
      const id = randomUUID()
      const xy = num('x') !== undefined && num('y') !== undefined ? { x: num('x')!, y: num('y')! } : {}
      const rawParams = paramPatch()
      const ops: GraphOp[] = [{
        op: 'addNode',
        node: {
          id, type, ...(str('name') ? { name: str('name')! } : {}), params: rawParams, ...xy,
          // --parent 是「建出来就在这个组里」。组的成员表是子节点 parentId 的镜像，
          // applyOps 收尾时自己会刷，这儿只管写归属
          ...(str('parent') ? { parentId: needNode(str('parent'), film).id } : {}),
        },
        ...(str('near') ? { near: needNode(str('near'), film).id } : {}),
      }]
      /*
       * `--wire` 建的边跟节点在**同一批** op 里发出去，不是建完再补一发。
       * 两个理由：整批是一个事务（连不上就整个退回，不留半张孤儿卡），
       * 而且 `applyOps` 摆落点时正是按「这一批里有没有边连向它」找的锚 ——
       * 分两次发，第一次那张卡会落到整张图的最右边，人在画布上找不着。
       */
      for (const w of list('wire')) {
        ops.push({
          op: 'addEdge',
          edge: {
            sourceId: needNode(w, film).id, sourceHandle: str('from-port') ?? 'out',
            targetId: id, targetHandle: str('to-port') ?? 'in',
          },
        })
      }
      // 写卡就拒停用的模型，在补默认之前（理由见 graph.ts 的 hiddenModelWrite）
      const hiddenAdd = hiddenModelWrite(ops)
      if (hiddenAdd) die(hiddenAdd)
      // 补默认、收别名、对齐清晰度 / 画幅 / 时长：三个写卡入口同一份（domain/card-writes.ts）
      // 本机 CLI 和令牌那一路同一个口径：视频卡末尾补「不加背景音乐。」（见 card-writes.ts 的 noBgm）
      const notes = await normalizeCardWrites(film, ops, { noBgm: true })
      applyOps(film.id, ops, { checkMentions: true, canvasId: cid })
      const node = nodes.get(id)!
      /*
       * 名字是服务端说了算的（撞名会变成「林夏 2」），所以印回来的是它最后叫什么。
       * 这两句走 `out` 的人类分支、不直接 console.log —— `--json` 的读者是程序，
       * 混一行中文进去它就 `JSON.parse` 不动了。
       */
      const said = () => {
        console.log(`✓ 建了 ${NODE_SPECS[node.type].label}「${node.name}」`)
        console.log(nodeLine(node))
      }
      if (f.run) {
        const r = await runNode(node.id, { onEvent })
        out({ node, run: r }, () => {
          said()
          console.log(r.status === 'done' ? `✓ 跑完（${r.points ?? '?'} 点）` : `✗ ${r.message ?? r.status}`)
        })
        return
      }
      out({ node }, () => {
        said()
        for (const note of notes) console.log(`  ⚠ ${note.text}`)
        console.log(`  跑它：pop node run ${node.id.slice(0, 8)}`)
      })
      return
    }

    case 'node smart-cut-preset': {
      const node=needNode(positionals[2]);const {smartCutPreset}=await import('./domain/smart-cut-preset.ts')
      const result=applyOps(node.filmId,await smartCutPreset(node,str('mode')||''),{canvasId:node.canvasId});out(result,()=>console.log('示例素材已接入'));return
    }
    case 'node smart-cut-task': {
      const node=needNode(positionals[2]);const {smartCutTask}=await import('./domain/smart-cut-task.ts')
      const task=smartCutTask(node);out(task,()=>console.log(task.text));return
    }
    case 'node analyze-media': {
      const node=needNode(positionals[2]);const {analyzeCutNode}=await import('./domain/smart-cut-analysis.ts')
      const result=await analyzeCutNode(node,!!f.speech);out(result,()=>console.log(JSON.stringify(result,null,2)));return
    }
    case 'node timeline': {
      const n = needNode(positionals[2])
      if (n.type !== 'video-clip' || !n.params.smartCut) die('请选择智能剪辑节点')
      const file = str('file')
      if (!file) { const result={timeline:n.data.clipTimelineData??null,revision:n.data.smartCutRevision??0}; out(result,()=>console.log(JSON.stringify(result,null,2))); return }
      const timeline = JSON.parse(await readFile(file,'utf8'))
      if (!Array.isArray(timeline?.clips) || timeline.clips.length>60) die('时间线文件需要 clips 数组，最多60个片段')
      const revision = Number(n.data.smartCutRevision||0)
      applyOps(n.filmId,[{op:'updateNode',id:n.id,patch:{data:{clipTimelineData:timeline,smartCutManual:true,smartCutExpectedRevision:revision,smartCutRevision:revision+1}}}])
      if (f.run) { const result=await runNode(n.id,{onEvent}); out(result,()=>console.log(JSON.stringify(result,null,2))) }
      else out({nodeId:n.id,saved:true,revision:revision+1},()=>console.log('时间线已保存，修订号 '+(revision+1)))
      return
    }

    case 'node set': {
      const n = needNode(positionals[2])
      const patch: Record<string, unknown> = {}
      if (str('name')) patch.name = str('name')
      if (num('x') !== undefined) patch.x = num('x')
      if (num('y') !== undefined) patch.y = num('y')
      /*
       * `--parent <组>` 收进分组，`--parent=` 是**放出来**（回到画布上没归属的状态）。
       * 用 `str('parent') !== undefined` 而不是真值判断：空串是「清空」这个明确意思，
       * 按真值判会把它跟「压根没写 --parent」当成同一件事，于是那条命令静静地什么都不做。
       */
      if (str('parent') !== undefined) {
        patch.parentId = str('parent') ? needNode(str('parent'), films.get(n.filmId) ?? undefined).id : null
      }
      const params = paramPatch()
      if (Object.keys(params).length) patch.params = params
      if (!Object.keys(patch).length) die('没说要改什么。--set 键=值 / --name 新名字 / --x --y')
      /* 挪组框走 moveNodes：组里的卡按同一位移一起走（同画布上手拖、同画布 Agent，graph.ts 那段 10-11 的注释）。
         updateNode 改 x / y 只挪框本身，成员会留在原地 */
      const moveGroup = n.type === 'group' && (patch.x !== undefined || patch.y !== undefined)
        ? { op: 'moveNodes' as const, moves: [{ id: n.id, x: Number(patch.x ?? n.x), y: Number(patch.y ?? n.y) }] } : null
      if (moveGroup) { delete patch.x; delete patch.y }
      const setOps: GraphOp[] = [...(moveGroup ? [moveGroup] : []), ...(Object.keys(patch).length ? [{ op: 'updateNode' as const, id: n.id, patch }] : [])]
      // 写卡就拒停用的模型，在补默认之前（理由见 graph.ts 的 hiddenModelWrite）
      const hiddenSet = hiddenModelWrite(setOps)
      if (hiddenSet) die(hiddenSet)
      // 补默认、收别名、对齐：三个写卡入口同一份（domain/card-writes.ts）
      const notes = await normalizeCardWrites(films.get(n.filmId)!, setOps, { noBgm: true })
      applyOps(n.filmId, setOps, { checkMentions: true })
      const after = nodes.get(n.id)!
      out({ node: after }, () => {
        console.log(`✓ 改了「${after.name}」`)
        for (const note of notes) console.log(`  ⚠ ${note.text}`)
        console.log(nodeLine(after))
      })
      return
    }

    case 'node rm': {
      const n = needNode(positionals[2])
      const wired = edges.incoming(n.id).length + edges.outgoing(n.id).length
      applyOps(n.filmId, [{ op: 'removeNode', id: n.id }])
      out({ removed: n.id, edges: wired }, () =>
        console.log(`✓ 删了「${n.name || NODE_SPECS[n.type].label}」${wired ? `，连着的 ${wired} 条边一起没了` : ''}。` +
          '出过的图还在产物里，没的只是画布上这张卡'))
      return
    }

    /**
     * `pop node run` —— **这一条真扣点**。2026-09-25 起不先报价、直接跑，跑完报实扣
     * （`--yes` 还认，只是不再是闸）。想先看个量级加 `--dry`：报的数走 `run.ts` 的 `quoteNode`，
     * 跟卡片上、跟画布 Agent 确认框里是同一个数。
     */
    /*
     * `pop node run <卡>` —— **给分组 id 会展开成组内子节点**（2026-08-26 补）。
     *
     * 展开走的是 `run.ts` 的 `expandRunTargets`，跟画布 Agent 的 `run_nodes`
     * 和 HTTP 那条 `POST /api/films/:id/run` 的 `only` 是同一段代码、同一套语义：
     * 组里**已经有画面的那几张不跑**（补空，不重跑；CLAUDE.md「重跑必须是明确要求」），
     * 便签这种跑不了的当场剔掉。点名给一张具体的卡时不受这条影响 ——
     * 点名本身就是那个明确要求，失败重跑正是走它。
     */
    case 'node run': {
      const head = needNode(positionals[2])
      const ex = head.type === 'group' ? expandRunTargets(head.filmId, [head.id]) : null
      const targets = ex ? ex.ids.map((id) => needNode(id)) : [head]
      if (ex) {
        const skipped = [
          ex.hadOutput.length ? `${ex.hadOutput.length} 张已有画面（跳过，要重跑就点名那一张）` : '',
          ex.notRunnable ? `${ex.notRunnable} 张跑不了（便签这类）` : '',
        ].filter(Boolean)
        console.log(`「${head.name || '分组'}」这个组：要跑 ${targets.length} 张${skipped.length ? '，' + skipped.join('、') : ''}`)
        if (!targets.length) return
      }
      if (f.dry) {
        let sum = 0
        let unknown = false
        for (const n of targets) {
          const spec = NODE_SPECS[n.type]
          const pts = await quoteNode(n).catch(() => null)
          if (pts === null) unknown = true
          else sum += pts
          console.log(`跑「${n.name || spec.label}」（${spec.label}）`)
          if (!spec.runnable) console.log(`  ⚠ ${spec.label}节点不用运行，跑了只会记成 skipped`)
          console.log(pts === null
            ? '  预计 ? 点 —— 算不出来（拼片这类只烧本地 ffmpeg，或者模型清单里没这一个）'
            : `  预计 ${pts} 点`)
          /* 3D 卡把「会送什么」也印出来：同一个 planModel3d（POST /api/model3d/plan、画布 Agent 的 read_node「按下运行」那一格都是它） */
          if (n.type === 'model3d') {
            if (!tripoConfigured()) console.log('  ⚠ 没配 TRIPO_API_KEY，3D 卡跑不了')
            else {
              // 上游 3D 卡 / 图还没出货时真跑会先把它们跑出来（ensureUpstream），下面那句「下不了单」说的是现在这一刻
              const ups = upstreamToRun(n)
              if (ups.length) console.log(`  · 跑它会先把${ups.map((u) => `「${u.name || NODE_SPECS[u.type].label}」`).join('、')}跑出来（另算钱）`)
              try {
                const p = planModel3d(n.params, model3dInputs(n))
                console.log(`  ${p.label} · ${p.model} · ${p.credits} 积分${p.tasks > 1 ? ` × ${p.tasks} 套（展 UV 每套一单，出来改 uvPick 挑一套）` : ''}`)
                const many = model3dCardQuote(n.params, model3dInputs(n), model3dChainPending(n)).variants
                if (many.length) console.log(`  · ${many.length} 个面数各出一个模型：${many.map((v) => `${v.faces} 面 ${v.points} 点`).join('、')}（这张做第一个，其余跑的时候在下面长成同级卡）`)
                // 带着场景流水线、还没建过的生成卡：跑它是跑整条（上面「预计」已经是合计），后几步逐条印
                if (model3dChainPending(n)) {
                  for (const st of model3dChainSteps(n.params)) console.log(`  → ${st.label}（${MODEL3D_OP_LABEL[st.op]}）${Math.round(model3dChainCredits(st) * TRIPO_POINTS_PER_CREDIT * 100) / 100} 点`)
                  console.log('  · 这几步会在右边建成卡、从末端往回跑；只要模型就先 --set chainOff=true')
                }
                for (const note of p.notes) console.log(`  · ${note}`)
              } catch (err) {
                console.log(`  ✗ 下不了单：${err instanceof Error ? err.message : String(err)}`)
              }
              if (typeof n.params.path === 'string' && n.params.path) {
                console.log(model3dChainPending(n)
                  ? '  · 这张卡已经有模型：按下去不重做它，只在右边接着做后面那几步；「预计」里生成那一笔实际不花'
                  : '  ⚠ 这张卡已经有模型，再跑一次会重做、盖掉现在这个')
              }
            }
          }
        }
        if (targets.length > 1) console.log(`合计约 ${sum} 点${unknown ? '（还有算不出来的几张没计入）' : ''}`)
        console.log('  实际扣多少以任务返回的为准。去掉 --dry 就跑')
        return
      }
      const results: Awaited<ReturnType<typeof runNode>>[] = []
      for (const n of targets) results.push(await runNode(n.id, { onEvent }))
      const charged = Math.round(results.reduce((sum, r) => sum + (r.points ?? 0), 0) * 100) / 100
      out(targets.length === 1 ? results[0] : results, () => {
        for (const [i, r] of results.entries()) {
          const n = targets[i]!
          const who = targets.length === 1 ? '' : `「${n.name || NODE_SPECS[n.type].label}」`
          if (r.status === 'done') console.log(`✓ ${who}跑完（${r.points ?? '?'} 点）`)
          /*
           * `running` = 单已经下出去了，只是没等到终态。**这一条最容易被读成「没成」**，
           * 而读错的代价是重复下单重复扣钱。口径跟画布 Agent 的 run_node 一致。
           */
          else if (r.status === 'running') console.log(`· ${who}还在跑（单已下，别重跑）。过一会儿 pop resume 收，或 pop node show ${n.id.slice(0, 8)} 看`)
          else console.log(`✗ ${who}${r.message ?? r.status}。卡留着，改完参数原地重跑就行，不用另开一张`)
        }
        if (results.length > 1) console.log(`合计实扣 ${charged} 点`)
      })
      return
    }

    /*
     * `pop script …` —— 脚本卡那一族，对齐远程包的 `popxtv script`（2026-09-25 补）。
     *
     * **什么时候用它**：用户在画布上用了脚本卡，就改那张卡；没用就照旧写分镜表（`pop storyboard set`），
     * 别替他新建一张。生成脚本本身就是跑这张卡：`pop node run <脚本卡>`（会看入边的图；
     * 已经有镜头再跑是重跑，要他明说）。
     *
     * 跟 HTTP 那面 `POST .../nodes/:id/script-card|script-compose|script-storyboard`
     * 走的是同一组函数（`src/domain/scriptCard.ts`）。画布 Agent 不开放脚本卡（09-05 定的）。
     */
    case 'script show': {
      const n = needScript(positionals[2])
      const rows = cardRows(n)
      const card = cardAssets(n)
      out({ id: n.id, name: n.name, title: n.data.title ?? null, styleDescription: n.data.styleDescription ?? '',
        rows, assets: card, linkedImageGroupId: n.data.linkedImageGroupId ?? null }, () => {
        console.log(`脚本卡「${n.name}」（${n.id.slice(0, 8)}）${rows.length} 镜`)
        const names = (xs: { name: string }[]) => xs.map((x) => x.name).join('、') || '—'
        console.log(`  角色 ${names(card.characters)}；场景 ${names(card.scenes)}；道具 ${names(card.props)}`)
        for (const r of rows) {
          const img = r.imageNodeId ? (outputFile(nodes.get(r.imageNodeId) ?? n) ? '有图' : '有卡') : '—'
          console.log(`  ${String(r.shotNumber).padStart(2)}  ${r.id}  ${r.durationSeconds || '?'}s  提示词:${r.imagePromptState}  分镜:${img}  ${r.plotDescription.slice(0, 40)}`)
        }
        if (!rows.length) console.log(`  还没有镜头 —— pop node run ${n.id.slice(0, 8)} 生成脚本，或 pop script set 写进去`)
      })
      return
    }

    /*
     * `pop script set <卡> --file card.json` —— 存盘，body 跟 HTTP 的 script-card 一样：
     * `{ rows?, assets?, styleDescription?, title? }`。**rows 是整份替换**（先 show --json 拿全量再改），
     * 新行不带 id 服务端给；镜号、台词拆行、资产挂行、提示词状态都是现算的，别手填。
     */
    case 'script set': {
      const n = needScript(positionals[2])
      const file = str('file') ?? die('缺少 --file card.json（{ rows?, assets?, styleDescription?, title? }，rows 整份替换）')
      const body = JSON.parse(await readFile(resolve(file!), 'utf8')) as Record<string, unknown>
      if (!body || typeof body !== 'object' || Array.isArray(body)) die('card.json 得是一个对象')
      applyCardEdit(n, body)
      const fresh = nodes.get(n.id)!
      out({ node: fresh }, () => console.log(`✓ 存了。${cardRows(fresh).length} 镜 —— pop script show ${n.id.slice(0, 8)} 看`))
      return
    }

    /*
     * `pop script compose <卡> [--rows …] [--assemble]` —— 把每行写成最终提示词。
     * 默认智能合成（按 token 计费，同 `pop compose`），`--assemble` 是免费的自动拼接。
     * 建分镜组之前每一镜都得有分镜提示词，没有的话 storyboard 会当场报第几镜缺。
     */
    case 'script compose': {
      const n = needScript(positionals[2])
      const mode = f.assemble ? 'assemble' : 'ai'
      const r = await composeCard(n, { rowIds: pickRows(n), mode, sub: '' })
      out(r, () => {
        console.log(`✓ ${mode === 'ai' ? '智能合成' : '自动拼接'}：第 ${r.composed.join('、') || '—'} 镜${r.failed.length ? `；失败第 ${r.failed.join('、')} 镜` : ''}，实扣 ${r.points} 点`)
        for (const m of r.notes) console.log(`  · ${m}`)
      })
      return
    }

    /*
     * `pop script storyboard <卡> [--rows …] [--model … --ratio … --quality …] [--run]` ——
     * 按镜头行建「分镜图」组（脚本卡 → 组 一条边，资产图连进每张）。
     * 建组不花钱；`--run` 才逐张跑（不先报价，跑完报实扣）。
     * 没点名行 = 全部：已经出过图的那几镜不重跑；`--rows` 点名的照跑 —— 点名就是明说要重出。
     */
    case 'script storyboard': {
      const n = needScript(positionals[2])
      const named = pickRows(n)
      const rowIds = named ?? cardRows(n).map((r) => r.id)
      if (!rowIds.length) die('没有可分镜的行：先写镜头行，或跑这张脚本卡生成')
      const params: Record<string, string> = {}
      if (str('model')) params.model = str('model')!
      if (str('ratio')) params.aspectRatio = str('ratio')!
      if (str('quality')) params.quality = str('quality')!
      const made = materializeStoryboardCards(n, rowIds, params)
      const skipped = named ? [] : made.nodeIds.filter((id) => outputFile(nodes.get(id)!))
      const only = made.nodeIds.filter((id) => !skipped.includes(id))
      if (!f.run) {
        out({ ...made, skipped }, () => {
          console.log(`✓ 分镜图组已建：${made.nodeIds.length} 张${skipped.length ? `（${skipped.length} 张已有图）` : ''}`)
          if (only.length) console.log(`  跑它：pop script storyboard ${n.id.slice(0, 8)} --run，或 pop node run ${made.groupId.slice(0, 8)}`)
        })
        return
      }
      if (!only.length) {
        out({ ...made, skipped, ran: [], points: 0 }, () => console.log('这几镜都已经有图；要重出就 --rows 点名那几镜'))
        return
      }
      const r = await runChain(n.filmId, { force: true, only, canvasId: n.canvasId, onEvent })
      out({ ...made, skipped, ...r }, () => {
        console.log(`\n分镜图：跑了 ${r.ran.length} 张，失败 ${r.failed} 张${skipped.length ? `，跳过 ${skipped.length} 张已有图` : ''}；实扣 ${Math.round(r.points * 100) / 100} 点`)
      })
      return
    }

    /*
     * `pop node group <影片> <组名> <卡> [<卡>…]` —— **按名字幂等**收成一个组。
     *
     * 跟画布 Agent 的 `group_nodes` 共用 `graph.ts` 的 `groupNodesByName`。
     * 补它之前 CLI 只有「`pop node add --type group` 再一张张 `--parent` 收」，
     * 差的就是幂等这一层：「再往第一幕里加两张」得先查有没有，查错了就多建一个同名的组。
     */
    case 'node group': {
      const film = needFilm(positionals[2])
      const name = positionals[3]
      if (!name) die('缺少组名：pop node group <影片> <组名> <卡> [<卡>…]')
      const picked = positionals.slice(4).map((k) => needNode(k, film))
      if (!picked.length) die('至少要给一张卡：pop node group <影片> <组名> <卡> [<卡>…]')
      /* 排法 / 摆到哪张卡旁边 / 先量真实比例：跟画布 Agent 的 group_nodes 同一套（2026-10-11）。
         不给 --layout：新组 4 张以内一行、多了宫格，老组照它原来的 */
      const layout = flags.layout as string | undefined
      if (layout && !GROUP_LAYOUTS.includes(layout as GroupLayout)) die('--layout 只收 grid / row / col')
      const side = flags.side as string | undefined
      if (side && !GROUP_SIDES.includes(side as GroupSide)) die('--side 只收 above / below / left / right')
      const beside = flags.beside ? needNode(flags.beside as string, film) : null
      if (beside && !side) die('给了 --beside 就得给 --side above|below|left|right')
      // 2026-10-31 起和画布 Agent、用户的 AI（POST /api/films/:id/groups）同一段：domain/group-cards.ts
      let r: ReturnType<typeof groupNodesByName>
      try {
        r = (await groupCards(film.id, name!, picked.map((n) => n.id), {
          layout: (layout as GroupLayout | undefined) ?? null,
          beside: beside && side ? { id: beside.id, side: side as GroupSide } : null,
        })).r
      } catch (err) {
        return die(err instanceof Error ? err.message : String(err))
      }
      const hint = smallGroupHint(r.members)
      out({ ...r, ...(hint ? { hint } : {}) }, () => {
        const g = r.frame
        console.log(`✓ ${r.created ? '新建' : '并进已有的'}组「${r.name}」（${r.id.slice(0, 8)}），现在 ${r.members} 张`)
        if (g) console.log(`  框 ${Math.round(g.x)},${Math.round(g.y)} ${Math.round(g.w ?? 0)}×${Math.round(g.h ?? 0)}`)
        if (hint) console.log(`  提醒：${hint}`)
        console.log(`  整组跑：pop node run ${r.id.slice(0, 8)}`)
      })
      return
    }

    case 'node tidy': {
      const film = needFilm(positionals[2])
      const cid = needCanvas(film.id, str('canvas'))
      ensureGraph(film.id, cid)
      const r = relayout(film.id, cid)
      out(r, () => console.log(`✓ 挪了 ${r.moved} 张卡、${r.frames} 个组框`))
      return
    }

    case 'edge ls': {
      const film = needFilm(positionals[2])
      const g = ensureGraph(film.id, needCanvas(film.id, str('canvas')))
      const nameOf = (id: string) => g.nodes.find((n) => n.id === id)?.name || id.slice(0, 8)
      out(g.edges, () => {
        if (!g.edges.length) return console.log(`「${film.title}」画布上还没有连线`)
        for (const e of g.edges) {
          console.log(`  ${e.id.slice(0, 8)}  ${nameOf(e.sourceId)} ${e.sourceHandle}→${e.targetHandle} ${nameOf(e.targetId)}`)
        }
        console.log('\n删一条：pop edge rm <边id>。第一列就是边 id。')
      })
      return
    }

    case 'edge add': {
      const film = needFilm(positionals[2])
      const from = needNode(str('from') ?? die('缺少 --from（上游节点）'), film)
      const to = needNode(str('to') ?? die('缺少 --to（下游节点）'), film)
      // 边落在**两端所在的那张画布**上，不看 --canvas —— 这条命令给的是两个具体的节点，
      // 它们自己就说明了在哪张纸上。跨画布连线由 applyOps 的端口/成环那套之外
      // 另一层守着（edges.create 认 source 的画布），这儿只把口径写明
      if (from.canvasId !== to.canvasId) die('这两张卡不在同一张画布上，连不了线')
      applyOps(film.id, [{
        op: 'addEdge',
        edge: {
          sourceId: from.id, sourceHandle: str('from-port') ?? 'out',
          targetId: to.id, targetHandle: str('to-port') ?? 'in',
        },
      }], { canvasId: from.canvasId })
      const e = edges.outgoing(from.id).find((x) => x.targetId === to.id)
      out({ edge: e }, () => console.log(`✓ ${from.name} → ${to.name}  边 ${e?.id.slice(0, 8) ?? ''}`))
      return
    }

    case 'edge rm': {
      const key = positionals[2] ?? die('缺少边 id（pop edge ls 或 pop node show 里第一列那个）')
      const all = films.list().flatMap((x) => edges.list(x.id))
      const hit = all.filter((e) => e.id === key || e.id.startsWith(key))
      /*
       * `applyOps` 的 removeEdge 找不到边是**静默 noop**（撤销栈要的语义），
       * 打错一位就会印一个假的 ✓ 出来。所以这儿自己先认一遍再发。
       */
      if (!hit.length) die(`找不到边「${key}」。pop edge ls <影片> 看有哪些`)
      if (hit.length > 1) die(`「${key}」对上了 ${hit.length} 条边，多写几位`)
      const e = hit[0]!
      applyOps(e.filmId, [{ op: 'removeEdge', id: e.id }])
      out({ removed: e }, () => console.log(`✓ 删了边 ${e.id.slice(0, 8)}`))
      return
    }

    /*
     * `pop canvas` —— 一部片里的几张画布。2026-08-28 补的，跟顶栏那颗下拉、
     * 画布 Agent 的 list_canvases / switch_canvas / create_canvas 同一轮
     * （CLAUDE.md「三个入口能力一致」）。
     *
     * **CLI 这头没有「当前画布」这个状态**，也不该有：一条命令跑完就退出，
     * 存一个「上次用的那张」在哪儿都是错的（存文件里两个终端会打架，存库里
     * 就成了所有者的全局单例）。所以这三个入口在这件事上天然不对齐：
     * 画布 Agent 和浏览器有绑定，CLI 每条命令自己带 `--canvas`。
     * 这一条差异是**想过之后留下的**。
     */
    /**
     * 官方人像素材库（domain/portraits.ts，10-19）：和 GET /api/portraits、画布 Agent 的 portrait_library 同一份。
     * CLI 是所有者本人，两类都看得见。放下来的卡只给国际档（intl-）视频卡当参考，下单时服务端换成 asset://。
     */
    case 'portrait list': {
      const k = str('kind')
      const items = visiblePortraits(null, k === 'preset' || k === 'authorized' ? k : undefined).map(portraitView)
      out({ items }, () => {
        if (!items.length) return console.log('库里还没有人像。超管在后台「人像库」登记（素材 ID + 预览）')
        for (const p of items) {
          console.log(`${p.id.slice(0, 8)}  ${p.name}  ［${p.kindLabel}］${p.tags.length ? '  ' + p.tags.join(' / ') : ''}`)
          for (const a of p.assets) console.log(`    ${a.id.slice(0, 8)}  ${a.mediaType}${a.label ? '  ' + a.label : ''}${a.durationSeconds ? `  ${a.durationSeconds.toFixed(1)} 秒` : ''}`)
        }
        console.log('\n放到画布：pop portrait place <影片> <人像 id> [素材 id…]  —— 只给国际档（intl-）视频卡当参考，不当首帧、不出图')
      })
      return
    }

    case 'portrait place': {
      const film = needFilm(positionals[2])
      const want = positionals[3] ?? die('缺少人像 id（pop portrait list 第一列，前 8 位也行）')
      const all = visiblePortraits(null)
      const p = all.find((x) => x.id === want || x.id.startsWith(want)) ?? die(`没有这个人像：${want}`)
      const assetIds = positionals.slice(4).map((x) => p.assets.find((a) => a.id === x || a.id.startsWith(x))?.id ?? die(`「${p.name}」下面没有素材 ${x}`))
      const made = placePortrait(film.id, p.id, null, { assetIds: assetIds.length ? assetIds : null, canvasId: needCanvas(film.id, str('canvas')) })
      out({ nodes: made }, () => {
        for (const n of made) console.log(`✓ ${n.id.slice(0, 8)}  ${n.name}（${n.mediaType}）`)
        console.log('  连进国际档视频卡当参考：pop edge add ' + film.title + ' <这张卡> <视频卡>。不花点；别的模型下单前会被拦')
      })
      return
    }

    /**
     * 公共资源库（domain/library.ts，10-24）：和 GET /api/library?q=、画布 Agent 的 public_library、首页 /library 同一份、同一套搜索。
     * 入库是另一件事（scripts/library/import.ts），不在 CLI 里。
     */
    case 'library ls': {
      const q = positionals.slice(2).join(' ')
      const r = librarySearch(q, Number(str('limit')) || 30)
      out(r, () => {
        if (!r.total) return console.log(q ? `库里没有「${q}」。换个写法（全名、作品名、拼音）再搜` : '资源库还是空的。入库：node scripts/library/import.ts <压缩包>')
        for (const x of r.items) console.log(`${x.id}  ${x.name}（${x.work}）${x.style ? '  ' + x.style : ''}`)
        if (r.total > r.items.length) console.log(`…共 ${r.total} 条，加 --limit 看更多，或者搜得再准一点`)
        console.log('\n放到画布：pop library place <影片> <id…> [--group 组名]  —— 不花点；是角色设定板，连进生成卡当参考，别当首帧')
      })
      return
    }

    case 'library place': {
      const film = needFilm(positionals[2])
      const ids = positionals.slice(3)
      if (!ids.length) die('缺少 id（pop library ls <词> 第一列）')
      const r = placeLibrary(film.id, ids, { canvasId: needCanvas(film.id, str('canvas')), group: str('group') ?? null })
      out(r, () => {
        for (const n of r.nodes) console.log(`✓ ${n.id.slice(0, 8)}  ${n.name}（${n.work}）`)
        for (const n of r.existing) console.log(`· ${n.id.slice(0, 8)}  ${n.name}  本来就在画布上，没再放`)
        if (r.group) console.log(`  打成一组：${r.group.name}`)
        console.log('  连进生成卡当参考：pop edge add ' + film.title + ' <这张卡> <生成卡>。不花点')
      })
      return
    }

    case 'canvas ls': {
      const film = needFilm(positionals[2])
      const list = canvases.list(film.id)
      const def = canvases.defaultId(film.id)
      out({ film: { id: film.id, title: film.title }, canvases: list }, () => {
        console.log(`「${film.title}」有 ${list.length} 张画布`)
        for (const c of list) {
          console.log(`  ${c.id.slice(0, 8)}  ${c.name}  ${canvases.nodeCount(c.id)} 张卡` +
            (c.id === def ? '   ← 不带 --canvas 时就是它' : ''))
        }
        console.log('\n对着某一张干活：任何 pop node / edge / skill use 命令加 --canvas <名字或 id>。')
      })
      return
    }

    case 'canvas add': {
      const film = needFilm(positionals[2])
      // 名字可以走位置参数也可以走 --name，跟 pop media dir add 一个手感
      const name = positionals[3] ?? str('name') ?? ''
      const c = canvases.create(film.id, name.slice(0, 60))
      out(c, () => {
        console.log(`✓ 「${film.title}」多了一张画布「${c.name}」（${c.id.slice(0, 8)}），空的`)
        console.log(`  往上摆卡：pop node add ${film.title} --type image --canvas ${c.name}`)
      })
      return
    }

    case 'canvas rename': {
      const film = needFilm(positionals[2])
      const id = needCanvas(film.id, positionals[3] ?? die('缺少要改名的画布（名字或 id）'))
      const name = (positionals[4] ?? str('name') ?? die('缺少新名字')).slice(0, 60)
      if (!name.trim()) die('名字不能是空的')
      const c = canvases.rename(id, name.trim())
      out(c, () => console.log(`✓ 改名成「${name.trim()}」`))
      return
    }

    case 'canvas rm': {
      const film = needFilm(positionals[2])
      const id = needCanvas(film.id, positionals[3] ?? die('缺少要删的画布（名字或 id）'))
      const c = canvases.get(id)!
      const n = canvases.nodeCount(id)
      // 卡会跟着一起没（外键 ON DELETE CASCADE），所以要么 --force 要么先看清楚
      if (n && !f.force) {
        die(`「${c.name}」上还有 ${n} 张卡，删了连卡带线一起没。确认就加 --force`)
      }
      const r = canvases.remove(id)
      if (!r.ok) die(r.reason!)
      out({ removed: c, nodes: n }, () => console.log(`✓ 删了画布「${c.name}」${n ? `，连带 ${n} 张卡` : ''}`))
      return
    }

    case 'status': {
      const film = needFilm(positionals[1])
      const rows = shotsWithArtifacts(film.id)
      const spend = artifacts.spend(film.id)
      const pending = artifacts.unfinished().filter((a) => a.filmId === film.id)
      out({ film, shots: rows, spend, pending }, () => {
        console.log(`「${film.title}」 ${film.logline}`)
        console.log(`模型：图 ${film.imageModel} / 草稿 ${film.draftVideoModel} / 成片 ${film.finalVideoModel}`)
        console.log(`规格：${film.aspectRatio} ${film.imageQuality} ${film.resolution}`)
        console.log(`进度：${rows.filter((r) => r.image).length}/${rows.length} 静帧，${rows.filter((r) => r.draft).length} 草稿，${rows.filter((r) => r.final).length} 成片`)
        console.log(`花费：${spend.points} 点`)
        // 游标 2026-08-26 搬去分镜表 md 的文件头了，这个字段不再有人写。
        // 留着这一行是**老数据兼容**：万一哪部片存过就还看得见（实测 0/33 部存过）。
        // 本机要看新游标，眼下只能进画布问莎莎 —— CLI 的文件读接口欠着
        if (film.progressCursor) console.log(`游标（旧字段）：${film.progressCursor}`)
        if (pending.length) console.log(`进行中：${pending.length} 个任务（pop resume 继续收）`)
      })
      return
    }

    case 'pick': {
      const id = positionals[1] ?? die('缺少产物 id')
      artifacts.select(id)
      const a = artifacts.get(id)
      out(a, () => console.log(`✓ 已采用 ${a?.kind}${a?.tier ? `/${a.tier}` : ''} v${a?.variant}`))
      return
    }

    case 'resume': {
      // 所有者手敲的命令，不吃接收失败后的自动退避
      const res = await resumeUnfinished({ onEvent, manual: true })
      out(res, () => console.log(`完成 ${res.length} 个`))
      return
    }


    /**
     * `pop file ls <片>` / `pop file cat <片> <路径>` —— Agent 工作区，**只读**。
     *
     * 补的理由和 HTTP 那条一样（见 `server.ts` 的 `films/:id/files`）：
     * 游标 2026-08-26 搬进分镜表 md 的文件头之后，这台机器上的所有者
     * **看不到画布 Agent 做到第几镜了**。`pop status` 印的那个 `progressCursor`
     * 是老字段，实测 0/33 部片写过，等于一直在印空。
     *
     * **没有 `pop file write`**，也不打算有：用户拍的板是「只有 Agent 能写」。
     */
    case 'file ls': {
      const film = needFilm(positionals[2])
      const rows = agentFiles.list(film.id)
      out(rows, () => {
        if (!rows.length) return console.log('工作区是空的（画布 Agent 还没在这部片里写过文件）')
        for (const f of rows) {
          console.log(`${f.path}  ${f.size} 字节`)
          // 分镜表的头三行白送 —— 游标就在里面。不解析格式，理由见 domain/files.ts
          if (f.path.startsWith('story_boards/')) {
            const head = headLines(agentFiles.read(film.id, f.path)?.content ?? '')
            if (head) console.log(`  ${head}`)
          }
        }
      })
      return
    }

    case 'file cat': {
      const film = needFilm(positionals[2])
      const f = readFilmFile(film.id, positionals[3] ?? die('缺少文件路径，例 story_boards/snow_store.md'))
      out(f, () => console.log(f.content))
      return
    }

    /**
     * `pop script-book show <剧本节点>` —— 剧本创作的产物卡。卡上只存目录，正文是工作区里那组 md，
     * 所以这条只印目录和作品状态，正文走 `pop file cat`。
     *
     * **写剧本不开这一面**（画布 Agent 的剧本创作模式是唯一入口）：它是一台带检查点、按集计费的
     * 对话状态机，CLI 上摆一份等于另写一套流程。本机的所有者要剧本就在画布上切「剧本创作」。
     */
    /**
     * `pop director ls` / `pop director show <角色>` —— 导演分镜的导演角色（官方七位 + 所有者自己建的）。
     * 画布上「导演分镜」那位 Agent 每轮装载的就是这份规则全文；本机要照某一位优化提示词，
     * 读了规则自己写，写回用 `pop node set <节点> --set prompt=… --set promptMode=manual`。
     * 导演分镜那套「建视频卡 + 出提示词卡 + 交回自由创作」的对话流程只在画布上。
     */
    case 'director ls': {
      const sub = users.owner()?.sub ?? die('这台机器还没有所有者，先跑一次 pop init')
      const list = directorRoles.list(sub)
      out(list, () => { for (const r of list) console.log(`${r.id}  ${r.name}${r.builtin ? '' : '（自己的）'}  ${r.description}`) })
      return
    }
    case 'director show': {
      const sub = users.owner()?.sub ?? die('这台机器还没有所有者，先跑一次 pop init')
      const key = positionals[2] ?? die('缺少角色 id 或名字，先 pop director ls')
      const r = directorRoles.get(sub, key) ?? directorRoles.bySkill(sub, key) ?? die(`没有这位导演角色：${key}`)
      out(r, () => { console.log(`导演角色 · ${r.name}（${r.id}）  ${r.description}\n`); console.log(r.rules) })
      return
    }

    case 'script-book show': {
      const n = needNode(positionals[2])
      if (n.type !== 'screenplay') die(`「${n.name || n.id.slice(0, 8)}」不是剧本节点（是 ${NODE_SPECS[n.type].label}）`)
      const sc = (n.data.script_content ?? {}) as { work_key?: string; vfs_paths?: { name: string; paths?: string[]; childrens?: { name: string; paths?: string[] }[] }[] }
      const sp = typeof n.data.sessionId === 'string' ? screenplaySessions.get(n.data.sessionId) : null
      const drafts = sc.work_key ? screenplayDraftPairs(n.filmId, sc.work_key) : []
      out({ id: n.id, name: n.name, workKey: sc.work_key ?? null, fileDesc: n.data.file_desc ?? '', toc: sc.vfs_paths ?? [],
        mode: sp?.mode ?? null, checkpoint: sp?.state.checkpoint ?? null, plan: sp?.state.plan ?? null, drafts }, () => {
        console.log(`剧本「${n.name}」（${n.id.slice(0, 8)}）${sc.work_key ? 'work_key ' + sc.work_key : '还没开写'}`
          + (sp ? `  ${sp.mode === 'adapt' ? '改编' : '原创'} · 检查点 ${sp.state.checkpoint || '—'}` : ''))
        for (const e of sc.vfs_paths ?? []) {
          if (e.paths?.[0]) console.log(`  ${e.name}  ${e.paths[0]}`)
          for (const c of e.childrens ?? []) if (c.paths?.[0]) console.log(`  ${e.name} › ${c.name}  ${c.paths[0]}`)
        }
        if (drafts.length) console.log(`  待审阅的修改 ${drafts.length} 份（在画布编辑器里接受 / 撤回）`)
        console.log(`  正文：pop file cat <影片> <路径>`)
      })
      return
    }

    /**
     * `pop zip <片> [--tier draft|final] [--out <路径>]` —— 把一部片打成一个包。
     *
     * 三个入口的第三处：HTTP 是 `GET /api/films/:id/zip`、画布 Agent 的 `download_film`
     * 给的就是那条链接，本机这条走同一个 `filmBundle`。补之前**对账表里记的是
     * `pop storage pull` ✅** —— 那件是所有者的全局恢复（要源站存储权限、拉的是整个
     * 桶），跟「把这一部片带走」不是一件事，记成同一格是记错了。
     *
     * 不打 `Content-Length`、不判 `zipTooBig`：那两道是给浏览器和公网带宽设的，
     * 本机写盘既不需要预先报大小，也没有「几百兆下崩了」这回事。
     */
    /*
     * `pop skill *` —— 2026-10-01 起只有文字型（一份 SKILL.md + 其余 .md）和官方指导型；图纸型下线（老数据不删，读不到也摆不了）。
     * 三处口径同一份：画布 Agent 那边有 Skill 助手聊着写，
     * CLI 的读者是所有者自己的 Claude Code，自己就能和他聊着写一份 md —— 所以这儿只给「存一份写好的」，不给助手。
     * 发布 / 收藏 / 删除照旧不开（理由同 08-26：那几件的读者是面板上点按钮的人）。
     */
    case 'skill ls': {
      const sub = users.owner()?.sub ?? null
      const scope = str('scope') ?? ''
      const q = positionals[2] ?? ''
      const KINDS = ['text', 'guidance'] as const
      const all = scope === 'mine'
        ? skills.mine(sub, [...KINDS])
        : scope === 'fav'
          ? skills.favorites(sub ?? '', [...KINDS])
          : skills.list(sub, { q, limit: 60, kinds: [...KINDS] })
      const low = q.toLowerCase()
      const rows = q && scope ? all.filter((x) => (x.name + x.slug + x.blurb).toLowerCase().includes(low)) : all
      out(rows, () => {
        if (!rows.length) return console.log(scope ? `${scope} 里没有 Skill` : '还没有 Skill')
        for (const x of rows) {
          const whose = x.builtin === 1 ? '内置' : x.ownerSub === sub ? '自己的' : '别人公开的'
          const files = Array.isArray((x.params as { files?: unknown[] }).files) ? (x.params as { files: unknown[] }).files.length : 0
          const shape = x.kind === 'guidance' ? '官方指导·画布会话级' : `SKILL.md${files ? ' + ' + files + ' 份' : ''}`
          console.log(`  /${x.slug.padEnd(20)} ${(x.name || '').padEnd(16)} ${x.output}  ${shape}  ${x.users} 人用过  ${whose}`)
        }
        console.log('\n看一条：pop skill show /<slug>（文字型印全文，照着做）')
      })
      return
    }

    case 'skill show': {
      const x = needSkill(positionals[2])
      if (x.kind === 'workflow') die(`《${x.name}》是图纸型 Skill，2026-10-01 起下线了，读不到也摆不了`)
      if (x.kind === 'text') {
        const c = textContentOf(x)
        out({ ...x, content: c }, () => {
          console.log(`《${x.name}》 /${x.slug}   文字型 · ${c.resultType}   ${x.users} 人 / ${x.uses} 次`)
          if (c.description) console.log(`  ${c.description}`)
          if (c.useScenario) console.log(`  什么时候用：${c.useScenario}`)
          if (c.inputType) console.log(`  要给它什么：${c.inputType}`)
          if (c.outputContent) console.log(`  它交出什么：${c.outputContent}`)
          if (c.files.length) console.log(`  其余文件：${c.files.map((f) => f.path).join('、')}（--json 里有全文）`)
          console.log(`\n${c.markdown}`)
        })
        return
      }
      const c = await check(x)
      out({ ...x, check: c }, () => {
        console.log(`《${x.name}》 /${x.slug}   官方指导 · ${x.category}   ${x.users} 人 / ${x.uses} 次`)
        if (x.blurb) console.log(`  ${x.blurb}`)
        console.log('  作用范围：画布 Agent 里引用后在当前会话持续生效；不摆节点、不自动生成')
        for (const n of c.notes) console.log(`  ⚠ ${n}`)
        console.log(`\n工作方式：\n${x.prompt}`)
        for (const m of x.guidance?.modules ?? []) {
          console.log(`\n【${m.name}｜${m.tasks.join('/')}】${m.summary ? `\n${m.summary}` : ''}\n${m.prompt}`)
        }
      })
      return
    }

    case 'skill use': {
      return die('图纸型 Skill 已经下线（2026-10-01），pop skill use 跟着撤了。文字型是一份说明书：pop skill show /<slug> 读全文照着做')
    }

    /*
     * pop skill save <SKILL.md 或 文件夹> --name … --blurb <一句话介绍> --scenario … --needs … --yields … [--type image|video|audio|text] [--cover <图片>]
     * 文件夹：根上要有 SKILL.md，其余 .md 一起收（最多 50 份、合计 1MB，同编辑弹窗）。校验和 HTTP 那条同一个函数。
     * --cover：封面（选填，只有图片 / 视频类型收，同网页那格），拷进 data/skill-covers/，和 HTTP 的 skillCoverIn 落在同一处。
     */
    case 'skill save': {
      const path = positionals[2]
      if (!path) die('缺少路径：一份 SKILL.md，或者一个根上有 SKILL.md 的文件夹')
      const abs = resolve(path!)
      const files: { path: string; content: string }[] = []
      let markdown = ''
      if ((await stat(abs).catch(() => null))?.isDirectory()) {
        let total = 0
        const walk = async (dir: string, rel: string) => {
          for (const e of await readdir(dir, { withFileTypes: true })) {
            const r = rel ? rel + '/' + e.name : e.name
            if (e.isDirectory()) { await walk(resolve(dir, e.name), r); continue }
            if (!/\.(md|markdown)$/i.test(e.name)) continue
            const text = await readFile(resolve(dir, e.name), 'utf8')
            total += Buffer.byteLength(text)
            if (/^skill\.md$/i.test(r)) markdown = text
            else files.push({ path: r, content: text })
          }
        }
        await walk(abs, '')
        if (total > 1024 * 1024) die('这个文件夹里的 .md 加起来超过 1MB 了')
        if (!markdown) die('文件夹根上没有 SKILL.md')
      } else {
        markdown = await readFile(abs, 'utf8').catch(() => '') || ''
        if (!markdown) die(`读不到 ${path}`)
      }
      const title = /^#\s+(.+)$/m.exec(markdown)?.[1]?.trim() ?? ''
      let cover: string | null = null
      const coverPath = str('cover')
      if (coverPath) {
        const type = str('type') ?? 'image'
        if (!COVER_TYPES.includes(type)) die('--cover 只给图片 / 视频类型的 Skill（--type image 或 video）')
        const src = resolve(coverPath)
        const head = await readFile(src).catch(() => null)
        if (!head || head.length > 10 * 1024 * 1024) die(head ? '封面图不能超过 10MB' : `读不到 ${coverPath}`)
        if (!/^\.(png|jpe?g|webp|gif)$/i.test(extname(src))) die('封面只收 png / jpg / webp / gif')
        const rel = `skill-covers/${randomUUID()}${extname(src).toLowerCase()}`
        await mkdir(resolve(config.dataDir, 'skill-covers'), { recursive: true })
        await copyFile(src, resolve(config.dataDir, rel))
        cover = '/media/' + rel
      }
      const { value, errors } = normalizeTextContent({
        name: str('name') ?? title, description: str('blurb') ?? '', useScenario: str('scenario') ?? '',
        inputType: str('needs') ?? '', outputContent: str('yields') ?? '', resultType: str('type') ?? 'image', markdown, files, cover,
      }, true)
      const bad = blockingErrors(errors)
      if (bad.length) die(bad.join('；') + '\n（--name 名称、--blurb 一句话介绍、--scenario 什么时候用、--needs 要给它什么、--yields 它交出什么）')
      const x = createTextSkill(users.owner()?.sub ?? '', value)
      out({ skill: x, notes: errors }, () => {
        console.log(`✓ 存了《${x.name}》 /${x.slug}：SKILL.md ${value.markdown.length} 字${value.files.length ? ' + ' + value.files.length + ' 份文件' : ''}`)
        for (const e of errors) console.log(`  ⚠ ${e}`)
        console.log('  私有 —— 只有自己看得见。想给别人用，去网页 Skill 面板里按发布')
      })
      return
    }

    case 'zip': {
      const film = needFilm(positionals[1])
      const tier = (str('tier') === 'final' ? 'final' : 'draft') as VideoTier
      const b = await filmBundle(film, tier)
      // 只有清单一个文件 = 什么都还没生成。写个空壳出去比报错更难查
      if (b.entries.length <= 1) {
        die(b.shots ? '这部片还没有任何静帧或视频可以打包' : '这部片还没有分镜，画布上也还没有任何卡跑出画面')
      }
      const name = b.shots
        ? `${zipSafe(film.title)}-${tier === 'final' ? '成片' : '草稿'}.zip`
        : `${zipSafe(film.title)}-画布${b.cards}张.zip`
      const dest = resolve(str('out') ?? name)
      const sink = createWriteStream(dest)
      await streamZip(sink, b.entries)
      await once(sink, 'close')
      const size = (await stat(dest)).size
      out({ path: dest, entries: b.entries.length, bytes: size, notes: b.notes }, () => {
        console.log(`✓ ${dest}`)
        console.log(`  ${b.entries.length} 个文件 / ${(size / 1048576).toFixed(1)} MB`
          + `（${b.shots ? `${b.shots} 镜` : `画布 ${b.cards} 张卡`}）`)
        for (const n of b.notes) console.log(`  · ${n}`)
      })
      return
    }

    case 'user ls': {
      const rows = users.list()
      /* 认证名单在这儿只是一个标记 —— 改它走 pop user certify。
         印出来是因为它是「他调得动哪些模型」的唯一线索，藏在另一条命令里等于没有 */
      const crt = new Set(certifiedUsers.list())
      out(rows.map((u) => ({ ...u, certified: u.role === 'owner' || crt.has(u.sub) })), () => {
        if (!rows.length) return console.log('还没有人登录过')
        for (const u of rows) {
          // 「钱从哪儿出」看 billing 不看 role —— 所有者也可以改成走内部余额
          const bal = `渠道结算（历史本地余额 ${u.credits} 点）`
          const c = crt.has(u.sub) ? '  【已认证】' : ''
          console.log(`${u.role === 'owner' ? '★' : ' '} ${u.username || '(无用户名)'}  ${bal}  已用 ${artifacts.spendByUser(u.sub)} 点  ${u.sub}${c}`)
        }
      })
      return
    }

    // 手工发点：走在充值之外的后门，用来补偿或试用，不经过订单也不留支付记录
    case 'user credit': {
      die('开源站不提供本地点数充值或人工发点；请到所选模型渠道管理余额。历史余额保持不变。')
      return
    }

    /**
     * 把失败任务扣掉的点数退回去。
     *
     * 平时用不上 —— 从「失败当场退」上线那天起，新的失败在管线里就退干净了。
     * 它是给两种情况准备的：**补上线之前欠的老账**（有位用户那 168 点就是这么退的），
     * 以及万一哪次退款没跑成（进程被打断在扣款和退款之间）时的兜底。
     *
     * **默认只看不动。** 移动别人余额这种事不该是敲错一个命令的后果，
     * 加 `--run` 才真退。幂等在 `claimRefund` 那条 UPDATE 上，重复跑不会退两次。
     */
    case 'refund': {
      const who = positionals[1]
      const sub = who
        ? (users.list().find((x) => x.sub === who || x.username === who) ?? die(`找不到用户「${who}」`))!.sub
        : undefined
      const owed = artifacts.owedRefunds(sub)
      const doIt = Boolean(flags.run)
      let total = 0
      const done: { id: string; username: string | null; points: number }[] = []
      for (const a of owed) {
        const u = a.userId ? users.get(a.userId) : null
        if (!doIt) {
          total += a.points ?? 0
          done.push({ id: a.id, username: u?.username ?? null, points: a.points ?? 0 })
          continue
        }
        const back = refund(a)
        if (back) { total += back; done.push({ id: a.id, username: u?.username ?? null, points: back }) }
      }
      out({ ran: doIt, count: done.length, points: Math.round(total * 100) / 100, items: done }, () => {
        if (!owed.length) return console.log('没有该退没退的 —— 失败的任务都已经退干净了')
        for (const d of done) console.log(`  ${d.username ?? '(无名)'}  ${d.points} 点  ${d.id}`)
        console.log(doIt
          ? `✓ 已退回 ${done.length} 笔，共 ${Math.round(total * 100) / 100} 点`
          : `以上 ${done.length} 笔共 ${Math.round(total * 100) / 100} 点该退没退。确认无误就加 --run 真退`)
      })
      return
    }

    /**
     * 计费口径。`popx` = 花部署绑定的那个 PopX 账户（老的所有者行为），
     * `credits` = 跟普通成员一样扣内部余额。
     *
     * 为什么单独一列而不是改 role：role 那一列管的是**权限**（能不能看别人的片子、
     * 能不能进成员页、认领无主数据），跟钱从哪儿出是两件事。
     * 2026-08-27 用户拍板「只改充值这条路线，别改他别的权限」，这条命令就是那句话的落点。
     *
     * 切到 credits 之前先看一眼余额：0 点的号切过去下一次生成就 402，
     * 要补点数用 `pop user credit <用户名> --add <点数>`（那条现在也按 billing 判）。
     */
    case 'user billing': {
      die('开源站统一由所选渠道结算，不再切换本地计费口径。历史记录保持不变。')
      return
    }

    /**
     * 认证名单（用户口中的「白名单」）。标了之后，他才调得动后台标成
     * 「仅认证用户」的那几个模型 —— 三个入口一视同仁（真闸在 domain/models.ts
     * 的 assertUsable，挂在两个 produce* 上，画布自己建卡和让莎莎跑走的是同一条路）。
     *
     * **跟后台权限是两条不相干的轴**：这条命令一个字都不碰他能进哪几个页。
     * 后台那颗按钮（权限页「设为认证」）和这条命令改的是同一张表。
     *
     * 超管不用标 —— 他天生算（isCertified 里判 role，不进表），标了也只是多一行死数据。
     */
    case 'user certify': {
      const who = positionals[2] ?? die('缺少用户名或 sub')
      const off = Boolean(flags.off)
      const u = users.list().find((x) => x.sub === who || x.username === who) ?? die(`找不到用户「${who}」，他得先登录过一次`)
      if (u!.role === 'owner') die('所有者天生就是认证用户，不用标')
      certifiedUsers.set(u!.sub, !off)
      out({ sub: u!.sub, username: u!.username, certified: !off }, () =>
        console.log(off
          ? `✓ ${u!.username} 已收回认证 —— 标了「仅认证用户」的模型他从此调不动，会被告知「仅供认证用户」`
          : `✓ ${u!.username} 已认证 —— 标了「仅认证用户」的模型他调得动了`))
      return
    }

    /**
     * 每日上限。用户自己在接入页也能改，这条是所有者的兜底 ——
     * 有人的令牌泄漏了在烧点数时，不用等他上线自己去点。
     */
    case 'user cap': {
      die('本地点数额度已停用；请在所选模型渠道管理预算。历史记录保持不变。')
      return
    }

    /**
     * 令牌。所有者视角的三件事：谁有令牌、给谁补发一条、把谁的吊销掉。
     *
     * `new` 会**明文打出令牌**，因为这是它唯一一次能被看到的机会（库里存的就是明文，
     * 但补发的场景是「用户看不到接入页」，只能由所有者转交）。别把这行输出贴进日志或工单。
     */
    case 'token ls': {
      const rows = users.list().flatMap((u) => {
        const t = tokens.current(u.sub)
        return t ? [{ username: u.username, sub: u.sub, createdAt: t.createdAt, lastUsedAt: t.lastUsedAt }] : []
      })
      out(rows, () => {
        if (!rows.length) return console.log('还没有人生成过令牌')
        const when = (t: number | null) => (t ? new Date(t).toLocaleString('zh-CN') : '从未用过')
        for (const r of rows) {
          console.log(`${(r.username || r.sub).padEnd(18)} 发于 ${new Date(r.createdAt).toLocaleString('zh-CN')}  上次 ${when(r.lastUsedAt)}`)
        }
      })
      return
    }

    case 'token new': {
      const who = positionals[2] ?? die('缺少用户名或 sub')
      const u = users.list().find((x) => x.sub === who || x.username === who) ?? die(`找不到用户「${who}」，他得先登录过一次`)
      const t = tokens.issue(u!.sub) // 一人一条，旧的就此失效
      out(t, () => {
        console.log(`✓ ${u!.username} 的新令牌（旧的已失效）：\n\n  ${t.id}\n`)
        console.log('这一串等同于他的账号密码，当面或私信转交，别留在日志和工单里。')
      })
      return
    }

    case 'token revoke': {
      const who = positionals[2] ?? die('缺少用户名或 sub')
      const u = users.list().find((x) => x.sub === who || x.username === who) ?? die(`找不到用户「${who}」`)
      const n = tokens.revokeAll(u!.sub)
      out({ revoked: n }, () => console.log(n ? `✓ 已吊销 ${u!.username} 的令牌` : `${u!.username} 本来就没有有效令牌`))
      return
    }

    /**
     * 云端归档。四件事：补传、回灌、对账、看用量。
     *
     * 平时不用管 —— 生成完自动传，`/media` 本地缺失通过源站鉴权恢复。
     * 这几条是给三种时候用的：这个功能上线前的老产物、换过容器之后、以及查「云上到底有什么」。
     */
    case 'storage status': {
      const s = await storageStatus();out(s,()=>console.log(s.supported ? '源站声明支持归档（尚不代表真实云写入已验证）' : s.reason));return
    }
    case 'storage migrate': {
      const result = flags.apply ? await applyStorageMigration((path,ok,i,total)=>{if(!asJson)console.log(`${ok?'✓':'✗'} [${i}/${total}] ${path}`)}) : await previewStorageMigration()
      out(result,()=>console.log(JSON.stringify(result,null,2)));return
    }
    case 'storage restore': {
      const key=positionals[2] ?? die('缺少本地逻辑路径，例如 uploads/<用户>/<文件>')
      const result=await restoreObject(key,Number(str('days')||1),str('tier')||undefined)
      out(result,()=>console.log(JSON.stringify(result)));return
    }
    case 'storage restore-status': {
      const result=await restoreStatus(positionals[2] ?? die('缺少本地逻辑路径'));out(result,()=>console.log(JSON.stringify(result)));return
    }
    case 'storage rm': {
      const key=positionals[2] ?? die('缺少本地逻辑路径')
      if(str('yes-delete')!==key)die('显式删除云端所有内容版本需 --yes-delete <同一路径>；本地缓存清理请用清理命令')
      await storageRemove(key);out({deleted:true,key,localDeleted:false},()=>console.log('源站对象已删除；本地文件保留'));return
    }
    case 'storage sync': {
      if (!flags.apply) {
        const plan=await previewStorageMigration();out(plan,()=>console.log(JSON.stringify(plan,null,2)));return
      }

      if (!config.storageReady) die('请在后台配置私有源站 skey（storage:read / storage:write），并确认源站 storageArchive 已启用')
      const r = await applyStorageMigration((rel, ok, i, total) => {
        if (!asJson) console.log(`  ${ok ? '✓' : '✗'} [${i}/${total}] ${rel}`)
      })
      out(r, () => console.log(`✓ 传了 ${r.uploaded} 个，失败 ${r.failed} 个，本来就在云上的 ${r.skipped} 个`))
      return
    }

    case 'storage pull': {
      if (!config.storageReady) die('请在后台配置私有源站 skey（storage:read / storage:write），并确认源站 storageArchive 已启用')
      const r = await restore(positionals[2] ?? '', (key, ok, i, total) => {
        if (!asJson) console.log(`  ${ok ? '✓' : '✗'} [${i}/${total}] ${key}`)
      })
      out(r, () => console.log(`✓ 拉回 ${r.pulled} 个，失败 ${r.failed} 个，本地已有的 ${r.skipped} 个`))
      return
    }

    /** 对账：云上有什么、本地账本记了什么、盘上还差什么。三边不一致时看这个 */
    case 'storage ls': {
      if (!config.storageReady) die('请在后台配置私有源站 skey（storage:read / storage:write），并确认源站 storageArchive 已启用')
      const prefix = positionals[2] ?? ''
      const remote = await storageList(prefix ? 'files/' + prefix : '')
      const ledger = storedFiles.keys()
      const disk = new Set(await localFiles())
      const rows = remote.map((o) => {
        const mapping = storedFiles.all().find(r=>r.objectId===o.id)
        return {
        objectId:o.id,state:o.state,key: o.key,
        size: o.size ?? 0,
        inLedger: !!mapping,
        onDisk: !!mapping && disk.has(mapping.key),
      }})
      out(rows, () => {
        if (!rows.length) return console.log(prefix ? `云上没有 ${prefix} 开头的对象` : '云上还没有任何对象')
        for (const r of rows) {
          const mb = (r.size / 1024 / 1024).toFixed(2).padStart(7)
          console.log(`${mb} MB  ${r.onDisk ? '本地有' : '本地无'} ${r.inLedger ? '  ' : '账外'}  ${r.key}`)
        }
        const orphan = [...disk].filter((k) => !ledger.has(k)).length
        console.log(`\n云端 ${rows.length} 个；盘上 ${disk.size} 个，其中 ${orphan} 个还没传（pop storage sync 补）`)
      })
      return
    }

    case 'storage usage': {
      if (!config.storageReady) die('请在后台配置私有源站 skey（storage:read / storage:write），并确认源站 storageArchive 已启用')
      const u = await storageUsage()
      const local = storedFiles.total()
      out({ remote: u, ledger: local }, () => {
        console.log(`本地账本：${local.files} 个文件 / ${(local.bytes / 1024 / 1024).toFixed(2)} MB`)
        console.log(`源站工作空间登记用量：${JSON.stringify(u)}`)
      })
      return
    }

    default:
      console.log(HELP)
      process.exit(group ? 1 : 0)
  }
}


const HELP = `PopxTV —— 影片工作台

  pop models [--all]                            可用模型与点率（--all 连后台停用的一起印）
  pop models recommend "<这一镜>" [--needs a,b] [--priorities x,y] [--duration 秒] [--ratio 16:9] [--limit 3]
    [--mode 输入模式] [--images N] [--videos N] [--audios N] [--resolution 档位] [--audio true/false]
    [--steps N] [--variant ID] [--seed N] [--negative-prompt 文本] [--web-search true/false]
    [--watermark true/false] [--auto-duration true/false] [--prompt-length N] [--model ID] [--exclude-models ID,ID]
                                                只读匹配精确参数；能力适配不证明渠道健康，不自动跑样片
  pop asset add --film <项目> --kind character|location|prop|style --name 林夏 --desc "..." [--ref 图.png]
  pop asset set 林夏 --film <项目> --desc "..."  改项目资产（跨项目源资产会硬拦）
  pop asset portrait 林夏 --film <项目> [--model ...]  出一页多视角设定图当参考图
  pop asset ls --film <项目> [--kind character]  只列本项目资产（--shared 共享库；--all 管理清单）
  pop asset share 林夏 --film <项目> [--off]      发布到／移出共享资产库
  pop asset import <共享资产id> --film <项目>     显式导入成项目独立副本
  pop asset detach 林夏 --film <项目>            只断本项目引用，不改源资产
  pop asset rm 林夏 --film <项目>                删项目资产（有引用会拦；定妆照不删）
  pop media ls [--dir <夹|root>]                 素材库：留着换片再用的那些文件（跟资产是两回事）
  pop media add <路径> [--name ...] [--dir ...]  存进素材库（不拷文件、不花钱，记的是同一条路径）
  pop media import <链接> [--name ...] [--dir ...]  从 B 站 / 小红书 / YouTube 的页面地址或直链抓一份回来，落盘并存进库
  pop media mv <素材id> <夹|root>                挪到别的文件夹
  pop media rm <素材id>                          从库里拿掉（盘上的文件留着）
  pop media dir ls|add <名字>|rm <夹>            素材文件夹（最多两层）
  pop film new --title 雨夜 [--logline ...] [--style 王家卫式] [--ratio 16:9] [--quality 2K]
                            [--image-model ...] [--draft-model ...] [--final-model ...]
  pop film set <影片> [--title ...] [--style ...|none] [--ratio 9:16] [--image-model ...|'']
                            改建好之后的配置，只影响之后的生成
  pop film ls [--deleted]                        --deleted 列回收站：删掉的工程库里留着，只有所有者看得到
  pop film restore <影片|id>                     把回收站里那一部放回片主的账号（后台同一件事只有超管按得动）
  pop film copy <影片> [--to <账号>]             复制一份给自己或指定账号；资产绑定/运行状态/成片不跟着走
  pop film purge <影片|id> --yes-delete <片名>   **真删**，只清回收站里的，盘上和云上一起清，按完变不回来
  pop storyboard set <影片> --file shots.json    按镜号就地写；多的长新镜头，少的连节点一起删
  pop shot ls <影片>
  pop shot set <影片> <镜号> --lighting "..." --plot "..." [--angle 仰视] [--camera 推镜]
                            [--prop 雨伞 --prop 咖啡杯] [--ref-image 构图参考.png]
  pop prompt <影片> <镜号>                       看组装后的完整提示词
  pop prompt <影片> <镜号> --set-image "..."     直接改这一镜的最终提示词（0 点；--set-video 改运动那段）
  pop compose <影片> [--shots 1,2] [--dry]       用模型把提示词写成成品（按用量计费，不出图）
  pop compose <影片> [--shots 1,2] --merge       同上，但手编改过的那几镜原样留着
  pop compose <影片> [--shots 1,2] --revert      退回免费的自动拼接档（0 点）
  pop compose <影片> --agent 媞米                 换个助手跑这一发（名字，打错了直接报错不替你挑）
  pop still <影片> [--shots 1,2] [--force]       出静帧（便宜，随便重抽）
  pop playbook                                   有哪些玩法（三视图/故事板/光影校正…）
  pop playbook <影片> <玩法> --from <镜号|资产名> [--brief "演什么"] [--resolution 2K] [--dry]
                                                 照着一张图再画一张，源图不动
  pop motion <影片> --tier draft [--dry]         静帧转视频（贵；--dry 只看估算）
  pop assemble <影片> [--tier final]             ffmpeg 拼成片
  pop edit-video <影片> --brief "…" [--node <素材> …] [--clip <智能剪辑卡>]
                                                 一句话剪智能剪辑卡：排段、转场、配乐、原声音量，导出并验收
  pop edit crop <节点id> [--x 0 --y 0 --w 720 --h 1080] [--from 1.5 --to 6]
  pop edit desub <节点id> [--x 560 --y 945 --w 800 --h 110]   四个都给=框选擦除(0点)；都不给=模型找(花钱)
                                                 裁画面 / 截时间，两件可只做一件。0 点
  pop edit sub <节点id> --file cues.json [--font-size 48] [--margin-bottom 60]
                                                 烧字幕。cues.json = [{"start":0,"end":3,"text":"…"}]
  pop edit xfade <节点id> <节点id> [...] [--duration 0.5] [--transition fade]
                                                 加转场接成一条（和 assemble 的硬切是两件事）
  pop edit frames <节点id> [--at first,last,2.5]  抽帧落成 image 节点（接镜用）
  pop node types [<类型>]                        画布上有哪几种卡、各自 --set 认哪些键
  pop node lenses                                常用运镜 23 条（中文名 + 真送给模型的那句英文）
  pop portrait list [--kind preset|authorized]   官方人像素材库（数字人 / 真人素材），只给国际档视频卡当参考
  pop portrait place <影片> <人像> [素材…]        放到画布上，一条素材一张卡（不花点）
  pop library ls [词…] [--limit 30]              公共资源库（动漫角色设定板），按名字 / 作品搜，拼音、错别字都认
  pop library place <影片> <id…> [--group 名]     放到画布上，多张打成一组（不花点）
  pop canvas ls <影片>                           这部片有几张画布、各自几张卡
  pop canvas add <影片> [<名字>]                 再开一张空的（不填名字叫「画布 N」）
  pop canvas rename <影片> <画布> <新名字>
  pop canvas rm <影片> <画布> [--force]          删一张（上面还有卡就必须 --force，连卡带线一起没）
                            下面碰画布的命令都收 --canvas <名字或 id>，不给 = 第一张
  pop node ls <影片> [--type image,video] [--name 便利店] [--canvas 分镜纸]
                            画布目录（id 前 8 位、位置、有没有画面）；--name 按卡名模糊找
  pop node show <节点> [<节点> ...]              一张卡的全部参数、入边出边（边 id 只有这儿给）
                                                 可以一次给几个 id
  pop node add <影片> --type image [--name 雨夜] [--set prompt="..."]
                            [--wire 林夏 --wire 街道] [--near <老卡>] [--parent <组>] [--canvas 分镜纸] [--run]
                                                 建一张卡；--wire 是「从谁连一条边进来」
  pop node smart-cut-preset <节点> --mode <模式>  补入缺失的参考示例素材
  pop node smart-cut-task <节点>  读取已验证的智能剪辑工作流，交给 AI 执行
  pop node analyze-media <节点> [--speech]  测量静音/能量起点，可识别语句时间戳
  pop node timeline <节点> [--file timeline.json] [--run]  查看/保存时间线，可直接导出（零模型点数）
  pop node set <节点> [--set prompt="..."] [--name ...] [--x 100 --y 200] [--parent <组>]
  pop node rm <节点>                             删卡（连着的边一起没，出过的图还在）
  pop node run <节点|组> [--dry]                 跑这张卡；给组 id 就整组跑（组里已有画面的跳过）；跑完报实扣
  pop make3d <描述 | 图片…> [--for 场景] [--to 交付] [--anim idle,walk] [--height 米] [--faces 20000,7000] [--film <影片>] [--node <空 3D 卡>] [--name 名] [--dry]
                                                 一次做一个 3D 资产：按场景跑完整条（生成 → 绑骨 / 动作 / 减面 → 转格式），印交付文件、面数、高度、朝向和验收图；
                                                 场景 / 交付见 pop models 末尾；不给 --film 放进《3D 资产》；--node 在画布上那张空 3D 卡上做、不另建；--dry 只看计划
  pop node group <影片> <组名> <卡> [<卡> ...]   收成一个组，**按名字幂等**（同名就并进去）
  pop script show <脚本卡>                       镜头行和资产（--json 拿全量，改完整份送回 set）
  pop script set <脚本卡> --file card.json       存盘：{ rows?, assets?, styleDescription?, title? }，rows 整份替换
  pop script compose <脚本卡> [--rows 1,3] [--assemble]  写分镜提示词；--assemble 免费拼接，默认智能合成按用量计费
  pop script storyboard <脚本卡> [--rows 1,3] [--model …] [--ratio 16:9] [--quality 2K] [--run]
                                                 按镜头行建分镜图组；--run 逐张跑（没点名=已有图的跳过）
  pop node tidy <影片> [--canvas 分镜纸]         这张画布重新排一遍
  pop edge ls <影片> [--canvas 分镜纸]           谁连谁，第一列是边 id
  pop edge add <影片> --from <上游> --to <下游> [--from-port out --to-port in]
  pop edge rm <边id>
  pop status <影片>
  pop pick <产物id>                              采用某一版重抽结果
  pop resume                                     继续收未完成的任务
  pop zip <影片> [--tier final] [--out 路径]     打包带走（有分镜按镜装，没分镜按画布上的卡装）
  pop file ls <影片>                             画布 Agent 的工作区有哪些文件（分镜表连头三行一起印，游标在里面）
  pop file cat <影片> <路径>                     看一份的全文，例 story_boards/snow_store.md
  pop script-book show <剧本节点>                剧本创作产物的目录和状态（正文用 file cat 读；写剧本在画布上切「剧本创作」）
  pop director ls                               导演分镜的导演角色（官方七位 + 自己建的）
  pop director show <角色 id 或名字>              那一位的规则全文（写提示词照它，写回用 node set）
  pop skill ls [<搜什么>] [--scope mine|fav]     现成的 Skill（文字型说明书 + 官方指导）
  pop skill show </slug 或 id>                   文字型印 SKILL.md 全文 + 三栏；官方指导印规则
  pop skill save <SKILL.md 或文件夹> --blurb ... --scenario ... --needs ... --yields ... [--name ... --type image --cover 图片]  存一条文字型（默认私有）
  pop user ls                                    登录过的人、角色、余额、已用点数
  pop user certify <用户名> [--off]              认证名单：标了才调得动「仅认证用户」的模型（不动后台权限）
  pop refund [用户名] [--run]                    退回失败任务扣掉的点（默认只看不动，加 --run 才真退）
  pop token ls                                  谁有令牌、上次什么时候用的
  pop token new <用户名>                         补发令牌（打印明文，旧的立刻失效）
  pop token revoke <用户名>                      吊销令牌
  pop storage status                            检查源站协议、storageArchive 和存储 scopes
  pop storage migrate [--apply]                 默认预览；显式执行前备份映射，不删原文件或旧云副本
  pop storage sync [--apply]                    同 migrate，默认预览
  pop storage restore <路径> [--days 1]          请求冷归档恢复（不自动下单）
  pop storage restore-status <路径>             查询冷归档恢复状态
  pop storage rm <路径> --yes-delete <路径>     显式删除云端对象各版本，保留本地
  pop storage pull [前缀]                        把云上有、本地没有的拉回来（换过容器之后用）
  pop storage ls [前缀]                          云上有什么、哪些本地也有、哪些还没传
  pop storage usage                             用量对账

任何命令加 --json 输出结构化结果（给 Claude Code 用）。
数据目录：${config.dataDir}`

main().catch((err: unknown) => {
  if (err instanceof SourceError) {
    console.error(asJson ? JSON.stringify(err.toJSON()) : `✗ ${err.code}：${err.message}${err.requestId ? ' · requestId ' + err.requestId : ''}`)
    process.exit(1)
  }
  console.error(`✗ ${err instanceof Error ? err.message : String(err)}`)
  process.exit(1)
})
