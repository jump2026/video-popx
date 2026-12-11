/**
 * 源站代理客户端。开源站所有 AI / Agent / 媒体请求只经过这里，发往后台配置的那一个源站。
 * 接口、字段、错误码一律照 /root/docs_opensource/SOURCE_API.md。
 *
 * 规矩：
 * 1. BaseURL 和 skey 只从 config.ts 读，调用方传不进来目标地址或 Authorization。
 * 2. 只带 `Authorization: Bearer <skey>`；日志只记方法、路径、状态和源站回的 x-request-id，不记头。
 * 3. 路径全由 routes.ts 拼，用户输入只进路径参数且先过形状校验。
 * 4. 一律 `redirect: 'manual'`：源站回跳转当错误，skey 不会被带到别的主机。
 * 5. 付费 POST 不自动重发。唯一的例外是 503 release_draining（源站明说请求没执行）：媒体任务同键原样重发一次。
 * 6. 401 invalid / revoked / expired 时把本地连接标成失效，之后的请求不再打源站，直到管理员重新校验或替换。
 * 7. 没有任何「源站失败就直连供应商」的路径。
 */
import { MIN_SCOPES, type AgentAction, type LlmProtocol, type MediaKind, type SourceJob, type SourceSelf } from './types.ts'
import { CONNECTION_CODES, networkError, notConfigured, parseSourceError, redactSourceText, safeSourceRequestId, SourceError, sourceErrorOf } from './errors.ts'
import { connectionState, currentConnection, recordCheck, type ConnectionState } from './config.ts'
import { IDEMPOTENCY_KEY, paths } from './routes.ts'
import { readSourceSnapshot } from './snapshot.ts'
import type { Readable } from 'node:stream'

export interface Conn { baseUrl: string; skey: string }

const UA = 'PopxTV-OSS'
const JSON_TIMEOUT = 30_000
const SELF_TIMEOUT = 10_000
/** 源站 LLM 流最长 10 分钟（PLATFORM_LLM_STREAM_MAX_MS），多给一分钟收尾 */
const STREAM_TIMEOUT = 11 * 60_000
/** 源站创建媒体任务时等上游 120 秒，多给 30 秒 */
const SUBMIT_TIMEOUT = 150_000
const OUTPUT_TIMEOUT = 5 * 60_000

interface CallOpts {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE'
  body?: unknown
  bytes?: Uint8Array
  stream?: Readable
  contentLength?: number
  idempotencyKey?: string
  signal?: AbortSignal
  timeoutMs?: number
}

async function call(conn: Conn, path: string, o: CallOpts = {}): Promise<Response> {
  const method = o.method ?? 'GET'
  const logPath = redactSourceText(path.split('?')[0]!)
  const headers: Record<string, string> = { authorization: `Bearer ${conn.skey}`, 'user-agent': UA }
  if (o.body !== undefined) headers['content-type'] = 'application/json'
  if (o.bytes !== undefined) {
    if (o.body !== undefined) throw sourceErrorOf('invalid_request', 400)
    headers['content-type'] = 'application/octet-stream'
    headers['content-length'] = String(o.bytes.byteLength)
  }
  if (o.stream) {
    if (o.body !== undefined || o.bytes !== undefined || !Number.isSafeInteger(o.contentLength) || o.contentLength! < 0) throw sourceErrorOf('invalid_request', 400)
    headers['content-type'] = 'application/octet-stream'
    headers['content-length'] = String(o.contentLength)
  }
  if (o.idempotencyKey !== undefined) {
    if (!IDEMPOTENCY_KEY.test(o.idempotencyKey)) throw sourceErrorOf('idempotency_key_required', 400)
    headers['idempotency-key'] = o.idempotencyKey
  }
  const timeout = AbortSignal.timeout(o.timeoutMs ?? JSON_TIMEOUT)
  const signal = o.signal ? AbortSignal.any([o.signal, timeout]) : timeout
  let res: Response
  try {
    const init: RequestInit & { duplex?: 'half' } = {
      method, headers, signal, redirect: 'manual',
      body: o.stream ? o.stream as unknown as RequestInit['body'] : o.bytes !== undefined ? Buffer.from(o.bytes) : o.body === undefined ? undefined : JSON.stringify(o.body),
      ...(o.stream ? { duplex: 'half' as const } : {}),
    }
    res = await fetch(conn.baseUrl + path, init)
  } catch (e) {
    console.warn(`[source] ${method} ${logPath} → 没有响应`)
    throw networkError(e)
  }
  const requestId = redactSourceText(res.headers.get('x-request-id') ?? '').slice(0, 128)
  if (res.status >= 300 && res.status < 400) {
    await res.body?.cancel().catch(() => {})
    console.warn(`[source] ${method} ${logPath} → ${res.status} 跳转，已拒绝跟随 ${requestId}`)
    throw new SourceError('source_unreachable', 502, '源站返回了跳转，已拒绝跟随（检查源站地址）', requestId)
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    let body: unknown = null
    try { body = JSON.parse(text) } catch { /* 不是 JSON 就按状态码判 */ }
    const e = parseSourceError(res.status, body, requestId, res.headers.get('retry-after'))
    const fieldHint = typeof e.extra.field === 'string' ? ' field=' + e.extra.field : ''
    console.warn(`[source] ${method} ${logPath} → ${res.status} ${e.code}${fieldHint} ${e.requestId}`)
    throw e
  }
  if (method !== 'GET') console.log(`[source] ${method} ${logPath} → ${res.status} ${requestId}`)
  return res
}

