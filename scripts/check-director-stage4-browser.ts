import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { spawn } from 'node:child_process'
import { tmpdir } from 'node:os'
import { DIRECTOR_ASSETS } from '../src/web/director-assets.ts'

/** Chromium smoke test for the stage 4 model-delivery panel. */
const dir = mkdtempSync(join(tmpdir(), 'popx-director-stage4-browser-'))
const scene = {
  version: 1, sceneId: 'director-stage4-browser', revision: 4, duration: 1,
  ratio: '16:9', environment: { sky: '#060608', ground: true, grid: true },
  objects: [{ id: 'camera', kind: 'camera', name: '主机位', position: [0, 1.5, 5], rotation: [0, 0, 0], scale: [1, 1, 1], target: [0, 1, 0], fov: 50, keys: [] }],
  shots: [],
}
const model = { id: 'fixture-video', label: 'Fixture Video', modes: ['text'], durations: [1], aspectRatios: ['16:9'], resolutions: ['720p'] }
const alternateModel = { id: 'fixture-video-alt', label: 'Fixture Video Alt', modes: ['text'], durations: [1], aspectRatios: ['16:9'], resolutions: ['720p'] }
const server = createServer((req, res) => {
  const path = new URL(req.url || '/', 'http://127.0.0.1').pathname
  if (path.startsWith('/director/')) {
    const body = DIRECTOR_ASSETS.get(path.slice('/director/'.length))
    if (body === undefined) { res.statusCode = 404; return res.end('not found') }
    res.setHeader('content-type', path.endsWith('.css') ? 'text/css' : 'text/javascript')
    return res.end(body)
  }
  res.setHeader('content-type', 'text/html; charset=utf-8')
  res.end(`<!doctype html><meta charset="utf-8"><body><script type="module">
    import {openDirector} from '/director/editor.js';
    window.calls=[];window.saved=[];window.host={scene:${JSON.stringify(scene)},sceneId:'director-stage4-browser',videoModels:${JSON.stringify([model,alternateModel])},media:()=>'',save:async(scene,expectedRevision)=>{window.saved.push({scene,expectedRevision});window.host.scene=scene;},directorDelivery:async input=>{window.calls.push(input);return {sceneRevision:window.saved.at(-1)?.scene.revision||4,delivery:{request:{model:input.model||'fixture-video',mode:'text',durationSeconds:1,aspectRatio:'16:9',resolution:'720p'},constraints:{minPromptLength:0,maxPromptLength:100,maxReferenceImages:0,maxReferenceVideos:0,maxReferenceAudios:0},shots:[],assets:[],actionSummary:[],warnings:[]}}}};
    window.launch=()=>openDirector(window.host);window.ready=true;
  </script></body>`)
})
await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
const port = (server.address() as any).port
const shoot = join(dir, 'shoot.ts')
writeFileSync(shoot, readFileSync(new URL('./shoot.ts', import.meta.url), 'utf8').replace("'--disable-gpu',", "'--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',"))
try {
  const evalScript = String.raw`(async()=>{
    const wait=ms=>new Promise(r=>setTimeout(r,ms)),check=(v,m)=>{if(!v)throw Error(m)};
    const root=()=>document.querySelector('#director'),click=s=>{const e=root()?.querySelector(s);check(e,'missing '+s);e.click();return e};
    window.launch();for(let i=0;i<100&&!root();i++)await wait(100);check(root(),'editor opened');await wait(500);
    click('[data-action="tab:scene"]');await wait(50);click('[data-select="camera"]');await wait(50);const fov=root().querySelector('[data-field="fov"]');check(fov,'camera FOV field');fov.value='55';fov.dispatchEvent(new Event('change',{bubbles:true}));await wait(50);
    click('[data-action="tab:delivery"]');await wait(100);const modelSelect=root().querySelector('[data-delivery-model]');check(modelSelect,'model selector');modelSelect.value='fixture-video-alt';modelSelect.dispatchEvent(new Event('change',{bubbles:true}));await wait(50);const generate=click('[data-action="delivery-generate"]');check(!generate.disabled,'delivery action enabled');generate.click();
    for(let i=0;i<100&&!root().querySelector('.dc-delivery-result');i++)await wait(50);check(root().querySelector('.dc-delivery-result'),'delivery result');
    check(root().textContent.includes('fixture-video-alt'),'model result');check(root().textContent.includes('720p'),'resolution result');check(window.calls[0]?.model==='fixture-video-alt','selected model sent');check(window.saved.length===1&&window.saved[0].scene.revision===5&&window.saved[0].expectedRevision===4,'dirty scene saved before delivery');
    const download=root().querySelector('[data-action="delivery-download"]');check(download,'download action');check(download instanceof HTMLButtonElement,'download button');
    return JSON.stringify({ok:true,model:'fixture-video-alt',download:true});
  })().catch(e=>JSON.stringify({error:e.message,stack:e.stack,status:document.querySelector('#director .dc-status')?.textContent,saved:window.saved,calls:window.calls,body:document.querySelector('#director')?.textContent?.slice(-500)}))`
  const outputFile = join(dir, 'stage4.png')
  let output = ''
  const child = spawn('node', [shoot, `http://127.0.0.1:${port}/`, outputFile, '--wait', '900', '--eval', evalScript], { env: { ...process.env, SHOOT_PORT: String(38000 + Math.floor(Math.random() * 2000)) }, stdio: ['ignore', 'pipe', 'pipe'] })
  child.stdout.on('data', chunk => { output += chunk })
  child.stderr.on('data', chunk => { output += chunk })
  const code = await new Promise<number>(resolve => child.on('exit', resolve))
  assert.equal(code, 0, output)
  assert.match(output, /"ok":true/, output)
  console.log(`PASS: Chromium stage 4 model-delivery panel, live model selection, adaptation result and download action; ${outputFile}`)
} finally {
  server.close()
}
