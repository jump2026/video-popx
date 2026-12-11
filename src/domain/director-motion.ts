import { createHash } from 'node:crypto'
import { validateDirectorScene } from './director.ts'

/** A MediaPipe-compatible pose landmark.  Coordinates in `landmarks` are
 * normalised image coordinates; `worldLandmarks` are in the detector's world
 * coordinate system and are the only coordinates used for retargeting. */
export interface MotionLandmark { x: number; y: number; z: number; visibility: number }

export interface MotionActorFrame {
  actorIndex: number
  landmarks: MotionLandmark[]
  worldLandmarks: MotionLandmark[]
}

export interface MotionFrame {
  /** Source-video seconds (before the sceneStart/speed mapping). */
  time: number
  actors: MotionActorFrame[]
}

export interface DirectorMotionSegment { id: string; in: number; out: number }

export interface DirectorMotionCapture {
  id: string
  filmId: string
  canvasId: string
  nodeId: string
  selectionId: string
  referenceVideoId: string
  analysisId: string
  baseRevision: number
  sourceHash: string
  segments: DirectorMotionSegment[]
  sampleRate: 5 | 10 | 15
  numActors: 1 | 2
  status: 'queued' | 'running' | 'ready' | 'completed' | 'failed' | 'cancelled'
  frames: MotionFrame[]
  warnings?: string[]
}

export interface MotionValidationOptions {
  numActors: 1 | 2
  segments: readonly DirectorMotionSegment[]
  sampleRate: 5 | 10 | 15
}

export interface DirectorMotionBinding { actorIndex: number; targetObjectId: string }

export interface DirectorMotionOptions {
  smooth?: boolean
  fillGaps?: boolean
  footLock?: boolean
  rootMotion?: boolean
  unitScale?: number
  sceneStart?: number
  speed?: number
}

export interface DirectorMotionDraftStats {
  actors: number
  sourceFrames: number
  outputFrames: number
  interpolatedFrames: number
  droppedFrames: number
  smoothedFrames: number
  keyframes: number
  footLockedFeet: number
  maxGap: number
  duration: number
  bindings: number
}

export interface DirectorMotionCaptureSceneMeta {
  captureId: string
  filmId: string
  canvasId: string
  nodeId: string
  selectionId: string
  referenceVideoId: string
  analysisId: string
  sourceHash: string
  baseRevision: number
  sampleRate: 5 | 10 | 15
  numActors: 1 | 2
  segments: DirectorMotionSegment[]
  options: Required<DirectorMotionOptions>
  bindings: Array<{ actorIndex: number; targetObjectId: string; keyIds: string[] }>
}

export interface DirectorMotionDraft {
  baseRevision: number
  scene: any
  warnings: string[]
  stats: DirectorMotionDraftStats
  captureId: string
}

const LANDMARK_COUNT = 33
const ID = /^[A-Za-z0-9_-]{1,120}$/
const HASH = /^[a-f0-9]{32,128}$/i
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const clamp = (v: number, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v))
const rad = 180 / Math.PI
const round = (v: number, p = 5) => { const n = 10 ** p; return Math.round(v * n) / n }
const clone = <T>(v: T): T => structuredClone(v)
const fail = (message: string): never => { throw new Error(`导演台动作捕捉：${message}`) }

function validId(label: string, value: unknown): asserts value is string {
  if (typeof value !== 'string' || !ID.test(value)) fail(`${label}无效`)
}

function landmark(value: unknown, normalised: boolean): MotionLandmark {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail('姿态点必须为对象')
  const p = value as Record<string, unknown>
  const x = p.x, y = p.y, z = p.z, visibility = p.visibility
  if (![x, y, z, visibility].every(finite)) fail('姿态点包含非数字')
  const xn = x as number, yn = y as number, zn = z as number, vn = visibility as number
  if (vn < 0 || vn > 1) fail('姿态点可见度无效')
  if (normalised && (xn < 0 || xn > 1 || yn < 0 || yn > 1 || zn < -10 || zn > 10)) fail('归一化姿态点超出范围')
  if (!normalised && (Math.abs(xn) > 10000 || Math.abs(yn) > 10000 || Math.abs(zn) > 10000)) fail('世界姿态点超出范围')
  return { x: normalised ? clamp(xn) : xn, y: normalised ? clamp(yn) : yn, z: zn, visibility: clamp(vn) }
}

