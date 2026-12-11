/**
 * PopxTV 自己写的官方文字型 Skill（2026-10-17，domain/official-text-skills.ts）。全新临时库、假账号，不花钱。
 *
 *   ① 种子：每条都是内置文字型、公开；四栏和名字在 skill-text.ts 的长度上限里（用户要求「每一个 skill 的作用要写清楚」，
 *      所以五项都不许空）；正文 = SKILL.md 原样、references/ 原样进文件；每份文件 ≤ 2 万字，Skill 回包 JSON 化后 < 12 万
 *      （过线会被截尾巴，模型看不到后半份）；再种一遍不推新版本。
 *   ② 正文里点名的工具都是莎莎真有的（AGENT_TOOLS 的 name）—— 写手没见过来源、只见过规格，
 *      最容易错的就是编一件不存在的工具；照说明做、被代码退回，模型就学会了不信说明（CLAUDE.md 10-11 那条）。
 *   ③ 接口：下拉（surface=panel）两位官方指导之后紧跟这几条、按 SPECS 顺序；作者「PopxTV 官方」；详情带出处；
 *      不带 surface 的清单（用户的 AI 走那条）也有。
 *   ④ 真页面：下拉里角标「官方」、详情那一格写着参考了谁、正文自写。
 *
 *   node scripts/check-official-skills.ts
 */
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { spawn } from 'node:child_process'
import { once } from 'node:events'

const dir = mkdtempSync('/tmp/popx-offskill-'); process.env.DATA_DIR = dir
const { users, sessions, skills, films, db } = await import('../src/db/index.ts')
const { seedBuiltins } = await import('../src/domain/skills.ts')
const { textContentOf, TEXT_LIMITS } = await import('../src/domain/skill-text.ts')
const { OFFICIAL_TEXT_DIRS, OFFICIAL_ID_PREFIX } = await import('../src/domain/official-text-skills.ts')
const { AGENT_TOOLS } = await import('../src/domain/agent.ts')

/**
 * 正文里反引号包着、带下划线的小写词，除了工具名，还会是这些参数 / 字段 / 取值的字面量。
 * 加一个就写一句它是什么 —— 白名单不是让检查闭嘴的，是让下一个人知道这个词不是工具。
 */
const NON_TOOL_LITERALS: Record<string, string> = {}

