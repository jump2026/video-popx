/**
 * Locale support list, tag matching, and priority resolution
 */

export const SUPPORTED_LOCALES = ['zh-CN', 'en'] as const
export type SupportedLocale = typeof SUPPORTED_LOCALES[number]

export const DEFAULT_LOCALE: SupportedLocale = 'zh-CN'

/**
 * Locale display names in their own language
 */
export const LOCALE_NAMES: Record<SupportedLocale, string> = {
  'zh-CN': '简体中文',
  'en': 'English',
}

/**
 * Normalize language tags to supported locales
 * Handles variants like en-US, en-GB -> en; zh-Hans, zh-CN -> zh-CN
 */
export function normalizeLocale(tag: string): SupportedLocale | null {
  const lower = tag.trim().toLowerCase()
  if (!/^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/.test(lower)) return null
  if (/^en(?:-|$)/.test(lower)) return 'en'
  if (/^zh-(?:cn|hans)(?:-|$)/.test(lower)) return 'zh-CN'

  // No match for traditional Chinese or other unsupported languages
  return null
}

/**
 * Parse Accept-Language header and return best matching locale
 * Format: "en-US,en;q=0.9,zh-CN;q=0.8"
 */
export function parseAcceptLanguage(header: string): SupportedLocale {
  if (!header) return DEFAULT_LOCALE

  const parsed = header
    .split(',')
    .map(lang => {
      const [tag, qPart] = lang.trim().split(';')
      const q = qPart ? parseFloat(qPart.split('=')[1]) : 1.0
      return { tag: tag.trim(), q }
    })
    .filter(({ q }) => Number.isFinite(q) && q > 0 && q <= 1)
    .sort((a, b) => b.q - a.q)

  for (const { tag } of parsed) {
    const normalized = normalizeLocale(tag)
    if (normalized) return normalized
  }

  return DEFAULT_LOCALE
}

/**
 * Resolve locale from various sources with priority:
 * 1. Explicit user preference (account setting)
 * 2. Explicit browser preference (cookie)
 * 3. Accept-Language header
 * 4. Instance default
 */
export function resolveLocale(opts: {
  userPreference?: string | null
  cookiePreference?: string | null
  acceptLanguage?: string | null
}): SupportedLocale {
  // Priority 1: User account preference
  if (opts.userPreference) {
    const normalized = normalizeLocale(opts.userPreference)
    if (normalized) return normalized
  }

  // Priority 2: Browser cookie preference
  if (opts.cookiePreference) {
    const normalized = normalizeLocale(opts.cookiePreference)
    if (normalized) return normalized
  }

  // Priority 3: Accept-Language header
  if (opts.acceptLanguage) {
    return parseAcceptLanguage(opts.acceptLanguage)
  }

  // Priority 4: Instance default
  return DEFAULT_LOCALE
}