/** Validate and canonicalise detector output.  Sorting is deliberate: browser
 * capture can deliver decoded frames out of order after a seek. */
export function validateMotionFrames(raw: unknown, options: MotionValidationOptions): MotionFrame[] {
  const failLocal = (message: string): never => fail(message)
  if (!Array.isArray(raw) || !raw.length || raw.length > 12000) failLocal('姿态帧数量无效')
  if (![1, 2].includes(options?.numActors) || ![5, 10, 15].includes(options?.sampleRate)) failLocal('姿态采样参数无效')
  if (!Array.isArray(options?.segments) || !options.segments.length || options.segments.length > 200) failLocal('动作片段无效')
  const segments = options.segments.map((s, i) => {
    if (!s || typeof s !== 'object' || !finite(s.in) || !finite(s.out) || s.in < 0 || s.out <= s.in || s.out - s.in > 180) failLocal(`动作片段 ${i + 1} 范围无效`)
    validId('动作片段 ID', s.id)
    return s
  })
  if (new Set(segments.map(s => s.id)).size !== segments.length) failLocal('动作片段 ID 重复')
  const out = (raw as any[]).map((frame: any, index: number) => {
    if (!frame || typeof frame !== 'object' || Array.isArray(frame) || !finite((frame as any).time) || (frame as any).time < 0) failLocal(`第 ${index + 1} 帧时间无效`)
    const time = (frame as any).time as number
    if (!segments.some(s => time >= s.in - 1e-4 && time <= s.out + 1e-4)) failLocal(`第 ${index + 1} 帧不在已选片段内`)
    const actors = (frame as any).actors
    if (!Array.isArray(actors) || !actors.length || actors.length > options.numActors) failLocal(`第 ${index + 1} 帧人物数量无效`)
    const seen = new Set<number>()
    const canonical = actors.map((actor: any) => {
      if (!actor || !Number.isSafeInteger(actor.actorIndex) || actor.actorIndex < 0 || actor.actorIndex >= options.numActors || seen.has(actor.actorIndex)) failLocal(`第 ${index + 1} 帧人物索引无效`)
      seen.add(actor.actorIndex)
      if (!Array.isArray(actor.landmarks) || actor.landmarks.length !== LANDMARK_COUNT || !Array.isArray(actor.worldLandmarks) || actor.worldLandmarks.length !== LANDMARK_COUNT) failLocal(`第 ${index + 1} 帧姿态点必须为 33 个`)
      return { actorIndex: actor.actorIndex, landmarks: actor.landmarks.map((p: unknown) => landmark(p, true)), worldLandmarks: actor.worldLandmarks.map((p: unknown) => landmark(p, false)) }
    }).sort((a: MotionActorFrame, b: MotionActorFrame) => a.actorIndex - b.actorIndex)
    return { time, actors: canonical }
  }).sort((a: MotionFrame, b: MotionFrame) => a.time - b.time)
  for (let i = 1; i < out.length; i++) if (out[i]!.time - out[i - 1]!.time < 1e-5) failLocal('姿态帧时间重复')
  return out
}

function validateCapture(capture: DirectorMotionCapture): DirectorMotionCapture {
  if (!capture || typeof capture !== 'object') fail('动作捕捉来源无效')
  for (const [label, value] of Object.entries({ id: capture.id, filmId: capture.filmId, canvasId: capture.canvasId, nodeId: capture.nodeId, selectionId: capture.selectionId, referenceVideoId: capture.referenceVideoId, analysisId: capture.analysisId })) validId(label, value)
  if (!Number.isSafeInteger(capture.baseRevision) || capture.baseRevision < 0) fail('动作捕捉来源修订号无效')
  if (typeof capture.sourceHash !== 'string' || !HASH.test(capture.sourceHash)) fail('动作捕捉来源哈希无效')
  if (!Array.isArray(capture.segments) || !capture.segments.length) fail('动作捕捉片段无效')
  if (![1, 2].includes(capture.numActors) || ![5, 10, 15].includes(capture.sampleRate)) fail('动作捕捉采样参数无效')
  if (!['ready', 'completed'].includes(capture.status)) fail('动作捕捉尚未完成')
  return { ...clone(capture), frames: validateMotionFrames(capture.frames, { numActors: capture.numActors, segments: capture.segments, sampleRate: capture.sampleRate }) }
}

