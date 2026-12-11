/**
 * 单用户模式的账号和认证
 *
 * 首次访问进入 /setup 创建所有者账号和密码，后续访问通过密码登录
 *
 * 功能：
 * 1. GET /login - 登录页（静态页由 server.ts 发，这里只把已登录的人送回去）
 * 2. POST /login - 校验用户名和密码，建会话
 * 3. /oauth/login - 转到 /login（老链接、前端收到 401 的跳转都走这条）
 * 退出走 server.ts 的 /oauth/logout。
 *
 * 安全措施：
 * - 限频：每 IP 每分钟最多 10 次尝试
 * - 错误信息不泄漏用户是否存在
 * - HttpOnly + SameSite=Lax Cookie
 * - HTTPS 下增加 Secure 标志
 */

import type { IncomingMessage, ServerResponse } from 'node:http'
import { config } from '../config.ts'
import { sessions, users } from '../db/index.ts'
import { verifyPassword, getOwner, LOCAL_OWNER_SUB } from '../setup/single.ts'

const PAGE_PATHS = new Set(['/', '/project', '/canvas', '/skill/create', '/account', '/shop', '/oauth/login'])
const isPage = (path: string) => PAGE_PATHS.has(path) || path.startsWith('/detail/')

interface Ctx {
  req: IncomingMessage
  res: ServerResponse
  url: URL
  path: string
  method: string
  hasUser: boolean
  setSession: (sid: string) => string
  clientIp: string
  limited: (key: string, max: number) => boolean
  readForm: (req: IncomingMessage) => Promise<URLSearchParams>
  readJson: <T>(req: IncomingMessage, maxBytes?: number) => Promise<T>
}

/**
 * 安全的重定向目标检查。
 */
function safeReturn(raw: string | null | undefined, fallback: string): string {
  const r = raw ?? ''
  return r.startsWith('/') && !r.startsWith('//') && !r.startsWith('/\\') ? r : fallback
}

const esc = (s: string) => s.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`)

function shell(res: ServerResponse, status: number, title: string, inner: string) {
  res.writeHead(status, {
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'no-store',
    'x-frame-options': 'DENY',
    'content-security-policy': "frame-ancestors 'none'",
    'referrer-policy': 'no-referrer',
  })
  res.end(`<!doctype html>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title>
<body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#0f1115;color:#e6e6e6;font:14px/1.7 system-ui,-apple-system,'PingFang SC','Microsoft YaHei',sans-serif">
<div style="width:min(92vw,360px);padding:32px;border:1px solid #2a2d33;border-radius:12px;background:#16181d">${inner}</div>
</body>`)
}

/**
 * 单机版登录页面。
 */
function loginPage(res: ServerResponse, returnTo: string, error = '', status = 200) {
  shell(res, status, '登录 - PopxTV', `
<h1 style="font-size:20px;margin:0 0 8px">PopxTV</h1>
<p style="color:#9aa0a6;margin:0 0 24px;font-size:13px">所有者登录</p>
<form method="post" action="/oauth/login">
  <input type="hidden" name="returnTo" value="${esc(returnTo)}">
  <div style="margin-bottom:16px">
    <label style="display:block;margin-bottom:6px;font-size:13px;color:#c0c5ce">用户名</label>
    <input type="text" name="username" required autofocus autocomplete="username"
      style="box-sizing:border-box;width:100%;height:40px;padding:0 12px;border:1px solid #2a2d33;border-radius:8px;background:#0f1115;color:inherit;font:inherit">
  </div>
  <div style="margin-bottom:${error ? '8px' : '24px'}">
    <label style="display:block;margin-bottom:6px;font-size:13px;color:#c0c5ce">密码</label>
    <input type="password" name="password" required autocomplete="current-password"
      style="box-sizing:border-box;width:100%;height:40px;padding:0 12px;border:1px solid #2a2d33;border-radius:8px;background:#0f1115;color:inherit;font:inherit">
  </div>
  ${error ? `<p style="color:#f28b82;margin:0 0 16px;font-size:13px">${esc(error)}</p>` : ''}
  <button type="submit" style="width:100%;height:44px;border:0;border-radius:8px;background:#7aa2f7;color:#000;font:inherit;font-weight:600;cursor:pointer">登录</button>
