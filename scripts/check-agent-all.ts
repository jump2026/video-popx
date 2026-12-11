/**
 * 画布 Agent 相关的闸一条命令跑完（2026-10-11 夜，计划第 4 步）。
 *
 * 为什么要有它：10-11 一天查出 5 条测试长期是红的（压缩循环、分镜恢复、音频剪辑、CLI 画布、用户偏好），
 * 四条是测试落在了代码后面，一条（压缩）是当天的改动把一种情形漏了 —— 都是因为没人一起跑，红了也没人看见。
 * 每轮改了 Agent / 画布 / 写卡相关的代码，提交前跑这一条；有一条红就非零退出，红的那几条把尾巴打出来。
 *
 * 不进 ship.ts（用户 09-22 定的「发布秒完成」），只在提交前跑。
 * 只收隔离库 / 纯函数的闸；要快照的（check-user-prefs、check-entry-parity）和要联网花钱的不在这里。
 *
 *   node --env-file-if-exists=.env scripts/check-agent-all.ts          # 全跑
 *   node --env-file-if-exists=.env scripts/check-agent-all.ts compact  # 只跑名字里带 compact 的
 */
import { spawn } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const EXTRA = ['check-tool-access', 'check-tools', 'check-mentions', 'check-group-layout', 'check-cli-canvas', 'check-tpl', 'check-css', 'check-mcp-http', 'check-mcp-tools-http']
const filter = process.argv[2] ?? ''
const all = [...readdirSync(new URL('.', import.meta.url)).filter((f) => /^check-agent-(?!all\.ts).+\.ts$/.test(f)).map((f) => f.slice(0, -3)), ...EXTRA]
  .filter((n) => !filter || n.includes(filter))
  .sort()

const run = (name: string) => new Promise<{ name: string; ok: boolean; ms: number; tail: string }>((done) => {
  const t0 = Date.now()
  let out = ''
  // 用了 node:test 的 mock.module 的闸要这个开关才跑得起来（check-agent-batch-latency）
  const flags = readFileSync(new URL(`./${name}.ts`, import.meta.url), 'utf8').includes('mock.module') ? ['--experimental-test-module-mocks'] : []
  const child = spawn(process.execPath, [...flags, '--env-file-if-exists=.env', `scripts/${name}.ts`], { cwd: root, env: process.env })
  child.stdout.on('data', (x) => { out += x })
  child.stderr.on('data', (x) => { out += x })
  const timer = setTimeout(() => { out += '\n（超时 300 秒，杀掉）'; child.kill('SIGKILL') }, 300_000)
  child.on('close', (code) => {
    clearTimeout(timer)
    const lines = out.split('\n').filter((l) => l.trim() && !/^\s+at |ExperimentalWarning|trace-warnings/.test(l))
    done({ name, ok: code === 0, ms: Date.now() - t0, tail: lines.slice(-6).join('\n') })
  })
})

const results: Awaited<ReturnType<typeof run>>[] = []
const queue = [...all]
await Promise.all(Array.from({ length: 4 }, async () => {
  for (let name = queue.shift(); name; name = queue.shift()) {
    const r = await run(name)
    results.push(r)
    console.log(`${r.ok ? '✓' : '✗'} ${name.padEnd(40)} ${(r.ms / 1000).toFixed(1)}s`)
  }
}))
const bad = results.filter((r) => !r.ok)
for (const r of bad) console.log(`\n── ${r.name} ──\n${r.tail}`)
console.log(`\n${results.length - bad.length}/${results.length} 通过`)
process.exit(bad.length ? 1 : 0)
