/**
 * 安装状态管理（阶段 O1）
 *
 * 管理实例的初始化状态和配置，保存到 DATA_DIR/instance.json。
 *
 * 结构：
 * {
 *   "initialized": true,
 *   "mode": "single" | "multi",
 *   "createdAt": 1790000000000,
 *
 *   // 单用户模式
 *   "ownerUsername": "admin",
 *
 *   // 多用户模式
 *   "oidc": {
 *     "issuer": "https://...",
 *     "clientId": "...",
 *     "clientSecret": "...",  // 磁盘始终加密；读取时解密
 *     "redirectUri": "...",
 *     "scope": "openid profile"
 *   }
 * }
 */

import { readFileSync, writeFileSync, existsSync, chmodSync, renameSync, mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { openConfigString, sealConfigString } from '../config-encryption.ts'

export type RunMode = 'single' | 'multi'

export interface InstanceConfig {
  initialized: boolean
  mode: RunMode
  createdAt: number

  // single 模式
  ownerUsername?: string

  // multi 模式
  oidc?: {
    issuer: string
    clientId: string
    clientSecret: string  // 可能是加密的
    redirectUri: string
    scope: string
  }
}

const configPath = () => {
  const dataDir = process.env.DATA_DIR ?? './data'
  return resolve(dataDir, 'instance.json')
}

/**
 * 读取实例配置。不存在时返回未初始化状态。
 */
export function loadInstanceConfig(): InstanceConfig {
  const path = configPath()
  if (!existsSync(path)) {
    return { initialized: false, mode: 'single', createdAt: 0 }
  }

  try {
    const content = readFileSync(path, 'utf8')
    const config = JSON.parse(content) as InstanceConfig
    if (typeof config.initialized !== 'boolean' || !['single', 'multi'].includes(config.mode)) throw new Error('安装配置格式错误')

    // 解密 OIDC secret（如果加密）
    if (config.oidc?.clientSecret?.startsWith('encrypted:')) {
      try { config.oidc.clientSecret = openConfigString(config.oidc.clientSecret, 'oidc.clientSecret') }
      catch { config.oidc.clientSecret = ''; console.error('[setup] OIDC 密钥无法解密，请恢复原 RSA 私钥或 POPX_SOURCE_CONFIG_KEY；安装状态保持锁定') }
    }

    return config
  } catch {
    console.error('[setup] 读取 instance.json 失败，无法加载安装配置')
    // 文件存在却损坏时不能重新开放安装入口，让陌生人接管实例。
    return { initialized: true, mode: 'multi', createdAt: 0 }
  }
}

/**
 * 保存实例配置。
 * - 始终加密 OIDC secret，密钥不可用时拒绝保存
 * - 设置文件权限 600
 */
export function saveInstanceConfig(config: InstanceConfig): void {
  const path = configPath()
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 })

  // 加密 OIDC secret
  const toSave = { ...config }
  if (toSave.oidc?.clientSecret) {
    const secret = toSave.oidc.clientSecret
    toSave.oidc = {
      ...toSave.oidc,
      clientSecret: sealConfigString(secret, 'oidc.clientSecret')
    }
  }

  // 写入临时文件再重命名（原子操作）
  const tmp = path + '.' + process.pid + '.tmp'
  writeFileSync(tmp, JSON.stringify(toSave, null, 2), { mode: 0o600 })

  // 显式 chmod（Windows 上可能无效，但不影响写入）
  try {
    chmodSync(tmp, 0o600)
  } catch {
    // Windows 上 chmod 只认只读位，失败不影响
  }

  // rename 是原子的：读的人要么看到旧文件，要么看到写完的新文件。
  // 原来这里是「复制内容 + require 删临时文件」：ESM 里没有 require，临时文件每次都留下
  renameSync(tmp, path)
}

/**
 * 判断是否已初始化。
 */
export function isInitialized(): boolean {
  return loadInstanceConfig().initialized
}

/**
 * 判断当前运行模式。
 */
export function runMode(): RunMode {
  return loadInstanceConfig().mode
}

/** 和首次引导使用同一份配置；环境变量逐项优先，不需要重启才能看到初始化结果。 */
export function effectiveOidc() {
  const saved = loadInstanceConfig().oidc
  const value = (name: string, fallback = '') => process.env[name]?.trim() || fallback
  return {
    issuer: value('OIDC_ISSUER', saved?.issuer || 'https://webdev.popx.com/open-oidc'),
    clientId: value('OIDC_CLIENT_ID', saved?.clientId),
    clientSecret: value('OIDC_CLIENT_SECRET', saved?.clientSecret),
    redirectUri: value('OIDC_REDIRECT_URI', saved?.redirectUri),
    scope: value('OIDC_SCOPE', saved?.scope || 'openid profile'),
  }
}
