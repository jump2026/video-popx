import { randomUUID } from 'node:crypto'
import { validateDirectorScene } from './director.ts'
import { ensureDirectorIdentity } from '../web/director-identity.js'

/**
 * A director version is a complete, immutable scene snapshot.  Snapshots do
 * not contain the version list itself (or transitions), otherwise saving a
 * version would recursively copy the entire history into every entry.
 */
export const DIRECTOR_VERSION_LIMIT = 12
export const DIRECTOR_VERSION_ID = /^v_[a-zA-Z0-9_-]{1,72}$/
export const DIRECTOR_TRANSITION_ID = /^tr_[a-zA-Z0-9_-]{1,72}$/
export const DIRECTOR_TRANSITION_TYPES = ['cut', 'dissolve', 'fadeblack', 'fadewhite'] as const
export type DirectorTransitionType = typeof DIRECTOR_TRANSITION_TYPES[number]

export interface DirectorVersion {
  id: string
  label: string
  createdAt: number
  revision: number
  scene: any
  accepted?: boolean
}

export interface DirectorTransition {
  id: string
  fromVersionId: string
  toVersionId: string
  type: DirectorTransitionType
  duration: number
}

const record = (value: unknown): value is Record<string, any> =>
  !!value && typeof value === 'object' && !Array.isArray(value)

const clone = <T>(value: T): T => structuredClone(value)

/** Remove history metadata before storing a snapshot. */
export function versionScene(scene: any): any {
  const snapshot = clone(scene)
  delete snapshot.versions
  delete snapshot.transitions
  // A preview should describe the revision that was actually saved, not the
  // revision of the version-list mutation that created it.
  return snapshot
}

function safeLabel(value: unknown, fallback: string): string {
  const label = typeof value === 'string' ? value.trim().slice(0, 100) : ''
  return label || fallback
}

function versionId(value: unknown): string {
  const id = typeof value === 'string' && DIRECTOR_VERSION_ID.test(value)
    ? value
    : `v_${randomUUID().replaceAll('-', '')}`
  return id
}

function transitionId(value: unknown): string {
  const id = typeof value === 'string' && DIRECTOR_TRANSITION_ID.test(value)
    ? value
    : `tr_${randomUUID().replaceAll('-', '')}`
  return id
}

function snapshotForValidation(snapshot: any): any {
  const value = clone(snapshot)
  delete value.versions
  delete value.transitions
  return value
}

/**
 * Validate and normalize history stored on a scene.  This is intentionally
 * strict because history is user-editable JSON coming from an old browser or
 * an import request; malformed history must never make the live scene
 * impossible to open.
 */
export function normalizeDirectorVersions(value: unknown, currentScene?: any): DirectorVersion[] {
  if (value === undefined) return []
  if (!Array.isArray(value) || value.length > DIRECTOR_VERSION_LIMIT) {
    throw Error('导演台：版本历史无效')
  }
  const ids = new Set<string>()
  const currentSceneId = currentScene?.sceneId
  const result: DirectorVersion[] = []
  for (const item of value) {
    if (!record(item) || typeof item.id !== 'string' || !DIRECTOR_VERSION_ID.test(item.id) || ids.has(item.id)) {
      throw Error('导演台：版本 ID 无效或重复')
    }
    if (typeof item.label !== 'string' || item.label.length > 100 ||
        !Number.isSafeInteger(item.createdAt) || item.createdAt < 0 ||
        !Number.isSafeInteger(item.revision) || item.revision < 0 ||
        !record(item.scene)) throw Error('导演台：版本记录无效')
    const snapshot = snapshotForValidation(item.scene)
    if (currentSceneId && snapshot.sceneId !== currentSceneId) throw Error('导演台：版本场景 ID 不一致')
    // validateDirectorScene also bounds the snapshot itself (2 MB) and checks
    // all object/keyframe references.  Keep history metadata out of recursion.
    validateDirectorScene(snapshot)
    if (item.accepted !== undefined && typeof item.accepted !== 'boolean') {
      throw Error('导演台：版本接受状态无效')
    }
    ids.add(item.id)
    result.push({
      id: item.id,
      label: item.label,
      createdAt: item.createdAt,
      revision: item.revision,
      scene: snapshot,
      ...(item.accepted ? { accepted: true } : {}),
    })
  }
  return result
}

