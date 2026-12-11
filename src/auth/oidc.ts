import { createHash, createPublicKey, randomBytes, timingSafeEqual, verify as verifySig } from 'node:crypto'
import { config } from '../config.ts'

/**
 * PopX 开放登录（OIDC Authorization Code Flow + PKCE）。
 *
 * 服务端强制 PKCE，只接受 S256。整条链是：
 *   authUrl() → 用户在 PopX 授权 → 回调带 code
 *   → exchange() 用 code + 原始 code_verifier 换 token
 *   → 验 id_token 签名和各项声明 → userInfo() 取权威用户信息
 *
 * 为什么 id_token 还要验签：token 端点是我们直连 HTTPS 拿的，
 * 传输层已经可信，但验签能挡住配置写错 issuer、或将来改成前端拿 token 的情况。
 * 成本只有一次 JWKS 拉取，值得。
 */

const b64url = (b: Buffer | Uint8Array) => Buffer.from(b).toString('base64url')

export interface OidcClaims {
  sub: string
  username: string
  name: string
  picture: string
}

interface Discovery {
  issuer: string
  authorization_endpoint: string
  token_endpoint: string
  userinfo_endpoint: string
  jwks_uri: string
}

/** 文档给了固定端点，discovery 是权威来源；拉不到就退回文档值，不让登录因为发现接口抖动而挂掉 */
const FALLBACK = (issuer: string): Discovery => ({
  issuer,
  authorization_endpoint: `${issuer}/auth`,
  token_endpoint: `${issuer}/token`,
  userinfo_endpoint: `${issuer}/me`,
  jwks_uri: `${issuer}/jwks`,
})

let discoveryCache: Promise<Discovery> | null = null

export function discovery(): Promise<Discovery> {
  discoveryCache ??= (async () => {
    const issuer = config.oidc.issuer
    try {
      const r = await fetch(`${issuer}/.well-known/openid-configuration`, {
        signal: AbortSignal.timeout(8000),
      })
      if (!r.ok) throw new Error(`discovery ${r.status}`)
      const d = (await r.json()) as Discovery
      if (!d.authorization_endpoint || !d.token_endpoint) throw new Error('discovery 字段缺失')
      return d
    } catch (err) {
      console.warn(`[oidc] discovery 失败，用文档端点：${err instanceof Error ? err.message : String(err)}`)
      return FALLBACK(issuer)
    }
  })()
  return discoveryCache
}

/** 一次登录流程的一次性随机量 */
export function newFlow() {
  const codeVerifier = b64url(randomBytes(64))
  return {
    state: b64url(randomBytes(32)),
    nonce: b64url(randomBytes(32)),
    codeVerifier,
    codeChallenge: b64url(createHash('sha256').update(codeVerifier).digest()),
  }
}

export async function authUrl(f: ReturnType<typeof newFlow>): Promise<string> {
  const d = await discovery()
  const q = new URLSearchParams({
    response_type: 'code',
    client_id: config.oidc.clientId,
    redirect_uri: config.oidc.redirectUri,
    scope: config.oidc.scope,
    state: f.state,
    nonce: f.nonce,
    code_challenge: f.codeChallenge,
    code_challenge_method: 'S256',
  })
  return `${d.authorization_endpoint}?${q}`
}

interface TokenResponse {
  access_token: string
  id_token?: string
  token_type: string
  expires_in?: number
}

export async function exchange(code: string, codeVerifier: string): Promise<TokenResponse> {
  const d = await discovery()
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    code,
    redirect_uri: config.oidc.redirectUri,
    client_id: config.oidc.clientId,
    client_secret: config.oidc.clientSecret,
    // PKCE：不带原始 verifier 服务端会拒
    code_verifier: codeVerifier,
  })
  const r = await fetch(d.token_endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body,
    signal: AbortSignal.timeout(15000),
  })
  const text = await r.text()
  if (!r.ok) throw new Error(`换取 token 失败 ${r.status}：${text.slice(0, 300)}`)
  return JSON.parse(text) as TokenResponse
}

// ---------------------------------------------------------------- id_token 验签

interface Jwk {
  kid?: string
  kty: string
  alg?: string
  use?: string
  n?: string
  e?: string
  crv?: string
  x?: string
  y?: string
}

