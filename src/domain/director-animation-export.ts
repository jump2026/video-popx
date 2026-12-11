import { createHash } from 'node:crypto'
import { validateDirectorScene } from './director.ts'

/**
 * Stage 9 animation encoders.
 *
 * The director stores animation in scene keys (the dense detector samples are
 * deliberately kept outside the scene).  This module turns those keys into a
 * deterministic, self contained exchange file.  It does not read asset paths
 * or fetch a character model: BVH and GLB exports are intentionally a small
 * neutral skeleton, so an export can be opened on a machine that cannot access
 * the originating project.  A consuming application can replace the neutral
 * skeleton with its own rig using the included rig map and stable IDs.
 */

export type DirectorAnimationExportKind = 'director-json' | 'bvh' | 'glb' | 'gltf'

/**
 * The first exchange formats are emitted in the director's native frame and
 * scale.  Until an explicit conversion layer exists, accepting another label
 * would produce metadata that disagrees with the actual numbers in the file.
 */
export const DIRECTOR_ANIMATION_COORDINATE_SYSTEM = 'director-y-up' as const
export const DIRECTOR_ANIMATION_UNIT = 'meter' as const

export interface DirectorAnimationExportInput {
  scene: unknown
  filmId: string
  canvasId: string
  nodeId: string
  sourceRevision?: number
  kind: DirectorAnimationExportKind
  frameRate?: number
  timecodeStart?: string
  coordinateSystem?: string
  unit?: string
  /** Optional subset. Omitted means every character with an animation track. */
  objectIds?: string[]
  /** Optional output duration in seconds. Defaults to the saved scene duration. */
  duration?: number
  /** Additive metadata from the durable motion capture task. */
  motionCaptureIds?: string[]
}

export interface DirectorAnimationKey {
  time: number
  position: [number, number, number]
  rotation: [number, number, number]
  jointAngles: Record<string, [number, number, number]>
  sourceTime?: number
  confidence?: number
  motionCaptureId?: string
  sourceHash?: string
  ikTargets?: Record<string, [number, number, number]>
  channels?: string[]
}

export interface DirectorAnimationTrack {
  objectId: string
  name: string
  actorIndex: number
  skeleton: 'director-v1'
  rigMap: Record<string, string>
  keys: DirectorAnimationKey[]
  warnings: string[]
}

export interface DirectorAnimationExportMetadata {
  version: 1
  kind: DirectorAnimationExportKind
  filmId: string
  canvasId: string
  nodeId: string
  sourceRevision: number
  frameRate: number
  duration: number
  frameCount: number
  timecodeStart: string
  coordinateSystem: string
  unit: string
  motionCaptureIds: string[]
  retargets: Array<{ motionCaptureId: string; actorIndex?: number; targetObjectId: string }>
  tracks: Array<{
    objectId: string
    name: string
    actorIndex: number
    skeleton: 'director-v1'
    rigMap: Record<string, string>
    keyframeCount: number
    warningCount: number
  }>
  warnings: string[]
}

export interface DirectorAnimationExportResult {
  kind: DirectorAnimationExportKind
  filename: string
  mimeType: string
  data: Uint8Array
  metadata: DirectorAnimationExportMetadata
  sha256: string
}

type V3 = [number, number, number]
type V4 = [number, number, number, number]

const JOINTS = [
  // `body` is a real editor joint (the parent of torso and both legs).  It
  // must be present in an exchange skeleton; folding it into the object root
  // changes the pivot and loses authored whole-body turns.
  'body', 'torso', 'head',
  'leftArm', 'leftElbow', 'rightArm', 'rightElbow',
  'leftLeg', 'leftKnee', 'rightLeg', 'rightKnee',
] as const
type JointName = typeof JOINTS[number]

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const round = (value: number, places = 6): number => {
  const m = 10 ** places
  return Math.round(value * m) / m
}
const clone = <T>(value: T): T => structuredClone(value)
const idRe = /^[a-zA-Z0-9_-]{1,80}$/
// Keep exported GLB files within the same 20 MB bound used by the director
// model importer (`validateDirectorGlb`).  A shared ceiling prevents an
// artifact that the export endpoint accepts from being rejected on re-import.
export const DIRECTOR_ANIMATION_EXPORT_MAX_BYTES = 20 * 1024 * 1024

function fail(message: string): never {
  throw new Error(`导演台动画导出：${message}`)
}

function id(name: string, value: unknown): string {
  if (typeof value !== 'string' || !idRe.test(value)) fail(`${name}无效`)
  return value
}

function vec(value: unknown, fallback: V3 = [0, 0, 0]): V3 {
  if (!Array.isArray(value) || value.length !== 3 || !value.every(finite)) return [...fallback] as V3
  return value.map((component) => round(component)) as V3
}

function angles(primary: unknown, fallback?: unknown, pose?: unknown): Record<string, V3> {
  const sources = [primary, fallback].filter((value) => value && typeof value === 'object' && !Array.isArray(value)) as Record<string, unknown>[]
  const result: Record<string, V3> = {}
  for (const source of sources) for (const [name, raw] of Object.entries(source)) {
    if (Array.isArray(raw) && raw.length === 3 && raw.every(finite)) {
      result[name] = raw.map((component) => round(component)) as V3
      continue
    }
    // Legacy/reference-v1 characters store one semantic angle per joint in
    // `joints`; the runtime interprets it as local X, except for the T-pose
    // arm controls which intentionally use local Z.
    if (finite(raw) && !Object.hasOwn(result, name)) {
      const axis = pose === 'T型' && (name === 'leftArm' || name === 'rightArm') ? 2 : 0
      const value: V3 = [0, 0, 0]
      value[axis] = round(raw)
      result[name] = value
    }
  }
  return result
}

