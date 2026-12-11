/** 当前实例渠道的只读摘要；完整凭据只在服务端读取，不探测模型、不查询余额。 */
import { config } from '../config.ts'
import { channelOf, effectiveBaseUrl, effectiveKey, type Channel, type KeyKind } from '../credentials.ts'
import { currentConnection } from '../source/config.ts'
import { redactSourceText } from '../source/errors.ts'

export interface AiChannelStatus {
  kind: KeyKind
  channel: Channel
  configured: boolean
  maskedKey: string
  baseUrl: string
}

/** 只露最后六位；短凭据完全遮住，避免把整把 Key 当尾号返回。 */
function maskTail(key: string): string {
  if (!key) return ''
  return '••••••' + (key.length > 6 ? key.slice(-6) : '')
}

/** 地址只展示 http(s) 主机与路径，不下发内嵌凭据、查询参数或片段。 */
function publicBaseUrl(raw: string, key: string): string {
  try {
    const url = new URL(raw)
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return ''
    url.username = ''
    url.password = ''
    url.search = ''
    url.hash = ''
    let address = url.toString().replace(/\/+$/, '')
    if (key) for (const secret of [key, encodeURIComponent(key), encodeURIComponent(encodeURIComponent(key))]) {
      address = address.split(secret).join('[Key 已隐藏]')
    }
    return redactSourceText(address)
  } catch { return '' }
}

export function aiChannelStatus(): AiChannelStatus[] {
  const source = currentConnection()
  return (['llm', 'generation'] as const).map((kind) => {
    const channel = channelOf(kind)
    // 和大模型默认路由使用同一分组配置，不能显示一把闲置的自定义 Key。
    const key = channel === 'popxtv' ? source?.skey ?? ''
      : kind === 'llm' ? config.llm.agentGroupKeys[config.llm.agentGroup] ?? '' : effectiveKey(kind)
    const base = channel === 'popxtv' ? source?.baseUrl ?? ''
      : kind === 'llm' ? config.llm.baseUrl : effectiveBaseUrl(kind)
    return { kind, channel, configured: Boolean(key), maskedKey: maskTail(key), baseUrl: publicBaseUrl(base, key) }
  })
}
