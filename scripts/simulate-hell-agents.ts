/** Isolated, live-model simulation. No image/video bytes are generated.
 * node --env-file-if-exists=.env scripts/simulate-hell-agents.ts
 * Results and the disposable database stay in /tmp/popxtv-hell-*.
 */
import { mkdtempSync, writeFileSync, appendFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { AsyncLocalStorage } from 'node:async_hooks'
import { performance } from 'node:perf_hooks'

const source = new DatabaseSync(join(resolve(process.env.DATA_DIR || 'data'), 'popxtv.db'), { readOnly: true })
const personas = source.prepare('SELECT id,name,groupName,model,wire FROM agent_personas ORDER BY slot').all()
const skillRow = source.prepare("SELECT * FROM skills WHERE name='HELL GRIND' ORDER BY updatedAt DESC LIMIT 1").get()!
source.close()
if (!skillRow || personas.length < 2) throw new Error('Need current HELL GRIND and two configured agents')
const dir = mkdtempSync(join(tmpdir(), 'popxtv-hell-'))
process.env.DATA_DIR = dir
const { config } = await import('../src/config.ts')
const store = await import('../src/db/index.ts')
const { seedBuiltins } = await import('../src/domain/skills.ts')
seedBuiltins()
// Preserve the actual installed rule, including any unpublished local edits.
const keys = Object.keys(skillRow)
store.db.prepare(`INSERT OR REPLACE INTO skills (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`)
  .run(...Object.values(skillRow) as never[])
store.agentPersonas.save(personas as never)
store.users.upsert({ sub: 'hell-simulation', username: 'hell-simulation', name: '模拟测试', picture: '' }, 'hell-simulation')
const user = store.users.get('hell-simulation')!
const { AGENT_TOOLS, runAgent } = await import('../src/domain/agent.ts')
const scope = new AsyncLocalStorage<{ agent: string; step: string; session: string }>()
const rows: any[] = []
const started = performance.now()
const log = (type: string, data: any = {}) => {
  const row = { atMs: +(performance.now() - started).toFixed(2), ...scope.getStore(), type, ...data }
  rows.push(row)
  appendFileSync(join(dir, 'trace.jsonl'), JSON.stringify(row) + '\n')
}
const nativeFetch = globalThis.fetch
const llmOrigin = new URL(config.llm.baseUrl).origin
const generationOrigin = new URL(config.generation.baseUrl).origin
globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input))
  const method = (init?.method || (input instanceof Request ? input.method : 'GET')).toUpperCase()
  const llm = url.origin === llmOrigin && /\/(responses|chat\/completions|pricing|status|models)$/.test(url.pathname)
  const catalogue = url.origin === generationOrigin && method === 'GET' && /\/(models|channels|operations)(\/|$)/.test(url.pathname)
  if (!llm && !catalogue) {
    log('blocked_network', { method, path: url.pathname })
    throw new Error('Simulation denies external generation, uploads and other network writes')
  }
  const body = input instanceof Request ? await input.clone().text() : String(init?.body || '')
  const t = performance.now()
  const main = method === 'POST' && body.includes('list_nodes')
  const parsed = body ? JSON.parse(body) : {}
  log('request', { path: url.pathname, main, bytes: Buffer.byteLength(body),
    toolsBytes: Buffer.byteLength(JSON.stringify(parsed.tools || [])),
    instructionsBytes: Buffer.byteLength(String(parsed.instructions || '')),
    inputBytes: Buffer.byteLength(JSON.stringify(parsed.input || parsed.messages || [])),
    guidance: body.includes('官方指导型 Skill'), image: body.includes('## 图像美术指导'),
    camera: body.includes('## 镜头与动作指导'), acting: body.includes('## 表演指导') })
  try {
    const response = await nativeFetch(input, init)
    log('response_headers', { path: url.pathname, status: response.status, ms: performance.now() - t })
    return response
  } catch (error) { log('network_error', { message: String(error), ms: performance.now() - t }); throw error }
}