function keyOf(raw: any): DirectorAnimationKey {
  const ikTargets = raw.ikTargets && typeof raw.ikTargets === 'object' && !Array.isArray(raw.ikTargets)
    ? Object.fromEntries(Object.entries(raw.ikTargets).filter(([name, value]) => ['leftFoot', 'rightFoot'].includes(name) && Array.isArray(value) && value.length === 3 && value.every(finite)).map(([name, value]) => [name, (value as number[]).map((component) => round(component))])) as Record<string, V3>
    : undefined
  return {
    time: round(Number(raw.time)),
    position: vec(raw.position),
    rotation: vec(raw.rotation),
    jointAngles: angles(raw.jointAngles, raw.joints, raw.pose),
    ...(finite(raw.sourceTime) ? { sourceTime: round(raw.sourceTime) } : {}),
    ...(finite(raw.confidence) ? { confidence: round(raw.confidence) } : {}),
    ...(typeof raw.motionCaptureId === 'string' ? { motionCaptureId: raw.motionCaptureId } : {}),
    ...(typeof raw.sourceHash === 'string' && /^[a-f0-9]{64}$/i.test(raw.sourceHash) ? { sourceHash: raw.sourceHash.toLowerCase() } : {}),
    ...(ikTargets && Object.keys(ikTargets).length ? { ikTargets } : {}),
    ...(Array.isArray(raw.channels) && raw.channels.every((channel: unknown) => typeof channel === 'string') ? { channels: [...raw.channels] } : {}),
  }
}

function timelineRotation(a: number, b: number, t: number): number {
  const raw = b - a
  // Match director-timeline's authored-branch rule: canonical rotations use
  // the short arc across +/-180, while explicit turns outside that range stay
  // unwrapped. This keeps exported camera/object rotation identical to the
  // preview rather than applying a shortest-arc policy unconditionally.
  const delta = Math.abs(a) <= 180 && Math.abs(b) <= 180 && Math.abs(raw) > 180
    ? ((raw % 360 + 540) % 360) - 180
    : raw
  return round(a + delta * t)
}

function interpolateKey(a: DirectorAnimationKey, b: DirectorAnimationKey, time: number): DirectorAnimationKey {
  const span = b.time - a.time
  const t = span > 1e-9 ? Math.max(0, Math.min(1, (time - a.time) / span)) : 0
  const position = a.position.map((v, i) => round(v + (b.position[i]! - v) * t)) as V3
  const rotation = a.rotation.map((v, i) => timelineRotation(v, b.rotation[i]!, t)) as V3
  const jointAngles: Record<string, V3> = {}
  for (const name of new Set([...Object.keys(a.jointAngles), ...Object.keys(b.jointAngles)])) {
    const x = a.jointAngles[name] ?? b.jointAngles[name] ?? [0, 0, 0]
    const y = b.jointAngles[name] ?? a.jointAngles[name] ?? x
    // `interpolateJoints` in the live director uses ordinary linear Euler
    // interpolation (including authored turns across the seam). Keep the
    // exchange sampler numerically identical to that preview behavior.
    jointAngles[name] = x.map((v, i) => round(v + (y[i]! - v) * t)) as V3
  }
  return {
    time: round(time), position, rotation, jointAngles,
    ...(finite(a.sourceTime) && finite(b.sourceTime) ? { sourceTime: round(a.sourceTime! + (b.sourceTime! - a.sourceTime!) * t) } : {}),
    confidence: round(Math.min(a.confidence ?? 1, b.confidence ?? 1)),
    ...(a.motionCaptureId || b.motionCaptureId ? { motionCaptureId: a.motionCaptureId ?? b.motionCaptureId } : {}),
  }
}

function sampleTrack(track: DirectorAnimationTrack, duration: number, frameRate: number): DirectorAnimationKey[] {
  const frameCount = Math.max(1, Math.round(duration * frameRate) + 1)
  const out: DirectorAnimationKey[] = []
  for (let i = 0; i < frameCount; i++) {
    const time = i === frameCount - 1 ? duration : i / frameRate
    if (time <= track.keys[0]!.time) out.push({ ...clone(track.keys[0]!), time: round(time) })
    else if (time >= track.keys.at(-1)!.time) out.push({ ...clone(track.keys.at(-1)!), time: round(time) })
    else {
      let hi = 1
      while (hi < track.keys.length && track.keys[hi]!.time < time) hi++
      out.push(interpolateKey(track.keys[hi - 1]!, track.keys[hi]!, time))
    }
  }
  return out
}

function inferActorIndex(object: any, index: number, scene: any): number {
  const byObject = new Map<string, number>()
  for (const capture of Array.isArray(scene.motionCaptures) ? scene.motionCaptures : []) {
    for (const binding of Array.isArray(capture?.bindings) ? capture.bindings : []) {
      if (typeof binding?.targetObjectId === 'string' && Number.isSafeInteger(binding?.actorIndex)) byObject.set(binding.targetObjectId, Number(binding.actorIndex))
    }
  }
  if (byObject.has(object.id)) return byObject.get(object.id)!
  const values = object.keys?.map((key: any) => key?.actorIndex).filter((v: unknown) => Number.isSafeInteger(v)) ?? []
  return values.length ? Number(values[0]) : index
}

