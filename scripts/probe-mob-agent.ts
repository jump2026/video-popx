/**
 * 手机档上把 Agent 抽屉里那几张浮层量一遍（用户 2026-08-30 报的「选择模型超出左侧」）。
 *
 * 会话 id 只进 shoot.ts 的参数，**永不进 stdout**（同 ab-run.ts 的规矩）。
 *
 *   PORT=8921 DATA_DIR=/tmp/mtest node scripts/probe-mob-agent.ts
 */
import { spawnSync } from 'node:child_process'
import { DatabaseSync } from 'node:sqlite'

const dir = process.env.DATA_DIR ?? 'data'
const base = process.env.BASE ?? `http://127.0.0.1:${process.env.PORT ?? '8921'}`
const db = new DatabaseSync(`${dir}/popxtv.db`, { readOnly: true })
const row = db.prepare(
  'SELECT s.id FROM sessions s JOIN users u ON u.sub = s.sub'
  + ' WHERE u.role = ? AND s.expiresAt > ? ORDER BY s.expiresAt DESC LIMIT 1',
).get('owner', Date.now()) as { id?: string } | undefined
if (!row?.id) { console.error('没有可用的 owner 会话'); process.exit(1) }
const film = db.prepare('SELECT id FROM films ORDER BY updatedAt DESC LIMIT 1').get() as { id: string }
console.log('片子', film.id)

const box = `(s)=>{const e=document.querySelector(s);if(!e)return s+' 没有';const r=e.getBoundingClientRect();
  return s+' ['+Math.round(r.x)+','+Math.round(r.y)+','+Math.round(r.width)+','+Math.round(r.height)+']'}`
const dump = `JSON.stringify({vw:innerWidth,vh:innerHeight,mob:document.documentElement.className,
  boxes:[${['#agt', '#agt .a-foot', '#agt .a-mdl', '#agt .a-mode', '#agt .a-plus', '#agt .a-sk .a-bd', '#agt .a-at']
    .map((s) => `(${box})('${s}')`).join(',')}]})`

const args = [
  'scripts/shoot.ts', `${base}/canvas?film=${film.id}`, '/tmp/mobmdl.png',
  '--cookie', `pop_sid=${row.id}`,
  ...(process.env.DESK ? ['--w', '1600', '--h', '913'] : ['--w', '393', '--h', '939', '--touch', '--ua', 'iphone']),
  '--wait', '4000',
  '--step', 'eval document.documentElement.className',
  '--step', 'eval (window.agtToggle?agtToggle():"没有 agtToggle")',
  '--step', 'wait 800',
  ...(process.env.ONLY ? [process.env.ONLY] : ['agtMdlBtn', 'agtPlusBtn', 'agtAutoBtn', 'agtSkBtn']).flatMap((id) => [
    '--step', `eval document.querySelector("#${id}").click()`,
    '--step', 'wait 400',
    '--step', `eval ${dump}`,
    ...(process.env.ONLY ? [] : ['--step', `eval document.querySelector("#${id}").click()`]),
  ]),
]
const r = spawnSync('node', args, { encoding: 'utf8' })
process.stdout.write(r.stdout)
process.stderr.write(r.stderr)