type V3 = [number, number, number]
const v = (a: MotionLandmark | V3): V3 => 'visibility' in (a as any) ? [(a as MotionLandmark).x, (a as MotionLandmark).y, (a as MotionLandmark).z] : a as V3
const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const mul = (a: V3, n: number): V3 => [a[0] * n, a[1] * n, a[2] * n]
const len = (a: V3) => Math.hypot(a[0], a[1], a[2])
const norm = (a: V3): V3 => { const n = len(a); return n > 1e-8 ? mul(a, 1 / n) : [0, 0, 0] }
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const midpoint = (a: V3, b: V3): V3 => mul(add(a, b), .5)

const idx = { nose: 0, leftShoulder: 11, rightShoulder: 12, leftElbow: 13, rightElbow: 14, leftWrist: 15, rightWrist: 16, leftHip: 23, rightHip: 24, leftKnee: 25, rightKnee: 26, leftAnkle: 27, rightAnkle: 28, leftHeel: 29, rightHeel: 30, leftFoot: 31, rightFoot: 32 } as const

function visible(a: MotionActorFrame, points: number[]): boolean { return points.every(i => a.worldLandmarks[i] && a.worldLandmarks[i]!.visibility >= .15) }
function segmentAngles(from: V3, to: V3): V3 {
  const d = norm(sub(to, from)); const horizontal = Math.hypot(d[0], d[2])
  return [Math.atan2(d[1], horizontal) * rad, Math.atan2(d[0], d[2]) * rad, 0]
}
function angleDelta(a: V3, b: V3): V3 { return [a[0] - b[0], ((a[1] - b[1] + 540) % 360) - 180, a[2] - b[2]] }

interface PoseSample { sourceTime: number; root: V3; rotation: V3; joints: Record<string, V3>; feet: { left: V3; right: V3 }; confidence: number; interpolated?: boolean }

function rawPose(actor: MotionActorFrame, calibration: { origin: V3; scale: number; basis: V3; initialSegments: Record<string, V3>; imageOrigin: V3; imageScale: number }, unitScale: number, rootMotion: boolean): PoseSample | null {
  if (!visible(actor, [idx.leftHip, idx.rightHip, idx.leftShoulder, idx.rightShoulder])) return null
  const p = actor.worldLandmarks.map(v) as V3[]
  const pelvis = midpoint(p[idx.leftHip]!, p[idx.rightHip]!)
  const shoulder = midpoint(p[idx.leftShoulder]!, p[idx.rightShoulder]!)
  const right = norm(sub(p[idx.rightHip]!, p[idx.leftHip]!)); const up = norm(sub(shoulder, pelvis)); const forward = norm(cross(right, up))
  const yaw = Math.atan2(forward[0], forward[2]) * rad
  const pitch = Math.atan2(forward[1], Math.hypot(forward[0], forward[2])) * rad
  const roll = Math.atan2(right[1], Math.hypot(right[0], right[2])) * rad
  const currentBasis: V3 = [pitch, yaw, roll]
  const rotation: V3 = angleDelta(currentBasis, calibration.basis)
  // MediaPipe world landmarks are hip-centred, so their pelvis coordinate
  // cannot recover camera-relative translation. Estimate root movement from
  // the normalised image landmarks instead. This is deliberately an
  // image-plane estimate; depth-truth requires a calibrated camera or a
  // separate world tracker and is reported as a limitation in the draft.
  const image = actor.landmarks.map(v) as V3[]
  const imagePelvis = midpoint(image[idx.leftHip]!, image[idx.rightHip]!)
  const imageDelta = sub(imagePelvis, calibration.imageOrigin)
  const root = rootMotion ? [imageDelta[0] * calibration.imageScale * unitScale, 0, imageDelta[2] * calibration.imageScale * unitScale] as V3 : [0, 0, 0]
  const pairs: Array<[string, number, number]> = [
    ['leftArm', idx.leftShoulder, idx.leftElbow], ['rightArm', idx.rightShoulder, idx.rightElbow],
    ['leftElbow', idx.leftElbow, idx.leftWrist], ['rightElbow', idx.rightElbow, idx.rightWrist],
    ['leftLeg', idx.leftHip, idx.leftKnee], ['rightLeg', idx.rightHip, idx.rightKnee],
    ['leftKnee', idx.leftKnee, idx.leftAnkle], ['rightKnee', idx.rightKnee, idx.rightAnkle],
    ['torso', idx.leftHip, idx.leftShoulder], ['head', idx.leftShoulder, idx.nose],
  ]
  const joints: Record<string, V3> = {}
  for (const [name, a, b] of pairs) if (visible(actor, [a, b])) {
    const delta = angleDelta(segmentAngles(p[a]!, p[b]!), calibration.initialSegments[name] ?? [0, 0, 0])
    const parent = name.endsWith('Elbow') ? name.replace('Elbow', 'Arm') : name.endsWith('Knee') ? name.replace('Knee', 'Leg') : null
    joints[name] = (parent && joints[parent] ? sub(delta, joints[parent]) : delta).map(value => round(value)) as V3
  }
  // Feet are kept in the same calibrated units as root motion.  This makes
  // the contact solver independent of detector units and lets its correction
  // be represented as an ordinary editable root translation.
  const feet = { left: mul(sub(p[idx.leftAnkle]!, calibration.origin), unitScale / calibration.scale), right: mul(sub(p[idx.rightAnkle]!, calibration.origin), unitScale / calibration.scale) }
  const confidence = [idx.leftHip, idx.rightHip, idx.leftShoulder, idx.rightShoulder, idx.leftKnee, idx.rightKnee, idx.leftAnkle, idx.rightAnkle].reduce((sum, i) => sum + (actor.worldLandmarks[i]?.visibility ?? 0), 0) / 8
  return { sourceTime: 0, root: root.map(value => round(value)) as V3, rotation: rotation.map(value => round(value)) as V3, joints, feet, confidence: round(confidence) }
}

