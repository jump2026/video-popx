/** 仅作展示的 30 分钟失败提示：不参与鉴权、模型筛选、重试或计费。 */
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

export const MODEL_TEST_FAILURE_MS = 30 * 60_000
const wires = ['responses', 'chat', 'anthropic', 'gemini'] as const
type TestWire = typeof wires[number]
interface TestRoute { baseUrl: string; apiKey: string; groupName: string; viaSource: boolean }
interface Failure { failedAt: number; expiresAt: number }
export interface ModelTestFailure extends Failure {
  label: '测试不通过'
  wire: TestWire
  groupName: string
}
let cache: { path: string; stamp: string; entries: Record<string, Failure> } | undefined
const file = () => resolve(process.env.DATA_DIR?.trim() || './data', 'model-test-status.json')
const identity = (route: TestRoute, model: string, wire: TestWire) => createHash('sha256')
  .update(JSON.stringify([route.viaSource, route.baseUrl.replace(/\/+$/, ''), route.apiKey, route.groupName, model, wire])).digest('hex')

function load(): Record<string, Failure> {
  const path = file()
  try {
    const s = statSync(path), stamp = [s.mtimeMs, s.ctimeMs, s.size].join(':')
    if (cache?.path === path && cache.stamp === stamp) return cache.entries
    const raw: unknown = JSON.parse(readFileSync(path, 'utf8'))
    const entries: Record<string, Failure> = {}
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      for (const [key, value] of Object.entries(raw)) {
        const v = value as Partial<Failure> | null
        if (/^[a-f0-9]{64}$/.test(key) && v && typeof v.failedAt === 'number' && Number.isFinite(v.failedAt)
          && typeof v.expiresAt === 'number' && v.expiresAt === v.failedAt + MODEL_TEST_FAILURE_MS) entries[key] = { failedAt: v.failedAt, expiresAt: v.expiresAt }
      }
    }
    cache = { path, stamp, entries }
    return entries
  } catch { cache = undefined; return {} }
}

/** 只记录已发生的结果。存盘只有哈希和时间，不存 Key、地址、模型名或上游错误。 */
export function recordModelTest(route: TestRoute, model: string, wire: TestWire, ok: boolean, now = Date.now()): void {
  const key = identity(route, model, wire), stored = load()
  if (ok && !stored[key]) return
  const entries = Object.fromEntries(Object.entries(stored).filter(([, v]) => v.expiresAt > now))
  if (ok) delete entries[key]
  else entries[key] = { failedAt: now, expiresAt: now + MODEL_TEST_FAILURE_MS }
  // 仅保留最近的提示；清理过期项与容量限制都不会阻止模型调用。
  const bounded = Object.fromEntries(Object.entries(entries).sort((a, b) => b[1].failedAt - a[1].failedAt).slice(0, 4096))
  const path = file(), tmp = path + '.' + process.pid + '.tmp'
  try {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
    writeFileSync(tmp, JSON.stringify(bounded), { mode: 0o600 })
    renameSync(tmp, path)
    cache = undefined
  } catch { /* 提示保存失败不改变原调用、配置或账务结果。 */ }
}

export function savedModelTestFailures(route: TestRoute, model: string, now = Date.now()): ModelTestFailure[] {
  const entries = load()
  return wires.flatMap((wire) => {
    const failure = entries[identity(route, model, wire)]
    return failure && failure.expiresAt > now
      ? [{ ...failure, label: '测试不通过' as const, wire, groupName: route.groupName }] : []
  })
}