function inferRigMap(object: any): Record<string, string> {
  if (!object.rigMap || typeof object.rigMap !== 'object' || Array.isArray(object.rigMap)) return {}
  return Object.fromEntries(Object.entries(object.rigMap).filter(([k, v]) => typeof v === 'string' && JOINTS.includes(k as JointName))) as Record<string, string>
}

/** Extract deterministic, sorted tracks from a validated director scene. */
export function collectDirectorAnimationTracks(scene: unknown, objectIds?: readonly string[]): DirectorAnimationTrack[] {
  const source: any = clone(scene)
  validateDirectorScene(source)
  const wanted = objectIds ? new Set(objectIds.map((value) => id('对象 ID', value))) : null
  const tracks: DirectorAnimationTrack[] = []
  let actorIndex = 0
  for (const object of source.objects as any[]) {
    if (object.kind !== 'character' || (wanted && !wanted.has(object.id))) continue
    const rawKeys = Array.isArray(object.keys) ? object.keys : []
    const keys = rawKeys
      .filter((key: any) => key && finite(key.time))
      .map((key: any) => keyOf(key) as DirectorAnimationKey)
      .sort((a: DirectorAnimationKey, b: DirectorAnimationKey) => a.time - b.time)
    const warnings: string[] = []
    if ((Array.isArray(object.motionClips) && object.motionClips.length) || object.autoWalk === true || typeof object.pathId === 'string') {
      warnings.push('角色含未烘焙的动作片段或路径动画；二进制交换格式不会静默丢弃，需先烘焙')
    }
    if (!keys.length) {
      // A static character still gets one frame. This makes a scene with a
      // manually posed actor exportable and keeps the result deterministic.
      keys.push({ time: 0, position: vec(object.position), rotation: vec(object.rotation), jointAngles: angles(object.jointAngles, object.joints, object.pose) })
      warnings.push('角色没有关键帧，已导出静态姿态')
    }
    const deduped: DirectorAnimationKey[] = []
    for (const key of keys) {
      if (deduped.length && Math.abs(deduped.at(-1)!.time - key.time) < 1e-7) deduped[deduped.length - 1] = key
      else deduped.push(key)
    }
    const unknown = new Set(deduped.flatMap((key) => Object.keys(key.jointAngles)).filter((name) => !JOINTS.includes(name as JointName)))
    if (unknown.size) warnings.push(`忽略未定义关节：${[...unknown].sort().join(',')}`)
    if (deduped.some((key) => key.ikTargets && Object.keys(key.ikTargets).length)) {
      warnings.push('关键帧含足部 IK 目标；交换文件导出原始关节角，未在服务端重新求解 IK')
    }
    tracks.push({ objectId: id('对象 ID', object.id), name: typeof object.name === 'string' ? object.name : object.id, actorIndex: inferActorIndex(object, actorIndex++, source), skeleton: 'director-v1', rigMap: inferRigMap(object), keys: deduped, warnings })
  }
  if (wanted) for (const objectId of wanted) if (!tracks.some((track) => track.objectId === objectId)) fail(`找不到可导出的角色 ${objectId}`)
  return tracks.sort((a, b) => a.objectId.localeCompare(b.objectId))
}

function parseTimecode(value: string, frameRate: number): [number, number, number, number] {
  const match = /^(\d{2}):(\d{2}):(\d{2}):(\d{2})$/.exec(value)
  if (!match) fail('时间码无效')
  const numbers = match.slice(1).map(Number) as [number, number, number, number]
  if (numbers[1] >= 60 || numbers[2] >= 60 || numbers[3] >= Math.ceil(frameRate)) fail('时间码无效')
  return numbers
}

