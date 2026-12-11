/**
 * 画布 Agent 做片合规日报（2026-10-11 夜，计划第 4 步之二）。只读、不花钱。
 *
 * 为什么要有它：10-11 一天查出三回「规矩没照做」—— 一部片出了每镜静帧、站位锚自编排上线起一次没被问过、
 * 26 条装过编排的会话只有 4 条读过 audit.md —— 每回都是用户在画面上看出来、再让我翻库才知道。
 * 这份把「照没照做」变成每天一张表：哪些会话在做片、读了哪几份子规则、文件走到哪一段、被服务端退回几次、压缩几次。
 *
 * 判据跟做片关卡用同一份（agent-production-guard.ts 的 productionMode / productionStage / auditStatus / isShotStillName），
 * 不另抄一份 —— 抄出来的迟早跟关卡走散。那个模块要 import db/index.ts，而它顶层就打开库跑迁移，
 * 所以这里先用 snap-db.ts 拍一份快照（VACUUM INTO，只在源库上开一个读事务），在快照上算，生产库一个字节都不写。
 *
 *   node --env-file-if-exists=.env scripts/report-agent-compliance.ts            # 近 24 小时
 *   node --env-file-if-exists=.env scripts/report-agent-compliance.ts 72         # 近 72 小时
 *
 * 表打在终端，同时存一份 .cache/agent-compliance/<日期>.md。
 *
 * 2026-10-31 加「画布整洁」一节：这段时间新建的组按入口分开数（MCP 那条路 vs 其余），一两张的、空框、盖住组外卡的、子框出界的。
 * 起因是用户的 AI 建的组乱了两周多没人发现（盖住组外卡 116 组、空框 34 组），每回都是用户在画面上看出来。
 */
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const hours = Number(process.argv[2] ?? 24) || 24
const since = Date.now() - hours * 3600_000
const snap = mkdtempSync('/tmp/popxtv-compliance-')
const made = spawnSync(process.execPath, ['scripts/snap-db.ts', snap], { cwd: root, encoding: 'utf8' })
if (made.status !== 0) throw new Error('快照没拍成：' + (made.stderr || made.stdout).slice(-400))
process.env.DATA_DIR = snap

const { agentSessions, agentMessages, films, nodes, db } = await import('../src/db/index.ts')
const { auditStatus, isShotStillName, productionMode, productionStage } = await import('../src/domain/agent-production-guard.ts')
const { boxOf } = await import('../src/domain/groups.ts')

type Row = Record<string, string | number>
// 前七种是 10-11 夜撤掉的旧关卡（老会话里还数得到），后两种是 10-11 补的
const GUARD: [string, RegExp][] = [
  ['每镜静帧', /每镜一张静帧/], ['续镜标记', /续镜标记/], ['规划核对', /规划核对还没写全/], ['承接方式', /承接方式/],
  ['生成图当首帧', /不是前镜抽出来的尾帧/], ['提示词骨架', /没按分镜视频提示词的骨架写/], ['音色', /音色锚点却没连|认不出是谁说的/],
  ['无参考提醒', /一张参考都没挂/], ['一轮一种工具', /并排调了不同的工具/],
]
const rows: Row[] = []
const tidyRows: Row[] = []

