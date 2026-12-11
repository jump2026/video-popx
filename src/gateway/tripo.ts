/**
 * Tripo 3D（v3 开放接口，文档 https://developers.tripo3d.com/zh/docs/quick-start）：出 3D 模型、做后处理。
 * **不经 PopX 网关**，接法和 Qwen Image 一样（`qwen-image.ts` 文件头）：
 * 任务号加前缀 `tripo-`，下单、轮询、重启续收、巡检都靠它找回该问谁；落盘、扣点、失败退款、
 * 每日上限全走网关任务那一套（`pipeline/generate.ts` 的 runJob / collect / persist）。
 *
 * 接口形状（2026-10-26 读文档）：
 *   建任务   POST /generation/{text,image,multiview}-to-model、/models/{texture,convert}、
 *            /animations/{rig-check,rig,retarget}、/mesh/{decimate,segment,complete,uv}
 *            → `{code:0, data:{task_id}}`
 *   查任务   GET /tasks/{id} → `data.status` queued / running / success / failed / cancelled / banned / expired，
 *            `progress` 0–100，成功时 `output.model_url` / `rendered_image_url`，`credits_consumed`
 *   传文件   POST /files（multipart，字段 `file`；图只收 JPEG/PNG ≤20 MB，模型 GLB/GLTF/FBX/OBJ/STL ≤150 MB）→ `file_token`
 *
 * 四条读文档读出来的坑，下面的代码就是照着它们写的：
 *   1. **模型链接 5 分钟就过期**。收件人拿到成功就得马上下；下失败了重查一次任务换新链接（generate.ts 那一支）。
 *   2. **没有幂等键**。建单超时 / 5xx 绝不重发（runJob 判「提交未确认」）；429（1007 频率 / 2000 并发满）
 *      是明确没建成，这里自己等着重发 —— 所有用户共用一个账号的并发池（H 系列 10、P 系列 5、后处理 5、动画 10）。
 *   3. **2010「积分不足」是我们自己的 Tripo 账号没钱了**，不是用户没钱：对用户说「暂时不可用」，打一行日志给所有者。
 *   4. 失败 / 取消的单 Tripo 不收钱（冻结额退回），所以失败一律记 0 点。
 *
 * **价格是 2026-10-26 用户拍的板：1 积分 = 1 点。** 成本 1 积分 ¥0.07、1 点进货 ¥0.0999，毛利约 30%。
 * 报价按文档价目表现算（`model3dCredits`），实扣按任务回的 `credits_consumed` × 1。
 */
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, extname, join } from 'node:path'
import { promisify } from 'node:util'
import { config } from '../config.ts'
import { GatewayError, mediaRequest } from './client.ts'
import { TRIPO_POINTS_PER_CREDIT } from './tripo-catalog.ts'
import type { Job, JobStatus } from './types.ts'

const execFileAsync = promisify(execFile)

const JOB_PREFIX = 'tripo-'

export const tripoConfigured = () => Boolean(config.tripo.apiKey)
export const isTripoJob = (jobId: string) => jobId.startsWith(JOB_PREFIX)
const base = () => config.tripo.baseUrl.replace(/\/$/, '')

// ---------------------------------------------------------------- 请求

/** Tripo 的错误码 → 人话。只收文档列了的；没列的原样透传上游那句 */
const CODE_TEXT: Record<string, string> = {
  '1000': 'Tripo 密钥无效（服务端配置的问题，不是你的操作）',
  '1001': 'Tripo 没收到密钥（服务端配置的问题）',
  '1004': '这组参数 Tripo 不收',
  '1007': 'Tripo 那边请求太频繁',
  '2000': 'Tripo 同时在跑的任务满了',
  '2002': '有参数 Tripo 不支持',
  '2003': '输入文件是空的',
  '2004': '文件类型 Tripo 不支持',
  '2008': '内容没过 Tripo 的审核。改一下图或描述再来，原样重跑还会被拒',
  '2010': '3D 服务暂时不可用（服务方额度不够了，已记下来），这一单没扣你的点',
  '2015': '这个模型版本 Tripo 已经停用',
  '2018': '模型太复杂。降低面数或换一张简单些的图再试',
}

const tripoText = (code: unknown, message: unknown) => {
  const key = String(code ?? '')
  if (key === '2010') console.error('[tripo] 账户积分不足（2010），所有用户的 3D 单都会被拒，去 Tripo 控制台充值')
  const known = CODE_TEXT[key]
  const raw = typeof message === 'string' ? message.trim() : ''
  return known ? known + (raw && key !== '2010' ? `（${raw}）` : '') : raw || `Tripo 返回错误 ${key || '（无错误码）'}`
}

