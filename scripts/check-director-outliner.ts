/**
 * 导演台大纲 / 分组的回归：
 * 大纲排序 / 分组行 / 折叠 / 搜索 / 双击改名 / 右键菜单、分组（「分组N」、剩不到 2 个成员解散、解组带关键帧、撤销）、
 * Ctrl+C / Ctrl+V / 创建副本、三格数字拖轴字母（Shift / Alt、一次一步撤销）、主机位删不掉、打开时解散只剩一个成员的分组。
 * 先在 Node 里测解散的矩阵（和 three 的 decompose 对）和 directorCommands 的 removeObject，再起临时 DATA_DIR + 独立小服务器，
 * 用真导演台（/director/editor.js）在无头浏览器里逐条验，最后拍两张图到 OUT_DIR（默认 /tmp/director-outliner/）。
 *
 *   SHOOT_PORT=9632 node scripts/check-director-outliner.ts
 */
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createServer } from 'node:http'
import { spawn } from 'node:child_process'
// @ts-expect-error three 没有类型声明（浏览器侧照常从 /director/three.module.js 拿）
const T: any = await import('three')
const dir = mkdtempSync(join(tmpdir(), 'popx-director-outliner-'))
process.env.DATA_DIR = dir
const { validateDirectorScene } = await import('../src/domain/director.ts')
const { applyDirectorCommands } = await import('../src/domain/director-commands.ts')
const { dissolveGroup, dissolveSmallGroups, nextGroupName, worldTransform } = await import('../src/web/director-groups.js')
const { DIRECTOR_ASSETS, directorBinary } = await import('../src/web/director-assets.ts')
const outDir = resolve(process.env.OUT_DIR || '/tmp/director-outliner')
mkdirSync(outDir, { recursive: true })

// ---------- 解散的矩阵：和 three 的 matrixWorld.decompose 对（含分组非等比缩放 + 成员转过的切变情形） ----------
let worst = 0
for (let n = 0; n < 300; n++) {
  const r = () => Math.random() * 360 - 180, p = () => Math.random() * 10 - 5, s = () => .3 + Math.random() * 2
  const g = { id: 'g', kind: 'group', position: [p(), p(), p()], rotation: [r(), r(), r()], scale: [s(), s(), s()], uniformScale: s() }
  const c = { id: 'c', kind: 'prop', parent: 'g', position: [p(), p(), p()], rotation: [r(), r(), r()], scale: [s(), s(), s()], uniformScale: s(), keys: [] as any[] }
  const G = new T.Object3D(); G.position.fromArray(g.position); G.rotation.set(...g.rotation.map(T.MathUtils.degToRad) as [number, number, number]); G.scale.fromArray(g.scale).multiplyScalar(g.uniformScale)
  const C = new T.Object3D(); C.position.fromArray(c.position); C.rotation.set(...c.rotation.map(T.MathUtils.degToRad) as [number, number, number]); C.scale.fromArray(c.scale).multiplyScalar(c.uniformScale); G.add(C); G.updateMatrixWorld(true)
  const pos = new T.Vector3(), q = new T.Quaternion(), sc = new T.Vector3(); C.matrixWorld.decompose(pos, q, sc)
  const want = new T.Quaternion().setFromEuler(new T.Euler().setFromQuaternion(q)), k = c.uniformScale
  const o = dissolveGroup([g, c], 'g')[0]
  const got = new T.Quaternion().setFromEuler(new T.Euler(...o.rotation.map(T.MathUtils.degToRad) as [number, number, number]))
  worst = Math.max(worst, pos.distanceTo(new T.Vector3(...o.position)), 1 - Math.abs(want.dot(got)), sc.distanceTo(new T.Vector3(...o.scale.map((v: number) => v * k))))
  assert.equal(o.parent, undefined)
}
assert.ok(worst < 1e-5, 'dissolve matrix vs three: ' + worst)
// 空对象只换位置；嵌套分组解散后成员挂到上一层；剩一个成员的外层也跟着解散
assert.deepEqual(dissolveGroup([{ id: 'g', kind: 'group', position: [1, 0, 0], rotation: [0, 90, 0], scale: [2, 2, 2] }, { id: 'e', kind: 'empty', name: 'x', position: [1, 0, 0], parent: 'g' }] as any[], 'g'), [{ id: 'e', kind: 'empty', name: 'x', position: [1, 0, -2] }])
{
  const objs = [
    { id: 'outer', kind: 'group', position: [0, 0, 1], rotation: [0, 0, 0], scale: [1, 1, 1] },
    { id: 'inner', kind: 'group', parent: 'outer', position: [1, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], keys: [{ time: 0, position: [1, 0, 0], rotation: [0, 0, 0] }] },
    { id: 'a', kind: 'prop', parent: 'inner', position: [0, 1, 0], rotation: [0, 0, 0], scale: [1, 1, 1], keys: [] },
  ]
  const r = dissolveSmallGroups(objs as any[])
  assert.deepEqual(r.dissolved, ['outer', 'inner'])
  assert.deepEqual(r.objects.map((o: any) => [o.id, o.parent, o.position]), [['a', undefined, [1, 1, 1]]])
}
assert.equal(nextGroupName([{ kind: 'group' }, { kind: 'prop' }, { kind: 'group' }] as any[]), '分组3')
assert.deepEqual(worldTransform([{ id: 'g', kind: 'group', position: [1, 0, 0], rotation: [0, 90, 0], scale: [1, 1, 1] }, { id: 'c', kind: 'prop', parent: 'g', position: [1, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], uniformScale: 2 }] as any[], { id: 'c', kind: 'prop', parent: 'g', position: [1, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], uniformScale: 2 }), { position: [1, 0, -1], rotation: [0, 90, 0], scale: [1, 1, 1] })

