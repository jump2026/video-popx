/**
 * /mcp 的 P1 工具（2026-10-12：P1a 只读 12 件、P1b 写卡与生成 12 件、P1c 交给画布助手 7 件）。
 * 真起一份服务（临时库 + 假对话底座；生成网关和云存储指到死端口），不联网、不花钱：
 *
 * 只读：选定项目回 projectContext，别的授权拿去用不了；按名字找卡、同名报候选；快照翻页带 revision，项目改过就拒；
 *       媒体链接带签名能下，篡改 / 换文件 / 授权撤了都 401。
 * 写卡：幂等键重发回原回执、换参数就拒；建卡连线、改卡（改名 / 参数合并 / 断线）、分组建 / 收 / 读、删卡、不删分组；
 *       生成提交后任务号立刻进回执，同一个键重发只等同一单（网关是死的，任务落到 failed，产物行不多出一条）；
 *       长工具走 SSE（有心跳头、最后一条是结果）；上传票 → 签名分片 → 完成拿 file_ref，篡改片数 401。
 * 权限：只读授权调写入工具报错，签名头打写入路由 403。
 * 委托：run_agent 后台跑、立刻回 runId；状态里有她的提问和 toolCallId；答错题号拒、答对转过去；同一个键重发认回原来那次。
 */
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { createHmac, randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { createServer as netServer } from 'node:net'
import { setTimeout as delay } from 'node:timers/promises'
import { DatabaseSync } from 'node:sqlite'
import { deflateSync } from 'node:zlib'

const dir = mkdtempSync('/tmp/popxtv-mcp-tools-')
const port = await new Promise<number>((ok) => { const s = netServer().listen(0, () => { const p = (s.address() as any).port; s.close(() => ok(p)) }) })
const SECRET = randomBytes(24).toString('base64url')

/* 假的对话底座：默认回一句话；replies 里排了什么就先回什么 */
let replies: (() => unknown[])[] = []
let llmCalls = 0
const llm = createServer(async (req, res) => {
  for await (const _ of req) { /* drain */ }
  const url = req.url ?? ''
  res.setHeader('content-type', 'application/json')
  if (url.endsWith('/api/pricing')) return res.end(JSON.stringify({ data: [{ model_name: 'gpt-5.6-sol', model_ratio: 1, completion_ratio: 1, cache_ratio: 1, create_cache_ratio: 1, tags: '372K', enable_groups: ['auto'] }], group_ratio: { auto: 1 } }))
  if (url.endsWith('/api/status')) return res.end(JSON.stringify({ data: { quota_per_unit: 1, price: 1 } }))
  if (!url.endsWith('/responses')) { res.statusCode = 503; return res.end('offline') }
  llmCalls++
  await delay(200)
  const out = (replies.shift() ?? (() => [{ type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: '好，画布我看过了。' }] }]))()
  res.end(JSON.stringify({ status: 'completed', output: out, usage: { input_tokens: 10, output_tokens: 5 } }))
})
llm.listen(0, '127.0.0.1')
await once(llm, 'listening')
const llmPort = (llm.address() as { port: number }).port

process.env.DATA_DIR = dir
const { users, films, sessions, agentGrants, db } = await import('../src/db/index.ts')
const { MCP_SCOPES } = await import('../src/mcp/scopes.ts')
users.upsert({ sub: 'mcp-tools', username: 'mcptools', name: '工具测试', picture: '' }, 'owner')
db.prepare('UPDATE users SET welcomedAt=?').run(Date.now())
users.setBilling('mcp-tools', 'credits'); users.addCredits('mcp-tools', 100)
const film = films.create({ title: '雨夜', ownerSub: 'mcp-tools' })
const cookie = 'pop_sid=' + sessions.create('mcp-tools')
const full = agentGrants.create('mcp-tools', '测试AI', [...MCP_SCOPES])
const other = agentGrants.create('mcp-tools', '另一个AI', [...MCP_SCOPES])
const readOnly = agentGrants.create('mcp-tools', '只读AI', ['popxtv:account:read', 'popxtv:project:read'])
db.close()

