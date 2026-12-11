/**
 * /setup 路由处理（阶段 O1）
 *
 * 功能：
 * 1. GET /setup - 首次安装引导页面
 * 2. POST /setup/single - 创建单用户账号
 * 3. POST /setup/multi - 配置多用户 OIDC
 *
 * 规则：
 * - 已初始化的实例访问 /setup 重定向到首页
 * - 未初始化的实例访问其他页面重定向到 /setup
 */

import type { IncomingMessage, ServerResponse } from 'node:http'
import { isInitialized, loadInstanceConfig, saveInstanceConfig, type RunMode } from './state.ts'
import { createOwnerAccount, MIN_PASSWORD_LENGTH, PASSWORD_PATTERN, PASSWORD_RULE } from './single.ts'
import { validateOidcConfig, type OidcConfig } from './multi.ts'
import { injectI18n } from '../i18n/inject.ts'
import { resolveRequestLocale } from '../i18n/request.ts'
import { SETUP_JS } from '../web/setup.ts'
import { configEncryptionStatus, initializeConfigEncryption, type EncryptionInput } from '../config-encryption.ts'

/** 先登录，再落到真实的管理界面；不把 API 路径当页面，也不绕过鉴权。 */
export const SETUP_LOGIN_REDIRECT = '/oauth/login?returnTo=' + encodeURIComponent('/canvas?admin=1&tab=keys&firstSetup=1')

interface Ctx {
  req: IncomingMessage
  res: ServerResponse
  url: URL
  path: string
  method: string
  readJson: <T>(req: IncomingMessage, maxBytes?: number) => Promise<T>
  json: (res: ServerResponse, data: unknown, status?: number) => void
}

/**
 * 判断是否需要进入首次引导。
 */
export function requireSetup(): boolean {
  return !isInitialized()
}

/**
 * 处理 /setup 相关路由。
 *
 * @returns {boolean} true 表示已处理，false 表示继续其他路由
 */
export async function handleSetup(c: Ctx): Promise<boolean> {
  // 已初始化的实例访问 /setup，重定向到首页
  if (isInitialized() && c.path === '/setup') {
    c.res.writeHead(302, { location: '/', 'cache-control': 'no-store' })
    c.res.end()
    return true
  }
  if (isInitialized() && c.path.startsWith('/setup/')) {
    c.json(c.res, { error: '实例已初始化' }, 409)
    return true
  }
  if (c.method === 'POST' && c.path.startsWith('/setup/') && !String(c.req.headers['content-type'] ?? '').toLowerCase().startsWith('application/json')) {
    c.json(c.res, { error: '只接受 JSON' }, 415)
    return true
  }

  // GET /setup - 首次安装引导页面
  if (c.path === '/setup' && c.method === 'GET') {
    serveSetupPage(c.req, c.res)
    return true
  }

  // POST /setup/single - 创建单用户账号
  if (c.path === '/setup/single' && c.method === 'POST') {
    await handleSetupSingle(c)
    return true
  }

  // POST /setup/multi - 配置多用户 OIDC
  if (c.path === '/setup/multi' && c.method === 'POST') {
    await handleSetupMulti(c)
    return true
  }

  return false
}

// ================================================================
// GET /setup - 首次安装引导页面
// ================================================================

