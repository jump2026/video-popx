/**
 * Skill 大库（输入框 Skill 下拉右上角「全部」）在停靠 / 浮窗两种形态下都得是整页模态：
 * 遮罩盖满整页、点遮罩空白处关、按页签那一行拖得动（2026-10-15 用户报浮窗态「拖不动、点别处关不掉」）。
 *
 * 浮窗态那一半是这条的由来：浮窗的 #agt 带 backdrop-filter，会给里面 position:fixed 的遮罩当包含块，
 * 遮罩只盖住 398×638 的面板、1120 宽的大库半截出屏，点面板外面落在画布上。停靠态没有那层毛玻璃，只测停靠测不出来。
 * 全新临时库、假账号，不花钱。KEEP=1 留下截图。
 *
 *   node scripts/check-agent-skill-lib-browser.ts
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawn } from 'node:child_process'
import { once } from 'node:events'

const dir = mkdtempSync(join(tmpdir(), 'popx-skill-lib-')); process.env.DATA_DIR = dir
const { users, sessions, films, db } = await import('../src/db/index.ts')
const { seedBuiltins } = await import('../src/domain/skills.ts')
users.upsert({ sub: 'lib-o', username: 'lib-o', name: '所有者', picture: '' }, 'lib-o')
db.prepare('UPDATE users SET welcomedAt=?').run(Date.now())
seedBuiltins()
const sid = sessions.create('lib-o')
const F = films.create({ title: '大库', ownerSub: 'lib-o' })
const port = String(43000 + Math.floor(Math.random() * 9000)), base = 'http://127.0.0.1:' + port
const server = spawn(process.execPath, ['src/server.ts'], { env: { ...process.env, PORT: port, HOST: '127.0.0.1' }, stdio: 'ignore' })
let bad = 0
try {
  for (let i = 0; i < 100; i++) { try { await fetch(base); break } catch { await new Promise((r) => setTimeout(r, 100)) } }
  const probe = (tag: string) => `eval JSON.stringify((()=>{const m=document.getElementById("agtLibMask"),l=document.getElementById("agtLib");if(!m||!l)return{${tag}:"无"};const mr=m.getBoundingClientRect(),lr=l.getBoundingClientRect(),h=l.querySelector(".lh").getBoundingClientRect();const at=document.elementFromPoint(40,innerHeight-40);return{${tag}:1,on:m.classList.contains("on"),mask:[mr.x,mr.y,mr.width,mr.height].map(Math.round),lib:[lr.x,lr.y,lr.width,lr.height].map(Math.round),head:[Math.round(h.x+h.width/2),Math.round(h.y+8)],corner:at?(at.id||at.className||at.tagName):null,vw:innerWidth,vh:innerHeight}})())`
  for (const mode of ['side', 'float']) {
    const out = join(dir, mode)
    const args = ['scripts/shoot.ts', base + '/canvas?film=' + F.id, out + '-0.png', '--cookie', 'pop_sid=' + sid, '--wait', '2500', '--w', '1600', '--h', '1000',
      '--pre', `try{localStorage.setItem("popxtv.agentLayout",${JSON.stringify(mode)});localStorage.setItem("popxtv.agt.setup","1")}catch(e){}`,
      '--step', 'eval (async()=>{if(window.welcomeGo)await welcomeGo();const w=document.getElementById("welcome");if(w)w.remove();return "ok"})()', '--step', 'wait 600',
      '--step', 'eval (async()=>{if(!document.getElementById("agtSkBtn"))await agtToggle();return "agt"})()', '--step', 'wait 1200',
      '--step', 'eval (()=>{agtTogglePop("skill");return "open"})()', '--step', 'wait 1200',
      '--step', 'tap #agtSkAllTop', '--step', 'wait 900',
      '--step', `shot ${out}-1.png`,
      '--step', probe('opened'),
      // 拖页签那一行的空白处（中点偏右，避开页签和关闭键）
      '--step', 'eval (()=>{const h=document.querySelector("#agtLib .lh");const r=h.getBoundingClientRect();window.__lh=[Math.round(r.x+r.width/2),Math.round(r.y+r.height/2)];return JSON.stringify(window.__lh)})()',
      '--step', 'eval JSON.stringify((()=>{const r=document.getElementById("agtLib").getBoundingClientRect();return{before:[Math.round(r.x),Math.round(r.y)]}})())',
    ]
    // 坐标拖：先读出那一行的中点再拖
    const c1 = spawn(process.execPath, args, { stdio: ['ignore', 'pipe', 'pipe'] })
    let o1 = ''; c1.stdout.on('data', (d) => { o1 += d }); c1.stderr.on('data', (d) => { o1 += d })
    await once(c1, 'exit')
    writeFileSync(out + '-a.log', o1)
    const opened = JSON.parse((o1.split('\n').find((l) => l.includes('"opened"')) || '{}').replace(/^[^{]*/, '') || '{}')
    const lh = JSON.parse((o1.split('\n').reverse().find((l) => /step → \[\d+,\d+\]/.test(l)) || '[0,0]').replace(/^[^[]*/, '') || '[0,0]')
    // 第二趟：开大库 → 拖页签行空白处 → 读位置 → 点左下角（遮罩空白处）→ 读开没开
    const args2 = args.slice(0, args.indexOf(`shot ${out}-1.png`) - 1).concat([
      '--step', `drag ${lh[0]},${lh[1]}@-200,-60`, '--step', 'wait 300',
      '--step', 'eval JSON.stringify((()=>{const r=document.getElementById("agtLib").getBoundingClientRect();return{dragged:[Math.round(r.x),Math.round(r.y)]}})())',
      '--step', `shot ${out}-2.png`,
      '--step', 'tap 40,900', '--step', 'wait 500',
      '--step', 'eval JSON.stringify({afterOutside:document.getElementById("agtLibMask").classList.contains("on")})',
      '--step', `shot ${out}-3.png`,
    ])
    const c2 = spawn(process.execPath, args2, { stdio: ['ignore', 'pipe', 'pipe'] })
    let o2 = ''; c2.stdout.on('data', (d) => { o2 += d }); c2.stderr.on('data', (d) => { o2 += d })
    await once(c2, 'exit')
    writeFileSync(out + '-b.log', o2)
    const pick = (s: string, k: string) => { const l = s.split('\n').find((x) => x.includes('"' + k + '"')); return l ? JSON.parse(l.replace(/^[^{]*/, '')) : null }
    const before = pick(o1, 'before'), dragged = pick(o2, 'dragged'), after = pick(o2, 'afterOutside')
    const moved = before && dragged ? Math.abs(dragged.dragged[0] - before.before[0]) + Math.abs(dragged.dragged[1] - before.before[1]) : 0
    const coverAll = opened && opened.mask && opened.mask[2] === opened.vw && opened.mask[3] === opened.vh
    console.log(`\n== ${mode === 'side' ? '停靠' : '浮窗'}`)
    console.log('  开了：', JSON.stringify(opened))
    console.log(`  遮罩盖满整页：${coverAll ? '是' : '否'}`)
    console.log(`  拖页签行：挪了 ${moved}px（${before ? before.before : '?'} → ${dragged ? dragged.dragged : '?'}）`)
    console.log(`  点左下角空白处后还开着：${after ? after.afterOutside : '?'}`)
    if (!coverAll || !after || after.afterOutside !== false || moved < 100) bad++
  }
} finally { server.kill() }
console.log(bad ? `\n✗ ${bad} 种形态不过` : '\n✓ 两种形态都过：遮罩盖满整页、拖得动、点空白处关')
if (!process.env.KEEP) rmSync(dir, { recursive: true, force: true })
process.exit(bad ? 1 : 0)
