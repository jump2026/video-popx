/**
 * 生成中卡面的流动渐变（2026-10-15，web/gen-look.ts + domain/gen-look.ts）。全新临时库、假账号，不花钱。
 *
 *   ① 有 WebGL2（--webgl，SwiftShader 软件渲染）：一张画布 20 张在跑的卡（12 图 + 8 视频）全由着色器画、CSS 色斑停掉、画布上真有颜色；
 *      整页只建了一个 WebGL 上下文；量一段心跳（主线程每 16ms 一拍的实际间隔），再关掉着色器退回 CSS 色斑量同一段，两边对比；
 *   ② 没有 WebGL：卡面退回 CSS 色斑，不出黑卡、不报错；
 *   ③ 后台「模型」页：视频档上头有编辑器、三张预览卡由着色器在画；拖滑杆、导入 paper.design 链接 → 未保存；保存 → 接口回新参数、图片那档不动；
 *      不是管理员 POST 被拒。
 *
 *   node scripts/check-gen-look-browser.ts
 */
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { spawn } from 'node:child_process'
import { once } from 'node:events'

const dir = mkdtempSync('/tmp/popx-genlook-'); process.env.DATA_DIR = dir
const { users, sessions, films, nodes, artifacts, db } = await import('../src/db/index.ts')
users.upsert({ sub: 'gl-o', username: 'gl-o', name: '所有者', picture: '' }, 'gl-o')
users.upsert({ sub: 'gl-m', username: 'gl-m', name: '成员', picture: '' }, 'gl-o')
db.prepare('UPDATE users SET welcomedAt=?').run(Date.now())
const F = films.create({ title: '在跑的卡', ownerSub: 'gl-o' })
for (let i = 0; i < 20; i++) {
  const video = i >= 12
  const n = nodes.create(F.id, { type: video ? 'video' : 'image', name: (video ? '视频 ' : '图 ') + i, x: (i % 5) * 420, y: Math.floor(i / 5) * 300,
    params: { aspectRatio: i % 3 === 0 ? '9:16' : '16:9' } })
  // 带一条 running 的产物和 jobId：不然开机恢复会当成「上次没跑起来」把卡判失败（run.ts 的 unstickRuns / interruptSubmissions）
  const a = artifacts.create({ filmId: F.id, nodeId: n.id, kind: video ? 'video' : 'image', model: 'fixture', prompt: 'p', params: {} })
  artifacts.patch(a.id, { status: 'running', jobId: 'fixture-' + i })
  nodes.update(n.id, { data: { run: { status: 'running', artifactId: a.id, jobId: 'fixture-' + i, at: Date.now() } } })
}
const so = sessions.create('gl-o'), sm = sessions.create('gl-m')
const port = String(41000 + Math.floor(Math.random() * 9000)), base = 'http://127.0.0.1:' + port
const server = spawn(process.execPath, ['src/server.ts'], { env: { ...process.env, PORT: port, HOST: '127.0.0.1' }, stdio: 'ignore' })
/* 页面脚本跑之前装上：数整页一共建了几个 WebGL 上下文（普通 canvas 和 OffscreenCanvas 都算）。
   shoot.ts 载入后还会再跑一遍 --pre，所以要幂等，不然计数被清回 0 */
