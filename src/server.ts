import { prepareUsageNames } from './domain/usage-names.ts'
import { startArchiveQueue } from './archive.ts'
import { copyCanvas } from './domain/canvas-copy.ts'
import { filmAccess } from './domain/film-access.ts'
import { cannotLogin, ensurePreview, previewOwner, previewShareOf } from './domain/tvshow-preview.ts'
import { shareFeatured } from './domain/share-featured.ts'
import { checkShareMeta, shareMeta, TV_ACTIVITIES } from './domain/share-meta.ts'
import { etaFor } from './domain/eta.ts'
import { isMinimaxSkill, minimaxOrder } from './domain/minimax-skills.ts'
import { isOfficialTextSkill, officialTextOrder } from './domain/official-text-skills.ts'
import { isOssSkill, ossAuthor, ossOrder } from './domain/oss-skills.ts'
import { genLook, genLookPayload } from './domain/gen-look.ts'
import { agentCharges, agentRateCard } from './domain/agent-billing.ts'
import {
  screenplaySessions, patchState as patchScreenplayState, buildToc as buildScreenplayToc,
  draftPairs as screenplayDraftPairs, removeFile as removeScreenplayFile, cloneScreenplayWork,
} from './domain/screenplay.ts'
import { bindScreenplayWork, screenplayFileCards } from './domain/screenplay-agent.ts'
import { adminFilmDetail, adminFilmList } from './domain/admin-films.ts'
import { directorRoles, directorSessions, directorShown, DIRECTOR_PRESET_AVATARS, ROLE_DESC_MAX, ROLE_NAME_MAX, ROLE_RULES_MAX } from './domain/director-mode.ts'
import { startDirectorSession } from './domain/director-agent.ts'
import { loadOmniSkill, readOmniSkillFile } from './domain/omni-skills.ts'
import { extractManuscript, isZipName, listManuscriptZip, MANUSCRIPT_MAX_BYTES, mergeManuscriptZip } from './domain/manuscript.ts'
import SCREENPLAY_PRESETS from './domain/screenplay-presets.json' with { type: 'json' }

/**
 * 「选择剧本模型」下拉里这条会话眼下是哪一项 —— 就是后台「助手」那一批里的哪一位（助手 id）。
 *
 * 2026-10-08 用户拍板：剧本创作、导演分镜和自由创作同一批助手、同一套收费，管理员改了三处一起变。
 * 原来这颗下拉有一份自己的写死清单（豆包 Seed 2.1 Turbo / DeepSeek V4 Flash，09-30），已删。
 * 按会话存的型号 + 分组反查；对不上的老会话（还挂在那两条上）跟 `agentOf` 一样当默认那位。
 */
function scriptModelKey(model?: string | null, groupName?: string | null): string {
  return agentPersonaFor(model ?? '', groupName ?? '').id
}

/** 剧本创作会话下发给前端的那一格（不是剧本会话就是 null） */
function screenplayShown(sessionId: string) {
  const sp = screenplaySessions.get(sessionId)
  if (!sp) return null
  const s = agentSessions.get(sessionId)
  return {
    mode: sp.mode, nodeId: sp.nodeId, workKey: sp.workKey, checkpoint: sp.state.checkpoint ?? '',
    title: sp.state.title ?? '', autoConfirm: sp.state.autoConfirm === true, sourceName: sp.state.sourceName ?? '',
    scriptModel: scriptModelKey(s?.model, s?.groupName), styleImage: sp.state.styleImage ?? '',
  }
}
import {directorDraftInstructions,parseDirectorDraft,listDirectorDrafts,startDirectorDraft,findDirectorDraft,findDirectorDraftRequest,publicDirectorDraft,directorDraftImport,rememberDirectorDraftImport} from './domain/director-generation.ts'
import { startAudioSeparation, listAudioSeparationJobs, cancelAudioSeparationJob, resumeAudioSeparationJobs } from './domain/audio-separation.ts'
import { audioSeparationAvailable } from './pipeline/audio-separation.ts'
import { createVideoDepthDraft, confirmVideoDepth, cancelVideoDepth, listVideoDepthJobs, publicDepthJob, resumeVideoDepthJobs, updateLocalVideoDepth, saveLocalVideoDepth } from './domain/video-depth.ts'
import { createImageDepthDraft, confirmImageDepth, cancelImageDepth, listImageDepthJobs, publicImageDepthJob, resumeImageDepthJobs, updateLocalImageDepth, saveLocalImageDepth } from './domain/image-depth.ts'
import { createEnhanceDraft, listVideoEnhance, quoteEnhance, confirmEnhance, refreshEnhance, resumeVideoEnhanceJobs } from './domain/video-enhance.ts'
import { enhanceConfig, probeMediaProxy } from './gateway/client.ts'
import { sourceMediaRoute } from './api/source-media.ts'
import { channelOf } from './credentials.ts'
import { aiChannelStatus } from './domain/ai-channel-status.ts'
import { dismissOnboarding, llmConfigurationError, onboardingStatus } from './domain/onboarding.ts'
import { MEDIA_UNAVAILABLE } from './source/media.ts'
import { cachedSourceModels, sourceModelCatalog } from './source/catalog.ts'
import { sourceSnapshotStatus } from './source/snapshot.ts'
import { nextSourceModelCheck } from './gateway/availability.ts'
import { browserDepthAvailable, browserDepthAsset } from './pipeline/video-depth-browser.ts'
import { landBrowserSeparation } from './domain/edit.ts'
import { editAudioNode,replaceAudioNode } from './domain/audio-edit.ts'
import { ToolPreflightError } from './domain/tool-execution.ts'
import { EraseTargetNotFound, EraseDetectionFailed, eraseTarget } from './pipeline/desub.ts'
import { audioSource } from './domain/audio-edit.ts'
import { validateAudioEdit } from './pipeline/audio-edit.ts'
import {decodeSplatFile} from './web/director-splat-data.js'
import { DIRECTOR_ASSETS, directorBinary } from './web/director-assets.ts'
import QRCode from 'qrcode'
import { directorPhones } from './domain/director-phone.ts'
import {directorIceServers} from './domain/director-ice.ts'
import { validateDirectorGlb } from './domain/director-glb.ts'
import { DIRECTOR_MODEL_MAX_BYTES, glbAnimations, model3dLineage, placeModel3dInScene } from './domain/director-model3d.ts'
import { validateDirectorPmx } from './domain/director-pmx.ts'
import {validateDirectorTexture} from './domain/director-texture.ts'
import { usageAnalysis } from './domain/usage-analysis.ts'
import { financeReport, financeCsv } from './domain/finance.ts'
import { profitByUser, saveProfitSettings } from './domain/finance-profit.ts'
import { memberInsights } from './domain/member-insights.ts'
import { billingReport, billingCsv } from './domain/billing.ts'
import { deliveries } from './domain/agent-delivery.ts'
import { RELEASE_VERSION, releaseGate } from './release.ts'
import {mediaScheduler, mediaValidationScheduler} from './gateway/media-scheduler.ts'
import { resultDeliveryProgress } from './pipeline/result-delivery.ts'
import { createHash, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { closeSync, copyFileSync, createReadStream, createWriteStream, existsSync, mkdirSync, openSync, readFileSync, readSync } from 'node:fs'
import { copyFile, mkdir, readdir, readFile, rename, rm, stat, truncate, writeFile } from 'node:fs/promises'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { basename, extname, relative, resolve } from 'node:path'
import { brotliCompressSync, constants as ZLIB, gzipSync } from 'node:zlib'
import { archive, cloudCurrent, cloudLocal, DERIVED, localize, localizeAll, present, purgeFilmFiles, queueArchive, shipDerived } from './archive.ts'
import { startLocalSweeper, touchCache, touchLocal } from './local-cache.ts'
import { keyOf as storageKeyOf, pull as storagePull, storageStatus, archiveStatus } from './gateway/storage.ts'
import { storedFiles } from './db/index.ts'
import { Readable } from 'node:stream'
import { config, paths } from './config.ts'
import { defaultHost, isLoopbackHost, requireSetup } from './mode.ts'
import { standaloneLogin } from './auth/standalone.ts'
import { handleSetup } from './setup/index.ts'
import { handleSourceApi } from './api/source.ts'
import { credentialsRoute } from './auth/credentials-route.ts'
import { loadProviderPlugins } from './gateway/load-providers.ts'
import {
  admins, agentFiles, agentFreeUsage, agentList, agentMessages, agentPersonas, agentSessionGuidance, agentSessions, artifactCandidateOrder, artifactCandidates, artifacts, assets, canvases, canvasToolPrefs, certifiedUsers, aiDefaults, db, defaultAudioModel, defaultModels, edges, voiceFavorites, expandModel, films, folders, graphReplays, groups, idem, modelPrefs,
  llmSpend, mediaAssets, mediaFolders, mediaPrimary, mediaTags, nodes, oauthFlows, officialStyles, orders, portraits, protectedUsers, userRemarks, sessions, shares, shots,
  shotsWithArtifacts, skillDrafts, skills, tokens, users, agentGrants, agentGrantRequests,
  type AgentSession, type Scope, type User,
} from './db/index.ts'
import { handleMcp } from './mcp/transport.ts'
import { DISPATCH_HEADER, verifyDispatch, verifyMediaSig, verifyUploadSig } from './mcp/dispatch.ts'
import { MCP_SCOPES, routeAllowed } from './mcp/scopes.ts'
import { authErrorPage } from './web/auth-error.ts'
import { connectCodePage, connectConsentPage, connectMessagePage } from './web/connect.ts'
import { hlsReady, makeHls } from './hls.ts'
import { copyFilm, packShare, restoreSnapshot, shareCandidates, type ShareCandidate } from './share.ts'
import { authUrl, exchange, newFlow, userInfo, verifyIdToken } from './auth/oidc.ts'
import { qrSvg } from './pay/qr.ts'
/** 收银台 30 分钟过期（实测 11:11:59 建单 → 11:41:59 过期）。上游不回过期时间，按建单时间算 */
const topupExpiresAt = (createdAt: number) => createdAt + 30 * 60 * 1000
import {
  agentCompressionThresholdTokens, agentOf, artifactIdsInText, artifactsByIds, askInText, askFromCallItems, countInText,
  failInText, orchestrationRulesMarkdown, publicAgentMessage, toolFailureFromItems, probeAgentModel, promptCardsFromItems, webSearchFromItems, skillDraftFromItems, skillAssistAskFromItems, runAgent,
  SESSION_TEXT_SKILL_CAP, type AgentEvent,
} from './domain/agent.ts'
import { agentHistoryNeedsContinuation, decodeAgentFileReference } from './domain/agent-history.ts'
import { AgentRunRegistry, type AgentAbortReason } from './domain/agent-run.ts'
import { previewPrompts } from './domain/assembler.ts'
import { hashComposeOut, PROMPT_CONFLICT_TEXT } from './domain/dirty.ts'
import {
  composeFilmPrompts, composeProgress, editPromptTrack, resolveComposeAgent, revertToAssemble,
} from './domain/compose.ts'
import {
  applyCardEdit, attachAssetImage, composeCard, materializeAssetCards, materializeStoryboardCards, materializeVideoCards,
} from './domain/scriptCard.ts'
import {
  editCrop, editDesub, editFrame, editSubtitle, editTransition, editSeparateAV, EDIT_LABEL, EDIT_TRANSITIONS, videoOfNode,
  type Cue, type Transition,
} from './domain/edit.ts'
import {
  addShot, applyOps, ensureGraph, hiddenModelWrite, relayout, removeShot, syncShotAssetEdges, type GraphOp,
} from './domain/graph.ts'
import { mentionTokens } from './domain/mentions.ts'
import { adminScope, ADMIN_PAGES, canPage, canSeeUser, canViewData, canViewProjectsOf, isCertified, isSuper, ownerProjects, permOf, viewProjectScope, type PageKey } from './domain/perm.ts'
import { styleContent, stylePage } from './domain/style-library.ts'
import type { MediaItem, OfficialStyle, Share } from './domain/types.ts'
import {
  billableTool, canvasToolbar, CANVAS_TOOL_GROUPS, CANVAS_TOOLS, hasTool, isToolGroup, resolveGroup,
  toolPriceRule,
} from './domain/canvas-tools.ts'
import { NODE_SPECS, validateParams } from './domain/nodeTypes.ts'
import { check, graphFromFilm, instantiate, seedBuiltins } from './domain/skills.ts'
import { applyDraft, blockingErrors, COVER_PREFIX, createTextSkill, normalizeTextContent, textContentOf, updateTextSkill } from './domain/skill-text.ts'
import {
  applyPlaybookToNode, aspectRatioOf, createPlaybookNode, getPlaybook, resolvePlaybookModel,
  PLAYBOOK_GROUP_KEYS, PLAYBOOK_GROUPS,
  PlaybookError, playbookPrompt, playbookSource, PLAYBOOKS, PORTRAIT_EMOTION_AXES,
  PORTRAIT_EMOTIONS, PORTRAIT_OPTIONS, suitsOf,
} from './domain/playbooks.ts'
import {
  cancelBreakdown, inFlightOrder, isFilmRunning, isNodeRunning, nodeArtifact, outputFiles, quoteChain,
  quoteNode, imageReferenceCount, videoReferencePresence, reapFilmSoon, reapUnfinished, runChain, runNode, unstickRuns,
  model3dInputs, model3dChainPending, model3dPipelineView, modelFileOf, quoteWithUpstream,
} from './domain/run.ts'
import { applyStoryboard, type StoryboardInput } from './domain/storyboard.ts'
import { detachAssetFromFilm } from './domain/assets.ts'
import { compactionProfile } from './domain/agent-compaction.ts'
import { auditCatalog } from './gateway/catalog.ts'
import { directCertifiedDefaults } from './gateway/direct-seedance.ts'
import { byteplusImageCertifiedDefaults } from './gateway/byteplus-image.ts'
import { ASSET_ID_RE, placePortrait, portraitView, visiblePortraits } from './domain/portraits.ts'
import { LibraryError, libraryList, librarySearch, placeLibrary } from './domain/library.ts'
import { groupCards, smallGroupHint } from './domain/group-cards.ts'
import { GROUP_LAYOUTS, type GroupLayout } from './domain/groups.ts'
import { LIB_TIERS, libIdOf, libTierRel } from './domain/library-store.ts'
import { previewOf } from './domain/voice-previews.ts'
import { discover, discoverAudio, imageChannelPoints } from './gateway/client.ts'
import { channelRank } from './gateway/channel-policy.ts'
import {
  agentRoute, agentRouteGroups, cachedContextWindow, estimatePoints, freshModels, LlmError, pricing, probeChain, relayModels,
  resolveWindow, respond, modelTestFailure, modelTestFailures, noteModelTestResult,
} from './gateway/llm.ts'
import { checkModels, imageControls, imageCounts, imageOptions, imagePoints, imageRenderQualities, imageResultCount, narrowToChannel, portraitModel, priceLabel, resolveMotion } from './gateway/params.ts'
import { supportsVideoEdit } from './gateway/seedance.ts'
import type { StorageError } from './gateway/storage.ts'
import { SourceError, httpStatusOf } from './source/errors.ts'
import {
  ASSET_KINDS, SKILL_CATEGORIES, type Artifact, type Asset, type AssetKind, type EntityRef, type Film,
  type GraphNode, type Shot, type Skill, type SkillKind, type SkillTextContent, type VideoTier,
} from './domain/types.ts'
import { assembleFilm, imageSizeCheck, probe, videoSizeOnly } from './pipeline/assemble.ts'
import { importLink, previewLink, linkPreviewImage, type LinkSelection } from './domain/link-import.ts'
import { breakdownEstimate, cancelLinkJob, externalSourcesOf, getLinkJob, linkJobView, listLinkJobs, setLinkJobSpendGate, startLinkJob, startLinkJobs, type LinkInput } from './domain/link-jobs.ts'
import { splitLinks } from './pipeline/link-source.ts'
import { MAX_AUDIO_UPLOAD, MAX_CHAT_UPLOAD, MAX_UPLOAD, MAX_UPLOAD_CHUNK, MAX_VIDEO_UPLOAD, sniffImage, sniffMedia, sniffUpload } from './pipeline/media.ts'
import { model3dCatalog, model3dChainCredits, model3dChainSteps, model3dCardQuote, model3dStepLabel, purposeOf, readGlbInfo } from './domain/model3d.ts'
import { model3dImageChecks } from './domain/model3d-input.ts'
import { modelSheetFile } from './domain/model3d-render.ts'
import { model3dMakeOps, model3dMakeQuote, type Model3dMakeImage, type Model3dMakeInput } from './domain/model3d-make.ts'
import { TRIPO_POINTS_PER_CREDIT } from './gateway/tripo-catalog.ts'
import { tripoConfigured } from './gateway/tripo.ts'
import {
  backfillPortraits, generateMotion, generatePortrait, generateStill, liveProgress, startImageOperation,
  type PipelineEvent,
} from './pipeline/generate.ts'
import type { ImageOperationId } from './gateway/types.ts'
import { promptLang, translatePrompt } from './domain/prompt-translate.ts'
import { assertUsable, decorate, audioPriceLabel, audioPoints, audioGenInfo, defaultVoiceId, isHidden, CERTIFIED_ONLY, type Scene } from './domain/models.ts'
import { userPrefs, sessionPrefs } from './domain/user-prefs.ts'
import { normalizeLocale, type SupportedLocale, DEFAULT_LOCALE, SUPPORTED_LOCALES } from './i18n/locale.ts'
import { setLocaleCookie, resolveRequestLocale } from './i18n/request.ts'
import { injectI18n } from './i18n/inject.ts'
import { quoteAll } from './domain/quote.ts'
import { PLAYBOOK_TOOL, clampPriceValue, isPriceMode, toolOfNode, toolOfPlaybook, toolPrice } from './domain/tool-pricing.ts'
import type { QuoteAsk } from './domain/quote.ts'
import { normalizeCardWrites, normalizeOpShape } from './domain/card-writes.ts'
import { videoResolutionForTier } from './domain/video-mode.ts'
import { nodeKind } from './domain/media.ts'
import { failCard, failCardOf } from './domain/failure.ts'
import { refusedVideoModes } from './domain/refusals.ts'
import { firstFrameOf, stillName, stillWidth, stripName, STRIP_TYPES, stripOf } from './strip.ts'
import { THUMB_TYPES, thumbName, thumbOf, thumbWidth } from './thumb.ts'
import { ACCOUNT_PAGE } from './web/account.ts'
import { SOURCE_ADMIN_PAGE } from './web/source-admin.ts'
import { FONTS, fontBytes } from './web/fonts.ts'
import { DIRECTOR_COVERS, directorCoverBytes } from './web/director-covers.ts'
import { COVER_PATH, coverFile } from './web/covers.ts'
import { DETAIL_PAGE } from './web/detail.ts'
import { HOME_PAGE, LIBRARY_PAGE, PROJECT_PAGE, SHOP_PAGE, SKILL_CREATE_PAGE } from './web/home.ts'
import { ASSETS, externalize } from './web/assets.ts'
import { withChrome } from './web/chrome.ts'
import { LOGIN_PAGE, PAGE } from './web/page.ts'
import { agentSkill, installableSkill, installablePackage, remoteInstaller, SKILL_VERSION } from './web/skill.ts'
import { contentDisposition, streamZip, zipSize, zipTooBig, type ZipEntry } from './zip.ts'
import { filmBundle, listOutputs, zipSafe } from './domain/bundle.ts'
import { headLines, readFilmFile } from './domain/files.ts'
import { mediaDownloadName } from './domain/media.ts'
import { directorEditInstructions, parseDirectorEdit, summarizeDirectorScene, type DirectorEditScope } from './domain/director-edit.ts'
import { applyDirectorVersionAction, directorVersionState, publicDirectorVersions, type DirectorVersionAction } from './domain/director-versions.ts'
import { directorAgentRoute } from './domain/director-route.ts'
import { adaptDirectorDelivery, type DirectorDeliveryAsset } from './domain/director-delivery.ts'
import { directorReferences } from './domain/director-reference.ts'
import { directorReferenceExtractions } from './domain/director-reference-extraction.ts'
import {
  directorMotionCaptures,
} from './domain/director-motion-capture.ts'
import {
  buildDirectorMotionDraft,
  removeDirectorMotionCapture,
} from './domain/director-motion.ts'
import {
  DIRECTOR_ANIMATION_COORDINATE_SYSTEM,
  DIRECTOR_ANIMATION_UNIT,
  exportDirectorAnimation,
  type DirectorAnimationExportKind,
} from './domain/director-animation-export.ts'
import {
  completeDirectorAnimationExport,
  failDirectorAnimationExport,
  findDirectorAnimationExport,
  findDirectorAnimationExportRequest,
  listDirectorAnimationExports,
  publicDirectorAnimationExport,
  recoverDirectorAnimationExports,
  startDirectorAnimationExport,
} from './domain/director-animation-export-store.ts'
import { runDirectorPipelineAction } from './domain/director-pipeline-runner.ts'
import { directorPipelines } from './domain/director-pipeline.ts'
import { recordClientStall } from './domain/client-stalls.ts'
import { recommendVideoModels, RecommendError } from './domain/video-recommend.ts'
import { automaticModelCooldowns } from './domain/model-cooldown.ts'

/**
 * 本地审片服务。
 *
 * 重抽是异步的：接口只负责把 artifact 行建好并下单，立刻返回；
 * 前端轮询影片状态看进度。这样点一下「重抽」不会把浏览器挂在那转圈，
 * 也不会因为关掉页面就丢了任务 —— 任务状态在数据库里，服务重启也能续上。
 */

/**
 * 扩展名 → Content-Type。**发不对的后果是浏览器不认**：
 * `application/octet-stream` 的视频 `<video>` 放不出来、Range 那一支也不走
 * （`serveMedia` 是按 `type.startsWith('video/')` 判的）。
 *
 * gif 是补的 —— `POST /api/uploads` 从第一天就收 gif，这张表却一直没有它，
 * 于是传上来的 gif 一路当二进制流发出去。mov / webm 是这一轮收视频才要的。
 *
 * `.m3u8` / `.m4s` 是首页悬停预览片那一层（`src/hls.ts`）。
 * `.m4s` 发 `video/mp4` 是**有意的**：正确的类型是 `video/iso.segment`，
 * 但那个类型有些代理会拒转，而 MSE 只看 `addSourceBuffer` 时给的 codec 串、
 * 根本不看段自己的 Content-Type —— 发 mp4 两边都不难受。
 */
const MIME: Record<string, string> = {
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm',
  '.wav': 'audio/wav', '.mp3': 'audio/mpeg',
  '.bvh': 'text/plain; charset=utf-8', '.glb': 'model/gltf-binary', '.gltf': 'model/gltf+json', '.json': 'application/json',
  '.txt': 'text/plain; charset=utf-8',
  '.m3u8': 'application/vnd.apple.mpegurl', '.m4s': 'video/mp4',
}

/**
 * Local recovery cache for director edit requests.  The graph itself remains
 * the source of truth; this cache only lets a lost HTTP response be replayed
 * without charging or asking the model twice.  Entries are deliberately short
 * lived, matching the draft task history window.
 */
type DirectorEditCacheEntry = {hash:string;createdAt:number;result?:any;pending?:Promise<any>}
const directorEditCache = new Map<string,DirectorEditCacheEntry>()
const reapDirectorEditCache = () => {
  const oldest = Date.now() - 60 * 60 * 1000
  for (const [key,entry] of directorEditCache) if (entry.createdAt < oldest && !entry.pending) directorEditCache.delete(key)
}

type DirectorVersionCacheEntry = { hash: string; createdAt: number; result?: any }
const directorVersionCache = new Map<string, DirectorVersionCacheEntry>()
const reapDirectorVersionCache = () => {
  const oldest = Date.now() - 60 * 60 * 1000
  for (const [key, entry] of directorVersionCache) if (entry.createdAt < oldest) directorVersionCache.delete(key)
}

/**
 * 文本响应的压缩层。**2026-08-30 加的，起因是用户报「多处点击响应迟钝」。**
 *
 * 量到的现场：画布页 HTML 原样 823116 字节、/skill.md 原样 138159 字节，
 * 而请求头里明明写着 accept-encoding: gzip, deflate, br —— 我们一个字节都没压过。
 * 服务端本身不慢（公网 TTFB 37～67 毫秒、预演实例首页 1.6 毫秒、首页零长任务），
 * 慢的是把八十来万字节推过一条跨境链路。所以这不是「优化」，是**漏做了**。
 *
 * 三条规矩：
 *
 * 1. **静态页压一次就缓存住。** 那几张页面是模块常量，每来一个人重压一遍
 *    等于把省下的网络时间原样还回 CPU 上。brotli 质量开 5 —— 默认的 11
 *    压 800 KB 要好几秒，那不叫服务网页。
 * 2. **动态 JSON 现压，只用 gzip。** 它每次内容都不一样，缓存无从谈起；
 *    gzip 压几千字节是微秒级，brotli 不值这个钱。
 * 3. **小于 1400 字节的不压** —— 一个 TCP 包本来就装得下，压了只是白费 CPU
 *    再多一个响应头。
 *
 * **vary 不能省。** 中间任何一层缓存（浏览器自己也算一层）要是把压过的那份
 * 喂给不支持的客户端，对方看到的是一堆乱码，而不是慢一点。
 *
 * **不要把这一层铺到别的出口上**：字体是 woff2（本身就是压过的，再压反而变大）、
 * 图片视频同理，而 Agent 那条 SSE **绝对不能压** —— 压缩流会把「一行发出去
 * 就该被看见」变成「攒够一块才吐」，那正是这一轮要修的病。
 */
const encOf = (req: IncomingMessage): '' | 'gzip' | 'br' => {
  const a = String(req.headers['accept-encoding'] ?? '')
  if (a.includes('br')) return 'br'
  if (a.includes('gzip')) return 'gzip'
  return ''
}

/** 这一次响应该用哪种编码。放 WeakMap 而不是挂在 res 上，是为了不给 res 加野字段 */
const ENC = new WeakMap<ServerResponse, '' | 'gzip' | 'br'>()

/** 这一次请求带来的 If-None-Match，同上 */
const IFNM = new WeakMap<ServerResponse, string>()

/** 静态页压好的字节：键是「名字|编码」 */
const ZCACHE = new Map<string, Buffer>()

const zipText = (body: string, enc: 'gzip' | 'br') =>
  enc === 'br'
    ? brotliCompressSync(body, { params: { [ZLIB.BROTLI_PARAM_QUALITY]: 5 } })
    : gzipSync(body, { level: 6 })

const sendText = (res: ServerResponse, body: string, type: string, status = 200, cache = '') => {
  if (res.headersSent) return void res.destroy()
  const raw = Buffer.byteLength(body)
  // 没给缓存名的都是现压的（动态 JSON），**降到 gzip**：
  // brotli 就算只开到 5，压一张几百 KB 的画布 JSON 也要几十毫秒同步 CPU，
  // 而它比 gzip 只小一成出头。这一轮修的就是「点了半天没反应」，不能反手在
  // 事件循环上按住几十毫秒。静态页压过一次就存住了，那边随便它慢
  let enc = raw >= 1400 ? (ENC.get(res) ?? '') : ''
  if (!cache && enc === 'br') enc = 'gzip'
  const vary = Array.from(new Set(String(res.getHeader('vary') || '').toLowerCase().split(/,\s*/).filter(Boolean).concat('accept-encoding'))).join(', ')
  const head: Record<string, string | number> = { 'content-type': type, vary }
  /* JSON 没写缓存头的一律不许存（2026-10-26 前面加了 CDN）：多数接口回的是这个人自己的数据，CDN 按它的默认规则缓存一份，
     就会发给下一个人。写了的（资源库清单的 ETag / no-cache 那种）照它自己的 */
  if (type.startsWith('application/json') && !res.getHeader('cache-control')) head['cache-control'] = 'private, no-store'
  if (!enc) {
    head['content-length'] = raw
    res.writeHead(status, head)
    return void res.end(body)
  }
  const key = cache ? cache + '|' + enc : ''
  let buf = key ? ZCACHE.get(key) : undefined
  if (!buf) {
    buf = zipText(body, enc)
    if (key) ZCACHE.set(key, buf)
  }
  head['content-encoding'] = enc
  head['content-length'] = buf.length
  res.writeHead(status, head)
  res.end(buf)
}

/**
 * 静态页。内容是模块常量 —— 只有重启（== 发布）才会变，所以除了压一次缓存住，
 * **还给它一枚 ETag**。
 *
 * 为什么值得：画布页压完仍有 200 KB，而它每次导航都要重下一遍
 * （整份 CSS/JS 是内联在 HTML 里的，浏览器没法单独缓存那一块）。
 * 用户报的「点最近项目半天没反应、连续点才进去」就是这么来的 ——
 * 点下去浏览器在等新页面，旧页面还杵在眼前，看着就像没点着。
 * 有了 ETag，第二次进同一张页面是一个 304、零字节正文。
 *
 * cache-control 用 no-cache 而不是 max-age：no-cache 的意思不是「别缓存」，
 * 是「缓存了也每次都回来问一句」。发布完立刻见新版是硬要求
 * （CLAUDE.md：重启就是发布，用户看不到改动这一轮就等于没发生），
 * max-age 会让人拿着旧页面直到过期。
 */
const ETAGS = new Map<string, string>()
/** 抠完外链的那一份（`web/assets.ts`）。抠一次就存住，ETag 也按抠完的算 */
const SPLIT = new Map<string, string>()
/**
 * 发一张静态页。**按页面名 + 语言**分别缓存：不同语言各一份独立 ETag 和压缩结果，
 * 中文 ETag 请求英文页面会拿到 200（不是 304），反之亦然。
 *
 * `locale` 来自 `resolveRequestLocale`，已经把账号偏好、Cookie、Accept-Language 都协商完了。
 * 这里只做三件事：按 `${name}:${locale}` 取缓存好的 body、注入 i18n 引导脚本、设响应头。
 */
const page = (res: ServerResponse, src: string, name: string, locale: SupportedLocale = DEFAULT_LOCALE) => {
  const key = name + ':' + locale
  let body = SPLIT.get(key)
  if (body === undefined) {
    body = injectI18n(externalize(withChrome(src)), locale)
    SPLIT.set(key, body)
  }
  let tag = ETAGS.get(key)
  if (!tag) {
    tag = '"' + createHash('sha1').update(body).digest('base64url').slice(0, 22) + '"'
    ETAGS.set(key, tag)
  }
  res.setHeader('etag', tag)
  res.setHeader('content-language', locale)
  /* private 不能省：`/` 这一条对没登录的人发登录页、对登录的人发首页，
     两份内容不同但地址一样。共享缓存（公司代理、CDN）只按 vary 里那几个头分家。
     vary 里加上 accept-language 和 cookie：不同语言、不同登录态各分一份，
     否则先来那位的那份会喂给后来的人。private = 只准浏览器自己存，共享缓存一律不存 */
  res.setHeader('cache-control', 'private, no-cache')
  res.setHeader('vary', 'accept-encoding, accept-language, cookie')
  // 有些客户端一次发一串（"a", "b"），所以是「包不包含」不是「等不等于」
  const inm = IFNM.get(res)
  if (inm && inm.split(',').some((x) => x.trim() === tag)) {
    // 304 不带正文，也不能带 content-length —— 带了有些客户端会一直等那么多字节
    res.writeHead(304, { vary: 'accept-encoding, accept-language, cookie' })
    return void res.end()
  }
  sendText(res, body, 'text/html; charset=utf-8', 200, key)
}

/*
 * 七张页面 × 两种语言**开机就抠一遍**，不等第一次访问。
 * 差别只在一种情形上，但那种情形的代价是整页白：浏览器手上有一份缓存住的 HTML，
 * 里面写着某个指纹地址，而这台服务刚重启、那张页面还一次都没发过 ——
 * 那个地址会拿到 404。`page()` 自己会在发 304 之前抠，堵得住绝大多数路，
 * 但花几毫秒把话说死，比在脑子里推演哪条路走得到强。
 */
{
  const canvasBody = PAGE.replace('<head>', '<head><meta name=popxtv-release content=' + RELEASE_VERSION + '>')
  const warmupPages: [string, string][] = [
    ['login', LOGIN_PAGE], ['home', HOME_PAGE], ['project', PROJECT_PAGE], ['canvas', canvasBody],
    ['detail', DETAIL_PAGE], ['account', ACCOUNT_PAGE], ['shop', SHOP_PAGE], ['skill-create', SKILL_CREATE_PAGE], ['library', LIBRARY_PAGE],
  ]
  for (const [name, body] of warmupPages) {
    for (const loc of SUPPORTED_LOCALES) {
      const key = name + ':' + loc
      const warmed = injectI18n(externalize(withChrome(body)), loc)
      SPLIT.set(key, warmed)
      const tag = '"' + createHash('sha1').update(warmed).digest('base64url').slice(0, 22) + '"'
      ETAGS.set(key, tag)
    }
  }
}

/**
 * 后台「画布工具」那一屏上，每颗三档钮最左边那颗印的**上游现在收多少**。
 *
 * 2026-09-16 用户报的：「上游价格没显示」。没有底数的话，那一格是让人对着空气乘 ——
 * 填 ×2 的人不知道自己把 12 点变成了 24 还是把 300 点变成了 600。
 *
 * 只有**走出图管道那几颗**给得出单一的数（判据取自 `PLAYBOOK_TOOL` 的值域，
 * 不在这儿另抄一份 id 清单）。剩下两类给不出，而且给不出的理由不一样，
 * 所以分开说，不糊成一句「暂无」：
 *
 *   · `llm` 那几颗按这一次真吃了多少 token 算，跑完才有数；
 *   · 高清 / 元素编辑 / 图层分离 / 视频那几颗按所选模型和参数算
 *     （超分倍数、视频多少秒、哪一档清晰度），本来就没有单一的数。
 *
 * 印出来的那个数是**站点默认图片模型出一张**的价，不是承诺 —— 用户在影片里换了模型
 * 就会变。倍率乘的始终是那一单真实收的数，不是这儿印的这个。这句话进 title，
 * 因为它是所有者要据此做判断的前提，漏了就会有人以为倍率是乘在这个数上的。
 */
async function toolUpstreamHint(): Promise<
  (t: { id: string; bill: string }) => { upstreamHint: number | null; upstreamWhy: string }
> {
  /* 出图管道那几颗 = 玩法映射的值域 + 认不出的玩法那个落点（今天是九宫格）。
     写死一串 id 的话，名册里哪天多一个玩法，这儿会安静地漏掉它 */
  const pipe = new Set([...Object.values(PLAYBOOK_TOOL), toolOfPlaybook('a-playbook-that-does-not-exist')])
  let shot: Awaited<ReturnType<typeof quoteAll>>[number] | null = null
  // 拉不到清单不该让整屏 500 —— 后台那一屏的正事是配价，报价只是旁注
  try { shot = (await quoteAll([{ type: 'image' }]))[0] ?? null } catch { shot = null }
  return (t) => {
    if (t.bill === 'local') return { upstreamHint: null, upstreamWhy: '' }
    if (t.bill === 'llm') {
      return { upstreamHint: null, upstreamWhy: '这颗烧的是大模型 token，按这一次真吃了多少字算，跑完才有数' }
    }
    if (!pipe.has(t.id)) {
      return { upstreamHint: null, upstreamWhy: '按这一下用的模型和参数算（放大倍数 / 视频多少秒 / 哪一档清晰度 / 一次出几张），没有单一的数' }
    }
    if (!shot) return { upstreamHint: null, upstreamWhy: '上游清单这会儿拉不到，配的价照样生效' }
    if (shot.points == null) return { upstreamHint: null, upstreamWhy: '这会儿算不出来：' + shot.why }
    return {
      upstreamHint: shot.points,
      upstreamWhy: '站点默认图片模型出一张的价（' + shot.why + '）。'
        + '用户在影片里换了模型这个数就会变 —— 倍率乘的始终是那一单真实收的数，不是这儿印的这个',
    }
  }
}

const json = (res: ServerResponse, data: unknown, status = 200) => {
  /**
   * 头已经发过就只能掐断，不能再 writeHead —— 那会抛 ERR_HTTP_HEADERS_SENT，
   * 而这里的调用方有一个是最外层那个 catch，它抛出去就没人接了，整个进程跟着走。
   * 会走到这一条的只有流式响应中途出错（ZIP 打到一半读盘失败），
   * 对客户端来说连接断掉 == 这次下载失败，重来一次即可。
   */
  sendText(res, JSON.stringify(data), 'application/json; charset=utf-8', status)
}

/**
 * 可能跑过一分钟的同步接口（链接导入下大视频、一句话剪辑）用这个回。
 *
 * **20 秒内做完照常回 okStatus / failStatus；过了 20 秒先把 200 头发出去、每 10 秒垫一个空格，最后写 JSON。**
 * 两道闸都会把一条静默的请求掐掉：反代 60 秒不出字节就断（deploy.md「反代 60 秒不出字就掐流」），
 * 前端 api() 单发 45 秒等不到头就当服务挂了**整条重发** —— 对这两条接口，重发就是从头再干一遍。
 * JSON 前面的空白 JSON.parse 认，收的那头不用改解析；代价是走了保活的失败也是 200 + {error}，
 * 所以 skill.md 里写明了判成功看结果字段、别只看状态码。
 * 热交接不怕：排空中的老版本要等手上的请求数归零才退（supervisor 那段 idle 判断）。
 * 人中途关了页面：活照样干完（东西落在画布 / 盘上），只是别往断了的连接上写。
 */
async function longJson<T>(res: ServerResponse, task: Promise<T>, shape: (v: T) => unknown, okStatus: number, failStatus: (e: unknown) => number): Promise<void> {
  const message = (e: unknown) => (e instanceof Error ? e.message : String(e))
  const early = await Promise.race([task.then(() => true, () => true), new Promise<false>((ok) => setTimeout(ok, 20_000, false))])
  if (early) {
    try { return json(res, shape(await task), okStatus) } catch (e) { return json(res, { error: message(e) }, failStatus(e)) }
  }
  res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-accel-buffering': 'no' })
  res.write(' ')
  const beat = setInterval(() => { if (!res.writableEnded && !res.destroyed) res.write(' ') }, 10_000)
  let out: unknown
  try { out = shape(await task) } catch (e) { out = { error: message(e) } } finally { clearInterval(beat) }
  if (!res.destroyed) res.end(JSON.stringify(out))
}

const html = (res: ServerResponse, body: string, status = 200) =>
  sendText(res, body, 'text/html; charset=utf-8', status)


class RequestBodyTooLarge extends Error {}

/**
 * JSON 默认仍按原行为读取；需要接收用户自由文本的入口可以单独给内存闸。
 * 这不是输入框 maxlength：前端不设字符上限，也不截用户文字。
 */
async function readJson<T>(req: IncomingMessage, maxBytes = Infinity): Promise<T> {
  const chunks: Buffer[] = []
  let size = 0
  const declared = Number(req.headers['content-length'] ?? 0)
  if (Number.isFinite(declared) && declared > maxBytes) {
    req.resume()
    throw new RequestBodyTooLarge()
  }
  for await (const raw of req) {
    const c = raw as Buffer
    size += c.length
    if (size > maxBytes) throw new RequestBodyTooLarge()
    chunks.push(c)
  }
  return chunks.length ? (JSON.parse(Buffer.concat(chunks).toString('utf8')) as T) : ({} as T)
}

/* 100,000 个中文字符的 JSON 约 300 KB；1 MiB 留足这个量级，
 * 同时不让一条畸形请求无限堆进 Node 进程内存。可部署时上调，不作为产品字符数展示。 */
const agentBodyCap = Number(process.env.AGENT_MESSAGE_BODY_MAX_BYTES ?? 1024 * 1024)
const AGENT_MESSAGE_BODY_MAX_BYTES = Number.isFinite(agentBodyCap) && agentBodyCap >= 64 * 1024
  ? Math.floor(agentBodyCap)
  : 1024 * 1024

/* 红框消息区的单页安全窗。完整历史仍在 SQLite，模型侧也仍读取完整未折叠上下文；
 * 这里只限制一次给浏览器多少，避免长会话刷新时生成几千个 DOM 节点。 */
/**
 * 下发给浏览器之前把加价倍率摘掉（2026-09-16 用户拍板：「agent 的加价也不在后台显示」）。
 *
 * 和 markupPercent 不下发是同一条规矩：用户在账单里看得到**收了多少点**，
 * 但「这里面有几个点是我们加的」不该从接口里读出来。后台那一页只有免费 / 付费一颗开关，
 * 费率走 scripts/agent-markup.ts 改，照样进 finance_audit。
 */
function hideMarkup<T extends { markup: number }>(p: T) { const { markup: _m, ...rest } = p; return rest }

/**
 * 后台助手页配的那颗球（造型 + 十个时机各挑的形态 / 表情）。服务端不懂这些名字是什么意思 ——
 * 那份目录在前端 mascot.ts 里，会跟着 bloub 的移植长 —— 所以这儿只校**形状**：
 * 一层对象、键和值都是短的小写 id，时机最多 16 个，别的一律丢掉。前端读到不认识的名字会退回默认。
 */
function cleanMascot(v: unknown): string {
  const id = (x: unknown) => typeof x === 'string' && /^[a-z]{1,16}$/.test(x) ? x : ''
  const src = typeof v === 'string' ? (() => { try { return JSON.parse(v) as unknown } catch { return null } })() : v
  if (!src || typeof src !== 'object') return ''
  const o = src as Record<string, unknown>
  const out: { shape?: string; moods?: Record<string, { state: string; expr?: string }> } = {}
  if (id(o.shape)) out.shape = id(o.shape)
  if (o.moods && typeof o.moods === 'object') {
    const moods: Record<string, { state: string; expr?: string }> = {}
    for (const [k, m] of Object.entries(o.moods as Record<string, unknown>).slice(0, 16)) {
      const mm = m as Record<string, unknown> | null
      if (!id(k) || !mm || !id(mm.state)) continue
      moods[k] = id(mm.expr) ? { state: id(mm.state), expr: id(mm.expr) } : { state: id(mm.state) }
    }
    if (Object.keys(moods).length) out.moods = moods
  }
  return Object.keys(out).length ? JSON.stringify(out) : ''
}

/**
 * 一份文件落盘之后，`POST /api/uploads` 回给调用方的那一坨。
 *
 * **抽出来是因为分片上传要回一模一样的东西**（`POST /api/uploads/chunk` 的最后一片）。
 * 两处各写一份的话，改一处另一处就成了谎话 —— 而调用方（画布前端、用户自己的 AI）
 * 是照着这个形状写的，少一格 `duration` 就是一张画不出比例的卡。
 */
async function uploadReply(
  req: IncomingMessage,
  url: URL,
  rel: string,
  kind: { ext: string; kind: 'image' | 'video' | 'audio' },
  size: number,
  hintName: string,
) {
  // 传一份上云。图等它（小），视频音频不等 —— 调用方拿到 path 就想接着干活了
  if (kind.kind === 'image') await archive(rel)
  else void archive(rel)
  const full = resolve(config.dataDir, rel)
  const dim = kind.kind === 'image' ? await imageSizeCheck(full) : await videoSizeOnly(full)
  return {
    path: rel,
    url: `${publicOrigin(req, url)}/media/${rel}`,
    bytes: size,
    format: kind.ext,
    kind: kind.kind,
    width: dim.width || null,
    height: dim.height || null,
    duration: dim.duration ?? null,
    codec: dim.codec ?? null,
    audioCodec: dim.audioCodec ?? null,
    fps: dim.fps ?? null,
    warning: dim.note,
    filename: hintName.slice(0, 120) || null,
    note: kind.kind === 'video'
      ? '把 path 填进 upload 节点的 path 参数，再把它连到逐帧拉片节点上就能开跑。这个地址要带令牌才取得到，别当公开链接贴出去。'
      : kind.kind === 'audio'
      ? '把 path 填进 audio 节点的 path 参数就是一张音频卡，卡上那条工具条能截取、变速、切分。它不进素材库（那儿只收图和视频）。这个地址要带令牌才取得到，别当公开链接贴出去。'
      : '把 path 填进资产的 refImages 或某一镜的 referenceImage 就会被当参考图送出去。这个地址要带令牌才取得到，别当公开链接贴出去。',
  }
}

/** 认不出格式时那一句。两条上传路（整发、分片）共用，不能各说各的 */
const UNKNOWN_UPLOAD = '只收图片（png / jpg / webp / gif）、视频（mp4 / mov / webm）和音频（mp3 / wav / flac / ogg），这个文件都认不出'

/**
 * 正在分片上传的那几份（`POST /api/uploads/chunk`）。
 *
 * **只活在内存里，重启就没了。** 这是想过的：重启之后客户端的下一片会拿到
 * `409 + expect:0`，它自己从头重发，代价是白传一次；换来的是不用多一张
 * 要负责清理的表。盘上那半份 `.chunk-<id>` 由开机那次 `sweepChunkUploads` 扫掉。
 */
type ChunkUpload = {
  sub: string
  tmp: string
  /** 下一片应该是第几号 —— 也就是已经完整收下的片数 */
  received: number
  bytes: number
  head: Buffer
  /** 这次上传每片多大。**开头定下就不许改**，理由在路由里「片长钉死」那段 */
  chunk: number
  kind: { ext: string; kind: 'image' | 'video' | 'audio' } | null
  /** 认出来是 GLB / FBX（3D 卡用的模型文件）。和 kind 二选一：模型不进素材那套（uploadReply / 素材库），落盘回的是 model3d 那份形状 */
  model?: 'glb' | 'fbx'
  cap: number
  total: number
  name: string
  at: number
}
const chunkUploads = new Map<string, ChunkUpload>()
/** 半小时没有下一片就当它不来了。人手上传中途关页面走掉是常事 */
const CHUNK_UPLOAD_TTL = 30 * 60_000

/**
 * 算一份落盘文件的内容哈希。分片那条路专用。
 *
 * 整发那条是**边收边算**的（省一次读盘），分片这条**故意不这么干**：
 * 一片写到一半断线要把文件截回这一片开始前的长度，而 hash 对象没法跟着退回去。
 * 多读一遍 500 MB 大约一秒，拿它换「重发一片永远是干净的」，值。
 */
async function chunkFileHash(file: string): Promise<string> {
  const h = createHash('sha256')
  for await (const c of createReadStream(file)) h.update(c as Buffer)
  return h.digest('hex').slice(0, 16)
}

/** 开机扫一次：把没人认领的 `.chunk-*` 收掉。跟幂等键那条一样，不开定时器 */
async function sweepChunkUploads(): Promise<number> {
  const root = resolve(config.dataDir, 'uploads')
  let n = 0
  for (const sub of await readdir(root).catch(() => [] as string[])) {
    const dir = resolve(root, sub)
    for (const f of await readdir(dir).catch(() => [] as string[])) {
      if (!f.startsWith('.chunk-')) continue
      const p = resolve(dir, f)
      const st = await stat(p).catch(() => null)
      if (!st || Date.now() - st.mtimeMs <= CHUNK_UPLOAD_TTL) continue
      await rm(p, { force: true }).catch(() => {})
      n++
    }
  }
  return n
}

const AGENT_HISTORY_PAGE_ROWS = 200
const AGENT_HISTORY_PAGE_CHARS = 250_000

/** Card media returns with graph restores, before the next polling refresh. */
function graphCardArtifacts(filmId: string, canvasId: string) {
  return Object.fromEntries(nodes.list(filmId, canvasId).map(n => {
    let a = nodeArtifact(n)
    if (n.type === 'image') {
      const operation = artifacts.selectedForNode(n.id, 'image', null)
      if (operation?.params.operation && operation.params.operation !== 'diffusion') a = operation
    }
    if (!a && n.refKind === 'shot' && n.refId) {
      if (n.type === 'image') a = artifacts.selected(n.refId, 'image', null)
      if (n.type === 'video') {
        const tier = n.params.tier === 'final' ? 'final' : 'draft'
        a = artifacts.selected(n.refId, 'video', tier) ?? artifacts.selected(n.refId, 'video', tier === 'draft' ? 'final' : 'draft')
      }
    }
    if (!a && n.refKind === 'asset' && n.refId) {
      const path = assets.get(n.refId)?.refImages.at(-1)
      if (path) a = artifacts.byPath(path)
    }
    return [n.id, a ? cardArtifactView(a) : null]
  }))
}

function cardArtifactView(a: Artifact) {
  const rawComposition = a.params?.layerComposition
  const layerComposition = rawComposition && typeof rawComposition === 'object'
    ? (() => {
      const r = rawComposition as Record<string, unknown>
      const source = r.source && typeof r.source === 'object' ? r.source as Record<string, unknown> : null
      const rows = Array.isArray(r.layers) ? r.layers : []
      const layers = rows.flatMap((x) => {
        if (!x || typeof x !== 'object') return []
        const v = x as Record<string, unknown>
        const path = typeof v.path === 'string' ? v.path : ''
        if (!path) return []
        return [{
          id: typeof v.id === 'string' ? v.id : `layer-${rows.indexOf(x)}`,
          path,
          name: typeof v.name === 'string' ? v.name : '',
          role: v.role === 'background' ? 'background' : 'foreground',
          locked: v.locked === true,
          visible: v.visible !== false,
          x: Number.isFinite(Number(v.x)) ? Number(v.x) : 0,
          y: Number.isFinite(Number(v.y)) ? Number(v.y) : 0,
          width: Number.isFinite(Number(v.width)) ? Number(v.width) : 100,
          height: Number.isFinite(Number(v.height)) ? Number(v.height) : 100,
          rotation: Number.isFinite(Number(v.rotation)) ? Number(v.rotation) : 0,
        }]
      })
      return {
        status: typeof r.status === 'string' ? r.status : 'complete',
        progress: Number.isFinite(Number(r.progress)) ? Number(r.progress) : null,
        lockedBackground: r.lockedBackground !== false,
        source: source ? {
          nodeId: typeof source.nodeId === 'string' ? source.nodeId : null,
          path: typeof source.path === 'string' ? source.path : null,
          width: Number.isFinite(Number(source.width)) ? Number(source.width) : null,
          height: Number.isFinite(Number(source.height)) ? Number(source.height) : null,
        } : null,
        layers,
      }
    })()
    : null
  return {
    id: a.id, kind: a.kind, tier: a.tier, path: a.path, points: a.points, model: a.model, archive: a.archive,
    jobId: a.jobId, operation: a.params?.operation ?? 'diffusion',
    channel: a.params?.channel ?? a.params?.servedBy ?? '',
    actionExpiresAt: Number(a.params?.actionExpiresAt) || 0,
    candidates: artifactCandidates(a),
    candidateOrder: artifactCandidateOrder(a),
    selectedCandidate: Number.isInteger(Number(a.params?.selectedCandidate))
      ? Number(a.params.selectedCandidate)
      : 0,
    resultCount: Math.max(
      artifactCandidates(a).length,
      Math.floor(Number(a.params?.candidateResultCount) || 0),
    ),
    candidateErrors: Array.isArray(a.params?.candidateDownloadErrors)
      ? a.params.candidateDownloadErrors
      : [],
    ...(layerComposition ? { layerComposition } : {}),
  }
}

/** 后台跑生成，错误只记日志 —— 失败状态已经写进 artifact 行，前端轮询能看到 */
function background(label: string, task: Promise<unknown>) {
  releaseGate.background++
  task.finally(() => { releaseGate.background-- }).catch((err: unknown) => console.error(`[${label}] ${err instanceof Error ? err.message : String(err)}`))
}

/**
 * `?wait=1` —— **下完单别走，等到终态再回**。
 *
 * 目的是让用户的 AI **不需要自己实现轮询**，一条请求走完就知道成没成。
 *
 * 用户的 AI 直接 curl，所以这件事只能落在服务端：
 * 带上 `wait` 就阻塞到终态返回 200，不带就还是原来的 202 立即返回。
 * 两条路都留着 —— 浏览器那一侧要的恰恰是 202（点完立刻能接着操作，画布自己轮询）。
 *
 * 为什么值得做：轮询是这套接口里**最容易写错的一段**，而写错的代价是用户以为在跑、
 * 实际早就挂了。2026-08-10 那次就是：AI 盯着一个失败时根本不会变的字段，
 * 等了半天报「没有失败错误文本」。同步等待把这一整类错误从源头去掉了。
 *
 * `wait=1` 默认 180 秒；`wait=<秒>` 自定义，上限 600 —— 再长中间那层网关也不会给你留着。
 * 超时**不取消任务**（也取消不了，钱已经花出去了），改回 202 让它去轮。
 */
const waitMs = (url: URL): number => {
  const raw = url.searchParams.get('wait')
  if (!raw) return 0
  if (raw === '1' || raw === 'true') return 180_000
  const n = Number(raw)
  return Number.isFinite(n) && n > 0 ? Math.min(n, 600) * 1000 : 0
}

/**
 * 等这条任务到终态，超时返回 `null`。
 *
 * **任务本身永远不取消**：`background()` 照旧挂着，超时只是「这次 HTTP 不等了」。
 * 取消是做不到的 —— 单已经下到网关，钱也已经花了，这时候把它扔掉只会变成
 * 一条没人收的产物，正是我们刚修完的那一类故障。
 */
async function raceWait<T>(task: Promise<T>, ms: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), ms)
    timer.unref?.()
  })
  try {
    return await Promise.race([task, deadline])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

/** 画布跑节点时的进度提示。浏览器看的是 node.data.run，这里只是留个日志好排查 */
const logEvent = (e: PipelineEvent) => {
  if (e.type === 'note') console.log(`  · ${e.message}`)
  else if (e.type === 'failed') console.warn(`  ✗ ${e.error}`)
}

// ------------------------------------------------------- 生成中的卡片显示什么

/* 「约还需 X」的历史依据在 domain/eta.ts：按模型 × 分辨率 × 秒数分桶、给中位数和区间（10-15 改的，原来只按模型一个桶） */

/**
 * 正在跑的每条产物此刻的进度，按**产物 id** 索引。
 *
 * 挂在响应顶层，**不进 `graph`** —— `canvasSig()`（canvas.ts）把
 * `JSON.stringify(n.data)` 整个算进内容指纹，进度只要落进 `node.data.run`，
 * 每 4 秒一轮询就击穿指纹、整卡 `replaceChild`，卡面那套十几秒的 CSS 动画
 * 会从第 0 帧重启，永远只播开头一小段。
 *
 * **两个调用方**：GET /api/films/:id 把它当整份负载里的一格；
 * POST /api/progress 只要这一格（那条是窄路，见那儿的注释）。
 * 所以入参是「一组在跑的产物」，不是「一部片」—— 名字是历史，别按名字去理解它的范围。
 *
 * 用产物 id 而不是节点 id，是量过库才定的：绑镜头的卡占一半以上，
 * 而它们大多没有 nodeId（image 1335 条只有 326 条有）。产物 id 则两条定位路径
 * 都是前端现成的数据 —— 绑镜头的走 `shots[].variants[].id`，
 * 游离节点走 `n.data.run.artifactId`（前端那半边见 genArts）。
 */
function filmProgress(running: Artifact[]) {
  const live = liveProgress(running.map((a) => a.id))
  const out: Record<string, unknown> = {}
  for (const a of running) {
    const p = live[a.id]
    const delivery = resultDeliveryProgress(a.params)
    const eta = etaFor(a.kind, a.model, a.params ?? {})
    // 进度和估算两样都没有也照发。**startedAt 一个字段就够画「已跑 42 秒」了，而那是真数** ——
    // 头一回见的模型（桶还没攒够 5 条）恰恰是最需要「这张卡是活的」这个信号的时候，
    // 而它正是两样都没有的那一种。前端 tickGen 里专门有这一支，早先在这儿 continue 掉，
    // 等于把那支代码判了死刑，卡上只剩一句固定的「生成中…」，跟没动一样。
    const one = {
      kind: a.kind,
      // **停轮的判据。** 轮询靠响应里这一格变终态才收手，不是靠「这一轮结束了」。
      status: a.status,
      candidatePending: !!a.params.candidateDeliveryPending,
      candidateSavedCount: Number(a.params.candidateSavedCount) || 0,
      pct: delivery?.pct ?? p?.pct ?? null,
      // 上游这一趟报过几个不同的中间值（0 和 100 之间）。有的模型只报 12 → 50 → 100，那个 50 是「开始生成」不是「做了一半」，
      // 前端只在这里 ≥ 3 时才拿上游百分比去推总时长（10-15，一张 Seedance 2.5 的卡三分钟就 90% 多、然后卡在 99% 十几分钟）
      steps: p?.seq ? new Set(p.seq.filter((v) => v > 0 && v < 100)).size : 0,
      stage: delivery?.stage ?? p?.stage ?? null,
      message: delivery?.message ?? p?.message ?? null,
      detail: delivery?.detail ?? null,
      // 网关侧已耗时，比 updatedAt-createdAt 干净（不含下载和落盘）
      elapsedMs: p?.elapsedMs ?? null,
      startedAt: a.createdAt,
      etaSecs: eta?.secs ?? null,
      // 一半同类任务落在这个区间里（p25–p75）：卡上写「约还需 2–4 分钟」，过了上沿才说「比平常久」
      etaLo: eta?.lo ?? null,
      etaHi: eta?.hi ?? null,
      // 这个估算是从多久的多少条什么样的样本里来的，原样给前端写进 title：估算值必须标注来源
      etaFrom: eta?.basis ?? null,
    }
    out[a.id] = one
    /**
     * 同一条**再按节点 id 挂一份**（前缀 `node:`，跟产物 id 不会撞）。
     *
     * 只按产物 id 索引的话，游离节点这一路整条是死的：`runNode`（domain/run.ts）
     * 开跑时写的是 `{ ...blank, status: 'running' }`，`blank.artifactId` 是 null，
     * 真的 id 要等 `dispatch` **整个跑完**才补上（同文件 583 行）。也就是说
     * 卡上那份 `data.run.artifactId` 在**整个生成过程中**一直是空的，
     * `genArts` 拿不到任何 id，`tickGen` 查不到进度 ——
     * 卡面只剩一句固定的「生成中…」，没有百分比也没有预估。
     * 2026-08-19 用户报的就是这个：「没有预估完成百分比时间」。
     *
     * 绑镜头的那一路不受影响（走 `shots[].variants[].id`，下单就有），
     * 所以这条只是把游离节点补齐，不是替换。
     */
    if (a.nodeId) out[`node:${a.nodeId}`] = one
  }
  return out
}

/**
 * 鉴权。PopX 开放登录（OIDC + PKCE），会话放数据库。
 *
 * 分两层，别混：
 *   1. 认证 —— 你是谁。没登录只能看到登录页。
 *   2. 授权 —— 你能不能花钱。owner 用自己的 PopX 点数；member 得先充值。
 *
 * 生成接口每一次调用都在花真钱，所以第 2 层挡在服务端，
 * 不靠前端隐藏按钮 —— 按钮藏不住 curl。
 */
const PUBLIC = !isLoopbackHost(process.env.HOST ?? defaultHost())

/*
 * 发布交接（src/supervisor.ts，2026-10-09）：容器跑的是 supervisor，它在内网端口上起本进程。
 * 发布时新版本先起在旁边、带 POPX_STANDBY=1「待命」—— 新请求已经归它，但开机那一串恢复（续收生成任务、续跑会话、
 * 巡检、归档队列……）先不跑：老版本还在把手上的会话跑完，两边一起收同一批任务会收两遍。
 * 老版本退出之后 supervisor 叫一声 /api/internal/activate，这边才补跑。没有 supervisor（本机直接 node src/server.ts）时两样都不生效。
 */
const SUPERVISOR_TOKEN = process.env.POPX_SUPERVISOR_TOKEN || ''
let standby = Boolean(SUPERVISOR_TOKEN) && process.env.POPX_STANDBY === '1'
/*
 * 单机版（认证系统）：首次访问进入 /setup 创建所有者账号，后续需要密码登录，见 standaloneLogin。
 * 多用户模式照旧：配不齐 OIDC 一律不起。原来只在对外监听时才拦 —— 但 supervisor 起服务进程时
 * 固定给 HOST=127.0.0.1，那一条从来拦不到容器里的部署；显式写了 POPX_MODE=multi 就该配齐，不看监听在哪。
 */
console.log(`运行模式：${config.mode === 'single' ? 'single（单机版，账号密码登录）' : 'multi（多用户，OIDC 登录）'}`)
/* 生成来源插件（POPX_PROVIDERS，docs/PROVIDERS.md）。写错了就起不来，比清单里悄悄少一个来源好查 */
{
  const plugins = await loadProviderPlugins()
  if (plugins.length) console.log(`生成来源插件：${plugins.join('、')}`)
}
if (config.mode === 'multi' && !config.loginReady) {
  console.error('✗ 多用户模式必须配齐 OIDC_CLIENT_ID / OIDC_CLIENT_SECRET / OIDC_REDIRECT_URI。只给自己用的话去掉 POPX_MODE=multi，走单机版。')
  process.exit(1)
}
// 阶段 O1：单机版改为账号密码登录，不再需要 STANDALONE_PASSWORD 限制
// 向后兼容：如果设了 STANDALONE_PASSWORD 环境变量，仍然保持旧的限制逻辑

const SESSION_COOKIE = 'pop_sid'

function cookies(req: IncomingMessage): Record<string, string> {
  const out: Record<string, string> = {}
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const i = part.indexOf('=')
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim()
  }
  return out
}

/**
 * 认人。两条路，浏览器走 Cookie 会话，别人的 AI 走 `Authorization: Bearer`。
 *
 * 为什么要有第二条：用户把一行提示词粘进自己的 Claude / Codex，那个 AI 手上
 * 只有令牌，拿不到我们的 Cookie。两条路认出来的是同一个 `User`，
 * 所以下游的登录闸门、`canSpend()`、隔离守卫一个字都不用改。
 *
 * `viaToken` 只用来决定要不要吃限频和「令牌不能自己续自己」那条 —— 不参与授权。
 */
function authenticate(req: IncomingMessage): { user: User | null; viaToken: boolean; token: string | null; grant?: { id: string; scopes: string[] } } {
  /*
   * /mcp 的工具回调自家路由（src/mcp/dispatch.ts）：认的是一枚签过的请求头，不是 cookie 也不是令牌。
   * 认下来算「令牌那条路」（viaToken）—— 用户自己的 AI 走 HTTP 时吃的那几条规矩（比如视频提示词补「不加背景音乐」）照样吃，
   * 但只放行这条授权的范围里的路由（routeAllowed，在请求入口判）。
   */
  const dispatched = req.headers[DISPATCH_HEADER]
  if (typeof dispatched === 'string') {
    const gid = verifyDispatch(dispatched)
    const g = gid ? agentGrants.get(gid) : null
    const u = g && g.revokedAt === null ? users.get(g.sub) : null
    return u ? { user: u, viaToken: true, token: null, grant: { id: g!.id, scopes: g!.scopes } } : { user: null, viaToken: false, token: null }
  }
  /*
   * /mcp 工具回给 AI 的签名媒体链接（src/mcp/dispatch.ts 的 signedMediaUrl）：AI 自己的 curl 手上没凭据，
   * 链接自带一枚一小时的签名。认下来同上一条，也只放行授权范围里的路由（媒体那条在「看项目」里）。验不过就照常往下认 cookie / 令牌。
   */
  const rawUrl = req.url ?? ''
  if (rawUrl.startsWith('/media/') && rawUrl.includes('ms=')) {
    const u0 = new URL(rawUrl, 'http://local')
    let rel = ''
    try { rel = decodeURIComponent(u0.pathname.slice('/media/'.length)) } catch { /* 坏编码按没签处理 */ }
    const gid = rel ? verifyMediaSig(rel, u0.searchParams) : null
    const g = gid ? agentGrants.get(gid) : null
    const u = g && g.revokedAt === null ? users.get(g.sub) : null
    if (u) return { user: u, viaToken: true, token: null, grant: { id: g!.id, scopes: g!.scopes } }
  }
  // upload_ticket 发的签名分片链接：只认 POST /api/uploads/chunk，签的是这一次上传（上传号、片数、片大小、过期）
  if (req.method === 'POST' && rawUrl.startsWith('/api/uploads/chunk?') && rawUrl.includes('us=')) {
    const gid = verifyUploadSig(new URL(rawUrl, 'http://local').searchParams)
    const g = gid ? agentGrants.get(gid) : null
    const u = g && g.revokedAt === null ? users.get(g.sub) : null
    if (u) return { user: u, viaToken: true, token: null, grant: { id: g!.id, scopes: g!.scopes } }
  }
  const bySession = sessions.user(cookies(req)[SESSION_COOKIE])
  if (bySession) return { user: bySession, viaToken: false, token: null }
  const m = /^Bearer\s+(\S+)$/i.exec(req.headers.authorization ?? '')
  const byToken = m ? tokens.user(m[1]) : null
  // 认下来的那条原文要留着：可安装技能包要把它写进文件，不然装完还得再配一次
  return { user: byToken, viaToken: Boolean(byToken), token: byToken ? m![1]! : null }
}

/**
 * 令牌请求的限频：进程内滑动窗口，60 次/分钟。
 *
 * 只拦令牌那条路。浏览器 4 秒一轮地轮询影片状态，多开几个标签页就能到 60 ——
 * 把自家页面卡死不是这道闸的目的。它防的是别人的 AI 写了个 while 循环。
 *
 * 不落库、重启清零：这是防手滑刷爆的闸，不是防攻击的墙。
 * 超限的请求**不计入窗口**，否则一个死循环客户端会把自己永久锁死，再也退不出来。
 */
const RATE_MAX = 60
const RATE_WINDOW_MS = 60_000
const rateHits = new Map<string, number[]>()

/**
 * 分片上传自己一档，跟上面那 60 分开数。
 *
 * **不这么分的话，这道闸会专门惩罚它自己要救的那些人**：分片的全部意义
 * 就是把一发拆成几十发，而按发计数等于说「文件越大越容易被限流」——
 * 一段 500 MB 的片子固定是 32 片，再叠上轮询就过线了。
 * 2026-09-23 实测撞到过：450 MB 传到第 18 片被自己这道闸拦下。
 *
 * 240 不是拍的：当初 `MAX_VIDEO_UPLOAD / MAX_UPLOAD_CHUNK` = 32 片一份，
 * 240 就是**一分钟内起七八份大文件**（10-15 上限抬到 2 GB 后一份最多 128 片，一分钟传完一份要 2 GB/分钟的上行，仍碰不到）。真能把这个数跑满的上行是 3.8 GB/分钟，
 * 这条产品线上不存在 —— 也就是说它对老实人等于不存在，对死循环照样是有限的。
 */
const RATE_MAX_CHUNK = 240
const chunkRateHits = new Map<string, number[]>()

/** 返回 0 = 放行；否则是 Retry-After 的秒数 */
function rateLimit(sub: string, chunk = false): number {
  const [hits, max] = chunk ? [chunkRateHits, RATE_MAX_CHUNK] : [rateHits, RATE_MAX]
  const t = Date.now()
  const recent = (hits.get(sub) ?? []).filter((x) => x > t - RATE_WINDOW_MS)
  if (recent.length >= max) {
    hits.set(sub, recent)
    return Math.max(1, Math.ceil((recent[0]! + RATE_WINDOW_MS - t) / 1000))
  }
  recent.push(t)
  hits.set(sub, recent)
  return 0
}

/** 客户端 IP：网关 / 主控在前面时取 x-forwarded-for 的第一段，只用来显示和限频，不参与授权 */
/** /api/edge-probe 的限频：IP → 最近一分钟的请求时刻 */
const EDGE_PROBE = new Map<string, number[]>()
function clientIpOf(req: IncomingMessage): string {
  const xf = req.headers['x-forwarded-for']
  const first = (Array.isArray(xf) ? xf[0] : xf)?.split(',')[0]?.trim()
  return first || req.socket.remoteAddress || ''
}

// ---------------------------------------------------------------- 连接你的 AI（/connect/*，2026-10-11）
/*
 * 授权方式是用户定的：AI 发起 → 给用户一个链接 → 用户在自己浏览器（已登录）打开同意页、点允许 → 页面出码 → 贴回给 AI → AI 拿码 + PKCE 换授权。
 * 云端、本机同一套（不跳回 127.0.0.1）。码 10 分钟、一次性、错 5 次锁；发起和换授权按 IP 限频，防有人拿着请求 id 慢慢试。
 */
const CONNECT_MD = readFileSync(resolve(import.meta.dirname, 'web/connect.md'), 'utf8')
const CONNECT_INSTALLER = readFileSync(resolve(import.meta.dirname, 'remote/connect-install.mjs'), 'utf8')
const connectHits = new Map<string, number[]>()
function connectLimited(key: string, max: number): boolean {
  const t = Date.now()
  const recent = (connectHits.get(key) ?? []).filter((x) => x > t - 60_000)
  if (recent.length >= max) { connectHits.set(key, recent); return true }
  recent.push(t); connectHits.set(key, recent)
  if (connectHits.size > 5000) connectHits.clear()
  return false
}
async function readForm(req: IncomingMessage): Promise<URLSearchParams> {
  let n = 0
  const chunks: Buffer[] = []
  for await (const c of req) { n += (c as Buffer).length; if (n > 10_000) throw new RequestBodyTooLarge(); chunks.push(c as Buffer) }
  return new URLSearchParams(Buffer.concat(chunks).toString('utf8'))
}
async function connectRoute(req: IncomingMessage, res: ServerResponse, url: URL, path: string, method: string, me: User | null): Promise<void | false> {
  const locale = resolveRequestLocale(req, me?.sub ?? null)
  const origin = publicOrigin(req, url)
  const ip = clientIpOf(req)
  const html = (status: number, body: string) => {
    res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-frame-options': 'DENY',
      'content-security-policy': "frame-ancestors 'none'", 'referrer-policy': 'no-referrer', 'content-language': locale, 'vary': 'accept-language, cookie' })
    res.end(body)
  }
  if (method === 'GET' && path === '/connect.md') {
    res.writeHead(200, { 'content-type': 'text/markdown; charset=utf-8', 'cache-control': 'no-store' })
    return void res.end(CONNECT_MD.replaceAll('{{BASE}}', origin))
  }
  if (method === 'GET' && path === '/connect/install.mjs') {
    res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store' })
    return void res.end(CONNECT_INSTALLER.replaceAll('{{BASE}}', origin))
  }
  /*
   * 给 Claude Code 的插件（随包 Skill，src/plugin/popxtv/，见 src/mcp/plugin.ts）。里面没有任何凭据，公开发：
   * plugin.json 是连接脚本用的（每个文件一项，base64），plugin.zip 是给想自己装的人的同一份。
   */
  if (method === 'GET' && (path === '/connect/plugin.json' || path === '/connect/plugin.zip')) {
    const { marketplaceFiles } = await import('./mcp/plugin.ts')
    const m = marketplaceFiles(origin)
    if (path.endsWith('.json')) {
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
      return void res.end(JSON.stringify({ marketplace: 'popxtv', plugin: 'popxtv', version: m.version, hash: m.hash, files: m.files.map((f) => ({ path: f.path, base64: f.data.toString('base64') })) }))
    }
    const entries: ZipEntry[] = m.files.map((f) => ({ name: 'popxtv-marketplace/' + f.path, data: f.data, size: f.data.length, mtime: Date.now() }))
    res.writeHead(200, { 'content-type': 'application/zip', 'content-length': zipSize(entries), 'cache-control': 'no-store', 'content-disposition': contentDisposition('popxtv-marketplace.zip') })
    return void (await streamZip(res, entries))
  }
  if (method === 'POST' && path === '/connect/start') {
    if (!config.signingSecret) return json(res, { error: '这台服务没开连接功能（缺 POPX_SIGNING_SECRET）' }, 503)
    if (connectLimited('start:' + ip, 10)) return json(res, { error: '发起太频繁，一分钟后再试' }, 429)
    const b = await readJson<{ client?: unknown; code_challenge?: unknown; code_challenge_method?: unknown }>(req, 10_000)
    const challenge = typeof b.code_challenge === 'string' ? b.code_challenge : ''
    if (!/^[A-Za-z0-9_-]{43,128}$/.test(challenge) || b.code_challenge_method !== 'S256') return json(res, { error: '要带 code_challenge（S256）' }, 400)
    const client = typeof b.client === 'string' && b.client.trim() ? b.client.trim() : 'AI'
    const r = agentGrantRequests.create({ client, scopes: [...MCP_SCOPES], codeChallenge: challenge, startIp: ip })
    return json(res, { request_id: r.id, url: origin + '/connect/' + r.id, expires_in: Math.round((r.expiresAt - r.createdAt) / 1000) })
  }
  if (method === 'POST' && path === '/connect/token') {
    if (connectLimited('token:' + ip, 20)) return json(res, { error: '尝试太频繁，一分钟后再试' }, 429)
    const b = await readJson<{ request_id?: unknown; code?: unknown; code_verifier?: unknown }>(req, 10_000)
    const out = agentGrantRequests.redeem(String(b.request_id ?? ''), String(b.code ?? ''), String(b.code_verifier ?? ''))
    if ('error' in out) return json(res, { error: out.error }, 400)
    console.log('[connect] ' + out.grant.sub + ' 连上了一个 AI：' + out.grant.client + '（' + out.grant.id + '）')
    return json(res, { credential: out.secret, grant_id: out.grant.id, scopes: out.grant.scopes, mcp_url: origin + '/mcp' })
  }
  const m = /^\/connect\/([A-Za-z0-9_-]{16,64})(\/decision)?$/.exec(path)
  if (!m) return false
  if (!m[2] && method === 'GET') {
    if (!me) { res.writeHead(302, { location: '/oauth/login?returnTo=' + encodeURIComponent(path) }); return void res.end() }
    const r = agentGrantRequests.get(m[1]!)
    if (!r || r.expiresAt < Date.now()) return html(410, connectMessagePage('这次请求已失效', '回到你的 AI 那边，让它重新发起连接。', locale))
    if (r.status !== 'pending') return html(409, connectMessagePage('这次请求已经处理过了', '要再连一次，让你的 AI 重新发起。', locale))
    return html(200, connectConsentPage({ id: r.id, csrf: r.csrf, account: me.name || me.username || me.sub, client: r.client,
      scopes: r.scopes, createdAt: r.createdAt, startIp: r.startIp }, locale))
  }
  if (m[2] && method === 'POST') {
    if (!me) return html(401, connectMessagePage('先登录', '登录 PopxTV 以后，再打开 AI 给你的那个链接。', locale))
    // 只认我们自己的页面提交（全站没有 CSRF 令牌，这一页自己带一枚，外加核来源）。
    // 同意页设了 no-referrer，浏览器提交表单时 Origin 会发成 "null" —— 所以同时认 Sec-Fetch-Site: same-origin（浏览器自己加、页面脚本改不了）
    const o = req.headers.origin, site = req.headers['sec-fetch-site']
    if (o !== origin && site !== 'same-origin') return html(403, connectMessagePage('请求来源不对', '请直接在 PopxTV 的页面上点。', locale))
    const f = await readForm(req)
    try {
      const code = agentGrantRequests.decide(m[1]!, me.sub, f.get('csrf') ?? '', f.get('decision') === 'allow')
      return html(200, code ? connectCodePage(code, locale) : connectMessagePage('已拒绝', '这个 AI 没有连上，可以关掉这一页。', locale))
    } catch (e) {
      return html(400, connectMessagePage('没能处理', e instanceof Error ? e.message : String(e), locale))
    }
  }
  return false
}

/** Secure 只在 https 部署下加；本机 http 调试加了浏览器就不存 Cookie 了 */
const setSession = (id: string) =>
  `${SESSION_COOKIE}=${id}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${30 * 86400}` +
  (config.oidc.redirectUri.startsWith('https://') ? '; Secure' : '')

/**
 * 这台服务对外的那个地址。
 *
 * 协议要认 `X-Forwarded-Proto`：公网那台在 TLS 终止代理后面，进程自己看到的永远是 http ——
 * 直接用 `url.protocol` 会让手册通篇写成 `http://`，照着抄的 AI 就把 `Authorization: Bearer`
 * 明文发出去了。凡是要把地址写进给外面看的文本里（`/skill.md`、报价里的充值提示），都走这个。
 */
const PUBLIC_ORIGIN = (process.env.PUBLIC_ORIGIN ?? '').trim().replace(/\/+$/, '')
function publicOrigin(req: IncomingMessage, url: URL): string {
  /* 用户的入口是 CDN（2026-10-26：「video.cdn.popx.com，我的用户后面都会走这个入口」）。火山 CDN 回源时把 Host 改成源站
     video.host.popx.com，按 Host 算出来的永远是源站（经 CDN 取的 skill.md 里 16 处全是 host 域名，实测）。
     配了 PUBLIC_ORIGIN 就以它为准；本机 / 预演那种回环地址照旧按请求算，检查脚本和预演实例拿到的还是自己 */
  if (PUBLIC_ORIGIN && !/^(localhost|127\.|\[::1\]|0\.0\.0\.0)/.test(url.hostname)) return PUBLIC_ORIGIN
  const fwd = String(req.headers['x-forwarded-proto'] ?? '').split(',')[0]!.trim()
  const proto = fwd === 'https' || fwd === 'http' ? fwd : url.protocol.replace(':', '')
  return `${proto}://${url.host}`
}

/** 今天零点（服务器本地时区）。每日上限按自然日算，不是滚动 24 小时 —— 「明天就恢复」好理解得多 */
const startOfToday = () => {
  const d = new Date()
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

/** 点数一律留两位。余额、估价、差额三个数要用同一把尺，不然「还差 0」这种话会印出来 */
const pt2 = (n: number) => Math.round(n * 100) / 100

export interface SpendGate {
  ok: boolean
  reason?: string
  /** 这一单的估价（点）。估不出来时不带 */
  need?: number
  /** 当下真能花的（余额和今日剩余额度里更小的那个）。owner 只受额度约束，没设额度时不带 */
  budget?: number
}

/**
 * 能不能花钱。
 * owner 不看余额（花的是他自己的 PopX 点数）；member 必须有余额。
 * 充值已经接上（PopX 开放充值），但 POINTS_PER_YUAN 没配之前下不了单，
 * 所以 member 余额一律是 0 —— 那是缺定价，不是 bug。
 *
 * 每日上限**两种角色都吃**：令牌一旦泄漏，损失封顶就靠它。
 * owner 给自己设上限是在保护他自己的 PopX 点数，没有理由放行。
 *
 * ## `need` —— 「够不够付这一单」
 *
 * 不传 `need` 时判据是「**有没有**余额」（`credits > 0`），那是这道闸原本的样子。
 * 它有个结构性缺口：余额剩 0.01 点也放行，而单笔最贵的视频是 150 点 ——
 * 用户能一次透支 ¥15，扣成负数之后才被下一单拦住。
 *
 * `settle()` 那边「余额允许扣成负数」的理由**仍然成立**（钱已经在网关花掉了，
 * 抹平账面只会让所有者查不出差额），但它覆盖的是「跑完发现实收比估价多」，
 * 不覆盖「下单时就知道不够还放行」。后者就是这里补的。
 *
 * 估价**只是估价**（CLAUDE.md：实际扣点以任务返回的 `chargedPoints` 为准），
 * 所以这道闸只挡「明显不够」，不做精确对账 —— 估不出价的路径照旧走老判据，
 * 宁可放行也不要因为估价拿不到就把人挡在门外。
 */
function canSpend(u: User | null, need?: number | null, kind: 'llm' | 'generation' = 'generation'): SpendGate {
  // The selected provider owns balances and settlement. Authentication remains local.
  return u ? { ok: true } : { ok: false, reason: '请先登录' }
}

/**
 * 分镜表这一路的估价（画布那一路是 `quoteNode` / `quoteChain`）。
 *
 * 跟 `quoteChain` 同一条口径：**报低不报高，估不出来回 null**。
 * 拿不到就让 `canSpend` 退回老判据 —— 模型清单一时拉不到不是把人挡在门外的理由。
 *
 * 有意报低的一处：`wantAudio` 一律按 false 估，而真跑的时候
 * `assembleVideoPrompt` 可能判出要带音轨（部分模型带音更贵）。
 * 这跟 `POST /api/quote` 是同一个口径 —— 两处报出不一样的数字比报低更难查。
 */
async function quoteShot(shot: Shot, kind: 'still' | 'motion', tier: VideoTier): Promise<number | null> {
  const film = films.get(shot.filmId)
  if (!film) return null
  const d = await discover().catch(() => null)
  if (!d) return null
  // 清晰度一起传，理由见 imagePoints：4K 那一档的最低价可能不是全场最低价
  if (kind === 'still') return imagePoints(d, film.imageModel, film.imageQuality)
  const m = await resolveMotion(tier === 'final' ? film.finalVideoModel : film.draftVideoModel, {
    aspectRatio: film.aspectRatio,
    resolution: videoResolutionForTier(tier, film.resolution),
    durationSeconds: shot.durationSeconds,
    mode: 'first_frame',
    wantAudio: false,
  }).catch(() => null)
  return m ? pt2(m.estimatedPoints) : null
}

/**
 * 「用户点的这一下」有没有已经算过了。**每个花钱的入口都要过这一关。**
 *
 * 为什么需要：容器一重启就是 30 秒打不开，这期间用户点的那一下会失败。
 * 我们希望前端自己悄悄重发，让重启对他只是「等得久了一点」——
 * 可**花钱的请求不能盲目重发**：网络错误分不清「压根没送到」和
 * 「送到了、活也干了、只是回包丢在半路」，第二种情况下重发就是重复下单重复扣费
 * （这正是「只有在确定没拿到 jobId 时才能重试」那条规矩要防的事）。
 *
 * 解法是把判断权从「客户端猜」换成「服务端记」：客户端给每一次点击配一个 key，
 * 重发时带同一个；这里认 key 不认次数，第二次直接回「收到了」而不再下单。
 *
 * **没带 key 一律放行** —— 老版本前端、CLI、别人的 AI 都不会带，
 * 它们本来就没有自动重发，这道闸对它们没有意义，不能因此把人挡在门外。
 */
const firstTime = (req: IncomingMessage, sub: string): boolean => {
  const key = req.headers['idempotency-key']
  if (typeof key !== 'string' || !key.trim()) return true
  return idem.claim(key.trim().slice(0, 100), sub)
}

/**
 * 建项目需要把同一个幂等请求的**原响应**拿回来，不能只回 firstTime 的 skipped。
 * 用账号和 key 算稳定 id 后，重发可以直接读到第一次建出的 film；不同账号即使碰巧
 * 使用同一个 key，也会落到完全不同的 id。没带 key 的 CLI / 第三方调用仍走随机 UUID。
 */
/** 同上那招，给别的「建一条」用：scope 分开，同一个 key 在不同入口算出不同的 id */
const idempotentId = (req: IncomingMessage, sub: string, scope: string): string | null => {
  const raw = req.headers['idempotency-key']
  if (typeof raw !== 'string' || !raw.trim()) return null
  const hex = createHash('sha256').update(`${scope}\0${sub}\0${raw.trim().slice(0, 100)}`).digest('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`
}

/**
 * 正在打包的发布（作品 id → 那一单的结果）。同一个幂等键的重发撞上第一单还没打包完时，**等它**，不另起一条。
 * 只在本进程里有效：热交接 / 重启之后第一单没了，重发会用同一个 id 重新打包（拷文件按源路径哈希命名，不会堆重复）。
 */
const sharePublishing = new Map<string, Promise<{ status: number; body: unknown }>>()

const idempotentFilmId = (req: IncomingMessage, sub: string): string | null => {
  const raw = req.headers['idempotency-key']
  if (typeof raw !== 'string' || !raw.trim()) return null
  const key = raw.trim().slice(0, 100)
  const hex = createHash('sha256').update(`film-create\0${sub}\0${key}`).digest('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`
}

/**
 * 能不能看见这一行。owner 看全部（点数是他的）；member 只看自己的。
 *
 * **`ownerSub` 为 NULL 一律归 owner** —— 那是发令牌之前建的东西，
 * 当时没有这一列可填，也不写回填脚本（owner 可能还没登录过，那时没有 sub）。
 */
const mine = (row: { ownerSub: string | null } | null | undefined, u: User): boolean =>
  Boolean(row) && (u.role === 'owner' || row!.ownerSub === u.sub || canSeeUser(u, row!.ownerSub ?? ''))

/**
 * 只读那一面（2026-10-13）：`mine()` 管得了的，加上「看得到这个人的项目」的（canViewProjectsOf：
 * 有成员 / 回收站页的管理员看所有人的项目，只有受保护账号的对他隐藏）。**只给读的路径用** ——
 * 守卫在 GET 上换成它，写照旧走 mine()，所以放宽的只是「看」。NULL 归所有者，同 mine()。
 */
const seen = (row: { ownerSub: string | null } | null | undefined, u: User): boolean =>
  mine(row, u) || (Boolean(row) && canViewProjectsOf(u, row!.ownerSub ?? users.owner()?.sub ?? ''))

/**
 * 「这一行是谁的」，**只在不是 `me` 的时候才回值**。
 *
 * 给的是判据而不是原料：调用方要回答的是「这是不是别人的东西」，
 * 而那件事在 `ownerSub` 上答不了 —— NULL 既可能是历史数据（归所有者）、
 * 也可能是调用方自己。让每个调用方各判一遍，迟早有一处把所有者自己的老片
 * 判成「别人的」。口径跟 `mine()` 同一条：NULL 归所有者。
 */
/**
 * 「用这个模板」：作品快照在我名下摊成一部新片，计数 +1。两个入口共用 ——
 * 详情页那颗（POST /api/shares/:id/copy），和「查看制作过程」只读画布顶栏的「复制项目」（POST /api/films/<预览工程>/copy）。
 */
function copyShare(id: string, me: User): { status: number; body: unknown } {
  const share = shares.get(id)
  // 作者关了模板的（10-13）本来就不存快照 —— 先说清是「没开放」，别报成「不在了」
  if (share && !share.template) return { status: 403, body: { error: '作者没有开放这个模板' } }
  const snap = share ? shares.snapshotOf(id) : null
  if (!share || !snap) return { status: 404, body: { error: '这份分享不在了' } }
  // 没过审的只有作者自己（和所有者）能复制 —— 墙上根本没挂它，这条路径挡的是「链接被人拿到了」的情况
  if (share.status !== 'approved' && !mine(share, me)) return { status: 403, body: { error: '这份分享还没通过审核' } }
  const film = restoreSnapshot(snap, me.sub, undefined, { base: share.title })
  const copies = shares.countCopy(id)
  console.log(`[share] ${me.sub} 复制《${share.title}》→ ${film.id}（第 ${copies} 次）`)
  return { status: 201, body: { film, copies } }
}

function filmOwner(row: { ownerSub: string | null; id?: string }, me: User): { sub: string; name: string } | null {
  /* TV Show 预览工程挂在系统号名下，只读页顶栏要写的是作品的作者（「这是 X 分享的画布」） */
  const pv = row.id ? previewOwner(row.id) : null
  if (pv) return { sub: pv.sub ?? 'owner', name: pv.name }
  const sub = row.ownerSub ?? users.owner()?.sub ?? null
  if (!sub || sub === me.sub) return null
  const u = users.get(sub)
  return { sub, name: u ? u.name || u.username || u.sub.slice(0, 8) : sub.slice(0, 8) }
}

/**
 * 列表查询的作用域。**默认只看自己的，所有者也一样。**
 *
 * 原先 owner 一律不过滤，理由是「点数是他的，他有权看」。权是有，但**列表不是权限，是工位**：
 * 用户实测的原话是「测试用户新建的工程，我的账户也能显示了？理论上应该账号分离」——
 * 别人的半成品混进自己的影片列表，人多几个就没法用了。
 *
 * 所以拆成两件事：
 *   - **看得见什么**（这里）：默认只有自己的。所有者加 `?all=1` 才看全部。
 *   - **动得了什么**（`mine()`）：所有者仍然管得了每一部片 —— 出了事要能查、能删、能对账。
 *
 * `orphans` 是所有者名下那些 `ownerSub IS NULL` 的老数据（发令牌之前建的）。
 */
const scopeOf = (u: User, all = false): Scope => {
  if (!all) return { sub: u.sub, orphans: u.role === 'owner' }
  const p = permOf(u)
  // 超管的「全部」是真全部；管理员的「全部」是他管得着的那批人 + 他自己（`adminScope`）；
  // 普通成员传了 all=1 也还是只有自己的 —— 这一句是那道闸
  // 10-13 起管理员的「全部」是看项目的范围（viewProjectScope）：有成员 / 回收站页就是所有不受保护的人，见 perm.ts
  return p.super ? {} : p.admin ? viewProjectScope(u) : { sub: u.sub }
}

/** `?all=1` —— 只有所有者按得动，member 传了也没用（`scopeOf` 里判的） */
const wantsAll = (url: URL) => url.searchParams.get('all') === '1'

/**
 * 一次生成给调用方看的那一面：**跑到哪儿了、为什么没成、扣了多少点**。
 *
 * 为什么非有这一面不可：花钱的接口一律回 202，真正的活在后台跑。
 * 在这之前，定妆照那条路上调用方能观察到的只有资产的 `refImages` ——
 * 出图成功它会多一张，**失败则什么都不会变**。于是「还在跑」和「五次全挂了」
 * 在接口上长得一模一样，只能靠等，而它永远等不到。
 *
 * 2026-08-10 有位用户用 Codex 接进来做片，撞的就是这个：
 * 云教练那五次全部失败在「分组 auto 下模型 gemini-3-pro-image 的可用渠道不存在」，
 * 他的 AI 只报得出「没有失败错误文本」，因为我们确实一个字都没给它。
 *
 * 只挑事实字段，不挑提示词和参数：这条会被轮询，别把整行产物塞进去。
 * `error` 原样透出 —— 那句「可用渠道不存在」正是要让人看见的东西，
 * 换成「生成失败」等于把唯一有用的线索抹掉。
 */
/**
 * 视频模型在清单里排第几（用户 2026-08-19 定的）：H3 → seedance → omni → 其余 → VEO。
 *
 * **这不是把模型清单写死。** 网关报什么就有什么，一个都不增删；这里只按**家族关键词**
 * 给个权重，再拿它做一次稳定排序 —— 同一家里的先后、以及网关新上的模型，都照旧跟着网关走。
 * 认不出来的给 5（omni 之后、VEO 之前）：新模型不会被埋到最底下看不见，
 * 也不会顶掉他点名要置顶的那几家。
 *
 * 只动**显示顺序**，不动任何默认值：节点用哪个模型走的是 params.model / 影片设置
 * （FILM_DEFAULT_MODELS 那份常量），谁都没拿「清单第一个」当默认，所以排序不改花钱行为。
 *
 * **只给 /api/node-specs 用，不给 /api/models 用。** 后者是别人的 AI 读的那份，
 * 而这个顺序把 H3 顶到第一位 —— minimax-h3-2k 是 35 点/条，全场最贵的那个。
 * 人挑模型时价钱就写在行里，是他自己的偏好；让 AI 照顺序挑，就成了我们替他把最贵的
 * 推到手边。那份每条都带 billingType 和单价，让它按价钱和能力挑，别按我们排的顺序挑。
 */
const VIDEO_ORDER: [string, number][] = [['h3', 0], ['seedance', 1], ['omni', 2], ['veo', 9]]
const videoRank = (m: { id: string; label?: string }): number => {
  const key = (m.id + ' ' + (m.label ?? '')).toLowerCase()
  for (const [word, rank] of VIDEO_ORDER) if (key.includes(word)) return rank
  return 5
}

/**
 * 三份模型清单共用的「标记」栏（`/api/node-specs`、`/api/models`，以及 Agent 的 list_models）。
 *
 * 四栏，前两栏是画的、后两栏是判的：
 *
 * - `badge` —— 资质胶囊的**覆盖值**。空串 = 没配过，前端照旧自己推断（canvas.ts 的
 *   `modelChan`：网关报了 channelLabel 且名字里没写过它）；`'-'` = 明确不标。
 *   **不要在这儿把推断结果算好发下去** —— 那样所有者只要保存过一次，
 *   当时的推断值就凝固进库里了，以后换渠道也不会跟着变。
 * - `tag` —— 角标文案（青色那颗），空 = 不画。
 * - `certified` —— 这个模型是不是「仅认证用户」。
 * - `locked` —— **对这次请求的这个人**而言调不调得动。前端拿它标灰，
 *   两栏都发是因为它们回答的是两个问题：一个是模型的属性，一个是「你行不行」，
 *   而所有者自己看后台时 certified 为真、locked 为假，只发一栏画不出那一屏。
 *
 * `locked` 只是**省一次失败**：真闸在 `domain/models.ts` 的 assertUsable，
 * 挂在两个 produce* 上。清单里标灰拦不住手上记着 id 的调用方。
 */
const marksOf = (m: { badge: string; tag: string; certified: boolean }, certified: boolean) => ({
  badge: m.badge,
  tag: m.tag,
  certified: m.certified,
  locked: m.certified && !certified,
})

/**
 * 产物 `params.delivered` 里那串「5504x3072」拆成两个数。
 *
 * 为什么这一栏必须下发到前端：画布标题条右端那个「宽 × 高」原来是**量 DOM** 量出来的
 * （canvas.ts 的 natSeen 读 img.naturalWidth）。2026-08-19 卡片图换成 1024 宽的服务端
 * 缩略图之后，量到的就是缩略图的尺寸 —— 一张真身 5504×3072 的图，标题条上写着
 * 「1024 × 576」，还挂着一句「这张画面量出来就是这么大（产物实测）」的 tooltip 打包票。
 * 那次改动的文件头（thumb.ts）列了三条明知故犯，漏了这一条：它换掉的那个 img，
 * 正是 2026-08-06 起用来量真身的那个元素。
 *
 * 所以尺寸得跟着**数据**走，不跟着像素走。
 *
 * 拿不到就返回 null，前端照旧回落去量 DOM —— 老产物没有这一栏，
 * 而「量出来的比没有强」，只是不能再冒充「实测」（见 canvas.ts 的 resOf）。
 */
function deliveredWH(raw: unknown): { w: number; h: number } | null {
  const m = /^(\d+)x(\d+)$/.exec(String(raw ?? '').trim())
  if (!m) return null
  const w = Number(m[1]), h = Number(m[2])
  return w > 0 && h > 0 ? { w, h } : null
}

/**
 * 这个文件真身多大 —— 凡是画布上会出现、而产物行里没记下尺寸的，都靠它现量。
 *
 * 按 `路径:字节数:mtime` 缓存，跟 `thumb.ts` 的键一个路数：
 * 这些文件不会再变，所以第一次之后永久命中；带上 size/mtime 是防同名覆盖
 * （产物那条路 `normalizeAspect` 会就地重写文件，只按路径做键会发陈旧的数出去）。
 *
 * 量不出来就当没有：这一格是「显示得更准」，不是功能。一次 ffprobe 失败
 * （文件没了、不是媒体、ffprobe 缺席）绝不能让整张画布打不开 —— 调用方吞掉异常。
 */
type InputMediaMeta = {
  w: number
  h: number
  bytes: number
  duration: number
  format?: string
  codec?: string
  audioCodec?: string
  fps?: string
}
const dimsCache = new Map<string, InputMediaMeta>()

/**
 * 同一个文件正在量 → 共用一个 promise。见 `thumb.ts` 的 inflight，同一个理由，
 * 但这儿更要紧：**画布是轮询的**。最大那张片子冷启动要量 73 个文件、约 1.5 秒，
 * 而轮询间隔比这短 —— 没有这道闸，上一发还没量完下一发又整批重量一遍，
 * 每多一发就多 fork 一批 ffmpeg，越堵越量、越量越堵。
 */
const dimsRunning = new Map<string, Promise<InputMediaMeta | null>>()

async function mediaDims(rel: string): Promise<InputMediaMeta | null> {
  const full = resolve(config.dataDir, rel)
  // 目录穿越照 serveMedia 那道闸判。这儿的 rel 都是我们自己写进库的，
  // 但「自己写的」这个前提以后可能不成立，多这三行不亏
  const inside = relative(config.dataDir, full)
  if (inside.startsWith('..') || resolve(config.dataDir, inside) !== full) return null

  let st: { size: number; mtimeMs: number } | null = await stat(full).then((x) => (x.isFile() ? x : null)).catch(() => null)
  /* 本机只做临时中转（2026-10-15）：本机删了的不拉回来（一张画布上百个节点，为了标题条上一个数把媒体库拖回本机不值），
     ffprobe 通过源站受保护流恢复后读取本地缓存 */
  let src = full
  if (!st) {
    const cloud = storedFiles.get(storageKeyOf(inside))
    const url = cloud ? await cloudLocal(inside).catch(() => null) : null
    if (!cloud || !url) return null
    st = { size: cloud.size, mtimeMs: cloud.uploadedAt }
    src = url
  }
  const size = st.size

  const key = `${full}:${st.size}:${Math.round(st.mtimeMs)}`
  const hit = dimsCache.get(key)
  if (hit) return hit
  const running = dimsRunning.get(key)
  if (running) return running

  const task = (async () => {
    try {
      const { width, height, duration, format, codec, audioCodec, fps } = await probe(src)
      const formatHint = extname(full).replace(/^\./, '').toLowerCase() || format
      const v = { w: width, h: height, bytes: size, duration, format: formatHint, codec, audioCodec, fps }
      // 只留这么多：一个长期跑着的进程不该因为看过几千张图就一直占着内存。
      // 满了整片清掉而不是 LRU —— 重新量一次是几毫秒的事，不值当为它写个链表
      if (dimsCache.size > 2000) dimsCache.clear()
      dimsCache.set(key, v)
      return v
    } catch {
      return null
    } finally {
      dimsRunning.delete(key)
    }
  })()
  dimsRunning.set(key, task)
  return task
}

const jobView = (a: Artifact) => ({
  id: a.id,
  status: a.status,
  path: a.path,
  archive: a.archive,
  error: a.error,
  points: a.points,
  settled: a.settled,
  refunded: a.refunded,
  model: a.model,
  createdAt: a.createdAt,
  updatedAt: a.updatedAt,
  /*
   * 失败的时候顺手把判读一起发出去（domain/failure.ts）。
   *
   * 这不是给画布加的 —— 画布走的是 nodeFails 那条。这一条是给**用户自带的 AI**：
   * 它走 HTTP，看得到的只有响应体，于是 skill.md 里一直教它「拿 error 里的字自己分诊」，
   * 手写了三行关键词表。同一件事我们服务端有 60 个措辞家族的判据，
   * 让它照三行关键词猜，猜错的那几种正好是处置相反的（审核要改词、忙要重发）。
   * 三个入口口径一致那条规矩（CLAUDE.md）说的就是这种情形。
   */
  ...(a.status === 'failed' ? { fail: failCard(a) } : {}),
})

/** 图片操作轮询专用；只发结果展示所需字段，不把整个上游 raw 暴露给浏览器。 */
const imageOperationView = (a: Artifact) => ({
  ...jobView(a),
  kind: a.kind,
  operation: typeof a.params.operation === 'string' ? a.params.operation : '',
  operationParameters: a.params.operationParameters && typeof a.params.operationParameters === 'object'
    ? a.params.operationParameters : {},
  sourceArtifactId: typeof a.params.sourceArtifactId === 'string' ? a.params.sourceArtifactId : null,
  sourceResultIndex: Number.isInteger(Number(a.params.sourceResultIndex)) ? Number(a.params.sourceResultIndex) : null,
  textOutput: a.params.textOutput && typeof a.params.textOutput === 'object' ? a.params.textOutput : null,
  candidates: artifactCandidates(a),
  ...(cardArtifactView(a).layerComposition ? { layerComposition: cardArtifactView(a).layerComposition } : {}),
})

/** 资产每次出接口都带来源和引用项目；Agent/HTTP 不能再把全局记录伪装成本项目自产。 */
const assetOriginView = (a: Asset) => {
  const refs = assets.references(a.id)
  const source = refs.find((r) => r.source)
  const imported = a.sourceAssetId ? assets.get(a.sourceAssetId) : null
  const origin = imported ? assets.references(imported.id).find((r) => r.source) : null
  return {
    sourceProject: source ? { id: source.filmId, title: source.title } : null,
    importedFromAssetId: a.sourceAssetId,
    importedFromProject: origin ? { id: origin.filmId, title: origin.title } : null,
    shared: a.shared === 1,
    references: refs.map((r) => ({
      project: { id: r.filmId, title: r.title }, source: r.source, shots: r.shots, cards: r.cards, style: r.style,
    })),
  }
}

/**
 * 一部片「名下的资产」该按谁算 —— **按影片的主人，不是按看的人**。
 *
 * 所有者打开成员的片子时（他管得着每一部），画布上要显示的是这部片真正引用着的资产，
 * 那些是成员建的。换成他自己那份清单，画布上每个角色节点都会指向空气。
 * 分镜按名字解析资产也是同一个道理，所以两处共用这个。
 */
const filmScope = (f: Film): Scope => {
  if (f.ownerSub) return { sub: f.ownerSub, orphans: users.get(f.ownerSub)?.role === 'owner', filmId: f.id }
  /*
   * 无主的片子（发令牌之前建的）**不能落到「不过滤」**。落到那儿的后果是实测出来的：
   * 用所有者的账号打开真库里那部无主片「雨夜」，`GET /api/films/:id` 回的资产是 79 个 ——
   * 别人的角色、场景、风格全在里面，画布上的选资产、@ 提及、分镜按名字解析全都看得见，
   * 连 `checkRef` 都会放行「把别人的资产绑到这张画布上」。
   *
   * 按「`ownerSub IS NULL` 一律归所有者」这条既有规矩，它该看见的是
   * 所有者自己的 + 那批老资产。所有者还没登录过（拿不到 sub）时就只剩老资产。
   */
  const owner = users.list().find((u) => u.role === 'owner')
  return { sub: owner?.sub, orphans: true, filmId: f.id }
}

/**
 * 影片的「长相」字段：画幅、全片风格、以及三个模型。
 *
 * 模型原先不收，理由是「模型是运营决定，留给 CLI」。**那条理由站不住**：
 * 画布上点一个节点就能换模型（`nodeTypes.ts` 的 `optionsFrom: imageModels`），
 * 凭什么走接口的人不能换 —— 结果是用户对他的 AI 说「这片子用 seedance 出」，
 * AI 无处可传，只能装没听见。现在收，但**只认网关此刻真给的那几个**（见 `checkModels`）。
 *
 * 「不要在调用方写死模型」这条规矩没有被破：我们仍然不在代码里枚举模型名，
 * 校验用的清单是 `discover()` 实时拉回来的。
 */
/**
 * 这个账号下下一个能用的「未命名项目 N」。
 *
 * 名字必须账号内唯一（`films.byTitle` 是 CLI 和技能寻址影片的路），所以这一步躲不掉；
 * 能躲掉的是**让前端来算** —— 它得先拉一遍全量片单，撞了还要 409 重发。
 * 算在这儿只查一次库，而且和「建」在同一个请求里，不会有两个标签页各算出同一个名字。
 */
function nextUntitled(scope: Scope): string {
  const base = '未命名项目'
  const taken = new Set(films.list(scope).map((f) => f.title))
  if (!taken.has(base)) return base
  for (let i = 2; i <= 999; i++) if (!taken.has(`${base} ${i}`)) return `${base} ${i}`
  return `${base} ${Date.now()}`
}

/**
 * 给没有人工封面的工程从自己的画布素材里挑一张图。
 *
 * 选择用工程 id 做稳定种子：看起来是随机的，但列表轮询不会不断换脸。
 * 这里只接受当前用户有权读取的图片路径；视频暂不直接当封面写入，避免把
 * mp4 当成首页的 img 源。用户后来上传或更换的封面仍然优先，不会被覆盖。
 */
function autoCanvasCover(film: Film, me: User): Film {
  if (film.cover) return film
  const candidates: string[] = []
  const seen = new Set<string>()
  const add = (raw: unknown) => {
    if (typeof raw !== 'string' || !raw || seen.has(raw)) return
    const path = safeRef(raw, me)
    if (path && !seen.has(path)) { seen.add(path); candidates.push(path) }
  }
  for (const n of nodes.list(film.id)) {
    if (n.type === 'image') add(nodeArtifact(n)?.path)
    if (n.type === 'upload') add((n.params as Record<string, unknown> | undefined)?.path)
    if (n.refKind === 'shot' && n.refId && n.type === 'image') add(artifacts.selected(n.refId, 'image', null)?.path)
    if (n.refKind === 'asset' && n.refId) add(assets.get(n.refId)?.refImages.at(-1))
  }
  if (!candidates.length) return film
  const seed = createHash('sha256').update(film.id).digest().readUInt32BE(0)
  const chosen = candidates[seed % candidates.length]
  /* 只写封面、不刷 updatedAt（2026-10-12）：原来走 films.update，管理员列一次全站工程，所有片的「最近更新」都成了那一刻 */
  try { films.setCover(film.id, chosen); return { ...film, cover: chosen } }
  catch { return film }
}

/**
 * 影片的默认清晰度：`imageQuality`（出图档位）和 `resolution`（成片视频分辨率）。
 *
 * 2026-09-26 外部接入方实测：`POST /api/films`、`PATCH /api/films/:id` 传了这两格，
 * 读回来还是 2K / 1080p —— 这两条路由原来压根不读。画布 Agent 的 `set_film`
 * 一直收，所以这里**照它的口径**，不另立一套：去掉首尾空白、非空才写，空串和没传都是不动。
 * 它不校验取值（`high` 这种画质值也会存进清晰度那一格）；要加校验得三处一起加，
 * 以画布 Agent 为准改，不在这一条路由上单独收紧。
 */
function filmQuality(b: { imageQuality?: unknown; resolution?: unknown }): { imageQuality?: string; resolution?: string } {
  const patch: { imageQuality?: string; resolution?: string } = {}
  for (const k of ['imageQuality', 'resolution'] as const) {
    const v = b[k]
    if (typeof v === 'string' && v.trim()) patch[k] = v.trim()
  }
  return patch
}

function filmLook(
  b: { aspectRatio?: unknown; style?: unknown },
  u: User,
  film?: Film,
): { patch: { aspectRatio?: string; styleAssetId?: string | null }; importStyleId?: string } | { error: string } {
  const patch: { aspectRatio?: string; styleAssetId?: string | null } = {}
  if (typeof b.aspectRatio === 'string' && b.aspectRatio.trim()) {
    const r = b.aspectRatio.trim()
    // 具体支持哪些比例由各模型的 schema 决定，网关会挑最接近的一档；这里只拦明显不是比例的串
    if (!/^\d{1,2}:\d{1,2}$/.test(r)) return { error: 'aspectRatio 要写成 16:9 / 9:16 / 1:1 这种形状' }
    patch.aspectRatio = r
  }
  if (b.style !== undefined) {
    if (b.style === null || b.style === '') {
      patch.styleAssetId = null
    } else {
      const key = String(b.style)
      // 已有项目只能选本项目资产；新建项目还没有本地副本，只能从用户明确发布过的
      // 共享库选，建片后立刻复制成本项目资产，绝不把源项目 id 直接绑进来。
      const pool = film ? assets.list('style', filmScope(film)) : assets.shared('style', scopeOf(u))
      const a = pool.find((x) => x.id === key || x.name === key)
      if (!a) {
        return { error: film
          ? `当前项目没有风格资产「${key}」；跨项目风格请先从共享库导入`
          : `共享资产库没有风格「${key}」；先在来源项目明确发布` }
      }
      if (a.kind !== 'style') return { error: `「${key}」是${a.kind}资产，全片风格要用 kind=style 的` }
      if (film) patch.styleAssetId = a.id
      else return { patch, importStyleId: a.id }
    }
  }
  return { patch }
}

/*
 * 上传的两档大小上限和三个魔数嗅探器，2026-08-25 搬去 `pipeline/media.ts`。
 * 搬的理由是画布 Agent 的 `add_resource_node` 要用同一套判断，
 * 而它住在 `agent.ts` 里 —— 从那儿 import `server.ts` 会成环。
 * 一个字节都没改，判据和注释都跟着搬过去了。
 */

/**
 * 这个人能不能取这个媒体文件。`seg` 是 `/media/` 后面的路径段。
 *
 * 只认三种形状，都是落盘时自己定的（`destFor` / `POST /api/uploads`）：
 *   `films/<filmId>/...`   —— 分镜产物和成片，按影片主人判
 *   `assets/<assetId>-...` —— 定妆照，文件名前缀就是资产 id
 *   `uploads/<sub>/...`    —— 用户自己传上来的图，目录名就是主人
 *   `styles/<id>-<version>.<ext>` —— 超管发布的官方风格封面快照，所有登录用户可读
 *   `shares/<shareId>/...` —— 分享到首页的快照，作者自己按按钮公开的，**谁都能看**
 * 其它形状说明目录结构变了，这里没跟上 —— 那就只给 owner，宁可少给不可错给。
 *
 * `shares/` 这一支不查库里那行还在不在：作者撤下分享之后，已经复制走的项目
 * 还指着这些文件（`share.ts` 那段账），按「行没了就不给看」判会把别人画布上的图抽走。
 * 拷进这个目录是**不可撤销的公开**，这一点写在分享确认框里。
 */
function mediaAllowed(seg: string[], u: User): boolean {
  if (u.role === 'owner') return true
  if (seg[0] === 'shares' && seg[1]) return true
  if (seg[0] === 'styles' && seg[1]) return true
  // 公共资源库（domain/library.ts）：所有登录用户都能看能用，用户 10-24 拍板不设限
  if (seg[0] === 'library' && seg[1]) return true
  // 系统音色的试听（domain/voice-previews.ts）：平台自己生成的，谁挑音色谁都要听得到
  if (seg[0] === 'voice-previews' && seg[1]) return true
  // 官方人像素材库的预览（domain/portraits.ts）：随机文件名，放到谁的画布上谁都要看得见
  if (seg[0] === 'portraits' && seg[1]) return true
  // Skill 封面：随机文件名，发布出去的 Skill 别人也要看得见（skillCoverIn）
  if (seg[0] === 'skill-covers' && seg[1]) return true
  // 开了「公开访问」的片（分享链接，10-15）：登录的人都能看它的产物文件
  if (seg[0] === 'films' && seg[1]) return seen(films.get(decodeURIComponent(seg[1])), u) || filmAccess.isPublic(decodeURIComponent(seg[1]))
  if (seg[0] === 'assets' && seg[1]) {
    const id = decodeURIComponent(seg[1]).split('-ref-')[0]!
    const a = assets.get(id)
    return seen(a, u) || filmAccess.isPublic(a?.filmId)
  }
  /*
   * 上传区按「谁传的」分目录。原来只放行上传者本人 —— 管理员打开他管得着的人的工程，
   * 片和产物看得见（films 那条走 mine → canSeeUser），片里那人自己传的参考图却全是 404 裂图
   * （2026-10-03 用户报 popx_fanjin；全库扫出 20 个账号、819 张同样的图）。改成同一条判据：
   * 本人、超管、作用域里有这个人的管理员。受保护名单在 canSeeUser 里照旧挡着。
   */
  // 公开片里一张卡正指着的上传文件，看分享的人也要看得见（不然分享出去的画布一半裂图）
  if (seg[0] === 'uploads' && seg[1]) return canViewProjectsOf(u, decodeURIComponent(seg[1])) || filmAccess.servesUpload(seg.map(decodeURIComponent).join('/'))
  if (seg[0] === 'director-reference-snapshots' && seg[1]) {
    const ownerPrefix = createHash('sha256').update(u.sub).digest('hex').slice(0, 16)
    return decodeURIComponent(seg[1]).startsWith(`${ownerPrefix}-`)
  }
  return false
}

/**
 * 校验一条**由调用方给的**媒体路径，返回可以入库的相对路径，不合格返回 null。
 *
 * 为什么必须有：`referenceImage`（分镜）和 `refImages`（资产）这两个字段最终会被
 * `assembler.ts` 的 `abs()` 展开成绝对路径，当附件送去网关。而 `abs()` 遇到
 * `/` 开头的路径是**原样使用**的 —— 也就是说，在这道闸出现之前，
 * 任何一个持令牌的人 PATCH 一个 `"/etc/passwd"` 或 `"../../.env"` 进去，
 * 下一次出图就会把那个文件当参考图传出去。这不是理论上的：
 * 这两个字段从 REST 开放的第一天起就是直接 `{...patch}` 写进库的。
 *
 * 五道都要过：相对路径、解析后仍在 dataDir 之内、文件真的存在、
 * **按魔数确认它真是图片**、按 `mediaAllowed` 你看得见。
 *
 * 「你看得见」把别人的产物挡住了 —— 否则拿别人的定妆照当自己的参考图是免费的。
 * 「真是图片」这条是为所有者加的：`mediaAllowed` 对他一律放行，
 * 而 `data/` 底下躺着 `popxtv.db`（里面是所有人的令牌）。少一条判断，
 * 一次手滑的 `refImages: ["popxtv.db"]` 就会把整个库当参考图传去网关。
 *
 * `video` / `audio` 是**按调用点开的**，默认仍然只认图片。
 *
 * `audio` 只开给一处：画布 graph 那条的 `params.path`（2026-09-16）。
 * 因为拖一份 mp3 进画布会建一张 audio 卡，而这儿按「不是图也不是片」退回去的话，
 * 正好是下面那段注释警告过的「同一条链路上两道互相打架的闸」：
 * 上传成功了、节点却建不出来，而报错说的是「先传上来」。
 * 它**不**开给素材库入库（8807）和视频分析（6976）：
 * 那两处拿 kind 当业务分类用，放一段音频进去等于说「它能当视频参考」。
 * 开放视频的只有改图那一处 ——
 * 素材节点要拿视频喂逐帧拉片。封面、参考图、资产参考图这四处继续只收图：
 * 它们最终是当参考图送去出图网关的，放一段 mp4 进去只会换来一条看不懂的网关报错。
 * 一个参数默认收紧、按需放开，比在这里一律放行然后指望每个调用点自己再判一次可靠。
 */
/** 素材默认标签（isDefault 那五个）。不进表，用户自建的进 media_tags */
const MEDIA_TAG_DEFAULTS = ['角色', '场景', '物品', '风格', '音效']

/** 按文件头认图 / 视频 / 音频（素材库入库用，不看后缀）。path 已经过 safeRef */
function sniffFile(path: string): { kind: 'image' | 'video' | 'audio' } | null {
  try {
    const fd = openSync(resolve(config.dataDir, path), 'r')
    const head = Buffer.alloc(12)
    readSync(fd, head, 0, 12, 0)
    closeSync(fd)
    return sniffUpload(head)
  } catch {
    // 本机只做临时中转：本机删了、云端账本里有的按扩展名认（入库那一刻验过魔数，见 safeRef）
    return inLedger(path) ? kindByExt(path) : null
  }
}

/** 扩展名 → 媒体种类。只给「本机已删、云上有」的文件用，本机在的一律按魔数认 */
function kindByExt(p: string): { kind: 'image' | 'video' | 'audio' } | null {
  const e = extname(p).toLowerCase()
  return /^\.(png|jpe?g|webp|gif)$/.test(e) ? { kind: 'image' } : /^\.(mp4|mov|webm|m4v)$/.test(e) ? { kind: 'video' }
    : /^\.(mp3|wav|flac|ogg|m4a|aac)$/.test(e) ? { kind: 'audio' } : null
}
const inLedger = (rel: string) => config.storageReady && storedFiles.has(storageKeyOf(rel))

function safeRef(raw: unknown, u: User, video = false, audio = false): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null
  // 前端和 AI 都可能把 /media/ 前缀带上，那是同一个东西，去掉就是了
  const rel = decodeURIComponent(raw.trim()).replace(/^\/?media\//, '')
  if (rel.startsWith('/')) return null
  const full = resolve(config.dataDir, rel)
  const inside = relative(config.dataDir, full)
  if (inside.startsWith('..') || resolve(config.dataDir, inside) !== full) return null
  if (!existsSync(full)) {
    /*
     * 本机只做临时中转（2026-10-15）：本机删了、云上有的也认 —— 不然改封面、贴卡、换参考图全 400。
     * 读不到头 12 个字节，就按扩展名认种类。安全上不松：账本里只会有我们自己落进 films / uploads / shares / assets
     * 再传上云的媒体（入库那一刻验过魔数），库文件那种东西从来不上云；看不看得见照旧走 mediaAllowed。
     */
    const k = inLedger(inside) ? kindByExt(inside) : null
    if (!k || (!audio && k.kind === 'audio') || (!audio && !video && k.kind !== 'image')) return null
    return mediaAllowed(inside.split('/'), u) ? inside : null
  }

  let head: Buffer
  try {
    const fd = openSync(full, 'r')
    head = Buffer.alloc(12)
    readSync(fd, head, 0, 12, 0)
    closeSync(fd)
  } catch {
    return null
  }
  if (!(audio ? sniffUpload(head) : video ? sniffMedia(head) : sniffImage(head))) return null

  return mediaAllowed(inside.split('/'), u) ? inside : null
}

/**
 * 认模型文件头：GLB 是 `glTF` + 版本 2，二进制 FBX 是 `Kaydara FBX Binary`。
 * 只看前 12 个字节就够（FBX 认到「Kaydara FBX 」为止）—— 分片上传那条路攒的头就是 12 字节，两条路得是同一个判法
 */
function sniffModel(head: Buffer): 'glb' | 'fbx' | null {
  if (head.length >= 8 && head.readUInt32LE(0) === 0x46546c67 && head.readUInt32LE(4) === 2) return 'glb'
  if (head.subarray(0, 12).toString('latin1') === 'Kaydara FBX ') return 'fbx'
  return null
}
/** 3D 卡的模型文件最多多大：Tripo 后处理收文件的上限（文档 /files，150 MB） */
const MAX_MODEL_UPLOAD = 150 * 1024 * 1024

/**
 * 3D 卡的 `path` 那一格过的闸，跟 `safeRef` 同一套（在 data 里、看得见、真是那种文件），只是认的是模型文件头。
 * 本机删了、云上有的按扩展名认（理由同 safeRef 那段）。
 */
function safeModelRef(raw: unknown, u: User): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null
  const rel = decodeURIComponent(raw.trim()).replace(/^\/?media\//, '')
  if (rel.startsWith('/')) return null
  const full = resolve(config.dataDir, rel)
  const inside = relative(config.dataDir, full)
  if (inside.startsWith('..') || resolve(config.dataDir, inside) !== full) return null
  if (!existsSync(full)) {
    if (!inLedger(inside) || !/\.(glb|fbx|obj|stl|usdz|3mf|gltf)$/i.test(inside)) return null
    return mediaAllowed(inside.split('/'), u) ? inside : null
  }
  let head: Buffer
  try {
    const fd = openSync(full, 'r')
    head = Buffer.alloc(32)
    readSync(fd, head, 0, 32, 0)
    closeSync(fd)
  } catch {
    return null
  }
  // 转格式卡的产物（OBJ / STL / USDZ / 3MF）没有统一的魔数，认我们自己落盘时起的扩展名 —— 那是 saveModel3d 看过文件头才定的
  const ours = /^films\//.test(inside) && /\.(obj|stl|usdz|3mf|gltf|zip)$/i.test(inside)
  if (!sniffModel(head) && !ours) return null
  return mediaAllowed(inside.split('/'), u) ? inside : null
}

/**
 * 把超管上传区里的图发布成全站可读的官方风格封面。不能直接存 uploads 路径：
 * 普通用户按媒体隔离规则读不到超管的上传目录，风格卡就会全部裂图。
 */
async function publishStyleCover(raw: unknown, u: User, id: string): Promise<string> {
  const source = safeRef(raw, u)
  if (!source) throw new Error('风格封面取不到；请先上传一张 png / jpg / webp / gif')
  const ext = extname(source).toLowerCase() || '.png'
  /*
   * 路径也要做版本快照，不能只快照数据库字段。若固定写 `styles/<id>.png`，
   * 超管以后更换同格式封面会原地覆盖文件；旧项目节点虽然还存着原路径，看到的却
   * 已经是新图，和风格库承诺的「已引用项目不静默变化」相冲突。每次发布都换路径，
   * 老文件刻意保留给已引用节点读取。
   */
  const rel = `styles/${id}-${randomUUID()}${ext}`
  await mkdir(paths.styles(), { recursive: true })
  await localize(source) // 本机只做临时中转：源图可能只在云上
  await copyFile(resolve(config.dataDir, source), resolve(config.dataDir, rel))
  return rel
}

/**
 * 超管在后台给人像素材登记的预览（domain/portraits.ts）。理由同 publishStyleCover：上传区只有本人读得到，
 * 拷进 `portraits/<随机名>`（登录的人都能读，见 mediaAllowed）。视频 / 音频顺手量出时长，下单前按模型时长窗口校验靠它。
 */
async function publishPortraitPreview(raw: unknown, u: User, mediaType: 'image' | 'video' | 'audio'): Promise<{ path: string; durationSeconds: number | null }> {
  if (typeof raw === 'string' && /^portraits\/[^/]+$/.test(raw) && existsSync(resolve(config.dataDir, raw))) {
    const d = mediaType === 'image' ? null : (await probe(resolve(config.dataDir, raw)).catch(() => null))?.duration ?? null
    return { path: raw, durationSeconds: d }
  }
  const source = safeRef(raw, u, mediaType === 'video', mediaType === 'audio')
  if (!source) throw new Error(`预览取不到：先上传一份${mediaType === 'image' ? '图片' : mediaType === 'video' ? '视频（mp4 / mov）' : '音频（mp3 / wav）'}`)
  const rel = `portraits/${randomUUID()}${extname(source).toLowerCase() || '.png'}`
  await mkdir(resolve(config.dataDir, 'portraits'), { recursive: true })
  await localize(source)
  await copyFile(resolve(config.dataDir, source), resolve(config.dataDir, rel))
  queueArchive(rel)
  const d = mediaType === 'image' ? null : (await probe(resolve(config.dataDir, rel)).catch(() => null))?.duration ?? null
  return { path: rel, durationSeconds: d }
}

/**
 * Skill 封面（「上传封面（选填）」）。
 * 理由同 publishStyleCover：上传区 `uploads/<sub>/…` 只有本人读得到，Skill 一发布别人看见的就是裂图，
 * 所以把那张拷进 `skill-covers/<随机名>`（谁登录了都能读，见 mediaAllowed），库里存 `/media/skill-covers/…`。
 * undefined = 这一发没提封面（不动）；null / '' = 去掉；已经是 skill-covers 里那一份 = 原样；
 * 其余当上传区路径过 safeRef（真是图片、你看得见），过不了回 error。
 */
async function skillCoverIn(raw: unknown, u: User): Promise<{ cover?: string | null; error?: string }> {
  if (raw === undefined) return {}
  if (raw === null || raw === '') return { cover: null }
  if (typeof raw !== 'string') return { error: 'cover 得是一条图片路径' }
  const v = raw.trim()
  if (v.startsWith(COVER_PREFIX) && !v.includes('..') && existsSync(resolve(config.dataDir, v.slice('/media/'.length)))) return { cover: v }
  const source = safeRef(v, u)
  if (!source) return { error: '封面图取不到，先 POST /api/uploads 把图片传上来，再把回来的 path 填进 cover' }
  const rel = `skill-covers/${randomUUID()}${extname(source).toLowerCase() || '.png'}`
  await mkdir(resolve(config.dataDir, 'skill-covers'), { recursive: true })
  await localize(source) // 本机只做临时中转：源图可能只在云上
  await copyFile(resolve(config.dataDir, source), resolve(config.dataDir, rel))
  return { cover: '/media/' + rel }
}

async function publishStyleContent(b: Record<string, unknown>, u: User, id: string, current?: OfficialStyle) {
  const raw = b.content as { images?: unknown[] } | undefined
  if (Array.isArray(raw?.images) && raw.images.length > 40) throw new Error('每套风格最多保存 40 张图片')
  const cover = typeof b.coverPath === 'string' ? b.coverPath : current?.coverPath || ''
  const content = styleContent(b.content ?? current?.content, cover)
  if (b.content === undefined && current && cover !== current.coverPath) {
    content.images = content.images.map((image) => image.path === current.coverPath ? { ...image, path: cover } : image)
  }
  if (!content.images.length) throw new Error('请至少上传一张风格图片')
  if (!content.images.some((image) => image.path === cover)) throw new Error('请从这组图片中选择封面')
  const sources = [...new Set(content.images.map((image) => image.path))]
  for (const source of sources) if (!safeRef(source, u)) throw new Error('风格图片取不到，请重新上传')
  const published = new Map<string, string>()
  for (const source of sources) {
    // Existing public immutable files can be reused; private uploads must be published first.
    published.set(source, source.startsWith('styles/') ? source : await publishStyleCover(source, u, id))
  }
  content.images = content.images.map((image) => ({ ...image, path: published.get(image.path)! }))
  return { content, coverPath: published.get(cover)! }
}

/**
 * 下载时该叫什么名字。
 *
 * 盘上的文件名是内容哈希（`a3f9c1….png`）—— 那对存储是对的，
 * 对「下到本地找了三天找不到是哪一镜」的人是错的。倒查一下产物行就能拼出人话。
 *
 * 查不到就用原文件名：成片（`films/<id>/out/雨夜-final.mp4`）本来就是有名有姓的，
 * 用户自己传上来的图我们也没存过它原来叫什么。
 */
function downloadName(rel: string, cardName?: string | null): string {
  const base = basename(rel)
  const a = artifacts.byPath(rel)
  const candidates = artifactCandidates(a)
  const candidate = candidates.find((c) => c.path === rel)
  // 四张都跟卡名走，同时补 01–04；否则浏览器会把同名文件静默覆盖成 (1)(2)。
  // 上游 index 是身份，不保证从 0 开始；给用户的编号按当前候选顺序恒为 01–04。
  const ordinal = candidate ? candidates.findIndex((c) => c.path === candidate.path) + 1 : 0
  const suffix = candidate && candidates.length > 1 ? `-${String(ordinal).padStart(2, '0')}` : ''
  const numbered = (name: string) => suffix
    ? name.replace(/\.(?:png|jpe?g|webp|gif|avif|bmp|mp4|mov|webm|m4v|mkv)$/i, '') + suffix
    : name
  if (cardName?.trim()) return mediaDownloadName(numbered(cardName), base)
  if (!a) return base
  const card = a.nodeId ? nodes.get(a.nodeId) : null
  if (card?.name) return mediaDownloadName(numbered(card.name), base)
  const shot = a.shotId ? shots.get(a.shotId) : null
  const asset = a.assetId ? assets.get(a.assetId) : null
  const what = asset ? '定妆照' : a.kind === 'image' ? '静帧' : a.tier === 'final' ? '成片' : '草稿'
  return [
    a.filmId ? films.get(a.filmId)?.title : null,
    shot ? `第${shot.shotNumber}镜` : null,
    asset ? asset.name : null,
    what + suffix,
    // 只有重抽过才标版本号，第一版标 v1 是噪音
    a.variant > 1 ? `v${a.variant}` : null,
  ].filter(Boolean).join('-') + extname(base)
}


/**
 * 按**显示宽度**补空格，不是按字符数。
 *
 * 中日韩的字在等宽字体里占两格，而 `padEnd` 数的是码元 ——
 * 拿它排一张「镜01-静帧.jpg」这种列，出来的表格是斜的。
 * 清单是用户解开包之后第一个打开的文件，斜的第一眼就显得糙。
 */


/** Source storage never exposes a public URL; all media stays on protected local routes. */
function mayOffload(_req: IncomingMessage, _url: URL, _viaToken: boolean, _rel: string): boolean { return false }

const MEDIA_SW = readFileSync(new URL('./web/media-sw.js', import.meta.url), 'utf8')

async function serveMedia(
  res: ServerResponse, rel: string, req: IncomingMessage, download?: boolean, wantW?: string | null,
  wantStrip?: boolean, wantStill?: string | null, cardName?: string | null,
  /** 保留调用签名；源站私有归档不跳转浏览器。 */
  offload = false,
) {
  const full = resolve(config.dataDir, decodeURIComponent(rel))
  // 防目录穿越：解析后必须仍在 dataDir 之内
  const inside = relative(config.dataDir, full)
  if (inside.startsWith('..') || resolve(config.dataDir, inside) !== full) {
    return json(res, { error: '路径越界' }, 403)
  }
  // Missing bytes are restored through the private source proxy, then served on this authorized route.
  /*
   * 公共资源库（domain/library-store.ts）：文件按内容命名、永不改写，四档预览入库时就做好了。所以这儿走一条短路：
   * ① 一年 immutable 缓存 —— 网格第二次打开一个请求都不发（private：要登录才看得到，别让共享缓存存）；
   * ② ?w= 直接取做好的那档（256 / 512 / 1024 / 2048 里第一档不小于它的），不现做、不进 24 小时缓存；
   * ③ 不上云、不跳转（本来就不在上云范围）。画布上的素材卡要 ?w=1024，也走这儿。
   * 文件不在就落回下面的老路，老路会如实回 404。
   */
  const libId = libIdOf(inside)
  // 音色试听（voice-previews/<内容哈希>.mp3）同理：按内容命名、永不改写，也走这条短路
  if ((libId || /^library\/t\/[0-9a-f]{12}-\d+\.webp$/.test(inside) || /^voice-previews\/[0-9a-f]{12}\.(mp3|wav)$/.test(inside)) && !wantStrip && !wantStill) {
    const w = Number(wantW)
    const tier = libId && !download && w > 0 ? LIB_TIERS.find((t) => t >= w) : undefined
    const file = tier ? resolve(config.dataDir, libTierRel(libId!, tier)) : full
    const st = await stat(file).catch(() => null)
    if (st?.isFile()) {
      res.writeHead(200, {
        'content-type': MIME[extname(file).toLowerCase()] ?? 'application/octet-stream',
        'content-length': st.size,
        'cache-control': 'private, max-age=31536000, immutable',
        ...(download ? { 'content-disposition': contentDisposition(downloadName(inside, cardName)) } : {}),
      })
      if (req.method === 'HEAD') return void res.end()
      const s = createReadStream(file)
      s.on('error', () => res.destroy())
      return void s.pipe(res)
    }
  }

  let local: { size: number; mtimeMs: number; isFile: () => boolean } | null = null
  try { local = await stat(full) } catch { /* 本机没有，看云上 */ }
  /**
   * 目录不是文件。
   *
   * 这一行挡的是一次**进程级崩溃**：`GET /media/` 的 rel 是空串，
   * `resolve` 出来正好是 data/ 本身，`stat` 成功（它确实存在），
   * 然后 `createReadStream` 对着一个目录抛 EISDIR —— 那是个 error 事件，
   * 没人接就是 unhandled，整个服务当场退出。任何一个登录用户敲一下就能放倒它。
   * 演练实例上就是这么被打死的。
   */
  if (local && !local.isFile()) return json(res, { error: '文件不存在' }, 404)
  const cloud = cloudCurrent(inside, local)
  if (!local && !cloud) return json(res, { error: '文件不存在' }, 404)
  const info = local ?? { size: cloud!.size, mtimeMs: cloud!.uploadedAt }
  /*
   * 派生文件按谁的 size / mtime 起名：云上那份够新就按云上的。本机副本两小时后会被删，删之前按本机、删之后按云上，
   * 同一张图就会两个名字、做两遍、传两遍。
   */
  const ident = cloud ?? { size: info.size, uploadedAt: info.mtimeMs }
  /** ffmpeg 读哪儿：本机有读本机（记一笔「刚用过」），没有就经源站鉴权恢复本地缓存。失败由调用方明确展示 */
  const source = async (): Promise<string | null> => {
    if (local) { touchLocal(inside); return full }
    try {
      const url = await cloudLocal(inside)
      if (!url) { json(res, { error: '文件不存在' }, 404); return null }
      return url
    } catch (err) {
      // 存储接口报错就如实报错，不能吞成「文件不存在」—— 那会让用户以为片子丢了
      const e = err as StorageError
      if (e instanceof SourceError) json(res, e.toJSON(), httpStatusOf(e))
      else json(res, { error: '源站取件失败，本地映射已保留' }, 502)
      return null
    }
  }
  /** Restore derived bytes server-side; browser stays on the existing authorized route. */
  const jump = async (key: string, _rec: { uploadedAt: number }): Promise<boolean> => {
    try {
      const file = await storagePull(key), st = await stat(file)
      res.writeHead(200, { 'content-type': MIME[extname(file).toLowerCase()] ?? 'application/octet-stream', 'content-length': st.size, 'cache-control': 'private, no-cache', 'x-content-type-options': 'nosniff' })
      if (req.method === 'HEAD') { res.end(); return true }
      const stream = createReadStream(file); stream.on('error', () => res.destroy()); stream.pipe(res)
      return true
    } catch { return false }
  }
  /** 这个派生文件云上有没有。源本身不在云上时一律当没有：那时起的名字等源一上云就作废了 */
  const derived = (name: string) => (cloud ? storedFiles.get(DERIVED + name) : null)
  /*
   * 给 ffmpeg 的源：本机派生缓存里已经有这张，就根本用不着源（thumbOf 那几个先查缓存），别去签名。
   * 2026-10-23 存储那边整站 502（webdev.popx.com 连首页都 502）时实测：原来先签源地址，签不出来就 502，
   * 本机缓存里明明躺着的缩略图也一张发不出去 —— 最近看过的画布本来可以照常显示。
   */
  const sourceFor = async (name: string): Promise<string | null> => (existsSync(resolve(paths.cache(), name)) ? full : await source())

  const type = MIME[extname(full).toLowerCase()] ?? 'application/octet-stream'
  /**
   * `?download=1` = 存到本地，不要在标签页里打开。
   *
   * 同一个 URL 两种行为而不是两条路由：页面上「看大图」和「下载」指的就该是同一个文件，
   * 分成两条迟早有一条忘了加权限判断。
   */
  const disp = download ? { 'content-disposition': contentDisposition(downloadName(inside, cardName)) } : {}

  /**
   * 发出去。头已经写完了，中途再出错就没有身份说「404」了 ——
   * 只能掐断连接，让浏览器把这次下载当失败处理（重下即可）。
   * 但**必须接住这个 error 事件**：不接就是 unhandled，整个进程跟着走。
   */
  const send = (s: ReturnType<typeof createReadStream>) => {
    // HEAD 的头已经写完了（content-length 在里面），正文 Node 本来就会丢掉 ——
    // 这儿直接收尾，省掉「把一整条 mp4 读进来再扔掉」那一遍。
    if (req.method === 'HEAD') { s.destroy(); return res.end() }
    s.on('error', () => res.destroy())
    s.pipe(res)
  }

  /**
   * `?strip=1` = 剪辑条那条胶片（12 格横拼成一张 webp）。为什么要它，`src/strip.ts` 文件头写了。
   *
   * 跟 `?w=` 挂在同一条路由上，同一个理由：权限（`mediaAllowed`）是在路由入口判的，
   * 走这儿自动继承。开一条 `/api/strip/...` 就得把那段隔离逻辑再抄一遍，抄漏一次就是越权。
   *
   * `download` 优先：下载要的一定是原片。
   *
   * **抽不出来发 415，不往下落到原片** —— 这条跟上面缩略图那条方向相反，理由在
   * `src/strip.ts` 第 3 条：胶片也落在 `<img>` 里，落到原片就是让浏览器拿一整条 mp4
   * 当图片解，结果是破图标 + 白下一整条视频。前端拿到 415 去画「取不到画面」那层兜底。
   */
  if (!download && wantStrip) {
    if (!STRIP_TYPES.has(type)) return json(res, { error: '这个文件不是视频，没有胶片' }, 415)
    const name = stripName(full, ident.size, ident.uploadedAt)
    const up = derived(name)
    if (up && await jump(DERIVED + name, up)) return
    const src = await sourceFor(name)
    if (!src) return
    const st = await stripOf(full, ident.size, ident.uploadedAt, src)
    if (!st) return json(res, { error: '取不到画面' }, 415)
    touchCache(st.path)
    if (cloud) shipDerived(st.path)
    // ETag + no-cache，理由跟下面缩略图那段一字不差（键里带了源的 size 和 mtime）
    const etag = `"s${st.key}"`
    if (req.headers['if-none-match'] === etag) {
      res.writeHead(304, { etag, 'cache-control': 'private, no-cache' })
      return res.end()
    }
    res.writeHead(200, {
      'content-type': 'image/webp',
      'content-length': st.size,
      etag,
      'cache-control': 'private, no-cache',
    })
    return send(createReadStream(st.path))
  }

  /**
   * `?still=1` = 这条视频的首帧（一张 webp）。为什么要它，`src/strip.ts` 「首帧」那节写了。
   *
   * 跟 `?strip=1` / `?w=` 同挂一条路由，同一个理由：权限是在路由入口判的，走这儿自动继承。
   * `?still=256` 可以指定宽度（白名单在 `STILL_WIDTHS`，不认识的落到 512）。
   *
   * **抽不出来发 415，不落回原片** —— 跟胶片一条理由：首帧落在 `<img>` 和 `poster` 里，
   * 落回原片就是让浏览器拿一整条 mp4 当图片解，破图标 + 白下一整条视频。
   */
  if (!download && wantStill != null) {
    if (!STRIP_TYPES.has(type)) return json(res, { error: '这个文件不是视频，没有首帧' }, 415)
    const sw = stillWidth(wantStill)
    const name = stillName(full, ident.size, ident.uploadedAt, sw)
    const up = derived(name)
    if (up && await jump(DERIVED + name, up)) return
    const src = await sourceFor(name)
    if (!src) return
    const fr = await firstFrameOf(full, ident.size, ident.uploadedAt, sw, src)
    if (!fr) return json(res, { error: '取不到画面' }, 415)
    touchCache(fr.path)
    if (cloud) shipDerived(fr.path)
    const etag = `"f${fr.key}"`
    if (req.headers['if-none-match'] === etag) {
      res.writeHead(304, { etag, 'cache-control': 'private, no-cache' })
      return res.end()
    }
    res.writeHead(200, {
      'content-type': 'image/webp',
      'content-length': fr.size,
      etag,
      'cache-control': 'private, no-cache',
    })
    return send(createReadStream(fr.path))
  }

  /**
   * `?w=1024` = 我要的是缩略图，不是原图。为什么需要它，`src/thumb.ts` 文件头写了。
   *
   * 挂在这条路由上而不是另开一条，跟上面 `?download` 同一个理由：
   * 「卡片上那张」和「看大图那张」指的就该是同一个文件，分成两条路由迟早有一条
   * 忘了加权限判断 —— 而权限（`mediaAllowed`）是在路由入口判的，走这儿自动继承。
   *
   * `download` 优先：下载要的一定是原图，不能给人一份缩过的还叫原来的名字。
   *
   * 缩不出来就往下走发原图。**这一条是有意的**：缩略图是优化不是功能，
   * ffmpeg 缺了、格式怪、超时，画布上该有画面还得有画面。
   */
  const tw = download ? null : thumbWidth(wantW)
  if (tw !== null && THUMB_TYPES.has(type)) {
    const name = thumbName(full, tw, ident.size, ident.uploadedAt)
    const up = derived(name)
    if (up && await jump(DERIVED + name, up)) return
    const src = await sourceFor(name)
    if (!src) return
    const t = await thumbOf(full, tw, ident.size, ident.uploadedAt, src)
    if (t) {
      touchCache(t.path)
      if (cloud) shipDerived(t.path)
      /**
       * ETag + `no-cache` 而不是 `max-age`。
       *
       * 这个 URL 是**可变**的：产物会被就地覆盖（`normalizeAspect` 那一路），
       * 而地址里没有内容哈希。给了 max-age，用户换掉一张图之后最多要盯着旧的那张
       * 看满一个周期 —— 那是画面错误，不是缓存策略问题。
       * `no-cache` 的意思不是「别缓存」，是「缓存但每次问一句」，
       * 而这一句的答案（键里带了源文件的 size 和 mtime）变了就自然是 200。
       */
      const etag = `"t${t.key}"`
      if (req.headers['if-none-match'] === etag) {
        res.writeHead(304, { etag, 'cache-control': 'private, no-cache' })
        return res.end()
      }
      res.writeHead(200, {
        'content-type': 'image/webp',
        'content-length': t.size,
        etag,
        'cache-control': 'private, no-cache',
      })
      return send(createReadStream(t.path))
    }
  }

  // 原文件：能跳就跳（图、视频、音频才跳，别的类型浏览器不会以 cors 模式要，保险起见再判一次）
  if (offload && cloud && !download && /^(image|video|audio)\//.test(type) && await jump(inside, cloud)) return
  if (!local) {
    const src = await source()
    if (!src) return
    local = await stat(src)
  }
  touchLocal(inside)

  // 视频要支持 Range，否则浏览器拖动进度条会重下整个文件
  const range = req.headers.range
  if (range && type.startsWith('video/')) {
    const m = /bytes=(\d*)-(\d*)/.exec(range)
    const start = m?.[1] ? Number(m[1]) : 0
    const end = m?.[2] ? Number(m[2]) : info.size - 1
    res.writeHead(206, {
      'content-type': type,
      'content-range': `bytes ${start}-${end}/${info.size}`,
      'accept-ranges': 'bytes',
      'content-length': end - start + 1,
      ...disp,
    })
    return send(createReadStream(full, { start, end }))
  }
  res.writeHead(200, {
    'content-type': type, 'content-length': info.size, 'accept-ranges': 'bytes', ...disp,
  })
  send(createReadStream(full))
}

// ---------------------------------------------------------------- 画布右栏那个 Agent

/**
 * 正在跑的那几条会话，用来支持「停止」那颗按钮。
 *
 * HTTP 流只是观察窗口，任务本体在这里。刷新或断线不会取消已接收的工作；
 * 用户明确停止、转向或进程关闭仍会中止当前执行。
 */
const reconnectGrace = Number(process.env.AGENT_RECONNECT_GRACE_MS ?? 10 * 60_000)
const AGENT_RECONNECT_GRACE_MS = Number.isFinite(reconnectGrace) && reconnectGrace > 0
  ? reconnectGrace
  : 10 * 60_000
// 页面连接只负责观察。刷新不能取消已接收的 AI 工作。
const agentRuns = new AgentRunRegistry(AGENT_RECONNECT_GRACE_MS, true)
if (!agentRuns.keepDetached) setInterval(() => {
  for (const id of agentRuns.sweep()) {
    console.log(`[agent] 会话 ${id.slice(0, 8)} 超过重连宽限，已暂停`)
  }
}, 1000).unref()

/**
 * **卡死看门狗。`keepDetached` 关掉 sweep() 之后，这是整轮唯一的上限。**
 *
 * 2026-09-16 查 某用户 的卡顿时量到一段 1761 秒（29.4 分钟）的死寂。每一层其实
 * 都是有界的（模型 10 分钟、`waitForJob` 20 分钟），可**整轮没有任何人兜底**，
 * 而续跑又被 `!agentRuns.has()` 永久挡着 —— 卡住的执行赖在表里，续跑就永远进不来。
 *
 * 两档阈值分别压着各自那层的上限，留出约 20% 余量。它们是**兜底**，不是超时策略：
 * 正常情况谁都碰不到，碰到了就说明有东西越过了自己那层的界。
 */
const stallMs = (env: string | undefined, floor: number, fallback: number) => {
  const v = Number(env ?? fallback)
  return Number.isFinite(v) && v >= floor ? v : fallback
}
// 空闲相位＝在等模型。LLM_RETRY_TOTAL_MS 兜 10 分钟，这里 13 分钟。
const AGENT_STALL_IDLE_MS = stallMs(process.env.AGENT_STALL_IDLE_MS, 60_000, 13 * 60_000)
// 工具相位＝可能在等一支视频。waitForJob 兜 20 分钟，这里 24 分钟。
const AGENT_STALL_TOOL_MS = stallMs(process.env.AGENT_STALL_TOOL_MS, 60_000, 24 * 60_000)

// 工具相位从 delivery 层广播过来 —— 那是唯一不用改 agent.ts 就能拿到它的地方。
deliveries.onToolPhase = (sessionId, active) => agentRuns.markTool(sessionId, active)

/* 掐过、但没掐动的。abort 只对理会 signal 的等待有效；万一某条执行 hang 在一个跟
   signal 无关的 promise 上，它会一直赖在表里 —— 那种情况必须有人大声说出来，
   否则症状又变回「没反应」，而这次连日志都没有。不强删：强删会让续跑和那条僵尸
   同时写一条历史，比卡住坏得多。 */
const stallAborted = new Map<string, number>()
setInterval(() => {
  const now = Date.now()
  for (const id of agentRuns.stalled({ idleMs: AGENT_STALL_IDLE_MS, toolMs: AGENT_STALL_TOOL_MS }, now)) {
    if (agentRuns.abort(id, 'stalled')) {
      stallAborted.set(id, now)
      console.error(`[agent] 会话 ${id.slice(0, 8)} 静默超限，已掐停等待并交给续跑接手`)
    }
  }
  for (const [id, at] of stallAborted) {
    // 同一条会话可能已经退栈、又被用户开了新一轮；新一轮没被 abort 过，不是僵尸。
    if (!agentRuns.has(id) || !agentRuns.aborted(id)) { stallAborted.delete(id); continue }
    if (now - at >= 60_000) {
      stallAborted.set(id, now)
      console.error(`[agent] 会话 ${id.slice(0, 8)} 掐不动：abort 已发出 ${Math.round((now - at) / 1000)}s，执行仍未退栈`)
    }
  }
}, 30_000).unref()

/** Preserve certified-assistant permissions independently of model fees. */
const agentPersonaFor = (model = '', groupName = '') => agentList().find((a) => a.model === model && (!groupName || a.groupName === groupName)) ?? agentOf(model, groupName)
const agentAllowed = (u: User, model = '', groupName = ''): boolean => {
  const persona = agentPersonaFor(model, groupName)
  return !persona.certified || isCertified(u)
}
const agentAccessError = (u: User, model = '', groupName = '') => {
  const persona = agentPersonaFor(model, groupName)
  if (persona.certified && !isCertified(u)) {
    return `${persona.name} 仅供认证用户使用，请让所有者把这个账号加入认证名单`
  }
  return '当前账号没有使用这位助手的权限'
}

/** 免费对话按账号限量，防止注册脚本把平台成本刷穿；充值过的账号不吃这道闸。 */
const freeAgentTurnLimitRaw = Number(process.env.AGENT_FREE_DAILY_TURNS ?? 30)
const AGENT_FREE_DAILY_TURNS = Number.isFinite(freeAgentTurnLimitRaw) && freeAgentTurnLimitRaw >= 1
  ? Math.floor(freeAgentTurnLimitRaw)
  : 30
const agentDayKey = () => new Date().toISOString().slice(0, 10)
// Retained response shape for old clients; there is no free/paid assistant split.
const freeAgentQuotaApplies = (u: User, model = '', groupName = '') => false
const reserveFreeAgentTurn = (u: User, model = '', groupName = '') => {
  if (!freeAgentQuotaApplies(u, model, groupName)) {
    return { ok: true, used: 0, limit: AGENT_FREE_DAILY_TURNS, reserved: false }
  }
  const result = agentFreeUsage.reserve(u.sub, agentDayKey(), AGENT_FREE_DAILY_TURNS)
  return { ...result, reserved: result.ok }
}
const releaseFreeAgentTurn = (u: User, model = '', groupName = '') => {
  if (freeAgentQuotaApplies(u, model, groupName)) agentFreeUsage.release(u.sub, agentDayKey())
}

/**
 * 把 Agent 的事件一行一个 JSON 发出去（NDJSON）。
 *
 * 为什么不是 SSE：整个工程里一处 EventSource 都没有。NDJSON 用 `fetch` +
 * `ReadableStream` 就能读；断线后前端不猜半截事件的位置，而是 GET 数据库里的
 * 会话状态，完成后整段回放。任务生命周期不再依赖这条流。
 *
 * `x-accel-buffering: no` 是给公网那台前面的反代看的：不关缓冲的话，
 * 十几秒里所有事件会攒到最后一起吐出来，「它在想」这件事就完全看不见了。
 *
 * **空行心跳（`BEAT_MS`）**。2026-08-17 一位用户连着两次看到「断了：network error」，
 * 全部代价是这一件没做：`run_node` 等一条 10 秒视频的时候，整条流一个字节都不发
 *（`waitForJob` 的轮询全在服务端内部，`onProgress` 不往流上写），
 * 公网前面那台反代把「不出字」当成死连接掐掉 —— 两次都断在下单后 65s / 64s，
 * 而同一条会话里一次 83 秒的对话轮（事件每十几秒就有一条）活得好好的，所以掐的是**静默**。
 * 旧版断掉之后 `res.on('close')` 会立刻 abort，任务却早已下单；现在 close 只进入
 * 重连宽限，浏览器靠 GET 续租，Agent 能等到真实结果后再继续。
 *
 * 空行不是事件：前端读 NDJSON 那个循环第一句就是 `if (!line.trim()) continue`
 *（`src/web/canvas.ts` 的 agtGo），所以心跳在界面上完全不可见，只是让反代看见这条连接还活着。
 * 拍板 10 秒是因为实测反代的静默容忍是 60 秒（`/api/probe/idle` 量的），
 * 留六倍余量：它哪天改成 20 秒我们也不会再断。
 */
const BEAT_MS = 10_000

function ndjson(res: ServerResponse, beat = true) {
  res.writeHead(200, {
    'content-type': 'application/x-ndjson; charset=utf-8',
    'cache-control': 'no-cache, no-transform',
    'x-accel-buffering': 'no',
    connection: 'keep-alive',
  })
  /** 上一次真往流上写字节的时刻。心跳只在「确实静默够久」时补，不无脑定时发 */
  let wrote = Date.now()
  const timer = beat
    ? setInterval(() => {
      if (res.writableEnded) return
      if (Date.now() - wrote >= BEAT_MS) {
        res.write('\n')
        wrote = Date.now()
      }
    }, Math.floor(BEAT_MS / 2))
    : null
  // unref：心跳不能成为进程退不出去的理由
  timer?.unref()
  const stop = () => { if (timer) clearInterval(timer) }
  res.on('close', stop)
  res.on('finish', stop)
  return (e: AgentEvent) => {
    if (res.writableEnded || res.destroyed) return
    res.write(JSON.stringify(e) + '\n')
    wrote = Date.now()
  }
}

const agentAbortReason = (signal: AbortSignal): AgentAbortReason | null => {
  const reason = signal.reason
  return reason === 'user-stop' || reason === 'steer' || reason === 'reconnect-timeout' || reason === 'shutdown'
    || reason === 'stalled'
    ? reason
    : null
}

/**
 * 落一条兜底文案（唯一调用点：会话抛了真异常，紧接着 patch 成 error）。
 *
 * `role` 存 `'assistant'` 是给**界面**看的 —— 回放时渲染成一颗模型气泡，
 * 这样用户看到的是「有人回了我一句」而不是空着。
 *
 * 但 items 存的是 `role:'user'` 的 `［系统］…`，**不能冒充模型自述**：
 * `rebuildAgentInput` 对 message 项是无条件 push（agent-history.ts:111），
 * 存成 assistant/output_text 的话，下一轮模型看见的历史里就有一条**它自己说过**的
 * 「这一步暂时没有完成」，会被当成自己已经下过的结论接着往下推。
 * 照 Skill 展开和确认卡那两处的先例（agent.ts:2126、2171）：我们拼的字，就标明是我们说的。
 */
const storedAssistant = (sessionId: string, message: string) => agentMessages.add(
  sessionId,
  'assistant',
  message,
  [{ role: 'user', content: [{ type: 'input_text', text: `［系统］${message}` }] }],
)

/**
 * 被人打断的那一轮，在历史里给模型留一句「上一件没做完」—— 抄 Codex 的 turn_aborted 标记。
 *
 * 原来停掉之后历史里什么都不留：下一句话进来，模型看到的是一串做到一半的工具调用，
 * 然后是一条新消息，它分不清「被停了」还是「做完了」，常见的两种错法是
 * 把停下的活自己接着做完（违背「停止」），或者把没做完的当成已交付。
 *
 * `text` 留空：界面历史按 TRIM(text) != '' 过滤，这一行不显示 —— 当场那句「已停止」已经给人看过了。
 * 包装成 `role:'user'` 的 `［系统］…`，理由同上面 storedAssistant：我们拼的字，不冒充模型自述。
 * 只有 user-stop 和 steer 两种是人的意图；shutdown / 断线 / 卡死由续跑接棒，那一轮在逻辑上没结束。
 */
const INTERRUPT_NOTES: Partial<Record<AgentAbortReason, string>> = {
  'user-stop': '［系统］上一项任务被用户手动停止，没有做完。已经完成的修改和已经提交的生成都保留；'
    + '停止那一刻正在进行的一步可能没有结果。不要自动接着做，按用户下一条消息办；需要续做时先核对画布和任务台账。',
  /*
   * 插话以新消息为准（10-16 用户拍板改回这一句）。10-15 曾改成「先回应、再接着做上一项」，
   * 把「这句是改目标还是只是问一问」整个交给模型在开头判，判错了旧目标会接着做一截；
   * 用户要的是插话一刀切、新消息说了算，高自主另由 runAgent 的续做闸兜：
   * 插话那一轮自然答完、自主程度是高、她没在等人也没被叫停，就递一次「上一项还没做完」（agent.ts RESUME_NOTE）。
   * 10-15 那天的现场（《专访》一天插话 4 回、回回答完就收工）是这道闸要防的，不是这句标记。
   */
  steer: '［系统］上一项任务进行中用户发来了下面这条新消息，上一项被打断、没有做完。'
    + '以新消息为准；已经完成的修改和已经提交的生成都保留，不要重复提交。',
}
const markInterrupted = (sessionId: string, reason: AgentAbortReason | null) => {
  const note = reason ? INTERRUPT_NOTES[reason] : undefined
  // 会话被删（DELETE 也走 user-stop）时外键会拒这一行；标记是锦上添花，不能把收尾拖成异常
  if (!note || !agentSessions.get(sessionId)) return
  try {
    agentMessages.add(sessionId, 'tool', '', [{ role: 'user', content: [{ type: 'input_text', text: note }] }])
  } catch (err) {
    console.error('[agent] 打断标记没落上：', err instanceof Error ? err.message : String(err))
  }
}

/**
 * 真正执行一条 Agent 会话。HTTP POST 和开机续跑共用这一份，保证状态、记账和错误落库
 * 不会分叉。开机续跑传空 text + resume=true，不会伪造一条“继续”的用户消息。
 */
async function executeAgentSession(opt: {
  user: User
  uiLocale?: SupportedLocale
  sessionId: string
  controller: AbortController
  emit: (e: AgentEvent) => void
  text?: string
  pending?: { tool: string; args: Record<string, unknown> }
  skillIds?: string[]
  fileRefs?: string[]
  resume?: boolean
  deliveryId?: string
}): Promise<void> {
  const { user, sessionId } = opt
  /* 每一帧往流上写的事件都算「这条执行还活着」，看门狗只认这个。
     包在这儿而不是包在调用方：续跑那条路（resumeAgentSession）的 emit 是空函数，
     它一样要报活性，否则每条续跑会话进来就被当成卡死。 */
  const emit = (e: AgentEvent) => { agentRuns.progress(sessionId); opt.emit(e) }
  let controller = opt.controller
  let text = opt.text ?? ''
  let pending = opt.pending
  let skillIds = opt.skillIds
  let fileRefs = opt.fileRefs
  let resume = opt.resume
  let deliveryId = opt.deliveryId
  // 这一圈是不是插话接棒的那一轮：runAgent 的续做闸只在这一轮起作用
  let steered = false

  /*
   * 一条 HTTP 流可以连续承载多次“转向”，但运行表里任何时刻只有一个执行者。
   * /interject 先 abort 当前 controller；这一圈退栈后 finish() 才原子装上下一份，
   * 因此新 Think 不必等旧任务自然结束，也不会跟旧任务并发写同一条会话。
   */
  for (;;) {
    try {
      try {
        const current = agentSessions.get(sessionId)
        if (!current) return
        const r = await runAgent(
          {
            user,
            session: current,
            emit,
            gate: (need) => canSpend(users.get(user.sub), need),
            signal: controller.signal,
            deliveryId,
          },
          text,
          { pending, skillIds, fileRefs, resume, steered, uiLocale: opt.uiLocale },
        )
        const reason = agentAbortReason(controller.signal)
        // 只认 r.stopped：停止键和自然收尾撞在同一瞬时，signal 已经 aborted，可这一轮其实做完了
        if (r.stopped) markInterrupted(sessionId, reason)
        // steer 是中间换向，不是一次任务结束；不要发 done，也不要把会话闪成 stopped。
        if (reason !== 'steer') {
          const fin = agentSessions.get(sessionId)
          /* 退回缓存窗口时要按**这条会话自己那位助手的底座**取，不是 config.llm.model ——
             原来 cachedContextWindow() 不带参，于是一条豆包会话在 done 里被报成
             gpt-5.6-sol 的 372K，环按一个跟它无关的容量画。 */
          const finAgent = fin ? agentOf(fin.model, fin.groupName) : undefined
          const finWindow = fin && fin.ctxWindow > 0
            ? fin.ctxWindow
            : cachedContextWindow(finAgent?.model, finAgent?.groupName)
          emit({
            type: 'done', rounds: r.rounds, points: 0, dirty: r.dirty,
            // 一轮跑完必带一次已花点数兜底：中途那些 spend 事件可能断线丢了，
            // 而这一条是「这次任务结束」的确定时刻，重连后也一定能收到
            spentPoints: agentCharges.spent(sessionId),
            ctxTokens: fin ? fin.ctxTokens : 0,
            ctxWindow: finWindow,
            // 阈值要带型号：压缩点还看这个底座一发能吐多少（agent-compaction.ts）
            compressionThresholdTokens: agentCompressionThresholdTokens(finWindow ?? 0, finAgent?.model, finAgent?.groupName),
          })
          // 部署停机和断线过久都保留 running：前者由新进程接棒，后者等浏览器回来后懒恢复。
          agentSessions.patch(sessionId, {
            status: r.stopped
              ? (reason === 'shutdown' || reason === 'reconnect-timeout' || reason === 'stalled' ? 'running' : 'stopped')
              : 'idle',
          })
        }
      } catch (err) {
        const reason = agentAbortReason(controller.signal)
        if (reason === 'steer') {
          // 正常换向：旧模型请求的 AbortError 不落红字，下面直接接上新一轮。
          markInterrupted(sessionId, reason)
        } else if (reason === 'shutdown' || reason === 'reconnect-timeout' || reason === 'stalled') {
          agentSessions.patch(sessionId, { status: 'running' })
        } else if (controller.signal.aborted) {
          markInterrupted(sessionId, reason)
          agentSessions.patch(sessionId, { status: 'stopped' })
          emit({ type: 'error', message: '已停止' })
        } else {
          const detail = err instanceof Error ? err.message : String(err)
          // gateway 里明确标过 userSafe 的句子已经是产品文案（例如等满 10 分钟后的说明），
          // 不要再覆盖成「重新打开画布」—— 刷新根本治不好上游拥塞，只会把用户带错方向。
          const message = err instanceof LlmError && err.userSafe
            ? err.message
            : '这一步暂时没有完成，当前进度已经保留。稍后可以在这条会话里继续。'
          storedAssistant(sessionId, message)
          emit({ type: 'error', message })
          agentSessions.patch(sessionId, { status: 'error' })
          console.error(`[agent] ${detail}`)
        }
      }
    } finally {
      const reason = agentAbortReason(controller.signal)
      if (reason !== 'shutdown' && reason !== 'reconnect-timeout' && reason !== 'stalled') deliveries.finish(sessionId, deliveryId, 'finished')
      const finished = agentRuns.finish(sessionId, controller)
      if (!finished?.next) return
      controller = finished.next.controller
      deliveryId = finished.next.steer.id
      text = finished.next.steer.text
      skillIds = finished.next.steer.skillIds
      fileRefs = finished.next.steer.fileRefs
      pending = undefined
      resume = false
      steered = true
      agentSessions.patch(sessionId, { status: 'running' })
      // 原流和别的标签页靠这一帧补用户气泡；发起转向的浏览器会按 id 去重。
      emit({
        type: 'said',
        message: text,
        steerId: finished.next.steer.id,
      })
      // 先给 0ms 的 Think 回执；runAgent 做压缩/展开后会用同一行继续更新。
      emit({ type: 'status', message: '思考中...' })
    }
  }
}

/**
 * 认领一条数据库里仍为 running、但进程内没有执行者的会话。
 * 启动扫描和“断线很久后用户终于回来”的 GET 共用，Registry 保证同时只成功一次。
 */
function resumeAgentSession(session: AgentSession): boolean {
  // 待命（发布交接中）：库里 running 的那几条可能正在老进程里跑，等老进程退出、activate 之后再认领
  if (standby || releaseGate.draining || agentRuns.has(session.id)) return false
  const recoveredInputs = deliveries.recoveryInputs(session.id)
  deliveries.recover(session.id)
  const history = agentMessages.list(session.id)
  if (!agentHistoryNeedsContinuation(history)) {
    agentSessions.patch(session.id, { status: 'idle' })
    return false
  }
  const user = users.get(session.ownerSub)
  if (!user) {
    agentSessions.patch(session.id, { status: 'error' })
    console.error(`[agent] 无法恢复会话 ${session.id.slice(0, 8)}：用户不存在`)
    return false
  }
  if (!agentAllowed(user, session.model, session.groupName)) {
    agentSessions.patch(session.id, { status: 'error' })
    console.error('[agent] 无法恢复会话 ' + session.id.slice(0, 8) + '：' + agentAccessError(user, session.model, session.groupName))
    return false
  }
  const controller = agentRuns.start(session.id)
  if (!controller) return false
  console.log(`[agent] 自动恢复会话 ${session.id.slice(0, 8)}`)
  background('agent-resume', executeAgentSession({
    user, sessionId: session.id, controller, emit: () => {}, resume: true, ...recoveredInputs,
  }))
  return true
}

/** 进程重启后的孤儿会话全部认领；每条内部仍有互斥，不会跑两份。 */
function resumeRunningAgents() {
  for (const id of deliveries.unfinishedSessions()) {
    const s = agentSessions.get(id)
    if (s) agentSessions.patch(id, { status: 'running' })
  }
  for (const session of agentSessions.listRunning()) resumeAgentSession(session)
}

/** 图纸型下线之后，拿老写法（graph / fromFilm / 按 id 找到一条图纸）来的一律回这句（2026-10-01 用户拍板） */
const WORKFLOW_GONE = '图纸型 Skill（节点图 + 参数 + 提示词）已经下线，现在只有文字型：一份 SKILL.md 说明书。'
  + '建的时候给 name / description / useScenario / inputType / outputContent / markdown（见 skill.md「Skill：文字型」那节）。老图纸还在库里，没删'

/** 「AI 优化」给模型的那段话（文字型 Skill）。措辞是我们的 */
const SKILL_TEXT_OPTIMIZE = [
  '你在帮人改一份 Skill 说明书（SKILL.md）。读它的是另一个 AI：拿到这份说明，就要照着把活干对。',
  '改的方向：把「什么时候用 / 什么时候别用 / 一步步怎么做 / 硬性要求 / 例子 / 边界」写清楚、写具体；',
  '删掉空话和自夸；他原来定下的规矩、关键词、数值一条都不许丢、不许改意思。',
  '保持 Markdown，一级标题是 Skill 名称。只回 JSON：{"markdown": "<改好的整份 SKILL.md>"}。',
].join('\n')

// One in-flight explicit test per saved assistant; a second browser must not duplicate a paid probe.
const agentProbeRuns = new Set<string>()
const agentTestList = () => agentList().map(a => {
  const failure = modelTestFailure(a.model, a.groupName, a.wire as 'responses' | 'chat' | 'anthropic' | 'gemini' || undefined)
  return { ...a, testFailures: modelTestFailures(a.model, a.groupName),
    testFailure: failure ? { label: failure.label, failedAt: failure.failedAt, expiresAt: failure.expiresAt } : null }
})

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`)
  const path = url.pathname
  /**
   * **HEAD 按 GET 走同一条路由。**
   *
   * 下面每一条路由判的都是 `method === 'GET'`，HEAD 一条都不匹配，
   * 于是全部往下掉进认证闸：裸的拿 401、带 Bearer 的拿 404。
   * 对探活的人来说这是最坏的一种回答 —— 它不是「没有这个东西」，
   * 而是**每个地址都言之凿凿地说没有**，连已知好用的地址也一样。
   *
   * 2026-09-17 的现场：用户把接入短链 `/j/<令牌>` 交给他自己的 AI，
   * 那个 AI 先 HEAD 探了一下，拿到 401/404，于是判定链接失效、停在那儿不敢往下走。
   * 而同一条地址**裸 GET 就能拿到全文**。它的推理一步没错，错的是我们的回答。
   *
   * 规范化放在这里而不是逐条路由加 HEAD：HTTP 的定义就是
   * 「HEAD 与 GET 相同，只是不返回正文」，逐条加等于把这条定义抄 N 遍，抄漏一条就又是一个 404。
   * 正文不用管 —— Node 见 HEAD 自己把 `_hasBody` 关掉，头（含 content-length）照发、正文丢弃。
   * 要 405 的那几条判的是 `!== 'POST'` / `!== 'PATCH'`，HEAD 落成 GET 之后照旧 405，没被这条放进去。
   */
  const method = req.method === 'HEAD' ? 'GET' : (req.method ?? 'GET')
  const seg = path.split('/').filter(Boolean)
  ENC.set(res, encOf(req))
  if (req.headers['if-none-match']) IFNM.set(res, String(req.headers['if-none-match']))

  /*
   * 只给 supervisor 的三个口子（发布交接）：本机来源 + 起进程时发的一次性口令，两样都对才认，否则一律当不存在。
   * supervisor 那头也把外面来的 /api/internal/* 挡掉了，这里是第二道。
   */
  if (path.startsWith('/api/internal/')) {
    const ip = req.socket.remoteAddress ?? ''
    const local = ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1'
    if (!SUPERVISOR_TOKEN || !local || req.headers['x-supervisor-token'] !== SUPERVISOR_TOKEN) return json(res, { error: '不存在' }, 404)
    res.setHeader('cache-control', 'no-store')
    if (path === '/api/internal/runs') {
      return json(res, { version: RELEASE_VERSION, sessions: agentRuns.ids(), requests: releaseGate.requests, standby })
    }
    if (path === '/api/internal/drain' && method === 'POST') {
      // 排空：新请求已经不往这边来了；这儿只拦「不是本进程正在跑的会话」上的写（见 releaseRejected 那几处）
      releaseGate.draining = true
      console.log(`[发布] 排空：手上还有 ${agentRuns.activeCount} 条会话在跑，跑完退出`)
      return json(res, { ok: true, sessions: agentRuns.ids() })
    }
    if (path === '/api/internal/activate' && method === 'POST') {
      if (standby) { standby = false; console.log('[发布] 上一版本已退出，补跑开机恢复'); bootRecovery() }
      return json(res, { ok: true })
    }
    return json(res, { error: '不存在' }, 404)
  }

  // Language changes are also available during setup; reject cross-site writes.
  if (method === 'PUT' && path === '/api/me/locale') {
    const origin = req.headers.origin
    if (req.headers['sec-fetch-site'] === 'cross-site' || (origin !== undefined && origin !== publicOrigin(req, url))) {
      return json(res, { code: 'origin_denied', error: '请从本站页面切换语言' }, 403)
    }
    if (!String(req.headers['content-type'] || '').toLowerCase().startsWith('application/json')) {
      return json(res, { code: 'invalid_content_type', error: '需要 application/json' }, 415)
    }
    const { user, viaToken, grant } = authenticate(req)
    if (viaToken || grant) return json(res, { code: 'session_required', error: '请在网页上登录后操作' }, 403)
    try {
      const b = await readJson<{ locale?: unknown }>(req, 4096)
      const normalized = b && typeof b.locale === 'string' ? normalizeLocale(b.locale) : null
      if (!normalized) return json(res, { code: 'locale_unsupported', error: '不支持的语言' }, 400)
      if (user) userPrefs.set(user.sub, { locale: normalized })
      setLocaleCookie(res, normalized)
      return json(res, { locale: normalized })
    } catch {
      return json(res, { code: 'invalid_request', error: '语言设置请求无效' }, 400)
    }
  }

  // ================================================================
  // 阶段 O1：首次安装引导（优先于认证）
  // ================================================================
  // 未初始化实例：只允许 /setup、/health、静态资源
  if (requireSetup()) {
    // 允许通过的路径
    const setupAllowed = path === '/setup' || path.startsWith('/setup/') ||
                        path === '/health' ||
                        path.startsWith('/assets/') ||
                        path.startsWith('/fonts/')

    if (!setupAllowed) {
      res.writeHead(302, { location: '/setup', 'cache-control': 'no-store' })
      res.end()
      return
    }

    // 处理 /setup 路由
    if (await handleSetup({ req, res, url, path, method, readJson, json })) {
      return
    }
  }
  // 初始化后也必须经过 setup 自己的锁定检查，不能继续展示安装表单。
  if ((path === '/setup' || path.startsWith('/setup/')) && !requireSetup()) {
    if (path === '/setup' && method === 'GET') { res.writeHead(302, { location: '/', 'cache-control': 'no-store' }); res.end(); return }
    return json(res, { error: '实例已经初始化' }, 409)
  }

  const { user: me, viaToken, token: bearer, grant: viaGrant } = authenticate(req)
  // /mcp 工具回调：只放行这条授权范围里的路由（src/mcp/scopes.ts）。令牌管理、后台、改每日上限、支付一律不放
  if (viaGrant && !routeAllowed(viaGrant.scopes, method, path)) {
    return json(res, { error: '这条连接没有权限做这件事' }, 403)
  }
  /*
   * **令牌不能改后台**（2026-10-07 用户拍板）。
   *
   * 令牌是给用户自己的 AI 用的。那天有位用户的账号带着「模型」页权限，
   * 他的 AI 拿令牌就能 PATCH /api/admin/models 把所有者停用的模型重新打开 ——
   * 停用这道闸等于对有后台权限的人的 AI 不存在。AI 本来就不该改后台设置，
   * 所以整段写操作对令牌一律 403，读照旧（读模型清单时停用的另外藏掉，见 /api/admin/models）。
   * 放在最前面，连登录前就处理的 /api/admin/release 也在里面。
   * 本机脚本调后台全走 cookie 会话（2026-10-07 数过 scripts/ 里 7 个），不受影响。
   */
  if (viaToken && path.startsWith('/api/admin/') && method !== 'GET') {
    return json(res, { error: '令牌不能改后台设置，请在网页上登录后操作' }, 403)
  }
  // 单机版：未登录用户访问页面会重定向到 /login（src/auth/standalone.ts）。多用户模式直接跳过
  // 为 /login 和 /setup 页面提供静态文件服务
  if (method === 'GET' && (path === '/login' || path === '/setup')) {
    const htmlFile = path.slice(1) + '.html'
    try {
      const rawHtml = await import('node:fs/promises').then(fs =>
        fs.readFile(new URL(`./web/${htmlFile}`, import.meta.url), 'utf-8')
      )
      // 注入 i18n 引导数据（lang 属性 + window.__POPXTV_I18N__）
      const reqLocale = resolveRequestLocale(req, me?.sub ?? null)
      const html = injectI18n(rawHtml, reqLocale)
      res.writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
        'content-language': reqLocale,
        'vary': 'accept-language, cookie',
        'x-frame-options': 'DENY',
        'content-security-policy': "default-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'",
      })
      res.end(html)
      return
    } catch {
      // 文件不存在，继续
    }
  }
  if (await standaloneLogin({ req, res, url, path, method, hasUser: Boolean(me), setSession, clientIp: clientIpOf(req), limited: connectLimited, readForm, readJson })) return

  // ================================================================
  // 源站连接 API（M2）
  // ================================================================
  if (path === '/api/source' || path.startsWith('/api/source/')) {
    /*
     * 源站连接管的是整个实例花谁的钱，闸和「密钥」页一样：只认网页会话、只给所有者。
     * 令牌（用户自己的 AI）连读都不行；写操作只收 JSON —— 跨站表单发不出 application/json，这是 CSRF 那道线。
     */
    res.setHeader('cache-control', 'no-store')
    if (!me) return json(res, { error: '未登录', login: '/oauth/login' }, 401)
    if (viaToken) return json(res, { error: '令牌不能读写源站连接，请在网页上登录后操作' }, 403)
    if (!isSuper(me)) return json(res, { error: '只有所有者能管理源站连接' }, 403)
    if (method !== 'GET' && !String(req.headers['content-type'] ?? '').includes('application/json')) {
      return json(res, { error: '只接受 JSON' }, 415)
    }
    const handled = await handleSourceApi({ req, res, readJson, json })
    if (handled) return
    return json(res, { error: '不存在' }, 404)
  }

  if (path === '/api/ai/capabilities' || path.startsWith('/api/source-media/')) return sourceMediaRoute({ req, res, path, method, me, json })

  // 后台「密钥」页（src/auth/credentials-route.ts）：只给超管、只认网页会话
  if (path.startsWith('/api/admin/credentials')) return credentialsRoute({ req, res, path, method, me, viaToken, readJson, json })
  if (path === '/api/release') {
    /*
     * 不要求登录（2026-09-22 起）。它只回一个源码树的 sha256 前 16 位和「在不在排空」，
     * 没有一个字是用户数据；而 scripts/ship.ts 发布完就靠裸 GET 它来判「新进程起来了没」——
     * 要登录的话脚本又得去 sqlite 里翻一个所有者会话 cookie，那正是上一版被砍掉的那堆复杂度。
     * 画布那条 canvasReleasePoll 同源带 cookie，照旧不受影响。
     */
    res.setHeader('cache-control', 'no-store')
    return json(res, { version: RELEASE_VERSION, draining: releaseGate.draining, refreshSafe: true })
  }
  if (path === '/api/admin/release') {
    if (!me || me.role !== 'owner') return json(res, { error: '需要所有者权限' }, 403)
    const releaseId = req.headers['x-release-id']
    if (method === 'POST' || method === 'DELETE') {
      if (typeof releaseId !== 'string' || releaseId.length < 8 || releaseId.length > 100) return json(res, { error: '缺少发布身份' }, 400)
      if (releaseGate.owner && releaseGate.owner !== releaseId) return json(res, { error: '已有另一项发布持有闸门' }, 409)
      releaseGate.draining = method === 'POST'
      releaseGate.owner = method === 'POST' ? releaseId : null
    }
    else if (method !== 'GET') return json(res, { error: '不支持' }, 405)
    res.setHeader('cache-control', 'no-store')
    return json(res, { version: RELEASE_VERSION, draining: releaseGate.draining, releaseId: releaseGate.owner, mediaDownloads: mediaScheduler.snapshot(), mediaValidation: mediaValidationScheduler.snapshot(), active: agentRuns.activeCount + releaseGate.requests + releaseGate.background })
  }
  const writing = !['GET', 'HEAD', 'OPTIONS'].includes(method)
  const stoppingAgent = method === 'POST' && /^\/api\/agent\/sessions\/[^/]+\/stop$/.test(path)
  const agentDeliveryRequest = method === 'POST' && /^\/api\/agent\/sessions\/[^/]+\/(message|confirm|interject)$/.test(path)
  const releaseRejected = () => {
    res.setHeader('retry-after', '15')
    return json(res, { error: '正在准备发布，当前任务继续完成。请稍后发送，原指令不要重复提交。', code: 'RELEASE_DRAINING' }, 503)
  }
  if (writing && releaseGate.draining && !stoppingAgent && !agentDeliveryRequest) return releaseRejected()
  if (writing) releaseGate.requests++
  try {

  /**
   * 影片守卫：找不到、或者不是你的，一律 404。403 等于确认「这个 id 存在，只是不给你」。
   *
   * **删掉的工程在这道门后面就没了** —— `films.resolve` 默认只认活着的，
   * 所以片主自己揣着旧 id 也打不开（用户 2026-09-02 要的「他账号里看不见」就落在这一句上）。
   *
   * 所有者是唯一的例外，那一支走 `films.get`（不过删除态）：
   * 「库里永久保留、管理员查得到」的另一半 —— 后台回收站列出来之后，
   * 得点得进去才叫「能查看」。他本来就管得了每一部片（`mine()`），这里不多给权，只是不拦。
   */
  /* 读的请求（GET / HEAD）放宽到「看得到」（seen），写的照旧 mine() —— 10-13：有页权限的管理员看和超管一样 */
  const reading = method === 'GET' || method === 'HEAD'
  const own = (row: { ownerSub: string | null } | null | undefined) => (reading ? seen(row, me!) : mine(row, me!))
  const myFilm = (raw: string | undefined) => {
    if (!me || !raw) return null
    const key = decodeURIComponent(raw)
    const f = films.resolve(key, scopeOf(me)) ?? (me.role === 'owner' || (reading && canPage(me, 'trash')) ? films.get(key) : null)
    /* TV Show 预览工程（10-15）是作品快照的只读摊开，谁都不能写 —— 连所有者也不行，写了就改了所有人看到的「制作过程」 */
    if (!reading && previewShareOf(key)) return null
    if (own(f)) return f
    // 分享链接（10-15）：开了「公开访问」的片，登录的人只读打开；写照旧走 mine()
    return reading && filmAccess.isPublic(key) ? films.get(key) : null
  }
  /** 这一次打开只是因为片子公开了（不是片主、也不是看得到片主的管理员）：只给看画布，不给 Agent 工作区那些 */
  const shareOnly = (f: { id: string; ownerSub: string | null }) =>
    !!me && ((!seen(f, me) && filmAccess.isPublic(f.id)) || !!previewShareOf(f.id))

  /**
   * 画布守卫。画布自己没有主人，跟镜头一样**回溯到它所属的影片**再判。
   *
   * 认不出来就退回这部片的第一张，**不报 404** —— 画布 id 是前端记在
   * localStorage 里的，用户删掉一张之后另一个标签页还揣着旧 id。
   * 那种情况下「打开第一张」是对的，弹一个「画布不存在」只会让他以为片子坏了。
   */
  const myCanvas = (filmId: string, raw: string | null | undefined): string => {
    const id = raw ? decodeURIComponent(raw) : ''
    const c = id ? canvases.get(id) : null
    return c && c.filmId === filmId ? c.id : canvases.defaultId(filmId)
  }

  /** 镜头守卫。镜头自己没有主人，得**回溯到它所属的影片**再判 */
  const myShot = (raw: string | undefined) => {
    if (!me || !raw) return null
    const s = shots.get(decodeURIComponent(raw))
    if (s && !reading && previewShareOf(s.filmId)) return null // TV Show 预览工程只读，同 myFilm
    return s && (own(films.get(s.filmId)) || (reading && filmAccess.isPublic(s.filmId))) ? s : null
  }

  const myAsset = (raw: string | undefined) => {
    if (!me || !raw) return null
    const a = assets.get(decodeURIComponent(raw))
    return own(a) ? a : null
  }

  /**
   * 产物守卫：顺着影片或资产回溯。
   * 两个都没有的是节点被删后留下的孤儿，只有 owner 能碰 —— member 本来也找不到它。
   */
  const myArtifact = (raw: string | undefined) => {
    if (!me || !raw) return null
    const a = artifacts.get(decodeURIComponent(raw))
    if (!a) return null
    if (a.filmId && !reading && previewShareOf(a.filmId)) return null // TV Show 预览工程只读，同 myFilm
    if (a.filmId) return own(films.get(a.filmId)) || (reading && filmAccess.isPublic(a.filmId)) ? a : null
    if (a.assetId) return own(assets.get(a.assetId)) ? a : null
    return me.role === 'owner' ? a : null
  }

  try {
    // ---------------------------------------------------------- 连接你的 AI（/mcp + 授权，2026-10-11）
    if (path === '/mcp') {
      return await handleMcp(req, res, { origin: publicOrigin(req, url), clientIp: clientIpOf(req), version: RELEASE_VERSION })
    }
    if (path === '/connect.md' || path === '/connect/install.mjs' || path.startsWith('/connect/')) {
      const handled = await connectRoute(req, res, url, path, method, me)
      if (handled !== false) return
    }
    // ---------------------------------------------------------- 登录流程
    if (path === '/oauth/login') {
      const f = newFlow()
      const returnTo = url.searchParams.get('returnTo') ?? '/'
      // returnTo 只允许站内相对路径，否则就是开放重定向漏洞
      oauthFlows.create({
        state: f.state,
        codeVerifier: f.codeVerifier,
        nonce: f.nonce,
        returnTo: returnTo.startsWith('/') && !returnTo.startsWith('//') ? returnTo : '/',
      })
      res.writeHead(302, { location: await authUrl(f) })
      return res.end()
    }

    if (path === '/oauth/callback') {
      const locale = resolveRequestLocale(req, me?.sub ?? null)
      const fail = (reason: 'provider' | 'expired', detail = '') => {
        res.setHeader('content-language', locale)
        res.setHeader('vary', 'accept-language, cookie')
        res.setHeader('cache-control', 'no-store')
        return html(res, authErrorPage(reason, detail, locale), 400)
      }
      const err = url.searchParams.get('error')
      if (err) return fail('provider', err)

      const state = url.searchParams.get('state') ?? ''
      const code = url.searchParams.get('code') ?? ''
      const flow = oauthFlows.take(state) // 一次性，取完即删
      if (!flow || !code) return fail('expired')

      const token = await exchange(code, flow.codeVerifier)
      // id_token 验签 + iss/aud/exp/nonce 校验；只是防御纵深，身份以 UserInfo 为准
      if (token.id_token) await verifyIdToken(token.id_token, flow.nonce)
      const claims = await userInfo(token.access_token)

      const user = users.upsert(claims, config.oidc.ownerUsername)
      const sid = sessions.create(user.sub)
      console.log(`[login] ${user.username || user.sub} (${user.role})`)
      res.writeHead(302, { location: flow.returnTo, 'set-cookie': setSession(sid) })
      return res.end()
    }

    if (path === '/oauth/logout') {
      const sid = cookies(req)[SESSION_COOKIE]
      if (sid) sessions.destroy(sid)
      res.writeHead(302, {
        location: '/',
        'set-cookie': `${SESSION_COOKIE}=; Path=/; HttpOnly; Max-Age=0`,
      })
      return res.end()
    }

    /**
     * GET /skill.md —— 给别人的 AI 读的操作手册，**不鉴权**。
     *
     * 必须公开：用户粘的那一行让他的 AI 先去抓这个地址，
     * 要是这一步就 401，对方连「令牌该怎么用」都读不到。
     * 里面没有任何私有信息，只有接口怎么调 —— 令牌在用户自己那一行里。
     */
    if (method === 'GET' && path === '/cli/package.json') {
      res.setHeader('cache-control', 'no-store')
      return json(res, installablePackage(publicOrigin(req, url)))
    }
    if (method === 'GET' && path === '/cli/install.mjs') {
      res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store' })
      return res.end(remoteInstaller)
    }
    if (method === 'GET' && (path === '/skill.md' || path === '/skill')) {
      const origin = publicOrigin(req, url)
      // 正文只跟 origin 有关，所以拿 origin 当缓存名 —— 同一个域名下压一次就够了
      return sendText(res, agentSkill(origin), 'text/markdown; charset=utf-8', 200, 'skill:' + origin)
    }
    /**
     * GET /j/<令牌> —— 接入页那条短链，**令牌就在路径里**，不鉴权。
     *
     * 正文跟 `/skill.install.md` 一个字不差（同一个 installableSkill），差别只有两处：
     * 地址短，以及**凭据从请求头挪进了路径**。
     *
     * ── 为什么翻掉「令牌不进 URL」那条 ──────────────────────────────────
     * 下面 `/skill.install.md` 的注释里写着「不做成公开地址加 ?token=，
     * 那样令牌会进访问日志、进 shell 历史、进反代记录」。那条现在只剩**一条**成立，
     * 剩下的两条今天本来就不成立：
     *
     *   · shell 历史：今天那行 `-H "Authorization: Bearer popxtv_…"` 整条进历史，
     *     也整条进 `ps`。挪进 URL 一个字节都没多漏。
     *   · AI 的会话记录：令牌明文早就躺在对面 Claude/Codex 的 transcript 里 ——
     *     这是用户知情后拍板的产品形状（CLAUDE.md「密钥」那节的那个例外）。
     *   · **真正多出来的只有一处**：我们自己和上游反代的访问日志会留下这条路径。
     *     所以这里 `no-store` + `referrer-policy: no-referrer`，
     *     并且那行 console.log 只打是谁，不打路径。
     *
     * 换来的是接入页从四行 shell 缩成**一条链接**。
     * 令牌一样是「换一条」就作废，每日上限那道闸照旧给损失封顶 ——
     * 这两件配套本来就是为明文令牌准备的，不因为它换了个位置而失效。
     *
     * ── 顺带修掉的那个死结 ────────────────────────────────────────────
     * 正文里那个 base 是 `publicOrigin(req, url)` 现算的，也就是**用户刚才抓的这个域名**。
     * 09-17 之前老用户卡在这儿：装过一次之后 SKILL.md 被换成不带 bootstrap 标记的短入口，
     * `install.mjs` 只好回落去读本地 `connection.json`，于是把当年那个
     * `cn-ffba15139a.host.popx.com` 一直继承下去 —— 那域名今天回 404，重装永远失败。
     * 本机没有任何东西知道新域名，**只有这一页知道**。所以短链就是那个死结的唯一出口，
     * 页面上「重发一次就是更新」那句对老用户是字面意思。
     */
    if (method === 'GET' && path.startsWith('/j/')) {
      const tok = decodeURIComponent(path.slice(3))
      const owner = tokens.user(tok)
      const origin = publicOrigin(req, url)
      if (!owner) {
        // 404 的正文是给对面那个 AI 读的：它要能照着这句话把用户支回接入页，
        // 而不是把「HTTP 404」原样报给用户，让他去猜是不是我们挂了
        const miss = '这条接入链接已失效（令牌被换过或已撤销）。让用户打开 ' + origin + '/account 重新复制那条链接。'
        res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' })
        return res.end(miss)
      }
      console.log('[join] ' + (owner.username || owner.sub))
      const body = installableSkill(origin, tok, owner.name || owner.username || owner.sub)
      res.writeHead(200, {
        'content-type': 'text/markdown; charset=utf-8',
        'content-length': Buffer.byteLength(body),
        'cache-control': 'no-store',
        'referrer-policy': 'no-referrer',
      })
      return res.end(body)
    }

    /**
     * GET /assets/fonts/xxx.woff2 —— 随包发的字面，**不鉴权**。
     *
     * 必须公开：登录页自己就要用它，要是这一步 401，没登录的人看到的就是回退字面，
     * 登进来之后字突然换一副，那比一直不对更难看。里面没有任何私有信息，就是一份字体。
     *
     * **只发白名单里的名字**，不是把 assets/ 整个开出去 —— 路径拼接的活儿一旦交给
     * 请求方，就得再打一遍 `../../.env` 那场仗（server.ts 里 safeRef 那段注释记着现场）。
     * 白名单是一张写死的表，`..` 连进不进来都不用判：不在表里的路径**这个 if 根本不成立**，
     * 它继续往下落到认证闸门，没登录拿 401、登录了拿 404（两种都实测过）。
     * 也就是说这条路上没有任何一个字符参与过拼路径。
     *
     * `immutable` + 一年：文件名里没有指纹，但这份字面是**内容固定**的（换字体就换文件名，
     * 见 assets/fonts/README.md），所以可以按不变量发。少这一条的代价不是慢一点点 ——
     * 每次导航都重新拉 48 KB，而 font-display:swap 期间会先用回退字面画一遍再换，
     * 那一下跳动比字粗一点更显眼。
     */
    /**
     * GET /a/<内容指纹>.css|js —— 从页面里抠出来的那两大块，**不鉴权**。
     *
     * 必须公开：登录页自己的样式和脚本也是从这儿来的，这一步 401 就只剩一页白纸。
     * 里面没有任何私有信息 —— 它本来就内联在 HTML 里发给每一个能打开页面的人，
     * 抠出去只是换了个地址，可见范围一个字都没变。
     *
     * `immutable` + 一年，而且**这一份当真名副其实**：文件名就是内容的 sha1，
     * 内容一变名字就变。所以浏览器连「回来问一句」都不用 —— 那正是这一轮要省的东西
     * （HTML 那份仍然是 no-cache + ETag，发布照样立刻可见，见 web/assets.ts 开头）。
     *
     * 路径里那一段不参与拼任何文件路径：ASSETS 是一张启动后就只读的表，
     * 不在表里的名字连 404 都在这儿发完，不会往下落。
     */
    if (method === 'POST' && path === '/api/director-phone/control') {
      res.setHeader('cache-control','no-store')
      try {
        const data=await readJson<any>(req,110000)
        const token=String(req.headers.authorization||'').replace(/^Bearer /,'')
        if(data.preview)return json(res,directorPhones.preview(String(data.id),token))
        if(data.signal){const result=directorPhones.signal(String(data.id),token,data.answer,data.version);return json(res,{...result,iceServers:directorIceServers(String(data.id))})}
        directorPhones.update(String(data.id),token,data)
        return json(res,{ok:true})
      } catch(error){return json(res,{error:(error as Error).message},400)}
    }
    if (method === 'GET' && path.startsWith('/depth-models/')) {
      const file=browserDepthAsset(path.slice('/depth-models/'.length))
      if(!file)return json(res,{error:'深度模型文件尚未安装'},404)
      res.writeHead(200,{'content-type':file.endsWith('.json')?'application/json':'application/octet-stream','cache-control':'public, max-age=3600','content-length':(await stat(file)).size})
      createReadStream(file).on('error',()=>res.destroy()).pipe(res);return
    }
    if (method === 'GET' && path.startsWith('/audio-models/whisper-tiny/')) {
      const name=path.slice('/audio-models/whisper-tiny/'.length)
      const allowed=['config.json','generation_config.json','preprocessor_config.json','tokenizer.json','tokenizer_config.json','normalizer.json','onnx/encoder_model_quantized.onnx','onnx/decoder_model_merged_quantized.onnx']
      if(!allowed.includes(name))return json(res,{error:'文件不存在'},404)
      const file=resolve('.tools/audio-smart',name)
      if(!existsSync(resolve('.tools/audio-smart/ready.json'))||!existsSync(file))return json(res,{error:'语句识别模型尚未安装'},503)
      res.setHeader('content-type',name.endsWith('.json')?'application/json':'application/octet-stream');res.setHeader('content-length',(await stat(file)).size);res.setHeader('cache-control','public,max-age=86400');createReadStream(file).pipe(res);return
    }
    if (method === 'GET' && path.startsWith('/director/')) {
      const name = path.slice('/director/'.length)
      const binary=directorBinary(name)
      if(binary){res.setHeader('cache-control','no-cache');res.setHeader('content-type',name.endsWith('.wasm')?'application/wasm':name.endsWith('.js')?'text/javascript':name.endsWith('.webp')?'image/webp':'application/octet-stream');res.end(binary);return}
      const body = DIRECTOR_ASSETS.get(name)
      if (!body) return json(res, { error: '文件不存在' }, 404)
      res.setHeader('cache-control', 'no-cache')
      return sendText(res, body, name.endsWith('.html') ? 'text/html; charset=utf-8' : name.endsWith('.css') ? 'text/css; charset=utf-8' : 'text/javascript; charset=utf-8', 200, path)
    }
    /*
     * 预设组自带的样图（`assets/presets/*.jpg`）。音频卡空态「音频生视频」那一下要落一张人像卡，
     * 这张图是 Pexels 免费授权的素材（2026-09-22）。
     * 名字只认 [a-z0-9-].jpg，不拼别的路径；公开可读 —— 它本来就要出现在每个人的画布上。
     */
    if (method === 'GET' && /^\/presets\/[a-z0-9-]+\.jpg$/.test(path)) {
      const file = new URL('../assets/presets/' + path.slice('/presets/'.length), import.meta.url)
      let size = 0
      try { size = (await stat(file)).size } catch { return json(res, { error: '文件不存在' }, 404) }
      res.setHeader('content-type', 'image/jpeg')
      res.setHeader('content-length', size)
      res.setHeader('cache-control', 'public, max-age=86400')
      createReadStream(file).pipe(res)
      return
    }
    /*
     * 流式探针（2026-10-26 前面加了 CDN）：不用登录，每 2 秒吐一行 NDJSON、共 4 行。拿它在 CDN 域名上看逐行推送会不会被攒着一次性发
     * （画布助手的对话、MCP 长工具都是这种流）：curl -N 每行到的时间隔 2 秒 = 没攒；最后一起到 = CDN 在缓冲。同一个 IP 一分钟 6 次。
     */
    if (method === 'GET' && path === '/api/edge-probe') {
      const ip = clientIpOf(req), now = Date.now()
      const hits = (EDGE_PROBE.get(ip) ?? []).filter((t) => t > now - 60_000)
      if (hits.length >= 6) return json(res, { error: '探针一分钟最多 6 次' }, 429)
      EDGE_PROBE.set(ip, [...hits, now])
      if (EDGE_PROBE.size > 5000) EDGE_PROBE.clear()
      /* ?pad=字节 每行垫上这么多（看 CDN 是不是攒满一定字节才发）；?sse=1 换成 text/event-stream（看它对 SSE 放不放行）。
         ip 那一格：源站收到的、名字像是带客户端 IP 的请求头（看 CDN 有没有把真实用户 IP 放在别的头里） */
      const pad = ' '.repeat(Math.max(0, Math.min(16384, Number(url.searchParams.get('pad')) || 0)))
      const sse = url.searchParams.get('sse') === '1'
      const ipHeads = Object.fromEntries(Object.entries(req.headers).filter(([k]) => /ip|forward|real|client|cdn|via|origin-src/i.test(k)))
      res.writeHead(200, { 'content-type': sse ? 'text/event-stream; charset=utf-8' : 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store', 'x-accel-buffering': 'no' })
      for (let i = 1; i <= 4; i++) {
        if (res.destroyed) return
        const line = JSON.stringify({ tick: i, at: Date.now(), host: req.headers.host ?? null, ip: i === 1 ? ipHeads : undefined, pad: pad || undefined })
        res.write(sse ? 'data: ' + line + '\n\n' : line + '\n')
        if (i < 4) await new Promise((r) => setTimeout(r, 2000))
      }
      return void res.end()
    }
    if (method === 'GET' && path.startsWith('/a/')) {
      const a = ASSETS.get(path.slice(3))
      if (!a) return json(res, { error: '文件不存在' }, 404)
      res.setHeader('cache-control', 'public, max-age=31536000, immutable')
      return sendText(res, a.body, a.type, 200, path)
    }

    if (method === 'GET' && /^\/smart-fonts\/[a-f0-9]{20}$/.test(path)) {
      const {smartCutFontBytes}=await import('./pipeline/smart-cut-fonts.ts')
      try {
        const bytes=await smartCutFontBytes(path.slice('/smart-fonts/'.length))
        if(!bytes)return json(res,{error:'字体不存在'},404)
        res.writeHead(200,{'content-type':'font/ttf','content-length':bytes.length,'cache-control':'public, max-age=31536000, immutable'})
        return res.end(bytes)
      } catch {return json(res,{error:'字体加载失败，请重试'},502)}
    }

    /* GET /media-sw.js —— 媒体请求的 Service Worker（web/media-sw.js，为什么要它见 mayOffload）。
       必须挂在根路径上（作用域要管整站），不鉴权（登录页也注册它，浏览器隔一阵自己回来查更新），
       no-cache：发布完下一次打开就换新的 */
    if (method === 'GET' && path === '/media-sw.js') {
      res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-cache' })
      return res.end(MEDIA_SW)
    }
    if (method === 'GET' && FONTS[path]) {
      const buf = fontBytes(path)
      if (!buf) return json(res, { error: '文件不存在' }, 404)
      res.writeHead(200, {
        'content-type': 'font/woff2',
        'content-length': buf.length,
        'cache-control': 'public, max-age=31536000, immutable',
      })
      return res.end(buf)
    }
    /* GET /assets/directors/<slug>.jpg —— 随包发的七张导演封面（web/director-covers.ts）。
       和字面同一套规矩：白名单查表、不拼路径、不鉴权（Skill 大库的分享页也会引它）、immutable 一年 */
    if (method === 'GET' && DIRECTOR_COVERS[path]) {
      const buf = directorCoverBytes(path)
      if (!buf) return json(res, { error: '文件不存在' }, 404)
      res.writeHead(200, {
        'content-type': 'image/jpeg',
        'content-length': buf.length,
        'cache-control': 'public, max-age=31536000, immutable',
      })
      return res.end(buf)
    }
    /* GET /assets/covers/<组>/<名> —— 剧本设定器的题材 / 画风封面、导演分镜的头像（web/covers.ts）。规矩同上 */
    if (method === 'GET' && path.startsWith(COVER_PATH)) {
      const f = coverFile(path)
      if (!f) return json(res, { error: '文件不存在' }, 404)
      res.writeHead(200, {
        'content-type': f.type,
        'content-length': f.buf.length,
        'cache-control': 'public, max-age=31536000, immutable',
      })
      return res.end(f.buf)
    }

    // ---------------------------------------------------------- 语言协商
    // 账号偏好 > Cookie > Accept-Language > 默认值。在认证闸门之前拿到，
    // 匿名用户的登录页也要用正确的语言，所以不能等到登录之后才解析。
    const locale = resolveRequestLocale(req, me?.sub ?? null)


    // ---------------------------------------------------------- 认证闸门
    if (!me) {
      // 三个页面地址都发登录页（而不是 401 的 JSON）：直接点开 /project 或收藏了
      // 某张画布的人，看见的该是登录框，不是一行 {"error":"未登录"}。
      // 登完回哪儿由 /oauth/login?returnTo= 定，登录页会带上当前地址
      // `/detail/<id>` 也在里面：它是**分享出去的地址**，最常见的打开方式就是
      // 别人发来一条链接、点开的人还没登录 —— 这一条要是漏了，收到链接的人
      // 看见的是一行 {"error":"未登录"}，而不是登录框。
      if (path === '/' || path === '/project' || path === '/canvas' || path === '/library' || path.startsWith('/detail/') || path === '/skill/create') {
        return page(res, LOGIN_PAGE, 'login', locale)
      }
      return json(res, { error: '未登录', login: '/oauth/login' }, 401)
    }

    // 限频只拦令牌那条路，见 rateLimit 的注释。分片走自己那档，理由在 RATE_MAX_CHUNK 上。
    // /mcp 的工具回调不在这里数：/mcp 按每条授权自己限（src/mcp/transport.ts），一件工具回调几次不该叠着算
    if (viaToken && !viaGrant) {
      const isChunk = path === '/api/uploads/chunk'
      const wait = rateLimit(me.sub, isChunk)
      if (wait) {
        res.writeHead(429, { 'content-type': 'application/json; charset=utf-8', 'retry-after': String(wait) })
        const max = isChunk ? RATE_MAX_CHUNK : RATE_MAX
        return res.end(JSON.stringify({ error: `请求太频繁（上限 ${max} 次/分钟），${wait} 秒后再试` }))
      }
    }

    /**
     * 三个页面地址：
     *
     *   `/`        首页
     *   `/project` 项目管理（文件夹 / 项目卡墙）；`?folder=<id>` 是进了某个文件夹
     *   `/canvas`  画布本体；`?film=<id>` 指定开哪一部
     *
     * 以前 `/` 就是画布，所以这儿留一条：**`/` 上带着 `?film=` 的，直接给画布**。
     * 那是这半年里所有分享出去的链接的形状（画布自己 `switchFilm` 时也
     * `replaceState('?film=…')`），改路由不能把它们全变成一个没头没尾的首页。
     */
    if (path === '/' && !url.searchParams.has('film')) {
      return page(res, HOME_PAGE, 'home', locale)
    }
    if (path === '/project') {
      return page(res, PROJECT_PAGE, 'project', locale)
    }
    if (path === '/library') {
      return page(res, LIBRARY_PAGE, 'library', locale)
    }
    if (path === '/' || path === '/canvas') {
      return page(res, PAGE, 'canvas', locale)
    }

    /*
     * `/detail/<shareId>` 作品详情页。id 不在这儿解析 —— 这一页是从
     * `location.pathname` 自己读的 id，再走 `GET /api/shares` 拿数据，
     * 所以服务端发的是同一份静态 HTML。
     * 好处是「墙上换一块」不用回服务端要一次页面。
     */
    if (path.startsWith('/detail/')) {
      return page(res, DETAIL_PAGE, 'detail', locale)
    }

    // 接入页：登录信息 + 那一行提示词 + 令牌管理。走 Cookie 会话（令牌拿不到 HTML 也没用）
    if (path === '/account') {
      return page(res, ACCOUNT_PAGE, 'account', locale)
    }

    /* 源站连接管理页（M2） */
    if (path === '/admin/source') {
      return page(res, SOURCE_ADMIN_PAGE, 'source-admin', locale)
    }

    /*
     * 积分超市。2026-08-10 从接入页底下拆出来独立成页 ——
     * 从顶栏「积分超市」点进去，满屏是接入 AI 和令牌，充值那一块得往下滚才看得见。
     * 老链接 `/account#pay` 还在外面流着（首页顶栏、画布页都指过它）。
     * **这条不能在服务端接** —— 井号后面那截浏览器根本不发给我们，
     * 服务端看到的就是个光秃秃的 /account。改派写在 account.ts 的 boot 里。
     */
    if (path === '/shop') {
      return page(res, SHOP_PAGE, 'shop', locale)
    }

    /* 创建 / 修改 Skill 整页。?id= 读哪一条由页面自己从地址取，服务端发同一份 */
    if (path === '/skill/create') {
      return page(res, SKILL_CREATE_PAGE, 'skill-create', locale)
    }

    /**
     * GET /skill.install.md —— 可安装版技能包，**里面有令牌**。
     *
     * 返回迁移引导，保留原来的下载路径；AI读后运行安装器，换成短入口和分模块包。
     * 安装器将凭据转存用户配置目录，最终SKILL.md不含令牌。客户端认同一套格式
     * （`<家目录>/skills/<名>/SKILL.md`，frontmatter 要 `name` + `description`），
     * 所以一个出口喂两边，只有目标目录不同：
     *
     *   curl -sH "Authorization: Bearer $T" $BASE/skill.install.md -o ~/.claude/skills/popxtv/SKILL.md
     *   curl -sH "Authorization: Bearer $T" $BASE/skill.install.md -o ~/.codex/skills/popxtv/SKILL.md
     *
     * **接入页上那段话让用户的 AI 跑的就是上面第一条命令。** 页面本身不下载任何东西 ——
     * 「下载、解压、放对目录」全是用户的活儿，而这台工作台的卖点就是让他的 AI 干活。
     * 所以这个接口不是「备用方案」，它是唯一的安装入口，只不过调用方是对面那个 AI。
     *
     * 为什么不做成公开地址加 `?token=`：那样令牌会进 URL，也就进了访问日志、
     * 进了 shell 历史、进了任何一级反代的记录。放 header 里就只在这一次请求体现。
     *
     * 令牌取「这次认下来的那条」：走 Bearer 就是它本身，走 Cookie 就取当前有效的那条。
     * 一条都没有时**不发一份空着令牌的文件** —— 那种文件装上去只会在第一次调用时 401，
     * 而用户完全不知道错在哪。直接 409，让他先去发一条。
     */
    if (method === 'GET' && path === '/skill.install.md') {
      const tok = bearer ?? tokens.current(me.sub)?.id
      if (!tok) return json(res, { error: '还没有令牌。先去 /account 点「生成令牌」，再装技能。' }, 409)
      const body = installableSkill(publicOrigin(req, url), tok, me.name || me.username || me.sub)
      res.writeHead(200, {
        'content-type': 'text/markdown; charset=utf-8',
        'content-length': Buffer.byteLength(body),
        // 这份东西里有等同密码的东西，哪一级缓存都不该留
        'cache-control': 'no-store',
        'content-disposition': 'attachment; filename="SKILL.md"',
      })
      return res.end(body)
    }

    /**
     * GET /skill.zip —— 引导入口、CLI和完整参考文件，安装器完成连接配置。
     *
     * **接入页上不摆它**：那一步一旦要用户自己下载、找目录、解压，
     * 这台工作台「让你的 AI 替你干活」的卖点就在第一步破功了。页面只给一段话，
     * 让对面的 AI 去跑 `/skill.install.md` 那条 curl —— 对机器来说少一次解压。
     *
     * 那这个包留着干什么：给「想自己动手」的人的后路 ——
     * 比如要把技能拷到一台不方便贴令牌的机器上。浏览器直接点也能下（走 Cookie 会话），
     * 所以这里不能要求 Bearer。
     */
    if (method === 'GET' && path === '/skill.zip') {
      const tok = bearer ?? tokens.current(me.sub)?.id
      if (!tok) return json(res, { error: '还没有令牌。打开 /account?legacy=1 会发一条（旧方式，新接法见 /account 上那一行）。' }, 409)
      const body = Buffer.from(installableSkill(publicOrigin(req, url), tok, me.name || me.username || me.sub))
      const entries: ZipEntry[] = installablePackage(publicOrigin(req, url)).files.map((f) => {
        const data = f.path === 'SKILL.md' ? body : Buffer.from(f.content)
        return { name: 'popxtv/' + f.path, data, size: data.length, mtime: Date.now() }
      })
      res.writeHead(200, {
        'content-type': 'application/zip',
        'content-length': zipSize(entries),
        'cache-control': 'no-store', // 里面是等同密码的东西，哪一级缓存都不该留
        'content-disposition': contentDisposition('popxtv-skill.zip'),
      })
      return streamZip(res, entries)
    }

    /**
     * PATCH /api/me —— 目前只有每日上限一项。
     *
     * 允许令牌自己改吗？**允许**。上限是用户给自己设的护栏，不是我们对他的限制；
     * 拿到令牌的人本来就能直接花钱，拦住「改上限」并不能多保护什么。
     */
    /**
     * PUT /api/me/nickname —— 改自己的 PopxTV 昵称（2026-10-13）。TV Show、后台、画布上一律昵称优先（users.get 里换算的）。
     * 空串 = 清掉，退回账号名。最多 20 个字；控制字符、零宽字符、成串空白都抹掉。
     * 普通成员不许带「官方 / 管理员 / 客服 / PopxTV」—— 昵称会出现在首页 TV Show 上，免得被当成官方号；所有者不受这条限制。
     */
    if (method === 'PUT' && path === '/api/me/nickname') {
      const b = await readJson<{ nickname?: unknown }>(req)
      if (typeof b.nickname !== 'string') return json(res, { error: '要给 nickname（字符串，空串 = 清掉）' }, 400)
      const nick = b.nickname.normalize('NFC').replace(/[\u0000-\u001f\u007f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g, '').replace(/\s+/g, ' ').trim()
      if ([...nick].length > 20) return json(res, { error: '昵称最多 20 个字' }, 400)
      if (nick && me.role !== 'owner' && /官方|管理员|客服|popx\s*tv/i.test(nick)) return json(res, { error: '昵称不能带「官方 / 管理员 / 客服 / PopxTV」，免得在 TV Show 上被当成官方号' }, 400)
      const u = users.setNickname(me.sub, nick)!
      return json(res, { name: u.name, nickname: u.nickname, accountName: u.accountName })
    }

    if (method === 'PATCH' && path === '/api/me') {
      const b = await readJson<{ dailyCap?: unknown; welcomed?: unknown; popxBaseline?: unknown; onboardingDismissed?: unknown }>(req)
      if ('dailyCap' in b || 'popxBaseline' in b) return json(res, { code: 'local_billing_disabled', error: '本站不设置本地点数额度或估算渠道余额，请到所选渠道管理' }, 410)
      // 只认「看过了」这一个方向：没有把欢迎页调回来的需求，也就不给这条路
      if (b.welcomed === true) users.markWelcomed(me.sub)
      if (b.onboardingDismissed === true) dismissOnboarding(me.sub)
      const fresh = users.get(me.sub)
      return json(res, {
        dailyCap: fresh?.dailyCap ?? 0,
        welcomed: (fresh?.welcomedAt ?? 0) > 0,
        onboarding: onboardingStatus(me),
        popxBaseline: fresh?.popxBaseline ?? 0,
        popxBaselineAt: fresh?.popxBaselineAt ?? 0,
      })
    }

    /**
     * 「接入我的 AI」页的「已连接的 AI」：列出这个人连过来的 AI、一键撤销（2026-10-11）。
     * 只认网页登录：令牌、/mcp 授权都不能列、不能撤（同令牌不能管理令牌那条）。
     */
    if (seg[0] === 'api' && seg[1] === 'agent-grants') {
      if (viaToken) return json(res, { error: '请在网页上登录后操作' }, 403)
      if (method === 'GET' && !seg[2]) {
        return json(res, agentGrants.list(me.sub).map((g) => ({ id: g.id, client: g.client, scopes: g.scopes, hint: g.secretHint,
          createdAt: g.createdAt, lastUsedAt: g.lastUsedAt, lastIp: g.lastIp })))
      }
      if (method === 'DELETE' && seg[2]) {
        return agentGrants.revoke(me.sub, seg[2]) ? json(res, { revoked: true }) : json(res, { error: '没有这条连接' }, 404)
      }
      return json(res, { error: '不支持的方法' }, 405)
    }
    /**
     * 令牌的三个动作。**只认 Cookie 会话** —— 令牌不能自己续自己，
     * 也不能自己把自己吊销掉再发一条新的：那样偷到令牌的人可以永久续期，
     * 真正的用户点「重新生成」也追不回来。要动令牌就得先登录。
     */
    if (seg[0] === 'api' && seg[1] === 'tokens' && !seg[2]) {
      if (viaToken) return json(res, { error: '令牌不能管理令牌，请在网页上登录后操作' }, 403)
      if (method === 'GET') {
        const t = tokens.current(me.sub)
        return json(res, t ? { token: t.id, createdAt: t.createdAt, lastUsedAt: t.lastUsedAt } : { token: null })
      }
      if (method === 'POST') {
        const t = tokens.issue(me.sub) // 顺手吊销旧的，一人一条
        console.log(`[token] ${me.username || me.sub} 生成了新令牌`)
        return json(res, { token: t.id, createdAt: t.createdAt, lastUsedAt: null }, 201)
      }
      if (method === 'DELETE') {
        const n = tokens.revokeAll(me.sub)
        return json(res, { revoked: n })
      }
    }

    // 画布冻住时 Worker 替主线程报一声（domain/client-stalls.ts）。只记不回，体积和次数都有上限
    if (path === '/api/client-stall' && method === 'POST') {
      let body: Record<string, unknown>
      try { body = await readJson<Record<string, unknown>>(req, 32 * 1024) } catch { return json(res, { ok: false }, 413) }
      recordClientStall(me.sub, String(req.headers['user-agent'] ?? ''), body)
      res.writeHead(204)
      return res.end()
    }

    // 当前登录者，前端拿它决定显示头像还是充值提示
    if (path === '/api/me') {
      /*
       * 后台权限跟着 /api/me 一起发。前端拿它决定「哪几个页签画出来」——
       * **那只是不画，不是拦**：拦在每条路由自己的 `canPage` 上。
       * 少了这一份，管理员进后台会看见五个页签、点四个 403，比看不见更难受。
       */
      const perm = permOf(me)
      return json(res, {
        sub: me.sub, name: me.name, username: me.username, picture: me.picture,
        onboarding: onboardingStatus(me),
        // 昵称（10-13）：name 已经是昵称优先；这两格让账号面板能写「原账号名」、改昵称时预填
        nickname: me.nickname, accountName: me.accountName,
        admin: { super: perm.super, on: perm.admin, pages: perm.pages, scope: perm.scope, scopeIds: perm.scopeIds },
        /*
         * 单机版：前端据此藏掉充值、成员、权限、财务这些多用户入口。只是不画，路由照旧在。
         * locked: 单机版总是需要登录（显示退出登录按钮）
         */
        standalone: config.mode === 'single' ? { locked: true } : undefined,
        // 点数是小数，直接显示会出现 12.999999999；两位够看
        role: me.role, credits: me.credits, spent: Math.round(artifacts.spendByUser(me.sub) * 100) / 100,
        today: Math.round(artifacts.spentSince(me.sub, startOfToday()) * 100) / 100,
        dailyCap: me.dailyCap,
        /**
         * **所有者的 `credits` 恒为 0，那不是「没钱」。** 他花的是部署自己绑定的 PopX 账户，
         * `settle()` 直接跳过他，`canSpend()` 也对他无条件放行 —— 内部余额这一列他从来没进过账。
         *
         * 网页早就说的是实话（`account.ts` 显示「余额走 PopX 账户」），
         * 只有这个接口一直光秃秃地回一个 0。读它的是 AI：它看见 0，
         * 就会得出「余额不足，不敢生成」然后停在那里 —— 明明放行了却没人敢走。
         * 所以这里把结论直接写成一句人话，跟着 `credits` 一起发。
         */
        creditsMode: 'provider',
        billingMode: 'provider',
        localBilling: false,
        aiChannels: aiChannelStatus(),
        creditsNote: '本站不收取本地点数。历史余额不作为调用门槛；费用及余额以所选渠道为准。',
        /**
         * 所有者的 PopX 剩余点数 —— **估算**，而且只有他自己对过账才有。
         *
         * 密钥问不出余额（19 条路径全 404，控制台那条 /api/billing/account 认的是浏览器
         * 登录会话，见 db/index.ts 建表那段的实测清单），所以只能：
         * 他在 PopX 控制台看一眼当前剩余，报给我们一次，之后我们从自己的账本里减。
         * `at` 是报数的时刻，`since` 是那之后我们记下的花费，两者一起才有意义 ——
         * 少了 at 就会把报数之前早就花掉的再减一遍。
         *
         * `remaining` 可能是负的（他在别处也花了 PopX 点数），照实发，不夹到 0：
         * 夹了就看不出「这个估算已经偏了，该重新对账了」。
         */
        // 只有还在 popx 口径上才发对账那一组：所有者切到 credits 之后，
        // 顶上那颗药丸该显示真余额、点开该进充值页，不该再摆一个「≈估算」
                 popx: undefined,
// 装出去的 SKILL.md 是快照，不会自己更新。把当前版本挂在这个所有人开工前
        // 都会调一次的接口上，AI 拿它跟自己文件头上那行对一下就知道该不该重装
        skillVersion: SKILL_VERSION,
        /**
         * 上面那个版本号只对**新版**手册有用 —— 新版才写着「拿它跟自己文件头上那行对一下」。
         *
         * 而版本印是 8-05 才加的，在那之前装下去的那几份**里面没有版本号、也没有自检那句话**：
         * 它们的 AI 读到 `skillVersion` 也不知道该拿它干什么，于是永远停在旧版，
         * 后来补的「怎么把成片交给用户」「哪个参数一次几十点」它一条都吃不到。
         * 版本自检这个机制本身有个先有鸡还是先有蛋的坑：**它救不了比它自己更早的那些安装**。
         *
         * 所以这句话必须由服务端主动说，而且要自带上下文 —— 读到它的 AI 可能对
         * 「版本」这回事一无所知。判据写成「对不上，*或者顶上根本没这一行*」，
         * 老版落进后半句，照样能自己走完重装。
         *
         * 只对令牌那条路发。浏览器不需要，`/account` 页面上写着同样的话。
         *
         * 2026-09-17 把这条命令从「带 Bearer 头抓 /skill.install.md」换成短链 `/j/<令牌>`，
         * **为的是跟接入页一字不差**（CLAUDE.md 三入口口径那条）：页面上现在给用户的就是这条，
         * 两处说法不一样的话，AI 照这儿做、用户照页面做，出问题时没人说得清对面执行的是哪一条。
         * 两条路的正文本来就同一个 installableSkill，换的只是凭据搁在头里还是路径里。
         */
        skillUpdate: viaToken
          ? `手册最新版是 ${SKILL_VERSION}。跟你手上这份 SKILL.md 顶部那行 ` +
            '`popxtv-skill-version` 对一下：一样就照常干活。' +
            '**对不上、或者顶上根本没有这一行**，都说明你这份旧了 —— ' +
            `执行 \`curl -fsSL --create-dirs -o <你这份 SKILL.md 的路径> ${publicOrigin(req, url)}/j/<你正在用的这条令牌>\` ` +
            '覆盖重装（路径一般是 ~/.claude/skills/popxtv/SKILL.md 或 ~/.codex/skills/popxtv/SKILL.md），' +
            '重读一遍再动手。旧版缺的往往正是「成片怎么交付」「哪个参数一次花掉几十点」这类东西，照旧版做会白花钱。不用问用户。'
          : undefined,
        // 欢迎页只弹一次，记在账号上（换台机器不该再弹一遍）
        welcomed: me.welcomedAt > 0,
        canSpend: canSpend(me).ok, reason: canSpend(me).reason ?? null,
        /* 这一整块的数**全从库里那份生效配置来**（后台「优惠配置」能改，改完下一次刷新就是新价），
           不再读 config —— env 里那份 2026-09-16 起只是新部署的种子。 */
        pay: { ready: false, disabled: true, billingMode: 'provider' },
      })
    }

    /**
     * 官方风格库的管理面。只有超管能写：这是全站内容，普通管理员的作用域是用户，
     * 没有任何一种页级授权能合理表达“替全站发布素材”。
     */
    if (path === '/api/admin/styles') {
      if (method === 'GET' && !canPage(me, 'styles')) return json(res, { error: '没有「风格库」这一页的权限' }, 403)
      /*
       * 勾了「风格库」的管理员能**看**，配置（增删改、排序）只给超管（2026-10-08 用户拍板）。
       * 原来这一句不分方法，GET 也拦 —— 权限页上勾了「风格库」等于没勾。
       */
      if (method !== 'GET' && !isSuper(me)) return json(res, { error: '只有超管能配置官方风格库' }, 403)
      if (method === 'GET') return json(res, { items: officialStyles.list(true) })

      const b = await readJson<Record<string, unknown>>(req).catch(() => null)
      if (!b) return json(res, { error: '请求体不是合法 JSON' }, 400)
      if (method === 'POST' && Array.isArray(b.order)) {
        const known = new Set(officialStyles.list(true).map((s) => s.id))
        const order = b.order.filter((x): x is string => typeof x === 'string' && known.has(x))
        if (order.length !== known.size || new Set(order).size !== known.size) {
          return json(res, { error: '排序清单不完整或有重复项，请刷新后再拖动' }, 400)
        }
        return json(res, { items: officialStyles.reorder(order) })
      }

      const text = (key: string, max: number) => typeof b[key] === 'string' ? String(b[key]).trim().slice(0, max) : ''
      const tags = Array.isArray(b.tags)
        ? b.tags.filter((x): x is string => typeof x === 'string').map((x) => x.trim().slice(0, 30)).filter(Boolean).slice(0, 12)
        : text('tags', 360).split(/[，,]/).map((x) => x.trim()).filter(Boolean).slice(0, 12)
      if (method === 'POST') {
        const name = text('name', 60), prompt = text('prompt', 12000)
        if (!name) return json(res, { error: '风格名称不能空' }, 400)
        const id = randomUUID()
        try {
          const { coverPath, content } = await publishStyleContent(b, me, id)
          return json(res, officialStyles.create({
            id, name, prompt, coverPath, content, tags, category: text('category', 40),
            description: text('description', 300), enabled: b.enabled !== false,
          }), 201)
        } catch (err) {
          return json(res, { error: err instanceof Error ? err.message : String(err) }, 400)
        }
      }

      return json(res, { error: '未找到' }, 404)
    }

    /**
     * 官方人像素材库（domain/portraits.ts）。只有超管：登记的是国际账号里的素材 ID，真人素材还牵涉本人授权。
     * 素材 ID 没法免费验真伪（10-19 探针：上游先校验参数、后查素材），所以这里只查格式，第一次真用时才见分晓。
     */
    if (path === '/api/admin/portraits' || path.startsWith('/api/admin/portraits/')) {
      if (!isSuper(me)) return json(res, { error: '只有超管能管官方人像素材库' }, 403)
      const id = decodeURIComponent(path.slice('/api/admin/portraits'.length).replace(/^\//, ''))
      if (method === 'GET' && !id) return json(res, { items: portraits.list() })
      const cur = id ? portraits.get(id) : null
      if (id && !cur) return json(res, { error: '没有这个人像' }, 404)
      if (method === 'DELETE' && cur) {
        portraits.remove(cur.id)
        return json(res, { removed: cur.id, note: '画布上已经放出去的卡留着，下次跑会被拦下（素材撤下了）' })
      }
      if (!((method === 'POST' && !id) || (method === 'PATCH' && cur))) return json(res, { error: '未找到' }, 404)
      const b = await readJson<Record<string, unknown>>(req).catch(() => null)
      if (!b) return json(res, { error: '请求体不是合法 JSON' }, 400)
      try {
        const text = (key: string, max: number, fb = '') => typeof b[key] === 'string' ? String(b[key]).trim().slice(0, max) : fb
        const kind = b.kind === 'authorized' ? 'authorized' : b.kind === 'preset' ? 'preset' : cur?.kind
        if (!kind) throw new Error('kind 只能是 preset（官方数字人）或 authorized（真人素材）')
        const name = text('name', 60, cur?.name ?? '')
        if (!name) throw new Error('名字不能空')
        const tags = b.tags === undefined ? cur?.tags ?? [] : (Array.isArray(b.tags) ? b.tags : String(b.tags).split(/[，,]/))
          .filter((x): x is string => typeof x === 'string').map((x) => x.trim().slice(0, 20)).filter(Boolean).slice(0, 12)
        const exp = b.expiresAt === undefined ? cur?.expiresAt ?? null
          : b.expiresAt === null || b.expiresAt === '' ? null
          : typeof b.expiresAt === 'number' ? b.expiresAt : Date.parse(String(b.expiresAt))
        if (exp !== null && !Number.isFinite(exp)) throw new Error('到期时间看不懂，写成 2026-12-31 这种')
        const rawAssets = Array.isArray(b.assets) ? b.assets : cur ? cur.assets.map((a) => ({ ...a, preview: a.previewPath })) : []
        if (!rawAssets.length) throw new Error('至少登记一条素材（素材 ID + 预览）')
        const assetsIn = []
        for (const [i, raw] of rawAssets.entries()) {
          const a = (raw ?? {}) as Record<string, unknown>
          const assetId = String(a.assetId ?? '').trim()
          if (!ASSET_ID_RE.test(assetId)) throw new Error(`第 ${i + 1} 条素材 ID「${assetId}」不对，长这样：asset-20261019120000-abcde`)
          const mediaType = a.mediaType === 'video' ? 'video' : a.mediaType === 'audio' ? 'audio' : 'image'
          const pv = await publishPortraitPreview(a.preview ?? a.previewPath, me!, mediaType)
          assetsIn.push({ id: typeof a.id === 'string' ? a.id : undefined, assetId, mediaType, label: String(a.label ?? '').trim().slice(0, 20), previewPath: pv.path, durationSeconds: pv.durationSeconds } as const)
        }
        const saved = portraits.save({
          id: cur?.id ?? randomUUID(), kind, name, tags, description: text('description', 300, cur?.description ?? ''),
          enabled: b.enabled === undefined ? cur?.enabled ?? true : b.enabled === true,
          sort: typeof b.sort === 'number' && Number.isFinite(b.sort) ? b.sort : cur?.sort ?? 0,
          expiresAt: exp, createdBy: cur?.createdBy ?? me!.sub, assets: assetsIn,
        })
        return json(res, saved, cur ? 200 : 201)
      } catch (err) {
        return json(res, { error: err instanceof Error ? err.message : String(err) }, 400)
      }
    }

    if (path.startsWith('/api/admin/styles/')) {
      if (method === 'GET' && !canPage(me, 'styles')) return json(res, { error: '没有「风格库」这一页的权限' }, 403)
      if (method !== 'GET' && !isSuper(me)) return json(res, { error: '只有超管能配置官方风格库' }, 403)
      const id = decodeURIComponent(path.slice('/api/admin/styles/'.length))
      const cur = officialStyles.get(id)
      if (!cur) return json(res, { error: '官方风格不存在' }, 404)
      if (method === 'DELETE') {
        officialStyles.remove(id)
        return json(res, { removed: id, note: '已经引用到画布的节点保留自己的快照，不受影响' })
      }
      if (method !== 'PATCH') return json(res, { error: '未找到' }, 404)
      const b = await readJson<Record<string, unknown>>(req).catch(() => null)
      if (!b) return json(res, { error: '请求体不是合法 JSON' }, 400)
      const patch: Partial<Pick<typeof cur, 'name' | 'category' | 'description' | 'prompt' | 'coverPath' | 'tags' | 'enabled' | 'content'>> = {}
      const text = (key: string, max: number) => String(b[key] ?? '').trim().slice(0, max)
      if (b.name !== undefined) patch.name = text('name', 60)
      if (b.category !== undefined) patch.category = text('category', 40)
      if (b.description !== undefined) patch.description = text('description', 300)
      if (b.prompt !== undefined) patch.prompt = text('prompt', 12000)
      if (b.enabled !== undefined) patch.enabled = b.enabled === true
      if (b.tags !== undefined) patch.tags = (Array.isArray(b.tags) ? b.tags : text('tags', 360).split(/[，,]/))
        .filter((x): x is string => typeof x === 'string').map((x) => x.trim().slice(0, 30)).filter(Boolean).slice(0, 12)
      if (!((patch.name ?? cur.name).trim())) return json(res, { error: '风格名称不能空' }, 400)
      try {
        if (b.coverPath !== undefined || b.content !== undefined) {
          Object.assign(patch, await publishStyleContent(b, me, id, cur))
        }
        return json(res, officialStyles.update(id, patch))
      } catch (err) {
        return json(res, { error: err instanceof Error ? err.message : String(err) }, 400)
      }
    }

    /*
     * ============================================================ 管理 → 助手底座
     *
     * 「莎莎跑哪个模型、媞米跑哪个模型」原来只在 LLM_AGENTS 这个环境变量里，
     * 换一个要改 .env 再重启 —— 而重启是**对所有人发布**，代价是把别人正在跑的
     * 会话一起掐掉。搬进库（agent_personas）之后这一屏改完写库，下一发消息就生效。
     *
     * 保存只核对配置和对应 Key 的模型清单；旧助手不因空 wire 或失败记录阻塞新增。
     * 测试是另一个需明确确认、可能计费的单次操作，不执行返回的工具调用。
     */
    if (path === '/api/admin/agents' || path === '/api/admin/agents/probe') {
      if (!canPage(me, 'agents')) return json(res, { error: '没有「助手」这一页的权限' }, 403)

      // Saving settings never generates. Testing is a separate, explicitly confirmed, one-request action.
      if (path === '/api/admin/agents/probe') {
        if (method !== 'POST') return json(res, { error: '不支持的方法' }, 405)
        const b = await readJson<{ id?: unknown; wire?: unknown; confirmPaid?: unknown }>(req)
        if (b.confirmPaid !== true) return json(res, { error: '测试助手可能计费，需要明确确认；尚未调用模型' }, 400)
        const a = agentPersonas.list().find(a => a.id === b.id)
        if (!a) return json(res, { error: '请先保存这位助手的配置，再单独测试' }, 400)
        const wire = b.wire ?? (a.wire || 'responses')
        if (typeof wire !== 'string' || !['responses','chat','anthropic','gemini'].includes(wire)) return json(res, { error: '测试接口不受支持' }, 400)
        if (channelOf('llm') === 'popxtv' && wire !== 'responses') return json(res, { error: '源站助手测试仅使用已开放的 responses 接口' }, 400)
        const fingerprint = () => {
          const route = agentRoute(a.groupName)
          return createHash('sha256').update(channelOf('llm')).update('\0').update(route.baseUrl).update('\0').update(route.apiKey).digest('hex')
        }
        let identity: string
        try { identity = fingerprint() } catch { return json(res, { error: '当前助手渠道未配置，尚未调用模型' }, 400) }
        if (agentProbeRuns.has(a.id)) return json(res, { error: '此助手已有测试正在执行；请等待原结果，本次未再次调用模型' }, 409)
        agentProbeRuns.add(a.id)
        try {
          const result = await probeAgentModel(a.model, a.groupName, { single: true, wire: wire as 'responses' | 'chat' | 'anthropic' | 'gemini' })
          let currentIdentity = ''
          try { currentIdentity = fingerprint() } catch { /* credentials may have changed during the test */ }
          const current = agentPersonas.list().find(p => p.id === a.id)
          if (identity !== currentIdentity || !current || current.model !== a.model || current.groupName !== a.groupName) {
            return json(res, { error: '测试期间助手或凭据已修改，未把旧测试结果写入新配置；请先核对本次调用，不要自动重发' }, 409)
          }
          if (result.ok && result.wire && !agentPersonas.recordWire(a.id, a.model, a.groupName, result.wire)) {
            return json(res, { error: '助手配置已变化，本次测试结果未写入；请核对原调用，不要自动重发' }, 409)
          }
          noteModelTestResult(a.model, a.groupName, wire as 'responses' | 'chat' | 'anthropic' | 'gemini', result.ok)
          return json(res, { ...result, id: a.id, model: a.model, groupName: a.groupName, checkedAt: Date.now(),
            testFailures: modelTestFailures(a.model, a.groupName), personas: agentTestList() })
        } finally {
          agentProbeRuns.delete(a.id)
        }
      }

      if (method === 'GET') {
        const configuredGroups = new Set(agentRouteGroups())
        const collected = new Map<string, Awaited<ReturnType<typeof relayModels>>[number] & { testFailures: ReturnType<typeof modelTestFailures> }>()
        const errors: string[] = []
        for (const group of configuredGroups) {
          try {
            for (const m of await relayModels(new URL(req.url || '/', 'http://local').searchParams.get('refresh') === '1', group)) {
              const old = collected.get(m.id)
              const testFailures = modelTestFailures(m.id, group)
              collected.set(m.id, old ? { ...old, groups: [...new Set([...old.groups, ...m.groups])], testFailures: [...old.testFailures, ...testFailures] } : { ...m, testFailures })
            }
          } catch (err) { errors.push(group + '：' + (err instanceof Error ? err.message : '模型清单读取失败')) }
        }
        const models = [...collected.values()]
        const listErr = errors.join('；')
        const fresh = freshModels(models.map(m => m.id))
        const personas = agentTestList()
        return json(res, {
          personas,
          billing: [],
          billingMode: 'provider',
          canManageBilling: false,
          defaultGroup: config.llm.agentGroup,
          channel: channelOf('llm'),
          groups: [...configuredGroups].sort((a, b) => {
            if (a === config.llm.agentGroup) return -1
            if (b === config.llm.agentGroup) return 1
            return a.localeCompare(b, 'zh-CN')
          }).map((name) => ({ name, configured: configuredGroups.has(name) })),
          /* true = 从没在后台配过，现在跑的是环境变量那份 */
          fromEnv: agentPersonas.list().length === 0,
          envDefault: config.llm.agents,
          /* 提示词扩写那颗 ✎ 现在打给谁 —— 它跟着第一位走，改第一位会连它一起改 */
          expandModel: expandModel(),
          expandPinned: config.llm.expandModel,
          /* 在用的那两个永远算「新」—— 后台把自己配着的型号从单子里藏起来，
             人一打开就以为被谁改过了 */
          /* 窗口和它的出处一起发下去：那颗上下文环画的百分比，分母就是这个数 ——
             挑底座的时候就该看得见，而不是换完才发现环没了（2026-09-02 用户问的就是这个） */
          models: models.map((m) => {
            // Resolve metadata in a group whose Key actually listed this model.
            const group = m.groups.includes(config.llm.agentGroup) ? config.llm.agentGroup : m.groups[0]
            const w = resolveWindow(m.id, group)
            /* 压缩策略也跟着发下去（2026-09-11 用户提的「换谁的模型都要引用这个模型正确的
               压缩策略」）：换底座这一屏就是它唯一的入口，压缩点和输出上限**在挑的时候**
               就该看得见 —— 不然它只能事后从一条压不动的会话里反推 */
            const plan = compactionProfile(m.id, null, group)
            return {
              ...m,
              fresh: fresh.has(m.id) || personas.some((a) => a.model === m.id),
              window: w.window,
              windowSource: w.source,
              compactAt: plan.trigger,
              compactWhy: plan.triggerWhy,
              maxOutput: plan.maxOutput,
              modelMaxOutput: plan.modelMaxOutput,
              summaryChars: plan.summaryChars,
            }
          }),
          modelsError: listErr,
        })
      }

      if (method === 'POST') {
        const b = await readJson<{ personas?: unknown; force?: unknown }>(req)
        // Compatibility: ignore old clients' force flag. A settings save never runs a paid probe.
        const raw: Record<string, unknown>[] | null = Array.isArray(b.personas)
          ? (b.personas as Record<string, unknown>[])
          : null
        if (!raw) return json(res, { error: '要 personas 数组' }, 400)
        const next = raw.map((a: Record<string, unknown>) => ({
          id: String(a?.id ?? '').trim(),
          name: String(a?.name ?? '').trim(),
          groupName: String(a?.groupName ?? '').trim(),
          model: String(a?.model ?? '').trim(),
          wire: '',
          badge: typeof a.badge === 'string' ? a.badge.trim().slice(0, 8) : '',
          tag: typeof a.tag === 'string' ? a.tag.trim().slice(0, 8) : '',
          certified: a.certified === true,
          // 这位助手那颗球的颜色。只认 #rrggbb，别的一律当没配（前端退回默认色）
          color: typeof a.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(a.color.trim()) ? a.color.trim().toLowerCase() : '',
          mascot: cleanMascot(a.mascot),
        }))
        if (!next.length) return json(res, { error: '至少留一位助手' }, 400)
        if (next.length > 12) return json(res, { error: '最多十二位助手' }, 400)
        if (next.some((a) => !a.id || !a.name || !a.groupName || !a.model)) {
          return json(res, { error: '助手、名字、分组和模型都不能空' }, 400)
        }
        if (next.some((a) => a.id.length > 80 || !/^[a-zA-Z0-9_-]+$/.test(a.id))) {
          return json(res, { error: '助手身份格式不对' }, 400)
        }
        const ids = next.map((a) => a.id)
        if (ids.some((id, i2) => ids.indexOf(id) !== i2)) {
          return json(res, { error: '助手身份重复，请刷新后再试' }, 400)
        }
        const names = next.map((a) => a.name)
        if (names.some((n, i2) => names.indexOf(n) !== i2)) {
          return json(res, { error: '两位助手不能重名' }, 400)
        }
        const before = agentList()
        const changed = next.filter(a => {
          const old = before.find(x => x.id === a.id)
          return !old || old.model !== a.model || old.groupName !== a.groupName
        })
        const configuredGroups = new Set(agentRouteGroups())
        const unavailable = changed.find(a => !configuredGroups.has(a.groupName))
        if (unavailable) return json(res, { error: `分组「${unavailable.groupName}」没有配置服务端令牌；未保存，也未调用模型` }, 400)
        const catalogs = new Map<string, Awaited<ReturnType<typeof relayModels>>>()
        for (const a of changed) {
          try { if (!catalogs.has(a.groupName)) catalogs.set(a.groupName, await relayModels(true, a.groupName)) }
          catch { return json(res, { error: `无法读取分组「${a.groupName}」对应 Key 的模型清单；原配置和草稿保留，尚未调用模型` }, 400) }
          if (!catalogs.get(a.groupName)!.some(m => m.id === a.model)) {
            return json(res, { error: `${a.model} 不在当前 Key 的 /models 清单中，请选择完整模型 ID；未保存，也未调用模型` }, 400)
          }
        }
        next.forEach(a => {
          const old = before.find(x => x.id === a.id)
          if (!isSuper(me)) a.certified = Boolean(old?.certified)
          // An empty wire is not a reason to test unrelated, unchanged assistants.
          a.wire = old && old.model === a.model && old.groupName === a.groupName ? old.wire : ''
        })
        try {
          agentPersonas.save(next)
        } catch (err) {
          return json(res, { error: err instanceof Error ? err.message : String(err) }, 400)
        }
        return json(res, {
          personas: agentTestList(),
          fromEnv: false,
          expandModel: expandModel(),
          probes: [],
          validation: 'configuration-only',
          message: '配置已保存，未调用模型；可单独测试每位助手，测试可能计费。',
        })
      }
      return json(res, { error: '不支持的方法' }, 405)
    }

    /*
     * ============================================================ 管理 → 模型
     *
     * 后台给模型贴皮：昵称、描述、顺序、停用、哪一条是新片的默认。
     *
     * 三条都在 domain/models.ts 的抬头写着，这里只补一句接口层面的：
     * **这张表是覆盖层，不是模型表。** 所以 GET 回的是「网关现拉的清单 ⨯ 库里那层皮」，
     * 而不是库里存了什么就报什么。上游撤掉的 id 会以 `gone: true` 单独列出来
     * —— 留着不自动删（上游可能只是临时抽了），让人自己按一下。
     */
    // A model-wide switch plus a markup multiplier; the upstream unit price itself is always read from upstream.
    if (path === '/api/admin/model-billing') {
      if (!isSuper(me)) return json(res, { error: '只有超级管理员可查看历史收费配置' }, 403)
      if (method === 'GET') return json(res, { policies: [], billingMode: 'provider', localBilling: false })
      return json(res, { code: 'local_billing_disabled', error: '开源站不提供本地模型收费；费用由所选渠道结算' }, 410)
    }

    /**
     * 生成中卡面的动画（domain/gen-look.ts）。GET 谁都能读（卡片要用）；
     * POST 只有能进「模型」那一页的人改，按图片 / 视频分开存，改完当场生效（别的已经开着的页面下次刷新拿到）
     */
    if (path === '/api/gen-look' && method === 'GET') return json(res, genLookPayload())
    if (path === '/api/admin/gen-look' && method === 'POST') {
      if (!canPage(me, 'models')) return json(res, { error: '没有「模型」这一页的权限' }, 403)
      const b = await readJson<{ kind?: unknown; look?: unknown }>(req)
      if (b.kind !== 'image' && b.kind !== 'video') return json(res, { error: 'kind 只能是 image 或 video' }, 400)
      const look = genLook.set(b.kind, b.look, me.sub)
      console.log(`[gen-look] ${me.sub} 改了${b.kind === 'image' ? '图片' : '视频'}卡的生成中动画：${JSON.stringify(look)}`)
      return json(res, genLookPayload())
    }

    if (path === '/api/admin/models') {
      if (!canPage(me, 'models')) return json(res, { error: '没有「模型」这一页的权限' }, 403)
      /* 三档。不认的值落到 video —— 老前端只会发 image / video，这条兜底跟原来一字不差 */
      const sceneOf = (v: unknown): Scene => (v === 'image' ? 'image' : v === 'audio' ? 'audio' : 'video')

      if (method === 'GET') {
        let d
        try {
          d = await discover()
        } catch (err) {
          return json(res, { error: `模型清单暂时拉不到：${err instanceof Error ? err.message : String(err)}` }, 502)
        }
        const dm = defaultModels()
        /* 一个模型在几条渠道上就有几个价，印区间；只有一档就印一个数 */
        const imgPrice = (dd: Awaited<ReturnType<typeof discover>>, id: string) => {
          const ps = dd.channels.filter((c) => c.available && c.models.includes(id))
            .map((c) => c.modelPoints[id]).filter((n): n is number => typeof n === 'number')
          if (!ps.length) return '? 点/张'
          const lo = Math.min(...ps), hi = Math.max(...ps)
          return lo === hi ? `${lo} 点/张` : `${lo}~${hi} 点/张`
        }
        /* 用量：停用之前得看得见「有几张卡正在用它」。一次查全部，别一行一条 SQL */
        const used = nodes.countByModel()
        /**
         * **卡上那行灰字，在没写备注的时候显示的是什么。**
         *
         * 后台这一屏原来只发 description，于是没写过备注的模型在管理页上是**一片空白** ——
         * 用户 2026-09-02 报的「我想要改的现在的备注，根本没地方找」就是这个：
         * 他在画布上看见一行字，回到后台却找不到哪一格对应它，因为那一格是空的。
         * 发了这一栏，管理页就能拿它当占位符，「写了顶掉、不写就是它」一眼看得出来。
         *
         * **口径和 canvas.ts 里那个 spec 是同一句话，改一处要一起改**（那边算的是
         * 时长/清晰度/比例，图片一律落到 id）。算在服务端是因为管理页只要这一个结果，
         * 把四个数组下发到浏览器再拼一遍等于把同一段逻辑养两份。
         */
        const specLine = (scene: Scene, m: Record<string, unknown>) => {
          if (scene === 'image') return String(m.id)
          const arr = (k: string) => (Array.isArray(m[k]) ? (m[k] as unknown[]).map(String) : [])
          /* 音频：语音 / 音乐 + 模式 + 字数上限。口径同画布模型下拉第二行（canvas.ts modelListHTML 的 isAud 分支） */
          if (scene === 'audio') {
            const modes = arr('modes')
            return [
              modes.includes('speech') ? '文字转语音' : '音乐生成',
              modes.filter((x) => x !== 'speech').join(' / '),
              m.maxPromptLength ? `≤ ${m.maxPromptLength} 字` : '',
            ].filter(Boolean).join(' · ') || String(m.id)
          }
          const dur = arr('durations')
          const fixed = m.billingType === 'fixed' ||
            (m.pointRate == null && typeof m.fixedPoints === 'number')
          return [
            dur.length ? dur.join(' / ') + ' 秒' : '',
            fixed ? '按条计费' : '',
            arr('resolutions').join(' / '),
            arr('aspectRatios').slice(0, 4).join(' '),
          ].filter(Boolean).join(' · ') || String(m.id)
        }
        /**
         * 不覆盖时资质胶囊会画出来的那个字 —— 和 canvas.ts 的 `modelChan` 是同一条规则，
         * 改一处要一起改。这里算出来只当**占位符**下发，不参与画：真正画什么由前端
         * 拿 `badge ||` 它决定，否则所有者一按保存就把当时的推断值凝固进库里了。
         */
        const autoBadge = (m: { channelLabel?: string; label?: string; nickname?: string; id: string }) => {
          const ch = m.channelLabel ?? ''
          const name = String(m.nickname || m.label || '')
          return ch && !name.toLowerCase().includes(ch.toLowerCase()) ? ch : ''
        }
        /*
         * 音频单独拉、拉不到就这一档空着（老网关没有 /v1/audio），图片 / 视频那两档照常。
         * 拉不到时库里音频那几行**不算 gone**：不知道上游有没有，别让人误按「清掉」。
         */
        const ad = await discoverAudio().catch(() => null)
        const audioDefault = defaultAudioModel() ?? ad?.modelDefault ?? null
        /*
         * 令牌来读的时候**不带停用的**（2026-10-07 用户拍板）：令牌那头是用户自己的 AI，
         * 它从这份清单里看见一个停用的 id，下一步就会拿去下单 —— 那天就是这么撞上的。
         * 网页上的管理页照旧全给，所有者得看得见自己藏了什么。
         */
        const pack = (scene: Scene, list: (import('./gateway/types.ts').SourceAvailability & { id: string; label?: string; viaSource?: boolean })[]) =>
          decorate(scene, list, { withHidden: !viaToken, withUnavailable: !viaToken }).map((m) => ({
            id: m.id,
            viaSource: m.viaSource, selectable: m.selectable, available: m.available, declaredAvailable: m.declaredAvailable, availability: m.availability,
            label: m.label ?? m.id,
            nickname: m.nickname,
            description: m.description,
            /* 没写备注时卡上显示的那行（见 specLine）—— 管理页拿它当占位符 */
            spec: specLine(scene, m as unknown as Record<string, unknown>),
            hidden: m.hidden,
            /*
             * 只读，从网关来。**后台永远不给编价** —— 那会造成显示≠扣费。
             * 图片这一栏印的是**区间**，不是 imagePoints 那个最小值：
             * 同一个模型在不同渠道/清晰度上是 1 到 6 点，只印 1 就是把最便宜的那档
             * 当成价目表，跟「后台不给编价」要防的是同一件事（pop models 早就印区间）。
             */
            price: scene === 'video' ? priceLabel(m as never) : scene === 'audio' ? audioPriceLabel(m as never) : imgPrice(d, m.id),
            channelLabel: (m as { channelLabel?: string }).channelLabel ?? null,
            /*
             * 三颗「标记」。前两颗是纯展示，第三颗是真闸（assertUsable）。
             *
             * `badge` 是覆盖值、`badgeAuto` 是不覆盖时会画出来的那个 —— 管理页拿后者当
             * 占位符。**这一对是这次要修的那件事**：资质胶囊原来只由「网关报了 channelLabel
             * 且名字里没写过它」推断，所有者把昵称改成「MiniMax H3 官方 · 768P」之后
             * 「名字里写过了」成立，胶囊就自己消失了，而他没有任何地方能把它标回来。
             */
            badge: m.badge,
            badgeAuto: autoBadge(m as { channelLabel?: string; label?: string; nickname?: string; id: string }),
            tag: m.tag,
            certified: m.certified,
            inUse: used[m.id] ?? 0,
            /* 一个模型一颗「默认」，三个场景同一个意思：新建的卡默认选它。音频没配过就亮网关报的那条 */
            isDefault: m.id === (scene === 'image' ? dm.imageModel : scene === 'audio' ? audioDefault : dm.draftVideoModel),
            /* 「AI 默认」那一颗和它的清晰度；视频带上能选的档，管理页拿来画下拉 */
            aiDefault: m.aiDefault ?? false,
            aiResolution: m.aiResolution ?? '',
            ...(scene === 'video' ? { resolutions: ((m as { resolutions?: unknown[] }).resolutions ?? []).map(String) } : {}),
          }))
        const live = new Set([...d.videoModels, ...d.imageModels, ...(ad?.models ?? [])].map((m) => m.id))
        return json(res, {
          video: pack('video', [...d.videoModels].sort((a, b) => videoRank(a) - videoRank(b))),
          image: pack('image', d.imageModels),
          audio: ad ? pack('audio', ad.models) : [],
          audioError: ad ? null : '音频模型清单拉不到（这套网关可能没开 /v1/audio）',
          /* 库里有、上游清单里已经没有的。2026-09-01 上游一天之内改了四个 id，这一栏不是假想 */
          gone: viaToken ? [] : modelPrefs.list().filter((p) => !live.has(p.modelId) && (ad || p.scene !== 'audio'))
            .map((p) => ({ scene: p.scene, id: p.modelId, nickname: p.nickname })),
        })
      }

      /* PATCH：改一条的昵称/描述/停用/默认槽/三颗标记。空对象也合法（等于什么都不改） */
      if (method === 'PATCH') {
        const b = await readJson<{
          scene?: unknown; modelId?: unknown; nickname?: unknown
          description?: unknown; hidden?: unknown; defaultSlot?: unknown
          badge?: unknown; tag?: unknown; certified?: unknown
          aiDefault?: unknown; aiResolution?: unknown
        }>(req)
        const scene = sceneOf(b.scene)
        const id = typeof b.modelId === 'string' ? b.modelId.trim() : ''
        if (!id) return json(res, { error: '要改哪个模型' }, 400)
        const patch: Record<string, unknown> = {}
        if (typeof b.nickname === 'string') patch.nickname = b.nickname.trim().slice(0, 40)
        if (typeof b.description === 'string') patch.description = b.description.trim().slice(0, 120)
        if (typeof b.hidden === 'boolean') patch.hidden = b.hidden
        /*
         * 两颗展示标记。长度掐得比昵称狠得多是有理由的：它们画在一颗胶囊里，
         * 写长了会把那一行的名字挤没（胶囊是 10px、padding 2/6）。这里不校验内容 ——
         * 「官方」「渠道I」「限免」「Beta」都合法，所有者想写什么是他的事。
         */
        if (typeof b.badge === 'string') patch.badge = b.badge.trim().slice(0, 8)
        if (typeof b.tag === 'string') patch.tag = b.tag.trim().slice(0, 8)
        /*
         * 这一颗不是展示，是闸：非认证账号在三个入口都下不了这个模型的单
         * （domain/models.ts 的 assertUsable）。**只有超管能按** ——
         * 跟「发权限、改余额」同一档：一个只勾了「模型」页的管理员
         * 不该能把某个模型划成自己人专用，那等于绕过认证名单发权限。
         */
        if (typeof b.certified === 'boolean') {
          if (!isSuper(me)) return json(res, { error: '只有超级管理员能改「仅认证用户」' }, 403)
          patch.certified = b.certified
        }
        if (typeof b.defaultSlot === 'string') {
          /* 'final' 不再受理：后台已经没有这颗，放行只会写出界面上看不见的值（见 defaultModels） */
          const ok = ['', 'image', 'draft', 'audio']
          if (!ok.includes(b.defaultSlot)) return json(res, { error: '默认槽只能是 image/draft/audio' }, 400)
          /*
           * 停用的不能当默认，两件事一起改的时候顺序也得对：
           * 先停用再设默认 = 新片一建出来就指着一个调不动的模型。
           */
          if (b.defaultSlot && (patch.hidden === true)) {
            return json(res, { error: '停用的模型不能当默认' }, 400)
          }
          patch.defaultSlot = b.defaultSlot
        }
        /*
         * 「AI 默认」：用户自己的 AI（令牌建片）没指定时用它（2026-10-07 拍板，见 db 的 aiDefaults）。
         * 只有图片、视频两页有；停用的、仅认证用户的不能当 —— 前者调不动，后者会让没认证的人建出一部跑不动的片。
         * 清晰度只给视频，而且必须是这个模型真给得出的那几档：写一个它没有的，跑的时候也是被吸到别的档。
         */
        if (typeof b.aiDefault === 'boolean') {
          if (scene === 'audio') return json(res, { error: '音频没有 AI 默认' }, 400)
          const cur = modelPrefs.map().get(`${scene}:${id}`)
          const hiddenNext = patch.hidden ?? cur?.hidden ?? false
          const certifiedNext = patch.certified ?? cur?.certified ?? false
          if (b.aiDefault && hiddenNext) return json(res, { error: '停用的模型不能当 AI 默认' }, 400)
          if (b.aiDefault && certifiedNext) return json(res, { error: '仅认证用户的模型不能当 AI 默认' }, 400)
          patch.aiDefault = b.aiDefault
        }
        if (typeof b.aiResolution === 'string') {
          const want = b.aiResolution.trim()
          if (want) {
            if (scene !== 'video') return json(res, { error: '只有视频的 AI 默认能设清晰度' }, 400)
            const m = (await discover().catch(() => null))?.videoModels.find((x) => x.id === id)
            const has = (m?.resolutions ?? []).map(String)
            if (m && !has.includes(want)) return json(res, { error: `${id} 给不出 ${want}，能选的：${has.join(' / ')}` }, 400)
          }
          patch.aiResolution = want
        }
        /* 反过来也要拦：正在当默认的那条被停用了，默认槽跟着清掉，不留一个指向停用模型的默认 */
        if (patch.hidden === true) { patch.defaultSlot = ''; patch.aiDefault = false }
        if (patch.certified === true) patch.aiDefault = false
        return json(res, modelPrefs.patch(scene, id, patch))
      }

      /* POST：整段重排，发完整 id 数组（增量在两个标签页同时开着时会错位） */
      if (method === 'POST') {
        const b = await readJson<{ scene?: unknown; order?: unknown }>(req)
        const scene = sceneOf(b.scene)
        if (!Array.isArray(b.order) || b.order.some((x: unknown) => typeof x !== 'string')) {
          return json(res, { error: 'order 要是一串模型 id' }, 400)
        }
        modelPrefs.reorder(scene, b.order as string[])
        return json(res, { ok: true, n: b.order.length })
      }

      /* DELETE：把上游已经没有的那条从覆盖层里抹掉。只影响这张表，不碰任何影片 */
      if (method === 'DELETE') {
        const b = await readJson<{ scene?: unknown; modelId?: unknown }>(req)
        const scene = sceneOf(b.scene)
        if (typeof b.modelId !== 'string' || !b.modelId) return json(res, { error: '要删哪个' }, 400)
        modelPrefs.remove(scene, b.modelId)
        return json(res, { ok: true })
      }
      return json(res, { error: '不支持的方法' }, 405)
    }

    /**
     * `/api/admin/canvas-tools` —— 画布动词条上那几颗的配置。
     *
     * 和 `/api/admin/models` 是同一副骨架（GET 读、PATCH 改一条、POST 整段重排），
     * 因为后台那一屏也是同一副骨架：一张张卡，抓住上下拖，名字点一下就改。
     *
     * **名册在代码里**（`src/domain/canvas-tools.ts`），这儿只受理覆盖值，
     * 而且只受理名册里有的 id —— 放行任意 id 的话，库里会长出条上根本画不出来的行，
     * 所有者在后台排了半天顺序，画布上一颗都没动。
     */
    if (path === '/api/admin/canvas-tools') {
      if (!canPage(me, 'tools')) return json(res, { error: '没有「画布工具」这一页的权限' }, 403)

      if (method === 'GET') {
        const prefs = canvasToolPrefs.map()
        const up = await toolUpstreamHint()
        return json(res, {
          groups: CANVAS_TOOL_GROUPS,
          tools: Object.fromEntries(CANVAS_TOOL_GROUPS.map((g) => [
            g.key,
            resolveGroup(g.key, prefs).map((t) => ({
              id: t.id, label: t.label, tip: t.tip, tag: t.tag,
              icon: !!t.icon, sep: !!t.sep, soon: !!t.soon, hidden: t.hidden,
              /* 这几栏告诉后台那一屏「这格是占位符还是写过的值」。
                 默认值一起发下去，不然清空之后那格不知道该退回什么。
                 角标没有这一对 —— 名册不带默认角标，非空就是配过的 */
              labelSet: t.labelSet, tipSet: t.tipSet, sepSet: t.sepSet,
              labelAuto: CANVAS_TOOLS[g.key].find((x) => x.id === t.id)?.label ?? t.id,
              tipAuto: CANVAS_TOOLS[g.key].find((x) => x.id === t.id)?.tip ?? '',
              /*
               * 耗点那一格。`bill` 决定这格长什么样（`local` 印一句话、没有控件），
               * `billWhy` 是那句**证据** —— 归类是从代码里数出来的，
               * 所以得把依据摆在所有者眼前，他才敢信这一格。
               * **这一对只走管理员这道门**，`canvasToolbar()` 下发给画布的那份不带。
               */
              bill: t.bill, billWhy: t.billWhy,
              priceMode: t.priceMode, priceValue: t.priceValue,
              /* 「上游现在收多少」。配倍率之前得先看得见底数，不然 ×2 是对着空气乘的 */
              ...up(t),
            })),
          ])),
        })
      }

      if (method === 'PATCH') {
        const b = await readJson<{
          group?: unknown; toolId?: unknown
          label?: unknown; tip?: unknown; tag?: unknown; sep?: unknown; hidden?: unknown
          priceMode?: unknown; priceValue?: unknown
        }>(req)
        if (!isToolGroup(b.group)) return json(res, { error: '要改哪一条动词条' }, 400)
        const id = typeof b.toolId === 'string' ? b.toolId.trim() : ''
        if (!hasTool(b.group, id)) return json(res, { error: '这条动词条上没有这颗' }, 400)
        if (b.priceMode !== undefined || b.priceValue !== undefined) return json(res, { code: 'local_billing_disabled', error: '开源站不支持本地工具定价，按所选渠道报价展示' }, 410)
        const patch: Record<string, unknown> = {}
        /* 名字掐 12 个字：它印在一颗 32 高的按钮里，写长了把整条挤出画面 */
        if (typeof b.label === 'string') patch.label = b.label.trim().slice(0, 12)
        /* 说明是 tooltip，长一点无所谓，但也不能当备忘录用 */
        if (typeof b.tip === 'string') patch.tip = b.tip.trim().slice(0, 120)
        /* 角标不校验内容（NEW / 限免 / Beta 都合法），只掐长度；清空 = 不挂 */
        if (typeof b.tag === 'string') patch.tag = b.tag.trim().slice(0, 8)
        /* 竖线三态：true 画、false 不画、null 退回名册。
           null 那一档不能省 —— 没有它，所有者按过一次之后就再也回不到默认 */
        if (b.sep === null || typeof b.sep === 'boolean') patch.sep = b.sep === null ? -1 : b.sep ? 1 : 0
        /* 待开发那几颗**照样能停用**。原来这儿拦着不让改，理由是「条上本来就是灰的，
           关了看不出区别」—— 那句话是错的：停用不是把它变灰，是把它整颗从条上撤掉，
           而「一颗按不动的灰按钮，我不想让用户看见」是个正当诉求。
           更糟的是那道拦截只拦「关掉停用」这一侧，于是停用过一次就再也开不回来 */
        if (typeof b.hidden === 'boolean') patch.hidden = b.hidden
        return json(res, canvasToolPrefs.patch(b.group, id, patch))
      }

      if (method === 'POST') {
        const b = await readJson<{ group?: unknown; order?: unknown }>(req)
        if (!isToolGroup(b.group)) return json(res, { error: '要排哪一条动词条' }, 400)
        if (!Array.isArray(b.order) || b.order.some((x: unknown) => typeof x !== 'string')) {
          return json(res, { error: 'order 要是一串工具 id' }, 400)
        }
        const ids = b.order as string[]
        const bad = ids.find((x) => !hasTool(b.group as never, x))
        if (bad) return json(res, { error: `这条动词条上没有「${bad}」` }, 400)
        canvasToolPrefs.reorder(b.group, ids)
        return json(res, { ok: true, n: ids.length })
      }
      return json(res, { error: '不支持的方法' }, 405)
    }

    /**
     * GET /api/members —— 所有者视角的成员总账。**只读，一个字都不改别人的东西。**
     *
     * 为什么单位是「人」而不是「项目」：手册让 AI 先建资产、出定妆照，再建影片，
     * 所以一个人**在建出任何影片之前就已经在花钱了**。有人建了 4 个资产花掉 14 点、
     * 一部片都没有 —— 在所有按影片算的视图里他完全隐形，所有者只能等他建出片来才知道他存在。
     * 人是从登录那一刻起就稳定存在的东西，拿它当管理单位才漏不掉。
     *
     * 「最后活动」取产物表而不是 films/assets 的 updatedAt：产物是每一次**花钱**的落点，
     * 而管理员真正要盯的是钱，不是有没有人改过标题。
     */
    /*
     * 管理后台「工程」页（2026-10-12）。权限跟「成员」页走（用户拍板：不另开权限项）：要有成员页权限，
     * 范围是 scopeOf(all) —— 超管全站，管理员是他管得着的那批人加自己。数据在 domain/admin-films.ts
     */
    if (path === '/api/admin/films' && method === 'GET') {
      if (!canPage(me, 'people')) return json(res, { error: '没有「成员」这一页的权限' }, 403)
      const sp = url.searchParams
      const st = sp.get('status')
      const so = sp.get('sort')
      return json(res, adminFilmList(viewProjectScope(me), {
        q: sp.get('q') ?? '', owner: sp.get('owner') ?? '', group: sp.get('group') ?? '',
        status: st === 'running' || st === 'today' || st === 'stale' ? st : 'all',
        sort: so === 'created' || so === 'name' || so === 'spend' || so === 'spend7' || so === 'nodes' || so === 'failed' ? so : 'activity',
        dir: sp.get('dir') === 'asc' ? 'asc' : sp.get('dir') === 'desc' ? 'desc' : undefined,
        page: Number(sp.get('page')) || 1, size: Number(sp.get('size')) || 50,
      }, (f) => {
        const withCover = autoCanvasCover(f, me)
        return withCover.cover ?? artifacts.latestImage(f.id) ?? null
      }))
    }
    if (seg[1] === 'admin' && seg[2] === 'films' && seg[3] && method === 'GET') {
      if (!canPage(me, 'people')) return json(res, { error: '没有「成员」这一页的权限' }, 403)
      const film = films.get(decodeURIComponent(seg[3]))
      if (!film || !seen(film, me)) return json(res, { error: '工程不存在' }, 404)
      return json(res, adminFilmDetail(film))
    }

    if (path === '/api/members') {
      if (!canPage(me, 'people')) return json(res, { error: '没有「成员」这一页的权限' }, 403)
      const nAssets = assets.countByOwner()
      const nFilms = films.countByOwner()
      const owner = users.list().find((u) => u.role === 'owner')
      /*
       * 中转成本。**一次查全部人**（两条 GROUP BY），别在下面的 map 里一人一条 SQL。
       *
       * 这一栏跟旁边的 spent / today 是**两本账，不能相加**：
       * 那两个是用户花掉的点（出图出片，他自己付的），这个是我们付给中转的钱
       * （Agent 聊天和 Skill 优化，付过一次费的人免费用，成本我们吃）。
       * 摆在一起是为了看清「这个人给我带来多少收入、又让我垫了多少成本」。
       */
      const llmAll = llmSpend.totals()
      const llmToday = llmSpend.totals(startOfToday())
      /*
       * **名单按作用域裁。** 页权限只回答「他能不能进这一页」，
       * 进来之后看得见谁是另一件事 —— 只管 A 组的人，成员页上就该只有 A 组那几个人，
       * 否则「指定分组」这档等于只藏了几颗按钮，数据照旧全给了。
       * 超管拿到的是不过滤的原名单（`permOf` 里 subs === null 就是这个意思）。
       */
      /* 10-13 起有成员页就看全名单（含超管、含受保护账号），数字和超管一模一样；能改谁照旧按管理范围（canSeeUser） */
      const roster = users.list()
      const remarks = userRemarks.map()
      /* 成员页管人（10-13）：累计付款 / 毛利跟财务中心同一口径（finance-profit.ts），接入 / 活跃 / 失败见 member-insights.ts */
      const profit = profitByUser(), insight = memberInsights()
      return json(res, roster.map((u) => {
        const t = tokens.current(u.sub)
        const last = artifacts.lastByUser(u.sub)
        // ownerSub 为空的历史数据归所有者，这里把那部分并进他名下，别凭空少一截
        const mine = (m: Record<string, number>) =>
          (m[u.sub] ?? 0) + (owner && owner.sub === u.sub ? (m[''] ?? 0) : 0)
        return {
          sub: u.sub,
          name: u.name || u.username || u.sub.slice(0, 8),
          username: u.username,
          // 登不进来的系统号 / 虚拟作者（权限页不列它们，见 cannotLogin）
          ...(cannotLogin(u) ? { system: true } : {}),
          // 后台三个名字都要看得到（10-13）：name 是显示名（昵称优先），accountName 是 PopX 账号资料里的名字，nickname 是他自己改的
          accountName: u.accountName,
          nickname: u.nickname,
          // 管理员给他起的备注名（后台共用一份，用户本人看不到）。空串 = 没起
          remark: remarks.get(u.sub) ?? '',
          picture: u.picture,
          // 余额那一格看它不看 role —— 所有者可以走内部余额，那时余额是真数
          billing: u.billing,
          role: u.role,
          credits: Math.round(u.credits * 100) / 100,
          dailyCap: u.dailyCap,
          spent: Math.round(artifacts.spendByUser(u.sub) * 100) / 100,
          today: Math.round(artifacts.spentSince(u.sub, startOfToday()) * 100) / 100,
          assets: mine(nAssets),
          films: mine(nFilms),
          lastAt: last?.createdAt ?? null,
          // 最后那笔花在什么上。挂资产 = 还在做定妆照那一步，挂影片 = 已经在拍了
          lastOn: last ? (last.assetId ? 'asset' : last.filmId ? 'film' : 'other') : null,
          lastKind: last?.kind ?? null,
          token: t ? { createdAt: t.createdAt, lastUsedAt: t.lastUsedAt } : null,
          profit: profit.get(u.sub) ?? null,
          ...(insight.get(u.sub) ?? { access: { grants: 0, client: '', lastUsedAt: null }, activeAt: null, days7: 0, tasks7: 0, failed7: 0 }),
          /*
           * 这个人在文本模型上让我们垫了多少。**yuan 才是要对账的那一栏**
           * （points 是「假如按我们的价收，会是多少点」，实际一分没收），
           * 所以留四位小数：一发聊天常常只有几厘，两位会全压成 0.00。
           */
          llm: {
            yuan: llmAll[u.sub]?.yuan ?? 0,
            points: llmAll[u.sub]?.points ?? 0,
            calls: llmAll[u.sub]?.calls ?? 0,
            lastAt: llmAll[u.sub]?.lastAt ?? null,
            todayYuan: llmToday[u.sub]?.yuan ?? 0,
            todayCalls: llmToday[u.sub]?.calls ?? 0,
          },
        }
      }))
    }

    /**
     * PUT /api/members/:sub/remark —— 改成员备注名（2026-10-08）。
     *
     * 管理员共用一份：超管和有「成员」页权限的管理员都能改，但只能改**自己管得着**的人
     * （和看成员列表同一个作用域，`canSeeUser`）。用户本人看不到 —— 这一栏不进 /api/me。
     * 空串 = 删掉。最长 30 个字：它跟名字挤在同一行。
     */
    if (method === 'PUT' && path.startsWith('/api/members/') && path.endsWith('/remark')) {
      // 和 /api/admin/* 同一条：令牌（用户自己的 AI）不能改后台数据，只能网页登录改
      if (viaToken) return json(res, { error: '令牌不能改后台设置，请在网页上登录后操作' }, 403)
      if (!canPage(me, 'people')) return json(res, { error: '没有「成员」这一页的权限' }, 403)
      const sub = decodeURIComponent(path.slice('/api/members/'.length, -'/remark'.length))
      if (!users.get(sub)) return json(res, { error: '没有这个用户' }, 404)
      if (!canSeeUser(me, sub)) return json(res, { error: '这个用户不在你的管理范围内' }, 403)
      const b = await readJson<{ remark?: unknown }>(req)
      if (typeof b.remark !== 'string') return json(res, { error: '要给 remark（字符串，空串 = 删掉）' }, 400)
      const remark = b.remark.trim().slice(0, 30)
      userRemarks.set(sub, remark, me.sub)
      return json(res, { sub, remark })
    }

    /**
     * GET /api/members/:sub/llm —— 某个人的中转流水，一发一行。
     *
     * 总账那一栏只回答「垫了多少」，这里回答「花在哪一发上」：
     * 哪天开始猛涨、是 Agent 聊天还是 Skill 优化、单发 token 是不是异常。
     * 只读、只给所有者，`ref` 是弱引用（会话可能已经删了），不做 JOIN。
     */
    if (path.startsWith('/api/members/') && path.endsWith('/llm')) {
      if (!canPage(me, 'people')) return json(res, { error: '没有「成员」这一页的权限' }, 403)
      const sub = decodeURIComponent(path.slice('/api/members/'.length, -'/llm'.length))
      // 10-13 起看数据不再按管理范围筛：有成员页就和超管看得一样（perm.ts canViewData）
      const limit = Math.min(500, Math.max(1, Number(url.searchParams.get('limit')) || 100))
      return json(res, { total: llmSpend.byUser(sub), rows: llmSpend.recent(sub, limit) })
    }

    /**
     * GET /api/probe/idle?sec=90&beat=0 —— 量公网前面那台反代「一条流多久不出字就被掐」。
     *
     * 为什么值得有这一条：Agent 那条 NDJSON 流断在第几秒、掐它的是谁，
     * 只有在**真实链路**上（浏览器 → popx 反代 → 我们）才量得出来 ——
     * 本机起服务前面没有那台反代，永远量到「不会断」。
     * `ndjson` 的心跳周期就是照 2026-08-17 用它量到的数定的。
     * 反代哪天改了参数，重跑这一条就知道，不用再靠一次用户断线去发现。
     *
     * 不花一分钱、不碰库、不下单，只给所有者。`sec` 上限 300 秒：
     * 它占的只是一条连接，但也没必要让人能按住十分钟。
     */
    if (path === '/api/probe/idle') {
      if (me.role !== 'owner') return json(res, { error: '只有所有者能用' }, 403)
      const sec = Math.min(300, Math.max(1, Number(url.searchParams.get('sec')) || 90))
      const beat = url.searchParams.get('beat') !== '0'
      const emit = ndjson(res, beat)
      const t0 = Date.now()
      emit({ type: 'status', message: `探针开始：静默 ${sec} 秒，心跳${beat ? '开' : '关'}` })
      // 客户端（或反代）先断的话别干等到底：把定时器摘掉立刻收尾
      await new Promise<void>((done) => {
        const t = setTimeout(done, sec * 1000)
        res.on('close', () => { clearTimeout(t); done() })
      })
      emit({ type: 'status', message: `探针结束：静默 ${Math.round((Date.now() - t0) / 1000)} 秒之后这一行还发得出去` })
      return res.end()
    }

    /**
     * GET /api/probe/llm —— 中转这条路现在通不通，逐个模型、两种发法各打一发最小请求。
     *
     * 为什么值得有：界面上那句「忙不过来」是 429 和 5xx 合起来的一句人话，
     * 原话按用户 2026-08-14 的拍板只进服务端日志 —— 于是「真的忙」和「这条渠道根本不通」
     * 在外面长得一模一样。2026-08-17 就为分这个差别翻了一遍容器日志，
     * 而结论（中转只吃流式）一发最小请求就能看出来。
     *
     * 不扣用户的点、不碰库、不下单，只给所有者；通了的那一发烧的是中转余额里的几分钱。
     * 一发要等十几秒，所以走 NDJSON 一行一行往外发（心跳开着，见 `ndjson`）。
     */
    if (path === '/api/probe/llm') {
      if (me.role !== 'owner') return json(res, { error: '只有所有者能用' }, 403)
      if (!config.llmReady) return json(res, llmConfigurationError(), 503)
      const emit = ndjson(res)
      emit({ type: 'status', message: '中转探针开始：gpt-5.6-sol × 流式/非流式，各一发最小请求（不扣点）' })
      const list = await probeChain((p) => {
        emit({
          type: 'status',
          message: `${p.model} ${p.stream ? '流式' : '非流式'} → ${p.ok ? 'HTTP 200 通了' : `HTTP ${p.status} ${p.code}`}`
            + ` ${(p.ms / 1000).toFixed(1)}s${p.tokens ? ` token ${p.tokens}` : ''}`,
        })
      })
      const ok = list.filter((p) => p.ok)
      const onlyStream = ok.length > 0 && ok.every((p) => p.stream)
      emit({
        type: 'status',
        message: !ok.length
          ? `结论：${list.length} 发全不通 —— 界面上那句「不通」不是忙，是这个；原话在服务端日志里`
          : onlyStream
            ? '结论：只有流式通得了 —— 我们发的就是流式，正常'
            : `结论：${ok.length}/${list.length} 发通了`,
      })
      return res.end()
    }

    /* ══════════════════════════════════════════════ 后台权限与分组
     *
     * 判据全在 `src/domain/perm.ts`，这里只接线。三条口径写在这儿，别在别处重述：
     *
     * ① **发权限、撤权限只有超管**（用户 2026-09-02 拍板的「危险动作只有你能干」）。
     * ② **建组、改色、加人**管理员也能干 —— 那是他日常整理看板要用的。
     * ③ 但 ② 有一道闸：**只能把你已经管得着的人加进组**。
     *    否则一个「只管 A 组」的管理员，往 A 组里加个陌生人就把自己提权了 ——
     *    作用域是按组展开的，加谁进组等于给自己发权限。超管不受这条限制。
     */

    /** GET /api/admin/perms —— 权限总表：有哪些页、谁是管理员、有哪些组。只有超管看得到 */
    if (method === 'GET' && path === '/api/admin/perms') {
      if (!isSuper(me)) return json(res, { error: '只有超管能看权限' }, 403)
      const gm = groups.memberMap()
      return json(res, {
        pages: ADMIN_PAGES,
        admins: admins.list().map((g) => {
          const u = users.get(g.sub)
          return {
            ...g,
            name: u ? u.name || u.username || u.sub.slice(0, 8) : '(用户已注销)',
            picture: u?.picture ?? '',
          }
        }),
        groups: groups.list().map((g) => ({ ...g, members: gm[g.id] ?? [] })),
        protected: protectedUsers.list(),
        /* 超管自己的项目给不给别的管理员看（10-15）。默认 false = 藏 */
        ownerOpen: ownerProjects.open(),
        /* 认证名单。**跟 protected 不是一个轴**：那个管「后台里谁看得见他」，
           这个管「他花不花得动被标成仅认证用户的模型」（domain/perm.ts §4） */
        certified: certifiedUsers.list(),
      })
    }

    /**
     * POST /api/admin/protect —— 把一个账号标成 / 取消「别的管理员看不见他」。只有超管。
     *
     * 是黑名单，盖在所有作用域之上（理由在 `src/db/index.ts` 建表那段）。
     * 标超管自己没有意义（他本来就不进任何管理员的名单），直接拦掉，
     * 免得界面上出现一颗按下去什么也不会变的开关。
     */
    if (method === 'POST' && path === '/api/admin/protect') {
      if (!isSuper(me)) return json(res, { error: '只有超管能改保护名单' }, 403)
      const b = await readJson<{ sub?: string; on?: boolean }>(req)
      const sub = String(b.sub ?? '')
      const target = users.get(sub)
      if (!target) return json(res, { error: '没有这个用户' }, 404)
      if (target.role === 'owner') return json(res, { error: '超管本来就不在任何管理员的名单里' }, 400)
      protectedUsers.set(sub, !!b.on, me.sub)
      return json(res, { ok: true, sub, on: !!b.on })
    }

    /**
     * POST /api/admin/owner-projects —— 超管自己的项目给不给别的管理员看（2026-10-15 用户要的）。只有超管。
     * 默认藏（10-14）；保护名单不收超管、而且只表达「标了 = 藏」，所以这一格单独一条路由（domain/perm.ts ownerProjects）。
     * 只管「看项目」（工程页签、回收站、只读打开），跟受保护一样不藏数据；改东西照旧只有超管能改他的片。
     */
    if (method === 'POST' && path === '/api/admin/owner-projects') {
      if (!isSuper(me)) return json(res, { error: '只有超管能改这一项' }, 403)
      const b = await readJson<{ open?: boolean }>(req)
      ownerProjects.set(b.open === true, me.sub)
      return json(res, { ok: true, open: ownerProjects.open() })
    }

    /**
     * POST /api/admin/certify —— 把一个账号标成 / 取消「认证用户」。只有超管。
     *
     * 认证给的是「花得动标了『仅认证用户』的那几个模型」，**跟后台权限不是一回事**，
     * 所以它自己一条路由，不搭在 `/perms` 上：搭上去的话「发权限」那个全量提交
     * 会在管理员被撤权的时候顺手把认证也撤了，而那两件事本来就该各撤各的。
     *
     * 超管天生算认证（`isCertified` 里判 role，不进表），标他没意义，直接拦掉 ——
     * 同 `/protect`，免得界面上有一颗按下去什么都不变的开关。
     */
    if (method === 'POST' && path === '/api/admin/certify') {
      if (!isSuper(me)) return json(res, { error: '只有超管能改认证名单' }, 403)
      const b = await readJson<{ sub?: string; on?: boolean }>(req)
      const sub = String(b.sub ?? '')
      const target = users.get(sub)
      if (!target) return json(res, { error: '没有这个用户' }, 404)
      if (target.role === 'owner') return json(res, { error: '超管天生就是认证用户，不用标' }, 400)
      certifiedUsers.set(sub, !!b.on, me.sub)
      return json(res, { ok: true, sub, on: !!b.on })
    }

    /**
     * POST /api/admin/perms —— 发 / 改 / 撤一个人的后台权限。只有超管。
     *
     * **一次全量提交**：界面上那排勾选是什么样，库里就变成什么样，不做增量合并。
     * `pages` 空数组 = 撤权限（删行）—— 界面上「取消全部勾选」和「撤销」是同一个动作，
     * 让它们走同一条路，就不会出现「勾全取消了但他还是管理员」这种半死不活的状态。
     */
    if (method === 'POST' && path === '/api/admin/perms') {
      if (!isSuper(me)) return json(res, { error: '只有超管能发权限' }, 403)
      const b = await readJson<{ sub?: string; pages?: string[]; scope?: string; scopeIds?: string[] }>(req)
      const sub = String(b.sub ?? '')
      const target = users.get(sub)
      if (!target) return json(res, { error: '没有这个用户' }, 404)
      if (target.role === 'owner') return json(res, { error: '超管天生全通，不用发权限' }, 400)
      const valid = ADMIN_PAGES.map((p) => p.key) as string[]
      const pages = (b.pages ?? []).filter((k) => valid.includes(k))
      if (!pages.length) {
        admins.remove(sub)
        return json(res, { ok: true, removed: true })
      }
      const scope = b.scope === 'groups' || b.scope === 'users' ? b.scope : 'all'
      const ids = (b.scopeIds ?? []).map(String).filter(Boolean)
      // 作用域选了「指定」却一个都没选 = 谁都管不着。拦在这儿，别让人以为发出去了
      if (scope !== 'all' && !ids.length) {
        return json(res, { error: scope === 'groups' ? '至少选一个分组' : '至少选一个账号' }, 400)
      }
      return json(res, admins.set(sub, { pages, scope, scopeIds: ids }, me.sub))
    }

    /** GET /api/admin/groups —— 分组和组员。进得了成员页就看得到（看板要用它上色） */
    if (method === 'GET' && path === '/api/admin/groups') {
      if (!canPage(me, 'people')) return json(res, { error: '没有「成员」这一页的权限' }, 403)
      const gm = groups.memberMap()
      return json(res, groups.list().map((g) => ({ ...g, members: gm[g.id] ?? [] })))
    }

    /** POST /api/admin/groups —— 建组。名字必填，颜色可空（空 = 默认灰） */
    if (method === 'POST' && path === '/api/admin/groups') {
      if (!canPage(me, 'people')) return json(res, { error: '没有「成员」这一页的权限' }, 403)
      const b = await readJson<{ name?: string; color?: string }>(req)
      const name = String(b.name ?? '').trim()
      if (!name) return json(res, { error: '分组要有名字' }, 400)
      return json(res, { ...groups.create(name, String(b.color ?? '').trim(), me.sub), members: [] })
    }

    /**
     * PATCH /api/admin/groups/:id —— 改名 / 改底色 / 改排序 / 增删组员。
     * DELETE 同路径 —— 删组，只有超管（删组会改到别人的作用域，见 `groups.remove` 那段）。
     */
    if (path.startsWith('/api/admin/groups/')) {
      const id = decodeURIComponent(path.slice('/api/admin/groups/'.length))
      const g = groups.get(id)
      if (!g) return json(res, { error: '没有这个分组' }, 404)
      if (method === 'DELETE') {
        if (!isSuper(me)) return json(res, { error: '只有超管能删分组' }, 403)
        groups.remove(id)
        return json(res, { ok: true })
      }
      if (method !== 'PATCH') return json(res, { error: '不支持的方法' }, 405)
      if (!canPage(me, 'people')) return json(res, { error: '没有「成员」这一页的权限' }, 403)
      const b = await readJson<{ name?: string; color?: string; sort?: number; add?: string[]; remove?: string[] }>(req)
      // 上面 ③ 那道闸：只能动你管得着的人。越界的挑出来单独回话，别默默少加几个
      const touch = [...(b.add ?? []), ...(b.remove ?? [])].map(String)
      const outside = touch.filter((sub) => !canSeeUser(me, sub))
      if (outside.length) {
        return json(res, { error: `有 ${outside.length} 个人不在你的管理范围里，不能加进组或移出组` }, 403)
      }
      if (b.add?.length) groups.addMembers(id, b.add.map(String))
      if (b.remove?.length) groups.removeMembers(id, b.remove.map(String))
      const patch: { name?: string; color?: string; sort?: number } = {}
      if (typeof b.name === 'string' && b.name.trim()) patch.name = b.name.trim()
      if (typeof b.color === 'string') patch.color = b.color.trim()
      if (typeof b.sort === 'number') patch.sort = b.sort
      const after = Object.keys(patch).length ? groups.update(id, patch) : groups.get(id)
      return json(res, { ...after!, members: groups.membersOf(id) })
    }

    if (path.startsWith('/api/admin/finance/')) {
      if (!isSuper(me)) return json(res, {error:'只有超级管理员能管理财务'},403)
      res.setHeader('cache-control','no-store')
      if (path.startsWith('/api/admin/finance/promotion') || path === '/api/admin/finance/reconcile') return json(res, { code: 'local_billing_disabled', error: '本地点数充值和定价已停用，历史账单仍可查询' }, 410)
      if (path === '/api/admin/finance/settings' && method === 'PUT') {
        try { return json(res, saveProfitSettings(await readJson(req), me.sub)) }
        catch (e) { return json(res, { error: e instanceof Error ? e.message : '历史财务设置保存失败' }, 400) }
      }
    }

    if (method === 'GET' && (path === '/api/billing/analysis' || path === '/api/admin/analytics' || path === '/api/admin/finance/analysis' || /^\/api\/members\/[^/]+\/billing\/analysis$/.test(path))) {
      const global = path === '/api/admin/analytics' || path === '/api/admin/finance/analysis'
      const member = path.startsWith('/api/members/')
      const sub = global ? null : member ? decodeURIComponent(seg[2]!) : me.sub
      // 财务中心里那块「使用分析」走的也是这里：勾了「财务中心」的人也读得到它，不然进了财务中心先撞一个 403
      if (global && !canPage(me,'analytics') && !(path === '/api/admin/finance/analysis' && canPage(me,'finance'))) return json(res,{error:'没有「数据分析」这一页的权限'},403)
      if (member && !canViewData(me,'people')) return json(res,{error:'无权查看此用户分析'},403)
      res.setHeader('cache-control','no-store')
      /*
       * 全站分析（数据分析 / 财务中心里的使用分析）：勾了「数据分析」就看全站，和超管一样（2026-10-08 用户拍板）。
       * 原来按管理范围筛（不含超管、不含被保护账号），管理员看到的数字只有超管那边的一半出头，被当成了算错。
       * 单个成员的分析（/api/members/:sub/billing/analysis）照旧要求这个人在他的管理范围内。
       */
      try { await prepareUsageNames();return json(res,usageAnalysis(url.searchParams,sub,global || member,null)) }
      catch(error){return json(res,{error:error instanceof Error?error.message:'分析查询失败'},400)}
    }

    if (method === 'GET' && path === '/api/admin/finance') {
      if (!canPage(me, 'finance')) return json(res, { error: '没有「财务中心」这一页的权限' }, 403)
      /*
       * 勾了「财务中心」的管理员只读、只看自己管得着的人（2026-10-08 用户拍板）：不含超管、不含被保护账号，
       * 和成员页同一个作用域（permOf().subs）。原来这里只放超管，权限页上勾了等于没勾。
       * 优惠策略、手动对账那些写操作在 /api/admin/finance/* 上，照旧只给超管。
       */
      res.setHeader('cache-control', 'no-store')
      try {
        /* 10-13 起有财务页就看全站（含成本、毛利），和超管一模一样（用户拍板）；可填项、优惠、对账这些写操作照旧只给超管 */
        const report = financeReport(url.searchParams, null)
        if (url.searchParams.get('format') === 'csv') {
          res.writeHead(200, { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename="finance.csv"', 'cache-control': 'no-store' })
          return res.end(financeCsv(report))
        }
        return json(res, report)
      } catch (error) { return json(res, {error:error instanceof Error?error.message:'财务查询失败'},400) }
    }

    if (method === 'GET' && (path === '/api/billing' || /^\/api\/members\/[^/]+\/billing$/.test(path))) {
      const admin = path !== '/api/billing'
      const sub = admin ? decodeURIComponent(seg[2]!) : me.sub
      if (admin && !canViewData(me, 'people')) return json(res, { error: '无权查看此用户账单' }, 403)
      try {
        await prepareUsageNames()
        const report = billingReport(sub, url.searchParams, admin)
        if (url.searchParams.get('format') === 'csv') {
          const csv = billingCsv(report, url.searchParams.get('tab') || 'usage')
          res.writeHead(200, { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename="billing.csv"', 'cache-control': 'no-store' })
          return res.end(csv)
        }
        return json(res, report)
      }
      catch (error) { return json(res, { error: error instanceof Error ? error.message : '账单查询失败' }, 400) }
    }

    // Historical orders remain readable; no new local top-up or payment link.
    if (path === '/api/topup' || path === '/api/topup-quote' || (seg[0] === 'api' && seg[1] === 'topup' && seg[3] === 'qr.svg')) {
      return json(res, { code: 'local_billing_disabled', error: '本站不提供点数充值，请到所选渠道管理余额' }, 410)
    }

    // Read-only compatibility for historical orders.
    if (method === 'GET' && seg[0] === 'api' && seg[1] === 'topup' && seg[2]) {
      const local = orders.get(seg[2])
      if (!local || local.sub !== me.sub) return json(res, { error: '订单不存在' }, 404)
      const fresh = local // A historical query must not initiate payment or balance mutations.
      return json(res, {
        orderId: fresh.orderId, status: fresh.status, credited: fresh.credited === 1,
        points: fresh.points, balance: users.get(me.sub)?.credits ?? 0,
        amountYuan: fresh.amountYuan, qrUrl: '', createdAt: fresh.createdAt, expiresAt: topupExpiresAt(fresh.createdAt),
        billingMode: 'provider', localBilling: false,
      })
    }

    if (method === 'GET' && seg[0] === 'api' && seg[1] === 'orders') {
      return json(res, orders.listByUser(me.sub).map(order => ({ ...order, qrUrl: '' })))
    }

    /**
     * /media/... —— 产物文件。
     *
     * 也要按人隔离：路径就写在别人分享的截图或日志里，光靠 uuid 猜不到不算防护。
     * 只认得出「哪部片」这一层（`films/<id>/...`），资产定妆照按文件名前缀的资产 id 判；
     * 其余形状一律只给 owner —— 与其猜，不如不给。
     */
    if (seg[0] === 'media') {
      const rel = seg.slice(1).join('/')
      if (!mediaAllowed(seg.slice(1), me)) return json(res, { error: '文件不存在' }, 404)
      return await serveMedia(
        res, rel, req, url.searchParams.has('download'), url.searchParams.get('w'),
        url.searchParams.has('strip'), url.searchParams.get('still'), url.searchParams.get('name'),
        mayOffload(req, url, viaToken, rel),
      )
    }

    if (seg[0] !== 'api') return json(res, { error: '未找到' }, 404)

    /**
     * 官方人像素材库（domain/portraits.ts）：数字人谁都看得见，真人素材只给认证用户；回包不带素材 ID。
     * 放到画布上：一条素材一张素材卡，连进国际档（intl-）视频卡当参考，下单时服务端换成 asset://。
     */
    if (method === 'GET' && seg[1] === 'portraits' && !seg[2]) {
      const k = url.searchParams.get('kind')
      return json(res, { items: visiblePortraits(me, k === 'preset' || k === 'authorized' ? k : undefined).map(portraitView) })
    }
    if (method === 'POST' && seg[1] === 'films' && seg[3] === 'portraits' && seg[4] === 'place' && !seg[5]) {
      const film = myFilm(seg[2])
      if (!film) return json(res, { error: '影片不存在' }, 404)
      const b = await readJson<Record<string, unknown>>(req).catch(() => ({}) as Record<string, unknown>)
      try {
        const made = placePortrait(film.id, String(b.portraitId ?? ''), me, {
          assetIds: Array.isArray(b.assetIds) ? b.assetIds.filter((x): x is string => typeof x === 'string') : null,
          canvasId: typeof b.canvasId === 'string' && b.canvasId ? b.canvasId : null,
        })
        return json(res, { nodes: made, note: '放好了，不花钱。连进国际档（intl-）视频卡当参考才用得上；不能当首帧、不能拿去出图' })
      } catch (err) {
        return json(res, { error: err instanceof Error ? err.message : String(err) }, 400)
      }
    }

    /**
     * 公共资源库（domain/library.ts）。不带 q：整份清单给网格（浏览器自己搜），ETag 是清单版本，入库前一直是 304；
     * 带 q：服务端搜（助手 / 用户的 AI / CLI），和网格同一份搜索代码。
     */
    if (method === 'GET' && seg[1] === 'library' && !seg[2]) {
      const q = url.searchParams.get('q')
      if (q !== null) return json(res, librarySearch(q, Number(url.searchParams.get('limit')) || 20))
      const list = libraryList()
      const tag = '"lib-' + list.version + '"'
      res.setHeader('etag', tag)
      res.setHeader('cache-control', 'private, no-cache')
      if ((req.headers['if-none-match'] ?? '').split(',').some((x) => x.trim() === tag)) {
        res.writeHead(304, { vary: 'accept-encoding' })
        return void res.end()
      }
      return sendText(res, JSON.stringify(list), 'application/json; charset=utf-8', 200, 'library:' + list.version)
    }
    if (method === 'POST' && seg[1] === 'films' && seg[3] === 'library' && seg[4] === 'place' && !seg[5]) {
      const film = myFilm(seg[2])
      if (!film) return json(res, { error: '影片不存在' }, 404)
      const b = await readJson<Record<string, unknown>>(req).catch(() => ({}) as Record<string, unknown>)
      const ids = Array.isArray(b.ids) ? b.ids.filter((x): x is string => typeof x === 'string') : []
      try {
        const r = placeLibrary(film.id, ids, {
          canvasId: typeof b.canvasId === 'string' && b.canvasId ? b.canvasId : null,
          group: typeof b.group === 'string' ? b.group : null,
        })
        return json(res, { ...r, note: '放好了，不花钱。这些是角色设定板：连进生成卡的参考口当参考，别当首帧' })
      } catch (err) {
        return json(res, { error: err instanceof Error ? err.message : String(err) }, err instanceof LibraryError ? 400 : 500)
      }
    }

    /** 官方风格库也给 CLI / 外部 Agent 读；只有管理接口能写。 */
    if (method === 'GET' && seg[1] === 'styles' && !seg[2]) {
      return json(res, url.searchParams.has('page')
        ? stylePage(officialStyles.list(false), url.searchParams)
        : { items: officialStyles.list(false) })
    }
    if (method === 'GET' && seg[1] === 'styles' && seg[2]) {
      const item = officialStyles.get(seg[2])
      return item?.enabled ? json(res, item) : json(res, { error: '风格已下架或不存在' }, 404)
    }

    /**
     * 文件夹。只有一层，理由在 `domain/types.ts`。
     *
     * 隔离照 films / assets 那一套：**列表默认只看自己的**，找不到和不是你的都回 404。
     */
    if (seg[1] === 'folders' && !seg[2]) {
      if (method === 'GET') {
        return json(res, folders.list(scopeOf(me, wantsAll(url))).map((f) => ({
          ...f,
          films: folders.countFilms(f.id),
        })))
      }
      /**
       * POST /api/folders —— **不弹框，点一下就建出来**。
       *
       * 所以 `name` 是可选的：点「新建文件夹」直接多一个「未命名文件夹」，
       * 改名走的是卡片上的就地重命名。连点两次得到两个同名的，不拦。
       */
      if (method === 'POST') {
        const b = await readJson<{ name?: unknown }>(req)
        const raw = typeof b.name === 'string' ? b.name.trim() : ''
        if (raw.length > 60) return json(res, { error: '文件夹名最长 60 个字' }, 400)
        return json(res, folders.create({ name: raw || '未命名文件夹', ownerSub: me.sub }), 201)
      }
    }

    if (seg[1] === 'folders' && seg[2] && !seg[3]) {
      const folder = folders.get(decodeURIComponent(seg[2]))
      if (!folder || !mine(folder, me)) return json(res, { error: '文件夹不存在' }, 404)

      if (method === 'GET') {
        return json(res, { ...folder, films: folders.countFilms(folder.id) })
      }

      // PATCH /api/folders/:id —— 改名 / 换封面
      if (method === 'PATCH') {
        const b = await readJson<{ name?: unknown; cover?: unknown }>(req)
        const patch: { name?: string; cover?: string | null } = {}
        if (typeof b.name === 'string') {
          const n = b.name.trim()
          if (!n) return json(res, { error: '文件夹名不能为空' }, 400)
          patch.name = n.slice(0, 60)
        }
        if (b.cover === null || b.cover === '') patch.cover = null
        else if (b.cover !== undefined) {
          // 封面最终会被 /media 发出去，路径必须过 safeRef，理由同 referenceImage
          const ref = safeRef(b.cover, me)
          if (!ref) return json(res, { error: '封面图取不到，先 POST /api/uploads 传上来' }, 400)
          patch.cover = ref
        }
        return json(res, folders.update(folder.id, patch))
      }

      /**
       * DELETE /api/folders/:id —— **里面的片子一起删**，所以要求把文件夹名打一遍。
       * 片子走的是跟单删同一条软删（`films.remove`）：他那边看不见了，库里留着。
       *
       * 这两件事是配套的：弹框写着「删除后，文件将统一被删除且无法找回，
       * 请在下方输入「<名>」以确认删除操作」。删项目只要点一下确认，
       * 删文件夹要打字 —— 强度差是有意的。
       *
       * 名字从 `?confirm=` 或请求体都收：浏览器发 DELETE 带 body 是能发，
       * 但 curl 和 CLI 里 query 更顺手，而这一步的意义是「让人手动打一遍」，
       * 打在哪儿不重要。
       *
       * **有片子在跑就整单拒绝**，不做「删一半」：那几十块钱的任务还在网关跑着，
       * 库里的行先没了，回来的结果就没有主了。
       */
      if (method === 'DELETE') {
        const b = await readJson<{ confirm?: unknown }>(req)
        const said = url.searchParams.get('confirm') ?? (typeof b.confirm === 'string' ? b.confirm : '')
        if (said.trim() !== folder.name) {
          return json(res, {
            error: `删文件夹会把里面的项目一起删掉。要确认，请把文件夹名一字不差填进 confirm：「${folder.name}」`,
          }, 400)
        }
        const inside = films.inFolder(folder.id, scopeOf(me))
        const running = inside.filter((f) => isFilmRunning(f.id))
        if (running.length) {
          return json(res, {
            error: `里面有 ${running.length} 部片正在跑（${running.map((f) => f.title).join('、')}），等它们跑完再删`,
          }, 409)
        }
        folders.remove(folder.id, inside.map((f) => f.id), me.sub)
        return json(res, {
          deleted: folder.id,
          films: inside.length,
          filesKept: inside.map((f) => `data/films/${f.id}`),
        })
      }
    }

    // GET /api/films —— 列表页要封面，用第一镜已选中的静帧
    if (method === 'GET' && seg[1] === 'films' && !seg[2]) {
      /**
       * `?folder=<id>` 只列那个文件夹里的，`?folder=root` 只列还没归档的。
       * 不传 = 全都列（画布顶栏的影片切换器要的是这个，它不该被分类挡住东西）。
       */
      const fq = url.searchParams.get('folder')
      /*
       * `?deleted=1` —— **后台回收站**：只列被删掉的那些，判的是「回收站」这一页的权限
       *（超管，或者发了这一页的管理员）。配 `?all=1` 就是他管得着的全部（`scopeOf` 里判的），
       * 不配就只有他自己删掉的那几部。
       *
       * 没有它的话「库里留着」等于没留：那些行谁也列不出来，只能开 sqlite 手查。
       * 会员传了照样 403 —— 谁删的谁都不该再看见，那正是这次要的效果。
       * **列得出来不等于按得动**：恢复那一条判 `isSuper`，见 `POST …/restore`。
       */
      const wantDeleted = url.searchParams.get('deleted') === '1'
      if (wantDeleted && !canPage(me, 'trash')) return json(res, { error: '没有「回收站」这一页的权限' }, 403)
      /* 看别人的片（all=1、不是回收站）跟「成员」页的权限走（2026-10-12 补：原来只靠 scopeOf，页面级一道都没判） */
      if (wantsAll(url) && !wantDeleted && !canPage(me, 'people') && permOf(me).admin) return json(res, { error: '没有「成员」这一页的权限' }, 403)
      const scope = { ...scopeOf(me, wantsAll(url)), ...(wantDeleted ? { deleted: 'only' as const } : {}) }
      const list = fq === null ? films.list(scope) : films.inFolder(fq === 'root' ? null : fq, scope)
      return json(res, list.map((f) => {
        // 首次列出时把画布里的可用图片固定成封面，避免新工程长期只有空占位。
        f = autoCanvasCover(f, me)
        const ss = shots.list(f.id)
        /*
         * 封面三档，从硬到软：
         *   ① 用户自己指定的（卡片 ⋯ 菜单「修改封面」写进 films.cover）
         *   ② 第一镜选中的静帧 —— 有分镜的片子，第一镜就是它的脸
         *   ③ 这部片子最近跑出来的一张图（`artifacts.latestImage`，2026-08-16 补的）
         *
         * ③ 是补上「零镜头」这个洞的：画布优先之后，一部片子可以一个镜头都没有、
         * 画布上却摆着几十张图，而 ② 只认镜头，于是卡上一直是占位图标。
         * 三档都没有才真是空的（这片子确实一张图都还没跑出来）。
         */
        const cover =
          f.cover ??
          ss.map((s) => artifacts.selected(s.id, 'image', null)?.path).find(Boolean) ??
          artifacts.latestImage(f.id) ??
          null
        // 别人的片子要标出是谁的 —— 只有开了 ?all=1 才可能出现，那时不标就是一墙无主的片子
        const u = f.ownerSub && f.ownerSub !== me.sub ? users.get(f.ownerSub) : null
        // 谁按的删除。回收站里「他自己删的」和「后台删的」得分得开，光有片主答不了
        const by = f.deletedAt && f.deletedBy ? users.get(f.deletedBy) : null
        return {
          ...f,
          deletedByName: by ? by.name || by.username || by.sub.slice(0, 8) : null,
          shots: ss.length,
          seconds: ss.reduce((n, s) => n + s.durationSeconds, 0),
          done: ss.filter((s) => artifacts.selected(s.id, 'image', null)).length,
          spend: artifacts.spend(f.id),
          cover,
          owner: u ? { sub: u.sub, name: u.name || u.username || u.sub.slice(0, 8) } : null,
        }
      }))
    }

    /**
     * POST /api/films —— 建一部片。
     *
     * 以前这件事只有 CLI 能做，页面上写着「用 pop film new 建一部」——
     * 而这台服务的用户是**只能开浏览器**的人。等于他一个项目都建不了，
     * 所有东西只能往唯一那张画布里堆。不花点数的操作没有理由锁在命令行里。
     */
    if (method === 'POST' && seg[1] === 'films' && !seg[2]) {
      const stableId = idempotentFilmId(req, me.sub)
      const replay = stableId ? films.get(stableId) : null
      if (replay && replay.ownerSub === me.sub) return json(res, replay)
      const b = await readJson<{
        title?: unknown; logline?: unknown; aspectRatio?: unknown; style?: unknown; folderId?: unknown
        imageQuality?: unknown; resolution?: unknown
        imageModel?: unknown; draftVideoModel?: unknown; finalVideoModel?: unknown
      }>(req)
      /*
       * **用户自己的 AI 建片，没指定就用后台那颗「AI 默认」**（2026-10-07 用户拍板：
       * gpt-image-2.5-flare + Seedance 2.5 官方 480p，配在「管理 → 模型」，见 db 的 aiDefaults）。
       * 只认令牌：网页和画布 Agent 照旧跟后台默认槽，这是想过之后留下的不对齐。
       * 是默认不是强制 —— 调用方写了哪一格就照它的，没写的那格才填；后台没配就什么都不填，照旧跟默认。
       * 写成片子上的显式值而不是留空：留空的话 GET 片子看到的是后台默认，AI 会以为片子用的是那个。
       */
      if (viaToken) {
        const ai = aiDefaults()
        if (b.imageModel === undefined && ai.imageModel) b.imageModel = ai.imageModel
        /*
         * 视频一个默认管两档（defaultModels 同一个口径）：只点名了一档的，另一档跟它走，
         * 不然只写了 draftVideoModel 的片，成片档会悄悄落回后台默认、换成另一个模型。
         */
        const video = b.draftVideoModel ?? b.finalVideoModel ?? ai.videoModel
        if (video !== undefined) {
          if (b.draftVideoModel === undefined) b.draftVideoModel = video
          if (b.finalVideoModel === undefined) b.finalVideoModel = video
        }
        // 那档清晰度是配给「AI 默认」那个模型的：点名了别的模型就不套它，照旧跟片子默认
        if (b.resolution === undefined && ai.resolution && b.draftVideoModel === ai.videoModel) b.resolution = ai.resolution
      }
      const asked = typeof b.title === 'string' ? b.title.trim() : ''
      /**
       * **不传片名 = 「照默认名建，别让我先查一遍片单」。**
       *
       * 片子**能按名字寻址**（`films.byTitle`，CLI 和 `skill.md` 都靠它），
       * 所以不能重名 —— 那会让「pop shot add 未命名项目」指向两部片里的哪一部都说不清。
       *
       * 要省的是**往返次数**：以前是前端先 `GET /api/films` 拉全量算个空位、再 POST、
       * 撞名还要 409 重发（最多 60 次），一次新建三趟。现在唯一那个名字由服务端算，
       * 前端点一下就是一趟。
       */
      const title = asked || nextUntitled(scopeOf(me))
      if (!title) return json(res, { error: '片名不能为空' }, 400)
      if (title.length > 120) return json(res, { error: '项目名称最长 120 个字' }, 400)
      // 重名只在自己的片子里算 —— 别人有一部同名的，不该由 409 泄漏出来
      if (films.byTitle(title, scopeOf(me))) {
        return json(res, { error: `已经有一部叫「${title}」的片子了` }, 409)
      }
      // 文件夹跟着这一趟一起定，省掉建完再 PATCH 一次的第三趟
      const folderId = typeof b.folderId === 'string' && b.folderId ? b.folderId : null
      if (folderId && !folders.list(scopeOf(me)).some((f) => f.id === folderId)) {
        return json(res, { error: '文件夹不存在' }, 404)
      }
      const look = filmLook(b, me)
      if ('error' in look) return json(res, { error: look.error }, 400)
      const mods = await checkModels(b, { hidden: isHidden })
      if ('error' in mods) return json(res, { error: mods.error }, 400)
      /*
       * 上面的 checkModels 可能让出事件循环：同一个 key 的两发请求会同时越过开头那次
       * replay 查询。真正 INSERT 前再看一次；多进程共享 SQLite 时仍可能在这两行之间
       * 竞争，所以主键冲突后也回读一次。输掉竞争的请求必须拿到原 film，不能报 500。
       */
      const raced = stableId ? films.get(stableId) : null
      if (raced && raced.ownerSub === me.sub) return json(res, raced)
      let film: Film
      try {
        film = films.create({
          id: stableId ?? undefined,
          title,
          logline: typeof b.logline === 'string' ? b.logline.trim().slice(0, 200) : '',
          folderId,
          ...look.patch,
          ...mods.patch,
          ...filmQuality(b),
          ownerSub: me.sub,
        })
        if (look.importStyleId) {
          const localStyle = assets.importShared(look.importStyleId, film.id, me.sub)
          film = films.update(film.id, { styleAssetId: localStyle.id })
        }
      } catch (err) {
        const won = stableId ? films.get(stableId) : null
        if (won && won.ownerSub === me.sub) return json(res, won)
        throw err
      }
      /**
       * 建完**不再预置节点**。
       *
       * 以前这儿是 `ensureGraph(film.id)`，注释写着「不然新片打开是白板，看不出该从哪儿下手」——
       * 那句话的前提是「白板 = 没有指引」。新工程节点是空的（0 节点 0 边），
       * 但 UI 不空：画布正中一层引导（双击提示 + 四张快捷卡）。所以正解是**补引导**，
       * 不是**预置卡**。分镜节点改成第一镜出现时才长出来（`graph.ts` 的 `ensureBoardNodes`）。
       */
      return json(res, film, 201)
    }

    // PATCH /api/films/:id —— 片名 / logline / 画幅 / 默认清晰度 / 风格资产 / 三个模型 / 文件夹 / 封面 / 进度游标
    if (method === 'PATCH' && seg[1] === 'films' && seg[2] && !seg[3]) {
      const film = myFilm(seg[2])
      if (!film) return json(res, { error: '影片不存在' }, 404)
      const b = await readJson<{
        title?: unknown; logline?: unknown; aspectRatio?: unknown; style?: unknown
        folderId?: unknown; cover?: unknown; progressCursor?: unknown
        imageQuality?: unknown; resolution?: unknown
      }>(req)
      const patch: {
        title?: string; logline?: string; aspectRatio?: string; styleAssetId?: string | null
        folderId?: string | null; cover?: string | null; progressCursor?: string
      } = {}
      /*
       * 进度游标的**写**口子 2026-08-26 摘掉了（这儿原来是 `patch.progressCursor = …`）。
       *
       * 08-25 加它的理由是「画布 Agent 有 set_cursor，三个入口得口径一致」——
       * 那条理由还成立，只是**那件工具本身没了**：游标挪进了
       * 分镜表 md 的文件头，于是三处的写口子同一轮一起摘。字段和 GET 里的返回都留着（老数据兼容），
       * 只是不再有人写 —— 实测 0/33 部片写过它，没有存量要迁。
       *
       * **这一轮之后用户自带的 AI 读不到游标了**，因为文件工作区的 HTTP 读接口还没做。
       * 那是欠账不是遗漏。用户 08-26 还拍了一条板：文件**只有画布 Agent 写得了**。
       */
      void b.progressCursor
      /**
       * 「移动至文件夹」和「移出」是同一个字段的两个值：
       * 传 id 是移进去，传 null 是移回根上。目标文件夹要判归属 ——
       * 不判的话，知道别人文件夹 id 的人可以把自己的片子塞进别人的分类里。
       */
      if (b.folderId === null || b.folderId === '') patch.folderId = null
      else if (typeof b.folderId === 'string') {
        const dest = folders.get(b.folderId)
        if (!dest || !mine(dest, me)) return json(res, { error: '文件夹不存在' }, 404)
        patch.folderId = dest.id
      }
      if (b.cover === null || b.cover === '') patch.cover = null
      else if (b.cover !== undefined) {
        const ref = safeRef(b.cover, me)
        if (!ref) return json(res, { error: '封面图取不到，先 POST /api/uploads 传上来' }, 400)
        patch.cover = ref
      }
      if (typeof b.title === 'string') {
        const t = b.title.trim()
        if (!t) return json(res, { error: '片名不能为空' }, 400)
        const dup = films.byTitle(t, scopeOf(me))
        if (dup && dup.id !== film.id) return json(res, { error: `已经有一部叫「${t}」的片子了` }, 409)
        if (t.length > 120) return json(res, { error: '项目名称最长 120 个字' }, 400)
        patch.title = t
      }
      if (typeof b.logline === 'string') patch.logline = b.logline.trim().slice(0, 200)
      const look = filmLook(b, me, film)
      if ('error' in look) return json(res, { error: look.error }, 400)
      const mods = await checkModels(b, { hidden: isHidden })
      if ('error' in mods) return json(res, { error: mods.error }, 400)
      return json(res, films.update(film.id, { ...patch, ...look.patch, ...mods.patch, ...filmQuality(b) }))
    }

    /**
     * DELETE /api/films/:id —— 删片。**软删**（用户 2026-09-02 定的口径）：
     * 调用方这边和以前一模一样（列表里没有了、再 GET 就是 404），
     * 库里那一行连同分镜、节点、边、产物记录一个不少地留着，所有者在
     * `GET /api/films?deleted=1` 里看得到、点得进去。判据在 `db/index.ts` 那段迁移注释。
     *
     * 磁盘上的图和视频**不删**：那是真花过钱的东西，删库不该顺手删钱。
     * 要清盘自己动 data/films/<id>/。
     *
     * 在跑的时候仍然拦 —— 理由跟以前一样是网关那边的任务还在扣钱，
     * 跟「行还在不在」无关：一部标着删除的片子照旧不该有结果回来找主。
     */
    if (method === 'DELETE' && seg[1] === 'films' && seg[2] && !seg[3]) {
      const film = myFilm(seg[2])
      if (!film) return json(res, { error: '影片不存在' }, 404)
      if (isFilmRunning(film.id)) return json(res, { error: '这部片正在跑，等它跑完再删' }, 409)
      films.remove(film.id, me.sub)
      return json(res, { deleted: film.id, filesKept: `data/films/${film.id}` })
    }

    /**
     * POST /api/films/:id/restore —— 把回收站里那一部放回**片主自己**的账号。
     *
     * **只有超管**（用户 2026-09-02 的原话：「1 是后台超管 具备恢复能力，
     * 而不是帮用户恢复」）。所以它跟回收站那一屏的闸不是同一道：
     * 列表是页级权限（`canPage(me,'trash')`，发了权限的管理员看得见），
     * 这一条是 `isSuper` —— 看得见和动得了在这儿故意分开，同 `perm.ts` 那句
     * 「危险动作只有超管」的口径。
     *
     * 不走 `myFilm`：那个守卫过删除态之外还过作用域，而这里要找的恰恰是
     * 一部「谁的作用域里都没有」的片子。超管全通，直接按 id 取行。
     */
    if (method === 'POST' && seg[1] === 'films' && seg[2] && seg[3] === 'restore' && !seg[4]) {
      if (!isSuper(me)) return json(res, { error: '只有超管能恢复被删的工程' }, 403)
      const id = decodeURIComponent(seg[2])
      const row = films.raw(id)
      if (!row) return json(res, { error: '这部片库里没有 —— 软删上线之前删掉的行是真删了，恢复不了' }, 404)
      if (row.deletedAt === 0) return json(res, { error: '这部片本来就没被删' }, 409)
      const r = films.restore(id)
      if (!r) return json(res, { error: '恢复失败' }, 500)
      const u = r.film.ownerSub ? users.get(r.film.ownerSub) : null
      return json(res, {
        restored: r.film.id,
        title: r.film.title,
        // 重名改过名要说出来 —— 片主回去找的是旧名字（`films.restore` 那段第 1 条）
        renamedFrom: r.renamedFrom,
        owner: u ? { sub: u.sub, name: u.name || u.username || u.sub.slice(0, 8) } : null,
      })
    }

    /**
     * DELETE /api/films/:id/purge —— **真删**。用户 2026-09-02 要的那颗「永久删除」。
     *
     * 跟软删（`DELETE /api/films/:id`）差的不是程度，是**能不能回头**：
     * 那一条盖个戳，这一条把行、分镜、节点、边、产物记录一起 DELETE 掉（外键级联），
     * 再把 `data/films/<id>/` 连同云上那份删干净。按完谁也变不回来。
     *
     * 所以有**三道闸，一道比一道具体**：
     *
     * 1. `isSuper` —— 同 restore 那条口径，危险动作只有超管（`perm.ts` 文件头）。
     *    发了「回收站」页权限的管理员看得见、按不动。
     * 2. **只删回收站里的**（`deletedAt > 0`）。活着的片子按不动这条 ——
     *    永久删除必须是「先删进回收站，再决定要不要清」两步，
     *    一步到位的真删迟早会有人在影片墙上误点一次，而那一次没有下一次。
     * 3. **`?title=` 要跟片名一字不差**。这不是给界面加确认框（那一层界面自己也有），
     *    是**接口本身**得有第二把钥匙：CLI、脚本、莎莎都够得着这条路由，
     *    只靠 id 的话一次复制粘贴错行就是一部片没了。
     *
     * 在跑的时候仍然拦，理由同软删：网关那边的任务还在扣钱，结果回来得有个主。
     *
     * **墙上那块不跟着走。** `shares.filmId` 是 ON DELETE SET NULL，快照和它的图
     * 在 `data/shares/<分享id>/` 里自成一份（`share.ts` 文件头），删片删不着它 ——
     * 这是对的（别人复制走的模板不该因为作者清盘就碎掉），但**得说出来**，
     * 所以回包里带 `shareKept`，界面照着提醒去撤。
     */
    if (method === 'DELETE' && seg[1] === 'films' && seg[2] && seg[3] === 'purge' && !seg[4]) {
      if (!isSuper(me)) return json(res, { error: '只有超管能永久删除' }, 403)
      const id = decodeURIComponent(seg[2])
      const row = films.raw(id)
      if (!row) return json(res, { error: '这部片库里没有' }, 404)
      if (row.deletedAt === 0) {
        return json(res, { error: '这部片还在人家账号里 —— 永久删除只清回收站，先把它删进回收站' }, 409)
      }
      if (isFilmRunning(id)) return json(res, { error: '这部片正在跑，等它跑完再删' }, 409)
      if (url.searchParams.get('title') !== row.title) {
        return json(res, { error: `要把片名原样传进 ?title= 才删得动：「${row.title}」` }, 400)
      }
      // 清点在前：行一删，这些数就再也数不出来了，而日志和回包里得留下删掉的是多大一摊
      const inv = {
        nodes: nodes.list(id).length,
        shots: shots.list(id).length,
        ...artifacts.spend(id),
      }
      const share = shares.byFilm(id)
      const gone = await purgeFilmFiles(id)
      films.purge(id)
      const u = row.ownerSub ? users.get(row.ownerSub) : null
      console.log(
        `[purge] ${me.sub} 永久删除《${row.title}》(${id})：` +
        `${inv.nodes} 节点 / ${inv.shots} 镜 / ${inv.points} 点 / ${gone.files} 个文件 ${gone.bytes} 字节`,
      )
      return json(res, {
        purged: id,
        title: row.title,
        owner: u ? { sub: u.sub, name: u.name || u.username || u.sub.slice(0, 8) } : null,
        ...inv,
        ...gone,
        shareKept: share ? share.id : null,
      })
    }

    /**
     * POST /api/films/:id/copy —— 把这部片复制一份。`{ to }` 是收件人的 sub，不传就是自己。
     *
     * 用户 2026-09-02 要的两件事一条路由：「复制到自己」和
     * 「管理员把 A 作者的某个工程直接复制给 B 作者」—— 它们是同一个动作，
     * 差的只有收件人是不是我自己，没理由长成两条接口。
     *
     * **闸按收件人分，不按角色分**：
     *
     * - 给自己：源片能打开就行（`myFilm`，也就是自己的片；超管另算，那道门在 `myFilm` 里）。
     *   往自己账号里放东西不是危险动作，不该要超管。
     * - 给别人：`isSuper`。这是往**别人**账号里写一部片 —— 他下次刷新就多出一部没见过的工程，
     *   按「危险动作只有超管」那条口径（`perm.ts` 文件头）不该由页级勾选发出去。
     *   **2026-10-14 用户改口：「管理员复制工程的权限和超管一致」** —— 有「成员」页的管理员
     *   （工程页签跟这一页走）也能复制给任何账号，源片放宽到他在后台看得到的（`seen()`：
     *   受保护账号和超管的项目他本来就看不到，所以也复制不了）。删掉的片不放（超管才过 `films.get`）。
     *
     * 走的是分享那套快照（`copyFilm`），所以**缺什么是定死的**：资产绑定断开、
     * 运行状态和重抽历史不带、每张卡只带此刻显示的那一版。那些理由在 `share.ts`，
     * 这里回包把它们摆出来（`dropped`）让界面照实说 —— 复制完发现人物绑定没了，
     * 事先说过和事后发现是两件完全不同的事。
     *
     * 不花点数：一次生成都不跑，只是拷文件。
     */
    /**
     * /api/films/:id/access —— 「分享链接」的访问范围（2026-10-15：公开访问 / 仅自己可见，默认仅自己）。
     * GET 回现在是哪一档；POST {policy} 改，只有片主（或超管）能改，选了就生效、没有保存钮。链接固定是 /canvas?film=<id>。
     */
    if (seg[1] === 'films' && seg[2] && seg[3] === 'access' && !seg[4] && (method === 'GET' || method === 'POST')) {
      const film = myFilm(seg[2])
      if (!film) return json(res, { error: '影片不存在' }, 404)
      if (method === 'GET') return json(res, { policy: filmAccess.get(film.id) })
      const b = await readJson<{ policy?: unknown }>(req)
      if (b.policy !== 'public' && b.policy !== 'private') return json(res, { error: '范围只能是 public 或 private' }, 400)
      filmAccess.set(film.id, b.policy, me.sub)
      console.log(`[access] ${me.sub} 把《${film.title}》(${film.id}) 设成 ${b.policy}`)
      return json(res, { policy: filmAccess.get(film.id) })
    }

    if (method === 'POST' && seg[1] === 'films' && seg[2] && seg[3] === 'copy' && !seg[4]) {
      /* TV Show「查看制作过程」那张只读画布顶栏的「复制项目」（10-15）：它是作品快照摊出来的预览工程，
         走 TV Show 那条复制（计数、副本指 shares/），必须排在下面「公开的片」前面 —— 不然会按普通公开片整份重拷文件 */
      const previewOf = previewShareOf(decodeURIComponent(seg[2]))
      if (previewOf) {
        const r = copyShare(previewOf, me)
        return json(res, r.body, r.status)
      }
      const copyAny = isSuper(me) || canPage(me, 'people')
      const viewed = copyAny ? films.resolve(decodeURIComponent(seg[2]), scopeOf(me, true)) : null
      // 公开访问的片（分享链接，10-15）：登录的人都能整份复制回自己名下（只能给自己）
      const shared = filmAccess.isPublic(decodeURIComponent(seg[2])) ? films.get(decodeURIComponent(seg[2])) : null
      const film = myFilm(seg[2]) ?? (viewed && seen(viewed, me) ? viewed : null) ?? shared
      if (!film) return json(res, { error: '影片不存在' }, 404)
      const b = await readJson<{ to?: unknown }>(req)
      const to = typeof b.to === 'string' && b.to.trim() ? b.to.trim() : me.sub
      if (to !== me.sub && !copyAny) {
        return json(res, { error: '只有管理员能把工程复制到别人账号里' }, 403)
      }
      const dest = users.get(to)
      if (!dest) return json(res, { error: '这个账号不在' }, 404)
      const copy = await copyFilm(film, dest.sub)
      console.log(`[copy] ${me.sub} 复制《${film.title}》→ ${dest.sub} 的《${copy.title}》(${copy.id})`)
      return json(res, {
        film: copy,
        to: { sub: dest.sub, name: dest.name || dest.username || dest.sub.slice(0, 8) },
        // 快照本来就不带的那几样，逐条说出来（`share.ts` 文件头有为什么）
        dropped: ['资产绑定（人物 / 场景 / 道具 / 风格）', '运行状态与重抽历史', '成片'],
      }, 201)
    }

    /**
     * /api/films/:id/share —— 把这部片分享到首页，或者更新 / 撤下。
     *
     * 三件事共用一条路由，因为回答的是同一个问题「这部片在墙上是什么状态」：
     *   GET    现在挂着没有（画布那颗按钮据此写「分享到首页」还是「更新分享」）
     *   POST   挂上去 / 把新快照顶上去
     *   DELETE 撤下
     *
     * 分享的是**快照**不是活项目（`share.ts` 文件头），所以 POST 一次就是拷一次图，
     * 慢是应该的 —— 快的那个做法是让墙上那块指着作者的目录，那等于别人一打开就是 403。
     */
    /*
     * 发布到 TV Show（2026-10-13 用户拍板，原来那条「POST 一次就把整张画布拍成快照、同一个 id 覆盖更新」整个换掉）：
     * - 作者 / 管理员在发布面板里挑：展示哪几条视频（成片或视频卡，1–9 条，按顺序）、封面（画布里的图，或前端裁好上传的）、
     *   标题简介、开不开放「用这个模板」；
     * - **每次都是新的一条**：已上架的不改 ——「要么撤掉要么上新，不存在替换」。还没上架的（待审 / 驳回）可以 replaces 掉重发；
     * - 管理员能代发（所有管理员，不要用户同意，直接上架，publishedBy 记是谁）；管理员发的、所有者名下的片直接上架，成员自己发的进审核；
     * - 管理员「调整后通过」= 带 replaces 重发那条待审的，记 reviewedBy + 「调整了什么」。
     * 谁能发：片主（mine），或者任何看得到这部片的管理员（seen：受保护账号的片对管理员本来就看不见）。
     */
    if (seg[1] === 'films' && seg[2] && (seg[3] === 'share' || seg[3] === 'share-options' || seg[3] === 'shares') && !seg[4]) {
      const film = films.get(decodeURIComponent(seg[2]))
      const perm = permOf(me)
      // 有审核页的管理员也行：审核台看得到所有人的投稿，「调整后通过」不该因为作者不在他的管理范围里就打不开
      if (!film || film.deletedAt || !(mine(film, me) || (perm.super || (perm.admin && (seen(film, me) || canPage(me, 'review')))))) return json(res, { error: '影片不存在' }, 404)
      const ownerSub = film.ownerSub ?? users.owner()?.sub ?? null
      const onBehalf = ownerSub !== me.sub
      const direct = perm.super || perm.admin || !film.ownerSub || film.ownerSub === users.owner()?.sub
      const light = (x: Share) => ({ id: x.id, title: x.title, cover: x.cover, status: x.status, reviewNote: x.reviewNote, createdAt: x.createdAt, videos: x.videos.length, template: x.template, publishedBy: x.publishedBy })

      if (method === 'GET' && seg[3] === 'share') return json(res, { shares: shares.listByFilm(film.id).map(light) })
      if (method === 'GET' && seg[3] === 'share-options') {
        const owner = ownerSub ? users.get(ownerSub) : null
        const c = shareCandidates(film.id)
        /* ext：这条视频用到的外站素材（链接导入落的卡带着出处），发布弹窗选中它时提醒一句「含外站素材」（10-28：提醒，不拦） */
        const strip = (x: ShareCandidate) => {
          const ext = x.kind !== 'image' && x.nodeId ? externalSourcesOf(x.nodeId) : []
          return { path: x.path, title: x.title, kind: x.kind, nodeId: x.nodeId, canvasId: x.canvasId, ...(ext.length ? { ext } : {}) }
        }
        return json(res, {
          film: { id: film.id, title: film.title, logline: film.logline, cover: film.cover, owner: owner ? { sub: owner.sub, name: owner.name || owner.username } : null },
          onBehalf, direct, maxVideos: 9,
          cuts: c.cuts.map(strip), videos: c.videos.map(strip), images: c.images.map(strip),
          shares: shares.listByFilm(film.id).map(light),
          activities: TV_ACTIVITIES,
        })
      }
      if (method === 'POST' && seg[3] === 'shares') {
        const b = await readJson<{ videos?: unknown; cover?: unknown; title?: unknown; logline?: unknown; template?: unknown; replaces?: unknown; adjusted?: unknown; social?: unknown; activity?: unknown; track?: unknown }>(req)
        /*
         * **同一次发布只出一条**（2026-10-15，生产上《来电以后 · MV》两分半里出了 4 条）。
         * 前端每次打开发布弹窗配一个幂等键，连点、出错后再点、api() 超时自动重发，带的都是它；
         * 这里拿它算出固定的作品 id：已经发成了就回那一条，还在打包就等那一单。
         * 必须排在「要替换的那条」校验前面 —— 第一单成功时已经把被替换的那条删了，重发走校验会报「不在了」。
         * 下面到 sharePublishing.set 之间没有 await，同一进程里两发不会都走过这道检查。
         */
        const pubId = idempotentId(req, me.sub, 'share-create')
        if (pubId) {
          const done = shares.get(pubId)
          if (done) return json(res, { share: done, replayed: true }, 201)
          const running = sharePublishing.get(pubId)
          if (running) { const r = await running; return json(res, r.body, r.status) }
        }
        const c = shareCandidates(film.id)
        const byPath = new Map([...c.cuts, ...c.videos].map((x) => [x.path, x]))
        /* 表单上「选择视频 → 本地上传」（10-15）：本人刚传上来的视频也算候选，跟封面同一条口子 ——
           只认 uploads/<自己>/ 下面、盘上真有的视频文件，别人目录里的拿不进公开的 shares/ */
        const uploaded = (p: string): ShareCandidate | undefined => {
          if (!p.startsWith('uploads/' + me.sub + '/') || p.includes('..') || !/\.(mp4|mov|webm|m4v)$/i.test(p)) return undefined
          if (!present(p)) return undefined // 本机只做临时中转：已传上云、本机删了的也算
          return { path: p, title: basename(p).replace(/\.[^.]+$/, '') || '上传的视频', kind: 'video', nodeId: '', canvasId: null, x: 0, y: 0 }
        }
        const want = Array.isArray(b.videos) ? b.videos.filter((x): x is string => typeof x === 'string') : []
        if (!want.length) return json(res, { error: '至少选一条视频' }, 400)
        if (want.length > 9) return json(res, { error: '最多选 9 条视频' }, 400)
        if (new Set(want).size !== want.length) return json(res, { error: '同一条视频选了两次' }, 400)
        const picks = want.map((p) => byPath.get(p) ?? uploaded(p))
        if (picks.some((x) => !x)) return json(res, { error: '有一条视频不在这部片里了，刷新一下重新选' }, 400)
        const cover = typeof b.cover === 'string' ? b.cover : ''
        const coverOk = c.images.some((x) => x.path === cover) ||
          (cover.startsWith('uploads/' + me.sub + '/') && !cover.includes('..') && /\.(png|jpe?g|webp)$/i.test(cover))
        if (!coverOk) return json(res, { error: '封面要从画布里选，或者上传一张图' }, 400)
        const title = typeof b.title === 'string' ? b.title.replace(/\s+/g, ' ').trim() : ''
        if (!title || [...title].length > 40) return json(res, { error: '标题 1–40 个字' }, 400)
        const logline = typeof b.logline === 'string' ? b.logline.trim().slice(0, 200) : ''
        const template = b.template !== false
        const meta = checkShareMeta(b, template)
        if ('error' in meta) return json(res, { error: meta.error }, 400)
        // 重发一条还没上架的（作者「去修改」/ 管理员「调整后通过」）。已上架的不许：要换就撤掉再发
        let old: Share | null = null
        if (typeof b.replaces === 'string' && b.replaces) {
          old = shares.get(b.replaces)
          if (!old || old.filmId !== film.id) return json(res, { error: '要替换的那条不在了' }, 404)
          if (old.status === 'approved') return json(res, { error: '已上架的作品不能改，要换就先撤掉再发一条新的' }, 409)
          if (!(mine(old, me) || canPage(me, 'review') || perm.admin)) return json(res, { error: '这条不是你的' }, 403)
        }
        const adjusting = Boolean(old && old.status === 'pending' && (perm.super || perm.admin) && (old.ownerSub ?? users.owner()?.sub) !== me.sub)
        const ADJ = ['封面', '视频', '标题', '简介', '模板']
        const adjusted = Array.isArray(b.adjusted) ? b.adjusted.filter((x): x is string => typeof x === 'string' && ADJ.includes(x)) : []
        const id = pubId ?? randomUUID()
        const job = (async (): Promise<{ status: number; body: unknown }> => {
          let packed
          try { packed = await packShare({ film, id, picks: picks as ShareCandidate[], coverRel: cover, template }) }
          catch (err) { return { status: 400, body: { error: err instanceof Error ? err.message : '打包失败' } } }
          // 热交接那几秒新老两个进程可能各接到一发同 key 的：后落库的那个直接回先到的那条
          const raced = shares.get(id)
          if (raced) return { status: 201, body: { share: raced, replayed: true } }
          const share = shares.create({
            id, filmId: film.id, ownerSub: film.ownerSub, title, logline, cover: packed.cover, snapshot: packed.snapshot,
            nodeCount: packed.nodeCount, shotCount: packed.shotCount, videos: packed.videos, template,
            // 管理员调整的是作者投的稿：作者还是作者，不算代发；记成「谁审的、调整了什么」
            publishedBy: onBehalf && !adjusting ? me.sub : null,
            status: direct ? 'approved' : 'pending',
            reviewedBy: adjusting ? me.sub : null,
            reviewNote: adjusting ? (adjusted.length ? '管理员调整了：' + adjusted.join('、') : '管理员调整后通过') : '',
          })
          shareMeta.set(id, meta)
          if (old) shares.remove(old.id)
          // 悬停预览：选中的那几条按顺序转 480p HLS，故意不 await（同原来那条：先上墙，转好了下次刷新就播）
          void makeHls(packed.videos.map((v) => resolve(config.dataDir, v.path)), id)
          console.log(`[share] ${me.sub} 发布《${title}》→ ${id}：${packed.videos.length} 条视频、模板${template ? '开' : '关'}` +
            `（${share.status === 'approved' ? '直接上架' : '待审'}${share.publishedBy ? '，管理员代发' : ''}${adjusting ? '，调整后通过' : ''}${old ? '，替换 ' + old.id : ''}）`)
          return { status: 201, body: { share } }
        })()
        sharePublishing.set(id, job)
        try { const r = await job; return json(res, r.body, r.status) } finally { sharePublishing.delete(id) }
      }
      return json(res, { error: '不支持的方法' }, 405)
    }

    /**
     * GET /api/shares —— 首页那面墙。**不分作用域**：分享出来的东西就是给所有人看的。
     * 作者名要一起给 —— 一墙没有署名的片子，人分不清哪块是自己的。
     *
     * 墙上只挂**审核通过**的，外加**自己投的**（不管什么状态）——
     * 作者得看得见自己那块卡在待审还是被驳回了，否则他只会以为分享按钮坏了。
     * `?queue=1` 是所有者的待审队列，成员管理台用它。
     */
    if (method === 'GET' && seg[1] === 'shares' && !seg[2]) {
      const ownerName = () => {
        const o = users.owner()
        return o ? o.name || o.username || o.sub.slice(0, 8) : '所有者'
      }
      const queue = url.searchParams.get('queue') === '1'
      if (queue && !canPage(me, 'review')) return json(res, { error: '没有「审核」这一页的权限' }, 403)
      const liked = shares.likedBy(me.sub)
      const featured = shareFeatured.ranks()
      return json(res, shares.list()
        .map((s) => {
          const u = s.ownerSub ? users.get(s.ownerSub) : users.owner()
          return {
            ...s,
            mine: (s.ownerSub ?? users.owner()?.sub ?? null) === me.sub,
            author: u ? u.name || u.username || u.sub.slice(0, 8) : ownerName(),
            // 详情页作者那一栏的头像（10-15 详情页改版）。没有就是空串，前端画首字
            avatar: u?.picture || '',
            // 精选推荐里排第几（0 起），不是精选就是 null —— 详情页右栏、审核页「设为精选」都读它
            featured: featured.get(s.id) ?? null,
            /*
             * 悬停预览片的主清单，没转好就是 null，卡就安静地停在封面
             * （用户 2026-08-27 拍的板）。一次 existsSync，六块墙不值得为它落一列库 ——
             * 加一列就要在生产库上跑迁移，而 `db/index.ts` 顶层就开真库跑（CLAUDE.md 那条坑）。
             */
            hls: hlsReady(s.id),
            // 我点过没有。心是亮是暗，跟 likes 那个总数是两件事
            liked: liked.has(s.id),
            // 代发的管理员（10-13）：作者在「我分享的」里看得见「管理员代发」，审核台也要知道
            publisher: s.publishedBy ? (users.get(s.publishedBy)?.name || '管理员') : null,
            // 发布表单上的社媒链接 / 活动（10-15）：审核台和作者自己「去修改」时要看得到、带得回去
            ...shareMeta.get(s.id),
          }
        })
        // 审核台：别人投的全部 + 自己已上架的（10-15：要能把自己发的也设为精选；自己待审的照旧不进，免得自己审自己）
        .filter((s) => (queue ? !s.mine || s.status === 'approved' : s.status === 'approved' || s.mine)))
    }

    /**
     * POST /api/shares/:id/feature —— 精选推荐（详情页右栏）。
     * `{on: true|false}` 设为 / 取消精选；`{move: -1|1}` 在精选里往前 / 往后挪一位。有审核页的才按得动。
     * 只有已上架的能设精选：推荐栏是给所有人看的，挂一条待审的等于绕过审核上墙。
     */
    if (method === 'POST' && seg[1] === 'shares' && seg[2] && seg[3] === 'feature' && !seg[4]) {
      if (!canPage(me, 'review')) return json(res, { error: '没有「审核」这一页的权限' }, 403)
      const share = shares.get(decodeURIComponent(seg[2]))
      if (!share) return json(res, { error: '这份分享不在了' }, 404)
      const b = await readJson<{ on?: unknown; move?: unknown }>(req)
      if (b.move === -1 || b.move === 1) shareFeatured.move(share.id, b.move)
      else if (typeof b.on === 'boolean') {
        if (b.on && share.status !== 'approved') return json(res, { error: '上架了才能设为精选' }, 409)
        shareFeatured.set(share.id, b.on, me.sub)
      } else return json(res, { error: '要 {on: true|false} 或 {move: -1|1}' }, 400)
      return json(res, { featured: shareFeatured.ranks().get(share.id) ?? null })
    }

    /**
     * POST /api/shares/:id/review —— 通过 / 驳回。只有所有者按得动。
     *
     * 驳回不删这一行：作者要看得见「被驳回了、为什么」，才知道改哪儿再投；
     * 而且他手上那部片还在，行删了他一按更新又是一条新记录，两边都糊涂。
     */
    if (method === 'POST' && seg[1] === 'shares' && seg[2] && seg[3] === 'review') {
      if (!canPage(me, 'review')) return json(res, { error: '没有「审核」这一页的权限' }, 403)
      const id = decodeURIComponent(seg[2])
      if (!shares.get(id)) return json(res, { error: '这份分享不在了' }, 404)
      const body = await readJson<{ action?: string; note?: string }>(req)
      const pass = body.action === 'approve'
      if (!pass && body.action !== 'reject') return json(res, { error: '只能是 approve 或 reject' }, 400)
      const share = shares.review(id, pass ? 'approved' : 'rejected', me.sub, body.note ?? '')
      console.log(`[share] ${pass ? '通过' : '驳回'}《${share?.title}》${id}`)
      return json(res, { share })
    }

    /**
     * POST /api/shares/:id/like —— 墙上那颗 ♡，**一下切一次**（点亮的心再点一下就灭）。
     *
     * 被赞的只有分享这一种，所以不带「被赞对象类型」这类字段 ——
     * 多一个字段就是多一处能填错的地方。
     *
     * 自己给自己点赞不拦：墙上第一块是所有者自己发的，拦了他连这颗心长什么样都看不到；
     * 而这个数不参与排序、不换钱，刷它没有收益。
     */
    if (method === 'POST' && seg[1] === 'shares' && seg[2] && seg[3] === 'like') {
      const id = decodeURIComponent(seg[2])
      const share = shares.get(id)
      if (!share) return json(res, { error: '这份分享不在了' }, 404)
      // 没过审的墙上根本没挂，这条挡的是「链接被人拿到了」，同 copy 那条
      if (share.status !== 'approved' && !mine(share, me)) {
        return json(res, { error: '这份分享还没通过审核' }, 403)
      }
      return json(res, shares.toggleLike(id, me.sub))
    }

    /**
     * DELETE /api/shares/:id —— 从墙上撤下。
     *
     * 和上面 `films/:id/share` 那条 DELETE 是同一件事的两个入口，两条都要有：
     * 源项目删了之后 `filmId` 变 null（`Share` 的注释），那时候按片子根本找不到这一行，
     * 而墙上那块还挂着 —— 只留影片入口就等于撤不下来了。首页卡上那颗「撤下」走的是这条。
     */
    if (method === 'DELETE' && seg[1] === 'shares' && seg[2] && !seg[3]) {
      const id = decodeURIComponent(seg[2])
      const share = shares.get(id)
      if (!share) return json(res, { error: '这份分享不在了' }, 404)
      /* 审核台：被驳回的那条管理员能删（10-15 用户要的）—— 驳回后它只是一行作者自己看得见的记录，留着只占审核台的地方。
         待审 / 已上架的不归这条：待审的该审，已上架的用「下墙」 */
      const reviewerDrop = share.status === 'rejected' && canPage(me, 'review')
      if (!mine(share, me) && !reviewerDrop) return json(res, { error: '这不是你分享的' }, 403)
      shares.remove(id)
      if (!mine(share, me)) console.log(`[share] ${me.sub} 删掉了被驳回的《${share.title}》(${id})`)
      return json(res, { deleted: id, copies: share.copies, filesKept: `data/shares/${id}` })
    }

    /**
     * POST /api/shares/:id/copy —— 「用这个模板」。
     *
     * 在**我自己**名下建一部新片，名字 `<原名> - 副本`，然后把快照灌进去。
     * 复制的是快照，跟作者的项目从这一刻起没有任何关系 —— 他改他的，我改我的。
     *
     * 不花点数：图是现成的，一次生成都不跑。
     */
    if (method === 'POST' && seg[1] === 'shares' && seg[2] && seg[3] === 'copy') {
      const r = copyShare(decodeURIComponent(seg[2]), me)
      return json(res, r.body, r.status)
    }

    /**
     * POST /api/shares/:id/preview —— 详情页「查看制作过程」（只读预览）。
     * 第一次点时把作品快照摊成一部公开的只读预览工程（domain/tvshow-preview.ts），以后都回同一部；
     * 前端拿 filmId 开只读画布（分享链接那一套）。审核口径跟「用这个模板」一样：没过审的只有作者能看。
     */
    if (method === 'POST' && seg[1] === 'shares' && seg[2] && seg[3] === 'preview' && !seg[4]) {
      const share = shares.get(decodeURIComponent(seg[2]))
      if (!share) return json(res, { error: '这份分享不在了' }, 404)
      if (!share.template) return json(res, { error: '作者没有公开这个作品的画布' }, 403)
      if (share.status !== 'approved' && !mine(share, me)) return json(res, { error: '这份分享还没通过审核' }, 403)
      try {
        const film = ensurePreview(share)
        return json(res, { filmId: film.id })
      } catch (err) {
        return json(res, { error: err instanceof Error ? err.message : '打不开' }, 404)
      }
    }

    // ---------------------------------------------------------------- Skill

    /**
     * Skill 这一套接口：
     *
     *   GET    /api/skills
     *   GET    /api/skills?slash=1&q=
     *   GET    /api/skills/:id
     *   POST   /api/skills
     *   PATCH  /api/skills/:id
     *   DELETE /api/skills/:id
     *   POST   /api/skills/:id/publish
     *   POST   /api/skills/:id/use
     *   POST   /api/skills/:id/validate
     *   POST   /api/skills/:id/optimize
     *
     * 还有一条 `POST /api/skills/:id/instantiate` —— **把工作流型 Skill 的节点图
     * 真摆到一部片上**。Agent 能建节点（`apply_ops`），而「工作流 Skill 存的是节点图」这个形状
     * 要是没有一个落地入口，用户自己的 AI 就只能自己去拼 `POST /api/films/:id/graph`。
     *
     * 归属和可见性一套三句话，下面每条都照这个判：
     *   - **看得见** = 内置 ∪ 别人公开的 ∪ 自己的（`skills.list` 的 WHERE）
     *   - **改得动 / 删得掉** = 自己的，而且不是内置
     *   - **收藏 / 用量** 记在人头上，谁看得见就记得了
     */
    if (seg[1] === 'skills') {
      /** 卡片上要署名 —— 一墙没有作者的 Skill 分不清哪条是自己的（同 shares 那条） */
      const authorOf = (skill: Skill): string => {
        if (skill.kind === 'guidance' && skill.builtin) return 'PopxTV 官方指导'
        if (isOfficialTextSkill(skill)) return 'PopxTV 官方'
        if (isMinimaxSkill(skill)) return 'MiniMax H3 官方'
        if (isOssSkill(skill)) return ossAuthor(skill) ?? '开源'
        const u = skill.ownerSub ? users.get(skill.ownerSub) : null
        if (u) return u.name || u.username || u.sub.slice(0, 8)
        return skill.ownerSub ? skill.ownerSub.slice(0, 8) : 'PopxTV 内置'
      }
      const fav = skills.favSet(me.sub)
      const deco = (s: Skill) => ({
        ...s,
        author: authorOf(s),
        mine: (s.ownerSub ?? users.owner()?.sub ?? null) === me.sub,
        fav: fav.has(s.id),
        /** 图纸有多大。列表不发 `graph` 全文（内置那批一条几百字节，一屏 20 条就白传了） */
        ops: Array.isArray(s.graph) ? s.graph.length : 0,
      })
      /**
       * 列表不带图纸原文和提示词全文，详情才带 —— 面板一行只显示名字和一句描述。
       *
       * 三字段契约那三栏也留给详情。
       * 一行 400 字 × 三栏 × 一屏 50 条 = 白传 60KB，而面板一行根本放不下。
       */
      const lean = (s: Skill) => {
        const { graph, guidance, prompt, params, scenario, needs, yields, ...rest } = deco(s)
        // 导演卡面悬停那张气泡要念「擅长什么」，指导型的 scenario 一并下发（只有九条，几百字节）
        return { ...rest, prompt: prompt.slice(0, 120), ...(s.kind === 'guidance' ? { scenario } : {}) }
      }
      /** 能不能改 / 删。内置那批谁都动不了，想改就「另存为我的」 */
      const editable = (s: Skill) => s.builtin === 0 && mine(s, me)
      /** 看得见吗。找不到和看不见都回同一句，不泄漏「这个 id 存在」 */
      const visible = (s: Skill | null): s is Skill =>
        Boolean(s) && (s!.builtin === 1 || s!.visibility === 'public' || mine(s!, me))
      /**
       * 「AI 优化」那一发（只回一份新的 markdown）。只回不存，同下面图纸那版的口径：
       * 让模型直接改掉用户的东西，等于拿模型的猜测替换了他写的那份。花 token 不花生成点数，canSpend 照过。
       */
      const optimizeTextSkill = async (c: SkillTextContent, want: string, ref: string | null) => {
        if (!config.llmReady) return json(res, { error: '这套部署没配 LLM，优化用不了' }, 503)
        const ok = canSpend(me, undefined, 'llm')
        if (!ok.ok) return json(res, { error: ok.reason }, 402)
        if (!firstTime(req, me.sub)) return json(res, { skipped: '这一下已经算过了' })
        const r = await respond({
          instructions: SKILL_TEXT_OPTIMIZE,
          text: [
            `名称：${c.name || '（空）'}`, `一句话介绍：${c.description || '（空）'}`,
            `使用场景：${c.useScenario || '（空）'}`, `如何使用：${c.inputType || '（空）'}`, `输出内容：${c.outputContent || '（空）'}`,
            '', '现在的 SKILL.md：', c.markdown, want.trim() ? `\n他额外的要求：${want.trim().slice(0, 300)}` : '',
          ].join('\n'),
          schema: { name: 'skill_text_optimize', schema: { type: 'object', additionalProperties: false, required: ['markdown'], properties: { markdown: { type: 'string' } } } },
          maxOutputTokens: 6000,
        })
        llmSpend.add({
          sub: me.sub, kind: 'skill_optimize', sessionId: null, ref, model: r.pricing.model,
          inputTokens: r.usage.inputTokens, outputTokens: r.usage.outputTokens,
          cachedTokens: r.usage.cachedTokens, cacheWriteTokens: r.usage.cacheWriteTokens,
          yuan: r.yuan, points: r.points,
          latencyMs: r.timing.latencyMs, attempts: r.timing.attempts, routeGroup: r.timing.routeGroup,
        })
        let md = ''
        try { md = String((JSON.parse(r.text) as { markdown?: unknown }).markdown ?? '') } catch { /* 下面一句说清 */ }
        if (!md.trim()) return json(res, { error: '模型没交回能用的内容，这一发的 token 已经花了', points: r.points }, 502)
        console.log(`[skill] ${me.sub} 优化文字型《${c.name}》：${c.markdown.length} → ${md.length} 字，${r.points} 点`)
        return json(res, { markdown: md.slice(0, 20000), saved: false, points: r.points, model: r.pricing.model })
      }

      if (method === 'GET' && !seg[2]) {
        const q = (url.searchParams.get('q') ?? '').trim().slice(0, 60)
        const tab = url.searchParams.get('tab') ?? ''
        /**
         * `slash=1` 是**窄补全**那一条：一次 20 条、只要名字和 slug。
         * 用 GET —— 只读的东西走 POST 只会让写闸和缓存都跟着别扭。
         */
        const slash = url.searchParams.get('slash') === '1'
        // 2026-10-01 图纸型下线：哪个页签都只列文字型 + 官方指导型（老图纸还在库里，不删，只是谁都看不见了）
        const KINDS: SkillKind[] = ['text', 'guidance']
        const rows = tab === 'mine'
          ? skills.mine(me.sub, KINDS)
          : tab === 'fav'
            ? skills.favorites(me.sub, KINDS)
            : skills.list(me.sub, {
              q,
              category: url.searchParams.get('category') ?? undefined,
              limit: slash ? 20 : Math.min(120, Number(url.searchParams.get('limit')) || 50),
              kinds: KINDS,
            })
        let hit = tab && q
          ? rows.filter((s) => (s.name + s.slug + s.blurb).toLowerCase().includes(q.toLowerCase()))
          : rows
        /**
         * `surface=panel` 是画布 Agent 输入框上那颗 Skill 键点开的下拉（2026-09-23 用户拍板）：
         * 那儿只列**导演**（内置的指导型）和用户自己的 Skill，我们上架的 17 条玩法工作流
         * （三视图 / 九宫格 / 25 宫格分镜…）不再出现 —— 它们还在库里、大库和 HTTP 默认清单
         * 照旧列、`/xxx` 玩法前缀照旧认，只是从这一处下拉里拿掉。
         * 只作用在「通用」页签：收藏是用户自己点的星，他收了一条玩法就该看见。
         */
        if (url.searchParams.get('surface') === 'panel' && !tab) {
          // MiniMax H3 官方那 9 条（10-15）也是内置文字型，但它们不是玩法副本，跟两位官方指导一样留在下拉里，按官方仓库的顺序排在后面
          // PopxTV 自己写的官方文字型（10-17，official-text-skills.ts）同理，排在两位官方指导和 MiniMax 中间
          // 开源许可的第三方（10-21 起，oss-skills.ts）同理，排在官方文字型和 MiniMax 中间
          hit = hit.filter((s) => !(s.builtin === 1 && s.kind !== 'guidance' && !isMinimaxSkill(s) && !isOfficialTextSkill(s) && !isOssSkill(s)))
          const rank = (s: Skill) => (s.kind === 'guidance' && s.builtin ? 0 : isOfficialTextSkill(s) ? 1 : isOssSkill(s) ? 2 : isMinimaxSkill(s) ? 3 : 4)
          const within = (a: Skill, b: Skill) => (rank(a) === 1 ? officialTextOrder(a) - officialTextOrder(b) : rank(a) === 2 ? ossOrder(a) - ossOrder(b) : rank(a) === 3 ? minimaxOrder(a) - minimaxOrder(b) : 0)
          hit = hit.map((s, i) => ({ s, i })).sort((x, y) => rank(x.s) - rank(y.s) || within(x.s, y.s) || x.i - y.i).map((x) => x.s)
        }
        if (slash) {
          return json(res, hit.slice(0, 20).map((s) => ({
            id: s.id, slug: s.slug, name: s.name, kind: s.kind, output: s.output, builtin: s.builtin, cover: s.cover,
          })))
        }
        return json(res, {
          categories: SKILL_CATEGORIES,
          items: hit.map(lean),
        })
      }

      /**
       * POST /api/skills —— 建一条。
       *
       * 图纸有两种来法：
       *   - `graph`: 直接给 op 数组（用户自己的 AI 走这条）
       *   - `fromFilm` (+ `nodeIds`): 从现有画布上扒下来（界面上「保存为 Skill」走这条）
       *
       * 不花钱：存一份图纸而已，一次生成都不跑。
       */
      if (method === 'POST' && !seg[2]) {
        /*
         * POST /api/skills —— 建一条**文字型**（2026-10-01 起只有这一种）。
         * 形状：name / description / useScenario / inputType / outputContent / resultType / markdown / files，
         * 五个必填 + SKILL.md 不能空，上限同编辑弹窗（skill-text.ts 的 TEXT_LIMITS）。不花钱。
         * 还带着 graph / fromFilm 来的是老写法（图纸型），回 410 说清楚，不悄悄建一条空的。
         */
        const b = await readJson<Record<string, unknown>>(req)
        if (b.graph !== undefined || b.fromFilm !== undefined || b.kind === 'workflow') return json(res, { error: WORKFLOW_GONE }, 410)
        const cov = await skillCoverIn(b.cover, me)
        if (cov.error) return json(res, { error: cov.error }, 400)
        const { value, errors } = normalizeTextContent({ ...b, cover: cov.cover ?? null }, true)
        const bad = blockingErrors(errors)
        if (bad.length) return json(res, { error: bad.join('；'), errors }, 400)
        const s = createTextSkill(me.sub, value, typeof b.slug === 'string' ? b.slug : undefined)
        console.log(`[skill] ${me.sub} 建文字型《${s.name}》/${s.slug}：SKILL.md ${value.markdown.length} 字 + ${value.files.length} 份文件`)
        return json(res, { skill: deco(s), content: textContentOf(s), notes: errors }, 201)
      }

      /*
       * POST /api/skills/optimize —— 编辑弹窗那颗「AI 优化」。
       * 收的是**弹窗里此刻的内容**（还没存的也行），只回一份改写过的 SKILL.md，不落库：用户在预览里看完点「确认」才替换。
       */
      if (method === 'POST' && seg[2] === 'optimize' && !seg[3]) {
        const b = await readJson<Record<string, unknown>>(req)
        const { value } = normalizeTextContent(b, false)
        if (!value.markdown.trim()) return json(res, { error: 'SKILL.md 是空的，没有可优化的内容' }, 400)
        return optimizeTextSkill(value, typeof b.want === 'string' ? b.want : '', null)
      }

      const sid = seg[2] ? decodeURIComponent(seg[2]) : ''
      /** id 或 slug 都认 —— 芯片带的是 id，`/` 菜单和用户自己的 AI 手写的是 slug */
      const skill = sid ? (skills.get(sid) ?? skills.bySlug(sid.replace(/^\//, ''))) : null
      // 图纸型下线：拿 id 找过来的老图纸一律 410（库里还在、不删）。只有本人删自己的那一条放行
      if (skill && skill.kind === 'workflow' && !(method === 'DELETE' && !seg[3] && editable(skill))) {
        return json(res, { error: WORKFLOW_GONE }, 410)
      }

      if (sid && !seg[3]) {
        if (method === 'GET') {
          if (!visible(skill)) return json(res, { error: '这条 Skill 不在了' }, 404)
          /**
           * 详情带三样列表里没有的：图纸原文、版本历史、以及**这套部署上跑不跑得起来**。
           * 最后那条是 `check()` —— 详情页正是人决定要不要用它的地方，
           * 「模型下架了」这件事在这儿说才来得及。
           */
          return json(res, {
            skill: deco(skill),
            // 文字型的全部内容（SKILL.md 原文 + 其余文件 + 三栏）—— 用户自己的 AI 拿它照着做，编辑弹窗拿它回填
            ...(skill.kind === 'text' ? { content: textContentOf(skill) } : {}),
            versions: editable(skill) ? skills.versions(skill.id) : [],
            check: skill.kind === 'text' ? null : await check(skill),
            editable: editable(skill),
          })
        }
        if (method === 'PATCH') {
          if (!visible(skill)) return json(res, { error: '这条 Skill 不在了' }, 404)
          if (!editable(skill)) {
            return json(res, {
              error: skill.builtin ? '内置 Skill 改不了。想改就先复制一份到自己名下' : '这不是你的 Skill',
            }, 403)
          }
          const b = await readJson<Record<string, unknown>>(req)
          /* 文字型：给哪几栏就改哪几栏，没给的沿用现在的，合起来再按保存的口径校一遍（五个必填 + SKILL.md） */
          if (skill.kind === 'text') {
            const cov = await skillCoverIn(b.cover, me)
            if (cov.error) return json(res, { error: cov.error }, 400)
            const { value, errors } = normalizeTextContent({ ...textContentOf(skill), ...b, ...('cover' in cov ? { cover: cov.cover } : {}) }, true)
            const bad = blockingErrors(errors)
            if (bad.length) return json(res, { error: bad.join('；'), errors }, 400)
            let next = updateTextSkill(me.sub, skill.id, value, typeof b.note === 'string' ? b.note : '')
            if (next && (b.visibility === 'public' || b.visibility === 'private') && b.visibility !== next.visibility) {
              next = skills.update(skill.id, { visibility: b.visibility }, b.visibility === 'public' ? '发布' : '撤下')
            }
            console.log(`[skill] ${me.sub} 改文字型《${next?.name}》→ v${next?.version}`)
            return json(res, { skill: next ? deco(next) : null, content: next ? textContentOf(next) : null, notes: errors })
          }
          const patch: Parameters<typeof skills.update>[1] = {}
          if (typeof b.name === 'string' && b.name.trim()) patch.name = b.name.trim().slice(0, 60)
          if (typeof b.blurb === 'string') patch.blurb = b.blurb.trim().slice(0, 120)
          // 三字段契约。这三栏**允许改成空字符串**（写错了要能删掉），
          // 所以判的是 typeof 而不是真值 —— 同 blurb 那条
          for (const k of ['scenario', 'needs', 'yields'] as const) {
            if (typeof b[k] === 'string') patch[k] = (b[k] as string).trim().slice(0, 400)
          }
          if (typeof b.prompt === 'string' && b.prompt.trim()) patch.prompt = b.prompt.trim()
          if (SKILL_CATEGORIES.includes(b.category as never)) patch.category = b.category as never
          if (b.output === 'image' || b.output === 'video') patch.output = b.output
          if (b.visibility === 'public' || b.visibility === 'private') patch.visibility = b.visibility
          if (Array.isArray(b.graph)) {
            if (!b.graph.length) return json(res, { error: '节点图不能改成空的' }, 400)
            patch.graph = b.graph
          }
          if (b.params && typeof b.params === 'object') patch.params = b.params as Record<string, unknown>
          if (!Object.keys(patch).length) return json(res, { error: '没有要改的东西' }, 400)
          const next = skills.update(skill.id, patch, typeof b.note === 'string' ? b.note : '')
          console.log(`[skill] ${me.sub} 改《${next?.name}》→ v${next?.version}`)
          return json(res, { skill: next ? deco(next) : null })
        }
        if (method === 'DELETE') {
          if (!visible(skill)) return json(res, { error: '这条 Skill 不在了' }, 404)
          if (!editable(skill)) {
            return json(res, { error: skill.builtin ? '内置 Skill 删不了' : '这不是你的 Skill' }, 403)
          }
          skills.remove(skill.id)
          /**
           * 用量和收藏不清：`skill_uses` / `skill_favorites` 有 `ON DELETE CASCADE`，
           * 库自己会带走。别人已经落地到自己画布上的那些节点**一个不动** ——
           * 图纸撤了，照图纸盖起来的房子还是人家的。
           */
          return json(res, { deleted: skill.id, name: skill.name })
        }
      }

      /**
       * POST /api/skills/:id/publish —— 上架 / 撤下。
       *
       * 和首页那面墙**不一样**：Skill 不走审核。墙上那块是**一部片的快照**（带图、带成片，
       * 撤下来追不回已经复制走的），而 Skill 是一张空图纸 + 一段提示词，
       * 谁用都得自己花自己的点数跑。风险不在同一个量级，所以不为它建第二套审核队列。
       */
      if (method === 'POST' && sid && seg[3] === 'publish') {
        if (!visible(skill)) return json(res, { error: '这条 Skill 不在了' }, 404)
        if (!editable(skill)) return json(res, { error: '只能发布自己的 Skill' }, 403)
        const b = await readJson<{ public?: unknown }>(req)
        const want = b.public === false ? 'private' : 'public'
        const next = skills.update(skill.id, { visibility: want }, want === 'public' ? '发布' : '撤下')
        console.log(`[skill] ${me.sub} ${want === 'public' ? '发布' : '撤下'}《${skill.name}》/${skill.slug}`)
        return json(res, { skill: next ? deco(next) : null })
      }

      /** POST /api/skills/:id/favorite —— 收藏页签那颗心。回的是「现在是收着还是没收」 */
      if (method === 'POST' && sid && seg[3] === 'favorite') {
        if (!visible(skill)) return json(res, { error: '这条 Skill 不在了' }, 404)
        return json(res, { fav: skills.toggleFav(skill.id, me.sub) })
      }

      /**
       * POST /api/skills/:id/use —— 用量回报。
       *
       * 大库卡片上那个 👥 就是这个数。**人数去重、次数累加**，理由在 `db/index.ts`：
       * 同一个人反复调一条 Skill 不该把它顶上热门榜。
       */
      if (method === 'POST' && sid && seg[3] === 'use') {
        if (!visible(skill)) return json(res, { error: '这条 Skill 不在了' }, 404)
        return json(res, skills.reportUse(skill.id, me.sub))
      }

      /**
       * POST /api/skills/:id/validate —— 这条 Skill 在**这套部署**上跑不跑得起来、大概几点。
       * 不花钱（只查清单不下单），所以不过 `canSpend`。
       */
      if (method === 'POST' && sid && seg[3] === 'validate') {
        if (!visible(skill)) return json(res, { error: '这条 Skill 不在了' }, 404)
        return json(res, await check(skill))
      }

      /**
       * POST /api/skills/:id/instantiate —— **把图纸摆到画布上**。
       *
       * 只建节点和连线，**一个节点都不跑** —— 摆完谁来按运行是人的决定。
       * 这条是「工作流 Skill = 节点图 + 参数 + 提示词」真正兑现的地方：
       * 用户自己的 Claude 拿 `GET /api/skills/<id>` 读到图纸，也可以完全不用这条、
       * 自己 `POST /api/films/<id>/graph` 把 op 摆下去 —— 两条路等价，这条只是省了他换 id 那一步。
       */
      if (method === 'POST' && sid && seg[3] === 'instantiate') {
        if (!visible(skill)) return json(res, { error: '这条 Skill 不在了' }, 404)
        if (skill.kind !== 'workflow') {
          return json(res, {
            error: skill.kind === 'text'
              ? '文字型 Skill 是一份说明书，不摆节点。GET /api/skills/<id> 读 content.markdown 照着做；画布 Agent 里挂上它就行。'
              : '指导型 Skill 不摆节点。请在画布 Agent 输入框里引用；启用后会持续作用于当前会话。',
          }, 400)
        }
        const b = await readJson<{ filmId?: unknown; x?: unknown; y?: unknown }>(req)
        const film = typeof b.filmId === 'string' ? myFilm(b.filmId) : null
        if (!film) return json(res, { error: '影片不存在' }, 404)
        ensureGraph(film.id)
        const at = { x: Number(b.x) || 0, y: Number(b.y) || 0 }
        const { ops, dropped } = instantiate(skill, at)
        if (!ops.length) {
          return json(res, { error: `这条 Skill 的图纸在这套部署上一个节点都摆不出来：${dropped.join('；')}` }, 400)
        }
        let undo: GraphOp[]
        try {
          undo = applyOps(film.id, ops)
        } catch (err) {
          return json(res, { error: err instanceof Error ? err.message : String(err) }, 400)
        }
        const used = skills.reportUse(skill.id, me.sub)
        const added = ops.filter((o) => o.op === 'addNode').map((o) => (o as { node: { id?: string } }).node.id)
        console.log(`[skill] ${me.sub} 落地《${skill.name}》→ ${film.id}：${added.length} 节点`)
        return json(res, {
          film: film.id, nodes: added, ops: ops.length, undo, dropped,
          users: used.users, uses: used.uses,
          // 摆完还得填素材、按运行，所以把提示词整段回给调用方（用户自己的 AI 照着往下做）
          prompt: skill.prompt, params: skill.params,
        }, 201)
      }

      /**
       * POST /api/skills/:id/optimize —— 让模型把这条 Skill 写得更好。
       *
       * **只回建议，不落库。** 落库要用户自己按保存（`PATCH`）——
       * 一条被反复调用的 Skill，让模型直接改掉它等于把用户的东西替换成了模型的猜测，
       * 而版本历史里那一版是「谁改的」都说不清。
       *
       * 花的是 token 不是生成点数。记账口径跟 Agent 那一路一致（`agent.ts` 的
       * `agentSessions.addSpend`）：LLM 那一发记在会话上，不开产物行 ——
       * 产物行必须挂在某一镜 / 资产 / 节点上（`artifacts.create` 的第一句），
       * 而这一发跟画布上任何一个节点都没关系。`canSpend` 还是要过：
       * 今日额度用完了就不该再花，哪怕只是一发小的。
       */
      if (method === 'POST' && sid && seg[3] === 'optimize') {
        if (!visible(skill)) return json(res, { error: '这条 Skill 不在了' }, 404)
        if (skill.kind === 'text') {
          const b = await readJson<{ want?: unknown; sessionId?: unknown }>(req)
          return optimizeTextSkill(textContentOf(skill), typeof b.want === 'string' ? b.want : '', skill.id)
        }
        if (skill.kind !== 'workflow') {
          return json(res, { error: '官方指导型 Skill 由 PopxTV 统一维护，不能用工作流提示词优化器修改' }, 400)
        }
        if (!config.llmReady) return json(res, { error: '这套部署没配 LLM，优化用不了' }, 503)
        const ok = canSpend(me, undefined, 'llm')
        if (!ok.ok) return json(res, { error: ok.reason }, 402)
        if (!firstTime(req, me.sub)) return json(res, { skipped: '这一下已经算过了' })
        const b = await readJson<{ want?: unknown; sessionId?: unknown }>(req)
        const want = typeof b.want === 'string' ? b.want.trim().slice(0, 300) : ''
        const r = await respond({
          instructions: [
            '你在帮人打磨一条「Skill」—— 一套可复用的影片做法，由**节点图 + 参数 + 提示词**三部分组成。',
            '你只改提示词那一部分，节点图和参数原样留着（它们是这条 Skill 的骨架，改了就不是同一条了）。',
            '好的 Skill 提示词长什么样：说清这条做法适合什么题材、每一步要盯住什么、',
            '哪些地方容易翻车。**不要**写成一段夸它自己的介绍，也不要写成一份操作手册目录。',
            '回一个 JSON：{"name","blurb","prompt"}。name 不超过 20 字，blurb 一行不超过 40 字。',
          ].join('\n'),
          text: [
            `Skill 名：${skill.name}`,
            `一句话：${skill.blurb || '（空）'}`,
            `分类：${skill.category}，产出：${skill.output === 'video' ? '视频' : '图片'}`,
            `节点图：${(skill.graph as unknown[]).length} 条 op，` +
            `节点类型有 ${[...new Set((skill.graph as { node?: { type?: string } }[])
              .filter((o) => o?.node?.type).map((o) => o.node!.type))].join('、') || '（空）'}`,
            '',
            '现在的提示词：',
            skill.prompt,
            want ? `\n用户额外的要求：${want}` : '',
          ].join('\n'),
          schema: {
            name: 'skill_optimize',
            schema: {
              type: 'object',
              additionalProperties: false,
              required: ['name', 'blurb', 'prompt'],
              properties: {
                name: { type: 'string' },
                blurb: { type: 'string' },
                prompt: { type: 'string' },
              },
            },
          },
          maxOutputTokens: 2000,
        })
        /*
         * 成本流水**排在解析之前**。下面那句解析失败会当场 return ——
         * 原来记账在它后面，于是「模型回了一坨非 JSON」那一路的钱花了但账没记，
         * 这正是最该留痕的一种（白烧的 token 才是要查的）。
         */
        llmSpend.add({
          sub: me.sub, kind: 'skill_optimize', sessionId: typeof b.sessionId === 'string' ? b.sessionId : null, ref: skill.id, model: r.pricing.model,
          inputTokens: r.usage.inputTokens, outputTokens: r.usage.outputTokens,
          cachedTokens: r.usage.cachedTokens, cacheWriteTokens: r.usage.cacheWriteTokens,
          yuan: r.yuan, points: r.points,
          latencyMs: r.timing.latencyMs, attempts: r.timing.attempts, routeGroup: r.timing.routeGroup,
        })
        let draft: { name?: string; blurb?: string; prompt?: string } = {}
        try {
          draft = JSON.parse(r.text) as typeof draft
        } catch {
          // token 已经烧掉了，照说实话：这一发的钱花了但没拿到能用的结果
          return json(res, { error: '模型回的不是合法 JSON，这一发的 token 已经花了', points: r.points }, 502)
        }
        if (typeof b.sessionId === 'string' && b.sessionId) {
          agentSessions.addSpend(b.sessionId, 0, r.points)
        }
        console.log(`[skill] ${me.sub} 优化《${skill.name}》：花了 ${r.points} 点`)
        return json(res, {
          draft: {
            name: (draft.name ?? skill.name).slice(0, 60),
            blurb: (draft.blurb ?? skill.blurb).slice(0, 120),
            prompt: draft.prompt ?? skill.prompt,
          },
          // 没保存，说清楚 —— 不然人以为按完这一下就已经改好了
          saved: false,
          points: r.points,
          model: r.pricing.model,
        })
      }
    }

    /**
     * 文字型 Skill 的草稿。只认本人。
     *   GET   /api/skill-drafts/:id         草稿 + 线上那一版的内容（改已有 Skill 的草稿才有，编辑弹窗「改动」比的就是它）
     *   PATCH /api/skill-drafts/:id         改草稿内容（不 strict：写到一半也能存）
     *   POST  /api/skill-drafts/:id/apply   保存进 Skill（{saveAs:'new'} = 另存为新 Skill）
     */
    if (seg[1] === 'skill-drafts' && seg[2]) {
      const d = skillDrafts.get(decodeURIComponent(seg[2]), me.sub)
      if (!d) return json(res, { error: '找不到这份草稿' }, 404)
      const online = d.skillId ? skills.get(d.skillId) : null
      const onlineContent = online && online.kind === 'text' && online.ownerSub === me.sub ? textContentOf(online) : null
      if (method === 'GET' && !seg[3]) return json(res, { draft: d, online: onlineContent })
      if (method === 'PATCH' && !seg[3]) {
        if (d.status === 'applied') return json(res, { error: '这份草稿已经保存过了，改正式那一条' }, 409)
        const b = await readJson<Record<string, unknown>>(req)
        const cov = await skillCoverIn(b.cover, me)
        if (cov.error) return json(res, { error: cov.error }, 400)
        const { value, errors } = normalizeTextContent({ ...(d.content ?? {}), ...b, ...('cover' in cov ? { cover: cov.cover } : {}) }, false)
        const next = skillDrafts.writeContent(d.id, me.sub, value)
        return json(res, { draft: next, notes: errors })
      }
      if (method === 'POST' && seg[3] === 'apply') {
        const b = await readJson<{ saveAs?: unknown }>(req)
        const r = applyDraft(me.sub, d.id, { saveAs: b.saveAs === 'new' ? 'new' : undefined })
        if (!r.ok) return json(res, { error: r.why }, 400)
        console.log(`[skill] ${me.sub} 草稿 ${d.id.slice(0, 8)} → ${r.created ? '新建' : '更新'}《${r.skill.name}》v${r.skill.version}`)
        return json(res, { skill: r.skill, created: r.created, savedAs: b.saveAs === 'new' ? 'create' : (r.created ? 'create' : 'update') })
      }
    }

    /**
     * PUT /api/films/:id/storyboard —— 一次写完整张分镜表。
     *
     * 给 agent 用的入口，对应 CLI 的 `pop storyboard set`。逐镜 POST 十几次也能跑，
     * 但那是让对方替我们绕路：分镜是一次想清楚的整体，中途失败留下半张表最难收拾。
     *
     * 两条要在文档里说清的行为（**这两条在阶段 4 改过，和以前不一样了**）：
     *   1. **按镜号就地改**，不是整表删了重建。第 3 镜还是第 3 镜，
     *      它已经出好的图和视频都留着 —— 只是这一行的内容变了，产物会被标成「脏」。
     *      改一个错别字不该让人重花几十块钱。
     *   2. **画布只补差额**，不再清空重铺。行变多了给新行长出那条链，
     *      行变少了把没了的那几镜的节点收走；用户手摆的位置、手写的文本、自己连的线一概不动。
     *
     * 为什么之前是「全删全铺」：那时行 id 撑不过一次写表，节点指向的镜头真的会消失。
     * 现在 id 撑得过去了（见 `domain/storyboard.ts`），这一刀就没有理由再挥了。
     */
    if (method === 'PUT' && seg[1] === 'films' && seg[2] && seg[3] === 'storyboard') {
      const film = myFilm(seg[2])
      if (!film) return json(res, { error: '影片不存在' }, 404)
      if (isFilmRunning(film.id)) return json(res, { error: '这部片正在跑，等它跑完再改分镜' }, 409)
      const body = await readJson<{ shots?: unknown }>(req)
      // 直接发数组也收，agent 两种写法都会出现
      const raw = Array.isArray(body) ? body : Array.isArray(body.shots) ? body.shots : null
      if (!raw) return json(res, { error: '请求体要是分镜数组，或 {"shots": [...]}' }, 400)
      if (!raw.length) return json(res, { error: '分镜数组是空的' }, 400)
      if (raw.length > 200) return json(res, { error: '一次最多 200 镜' }, 400)

      /**
       * 参考图同样要过 `safeRef` —— 整表写分镜是 AI 最常用的那个接口，
       * 逐镜 PATCH 拦住了而这里放行，等于把闸门装在了没人走的那道门上。
       * 不合格的一律置空而不是整表拒绝：一张参考图填错，不该让 12 镜白写。
       */
      const bad: string[] = []
      const r = applyStoryboard(film.id, raw as StoryboardInput[], {
        scope: filmScope(film),
        resolveRef: (p) => {
          const ok = safeRef(p, me)
          if (!ok) bad.push(p)
          return ok ?? ''
        },
      })
      if (!r.ok) {
        return json(
          res,
          {
            error: `分镜里引用了未登记的资产：${r.unknown.join('、')}`,
            unknown: r.unknown,
            known: r.known,
            hint: '先用 POST /api/assets 把角色 / 场景 / 道具建好，再写分镜',
          },
          400,
        )
      }
      // 被丢掉的参考图要说出来，不能静悄悄咽下去 —— AI 以为送进去了，出图不像还找不着原因
      return json(res, {
        shots: r.shots,
        graph: { nodes: nodes.list(film.id), edges: edges.list(film.id) },
        ...(bad.length
          ? { droppedReferenceImages: bad, warning: `这些参考图路径取不到，已经留空：${bad.join('、')}。先 POST /api/uploads 传上来，用它返回的 path` }
          : {}),
      })
    }


    /**
     * POST /api/films/:id/compose-prompts —— 付费档「智能合成」。
     *
     * 分镜行上那个「生成方式」开关的第二档。**免费那档一直是默认的**
     * （`domain/assembler.ts` 现拼），这条路是打一发模型，把某几镜的提示词
     * 写成**成品**：视频那条是七段式，里头有按秒分段、每段一条「禁止」负面清单、
     * 站位与朝向、可测量的量。
     *
     * 请求体：
     *   `{"shotNumbers": [1,2,3]}` —— 只合成这几镜；不给就是整部片
     *   `{"revert": true}` —— 反过来，把这几镜退回免费的拼接档（不花钱）
     *
     * 花的是 token 不是生成点数，记账走 `llmSpend`，**不开产物行** ——
     * 跟 `POST /api/prompt/expand` 同一条口径：这一发只是改了几句话，没出任何画面。
     * 所以跑完**画面还是旧的**，要落到画面上得再跑一次那几镜（那一步才是大钱）。
     */
    if (method === 'POST' && seg[1] === 'films' && seg[2] && seg[3] === 'compose-prompts') {
      const film = myFilm(seg[2])
      if (!film) return json(res, { error: '影片不存在' }, 404)
      if (!me) return json(res, { error: '先登录' }, 401)
      if (!config.llmReady) {
        return json(res, llmConfigurationError(), 503)
      }
      if (isFilmRunning(film.id)) return json(res, { error: '这部片正在跑，等它跑完再改提示词' }, 409)
      const b = await readJson<{
        shotNumbers?: unknown; revert?: unknown; merge?: unknown; agent?: unknown; sourceScriptNodeId?: unknown
      }>(req)
      const nums = (Array.isArray(b.shotNumbers) ? b.shotNumbers : [])
        .map((x) => Number(x)).filter((x) => Number.isFinite(x) && x > 0)
      const sourceScript = typeof b.sourceScriptNodeId === 'string'
        ? nodes.get(b.sourceScriptNodeId)
        : null
      if (b.sourceScriptNodeId != null
        && (!sourceScript || sourceScript.filmId !== film.id || sourceScript.type !== 'script')) {
        return json(res, { error: '指定的脚本卡不存在，或不属于当前项目' }, 400)
      }
      /*
       * 2026-09-24 起脚本卡的镜头存在卡上，合成走 POST .../script-compose（scriptCard.ts）。
       * 这条是片子分镜表的合成，不再回写脚本卡：原来那段回写会拿分镜表（跟卡已经无关）的空提示词
       * 把卡上合成好的那份盖掉。sourceScriptNodeId 照收照验（老前端、CLI 传了不报错），只是不动卡。
       */
      const syncScriptPrompts = (_stage: 'rows' | 'prompts') => {}

      if (b.revert === true) {
        const want = nums.length ? new Set(nums) : null
        const picked = shots.list(film.id).filter((s) => (want ? want.has(s.shotNumber) : true))
        const hit = picked.filter((s) => s.promptMode === 'ai')
        for (const s of hit) revertToAssemble(s)
        /*
         * 三个数（成功 / 跳过 / 失败）。原来只报「退回了哪几镜」。
         *
         * 三个数各自算什么：退完之后**现拼一遍**，拼得出东西的算成功，
         * 拼不出的算跳过（行上那几列全空）。
         * 失败恒 0 —— 拼接是本地纯函数，没有会失败的那一步。**报一个恒 0 的数不是凑数**：
         * 它是在说「这一档不会失败」，而这正是用户判断要不要用它的依据之一。
         */
        const fresh = shots.list(film.id).filter((s) => (want ? want.has(s.shotNumber) : true))
        const successful = fresh.filter((s) => previewPrompts(s, film).image.trim() !== '').length
        syncScriptPrompts('rows')
        return json(res, {
          reverted: hit.map((s) => s.shotNumber),
          points: 0,
          successful, skipped: fresh.length - successful, failed: 0,
          summary: `拼接完成：${successful} 镜成功、${fresh.length - successful} 镜跳过、0 镜失败`,
          // 一镜都没命中不是错（没花钱、没写库），但得说清是「本来就没合成过」，
          // 不然调用方看到 reverted:[] 只会以为退失败了，接着重发。口径同 pop compose --revert
          hint: hit.length
            ? '合成出来的成品提示词已经清掉了，现在又由各列现拼。想要回来得再合成一次（要花钱）'
            : '这几镜本来就是自动拼接档，没什么可退的',
        })
      }

      /*
       * 助手名先在这儿查一遍。查得着不查得着，domain 层都会再查一次（那才是唯一真相），
       * 这儿多查一遍只为了**分开状态码**：名字打错是调用方的锅（400），
       * 不该和「模型那一发炸了」（502）混在一起 —— 混了的话用户自带的 AI
       * 会照 502 的口径去重发，而重发一百次也还是那个名字。
       */
      try {
        resolveComposeAgent(typeof b.agent === 'string' ? b.agent : undefined)
      } catch (err) {
        return json(res, { error: err instanceof Error ? err.message : String(err) }, 400)
      }

      const ok = canSpend(me, undefined, 'llm')
      if (!ok.ok) return json(res, { error: ok.reason }, 402)
      // 幂等：网页上连点两下、AI 重发一次，都不该变成两发模型。同 prompt/expand
      if (!firstTime(req, me.sub)) return json(res, { skipped: '这一下已经算过了' })
      try {
        const r = await composeFilmPrompts(film, {
          shotNumbers: nums.length ? nums : undefined,
          // merge 档：手编过的那几镜原样留着（`domain/compose.ts` 那段写了为什么不送进模型）
          merge: b.merge === true,
          // 让哪位助手跑（名字，不是型号）。不给 = 全站默认底座；
          // 名字打错了 domain 层直接抛，不会静悄悄按默认那位收钱
          agent: typeof b.agent === 'string' ? b.agent : undefined,
          sub: me.sub,
        })
        // 只更新发起这次动作的脚本卡，避免同片多张脚本卡互相篡改阶段。
        syncScriptPrompts('prompts')
        console.log(`[compose] ${me.sub} 《${film.title}》合成 ${r.composed.length} 镜：花了 ${r.points} 点`)
        return json(res, {
          composed: r.composed,
          skipped: r.skipped,
          failed: r.failed,
          visualStyle: r.visualStyle,
          batches: r.batches,
          points: r.points,
          model: r.model,
          notes: r.notes,
          shots: shots.list(film.id).map((s) => ({
            shotNumber: s.shotNumber, promptMode: s.promptMode,
            imagePrompt: s.imagePrompt, motionPrompt: s.motionPrompt,
          })),
          hint: '只是把字写好了，画面还是旧的 —— 要落到画面上得重跑这几镜',
        })
      } catch (err) {
        // 「烧了 token 没拿到结果」和「一分钱没花」在错误正文里已经分开了，原样转出去
        return json(res, { error: err instanceof Error ? err.message : String(err) }, 502)
      }
    }

    /** POST /api/films/:id/shots —— 只加一条结构化分镜行，不自动铺生成链。 */
    if (method === 'POST' && seg[1] === 'films' && seg[2] && seg[3] === 'shots' && !seg[4]) {
      const film = myFilm(seg[2])
      if (!film) return json(res, { error: '影片不存在' }, 404)
      const b = await readJson<{ plotDescription?: unknown; durationSeconds?: unknown }>(req)
      const secs = Number(b.durationSeconds)
      const r = addShot(film.id, {
        plotDescription: typeof b.plotDescription === 'string' ? b.plotDescription.trim().slice(0, 500) : '',
        // 没写就是 0（未定，按模型默认档），不再兜 5 —— 见 shots.create 上面那段
        durationSeconds: Number.isFinite(secs) && secs > 0 ? Math.min(secs, 60) : 0,
      })
      return json(res, r, 201)
    }

    // DELETE /api/shots/:id —— 删一镜，绑它的节点一起走，镜号重排。文件不删
    if (method === 'DELETE' && seg[1] === 'shots' && seg[2] && !seg[3]) {
      const shot = myShot(seg[2])
      if (!shot) return json(res, { error: '镜头不存在' }, 404)
      if (isFilmRunning(shot.filmId)) return json(res, { error: '这部片正在跑，等它跑完再删' }, 409)
      const r = removeShot(shot.id)
      return json(res, { deleted: shot.id, ...r })
    }

    /**
     * POST /api/progress —— **只问「这几个任务此刻到哪了」**，体 { taskIds: [...] }。
     *
     * 前端**任务一完就停**、闲着一次都不发。
     * 原来没有这条窄路 —— 要百分比只能整拉 GET /api/films/:id，
     * 于是「看一眼进度」的代价是整份影片负载（图、边、产物、资产、账），4 秒一趟。
     *
     * 结构变化那条路照旧走整拉，**不能一起砍**：没有推结构的通道，
     * 整拉是「别人改了东西我这儿也能看见」的唯一来源，砍光是降级。
     * 这里只把**进度**那一维挪出来。
     *
     * 顺手把 reapFilmSoon 也调上：整拉那条路上它每次都跑（unstickRuns 是止损
     * 「画面早就好了、卡片还在转」的那一下），进度改走这条之后不接上就等于把它
     * 从 4 秒退到 20 秒。它自己带 15 秒节流，2.13 秒调一次不会变成 2.13 秒问一次网关。
     */
    if (method === 'POST' && path === '/api/progress') {
      const b = await readJson<{ taskIds?: unknown }>(req).catch(() => null)
      const raw = Array.isArray(b?.taskIds) ? b.taskIds : []
      // 去重 + 封顶：这条路是 2 秒一趟的，别让一个畸形请求变成一趟几百次查库
      const ids = [...new Set(raw.filter((x): x is string => typeof x === 'string'))].slice(0, 60)
      // 越权拦在 myArtifact 里：产物本身不带权限，能不能看它取决于它挂在哪部片 / 哪个资产上
      const list = ids.map((id) => myArtifact(id)).filter((a): a is Artifact => a !== null)
      for (const fid of new Set(list.map((a) => a.filmId))) {
        if (fid) reapFilmSoon(fid, { userId: me.sub, onEvent: logEvent })
      }
      return json(res, { progresses: filmProgress(list) })
    }

    // GET /api/films/:id —— 分镜表的全部数据，前端就靠它轮询
    if (method === 'GET' && seg[1] === 'films' && seg[2] && !seg[3]) {
      const foundFilm = myFilm(seg[2])
      if (!foundFilm) return json(res, { error: '影片不存在' }, 404)
      const film = autoCanvasCover(foundFilm, me)
      // 顺手去取一次没收完的东西。不等它，不阻塞这次响应 —— 收到了下一次轮询就看见画面了
      reapFilmSoon(film.id, { userId: me.sub, onEvent: logEvent })
      const sw = shotsWithArtifacts(film.id)
      const filmAssets = assets.list(undefined, filmScope(film))
      const curCanvas = myCanvas(film.id, url.searchParams.get('canvas'))
      /* 产物、进度、花销那几块仍然按**整部片**算：钱和文件是片子的账，不是画布的。
       * 只有 graph 那一份按画布切。 */
      const nodeList = nodes.list(film.id)
      const shotById = new Map(sw.map((s) => [s.id, s]))
      const assetById = new Map(filmAssets.map((a) => [a.id, a]))
      /*
       * 四候选交互必须覆盖游离图片、绑定镜头和资产定妆照三条入口。
       * 以前 nodeArtifacts 故意只发游离节点；现在它是卡片专用的轻量视图，
       * 绑定数据仍以 shots/assets 为真相，只在这里补当前画面对应的 artifact 元数据。
       */
      const cardArtifact = (n: GraphNode): Artifact | null => {
        // 图片操作是绑定卡片自己的新版本。即使卡还绑着镜头/资产，也要先显示这份；
        // 普通 diffusion 仍以 shots/assets 为真相，不能把两套来源混在一起。
        if (n.type === 'image') {
          const operation = artifacts.selectedForNode(n.id, 'image', null)
          if (operation && operation.params.operation && operation.params.operation !== 'diffusion') return operation
        }
        const own = nodeArtifact(n)
        if (own) return own
        if (n.refKind === 'shot' && n.refId) {
          const s = shotById.get(n.refId)
          if (!s) return null
          if (n.type === 'image') return s.image
          if (n.type === 'video') {
            const tier = n.params.tier === 'final' ? 'final' : 'draft'
            return tier === 'final' ? (s.final ?? s.draft) : (s.draft ?? s.final)
          }
        }
        if (n.refKind === 'asset' && n.refId) {
          const a = assetById.get(n.refId)
          const path = a?.refImages?.[a.refImages.length - 1]
          return path ? artifacts.byPath(path) : null
        }
        return null
      }
      const nodeArts = nodeList.map((n) => [n.id, cardArtifact(n)] as const)
      const running = [...artifacts.unfinished(), ...artifacts.pendingCandidates()].filter((a) => a.filmId === film.id)

      /**
       * 每个文件是**哪个模型出的**，按路径索引。
       *
       * 为什么不能让人去看节点上那个「模型」参数：那一格回答的是**下一次**用什么，
       * 而且十有八九是空的（跟随影片设置）。屏幕上这张图完全可能是换了模型重抽出来的，
       * 也可能是玩法节点自带的模型 —— 看图看不出来，而「下一张该用哪个」唯一的依据
       * 就是「这张是谁出的、花了多少」。
       *
       * 按 path 而不是按产物 id 建索引：画布上每一张图都是靠 path 渲染的，
       * 分镜静帧 / 资产定妆照 / 节点自产物三种来源，一张表就全覆盖了。
       * 查不到的路径也是有意义的信息 —— 那就是用户自己传上来的素材。
       */
      const madeBy: Record<string, unknown> = {}
      /** 已经有权威尺寸的路径，底下那轮补量跳过它们 */
      const haveWH = new Set<string>()
      const note = (a: Artifact | null | undefined) => {
        if (!a?.path || a.status !== 'completed') return
        /**
         * `cropped` 优先于 `delivered`：`delivered` 记的是**渠道给了什么**，
         * 有意记在裁切之前（`generate.ts` 那段注释），而 `normalizeAspect` 会
         * **就地覆盖**那个文件。于是凡是裁过的图，`delivered` 跟盘上那份对不上 ——
         * 2026-08-20 全量比对 636 张，2 张对不上（1584x672 → 盘上 1568x672、
         * 1376x768 → 1376x688，都是 gemini-3-pro-image 裁过的）。
         * 标题条要回答的是「屏幕上这张图多大」，那就得看盘上那份。
         */
        const delivered = deliveredWH(a.params?.cropped ?? a.params?.delivered)
        const candidates = artifactCandidates(a)
        const paths = candidates.length
          ? candidates.map((c) => ({ path: c.path, d: c.width && c.height ? { w: c.width, h: c.height } : null }))
          : [{ path: a.path, d: delivered }]
        for (const item of paths) {
          // 四候选若做过兜底裁切，candidate 自己的宽高才是盘上真值；delivered 是裁前值。
          // 单图没有 candidates，仍沿用原来的 delivered / cropped 记录。
          const d = candidates.length ? item.d : delivered
          if (d) haveWH.add(item.path)
          madeBy[item.path] = {
            model: a.model, kind: a.kind, tier: a.tier, points: a.points, at: a.createdAt,
            // 候选自己带宽高；老单图继续用 delivered。两边都是原文件真值，不量缩略图。
            ...(d ? { w: d.w, h: d.h } : {}),
          }
        }
      }
      for (const s of sw) for (const v of s.variants) note(v)
      for (const a of filmAssets) for (const x of artifacts.forAsset(a.id)) note(x)
      for (const [, a] of nodeArts) note(a)

      /**
       * 剩下那些文件有多大 —— **凡是画布上会出现、而上面那张表没给出尺寸的，全量一遍**。
       *
       * 原来这轮只补「用户自己传上来的素材」，判据是「路径不在 madeBy 里」。
       * 2026-08-20 把其余素材卡挨个过了一遍，发现那个判据漏掉一整片：
       * 产物**在 madeBy 里、但那一行没有 w/h**（`params.delivered` 是出图那条路
       * 独有的，`generate.ts:983`），于是被当成「已经有数了」跳过。落进这个缝的有——
       *
       *   - **所有视频产物**。视频从来不记 delivered，一条都没有（157/157）。
       *   - **逐帧拉片切出来的代表帧**、剪辑首尾帧：`zeroArtifact` 只写
       *     `from: 'breakdown'` / `from: 'edit:*'`（`breakdownLand.ts:270`、`domain/edit.ts:343`）。
       *   - 定妆照那一批（`assets/*-ref-v1.png`，129 张无 delivered 里的大头）。
       *
       * 缝里的后果不是「少个数」，是**报了个假数**：`resOf` 三层都落空之后会掉进
       * 「按影片画质档 × 当前画幅算一个」的预报分支 —— 一张从 1280×552 的片子里
       * 切出来的帧，标题条上写着「2048 × 1152」。**对一个已经躺在盘上的文件做预报，
       * 本身就是错的**：它多大是个事实，不是个预测。
       *
       * 所以判据换成「有没有 w/h」，不是「在不在 madeBy 里」。成片也一并收进来
       * （它压根不建产物行，见 `run.ts` 那段注释）。
       *
       * `mediaDims` 按 `路径:字节数:mtime` 缓存，这些文件都不会再变 ——
       * 第一次之后每次轮询都是 Map 命中，不碰盘。
       *
       * 一次四个：一张画布上几十个素材节点，一口气 fork 几十个 ffprobe，
       * 这个进程还要同时接别人的请求。四个够快（本地文件一次十几毫秒），
       * 又不至于把 CPU 占满。
       */
      const want: string[] = []
      const seen = new Set<string>()
      const wantPath = (p: unknown) => {
        if (typeof p !== 'string' || !p || seen.has(p)) return
        seen.add(p)
        want.push(p)
      }
      for (const p of Object.keys(madeBy)) wantPath(p)
      for (const n of nodeList) wantPath((n.params as Record<string, unknown> | undefined)?.path)
      for (const a of filmAssets) for (const p of a.refImages ?? []) wantPath(p)
      const outs = await listOutputs(film.id)
      for (const o of outs) wantPath(o.path)

      /**
       * 给这一轮一个截止时间：**画布是轮询的，没量完的下一发接着填。**
       *
       * 最大那张片子（254 个产物）冷启动要量 73 个文件，实测 1.47 秒 ——
       * 让第一次打开画布干等这么久，为的只是标题条上一个数，不值。
       * 到点就把已经量到的发出去，剩下的照旧在后台跑完并进 Map
       * （`mediaDims` 里那道 inflight 保证下一发不会把它们重量一遍），
       * 于是下一次轮询就全了。热起来之后整个请求 41 毫秒。
       *
       * **超时的那些卡宁可什么都不显示，也不会显示错的** —— `resOf` 三层全落空
       * 且节点手里有文件时直接不写，不掉进预报分支。所以这道闸的代价只是
       * 「有几张卡的尺寸晚一个轮询周期出现」。
       */
      const dims: Record<string, InputMediaMeta> = {}
      let cursor = 0
      const sweep = Promise.all(Array.from({ length: Math.min(4, want.length) }, async () => {
        for (let i = cursor++; i < want.length; i = cursor++) {
          const p = want[i]!
          const d = await mediaDims(p)
          if (d) dims[p] = d
        }
      }))
      await Promise.race([sweep, new Promise((r) => setTimeout(r, 700).unref())])

      return json(res, {
        film,
        /**
         * 片主是谁。**只有不是自己的片才带** —— 有值就等于「这是别人的工程」，
         * 前端那颗只读牌直接读它，不用再去猜 ownerSub 为 null 是历史数据还是别人的
         * （`mine()` 那条「ownerSub 为 NULL 一律归 owner」的口径在服务端，别让前端重写一遍）。
         */
        owner: filmOwner(film, me),
        /* 只是因为公开才打得开（分享链接）：前端据此只读、不给解锁、收起创作工具、给「复制项目」 */
        ...(shareOnly(film) ? { shareView: true } : {}),
        access: filmAccess.get(film.id),
        shots: sw.map((s) => ({ ...s, prompts: previewPrompts(s, film) })),
        /**
         * 这部片此刻有没有一发「智能合成」在跑，以及跑到哪几镜了。
         *
         * 随影片一起下发而不是只告诉发起的那个页面：合成要跑几十秒，
         * 同一部片开着的画布、另一个标签页、另一台机器全都该看见「合成中」，
         * 否则他们会以为表卡住了，再点一次 —— 那就是白花第二笔钱。
         */
        composing: composeProgress(film.id),
        assets: filmAssets,
        madeBy,
        /**
         * 「不是我们出的」那些文件真身多大，按路径索引。上面那段写了为什么必须服务端量。
         * 和 madeBy 分成两张表：那张回答「谁出的、花了多少」，这张只回答「多大」，
         * 而这两拨路径本来就不相交（互为补集）。
         */
        dims,
        /**
         * 每个资产到目前为止花掉的点数（定妆照 / 静物照 / 概念图，含重抽的那几张）。
         *
         * 画布上「花了多少」原来只有跑过图的那种节点才显示 —— 同一张画布上有的卡片带点数、
         * 有的不带，看着像随机的。花钱这件事必须处处一致：一个节点要么明说花了多少，
         * 要么明说还没花，不能沉默。资产这一类的账在 artifacts 里但不在资产行上，所以单开一张表。
         */
        assetSpend: Object.fromEntries(
          filmAssets.map((a) => [
            a.id,
            artifacts.forAsset(a.id).reduce((sum, x) => sum + (x.points || 0), 0),
          ]),
        ),
        spend: artifacts.spend(film.id),
        pending: running.length,
        /**
         * 正在跑的产物此刻到哪了，按产物 id 索引。**故意挂在顶层，不进 graph** —— 见 filmProgress。
         *
         * 百分比是网关报的真值（`progress`/`stage`/`message` 一直在报，是我们
         * 2026-08-19 之前一直没在解析层接住），「约还需 X 秒」是历史中位数估的。
         */
        progress: filmProgress(running),
        // 节点图。第一次打开时按现有分镜铺一张，之后就是独立可编辑的数据了。
        // **只发当前这一张画布上的** —— 清单和当前是谁在下面两行
        graph: ensureGraph(film.id, curCanvas),
        // 这部片有几张画布（顶栏下拉、节点目录下拉两个入口读的是同一份）
        canvases: canvases.list(film.id),
        canvasId: curCanvas,
        // 整张图正在跑。按钮据此禁掉，省一次注定 409 的往返
        running: isFilmRunning(film.id),
        /*
         * 失败的那几张卡怎么跟人说。**按节点 id 索引，不进 graph** ——
         * 跟 progress 那一块同理：它是这一刻算出来的读数，不是图的一部分，
         * 混进 graph 会跟着撤销/重做一起走，那就荒唐了。
         *
         * 索引键是节点，不是产物：卡上要说话的是那张卡，而同一个节点重跑过几次、
         * 前面几版早就不在屏幕上了。取哪一条也因此定死 —— `data.run.artifactId`
         * 指的就是**这一次**失败的那单，不能拿 nodeArtifact() 那个「选中的」顶替
         * （选中的往往是上一次成功的那张，拿它算出来的钱和参数全是别人的账）。
         *
         * 没有 artifactId 的失败照样要出（服务重启打断的那种，run.message 有话、
         * 产物行压根没有），所以下面兜了一个只有 message 的形状。
         */
        nodeFails: Object.fromEntries(
          nodeList.flatMap((n) => {
            const r = n.data.run as { status?: string; artifactId?: string | null; message?: string | null } | undefined
            if (!r || r.status !== 'failed') return []
            const a = r.artifactId ? artifacts.get(r.artifactId) : null
            return [[n.id, a ? failCard(a) : failCardOf(r.message,n.type==='video-clip'&&!n.params.smartCut)]]
          }),
        ),
        // 每张产物卡的轻量视图；候选四张共享一条 artifact 和一笔 points。
        nodeArtifacts: Object.fromEntries(
          nodeArts.flatMap(([id, a]) =>
            // points 一起给：画布上每个花过钱的节点都要显示花了多少，玩法节点也不例外
            a ? [[id, cardArtifactView(a)]] : []),
        ),
        // 已拼好的成片，画布末尾那个节点要显示它（上面补量那轮已经扫过它，别再列一次目录）
        outputs: outs,
      })
    }

    /**
     * POST /api/films/:id/groups —— 把几张卡收进一个组（2026-10-31）。
     * 和画布 Agent 的 group_nodes、CLI 的 `pop node group` 同一段（domain/group-cards.ts）：
     * 按名字并（给 groupId 就认那个组）、组内排好、框贴着成员、压着组外的东西就整组让到空地。
     * 用户的 AI 原来只能拿 POST /graph 自己拼组框（MCP 的 manage_group 就是这么拼的），框跟着散在各处的成员撑开，
     * 真库上一个框盖住过一百多张别人的卡。
     * 请求体：{ name, nodes: [卡 id…], groupId?, parentGroupId?（新组套进哪个组）, layout?（grid/row/col）, id?（新组用的 id） }
     */
    if (method === 'POST' && seg[1] === 'films' && seg[3] === 'groups' && !seg[4]) {
      const film = myFilm(seg[2])
      if (!film) return json(res, { error: '影片不存在' }, 404)
      const b = await readJson<Record<string, unknown>>(req).catch(() => ({}) as Record<string, unknown>)
      const ids = Array.isArray(b.nodes) ? b.nodes.filter((x): x is string => typeof x === 'string' && !!x) : []
      const pick = (k: string) => (typeof b[k] === 'string' && (b[k] as string).trim() ? (b[k] as string).trim() : null)
      const layout = pick('layout')
      if (layout && !GROUP_LAYOUTS.includes(layout as GroupLayout)) return json(res, { error: 'layout 只收 grid / row / col' }, 400)
      try {
        const { r, check } = await groupCards(film.id, pick('name') ?? '', ids, {
          layout: layout as GroupLayout | null, groupId: pick('groupId'), parentId: pick('parentGroupId'), id: pick('id'),
        })
        const members = nodes.list(film.id).filter((n) => n.parentId === r.id).map((n) => ({ id: n.id, name: n.name, type: n.type }))
        return json(res, {
          group: { id: r.id, name: r.name, created: r.created, parentId: r.frame?.parentId ?? null, members },
          layout: r.layout, check, hint: smallGroupHint(r.members),
        })
      } catch (err) {
        return json(res, { error: err instanceof Error ? err.message : String(err) }, 400)
      }
    }

    /**
     * POST /api/films/:id/graph —— 改图的唯一入口。
     * 请求体是一批 op，整批成功或整批回滚；返回的 undo 原样发回来就是撤销。
     */
    if (method === 'POST' && seg[1] === 'films' && seg[3] === 'graph') {
      const film = myFilm(seg[2])
      if (!film) return json(res, { error: '影片不存在' }, 404)
      const body = await readJson<{ ops?: GraphOp[]; draft?: boolean; canvasId?: string }>(req)
      if (!Array.isArray(body.ops)) return json(res, { error: '缺少 ops' }, 400)
      // Hash the caller's payload before server-side normalization mutates
      // model parameters.  Otherwise the first request that materializes an
      // inherited 720p→768p value would hash differently from its identical
      // retry after the node already stores 768p.
      const requestHash = createHash('sha256').update(JSON.stringify(body)).digest('hex')

      /*
       * op 的形状先掰直（nodeId 当 id、params 写在顶层…），掰不动就 400 并给正确形状。
       * 2026-10-08 之前这一条路没有这一步：用户的 AI 写成 `{op:"updateNode", nodeId, params}`
       * 拿到的是一个 500「Cannot read properties of undefined」—— 画布 Agent 早就掰得直。
       */
      const shapeFixed: string[] = []
      let ops: GraphOp[]
      try {
        ops = body.ops.map((o, i) => normalizeOpShape(o, i, shapeFixed))
      } catch (err) {
        return json(res, { error: err instanceof Error ? err.message : String(err) }, 400)
      }
      body.ops = ops

      // 写卡这一步就拒停用的模型，必须在下面补默认之前（理由见 graph.ts 的 hiddenModelWrite）
      const hiddenWrite = hiddenModelWrite(ops)
      if (hiddenWrite) return json(res, { error: hiddenWrite }, 400)

      /*
       * 补 id、补默认、收别名、对齐清晰度 / 画幅 / 时长 —— 三个写卡入口同一份（domain/card-writes.ts）。
       * 落库之前做完，卡上存的就是生成时真要发的那个值：浏览器、用户自己的 AI、CLI 都一样，
       * 而后两者没有浏览器那层只管显示的 effParam 兜底。
       */
      // 令牌那一路（用户自己的 AI、远程 CLI）视频卡末尾补「不加背景音乐。」，网页手写的不补（见 card-writes.ts 的 noBgm）
      const cardNotes = await normalizeCardWrites(film, ops, { draft: body.draft === true, noBgm: viaToken })
      const graphNormalizationNotes: string[] = [
        ...shapeFixed,
        ...cardNotes.filter((n) => !n.quiet).map((n) => `${n.nodeId ? `节点 ${n.nodeId.slice(0, 8)}：` : ''}${n.text}`),
      ]

      /**
       * 素材节点的 `path` 要过 `safeRef`，理由跟 `referenceImage` 那条一模一样：
       * 它会被 `run.ts` 的 `outputFile()` 展开成绝对路径当附件送去网关。
       * `validateParams` 只管「是不是字符串」，拦不住 `../../.env`。
       *
       * **这里是唯一一条外人能走的入口**，所以守住这里就够了。
       * `applyOps` 本身不认路径 —— 2026-08-25 起 `pop node add/set` 也会调它，
       * 那一条**故意**不过 `safeRef`：CLI 只有本机所有者跑得动，他手上本来就有 shell，
       * 而 `pop asset add --ref` 早就收任意本地路径。在那儿加一道闸挡不住任何人，
       * 只会让「同一件事在两个入口收的路径不一样」。
       *
       * 视频要放行（`video: true`）：素材节点现在也扛视频，逐帧拉片就靠连一个上去喂。
       * `POST /api/uploads` 收下 mp4、这里又按「不是图片」退回去，
       * 是同一条链路上两道互相打架的闸 —— 上传成功了、节点却建不出来，
       * 而报错说的是「先传上来」，正好指向刚刚已经做过的那一步。
       */
      for (const op of body.ops) {
        const n = op.op === 'addNode' ? op.node : op.op === 'updateNode' ? op.patch : null
        const raw = (n?.params as Record<string, unknown> | undefined)?.path
        // 空串 / null 是「清空」，照原样放行给 validateParams
        if (n && typeof raw === 'string' && raw !== '') {
          // 3D 卡的 path 是模型文件，过模型那道闸（POST /api/model3d/uploads 落的、或 3D 卡自己出的）
          const type = op.op === 'addNode' ? op.node.type : op.op === 'updateNode' ? nodes.get(op.id)?.type : undefined
          if (type === 'model3d') {
            const ref = safeModelRef(raw, me)
            if (!ref) return json(res, { error: `模型路径不可用：${String(raw)}。先 POST /api/model3d/uploads 传上来，用它返回的 path` }, 400)
            ;(n.params as Record<string, unknown>).path = ref
          } else {
            // 第四个 true 是音频：拖一份 mp3 进画布落的是 audio 卡，它的 path 要能过这道闸
            const ref = safeRef(raw, me, true, true)
            if (!ref) return json(res, { error: `素材路径不可用：${String(raw)}。先 POST /api/uploads 传上来，用它返回的 path` }, 400)
            ;(n.params as Record<string, unknown>).path = ref
          }
        }
        /*
         * 副本不接管原节点那一单。`copyFrom` 就是「这一发是复制」的记号，
         * 所以运行痕迹在这一层摘干净，不指望每个调用方自己记得摘 ——
         * 带过来的 `run` 会让副本一落地就写着「运行中…」，而它一单都没下过：
         * 人等在一张不会有结果的卡前面，结果出在原节点上。
         * 摘的是上一次运行留下的四格，人写的东西一格不动。
         */
        if (op.op === 'addNode' && op.copyFrom && op.node.data) {
          const d = op.node.data as Record<string, unknown>
          for (const k of ['run', 'lastRun', 'delivery', 'output']) delete d[k]
        }
      }

      /**
       * 复制 / 创建副本：把源节点当前显示的那张图也挂一份到副本上。
       *
       * 只能在 `applyOps` 之后做 —— 那一整批是一个事务，中途插一脚会把它撑开。
       * 挂不上就算了（源节点已经被删、或者它本来就没出过图），副本仍然是一个能用的空节点：
       * 为了一张缩略图把整批复制退回去，是拿大的换小的。
       *
       * 源节点必须是**同一部片**的。不加这一条的话，`copyFrom` 填别人片子里的节点 id
       * 就能把那张图挂到自己的画布上 —— 图本身还在人家目录里，`mediaAllowed` 那关会拦，
       * 但账面上会多出一条指向别人文件的产物行，这种东西不该有。
       */
      const cid = myCanvas(film.id, body.canvasId)
      /* 跨片粘贴要把源图拷一份（下面 applyGraph 里那段在事务里、等不了下载）：本机只做临时中转，源图可能只在云上，进事务前先拉回来 */
      await localizeAll((body.ops ?? []).flatMap((op) => {
        if (op.op !== 'addNode' || !op.copyFrom) return []
        const src = nodes.get(op.copyFrom)
        const a = src && src.filmId !== film.id ? nodeArtifact(src) : null
        return a?.path ? [a.path] : []
      }))
      const applyGraph = (withinTransaction: boolean) => {
        /*
         * `draft` 是**画布自己**发的（`sendOps`）：人手在输入框里打字，中途必然经过
         * 「胶囊还指不着」这种状态，而画布上那颗药丸已经实时变灰在说同一句话了。
         * 拦下来只会锁死一种正常操作 —— 上游边被删掉之后，连提示词里别的字都改不动。
         *
         * 不带 `draft` 的就是**机器在写**（用户自己的 AI 走 HTTP + Bearer）：
         * 它没有药丸可看，不拦就永远不知道自己漏了一条边，和画布 Agent 同一个口径。
         */
        /*
         * 机器写的那一路也开「名字差一个字就补成真名」（2026-10-08，原来只有画布 Agent 开）：
         * 唯一前缀或只差一个字的 {{Node "…"}} 不再整批 400，补了什么照样回给它。
         */
        /*
         * 剧本卡的副本（10-15 用户要能复制）：作品文件拷一份、另起作品目录，副本卡指着新目录（domain/screenplay.ts cloneScreenplayWork）。
         * 跨片得是自己的片（同跨片画面那条）。写卡失败就把刚拷的文件删掉 —— 带幂等键那一路整批在事务里会一起回滚，这一句是给不带键的那路的。
         */
        const clonedKeys: string[] = []
        for (const op of body.ops!) {
          if (op.op !== 'addNode' || !op.copyFrom) continue
          const src = nodes.get(op.copyFrom)
          if (!src || src.type !== 'screenplay') continue
          const sf = films.get(src.filmId)
          if (src.filmId !== film.id && (!sf || (sf.ownerSub !== me.sub && !isSuper(me)))) throw new Error('剧本卡只能从你自己的项目复制过来')
          op.node.data = cloneScreenplayWork(src, film.id)
          const k = (op.node.data.script_content as { work_key?: unknown } | undefined)?.work_key
          if (typeof k === 'string') clonedKeys.push(k)
        }
        let undo: GraphOp[]
        try {
          undo = applyOps(film.id, body.ops!, {
            checkMentions: body.draft !== true,
            repairMentionNames: body.draft !== true,
            onMentionRepair: (message) => graphNormalizationNotes.push(message),
            canvasId: cid,
            withinTransaction,
          })
        } catch (err) {
          for (const k of clonedKeys) for (const f of agentFiles.list(film.id)) if (f.path.startsWith('script/' + k + '/')) removeScreenplayFile(film.id, f.path)
          throw err
        }
        for (const op of body.ops!) {
          if (op.op !== 'addNode' || !op.copyFrom || !op.node.id) continue
          const src = nodes.get(op.copyFrom)
          if (!src) continue
          const a = nodeArtifact(src)
          if (src.filmId === film.id) { if (a) artifacts.copyToNode(a, op.node.id, film.id); continue }
          /*
           * 跨片粘贴（2026-10-15，别的页签复制、粘到这部片）：源片得是**他自己的**（或超管），
           * 只看得见的片不行 —— 不然管理员只读打开别人的工程就能把图搬走。文件拷一份进这部片自己的目录，
           * 不指着源片：源片以后删了、或者这部片复制给别人，副本的画面都还在。
           */
          const sf = films.get(src.filmId)
          if (!a?.path || !sf || (sf.ownerSub !== me.sub && !isSuper(me))) continue
          const from = resolve(config.dataDir, a.path)
          if (!existsSync(from)) continue
          mkdirSync(paths.artifacts(film.id), { recursive: true })
          const to = resolve(paths.artifacts(film.id), 'paste-' + op.node.id.slice(0, 8) + '-' + basename(a.path))
          copyFileSync(from, to)
          queueArchive(relative(config.dataDir, to)) // 副本自己也要上云：本机只做临时中转，只留本机这一份的话容器一换就没了
          const b = artifacts.copyToNode(a, op.node.id, film.id)
          artifacts.patch(b.id, { path: relative(config.dataDir, to) })
        }
        return { undo, graph: ensureGraph(film.id, cid), nodeArtifacts: graphCardArtifacts(film.id, cid), notes: graphNormalizationNotes }
      }

      /*
       * 浏览器会在断连 / 502 / 503 / 504 时原样重发，节点 id 则在请求发出前就已经
       * 固定进 body。第一次其实已经落库、只丢了回包时，第二次 INSERT 同一个 id
       * 就是用户看到的 UNIQUE constraint failed: nodes.id。
       *
       * key、画布修改、产物副本、undo 回放放在同一个 IMMEDIATE 事务里：
       * - 回包丢了：第二次读到 undo，配上此刻的 graph 正常返回；
       * - 进程半路死了：SQLite 整批回滚，第二次仍能从头执行；
       * - 同一个 key 被拿去发另一份 body：409 拦下，不把别的一笔冒充成成功。
       */
      const rawKey = req.headers['idempotency-key']
      const replayKey = typeof rawKey === 'string' ? rawKey.trim().slice(0, 100) : ''
      if (!replayKey) {
        try {
          return json(res, applyGraph(false))
        } catch (err) {
          // 参数或结构不合法时返回 400 而不是 500 —— 这是用户操作错，不是服务出错
          return json(res, { error: err instanceof Error ? err.message : String(err) }, 400)
        }
      }

      let transacting = false
      try {
        // 先拿写锁再查 key；即使以后开成多进程，也不会有两发同时看见“还没有”。
        db.exec('BEGIN IMMEDIATE')
        transacting = true
        const replay = graphReplays.get(replayKey, me.sub)
        if (replay) {
          if (replay.filmId !== film.id || replay.requestHash !== requestHash) {
            db.exec('ROLLBACK')
            transacting = false
            return json(res, { error: '这枚幂等键已经用于另一笔画布修改，请换一枚再试' }, 409)
          }
          const undo = JSON.parse(replay.undo) as GraphOp[]
          const graph = ensureGraph(film.id, cid)
          let notes: string[] = []
          try {
            const parsed = JSON.parse(replay.notes || '[]')
            if (Array.isArray(parsed)) notes = parsed.filter((x): x is string => typeof x === 'string')
          } catch { /* old/corrupt note metadata must not block an idempotent replay */ }
          db.exec('COMMIT')
          transacting = false
          return json(res, { undo, graph, nodeArtifacts: graphCardArtifacts(film.id, cid), notes })
        }

        const reply = applyGraph(true)
        graphReplays.store(replayKey, me.sub, film.id, requestHash, reply.undo, reply.notes)
        db.exec('COMMIT')
        transacting = false
        return json(res, reply)
      } catch (err) {
        if (transacting) db.exec('ROLLBACK')
        return json(res, { error: err instanceof Error ? err.message : String(err) }, 400)
      }
    }

    /**
     * GET /api/films/:id/history —— 这部片出过的图和视频，新的在前。
     * 画布 ＋菜单的「从生成历史选择」用。不花钱，只是翻旧账。
     * （2026-08-15 起视频也在里面 —— 素材节点两样都收，见 `artifacts.history` 那段。）
     *
     * 单开一个接口而不是塞进 `/api/films/:id` 那坨：一部片跑上几百张图很正常，
     * 每次打开画布都驮着一份完整历史，是给一个不常点的入口收全站的过路费。
     *
     * `?ledger=1` 换一种口径：**图和视频都要、跑砸的也要**，给底部条那颗「生成历史」用。
     * 那颗是账本不是货架 —— 详见 `artifacts.ledger` 上面那段。
     * 没有走 `wantsAll` 那个 `?all=1`，是因为那个名字在这份代码里已经有主了
     * （所有者跨用户看全站），两件事共用一个参数名早晚要出事。
     */
    if (method === 'GET' && seg[1] === 'films' && seg[2] && seg[3] === 'history') {
      const film = myFilm(seg[2])
      if (!film) return json(res, { error: '影片不存在' }, 404)
      const shotNo = new Map(shots.list(film.id).map((s) => [s.id, s.shotNumber]))
      const ledger = url.searchParams.get('ledger') === '1'
      return json(res, {
        items: (ledger ? artifacts.ledger(film.id) : artifacts.history(film.id)).map((a) => ({
          id: a.id,
          path: a.path,
          points: a.points,
          model: a.model,
          createdAt: a.createdAt,
          nodeId: a.nodeId,
          canvasId: a.nodeId ? nodes.get(a.nodeId)?.canvasId ?? null : null,
          kind: a.kind,
          tier: a.tier,
          status: a.status,
          error: a.error,
          // 音频没有缩略图，历史面板那一格印时长（上游报的 durationSeconds，persist 那一步记进 params）
          ...(a.kind === 'audio' && typeof a.params.durationSeconds === 'number' ? { seconds: a.params.durationSeconds } : {}),
          // 失败的那几条把「怎么跟人说 / 怎么跟 AI 说」一起发出来。
          // 这条接口是**用户自带的 AI 走 HTTP 时唯一看得到失败的地方**（skill.md 教的就是它），
          // 画布上有的判读它一份不能少，否则同一条失败在两个入口是两种口径（CLAUDE.md 三入口那节）
          ...(a.status === 'failed' ? { fail: failCard(a) } : {}),
          // 「这张是哪儿来的」：绑了镜头的报镜号，游离的报节点名。
          // 光给一排缩略图，跑过几十张之后没人认得出哪张是哪张
          from: a.shotId
            ? `第 ${shotNo.get(a.shotId) ?? '?'} 镜`
            : a.nodeId
              ? nodes.get(a.nodeId)?.name || '画布节点'
              : a.assetId
                ? assets.get(a.assetId)?.name || '资产'
                : '',
          prompt: a.prompt,
        })),
      })
    }

    /*
     * /api/films/:id/canvases —— 一部片里的多张画布。
     *
     * 建 / 改名 / 删三件都在这一段，因为它们共用同一条守卫（片子是不是我的）。
     * **不做「切换」接口**：当前是哪一张由前端记着、每次请求带 `?canvas=`，
     * 服务端不存这个状态 —— 存了的话两个标签页开同一部片就会互相把对方切走。
     */
    /**
     * GET /api/canvases/<画布id> —— 这张画布属于哪部片（2026-10-12）。
     * 「项目」就是一张画布，用户的 AI 手上常常只有画布链接里那串 id（canvas=…）；没有它就得先拿到那张画布上某张卡的 id 才切得过去。
     * 同 myFilm：不是你的就 404。
     */
    if (method === 'GET' && seg[1] === 'canvases' && seg[2] && !seg[3]) {
      const c = canvases.get(decodeURIComponent(seg[2]))
      const film = c ? myFilm(c.filmId) : null
      if (!c || !film) return json(res, { error: '画布不存在' }, 404)
      return json(res, { canvas: c, filmId: film.id, filmTitle: film.title })
    }

    if (seg[1] === 'films' && seg[3] === 'canvases') {
      const film = myFilm(seg[2])
      if (!film) return json(res, { error: '影片不存在' }, 404)

      if (method === 'GET' && !seg[4]) {
        return json(res, { canvases: canvases.list(film.id) })
      }
      if (method === 'POST' && !seg[4]) {
        const b = await readJson<{ name?: unknown }>(req)
        const c = canvases.create(film.id, typeof b.name === 'string' ? b.name : undefined)
        return json(res, { canvas: c, canvases: canvases.list(film.id) }, 201)
      }
      const cur = seg[4] ? canvases.get(decodeURIComponent(seg[4])) : null
      if (!cur || cur.filmId !== film.id) return json(res, { error: '画布不存在' }, 404)

      if (method === 'POST' && seg[5] === 'copy' && !seg[6]) {
        const b = await readJson<{ targetId?: string }>(req)
        if (typeof b.targetId !== 'string') return json(res, { error: '缺少副本标识' }, 400)
        try {
          const canvas = copyCanvas(film.id, cur.id, b.targetId)
          return json(res, { canvas, canvases: canvases.list(film.id) }, 201)
        } catch (error) { return json(res, { error: error instanceof Error ? error.message : String(error) }, 400) }
      }

      if (method === 'PATCH') {
        const b = await readJson<{ name?: unknown }>(req)
        const name = typeof b.name === 'string' ? b.name.trim() : ''
        if (!name) return json(res, { error: '画布要有个名字' }, 400)
        return json(res, { canvas: canvases.rename(cur.id, name) })
      }
      if (method === 'DELETE') {
        // 连带删掉几个节点先告诉调用方：外键 CASCADE 会一起走，删完就查不到了
        const n = canvases.nodeCount(cur.id)
        /*
         * 上面还有卡就要求把画布名打一遍，照 DELETE /api/folders/:id 那条的样子。
         *
         * 这不是多此一举：三个入口在「什么时候停下来问用户」上本来就该一致 ——
         * 网页删画布弹一次 confirm，CLI 的 `pop canvas rm` 非空时要 `--force`，
         * 只有 HTTP 这头（读 skill.md 的那个 AI）一发就把几十张花过钱的卡带走了。
         * 空画布不拦：没东西可丢，拦了只是白挡一次。
         */
        if (n) {
          const b = await readJson<{ confirm?: unknown }>(req)
          const said = url.searchParams.get('confirm') ?? (typeof b.confirm === 'string' ? b.confirm : '')
          if (said.trim() !== cur.name) {
            return json(res, {
              error: `「${cur.name}」上还有 ${n} 张卡，删了连卡带线一起没。要确认，请把画布名一字不差填进 confirm：「${cur.name}」`,
            }, 400)
          }
        }
        const r = canvases.remove(cur.id)
        if (!r.ok) return json(res, { error: r.reason }, 400)
        console.log(`[canvas] ${me.sub} 删《${film.title}》的「${cur.name}」，连带 ${n} 个节点`)
        return json(res, { removed: true, nodes: n, canvases: canvases.list(film.id) })
      }
    }

    /*
     * POST /api/films/:id/relayout —— 重新排版，节点和边都不动。
     *
     * `undo` 是这一次的逆操作，前端压进撤销栈（以前是清空撤销栈，
     * 于是点一下整理会把之前十几步一起撤没了）。`moved: 0` 是正常结果，
     * 不是失败：这张图本来就整齐，八种排法一个都没比它更好。
     */
    if (method === 'POST' && seg[1] === 'films' && seg[3] === 'relayout') {
      const film = myFilm(seg[2])
      if (!film) return json(res, { error: '影片不存在' }, 404)
      const cid = myCanvas(film.id, url.searchParams.get('canvas'))
      const r = relayout(film.id, cid)
      return json(res, { graph: ensureGraph(film.id, cid), moved: r.moved, frames: r.frames, undo: r.undo })
    }

    /**
     * POST /api/quote/nodes —— 节点报价。
     *
     * 前端从不自己算价：每次下单、每次在面板上改了参数，就发一发这条问服务端这单多少点，
     * 算价的口径只活在服务端一处。门在这儿，算术在 `domain/quote.ts`。
     *
     * **收一批、回一批。** 模型下拉里十来行各要一个价，一行一发就是十来个往返；
     * 所以一次用户动作配一发、里面装一批。
     *
     * 只读、不落库、不花钱 —— 但它会打网关（`discover()` 带 10 分钟缓存）。
     * 上限 200 笔：一张画布上的生成节点再多也到不了，而没有上限就是一发请求打穿网关。
     *
     * **为什么不占用 `/api/quote`**：那个门早就有人了 —— 它回答的是另一个问题
     * 「这部片做完够不够钱」（按镜数×时长×模型算总账，还带余额和「差多少」那句话），
     * 用户自带的 AI 照 `skill.md` 在用。这儿问的是「**这一个节点这一次**多少点」。
     * 两个问题都真、都要留，所以分两个门；占了同一个门只会让先来的那个静悄悄失灵。
     *
     * 回包里 `points` 允许是 **null**，那是「算不出来」不是「免费」，前端显示成「?」。
     */
    if (method === 'POST' && seg[1] === 'quote' && seg[2] === 'nodes') {
      const b = await readJson<{ asks?: unknown; film?: unknown }>(req)
      const raw = Array.isArray(b.asks) ? b.asks : []
      if (!raw.length) return json(res, { error: 'asks 是空的' }, 400)
      if (raw.length > 200) return json(res, { error: `一次最多问 200 笔，收到 ${raw.length} 笔` }, 400)
      /*
       * 影片级设置从**库里**读，不认请求体里传来的那份 —— 那是用户改得动的，
       * 而它决定报价用哪个模型。传进来的 filmId 照旧走 myFilm，越权的直接看不见。
       */
      const filmId = typeof b.film === 'string' ? b.film : ''
      const f = filmId ? myFilm(filmId) : null
      const film = f
        ? { imageModel: f.imageModel, imageQuality: f.imageQuality, draftVideoModel: f.draftVideoModel, finalVideoModel: f.finalVideoModel, resolution: f.resolution }
        : null
      const asks: QuoteAsk[] = raw.map((a) => {
        const o = (a && typeof a === 'object' ? a : {}) as Record<string, unknown>
        const node = typeof o.nodeId === 'string' ? nodes.get(o.nodeId) : null
        const mine = node && f && node.filmId === f.id ? node : null
        const count = mine && mine.type === 'image' ? imageReferenceCount({ ...mine,
          params: { ...mine.params, ...(o.params && typeof o.params === 'object' ? o.params as Record<string, unknown> : {}) } })
          : Number.isSafeInteger(o.referenceImageCount) && Number(o.referenceImageCount) >= 0 ? Number(o.referenceImageCount) : undefined
        /*
         * **这一下算哪颗工具，服务端自己判** —— 跟上面影片设置那条同一个理由：
         * 报的价由请求体说了算的话，改一行 JSON 就能让页面显示三颗里最便宜的那个。
         *
         * 判据优先卡自己身上那份（`toolOfNode`，跟真下单时 dispatch 用的是同一个函数，
         * 所以报的价和扣的价天然同源）。条上那三颗编辑器是**卡还没建**就要报价的，
         * 它们只能报「我这就要跑这个玩法」，那时才回落到 `toolOfPlaybook`。
         * 那条回落是浏览器说了算的，但它骗不到便宜 —— 真扣的那一下读的是落库之后的卡。
         */
        const tool = (mine ? toolOfNode(mine) : null) ?? toolOfPlaybook(o.playbook)
        return {
          referenceImageCount: count,
          hasVideoInput: mine?.type === 'video' ? videoReferencePresence(mine) : undefined,
          tool,
          ref: typeof o.ref === 'string' ? o.ref : undefined,
          type: o.type === 'image' ? 'image' : 'video',
          model: typeof o.model === 'string' ? o.model : null,
          params: o.params && typeof o.params === 'object' ? o.params as Record<string, unknown> : {},
          editing: o.editing === true,
          film,
        }
      })
      try {
        return json(res, { quotes: await quoteAll(asks) })
      } catch (e) {
        // 网关拉不到清单：**别回 0，也别回 500** —— 前端把 null 显示成「?」，
        // 那正是「我们不知道」的诚实说法，而 500 会让整张卡的底行消失
        return json(res, {
          quotes: asks.map((a) => ({ ref: a.ref, model: a.model, points: null, seconds: null, orders: 1,
            why: '拉不到模型清单，暂时算不出价：' + (e instanceof Error ? e.message : String(e)) })),
        })
      }
    }

    /**
     * GET /api/node-specs —— 节点类型定义 + 运行时可选项。
     * 模型清单从网关实时拉，不在代码里写死：部署环境启用了哪些模型是它说了算。
     *
     * 单价（`pointsPerRun` / `pointRate`）一起给：挑模型的时候就是在挑价钱，
     * 而画布上那个下拉框以前只有名字 —— 用户得先记住哪个贵才敢选。
     * 数字跟 `/api/models` 同源，同样只是估算，实际扣点以 `chargedPoints` 为准。
     *
     * `billingType` / `fixedPoints` 必须一起下发：MiniMax H3 2K 是按条一口价的，
     * `pointRate` 是 null。前端只拿到 pointRate 的话它就是「没有单位、? 点」。
     *
     * `refused` 是**实测下不了单的那几档**（`refusedVideoModes`）。声明里有、
     * 下单被拒的档位必须让面板知道，否则用户能选一个必炸的模式，
     * 而炸出来的是一句「does not support one or more parameters」。
     *
     * `takesImage` 是给底行用的：生成器卡那一行**必须由这份回包现算**，
     * 不能在前端写死几颗钮（换个模型底行的钮就可能变少）。
     */
    /**
     * GET /api/audio/voices?q=… —— 语音模型的系统音色（上游 /v1/audio/voices 的那 303 条，10 分钟缓存）。
     * 给用户自带的 AI 用：`/api/models` 里故意不带这份（见那儿的注释）。
     * 只有 id / name / description 三栏 —— 语种 / 性别 / 年龄上游没给，别指望按它们筛。
     */
    if (method === 'GET' && seg[1] === 'audio' && seg[2] === 'voices') {
      const ad = await discoverAudio().catch(() => null)
      if (!ad) return json(res, { error: '音色清单暂时拉不到（这套网关可能没开音频）' }, 502)
      const q = String(url.searchParams.get('q') ?? '').trim().toLowerCase()
      const hit = q ? ad.voices.filter((v) => (v.name + ' ' + v.id + ' ' + v.description.join(' ')).toLowerCase().includes(q)) : ad.voices
      return json(res, { total: ad.voices.length, matched: hit.length, items: hit.map((v) => { const pv = previewOf(config.dataDir, v.id); return { id: v.id, name: v.name, description: v.description, ...(pv ? { preview: pv } : {}) } }) })
    }
    /**
     * 音色收藏 —— 音色弹窗里那颗 ★ 和「收藏音色」页签。
     * 一人一份，存的只是上游音色 id。PUT / DELETE /api/audio/favorites/<voiceId> 加 / 减一条，幂等。
     * **不校验 id 在不在清单**：清单会变，收藏一条上游临时抽掉的音色不该报错，读的一侧滤掉就是。
     */
    if (seg[1] === 'audio' && seg[2] === 'favorites') {
      if (method === 'GET' && !seg[3]) return json(res, { items: voiceFavorites.list(me.sub) })
      if ((method === 'PUT' || method === 'DELETE') && seg[3]) {
        let id = ''
        try { id = decodeURIComponent(seg[3]).trim().slice(0, 200) } catch { id = '' }
        if (!id) return json(res, { error: '要收藏哪个音色' }, 400)
        voiceFavorites.set(me.sub, id, method === 'PUT')
        return json(res, { items: voiceFavorites.list(me.sub) })
      }
      return json(res, { error: '不支持的方法' }, 405)
    }
    if (method === 'GET' && seg[1] === 'node-specs') {
      if (channelOf('llm') === 'popxtv' && config.llmReady) await sourceModelCatalog().catch(() => {})
      /* 这一屏是画布本人在看，`locked` 得按**他**算，不是按所有者算（见 marksOf） */
      const iCert = isCertified(me)
      let models: unknown = { imageModels: [], videoModels: [], error: null }
      try {
        const d = await discover()
        models = {
          sourceMediaRecheckAt: nextSourceModelCheck([...d.imageModels, ...d.videoModels]),
          imageModels: decorate('image', d.imageModels).map((m) => ({
            id: m.id, limits: m.limits, label: m.displayName, modelLabel: m.label, description: m.description,
            viaSource: m.viaSource, selectable: m.selectable, available: m.available, declaredAvailable: m.declaredAvailable, availability: m.availability,
            // 同名两条靠它分（Seedream 5.0 网关那条 vs 「国际」那条，10-19），卡上画成小胶囊
            channelLabel: (m as { channelLabel?: string }).channelLabel ?? null,
            // pointsPerImage 是兼容旧前端的历史字段；MJ / NIJI 一次回四张，真正单位是一次任务。
            pointsPerImage: imagePoints(d, m.id),
            pointsPerRun: imagePoints(d, m.id),
            // 收不收图片附件。生成器卡底行那颗「预设」出不出，跟着这个走。
            //
            // 网关不报「哪个模型带预设」这种能力开关，但有一件**等价的实事**：玩法是「照着一张已有的图
            // 再画一张」，收不了图片附件的模型根本跑不了 —— attachmentKinds 是网关实报的，
            // 不是我们按模型名猜的。今天三个图片模型都收，所以三个都有「预设」；
            // 哪天上一个纯文生图的，那颗钮自己就没了，前端一个字都不用改。
            takesImage: (m.attachmentKinds || []).includes('image'),
            /*
             * 画幅和清晰度**按模型现算**（`imageOptions`）。这两栏以前压根没下发：
             * 画幅那格在出图节点上退化成自由文本框，清晰度那格是前端写死的四档 ——
             * 而 gemini-3-pro-image 的 `imageSize` 只有 1K/2K/4K，
             * 选了 512 翻译层会退回 2K，页面上还写着 512。
             */
            ...imageOptions(m),
            resultCount: imageResultCount(m),
            renderQualities: imageRenderQualities(m),
            imageCounts: imageCounts(m),
            // MJ / NIJI 这类专属参数的类型、枚举、默认值和渠道限制都来自实时目录。
            parameters: imageControls(m, d.channels
              .filter((c) => c.available && c.models.includes(m.id))
              .map((c) => c.protocol ?? '')),
            ...marksOf(m, iCert),
          })),
          imageModelDefault: decorate('image', d.imageModels).some(m => m.id === d.imageModelDefault) ? d.imageModelDefault : null,
          // Legnext 操作模式、价格、源类型与参数表均来自实时目录；禁用项也要下发并标灰。
          imageOperations: d.imageOperations,
          /*
           * 渠道跟着模型报价走：同一个 nanopro，渠道Y 2 点、渠道C 6 点，
           * 兑现的清晰度也未必一样（见 nodeTypes.ts 图片节点的「渠道」那一格）。
           *
           * `imageSizes` / `aspectRatios` 这两栏 2026-08-13 才有 —— 而它们正是
           * 「兑现的清晰度也未必一样」这句话原来缺的那半份数据：渠道Y 报 `["1K"]`，
           * 请 2K/4K 回来的都是 1376×768，库里 106 条。下发之后，卡上那两个下拉
           * 就能按选中的渠道现筛（`narrowToChannel`），不用等 82 条记录去事后学。
           * 空数组是「不设限」，不是「一档都没有」—— 前端也照这个口径读。
           */
          imageChannels: d.channels
            .filter((c) => c.available)
            .map((c) => ({
              id: c.id, label: c.label, models: c.models, modelPoints: c.modelPoints,
              pointsBySpeed: c.pointsBySpeed ?? {}, hdPointsBySpeed: c.hdPointsBySpeed ?? {},
              defaultSpeedMode: c.defaultSpeedMode ?? '',
              imageSizes: c.imageSizes ?? [], aspectRatios: c.aspectRatios ?? [],
              outputFormats: c.outputFormats ?? [], backgrounds: c.backgrounds ?? [],
              supportsEdits: c.supportsEdits ?? true,
              supportsReferenceImages: c.supportsReferenceImages ?? false,
              supportsAdvancedOperations: c.supportsAdvancedOperations ?? false,
              protocol: c.protocol ?? '',
            })),
          /*
           * 排法：后台配过的在前（管理 → 模型那一屏拖出来的顺序），没配过的按 videoRank
           * 家族权重跟在后面（H3 → seedance → omni → 没见过的 → VEO）。停用的整条不发。
           * `label` 发的是**昵称优先**的那个名字，`modelLabel` 是网关报的原名 —— 两个都要，
           * 卡上显示昵称，悬停露真身，不然上游报错里的 id 用户对不上号。
           */
          videoModels: decorate('video',
            [...d.videoModels].sort((a, b) => videoRank(a) - videoRank(b)),
          ).map((m) => ({
            id: m.id, limits: m.limits, label: m.displayName, modelLabel: m.label, description: m.description, durations: m.durations, aspectRatios: m.aspectRatios,
            viaSource: m.viaSource, selectable: m.selectable, available: m.available, declaredAvailable: m.declaredAvailable, availability: m.availability,
            resolutions: m.resolutions, pointRate: m.pointRate, modes: m.modes, defaults: m.defaults,
            billingType: m.billingType ?? (m.pointRate == null && m.fixedPoints != null ? 'fixed' : 'per_second'),
            fixedPoints: m.fixedPoints ?? null,
            maxReferenceImages: m.maxReferenceImages,
            // 参考素材那三栏一起给：全能参考那一档收几张图、几段视频、几段音频，
            // 卡上要按它标灰（`maxReferenceVideos: 0` 的模型连了视频也送不出去）
            maxReferenceVideos: m.maxReferenceVideos,
            maxReferenceAudios: m.maxReferenceAudios,
            /*
             * 参考视频 / 音频的**时长**闸门，跟上面那两栏是两件事：那是条数，这是每条多长。
             * 按模型给（Seedance 2.5 是 2–30 秒 / 合计 30，2.0 系列和其余是 2–15 / 15），
             * 因为写死一个 15 就等于拿 2.0 的数去裁 2.5 的素材（2026-09-04 那桩）。
             */
            refMedia: m.limits?.timedMax == null ? null : { minSeconds: m.limits.timedMin, maxSeconds: m.limits.timedMax, totalSeconds: m.limits.timedTotal },
            // 采样步数：只有本地部署的模型报这一栏，没有的模型那一格就不该出现
            inferenceSteps: m.inferenceSteps ?? null,
            maxPromptLength: m.maxPromptLength ?? null,
            // 下限那一头也带出去：只有 omni 那四条报（8），太短上游回的是一句没头没尾的报错
            minPromptLength: m.minPromptLength ?? null,
            // 视频高级设置也只按实时 capability 出现；换模型后旧值留在卡里但不会误送。
            negativePrompt: m.capabilities?.negativePrompt ?? false,
            webSearch: m.capabilities?.webSearch ?? false,
            autoDuration: m.capabilities?.autoDuration ?? false,
            /*
             * 会不会做**视频编辑**（片段重拍靠它）。网关的 `modes[]` 里永远查不到 ——
             * 官方那头它是创建任务时的 `omni_reference_task_type`，默认 auto、模型自己判，
             * 源片走普通 `reference_video`（`gateway/seedance.ts` 的 `videoEdit`）。
             * 前端拿它决定片段重拍那条胶片条给不给按。
             */
            videoEdit: !m.viaSource && supportsVideoEdit(m.id),
            seed: m.capabilities?.seed ?? false,
            seedRange: m.seedRange ?? null,
            /*
             * 走哪路渠道。**没有它，下拉里有两行长得一模一样。**
             * 2026-09-01 上游把 seedance 官方版接了进来，于是同一个 label
             * （「Seedance 2」「Seedance 2 Fast」）各有两条：一条 channelLabel 是「渠道C」，
             * 一条是「官方」，而价钱能差三倍（5 秒 1080p：渠道C 45 点、官方 140 点）。
             * MiniMax 那几条不受影响是因为它们的「官方」写在 label 里，seedance 这几条没写。
             * 所以这一栏从「只用来解释现象」升级成了**下拉必须显示的字段**。
             */
            channelLabel: (m as { channelLabel?: string }).channelLabel ?? null,
            /*
             * 按清晰度分档的每秒单价。卡上那个 ⚡ 报价原来只读扁平的 pointRate ——
             * 而扁平那栏等于 720p 那一档，于是选 1080p 时页面上报的和真扣的差一大截
             * （Seedance 2 官方：报 12，实收 28）。服务端 videoPoints 2026-09-01 已经改成读它，
             * 页面这一半得拿到同一份数据才能报同一个数。
             */
            pointRates: m.pointRates ?? null,
            /*
             * **这条模型的单价，已经写成一句话了**（`priceLabel`）。
             * 2026-09-04 起页面不再自己拿 pointRate / pointRates / fixedPoints 拼这句 ——
             * 那是第二份实现，而它在上游加 `fixedPointRates` 那次跟服务端一起漏了。
             * 一口价分档也在这一句里摊开（「最高 167 点/条（480p 152 / 720p 152 / 1080p 167）」）。
             * CLI 的 `pop models` 和后台模型管理念的是同一个函数，三处一个字都不会差。
             */
            price: priceLabel(m as never),
            // 「没有开关」不等于「没有声音」（见 gateway/types.ts 的 nativeAudio）
            nativeAudio: m.capabilities?.nativeAudio ?? false,
            /*
             * 卡上那颗「生成音频」能不能真拨动。**跟上面那栏是两件事**：
             * nativeAudio 是「始终有声、不收开关」，这一栏是「我们送不送得出去」。
             * 画布的 soundLock 按它判灰，漏了这一栏它读到 undefined，
             * 于是 21 个模型全被判成「没有开关」—— 那颗按钮就整排灰死。
             * 口径和 /api/models 的同名字段是同一句话，改一处要一起改。
             */
            audioSwitch: m.capabilities?.generateAudio === true,
            // 源站目录已经给出 modes / 参考素材上限；不能再用旧适配状态把所有参考档统一判死。
            // 直连渠道的 refused 仍来自本地真实失败记录。
            refused: m.viaSource ? [] : [...refusedVideoModes(m.id)],
            ...marksOf(m, iCert),
          })),
          error: null,
        }
      } catch (err) {
        // 拉不到就让前端显示「模型清单暂时拉不到」，而不是拿一份过期的枚举糊弄
        models = { imageModels: [], videoModels: [], error: err instanceof Error ? err.message : String(err) }
      }
      /*
       * 音频那一族单独一次拉、单独一个错误位（`discoverAudio` 上写了为什么不并进 discover）：
       * 拉不到只让音频卡的模型下拉写「清单拉不到」，图片 / 视频那两份照常。
       * 音色 303 条一起下发（32 KB）：弹窗里的搜索 / 筛选 / 翻页全在这份上做，
       * 上游不认分页参数，再开一个接口也只是把同一份搬一次。
       */
      let audio: Record<string, unknown> = { audioModels: [], audioVoices: [], audioModelDefault: null, audioError: null }
      try {
        const ad = await discoverAudio()
        audio = {
          /*
           * 贴皮 + 滤停用 + 按后台顺序，跟图片 / 视频那两份一样走 decorate（2026-09-22 起，
           * 之前音频这份是裸清单，后台配了昵称 / 停用画布上看不见）。
           * label 是昵称优先、modelLabel 是网关原名 —— 卡上显示昵称，悬停露真身。
           */
          /* 下拉顺序：音频生成那一档排第一，其余照后台配的顺序。
             decorate 自己会按后台 sort 重排、把没配过的压到最后 —— 所以排第一要在它之后做 */
          audioModels: decorate('audio', ad.models).sort((a, b) => Number(!audioGenInfo(a)) - Number(!audioGenInfo(b))).map((m) => ({
            id: m.id, label: m.displayName, modelLabel: m.label, description: m.description, modes: m.modes, provider: m.provider,
            channelLabel: m.channelLabel ?? null,
            ...marksOf(m, iCert),
            // 语音还是音乐，底行按它换胶囊（语音：音色；音乐：模式）。判据是上游的 modes，不按名字猜
            speech: m.modes.includes('speech'),
            // 音频生成（seed-audio，10-24）：参考上限、格式 / 采样率 / 调节取值域、按分钟单价。不是这一档就是 null
            gen: audioGenInfo(m),
            billingType: m.viaSource ? null : m.billingType ?? (m.pointRate == null && m.fixedPoints != null ? 'fixed' : 'per_character'),
            fixedPoints: m.fixedPoints ?? null, pointRate: m.pointRate ?? null,
            // 卡上按字现算（canvas.ts audioCost，跟 domain/models.ts 的 audioPoints 同一个公式）；上限按满字数全汉字算，不是网关报的 11
            minPoints: m.pricing?.minPoints ?? m.minPoints ?? null, maxPoints: audioPoints(m, '字'.repeat(Number(m.maxPromptLength) || 0)),
            maxPromptLength: m.maxPromptLength ?? null,
            viaSource: m.viaSource, selectable: m.selectable, available: m.available, declaredAvailable: m.declaredAvailable, availability: m.availability,
            price: audioPriceLabel(m),
          })),
          // preview：试听（我们自己合成的一句，上游没给，见 domain/voice-previews.ts）；没生成过的那条就没有这一格
          audioVoices: ad.voices.map((v) => { const pv = previewOf(config.dataDir, v.id); return { id: v.id, name: v.name, description: v.description, ...(pv ? { preview: pv } : {}) } }),
          sourceAudioRecheckAt: nextSourceModelCheck(ad.models),
          /* 后台「模型 → 音频」那颗「默认」优先，没配过才是网关报的 default（今天 music-3.0） */
          audioModelDefault: decorate('audio', ad.models).some(m => m.id === (defaultAudioModel() ?? ad.modelDefault)) ? (defaultAudioModel() ?? ad.modelDefault) : null,
          /* 语音模型不选音色时用哪一个（「少女音色」，domain/models.ts 的 defaultVoiceId）。服务端下单同一条规矩 */
          audioVoiceDefault: defaultVoiceId(ad.voices) ?? null,
          audioError: null,
        }
      } catch (err) {
        audio = { audioModels: [], audioVoices: [], audioModelDefault: null, audioError: err instanceof Error ? err.message : String(err) }
      }
      /*
       * `llmReady` 是**中转**（config.llm）通不通，跟上面那份生成网关的模型清单不是一回事。
       * 前端要它是为了底行那颗「扩写」：配了就是一颗真按钮，没配就压成灰、
       * 点了说清楚为什么（和运镜/特效那几颗同一条规矩）——
       * 不能等用户点下去再吃一个 503，那条路上 api() 还会重发满 90 秒。
       */
      /*
       * `llmModel` 现在**只用来判「配没配中转」** —— 文本卡上那格药丸念的是助手名
       * （canvas.ts 的 AGT_NAME），不是型号，那是用户 2026-08-23 拍的板。
       * 这一格留着是因为前端拿它判空；没配中转时是空串，那一格自己压成灰。
       *
       * `agents` 是抽屉里那个「让谁跑」能选的几位。**只下发名字，不下发型号** ——
       * 规矩 9 是「底座是哪一家不对外说」，而画布不是只有所有者看得见
       * （会话按用户隔离，跑的是同一套部署）。前端切换也按名字传回来，
       * 服务端再查型号，于是型号一个字都不进浏览器。
       */
      return json(res, {
        specs: NODE_SPECS,
        generationChannel: channelOf('generation'),
        sourceCatalog: channelOf('generation') === 'popxtv' || channelOf('llm') === 'popxtv' ? sourceSnapshotStatus() : null,
        // S7 已接通 workspace 素材上传与引用。模型是否收某类参考继续读各模型的
        // modes / maxReference* / sourceUnavailable，不能用全局旧文案把参考按钮全部禁用。
        sourceUnavailable: channelOf('generation') === 'popxtv' ? { ...MEDIA_UNAVAILABLE, references: '' } : {},
        sourceLlmUnavailable: channelOf('llm') === 'popxtv' ? {
          vision: cachedSourceModels().some(m => m.vision) ? '' : '源站暂不支持视觉能力声明，暂不能确认可用的识图 / 拉片模型',
          webSearch: cachedSourceModels().some(m => m.webSearch) ? '' : '源站暂不支持内置联网搜索能力声明',
        } : {},
        /*
         * 动词条上那几颗的次序 / 名字 / 角标 / 摆不摆（后台「画布工具」那一页配的）。
         * **停用的这儿直接不出现** —— 前端拿不到就画不出来，不用在浏览器里再判一次。
         * 一个字都不在 canvas.ts 里写死，理由同「不要在调用方写死模型、价格或参数选项」。
         */
        toolbar: canvasToolbar(),
        officialStyles: officialStyles.list(false).map(({ content, ...style }) => style),
        /*
         * 三档上传上限。下发而不是让前端写死，跟「不要在调用方写死模型、价格或参数选项」
         * 同一条：这几个数在 `pipeline/media.ts`，改那儿一处就够，不用记得还有个前端。
         *
         * 前端只拿它**说人话**（"这段片子 520 MB，超过上限 500 MB"），
         * **不拿它当闸** —— 真正判超没超的是服务端那条边收边数的路（uploads）。
         * 前端先拦一道是为了省掉「传了两分钟才被拒」，不是为了替代它。
         */
        /*
         * `chunk` 是「超过这个数就分片传」那条线（`POST /api/uploads/chunk`）。
         * 和上面三个一样下发不写死，但它跟它们不是一类：那三个是**产品边界**，
         * 这个是**公网那头的物理限制**（反代按请求活了多久掐，见 chunk 路由上面那张表）。
         */
        uploadLimits: { image: MAX_UPLOAD, video: MAX_VIDEO_UPLOAD, audio: MAX_AUDIO_UPLOAD, chat: MAX_CHAT_UPLOAD, chunk: MAX_UPLOAD_CHUNK },
        llmReady: config.llmReady,
        llmModel: config.llmReady ? config.llm.model : '',
        agents: config.llmReady ? agentList().map((a) => a.name) : [],
        agentMarks: config.llmReady ? agentTestList().map(a => ({ name: a.name, badge: a.badge, tag: a.tag, certified: a.certified, locked: a.certified && !isCertified(me), color: a.color, mascot: a.mascot, testFailure: a.testFailure })) : [],
        agentBilling: config.llmReady ? agentList().map(a => ({ name:a.name, chargeEnabled:false })) : [],
        /*
         * 剧本创作 / 导演分镜输入栏「选择剧本模型」那张浮层：**就是后台助手那一批**（2026-10-08 用户拍板，和自由创作同一份），
         * key 是助手 id、名字是助手名、说明是后台填的角标，再带上和「让谁跑」同样的标签 / 认证锁。
         * 型号和分组不进浏览器（规矩 9），第一位是默认。
         */
        /* 「偏好」那颗的当前值（一个账号一份）。新对话默认哪位、默认自不自动，前端从这里读 */
        prefs: userPrefs.get(me.sub),
        scriptModels: config.llmReady ? agentTestList().map((a) => ({
          key: a.id, label: a.name, description: a.badge, tag: a.tag, certified: a.certified, locked: a.certified && !isCertified(me),
          testFailure: a.testFailure,
        })) : [],
        ...(models as object),
        ...audio,
        /*
         * 3D 卡（Tripo）那一份：模型 / 用途 / 贴图档 / 动作 / 骨架 / 导出去向。Tripo 没有发现接口，
         * 清单是文档里那几条（gateway/tripo-catalog.ts）；没配密钥就是 null，前端那张卡压成「没接好」。
         */
        model3d: model3dCatalog(tripoConfigured()),
      })
    }

    /**
     * POST /api/prompt/expand —— 提示词扩写（底行那颗 ✎，tooltip「提示词优化」）。
     *
     * 为什么值得做：这颗钮是让新人写得动 5000 字的那个台阶。
     * **生成网关**没有文本模型；中转（`config.llm`）这条路是后来才通的，
     * Agent 就跑在它上面。所以这颗钮能接了。
     *
     * **只回建议，不落库**（同 skill optimize）：写不写回提示词框是前端那一下的事，
     * 用户还能撤销。服务端替他改掉，等于把他写的那句话换成模型的猜测，还没有回头路。
     *
     * 三条硬规矩，一条都不能松：
     *   · `{{Image 2}}` 这类引用令牌**必须原样带回来**。它们是连线的锚
     *     （前端 MENT_RE / 服务端 domain/mentions.ts），模型顺手改成「第二张图」
     *     的话，屏幕上看着没差，连线一改却不会跟着变 —— 静悄悄坏掉的那一种。
     *   · 玩法头（`playbookPrompt`）不进来也不出去：前端只把正文那截发过来。
     *   · 花的是 token 不是生成点数，记账走 `llmSpend`，不开产物行 ——
     *     产物行必须挂在某一镜/资产上，而这一发只是改了一句话。
     */
    if (method === 'POST' && seg[1] === 'prompt' && seg[2] === 'expand') {
      if (!me) return json(res, { error: '先登录' }, 401)
      if (!config.llmReady) {
        return json(res, llmConfigurationError(), 503)
      }
      const ok = canSpend(me, undefined, 'llm')
      if (!ok.ok) return json(res, { error: ok.reason }, 402)
      if (!firstTime(req, me.sub)) return json(res, { skipped: '这一下已经算过了' })
      const b = await readJson<{ text?: unknown; kind?: unknown; model?: unknown; mode?: unknown; ref?: unknown }>(req)
      const text = typeof b.text === 'string' ? b.text.trim() : ''
      if (!text) return json(res, { error: '提示词是空的，先写一句再扩写' }, 400)
      // 上限跟着这一段的用途走：再长就不是「一句话扩成一段」，而是让模型重写一整篇
      if (text.length > 4000) return json(res, { error: '这段已经够长了（超过 4000 字），扩写帮不上忙' }, 400)
      const expandNode = typeof b.ref === 'string' ? nodes.get(b.ref) : null
      const expandFilm = expandNode ? films.get(expandNode.filmId) : null
      const expandFilmId = expandFilm?.ownerSub === me.sub ? expandFilm.id : null
      const isVid = b.kind === 'video'
      const model = typeof b.model === 'string' ? b.model.slice(0, 80) : ''
      const mode = typeof b.mode === 'string' ? b.mode.slice(0, 40) : ''
      const r = await respond({
        instructions: [
          `你在帮人把一句${isVid ? '视频' : '图片'}生成提示词写得更完整。`,
          '规则：',
          '1. **只回扩写后的提示词本身**，不要前言、不要解释、不要引号包起来、不要 Markdown。',
          '2. 保留原句的意思和语言（中文进中文出，英文进英文出），不要换题材、不要加原句里没有的剧情。',
          '3. 形如 {{Image 2}} {{Video 1}} {{Audio 3}} {{Node "林夏"}} 的令牌是画布上的引用，',
          '   **必须一字不改地原样保留**（带引号那种连引号和里面的名字都不许动），',
          '   位置也尽量别挪 —— 它们指的是连进这个节点的素材。',
          isVid
            ? '4. 往这几件上补：主体和动作、镜头怎么动（推/拉/摇/移/固定）、景别、光线、环境、材质质感、节奏。'
            : '4. 往这几件上补：主体细节、构图和景别、光线、色调、环境、材质质感、画面风格。',
          '5. 长度控制在原句的 2~4 倍，最多 400 字。宁可短而具体，不要堆形容词。',
        ].join('\n'),
        /*
         * 2026-08-25 用户要求这颗钮改走便宜底座（默认跟着助手表第一位，也就是莎莎）。
         * 敢换是因为**这条路一张图都不送** —— 纯文本进纯文本出。
         * 同样跑在 respond() 上的 look_at / 文本卡 / 拉片都要看画面，那几条不动：
         * 便宜底座的 vision 一次都没验过（config.ts `model` 那一格记了同一条判据）。
         */
        model: expandModel(),
        text: [
          model ? `模型：${model}` : '',
          mode ? `模式：${mode}` : '',
          '原提示词：',
          text,
        ].filter(Boolean).join('\n'),
        /*
         * 1200 是 gpt-5.6-sol 时代的数，换底座当天实测**不够**：
         * 同一句话在豆包上要 1892 个 output token 才写完 584 字 ——
         * 它的 reasoning 和正文共用这一份预算，1200 当场 `incomplete: length`，
         * 抛出去是「模型没答完」502。**这不是省钱的旋钮**：模型早停就不收，
         * 调高只是把「写到一半被砍」换成「写完」，所以按最坏情况留够。
         */
        maxOutputTokens: 4000,
      })
      // 记账排在「回包能不能用」之前 —— token 已经烧掉了，白烧的那几发才是要查的
      llmSpend.add({
        sub: me.sub, kind: 'prompt_expand', filmId: expandFilmId,
        ref: typeof b.ref === 'string' ? b.ref.slice(0, 60) : null,
        model: r.pricing.model,
        inputTokens: r.usage.inputTokens, outputTokens: r.usage.outputTokens,
        cachedTokens: r.usage.cachedTokens, cacheWriteTokens: r.usage.cacheWriteTokens,
        yuan: r.yuan, points: r.points,
        latencyMs: r.timing.latencyMs, attempts: r.timing.attempts, routeGroup: r.timing.routeGroup,
      })
      const out = r.text.trim()
      if (!out) {
        // 那颗钮失手时弹一条提示（位置见 node-menus.md §11：254×50 @(673,60) z9999）
        return json(res, { error: '优化没返回内容，请再试一次', points: r.points }, 502)
      }
      /*
       * 令牌少了就当这一发没成 —— 宁可让人再点一次，也不能把带引用的提示词
       * 换成一段没有引用的。丢了引用这件事，用户下一次运行才会发现，那时钱已经花了。
       */
      /*
       * 口径收在 `domain/mentions.ts` 一份。这儿原来手抄了一份 MENTION_RE 的副本
       * （第四份），于是这道防线只认「词+空格+数字」：LLM 把 `{{Node "林夏"}}`
       * 或者 `{{Panorama1}}` 这类删掉时，两边数出来都是空，比对通过、令牌静悄悄没了。
       */
      const toks = (s: string) => mentionTokens(s).join('|')
      if (toks(out) !== toks(text)) {
        return json(res, {
          error: '模型把提示词里的素材引用改掉了（{{Image N}} 这类），这一发不采用 —— 再点一次试试',
          points: r.points,
        }, 502)
      }
      return json(res, { text: out, points: r.points, model: r.pricing.model, saved: false })
    }

    /**
     * POST /api/prompt/translate —— 提示词翻译（生成条底行那颗「文A」，tooltip「翻译提示词」）。
     *
     * 方向自动判 —— 中文译成英文、英文译成中文；
     * 整段替换。跟 prompt/expand 同一条路：便宜底座、记账走 llmSpend、不开产物行、{{…}} 引用令牌一个都不许丢。
     * 前端那句「提示词为空，请输入内容后点击」在点的那一刻就拦了，这儿再拦一次是给别的调用方的。
     */
    if (method === 'POST' && seg[1] === 'prompt' && seg[2] === 'translate') {
      if (!me) return json(res, { error: '先登录' }, 401)
      if (!config.llmReady) return json(res, llmConfigurationError(), 503)
      const ok = canSpend(me, undefined, 'llm')
      if (!ok.ok) return json(res, { error: ok.reason }, 402)
      if (!firstTime(req, me.sub)) return json(res, { skipped: '这一下已经算过了' })
      const b = await readJson<{ text?: unknown; ref?: unknown }>(req)
      const text = typeof b.text === 'string' ? b.text.trim() : ''
      if (!text) return json(res, { error: '提示词为空，请输入内容后点击' }, 400)
      if (text.length > 10000) return json(res, { error: '这段太长了（超过 1 万字），分几段再翻' }, 400)
      // 方向自动判：中文译英文、英文译中文（domain/prompt-translate.ts，音频生成的「语种」也走这一份）
      const to = promptLang(text) === 'zh' ? 'en' : 'zh'
      const ref = typeof b.ref === 'string' ? nodes.get(b.ref) : null
      const refFilm = ref ? films.get(ref.filmId) : null
      try {
        const r = await translatePrompt({ text, to, sub: me.sub, filmId: refFilm?.ownerSub === me.sub ? refFilm.id : null, ref: typeof b.ref === 'string' ? b.ref : null })
        return json(res, r)
      } catch (err) {
        return json(res, { error: err instanceof Error ? err.message : String(err) }, 502)
      }
    }

    /**
     * GET /api/breakdown/quote —— 拉一次片大概几点。不花钱。
     *
     * 卡上那一格是价钱 —— 而价钱**一个数都不写死**：
     * `estimatePoints` 现拉中转的 `/api/pricing` + `/api/status` 现算
     * （`gateway/llm.ts`，跟 CLAUDE.md「不要在调用方写死模型、价格或参数选项」同一条）。
     *
     * `frames` 只是估算用的帧数，默认 20（一段一分钟的片子实测切出来的量级）；
     * 固定开销 7,145 token 占大头，0 帧和 40 帧之间也只差 1.4 点。
     * **真扣多少以跑完那一发回包的 `usage` 为准**，这儿给的是让人敢按下去的那句话。
     */
    if (method === 'GET' && seg[1] === 'breakdown' && seg[2] === 'quote') {
      if (!me) return json(res, { error: '先登录' }, 401)
      if (!config.llmReady) {
        return json(res, {
          points: null,
          // 没配 key 不是「不能用」，是降级：切割那一半照跑，命名留给用户自己的 AI
          why: '尚未配置大模型渠道：本地切分、分镜帧和音轨仍可使用；需 AI 识别时请联系所有者配置 AI 渠道',
        })
      }
      const want = Number(url.searchParams.get('frames') ?? 20)
      const frames = Math.min(config.llm.maxFrames, Math.max(0, Number.isFinite(want) ? want : 20))
      try {
        const p = await pricing()
        /* 「逐帧拉片」那颗配了价就按配的报 —— 真跑那一下走 runBreakdown 的 toolCharged，
           两处读的是同一张表、同一个函数，所以报的和扣的对得上 */
        const up = await estimatePoints(frames)
        return json(res, { points: toolPrice(toolPriceRule('breakdown'), up), frames, model: p.model, group: p.groupName })
      } catch (err) {
        // 取不到价目表就说不出价。编一个数字出来比不报价更坏（跟 playbooks 那条同一个道理）
        return json(res, { points: null, why: err instanceof Error ? err.message : String(err) })
      }
    }

    /**
     * GET /api/playbooks —— 有哪些玩法、各自干什么、大概多少钱。不花钱。
     *
     * 提示词全文一起给：
     * 用户的 AI 拿到之后可以自己判断这个玩法合不合用，也可以照着改一句再送 ——
     * 藏起来只会逼它去猜我们在提示词里写了什么。
     */
    if (method === 'GET' && seg[1] === 'playbooks' && !seg[2]) {
      let pointsPerRun: number | null = null
      try {
        const d = await discover()
        // 报的是「一张图大概多少钱」。玩法**现在会挑模型**了（`models` 那一栏），
        // 十七条里十四条落在同一个，就拿它报价；
        // 它不在这套部署里才退回影片默认模型 —— 报一个跑不到的模型的价没有意义
        const have = new Set(d.imageModels.map((m) => m.id))
        const pref = PLAYBOOKS.map((p) => p.models.default).find((m) => have.has(m))
        const id = pref ?? d.imageModelDefault ?? d.imageModels[0]?.id
        if (id) pointsPerRun = imagePoints(d, id)
      } catch {
        // 拉不到就不报价。编一个数字出来比不报价更坏
      }
      return json(res, {
        playbooks: PLAYBOOKS.map((p) => ({
          // blurb 是面板条目里那一行小字，hint 是长的那句。
          // 两份都带出去：画布只放得下 blurb，CLI 和用户的 AI 要的是 hint 里那句「什么时候用」
          id: p.id, scene: p.scene, label: p.label, group: p.group,
          blurb: p.blurb, hint: p.hint,
          /*
           * 这条玩法**这套部署里**一次多少点。以前只有下面那个全局的 ——
           * 那时按哪颗都收一样的钱，一个数就够。所有者能逐颗配价之后
           * （后台「画布工具」），打光可能 ×2 而九宫格照旧，一个数就不够了。
           * 没给那颗配过的，这儿跟全局那个一模一样。
           */
          pointsPerRun: toolPrice(toolPriceRule(toolOfPlaybook(p.id)), pointsPerRun),
          // 适合挂在什么图上。画布选中一个节点时照它挑该推哪几个；
          // 用户的 AI 也照它决定「现在这一步该主动提哪个玩法」
          suits: suitsOf(p.id),
          // 输入框那句灰字，和「文字/图各是必须还是可选」。
          // 前端照 inputRequirement 决定拦不拦，不再自己分必填选填
          placeholder: p.placeholder,
          inputRequirement: p.inputRequirement,
          // 这条玩法自己覆盖的清晰度/画质/比例。画质那一栏我们这边是死数据 ——
          // `imageParams` 每次都把质量参数顶到最强档，摆个「标准/高」的选择器等于摆个假开关
          resolution: p.resolution ?? null,
          quality: p.quality ?? null,
          ratio: p.ratio ?? null,
          aspectRatio: aspectRatioOf(p) || null,
          // 在哪几个位置露脸。只有 agent_slash 的那两条，画布上不画，这儿照样给
          showIn: p.showIn,
          // 这条玩法认哪几个出图模型、默认哪个。
          // 带出去是为了让用户的 AI 知道「不指定 model 会跑在哪个模型上」——
          // 2026-08-31 之前不带，于是它只能假设跑影片默认值，而那正是九宫格跑歪的原因
          models: p.models,
          isNew: p.isNew === true,
          prompt: p.prompt,
          // 一张参考图都没接时真正发出去的那一版（`image` 那五条没有这一栏 ——
          // 它们没图就该被拦住）。换版是在**跑那一刻**决定的：挑玩法的时候
          // 节点可能还没接图、之后又接上，把文案冻死在 params.prompt 里两头都会错
          promptNoRef: p.promptNoRef ?? null,
          // 人像质感是十七条里唯一一条点开不是普通提示词框的
          ...(p.id === 'portrait-texture'
            ? { portrait: { groups: PORTRAIT_OPTIONS, axes: PORTRAIT_EMOTION_AXES, emotions: PORTRAIT_EMOTIONS } }
            : {}),
        })),
        groups: PLAYBOOK_GROUPS.map((g) => ({ key: PLAYBOOK_GROUP_KEYS[g], label: g })),
        pointsPerRun,
        note: '一个玩法 = 一次出图，价钱就是一张图的钱（实际扣点以任务返回的 chargedPoints 为准）。'
          + '用 POST /api/films/:filmId/nodes/:nodeId/playbook 挑一条，加 ?run=1 才真的下单。'
          + 'target=self 写进这个节点自己的提示词框（这个节点可以还没出图）；'
          + 'target=new（缺省）在旁边另开一个节点、把这个节点的图挂成参考图 1，那条要求源图已经有图。'
          + 'inputRequirement 才是「能不能跑」的判据：prompt 的两条必须有文字，'
          + 'prompt_or_image 的十条文字或图有一个就行，image 的五条必须有图。',
      })
    }

    /**
     * POST /api/playbooks/:id/prompt —— 这几个档位拼出来的提示词长什么样。不花钱、不建东西。
     *
     * 只有一个调用方，但少了它就没法做对：画布上那枚玩法芯片背后是**一整段模板**，
     * 人像质感那五组档位一改，这段就得重拼。拼法（哪几句话、什么次序、
     * 档位怎么翻成人话）全在 `domain/playbooks.ts` 的 PORTRAIT_PHRASE 里，
     * 在前端照抄一份 = 两处各改各的，迟早对不上，而对不上的代价是花钱出一张按错档位画的图。
     *
     * `head` 是不带那句 brief 的模板全文 —— 芯片认自己代表哪一段，靠的就是它。
     */
    if (method === 'POST' && seg[1] === 'playbooks' && seg[2] && seg[3] === 'prompt') {
      const pb = getPlaybook(decodeURIComponent(seg[2]))
      if (!pb) return json(res, { error: '没有这个玩法' }, 404)
      const b = await readJson<Record<string, unknown>>(req)
      const portrait = b.portrait && typeof b.portrait === 'object'
        ? (b.portrait as Record<string, string>)
        : null
      const brief = typeof b.brief === 'string' ? b.brief : null
      return json(res, {
        id: pb.id,
        head: playbookPrompt(pb, null, portrait),
        prompt: playbookPrompt(pb, brief, portrait),
      })
    }

    /**
     * POST /api/films/:id/nodes/:nodeId/playbook —— 把一个玩法用到一个节点上。
     *
     * **两种终点，`target` 说了算**，因为这两条本来就是两条路：
     *
     * - `target: 'new'`（缺省）—— 源节点原封不动，旁边**新建一个出图节点**，
     *   源图连进它的参考图口。这是动词条九宫格 ⌄ 那条，
     *   也是 CLI / 用户的 AI 走的那条。玩法永远是加法：抽砸了删掉新节点，原图还在。
     * - `target: 'self'` —— **就地**写进这个节点自己的提示词框，画布上一个节点都不多。
     *   这是卡上打 `/` 和底行「预设」那两个入口。
     *   以前这两个入口也被接到 `'new'` 上，于是「在卡上挑一条玩法」变成了
     *   「在旁边长一张卡」，空节点还会被 409 拦住说「先出图」—— 两处都是想当然。
     *
     * 缺省留 `'new'` 是为了老调用（CLI、`skill.md`、用户的 AI）一个字都不用改。
     * **这不是遗留，是口径**：手册里那句「重装之后不要兼容旧做法」管的是 AI 该怎么调，
     * 不是线上接口该不该保留 —— 见 `web/skill.ts` 的 `INSTALLED_VERSION_CHECK`。
     *
     * 默认只落卡、不下单，`?run=1` 才真的出图。这两件事必须分得开：
     * 落卡不花钱，出图花钱，界面上误点一次不应该等于扣一次费。
     */
    if (method === 'POST' && seg[1] === 'films' && seg[3] === 'nodes' && seg[4] && seg[5] === 'playbook') {
      const film = myFilm(seg[2])
      if (!film) return json(res, { error: '影片不存在' }, 404)
      // 画布传节点 id；按镜头做片子的那头手里只有镜头 id / 镜号 / 资产名，一样收
      ensureGraph(film.id)
      const src = playbookSource(film.id, decodeURIComponent(seg[4]))
      if (!src) {
        return json(res, { error: '找不到源图。这里收节点 id、镜头 id、镜号或资产名' }, 404)
      }

      const b = await readJson<Record<string, unknown>>(req)
      const pb = getPlaybook(String(b.playbook ?? ''))
      if (!pb) {
        return json(res, { error: `没有这个玩法。可选：${PLAYBOOKS.map((p) => p.id).join(' / ')}` }, 400)
      }

      // 就地还是另开一张。见上面那段：`'self'` 是卡上那两个入口，缺省 `'new'` 是别的所有调用方
      const self = b.target === 'self'

      const wantRun = url.searchParams.get('run') === '1'
      // 校验全过了，下面开始改库。重发到此为止 —— 否则重发一次就多长一个节点出来。
      // （`'self'` 那条重发本来是幂等的，闸照留：少一个分支就少一处将来会被改错的地方）
      if (!firstTime(req, me.sub)) {
        return json(res, { replayed: true, graph: ensureGraph(film.id), ran: wantRun }, 202)
      }

      let node: GraphNode
      let undo: GraphOp[] = []
      try {
        const input = {
          brief: typeof b.brief === 'string' ? b.brief : null,
          /*
           * 「这一发只落卡」= 那句剧情可以在卡上补，不在这儿报错（见 PlaybookInput.draft）。
           *
           * `!wantRun` 也算：**不下单的调用一分钱都不花**，而两条故事板
           * （`inputRequirement: 'prompt'`）原来在没带 brief 的时候一律 400 —— 那道闸
           * 拦的是「挑」而不是「花钱」，跟这一轮拆掉画布上「先出图」是同一件错。
           * 空卡挑「故事板」是照落的：芯片进提示词框、灰字换成它那句
           * 「描述一个 10-15 秒内能演完的小剧情片段…」，剧情在卡上写。`skill.md` §4.5 给用户 AI 的
           * 那行 target:'self' 例子本来也没带 draft，照抄就吃 400。
           *
           * `?run=1` 那条照旧当场 400：那一发真要下单，而且拦在建节点之前 ——
           * 报错比先长出一张必然废掉的卡有用。
           */
          draft: b.draft === true || !wantRun,
          // 调用方可以整段换掉提示词。换了就完全按它的来，我们的模板不再拼进去
          prompt: typeof b.prompt === 'string' ? b.prompt : null,
          // 调用方没指定模型时，落这条玩法自己的偏好序。
          // 拿实际模型清单过一遍，一个都不在就留 null、回落影片默认值
          model: typeof b.model === 'string'
            ? b.model
            : await resolvePlaybookModel(pb, typeof b.resolution === 'string' ? b.resolution : null),
          // 清晰度：不填走这条玩法自己的默认值（脸部三视图 2K、720全景 2K、九宫格4K 锁 4K…）
          resolution: typeof b.resolution === 'string' ? b.resolution : null,
          // 人像质感那五组档位 + 情绪，别的玩法不读
          portrait: b.portrait && typeof b.portrait === 'object'
            ? (b.portrait as Record<string, string>)
            : null,
          horizontalAngle: Number.isFinite(Number(b.horizontalAngle)) ? Number(b.horizontalAngle) : null,
          verticalAngle: Number.isFinite(Number(b.verticalAngle)) ? Number(b.verticalAngle) : null,
          zoom: Number.isFinite(Number(b.zoom)) ? Number(b.zoom) : null,
          // 2026-09-16 打光面板换了一组参数：亮度 10–100 / 光源颜色 /
          // 主光源六向 / 轮廓光 / 智能模式那一段描述和预设。
          // 旧的三个（强度 / 色温 / 方向角）留着，历史节点还在用它们复现参数。
          lightBrightness: Number.isFinite(Number(b.lightBrightness)) ? Number(b.lightBrightness) : null,
          lightColor: typeof b.lightColor === 'string' ? b.lightColor : null,
          lightMain: typeof b.lightMain === 'string' ? b.lightMain : null,
          // 在光台上拖出来的自由方向（六个预设之外）。存单位向量，不存角度 ——
          // 角度有两种写法（数学 / 罗盘），存向量就不会在两处算得不一样
          lightVector: Array.isArray(b.lightVector) && b.lightVector.length === 3
            && b.lightVector.every((x) => Number.isFinite(Number(x))) ? b.lightVector.map(Number) : null,
          lightRim: typeof b.lightRim === 'boolean' ? b.lightRim : null,
          lightSmart: typeof b.lightSmart === 'boolean' ? b.lightSmart : null,
          lightBrief: typeof b.lightBrief === 'string' ? b.lightBrief : null,
          lightPreset: typeof b.lightPreset === 'string' ? b.lightPreset : null,
          lightingIntensity: Number.isFinite(Number(b.lightingIntensity)) ? Number(b.lightingIntensity) : null,
          colorTemperature: Number.isFinite(Number(b.colorTemperature)) ? Number(b.colorTemperature) : null,
          lightDirection: Number.isFinite(Number(b.lightDirection)) ? Number(b.lightDirection) : null,
          preserveSubject: typeof b.preserveSubject === 'boolean' ? b.preserveSubject : null,
        }
        const made = self
          ? applyPlaybookToNode(film.id, src, pb, input)
          : createPlaybookNode(film.id, src, pb, input)
        node = made.node
        // 画布拿它压撤销栈：这条路不走 POST /graph，逆操作只能从这儿捎回去
        undo = made.undo
      } catch (err) {
        const status = err instanceof PlaybookError ? err.status : 400
        return json(res, { error: err instanceof Error ? err.message : String(err) }, status)
      }

      if (wantRun) {
        const gate = canSpend(me, await quoteNode(node).catch(() => null), ['text', 'script', 'breakdown'].includes(node.type) ? 'llm' : 'generation')
        if (!gate.ok) {
          // 节点已经建好了，钱一分没花。说清楚这一半成了，别让调用方以为整件事失败了
          return json(res, {
            playbook: pb.id, node, undo, graph: ensureGraph(film.id), ran: false,
            error: gate.reason, need: gate.need ?? null, needTopUp: true,
          }, 402)
        }
        if (isFilmRunning(film.id)) {
          return json(res, {
            playbook: pb.id, node, undo, graph: ensureGraph(film.id), ran: false,
            error: '这张图正在跑整图，节点建好了但先没下单 —— 等它跑完再单独跑这个节点',
          }, 409)
        }
        const task = runNode(node.id, { userId: me.sub, onEvent: logEvent })
        background('playbook', task)
        /*
         * 玩法也认 `?wait=`。
         * 建节点 + 出图本来是一次调用两件事，只回节点不回结果，
         * 调用方还得自己回头去图里找那个节点，绕。
         */
        const ms = waitMs(url)
        if (ms) {
          const done = await raceWait(task, ms)
          if (done) {
            return json(res, {
              playbook: pb.id, node: nodes.get(node.id) ?? node, undo, graph: ensureGraph(film.id),
              ran: true, run: done,
            }, 201)
          }
        }
      }
      return json(res, {
        playbook: pb.id,
        node,
        undo,
        graph: ensureGraph(film.id),
        ran: wantRun,
        note: wantRun
          ? '已下单，进度看 node.data.run（画布本来就在轮询）'
          : `${self ? '玩法写进这个节点了' : '节点建好了'}，还没花钱。` +
            `要出图就 POST /api/films/${film.id}/nodes/${node.id}/run`,
      }, 201)
    }

    /**
     * POST /api/uploads —— 把一张图或一段视频传上来，拿到一条能用的路径。
     *
     * 补的是用户实测撞上的那堵墙：他的 AI 说自己「没有图片上传能力」。
     * 说得没错 —— 在这之前，参考图**只能由我们自己生成**（定妆照那条路），
     * 用户手上的实拍照、产品图、别处画好的分镜稿，一张都进不来。
     * 而「照着这张实拍图做」恰恰是最常见的开头。
     *
     * **2026-08-12 起也收视频**：逐帧拉片那颗按钮的第一步就是「上传视频」，
     * 而画布上唯一能承接「用户自己的素材」的是 upload 节点。落盘、鉴权、归档
     * 三条路一条都没变，变的只是多认一套魔数、多一档大小上限。
     *
     * 两种传法，因为 AI 的形态不一样：
     *   - 二进制：`--data-binary @a.jpg -H 'Content-Type: image/jpeg'` —— 命令行的 AI 用这条
     *   - base64：`{"data":"<base64>","filename":"a.jpg"}` —— 只会发 JSON 的 AI 用这条
     *
     * **视频只走二进制那条。** JSON 那条整个请求体要进内存，base64 还要再胖三分之一，
     * 一段 200 MB 的片子就是 267 MB 的字符串 —— 那不是上传，那是把容器压死。
     *
     * 文件名用内容哈希：同一份东西传两次是同一条路径，不会在盘上堆两份，
     * AI 重试也不会每次多一个文件。
     */
    if (seg[1] === 'director-phone') {
      res.setHeader('cache-control','no-store')
      try {
        if(method==='POST'&&!seg[2]){
          const pair=directorPhones.create(me.sub)
          const origin=String(req.headers.origin||('https://'+req.headers.host))
          const link=origin+'/director/phone.html#id='+pair.id+'&token='+pair.token
          return json(res,{id:pair.id,expires:pair.expires,link,iceServers:directorIceServers(pair.id),qr:await QRCode.toDataURL(link,{width:256,margin:2})})
        }
        if(method==='GET'&&seg[2])return json(res,directorPhones.read(seg[2],me.sub))
        if(method==='PUT'&&seg[2]){const data=await readJson<any>(req,110000);if(data.frame!==undefined)directorPhones.frame(seg[2],me.sub,data.frame);else directorPhones.offer(seg[2],me.sub,data.offer);return json(res,{ok:true,version:directorPhones.read(seg[2],me.sub).version})}
        if(method==='DELETE'&&seg[2]){directorPhones.remove(seg[2],me.sub);return json(res,{ok:true})}
        return json(res,{error:'接口不存在'},404)
      }catch(error){return json(res,{error:(error as Error).message},400)}
    }
    if(method==='POST'&&seg[1]==='director-textures'&&!seg[2]){
      const format=url.searchParams.get('format')||'',chunks:Buffer[]=[];let size=0
      for await(const chunk of req){size+=chunk.length;if(size>20*1024*1024)return json(res,{error:'纹理最大 20 MB'},413);chunks.push(chunk)}
      const data=Buffer.concat(chunks);try{validateDirectorTexture(data,format)}catch(error){return json(res,{error:(error as Error).message},415)}
      const dir=paths.uploads(me.sub);await mkdir(dir,{recursive:true});const name=createHash('sha256').update(data).digest('hex').slice(0,16)+'.'+format,dest=resolve(dir,name);await writeFile(dest,data);return json(res,{path:relative(config.dataDir,dest),size})
    }
    /**
     * Stage 3 director version history.  Version mutations travel through
     * the same optimistic scene revision guard as normal editor saves, so a
     * rollback or acceptance can never silently overwrite another window.
     * `requestId` makes a lost response safe to replay without duplicating a
     * snapshot or transition.
     */
    if (seg[1] === 'director-versions' && !seg[2] && (method === 'GET' || method === 'POST')) {
      if (!me) return json(res, { error: '先登录' }, 401)
      let body: any = method === 'GET' ? { nodeId: url.searchParams.get('nodeId') } : null
      if (method === 'POST') {
        try { body = await readJson<any>(req, 2_500_000) }
        catch (error) { return json(res, { error: error instanceof Error ? error.message : '请求体不是合法 JSON' }, 400) }
      }
      if (!body || typeof body !== 'object' || Array.isArray(body) ||
          Object.keys(body).some(k => !['nodeId', 'action', 'versionId', 'label', 'fromVersionId', 'toVersionId', 'transitionId', 'type', 'duration', 'expectedRevision', 'requestId'].includes(k))) {
        return json(res, { error: '版本请求无效' }, 400)
      }
      if (typeof body.nodeId !== 'string' || !body.nodeId) return json(res, { error: '缺少导演台节点' }, 400)
      const node = nodes.get(body.nodeId)
      const film = node ? myFilm(node.filmId) : null
      if (!node || node.type !== 'director' || !film) return json(res, { error: '导演台不存在' }, 404)
      const scene: any = node.data.directorScene
      if (!scene || !Number.isSafeInteger(scene.revision)) return json(res, { error: '请先保存初始导演台场景' }, 409)
      if (method === 'GET') {
        try {
          const canvasId = myCanvas(film.id, node.canvasId)
          return json(res, {
            nodeId: node.id,
            scene: structuredClone(scene),
            ...publicDirectorVersions(scene),
            graph: ensureGraph(film.id, canvasId),
            nodeArtifacts: graphCardArtifacts(film.id, canvasId),
          })
        }
        catch (error) { return json(res, { error: error instanceof Error ? error.message : '版本历史无效' }, 409) }
      }
      const action = body.action as DirectorVersionAction
      if (!['snapshot', 'accept', 'copy', 'rollback', 'transition', 'remove', 'removeTransition'].includes(action)) return json(res, { error: '版本操作无效' }, 400)
      if (!Number.isSafeInteger(body.expectedRevision) || body.expectedRevision < 0) return json(res, { error: '缺少有效的场景修订号' }, 400)
      if (typeof body.requestId !== 'string' || !/^[-a-zA-Z0-9_]{8,100}$/.test(body.requestId)) return json(res, { error: '缺少有效的版本请求号' }, 400)
      reapDirectorVersionCache()
      const cacheKey = `${me.sub}:${node.id}:${body.requestId}`
      const hashBody = { nodeId: node.id, action, versionId: body.versionId, label: body.label, fromVersionId: body.fromVersionId, toVersionId: body.toVersionId, transitionId: body.transitionId, type: body.type, duration: body.duration, expectedRevision: body.expectedRevision }
      const requestHash = createHash('sha256').update(JSON.stringify(hashBody)).digest('hex')
      const cached = directorVersionCache.get(cacheKey)
      if (cached) {
        if (cached.hash !== requestHash) return json(res, { error: '这枚版本请求号已经用于另一项操作' }, 409)
        if (cached.result) return json(res, { ...cached.result, replayed: true })
      }
      if (body.expectedRevision !== scene.revision) return json(res, { error: '场景修订冲突，请重新读取当前场景', conflict: true }, 409)
      try {
        const next = applyDirectorVersionAction(scene, { action, versionId: body.versionId, label: body.label, fromVersionId: body.fromVersionId, toVersionId: body.toVersionId, transitionId: body.transitionId, type: body.type, duration: body.duration })
        const canvasId = myCanvas(film.id, node.canvasId)
        const undo = applyOps(film.id, [{ op: 'updateNode', id: node.id, patch: { data: { directorScene: next, directorExpectedRevision: scene.revision } } }], { canvasId })
        const saved = nodes.get(node.id)?.data.directorScene as any
        if (!saved) throw Error('版本操作后场景不存在')
        const result = { ok: true, nodeId: node.id, action, replayed: false, scene: structuredClone(saved), undo, ...publicDirectorVersions(saved), graph: ensureGraph(film.id, canvasId), nodeArtifacts: graphCardArtifacts(film.id, canvasId) }
        directorVersionCache.set(cacheKey, { hash: requestHash, createdAt: Date.now(), result })
        return json(res, result, 201)
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        const conflict = /修订冲突|已被其他操作更新|场景已被其他/.test(message)
        return json(res, { error: message, conflict }, conflict ? 409 : 400)
      }
    }
    /**
     * Stage 4 model delivery package.  The director preview is deliberately
     * model agnostic; this endpoint is the hand-off boundary that resolves a
     * live video-model catalog entry into its legal duration, ratio, resolution,
     * input mode and reference list.  It is scoped to the owning film so a
     * project cannot accidentally borrow another project's media.
     */
    if (seg[1] === 'director-delivery' && !seg[2] && (method === 'GET' || method === 'POST')) {
      if (!me) return json(res, { error: '先登录' }, 401)
      let body: any = method === 'GET'
        ? { nodeId: url.searchParams.get('nodeId'), model: url.searchParams.get('model') || undefined }
        : null
      if (method === 'POST') {
        try { body = await readJson<any>(req, 2_500_000) }
        catch (error) { return json(res, { error: error instanceof Error ? error.message : '请求体不是合法 JSON' }, 400) }
      }
      if (!body || typeof body !== 'object' || Array.isArray(body) ||
          Object.keys(body).some(k => !['nodeId', 'model', 'mode', 'prompt', 'durationSeconds', 'aspectRatio', 'resolution', 'expectedRevision'].includes(k))) {
        return json(res, { error: '导演台交付请求无效' }, 400)
      }
      if (body.model !== undefined && typeof body.model !== 'string') return json(res, { error: '目标模型无效' }, 400)
      if (body.mode !== undefined && typeof body.mode !== 'string') return json(res, { error: '视频模式无效' }, 400)
      if (body.prompt !== undefined && typeof body.prompt !== 'string') return json(res, { error: '提示词无效' }, 400)
      if (body.durationSeconds !== undefined && (typeof body.durationSeconds !== 'number' || !Number.isFinite(body.durationSeconds) || body.durationSeconds < 0)) return json(res, { error: '时长参数无效' }, 400)
      if (body.aspectRatio !== undefined && typeof body.aspectRatio !== 'string') return json(res, { error: '画幅参数无效' }, 400)
      if (body.resolution !== undefined && typeof body.resolution !== 'string') return json(res, { error: '分辨率参数无效' }, 400)
      if (body.expectedRevision !== undefined && (!Number.isSafeInteger(body.expectedRevision) || body.expectedRevision < 0)) return json(res, { error: '场景修订号无效' }, 400)
      if (typeof body.nodeId !== 'string' || !body.nodeId) return json(res, { error: '缺少导演台节点' }, 400)
      const node = nodes.get(body.nodeId)
      const film = node ? myFilm(node.filmId) : null
      if (!node || node.type !== 'director' || !film) return json(res, { error: '导演台不存在' }, 404)
      const scene: any = node.data.directorScene
      if (!scene || !Number.isSafeInteger(scene.revision)) return json(res, { error: '请先保存初始导演台场景' }, 409)
      if (body.expectedRevision !== undefined && body.expectedRevision !== scene.revision) return json(res, { error: '场景修订冲突，请重新读取当前场景', conflict: true, sceneRevision: scene.revision }, 409)
      try {
        const catalog = await discover()
        // decorate filters models hidden by the administrator, keeping the
        // exact live model schema for adaptation and limits. An implicit film
        // default may have been hidden or retired since it was saved; in that
        // case choose the first currently visible model instead of trapping
        // the delivery panel on an unusable default. An explicitly requested
        // model still returns a clear unavailable error.
        const visibleModels = decorate('video', catalog.videoModels)
        const explicitModel = typeof body.model === 'string' && body.model.trim() ? body.model.trim() : null
        const model = explicitModel
          ? visibleModels.find(item => item.id === explicitModel)
          : visibleModels.find(item => item.id === film.draftVideoModel) || visibleModels[0]
        if (!model) return json(res, { error: explicitModel ? `视频模型 ${explicitModel} 当前不可用` : '当前没有可用视频模型' }, explicitModel ? 400 : 503)
        const requestedModel = model.id
        const assetsForDelivery: DirectorDeliveryAsset[] = []
        const seenPaths = new Set<string>()
        const addAsset = (asset: DirectorDeliveryAsset) => {
          if (!asset.path || seenPaths.has(`${asset.kind}:${asset.path}`)) return
          seenPaths.add(`${asset.kind}:${asset.path}`); assetsForDelivery.push(asset)
        }
        const safeRelative = (value: unknown): string | null => {
          if (typeof value !== 'string' || !value || value.length > 2000) return null
          const normalized = value.replaceAll('\\', '/')
          if (normalized.startsWith('/') || normalized.includes('..') || normalized.includes(':')) return null
          return normalized
        }
        for (const shot of Array.isArray(scene.shots) ? scene.shots : []) {
          const path = safeRelative(shot?.url)
          if (path && path.startsWith('uploads/')) addAsset({ id: String(shot.id || randomUUID()), kind: 'image', path, source: 'director-shot', name: '导演台截图', })
        }
        for (const object of Array.isArray(scene.objects) ? scene.objects : []) {
          const path = safeRelative(object?.asset)
          if (path && path.startsWith('uploads/')) addAsset({ id: String(object.id || randomUUID()), kind: 'model', path, source: 'director-object', name: String(object.name || '导演台模型') })
        }
        for (const edge of edges.incoming(node.id)) {
          const source = nodes.get(edge.sourceId)
          if (!source || source.filmId !== film.id) continue
          const kind: DirectorDeliveryAsset['kind'] = source.type === 'audio' ? 'audio' : source.type === 'video' || source.type === 'video-clip' ? 'video' : source.type === 'image' || source.type === 'upload' ? 'image' : 'model'
          if (kind === 'model') continue
          const files = outputFiles(source)
          for (const file of files) {
            const path = safeRelative(relative(config.dataDir, file))
            if (!path) continue
            addAsset({ id: source.id, kind, path, source: `canvas:${source.id}`, name: source.name || source.type, duration: Number(source.data?.seconds) > 0 ? Number(source.data.seconds) : undefined, width: Number(source.data?.width) > 0 ? Number(source.data.width) : undefined, height: Number(source.data?.height) > 0 ? Number(source.data.height) : undefined })
          }
        }
        const delivery = adaptDirectorDelivery(scene, model, {
          modelId: requestedModel,
          mode: body.mode,
          prompt: typeof body.prompt === 'string' ? body.prompt : undefined,
          durationSeconds: typeof body.durationSeconds === 'number' ? body.durationSeconds : undefined,
          aspectRatio: typeof body.aspectRatio === 'string' ? body.aspectRatio : undefined,
          resolution: typeof body.resolution === 'string' ? body.resolution : undefined,
          assets: assetsForDelivery,
        })
        const current = nodes.get(node.id)?.data.directorScene as any
        if (!current || current.revision !== scene.revision) return json(res, { error: '场景在适配期间已更新，请重新生成交付包', conflict: true, sceneRevision: current?.revision }, 409)
        return json(res, { nodeId: node.id, filmId: film.id, sceneRevision: scene.revision, delivery })
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        return json(res, { error: message }, 400)
      }
    }
    /**
     * POST /api/director-edits —— turn a bounded natural-language request
     * into revisioned local commands.  It never writes the scene itself: the
     * caller previews the commands and submits them through graph's optimistic
     * revision guard.  A request id makes retries safe when the model response
     * was produced but the HTTP connection disappeared.
     */
    if (seg[1] === 'director-edits' && !seg[2] && method === 'POST') {
      if (!me) return json(res, {error:'先登录'}, 401)
      let body:any
      try { body = await readJson<any>(req, 1_000_000) } catch (error) {
        return json(res, {error:error instanceof Error ? error.message : '请求体不是合法 JSON'}, 400)
      }
      if (!body || typeof body !== 'object' || Array.isArray(body) ||
          Object.keys(body).some(k => !['nodeId','prompt','scope','requestId','baseRevision'].includes(k))) return json(res, {error:'局部修改请求无效'}, 400)
      if (typeof body.nodeId !== 'string' || !body.nodeId) return json(res, {error:'缺少导演台节点'}, 400)
      if (typeof body.requestId !== 'string' || !/^[-a-zA-Z0-9_]{8,100}$/.test(body.requestId)) return json(res, {error:'缺少有效的修改请求号'}, 400)
      if (typeof body.prompt !== 'string' || !body.prompt.trim() || body.prompt.length > 4000) return json(res, {error:'请填写局部修改要求（最多4000字）'}, 400)
      const scope = body.scope === undefined ? 'auto' : body.scope
      if (!['auto','camera','motion','composition'].includes(scope)) return json(res, {error:'修改范围无效'}, 400)
      const node = nodes.get(body.nodeId)
      const film = node ? myFilm(node.filmId) : null
      if (!node || node.type !== 'director' || !film) return json(res, {error:'导演台不存在'}, 404)
      const scene:any = node.data.directorScene
      if (!scene || !Number.isSafeInteger(scene.revision)) return json(res, {error:'请先保存初始导演台场景'}, 409)
      if (body.baseRevision !== undefined && (!Number.isSafeInteger(body.baseRevision) || body.baseRevision !== scene.revision)) return json(res, {error:'场景修订冲突，请重新读取当前场景'}, 409)
      reapDirectorEditCache()
      const key = `${me.sub}:${body.requestId}`
      const requestHash = createHash('sha256').update(JSON.stringify({nodeId:node.id,scope,prompt:body.prompt.trim(),revision:scene.revision})).digest('hex')
      const prior = directorEditCache.get(key)
      if (prior) {
        if (prior.hash !== requestHash) return json(res, {error:'这枚修改请求号已经用于另一份请求'}, 409)
        if (prior.result) return json(res, {...prior.result, replayed:true})
        if (prior.pending) {
          try { return json(res, {...await prior.pending, replayed:true}) }
          catch (error) { return json(res, {error:error instanceof Error ? error.message : String(error)}, 502) }
        }
      }
      const allowed = canSpend(me, undefined, 'llm')
      if (!allowed.ok) return json(res, {error:allowed.reason}, 402)
      const run = (async () => {
        const persona = directorAgentRoute()
        const r = await respond({
          model:persona.model, groupName:persona.groupName, instructions:directorEditInstructions,
          text:JSON.stringify({scope, request:body.prompt.trim(), scene:summarizeDirectorScene(scene)}),
          maxOutputTokens:4000, signal:AbortSignal.timeout(180_000),
        })
        llmSpend.add({sub:me.sub,kind:'director_edit',filmId:film.id,ref:node.id,model:r.pricing.model,inputTokens:r.usage.inputTokens,outputTokens:r.usage.outputTokens,cachedTokens:r.usage.cachedTokens,cacheWriteTokens:r.usage.cacheWriteTokens,yuan:r.yuan,points:r.points,latencyMs:r.timing.latencyMs,attempts:r.timing.attempts,routeGroup:r.timing.routeGroup})
        const parsed = parseDirectorEdit(r.text, scene, scope as DirectorEditScope)
        return {nodeId:node.id,scope,baseRevision:parsed.baseRevision,commands:parsed.commands,explanation:parsed.explanation,revision:parsed.scene.revision}
      })()
      directorEditCache.set(key,{hash:requestHash,createdAt:Date.now(),pending:run})
      try {
        const result = await run
        directorEditCache.set(key,{hash:requestHash,createdAt:Date.now(),result})
        return json(res,result,201)
      } catch (error) {
        directorEditCache.delete(key)
        const status = Number((error as any)?.status) >= 500 ? Number((error as any).status) : 502
        return json(res,{error:error instanceof Error ? error.message : '局部修改生成失败'},status)
      }
    }
    /*
     * A single draft endpoint closes the async boundary for callers that lose
     * the list response.  The list endpoint remains the cheap history view;
     * this route is the authoritative task lookup and the only server-side
     * import path.  Import accepts the already prepared scene from the
     * browser (the browser owns layout/offset choices) but rechecks revision,
     * identity and the complete scene in the same graph transaction.
     */
    if (seg[1] === 'director-drafts' && seg[2] &&
        ((method === 'GET' && !seg[3]) || (method === 'POST' && (!seg[3] || seg[3] === 'import')))) {
      if (!me) return json(res, {error: '先登录'}, 401)
      const job = findDirectorDraft(me.sub, decodeURIComponent(seg[2]))
      if (!job) return json(res, {error: '场景任务不存在'}, 404)
      const draftNode = nodes.get(job.nodeId)
      const draftFilm = draftNode ? myFilm(draftNode.filmId) : null
      if (!draftNode || draftNode.type !== 'director' || !draftFilm) return json(res, {error: '导演台不存在'}, 404)
      if (method === 'GET') return json(res, publicDirectorDraft(job))
      if (job.status === 'running') return json(res, {error: '场景仍在生成，请稍后查询任务', job: publicDirectorDraft(job)}, 409)
      if (job.status === 'error') return json(res, {error: job.message || '场景生成失败，请重新提交', job: publicDirectorDraft(job)}, 422)
      if (job.status !== 'done' || !job.result) return json(res, {error: '场景生成结果不可用', job: publicDirectorDraft(job)}, 409)

      let body: any
      try { body = await readJson<any>(req, 6 * 1024 * 1024) } catch (error) {
        return json(res, {error: error instanceof Error ? error.message : '请求体不是合法 JSON'}, 400)
      }
      if (!body || typeof body !== 'object' || Array.isArray(body) ||
          Object.keys(body).some(k => !['nodeId', 'mode', 'expectedRevision', 'scene', 'requestId'].includes(k))) {
        return json(res, {error: '导入请求无效'}, 400)
      }
      if (body.nodeId !== undefined && body.nodeId !== job.nodeId) return json(res, {error: '导入目标不是原导演台'}, 409)
      const mode = body.mode === undefined ? job.mode : body.mode
      if (mode !== 'insert' && mode !== 'replace') return json(res, {error: '导入方式无效'}, 400)
      const expectedRevision = body.expectedRevision
      if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) return json(res, {error: '缺少有效的场景修订号'}, 400)
      if (!body.scene || typeof body.scene !== 'object' || Array.isArray(body.scene)) return json(res, {error: '缺少待导入场景'}, 400)
      const requestId = typeof body.requestId === 'string' ? body.requestId : String(req.headers['idempotency-key'] || '')
      if (!/^[-a-zA-Z0-9_]{8,100}$/.test(requestId)) return json(res, {error: '缺少有效的导入请求号'}, 400)
      const scene = structuredClone(body.scene)
      if (scene.revision === undefined) scene.revision = expectedRevision + 1
      if (scene.revision !== expectedRevision + 1) return json(res, {error: '导入场景修订号必须递增一'}, 400)
      /* Keep the task trace in the scene so a refresh can explain its source. */
      if (!Array.isArray(scene.appliedDrafts)) scene.appliedDrafts = []
      if (!scene.appliedDrafts.includes(job.id)) scene.appliedDrafts = [...scene.appliedDrafts, job.id].slice(-100)
      const requestHash = createHash('sha256').update(JSON.stringify({nodeId:job.nodeId,mode,expectedRevision,scene})).digest('hex')
      try {
        const prior = directorDraftImport(job, requestId, requestHash, mode)
        if (prior) {
          return json(res, {
            ok: true, replayed: true, job: publicDirectorDraft(job), scene: prior.scene,
            revision: prior.scene.revision, undo: prior.undo ?? [],
            graph: ensureGraph(draftFilm.id, myCanvas(draftFilm.id, draftNode.canvasId)),
            nodeArtifacts: graphCardArtifacts(draftFilm.id, myCanvas(draftFilm.id, draftNode.canvasId)),
          })
        }
        const canvasId = myCanvas(draftFilm.id, draftNode.canvasId)
        const undo = applyOps(draftFilm.id, [{op:'updateNode', id:job.nodeId, patch:{data:{directorScene:scene, directorExpectedRevision:expectedRevision}}}], {canvasId})
        const saved = nodes.get(job.nodeId)?.data.directorScene
        if (!saved) throw Error('导入后场景不存在')
        const record = {requestId, requestHash, mode, scene:structuredClone(saved) as any, undo, createdAt:Date.now()}
        rememberDirectorDraftImport(job, record)
        return json(res, {
          ok: true, replayed: false, job: publicDirectorDraft(job), scene: record.scene,
          revision: record.scene.revision, graph: ensureGraph(draftFilm.id, canvasId), undo,
          nodeArtifacts: graphCardArtifacts(draftFilm.id, canvasId),
        }, 201)
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        const conflict = /修订冲突|已被其他操作更新|场景已被其他|请求号已经用于另一份/.test(message)
        return json(res, {error:message, conflict}, conflict ? 409 : 400)
      }
    }

    if (seg[1] === 'director-drafts' && !seg[2] && (method === 'GET' || method === 'POST')) {
      if(!me)return json(res,{error:'先登录'},401)
      const b=method==='POST'?await readJson<any>(req,6*1024*1024):{nodeId:url.searchParams.get('nodeId')}
      if(!b || typeof b!=='object' || Array.isArray(b))return json(res,{error:'请求体不是合法的场景任务请求'},400)
      const node=typeof b.nodeId==='string'?nodes.get(b.nodeId):null
      if(!node||node.type!=='director'||!myFilm(node.filmId))return json(res,{error:'导演台不存在'},404)
      if(method==='GET')return json(res,{jobs:listDirectorDrafts(me.sub,node.id)})
      if(typeof b.requestId!=='string'||!/^[-a-zA-Z0-9_]{8,80}$/.test(b.requestId)||!['insert','replace'].includes(b.mode))return json(res,{error:'生成请求无效'},400)
      /* A retry with the same requestId is a read of the existing task.  Do
       * this before model readiness and balance checks: a lost response must
       * still be recoverable after a channel goes down or the account balance
       * changes. */
      const prior = findDirectorDraftRequest(me.sub,node.id,b.requestId)
      if (prior) {
        if (prior.mode !== b.mode) return json(res,{error:'这枚请求号已用于另一种导入方式'},409)
        return json(res,{id:prior.id,status:prior.status,job:publicDirectorDraft(prior)},202)
      }
      if(!config.llmReady)return json(res,llmConfigurationError(),503)
      const allowed=canSpend(me,undefined,'llm');if(!allowed.ok)return json(res,{error:allowed.reason},402)
      const prompt=typeof b.prompt==='string'?b.prompt.trim():''
      if(prompt.length>4000||(!prompt&&!b.image))return json(res,{error:'请填写场景描述或选择参考图片'},400)
      const images:Array<{bytes:Buffer;mime:string}>=[]
      if(b.image){
        if(typeof b.image!=='string'||!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(b.image))return json(res,{error:'参考图片格式无效'},400)
        const bytes=Buffer.from(b.image.slice(b.image.indexOf(',')+1),'base64'),mime=sniffImage(bytes)
        if(!mime||bytes.length>4*1024*1024)return json(res,{error:'参考图片过大或无法识别'},400)
        images.push({bytes,mime:'image/'+(mime==='jpg'?'jpeg':mime)})
      }
      const owner=me.sub,filmId=node.filmId,nodeId=node.id
      try{
        const job=startDirectorDraft(owner,nodeId,b.requestId,b.mode,async(signal,report)=>{
          const persona=directorAgentRoute()
          const r=await respond({model:persona.model,groupName:persona.groupName,instructions:directorDraftInstructions,text:prompt||'依据图片重建人物站位和机位构图',images,maxOutputTokens:6000,signal,onRetry:()=>report('正在自动重试，任务仍在处理中')})
          llmSpend.add({sub:owner,kind:'director_scene',filmId,ref:nodeId,model:r.pricing.model,inputTokens:r.usage.inputTokens,outputTokens:r.usage.outputTokens,cachedTokens:r.usage.cachedTokens,cacheWriteTokens:r.usage.cacheWriteTokens,yuan:r.yuan,points:r.points,latencyMs:r.timing.latencyMs,attempts:r.timing.attempts,routeGroup:r.timing.routeGroup})
          try{return parseDirectorDraft(r.text)}catch{throw new LlmError('生成的场景数据不完整',502,true)}
        },{retryable:error=>{
          if(!(error instanceof LlmError))return false
          // 这里只生成尚未导入的 JSON，没有工具调用；半截输出也可丢弃后重试。
          const retryError=new LlmError(error.message,error.status,false,error.detail,error.userSafe)
          retryError.pricingGap=error.pricingGap
          return retryError.retryable
        }})
        return json(res,{id:job.id,status:job.status},202)
      }catch(error){return json(res,{error:error instanceof Error?error.message:'场景任务提交失败'},409)}
    }

    if (method === 'POST' && seg[1] === 'director-assets' && !seg[2]) {
      const chunks: Buffer[] = []; let size = 0
      for await (const chunk of req) {
        size += chunk.length
        if (size > 20 * 1024 * 1024) return json(res, { error: '模型最大 20 MB' }, 413)
        chunks.push(chunk)
      }
      const data = Buffer.concat(chunks)
      const format=url.searchParams.get('format');if(format&&!['splat','ply','spz','ksplat'].includes(format))return json(res,{error:'不支持此高斯格式'},415)
      const extension=format?'.'+format:data.subarray(0,4).toString()==='PMX '?'.pmx':'.glb'
      try { if(format)await decodeSplatFile(data.buffer.slice(data.byteOffset,data.byteOffset+data.byteLength),format);else if(extension==='.pmx')validateDirectorPmx(data);else validateDirectorGlb(data) } catch (error) { return json(res, { error: error instanceof Error?error.message:String(error) }, 415) }
      const dir = paths.uploads(me.sub)
      await mkdir(dir, { recursive: true })
      const hash = createHash('sha256').update(data).digest('hex').slice(0, 16)
      const dest = resolve(dir, hash + extension)
      await writeFile(dest, data)
      return json(res, { path: relative(config.dataDir, dest), size, kind: 'model' })
    }

    /**
     * POST /api/director-model3d —— 把一张 3D 卡（model3d）的模型放进导演台场景（2026-10-27）。
     * body：{ nodeId: 导演台卡 id, model3dId: 3D 卡 id }。不花钱。
     *
     * 为什么要有：用户把绑骨 + 走路的 3D 卡连到导演台上，原来什么都不发生（导演台只认图和视频）。
     * 现在画布连上线就调这一条，打开导演台前也补一次；画布助手 / 用户的 AI / CLI 走同一条。
     *
     * 做的事（判据和摆法在 domain/director-model3d.ts）：
     * 1. 卡上的 GLB 照导演台上传的规矩验（≤20 MB、自包含 glTF 2.0、不带 Draco / Meshopt / KTX2），
     *    复制进片主的上传区、按内容哈希命名 —— 导演台对象的 asset 只认 uploads/…，同一个文件复制两次是同一条路径。
     * 2. 绑过骨的人形当上传角色，其余当模型道具；内嵌动作每段一条 animationClips 铺在时间轴上，场景不够长就加长。
     * 3. 同一个模型已经在场景里就不再加（重复连线、重复打开都安全）；3D 卡和导演台之间没线就顺手连上。
     * 4. 导演台节点 data.director3d 记一笔 {3D 卡 id: {model, asset, objectId}}：画布据此判断「连着但还没放进来」。
     * 写场景走 applyOps（修订号守卫、场景校验、撤销都在那儿），和导演台版本、场景助手导入是同一条路。
     */
    if (method === 'POST' && seg[1] === 'director-model3d' && !seg[2]) {
      const b = await readJson<{ nodeId?: unknown; model3dId?: unknown }>(req).catch(() => ({} as { nodeId?: unknown; model3dId?: unknown }))
      const director = typeof b.nodeId === 'string' ? nodes.get(b.nodeId) : null
      const film = director ? myFilm(director.filmId) : null
      if (!director || director.type !== 'director' || !film) return json(res, { error: '导演台不存在' }, 404)
      const card = typeof b.model3dId === 'string' ? nodes.get(b.model3dId) : null
      if (!card || card.type !== 'model3d' || card.filmId !== film.id) return json(res, { error: '找不到这张 3D 卡' }, 404)
      const model = typeof card.params.path === 'string' ? card.params.path : ''
      if (!model) return json(res, { error: '这张 3D 卡还没有模型，先把它跑出来' }, 409)
      if (!/\.glb$/i.test(model)) return json(res, { error: '这张 3D 卡的模型是 ' + (extname(model).slice(1).toUpperCase() || '未知格式') + '，导演台只收 GLB：连它上游那张 GLB 卡' }, 415)
      // 卡上的路径照「这个人能不能看这份媒体」那条判（/media 同一条），不让一张改过 params.path 的卡把别人的文件拷走
      if (model.includes('..') || model.startsWith('/') || !mediaAllowed(model.split('/'), me)) return json(res, { error: '模型路径无效' }, 400)
      if (!await localize(model)) return json(res, { error: '3D 卡的模型文件取不到了（本机和云上都没有），重跑这张卡再连' }, 410)
      const abs = resolve(config.dataDir, model)
      const st = await stat(abs)
      if (st.size > DIRECTOR_MODEL_MAX_BYTES) return json(res, { error: '这个模型 ' + Math.ceil(st.size / 1024 / 1024) + ' MB，导演台最多 20 MB：先在 3D 卡上「优化 → 减面」' }, 413)
      const bytes = new Uint8Array(await readFile(abs))
      try { validateDirectorGlb(bytes) } catch (error) { return json(res, { error: '导演台读不了这个模型：' + (error instanceof Error ? error.message : String(error)) }, 415) }
      // 放进片主的上传区：场景是片主的，管理员替他导进来也得是他自己打开看得见的那个目录
      const dir = paths.uploads(film.ownerSub ?? me.sub)
      const asset = relative(config.dataDir, resolve(dir, createHash('sha256').update(bytes).digest('hex').slice(0, 16) + '.glb'))
      if (!present(asset)) {
        await mkdir(dir, { recursive: true })
        await writeFile(resolve(config.dataDir, asset), bytes)
        queueArchive(asset) // 本机只做临时中转：不上云的话两小时清理和换容器都会让场景里这个角色变成加载失败
      }
      const animations = glbAnimations(bytes)
      const parentsOf = (id: string) => edges.incoming(id).map((e) => nodes.get(e.sourceId)).filter((n): n is NonNullable<typeof n> => !!n)
      const lineage = model3dLineage(card, parentsOf)
      const front = lineage.front
      const size = Array.isArray(card.data.size) ? (card.data.size as unknown[]).map(Number) : null
      /* 这张卡的 GLB 已经按「高度」缩过（saveModel3d 缩进了文件里，data.scaledTo 记着缩到几米）：照文件原样放，
         不能再按 1.75 米或卡上的高度换算一遍 —— 没填高度的人形落地就是 1.8 米，再按 1.75 换算等于缩了两次 */
      const scaledTo = Number(card.data.scaledTo)
      const height = Number.isFinite(scaledTo) && scaledTo > 0 && size && Number(size[1]) > 0 ? Number(size[1]) : lineage.height
      /* 从这里到 applyOps 之间不能有 await：读场景、算、写是一口气，两次几乎同时的导入（连线那一下 + 打开导演台那一下）
         第二次读到的已经是第一次写完的场景，同一个模型不会放两遍 */
      const cur = nodes.get(director.id)
      if (!cur || cur.type !== 'director') return json(res, { error: '导演台不存在' }, 404)
      const prior = Number(cur.data.directorRevision ?? (cur.data.directorScene as any)?.revision ?? 0)
      const imports = { ...((cur.data.director3d as Record<string, { model: string; asset: string; objectId: string }> | undefined) ?? {}) }
      const placed = placeModel3dInScene(cur.data.directorScene ?? null, {
        cardId: card.id, name: card.name, asset, rigged: card.data.rigged === true,
        rigType: typeof card.data.rigType === 'string' ? card.data.rigType : null,
        front, size: size && size.length === 3 && size.every(Number.isFinite) ? size : null, height, animations,
      }, imports[card.id], randomUUID)
      const ops: GraphOp[] = []
      if (!edges.incoming(director.id).some((e) => e.sourceId === card.id)) {
        if ((card.canvasId ?? null) !== (cur.canvasId ?? null)) return json(res, { error: '3D 卡和导演台不在同一张画布上' }, 409)
        ops.push({ op: 'addEdge', edge: { sourceId: card.id, sourceHandle: 'out', targetId: director.id, targetHandle: 'in' } })
      }
      const record = { model, asset, objectId: placed.objectId }
      const director3d = { ...imports, [card.id]: record }
      if (placed.changed) {
        placed.scene.revision = prior + 1
        ops.push({ op: 'updateNode', id: director.id, patch: { data: { directorScene: placed.scene, directorExpectedRevision: prior, director3d } } })
      } else if (JSON.stringify(imports[card.id]) !== JSON.stringify(record)) {
        ops.push({ op: 'updateNode', id: director.id, patch: { data: { director3d } } })
      }
      try {
        const canvasId = myCanvas(film.id, cur.canvasId)
        const undo = ops.length ? applyOps(film.id, ops, { canvasId }) : []
        const saved = nodes.get(director.id)?.data.directorScene as any
        const kindCn = placed.kind === 'character' ? '角色' : '道具'
        const note = placed.added ? '已放进导演台（' + kindCn + (placed.clips.length ? '，' + placed.clips.length + ' 段动作' : '') + '）'
          : placed.replaced ? '导演台里那个' + kindCn + '换成了这张卡的新模型' : '导演台里已经有这个模型了'
        return json(res, {
          ok: true, added: placed.added, replaced: placed.replaced, objectId: placed.objectId, kind: placed.kind, name: card.name, asset,
          clips: placed.clips, duration: saved?.duration ?? placed.duration, revision: saved?.revision ?? prior, note,
          undo, graph: ensureGraph(film.id, canvasId), nodeArtifacts: graphCardArtifacts(film.id, canvasId),
        }, placed.added ? 201 : 200)
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        const conflict = /修订冲突|已被其他操作更新|场景已被其他/.test(message)
        return json(res, { error: message, conflict }, conflict ? 409 : 400)
      }
    }

    /**
     * POST /api/model3d/uploads —— 传一个模型文件，落成 3D 卡（`model3d`）的 `path`。
     *
     * 不并进 `POST /api/uploads`：那条路的「种类」会写进素材库、喂给 safeRef 判「能不能当参考片」，
     * 多一种 kind 等于让三处都得认一个新词（sniffUpload 上面那段注释同一个道理）。
     * 上限 150 MB 是 Tripo 后处理收文件的上限（文档 /files）—— 传上来就是为了拿去绑骨、贴图、转格式。
     * 只认 GLB / 二进制 FBX 的魔数，不信扩展名；导演台那条 20 MB 的限制是它自己的，这里不套。
     */
    /**
     * POST /api/model3d/plan —— 这张 3D 卡按下运行会送什么、多少点、哪些参数会被改掉。**不下单、不花钱。**
     *
     * 跟 `/api/quote/nodes` 同一条规矩：浏览器不做乘法，问服务端。算的就是 runNode 真跑时那一个 planModel3d，
     * 入边从库里读（连了几张图决定文生 / 图生 / 多视图）；`params` 只用来预览「改成这样会怎样」，不落库。
     * 用户自带的 AI 下单前也能拿它问价、看 notes。
     */
    if (method === 'POST' && seg[1] === 'model3d' && seg[2] === 'plan' && !seg[3]) {
      const b = await readJson<{ film?: unknown; nodeId?: unknown; params?: unknown }>(req)
      const f = typeof b.film === 'string' ? myFilm(b.film) : null
      const node = typeof b.nodeId === 'string' ? nodes.get(b.nodeId) : null
      if (!f || !node || node.filmId !== f.id || node.type !== 'model3d') return json(res, { error: '找不到这张 3D 卡' }, 404)
      if (!tripoConfigured()) return json(res, { error: '3D 服务还没接好（服务端缺 Tripo 密钥）', points: null })
      const params = { ...node.params, ...(b.params && typeof b.params === 'object' ? b.params as Record<string, unknown> : {}) }
      const inputs = model3dInputs(node)
      /* 流水线（场景自带的后几步 + 交付）：还没建过才算进这一单；建过了它们是各自的卡、各报各的价 */
      const pending = model3dChainPending({ ...node, params })
      const scenario = purposeOf(params.purpose)
      /* 花钱前看一眼输入图（只提醒，不拦）：只有生成卡、只看连进来的图 */
      const checks = !params.op ? await model3dImageChecks(inputs.images).catch(() => []) : []
      try {
        /* 几个面数各一条、展 UV 几套乘几都在 model3dCardQuote 里（跟 runNode 前的报价同一个函数） */
        const q = model3dCardQuote(params, inputs, pending)
        const p = q.plan
        return json(res, {
          points: q.points, own: q.own, credits: p.credits, label: p.label, mode: p.mode, op: p.op, model: p.model, tasks: p.tasks,
          notes: p.notes, chain: q.chain, variants: q.variants, checks, scenario: { id: scenario.id, label: scenario.label, notes: !params.op ? scenario.notes ?? [] : [] },
        })
      } catch (err) {
        const chain = (pending ? model3dChainSteps(params) : []).map((st) => ({ label: model3dStepLabel(st), op: st.op, points: model3dChainCredits(st) * TRIPO_POINTS_PER_CREDIT }))
        return json(res, { points: null, error: err instanceof Error ? err.message : String(err), chain, checks })
      }
    }

    /**
     * GET /api/model3d/sheet?film=&nodeId= —— 这张 3D 卡的验收图：服务端渲的 2×2 白模四视图
     * （左上正面、右上侧面、左下背面、右下 3/4 俯视，同一比例尺；带动作的下面每段动作一行，怎么读见 model3d-render.ts 的 sheetCaption）。AI 看不了 GLB，验收靠它。
     * 不是 GLB（FBX / OBJ…）或渲不出来回 404；第一次渲要一两秒（子进程），之后走缓存。
     */
    if (method === 'GET' && seg[1] === 'model3d' && seg[2] === 'sheet' && !seg[3]) {
      const f = myFilm(url.searchParams.get('film') ?? '')
      const node = nodes.get(url.searchParams.get('nodeId') ?? '')
      if (!f || !node || node.filmId !== f.id || node.type !== 'model3d') return json(res, { error: '找不到这张 3D 卡' }, 404)
      const model = modelFileOf(node)
      if (model) await localizeAll([model])
      const sheet = model ? await modelSheetFile(model, typeof node.data.front === 'string' ? node.data.front : '+x') : null
      if (!sheet) return json(res, { error: '这张卡没有能渲的 GLB（还没出模型，或者是 FBX / OBJ 这类）' }, 404)
      const body = readFileSync(sheet)
      res.writeHead(200, { 'content-type': 'image/png', 'content-length': body.length, 'cache-control': 'private, max-age=3600' })
      return res.end(body)
    }

    /**
     * GET /api/model3d/pipeline?film=&nodeId= —— 一条 3D 流水线现在什么样（生成卡 + 它建出来的卡）：
     * 每张卡的状态、文件、面数、高度、朝向，末端那几张就是交付物。用户的 AI 等交付就轮询这一条。
     */
    if (method === 'GET' && seg[1] === 'model3d' && seg[2] === 'pipeline' && !seg[3]) {
      const f = myFilm(url.searchParams.get('film') ?? '')
      const node = nodes.get(url.searchParams.get('nodeId') ?? '')
      if (!f || !node || node.filmId !== f.id || node.type !== 'model3d') return json(res, { error: '找不到这张 3D 卡' }, 404)
      return json(res, model3dPipelineView(node.id))
    }

    /**
     * POST /api/model3d/make —— **一次调用做一个 3D 资产**（照 Tripo CLI 的 `tripo make <描述|图…> --for <场景>`）。
     *
     * 给场景（purpose）、描述或 1–4 张图、交付到哪（exportTo），服务端建好卡和线：图（已上传的 path 落成素材卡，
     * 或画布上已有的卡 id）→ 3D 生成卡；`run: true` 就按场景把整条流水线跑完（建后面的卡、从末端往回跑，钱一笔一笔照常扣）。
     * 做游戏的 AI 不用先学会画布上的卡怎么连 —— 它要的是「给我一个能进 Unity 的角色」，拿回交付文件和尺寸、朝向。
     * 进度和交付：GET /api/model3d/pipeline。不带 run 就只搭好、回计划，人去画布上按 ↑。
     * `nodeId`（10-27 晚）：画布上已有的一张空 3D 卡 —— 就在它上面做、不另建（model3d-make.ts 的 targetOf），回包 `reused: true`。
     */
    if (method === 'POST' && seg[1] === 'model3d' && seg[2] === 'make' && !seg[3]) {
      const b = await readJson<{ film?: unknown; canvasId?: unknown; nodeId?: unknown; name?: unknown; purpose?: unknown; exportTo?: unknown; animations?: unknown;
        faceLimits?: unknown; prompt?: unknown; images?: unknown; params?: unknown; run?: unknown }>(req)
      const f = typeof b.film === 'string' ? myFilm(b.film) : null
      if (!f) return json(res, { error: '影片不存在' }, 404)
      if (!tripoConfigured()) return json(res, { error: '3D 服务还没接好（服务端缺 Tripo 密钥）' }, 503)
      const nodeId = typeof b.nodeId === 'string' && b.nodeId ? b.nodeId : null
      // 指定了那张空卡就在它所在的画布上做（补的线、落成素材卡的图都跟着它）；卡对不对由 model3dMakeOps 查
      const target = nodeId ? nodes.get(nodeId) : null
      const canvasId = typeof b.canvasId === 'string' && b.canvasId ? b.canvasId : target && target.filmId === f.id ? target.canvasId : null
      /* 外人给的图片路径先过 safeRef（data 里、看得见、真是图），卡 id 原样交给 model3dMakeOps 去查 */
      const raws = Array.isArray(b.images) ? b.images : []
      const images: Model3dMakeImage[] = []
      for (const [i, raw] of raws.entries()) {
        const it = (raw && typeof raw === 'object' ? raw : { path: raw }) as { path?: unknown; nodeId?: unknown; view?: unknown }
        const view = typeof it.view === 'string' ? it.view : null
        if (typeof it.nodeId === 'string' && it.nodeId) { images.push({ nodeId: it.nodeId, view }); continue }
        const ref = safeRef(it.path, me)
        if (!ref) return json(res, { error: `第 ${i + 1} 张图的路径不可用：${String(it.path)}。先 POST /api/uploads 传上来，用它返回的 path` }, 400)
        images.push({ path: ref, view })
      }
      const input: Model3dMakeInput = {
        nodeId,
        name: typeof b.name === 'string' ? b.name : null,
        purpose: typeof b.purpose === 'string' ? b.purpose : null,
        exportTo: typeof b.exportTo === 'string' ? b.exportTo : null,
        animations: typeof b.animations === 'string' || Array.isArray(b.animations) ? b.animations as string | string[] : null,
        // 一次出几个面数（2–4 个，每个一个模型、一单）：数组或逗号分隔
        faceLimits: typeof b.faceLimits === 'string' || Array.isArray(b.faceLimits) ? b.faceLimits as string | number[] : null,
        prompt: typeof b.prompt === 'string' ? b.prompt : null,
        images,
        params: b.params && typeof b.params === 'object' ? b.params as Record<string, unknown> : null,
      }
      /*
       * **先算计划、再搭卡**：下不了的单（没写描述也没连图、多视图没有正面、参数不对）在这儿就回 400，画布上一张卡都不留。
       * 原来是先搭再算，算不过就在画布上留一套半截的卡（10-27 审出来的）。搭卡、报价跟画布 Agent / CLI 同一份（domain/model3d-make.ts）
       */
      let plan: Awaited<ReturnType<typeof model3dMakeQuote>>
      let built: ReturnType<typeof model3dMakeOps>
      try {
        plan = await model3dMakeQuote(f.id, input)
        built = model3dMakeOps(f.id, input)
      } catch (err) {
        return json(res, { error: (err instanceof Error ? err.message : String(err)) + '。画布上一张卡都没建' }, 400)
      }
      try {
        applyOps(f.id, built.ops, { canvasId })
      } catch (err) {
        return json(res, { error: err instanceof Error ? err.message : String(err) }, 400)
      }
      const genId = built.genId
      const reused = built.reused
      const gen = nodes.get(genId)!
      const poll = `GET /api/model3d/pipeline?film=${f.id}&nodeId=${genId}`
      if (b.run !== true) return json(res, { node: genId, reused, plan, poll, ran: false }, 201)
      const gate = canSpend(me, plan.total ?? (await quoteWithUpstream(gen).catch(() => null))?.points ?? null)
      if (!gate.ok) return json(res, { node: genId, reused, plan, error: gate.reason, need: gate.need ?? null, needTopUp: true, built: true }, 402)
      if (!firstTime(req, me.sub)) return json(res, { node: genId, reused, plan, poll, accepted: true, replayed: true }, 202)
      background('node', runNode(genId, { userId: me.sub, onEvent: logEvent }))
      return json(res, { node: genId, reused, plan, poll, accepted: true }, 202)
    }

    /**
     * POST /api/model3d/view —— 查看器里「用这个角度」：浏览器渲好的那一张 PNG，从此就是这张 3D 卡喂给下游的图。
     *
     * 由服务端落盘、服务端写 `data.viewImage`，不让浏览器自己写那一格：data 不过校验，
     * 而 outputFiles 只认本片目录（films/<本片>/）下的图 —— 落在这儿的才进得了那道门。
     * 不花钱：图是浏览器本地渲的。
     */
    if (method === 'POST' && seg[1] === 'model3d' && seg[2] === 'view' && !seg[3]) {
      const b = await readJson<{ film?: unknown; nodeId?: unknown; data?: unknown; auto?: unknown }>(req)
      const f = typeof b.film === 'string' ? myFilm(b.film) : null
      const node = typeof b.nodeId === 'string' ? nodes.get(b.nodeId) : null
      if (!f || !node || node.filmId !== f.id || node.type !== 'model3d') return json(res, { error: '找不到这张 3D 卡' }, 404)
      const raw = typeof b.data === 'string' ? Buffer.from(b.data.replace(/^data:[^,]*,/, ''), 'base64') : Buffer.alloc(0)
      if (!raw.length || raw.length > MAX_UPLOAD || sniffImage(raw) !== 'png') return json(res, { error: '要一张 PNG（20 MB 以内）' }, 400)
      const dir = paths.artifacts(f.id)
      await mkdir(dir, { recursive: true })
      const file = resolve(dir, `n${node.id.replace(/[^0-9A-Za-z_-]/g, '').slice(0, 8) || 'x'}-view-${createHash('sha256').update(raw).digest('hex').slice(0, 12)}.png`)
      await writeFile(file, raw)
      const rel = relative(config.dataDir, file)
      queueArchive(rel)
      // viewAuto：这张是画布替没有预览图的卡自动渲的（改朝向时会重渲），不是人在查看器里挑的
      applyOps(f.id, [{ op: 'updateNode', id: node.id, patch: { data: { ...node.data, viewImage: rel, viewAuto: b.auto === true } } }])
      return json(res, { path: rel })
    }

    if (method === 'POST' && seg[1] === 'model3d' && seg[2] === 'uploads' && !seg[3]) {
      const MAX = MAX_MODEL_UPLOAD
      const dir = paths.uploads(me.sub)
      await mkdir(dir, { recursive: true })
      const tmp = resolve(dir, `.tmp-${randomUUID()}`)
      const out = createWriteStream(tmp)
      const digest = createHash('sha256')
      const bail = async (status: number, error: string) => { out.destroy(); await rm(tmp, { force: true }); return json(res, { error }, status) }
      let head = Buffer.alloc(0), size = 0, ext: 'glb' | 'fbx' | null = null
      try {
        for await (const c of req) {
          const buf = c as Buffer
          size += buf.length
          if (size > MAX) return await bail(413, `模型文件最多 ${MAX >> 20} MB`)
          if (!ext && head.length < 12) {
            head = Buffer.concat([head, buf.subarray(0, 12)])
            if (head.length >= 12) {
              ext = sniffModel(head)
              if (!ext) return await bail(415, '只收 GLB 或二进制 FBX 模型（GLTF / OBJ 先在本地转成 GLB）')
            }
          }
          digest.update(buf)
          if (!out.write(buf)) await once(out, 'drain')
        }
      } catch (err) {
        return await bail(400, `上传中断：${err instanceof Error ? err.message : String(err)}`)
      }
      if (!ext) return await bail(415, size ? '只收 GLB 或二进制 FBX 模型' : '请求体是空的，没有收到文件')
      await new Promise<void>((ok, no) => void out.end(() => ok()).on('error', no))
      const rel = relative(config.dataDir, resolve(dir, `${digest.digest('hex').slice(0, 16)}.${ext}`))
      await rename(tmp, resolve(config.dataDir, rel))
      queueArchive(rel)
      const info = ext === 'glb' ? readGlbInfo(new Uint8Array(readFileSync(resolve(config.dataDir, rel)))) : null
      return json(res, { path: rel, size, kind: 'model', format: ext, info }, 201)
    }

    /**
     * Stage 6 reference-video registration and objective analysis.
     *
     * A normal graph edge remains a data-flow edge.  This endpoint records the
     * separate relationship between one director node and one upload/generated
     * video node in the same film/canvas, then queues the local ffprobe/ffmpeg pass.  The
     * client sends stable node ids; the server resolves and authorizes the
     * actual upload path, so arbitrary filesystem paths never enter the task.
     */
    if (seg[1] === 'director-references' && (method === 'GET' || method === 'POST')) {
      if (!me) return json(res, { error: '先登录' }, 401)

      /*
       * Stage 8 browser motion-capture stream.  Pose inference remains local
       * to the browser; these endpoints persist its bounded frame stream and
       * never expose the private sourcePath held by the reference records.
       * Keep this branch before the generic GET reference branch below so a
       * GET /mocap/... is not mistaken for a reference-video lookup.
       */
      if (seg[2] && seg[3] === 'mocap') {
        const referenceVideoId = decodeURIComponent(seg[2])
        const video = directorReferences.getVideo(referenceVideoId, me.sub)
        if (!video) return json(res, { error: '参考视频不存在' }, 404)
        const taskId = seg[4] ? decodeURIComponent(seg[4]) : ''

        const taskForRoute = () => {
          if (!taskId) return null
          const task = directorMotionCaptures.get(taskId, me.sub)
          if (!task || task.referenceVideoId !== referenceVideoId) return null
          return task
        }

        if (method === 'GET') {
          if (!taskId) {
            return json(res, {
              tasks: directorMotionCaptures.list({ ownerSub: me.sub, referenceVideoId }),
              referenceVideoId,
              filmId: video.filmId,
              canvasId: video.canvasId,
              nodeId: video.nodeId,
            })
          }
          if (seg[5]) return json(res, { error: '动作捕捉路径无效' }, 404)
          const task = taskForRoute()
          if (!task) return json(res, { error: '动作捕捉任务不存在' }, 404)
          return json(res, { task, capture: task.result, motionCapture: task.result })
        }

        if (method !== 'POST') return json(res, { error: '不支持的动作捕捉方法' }, 405)

        /* Create a durable capture from a saved Stage 6 selection. */
        if (!taskId) {
          let body: any
          try { body = await readJson<any>(req, 100_000) }
          catch (error) { return json(res, { error: error instanceof RequestBodyTooLarge ? '请求体过大' : '请求体不是合法 JSON' }, error instanceof RequestBodyTooLarge ? 413 : 400) }
          const allowed = ['selectionId', 'analysisId', 'segmentIds', 'expectedRevision', 'requestId', 'numActors', 'sampleRate', 'options']
          if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some(key => !allowed.includes(key))) return json(res, { error: '动作捕捉请求无效' }, 400)
          if (typeof body.selectionId !== 'string' || !body.selectionId) return json(res, { error: '缺少已保存的片段选择号' }, 400)
          if (typeof body.analysisId !== 'string' || !body.analysisId) return json(res, { error: '缺少参考分析任务号' }, 400)
          if (!Array.isArray(body.segmentIds) || !body.segmentIds.length || body.segmentIds.some((id: unknown) => typeof id !== 'string' || !/^refshot_[0-9]{2,}$/.test(id))) return json(res, { error: '参考片段编号无效' }, 400)
          if (!Number.isSafeInteger(body.expectedRevision) || body.expectedRevision < 0) return json(res, { error: '缺少有效的场景修订号' }, 400)
          if (typeof body.requestId !== 'string' || !/^[-a-zA-Z0-9_]{8,100}$/.test(body.requestId)) return json(res, { error: '缺少有效的动作捕捉请求号' }, 400)
          if (body.numActors !== 1 && body.numActors !== 2) return json(res, { error: '动作捕捉人数只能是 1 或 2' }, 400)
          if (body.sampleRate !== 5 && body.sampleRate !== 10 && body.sampleRate !== 15) return json(res, { error: '动作捕捉采样率只能是 5、10 或 15' }, 400)
          if (body.options !== undefined && (!body.options || typeof body.options !== 'object' || Array.isArray(body.options))) return json(res, { error: '动作捕捉选项无效' }, 400)

          // A retry must be resolved before checking the mutable scene.  This
          // includes a retry after a scene edit or source archival.
          const prior = directorMotionCaptures.findRequest(body.requestId, me.sub)
          if (prior) {
            const same = prior.requestId === body.requestId
              && prior.referenceVideoId === referenceVideoId
              && prior.selectionId === body.selectionId
              && prior.analysisId === body.analysisId
              && JSON.stringify(prior.segmentIds) === JSON.stringify(body.segmentIds)
              && prior.baseRevision === body.expectedRevision
              && prior.numActors === body.numActors
              && prior.sampleRate === body.sampleRate
              && JSON.stringify(prior.options ?? {}) === JSON.stringify(body.options ?? {})
            if (!same) return json(res, { error: '这枚动作捕捉请求号已经用于另一项操作' }, 409)
            return json(res, { id: prior.id, status: prior.status, task: prior, capture: prior.result, motionCapture: prior.result, replayed: true }, 200)
          }

          const selected = directorReferences.extractionInput(body.selectionId, me.sub)
          if (!selected || selected.video.id !== referenceVideoId) return json(res, { error: '参考片段选择不存在或不属于当前视频' }, 409)
          if (selected.selection.filmId !== video.filmId || selected.selection.canvasId !== video.canvasId || selected.selection.nodeId !== video.nodeId || selected.analysis.id !== body.analysisId) return json(res, { error: '参考选择不属于当前工程' }, 409)
          if (selected.video.sourceHash !== selected.selection.sourceHash || selected.video.sourceHash !== video.sourceHash) return json(res, { error: '参考视频已变化，请重新选择片段' }, 409)
          const target = nodes.get(video.nodeId)
          const scene = target?.data.directorScene as { revision?: unknown } | undefined
          const sceneRevision = Number.isSafeInteger(scene?.revision) ? Number(scene!.revision) : null
          if (sceneRevision !== body.expectedRevision || selected.selection.baseRevision !== body.expectedRevision) return json(res, { error: '场景修订冲突，请重新读取并保存参考片段', conflict: true, sceneRevision }, 409)
          const requestHash = createHash('sha256').update(JSON.stringify({
            referenceVideoId, selectionId: body.selectionId, analysisId: body.analysisId,
            segmentIds: body.segmentIds, expectedRevision: body.expectedRevision,
            numActors: body.numActors, sampleRate: body.sampleRate, options: body.options ?? {}, sourceHash: video.sourceHash,
          })).digest('hex')
          try {
            const made = directorMotionCaptures.create({
              ownerSub: me.sub, referenceVideoId, selectionId: body.selectionId, analysisId: body.analysisId,
              filmId: video.filmId, canvasId: video.canvasId, nodeId: video.nodeId,
              requestId: body.requestId, requestHash, segmentIds: [...body.segmentIds], baseRevision: body.expectedRevision,
              sourceHash: video.sourceHash, numActors: body.numActors, sampleRate: body.sampleRate, options: body.options,
            })
            if (made.conflict) return json(res, { error: '这枚动作捕捉请求号已经用于另一项操作' }, 409)
            return json(res, { id: made.task.id, status: made.task.status, task: made.task, capture: made.task.result, motionCapture: made.task.result, replayed: made.replayed }, made.replayed ? 200 : 202)
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error)
            const status = /工程|选择|片段|视频|时长|修订|分析/.test(message) ? 409 : 400
            return json(res, { error: message }, status)
          }
        }

        const task = taskForRoute()
        if (!task) return json(res, { error: '动作捕捉任务不存在' }, 404)
        const operation = seg[5]
        if (!operation || !['frames', 'complete', 'cancel', 'draft', 'import', 'remove'].includes(operation) || seg[6]) return json(res, { error: '动作捕捉路径无效' }, 404)

        if (operation === 'cancel') {
          let body: any = {}
          try { body = await readJson<any>(req, 20_000) }
          catch (error) { return json(res, { error: error instanceof RequestBodyTooLarge ? '请求体过大' : '请求体不是合法 JSON' }, error instanceof RequestBodyTooLarge ? 413 : 400) }
          if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some(key => key !== 'requestId')) return json(res, { error: '取消请求无效' }, 400)
          if (body.requestId !== undefined && (typeof body.requestId !== 'string' || !/^[-a-zA-Z0-9_]{8,100}$/.test(body.requestId))) return json(res, { error: '取消请求号无效' }, 400)
          const cancelled = directorMotionCaptures.cancel(task.id, me.sub)
          return json(res, { task: cancelled, capture: cancelled?.result ?? null, cancelled: cancelled?.status === 'cancelled' })
        }

        /*
         * Turn a completed browser capture into an editable scene draft, or
         * commit that draft with the same optimistic revision guard as every
         * other director save.  Pose inference never runs on the server: the
         * task result is already a validated, project-scoped landmark stream.
         * `draft` is side-effect free; `import`/`remove` are the only scene
         * mutations and both return an undo batch from applyOps.
         */
        if (operation === 'draft' || operation === 'import' || operation === 'remove') {
          let body: any
          try { body = await readJson<any>(req, 2_500_000) }
          catch (error) { return json(res, { error: error instanceof RequestBodyTooLarge ? '请求体过大' : '请求体不是合法 JSON' }, error instanceof RequestBodyTooLarge ? 413 : 400) }
          if (!body || typeof body !== 'object' || Array.isArray(body)) return json(res, { error: '动作捕捉草稿请求无效' }, 400)
          const allowed = operation === 'remove'
            ? ['requestId', 'expectedRevision']
            : ['requestId', 'expectedRevision', 'bindings', 'options']
          if (Object.keys(body).some(key => !allowed.includes(key))) return json(res, { error: '动作捕捉草稿包含未知字段' }, 400)
          if (typeof body.requestId !== 'string' || !/^[-a-zA-Z0-9_]{8,100}$/.test(body.requestId)) return json(res, { error: '缺少有效的动作捕捉草稿请求号' }, 400)
          if (!Number.isSafeInteger(body.expectedRevision) || body.expectedRevision < 0) return json(res, { error: '缺少有效的场景修订号' }, 400)
          const node = nodes.get(task.nodeId)
          const film = node ? myFilm(node.filmId) : null
          const scene = node?.data?.directorScene as any
          if (!node || !film || node.type !== 'director' || node.canvasId !== task.canvasId || !scene || !Number.isSafeInteger(scene.revision)) return json(res, { error: '导演台场景不存在' }, 404)
          if (!task.result || task.status !== 'completed') return json(res, { error: '动作捕捉尚未完成' }, 409)
          const captureId = task.result.id
          const existing = Array.isArray(scene.motionCaptures) ? scene.motionCaptures.find((item: any) => item?.captureId === captureId) : null
          const importHash = operation === 'import' ? createHash('sha256').update(JSON.stringify({ captureId, expectedRevision: body.expectedRevision, bindings: body.bindings, options: body.options ?? {} })).digest('hex') : ''
          const priorImport = operation === 'import' && Array.isArray(scene.motionCaptureImports)
            ? scene.motionCaptureImports.find((item: any) => item?.requestId === body.requestId)
            : null
          if (priorImport) {
            if (priorImport.captureId !== captureId || (priorImport.requestHash && priorImport.requestHash !== importHash)) return json(res, { error: '这枚动作捕捉导入请求号已经用于另一项操作' }, 409)
            return json(res, { ok: true, replayed: true, taskId: task.id, captureId, scene: structuredClone(scene), import: priorImport }, 200)
          }

          if (operation === 'remove') {
            if (body.expectedRevision !== scene.revision) return json(res, { error: '场景修订冲突，请重新读取当前场景', conflict: true, sceneRevision: scene.revision }, 409)
            if (!existing) return json(res, { ok: true, replayed: true, scene: structuredClone(scene), removed: false }, 200)
            if (existing.bindings?.some((binding: any) => scene.objects.some((object: any) => object.id === binding.targetObjectId && object.locked))) return json(res, { error: '已有动作捕捉目标角色已锁定，请先解锁后删除', conflict: true }, 409)
            try {
              const next = removeDirectorMotionCapture(scene, captureId)
              next.revision = scene.revision + 1
              const undo = applyOps(film.id, [{ op: 'updateNode', id: node.id, patch: { data: { directorScene: next, directorExpectedRevision: scene.revision } } }], { canvasId: task.canvasId })
              const saved = nodes.get(node.id)?.data?.directorScene as any
              return json(res, { ok: true, replayed: false, scene: structuredClone(saved), undo, removed: true, captureId }, 200)
            } catch (error) {
              const message = error instanceof Error ? error.message : String(error)
              return json(res, { error: message, conflict: /修订|更新/.test(message) }, /修订|更新/.test(message) ? 409 : 400)
            }
          }

          if (!Array.isArray(body.bindings) || !body.bindings.length || body.bindings.length > task.numActors || body.bindings.some((binding: any) => !binding || !Number.isSafeInteger(binding.actorIndex) || typeof binding.targetObjectId !== 'string')) {
            return json(res, { error: '请为每个人物指定当前场景角色' }, 400)
          }
          if (body.options !== undefined && (!body.options || typeof body.options !== 'object' || Array.isArray(body.options))) return json(res, { error: '动作捕捉处理选项无效' }, 400)
          const options = body.options ?? {}
          const optionKeys = ['smooth', 'fillGaps', 'footLock', 'rootMotion', 'unitScale', 'sceneStart', 'speed']
          if (Object.keys(options).some(key => !optionKeys.includes(key))) return json(res, { error: '动作捕捉处理选项包含未知字段' }, 400)
          /* A completed capture may be rebound after an earlier import.  The
           * original source revision remains in the task, while the effective
           * revision for this new draft is the current scene revision. */
          const effectiveCapture = existing ? { ...task.result, baseRevision: scene.revision } : task.result
          if (body.expectedRevision !== scene.revision) return json(res, { error: '场景修订冲突，请重新读取当前场景', conflict: true, sceneRevision: scene.revision }, 409)
          try {
            const draft = buildDirectorMotionDraft({ scene, capture: effectiveCapture as any, bindings: body.bindings, options })
            if (operation === 'draft') return json(res, { ok: true, taskId: task.id, captureId, draft, replayed: false }, 200)
            const next = structuredClone(draft.scene)
            next.revision = scene.revision + 1
            next.motionCaptureImports = [
              ...(Array.isArray(scene.motionCaptureImports) ? scene.motionCaptureImports : []),
              { requestId: body.requestId, captureId, requestHash: importHash, importedAt: Date.now() },
            ].slice(-100)
            const undo = applyOps(film.id, [{ op: 'updateNode', id: node.id, patch: { data: { directorScene: next, directorExpectedRevision: scene.revision } } }], { canvasId: task.canvasId })
            const saved = nodes.get(node.id)?.data?.directorScene as any
            if (!saved) throw new Error('动作捕捉导入后场景不存在')
            return json(res, { ok: true, taskId: task.id, captureId, replayed: Boolean(existing), scene: structuredClone(saved), draft: { ...draft, scene: structuredClone(saved) }, undo }, existing ? 200 : 201)
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error)
            const conflict = /修订|关键帧|重叠|更新/.test(message)
            return json(res, { error: message, conflict }, conflict ? 409 : 400)
          }
        }

        let body: any
        try { body = await readJson<any>(req, operation === 'frames' ? 16 * 1024 * 1024 : 16 * 1024 * 1024) }
        catch (error) { return json(res, { error: error instanceof RequestBodyTooLarge ? '动作帧请求体过大' : '请求体不是合法 JSON' }, error instanceof RequestBodyTooLarge ? 413 : 400) }
        if (!body || typeof body !== 'object' || Array.isArray(body)) return json(res, { error: '动作帧请求无效' }, 400)
        if (typeof body.requestId !== 'string' || !/^[-a-zA-Z0-9_]{8,100}$/.test(body.requestId)) return json(res, { error: '缺少有效的动作捕捉请求号' }, 400)
        if (!Number.isSafeInteger(body.cursor) || body.cursor < 0) return json(res, { error: '动作帧游标无效' }, 400)

        try {
          if (operation === 'frames') {
            if (!Array.isArray(body.frames)) return json(res, { error: '动作帧列表无效' }, 400)
            if (body.done !== undefined && typeof body.done !== 'boolean') return json(res, { error: '动作帧完成标志无效' }, 400)
            const changed = body.done
              ? directorMotionCaptures.complete(task.id, me.sub, { requestId: body.requestId, cursor: body.cursor, frames: body.frames })
              : directorMotionCaptures.appendFrames(task.id, me.sub, { requestId: body.requestId, cursor: body.cursor, frames: body.frames })
            return json(res, { id: changed.task.id, status: changed.task.status, task: changed.task, capture: changed.task.result, motionCapture: changed.task.result, replayed: changed.replayed }, body.done ? 200 : (changed.replayed ? 200 : 202))
          }
          const allowed = ['requestId', 'cursor', 'frames', 'error']
          if (Object.keys(body).some(key => !allowed.includes(key))) return json(res, { error: '动作捕捉完成请求无效' }, 400)
          if (body.frames !== undefined && !Array.isArray(body.frames)) return json(res, { error: '动作帧列表无效' }, 400)
          if (body.error !== undefined && (typeof body.error !== 'string' || !body.error.trim())) return json(res, { error: '动作捕捉错误信息无效' }, 400)
          const completed = directorMotionCaptures.complete(task.id, me.sub, { requestId: body.requestId, cursor: body.cursor, frames: body.frames, error: body.error })
          return json(res, { id: completed.task.id, status: completed.task.status, task: completed.task, capture: completed.task.result, motionCapture: completed.task.result, replayed: completed.replayed }, 200)
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          const status = /不存在/.test(message) ? 404 : /游标|结束|连续|重复|请求号|最多|时长/.test(message) ? 409 : 400
          return json(res, { error: message }, status)
        }
      }

      // The browser pose pass must read the immutable snapshot captured by
      // Stage 6, rather than a node path that may have been replaced since
      // the selection was saved. The path is returned only to the owner and
      // remains protected by the /media authorization gate.
      if (method === 'GET' && seg[2] && seg[3] === 'source' && !seg[4]) {
        const path = directorReferences.playbackPath(decodeURIComponent(seg[2]), me.sub)
        if (!path) return json(res, { error: '参考视频快照不可用' }, 404)
        return json(res, { path })
      }

      if (method === 'GET' && seg[3] !== 'events') {
        if (seg[2]) {
          const found = directorReferences.publicById(decodeURIComponent(seg[2]), me.sub)
          if (!found) return json(res, { error: '参考视频不存在' }, 404)
          const analysisId = url.searchParams.get('analysisId')
          if (analysisId) {
            const exact = directorReferences.getAnalysis(analysisId, me.sub)
            if (!exact || exact.referenceVideoId !== found.id) return json(res, { error: '参考分析不存在' }, 404)
            return json(res, { ...found, analysis: exact })
          }
          return json(res, found)
        }
        const nodeId = url.searchParams.get('nodeId') || ''
        const filmId = url.searchParams.get('filmId') || ''
        const canvasId = url.searchParams.get('canvasId') || undefined
        let film: Film | null = null
        let targetNode: GraphNode | null = null
        if (nodeId) {
          targetNode = nodes.get(nodeId)
          film = targetNode ? myFilm(targetNode.filmId) : null
          if (!targetNode || !film || targetNode.type !== 'director') return json(res, { error: '导演台不存在' }, 404)
          if (canvasId && (!canvases.get(canvasId) || canvases.get(canvasId)!.filmId !== film.id || targetNode.canvasId !== canvasId)) {
            return json(res, { error: '画布不属于该导演台' }, 400)
          }
        } else {
          film = myFilm(filmId || undefined)
          if (!film) return json(res, { error: '缺少工程或导演台节点' }, 400)
          const canvas = canvasId ? canvases.get(canvasId) : null
          if (canvasId && (!canvas || canvas.filmId !== film.id)) {
            return json(res, { error: '画布不属于该工程' }, 400)
          }
        }
        const rows = directorReferences.listVideos({
          filmId: film.id,
          canvasId: targetNode?.canvasId ?? canvasId,
          nodeId: targetNode?.id,
          ownerSub: me.sub,
        })
        return json(res, { references: rows.map((row) => directorReferences.publicVideo(row, me.sub)), filmId: film.id, canvasId: targetNode?.canvasId ?? canvasId ?? null })
      }

      /*
       * Stage 7 extracts camera and performance events only from a saved
       * Stage 6 selection.  The worker produces a reviewable event envelope
       * and a revision-guarded difference draft; it never mutates the scene.
       */
      // The GET branch above returns from this route, so TypeScript narrows
      // `method` to POST here. Keep an explicit string view for the shared
      // events endpoint (GET task polling is handled before this block).
      const stageMethod = method as string
      if (seg[2] && seg[3] === 'events' && (stageMethod === 'GET' || stageMethod === 'POST')) {
        const referenceVideoId = decodeURIComponent(seg[2])
        const video = directorReferences.getVideo(referenceVideoId, me.sub)
        if (!video) return json(res, { error: '参考视频不存在' }, 404)
        if (stageMethod === 'GET') {
          if (seg[4] === 'cancel') {
            return json(res, { error: '缺少提取任务号' }, 400)
          }
          if (seg[4]) {
            const task = directorReferenceExtractions.get(decodeURIComponent(seg[4]), me.sub)
            if (!task || task.referenceVideoId !== referenceVideoId) return json(res, { error: '参考事件任务不存在' }, 404)
            return json(res, { task, extraction: task })
          }
          return json(res, {
            tasks: directorReferenceExtractions.list({ ownerSub: me.sub, referenceVideoId }),
            referenceVideoId,
            filmId: video.filmId,
            canvasId: video.canvasId,
            nodeId: video.nodeId,
          })
        }

        if (seg[4] === 'cancel' || seg[5] === 'cancel') {
          let body: any
          try { body = seg[5] === 'cancel' ? {} : await readJson<any>(req, 30_000) } catch { return json(res, { error: '请求体不是合法 JSON' }, 400) }
          const taskId = seg[5] === 'cancel' ? decodeURIComponent(seg[4] || '') : typeof body?.taskId === 'string' ? body.taskId : ''
          if (!taskId) return json(res, { error: '缺少提取任务号' }, 400)
          const cancelled = directorReferenceExtractions.cancel(taskId, me.sub)
          if (!cancelled || cancelled.referenceVideoId !== referenceVideoId) return json(res, { error: '参考事件任务不存在' }, 404)
          return json(res, { task: cancelled, extraction: cancelled, cancelled: cancelled.status === 'cancelled' })
        }

        let body: any
        try { body = await readJson<any>(req, 50_000) } catch (error) {
          return json(res, { error: error instanceof Error ? error.message : '请求体不是合法 JSON' }, 400)
        }
        const allowed = ['analysisId', 'selectionId', 'segmentIds', 'expectedRevision', 'requestId']
        if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some(key => !allowed.includes(key))) {
          return json(res, { error: '参考事件提取请求无效' }, 400)
        }
        if (body.analysisId !== undefined && (typeof body.analysisId !== 'string' || !body.analysisId)) return json(res, { error: '分析任务号无效' }, 400)
        if (body.selectionId !== undefined && (typeof body.selectionId !== 'string' || !body.selectionId)) return json(res, { error: '参考片段选择号无效' }, 400)
        if (body.segmentIds !== undefined && (!Array.isArray(body.segmentIds) || !body.segmentIds.length || body.segmentIds.some((id: unknown) => typeof id !== 'string' || !/^refshot_[0-9]{2,}$/.test(id)))) return json(res, { error: '参考片段编号无效' }, 400)
        if (!Number.isSafeInteger(body.expectedRevision) || body.expectedRevision < 0) return json(res, { error: '缺少有效的场景修订号' }, 400)
        if (typeof body.requestId !== 'string' || !/^[-a-zA-Z0-9_]{8,100}$/.test(body.requestId)) return json(res, { error: '缺少有效的事件提取请求号' }, 400)

        // Resolve an exact retry before looking up the current selection or
        // scene. A client that lost the response must still be able to recover
        // the original task after a later scene edit or source archival.
        const prior = directorReferenceExtractions.findRequest(body.requestId, me.sub)
        if (prior) {
          const requestedSegments = body.segmentIds ? [...body.segmentIds] : prior.segmentIds
          const same = prior.referenceVideoId === referenceVideoId
            && (!body.selectionId || body.selectionId === prior.selectionId)
            && (!body.analysisId || body.analysisId === prior.analysisId)
            && JSON.stringify(requestedSegments) === JSON.stringify(prior.segmentIds)
            && body.expectedRevision === prior.baseRevision
          if (!same) return json(res, { error: '这枚事件提取请求号已经用于另一项操作' }, 409)
          return json(res, { id: prior.id, status: prior.status, task: prior, extraction: prior, replayed: true }, 200)
        }

        const selected = body.selectionId
          ? directorReferences.extractionInput(body.selectionId, me.sub)
          : directorReferences.latestSelectionRecord(referenceVideoId, me.sub)
        if (!selected || selected.video.id !== referenceVideoId) return json(res, { error: '请先保存当前参考片段选择' }, 409)
        if (selected.selection.filmId !== video.filmId || selected.selection.canvasId !== video.canvasId || selected.selection.nodeId !== video.nodeId || selected.analysis.referenceVideoId !== referenceVideoId) {
          return json(res, { error: '参考选择不属于当前工程' }, 409)
        }
        const analysisId = body.analysisId || selected.selection.analysisId
        if (analysisId !== selected.selection.analysisId) return json(res, { error: '分析任务与已保存选择不一致' }, 409)
        const segmentIds = body.segmentIds ? [...body.segmentIds] : [...selected.selection.segmentIds]
        const allowedSegments = new Set(selected.selection.segmentIds)
        if (!segmentIds.length || segmentIds.some((id: string) => !allowedSegments.has(id))) return json(res, { error: '只能提取已保存的参考片段' }, 409)
        if (selected.video.sourceHash !== selected.selection.sourceHash) return json(res, { error: '参考视频已变化，请重新选择片段' }, 409)
        const target = nodes.get(video.nodeId)
        const scene = target?.data.directorScene as { revision?: unknown } | undefined
        const sceneRevision = Number.isSafeInteger(scene?.revision) ? Number(scene!.revision) : null
        if (sceneRevision !== body.expectedRevision || selected.selection.baseRevision !== body.expectedRevision) {
          return json(res, { error: '场景修订冲突，请重新读取并保存参考片段', conflict: true, sceneRevision }, 409)
        }
        const requestHash = createHash('sha256').update(JSON.stringify({
          referenceVideoId, selectionId: selected.selection.id, analysisId, segmentIds,
          expectedRevision: body.expectedRevision, sourceHash: selected.video.sourceHash,
        })).digest('hex')
        try {
          const made = directorReferenceExtractions.create({
            ownerSub: me.sub, selectionId: selected.selection.id, filmId: video.filmId,
            canvasId: video.canvasId, nodeId: video.nodeId, requestId: body.requestId,
            requestHash, segmentIds, baseRevision: body.expectedRevision, sourceHash: video.sourceHash,
          })
          if (made.conflict) return json(res, { error: '这枚事件提取请求号已经用于另一项操作' }, 409)
          directorReferenceExtractions.enqueue(made.extraction.id, me.sub)
          return json(res, { id: made.extraction.id, status: made.extraction.status, task: made.extraction, extraction: made.extraction, replayed: made.replayed }, made.replayed ? 200 : 202)
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          return json(res, { error: message }, message.includes('修订') || message.includes('工程') || message.includes('选择') ? 409 : 400)
        }
      }

      // Cancelling is deliberately a separate operation from registration: a
      // retry of the original POST must never turn into a new task.
      if (seg[2] && seg[3] === 'cancel') {
        let body: any
        try { body = await readJson<any>(req, 30_000) } catch { return json(res, { error: '请求体不是合法 JSON' }, 400) }
        if (!body || typeof body.analysisId !== 'string' || !body.analysisId) return json(res, { error: '缺少分析任务号' }, 400)
        const video = directorReferences.getVideo(decodeURIComponent(seg[2]), me.sub)
        if (!video) return json(res, { error: '参考视频不存在' }, 404)
        const candidate = directorReferences.getAnalysis(body.analysisId, me.sub)
        if (!candidate || candidate.referenceVideoId !== video.id) return json(res, { error: '参考分析不存在' }, 404)
        const cancelled = directorReferences.cancelAnalysis(body.analysisId, me.sub)
        if (!cancelled || cancelled.referenceVideoId !== video.id) return json(res, { error: '参考分析不存在' }, 404)
        const view = directorReferences.publicById(video.id, me.sub)
        return json(res, { ...(view ?? {}), analysis: cancelled, cancelled: cancelled.status === 'cancelled' }, 200)
      }

      // Confirm source ranges for review.  This stores only a selection record;
      // scene objects/keyframes are written by the later director import stage.
      if (seg[2] && seg[3] === 'selection') {
        let body: any
        try { body = await readJson<any>(req, 50_000) } catch { return json(res, { error: '请求体不是合法 JSON' }, 400) }
        const refId = decodeURIComponent(seg[2])
        const video = directorReferences.getVideo(refId, me.sub)
        if (!video) return json(res, { error: '参考视频不存在' }, 404)
        const allowed = ['analysisId', 'segmentIds', 'expectedRevision', 'requestId']
        if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some((key) => !allowed.includes(key))) return json(res, { error: '片段确认请求无效' }, 400)
        if (typeof body.analysisId !== 'string' || !Array.isArray(body.segmentIds) || !body.segmentIds.length || body.segmentIds.some((id: unknown) => typeof id !== 'string' || !/^refshot_[0-9]{2,}$/.test(id))) return json(res, { error: '片段编号无效' }, 400)
        if (typeof body.requestId !== 'string' || !/^[-a-zA-Z0-9_]{8,100}$/.test(body.requestId)) return json(res, { error: '缺少有效的片段确认请求号' }, 400)
        const requestHash = createHash('sha256').update(JSON.stringify({ referenceVideoId: refId, analysisId: body.analysisId, segmentIds: body.segmentIds })).digest('hex')
        // Idempotent replay is checked before revision validation by design: a
        // client that lost the response can safely retry after another edit.
        const replay = directorReferences.findSelectionRequest(body.requestId, me.sub)
        if (replay) {
          if (replay.requestHash !== requestHash) return json(res, { error: '这枚片段确认请求号已经用于另一项操作' }, 409)
          const view = directorReferences.publicById(refId, me.sub)
          return json(res, { ...(view ?? {}), selection: replay.selection, selectionId: replay.selection.id, replayed: true }, 200)
        }
        const target = nodes.get(video.nodeId)
        const scene = target?.data.directorScene as { revision?: unknown } | undefined
        const currentRevision = Number.isSafeInteger(scene?.revision) ? Number(scene!.revision) : null
        if (!Number.isSafeInteger(body.expectedRevision) || body.expectedRevision < 0 || body.expectedRevision !== currentRevision) return json(res, { error: '场景修订冲突，请重新读取当前场景', conflict: true, sceneRevision: currentRevision }, 409)
        const analysis = directorReferences.getAnalysis(body.analysisId, me.sub)
        if (!analysis || analysis.referenceVideoId !== refId) return json(res, { error: '参考分析不存在' }, 404)
        try {
          const made = directorReferences.saveSelection({ referenceVideoId: refId, analysisId: body.analysisId, filmId: video.filmId, canvasId: video.canvasId, nodeId: video.nodeId, ownerSub: me.sub, requestId: body.requestId, requestHash, segmentIds: body.segmentIds, baseRevision: body.expectedRevision, sourceHash: video.sourceHash })
          if (made.conflict) return json(res, { error: '这枚片段确认请求号已经用于另一项操作' }, 409)
          const view = directorReferences.publicById(refId, me.sub)
          return json(res, { ...(view ?? {}), selection: made.selection, selectionId: made.selection.id, replayed: made.replayed }, made.replayed ? 200 : 201)
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          return json(res, { error: message }, message.includes('工程') || message.includes('视频已变化') ? 409 : 400)
        }
      }

      let body: any
      try { body = await readJson<any>(req, 100_000) }
      catch (error) { return json(res, { error: error instanceof Error ? error.message : '请求体不是合法 JSON' }, 400) }
      const allowed = ['nodeId', 'sourceNodeId', 'start', 'end', 'sourceIn', 'sourceOut', 'baseRevision', 'requestId']
      if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some((key) => !allowed.includes(key))) {
        return json(res, { error: '参考视频请求无效' }, 400)
      }
      if (typeof body.nodeId !== 'string' || !body.nodeId || typeof body.sourceNodeId !== 'string' || !body.sourceNodeId) {
        return json(res, { error: '缺少导演台节点或视频节点' }, 400)
      }
      if (typeof body.requestId !== 'string' || !/^[-a-zA-Z0-9_]{8,100}$/.test(body.requestId)) {
        return json(res, { error: '缺少有效的参考分析请求号' }, 400)
      }
      const target = nodes.get(body.nodeId)
      const film = target ? myFilm(target.filmId) : null
      if (!target || !film || target.type !== 'director') return json(res, { error: '导演台不存在' }, 404)
      const source = nodes.get(body.sourceNodeId)
      if (!source || (source.type !== 'upload' && source.type !== 'video') || source.filmId !== film.id || source.canvasId !== target.canvasId) {
        return json(res, { error: '视频节点必须和导演台处在同一工程和画布' }, 400)
      }
      // Resolve an exact retry before touching the current source bytes or
      // probing the scene revision. The upload may have been archived or
      // replaced since the first request; the original analysis remains the
      // authoritative response for this requestId.
      const replayNumber = (a: unknown, b: unknown): number | null => {
        const value = a !== undefined ? a : b
        return value === undefined || value === null || value === '' ? null : Number(value)
      }
      const replayIn = replayNumber(body.sourceIn, body.start)
      const replayOut = replayNumber(body.sourceOut, body.end)
      const previous = directorReferences.findAnalysisRequest(body.requestId, me.sub)
      if (previous && previous.analysis.nodeId === target.id && previous.video.sourceNodeId === source.id && previous.analysis.sourceIn === replayIn && previous.analysis.sourceOut === replayOut) {
        const view = directorReferences.publicById(previous.video.id, me.sub)
        return json(res, { ...(view ?? {}), analysisId: previous.analysis.id, replayed: true }, 200)
      }
      if (previous) return json(res, { error: '这枚参考分析请求号已经用于另一项操作' }, 409)
      const sourceTier = source.params.tier === 'final' ? 'final' : 'draft'
      const sourceArtifact = source.type === 'upload'
        ? null
        : source.refKind === 'shot' && source.refId
          ? artifacts.selected(source.refId, 'video', sourceTier)
          : artifacts.selectedForNode(source.id, 'video', sourceTier)
      const sourceDeclaredPath = source.type === 'upload' ? source.params.path : sourceArtifact?.path
      let sourcePath: string | null = null
      try { sourcePath = safeRef(sourceDeclaredPath, me, true) } catch { sourcePath = null }
      if (!sourcePath) return json(res, { error: '视频素材不可用，请先上传并放入同一画布' }, 400)
      const full = resolve(config.dataDir, sourcePath)
      await localize(sourcePath) // 本机只做临时中转：参考视频可能只在云上，下面要读头、量时长、后台还要抽帧
      let header = Buffer.alloc(12)
      try {
        const fd = openSync(full, 'r')
        readSync(fd, header, 0, 12, 0)
        closeSync(fd)
      } catch { return json(res, { error: '视频素材不可读' }, 400) }
      const media = sniffMedia(header)
      if (!media || media.kind !== 'video') return json(res, { error: '参考素材必须是视频' }, 415)

      const pickNumber = (a: unknown, b: unknown): number | null => {
        const value = a !== undefined ? a : b
        return value === undefined || value === null || value === '' ? null : Number(value)
      }
      const sourceIn = pickNumber(body.sourceIn, body.start)
      const sourceOut = pickNumber(body.sourceOut, body.end)
      if (sourceIn !== null && (!Number.isFinite(sourceIn) || sourceIn < 0)) return json(res, { error: '开始时间无效' }, 400)
      if (sourceOut !== null && (!Number.isFinite(sourceOut) || sourceOut <= 0)) return json(res, { error: '结束时间无效' }, 400)
      if (sourceIn !== null && sourceOut !== null && sourceOut <= sourceIn) return json(res, { error: '结束时间必须大于开始时间' }, 400)
      // Bounds are checked against the measured source duration when ffprobe is
      // available.  A probe failure is left to the queued task so a transient
      // ffprobe issue does not turn a valid upload into a false 400.
      const measured = await videoSizeOnly(full)
      if (measured.duration && sourceIn !== null && sourceIn >= measured.duration) return json(res, { error: '开始时间超出视频时长' }, 400)
      if (measured.duration && sourceOut !== null && sourceOut > measured.duration) return json(res, { error: '结束时间超出视频时长' }, 400)
      if (body.baseRevision !== undefined && (!Number.isSafeInteger(body.baseRevision) || body.baseRevision < 0)) return json(res, { error: '场景修订号无效' }, 400)
      const scene = target.data.directorScene as { revision?: unknown } | undefined
      const currentRevision = Number.isSafeInteger(scene?.revision) ? Number(scene!.revision) : null
      if (body.baseRevision !== undefined && body.baseRevision !== currentRevision) {
        return json(res, { error: '场景修订冲突，请重新读取当前场景', conflict: true, sceneRevision: currentRevision }, 409)
      }
      const baseRevision = body.baseRevision === undefined ? currentRevision : body.baseRevision
      try {
        const video = await directorReferences.registerVideo({
          filmId: film.id,
          canvasId: target.canvasId,
          nodeId: target.id,
          sourceNodeId: source.id,
          ownerSub: me.sub,
          sourcePath,
          sourceName: source.name || basename(sourcePath),
          sourceKind: source.type === 'video' ? 'video' : 'upload',
          media: {
            kind: 'video', format: media.ext,
            width: measured.width || null, height: measured.height || null,
            duration: measured.duration ?? null, fps: measured.fps ?? null,
            codec: measured.codec ?? null, audioCodec: measured.audioCodec ?? null,
          },
          sourceRevision: baseRevision,
        })
        const requestHash = createHash('sha256').update(JSON.stringify({
          nodeId: target.id, sourceNodeId: source.id, sourcePath, sourceHash: video.sourceHash, sourceIn, sourceOut, baseRevision,
        })).digest('hex')
        const made = directorReferences.createAnalysis({
          referenceVideoId: video.id,
          filmId: film.id,
          canvasId: target.canvasId,
          nodeId: target.id,
          ownerSub: me.sub,
          requestId: body.requestId,
          requestHash,
          baseRevision,
          sourceIn,
          sourceOut,
        })
        if (made.conflict) return json(res, { error: '这枚参考分析请求号已经用于另一项操作' }, 409)
        directorReferences.enqueue(made.analysis.id, me.sub)
        const result = directorReferences.publicById(video.id, me.sub)
        return json(res, { ...(result ?? {}), analysisId: made.analysis.id, replayed: made.replayed }, made.replayed ? 200 : 202)
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        const safeMessage = message
          .replaceAll(resolve(config.dataDir, sourcePath), '[参考视频]')
          .replaceAll(config.dataDir, '[数据目录]')
          .replaceAll(sourcePath, '[参考视频]')
        return json(res, { error: safeMessage }, 400)
      }
    }

    /**
     * Stage 10 canvas-AI director pipeline.  This is a thin authenticated
     * adapter over the same runner used by the Agent tool; browser pose frames
     * continue to use the dedicated motion-capture endpoints above.
     */
    if (seg[1] === 'director-pipelines' && !seg[2] && (method === 'GET' || method === 'POST')) {
      if (!me) return json(res, { error: '先登录' }, 401)
      let body: any = method === 'GET' ? {
        action: 'status', nodeId: url.searchParams.get('nodeId'), jobId: url.searchParams.get('jobId'), requestId: url.searchParams.get('requestId'),
      } : null
      if (method === 'POST') {
        try { body = await readJson<any>(req, 250_000) }
        catch (error) { return json(res, { error: error instanceof Error ? error.message : '请求体不是合法 JSON' }, 400) }
      }
      const allowed = ['action', 'nodeId', 'jobId', 'requestId', 'sourceNodeId', 'referenceVideoId', 'intent', 'expectedRevision', 'captureMotion', 'format', 'bindings', 'options']
      if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some(key => !allowed.includes(key))) return json(res, { error: '导演台编排请求无效' }, 400)
      if (!['start', 'status', 'apply', 'export', 'retry', 'cancel'].includes(body.action)) return json(res, { error: '导演台编排操作无效' }, 400)
      if (typeof body.nodeId !== 'string' || !body.nodeId) return json(res, { error: '缺少导演台节点' }, 400)
      const node = nodes.get(body.nodeId), film = node ? myFilm(node.filmId) : null
      if (!node || node.type !== 'director' || !film) return json(res, { error: '导演台不存在' }, 404)
      const canvasId = myCanvas(film.id, node.canvasId)
      if (node.canvasId !== canvasId) return json(res, { error: '导演台画布不存在' }, 404)
      try {
        const result = await runDirectorPipelineAction({
          ownerSub: me.sub, filmId: film.id, canvasId, nodeId: node.id, action: body.action,
          jobId: body.jobId, requestId: body.requestId, sourceNodeId: body.sourceNodeId, referenceVideoId: body.referenceVideoId,
          intent: body.intent, expectedRevision: body.expectedRevision, captureMotion: body.captureMotion, format: body.format,
          bindings: body.bindings, options: body.options,
        })
        const statusCode = body.action === 'start'
          ? ((result as any).replayed === true ? 200 : 202)
          : body.action === 'export' && (result as any).export
            ? ((result as any).replayed === true ? 200 : 201)
            : 200
        return json(res, result, statusCode)
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        return json(res, { error: message, conflict: /修订|工程|画布|请求号|已完成/.test(message) }, /修订|工程|画布|请求号/.test(message) ? 409 : 400)
      }
    }

    /**
     * Stage 9 professional animation export.  The scene is the only source
     * of truth: callers must name the saved revision they saw, and all files
     * are written under that film's artifact directory.  Exporting is local
     * and deterministic, so a completed response can be replayed by
     * requestId without regenerating or creating a second artifact.
     */
    if (seg[1] === 'director-exports') {
      if (!me) return json(res, { error: '先登录' }, 401)
      const exportId = seg[2] ? decodeURIComponent(seg[2]) : ''

      if (method === 'GET' && !exportId) {
        const nodeId = url.searchParams.get('nodeId') || undefined
        const filmId = url.searchParams.get('filmId') || undefined
        if (nodeId) {
          const node = nodes.get(nodeId)
          if (!node || node.type !== 'director' || !myFilm(node.filmId)) return json(res, { error: '导演台不存在' }, 404)
          if (filmId && filmId !== node.filmId) return json(res, { error: '工程与导演台不一致' }, 409)
        } else if (filmId && !myFilm(filmId)) return json(res, { error: '工程不存在' }, 404)
        return json(res, { exports: listDirectorAnimationExports(me.sub, { filmId, nodeId }).map(publicDirectorAnimationExport), filmId: filmId ?? null, nodeId: nodeId ?? null })
      }

      if (method === 'GET' && exportId) {
        const record = findDirectorAnimationExport(me.sub, exportId)
        if (!record) return json(res, { error: '导出任务不存在' }, 404)
        if (seg[3] === 'download') {
          if (seg[4]) return json(res, { error: '导出下载路径无效' }, 404)
          if (!record.path || record.status !== 'completed') return json(res, { error: '导出文件尚未就绪' }, 409)
          return await serveMedia(res, record.path, req, true, null, false, null, record.filename)
        }
        if (seg[3]) return json(res, { error: '导出路径无效' }, 404)
        return json(res, { export: publicDirectorAnimationExport(record) })
      }

      if (method !== 'POST' || exportId) return json(res, { error: '不支持的导出方法' }, 405)
      let body: any
      try { body = await readJson<any>(req, 100_000) }
      catch (error) { return json(res, { error: error instanceof RequestBodyTooLarge ? '导出请求过大' : '请求体不是合法 JSON' }, error instanceof RequestBodyTooLarge ? 413 : 400) }
      const allowed = ['nodeId', 'kind', 'requestId', 'expectedRevision', 'sourceRevision', 'frameRate', 'timecodeStart', 'coordinateSystem', 'unit', 'objectIds', 'duration', 'motionCaptureIds']
      if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some(key => !allowed.includes(key))) return json(res, { error: '导出请求无效' }, 400)
      if (typeof body.nodeId !== 'string' || !body.nodeId) return json(res, { error: '缺少导演台节点' }, 400)
      if (!['director-json', 'bvh', 'glb', 'gltf'].includes(body.kind)) return json(res, { error: '导出格式无效' }, 400)
      if (typeof body.requestId !== 'string' || !/^[-a-zA-Z0-9_]{8,100}$/.test(body.requestId)) return json(res, { error: '缺少有效的导出请求号' }, 400)
      const expectedRevision = body.expectedRevision ?? body.sourceRevision
      if (body.expectedRevision !== undefined && body.sourceRevision !== undefined && body.expectedRevision !== body.sourceRevision) return json(res, { error: 'expectedRevision 与 sourceRevision 不一致' }, 400)
      if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) return json(res, { error: '缺少有效的场景修订号' }, 400)
      if (body.frameRate !== undefined && (typeof body.frameRate !== 'number' || !Number.isFinite(body.frameRate) || body.frameRate < 1 || body.frameRate > 120)) return json(res, { error: '导出帧率必须在 1–120' }, 400)
      if (body.duration !== undefined && (typeof body.duration !== 'number' || !Number.isFinite(body.duration) || body.duration <= 0)) return json(res, { error: '导出时长无效' }, 400)
      if (body.objectIds !== undefined && (!Array.isArray(body.objectIds) || body.objectIds.length > 200 || body.objectIds.some((id: unknown) => typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,80}$/.test(id)))) return json(res, { error: '导出角色列表无效' }, 400)
      if (body.motionCaptureIds !== undefined && (!Array.isArray(body.motionCaptureIds) || body.motionCaptureIds.length > 200 || body.motionCaptureIds.some((id: unknown) => typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,120}$/.test(id)))) return json(res, { error: '动作捕捉来源列表无效' }, 400)
      if (body.timecodeStart !== undefined && (typeof body.timecodeStart !== 'string' || !/^\d{2}:\d{2}:\d{2}:\d{2}$/.test(body.timecodeStart))) return json(res, { error: '时间码无效' }, 400)
      if (typeof body.timecodeStart === 'string') {
        const tc = /^(\d{2}):(\d{2}):(\d{2}):(\d{2})$/.exec(body.timecodeStart)
        const rate = body.frameRate ?? 30
        if (!tc || Number(tc[2]) >= 60 || Number(tc[3]) >= 60 || Number(tc[4]) >= Math.ceil(rate)) return json(res, { error: '时间码无效' }, 400)
      }
      if (body.coordinateSystem !== undefined && body.coordinateSystem !== DIRECTOR_ANIMATION_COORDINATE_SYSTEM) return json(res, { error: `当前导出仅支持 ${DIRECTOR_ANIMATION_COORDINATE_SYSTEM} 坐标系` }, 400)
      if (body.unit !== undefined && body.unit !== DIRECTOR_ANIMATION_UNIT) return json(res, { error: `当前导出仅支持 ${DIRECTOR_ANIMATION_UNIT} 单位` }, 400)

      const node = nodes.get(body.nodeId)
      const film = node ? myFilm(node.filmId) : null
      if (!node || node.type !== 'director' || !film) return json(res, { error: '导演台不存在' }, 404)
      const scene = node.data.directorScene as any
      if (!scene || !Number.isSafeInteger(scene.revision)) return json(res, { error: '请先保存初始导演台场景' }, 409)
      if (body.duration !== undefined && body.duration > scene.duration + 1e-6) return json(res, { error: '导出时长不能超过当前场景时长' }, 400)
      const requestHash = createHash('sha256').update(JSON.stringify({
        nodeId: node.id, kind: body.kind, expectedRevision,
        frameRate: body.frameRate ?? 30, timecodeStart: body.timecodeStart ?? '00:00:00:00',
        coordinateSystem: body.coordinateSystem ?? DIRECTOR_ANIMATION_COORDINATE_SYSTEM, unit: body.unit ?? DIRECTOR_ANIMATION_UNIT,
        objectIds: body.objectIds ?? null, duration: body.duration ?? null, motionCaptureIds: body.motionCaptureIds ?? null,
      })).digest('hex')
      // Resolve retries before checking mutable state, so a lost response is
      // still recoverable after a later scene edit.
      const prior = findDirectorAnimationExportRequest(me.sub, body.requestId)
      if (prior) {
        if (prior.requestHash !== requestHash) return json(res, { error: '这枚导出请求号已经用于另一项操作' }, 409)
        if (prior.status === 'completed') return json(res, { export: publicDirectorAnimationExport(prior), replayed: true }, 200)
        if (prior.status === 'running' || prior.status === 'queued') return json(res, { export: publicDirectorAnimationExport(prior), replayed: true }, 202)
      }
      if (scene.revision !== expectedRevision) return json(res, { error: '场景修订冲突，请重新读取当前场景', conflict: true, sceneRevision: scene.revision }, 409)

      const captureMeta = Array.isArray(scene.motionCaptures) ? scene.motionCaptures : []
      const selectedObjectIds = Array.isArray(body.objectIds) ? new Set(body.objectIds as string[]) : null
      const motionCaptureIds = [...new Set([
        ...(Array.isArray(body.motionCaptureIds) ? body.motionCaptureIds : []),
        ...captureMeta.filter((item: any) => !selectedObjectIds || (Array.isArray(item?.bindings) && item.bindings.some((binding: any) => selectedObjectIds.has(binding?.targetObjectId)))).map((item: any) => item?.captureId),
        ...((Array.isArray(scene.objects) ? scene.objects : []).filter((object: any) => !selectedObjectIds || selectedObjectIds.has(object?.id)).flatMap((object: any) => Array.isArray(object.keys) ? object.keys.map((key: any) => key?.motionCaptureId) : [])),
      ].filter((id: unknown): id is string => typeof id === 'string' && /^[A-Za-z0-9_-]{1,120}$/.test(id)))].sort()
      const retargets = captureMeta.flatMap((capture: any) => Array.isArray(capture?.bindings)
        ? capture.bindings.filter((binding: any) => typeof binding?.targetObjectId === 'string' && (!selectedObjectIds || selectedObjectIds.has(binding.targetObjectId))).map((binding: any) => ({ motionCaptureId: capture.captureId, actorIndex: binding.actorIndex, targetObjectId: binding.targetObjectId }))
        : [])
      const exportIdNew = randomUUID()
      const extension = body.kind === 'director-json' ? 'json' : body.kind
      const mimeType = body.kind === 'bvh' ? 'text/plain; charset=utf-8' : body.kind === 'director-json' ? 'application/json' : body.kind === 'gltf' ? 'model/gltf+json' : 'model/gltf-binary'
      const inputRecord = {
        id: exportIdNew, ownerSub: me.sub, requestId: body.requestId, requestHash,
        filmId: film.id, canvasId: node.canvasId, nodeId: node.id, kind: body.kind as DirectorAnimationExportKind,
        sourceRevision: scene.revision, motionCaptureIds, retargets,
        frameRate: body.frameRate ?? 30, duration: body.duration ?? scene.duration,
        frameCount: Math.round((body.duration ?? scene.duration) * (body.frameRate ?? 30)) + 1,
        timecodeStart: body.timecodeStart ?? '00:00:00:00', coordinateSystem: body.coordinateSystem ?? DIRECTOR_ANIMATION_COORDINATE_SYSTEM, unit: body.unit ?? DIRECTOR_ANIMATION_UNIT,
        filename: `director-${film.id}-${node.canvasId}-r${scene.revision}.${extension}`, mimeType, warnings: [],
      }
      let started: ReturnType<typeof startDirectorAnimationExport>
      try { started = startDirectorAnimationExport(inputRecord) }
      catch (error) { return json(res, { error: error instanceof Error ? error.message : String(error) }, 409) }
      if (started.replayed) return json(res, { export: publicDirectorAnimationExport(started.record), replayed: true }, started.record.status === 'completed' ? 200 : 202)

      let outputPath: string | null = null
      let artifactId: string | null = null
      try {
        const result = exportDirectorAnimation({
          scene, filmId: film.id, canvasId: node.canvasId, nodeId: node.id,
          sourceRevision: scene.revision, kind: body.kind, frameRate: body.frameRate,
          timecodeStart: body.timecodeStart, coordinateSystem: body.coordinateSystem, unit: body.unit,
          objectIds: body.objectIds, duration: body.duration, motionCaptureIds,
        })
        const fileDir = resolve(paths.artifacts(film.id), 'director-animation')
        await mkdir(fileDir, { recursive: true })
        outputPath = relative(config.dataDir, resolve(fileDir, `${started.record.id}.${body.kind === 'director-json' ? 'json' : body.kind}`)).replaceAll('\\', '/')
        const full = resolve(config.dataDir, outputPath)
        const temp = `${full}.${process.pid}.tmp`
        await writeFile(temp, result.data)
        await rename(temp, full)
        const reusable = artifacts.forNode(node.id).find((item) => item.kind === 'animation' && item.params.exportId === started.record.id && item.status === 'completed' && item.path === outputPath)
        const artifact = reusable ?? artifacts.create({ filmId: film.id, nodeId: node.id, kind: 'animation', tier: null, model: 'director-animation', prompt: '', params: { exportId: started.record.id, ...result.metadata, retargets }, userId: me.sub })
        artifactId = artifact.id
        if (!reusable) artifacts.patch(artifact.id, { status: 'completed', path: outputPath, points: 0, error: null })
        const exportWarnings = [...result.metadata.warnings]
        if (!motionCaptureIds.length) exportWarnings.push('未绑定动作捕捉来源')
        const completed = completeDirectorAnimationExport(started.record.id, me.sub, { artifactId, path: outputPath, sha256: result.sha256, warnings: [...new Set(exportWarnings)] })
        return json(res, { export: publicDirectorAnimationExport(completed), artifact: artifacts.get(artifactId)!, replayed: false }, 201)
      } catch (error) {
        if (outputPath) await rm(resolve(config.dataDir, outputPath), { force: true }).catch(() => {})
        if (artifactId) artifacts.patch(artifactId, { status: 'failed', path: null, error: error instanceof Error ? error.message : String(error) })
        const message = error instanceof Error ? error.message : String(error)
        const failed = failDirectorAnimationExport(started.record.id, me.sub, message)
        return json(res, { error: message, export: publicDirectorAnimationExport(failed) }, /修订|场景|角色|BVH|导出/.test(message) ? 409 : 400)
      }
    }

    /**
     * GET /api/uploads/info?path=<上传回的 path> —— 一个传上来的文件现在的元数据（2026-10-12，resource_info）。
     * 只认自己传的（uploads/<自己>/…），别人的和不存在的都回 404。类型、字节、宽高、时长、编码都是盘上那份文件量出来的。
     */
    if (method === 'GET' && seg[1] === 'uploads' && seg[2] === 'info' && !seg[3]) {
      const rel = String(url.searchParams.get('path') ?? '').replace(/^\/?media\//, '')
      if (!rel.startsWith('uploads/' + me.sub + '/') || rel.includes('..')) return json(res, { error: '找不到这个文件（只认你自己传上来的 path）' }, 404)
      const local = await stat(resolve(config.dataDir, rel)).then((x) => (x.isFile() ? x : null)).catch(() => null)
      // 本机只做临时中转：本机删了的按云端账本答（大小 / 时间），宽高时长 mediaDims 会去读云上那份
      const cloud = local ? null : storedFiles.get(storageKeyOf(rel))
      const st = local ? { size: local.size, mtimeMs: local.mtimeMs } : cloud ? { size: cloud.size, mtimeMs: cloud.uploadedAt } : null
      if (!st) return json(res, { error: '找不到这个文件（只认你自己传上来的 path）' }, 404)
      const ext = extname(rel).toLowerCase()
      const kind = /^\.(mp4|mov|webm|m4v)$/.test(ext) ? 'video' : /^\.(mp3|wav|m4a|aac|ogg|flac)$/.test(ext) ? 'audio' : /^\.(png|jpe?g|webp|gif|avif)$/.test(ext) ? 'image' : 'file'
      const dim = kind === 'file' ? null : await mediaDims(rel).catch(() => null)
      return json(res, {
        path: rel, kind, bytes: st.size, modifiedAt: Math.round(st.mtimeMs), archive: archiveStatus(rel),
        width: dim?.w || null, height: dim?.h || null, durationSeconds: kind === 'image' ? null : dim?.duration ?? null,
        format: dim?.format ?? ext.slice(1), codec: dim?.codec ?? null, audioCodec: dim?.audioCodec || null, fps: dim?.fps ?? null,
      })
    }

    if (method === 'POST' && seg[1] === 'uploads' && !seg[2]) {
      const ctype = String(req.headers['content-type'] ?? '').split(';')[0]!.trim().toLowerCase()
      // 对话附件和画布素材共用落盘实现，但大小边界不同：聊天图/视频统一 20 MB；
      // 普通画布上传是图片 20 MB、视频 200 MB、音频 64 MB。
      const chatUpload = url.searchParams.get('for') === 'chat'
      /**
       * 头是按 latin1 解出来的（HTTP 头就这规矩），而客户端发的是 UTF-8 字节 ——
       * 不还原一次，「白瓷源片.mp4」回来就是「ç½ç·æºç.mp4」。纯 ASCII 走这一步是原样。
       */
      let hintName = Buffer.from(String(req.headers['x-filename'] ?? ''), 'latin1').toString('utf8')
      const dir = paths.uploads(me.sub)
      await mkdir(dir, { recursive: true })

      /**
       * 认不出格式就拒，**不信扩展名也不信 Content-Type** —— 两者都是调用方随口说的。
       *
       * 2026-09-16 加进音频那一档。原来这条路只认图和视频，于是拖一份 mp3 进画布
       * 在前端就被那句「只收图片和视频」拦下了；现在同一个动作直接落成一张音频卡。
       */
      const UNKNOWN = UNKNOWN_UPLOAD
      let kind: { ext: string; kind: 'image' | 'video' | 'audio' }
      let hash: string
      let size: number
      let rel: string

      if (ctype === 'application/json') {
        const chunks: Buffer[] = []
        let bytes = 0
        for await (const c of req) {
          bytes += (c as Buffer).length
          // 边收边判，不等收完 —— 否则「太大」这件事本身就先把内存吃掉了
          if (bytes > MAX_UPLOAD) {
            return json(res, { error: `JSON 方式最多 ${MAX_UPLOAD >> 20} MB，视频和音频请直接发二进制` }, 413)
          }
          chunks.push(c as Buffer)
        }
        let b: { data?: unknown; filename?: unknown }
        try {
          b = JSON.parse(Buffer.concat(chunks).toString('utf8')) as typeof b
        } catch {
          return json(res, { error: '请求体不是合法 JSON' }, 400)
        }
        if (typeof b.data !== 'string' || !b.data.trim()) {
          return json(res, { error: '要么发二进制文件，要么发 {"data":"<base64>"}' }, 400)
        }
        // data URL（data:image/png;base64,xxx）也收：AI 手上的图常常已经是这个形状
        const payload = b.data.includes(',') && b.data.startsWith('data:')
          ? b.data.slice(b.data.indexOf(',') + 1)
          : b.data
        const raw = Buffer.from(payload, 'base64')
        if (typeof b.filename === 'string') hintName = b.filename
        if (!raw.length) return json(res, { error: '请求体是空的，没有收到文件' }, 400)
        const got = sniffUpload(raw)
        if (!got) return json(res, { error: UNKNOWN }, 415)
        kind = got
        size = raw.length
        hash = createHash('sha256').update(raw).digest('hex').slice(0, 16)
        rel = relative(config.dataDir, resolve(dir, `${hash}.${got.ext}`))
        await writeFile(resolve(config.dataDir, rel), raw)
      } else {
        /**
         * 二进制这条**边收边落盘**，不在内存里攒。
         *
         * 图片那一档 20 MB 攒着无所谓，视频 200 MB 攒着就是几个人同传就把容器打死。
         * 哈希也是边收边算的 —— 收完再读一遍文件算哈希等于把这份数据读两次。
         * 先写临时文件、算出哈希再 rename：中途断线留下的是一个 `.tmp-` 垃圾，
         * 而不是一个「名字对、内容缺一半」的文件（那种会被当成已经传好的）。
         */
        const tmp = resolve(dir, `.tmp-${randomUUID()}`)
        const out = createWriteStream(tmp)
        const digest = createHash('sha256')
        const bail = async (status: number, error: string) => {
          out.destroy()
          await rm(tmp, { force: true })
          return json(res, { error }, status)
        }
        let head = Buffer.alloc(0)
        let got: { ext: string; kind: 'image' | 'video' | 'audio' } | null = null
        let cap = chatUpload ? MAX_CHAT_UPLOAD : MAX_UPLOAD
        size = 0
        try {
          for await (const c of req) {
            const buf = c as Buffer
            size += buf.length
            if (!got) {
              // 魔数最长要看到第 12 个字节（webp 的 'WEBP'、mp4 的品牌），凑够了再判。
              // 只留这 12 个字节，不是整块 —— 攒的是判类型用的头，不是这份数据本身
              head = Buffer.concat([head, buf.subarray(0, 12)])
              if (head.length >= 12) {
                got = sniffUpload(head)
                if (!got) return await bail(415, UNKNOWN)
                cap = chatUpload ? MAX_CHAT_UPLOAD
                  : got.kind === 'video' ? MAX_VIDEO_UPLOAD
                  : got.kind === 'audio' ? MAX_AUDIO_UPLOAD : MAX_UPLOAD
              }
            }
            if (size > cap) {
              const error = chatUpload
                ? `文件大小不能超过 ${MAX_CHAT_UPLOAD >> 20}MB`
                : `文件太大，最多 ${Math.round(cap / 1048576)} MB`
              return await bail(413, error)
            }
            digest.update(buf)
            if (!out.write(buf)) await once(out, 'drain')
          }
        } catch (err) {
          // 客户端半路断了。临时文件必须清掉，否则每一次断线都在盘上留一份垃圾
          return await bail(400, `上传中断：${err instanceof Error ? err.message : String(err)}`)
        }
        if (!size) return await bail(400, '请求体是空的，没有收到文件')
        if (!got) return await bail(415, UNKNOWN)
        await new Promise<void>((ok, no) => void out.end(() => ok()).on('error', no))
        kind = got
        hash = digest.digest('hex').slice(0, 16)
        rel = relative(config.dataDir, resolve(dir, `${hash}.${got.ext}`))
        await rename(tmp, resolve(config.dataDir, rel))
      }

      /*
       * 落盘之后那一段（归档 + 量尺寸 + 拼回包）整段搬进了 `uploadReply`，
       * 因为分片上传的最后一片要回一模一样的东西。理由写在那个函数上面。
       */
      return json(res, await uploadReply(req, url, rel, kind, size, hintName), 201)
    }

    /**
     * POST /api/uploads/chunk —— 大文件分几片传。
     *
     * **先说清楚它不是在绕什么。** 2026-09-23 把整条路实测了一遍，
     * 原来那句「大文件传不过去」的说法**有一半是错的**：
     *
     * | 实测（公网，免鉴权探针，看的是 401 还是 nginx 的 HTML 错误页） | 结果 |
     * |---|---|
     * | 524288000 字节（正好 500 MiB） | **通** |
     * | 524288001 字节 | 413，nginx/1.21.5 —— 阈值就是这儿，和 `MAX_VIDEO_UPLOAD` 同一个数 |
     * | 10 MB 限速到 20 秒 | 通，但那句 401 **也整整 20 秒才回** |
     * | 20 MB 分别拖到 353 / 393 秒 | 通 |
     * | 400 MB 拖到 409 秒 | 通 |
     * | 450 MB 真 mp4 直接打预演（不过 nginx） | 201，时长编码都量对了 |
     *
     * 也就是说**体积和时长两道都没有想象中的墙**：上限正好 500 MiB、两边对齐，
     * 慢到 400 秒也过得去。第三行才是要命的那条 —— 它说明 nginx
     * **把整个请求体缓冲完才转给我们**，所以「一发传完」这件事有两个真问题：
     *
     *   1. **它要活好几分钟，而我们发版就是重启容器。** 一次重启 30–45 秒，
     *      正好落在传输窗口里的概率不低；撞上了整份文件从头再来。
     *      （这不是推论：写这条的当天，另一个会话的 `ship.ts` 就把一次 409 秒的
     *      上传打断成了 502，我一度把那个 502 当成「时长墙」写进过这段注释。
     *      干净复跑把它钉死了 —— **同样 400 MB、409.556 秒回 502，409.634 秒回 401**，
     *      同一个尺寸同一个时长两种结果，那就不是墙，是当中有人重启。）
     *   2. **缓冲期间我们什么都看不见**，前端也就没有进度可显示 ——
     *      几分钟不动的画面和卡死，用户分不出来，只会再拖一次。
     *
     * 分片把一发几百秒拆成几十发各自几秒：重启最多废掉一片，进度有得报。
     * 片大小 `MAX_UPLOAD_CHUNK`，取值理由写在 `pipeline/media.ts` 上。
     *
     * **约定**：`?uploadId=<8–64 位 [A-Za-z0-9-]>&index=<从 0 数>&total=<共几片>&chunk=<每片多少字节>`，
     * body 是这一片的裸字节。中间的片回 `{received, bytes}`；
     * **最后一片回的东西跟 `POST /api/uploads` 一模一样**（同一个 `uploadReply`），
     * 所以调用方拿到的形状不因为走了哪条路而不同。
     *
     * **断了就重发同一片**，四种情况都兜住了：
     *   · 重发一片我们其实已经收下的（回包被吞了）→ 当重复，确认但**不追加第二遍**；
     *   · 跳号 → 409 并告诉它 `expect` 是几，从那儿接着发；
     *   · 一片写到一半断线 → 文件**截回这一片开始前的长度**，重发永远是干净的；
     *   · **我们重启了** → 内存里那张表没了，但盘上那半份还在，
     *     按 `chunk` 反算出收到第几片、重新嗅一次头，接着传。
     *     这条是上面第 1 点的正面解法，不补它的话「分片」只是把一次全量重传
     *     换成了另一次全量重传。
     */
    if (method === 'POST' && seg[1] === 'uploads' && seg[2] === 'chunk' && !seg[3]) {
      const uploadId = String(url.searchParams.get('uploadId') ?? '')
      const index = Number(url.searchParams.get('index'))
      const total = Number(url.searchParams.get('total'))
      const chunkSize = Number(url.searchParams.get('chunk'))
      if (!/^[A-Za-z0-9-]{8,64}$/.test(uploadId)) return json(res, { error: 'uploadId 要是 8–64 位的 [A-Za-z0-9-]，一次上传用同一个' }, 400)
      if (!Number.isInteger(index) || !Number.isInteger(total) || total < 1 || index < 0 || index >= total) {
        return json(res, { error: 'index 从 0 数、total 至少 1，且 index 必须小于 total' }, 400)
      }
      if (!Number.isInteger(chunkSize) || chunkSize < 1 || chunkSize > MAX_UPLOAD_CHUNK) {
        return json(res, { error: `chunk 要是 1 到 ${MAX_UPLOAD_CHUNK} 之间的整数字节数，每一片都用同一个` }, 400)
      }
      const chatUpload = url.searchParams.get('for') === 'chat'
      const dir = paths.uploads(me.sub)
      await mkdir(dir, { recursive: true })

      // 过期的顺手清掉。挂在这条路上而不是定时器上：没人传东西的时候没有要清的
      for (const [id, old] of chunkUploads) {
        if (Date.now() - old.at <= CHUNK_UPLOAD_TTL) continue
        chunkUploads.delete(id)
        void rm(old.tmp, { force: true }).catch(() => {})
      }

      const tmp = resolve(dir, `.chunk-${uploadId}`)
      let s = chunkUploads.get(uploadId)
      // 别人的 uploadId 一律当不存在，不回「这是别人的」—— 那等于确认了这个 id 有效
      if (s && s.sub !== me.sub) return json(res, { error: '这次分片上传已经过期，从第 0 片重发', expect: 0 }, 409)
      if (!s && index === 0) {
        // 同一个 id 从头重开：盘上那半份先擦掉再追加
        await rm(tmp, { force: true })
        s = {
          sub: me.sub, tmp, received: 0, bytes: 0, chunk: chunkSize,
          head: Buffer.alloc(0), kind: null, cap: chatUpload ? MAX_CHAT_UPLOAD : MAX_UPLOAD,
          total, name: '', at: Date.now(),
        }
        chunkUploads.set(uploadId, s)
      }
      if (!s) {
        /*
         * 表里没有、又不是第 0 片 —— 我们多半重启过。**盘上那半份还在**，
         * 从它身上把状态重建出来，别让人家把几百兆重传一遍。
         *
         * 能重建是因为片长是等的：除最后一片外每片都满 `chunk`，
         * 所以任何一个「已提交的前缀」都是 chunk 的整数倍。不是整数倍
         * 说明上一条命死在某一片写到一半 —— 截回最近那个整数倍就对齐了。
         */
        const st = await stat(tmp).catch(() => null)
        const have = st ? Math.floor(st.size / chunkSize) : 0
        if (!st || !have) {
          if (st) await rm(tmp, { force: true })
          return json(res, { error: '这次分片上传已经过期或没开始过，从第 0 片重发', expect: 0 }, 409)
        }
        if (st.size !== have * chunkSize) await truncate(tmp, have * chunkSize)
        const head = Buffer.alloc(12)
        const fd = openSync(tmp, 'r')
        try { readSync(fd, head, 0, 12, 0) } finally { closeSync(fd) }
        const got = sniffUpload(head)
        const model = got || chatUpload ? null : sniffModel(head)
        if (!got && !model) { await rm(tmp, { force: true }); return json(res, { error: UNKNOWN_UPLOAD }, 415) }
        s = {
          sub: me.sub, tmp, received: have, bytes: have * chunkSize, chunk: chunkSize, head, kind: got,
          ...(model ? { model } : {}),
          cap: model ? MAX_MODEL_UPLOAD : chatUpload ? MAX_CHAT_UPLOAD
            : got!.kind === 'video' ? MAX_VIDEO_UPLOAD
            : got!.kind === 'audio' ? MAX_AUDIO_UPLOAD : MAX_UPLOAD,
          total, name: '', at: Date.now(),
        }
        chunkUploads.set(uploadId, s)
      }
      const live = s
      /*
       * **片长钉死。** 恢复那条路是拿「文件长度 / chunk」反算「收到第几片」的，
       * 所以片长一旦中途变了，那个除法就算在错的刻度上 —— 服务端把文件截到一个
       * 错的位置，客户端再从它自己的刻度接着发，**接缝错位**。
       * 结果不是传失败，是拼出一份字节级损坏的片子，而且照样回 201。
       * 比失败坏得多，所以宁可作废让它从第 0 片重来。
       * （`total` 同理：它决定哪一片是最后一片，也就决定什么时候落盘。）
       */
      if (live.chunk !== chunkSize || live.total !== total) {
        chunkUploads.delete(uploadId)
        await rm(live.tmp, { force: true }).catch(() => {})
        return json(res, { error: '这次上传中途换了分片大小或总片数，已作废，从第 0 片重发', expect: 0 }, 409)
      }
      live.at = Date.now()
      const hint = Buffer.from(String(req.headers['x-filename'] ?? ''), 'latin1').toString('utf8')
      if (hint) live.name = hint
      const abandon = async () => { chunkUploads.delete(uploadId); await rm(live.tmp, { force: true }).catch(() => {}) }
      // 已经收下的那片又来一次：**读完扔掉**。不读的话这条连接上的 keep-alive 就废了，
      // 而不扔的话文件中间会被插进一段重复字节 —— 那种坏法要到拉片时才看得出来
      if (index < live.received) {
        for await (const _ of req) { /* 丢掉 */ }
        return json(res, { received: live.received, bytes: live.bytes, duplicate: true })
      }
      if (index > live.received) {
        return json(res, { error: `跳号了：这边只收到第 ${live.received} 片，请从它接着发`, expect: live.received }, 409)
      }

      const committed = live.bytes
      const out = createWriteStream(live.tmp, { flags: 'a' })
      let written = 0
      try {
        for await (const c of req) {
          const buf = c as Buffer
          written += buf.length
          // 魔数在第一片的头 12 个字节里。判法和整发那条一字不差，故意的：
          // 同一份文件不能因为走了哪条路而被认成不同的格式
          if (!live.kind && !live.model && live.head.length < 12) {
            live.head = Buffer.concat([live.head, buf.subarray(0, 12)])
            if (live.head.length >= 12) {
              const got = sniffUpload(live.head)
              /* 图 / 视频 / 音频都不是，再认一次模型文件（GLB / FBX）—— 用户自带的 AI 走 MCP 只有这一条上传路。对话附件不收模型 */
              const model = got || chatUpload ? null : sniffModel(live.head)
              if (!got && !model) { out.destroy(); await abandon(); return json(res, { error: UNKNOWN_UPLOAD }, 415) }
              if (model) {
                live.model = model
                live.cap = MAX_MODEL_UPLOAD
              } else {
                live.kind = got
                live.cap = chatUpload ? MAX_CHAT_UPLOAD
                  : got!.kind === 'video' ? MAX_VIDEO_UPLOAD
                  : got!.kind === 'audio' ? MAX_AUDIO_UPLOAD : MAX_UPLOAD
              }
            }
          }
          if (committed + written > live.cap) {
            out.destroy()
            await abandon()
            const error = chatUpload ? `文件大小不能超过 ${MAX_CHAT_UPLOAD >> 20}MB` : `文件太大，最多 ${Math.round(live.cap / 1048576)} MB`
            return json(res, { error }, 413)
          }
          if (!out.write(buf)) await once(out, 'drain')
        }
        await new Promise<void>((ok, no) => void out.end(() => ok()).on('error', no))
      } catch (err) {
        out.destroy()
        // 截回这一片开始之前。会话**留着**，客户端重发同一片就接得上
        await truncate(live.tmp, committed).catch(() => {})
        return json(res, { error: `这一片没收全：${err instanceof Error ? err.message : String(err)}`, expect: live.received }, 400)
      }
      live.bytes = committed + written
      live.received = index + 1
      if (live.received < total) return json(res, { received: live.received, bytes: live.bytes })

      if (!live.bytes) { await abandon(); return json(res, { error: '请求体是空的，没有收到文件' }, 400) }
      if (live.model) {
        // 模型文件：回的形状和 POST /api/model3d/uploads 一模一样（同一个文件，走哪条路都该拿到同一份回包）
        const hash = await chunkFileHash(live.tmp)
        const rel = relative(config.dataDir, resolve(dir, `${hash}.${live.model}`))
        await rename(live.tmp, resolve(config.dataDir, rel))
        chunkUploads.delete(uploadId)
        queueArchive(rel)
        const info = live.model === 'glb' ? readGlbInfo(new Uint8Array(readFileSync(resolve(config.dataDir, rel)))) : null
        return json(res, { path: rel, size: live.bytes, kind: 'model', format: live.model, info }, 201)
      }
      if (!live.kind) { await abandon(); return json(res, { error: UNKNOWN_UPLOAD }, 415) }
      const hash = await chunkFileHash(live.tmp)
      const rel = relative(config.dataDir, resolve(dir, `${hash}.${live.kind.ext}`))
      await rename(live.tmp, resolve(config.dataDir, rel))
      chunkUploads.delete(uploadId)
      return json(res, await uploadReply(req, url, rel, live.kind, live.bytes, live.name), 201)
    }

    /**
     * POST /api/link-import —— 贴一条**页面地址**，把上面的图或视频抓下来。
     *
     * 和隔壁 `POST /api/uploads` 的分工：那条收**文件字节**（调用方手上得先有文件），
     * 这条收**一条链接**，服务器代劳去取。认得出 B 站、小红书、YouTube 三个平台的
     * 页面地址，认不出的一律当直链，交给同一套四道闸去判是不是媒体。
     *
     * 落盘规矩跟 uploads 完全一样（内容哈希命名、进 `uploads/<sub>/`、顺手 archive），
     * 所以从哪个门进来的素材在盘上长得都一样。返回的 `items[].path`
     * 就是能直接填进 upload / audio 节点 `path` 参数的那条相对路径。
     *
     * **同步返回，不建任务表。** 这是人手一次的动作，不在任何热路径上；
     * 加一张表换来的只是多一处要清理的状态。慢的那一档（B 站几十 MB 的视频）
     * 由 `domain/link-import.ts` 里的 5 分钟超时兜底。
     */
    /*
     * 链接导入的后台任务（10-28，domain/link-jobs.ts）：一张链接卡贴一批链接，服务端下、服务端建卡，
     * 刷新 / 关页面 / 热交接都不丢；下完按选项接着抽音轨、抓文案、拉片。画布、用户的 AI（HTTP / MCP）、画布 Agent、CLI 同一份。
     *
     *   POST /api/films/:id/link-jobs   {linkNodeId?, canvasId?, links?:[{url, previewId?, indices?, quality?, trim?:{start,end}}], text?,
     *                                    options?:{audio?, text?, breakdown?: true | {storyboard, cameraMoves, musicRef}}, name?, requestId?}  → 202 {job}
     *   GET  /api/films/:id/link-jobs?nodeId=   这部片（这张链接卡）的单子，新的在前
     *   GET  /api/link-jobs/:id                 一单现在到哪了
     *   POST /api/link-jobs/:id/cancel          取消（已经落下的素材留着）
     * 同一个 requestId（或 Idempotency-Key 头）再发一次回原来那一单，不会再下一遍
     */
    if (seg[1] === 'films' && seg[3] === 'link-jobs' && !seg[4] && (method === 'POST' || method === 'GET')) {
      const f = myFilm(seg[2])
      if (!f) return json(res, { error: '影片不存在' }, 404)
      if (method === 'GET') {
        const nodeId = url.searchParams.get('nodeId')
        return json(res, { jobs: listLinkJobs(me.sub, f.id, nodeId).map(linkJobView) })
      }
      const b = await readJson<Record<string, unknown>>(req, 64 << 10).catch(() => null)
      if (!b) return json(res, { error: '请求体不是合法 JSON' }, 400)
      const o = (b.options && typeof b.options === 'object' ? b.options : {}) as Record<string, unknown>
      const breakdown = o.breakdown === true ? {} : o.breakdown && typeof o.breakdown === 'object' ? o.breakdown as Record<string, boolean> : null
      if (breakdown) {
        // 拉片要花点：先问一句够不够（按一段估；真扣以跑完为准）。不够就整单不开，一张卡都不建
        const gate = canSpend(me, await breakdownEstimate())
        if (!gate.ok) return json(res, { error: gate.reason, needTopUp: true, need: gate.need ?? null }, 402)
      }
      try {
        const job = startLinkJob({
          owner: me.sub, filmId: f.id, origin: b.origin === 'canvas' ? 'canvas' : 'http',
          canvasId: typeof b.canvasId === 'string' ? myCanvas(f.id, b.canvasId) : null,
          linkNodeId: typeof b.linkNodeId === 'string' && b.linkNodeId ? b.linkNodeId : null,
          links: Array.isArray(b.links) ? (b.links as LinkInput[]).filter((l) => l && typeof l === 'object' && typeof l.url === 'string') : null,
          text: typeof b.text === 'string' ? b.text : null,
          options: { audio: o.audio === true, text: o.text === true, breakdown: breakdown as never },
          name: typeof b.name === 'string' ? b.name : null,
          requestId: typeof b.requestId === 'string' ? b.requestId : String(req.headers['idempotency-key'] ?? '') || null,
        })
        return json(res, { job: linkJobView(job) }, 202)
      } catch (err) {
        return json(res, { error: err instanceof Error ? err.message : String(err) }, 400)
      }
    }
    if (seg[1] === 'link-jobs' && seg[2] && (method === 'GET' && !seg[3] || method === 'POST' && seg[3] === 'cancel' && !seg[4])) {
      try {
        const job = method === 'GET' ? getLinkJob(me.sub, seg[2]) : cancelLinkJob(me.sub, seg[2])
        if (!job) return json(res, { error: '任务不存在' }, 404)
        return json(res, { job: linkJobView(job) })
      } catch (err) { return json(res, { error: err instanceof Error ? err.message : String(err) }, 404) }
    }
    if (method === 'GET' && seg[1] === 'link-import' && seg[2] === 'preview' && seg[3] && seg[4]) {
      try {
        const image = await linkPreviewImage(me.sub, seg[3], Number(seg[4]))
        res.writeHead(200, { 'content-type': image.ext === 'jpg' ? 'image/jpeg' : `image/${image.ext}`, 'cache-control': 'private, max-age=300' })
        return res.end(image.bytes)
      } catch { return json(res, { error: '预览图暂不可用' }, 404) }
    }
    if (method === 'POST' && seg[1] === 'link-import' && (!seg[2] || seg[2] === 'preview')) {
      const body = await readJson<{ url?: unknown; text?: unknown } & LinkSelection>(req, 64 << 10).catch(() => null)
      const raw = typeof body?.url === 'string' ? body.url.trim() : ''
      /*
       * 一段话里几条链接（10-28，一张卡贴一批）：{text} 或 url 里其实有几条地址，就逐条解析、回 {links:[…]}，
       * 每条要么是一份解析结果（带 raw），要么是 {raw, error}（这条不行不拖累其它几条）。只有一条的照旧回原来那一份
       */
      const many = seg[2] === 'preview' ? splitLinks(typeof body?.text === 'string' ? body.text : raw) : []
      if (many.length > 1) {
        if (many.length > 20) return json(res, { error: `一次最多 20 条链接，给了 ${many.length} 条；分几次贴` }, 400)
        const links = await Promise.all(many.map((one) => previewLink(me.sub, one).then((p) => ({ raw: one, ...p }), (e: unknown) => ({ raw: one, error: e instanceof Error ? e.message : String(e) }))))
        return json(res, { links })
      }
      const one = raw || (many[0] ?? '')
      if (!one) return json(res, { error: '要给一条链接：{"url":"https://…"}' }, 400)
      try {
        if (seg[2] === 'preview') return json(res, await previewLink(me.sub, one))
        const task = importLink(me.sub, one, { previewId: body?.previewId, indices: body?.indices, quality: body?.quality, trim: body?.trim })
        const shape = (got: Awaited<typeof task>) => ({
          platform: got.platform,
          title: got.title,
          // 超过 500 MB 的 B 站视频切成了几段时，那几条带 part（第几段 / 共几段），按顺序挨着
          items: got.items.map((it) => ({
            ...it,
            url: `${publicOrigin(req, url)}/media/${it.path}`,
          })),
          // 九张图里坏了一张时这儿有话说。调用方拿到就该原样转给人看
          note: got.note,
        })
        // 2 GB 的 B 站视频要下一两分钟：20 秒内做完照旧 201 / 400，过了 20 秒走保活（longJson 那段写了为什么）。
        // 人中途关了页面：下载照样跑完、文件照样落盘（卡没建上，重按一次是同一条路径）
        return await longJson(res, task, shape, 201, () => 400)
      } catch (err) {
        /*
         * 这一段的报错**是写给人看的中文**（`link-source.ts` 里那几句「缺 xsec_token」
         * 「机房 IP 被判成机器人」都是），所以原样往外抬，不要包一层
         * 「导入失败」把真正有用的那句盖掉。
         *
         * 一律 400：走到这儿的失败全是「这条链接不行」，不是我们这边坏了。
         */
        return json(res, { error: err instanceof Error ? err.message : String(err) }, 400)
      }
    }

    /**
     * POST /api/films/:id/edit-video —— 一句话剪一张智能剪辑卡：排段、转场、配乐、原声音量，导出并验收。
     * 跟画布 Agent 的 edit_video、CLI 的 pop edit-video 是同一份（domain/video-edit.ts）。
     *
     * body {brief, sourceNodeIds?, clipNodeId?}。回 domain 的交付单原样（status / question / clipNodeId / filmNodeId /
     * seconds / did / adjustments / notDone / checks / message）。status=question 时画布没动。
     * 规划那一发按 token 记在调用的人头上（llmSpend，同 audio-plan 那条），导出 0 点。
     * 规划 + 导出可能过一分钟，走 longJson。动手之前就拒的回 400，其余失败回在交付单里（status=failed）。
     */
    if (method === 'POST' && seg[1] === 'films' && seg[3] === 'edit-video' && !seg[4]) {
      const film = myFilm(seg[2])
      if (!film) return json(res, { error: '影片不存在' }, 404)
      const b = await readJson<Record<string, unknown>>(req, 16 << 10).catch(() => null)
      if (!b) return json(res, { error: '请求体不是合法 JSON' }, 400)
      const gate = canSpend(me, 1)
      if (!gate.ok) return json(res, { error: gate.reason, needTopUp: true }, 402)
      const { editVideoOnCanvas, EditVideoRefused } = await import('./domain/video-edit.ts')
      const task = editVideoOnCanvas({
        filmId: film.id,
        brief: typeof b.brief === 'string' ? b.brief : '',
        sourceIds: Array.isArray(b.sourceNodeIds) ? b.sourceNodeIds.map(String) : [],
        clipNodeId: typeof b.clipNodeId === 'string' && b.clipNodeId.trim() ? b.clipNodeId.trim() : null,
        userId: me.sub,
        planner: {
          models: [{}],
          ask: async (input) => {
            const r = await respond(input)
            llmSpend.add({ sub: me.sub, kind: 'video_edit_plan', filmId: film.id, ref: film.id, model: r.pricing.model, inputTokens: r.usage.inputTokens, outputTokens: r.usage.outputTokens, cachedTokens: r.usage.cachedTokens, cacheWriteTokens: r.usage.cacheWriteTokens, yuan: r.yuan, points: r.points, latencyMs: r.timing.latencyMs, attempts: r.timing.attempts, routeGroup: r.timing.routeGroup })
            return r
          },
        },
      })
      return await longJson(res, task, (r) => r, 200, (e) => (e instanceof EditVideoRefused ? 400 : 500))
    }

    /**
     * GET /api/models —— 给 AI 看的模型清单：能挑哪些、各自多少钱、能吃几张参考图。
     *
     * 为什么不让 AI 直接读 `/api/node-specs`：那份里 `NODE_SPECS` 占了绝大部分篇幅，
     * 是画布前端要的东西。AI 只需要「有哪些模型、贵不贵、有什么能耐」这三样，
     * 塞给它一大坨节点定义等于白烧它的上下文。
     *
     * 图片模型的价格来自渠道表（同一模型不同渠道能差几倍，取最便宜的可用渠道），
     * 只能当**参考**：实际扣多少以任务回的 `chargedPoints` 为准，这条规矩没变。
     */
    /**
     * POST /api/models/recommend-video —— 推荐视频模型（recommend_video_models，2026-10-14 用户要的）。
     * 只读，一单不下。**只在后台开着的模型里挑**（decorate 已去掉停用），**不是认证用户的，「仅认证用户」那几条排除**并写明。
     * 用户的 AI（令牌直调、/mcp 回环）读它；打分、排除、回包形状都在 domain/video-recommend.ts，CLI 的 pop models recommend 同一份。
     */
    if (method === 'POST' && seg[1] === 'models' && seg[2] === 'recommend-video' && !seg[3]) {
      let d
      try {
        d = await discover()
      } catch (err) {
        return json(res, { error: `模型清单暂时拉不到：${err instanceof Error ? err.message : String(err)}` }, 502)
      }
      const b = await readJson<Record<string, unknown>>(req)
      try {
        return json(res, recommendVideoModels(decorate('video', d.videoModels, { sorted: false }), b ?? {}, { certified: isCertified(me), cooldowns: automaticModelCooldowns('video', d.videoModels) }))
      } catch (err) {
        if (err instanceof RecommendError) return json(res, { error: err.message }, 400)
        throw err
      }
    }

    if (method === 'GET' && seg[1] === 'models' && !seg[2]) {
      /*
       * 这一份只发 `marksOf` 四栏里的后两栏。`badge` / `tag` 是画在胶囊里的字，
       * 读这份清单的是别人的 AI —— 它手上没有那颗胶囊，也没有任何地方能用上它，
       * 发过去只是白烧上下文（CLAUDE.md 那条「读者够不够得着」）。
       * `certified` / `locked` 相反：那是「这个模型你能不能挑」，是它挑模型时的硬判据。
       */
      const aiCert = isCertified(me)
      const certMarks = (m: { certified: boolean }, ok: boolean) =>
        ({ certified: m.certified, locked: m.certified && !ok })
      let d
      try {
        d = await discover()
      } catch (err) {
        return json(res, { error: `模型清单暂时拉不到：${err instanceof Error ? err.message : String(err)}` }, 502)
      }
      /*
       * 这一份是**别人的 AI 读的**，贴皮的规矩和人看的那份不一样：
       *
       * - 停用的整条不发，和界面一致（真闸在 produceImage/produceVideo 上，这儿只是顺带）。
       * - **不排序。** 理由和 videoRank 那条注释一样：让 AI 照顺序挑，
       *   等于我们替用户把最贵的推到手边。它该按价钱和能力挑。
       * - `label` 保持网关原名，昵称另开一栏 `nickname`。它拿 id 下单，
       *   给它改名只会制造歧义；但用户嘴里说的是昵称（「用大师版跑」），
       *   没有这一栏它就翻不回 id，会回一句「没有这个模型」。
       * - `description` 给 —— 「这个模型适合干什么」是它挑模型时够得着也用得上的判据。
       */
      // 音频单独拉、单独一个空值：老网关没有 /v1/audio，不能让它把图片 / 视频那两份一起拖成 502
      const ad = await discoverAudio().catch(() => null)
      // 「没指定时用哪个」：后台配的 AI 默认优先，没配就是后台默认（和令牌建片真会填的一致，见 POST /api/films）
      const forAi = aiDefaults()
      const siteDefaults = defaultModels()
      return json(res, {
        imageOperations: d.imageOperations,
        /*
         * 3D（Tripo）：几何模型、用途、贴图档、动作、骨架、导出去向，加上「1 积分 = 几点」。
         * 一单几点按卡上的参数现算（POST /api/quote/nodes 或 dry-run），这儿不摊一张价目表 ——
         * 叠加项那么多，摊出来它也得自己算，不如直接问报价。没配 Tripo 就是 null
         */
        model3d: model3dCatalog(tripoConfigured()),
        /*
         * 音频模型（2026-09-21 上游上的四条）。音色 303 条**不放在这儿**，走 GET /api/audio/voices?q= ——
         * 这份清单是别人的 AI 每轮都可能重读的，32 KB 的音色表塞进来是白烧它的上下文。
         */
        audio: ad ? decorate('audio', ad.models, { sorted: false }).map((m) => ({
          // 同图片 / 视频：label 是网关原名、昵称另开一栏；停用的整条不发（真闸在 produceAudio 的 assertUsable）
          id: m.id, label: m.label, nickname: m.nickname, description: m.description, provider: m.provider,
          channelLabel: m.channelLabel ?? null,
          viaSource: m.viaSource, selectable: m.selectable, declaredAvailable: m.declaredAvailable, availability: m.availability,
          speech: m.modes.includes('speech'), modes: m.modes,
          /* 音频生成（seed-audio，10-24）：参考音频上限、可选格式 / 采样率、三个调节的取值域、12 点/分钟和冻结上限。
             不是这一档就是 null。参考音频就是连进来的音频卡（按连线顺序），见 skill.md 音频那段 */
          generation: audioGenInfo(m),
          billingType: m.viaSource ? null : m.billingType ?? (m.pointRate == null && m.fixedPoints != null ? 'fixed' : 'per_character'),
          pointsPerRun: m.billingType === 'fixed' ? (m.fixedPoints ?? null) : null,
          ...(m.billingType === 'per_duration' ? { pricing: audioPriceLabel(m) } : {}),
          /*
           * 按字计费：pointRate = 每万个计费字的点数，汉字算 2 个字、最低 0.1（domain/models.ts 的 audioPoints，10-14 花钱验准）。
           * pointsRange.max 以前照网关报的 11 —— 它不封顶，5270 字实扣 25.075，那是少报；现在按满字数全汉字算真上限
           */
          // 判的是兜底后的计费类型（同上面 billingType 那一格）：上游哪天不报 billingType，这两格也不能跟着丢
          ...((m.billingType ?? (m.pointRate == null && m.fixedPoints != null ? 'fixed' : 'per_character')) === 'per_character' ? {
            pointsPer10kChars: m.pointRate ?? m.pricing?.pointRate ?? null,
            pricing: audioPriceLabel(m),
          } : {}),
          pointsRange: {
            min: m.billingType === 'fixed' ? (m.fixedPoints ?? null) : (m.pricing?.minPoints ?? m.minPoints ?? (m.billingType === 'per_duration' ? 0.001 : 0.1)),
            max: audioPoints(m, '字'.repeat(Number(m.maxPromptLength) || 0)) ?? null,
          },
          maxPromptLength: m.maxPromptLength ?? null,
          available: m.available,
          isDefault: m.id === (defaultAudioModel() ?? ad.modelDefault),
          ...certMarks(m, aiCert),
        })) : [],
        audioVoiceCount: ad ? ad.voices.length : 0,
        // 语音卡不填 voiceId 时服务端替它填的那一个（默认「少女音色」）；要换就从 GET /api/audio/voices 挑
        audioVoiceDefault: ad ? (defaultVoiceId(ad.voices) ?? null) : null,
        image: decorate('image', d.imageModels, { sorted: false }).map((m) => ({
          id: m.id, limits: m.limits, label: m.label, nickname: m.nickname, description: m.description,
          viaSource: m.viaSource, selectable: m.selectable, available: m.available, declaredAvailable: m.declaredAvailable, availability: m.availability,
          // 同名两条靠它分（Seedream 5.0 网关那条 vs 「国际」那条），理由同视频那栏
          channelLabel: (m as { channelLabel?: string }).channelLabel ?? null,
          provider: m.provider,
          // 兼容字段 pointsPerImage 保留；resultCount > 1 时它不是“每张”，而是整次任务价。
          pointsPerImage: imagePoints(d, m.id),
          pointsPerRun: imagePoints(d, m.id),
          /*
           * 「你没指定时会用哪个」—— 照令牌建片真会填的那个说（2026-10-08）：后台配了「AI 默认」就是它，
           * 没配就是后台默认。原来这儿是网关报的默认，跟令牌建出来的片对不上，AI 照着它挑等于挑了个片子不用的。
           */
          isDefault: m.id === (forAi.imageModel ?? siteDefaults.imageModel),
          // 别人的 AI 挑模型时，「这个模型给不给得出 9:16 / 4K」和价钱一样要紧。
          // 少这两栏，它只能照着我们的语义档位猜，猜错了是静默改写（见 imageOptions）
          ...imageOptions(m),
          resultCount: imageResultCount(m),
          renderQualities: imageRenderQualities(m),
          imageCounts: imageCounts(m),
          parameters: imageControls(m, d.channels
            .filter((c) => c.available && c.models.includes(m.id))
            .map((c) => c.protocol ?? '')),
          /*
           * …但上面那两栏是**模型的声明**，渠道未必兑现得了。
           *
           * nanopro 报 1K/2K/4K，而渠道Y 报 imageSizes ["1K"]：请 4K 回来的是
           * 1376×768，库里 82 条。只给模型那份声明，读这份清单的 AI 会理直气壮下 4K 的单，
           * 拿到 1K 的图，还查不出为什么 —— 那正是我们自己走过的 106 张。
           *
           * 所以每条渠道真给得出的档位一起给（`narrowToChannel` 取的是交集，
           * 渠道那栏为空 = 不设限，照模型的算）。按点数从便宜到贵排，
           * 顺序就是 auto 路由的挑选顺序 —— 它现在挑的是**给得出这一档的**最便宜那条。
           */
          channels: d.channels
            .filter((c) => c.available && c.models.includes(m.id))
            // 定过渠道策略的模型先按策略排（channel-policy.ts），跟 channelsFor() 同一个口径
            .sort((a, b) => channelRank(m.id, a.id) - channelRank(m.id, b.id)
              || (imageChannelPoints(a, m.id) ?? Infinity) - (imageChannelPoints(b, m.id) ?? Infinity))
            .map((c) => ({
              id: c.id, label: c.label,
              pointsPerImage: imageChannelPoints(c, m.id),
              pointsPerRun: imageChannelPoints(c, m.id),
              pointsBySpeed: c.pointsBySpeed ?? null,
              hdPointsBySpeed: c.hdPointsBySpeed ?? null,
              defaultSpeedMode: c.defaultSpeedMode ?? null,
              supportsEdits: c.supportsEdits ?? true,
              supportsReferenceImages: c.supportsReferenceImages ?? false,
              supportsAdvancedOperations: c.supportsAdvancedOperations ?? false,
              outputFormats: c.outputFormats ?? [], backgrounds: c.backgrounds ?? [],
              protocol: c.protocol ?? '',
              parameters: imageControls(m, c.protocol ?? ''),
              ...narrowToChannel(imageOptions(m), c),
            })),
          ...certMarks(m, aiCert),
        })),
        video: decorate('video', d.videoModels, { sorted: false }).map((m) => ({
          id: m.id, limits: m.limits, sourcePrices:m.sourcePrices??null, generationCapabilities:m.generationCapabilities??null,generationCapabilitiesStatus:m.generationCapabilitiesStatus??null, label: m.label, nickname: m.nickname, description: m.description,
          viaSource: m.viaSource, selectable: m.selectable, available: m.available, declaredAvailable: m.declaredAvailable, availability: m.availability,
          provider: m.provider,
          // 同图片那条：令牌建片没指定时用的那个。默认那一条再带上用哪档清晰度（没配 = null，跟片子）
          isDefault: m.id === (forAi.videoModel ?? siteDefaults.draftVideoModel),
          ...(m.id === (forAi.videoModel ?? siteDefaults.draftVideoModel) ? { defaultResolution: forAi.resolution ?? null } : {}),
          // 两种计费口径，用哪一栏看 billingType：
          // per_second 乘秒数，fixed 是一条一口价（跟时长无关，别再乘一次）
          billingType: m.billingType ?? (m.pointRate == null && m.fixedPoints != null ? 'fixed' : 'per_second'),
          pointsPerSecond: m.pointRate,
          pointsPerVideo: m.fixedPoints ?? null,
          // modes 是选模型时最要紧的那一条：没有 first_frame 就接不住静帧，
          // 连续性整套做法都靠它。少给这一栏，调用方只能照着价钱猜
          modes: m.modes,
          // …但 modes 会说谎。refused 是实测数出来的「声明了却不受理」那几档
          // （判据见 domain/refusals.ts）。只给 modes 不给这一栏，AI 会照着
          // 清单挑一个必炸的档，然后拿到一句英文的 unsupported_parameter
          refused: m.viaSource ? [] : [...refusedVideoModes(m.id)],
          durations: m.durations, resolutions: m.resolutions, aspectRatios: m.aspectRatios,
          // 参考素材三栏：`references` 那一档能收几张图、几段视频、几段音频。
          // 0 就是这个模型不收那一类 —— minimax-h3-2k 的 maxReferenceVideos 就是 0
          maxReferenceImages: m.maxReferenceImages,
          maxReferenceVideos: m.maxReferenceVideos,
          maxReferenceAudios: m.maxReferenceAudios,
          // 条数之外还有时长闸，而且**按模型不一样**：{minSeconds,maxSeconds,totalSeconds}。
          // 上面那三栏是「收几条」，这一栏是「每条多长、合计多长」
          refMedia: m.limits?.timedMax == null ? null : { minSeconds: m.limits.timedMin, maxSeconds: m.limits.timedMax, totalSeconds: m.limits.timedTotal },
          negativePrompt: m.capabilities?.negativePrompt ?? false,
          webSearch: m.capabilities?.webSearch ?? false,
          autoDuration: m.capabilities?.autoDuration ?? false,
          // 会不会做视频编辑（片段重拍靠它）。只有 Seedance 2.5 会，理由同上一处
          videoEdit: !m.viaSource && supportsVideoEdit(m.id),
          seed: m.capabilities?.seed ?? false,
          seedRange: m.seedRange ?? null,
          generateAudio: m.defaults?.generateAudio ?? false,
          // 原生音频：始终有声、而且**不接受** generateAudio 开关。
          // 只看上面那一栏的话，会对着一个条条带立体声的模型安排后期配音
          nativeAudio: m.capabilities?.nativeAudio ?? false,
          /*
           * 「有没有同期声开关」——跟上面那两栏是三件事，别合并：
           *   generateAudio  这个模型出来的片子默不默认带声（读的是 defaults）
           *   nativeAudio    始终有声、而且不收开关
           *   audioSwitch    **能不能由我们开关**（读的是 capabilities）
           * 卡上那颗「生成音频」按这一栏决定灰不灰（画布 fieldOn / soundSwitch）。
           * 2026-09-01 实拉：21 个视频模型里 11 个是 true（kling、minimax-h3-768p/2k/4k、seedance ×7），
           * 7 个是原生带声（omni ×4、MiniMax-H3 ×3），剩下 3 个 Veo 两栏都没有。
           */
          audioSwitch: m.capabilities?.generateAudio === true,
          // 采样步数的合法档位（只有本地部署的模型有）和提示词字数上限。
          // 后者超了是 400，事前知道就不用拿一次下单去试
          inferenceSteps: m.inferenceSteps ?? null,
          maxPromptLength: m.maxPromptLength ?? null,
          // 下限那一头也带出去，理由同 /api/node-specs 那处
          minPromptLength: m.minPromptLength ?? null,
          // 同名两条只能靠它分（seedance 的「渠道C」vs「官方」），理由同 /api/node-specs 那处
          channelLabel: (m as { channelLabel?: string }).channelLabel ?? null,
          // 分档单价：扁平的 pointRate 是 720p 那一档，1080p 会低报一大截
          pointRates: m.pointRates ?? null,
          /*
           * **一口价也会分档。** `pointsPerVideo` 那一栏是扁平值，等于中间那一档 ——
           * dreamina-seedance-2-0 的 1080p 实收 167，扁平那栏报 152，低报 9.9%。
           * 少了这一栏，读清单的 AI 只能拿扁平值去乘，那就是第三份「自己算价」的实现。
           */
          fixedPointRates: m.fixedPointRates ?? null,
          /*
           * 上面那几栏是**料**，这一栏是**结论**：一句现成的「多少点」，
           * 分档的已经摊开写好了。不想自己判 billingType、不想自己挑档的，念这句就行。
           * 真要按参数算总账，别自己乘 —— 那是 POST /api/quote / /api/quote/nodes 的活。
           */
          price: priceLabel(m as never),
          ...certMarks(m, aiCert),
        })),
        sourceModelSelection: channelOf('generation') === 'popxtv' ? '仅显示源站允许新选的模型；selectable=true且available=null为未验证，不保证生成成功；停用或冷却不可选；旧源站无许可须有效确认；空列表表示暂无可选择的模型；已有卡片和历史任务保留，不自动替换或回退' : null,
        note: '价格是估算，实际扣点以任务返回的 chargedPoints 为准；清单随部署环境变，不要写死。'
          + 'video[].refused 里的档位虽然在 modes 里，但实测下单会被网关拒，别挑它。'
          + 'image[].qualities 是模型的声明，image[].channels[].qualities 才是那条渠道真给得出的 —— '
          + '两者不一样时按渠道那份算。图片价优先看 pointsPerRun；旧字段 pointsPerImage 仅为兼容，'
          + 'resultCount 大于 1 时仍表示整次任务价，不是再乘张数。Fast / HD 精确价看渠道价格矩阵或直接调报价接口。'
          + '参考素材的时长闸看每条自己的 refMedia（单条 minSeconds–maxSeconds、每类合计 totalSeconds），'
          + '不是所有模型都一样 —— Seedance 2.5 是 2–30 秒 / 合计 30，其余多数是 2–15 / 15；'
          + '而且不能只有音频（至少一张图或一段视频）。'
          + 'locked:true 的模型仅供认证用户使用，这个账号挑了也下不了单 —— 换一个 locked:false 的，'
          + '或者告诉用户去找所有者把账号加进认证名单。',
      })
    }

    /**
     * POST /api/quote —— 「这么拍要花多少点、我的余额够不够」。不花钱。
     *
     * 补的是一个真实的窟窿：在这之前，别人的 AI **拿不到任何价格**。
     * `/api/me` 给的是余额，`/api/models` 给的是单价，中间那一步「这部片要几张图几秒视频」
     * 只能让 AI 自己心算 —— 而它算错了，用户是在扣完点之后才知道。
     * 用户实测反馈的原话是「AI 无法知道她的账户当前点数够不够」，说的就是这里。
     *
     * 两种问法：
     *   - `{"filmId": "雨夜"}` —— 已经有片子了，按它真实的镜数、时长、模型算
     *   - `{"shots": 5, "durationSeconds": 4, "portraits": 3}` —— 还没建片，按计划算
     *
     * 报的是**估算**：图片单价随渠道浮动，视频时长会被模型的可选档位吸附。
     * 实际扣多少一律以任务返回的 `chargedPoints` 为准 —— 这条规矩不因为多了个报价接口而松动。
     */
    if (method === 'POST' && seg[1] === 'quote' && !seg[2]) {
      const b = await readJson<Record<string, unknown>>(req)
      const int = (k: string, dflt: number) => {
        const n = Number(b[k])
        return Number.isFinite(n) && n >= 0 ? Math.floor(n) : dflt
      }

      const film = typeof b.filmId === 'string' && b.filmId.trim()
        ? films.resolve(b.filmId.trim(), scopeOf(me))
        : null
      if (typeof b.filmId === 'string' && b.filmId.trim() && (!film || !mine(film, me))) {
        return json(res, { error: '影片不存在' }, 404)
      }

      // 模型：调用方指定 > 影片自己的 > 建片默认。指定了就得是真存在的
      const picked = await checkModels(b, { hidden: isHidden })
      if ('error' in picked) return json(res, { error: picked.error }, 400)
      // 建片默认走 defaultModels()，和 films.create 同一个出处 —— 报的价和真跑起来的必须是同一套
      const dm = defaultModels()
      const models = {
        imageModel: picked.patch.imageModel ?? film?.imageModel ?? dm.imageModel,
        draftVideoModel: picked.patch.draftVideoModel ?? film?.draftVideoModel ?? dm.draftVideoModel,
        finalVideoModel: picked.patch.finalVideoModel ?? film?.finalVideoModel ?? dm.finalVideoModel,
      }

      const list = film ? shots.list(film.id) : []
      const durations = film
        ? list.map((s) => s.durationSeconds)
        : Array.from({ length: int('shots', 0) }, () => int('durationSeconds', 4))
      const stills = int('stills', durations.length)
      const portraits = int('portraits', 0)

      let d
      try {
        d = await discover()
      } catch (err) {
        return json(res, { error: `模型清单暂时拉不到，报不了价：${err instanceof Error ? err.message : String(err)}` }, 502)
      }

      // 清晰度一起传，理由见 imagePoints。这个口子也能不带片子来问价（估一部还没建的片），
      // 那时候没有 imageQuality 可读 —— 回落到不带清晰度，跟改之前一个行为
      const imgPts = imagePoints(d, models.imageModel, film?.imageQuality ?? null)
      const round2 = (n: number) => Math.round(n * 100) / 100
      /** 逐镜过一遍 resolveMotion：时长会被模型的可选档位吸附（要 5 秒只有 4/6 秒可选），直接乘会报低 */
      const videoCost = async (model: string, resolution: string) => {
        let pts = 0
        let secs = 0
        for (const sec of durations) {
          const m = await resolveMotion(model, {
            aspectRatio: film?.aspectRatio ?? '16:9',
            resolution,
            durationSeconds: sec,
            mode: 'first_frame',
            wantAudio: false,
          })
          pts += m.estimatedPoints
          secs += m.durationSeconds
        }
        return { points: round2(pts), seconds: secs }
      }
      const draft = await videoCost(models.draftVideoModel, videoResolutionForTier('draft', film?.resolution))
      const final = await videoCost(models.finalVideoModel, videoResolutionForTier('final', film?.resolution))

      const portraitPts = portraits === 0 ? 0 : imgPts === null ? null : round2(portraits * imgPts)
      const stillPts = stills === 0 ? 0 : imgPts === null ? null : round2(stills * imgPts)
      const sum = (...xs: (number | null)[]) => xs.some(x => x === null) ? null : round2(xs.reduce((a: number, x) => a + x!, 0))
      const toDraft = sum(portraitPts, stillPts, draft.points)
      const toFinal = sum(toDraft, final.points)

      const known = false
      const today = round2(artifacts.spentSince(me.sub, startOfToday()))
      const capLeft = null
      const budget = null
      const enoughFor = (need: number | null): null => null
      const money = (n: number | null) => n === null ? '费用未知' : `${round2(n)} 点`
      const verdict = toDraft === null || toFinal === null
        ? '部分渠道报价暂时未知，请查看模型目录；本站不据此判断余额或自动换模型。'
        : `做到草稿约 ${money(toDraft)}，全走完约 ${money(toFinal)}。这是渠道估价；本站不扣本地点数，余额和最终费用以所选渠道为准。`

      return json(res, {
        basis: {
          source: film ? 'film' : 'plan',
          filmId: film?.id ?? null,
          shots: durations.length,
          totalSeconds: durations.reduce((a, b2) => a + b2, 0),
          portraits, stills, ...models,
        },
        items: [
          { step: '定妆照', count: portraits, model: models.imageModel, unitPoints: imgPts, points: portraitPts },
          { step: '静帧', count: stills, model: models.imageModel, unitPoints: imgPts, points: stillPts },
          { step: '草稿视频', count: durations.length, seconds: draft.seconds, model: models.draftVideoModel, points: draft.points },
          { step: '成片视频', count: durations.length, seconds: final.seconds, model: models.finalVideoModel, points: final.points },
        ],
        toDraft,
        toFinal,
        balance: {
          known,
          credits: null,
          today,
          dailyCap: null,
          remainingToday: capLeft,
          // Channel balances are not inferred from local history.
          canSpendNow: budget === null ? null : round2(budget),
        },
        enough: { draft: enoughFor(toDraft), final: enoughFor(toFinal) },
        verdict,
        note: '渠道估价，不是本站扣费。价格未知不等于免费；实收、预留和退款以渠道任务记录为准。',
      })
    }

    /**
     * 脚本卡编辑器那一族。镜头和资产存在卡上，全走 scriptCard.ts：
     *   POST .../script-card        { rows?, assets?, styleDescription?, title? }  存盘（整份送回、服务端逐格收）
     *   POST .../script-compose     { rowIds?, mode:'ai'|'assemble', agent? }      合成最终提示词（智能合成真烧 token）
     *   POST .../script-assets      { assetIds, params, run? }                     一键生成所有资产：建资产组，run=true 顺带整组跑
     *   POST .../script-storyboard  { rowIds, params }                             批量生成分镜：只建「分镜图」组
     *   POST .../script-videos      { rowIds, params, durations }                  批量生视频：只建「视频组」
     *   POST .../script-asset-image { assetId, path }                              给一个资产挂用户自己的图
     * 建组的几条**只建卡不下单**：跑是画布上整组执行（grcOpen 那张确认卡）。
     * 唯一例外是资产那条带 run=true —— 「一键生成所有资产」窗上那颗「生成(N)」本身就是下单，
     * 这时照整组执行那条路过报价和余额闸。
     */
    if (method === 'POST' && seg[1] === 'films' && seg[3] === 'nodes' && seg[4]
      && ['script-card', 'script-compose', 'script-assets', 'script-storyboard', 'script-videos', 'script-asset-image'].includes(seg[5] ?? '')) {
      const film = myFilm(seg[2])
      if (!film) return json(res, { error: '影片不存在' }, 404)
      const node = nodes.get(seg[4])
      if (!node || node.filmId !== film.id || node.type !== 'script') return json(res, { error: '这张脚本卡不存在' }, 404)
      const b = await readJson<Record<string, unknown>>(req)
      const strs = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])
      // 按脚本卡所在的画布回，和 GET .../graph 同一个口径 —— 以前回的是整片，
      // 片子开了第二张画布时，前端拿它盖掉 data.graph，别的画布上的卡会一起画进来
      const graph = () => ensureGraph(film.id, node.canvasId)
      try {
        if (seg[5] === 'script-card') {
          applyCardEdit(node, b)
          // 改资产图会动「资产图 → 脚本卡」那几条边（scriptCard.ts syncAssetEdges），画布要一起刷新
          return json(res, { node: nodes.get(node.id), graph: graph() })
        }
        if (seg[5] === 'script-compose') {
          const mode = b.mode === 'assemble' ? 'assemble' : 'ai'
          if (mode === 'ai') {
            if (!config.llmReady) return json(res, { error: '这套部署没配文本中转，智能合成用不了。可以选「自动拼接」' }, 503)
            const gate = canSpend(me, undefined, 'llm')
            if (!gate.ok) return json(res, { error: gate.reason, needTopUp: true }, 402)
            if (!firstTime(req, me.sub)) return json(res, { skipped: '这一下已经算过了', node: nodes.get(node.id) })
          }
          const r = await composeCard(node, {
            rowIds: strs(b.rowIds), mode, sub: me.sub,
            model: resolveComposeAgent(typeof b.agent === 'string' ? b.agent : undefined),
          })
          console.log(`[script] ${me.sub} 《${film.title}》脚本卡合成 ${r.composed.length} 镜（${mode}）：${r.points} 点`)
          return json(res, { ...r, node: nodes.get(node.id) })
        }
        if (seg[5] === 'script-assets') {
          const made = materializeAssetCards(node, strs(b.assetIds), b.params)
          if (b.run !== true) return json(res, { ...made, graph: graph() })
          if (isFilmRunning(film.id)) return json(res, { error: '这张图正在跑，等它跑完再点', ...made, graph: graph() }, 409)
          const only = made.nodeIds
          const gate = canSpend(me, await quoteChain(film.id, { force: true, only, canvasId: node.canvasId }).catch(() => null))
          if (!gate.ok) return json(res, { error: gate.reason, need: gate.need ?? null, needTopUp: true, ...made, graph: graph() }, 402)
          if (!firstTime(req, me.sub)) return json(res, { accepted: true, replayed: true, ...made, graph: graph() }, 202)
          // force：「生成(N)」只列没图的资产，列进来的就是要出的，已有图的那张被勾上也照出（覆盖）
          background('chain', runChain(film.id, { userId: me.sub, force: true, only, canvasId: node.canvasId, onEvent: logEvent }))
          return json(res, { accepted: true, ...made, graph: graph() }, 202)
        }
        if (seg[5] === 'script-storyboard') {
          return json(res, { ...materializeStoryboardCards(node, strs(b.rowIds), b.params), graph: graph() })
        }
        if (seg[5] === 'script-videos') {
          const dur = (b.durations && typeof b.durations === 'object' ? b.durations : {}) as Record<string, number>
          return json(res, { ...materializeVideoCards(node, strs(b.rowIds), b.params, dur), graph: graph() })
        }
        const path = safeRef(b.path, me)
        if (!path) return json(res, { error: '图片路径不对' }, 400)
        const id = attachAssetImage(node, String(b.assetId ?? ''), path)
        return json(res, { nodeId: id, node: nodes.get(node.id), graph: graph() })
      } catch (err) {
        return json(res, { error: err instanceof Error ? err.message : String(err) }, 400)
      }
    }

    /**
     * POST /api/films/:id/nodes/:nodeId/run —— 跑一个节点。花钱。
     * POST /api/films/:id/run —— 按拓扑序跑整张图。更花钱。
     *
     * 两个都是 202 + 后台跑：一次生成 45 秒起，挂在请求上等于必然超时。
     * 状态写在 `node.data.run` 里，画布本来就在轮询节点。
     * 正在跑的时候再点一次返回 409 而不是排队 —— 排队等于确认要花第二笔钱。
     */
    if (method === 'POST' && seg[1] === 'films' && seg[3] === 'batch-quote' && seg.length === 4) {
      const film = myFilm(seg[2])
      if (!film) return json(res, { error: '影片不存在' }, 404)
      const b = await readJson<{ nodeIds?: unknown }>(req)
      if (!Array.isArray(b.nodeIds) || !b.nodeIds.length || b.nodeIds.length > 64 || b.nodeIds.some((id) => typeof id !== 'string')) return json(res, { error: '需要1至64个节点ID' }, 400)
      const targets = [...new Set(b.nodeIds as string[])].map((id) => nodes.get(id))
      if (targets.some((n) => !n || n.filmId !== film.id)) return json(res, { error: '节点不存在' }, 404)
      const quotes = await Promise.all(targets.map(async (n) => ({ id: n!.id, points: await quoteNode(n!).catch(() => null) })))
      return json(res, { quotes, total: quotes.every((q) => q.points !== null) ? quotes.reduce((sum, q) => sum + q.points!, 0) : null })
    }

    /**
     * POST /api/films/<id>/generation-preflight —— 视频生成预检（2026-10-12，validate_generation_plan）。
     * 拿「打算这样建一张视频卡」去对当前画布、真实参考素材和模型约束：**不建卡、不下单、不花钱**。
     * 规则全是写卡 / 跑卡那条路上的同一份（domain/generation-preflight.ts 文件头列了是哪几份），只回事实和原因。
     * body：{ model, modeType?（auto / text2video / …）, prompt, params?, referenceImageNodes?, referenceVideoNodes?, referenceAudioNodes? }，参考给卡 id。
     */
    if (method === 'POST' && seg[1] === 'films' && seg[3] === 'generation-preflight' && seg.length === 4) {
      const film = myFilm(seg[2])
      if (!film) return json(res, { error: '影片不存在' }, 404)
      const b = await readJson<Record<string, unknown>>(req)
      const model = typeof b.model === 'string' ? b.model.trim() : ''
      if (!model) return json(res, { error: '要带 model' }, 400)
      if (isHidden('video', model)) return json(res, { error: `模型 ${model} 已停用，换一个` }, 400)
      const { videoPreflight } = await import('./domain/generation-preflight.ts')
      const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && !!x) : [])
      const refs: import('./domain/generation-preflight.ts').PreflightRef[] = []
      for (const [kind, ids] of [['image', list(b.referenceImageNodes)], ['video', list(b.referenceVideoNodes)], ['audio', list(b.referenceAudioNodes)]] as const) {
        for (const id of ids) {
          const n = nodes.get(id)
          if (!n || n.filmId !== film.id) return json(res, { error: `节点 ${id} 不在这部片里` }, 400)
          const ext = kind === 'image' ? /\.(png|jpe?g|webp|gif|avif)$/i : kind === 'video' ? /\.(mp4|mov|webm|m4v)$/i : /\.(mp3|wav|m4a|aac|ogg|flac)$/i
          const abs = (kind === 'video' ? videoOfNode(n)?.path : null) ?? outputFiles(n).find((p) => ext.test(p)) ?? null
          const rel = abs ? relative(config.dataDir, abs) : null
          const dim = rel ? await mediaDims(rel).catch(() => null) : null
          refs.push({ nodeId: n.id, name: n.name || n.id.slice(0, 8), kind, path: rel, width: dim?.w ?? null, height: dim?.h ?? null, durationSeconds: dim?.duration ?? null })
        }
      }
      try {
        return json(res, await videoPreflight(film, {
          model, modeType: typeof b.modeType === 'string' ? b.modeType : null, prompt: typeof b.prompt === 'string' ? b.prompt : '',
          params: b.params && typeof b.params === 'object' && !Array.isArray(b.params) ? b.params as Record<string, unknown> : {}, refs,
        }))
      } catch (err) {
        return json(res, { error: `预检没做成：${err instanceof Error ? err.message : String(err)}` }, 502)
      }
    }
    if (seg[1] === 'films' && seg[3] === 'nodes' && seg[4] &&
        (method === 'GET' && seg[5] === 'smart-cut-task' || method === 'POST' && ['analyze-media','smart-cut-preset'].includes(seg[5]||''))) {
      const film=myFilm(seg[2]),node=nodes.get(seg[4])
      if(!film||!node||node.filmId!==film.id)return json(res,{error:'节点不存在'},404)
      if(seg[5]==='smart-cut-task'){
        const {smartCutTask}=await import('./domain/smart-cut-task.ts')
        try{return json(res,smartCutTask(node))}catch(error){return json(res,{error:error instanceof Error?error.message:String(error)},400)}
      }
      const body=await readJson(req) as Record<string,unknown>,controller=new AbortController()
      if(seg[5]==='smart-cut-preset'){
        const {smartCutPreset}=await import('./domain/smart-cut-preset.ts')
        return json(res,{ops:await smartCutPreset(node,String(body.modeKey||''))})
      }
      res.once('close',()=>controller.abort())
      const {analyzeCutNode}=await import('./domain/smart-cut-analysis.ts')
      return json(res,await analyzeCutNode(node,body.speech===true,controller.signal))
    }

    if (method === 'POST' && seg[1] === 'films' && seg[3] === 'nodes' && seg[4] && seg[5] === 'run') {
      const film = myFilm(seg[2])
      if (!film) return json(res, { error: '影片不存在' }, 404)
      const node = nodes.get(seg[4])
      if (!node || node.filmId !== film.id) return json(res, { error: '节点不存在' }, 404)
      if (isNodeRunning(node.id) || isFilmRunning(film.id)) {
        return json(res, { error: '这个节点正在跑，等它跑完再点' }, 409)
      }
      /*
       * 请求体 `{ prompt, base }`，**两个键都可选** —— 一个都不带时这条路和 2026-08-21
       * 之前一字不差（`readJson` 空 body 回 `{}`），所以 CLI、用户自带的 AI、
       * 老版本前端不用改就照旧能用。
       *
       * 为什么要收这一个键：以前点生成发的是**空请求体**，用哪份提示词由服务端现读库决定。
       * 而生成条那个框存盘要等 `focusout`，点运行 ↑ 时失焦存盘和 run 两发请求**顺序不保证**，
       * 于是「屏幕上写的」和「真送去网关的」可以不是同一份 —— 这就是用户报的
       * 「改了提示词，跑出来还是旧版」。prompt 放在 body 里跟着这一发带走，
       * 卡再陈旧也跑不出「显示 ≠ 下单」。
       *
       * **只收 `prompt` 一个键，不收 params 子集。** 不是偷懒 —— `server.ts` 那道
       * `safeRef` 路径闸（防 `../../.env` 被当附件送去网关）的注释写着「这里是唯一入口」，
       * 而 `upload` / `audio` 两种节点的 params 里就有 `path`。一旦让这条路能写任意 params，
       * 那句话当场不成立，且 `skip()` 拦不住一笔**已经落库**的路径。
       */
      const body = await readJson<{ prompt?: unknown; base?: unknown }>(req).catch(() => null)
      if (!body) return json(res, { error: '请求体不是合法 JSON' }, 400)
      let saved = false
      if (typeof body.prompt === 'string') {
        const p = body.prompt
        const cur = node.params.prompt == null ? '' : String(node.params.prompt)
        /*
         * `base` 是**这个框最后一次被 innerHTML 画出来时**库里那份的快照
         * （`canvas.ts` 的 `setGbarHTML`），不是点击那一刻的本地值。
         * 取本地值是无效的：`sendOps` 和 `loadOnce` 都是**整份替换** `data.graph`，
         * 而要防的现场恰恰是「外部改了 prompt、本地数据已经跟着新了、只有 DOM 停在旧的」——
         * 那一刻本地值 == 库里的值，条件一次都不会成立。
         *
         * 拒绝条件 `cur !== base && cur !== p`：库里那份既不是我画的那份、
         * 也不是你要写的这份 —— 说明中间有第三方改过（莎莎的 apply_ops、
         * 用户自己的 AI 走 HTTP、另一个标签页），你屏幕上是旧的。
         * 这是单个 prompt 粒度的乐观锁：一个 prompt 一个 base。
         *
         * 不带 `base` 的调用方（CLI、用户的 AI）折成 `cur`，永远不触发 —— 它们没有
         * 「屏幕上那份」这个概念，也就不存在陈旧 DOM 这个失效模式。
         */
        const base = typeof body.base === 'string' ? body.base : cur
        if (cur !== base && cur !== p) {
          return json(res, {
            error: '这张卡的提示词在别处被改过（莎莎、你自己的 AI，或者另一个标签页），' +
              '你屏幕上那份是旧的。先刷新画布看看新的是什么，再决定要不要跑 —— ' +
              '现在跑就是拿旧提示词花一次钱。',
            conflict: true,
            current: cur,
          }, 409)
        }
        if (cur !== p) {
          /*
           * 走 `applyOps` 而不是直接 `nodes.update`：params 要合并不能覆盖，
           * 还要过 `validateParams`，这两件都在 applyOps 里。
           *
           * **undo 是故意丢掉的。** `applyOps` 压进 undo 栈的 `before.params` 是
           * 旧的**整份 params**，留着它，⌘Z 会把提示词退回旧版 —— 而钱已经按新版花掉了，
           * 产物也是新版的。那时候卡上写着 A、产物是 B，比现在这个 bug 还难查。
           * （`playbooks.ts:1074` 有一段专门讲「undo 当场扔掉是个 bug」的**相反**案例，
           * 那处是纯建节点、没花钱，退得回去；这处退不回去，所以两处结论相反是对的。）
           */
          applyOps(film.id, [{ op: 'updateNode', id: node.id, patch: { params: { prompt: p } } }])
          saved = true
        }
      }
      /*
       * `canSpend` 从这条路的**最前面**移到了这里 —— 落库之后、下单之前。
       *
       * 顺序反过来的话，余额不够时提示词就存不进去，用户充完值回来发现自己刚写的又没了。
       * 同形先例是 playbook 那条路：它也是先建节点再 `canSpend`，402 里明写
       * 「节点已经建好了，钱一分没花」。所以这里 402 也要带上 `saved`，
       * 让调用方分得清「存了但没跑」和「什么都没发生」。
       *
       * `isNodeRunning` / `isFilmRunning` 那两道**没有**下移：它们是硬约束
       * （正在跑的节点不许改参数），必须挡在落库之前。
       */
      const gate = canSpend(me, await quoteNode(node).catch(() => null), ['text', 'script', 'breakdown'].includes(node.type) ? 'llm' : 'generation')
      if (!gate.ok) return json(res, { error: gate.reason, need: gate.need ?? null, saved, needTopUp: true }, 402)
      /**
       * 手上还有一条没收完的任务就不许再下单。
       *
       * `isNodeRunning` 是内存里的闸，**进程重启或者轮询超时之后它就没了** ——
       * 而那正是最危险的时刻：卡上看着停住了，用户点「重跑」，网关那边前一条其实还在跑，
       * 于是同一条片子付两次钱。这道闸看的是数据库里的实情，跨重启也在。
       * 出口是免费的「刷新画布自动去取」，不是再花 35 点。
       */
      // 2026-08-25 抽成了 `run.ts` 的 `inFlightOrder`（连那条 6 小时上限一起）：
      // 原来这一段只长在这条路上，而画布 Agent 的 `run_node` 和 `pop node run`
      // 都是直接调 `runNode` 的，从它旁边走过去 —— 现在 `runNode` 里也有同一道。
      // 这儿留着不是重复：它要的是 409 + jobId + saved 这个响应体，
      // 而 `runNode` 那道是后台跑起来之后才抛，只能落到卡上
      const inFlight = inFlightOrder(node.id)
      if (inFlight) {
        return json(res, {
          error: `这个节点上还有一条任务没收完（job ${inFlight.jobId}）。` +
            '刷新一下画布，它会自己去网关取 —— 现在重跑就是重新下单，同一条片子付两次钱',
          jobId: inFlight.jobId,
          saved,
        }, 409)
      }
      // ?tier= 是顶栏批量操作的一次性覆盖，节点参数不动。别的值一律当没传
      const t = url.searchParams.get('tier')
      const tier = t === 'draft' || t === 'final' ? (t as VideoTier) : null
      const poll = `GET /api/films/${film.id}`
      if (!firstTime(req, me.sub)) {
        return json(res, { accepted: true, replayed: true, saved, node: node.id, poll }, 202)
      }
      const task = runNode(node.id, { userId: me.sub, tier, onEvent: logEvent })
      background('node', task)
      /*
       * `?wait=1` 等到终态。回的 NodeRunResult 自带 status / message / points，
       * 这次跑成没跑成不用再去别处对。
       */
      const ms = waitMs(url)
      if (ms) {
        const done = await raceWait(task, ms).catch((err: unknown) => {
          throw new Error(`${err instanceof Error ? err.message : String(err)}（这一发的下落去 ${poll} 查）`)
        })
        /*
         * 失败的那一发把「为什么 / 钱扣没扣 / 下一步」一起带上（2026-10-08）：和 GET 片子里 nodeFails
         * 是同一个函数算的。原来这儿只有一句 message，用户的 AI 要知道该改词还是该换模型，
         * 还得再去拉整部片找这张卡 —— 画布 Agent 的工具回包一直是带着的。
         */
        if (done) {
          const failedArt = done.status === 'failed' && done.artifactId ? artifacts.get(done.artifactId) : null
          const fail = done.status !== 'failed' ? null : failedArt ? failCard(failedArt) : failCardOf(done.message)
          return json(res, { ...done, saved, ...(fail ? { fail } : {}) })
        }
      }
      return json(res, { accepted: true, saved, node: node.id, poll }, 202)
    }

    /**
     * POST /api/films/:id/nodes/:nodeId/cancel —— 停掉正在跑的那次拉片。
     *
     * **只对 breakdown 有效，而且是真取消**：不是只把前端 loading 关掉、服务端照跑、
     * 产物照落成一个没人认领的孤儿组。这条路 abort 的是 `runBreakdown` 手里那个 controller，
     * 一路传进每一发 ffmpeg 的 execFile 和中转那一发 fetch —— 子进程真被杀掉。
     *
     * 不做成通用的「取消任意节点」：图片 / 视频那两条钱已经在网关那边花了，
     * 断开连接只是我们看不见结果，不是不扣点 —— 那种「取消」是假的。
     */
    if (method === 'POST' && seg[1] === 'films' && seg[3] === 'nodes' && seg[4] && seg[5] === 'cancel') {
      const film = myFilm(seg[2])
      if (!film) return json(res, { error: '影片不存在' }, 404)
      const node = nodes.get(seg[4])
      if (!node || node.filmId !== film.id) return json(res, { error: '节点不存在' }, 404)
      if (node.type !== 'breakdown' && !(node.type === 'video-clip' && node.params.smartCut)) {
        return json(res, { error: `${NODE_SPECS[node.type].label}节点没法中途取消：钱在网关那边已经花了，断开只是我们看不见结果` }, 400)
      }
      const hit = cancelBreakdown(node.id)
      // 没在跑不算错：用户按下去的那一刻它可能刚好跑完了。回 false 让前端说实话
      return json(res, { cancelled: hit, node: node.id, note: hit ? '已经请求停止处理' : '这个节点现在没有可取消的任务' })
    }

    if (method === 'POST' && seg[1] === 'films' && seg[2] && seg[3] === 'run') {
      const film = myFilm(seg[2])
      if (!film) return json(res, { error: '影片不存在' }, 404)
      if (isFilmRunning(film.id)) return json(res, { error: '这张图正在跑，等它跑完再点' }, 409)
      // force=1 才重跑已有产物的节点。默认跳过 —— 整图重跑是几十块钱的事，得是明确要求
      const force = url.searchParams.get('force') === '1'
      // 「整张图」现在是「这一张画布」。不带 ?canvas= 就是第一张，跟别的图接口同口径。
      // 理由在 runChain 里：不限定的话会花钱跑到用户没看着的那张纸上
      const runCanvas = myCanvas(film.id, url.searchParams.get('canvas'))

      /**
       * `only` 把这一次限定在几个节点上。
       *
       * 传分组节点的 id 会自动展开成组内所有子节点 —— 用户在画布上圈出来的那个框
       * 就是他心里的「这一批」，让调用方自己去查 parentId 再列一遍纯属绕路。
       * 分组本身 runnable=false，展开完要把它自己剔掉，否则 `only` 里带着一个
       * 永远跑不了的 id，看着像漏跑了。
       *
       * 拓扑序仍然由 runChain 保证：`only` 只做过滤，不改顺序，
       * 所以圈里少了上游节点时，下游拿到的还是上一次的产物，不会拿到半成品。
       */
      const b = await readJson<{ only?: unknown }>(req).catch(() => ({ only: undefined }))
      let only: string[] | undefined
      if (Array.isArray(b.only) && b.only.length) {
        const all = nodes.list(film.id, runCanvas)
        const want = new Set(b.only.filter((x): x is string => typeof x === 'string'))
        const expanded = new Set<string>()
        for (const n of all) {
          if (want.has(n.id) && n.type !== 'group') expanded.add(n.id)
          if (n.parentId && want.has(n.parentId)) expanded.add(n.id)
        }
        if (!expanded.size) return json(res, { error: 'only 里这些 id 在这张图上一个都没找到' }, 400)
        only = [...expanded]
      }

      /*
       * 闸从这条路的最前面挪到了这儿 —— `force` 和 `only` 定下来之前，
       * 「这一单要花多少」根本是问不出来的：整图重跑和只跑圈住的三张卡，
       * 差着一个数量级。**整图是单次开销最大的一条路**（CLAUDE.md：几十块钱的事），
       * 也就是这道闸最该起作用的地方。
       *
       * 中间隔着的几步（取影片、isFilmRunning、解析 only）一个字都不写库，
       * 所以这次挪动不存在画布那条路的「先落库再判钱」问题。
       */
      const gate = canSpend(me, await quoteChain(film.id, { force, only, canvasId: runCanvas }).catch(() => null))
      if (!gate.ok) return json(res, { error: gate.reason, need: gate.need ?? null, needTopUp: true }, 402)

      const poll = `GET /api/films/${film.id}`
      if (!firstTime(req, me.sub)) return json(res, { accepted: true, replayed: true, poll }, 202)
      const task = runChain(film.id, { userId: me.sub, force, only, canvasId: runCanvas, onEvent: logEvent })
      background('chain', task)
      /*
       * 整图也认 `?wait=`：整组同步执行、结果里逐个报成败。
       * 回的 ChainResult 里 `ran[]` 每条带 status / message。
       *
       * 但整张图动辄几分钟，`wait=1` 那 180 秒多半不够 —— 超时回 202 是常态，不是错。
       * 所以这里**不建议默认带 wait**，手册里也是这么写的：整图用轮询，单节点用 wait。
       */
      const ms = waitMs(url)
      if (ms) {
        const done = await raceWait(task, ms).catch((err: unknown) => {
          throw new Error(`${err instanceof Error ? err.message : String(err)}（跑到哪儿了去 ${poll} 查）`)
        })
        if (done) return json(res, { ...done, force, only: only ?? null })
      }
      return json(res, { accepted: true, force, only: only ?? null, poll }, 202)
    }

    /**
     * POST /api/films/:id/assemble —— 拼成一条。**一个点数不花。**
     *
     * body 里给 `nodeIds` 就按数组顺序拼那几张卡；不给（或空 body）才走分镜表。
     * 2026-08-26 补的这条（按节点拼）——
     * **画布上做出来的片子没有分镜表**，只有分镜那条路的话这些片子在这儿也拼不了，
     * 而画布 Agent 和 CLI 两头当天都补上了。理由写在 `domain/agent.ts` 那件工具的注释里。
     */
    if (method === 'POST' && seg[1] === 'films' && seg[3] === 'assemble') {
      const film = myFilm(seg[2])
      if (!film) return json(res, { error: '影片不存在' }, 404)
      const tier = (url.searchParams.get('tier') ?? 'draft') as VideoTier
      const b = await readJson<Record<string, unknown>>(req).catch(() => ({}) as Record<string, unknown>)
      const raw: unknown[] = Array.isArray(b.nodeIds) ? b.nodeIds : []
      if (!raw.length) return json(res, await assembleFilm(film.id, tier))
      const ids: string[] = []
      const clips: { label: string; file: string | null }[] = []
      for (const x of raw) {
        const id = typeof x === 'string' ? x : ''
        // 归属照 edit 那条路判：不判的话，拿别人的 nodeId 就能让我们去读他的视频文件
        const n = id ? nodes.get(id) : null
        if (!n || n.filmId !== film.id) return json(res, { error: `节点 ${id || '（没给）'} 不在这部片里` }, 400)
        ids.push(n.id)
        // 手里没视频的落成 null，交给 assembleFilm 收进 missing —— 一张没跑完不该让整次白跑
        clips.push({ label: n.name || n.id.slice(0, 8), file: videoOfNode(n)?.path ?? null })
      }
      /* card：在画布上合（10-10 起和画布 Agent 的 assemble_film 同一份，domain/assemble-card.ts）——
         默认智能剪辑卡 + 下游成片视频卡；card:"quick" 是原来那张硬切成片卡。不带 card 照旧只拼影片级文件 */
      if (b.card === true || b.card === 'smart' || b.card === 'quick') {
        const { assembleOnCanvas, AssembleRefused } = await import('./domain/assemble-card.ts')
        try {
          const r = await assembleOnCanvas({ filmId: film.id, canvasId: nodes.get(ids[0]!)!.canvasId, ids, name: typeof b.name === 'string' ? b.name : null, quick: b.card === 'quick', userId: me!.sub })
          return json(res, { mode: r.mode, clipNodeId: r.cardId, filmNodeId: r.filmCardId, filmName: r.filmCardName ?? r.cardName, reused: r.reused, status: r.status, message: r.message, missing: r.missing, notes: r.notes, path: r.file })
        } catch (err) {
          return json(res, { error: err instanceof Error ? err.message : String(err) }, err instanceof AssembleRefused ? 400 : 500)
        }
      }
      const key = createHash('sha1').update(ids.join('\n')).digest('hex').slice(0, 12)
      return json(res, await assembleFilm(film.id, tier, { clips, suffix: '选段', key }))
    }

    /**
     * POST /api/films/:id/edit/:op —— 剪辑四件事：crop / subtitle / transition / frames。
     *
     * **同步等结果**，跟上面那条 assemble 一个形状：本机 ffmpeg，一个点数不花，
     * 没有「下单」这回事，也就没有「重试会不会重复扣费」那道闸要守。
     * 不做成异步 + 轮询是因为回的东西就是答案本身（新节点的 id）——
     * 让调用方拿一个 202 再去别处捞，反而多一步。
     *
     * 慢的是重编码那一段（`pipeline/edit.ts` 里为什么不 `-c copy` 讲了）。
     * 一段十几秒的镜头是秒级，整条成片可能要一分钟以上 —— 和 assemble 同一个量级，
     * 那条路走了这么久没出过事，这条照它。
     *
     * 参数怎么夹、越界怎么办，全在领域层判（`domain/edit.ts` → `pipeline/edit.ts`），
     * 这儿只做三件事：认人、把 body 里的东西拧成正确的类型、把 notes 原样带回去。
     * **notes 不能吞** —— 用户说「裁到 99999 像素宽」，我们默默夹到 720 还回一句「好了」，
     * 那他下次就是拿着一个跟他想的不一样的东西继续往下做。
     */
    if (seg[1] === 'films' && seg[3] === 'video-enhance') {
      const film=myFilm(seg[2]);if(!film)return json(res,{error:'影片不存在'},404)
      try {
        if(method==='GET'&&!seg[4])return json(res,{config:await enhanceConfig().catch(()=>null),jobs:listVideoEnhance(me!.sub,film.id)})
        if(seg[4]&&!listVideoEnhance(me!.sub,film.id).some(j=>j.id===seg[4]))return json(res,{error:'高清任务不存在'},404)
        if(method==='GET'&&seg[4])return json(res,{job:await refreshEnhance(me!.sub,seg[4])})
        if(method==='POST'){
          const b=await readJson<Record<string,unknown>>(req,8192)
          if(!seg[4]){const n=nodes.get(String(b.sourceNodeId??''));if(!n||n.filmId!==film.id)return json(res,{error:'源节点不在这部片里'},404);return json(res,{job:await createEnhanceDraft(me!.sub,n.id,String(b.requestId??''))},201)}
          if(seg[5]==='quote'){if(!b.parameters||typeof b.parameters!=='object'||Array.isArray(b.parameters))throw Error('参数必须为对象');return json(res,{job:await quoteEnhance(me!.sub,seg[4],b.parameters as Record<string,unknown>)})}
          if(seg[5]==='confirm'){const job=await confirmEnhance(me!.sub,seg[4],String(b.quoteId??''),points=>{const g=canSpend(me,points);if(!g.ok)throw Error(g.reason)});background('video-enhance',refreshEnhance(me!.sub,seg[4]));return json(res,{job},202)}
        }
        return json(res,{error:'无效高清操作'},400)
      }catch(e){return json(res,{error:e instanceof Error?e.message:'高清处理失败'},400)}
    }
    if (seg[1] === 'films' && seg[3] === 'video-depth') {
      const film = myFilm(seg[2])
      if (!film) return json(res, { error: '影片不存在' }, 404)
      if (method === 'GET') return json(res, { available: browserDepthAvailable(), execution: 'browser', jobs: listVideoDepthJobs(me!.sub, film.id) })
      if (seg[4] && !listVideoDepthJobs(me!.sub, film.id).some(j => j.id === seg[4])) return json(res, { error:'深度任务不存在' }, 404)
      try {
        if (method === 'DELETE' && seg[4]) return json(res, { job: cancelVideoDepth(me!.sub, seg[4]) })
        if (method === 'POST') {
          if(seg[4] && seg[5]==='result') return json(res,{job:await saveLocalVideoDepth(me!.sub,seg[4],String(req.headers['x-depth-client']??''),String(req.headers['x-request-id']??''),String(req.headers['x-source-sha256']??''),req)})
          const b = await readJson<Record<string, unknown>>(req,4096)
          if(seg[4] && seg[5]==='progress') return json(res,{job:updateLocalVideoDepth(me!.sub,seg[4],String(b.clientId??''),String(b.requestId??''),b.progress,b.stage,b.error)})
          if (seg[4]) {
            if(!browserDepthAvailable()) throw Error('浏览器深度模型尚未安装')
            const started = await confirmVideoDepth(me!.sub, seg[4], b.resolution, b.fps ?? 30, String(b.requestId ?? ''),String(b.clientId??''))
            background('video-depth', started.done)
            return json(res, { job: publicDepthJob(started.job) }, 202)
          }
          const node = typeof b.sourceNodeId === 'string' ? nodes.get(b.sourceNodeId) : null
          if (!node || node.filmId !== film.id) return json(res, { error:'源节点不在这部片里' }, 404)
          return json(res, { job: publicDepthJob(await createVideoDepthDraft(me!.sub, node.id, String(b.requestId ?? ''))) }, 201)
        }
      } catch (e) { return json(res, { error: e instanceof Error ? e.message : '深度提取失败' }, 400) }
    }
    if (seg[1] === 'films' && seg[3] === 'image-depth') {
      const film = myFilm(seg[2])
      if (!film) return json(res, { error: '影片不存在' }, 404)
      if (method === 'GET') return json(res, { available: browserDepthAvailable(), execution: 'browser', jobs: listImageDepthJobs(me!.sub, film.id) })
      if (seg[4] && !listImageDepthJobs(me!.sub, film.id).some(j => j.id === seg[4])) return json(res, { error: '深度图任务不存在' }, 404)
      try {
        if (method === 'DELETE' && seg[4]) return json(res, { job: cancelImageDepth(me!.sub, seg[4]) })
        if (method === 'POST') {
          if (seg[4] && seg[5] === 'result') return json(res, { job: await saveLocalImageDepth(me!.sub, seg[4], String(req.headers['x-depth-client'] ?? ''), String(req.headers['x-request-id'] ?? ''), String(req.headers['x-source-sha256'] ?? ''), req) })
          const b = await readJson<Record<string, unknown>>(req, 4096)
          if (seg[4] && seg[5] === 'progress') return json(res, { job: updateLocalImageDepth(me!.sub, seg[4], String(b.clientId ?? ''), String(b.requestId ?? ''), b.progress, b.stage, b.error) })
          if (seg[4]) return json(res, { job: publicImageDepthJob(await confirmImageDepth(me!.sub, seg[4], String(b.requestId ?? ''), String(b.clientId ?? ''), b.resolution)) }, 202)
          const node = typeof b.sourceNodeId === 'string' ? nodes.get(b.sourceNodeId) : null
          if (!node || node.filmId !== film.id) return json(res, { error: '源节点不在这部片里' }, 404)
          return json(res, { job: publicImageDepthJob(await createImageDepthDraft(me!.sub, node.id, String(b.requestId ?? ''))) }, 201)
        }
      } catch (e) { return json(res, { error: e instanceof Error ? e.message : '深度图生成失败' }, 400) }
    }
    if (seg[1] === 'films' && seg[3] === 'audio-separation') {
      const film = myFilm(seg[2])
      if (!film) return json(res, { error: '影片不存在' }, 404)
      if (method === 'GET') return json(res, { available: audioSeparationAvailable(), jobs: listAudioSeparationJobs(me!.sub, film.id) })
      if (method === 'DELETE') {
        const job = listAudioSeparationJobs(me!.sub, film.id).find(j => j.id === seg[4])
        if (!job) return json(res, { error: '任务不存在' }, 404)
        cancelAudioSeparationJob(me!.sub, job.id)
        return json(res, { cancelled: true })
      }
      if (method === 'POST') {
        const b = await readJson<Record<string,unknown>>(req)
        const node = typeof b.nodeId === 'string' ? nodes.get(b.nodeId) : null
        if (!node || node.filmId !== film.id) return json(res, {error:'源节点不在这部片里'},404)
        if (b.pick !== 'vocals' && b.pick !== 'background') return json(res,{error:'请选择人声或背景音'},400)
        const target=b.timeline as {nodeId?:unknown;clipId?:unknown}|undefined
        if(target!==undefined&&(!target||typeof target.nodeId!=='string'||typeof target.clipId!=='string'))return json(res,{error:'剪辑任务缺少有效片段身份'},400)
        try {
          const started = await startAudioSeparation(me!.sub,node.id,b.pick,typeof b.requestId==='string'?b.requestId:'',target as {nodeId:string;clipId:string}|undefined)
          background('audio-separation',started.done)
          return json(res,{job:listAudioSeparationJobs(me!.sub,film.id).find(j=>j.id===started.job.id)},202)
        } catch(error) { return json(res,{error:error instanceof Error?error.message:'音源分离失败'},400) }
      }
    }
    if (seg[1] === 'films' && seg[3] === 'edit' && seg[4]==='audio-history') {
      const film=myFilm(seg[2]);if(!film)return json(res,{error:'影片不存在'},404)
      if(method==='GET')return json(res,{items:nodes.list(film.id).filter(n=>n.type==='audio'&&n.params.path).map(n=>({id:n.id,name:n.name,path:n.params.path,seconds:n.data.seconds,canvasId:n.canvasId}))})
      if(method==='POST'){
        const b=await readJson<any>(req),target=nodes.get(String(b.nodeId)),source=nodes.get(String(b.sourceId))
        if(!target||!source||target.filmId!==film.id||source.filmId!==film.id||target.type!=='audio'||source.type!=='audio')return json(res,{error:'音频不存在'},404)
        if(target.params.path!==b.expectedPath)return json(res,{error:'音频已更换，请重新打开'},409)
        const histPath=audioSource(source.id).path;await localize(histPath) // 本机只做临时中转
        const info=await probe(histPath);if(!info.hasAudio||info.width)return json(res,{error:'历史音频不可用'},400)
        nodes.update(target.id,{params:{...target.params,path:source.params.path},data:{...target.data,seconds:info.duration}});return json(res,{ok:true})
      }
    }
    if (method === 'POST' && seg[1] === 'films' && seg[3] === 'edit' && seg[4]==='audio-plan') {
      const film=myFilm(seg[2]);if(!film)return json(res,{error:'影片不存在'},404)
      try{
        const b=await readJson<any>(req),node=nodes.get(String(b.nodeId??'')),description=String(b.description??'').trim()
        if(!node||node.filmId!==film.id)return json(res,{error:'源节点不在这部片里'},404)
        if(!description||description.length>2000)throw Error('请输入2000字以内的切分要求')
        const {path:audioPath}=audioSource(node.id);await localize(audioPath) // 本机只做临时中转
        const info=await probe(audioPath)
        const r=await respond({model:'gpt-5.6-sol',groupName:'高可用',instructions:'将用户音频剪辑要求转为JSON，不调用工具，不编造听到的内容。只输出{"groups":[[[起点秒,终点秒]]]}。每个外层组输出一条音频，同组多段拼接。删除区间意味着保留其余部分并拼接。按时间点切开意味着输出相邻区间。最多32条，每条最多32段。所有时间必须在给定时长内。若要求依赖未提供的音频内容或无法确定，输出{"error":"清晰具体的原因"}。',text:JSON.stringify({duration:info.duration,description}),maxOutputTokens:2500,signal:AbortSignal.timeout(120000)})
        llmSpend.add({sub:me!.sub,kind:'audio_edit_plan',filmId:film.id,ref:node.id,model:r.pricing.model,inputTokens:r.usage.inputTokens,outputTokens:r.usage.outputTokens,cachedTokens:r.usage.cachedTokens,cacheWriteTokens:r.usage.cacheWriteTokens,yuan:r.yuan,points:r.points,latencyMs:r.timing.latencyMs,attempts:r.timing.attempts,routeGroup:r.timing.routeGroup})
        const planned=JSON.parse(r.text.replace(/^\s*\x60{3}(?:json)?\s*|\s*\x60{3}\s*$/g,''))
        if(planned.error)throw Error(String(planned.error))
        const spec={op:'custom' as const,groups:planned.groups};validateAudioEdit(spec,info.duration);return json(res,{spec})
      }catch(error){return json(res,{error:error instanceof Error?error.message:'切分要求解析失败'},400)}
    }
    if (method === 'POST' && seg[1] === 'films' && seg[3] === 'edit' && seg[4]==='audio-replace') {
      const film=myFilm(seg[2]),node=nodes.get(String(req.headers['x-node-id']??''))
      if(!film||!node||node.filmId!==film.id)return json(res,{error:'源节点不在这部片里'},404)
      try{return json(res,await replaceAudioNode(node.id,decodeURIComponent(String(req.headers['x-source-path']??'')),req))}catch(error){return json(res,{error:error instanceof Error?error.message:'音频替换失败'},400)}
    }
    if (method === 'POST' && seg[1] === 'films' && seg[3] === 'edit' && ['audio','audio-local'].includes(seg[4]??'')) {
      const film=myFilm(seg[2]);if(!film)return json(res,{error:'影片不存在'},404)
      try{
        const local=seg[4]==='audio-local'
        const b=local?JSON.parse(String(req.headers['x-audio-edit']??'')):await readJson<any>(req)
        const node=nodes.get(String(b.nodeId??''));if(!node||node.filmId!==film.id)return json(res,{error:'源节点不在这部片里'},404)
        return json(res,await editAudioNode(node.id,me!.sub,b.spec,b.requestId,local?{hash:b.hash,sizes:b.sizes,body:req}:undefined))
      }catch(error){return json(res,{error:error instanceof Error?error.message:'音频编辑失败',...(error instanceof ToolPreflightError?{notExecuted:true,correctable:true}:{})},400)}
    }
    if (method === 'POST' && seg[1] === 'films' && seg[3] === 'edit' && seg[4] === 'separate-av-local') {
      const film=myFilm(seg[2]),node=nodes.get(String(req.headers['x-node-id']??''))
      if(!film||!node||node.filmId!==film.id)return json(res,{error:'源节点不在这部片里'},404)
      try{return json(res,await landBrowserSeparation(node.id,me!.sub,String(req.headers['x-request-id']??''),String(req.headers['x-source-sha256']??''),Number(req.headers['x-audio-bytes']),req))}
      catch(error){return json(res,{error:error instanceof Error?error.message:'本地分离结果保存失败'},400)}
    }
    if (method === 'POST' && seg[1] === 'films' && seg[3] === 'edit' && seg[4]) {
      const film = myFilm(seg[2])
      if (!film) return json(res, { error: '影片不存在' }, 404)
      // 先解码再判：不解的话，写错的那句提示里是一串 %e6%99%ba，用户认不出自己打的是什么
      const op = decodeURIComponent(seg[4])
      const b = await readJson<Record<string, unknown>>(req).catch(() => ({}) as Record<string, unknown>)
      // 节点必须属于这部片。不判的话，拿别人的 nodeId 就能让我们去读他的视频文件
      const nodeIn = (raw: unknown): string => {
        const id = typeof raw === 'string' ? raw : ''
        const n = id ? nodes.get(id) : null
        if (!n || n.filmId !== film.id) throw new Error(`节点 ${id || '（没给）'} 不在这部片里`)
        return n.id
      }
      const n = (raw: unknown): number | undefined => (typeof raw === 'number' && Number.isFinite(raw) ? raw : undefined)
      try {
        let r
        if (op === 'separate-av') {
          r = await editSeparateAV(nodeIn(b.nodeId), me!.sub)
        } else if (op === 'crop') {
          r = await editCrop({
            nodeId: nodeIn(b.nodeId),
            x: n(b.x), y: n(b.y), w: n(b.w), h: n(b.h), from: n(b.from), to: n(b.to),
          }, me!.sub)
        } else if (op === 'subtitle') {
          const raw: unknown[] = Array.isArray(b.cues) ? b.cues : []
          const cues: Cue[] = raw.map((c, i) => {
            const o = (c ?? {}) as Record<string, unknown>
            const start = n(o.start), end = n(o.end)
            const text = typeof o.text === 'string' ? o.text : ''
            if (start === undefined || end === undefined || !text.trim()) {
              throw new Error(`第 ${i + 1} 条字幕不完整：start / end 要是秒数，text 不能空`)
            }
            return { start, end, text }
          })
          if (!cues.length) return json(res, { error: 'cues 里一条字幕都没有' }, 400)
          r = await editSubtitle({
            nodeId: nodeIn(b.nodeId),
            cues,
            style: { fontSize: n(b.fontSize), marginBottom: n(b.marginBottom), outline: n(b.outline) },
          }, me!.sub)
        } else if (op === 'desub') {
          /*
           * 框给了就是框选擦除（0 点），不给就是智能擦除（先问视觉模型，那一发要钱）。
           * 框一律要四个数都齐 —— 缺一个的框在 delogo 那儿会被夹成一个意料之外的方块，
           * 而「擦错地方」这件事用户要到看成片才发现，不能靠默认值兜。
           */
          const raw: unknown[] = Array.isArray(b.boxes) ? b.boxes : []
          const boxes = raw.map((c, i) => {
            const o = (c ?? {}) as Record<string, unknown>
            const x = n(o.x), y = n(o.y), w = n(o.w), h = n(o.h)
            if (x === undefined || y === undefined || w === undefined || h === undefined) {
              throw new Error(`第 ${i + 1} 个擦除框不完整：x / y / w / h 四个都要是源片像素`)
            }
            return { x, y, w, h }
          })
          r = await editDesub({ nodeId: nodeIn(b.nodeId), boxes: boxes.length ? boxes : null, target: eraseTarget(b.target) }, me!.sub)
        } else if (op === 'transition') {
          const ids = Array.isArray(b.nodeIds) ? b.nodeIds.map(nodeIn) : []
          if (ids.length < 2) return json(res, { error: 'nodeIds 至少要两个。一段片子没有接缝' }, 400)
          const t = typeof b.transition === 'string' ? b.transition : undefined
          if (t && !EDIT_TRANSITIONS.includes(t as Transition)) {
            return json(res, { error: `转场只认这些：${EDIT_TRANSITIONS.join(' / ')}` }, 400)
          }
          r = await editTransition({ nodeIds: ids, duration: n(b.duration), transition: t as Transition | undefined }, me!.sub)
        } else if (op === 'frames') {
          /*
           * `at` 收两种写法：`["first","last"]` 和秒数。混着给也行 ——
           * 「首帧、末帧、再来第 3.5 秒那一帧」是一次很自然的要求。
           * 一个都不给 = 首尾两帧，那是这件事最常见的用法（接镜）。
           */
          const raw: unknown[] = Array.isArray(b.at) ? b.at : []
          const at = raw.map((x, i) => {
            if (x === 'first' || x === 'last') return x
            const v = n(x)
            if (v === undefined) throw new Error(`at 的第 ${i + 1} 项既不是 first/last 也不是秒数`)
            return v
          }) as ('first' | 'last' | number)[]
          r = await editFrame({ nodeId: nodeIn(b.nodeId), at }, me!.sub)
        } else {
          return json(res, { error: `剪辑没有「${op}」这一件。有的是 crop / subtitle / desub / transition / frames` }, 404)
        }
        return json(res, {
          op: r.op,
          label: EDIT_LABEL[r.op],
          nodes: r.nodes,
          durationSeconds: r.durationSeconds ?? null,
          // 见上：夹过的地方一条都不吞
          notes: r.notes,
          points: 0,
          note: op === 'desub' && !(Array.isArray(b.boxes) && b.boxes.length)
            ? 'ffmpeg 擦除不扣生成点数；视觉检测已消耗 token，见 notes'
            : '本机 ffmpeg 切的，网关没碰，没扣点',
        })
      } catch (err) {
        // 领域层抛的都是给人看的话（「手里没有视频，剪不了」这种），原样回去
        if (err instanceof EraseTargetNotFound) return json(res, {error:err.message,correctable:true,editNotExecuted:true,noOutput:true,detectionPerformed:true,detectionPoints:err.detection.points},400)
        if (err instanceof EraseDetectionFailed) return json(res, {error:err.message,correctable:true,editNotExecuted:true,noOutput:true,detectionFailed:true,detectionCostMayHaveOccurred:true},400)
        return json(res, { error: err instanceof Error ? err.message : String(err) }, 400)
      }
    }

    /**
     * GET /api/films/:id/files —— Agent 工作区的**只读**口子。
     *
     * 不带参数 = 列清单（路径、字节、每份分镜表的头三行）；
     * 带 `?file_path=story_boards/x.md` = 回那一份的全文。
     *
     * **为什么补：** 分镜进度的游标 2026-08-26 起写在分镜表 md 的**文件头**。在这之前它是
     * `films.progressCursor`，三个入口都读得到；搬进文件之后，用户自带的 AI 和
     * 本机 CLI **一个字都读不到** —— 三个入口里两个看不见另一个做到哪儿了。
     *
     * **只补读，不补写。** 用户拍的板：只有 Agent 能写、界面只读。
     * 三处都能写会立刻长出「谁的版本算数」这个问题，
     * 而这份 md 里既有游标又有正文，两边各写一次就是互相覆盖。
     *
     * 参数名 `file_path` 跟画布 Agent 那件工具一致。
     */
    if (method === 'GET' && seg[1] === 'films' && seg[3] === 'files' && !seg[4]) {
      const film = myFilm(seg[2])
      if (!film) return json(res, { error: '影片不存在' }, 404)
      const want = url.searchParams.get('file_path')
      // 看分享的人只读得到剧本作品（script/，画布上剧本卡的正文）；片主 Agent 的分镜表、笔记这些不给（10-15）
      const viaShare = shareOnly(film)
      if (viaShare && want && !want.replace(/^\/+/, '').startsWith('script/')) return json(res, { error: '这份文件不在分享范围里' }, 404)
      if (want) {
        try {
          return json(res, readFilmFile(film.id, want))
        } catch (err) {
          return json(res, { error: err instanceof Error ? err.message : String(err) }, 404)
        }
      }
      return json(res, {
        files: agentFiles.list(film.id).filter((f) => !viaShare || f.path.startsWith('script/')).map((f) => ({
          file_path: f.path,
          size: f.size,
          updatedAt: f.updatedAt,
          // 分镜表的头三行白送 —— 游标就在里面。不解析格式，理由见 domain/files.ts
          head: f.path.startsWith('story_boards/')
            ? headLines(agentFiles.read(film.id, f.path)?.content ?? '')
            : '',
        })),
        note: '正文用 ?file_path=<路径> 取。这个工作区只有画布 Agent 能写，这儿是只读的。',
      })
    }

    /**
     * 剧本创作那一族。
     *
     * GET  /api/screenplay/presets                    剧本设定器的全部选项
     * POST /api/films/:id/screenplay/source           故事改编的原稿：{name, data(base64)} → 抽正文落成 uploads/<id>.txt
     * GET  /api/films/:id/screenplay/:nodeId          一张剧本节点：work_key、目录、草稿对照
     * PUT  /api/films/:id/screenplay/:nodeId/file     编辑器里手改存盘。只写正本，不写草稿区
     * POST /api/films/:id/screenplay/:nodeId/review   修改审阅：接受 = 把合好的正文写回正本、删草稿；撤回 = 只删草稿
     * GET  /api/films/:id/screenplay/:nodeId/zip      浮条「下载」：整部作品的 md 打一个包
     *
     * 写口子只开给剧本自己的目录（script/<work_key>/），别的工作区文件照旧只有画布 Agent 能写。
     */
    if (method === 'GET' && seg[1] === 'screenplay' && seg[2] === 'presets') {
      return json(res, SCREENPLAY_PRESETS)
    }

    /**
     * 导演分镜的导演角色。
     *
     * GET    /api/director/roles              官方七位 + 我自己的，转轮就画这一串
     * GET    /api/director/roles/:id          一位 + 风格规则全文（自定义角色弹窗「编辑」时读）
     * POST   /api/director/roles              自定义角色：{name, avatar?, description?, rules}
     * PUT    /api/director/roles/:id          改自己的那位
     * DELETE /api/director/roles/:id          删自己的那位
     *
     * 不花钱。官方那七位只读。
     */
    if (seg[1] === 'director' && seg[2] === 'roles') {
      if (method === 'GET' && !seg[3]) return json(res, { roles: directorRoles.list(me.sub), presetAvatars: DIRECTOR_PRESET_AVATARS })
      if (method === 'GET' && seg[3] && !seg[4]) {
        const r = directorRoles.get(me.sub, seg[3])
        return r ? json(res, r) : json(res, { error: '没有这位导演角色' }, 404)
      }
      if ((method === 'POST' && !seg[3]) || (method === 'PUT' && seg[3] && !seg[4])) {
        const b = await readJson<{ name?: unknown; avatar?: unknown; description?: unknown; rules?: unknown }>(req, ROLE_RULES_MAX * 4)
        const name = typeof b.name === 'string' ? b.name.trim() : ''
        const rules = typeof b.rules === 'string' ? b.rules.trim() : ''
        // 两句校验，字和弹窗里的一致
        if (!name) return json(res, { error: '给这位导演起个名字' }, 400)
        if (name.length > ROLE_NAME_MAX) return json(res, { error: `角色名称不能超过 ${ROLE_NAME_MAX} 个字` }, 400)
        if (!rules) return json(res, { error: '风格规则还是空的' }, 400)
        if (rules.length > ROLE_RULES_MAX) return json(res, { error: '风格规则太长了' }, 413)
        const avatar = typeof b.avatar === 'string' && /^(https:\/\/|\/)/.test(b.avatar) ? b.avatar.slice(0, 500) : null
        const description = typeof b.description === 'string' ? b.description.trim().slice(0, ROLE_DESC_MAX) : ''
        if (method === 'POST') return json(res, directorRoles.create(me.sub, { name, avatar, description, rules }))
        const r = directorRoles.update(me.sub, seg[3]!, { name, avatar, description, rules })
        return r ? json(res, r) : json(res, { error: '只能改自己建的导演角色' }, 404)
      }
      if (method === 'DELETE' && seg[3] && !seg[4]) {
        return directorRoles.remove(me.sub, seg[3]) ? json(res, { ok: true }) : json(res, { error: '只能删自己建的导演角色' }, 404)
      }
    }
    /**
     * GET /api/agent-skill?name=popxtv/video-production[&path=specs/storyboard.md]
     *
     * 画布 Agent（莎莎）做片时按需装的那份内置编排，原样发给另外两个入口（用户自己的 AI、本机 CLI）。
     * 三入口口径要一致（CLAUDE.md），而做片方法 09-29 起不在系统提示里、在这份编排里 ——
     * 不开这个口，那两边就只能照 skill.md 里一段摘要猜。只读、不花钱；不带 path 是入口 + 子文件清单。
     * 编排里「落工作区文件」那几步对它们是只读的，skill.md 那段说了规划写在它们自己的工程里。
     */
    if (method === 'GET' && path === '/api/agent-skill') {
      const name = url.searchParams.get('name') ?? ''
      const rel = url.searchParams.get('path')
      /*
       * `rules.md` 不是目录里的文件，是现抽的：编排点到的「规矩 N」原文（agent.ts 的 orchestrationRulesMarkdown）。
       * 画布 Agent 不需要它（规矩本来就在她的系统提示里），所以只在这条 HTTP 口子上有、`skill_file` 读不到。
       */
      const entry = loadOmniSkill(name)
      if (rel === 'rules.md' && !('error' in entry)) {
        const all = [entry.content, ...entry.files.map((f) => {
          const r = readOmniSkillFile(name, f)
          return 'error' in r ? '' : r.content
        })].join('\n')
        const referenced = [...all.matchAll(/规矩 ?(\d+)/g)].map((m) => Number(m[1]))
        return json(res, { skill_name: entry.name, relative_path: 'rules.md', content: orchestrationRulesMarkdown(referenced) })
      }
      const r = rel ? readOmniSkillFile(name, rel) : entry
      if ('error' in r) return json(res, r, 404)
      return json(res, 'files' in r ? { ...r, files: [...r.files, 'rules.md'] } : r)
    }
    if (seg[1] === 'films' && seg[3] === 'screenplay') {
      const film = myFilm(seg[2])
      if (!film) return json(res, { error: '影片不存在' }, 404)
      if (method === 'POST' && seg[4] === 'source' && !seg[5]) {
        /* zip 走两趟（10-11）：不带 pick 只回包里的文档清单（不落任何东西），前端让用户勾；
           带 pick 再传一次同一个包，把勾上的拼成一份原稿。不在服务端暂存包 —— 两趟之间用户可能直接关掉，暂存了就得管清理 */
        const b = await readJson<{ name?: unknown; data?: unknown; pick?: unknown }>(req, Math.ceil(MANUSCRIPT_MAX_BYTES * 1.4))
        const name = typeof b.name === 'string' ? b.name.slice(0, 120) : ''
        const buf = typeof b.data === 'string' ? Buffer.from(b.data, 'base64') : Buffer.alloc(0)
        if (!name || !buf.length) return json(res, { error: '没收到文件' }, 400)
        if (buf.length > MANUSCRIPT_MAX_BYTES) return json(res, { error: '文件不能超过 20MB' }, 413)
        let text: string
        let shown = name
        try {
          if (isZipName(name)) {
            if (!Array.isArray(b.pick)) return json(res, { name, entries: listManuscriptZip(buf) })
            const m = mergeManuscriptZip(buf, b.pick.filter((x): x is string => typeof x === 'string'))
            text = m.text
            shown = m.files.length === 1 ? m.files[0].slice(m.files[0].lastIndexOf('/') + 1) : name + '（' + m.files.length + ' 份合并）'
          } else text = extractManuscript(name, buf)
        } catch (err) { return json(res, { error: err instanceof Error ? err.message : String(err) }, 400) }
        const id = randomUUID().replace(/-/g, '').slice(0, 6)
        const path = `uploads/${id}.txt`
        agentFiles.write(film.id, path, text)
        return json(res, { path, name: shown, chars: text.length })
      }
      const node = seg[4] ? nodes.get(decodeURIComponent(seg[4])) : null
      if (!node || node.filmId !== film.id || node.type !== 'screenplay') return json(res, { error: '剧本节点不存在' }, 404)
      const sc = (node.data.script_content ?? {}) as { work_key?: string }
      const workKey = typeof sc.work_key === 'string' ? sc.work_key : ''
      const sessionId = typeof node.data.sessionId === 'string' ? node.data.sessionId : null
      if (method === 'GET' && !seg[5]) {
        const sp = sessionId ? screenplaySessions.get(sessionId) : null
        // 关联对话还在不在、这部作品是原创还是改编 —— 前端打开编辑器时找不到关联对话，就按它新开一条绑到这部作品上（2026-10-12）
        const latest = sp ?? screenplaySessions.byNode(node.id)[0] ?? null
        return json(res, {
          nodeId: node.id, canvasId: node.canvasId, workKey, sessionId, title: node.name,
          linkedAlive: Boolean(sessionId && agentSessions.get(sessionId)), mode: latest?.mode ?? 'create',
          toc: workKey ? buildScreenplayToc(film.id, workKey) : [],
          pairs: workKey ? screenplayDraftPairs(film.id, workKey) : [],
          checkpoint: sp?.state.checkpoint ?? '', running: sessionId ? agentRuns.has(sessionId) : false,
        })
      }
      if (!workKey) return json(res, { error: '这张剧本还没开写' }, 409)
      const inWork = (p: unknown): string | null => {
        const path = typeof p === 'string' ? p : ''
        return path.startsWith('script/' + workKey + '/') && !path.includes('..') && path.endsWith('.md') ? path : null
      }
      /* 卡面预览、编辑器读一份。draftContent 是草稿区那份（修改审阅要两份对着看），没有就是 null */
      if (method === 'GET' && seg[5] === 'file') {
        const path = inWork(url.searchParams.get('path'))
        if (!path) return json(res, { error: '只能读这部剧本自己的文件' }, 400)
        const f = agentFiles.read(film.id, path)
        const d = agentFiles.read(film.id, path.replace('script/' + workKey + '/', 'script/' + workKey + '_draft/'))
        return json(res, { path, content: f?.content ?? '', exists: !!f, draftContent: d ? d.content : null, updatedAt: f?.updatedAt ?? 0 })
      }
      if (method === 'PUT' && seg[5] === 'file') {
        const b = await readJson<{ path?: unknown; content?: unknown }>(req, 4 << 20)
        const path = inWork(b.path)
        if (!path || typeof b.content !== 'string') return json(res, { error: '只能改这部剧本自己的文件' }, 400)
        agentFiles.write(film.id, path, b.content)
        return json(res, { ok: true, path, size: b.content.length })
      }
      if (method === 'POST' && seg[5] === 'review') {
        const b = await readJson<{ path?: unknown; action?: unknown; content?: unknown }>(req, 4 << 20)
        const path = inWork(b.path)
        if (!path) return json(res, { error: '只能审阅这部剧本自己的文件' }, 400)
        const draft = path.replace('script/' + workKey + '/', 'script/' + workKey + '_draft/')
        if (b.action === 'accept' || b.action === 'resolve') {
          if (typeof b.content !== 'string') return json(res, { error: '缺合好的正文' }, 400)
          agentFiles.write(film.id, path, b.content)
          removeScreenplayFile(film.id, draft)
        } else if (b.action === 'reject') {
          removeScreenplayFile(film.id, draft)
        } else return json(res, { error: 'action 只认 accept / reject' }, 400)
        return json(res, { ok: true, pairs: screenplayDraftPairs(film.id, workKey) })
      }
      /*
       * 浮条「下载」——
       * 只装**节点目录里列出的**那几份（大纲 / 人物 / 场景 / 道具 / 各集正文），每份按原路径放进包，
       * 包名是节点名。人物关系、单集大纲、改编的通读产物不在目录里，所以也不进包。
       */
      if (method === 'GET' && seg[5] === 'zip') {
        const paths: string[] = []
        const walk = (es: { paths?: string[]; childrens?: unknown[] }[]) => {
          for (const e of es) {
            for (const p of e.paths ?? []) if (!paths.includes(p)) paths.push(p)
            walk((e.childrens ?? []) as typeof es)
          }
        }
        walk(buildScreenplayToc(film.id, workKey))
        const entries = paths.map((p) => {
          const f = agentFiles.read(film.id, p)
          const data = Buffer.from(f?.content ?? '', 'utf8')
          return { name: p, data, size: data.length, mtime: f?.updatedAt ?? Date.now() }
        })
        const zipName = node.name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim() || 'file'
        res.writeHead(200, { 'content-type': 'application/zip', 'content-length': String(zipSize(entries)), 'content-disposition': contentDisposition(zipName + '.zip') })
        await streamZip(res, entries)
        return
      }
      return json(res, { error: '未找到' }, 404)
    }

    /**
     * GET /api/films/:id/zip —— 把整部片打成一个包拿走。
     *
     * 为什么要它：一部 12 镜的片子是 25 个文件，一个一个右键另存是 25 次操作，
     * 而且存下来全是内容哈希文件名，回头分不清哪个是哪个。
     * 这是「东西是你的」这句话的兑现方式 —— 随时能整个带走，不锁在这台服务上。
     *
     * 边打边发（`streamZip`），不在内存里攒整个包：一部片几百 MB 是常态。
     * 大小事先算得出来，所以带 `Content-Length` —— 浏览器能显示真实进度和剩余时间。
     *
     * `HEAD` 走同一条路，只回头不回体：前端拿它在按钮上显示「大约多少 MB」，
     * 免得用户在不知道是 8 MB 还是 800 MB 的情况下点下去。
     */
    if ((method === 'GET' || method === 'HEAD') && seg[1] === 'films' && seg[3] === 'zip') {
      const film = myFilm(seg[2])
      if (!film) return json(res, { error: '影片不存在' }, 404)
      const tier: VideoTier = url.searchParams.get('tier') === 'final' ? 'final' : 'draft'

      /**
       * `?nodes=<id,id,…>` —— 画布上多选之后那颗「批量下载」。
       *
       * 和整片打包共用这条路由，因为要办的事是同一件（挑一批文件、边打边发），
       * 不同的只是「哪一批」：那边按分镜表挑，这边按选中的节点挑。
       * 分两个路由的话 `zipTooBig` / `Content-Length` / 流式那三段就得抄第二遍。
       *
       * 名字用「序号-节点名」而不是内容哈希：解开包之后要认得出哪张是哪张，
       * 序号跟着选中的顺序走，跟画布上从上到下的读法一致。
       */
      const want = (url.searchParams.get('nodes') ?? '').split(',').map((s) => s.trim()).filter(Boolean)
      if (want.length) {
        const entries: ZipEntry[] = []
        const dir = zipSafe(film.title)
        let i = 0
        for (const id of want) {
          const n = nodes.get(id)
          // 别人片子里的节点 id 混进来也只是被跳过：只认这部片自己的
          if (!n || n.filmId !== film.id) continue
          i += 1
          for (const [k, full] of outputFiles(n).entries()) {
            if (!(await localize(full))) continue // 本机只做临时中转：打包要读本机，先从云上拉回来
            const s = await stat(full)
            const label = zipSafe(n.name || n.type)
            const seq = String(i).padStart(2, '0')
            const many = k > 0 ? `-${k + 1}` : ''
            entries.push({
              name: `${dir}/${seq}-${label}${many}${extname(full)}`,
              file: full, size: s.size, mtime: s.mtimeMs,
            })
          }
        }
        if (!entries.length) return json(res, { error: '选中的节点里没有可下载的画面' }, 409)
        const tooBig = zipTooBig(entries)
        if (tooBig) return json(res, { error: tooBig }, 413)
        res.writeHead(200, {
          'content-type': 'application/zip',
          'content-length': zipSize(entries),
          'content-disposition': contentDisposition(`${zipSafe(film.title)}-选中${entries.length}项.zip`),
          'cache-control': 'no-store',
        })
        if (method === 'HEAD') return void res.end()
        return await streamZip(res, entries)
      }

      const { entries, shots: n, cards } = await filmBundle(film, tier)
      // 只有清单一个文件 = 这部片什么都还没生成，给个说得清的 409 而不是一个空包
      if (entries.length <= 1) {
        return json(res, {
          error: n
            ? '这部片还没有任何静帧或视频可以打包'
            : '这部片还没有分镜，画布上也还没有任何卡跑出画面',
        }, 409)
      }
      const tooBig = zipTooBig(entries)
      if (tooBig) return json(res, { error: tooBig }, 413)

      // 按画布装的时候档位不是导出时挑的（见 filmBundle 那段注释），
      // 文件名再写「成片/草稿」就是在说一件没发生的事
      const name = n
        ? `${zipSafe(film.title)}-${tier === 'final' ? '成片' : '草稿'}.zip`
        : `${zipSafe(film.title)}-画布${cards}张.zip`
      res.writeHead(200, {
        'content-type': 'application/zip',
        'content-length': zipSize(entries),
        'content-disposition': contentDisposition(name),
        // 包的内容随选中版本变，缓存住了下次导出还是旧的
        'cache-control': 'no-store',
      })
      if (method === 'HEAD') return void res.end()
      return await streamZip(res, entries)
    }

    // PATCH /api/shots/:id
    if (method === 'PATCH' && seg[1] === 'shots' && seg[2] && !seg[3]) {
      const shot = myShot(seg[2])
      if (!shot) return json(res, { error: '镜头不存在' }, 404)
      const film = films.get(shot.filmId)!
      const b = await readJson<Partial<Shot>>(req)

      /**
       * 三类字段要在写进去之前过一遍，其余的（文字列、时长）原样收：
       *
       *   - `referenceImage` 走 `safeRef` —— 这个字段最终会变成送去网关的附件，
       *     不校验就等于「PATCH 一个路径进来，下次出图把那个文件传出去」。
       *   - 角色 / 场景 / 道具 id 必须是**这部片的主人看得见的资产** ——
       *     否则填一个别人的资产 id，那个人写的描述和定妆照就会进你的提示词。
       *     两处都不是想象出来的攻击面，是这两个字段从开放 REST 那天起就直接落库。
       */
      const patch: Partial<Shot> = { ...b }
      if (b.referenceImage !== undefined) {
        if (b.referenceImage === null || b.referenceImage === '') patch.referenceImage = null
        else {
          const ref = safeRef(b.referenceImage, me)
          if (!ref) return json(res, { error: `参考图路径不可用：${String(b.referenceImage)}。先 POST /api/uploads 传上来，用它返回的 path` }, 400)
          patch.referenceImage = ref
        }
      }
      const own = new Set(assets.list(undefined, filmScope(film)).map((a) => a.id))
      const keep = (ids: unknown) => (Array.isArray(ids) ? ids.filter((i) => own.has(String(i))).map(String) : undefined)
      if (b.characterIds !== undefined) patch.characterIds = keep(b.characterIds) ?? []
      if (b.propIds !== undefined) patch.propIds = keep(b.propIds) ?? []
      if (b.locationId !== undefined) patch.locationId = b.locationId && own.has(b.locationId) ? b.locationId : null

      /**
       * 实体引用和台词行是**结构化**的，不能像文字列那样原样收。
       *
       * 两条理由，第二条是安全的：
       *   - 形状不对（不是数组、少了 text）落库之后，读的人拿到的是个会炸的东西；
       *   - `characterRef` 会被 `assembler.ts` 拿去查资产名字拼进提示词，
       *     跟 `characterIds` 是同一个口子 —— 指向别人的资产就等于把别人的设定读进来。
       *     所以同样只认这部片主人看得见的 id；认不出来的**保留原文**，
       *     那是 `scene-1` 那种语义占位，不是攻击。
       */
      const byName = new Map(
        assets.list(undefined, filmScope(film)).map((a) => [a.name, a.id] as const),
      )
      const safeId = (v: unknown) => {
        const s = String(v ?? '').slice(0, 64)
        if (own.has(s)) return s
        // 写名字也认，规矩跟整表写分镜那条一样（storyboard.ts 的 refsOf）——
        // 同一个字段在两个入口一个认名字一个不认，写的人只会以为坏了
        const named = byName.get(s)
        if (named) return named
        // 指得着一个自己看不见的资产 —— 丢掉。其余当语义占位原样留着
        return assets.get(s) ? '' : s
      }
      const refs = (v: unknown): EntityRef[] | undefined =>
        Array.isArray(v)
          ? v.filter((r) => r && typeof r.text === 'string' && r.text !== '')
              .map((r) => ({ text: String(r.text), assetId: safeId(r.assetId) }))
          : undefined
      for (const k of ['plotDescriptionEntityRefs', 'finalImagePromptEntityRefs', 'finalVideoPromptEntityRefs'] as const) {
        if (b[k] !== undefined) patch[k] = refs(b[k]) ?? []
      }
      if (b.dialogueLines !== undefined) {
        patch.dialogueLines = Array.isArray(b.dialogueLines)
          ? b.dialogueLines
              .filter((l) => l && typeof l.text === 'string' && l.text !== '')
              .map((l) => ({
                text: String(l.text),
                characterRef: safeId(l.characterRef),
                kind: l.kind === 'voiceover' ? ('voiceover' as const) : ('speech' as const),
              }))
          : []
      }
      /*
       * 镜头语言的子对象形状也认，摊回三列（整表写入那条路走 storyboard.ts 的 cinematics，
       * 两个入口收一样的东西 —— 一个认一个不认，写的人只会以为坏了）。
       * **不另存一份**：存两份，往后每处读的地方都要先决定听哪一份的。
       */
      const cin = (b as { cinematics?: Record<string, unknown> }).cinematics
      if (cin && typeof cin === 'object') {
        // 只在两边都给了的时候才轮到子对象；**而且只认字符串** ——
        // `patch.shotSize = undefined` 会把 cur 那份覆盖成 undefined（update 是展开合并的），
        // 一路绑到 SQL 上才炸，报的错跟这儿看不出关系
        const put = (k: 'shotSize' | 'cameraMovement' | 'lightingAndAtmosphere', v: unknown) => {
          if (patch[k] === undefined && typeof v === 'string') patch[k] = v
        }
        put('shotSize', cin.shotSize)
        put('cameraMovement', cin.cameraMovement)
        put('lightingAndAtmosphere', cin.lighting)
      }
      delete (patch as { cinematics?: unknown }).cinematics

      // 这四个是从内容算出来的结论，不收外面填的。
      // 状态 `shots.update` 本来就会盖掉，哈希不挡的话可以 PATCH 一个假的进来冒充「已同步」
      delete patch.textHash
      delete patch.payloadHash
      delete patch.imagePromptState
      delete patch.videoPromptState

      const updated = shots.update(shot.id, patch)
      // 分镜行上的资产变了，画布上那几条线跟着补 —— 两本账只能有一本（syncShotAssetEdges）
      syncShotAssetEdges(shot.id)
      return json(res, { shot: updated, prompts: previewPrompts(updated, film) })
    }

    /**
     * PUT /api/shots/:id/prompt —— 面板里那两个框的**自动保存**。
     *
     * 为什么不是走上面那条 PATCH：它缺一样东西 —— **冲突判定**。
     * 提示词面板是自动保存的（打完字 500ms 就写），
     * 而同一镜可能同时开在网页、画布、另一台机器上，还可能正好有一发「智能合成」
     * 在后台把这两段字整个换掉。没有冲突判定的话，后写的那一方**静默赢**，
     * 另一边的人看着自己刚打的字还在屏幕上，其实早就没了。
     *
     * 判法：调用方带上**它打开时看到的那一版的指纹**（`expectedFingerprint`），
     * 跟库里现在的对不上就拒绝写，回 `status:"conflict"`，
     * 界面上显示 `dirty.ts` 的 PROMPT_CONFLICT_TEXT。
     *
     * 回的是 200 + `status`，不是 409：这一条是**给自动保存循环用的**，
     * 它每 500ms 就可能来一次，把「有人先改了」做成 HTTP 错误会让每一层
     * （重试、上报、日志）都当成故障处理，而这根本不是故障。
     */
    if (method === 'PUT' && seg[1] === 'shots' && seg[2] && seg[3] === 'prompt') {
      const shot = myShot(seg[2])
      if (!shot) return json(res, { error: '镜头不存在' }, 404)
      const film = films.get(shot.filmId)
      if (!film) return json(res, { error: '影片不存在' }, 404)
      const b = await readJson<{ track?: unknown; value?: unknown; expectedFingerprint?: unknown }>(req)
      const track = b.track === 'video' ? 'video' : 'image'
      const value = String(b.value ?? '').slice(0, 20000)
      const expected = typeof b.expectedFingerprint === 'string' ? b.expectedFingerprint : ''
      const now = hashComposeOut(shot)
      if (expected && expected !== now) {
        return json(res, { status: 'conflict', contentFingerprint: now, message: PROMPT_CONFLICT_TEXT })
      }
      /*
       * 冻结 + 落笔都在 `editPromptTrack` 里（`domain/compose.ts` 那段写了为什么要冻），
       * 三个入口共用一个 —— 各写一遍的话「改免费档那一行会怎样」迟早分岔。
       */
      const updated = editPromptTrack(shot, film, track, value)
      return json(res, {
        status: 'saved',
        contentFingerprint: hashComposeOut(updated),
        prompts: previewPrompts(updated, film),
      })
    }

    // POST /api/shots/:id/still | /motion?tier=draft —— 花钱
    if (method === 'POST' && seg[1] === 'shots' && seg[2] && (seg[3] === 'still' || seg[3] === 'motion')) {
      // 闸挪到取完镜头之后 —— 报价要知道是哪一镜（时长、影片选的模型都在它身上）。
      // 这一步不写任何东西，顺序换了不会像画布那条路一样丢用户刚填的字
      const shot = myShot(seg[2])
      if (!shot) return json(res, { error: '镜头不存在' }, 404)
      const kind = seg[3] === 'still' ? 'still' : 'motion'
      const tier = (url.searchParams.get('tier') ?? 'draft') as VideoTier
      /*
       * 停用 / 仅认证的模型在这儿就回 400（2026-10-07）。原来这道闸在后台任务里，
       * 先回 202、任务一启动就抛 —— 失败行都没落（assertUsable 在 beforeOrder 之前），
       * 调用方轮询 poll 那个地址什么也看不见。用户的 AI 只能看见这一个回包。
       */
      const shotFilm = films.get(shot.filmId)
      const shotModel = kind === 'still' ? shotFilm?.imageModel
        : tier === 'final' ? shotFilm?.finalVideoModel : shotFilm?.draftVideoModel
      if (shotModel) {
        try {
          assertUsable(kind === 'still' ? 'image' : 'video', shotModel, me.sub)
        } catch (err) {
          return json(res, { error: err instanceof Error ? err.message : String(err) }, 400)
        }
      }
      const gate = canSpend(me, await quoteShot(shot, kind, tier))
      if (!gate.ok) return json(res, { error: gate.reason, need: gate.need ?? null, needTopUp: true }, 402)
      // 同 portrait：202 要带着「去哪儿看结果」。镜头的产物挂在影片详情的
      // shots[].variants 里，每条都有 status / error / points
      const poll = `GET /api/films/${shot.filmId}`
      if (!firstTime(req, me.sub)) return json(res, { accepted: true, replayed: true, shot: shot.id, poll }, 202)
      const opts = { userId: me.sub }
      const task = kind === 'still'
        ? generateStill(shot.id, opts)
        : generateMotion(shot.id, tier, opts)
      background(seg[3], task)
      const ms = waitMs(url)
      if (ms) {
        // 视频比图慢得多，等不到很正常 —— 那就退回 202，别把它当失败
        const done = await raceWait(task, ms).catch((err: unknown) => {
          throw new Error(`${err instanceof Error ? err.message : String(err)}（这一发的下落去 ${poll} 查）`)
        })
        if (done) return json(res, { artifact: jobView(done), shot: shot.id })
      }
      return json(res, { accepted: true, shot: shot.id, poll }, 202)
    }

    // POST /api/artifacts/:id/select
    /**
     * POST /api/films/:id/nodes/:nodeId/image-operation —— MJ/NIJI 的放大、变体、扩图等。
     *
     * 和普通 run 分路：operation 有自己的实时价格、源候选、蒙版和文本结果。请求只负责
     * 校验并启动，浏览器随后轮询下面的 artifact 地址；重复点击不会排第二单。
     */
    if (method === 'POST' && seg[1] === 'films' && seg[3] === 'nodes' && seg[4] && seg[5] === 'image-operation') {
      const film = myFilm(seg[2])
      if (!film) return json(res, { error: '影片不存在' }, 404)
      const node = nodes.get(seg[4])
      if (!node || node.filmId !== film.id || (node.type !== 'image' && node.type !== 'upload')) {
        return json(res, { error: '图片节点不存在' }, 404)
      }
      const b = await readJson<{
        operation?: unknown; artifactId?: unknown; sourceResultIndex?: unknown; sourceImage?: unknown
        prompt?: unknown; operationParameters?: unknown; attachments?: unknown; mask?: unknown; model?: unknown
      }>(req).catch(() => null)
      if (!b) return json(res, { error: '请求体不是合法 JSON' }, 400)
      const operation = String(b.operation ?? '') as ImageOperationId
      const d = await discover()
      const op = operation === 'layer-separation' ? {
        id: 'layer-separation' as const, label: '图层分离', resultType: 'image' as const,
        points: 6, source: 'image' as const, promptRequired: false,
        attachments: null, mask: false, maskOptional: false, canvas: false,
        parameters: {}, enabled: true,
      } : operation === 'edit' ? {
        id: 'edit' as const, label: '元素编辑', resultType: 'image' as const,
        points: 6, source: 'image' as const, promptRequired: true,
        attachments: null, mask: true, maskOptional: false, canvas: true,
        parameters: {}, enabled: true,
      } : d.imageOperations.find((x) => x.id === operation)
      if (!op) return json(res, { error: `图片操作 ${operation || '（空）'} 当前不存在` }, 400)
      if (!op.enabled) return json(res, { error: op.disabledReason || `${op.label}当前不可用` }, 409)
      const gate = canSpend(me, op.points)
      if (!gate.ok) return json(res, { error: gate.reason, need: gate.need ?? op.points, needTopUp: true }, 402)

      const pending = artifacts.forNode(node.id).find((a) =>
        (a.status === 'pending' || a.status === 'running') && Date.now() - a.createdAt < 24 * 60 * 60 * 1000)
      if (pending) {
        return json(res, {
          error: `这张卡还有一条「${String(pending.params.operation || '生成')}」任务没收完，不能重复下单`,
          artifact: imageOperationView(pending), poll: `/api/films/${film.id}/artifacts/${pending.id}`,
        }, 409)
      }

      const source = typeof b.artifactId === 'string' ? myArtifact(b.artifactId) : null
      const sourceBelongs = Boolean(source && source.filmId === film.id && (
        source.nodeId === node.id ||
        (node.refKind === 'shot' && node.refId && source.shotId === node.refId) ||
        (node.refKind === 'asset' && node.refId && source.assetId === node.refId)
      ))
      if (b.artifactId && !sourceBelongs) {
        return json(res, { error: '源产物不属于当前图片卡' }, 400)
      }
      const clean = (raw: unknown, label: string) => {
        if (raw === undefined || raw === null || raw === '') return null
        const rel = safeRef(raw, me)
        if (!rel) throw new Error(`${label}路径不可用，请重新选择`)
        return resolve(config.dataDir, rel)
      }
      let attachments: string[] = []
      let mask: string | null = null
      let sourceImage: string | null = null
      try {
        const rows = Array.isArray(b.attachments) ? b.attachments : []
        attachments = rows.map((p, i) => clean(p, `第 ${i + 1} 张操作素材`)!).filter(Boolean)
        mask = clean(b.mask, '蒙版')
        sourceImage = clean(b.sourceImage ?? (node.type === 'upload' ? node.params.path : null), '源图')
      } catch (err) {
        return json(res, { error: err instanceof Error ? err.message : String(err) }, 400)
      }
      if (!firstTime(req, me.sub)) {
        return json(res, { accepted: true, replayed: true, poll: `GET /api/films/${film.id}` }, 202)
      }
      try {
        const started = await startImageOperation({
          filmId: film.id, nodeId: node.id, operation, sourceArtifactId: source?.id ?? null,
          sourceResultIndex: b.sourceResultIndex == null
            ? (source && Number.isInteger(Number(source.params.selectedCandidate)) ? Number(source.params.selectedCandidate) : null)
            : Number(b.sourceResultIndex),
          sourceImage, attachments, mask,
          prompt: typeof b.prompt === 'string' ? b.prompt : '',
          operationParameters: b.operationParameters && typeof b.operationParameters === 'object'
            ? b.operationParameters as Record<string, unknown> : {},
          model: typeof b.model === 'string' ? b.model : (node.params.model ? String(node.params.model) : film.imageModel),
          tag: `${node.name || '图片卡'} · ${op.label}`,
        }, { userId: me.sub, onEvent: logEvent })
        background('image-operation', started.done)
        return json(res, {
          accepted: true, operation: started.operation, artifact: imageOperationView(started.artifact),
          poll: `/api/films/${film.id}/artifacts/${started.artifact.id}`,
        }, 202)
      } catch (err) {
        return json(res, { error: err instanceof Error ? err.message : String(err) }, 400)
      }
    }

    /** 单条图片操作的轻量轮询。 */
    if (method === 'GET' && seg[1] === 'films' && seg[3] === 'artifacts' && seg[4] && !seg[5]) {
      const film = myFilm(seg[2])
      if (!film) return json(res, { error: '影片不存在' }, 404)
      const a = myArtifact(seg[4])
      if (!a || a.filmId !== film.id) return json(res, { error: '产物不存在' }, 404)
      return json(res, { artifact: imageOperationView(a), progress: liveProgress([a.id])[a.id] ?? null })
    }

    if (method === 'POST' && seg[1] === 'artifacts' && seg[2] && seg[3] === 'candidates' && seg[4] && seg[5] === 'select') {
      const a = myArtifact(seg[2])
      if (!a) return json(res, { error: '产物不存在' }, 404)
      // MJ/NIJI 定妆照切候选会同步改资产 refImages，不能从产物口绕过资产修改硬闸。
      if (a.assetId) {
        const asset = assets.get(a.assetId)
        const filmId = url.searchParams.get('filmId') ?? ''
        const film = filmId ? films.get(filmId) : null
        if (filmId && (!film || !mine(film, me))) return json(res, { error: '影片不存在' }, 404)
        if (!filmId && url.searchParams.get('manage') !== '1') {
          return json(res, { error: '切换资产候选必须带 filmId；账号管理面请带 manage=1' }, 400)
        }
        if (!asset || (film && !assets.list(undefined, filmScope(film)).some((x) => x.id === asset.id))) {
          return json(res, { error: '该资产不在这个项目里' }, 404)
        }
        const mutationFilmId = film?.id ?? asset.filmId ?? assets.references(asset.id).find((r) => r.source)?.filmId ?? ''
        const blocked = mutationFilmId ? assets.mutationBlock(asset.id, mutationFilmId) : null
        if (blocked) return json(res, { error: blocked }, 409)
      }
      const index = Number(seg[4])
      if (!Number.isInteger(index) || index < 0) return json(res, { error: '候选序号无效' }, 400)
      let after: Artifact
      try {
        after = artifacts.selectCandidate(a.id, index)
      } catch (err) {
        return json(res, { error: err instanceof Error ? err.message : String(err) }, 400)
      }
      return json(res, {
        id: after.id, path: after.path, candidates: artifactCandidates(after),
        selectedCandidate: Number(after.params.selectedCandidate),
        candidateOrder: artifactCandidateOrder(after),
      })
    }

    // POST /api/artifacts/:id/select
    if (method === 'POST' && seg[1] === 'artifacts' && seg[2] && seg[3] === 'select') {
      const a = myArtifact(seg[2])
      if (!a) return json(res, { error: '产物不存在' }, 404)
      artifacts.select(a.id)
      return json(res, artifacts.get(a.id))
    }

    /**
     * 素材库 —— 用户**主动存下来**的图和片。
     *
     * **跟下面那段 assets 不是一回事**：那边是角色 / 场景 / 道具 / 风格这类创作元素
     * （有描述、进提示词、被分镜按名字引用），这边就是一个文件，
     * 意思只有一句「这张我想留着，换部片还要用」。理由写在 domain/types.ts 两个接口上。
     *
     * 归属只有 `ownerSub`，**查询里从头到尾没有 filmId** —— 同一个账号在哪部片里存的，
     * 换一部片照样看得见；别的账号一件都看不见。这就是「同账户不同工程共享、不能跨账号」
     * 那句话唯一的落地点。存在哪部片里存的只落进 `srcFilmId` 当线索，不参与过滤。
     */
    if (seg[1] === 'media-folders') {
      if (method === 'GET' && !seg[2]) return json(res, mediaFolders.list(scopeOf(me)))

      if (method === 'POST' && !seg[2]) {
        const b = await readJson<{ name?: unknown; parentId?: unknown }>(req)
        const name = typeof b.name === 'string' ? b.name.trim() : ''
        if (!name) return json(res, { error: '文件夹名不能为空' }, 400)
        if (name.length > 40) return json(res, { error: '文件夹名最长 40 个字' }, 400)
        let parentId: string | null = null
        if (typeof b.parentId === 'string' && b.parentId) {
          const p = mediaFolders.get(b.parentId)
          if (!mine(p, me)) return json(res, { error: '上级文件夹不存在' }, 404)
          // **两层封顶**：上级自己还有上级，就不许再往下建。
          // 层数不封住，面包屑那一行迟早放不下
          if (p!.parentId) return json(res, { error: '文件夹最多两层' }, 400)
          parentId = p!.id
        }
        if (mediaFolders.byName(name, parentId, scopeOf(me))) {
          return json(res, { error: `这一层已经有一个叫「${name}」的文件夹了` }, 409)
        }
        return json(res, mediaFolders.create({ name, parentId, ownerSub: me.sub }), 201)
      }

      if (method === 'PATCH' && seg[2] && !seg[3]) {
        const f = mediaFolders.get(seg[2])
        if (!mine(f, me)) return json(res, { error: '文件夹不存在' }, 404)
        const b = await readJson<{ name?: unknown }>(req)
        const name = typeof b.name === 'string' ? b.name.trim() : ''
        if (!name) return json(res, { error: '文件夹名不能为空' }, 400)
        const dup = mediaFolders.byName(name, f!.parentId, scopeOf(me))
        if (dup && dup.id !== f!.id) {
          return json(res, { error: `这一层已经有一个叫「${name}」的文件夹了` }, 409)
        }
        return json(res, mediaFolders.update(f!.id, { name: name.slice(0, 40) }))
      }

      /**
       * 删文件夹。**里面的素材一件都不删**，掉回「待分类资产」
       * （建表那儿 folderId 上是 ON DELETE SET NULL）—— 删的是个分类，不是内容。
       * 回执里把件数说出来，不然用户不知道东西去哪了。
       */
      if (method === 'DELETE' && seg[2] && !seg[3]) {
        const f = mediaFolders.get(seg[2])
        if (!mine(f, me)) return json(res, { error: '文件夹不存在' }, 404)
        const inside = mediaAssets.count(scopeOf(me), f!.id)
        const kids = mediaFolders.list(scopeOf(me)).filter((x) => x.parentId === f!.id)
        mediaFolders.remove(f!.id)
        return json(res, { deleted: f!.id, moved: inside, removedFolders: kids.length })
      }
    }

    /**
     * 素材标签（2026-10-11）：默认五个写死、不进表（isDefault），其余是自己建的。
     * 名字最长 10 个字、同一个人底下不重名。
     */
    if (seg[1] === 'media-tags') {
      const scope = scopeOf(me)
      if (method === 'GET' && !seg[2]) {
        return json(res, { tags: [...MEDIA_TAG_DEFAULTS.map((name) => ({ name, isDefault: true })), ...mediaTags.list(scope).map((t) => ({ name: t.name, isDefault: false }))] })
      }
      if (method === 'POST' && !seg[2]) {
        const b = await readJson<{ name?: unknown }>(req)
        const name = typeof b.name === 'string' ? b.name.trim() : ''
        if (!name) return json(res, { error: '标签名不能为空' }, 400)
        if ([...name].length > 10) return json(res, { error: '标签名最长 10 个字' }, 400)
        if (MEDIA_TAG_DEFAULTS.includes(name) || mediaTags.list(scope).some((t) => t.name === name)) {
          return json(res, { error: '已经有「' + name + '」这个标签了' }, 409)
        }
        return json(res, { tag: { name: mediaTags.create(name, me.sub).name, isDefault: false } }, 201)
      }
    }

    if (seg[1] === 'media-assets') {
      const scope = scopeOf(me)
      /* 标签只认默认的和自己建过的；去重、每件最多 20 个 */
      const cleanTags = (raw: unknown): string[] | { error: string } => {
        if (!Array.isArray(raw)) return { error: 'tags 要是字符串数组' }
        const known = new Set([...MEDIA_TAG_DEFAULTS, ...mediaTags.list(scope).map((t) => t.name)])
        const out = [...new Set(raw.filter((t): t is string => typeof t === 'string').map((t) => t.trim()).filter(Boolean))]
        const bad = out.find((t) => !known.has(t))
        if (bad) return { error: '没有「' + bad + '」这个标签，先建它' }
        return out.slice(0, 20)
      }
      /* 一包里的条目：文件类按内容认类型（同上传那条），文本类收正文。坏一条整包不收，说清是第几条 */
      const cleanItems = (raw: unknown): MediaItem[] | { error: string } => {
        if (!Array.isArray(raw) || !raw.length) return { error: 'items 要是非空数组' }
        if (raw.length > 50) return { error: '一件素材最多 50 条' }
        const out: MediaItem[] = []
        for (const [i, r] of raw.entries()) {
          const it = (r ?? {}) as { kind?: unknown; path?: unknown; text?: unknown; name?: unknown; seconds?: unknown }
          const name = typeof it.name === 'string' && it.name.trim() ? it.name.trim().slice(0, 60) : undefined
          if (it.kind === 'text') {
            const text = typeof it.text === 'string' ? it.text.trim() : ''
            if (!text) return { error: `第 ${i + 1} 条是空文本` }
            out.push({ kind: 'text', text: text.slice(0, 20000), ...(name ? { name } : {}) })
            continue
          }
          const path = safeRef(it.path, me, true, true)
          const got = path ? sniffFile(path) : null
          if (!path || !got) return { error: `第 ${i + 1} 条的文件不可用：${String(it.path)}` }
          const seconds = typeof it.seconds === 'number' && it.seconds > 0 ? Math.round(it.seconds * 1000) / 1000 : undefined
          out.push({ kind: got.kind, path, ...(name ? { name } : {}), ...(seconds ? { seconds } : {}) })
        }
        return out
      }
      const folderOf = (raw: unknown): string | null | { error: string } => {
        if (raw === undefined || raw === null || raw === '' || raw === 'root') return null
        if (typeof raw !== 'string') return { error: 'folderId 要是文件夹 id 或者 null' }
        const f = mediaFolders.get(raw)
        return mine(f, me) ? f!.id : { error: '文件夹不存在' }
      }
      const isErr = (v: unknown): v is { error: string } => typeof v === 'object' && v !== null && 'error' in v

      if (method === 'GET' && !seg[2]) {
        // folderId 三档，跟 DAO 那边一致：**不传 = 整个库**（搜索走这档，跨文件夹搜）、
        // root 或空串 = 「待分类资产」、给 id = 那个文件夹里的
        const raw = url.searchParams.get('folderId')
        const folderId = raw === null ? undefined : raw === '' || raw === 'root' ? null : raw
        const kindRaw = url.searchParams.get('kind')
        const kind = kindRaw === 'image' || kindRaw === 'video' || kindRaw === 'audio' || kindRaw === 'text' ? kindRaw : undefined
        // tags=角色,场景：挂了其中任一个就算
        const tags = (url.searchParams.get('tags') ?? '').split(',').map((t) => t.trim()).filter(Boolean)
        const limit = Math.min(Math.max(Number(url.searchParams.get('limit')) || 200, 1), 500)
        const offset = Math.max(Number(url.searchParams.get('offset')) || 0, 0)
        return json(res, {
          items: mediaAssets.list(scope, { folderId, kind, tags, limit, offset }),
          total: mediaAssets.count(scope, folderId),
          all: mediaAssets.count(scope),
          folders: mediaFolders.list(scope),
        })
      }

      /**
       * 批量下载：一个 zip。文件类按原文件进包，文本类写成 .txt；
       * 一包多条的素材在包里是一个文件夹。GET /api/media-assets/zip?ids=a,b
       */
      if (method === 'GET' && seg[2] === 'zip' && !seg[3]) {
        const ids = (url.searchParams.get('ids') ?? '').split(',').filter(Boolean).slice(0, 200)
        const entries: ZipEntry[] = []
        const used = new Set<string>()
        const uniq = (n: string) => { let x = n, k = 2; while (used.has(x)) x = n.replace(/(\.[^./]+)?$/, ` (${k++})$1`); used.add(x); return x }
        for (const id of ids) {
          const m = mediaAssets.get(id)
          if (!mine(m, me)) continue
          const base = zipSafe(m!.name || '素材')
          for (const [i, it] of m!.items.entries()) {
            const stem = m!.items.length > 1 ? base + '/' + zipSafe(it.name || String(i + 1)) : base
            if (it.kind === 'text') {
              const data = Buffer.from(it.text ?? '', 'utf8')
              entries.push({ name: uniq(stem + '.txt'), data, size: data.length, mtime: m!.updatedAt })
              continue
            }
            const full = resolve(config.dataDir, it.path ?? '')
            if (!it.path || !(await localize(it.path))) continue // 本机只做临时中转：先从云上拉回来
            const st = await stat(full)
            entries.push({ name: uniq(stem + extname(full)), file: full, size: st.size, mtime: st.mtimeMs })
          }
        }
        if (!entries.length) return json(res, { error: '没有能下载的素材' }, 404)
        const tooBig = zipTooBig(entries)
        if (tooBig) return json(res, { error: tooBig }, 413)
        res.writeHead(200, { 'content-type': 'application/zip', 'content-length': String(zipSize(entries)), 'content-disposition': contentDisposition('素材.zip') })
        await streamZip(res, entries)
        return
      }

      /**
       * 一件素材的详情（素材库右侧那一栏，单击卡片打开）：素材本身 + 从哪张卡存进来的。
       * 来源卡还在就带上它的类型、模型、提示词和接进去的参考图；卡删了就只剩素材本身。
       */
      if (method === 'GET' && seg[2] && !seg[3]) {
        const m = mediaAssets.get(seg[2])
        if (!mine(m, me)) return json(res, { error: '素材不存在' }, 404)
        const n = m!.srcNodeId ? nodes.get(m!.srcNodeId) : null
        const f = m!.srcFilmId ? films.get(m!.srcFilmId) : null
        let source: Record<string, unknown> | null = null
        if (n && f && mine(f, me)) {
          const p = (n.params ?? {}) as Record<string, unknown>
          const refs = edges.list(n.filmId).filter((e) => e.targetId === n.id)
            .map((e) => nodes.get(e.sourceId)).filter((x): x is NonNullable<typeof x> => Boolean(x))
            .flatMap((x) => outputFiles(x).slice(0, 1)).map((full) => relative(config.dataDir, full))
            .filter((r) => !r.startsWith('..') && /\.(png|jpe?g|webp|gif)$/i.test(r)).slice(0, 6)
          source = {
            filmTitle: f.title, nodeType: n.type, nodeLabel: NODE_SPECS[n.type]?.label ?? n.type, nodeName: n.name,
            model: typeof p.model === 'string' ? p.model : null,
            prompt: typeof p.prompt === 'string' ? p.prompt.slice(0, 2000) : null,
            refs,
          }
        }
        return json(res, { ...m!, source })
      }

      /**
       * 存一件素材。**只写库，盘上一个字节都不拷** —— 存的是路径，
       * 跟画布上那张卡、那条产物指向同一个文件。所以这条一分钱不花，也不产生新文件。
       *
       * 同一个文件存第二次不长第二行：回 200 和已有的那条（带 `already`）。
       * 用户点第二次想听的是「已经在库里了」，不是多一份自己也分不清哪个是哪个的副本。
       */
      if (method === 'POST' && !seg[2]) {
        const b = await readJson<{
          path?: unknown; name?: unknown; folderId?: unknown; items?: unknown; tags?: unknown
          srcFilmId?: unknown; srcNodeId?: unknown
        }>(req)
        const folderId = folderOf(b.folderId)
        if (isErr(folderId)) return json(res, folderId, folderId.error === '文件夹不存在' ? 404 : 400)
        const tags = b.tags === undefined ? [] : cleanTags(b.tags)
        if (isErr(tags)) return json(res, tags, 400)
        const src = {
          srcFilmId: typeof b.srcFilmId === 'string' ? b.srcFilmId : null,
          srcNodeId: typeof b.srcNodeId === 'string' ? b.srcNodeId : null,
        }
        if (b.items !== undefined) {
          const items = cleanItems(b.items)
          if (isErr(items)) return json(res, items, 400)
          const head = mediaPrimary(items)!
          const name = typeof b.name === 'string' && b.name.trim() ? b.name.trim().slice(0, 60)
            : (head.name || (head.path ?? '').split('/').pop() || '素材')
          return json(res, mediaAssets.create({ kind: head.kind, name, path: head.path ?? '', items, tags, folderId, ...src, ownerSub: me.sub }), 201)
        }
        // 图、片、音频都收 —— 素材库本来就是拿来存成片的，这跟参考图那几处只收图正好相反
        const path = safeRef(b.path, me, true, true)
        if (!path) {
          return json(res, { error: `路径不可用：${String(b.path)}。要么文件不在，要么不是图 / 视频 / 音频，要么不是你的` }, 400)
        }
        const dup = mediaAssets.byPath(path, scope)
        if (dup) return json(res, { ...dup, already: true })
        // 类型按**内容**认，不看后缀 —— 跟上传那条一个口径
        const got = sniffFile(path)
        if (!got) return json(res, { error: '这个文件不是图片、视频或音频' }, 400)
        const name = typeof b.name === 'string' && b.name.trim()
          ? b.name.trim().slice(0, 60)
          : (path.split('/').pop() || (got.kind === 'video' ? '素材片段' : got.kind === 'audio' ? '素材音频' : '素材图片'))
        return json(res, mediaAssets.create({ kind: got.kind, name, path, tags, folderId, ...src, ownerSub: me.sub }), 201)
      }

      /** 往已有的一件里加条目（「保存到素材库 → 添加到已有素材」） */
      if (method === 'POST' && seg[2] && seg[3] === 'items' && !seg[4]) {
        const m = mediaAssets.get(seg[2])
        if (!mine(m, me)) return json(res, { error: '素材不存在' }, 404)
        const b = await readJson<{ items?: unknown }>(req)
        const items = cleanItems(b.items)
        if (isErr(items)) return json(res, items, 400)
        if (m!.items.length + items.length > 50) return json(res, { error: '一件素材最多 50 条' }, 400)
        return json(res, mediaAssets.update(m!.id, { items: [...m!.items, ...items] }))
      }

      if (method === 'PATCH' && seg[2] && !seg[3]) {
        const m = mediaAssets.get(seg[2])
        if (!mine(m, me)) return json(res, { error: '素材不存在' }, 404)
        const b = await readJson<{ name?: unknown; folderId?: unknown; tags?: unknown }>(req)
        const patch: { name?: string; folderId?: string | null; tags?: string[] } = {}
        if (typeof b.name === 'string') {
          const n = b.name.trim()
          if (!n) return json(res, { error: '素材名不能为空' }, 400)
          patch.name = n.slice(0, 60)
        }
        // 传 null / 空串 / root 都是「挪回待分类」，这三种写法调用方都可能发
        if (b.folderId !== undefined) {
          const f = folderOf(b.folderId)
          if (isErr(f)) return json(res, f, f.error === '文件夹不存在' ? 404 : 400)
          patch.folderId = f
        }
        // 标签是整份覆盖
        if (b.tags !== undefined) {
          const t = cleanTags(b.tags)
          if (isErr(t)) return json(res, t, 400)
          patch.tags = t
        }
        return json(res, mediaAssets.update(m!.id, patch))
      }

      /**
       * 从库里移出去。**盘上的文件一个字节都不动** ——
       * 素材库存的是路径不是副本，那个文件还是某条产物的成品、或者用户传上来的原件，
       * 真删了等于把画布上那张卡也弄花。这跟「删资产不删定妆照」是同一条道理。
       */
      if (method === 'DELETE' && seg[2] && !seg[3]) {
        const m = mediaAssets.get(seg[2])
        if (!mine(m, me)) return json(res, { error: '素材不存在' }, 404)
        mediaAssets.remove(m!.id)
        return json(res, { deleted: m!.id, fileKept: true })
      }
    }

    if (seg[1] === 'assets') {
      if (method === 'GET' && !seg[2]) {
        const filmId = url.searchParams.get('filmId')
        const shared = url.searchParams.get('shared') === '1'
        const manage = url.searchParams.get('manage') === '1'
        let list: Asset[]
        if (shared) {
          list = assets.shared(undefined, scopeOf(me))
        } else if (filmId) {
          const film = films.get(filmId)
          if (!film || !mine(film, me)) return json(res, { error: '影片不存在' }, 404)
          list = assets.list(undefined, filmScope(film))
        } else if (manage) {
          // 账号级资产墙是人主动打开的管理面，不是项目默认上下文。
          list = assets.list(undefined, scopeOf(me, wantsAll(url)))
        } else {
          return json(res, { error: '要查看项目资产请带 filmId；要明确打开共享库带 shared=1' }, 400)
        }
        // 每个资产带上它的定妆照任务（见 jobView）。一次查完再分组，不要 N+1 ——
        // 这条是别人的 AI 轮询得最勤的一条
        const jobs = artifacts.forAssets(list.map((a) => a.id))
        return json(res, list.map((a) => {
          const u = a.ownerSub && a.ownerSub !== me.sub ? users.get(a.ownerSub) : null
          return {
            ...a,
            ...assetOriginView(a),
            owner: u ? { sub: u.sub, name: u.name || u.username || u.sub.slice(0, 8) } : null,
            portraits: (jobs.get(a.id) ?? []).map(jobView),
          }
        }))
      }

      /**
       * GET /api/assets/:id —— 单个资产，带它的定妆照任务。
       *
       * 补这条是因为 `POST .../portrait` 回 202 之后，调用方**没有一处可看**：
       * 只能整表拉一遍资产、自己挑出那一个，再对着 `refImages` 的长度猜。
       * 猜不出「在跑」和「跑砸了」的区别 —— 后者 `refImages` 也不会变。
       *
       * 现在 202 的响应体里直接写着这条 URL，轮它就行。
       */
      if (method === 'GET' && seg[2] && !seg[3]) {
        const a = myAsset(seg[2])
        if (!a) return json(res, { error: '资产不存在' }, 404)
        const filmId = url.searchParams.get('filmId')
        if (filmId) {
          const film = films.get(filmId)
          if (!film || !mine(film, me)) return json(res, { error: '影片不存在' }, 404)
          if (!assets.list(undefined, filmScope(film)).some((x) => x.id === a.id)) {
            return json(res, { error: '该资产不在这个项目里；共享资产要先显式导入' }, 404)
          }
        } else if (url.searchParams.get('manage') !== '1') {
          return json(res, { error: '请带 filmId；账号级管理请明确带 manage=1' }, 400)
        }
        return json(res, { ...a, ...assetOriginView(a), portraits: artifacts.forAsset(a.id).map(jobView) })
      }

      /**
       * POST /api/assets —— 建资产。
       *
       * 以前只有 CLI 能建，等于别人的 AI 拿着令牌连第一步都迈不出去 ——
       * 而「先建资产再谈分镜」是这套工具的第一条规矩。
      */
      if (method === 'POST' && !seg[2]) {
        const b = await readJson<{ kind?: unknown; name?: unknown; description?: unknown; filmId?: unknown }>(req)
        const filmId = typeof b.filmId === 'string' ? b.filmId : ''
        const film = filmId ? films.get(filmId) : null
        if (!film || !mine(film, me)) return json(res, { error: '建资产必须指定当前 filmId' }, 400)
        const kind = String(b.kind ?? '')
        if (!ASSET_KINDS.includes(kind as AssetKind)) {
          return json(res, { error: `kind 只能是 ${ASSET_KINDS.join(' / ')}` }, 400)
        }
        const name = typeof b.name === 'string' ? b.name.trim() : ''
        if (!name) return json(res, { error: '资产名不能为空' }, 400)
        if (name.length > 40) return json(res, { error: '资产名最长 40 个字' }, 400)
        // 名字是分镜引用资产的钥匙，重名只在当前项目里算；别的项目可以有自己的同名角色。
        if (assets.byName(name, filmScope(film))) {
          return json(res, { error: `已经有一个叫「${name}」的资产了` }, 409)
        }
        return json(res, assets.create({
          kind: kind as AssetKind,
          name,
          description: typeof b.description === 'string' ? b.description.trim().slice(0, 2000) : '',
          ownerSub: film.ownerSub ?? me.sub,
          filmId: film.id,
        }), 201)
      }

      if (method === 'PATCH' && seg[2] && !seg[3]) {
        const a = myAsset(seg[2])
        if (!a) return json(res, { error: '资产不存在' }, 404)
        const b = await readJson<{ name?: unknown; description?: unknown; refImages?: unknown; filmId?: unknown; shared?: unknown }>(req)
        const requestedFilmId = typeof b.filmId === 'string' ? b.filmId : (url.searchParams.get('filmId') ?? '')
        const film = requestedFilmId ? films.get(requestedFilmId) : null
        if (requestedFilmId && (!film || !mine(film, me))) return json(res, { error: '影片不存在' }, 404)
        if (!requestedFilmId && url.searchParams.get('manage') !== '1') {
          return json(res, { error: '修改项目资产必须带 filmId；账号级管理请明确带 manage=1' }, 400)
        }
        if (film && !assets.list(undefined, filmScope(film)).some((x) => x.id === a.id)) {
          return json(res, { error: '该资产不在这个项目里' }, 404)
        }
        const mutationFilmId = film?.id ?? a.filmId ?? assets.references(a.id).find((r) => r.source)?.filmId ?? ''
        const blocked = mutationFilmId ? assets.mutationBlock(a.id, mutationFilmId) : null
        if (blocked) {
          return json(res, { error: blocked, action: '只解除当前项目引用请调用 POST /api/assets/<id>/detach' }, 409)
        }
        const patch: { name?: string; description?: string; refImages?: string[]; shared?: number } = {}
        if (typeof b.name === 'string') {
          const n = b.name.trim()
          if (!n) return json(res, { error: '资产名不能为空' }, 400)
          const dup = film ? assets.byName(n, filmScope(film)) : assets.byName(n, scopeOf(me))
          if (dup && dup.id !== a.id) return json(res, { error: `已经有一个叫「${n}」的资产了` }, 409)
          patch.name = n.slice(0, 40)
        }
        if (typeof b.description === 'string') patch.description = b.description.trim().slice(0, 2000)
        if (typeof b.shared === 'boolean') {
          if (film && a.filmId !== film.id) return json(res, { error: '只有来源项目能修改共享状态' }, 409)
          patch.shared = b.shared ? 1 : 0
        }
        /**
         * 参考图。这是「用户自己的图」进到管线里的**唯一入口** ——
         * 在这之前 `refImages` 只有定妆照那条路能写（`generatePortrait` 生成完自己登记），
         * 也就是说用户手上那张真人照、那张产品图，没有任何办法变成这个角色的长相依据。
         *
         * 整列替换而不是追加：AI 拿到的是当前值，改完整个送回来最直白，
         * 追加语义会让「删掉一张」变成一件没有接口能做的事。传 `[]` 就是清空。
         * 每一条都过 `safeRef`，取不到的直接拒 —— 参考图静悄悄少一张，
         * 结果是脸不像，而没有人会想到去查是这里丢的。
         */
        if (b.refImages !== undefined) {
          if (!Array.isArray(b.refImages)) return json(res, { error: 'refImages 要是一个路径数组' }, 400)
          if (b.refImages.length > 8) return json(res, { error: '一个资产最多挂 8 张参考图' }, 400)
          const refs: string[] = []
          for (const p of b.refImages) {
            const ok = safeRef(p, me)
            if (!ok) return json(res, { error: `参考图路径不可用：${String(p)}。先 POST /api/uploads 传上来，用它返回的 path` }, 400)
            refs.push(ok)
          }
          patch.refImages = refs
        }
        return json(res, assets.update(a.id, patch))
      }

      /** 共享资产显式导入为目标项目自己的副本，源项目之后怎么改都不会串进来。 */
      if (method === 'POST' && seg[2] && seg[3] === 'import') {
        const src = myAsset(seg[2])
        if (!src || src.shared !== 1) return json(res, { error: '共享资产不存在' }, 404)
        const b = await readJson<{ filmId?: unknown }>(req)
        const film = typeof b.filmId === 'string' ? films.get(b.filmId) : null
        if (!film || !mine(film, me)) return json(res, { error: '导入必须指定当前 filmId' }, 400)
        try {
          const made = assets.importShared(src.id, film.id, film.ownerSub ?? me.sub)
          return json(res, { ...made, ...assetOriginView(made) }, 201)
        } catch (e) {
          return json(res, { error: e instanceof Error ? e.message : String(e) }, 409)
        }
      }

      /** 纠错只断当前项目引用，绝不改源资产描述或参考图。 */
      if (method === 'POST' && seg[2] && seg[3] === 'detach') {
        const a = myAsset(seg[2])
        if (!a) return json(res, { error: '资产不存在' }, 404)
        const b = await readJson<{ filmId?: unknown }>(req)
        const film = typeof b.filmId === 'string' ? films.get(b.filmId) : null
        if (!film || !mine(film, me)) return json(res, { error: '解除引用必须指定当前 filmId' }, 400)
        if (!assets.list(undefined, filmScope(film)).some((x) => x.id === a.id)) {
          return json(res, { error: '该资产没有被这个项目使用' }, 404)
        }
        return json(res, { asset: a.name, detached: detachAssetFromFilm(film.id, a.id), sourceAssetChanged: false })
      }

      /**
       * DELETE /api/assets/:id —— 建错了要能删。
       *
       * 还被分镜引用着就拦住并说明是哪几镜：删了之后那些镜头的提示词会静悄悄少一块，
       * 比报错难查得多。磁盘上的定妆照照旧不删 —— 那是真花过钱的东西。
       */
      if (method === 'DELETE' && seg[2] && !seg[3]) {
        const a = myAsset(seg[2])
        if (!a) return json(res, { error: '资产不存在' }, 404)
        const requestedFilmId = url.searchParams.get('filmId') ?? ''
        const film = requestedFilmId ? films.get(requestedFilmId) : null
        if (requestedFilmId && (!film || !mine(film, me))) return json(res, { error: '影片不存在' }, 404)
        if (!requestedFilmId && url.searchParams.get('manage') !== '1') {
          return json(res, { error: '删除项目资产必须带 filmId；账号级管理请明确带 manage=1' }, 400)
        }
        if (film && !assets.list(undefined, filmScope(film)).some((x) => x.id === a.id)) {
          return json(res, { error: '该资产不在这个项目里' }, 404)
        }
        const mutationFilmId = film?.id ?? a.filmId ?? assets.references(a.id).find((r) => r.source)?.filmId ?? ''
        const blocked = mutationFilmId ? assets.mutationBlock(a.id, mutationFilmId) : null
        if (blocked) return json(res, { error: blocked, action: '只解除当前项目引用请调用 detach' }, 409)
        // 这里**故意不带作用域**：这是完整性检查，不是列表。哪怕引用它的是别人的片子，
        // 删掉照样会让那几镜的提示词静悄悄少一块 —— 看不见的引用才是最难查的那种。
        const used = films.list().flatMap((f) =>
          shots.list(f.id)
            .filter((s) => s.characterIds.includes(a.id) || s.locationId === a.id || s.propIds.includes(a.id))
            .map((s) => `${f.title} 第${s.shotNumber}镜`))
        const styled = films.list().filter((f) => f.styleAssetId === a.id).map((f) => `${f.title} 全片`)
        const refs = [...used, ...styled]
        if (refs.length) return json(res, { error: `还被引用着：${refs.join('、')}`, refs }, 409)
        assets.remove(a.id)
        return json(res, { deleted: a.id })
      }

      if (method === 'POST' && seg[2] && seg[3] === 'portrait') {
        const a = myAsset(seg[2])
        if (!a) return json(res, { error: '资产不存在' }, 404)
        // 定妆照不属于任何影片，所以模型只能在这一次调用里指定；不传就用网关的默认
        const b = await readJson<{ model?: unknown; filmId?: unknown }>(req)
        const requestedFilmId = typeof b.filmId === 'string' ? b.filmId : (url.searchParams.get('filmId') ?? '')
        const film = requestedFilmId ? films.get(requestedFilmId) : null
        if (requestedFilmId && (!film || !mine(film, me))) return json(res, { error: '影片不存在' }, 404)
        if (!requestedFilmId && url.searchParams.get('manage') !== '1') {
          return json(res, { error: '生成项目资产必须带 filmId；账号级管理请明确带 manage=1' }, 400)
        }
        if (film && !assets.list(undefined, filmScope(film)).some((x) => x.id === a.id)) {
          return json(res, { error: '该资产不在这个项目里' }, 404)
        }
        const mutationFilmId = film?.id ?? a.filmId ?? assets.references(a.id).find((r) => r.source)?.filmId ?? ''
        const blocked = mutationFilmId ? assets.mutationBlock(a.id, mutationFilmId) : null
        if (blocked) return json(res, { error: blocked }, 409)
        const mods = await checkModels({ imageModel: b.model }, { hidden: isHidden })
        if ('error' in mods) return json(res, { error: mods.error }, 400)
        /*
         * 闸挪到读完 body 之后 —— 不读完不知道跑的是哪个模型，也就报不出价。
         * 不传 model 时 `generatePortrait` 现挑 `portraitModel()`（可用图片模型里最贵的那个），
         * 这儿必须照它挑一遍：照默认模型报价会报低，而定妆照恰恰是最贵的那档图。
         */
        const pd = await discover().catch(() => null)
        const pModel = mods.patch.imageModel ?? (pd ? await portraitModel('gemini-3-pro-image', (id) => isHidden('image', id)).catch(() => '') : '')
        const gate = canSpend(me, pd && pModel ? imagePoints(pd, pModel) : null)
        if (!gate.ok) return json(res, { error: gate.reason, need: gate.need ?? null, needTopUp: true }, 402)
        /*
         * 202 得**带着下一步去哪儿看**。
         *
         * 光回 `{accepted:true}` 的时候，调用方只知道「收到了」，接下来它会盯 `refImages`——
         * 而失败根本不动那个字段，于是它盯到天荒地老。`poll` 这条 URL 指到上面那个
         * 单资产接口，`portraits[]` 里有 status 和 error，成没成、为什么没成，一眼看得见。
         *
         * `replayed` 那条也要带：幂等键重放不是「没提交」，是「上一发还在跑」，
         * 同样得告诉它去哪儿看，否则重放会被误当成失败再点一次 —— 那就是重复下单。
         */
        const poll = `GET /api/assets/${a.id}?${film ? `filmId=${encodeURIComponent(film.id)}` : 'manage=1'}`
        if (!firstTime(req, me.sub)) return json(res, { accepted: true, replayed: true, asset: a.id, poll }, 202)
        const task = generatePortrait(a.id, { userId: me.sub, model: mods.patch.imageModel })
        background('portrait', task)
        // 带 ?wait= 就等到终态再回（见 waitMs）。等不到照旧回 202，任务在后台接着跑
        const ms = waitMs(url)
        if (ms) {
          const done = await raceWait(task, ms).catch((err: unknown) => {
            throw new Error(`${err instanceof Error ? err.message : String(err)}（这一发的下落去 ${poll} 查）`)
          })
          // 资产要重取一遍：refImages 是这一发落盘时挂上去的，手里这份 a 还是旧的
          if (done) return json(res, { artifact: jobView(done), asset: assets.get(a.id) })
        }
        return json(res, { accepted: true, asset: a.id, poll }, 202)
      }
    }

    /**
     * 画布右栏那个 Agent。
     *
     * 用户自带 AI 的那条路（`/skill.md` + Bearer）照旧留着，
     * 同时给没自带的人做这一条（2026-08-13）。两条并存，不是替换。
     *
     * 工具全在服务端，实现在 `domain/agent.ts`。
     */
    if (seg[1] === 'agent') {
      /** 会话守卫。同 `myFilm`：不是你的就 404，403 等于确认这条 id 存在 */
      const mySession = (raw: string | undefined) => {
        const s = raw ? agentSessions.get(decodeURIComponent(raw)) : null
        return s && (me.role === 'owner' || s.ownerSub === me.sub) ? s : null
      }
      /** 浏览器只传路径；正文、归属和当前版本一律在 runAgent 里按会话的 filmId 重取。 */
      const fileRefsOf = (raw: unknown): string[] => Array.isArray(raw)
        ? [...new Set(raw.filter((x): x is string => typeof x === 'string')
          .map((x) => x.trim()).filter(Boolean))].slice(0, 5)
        : []

      /* 这儿原来写的是「只发免费/付费那枚标，钱的事归账单页」。2026-09-17 用户要求在输入区
         直接看见这条对话累计花了多少，于是开一个口子——**只开这一个数，而且只是他自己的账**：
         `spentPoints` = 这条会话已结算的扣点之和，跟账单页同一张表、同一个口径。
         `agent_sessions.points`（成本折算、不含加价、免费档也照记）仍然照旧剥掉，
         它和用户真被扣的差 2 倍多，发出去就是假账。见 agent-billing.ts 的 `spent()`。 */
      /* 会话下发的形状。上下文余量环要 ctxTokens + compressionThresholdTokens：
         前者是上一轮真送进去多少，后者由模型窗口（中转 tags 的 windowFromTags）乘压缩比例得出。
         模型窗口拿不到，`ctxWindow` 就发 null，**前端改成报绝对 token 数、不画百分比**
         （阈值那一格照发，但它是退出来的，只喂压缩不喂环 —— 见 agentContextWindowFallback）。 */
      const shown = (s: AgentSession) => {
        // 会话自己存了就用它（那是上一轮真回包的窗口）；没存过退回这位助手底座的
        const persona = agentOf(s.model, s.groupName)
        const ctxWindow = s.ctxWindow > 0
          ? s.ctxWindow
          : cachedContextWindow(persona.model, persona.groupName)
        const compressionThresholdTokens = agentCompressionThresholdTokens(ctxWindow ?? 0, persona.model, persona.groupName)
        /* **型号不出接口**，换成名字（规矩 9）。剥的是 `model` 这一格 ——
           `{...s}` 会把整行原样发出去，包括它。所有者也不需要型号：
           他要的是「这条会话归谁跑」，那是名字。 */
        const { model, groupName, points, ...rest } = s
        // 会话级 Skill：导演 + 10-15 起的文字型（输入框右上角那排胶囊，kind 给前端分「导演 / Skill」两种说法）
        const guidanceSkills = agentSessionGuidance.ids(s.id).flatMap((id) => {
          const skill = skills.get(id)
          return skill?.kind === 'guidance' || skill?.kind === 'text'
            ? [{ id: skill.id, slug: skill.slug, name: skill.name, kind: skill.kind }]
            : []
        })
        const base = {
          ...rest, agentName: persona.name, agentBadge: persona.badge, agentTag: persona.tag, agentCertified: persona.certified, agentLocked: persona.certified && !isCertified(me), chargeEnabled: false, billingMode: 'provider', ctxWindow, compressionThresholdTokens, guidanceSkills,
          spentPoints: agentCharges.spent(s.id),
          // 悬停助手那颗钮看「这条线什么价」。同样是含加价的口径，取法见 agentRateCard
          rate: agentRateCard(persona.model, persona.groupName),
          // 剧本创作会话：模式（原创 / 改编）、绑的剧本节点、检查点。前端靠它画模式钮、空态、芯片
          screenplay: screenplayShown(s.id),
          // 导演分镜会话：挂的是哪位导演角色（前端画头部那枚头像、模式钮写「导演分镜」）
          director: (() => {
            const d = directorShown(s.id, me.sub)
            if (!d) return null
            // 「选择剧本模型」当前那一位（同 screenplayShown；老会话对不上就当默认那位）
            return { ...d, scriptModel: scriptModelKey(s.model, s.groupName) }
          })(),
        }
        return base
      }

      /**
       * 「偏好」（对话面板头部那颗，domain/user-prefs.ts）。一个账号一份。
       * 存之前对着**他在画布上看得到的同一份清单**校：助手要他进得去，模型要没停用、他够格，
       * 清晰度要是这个视频模型报的档。空串 = 跟默认。
       */
      if (seg[2] === 'prefs' && !seg[3]) {
        if (method === 'GET') return json(res, userPrefs.get(me.sub))
        if (method === 'PUT') {
          const b = await readJson<Record<string, unknown>>(req)
          const s = (k: string) => (typeof b[k] === 'string' ? (b[k] as string).trim() : '')
          /* autonomy 是全局的（user-prefs.ts 那一格）：不认的值当没设，不报错 —— 老前端存偏好时不带它 */
          const au = s('autonomy')
          const next = { agent: s('agent'), image: s('image'), video: s('video'), resolution: s('resolution'), auto: b.auto !== false,
            autonomy: (au === 'high' || au === 'balanced' || au === 'low' ? au : '') as '' | 'high' | 'balanced' | 'low' }
          if (next.agent) {
            const a = agentList().find((x) => x.id === next.agent)
            if (!a) return json(res, { error: '没有这位助手' }, 400)
            if (!agentAllowed(me, a.model, a.groupName)) return json(res, { error: agentAccessError(me, a.model, a.groupName) }, 403)
          }
          if (next.image || next.video) {
            const d = await discover()
            const iCert = isCertified(me)
            const pick = (scene: Scene, list: { id: string }[], id: string) => {
              const m = decorate(scene, list).find((x) => x.id === id)
              if (!m) return '这个模型不在清单里（可能已停用）'
              if (m.certified && !iCert) return CERTIFIED_ONLY
              return ''
            }
            const bad = (next.image && pick('image', d.imageModels, next.image)) || (next.video && pick('video', d.videoModels, next.video))
            if (bad) return json(res, { error: bad }, 400)
            if (next.video) {
              const res0 = (d.videoModels.find((m) => m.id === next.video)?.resolutions ?? []).map(String)
              if (next.resolution && !res0.includes(next.resolution)) return json(res, { error: '这个模型没有这一档清晰度' }, 400)
            }
          }
          if (!next.video) next.resolution = ''
          return json(res, userPrefs.set(me.sub, next))
        }
        return json(res, { error: '不支持的方法' }, 405)
      }

      if (seg[2] === 'sessions' && !seg[3]) {
        if (method === 'GET') {
          const filmId = url.searchParams.get('filmId')
          if (!filmId) return json(res, { error: '要带 filmId' }, 400)
          if (!myFilm(filmId)) return json(res, { error: '影片不存在' }, 404)
          return json(res, agentSessions.listByFilm(me.sub, filmId)
            .filter((s) => agentAllowed(me, s.model, s.groupName)).map(shown))
        }
        if (method === 'POST') {
          const b = await readJson<{ filmId?: unknown; agent?: unknown; canvasId?: unknown; screenplay?: unknown; director?: unknown; scriptModel?: unknown; screenplayNodeId?: unknown }>(req)
          const filmId = typeof b.filmId === 'string' ? b.filmId : ''
          if (!filmId || !myFilm(filmId)) return json(res, { error: '影片不存在' }, 404)
          /* 「偏好」（domain/user-prefs.ts）：这一次没点名哪位，就用他偏好里那位。
             偏好里那位他现在进不去（认证名单权限变化）就当没配 —— 不能因为一条旧偏好把开对话拦成 402 */
          const prefs = userPrefs.get(me.sub)
          const prefAgent = agentList().find((a) => a.id === prefs.agent && agentAllowed(me, a.model, a.groupName))
          /* 让谁跑：前端传**名字**，这儿查型号（型号不进浏览器，见 specs 那段）。
             名字不认识就传空 = 跟默认那位走，不报错 ——
             清单是环境变量说了算的，用户手上那个页面可能比它旧。 */
          const picked = typeof b.agent === 'string'
            ? agentList().find((a) => a.name === b.agent)
            : prefAgent
          /* 剧本创作那一支不看「让谁跑」，看「选择剧本模型」（2026-09-30，剧本创作只露那一颗）。
             导演分镜也是这一颗（输入栏同样只有「选择剧本模型」）。
             传的是助手 id（2026-10-08 起这颗的清单就是后台助手那一批），不认识就跟偏好、再跟默认那位走；
             认证名单权限走下面同一道 agentAllowed，和自由创作一个口径 */
          const scriptPick = b.screenplay === 'create' || b.screenplay === 'adapt' || (b.director && typeof b.director === 'object')
            ? (agentList().find((a) => a.id === b.scriptModel) ?? prefAgent ?? agentOf())
            : undefined
          const route = scriptPick ? { model: scriptPick.model, groupName: scriptPick.groupName } : picked
          const selected = route ? agentPersonaFor(route.model, route.groupName) : agentOf()
          if (!agentAllowed(me, selected.model, selected.groupName)) {
            return json(res, {
              error: agentAccessError(me, selected.model, selected.groupName),
              agent: selected.name,
            }, 403)
          }
          const canvasId = typeof b.canvasId === 'string' && b.canvasId ? b.canvasId : null
          if (canvasId) {
            const canvas = canvases.get(canvasId)
            if (!canvas || canvas.filmId !== filmId) return json(res, { error: '画布不属于该工程' }, 400)
          }
          const created = agentSessions.create(
            me.sub, filmId, '', route?.model ?? '', route?.groupName ?? '',
          )
          if (canvasId) agentSessions.patch(created.id, { canvasId })
          // 偏好里关了自动生成：新会话起手就是手动档（建表默认是自动，见 agentSessions.create）
          if (!prefs.auto) agentSessions.patch(created.id, { autoSpend: 0 })
          // 剧本创作会话（输入框左下「剧本创作 › 原创剧本 / 故事改编」）。剧本节点等第一句话发出去才建
          if (b.screenplay === 'create' || b.screenplay === 'adapt') {
            screenplaySessions.create(created.id, filmId, b.screenplay)
            /* 带着剧本卡来的（从卡上「编辑」进来、找不到关联对话）：绑到那部已有作品上，不新建作品（2026-10-12） */
            if (typeof b.screenplayNodeId === 'string' && b.screenplayNodeId) bindScreenplayWork(created.id, b.screenplayNodeId)
          }
          // 导演分镜会话（模式菜单「导演分镜」）：body.director = 开局选的导演角色 id
          else if (b.director && typeof b.director === 'object') startDirectorSession(created.id, filmId, me.sub, (b.director as { roleId?: unknown }).roleId)
          /* 出图出片的那条（自由创作）拍一份模型偏好的快照：之后他改偏好，这一条不跟着变。
             剧本 / 导演会话不出图不出片，用不上；它们交给自由创作时开的那一条会拍自己的 */
          else sessionPrefs.snapshot(created.id, prefs)
          return json(res, shown(agentSessions.get(created.id) ?? created))
        }
      }

      if (seg[2] === 'sessions' && seg[3]) {
        const s = mySession(seg[3])
        if (!s) return json(res, { error: '会话不存在' }, 404)
        if (!agentAllowed(me, s.model, s.groupName)) {
          return json(res, {
            error: agentAccessError(me, s.model, s.groupName),
          }, 403)
        }

        /**
         * 会话本体 + 全部消息。刷新页面之后左边那条对话就是从这儿重建的。
         *
         * 两处裁剪，都是给人看的那一面在裁：
         * · `items` 一栏根本不出去 —— 那是喂模型的原文，一条 read_canvas 就几十 KB；
         * · 只调了工具、一个字没说的那些 assistant 行要滤掉，
         *   否则重建出来的对话里全是空气泡（实测 12 条里有 3 条是空的）。
         */
        if (method === 'GET' && !seg[4]) {
          // 原消息流断掉以后，这个 GET 就是浏览器的自动重连心跳。
          agentRuns.touch(s.id)
          // 断线超过宽限会先暂停内存执行；用户哪怕几小时后回来，也在这里自动接棒。
          if (s.status === 'running' && !agentRuns.has(s.id)) resumeAgentSession(s)
          /*
           * ?brief=1 —— 只要会话行，不要那一页消息。
           *
           * 用在**切走之后仍在跑的那几条**上（2026-09-01 起同一个人可以并发跑）：
           * 浏览器得替它们续租，而续租的心跳就是上面那句 touch。
           * 整页消息最多 200 行 / 250K 字符，为了续租每十几秒拉一次那个，
           * 等于按秒烧公网带宽 —— 而界面上这条会话此刻一个字都不显示，
           * 要的只有 status（跑完了没有）和标题。
           */
          if (url.searchParams.get('brief') === '1') return json(res, { session: shown(s) })
          /*
           * ?status=1 —— 给用户自己的 AI 的简明进度（get_agent_status）。
           * 它把活交给画布助手（POST …/message 带 detach:true）以后就靠轮询这一条：在不在跑、最后说了什么、
           * 有没有等用户回答的问题（回答就是再发一句 message）、有没有等确认的花钱卡（confirm 带 confirmationId）、最近几步做了什么。
           * 整页消息那一路是给浏览器重建对话的，太大也太细；这儿只摘它要判断「下一步干什么」的那几样，判据和浏览器回放同一份库。
           */
          if (url.searchParams.get('status') === '1') {
            const rows = agentMessages.list(s.id, s.filmId)
            const lastUser = rows.findLastIndex((m) => m.role === 'user')
            const after = rows.slice(lastUser + 1)
            const reply = [...after].reverse().find((m) => m.role === 'assistant' && m.text.trim())
            const asked = [...after].reverse().map((m) => (m.role === 'tool' ? askInText(m.text) : null)).find(Boolean) ?? null
            const steps = after.filter((m) => m.role === 'tool' && !m.text.startsWith('［系统］'))
              .slice(-8).map((m) => m.text.replace(/\s+/g, ' ').slice(0, 160))
            return json(res, {
              session: shown(s),
              running: s.status === 'running',
              autoGenerate: s.autoSpend === 1,
              reply: reply ? reply.text.slice(0, 2000) : null,
              question: asked,
              approvals: deliveries.approvals(s.id),
              steps,
            })
          }
          const rawBefore = Number(url.searchParams.get('beforeSeq') ?? 0)
          const beforeSeq = Number.isSafeInteger(rawBefore) && rawBefore > 0 ? rawBefore : null
          const paged = beforeSeq !== null || url.searchParams.get('tail') === '1'
          const page = agentMessages.displayPage(
            s.id, beforeSeq, paged ? AGENT_HISTORY_PAGE_ROWS : -1, paged ? AGENT_HISTORY_PAGE_CHARS : Infinity, s.filmId,
          )
          // 是不是剧本会话，整条只问一次（原来每条工具行都查一次库；全量之后一次打开要过两千多条工具行）
          const isScreenplay = Boolean(screenplaySessions.get(s.id))
          return json(res, {
            session: shown(s),
            approvals: deliveries.approvals(s.id),
            messages: page.items
              /* 「［系统］…」那几行是交付层写给模型的提醒（文件没读回、确认之后的结果回灌），不是工具步骤。
                 确认之后的那一条改写成「工具名 → 结果」的样子，照普通工具行回放（名字、产物数、缩略图都认得）；
                 其余提醒不给人看 —— 原来整句连 JSON 原样当工具行画，还被算进折叠标题里 */
              .flatMap((m) => {
                if (m.role !== 'tool' || !m.text.startsWith('［系统］')) return [m]
                const hit = /^［系统］用户确认后执行了 ([a-z_]+)，结果：/.exec(m.text)
                return hit ? [{ ...m, text: hit[1] + ' → ' + m.text.slice(hit[0].length) }] : []
              })
              .map((m) => {
                /*
                 * 她停下来问人的那一步，问句跟着回放一起回去 —— 同下面 arts 那条的道理：
                 * 只剩函数名的话，翻回这条会话看到的是一行「已完成 ask_human」，
                 * **问题本身没了**，而会话很可能就停在等他回话上。
                 * 摘的规则和为什么摘在服务端，都在 domain/agent.ts 的 askInText。
                 */
                let ask = m.role === 'tool' ? (askInText(m.text) ?? skillAssistAskFromItems(m.text.split(' →')[0]!, m.items)) : null
                if (ask && (!ask.options?.length || (ask.tool === 'ask_human' && !ask.form))) {
                  // 工具摘要可能截断；完整的旧选项在原始调用参数里，按 call_id 对齐。
                  try {
                    const outputs = typeof m.items === 'string' ? JSON.parse(m.items) : m.items
                    const callId = outputs?.find((x: { type: string }) => x.type === 'function_call_output')?.call_id
                    if (callId) {
                      const calls = db.prepare("SELECT items FROM agent_messages WHERE sessionId=? AND filmId IS ? AND seq<? AND role='assistant' ORDER BY seq DESC LIMIT 20").all(s.id, s.filmId, m.seq)
                      for (const call of calls) {
                        const restored = askFromCallItems(call.items, callId)
                        if (restored) { ask = restored; break }
                      }
                    }
                  } catch { /* 无法恢复的旧数据仍保留问句，允许手动回复。 */ }
                }
                const fail = m.role === 'tool' ? failInText(m.text) : null
                /* 软失败（domain/agent.ts 的 softFailOf）：被退回、什么都没改、助手能改了再做 —— 回放也不标红（10-19 用户：别让人看着像 bug） */
                const soft = Boolean(fail) && m.text.includes('"未执行":true') && m.text.includes('"可修正":true')
                const fileRef = m.role === 'tool' ? decodeAgentFileReference(m.text) : null
                const failureMessage = m.role === 'tool' && !soft ? toolFailureFromItems(m.text.split(' →')[0]!, m.items) : undefined
                return {
                  id: m.id, seq: m.seq, role: m.role, at: m.createdAt,
                  ...(failureMessage ? { failureMessage } : {}),
                  ...(soft ? { soft: true } : {}),
                  /*
                   * 工具那几行只留个名字，结果原文不回放 —— 人要看的是画布，不是 JSON。
                   *
                   * 一个例外：手动模式下弹了确认卡、人没点，存下来的那条也是 `run_node → …`。
                   * 只截名字的话，翻旧记录看到的是「在跑节点」—— 明明一分钱没花，
                   * 历史里却写着它跑了。这正是 domain/agent.ts 里那段措辞硬规矩要防的事，
                   * 在回放这一侧同样得防。卡本身不落库（点过就没了），所以这儿补一句话。
                   *
                   * 第二个例外，2026-09-03 补：**失败的那几行**。原来一律截成函数名，
                   * 于是刷新一次，「已完成画布改动 · 出错：ops 是空的」就洗成了
                   * 干净的「已完成画布改动」—— 历史比现场还假。理由和摘法在 failInText。
                   */
                  /* 摘要那条**不摊全文**：它是给模型看的交接说明，不是给人读的。
                     翻旧记录时人该看到的是「这儿压过一次」。 */
                  text: m.role === 'summary'
                    ? '已压缩上下文'
                    : m.role === 'tool'
                      ? (fileRef ? `已读取文件：${fileRef.path}` : m.text.split(' →')[0]!)
                        + (m.text.includes('还没跑') ? '（等你确认，没跑）' : '')
                        + (fail && !soft ? '（未完成）' : '')
                      : m.role === 'assistant' ? publicAgentMessage(m.text) : m.text,
                  /*
                   * 那一步跑出来的东西，跟着历史一起回去 —— 否则刷新一次页面，
                   * 对话里所有缩略图就都没了，而它们正是这条会话最值钱的部分。
                   * 上面刚把结果原文截成了函数名，所以要在**截之前**从原文里摘产物 id。
                   * 摘不到就是空数组，前端那一排整条不占位。
                   */
                  ...(m.role === 'tool' && s.filmId
                    ? { arts: artifactsByIds(artifactIdsInText(m.text), s.filmId) }
                    : {}),
                  // 这一步落成了几件（进度行按产物数拼，同现场那一发的 count / fail）
                  ...(m.role === 'tool' && !fail ? countInText(m.text) : {}),
                  // 提示词卡同理：从落库的 function_call_output 里恢复（那行文本被截了 500 字，卡装不下）
                  ...(m.role === 'tool'
                    ? (() => { const c = promptCardsFromItems(m.text.split(' →')[0]!, m.items); return c.length ? { cards: c } : {} })()
                    : {}),
                  // Skill 助手交的草稿卡（和卡下面那段话），同上
                  ...(m.role === 'tool'
                    ? (() => { const d = skillDraftFromItems(m.text.split(' →')[0]!, m.items); return d ? { skillDraft: d } : {} })()
                    : {}),
                  // 联网搜索那一块（问的什么 + 出处），同上从落库的返回值里摘
                  ...(m.role === 'tool'
                    ? (() => { const w = webSearchFromItems(m.text.split(' →')[0]!, m.items); return w ? { search: w } : {} })()
                    : {}),
                  // 剧本创作的文件卡（「创作文本已保存」下面那张），同样从落库的返回值里摘
                  ...(m.role === 'tool' && isScreenplay
                    ? (() => {
                      try {
                        const items = typeof m.items === 'string' ? JSON.parse(m.items) : m.items
                        const o = Array.isArray(items) ? items.find((x: { type?: string }) => x?.type === 'function_call_output') : null
                        const f = o ? screenplayFileCards(s.id, m.text.split(' →')[0]!, JSON.parse(String(o.output))) : []
                        return f.length ? { files: f } : {}
                      } catch { return {} }
                    })()
                    : {}),
                  // 交接卡同理：剧本 / 导演助手调过 handoff，从落库的返回值里摘那句话；
                  // 回放时最后一张、之后没人说话的那张照样摆回输入框位置（刷新不丢）
                  ...(m.role === 'tool' && m.text.split(' →')[0]!.trim() === 'handoff'
                    ? (() => {
                      try {
                        const items = typeof m.items === 'string' ? JSON.parse(m.items) : m.items
                        const o = Array.isArray(items) ? items.find((x: { type?: string }) => x?.type === 'function_call_output') : null
                        const r = o ? JSON.parse(String(o.output)) as { prompt?: unknown } : null
                        return r && typeof r.prompt === 'string' ? { handoff: { prompt: r.prompt } } : {}
                      } catch { return {} }
                    })()
                    : {}),
                  ...(ask ? { ask } : {}),
                }
              }),
            history: {
              hasEarlier: page.hasEarlier,
              beforeSeq: page.beforeSeq,
              rows: page.items.length,
              chars: page.chars,
            },
          })
        }

        /** 协作模式：手动（每次生成前问）/ 自动。默认手动 */
        if (method === 'PATCH' && !seg[4]) {
          const b = await readJson<{
            autonomy?: unknown; autoSpend?: unknown; title?: unknown; guidanceSkillIds?: unknown; screenplayAutoConfirm?: unknown; directorRoleId?: unknown; scriptModel?: unknown
          }>(req)
          const patch: Parameters<typeof agentSessions.patch>[1] = {}
          /* 剧本创作换模型（输入栏「选择剧本模型」那颗）。会话级、下一条消息起生效，
             不开新对话。跑着的时候不让换，不然这一轮前后两截是两个底座 */
          if (typeof b.scriptModel === 'string' && (screenplaySessions.get(s.id) || directorSessions.get(s.id))) {
            /* 2026-10-08 起清单是后台助手那一批，key 是助手 id。进门规矩和建会话同一道：
               认证锁、付费助手要先充值 —— 不拦的话，先拿免费的开会话再切过去就绕开了 */
            const m = agentList().find((a) => a.id === b.scriptModel)
            if (!m) return json(res, { error: '没有这位助手' }, 400)
            if (!agentAllowed(me, m.model, m.groupName)) {
              return json(res, { error: agentAccessError(me, m.model, m.groupName), agent: m.name }, 403)
            }
            if (agentRuns.has(s.id)) return json(res, { error: '正在生成，跑完再换模型' }, 409)
            patch.model = m.model
            patch.groupName = m.groupName
            /* 窗口实测值清掉：几位窗口差得远（莎莎 256K、蒂塔 1.05M），带着上一位的数，
               换完第一轮会按旧窗口判断要不要压缩。后台换底座迁会话时也是这么清的（agentPersonas.save） */
            if (m.model !== s.model || m.groupName !== s.groupName) {
              patch.ctxWindow = 0
              patch.ctxTokens = 0
            }
          }
          // 导演会话换角色：「已创建导演角色」卡上那颗「使用该角色」（下一条消息挂新 skill）
          if (typeof b.directorRoleId === 'string' && directorSessions.get(s.id)) {
            if (!directorRoles.get(me.sub, b.directorRoleId)) return json(res, { error: '没有这位导演角色' }, 404)
            directorSessions.setRole(s.id, b.directorRoleId)
          }
          if (b.autonomy === 'high' || b.autonomy === 'balanced' || b.autonomy === 'low') patch.autonomy = b.autonomy
          if (typeof b.autoSpend === 'boolean') patch.autoSpend = b.autoSpend ? 1 : 0
          /* 计费卡上那颗「本对话自动确认」：勾上 = 这条会话自动确认，**并且这条会话的生成模式切到自动**（会话级覆盖，
             不动用户默认）。所以这里除了剧本那一格，也把这条会话的 autoSpend 打开 —— 输入行「生成模式」那颗跟着显示自动 */
          if (typeof b.screenplayAutoConfirm === 'boolean' && screenplaySessions.get(s.id)) {
            patchScreenplayState(s.id, (st) => { st.autoConfirm = b.screenplayAutoConfirm as boolean })
            if (b.screenplayAutoConfirm === true) patch.autoSpend = 1
          }
          /* 改名。**120 跟浏览器那头的输入框一致**（maxlength="120"）——
             原来这儿写 60，而浏览器那头放到 120，中间那 60 个字会被悄悄剪掉，
             用户看到的是「敲进去了、回车之后短了一截」。自动命名那条（titleFrom）
             只取 24 字，两者不冲突：那是首句话截出来的，这是人自己敲的。 */
          if (typeof b.title === 'string') patch.title = b.title.slice(0, 120)
          if (Array.isArray(b.guidanceSkillIds)) {
            /* 整份清单（留下的那几条）。导演 + 文字型都在这儿（10-15 起文字型也是会话级），上限：文字型 SESSION_TEXT_SKILL_CAP 条、导演 3 位 */
            const ids = [...new Set(b.guidanceSkillIds.filter(
              (x): x is string => typeof x === 'string' && Boolean(x.trim()),
            ))].slice(0, 3 + SESSION_TEXT_SKILL_CAP)
            for (const id of ids) {
              const skill = skills.get(id) ?? skills.bySlug(id.replace(/^\//, ''))
              const visible = skill && (skill.builtin || skill.visibility === 'public' || skill.ownerSub === me.sub)
              if (!skill || !visible || (skill.kind !== 'guidance' && skill.kind !== 'text')) {
                return json(res, { error: `不能把 ${id} 挂到这条会话上` }, 400)
              }
            }
            const normalized = ids.map((id) => skills.get(id)?.id ?? skills.bySlug(id.replace(/^\//, ''))!.id)
            if (normalized.filter((id) => skills.get(id)?.kind === 'text').length > SESSION_TEXT_SKILL_CAP) {
              return json(res, { error: `一条会话最多同时挂 ${SESSION_TEXT_SKILL_CAP} 条 Skill` }, 400)
            }
            const before = new Set(agentSessionGuidance.ids(s.id))
            agentSessionGuidance.replace(s.id, normalized)
            for (const id of before) {
              if (normalized.includes(id)) continue
              const skill = skills.get(id)
              if (!skill) continue
              /* 文字型关掉要让模型也知道（它的全文是 Skill 读进来留在历史里的，不说一声会接着照做）——
                 但不在这儿往历史里塞给模型的那一段：她可能正跑着，插在一对工具调用 / 结果中间会把配对拆开。
                 这儿只留一行给人看的，模型那句由 runAgent 每轮开头从这行推出来现拼（closedTextSkillsInput） */
              agentMessages.add(s.id, 'tool', skill.kind === 'guidance'
                ? `已关闭导演 Skill：${skill.name} /${skill.slug}`
                : `已关闭 Skill：${skill.name} /${skill.slug}`)
            }
          }
          agentSessions.patch(s.id, patch)
          const after = agentSessions.get(s.id)
          return json(res, after ? shown(after) : null)
        }

        if (method === 'DELETE' && !seg[4]) {
          agentRuns.abort(s.id, 'user-stop')
          agentSessions.remove(s.id)   // 消息靠 ON DELETE CASCADE 跟着走
          return json(res, { deleted: s.id })
        }

        /**
         * 停止。**先 abort 再改状态** —— 反过来的话，那一发中转还在飞，
         * 状态已经写成 stopped，前端显示停了、点数还在烧。
         */
        if (method === 'POST' && seg[4] === 'stop') {
          const stopped = agentRuns.abort(s.id, 'user-stop')
          deliveries.cancel(s.id)
          agentSessions.patch(s.id, { status: 'stopped' })
          return json(res, { stopped: s.id, wasRunning: stopped })
        }

        /**
         * 跑动中发送：**立刻打断当前执行并转入一轮新的 Think**。
         *
         * 仍复用原 NDJSON 流，所以这个请求收下后当场回 JSON；旧执行退栈时由
         * AgentRunRegistry 原子装上新 controller，随后 said / status / 工具事件继续从原流出去。
         * 同一会话不开两个并行执行器：两边同时写历史、改画布、下生成单会产生乱序和重复消费。
         *
         * 这是对用户明确反馈的产品修正，不再沿用“只塞进上下文、等当前任务自然结束”语义。
         */
        if (method === 'POST' && seg[4] === 'interject') {
          const b = await readJson<{ text?: unknown; skillIds?: unknown; fileRefs?: unknown; steerId?: unknown }>(
            req, AGENT_MESSAGE_BODY_MAX_BYTES,
          )
          const text = typeof b.text === 'string' ? b.text.trim() : ''
          const skillIds = Array.isArray(b.skillIds)
            ? b.skillIds.filter((x): x is string => typeof x === 'string' && !!x.trim()).slice(0, 5)
            : []
          const fileRefs = fileRefsOf(b.fileRefs)
          // 浏览器自己给一枚，重发和原流事件才能精确对账；旧客户端没有就由服务端补。
          const steerId = typeof b.steerId === 'string' && b.steerId.trim()
            ? b.steerId.trim().slice(0, 100)
            : randomUUID()
          // 同 /message：只挂了芯片、一个字没打也算说了话
          if (!text && !skillIds.length && !fileRefs.length) return json(res, { error: '说点什么' }, 400)
          const payload = { text, skillIds, fileRefs, filmId: s.filmId }
          const previous = deliveries.check(s.id, steerId, 'interject', payload)
          if (previous === 'replay') return json(res, { steered: s.id, steerId, replayed: true })
          if (previous === 'conflict') return json(res, { error: '同一次发送的内容不一致' }, 409)
          // 排空中：本进程正在跑的那条照常收插话（发布交接时 supervisor 只把这几条的请求路由回来）
          if (releaseGate.draining && !agentRuns.has(s.id)) return releaseRejected()
          const quota = reserveFreeAgentTurn(me, s.model, s.groupName)
          if (!quota.ok) {
            return json(res, {
              error: `今日免费对话已用完（${quota.limit} 轮），明天自动恢复`,
              freeChatLimit: quota.limit,
              freeChatUsed: quota.used,
            }, 429)
          }
          const r = agentRuns.interject(s.id, { id: steerId, text, skillIds, fileRefs }, () => { deliveries.claim(s.id, steerId, 'interject', payload, RELEASE_VERSION) })
          if (r !== 'ok' && quota.reserved) releaseFreeAgentTurn(me, s.model, s.groupName)
          if (r === 'idle') return json(res, { error: '这条会话已经不在跑了' }, 409)
          if (r === 'full') return json(res, { error: '上一条转向还在接棒，这句已留在待发队列' }, 429)
          if (r === 'conflict') return json(res, { error: '同一次发送的内容不一致，请重新发送' }, 409)
          return json(res, { steered: s.id, steerId, replayed: r === 'replay' })
        }

        /**
         * 说一句话，或者点确认卡上的「确认」。两条都是同一件事：往下跑这条会话。
         * 回的是 NDJSON 流，一行一个事件。
         */
        if (method === 'POST' && (seg[4] === 'message' || seg[4] === 'confirm')) {
          const b = await readJson<{
            text?: unknown; tool?: unknown; args?: unknown; skillIds?: unknown; fileRefs?: unknown; canvasId?: unknown; requestId?: unknown; confirmationId?: unknown; styleImage?: unknown; detach?: unknown
          }>(req, AGENT_MESSAGE_BODY_MAX_BYTES)
          const text = typeof b.text === 'string' ? b.text.trim() : ''
          /*
           * 浏览器每一轮把**用户眼前那张画布**的 id 捎上来，说一句话之前先重绑。
           *
           * 为什么不让她自己记：会话的画布绑定是服务端的状态，用户看的是哪张是浏览器的状态，
           * 两边各记一份就会分叉 —— 他在第二张上说「这里加一张图卡」，
           * 她按会话里存的第一张摆，摆对了内容摆错了地方，而两边看着都没错。
           * 所以口径定死：**她站在用户眼前那张上**，`switch_canvas` 是让人跟着她走，
           * 不是让她自己漂走（那件工具会捎 canvasId 回来，前端跟着跳）。
           */
          const pending = seg[4] === 'confirm' && typeof b.tool === 'string'
            ? { tool: b.tool, args: (b.args ?? {}) as Record<string, unknown> }
            : undefined
          /** 输入框里挂着的 Skill 芯片。带的是 id/slug，服务端展开 */
          const skillIds = Array.isArray(b.skillIds)
            ? b.skillIds.filter((x): x is string => typeof x === 'string' && !!x.trim()).slice(0, 5)
            : []
          const fileRefs = fileRefsOf(b.fileRefs)
          // 只挂了芯片、一个字没打也算说了话 —— 芯片本身就是内容
          if (!text && !pending && !skillIds.length && !fileRefs.length) {
            return json(res, { error: '说点什么' }, 400)
          }
          const confirmationId = typeof b.confirmationId === 'string' ? b.confirmationId : ''
          const deliveryId = seg[4] === 'confirm' ? 'confirm:' + confirmationId
            : typeof b.requestId === 'string' && b.requestId.length <= 100 && b.requestId.trim() ? b.requestId : randomUUID()
          const payload = pending ? { tool: pending.tool, args: pending.args }
            : { text, skillIds, fileRefs, canvasId: b.canvasId ?? null, filmId: s.filmId }
          const replay = deliveries.check(s.id, deliveryId, seg[4]!, payload)
          if (replay === 'conflict') return json(res, { error: '同一次发送的内容不一致，未执行' }, 409)
          if (replay === 'replay') return json(res, { replayed: true, requestId: deliveryId }, 202)
          if (releaseGate.draining) return releaseRejected()
          if (seg[4] === 'confirm' && (!pending || !confirmationId || !deliveries.approval(s.id, confirmationId, payload, RELEASE_VERSION))) {
            return json(res, { error: '确认凭据无效或能力版本已更新，请让助手重新核对并提供确认卡。未执行。' }, 409)
          }
          if (agentRuns.has(s.id)) return json(res, { error: '这条会话正在跑，先停下来' }, 409)
          let quota: ReturnType<typeof reserveFreeAgentTurn> | null = null
          if (seg[4] === 'message' && !pending) {
            quota = reserveFreeAgentTurn(me, s.model, s.groupName)
            if (!quota.ok) {
              return json(res, {
                error: `今日免费对话已用完（${quota.limit} 轮），明天自动恢复`,
                freeChatLimit: quota.limit,
                freeChatUsed: quota.used,
              }, 429)
            }
          }
          deliveries.claim(s.id, deliveryId, seg[4]!, payload, RELEASE_VERSION)
          /* 剧本设定器画风「自定义」传的参考图，跟着带设定的那一句上来。
             记进剧本状态，之后每轮任务输入都当一张图送给模型。只认本人 uploads/ 下的图，别的路径一律不收 */
          if (typeof b.styleImage === 'string' && screenplaySessions.get(s.id)) {
            const rel = b.styleImage.replace(/^\/+/, '')
            if (/^uploads\/[^/]+\//.test(rel) && !rel.includes('..') && mediaAllowed(rel.split('/'), me) && /\.(png|jpe?g|webp|gif)$/i.test(rel)) {
              patchScreenplayState(s.id, (st) => { st.styleImage = rel })
            }
          }
          if (typeof b.canvasId === 'string' && b.canvasId && s.filmId) {
            const c = canvases.get(b.canvasId)
            if (c && c.filmId === s.filmId && c.id !== s.canvasId) {
              agentSessions.patch(s.id, { canvasId: c.id })
              s.canvasId = c.id
            }
          }


          /*
           * 这儿曾经有一发**抢占**：同一个人再开一条会话说话，就把他别的正在跑的会话
           * 全标停（agentSessions.preempt + agentRuns.abort(id, 那个理由)）。
           * 2026-09-01 把这一发拆了：同一个人可以同时跑好几条会话。
           * 下面那道 409 仍在 —— 它管的是「**同一条**会话不能有两个执行者」，另一回事。
           */
          const ac = agentRuns.start(s.id)
          if (!ac) {
            if (quota?.reserved) releaseFreeAgentTurn(me, s.model, s.groupName)
            return json(res, { error: '这条会话正在跑，先停下来' }, 409)
          }
          agentSessions.patch(s.id, { status: 'running' })
          /*
           * detach：发出去就回，不挂流（run_agent：启动后台运行、立刻返回运行身份）。给用户自己的 AI 用 —— 它走 HTTP，挂着一条几分钟的流不现实。
           * 事件不发给任何人；进度、待回答的问题、待确认的花钱卡都在 GET 会话（?status=1）里读，跟浏览器刷新后读的是同一份库。
           */
          if (b.detach === true) {
            agentRuns.detach(s.id)
            void executeAgentSession({
              user: me, uiLocale: resolveRequestLocale(req, me.sub), sessionId: s.id, controller: ac, emit: () => {}, text, pending, skillIds, fileRefs, deliveryId,
            }).catch((err) => console.error('[agent] detach 运行出错', s.id, err))
            return json(res, { started: true, sessionId: s.id, requestId: deliveryId, status: 'running' }, 202)
          }
          // 流断开不等于停止：进入宽限期，浏览器恢复后用 GET 会话持续续租。
          res.on('close', () => { if (!res.writableEnded) agentRuns.detach(s.id) })

          const emit = ndjson(res)
          await executeAgentSession({
            user: me, uiLocale: resolveRequestLocale(req, me.sub), sessionId: s.id, controller: ac, emit, text, pending, skillIds, fileRefs, deliveryId,
          })
          return res.end()
        }
      }
    }

    return json(res, { error: '未找到' }, 404)
  } catch (err) {
    if (err instanceof SourceError) return json(res, err.toJSON(), httpStatusOf(err))
    if (err instanceof RequestBodyTooLarge) {
      return json(res, { error: '这条消息太长了，请分成几段发送；原文仍留在输入框里。' }, 413)
    }
    console.error(err)
    return json(res, { error: err instanceof Error ? err.message : String(err) }, 500)
  }
  } finally { if (writing) releaseGate.requests-- }
})

// 容器由外层网络策略负责暴露范围；进程必须监听所有网卡，平台健康检查才能连进来。
const host = process.env.HOST ?? defaultHost()
/*
 * **空闲连接我们比反代先撒手，中间那一毫秒就是一个 502。**
 *
 * 前面确实有一层反向代理：公网 curl -sI 回的是 HTTP/2，而这个进程用的是
 * node:http，根本不会说 h2 —— 所以浏览器连的是它、它再用 HTTP/1.1 keep-alive 连我们。
 * Node 默认 keepAliveTimeout 只有 5 秒，反代那边通常按 60 秒算：
 * 一条闲了 5 秒的连接，我们发 FIN 的同一瞬间它可能正把下一个请求写进去，
 * 那个请求就没人接了，反代对外回 502。而页面的 api() 把 502 当成「服务没起来」。
 *
 * 65 秒是「比上游的 60 秒长一点」的常规取法，让关连接这件事永远由**对方**发起。
 * headersTimeout 必须再大一点，否则它会先到期、把 keep-alive 的等待判成收头超时。
 *
 * 标注清楚：这是加固，**不是**已查实的根因 —— 我没抓到反代真发过这种 502
 * （线上日志里 5xx 一条都没有，反代产生的 5xx 本来也到不了这儿）。
 * 2026-09-20 那次「没事显示正在重连」已经在 page.ts 的 api() 里定案了，
 * 是前端 fetch 没超时。这一条是顺手把另一个已知的配置错配堵上。
 */
server.keepAliveTimeout = 65_000
server.headersTimeout = 66_000
// Activate the approved catalog once; existing order snapshots and later admin edits survive.
/*
 * 直连「国际」那几条默认仅认证用户（10-16 用户拍板，跟网关官方海外 dreamina-* 一样）。
 * 写成一行 model_prefs，不在读的地方补默认值：下单闸、清单、后台编辑三处都直接读这一行，
 * 只在读的地方补的话，后台改个昵称存一下，certified 就按「没配过 = false」写回去了。**只补没配过的**，后台改过以后台为准。
 *
 * **放在这儿、不放 bootRecovery**：发布时新版本先「待命」，bootRecovery 要等老版本把会话跑完才补跑 ——
 * 10-16 上线那次老版本手上有 2 条会话，新清单已经在对外发、这几行却还没补，那段时间国际四条谁都能用。
 * 只插没配过的行，待命期间跑也不会跟老进程打架（老版本根本不认识这几个 id）。
 */
for (const id of directCertifiedDefaults()) {
  if (!modelPrefs.map().has('video:' + id)) {
    modelPrefs.patch('video', id, { certified: true })
    console.log(`  · ${id} 默认仅认证用户`)
  }
}
// 国际 Seedream 出图同理（10-19，byteplus-image.ts）
for (const id of byteplusImageCertifiedDefaults()) {
  if (!modelPrefs.map().has('image:' + id)) {
    modelPrefs.patch('image', id, { certified: true })
    console.log(`  · ${id} 默认仅认证用户`)
  }
}
server.listen(config.port, host, () => {
  console.log(`PopxTV → http://${host}:${config.port}`)
  console.log(`数据目录 ${config.dataDir}`)
  // 待命时也跑：发版后日志里马上就能看到线上容器到底走没走上代理
  void probeMediaProxy().catch(() => {})
  if (standby) console.log('[发布] 待命：上一版本还在把手上的会话跑完，开机恢复等它退出再跑')
  else bootRecovery()
})

/** 开机恢复那一串。没有 supervisor 时开机就跑；发布交接时等老进程退出、supervisor 叫 activate 之后才跑（见 SUPERVISOR_TOKEN 那段） */
function bootRecovery() {
  /*
   * 开机三件事，顺序不能换。
   *
   * 1. 补挂历史上漏掉的定妆照 —— 同步的，要赶在续收之前，
   *    否则续收刚收回来的那几张会被这一遍漏过（它是照当下的库扫的）。
   * 2. 凭 jobId 继续收上次没收完的任务，不重新下单。
   * 3. 收完之后再清僵尸节点：先给续收一个把卡片改成 done 的机会，
   *    剩下还写着「运行中」的才是真僵尸。所以它排在 resume 的 then 里，不是它旁边。
   */
  agentCharges.recover()
  const backfilled = backfillPortraits()
  if (backfilled) console.log(`  · 补挂了 ${backfilled} 张漏登记的定妆照`)
  background(
    'resume',
    reapUnfinished({ onEvent: (e) => e.type === 'note' && console.log(`  · ${e.message}`) }).then(() => {
      const stuck = unstickRuns()
      if (stuck) console.log(`  · 清掉 ${stuck} 个卡在「运行中」的僵尸节点`)
    }),
  )
  // 幂等键只需要活过一次重启的重发窗口。开机扫一次，不用定时器
  const dropped = idem.prune() + graphReplays.prune()
  if (dropped) console.log(`  · 清掉 ${dropped} 个过期幂等键`)
  // 没传完的分片同理：上一条命留在盘上的 .chunk-* 没人会再来认领
  void sweepChunkUploads().then((n) => { if (n) console.log(`  · 清掉 ${n} 份没传完的分片`) }).catch(() => {})
  /*
   * 模型清单的形状体检。**只印异常那几条**，平时一行不印。
   *
   * 放在开机而不是只放在提交前那道闸里，是因为这份清单**在我们不动代码的时候也会变** ——
   * 2026-09-01 一天之内视频模型 19→25，中间还把两条 id 改名成 ark-*，老 id 直接消失。
   * 提交前那道闸只在有人改代码时才跑，可上游不看我们的提交节奏。
   *
   * 三个「不」：不 await（不挡启动）、不抛（catch 兜住，理由同下面 seedBuiltins 那段）、
   * 不因为它下线任何模型 —— 它只说话，不做决定。
   */
  background(
    '清单体检',
    auditCatalog({ stored: true }).then(({ loud }) => {
      for (const n of loud) console.log(`  · 清单：${n}`)
    }),
  )
  /*
   * 内置 Skill 上架。**按 slug 有则跳过**（`seedBuiltins` 里那一句 `hasSlug`）——
   * 每次重启都覆盖的话，用户把某条内置 Skill 改过之后一重启就白改了。
   * 内容是 17 条玩法工作流 + 1 条中文官方指导。
   *
   * **包在 try 里**：这一段跑在 listening 回调里，抛出去就是未捕获异常 = 进程当场死 =
   * 容器重启循环 = 公网整个打不开。上次加 artifacts.nodeId 把公网跑崩就是这个形状。
   * 而它做的事只是「摆上内置 Skill」—— 摆不上顶多是 Skill 库空着，
   * 画布、生成、审片一件都不受影响，没有任何理由让它有资格把服务拽下去。
   */
  try {
    const seeded = seedBuiltins()
    if (seeded.added) console.log(`  · 上架 ${seeded.added} 条内置 Skill（共 ${seeded.total} 条）`)
  } catch (e) {
    console.error(`  · 内置 Skill 上架失败（服务照常起，Skill 库会是空的）：${(e as Error).message}`)
  }
  startArchiveQueue()
  // 本机只做临时中转：已在云上、两小时没人用的本机副本定时删掉（local-cache.ts，10-15）
  startLocalSweeper()
  startReaper()
  background('audio-separation-resume',resumeAudioSeparationJobs())
  // 链接导入的后台任务（10-28）：拉片前问钱够不够用的是这一道闸；起来时和之后每 15 秒接着跑没人拿着的单子
  setLinkJobSpendGate((sub, need) => canSpend(users.get(sub) ?? null, need))
  startLinkJobs()
  background('video-depth-resume',resumeVideoDepthJobs())
  background('image-depth-resume',resumeImageDepthJobs())
  background('video-enhance-resume',resumeVideoEnhanceJobs())
  // Restore the orchestration journal before child workers are resumed. A
  // request arriving immediately after listen() must see pending steps and
  // query their retained child IDs rather than creating a second task.
  const recoveredDirectorPipelines = directorPipelines.recover()
  if (recoveredDirectorPipelines) console.log(`  · 恢复 ${recoveredDirectorPipelines} 个导演台编排任务`)
  background('director-reference-resume', Promise.resolve().then(() => {
    const resumed = directorReferences.resume()
    if (resumed) console.log(`  · 续收 ${resumed} 个导演参考分析任务`)
  }))
  background('director-reference-events-resume', Promise.resolve().then(() => {
    const resumed = directorReferenceExtractions.resume()
    if (resumed) console.log(`  · 续收 ${resumed} 个导演参考事件提取任务`)
  }))
  background('director-motion-capture-resume', Promise.resolve().then(() => {
    const resumed = directorMotionCaptures.resume()
    if (resumed) console.log(`  · 等待浏览器续收 ${resumed} 个导演动作捕捉任务`)
  }))
  const recoveredAnimationExports = recoverDirectorAnimationExports()
  if (recoveredAnimationExports) console.log(`  · 标记 ${recoveredAnimationExports} 个被重启中断的导演动画导出，可用原 requestId 重试`)
  setInterval(()=>background('video-enhance-resume',resumeVideoEnhanceJobs()),30_000).unref()
  resumeRunningAgents()
}

/**
 * 每 3 秒启动尚未被接收器认领的任务；接收器内部互斥，异常备份保留冷却。
 *
 * 为什么非有不可：轮询有 20 分钟的上限（`waitForJob`），到点就松手，产物行留在
 * `running` 等人再收 —— 而「再收」原来只有一个入口，就是重启服务。
 * 真实后果发生过：MiniMax 一条 2560×1440 跑了二十多分钟，网关那边 completed、点数扣了，
 * 我们这边那张卡永远停着，用户以为失败了，只能重跑，为同一条片子付两次钱。
 *
 * 5 分钟这个间隔是照最坏情况定的：一条视频再慢也不会比这慢，
 * 而 `unfinished()` 是一条带索引的小查询，没有任务时这一轮什么都不做。
 * `collect` 里那道闸保证不会和正在收的那个撞上，所以尽管扫。
 *
 * `unref()`：这个定时器不该拦着进程退出。
 */
function startReaper() {
  const every = 3000
  setInterval(() => {
    if (releaseGate.draining) return
    background('巡检', reapUnfinished({
      onEvent: (e) => e.type === 'note' && console.log(`  · 巡检：${e.message}`),
    }).then((n) => n && console.log(`  · 巡检：${n} 个节点的状态已贴回画布`)))
  }, every).unref()
}

/**
 * 收到停机信号时，**先把手上这几个请求答完再走**。
 *
 * 原来没有这段：进程被打断在哪儿就是哪儿，正在处理的请求直接断在半路 ——
 * 而「下单已经发给网关、jobId 还没落库」恰好就是那半路里最贵的一格
 * （那笔钱花了，产物却没人认领）。`server.close()` 停止收新连接、
 * 让在飞的请求跑完，把这个窗口从「随机」压到「几乎没有」。
 *
 * 五秒是硬上限：容器管理端等不了太久，与其被它 SIGKILL，不如自己走干净。
 * 后台生成任务**不等** —— 一次生成 45 秒起，等它等于赖着不走，
 * 而它本来就有重启续收那条路（resumeUnfinished 凭 jobId 接着收）。
 */
let bye = false
for (const sig of ['SIGTERM', 'SIGINT'] as const) {
  process.on(sig, () => {
    if (bye) process.exit(0)
    bye = true
    console.log(`收到 ${sig}，答完手上的请求就退出`)
    // 先让正在等模型/工具的会话落完配对结果；状态仍留 running，下一进程会自动接棒。
    agentRuns.abortAll('shutdown')
    server.close(() => process.exit(0))
    setTimeout(() => process.exit(0), 5000).unref()
  })
}