/** 当前连接。没配 → SOURCE_NOT_CONFIGURED；已被源站判失效 → 那个 code，不再打源站 */
function active(): Conn {
  const c = currentConnection()
  if (!c) throw notConfigured()
  const st = connectionState()
  if (st && CONNECTION_CODES.has(st)) throw sourceErrorOf(st, 502)
  return c
}

/** 打当前连接；碰到凭据失效就记下来 */
async function callActive(path: string, o: CallOpts = {}): Promise<Response> {
  try {
    return await call(active(), path, o)
  } catch (e) {
    if (e instanceof SourceError && CONNECTION_CODES.has(e.code)) {
      recordCheck(e.code as ConnectionState, e.message + (e.requestId ? `（${e.requestId}）` : ''))
    }
    throw e
  }
}

async function readJson<T>(res: Response): Promise<T> {
  try {
    return (await res.json()) as T
  } catch {
    throw new SourceError('provider_unavailable', 502, '源站返回的不是 JSON', res.headers.get('x-request-id') ?? '')
  }
}

const getJson = async <T>(path: string, o: CallOpts = {}) => readJson<T>(await callActive(path, o))

/** 创建和查询的编号分开交给台账；后一次查询不能抹去原创建编号。 */
async function getSourceJob(path: string, o: CallOpts = {}): Promise<SourceJob> {
  const response = await callActive(path, o)
  const job = await readJson<SourceJob>(response)
  return { ...job, responseRequestId: safeSourceRequestId(response.headers.get('x-request-id')) }
}

const sleep = (ms: number, signal?: AbortSignal) => new Promise<void>((ok, fail) => {
  const t = setTimeout(ok, ms)
  signal?.addEventListener('abort', () => { clearTimeout(t); fail(signal.reason) }, { once: true })
})

// ---------------------------------------------------------------- 连接校验

export type CheckResult =
  | { ok: true; self: SourceSelf }
  | { ok: false; state: ConnectionState; error: SourceError; missingScopes?: string[] }

const stateOf = (e: SourceError): ConnectionState =>
  CONNECTION_CODES.has(e.code) ? (e.code as ConnectionState) : e.code === 'platform_disabled' ? 'platform_disabled' : 'unavailable'

/**
 * 用候选 BaseURL + skey 打一发 /v1/agent/self（10 秒超时）。不保存、不改本地状态。
 * 只有 200、status=active、四项最低 scope 都在才算 ok。
 */
export async function checkCandidate(conn: Conn): Promise<CheckResult> {
  let self: SourceSelf
  try {
    self = await readJson<SourceSelf>(await call(conn, paths.self(), { timeoutMs: SELF_TIMEOUT }))
  } catch (e) {
    const err = e instanceof SourceError ? e : networkError(e)
    return { ok: false, state: stateOf(err), error: err }
  }
  if (self.status !== 'active') return { ok: false, state: 'invalid_skey', error: sourceErrorOf('invalid_skey', 401) }
  const missing = MIN_SCOPES.filter((s) => !self.scopes?.includes(s))
  if (missing.length) {
    return { ok: false, state: 'connected', missingScopes: missing, error: sourceErrorOf('scope_denied', 403, { scope: missing.join(',') }) }
  }
  return { ok: true, self }
}

/** 重新校验已保存的连接并记下结果（后台页「测试连接」不填新 skey 时用） */
export async function recheckSaved(): Promise<CheckResult> {
  const c = currentConnection()
  if (!c) return { ok: false, state: 'unavailable', error: notConfigured() }
  const r = await checkCandidate(c)
  if (r.ok) recordCheck('connected', '', r.self)
  else recordCheck(r.state, r.error.message + (r.error.requestId ? `（${r.error.requestId}）` : ''))
  return r
}

// ---------------------------------------------------------------- 只读

