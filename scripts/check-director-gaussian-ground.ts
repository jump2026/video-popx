/**
 * 高斯泼溅环境 + 高斯地面吸附的回归：
 * 先在 Node 里直接测高度场的纯函数和服务端校验，再起一个临时 DATA_DIR + 独立小服务器，用真导演台（/director/editor.js）
 * 打开一个环境里挂着合成地形高斯（台阶 + 树冠 + 洞，见 director-splat-fixture.ts 的 terrainSplatFixture）的场景，在无头浏览器里逐条验：
 * 高斯不是对象（不进大纲、点不中）、3D场景面板「高斯泼溅空间」一节的顺序、状态（300 毫秒 + 2.4 秒两次）、H 值、角色「地面吸附」行、
 * 拖动贴地（真的调 TransformControls 的 pointerDown / pointerMove / pointerUp，不是直接发事件）、离地高度保持、Y 轴不贴、总开关关了不贴、
 * 重算期间不贴、新建落地、碰撞面（调试）、钢笔落地、高斯平移触发 450 毫秒重算、移除（无确认、一步撤销）、
 * 「几何模型 → 上传文件」导入（不支持的格式 / PLY 头 / 上传失败 / 加载失败 / 成功的忙态、替换并重置、一步撤销）、质量三段热切球谐阶数、
 * 重开只补开关不动 Y、老场景两个高斯道具的兜底。最后拍三张图到 OUT_DIR（默认 /tmp/director-gaussian-environment/）。
 *
 *   node scripts/check-director-gaussian-ground.ts
 */
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createServer } from 'node:http'
import { spawn } from 'node:child_process'
import { terrainSplatFixture, gaussianPlyFixture, splatFixture } from './director-splat-fixture.ts'
import { buildHeightField, groundHeightAt, groundHitFromRay, groundDebugSurface } from '../src/web/director-gaussian-ground.js'
const dir = mkdtempSync(join(tmpdir(), 'popx-director-ground-'))
process.env.DATA_DIR = dir
const { films, nodes } = await import('../src/db/index.ts')
const { applyOps } = await import('../src/domain/graph.ts')
const { validateDirectorScene } = await import('../src/domain/director.ts')
const { applyDirectorCommands } = await import('../src/domain/director-commands.ts')
const { parseDirectorDraft } = await import('../src/domain/director-generation.ts')
// @ts-expect-error Browser-side module intentionally has no generated declaration.
const { prepareSceneAssistantImport } = await import('../src/web/director-generation.js')
const { DIRECTOR_ASSETS, directorBinary } = await import('../src/web/director-assets.ts')
const outDir = resolve(process.env.OUT_DIR || '/tmp/director-gaussian-environment')
mkdirSync(outDir, { recursive: true })

// ---------- 纯函数 ----------
const terrain = terrainSplatFixture()
const centers = new Float32Array(terrain.length / 32 * 3)
for (let i = 0; i < terrain.length / 32; i++) for (let k = 0; k < 3; k++) centers[i * 3 + k] = terrain.readFloatLE(i * 32 + k * 4)
const field = buildHeightField(centers)
const H = (x: number, z: number) => groundHeightAt(field, x, z)
assert.equal(field.cellSize, .25); assert.equal(field.cols, 49); assert.equal(field.rows, 49); assert.equal(field.binHeight, .25)
for (const [x, z, expected, why] of [[-3, -3, 0, '树冠下的地面（取下一层的顶）'], [-3, 4, 0, '空地'], [3, -3, 1, '树冠下的台子'], [3, 4, 1, '台子'], [-4, 4.5, 0, '洞里（补出来）']] as const) {
  const h = H(x, z)!; assert.ok(Math.abs(h - expected) <= .15, `H(${x},${z})=${h} ≈ ${expected}：${why}`)
}
assert.equal(H(9, 0), null, '高度场外是 null')
// 规格 §3.3 的两个例子：20×20 m → cell .25、81×81；200×200 m → cell .471、426×426
const square = (s: number) => buildHeightField([0, 0, 0, s, 1, s, s / 2, .5, s / 3])
assert.deepEqual([square(20).cellSize, square(20).cols, square(20).rows], [.25, 81, 81])
assert.ok(Math.abs(square(200).cellSize - .4714) < 1e-4 && square(200).cols === 426 && square(200).rows === 426)
assert.throws(() => buildHeightField([0, 0, 0, 1, 1, 1, NaN, 0, 0]), /不足 3 个/)
let filled = 0; for (const m of field.mask) if (m === 2) filled++
assert.ok(filled > 0 && filled < field.mask.length / 10, '洞被补上（' + filled + ' 格）')
const hit = groundHitFromRay(field, [0, 5, 10], [3, 1.125 - 5, -10])!
assert.ok(hit && Math.hypot(hit[0] - 3, hit[2]) < .02 && Math.abs(hit[1] - H(hit[0], hit[2])!) < 1e-9, '射线落到台子上 ' + hit)
assert.equal(groundHitFromRay(field, [0, 5, 10], [0, 1, 0]), null, '朝天的射线落不了地')
const surface = groundDebugSurface(field)
assert.equal(surface.positions.length / 3, 49 * 49); assert.equal(surface.index.length, 48 * 48 * 6)
console.log('PASS: 高度场纯函数（格子尺寸、两层取下层、台阶、补洞、射线落地、调试面）')