function serveSetupPage(req: IncomingMessage, res: ServerResponse): void {
  const locale = resolveRequestLocale(req)
  const encryptionState = configEncryptionStatus()
  const encryptionManaged = ['env-file', 'env'].includes(encryptionState.managedBy)
  res.writeHead(200, {
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'no-store',
    'x-frame-options': 'DENY',
    'content-security-policy': "frame-ancestors 'none'",
    'referrer-policy': 'no-referrer',
    'content-language': locale,
    'vary': 'accept-language, cookie'
  })

  const html = ('<!doctype html><html lang="zh-CN"><head>' + `
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title data-i18n="setup:title">首次安装 - PopxTV</title>
<style>
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body {
    min-height: 100vh;
    display: flex;
    align-items: center;
    justify-content: center;
    background: #0f1115;
    color: #e6e6e6;
    font: 14px/1.7 system-ui, -apple-system, 'PingFang SC', 'Microsoft YaHei', sans-serif;
  }
  .container {
    width: min(92vw, 480px);
    padding: 40px;
    border: 1px solid #2a2d33;
    border-radius: 16px;
    background: #16181d;
  }
  h1 { font-size: 24px; margin-bottom: 12px; }
  .subtitle { color: #9aa0a6; margin-bottom: 32px; line-height: 1.6; }
  .notice {
    padding: 16px;
    margin-bottom: 32px;
    border-left: 3px solid #7aa2f7;
    background: #1a1d24;
    border-radius: 4px;
  }
  .notice strong { color: #7aa2f7; }
  .mode-selector {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 16px;
    margin-bottom: 32px;
  }
  .mode-card {
    padding: 20px;
    border: 2px solid #2a2d33;
    border-radius: 12px;
    cursor: pointer;
    transition: all 0.2s;
    text-align: left;
    background: transparent;
    color: inherit;
    font: inherit;
  }
  .mode-card:hover { border-color: #7aa2f7; background: #1a1d24; }
  .mode-card.selected { border-color: #7aa2f7; background: #1e2330; }
  .mode-card h3 { font-size: 16px; margin-bottom: 8px; }
  .mode-card p { color: #9aa0a6; font-size: 13px; }
  .form-group { margin-bottom: 20px; }
  .form-group label {
    display: block;
    margin-bottom: 8px;
    font-size: 13px;
    color: #c0c5ce;
  }
  .form-group input {
    width: 100%;
    height: 44px;
    padding: 0 16px;
    border: 1px solid #2a2d33;
    border-radius: 8px;
    background: #0f1115;
    color: inherit;
    font: inherit;
  }
  .form-group input:focus {
    outline: none;
    border-color: #7aa2f7;
  }
  .hint { color: #9aa0a6; font-size: 12px; margin-top: 6px; }
  .error { color: #f28b82; margin-top: 12px; }
  .btn {
    width: 100%;
    height: 44px;
    border: 0;
    border-radius: 8px;
    background: #7aa2f7;
    color: #000;
    font: inherit;
    font-weight: 600;
    cursor: pointer;
    transition: background 0.2s;
  }
  .btn:hover { background: #8fb4f9; }
  .btn:disabled {
    background: #3a3d44;
    color: #6a6d74;
    cursor: not-allowed;
  }
  #singleForm, #multiForm { display: none; }
  :focus-visible { outline: 2px solid #7aa2f7; outline-offset: 3px; }
  @media (max-width: 520px) { .container { padding: 24px; margin: 20px 0; } .mode-selector { gap: 10px; } .mode-card { padding: 14px; } }
</style></head><body>

<div class="container">
  <label for="setupLanguage">Language / 语言</label><select id="setupLanguage" style="margin-bottom:16px"><option value="zh-CN">简体中文</option><option value="en">English</option></select><p id="setupLanguageError" role="alert"></p>
  <h1 data-i18n="setup:welcome">欢迎使用 PopxTV</h1>
  <p class="subtitle" data-i18n="setup:steps">创建登录方式 → 登录 → 连接 AI 渠道 → 开始创作</p>

  <div class="notice">
    <strong data-i18n="setup:noticeTitle">说明：</strong>
    <span data-i18n="setup:notice">完成安装后，登录即可进入 AI 渠道配置。PopxTV 填源站 skey；自定义填自己的 Key 和 BaseURL。两类渠道可以分别配置，也可以先浏览界面。</span>
  </div>

  <div class="mode-selector">
    <button type="button" class="mode-card" data-mode="single" aria-pressed="false">
      <h3 data-i18n="setup:single">🧑 单用户部署</h3>
      <p data-i18n="setup:singleHint">适合个人或工作室使用，设置一个所有者账号密码即可</p>
    </button>
    <button type="button" class="mode-card" data-mode="multi" aria-pressed="false">
      <h3 data-i18n="setup:multi">👥 多用户部署</h3>
      <p data-i18n="setup:multiHint">支持多人协作，通过 PopX OIDC 登录</p>
    </button>
  </div>

  <!-- 单用户表单 -->
  <div class="form-group" style="margin-top:20px">
    <label for="setupEncryptionMode" data-i18n="setup:encryption">配置文件加密</label>
    <select id="setupEncryptionMode" style="width:100%;padding:10px;background:#1a1d24;color:inherit;border:1px solid #2b2f3a;border-radius:8px">
      <option value="auto" data-i18n="setup:${encryptionManaged ? 'encryptionManaged' : 'encryptionAuto'}">${encryptionManaged ? '使用服务器已配置的加密密钥' : '自动生成 RSA 密钥对（推荐，3072 位）'}</option>
      <option value="import"${encryptionState.managedBy === 'env-file' ? ' disabled' : ''} data-i18n="setup:encryptionImport">导入已有 RSA 私钥 PEM</option>
    </select>
    <div id="setupEncryptionImport" hidden>
      <label for="setupEncryptionFile" data-i18n="setup:privateKey">RSA 私钥文件</label>
      <input id="setupEncryptionFile" type="file" accept=".pem,.key" autocomplete="off">
    </div>
    <div class="hint" data-i18n="setup:encryptionHint">skey、自定义 Key 和 OIDC secret 均加密存盘。导入需未加口令的 RSA 私钥 PEM（至少 2048 位）；只有公钥或证书无法解密。私钥仅留后端，请单独安全备份；丢失后需恢复原私钥。运维也可用 POPX_CONFIG_RSA_PRIVATE_KEY_FILE 指定挂载文件。</div>
  </div>

  <form id="singleForm">
    <div class="form-group">
      <label for="setupUsername" data-i18n="setup:username">所有者用户名</label>
      <input id="setupUsername" type="text" name="username" required minlength="3" maxlength="32" pattern="[a-zA-Z_][a-zA-Z0-9_]*" autocomplete="username">
      <div class="hint" data-i18n="setup:usernameHint">3-32 位，只能包含字母、数字、下划线</div>
    </div>
    <div class="form-group">
      <label for="setupPassword" data-i18n="auth:password">密码</label>
      <input id="setupPassword" type="password" name="password" required minlength="${MIN_PASSWORD_LENGTH}" pattern="${PASSWORD_PATTERN}" title="${PASSWORD_RULE}" data-i18n-title="setup:passwordRule" autocomplete="new-password">
      <div class="hint" data-i18n="setup:passwordRule">${PASSWORD_RULE}</div>
    </div>
    <div class="form-group">
      <label for="setupPasswordConfirm" data-i18n="setup:confirmPassword">确认密码</label>
      <input id="setupPasswordConfirm" type="password" name="passwordConfirm" required minlength="${MIN_PASSWORD_LENGTH}" pattern="${PASSWORD_PATTERN}" title="${PASSWORD_RULE}" data-i18n-title="setup:passwordRule" autocomplete="new-password">
    </div>
    <div class="error" id="singleError" role="alert"></div>
    <button type="submit" class="btn" data-i18n="setup:create">创建账号并继续</button>
  </form>

  <!-- 多用户表单 -->
  <form id="multiForm">
    <div class="form-group">
      <label for="setupIssuer">OIDC Issuer</label>
      <input id="setupIssuer" type="url" name="issuer" required placeholder="https://webdev.popx.com/open-oidc" autocomplete="off">
    </div>
    <div class="form-group">
      <label for="setupClientId">Client ID</label>
      <input id="setupClientId" type="text" name="clientId" required autocomplete="off">
    </div>
    <div class="form-group">
      <label for="setupClientSecret">Client Secret</label>
      <input id="setupClientSecret" type="password" name="clientSecret" required minlength="16" autocomplete="off">
      <div class="hint" data-i18n="setup:secretHint">至少 16 位</div>
    </div>
    <div class="form-group">
      <label for="setupRedirectUri">Redirect URI</label>
      <input id="setupRedirectUri" type="url" name="redirectUri" required placeholder="https://your-domain.com/oauth/callback" autocomplete="off">
      <div class="hint" data-i18n="setup:redirectHint">回调地址必须是 /oauth/callback</div>
    </div>
    <div class="form-group">
      <label for="setupScope">Scope</label>
      <input id="setupScope" type="text" name="scope" value="openid profile" required autocomplete="off">
      <div class="hint" data-i18n="setup:scopeHint">至少包含 openid</div>
    </div>
    <div class="error" id="multiError" role="alert"></div>
    <button type="submit" class="btn" data-i18n="setup:save">保存登录配置并继续</button>
  </form>
</div>

<script>` + SETUP_JS + '</script></body></html>')
  res.end(injectI18n(html, locale))
}