const authed = (init: RequestInit = {}): RequestInit => ({
  ...init,
  headers: { authorization: 'Bearer ' + config.tripo.apiKey, ...(init.headers as Record<string, string> | undefined) },
})

/**
 * 发一次请求、拆 `{code, data}`。HTTP 不是 2xx 的由 `mediaRequest` 抛 GatewayError（带原文 body）；
 * 这里再把 body 里的 Tripo 错误码翻成人话，状态码原样留着 —— runJob 靠它分「明确被拒」和「不确定建没建成」。
 */
async function api<T>(path: string, init: RequestInit = {}, timeoutMs = 60_000): Promise<T> {
  let res: Response
  try {
    res = await mediaRequest(base() + path, { ...authed(init), signal: AbortSignal.timeout(timeoutMs) })
  } catch (err) {
    if (err instanceof GatewayError && typeof err.body === 'string') {
      try {
        const body = JSON.parse(err.body) as { code?: unknown; message?: unknown }
        // 401 实测回的码是 2（不是文档里的 1000），原话「Invalid API key」—— 按状态码认，别让英文原话上卡
        const code = err.status === 401 ? '1000' : body.code
        throw new GatewayError(tripoText(code, body.message), err.status, String(body.code ?? ''), err.body)
      } catch (parsed) {
        if (parsed instanceof GatewayError) throw parsed
      }
    }
    throw err
  }
  const j = (await res.json()) as { code?: unknown; data?: T; message?: unknown }
  if (j.code !== 0 && j.code !== undefined) throw new GatewayError(tripoText(j.code, j.message), 400, String(j.code), JSON.stringify(j))
  return j.data as T
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/**
 * 建任务。429 = 明确没建成（频率 1007 / 并发满 2000），按 Retry-After 等着重发；
 * 别的错一律原样抛 —— 网络错 / 5xx 交给 runJob 判「提交未确认」，**绝不重发**（文件头第 2 条）。
 */
async function createTask(path: string, body: Record<string, unknown>): Promise<string> {
  for (let attempt = 1; ; attempt++) {
    try {
      const data = await api<{ task_id?: unknown }>(path, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
      if (typeof data?.task_id !== 'string' || !data.task_id) throw new GatewayError('Tripo 建任务的回包里没有任务号', 0)
      return data.task_id
    } catch (err) {
      if (!(err instanceof GatewayError) || err.status !== 429 || attempt >= 20) throw err
      // Retry-After 拿不到（mediaRequest 只留了 body），按 3 → 30 秒退避；20 次合计约 8 分钟，够一个并发位腾出来
      await sleep(Math.min(30_000, 3000 * attempt))
    }
  }
}

/** Tripo 收文件只认 JPEG / PNG（图）。别的格式先转成 PNG 再传 */
async function asUploadable(path: string): Promise<{ path: string; cleanup?: () => Promise<void> }> {
  const ext = extname(path).toLowerCase()
  if (['.png', '.jpg', '.jpeg', '.glb', '.gltf', '.fbx', '.obj', '.stl'].includes(ext)) return { path }
  const dir = await mkdtemp(join(tmpdir(), 'tripo-'))
  const out = join(dir, basename(path, ext) + '.png')
  await execFileAsync('ffmpeg', ['-y', '-v', 'error', '-i', path, '-frames:v', '1', out], { timeout: 60_000 })
  return { path: out, cleanup: () => rm(dir, { recursive: true, force: true }) }
}

const MIME: Record<string, string> = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.glb': 'model/gltf-binary', '.gltf': 'model/gltf+json', '.fbx': 'application/octet-stream', '.obj': 'text/plain', '.stl': 'model/stl',
}

/**
 * 传一个本机文件，拿 `file_token`。**这一步还没下单**，任何失败都是「明确没建成」——
 * 所以错误一律改成 400 往上抛，不让 runJob 把它判成「提交未确认、别重跑」。
 */
export async function uploadTripoFile(path: string): Promise<string> {
  const up = await asUploadable(path)
  try {
    const info = await stat(up.path)
    const ext = extname(up.path).toLowerCase()
    const isImage = ext === '.png' || ext === '.jpg' || ext === '.jpeg'
    const max = isImage ? 20 * 1024 * 1024 : 150 * 1024 * 1024
    if (info.size > max) throw new GatewayError(`${isImage ? '图' : '模型'}文件 ${(info.size / 1048576).toFixed(1)} MB，超过 Tripo 的上限 ${max / 1048576} MB，这一单没下`, 400)
    const form = new FormData()
    form.append('file', new Blob([(await readFile(up.path)) as unknown as ArrayBuffer], { type: MIME[ext] ?? 'application/octet-stream' }), basename(up.path))
    const data = await api<{ file_token?: unknown }>('/files', { method: 'POST', body: form }, 180_000)
    if (typeof data?.file_token !== 'string' || !data.file_token) throw new GatewayError('Tripo 收文件的回包里没有 file_token', 400)
    return data.file_token
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    if (err instanceof GatewayError && err.status >= 400 && err.status < 500) throw err
    throw new GatewayError(`把文件传给 Tripo 没成：${msg}。这一单没下、一点没扣`, 400)
  } finally {
    await up.cleanup?.()
  }
}

// ---------------------------------------------------------------- 下单

/**
 * 请求体里的占位：`{ $file: 绝对路径 }` 下单前换成 file_token，`{ $task: Tripo 任务号 }` 换成任务号本身。
 * 这样 domain 那一层（`domain/model3d.ts`）只管「送什么」，不用知道「怎么传上去」。
 */
export type TripoRef = { $file: string } | { $task: string }

export interface TripoCreate {
  /** 接口路径，例如 `/generation/image-to-model` */
  path: string
  body: Record<string, unknown>
  /** 绑骨要先做一次免费的 rig-check，拿推荐骨架类型（rig_type 没指定时） */
  rigCheck?: boolean
  model: string
}

const isRef = (v: unknown): v is TripoRef =>
  Boolean(v) && typeof v === 'object' && !Array.isArray(v) && (('$file' in (v as object)) || ('$task' in (v as object)))

async function resolveRefs(v: unknown, cache: Map<string, string>): Promise<unknown> {
  if (isRef(v)) {
    if ('$task' in v) return v.$task
    const hit = cache.get(v.$file)
    if (hit) return hit
    const token = await uploadTripoFile(v.$file)
    cache.set(v.$file, token)
    return token
  }
  if (Array.isArray(v)) return Promise.all(v.map((x) => resolveRefs(x, cache)))
  if (v && typeof v === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, x] of Object.entries(v)) out[k] = await resolveRefs(x, cache)
    return out
  }
  return v
}

