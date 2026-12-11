/**
 * 多用户 OIDC 配置（阶段 O1）
 *
 * 功能：
 * 1. 验证 OIDC 参数
 * 2. 保存到 instance.json
 * 3. OIDC 登录流程复用现有 src/auth/oidc.ts
 */

export interface OidcConfig {
  issuer: string
  clientId: string
  clientSecret: string
  redirectUri: string
  scope: string
}

/**
 * 验证 OIDC 配置。
 *
 * @throws {Error} 配置不合法
 */
export function validateOidcConfig(config: Partial<OidcConfig>): OidcConfig {
  const errors: string[] = []

  // issuer 必须是 HTTPS URL
  if (!config.issuer) {
    errors.push('OIDC issuer 不能为空')
  } else if (!isValidHttpsUrl(config.issuer)) {
    errors.push('OIDC issuer 必须是 HTTPS URL')
  }

  // clientId 非空
  if (!config.clientId?.trim()) {
    errors.push('OIDC clientId 不能为空')
  }

  // clientSecret 非空且足够长
  if (!config.clientSecret?.trim()) {
    errors.push('OIDC clientSecret 不能为空')
  } else if (config.clientSecret.length < 16) {
    errors.push('OIDC clientSecret 至少 16 位')
  }

  // redirectUri 必须是完整 URL，且 path 为 /oauth/callback
  if (!config.redirectUri) {
    errors.push('OIDC redirectUri 不能为空')
  } else {
    try {
      const url = new URL(config.redirectUri)
      if (url.pathname !== '/oauth/callback') {
        errors.push('OIDC redirectUri 的路径必须是 /oauth/callback')
      }
    } catch {
      errors.push('OIDC redirectUri 不是有效的 URL')
    }
  }

  // scope 至少包含 openid
  if (!config.scope?.trim()) {
    errors.push('OIDC scope 不能为空')
  } else if (!config.scope.includes('openid')) {
    errors.push('OIDC scope 必须包含 openid')
  }

  if (errors.length > 0) {
    throw new Error(errors.join('; '))
  }

  return {
    issuer: config.issuer!.trim(),
    clientId: config.clientId!.trim(),
    clientSecret: config.clientSecret!.trim(),
    redirectUri: config.redirectUri!.trim(),
    scope: config.scope!.trim()
  }
}

/**
 * 验证是否是有效的 HTTPS URL。
 */
function isValidHttpsUrl(urlString: string): boolean {
  try {
    const url = new URL(urlString)
    return url.protocol === 'https:'
  } catch {
    return false
  }
}
