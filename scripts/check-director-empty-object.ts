/**
 * 导演台「空对象」和「本地上传」的回归：
 * 「添加空对象」和「添加角色 → 本地上传 = 上传角色」「几何模型 → 上传文件 = 模型道具」。
 * 先在 Node 里测服务端校验 / directorCommands / 机位求值，再起临时 DATA_DIR + 独立小服务器，用真导演台（/director/editor.js）在无头浏览器里逐条验：
 * 新建（名字 / 位置 / 选中 / 切移动 / 一步撤销）、视口点不中只能从大纲选、R / F 回到移动、拖手柄三位小数一步撤销、面板只有名称 + 位置（没菱形）、
 * 不能复制、机位跟随 + 注视空对象（第一人称偏移 0）、删除连带（跟随停在原地、注视改手动且留旧注视点、一步撤销）、
 * 时间轴不出行且「新建轨道」灰、打组（分组中心算它）、存盘过校验；本地上传 Fox（角色B、原尺寸、底面落地、Y -90°、没颜色行、
 * 姿势滑块转认出来的骨骼、没认出来的不动、预设、忙态、失败不加东西）、几何模型上传（名字去扩展名、最长边 1.5、落地、没颜色行）。
 * 最后拍三张图到 OUT_DIR（默认 /tmp/director-empty-object/）。
 *
 *   SHOOT_PORT=9851 node scripts/check-director-empty-object.ts
 */
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createServer } from 'node:http'
import { spawn } from 'node:child_process'
import { pmxFixture } from './director-pmx-fixture.ts'
const dir = mkdtempSync(join(tmpdir(), 'popx-director-empty-'))
process.env.DATA_DIR = dir
const { films, nodes } = await import('../src/db/index.ts')
const { applyOps } = await import('../src/domain/graph.ts')
const { validateDirectorScene } = await import('../src/domain/director.ts')
const { applyDirectorCommands } = await import('../src/domain/director-commands.ts')
// @ts-expect-error Browser-side module intentionally has no generated declaration.
const { resolveDirectorCamera } = await import('../src/web/director-camera.js')
const { DIRECTOR_ASSETS, directorBinary } = await import('../src/web/director-assets.ts')
const outDir = resolve(process.env.OUT_DIR || '/tmp/director-empty-object')
mkdirSync(outDir, { recursive: true })
const fox = readFileSync(new URL('./fixtures/fox.glb', import.meta.url))

// ---------- 服务端校验、directorCommands、机位求值 ----------
const base = {
  version: 1, revision: 3, duration: 10, ratio: 'auto', environment: { sky: '#060608', ground: true, grid: true, panorama: null }, shots: [],
  objects: [
    { id: 'cam', kind: 'camera', name: '机位1', position: [0, 2.2, 10], rotation: [0, 0, 0], scale: [1, 1, 1], target: [0, 1.2, 0], fov: 50, keys: [], follow: 'eo', followViewMode: 'firstPerson', followOffset: [0, 0, 0], aimMode: 'object', lookAtTarget: 'eo' },
    { id: 'grp', kind: 'group', name: '分组', position: [0, .6, 0], rotation: [0, 0, 0], scale: [1, 1, 1], keys: [] },
    { id: 'eo', kind: 'empty', name: '空对象1', position: [0, .6, 0], parent: 'grp' },
    { id: 'fox', kind: 'character', name: '角色B', position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], asset: 'uploads/test/fox.glb', pose: '站立', keys: [] },
    { id: 'box', kind: 'prop', name: 'probe-fox', position: [2, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], asset: 'uploads/test/fox.glb', assetFit: 1.5, keys: [] },
  ],
}
validateDirectorScene(base)
const patched = (id: string, patch: Record<string, unknown>) => ({ ...base, objects: base.objects.map(o => o.id === id ? { ...o, ...patch } : o) })
for (const [patch, why] of [[{ keys: [] }, 'keys'], [{ keys: [{ id: 'k', time: 0, position: [0, 0, 0], rotation: [0, 0, 0] }] }, 'keys'], [{ asset: 'uploads/test/fox.glb' }, 'asset'], [{ rotation: [0, 0, 0] }, 'rotation'], [{ track: true }, 'track'], [{ color: '#ffffff' }, 'color'], [{ visible: false }, 'visible'], [{ locked: true }, 'locked'], [{ joints: {} }, 'joints']] as const)
  assert.throws(() => validateDirectorScene(patched('eo', patch)), new RegExp('空对象只有 name / position / parent，不能有 ' + why), why)
