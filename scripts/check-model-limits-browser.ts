import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
const dir = mkdtempSync('/tmp/popxtv-limits-browser-')
process.env.DATA_DIR = dir
process.env.POPX_OPEN_STORAGE_CLIENT_ID = ''; process.env.POPX_OPEN_STORAGE_CLIENT_SECRET = ''
const { films, users, sessions } = await import('../src/db/index.ts')
const { applyOps } = await import('../src/domain/graph.ts')
users.upsert({ sub: 'limits-test', username: 'limits-test', name: 'test', picture: '' }, 'limits-test')
const film = films.create({ title: '模型限制验收', ownerSub: 'limits-test' }), sid = sessions.create('limits-test')
execFileSync('ffmpeg', ['-v','error','-f','lavfi','-i','color=blue:size=512x512','-frames:v','1',join(dir,'ref.png')])
applyOps(film.id, [
  { op: 'addNode', node: { id: 'seedance-target', type: 'video', name: '海外渠道长提示词', x: 1600, y: 0, params: { model: 'dreamina-seedance-2-5-260628', modeType: 'text2video', prompt: '字'.repeat(10216), promptMode: 'manual' } } },
  { op: 'addNode', node: { id: 'target', type: 'image', name: '提示词长度检查', x: 700, y: 0, params: { model: 'gpt-image-2.5-sunburst', prompt: '字'.repeat(4035), promptMode: 'manual' } } },
  ...Array.from({ length: 6 }, (_, i) => ({ op: 'addNode' as const, node: { id: 'r' + i, type: 'upload' as const, name: '参考图 ' + (i + 1), x: i * 180, y: -600, params: { path: 'ref.png' } } })),
])
const port = String(36000 + Math.floor(Math.random() * 6000)), base = 'http://127.0.0.1:' + port
const server = spawn(process.execPath, ['src/server.ts'], { env: { ...process.env, PORT: port }, stdio: ['ignore','pipe','pipe'] })
let log = ''; server.stdout.on('data', d => log += d); server.stderr.on('data', d => log += d)
try {
  for (let i = 0; i < 100; i++) { try { await fetch(base); break } catch { await new Promise(r => setTimeout(r,100)) } }
  const steps = [
    'eval (async()=>{await welcomeGo();window.check=(ok,msg)=>{if(!ok)throw Error(msg)};window.selectTarget=()=>{selN=new Set(["target"]);cam.k=.7;cam.x=-100;cam.y=140;applyCam();markSel();syncGbar()};selectTarget();window.runRequests=0;window.originalApi=api;api=async(p,...args)=>{if(p.includes("/run")){runRequests++;throw Error("unexpected run request")}return originalApi(p,...args)};return "ready"})()',
    'eval check(document.querySelector(".g-limit-error").textContent.includes("4035"),"initial warning contains actual length")',
    'eval (async()=>{await runNode("target");check(runRequests===0,"oversized prompt must not submit")})()',
    'eval (()=>{const e=document.querySelector("#gbar .g-p[contenteditable]");check(!!e,"editor exists");e.textContent="日光下的蓝色海洋";e.dispatchEvent(new Event("input",{bubbles:true}));check(!document.querySelector(".g-limit-error").textContent,"warning clears while typing");e.textContent="字".repeat(4035);e.dispatchEvent(new Event("input",{bubbles:true}));check(document.querySelector(".g-limit-error").textContent.includes("35"),"warning returns while typing")})()',
    'eval (async()=>{const e=document.querySelector("#gbar .g-p[contenteditable]");e.textContent="日光下的蓝色海洋";harvestGbar(nodeById("target"));await doOps([{op:"updateNode",id:"target",patch:{params:{model:"grok-imagine-image-2.0",prompt:"日光下的蓝色海洋"}}}]);selectTarget();return "model changed"})()',
    'eval (async()=>{const ops=Array.from({length:6},(_,i)=>({op:"addEdge",edge:{sourceId:"r"+i,targetId:"target",sourceHandle:"out",targetHandle:"refs"}}));check((await doOps(ops))===false,"six references refused at selection");check(G().edges.filter(e=>e.targetId==="target").length===0,"refusal leaves graph unchanged");check(runRequests===0,"no generation request");return "attachments refused"})()',
    'eval (()=>{const bar=document.getElementById("gbar"),tip=()=>document.querySelector("#gbar .g-limit-error");nodeById("target").params.prompt="日光下的蓝色海洋";redrawGbar(true);check(!tip().textContent&&tip().offsetHeight===0,"no warning, no box");check(!/附件合计|模型限制/.test(bar.textContent),"no standing limit rows");const h=bar.offsetHeight;nodeById("target").params.prompt="字".repeat(4035);redrawGbar(true);check(tip().textContent.includes("4035")&&tip().offsetHeight>0,"warning floats when over limit");check(bar.offsetHeight===h,"warning does not grow the bar: "+h+" vs "+bar.offsetHeight);check(tip().getBoundingClientRect().top>=bar.getBoundingClientRect().bottom,"warning sits below the bar");return "verified"})()',
    'eval (async()=>{selN=new Set(["seedance-target"]);markSel();syncGbar();const warning=document.querySelector(".g-limit-error").textContent;check(!warning,"official suggestion is not a hard prompt limit");check(!/500|1000|官方建议/.test(document.getElementById("gbar").textContent),"no creative word-count advice");check(modelInputErrors(nodeById("seedance-target")).length===0,"long prompt passes browser validation");window.officialPromptVerified=true;nodeById("seedance-target").params.modeType="singleImage2video";check(effParam(nodeById("seedance-target"),"aspectRatio").v==="adaptive","official frame ratio visible");nodeById("seedance-target").params.modeType="text2video";return "overseas verified"})()',
    'wait 400',
  ]
  const browser = spawn(process.execPath, ['scripts/shoot.ts', base + '/canvas?film=' + film.id, join(dir,'limits.png'), '--cookie', 'pop_sid=' + sid, '--wait','1800', ...steps.flatMap(s => ['--step',s]), '--eval','JSON.stringify({ok:runRequests===0&&officialPromptVerified===true})'], { env: { ...process.env, SHOOT_PORT: String(47000 + Math.floor(Math.random()*8000)) }, stdio: ['ignore','pipe','pipe'] })
  let output = ''; browser.stdout.on('data',d=>output+=d);browser.stderr.on('data',d=>output+=d)
  const [code] = await once(browser,'exit'); writeFileSync(join(dir,'browser.log'),output)
  assert.equal(code,0,output);assert.ok(output.includes('"ok":true'),output);assert.ok(!/✗|Error:/.test(output),output)
  console.log('PASS browser: immediate warning, edit recovery, submit blocked before HTTP, model change, six-reference rejection; ' + join(dir,'limits.png'))
} finally { server.kill();writeFileSync(join(dir,'server.log'),log) }
