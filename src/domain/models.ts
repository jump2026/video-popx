/**
 * 模型展示配置的合并层 —— 网关报的那份 ⨯ 后台贴的那层皮。
 *
 * 三条规矩，别绕过去：
 *
 * 1. **id 是真身。** 昵称只改给人看的那个名字，下单、扣费、日志、账单一律走 modelId。
 *    上游报错写的是 ark-doubao-seedance-2-0-260128，用户从头到尾只见过「大师版」就对不上号，
 *    所以下拉和卡片显示昵称，真 id 在悬停和详情里露出来（见 web/page.ts 的后台那一屏）。
 * 2. **藏了就是谁都调不动。** 不只是下拉里不出现 —— 三个入口的清单里都不出现，
 *    而且下单那一步会拒（assertUsable，挂在 pipeline/generate.ts 的两个 produce* 上）。
 *    只在清单里过滤是拦不住的：AI 手上可能记着上一轮的 id，照样能花钱。
 * 3. **顺序只给人。** 配过的按 sort 排在前面，没配过的保持传进来的相对顺序跟在后面
 *    （视频那份传进来时已经按 videoRank 家族权重排过）。这个顺序**不发给 AI**，
 *    理由和 server.ts 那条 VIDEO_ORDER 注释是同一条：让 AI 照顺序挑，
 *    等于我们替用户把最贵的推到手边。
 * 4. **「停用」和「仅认证用户」是两件事，别写成一件。** 前者是「谁都调不动」，
 *    清单里整条不出现；后者是「谁调得动」，清单里**照旧出现**、带一颗金宝石、
 *    非认证用户选中它会被告知「仅供认证用户」。
 *    藏起来是错的做法 —— 读清单的 AI 看不见它，只会以为这个模型不存在，
 *    然后拿一个更贵的去顶上，用户永远不知道自己差的只是一次认证。
 */
import { modelPrefs } from '../db/index.ts'
import type { ModelPref } from '../db/index.ts'
import { isCertifiedSub } from './perm.ts'
import type { AudioModel, SourceAvailability } from '../gateway/types.ts'
import { selectableMediaModel } from '../gateway/availability.ts'

/**
 * 三个场景。`audio` 2026-09-22 补：音频模型 09-21 接上之后后台「模型」那一屏只有视频 / 图片两档，
 * 昵称 / 停用 / 默认 / 三颗标记对音频一格都配不了 —— 用户指出「超管后台的音频卡配置没跟上」。
 * 表是同一张（model_prefs.scene 是 TEXT），闸是同一道（assertUsable），只是多认一个值。
 */
export type Scene = 'video' | 'image' | 'audio'

/**
 * 音频模型那句单价。**四处（后台 / 画布 node-specs / 别人的 AI 读的 /api/models / 莎莎的 list_models）念同一句。**
 * 一口价直接说；按字计费**只说区间** —— `pointRate` 25/40 的单位上游没说
 * （`gateway/types.ts` AudioModel 上记着实测），编一个单位算出来的数比「?」更害人。
 */
export function audioPriceLabel(m: AudioModel): string {
  if (m.viaSource) return m.sourcePriceLabel || '源站报价未提供，实扣以源站为准'
  if (m.billingType === 'per_duration') {
    const ppm = m.pointsPerMinute ?? m.capabilities?.billing?.pointsPerMinute
    return `按生成时长，${ppm ?? '?'} 点/分钟，最多 ${audioHoldPoints(m) ?? '?'} 点（下单先冻结这么多，按实际时长结算）`
  }
  const fixed = m.billingType === 'fixed' || (m.pointRate == null && m.fixedPoints != null)
  if (fixed) return `${m.fixedPoints ?? '?'} 点/次`
  const rate = m.pointRate ?? m.pricing?.pointRate
  return rate == null ? '按字计费（单价没报）'
    : `按字计费，每万字 ${rate} 点（汉字算 2 个字），最低 ${audioMinPoints(m)} 点`
}

const audioMinPoints = (m: Pick<AudioModel, 'minPoints' | 'pricing'>) => m.pricing?.minPoints ?? m.minPoints ?? 0.1

/**
 * 音频生成那一档（seed-audio）给界面和别人的 AI 看的几栏：参考音频上限、格式 / 采样率 / 三个调节的取值域、按分钟的单价。
 * 全是能力发现里报的原数（gateway/types.ts 的 AudioCapability），这儿只改个形状；画布 node-specs 和 /api/models 共用这一份，免得两处走散。
 * 不是音频生成模型回 null。
 */