// ---------- 服务端：校验、Agent 加角色、场景助手 ----------
const GS_ENV = { gaussianSplat: 'uploads/test/terrain.splat', gaussianSplatName: 'terrain.splat', gaussianSplatFormat: 'splat', gaussianSplatPosition: [0, 0, 0], gaussianSplatRotation: [0, 0, 0], gaussianSplatScale: [1, 1, 1], gaussianSplatShDegree: 0 }
const scene = {
  version: 1, revision: 0, duration: 10, ratio: 'auto', environment: { sky: '#060608', ground: true, grid: true, panorama: null, ...GS_ENV }, shots: [],
  objects: [
    { id: 'cam', kind: 'camera', name: '机位1', position: [0, 2.2, 10], rotation: [0, 0, 0], scale: [1, 1, 1], target: [0, 1.2, 0], fov: 50, keys: [], joints: {}, visible: true, locked: false, track: false, color: '#b5b5b5' },
    { id: 'walker', kind: 'character', name: '行走者', position: [-2, 0, 3], rotation: [0, 0, 0], scale: [1, 1, 1], color: '#4F8EF7', body: '标准男性', bodyRig: 'glb-v1', pose: '站立', keys: [], joints: {}, visible: true, locked: false, track: false },
    { id: 'hover', kind: 'character', name: '悬空者', position: [-2, .625, -3], rotation: [0, 0, 0], scale: [1, 1, 1], color: '#F75353', body: '标准女性', bodyRig: 'glb-v1', pose: '站立', keys: [], joints: {}, visible: true, locked: false, track: false, groundSnap: true },
    { id: 'off', kind: 'character', name: '不贴地', position: [-4, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], color: '#34C759', body: '标准男性', bodyRig: 'glb-v1', pose: '站立', keys: [], joints: {}, visible: true, locked: false, track: false, groundSnap: false },
    { id: 'box', kind: 'prop', name: '立方体', shape: '立方体', propStyle: 'reference', position: [-3, .625, 0], rotation: [0, 0, 0], scale: [1, 1, 1], keys: [], joints: {}, visible: true, locked: false, track: false, color: '#b5b5b5' },
  ],
}
validateDirectorScene(scene)
validateDirectorScene({ ...scene, environment: { ...scene.environment, gaussianGroundSnap: false } })
validateDirectorScene({ ...scene, environment: { sky: '#060608', ground: true, grid: true, gaussianSplat: '' } })
assert.throws(() => validateDirectorScene({ ...scene, environment: { ...scene.environment, gaussianGroundSnap: 'yes' } }), /gaussianGroundSnap/)
assert.throws(() => validateDirectorScene({ ...scene, objects: scene.objects.map(o => o.id === 'cam' ? { ...o, groundSnap: true } : o) }), /地面吸附/)
assert.throws(() => validateDirectorScene({ ...scene, objects: scene.objects.map(o => o.id === 'walker' ? { ...o, groundSnap: 1 } : o) }), /地面吸附/)
// 环境高斯字段：路径 / 格式 / 向量 / 阶数都校验；高斯道具和 splatQuality 拒收，错误指到环境字段
for (const [patch, why] of [[{ gaussianSplat: 'uploads/test/terrain.glb' }, /gaussianSplat/], [{ gaussianSplat: '/etc/passwd.ply' }, /gaussianSplat/], [{ gaussianSplat: 'uploads/../x.ply' }, /gaussianSplat/], [{ gaussianSplatFormat: 'obj' }, /gaussianSplatFormat/], [{ gaussianSplatRotation: [180, 0] }, /gaussianSplatRotation/], [{ gaussianSplatScale: [1, NaN, 1] }, /gaussianSplatScale/], [{ gaussianSplatShDegree: 3 }, /gaussianSplatShDegree/], [{ gaussianSplatName: 'x'.repeat(201) }, /gaussianSplatName/]] as const)
  assert.throws(() => validateDirectorScene({ ...scene, environment: { ...scene.environment, ...patch } }), why)
validateDirectorScene({ ...scene, environment: { ...scene.environment, gaussianSplatScale: [0, -2, 1], gaussianSplatRotation: [720, -45, 3], gaussianSplatShDegree: 2 } })
const splatProp = { id: 'legacy', kind: 'prop', name: 'room.splat', asset: 'uploads/test/room.splat', position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], keys: [], joints: {}, visible: true, locked: false, track: false, color: '#b5b5b5' }
assert.throws(() => validateDirectorScene({ ...scene, objects: [...scene.objects, splatProp] }), /道具 asset 不再收高斯文件.*environment\.gaussianSplat/)
assert.throws(() => validateDirectorScene({ ...scene, objects: scene.objects.map(o => o.id === 'box' ? { ...o, splatQuality: 'high' } : o) }), /splatQuality 已撤销.*environment\.gaussianSplat/)
assert.throws(() => applyDirectorCommands({ ...scene, revision: 3 }, { baseRevision: 3, commands: [{ type: 'addObject', object: splatProp }] }), /道具 asset 不再收高斯文件/)
assert.throws(() => applyDirectorCommands({ ...scene, revision: 3 }, { baseRevision: 3, commands: [{ type: 'modifyObject', target: 'box', changes: { asset: 'uploads/test/room.splat' } }] }), /修改字段无效/)
const commanded = applyDirectorCommands({ ...scene, revision: 3 }, { baseRevision: 3, commands: [{ type: 'addObject', object: { id: 'agent-char', kind: 'character', name: '代理角色', position: [1, 0, 1], rotation: [0, 0, 0], scale: [1, 1, 1] } }, { type: 'modifyObject', target: 'off', changes: { groundSnap: true } }] })
assert.equal(commanded.objects.find((o: any) => o.id === 'agent-char').groundSnap, false, 'Agent addObject 加的角色写 false')
assert.equal(commanded.objects.find((o: any) => o.id === 'off').groundSnap, true, 'modifyObject 能改 groundSnap')
assert.deepEqual(Object.fromEntries(Object.entries(commanded.environment).filter(([k]) => k.startsWith('gaussianSplat'))), GS_ENV, 'directorCommands 原样带着环境高斯')
const draft = parseDirectorDraft(JSON.stringify({ objects: [{ kind: 'character', name: 'A', position: [0, 0, 0] }, { kind: 'camera', name: '机位', position: [0, 2, 5], target: [0, 1, 0] }] }))
assert.equal(draft.objects[0].groundSnap, false, '场景助手加的角色写 false')
const assisted = prepareSceneAssistantImport(scene, { objects: [{ id: 'x', kind: 'character', name: 'B', position: [5, 0, 5], rotation: [0, 0, 0], scale: [1, 1, 1] }] }, 'insert', () => 'assist-' + Math.random().toString(36).slice(2))
assert.equal(assisted.imported[0].groundSnap, false, '场景助手导入缺开关的角色补 false')
console.log('PASS: 服务端校验收环境高斯字段（路径 / 格式 / 向量 / 阶数）、拒收高斯道具和 splatQuality（错误指到环境字段）、Agent / 场景助手加的角色 groundSnap=false')

