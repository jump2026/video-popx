/**
 * 剧本卡能复制（2026-10-15 用户要的）。全新临时库，走真路由 POST /api/films/:id/graph（画布 ⌘C⌘V / ⌘D 发的就是它）。
 *
 * 验：同片复制 → 作品文件整份拷进新目录（草稿区不拷）、副本卡指着新目录、不带对话、记 copiedFrom；原作品一个字不动；
 * 跨片粘贴（自己的另一部片）→ 文件拷进那部片；别人的片 → 拒；在副本上开对话（bindScreenplayWork）→ 绑副本目录、作品状态从原作品抄；
 * 新作品取名撞到副本的目录 → 自动加后缀；莎莎的 copy_cards 同样能复制剧本卡。
 *
 *   node scripts/check-screenplay-copy.ts
 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { join } from 'node:path'
import { createServer as netServer } from 'node:net'

const dir = mkdtempSync('/tmp/popx-sp-copy-'); process.env.DATA_DIR = dir
const { users, sessions, films, nodes, agentFiles, agentSessions, db } = await import('../src/db/index.ts')
const { screenplaySessions, patchState, claimWorkKey } = await import('../src/domain/screenplay.ts')
const { bindScreenplayWork } = await import('../src/domain/screenplay-agent.ts')
const { AGENT_TOOLS } = await import('../src/domain/agent.ts')
users.upsert({ sub: 'sp-owner', username: 'sp-owner', name: '所有者', picture: '' }, 'sp-owner')
users.upsert({ sub: 'sp-other', username: 'sp-other', name: '别人', picture: '' }, 'sp-owner')
db.prepare('UPDATE users SET welcomedAt=?').run(Date.now())
const A = films.create({ title: '源片', ownerSub: 'sp-owner' }), B = films.create({ title: '另一部', ownerSub: 'sp-owner' })
const C = films.create({ title: '别人的片', ownerSub: 'sp-other' })
// 原作品：三份正文 + 一份草稿，一条剧本会话绑着
const files: Record<string, string> = { 'script/yangpian/skeleton.md': '# 大纲', 'script/yangpian/data/characters.md': '# 人物', 'script/yangpian/data/scripts/EP001.md': '第一集正文' }
for (const [p, c] of Object.entries(files)) agentFiles.write(A.id, p, c)
agentFiles.write(A.id, 'script/yangpian_draft/data/scripts/EP001.md', '改到一半')
const s0 = agentSessions.create('sp-owner', A.id, '样片剧本')
screenplaySessions.create(s0.id, A.id, 'create')
const card = nodes.create(A.id, { type: 'screenplay', name: '样片', x: 0, y: 0, data: { type: 'screenplay', sessionId: s0.id,
  script_content: { work_key: 'yangpian', vfs_paths: [] }, file_desc: '《样片》这部剧本是原创的，文件都在 script/yangpian/data 里；故事大纲在 script/yangpian/skeleton.md。' } })
screenplaySessions.patch(s0.id, { nodeId: card.id, workKey: 'yangpian' })
patchState(s0.id, (s) => { s.title = '样片'; s.checkpoint = 'episodes' as never })
const sid = sessions.create('sp-owner'), sidOther = sessions.create('sp-other')

const port = await new Promise<number>((ok) => { const s = netServer().listen(0, () => { const p = (s.address() as { port: number }).port; s.close(() => ok(p)) }) })
const server = spawn(process.execPath, ['src/server.ts'], { env: { ...process.env, PORT: String(port), HOST: '127.0.0.1' }, stdio: 'ignore' })
const paste = (who: string, filmId: string, id: string) => fetch(`http://127.0.0.1:${port}/api/films/${filmId}/graph`, {
  method: 'POST', headers: { cookie: 'pop_sid=' + who, 'content-type': 'application/json' },
  body: JSON.stringify({ draft: true, ops: [{ op: 'addNode', copyFrom: card.id, node: { id, type: 'screenplay', name: '样片', x: 600, y: 0, data: card.data } }] }),
})
const filesOf = (filmId: string, key: string) => agentFiles.list(filmId).map((f) => f.path).filter((p) => p.startsWith('script/' + key + '/')).sort()
try {
  for (let i = 0; i < 100; i++) { try { await fetch(`http://127.0.0.1:${port}`); break } catch { await new Promise((r) => setTimeout(r, 100)) } }
  // ① 同片复制
  let r = await paste(sid, A.id, 'copy-a')
  assert.equal(r.status, 200, await r.clone().text())
  const ca = nodes.get('copy-a')!
  const sc = ca.data.script_content as { work_key: string; vfs_paths: unknown[] }
  assert.equal(sc.work_key, 'yangpian_copy', '另起作品目录')
  assert.deepEqual(filesOf(A.id, 'yangpian_copy'), Object.keys(files).map((p) => p.replace('script/yangpian/', 'script/yangpian_copy/')).sort(), '三份正文拷过去')
  assert.ok(!agentFiles.list(A.id).some((f) => f.path.startsWith('script/yangpian_copy_draft/')), '草稿区不拷')
  assert.equal(agentFiles.read(A.id, 'script/yangpian_copy/data/scripts/EP001.md')?.content, '第一集正文')
  assert.ok(Array.isArray(sc.vfs_paths) && sc.vfs_paths.length > 0, '目录照新目录重建')
  assert.ok(String(ca.data.file_desc).includes('script/yangpian_copy/') && !String(ca.data.file_desc).includes('script/yangpian/'), '说明里的路径换成副本的')
  assert.ok(!ca.data.sessionId && (ca.data.copiedFrom as { nodeId: string }).nodeId === card.id, '不带对话、记着从哪张来')
  assert.deepEqual(filesOf(A.id, 'yangpian'), Object.keys(files).sort(), '原作品一个文件不少')
  assert.equal((nodes.get(card.id)!.data.script_content as { work_key: string }).work_key, 'yangpian')
  // ② 跨片粘贴到自己的另一部片
  r = await paste(sid, B.id, 'copy-b')
  assert.equal(r.status, 200, await r.clone().text())
  assert.equal(filesOf(B.id, 'yangpian_copy').length, 3, '文件拷进目标片的工作区')
  // ③ 别人往自己的片里粘我的剧本卡 → 拒
  r = await paste(sidOther, C.id, 'copy-c')
  assert.equal(r.status, 400, '别人的片复制不过去')
  assert.equal(nodes.get('copy-c'), null)
  // ④ 在副本上开对话：绑副本目录、作品状态从原作品抄
  const s1 = agentSessions.create('sp-owner', B.id, '')
  screenplaySessions.create(s1.id, B.id, 'create')
  const bound = bindScreenplayWork(s1.id, 'copy-b')!
  assert.equal(bound.workKey, 'yangpian_copy')
  assert.equal(bound.state.title, '样片', '标题从原作品那条会话抄')
  assert.equal(String(bound.state.checkpoint), 'episodes', '进度从原作品抄')
  // ⑤ 新作品想用的名字撞到副本目录 → 加后缀
  assert.equal(claimWorkKey(A.id, 'yangpian_copy'), 'yangpian_copy_2')
  // ⑥ 莎莎 copy_cards 也能复制剧本卡
  const tool = AGENT_TOOLS.find((t) => t.name === 'copy_cards')!
  const ctx = { user: users.get('sp-owner'), emit: () => {}, gate: () => ({ ok: true }), signal: new AbortController().signal, turnTexts: ['复制剧本卡'],
    session: { id: 'x', ownerSub: 'sp-owner', filmId: A.id, canvasId: null, autoSpend: 0, autonomy: 'balanced', model: '', groupName: '' } }
  const out = JSON.stringify(await tool.run({ nodeIds: [card.id], group: null, layout: null, besideNodeId: null, side: null } as never, ctx as never))
  const made = nodes.list(A.id).filter((n) => n.type === 'screenplay' && n.id !== card.id && n.id !== 'copy-a')
  assert.equal(made.length, 1, out)
  assert.equal((made[0]!.data.script_content as { work_key: string }).work_key, 'yangpian_copy_2', '第二份副本再起一个目录')
  assert.equal(filesOf(A.id, 'yangpian_copy_2').length, 3)
  // ⑦ 真页面：点剧本卡 → copy → 整页跳到 B → paste，B 上多一张剧本卡、指着它自己的作品目录（画布不再弹「剧本卡不能复制」）
  const fire = (type: string) => `eval (function(){var dt=new DataTransfer();${type === 'paste' ? 'dt.setData("text/plain",PASTE_MARK);' : ''}document.dispatchEvent(new ClipboardEvent("${type}",{clipboardData:dt,bubbles:true,cancelable:true}));return (document.querySelector("#toast")||{}).textContent})()`
  const before = nodes.list(B.id).filter((n) => n.type === 'screenplay').length
  const child = spawn(process.execPath, ['scripts/shoot.ts', `http://127.0.0.1:${port}/canvas?film=${A.id}`, join(dir, 'sp.png'), '--cookie', 'pop_sid=' + sid, '--wait', '1600',
    ...['eval (async()=>{await welcomeGo();fitView();return "A"})()', 'wait 800', `tap .node[data-id="${card.id}"]`, 'wait 300', fire('copy'), 'wait 300',
      `eval (function(){location.href="/canvas?film=${B.id}";return "B"})()`, 'wait 3000', 'eval (async()=>{await welcomeGo();return "ok"})()', 'wait 600', fire('paste'), 'wait 1800',
    ].flatMap((x) => ['--step', x])])
  let log = ''; child.stdout.on('data', (d) => { log += d }); child.stderr.on('data', (d) => { log += d })
  const [code] = await once(child, 'exit')
  assert.equal(code, 0, log.slice(-1200))
  assert.ok(!log.includes('剧本卡不能复制'), '画布不再拦')
  const pastedSp = nodes.list(B.id).filter((n) => n.type === 'screenplay')
  assert.equal(pastedSp.length, before + 1, '真页面上粘出一张剧本卡：' + log.split('\n').filter((l) => l.includes('step →')).slice(-4).join(' | '))
  const k = (pastedSp.at(-1)!.data.script_content as { work_key: string }).work_key
  assert.ok(k.startsWith('yangpian_copy') && filesOf(B.id, k).length === 3, '指着它自己的作品目录：' + k)
  console.log('✓ 剧本卡复制：同片 / 跨片拷作品文件另起目录（草稿不拷）、不带对话、原作品不动；别人的片拒；副本上开对话绑副本目录、状态从原作品抄；新作品撞名加后缀；copy_cards 同样能复制；真页面点卡复制、换片粘贴出一张指着自己目录的剧本卡')
} finally {
  server.kill()
  rmSync(dir, { recursive: true, force: true })
}
