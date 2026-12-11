/**
 * 开源许可的第三方 Skill（2026-10-21 起，domain/oss-skills.ts；第一条是漫剧老李的打戏那套，MIT）。全新临时库、假账号，不花钱。
 *
 *   ① 种子：内置文字型、公开；五项说明不空、在 skill-text.ts 的上限里；正文 = 适配说明 + 上游 SKILL.md 原样（结尾逐字一致）；
 *      映射进来的每份 .md 都在，切开的几份拼回去和原文件一致（去掉 PopxTV 那行注）；每份 ≤2 万字、Skill 回包 <12 万；
 *      目录里带着 LICENSE 和 NOTICE；适配说明里点名的工具都是莎莎真有的；再种不推版本。
 *   ② 接口：下拉（surface=panel）排在 PopxTV 官方文字型之后、MiniMax 之前；作者是上游作者；用户的 AI 那条清单也有。
 *   ③ 真页面：下拉角标「开源」，详情那一格写作者和许可。
 *
 *   node scripts/check-oss-skills.ts
 */
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { spawn } from 'node:child_process'
import { once } from 'node:events'

const dir = mkdtempSync('/tmp/popx-oss-'); process.env.DATA_DIR = dir
const { users, sessions, skills, films, db } = await import('../src/db/index.ts')
const { seedBuiltins } = await import('../src/domain/skills.ts')
const { textContentOf, TEXT_LIMITS } = await import('../src/domain/skill-text.ts')
const { OSS_SPECS, OSS_ROOT, OSS_ID_PREFIX } = await import('../src/domain/oss-skills.ts')
const { OFFICIAL_TEXT_DIRS } = await import('../src/domain/official-text-skills.ts')
const { AGENT_TOOLS } = await import('../src/domain/agent.ts')

