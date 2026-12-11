/** Docker 用户侧初始化；仅依赖 Node 内置模块。锁由 docker-entrypoint.sh 的 flock 管理。 */
import { createHash } from 'node:crypto'
import { spawn } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { fetchMinimaxSkills } from './fetch-minimax-skills.ts'

type Mode = 'production' | 'development'
type Lock = { packages: Record<string, { version?: string; dev?: boolean; optional?: boolean; devOptional?: boolean }> }
type Options = {
  appDir?: string
  runtimeDir?: string
  mode?: Mode
  runNpm?: (cwd: string, args: string[]) => Promise<void>
  fetchSkills?: typeof fetchMinimaxSkills
  log?: (message: string) => void
}

function runNpm(cwd: string, args: string[]): Promise<void> {
  return new Promise((done, reject) => {
    const child = spawn('npm', args, {
      cwd, stdio: 'inherit',
      env: { ...process.env, npm_config_cache: join(cwd, 'npm-cache') },
    })
    const stop = () => { child.kill('SIGTERM') }
    process.once('SIGTERM', stop)
    process.once('SIGINT', stop)
    const cleanup = () => { process.removeListener('SIGTERM', stop); process.removeListener('SIGINT', stop) }
    child.once('error', error => { cleanup(); reject(error) })
    child.once('exit', (code, signal) => {
      cleanup()
      if (code === 0) done()
      else reject(new Error('npm 依赖安装失败（' + (signal ?? code) + '）；应用尚未启动，请检查安装日志后重试。'))
    })
  })
}

/** 校验锁文件要求的包和版本。平台可选包允许缺席，必需包缺失时重装。 */
function dependenciesPresent(runtime: string, lock: Lock, mode: Mode): boolean {
  if (!existsSync(join(runtime, 'node_modules'))) return false
  for (const [path, pkg] of Object.entries(lock.packages)) {
    if (!path || (mode === 'production' && pkg.dev)) continue
    try {
      const installed = JSON.parse(readFileSync(join(runtime, path, 'package.json'), 'utf8'))
      if (pkg.version && installed.version !== pkg.version) return false
    } catch {
      if (!pkg.optional && !pkg.devOptional) return false
    }
  }
  return true
}

export async function initializeDockerRuntime(options: Options = {}) {
  const app = resolve(options.appDir ?? resolve(import.meta.dirname, '..'))
  const runtime = resolve(options.runtimeDir ?? process.env.POPX_DOCKER_RUNTIME_DIR ?? '/opt/popxtv-runtime')
  const mode = options.mode ?? process.env.POPX_DOCKER_INSTALL_MODE ?? 'production'
  if (mode !== 'production' && mode !== 'development') throw new Error('POPX_DOCKER_INSTALL_MODE 只能是 production 或 development')
  if (runtime === app) throw new Error('运行依赖目录必须与源码目录分开')
  const log = options.log ?? console.log
  const lockText = readFileSync(join(app, 'package-lock.json'), 'utf8')
  const lock = JSON.parse(lockText) as Lock
  if (!lock.packages || !Object.keys(lock.packages).some(p => p.startsWith('node_modules/'))) throw new Error('缺少有效的 npm 锁文件')
  const files = ['package.json', 'package-lock.json', '.npmrc']
  const fingerprint = createHash('sha256')
    .update(JSON.stringify({ node: process.versions.node, platform: process.platform, arch: process.arch, mode }))
  for (const file of files) fingerprint.update(file + '\0').update(readFileSync(join(app, file)))
  const wanted = fingerprint.digest('hex')
  mkdirSync(runtime, { recursive: true })
  const stamp = join(runtime, '.dependencies-ready')
  let previous = ''
  try { previous = readFileSync(stamp, 'utf8') } catch { /* 首次安装或中断后的恢复 */ }
  const reused = previous === wanted && dependenciesPresent(runtime, lock, mode)
  if (!reused) {
    rmSync(stamp, { force: true })
    for (const file of files) copyFileSync(join(app, file), join(runtime, file))
    log('[docker-init] 安装用户侧 ' + mode + ' 依赖；完成前不启动应用。')
    await (options.runNpm ?? runNpm)(runtime, ['ci', '--no-audit', '--no-fund', mode === 'production' ? '--omit=dev' : '--include=dev'])
    if (!dependenciesPresent(runtime, lock, mode)) throw new Error('npm 安装后必需依赖缺失或版本不符；应用尚未启动。')
    writeFileSync(stamp + '.tmp', wanted)
    renameSync(stamp + '.tmp', stamp)
  } else log('[docker-init] 锁文件、Node 版本和依赖清单一致，复用用户侧安装。')

  // 与应用读取路径一致；独立持久卷不受开发 compose 的只读 assets 挂载影响。
  const out = join(runtime, 'skills', 'minimax-h3')
  log('[docker-init] 校验 MiniMax Skill；首次安装需要访问 GitHub 和许可证来源。')
  const skills = await (options.fetchSkills ?? fetchMinimaxSkills)({ out, requireLicense: true })
  log('[docker-init] 依赖与 Skill 就绪。')
  return { reused, mode, runtime, skills: skills.files }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try { await initializeDockerRuntime() }
  catch (error) {
    console.error('[docker-init] ' + (error instanceof Error ? error.message : '初始化失败') + '；未启动应用。')
    process.exitCode = 1
  }
}
