import { localize } from '../archive.ts'
import { createHash } from 'node:crypto'
import { closeSync, existsSync, openSync, readSync } from 'node:fs'
import { mkdir, rename, rm, writeFile } from 'node:fs/promises'
import { relative, resolve } from 'node:path'
import { config, paths } from '../config.ts'
import { artifacts, canvases, nodes } from '../db/index.ts'
import { outputFiles } from './run.ts'
import { applyOps } from './graph.ts'
import { sniffMedia } from '../pipeline/media.ts'
import {
  directorPipelines, publicDirectorPipeline,
  type DirectorPipelineScope, type DirectorPipelineRecord, type DirectorPipelineStepId,
} from './director-pipeline.ts'
import { directorReferences } from './director-reference.ts'
import { directorReferenceExtractions } from './director-reference-extraction.ts'
import { directorMotionCaptures } from './director-motion-capture.ts'
import { buildDirectorMotionDraft } from './director-motion.ts'
import { applyDirectorCommands } from './director-commands.ts'
import {
  DIRECTOR_ANIMATION_COORDINATE_SYSTEM, DIRECTOR_ANIMATION_UNIT,
  exportDirectorAnimation, type DirectorAnimationExportKind,
} from './director-animation-export.ts'
import {
  completeDirectorAnimationExport, failDirectorAnimationExport,
  findDirectorAnimationExportRequest, publicDirectorAnimationExport,
  startDirectorAnimationExport,
} from './director-animation-export-store.ts'

export interface DirectorPipelineActionInput {
  ownerSub: string; filmId: string; canvasId: string; nodeId: string
  action: 'start' | 'status' | 'apply' | 'export' | 'retry' | 'cancel'
  jobId?: unknown; requestId?: unknown; sourceNodeId?: unknown; referenceVideoId?: unknown
  intent?: unknown; expectedRevision?: unknown; captureMotion?: unknown; format?: unknown
  bindings?: unknown; options?: unknown
}

const idRe = /^[A-Za-z0-9_-]{1,120}$/
const requestRe = /^[-a-zA-Z0-9_]{8,100}$/
const clone = <T>(value: T): T => structuredClone(value)
const scopeOf = (input: DirectorPipelineActionInput): DirectorPipelineScope => ({ filmId: input.filmId, canvasId: input.canvasId, nodeId: input.nodeId })
const hash = (value: unknown): string => createHash('sha256').update(JSON.stringify(value)).digest('hex')

function text(value: unknown, name: string, max = 500): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw new Error(`${name}无效`)
  return value.trim()
}
function requestId(value: unknown, name = 'requestId'): string {
  const result = text(value, name, 100)
  if (!requestRe.test(result)) throw new Error(`${name}无效`)
  return result
}
function publicResult(record: DirectorPipelineRecord, extra: Record<string, unknown> = {}) { return { pipeline: publicDirectorPipeline(record), ...extra } }

/** Validate a replay before returning the old journal entry.  Checking only
 * requestId would let a caller silently reuse a task for a different intent,
 * revision, source node or capture mode.  Keep this check side-effect free so
 * a lost response remains replayable even when the source file is unavailable.
 */
function sameStartRequest(existing: DirectorPipelineRecord, input: DirectorPipelineActionInput, scene: Record<string, any>): boolean {
  let intent: string
  try { intent = text(input.intent, 'intent', 2000) } catch { return false }
  const expected = input.expectedRevision == null ? scene.revision : input.expectedRevision
  if (!Number.isSafeInteger(expected) || expected !== scene.revision) return false
  if (existing.baseRevision !== expected || existing.intent !== intent || existing.sceneId !== (typeof scene.sceneId === 'string' ? scene.sceneId : null)) return false
  if (existing.options.captureMotion !== (input.captureMotion === true)
    || (existing.options.format ?? null) !== (input.format ?? null)
    || (existing.options.sourceNodeId ?? null) !== (input.sourceNodeId ?? null)) return false
  if (input.referenceVideoId != null && existing.referenceVideoId !== input.referenceVideoId) return false
  return true
}

function currentScene(input: DirectorPipelineActionInput) {
  const node = nodes.get(input.nodeId)
  if (!node || node.type !== 'director' || node.filmId !== input.filmId || node.canvasId !== input.canvasId) throw new Error('导演台不属于当前工程画布')
  const scene = node.data?.directorScene
  if (!scene || typeof scene !== 'object' || Array.isArray(scene) || !Number.isSafeInteger((scene as any).revision)) throw new Error('请先保存初始导演台场景')
  return { node, scene: scene as Record<string, any> }
}

function findRecord(input: DirectorPipelineActionInput): DirectorPipelineRecord | null {
  const scope = scopeOf(input)
  if (input.jobId != null) return directorPipelines.get(requestId(input.jobId, 'jobId'), input.ownerSub, scope)
  if (input.requestId != null) return directorPipelines.findRequest(requestId(input.requestId), input.ownerSub, scope)
  return null
}

function sourceNodeFor(input: DirectorPipelineActionInput) {
  if (input.sourceNodeId == null) return null
  const id = text(input.sourceNodeId, 'sourceNodeId'), source = nodes.get(id)
  if (!source || source.filmId !== input.filmId || source.canvasId !== input.canvasId || !['upload', 'video', 'video-clip'].includes(source.type)) throw new Error('参考视频节点不属于当前工程画布')
  return source
}