const toolNames = new Set(AGENT_TOOLS.map((t) => t.name))
const walk = (d: string): string[] => readdirSync(d).sort().flatMap((n) => statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : n.endsWith('.md') ? [join(d, n)] : [])
const NOTE = /\n*> PopxTV 注：[^\n]*\n$/
const squash = (s: string) => s.replace(/\s+/g, '')
try {
  users.upsert({ sub: 'os-o', username: 'os-o', name: '所有者', picture: '' }, 'os-o')
  users.upsert({ sub: 'os-a', username: 'os-a', name: '成员', picture: '' }, 'os-o')
  db.prepare('UPDATE users SET welcomedAt=?').run(Date.now())

  // ① 种子
  seedBuiltins()
  assert.ok(OSS_SPECS.length >= 1, '至少一条')
  for (const sp of OSS_SPECS) {
    const id = OSS_ID_PREFIX + sp.key
    const s = skills.get(id)
    assert.ok(s, sp.key + '：上架了')
    assert.ok(s.kind === 'text' && s.builtin === 1 && s.visibility === 'public', sp.key + '：内置文字型、公开')
    assert.equal(s.slug, sp.key, sp.key + '：slug')
    for (const [label, v, max] of [['名字', s.name, TEXT_LIMITS.name], ['一句话介绍', s.blurb, TEXT_LIMITS.description],
      ['使用场景', s.scenario, TEXT_LIMITS.field], ['如何使用', s.needs, TEXT_LIMITS.field], ['输出内容', s.yields, TEXT_LIMITS.field]] as const) {
      assert.ok(v && v.trim(), sp.key + '：' + label + '不能空')
      assert.ok(v.length <= max, sp.key + '：' + label + ' ' + v.length + ' 字，超过上限 ' + max)
    }
    const base = join(OSS_ROOT, sp.dir)
    assert.ok(existsSync(join(base, 'LICENSE')) && existsSync(join(base, 'NOTICE')), sp.key + '：目录里要有 LICENSE 和 NOTICE')
    const c = textContentOf(s)
    const body = readFileSync(join(base, sp.body), 'utf8')
    assert.ok(c.markdown.startsWith('> **PopxTV 适配说明') && c.markdown.endsWith('\n---\n' + body), sp.key + '：正文 = 适配说明 + 分隔线 + 上游 SKILL.md 原样')
    // 映射进来的每份文件：切没切都要能拼回原文
    let expect = 0
    for (const [from, to] of sp.map) {
      for (const abs of walk(join(base, from))) {
        const rel = abs.slice(base.length + 1)
        if (rel === sp.body) continue
        expect++
        const path = to + rel.slice(from.length)
        const parts = c.files.filter((f) => f.path === path || f.path.startsWith(path.replace(/\.md$/, '.part')))
        assert.ok(parts.length >= 1, sp.key + '：' + path + ' 没进文件')
        const orig = readFileSync(abs, 'utf8')
        if (parts.length === 1) assert.equal(parts[0]!.content, orig, sp.key + '：' + path + ' 原样')
        else {
          assert.equal(squash(parts.map((f) => f.content.replace(NOTE, '')).join('')), squash(orig), sp.key + '：' + path + ' 切开的 ' + parts.length + ' 份拼回去和原文一致')
          for (const [i, f] of parts.slice(0, -1).entries()) assert.ok(f.content.includes(parts[i + 1]!.path), sp.key + '：' + f.path + ' 末尾要写下一份在哪')
        }
      }
    }
    assert.ok(expect > 0 && c.files.length >= expect, sp.key + '：文件数 ' + c.files.length + ' / 原文件 ' + expect)
    assert.ok(c.files.length <= TEXT_LIMITS.files - 1, sp.key + '：文件 ' + c.files.length + ' 份，超过上限')
    for (const f of [{ path: 'SKILL.md', content: c.markdown }, ...c.files]) {
      assert.ok(f.content.length <= TEXT_LIMITS.file, sp.key + '：' + f.path + ' ' + f.content.length + ' 字，超过每份文件上限 ' + TEXT_LIMITS.file)
    }
    const packed = JSON.stringify({ name: s.name, content: c.markdown, files: c.files.map((f) => f.path) }).length
    assert.ok(packed < 120000, sp.key + '：Skill 回包 JSON 化 ' + packed + ' 字，过了 12 万的宽闸')
    const src = (s.params as { source?: Record<string, unknown> }).source
    assert.ok(src && src.repo && src.license && src.author && src.commit, sp.key + '：params.source 带仓库、许可、作者、提交')
    // 适配说明（我们写的那一段）里点名的工具都要存在；上游原文里的工具名是上游自己的，不查
    const adapter = c.markdown.slice(0, c.markdown.length - body.length)
    const bad = [...new Set([...adapter.matchAll(/`([a-z][a-z0-9]*_[a-z0-9_]+)`/g)].map((m) => m[1]!))].filter((n) => !toolNames.has(n) && n !== 'validate_prompt')
    assert.deepEqual(bad, [], sp.key + '：适配说明点名了莎莎没有的工具：' + bad.join(', '))
  }
  const v = OSS_SPECS.map((sp) => skills.get(OSS_ID_PREFIX + sp.key)!.version)
  seedBuiltins()
  assert.deepEqual(OSS_SPECS.map((sp) => skills.get(OSS_ID_PREFIX + sp.key)!.version), v, '再跑一遍：内容没变不推新版本')

  // ② 接口
  const sa = sessions.create('os-a')
  const F = films.create({ title: '试开源 Skill', ownerSub: 'os-a' })
  const port = String(43000 + Math.floor(Math.random() * 9000)), base = 'http://127.0.0.1:' + port
  const server = spawn(process.execPath, ['src/server.ts'], { env: { ...process.env, PORT: port, HOST: '127.0.0.1' }, stdio: 'ignore' })
  try {
    for (let i = 0; i < 100; i++) { try { await fetch(base); break } catch { await new Promise((r) => setTimeout(r, 100)) } }
    const get = async (p: string) => (await fetch(base + p, { headers: { cookie: 'pop_sid=' + sa } })).json() as Promise<any>
    const O = OFFICIAL_TEXT_DIRS.length, S = OSS_SPECS.length
    const panel = (await get('/api/skills?surface=panel&tab=&q=')).items as any[]
    assert.deepEqual(panel.slice(2 + O, 2 + O + S).map((s) => s.slug), OSS_SPECS.map((sp) => sp.key),
      '下拉：官方文字型之后紧跟开源这几条：' + panel.map((s) => s.slug).join(','))
    /* MiniMax H3 那几条官方 Skill 的文件不随本仓分发（许可只允许部分地区）；上架了才验它们排在开源之后 */
    if (panel.some((s) => String(s.id).startsWith('builtin-minimax-')))
      assert.ok(String(panel[2 + O + S]?.id || '').startsWith('builtin-minimax-'), '开源之后是 MiniMax：' + panel.map((s) => s.slug).join(','))
    assert.deepEqual(panel.slice(2 + O, 2 + O + S).map((s) => s.author), OSS_SPECS.map((sp) => sp.author), '作者写上游作者')
    const all = (await get('/api/skills?limit=150')).items as any[]
    assert.equal(all.filter((s) => String(s.id).startsWith(OSS_ID_PREFIX)).length, S, '不带 surface 的清单（用户的 AI 走这条）也有')

    // ③ 真页面
    const first = OSS_ID_PREFIX + OSS_SPECS[0]!.key
    const c = spawn(process.execPath, ['scripts/shoot.ts', base + '/canvas?film=' + F.id, join(dir, 'panel.png'), '--cookie', 'pop_sid=' + sa, '--wait', '2500', '--w', '1600', '--h', '1000',
      '--step', 'eval (async()=>{await welcomeGo();return "ok"})()', '--step', 'wait 800',
      '--step', 'eval (async()=>{agtSkRows=null;await agtSkLoad(true);return JSON.stringify({rows:(agtSkRows||[]).length})})()',
      '--step', 'eval (async()=>{if(!document.getElementById("agtSkBtn"))await agtToggle();return "agt"})()', '--step', 'wait 1200',
      '--step', 'eval (()=>{agtTogglePop("skill");return "open"})()', '--step', 'wait 1200',
      '--step', 'eval JSON.stringify({names:[...document.querySelectorAll("#agtSkBd .row b")].map(e=>e.textContent),badges:[...document.querySelectorAll("#agtSkBd .row em")].map(e=>e.textContent)})',
      '--step', `eval (()=>{const b=document.querySelector('#agtSkBd .row[data-id="${first}"] .dt');if(!b)return "nodt";b.click();return "dt"})()`, '--step', 'wait 1500',
      '--step', `shot ${join(dir, 'detail.png')}`,
      '--step', 'eval JSON.stringify({detail:(document.querySelector("#agtSkd")||{}).innerText||""})'])
    let out = ''; c.stdout.on('data', (d) => { out += d }); c.stderr.on('data', (d) => { out += d })
    const [code] = await once(c, 'exit'); writeFileSync(join(dir, 'panel.log'), out)
    assert.equal(code, 0, out.slice(-1500))
    const grab = (k: string) => { const l = out.split('\n').find((x) => x.includes('step → {"' + k + '"')); assert.ok(l, '没拿到 ' + k + '：' + out.slice(-800)); return JSON.parse(l!.slice(l!.indexOf('{'))) }
    const ui = grab('names')
    assert.deepEqual(ui.names.slice(2 + O, 2 + O + S), OSS_SPECS.map((sp) => skills.get(OSS_ID_PREFIX + sp.key)!.name), '真页面下拉：官方之后是开源这几条：' + JSON.stringify(ui))
    assert.deepEqual(ui.badges.slice(2 + O, 2 + O + S), Array(S).fill('开源'), '角标「开源」：' + JSON.stringify(ui))
    const det = grab('detail').detail as string
    const s0 = skills.get(first)!
    assert.ok(det.includes(OSS_SPECS[0]!.author) && det.includes(OSS_SPECS[0]!.license) && det.includes('原文照用') && det.includes(s0.blurb),
      '详情：作者、许可、一句话介绍都在：' + det.slice(0, 600))
  } finally { server.kill() }
  console.log(`✓ 开源 Skill ${OSS_SPECS.length} 条：内置、五项写全且在上限里、正文 = 适配说明 + 上游原文、文件原样（切开的拼回一致）、≤2 万字、回包 <12 万、带 LICENSE / NOTICE、适配说明点名的工具都在、再种不推版本；下拉在官方之后 MiniMax 之前、作者对、用户的 AI 清单也有；真页面角标「开源」、详情写作者和许可`)
} finally {
  if (!process.env.KEEP) rmSync(dir, { recursive: true, force: true })
}