assert.throws(() => validateDirectorScene(patched('eo', { position: [0, NaN, 0] })), /空对象位置无效/)
assert.throws(() => validateDirectorScene(patched('fox', { assetFit: 1.5 })), /assetFit/)
assert.throws(() => validateDirectorScene(patched('cam', { asset: 'uploads/test/fox.glb' })), /已上传的 GLB/)
assert.throws(() => validateDirectorScene(patched('box', { assetFit: 0 })), /assetFit/)
assert.throws(() => validateDirectorScene({ ...base, objects: [...base.objects, { id: 'eo2', kind: 'empty', name: 'x', position: [0, 0, 0], parent: 'eo' }] }), /分组引用无效/)
const commanded = applyDirectorCommands(base, { baseRevision: 3, commands: [{ type: 'modifyObject', target: 'eo', changes: { name: '锚点', position: [1, 2, 3] } }, { type: 'addObject', object: { id: 'eo3', kind: 'empty', name: '空对象2', position: [0, 0, 0] } }] })
assert.deepEqual(commanded.objects.find((o: any) => o.id === 'eo'), { id: 'eo', kind: 'empty', name: '锚点', position: [1, 2, 3], parent: 'grp' })
assert.throws(() => applyDirectorCommands(base, { baseRevision: 3, commands: [{ type: 'modifyObject', target: 'eo', changes: { rotation: [0, 90, 0] } }] }), /修改字段无效/)
assert.throws(() => applyDirectorCommands(base, { baseRevision: 3, commands: [{ type: 'addKeyframe', target: 'eo', keyframe: { id: 'k', time: 0, position: [0, 0, 0], rotation: [0, 0, 0] } }] }), /空对象不能有关键帧/)
assert.throws(() => applyDirectorCommands(base, { baseRevision: 3, commands: [{ type: 'removeObject', target: 'eo' }] }), /引用无效/)
// 第一人称跟随空对象：机位就在它身上、朝向照常看注视坐标；注视空对象 = 它本身的位置（角色 +1.2）
const at = { eo: { kind: 'empty', position: [1, 2, 3], quaternion: [0, .7071, 0, .7071] }, a: { kind: 'character', position: [5, 0, 0], quaternion: [0, 0, 0, 1] } } as any
const first = resolveDirectorCamera({ fov: 50, target: [9, 9, 9], follow: 'eo', followViewMode: 'firstPerson', followOffset: [0, 0, 0] }, { position: [0, 0, 0], quaternion: [0, 0, 0, 1] }, (id: string) => at[id])
assert.deepEqual([first.position, first.target], [[1, 2, 3], [9, 9, 9]])
const look = resolveDirectorCamera({ fov: 50, target: [9, 9, 9], aimMode: 'object', lookAtTarget: 'eo' }, { position: [0, 0, 0], quaternion: [0, 0, 0, 1] }, (id: string) => at[id])
assert.deepEqual(look.target, [1, 2, 3])
console.log('PASS: 服务端（空对象字段白名单 9 种拒、上传角色 / assetFit 校验、modifyObject 只收 name/position/parent、addKeyframe 拒、removeObject 留引用报错）、机位求值（第一人称偏移 0、注视点 = 空对象本身）')

