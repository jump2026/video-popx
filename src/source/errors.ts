/**
 * 源站错误。两种形状都认（SOURCE_API.md §3）：
 *   平台层  { error: { code, message, requestId, ...附加字段 } }
 *   委派路由 { error: "中文" }（项目、Agent 会话走源站现有业务接口）
 *
 * 给浏览器的 message 一律是我们自己写的人话 + 源站那句 message（源站保证不带上游原文和凭据）。
 * 不认识的 code 当 provider_unavailable 处理。
 */

import { SOURCE_RETRY_ACTIONS } from './types.ts'

/** 本地没配源站连接时所有 AI 入口统一回这个（提示词第十节） */
export const SOURCE_NOT_CONFIGURED = {
  code: 'SOURCE_NOT_CONFIGURED',
  message: '请到后台管理 → 源站连接配置源站 BaseURL 和 skey',
} as const

/** 每个 code 的兜底提示；媒体错误允许保留经过脱敏的源站安全说明。 */
const HINT: Record<string, string> = {
  SOURCE_NOT_CONFIGURED: SOURCE_NOT_CONFIGURED.message,
  invalid_skey: '源站连接凭据无效，请管理员到「后台管理 → 源站连接」重新配置',
  revoked_skey: '源站连接凭据已被撤销，请管理员到源站重新签发 skey 后在「源站连接」页替换',
  expired_skey: '源站连接凭据已过期，请管理员到源站重新签发 skey 后在「源站连接」页替换',
  scope_denied: '这把 skey 没有这项权限，请管理员在源站签发时勾上对应权限',
  resource_forbidden: '源站拒绝访问这个资源',
  workspace_frozen: '源站空间已被冻结，请联系源站管理员',
  billing_misconfigured: '源站计费配置有误，请联系源站管理员',
  model_not_available: '这把 skey 不能使用这个模型',
  insufficient_balance: '签发这把 skey 的源站账号余额不足，请到源站充值',
  daily_cap_reached: '签发人在源站设置的每日上限已用完，明天自动恢复，或到源站账号页调高上限',
  key_daily_cap_reached: '这把 skey 的独立每日预算已不足，请等待重置或联系管理员调整预算',
  key_budget_delegate_unavailable: '这把 skey 设置了独立预算，源站暂不支持委派 Agent 写操作',
  part_conflict: '同一分片已上传不同内容，请核对原上传',
  upload_incomplete: '上传尚有缺失分片，请继续原上传',
  input_expired: '源站增强输入已过期，请重新准备输入并确认报价',
  quote_changed: '源站增强报价已变化，请重新确认报价后再提交',
  invalid_request: '请求参数不符合源站要求',
  idempotency_key_required: '缺少幂等键',
  price_unavailable: '源站暂时报不出这个模型的价格',
  idempotency_conflict: '同一个幂等键提交了不同的内容',
  already_processed: '这个请求已经处理过了，源站不会重复执行',
  not_cancellable: '源站不支持取消任务',
  payload_too_large: '请求内容太大',
  json_required: '请求必须是 JSON',
  provider_rejected: '源站明确拒绝了这次生成，请检查参数并按任务号核对计费状态',
  content_rejected: '内容审核未通过，请调整提示词或参考素材后由用户手动重试',
  parameter_unsupported: '当前生成渠道不支持所选参数组合，请调整参数后由用户手动重试',
  channel_unavailable: '该模型渠道暂不可用，请保留任务号核对，等待用户决定是否另起任务',
  model_temporarily_unavailable: '该模型处于渠道冷却期，本次未提交、未预扣；稍后由用户决定重试',
  generation_failed: '源站生成失败，请保留任务号和请求编号联系源站核对',
  upstream_task_failed: '源站报告本次上游任务失败，请查看本轮最终回执，不要自行重新下单',
  generation_timeout: '源站确认生成任务超时，请保留原任务核对结果与计费，不要自动重发',
  catalog_refresh_limited: '源站目录正在同步或处于同步冷却期，请等待后手动同步',
  catalog_sync_failed: '源站部分目录同步失败，保留的旧目录已过期',
  rate_limited: '请求太频繁，请稍后再试',
  too_many_concurrent_jobs: '同时进行的生成任务太多，请稍后再试',
  too_many_concurrent_requests: '同时进行的请求太多，请稍后再试',
  provider_unavailable: '源站服务暂不可用，请保留原请求核对接单和计费状态，不要自动重发',
  submission_unknown: '源站不确定上游是否接单，已转人工核对。不要换新请求重提',
  platform_disabled: '源站入口未开放，请联系源站管理员',
  release_draining: '源站正在发布新版本，请约 15 秒后再试',
  not_found: '源站没有这个接口或资源',
  method_not_allowed: '源站不接受这个请求方法',
  internal_error: '源站内部错误，请带上请求编号反馈给源站',
  source_unreachable: '连不上源站，请检查网络或源站地址',
  source_timeout: '源站响应超时',
  object_conflict: '源站归档键已被不同内容或已删除对象占用，请保留本地文件并核对映射',
  upload_busy: '源站正在处理这个归档对象，请保留原文件和逻辑键',
  storage_quota_exceeded: '源站工作空间存储容量不足，本地文件已保留',
  storage_unavailable: '源站未配置可用归档存储，本地文件已保留',
  storage_provider_error: '源站云存储操作未完成，请保留原对象和请求编号联系源站',
  storage_restore_required: '云端对象需要先恢复，请由管理员发起恢复并查询状态',
  object_not_ready: '源站归档对象尚未就绪，本地文件不能清理',
  object_managed: '源站托管的素材或产物不能直接删除归档对象',
  asset_content_unavailable: '源站暂时无法读取原素材或产物，请保留原任务核对',
}

