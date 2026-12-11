import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { spawn } from 'node:child_process'
import { tmpdir } from 'node:os'

/** Real Chromium smoke test for the stage 3 version panel. */
const dir = mkdtempSync(join(tmpdir(), 'popx-director-stage3-browser-'))
process.env.DATA_DIR = dir
process.env.HOST = '127.0.0.1'
process.env.PORT = String(24500 + Math.floor(Math.random() * 2000))
delete process.env.LLM_API_KEY

const { users, sessions, films, nodes } = await import('../src/db/index.ts')
const { applyOps } = await import('../src/domain/graph.ts')
const ownerSub = 'director-stage3-browser'
users.upsert({ sub: ownerSub, username: ownerSub, name: ownerSub, picture: '' }, '')
const sid = sessions.create(ownerSub)
const film = films.create({ title: '阶段 3 浏览器回归', ownerSub })
const scene: any = {
  version: 1,
  sceneId: 'director-stage3-browser',
  revision: 0,
  duration: 1,
  ratio: '16:9',
  environment: { sky: '#060608', ground: true, grid: true },
  objects: [{
    id: 'camera', kind: 'camera', name: '主机位', position: [0, 1.5, 5],
    rotation: [0, 0, 0], scale: [1, 1, 1], target: [0, 1, 0], fov: 50, keys: [],
  }],
}
const nodeId = 'director-stage3-browser'
applyOps(film.id, [{ op: 'addNode', node: { id: nodeId, type: 'director', name: '阶段 3 导演台', data: { directorScene: scene } } }])
const canvasId = nodes.get(nodeId)!.canvasId
const base = `http://127.0.0.1:${process.env.PORT}`
const server = spawn('node', ['src/server.ts'], { env: process.env, stdio: ['ignore', 'pipe', 'pipe'] })
let serverLog = ''
server.stdout.on('data', chunk => { serverLog += chunk })
server.stderr.on('data', chunk => { serverLog += chunk })

const shoot = join(dir, 'shoot.ts')
writeFileSync(shoot, readFileSync(new URL('./shoot.ts', import.meta.url), 'utf8').replace("'--disable-gpu',", "'--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',"))
try {
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(base)).status) break } catch { /* starting */ }
    await new Promise(resolve => setTimeout(resolve, 100))
  }
  const evalScript = String.raw`(async()=>{
    const wait=ms=>new Promise(r=>setTimeout(r,ms));
    const check=(value,message)=>{if(!value)throw Error(message)};
    const root=()=>document.querySelector('#director');
    const click=selector=>{const element=root()?.querySelector(selector);check(element,'missing '+selector);element.click();return element};
    const until=async(selector,count=1)=>{for(let i=0;i<100;i++){if((root()?.querySelectorAll(selector).length||0)>=count)return;await wait(50)}check(false,'timeout '+selector)};
    document.querySelector('#welcome .btn')?.click();await wait(700);
    const open=document.querySelector('[data-director-open]');check(open,'director open button');open.click();
    for(let i=0;i<100&&!root();i++)await wait(100);check(root(),'editor opened');await wait(1600);
    click('[data-action="tab:versions"]');await wait(100);
    click('[data-action="version-snapshot"]');await until('[data-version-label]');
    const labelA=root().querySelector('[data-version-label]');labelA.value='浏览器方案 A';
    click('[data-action="version-snapshot-confirm"]');await until('[data-version-row]',1);
    click('[data-action="version-snapshot"]');await until('[data-version-label]');
    const labelB=root().querySelector('[data-version-label]');labelB.value='浏览器方案 B';
    click('[data-action="version-snapshot-confirm"]');await until('[data-version-row]',2);
    const rows=[...root().querySelectorAll('[data-version-row]')];check(rows.length===2,'two version rows');
    const ids=rows.map(row=>row.querySelector('[data-action^="version-select:"]')?.getAttribute('data-action')?.slice('version-select:'.length));
    check(ids.every(Boolean),'version IDs');
    click('[data-action="version-select:'+ids[0]+'"]');await wait(30);click('[data-action="version-select:'+ids[1]+'"]');await wait(100);
    click('[data-action="version-compare"]');
    await until('.dc-version-compare-modal');check(root().querySelectorAll('.dc-version-compare-modal .dc-version-pane').length===2,'side-by-side panes');
    check(root().textContent.includes('浏览器方案 A')&&root().textContent.includes('浏览器方案 B'),'version labels in compare');
    const accept=root().querySelector('[data-action^="version-accept:"]');check(accept,'accept action');accept.click();
    for(let i=0;i<100&&!root().textContent.includes('已接受');i++)await wait(50);
    check(root().textContent.includes('已接受'),'accepted badge');
    click('[data-action="version-compare"]');await until('.dc-version-compare-modal');
    const rollback=root().querySelector('[data-action^="version-rollback:"]');check(rollback,'rollback action');rollback.click();await until('[data-action^="version-rollback-confirm:"]');click('[data-action^="version-rollback-confirm:"]');
    for(let i=0;i<100&&root().querySelector('.dc-modal');i++)await wait(50);
    for(let i=0;i<100;i++){const transitionButton=root().querySelector('[data-action="version-transition"]');if(transitionButton&&!transitionButton.disabled)break;await wait(50)}
    click('[data-action="version-transition"]');await until('[data-transition-type]');
    root().querySelector('[data-transition-type]').value='dissolve';root().querySelector('[data-transition-duration]').value='0.5';
    click('[data-action="version-transition-confirm"]');await until('.dc-transition-row');
    check(root().querySelector('.dc-transition-row').textContent.includes('叠化'),'transition row');
    click('[data-action="close"]');for(let i=0;i<100&&root();i++)await wait(50);check(!root(),'editor closes');
    document.querySelector('[data-director-open]').click();for(let i=0;i<100&&!root();i++)await wait(100);check(root(),'editor reopens');await wait(900);click('[data-action="tab:versions"]');await until('[data-version-row]',2);check(root().textContent.includes('当前修订 6'),'reopened revision');
    return JSON.stringify({ok:true,versions:root().querySelectorAll('[data-version-row]').length,transitions:root().querySelectorAll('.dc-transition-row').length,reopened:true});
  })().catch(error=>JSON.stringify({error:error.message,stack:error.stack,body:document.querySelector('#director')?.textContent?.slice(-700)}))`
  const outputFile = join(dir, 'stage3.png')
  let output = ''
  const child = spawn('node', [shoot, `${base}/canvas?film=${film.id}&canvas=${canvasId}`, outputFile, '--cookie', `pop_sid=${sid}`, '--wait', '1500', '--eval', evalScript], {
    env: { ...process.env, SHOOT_PORT: String(35000 + Math.floor(Math.random() * 3000)) },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  child.stdout.on('data', chunk => { output += chunk })
  child.stderr.on('data', chunk => { output += chunk })
  const code = await new Promise<number>(resolve => child.on('exit', resolve))
  assert.equal(code, 0, output + '\n' + serverLog)
  assert.match(output, /"ok":true/, output)
  const saved: any = nodes.get(nodeId)
  assert.ok(saved?.data?.directorScene?.revision >= 5, JSON.stringify(saved))
  assert.equal(saved.data.directorScene.versions.length, 2)
  assert.equal(saved.data.directorScene.transitions.length, 1)
  console.log(`PASS: Chromium stage 3 version navigation, side-by-side preview, accept, rollback and transition; revision ${saved.data.directorScene.revision}; ${outputFile}`)
} finally {
  server.kill()
}