function sourcePathFor(source: NonNullable<ReturnType<typeof nodes.get>>): string {
  const declared = source.type === 'upload' ? source.params.path : outputFiles(source)[0]
  if (typeof declared !== 'string' || !declared) throw new Error('视频素材尚未生成或上传')
  const full = resolve(config.dataDir, declared), inside = relative(config.dataDir, full)
  if (!inside || inside.startsWith('..') || resolve(config.dataDir, inside) !== full || !existsSync(full)) throw new Error('视频素材不可用，请先上传并放入同一画布')
  const fd = openSync(full, 'r'); const header = Buffer.alloc(12)
  try { readSync(fd, header, 0, header.length, 0) } finally { closeSync(fd) }
  const media = sniffMedia(header)
  if (!media || media.kind !== 'video') throw new Error('参考素材必须是视频')
  return inside.replaceAll('\\', '/')
}

function referenceFor(input: DirectorPipelineActionInput, source: ReturnType<typeof sourceNodeFor>) {
  const explicit = input.referenceVideoId == null ? null : text(input.referenceVideoId, 'referenceVideoId')
  const byId = explicit ? directorReferences.getVideo(explicit, input.ownerSub) : null
  if (explicit && !byId) throw new Error('参考视频不存在或不属于当前用户')
  const bySource = source ? directorReferences.listVideos({ ownerSub: input.ownerSub, filmId: input.filmId, canvasId: input.canvasId, nodeId: input.nodeId }).find(row => row.sourceNodeId === source.id) ?? null : null
  const ref = byId ?? bySource
  if (!ref) throw new Error('参考视频未登记：请提供同工程视频节点，或先完成参考登记')
  if (ref.filmId !== input.filmId || ref.canvasId !== input.canvasId || ref.nodeId !== input.nodeId) throw new Error('参考视频不属于当前工程画布导演台')
  if (source && ref.sourceNodeId !== source.id) throw new Error('参考视频节点与登记记录不一致')
  if (explicit && bySource && bySource.id !== ref.id) throw new Error('参考视频与视频节点不一致')
  return ref
}

/** A selection is immutable, but the reference can be re-registered or
 * analysed again after a pipeline was created.  Never let the most recent
 * row for a video silently cross an analysis/revision boundary. */
function selectionForPipeline(row: DirectorPipelineRecord, analysis: NonNullable<ReturnType<typeof directorReferences.getAnalysis>>, input: DirectorPipelineActionInput, selectedId?: string) {
  const savedId = selectedId ?? row.steps.find(item => item.id === 'extract-performance')?.output?.selectionId
  // Once extraction has started, its selection is part of the task identity.
  // A newer manual selection must not retarget an already-running pipeline.
  const selection = typeof savedId === 'string'
    ? directorReferences.extractionInput(savedId, input.ownerSub)
    : directorReferences.latestSelectionRecord(row.referenceVideoId, input.ownerSub)
  if (!selection) return null
  const video = directorReferences.getVideo(row.referenceVideoId, input.ownerSub)
  const sameScope = selection.selection.referenceVideoId === row.referenceVideoId
    && selection.selection.analysisId === analysis.id
    && selection.selection.filmId === input.filmId
    && selection.selection.canvasId === input.canvasId
    && selection.selection.nodeId === input.nodeId
    && selection.selection.baseRevision === row.baseRevision
    && selection.analysis.id === analysis.id
    && selection.analysis.status === 'completed'
    && selection.video.id === row.referenceVideoId
    && selection.video.filmId === input.filmId
    && selection.video.canvasId === input.canvasId
    && selection.video.nodeId === input.nodeId
    && selection.video.sourceHash === selection.selection.sourceHash
    && selection.selection.sourceHash === analysis.source?.hash
    && selection.video.sourceHash === analysis.source?.hash
    && (!video || video.sourceHash === selection.selection.sourceHash)
  return sameScope ? selection : null
}

function extractionForPipeline(row: DirectorPipelineRecord, extractionStep: ReturnType<typeof step>, selection: NonNullable<ReturnType<typeof selectionForPipeline>>, analysis: NonNullable<ReturnType<typeof directorReferences.getAnalysis>>, input: DirectorPipelineActionInput) {
  const extraction = directorReferenceExtractions.findRequest(extractionStep.requestId, input.ownerSub)
  if (!extraction) return null
  if (extraction.referenceVideoId !== row.referenceVideoId
    || extraction.selectionId !== selection.selection.id
    || extraction.analysisId !== analysis.id
    || extraction.filmId !== input.filmId
    || extraction.canvasId !== input.canvasId
    || extraction.nodeId !== input.nodeId
    || extraction.baseRevision !== row.baseRevision
    || extraction.sourceHash !== selection.selection.sourceHash) throw new Error('参考运镜提取任务不属于当前导演台编排')
  return extraction
}

function captureForPipeline(row: DirectorPipelineRecord, retargetStep: ReturnType<typeof step>, selection: NonNullable<ReturnType<typeof selectionForPipeline>>, analysis: NonNullable<ReturnType<typeof directorReferences.getAnalysis>>, input: DirectorPipelineActionInput) {
  const capture = directorMotionCaptures.findRequest(retargetStep.requestId, input.ownerSub)
  if (!capture) return null
  if (capture.referenceVideoId !== row.referenceVideoId
    || capture.selectionId !== selection.selection.id
    || capture.analysisId !== analysis.id
    || capture.filmId !== input.filmId
    || capture.canvasId !== input.canvasId
    || capture.nodeId !== input.nodeId
    || capture.baseRevision !== row.baseRevision
    || capture.sourceHash !== selection.selection.sourceHash) throw new Error('浏览器动作捕捉任务不属于当前导演台编排')
  return capture
}