// ---------- 浏览器 ----------
const film = films.create({ title: '高斯泼溅环境验证' })
applyOps(film.id, [{ op: 'addNode', node: { id: 'director-ground', type: 'director' } }])
let saved: any = null
const uploaded = new Map<string, Buffer>([['uploads/test/terrain.splat', terrain], ['uploads/test/broken.splat', Buffer.alloc(31)]])
// 带三阶球谐的单点 PLY（练质量三段热切），和一份别的 .splat（练「第二次导入 = 替换」）
const shPly = gaussianPlyFixture(Array.from({ length: 45 }, (_, i) => i === 1 ? .8 : 0), [0, 0, 0])
const server = createServer(async (req, res) => {
  const name = (req.url || '').split('?')[0]!
  if (name.startsWith('/media/')) { const body = uploaded.get(decodeURIComponent(name.slice(7))); if (!body) { res.statusCode = 404; res.end('missing'); return } res.setHeader('Content-Type', 'application/octet-stream'); res.end(body); return }
  if (name === '/asset') { const chunks: Buffer[] = []; for await (const c of req) chunks.push(c as Buffer); const file = new URL(req.url!, 'http://x').searchParams.get('name')!.replace(/[^a-zA-Z0-9_.-]/g, '_'); const path = 'uploads/test/' + (file.startsWith('broken') ? 'broken.splat' : file); if (!file.startsWith('broken')) uploaded.set(path, Buffer.concat(chunks)); res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ path })); return }
  if (name.startsWith('/director/')) { const binary = directorBinary(name.slice(10)); if (binary) { res.setHeader('Content-Type', 'application/octet-stream'); res.end(binary); return } const body = DIRECTOR_ASSETS.get(name.slice(10)); if (body === undefined) { res.statusCode = 404; res.end('missing'); return } res.setHeader('Content-Type', name.endsWith('.css') ? 'text/css' : 'text/javascript'); res.end(body); return }
  if (name === '/save') { let raw = ''; for await (const c of req) raw += c; try { const s = JSON.parse(raw); validateDirectorScene(s); applyOps(film.id, [{ op: 'updateNode', id: 'director-ground', patch: { data: { directorScene: s } } }]); saved = nodes.get('director-ground')!.data.directorScene; res.end(JSON.stringify(saved)) } catch (e) { res.statusCode = 400; res.end(String(e)) } return }
  if (name === '/sh.ply') { res.end(shPly); return }
  if (name === '/other.splat') { res.end(splatFixture()); return }
  res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.end('<!doctype html><html><meta charset="utf-8"><body style="margin:0"><script type="module">' + String.raw`
 import {openDirector} from '/director/editor.js';
 import {TransformControls} from '/director/TransformControls.js';
 const attach=TransformControls.prototype.attach;TransformControls.prototype.attach=function(object){window.gizmo=this;return attach.call(this,object);};
 const getHelper=TransformControls.prototype.getHelper;TransformControls.prototype.getHelper=function(){window.gizmo=this;return getHelper.call(this);};
 window.errors=[];addEventListener('error',e=>errors.push(e.message));addEventListener('unhandledrejection',e=>errors.push(String(e.reason)));
 window.transitions=[];new MutationObserver(list=>{for(const m of list)transitions.push([performance.now(),m.target.getAttribute('data-gaussian-ground'),m.oldValue]);}).observe(document.body,{subtree:true,attributes:true,attributeFilter:['data-gaussian-ground'],attributeOldValue:true});
 sessionStorage.setItem('director-guide','1');
 // 记下高斯地面那几个定时器（300 / 2400 / 450 毫秒）是什么时候排上的：状态变化的时间戳会被同一帧里的软件渲染拖后，量触发延时得看排定时器那一刻
 window.frameMs=[];{let last=performance.now();const loop=t=>{frameMs.push(t-last);last=t;requestAnimationFrame(loop);};requestAnimationFrame(loop);}
 window.timerLog=[];const setTimer=window.setTimeout;window.setTimeout=function(fn,ms,...rest){if(ms===300||ms===2400||ms===450)timerLog.push([performance.now(),ms]);return setTimer.call(this,fn,ms,...rest);};
 // 上传：照真的宿主走一个 POST（这里的小服务器只存不验，broken 开头的文件给一份坏数据，练「加载失败」）；uploadDelay 拖慢它看忙态，uploadFail 模拟上传失败
 window.uploadLog=[];window.uploadDelay=0;window.uploadFail=false;
 window.host={references:[],media:p=>'/media/'+p,autosaveDelay:3600000,save:async s=>{const r=await fetch('/save',{method:'POST',body:JSON.stringify(s)});if(!r.ok)throw Error(await r.text());window.saved=await r.json();},upload:async()=>'uploads/test/none.png',capture:async()=>{},
  uploadAsset:async(file,signal)=>{uploadLog.push(file.name);await new Promise(r=>setTimeout(r,uploadDelay));if(uploadFail)throw Error('upload blocked');const r=await fetch('/asset?name='+encodeURIComponent(file.name),{method:'POST',body:file,signal});if(!r.ok)throw Error(await r.text());return (await r.json()).path;}};
 window.dc=await openDirector({...host,scene:SCENE_JSON});window.ready=true;
 `.replace('SCENE_JSON', JSON.stringify(scene)) + '</script></body></html>')
})
await new Promise<void>(r => server.listen(0, '127.0.0.1', r)); const port = (server.address() as any).port
const shoot = join(dir, 'shoot.ts')
writeFileSync(shoot, readFileSync(new URL('./shoot.ts', import.meta.url), 'utf8').replace("'--disable-gpu',", "'--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',"))