/** 等一张免费的小任务（rig-check）跑完。它不花钱，等满还没好就当没查出来 */
async function waitSmallTask(taskId: string, timeoutMs = 120_000): Promise<Record<string, unknown>> {
  const end = Date.now() + timeoutMs
  while (Date.now() < end) {
    const t = await api<TripoTask>(`/tasks/${encodeURIComponent(taskId)}`, {}, 15_000)
    if (t?.status === 'success') return t as unknown as Record<string, unknown>
    if (t && ['failed', 'cancelled', 'banned', 'expired'].includes(String(t.status))) {
      throw new GatewayError(`绑骨前检查没过：${taskFailText(t.error_code, t.error_message)}。这一单没下`, 400)
    }
    await sleep(2000)
  }
  throw new GatewayError('绑骨前检查 2 分钟没出结果，这一单没下、一点没扣', 400)
}

export async function createTripoJob(req: TripoCreate): Promise<Job> {
  if (!tripoConfigured()) throw new GatewayError('没配 Tripo 密钥（TRIPO_API_KEY），3D 卡跑不了。这一单没下', 400)
  const cache = new Map<string, string>()
  const body = (await resolveRefs(req.body, cache)) as Record<string, unknown>
  if (req.rigCheck) {
    // 检查本身也是一张任务（免费）。它没建成 / 判不能绑，都还没花钱 —— 抛 400，别让 runJob 判成「未确认」
    let checkId: string
    try {
      checkId = await createTask('/animations/rig-check', { input: body.input })
    } catch (err) {
      if (err instanceof GatewayError && (err.status === 0 || err.status >= 500)) {
        throw new GatewayError(`绑骨前检查没发出去（${err.message}）。这一单没下、一点没扣`, 400)
      }
      throw err
    }
    const done = await waitSmallTask(checkId)
    const out = (done.output ?? {}) as Record<string, unknown>
    const riggable = out.riggable ?? done.riggable
    const rigType = out.rig_type ?? done.rig_type
    if (riggable === false) throw new GatewayError('Tripo 判这个模型绑不了骨（多半不是生物，或者姿势太乱）。这一单没下、一点没扣', 400)
    if (typeof rigType === 'string' && rigType) body.rig_type = rigType
  }
  const taskId = await createTask(req.path, body)
  // rig_type 带回去：绑骨前检查推荐的骨架落在产物上（generate.ts 的 produceModel3d 读它），下游动作卡要按它挑对口的动作
  return { id: JOB_PREFIX + taskId, status: 'queued', model: req.model, channel: 'tripo', raw: { task_id: taskId, path: req.path, ...(typeof body.rig_type === 'string' ? { rig_type: body.rig_type } : {}) } }
}

