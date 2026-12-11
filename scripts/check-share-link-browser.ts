/**
 * 分享链接（2026-10-15「发布与分享 → 分享链接」）：浮层两行、弹窗改范围即生效、拿到链接的人只读打开、复制项目、收回。
 * 全新临时库、假账号：A 是片主，B 是普通用户（不是管理员）。浏览器真页面 + 真路由。
 *
 *   node scripts/check-share-link-browser.ts
 */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { spawn, execFileSync } from 'node:child_process'
import { once } from 'node:events'

const dir = mkdtempSync('/tmp/popx-share-link-'); process.env.DATA_DIR = dir
const { users, sessions, films, artifacts, agentFiles, db } = await import('../src/db/index.ts')
const { applyOps } = await import('../src/domain/graph.ts')
users.upsert({ sub: 'sl-a', username: 'sl-a', name: '片主', picture: '' }, 'sl-owner')
users.upsert({ sub: 'sl-b', username: 'sl-b', name: '路人', picture: '' }, 'sl-owner')
db.prepare('UPDATE users SET welcomedAt=?').run(Date.now())
const F = films.create({ title: '雨夜', ownerSub: 'sl-a' })
mkdirSync(join(dir, 'uploads', 'sl-a'), { recursive: true }); mkdirSync(join(dir, 'films', F.id, 'artifacts'), { recursive: true })
execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=320x180', '-frames:v', '1', join(dir, 'uploads', 'sl-a', 'up.png')])
execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=320x180', '-frames:v', '1', join(dir, 'films', F.id, 'artifacts', 'gen.png')])
applyOps(F.id, [
  { op: 'addNode', node: { id: 'up', type: 'upload', name: '上传的图', x: 100, y: 100, params: { path: 'uploads/sl-a/up.png' } } },
  { op: 'addNode', node: { id: 'gen', type: 'image', name: '生成的图', x: 600, y: 100, params: { prompt: '雨夜街角' } } },
  { op: 'addNode', node: { id: 'txt', type: 'text', name: '便签', x: 100, y: 500, params: { text: '你好' } } },
] as never)
const art = artifacts.create({ filmId: F.id, nodeId: 'gen', kind: 'image', model: 'fixture', prompt: '', params: {} })
artifacts.patch(art.id, { status: 'completed', path: `films/${F.id}/artifacts/gen.png`, points: 0 })
agentFiles.write(F.id, 'script/rain/skeleton.md', '# 大纲'); agentFiles.write(F.id, 'story_boards/rain/index.md', '片主的分镜表')
const sa = sessions.create('sl-a'), sb = sessions.create('sl-b')
const port = String(36000 + Math.floor(Math.random() * 10000)), base = 'http://127.0.0.1:' + port
const server = spawn(process.execPath, ['src/server.ts'], { env: { ...process.env, PORT: port, HOST: '127.0.0.1' }, stdio: 'ignore' })
const get = (sid: string, p: string) => fetch(base + p, { headers: { cookie: 'pop_sid=' + sid } })
const shoot = async (sid: string, url: string, steps: string[], png: string) => {
  const c = spawn(process.execPath, ['scripts/shoot.ts', base + url, join(dir, png), '--cookie', 'pop_sid=' + sid, '--wait', '2000', '--w', '1600', '--h', '1000', ...steps.flatMap((s) => ['--step', s])])
  let out = ''; c.stdout.on('data', (d) => { out += d }); c.stderr.on('data', (d) => { out += d })
  const [code] = await once(c, 'exit'); writeFileSync(join(dir, png + '.log'), out)
  assert.equal(code, 0, out.slice(-1500))
  return out.split('\n').filter((l) => /step → \{/.test(l)).map((l) => JSON.parse(l.slice(l.indexOf('{'))))
}
try {
  for (let i = 0; i < 100; i++) { try { await fetch(base); break } catch { await new Promise((r) => setTimeout(r, 100)) } }
  assert.equal((await get(sb, '/api/films/' + F.id)).status, 404, '默认只有自己：B 打不开')
  // ① A：顶栏「分享与发布」→ 浮层两行 → 分享链接 → 改成「登录的人都能看」
  const R = (sel: string) => `(r=>[Math.round(r.x),Math.round(r.y),Math.round(r.width),Math.round(r.height*2)/2])(document.querySelector('${sel}').getBoundingClientRect())`
  const a = await shoot(sa, '/canvas?film=' + F.id, [
    'eval (async()=>{await welcomeGo();return "ok"})()', 'wait 800',
    'tap [aria-label="分享与发布"]', 'wait 500', `shot ${join(dir, 'a-pop.png')}`,
    `eval JSON.stringify({pop:!$("#shm").hidden,rows:[...document.querySelectorAll("#shm .shm-row b")].map(e=>e.textContent),shm:${R('#shm')},row:${R('#shm .shm-row')},ic:${R('#shm .shm-ic')},btn:${R('[aria-label="分享与发布"]')}})`,
    'tap #shm .shm-row:nth-of-type(2)', 'wait 800', `shot ${join(dir, 'a-dlg.png')}`,
    `eval JSON.stringify({dlg:$("#shlDlg").open,url:$("#shlUrl").textContent,val:$("#shlVal").textContent,popGone:$("#shm").hidden,box:${R('#shlDlg')},hd:${R('#shlDlg .shl-hd')},copy:${R('#shlDlg .shl-copy')},sel:${R('#shlSel')},copyText:${R('#shlDlg .shl-copy span')}})`,
    'tap #shlSel', 'wait 400', `shot ${join(dir, 'a-dd.png')}`,
    `eval JSON.stringify({dd:!$("#shlDd").hidden,dbox:${R('#shlDd')},ops:[...document.querySelectorAll("#shlDd .shl-op")].map(e=>e.textContent+(e.classList.contains("on")?"*":""))})`,
    'tap #shlDd .shl-op[data-v="public"]', 'wait 800',
    'eval JSON.stringify({after:data.access,val2:$("#shlVal").textContent,ddGone:$("#shlDd").hidden})',
  ], 'a.png')
  const at = (arr: Record<string, unknown>[], k: string) => arr.find((x) => k in x) ?? {}
  const pop = at(a, 'pop') as { pop: boolean; rows: string[]; shm: number[]; row: number[]; ic: number[]; btn: number[] }
  assert.ok(pop.pop && pop.rows.join() === '发布到 TV Show,分享链接', '浮层两行：' + JSON.stringify(pop))
  assert.ok(pop.shm[2] === 360 && Math.abs(pop.shm[3] - 167) <= 2 && pop.shm[1] === pop.btn[1] + pop.btn[3] + 8 && pop.shm[0] + 360 === pop.btn[0] + pop.btn[2], '浮层 360×167、钮下 8、右缘对齐：' + JSON.stringify(pop))
  assert.ok(pop.row[3] >= 56 && pop.row[3] <= 57 && pop.ic[2] === 40 && pop.ic[3] === 40, '行高 56.5、图标块 40×40：' + JSON.stringify(pop))
  const d = at(a, 'dlg') as { dlg: boolean; url: string; val: string; popGone: boolean; box: number[]; hd: number[]; copy: number[]; sel: number[]; copyText: number[] }
  assert.ok(d.copyText[3] <= 20 && d.copyText[0] - d.copy[0] === 30, '「复制链接」一行、图标 14 + 间距 4 之后起字（30）：' + JSON.stringify(d))
  assert.ok(d.dlg && d.url === base + '/canvas?film=' + F.id && d.val === '只有我' && d.popGone, '弹窗：固定链接、默认只有我、浮层收起：' + JSON.stringify(d))
  assert.ok(d.box[2] === 480 && Math.abs(d.box[3] - 256) <= 2 && d.hd[3] === 53 && d.copy[2] === 98 && d.copy[3] === 40 && d.sel[2] === 160 && d.sel[3] === 32, '弹窗 480×256、头 53、复制钮 98×40、下拉 160×32：' + JSON.stringify(d))
  const dd = at(a, 'dd') as { dd: boolean; dbox: number[]; ops: string[] }
  assert.ok(dd.dd && dd.dbox[2] === 200 && dd.dbox[1] + dd.dbox[3] === d.sel[1] - 4 && dd.dbox[0] + 200 === d.sel[0] + 160 && dd.ops.join() === '登录的人都能看,只有我*', '下拉向上弹、距钮 4、右缘对齐、200 宽、当前项高亮：' + JSON.stringify(dd))
  const af = at(a, 'after') as { after: string; val2: string; ddGone: boolean }
  assert.ok(af.after === 'public' && af.val2 === '登录的人都能看' && af.ddGone, '选了就存：' + JSON.stringify(af))
  // ② B 打开同一个链接：只读、收起创作工具和 Agent、有「复制项目」、左边清单开着、图都在
  assert.equal((await get(sb, '/api/films/' + F.id)).status, 200)
  assert.equal((await get(sb, '/media/uploads/sl-a/up.png')).status, 200, '公开片里卡指着的上传图 B 看得见')
  assert.equal((await get(sb, `/media/films/${F.id}/artifacts/gen.png`)).status, 200, '产物图看得见')
  assert.equal((await get(sb, '/media/uploads/sl-a/nope.png')).status === 200, false, '没被公开片引用的上传文件照旧看不见')
  const files = await (await get(sb, `/api/films/${F.id}/files`)).json() as { files: { file_path: string }[] }
  assert.deepEqual(files.files.map((f) => f.file_path), ['script/rain/skeleton.md'], '只给剧本作品，片主 Agent 的分镜表不给')
  assert.equal((await get(sb, `/api/films/${F.id}/files?file_path=story_boards/rain/index.md`)).status, 404)
  const w = await fetch(base + `/api/films/${F.id}/graph`, { method: 'POST', headers: { cookie: 'pop_sid=' + sb, 'content-type': 'application/json' }, body: JSON.stringify({ ops: [{ op: 'removeNode', id: 'txt' }] }) })
  assert.ok(w.status >= 400, 'B 写不进去：' + w.status)
  const b = await shoot(sb, '/canvas?film=' + F.id, [
    'eval (async()=>{await welcomeGo();return "ok"})()', 'wait 1500', `shot ${join(dir, 'b-view.png')}`,
    'eval JSON.stringify({share:document.body.classList.contains("share-view"),ro:$("#roTxt").textContent,unlock:getComputedStyle($("#roUn")).display,copy:getComputedStyle($("#shareCopy")).display,cbar:getComputedStyle($("#cbar")).display,agt:getComputedStyle(document.querySelector(".agtw")).display,cat:$("#v-canvas").classList.contains("catOn"),nodes:G().nodes.length,tabs:[...document.querySelectorAll(".c-tab")].filter(e=>getComputedStyle(e).display!=="none").map(e=>e.textContent)})',
    // 左栏分享页那一套：320 宽、头 84、列表头 48（搜索 / 筛选 / 展示设置）、行 44、缩略图 36、名字 14
    `eval JSON.stringify({drw:${R('#cat')},head:${R('#cat .c-head')},hd:${R('#catHd')},row:${R('#catList .c-row')},th:${R('#catList .c-row .th')},fs:getComputedStyle(document.querySelector("#catList .c-row .nm")).fontSize,ibs:[...document.querySelectorAll("#catHd .c-ib")].map(e=>e.title+":"+e.getBoundingClientRect().width),more:document.querySelectorAll("#catList [data-cmore]").length,nmRo:$("#catNm").readOnly})`,
    'tap #catList .c-row[data-crow="n:gen"] .c-main', 'wait 900',
    'eval JSON.stringify({picked:selN.has("gen"),bg:getComputedStyle(document.querySelector(\'#catList .c-row[data-crow="n:gen"]\')).backgroundColor,loc:getComputedStyle(document.querySelector(\'#catList .c-row[data-crow="n:gen"] .c-act\')).opacity,bars:getComputedStyle($("#nbar")).display+"/"+getComputedStyle($("#gbar")).display})',
    'tap #catHd [data-cact="type"]', 'wait 400', `shot ${join(dir, 'b-filter.png')}`,
    `eval JSON.stringify({flt:${R('#catPop')},fbtn:${R('#catHd [data-cact="type"]')},fit:${R('#catPop button')},fops:[...document.querySelectorAll("#catPop button")].map(e=>e.textContent+(e.classList.contains("on")?"*":""))})`,
    'tap #catHd [data-cact="disp"]', 'wait 400', `shot ${join(dir, 'b-disp.png')}`,
    `eval JSON.stringify({dsp:${R('#catPop')},dbtn:${R('#catHd [data-cact="disp"]')},dops:[...document.querySelectorAll("#catPop button")].map(e=>e.textContent+(e.classList.contains("on")?"*":""))})`,
    'tap #catPop [data-cdisp="grid"]', 'wait 600', `shot ${join(dir, 'b-grid.png')}`,
    `eval JSON.stringify({tiles:document.querySelectorAll("#catList .c-tile").length,cols:getComputedStyle($("#catList")).gridTemplateColumns,tile:${R('#catList .c-tile')},tt:${R('#catList .c-tile .tt')},pop:$("#catPop").classList.contains("on")})`,
    'eval (async()=>{try{await doOps([{op:"removeNode",id:"txt"}])}catch(e){}return JSON.stringify({blocked:($("#toast")||{}).textContent,still:!!nodeById("txt")})})()',
    'tap #shareCopy', 'wait 2500',
    'eval JSON.stringify({landed:location.search,mine:!data.owner,title:data.film.title,n:G().nodes.length})',
  ], 'b.png')
  const v = at(b, 'share') as Record<string, unknown>
  assert.deepEqual(v, { share: true, ro: '只读 · 片主分享的画布', unlock: 'none', copy: 'flex', cbar: 'none', agt: 'none', cat: true, nodes: 3, tabs: ['画布'] }, 'B 看到的是只读分享页：' + JSON.stringify(v))
  const lp = at(b, 'drw') as { drw: number[]; head: number[]; hd: number[]; row: number[]; th: number[]; fs: string; ibs: string[]; more: number; nmRo: boolean }
  assert.ok(lp.drw[2] === 320 && lp.head[3] === 84 && lp.hd[3] === 48 && lp.row[2] === 303 && lp.row[3] === 44 && lp.row[0] - lp.drw[0] === 8 &&
    lp.th[2] === 36 && lp.th[3] === 36 && lp.th[0] - lp.row[0] === 26 && lp.fs === '14px', '左栏 320、头 84、列表头 48、行 303×44、缩略图 36 起于行内 26、名字 14px：' + JSON.stringify(lp))
  assert.ok(lp.ibs.join() === '搜索:32,筛选：全部:32,展示设置:32' && lp.more === 0 && lp.nmRo, '列表头三颗 32 的图标钮、行上没有「更多操作」、片名不能改：' + JSON.stringify(lp))
  const pk = at(b, 'picked') as { picked: boolean; bg: string; loc: string; bars: string }
  assert.ok(pk.picked && pk.bg === 'rgba(255, 255, 255, 0.15)' && pk.loc === '1' && pk.bars === 'none/none', '点一行：选中、底 15% 白、定位钮常亮、卡上不出动作条和生成面板：' + JSON.stringify(pk))
  const fl = at(b, 'flt') as { flt: number[]; fbtn: number[]; fit: number[]; fops: string[] }
  assert.ok(fl.flt[2] === 180 && fl.flt[0] === fl.fbtn[0] && fl.flt[1] === fl.fbtn[1] + fl.fbtn[3] + 4 && fl.fit[2] === 166 && fl.fit[3] === 36 && fl.fops[0] === '全部*',
    '筛选菜单 180 宽、左对齐按钮、往下 4、项 166×36、当前项标出：' + JSON.stringify(fl))
  const ds = at(b, 'dsp') as { dsp: number[]; dbtn: number[]; dops: string[] }
  assert.ok(ds.dsp[2] === 180 && ds.dsp[0] === ds.dbtn[0] && ds.dsp[1] === ds.dbtn[1] + ds.dbtn[3] + 4 && ds.dops.join() === '列表展示*,宫格展示,展开全部分组,收起全部分组',
    '展示设置：左对齐按钮（探出面板）、四项、当前是列表：' + JSON.stringify(ds))
  const gd = at(b, 'tiles') as { tiles: number; cols: string; tile: number[]; tt: number[]; pop: boolean }
  assert.ok(gd.tiles === 3 && gd.cols.split(' ').length === 3 && Math.abs(gd.tile[2] - 99.7) <= 1 && Math.abs(gd.tile[3] - 135.5) <= 1.5 && Math.abs(gd.tt[2] - 91.7) <= 1 && !gd.pop,
    '宫格：三列、一格约 99.7×135.7、方图约 91.7：' + JSON.stringify(gd))
  const blk = at(b, 'blocked') as { blocked?: string; still?: boolean }
  assert.ok(String(blk.blocked).includes('复制项目') && blk.still, '想改：拦下、提示去复制项目：' + JSON.stringify(blk))
  const l = at(b, 'landed') as { landed: string; mine: boolean; title: string; n: number }
  assert.ok(l.mine && l.n === 3 && l.landed.includes('film=') && !l.landed.includes(F.id), '复制项目：落到 B 自己名下的一份、3 张卡都在：' + JSON.stringify(l))
  // ③ A 收回 → B 又打不开
  const back = await fetch(base + `/api/films/${F.id}/access`, { method: 'POST', headers: { cookie: 'pop_sid=' + sa, 'content-type': 'application/json' }, body: JSON.stringify({ policy: 'private' }) })
  assert.equal(back.status, 200)
  assert.equal((await get(sb, '/api/films/' + F.id)).status, 404, '收回之后 B 打不开')
  assert.equal((await get(sb, `/media/films/${F.id}/artifacts/gen.png`)).status === 200, false, '图也看不见了')
  const bOther = await fetch(base + `/api/films/${F.id}/access`, { method: 'POST', headers: { cookie: 'pop_sid=' + sb, 'content-type': 'application/json' }, body: JSON.stringify({ policy: 'public' }) })
  assert.ok(bOther.status >= 400, 'B 改不了别人的范围')
  console.log('✓ 分享链接：浮层两行 360 宽、弹窗固定链接默认只有我、选了即存；B 只读打开（无解锁 / 无创作工具 / 无 Agent / 清单开着 / 图在）、Agent 分镜表不给、写不进；复制项目落到 B 名下；收回后 B 打不开')
} finally {
  server.kill()
  if (!process.env.KEEP) rmSync(dir, { recursive: true, force: true })
}
