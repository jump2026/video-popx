/**
 * 中转「表达式计费」的回归（2026-10-09）：不花钱、不联网，本机假中转。
 *
 * 那天查出来的：中转对一部分型号用 `billing_mode: "tiered_expr"` + `billing_expr` 计费，
 * 那一行的 `model_ratio` 是默认值 37.5、`cache_ratio` 缺省。我们原来只读倍率，
 * 蒂塔（gpt-6.1-sol，高可用）线上 45 发记 178.76 元，按中转实际只该 3.19 元（多 56 倍）。
 *
 * 验四件：
 *   ① 拿中转逐发日志里的真实一发对账：表达式算出的 quota 和日志里一样（561）；
 *   ② 中转价目表当时全部 14 种表达式都编得过，认不得的写法 / 变量 / 函数编不过；
 *   ③ pricing() 读到表达式行就按表达式算，表达式算不了的退回老式倍率（会多算，不会算成 0），老式行照旧；
 *   ④ 悬停价目卡那个「每百万多少元」走同一个口径。
 *
 *   node scripts/check-llm-billing-expr.ts
 */
import { strict as assert } from 'node:assert'
import { createServer } from 'node:http'

const SOL = 'len <= 272000 ? tier("0_272k", p * 2 + cr * 0.1 + cc * 2.5 + c * 10) : tier("272k_plus", p * 4 + cr * 0.2 + cc * 5 + c * 15)'
/** 2026-10-09 中转 /api/pricing 里全部 14 种 billing_expr，原样 */
const ALL = [
  'tier("base", p * 0 + c * 0 + img_o * 1)',
  'tier("base", p * 0.075 + c * 0.2500000000000000125 + cr * 0.015)',
  'tier("base", p * 1.44 + c * 4.52999999999952 + cr * 0.38999999999952)',
  'len <= 272000 ? tier("0_272k", p * 0.1 + cr * 0.01 + cc * 0.125 + c * 0.5) : tier("272k_plus", p * 0.2 + cr * 0.02 + cc * 0.25 + c * 0.75)',
  'tier("standard", p * 5 + cr * 1.25 + img * 8 + img_cr * 2 + c * 30)',
  'tier("base", p * 0.2 + c * 1.2 + cr * 0.02 + cc * 0.25)',
  'tier("base", p * 5 + c * 30 + cr * 0.5 + cc * 6.25)',
  'tier("base", p * 2 + c * 10 + cr * 0.2 + cc * 2.5 + cc1h * 4)',
  SOL,
  'len <= 272000 ? tier("0_272k", p * 2 + cr * 0.2 + cc * 2.5 + c * 10) : tier("272k_plus", p * 4 + cr * 0.4 + cc * 5 + c * 15)',
  'len <= 200000 ? tier("0_200k", p * 2 + c * 6 + cr * 0.5) : tier("200k_plus", p * 4 + c * 12 + cr * 1)',
  'tier("base", p * 5 + c * 25 + cr * 0.5 + cc * 6.25 + cc1h * 10)',
  'tier("base", p * 2 + c * 12 + cr * 0.2 + cc * 2.5)',
  'len <= 272000 ? tier("0_272k", p * 10 + cr * 1 + cc * 12.5 + c * 50) : tier("272k_plus", p * 20 + cr * 2 + cc * 25 + c * 75)',
]

const server = createServer((req, res) => {
  res.setHeader('content-type', 'application/json')
  if (req.url === '/api/status') return res.end(JSON.stringify({ data: { quota_per_unit: 500000, price: 7.3 } }))
  if (req.url === '/api/pricing') {
    return res.end(JSON.stringify({
      group_ratio: { auto: 1, 高可用: 0.15 },
      data: [
        // 照中转那一行原样：倍率是默认值 37.5，真价在表达式里
        { model_name: 'gpt-6.1-sol', model_ratio: 37.5, completion_ratio: 2, billing_mode: 'tiered_expr', billing_expr: SOL },
        // 老式倍率的照旧（豆包 2.1 pro 那一行的数）
        { model_name: 'doubao-seed-2-1-pro-260628', model_ratio: 0.42, completion_ratio: 4.964285714286, cache_ratio: 0.202380952381, create_cache_ratio: 0.003571428571 },
        // 中转哪天写了个我们认不得的表达式：退回老式倍率，不许算成 0
        { model_name: 'future-model', model_ratio: 2, completion_ratio: 3, billing_mode: 'tiered_expr', billing_expr: 'tier("base", p * 2 + audio_x * 9)' },
      ],
    }))
  }
  res.statusCode = 404
  res.end('{}')
})
await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
const address = server.address()
assert(address && typeof address === 'object')
process.env.LLM_BASE_URL = `http://127.0.0.1:${address.port}/v1`
process.env.LLM_API_KEY = 'local-test-only'
process.env.LLM_AGENT_GROUP = 'auto'