export function normalizeDirectorTransitions(value: unknown, versions: DirectorVersion[] = []): DirectorTransition[] {
  if (value === undefined) return []
  if (!Array.isArray(value) || value.length > DIRECTOR_VERSION_LIMIT * 2) throw Error('导演台：镜头衔接记录无效')
  const ids = new Set(versions.map(version => version.id))
  const seen = new Set<string>()
  const result: DirectorTransition[] = []
  for (const item of value) {
    if (!record(item) || typeof item.id !== 'string' || !DIRECTOR_TRANSITION_ID.test(item.id) || seen.has(item.id) ||
        typeof item.fromVersionId !== 'string' || typeof item.toVersionId !== 'string' ||
        !ids.has(item.fromVersionId) || !ids.has(item.toVersionId) || item.fromVersionId === item.toVersionId ||
        !DIRECTOR_TRANSITION_TYPES.includes(item.type) || typeof item.duration !== 'number' ||
        !Number.isFinite(item.duration) || item.duration < 0 || item.duration > 5) {
      throw Error('导演台：镜头衔接记录无效')
    }
    seen.add(item.id)
    result.push({
      id: item.id,
      fromVersionId: item.fromVersionId,
      toVersionId: item.toVersionId,
      type: item.type,
      duration: Math.round(item.duration * 1000) / 1000,
    })
  }
  return result
}

export function directorVersionState(scene: any): { versions: DirectorVersion[]; transitions: DirectorTransition[] } {
  const versions = normalizeDirectorVersions(scene?.versions, scene)
  return { versions, transitions: normalizeDirectorTransitions(scene?.transitions, versions) }
}

function withHistory(scene: any, versions: DirectorVersion[], transitions: DirectorTransition[]): any {
  const next = clone(scene)
  next.versions = versions
  next.transitions = transitions
  return next
}

function bumpScene(scene: any): any {
  const next = clone(scene)
  next.revision = Number(scene.revision) + 1
  return next
}

function findVersion(versions: DirectorVersion[], id: unknown): DirectorVersion {
  const result = versions.find(item => item.id === id)
  if (!result) throw Error('导演台：版本不存在')
  return result
}

/** Metadata-only response used by the panel and HTTP GET route. */
export function publicDirectorVersions(scene: any) {
  const { versions, transitions } = directorVersionState(scene)
  return {
    revision: scene.revision,
    acceptedVersionId: versions.find(item => item.accepted)?.id ?? null,
    versions: versions.map(item => ({
      id: item.id,
      label: item.label,
      createdAt: item.createdAt,
      revision: item.revision,
      accepted: !!item.accepted,
      scene: clone(item.scene),
      summary: {
        duration: item.scene.duration,
        ratio: item.scene.ratio,
        objects: (item.scene.objects || []).map((object: any) => ({ id: object.id, kind: object.kind, name: object.name })),
      },
    })),
    transitions: transitions.map(clone),
  }
}

export type DirectorVersionAction = 'snapshot' | 'accept' | 'copy' | 'rollback' | 'transition' | 'remove' | 'removeTransition'

export interface DirectorVersionActionInput {
  action: DirectorVersionAction
  versionId?: string
  label?: string
  fromVersionId?: string
  toVersionId?: string
  transitionId?: string
  type?: DirectorTransitionType
  duration?: number
  now?: number
}

/**
 * Apply one version operation to a cloned scene. Every action increments the
 * live scene revision, so the caller can persist it through the normal
 * directorExpectedRevision graph guard. The function never mutates its input.
 */
