import { createHmac, timingSafeEqual } from 'node:crypto'
import { config } from '../config.ts'

/**
 * /mcp 的工具回调自家路由（2026-10-11）。
 *
 * 为什么不直接调领域函数：写卡补默认、隐藏模型拦截、幂等回放、花钱闸都长在路由里（server.ts 画布写、跑卡那几段），
 * 直接调领域函数就多了一个各写各的入口 —— 10-07 三入口干跑量出过 7 处不一致，就是这么来的。走回环，行为跟用户的 AI 走 HTTP 一模一样。
 *
 * 认人靠一枚签过的请求头：授权 id + 时间 + HMAC（密钥是 config.signingSecret，所有进程同一个）。
 * 不能靠「从本机来的」判：主控代理之后，所有请求到工作进程都是 127.0.0.1。
 * 会话那几条（插话 / 停止 / 确认 / 发消息）经主控的端口走，热交接期间主控才能把它送到还在跑那条会话的老进程。
 */
export const DISPATCH_HEADER = 'x-popx-dispatch'
const MAX_SKEW_MS = 60_000

const sign = (grantId: string, ts: number) => createHmac('sha256', config.signingSecret).update('dispatch\n' + grantId + '\n' + ts).digest('base64url')

export function dispatchValue(grantId: string, now = Date.now()): string {
  return grantId + '.' + now + '.' + sign(grantId, now)
}

/** 验过回授权 id；签名不对、过期、没配密钥都回 null */
export function verifyDispatch(value: string | undefined, now = Date.now()): string | null {
  if (!value || !config.signingSecret) return null
  const [grantId, tsRaw, mac] = value.split('.')
  const ts = Number(tsRaw)
  if (!grantId || !mac || !Number.isFinite(ts) || Math.abs(now - ts) > MAX_SKEW_MS) return null
  const want = Buffer.from(sign(grantId, ts)), got = Buffer.from(mac)
  return want.length === got.length && timingSafeEqual(want, got) ? grantId : null
}

/**
 * 签名的媒体链接：/media/<路径>?mg=<授权 id>&me=<过期秒>&ms=<签名>。
 *
 * 用户的 AI 自己拿 curl 下图下片时手上没有凭据（授权原文只在它的 MCP 配置里，模型够不着），
 * 所以工具回的链接自己带一枚短期签名，只认这一个文件、一小时。授权撤了链接立刻失效（验签时查授权）。
 * 签的是路径本身，?w= / ?still= / ?strip= 这些取缩略图、首帧、胶片的参数可以随便加。
 */
const MEDIA_TTL_S = 3600
const mediaMac = (grantId: string, rel: string, exp: number) =>
  createHmac('sha256', config.signingSecret).update('media\n' + grantId + '\n' + rel + '\n' + exp).digest('base64url')