export async function sourceSelf(): Promise<SourceSelf> {
  const before = currentConnection()
  const self = await getJson<SourceSelf>(paths.self(), { timeoutMs: SELF_TIMEOUT })
  const after = currentConnection()
  if (!before || before.baseUrl !== after?.baseUrl || before.skey !== after?.skey) throw new SourceError('source_connection_changed',409,'源站连接已变化，请重新校验')
  recordCheck('connected', '', self)
  return self
}

export const sourceCapabilities = (force = false) => readSourceSnapshot('capabilities', () => getJson<unknown>(paths.capabilities()), force)
export const sourceCatalogRefresh = () => getJson<unknown>(paths.catalogRefresh(), { method: 'POST', body: {}, timeoutMs: 150_000 })
export const sourceImageOperations = (force = false) => readSourceSnapshot('imageOperations', () => getJson<{ items: import('../gateway/types.ts').ImageOperation[] }>(paths.imageOperations()), force)
export const sourceAudioVoices = (force = false) => readSourceSnapshot('audioVoices', () => getJson<{ items: import('../gateway/types.ts').AudioVoice[] }>(paths.audioVoices()), force)
export const sourceAudioCapabilities = (force = false) => readSourceSnapshot('audioCapabilities', () => getJson<{ items: Record<string, unknown>[]; version?: string }>(paths.audioCapabilities()), force)
export const sourceEnhanceConfig = () => getJson<Record<string, unknown>>(paths.enhanceConfig())

/** S7 固定路径专用调用，写操作不自动重试，不接受任意 URL。 */
export const sourceUpload = (bytes: Uint8Array) => getJson<Record<string, unknown>>(paths.uploads(), { method: 'POST', bytes, timeoutMs: OUTPUT_TIMEOUT })
export const sourceUploadInit = (body: { name?: string; size: number; kind: string; chunkSize: number }) => getJson<Record<string, unknown>>(paths.uploadInit(), { method: 'POST', body })
export const sourceUploadPart = (id: string, n: number, bytes: Uint8Array) => getJson<Record<string, unknown>>(paths.uploadPart(id, n), { method: 'PUT', bytes, timeoutMs: OUTPUT_TIMEOUT })
export const sourceUploadComplete = (id: string) => getJson<Record<string, unknown>>(paths.uploadComplete(id), { method: 'POST', body: {}, timeoutMs: OUTPUT_TIMEOUT })
export const sourceUploadAbort = (id: string) => getJson<Record<string, unknown>>(paths.uploadAbort(id), { method: 'POST', body: {}, timeoutMs: OUTPUT_TIMEOUT })
export const sourceAsset = (id: string) => getJson<Record<string, unknown>>(paths.asset(id))
/** 归档与 as_ 参考上传分开；原始流只发固定源站，不接受云 URL。写入不重试。 */
export const sourceObjectUpload = (key: string, stream: Readable, size: number) => getJson<unknown>(paths.storageObjects({ key }), { method: 'POST', stream, contentLength: size, timeoutMs: OUTPUT_TIMEOUT })
export const sourceObjectList = (query: { prefix?: string; marker?: string; limit?: number }) => getJson<unknown>(paths.storageObjects(query))
export const sourceObject = (id: string) => getJson<unknown>(paths.storageObject(id))
export const sourceObjectContent = (id: string, signal?: AbortSignal) => callActive(paths.storageContent(id), { signal, timeoutMs: OUTPUT_TIMEOUT })
export const sourceObjectDelete = async (id: string): Promise<void> => {
  const response = await callActive(paths.storageObject(id), { method: 'DELETE', timeoutMs: OUTPUT_TIMEOUT })
  await response.body?.cancel()
}
export const sourceObjectRestore = (id: string, body: { days?: number; tier?: string }) => getJson<unknown>(paths.storageRestore(id), { method: 'POST', body })
export const sourceObjectRestoreStatus = (id: string) => getJson<unknown>(paths.storageRestoreStatus(id))
export const sourceStorageUsage = () => getJson<unknown>(paths.storageUsage())
export const sourceEnhanceInput = (referenceId: string, key: string) => getJson<Record<string, unknown>>(paths.enhanceInputs(), { method: 'POST', body: { referenceId }, idempotencyKey: key, timeoutMs: SUBMIT_TIMEOUT })
export const sourceEnhanceQuote = (inputId: string, parameters: Record<string, unknown>) => getJson<Record<string, unknown>>(paths.enhanceQuote(), { method: 'POST', body: { inputId, parameters } })
export const sourceEnhanceSubmit = (body: Record<string, unknown>, key: string) => getJson<SourceJob>(paths.enhanceJobs(), { method: 'POST', body, idempotencyKey: key, timeoutMs: SUBMIT_TIMEOUT })
export const sourceCoverCreate = (referenceId: string, key: string) => getJson<Record<string, unknown>>(paths.coverCreate(), { method: 'POST', body: { referenceId }, idempotencyKey: key, timeoutMs: SUBMIT_TIMEOUT })
export const sourceCover = (id: string) => getJson<Record<string, unknown>>(paths.cover(id))
export const sourceStatus = () => getJson<unknown>(paths.status())
/** LLM 客户价：点 / 百万 token，input / cached / output 三档。只当估算，实扣以 chargedPoints / x-charged-points 为准 */
export const sourcePricing = (signal?: AbortSignal, force = false) => readSourceSnapshot('llmPricing', () => getJson<Record<string, unknown>>(paths.pricing(), { signal }), force)