export function applyDirectorVersionAction(scene: any, input: DirectorVersionActionInput): any {
  if (!record(scene) || !Number.isSafeInteger(scene.revision) || scene.revision < 0) throw Error('导演台：当前场景修订号无效')
  if (!record(input) || !['snapshot', 'accept', 'copy', 'rollback', 'transition', 'remove', 'removeTransition'].includes(input.action)) {
    throw Error('导演台：版本操作无效')
  }
  validateDirectorScene(snapshotForValidation(scene))
  const { versions: originalVersions, transitions: originalTransitions } = directorVersionState(scene)
  let versions = clone(originalVersions)
  let transitions = clone(originalTransitions)
  let next = bumpScene(scene)
  const now = Number.isSafeInteger(input.now) && (input.now as number) >= 0 ? input.now as number : Date.now()

  if (input.action === 'snapshot') {
    if (versions.length >= DIRECTOR_VERSION_LIMIT) throw Error('导演台：版本历史已达到 12 个上限，请先删除旧版本')
    const id = versionId(input.versionId)
    if (versions.some(item => item.id === id)) throw Error('导演台：版本 ID 已存在')
    versions.push({ id, label: safeLabel(input.label, `版本 ${versions.length + 1}`), createdAt: now, revision: scene.revision, scene: versionScene(scene) })
  } else if (input.action === 'copy') {
    if (versions.length >= DIRECTOR_VERSION_LIMIT) throw Error('导演台：版本历史已达到 12 个上限，请先删除旧版本')
    const source = findVersion(versions, input.versionId)
    let id = versionId(input.versionId)
    while (versions.some(item => item.id === id)) id = versionId(undefined)
    versions.push({ id, label: safeLabel(input.label, source.label + ' 副本'), createdAt: now, revision: source.revision, scene: clone(source.scene) })
  } else if (input.action === 'accept') {
    const source = findVersion(versions, input.versionId)
    versions = versions.map(item => ({ ...item, accepted: item.id === source.id ? true : undefined }))
  } else if (input.action === 'rollback') {
    const source = findVersion(versions, input.versionId)
    const restored = versionScene(source.scene)
    restored.sceneId = scene.sceneId
    restored.revision = next.revision
    ensureDirectorIdentity(restored, scene.sceneId)
    next = restored
  } else if (input.action === 'transition') {
    const from = findVersion(versions, input.fromVersionId)
    const to = findVersion(versions, input.toVersionId)
    const type = input.type
    if (!type || !DIRECTOR_TRANSITION_TYPES.includes(type)) throw Error('导演台：镜头衔接类型无效')
    if (typeof input.duration !== 'number' || !Number.isFinite(input.duration) || input.duration < 0 || input.duration > 5) {
      throw Error('导演台：镜头衔接时长应在 0–5 秒')
    }
    const existing = transitions.find(item => item.fromVersionId === from.id && item.toVersionId === to.id)
    const transition: DirectorTransition = {
      id: existing?.id || transitionId(undefined),
      fromVersionId: from.id,
      toVersionId: to.id,
      type,
      duration: Math.round(input.duration * 1000) / 1000,
    }
    transitions = existing ? transitions.map(item => item.id === existing.id ? transition : item) : [...transitions, transition]
  } else if (input.action === 'remove') {
    const source = findVersion(versions, input.versionId)
    versions = versions.filter(item => item.id !== source.id)
    transitions = transitions.filter(item => item.fromVersionId !== source.id && item.toVersionId !== source.id)
  } else if (input.action === 'removeTransition') {
    if (typeof input.transitionId !== 'string' || !transitions.some(item => item.id === input.transitionId)) throw Error('导演台：镜头衔接不存在')
    transitions = transitions.filter(item => item.id !== input.transitionId)
  }

  // Rollback restores the old scene content but always keeps the current
  // history (including the source version) and transitions attached.
  next = withHistory(next, versions, transitions)
  ensureDirectorIdentity(next, scene.sceneId)
  validateDirectorScene(next)
  return next
}
