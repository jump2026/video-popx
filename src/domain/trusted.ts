/**
 * 可信产出：BytePlus 国际账号的**原始模型产出**（2026-10-19）。
 *
 * 国际 Seedance 2.5 / 2.0 对带写实人脸的参考图 / 视频有一条关不掉的基线规则（400 PrivacyInformation），
 * 跟内容过滤无关。官方给的正规路之一（ai.byteplus.com/ark/…/docs/seedance-portrait-asset-guide）：
 * 同账号 Seedance 2.x 出的视频、它的官方尾帧、Seedream 5.0 文生图，30 天内原样喂回去不触发真人检测；
 * 裁过、压过的不算，转存「可能」失效，跨账号不算（OpenGW 那几条是别的账号，不登记）。
 *
 * 所以：成片 / 官方尾帧原样落盘时按内容哈希登记（generate.ts），下单国际 Seedance 时逐个问一句「这份是不是」，
 * 是的话一律不裁、不转码、不入素材库（generate.ts produceVideo、direct-seedance.ts buildContent），
 * 上游原链接还没过期就送原链接（离「原样」最近），过期了送我们存的原字节。
 */
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { relative, resolve } from 'node:path'
import { config } from '../config.ts'
import { artifacts, trustedOutputs } from '../db/index.ts'

/** 官方写的有效期：从生成时间算 30 天 */
export const TRUST_TTL_MS = 30 * 86_400_000
/** 上游给的结果链接约 24 小时有效，按 23 小时记；离过期不到 1 小时就不送了（排队的任务开跑时才去拉） */
const URL_TTL_MS = 23 * 3_600_000
const URL_MARGIN_MS = 3_600_000

/** 只有国际那几条认可信产出（直连 Seedance 国际、以后的国际 Seedream 都是 intl- 开头） */
export const isIntlModel = (modelId: string | null | undefined): boolean => Boolean(modelId?.startsWith('intl-'))

const hashMemo = new Map<string, { size: number; mtime: number; sha256: string }>()

/** 文件内容的 sha256，按「路径 + 大小 + 修改时间」缓存：同一段原片喂好几镜只算一次 */
export async function fileSha256(path: string): Promise<string> {
  const abs = resolve(config.dataDir, path)
  const st = await stat(abs)
  const hit = hashMemo.get(abs)
  if (hit && hit.size === st.size && hit.mtime === st.mtimeMs) return hit.sha256
  const h = createHash('sha256')
  for await (const chunk of createReadStream(abs)) h.update(chunk as Buffer)
  const sha256 = h.digest('hex')
  hashMemo.set(abs, { size: st.size, mtime: st.mtimeMs, sha256 })
  return sha256
}

/** 登记一份原样落盘的国际原始产出。同一份内容再登记只刷新上游链接（重启续收会再走一遍） */
export async function registerTrusted(path: string, r: {
  kind: 'seedance-video' | 'seedance-last-frame' | 'seedream-t2i'
  upstreamUrl?: string | null
  generatedAt?: number
  artifactId?: string | null
}): Promise<void> {
  const abs = resolve(config.dataDir, path)
  const now = Date.now()
  trustedOutputs.put({
    sha256: await fileSha256(abs), path: relative(config.dataDir, abs), provider: 'intl', kind: r.kind,
    upstreamUrl: r.upstreamUrl ?? null, urlExpiresAt: r.upstreamUrl ? now + URL_TTL_MS : null,
    generatedAt: r.generatedAt ?? now, artifactId: r.artifactId ?? null,
  })
}

export interface TrustedInput {
  /** 上游原链接，还新鲜就送它；null = 送我们存的原字节 */
  url: string | null
  /** 超过 30 天：照样送，但上游多半不再认 */
  stale: boolean
  kind: string
}

/**
 * 这段视频有没有上游给的官方尾帧，有就回它的绝对路径（可能只在云上，调用方自己 localize）。
 * 按内容认，不按卡认：同一段原片挂在哪张卡上都找得到。
 */
export async function officialLastFrameOf(videoPath: string): Promise<string | null> {
  let sha256: string
  try { sha256 = await fileSha256(videoPath) } catch { return null }
  const t = trustedOutputs.get(sha256)
  if (!t || t.kind !== 'seedance-video' || !t.artifactId) return null
  const p = (artifacts.get(t.artifactId)?.params.officialLastFrame as { path?: unknown } | undefined)?.path
  return typeof p === 'string' && p ? resolve(config.dataDir, p) : null
}

/** 这个文件是不是登记过的国际原始产出（不看模型）。剪辑前用来提醒：动了它，国际就不认了 */
export async function isTrustedOriginal(path: string): Promise<boolean> {
  try { return trustedOutputs.get(await fileSha256(path))?.provider === 'intl' } catch { return false }
}

/** 这个文件对这个模型来说是不是可信原始产出。不是（或读不到）回 null；只对国际模型认 */
export async function trustedInput(path: string, modelId: string | null | undefined): Promise<TrustedInput | null> {
  if (!isIntlModel(modelId)) return null
  let sha256: string
  try { sha256 = await fileSha256(path) } catch { return null }
  const t = trustedOutputs.get(sha256)
  if (!t || t.provider !== 'intl') return null
  const now = Date.now()
  return {
    url: t.upstreamUrl && (t.urlExpiresAt ?? 0) > now + URL_MARGIN_MS ? t.upstreamUrl : null,
    stale: now - t.generatedAt > TRUST_TTL_MS,
    kind: t.kind,
  }
}
