/**
 * 删组 / 删资源卡之后 Ctrl+Z 能不能回来（2026-10-15 用户报：「ctrl+z 回不来删除的组和资源」）。
 * 全新临时库、真点真按键：tap 选中、按 Delete 删、按 ctrl+z 撤，每一步把焦点在谁身上、画布上还剩什么打出来。
 *
 *   node scripts/check-undo-delete-browser.ts
 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { spawn, execFileSync } from 'node:child_process'
import { once } from 'node:events'

const dir = mkdtempSync('/tmp/popx-undo-delete-'); process.env.DATA_DIR = dir
const { users, sessions, films, artifacts } = await import('../src/db/index.ts')
const { applyOps } = await import('../src/domain/graph.ts')
users.upsert({ sub: 'ud-owner', username: 'ud-owner', name: '撤销删除', picture: '' }, 'ud-owner')
const sid = sessions.create('ud-owner'), film = films.create({ title: '撤销删除验证', ownerSub: 'ud-owner' })
execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=320x180', '-frames:v', '1', join(dir, 'pic.png')])
applyOps(film.id, [
  { op: 'addNode', node: { id: 'g', type: 'group', name: '一组', x: 60, y: 80, w: 900, h: 420 } },
  { op: 'addNode', node: { id: 'a', type: 'text', name: '组员甲', x: 100, y: 160, params: { text: '甲' } } },
  { op: 'addNode', node: { id: 'b', type: 'text', name: '组员乙', x: 520, y: 160, params: { text: '乙' } } },
  { op: 'updateNode', id: 'a', patch: { parentId: 'g' } }, { op: 'updateNode', id: 'b', patch: { parentId: 'g' } },
  { op: 'addNode', node: { id: 'res', type: 'upload', name: '上传的图', x: 1100, y: 160, params: { path: 'pic.png' } } },
  { op: 'addNode', node: { id: 'hist', type: 'image', name: '历史里挑的图', x: 100, y: 600 } },
] as never)
const made = artifacts.create({ filmId: film.id, nodeId: 'hist', kind: 'image', model: 'fixture', prompt: '', params: {} })
artifacts.patch(made.id, { status: 'completed', path: 'pic.png', points: 0 })
const port = String(36000 + Math.floor(Math.random() * 10000)), base = 'http://127.0.0.1:' + port
const server = spawn(process.execPath, ['src/server.ts'], { env: { ...process.env, PORT: port, HOST: '127.0.0.1' }, stdio: 'ignore' })
const state = (tag: string) => `eval JSON.stringify({${tag}:true,ids:G().nodes.map(n=>n.id).sort().join(","),sel:[...selN].join(","),focus:document.activeElement&&(document.activeElement.id||document.activeElement.className||document.activeElement.tagName),undo:undoStack.length})`
try {
  for (let i = 0; i < 100; i++) { try { await fetch(base); break } catch { await new Promise((r) => setTimeout(r, 100)) } }
  const steps = [
    'eval (async()=>{await welcomeGo();fitView();return "ok"})()', 'wait 1200',
    state('start'),
    // ① 什么都没聚焦：点组标题选中整组 → Delete → ctrl+z
    'tap .node[data-id="g"] .n-h', 'wait 300', state('groupSelected'),
    'key Delete', 'wait 1200', state('groupDeleted'),
    'key ctrl+z', 'wait 1500', state('groupUndone'),
    // ② 资源卡（上传的图）
    'tap .node[data-id="res"]', 'wait 300', state('resSelected'),
    'key Delete', 'wait 1200', state('resDeleted'),
    'key ctrl+z', 'wait 1500', state('resUndone'),
    // ③ 先点进助手的输入框（面板开着、光标在框里），再点画布上的卡删、撤
    'eval (function(){var b=document.getElementById("agtIn");if(!b){if(window.agtToggle)agtToggle();}return !!document.getElementById("agtIn")})()', 'wait 800',
    'tap #agtIn', 'wait 300', state('chatFocused'),
    'tap .node[data-id="hist"]', 'wait 300', state('histSelected'),
    'key Delete', 'wait 1200', state('histDeleted'),
    'key ctrl+z', 'wait 1500', state('histUndone'),
  ]
  const child = spawn(process.execPath, ['scripts/shoot.ts', base + '/canvas?film=' + film.id, join(dir, 'undo.png'), '--cookie', 'pop_sid=' + sid, '--wait', '1600', '--w', '1600', '--h', '1000',
    ...steps.flatMap((s) => ['--step', s])])
  let output = ''; child.stdout.on('data', (d) => { output += d }); child.stderr.on('data', (d) => { output += d })
  const [code] = await once(child, 'exit'); writeFileSync(join(dir, 'browser.log'), output)
  const lines = output.split('\n').filter((l) => /step → \{/.test(l)).map((l) => JSON.parse(l.slice(l.indexOf('{'))))
  for (const l of lines) console.log(JSON.stringify(l))
  assert.equal(code, 0, output.slice(-1500))
  const at = (k: string) => lines.find((l) => l[k])
  const all = 'a,b,g,hist,res'
  assert.ok(!/(^|,)g(,|$)/.test(at('groupDeleted')?.ids ?? 'g'), '组该删掉')
  assert.equal(at('groupUndone')?.ids, all, 'ctrl+z 该把组和组员都拿回来')
  assert.ok(!/res/.test(at('resDeleted')?.ids ?? 'res'), '资源卡该删掉')
  assert.equal(at('resUndone')?.ids, all, 'ctrl+z 该把资源卡拿回来')
  assert.ok(!/hist/.test(at('histDeleted')?.ids ?? 'hist'), '点过输入框之后，画布上的卡照样删得掉')
  assert.equal(at('histUndone')?.ids, all, '点过输入框之后，ctrl+z 照样撤画布')
  console.log('✓ 删组 / 删资源卡 / 点过助手输入框之后删卡，ctrl+z 都拿得回来')
} finally {
  server.kill()
  if (!process.env.KEEP) rmSync(dir, { recursive: true, force: true })
}