</form>
`)
}

/**
 * 单机版登录流程（阶段 O1）。
 *
 * @returns {boolean} true 表示已处理，false 表示继续其他路由
 */
export async function standaloneLogin(c: Ctx): Promise<boolean> {
  // 只处理单机版（mode.ts 已把旧名称 'standalone' 归成 'single'）
  if (config.mode !== 'single') {
    return false
  }

  // GET /login - 显示登录页面（静态 HTML）
  if (c.path === '/login' && c.method === 'GET') {
    // 已登录用户访问登录页，重定向回去
    if (c.hasUser) {
      const returnTo = safeReturn(c.url.searchParams.get('returnTo'), '/')
      c.res.writeHead(302, { location: returnTo, 'cache-control': 'no-store' })
      c.res.end()
      return true
    }

    // 返回登录页面 HTML（由 server.ts 处理静态文件）
    return false // 交给静态文件处理器
  }

  // POST /login - 验证密码并创建会话（支持 JSON 和表单）
  if (c.path === '/login' && c.method === 'POST') {
    // 限频：每 IP 每分钟最多 10 次
    if (c.limited('login:' + c.clientIp, 10)) {
      c.res.writeHead(429, { 'content-type': 'application/json', 'cache-control': 'no-store' })
      c.res.end(JSON.stringify({ error: '尝试太频繁，一分钟后再试' }))
      return true
    }

    // 读取请求体（支持 JSON 和表单）
    let username = ''
    let password = ''
    let returnTo = '/'

    const contentType = c.req.headers['content-type'] || ''

    if (contentType.includes('application/json')) {
      type Body = { username?: unknown; password?: unknown; returnTo?: unknown }
      const body = await c.readJson<Body>(c.req, 4096).catch((): Body => ({}))
      username = typeof body.username === 'string' ? body.username.trim() : ''
      password = typeof body.password === 'string' ? body.password : ''
      returnTo = safeReturn(typeof body.returnTo === 'string' ? body.returnTo : null, '/')
    } else {
      const f = await c.readForm(c.req).catch(() => new URLSearchParams())
      username = f.get('username')?.trim() ?? ''
      password = f.get('password') ?? ''
      returnTo = safeReturn(f.get('returnTo'), '/')
    }

    // 不给用户名兜默认值：所有者用户名是初始化时自己填的，兜成 'owner' 只会让每次登录都对不上
    if (!username || !password) {
      c.res.writeHead(400, { 'content-type': 'application/json', 'cache-control': 'no-store' })
      c.res.end(JSON.stringify({ error: '用户名和密码不能为空' }))
      return true
    }

    // 验证密码
    const user = await verifyPassword(username, password)

    if (!user) {
      // 故意不区分"用户不存在"和"密码错误"
      c.res.writeHead(401, { 'content-type': 'application/json', 'cache-control': 'no-store' })
      c.res.end(JSON.stringify({ error: '用户名或密码错误' }))
      return true
    }

    // 创建会话
    const sid = sessions.create(user.sub)

    if (contentType.includes('application/json')) {
      c.res.writeHead(200, {
        'content-type': 'application/json',
        'set-cookie': c.setSession(sid),
        'cache-control': 'no-store'
      })
      c.res.end(JSON.stringify({ ok: true, redirect: returnTo }))
    } else {
      c.res.writeHead(302, {
        location: returnTo,
        'set-cookie': c.setSession(sid),
        'cache-control': 'no-store'
      })
      c.res.end()
    }

    console.log(`[auth] 单机版登录成功：${user.username}`)
    return true
  }

  // 旧路由兼容：/oauth/login -> /login
  if (c.path === '/oauth/login') {
    const target = c.method === 'GET'
      ? `/login?${c.url.searchParams.toString()}`
      : '/login'
    c.res.writeHead(302, { location: target, 'cache-control': 'no-store' })
    c.res.end()
    return true
  }

  // 未登录用户访问页面，重定向到登录页
  if (!c.hasUser && c.method === 'GET' && isPage(c.path)) {
    const returnTo = c.url.pathname + c.url.search
    c.res.writeHead(302, { location: `/login?returnTo=${encodeURIComponent(returnTo)}`, 'cache-control': 'no-store' })
    c.res.end()
    return true
  }

  return false
}

/**
 * 获取所有者用户（向后兼容接口）。
 */
export function owner() {
  return getOwner()
}

/**
 * 所有者 sub（向后兼容常量）。
 */
export { LOCAL_OWNER_SUB }
