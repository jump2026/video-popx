/** Public OIDC errors: localize the UI, preserve the escaped provider error code. */
import { createServerT } from '../i18n/server.ts'
import { DEFAULT_LOCALE, type SupportedLocale } from '../i18n/locale.ts'

const esc = (text: string) => text.replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!))

export function authErrorPage(reason: 'provider' | 'expired', detail = '', locale: SupportedLocale = DEFAULT_LOCALE): string {
  const t = createServerT(locale)
  const message = reason === 'provider' ? t('auth:providerError', { reason: detail }) : t('auth:expiredSession')
  return '<!doctype html><html lang="' + locale + '"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
    + '<meta name="referrer" content="no-referrer"><title>' + esc(t('auth:loginFailed')) + '</title></head>'
    + '<body style="background:#0f1115;color:#e6e6e6;font:15px/1.6 system-ui;display:grid;place-items:center;min-height:100vh;margin:0;padding:16px;box-sizing:border-box">'
    + '<main style="text-align:center;max-width:100%;overflow-wrap:anywhere"><h1 style="font-size:20px">' + esc(t('auth:loginFailed')) + '</h1><p>' + esc(message) + '</p>'
    + '<a href="/oauth/login" style="color:#7aa2f7">' + esc(t('auth:retryLogin')) + '</a></main></body></html>'
}
