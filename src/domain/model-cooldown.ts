/** 自动选型用的持久化冷却；不改变停用状态，不禁止手动选择。 */
import { createHash } from 'node:crypto'
import { channelOf } from '../credentials.ts'
import { currentConnection } from '../source/config.ts'
import { db } from '../db/index.ts'
import { GENERATION_MODEL_COOLDOWN_MS } from './generation-retry.ts'
import type { Scene } from './models.ts'

db.exec(`CREATE TABLE IF NOT EXISTS generation_model_cooldowns (
  scopeHash TEXT PRIMARY KEY, retryAt INTEGER NOT NULL, updatedAt INTEGER NOT NULL
)`)

/** 只返回摘要；连接变化后旧冷却不会作用于新源站或新 skey。 */
export function generationConnectionIdentity(): string | null {
  const c = channelOf('generation') === 'popxtv' ? currentConnection() : null
  return c ? createHash('sha256').update(JSON.stringify([c.baseUrl, c.skey])).digest('hex') : null
}
const keyOf = (kind: Scene, model: string, connection: string) => 'source-model-cooldown:'
  + createHash('sha256').update(JSON.stringify([connection, kind, model])).digest('hex')

export function modelCooldown(kind: Scene, model: string, now = Date.now(), connection = generationConnectionIdentity()) {
  if (!connection) return null
  const row = db.prepare('SELECT retryAt FROM generation_model_cooldowns WHERE scopeHash=?').get(keyOf(kind, model, connection))
  if (!row) return null
  return typeof row.retryAt === 'number' && Number.isFinite(row.retryAt) && row.retryAt > now
    ? { retryAt: row.retryAt, reason: 'service_failure' as const } : null
}

export function coolModel(kind: Scene, model: string, now = Date.now(), connection = generationConnectionIdentity()) {
  if (!connection) return
  db.prepare(`INSERT INTO generation_model_cooldowns(scopeHash,retryAt,updatedAt) VALUES(?,?,?)
    ON CONFLICT(scopeHash) DO UPDATE SET retryAt=MAX(generation_model_cooldowns.retryAt,excluded.retryAt),updatedAt=MAX(generation_model_cooldowns.updatedAt,excluded.updatedAt)`)
    .run(keyOf(kind, model, connection), now + GENERATION_MODEL_COOLDOWN_MS, now)
}

/** 推荐器保持纯函数；由已经加载数据库的调用方注入冷却快照。 */
export function automaticModelCooldowns(kind: Scene, models: readonly { id: string; viaSource?: boolean }[]) {
  const cooldowns = new Map<string, { retryAt: number }>()
  const now = Date.now(), connection = generationConnectionIdentity()
  if (!connection) return cooldowns
  for (const m of models) {
    const cooldown = m.viaSource ? modelCooldown(kind, m.id, now, connection) : null
    if (cooldown) cooldowns.set(m.id, cooldown)
  }
  return cooldowns
}
