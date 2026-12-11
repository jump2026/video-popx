/**
 * 后台「保存助手」按下去跑的那道探针，单独跑一遍：这条 分组 / 模型 能不能当画布助手的底座。
 * 和 POST /api/admin/agents 用的是同一个 probeAgentModel（两条口同时敲、各 40 秒超时，正门优先）。
 * 会真发一发带全部工具的请求到中转（max 600 tokens，几分钱），不写库、不改助手配置。
 *
 *   node --env-file-if-exists=.env scripts/probe-agent-line.ts auto deepseek-v4-pro
 */
import { probeAgentModel } from '../src/domain/agent.ts'
import { cachedPricing, knownWindow } from '../src/gateway/llm.ts'

const [groupName = 'auto', model = 'deepseek-v4-pro'] = process.argv.slice(2)
console.log(`探 ${groupName} / ${model} …`)
const t0 = Date.now()
const r = await probeAgentModel(model, groupName)
console.log(r.ok ? '✓ 探通' : '✗ 没通', `${Math.round((Date.now() - t0) / 1000)}s`, JSON.stringify(r))
const p = cachedPricing(model, groupName)
if (p) console.log('中转倍率', p.modelRatio, '补全', p.completionRatio, '分组倍率', p.groupRatio, '窗口', p.contextWindow ?? knownWindow(model, groupName))
process.exit(r.ok ? 0 : 1)