export function audioGenInfo(m: Pick<AudioModel, 'modes' | 'capabilities' | 'pointsPerMinute' | 'fixedPoints' | 'pricing'>) {
  if (m.modes.includes('speech') || !(m.modes.includes('references') || m.modes.includes('text'))) return null
  const inp = m.capabilities?.input
  const r = inp?.references
  const ac = inp?.audio_config
  /* 默认「24k · wav」—— 上游报的是 mp3 / 48k。上游不收这一对才退回上游的；
     下单不填时走同一对（pipeline/generate.ts 的 AUDIO_GEN_DEFAULT），画布胶囊上印的就是真送出去的 */
  const formats = ac?.format?.enum ?? []
  const fmt = formats.includes('wav') ? 'wav' : (ac?.format?.default ?? null)
  const rates = (fmt && ac?.sample_rate?.byFormat?.[fmt]) || []
  return {
    references: r ? { max: r.maxItems ?? null, maxSeconds: r.maxDurationSeconds ?? null, maxBytes: r.maxBytes ?? null } : null,
    formats,
    formatDefault: fmt,
    sampleRates: ac?.sample_rate?.byFormat ?? {},
    sampleRateDefault: rates.includes(24000) ? 24000 : (ac?.sample_rate?.default ?? null),
    speechRate: ac?.speech_rate ?? null,
    loudnessRate: ac?.loudness_rate ?? null,
    pitchRate: ac?.pitch_rate ?? null,
    pointsPerMinute: m.pointsPerMinute ?? m.capabilities?.billing?.pointsPerMinute ?? null,
    holdPoints: audioHoldPoints(m),
  }
}

/** 按时长计费那一档（seed-audio）下单先冻结的点数 = 这一单最多扣的。网关在清单里报成 fixedPoints，能力发现里叫 reservedPoints */
export function audioHoldPoints(m: Pick<AudioModel, 'fixedPoints' | 'pricing' | 'capabilities'>): number | null {
  const v = m.capabilities?.billing?.reservedPoints ?? m.pricing?.maxPoints ?? m.fixedPoints
  return typeof v === 'number' && v > 0 ? v : null
}

/**
 * 按字计费那几个模型（speech-2.8-hd / turbo），这一段字要多少点。一口价的回 fixedPoints，算不出来回 null。
 *
 * **pointRate = 每一万个计费字的点数，汉字一个算 2 个字，其余按码点算 1 个，最低 minPoints（0.1），保留三位。**
 * 2026-10-14 花钱验的，两单都对到小数点后三位（speech-2.8-turbo，pointRate 25）：
 *   403 字（汉字 364 + 标点 39）→ (364×2+39)×25/1e4 = 1.9175 → 实扣 1.918
 *   5270 字（汉字 4760 + 标点 510）→ (4760×2+510)×25/1e4 = 25.075 → 实扣 25.075
 * 网关自己工作台的估价是「码点数 × pointRate / 1e4」（它 /docs 那份前端里写着），中文少报将近一半，别照抄。
 * **也不封顶**：模型清单报的 `pricing.maxPoints` / `fixedPoints` 是 11，上面那单照扣 25.075 ——
 * 以前卡上和给 AI 的那几份写「0.1–11 点/次」，长稿是少报。只验过汉字和中文标点，假名 / 韩文按 1 个算，没验过。
 */
export function audioPoints(m: Pick<AudioModel, 'viaSource' | 'billingType' | 'pointRate' | 'fixedPoints' | 'minPoints' | 'pricing' | 'capabilities'>, text: string): number | null {
  if (m.viaSource) return null // 源站未提供完整计费参数，不能套直连供应商的计费公式。
  /* 按时长：出多长事前不知道（模型自己定，最长 120 秒），只报冻结额那个上限。
     这一档的 fixedPoints 是冻结额不是一口价 —— 下面那条「没单价、有 fixedPoints 就当一口价」的判法会把它说成「24 点/次」，
     而 10-24 实测一单 4.58 秒只扣 0.916，所以必须排在它前面 */
  if (m.billingType === 'per_duration') return audioHoldPoints(m)
  const fixed = m.billingType === 'fixed' || (m.pointRate == null && m.fixedPoints != null)
  if (fixed) return typeof m.fixedPoints === 'number' ? m.fixedPoints : null
  const rate = m.pointRate ?? m.pricing?.pointRate
  if (typeof rate !== 'number' || !(rate > 0)) return null
  const all = Array.from(String(text ?? '')).length
  const han = (String(text ?? '').match(/\p{Script=Han}/gu) ?? []).length
  return Math.max(audioMinPoints(m), Math.round((all + han) * rate / 10) / 1000)
}

/**
 * 语音模型不填音色时用哪一个：默认「少女音色」，MiniMax 系统音色表里的 `female-shaonv`。
 * 清单里没有它才退到第一条 ——
 * 上游对不存在的音色照收单、跑完才失败，所以默认值也得从清单里挑。
 */
export const AUDIO_VOICE_DEFAULT = 'female-shaonv'
export function defaultVoiceId(voices: { id: string }[]): string | undefined {
  if (voices.some((v) => v.id === AUDIO_VOICE_DEFAULT)) return AUDIO_VOICE_DEFAULT
  return voices[0]?.id
}

export interface Skin {
  /** 界面上显示的名字：起了昵称就是昵称，没起就是网关报的 label */
  displayName: string
  /** 起过的昵称，没起是空串。给 AI 的那两份用它做别名 —— 用户说「用大师版」得翻得回来 */
  nickname: string
  description: string
  hidden: boolean
  defaultSlot: ModelPref['defaultSlot']
  /** 资质胶囊的**覆盖值**。空串 = 没配过，画的时候照旧自动推断；`'-'` = 明确不标 */
  badge: string
  /** 角标文案（青色那颗）。空 = 不画 */
  tag: string
  /** 仅认证用户可用 */
  certified: boolean
  /** 用户自己的 AI 没指定时用它（db 的 aiDefaults），和清晰度 */
  aiDefault: boolean
  aiResolution: string
}

