/**
 * 加号菜单里「音频」那一行亮了没、点下去能不能落一张音频生成卡；文本卡「文字生音乐」那条能不能落卡连线；
 * 历史资产的「音频历史」页签能不能点。全在快照库上跑，不下单。
 *
 *   node scripts/snap-db.ts /tmp/mtest-audio
 *   DATA_DIR=/tmp/mtest-audio node --env-file-if-exists=.env scripts/check-audio-menu-staging.ts
 */
import { spawn } from 'node:child_process'
import { DatabaseSync } from 'node:sqlite'
import { resolve } from 'node:path'

const dataDir = process.env.DATA_DIR
if (!dataDir || dataDir === './data' || dataDir === 'data') throw new Error('必须指向快照库（DATA_DIR=/tmp/mtest-…），别在真库上跑')
const db = new DatabaseSync(resolve(dataDir, 'popxtv.db'))
const film = db.prepare('select f.id, f.title, f.ownerSub from films f join canvases c on c.filmId = f.id join sessions s on s.sub = f.ownerSub order by f.updatedAt desc limit 1').get() as { id: string; title: string; ownerSub: string } | undefined
if (!film) throw new Error('快照里没有「有画布、主人有会话」的影片')
const ses = db.prepare('select id from sessions where sub = ? order by createdAt desc limit 1').get(film.ownerSub) as { id: string }
const canvas = db.prepare('select id from canvases where filmId = ? order by sortOrder limit 1').get(film.id) as { id: string } | undefined
db.close()

const port = 8960 + Math.floor(Math.random() * 30)
const srv = spawn('node', ['--env-file-if-exists=.env', 'src/server.ts'], { env: { ...process.env, HOST: '127.0.0.1', PORT: String(port) }, stdio: ['ignore', 'pipe', 'pipe'] })
let log = ''
srv.stdout.on('data', (d) => { log += d }); srv.stderr.on('data', (d) => { log += d })
const base = `http://127.0.0.1:${port}`
for (let i = 0; i < 60; i++) { await new Promise((r) => setTimeout(r, 500)); if (log.includes('PopxTV →')) break }
try {
  const shoot = (url: string, out: string, steps: string[]) => new Promise<string>((ok) => {
    const c = spawn('node', ['scripts/shoot.ts', url, out, '--cookie', `pop_sid=${ses.id}`, '--w', '1600', '--h', '1100', '--wait', '3000', ...steps.flatMap((s) => ['--step', s])], { env: { ...process.env, SHOOT_PORT: String(9600 + Math.floor(Math.random() * 100)) } })
    let o = ''
    c.stdout.on('data', (d) => { o += d }); c.stderr.on('data', (d) => { o += d })
    c.on('close', () => ok(o))
  })
  const url = `${base}/canvas?film=${film.id}${canvas ? `&canvas=${canvas.id}` : ''}`
  const o = await shoot(url, '/tmp/audio-menu.png', [
    'eval document.querySelector("#welcome .btn")?.click()', 'wait 500',
    // 开加号菜单（底部工具条第一颗）
    'eval (function(){var b=document.querySelector(\'[data-bar="add"]\');if(!b)return "没有添加节点那颗";b.click();return "点了 "+b.getAttribute("aria-label")})()', 'wait 600',
    'eval (function(){var m=document.querySelector("#menu");if(!m||m.style.display==="none")return "菜单没开";return JSON.stringify([].map.call(m.querySelectorAll("button"),function(b){return {文:b.textContent.replace(/\\s+/g," ").trim().slice(0,20),灰:b.disabled,type:b.dataset.type||null}}))})()',
    'shot /tmp/audio-menu-open.png',
    'eval (function(){var b=document.querySelector(\'#menu button[data-type="audio"]\');if(!b)return "没有音频那一行";var before=G().nodes.length;b.click();return "点了音频行，建前 "+before+" 张"})()', 'wait 1200',
    'eval (function(){var au=G().nodes.filter(function(n){return n.type==="audio"&&!n.params.path});var n=au[au.length-1];return JSON.stringify({音频生成卡数:au.length,新卡:n?{id:n.id.slice(0,8),params:n.params,尺寸:sizeOf(n)}:null,条显示:document.querySelector("#gbar").style.display})})()',
    'shot /tmp/audio-menu-built.png',
    // 文本卡「文字生音乐」：建一张空文本卡，点它空态第四条
    'eval (function(){return addNode("text",{x:900,y:600}).then(function(){return "建了文本卡"})})()', 'wait 1000',
    'eval (function(){var t=G().nodes.filter(function(n){return n.type==="text"}).slice(-1)[0];if(!t)return "无文本卡";var el=document.querySelector(\'.node[data-id="\'+t.id+\'"] [data-act="try-t2a"]\');if(!el)return "文本卡上没有「文字生音乐」那条";el.click();return "点了 文字生音乐"})()', 'wait 1200',
    'eval (function(){var t=G().nodes.filter(function(n){return n.type==="text"}).slice(-1)[0];var e=G().edges.filter(function(x){return x.sourceId===t.id});var a=e.map(function(x){return nodeById(x.targetId)}).filter(Boolean);return JSON.stringify({边:e.length,目标类型:a.map(function(n){return n.type})})})()',
    // 历史资产：音频页签
    'eval showHistory().then(function(){return "开了历史"})', 'wait 1500',
    'eval (function(){var t=[].filter.call(document.querySelectorAll("#dlg .ht"),function(b){return b.textContent.indexOf("音频历史")>=0})[0];if(!t)return "没有音频历史页签";var was=t.disabled;t.click();return JSON.stringify({原来禁用:was,文:t.textContent})})()', 'wait 400',
    'eval (function(){return JSON.stringify({当前页签:histTab,正文:(document.querySelector("#dlgB .hempty")||{}).textContent||"（有内容）"})})()',
    'shot /tmp/audio-menu-history.png',
  ])
  console.log(o.split('\n').filter((l) => l.startsWith('step →') || l.startsWith('✓') || /Error|错误/.test(l)).map((l) => l.slice(0, 700)).join('\n'))
} finally {
  srv.kill()
  const bad = log.split('\n').filter((l) => /Error|error|异常|TypeError/.test(l))
  if (bad.length) console.log('服务端日志里有：', bad.slice(0, 5).join('\n'))
}