/** 'llm' 是 /v1/models（OpenAI 形状）；媒体是 /v1/{images,videos,audio}/models */
export function sourceModels(kind: 'llm' | MediaKind, force = false): Promise<unknown> {
  return readSourceSnapshot(kind, () => getJson<unknown>(kind === 'llm' ? paths.llmModels() : paths.mediaModels(kind)), force)
}

// ---------------------------------------------------------------- LLM

/**
 * POST /v1/chat/completions 或 /v1/responses，原样返回源站的 Response：
 * stream 时 body 是 SSE，交给 pipe.ts 按背压转发；非流式时 x-charged-points 是实扣点数。
 * 断线不重发（源站照样把上游读完并扣费）。idempotencyKey 可选，意思是「最多跑一次」。
 */
export function sourceLlm(protocol: LlmProtocol, body: Record<string, unknown>, o: { signal?: AbortSignal; idempotencyKey?: string } = {}): Promise<Response> {
  return callActive(paths.llm(protocol), { method: 'POST', body, signal: o.signal, idempotencyKey: o.idempotencyKey, timeoutMs: STREAM_TIMEOUT })
}

// ---------------------------------------------------------------- 媒体

/**
 * 提交媒体任务。key 就是 Idempotency-Key，由调用方持久化（jobs.ts）：同键同体拿回同一个任务。
 * 只有 release_draining 会原样同键重发一次；submission_unknown、5xx、超时都原样抛出，不换键、不重发。
 */
export async function sourceMediaSubmit(kind: MediaKind, body: Record<string, unknown>, key: string, signal?: AbortSignal): Promise<SourceJob> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await getSourceJob(paths.mediaJobs(kind), { method: 'POST', body, idempotencyKey: key, signal, timeoutMs: SUBMIT_TIMEOUT })
    } catch (e) {
      if (e instanceof SourceError && e.code === 'release_draining' && attempt === 0) {
        await sleep((e.retryAfter ?? 15) * 1000, signal)
        continue
      }
      throw e
    }
  }
}

export const sourceJob = (jobId: string) => getSourceJob(paths.job(jobId))

/** 产物字节流。只能由开源站自己的受保护路由在检查过本地权限后调用 */
export function sourceJobOutput(jobId: string, n: number, signal?: AbortSignal): Promise<Response> {
  return callActive(paths.jobOutput(jobId, n), { signal, timeoutMs: OUTPUT_TIMEOUT })
}

// ---------------------------------------------------------------- 委派路由（项目、Agent 会话）
// 成功和业务错误都是源站现有形状，这里不替它定类型

export function sourceProjects(body?: Record<string, unknown>): Promise<unknown> {
  return getJson<unknown>(paths.projects(), body ? { method: 'POST', body } : {})
}

export const sourceProject = (projectId: string) => getJson<unknown>(paths.project(projectId))

/** 不给 body 是列表，给了是新建（源站要 filmId） */
export function sourceAgentSession(body?: Record<string, unknown>): Promise<unknown> {
  return getJson<unknown>(paths.agentSessions(), body ? { method: 'POST', body } : {})
}

export const sourceAgentSessionGet = (sessionId: string) => getJson<unknown>(paths.agentSession(sessionId))
/** 会话 JSON 快照（不是 SSE）。message 流断了就拿它续上，不要重发 message */
export const sourceAgentEvents = (sessionId: string) => getJson<unknown>(paths.agentEvents(sessionId))

/** 发一条消息。响应 body 是 NDJSON（一行一个事件，空行是心跳），交给 pipe.ts 转发 */
export function sourceAgentMessage(sessionId: string, input: Record<string, unknown>, signal?: AbortSignal): Promise<Response> {
  return callActive(paths.agentMessage(sessionId), { method: 'POST', body: input, signal, timeoutMs: STREAM_TIMEOUT })
}

export function sourceAgentAction(sessionId: string, action: AgentAction, input: Record<string, unknown> = {}): Promise<Response> {
  return callActive(paths.agentAction(sessionId, action), { method: 'POST', body: input, timeoutMs: STREAM_TIMEOUT })
}
