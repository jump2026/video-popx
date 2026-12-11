/**
 * 本机复现片段重拍胶片条的交互：进程内起服务（/tmp 空库）、ffmpeg 造一条 30 秒时间码源片、
 * 走真 HTTP 建源卡 + 重拍卡，再用 shoot.ts（CDP，真指针事件）打开画布：
 *   ① 点重拍卡标题选中 → 条出来 ② 条上点一下加一段 ③ 真拖右把手 +60px ④ 真拖播放头
 * 每步 dump 段 / 把手 / 播放头 / 卡身 <video> 的状态，最后读库里 segRanges。
 * 用户 2026-09-21 报「选片段拖不了时间位置，也不能播放」，这份就是复现它的尺子。
 *
 *   node scripts/check-seg-drag.ts        # 不联网、不下单；需要本机 ffmpeg 和 chromium
 */
import { rm, mkdir } from 'node:fs/promises'
import { execFileSync, spawn } from 'node:child_process'
import { resolve } from 'node:path'

const DIR = '/tmp/popxtv-seg-drag-check'
const PORT = 8938
await rm(DIR, { recursive: true, force: true })
await mkdir(DIR, { recursive: true })
process.env.DATA_DIR = DIR
process.env.HOST = '127.0.0.1'
process.env.PORT = String(PORT)

const { artifacts, canvases, films, nodes, sessions, users } = await import('../src/db/index.ts')
const sub = 'seg-drag-owner'
users.upsert({ sub, username: 'seg-drag', name: '胶片条复现', picture: '' }, 'seg-drag')
users.markWelcomed(sub)   // 不然画布一开是那块「这里是用说话做片子的」欢迎层，什么都点不到
const sid = sessions.create(sub)
const film = films.create({ title: '胶片条复现' } as any)
// 源片：30 秒、1280×720、画面正中印当前秒数，段落跟画面对不对得上一眼看得出
const rel = `films/${film.id}/artifacts/src-30s.mp4`
await mkdir(resolve(DIR, `films/${film.id}/artifacts`), { recursive: true })
execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=24:duration=30',
  '-vf', "drawtext=text='%{pts\\:hms}':fontsize=72:fontcolor=white:x=(w-text_w)/2:y=(h-text_h)/2:box=1:boxcolor=black@0.5",
  '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-t', '30', resolve(DIR, rel)])
const source = nodes.create(film.id, { type: 'video', name: '源片30s', x: 0, y: 0, params: {} })
const made = artifacts.create({ nodeId: source.id, filmId: film.id, kind: 'video', tier: 'draft', model: 'dreamina-seedance-2-5-260628', prompt: 'x', params: {} })
artifacts.patch(made.id, { status: 'completed', path: rel, points: 8 })
artifacts.select(made.id)
const canvasId = canvases.defaultId(film.id)

await import('../src/server.ts')
const base = `http://127.0.0.1:${PORT}`
for (let i = 0; i < 60; i++) { try { await fetch(base + '/', { redirect: 'manual' }); break } catch { if (i === 59) throw new Error('测试服务没有启动'); await new Promise((r) => setTimeout(r, 100)) } }

// 照画布点「片段重拍」发的那一批建卡（模型由服务端定）
const retakeId = '11111111-2222-4333-8444-00000000dead'
const r = await fetch(base + `/api/films/${film.id}/graph`, {
  method: 'POST', headers: { 'content-type': 'application/json', cookie: `pop_sid=${sid}`, 'idempotency-key': 'seg-drag-1' },
  body: JSON.stringify({ canvasId, ops: [
    { op: 'addNode', node: { id: retakeId, type: 'video', name: '源片30s-片段重拍', x: 700, y: 0, params: { segSrc: source.id, segDur: 30 } } },
    { op: 'addEdge', edge: { sourceId: source.id, targetId: retakeId, sourceHandle: 'out', targetHandle: 'in' } },
  ] }),
})
if (r.status !== 200) throw new Error('建卡失败 ' + await r.text())
console.log('重拍卡 params：', JSON.stringify(nodes.get(retakeId)!.params))

