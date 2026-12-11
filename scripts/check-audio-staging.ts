/**
 * 音频卡这一轮的预演验收：在快照库上建一张音频生成卡，起服务，
 * 读 /api/node-specs 的音频栏、/api/audio/voices 的搜索，再截一张画布图看卡和生成条长什么样。
 *
 *   node scripts/snap-db.ts /tmp/mtest-audio
 *   DATA_DIR=/tmp/mtest-audio node --env-file-if-exists=.env scripts/check-audio-staging.ts
 *
 * 只动快照库，不碰真库；不下单（一分钱不花）。
 */
import { spawn } from 'node:child_process'
import { DatabaseSync } from 'node:sqlite'
import { resolve } from 'node:path'

const dataDir = process.env.DATA_DIR
if (!dataDir || dataDir === './data' || dataDir === 'data') throw new Error('必须指向快照库（DATA_DIR=/tmp/mtest-…），别在真库上跑')
const db = new DatabaseSync(resolve(dataDir, 'popxtv.db'))
// 先挑一部有画布的影片，再找它主人的一个会话 —— 反过来挑（最近的会话）常常是个没片子的账号
const film = db.prepare('select f.id, f.title, f.ownerSub from films f join canvases c on c.filmId = f.id join sessions s on s.sub = f.ownerSub order by f.updatedAt desc limit 1').get() as { id: string; title: string; ownerSub: string } | undefined
if (!film) throw new Error('快照里没有「有画布、主人有会话」的影片')
const ses = db.prepare('select id, sub from sessions where sub = ? order by createdAt desc limit 1').get(film.ownerSub) as { id: string; sub: string } | undefined
if (!ses) throw new Error('影片主人没有会话')
const canvas = db.prepare('select id from canvases where filmId = ? order by sortOrder limit 1').get(film.id) as { id: string } | undefined
db.close()
console.log('影片', film.title, '画布', canvas?.id?.slice(0, 8))

