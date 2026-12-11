/**
 * 生成中的卡片上那句「约还需 X」的历史依据（2026-10-15 用户：「不同的分辨率要分开预估，不同的秒数也是」）。
 *
 * 原来只按「类型 × 模型（× 渠道）」一个桶取中位数（db/index.ts 的 artifacts.etaStats，已删）。
 * 拿生产库近 14 天 3214 条跑完的任务量过，一个桶里混着几种完全不同的活：
 *   MiniMax-H3-Official-768P  整桶 p50 286 秒 —— 4 秒的 161、15 秒的 401
 *   MiniMax-H3                整桶 p50 902 秒 —— 4 秒的 328、15 秒的 1640
 * 于是 15 秒的片子永远显示「比平常久」，4 秒的永远估长。分辨率影响小一档（Seedance 2.0 mini 4 秒：480p 127、720p 141），也分开。
 * 「同时在跑几条」量过不是原因（flare 同时 0 条 p50 55 秒、4–9 条 75、10 条以上 64），所以不按它分。
 *
 * 同样参数的任务上游本身快慢就差很多（flare 出图 p10 38 / p50 63 / p90 150 秒），这一截我们预测不了，
 * 所以除了中位数还给一个**区间**（p25–p75），卡上写「约还需 2–4 分钟」，超过上沿才说「比平常久」。
 *
 * 查找顺序（每一级先看近 3 天，不够再看 14 天）：
 *   1. 同模型、同分辨率、同秒数（图片：同分辨率档 + 质量）；知道渠道时先看同渠道。这一级 3 条就用，不到 5 条区间是最快–最慢
 *   2. 视频：同模型、同分辨率，按「固定开销 + 每秒多少」拟合一条线推这个秒数 —— 冷门秒数（7、13 秒）也有数
 *   3. 视频：同模型、不分分辨率的那条线
 *   4. 只看模型（原来的口径）
 * 参数维度排在新鲜度前面：秒数差出来的是 2.5 倍，「这三天渠道变慢了」量不出这么大的差。
 * 估不出来回 null，卡上整句不出、只报「已跑多久」—— 不画假数。
 */
import { db } from '../db/index.ts'
import { directTwin } from '../gateway/direct-seedance.ts'

const WINDOWS = [3, 14] as const
/** 一个桶至少要这么多条才敢拿去估。少于这个数的中位数是噪声，不是统计 */
const MIN_N = 5
/**
 * 参数全一样的那一级只要 3 条就用（10-15）：一张卡反复抽的同一组参数，正是最该照它自己的历史估的。
 * 不到 MIN_N 条时区间放宽到「最快–最慢」—— 3 条里有一条 20 分钟的，那就是这组参数的真实波动，别把它当噪声扔掉
 */
const MIN_EXACT = 3
/** 窗口里的样本一分钟内不会变，而进度每 4 秒每个项目都要过一遍 */
const CACHE_MS = 60_000

export interface Eta {
  /** 中位数（或拟合线上的点），秒 */
  secs: number
  /** 一半任务落在 lo..hi 之间（p25..p75），秒 */
  lo: number
  hi: number
  n: number
  days: number
  /** 写进卡片 title：这个数是从哪些样本来的 */
  basis: string
}

interface Sample { secs: number; res: string; dur: number | null; ch: string }

/** 分辨率那一格：视频直接用 resolution（大小写统一）；图片按像素数分 1k / 2k / 4k 档（横竖一样），再带上质量档 */
export function etaRes(kind: string, p: Record<string, unknown>): string {
  if (kind === 'video') return String(p.resolution ?? '').trim().toLowerCase()
  let tier = ''
  const size = String(p.size ?? '').trim().toLowerCase()
  const m = size.match(/^(\d+)\s*x\s*(\d+)$/)
  if (m) {
    const mp = (Number(m[1]) * Number(m[2])) / 1e6
    tier = mp <= 1.5 ? '1k' : mp <= 5.5 ? '2k' : '4k'
  } else tier = String(p.imageSize ?? size ?? '').trim().toLowerCase()
  const q = String(p.quality ?? '').trim().toLowerCase()
  return q ? (tier ? tier + '/' + q : q) : tier
}

/** 秒数：只有视频有；增强、拼片这类没有时长参数的回 null（按分辨率那一级估） */
export function etaDur(kind: string, p: Record<string, unknown>): number | null {
  if (kind !== 'video') return null
  const d = Number(p.durationSeconds ?? p.duration)
  return d > 0 ? Math.round(d) : null
}

