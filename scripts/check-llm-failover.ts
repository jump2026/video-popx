/**
 * 换线路那道闸。守两件事，第二件是**钱**。
 *
 * 1. 一条线连挂几发就真的换到另一条，而且**不退避、立刻试** ——
 *    一整个分组的渠道池塌掉时（2026-08-25 那 48 条 `No available channel … under group auto`
 *    就是），在原地等 2/4/8/16/30 秒只是把十分钟填满。
 * 2. **换线不能让用户多花钱。** `pricing()` 在重试圈内、按分组取 `groupRatio`，
 *    那个数直接乘进 `costYuan`，再乘 `pointsPerYuan` 就是账单。我们手上三个分组的倍率
 *    差 6.7 倍（auto 1.0 / default 1.0 / 高可用 0.15），「往贵的换」等于让用户
 *    替我们的线路故障买单 —— 不会报错、不会崩，只在月底的账上多一截。
 *
 * 最容易被改回去的是 `pickCheaperGroup` 里 `<= cap` 那一条：拿掉之后功能看着「更强」
 * （永远有线可换），代价全落在用户身上。判据写在 `llm.ts` 那个函数的注释里。
 */
import { strict as assert } from 'node:assert'
import { createServer } from 'node:http'

let bad = 0
const check = (ok: boolean, what: string) => {
  if (!ok) { console.error(`✗ ${what}`); bad++ } else console.log(`✓ ${what}`)
}

/* ── 一、挑线路的规则（纯函数，不联网） ─────────────────────────────── */

/* 2026-09-16 从中转 /api/pricing 实取的真倍率，别改成整数凑方便 */
const R = new Map(Object.entries({
  特惠: 0.03, 高性价比: 0.1, 高可用: 0.15, 二折模型: 0.2, 三折模型: 0.3,
  四折模型: 0.4, 半价模型: 0.5, 六折模型: 0.6, 八折模型: 0.8, auto: 1.0, default: 1.0,
}))
/* 我们真正持有令牌的那三个（config.llm.agentGroupKeys 的现状） */
const HELD = ['auto', 'default', '高可用']

const server = createServer(async (req, res) => {
  const key = String(req.headers.authorization ?? '')
  if (req.url === '/api/pricing') {
    res.setHeader('content-type', 'application/json')
    return res.end(JSON.stringify({
      data: [{ model_name: 'gpt-5.6-sol', model_ratio: 1, completion_ratio: 1, cache_ratio: 1, create_cache_ratio: 1, tags: 'Reasoning,Tools,372K' }],
      /* 两个分组的倍率都报出来 —— 护栏就是靠这张表算的，表是空的就一条都不换 */
      group_ratio: { auto: 1, 高可用: 0.15 },
    }))
  }
  if (req.url === '/api/status') {
    res.setHeader('content-type', 'application/json')
    return res.end(JSON.stringify({ data: { quota_per_unit: 500000, price: 7.3 } }))
  }
  if (req.url !== '/v1/responses') { res.statusCode = 404; return res.end() }
  for await (const _ of req) void _
  /* auto 那把令牌代表「整个分组的池子塌了」，永远 502；高可用那把是好的 */
  if (key.includes('auto-key')) {
    autoHits++
    res.statusCode = 502
    res.setHeader('content-type', 'application/json')
    return res.end(JSON.stringify({ error: { message: 'No available channel for model gpt-5.6-sol under group auto' } }))
  }
  highHits++
  res.setHeader('content-type', 'text/event-stream')
  res.write('data: ' + JSON.stringify({ type: 'response.completed', response: {
    status: 'completed',
    output: [{ type: 'message', content: [{ type: 'output_text', text: '换过来了' }] }],
    usage: { input_tokens: 10, output_tokens: 2 },
  } }) + '\n\n')
  res.end('data: [DONE]\n\n')
})
let autoHits = 0
let highHits = 0

await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
const { port } = server.address() as { port: number }

/* 环境必须在 import llm.ts 之前摆好：那几个阈值是模块加载时读的 */
process.env.LLM_BASE_URL = `http://127.0.0.1:${port}/v1`
process.env.LLM_AGENT_GROUP = 'auto'
process.env.LLM_API_KEY = 'auto-key'
process.env.LLM_HIGH_API_KEY = 'high-key'
delete process.env.LLM_DEFAULT_API_KEY
delete process.env.LLM_VALUE_API_KEY
delete process.env.LLM_SPECIAL_API_KEY
delete process.env.LLM_GROUP_KEY_ENVS
delete process.env.POPX_API_KEY
delete process.env.ANTHROPIC_BASE_URL
process.env.LLM_MODEL = 'gpt-5.6-sol'
process.env.LLM_RETRY_MAX_ATTEMPTS = '6'
process.env.LLM_RETRY_TOTAL_MS = '60000'
process.env.LLM_RETRY_BASE_DELAY_MS = '10'
process.env.LLM_ATTEMPT_TIMEOUT_MS = '2000'
process.env.POINTS_PER_YUAN = '10'

const { pickCheaperGroup, respond } = await import('../src/gateway/llm.ts')

