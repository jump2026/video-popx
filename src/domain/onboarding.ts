/** 新手引导只检查本地配置和本人的创作记录，不探测模型、不产生费用。 */
import { config } from '../config.ts'
import { channelOf } from '../credentials.ts'
import { db, type User } from '../db/index.ts'
import { isSuper } from './perm.ts'
import { connectionState, currentConnection } from '../source/config.ts'

// 独立于欢迎页和模型偏好；关闭后换设备、重启服务也不会再次出现。
db.exec(`CREATE TABLE IF NOT EXISTS user_onboarding (
  sub TEXT PRIMARY KEY,
  dismissedAt INTEGER NOT NULL
)`)

export function dismissOnboarding(sub: string): void {
  db.prepare('INSERT OR IGNORE INTO user_onboarding (sub, dismissedAt) VALUES (?, ?)').run(sub, Date.now())
}

export const llmConfigurationError = () => ({ error: {
  code: 'CHANNEL_NOT_CONFIGURED_LLM',
  message: '请先配置大模型渠道。实例所有者可到「后台管理 → AI 渠道」配置；已有内容会保留。',
} })

export function onboardingStatus(user: User) {
  const sourceConfigured = Boolean(currentConnection())
  const sourceState = connectionState()
  const channel = (kind: 'llm' | 'generation') => ({
    channel: channelOf(kind),
    configured: channelOf(kind) === 'popxtv' ? sourceConfigured : kind === 'llm' ? config.llmReady : config.generation.configured,
    // 配置存在不等于渠道健康；已知失效凭据单独提示，不谎报“可以生成”。
    needsAttention: channelOf(kind) === 'popxtv' && sourceConfigured && sourceState !== null && sourceState !== 'connected',
  })
  const started = Boolean(db.prepare(`SELECT 1 FROM films WHERE ownerSub = ?
    UNION ALL SELECT 1 FROM assets WHERE ownerSub = ?
    UNION ALL SELECT 1 FROM agent_sessions WHERE ownerSub = ? AND rounds > 0 LIMIT 1`).get(user.sub, user.sub, user.sub))
  const dismissed = Boolean(db.prepare('SELECT 1 FROM user_onboarding WHERE sub = ?').get(user.sub))
  // 记住已开始创作，避免后来清空项目或资产时把老用户重新当成新用户。
  // 只在首次观察到活动时写一次引导元数据，不改项目、会话或账务。
  if (started && !dismissed) dismissOnboarding(user.sub)
  return { canConfigure: isSuper(user), channels: { llm: channel('llm'), generation: channel('generation') }, showQuickStart: !started && !dismissed }
}