function stableId(...parts: unknown[]): string { return `mkey_${createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 24)}` }

function interpolate(a: PoseSample, b: PoseSample, t: number): PoseSample {
  const mix = (x: V3, y: V3): V3 => x.map((v, i) => v + (y[i]! - v) * t) as V3
  const joints: Record<string, V3> = {}
  for (const name of new Set([...Object.keys(a.joints), ...Object.keys(b.joints)])) joints[name] = mix(a.joints[name] ?? b.joints[name]!, b.joints[name] ?? a.joints[name]!)
  return { sourceTime: a.sourceTime + (b.sourceTime - a.sourceTime) * t, root: mix(a.root, b.root), rotation: mix(a.rotation, b.rotation), joints, feet: { left: mix(a.feet.left, b.feet.left), right: mix(a.feet.right, b.feet.right) }, confidence: Math.min(a.confidence, b.confidence), interpolated: true }
}

function smoothSamples(samples: PoseSample[]): PoseSample[] {
  if (samples.length < 3) return samples
  return samples.map((sample, i) => {
    const a = samples[Math.max(0, i - 1)]!, b = samples[i]!, c = samples[Math.min(samples.length - 1, i + 1)]!
    const avg = (x: V3, y: V3, z: V3): V3 => x.map((v, j) => (v + y[j]! + z[j]!) / 3) as V3
    const joints: Record<string, V3> = {}
    for (const name of Object.keys(b.joints)) joints[name] = avg(a.joints[name] ?? b.joints[name]!, b.joints[name]!, c.joints[name] ?? b.joints[name]!)
    return { ...b, root: avg(a.root, b.root, c.root), rotation: avg(a.rotation, b.rotation, c.rotation), joints }
  })
}

function footLock(samples: PoseSample[]): number {
  let locked = 0
  for (const side of ['left', 'right'] as const) {
    const floor = Math.min(...samples.map(sample => sample.feet[side][1]))
    let runStart = -1
    for (let i = 1; i <= samples.length; i++) {
      const moving = i < samples.length && len(sub(samples[i]!.feet[side], samples[i - 1]!.feet[side])) < .025 && Math.abs(samples[i]!.feet[side][1] - floor) < .12 && Math.abs(samples[i - 1]!.feet[side][1] - floor) < .12
      if (moving && runStart < 0) runStart = i - 1
      if ((!moving || i === samples.length) && runStart >= 0) {
        if (i - runStart >= 2) {
          const anchor = samples[runStart]!.feet[side]
          for (let j = runStart; j < i; j++) { const d = sub(samples[j]!.feet[side], anchor); samples[j]!.root = [samples[j]!.root[0] - d[0], samples[j]!.root[1], samples[j]!.root[2] - d[2]] }
          locked++; for (let j = runStart; j < i; j++) samples[j]!.feet[side] = clone(anchor)
        }
        runStart = -1
      }
    }
  }
  return locked
}

