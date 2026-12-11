#!/usr/bin/env node --experimental-strip-types
/**
 * 阶段 O1 回归测试：首次引导流程
 *
 * 测试内容：
 * 1. 检查 instance.json 不存在时 requireSetup() 返回 true
 * 2. 模拟创建单用户实例
 * 3. 验证 isInitialized() 和 runMode() 正确
 * 4. 清理测试数据
 */

import { existsSync, unlinkSync, mkdirSync } from 'node:fs'
import { resolve } from 'node:path'

const TEST_DATA_DIR = resolve('./data-test-o1')
process.env.DATA_DIR = TEST_DATA_DIR

async function main() {
  console.log('阶段 O1 回归测试：首次引导流程\n')

  // 清理旧测试数据
  const instancePath = resolve(TEST_DATA_DIR, 'instance.json')
  if (existsSync(instancePath)) {
    unlinkSync(instancePath)
    console.log('✓ 清理旧测试数据')
  }

  // 确保测试目录存在
  if (!existsSync(TEST_DATA_DIR)) {
    mkdirSync(TEST_DATA_DIR, { recursive: true })
  }

  // 1. 测试：未初始化时 requireSetup() 返回 true
  const { requireSetup, isInitialized, runMode } = await import('../src/mode.ts')

  if (!requireSetup()) {
    console.error('✗ requireSetup() 应该返回 true（实例未初始化）')
    process.exit(1)
  }
  console.log('✓ requireSetup() 返回 true（实例未初始化）')

  if (isInitialized()) {
    console.error('✗ isInitialized() 应该返回 false（实例未初始化）')
    process.exit(1)
  }
  console.log('✓ isInitialized() 返回 false（实例未初始化）')

  // 2. 模拟创建单用户实例
  const { saveInstanceConfig } = await import('../src/setup/state.ts')

  saveInstanceConfig({
    initialized: true,
    mode: 'single',
    ownerUsername: 'test-owner',
    createdAt: Date.now()
  })
  console.log('✓ 创建测试实例配置')

  // 3. 验证状态
  if (requireSetup()) {
    console.error('✗ requireSetup() 应该返回 false（实例已初始化）')
    process.exit(1)
  }
  console.log('✓ requireSetup() 返回 false（实例已初始化）')

  if (!isInitialized()) {
    console.error('✗ isInitialized() 应该返回 true（实例已初始化）')
    process.exit(1)
  }
  console.log('✓ isInitialized() 返回 true（实例已初始化）')

  const mode = runMode()
  if (mode !== 'single') {
    console.error(`✗ runMode() 应该返回 'single'，实际返回 '${mode}'`)
    process.exit(1)
  }
  console.log(`✓ runMode() 返回 'single'`)

  // 4. 清理测试数据
  if (existsSync(instancePath)) {
    unlinkSync(instancePath)
  }
  console.log('✓ 清理测试数据')

  console.log('\n✅ 所有测试通过')
}

main().catch((err) => {
  console.error('测试失败：', err)
  process.exit(1)
})