/** 401 这三种出现时，本地要把连接标成失效 */
export const CONNECTION_CODES = new Set(['invalid_skey', 'revoked_skey', 'expired_skey'])

/** 不信任上游回显的消息、请求编号或字段；日志和 HTTP 错误共用这道脱敏。 */
export const redactSourceText = (text: string): string => text
  .replace(/skey_live_[A-Za-z0-9_-]+/g, '[skey 已隐藏]')
  .replace(/\b(?:authorization\s*[:=]\s*)?Bearer\s+[^\s"'<>;,}]+/gi, '[Authorization 已隐藏]')
  .replace(/\bAuthorization\s*[:=][^\r\n]*/gi, '[Authorization 已隐藏]')

/** 仅处理源站公开的媒体错误说明，不读取供应商详情、堆栈或其他附加字段。 */
export const safeSourceMediaMessage = (text: string): string => redactSourceText(text)
  .replace(/\bAuthorization\b[^\r\n]*/gi, '[Authorization 已隐藏]')
  .replace(/https?:\/\/[^\s"'<>]+/gi, '[媒体地址已省略]')
  .replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, 2048)

export const safeSourceRequestId = (value: unknown): string | null => typeof value === 'string'
  && /^[A-Za-z0-9_-]{1,128}$/.test(value) && !value.includes('skey_') ? value : null

const MEDIA_REASON_CODES = new Set([
  'content_rejected', 'parameter_unsupported', 'generation_timeout',
  'generation_failed', 'channel_unavailable', 'model_temporarily_unavailable', 'upstream_task_failed',
])

/** 与源站公开参数原因契约一致；不将invalid_request的任意message作为透传入口。 */
const FIELD_REASONS: Record<string, string> = {
  field_unsupported: '字段不被支持或超出模型能力范围',
  unknown_field: '不认识的字段',
  frame_reference_conflict: '首尾帧不能与参考素材混用',
  first_frame_required: '尾帧必须同时提供首帧',
  references_required: '参考模式必须提供素材',
  image_reference_alias_conflict: 'attachments 和 referenceImages 请选择一个',
  source_job_alias_conflict: 'sourceJobId 和 parentJobId 请选择一个',
  image_combination_unavailable: '当前没有同时支持所选图片参数和素材方式的可用渠道',
  duration_required: 'durationSeconds 必填',
  audio_text_required: 'text / prompt / lyrics 至少提供一项',
  model_field_required: '模型要求此字段',
  voice_not_in_catalog: '请选择清单中的音色',
  workspace_video_required: '视频 sourceJobId 只能引用本空间任务',
  workspace_reference_required: '请传本空间的素材 ID 或任务产物 ID',
  reference_type_mismatch: '素材类型不匹配',
  reference_id_required: '只接受 as_ 素材 ID 或 pj_任务号#序号，不接受 URL 或路径',
  audio_reference_id_required: '音频参考只接收 {referenceId:本空间素材ID或任务产物ID}',
  cover_preprocess_id_required: '请使用本空间翻唱预处理 ID',
  reference_bytes_exceeded: '参考素材超过模型字节上限',
  reference_duration_unreadable: '无法读取参考媒体时长',
  reference_duration_out_of_range: '参考媒体时长超出模型限制',
  reference_metadata_unreadable: '无法读取参考素材信息',
}

export class SourceError extends Error {
  code: string
  status: number
  requestId: string
  /** 源站附加字段：scope、jobId、requiredPoints、balancePoints、dailyCap、spentToday… */
  extra: Record<string, unknown>
  /** retry-after 秒数（429、release_draining） */
  retryAfter: number | null

  constructor(code: string, status: number, message: string, requestId = '', extra: Record<string, unknown> = {}, retryAfter: number | null = null) {
    super(redactSourceText(message))
    this.name = 'SourceError'
    this.code = code
    this.status = status
    this.requestId = redactSourceText(requestId).replace(/[\r\n\x00-\x1f\x7f]/g, '').slice(0, 128)
    this.extra = extra
    this.retryAfter = retryAfter
  }

  /** 给浏览器的形状。requestId 留着：用户报问题时要它 */
  toJSON() {
    return { error: { code: this.code, message: this.message, ...(this.requestId ? { requestId: this.requestId } : {}), ...this.extra } }
  }
}

export const notConfigured = () => new SourceError(SOURCE_NOT_CONFIGURED.code, 503, SOURCE_NOT_CONFIGURED.message)

/** 按 code 造一个本地错误（比如连接已标失效时不再打源站） */
export const sourceErrorOf = (code: string, status: number, extra: Record<string, unknown> = {}) =>
  new SourceError(code, status, HINT[code] ?? '源站请求失败', '', extra)

const KNOWN = new Set(Object.keys(HINT))

/** 把源站的错误响应解析成 SourceError。body 解析失败也要能出一个像样的错 */
export function parseSourceError(status: number, body: unknown, requestId: string, retryAfterHeader: string | null): SourceError {
  const retryAfter = retryAfterHeader && /^\d+$/.test(retryAfterHeader) ? Number(retryAfterHeader) : null
  const err = (body as { error?: unknown } | null)?.error
  // 委派路由的现有形状：{ error: "中文" }，有时还带 code（发布闸那条是 RELEASE_DRAINING）
  if (typeof err === 'string') {
    const raw = (body as { code?: unknown }).code
    const code = raw === 'RELEASE_DRAINING' ? 'release_draining' : 'delegated_error'
    return new SourceError(code, status, err, requestId, {}, retryAfter)
  }
  if (err && typeof err === 'object') {
    const { code: rawCode, message: rawMessage, requestId: bodyReq, ...extra } = err as Record<string, unknown>
    const reqId = typeof bodyReq === 'string' && bodyReq ? bodyReq : requestId
    const code = typeof rawCode === 'string' && KNOWN.has(rawCode) ? rawCode : 'provider_unavailable'
    const sourceMessage = typeof rawMessage === 'string' ? rawMessage : ''
    const safeExtra = pickExtra(extra)
    // 新源站按固定reason选择本地文案；旧源站仅兼容逐字匹配的已审核固定说明。
    const fieldReason = code === 'invalid_request' ? (typeof safeExtra.reason === 'string' ? FIELD_REASONS[safeExtra.reason] : Object.values(FIELD_REASONS).find((v) => v === sourceMessage)) : ''
    const detail = MEDIA_REASON_CODES.has(code) ? safeSourceMediaMessage(sourceMessage) : ''
    const message = fieldReason || detail || HINT[code] || '源站请求失败'
    // 只展示校验过的字段路径和源站公开的安全媒体说明，不回显请求值或供应商详情。
    const fieldHint = typeof safeExtra.field === 'string' ? '（字段 ' + safeExtra.field + '）' : ''
    return new SourceError(code, status, message + fieldHint, reqId, safeExtra, retryAfter)
  }
  const code = status >= 500 ? 'provider_unavailable' : status === 404 ? 'not_found' : 'invalid_request'
  return new SourceError(code, status, HINT[code]!, requestId, {}, retryAfter)
}

/** 只把文档里列出的附加字段透出去，别的一律丢掉 */
function pickExtra(extra: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  if (typeof extra.reason === 'string' && Object.hasOwn(FIELD_REASONS, extra.reason)) out.reason = extra.reason
  if (typeof extra.scope === 'string' && /^[a-z:,_ -]{1,200}$/i.test(extra.scope)) out.scope = extra.scope
  if (typeof extra.jobId === 'string' && !extra.jobId.includes('skey_live_') && /^pj_[A-Za-z0-9_-]{1,80}$/.test(extra.jobId)) out.jobId = extra.jobId
  if (typeof extra.field === 'string' && !extra.field.includes('skey_live_') && /^[A-Za-z][A-Za-z0-9_.\[\]]{0,127}$/.test(extra.field)) out.field = extra.field
  for (const k of ['requiredPoints', 'balancePoints', 'dailyCap', 'spentToday', 'retryAt']) {
    if (typeof extra[k] === 'number' && Number.isFinite(extra[k])) out[k] = extra[k]
  }
  if (typeof extra.submitted === 'boolean') out.submitted = extra.submitted
  if (typeof extra.retryable === 'boolean') out.retryable = extra.retryable
  if (typeof extra.retryAction === 'string' && (SOURCE_RETRY_ACTIONS as readonly string[]).includes(extra.retryAction)) out.retryAction = extra.retryAction
  if (typeof extra.providerCode === 'string' && /^[A-Z][A-Z0-9_]{0,127}$/.test(extra.providerCode)) out.providerCode = extra.providerCode
  if (extra.budget && typeof extra.budget === 'object') {
    const budget = Object.fromEntries(Object.entries(extra.budget).filter(([k, v]) => ['dailyCapPoints', 'spentPoints', 'remainingPoints', 'resetsAt'].includes(k) && typeof v === 'number' && Number.isFinite(v)))
    if (Object.keys(budget).length) out.budget = budget
  }
  return out
}

/** 网络层没拿到响应 */
export function networkError(err: unknown): SourceError {
  const timeout = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')
  const code = timeout ? 'source_timeout' : 'source_unreachable'
  return new SourceError(code, 502, HINT[code]!)
}

/** 本地 HTTP 回复用的状态码：源站给多少就回多少，连接类错误统一 502 以免前端当成「本站未登录」 */
export function httpStatusOf(e: SourceError): number {
  if (e.status === 401) return 502
  return e.status || 502
}