let jwksCache: { at: number; keys: Jwk[] } | null = null

async function jwks(force = false): Promise<Jwk[]> {
  // 缓存 1 小时；碰到未知 kid 时强制刷新一次，应对密钥轮换
  if (!force && jwksCache && Date.now() - jwksCache.at < 3600_000) return jwksCache.keys
  const d = await discovery()
  const r = await fetch(d.jwks_uri, { signal: AbortSignal.timeout(8000) })
  if (!r.ok) throw new Error(`拉取 JWKS 失败 ${r.status}`)
  const { keys } = (await r.json()) as { keys: Jwk[] }
  jwksCache = { at: Date.now(), keys }
  return keys
}

const ALGS: Record<string, { algorithm: string; opts?: Record<string, unknown> }> = {
  RS256: { algorithm: 'sha256' },
  ES256: { algorithm: 'sha256', opts: { dsaEncoding: 'ieee-p1363' } },
}

/**
 * 验证 id_token 并返回 payload。
 * 只接受 JWKS 里能匹配到的非对称算法 —— 显式拒绝 alg:none 和 HS* 这类降级攻击。
 */
export async function verifyIdToken(idToken: string, nonce: string): Promise<Record<string, unknown>> {
  const parts = idToken.split('.')
  if (parts.length !== 3) throw new Error('id_token 格式不对')
  const [h, p, s] = parts as [string, string, string]

  const header = JSON.parse(Buffer.from(h, 'base64url').toString('utf8')) as { alg: string; kid?: string }
  const spec = ALGS[header.alg]
  if (!spec) throw new Error(`不接受的 id_token 签名算法 ${header.alg}`)

  let keys = await jwks()
  let jwk = keys.find((k) => (header.kid ? k.kid === header.kid : true))
  if (!jwk && header.kid) {
    keys = await jwks(true) // 可能刚轮换过密钥
    jwk = keys.find((k) => k.kid === header.kid)
  }
  if (!jwk) throw new Error('JWKS 里找不到对应密钥')

  const key = createPublicKey({ key: jwk as never, format: 'jwk' })
  const ok = verifySig(
    spec.algorithm,
    Buffer.from(`${h}.${p}`),
    { key, ...(spec.opts ?? {}) },
    Buffer.from(s, 'base64url'),
  )
  if (!ok) throw new Error('id_token 签名校验失败')

  const claims = JSON.parse(Buffer.from(p, 'base64url').toString('utf8')) as Record<string, unknown>
  const d = await discovery()
  const now = Math.floor(Date.now() / 1000)

  if (claims.iss !== d.issuer) throw new Error(`id_token issuer 不匹配：${String(claims.iss)}`)
  const aud = Array.isArray(claims.aud) ? (claims.aud as string[]) : [claims.aud as string]
  if (!aud.includes(config.oidc.clientId)) throw new Error('id_token aud 不匹配')
  if (typeof claims.exp === 'number' && claims.exp < now - 60) throw new Error('id_token 已过期')
  if (typeof claims.nbf === 'number' && claims.nbf > now + 60) throw new Error('id_token 尚未生效')

  // nonce 把 id_token 和本次登录流程绑定，防重放
  const got = String(claims.nonce ?? '')
  const a = Buffer.from(got)
  const b = Buffer.from(nonce)
  if (a.length !== b.length || !timingSafeEqual(a, b)) throw new Error('id_token nonce 不匹配')

  return claims
}

// ---------------------------------------------------------------- UserInfo

export async function userInfo(accessToken: string): Promise<OidcClaims> {
  const d = await discovery()
  const r = await fetch(d.userinfo_endpoint, {
    headers: { authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(10000),
  })
  if (!r.ok) throw new Error(`读取 UserInfo 失败 ${r.status}：${(await r.text()).slice(0, 200)}`)
  const u = (await r.json()) as {
    sub?: string
    name?: string
    preferred_username?: string
    picture?: string
  }
  if (!u.sub) throw new Error('UserInfo 没有返回 sub')
  return {
    sub: u.sub,
    username: u.preferred_username ?? '',
    name: u.name ?? u.preferred_username ?? '',
    picture: u.picture ?? '',
  }
}
