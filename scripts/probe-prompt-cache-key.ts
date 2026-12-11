/**
 * 中转认不认 Responses 的 `prompt_cache_key`，认了之后前缀命中有没有变多。
 *
 * 每条助手线路两组，各发三次**同一个**约 3k token 的前缀（两组前缀互不相同，免得串味）：
 * 一组不带 key，一组带固定 key。看的是两件事 ——
 * 1. 带 key 那发是不是 200（不认的线路会 400，那就不能往 converse 里加）；
 * 2. 第 2、3 发的 cached_tokens，带 key 的是不是明显更高。
 * 每发 max_output_tokens 16，几分钱。令牌走 agentRoute，不进命令行、不打日志。
 *
 *   DATA_DIR=/tmp/<快照> node --env-file-if-exists=.env scripts/probe-prompt-cache-key.ts 'auto:doubao-seed-2-1-pro-260628' ...
 *
 * PROBE_LINES 控制前缀长短（默认 40 行 ≈ 2.2k token；280 行 ≈ 15k）。豆包 2.2k 时两组都不命中，
 * 要拉长才看得出区别。
 */
import { randomUUID } from 'node:crypto'
import { config } from '../src/config.ts'
import { agentRoute } from '../src/gateway/llm.ts'

const lines = process.argv.slice(2).map((a) => {
  const i = a.indexOf(':')
  return { groupName: a.slice(0, i), model: a.slice(i + 1) }
})
if (!lines.length) {
  console.error('用法：probe-prompt-cache-key.ts 分组:模型 ...')
  process.exit(2)
}

const para = '分镜表里每一行对应一个镜头，写清景别、机位、人物动作、光线和时长；'
  + '参考图用来锁住人物外观和场景色调，首帧决定视频开场的构图，尾帧决定收束的位置。'
const prefix = (nonce: string) => `［探针 ${nonce}］\n` + Array.from({ length: Number(process.env.PROBE_LINES ?? 40) }, (_, i) => `${i + 1}. ${para}`).join('\n')

async function send(model: string, groupName: string, instructions: string, key?: string) {
  const route = agentRoute(groupName)
  const body: Record<string, unknown> = {
    model,
    instructions,
    input: [{ role: 'user', content: [{ type: 'input_text', text: '只回一个字：好' }] }],
    max_output_tokens: 16,
    reasoning: { effort: 'low' },
  }
  if (key) body.prompt_cache_key = key
  const t0 = Date.now()
  const res = await fetch(config.llm.baseUrl.replace(/\/$/, '') + '/responses', {
    method: 'POST',
    headers: { Authorization: `Bearer ${route.apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(90_000),
  })
  const text = await res.text()
  let usage: Record<string, unknown> | undefined
  try { usage = (JSON.parse(text) as { usage?: Record<string, unknown> }).usage } catch { /* 非 JSON 原样报 */ }
  const details = (usage?.input_tokens_details ?? usage?.prompt_tokens_details ?? {}) as Record<string, unknown>
  return {
    status: res.status,
    ms: Date.now() - t0,
    input: Number(usage?.input_tokens ?? usage?.prompt_tokens ?? 0),
    cached: Number(details.cached_tokens ?? 0),
    error: res.ok ? '' : text.slice(0, 300),
  }
}

for (const { groupName, model } of lines) {
  console.log(`\n== ${groupName} / ${model}`)
  for (const withKey of [false, true]) {
    const nonce = randomUUID()
    const key = withKey ? `probe-${nonce}` : undefined
    const shots = []
    for (let i = 0; i < 3; i++) {
      const r = await send(model, groupName, prefix(nonce), key)
      shots.push(r)
      if (r.status !== 200) break
      await new Promise((ok) => setTimeout(ok, 1500))
    }
    console.log(`  ${withKey ? '带 key ' : '不带 key'}：` + shots.map((r) => r.status === 200
      ? `${r.status} 输入 ${r.input} 命中 ${r.cached} (${r.ms}ms)`
      : `${r.status} ${r.error}`).join(' | '))
  }
}
