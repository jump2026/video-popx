#!/usr/bin/env node --experimental-strip-types
/**
 * 阶段 O1 综合回归测试
 *
 * 测试内容：
 * 1. 首次引导流程（requireSetup, isInitialized）
 * 2. 单用户模式创建所有者账号
 * 3. 密码认证（正确密码、错误密码、不存在的用户）
 * 4. 静态页面文件存在性检查
 * 5. 清理测试数据
 */

import { existsSync, unlinkSync, mkdirSync } from 'node:fs'
import { resolve } from 'node:path'

const TEST_DATA_DIR = resolve('./data-test-o1')
const TEST_DB = resolve(TEST_DATA_DIR, 'popx.db')
const TEST_INSTANCE = resolve(TEST_DATA_DIR, 'instance.json')

process.env.DATA_DIR = TEST_DATA_DIR
process.env.DATABASE_URL = `file:${TEST_DB}`

async function main() {
  console.log('═══════════════════════════════════════════════')
  console.log('  阶段 O1 综合回归测试')
  console.log('═══════════════════════════════════════════════\n')

  // ─────────────────────────────────────────────────
  // 1. 首次引导流程
  // ─────────────────────────────────────────────────
  console.log('【测试 1】首次引导流程')

  // 清理旧测试数据
  if (existsSync(TEST_DATA_DIR)) {
    ;[TEST_DB, TEST_DB + '-shm', TEST_DB + '-wal', TEST_INSTANCE].forEach(f => {
      if (existsSync(f)) unlinkSync(f)
    })
  } else {
    mkdirSync(TEST_DATA_DIR, { recursive: true })
  }

  const { requireSetup } = await import('../src/setup/index.ts')
  const { isInitialized, saveInstanceConfig, loadInstanceConfig, runMode } = await import('../src/setup/state.ts')

  // 实例未初始化时
  const needsSetup = requireSetup()
  if (!needsSetup) {
    console.error('✗ requireSetup() 应该返回 true（实例未初始化）')
    process.exit(1)
  }
  console.log('✓ requireSetup() 返回 true（实例未初始化）')

  const initialized = isInitialized()
  if (initialized) {
    console.error('✗ isInitialized() 应该返回 false（实例未初始化）')
    process.exit(1)
  }
  console.log('✓ isInitialized() 返回 false（实例未初始化）')

  // 创建测试实例
  saveInstanceConfig({ initialized: true, mode: 'single', createdAt: Date.now() })
  console.log('✓ 创建测试实例（单用户模式）')

  // 实例已初始化时
  const needsSetupAfter = requireSetup()
  if (needsSetupAfter) {
    console.error('✗ requireSetup() 应该返回 false（实例已初始化）')
    process.exit(1)
  }
  console.log('✓ requireSetup() 返回 false（实例已初始化）')

  const initializedAfter = isInitialized()
  if (!initializedAfter) {
    console.error('✗ isInitialized() 应该返回 true（实例已初始化）')
    process.exit(1)
  }
  console.log('✓ isInitialized() 返回 true（实例已初始化）')

  const mode = runMode()
  if (mode !== 'single') {
    console.error(`✗ runMode() 应该返回 'single'，实际返回 '${mode}'`)
    process.exit(1)
  }
  console.log("✓ runMode() 返回 'single'")

  // ─────────────────────────────────────────────────
  // 2. 数据库初始化
  // ─────────────────────────────────────────────────
  console.log('\n【测试 2】数据库初始化')

  await import('../src/db/index.ts')
  console.log('✓ 数据库初始化完成')

  // ─────────────────────────────────────────────────
  // 3. 创建所有者账号与认证
  // ─────────────────────────────────────────────────
  console.log('\n【测试 3】创建所有者账号与认证')

  const { createOwnerAccount, verifyPassword, getOwner } = await import('../src/setup/single.ts')

  const username = 'owner'
  const password = 'Test_password_12345'

  const user = await createOwnerAccount(username, password)
  console.log(`✓ 创建所有者账号：${username}`)

  if (user.username !== username) {
    console.error(`✗ 用户名不匹配：期望 ${username}，实际 ${user.username}`)
    process.exit(1)
  }
  if (user.role !== 'owner') {
    console.error(`✗ 角色不匹配：期望 owner，实际 ${user.role}`)
    process.exit(1)
  }
  console.log('✓ 用户名和角色验证通过')

  // 验证正确密码
  const validUser = await verifyPassword(username, password)
  if (!validUser) {
    console.error('✗ 正确密码验证失败')
    process.exit(1)
  }
  console.log('✓ 正确密码验证通过')

  // 验证错误密码
  const invalidUser = await verifyPassword(username, 'wrong_password')
  if (invalidUser) {
    console.error('✗ 错误密码不应该验证通过')
    process.exit(1)
  }
  console.log('✓ 错误密码验证失败（预期行为）')

  // 验证不存在的用户
  const nonexistentUser = await verifyPassword('nonexistent', password)
  if (nonexistentUser) {
    console.error('✗ 不存在的用户不应该验证通过')
    process.exit(1)
  }
  console.log('✓ 不存在的用户验证失败（预期行为）')

  // 获取所有者
  const owner = getOwner()
  if (!owner) {
    console.error('✗ getOwner() 应该返回所有者')
    process.exit(1)
  }
  if (owner.username !== username) {
    console.error(`✗ 所有者用户名不匹配：期望 ${username}，实际 ${owner.username}`)
    process.exit(1)
  }
  console.log('✓ getOwner() 返回所有者')

  // ─────────────────────────────────────────────────
  // 4. 静态页面文件存在性检查
  // ─────────────────────────────────────────────────
  console.log('\n【测试 4】静态页面文件')

  const setupPage = resolve('./src/web/setup.html')
  const loginPage = resolve('./src/web/login.html')

  if (!existsSync(setupPage)) {
    console.error(`✗ 首次引导页面不存在：${setupPage}`)
    process.exit(1)
  }
  console.log('✓ 首次引导页面存在')

  if (!existsSync(loginPage)) {
    console.error(`✗ 登录页面不存在：${loginPage}`)
    process.exit(1)
  }
  console.log('✓ 登录页面存在')

  // ─────────────────────────────────────────────────
  // 5. 清理测试数据
  // ─────────────────────────────────────────────────
  console.log('\n【清理】')

  ;[TEST_DB, TEST_DB + '-shm', TEST_DB + '-wal', TEST_INSTANCE].forEach(f => {
    if (existsSync(f)) unlinkSync(f)
  })
  console.log('✓ 测试数据已清理')

  console.log('\n═══════════════════════════════════════════════')
  console.log('  ✅ 所有测试通过')
  console.log('═══════════════════════════════════════════════')
}

main().catch((err) => {
  console.error('\n✗ 测试失败：', err)
  process.exit(1)
})