const DEAD = 'http://127.0.0.1:1'
const server = spawn(process.execPath, ['--env-file-if-exists=.env', 'src/server.ts'], {
  env: {
    ...process.env, DATA_DIR: dir, HOST: '127.0.0.1', PORT: String(port), POPX_SIGNING_SECRET: SECRET,
    POPX_API_BASE: DEAD, POPX_OPEN_STORAGE_BASE_URL: DEAD, HTTPS_PROXY: '', HTTP_PROXY: '', MCP_CALLS_PER_MINUTE: '1000',
    LLM_BASE_URL: `http://127.0.0.1:${llmPort}/v1`, LLM_API_KEY: 'local-only', LLM_MODEL: 'gpt-5.6-sol', LLM_AGENTS: '莎莎:gpt-5.6-sol', LLM_AGENT_GROUP: 'auto', LLM_RETRY_MAX_ATTEMPTS: '1',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
})
let log = ''
server.stdout.on('data', (x) => { log += x }); server.stderr.on('data', (x) => { log += x })
const base = `http://127.0.0.1:${port}`

const rpc = async (cred: string, name: string, args: unknown = {}, sse = false) => {
  const r = await fetch(base + '/mcp', { method: 'POST', headers: { authorization: 'Bearer ' + cred, 'content-type': 'application/json', accept: sse ? 'application/json, text/event-stream' : 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })
  const text = await r.text()
  const isSse = (r.headers.get('content-type') ?? '').includes('event-stream')
  const msg = isSse ? text.split('\n\n').filter((b) => b.includes('data: ')).map((b) => JSON.parse(b.slice(b.indexOf('data: ') + 6))).find((m) => 'id' in m) : JSON.parse(text)
  const res = msg.result
  return { isError: res.isError === true, text: res.content[0].text as string, data: res.structuredContent as any, content: res.content as any[], sse: isSse, raw: text }
}
const call = (name: string, args: unknown = {}, sse = false) => rpc(full.secret, name, args, sse)
const must = async (name: string, args: unknown = {}, sse = false) => { const r = await call(name, args, sse); assert.ok(!r.isError, name + ': ' + r.text); return r.data }
const refuse = async (name: string, args: unknown, re: RegExp) => { const r = await call(name, args); assert.ok(r.isError, name + ' should fail'); assert.match(r.text, re); return r }
const png = (w: number, h: number) => {
  const raw = Buffer.alloc((w * 3 + 1) * h)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const o = y * (w * 3 + 1) + 1 + x * 3; raw[o] = 180; raw[o + 1] = y % 256; raw[o + 2] = x % 256 }
  const crcT = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0 })
  const crc = (b: Buffer) => { let r = 0xffffffff; for (const x of b) r = crcT[(r ^ x) & 255]! ^ (r >>> 8); return (r ^ 0xffffffff) >>> 0 }
  const chunk = (t: string, d: Buffer) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]) }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}

