/**
 * 运行模式：单机版（single）还是多用户（multi）。
 *
 * 阶段 O1 改造：
 * - 优先从 DATA_DIR/instance.json 读取 mode（首次引导后写入）
 * - 回退到旧逻辑：看 OIDC 三项是否配齐
 * - 未初始化的实例需要进入 /setup 首次引导
 *
 * 和 config.ts 共用轻量安装配置读取器，不引入数据库或应用入口。
 *
 * 注意：阶段 O1 暂时保留环境变量判定作为回退，等所有实例迁移到 instance.json 后再删除。
 */

import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { effectiveOidc, loadInstanceConfig } from './setup/state.ts'

export type RunMode = 'single' | 'multi'

const env = (k: string) => process.env[k]?.trim() ?? ''

/**
 * 判断实例是否已初始化（存在 instance.json 且 initialized: true）。
 */
export function isInitialized(): boolean {
  return loadInstanceConfig().initialized
}

/**
 * 判断是否需要进入首次引导。
 */
export function requireSetup(): boolean {
  return !isInitialized()
}

/**
 * 获取运行模式。
 *
 * 优先级：
 * 1. instance.json 中的 mode 字段（首次引导后写入）
 * 2. 环境变量 POPX_MODE
 * 3. 看 OIDC 是否配齐（旧逻辑兼容）
 */
export function runMode(): RunMode {
  // 1. 读取 instance.json
  if (existsSync(resolve(env('DATA_DIR') || './data', 'instance.json'))) {
    return loadInstanceConfig().mode
  }

  // 2. 环境变量 POPX_MODE
  const m = env('POPX_MODE').toLowerCase()
  if (m === 'single' || m === 'multi') return m
  if (m === 'standalone') return 'single'  // 向后兼容旧名称

  // 3. 旧逻辑：看 OIDC 是否配齐
  return oidcConfigured() ? 'multi' : 'single'
}

/**
 * 判断 OIDC 是否配置完整。
 */
export function oidcConfigured(): boolean {
  const oidc = effectiveOidc()
  return Boolean(oidc.clientId && oidc.clientSecret && oidc.redirectUri)
}

/**
 * 单机版的访问密码。设了才允许局域网访问。
 *
 * 注意：阶段 O1 改造后，单机版改为所有者密码登录，此环境变量将废弃。
 * 保留是为了兼容旧版配置。
 */
export const standalonePassword = () => env('STANDALONE_PASSWORD')

/**
 * 生产默认监听 0.0.0.0；本机 mock 测试必须显式指定 127.0.0.1。
 */
export function defaultHost(): string {
  return '0.0.0.0'
}

export const isLoopbackHost = (h: string) => h === '127.0.0.1' || h === '::1' || h === 'localhost'