/** Cancelling the orchestration must also stop any live child worker.  Every
 * child is re-checked against the pipeline scope before its private cancel
 * method is called; completed children are intentionally left untouched so
 * their provenance remains available to a later audit. */
function cancelChildren(row: DirectorPipelineRecord, input: DirectorPipelineActionInput): void {
  const sameScope = (child: { filmId: string; canvasId: string; nodeId: string }) => child.filmId === input.filmId && child.canvasId === input.canvasId && child.nodeId === input.nodeId
  if (row.analysisId) {
    const analysis = directorReferences.getAnalysis(row.analysisId, input.ownerSub)
    if (analysis && sameScope(analysis) && analysis.referenceVideoId === row.referenceVideoId) directorReferences.cancelAnalysis(analysis.id, input.ownerSub)
  }
  const extractionStep = row.steps.find(item => item.id === 'extract-performance')
  if (extractionStep) {
    const extraction = directorReferenceExtractions.get(extractionStep.taskId, input.ownerSub)
      ?? directorReferenceExtractions.findRequest(extractionStep.requestId, input.ownerSub)
    if (extraction && sameScope(extraction) && extraction.referenceVideoId === row.referenceVideoId) directorReferenceExtractions.cancel(extraction.id, input.ownerSub)
  }
  const captureStep = row.steps.find(item => item.id === 'retarget-motion')
  if (captureStep) {
    const capture = directorMotionCaptures.get(captureStep.taskId, input.ownerSub)
      ?? directorMotionCaptures.findRequest(captureStep.requestId, input.ownerSub)
    if (capture && sameScope(capture) && capture.referenceVideoId === row.referenceVideoId) directorMotionCaptures.cancel(capture.id, input.ownerSub)
  }
}

/** Requeue a failed child under its original identity.  This keeps a retry
 * idempotent while allowing refresh() to advance the journal from the child
 * task's authoritative status. */
function retryChildren(row: DirectorPipelineRecord, input: DirectorPipelineActionInput): void {
  const sameScope = (child: { filmId: string; canvasId: string; nodeId: string }) => child.filmId === input.filmId && child.canvasId === input.canvasId && child.nodeId === input.nodeId
  if (row.analysisId) {
    const analysis = directorReferences.getAnalysis(row.analysisId, input.ownerSub)
    if (analysis && sameScope(analysis) && analysis.referenceVideoId === row.referenceVideoId && ['failed', 'cancelled'].includes(analysis.status)) directorReferences.retryAnalysis(analysis.id, input.ownerSub)
  }
  const extractionStep = row.steps.find(item => item.id === 'extract-performance')
  if (extractionStep) {
    const extraction = directorReferenceExtractions.get(extractionStep.taskId, input.ownerSub)
      ?? directorReferenceExtractions.findRequest(extractionStep.requestId, input.ownerSub)
    if (extraction && sameScope(extraction) && extraction.referenceVideoId === row.referenceVideoId && ['failed', 'cancelled'].includes(extraction.status)) directorReferenceExtractions.retry(extraction.id, input.ownerSub)
  }
  const captureStep = row.steps.find(item => item.id === 'retarget-motion')
  if (captureStep) {
    const capture = directorMotionCaptures.get(captureStep.taskId, input.ownerSub)
      ?? directorMotionCaptures.findRequest(captureStep.requestId, input.ownerSub)
    if (capture && sameScope(capture) && capture.referenceVideoId === row.referenceVideoId && ['failed', 'cancelled'].includes(capture.status)) directorMotionCaptures.retry(capture.id, input.ownerSub)
  }
}
function step(row: DirectorPipelineRecord, id: DirectorPipelineStepId) {
  const value = row.steps.find(item => item.id === id)
  if (!value) throw new Error(`导演台编排步骤不存在：${id}`)
  return value
}

