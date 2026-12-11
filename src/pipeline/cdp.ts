/**
 * 无头 chromium 的 CDP 连接。抖音铸票（douyin-identity.ts）和智能剪辑导出文字层（smart-cut-overlay-frames.ts）共用。
 * 没引 playwright / puppeteer：只要一条 WebSocket 和十几行收发。
 */
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { config } from '../config.ts'

export type Cdp = {
  send: (method: string, params?: unknown, sessionId?: string) => Promise<any>
  on: (fn: (m: any) => void) => void
  close: () => void
}

export async function connect(port: number, label = 'chromium '): Promise<Cdp> {
  let wsUrl = ''
  for (let i = 0; i < 100; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/json/version`)
      wsUrl = ((await r.json()) as { webSocketDebuggerUrl: string }).webSocketDebuggerUrl
      break
    } catch {
      await new Promise((r) => setTimeout(r, 150))
    }
  }
  if (!wsUrl) throw new Error(`${label}没起来（15 秒内没听上调试端口）`)

  const ws = new WebSocket(wsUrl)
  await new Promise((res, rej) => {
    ws.addEventListener('open', res, { once: true })
    ws.addEventListener('error', () => rej(new Error('连不上 chromium 的调试端口')), { once: true })
  })

  let seq = 0
  const waiting = new Map<number, (m: any) => void>()
  const listeners: ((m: any) => void)[] = []
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(String(e.data))
    if (m.id && waiting.has(m.id)) {
      waiting.get(m.id)!(m)
      waiting.delete(m.id)
    } else if (m.method) for (const fn of listeners) fn(m)
  })

  return {
    send(method, params = {}, sessionId) {
      const id = ++seq
      ws.send(JSON.stringify({ id, method, params, sessionId }))
      return new Promise((res, rej) => {
        const t = setTimeout(() => rej(new Error(`${method} 超时`)), 30_000)
        waiting.set(id, (m) => {
          clearTimeout(t)
          m.error ? rej(new Error(`${method}: ${m.error.message}`)) : res(m.result)
        })
      })
    },
    on: (fn) => void listeners.push(fn),
    close: () => { try { ws.close() } catch { /* 已经断了 */ } },
  }
}

/**
 * 起一只独立的无头 chromium，开一个页面会话。用完必须 close()。
 * 端口别写死：另一只 chromium（scripts/shoot.ts、铸票）可能正占着，撞上时端口探得通、第一条命令才报错。
 * userDataDir 各用各的，否则两只同时跑会抢同一个 profile 锁。
 */
export async function openPage(opts: { userDataDir: string; label: string; args?: string[]; signal?: AbortSignal }) {
  if (!existsSync(config.linkImport.chromium)) throw new Error(`${opts.label}需要 chromium，这台机器上没有 ${config.linkImport.chromium}（可用 LINK_CHROMIUM 指定）`)
  const port = 9500 + Math.floor(Math.random() * 400)
  const chrome = spawn(config.linkImport.chromium, [
    '--headless=new', `--remote-debugging-port=${port}`, '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage',
    '--no-first-run', '--no-default-browser-check', `--user-data-dir=${opts.userDataDir}`, ...(opts.args ?? []), 'about:blank',
  ], { stdio: 'ignore' })
  const kill = () => { try { chrome.kill('SIGKILL') } catch { /* 已经没了 */ } }
  opts.signal?.addEventListener('abort', kill, { once: true })
  let cdp: Cdp | null = null
  try {
    cdp = await connect(port)
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' })
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true })
    const c = cdp
    return {
      send: (method: string, params?: unknown) => c.send(method, params, sessionId),
      close: () => { c.close(); kill(); opts.signal?.removeEventListener('abort', kill) },
    }
  } catch (error) {
    cdp?.close(); kill(); opts.signal?.removeEventListener('abort', kill)
    throw error
  }
}