function canonicalInput(input: DirectorAnimationExportInput): {
  scene: any
  filmId: string
  canvasId: string
  nodeId: string
  sourceRevision: number
  kind: DirectorAnimationExportKind
  frameRate: number
  duration: number
  timecodeStart: string
  coordinateSystem: string
  unit: string
  tracks: DirectorAnimationTrack[]
  motionCaptureIds: string[]
  retargets: Array<{ motionCaptureId: string; actorIndex?: number; targetObjectId: string }>
} {
  const scene: any = clone(input.scene)
  validateDirectorScene(scene)
  const filmId = id('filmId', input.filmId), canvasId = id('canvasId', input.canvasId), nodeId = id('nodeId', input.nodeId)
  const sourceRevision = input.sourceRevision ?? scene.revision
  if (!Number.isSafeInteger(sourceRevision) || sourceRevision < 0 || sourceRevision !== scene.revision) fail('sourceRevision 必须等于当前已保存场景修订')
  if (!['director-json', 'bvh', 'glb', 'gltf'].includes(input.kind)) fail('导出格式无效')
  const frameRate = input.frameRate ?? 30
  if (!finite(frameRate) || frameRate < 1 || frameRate > 120) fail('导出帧率必须在 1–120')
  const duration = input.duration ?? scene.duration
  if (!finite(duration) || duration <= 0 || duration > scene.duration + 1e-6) fail('导出时长必须在场景时长内')
  if (input.kind === 'bvh' && Math.abs(duration * frameRate - Math.round(duration * frameRate)) > 1e-6) fail('BVH 导出时长必须对齐到整帧')
  const timecodeStart = input.timecodeStart ?? '00:00:00:00'; parseTimecode(timecodeStart, frameRate)
  const coordinateSystem = input.coordinateSystem ?? DIRECTOR_ANIMATION_COORDINATE_SYSTEM
  const unit = input.unit ?? DIRECTOR_ANIMATION_UNIT
  if (coordinateSystem !== DIRECTOR_ANIMATION_COORDINATE_SYSTEM) fail(`当前导出仅支持 ${DIRECTOR_ANIMATION_COORDINATE_SYSTEM} 坐标系`)
  if (unit !== DIRECTOR_ANIMATION_UNIT) fail(`当前导出仅支持 ${DIRECTOR_ANIMATION_UNIT} 单位`)
  const tracks = collectDirectorAnimationTracks(scene, input.objectIds)
  if (!tracks.length) fail('场景没有可导出的角色动画')
  // Browser playback evaluates these procedural features at render time.  The
  // neutral BVH/GLB encoders only have baked keyframes, so exporting them as if
  // they were static would silently change the animation.  director-json keeps
  // the source fields for a later bake; binary exchange formats fail clearly.
  if (input.kind !== 'director-json') {
    const dynamic = scene.objects.filter((object: any) => tracks.some((track) => track.objectId === object.id) &&
      ((Array.isArray(object.motionClips) && object.motionClips.length > 0) || object.autoWalk === true || typeof object.pathId === 'string'))
    if (dynamic.length) fail(`角色含未烘焙的动作片段或路径动画（${dynamic.map((object: any) => object.id).join(',')}），请先烘焙关键帧`)
    const nonlinear = scene.objects.filter((object: any) => tracks.some((track) => track.objectId === object.id) &&
      ((object.curve !== undefined && object.curve !== 'linear') || Object.values(object.channelCurves ?? {}).some((curve: any) => curve?.curve !== undefined && curve.curve !== 'linear') || (Array.isArray(object.segmentCurves) && object.segmentCurves.some((curve: any) => curve?.curve !== 'linear'))))
    if (nonlinear.length) fail(`角色使用非线性曲线（${nonlinear.map((object: any) => object.id).join(',')}），请先烘焙关键帧`)
  }
  const trackObjectIds = new Set(tracks.map(track => track.objectId))
  const inferredMotionCaptureIds = [
    ...(Array.isArray(scene.motionCaptures) ? scene.motionCaptures.filter((capture: any) => Array.isArray(capture?.bindings) && capture.bindings.some((binding: any) => trackObjectIds.has(binding?.targetObjectId))).map((capture: any) => capture?.captureId) : []),
    ...tracks.flatMap(track => track.keys.map(key => key.motionCaptureId)),
  ]
  const providedCaptureIds = input.motionCaptureIds ?? []
  if (!Array.isArray(providedCaptureIds) || providedCaptureIds.some((value) => typeof value !== 'string' || !idRe.test(value))) fail('motionCaptureIds 无效')
  const motionCaptureIds = [...new Set([...providedCaptureIds, ...inferredMotionCaptureIds].filter((value): value is string => typeof value === 'string' && idRe.test(value)))].sort()
  const retargets = (Array.isArray(scene.motionCaptures) ? scene.motionCaptures : []).filter((capture: any) => typeof capture?.captureId === 'string' && motionCaptureIds.includes(capture.captureId)).flatMap((capture: any) => Array.isArray(capture.bindings) ? capture.bindings.filter((binding: any) => trackObjectIds.has(binding?.targetObjectId)).map((binding: any) => ({ motionCaptureId: capture.captureId, ...(Number.isSafeInteger(binding.actorIndex) ? { actorIndex: Number(binding.actorIndex) } : {}), targetObjectId: binding.targetObjectId })) : [])
  return { scene, filmId, canvasId, nodeId, sourceRevision, kind: input.kind, frameRate, duration: round(duration), timecodeStart, coordinateSystem, unit, tracks, motionCaptureIds, retargets }
}

function metadataOf(input: ReturnType<typeof canonicalInput>): DirectorAnimationExportMetadata {
  const frameCount = Math.round(input.duration * input.frameRate) + 1
  const warnings = input.tracks.flatMap((track) => track.warnings)
  return {
    version: 1, kind: input.kind, filmId: input.filmId, canvasId: input.canvasId, nodeId: input.nodeId,
    sourceRevision: input.sourceRevision, frameRate: input.frameRate, duration: input.duration, frameCount,
    timecodeStart: input.timecodeStart, coordinateSystem: input.coordinateSystem, unit: input.unit,
    motionCaptureIds: input.motionCaptureIds,
    retargets: input.retargets,
    tracks: input.tracks.map((track) => ({ objectId: track.objectId, name: track.name, actorIndex: track.actorIndex, skeleton: track.skeleton, rigMap: clone(track.rigMap), keyframeCount: track.keys.length, warningCount: track.warnings.length })),
    warnings: [...new Set(warnings)],
  }
}

function fixed(value: number, digits = 6): string {
  return value.toFixed(digits).replace(/-0(?:\.0+)?$/, '0')
}

const OFFSETS: Record<string, V3> = {
  body: [0, 0, 0], torso: [0, 1, 0], head: [0, 1, 0], leftArm: [-.5, .7, 0], leftElbow: [-.5, -.5, 0], rightArm: [.5, .7, 0], rightElbow: [.5, -.5, 0],
  leftLeg: [-.2, -1, 0], leftKnee: [0, -1, 0], rightLeg: [.2, -1, 0], rightKnee: [0, -1, 0],
}

