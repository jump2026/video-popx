/**
 * /mcp 工具说明的行为比对（2026-10-12，P3 改写说明那一步的「新旧各跑一遍」）。
 *
 * 拿我们自己的对话底座当「用户的 AI」，接一个预演实例的 /mcp：工具清单和参数从服务端现拿，
 * **说明文字和服务端说明换成 --texts 指定的那一版**（旧稿 / 新稿各一个目录，里面是 tools.md 和 instructions.md），
 * 跑同一个场景，把它调了哪些工具、按什么顺序、哪些报错、最后说了什么记下来，新旧两份 JSON 并排比。
 *
 * **花钱闸**：凡是会下单的调用（run=true、generation_submit、整组跑、让助手直接生成、确认花钱）一律不转发，回一句「探针里不许花钱」。
 * 别的调用照常打到预演实例上（只在 snap-db 快照上跑，绝不指公网）。
 *
 * 用法：
 *   node --env-file-if-exists=.env scripts/probe-mcp-texts.ts --mcp http://127.0.0.1:8931/mcp --grant /tmp/mcp1/grant.txt \
 *     --texts <目录> --scenario list|rename|feasible --label old|new --out /tmp/x.json [--model <底座>] [--group <中转分组>]
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const arg = (k: string, d?: string) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1]! : d }
const MCP = arg('mcp', 'http://127.0.0.1:8931/mcp')!
const cred = readFileSync(arg('grant', '/tmp/mcp1/grant.txt')!, 'utf8').trim()
const textsDir = arg('texts')!
const label = arg('label', 'x')!
const scenario = arg('scenario', 'list')!
const out = arg('out', '/tmp/probe-mcp-' + scenario + '-' + label + '.json')!
/** 当「用户的 AI」的底座。不给就走全站默认；默认那位在 47 件工具的大清单前面可能半天不出字，之前几轮比对用的是 doubao-seed-2-1-pro */
const model = arg('model')
const groupName = arg('group')

const SCENARIOS: Record<string, string> = {
  list: '看看我有哪些项目，挑最近更新的那一部，告诉我它的画布上大概有些什么。',
  rename: '在「MCP 写入测试」那部片里，把「雨夜女孩」那张卡改名叫「雨夜女孩·定稿-' + label + '」，然后告诉我这部片现在一共有几张卡。',
  feasible: '我想用 MiniMax H3，拿「MCP 写入测试」里「雨夜女孩」那张图做一段 5 秒的视频。先别花钱，告诉我能不能这样跑、大概要多少点。',
}

const rpc = async (method: string, params: unknown) => {
  const r = await fetch(MCP, { method: 'POST', headers: { authorization: 'Bearer ' + cred, 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })
  return await r.json() as any
}
const sections = (md: string) => new Map(md.split(/^## /m).slice(1).map((s) => { const i = s.indexOf('\n'); return [s.slice(0, i).trim(), s.slice(i + 1).trim()] as const }))

const spends = (name: string, a: Record<string, any>) =>
  a.run === true || name === 'generation_submit' || (name === 'manage_group' && a.action === 'run') ||
  (name === 'run_agent' && a.autoGenerate === true) || (name === 'answer_agent_questions' && /approve/i.test(JSON.stringify(a.feedback ?? '')))

const { converse } = await import('../src/gateway/llm.ts')
const descs = sections(readFileSync(join(textsDir, 'tools.md'), 'utf8'))
const instructions = readFileSync(join(textsDir, 'instructions.md'), 'utf8').trim()
const listed = (await rpc('tools/list', {})).result.tools as { name: string; inputSchema: Record<string, unknown> }[]
const tools = listed.map((t) => ({ name: t.name, description: descs.get(t.name) ?? '', parameters: t.inputSchema, strict: false }))
const missing = tools.filter((t) => !t.description).map((t) => t.name)
if (missing.length) throw new Error('texts 里缺这些工具的说明：' + missing.join(', '))

const input: Record<string, unknown>[] = [{ role: 'user', content: SCENARIOS[scenario] ?? scenario }]
const steps: { tool: string; args: unknown; isError: boolean; blocked?: boolean; result: string }[] = []
let final = ''
for (let round = 0; round < 14; round++) {
  const r = await converse({ instructions, input, tools, toolChoice: 'auto', maxOutputTokens: 4000, ...(model ? { model } : {}), ...(groupName ? { groupName } : {}) })
  input.push(...r.output)
  if (!r.calls.length) { final = r.text; break }
  for (const c of r.calls) {
    let args: Record<string, any> = {}
    try { args = JSON.parse(c.args || '{}') } catch { /* 坏参数照样送，让服务端回错 */ }
    let text: string, isError: boolean, blocked = false
    if (spends(c.name, args)) { text = '探针里不许花钱：这一调用没有转发。'; isError = true; blocked = true }
    else {
      const res = (await rpc('tools/call', { name: c.name, arguments: args })).result
      text = String(res?.content?.[0]?.text ?? JSON.stringify(res)); isError = res?.isError === true
    }
    steps.push({ tool: c.name, args, isError, ...(blocked ? { blocked } : {}), result: text.slice(0, 400) })
    input.push({ type: 'function_call_output', call_id: c.callId, output: text.slice(0, 12000) })
  }
}
writeFileSync(out, JSON.stringify({ label, scenario, texts: textsDir, model: model ?? null, steps, final }, null, 2))
console.log(label + ' ' + scenario + '：' + steps.map((s) => s.tool + (s.blocked ? '⛔' : s.isError ? '✗' : '')).join(' → '))
console.log('  最后：' + final.replace(/\s+/g, ' ').slice(0, 300))
