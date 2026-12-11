/**
 * 源站 /v1 接口的响应形状。字段一律照 /root/docs_opensource/SOURCE_API.md §2，不多造。
 *
 * 委派路由（/v1/projects*、/v1/agent/sessions*）回的是源站现有业务接口的形状，
 * 这里不替它定类型，按 unknown 透出去，由调用方按现有前端协议读。
 */

/** 保存 skey 前必须具备的 scope（SOURCE_API.md §1） */
export const MIN_SCOPES = ['catalog:read', 'agent:use', 'media:submit', 'media:read'] as const

export interface SourceSelf {
  keyId: string
  instanceId: string
  status: string
  scopes: string[]
  expiresAt: number | null
  sourceVersion: string
  workspace: { id: string; label: string }
  balance: { points: number }
  budget?: { dailyCapPoints: number | null; spentPoints: number; remainingPoints: number | null; resetsAt: number }
}

export type MediaKind = 'images' | 'videos' | 'audio'

export type JobState = 'submitting' | 'running' | 'succeeded' | 'failed' | 'rejected' | 'submission_unknown'

/** switch_model 是待源站公开的新动作；识别动作本身不授予换模权限。 */
export const SOURCE_RETRY_ACTIONS = ['manual_retry', 'query_job', 'contact_support', 'contact_source', 'check_parameters', 'none', 'switch_model'] as const

export interface SourceArchive { objectId: string | null; state: string; error: unknown; size?: number }

export interface SourceJob {
  id: string
  kind: string
  model: string
  state: JobState
  reservedPoints: number
  chargedPoints: number | null
  billingState: string
  /** 客户端附加的本次 HTTP 响应编号，不要求源站 JSON 增加字段。 */
  responseRequestId?: string | null
  outputs: { index: number; mimeType: string; path: string; archive?: SourceArchive }[]
  error: { code: string; message: string; jobId?: string; requestId?: string | null; retryable?: boolean; retryAction?: string; providerCode?: string } | string | null
}

export type LlmProtocol = 'chat' | 'responses'

export type AgentAction = 'confirm' | 'stop' | 'interject'