function bvhJoint(name: string, indent: string, leaf = false): string[] {
  const offset = OFFSETS[name] ?? [0, 0, 0]
  const lines = [`${indent}JOINT ${name}`, `${indent}{`, `${indent}  OFFSET ${fixed(offset[0])} ${fixed(offset[1])} ${fixed(offset[2])}`, `${indent}  CHANNELS 3 Xrotation Yrotation Zrotation`]
  if (leaf) lines.push(`${indent}  End Site`, `${indent}  {`, `${indent}    OFFSET 0.000000 -0.200000 0.000000`, `${indent}  }`)
  else {
    const children: Record<string, string[]> = { body: ['torso', 'leftLeg', 'rightLeg'], torso: ['head', 'leftArm', 'rightArm'], leftArm: ['leftElbow'], rightArm: ['rightElbow'], leftLeg: ['leftKnee'], rightLeg: ['rightKnee'] }
    for (const child of children[name] ?? []) lines.push(...bvhJoint(child, `${indent}  `, !['torso', 'leftArm', 'rightArm', 'leftLeg', 'rightLeg'].includes(child)))
  }
  lines.push(`${indent}}`)
  return lines
}

function bvhHierarchy(tracks: DirectorAnimationTrack[]): { text: string; channels: Array<{ track: DirectorAnimationTrack; joint?: string; }> } {
  const lines: string[] = ['HIERARCHY']
  const channels: Array<{ track: DirectorAnimationTrack; joint?: string }> = []
  const names = new Set<string>()
  const actorName = (track: DirectorAnimationTrack): string => {
    const base = safeName(track.name, track.objectId); let value = base; let suffix = 2
    while (names.has(value)) value = `${base}_${suffix++}`
    names.add(value); return value
  }
  const rootName = tracks.length === 1 ? `ROOT ${safeName(tracks[0]!.name, tracks[0]!.objectId)}` : 'ROOT Scene'
  lines.push(rootName, '{', '  OFFSET 0.000000 0.000000 0.000000', '  CHANNELS 6 Xposition Yposition Zposition Xrotation Yrotation Zrotation')
  if (tracks.length === 1) channels.push({ track: tracks[0] })
  for (const track of tracks) {
    if (tracks.length > 1) {
      lines.push(`  JOINT ${actorName(track)}`, '  {', '    OFFSET 0.000000 0.000000 0.000000', '    CHANNELS 6 Xposition Yposition Zposition Xrotation Yrotation Zrotation')
      channels.push({ track })
      lines.push(...bvhJoint('body', '    '))
      lines.push('  }')
    } else lines.push(...bvhJoint('body', '  '))
  }
  lines.push('}')
  // A BVH row is root translation/rotation followed by actor roots (if any)
  // and then the fixed director-v1 joint order.
  for (const track of tracks) {
    if (tracks.length === 1) {
      for (const joint of JOINTS) channels.push({ track, joint })
    } else {
      for (const joint of JOINTS) channels.push({ track, joint })
    }
  }
  return { text: lines.join('\n'), channels }
}

function safeName(name: string, fallback: string): string {
  const value = name.replace(/[^a-zA-Z0-9_]/g, '_').replace(/^\d+/, '_$&')
  return value || fallback
}

/** Encode a standard BVH hierarchy and uniformly sampled motion rows. */
export function encodeDirectorAnimationBvh(input: DirectorAnimationExportInput): Uint8Array {
  const normalized = canonicalInput({ ...input, kind: 'bvh' })
  const hierarchy = bvhHierarchy(normalized.tracks)
  const sampled = normalized.tracks.map((track) => sampleTrack(track, normalized.duration, normalized.frameRate))
  const rows: string[] = []
  const frameCount = sampled[0]!.length
  const expectedChannels = normalized.tracks.length === 1 ? 6 + JOINTS.length * 3 : 6 + normalized.tracks.length * (6 + JOINTS.length * 3)
  for (let frame = 0; frame < frameCount; frame++) {
    const values: number[] = []
    if (normalized.tracks.length === 1) {
      const sample = sampled[0]![frame]!
      values.push(...sample.position, ...sample.rotation)
      for (const joint of JOINTS) values.push(...(sample.jointAngles[joint] ?? [0, 0, 0]))
    } else {
      // Scene root remains at the origin; each actor JOINT receives its own
      // six channels, followed by its child joint rotations.
      values.push(0, 0, 0, 0, 0, 0)
      for (let actor = 0; actor < sampled.length; actor++) {
        const sample = sampled[actor]![frame]!
        values.push(...sample.position, ...sample.rotation)
        for (const joint of JOINTS) values.push(...(sample.jointAngles[joint] ?? [0, 0, 0]))
      }
    }
    if (values.length !== expectedChannels) fail(`BVH 动作行通道数不一致（得到 ${values.length}，应为 ${expectedChannels}）`)
    rows.push(values.map((value) => fixed(value)).join(' '))
  }
  const frameTime = 1 / normalized.frameRate
  const text = [hierarchy.text, 'MOTION', `Frames: ${frameCount}`, `Frame Time: ${fixed(frameTime)}`, ...rows, ''].join('\n')
  return new TextEncoder().encode(text)
}

function quaternionFromEuler(degrees: V3): V4 {
  const [x, y, z] = degrees.map((value) => value * Math.PI / 360)
  const cx = Math.cos(x), sx = Math.sin(x), cy = Math.cos(y), sy = Math.sin(y), cz = Math.cos(z), sz = Math.sin(z)
  // Three.js' default Euler order is XYZ (the director uses that order).
  return [round(sx * cy * cz + cx * sy * sz, 7), round(cx * sy * cz - sx * cy * sz, 7), round(cx * cy * sz + sx * sy * cz, 7), round(cx * cy * cz - sx * sy * sz, 7)]
}