function requiredOptions(options?: DirectorMotionOptions): Required<DirectorMotionOptions> {
  const result = { smooth: options?.smooth !== false, fillGaps: options?.fillGaps !== false, footLock: options?.footLock === true, rootMotion: options?.rootMotion !== false, unitScale: options?.unitScale ?? 1, sceneStart: options?.sceneStart ?? 0, speed: options?.speed ?? 1 }
  if (!finite(result.unitScale) || result.unitScale <= 0 || result.unitScale > 100 || !finite(result.sceneStart) || result.sceneStart < 0 || !finite(result.speed) || result.speed <= 0 || result.speed > 100) fail('动作捕捉处理参数无效')
  return result
}

function removeOwnKeys(scene: any, captureId: string): { scene: any; found?: DirectorMotionCaptureSceneMeta } {
  const result = clone(scene); const list = Array.isArray(result.motionCaptures) ? result.motionCaptures : []
  const found = list.find((m: any) => m?.captureId === captureId) as DirectorMotionCaptureSceneMeta | undefined
  if (found) {
    const own = new Set(found.bindings?.flatMap(b => b.keyIds) ?? [])
    for (const object of result.objects ?? []) if (Array.isArray(object.keys)) object.keys = object.keys.filter((key: any) => !own.has(key?.id))
    result.motionCaptures = list.filter((m: any) => m?.captureId !== captureId)
  }
  return { scene: result, found }
}

/** Build an editable, revision-guarded scene draft from detector landmarks.
 * No persistence occurs here; a caller may review and save `draft.scene`. */
