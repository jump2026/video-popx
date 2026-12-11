import type { AgentGrant } from '../db/index.ts'
import type { RouteResult } from './dispatch.ts'
import type { McpScope } from './scopes.ts'

/** 每件工具拿到的东西。只经 call 回调自家路由（见 dispatch.ts），不直接碰库 */
export interface ToolCtx {
  grant: AgentGrant
  call: (method: string, path: string, body?: unknown, opts?: { idempotencyKey?: string }) => Promise<RouteResult>
  /** 取二进制（缩略图、首帧） */
  fetch: (path: string) => Promise<{ status: number; bytes: Buffer; type: string }>
  origin: string
  version: string
  signal: AbortSignal
  /** 这次调用是不是 SSE（能长等）；不是的话等出片那几件只等一小会儿就回任务号 */
  streaming: boolean
  /**
   * 等出片 / 等流水线这一次最多等多久（毫秒），到了就把任务号交回去、让客户端拿同一个幂等键再调一次接着等。
   * 由 transport 按这条连接定：SSE 直连 14 分钟；经 CDN 的 SSE 4 分钟（CDN 把整段攒到最后才发，进度到不了客户端）；普通 JSON 40 秒
   */
  maxWaitMs: number
  /** 进度通知（客户端给了 progressToken 才真发） */
  progress: (message: string) => void
}
/** 工具结果里除了 JSON 之外还想让 AI 直接看见的图（MCP 的 image 内容块） */
export interface ToolImage { data: string; mimeType: string }
export interface McpTool {
  name: string
  title: string
  scope: McpScope | null
  inputSchema: Record<string, unknown>
  annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean; idempotentHint?: boolean; openWorldHint?: boolean }
  /** 可能要等很久（出片、等助手）：客户端收 SSE 时走 SSE + 心跳 */
  long?: boolean
  run: (args: Record<string, unknown>, ctx: ToolCtx) => Promise<unknown>
}
export type ToolDef = Omit<McpTool, 'title'> & { title: string }

/** 回调失败（非 2xx）或参数不对，统一抛这个；transport 那边变成 isError 的工具结果，原话带上 */
export class ToolFailure extends Error {
  detail?: unknown
  constructor(message: string, detail?: unknown) { super(message); this.detail = detail }
}
export const fail = (message: string, detail?: unknown): never => { throw new ToolFailure(message, detail) }

export const ok = (r: RouteResult): any => {
  if (r.status >= 200 && r.status < 300) return r.body
  const b = r.body
  const msg = b && typeof b === 'object' && 'error' in b ? String((b as { error: unknown }).error) : typeof b === 'string' ? b.slice(0, 500) : ''
  throw new ToolFailure(msg || 'HTTP ' + r.status, b && typeof b === 'object' ? b : undefined)
}

export const noArgs = { type: 'object', properties: {}, additionalProperties: false }
export const int = (v: unknown, d: number, lo: number, hi: number) =>
  Math.min(hi, Math.max(lo, v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v)) ? Math.trunc(Number(v)) : d))
export const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '')
export const optStr = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null)
export const bool = (v: unknown, d = false): boolean => (typeof v === 'boolean' ? v : d)
export const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

/* 参数 schema 的几种常用写法。可空的写成 anyOf [T, null]，不进 required */
export const S = {
  str: (description: string, extra: Record<string, unknown> = {}) => ({ type: 'string', description, ...extra }),
  nstr: (description: string, extra: Record<string, unknown> = {}) => ({ anyOf: [{ type: 'string', ...extra }, { type: 'null' }], default: null, description }),
  int: (description: string, extra: Record<string, unknown> = {}) => ({ type: 'integer', description, ...extra }),
  num: (description: string, extra: Record<string, unknown> = {}) => ({ type: 'number', description, ...extra }),
  bool: (description: string, d = false) => ({ type: 'boolean', default: d, description }),
  enum: (values: readonly string[], description: string, d?: string) => ({ type: 'string', enum: values, ...(d ? { default: d } : {}), description }),
  arr: (items: Record<string, unknown>, description: string, extra: Record<string, unknown> = {}) => ({ type: 'array', items, description, ...extra }),
  narr: (items: Record<string, unknown>, description: string) => ({ anyOf: [{ type: 'array', items }, { type: 'null' }], default: null, description }),
  obj: (description: string) => ({ type: 'object', additionalProperties: true, description }),
  nobj: (description: string) => ({ anyOf: [{ type: 'object', additionalProperties: true }, { type: 'null' }], default: null, description }),
}
export const schema = (properties: Record<string, unknown>, required: string[] = []) =>
  ({ type: 'object', additionalProperties: false, properties, ...(required.length ? { required } : {}) })

/** 定位项目那两格，几乎每件项目内的工具都带 */
export const PROJECT_ARGS = {
  projectId: S.nstr('项目 id（list_projects / project_list 里的 id）'),
  projectContext: S.nstr('target_project 回的 projectContext，原样带回'),
}
/** 写入类工具的防撞两格 */
export const REVISION_ARG = { expectedRevision: S.nstr('上次读到的 revision；项目在这之后被改过就拒绝，免得覆盖别人的改动', { pattern: '^sha256-[a-f0-9]{64}$' }) }
