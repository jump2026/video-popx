/**
 * 源站路径白名单。上游 URL 只能由这里的函数拼出来：
 * 用户输入只能落进路径参数（任务号、会话号、项目号、产物序号），而且先过形状校验。
 */
import type { AgentAction, LlmProtocol, MediaKind } from './types.ts'

const MEDIA_KINDS = new Set<MediaKind>(['images', 'videos', 'audio'])
const AGENT_ACTIONS = new Set<AgentAction>(['confirm', 'stop', 'interject'])

/** 源站任务号：pj_ 开头（SOURCE_API.md §2「只认我们的 pj_…」） */
export const JOB_ID = /^pj_[A-Za-z0-9_-]{1,80}$/
export const ASSET_ID = /^as_[a-f0-9]{32}$/
export const OBJECT_ID = /^so_[A-Za-z0-9_-]{1,80}$/

export function storageKey(key: string): string {
  if (typeof key !== 'string' || !key || key.length > 1024 || /[\\\x00-\x1f\x7f]/.test(key)
    || key.startsWith('/') || /^[A-Za-z]:/.test(key) || key.split('/').some(p => !p || p === '.' || p === '..')) throw new SourcePathError('storage key')
  return key
}
export const ENHANCE_ID = /^ei_[A-Za-z0-9_-]{1,80}$/
export const COVER_ID = /^pp_[A-Za-z0-9_-]{1,80}$/
/** 会话号、项目号：源站现有 id，只放行 URL 安全字符 */
export const PLAIN_ID = /^[A-Za-z0-9_-]{1,80}$/
/** Idempotency-Key：8–128 位可见字符（SOURCE_API.md §2） */
export const IDEMPOTENCY_KEY = /^[\x21-\x7e]{8,128}$/

export class SourcePathError extends Error {
  constructor(what: string) {
    super(`源站路径参数不合法：${what}`)
    this.name = 'SourcePathError'
  }
}

function id(re: RegExp, v: string, what: string): string {
  if (typeof v !== 'string' || !re.test(v)) throw new SourcePathError(what)
  return v
}

export const paths = {
  self: () => '/v1/agent/self',
  capabilities: () => '/v1/agent/capabilities',
  catalogRefresh: () => '/v1/catalog/refresh',
  imageOperations: () => '/v1/images/operations',
  audioVoices: () => '/v1/audio/voices',
  audioCapabilities: () => '/v1/audio/capabilities',
  uploads: () => '/v1/storage/uploads',
  storageObjects: (query: { key?: string; prefix?: string; marker?: string; limit?: number } = {}) => {
    const q = new URLSearchParams()
    if (query.key !== undefined) q.set('key', storageKey(query.key))
    if (query.prefix) {
      storageKey(query.prefix.replace(/\/$/, ''))
      q.set('prefix', query.prefix)
    }
    if (query.marker) q.set('marker', id(OBJECT_ID, query.marker, 'marker'))
    if (query.limit !== undefined) {
      if (!Number.isSafeInteger(query.limit) || query.limit < 1 || query.limit > 200) throw new SourcePathError('limit')
      q.set('limit', String(query.limit))
    }
    return '/v1/storage/objects' + (q.size ? '?' + q.toString() : '')
  },
  storageObject: (objectId: string) => `/v1/storage/objects/${id(OBJECT_ID, objectId, 'objectId')}`,
  storageContent: (objectId: string) => `/v1/storage/objects/${id(OBJECT_ID, objectId, 'objectId')}/content`,
  storageRestore: (objectId: string) => `/v1/storage/objects/${id(OBJECT_ID, objectId, 'objectId')}/restore`,
  storageRestoreStatus: (objectId: string) => `/v1/storage/objects/${id(OBJECT_ID, objectId, 'objectId')}/restore-status`,
  storageUsage: () => '/v1/storage/usage',
  uploadInit: () => '/v1/storage/uploads/init',
  uploadPart: (assetId: string, n: number) => {
    if (!Number.isSafeInteger(n) || n < 1 || n > 10000) throw new SourcePathError('part number')
    return `/v1/storage/uploads/${id(ASSET_ID, assetId, 'assetId')}/parts/${n}`
  },
  uploadComplete: (assetId: string) => `/v1/storage/uploads/${id(ASSET_ID, assetId, 'assetId')}/complete`,
  uploadAbort: (assetId: string) => `/v1/storage/uploads/${id(ASSET_ID, assetId, 'assetId')}/abort`,
  asset: (assetId: string) => `/v1/storage/assets/${id(ASSET_ID, assetId, 'assetId')}`,
  assetContent: (assetId: string) => `/v1/storage/assets/${id(ASSET_ID, assetId, 'assetId')}/content`,
  enhanceConfig: () => '/v1/videos/enhance/config',
  enhanceInputs: () => '/v1/videos/enhance/inputs',
  enhanceQuote: () => '/v1/videos/enhance/quote',
  enhanceJobs: () => '/v1/videos/enhance/jobs',
  coverCreate: () => '/v1/audio/cover-preprocess',
  cover: (coverId: string) => `/v1/audio/cover-preprocess/${id(COVER_ID, coverId, 'coverId')}`,
  status: () => '/api/status',
  pricing: () => '/api/pricing',
  llmModels: () => '/v1/models',
  mediaModels: (kind: MediaKind) => {
    if (!MEDIA_KINDS.has(kind)) throw new SourcePathError('kind')
    return `/v1/${kind}/models`
  },
  llm: (protocol: LlmProtocol) => {
    if (protocol === 'chat') return '/v1/chat/completions'
    if (protocol === 'responses') return '/v1/responses'
    throw new SourcePathError('protocol')
  },
  mediaJobs: (kind: MediaKind) => {
    if (!MEDIA_KINDS.has(kind)) throw new SourcePathError('kind')
    return `/v1/${kind}/jobs`
  },
  job: (jobId: string) => `/v1/jobs/${id(JOB_ID, jobId, 'jobId')}`,
  jobOutput: (jobId: string, n: number) => {
    if (!Number.isInteger(n) || n < 0 || n > 99) throw new SourcePathError('output index')
    return `/v1/jobs/${id(JOB_ID, jobId, 'jobId')}/outputs/${n}`
  },
  projects: () => '/v1/projects',
  project: (projectId: string) => `/v1/projects/${id(PLAIN_ID, projectId, 'projectId')}`,
  agentSessions: () => '/v1/agent/sessions',
  agentSession: (sessionId: string) => `/v1/agent/sessions/${id(PLAIN_ID, sessionId, 'sessionId')}`,
  agentEvents: (sessionId: string) => `/v1/agent/sessions/${id(PLAIN_ID, sessionId, 'sessionId')}/events`,
  agentMessage: (sessionId: string) => `/v1/agent/sessions/${id(PLAIN_ID, sessionId, 'sessionId')}/message`,
  agentAction: (sessionId: string, action: AgentAction) => {
    if (!AGENT_ACTIONS.has(action)) throw new SourcePathError('action')
    return `/v1/agent/sessions/${id(PLAIN_ID, sessionId, 'sessionId')}/${action}`
  },
}