// ================================================================
// POST /setup/single - 创建单用户账号
// ================================================================

async function handleSetupSingle(c: Ctx): Promise<void> {
  if (isInitialized()) {
    return c.json(c.res, { error: '实例已初始化' }, 409)
  }

  const body = await c.readJson<{ username?: unknown; password?: unknown; encryption?: EncryptionInput }>(c.req, 49_152)
    .catch(() => null)

  if (!body || typeof body.username !== 'string' || typeof body.password !== 'string') {
    return c.json(c.res, { error: '请求格式不对' }, 400)
  }

  try {
    initializeConfigEncryption(body.encryption)
    // 创建所有者账号
    await createOwnerAccount(body.username, body.password)

    // 保存安装配置
    saveInstanceConfig({
      initialized: true,
      mode: 'single',
      ownerUsername: body.username,
      createdAt: Date.now()
    })

    console.log(`[setup] 单用户部署初始化完成，所有者：${body.username}`)

    return c.json(c.res, { ok: true, mode: 'single', redirect: SETUP_LOGIN_REDIRECT })
  } catch (err: any) {
    console.error('[setup] 单用户初始化失败')
    return c.json(c.res, { error: err.message || '创建账号失败' }, 422)
  }
}

// ================================================================
// POST /setup/multi - 配置多用户 OIDC
// ================================================================

async function handleSetupMulti(c: Ctx): Promise<void> {
  if (isInitialized()) {
    return c.json(c.res, { error: '实例已初始化' }, 409)
  }

  const body = await c.readJson<Partial<OidcConfig> & { encryption?: EncryptionInput }>(c.req, 49_152)
    .catch(() => null)

  if (!body) {
    return c.json(c.res, { error: '请求格式不对' }, 400)
  }

  try {
    // 验证 OIDC 配置
    const oidcConfig = validateOidcConfig(body)
    initializeConfigEncryption(body.encryption)

    // 保存安装配置
    saveInstanceConfig({
      initialized: true,
      mode: 'multi',
      oidc: oidcConfig,
      createdAt: Date.now()
    })

    console.log('[setup] 多用户部署初始化完成')

    return c.json(c.res, { ok: true, mode: 'multi', redirect: SETUP_LOGIN_REDIRECT })
  } catch (err: any) {
    console.error('[setup] 多用户初始化失败')
    return c.json(c.res, { error: err.message || '配置 OIDC 失败' }, 422)
  }
}