/* 1. 贵→便宜：换，而且挑最便宜的 */
check(pickCheaperGroup('default', HELD, R) === '高可用', 'default(1.0) 挂了换到高可用(0.15)')
check(pickCheaperGroup('auto', HELD, R) === '高可用', 'auto(1.0) 挂了换到高可用(0.15)')

/* 2. 已经是最便宜的：不换。宁可原地重试，也不能按 6.7 倍收费 */
check(pickCheaperGroup('高可用', HELD, R) === undefined,
  '高可用(0.15) 挂了不往 auto/default(1.0) 换 —— 那是让用户替线路故障买单')

/* 3. 同价可以换（换的是渠道池，不是价钱） */
check(pickCheaperGroup('auto', HELD, R, new Set(['auto', '高可用'])) === 'default',
  '高可用也试过了之后，同价的 default 可以换')

/* 4. 倍率表空的（进程刚起、pricing 还没成功过一次）：一条都不换 */
check(pickCheaperGroup('default', HELD, new Map()) === undefined,
  '认不出倍率时不换 —— 没有护栏就不动手')
check(pickCheaperGroup('default', HELD, new Map([['default', 1]])) === undefined,
  '只认得出主线路的倍率、认不出候选的，也不换')

/* 5. 试过的不再试，否则会在两条线之间来回蹦 */
check(pickCheaperGroup('default', HELD, R, new Set(['default', '高可用'])) !== '高可用',
  '已经试过的分组不再挑第二次')

/* 6. 排序真的按倍率，不是按 Object.keys 的顺序 */
check(pickCheaperGroup('default', ['auto', '二折模型', '高可用', 'default'], R) === '高可用',
  '多个候选时挑倍率最低的那个（高可用 0.15 < 二折模型 0.2）')

/* 7. 主线路是 auto、这个型号被中转转进特惠（0.03）：比的是 0.03 不是 auto 的 1（2026-10-14 opus-5.5） */
check(pickCheaperGroup('auto', HELD, R, new Set(['auto']), 0.03) === undefined,
  'auto 实际按特惠 0.03 收时，高可用 0.15 / default 1 都更贵，不换')
check(pickCheaperGroup('auto', HELD, R, new Set(['auto']), 1) === '高可用',
  'auto 实际按 default 1 收时（doubao），照旧换到更便宜的高可用')

/* ── 二、整条路真跑一遍：auto 的池子塌了，自己换到高可用并跑成 ────────── */
try {
  const began = Date.now()
  const r = await respond({ model: 'gpt-5.6-sol', groupName: 'auto', text: '试一下', maxOutputTokens: 100 })
  assert.equal(r.text, '换过来了')
  check(r.timing.routeGroup === '高可用', `真的换到了高可用（实收线路「${r.timing.routeGroup}」）`)
  check(autoHits === 2, `在塌掉的 auto 上只试了 ${autoHits} 发就换线（LLM_ROUTE_FAILS=2）`)
  check(highHits === 1, '换过去第一发就跑成了')
  check(r.timing.attempts === 3, `一共发了 ${r.timing.attempts} 发（2 发 auto + 1 发高可用）`)
  /* 换线那一步不退避是这件事的全部价值：真等满 2+4 秒就说明白等了 */
  check(r.timing.latencyMs < 1000, `全程 ${r.timing.latencyMs}ms，换线那一步没有退避等待`)
  check(Date.now() - began < 2000, '整体没被退避拖住')
  /* 价按跑成的那条线取：0.15 而不是 1.0，否则就是拿贵的价记便宜的账 */
  check(r.pricing.groupRatio === 0.15, `记账用的是高可用的倍率 ${r.pricing.groupRatio}，不是 auto 的 1`)
} catch (e) {
  check(false, `真跑一遍失败：${e instanceof Error ? e.message : String(e)}`)
}

/* ── 三、**不传分组**的那条路（拉片 / 剧本 / 提示词扩写）也得会换线 ──────
 *
 * 2026-09-16 之前它是被排除在外的：名字取 priceGroup、令牌取 LLM_API_KEY，
 * 两者本来就对不上，在上面换线会把账算乱。量出 LLM_API_KEY 真的绑在 auto 上之后
 * 那个错位拆了，这条路现在跟 LLM_AGENT_GROUP 走，于是和画布 Agent 同样享有换线。
 */
autoHits = 0
highHits = 0
try {
  const r = await respond({ model: 'gpt-5.6-sol', text: '试一下', maxOutputTokens: 100 })
  check(r.text === '换过来了', '不传分组也跑成了')
  check(r.timing.routeGroup === '高可用', `不传分组也换到了高可用（实收线路「${r.timing.routeGroup}」）`)
  check(autoHits === 2 && highHits === 1, `默认线路 auto 上试了 ${autoHits} 发就换，换过去 ${highHits} 发跑成`)
  check(r.pricing.groupRatio === 0.15, `记账倍率跟着实际线路走：${r.pricing.groupRatio}`)
} catch (e) {
  check(false, `不传分组那条路失败：${e instanceof Error ? e.message : String(e)}`)
}

server.close()
console.log(bad ? `\n${bad} 项不合格` : '\n换线路：全部通过')
process.exit(bad ? 1 : 0)
