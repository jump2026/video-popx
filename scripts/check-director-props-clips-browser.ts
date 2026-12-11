import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { spawn, execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { DIRECTOR_ASSETS } from '../src/web/director-assets.ts'
import { animatedGlbFixture } from './director-glb-fixture.ts'
import { validateDirectorScene } from '../src/domain/director.ts'

/**
 * 导演台：道具库、展示板、GLB 动作片段、截图前等模型 —— director-local-completion 分支并进来的那几样，
 * 在 master 现行的编辑器里真浏览器点一遍。另外核对服务端校验认得这些字段。
 */
const dir = mkdtempSync(join(tmpdir(), 'popx-director-props-clips-'))
execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=0xff00ff:s=64x48', '-frames:v', '1', join(dir, 'board.png')])
const glb = animatedGlbFixture()
const camera = { id: 'camera', kind: 'camera', name: '主机位', position: [0, 1.6, 6], rotation: [0, 0, 0], scale: [1, 1, 1], target: [0, 1, 0], fov: 50, keys: [] }
const prop = (id: string, shape: string, x: number, extra: object = {}) => ({ id, kind: 'prop', name: shape, shape, color: '#4F8EF7', position: [x, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], keys: [], ...extra })
const scene = {
  version: 1, sceneId: 'director-props-clips', revision: 1, duration: 4,
  ratio: '16:9', environment: { sky: '#060608', ground: true, grid: true },
  objects: [camera,
    prop('legacy-cube', '立方体', -3),
    prop('chair', '椅子', -1.5),
    prop('board', '展示板', 0, { boardImage: 'boards/board.png' }),
    { ...prop('model', '模型', 2), asset: 'uploads/models/anim.glb', animationClips: [{ id: 'seed', clip: 0, start: 0, end: 2, in: 0, out: 2, speed: 1, loop: false, weight: 1, fadeIn: 0, fadeOut: 0 }] }],
  shots: [],
}
validateDirectorScene(structuredClone(scene))
for (const bad of [
  { ...scene.objects[3], boardImage: '/etc/passwd.png' },
  { ...scene.objects[3], boardImage: 'boards/x.exe' },
  { ...scene.objects[1], boardImage: 'boards/board.png' },
  { ...scene.objects[2], propStyle: 'other' },
  { ...scene.objects[4], animationClips: [{ ...(scene.objects[4] as any).animationClips[0], end: 9 }] },
  { ...scene.objects[4], rigAxes: { leftIndex1: [1, 0, 0] } },
]) assert.throws(() => validateDirectorScene({ ...scene, objects: scene.objects.map(o => o.id === (bad as any).id ? bad : o) }))
validateDirectorScene({ ...scene, objects: scene.objects.map(o => o.id === 'model' ? { ...o, rigMap: { leftIndex1: 'b' }, rigAxes: { leftIndex1: [0, 0, 1] } } : o) })

let glbRequests = 0
const server = createServer((req, res) => {
  const path = new URL(req.url || '/', 'http://127.0.0.1').pathname
  if (path.startsWith('/director/')) {
    const body = DIRECTOR_ASSETS.get(path.slice('/director/'.length))
    if (body === undefined) { res.statusCode = 404; return res.end('not found') }
    res.setHeader('content-type', path.endsWith('.css') ? 'text/css' : 'text/javascript')
    return res.end(body)
  }
  // 模型晚 1.5 秒才到：截图要等它，而不是当场报「模型尚未就绪」
  if (path === '/media/uploads/models/anim.glb') { glbRequests++; setTimeout(() => res.end(glb), 1500); return }
  if (path === '/media/boards/board.png') { res.setHeader('content-type', 'image/png'); return res.end(readFileSync(join(dir, 'board.png'))) }
  res.setHeader('content-type', 'text/html; charset=utf-8')
  res.end(`<!doctype html><meta charset="utf-8"><body><script type="module">
    import {openDirector} from '/director/editor.js';
    window.saved=[];window.uploads=0;window.host={scene:${JSON.stringify(scene)},sceneId:'director-props-clips',media:p=>'/media/'+p,
      references:[{id:'img',name:'参考板图',path:'boards/board.png'}],
      save:async(scene,expectedRevision)=>{window.saved.push({scene,expectedRevision});return {revision:expectedRevision+1}},
      upload:async()=>{window.uploads++;return 'uploads/shot-'+window.uploads+'.png'},capture:async()=>{}};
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
    const root=()=>document.querySelector('#director'),q=s=>root()?.querySelector(s),click=s=>{const e=q(s);check(e,'missing '+s);e.click();return e};
    const change=(s,v)=>{const e=q(s);check(e,'missing '+s);if(e.type==='checkbox')e.checked=v;else e.value=v;e.dispatchEvent(new Event('change',{bubbles:true}));return e};
    const status=()=>q('.dc-status')?.textContent||'';
    window.launch();for(let i=0;i<100&&!root();i++)await wait(100);check(root(),'editor opened');
    // 截图：模型还在路上时按钮置灰（master 的做法），到了才能截；截图前还会再等一次模型和展示板图片
    click('[data-select="camera"]');await wait(50);click('[data-action="proptab:截图"]');await wait(50);
    const shot=()=>q('.dc-props [data-action="capture"]')||q('[data-action="capture"]');
    check(shot().disabled,'capture disabled while the GLB is loading');
    for(let i=0;i<100&&shot().disabled;i++)await wait(100);check(!shot().disabled,'capture enabled after models load');
    shot().click();for(let i=0;i<300&&!window.uploads;i++)await wait(100);
    check(window.uploads===1,'capture uploaded: '+status());
    // 几何模型：6 种
    click('[data-action="tab:character"]');await wait(50);
    const shapes=[...root().querySelectorAll('[data-action^="prop:"]')].map(b=>b.dataset.action.slice(5));
    check(shapes.join()==='立方体,球体,圆柱体,圆环,圆锥,四棱锥','geometry buttons: '+shapes);
    click('[data-action="prop:四棱锥"]');await wait(100);click('[data-action="tab:scene"]');await wait(50);
    // 展示板：从连进来的图片里选，清掉后字段消失
    click('[data-select="board"]');await wait(50);click('[data-action="proptab:属性"]');await wait(50);
    const board=q('[data-field="boardImage"]');check(board,'board image field');
    check([...board.options].map(o=>o.textContent).join()==='无图片,参考板图','board options: '+[...board.options].map(o=>o.textContent));
    check(board.value==='boards/board.png','board keeps saved image');
    change('[data-field="boardImage"]','');await wait(100);
    // GLB 动作片段
    click('[data-select="model"]');await wait(50);
    check(q('[data-action="proptab:动作片段"]'),'clip tab only for GLB');click('[data-action="proptab:动作片段"]');await wait(50);
    const source=q('[data-clip-source]');check(source&&source.options[0].textContent.startsWith('平移'),'source clip listed: '+source?.textContent);
    click('[data-action="clip-add"]');await wait(50);
    check(root().querySelectorAll('[data-clip-field="clip"]').length===2,'second clip added');
    change('[data-clip-id="seed"][data-clip-field="speed"]','2');await wait(50);
    change('[data-clip-id="seed"][data-clip-field="speed"]','0');await wait(50);
    check(status().includes('动作片段时间或混合参数无效'),'invalid speed rejected: '+status());
    click('[data-select="chair"]');await wait(50);check(!q('[data-action="proptab:动作片段"]'),'no clip tab for plain props');
    click('[data-action="save"]');for(let i=0;i<50&&!window.saved.length;i++)await wait(100);
    const saved=window.saved.at(-1)?.scene;check(saved,'saved');
    const byId=id=>saved.objects.find(o=>o.id===id);
    check(!('boardImage' in byId('board')),'board image cleared');
    check(byId('model').animationClips.length===2&&byId('model').animationClips.find(c=>c.id==='seed').speed===2,'clips saved: '+JSON.stringify(byId('model').animationClips));
    const pyramid=saved.objects.find(o=>o.shape==='四棱锥');check(pyramid?.propStyle==='reference','pyramid uses reference geometry');
    check(!('propStyle' in byId('legacy-cube'))&&!('propStyle' in byId('chair')),'legacy props untouched');
    // 参考道具改颜色才打开 propTint
    click('[data-select="'+pyramid.id+'"]');await wait(50);change('[data-field="color"]','#ff0000');await wait(50);
    click('[data-action="save"]');for(let i=0;i<50&&window.saved.length<2;i++)await wait(100);
    check(window.saved.at(-1).scene.objects.find(o=>o.id===pyramid.id).propTint===true,'recolour sets propTint');
    click('[data-select="camera"]');await wait(300);
    return JSON.stringify({ok:true,shapes,clips:byId('model').animationClips.length});
  })().catch(e=>JSON.stringify({error:e.message,status:document.querySelector('#director .dc-status')?.textContent,saved:window.saved.length}))`
  const outputFile = join(dir, 'props-clips.png')
  let output = ''
  const child = spawn('node', [shoot, `http://127.0.0.1:${port}/`, outputFile, '--w', '1600', '--h', '1000', '--wait', '900', '--eval-timeout', '60000', '--eval', evalScript], { env: { ...process.env, SHOOT_PORT: String(38000 + Math.floor(Math.random() * 2000)) }, stdio: ['ignore', 'pipe', 'pipe'] })
  child.stdout.on('data', chunk => { output += chunk })
  child.stderr.on('data', chunk => { output += chunk })
  const code = await new Promise<number>(resolve => child.on('exit', resolve))
  assert.equal(code, 0, output)
  assert.match(output, /"ok":true/, output)
  assert.ok(glbRequests >= 1, 'GLB served')
  console.log(`PASS: 道具 6 种几何 + 原站道具、展示板选图/清除、GLB 动作片段增改与拒绝、改色打开 propTint、截图等模型加载；校验认得新字段。${outputFile}`)
} finally {
  server.close()
}
