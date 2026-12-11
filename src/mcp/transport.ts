import type { IncomingMessage, ServerResponse } from 'node:http'
import { config } from '../config.ts'
import { agentGrants, users } from '../db/index.ts'
import { callRoute, fetchRoute } from './dispatch.ts'
import type { ToolImage } from './common.ts'
import { INSTRUCTIONS, TOOLS, ToolFailure, toolByName, toolDescription } from './tools.ts'

/**
 * POST /mcp —— 给用户自己的 AI（Claude Code 等）接的远程 MCP（2026-10-11）。
 *
 * 不用 SDK，手写一层 JSON-RPC：一条 POST 一条消息，回普通 JSON（规范允许，不必上 SSE）；通知回 202；GET / DELETE 回 405。
 * **无状态**：不发 Mcp-Session-Id。发布时主控把 /mcp 一律送新进程，内存里的会话会丢；要跨进程的状态都在库里（授权、选定的项目）。
 * 协议版本只认带握手的那几版；2026-07-28 起的新版客户端先探一发，回 400 它就退回 initialize（规范写的就是这样降级）。
 */
export const SUPPORTED_VERSIONS = ['2025-06-18', '2025-11-25', '2025-03-26']
const LATEST = SUPPORTED_VERSIONS[0]!
const MAX_BODY = 1_000_000
/** 每条授权每分钟调几次工具。默认 60（防 AI 写了个死循环刷爆）；测试脚本一口气调几百次，用环境变量放宽 */
const CALLS_PER_MINUTE = Number(process.env.MCP_CALLS_PER_MINUTE) > 0 ? Number(process.env.MCP_CALLS_PER_MINUTE) : 60
const hits = new Map<string, number[]>()
/** 长工具多久没报进度就由心跳替它报一句（handleMcp 里 tools/call 那段说了为什么）。Claude Code 约 5 分钟没进度就掐，留足余量 */
const PROGRESS_EVERY_MS = 20_000
/** 经 CDN 的长工具最多等多久就交回任务号（CDN 攒流式回包，客户端约 5 分钟收不到东西就掐） */
const CDN_MAX_WAIT_MS = 4 * 60_000

function limited(grantId: string): number {
  const t = Date.now()
  const recent = (hits.get(grantId) ?? []).filter((x) => x > t - 60_000)
  if (recent.length >= CALLS_PER_MINUTE) { hits.set(grantId, recent); return Math.max(1, Math.ceil((recent[0]! + 60_000 - t) / 1000)) }
  recent.push(t); hits.set(grantId, recent); return 0
}

const send = (res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) => {
  const text = body === undefined ? '' : JSON.stringify(body)
  res.writeHead(status, { ...(text ? { 'content-type': 'application/json; charset=utf-8' } : {}), 'cache-control': 'no-store', ...headers })
  res.end(text)
}
const rpcError = (id: unknown, code: number, message: string) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } })

async function readBody(req: IncomingMessage): Promise<string> {
  let n = 0
  const chunks: Buffer[] = []
  for await (const c of req) { n += (c as Buffer).length; if (n > MAX_BODY) throw new Error('too large'); chunks.push(c as Buffer) }
  return Buffer.concat(chunks).toString('utf8')
}