try {
  for (let i = 0; i < 150; i++) { try { await fetch(base + '/api/release'); break } catch { await delay(200) } }
  const list = await (await fetch(base + '/mcp', { method: 'POST', headers: { authorization: 'Bearer ' + full.secret, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) })).json() as any
  const names = list.result.tools.map((t: any) => t.name)
  assert.equal(names.length, new Set(names).size)
  for (const n of ['project_list', 'read_node', 'get_project_snapshot', 'inspect_media', 'create_node', 'generate_video', 'upload_ticket', 'show_generation_result', 'run_agent', 'answer_agent_questions', 'ask_followup_questions']) assert.ok(names.includes(n), n)
  // 10-11 用户定的不做，10-14 改口要做：共 48 件；只读那一档就能用（规则和真路由验证见 check-agent-recommend-video / probe-recommend-video-http）
  const rec = list.result.tools.find((t: any) => t.name === 'recommend_video_models')
  assert.ok(rec && rec.annotations?.readOnlyHint === true && rec.inputSchema.required?.includes('task'), 'recommend_video_models: read-only, task required (user asked for it 10-14)')
  // 48 件 + 剧本卡三件（10-20 补：skill.md 那条入口一直有，三入口对齐）
  // + 公共资源库两件（10-24：画布助手 public_library、CLI pop library、skill.md 都有，三入口对齐）
  // + make_3d_asset（10-27：一次做一个 3D 资产，画布助手 make_3d_asset、CLI pop make3d、skill.md POST /api/model3d/make 都有，三入口对齐）
  // + import_from_link（10-28：从链接导入素材，画布助手 import_from_link、CLI pop media import、skill.md POST /api/films/:id/link-jobs 都有，三入口对齐）
  assert.equal(names.length, 55, '48 + 剧本卡 3 + search_library / place_library + make_3d_asset + import_from_link')
  for (const n of ['read_screenplay', 'read_screenplay_file', 'write_screenplay_file', 'search_library', 'place_library', 'make_3d_asset', 'import_from_link']) assert.ok(names.includes(n), n)
  assert.ok(list.result.tools.find((t: any) => t.name === 'search_library')?.annotations?.readOnlyHint === true, 'search_library 是只读档')
  for (const t of list.result.tools) assert.ok(t.description.length > 10 && t.description.length <= 2048, t.name)

  /* ── 上传：票 → 签名分片 → 完成 ── */
  const img = png(640, 400)
  const ticket = await must('upload_ticket', { file_name: '参考图.png', file_size: img.length, part_size: 1_048_576 })
  assert.equal(ticket.total_parts, 1)
  const partUrl = ticket.parts[0].url as string
  assert.equal((await fetch(partUrl.replace('total=1', 'total=2'), { method: 'POST', body: img })).status, 401, 'Tampered part count is refused')
  const up = await (await fetch(partUrl, { method: 'POST', headers: { 'content-type': 'application/octet-stream', 'x-filename': 'ref.png' }, body: img })).json() as any
  assert.match(up.path, /^uploads\/mcp-tools\//)
  await refuse('upload_complete', { path: 'uploads/someone-else/x.png', upload_id: ticket.upload_id }, /path 不对/)
  const done = await must('upload_complete', { path: up.path, upload_id: ticket.upload_id })
  assert.equal(done.file_ref, up.path)

  /* ── 写卡：幂等、建卡连线、改卡、分组、删卡 ── */
  const P = { projectId: film.id }
  const created = await must('create_project', { name: '第二部', idempotencyKey: 'proj-key-0001', description: '测试' })
  const again = await must('create_project', { name: '第二部', idempotencyKey: 'proj-key-0001', description: '测试' })
  assert.equal(again.project.projectId, created.project.projectId); assert.equal(again.replayed, true)
  await refuse('create_project', { name: '第三部', idempotencyKey: 'proj-key-0001' }, /幂等键已经用在另一笔/)
  await refuse('create_node', { ...P, name: 'x', nodeType: 'text', idempotencyKey: 'short' }, /8–255/)
  const text = await must('create_node', { ...P, name: '角色设定', nodeType: 'text', idempotencyKey: 'node-text-0001', params: { text: '红雨衣的女孩' } }, true)
  const upload = await must('create_node', { ...P, name: '参考', nodeType: 'image', idempotencyKey: 'node-upl-00001', params: {}, data: null })
  await refuse('create_node', { ...P, name: 'bad', nodeType: 'text', idempotencyKey: 'node-bad-00001', data: { run: { status: 'done' } } }, /data 里不能写 run/)
  const pic = await must('create_node', { ...P, name: '女孩定妆', nodeType: 'image', idempotencyKey: 'node-img-00001', prompt: '红雨衣女孩', left: ['角色设定'] })
  assert.equal(pic.node.upstream[0].node.id, text.node.id, 'left wires an incoming edge')
  assert.equal(pic.run, false); assert.ok('quote' in pic)
  const sseRes = await call('create_node', { ...P, name: '女孩定妆', nodeType: 'image', idempotencyKey: 'node-img-00001', prompt: '红雨衣女孩', left: ['角色设定'] }, true)
  assert.ok(sseRes.sse && sseRes.raw.startsWith(': start'), 'Long tools answer over SSE when the client accepts it')
  assert.equal(sseRes.data.replayed, true)
  // 重名的卡服务端自动加后缀（写卡那条路的规矩），按名字找的时候不会撞
  const dup = await must('create_node', { ...P, name: '女孩定妆', nodeType: 'image', idempotencyKey: 'node-img-00002', prompt: '同名第二张' })
  assert.equal(dup.node.name, '女孩定妆 2')
  assert.equal((await must('read_node', { ...P, node: '女孩定妆' })).node.id, pic.node.id)
  const upd = await must('update_node', { ...P, node: pic.node.id, idempotencyKey: 'upd-key-00001', newName: '女孩定妆 v2', params: { aspectRatio: '9:16' }, leftRemove: ['角色设定'] })
  assert.equal(upd.node.name, '女孩定妆 v2'); assert.equal(upd.node.params.aspectRatio, '9:16'); assert.equal(upd.node.params.prompt, '红雨衣女孩', 'params merge, not replace')
  assert.equal(upd.node.upstream.length, 0)
  const grp = await must('manage_group', { ...P, action: 'create', name: '第一场', nodes: ['角色设定', '女孩定妆 v2'], idempotencyKey: 'grp-key-00001' })
  assert.equal(grp.group.members.length, 2)
  // 2026-10-31：走 POST /api/films/:id/groups（和画布 Agent、CLI 同一段）—— 成员排进框里、回包带核对结果，一两张给提醒
  assert.equal(grp.frame.inside, '2/2', JSON.stringify(grp.frame))
  assert.equal(grp.group.layout, 'row', 'New groups of ≤4 cards line up in a row')
  assert.match(grp.hint, /只有 2 张/)
  // 同名再 create 是并进去，不长第二个「第一场」
  const merged = await must('manage_group', { ...P, action: 'create', name: '第一场', nodes: ['女孩定妆 2'], idempotencyKey: 'grp-key-00002' })
  assert.equal(merged.group.id, grp.group.id); assert.equal(merged.group.created, false)
  assert.equal(merged.group.members.length, 3); assert.equal(merged.hint, undefined)
  await must('update_node', { ...P, node: '女孩定妆 2', group: '', idempotencyKey: 'grp-out-00001' })
  const listed = await must('manage_group', { ...P, action: 'list' })
  assert.equal(listed.groups[0].size, 2)
  await refuse('manage_group', { ...P, action: 'create', name: 'x', nodes: ['角色设定'] }, /idempotencyKey/)
  await refuse('delete_node', { ...P, node: '第一场', idempotencyKey: 'del-key-00001' }, /不删分组/)
  const del = await must('delete_node', { ...P, node: upload.node.id, idempotencyKey: 'del-key-00002' })
  assert.equal(del.deleted.id, upload.node.id)

  /* ── 只读：选定、名字、快照翻页和修订号、媒体签名 ── */
  const target = await must('target_project', { projectId: film.id })
  const ctx = target.projectContext as string
  assert.match(ctx, /^pc1\./)
  assert.equal((await must('read_project_context', { projectContext: ctx })).projectId, film.id)
  // 画布 id 也能当 projectId（「项目」就是一张画布）：第二张画布直接选定
  const cv2 = await (await fetch(base + '/api/films/' + film.id + '/canvases', { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ name: '第二张' }) })).json() as any
  const byCanvas = await must('target_project', { projectId: cv2.canvas.id })
  assert.equal(byCanvas.projectId, film.id); assert.equal(byCanvas.canvas.id, cv2.canvas.id)
  await refuse('target_project', { projectId: 'no-such-id' }, /找不到这部片/)
  await refuse('read_project', { projectContext: ctx.slice(0, -2) + 'xx' }, /projectContext 不认识/)
  const stolen = await rpc(other.secret, 'read_project', { projectContext: ctx })
  assert.ok(stolen.isError, 'A context is bound to the grant that got it')
  const sum = await must('read_project', { projectContext: ctx })
  assert.equal(sum.counts.byType.group, 1)
  const nodesView = await must('read_project', { projectContext: ctx, view: 'nodes', group: '第一场' })
  assert.equal(nodesView.nodes.filter((n: any) => n.type !== 'group').length, 2)
  const snap1 = await must('get_project_snapshot', { projectContext: ctx, section: 'graph', limit: 2 })
  assert.equal(snap1.items.length, 2); assert.equal(snap1.hasMore, true)
  const snap2 = await must('get_project_snapshot', { projectContext: ctx, section: 'graph', offset: 2, limit: 2, expectedRevision: snap1.revision })
  assert.equal(snap2.revision, snap1.revision, 'Unchanged project keeps its revision')
  await must('update_node', { projectContext: ctx, node: '角色设定', idempotencyKey: 'upd-key-00002', params: { text: '改了' } })
  const stale = await refuse('get_project_snapshot', { projectContext: ctx, section: 'graph', offset: 2, limit: 2, expectedRevision: snap1.revision }, /被改过/)
  assert.notEqual(stale.data.currentRevision, snap1.revision)
  await refuse('update_node', { projectContext: ctx, node: '角色设定', idempotencyKey: 'upd-key-00003', params: { text: '再改' }, expectedRevision: snap1.revision }, /被改过/)

  // 素材卡挂上传的图，读出签名链接
  const upCard = await must('create_node', { projectContext: ctx, name: '上传的参考', nodeType: 'image', idempotencyKey: 'node-up2-00001' })
  const raw = await fetch(base + '/api/films/' + film.id + '/graph', { method: 'POST', headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ ops: [{ op: 'addNode', node: { id: 'upload-node-1', type: 'upload', name: '上传素材', params: { path: done.file_ref } } }] }) })
  assert.equal(raw.status, 200, await raw.text())
  void upCard
  // 经 /mcp 把传上来的图摆上画布：image 卡只给 file_ref、不给 prompt，落成素材卡
  const placed = await must('create_node', { projectContext: ctx, name: '经MCP摆的图', nodeType: 'image', idempotencyKey: 'node-place-001', params: { path: done.file_ref } })
  assert.equal(placed.node.type, 'upload'); assert.equal(placed.node.media.resourceId, done.file_ref)
  const media = await must('read_node', { projectContext: ctx, node: '上传素材' })
  assert.equal(media.node.media.resourceId, done.file_ref); assert.equal(media.node.mediaPersistence.saved, true)
  const url = media.node.media.url as string
  assert.equal((await fetch(url)).status, 200, 'Signed media link downloads without credentials')
  assert.equal((await fetch(url.replace(/ms=[^&]+/, 'ms=forged'))).status, 401)
  assert.equal((await fetch(url.split('?')[0]!)).status, 401, 'Unsigned media still needs a login')
  const browsed = await must('browse_project_media', { projectContext: ctx })
  assert.ok(browsed.items.some((m: any) => m.resourceId === done.file_ref))
  const insp = await must('inspect_media', { projectContext: ctx, node: '上传素材' })
  assert.equal(insp.metadata.kind, 'image')
  const shown = await call('show_generation_result', { projectContext: ctx, node: '上传素材' })
  assert.ok(!shown.isError, shown.text)
  assert.equal(shown.content[1]?.type, 'image', 'The preview is attached as an image block for the AI to look at')

  /* ── 生成：任务号先进回执，重发只等同一单（网关死的，落到失败，不多下单） ── */
  const run1 = await call('create_node', { projectContext: ctx, name: '要跑的图', nodeType: 'image', idempotencyKey: 'run-key-00001', prompt: '雨夜', run: true })
  assert.ok(!run1.isError, run1.text)
  const taskId = run1.data.task.task_id as string
  assert.match(taskId, /^tsk_/)
  assert.ok(['failed', 'succeeded', 'skipped'].includes(run1.data.task.status), 'Ends in a terminal state: ' + run1.data.task.status)
  const arts = () => { const d = new DatabaseSync(dir + '/popxtv.db', { readOnly: true }); const n = Number((d.prepare('SELECT count(*) c FROM artifacts WHERE filmId=?').get(film.id) as { c: number }).c); d.close(); return n }
  const before = arts()
  const run2 = await must('create_node', { projectContext: ctx, name: '要跑的图', nodeType: 'image', idempotencyKey: 'run-key-00001', prompt: '雨夜', run: true })
  assert.equal(run2.task.task_id, taskId, 'Same key → same task'); assert.equal(arts(), before, 'No second order')
  const st = await must('task_status', { project_id: film.id, task_id: taskId })
  assert.equal(st.final, true)
  await refuse('task_status', { project_id: film.id, task_id: 'tsk_nope' }, /找不到任务/)

  /* ── 权限：只读授权 ── */
  const ro = await rpc(readOnly.secret, 'create_node', { ...P, name: 'x', nodeType: 'text', idempotencyKey: 'ro-key-000001' })
  assert.ok(ro.isError && /project:write/.test(ro.text))
  const ts = Date.now()
  const sig = readOnly.grant.id + '.' + ts + '.' + createHmac('sha256', SECRET).update('dispatch\n' + readOnly.grant.id + '\n' + ts).digest('base64url')
  assert.equal((await fetch(base + '/api/films/' + film.id + '/graph', { method: 'POST', headers: { 'x-popx-dispatch': sig, 'content-type': 'application/json' }, body: '{"ops":[]}' })).status, 403)

  /* ── 交给画布助手 ── */
  const started = await must('run_agent', { ...P, message: '看看画布', autoGenerate: false, idempotencyKey: 'agent-key-0001' })
  assert.match(started.runId, /^run_/); assert.equal(started.status, 'running')
  const waitIdle = async (runId: string) => { for (let i = 0; i < 100; i++) { const s = await must('get_agent_status', { runId }); if (s.status !== 'running') return s; await delay(200) } throw new Error('agent never stopped') }
  const idle = await waitIdle(started.runId)
  assert.match(String(idle.reply), /画布我看过了/)
  const calls = llmCalls
  const replay = await must('run_agent', { ...P, message: '看看画布', autoGenerate: false, idempotencyKey: 'agent-key-0001' })
  assert.equal(replay.runId, started.runId); assert.equal(replay.replayed, true)
  await delay(400); assert.equal(llmCalls, calls, 'Replay does not run again')
  replies = [() => [{ type: 'function_call', call_id: 'q1', name: 'ask_human', arguments: JSON.stringify({ question: '竖屏还是横屏？', options: ['竖屏', '横屏'], why: null, questions: null }) }]]
  const turn2 = await must('run_agent', { agentSession: started.agentSession, message: '做一支短片', autoGenerate: false, idempotencyKey: 'agent-key-0002' })
  const asked = await waitIdle(turn2.runId)
  assert.equal(asked.status, 'waiting_for_user')
  const q = asked.pendingQuestion
  assert.equal(q.questions[0].options[1].label, '横屏')
  await refuse('answer_agent_questions', { runId: turn2.runId, toolCallId: 'q_old', feedback: { type: 'single', question: 'x', answer: { key: 'option_0' } } }, /不是她现在在问的/)
  const ans = await must('answer_agent_questions', { runId: turn2.runId, toolCallId: q.toolCallId, feedback: { type: 'multi', answers: { q_0: { key: 'option_1', label: '横屏' } } } })
  assert.equal(ans.sent, '横屏')
  await waitIdle(turn2.runId)
  await refuse('steer_agent_run', { runId: turn2.runId, message: '改竖屏', idempotencyKey: 'steer-key-001' }, /没在跑|停下了/)
  const auto = await rpc(readOnly.secret, 'run_agent', { ...P, message: 'x', autoGenerate: true, idempotencyKey: 'agent-key-0003' })
  assert.ok(auto.isError, 'Read-only grant cannot start the agent')
  const form = await must('ask_followup_questions', { fields: [{ id: 'ratio', label: '画幅', type: 'single', options: [{ id: 'a', label: '竖屏' }, { id: 'b', label: '横屏' }] }] })
  assert.equal(form.questionnaire.fields[0].options.length, 2)

  /* ── P2：脚本卡（建 / 读 / 逐行改 / 连续性）── */
  const sc = await must('create_script_v2', { projectContext: ctx, name: '雨夜分镜', idempotencyKey: 'script-key-001',
    assets: { characters: [{ id: 'char-1', name: '小雨', description: '红雨衣' }], scenes: [{ id: 'scene-1', name: '便利店', description: '雨夜' }] },
    rows: [{ durationSeconds: 4, plotDescription: '小雨走进便利店门口', dialogue: '小雨：好冷。', characters: [{ characterAssetId: 'char-1' }], sceneAssetIds: ['scene-1'] },
      { id: 'drip', durationSeconds: 6, plotDescription: '雨水从伞沿滴落', sceneAssetIds: ['scene-1'] }] })
  assert.equal(sc.rows.length, 2); assert.equal(sc.rows[0].characterIds[0], 'char-1'); assert.equal(sc.rows[0].dialogueLines[0].characterRef, 'char-1')
  await refuse('create_script_v2', { projectContext: ctx, name: 'x', idempotencyKey: 'script-key-002', rows: [{ durationSeconds: 20 }] }, /1 到 15/)
  const ed = await must('edit_script_v2', { projectContext: ctx, node: sc.scriptNodeId, expectedRevision: sc.revision, idempotencyKey: 'script-edit-01',
    operations: [{ op: 'split_shot', shotId: 'drip', atSeconds: 2, newShotId: 'drip-2' }, { op: 'insert_shot', index: 0, shot: { durationSeconds: 3, plotDescription: '招牌闪烁' } }, { op: 'move_shot', shotId: 'drip-2', index: 0 }] })
  assert.deepEqual(ed.rows.map((r: any) => r.durationSeconds), [4, 3, 4, 2]); assert.equal(ed.rows[0].id, 'drip-2'); assert.equal(ed.rows[0].shotNumber, 1)
  await refuse('edit_script_v2', { projectContext: ctx, node: sc.scriptNodeId, expectedRevision: sc.revision, idempotencyKey: 'script-edit-02', operations: [{ op: 'delete_shot', shotId: 'drip' }] }, /被改过/)
  await refuse('edit_script_v2', { projectContext: ctx, node: sc.scriptNodeId, expectedRevision: ed.revision, idempotencyKey: 'script-edit-03', operations: [{ op: 'merge_shots', firstShotId: 'drip', secondShotId: 'drip-2' }] }, /相邻/)
  const cont = await must('check_continuity', { projectContext: ctx, node: sc.scriptNodeId })
  assert.equal(cont.pairs.length, 3); assert.ok(cont.issues.some((x: string) => /设定图/.test(x)), 'Referenced assets without a sheet are reported')

  /* ── 剧本卡（10-20 补：用户的 AI 从 MCP 读不到剧本正文）：目录 / 正文 / 草稿 / 改写 / 越界 ── */
  {
    const w = new DatabaseSync(dir + '/popxtv.db')
    const cid = (w.prepare('SELECT id FROM canvases WHERE filmId=? ORDER BY createdAt LIMIT 1').get(film.id) as { id: string }).id
    const now = Date.now()
    w.prepare('INSERT INTO nodes (id, filmId, type, name, x, y, z, params, data, createdAt, updatedAt, canvasId) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').run(
      'sp-test-0001', film.id, 'screenplay', '雨夜剧本', 0, 900, 1, '{}', JSON.stringify({ type: 'screenplay', script_content: { work_key: 'yuye',
        vfs_paths: [{ name: '故事大纲', paths: ['script/yuye/skeleton.md'] }, { name: '分集剧本', childrens: [{ name: '第一集', paths: ['script/yuye/data/scripts/EP001.md'] }] }] } }), now, now, cid)
    for (const [path, content] of [['script/yuye/skeleton.md', '# 雨夜\n小雨躲雨。'], ['script/yuye/data/scripts/EP001.md', '### 1-1｜便利店 夜 / 内\n△ 小雨推门进来。'],
      ['script/yuye_draft/data/scripts/EP001.md', '### 1-1｜便利店 夜 / 内\n△ 小雨浑身湿透推门进来。']] as const) {
      w.prepare('INSERT INTO agent_files (filmId, path, content, createdAt, updatedAt) VALUES (?,?,?,?,?)').run(film.id, path, content, now, now)
    }
    w.close()
    const sp = await must('read_screenplay', { projectContext: ctx, node: '雨夜剧本' })
    assert.ok(sp.files.some((f: any) => f.path === 'script/yuye/data/scripts/EP001.md'), '目录里有第一集')
    assert.ok(sp.pendingReviews.includes('script/yuye/data/scripts/EP001.md'), '第一集有一份待审的草稿')
    const ep = await must('read_screenplay_file', { projectContext: ctx, node: 'sp-test-0001', path: 'script/yuye/data/scripts/EP001.md' })
    assert.match(ep.content, /小雨推门进来/); assert.match(ep.draftContent, /浑身湿透/)
    await must('write_screenplay_file', { projectContext: ctx, node: 'sp-test-0001', path: 'script/yuye/data/scripts/EP001.md', content: '### 1-1｜便利店 夜 / 内\n△ 小雨收伞进门。', idempotencyKey: 'sp-write-0001' })
    const ep2 = await must('read_screenplay_file', { projectContext: ctx, node: 'sp-test-0001', path: 'script/yuye/data/scripts/EP001.md' })
    assert.match(ep2.content, /收伞进门/, '正本改了'); assert.match(ep2.draftContent, /浑身湿透/, '待审草稿没被动')
    await refuse('read_screenplay_file', { projectContext: ctx, node: 'sp-test-0001', path: 'story_boards/x.md' }, /只能读这部剧本自己的文件/)
    await refuse('read_screenplay', { projectContext: ctx, node: sc.scriptNodeId }, /不是剧本卡.*read_script_v2/)
    await refuse('read_script_v2', { projectContext: ctx, node: 'sp-test-0001' }, /不是脚本卡/)
  }

  /* ── P2：预检（网关是死的：报原因，不建卡）、按 file_ref 查文件 ── */
  const pre = await call('validate_generation_plan', { projectContext: ctx, name: 'x', prompt: 'y', model: 'any', mode: 'auto' })
  assert.ok(pre.isError, 'Preflight reports when the catalog is unreachable')
  const ri = await must('resource_info', { file_ref: done.file_ref })
  assert.equal(ri.kind, 'image'); assert.equal(ri.width, 640); assert.match(ri.url, /ms=/)
  await refuse('resource_info', { file_ref: 'uploads/other/x.png' }, /只认你自己/)

  /* ── P2：导出 + 时间线（本机 ffmpeg 现做两段 2 秒的片子，不花钱）── */
  const mk = (f: string, hz: number) => spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=25:duration=2', '-f', 'lavfi', '-i', 'sine=frequency=' + hz + ':duration=2', '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', f]).status
  assert.equal(mk(dir + '/a.mp4', 440), 0); assert.equal(mk(dir + '/b.mp4', 660), 0)
  const vids: string[] = []
  for (const [i, f] of [dir + '/a.mp4', dir + '/b.mp4'].entries()) {
    const bytes = readFileSync(f)
    const tk = await must('upload_ticket', { file_name: 'v' + i + '.mp4', file_size: bytes.length })
    const got = await (await fetch(tk.parts[0].url, { method: 'POST', body: bytes })).json() as any
    const fin = await must('upload_complete', { path: got.path, upload_id: tk.upload_id })
    const w = await fetch(base + '/api/films/' + film.id + '/graph', { method: 'POST', headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ ops: [{ op: 'addNode', node: { id: 'vid-' + i, type: 'upload', name: '片段' + i, params: { path: fin.file_ref } } }] }) })
    assert.equal(w.status, 200); vids.push('vid-' + i)
  }
  const rd = await must('export_readiness', { project_id: film.id, clips: [{ node_key: vids[0] }, { node_key: vids[1], end_position: 9 }] })
  assert.equal(rd.ready, false, 'Asking for more than the source holds is caught before export')
  const ex1 = await must('export_video', { project_id: film.id, idempotency_key: 'export-key-001', title: '成片测试', clips: vids.map((node_key) => ({ node_key })) })
  assert.equal(ex1.task.status, 'succeeded', JSON.stringify(ex1.task).slice(0, 300))
  const clipId = ex1.task.clipNodeId as string
  const tl = await must('read_timeline', { projectContext: ctx, node: clipId })
  assert.equal(tl.timeline.clips.length, 2)
  const plan = await must('apply_timeline_edit', { projectContext: ctx, node: clipId, operations: [{ op: 'set_transition', rightClipId: tl.timeline.clips[1].id, transition: { type: 'fade', duration: 0.5 } }] })
  assert.equal(plan.mode, 'plan'); assert.equal((await must('read_timeline', { projectContext: ctx, node: clipId })).revision, tl.revision, 'Plan does not write')
  await refuse('apply_timeline_edit', { projectContext: ctx, node: clipId, mode: 'apply', operations: [{ op: 'set_gain', clipId: tl.timeline.clips[0].id, decibel: -3 }] }, /expectedRevision/)
  const app = await must('apply_timeline_edit', { projectContext: ctx, node: clipId, mode: 'apply', expectedRevision: plan.currentRevision, idempotencyKey: 'tl-apply-0001', operations: [{ op: 'set_transition', rightClipId: tl.timeline.clips[1].id, transition: { type: 'fade', duration: 0.5 } }] })
  assert.equal(app.applied, true); assert.notEqual(app.revision, tl.revision)
  const ex2 = await must('export_video', { project_id: film.id, idempotency_key: 'export-key-002', reuse_clip_node_key: clipId, clips: [{ node_key: vids[0], start_position: 0.5, end_position: 1.5 }, { node_key: vids[1] }], video_volume: 0.5 })
  let es = ex2.task
  for (let i = 0; i < 100 && !['succeeded', 'failed'].includes(es.status); i++) { await delay(300); es = await must('export_status', { project_id: film.id, task_id: ex2.task.task_id }) }
  assert.equal(es.status, 'succeeded', JSON.stringify(es).slice(0, 400))
  const outFile = dir + '/' + es.output.resourceId
  const probed = spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', outFile], { encoding: 'utf8' }).stdout.trim()
  assert.ok(Math.abs(Number(probed) - 3) < 0.15, 'Trimmed export is 1s + 2s, got ' + probed)

  /* ── 组套组（2026-10-31）：子组建在父组里、父框包得住；带 group 建卡直接排进组里 ── */
  const kid = await must('manage_group', { ...P, action: 'create', name: '第一场·定妆', parentGroup: '第一场', nodes: ['女孩定妆 2'], idempotencyKey: 'grp-key-00003' })
  assert.equal(kid.group.parentId, grp.group.id)
  const into = await must('create_node', { ...P, name: '定妆 3', nodeType: 'text', group: '第一场·定妆', params: { text: '三' }, idempotencyKey: 'grp-into-0001' })
  const gdb = new DatabaseSync(dir + '/popxtv.db', { readOnly: true })
  assert.equal((gdb.prepare('SELECT parentId FROM nodes WHERE id = ?').get(into.node.id) as any).parentId, kid.group.id)
  const box = (id: string) => gdb.prepare('SELECT x, y, w, h FROM nodes WHERE id = ?').get(id) as { x: number; y: number; w: number; h: number }
  const holds = (o: any, i: any) => i.x >= o.x - 1 && i.y >= o.y - 1 && i.x + (i.w ?? 0) <= o.x + o.w + 1 && i.y + (i.h ?? 0) <= o.y + o.h + 1
  const kidBox = box(kid.group.id), parentBox = box(grp.group.id), cardAt = box(into.node.id)
  gdb.close()
  assert.ok(holds(parentBox, kidBox), 'Parent frame holds the child group: ' + JSON.stringify({ parentBox, kidBox }))
  assert.ok(cardAt.x >= kidBox.x && cardAt.y >= kidBox.y && cardAt.x < kidBox.x + kidBox.w && cardAt.y < kidBox.y + kidBox.h, 'A card created with group lands inside it')

  /* ── 撤销后签名链接也失效 ── */
  const d = new DatabaseSync(dir + '/popxtv.db'); d.prepare('UPDATE agent_grants SET revokedAt=? WHERE id=?').run(Date.now(), full.grant.id); d.close()
  assert.equal((await fetch(url)).status, 401, 'Revoking the grant kills its signed links')

  console.log('PASS: P1 tools over /mcp — upload ticket/chunk/complete, idempotent writes (replay, conflict), create/update/group/delete, ' +
    'context bound to grant, revision-checked paging, signed media (forged/unsigned/revoked 401), preview image block, SSE for long tools, ' +
    'run submits once per key (no second order), read-only grant gated, agent delegation (run, status, question → answer, replay); ' +
    'P2: script card create/edit (split/insert/move, stale revision, adjacency) + continuity, preflight error path, resource_info, ' +
    'export readiness → assemble → timeline plan/apply → trimmed re-export (ffprobe 3.0s)')
} catch (e) {
  console.error(log.split('\n').slice(-40).join('\n'))
  throw e
} finally {
  server.kill('SIGKILL'); llm.close()
  rmSync(dir, { recursive: true, force: true })
}
