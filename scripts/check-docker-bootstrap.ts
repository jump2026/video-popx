/** /tmp、假 npm 与假 Skill 下载；不启动应用、不监听、不访问网络。 */
import assert from 'node:assert/strict'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { initializeDockerRuntime } from './docker-bootstrap.ts'
import { normalizeShellScript } from './normalize-shell.ts'

const dir = mkdtempSync(join(tmpdir(), 'popxtv-docker-init-'))
const app = join(dir, 'app with spaces'), runtime = join(dir, 'runtime with spaces')
mkdirSync(join(app, 'scripts'), { recursive: true })
const lock = { lockfileVersion: 3, packages: {
  '': { version: '1.0.0' }, 'node_modules/required': { version: '1.0.0' },
  'node_modules/dev-only': { version: '2.0.0', dev: true },
  'node_modules/platform-optional': { version: '3.0.0', optional: true },
} }
writeFileSync(join(app, 'package.json'), JSON.stringify({ type: 'module', version: '1.0.0' }))
writeFileSync(join(app, 'package-lock.json'), JSON.stringify(lock))
writeFileSync(join(app, '.npmrc'), '# install decisions are in package.json\n')
let installs = 0, skillChecks = 0, mode = 'production'
const originalFetch = globalThis.fetch
globalThis.fetch = async () => { throw new Error('禁止真实网络') }
const options = {
  appDir: app, runtimeDir: runtime, log: () => {},
  runNpm: async (cwd: string, args: string[]) => {
    installs++
    assert.equal(cwd, runtime)
    assert.deepEqual(args, ['ci', '--no-audit', '--no-fund', mode === 'production' ? '--omit=dev' : '--include=dev'])
    assert.equal(readFileSync(join(cwd, '.npmrc'), 'utf8'), readFileSync(join(app, '.npmrc'), 'utf8'))
    rmSync(join(cwd, 'node_modules'), { force: true, recursive: true })
    const packages = mode === 'production' ? ['required'] : ['required', 'dev-only']
    for (const name of packages) {
      const path = join(cwd, 'node_modules', name)
      mkdirSync(path, { recursive: true })
      writeFileSync(join(path, 'package.json'), JSON.stringify({ version: name === 'required' ? '1.0.0' : '2.0.0' }))
    }
  },
  fetchSkills: async (opts: { out?: string; requireLicense?: boolean } = {}) => {
    skillChecks++
    assert.equal(opts.out, join(runtime, 'skills', 'minimax-h3'))
    assert.equal(opts.requireLicense, true)
    return { out: opts.out!, files: 27, bytes: 100, cached: true }
  },
}
try {
  assert.equal((await initializeDockerRuntime(options)).reused, false)
  assert.equal(installs, 1)
  assert.equal((await initializeDockerRuntime(options)).reused, true)
  assert.equal(installs, 1, '重复启动复用安装')
  assert.equal(skillChecks, 2, '每次都校验 Skill，不仅依靠依赖标记')
  rmSync(join(runtime, 'node_modules', 'required'), { recursive: true })
  assert.equal((await initializeDockerRuntime(options)).reused, false)
  assert.equal(installs, 2, '缺失必需包时恢复安装')
  writeFileSync(join(runtime, 'node_modules', 'required', 'package.json'), '{"version":"wrong"}')
  await initializeDockerRuntime(options)
  assert.equal(installs, 3, '版本不符时恢复安装')
  writeFileSync(join(app, '.npmrc'), '# changed install policy\n')
  await initializeDockerRuntime(options)
  assert.equal(installs, 4, '安装策略变化时重装')
  mode = 'development'
  await initializeDockerRuntime({ ...options, mode: 'development' })
  assert.equal(installs, 5)
  assert(existsSync(join(runtime, 'node_modules', 'dev-only', 'package.json')))
  await assert.rejects(initializeDockerRuntime({ ...options, mode: 'production', runNpm: async () => { throw new Error('mock registry unavailable') } }), /registry unavailable/)
  assert(!existsSync(join(runtime, '.dependencies-ready')), '失败不保留完成标记')
  mode = 'production'
  await initializeDockerRuntime(options)
  const installed = installs
  await assert.rejects(initializeDockerRuntime({ ...options, fetchSkills: async () => { throw new Error('mock skill failed') } }), /skill failed/)
  await initializeDockerRuntime(options)
  assert.equal(installs, installed, 'Skill 失败恢复不重复安装已完整的依赖')
  writeFileSync(join(app, 'package.json'), '{"type":"module","version":"1.0.1"}')
  await initializeDockerRuntime(options)
  assert.equal(installs, installed + 1, '清单变化时重装')
  rmSync(join(runtime, '.dependencies-ready'))
  await assert.rejects(initializeDockerRuntime({ ...options, runNpm: async () => { rmSync(join(runtime, 'node_modules', 'required'), { recursive: true }) } }), /必需依赖缺失/)
  assert(!existsSync(join(runtime, '.dependencies-ready')))

  // 执行真实入口壳层，但 node 与应用命令均为本地哨兵，不运行应用。
  const bin = join(dir, 'bin'); mkdirSync(bin)
  const node = join(bin, 'node')
  writeFileSync(node, '#!/bin/sh\nprintf "init\\n" >> "$TEST_LOG"\nexit "${TEST_FAIL:-0}"\n', { mode: 0o755 })
  copyFileSync(new URL('./docker-entrypoint.sh', import.meta.url), join(app, 'scripts', 'docker-entrypoint.sh'))
  const log = join(dir, 'entry.log')
  const env = { ...process.env, PATH: bin + ':' + process.env.PATH, POPX_DOCKER_RUNTIME_DIR: runtime, TEST_LOG: log }
  const entry = join(app, 'scripts', 'docker-entrypoint.sh')
  const args = [entry, 'sh', '-c', 'printf "app:%s:%s\\n" "$1" "$2" >> "$TEST_LOG"', 'sentinel', 'two words', '中文参数']
  const failed = spawnSync('sh', args, { env: { ...env, TEST_FAIL: '7' }, encoding: 'utf8' })
  assert.equal(failed.status, 7, failed.stderr)
  assert.equal(readFileSync(log, 'utf8'), 'init\n', '初始化失败绝不执行应用命令')
  writeFileSync(log, '')
  const passed = spawnSync('sh', args, { env, encoding: 'utf8' })
  assert.equal(passed.status, 0, passed.stderr)
  const expectedLog = 'init\napp:two words:中文参数\n'
  assert.equal(readFileSync(log, 'utf8'), expectedLog, '初始化就绪后才交接命令，完整保留空格和中文参数')

  // 真实构建用的规范化命令 + POSIX sh；模拟 Windows 编辑器编码，不启动 Docker 或应用。
  const source = readFileSync(new URL('./docker-entrypoint.sh', import.meta.url), 'utf8')
  assert(source.startsWith('#!/bin/sh\n') && !source.includes('\r'), '仓库入口保持无 BOM 的 LF')
  const crlf = source.replace(/\n/g, '\r\n')
  const utf16 = Buffer.from(crlf, 'utf16le')
  const variants: [string, Buffer][] = [
    ['UTF-8 LF', Buffer.from(source)],
    ['UTF-8 CRLF', Buffer.from(crlf)],
    ['UTF-8 CR', Buffer.from(source.replace(/\n/g, '\r'))],
    ['UTF-8 BOM CRLF', Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(crlf)])],
    ['UTF-16 LE BOM CRLF', Buffer.concat([Buffer.from([0xff, 0xfe]), utf16])],
    ['UTF-16 BE BOM CRLF', Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from(utf16).swap16()])],
  ]
  for (const [name, bytes] of variants) {
    writeFileSync(entry, bytes)
    const normalized = spawnSync(process.execPath, [fileURLToPath(new URL('./normalize-shell.ts', import.meta.url)), entry], { encoding: 'utf8' })
    assert.equal(normalized.status, 0, name + ': ' + normalized.stderr)
    assert.deepEqual(readFileSync(entry), Buffer.from(source), name + ' 转换后正文和中文注释完整保留')
    assert.equal(normalizeShellScript(entry), false, name + ' 重复转换不再写文件')
    const syntax = spawnSync('sh', ['-n', entry], { encoding: 'utf8' })
    assert.equal(syntax.status, 0, name + ': ' + syntax.stderr)
    writeFileSync(log, '')
    const run = spawnSync('sh', args, { env, encoding: 'utf8' })
    assert.equal(run.status, 0, name + ': ' + run.stderr)
    assert.equal(readFileSync(log, 'utf8'), expectedLog, name + ' 入口与参数交接正确')
  }
  for (const bytes of [Buffer.from([0xff, 0x23]), Buffer.from([0xff, 0xfe, 0x41]), Buffer.from('#!/bin/sh\nset\0-eu\n')]) {
    writeFileSync(entry, bytes)
    assert.throws(() => normalizeShellScript(entry), /编码无效|NUL/)
    assert.deepEqual(readFileSync(entry), bytes, '拒绝无效编码，不能丢字或覆盖原文件')
  }

  // 真实 Git 检出，确认 Windows 常见的 autocrlf=true 不会把 Shell 改回 CRLF。
  const checkout = join(dir, 'windows checkout')
  mkdirSync(join(checkout, 'scripts'), { recursive: true })
  copyFileSync(new URL('../.gitattributes', import.meta.url), join(checkout, '.gitattributes'))
  const checkedEntry = join(checkout, 'scripts', 'docker-entrypoint.sh')
  writeFileSync(checkedEntry, source)
  for (const args of [['init', '--quiet'], ['add', '--', '.gitattributes', 'scripts/docker-entrypoint.sh']]) {
    const git = spawnSync('git', ['-c', 'core.autocrlf=true', ...args], { cwd: checkout, encoding: 'utf8' })
    assert.equal(git.status, 0, git.stderr)
  }
  rmSync(checkedEntry)
  const checked = spawnSync('git', ['-c', 'core.autocrlf=true', 'checkout-index', '--all', '--force'], { cwd: checkout, encoding: 'utf8' })
  assert.equal(checked.status, 0, checked.stderr)
  assert.deepEqual(readFileSync(checkedEntry), Buffer.from(source), '.gitattributes 优先于 autocrlf=true，检出仍为 LF')
  const dockerfile = readFileSync(new URL('../Dockerfile', import.meta.url), 'utf8')
  const normalizeAt = dockerfile.indexOf('RUN node scripts/normalize-shell.ts scripts/docker-entrypoint.sh')
  assert(normalizeAt > dockerfile.indexOf('COPY --chown=node:node . .') && normalizeAt < dockerfile.indexOf('USER node'), '镜像在复制后、非 root 运行前规范化入口')
  assert(dockerfile.includes('&& sh -n scripts/docker-entrypoint.sh'), '构建阶段检查 POSIX sh 语法')

  // 真 npm + 本地微型 tar 包，验证独立安装前缀和 /app/node_modules 链接解析；离线且禁安装脚本。
  const actualApp = join(dir, 'actual-app'), actualRuntime = join(dir, 'actual-runtime')
  const fixture = join(dir, 'fixture'), archive = join(dir, 'fixture.tgz')
  mkdirSync(join(fixture, 'package'), { recursive: true }); mkdirSync(actualApp)
  writeFileSync(join(fixture, 'package', 'package.json'), JSON.stringify({ name: 'docker-init-fixture', version: '1.0.0', type: 'module', exports: './index.js' }))
  writeFileSync(join(fixture, 'package', 'index.js'), 'export const value = 42\n')
  const tar = spawnSync('tar', ['-czf', archive, '-C', fixture, 'package'], { encoding: 'utf8' })
  assert.equal(tar.status, 0, tar.stderr)
  writeFileSync(join(actualApp, 'package.json'), JSON.stringify({ type: 'module', dependencies: { 'docker-init-fixture': 'file:' + archive } }))
  writeFileSync(join(actualApp, '.npmrc'), 'offline=true\nignore-scripts=true\n')
  const locked = spawnSync('npm', ['install', '--package-lock-only', '--offline', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: actualApp, encoding: 'utf8', env: { ...process.env, npm_config_cache: join(dir, 'fixture-npm-cache') } })
  assert.equal(locked.status, 0, locked.stderr)
  const realOptions = { appDir: actualApp, runtimeDir: actualRuntime, log: () => {}, fetchSkills: async () => ({ out: join(actualRuntime, 'skills', 'minimax-h3'), files: 27, bytes: 100, cached: true }) }
  assert.equal((await initializeDockerRuntime(realOptions)).reused, false)
  symlinkSync(join(actualRuntime, 'node_modules'), join(actualApp, 'node_modules'))
  const imported = spawnSync(process.execPath, ['--input-type=module', '-e', "import { value } from 'docker-init-fixture'; if (value !== 42) process.exit(1)"], { cwd: actualApp, encoding: 'utf8' })
  assert.equal(imported.status, 0, imported.stderr)
  assert.equal((await initializeDockerRuntime(realOptions)).reused, true)
  console.log('PASS Docker 初始化：首次安装、缓存、依赖与Skill失败恢复、入口失败阻断；6种编码/换行、autocrlf检出、POSIX sh、空格路径和中文参数；仅/tmp与mock，无应用启动或网络请求')
} finally {
  globalThis.fetch = originalFetch
  rmSync(dir, { recursive: true, force: true })
}