/** 画布整洁：这段时间新建的组，按入口分开数。框和成员用 boxOf（和服务端贴框同一套尺寸） */
function tidy(): Row[] {
  const sha = (t: string) => createHash('sha256').update(t).digest('hex')
  // 同 src/mcp/tools-write.ts 的 uuidFor：MCP 新建的组 id 由授权 + 幂等键派生，反推得出哪些组是它建的
  const uuidFor = (g: string, k: string) => {
    const h = sha('node\n' + g + '\n' + k + '\ngroup')
    return h.slice(0, 8) + '-' + h.slice(8, 12) + '-4' + h.slice(13, 16) + '-a' + h.slice(17, 20) + '-' + h.slice(20, 32)
  }
  const viaMcp = new Set<string>()
  for (const r of db.prepare("SELECT grantId, key, result FROM mcp_receipts WHERE tool = 'manage_group'").all() as { grantId: string; key: string; result: string }[]) {
    try { const id = JSON.parse(r.result)?.group?.id; if (id && uuidFor(r.grantId, r.key) === id) viaMcp.add(id) } catch { /* 坏回执跳过 */ }
  }
  const filmIds = (db.prepare("SELECT DISTINCT n.filmId AS id FROM nodes n JOIN films f ON f.id = n.filmId WHERE n.type = 'group' AND n.createdAt >= ? AND f.deletedAt = 0")
    .all(since) as { id: string }[]).map((r) => r.id)
  type B = { x: number; y: number; w: number; h: number }
  const inside = (a: B, g: B) => { const cx = a.x + a.w / 2, cy = a.y + a.h / 2; return cx >= g.x && cx <= g.x + g.w && cy >= g.y && cy <= g.y + g.h }
  const holds = (o: B, i: B) => i.x >= o.x - 2 && i.y >= o.y - 2 && i.x + i.w <= o.x + o.w + 2 && i.y + i.h <= o.y + o.h + 2
  const acc: Record<string, { 新建: number; 一两张: number; 空框: number; 盖住组外: number; 被盖的卡: number; 子框出界: number; 卡: number }> = {}
  for (const filmId of filmIds) {
    const fr = films.get(filmId)?.aspectRatio ?? null
    const all = nodes.list(filmId)
    const byId = new Map(all.map((n) => [n.id, n]))
    for (const g of all.filter((n) => n.type === 'group' && n.createdAt >= since)) {
      const a = acc[viaMcp.has(g.id) ? 'MCP' : '其余入口'] ??= { 新建: 0, 一两张: 0, 空框: 0, 盖住组外: 0, 被盖的卡: 0, 子框出界: 0, 卡: 0 }
      const gb = boxOf(g, fr)
      const kids = all.filter((n) => n.parentId === g.id)
      const mine = new Set([g.id])
      for (let grew = true; grew;) { grew = false; for (const n of all) if (n.parentId && mine.has(n.parentId) && !mine.has(n.id)) { mine.add(n.id); grew = true } }
      const up = new Set<string>()
      for (let p = g.parentId; p && !up.has(p); p = byId.get(p)?.parentId ?? null) up.add(p)
      const covered = all.filter((n) => n.type !== 'group' && n.canvasId === g.canvasId && !mine.has(n.id) && !up.has(n.id) && inside(boxOf(n, fr), gb)).length
      a.新建++
      a.卡 += kids.filter((n) => n.type !== 'group').length
      if (kids.length && kids.length <= 2) a.一两张++
      if (!kids.length || !kids.some((n) => inside(boxOf(n, fr), gb))) a.空框++
      if (covered) { a.盖住组外++; a.被盖的卡 += covered }
      if (kids.some((n) => n.type === 'group' && !holds(gb, boxOf(n, fr)))) a.子框出界++
    }
  }
  return Object.entries(acc).map(([入口, a]) => ({ 入口, ...a, 平均张数: a.新建 ? (a.卡 / a.新建).toFixed(1) : '—' }))
}

const sessions =(db.prepare('SELECT id FROM agent_sessions WHERE updatedAt >= ? ORDER BY updatedAt DESC').all(since) as { id: string }[])
  .map((r) => agentSessions.get(r.id)!).filter(Boolean)
