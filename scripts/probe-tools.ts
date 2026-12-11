/**
 * **拿全部 Agent 工具，对指定模型真打一发**，看它接不接得住。
 *
 * 为什么和 `check-tools.ts` 分开：那个是**静态**闸，照 strict 的三条规矩扫 schema 文本，
 * 一个请求都不发。可它自己的注释里写着「只有真发一次带全部工具的请求才会暴露」——
 * 那句话描述的是 2026-08-15 的**故障现场**，不是它的实现。这个缺口由这份脚本补。
 *
 * 它能查出静态闸查不出的三类事：
 *
 * 1. **这个模型认不认 `/v1/responses`。** 我们的 `converse()` 走的是 OpenAI 专有的
 *    Responses 协议（`input[]` / `output[]` / `function_call`），不是通用的
 *    `/v1/chat/completions`。中转把一个模型挂上来，不等于它在这条协议上通。
 *    「模型能用」和「模型能当我们的 Agent 主脑」是两件事，差别就在这儿。
 * 2. **strict 整包校验过不过。** 36 件一起送，坏一件整次被拒 —— 静态闸只保证我们
 *    这边写得合规矩，保证不了上游对某个模型的实现同样宽容。
 * 3. **它会不会真去调工具。** 有的模型 schema 收得下，却当没看见，直接开口答话。
 *    那样的模型接进来，症状是「莎莎什么都不干，只会聊天」。
 *
 * 用法（模型名从命令行给，一个都不写死 —— 部署环境挂了哪些是网关说了算）：
 *
 *     node scripts/probe-tools.ts gpt-5.6-sol claude-sonnet-5
 *
 * `.env` 由脚本自己加载（下面那行 `loadEnvFile`），不走 `--env-file-if-exists`。
 * 效果一样，少一个命令行参数 —— 诊断脚本经常被人从别处复制着跑，
 * 掉了那个参数的症状是「缺少环境变量 LLM_API_KEY」，看着像配置坏了。
 *
 * **花钱说明**：以工具调用收尾的那一轮中转不记账（`llm.ts` §converse 实测 2），
 * 所以正常路径基本免费；模型若不调工具而是直接答话，那一发按普通问答计费，
 * 这里把 `max_output_tokens` 压到 600 兜底。它**不生成任何图片视频**。
 */
try { process.loadEnvFile('.env') } catch { /* 没有 .env 就走环境里已有的，和 --env-file-if-exists 一个意思 */ }

const { config } = await import('../src/config.ts')
const { AGENT_TOOLS } = await import('../src/domain/agent.ts')

const models = process.argv.slice(2)
if (!models.length) {
  console.error('要测哪几个模型？例：node --env-file-if-exists=.env scripts/probe-tools.ts claude-sonnet-5')
  process.exit(1)
}

const tools = AGENT_TOOLS.map((t) => ({
  type: 'function',
  name: t.name,
  description: t.description,
  parameters: t.parameters,
  strict: t.strict ?? true,
}))

console.log(`${tools.length} 件工具，逐个模型打一发 ${config.llm.baseUrl}/responses\n`)

for (const model of models) {
  const t0 = Date.now()
  const secs = () => ((Date.now() - t0) / 1000).toFixed(1) + 's'
  try {
    const r = await fetch(`${config.llm.baseUrl}/responses`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${config.llm.apiKey}` },
      body: JSON.stringify({
        model,
        max_output_tokens: 600,
        tools,
        tool_choice: 'auto',
        instructions: '你是画布助手莎莎。用户问什么，就调对应的工具去查，别凭空回答。',
        input: [{ role: 'user', content: '画布上现在有几个节点？' }],
      }),
    })
    const txt = await r.text()
    let j: Record<string, any> | null = null
    try { j = JSON.parse(txt) } catch { /* 非 JSON（HTML 错误页之类）走下面的原文分支 */ }

    if (!r.ok || j?.error) {
      const msg = String(j?.error?.message ?? txt).replace(/\s+/g, ' ').slice(0, 240)
      console.log(`✗ ${model}  HTTP ${r.status}  ${secs()}\n    ${msg}\n`)
      continue
    }

    const out = (j?.output ?? []) as Record<string, any>[]
    const call = out.find((o) => o.type === 'function_call')
    const u = j?.usage
    console.log(`${call ? '✓' : '△'} ${model}  ${secs()}  output=[${out.map((o) => o.type).join('+') || '空'}]`)
    console.log(call
      ? `    调了工具：${call.name}  ${String(call.arguments).replace(/\s+/g, ' ').slice(0, 90)}`
      : `    **没调工具**，直接答话：${String(j?.output_text ?? '').replace(/\s+/g, ' ').slice(0, 90)}`)
    console.log(`    记账：in=${u?.input_tokens ?? '无'} out=${u?.output_tokens ?? '无'}\n`)
  } catch (e) {
    console.log(`✗ ${model}  ${secs()}  ${String((e as Error).message).slice(0, 200)}\n`)
  }
}
