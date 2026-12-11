/**
 * 后台「源站连接」接口。闸（只认网页会话、只给所有者、写操作只收 JSON）在 server.ts 调用前。
 *
 *   GET    /api/source/status   当前连接的打码状态（来自最近一次 /v1/agent/self），不含 skey 的任何一段
 *   POST   /api/source/verify   { baseUrl, skey } 测候选，不保存；两项都不填 = 重测已保存的那份
 *   POST   /api/source/save     { baseUrl, skey } 先测，200 + active + 四项最低 scope 才保存（替换旧的）
 *   DELETE /api/source          清除连接，之后所有 AI 入口立即回 SOURCE_NOT_CONFIGURED
 *
 * 校验失败只回脱敏的状态和我们写的人话；无效候选一律不落盘。
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import { checkCandidate, recheckSaved, type CheckResult } from '../source/client.ts'
import { clearConnection, envManaged, publicStatus, saveConnection, SKEY_SHAPE, validateBaseUrl } from '../source/config.ts'
import { refreshSourceCatalog, sourceCatalogSyncStatus } from '../source/sync.ts'
import { httpStatusOf, SourceError } from '../source/errors.ts'
import { storageStatus } from '../gateway/storage.ts'
import { storageAdminAction, storageObjects, storageOverview } from '../source/storage-admin.ts'
import { resetDiscoveryCache } from '../gateway/client.ts'
import { resetPricingCache } from '../gateway/llm.ts'

interface Ctx {
  req: IncomingMessage
  res: ServerResponse
  readJson: <T>(req: IncomingMessage, maxBytes?: number) => Promise<T>
  json: (res: ServerResponse, data: unknown, status?: number) => void
}

/** 连接状态 → 页面上那几个字（提示词第七节） */
const STATE_LABEL: Record<string, string> = {
  connected: '已连接',
  invalid_skey: '凭据无效',
  revoked_skey: '已撤销',
  expired_skey: '已过期',
  platform_disabled: '源站入口未开放',
  unavailable: '源站不可用',
}

type Candidate = { baseUrl: string; skey: string } | { error: string }

async function candidateOf(c: Ctx, allowEmpty: boolean): Promise<Candidate | null> {
  const b = await c.readJson<{ baseUrl?: unknown; skey?: unknown }>(c.req, 4096).catch(() => null)
  if (!b) return { error: '请求格式不对' }
  const rawUrl = typeof b.baseUrl === 'string' ? b.baseUrl.trim() : ''
  const skey = typeof b.skey === 'string' ? b.skey.trim() : ''
  if (allowEmpty && !rawUrl && !skey) return null
  if (!rawUrl || !skey) return { error: '源站地址和 skey 都要填' }
  if (!SKEY_SHAPE.test(skey)) return { error: '这不像源站签发的 skey（形如 skey_live_<16 位>_<43 位>，到源站 /account 页签发）' }
  try {
    return { baseUrl: await validateBaseUrl(rawUrl), skey }
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) }
  }
}

function failure(c: Ctx, r: Extract<CheckResult, { ok: false }>, prefix = '') {
  const label = r.missingScopes ? '权限不足' : (STATE_LABEL[r.state] ?? '源站不可用')
  const message = r.missingScopes
    ? `这把 skey 缺少最低权限：${r.missingScopes.join('、')}。到源站重新签发时勾上`
    : r.error.message
  return c.json(c.res, {
    error: { code: r.error.code, message: prefix + message, ...(r.error.requestId ? { requestId: r.error.requestId } : {}) },
    state: r.state, stateLabel: label, ...(r.missingScopes ? { missingScopes: r.missingScopes } : {}),
    status: publicStatus(),
  }, 422)
}

/** 给页面看的 self：只挑展示字段 */
const shown = (r: Extract<CheckResult, { ok: true }>) => ({
  keyId: r.self.keyId, instanceId: r.self.instanceId, scopes: r.self.scopes, expiresAt: r.self.expiresAt,
  workspaceLabel: r.self.workspace?.label ?? null, balancePoints: r.self.balance?.points ?? null, sourceVersion: r.self.sourceVersion,
})