const port = 8940 + Math.floor(Math.random() * 40)
const srv = spawn('node', ['--env-file-if-exists=.env', 'src/server.ts'], { env: { ...process.env, HOST: '127.0.0.1', PORT: String(port) }, stdio: ['ignore', 'pipe', 'pipe'] })
let log = ''
srv.stdout.on('data', (d) => { log += d })
srv.stderr.on('data', (d) => { log += d })
const base = `http://127.0.0.1:${port}`
for (let i = 0; i < 60; i++) {
  await new Promise((r) => setTimeout(r, 500))
  if (log.includes('PopxTV →')) break
}
const H = { cookie: `pop_sid=${ses.id}`, 'content-type': 'application/json' }
try {
  const specs = await (await fetch(`${base}/api/node-specs`, { headers: H })).json() as Record<string, unknown>
  const am = specs.audioModels as { id: string; price: string; speech: boolean }[]
  console.log('node-specs.audioModels', am.map((m) => `${m.id} | ${m.price} | speech=${m.speech}`))
  console.log('node-specs.audioVoices', (specs.audioVoices as unknown[]).length, 'default', specs.audioModelDefault, 'audioError', specs.audioError)
  const v = await (await fetch(`${base}/api/audio/voices?q=${encodeURIComponent('少女')}`, { headers: H })).json() as { total: number; matched: number; items: { id: string; name: string }[] }
  console.log('voices?q=少女 →', v.total, v.matched, v.items.slice(0, 3))
  const models = await (await fetch(`${base}/api/models`, { headers: H })).json() as { audio: unknown[]; audioVoiceCount: number }
  console.log('/api/models.audio', models.audio.length, '条，音色', models.audioVoiceCount)

  // 建一张音频生成卡（语音）和一张音乐卡，看画布怎么画
  const ops = await (await fetch(`${base}/api/films/${film.id}/graph`, { method: 'POST', headers: H, body: JSON.stringify({ ops: [
    { op: 'addNode', node: { id: 'audio-test-speech', type: 'audio', name: '旁白测试', x: 100, y: 100, canvasId: canvas?.id, params: { model: 'speech-2.8-hd', prompt: '你好，这是一段测试旁白。', voiceId: 'female-shaonv' } } },
    { op: 'addNode', node: { id: 'audio-test-music', type: 'audio', name: '配乐测试', x: 520, y: 100, canvasId: canvas?.id, params: { model: 'music-3.0', prompt: '轻快的钢琴曲', mode: 'instrumental' } } },
  ] }) })).json() as Record<string, unknown>
  console.log('graph ops →', JSON.stringify(ops).slice(0, 300))
  const shoot = (url: string, out: string, steps: string[]) => new Promise<string>((ok) => {
    const c = spawn('node', ['scripts/shoot.ts', url, out, '--cookie', `pop_sid=${ses.id}`, '--w', '1600', '--h', '1100', '--wait', '3000', ...steps.flatMap((s) => ['--step', s])], { env: { ...process.env, SHOOT_PORT: String(9500 + Math.floor(Math.random() * 100)) } })
    let o = ''
    c.stdout.on('data', (d) => { o += d }); c.stderr.on('data', (d) => { o += d })
    c.on('close', () => ok(o))
  })
  const url = `${base}/canvas?film=${film.id}${canvas ? `&canvas=${canvas.id}` : ''}`
  // 选中走画布自己的选中集（selN）再同步条：合成的鼠标事件要过 barGate 那几道闸，不如直接写状态
  const sel = 'eval (function(){selN.clear();selN.add("audio-test-speech");markSel();syncNbar();syncGbar();return "选中了 "+selN.size+" 张"})()'
  const read = 'eval (function(){var g=document.querySelector("#gbar");var n=document.querySelector(\'.node[data-id="audio-test-speech"]\');return JSON.stringify({卡:n?[n.offsetWidth,n.offsetHeight]:null,卡文:n?n.innerText.replace(/\\s+/g," ").slice(0,80):null,条显示:g?g.style.display:null,底行:g?[].map.call(g.querySelectorAll(".g-r>*"),function(b){return (b.innerText||b.textContent||"").replace(/\\s+/g," ").slice(0,20)}):null,占位:g&&g.querySelector(".g-p")?g.querySelector(".g-p").dataset.ph:null})})()'
  // 每步之间**不按 Escape**：画布上 Escape 会清选中，条跟着收，后面几步就都点到一条藏着的条上。收浮层走 closePop()
  const o1 = await shoot(url, '/tmp/audio-staging-speech.png', ['eval document.querySelector("#welcome .btn")?.click()', 'wait 500', 'eval (function(){cam.k=1;cam.x=60;cam.y=80;renderCanvas();return "ok"})()', 'wait 400', sel, 'wait 800', read, 'shot /tmp/audio-staging-speech-bar.png',
    'eval (function(){var b=document.querySelector(\'#gbar [data-pop="model"]\');if(b)b.click();return b?"开了模型下拉":"没有模型钮"})()', 'wait 500', 'eval (function(){var p=document.querySelector("#gpop");return JSON.stringify({显示:p&&p.style.display,类:p&&p.className,行:p?[].map.call(p.querySelectorAll(".m-row"),function(r){return r.innerText.replace(/\\s+/g," ").slice(0,60)}):null})})()', 'shot /tmp/audio-staging-model.png', 'eval (function(){closePop();return "收了"})()', 'wait 200',
    'eval (function(){var b=document.querySelector(\'#gbar [data-act="voice"]\');if(b)b.click();return b?"点了音色胶囊 "+b.title:"没有音色胶囊"})()', 'wait 800', 'eval (function(){var v=document.querySelector(".vpk");return JSON.stringify({有:!!v,行数:v?v.querySelectorAll(".vpk-row").length:0,总:v?v.querySelector(".vpk-tot").textContent:null,首行:v&&v.querySelector(".vpk-row")?v.querySelector(".vpk-row").innerText.replace(/\\s+/g," ").slice(0,40):null,已选行:v?[].map.call(v.querySelectorAll(".vpk-row.on"),function(r){return r.innerText.replace(/\\s+/g," ").slice(0,30)}):null})})()', 'shot /tmp/audio-staging-voice.png',
    'eval (function(){var q=document.querySelector(".vpk input");if(!q)return "无搜索框";q.value="御姐";q.dispatchEvent(new Event("input"));return "搜了 御姐"})()', 'wait 300', 'eval (function(){var v=document.querySelector(".vpk");return JSON.stringify({行数:v?v.querySelectorAll(".vpk-row").length:0,总:v?v.querySelector(".vpk-tot").textContent:null})})()',
    'eval (function(){var b=document.querySelector(".vpk [data-pick]");if(!b)return "没有可选行";var id=b.dataset.pick;b.click();return "选了 "+id})()', 'wait 900', 'eval (function(){var n=nodeById("audio-test-speech");var g=document.querySelector("#gbar .g-vc");return JSON.stringify({voiceId:n&&n.params.voiceId,胶囊:g?g.innerText.replace(/\\s+/g," "):null,弹窗还在:!!document.querySelector(".vpk")})})()',
    'eval (function(){var b=document.querySelector(\'#gbar .g-i[data-pop="set"]\');if(b)b.click();return b?"开了设置":"没有设置钮"})()', 'wait 500', 'eval (function(){var p=document.querySelector("#gpop");return JSON.stringify({显示:p&&p.style.display,组:p?[].map.call(p.querySelectorAll(".grp .lbl"),function(l){return l.textContent.replace(/\\s+/g," ").slice(0,30)}):null,杆:p?p.querySelectorAll("input[type=range]").length:0})})()', 'shot /tmp/audio-staging-set.png', 'eval (function(){closePop();return "收了"})()',
    // 音乐卡：换选中，看胶囊变成「模式」、设置浮层变成 模式 / 歌词
    'eval (function(){selN.clear();selN.add("audio-test-music");markSel();syncNbar();syncGbar();return "选中音乐卡"})()', 'wait 600', 'eval (function(){var g=document.querySelector("#gbar");return JSON.stringify({底行:g?[].map.call(g.querySelectorAll(".g-r>*"),function(b){return (b.innerText||b.textContent||"").replace(/\\s+/g," ").slice(0,20)}):null,占位:g&&g.querySelector(".g-p")?g.querySelector(".g-p").dataset.ph:null,价:g&&g.querySelector(".g-cost")?g.querySelector(".g-cost").innerText:null})})()',
    'eval (function(){var b=document.querySelector(\'#gbar .g-i[data-pop="set"]\');if(b)b.click();return b?"开了音乐设置":"没有设置钮"})()', 'wait 500', 'eval (function(){var p=document.querySelector("#gpop");return JSON.stringify({组:p?[].map.call(p.querySelectorAll(".grp .lbl"),function(l){return l.textContent.replace(/\\s+/g," ").slice(0,30)}):null,段选:p?[].map.call(p.querySelectorAll(".seg button"),function(b){return b.textContent.trim()}):null})})()', 'shot /tmp/audio-staging-music-set.png'])
  console.log(o1.split('\n').filter((l) => l.startsWith('step →') || l.startsWith('✓') || /Error|错误/.test(l)).join('\n'))
} finally {
  srv.kill()
  const bad = log.split('\n').filter((l) => /Error|error|异常|TypeError/.test(l))
  if (bad.length) console.log('服务端日志里有：', bad.slice(0, 5).join('\n'))
}
