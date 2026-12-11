/*
 * 剧本会话第一发（带全部剧本工具 + 系统提示）单独打几次，看某个底座在这一发上会不会顶输出上限（2026-09-30）。
 * 同一句开场白、同一份系统提示和工具表，直接 converse、不走会话不落库。一发几分钱。
 *
 *   node --env-file-if-exists=.env scripts/probe-screenplay-first.ts <快照目录> <模型 key> [次数] [effort]
 * 快照目录必须在 /tmp 下（这份 import 数据层）。
 */
const [dir, key = '莎莎', timesArg = '3', effortArg] = process.argv.slice(2)
if (!dir || !dir.startsWith('/tmp/')) { console.log('要给 /tmp 下的快照目录'); process.exit(1) }
process.env.DATA_DIR = dir

const { agentList } = await import('../src/db/index.ts')
const { converse } = await import('../src/gateway/llm.ts')
const { SCREENPLAY_TOOLS, screenplayInstructions } = await import('../src/domain/screenplay-agent.ts')
const { compactionProfile } = await import('../src/domain/agent-compaction.ts')

// key = 助手 id 或名字（10-08 起「选择剧本模型」就是后台助手那一批）
const m = agentList().find((a) => a.id === key || a.name === key)
if (!m) { console.log('没有这位助手', key); process.exit(1) }
const text = '写一个一分钟的原创短剧：深夜便利店里，值夜班的老店员把最后一个热包子让给了冻得发抖的小学徒理发师，第二天清晨理发师带着剪刀来给他理了个头。只要一集。'
const tools = SCREENPLAY_TOOLS.map((t) => ({ name: t.name, description: t.description, parameters: t.parameters as Record<string, unknown> }))
const max = compactionProfile(m.model, null, m.groupName).maxOutput
for (let i = 1; i <= Number(timesArg); i++) {
  const t0 = Date.now()
  try {
    const r = await converse({
      instructions: screenplayInstructions('create', '莎莎'),
      input: [{ role: 'user', content: [{ type: 'input_text', text }] }],
      tools, maxOutputTokens: max, effort: (effortArg as 'low' | 'minimal') ?? 'low', model: m.model, groupName: m.groupName,
    })
    console.log(`#${i} ${Math.round((Date.now() - t0) / 1000)}s 工具 ${r.calls.map((c) => c.name).join(',') || '无'} 正文 ${r.text.length} 字 输出 ${r.usage.outputTokens} token`)
  } catch (e) {
    console.log(`#${i} ${Math.round((Date.now() - t0) / 1000)}s ✗ ${(e as Error).message.slice(0, 120)}`)
  }
}
process.exit(0)