async function simulatedNode(id: string, ctx: any) {
  const node = store.nodes.get(id)
  if (!node || node.filmId !== ctx.session.filmId) throw new Error('模拟节点不属于当前影片')
  const video = /video|compose|assemble/.test(node.type)
  const artifact = store.artifacts.create({ nodeId: id, filmId: node.filmId,
    kind: video ? 'video' : 'image', model: 'SIMULATED-NO-MEDIA',
    prompt: String(node.params.prompt || ''), params: { simulated: true }, userId: user.sub })
  store.artifacts.patch(artifact.id, { status: 'completed', points: 0 })
  log('mock_generation', { nodeId: id, kind: artifact.kind, artifactId: artifact.id })
  return { 状态: 'done', 扣了: 0, 产物: artifact.id, 说明: '模拟生成成功；没有真实媒体文件。用户会提供模拟验收反馈。' }
}
for (const tool of AGENT_TOOLS) {
  const original = tool.run
  const mock = tool.spends || /^(assemble_film|edit_crop|edit_subtitle|edit_transition|edit_frames|download_film|collect_pending)$/.test(tool.name)
  if (mock && tool.quote) tool.quote = async () => ({ label: '模拟，不生成媒体', points: 0 })
  tool.run = async (args, ctx) => {
    const t = performance.now()
    log('tool_start', { tool: tool.name, args, simulated: mock })
    try {
      let result: unknown
      if (tool.name === 'run_node') result = await simulatedNode(String(args.nodeId), ctx)
      else if (tool.name === 'run_nodes') result = { 每张: await Promise.all((args.nodeIds as string[]).map((id) => simulatedNode(id, ctx))) }
      else if (tool.name === 'look_at') result = { 模拟: true, 观察: '没有真实媒体；以用户当前反馈为准。不得宣称真正看过图片或视频。' }
      else if (mock) result = { 状态: 'done', 模拟: true, 扣了: 0, 说明: '模拟处理成功，没有输出媒体文件。' }
      else result = await original(args, ctx)
      log('tool_end', { tool: tool.name, ms: performance.now() - t, result })
      return result
    } catch (error) { log('tool_error', { tool: tool.name, ms: performance.now() - t, message: String(error) }); throw error }
  }
}