let fail = 0
const ok = (cond: unknown, msg: string) => { if (!cond) { fail++; console.log('✗', msg) } else console.log('✓', msg) }
try {
  const { compileBillingExpr, costYuan, pricing, yuanPerMillion } = await import('../src/gateway/llm.ts')

  // ① 中转日志里的真实一发：prompt 62389（命中缓存 61952）、completion 41、高可用 0.15 → quota 561
  const sol = await pricing('gpt-6.1-sol', true, '高可用')
  ok(sol.billingExpr === SOL, 'gpt-6.1-sol 读到了表达式')
  const usage = { inputTokens: 62389, cachedTokens: 61952, cacheWriteTokens: 0, outputTokens: 41 }
  const quota = costYuan(usage, sol) / 7.3 * 500000
  ok(Math.round(quota) === 561, `日志那一发：表达式算出 quota ${quota.toFixed(1)}，中转日志 561`)
  const before = (usage.inputTokens + usage.outputTokens * 2) * 37.5 * 0.15 / 500000 * 7.3
  ok(before / costYuan(usage, sol) > 500, `原来按 37.5 × 缓存不打折算是 ${before.toFixed(3)} 元，现在 ${costYuan(usage, sol).toFixed(4)} 元`)
  // 档位：输入超过 27.2 万换第二档（单价翻倍）
  const big = { inputTokens: 300000, cachedTokens: 0, cacheWriteTokens: 0, outputTokens: 0 }
  ok(Math.abs(costYuan(big, sol) - 300000 * 4 * 0.15 / 1e6 * 7.3) < 1e-9, '输入 30 万落到 272k_plus 那一档')

  // ② 全部 14 种都编得过；认不得的编不过
  ok(ALL.every((e) => { try { compileBillingExpr(e); return true } catch { return false } }), '中转当时全部 14 种表达式都编得过')
  for (const bad of ['tier("base", p * 2 + audio_x * 9)', 'max(p, c)', 'p * 2 +', 'p; process.exit(1)', 'p * 2 ) (']) {
    let threw = false
    try { compileBillingExpr(bad) } catch { threw = true }
    ok(threw, `认不得的「${bad}」编不过`)
  }

  // ②′ 11-02 碰到的两种：gemini-4-argon 有 ai（音频输入）、gpt-5.6-sol 10-26 之后多了 cc12h —— 都按 0 记（同 cc1h），整行不再退回老式倍率
  const gem = compileBillingExpr('tier("standard", p * 2 + cr * 0.1 + ai * 2 + c * 10)')
  ok(gem({ p: 1 }) === 2 && gem({ cr: 1 }) === 0.1 && gem({ c: 1 }) === 10 && gem({ p: 1, ai: 0 }) === 2, 'gemini-4-argon 的式子编得过、ai 缺省 0')
  ok((() => { try { compileBillingExpr('len <= 272000 ? tier("0_272k", p * 4 + cr * 0.4 + cc * 5 + cc12h * 10 + c * 20) : tier("272k_plus", p * 8 + cr * 0.8 + cc * 10 + cc12h * 20 + c * 30)'); return true } catch { return false } })(),
    'gpt-5.6-sol 带 cc12h 的式子编得过')

  // ③ 老式倍率照旧；认不得的表达式退回老式倍率（会多算，不会算成 0）
  const doubao = await pricing('doubao-seed-2-1-pro-260628', true)
  ok(doubao.billingExpr === null, '豆包那一行没有表达式')
  const d = costYuan({ inputTokens: 55560, cachedTokens: 0, cacheWriteTokens: 0, outputTokens: 1654 }, doubao)
  ok(d.toFixed(4) === '0.3910', `豆包一发照老式倍率算：${d.toFixed(4)} 元（中转日志 0.3910）`)
  const fut = await pricing('future-model', true)
  ok(fut.billingExpr === null && costYuan({ inputTokens: 1000, cachedTokens: 0, cacheWriteTokens: 0, outputTokens: 0 }, fut) > 0, '认不得的表达式：退回老式倍率，钱不是 0')

  // ④ 悬停价目卡：每百万多少元
  const r = yuanPerMillion(sol)
  ok(r.input.toFixed(2) === '2.19' && r.cached.toFixed(2) === '0.11' && r.output.toFixed(2) === '10.95', `蒂塔每百万：输入 ${r.input.toFixed(2)} / 缓存 ${r.cached.toFixed(2)} / 输出 ${r.output.toFixed(2)} 元`)
} finally {
  await new Promise<void>((resolve) => server.close(() => resolve()))
}
if (fail) { console.log(`\n✗ ${fail} 项没过`); process.exit(1) }
console.log('\n✓ 中转表达式计费：对账、档位、全部写法、退回老式、价目卡 全过')