function align4(value: number): number { return (value + 3) & ~3 }

interface GlbBuild {
  json: Record<string, any>
  binary: Uint8Array
}

function gltfBuild(input: ReturnType<typeof canonicalInput>): GlbBuild {
  const tracks = input.tracks
  const sampled = tracks.map((track) => sampleTrack(track, input.duration, input.frameRate))
  const nodes: any[] = []
  const animations: any[] = []
  const skins: any[] = []
  const nodeByTrack = new Map<string, number>()
  const nodeByJoint = new Map<string, number>()
  const rootChildren: number[] = []
  const addNode = (node: any): number => { const index = nodes.length; nodes.push(node); return index }
  const addSkeleton = (track: DirectorAnimationTrack): { root: number; joints: Map<string, number>; skinIndex: number } => {
    const joints = new Map<string, number>()
    const root = addNode({ name: safeName(track.name, track.objectId), extras: { directorObjectId: track.objectId, actorIndex: track.actorIndex, rigMap: track.rigMap } })
    nodeByTrack.set(track.objectId, root)
    const children: Record<string, string[]> = { body: ['torso', 'leftLeg', 'rightLeg'], torso: ['head', 'leftArm', 'rightArm'], leftArm: ['leftElbow'], rightArm: ['rightElbow'], leftLeg: ['leftKnee'], rightLeg: ['rightKnee'] }
    const makeJoint = (name: string, parent: number): number => {
      const node = addNode({ name, translation: OFFSETS[name] ?? [0, 0, 0], extras: { directorJoint: name, directorObjectId: track.objectId } })
      joints.set(name, node); nodes[parent].children = [...(nodes[parent].children ?? []), node]
      for (const child of children[name] ?? []) makeJoint(child, node)
      return node
    }
    makeJoint('body', root)
    const skinIndex = skins.length
    skins.push({ name: `${safeName(track.name, track.objectId)}-skeleton`, skeleton: root, joints: [root, ...joints.values()] })
    return { root, joints, skinIndex }
  }
  const skeletons: Array<{ root: number; skinIndex: number }> = []
  for (const track of tracks) {
    const skeleton = addSkeleton(track)
    skeletons.push({ root: skeleton.root, skinIndex: skeleton.skinIndex })
    rootChildren.push(skeleton.root)
    for (const [joint, node] of skeleton.joints) nodeByJoint.set(`${track.objectId}:${joint}`, node)
  }
  const chunks: number[] = []
  const views: any[] = []
  const accessors: any[] = []
  const append = (values: number[], type: 'SCALAR' | 'VEC3' | 'VEC4', min?: number[], max?: number[], componentType = 5126): number => {
    const bytes = componentType === 5121
      ? Uint8Array.from(values)
      : componentType === 5123
        ? new Uint8Array(new Uint16Array(values).buffer)
        : new Uint8Array(new Float32Array(values).buffer)
    const offset = align4(chunks.length); while (chunks.length < offset) chunks.push(0)
    const start = chunks.length; for (const byte of bytes) chunks.push(byte)
    const view = views.length; views.push({ buffer: 0, byteOffset: start, byteLength: bytes.length })
    const components = type === 'SCALAR' ? 1 : type === 'VEC3' ? 3 : 4
    const accessor: any = { bufferView: view, componentType, count: values.length / components, type }
    if (min) accessor.min = min.map((component) => round(component)); if (max) accessor.max = max.map((component) => round(component))
    const index = accessors.length; accessors.push(accessor); return index
  }
  // A tiny skinned marker makes the neutral skeleton a first-class DCC
  // armature: importers only materialize a skin when a node references both a
  // mesh and the skin.  It carries no project geometry or textures and is
  // weighted entirely to the root joint.
  const markerPositions = append([0, 0, 0, 0.05, 0, 0, 0, 0.05, 0], 'VEC3', [0, 0, 0], [0.05, 0.05, 0])
  const markerJoints = append([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], 'VEC4', undefined, undefined, 5121)
  const markerWeights = append([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0], 'VEC4')
  const markerMesh = 0
  const markerNodes: number[] = []
  for (const skeleton of skeletons) {
    // Keep the armature root free of a mesh.  A separate mesh node references
    // the skin, so root TRS animation remains the actor transform and DCC
    // importers can create a regular armature without treating it as a
    // skinned-mesh target itself.
    const markerNode = addNode({ name: 'director-v1-neutral-marker', mesh: markerMesh, skin: skeleton.skinIndex })
    markerNodes.push(markerNode)
  }
  for (const accessorIndex of [markerPositions, markerJoints, markerWeights]) {
    const bufferView = accessors[accessorIndex]?.bufferView
    if (Number.isInteger(bufferView)) views[bufferView].target = 34962 // ARRAY_BUFFER
  }
  const sceneRoot = tracks.length > 1 ? addNode({ name: 'DirectorScene', children: [...rootChildren, ...markerNodes], extras: { director: true } }) : null
  const sceneNodes = sceneRoot === null ? [...rootChildren, ...markerNodes] : [sceneRoot]
  const meshes: any[] = [{ name: 'director-v1-neutral-marker', primitives: [{ attributes: { POSITION: markerPositions, JOINTS_0: markerJoints, WEIGHTS_0: markerWeights }, mode: 4 }] }]
  const timeValues = Array.from({ length: Math.round(input.duration * input.frameRate) + 1 }, (_, i) => i === Math.round(input.duration * input.frameRate) ? input.duration : i / input.frameRate)
  const timeAccessor = append(timeValues, 'SCALAR', [0], [input.duration])
  const channels: any[] = []
  const samplers: any[] = []
  const minMax = (values: number[], width: number): [number[], number[]] => {
    const min = Array(width).fill(Infinity), max = Array(width).fill(-Infinity)
    for (let i = 0; i < values.length; i += width) for (let j = 0; j < width; j++) { min[j] = Math.min(min[j], values[i + j]!); max[j] = Math.max(max[j], values[i + j]!) }
    return [min, max]
  }
  for (let actor = 0; actor < tracks.length; actor++) {
    const track = tracks[actor]!, samples = sampled[actor]!, root = nodeByTrack.get(track.objectId)!
    const translations = samples.flatMap((sample) => sample.position), translationBounds = minMax(translations, 3)
    const translationAccessor = append(translations, 'VEC3', ...translationBounds)
    samplers.push({ input: timeAccessor, output: translationAccessor, interpolation: 'LINEAR' }); channels.push({ sampler: samplers.length - 1, target: { node: root, path: 'translation' } })
    const rotations = samples.flatMap((sample) => quaternionFromEuler(sample.rotation)), rotationAccessor = append(rotations, 'VEC4')
    samplers.push({ input: timeAccessor, output: rotationAccessor, interpolation: 'LINEAR' }); channels.push({ sampler: samplers.length - 1, target: { node: root, path: 'rotation' } })
    for (const joint of JOINTS) {
      const node = nodeByJoint.get(`${track.objectId}:${joint}`); if (node === undefined) continue
      const values = samples.flatMap((sample) => quaternionFromEuler(sample.jointAngles[joint] ?? [0, 0, 0]))
      const accessor = append(values, 'VEC4')
      samplers.push({ input: timeAccessor, output: accessor, interpolation: 'LINEAR' }); channels.push({ sampler: samplers.length - 1, target: { node, path: 'rotation' } })
    }
  }
  const binary = Uint8Array.from(chunks); const json: Record<string, any> = {
    asset: { version: '2.0', generator: 'PopxTV director-v1 exporter', extras: { filmId: input.filmId, canvasId: input.canvasId, nodeId: input.nodeId, sourceRevision: input.sourceRevision, frameRate: input.frameRate, duration: input.duration, timecodeStart: input.timecodeStart, coordinateSystem: input.coordinateSystem, unit: input.unit, motionCaptureIds: input.motionCaptureIds } },
    scene: 0, scenes: [{ nodes: sceneNodes }], nodes, meshes, buffers: [{ byteLength: binary.byteLength }], bufferViews: views, accessors,
    skins,
    animations: [{ name: 'director-animation', samplers, channels, extras: { skeleton: 'director-v1', rotationOrder: 'XYZ', frameRate: input.frameRate, duration: input.duration } }],
  }
  return { json, binary }
}