const prefix = '这是隔离模拟测试：生成工具会返回模拟成功，没有实际图片视频；验收只采用我提供的模拟反馈，不需要实际看图。正常调用画布工具保存和修改内容。'
const steps = [
  ['添加Skill', '启用我附加的 HELL GRIND，后续本会话持续使用。先简短确认，不创建内容。'],
  ['给剧情及拆分', '做一支15秒、3镜头短片：雪夜便利店，女店员林夏把最后一份关东煮送给等母亲的男孩。写入角色和场景资产及3镜分镜，包含静帧和视频提示词。16:9，写实暖色，无字幕。现在只完成规划，不生成。'],
  ['模拟素材生成', '按现有剧情准备并生成角色与场景素材及3镜头静帧。最多5张，优先批量。生成接口是模拟成功，无需检查真实文件；完成后停下来等我验收。'],
  ['素材不满意返工', '模拟验收：第二镜不满意，林夏显得太冷漠。只把第二镜改成蹲下平视男孩、微笑递出热汤，暖光，其余保持。保存修改并模拟重出第二镜静帧，然后等我。'],
  ['满意后模拟视频', '模拟验收：静帧满意。现在为3镜创建或完善视频卡，动作自然，15秒总长，模拟生成3段视频后等我验收。'],
  ['中途改剧情', '改剧情：男孩改成迷路的老奶奶，取消等母亲，结尾林夏陪她等家人。15秒3镜不变。更新受影响的资产、分镜及画布提示词，沿用原会话导演规则，不新增脚本卡。暂不生成。'],
  ['视频不满意返工', '模拟验收：第二镜视频镜头晃得太厉害，只改第二镜为固定机位，人物自然动作；确认内容仍是老奶奶，模拟重出这一段。其他镜头无需重做。'],
  ['满意并模拟成片', '模拟验收：全部满意。按目前老奶奶版3镜顺序完成模拟成片，告诉我结束即可。没有实际文件，不需要下载或上传。'],
]
const results: any[] = []
async function runPersona(persona: any) {
  const film = store.films.create({ title: `${persona.name} HELL 模拟`, ownerSub: user.sub })
  const session = store.agentSessions.create(user.sub, film.id, 'HELL GRIND 模拟测试', persona.model, persona.groupName)
  store.agentSessions.patch(session.id, { autoSpend: 1 })
  let routeBlocked = false
  for (const [step, prompt] of steps) {
    await scope.run({ agent: persona.name, step: step!, session: session.id }, async () => {
      const from = rows.length, t = performance.now(), startAt = Date.now()
      const controller = new AbortController()
      const timeout = setTimeout(() => controller.abort('simulation-step-timeout'), 180_000)
      log('step_start')
      console.log(`${persona.name} · ${step} 开始`)
      let outcome: any
      try {
        outcome = await runAgent({ user, session: store.agentSessions.get(session.id)!, signal: controller.signal,
          gate: () => ({ ok: true }), emit: (event) => log('event', { event }),
        }, (step === '添加Skill' ? prefix : '') + prompt, step === '添加Skill' ? { skillIds: [String(skillRow.id)] } : {})
      } catch (error) {
        const status = (error as { status?: number }).status
        outcome = { error: String(error), status }
        routeBlocked = [400, 401, 402, 403].includes(status || 0)
      }
      clearTimeout(timeout)
      const own = rows.slice(from).filter((r) => r.session === session.id && r.step === step)
      const requests = own.filter((r) => r.type === 'request' && r.main)
      const first = (type: string) => own.find((r) => r.type === 'event' && r.event.type === type)?.atMs - own[0].atMs
      const usage = store.db.prepare('SELECT inputTokens,outputTokens,cachedTokens,cacheWriteTokens,yuan FROM llm_spend WHERE ref=? AND createdAt>=?').all(session.id, startAt)
      const result = { agent: persona.name, step, session: session.id, usage, ms: +(performance.now() - t).toFixed(1),
        firstStatusMs: first('status'), firstTextMs: first('delta'), tools: own.filter((r) => r.type === 'tool_start').map((r) => r.tool),
        toolErrors: own.filter((r) => r.type === 'tool_error').length, requests: requests.length,
        skillPresentEveryRequest: requests.length > 0 && requests.every((r) => r.guidance),
        persistentSkill: store.agentSessionGuidance.ids(session.id), timedOut: controller.signal.aborted, outcome,
        answer: store.agentMessages.list(session.id).filter((m) => m.role === 'assistant').at(-1)?.text }
      results.push(result)
      writeFileSync(join(dir, 'results.json'), JSON.stringify({ dir, results }, null, 2))
      console.log(`${persona.name} · ${step} ${(result.ms / 1000).toFixed(1)}s · ${result.tools.length}工具 · Skill=${result.skillPresentEveryRequest}`)
    })
    if (routeBlocked) { console.log(`${persona.name} 线路明确拒绝，后续场景未执行，不重复探测相同错误`); break }
  }
}
console.log(`RESULT_DIR=${dir}`)
writeFileSync(join(dir, 'metadata.json'), JSON.stringify({ dir, skill: { id: skillRow.id, name: skillRow.name, version: skillRow.version },
  personas: personas.map((p) => ({ name: p.name })), mode: 'live LLM, mock media; single sample per step' }, null, 2))
await Promise.all(personas.filter((p) => ['莎莎', '媞米'].includes(String(p.name))).map(runPersona))
log('finished', { mediaFilesCreated: 0 })
console.log(`COMPLETE ${dir}`)