const key = (scene: Scene, id: string) => `${scene}:${id}`

/** 一次读全表。调用点都是「一个请求里用一次」，不做缓存 —— 改完后台下一次刷新就该看见 */
export function skins(): Map<string, ModelPref> {
  return modelPrefs.map()
}

export function skinOf<T extends { id: string; label?: string }>(
  scene: Scene, m: T, cache = skins(),
): Skin {
  const p = cache.get(key(scene, m.id))
  return {
    displayName: p?.nickname || m.label || m.id,
    nickname: p?.nickname ?? '',
    description: p?.description ?? '',
    hidden: p?.hidden ?? false,
    defaultSlot: p?.defaultSlot ?? '',
    badge: p?.badge ?? '',
    tag: p?.tag ?? '',
    certified: p?.certified ?? false,
    aiDefault: p?.aiDefault ?? false,
    aiResolution: p?.aiResolution ?? '',
  }
}

/**
 * 排序 + 贴皮 + 滤掉藏起来的。
 *
 * `sorted` 传 false 就只贴皮不排序 —— 给 AI 的那两份走这条。
 */
export function decorate<T extends SourceAvailability & { id: string; label?: string; viaSource?: boolean }>(
  scene: Scene, list: T[], opts: { sorted?: boolean; withHidden?: boolean; withUnavailable?: boolean } = {},
): (T & Skin)[] {
  const cache = skins()
  const out = list.map((m) => ({ ...m, ...skinOf(scene, m, cache) }))
  const kept = out.filter(m => (opts.withHidden || !m.hidden) && (opts.withUnavailable || selectableMediaModel(m)))
  if (opts.sorted === false) return kept
  // 配过的排前面（按 sort），没配过的保持原相对顺序跟在后面。Array#sort 在 V8 上是稳定的
  const rank = (id: string) => cache.get(key(scene, id))?.sort ?? Number.MAX_SAFE_INTEGER
  return kept.sort((a, b) => rank(a.id) - rank(b.id))
}

/** 三处口径共用的那句话。改措辞只改这里 —— 界面、AI、CLI 说的必须是同一句 */
export const CERTIFIED_ONLY = '仅供认证用户'

/** 停用那句话的核心几个字。`failure.ts` 靠它认出「换模型」这一类，改措辞两边一起看 */
export const DISABLED = '已经在后台停用'

/**
 * 这个模型是不是被后台停用了。给**写入那一步**用（建片、改片、写卡）：
 * 停用原来只在下单那一刻（`assertUsable`）生效，片子和卡上照样能存进一个停用的 id，
 * 直到花钱那一步才炸 —— 而分镜那条路是先回 202、后台才抛，调用方根本看不见原因。
 */
export function isHidden(scene: Scene, id: string): boolean {
  return modelPrefs.map().get(key(scene, id))?.hidden === true
}

/**
 * 下单前的闸。**这是「藏了就调不动」和「谁调得动」真正生效的地方**，清单过滤只是顺带。
 *
 * 两道，顺序不能反：先看这个模型在不在（停用），再看**这个人**够不够格（认证）。
 * 反过来的话，一个被停用的认证模型会先报「仅供认证用户」——
 * 而那句话是假的：认证了也一样用不了，它已经停用了。
 *
 * 报错要说清是被谁挡的：一句「模型不可用」会被当成上游抽风，
 * 然后有人去重试、去查网关日志。两句都明说「一点没扣」，因为单根本没下出去。
 *
 * `userId` 是 `GenOptions.userId`，**不传 = CLI / 内部调用 = 所有者本人**
 * （判据在 `isCertifiedSub`）。三个 HTTP 入口一个不漏地传了 `me.sub`。
 */
export function assertUsable(scene: Scene, id: string, userId?: string | null): void {
  const p = modelPrefs.map().get(key(scene, id))
  if (p?.hidden) {
    /*
     * 不再写「去管理 → 模型把它打开」（2026-10-07 改）：这句话的读者多半是用户自己的 AI，
     * 而它手上的令牌如果带后台权限，照着这句话就真能把所有者停掉的模型打开。
     * 处置只有一个：换一个开着的。要不要重新打开是管理员的决定。
     */
    throw new Error(
      `模型 ${id} ${DISABLED}，这一单没有下出去，一点没扣。` +
        `换一个还开着的模型再下；确实要用它，得管理员先在后台把它重新打开。`,
    )
  }
  if (p?.certified && !isCertifiedSub(userId)) {
    throw new Error(
      `模型 ${id} ${CERTIFIED_ONLY}使用，这一单没有下出去，一点没扣。` +
        `换一个没标认证的模型就能跑；要用它就找所有者把这个账号加进认证名单。`,
    )
  }
}