let cache: { at: number; books: Map<string, Sample[]>[]; memo: Map<string, Eta | null> } | null = null

/** 一个窗口里所有跑完的图片 / 视频，按「类型\n模型」分好 */
function load(sinceMs: number): Map<string, Sample[]> {
  const rows = db
    .prepare(`SELECT kind, model, params, createdAt, updatedAt FROM artifacts
      WHERE createdAt >= ? AND status = 'completed' AND kind IN ('image','video')`)
    .all(sinceMs) as { kind: string; model: string | null; params: string; createdAt: number; updatedAt: number }[]
  const out = new Map<string, Sample[]>()
  for (const r of rows) {
    // ffmpeg 是本机合成不是网关任务，实测 p50=0 秒，混进去会把整档拉平
    if (!r.model || r.model === 'ffmpeg') continue
    let p: Record<string, unknown> = {}
    try { p = JSON.parse(r.params || '{}') as Record<string, unknown> } catch { continue }
    /* 耗时优先用网关报的 elapsedMs（干净），没有才退回 updatedAt-createdAt（含下载落盘、会被后续写入推后）。
       超过 1 小时的不收：expireStale() 判死的上限就是 1 小时，比这还长的是 updatedAt 被推后了，不是耗时样本。
       不到 1 秒的也不收：那是搬进来的老产物，不是真跑的 */
    const gw = typeof p.elapsedMs === 'number' ? p.elapsedMs : null
    const secs = (gw !== null ? gw : r.updatedAt - r.createdAt) / 1000
    if (!(secs >= 1) || secs > 3600) continue
    const ch = String(p.servedBy || p.videoChannel || p.channel || '')
    const k = r.kind + '\n' + r.model
    const list = out.get(k) ?? []
    list.push({ secs, res: etaRes(r.kind, p), dur: etaDur(r.kind, p), ch: ch === 'auto' ? '' : ch })
    out.set(k, list)
  }
  return out
}

function books() {
  const now = Date.now()
  if (!cache || now - cache.at >= CACHE_MS) {
    cache = { at: now, books: WINDOWS.map((d) => load(now - d * 86400_000)), memo: new Map() }
  }
  return cache
}

const q = (sorted: number[], f: number) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * f))]!

/** 中位数 + 区间。够 MIN_N 条取 p25–p75；更少就是最快–最慢（见 MIN_EXACT） */
function spread(xs: number[]): { secs: number; lo: number; hi: number } {
  const s = [...xs].sort((a, b) => a - b)
  return s.length < MIN_N ? { secs: q(s, 0.5), lo: s[0]!, hi: s[s.length - 1]! } : { secs: q(s, 0.5), lo: q(s, 0.25), hi: q(s, 0.75) }
}

/**
 * 按秒数拟合一条线：先取每个秒数的中位数（挡掉 3000 秒那种离群值），再按条数加权最小二乘。
 * 至少要两个秒数、各两条以上；斜率算出负的（噪声）就当跟秒数无关，取加权平均。
 * 区间：每条样本「实际 ÷ 线上的值」取 p25 / p75，乘回目标秒数那个点。
 */
function fit(xs: Sample[], dur: number): { secs: number; lo: number; hi: number } | null {
  const by = new Map<number, number[]>()
  for (const x of xs) if (x.dur !== null) by.set(x.dur, [...(by.get(x.dur) ?? []), x.secs])
  const pts = [...by].filter(([, v]) => v.length >= 2).map(([d, v]) => ({ d, m: spread(v).secs, w: v.length }))
  if (pts.length < 2) return null
  const W = pts.reduce((a, p) => a + p.w, 0)
  const dm = pts.reduce((a, p) => a + p.w * p.d, 0) / W
  const mm = pts.reduce((a, p) => a + p.w * p.m, 0) / W
  const sxx = pts.reduce((a, p) => a + p.w * (p.d - dm) ** 2, 0)
  let b = sxx > 0 ? pts.reduce((a, p) => a + p.w * (p.d - dm) * (p.m - mm), 0) / sxx : 0
  if (b < 0) b = 0
  const a0 = mm - b * dm
  const line = (d: number) => Math.max(1, a0 + b * d)
  const ratios = xs.filter((x) => x.dur !== null).map((x) => x.secs / line(x.dur!)).sort((p, r) => p - r)
  const c = line(dur)
  return { secs: c, lo: c * q(ratios, 0.25), hi: c * q(ratios, 0.75) }
}