/** Move the durable journal forward only from authoritative child results. */
async function refresh(input: DirectorPipelineActionInput, initial: DirectorPipelineRecord): Promise<DirectorPipelineRecord> {
  let row = initial; const scope = scopeOf(input)
  // Terminal journals are self-contained and may be queried/replayed after a
  // source node is replaced.  Do not block delivery of the already-published
  // artifact on mutable reference metadata; non-terminal rows still undergo
  // the full provenance check below before any import can occur.
  if (row.status === 'completed' || row.status === 'cancelled') return row
  const analysisStep = step(row, 'analyze-reference'), extractionStep = step(row, 'extract-performance'), retargetStep = step(row, 'retarget-motion')
  // Once retarget/import has committed, later apply/export replays are based
  // on the saved scene and no longer need mutable reference metadata.
  if (['completed', 'skipped'].includes(retargetStep.status)) return row
  const analysis = row.analysisId ? directorReferences.getAnalysis(row.analysisId, input.ownerSub) : null
  const referenceVideo = directorReferences.getVideo(row.referenceVideoId, input.ownerSub)
  if (analysis && (!referenceVideo
    || analysis.referenceVideoId !== row.referenceVideoId
    || analysis.filmId !== input.filmId
    || analysis.canvasId !== input.canvasId
    || analysis.nodeId !== input.nodeId
    || analysis.baseRevision !== row.baseRevision
    || analysis.source?.hash !== referenceVideo.sourceHash)) {
    throw new Error('参考视频或场景修订已变化，请重新发起导演台编排')
  }
  if (['failed', 'cancelled'].includes(analysis?.status ?? '') && !['failed', 'completed', 'skipped'].includes(analysisStep.status)) row = directorPipelines.updateStep(row.id, input.ownerSub, analysisStep.id, { status: 'failed', error: analysis?.error || (analysis?.status === 'cancelled' ? '参考视频分析已取消' : '参考视频分析失败') }, scope)
  else if (analysis?.status === 'completed' && !['completed', 'skipped'].includes(analysisStep.status)) row = directorPipelines.updateStep(row.id, input.ownerSub, analysisStep.id, { status: 'completed', output: { filmId: input.filmId, canvasId: input.canvasId, nodeId: input.nodeId, analysisId: analysis.id } }, scope)
  if (analysis?.status !== 'completed' || row.status === 'failed') return row

  // The latest selection may belong to an older analysis or scene revision.
  // Only reuse it when every immutable provenance field still matches this
  // pipeline; otherwise create a fresh selection from the current analysis.
  let selection = analysis ? selectionForPipeline(row, analysis, input) : null
  if (!selection) {
    const segments = analysis.result?.segments?.map(segment => segment.id).filter(id => idRe.test(id)) ?? []
    if (!segments.length) return directorPipelines.updateStep(row.id, input.ownerSub, extractionStep.id, { status: 'failed', error: '参考分析没有可用视频片段' }, scope)
    const selectionRequest = `${extractionStep.requestId}_selection`.slice(0, 100)
    const savedSelection = directorReferences.saveSelection({ referenceVideoId: row.referenceVideoId, analysisId: analysis.id, filmId: input.filmId, canvasId: input.canvasId, nodeId: input.nodeId, ownerSub: input.ownerSub, requestId: selectionRequest, requestHash: hash({ row: row.id, analysisId: analysis.id, segments, revision: row.baseRevision }), segmentIds: segments, baseRevision: row.baseRevision, sourceHash: (directorReferences.getVideo(row.referenceVideoId, input.ownerSub)?.sourceHash ?? '') })
    if (savedSelection.conflict) throw new Error('这枚参考片段选择请求号已经用于另一项操作')
    selection = selectionForPipeline(row, analysis, input, savedSelection.selection.id)
    if (!selection) throw new Error('参考片段选择保存失败')
  }
  let extraction = extractionForPipeline(row, extractionStep, selection, analysis, input)
  if (!extraction) {
    const made = directorReferenceExtractions.create({ ownerSub: input.ownerSub, selectionId: selection.selection.id, filmId: input.filmId, canvasId: input.canvasId, nodeId: input.nodeId, requestId: extractionStep.requestId, requestHash: hash({ pipeline: row.id, selectionId: selection.selection.id, segments: selection.selection.segmentIds, revision: row.baseRevision }), segmentIds: selection.selection.segmentIds, baseRevision: row.baseRevision, sourceHash: selection.video.sourceHash })
    extraction = made.extraction
    if (!made.replayed) directorReferenceExtractions.enqueue(extraction.id, input.ownerSub)
    if (!['completed', 'failed'].includes(extraction.status) && !['running', 'completed', 'skipped'].includes(extractionStep.status)) row = directorPipelines.updateStep(row.id, input.ownerSub, extractionStep.id, { status: 'running', taskId: extraction.id, output: { extractionId: extraction.id, selectionId: selection.selection.id } }, scope)
  }
  if (['failed', 'cancelled'].includes(extraction.status)) {
    if (extractionStep.status !== 'failed') row = directorPipelines.updateStep(row.id, input.ownerSub, extractionStep.id, { status: 'failed', error: extraction.error || (extraction.status === 'cancelled' ? '参考运镜提取已取消' : '参考运镜提取失败') }, scope)
    return row
  }
  if (extraction.status !== 'completed') return row
  if (!['completed', 'skipped'].includes(extractionStep.status)) row = directorPipelines.updateStep(row.id, input.ownerSub, extractionStep.id, { status: 'completed', output: { extractionId: extraction.id, selectionId: selection.selection.id, shotCount: extraction.result?.shots?.length ?? 0, draft: Boolean(extraction.result?.draft) }, warnings: extraction.result?.warnings ?? [] }, scope)
  if (row.options.captureMotion !== true) {
    if (!['completed', 'skipped'].includes(retargetStep.status)) row = directorPipelines.updateStep(row.id, input.ownerSub, retargetStep.id, { status: 'needs_review', output: { extractionId: extraction.id, draftType: 'reference-events', draftReady: Boolean(extraction.result?.draft) }, warnings: ['运镜和表演事件已提取，导入前请在导演台审阅。'] }, scope)
    return row
  }
  let capture = captureForPipeline(row, retargetStep, selection, analysis, input)
  if (!capture) {
    const scene = currentScene(input).scene, chars = Array.isArray(scene.objects) ? scene.objects.filter((object: any) => object?.kind === 'character' && object?.locked !== true) : []
    const numActors = Math.max(1, Math.min(2, chars.length || 1)) as 1 | 2
    capture = directorMotionCaptures.create({ ownerSub: input.ownerSub, referenceVideoId: row.referenceVideoId, selectionId: selection.selection.id, analysisId: analysis.id, filmId: input.filmId, canvasId: input.canvasId, nodeId: input.nodeId, requestId: retargetStep.requestId, requestHash: hash({ pipeline: row.id, selectionId: selection.selection.id, revision: row.baseRevision }), segmentIds: selection.selection.segmentIds, baseRevision: row.baseRevision, sourceHash: selection.video.sourceHash, numActors, sampleRate: 15, options: { smooth: true, fillGaps: true, rootMotion: true, footLock: false } }).task
  }
  if (capture.status === 'completed') {
    if (!['completed', 'skipped'].includes(retargetStep.status)) row = directorPipelines.updateStep(row.id, input.ownerSub, retargetStep.id, { status: 'needs_review', taskId: capture.id, output: { captureTaskId: capture.id, captureId: capture.result?.id, frameCount: capture.result?.metadata.frameCount ?? capture.cursor }, warnings: capture.result?.warnings ?? [] }, scope)
  } else if (['failed', 'cancelled'].includes(capture.status)) {
    if (retargetStep.status !== 'failed') row = directorPipelines.updateStep(row.id, input.ownerSub, retargetStep.id, { status: 'failed', taskId: capture.id, error: capture.error || '浏览器动作捕捉失败' }, scope)
  } else if (!['needs_browser_capture', 'completed', 'skipped'].includes(retargetStep.status)) row = directorPipelines.updateStep(row.id, input.ownerSub, retargetStep.id, { status: 'needs_browser_capture', taskId: capture.id, output: { captureTaskId: capture.id, cursor: capture.cursor, frameCount: capture.frames.length }, warnings: ['请在打开的导演台浏览器中提交真实 MediaPipe 姿态帧；服务器不会伪造骨骼动作。'] }, scope)
  return row
}