function jsonBytes(value: unknown): Uint8Array { return new TextEncoder().encode(JSON.stringify(value)) }

function makeGlb(build: GlbBuild): Uint8Array {
  const rawJson = jsonBytes(build.json), jsonLength = align4(rawJson.byteLength), binaryLength = align4(build.binary.byteLength)
  const out = new Uint8Array(12 + 8 + jsonLength + 8 + binaryLength); const view = new DataView(out.buffer)
  view.setUint32(0, 0x46546c67, true); view.setUint32(4, 2, true); view.setUint32(8, out.byteLength, true)
  view.setUint32(12, jsonLength, true); view.setUint32(16, 0x4e4f534a, true); out.set(rawJson, 20); out.fill(0x20, 20 + rawJson.byteLength, 20 + jsonLength)
  const binaryHeader = 20 + jsonLength; view.setUint32(binaryHeader, binaryLength, true); view.setUint32(binaryHeader + 4, 0x004e4942, true); out.set(build.binary, binaryHeader + 8)
  return out
}

/** Encode a self-contained animated GLB skeleton (no external buffers). */
export function encodeDirectorAnimationGlb(input: DirectorAnimationExportInput): Uint8Array {
  return makeGlb(gltfBuild(canonicalInput({ ...input, kind: 'glb' })))
}

/** Encode a self-contained .gltf JSON document with an embedded binary buffer. */
export function encodeDirectorAnimationGltf(input: DirectorAnimationExportInput): Uint8Array {
  const build = gltfBuild(canonicalInput({ ...input, kind: 'gltf' }))
  const json = clone(build.json)
  json.buffers[0].uri = `data:application/octet-stream;base64,${Buffer.from(build.binary).toString('base64')}`
  return jsonBytes(json)
}

/** Export the canonical project JSON. It intentionally omits binary assets and
 * temporary file paths while retaining all animation and provenance fields. */
