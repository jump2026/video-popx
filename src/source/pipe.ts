/**
 * 把源站的 Response 原样流给浏览器（LLM 的 SSE、Agent 的 NDJSON、产物字节流）。
 *
 * 走 stream.pipeline：浏览器读得慢，上游读取就跟着停（背压）；浏览器断开，上游那条 fetch 一起销毁。
 * 只透传白名单里的头 —— 源站的 set-cookie、server 之类一概不带过来。不压缩：流要一行发出去就被看见。
 */
import type { ServerResponse } from 'node:http'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { redactSourceText } from './errors.ts'
import type { ReadableStream as WebReadableStream } from 'node:stream/web'

const PASS = ['content-type', 'content-length', 'x-request-id', 'x-charged-points']

export async function relay(src: Response, res: ServerResponse, extra: Record<string, string> = {}): Promise<void> {
  const headers: Record<string, string> = { 'cache-control': 'no-store', 'x-accel-buffering': 'no' }
  for (const h of PASS) {
    const v = src.headers.get(h)
    if (v) headers[h] = h === 'x-request-id' ? redactSourceText(v).slice(0, 128) : v
  }
  res.writeHead(src.status, { ...headers, ...extra })
  if (!src.body) { res.end(); return }
  // 断开时 pipeline 会 reject：那是浏览器走了，不是错误
  await pipeline(Readable.fromWeb(src.body as unknown as WebReadableStream<Uint8Array>), res).catch(() => {})
}