function automaticBindings(scene: any, actors: number) {
  return (Array.isArray(scene.objects) ? scene.objects : []).filter((object: any) => object?.kind === 'character' && object?.locked !== true).slice(0, actors).map((object: any, actorIndex: number) => ({ actorIndex, targetObjectId: object.id }))
}

async function applyPipeline(input: DirectorPipelineActionInput, initial: DirectorPipelineRecord): Promise<Record<string, unknown>> {
  let row = await refresh(input, initial); const scope = scopeOf(input), retarget = step(row, 'retarget-motion')
  if (['completed', 'skipped'].includes(retarget.status)) {
    const current = currentScene(input).scene
    const appliedRevision = retarget.output?.appliedRevision
    const savedRevision = typeof appliedRevision === 'number' ? appliedRevision : null
    const marker = Array.isArray(current.appliedDrafts) && current.appliedDrafts.includes(row.id)
    // A replay is idempotent only while the scene still contains this
    // pipeline's saved revision. Manual edits after import must surface a
    // conflict instead of silently claiming the old operation was replayed.
    if (!marker || savedRevision === null || !Number.isSafeInteger(savedRevision) || current.revision !== savedRevision) throw new Error('场景修订冲突：导演台导入记录与当前场景不一致，请重新发起编排')
    // A lost response may be retried with the original base revision, while
    // a caller that has re-read the scene may send the saved/current revision.
    // Accept those equivalent idempotent tokens, but reject unrelated values.
    if (input.expectedRevision !== undefined && input.expectedRevision !== null
      && (!Number.isSafeInteger(input.expectedRevision)
        || ![row.baseRevision, savedRevision, current.revision].includes(input.expectedRevision as number))) throw new Error('场景修订冲突，请重新读取导演台')
    return publicResult(row, { replayed: true, scene: current, undo: retarget.output?.undo ?? [] })
  }
  if (retarget.status === 'needs_browser_capture') return publicResult(row, { needs_browser_capture: true, message: '请在浏览器导演台完成真实姿态帧采集后再导入；当前没有可导入骨骼帧。' })
  if (retarget.status !== 'needs_review') return publicResult(row, { needs_review: true, message: '参考分析或提取尚未完成，暂未改写场景。' })
  const { node, scene } = currentScene(input), expected = input.expectedRevision
  // Child analysis/capture was calibrated against the pipeline's base scene.
  // Do not rebase its commands over unrelated manual edits; require a fresh
  // pipeline when the scene moved since the child task was created.
  if (!Number.isSafeInteger(expected) || expected !== scene.revision || scene.revision !== row.baseRevision) throw new Error('场景修订冲突，请重新读取导演台并重新发起编排')
  let next: any, draftType = 'reference-events'
  const analysis = row.analysisId ? directorReferences.getAnalysis(row.analysisId, input.ownerSub) : null
  const selection = analysis ? selectionForPipeline(row, analysis, input) : null
  if (row.options.captureMotion === true) {
    const capture = analysis && selection ? captureForPipeline(row, retarget, selection, analysis, input) : null
    if (!capture || capture.status !== 'completed' || !capture.result) return publicResult(row, { needs_browser_capture: true, message: '动作捕捉尚未完成，未改写场景。' })
    const bindings = Array.isArray(input.bindings) ? input.bindings : automaticBindings(scene, capture.result.numActors)
    const draft = buildDirectorMotionDraft({ scene, capture: capture.result as any, bindings: bindings as any, options: input.options as any })
    // buildDirectorMotionDraft intentionally keeps the source revision so a
    // caller can review it. Persisting the approved draft is a new scene
    // revision, otherwise graph.ts rejects the write as a non-increment.
    next = { ...draft.scene, revision: scene.revision + 1 }; draftType = 'motion-capture'
    const extraction = analysis && selection ? extractionForPipeline(row, step(row, 'extract-performance'), selection, analysis, input) : null
    const referenceDraft = extraction?.result?.draft
    // Pose capture owns the character tracks. Merge only the reference camera
    // commands so approximate walk/wave beats cannot overwrite or overlap the
    // captured character motion in the same import.
    const cameraIds = new Set((Array.isArray(scene.objects) ? scene.objects : []).filter((object: any) => object?.kind === 'camera').map((object: any) => object.id))
    const cameraCommands = referenceDraft?.commands?.filter(command => cameraIds.has(command.target)) ?? []
    if (cameraCommands.length) next = applyDirectorCommands({ ...next, revision: scene.revision }, { baseRevision: row.baseRevision, commands: cameraCommands })
  } else {
    const extraction = analysis && selection ? extractionForPipeline(row, step(row, 'extract-performance'), selection, analysis, input) : null, draft = extraction?.result?.draft
    if (!draft?.commands?.length) return publicResult(row, { needs_review: true, message: extraction?.result?.draftError || '参考事件没有可直接导入的草稿，未改写场景。' })
    next = applyDirectorCommands(scene, { baseRevision: row.baseRevision, commands: draft.commands })
  }
  next.appliedDrafts = [...new Set([...(Array.isArray(scene.appliedDrafts) ? scene.appliedDrafts : []), row.id])].slice(-100)
  const undo = applyOps(input.filmId, [{ op: 'updateNode', id: node.id, patch: { data: { directorScene: next, directorExpectedRevision: scene.revision } } }], { canvasId: input.canvasId })
  const saved = nodes.get(node.id)?.data?.directorScene as any
  if (!saved) throw new Error('导演台导入后场景不存在')
  row = directorPipelines.updateStep(row.id, input.ownerSub, 'retarget-motion', { status: 'completed', revision: saved.revision, output: { draftType, appliedRevision: saved.revision, undo, undoCount: undo.length } }, scope)
  row = directorPipelines.updateStep(row.id, input.ownerSub, 'preview', { status: 'needs_browser_preview', output: { revision: saved.revision, message: '请在导演台浏览器中播放并审阅白模预演。' } }, scope)
  return publicResult(row, { applied: true, scene: clone(saved), undo, revision: saved.revision })
}