export function buildDirectorMotionDraft(input: { scene: unknown; capture: DirectorMotionCapture; bindings: DirectorMotionBinding[]; options?: DirectorMotionOptions }): DirectorMotionDraft {
  const capture = validateCapture(input.capture)
  const sourceScene: any = clone(input.scene)
  validateDirectorScene(sourceScene)
  if (sourceScene.revision !== capture.baseRevision) fail('场景修订已变化，请重新捕捉')
  const options = requiredOptions(input.options)
  if (!Array.isArray(input.bindings) || !input.bindings.length || input.bindings.length > capture.numActors) fail('角色绑定数量无效')
  const bindings = input.bindings.map(binding => {
    if (!Number.isSafeInteger(binding.actorIndex) || binding.actorIndex < 0 || binding.actorIndex >= capture.numActors) fail('角色绑定索引无效')
    validId('目标角色 ID', binding.targetObjectId)
    const target = sourceScene.objects.find((o: any) => o.id === binding.targetObjectId && o.kind === 'character')
    if (!target) fail('动作目标必须是当前场景角色')
    if (target.locked) fail('动作目标角色已锁定，请先解锁后导入')
    return { actorIndex: binding.actorIndex, targetObjectId: binding.targetObjectId }
  })
  if (new Set(bindings.map(b => b.actorIndex)).size !== bindings.length || new Set(bindings.map(b => b.targetObjectId)).size !== bindings.length) fail('角色绑定不能重复')
  const warnings: string[] = [...(capture.warnings ?? [])].filter(w => typeof w === 'string').slice(0, 100)
  if (options.rootMotion) warnings.push('根节点位移由归一化视频坐标估计，未宣称真实世界深度位移')
  const { scene, found: previous } = removeOwnKeys(sourceScene, capture.id)
  if (previous && previous.sourceHash !== capture.sourceHash) fail('同一动作捕捉 ID 的来源哈希不一致')
  if (previous && previous.bindings?.some((binding) => scene.objects.some((object: any) => object.id === binding.targetObjectId && object.locked))) fail('已有动作捕捉目标角色已锁定，请先解锁后重绑定')
  const sourceOrigin = capture.segments[0]!.in
  const outputMeta: DirectorMotionCaptureSceneMeta = { captureId: capture.id, filmId: capture.filmId, canvasId: capture.canvasId, nodeId: capture.nodeId, selectionId: capture.selectionId, referenceVideoId: capture.referenceVideoId, analysisId: capture.analysisId, sourceHash: capture.sourceHash, baseRevision: capture.baseRevision, sampleRate: capture.sampleRate, numActors: capture.numActors, segments: clone(capture.segments), options, bindings: [] }
  const stats: DirectorMotionDraftStats = { actors: capture.numActors, sourceFrames: capture.frames.length, outputFrames: 0, interpolatedFrames: 0, droppedFrames: 0, smoothedFrames: 0, keyframes: 0, footLockedFeet: 0, maxGap: 0, duration: 0, bindings: bindings.length }

  for (const binding of bindings) {
    const target = scene.objects.find((o: any) => o.id === binding.targetObjectId)!
    const actorFrames = capture.frames.map(frame => ({ frame, actor: frame.actors.find(a => a.actorIndex === binding.actorIndex) })).filter(x => x.actor)
    stats.droppedFrames += Math.max(0, capture.frames.length - actorFrames.length)
    if (!actorFrames.length) { warnings.push(`人物 ${binding.actorIndex + 1} 没有可用姿态帧`); continue }
    const firstActor = actorFrames.find(x => visible(x.actor!, [idx.leftHip, idx.rightHip, idx.leftShoulder, idx.rightShoulder]))?.actor
    if (!firstActor) { warnings.push(`人物 ${binding.actorIndex + 1} 缺少骨盆或肩部，无法校准`); stats.droppedFrames += actorFrames.length; continue }
    const fp = firstActor.worldLandmarks.map(v) as V3[]; const origin = midpoint(fp[idx.leftHip]!, fp[idx.rightHip]!); const shoulder = midpoint(fp[idx.leftShoulder]!, fp[idx.rightShoulder]!); const scale = Math.max(len(sub(shoulder, origin)), len(sub(fp[idx.rightHip]!, fp[idx.leftHip]!)), .001)
    const imagePoints = firstActor.landmarks.map(v) as V3[]; const imageOrigin = midpoint(imagePoints[idx.leftHip]!, imagePoints[idx.rightHip]!); const imageShoulder = midpoint(imagePoints[idx.leftShoulder]!, imagePoints[idx.rightShoulder]!); const imageScale = 1 / Math.max(len(sub(imageShoulder, imageOrigin)), .001)
    const right = norm(sub(fp[idx.rightHip]!, fp[idx.leftHip]!)); const up = norm(sub(shoulder, origin)); const forward = norm(cross(right, up)); const basis: V3 = [Math.atan2(forward[1], Math.hypot(forward[0], forward[2])) * rad, Math.atan2(forward[0], forward[2]) * rad, Math.atan2(right[1], Math.hypot(right[0], right[2])) * rad]
    const initialSegments: Record<string, V3> = {}; const initialPairs: Array<[string, number, number]> = [['leftArm', idx.leftShoulder, idx.leftElbow], ['rightArm', idx.rightShoulder, idx.rightElbow], ['leftElbow', idx.leftElbow, idx.leftWrist], ['rightElbow', idx.rightElbow, idx.rightWrist], ['leftLeg', idx.leftHip, idx.leftKnee], ['rightLeg', idx.rightHip, idx.rightKnee], ['leftKnee', idx.leftKnee, idx.leftAnkle], ['rightKnee', idx.rightKnee, idx.rightAnkle], ['torso', idx.leftHip, idx.leftShoulder], ['head', idx.leftShoulder, idx.nose]]
    for (const [name, a, b] of initialPairs) if (visible(firstActor, [a, b])) initialSegments[name] = segmentAngles(fp[a]!, fp[b]!)
    let samples: PoseSample[] = []
    for (const { frame, actor } of actorFrames) { const sample = rawPose(actor!, { origin, scale, basis, initialSegments, imageOrigin, imageScale }, options.unitScale, options.rootMotion); if (sample) { sample.sourceTime = frame.time; samples.push(sample) } else stats.droppedFrames++ }
    const before = samples.length
    if (options.fillGaps && samples.length > 1) {
      const filled: PoseSample[] = []
      for (let i = 0; i < samples.length - 1; i++) { const a = samples[i]!, b = samples[i + 1]!; filled.push(a); const gap = b.sourceTime - a.sourceTime; stats.maxGap = Math.max(stats.maxGap, gap); if (gap > 1.5 / capture.sampleRate && gap <= .5) { const steps = Math.max(1, Math.round(gap * capture.sampleRate) - 1); for (let j = 1; j <= steps; j++) { filled.push(interpolate(a, b, j / (steps + 1))); stats.interpolatedFrames++ } } else if (gap > .5) warnings.push(`人物 ${binding.actorIndex + 1} 在 ${round(a.sourceTime)}–${round(b.sourceTime)} 秒存在长遮挡，未自动补帧`) }
      if (samples.length) filled.push(samples.at(-1)!); samples = filled
    } else for (let i = 1; i < samples.length; i++) stats.maxGap = Math.max(stats.maxGap, samples[i]!.sourceTime - samples[i - 1]!.sourceTime)
    if (options.smooth) { samples = smoothSamples(samples); stats.smoothedFrames += samples.length }
    if (options.footLock) stats.footLockedFeet += footLock(samples)
    if (!samples.length) continue
    const max = 500; if (samples.length > max) { const stride = Math.ceil(samples.length / max); samples = samples.filter((_, i) => i % stride === 0 || i === samples.length - 1); warnings.push(`人物 ${binding.actorIndex + 1} 采样超过 500 个关键帧，已按时间均匀降采样`) }
    const ownIds: string[] = []; const firstTime = options.sceneStart + (samples[0]!.sourceTime - sourceOrigin) * options.speed; const lastTime = options.sceneStart + (samples.at(-1)!.sourceTime - sourceOrigin) * options.speed
    if (firstTime < -1e-4 || lastTime > sourceScene.duration + 1e-4) fail(`人物 ${binding.actorIndex + 1} 映射后超出导演台时长`)
    const basePos: V3 = Array.isArray(target.position) ? target.position : [0, 0, 0]; const baseRot: V3 = Array.isArray(target.rotation) ? target.rotation : [0, 0, 0]
    // A captured motion track is an explicit animation track.  New director
    // characters default to track=false, so enable it before adding keys or
    // the scene validator would reject the otherwise valid draft.
    target.track = true
    const oldKeys = Array.isArray(target.keys) ? target.keys : []
    for (const key of oldKeys) if (typeof key?.id === 'string' && !previous?.bindings?.some(b => b.keyIds.includes(key.id)) && key.time >= firstTime - 1e-5 && key.time <= lastTime + 1e-5 && (!key.channels || key.channels.includes('pose') || key.channels.includes('position') || key.channels.includes('rotation'))) fail(`角色 ${target.name || target.id} 的手动关键帧与动作捕捉重叠`)
    for (let i = 0; i < samples.length; i++) {
      const sample = samples[i]!; const time = round(options.sceneStart + (sample.sourceTime - sourceOrigin) * options.speed); const position = add(basePos, sample.root); const rotation = add(baseRot, sample.rotation); const id = stableId(capture.id, binding.actorIndex, binding.targetObjectId, round(sample.sourceTime), i); const key: any = { id, time, position: position.map(value => round(value)), rotation: rotation.map(value => round(value)), jointAngles: clone(sample.joints), channels: ['position', 'rotation', 'pose'], motionCaptureId: capture.id, sourceTime: round(sample.sourceTime), sourceHash: capture.sourceHash, confidence: sample.confidence }
      key.ikTargets = { leftFoot: sample.feet.left.map(value => round(value)), rightFoot: sample.feet.right.map(value => round(value)) }
      target.keys ??= []; target.keys.push(key); ownIds.push(id); stats.keyframes++; stats.outputFrames++; stats.duration = Math.max(stats.duration, time)
    }
    outputMeta.bindings.push({ actorIndex: binding.actorIndex, targetObjectId: binding.targetObjectId, keyIds: ownIds })
  }
  if (!outputMeta.bindings.length) fail('没有可导入的动作帧')
  scene.motionCaptures = [...(Array.isArray(scene.motionCaptures) ? scene.motionCaptures : []), outputMeta]
  stats.actors = outputMeta.bindings.length
  scene.revision = capture.baseRevision
  return { baseRevision: capture.baseRevision, scene, warnings: [...new Set(warnings)].slice(0, 200), stats, captureId: capture.id }
}

/** Remove only keys recorded as belonging to this capture.  User-authored
 * keys and other captures are left intact. */
export function removeDirectorMotionCapture(scene: unknown, captureId: string): any {
  validId('动作捕捉 ID', captureId)
  const input: any = clone(scene); validateDirectorScene(input)
  const { scene: result, found } = removeOwnKeys(input, captureId)
  if (!found) return result
  result.motionCaptures = (result.motionCaptures ?? []).filter((meta: any) => meta?.captureId !== captureId)
  return result
}

/** Public aliases used by task runners and the stage-8 HTTP adapter. */
export const validateDirectorMotionCapture = validateCapture
export const normalizeMotionCapture = validateCapture