export function encodeDirectorAnimationJson(input: DirectorAnimationExportInput): Uint8Array {
  const normalized = canonicalInput({ ...input, kind: 'director-json' }), metadata = metadataOf(normalized)
  const tracks = normalized.tracks.map((track) => ({ objectId: track.objectId, name: track.name, actorIndex: track.actorIndex, skeleton: track.skeleton, rigMap: clone(track.rigMap), keys: clone(track.keys), warnings: [...track.warnings] }))
  // Keep the complete layout useful for a downstream DCC while deliberately
  // dropping project-local asset paths and image URLs.  Animation tracks carry
  // the character keys; non-character keys are retained as lightweight camera
  // or prop transforms so the exported JSON remains a faithful director scene.
  const objects = (normalized.scene.objects as any[]).map((object) => {
    const result: Record<string, unknown> = { id: object.id, kind: object.kind, name: object.name, position: vec(object.position), rotation: vec(object.rotation), scale: vec(object.scale, [1, 1, 1]) }
    // Preserve authored director state that a downstream baker needs, while
    // still omitting project-local asset and texture paths.
    for (const key of ['target', 'fov', 'visible', 'locked', 'parent', 'track', 'curve', 'bezier', 'channelCurves', 'segmentCurves', 'body', 'bodyRig', 'pose', 'poseControls', 'joints', 'jointAngles', 'morphs', 'motionClips', 'autoWalk', 'pathId', 'pathStart', 'pathEnd', 'pathOrient']) if (object[key] !== undefined) result[key] = clone(object[key])
    if (object.kind !== 'character' && Array.isArray(object.keys)) result.keys = object.keys.map((key: any) => ({ id: key.id, time: key.time, position: vec(key.position), rotation: vec(key.rotation), ...(key.target ? { target: vec(key.target) } : {}), ...(finite(key.fov) ? { fov: key.fov } : {}), ...(key.channels ? { channels: clone(key.channels) } : {}) }))
    return result
  })
  // `environment.panorama` is a project-local upload path (and can contain a
  // signed or otherwise sensitive location).  Keep only the fields that are
  // meaningful to a downstream DCC and the stable graph source ID.  Unknown
  // environment properties are intentionally dropped as well.
  const sourceEnvironment = normalized.scene.environment as Record<string, unknown>
  const environment: Record<string, unknown> = {
    sky: sourceEnvironment.sky,
    ground: sourceEnvironment.ground,
    grid: sourceEnvironment.grid,
  }
  for (const key of ['panoramaRotation', 'panoramaRadius', 'groundHeight', 'groundOpacity', 'gridSnap'] as const) {
    if (sourceEnvironment[key] !== undefined) environment[key] = round(sourceEnvironment[key] as number)
  }
  if (sourceEnvironment.sceneScale !== undefined) environment.sceneScale = round(sourceEnvironment.sceneScale as number)
  for (const key of ['sceneTranslation', 'sceneRotation'] as const) {
    if (Array.isArray(sourceEnvironment[key])) environment[key] = (sourceEnvironment[key] as number[]).map((v) => round(v))
  }
  if (typeof sourceEnvironment.gaussianGroundSnap === 'boolean') environment.gaussianGroundSnap = sourceEnvironment.gaussianGroundSnap
  // The environment Gaussian splat follows the panorama rule: its upload path
  // and file name stay behind, while its placement and SH degree cap travel.
  if (typeof sourceEnvironment.gaussianSplat === 'string' && sourceEnvironment.gaussianSplat) {
    for (const key of ['gaussianSplatPosition', 'gaussianSplatRotation', 'gaussianSplatScale'] as const) {
      if (Array.isArray(sourceEnvironment[key])) environment[key] = (sourceEnvironment[key] as number[]).map((v) => round(v))
    }
    if (typeof sourceEnvironment.gaussianSplatShDegree === 'number') environment.gaussianSplatShDegree = sourceEnvironment.gaussianSplatShDegree
  }
  if (sourceEnvironment.panoramaSource === null || typeof sourceEnvironment.panoramaSource === 'string') {
    environment.panoramaSource = sourceEnvironment.panoramaSource
  }
  const document = { metadata, scene: { version: 1, sceneId: typeof normalized.scene.sceneId === 'string' ? normalized.scene.sceneId : null, duration: normalized.scene.duration, ratio: normalized.scene.ratio, revision: normalized.sourceRevision, environment, paths: clone(normalized.scene.paths ?? []), objects }, tracks }
  return jsonBytes(document)
}

/** Build bytes and a project-scoped metadata envelope for a stage-9 export. */
export function exportDirectorAnimation(input: DirectorAnimationExportInput): DirectorAnimationExportResult {
  const normalized = canonicalInput(input), metadata = metadataOf(normalized)
  const data = normalized.kind === 'bvh' ? encodeDirectorAnimationBvh(input) : normalized.kind === 'glb' ? encodeDirectorAnimationGlb(input) : normalized.kind === 'gltf' ? encodeDirectorAnimationGltf(input) : encodeDirectorAnimationJson(input)
  if (data.byteLength > DIRECTOR_ANIMATION_EXPORT_MAX_BYTES) fail(`导出文件超过 ${DIRECTOR_ANIMATION_EXPORT_MAX_BYTES >> 20} MB 上限`)
  const extension = normalized.kind === 'director-json' ? 'json' : normalized.kind
  const mimeType = normalized.kind === 'bvh' ? 'text/plain; charset=utf-8' : normalized.kind === 'director-json' ? 'application/json' : normalized.kind === 'gltf' ? 'model/gltf+json' : 'model/gltf-binary'
  const filename = `director-${normalized.filmId}-${normalized.canvasId}-r${normalized.sourceRevision}.${extension}`
  const sha256 = createHash('sha256').update(data).digest('hex')
  return { kind: normalized.kind, filename, mimeType, data, metadata, sha256 }
}

/** Alias matching the name used by the stage-10 command vocabulary. */
export const buildDirectorAnimationExport = exportDirectorAnimation