// ---------- directorCommands：removeObject 删成员 → 分组剩一个就解散；删分组连成员一起删；跟随被解散的分组照旧报引用无效 ----------
const env = { sky: '#060608', ground: true, grid: true, panorama: null }
const base = {
  version: 1, revision: 4, duration: 10, ratio: 'auto', environment: env, shots: [],
  objects: [
    { id: 'cam', kind: 'camera', name: '机位1', position: [0, 2.2, 10], rotation: [0, 0, 0], scale: [1, 1, 1], target: [0, 1.2, 0], fov: 50, keys: [] },
    { id: 'grp', kind: 'group', name: '分组1', position: [0, 0, -4], rotation: [0, 90, 0], scale: [2, 2, 2], keys: [{ id: 'gk', time: 0, position: [0, 0, -4], rotation: [0, 90, 0] }], track: true },
    { id: 'm1', kind: 'prop', name: '圆锥1', shape: '圆锥', parent: 'grp', position: [-1, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], keys: [] },
    { id: 'm2', kind: 'prop', name: '圆柱体1', shape: '圆柱体', parent: 'grp', position: [1, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], keys: [{ id: 'mk', time: 1, position: [1, 0, 1], rotation: [0, 0, 0] }], track: true },
  ],
}
validateDirectorScene(base)
const removed = applyDirectorCommands(base, { baseRevision: 4, commands: [{ type: 'removeObject', target: 'm1' }] })
assert.deepEqual(removed.objects.map((o: any) => o.id), ['cam', 'm2'])
assert.deepEqual([removed.objects[1].parent, removed.objects[1].position, removed.objects[1].rotation, removed.objects[1].scale, removed.objects[1].keys[0].position], [undefined, [0, 0, -6], [0, 90, 0], [2, 2, 2], [2, 0, -6]])
assert.deepEqual(applyDirectorCommands(base, { baseRevision: 4, commands: [{ type: 'removeObject', target: 'grp' }] }).objects.map((o: any) => o.id), ['cam'])
const following = { ...base, objects: base.objects.map(o => o.id === 'cam' ? { ...o, follow: 'grp', followOffset: [0, 2, 5], followViewMode: 'thirdPerson' } : o) }
assert.throws(() => applyDirectorCommands(following, { baseRevision: 4, commands: [{ type: 'removeObject', target: 'm1' }] }), /跟随引用无效/)
console.log('PASS: 解散矩阵（300 组随机变换和 three 的 decompose 差 ' + worst.toExponential(1) + '）、嵌套解散、「分组N」、directorCommands removeObject（剩一个成员解散 + 换算 [0,0,-6] / 关键帧 [2,0,-6]、删分组连成员、跟随被解散分组报引用无效）')