// ---------------------------------------------------------------- 轮询

interface TripoTask {
  task_id?: string
  type?: string
  status?: string
  progress?: number
  error_code?: number | string
  error_message?: string
  output?: Record<string, unknown>
  credits_consumed?: number
  created_at?: string
  completed_at?: string
}

const STATUS: Record<string, JobStatus> = {
  queued: 'queued', running: 'running', success: 'completed',
  failed: 'failed', cancelled: 'failed', banned: 'failed', expired: 'failed',
}

/**
 * 任务跑失败时回的 error_code **跟建单报错不是一张表**：11-02 一单贴图回 1001 + 「Internal processing error」，
 * 拿 CODE_TEXT 一套成了「Tripo 没收到密钥（服务端配置的问题）」—— 用户和我们都会往密钥上查。
 * 任务级只认这几个意思不会变的；其余照 Tripo 原话说，带上码
 */
const TASK_CODE_TEXT: Record<string, string> = {
  '2008': CODE_TEXT['2008']!,
  '2010': CODE_TEXT['2010']!,
  '2018': CODE_TEXT['2018']!,
}
const taskFailText = (code: unknown, message: unknown) => {
  const key = String(code ?? '')
  if (key === '2010') console.error('[tripo] 账户积分不足（2010），所有用户的 3D 单都会被拒，去 Tripo 控制台充值')
  const raw = typeof message === 'string' ? message.trim() : ''
  if (TASK_CODE_TEXT[key]) return TASK_CODE_TEXT[key] + (raw && key !== '2010' ? `（${raw}）` : '')
  return `Tripo 那边处理失败（${raw || '没给原因'}${key ? `，错误码 ${key}` : ''}）。这一单没扣点；原样重跑多半还是失败，先换一下输入（补参考图、换源模型）`
}

/** 终态失败那几种各说各的：banned 是审核（别重跑），expired 是产出已经被 Tripo 清掉了 */
const FAIL_TEXT: Record<string, string> = {
  banned: '内容没过 Tripo 的审核。改一下图或描述再来，原样重跑还会被拒',
  expired: 'Tripo 那边这一单的产出已过期、文件不在了',
  cancelled: '任务在 Tripo 那边被取消了',
}

/** 轮询一次，翻成网关任务的形状。成功那一刻带出模型链接（5 分钟有效）和预览图链接 */
export async function getTripoJob(jobId: string): Promise<Job> {
  const taskId = jobId.slice(JOB_PREFIX.length)
  const t = await api<TripoTask>(`/tasks/${encodeURIComponent(taskId)}`, {}, 15_000).catch((err) => {
    // 查得太勤被 429 不是任务出事：改成可重试的，让 waitForJob 退避接着查，别把这一轮收件判死
    if (err instanceof GatewayError && err.status === 429) throw new GatewayError(err.message, 503, err.code, err.body)
    throw err
  })
  const raw = String(t?.status ?? '')
  const status = STATUS[raw] ?? 'running'
  const out = t?.output ?? {}
  const modelUrl = typeof out.model_url === 'string' ? out.model_url
    : Array.isArray(out.model_urls) && typeof out.model_urls[0] === 'string' ? out.model_urls[0] as string : undefined
  const credits = typeof t?.credits_consumed === 'number' ? t.credits_consumed : null
  const elapsedMs = t?.created_at && t?.completed_at ? Date.parse(t.completed_at) - Date.parse(t.created_at) : NaN
  return {
    id: jobId,
    status,
    channel: 'tripo',
    progress: typeof t?.progress === 'number' ? t.progress : undefined,
    ...(Number.isFinite(elapsedMs) && elapsedMs > 0 ? { elapsedMs } : {}),
    ...(status === 'completed' && modelUrl ? { media: { url: modelUrl } } : {}),
    ...(status === 'completed'
      ? { pricing: { chargedPoints: Math.round((credits ?? 0) * TRIPO_POINTS_PER_CREDIT * 100) / 100 } }
      : {}),
    ...(status === 'failed'
      ? { pricing: { chargedPoints: 0 }, error: `Tripo：${FAIL_TEXT[raw] ?? taskFailText(t?.error_code, t?.error_message)}` }
      : {}),
    raw: (t ?? {}) as Record<string, unknown>,
  }
}

/** 余额（免费接口）。后台 / 体检用；`frozen` 是在跑的单预扣的那部分 */
export async function tripoBalance(): Promise<{ balance: number; frozen: number }> {
  const d = await api<{ balance?: number; frozen?: number }>('/account/balance', {}, 15_000)
  return { balance: Number(d?.balance) || 0, frozen: Number(d?.frozen) || 0 }
}
