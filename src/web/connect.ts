/**
 * 「连接你的 AI」的同意页（2026-10-11）。
 *
 * 授权方式是用户定的，不跳回 127.0.0.1：AI 发起 → 给用户一个链接 → 用户在自己浏览器（已登录 PopxTV）打开这一页、
 * 看清是哪个 AI、要哪些权限 → 点允许 → 这一页显示一个码 → 用户把码贴回给 AI。云端、本机一套。
 * 不做「登录了就自动弹出」：那样谁知道你的账号都能往你页面上推请求，等你误点。
 *
 * 这一页不是全站那种 String.raw 模板串：只有一个表单和一个复制按钮，用普通函数 + 转义拼，避开模板串里反引号 / ${ 的坑。
 * 页面：标题、账号、权限清单、拒绝 / 允许。
 */
import { MCP_SCOPES, type McpScope } from '../mcp/scopes.ts'
import { createServerT, ALL_RESOURCES } from '../i18n/server.ts'
import { DEFAULT_LOCALE, type SupportedLocale } from '../i18n/locale.ts'
import { PALETTE_CSS } from './theme.ts'

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!))

const CSS = [
  // 颜色全用站里的令牌（theme.ts 的 PALETTE_CSS，跟「接入我的 AI」页同一套），不另起色值（UI-STANDARD §11.5）
  ':root{--bg:var(--c141414);--card:var(--c171717);--line:var(--c363636);--text:var(--cf7f7f7);--dim:var(--c919191);--accent:var(--c09caf5);--warn:var(--cff8a7a);color-scheme:dark}',
  '*{box-sizing:border-box}body{margin:0;min-height:100vh;background:var(--bg);color:var(--text);font:14px/1.6 -apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;display:flex;align-items:center;justify-content:center;padding:24px 16px}',
  '.box{width:100%;max-width:420px}.h{font-size:20px;font-weight:600;text-align:center;margin:0 0 4px}.sub{color:var(--dim);text-align:center;margin:0 0 20px;font-size:13px}',
  '.card{background:var(--card);border:1px solid var(--line);border-radius:12px;overflow:hidden;margin-bottom:16px}.card .t{padding:10px 14px;border-bottom:1px solid var(--line);color:var(--dim);font-size:13px}',
  '.row{padding:10px 14px;border-bottom:1px solid var(--line)}.row:last-child{border-bottom:0}.row b{display:block;font-weight:500}.row span{color:var(--dim);font-size:12px}',
  '.meta{padding:10px 14px;color:var(--dim);font-size:12px;font-family:ui-monospace,Menlo,monospace;word-break:break-all}',
  '.btns{display:flex;gap:10px}.btns button{flex:1;height:40px;border-radius:10px;font-size:14px;font-weight:600;cursor:pointer;border:1px solid var(--line);background:transparent;color:var(--text)}',
  '.btns button.ok{background:var(--accent);border-color:var(--accent);color:#000}',
  '.warn{color:var(--warn);font-size:12px;margin:12px 0 0;text-align:center}.code{font:600 30px/1.2 ui-monospace,Menlo,monospace;letter-spacing:4px;text-align:center;padding:18px 0}',
  '.copy{display:block;margin:0 auto 6px;height:36px;padding:0 18px;border-radius:10px;border:1px solid var(--line);background:transparent;color:var(--text);cursor:pointer}',
].join('')

function shell(title: string, body: string, locale: SupportedLocale): string {
  return '<!doctype html><html lang="' + locale + '"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
    + '<meta name="referrer" content="no-referrer"><title>' + esc(title) + '</title><style>' + PALETTE_CSS + CSS + '</style></head><body><div class="box">' + body + '</div></body></html>'
}

const when = (time: number, locale: SupportedLocale) => new Date(time).toLocaleString(locale, { hour12: false, timeZone: 'Asia/Shanghai' })
const scopeKeys: Record<McpScope, string> = {
  'popxtv:account:read': 'accountRead', 'popxtv:project:read': 'projectRead',
  'popxtv:project:write': 'projectWrite', 'popxtv:media:write': 'mediaWrite',
  'popxtv:task:write': 'taskWrite', 'popxtv:export:write': 'exportWrite',
}
export function connectConsentPage(o: { id: string; csrf: string; account: string; client: string; scopes: string[]; createdAt: number; startIp: string | null }, locale: SupportedLocale = DEFAULT_LOCALE): string {
  const t = createServerT(locale)
  const scopes = o.scopes.filter((s): s is McpScope => (MCP_SCOPES as readonly string[]).includes(s))
  return shell(t('connect:title'), ''
    + '<p class="h">' + esc(t('connect:heading')) + '</p><p class="sub">' + esc(t('connect:account', {account:o.account})) + '</p>'
    + '<div class="card"><div class="t">' + esc(t('connect:client', {client:o.client})) + '</div>'
    + scopes.map(s => '<div class="row"><b>' + esc(t('connect:' + scopeKeys[s] + 'Title')) + '</b><span>' + esc(t('connect:' + scopeKeys[s] + 'Detail')) + '</span></div>').join('')
    + '<div class="meta">' + esc(t('connect:started')) + esc(when(o.createdAt,locale)) + (o.startIp ? ' · ' + esc(o.startIp) : '') + '<br>' + esc(scopes.join(' ')) + '</div></div>'
    + '<form method="post" action="/connect/' + encodeURIComponent(o.id) + '/decision" class="btns">'
    + '<input type="hidden" name="csrf" value="' + esc(o.csrf) + '">'
    + '<button name="decision" value="deny">' + esc(t('connect:deny')) + '</button><button name="decision" value="allow" class="ok">' + esc(t('connect:allow')) + '</button></form>'
    + '<p class="warn">' + esc(t('connect:warning')) + '</p>',locale)
}

export function connectCodePage(code: string, locale: SupportedLocale = DEFAULT_LOCALE): string {
  const t = createServerT(locale)
  return shell(t('connect:codeTitle'), ''
    + '<p class="h">' + esc(t('connect:codeTitle')) + '</p><p class="sub">' + esc(t('connect:codeExpiry')) + '</p>'
    + '<div class="card"><div class="code" id="c">' + esc(code) + '</div>'
    + '<button class="copy" data-copied="' + esc(t('workbench:copySuccess')) + '" onclick="navigator.clipboard.writeText(document.getElementById(\'c\').textContent);this.textContent=this.dataset.copied">' + esc(t('workbench:copy')) + '</button></div>'
    + '<p class="warn">' + esc(t('connect:codeWarning')) + '</p>',locale)
}

export function connectMessagePage(title: string, text: string, locale: SupportedLocale = DEFAULT_LOCALE): string {
  const t = createServerT(locale)
  const translate = (value: string) => {
    const entry = Object.entries(ALL_RESOURCES['zh-CN'].connect).find(([, source]) => source === value)
    return entry ? t('connect:' + entry[0]) : value
  }
  return shell(translate(title), '<p class="h">' + esc(translate(title)) + '</p><p class="sub">' + esc(translate(text)) + '</p>',locale)
}
