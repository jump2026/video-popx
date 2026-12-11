/**
 * 下载固定提交的 MiniMax H3 官方 Skill，不随 Apache-2.0 仓库分发。
 * node scripts/fetch-minimax-skills.ts
 * 默认校验并复用完整本地安装；仅显式 --force 才重新下载全部正文。
 * 若 raw.githubusercontent.com 不通：node scripts/fetch-minimax-skills.ts --github-api
 * 若已配置 HTTPS_PROXY，可加 NODE_USE_ENV_PROXY=1 使用该代理；不禁用 TLS 校验。
 * 下载失败保留已有目录；脚本不会启动或重启服务。
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { setTimeout as sleep } from 'node:timers/promises'
import { createHash } from 'node:crypto'

const REPO = 'MiniMax-AI/MiniMax-H3'
const COMMIT = 'a107547fa669c509b8e6363fe18378d46ab3066c'
const LICENSE_URL = 'https://huggingface.co/MiniMaxAI/MiniMax-H3/resolve/main/LICENSE'
/** 和 src/domain/minimax-skills.ts 的 SPECS 同一份。 */
export const DIRS = [
  'h3-prompt-writing', 'minimalist-product-ad-generator', '3d-animation-short-generator', 'papercraft-stop-motion-explainer',
  'brand-promo-video-generator', 'music-video-subtitle-generator', 'co-op-game-intro-generator', 'paper-collage-explainer-generator',
  'handdrawn-live-video-generator',
]
const OUT = process.env.POPX_MINIMAX_SKILLS_DIR || resolve(import.meta.dirname, '..', 'assets', 'skills', 'minimax-h3')
const wanted = (rel: string) => /^(SKILL\.cn\.md|SKILL\.md|meta\.yaml|references\/[^/]+)$/.test(rel)

type Options = {
  out?: string
  fetch?: typeof globalThis.fetch
  sleep?: (ms: number) => Promise<unknown>
  warn?: (message: string) => void
  githubApi?: boolean
  force?: boolean
  /** Docker 初始化要求许可证完整，缺失时只补许可证；下载失败必须阻止启动。 */
  requireLicense?: boolean
}
type SkillFile = { path: string; sha?: string; dir: string; rel: string }
const MANIFEST = '.download-manifest.json'
const blobHash = (buf: Buffer) => createHash('sha1').update('blob ' + buf.length + '\0').update(buf).digest('hex')
const safeFile = (f: SkillFile) => DIRS.includes(f.dir) && wanted(f.rel)
  && !f.rel.split('/').some(p => p === '.' || p === '..' || /[\\\x00-\x1f]/.test(p))
  && f.path === 'skills/' + f.dir + '/' + f.rel
