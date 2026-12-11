#!/usr/bin/env node --experimental-strip-types
/**
 * 阶段 O1 回归测试：密码认证
 *
 * 测试内容：
 * 1. 创建所有者账号（密码 scrypt 哈希）
 * 2. 验证正确密码
 * 3. 验证错误密码
 * 4. 清理测试数据
 */

import { existsSync, unlinkSync, mkdirSync } from 'node:fs'
import { resolve } from 'node:path'

const TEST_DATA_DIR = resolve('./data-test-o1-auth')
const TEST_DB = resolve(TEST_DATA_DIR, 'popx.db')
process.env.DATA_DIR = TEST_DATA_DIR
process.env.DATABASE_URL = `file:${TEST_DB}`

async function main() {
  console.log('阶段 O1 回归测试：密码认证\n')

  // 清理旧测试数据
  if (existsSync(TEST_DATA_DIR)) {
    ;[TEST_DB, TEST_DB + '-shm', TEST_DB + '-wal'].forEach(f => {
      if (existsSync(f)) unlinkSync(f)
    })
  } else {
    mkdirSync(TEST_DATA_DIR, { recursive: true })
  }

  // 初始化数据库
  await import('../src/db/index.ts')
  console.log('✓ 数据库初始化完成')

  // 1. 创建所有者账号
  const { createOwnerAccount, verifyPassword } = await import('../src/setup/single.ts')

  const username = 'owner'  // 改为纯字母
  const password = 'Test-password-12345'

  await createOwnerAccount(username, password)
  console.log(`✓ 创建所有者账号：${username}`)

  // 2. 验证正确密码
  const valid = await verifyPassword(username, password)
  if (!valid) {
    console.error('✗ 正确密码验证失败')
    process.exit(1)
  }
  console.log('✓ 正确密码验证通过')

  // 3. 验证错误密码
  const invalid = await verifyPassword(username, 'wrong-password')
  if (invalid) {
    console.error('✗ 错误密码不应该验证通过')
    process.exit(1)
  }
  console.log('✓ 错误密码验证失败（预期行为）')

  // 4. 验证不存在的用户
  const nonexistent = await verifyPassword('nonexistent', password)
  if (nonexistent) {
    console.error('✗ 不存在的用户不应该验证通过')
    process.exit(1)
  }
  console.log('✓ 不存在的用户验证失败（预期行为）')

  // 5. 清理测试数据
  ;[TEST_DB, TEST_DB + '-shm', TEST_DB + '-wal'].forEach(f => {
    if (existsSync(f)) unlinkSync(f)
  })

  const instancePath = resolve(TEST_DATA_DIR, 'instance.json')
  if (existsSync(instancePath)) unlinkSync(instancePath)

  console.log('✓ 清理测试数据')

  console.log('\n✅ 所有测试通过')
}

main().catch((err) => {
  console.error('测试失败：', err)
  process.exit(1)
})