export async function handleMcp(req: IncomingMessage, res: ServerResponse, deps: { origin: string; clientIp: string; version: string }): Promise<void> {
  if (!config.signingSecret) return send(res, 503, { error: '这台服务没配 POPX_SIGNING_SECRET，/mcp 没开' })
  if (req.method !== 'POST') return send(res, 405, { error: '只收 POST' }, { allow: 'POST' })
  const m = /^Bearer\s+(\S+)$/i.exec(req.headers.authorization ?? '')
  const grant = m ? agentGrants.bySecret(m[1], deps.clientIp) : null
  const user = grant ? users.get(grant.sub) : null
  if (!grant || !user) {
    return send(res, 401, { error: '授权无效或已撤销，回到 PopxTV 重新连接' }, { 'www-authenticate': 'Bearer error="invalid_token"' })
  }
  // 浏览器发来的必须是我们自己的站点（防别的网页借用户的浏览器打 /mcp）；命令行客户端不带 Origin，放行
  const origin = req.headers.origin
  if (origin && origin !== deps.origin) return send(res, 403, { error: 'Origin 不对' })
  const ver = req.headers['mcp-protocol-version']
  if (typeof ver === 'string' && !SUPPORTED_VERSIONS.includes(ver)) {
    res.writeHead(400, { 'content-type': 'text/plain; charset=utf-8' })
    return void res.end('unsupported protocol version')
  }
  let msg: any
  try { msg = JSON.parse(await readBody(req)) } catch { return send(res, 400, rpcError(null, -32700, '请求体不是合法的 JSON')) }
  if (Array.isArray(msg)) return send(res, 400, rpcError(null, -32600, '一次只收一条消息'))
  if (!msg || typeof msg !== 'object' || typeof msg.method !== 'string') {
    // 客户端回给我们的响应（我们不发请求，用不上）或者坏消息
    return 'id' in (msg ?? {}) && !('method' in msg) ? send(res, 202, undefined) : send(res, 400, rpcError(msg?.id, -32600, '不是合法的 JSON-RPC 请求'))
  }
  if (!('id' in msg)) return send(res, 202, undefined)   // 通知（notifications/initialized 等）
  const id = msg.id
  const params = msg.params && typeof msg.params === 'object' ? msg.params : {}
  switch (msg.method) {
    case 'initialize': {
      const want = typeof params.protocolVersion === 'string' ? params.protocolVersion : LATEST
      return send(res, 200, { jsonrpc: '2.0', id, result: {
        protocolVersion: SUPPORTED_VERSIONS.includes(want) ? want : LATEST,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'popxtv', title: 'PopxTV', version: deps.version },
        instructions: INSTRUCTIONS,
      } })
    }
    case 'ping': return send(res, 200, { jsonrpc: '2.0', id, result: {} })
    case 'tools/list':
      return send(res, 200, { jsonrpc: '2.0', id, result: { tools: TOOLS.map((t) => ({
        name: t.name, title: t.title, description: toolDescription(t.name), inputSchema: t.inputSchema, ...(t.annotations ? { annotations: t.annotations } : {}),
      })) } })
    case 'tools/call': {
      const tool = typeof params.name === 'string' ? toolByName(params.name) : undefined
      if (!tool) return send(res, 200, rpcError(id, -32602, '没有这件工具：' + String(params.name)))
      /*
       * 长工具（等出片、等助手）回 SSE：先把头发出去，每 10 秒一行注释心跳，撑过网关 60 秒无数据就断的那道闸；
       * 客户端给了 progressToken 的再顺带发进度通知。客户端不收 SSE 的照旧回一整包 JSON（那就只能等得短一点）。
       *
       * 注释心跳**只养得活连接，养不活客户端的超时**：SSE 注释在 JSON-RPC 那一层看不见。
       * Claude Code 判的是「多久没收到回包或进度」，5 分钟上下就掐（原话「sent no response or progress for 326s; aborting」）。
       * 工具自己只在状态变了才报进度，一单 Tripo 跑 8 分半一直是 running —— 10-27 一位用户的 H3.1 智能低模单就是这样被掐的，
       * 服务端 514 秒后照常做完，他那边早报错了（本机别的会话里同一句一共撞过二十来次，出片也有）。
       * 所以心跳顺带兜一句进度：给了 progressToken 的，20 秒里工具一句都没报，就替它报「还在等，已等多久」
       */
      const sse = tool.long === true && String(req.headers.accept ?? '').includes('text/event-stream')
      /*
       * 经 CDN（video.cdn.popx.com，10-26 起 /connect 发出去的 mcp_url 就是它）进来的：CDN 把整段 SSE 攒到最后才发
       * （10-28 复测：源站隔 2 秒发一条，客户端 6.8 秒一次收齐），心跳和进度一条都到不了客户端，等满 14 分钟必被它的 5 分钟掐掉。
       * 这一路照样走 SSE（注释心跳养着 CDN 到源站那一段），但只等 4 分钟就交回任务号。认法：火山 CDN 回源带 x-trace-via，直连源站没有
       */
      const viaCdn = typeof req.headers['x-trace-via'] === 'string'
      const progressToken = params._meta && typeof params._meta === 'object' ? (params._meta as { progressToken?: unknown }).progressToken : undefined
      let beat: ReturnType<typeof setInterval> | null = null
      let progressN = 0
      const startedAt = Date.now()
      let lastProgressAt = startedAt
      let lastMessage = ''
      const event = (m: unknown) => { if (!res.writableEnded) res.write('event: message\ndata: ' + JSON.stringify(m) + '\n\n') }
      const progress = (message: string) => {
        if (!sse || progressToken === undefined || progressToken === null) return
        lastProgressAt = Date.now()
        lastMessage = message
        event({ jsonrpc: '2.0', method: 'notifications/progress', params: { progressToken, progress: ++progressN, message } })
      }
      if (sse) {
        res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache, no-transform', 'x-accel-buffering': 'no' })
        res.write(': start\n\n')
        beat = setInterval(() => {
          if (res.writableEnded) return
          res.write(': keepalive\n\n')
          if (Date.now() - lastProgressAt >= PROGRESS_EVERY_MS) {
            const waited = Math.round((Date.now() - startedAt) / 1000)
            progress((lastMessage ? lastMessage.replace(/（已等 \d+ 秒）$/, '') : '还在处理') + `（已等 ${waited} 秒）`)
          }
        }, 10_000)
      }
      const result = (text: string, isError: boolean, structured?: unknown, images: ToolImage[] = []) => {
        const m = { jsonrpc: '2.0', id, result: {
          content: [{ type: 'text', text }, ...images.map((im) => ({ type: 'image', data: im.data, mimeType: im.mimeType }))],
          ...(structured !== undefined ? { structuredContent: structured } : {}), ...(isError ? { isError: true } : {}),
        } }
        if (!sse) return send(res, 200, m)
        if (beat) clearInterval(beat)
        event(m)
        res.end()
      }
      const wait = limited(grant.id)
      if (wait) return result('调用太频繁（每分钟 ' + CALLS_PER_MINUTE + ' 次），' + wait + ' 秒后再试', true)
      if (tool.scope && !grant.scopes.includes(tool.scope)) return result('这件工具要「' + tool.scope + '」权限，这条授权没有。回 PopxTV 重新连接并允许', true)
      const args = params.arguments && typeof params.arguments === 'object' ? params.arguments : {}
      const ac = new AbortController()
      res.once('close', () => { if (beat) clearInterval(beat); if (!res.writableEnded) ac.abort() })
      try {
        const out = await tool.run(args, {
          grant, origin: deps.origin, version: deps.version, signal: ac.signal, streaming: sse, progress,
          maxWaitMs: !sse ? 40_000 : viaCdn ? CDN_MAX_WAIT_MS : 14 * 60_000,
          call: (method, path, body, opts) => callRoute(grant.id, method, path, body, { signal: ac.signal, ...opts }),
          fetch: (path) => fetchRoute(grant.id, path, ac.signal),
        })
        // 工具想让 AI 直接看见的图放在 _images 里（show_generation_result 那几件），拆成 image 内容块，不进 JSON
        let images: ToolImage[] = []
        let body: unknown = out
        if (out && typeof out === 'object' && !Array.isArray(out) && Array.isArray((out as { _images?: unknown })._images)) {
          const { _images, ...rest } = out as { _images: ToolImage[] }
          images = _images; body = rest
        }
        const structured = body && typeof body === 'object' && !Array.isArray(body) ? body : undefined
        return result(JSON.stringify(body, null, 2), false, structured, images)
      } catch (e) {
        if (e instanceof ToolFailure) {
          const detail = e.detail && typeof e.detail === 'object' ? e.detail : undefined
          return result(e.message + (detail ? '\n' + JSON.stringify(detail, null, 2) : ''), true, { error: e.message, ...(detail ?? {}) })
        }
        return result('工具出错：' + (e instanceof Error ? e.message : String(e)), true)
      }
    }
    default:
      return send(res, 200, rpcError(id, -32601, '不支持的方法：' + msg.method))
  }
}
