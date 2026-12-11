/**
 * HTTP request locale resolution and cookie handling
 */

import type { IncomingMessage, ServerResponse } from 'node:http'
import { resolveLocale, type SupportedLocale } from './locale.ts'
import { userPrefs } from '../domain/user-prefs.ts'

const LOCALE_COOKIE_NAME = 'popxtv-locale'
const LOCALE_COOKIE_MAX_AGE = 365 * 24 * 60 * 60 // 1 year in seconds

/**
 * Parse cookies from request header
 */
function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  if (!cookieHeader) return {}

  return Object.fromEntries(
    cookieHeader.split(';').map(cookie => {
      const [key, ...values] = cookie.trim().split('=')
      return [key, values.join('=')]
    })
  )
}

/**
 * Get locale from cookie
 */
function getLocaleCookie(req: IncomingMessage): string | null {
  const cookies = parseCookies(req.headers.cookie)
  return cookies[LOCALE_COOKIE_NAME] || null
}

/**
 * Set locale cookie
 */
export function setLocaleCookie(res: ServerResponse, locale: SupportedLocale): void {
  const cookie = `${LOCALE_COOKIE_NAME}=${locale}; Path=/; Max-Age=${LOCALE_COOKIE_MAX_AGE}; SameSite=Lax`
  const existing = res.getHeader('Set-Cookie')

  if (existing) {
    const cookies = Array.isArray(existing) ? existing.map(String) : [String(existing)]
    res.setHeader('Set-Cookie', [...cookies, cookie])
  } else {
    res.setHeader('Set-Cookie', cookie)
  }
}

/**
 * Resolve locale for incoming request
 * Priority: user account preference > cookie > Accept-Language > default
 */
export function resolveRequestLocale(req: IncomingMessage, userSub?: string | null): SupportedLocale {
  let userPreference: string | null = null

  // Get user account preference if logged in
  if (userSub) {
    const prefs = userPrefs.get(userSub)
    userPreference = prefs.locale || null
  }

  return resolveLocale({
    userPreference,
    cookiePreference: getLocaleCookie(req),
    acceptLanguage: req.headers['accept-language'] || null,
  })
}