// ---------- 浏览器 ----------
const scene = {
  version: 1, revision: 0, duration: 10, ratio: 'auto', environment: { sky: '#060608', ground: true, grid: true, panorama: null }, shots: [],
  objects: [
    { id: 'cam', kind: 'camera', name: '机位1', position: [0, 2.2, 10], rotation: [0, 0, 0], scale: [1, 1, 1], target: [0, 1.2, 0], fov: 50, keys: [], joints: {}, visible: true, locked: false, track: false, color: '#b5b5b5' },
    { id: 'actor', kind: 'character', name: '角色A', position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], color: '#4F8EF7', body: '标准男性', bodyRig: 'glb-v1', pose: '站立', keys: [], joints: {}, visible: true, locked: false, track: false },
    { id: 'cube', kind: 'prop', name: '立方体', shape: '立方体', propStyle: 'reference', position: [-3, .5, 0], rotation: [0, 0, 0], scale: [1, 1, 1], keys: [], joints: {}, visible: true, locked: false, track: false, color: '#b5b5b5' },
  ],
}
const film = films.create({ title: '空对象与上传角色验证' })
applyOps(film.id, [{ op: 'addNode', node: { id: 'director-empty', type: 'director' } }])
let saved: any = null
const uploaded = new Map<string, Buffer>()
const server = createServer(async (req, res) => {
  const name = (req.url || '').split('?')[0]!
  if (name.startsWith('/media/')) { const body = uploaded.get(decodeURIComponent(name.slice(7))); if (!body) { res.statusCode = 404; res.end('missing'); return } res.setHeader('Content-Type', 'application/octet-stream'); res.end(body); return }
  if (name === '/asset') { const chunks: Buffer[] = []; for await (const c of req) chunks.push(c as Buffer); const file = new URL(req.url!, 'http://x').searchParams.get('name')!.replace(/[^a-zA-Z0-9_.-]/g, '_'); const path = 'uploads/test/' + file; uploaded.set(path, Buffer.concat(chunks)); res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ path })); return }
  if (name === '/fox.glb') { res.setHeader('Content-Type', 'model/gltf-binary'); res.end(fox); return }
  if (name === '/mmd.pmx') { res.end(pmxFixture(true)); return }
  if (name.startsWith('/director/')) { const binary = directorBinary(name.slice(10)); if (binary) { res.setHeader('Content-Type', 'application/octet-stream'); res.end(binary); return } const body = DIRECTOR_ASSETS.get(name.slice(10)); if (body === undefined) { res.statusCode = 404; res.end('missing'); return } res.setHeader('Content-Type', name.endsWith('.css') ? 'text/css' : 'text/javascript'); res.end(body); return }
  if (name === '/save') { let raw = ''; for await (const c of req) raw += c; try { const s = JSON.parse(raw); validateDirectorScene(s); applyOps(film.id, [{ op: 'updateNode', id: 'director-empty', patch: { data: { directorScene: s } } }]); saved = nodes.get('director-empty')!.data.directorScene; res.end(JSON.stringify(saved)) } catch (e) { res.statusCode = 400; res.end(String(e)) } return }
  res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.end('<!doctype html><html><meta charset="utf-8"><body style="margin:0"><script type="module">' + String.raw`
 import {openDirector} from '/director/editor.js';
 import {TransformControls} from '/director/TransformControls.js';
 const attach=TransformControls.prototype.attach;TransformControls.prototype.attach=function(object){window.gizmo=this;return attach.call(this,object);};
 const getHelper=TransformControls.prototype.getHelper;TransformControls.prototype.getHelper=function(){window.gizmo=this;return getHelper.call(this);};
 window.errors=[];addEventListener('error',e=>errors.push(e.message));addEventListener('unhandledrejection',e=>errors.push(String(e.reason)));
 sessionStorage.setItem('director-guide','1');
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
 const check=(b,m)=>{if(!b)throw Error(m)},wait=ms=>new Promise(r=>setTimeout(r,ms)),near=(a,b,eps=1e-3)=>Math.abs(a-b)<=eps,nearV=(a,b,eps=1e-3)=>a.length===b.length&&a.every((v,i)=>near(v,b[i],eps));
 const root=()=>document.querySelector('#director'),objs=()=>dc.getScene().objects,obj=id=>objs().find(o=>o.id===id),out={};
 const until=async(test,message,ms=30000)=>{const end=Date.now()+ms;while(!test()){if(Date.now()>end)throw Error(message+'; status='+document.querySelector('.dc-status')?.textContent);await wait(30);}};
 const click=a=>{const b=document.querySelector('[data-action="'+a+'"]');check(b,'button '+a);check(!b.disabled,'button enabled '+a);b.click();};
 const key=(k,mods={})=>root().dispatchEvent(new KeyboardEvent('keydown',{key:k,bubbles:true,...mods}));
 const undo=()=>key('z',{ctrlKey:true}),head=()=>document.querySelector('.dc-prophead').textContent,toast=()=>document.querySelector('.dc-toast span')?.textContent||'';
 const T=await import('/director/three.module.js');
 const sceneRoot=()=>{let n=gizmo.getHelper();while(n.parent)n=n.parent;return n;},modelOf=id=>{let m=null;sceneRoot().traverse(n=>{if(!m&&n.userData.objectId===id&&(n.userData.emptyObject||n.userData.asset||n.userData.characterKey!==undefined||n.parent?.userData.objectId!==id))m=n;});return m;};
 const row=id=>document.querySelector('.dc-row[data-select="'+id+'"]'),pickRow=(id,shift=false)=>{click('tab:scene');const r=row(id);check(r,'row '+id);r.dispatchEvent(new MouseEvent('click',{bubbles:true,shiftKey:shift}));};
 const labels=()=>[...document.querySelectorAll('.dc-props label.dc-field')].map(l=>l.childNodes[0].textContent.trim()).join('|');
 const setField=(sel,value)=>{const el=document.querySelector(sel);check(el,'field '+sel);el.value=value;el.dispatchEvent(new Event('change',{bubbles:true}));};
 const canvas=()=>[...document.querySelectorAll('#director .dc-view canvas')].sort((a,b)=>b.clientWidth*b.clientHeight-a.clientWidth*a.clientHeight)[0];
 const clickAt=world=>{const c=canvas(),rect=c.getBoundingClientRect(),p=new T.Vector3(...world).project(gizmo.camera),cx=rect.left+(p.x+1)/2*rect.width,cy=rect.top+(1-p.y)/2*rect.height;c.setPointerCapture=()=>{};c.releasePointerCapture=()=>{};for(const type of ['pointerdown','pointerup'])c.dispatchEvent(new PointerEvent(type,{bubbles:true,cancelable:true,pointerId:9,button:0,buttons:type==='pointerdown'?1:0,clientX:cx,clientY:cy}));};
 const pickFiles=(action,files)=>{let job;const original=HTMLInputElement.prototype.click;HTMLInputElement.prototype.click=function(){const t=new DataTransfer();for(const f of files)t.items.add(f);this.files=t.files;window.lastAccept=this.accept;job=this.onchange();};try{click('tab:character');if(action==='import-file'&&!document.querySelector('.dc-shape-menu'))click('shape-menu');click(action);}finally{HTMLInputElement.prototype.click=original;}return job;};
 const drag=(axis,delta)=>{const g=window.gizmo,m=g.object;check(m,'gizmo attached');g.axis=axis;g.getHelper().updateMatrixWorld(true);const start=m.getWorldPosition(new T.Vector3()).add(new T.Vector3(.2,0,0)),ndc=v=>{const p=v.clone().project(g.camera);return {x:p.x,y:p.y};};g.pointerDown({...ndc(start),button:0});check(g.dragging,'drag started');for(let i=1;i<=5;i++)g.pointerMove({...ndc(start.clone().add(new T.Vector3(...delta).multiplyScalar(i/5))),button:-1});g.pointerUp({button:0});};
 await until(()=>root().dataset.modelsLoading==='false','models ready');
 // 1. 新建：几何模型浮层最后一项「添加空对象」；空对象1 在 (0,1.2,0)、选中它、切成移动、左栏还停在添加角色；只有四个字段；一步撤销
 pickRow('actor');key('r');check(gizmo.mode==='rotate','character can rotate first');
 click('tab:character');click('shape-menu');{const items=[...document.querySelectorAll('.dc-shape-menu [role=menuitem]')].map(b=>b.textContent).join('|');check(items==='上传文件|立方体|球体|圆柱体|圆环|圆锥|四棱锥|添加空对象','flyout items: '+items);out.flyout=items;}
 const before=objs().length;click('add-empty');let e1=objs().at(-1);
 check(e1.kind==='empty'&&e1.name==='空对象1'&&JSON.stringify(e1.position)==='[0,1.2,0]'&&Object.keys(e1).sort().join()==='id,kind,name,position','new empty: '+JSON.stringify(e1));
 check(head()==='空对象'&&gizmo.object?.userData.objectId===e1.id&&gizmo.mode==='translate','selected with a translate gizmo: '+head()+' '+gizmo.mode);
 check(document.querySelector('[data-action=tool-menu]').getAttribute('title')==='移动 V','tool switched to move');check(document.querySelector('.dc-list .dc-title').textContent==='添加角色'&&!document.querySelector('.dc-shape-menu'),'left list stays on 添加角色, flyout closed');
 undo();check(objs().length===before,'one undo removes it');click('tab:character');click('shape-menu');click('add-empty');e1=objs().at(-1);check(e1.name==='空对象1','re-added as 空对象1');
 click('tab:character');click('shape-menu');click('add-empty');let e2=objs().at(-1);check(e2.name==='空对象2'&&JSON.stringify(e2.position)==='[0,1.2,0]','second is 空对象2');
 // 2. 大纲：target 图标（圆 + 刻度 + 中心点）、没有显隐 / 锁定钮；视口里点不中（挪开之后点它那一点 = 点空白）
 click('tab:scene');{const r=row(e1.id),svg=r.querySelector('svg');check(svg&&svg.querySelectorAll('circle').length===2&&svg.querySelector('path'),'target icon');check(!r.querySelector('.dc-row-actions')&&row('actor').querySelector('.dc-row-actions'),'no eye / lock on the empty row');}
 pickRow(e2.id);setField('[data-vector=position][data-axis="0"]','3');check(JSON.stringify(obj(e2.id).position)==='[3,1.2,0]','X typed 3');pickRow('cube');check(head()==='几何模型','cube selected');
 clickAt([3,1.2,0]);check(!document.querySelector('.dc-row.selected')&&head()==='3D场景','clicking where the empty is = clicking empty space');
 {let hidden=true,drawn=0;sceneRoot().traverse(n=>{if(n.userData.objectId===e2.id){hidden&&=!n.visible;drawn+=n.isMesh||n.isSprite||n.isLine?1:0;}});check(hidden&&drawn===0,'empty draws nothing');}
 pickRow(e2.id);check(head()==='空对象'&&gizmo.object?.userData.objectId===e2.id,'selectable from the outliner');
 // 3. 只能移动：R / F / 工具菜单都回到移动；拖手柄写三位小数、一步撤销
 key('r');check(gizmo.mode==='translate'&&document.querySelector('[data-action=tool-menu]').getAttribute('title')==='移动 V','R forced back to translate');key('f');check(gizmo.mode==='translate','F forced back to translate');click('tool-menu');click('mode:rotate');check(gizmo.mode==='translate','tool menu forced back to translate');
 drag('X',[.123456,0,0]);{const p=obj(e2.id).position;check(near(p[0],3.123,.0015)&&p.every(v=>Math.round(v*1000)/1000===v),'drag writes 3 decimals: '+p);out.dragged=p;}undo();check(JSON.stringify(obj(e2.id).position)==='[3,1.2,0]','one undo per drag');
 // 4. 右栏：标题「空对象」、没有页签、只有 名称 + 位置，时间轴开着也没有关键帧菱形；名称清空还原
 click('timeline');pickRow(e1.id);check(labels()==='名称|位置'&&!document.querySelector('.dc-props .dc-tabs')&&!document.querySelector('.dc-props .dc-vec-key')&&!document.querySelector('.dc-props [data-action]'),'panel: '+labels());
 check(document.querySelector('.dc-props [data-vector=position]').step==='0.1','position step .1');setField('.dc-props [data-field=name]','');check(obj(e1.id).name==='空对象1'&&document.querySelector('.dc-props [data-field=name]').value==='空对象1','empty name restores');
 // 5. 时间轴：没有空对象那一行；选中它时「新建轨道」灰着带提示；「添加关键帧」也灰
 check(!document.querySelector('.dc-tracks [data-select="'+e1.id+'"]')&&document.querySelector('.dc-tracks [data-select=actor]'),'no timeline row for empties');
 {const b=document.querySelector('[data-action=track-toggle]');check(b.disabled&&b.textContent==='＋ 新建轨道'&&b.title==='先选角色、道具或分组','new-track greyed: '+b.textContent+' '+b.title);check(document.querySelector('.dc-timeline-options [data-action=keyframe]').disabled,'add keyframe greyed');}
 click('timeline');
 // 6. 不能复制：空对象 + 角色一起选、点复制，只复制角色
 pickRow('actor');pickRow(e1.id,true);{const n=objs().length;click('duplicate');const added=objs().slice(n);check(added.length===1&&added[0].kind==='character','duplicate skips the empty: '+added.map(o=>o.name));undo();check(objs().length===n,'undo duplicate');}
 // 7. 机位：跟随 / 注视下拉（角色 → 空对象 → 分组，没有道具）；跟随空对象第一人称偏移 0、机位就在它身上；注视空对象看它本身
 pickRow('cam');{const follow=[...document.querySelectorAll('[data-field=follow] option')].map(o=>o.textContent).join('|'),aim=[...document.querySelectorAll('[data-camera-aim] option')].map(o=>o.textContent).join('|');check(follow==='不跟随|角色A|空对象1|空对象2','follow options: '+follow);check(aim==='手动坐标|手动旋转|角色A|空对象1|空对象2','aim options: '+aim);out.followOptions=follow;out.aimOptions=aim;}
 setField('[data-field=follow]',e1.id);{const c=obj('cam');check(c.follow===e1.id&&nearV(c.followOffset,[0,1,10]),'third-person offset = camera − empty: '+c.followOffset);}
 setField('[data-field=followViewMode]','firstPerson');check(JSON.stringify(obj('cam').followOffset)==='[0,0,0]','first-person offset [0,0,0]');
 {const m=modelOf('cam');check(nearV(m.getWorldPosition(new T.Vector3()).toArray(),[0,1.2,0]),'camera sits on the empty: '+m.getWorldPosition(new T.Vector3()).toArray());}
 setField('[data-camera-aim]','object:'+e2.id);check(obj('cam').aimMode==='object'&&obj('cam').lookAtTarget===e2.id,'look at the empty');
 {const m=modelOf('cam'),p=m.getWorldPosition(new T.Vector3()),fwd=new T.Vector3(0,0,1).applyQuaternion(m.getWorldQuaternion(new T.Quaternion())),want=new T.Vector3(3,1.2,0).sub(p).normalize();check(fwd.angleTo(want)<1e-3,'camera looks at the empty itself: '+fwd.angleTo(want));}
 click('timeline');click('expand-track:cam');{const refs=[...document.querySelectorAll('.dc-channel-ref')].map(e=>e.textContent).join('|');check(refs==='跟随：空对象1|注视：空对象2','timeline refs: '+refs);}click('timeline');
 // 8. 删除（Backspace）：跟随它的机位停在原地、去掉跟随；注视它的机位改手动坐标、注视坐标留原来存的那一个；一步撤销全回来
 setField('[data-field=followViewMode]','thirdPerson');setField('[data-vector=followOffset][data-axis="2"]','6');click('tab:camera');click('camera:0');const cam2=objs().at(-1).id;setField('[data-camera-aim]','object:'+e1.id);const target2=[...obj(cam2).target];
 {const at=modelOf('cam').getWorldPosition(new T.Vector3()).toArray();out.followerBefore=at;pickRow(e1.id);key('Backspace');check(!obj(e1.id),'Backspace deletes');const c=obj('cam');check(!c.follow&&!c.followOffset&&!c.followViewMode&&nearV(c.position,at),'follower stops in place: '+JSON.stringify(c));check(c.position.every(v=>Math.round(v*1000)/1000===v),'stopped position has 3 decimals');
  const d=obj(cam2);check(d.aimMode==='point'&&!d.lookAtTarget&&JSON.stringify(d.target)===JSON.stringify(target2),'looker goes manual and keeps its old point: '+JSON.stringify(d.target)+' vs '+JSON.stringify(target2));out.followerAfter=c.position;}
 undo();check(obj(e1.id)&&obj('cam').follow===e1.id&&obj(cam2).lookAtTarget===e1.id&&obj(cam2).aimMode==='object','one undo restores the empty and both references');
 // 9. 打组：空对象 + 角色 ⌘G → 分组在两者位置的平均处，成员世界位置不变；分组能建轨道
 pickRow('cam');setField('[data-field=follow]','');check(!obj('cam').follow,'unfollow');pickRow(e1.id);pickRow('actor',true);key('g',{ctrlKey:true});{const g=objs().at(-1);check(g.kind==='group'&&obj(e1.id).parent===g.id&&obj('actor').parent===g.id,'grouped');check(nearV(g.position,[0,.6,0]),'group centre includes the empty: '+g.position);check(nearV(obj(e1.id).position,[0,.6,0])&&nearV(modelOf(e1.id).getWorldPosition(new T.Vector3()).toArray(),[0,1.2,0]),'empty keeps its world position');out.groupCentre=g.position;
  click('timeline');check(!document.querySelector('[data-action=track-toggle]').disabled,'group can add a track');click('timeline');}
 await dc.save();check(saved&&saved.objects.filter(o=>o.kind==='empty').every(o=>Object.keys(o).every(k=>['id','kind','name','position','parent'].includes(k))),'saved empties pass the server');undo();check(!obj(e1.id).parent,'ungrouped by undo');
 // 10. 本地上传 → 上传角色：忙态（左栏那颗变「上传中…」、胶囊「角色上传中…」、不弹窗）、角色B、没有体型、原尺寸、XZ 居中底面落地、Y -90°
 const foxFile=new File([await (await fetch('/fox.glb')).arrayBuffer()],'probe-fox.glb',{type:'model/gltf-binary'});
 uploadDelay=500;let job=pickFiles('import-glb',[foxFile]);await wait(150);
 {const b=document.querySelector('.dc-list [data-action=import-glb]'),pill=document.querySelector('.dc-upload-pill');check(b.disabled&&b.textContent==='上传中…','left button busy: '+b.textContent);check(pill?.textContent==='角色上传中…','pill: '+pill?.textContent);check(!document.querySelector('#director .dc-modal'),'no dialog');check(!lastAccept.includes('.ply'),'本地上传 takes models only: '+lastAccept);}
 await job;uploadDelay=0;check(!document.querySelector('.dc-upload-pill')&&document.querySelector('.dc-list [data-action=import-glb]').textContent==='本地上传','busy cleared');check(!toast(),'no success toast');
 const foxChar=objs().at(-1);check(foxChar.kind==='character'&&foxChar.name==='角色B'&&foxChar.asset==='uploads/test/probe-fox.glb'&&!foxChar.body&&!foxChar.bodyRig&&JSON.stringify(foxChar.scale)==='[1,1,1]'&&JSON.stringify(foxChar.position)==='[0,0,0]','uploaded character: '+JSON.stringify(foxChar).slice(0,300));
 await until(()=>root().dataset.modelsLoading==='false','fox ready');
 {const holder=modelOf(foxChar.id),rig=holder.children.find(n=>n.userData.uploadedCharacter),visual=rig.children.find(n=>n.name==='upload-visual'),model=visual.children[0];check(near(visual.rotation.y,-Math.PI/2,1e-9),'Y -90°');
  const {GLTFLoader}=await import('/director/GLTFLoader.js'),raw=(await new GLTFLoader().parseAsync(await (await fetch('/fox.glb')).arrayBuffer(),'')).scene;raw.updateMatrixWorld(true);const box=new T.Box3().setFromObject(raw),c=box.getCenter(new T.Vector3());
  check(nearV(model.position.toArray(),[-c.x,-box.min.y,-c.z],1e-4)&&nearV(model.scale.toArray(),raw.scale.toArray(),1e-9),'native size, XZ centred, bottom on y=0: '+model.position.toArray()+' vs box '+box.min.toArray()+'..'+box.max.toArray());out.foxNativeBox=box.getSize(new T.Vector3()).toArray().map(v=>Math.round(v*100)/100);
  out.matchedBones=holder.userData.matchedBones;check(holder.userData.matchedBones.head==='b_Head_05'&&holder.userData.matchedBones.body==='b_Hip_01'&&holder.userData.matchedBones.leftKnee==='b_LeftLeg01_015'&&!holder.userData.matchedBones.leftLeg,'bone-name table: '+JSON.stringify(holder.userData.matchedBones));}
 check(labels()==='名称|位置|旋转|缩放|统一缩放','uploaded character rows: '+labels());
 // 11. 姿势页：同一套预设 + 11 组滑块；拖「头部 · 点头」那根头骨转了；拖没认出来的「左髋 前抬」哪根骨都不动；点预设写 pose
 click('proptab:姿势');await until(()=>document.querySelectorAll('.dc-props [data-pose-joint][type=range]').length===25,'semantic sliders',10000);
 {const presets=[...document.querySelectorAll('.dc-presets button')].map(b=>b.textContent);check(presets.length===20&&presets[0]==='站立'&&presets.at(-1)==='看手机','presets: '+presets.length);const buttons=[...document.querySelectorAll('.dc-props .dc-choice')].map(b=>b.textContent).join('|');check(buttons==='关节三轴调节|骨骼映射|摄像头动作捕捉','extras kept: '+buttons);out.poseExtras=buttons;}
 const bones=()=>{const m={};modelOf(foxChar.id).traverse(n=>{if(n.isBone)m[n.name]=n.quaternion.toArray().map(v=>Math.round(v*1e6)/1e6).join();});return m;};
 const slide=(joint,field,value)=>{const el=document.querySelector('.dc-props [data-pose-joint='+joint+'][data-pose-field='+field+'][type=range]');el.value=String(value);el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));};
 {let b0=bones();slide('head','nod',40);let b1=bones();const moved=Object.keys(b0).filter(k=>b0[k]!==b1[k]);check(moved.join()==='b_Head_05','head slider turns only the head bone: '+moved.join());check(obj(foxChar.id).poseControls.head.nod===40,'stored');out.headMoved=moved;
  b0=bones();slide('leftLeg','raise',50);b1=bones();check(Object.keys(b0).every(k=>b0[k]===b1[k])&&obj(foxChar.id).poseControls.l_leg.raise===50,'unmatched joint moves nothing');
  b0=bones();click('pose:行走');b1=bones();check(obj(foxChar.id).pose==='行走'&&Object.keys(b0).some(k=>b0[k]!==b1[k]),'preset 行走 poses the fox');}
 // 12. 失败不加东西：上传失败 / 加载失败吐司一句；本地上传选了不是模型的文件什么都不做
 {const n=objs().length;uploadFail=true;await pickFiles('import-glb',[foxFile]);uploadFail=false;check(toast()==='角色上传失败，未加入场景，请重试'&&objs().length===n,'upload failure: '+toast());
  document.querySelector('.dc-toast')?.remove();await pickFiles('import-glb',[new File([new Uint8Array(64)],'broken.glb')]);check(toast().startsWith('角色加载失败，未加入场景')&&objs().length===n,'load failure: '+toast());
  document.querySelector('.dc-toast')?.remove();await pickFiles('import-glb',[new File(['hello'],'notes.txt')]);check(!toast()&&objs().length===n,'non-model ignored silently');}
 // 12b. PMX（我们多的格式）也能当上传角色：照旧整体乘 0.1，姿势页有表情滑块和物理开关
 {await pickFiles('import-glb',[new File([await (await fetch('/mmd.pmx')).arrayBuffer()],'mmd.pmx')]);const c=objs().at(-1);check(c.kind==='character'&&c.name==='角色C'&&c.asset==='uploads/test/mmd.pmx'&&JSON.stringify(c.scale)==='[0.1,0.1,0.1]','PMX character: '+JSON.stringify(c).slice(0,200));await until(()=>root().dataset.modelsLoading==='false','pmx ready');click('proptab:姿势');await until(()=>document.querySelector('.dc-props [data-morph=smile]'),'pmx morph slider',10000);check(document.querySelector('.dc-props [data-field=physics]')&&document.querySelectorAll('.dc-props [data-pose-joint][type=range]').length===25,'PMX extras + 11-joint sliders');out.pmxCharacter=c.name;}
 // 13. 几何模型 → 上传文件 = 模型道具：名字去扩展名、assetFit 1.5、底面落地、最长边 1.5 米、没颜色行；忙态胶囊「模型上传中…」；失败吐司
 uploadDelay=400;job=pickFiles('import-file',[foxFile]);await wait(120);{const pill=document.querySelector('.dc-upload-pill');check(pill?.textContent==='模型上传中…'&&document.querySelector('.dc-list [data-action=import-glb]').disabled,'model pill: '+pill?.textContent);}await job;uploadDelay=0;
 {const p=objs().at(-1);check(p.kind==='prop'&&p.name==='probe-fox'&&p.assetFit===1.5&&p.position[1]===0,'model prop: '+JSON.stringify(p).slice(0,240));await until(()=>root().dataset.modelsLoading==='false','prop ready');const box=new T.Box3().setFromObject(modelOf(p.id)),size=box.getSize(new T.Vector3());check(near(Math.max(size.x,size.y,size.z),1.5,2e-3)&&near(box.min.y,0,2e-3)&&near((box.min.x+box.max.x)/2,0,2e-3)&&near((box.min.z+box.max.z)/2,0,2e-3),'fitted to 1.5 m on the ground: '+size.toArray());out.propBox=size.toArray().map(v=>Math.round(v*1000)/1000);
  check(labels()==='名称|位置|旋转|缩放|统一缩放','model prop rows: '+labels());}
 uploadFail=true;await pickFiles('import-file',[foxFile]);uploadFail=false;check(toast()==='模型上传失败，未加入场景，请重试','model upload failure: '+toast());
 // 14. 存盘过服务端校验；重开：上传角色重新认骨骼，姿势还在
 await dc.save();check(saved.objects.some(o=>o.kind==='character'&&o.asset)&&saved.objects.some(o=>o.kind==='prop'&&o.assetFit===1.5),'saved');
 const {openDirector}=await import('/director/editor.js');dc.destroy();window.dc=await openDirector({...host,scene:saved});await until(()=>root().dataset.modelsLoading==='false','reopened');pickRow(foxChar.id);check(modelOf(foxChar.id).userData.matchedBones?.head==='b_Head_05'&&obj(foxChar.id).pose==='行走','reopened character');
 check(!errors.length,errors.join(';'));window.result=JSON.stringify({ok:true,...out});return window.result;
}catch(error){window.result=JSON.stringify({error:error.message});return window.result;}})()`
new Function(check)
// 截图：几何模型浮层、选中的空对象、上传角色的姿势页（Fox 原尺寸会把视口盖满，拍图前统一缩放调到最小 0.1 —— 只为看清，场景不存）
const openFlyout = String.raw`(()=>{document.querySelector('[data-action="tab:character"]').click();document.querySelector('[data-action="shape-menu"]').click();return [...document.querySelectorAll('.dc-shape-menu [role=menuitem]')].map(b=>b.textContent).join('|');})()`
const pickEmpty = String.raw`(()=>{document.querySelector('[data-action="tab:scene"]').click();const e=dc.getScene().objects.find(o=>o.kind==='empty');document.querySelector('.dc-row[data-select="'+e.id+'"]').click();return document.querySelector('.dc-prophead').textContent;})()`
const pickFox = String.raw`(()=>{const f=dc.getScene().objects.find(o=>o.kind==='character'&&o.asset);document.querySelector('[data-action="tab:scene"]').click();document.querySelector('.dc-row[data-select="'+f.id+'"]').click();const u=document.querySelector('[data-object-uniform][type=number]');u.value='0.1';u.dispatchEvent(new Event('change',{bubbles:true}));document.querySelector('[data-action="proptab:姿势"]').click();return document.querySelectorAll('[data-pose-joint][type=range]').length;})()`
const args = [shoot, 'http://127.0.0.1:' + port, join(outDir, '03-uploaded-character-pose.png'), '--w', '1600', '--h', '1000', '--wait', '3000', '--webgl', '--eval-timeout', '900000',
  '--step', 'eval ' + check, '--step', 'eval ' + openFlyout, '--step', 'wait 400', '--step', 'shot ' + join(outDir, '01-geometry-flyout.png'),
  '--step', 'eval ' + pickEmpty, '--step', 'wait 600', '--step', 'shot ' + join(outDir, '02-empty-selected.png'),
  '--step', 'eval ' + pickFox, '--step', 'wait 1500', '--eval', 'window.result']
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