export async function handleSourceApi(c: Ctx): Promise<boolean> {
  const url = new URL(c.req.url ?? '/', 'http://local')
  const path = url.pathname
  const method = c.req.method === 'HEAD' ? 'GET' : c.req.method

  if (path.startsWith('/api/source/storage/')) {
    c.res.setHeader('cache-control','no-store')
    try {
      if (path === '/api/source/storage/overview' && method === 'GET') c.json(c.res,await storageOverview(url.searchParams.get('offset')))
      else if (path === '/api/source/storage/objects' && method === 'GET') c.json(c.res,await storageObjects(url.searchParams.get('marker'),url.searchParams.get('revision')))
      else if (['migration-preview','pull','restore','restore-status'].some(a=>path==='/api/source/storage/'+a) && method === 'POST') {
        const body=await c.readJson<Record<string,unknown>>(c.req,4096).catch(()=>null)
        if (!body || typeof body!=='object' || Array.isArray(body)) throw new SourceError('invalid_request',400,'只接受 JSON 对象')
        c.json(c.res,await storageAdminAction(path.split('/').pop()!,body))
      } else return false
    } catch(e) {
      if (e instanceof SourceError) c.json(c.res,e.toJSON(),httpStatusOf(e))
      else c.json(c.res,{error:{code:'storage_unavailable',message:'存储操作未完成；本地文件保留，请刷新状态后核对'}},502)
    }
    return true
  }

  if (path === '/api/source/storage' && method === 'GET') {
    c.res.setHeader('cache-control','no-store')
    try { c.json(c.res,await storageStatus()) }
    catch(e) {
      if(e instanceof SourceError)c.json(c.res,e.toJSON(),httpStatusOf(e))
      else c.json(c.res,{error:{code:'storage_unavailable',message:'源站存储能力查询失败；本地文件保留'}},502)
    }
    return true
  }

  if (path === '/api/source/catalog' && (method === 'GET' || method === 'POST')) {
    c.res.setHeader('cache-control', 'no-store')
    try {
      if (method === 'POST') {
        const body = await c.readJson<unknown>(c.req, 4096).catch(() => null)
        if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length) {
          c.json(c.res, { error: { code: 'invalid_request', message: '同步请求只接受空 JSON 对象' } }, 400); return true
        }
      }
      c.json(c.res, method === 'POST' ? await refreshSourceCatalog() : await sourceCatalogSyncStatus())
    } catch (e) {
      if (e instanceof SourceError) {
        if (e.retryAfter !== null) c.res.setHeader('retry-after', String(e.retryAfter))
        c.json(c.res, e.toJSON(), httpStatusOf(e))
      } else c.json(c.res, { error: { code: 'catalog_sync_failed', message: '目录同步失败，保留旧快照，请稍后手动同步' } }, 502)
    }
    return true
  }

  if (method === 'GET' && path === '/api/source/status') {
    c.json(c.res, { ...publicStatus(), stateLabels: STATE_LABEL })
    return true
  }

  if (method === 'POST' && path === '/api/source/verify') {
    const cand = await candidateOf(c, true)
    if (cand && 'error' in cand) { c.json(c.res, { error: { code: 'invalid_request', message: cand.error } }, 400); return true }
    const r = cand ? await checkCandidate(cand) : await recheckSaved()
    if (!r.ok) { failure(c, r); return true }
    c.json(c.res, { ok: true, stateLabel: STATE_LABEL.connected, self: shown(r), saved: !cand, status: publicStatus() })
    return true
  }

  if (method === 'POST' && path === '/api/source/save') {
    if (envManaged()) {
      c.json(c.res, { error: { code: 'env_managed', message: '源站连接由环境变量 POPX_SOURCE_SKEY 管理，后台改不了。要换请改环境变量后重启' }, status: publicStatus() }, 409)
      return true
    }
    const cand = await candidateOf(c, false)
    if (!cand || 'error' in cand) {
      c.json(c.res, { error: { code: 'invalid_request', message: cand && 'error' in cand ? cand.error : '源站地址和 skey 都要填' } }, 400)
      return true
    }
    const r = await checkCandidate(cand)
    if (!r.ok) { failure(c, r, '没有保存：'); return true }
    saveConnection(cand.baseUrl, cand.skey, r.self)
    resetDiscoveryCache(); resetPricingCache()
    console.log(`[source] 源站连接已保存：${cand.baseUrl} keyId=${r.self.keyId}`)
    c.json(c.res, { ok: true, self: shown(r), status: publicStatus() })
    return true
  }

  if (method === 'DELETE' && path === '/api/source') {
    if (envManaged()) {
      c.json(c.res, { error: { code: 'env_managed', message: '源站连接由环境变量 POPX_SOURCE_SKEY 管理，后台清不掉' }, status: publicStatus() }, 409)
      return true
    }
    clearConnection()
    resetDiscoveryCache(); resetPricingCache()
    console.log('[source] 源站连接已清除')
    c.json(c.res, { ok: true, status: publicStatus() })
    return true
  }

  return false
}