const ROOT = 'src/domain/official-skills'
const toolNames = new Set(AGENT_TOOLS.map((t) => t.name))
try {
  users.upsert({ sub: 'of-o', username: 'of-o', name: '所有者', picture: '' }, 'of-o')
  users.upsert({ sub: 'of-a', username: 'of-a', name: '成员', picture: '' }, 'of-o')
  db.prepare('UPDATE users SET welcomedAt=?').run(Date.now())

  // ① 种子
  seedBuiltins()
  assert.ok(OFFICIAL_TEXT_DIRS.length >= 1, '至少一条')
  const rows = OFFICIAL_TEXT_DIRS.map((d) => skills.get(OFFICIAL_ID_PREFIX + d))
  for (const [i, d] of OFFICIAL_TEXT_DIRS.entries()) {
    const s = rows[i]
    assert.ok(s, d + '：上架了')
    assert.ok(s.kind === 'text' && s.builtin === 1 && s.visibility === 'public', d + '：内置文字型、公开')
    assert.equal(s.slug, d, d + '：slug 就是目录名')
    for (const [label, v, max] of [['名字', s.name, TEXT_LIMITS.name], ['一句话介绍', s.blurb, TEXT_LIMITS.description],
      ['使用场景', s.scenario, TEXT_LIMITS.field], ['如何使用', s.needs, TEXT_LIMITS.field], ['输出内容', s.yields, TEXT_LIMITS.field]] as const) {
      assert.ok(v && v.trim(), d + '：' + label + '不能空（用户要求作用写清楚）')
      assert.ok(v.length <= max, d + '：' + label + ' ' + v.length + ' 字，超过上限 ' + max)
    }
    const c = textContentOf(s)
    assert.equal(c.markdown, readFileSync(join(ROOT, d, 'SKILL.md'), 'utf8'), d + '：正文 = SKILL.md 原样')
    let refs: string[] = []
    try { refs = readdirSync(join(ROOT, d, 'references')).filter((n) => n.endsWith('.md')).sort() } catch { /* 没有 references 也行 */ }
    assert.deepEqual(c.files.map((f) => f.path), refs.map((n) => 'references/' + n), d + '：references/ 全进了文件')
    for (const f of c.files) assert.equal(f.content, readFileSync(join(ROOT, d, f.path), 'utf8'), d + '：' + f.path + ' 原样')
    for (const f of [{ path: 'SKILL.md', content: c.markdown }, ...c.files]) {
      assert.ok(f.content.length <= TEXT_LIMITS.file, d + '：' + f.path + ' ' + f.content.length + ' 字，超过每份文件上限 ' + TEXT_LIMITS.file)
    }
    const packed = JSON.stringify({ name: s.name, content: c.markdown }).length
    assert.ok(packed < 120000, d + '：Skill 回包 JSON 化 ' + packed + ' 字，过了 12 万的宽闸')
    const src = (s.params as { source?: { ref?: string } }).source
    assert.ok(src && src.ref, d + '：params.source 带出处')

    // ② 点名的工具都存在
    for (const f of [{ path: 'SKILL.md', content: c.markdown }, ...c.files]) {
      const named = [...f.content.matchAll(/`([a-z][a-z0-9]*_[a-z0-9_]+)`/g)].map((m) => m[1]!)
      const bad = [...new Set(named)].filter((n) => !toolNames.has(n) && !(n in NON_TOOL_LITERALS))
      assert.deepEqual(bad, [], d + '：' + f.path + ' 点名了莎莎没有的工具（或该登记进 NON_TOOL_LITERALS 的字面量）：' + bad.join(', '))
    }
  }
  const v = rows.map((s) => s!.version)
  seedBuiltins()
  assert.deepEqual(OFFICIAL_TEXT_DIRS.map((d) => skills.get(OFFICIAL_ID_PREFIX + d)!.version), v, '再跑一遍：内容没变不推新版本')

  // ③ 接口
  const sa = sessions.create('of-a')
  const F = films.create({ title: '试官方 Skill', ownerSub: 'of-a' })
  const port = String(43000 + Math.floor(Math.random() * 9000)), base = 'http://127.0.0.1:' + port
  const server = spawn(process.execPath, ['src/server.ts'], { env: { ...process.env, PORT: port, HOST: '127.0.0.1' }, stdio: 'ignore' })
  try {
    for (let i = 0; i < 100; i++) { try { await fetch(base); break } catch { await new Promise((r) => setTimeout(r, 100)) } }
    const get = async (p: string) => (await fetch(base + p, { headers: { cookie: 'pop_sid=' + sa } })).json() as Promise<any>
    const O = OFFICIAL_TEXT_DIRS.length
    const panel = (await get('/api/skills?surface=panel&tab=&q=')).items as any[]
    assert.deepEqual(panel.slice(0, 2 + O).map((s) => s.slug), ['film-director', 'cully-hill-boys', ...OFFICIAL_TEXT_DIRS],
      '下拉：两位官方指导之后紧跟这几条：' + panel.map((s) => s.slug).join(','))
    assert.ok(panel.slice(2, 2 + O).every((s) => s.author === 'PopxTV 官方'), '作者写 PopxTV 官方')
    const all = (await get('/api/skills?limit=120')).items as any[]
    assert.equal(all.filter((s) => String(s.id).startsWith(OFFICIAL_ID_PREFIX)).length, O, '不带 surface 的清单（用户的 AI 走这条）也有')
    const one = await get('/api/skills/' + OFFICIAL_ID_PREFIX + OFFICIAL_TEXT_DIRS[0])
    assert.ok(one.skill?.params?.source?.ref, '详情带出处：' + JSON.stringify(one).slice(0, 300))

    // ④ 真页面：Skill 下拉的角标、详情那一格
    const c = spawn(process.execPath, ['scripts/shoot.ts', base + '/canvas?film=' + F.id, join(dir, 'panel.png'), '--cookie', 'pop_sid=' + sa, '--wait', '2500', '--w', '1600', '--h', '1000',
      '--step', 'eval (async()=>{await welcomeGo();return "ok"})()', '--step', 'wait 800',
      '--step', 'eval (async()=>{agtSkRows=null;await agtSkLoad(true);return JSON.stringify({rows:(agtSkRows||[]).length})})()',
      '--step', 'eval (async()=>{if(!document.getElementById("agtSkBtn"))await agtToggle();return "agt"})()', '--step', 'wait 1200',
      '--step', 'eval (()=>{agtTogglePop("skill");return "open"})()', '--step', 'wait 1200',
      '--step', `shot ${join(dir, 'panel-open.png')}`,
      '--step', 'eval JSON.stringify({names:[...document.querySelectorAll("#agtSkBd .row b")].map(e=>e.textContent),badges:[...document.querySelectorAll("#agtSkBd .row em")].map(e=>e.textContent)})',
      '--step', `eval (()=>{const b=document.querySelector('#agtSkBd .row[data-id="${OFFICIAL_ID_PREFIX + OFFICIAL_TEXT_DIRS[0]}"] .dt');if(!b)return "nodt";b.click();return "dt"})()`, '--step', 'wait 1500',
      '--step', `shot ${join(dir, 'detail.png')}`,
      '--step', 'eval JSON.stringify({detail:(document.querySelector("#agtSkd")||{}).innerText||""})'])
    let out = ''; c.stdout.on('data', (d) => { out += d }); c.stderr.on('data', (d) => { out += d })
    const [code] = await once(c, 'exit'); writeFileSync(join(dir, 'panel.log'), out)
    assert.equal(code, 0, out.slice(-1500))
    const grab = (k: string) => { const l = out.split('\n').find((x) => x.includes('step → {"' + k + '"')); assert.ok(l, '没拿到 ' + k + '：' + out.slice(-800)); return JSON.parse(l!.slice(l!.indexOf('{'))) }
    const ui = grab('names')
    const names = OFFICIAL_TEXT_DIRS.map((d) => skills.get(OFFICIAL_ID_PREFIX + d)!.name)
    assert.deepEqual(ui.names.slice(2, 2 + O), names, '真页面下拉：两位导演之后是这几条：' + JSON.stringify(ui))
    assert.deepEqual(ui.badges.slice(2, 2 + O), Array(O).fill('官方'), '角标「官方」：' + JSON.stringify(ui))
    const det = grab('detail').detail as string
    const first = skills.get(OFFICIAL_ID_PREFIX + OFFICIAL_TEXT_DIRS[0])!
    assert.ok(det.includes('PopxTV 官方') && det.includes('正文自写') && det.includes(first.blurb) && det.includes(first.scenario.slice(0, 20)),
      '详情：署名带出处、四栏都在：' + det.slice(0, 600))
  } finally { server.kill() }
  console.log(`✓ PopxTV 官方文字型 ${OFFICIAL_TEXT_DIRS.length} 条：内置、四栏写全且在上限里、正文和 references 原样、文件 ≤2 万字、回包 <12 万、点名的工具都存在、再种不推版本；下拉紧跟两位官方指导、作者对、用户的 AI 清单也有；真页面角标「官方」、详情带出处`)
} finally {
  if (!process.env.KEEP) rmSync(dir, { recursive: true, force: true })
}
