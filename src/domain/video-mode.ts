import type { VideoMode, VideoModel } from '../gateway/types.ts'

/** Product-facing modes stored on a video node. */
export type VideoNodeMode =
  | 'text2video'
  | 'singleImage2video'
  | 'frames2video'
  | 'image2video'
  | 'mixed2video'
  | 'videoEdit2video'
  | 'longVideo'

const present = (value: unknown): boolean => value !== undefined && value !== null && value !== ''

/**
 * 「480p」「1080p」「2k」这类写法的高低。认不出的回 null —— 认不出就别拿它比大小。
 * 只给下面那条「草稿档不比片子高」用，不参与估价（那是 pointRates 的事）。
 */
function resolutionRank(value: unknown): number | null {
  const s = String(value ?? '').trim().toLowerCase()
  const p = /^(\d+)p$/.exec(s)
  if (p) return Number(p[1])
  const k = /^(\d+)k$/.exec(s)
  return k ? Number(k[1]) * 1000 : null
}

/**
 * Resolve the product-level video resolution fallback for a node tier.
 *
 * Draft nodes use the product's 720p draft lane; final nodes follow the film's
 * configured delivery resolution.  Keeping this tiny rule here prevents run,
 * quote, graph writes, and the CLI from each inventing a different fallback
 * (which is how a card could display one value while the request used another).
 * The browser keeps a copy in canvas.ts — change both together.
 *
 * **草稿档不比片子高**（2026-10-07 改）：片子设成 480p 时，草稿档原来照样是 720p ——
 * 有一部 480p 的片，走分镜接口发出去的是 720p，比用户要的成片还高一档、还更贵。
 * 现在取「720p 和片子清晰度里低的那个」。只影响低于 720p 的片子；认不出的写法照旧 720p。
 */
export function videoResolutionForTier(
  tier: unknown,
  filmResolution: unknown,
  fallbackDraft = '720p',
  fallbackFinal = '1080p',
): string {
  if (String(tier).toLowerCase() === 'final') {
    return present(filmResolution) ? String(filmResolution) : fallbackFinal
  }
  const film = resolutionRank(filmResolution)
  const draft = resolutionRank(fallbackDraft)
  return film !== null && draft !== null && film < draft ? String(filmResolution) : fallbackDraft
}

/** Accept gateway spellings at write boundaries but persist canvas spellings. */
export function canonicalVideoNodeMode(value: unknown): string | undefined {
  if (!present(value)) return undefined
  const raw = String(value)
  const key = raw.toLowerCase()
  const aliases: Record<string, VideoNodeMode> = {
    text: 'text2video',
    text2video: 'text2video',
    first_frame: 'singleImage2video',
    singleimage2video: 'singleImage2video',
    first_last_frame: 'frames2video',
    frames2video: 'frames2video',
    references: 'mixed2video',
    reference: 'mixed2video',
    image2video: 'image2video',
    mixed2video: 'mixed2video',
    edit: 'videoEdit2video',
    videoedit2video: 'videoEdit2video',
    extend: 'longVideo',
    longvideo: 'longVideo',
  }
  return aliases[key] ?? raw
}

/** Same product-mode to gateway-mode mapping used by generation and the UI. */
export function gatewayModeForVideoNode(modeType: unknown, imageCount: number): VideoMode {
  const mode = canonicalVideoNodeMode(modeType)
  if (mode === 'videoEdit2video') return 'references'
  if (mode === 'mixed2video' || mode === 'image2video') return 'references'
  if (mode === 'longVideo') return 'extend'
  if (!imageCount) return 'text'
  if (mode === 'singleImage2video') return 'first_frame'
  if (mode === 'frames2video') return imageCount >= 2 ? 'first_last_frame' : 'first_frame'
  if (mode === 'text2video') return 'text'
  return 'references'
}

/** Pick a legal product mode after a model switch. */
export function fitVideoNodeMode(
  model: Pick<VideoModel, 'modes'> | null | undefined,
  wanted: unknown,
  imageCount?: number,
): string | undefined {
  const mode = canonicalVideoNodeMode(wanted)
  if (!mode || !model || !Array.isArray(model.modes) || !model.modes.length) return mode
  // These two carry a different user intent and must fail explicitly instead
  // of silently becoming an ordinary reference generation.
  if (mode === 'longVideo' || mode === 'videoEdit2video') return mode

  const count = Number.isFinite(imageCount) ? Math.max(0, Number(imageCount)) : undefined
  const gateway = (candidate: string): VideoMode => {
    if (candidate === 'frames2video' && count === undefined) return 'first_last_frame'
    return gatewayModeForVideoNode(candidate, count ?? 0)
  }
  if (model.modes.includes(gateway(mode))) return mode

  const candidates = count !== undefined && count >= 2
    ? ['frames2video', 'singleImage2video', 'mixed2video', 'image2video', 'text2video']
    : count === 1
      ? ['singleImage2video', 'mixed2video', 'image2video', 'text2video']
      : ['text2video', 'mixed2video', 'singleImage2video', 'frames2video', 'image2video']
  return candidates.find(candidate => model.modes.includes(gateway(candidate))) ?? mode
}
