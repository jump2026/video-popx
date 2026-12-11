/**
 * 做片会话里编排由系统送进来（10-11 晚），10-17 起只送一次、留在上文（agent.ts 的 playbookOnce）。隔离库、假中转，不花钱。
 *
 * 1. 片里有编排上线以后写过的分镜文件、这条会话一次没装过编排 → 第一发就带着「［系统·做片编排·全文］」：总纲 + 当前阶段那份子规则，
 *    落成历史里的行；末尾一句「［系统·做片编排］」点当前阶段。阶段按文件判：分镜没写全规划核对 → specs/audit.md。
 * 1b. 同一会话再说一句 → 全文从历史里带着、只一份，排在第一句原话前面，前缀跟上一发逐项相同（缓存接得上）；提醒照有。
 * 2. 会话里已经有 Skill 装过的总纲（没被压缩掉）→ 不再送总纲，只送阶段那份。
 * 3. 不在做片的片 → 一个字都不送。
 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
const dir = mkdtempSync('/tmp/popxtv-playbook-inject-')
process.env.DATA_DIR = dir
process.env.LLM_API_KEY = 'local-only'
process.env.LLM_MODEL = 'gpt-5.6-sol'
process.env.LLM_AGENTS = '莎莎:gpt-5.6-sol'
process.env.LLM_AGENT_GROUP = 'auto'
process.env.LLM_RETRY_MAX_ATTEMPTS = '1'
const originalFetch = globalThis.fetch
const bodies: any[] = []
globalThis.fetch = async (url, init) => {
  if (String(url).endsWith('/api/pricing')) return Response.json({ data: [{ model_name: 'gpt-5.6-sol', model_ratio: 1, completion_ratio: 1, cache_ratio: 1, create_cache_ratio: 1, tags: '372K', enable_groups: ['auto'] }], group_ratio: { auto: 1 } })
  if (String(url).endsWith('/api/status')) return Response.json({ data: { quota_per_unit: 1, price: 1 } })
  if (!String(url).endsWith('/responses')) return new Response('offline', { status: 503 })
  bodies.push(JSON.parse(String(init?.body)))
  return Response.json({ status: 'completed', output: [{ type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: '好。' }] }] })
}
const { users, films, agentSessions, agentMessages, agentFiles, db } = await import('../src/db/index.ts')
const { runAgent } = await import('../src/domain/agent.ts')
const user = users.upsert({ sub: 'inj', username: 'inj', name: 't', picture: '' }, '')
const ctxOf = (filmId: string) => {
  const session = agentSessions.create(user.sub, filmId, 'inj', 'gpt-5.6-sol', 'auto')
  return { user, session, emit: () => {}, signal: new AbortController().signal, gate: () => ({ ok: true }) }
}
const texts = (body: any): string[] => (body.input as any[]).flatMap((i) => Array.isArray(i.content) ? i.content : [])
  .map((c: any) => String(c.text ?? ''))
const injected = (body: any): string => texts(body).find((t) => t.startsWith('［系统·做片编排］')) ?? ''
const full = (body: any): string[] => texts(body).filter((t) => t.startsWith('［系统·做片编排·全文］'))
try {
  const prod = films.create({ title: '样片', ownerSub: user.sub })
  agentFiles.write(prod.id, 'story_boards/样片/board_01.md', '# 游标: 0/1\n### 分镜1\n- 引用锚点：C01、SC01\n- 预估时长：6 秒\n- 续镜标记：无\n')

  /* 1 */
  const a = ctxOf(prod.id)
  await runAgent(a as any, '接着做视频', {})
  const b1 = bodies.at(-1)
  const first = injected(b1)
  assert.ok(first, 'Stage reminder at the end of the turn')
  assert.match(first, /规划核对没写全/)
  assert.match(first, /specs\/audit\.md/, 'Stage: board written, audit missing → audit.md')
  assert.ok(first.length < 600, 'The per-turn reminder stays short')
  const f1 = full(b1)
  assert.equal(f1.length, 2, 'Main playbook + stage spec, sent in full without the model loading it')
  assert.match(f1[0]!, /=== 编排总纲 popxtv\/video-production ===/)
  assert.match(f1[1]!, /=== 子规则 specs\/audit\.md ===/)
  const rows = agentMessages.list(a.session.id).filter((m) => m.text.startsWith('［系统］已送入做片编排'))
  assert.equal(rows.length, 2, 'Persisted as history rows')
  const in1 = b1.input as any[]
  assert.equal(in1.at(-1).content[0].text, '接着做视频', "The user's words stay last")

  /* 1b */
  await runAgent(a as any, '继续', {})
  const b2 = bodies.at(-1)
  assert.equal(full(b2).length, 2, 'Full text comes from history, once')
  assert.match(injected(b2), /规划核对没写全/, 'Reminder every turn')
  assert.equal(agentMessages.list(a.session.id).filter((m) => m.text.startsWith('［系统］已送入做片编排')).length, 2, 'Not written again')
  const fullAt = in1.findIndex((i) => String(i.content?.[0]?.text ?? '').startsWith('［系统·做片编排·全文］'))
  const prefix = in1.slice(0, fullAt + 2)
  assert.deepEqual((b2.input as any[]).slice(0, prefix.length), prefix, 'Same prefix as the last request (cache can reach past the rules)')
  assert.equal((b2.input as any[])[prefix.length].content[0].text, '接着做视频', 'Rules sit before the earlier user message, as they did in that request')

  /* 2 */
  const b = ctxOf(prod.id)
  agentMessages.add(b.session.id, 'tool', 'Skill → {"name":"popxtv/video-production","content":"# 视频制作编排"}')
  await runAgent(b as any, '继续', {})
  const second = full(bodies.at(-1)).join('\n')
  assert.doesNotMatch(second, /=== 编排总纲/, 'Main playbook already in context is not sent again')
  assert.match(second, /=== 子规则 specs\/audit\.md ===/)

  /* 3 */
  const plain = films.create({ title: '海报', ownerSub: user.sub })
  await runAgent(ctxOf(plain.id) as any, '这张海报换成雪天', {})
  assert.equal(injected(bodies.at(-1)), '', 'Films not in production get nothing')
  assert.equal(full(bodies.at(-1)).length, 0)
  console.log('PASS: playbook sent once into history in production films (stage spec by files), prefix-stable, reminder per turn, absent elsewhere')
} finally {
  globalThis.fetch = originalFetch
  db.close()
  rmSync(dir, { recursive: true, force: true })
}
