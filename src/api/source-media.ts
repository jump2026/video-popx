/** 本地任务 / 产物入口：先判本地归属，再带 skey 向源站读取。 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import { channelOf } from '../credentials.ts'
import { sourceJobOutput } from '../source/client.ts'
import { httpStatusOf, SourceError } from '../source/errors.ts'
import { ownsJob, resumeMediaJob } from '../source/jobs.ts'
import { getSourceMedia, MEDIA_UNAVAILABLE, sourceJobAsGateway } from '../source/media.ts'
import { relay } from '../source/pipe.ts'
import { sourceSnapshotStatus } from '../source/snapshot.ts'

interface Context {
  req: IncomingMessage
  res: ServerResponse
  path: string
  method: string
  me: { sub: string } | null
  json: (res: ServerResponse, data: unknown, status?: number) => void
}

export async function sourceMediaRoute(c: Context): Promise<void> {
  const { req, res, path, method, me, json } = c
  res.setHeader('cache-control', 'no-store')
  if (!me) return json(res, { error: '未登录' }, 401)
  if (path === '/api/ai/capabilities' && method === 'GET') {
    return json(res, { generationChannel: channelOf('generation'), llmChannel: channelOf('llm'), sourceCatalog: sourceSnapshotStatus(), unavailable: channelOf('generation') === 'popxtv' ? MEDIA_UNAVAILABLE : {} })
  }
  try {
    const retry = /^\/api\/source-media\/requests\/([A-Za-z0-9_-]{1,128})\/resume$/.exec(path)
    if (retry && method === 'POST') {
      if (!String(req.headers['content-type'] ?? '').toLowerCase().startsWith('application/json')) return json(res, { error: '只接受 JSON' }, 415)
      // 原请求体在台账中，浏览器不能改 body / key / owner 来重提。
      return json(res, sourceJobAsGateway(await resumeMediaJob(me.sub, retry[1]!)))
    }
    const m = /^\/api\/source-media\/jobs\/(pj_[A-Za-z0-9_-]{1,80})(?:\/outputs\/(\d+)|\/(cancel))?$/.exec(path)
    if (!m || !ownsJob(me.sub, m[1]!)) return json(res, { error: '任务不存在' }, 404)
    if (m[3]) return json(res, { error: { code: 'not_cancellable', message: MEDIA_UNAVAILABLE.cancel } }, 409)
    if (method !== 'GET') return json(res, { error: '不支持这个方法' }, 405)
    if (m[2] === undefined) return json(res, await getSourceMedia(m[1]!))
    const controller = new AbortController()
    const close = () => { if (!res.writableEnded) controller.abort() }
    res.once('close', close)
    try {
      // getSourceMedia 同时校验任务绑定的连接；换 skey 后不能读到另一账号同号资源。
      const job = await getSourceMedia(m[1]!)
      if (job.status !== 'completed') return json(res, { error: '任务尚未完成' }, 409)
      const output = await sourceJobOutput(m[1]!, Number(m[2]), controller.signal)
      await relay(output, res, { 'x-content-type-options': 'nosniff', 'content-disposition': 'attachment' })
    } finally { res.removeListener('close', close) }
  } catch (e) {
    if (res.headersSent || res.destroyed) return
    if (e instanceof SourceError) return json(res, e.toJSON(), httpStatusOf(e))
    json(res, { error: '源站媒体请求失败，请按本地任务核对' }, 502)
  }
}