const completeFiles = (files: SkillFile[]) => DIRS.every(d => files.some(f => f.dir === d && /^SKILL(\.cn)?\.md$/.test(f.rel)))
function localFile(out: string, file: SkillFile): Buffer | null {
  if (!file.sha || !/^[a-f0-9]{40}$/.test(file.sha)) return null
  try { const buf = readFileSync(join(out, file.dir, file.rel)); return blobHash(buf) === file.sha ? buf : null } catch { return null }
}
function cachedInstallation(out: string): { files: number; bytes: number } | null {
  try {
    const manifest = JSON.parse(readFileSync(join(out, MANIFEST), 'utf8'))
    if (manifest.repo !== REPO || manifest.commit !== COMMIT || !Array.isArray(manifest.files) || !manifest.files.length) return null
    const files = manifest.files as SkillFile[]
    if (!files.every(f => f && typeof f.path === 'string' && typeof f.dir === 'string' && typeof f.rel === 'string' && safeFile(f))
      || new Set(files.map(f => f.path)).size !== files.length || !completeFiles(files)) return null
    let bytes = 0
    for (const f of files) { const buf = localFile(out, f); if (!buf) return null; bytes += buf.length }
    return { files: files.length, bytes }
  } catch { return null }
}
function saveManifest(out: string, files: SkillFile[]) {
  const temp = join(out, MANIFEST + '.' + process.pid + '.tmp')
  try {
    writeFileSync(temp, JSON.stringify({ repo: REPO, commit: COMMIT, files }, null, 2) + '\n')
    renameSync(temp, join(out, MANIFEST))
  } finally { rmSync(temp, { force: true }) }
}
function writeNotice(directory: string, licensed: boolean) {
  writeFileSync(join(directory, 'NOTICE'), [
    '来源：https://github.com/' + REPO + '/tree/' + COMMIT + '/skills',
    '许可：MiniMax H3 Community License Agreement（' + LICENSE_URL + '）' + (licensed ? '，原文见同目录 LICENSE' : ''),
    '这些文件原样下载，未作修改。PopxTV 上架时在正文前加一段「PopxTV 适配说明」，并标明那一段不是官方原文（见 src/domain/minimax-skills.ts）。',
    '本目录不随 PopxTV 仓库分发（已在 .gitignore），由 scripts/fetch-minimax-skills.ts 按需下载。', '',
  ].join('\n'))
}
class HttpFailure extends Error {
  status: number
  retryAfter: number | null
  githubLimited: boolean
  resetAt: number | null
  constructor(status: number, retryAfter: string | null, githubLimited = false, resetAt: string | null = null) {
    super('HTTP ' + status)
    this.status = status
    this.retryAfter = retryAfter && /^\d+$/.test(retryAfter) ? Number(retryAfter) * 1000 : null
    this.githubLimited = githubLimited
    const reset = resetAt && /^\d{1,10}$/.test(resetAt) ? Number(resetAt) * 1000 : NaN
    this.resetAt = Number.isFinite(reset) && reset > 0 ? reset : null
  }
}
/** 不回显代理配置、请求头或底层异常中可能夹带的凭据。 */
function networkCode(error: unknown): string {
  if (error instanceof HttpFailure) return error.message
  const e = error as { name?: string; cause?: { code?: unknown }; code?: unknown } | null
  const code = e?.cause?.code ?? e?.code
  if (typeof code === 'string' && /^[A-Z][A-Z0-9_]{1,60}$/.test(code)) return code
  return e?.name === 'TimeoutError' || e?.name === 'AbortError' ? 'TIMEOUT' : 'NETWORK_ERROR'
}
export async function fetchMinimaxSkills(options: Options = {}) {
  const out = resolve(options.out ?? OUT), fetcher = options.fetch ?? globalThis.fetch
  const wait = options.sleep ?? sleep, warn = options.warn ?? console.warn
  if (!options.force) {
    const cached = cachedInstallation(out)
    if (cached) {
      if (options.requireLicense) await ensureLicense(out)
      return { out, ...cached, cached: true }
    }
  }
  async function get(url: string): Promise<Buffer> {
    const host = new URL(url).hostname
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        const r = await fetcher(url, { headers: { 'user-agent': 'popxtv-fetch-minimax-skills' }, signal: AbortSignal.timeout(60_000) })
        if (!r.ok) {
          let limited = false
          if (host === 'api.github.com' && [403, 429].includes(r.status)) {
            const body = await r.json().catch(() => null) as { message?: unknown } | null
            limited = r.status === 429 || r.headers.get('x-ratelimit-remaining') === '0'
              || (typeof body?.message === 'string' && /api rate limit exceeded|secondary rate limit|abuse detection/i.test(body.message))
          }
          await r.body?.cancel().catch(() => {})
          throw new HttpFailure(r.status, r.headers.get('retry-after'), limited, r.headers.get('x-ratelimit-reset'))
        }
        // 响应体读到一半也可能连接重置，完整下载必须处于重试范围内。
        return Buffer.from(await r.arrayBuffer())
      } catch (error) {
        const code = networkCode(error)
        if (error instanceof HttpFailure && error.githubLimited && (error.status === 403 || error.retryAfter === null || error.retryAfter > 30_000 || attempt === 3)) {
          const reset = error.resetAt ? '；额度恢复时间（北京时间）：' + new Date(error.resetAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false }) : ''
          error.message = 'GitHub API 已限流（HTTP ' + error.status + '）' + reset + '。请等待恢复；不要连续重跑或再切换到 --github-api。已有 Skill 目录保留。'
          throw error
        }
        if (error instanceof HttpFailure && host === 'api.github.com' && error.status === 403) {
          error.message = 'GitHub API 拒绝访问（HTTP 403，未确认是限流）；请核对 GitHub 访问限制。已有 Skill 目录保留。'
          throw error
        }
        const transient = error instanceof HttpFailure
          ? [408, 429, 500, 502, 503, 504].includes(error.status)
          : ['ECONNRESET', 'ETIMEDOUT', 'ECONNREFUSED', 'EAI_AGAIN', 'UND_ERR_SOCKET', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_BODY_TIMEOUT', 'TIMEOUT', 'NETWORK_ERROR'].includes(code)
        const delay = error instanceof HttpFailure && error.retryAfter !== null ? error.retryAfter : 1000 * 2 ** (attempt - 1)
        if (attempt === 3 || !transient || delay > 30_000) throw new Error('下载 ' + host + ' 失败（' + code + '，已尝试 ' + attempt + ' 次）；请检查该站点的网络或代理。')
        warn('⚠ ' + host + ' 下载中断（' + code + '），' + delay / 1000 + ' 秒后重试 ' + (attempt + 1) + '/3')
        await wait(delay)
      }
    }
    throw new Error('下载未完成')
  }
  async function ensureLicense(directory: string) {
    let present = false
    try { present = !!readFileSync(join(directory, 'LICENSE'), 'utf8').trim() } catch { /* 单独补许可证 */ }
    if (!present) {
      const license = await get(LICENSE_URL)
      if (!license.toString().trim()) throw new Error('许可证内容为空；请检查下载来源，已有 Skill 保留。')
      writeFileSync(join(directory, 'LICENSE.tmp'), license)
      renameSync(join(directory, 'LICENSE.tmp'), join(directory, 'LICENSE'))
    }
    // 署名说明可由固定版本元数据恢复，不需为它重新联网或下载 Skill。
    writeNotice(directory, true)
  }
  let tree: { truncated?: boolean; tree?: { path: string; type: string; sha?: string }[] }
  try { tree = JSON.parse((await get('https://api.github.com/repos/' + REPO + '/git/trees/' + COMMIT + '?recursive=1')).toString()) }
  catch (error) {
    if (error instanceof SyntaxError) throw new Error('GitHub 文件树不是有效 JSON；已有 Skill 目录未替换。')
    throw error
  }
  if (!tree || tree.truncated || !Array.isArray(tree.tree)) throw new Error('GitHub 文件树格式异常或被截断；已有 Skill 目录未替换。')
  const files = tree.tree
    .filter((t) => t?.type === 'blob' && typeof t.path === 'string' && t.path.startsWith('skills/'))
    .map((t) => ({ path: t.path, sha: t.sha, dir: t.path.split('/')[1]!, rel: t.path.split('/').slice(2).join('/') }))
    .filter(safeFile)
  const missing = DIRS.filter((d) => !files.some((f) => f.dir === d && /^SKILL(\.cn)?\.md$/.test(f.rel)))
  if (missing.length) throw new Error('上游提交缺少 Skill 正文：' + missing.join('、') + '；已有 Skill 目录未替换。')
  const local = new Map<string, Buffer>()
  if (!options.force) for (const f of files) { const buf = localFile(out, f); if (buf) local.set(f.path, buf) }
  if (local.size === files.length) {
    if (options.requireLicense) await ensureLicense(out)
    saveManifest(out, files)
    return { out, files: files.length, bytes: [...local.values()].reduce((n, buf) => n + buf.length, 0), cached: true }
  }
  mkdirSync(dirname(out), { recursive: true })
  const stage = mkdtempSync(join(dirname(out), '.minimax-h3-download-')), backup = stage + '-previous'
  let bytes = 0
  let useApi = options.githubApi === true
  async function blob(sha: string | undefined): Promise<Buffer> {
    if (!sha || !/^[a-f0-9]{40}$/.test(sha)) throw new Error('GitHub 文件树缺少有效文件哈希；已有 Skill 目录未替换。')
    let body: { encoding?: string; content?: string; sha?: string }
    try { body = JSON.parse((await get('https://api.github.com/repos/' + REPO + '/git/blobs/' + sha)).toString()) }
    catch (error) {
      if (error instanceof SyntaxError) throw new Error('GitHub Blob API 响应不是有效 JSON；已有 Skill 目录未替换。')
      throw error
    }
    if (!body || body.encoding !== 'base64' || typeof body.content !== 'string' || body.sha !== sha) throw new Error('GitHub Blob API 内容不符合固定提交的文件哈希；已有 Skill 目录未替换。')
    return Buffer.from(body.content, 'base64')
  }
  try {
    for (const f of files) {
      let buf: Buffer
      const existing = local.get(f.path)
      if (existing) buf = existing
      else if (useApi) buf = await blob(f.sha)
      else {
        try { buf = await get('https://raw.githubusercontent.com/' + REPO + '/' + COMMIT + '/' + f.path) }
        catch (error) {
          if (!f.sha || !/^[a-f0-9]{40}$/.test(f.sha)) throw error
          warn('⚠ 正文下载域名不可达，改用同一固定提交的 GitHub 官方 Blob API；后续文件使用该路径。')
          useApi = true; buf = await blob(f.sha)
        }
      }
      if (f.sha && blobHash(buf) !== f.sha) throw new Error('下载文件与固定提交哈希不一致；已有 Skill 目录未替换。')
      const to = join(stage, f.dir, f.rel)
      mkdirSync(dirname(to), { recursive: true }); writeFileSync(to, buf); bytes += buf.length
    }
    let license = ''
    try { license = (await get(LICENSE_URL)).toString() }
    catch (error) {
      if (options.requireLicense) throw error
      warn('⚠ 许可证未下载，请自行查看 ' + LICENSE_URL + '（' + (error as Error).message + '）')
    }
    if (options.requireLicense && !license.trim()) throw new Error('许可证内容为空；已有 Skill 目录未替换。')
    if (license) writeFileSync(join(stage, 'LICENSE'), license)
    writeNotice(stage, !!license)
    if (files.every(f => f.sha && /^[a-f0-9]{40}$/.test(f.sha))) saveManifest(stage, files)
    const existed = existsSync(out)
    if (existed) renameSync(out, backup)
    try { renameSync(stage, out) }
    catch (error) { if (existed) renameSync(backup, out); throw error }
    if (existed) {
      try { rmSync(backup, { recursive: true, force: true }) }
      catch { warn('⚠ 新 Skill 已安装，旧目录备份清理失败：' + backup) }
    }
    return { out, bytes, files: files.length, cached: false }
  } finally { rmSync(stage, { recursive: true, force: true }) }
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const result = await fetchMinimaxSkills({ githubApi: process.argv.includes('--github-api'), force: process.argv.includes('--force') })
    console.log('✓ ' + DIRS.length + ' 条 Skill、' + result.files + ' 个文件（' + Math.round(result.bytes / 1024) + ' KB）→ ' + result.out)
    if (result.cached) console.log('  已校验当前固定版本的本地文件，跳过重复下载。')
    if (result.cached && !existsSync(join(result.out, 'LICENSE'))) console.warn('⚠ 本地 LICENSE 尚未下载；未为补许可证重新下载 Skill，请按 NOTICE 核对原许可。')
    console.log('  尚未重启服务；需要生效时请按你的运维流程加载。')
  } catch (error) {
    console.error('✗ ' + (error instanceof Error ? error.message : '下载失败'))
    if (!(error instanceof HttpFailure && [403, 429].includes(error.status))) {
      console.error('  如果已配置 HTTPS_PROXY，请使用 NODE_USE_ENV_PROXY=1 node scripts/fetch-minimax-skills.ts。')
      console.error('  若仅正文下载域名不可达，可使用 node scripts/fetch-minimax-skills.ts --github-api。')
    }
    process.exitCode = 1
  }
}
