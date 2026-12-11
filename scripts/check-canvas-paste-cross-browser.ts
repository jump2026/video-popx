/**
 * 跨页签、跨片复制粘贴 + 多步撤销 + 刷新（2026-10-15 用户要的：「复制后切换浏览器页签的另一个项目粘贴，ctrl+z 多步测试和刷新后」）。
 * 复制写页内一份 + localStorage；选组连组员；两头都在选区的线一起带；跨片粘贴画面拷进这部片的目录。
 *
 * 全新临时库、假账号。换片用整页跳转（页内那份剪贴板就没了，只剩 localStorage 那份 —— 等于新页签 / 刷新）。
 * 复制 / 粘贴发真的 copy / paste 事件给画布自己的处理器（无头里按 ctrl+c 不会触发浏览器的复制命令）；撤销 / 重做用真按键。
 *
 *   node scripts/check-canvas-paste-cross-browser.ts
 */
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { spawn, execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { DatabaseSync } from 'node:sqlite'

const dir = mkdtempSync('/tmp/popx-paste-cross-'); process.env.DATA_DIR = dir
const { users, sessions, films, artifacts } = await import('../src/db/index.ts')
const { applyOps } = await import('../src/domain/graph.ts')
users.upsert({ sub: 'pc-owner', username: 'pc-owner', name: '跨片粘贴', picture: '' }, 'pc-owner')
const sid = sessions.create('pc-owner')
const A = films.create({ title: '源片', ownerSub: 'pc-owner' }), B = films.create({ title: '目标片', ownerSub: 'pc-owner' })
mkdirSync(join(dir, 'films', A.id, 'artifacts'), { recursive: true })
execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=320x180', '-frames:v', '1', join(dir, 'films', A.id, 'artifacts', 'pic.png')])
applyOps(A.id, [
  { op: 'addNode', node: { id: 'g', type: 'group', name: '一组', x: 60, y: 80, w: 1200, h: 520 } },
  { op: 'addNode', node: { id: 'img', type: 'image', name: '组里的图', x: 100, y: 160, params: { prompt: '一只猫' } } },
  { op: 'addNode', node: { id: 'vid', type: 'video', name: '组里的视频', x: 600, y: 160, params: { prompt: '{{Node img}} 动起来' } } },
  { op: 'updateNode', id: 'img', patch: { parentId: 'g' } }, { op: 'updateNode', id: 'vid', patch: { parentId: 'g' } },
  { op: 'addEdge', edge: { sourceId: 'img', sourceHandle: 'out', targetId: 'vid', targetHandle: 'in' } },
] as never)
const art = artifacts.create({ filmId: A.id, nodeId: 'img', kind: 'image', model: 'fixture', prompt: '', params: {} })
artifacts.patch(art.id, { status: 'completed', path: `films/${A.id}/artifacts/pic.png`, points: 0 })

const port = String(36000 + Math.floor(Math.random() * 10000)), base = 'http://127.0.0.1:' + port
const server = spawn(process.execPath, ['src/server.ts'], { env: { ...process.env, PORT: port, HOST: '127.0.0.1' }, stdio: 'ignore' })
/* 发一个真的剪贴板事件给画布：copy 走 copySel、paste 带上画布的暗号走 pasteSel */
const fire = (type: 'copy' | 'paste') => `eval (function(){var dt=new DataTransfer();${type === 'paste' ? 'dt.setData("text/plain",PASTE_MARK);' : ''}document.dispatchEvent(new ClipboardEvent("${type}",{clipboardData:dt,bubbles:true,cancelable:true}));return "${type}"})()`
const state = (tag: string) => `eval JSON.stringify({${tag}:true,n:G().nodes.length,e:G().edges.length,groups:G().nodes.filter(n=>n.type==="group").map(g=>({name:g.name,kids:G().nodes.filter(k=>k.parentId===g.id).length})),names:G().nodes.map(n=>n.name).sort().join("|"),undo:undoStack.length,redo:redoStack.length})`
try {
  for (let i = 0; i < 100; i++) { try { await fetch(base); break } catch { await new Promise((r) => setTimeout(r, 100)) } }
  const steps = [
    'eval (async()=>{await welcomeGo();fitView();return "A"})()', 'wait 1000',
    'tap .node[data-id="g"] .n-h', 'wait 300', fire('copy'), 'wait 300',
    'eval JSON.stringify({stored:(function(){var c=JSON.parse(localStorage.getItem("popxtv:canvas-clipboard-v1")||"null");return c&&{n:c.nodes.length,e:c.edges.length,src:c.sourceFilmId}})()})',
    // 超 4.5MB 存不下：旧的那份要清掉，不然别的页签粘出来的是上一次的（先备份、量完放回去）
    'eval (function(){var keep=localStorage.getItem("popxtv:canvas-clipboard-v1");var ok=clipStore({version:1,copiedAt:Date.now(),expiresAt:Date.now()+1e6,nodes:[{id:"x",data:{s:"a".repeat(5e6)}}]});var gone=localStorage.getItem("popxtv:canvas-clipboard-v1")===null;localStorage.setItem("popxtv:canvas-clipboard-v1",keep);return JSON.stringify({oversize:{ok:ok,gone:gone}})})()',
    // 「换页签」：整页跳到 B，页内那份剪贴板没了
    `eval (function(){location.href="/canvas?film=${B.id}";return "go B"})()`, 'wait 3000',
    'eval (async()=>{await welcomeGo();return "B:"+filmId})()', 'wait 800', state('beforePaste'),
    fire('paste'), 'wait 1800', 'eval JSON.stringify({toast:(document.querySelector("#toast")||{}).textContent})', state('pasted'),
    'eval JSON.stringify({prompt:(G().nodes.find(n=>n.type==="video")||{params:{}}).params.prompt,imgId:(G().nodes.find(n=>n.type==="image")||{}).id})',
    // 多步：粘贴 → 改组名 → 挪图，然后真按 ctrl+z 三次、ctrl+shift+z 三次
    'eval (async()=>{var g=G().nodes.find(n=>n.type==="group");await doOps([{op:"updateNode",id:g.id,patch:{name:"改过的组名"}}]);var i=G().nodes.find(n=>n.type==="image");await doOps([{op:"updateNode",id:i.id,patch:{x:i.x+300}}]);return "edited"})()', 'wait 600', state('edited'),
    'key ctrl+z', 'wait 900', state('undo1'), 'key ctrl+z', 'wait 900', state('undo2'), 'key ctrl+z', 'wait 1200', state('undo3'),
    'key ctrl+shift+z', 'wait 1200', state('redo1'), 'key ctrl+shift+z', 'wait 900', state('redo2'), 'key ctrl+shift+z', 'wait 900', state('redo3'),
    // 刷新：剪贴板还在（localStorage）、再粘一份；撤销历史是页内的，刷新就清了
    'eval (function(){location.reload();return "reload"})()', 'wait 3000',
    'eval (async()=>{await welcomeGo();return "reloaded"})()', 'wait 800', state('reloaded'),
    fire('paste'), 'wait 1800', state('pastedAgain'),
    'key ctrl+z', 'wait 1200', state('undoAfterReload'),
  ]
  const child = spawn(process.execPath, ['scripts/shoot.ts', base + '/canvas?film=' + A.id, join(dir, 'paste.png'), '--cookie', 'pop_sid=' + sid, '--wait', '1600', '--w', '1600', '--h', '1000',
    ...steps.flatMap((s) => ['--step', s])])
  let output = ''; child.stdout.on('data', (d) => { output += d }); child.stderr.on('data', (d) => { output += d })
  const [code] = await once(child, 'exit'); writeFileSync(join(dir, 'browser.log'), output)
  const lines = output.split('\n').filter((l) => /step → \{/.test(l)).map((l) => JSON.parse(l.slice(l.indexOf('{'))))
  for (const l of lines) console.log(JSON.stringify(l))
  assert.equal(code, 0, output.slice(-1500))
  const at = (k: string) => lines.find((l) => l[k]) ?? {}
  assert.deepEqual(at('stored').stored, { n: 3, e: 1, src: A.id }, '复制组：组 + 两个组员 + 中间那条线存进 localStorage')
  assert.deepEqual(at('oversize').oversize, { ok: false, gone: true }, '存不下时回 false、把上一次那份清掉')
  assert.equal(at('beforePaste').n, 0)
  const p = at('pasted')
  assert.ok(p.n === 3 && p.e === 1 && p.groups?.[0]?.kids === 2, '换页签粘过来：组带两个组员、线也在：' + JSON.stringify(p))
  const ref = at('prompt')
  assert.ok(ref.prompt === '{{Node ' + ref.imgId + '}} 动起来', '提示词里引用的卡换成新 id：' + JSON.stringify(ref))
  assert.ok(at('undo1').names.includes('改过的组名') && at('undo1').undo === 2 && at('undo1').redo === 1, '第一下撤掉挪位，改名还在')
  assert.ok(at('undo2').names.includes('一组') && !at('undo2').names.includes('改过的组名'), '第二下撤掉改名')
  assert.equal(at('undo3').n, 0, '第三下撤掉粘贴，画布空了')
  assert.equal(at('redo1').n, 3, '重做粘贴')
  assert.ok(at('redo3').names.includes('改过的组名'), '重做到改名、挪位')
  assert.equal(at('reloaded').undo, 0, '刷新后撤销历史清空（页内的）')
  assert.equal(at('pastedAgain').n, 6, '刷新后剪贴板还在，再粘一份')
  assert.equal(at('undoAfterReload').n, 3, '刷新后新做的那一步照样撤得掉')
  const db = new DatabaseSync(join(dir, 'popxtv.db'), { readOnly: true })
  const copies = db.prepare("SELECT path FROM artifacts WHERE filmId=? AND kind='image' AND status='completed'").all(B.id) as { path: string }[]
  assert.ok(copies.length >= 1 && copies.every((c) => c.path.startsWith(`films/${B.id}/artifacts/paste-`) && existsSync(join(dir, c.path))), '跨片粘贴的图拷进了目标片自己的目录：' + JSON.stringify(copies))
  console.log('✓ 跨页签跨片粘贴：组带组员和线、提示词引用换新 id、画面拷进目标片；粘贴→改名→挪位 三步撤销 / 重做；刷新后剪贴板还在、新的一步照样撤得掉')
} finally {
  server.kill()
  if (!process.env.KEEP) rmSync(dir, { recursive: true, force: true })
}