// ---------- 浏览器 ----------
const obj = (id: string, kind: string, name: string, extra: Record<string, unknown> = {}) => ({ id, kind, name, position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], keys: [], joints: {}, visible: true, locked: false, track: false, color: '#b5b5b5', ...extra })
const scene = {
  version: 1, revision: 0, duration: 10, ratio: 'auto', environment: env, shots: [],
  objects: [
    obj('actor', 'character', '角色A', { color: '#4F8EF7', body: '标准男性', bodyRig: 'glb-v1', pose: '站立' }),
    obj('cam', 'camera', '机位1', { position: [0, 2.2, 10], target: [0, 1.2, 0], fov: 50 }),
    obj('cube', 'prop', '立方体1', { shape: '立方体', propStyle: 'reference', position: [-3, .5, 0] }),
    { id: 'eo', kind: 'empty', name: '空对象1', position: [0, 1.2, 0] },
    obj('cam2', 'camera', '机位2', { position: [0, 1.5, 4], target: [0, 1.2, 0], fov: 50, aimMode: 'object', lookAtTarget: 'lonely' }),
    obj('actor2', 'character', '角色B', { color: '#F75353', body: '标准女性', bodyRig: 'glb-v1', pose: '站立', position: [2, 0, 0] }),
    obj('grp9', 'group', '分组9', { position: [0, 0, -4], rotation: [0, 90, 0], scale: [2, 2, 2], track: true, keys: [{ id: 'gk0', time: 0, position: [0, 0, -4], rotation: [0, 90, 0] }, { id: 'gk2', time: 2, position: [0, 3, -4], rotation: [0, 90, 0] }] }),
    obj('m1', 'prop', '圆锥1', { shape: '圆锥', propStyle: 'reference', parent: 'grp9', position: [-1, 0, 0] }),
    obj('m2', 'prop', '圆柱体1', { shape: '圆柱体', propStyle: 'reference', parent: 'grp9', position: [1, 0, 0], track: true, keys: [{ id: 'mk', time: 1, position: [1, 0, 1], rotation: [0, 0, 0] }] }),
    obj('lonely', 'group', '孤单的组', { position: [1, 0, 1], rotation: [0, 90, 0] }),
    obj('ball', 'prop', '球体1', { shape: '球体', propStyle: 'reference', parent: 'lonely', position: [1, 0, 0] }),
  ],
}
validateDirectorScene(scene)
let saved: any = null
const server = createServer(async (req, res) => {
  const name = (req.url || '').split('?')[0]!
  if (name.startsWith('/director/')) { const binary = directorBinary(name.slice(10)); if (binary) { res.setHeader('Content-Type', 'application/octet-stream'); res.end(binary); return } const body = DIRECTOR_ASSETS.get(name.slice(10)); if (body === undefined) { res.statusCode = 404; res.end('missing'); return } res.setHeader('Content-Type', name.endsWith('.css') ? 'text/css' : 'text/javascript'); res.end(body); return }
  if (name === '/save') { let raw = ''; for await (const c of req) raw += c; try { const s = JSON.parse(raw); validateDirectorScene(s); saved = s; res.end(raw) } catch (e) { res.statusCode = 400; res.end(String(e)) } return }
  res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.end('<!doctype html><html><meta charset="utf-8"><body style="margin:0"><script type="module">' + String.raw`
 import {openDirector} from '/director/editor.js';
 import {TransformControls} from '/director/TransformControls.js';
 const attach=TransformControls.prototype.attach;TransformControls.prototype.attach=function(object){window.gizmo=this;return attach.call(this,object);};
 const getHelper=TransformControls.prototype.getHelper;TransformControls.prototype.getHelper=function(){window.gizmo=this;return getHelper.call(this);};
 window.errors=[];addEventListener('error',e=>errors.push(e.message));addEventListener('unhandledrejection',e=>errors.push(String(e.reason)));
 sessionStorage.setItem('director-guide','1');
 window.host={references:[],media:p=>'/media/'+p,autosaveDelay:3600000,save:async s=>{const r=await fetch('/save',{method:'POST',body:JSON.stringify(s)});if(!r.ok)throw Error(await r.text());window.saved=await r.json();},upload:async()=>'uploads/test/none.png',capture:async()=>{}};
 window.dc=await openDirector({...host,scene:SCENE_JSON});window.ready=true;
 `.replace('SCENE_JSON', JSON.stringify(scene)) + '</script></body></html>')
})
await new Promise<void>(r => server.listen(0, '127.0.0.1', r)); const port = (server.address() as any).port
const shoot = join(dir, 'shoot.ts')
writeFileSync(shoot, readFileSync(new URL('./shoot.ts', import.meta.url), 'utf8').replace("'--disable-gpu',", "'--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',"))

