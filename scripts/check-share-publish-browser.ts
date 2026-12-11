/**
 * 「发布到 TV Show」弹窗（2026-10-15 重做）：
 * 真页面从顶栏「分享与发布」点进去 —— 几何对得上、空着提交报「还差」、格子小菜单、选片器（页签 / 类型 / 六列 / 已选计数 / 确定）、
 * 封面从画布选、活动下拉只有「不参与」且赛道点不开、ⓘ 提示、本地上传视频、真发一条（社媒链接存下）。
 * 全新临时库、假账号（成员，不是管理员）；视频和图是 ffmpeg 现做的小文件，不花钱。
 *
 *   node scripts/check-share-publish-browser.ts
 */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { spawn, execFileSync } from 'node:child_process'
import { once } from 'node:events'

const dir = mkdtempSync('/tmp/popx-pubdlg-'); process.env.DATA_DIR = dir
const { users, sessions, films, nodes, artifacts, db } = await import('../src/db/index.ts')
users.upsert({ sub: 'pd-owner', username: 'pd-owner', name: '所有者', picture: '' }, 'pd-owner')
users.upsert({ sub: 'pd-a', username: 'pd-a', name: '小甲', picture: '' }, 'pd-owner')
db.prepare('UPDATE users SET welcomedAt=?').run(Date.now())
const F = films.create({ title: '雨夜', ownerSub: 'pd-a', logline: '' })
const mk = (rel: string, args: string[]) => { mkdirSync(join(dir, rel, '..'), { recursive: true }); execFileSync('ffmpeg', ['-y', '-v', 'error', ...args, join(dir, rel)]); return rel }
const cutRel = mk(`films/${F.id}/out/cut-1.mp4`, ['-f', 'lavfi', '-i', 'testsrc2=s=320x180:d=1', '-pix_fmt', 'yuv420p'])
const vidRel = mk(`films/${F.id}/v3.mp4`, ['-f', 'lavfi', '-i', 'testsrc=s=320x180:d=1', '-pix_fmt', 'yuv420p'])
const imgRel = mk(`films/${F.id}/img.png`, ['-f', 'lavfi', '-i', 'testsrc2=s=640x360', '-frames:v', '1'])
// 本地上传用一条 20 MB 上下的片：过 16 MB 才走分片，进度要一路报（10-15 有用户反映：点了好几秒才出百分比）
const localMp4 = join(dir, 'local-clip.mp4'); execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=1280x720:d=4', '-c:v', 'libx264', '-b:v', '45M', '-maxrate', '45M', '-bufsize', '45M', '-x264-params', 'nal-hrd=cbr', '-pix_fmt', 'yuv420p', localMp4])
nodes.create(F.id, { type: 'video-clip', name: '第一集成片', x: 100, y: 0, data: { output: cutRel } })
const vid = nodes.create(F.id, { type: 'video', name: '镜头 3', x: 300, y: 0 })
const va = artifacts.create({ filmId: F.id, nodeId: vid.id, kind: 'video', model: 'm', prompt: 'p', params: {}, tier: 'draft' })
artifacts.patch(va.id, { status: 'completed', path: vidRel })
const img = nodes.create(F.id, { type: 'image', name: '定妆', x: 0, y: 300 })
const ia = artifacts.create({ filmId: F.id, nodeId: img.id, kind: 'image', model: 'm', prompt: 'p', params: {} })
artifacts.patch(ia.id, { status: 'completed', path: imgRel })
const sa = sessions.create('pd-a')
const port = String(37000 + Math.floor(Math.random() * 9000)), base = 'http://127.0.0.1:' + port
const server = spawn(process.execPath, ['src/server.ts'], { env: { ...process.env, PORT: port, HOST: '127.0.0.1' }, stdio: 'ignore' })
const R = (sel: string) => `(r=>[Math.round(r.x),Math.round(r.y),Math.round(r.width*10)/10,Math.round(r.height*10)/10])(document.querySelector('${sel}').getBoundingClientRect())`
const toastTx = '[...document.querySelectorAll("#toast > *")].map(e=>e.textContent).pop()||""'
try {
  for (let i = 0; i < 100; i++) { try { await fetch(base); break } catch { await new Promise((r) => setTimeout(r, 100)) } }
  const steps = [
    'eval (async()=>{await welcomeGo();return "ok"})()', 'wait 800',
    'tap [aria-label="分享与发布"]', 'wait 500', 'tap #shm .shm-row:nth-of-type(1)', 'wait 1800', `shot ${join(dir, 'a-dlg.png')}`,
    `eval JSON.stringify({dlg:${R('#shcDlg')},pad:getComputedStyle($("#shcDlg")).padding,ban:getComputedStyle(document.querySelector("#shcDlg .shc-ban")).top,x:${R('#shcDlg .shc-x')},t:getComputedStyle(document.querySelector(".shc-t")).font,` +
      `vid:${R('#shcVid')},cov:${R('#shcCov')},ti:${R('#shcTitle')},lg:${R('#shcLog')},actRow:!!document.querySelector('#shcDlg .shc-two'),soc:${R('#shcSoc')},sw:${R('#shcTpl')},go:${R('#shcGo')},` +
      `title:$("#shcTitle").value,film:document.querySelector(".shc-v").textContent,head:document.querySelector(".shc-t").textContent,swOn:$("#shcTpl").classList.contains("on"),agree:$("#shcAgree").checked})`,
    // 空着提交：报还差什么（片子没有梗概，描述也是空的）
    'tap #shcGo', 'wait 600', `eval JSON.stringify({miss:${toastTx}})`,
    // 格子小菜单 → 从画布选 → 选片器
    'tap #shcVid', 'wait 400', `shot ${join(dir, 'b-menu.png')}`,
    `eval JSON.stringify({um:${R('#shcDlg .shc-um')},ums:[...document.querySelectorAll("#shcDlg .shc-um button")].map(b=>b.textContent+":"+Math.round(b.getBoundingClientRect().width)+"x"+Math.round(b.getBoundingClientRect().height)),tile:${R('#shcVid')}})`,
    'tap #shcDlg .shc-um [data-shc="lib"]', 'wait 900', `shot ${join(dir, 'c-picker.png')}`,
    `eval JSON.stringify({shp:${R('#shpDlg')},vw:innerWidth,vh:innerHeight,tabs:[...document.querySelectorAll("#shpDlg .shp-tab")].map(b=>b.textContent+(b.classList.contains("on")?"*":"")),types:[...document.querySelectorAll("#shpDlg .shp-type")].map(b=>b.textContent+(b.disabled?"-":"")),cards:document.querySelectorAll("#shpDlg .shp-card").length,cols:getComputedStyle(document.querySelector("#shpDlg .shp-grid")).gridTemplateColumns.split(" ").length,cnt:document.querySelector("#shpDlg .shp-cnt").textContent})`,
    'tap #shpDlg .shp-card', 'wait 300', `eval JSON.stringify({cnt1:document.querySelector("#shpDlg .shp-cnt").textContent,on:document.querySelectorAll("#shpDlg .shp-card.on").length,ck:document.querySelector("#shpDlg .shp-card.on .shp-ck").textContent})`,
    'tap #shpDlg [data-shp="ok"]', 'wait 900',
    `eval JSON.stringify({picked:!$("#shpDlg").open,vsrc:(document.querySelector("#shcVid video")||{}).getAttribute?.("src")||"",vtag:(document.querySelector("#shcVid .shc-tag")||{}).textContent})`,
    // 封面：从画布选一张图
    'tap #shcCov', 'wait 400', 'tap #shcDlg .shc-um [data-shc="lib"]', 'wait 900',
    `eval JSON.stringify({ctabs:[...document.querySelectorAll("#shpDlg .shp-tab")].map(b=>b.textContent+(b.classList.contains("on")?"*":"")),ctypes:[...document.querySelectorAll("#shpDlg .shp-type")].map(b=>b.textContent+(b.disabled?"-":""))})`,
    'tap #shpDlg .shp-card', 'wait 300', 'tap #shpDlg [data-shp="ok"]', 'wait 1500', `shot ${join(dir, 'd-filled.png')}`,
    `eval JSON.stringify({csrc:!!(document.querySelector("#shcCov img")||{}).src,ctag:(document.querySelector("#shcCov .shc-tag")||{}).textContent})`,
    // 活动：没办活动，只有「不参与」，赛道点不开
    // 没办活动：活动 / 赛道那一行整个不出（用户 10-15「我们没有可以隐藏」）
    // ⓘ 提示
    'hover #shcDlg .shc-i[data-tip="tpl"]', 'wait 400', `eval JSON.stringify({tip:$("#shcTip").textContent,tipOpen:$("#shcTip").matches(":popover-open"),tipBox:${R('#shcTip')},ib:${R('#shcDlg .shc-i[data-tip="tpl"]')}})`,
    // 配了活动这一行就回来：页面里临时塞一个活动，选上之后公开画布锁开、社媒链接变必填；再撤掉恢复原样
    'eval (()=>{SHC.opt.activities=[{id:"t-act",name:"测试活动",rulesUrl:"https://example.com/rules",tracks:[{id:"t1",name:"赛道一"}]}];shcRender();return JSON.stringify({row2:!!document.querySelector("#shcDlg .shc-two"),trkOff2:$("#shcTrkSel").disabled})})()',
    'tap #shcActSel', 'wait 400', 'tap #shcDlg .shc-dd button[data-id="t-act"]', 'wait 300',
    'eval JSON.stringify({forced:$("#shcTpl").disabled&&$("#shcTpl").classList.contains("on"),star:!!document.querySelector("#shcSocLb .shc-req"),trkOn:!$("#shcTrkSel").disabled,rules:document.querySelector("#shcAgreeT").textContent})',
    'eval (()=>{SHC.opt.activities=[];SHC.activity="";SHC.track="";shcRender();return "reset"})()',
    // 视频在传：格子当场出「上传中 0%」、视频那块锁住、封面那块照样能点
    'eval (()=>{SHC.uploading=0;shcPaintUps();return JSON.stringify({pg0:(document.querySelector("#shcVid .shc-pg")||{}).textContent||""})})()',
    'tap #shcVid', 'wait 300', 'eval JSON.stringify({vidMenu:!!document.querySelector("#shcDlg .shc-um")})',
    'tap #shcCov', 'wait 300', 'eval JSON.stringify({covMenu:(document.querySelector("#shcDlg .shc-um")||{}).dataset?.k||""})',
    'eval (()=>{shcPopClose();SHC.uploading=null;shcPaintUps();return "reset2"})()',
    // 发布钮悬停：说清会不会审核、发过的去哪儿管
    'hover #shcGo', 'wait 400', `eval JSON.stringify({goTip:$("#shcTip").textContent,dark:$("#shcTip").classList.contains("shc-dark"),gtb:${R('#shcTip')},gb:${R('#shcGo')}})`,
    // 填描述、社媒链接；换成本地上传的一条视频再发（20 MB，分片；把格子上出现过的百分比都记下来）
    'tap #shcLog', 'type 雨夜里，两个人在便利店门口重逢。', 'tap #shcSoc', 'type https://example.com/v/1',
    'eval (()=>{window.__pg=[];new MutationObserver(()=>{const t=(document.querySelector("#shcVid .shc-pg")||{}).textContent;if(t&&window.__pg[window.__pg.length-1]!==t)window.__pg.push(t)}).observe(document.getElementById("shcVid"),{subtree:true,childList:true,characterData:true});return "obs"})()',
    `file #shcVf ${localMp4}`, 'wait 6000',
    'eval JSON.stringify({local:SHC.sel.join(),blob:(document.querySelector("#shcVid video")||{}).getAttribute?.("src")||"",pgs:window.__pg})',
    'tap #shcGo', 'wait 1200',
    `eval (async()=>{for(let i=0;i<40&&$("#shcDlg").open;i++)await new Promise(r=>setTimeout(r,200));return JSON.stringify({done:!$("#shcDlg").open,msg:${toastTx}})})()`,
    // 再打开：标题下写着「这部片已经发过 1 条」
    'wait 1500', 'tap [aria-label="分享与发布"]', 'wait 500', 'tap #shm .shm-row:nth-of-type(1)', 'wait 1800', `shot ${join(dir, 'e-again.png')}`,
    'eval JSON.stringify({again:(document.querySelector("#shcDlg .shc-done")||{}).textContent||"",link:(document.querySelector("#shcDlg .shc-done a")||{}).getAttribute?.("href")||""})',
  ]
  const c = spawn(process.execPath, ['scripts/shoot.ts', base + '/canvas?film=' + F.id, join(dir, 'z.png'), '--cookie', 'pop_sid=' + sa, '--wait', '2000', '--w', '1600', '--h', '1000', ...steps.flatMap((s) => ['--step', s])])
  let out = ''; c.stdout.on('data', (d) => { out += d }); c.stderr.on('data', (d) => { out += d })
  const [code] = await once(c, 'exit'); writeFileSync(join(dir, 'shoot.log'), out)
  assert.equal(code, 0, out.slice(-2000))
  const got = out.split('\n').filter((l) => /step → \{/.test(l)).map((l) => JSON.parse(l.slice(l.indexOf('{'))))
  const at = (k: string) => (got.find((x) => k in x) ?? {}) as any

  const g = at('dlg')
  assert.ok(g.dlg[2] === 480 && g.pad === '16px' && g.ban === '-60px', '弹窗 480 宽、内距 16、头图从 -60 起：' + JSON.stringify(g))
  assert.ok(g.x[2] === 32 && g.x[3] === 32 && g.x[0] + 32 === g.dlg[0] + 480 - 1 - 16 && g.x[1] === g.dlg[1] + 1 + 16, '✕ 32×32、贴右上 16：' + JSON.stringify(g))
  assert.ok(g.t.startsWith('500 16px'), '标题 16px / 500：' + g.t)
  assert.ok(g.vid[2] === 217 && g.vid[3] === 120 && g.cov[0] - (g.vid[0] + 217) === 12, '两块格子 217×120、隔 12：' + JSON.stringify(g))
  assert.ok(g.ti[3] === 36 && g.soc[3] === 36 && g.lg[3] === 79 && g.actRow === false && g.soc[1] - (g.lg[1] + 79) === 16 + 20 + 6, '输入框 36、描述 79；没办活动那一行不出，社媒链接紧接描述：' + JSON.stringify(g))
  assert.ok(g.sw[2] === 32 && g.sw[3] === 16 && g.go[3] === 32 && Math.abs(g.go[2] - 86) <= 1, '开关 32×16、「发布并投稿」86×32：' + JSON.stringify(g))
  assert.ok(g.title === '雨夜' && g.film === '雨夜' && g.head === '发布作品到 TV Show' && g.swOn && g.agree, '名称预填片名、公开画布默认开、协议默认勾：' + JSON.stringify(g))
  assert.equal(at('miss').miss, '还差：选视频、选封面、写作品描述', '空着提交报还差什么')
  const m = at('um')
  assert.ok(m.ums.join() === '本地上传:72x32,从画布选:72x32' && Math.abs(m.um[0] - (m.tile[0] + m.tile[2] / 2)) <= 1 && Math.abs(m.um[1] - (m.tile[1] + m.tile[3] / 2 + 6)) <= 1,
    '格子小菜单两项 72×32、落在格子正中往下 6：' + JSON.stringify(m))
  const p = at('shp')
  assert.ok(p.shp[2] === p.vw - 160 && p.tabs.join() === '成片*,视频卡' && p.types.join() === '图片-,视频,音频-' && p.cards === 1 && p.cols === 6 && p.cnt === '已选 0/9 条',
    '选片器：四周留 80、页签成片 / 视频卡、类型只开视频、六列、计数：' + JSON.stringify(p))
  const p1 = at('cnt1')
  assert.ok(p1.cnt1 === '已选 1/9 条' && p1.on === 1 && p1.ck === '1', '点一张：选中、序号 1：' + JSON.stringify(p1))
  const pk = at('picked')
  assert.ok(pk.picked && pk.vsrc.includes('cut-1.mp4') && pk.vtag === '作品', '确定之后格子换成那条视频、标「作品」：' + JSON.stringify(pk))
  const ct = at('ctabs')
  assert.ok(ct.ctabs.join() === '画布图片*,视频首帧' && ct.ctypes.join() === '图片,视频-,音频-', '封面选片器：画布图片 / 视频首帧、类型只开图片：' + JSON.stringify(ct))
  const cv = at('csrc')
  assert.ok(cv.csrc && cv.ctag === '封面', '封面格子换成那张图、标「封面」：' + JSON.stringify(cv))
  const r2 = at('row2'), fc = at('forced')
  assert.ok(r2.row2 && r2.trkOff2 && fc.forced && fc.star && fc.trkOn && fc.rules.includes('测试活动规则'), '配了活动：那一行回来、选上后公开画布锁开、社媒链接必填、赛道可选、协议多规则：' + JSON.stringify({ r2, fc }))
  const tp = at('tip')
  assert.ok(tp.tipOpen && tp.tip.includes('复制') && Math.abs(tp.tipBox[1] + tp.tipBox[3] + 7 - tp.ib[1]) <= 1 && Math.abs(tp.tipBox[0] + tp.tipBox[2] / 2 - (tp.ib[0] + tp.ib[2] / 2)) <= 1,
    'ⓘ 提示：浮在图标正上方 7：' + JSON.stringify(tp))
  const u0 = at('pg0'), vm = at('vidMenu'), cm = at('covMenu')
  assert.ok(u0.pg0 === '上传中 0%' && vm.vidMenu === false && cm.covMenu === 'cover', '在传：当场出 0%、视频格锁住、封面格照样能点：' + JSON.stringify({ u0, vm, cm }))
  const gt = at('goTip')
  assert.ok(gt.goTip.includes('审核') && gt.goTip.includes('我分享的') && gt.dark && Math.abs(gt.gtb[1] + gt.gtb[3] + 10 - gt.gb[1]) <= 1, '发布钮悬停说明：审核、去哪儿管、深色朝上：' + JSON.stringify(gt))
  const lc = at('local')
  const nums = (lc.pgs as string[]).map((t) => Number(t.replace(/\D/g, '')))
  assert.ok(lc.local.startsWith('uploads/pd-a/') && lc.blob.startsWith('blob:') && nums[0] === 0 && nums.some((n) => n > 0 && n < 100) && nums.every((n, k) => !k || n >= nums[k - 1]),
    '本地上传 20 MB：从 0% 起、中间报过进度、只增不减，最后换成刚传上去的那条：' + JSON.stringify(lc))
  const dn = at('done')
  assert.ok(dn.done && dn.msg === '提交成功，审核通过后出现在 TV Show', '发出去：成员发的进审核、提示说清楚：' + JSON.stringify(dn))
  const ag = at('again')
  assert.ok(ag.again.startsWith('这部片已经发过 1 条：《雨夜》审核中') && ag.again.includes('再发会多一条') && ag.link.startsWith('/detail/'), '再打开：标题下写着已经发过、链到作品页：' + JSON.stringify(ag))
  const wall = await (await fetch(base + '/api/shares', { headers: { cookie: 'pop_sid=' + sa } })).json() as any[]
  const s = wall.find((x) => x.mine)
  assert.ok(s && s.status === 'pending' && s.social === 'https://example.com/v/1' && s.videos.length === 1 && s.videos[0].path.startsWith('shares/' + s.id + '/') &&
    s.logline === '雨夜里，两个人在便利店门口重逢。' && s.template === true, '存下来的：待审、社媒链接、一条视频拷进 shares/、描述、公开画布：' + JSON.stringify(s))
  // 首页（home.ts 那一页）同一个弹窗：项目卡「⋯ → 发布」走的就是它
  const h = spawn(process.execPath, ['scripts/shoot.ts', base + '/', join(dir, 'h.png'), '--cookie', 'pop_sid=' + sa, '--wait', '2500', '--w', '1600', '--h', '1000',
    '--step', `eval (async()=>{shcOpen({filmId:'${F.id}'});for(let i=0;i<30&&!document.getElementById('shcVid');i++)await new Promise(r=>setTimeout(r,200));return JSON.stringify({home:${R('#shcDlg')},hv:${R('#shcVid')},ban:getComputedStyle(document.querySelector('#shcDlg .shc-ban')).backgroundImage.includes('classic_hollywood')})})()`])
  let hout = ''; h.stdout.on('data', (d) => { hout += d }); h.stderr.on('data', (d) => { hout += d })
  const [hc] = await once(h, 'exit')
  assert.equal(hc, 0, hout.slice(-1500))
  const hm = JSON.parse(hout.split('\n').find((l) => /step → \{/.test(l))!.replace(/^.*?step → /, ''))
  assert.ok(hm.home[2] === 480 && hm.hv[2] === 217 && hm.ban, '首页也是同一个 480 的弹窗：' + JSON.stringify(hm))
  console.log('✓ 发布弹窗：480 单列几何对得上、空提交报还差、格子小菜单、选片器（页签 / 类型 / 六列 / 计数 / 序号）、封面从画布选、没活动时活动那一行不出、ⓘ 提示、在传时封面照样能点、上传进度从 0% 一路报、发布钮说明审核、真发一条且社媒链接存下、再打开写着已发过；首页同一个弹窗')
} finally {
  server.kill()
  if (!process.env.KEEP) rmSync(dir, { recursive: true, force: true })
}