/** 正在跑的这一条大概要多久。参数直接给产物的 params（下单时就写好了分辨率、秒数、尺寸） */
export function etaFor(kind: string, model: string | null, params: Record<string, unknown>): Eta | null {
  if (!model || model === 'ffmpeg' || (kind !== 'image' && kind !== 'video')) return null
  const res = etaRes(kind, params), dur = etaDur(kind, params)
  const raw = String(params.servedBy || params.videoChannel || params.channel || '')
  const ch = raw === 'auto' ? '' : raw
  const c = books()
  const key = [kind, model, res, dur, ch].join('\n')
  if (c.memo.has(key)) return c.memo.get(key)!
  // title 里给人看的参数：视频「768p、15 秒」，图片「2K、高质量」
  const QL: Record<string, string> = { high: '高质量', medium: '中质量', low: '低质量' }
  const resLabel = kind === 'video' ? res : res.split('/').map((x, k) => (k === 0 && /^\dk$/.test(x) ? x.toUpperCase() : QL[x] ?? x)).join('、')
  const tag = [resLabel, dur ? dur + ' 秒' : ''].filter(Boolean).join('、')
  const done = (r: { secs: number; lo: number; hi: number }, n: number, i: number, what: string, verb = '估', note = ''): Eta => ({
    secs: Math.round(r.secs), lo: Math.round(Math.min(r.lo, r.secs)), hi: Math.round(Math.max(r.hi, r.secs)),
    n, days: WINDOWS[i]!, basis: `按近 ${WINDOWS[i]} 天 ${n} 条${what}${verb}${note}`,
  })
  const levels: ((xs: Sample[], i: number) => Eta | null)[] = [
    // 1. 参数全一样（知道渠道时先看同渠道 —— 图片看 servedBy，视频看网关报的 videoChannel）
    (xs, i) => {
      if (ch) {
        const same = xs.filter((x) => x.res === res && x.dur === dur && x.ch === ch)
        if (same.length >= MIN_EXACT) return done(spread(same.map((x) => x.secs)), same.length, i, '同模型' + (tag ? '、' + tag : '') + '、同渠道的任务')
      }
      const same = xs.filter((x) => x.res === res && x.dur === dur)
      return same.length >= MIN_EXACT ? done(spread(same.map((x) => x.secs)), same.length, i, '同模型' + (tag ? '、' + tag : '') + '的任务') : null
    },
    // 2. 视频：同分辨率，按秒数拟合
    (xs, i) => {
      if (dur === null) return null
      const same = xs.filter((x) => x.res === res && x.dur !== null)
      const r = same.length >= MIN_N ? fit(same, dur) : null
      return r ? done(r, same.length, i, '同模型' + (resLabel ? '、' + resLabel : '') + '的任务', '按时长推算') : null
    },
    // 3. 视频：不分分辨率，按秒数拟合
    (xs, i) => {
      if (dur === null) return null
      const all = xs.filter((x) => x.dur !== null)
      const r = all.length >= MIN_N ? fit(all, dur) : null
      return r ? done(r, all.length, i, '同模型的任务', '按时长推算', '（这个分辨率样本不够）') : null
    },
    // 4. 只看模型
    (xs, i) => xs.length >= MIN_N ? done(spread(xs.map((x) => x.secs)), xs.length, i, '同模型的任务', '估', '（没有同参数的样本，可能不准）') : null,
  ]
  const run = (m: string): Eta | null => {
    for (const lv of levels) {
      for (let i = 0; i < WINDOWS.length; i++) {
        const r = lv(c.books[i]!.get(kind + '\n' + m) ?? [], i)
        if (r) return r
      }
    }
    return null
  }
  let out = run(model)
  /*
   * 直连那几条（gateway/direct-seedance.ts，GW / 国际）是新 id，自己一单样本都没有时卡上只剩「已跑 X 分钟」、没有百分比 ——
   * 10-16 GW 上线当晚第一张真单用户就问「为什么看不到预计百分比」。它们和网关里的孪生（opengw-dreamina-* / dreamina-*）是同一个上游，
   * 先借那条的历史耗时，说明里写明是借的；自己攒够了（上面四档任一档够数）就用自己的。
   * 借来的偏慢不偏快：当晚同参数对过，GW 2.0 480p 4 秒实测 274 秒、网关那条中位约 470 秒 —— 宁可提前跑完，不卡在 99%。
   */
  const twin = out ? null : directTwin(model)
  if (twin) {
    const borrowed = run(twin.twin)
    if (borrowed) out = { ...borrowed, basis: borrowed.basis + `（${twin.label} 直连还没有自己的样本，借的是网关里同款那条）` }
  }
  c.memo.set(key, out)
  return out
}
