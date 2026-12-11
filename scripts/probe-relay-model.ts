/**
 * 中转价目表里某几个型号长什么样：有哪几行、倍率、开在哪些分组、tags 里报不报窗口。
 * 只 GET /api/pricing 和 /api/status，不发任何对话请求，一分钱不花。令牌走 config，不进命令行。
 *
 *   node --env-file-if-exists=.env scripts/probe-relay-model.ts 'deepseek-v4|seed-2-1'
 */
import { config } from '../src/config.ts'

const pat = new RegExp(process.argv[2] || 'deepseek-v4|seed-2-1|seed-2\\.1', 'i')
const base = config.llm.baseUrl.replace(/\/v1\/?$/, '')
const h = { Authorization: 'Bearer ' + config.llm.apiKey }
const pr = await (await fetch(base + '/api/pricing', { headers: h })).json() as {
  data: Record<string, unknown>[]; group_ratio: Record<string, number>; usable_group?: Record<string, string>
}
console.log('分组倍率', pr.group_ratio)
if (pr.usable_group) console.log('可用分组', pr.usable_group)
const rows = pr.data.filter((r) => pat.test(String(r.model_name)))
console.log(`价目表共 ${pr.data.length} 行，匹配 ${rows.length} 行：`)
for (const r of rows) {
  const pick = ['model_name', 'model_ratio', 'completion_ratio', 'enable_groups', 'tags', 'quota_type', 'model_price', 'vendor_id', 'supported_endpoint_types', 'description']
  const o: Record<string, unknown> = {}
  for (const k of pick) if (r[k] !== undefined && r[k] !== null && r[k] !== '') o[k] = r[k]
  console.log(' ', JSON.stringify(o))
}
const st = await (await fetch(base + '/api/status', { headers: h })).json() as { data?: Record<string, unknown> }
console.log('quota_per_unit', st.data?.quota_per_unit, 'price(元/unit)', st.data?.price)
