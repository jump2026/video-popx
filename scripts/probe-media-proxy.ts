/**
 * 量一条媒体地址：直连 vs 走出网代理（config.mediaProxy），只读、不花钱、字节不落盘。
 *
 *   node --env-file-if-exists=.env scripts/probe-media-proxy.ts '<签名地址>' [字节数，默认 4 MiB]
 *
 * 地址的主机不在 MEDIA_PROXY_HOSTS 里时，两路都是直连 —— 想量别的主机，命令前加 MEDIA_PROXY_HOSTS=那个主机。
 * 2026-10-16 GW 那单（新加坡 TOS）：直连 9.4 KB/s，代理 2.35 MB/s。
 */
import { mediaRequest } from '../src/gateway/client.ts'
import { config } from '../src/config.ts'

const url = process.argv[2]
const bytes = Number(process.argv[3]) || 4 * 1024 * 1024
if (!url) throw new Error('用法：probe-media-proxy.ts <url> [bytes]')

async function measure(label: string, hosts: string[]) {
  const saved = config.mediaProxy.hosts
  config.mediaProxy.hosts = hosts
  const t0 = Date.now()
  try {
    const res = await mediaRequest(url, { headers: { Range: `bytes=0-${bytes - 1}`, 'Accept-Encoding': 'identity' }, signal: AbortSignal.timeout(30_000) })
    let n = 0
    try {
      for await (const chunk of res.body!) n += chunk.length
    } catch (e) {
      console.log(`${label}: 30 秒内没收完（${String(e)}）`)
    }
    const ms = Date.now() - t0
    console.log(`${label}: ${res.status} ${res.headers.get('content-range')} etag=${res.headers.has('etag')} ${n} 字节 ${ms} ms ≈ ${Math.round(n / ms)} KB/s`)
  } catch (e) {
    console.log(`${label}: 失败 ${String(e)}`)
  } finally {
    config.mediaProxy.hosts = saved
  }
}

const host = new URL(url).hostname
console.log('代理', config.mediaProxy.url ? '已配' : '没配', '| 走代理的主机', config.mediaProxy.hosts.join(',') || '（无）')
await measure('走代理', config.mediaProxy.hosts.length ? config.mediaProxy.hosts : [host])
await measure('直连  ', [])
