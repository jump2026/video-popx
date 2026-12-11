import type { OfficialStyle, OfficialStyleContent } from './types.ts'

export const STYLE_CATEGORIES = ['人物', '场景', '分镜']
const text = (v: unknown, max: number) => typeof v === 'string' ? v.trim().slice(0, max) : ''
const kind = (v: unknown): OfficialStyleContent['promptKind'] =>
  v === 'original' || v === 'ocr' || v === 'curated' || v === 'inferred' ? v : 'none'

/** Normalize metadata without guessing authors, model versions, prompt provenance or popularity. */
export function styleContent(raw: unknown, coverPath = ''): OfficialStyleContent {
  const c = raw && typeof raw === 'object' ? raw as Record<string, any> : {}
  const s = c.source && typeof c.source === 'object' ? c.source : {}
  const images: OfficialStyleContent['images'] = []
  const ids = new Set<string>()
  for (const [i, image] of (Array.isArray(c.images) ? c.images : []).slice(0, 40).entries()) {
    if (!image || typeof image !== 'object') continue
    const path = text(image.path, 1000)
    if (!path) continue
    let id = text(image.id, 80).replace(/[^a-zA-Z0-9_-]/g, '') || `image-${i + 1}`
    if (ids.has(id)) id = `image-${i + 1}-${ids.size}`
    ids.add(id)
    images.push({ id, path, prompt: text(image.prompt, 12000), promptKind: kind(image.promptKind) })
  }
  if (!images.length && coverPath) images.push({ id: 'cover', path: coverPath, prompt: '', promptKind: 'none' })
  let url = ''
  try { const parsed = new URL(s.url); if (['http:', 'https:'].includes(parsed.protocol) && !parsed.username && !parsed.password) url = parsed.href } catch { /* no public source */ }
  return {
    images, model: text(c.model, 100), originalText: text(c.originalText, 24000), promptKind: kind(c.promptKind),
    source: { url, author: text(s.author, 100), platform: text(s.platform, 50),
      likes: typeof s.likes === 'number' && Number.isSafeInteger(s.likes) && s.likes >= 0 ? s.likes : null,
      collectedAt: typeof s.collectedAt === 'number' && Number.isFinite(s.collectedAt) && s.collectedAt > 0 ? s.collectedAt : null },
  }
}

export function styleHasPrompt(s: OfficialStyle): boolean {
  return Boolean(s.prompt || s.content.images.some((i) => i.prompt))
}

function promptPriority(s: OfficialStyle): number {
  if (!styleHasPrompt(s)) return 0
  const kinds = [s.content.promptKind, ...s.content.images.filter(i => i.prompt).map(i => i.promptKind)]
  return kinds.includes('original') ? 3 : kinds.includes('ocr') || kinds.includes('curated') ? 2 : 1
}

export function stylePage(all: OfficialStyle[], query: URLSearchParams) {
  const q = (query.get('q') || '').trim().toLowerCase().split(/\s+/).filter(Boolean)
  const category = query.get('category'), model = query.get('model')
  const rows = all.filter((s) => {
    const searchable = [s.name, s.category, s.description, s.prompt, s.content.model, s.content.originalText,
      ...s.content.images.map((i) => i.prompt), ...s.tags].join(' ').toLowerCase()
    return (!category || s.category === category) && (!model || s.content.model === model) &&
      (query.get('prompt') !== '1' || styleHasPrompt(s)) && q.every((word) => searchable.includes(word))
  })
  if (query.get('sort') === 'likes') rows.sort((a, b) => (b.content.source.likes ?? -1) - (a.content.source.likes ?? -1) || a.sort - b.sort)
  else if (query.get('sort') === 'prompt') rows.sort((a, b) => promptPriority(b) - promptPriority(a) || (b.content.source.likes ?? -1) - (a.content.source.likes ?? -1) || a.sort - b.sort)
  const offset = Math.max(0, Number(query.get('offset')) || 0)
  const limit = Math.min(60, Math.max(1, Number(query.get('limit')) || 36))
  return { items: rows.slice(offset, offset + limit).map((s) => ({
    id: s.id, name: s.name, category: s.category, coverPath: s.coverPath, tags: s.tags,
    model: s.content.model, imageCount: s.content.images.length, hasPrompt: styleHasPrompt(s), likes: s.content.source.likes,
  })), total: rows.length, offset, limit,
  categories: [...new Set([...STYLE_CATEGORIES, ...all.map((s) => s.category).filter(Boolean)])],
  models: [...new Set(all.map((s) => s.content.model).filter(Boolean))].sort() }
}