const SOFT = 'try{localStorage.setItem("popxtv.glk.soft","1")}catch(e){};'
const PRE = '(()=>{if(window.__ctxHooked)return;window.__ctxHooked=1;window.__ctx=0;for(const P of [HTMLCanvasElement.prototype,typeof OffscreenCanvas==="function"?OffscreenCanvas.prototype:null]){if(!P)continue;const o=P.getContext;P.getContext=function(...a){if(String(a[0]).startsWith("webgl"))window.__ctx++;return o.apply(this,a)}}})()'
const shoot = async (sid: string, url: string, steps: string[], png: string, webgl: boolean, soft = false) => {
  const c = spawn(process.execPath, ['scripts/shoot.ts', base + url, join(dir, png), '--cookie', 'pop_sid=' + sid, '--wait', '2500', '--w', '1600', '--h', '1000',
    '--pre', (soft ? SOFT : '') + PRE, ...(webgl ? ['--webgl'] : []), ...steps.flatMap((s) => ['--step', s])])
  let out = ''; c.stdout.on('data', (d) => { out += d }); c.stderr.on('data', (d) => { out += d })
  const [code] = await once(c, 'exit'); writeFileSync(join(dir, png + '.log'), out)
  assert.equal(code, 0, out.slice(-1500))
  return out.split('\n').filter((l) => /step → \{/.test(l)).map((l) => JSON.parse(l.slice(l.indexOf('{'))))
}
const at = (arr: Record<string, unknown>[], k: string) => (arr.find((x) => k in x) ?? {}) as any
/* 心跳：主线程每 16ms 排一拍，量 4 秒里实际间隔的平均和最大（无头软件渲染，绝对值偏低、两边相对比较有效） */
const beat = (tag: string) => `eval (async()=>{const g=[];let p=performance.now();const id=setInterval(()=>{const n=performance.now();g.push(n-p);p=n},16);await new Promise(r=>setTimeout(r,4000));clearInterval(id);g.sort((a,b)=>a-b);return JSON.stringify({${tag}:Math.round(g.reduce((a,b)=>a+b,0)/g.length*10)/10,max:Math.round(g[g.length-1]),p95:Math.round(g[Math.floor(g.length*.95)])})})()`
/* 读一块卡面画布中心的颜色：bitmaprenderer 的画布能被 drawImage 读回来 */
const px = 'eval JSON.stringify({px:(()=>{const c=document.querySelector(".n-ph.gen.gl-on canvas.n-gl");if(!c)return null;const t=document.createElement("canvas");t.width=c.width;t.height=c.height;const x=t.getContext("2d");x.drawImage(c,0,0);return [...x.getImageData(c.width>>1,c.height>>1,1,1).data]})()})'
try {
  for (let i = 0; i < 100; i++) { try { await fetch(base); break } catch { await new Promise((r) => setTimeout(r, 100)) } }

  // ① 有 WebGL2（无头里只有 SwiftShader 软件渲染，用 popxtv.glk.soft 放行）：着色器画得出来、整页一个上下文；然后预算守卫在软件渲染上该降档、再退回 CSS
  const a = await shoot(so, '/canvas?film=' + F.id, [
    'eval (async()=>{await welcomeGo();return "ok"})()', 'wait 1500', `shot ${join(dir, 'a-gl.png')}`,
    'eval JSON.stringify({cards:document.querySelectorAll(".n-ph.gen").length,glOn:document.querySelectorAll(".n-ph.gen.gl-on").length,cv:document.querySelectorAll("canvas.n-gl").length,meshShown:[...document.querySelectorAll(".n-ph.gen.gl-on .n-mesh")].filter(e=>getComputedStyle(e).display!=="none").length,anim:(document.querySelector(".n-ph.gen.gl-on")?getComputedStyle(document.querySelector(".n-ph.gen.gl-on")).animationName:"?"),ctx:window.__ctx,dead:GLK.dead,w:(document.querySelector("canvas.n-gl")||{}).width})',
    px,
    beat('gl'),
    'eval (async()=>{const t=performance.now();for(let i=0;i<120&&!GLK.dead;i++)await new Promise(r=>setTimeout(r,250));return JSON.stringify({guard:Math.round((performance.now()-t)/1000),slowed:GLK.slowed,dead2:GLK.dead,left:document.querySelectorAll(".gl-on").length})})()',
    beat('css'),
  ], 'a.png', true, true)
  const g = at(a, 'cards')
  assert.ok(g.cards === 20 && g.glOn === 20 && g.cv === 20 && g.meshShown === 0 && g.anim === 'none' && g.ctx === 1 && !g.dead && g.w > 0 && g.w <= 224,
    '20 张在跑的卡全由着色器画、CSS 色斑停掉、整页只建了 1 个 WebGL 上下文、渲染宽 ≤ 224：' + JSON.stringify(g))
  const p = at(a, 'px').px as number[]
  assert.ok(p && p[3] > 0 && (p[0] + p[1] + p[2]) > 60, '画布上真有颜色：' + JSON.stringify(p))
  const gl = at(a, 'gl'), gd = at(a, 'guard'), css = at(a, 'css')
  assert.ok(gd.slowed && gd.dead2 && gd.left === 0, '软件渲染上预算守卫先降档、再整个退回 CSS 色斑：' + JSON.stringify(gd))
  assert.ok(css.css < 40, '退回之后主线程恢复：' + JSON.stringify(css))
  console.log(`  SwiftShader（CPU 软件渲染）上 20 张卡：着色器那几秒主线程心跳平均 ${gl.gl} / 最长 ${gl.max} ms；守卫 ${gd.guard} 秒内降档并退回 CSS，之后平均 ${css.css} / 最长 ${css.max} ms`)

  // ①b 不放行：一认出是软件渲染就不用着色器
  const a2 = await shoot(so, '/canvas?film=' + F.id, [
    'eval (async()=>{await welcomeGo();return "ok"})()', 'wait 2000',
    'eval JSON.stringify({soft:GLK.dead,on:document.querySelectorAll(".gl-on").length,ctx:window.__ctx})',
  ], 'a2.png', true)
  const sf = at(a2, 'soft')
  const swLog = readFileSync(join(dir, 'a2.png.log'), 'utf8')
  assert.ok(sf.soft === true && sf.on === 0 && /软件渲染/.test(swLog), '认出软件渲染：不用着色器、卡面是 CSS 色斑：' + JSON.stringify(sf))

  // ② 没有 WebGL：一直是 CSS 色斑
  const b = await shoot(so, '/canvas?film=' + F.id, [
    'eval (async()=>{await welcomeGo();return "ok"})()', 'wait 2500',
    'eval JSON.stringify({noGl:document.querySelectorAll(".n-ph.gen.gl-on").length,dead:GLK.dead,mesh:[...document.querySelectorAll(".n-ph.gen .n-mesh")].filter(e=>getComputedStyle(e).display!=="none").length,cv:[...document.querySelectorAll("canvas.n-gl")].filter(e=>getComputedStyle(e).display!=="none").length})',
  ], 'b.png', false)
  const nb = at(b, 'noGl')
  assert.ok(nb.noGl === 0 && nb.dead === true && nb.mesh === 80 && nb.cv === 0, '没有 WebGL：20 张卡都是 CSS 色斑（每张 4 层）、画布层不显示：' + JSON.stringify(nb))

  // ③ 后台「模型」页的编辑器
  const paper = 'https://shaders.paper.design/mesh-gradient#colors=ff0000,00ff00,0000ff&distortion=0.3&swirl=0.6&grainMixer=0&grainOverlay=0.2&speed=0.5&scale=1.2&rotation=30&offsetX=0&offsetY=0'
  const c = await shoot(so, '/canvas', [
    'eval (async()=>{await welcomeGo();setView("members");setMemberTab("models");return "ok"})()', 'wait 1500', `shot ${join(dir, 'c-admin.png')}`,
    'eval JSON.stringify({glk:(document.getElementById("glk")||{}).dataset?.kind,pv:document.querySelectorAll("#glk canvas.n-gl").length,pvOn:document.querySelectorAll("#glk .n-ph.gen.gl-on").length,saveOff:document.querySelector("#glk [data-glk-act=save]").disabled,rows:[...document.querySelectorAll("#glk .glk-row > span:first-child")].map(e=>e.textContent).join(","),cols:document.querySelectorAll("#glk .glk-sw").length})',
    'eval (()=>{const r=document.querySelector("#glk input[data-glk=distortion]");r.value="0.2";r.dispatchEvent(new Event("input",{bubbles:true}));return JSON.stringify({moved:GLK.draft.video.distortion,dirty:!!document.querySelector("#glk .glk-dirty"),saveOn:!document.querySelector("#glk [data-glk-act=save]").disabled,lab:document.getElementById("glkv-distortion").textContent})})()',
    `eval (()=>{document.getElementById("glkUrl").value=${JSON.stringify(paper)};document.querySelector("#glk [data-glk-act=import]").click();return JSON.stringify({imported:GLK.draft.video.colors.join(","),sw:GLK.draft.video.swirl,rot:GLK.draft.video.rotation})})()`,
    'wait 600', `shot ${join(dir, 'c-draft.png')}`,
    'eval (async()=>{document.querySelector("#glk [data-glk-act=save]").click();for(let i=0;i<30&&GLK.draft.video;i++)await new Promise(r=>setTimeout(r,100));return JSON.stringify({saved:!GLK.draft.video,dirty2:!!document.querySelector("#glk .glk-dirty")})})()',
  ], 'c.png', true, true)
  const e0 = at(c, 'glk')
  assert.ok(e0.glk === 'video' && e0.pv === 3 && e0.pvOn === 3 && e0.saveOff && e0.cols === 4 &&
    e0.rows === '颜色,扭曲,漩涡,颗粒混合,颗粒叠加,速度,缩放,旋转,水平偏移,垂直偏移,压暗,导入', '视频档上头有编辑器、三张预览卡由着色器在画、默认四个颜色：' + JSON.stringify(e0))
  const mv = at(c, 'moved')
  assert.ok(mv.moved === 0.2 && mv.dirty && mv.saveOn && mv.lab === '0.2', '拖滑杆：草稿变了、显示未保存、保存钮能按：' + JSON.stringify(mv))
  const im = at(c, 'imported')
  assert.ok(im.imported === '#ff0000,#00ff00,#0000ff' && im.sw === 0.6 && im.rot === 30, '导入 paper.design 链接：颜色和参数都进草稿：' + JSON.stringify(im))
  assert.ok(at(c, 'saved').saved && !at(c, 'saved').dirty2, '保存之后草稿清掉')
  const now = await (await fetch(base + '/api/gen-look', { headers: { cookie: 'pop_sid=' + sm } })).json() as any
  assert.deepEqual([now.looks.video.colors, now.looks.video.distortion, now.looks.video.swirl, now.looks.video.speed, now.looks.video.grainOverlay],
    [['#ff0000', '#00ff00', '#0000ff'], 0.3, 0.6, 0.5, 0.2], '保存落库：视频档是导入的那组（导入覆盖了先拖的扭曲 0.2）')
  assert.deepEqual(now.looks.image.colors, ['#e0eaff', '#241d9a', '#f75092', '#9f50d3'], '图片档没动，还是默认')
  assert.ok(now.fragment.includes('Paper Shaders') && now.fragment.startsWith('#version 300 es'), '着色器源码带出处、#version 在第一行')
  const deny = await fetch(base + '/api/admin/gen-look', { method: 'POST', headers: { cookie: 'pop_sid=' + sm, 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'video', look: {} }) })
  assert.equal(deny.status, 403, '不是管理员改不了')
  const junk = await fetch(base + '/api/admin/gen-look', { method: 'POST', headers: { cookie: 'pop_sid=' + so, 'content-type': 'application/json' },
    body: JSON.stringify({ kind: 'image', look: { colors: ['nope', '#12345'], distortion: 9, speed: -3 } }) })
  const jj = await junk.json() as any
  assert.deepEqual([jj.looks.image.colors.length, jj.looks.image.distortion, jj.looks.image.speed], [4, 1, 0], '坏值：颜色全不合法退回默认、数夹回范围')
  console.log('✓ 生成中卡面：20 张卡一个上下文、着色器画、CSS 色斑停掉；软件渲染不用 / 太慢自动降档再退回；没 WebGL 退回色斑；后台编辑器预览 / 拖滑杆 / 导入链接 / 保存 / 权限 / 坏值夹回')
} finally {
  server.kill()
  if (!process.env.KEEP) rmSync(dir, { recursive: true, force: true })
}