try {
  for (const s of sessions) {
    const msgs = agentMessages.list(s.id).filter((m) => m.createdAt >= since)
    if (!msgs.some((m) => m.role === 'user')) continue
    const tools = msgs.filter((m) => m.role === 'tool')
    const film = s.filmId ? films.get(s.filmId) : null
    const prod = film ? productionMode(s.id, film.id) : false
    const specs = [...new Set(tools.filter((m) => m.text.startsWith('skill_file →'))
      .map((m) => m.text.match(/"relative_path":"([^"]+)"/)?.[1]).filter((x): x is string => !!x))]
    const loads = tools.filter((m) => m.text.startsWith('Skill →') && m.text.includes('popxtv/video-production')).length
    const rejected: Record<string, number> = {}
    for (const m of tools) {
      if (!/"出错了"|未执行/.test(m.text)) continue
      const hit = GUARD.find(([, re]) => re.test(m.text))
      const key = hit ? hit[0] : (m.text.match(/^([A-Za-z_]+) →/)?.[1] ?? '确认后执行')
      rejected[key] = (rejected[key] ?? 0) + 1
    }
    const window = (n: { createdAt: number }) => n.createdAt >= Math.max(since, s.createdAt) && n.createdAt <= s.updatedAt + 60_000
    const fresh = film ? nodes.list(film.id).filter(window) : []
    const stills = fresh.filter((n) => n.type === 'image' && isShotStillName(n.name)).length
    const videos = fresh.filter((n) => n.type === 'video').length
    const audit = prod && film ? auditStatus(film.id, s.createdAt) : null
    rows.push({
      会话: s.id.slice(0, 8), 片: film?.title ?? '—', 底座: s.model, 用户句: msgs.filter((m) => m.role === 'user').length,
      做片: prod ? '是' : '', 装编排: loads, 子规则: specs.map((p) => p.replace(/^specs\//, '').replace(/\.md$/, '')).join(' ') || (prod ? '（没读）' : ''),
      阶段: prod && film ? productionStage(film.id, s.createdAt) : '', 核对缺: audit?.missing.join('、') ?? '',
      每镜静帧: stills, 视频卡: videos, 压缩: msgs.filter((m) => m.role === 'summary').length,
      退回: Object.entries(rejected).map(([k, n]) => k + '×' + n).join(' '),
    })
  }
  tidyRows.push(...tidy())
} finally {
  db.close()
  rmSync(snap, { recursive: true, force: true })
}

const cols = ['会话', '片', '底座', '用户句', '做片', '装编排', '子规则', '阶段', '核对缺', '每镜静帧', '视频卡', '压缩', '退回']
const prodRows = rows.filter((r) => r.做片)
const flags = [
  ...prodRows.filter((r) => r.子规则 === '（没读）' || !String(r.子规则).includes('audit')).filter((r) => Number(r.视频卡) > 0)
    .map((r) => `${r.会话}「${r.片}」建了 ${r.视频卡} 张视频卡，没读过 audit.md`),
  ...prodRows.filter((r) => Number(r.每镜静帧) > 0).map((r) => `${r.会话}「${r.片}」出了 ${r.每镜静帧} 张每镜静帧`),
  ...rows.filter((r) => Number(r.压缩) >= 3).map((r) => `${r.会话}「${r.片}」压缩 ${r.压缩} 次`),
]
const tidyCols = ['入口', '新建', '一两张', '空框', '盖住组外', '被盖的卡', '子框出界', '平均张数']
for (const r of tidyRows) {
  if (Number(r.空框) || Number(r.盖住组外) || Number(r.子框出界)) flags.push(`画布整洁：${r.入口}新建的组里空框 ${r.空框}、盖住组外的卡 ${r.盖住组外}、子框出界 ${r.子框出界}`)
  if (Number(r.新建) >= 5 && Number(r.一两张) / Number(r.新建) > 0.3) flags.push(`画布整洁：${r.入口}新建 ${r.新建} 组，${r.一两张} 组只有一两张`)
}
const md = [
  `# 画布 Agent 做片合规（近 ${hours} 小时，${new Date().toLocaleString('zh-CN', { hour12: false })}）`, '',
  `会话 ${rows.length} 条，在做片 ${prodRows.length} 条；装过编排 ${prodRows.filter((r) => Number(r.装编排) > 0).length}，`
    + `读过 audit.md ${prodRows.filter((r) => String(r.子规则).includes('audit')).length}，出过每镜静帧 ${prodRows.filter((r) => Number(r.每镜静帧) > 0).length}。`, '',
  '## 要看的', '', ...(flags.length ? flags.map((f) => '- ' + f) : ['- 没有']), '',
  '## 逐条', '', '| ' + cols.join(' | ') + ' |', '|' + cols.map(() => '---').join('|') + '|',
  ...rows.map((r) => '| ' + cols.map((c) => String(r[c] ?? '').replace(/\|/g, '/')).join(' | ') + ' |'), '',
  '「装编排」是她自己调 Skill 的次数；做片时系统每轮另送编排正文（不落库，这里数不到）。「阶段」「核对缺」按现在的文件算，不是当时的。', '',
  '## 画布整洁（这段时间新建的组）', '',
  ...(tidyRows.length
    ? ['| ' + tidyCols.join(' | ') + ' |', '|' + tidyCols.map(() => '---').join('|') + '|', ...tidyRows.map((r) => '| ' + tidyCols.map((c) => String(r[c] ?? '')).join(' | ') + ' |')]
    : ['- 这段时间没有新建的组']), '',
  '「MCP」是用户的 AI 走 manage_group create 建的（按幂等键反推）；「其余入口」是画布助手、脚本卡、人手打的。数的是现在的样子，不是建的那一刻。'
    + '空框 = 没成员或成员全在框外；盖住组外 = 框里压着不属于它的卡；子框出界 = 组套组时子框伸出父框。',
].join('\n')
mkdirSync(new URL('../.cache/agent-compliance/', import.meta.url), { recursive: true })
const out = new URL(`../.cache/agent-compliance/${new Date().toISOString().slice(0, 10)}.md`, import.meta.url)
writeFileSync(out, md)
console.log(md)
console.log('\n存在 ' + fileURLToPath(out))