// 页面里量条的几何再算落点：条 562 宽；先选中卡让条出来
const LIB = `function box(el){if(!el)return null;var r=el.getBoundingClientRect(),s=getComputedStyle(el);return {tag:el.tagName,cls:String(el.className).slice(0,40),x:Math.round(r.x),y:Math.round(r.y),w:Math.round(r.width),h:Math.round(r.height),cursor:s.cursor,z:s.zIndex,disp:s.display}}
function find(){var tk=document.querySelector('#gbar .gf-tk');var all=tk?[].slice.call(tk.querySelectorAll('*')):[];return {tk:tk,ph:tk?tk.querySelector('.gf-ph'):null,handles:all.filter(function(e){return e.matches('.gf-h')}),segs:all.filter(function(e){return e.matches('.gf-rg')}),wait:tk?tk.querySelector('.gf-wait'):null,video:document.querySelector('[data-id="${retakeId}"] video')}}`
const DUMP = `(function(){${LIB}var f=find();var v=f.video;var n=(window.nodeById?nodeById('${retakeId}'):null);return JSON.stringify({tk:box(f.tk),wait:box(f.wait),ph:box(f.ph),handles:f.handles.map(box),segs:f.segs.map(function(s){var b=box(s);b.title=s.getAttribute('title');return b}),video:v?{paused:v.paused,t:Math.round(v.currentTime*100)/100,ready:v.readyState,preload:v.preload,controls:v.controls,dur:v.duration}:null,segRanges:n&&n.params?n.params.segRanges:null,counter:(document.querySelector('#gbar .gf-n')||{}).textContent||null})})()`
const SELECT = `(function(){var e=document.querySelector('[data-id="${retakeId}"]');if(!e)return JSON.stringify({err:'没这张卡',nodes:document.querySelectorAll('.node').length,welcome:!!document.querySelector('#welcome.on')});var t=e.querySelector('.n-h');var r=(t||e).getBoundingClientRect();return JSON.stringify([Math.round(r.x+r.width/2),Math.round(r.y+(t?r.height/2:14))])})()`
const TKPOS = `(function(){var tk=document.querySelector('#gbar .gf-tk');if(!tk)return '没条';var r=tk.getBoundingClientRect();return JSON.stringify({x:Math.round(r.x),y:Math.round(r.y+r.height/2),w:Math.round(r.width)})})()`

/**
 * **必须异步 spawn，不能 spawnSync**：服务跑在本进程里，spawnSync 会把事件循环按住，
 * 浏览器那头的 Page.navigate 永远等不到响应 —— 第一版就是这样超时的。
 */
function shoot(steps: string[], out: string): Promise<string[]> {
  const args = ['scripts/shoot.ts', `${base}/canvas?film=${film.id}`, out, '--w', '1600', '--h', '1000', '--wait', '3500', '--eval-timeout', '60000', '--cookie', `pop_sid=${sid}`]
  for (const s of steps) args.push('--step', s)
  return new Promise((done) => {
    const p = spawn(process.execPath, args)
    let all = ''
    p.stdout.on('data', (d) => { all += d })
    p.stderr.on('data', (d) => { all += d })
    const killer = setTimeout(() => p.kill('SIGKILL'), 150_000)
    p.on('close', () => {
      clearTimeout(killer)
      const lines = all.split('\n').filter((l) => l.startsWith('step →') || l.startsWith('✓') || /exceptionThrown|Error/.test(l))
      if (!lines.some((l) => l.startsWith('step →'))) console.log('[shoot 原始输出]\n' + all.slice(-3000))
      done(lines)
    })
  })
}

// 第一趟：选中卡，量条的位置
const first = await shoot([`eval ${SELECT}`], '/tmp/popxtv-seg-drag-0.png')
const sel = JSON.parse(first.find((l) => l.startsWith('step →'))!.slice(7).trim()) as [number, number]
const second = await shoot([`tap ${sel[0]},${sel[1]}`, 'wait 1500', `eval ${TKPOS}`, `eval ${DUMP}`], '/tmp/popxtv-seg-drag-1.png')
console.log(second.join('\n'))
// second 里的 step 行：[0] TKPOS、[1] DUMP（tap 和 wait 不吐 step 行）
const tk = JSON.parse(second.filter((l) => l.startsWith('step →'))[0]!.slice(7).trim()) as { x: number; y: number; w: number }
// 25% 处点一下 → 段 [5,10]；右把手中心 ≈ x + 10/30·w − 6；播放头在 x+8
const tapX = Math.round(tk.x + tk.w * 0.25), rh = Math.round(tk.x + tk.w * (10 / 30) - 6), ph = tk.x + 8
const third = await shoot([
  `tap ${sel[0]},${sel[1]}`, 'wait 1500',
  `tap ${tapX},${tk.y}`, 'wait 1200', `eval ${DUMP}`, 'shot /tmp/popxtv-seg-drag-2-tap.png',
  `drag ${rh},${tk.y}@60,0`, 'wait 1500', `eval ${DUMP}`, 'shot /tmp/popxtv-seg-drag-3-handle.png',
  `drag ${ph},${tk.y}@150,0`, 'wait 800', `eval ${DUMP}`, 'shot /tmp/popxtv-seg-drag-4-ph.png',
], '/tmp/popxtv-seg-drag-5.png')
console.log(third.join('\n'))
console.log('库里 segRanges：', JSON.stringify(nodes.get(retakeId)!.params.segRanges))
process.exit(0)