async function exportPipeline(input: DirectorPipelineActionInput, initial: DirectorPipelineRecord): Promise<Record<string, unknown>> {
  let row = await refresh(input, initial); const scope = scopeOf(input), format = text(input.format, 'format') as DirectorAnimationExportKind
  if (!['director-json', 'bvh', 'glb', 'gltf'].includes(format)) throw new Error('动画导出格式无效')
  const retarget = step(row, 'retarget-motion')
  if (!['completed', 'skipped'].includes(retarget.status)) return publicResult(row, { needs_browser_capture: retarget.status === 'needs_browser_capture', needs_review: true, message: '导出前必须先完成动作导入和导演台审阅。' })
  // The export store permits retrying a failed export with the same requestId.
  // Reopen the corresponding journal step first, otherwise a successful retry
  // would create a file and then be rejected by updateStep's failed-step guard.
  if (step(row, 'export-animation').status === 'failed') row = directorPipelines.retry(row.id, input.ownerSub, scope)
  const { node, scene } = currentScene(input), expected = input.expectedRevision
  if (!Number.isSafeInteger(expected)) throw new Error('场景修订冲突，请重新读取导演台')
  const rid = input.requestId == null ? `exp_${hash({ pipeline: initial.id, format }).slice(0, 56)}` : requestId(input.requestId), prior = findDirectorAnimationExportRequest(input.ownerSub, rid)
  if (prior && (prior.filmId !== input.filmId || prior.canvasId !== input.canvasId || prior.nodeId !== node.id || prior.kind !== format || prior.sourceRevision !== expected)) throw new Error('这枚导出请求号已经用于另一项工程操作')
  // A lost completed/running response remains recoverable after a later scene
  // edit. A new export or failed-export retry still needs the current scene.
  if ((!prior || prior.status === 'failed') && expected !== scene.revision) throw new Error('场景修订冲突，请重新读取导演台')
  // A capture imported through the browser can legitimately have no preview
  // callback yet.  Mark that checkpoint skipped before export so the ordered
  // journal cannot reject export merely because the user chose the file path.
  const preview = step(row, 'preview')
  if (!['completed', 'skipped'].includes(preview.status)) row = directorPipelines.updateStep(row.id, input.ownerSub, 'preview', { status: 'skipped', warnings: ['本次导出未收到浏览器播放回执；文件仍基于保存修订生成。'] }, scope)
  if (prior && prior.status !== 'failed') {
    const exportStep = step(row, 'export-animation')
    if (prior.status === 'completed') {
      if (!['completed', 'skipped'].includes(exportStep.status)) row = directorPipelines.updateStep(row.id, input.ownerSub, exportStep.id, { status: 'completed', taskId: prior.id, output: { exportId: prior.id, artifactId: prior.artifactId, sha256: prior.sha256, downloadUrl: `/api/director-exports/${encodeURIComponent(prior.id)}/download` } }, scope)
    } else if (exportStep.status === 'pending') {
      row = directorPipelines.updateStep(row.id, input.ownerSub, exportStep.id, { status: 'running', taskId: prior.id, output: { exportId: prior.id } }, scope)
    }
    return publicResult(row, { export: publicDirectorAnimationExport(prior), replayed: true })
  }
  const frameRate = 30, motionCaptureIds = (Array.isArray(scene.motionCaptures) ? scene.motionCaptures : []).map((capture: any) => capture?.captureId).filter((id: unknown): id is string => typeof id === 'string' && idRe.test(id)), requestHash = hash({ filmId: input.filmId, canvasId: input.canvasId, nodeId: node.id, kind: format, expectedRevision: scene.revision, frameRate, motionCaptureIds }), extension = format === 'director-json' ? 'json' : format
  const started = startDirectorAnimationExport({ id: prior?.id ?? `export_${hash({ rid, node: node.id }).slice(0, 24)}`, ownerSub: input.ownerSub, requestId: rid, requestHash, filmId: input.filmId, canvasId: input.canvasId, nodeId: node.id, kind: format, sourceRevision: scene.revision, motionCaptureIds, retargets: [], frameRate, duration: Number(scene.duration), frameCount: Math.round(Number(scene.duration) * frameRate) + 1, timecodeStart: '00:00:00:00', coordinateSystem: DIRECTOR_ANIMATION_COORDINATE_SYSTEM, unit: DIRECTOR_ANIMATION_UNIT, warnings: [], filename: `director-${input.filmId}-${input.canvasId}-r${scene.revision}.${extension}`, mimeType: format === 'director-json' ? 'application/json' : format === 'bvh' ? 'text/plain; charset=utf-8' : format === 'gltf' ? 'model/gltf+json' : 'model/gltf-binary' })
  if (started.replayed) {
    const exportStep = step(row, 'export-animation')
    if (started.record.status === 'completed') {
      if (!['completed', 'skipped'].includes(exportStep.status)) row = directorPipelines.updateStep(row.id, input.ownerSub, exportStep.id, { status: 'completed', taskId: started.record.id, output: { exportId: started.record.id, artifactId: started.record.artifactId, sha256: started.record.sha256, downloadUrl: `/api/director-exports/${encodeURIComponent(started.record.id)}/download` } }, scope)
    } else if (exportStep.status === 'pending') {
      row = directorPipelines.updateStep(row.id, input.ownerSub, exportStep.id, { status: 'running', taskId: started.record.id, output: { exportId: started.record.id } }, scope)
    }
    return publicResult(row, { export: publicDirectorAnimationExport(started.record), replayed: true })
  }
  let artifactId: string | null = null, path: string | null = null
  try {
    const result = exportDirectorAnimation({ scene, filmId: input.filmId, canvasId: input.canvasId, nodeId: node.id, sourceRevision: scene.revision, kind: format, frameRate, motionCaptureIds }), dir = resolve(paths.artifacts(input.filmId), 'director-animation')
    await mkdir(dir, { recursive: true }); path = relative(config.dataDir, resolve(dir, `${started.record.id}.${extension}`)).replaceAll('\\', '/')
    const full = resolve(config.dataDir, path), temp = `${full}.${process.pid}.tmp`; await writeFile(temp, result.data); await rename(temp, full)
    const artifact = artifacts.create({ filmId: input.filmId, nodeId: node.id, kind: 'animation', tier: null, model: 'director-animation', prompt: '', params: { exportId: started.record.id, ...result.metadata }, userId: input.ownerSub }); artifactId = artifact.id; artifacts.patch(artifact.id, { status: 'completed', path, points: 0, error: null })
    const completed = completeDirectorAnimationExport(started.record.id, input.ownerSub, { artifactId, path, sha256: result.sha256, warnings: result.metadata.warnings })
    // Further formats may be exported from the same completed pipeline. Keep
    // the first immutable journal result and return each new artifact directly.
    if (!['completed', 'skipped'].includes(step(row, 'export-animation').status)) row = directorPipelines.updateStep(row.id, input.ownerSub, 'export-animation', { status: 'completed', output: { exportId: completed.id, artifactId, sha256: result.sha256, downloadUrl: `/api/director-exports/${encodeURIComponent(completed.id)}/download` } }, scope)
    return publicResult(row, { export: publicDirectorAnimationExport(completed), artifact: artifacts.get(artifactId), replayed: false })
  } catch (error) {
    if (path) await rm(resolve(config.dataDir, path), { force: true }).catch(() => {})
    if (artifactId) artifacts.patch(artifactId, { status: 'failed', path: null, error: error instanceof Error ? error.message : String(error) })
    const failed = failDirectorAnimationExport(started.record.id, input.ownerSub, error instanceof Error ? error.message : String(error))
    if (!['failed', 'completed', 'skipped'].includes(step(row, 'export-animation').status)) directorPipelines.updateStep(row.id, input.ownerSub, 'export-animation', { status: 'failed', taskId: failed.id, error: failed.error || '动画导出失败' }, scope)
    throw error
  }
}

