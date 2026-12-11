/** Browser regression for the Stage 6/7 reference panel, selection and event review loop. */
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const dir = mkdtempSync('/tmp/popxtv-director-reference-browser-')
const port = 29200 + Math.floor(Math.random() * 200)
process.env.DATA_DIR = dir
process.env.HOST = '127.0.0.1'
process.env.PORT = String(port)
delete process.env.LLM_API_KEY

const sourceDir = join(dir, 'uploads', 'reference-browser-user')
mkdirSync(sourceDir, { recursive: true })
const source = join(sourceDir, 'reference.mp4')
execFileSync('ffmpeg', [
  '-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=blue:s=320x180:r=24:d=3',
  '-c:v', 'libx264', '-threads', '1', source,
], { stdio: 'pipe' })

let serverProcess: ReturnType<typeof spawn> | undefined
let serverLog = ''
try {
  const { canvases, edges, films, nodes, sessions, users } = await import('../src/db/index.ts')
  const sub = 'reference-browser-user'
  users.upsert({ sub, username: sub, name: '参考视频浏览器验证', picture: '' }, '')
  const sid = sessions.create(sub)
  const film = films.create({ id: 'film_reference_browser', title: 'reference browser', ownerSub: sub })
  const canvasId = canvases.defaultId(film.id)
  const directorId = 'director_reference_browser'
  const videoId = 'video_reference_browser'
  const scene = {
    version: 1, sceneId: directorId, revision: 0, duration: 3, ratio: '16:9',
    environment: { sky: '#060608', ground: true, grid: true },
    objects: [
      { id: 'camera', kind: 'camera', name: '机位', position: [0, 1, 5], rotation: [0, 0, 0], scale: [1, 1, 1], target: [0, 1, 0], fov: 50, keys: [] },
      { id: 'actor_a', kind: 'character', name: '角色甲', position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], keys: [] },
    ],
  }
  nodes.create(film.id, { id: directorId, canvasId, type: 'director', name: '导演台', data: { directorScene: scene } })
  nodes.create(film.id, { id: videoId, canvasId, type: 'upload', name: '浏览器参考视频', params: { path: 'uploads/reference-browser-user/reference.mp4' } })
  edges.create(film.id, { sourceId: videoId, targetId: directorId })

  const base = `http://127.0.0.1:${port}`
  serverProcess = spawn(process.execPath, ['--env-file-if-exists=.env', 'src/server.ts'], {
    cwd: new URL('..', import.meta.url), env: process.env, stdio: ['ignore', 'pipe', 'pipe'],
  })
  serverProcess.stdout?.on('data', chunk => { serverLog += chunk })
  serverProcess.stderr?.on('data', chunk => { serverLog += chunk })
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(base)).status) break } catch { /* starting */ }
    await new Promise(resolve => setTimeout(resolve, 50))
  }

  const shoot = join(dir, 'shoot.ts')
  writeFileSync(shoot, readFileSync(new URL('./shoot.ts', import.meta.url), 'utf8').replace("'--disable-gpu',", "'--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',"))
  const browser = String.raw`(async()=>{
    const wait=ms=>new Promise(r=>setTimeout(r,ms)),check=(v,m)=>{if(!v)throw Error(m)};
    document.querySelector('#welcome .btn')?.click(); await wait(900);
    const open=document.querySelector('[data-director-open]'); check(open,'director trigger missing'); open.click();
    for(let i=0;i<120&&!document.querySelector('#director');i++)await wait(100);
    const root=document.querySelector('#director'); check(root,'director did not open');
    const nav=root.querySelector('[data-reference-nav]'); check(nav,'reference navigation missing'); nav.click();
    for(let i=0;i<40&&root.querySelector('[data-reference-panel]')?.hidden;i++)await wait(100);
    const panel=root.querySelector('[data-reference-panel]'); check(panel&&!panel.hidden,'reference panel did not open');
    for(let i=0;i<100;i++){const select=panel.querySelector('[data-reference-source]');if(select&&select.options.length)break;await wait(100)}
    const sourceSelect=panel.querySelector('[data-reference-source]'); const graphDump=typeof G==='function'?JSON.stringify(G().nodes.map(n=>({id:n.id,type:n.type,canvasId:n.canvasId,path:n.params?.path,media:typeof mediaPath==='function'?mediaPath(n):'no media',video:typeof isVidPath==='function'?isVidPath(n.params?.path):'no isVid'}))):'no G'; check(sourceSelect&&sourceSelect.options.length===1,'same-canvas video source missing: '+(sourceSelect?.innerHTML||panel.textContent||'')+' nodes='+document.querySelectorAll('.node').length+' graph='+graphDump);
    const analyze=panel.querySelector('[data-reference-action="analyze"]'); check(analyze&&!analyze.disabled,'analyze action unavailable'); analyze.click();
    for(let i=0;i<180;i++){await wait(100);const status=panel.querySelector('[data-reference-status]')?.textContent||'';if(status.includes('completed')||status.includes('已完成'))break;}
    check(/completed|已完成/.test(panel.querySelector('[data-reference-status]')?.textContent||''),'reference analysis did not complete');
    check(panel.querySelectorAll('[data-reference-segment]').length>0,'segments missing');
    const firstSegment=panel.querySelector('[data-reference-segment]'); check(firstSegment,'segments missing after analysis'); firstSegment.click(); await wait(100);
    const save=panel.querySelector('[data-reference-action="select"]'); check(save&&!save.disabled,'selection action unavailable: status='+panel.querySelector('[data-reference-status]')?.textContent+' segments='+panel.querySelectorAll('[data-reference-segment]').length+' checked='+panel.querySelectorAll('[data-reference-segment]:checked').length+' html='+panel.innerHTML.slice(0,4000)); save.click();
    for(let i=0;i<40;i++){if((root.querySelector('.dc-status')?.textContent||'').includes('参考片段已保存'))break;await wait(100)}
    check((root.querySelector('.dc-status')?.textContent||'').includes('参考片段已保存'),'selection confirmation missing: '+(root.querySelector('.dc-status')?.textContent||''));
    for(let i=0;i<40&&!panel.querySelector('[data-reference-action="extract"]');i++)await wait(100)
    const extract=panel.querySelector('[data-reference-action="extract"]'); check(extract&&!extract.disabled,'Stage 7 extraction action unavailable'); extract.click();
    for(let i=0;i<180;i++){await wait(100);if(panel.querySelector('.dc-reference-event-summary'))break}
    check(panel.querySelector('.dc-reference-event-summary'),'Stage 7 event result missing: '+panel.textContent);
    check(panel.textContent.includes('差异草稿'),'Stage 7 draft review missing: '+panel.textContent);
    const motion=panel.querySelector('[data-reference-action="motion-capture"]'); check(motion,'Stage 8 motion-capture entry missing'); check(panel.textContent.includes('阶段 8：动作捕捉与骨架重定向'),'Stage 8 panel label missing');
    return JSON.stringify({ok:true,segments:panel.querySelectorAll('[data-reference-segment]').length});
  })().catch(e=>JSON.stringify({error:e.message,stack:e.stack}))`
  let output = ''
  const child = spawn(process.execPath, [shoot, `${base}/canvas?film=${film.id}&canvas=${canvasId}`, join(dir, 'reference.png'), '--cookie', `pop_sid=${sid}`, '--wait', '1200', '--eval-timeout', '120000', '--eval', browser], {
    env: { ...process.env, SHOOT_PORT: String(43000 + Math.floor(Math.random() * 1000)) }, stdio: ['ignore', 'pipe', 'pipe'],
  })
  child.stdout.on('data', chunk => { output += chunk })
  child.stderr.on('data', chunk => { output += chunk })
  const code = await new Promise<number>(resolve => child.on('exit', resolve))
  assert.equal(code, 0, output + '\n' + serverLog)
  assert.match(output, /"ok":true/, output + '\n' + serverLog)
  const { directorReferences } = await import('../src/domain/director-reference.ts')
  const { directorReferenceExtractions } = await import('../src/domain/director-reference-extraction.ts')
  const view = directorReferences.listVideos({ filmId: film.id, canvasId, nodeId: directorId, ownerSub: sub })
  assert.equal(view.length, 1)
  const selected = directorReferences.publicById(view[0]!.id, sub)?.selection
  assert.ok(selected?.segmentIds.length)
  const extractions = directorReferenceExtractions.list({ ownerSub: sub, referenceVideoId: view[0]!.id })
  assert.equal(extractions[0]?.status, 'completed')
  assert.ok(extractions[0]?.result?.draft)
  console.log(`PASS Chromium Stage 6/7 reference panel analysis, selection and event review (${selected!.segmentIds.length} segment(s))`)
} finally {
  if (serverProcess && !serverProcess.killed) {
    const processToStop = serverProcess
    await new Promise<void>((resolve) => {
      if (processToStop.exitCode !== null) return resolve()
      const timer = setTimeout(() => { processToStop.kill('SIGKILL'); resolve() }, 1500)
      processToStop.once('exit', () => { clearTimeout(timer); resolve() })
      processToStop.kill('SIGTERM')
    })
  }
  rmSync(dir, { recursive: true, force: true })
}