const check = String.raw`(async()=>{try{
 const check=(b,m)=>{if(!b)throw Error(m)},wait=ms=>new Promise(r=>setTimeout(r,ms)),near=(a,b,eps=1e-3)=>Math.abs(a-b)<=eps,nearV=(a,b,eps=1e-3)=>a.length===b.length&&a.every((v,i)=>near(v,b[i],eps));
 const root=()=>document.querySelector('#director'),objs=()=>dc.getScene().objects,obj=id=>objs().find(o=>o.id===id),named=n=>objs().filter(o=>o.name===n),out={};
 const until=async(test,message,ms=30000)=>{const end=Date.now()+ms;while(!test()){if(Date.now()>end)throw Error(message+'; status='+document.querySelector('.dc-status')?.textContent);await wait(30);}};
 const click=a=>{const b=document.querySelector('[data-action="'+a+'"]');check(b,'button '+a);check(!b.disabled,'button enabled '+a);b.click();};
 const key=(k,mods={},target=root())=>target.dispatchEvent(new KeyboardEvent('keydown',{key:k,bubbles:true,...mods}));
 const undo=()=>key('z',{ctrlKey:true}),toast=()=>document.querySelector('.dc-toast span')?.textContent||'',status=()=>document.querySelector('.dc-status')?.textContent||'';
 const T=await import('/director/three.module.js');
 const row=id=>document.querySelector('.dc-outline .dc-row[data-select="'+id+'"]'),pickRow=(id,shift=false)=>{click('tab:scene');const r=row(id);check(r,'row '+id);r.dispatchEvent(new MouseEvent('click',{bubbles:true,shiftKey:shift}));};
 const rows=()=>[...document.querySelectorAll('.dc-outline .dc-row')].map(r=>'  '.repeat(Number(r.dataset.depth||0))+(r.matches('.dc-group-row')?'▸':'')+(r.querySelector('.dc-name')?.textContent||'')).join('|');
 const selectedIds=()=>[...document.querySelectorAll('.dc-outline .dc-row.selected')].map(r=>r.dataset.select).join(',');
 const rclick=id=>{click('tab:scene');const r=row(id);check(r,'row '+id);r.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:120,clientY:220,button:2}));};
 const menu=()=>[...document.querySelectorAll('.dc-outline-menu [role=menuitem]')].map(b=>b.textContent+(b.disabled?'[disabled]':'')).join('|');
 const pick=label=>{const b=[...document.querySelectorAll('.dc-outline-menu [role=menuitem]')].find(b=>b.textContent===label);check(b&&!b.disabled,'menu item '+label+' in '+menu());b.click();};
 const canvas=()=>[...document.querySelectorAll('#director .dc-view canvas')].sort((a,b)=>b.clientWidth*b.clientHeight-a.clientWidth*a.clientHeight)[0];
 const hoverAt=world=>{const c=canvas(),rect=c.getBoundingClientRect(),p=new T.Vector3(...world).project(gizmo.camera);c.dispatchEvent(new PointerEvent('pointermove',{bubbles:true,pointerId:5,clientX:rect.left+(p.x+1)/2*rect.width,clientY:rect.top+(1-p.y)/2*rect.height}));};
 const axis=(sel,i)=>{const input=document.querySelector(sel+'[data-axis="'+i+'"]');check(input,'vector '+sel);return input.parentElement.querySelector('[data-axis-drag]');};
 const scrub=(handle,dx,mods={})=>{handle.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,cancelable:true,pointerId:7,button:0,buttons:1,clientX:500,clientY:300}));for(let i=1;i<=5;i++)handle.dispatchEvent(new PointerEvent('pointermove',{bubbles:true,cancelable:true,pointerId:7,buttons:1,clientX:500+dx*i/5,clientY:300,...mods}));const during={cursor:document.body.style.cursor,select:document.body.style.userSelect,active:handle.classList.contains('active')};handle.dispatchEvent(new PointerEvent('pointerup',{bubbles:true,pointerId:7,button:0,clientX:500+dx,clientY:300,...mods}));return during;};
 await until(()=>root().dataset.modelsLoading==='false','models ready');click('tab:scene');
 // 1. 打开：只剩一个成员的分组直接解散（球体1 换算到世界坐标，注视它的机位改手动坐标）；排序 = 分组 → 道具 → 机位 → 空对象 → 角色
 check(!obj('lonely')&&!obj('ball').parent&&nearV(obj('ball').position,[1,0,0])&&nearV(obj('ball').rotation,[0,90,0]),'lonely group dissolved on open: '+JSON.stringify(obj('ball')));
 check(!obj('cam2').lookAtTarget&&obj('cam2').aimMode==='point','camera looking at the dissolved group goes manual');
 out.open=rows();check(out.open==='▸分组9|  圆锥1|  圆柱体1|立方体1|球体1|机位1|机位2|空对象1|角色A|角色B','outline order: '+out.open);
 // 2. 拖轴字母：+50 像素 = +5（步长 .1）、Shift ×10、Alt ×0.1，按住时 ew-resize / 字母变色，一次拖一步撤销；旋转步长 1；缩放夹在 .01
 pickRow('actor');{const h=axis('.dc-props [data-vector=position]',0);check(h.getAttribute('aria-label')==='左右拖动调整 X 轴'&&getComputedStyle(h).cursor==='ew-resize','axis handle: '+h.getAttribute('aria-label'));
  const d=scrub(h,50);check(d.cursor==='ew-resize'&&d.select==='none'&&d.active,'during drag: '+JSON.stringify(d));check(document.body.style.cursor===''&&nearV(obj('actor').position,[5,0,0]),'drag +50px → 5: '+obj('actor').position);out.drag=[obj('actor').position[0]];
  scrub(axis('.dc-props [data-vector=position]',0),5,{shiftKey:true});check(nearV(obj('actor').position,[10,0,0]),'shift ×10: '+obj('actor').position);
  scrub(axis('.dc-props [data-vector=position]',0),50,{altKey:true});check(nearV(obj('actor').position,[10.5,0,0]),'alt ×0.1: '+obj('actor').position);out.drag.push(10,10.5);
  undo();check(nearV(obj('actor').position,[10,0,0]),'one undo per drag (alt)');undo();undo();check(nearV(obj('actor').position,[0,0,0]),'back to 0 in three undos');
  scrub(axis('.dc-props [data-vector=rotation]',1),20);check(near(obj('actor').rotation[1],20),'rotation step 1: '+obj('actor').rotation);undo();
  scrub(axis('.dc-props [data-vector=scale]',0),-60);check(near(obj('actor').scale[0],.01),'scale clamps at .01: '+obj('actor').scale);undo();check(near(obj('actor').scale[0],1),'scale back');}
 // 3. 右键：什么都没选时右键 = 单选它；角色菜单五项；空对象两项；Esc 收菜单（导演台不关）
 pickRow('actor');pickRow('actor',true);check(!selectedIds(),'deselected');rclick('actor');out.menuCharacter=menu();check(out.menuCharacter==='打组[disabled]|显示/隐藏|锁定/解锁|创建副本|删除'&&selectedIds()==='actor','character menu: '+out.menuCharacter);
 key('Escape');check(!document.querySelector('.dc-outline-menu')&&root(),'Esc closes only the menu');
 pickRow('eo');rclick('eo');out.menuEmpty=menu();check(out.menuEmpty==='打组[disabled]|删除','empty menu: '+out.menuEmpty);root().dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}));check(!document.querySelector('.dc-outline-menu'),'click elsewhere closes');
 // 选着角色B 右键角色A：作用于两个、选择不变；删除两个一起删，撤一步两个都回来
 pickRow('actor2');rclick('actor');check(menu()==='打组|显示/隐藏|锁定/解锁|创建副本|删除'&&selectedIds()==='actor2','other row joins the selection: '+menu()+' sel='+selectedIds());pick('删除');check(!obj('actor')&&!obj('actor2'),'both deleted');undo();check(obj('actor')&&obj('actor2'),'one undo restores both');
 // 主机位删不掉（Delete 和菜单都不动它）
 pickRow('cam');key('Delete');check(obj('cam'),'Delete leaves the main camera');rclick('cam');pick('删除');check(obj('cam'),'menu delete leaves the main camera');
 // 4. ⌘G：分组2（已有分组9 → 现有 1 个 + 1），中心在两人中间，排到最上，成员缩进
 pickRow('actor');pickRow('actor2',true);key('g',{ctrlKey:true});let g1=objs().find(o=>o.kind==='group'&&o.id!=='grp9');check(g1&&g1.name==='分组2'&&nearV(g1.position,[1,0,0])&&obj('actor').parent===g1.id,'grouped: '+JSON.stringify(g1));
 out.grouped=rows();check(out.grouped.startsWith('▸分组9|  圆锥1|  圆柱体1|▸分组2|  角色A|  角色B|立方体1'),'groups on top: '+out.grouped);
 rclick(g1.id);out.menuGroup=menu();check(out.menuGroup==='解组|显示/隐藏|锁定/解锁|创建副本|删除','group menu: '+out.menuGroup);key('Escape');
 pickRow('actor');rclick('actor');check(menu().startsWith('解组|'),'member row menu starts with 解组: '+menu());key('Escape');
 // 已在分组里的不能再打组：菜单灰、⌘G 报错
 pickRow('actor');rclick('cam2');check(menu().startsWith('打组[disabled]'),'grouped row + other: 打组 greyed: '+menu());key('Escape');pickRow('actor');pickRow('cube',true);{const n=objs().length;key('g',{ctrlKey:true});await wait(50);check(objs().length===n&&status()==='已在分组里的对象不能再打组，请先解组','refuse double grouping: '+status());}
 // 5. 分组菜单「显示/隐藏」：两个成员都藏起来，一个成员一步撤销
 rclick(g1.id);pick('显示/隐藏');check(obj('actor').visible===false&&obj('actor2').visible===false&&row(g1.id).classList.contains('dc-row-off'),'group menu hides both');undo();check([obj('actor').visible,obj('actor2').visible].filter(v=>v===false).length===1,'one undo brings one back');undo();check(obj('actor').visible!==false&&obj('actor2').visible!==false,'second undo the other');
 // 分组行的眼睛：同上
 click('visible:'+g1.id);check(obj('actor').visible===false&&obj('actor2').visible===false,'group eye hides members');undo();undo();
 // 6. 折叠 / 展开
 click('group-fold:'+g1.id);check(!row('actor')&&row(g1.id).getAttribute('aria-expanded')==='false'&&row(g1.id).querySelector('.dc-fold').title==='展开分组','folded');click('group-fold:'+g1.id);check(row('actor')&&row(g1.id).querySelector('.dc-fold').title==='收起分组','unfolded');
 // 7. 删成员 → 分组剩一个就解散：圆柱体1 换算到世界、关键帧跟着换算，分组和它的两个关键帧没了；撤一步全回来
 pickRow('m1');key('Delete');{const m=obj('m2');check(!obj('grp9')&&!m.parent&&nearV(m.position,[0,0,-6])&&nearV(m.rotation,[0,90,0])&&nearV(m.scale,[2,2,2])&&nearV(m.keys[0].position,[2,0,-6]),'dissolved: '+JSON.stringify(m));out.dissolved=m.position;}
 undo();check(obj('grp9')?.keys.length===2&&obj('m1')&&obj('m2').parent==='grp9'&&nearV(obj('m2').position,[1,0,0]),'one undo restores group, keys and members');
 // 8. ⌘⇧D / ⌘⇧G 解组：有关键帧也能解，成员选中，分组关键帧丢掉
 pickRow('grp9');key('d',{ctrlKey:true,shiftKey:true});check(!obj('grp9')&&nearV(obj('m1').position,[0,0,-2])&&selectedIds()==='m1,m2','ctrl+shift+d ungroups: '+selectedIds());undo();pickRow('grp9');key('G',{ctrlKey:true,shiftKey:true});check(!obj('grp9'),'ctrl+shift+g ungroups too');
 // 分组名不去重：现在剩「分组2」一个 → 再打组还叫「分组2」
 pickRow('cube');pickRow('ball',true);key('g',{ctrlKey:true});out.groupNames=objs().filter(o=>o.kind==='group').map(o=>o.name);check(out.groupNames.join()==='分组2,分组2','names: '+out.groupNames);
 // 9. 双击改名：光标在末尾；回车改、空白还原、Esc 放弃（导演台不关）；分组行不能改名
 const dbl=id=>row(id).querySelector('.dc-name').dispatchEvent(new MouseEvent('dblclick',{bubbles:true}));
 dbl('cube');{const i=document.querySelector('[data-rename]');check(i&&document.activeElement===i&&i.value==='立方体1'&&i.selectionStart===4&&i.selectionEnd===4,'rename box: '+i?.value);i.value='箱子';key('Enter',{},i);}check(obj('cube').name==='箱子'&&!document.querySelector('[data-rename]'),'renamed');
 dbl('cube');{const i=document.querySelector('[data-rename]');i.value='   ';key('Enter',{},i);}check(obj('cube').name==='箱子','blank keeps the name');
 dbl('cube');{const i=document.querySelector('[data-rename]');i.value='不要';key('Escape',{},i);}check(obj('cube').name==='箱子'&&root(),'Esc cancels');
 dbl('cube');{const i=document.querySelector('[data-rename]');i.value='盒';i.dispatchEvent(new Event('input',{bubbles:true}));i.value='盒子';i.dispatchEvent(new Event('input',{bubbles:true}));i.dispatchEvent(new FocusEvent('focusout',{bubbles:true}));await wait(0);}check(obj('cube').name==='盒子'&&!document.querySelector('[data-rename]'),'blur commits: '+obj('cube').name);
 row(objs().find(o=>o.kind==='group').id).dispatchEvent(new MouseEvent('dblclick',{bubbles:true}));check(!document.querySelector('[data-rename]'),'group rows are not renamed inline');
 // 10. 搜索：不分大小写，组名或成员名命中都留组
 {const s=document.querySelector('.dc-search');s.value='角色';s.dispatchEvent(new Event('input',{bubbles:true}));out.search=rows();check(out.search==='▸分组2|  角色A|  角色B','search: '+out.search);s.value='';s.dispatchEvent(new Event('input',{bubbles:true}));}
 // 11. ⌘C / ⌘V：角色贴在鼠标那一点的地面上、机位只取 X / Z、道具（原点在中心）抬 .5；空对象不响应、剪贴板不变；两个角色一个一步撤销；⌘D 不做事
 pickRow('actor');key('c',{ctrlKey:true});check(toast()==='已复制角色','copy toast: '+toast());hoverAt([2,0,3]);{const n=objs().length;key('v',{ctrlKey:true});const c=objs().at(-1);check(objs().length===n+1&&c.name==='角色A副本'&&c.kind==='character'&&!c.parent&&nearV(c.position,[2,0,3],.02)&&!c.keys.length&&toast()==='已粘贴角色','paste character: '+JSON.stringify(c.position)+' '+toast());out.pasteCharacter=c.position;}
 pickRow('cam2');key('c',{ctrlKey:true});check(toast()==='已复制机位','camera copy');hoverAt([-2,0,2]);key('v',{ctrlKey:true});{const c=objs().at(-1);check(c.name==='机位2副本'&&nearV(c.position,[-2,1.5,2],.02),'paste camera keeps height: '+c.position);out.pasteCamera=c.position;}
 pickRow('cube');key('c',{ctrlKey:true});check(toast()==='已复制道具','prop copy');key('v',{ctrlKey:true});{const c=objs().at(-1);check(c.name==='盒子副本'&&nearV(c.position,[-2,.5,2],.02),'paste prop: '+c.position);}
 document.querySelector('.dc-toast')?.remove();pickRow('eo');key('c',{ctrlKey:true});check(!toast(),'empty copy is silent');{const n=objs().length;key('v',{ctrlKey:true});check(objs().length===n+1&&objs().at(-1).name==='盒子副本','clipboard still holds the prop');}
 pickRow('actor');pickRow('actor2',true);key('c',{ctrlKey:true});check(toast()==='已复制 2 个角色','multi copy: '+toast());{const n=objs().length;key('v',{ctrlKey:true});check(objs().length===n+2&&toast()==='已粘贴 2 个角色','multi paste');undo();check(objs().length===n+1,'one undo per pasted object');}
 {const n=objs().length;pickRow('actor');key('d',{ctrlKey:true});check(objs().length===n,'ctrl+d does nothing');}
 // 12. 菜单「创建副本」：分组里的角色A (0,0,0) → 角色A副本 (0.8,0,0) 不进分组；机位 +0.5；分组菜单 = 复制它的成员
 rclick('actor');pick('创建副本');{const c=objs().at(-1);check(c.name==='角色A副本'&&nearV(c.position,[.8,0,0])&&!c.parent,'menu copy: '+JSON.stringify(c.position));}
 pickRow('cam2');rclick('cam2');pick('创建副本');check(nearV(objs().at(-1).position,[.5,1.5,4])&&objs().at(-1).name==='机位2副本','camera copy +0.5');
 {const n=objs().length,g=objs().find(o=>o.kind==='group'&&objs().some(x=>x.parent===o.id&&x.id==='actor'));rclick(g.id);pick('创建副本');check(objs().length===n+2&&objs().slice(-2).every(o=>!o.parent),'group menu copies its members');}
 // 13. 3D场景面板的三格（场景平移）也能拖；锁住的对象拖不动
 click('tab:scene');pickRow('eo');pickRow('eo',true);scrub(axis('.dc-props [data-env-vec=sceneTranslation]',0),10);check(near(dc.getScene().environment.sceneTranslation[0],1),'scene translation drag: '+dc.getScene().environment.sceneTranslation);undo();
 click('lock:cube');pickRow('cube');{const before=JSON.stringify(obj('cube').position);scrub(axis('.dc-props [data-vector=position]',0),50);check(JSON.stringify(obj('cube').position)===before,'locked: no drag');}click('lock:cube');
 await dc.save();check(window.saved&&window.saved.objects.length===objs().length,'saved through the server validator');
 check(!errors.length,errors.join(';'));window.result=JSON.stringify({ok:true,...out});return window.result;
}catch(error){window.result=JSON.stringify({error:error.message,stack:String(error.stack).slice(0,300)});return window.result;}})()`
new Function(check)
const menuShot = String.raw`(()=>{const g=dc.getScene().objects.find(o=>o.kind==='group');document.querySelector('[data-action="tab:scene"]').click();const r=document.querySelector('.dc-outline .dc-row[data-select="'+g.id+'"]');r.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:120,clientY:150,button:2}));return [...document.querySelectorAll('.dc-outline-menu [role=menuitem]')].map(b=>b.textContent).join('|');})()`
const axisShot = String.raw`(()=>{document.querySelector('.dc-outline-menu')&&document.querySelector('#director').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));const r=document.querySelector('.dc-outline .dc-row[data-select="cam2"]');r.click();const h=document.querySelector('.dc-props [data-vector=position][data-axis="0"]').parentElement.querySelector('[data-axis-drag]');h.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,cancelable:true,pointerId:8,button:0,buttons:1,clientX:500,clientY:300}));h.dispatchEvent(new PointerEvent('pointermove',{bubbles:true,cancelable:true,pointerId:8,buttons:1,clientX:530,clientY:300}));return h.className+' '+document.body.style.cursor;})()`
const args = [shoot, 'http://127.0.0.1:' + port, join(outDir, '02-axis-drag.png'), '--w', '1600', '--h', '1000', '--wait', '3000', '--webgl', '--eval-timeout', '600000',
  '--step', 'eval ' + check, '--step', 'eval ' + menuShot, '--step', 'wait 300', '--step', 'shot ' + join(outDir, '01-outliner-menu.png'),
  '--step', 'eval ' + axisShot, '--step', 'wait 300', '--eval', 'window.result']
let output = ''; const child = spawn('node', args, { env: { ...process.env, SHOOT_PORT: process.env.SHOOT_PORT || '9632' }, stdio: ['ignore', 'pipe', 'pipe'] })
child.stdout.on('data', c => output += c); child.stderr.on('data', c => output += c)
try {
  const exit = await new Promise(r => child.on('exit', r)); assert.equal(exit, 0, output)
  const line = output.split('\n').find(l => l.startsWith('eval →')) ?? ''
  assert.ok(line.includes('"ok":true'), output)
  assert.ok(saved); validateDirectorScene(saved)
  console.log(line.replace('eval → ', 'PASS: 浏览器 '))
  console.log('截图：' + outDir + '  临时目录：' + dir)
} finally { server.close() }