export async function runDirectorPipelineAction(input: DirectorPipelineActionInput): Promise<Record<string, unknown>> {
  if (!input.ownerSub || !input.filmId || !input.canvasId || !input.nodeId) throw new Error('导演台编排工程范围无效')
  const canvas = canvases.get(input.canvasId); if (!canvas || canvas.filmId !== input.filmId) throw new Error('导演台画布不属于当前工程')
  if (input.action === 'status' && input.jobId == null && input.requestId == null) return { pipelines: directorPipelines.list({ ownerSub: input.ownerSub, ...scopeOf(input) }).map(publicDirectorPipeline), filmId: input.filmId, canvasId: input.canvasId, nodeId: input.nodeId }
  if (input.action === 'start') {
    const { scene } = currentScene(input), rid = requestId(input.requestId), scope = scopeOf(input)
    const anyExisting = directorPipelines.findRequest(rid, input.ownerSub)
    if (anyExisting && (anyExisting.filmId !== input.filmId || anyExisting.canvasId !== input.canvasId || anyExisting.nodeId !== input.nodeId)) {
      throw new Error('这枚导演台编排请求号已经用于另一项工程操作')
    }
    const existing = directorPipelines.findRequest(rid, input.ownerSub, scope)
    if (existing) {
      if (!sameStartRequest(existing, input, scene)) throw new Error('这枚导演台编排请求号已经用于另一项操作')
      return publicResult(existing, { replayed: true })
    }
    const source = sourceNodeFor(input)
    // Re-measure an explicitly supplied source on every new pipeline. Upload
    // nodes can be replaced in place; re-registration updates the reference
    // snapshot/hash so a new request cannot silently reuse bytes from an older
    // analysis. An unfinished pipeline tied to the replaced source is then
    // rejected by its provenance checks and must be started again; completed
    // imports/exports remain replayable through the terminal journal.
    if (source) {
      // 本机只做临时中转（2026-10-15）：参考视频可能只在云上，sourcePathFor 要读文件头，先拉回来
      { const declared = source.type === 'upload' ? source.params.path : outputFiles(source)[0]; if (typeof declared === 'string') await localize(declared) }
      const path = sourcePathFor(source); await directorReferences.registerVideo({ filmId: input.filmId, canvasId: input.canvasId, nodeId: input.nodeId, sourceNodeId: source.id, ownerSub: input.ownerSub, sourcePath: path, sourceName: source.name || source.id, sourceKind: source.type === 'video' ? 'video' : 'upload', sourceRevision: scene.revision, media: { kind: 'video' } })
    }
    const reference = referenceFor(input, source), intent = text(input.intent, 'intent', 2000), expected = input.expectedRevision == null ? scene.revision : input.expectedRevision
    if (!Number.isSafeInteger(expected) || expected !== scene.revision) throw new Error('场景修订冲突，请重新读取导演台')
    const latestAnalysis = directorReferences.latestAnalysis(reference.id, input.ownerSub)
    // Reuse only an analysis tied to this exact source snapshot and scene
    // revision. A reference node may be replaced in place, so ID alone is not
    // sufficient provenance.
    const priorAnalysis = latestAnalysis
      && latestAnalysis.referenceVideoId === reference.id
      && latestAnalysis.filmId === input.filmId
      && latestAnalysis.canvasId === input.canvasId
      && latestAnalysis.nodeId === input.nodeId
      && latestAnalysis.baseRevision === expected
      && latestAnalysis.source?.hash === reference.sourceHash
      ? latestAnalysis : null
    let analysisId = priorAnalysis?.id
    if (!analysisId || priorAnalysis?.status === 'failed' || priorAnalysis?.status === 'cancelled') {
      const analysisRequest = { rid, reference: reference.id, revision: expected, sourceHash: reference.sourceHash }
      const childRequest = `ana_${hash(analysisRequest).slice(0, 56)}`
      const made = directorReferences.createAnalysis({ referenceVideoId: reference.id, filmId: input.filmId, canvasId: input.canvasId, nodeId: input.nodeId, ownerSub: input.ownerSub, requestId: childRequest, requestHash: hash(analysisRequest), baseRevision: expected, sourceIn: null, sourceOut: null })
      if (made.conflict) throw new Error('这枚参考分析请求号已经用于另一项操作')
      analysisId = made.analysis.id; if (!made.replayed) directorReferences.enqueue(analysisId, input.ownerSub)
    } else if (priorAnalysis && (priorAnalysis.status === 'queued' || priorAnalysis.status === 'running')) directorReferences.enqueue(analysisId, input.ownerSub)
    const created = directorPipelines.create({ ownerSub: input.ownerSub, requestId: rid, filmId: input.filmId, canvasId: input.canvasId, nodeId: input.nodeId, scene, referenceVideoId: reference.id, analysisId, intent, options: { captureMotion: input.captureMotion === true, format: input.format ?? null, sourceNodeId: input.sourceNodeId ?? null } }); if (created.conflict) throw new Error('这枚导演台编排请求号已经用于另一项操作')
    let row = created.pipeline; if (analysisId && !['completed', 'skipped'].includes(step(row, 'analyze-reference').status)) row = directorPipelines.updateStep(row.id, input.ownerSub, 'analyze-reference', { status: 'running', taskId: analysisId, output: { filmId: input.filmId, canvasId: input.canvasId, nodeId: input.nodeId, analysisId } }, scope)
    return publicResult(row, { replayed: created.replayed, analysisId, statusMessage: input.captureMotion === true ? '参考分析完成后需要浏览器真实姿态帧；不会伪造骨骼动作。' : '参考分析已登记，后续导入和预演在导演台浏览器中完成。' })
  }
  const record = findRecord(input); if (!record) throw new Error('导演台编排任务不存在或不属于当前工程')
  if (input.action === 'status') { const refreshed = await refresh(input, record); return publicResult(refreshed, { refreshed: refreshed.updatedAt !== record.updatedAt }) }
  if (input.action === 'retry') {
    const retried = directorPipelines.retry(record.id, input.ownerSub, scopeOf(input))
    const didRetry = record.status === 'failed' && retried.status !== 'failed'
    if (didRetry) retryChildren(retried, input)
    return publicResult(retried, { retried: didRetry })
  }
  if (input.action === 'cancel') {
    const cancelled = directorPipelines.cancel(record.id, input.ownerSub, scopeOf(input))
    if (cancelled.status === 'cancelled') cancelChildren(cancelled, input)
    return publicResult(cancelled, { cancelled: cancelled.status === 'cancelled' })
  }
  if (input.action === 'apply') return applyPipeline(input, record)
  if (input.action === 'export') return exportPipeline(input, record)
  throw new Error('无效导演台编排操作')
}