export function signedMediaUrl(origin: string, grantId: string, rel: string, now = Date.now()): string {
  const exp = Math.floor(now / 1000) + MEDIA_TTL_S
  const clean = rel.replace(/^\/?media\//, '').replace(/^\/+/, '')
  const path = clean.split('/').map(encodeURIComponent).join('/')
  return origin + '/media/' + path + '?mg=' + encodeURIComponent(grantId) + '&me=' + exp + '&ms=' + mediaMac(grantId, clean, exp)
}

/** 验过回授权 id。rel 是解码后的路径（/media/ 后面那段） */
export function verifyMediaSig(rel: string, q: URLSearchParams, now = Date.now()): string | null {
  const grantId = q.get('mg'), mac = q.get('ms'), exp = Number(q.get('me'))
  if (!config.signingSecret || !grantId || !mac || !Number.isFinite(exp) || exp * 1000 < now) return null
  const want = Buffer.from(mediaMac(grantId, rel, exp)), got = Buffer.from(mac)
  return want.length === got.length && timingSafeEqual(want, got) ? grantId : null
}

/**
 * projectContext：target_project 回给 AI 的那串，后面的调用原样带回就知道是哪部片、哪张画布。
 * 它是「不透明的、只管这一次对话」—— 不写进授权、不改别的对话；绑在授权上，换一条授权拿去用不了。
 */
export function packContext(grantId: string, filmId: string, canvasId: string | null): string {
  const body = Buffer.from(JSON.stringify({ f: filmId, c: canvasId })).toString('base64url')
  const mac = createHmac('sha256', config.signingSecret).update('ctx\n' + grantId + '\n' + body).digest('base64url').slice(0, 32)
  return 'pc1.' + body + '.' + mac
}
export function unpackContext(grantId: string, value: string): { filmId: string; canvasId: string | null } | null {
  const [v, body, mac] = value.split('.')
  if (v !== 'pc1' || !body || !mac || !config.signingSecret) return null
  const want = createHmac('sha256', config.signingSecret).update('ctx\n' + grantId + '\n' + body).digest('base64url').slice(0, 32)
  if (want.length !== mac.length || !timingSafeEqual(Buffer.from(want), Buffer.from(mac))) return null
  try {
    const o = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'))
    return typeof o.f === 'string' ? { filmId: o.f, canvasId: typeof o.c === 'string' ? o.c : null } : null
  } catch { return null }
}

export interface RouteResult { status: number; body: any }

/** 取二进制（缩略图、首帧），给「看生成结果」那件把图直接交给 AI 看 */
export async function fetchRoute(grantId: string, path: string, signal?: AbortSignal): Promise<{ status: number; bytes: Buffer; type: string }> {
  const r = await fetch('http://127.0.0.1:' + config.port + path, { signal, headers: { [DISPATCH_HEADER]: dispatchValue(grantId) } })
  return { status: r.status, bytes: Buffer.from(await r.arrayBuffer()), type: r.headers.get('content-type') ?? 'application/octet-stream' }
}

/**
 * 签名的上传分片链接（upload_ticket 发、AI 自己拿 curl 一片片 POST）。签的是这一次上传的身份：上传号、总片数、每片字节数、过期；
 * 片号（index）不签，同一张票每一片共用。打到的就是现有的 POST /api/uploads/chunk，那条路的大小闸、类型嗅探、顺序校验照旧。
 */
const uploadMac = (grantId: string, uploadId: string, total: number, chunk: number, exp: number) =>
  createHmac('sha256', config.signingSecret).update('upload\n' + grantId + '\n' + uploadId + '\n' + total + '\n' + chunk + '\n' + exp).digest('base64url')
export const UPLOAD_TTL_S = 6 * 3600
export function signedUploadQuery(grantId: string, uploadId: string, total: number, chunk: number, now = Date.now()): string {
  const exp = Math.floor(now / 1000) + UPLOAD_TTL_S
  return 'uploadId=' + uploadId + '&total=' + total + '&chunk=' + chunk + '&ug=' + encodeURIComponent(grantId) + '&ue=' + exp + '&us=' + uploadMac(grantId, uploadId, total, chunk, exp)
}
export function verifyUploadSig(q: URLSearchParams, now = Date.now()): string | null {
  const grantId = q.get('ug'), mac = q.get('us'), exp = Number(q.get('ue'))
  const uploadId = q.get('uploadId') ?? '', total = Number(q.get('total')), chunk = Number(q.get('chunk'))
  if (!config.signingSecret || !grantId || !mac || !uploadId || !Number.isFinite(exp) || exp * 1000 < now) return null
  const want = Buffer.from(uploadMac(grantId, uploadId, total, chunk, exp)), got = Buffer.from(mac)
  return want.length === got.length && timingSafeEqual(want, got) ? grantId : null
}

export async function callRoute(grantId: string, method: string, path: string, body?: unknown, opts: { signal?: AbortSignal; idempotencyKey?: string } = {}): Promise<RouteResult> {
  const viaSupervisor = /^\/api\/agent\/sessions\/[^/]+/.test(path) && process.env.POPX_SUPERVISOR_PORT
  const port = viaSupervisor ? process.env.POPX_SUPERVISOR_PORT : String(config.port)
  const r = await fetch('http://127.0.0.1:' + port + path, {
    method, signal: opts.signal,
    headers: { [DISPATCH_HEADER]: dispatchValue(grantId), ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(opts.idempotencyKey ? { 'idempotency-key': opts.idempotencyKey } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  const text = await r.text()
  let parsed: unknown = text
  try { parsed = text ? JSON.parse(text) : null } catch { /* 非 JSON 原样回 */ }
  return { status: r.status, body: parsed }
}