const check = String.raw`(async()=>{try{
 const check=(b,m)=>{if(!b)throw Error(m)},wait=ms=>new Promise(r=>setTimeout(r,ms)),near=(a,b,eps=1e-3)=>Math.abs(a-b)<=eps,r3=v=>Math.round(v*1000)/1000;
 const root=()=>document.querySelector('#director'),obj=id=>dc.getScene().objects.find(o=>o.id===id),env=()=>dc.getScene().environment,out={};
 const until=async(test,message,ms=30000)=>{const end=Date.now()+ms;while(!test()){if(Date.now()>end)throw Error(message+'; status='+document.querySelector('.dc-status')?.textContent+'; ground='+root()?.dataset.gaussianGround);await wait(30);}};
 const click=a=>{const b=document.querySelector('[data-action="'+a+'"]');check(b,'button '+a);check(!b.disabled,'button enabled '+a);b.click();};
 const key=(k,ctrl=false)=>root().dispatchEvent(new KeyboardEvent('keydown',{key:k,ctrlKey:ctrl,bubbles:true}));
 const T=await import('/director/three.module.js'),{buildHeightField,groundHeightAt}=await import('/director/director-gaussian-ground.js'),{decodeSplats}=await import('/director/director-splat-data.js'),{transformPathPoint}=await import('/director/director-path.js');
 const field=buildHeightField(decodeSplats(await (await fetch('/media/uploads/test/terrain.splat')).arrayBuffer(),'splat').positions),H=(x,z)=>groundHeightAt(field,x,z);
 const settle=async label=>{await until(()=>root().dataset.gaussianGround==='ready',label+': ground ready');const n=transitions.filter(t=>t[1]==='building').length;await until(()=>transitions.filter(t=>t[1]==='building').length>n&&root().dataset.gaussianGround==='ready',label+': 2.4 s rebuild settles',8000).catch(()=>{});};
 const selectOnly=async id=>{click('tab:scene');const row=document.querySelector('.dc-row[data-select="'+id+'"]');check(row,'row '+id);row.click();await until(()=>root().dataset.modelsLoading==='false','models ready');check(window.gizmo?.object?.userData.objectId===id,'gizmo on '+id);};
 const deselect=()=>{click('tab:scene');const row=document.querySelector('.dc-row.selected[data-select]');if(row)row.dispatchEvent(new MouseEvent('click',{bubbles:true,shiftKey:true}));check(!document.querySelector('.dc-row.selected'),'nothing selected');};
 const sceneRoot=()=>{let n=gizmo.getHelper();while(n.parent)n=n.parent;return n;},named=name=>{let m=null;sceneRoot().traverse(n=>{if(n.name===name)m=n;});return m;},space=()=>named('GaussianSplatSceneSpace'),splatMeshes=()=>space()?space().children.filter(n=>n.userData.directorSplat):[],debugMesh=()=>named('GaussianGroundDebugSurface');
 const toast=()=>document.querySelector('.dc-toast span')?.textContent||'';
 const canvas=()=>[...document.querySelectorAll('#director .dc-view canvas')].sort((a,b)=>b.clientWidth*b.clientHeight-a.clientWidth*a.clientHeight)[0];
 // 选文件：把 input.click 换掉，塞进 DataTransfer 再跑它的 onchange，拿回那个 Promise
 const pickFiles=files=>{let job;const original=HTMLInputElement.prototype.click;HTMLInputElement.prototype.click=function(){const t=new DataTransfer();for(const f of files)t.items.add(f);this.files=t.files;window.lastAccept=this.accept;job=this.onchange();};try{click('tab:character');if(!document.querySelector('.dc-shape-menu'))click('shape-menu');click('import-file');}finally{HTMLInputElement.prototype.click=original;}return job;};
 // 真的走 TransformControls：设轴 → pointerDown（手柄上离原点 .2 的一点，和人按在箭头上一样；正按在原点会落在手柄平面的格点上、射线判交会漏）→ 每一步 pointerMove 到「那一点 + 位移」→ pointerUp
 const drag=(axis,delta,steps=6,onStep)=>{const g=window.gizmo,m=g.object;check(m,'gizmo attached');g.axis=axis;g.getHelper().updateMatrixWorld(true);const grip=new T.Vector3(...({Y:[0,.2,0],Z:[0,0,.2],XZ:[.2,0,.2]}[axis]||[.2,0,0])),start=m.getWorldPosition(new T.Vector3()).add(grip),ndc=v=>{const p=v.clone().project(g.camera);return {x:p.x,y:p.y};};
  g.pointerDown({...ndc(start),button:0});check(g.dragging,'drag started on '+axis);check(g._positionStart.distanceTo(m.position)<1e-9,'pointerDown hit the gizmo plane on '+axis);for(let i=1;i<=steps;i++){g.pointerMove({...ndc(start.clone().add(new T.Vector3(...delta).multiplyScalar(i/steps))),button:-1});onStep?.(m.getWorldPosition(new T.Vector3()));}g.pointerUp({button:0});check(!g.dragging,'drag ended');};
 // 1. 打开：高斯加载完 300 毫秒算一次、2.4 秒再算一次；缺开关的角色补成「有高斯且总开关开」，谁的 Y 都不动
 await until(()=>transitions.filter(t=>t[1]==='ready').length>=2,'two builds after load',60000);
 const seq=transitions.map(t=>t[1]),b1=transitions.find(t=>t[1]==='building'),r1=transitions.find(t=>t[1]==='ready'),b2=transitions.filter(t=>t[1]==='building')[1];
 const t300=timerLog.find(t=>t[1]===300),t2400=timerLog.find(t=>t[1]===2400);check(seq.slice(0,4).join()==='building,ready,building,ready','status sequence '+seq.join());check(t300&&t2400&&Math.abs(t2400[0]-t300[0])<5,'load schedules a 300 ms build and a 2.4 s rebuild together: '+JSON.stringify(timerLog));check(r1[0]-t300[0]>=300,'first build not before 300 ms: '+(r1[0]-t300[0]));check(b2[0]-t2400[0]>=2400,'second build not before 2.4 s: '+(b2[0]-t2400[0]));// 上限不断言：软件渲染一帧能卡几百毫秒，定时器跟着晚，晚多少只记数
 out.timing={medianFrameMs:Math.round([...frameMs].sort((a,b)=>a-b)[frameMs.length>>1]),firstReadyAfterLoadMs:Math.round(r1[0]-t300[0]),secondBuildAfterLoadMs:Math.round(b2[0]-t2400[0]),transitions:transitions.slice(0,4).map(t=>[Math.round(t[0]-t300[0]),t[1]])};
 check(obj('walker').groundSnap===true&&obj('hover').groundSnap===true&&obj('off').groundSnap===false,'open fills the missing flag only');check(JSON.stringify(obj('walker').position)==='[-2,0,3]'&&JSON.stringify(obj('hover').position)==='[-2,0.625,-3]','open moves nobody');
 // 2. 高斯不是对象：场景根下一个 GaussianSplatSceneSpace 组里一份高斯，不带对象 id；大纲只有五个对象；点在高斯上 = 点空白
 check(splatMeshes().length===1&&space().parent===sceneRoot()&&splatMeshes()[0].userData.objectId===undefined,'one splat under the scene-root GaussianSplatSceneSpace, not an object');
 click('tab:scene');{const rows=[...document.querySelectorAll('.dc-list .dc-row[data-select]')].map(r=>r.dataset.select).join();check(rows==='box,cam,walker,hover,off','outliner has no splat row: '+rows);/* 大纲按 道具 → 机位 → 空对象 → 角色 排 */}
 await selectOnly('walker');{const c=canvas(),rect=c.getBoundingClientRect();c.setPointerCapture=()=>{};c.releasePointerCapture=()=>{};const goal=new T.Vector3(4,H(4,-4.5),-4.5).project(gizmo.camera),cx=rect.left+(goal.x+1)/2*rect.width,cy=rect.top+(1-goal.y)/2*rect.height;c.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,cancelable:true,pointerId:3,button:0,buttons:1,clientX:cx,clientY:cy}));c.dispatchEvent(new PointerEvent('pointerup',{bubbles:true,cancelable:true,pointerId:3,button:0,buttons:0,clientX:cx,clientY:cy}));check(!document.querySelector('.dc-row.selected')&&document.querySelector('.dc-prophead').textContent==='3D场景','clicking the splat is clicking empty space');}
 // 3. 3D场景面板：场景缩放 / 平移 / 旋转 → 高斯泼溅空间（文件名 ｜ 状态 ｜ 移除 → 重新检测地面 → 质量三段 → 高斯平移 .1 / 旋转 1 / 缩放 .05）；开关行 角色标签 / 网格吸附 / 高斯地面吸附 / 碰撞面（调试）
 {const sec=document.querySelector('.dc-env-sec'),labels=[...sec.querySelectorAll('.dc-env-label')].map(e=>e.textContent).join('|');check(labels==='场景缩放|场景平移|场景旋转|高斯泼溅空间|高斯质量|高斯平移|高斯旋转|高斯缩放','panel labels: '+labels);
  const bar=sec.querySelector('.dc-gs-bar');check(bar&&[...bar.children].map(e=>e.textContent).join('|')==='terrain.splat|地面已就绪|移除','bar: '+bar?.textContent);check(bar.nextElementSibling?.dataset.action==='ground-redetect','redetect follows the bar');
  const st=bar.querySelector('[data-gground-status]');check(getComputedStyle(st).color==='rgb(124, 255, 178)'&&getComputedStyle(st).fontSize==='11px','ready status colour '+getComputedStyle(st).color);
  const seg=[...sec.querySelectorAll('.dc-gs-quality [role=radio]')].map(b=>b.textContent+':'+b.getAttribute('aria-checked')).join('|');check(seg==='流畅:true|标准:false|高质量:false','quality segments '+seg);
  const steps=['gaussianSplatPosition','gaussianSplatRotation','gaussianSplatScale'].map(k=>sec.querySelector('[data-env-vec="'+k+'"]')?.step).join();check(steps==='0.1,1,0.05','vector steps '+steps);
  check(!document.querySelector('[data-action=splat-ground]')&&!document.querySelector('[data-action=import-splat]')&&!document.querySelector('[data-field=splatQuality]'),'object-level splat controls are gone');}
 {const rows=[...document.querySelectorAll('.dc-env-switches [role=switch]')].map(b=>b.textContent+':'+b.getAttribute('aria-checked')).join('|');check(rows==='角色标签:true|网格吸附:false|高斯地面吸附:true|碰撞面（调试）:false','scene panel rows: '+rows);}
 click('tab:panorama');check(!document.querySelector('[data-action=import-splat]')&&!document.querySelector('.dc-panorama-extra').textContent.includes('高斯'),'panorama tab has no Gaussian import');
 // 4. 角色「地面吸附」行：名称和位置之间；关只改开关，开（单选）把 Y 设成地面高
 await selectOnly('walker');let row=document.querySelector('[data-action=char-ground-snap]');check(row&&row.textContent==='地面吸附'&&row.getAttribute('aria-checked')==='true','character row');check(row.previousElementSibling?.textContent.startsWith('名称')&&row.nextElementSibling?.textContent.startsWith('位置'),'row between 名称 and 位置');
 click('char-ground-snap');check(obj('walker').groundSnap===false&&obj('walker').position[1]===0,'off only flips the flag');click('char-ground-snap');check(obj('walker').groundSnap===true&&obj('walker').position[1]===r3(H(-2,3))&&obj('walker').position[0]===-2&&obj('walker').position[2]===3,'on lands Y on H: '+obj('walker').position);out.walkerOnGround=obj('walker').position;
 // 5. X 拖过台阶：每一步 Y = 地面 + 0，一次撤销回去
 await selectOnly('walker');let worst=0;drag('X',[5,0,0],10,p=>{worst=Math.max(worst,Math.abs(p.y-H(p.x,p.z)));});check(worst<.006,'walker follows H while dragging: '+worst);let w=obj('walker').position;check(near(w[0],3)&&near(w[1],H(3,3),.003)&&w[1]>1,'walker ends on the platform: '+w);out.walkerAcrossStep=w;
 key('z',true);check(JSON.stringify(obj('walker').position)===JSON.stringify(out.walkerOnGround),'one undo step per drag');
 // 6. 悬空 .5 的角色拖过去还悬空 .5；道具（.5 抬高）一样保持离地高度
 await selectOnly('hover');drag('X',[5,0,0]);w=obj('hover').position;check(near(w[1],H(w[0],w[2])+.5,.003)&&w[1]>1.5,'hovering 0.5 keeps 0.5 over the platform: '+w);out.hover=w;
 await selectOnly('box');drag('X',[6,0,0]);w=obj('box').position;check(near(w[1],H(w[0],w[2])+.5,.003)&&w[1]>1.5,'prop keeps its lift: '+w);out.box=w;
 // 7. Y 轴拖不贴；XZ 平面拖贴（离地高度是按下那一刻的）
 await selectOnly('walker');const y0=obj('walker').position[1];drag('Y',[0,.7,0]);check(near(obj('walker').position[1],y0+.7,1e-4),'Y drag does not snap: '+obj('walker').position);drag('XZ',[5,0,.5]);w=obj('walker').position;check(near(w[0],3)&&near(w[2],3.5)&&near(w[1],H(3,3.5)+.7,.003),'XZ drag follows H keeping 0.7: '+w);out.walkerXZ=w;
 // 8. 总开关关：存进环境、角色那一行消失、拖动不贴；钢笔画路径照样落高斯地面（不看总开关）
 deselect();click('env-gaussian-snap');check(env().gaussianGroundSnap===false&&document.querySelector('[data-action=env-gaussian-snap]').getAttribute('aria-checked')==='false','switch off stored');
 await selectOnly('walker');check(!document.querySelector('[data-action=char-ground-snap]'),'row hidden while the switch is off');const offStart=[...obj('walker').position],yOff=offStart[1];drag('X',[-5,0,0]);check(near(obj('walker').position[1],yOff,1e-6)&&near(obj('walker').position[0],offStart[0]-5),'switch off: no snap '+obj('walker').position+' from '+offStart);
 click('timeline');click('proptab:运动轨迹');click('path-menu');click('draw-path:pen');{const c=canvas(),rect=c.getBoundingClientRect();c.setPointerCapture=()=>{};c.releasePointerCapture=()=>{};const goal=new T.Vector3(3,H(3,0),0).project(gizmo.camera),cx=rect.left+(goal.x+1)/2*rect.width,cy=rect.top+(1-goal.y)/2*rect.height;for(const type of ['pointerdown','pointerup'])c.dispatchEvent(new PointerEvent(type,{bubbles:true,cancelable:true,pointerId:7,button:0,buttons:type==='pointerdown'?1:0,clientX:cx,clientY:cy}));}
 key('Enter');await wait(100);{const path=dc.getScene().paths?.at(-1);check(path&&path.points.length===2,'pen path created');const end=transformPathPoint(path,path.points[1].position);check(Math.hypot(end[0]-3,end[2])<.05&&near(end[1],H(end[0],end[2]),.002)&&end[1]>1,'pen point lands on the gaussian ground: '+end);out.penPoint=end;}
 key('z',true);check(!obj('walker').pathId,'path undone');click('timeline');deselect();click('env-gaussian-snap');check(env().gaussianGroundSnap===true,'switch back on');
 // 9. 3D场景面板里的「重新检测地面」：立即进检测中（钮禁用）；重算期间高度场为空，拖道具不贴
 deselect();click('ground-redetect');let again=document.querySelector('[data-action=ground-redetect]');check(root().dataset.gaussianGround==='building'&&again.disabled&&again.textContent==='地面检测中…'&&document.querySelector('[data-gground-status]').textContent==='地面检测中…','redetect → building');
 {click('tab:scene');document.querySelector('.dc-row[data-select="box"]').click();const before=obj('box').position[1];drag('X',[-6,0,0]);check(root().dataset.gaussianGround==='building'&&obj('box').position[1]===before,'no snapping while rebuilding: '+obj('box').position);}
 await until(()=>root().dataset.gaussianGround==='ready','redetect finishes');deselect();again=document.querySelector('[data-action=ground-redetect]');check(!again.disabled&&again.textContent==='重新检测地面','button back');
 // 10. 高斯平移改 Y：组跟着挪、防抖 450 毫秒重算、地面整体抬 .5；一步撤销
 {const n=timerLog.filter(t=>t[1]===450).length,input=document.querySelector('[data-env-vec="gaussianSplatPosition"][data-axis="1"]');input.value='0.5';input.dispatchEvent(new Event('change',{bubbles:true}));check(JSON.stringify(env().gaussianSplatPosition)==='[0,0.5,0]'&&near(space().position.y,.5,1e-9),'translation moves the space: '+env().gaussianSplatPosition);check(timerLog.filter(t=>t[1]===450).length>n,'transform change debounces 450 ms');check(root().dataset.gaussianGround==='building','move empties the field right away');await until(()=>root().dataset.gaussianGround==='ready','rebuilt after move');
  click('tab:character');click('shape-menu');click('prop:立方体');const moved=dc.getScene().objects.at(-1);check(moved.position[1]===r3(H(0,0)+.5+.5),'ground follows the splat translation: new prop at '+moved.position);out.propAfterSplatMove=moved.position;key('z',true);
  deselect();key('z',true);check(JSON.stringify(env().gaussianSplatPosition)==='[0,0,0]'&&near(space().position.y,0,1e-9),'one undo for the move');await settle('after move undo');}
 // 11. 新建：角色落在地面上并开着吸附；道具落在地面 + .5；群众每人落地
 click('tab:character');click('body:0');await until(()=>root().dataset.modelsLoading==='false','new character ready');let nc=dc.getScene().objects.at(-1);check(nc.kind==='character'&&nc.groundSnap===true&&nc.position[1]===r3(H(0,0))&&nc.position[1]>0,'new character lands on H: '+nc.position);out.newCharacter=nc.position;
 click('tab:character');click('shape-menu');click('prop:立方体');nc=dc.getScene().objects.at(-1);check(nc.kind==='prop'&&nc.position[1]===r3(H(0,0)+.5),'new prop lands on H + .5: '+nc.position);out.newProp=nc.position;
 click('tab:character');click('crowd');click('create-crowd');await until(()=>root().dataset.modelsLoading==='false','crowd ready',60000);{const crowd=dc.getScene().objects.filter(o=>o.parent&&o.kind==='character');check(crowd.length===9&&crowd.every(o=>o.groundSnap===true&&o.position[1]===r3(H(o.position[0],o.position[2]))),'crowd lands on H: '+crowd.map(o=>o.position.join(',')).join(' | '));out.crowdY=[...new Set(crowd.map(o=>o.position[1]))];}
 for(let i=0;i<3;i++)key('z',true);check(dc.getScene().objects.length===5,'creations undone');
 // 12. 碰撞面（调试）：只在打开时出现；材质照规格；测到 / 补出来两种颜色；不进存档
 deselect();check(!debugMesh(),'no debug surface by default');click('env-ground-debug');let dm=debugMesh();check(dm&&dm.material.type==='MeshBasicMaterial'&&dm.material.vertexColors&&dm.material.transparent&&dm.material.opacity===.35&&dm.material.side===T.DoubleSide&&dm.material.depthWrite===false&&dm.renderOrder===999&&dm.frustumCulled===false,'debug surface material');
 {const pos=dm.geometry.attributes.position,col=dm.geometry.attributes.color.array;check(pos.count===field.cols*field.rows&&near(pos.getY(0),field.heights[0],1e-6),'debug vertices on the field: '+pos.count);let a=0,b=0;for(let i=0;i<col.length;i+=3){if(near(col[i],.32,1e-6))a++;else if(near(col[i],.3,1e-6))b++;}check(a>0&&b>0&&a+b===pos.count,'measured / filled colours '+a+'/'+b);out.debug={vertices:pos.count,measured:a,filled:b};}
 check(!('groundDebug' in env()),'debug toggle not stored');click('env-ground-debug');check(!debugMesh(),'debug surface removed');
 // 13. 移除：没有确认框，立即清字段、地面总开关回开、未检测、调试那行消失（总开关那行还在）；一步撤销回来重新算
 click('env-gaussian-snap');check(env().gaussianGroundSnap===false,'switch off before removing');
 click('gs-remove');check(!document.querySelector('#director .dc-modal'),'remove has no confirm');check(!Object.keys(env()).some(k=>k.startsWith('gaussianSplat'))&&env().gaussianGroundSnap===true,'remove clears the fields and resets the switch: '+JSON.stringify(env()));
 check(root().dataset.gaussianGround==='idle'&&!document.querySelector('[data-action=env-ground-debug]')&&document.querySelector('[data-action=env-gaussian-snap]')&&!document.querySelector('.dc-gs-bar')&&splatMeshes().length===0,'removed → idle, section and debug row gone');
 key('z',true);check(env().gaussianSplat==='uploads/test/terrain.splat'&&env().gaussianGroundSnap===false,'one undo brings it back');await settle('splat restored');check(splatMeshes().length===1,'splat back');key('z',true);check(env().gaussianGroundSnap===true,'switch back on by undo');
 // 14. 几何模型 → 上传文件：排第一；不支持的格式 / PLY 头不对 / 上传失败 / 加载失败，场景都不留东西
 click('tab:character');click('shape-menu');{const items=[...document.querySelectorAll('.dc-shape-menu [role=menuitem]')].map(b=>b.textContent).join('|');check(items==='上传文件|立方体|球体|圆柱体|圆环|圆锥|四棱锥|添加空对象','flyout items: '+items);}
 const envBefore=JSON.stringify(env()),objectsBefore=dc.getScene().objects.length;
 await pickFiles([new File(['hello'],'notes.txt')]);check(toast()==='格式不支持；可用 GLB / GLTF / OBJ / FBX / STL / DAE / PMX，或高斯泼溅 PLY / SPZ / SPLAT / KSPLAT','unsupported toast: '+toast());check(lastAccept.includes('.ply')&&lastAccept.includes('.splat')&&lastAccept.includes('.glb'),'one file box takes models and splats: '+lastAccept);
 await pickFiles([new File(['ply\nformat ascii 1.0\nelement face 1\nend_header\n'],'bad.ply')]);check(toast()==='PLY 文件头残缺，认不出高斯泼溅'&&!uploadLog.includes('bad.ply'),'bad PLY header stops before upload: '+toast());
 await pickFiles([new File(['ply\nformat binary_little_endian 1.0\nelement vertex 1\nproperty float x\nproperty float y\nproperty float z\nend_header\n'],'cloud.ply')]);check(toast()==='这个 PLY 不是高斯泼溅（缺 scale/rot/opacity）','point-cloud PLY toast: '+toast());
 uploadFail=true;await pickFiles([new File([await (await fetch('/other.splat')).arrayBuffer()],'fail.splat')]);uploadFail=false;check(toast()==='高斯泼溅没传上去，请重试','upload failure toast: '+toast());check(JSON.stringify(env())===envBefore&&dc.getScene().objects.length===objectsBefore,'upload failure leaves the scene alone');
 await pickFiles([new File([new Uint8Array(31)],'broken.splat')]);check(toast()==='高斯泼溅载入失败，查看文件或控制台','load failure toast: '+toast());check(!env().gaussianSplat&&splatMeshes().length===0,'load failure clears the fields');
 key('z',true);check(env().gaussianSplat==='uploads/test/broken.splat','load failure is its own undo step');key('z',true);check(JSON.stringify(env())===envBefore,'and the import before it is one more');await settle('terrain after failed import');
 // 15. 成功导入 = 替换并重置：先把质量 / 旋转 / 总开关改掉，再传一个带三阶球谐的 PLY；忙态（钮「上传中…」禁用 + 顶上转圈胶囊「模型上传中…」）持续到加载完；成功不提示；一步撤销
 deselect();click('gs-degree:2');{const r=document.querySelector('[data-env-vec="gaussianSplatRotation"][data-axis="1"]');r.value='30';r.dispatchEvent(new Event('change',{bubbles:true}));}click('env-gaussian-snap');check(env().gaussianSplatShDegree===2&&env().gaussianSplatRotation[1]===30&&env().gaussianGroundSnap===false,'fields changed before import');
 document.querySelector('.dc-toast')?.remove();const oldMesh=splatMeshes()[0];uploadDelay=600;const job=pickFiles([new File([await (await fetch('/sh.ply')).arrayBuffer()],'room.ply')]);await wait(150);
 {const item=document.querySelector('.dc-shape-menu [data-action=import-file]'),pill=document.querySelector('.dc-upload-pill');check(item&&item.disabled&&item.textContent==='上传中…','upload button busy: '+item?.textContent);check(pill&&pill.textContent==='模型上传中…'&&getComputedStyle(pill).position==='absolute','top spinner pill: '+pill?.textContent);check(!document.querySelector('#director .dc-modal'),'no import dialog');check(splatMeshes()[0]===oldMesh,'old splat still shown while uploading');}
 await job;uploadDelay=0;check(!document.querySelector('.dc-upload-pill')&&document.querySelector('.dc-shape-menu [data-action=import-file]').textContent==='上传文件','busy cleared after load');check(!toast(),'no success toast: '+toast());
 {const e=env();check(e.gaussianSplat==='uploads/test/room.ply'&&e.gaussianSplatName==='room.ply'&&e.gaussianSplatFormat==='ply'&&JSON.stringify([e.gaussianSplatPosition,e.gaussianSplatRotation,e.gaussianSplatScale])==='[[0,0,0],[180,0,0],[1,1,1]]'&&e.gaussianSplatShDegree===0&&e.gaussianGroundSnap===true,'import replaces and resets: '+JSON.stringify(e));check(dc.getScene().objects.length===objectsBefore,'import lands in the environment, not in objects');check(splatMeshes().length===1&&splatMeshes()[0]!==oldMesh&&splatMeshes()[0].userData.splatData.count===1&&splatMeshes()[0].userData.splatData.shDegree===3,'one splat in the space, the new one');}
 click('tab:scene');check([...document.querySelectorAll('.dc-list .dc-row[data-select]')].length===objectsBefore,'outliner unchanged');
 // 16. 质量三段 = 球谐阶数上限，热切（同一个网格，只换着色器宏）
 {deselect();const m=splatMeshes()[0];check(m.userData.getShDegree()===0&&m.material.defines.DIRECTOR_SH===undefined,'流畅 = degree 0');click('gs-degree:2');check(env().gaussianSplatShDegree===2&&m.userData.getShDegree()===2&&m.material.defines.DIRECTOR_SH===2&&splatMeshes()[0]===m,'高质量 = degree 2, same mesh');
  check([...document.querySelectorAll('.dc-gs-quality [role=radio]')].map(b=>b.getAttribute('aria-checked')).join()==='false,false,true','segment highlight');click('gs-degree:1');check(m.userData.getShDegree()===1&&m.material.defines.DIRECTOR_SH===1,'标准 = degree 1');key('z',true);check(env().gaussianSplatShDegree===2&&m.userData.getShDegree()===2,'quality is one undo step');key('z',true);check(env().gaussianSplatShDegree===0&&m.material.defines.DIRECTOR_SH===undefined,'back to 流畅');out.quality='0→2→1 hot, same mesh '+m.uuid.slice(0,8);}
 key('z',true);check(env().gaussianSplat==='uploads/test/terrain.splat'&&env().gaussianSplatShDegree===2&&env().gaussianSplatRotation[1]===30&&env().gaussianGroundSnap===false,'import is one undo step: '+JSON.stringify(env()));for(let i=0;i<3;i++)key('z',true);check(JSON.stringify(env())===envBefore,'pre-import edits undone');await settle('terrain again');
 // 17. 存盘过服务端校验；重开只补缺的开关、不动 Y
 await dc.save();check(saved&&saved.environment.gaussianGroundSnap===true&&saved.environment.gaussianSplat==='uploads/test/terrain.splat'&&saved.objects.filter(o=>o.kind==='character').every(o=>typeof o.groundSnap==='boolean'),'fields survive server validation');
 const {openDirector}=await import('/director/editor.js'),reopen=async s=>{dc.destroy();window.dc=await openDirector({...host,scene:s});await until(()=>root().dataset.modelsLoading==='false','reopened');};
 let variant=structuredClone(saved);delete variant.objects.find(o=>o.id==='walker').groundSnap;await reopen(variant);check(obj('walker').groundSnap===true&&JSON.stringify(obj('walker').position)===JSON.stringify(saved.objects.find(o=>o.id==='walker').position),'reopen fills on, keeps Y');
 variant=structuredClone(saved);variant.environment.gaussianGroundSnap=false;delete variant.objects.find(o=>o.id==='walker').groundSnap;await reopen(variant);check(obj('walker').groundSnap===false&&JSON.stringify(obj('walker').position)===JSON.stringify(saved.objects.find(o=>o.id==='walker').position),'reopen with switch off fills off');
 // 18. 老场景兜底：环境里没高斯、对象里两个高斯道具 → 第一个搬进环境（变换原样、不加 180、阶数 0），两个都删、引用清掉，状态行一句
 {const old=structuredClone(saved);for(const k of Object.keys(old.environment))if(k.startsWith('gaussianSplat'))delete old.environment[k];
  old.objects.push({id:'legacy-a',kind:'prop',name:'terrain.splat',asset:'uploads/test/terrain.splat',position:[0,.25,0],rotation:[0,90,0],scale:[1,1,1],uniformScale:2,splatQuality:'low',keys:[{id:'k1',time:0,position:[0,.25,0],rotation:[0,90,0]}],track:true,joints:{},visible:true,locked:false,color:'#b5b5b5'},{id:'legacy-b',kind:'prop',name:'other.splat',asset:'uploads/test/other.splat',position:[5,0,0],rotation:[0,0,0],scale:[1,1,1],keys:[],joints:{},visible:true,locked:false,track:false,color:'#b5b5b5'});
  old.objects.find(o=>o.id==='cam').lookAtTarget='legacy-b';old.objects.find(o=>o.id==='cam').aimMode='object';
  await reopen(old);const e=env();check(e.gaussianSplat==='uploads/test/terrain.splat'&&e.gaussianSplatName==='terrain.splat'&&e.gaussianSplatFormat==='splat'&&JSON.stringify([e.gaussianSplatPosition,e.gaussianSplatRotation,e.gaussianSplatScale])==='[[0,0.25,0],[0,90,0],[2,2,2]]'&&e.gaussianSplatShDegree===0,'first splat prop becomes the environment as placed: '+JSON.stringify(e));
  check(!dc.getScene().objects.some(o=>/\.(splat|ply|spz|ksplat)$/.test(o.asset||''))&&dc.getScene().objects.length===5&&!obj('cam').lookAtTarget&&obj('cam').aimMode==='point','splat props and references removed');check(document.querySelector('.dc-status').textContent==='只保留了第一个高斯场景','status note: '+document.querySelector('.dc-status').textContent);
  await settle('migrated');check(splatMeshes().length===1&&near(space().position.y,.25,1e-9),'migrated splat shown');await dc.save();check(saved.environment.gaussianSplat==='uploads/test/terrain.splat'&&!saved.objects.some(o=>o.splatQuality!==undefined||/\.splat$/.test(o.asset||'')),'migrated scene saves in the new shape');}
 // 留给截图：原场景、碰撞面开着、3D场景面板
 const show=structuredClone(saved);Object.assign(show.environment,{gaussianSplatPosition:[0,0,0],gaussianSplatRotation:[0,0,0],gaussianSplatScale:[1,1,1]});const place=(id,p)=>{show.objects.find(o=>o.id===id).position=p;};place('walker',[-2,r3(H(-2,3)),3]);place('hover',[3,r3(H(3,-3)+.5),-3]);place('box',[2.5,r3(H(2.5,1.5)+.5),1.5]);await reopen(show);await settle('final');await selectOnly('walker');deselect();click('env-ground-debug');check(debugMesh(),'debug on for screenshots');
 check(!errors.length,errors.join(';'));window.result=JSON.stringify({ok:true,...out});return window.result;
}catch(error){window.result=JSON.stringify({error:error.message});return window.result;}})()`
new Function(check)
const openFlyout = String.raw`(()=>{document.querySelector('[data-action="tab:character"]').click();document.querySelector('[data-action="shape-menu"]').click();return [...document.querySelectorAll('.dc-shape-menu [role=menuitem]')].map(b=>b.textContent).join('|');})()`
const pickWalker = String.raw`(()=>{document.querySelector('[data-action="tab:scene"]').click();document.querySelector('.dc-row[data-select="walker"]').click();return document.querySelector('[data-action=char-ground-snap]')?.getAttribute('aria-checked');})()`
const args = [shoot, 'http://127.0.0.1:' + port, join(outDir, '03-character-row.png'), '--w', '1600', '--h', '1000', '--wait', '3000', '--webgl', '--eval-timeout', '900000',
  '--step', 'eval ' + check, '--step', 'wait 400', '--step', 'shot ' + join(outDir, '01-scene-panel-splat.png'),
  '--step', 'eval ' + openFlyout, '--step', 'wait 400', '--step', 'shot ' + join(outDir, '02-geometry-flyout.png'),
  '--step', 'eval ' + pickWalker, '--step', 'wait 1500', '--eval', 'window.result']
let output = ''; const child = spawn('node', args, { env: { ...process.env, SHOOT_PORT: process.env.SHOOT_PORT || String(10000 + Math.floor(Math.random() * 20000)) }, stdio: ['ignore', 'pipe', 'pipe'] })
child.stdout.on('data', c => output += c); child.stderr.on('data', c => output += c)
try {
  const exit = await new Promise(r => child.on('exit', r)); assert.equal(exit, 0, output)
  const line = output.split('\n').find(l => l.startsWith('eval →')) ?? ''
  assert.ok(line.includes('"ok":true'), output)
  assert.ok(saved); validateDirectorScene(saved)
  console.log(line.replace('eval → ', 'PASS: 浏览器 '))
  console.log('截图：' + outDir + '  临时目录：' + dir)
} finally { server.close() }
