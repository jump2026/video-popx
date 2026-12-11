/*
 * 剧本单集评审那一发，单独打一次（2026-09-30）：看它在某个底座上能不能出完整的 JSON 评审。
 * 请求形状和产品同一份（screenplay-agent.ts 的 reviewRequest），只是不走计费、不写会话。一发几分钱。
 *
 *   node --env-file-if-exists=.env scripts/probe-review.ts <快照目录> <workKey> <集号> [分组] [模型] [effort] [额度]
 * 快照目录必须在 /tmp 下（这份要 import 数据层，数据层顶层就开库跑迁移，绝不能指 data/）。
 * 后两个参数只给「对照旧设置」用：不填就是产品现在的设置。
 */
const [dir, workKey, epRaw, groupName = 'auto', model = 'doubao-seed-2-1-turbo-260628', effortArg, maxArg] = process.argv.slice(2)
if (!dir || !dir.startsWith('/tmp/') || !workKey || !epRaw) { console.log('用法：<快照目录（/tmp 下）> <workKey> <集号> [分组] [模型] [effort] [额度]'); process.exit(1) }
process.env.DATA_DIR = dir

const { agentFiles, films } = await import('../src/db/index.ts')
const { reviewRequest, REVIEW_ORIGINAL } = await import('../src/domain/screenplay-agent.ts')
const { converse } = await import('../src/gateway/llm.ts')

const n = Number(epRaw)
const film = films.list().find((f) => agentFiles.read(f.id, `script/${workKey}/skeleton.md`))
if (!film) { console.log('快照里没有这部作品'); process.exit(1) }
const skeleton = agentFiles.read(film.id, `script/${workKey}/skeleton.md`)!.content
const body = agentFiles.read(film.id, `script/${workKey}/data/scripts/EP${String(n).padStart(3, '0')}.md`)?.content
if (!body) { console.log('没有这一集正文'); process.exit(1) }

const req = reviewRequest(REVIEW_ORIGINAL, false, skeleton, '', n, body)
if (effortArg) req.effort = effortArg as typeof req.effort
if (maxArg) req.maxOutputTokens = Number(maxArg)
const t0 = Date.now()
try {
  const r = await converse({ ...req, model, groupName })
  const text = r.text ?? ''
  let items = 0, sug = 0, verdicts: string[] = []
  try {
    const j = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1))
    items = (j.items ?? []).length; sug = (j.suggestions ?? []).length
    verdicts = (j.items ?? []).map((x: { name: string; verdict: string }) => (process.env.NAMES ? x.name + "=" : "") + x.verdict)
  } catch { /* 解析不了就是 0 项 */ }
  console.log(`[${groupName} ${model} effort=${req.effort} max=${req.maxOutputTokens}] ${Math.round((Date.now() - t0) / 1000)}s 正文 ${text.length} 字 → 评审项 ${items}/${REVIEW_ORIGINAL.length}，建议 ${sug} 条，判定 ${verdicts.join(' ')}；输出 token ${r.usage?.outputTokens ?? '?'}`)
} catch (e) {
  console.log(`[${groupName} ${model} effort=${req.effort} max=${req.maxOutputTokens}] ${Math.round((Date.now() - t0) / 1000)}s ✗ ${(e as Error).message.slice(0, 200)}`)
}
process.exit(0)
