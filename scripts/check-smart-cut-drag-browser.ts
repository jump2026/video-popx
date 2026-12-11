/*
 * 剪辑台拖片段本体 / 音量线 / Shift+滚轮。
 * 一次性临时库、三段 3 秒测试片（A 红 / B 绿 / C 蓝，带正弦音），全部用真指针（CDP mousePressed / mouseMoved / mouseReleased）拖：
 *   没选中的段按住拖不动、只选中；选中后主轨重排（拖影中心越过中点就插过去，松手首尾相接，一步撤销 / 重做）；
 *   拖到最上面那条上方新开一条轨、主轨补位；别的轨自由摆、压到别的段挪到最近空位；拖回主轨按中点插入；拖空的轨收掉；
 *   音量线（没选中也能拖，增益随指针高度，一步撤销）；Shift + 滚轮横滚；吸附开着按钮写「关闭吸附」。
 * 不调任何付费接口（LLM_API_KEY 删掉）。
 */
import assert from 'node:assert/strict'
import {mkdtempSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {spawn,execFileSync} from 'node:child_process'
const dir=mkdtempSync(join(tmpdir(),'popx-smart-cut-drag-'))
process.env.DATA_DIR=dir;process.env.HOST='127.0.0.1';process.env.PORT=String(20000+Math.floor(Math.random()*10000));delete process.env.LLM_API_KEY
const {users,sessions,films,nodes}=await import('../src/db/index.ts')
const {applyOps}=await import('../src/domain/graph.ts')
users.upsert({sub:'drag-test',username:'drag-test',name:'拖片段验收',picture:''},'drag-test')
const sid=sessions.create('drag-test'),film=films.create({title:'剪辑台拖片段验收',ownerSub:'drag-test'})
for(const [name,color,hz] of [['a','red',440],['b','green',550],['c','blue',660]] as const)
  execFileSync('ffmpeg',['-y','-v','error','-f','lavfi','-i','color=c='+color+':s=1280x720:r=30','-f','lavfi','-i','sine=frequency='+hz,'-t','3','-c:v','libx264','-c:a','aac','-shortest','-threads','1',join(dir,name+'.mp4')])
const ops:Parameters<typeof applyOps>[1]=[{op:'addNode',node:{id:'smart-test',type:'video-clip',name:'智能剪辑',params:{smartCut:true},x:500,y:120}}]
for(const [i,id] of ['a','b','c'].entries())ops.push({op:'addNode',node:{id,type:'upload',name:'片段'+id.toUpperCase(),params:{path:id+'.mp4'},x:1100,y:40+i*220}},{op:'addEdge',edge:{sourceId:id,targetId:'smart-test',sourceHandle:'out',targetHandle:'in'}})
applyOps(film.id,ops)
const canvas=nodes.get('smart-test')!.canvasId,base='http://127.0.0.1:'+process.env.PORT
const server=spawn('node',['src/server.ts'],{env:process.env,stdio:['ignore','pipe','pipe']});let log=''
server.stdout.on('data',c=>log+=c);server.stderr.on('data',c=>log+=c)
// 读存盘（等「正在保存…」消掉）；L() 把片段写成「A@0 v0」这样，按轨、按起点排
const head=`const check=(ok,m)=>{if(!ok)throw Error(m)},wait=ms=>new Promise(r=>setTimeout(r,ms)),root=document.querySelector('#sc-workbench');
  const settle=async()=>{for(let i=0;i<60&&root.querySelector('.sc-save').textContent;i++)await wait(100);await wait(150)};
  await settle();const saved=()=>nodeById('smart-test').data.clipTimelineData;
  const L=(type='video')=>saved().clips.filter(c=>c.type===type).sort((a,b)=>b.zIndex-a.zIndex||a.startTime-b.startTime).map(c=>c.sourceNodeId.toUpperCase()+'@'+Math.round(c.startTime*1000)/1000+' '+(type==='video'?'v':'a')+c.zIndex).join(' | ');
  const undo=()=>!root.querySelector('[data-action=undo]').disabled;`
const js=(name:string,body:string)=>'eval (async()=>{'+head+body+';return JSON.stringify({'+name+':true})})().catch(e=>JSON.stringify({error:"'+name+': "+e.message}))'
const clip=(n:string)=>'js:document.querySelector(\'#sc-workbench .sc-track [data-clip][aria-label="片段'+n+'"]:not(.sc-dragging)\')'
const volume=(n:string)=>'js:document.querySelector(\'#sc-workbench [data-clip][aria-label="片段'+n+'"] .sc-volume-line\')'
// shoot.ts 的 hold 按下后先挪 (+2,+2) 才算进了拖动，所以下面相对挪动的横向都扣掉 2 像素（每秒 100 像素：2 像素 = 0.02 秒）
const steps:string[]=[]
const add=(...s:string[])=>{for(const x of s)steps.push('--step',x)}
try {
  for(let i=0;i<100;i++){try{await fetch(base);break}catch{await new Promise(r=>setTimeout(r,100))}}
  add('eval document.querySelector("#welcome .btn")?.click()',"eval openSmartCut('smart-test')",'wait 2500',
    js('start',`check(L()==='A@0 v0 | B@3 v0 | C@6 v0','start: '+L());check(!undo(),'undo lit at start')`))
  // 1. 没选中的段：按住拖 400 像素，不动，只选中、出右栏，不进撤销栈
  add('hold '+clip('A'),'moveto @400,0',js('frozenMid',`check(!root.querySelector('.sc-dragging'),'unselected clip produced a ghost')`),'drop',
    js('frozen',`check(L()==='A@0 v0 | B@3 v0 | C@6 v0','unselected clip moved: '+L());check(root.querySelector('[aria-label="片段A"]').getAttribute('aria-selected')==='true','press did not select');check(root.querySelector('.sc-clip-inspector'),'no 视频 panel');check(!undo(),'no-op press pushed undo');check(getComputedStyle(root.querySelector('[aria-label="片段A"]')).cursor==='grab'&&getComputedStyle(root.querySelector('[aria-label="片段B"]')).cursor==='pointer','cursor grab only on the selected clip')`))
  // 2. 选中后主轨重排：拖影中心 1.5+4=5.5 越过 B 的中点 4.5、没到 C 的 7.5 → 插在 B 后面；拖动中其余两段不动、A 的位置空着
  add('hold '+clip('A'),'moveto @398,0',
    js('reorderMid',`const g=root.querySelector('.sc-clip.sc-dragging');check(g&&g.closest('[data-track]').dataset.track==='v0','no ghost on main');check(root.querySelectorAll('.sc-track [data-clip]:not(.sc-dragging)').length===2,'dragged clip still drawn in its slot');check(L()==='A@0 v0 | B@3 v0 | C@6 v0','state moved during drag')`),
    'drop',js('reorder',`check(L()==='B@0 v0 | A@3 v0 | C@6 v0','reorder: '+L());check(undo(),'reorder not undoable')`),
    'key ctrl+z',js('reorderUndo',`check(L()==='A@0 v0 | B@3 v0 | C@6 v0','undo: '+L())`),
    'key ctrl+shift+z',js('reorderRedo',`check(L()==='B@0 v0 | A@3 v0 | C@6 v0','redo: '+L())`),'key ctrl+z')
  // 拖回原处（中心没越过任何中点）：不变、不记撤销
  add('hold '+clip('A'),'moveto @98,0','drop',js('sameSlot',`check(L()==='A@0 v0 | B@3 v0 | C@6 v0','same slot moved: '+L())`))
  // 3. 拖到视频轨上方：顶上新开一条，A 去那里（起点不变），主轨补位；拖动中画一条新轨插入线
  add('hold '+clip('A'),'moveto @-2,-62',js('newTrackMid',`check(root.querySelector('.sc-new-track-line'),'no new-track line')`),'drop',
    js('newTrack',`check(L()==='A@0 v1 | B@0 v0 | C@3 v0','new top track: '+L());check(saved().videoTrackCount===2,'videoTrackCount '+saved().videoTrackCount)`))
  // 4. 别的轨自由摆（右移 2.5 秒），不补位
  add('hold '+clip('A'),'moveto @248,-2','drop',js('freeMove',`check(L()==='A@2.5 v1 | B@0 v0 | C@3 v0','free move: '+L())`))
  // 5. 主轨的 B 拖上去、拖影 1.5–4.5 压在 A（2.5–5.5）上：前面 0–2.5 放不下，挪到 A 后面 5.5；主轨补位
  add('tap '+clip('B'),'hold '+clip('B'),'moveto @148,-82','drop',js('overlap',`check(L()==='A@2.5 v1 | B@5.5 v1 | C@0 v0','overlap → nearest free slot: '+L())`))
  // 6. A 拖回主轨、拖影中心 ≈ 1.3 在 C 的中点 1.5 前面 → 插到 C 前面；上面那条还有 B，留着
  add('tap '+clip('A'),'hold '+clip('A'),'moveto @-272,78','drop',js('toMain',`check(L()==='B@5.5 v1 | A@0 v0 | C@3 v0','back to main: '+L())`))
  // 7. B 拖回主轨末尾：上面那条拖空了，收掉
  add('tap '+clip('B'),'hold '+clip('B'),'moveto @98,78','drop',js('emptied',`check(L()==='A@0 v0 | C@3 v0 | B@6 v0','emptied: '+L());check(saved().videoTrackCount===1,'empty track kept: '+saved().videoTrackCount);check(root.querySelectorAll('.sc-track[data-track^=v]').length===1,'empty row still drawn')`))
  // 8. 音量线：没选中的 C 也能拖；往上 12 像素 → 正增益，线变「改过」；一步撤销回 0 dB
  add('hold '+volume('C'),'moveto @0,-12',js('volumeMid',`check(root.querySelector('.sc-volume-line[data-active]'),'line not active while dragging')`),'drop',
    js('volume',`const c=saved().clips.find(x=>x.sourceNodeId==='c');check(c.decibel>3&&c.decibel<=20,'decibel '+c.decibel);check(root.querySelector('[aria-label="片段C"]').getAttribute('aria-selected')==='true','volume drag did not select');check(root.querySelector('[data-field=decibel]')?.value===c.decibel.toFixed(1),'inspector gain '+root.querySelector('[data-field=decibel]')?.value);check(root.querySelector('[aria-label="片段C"] .sc-volume-line').hasAttribute('data-changed'),'changed line not marked');check(getComputedStyle(root.querySelector('[aria-label="片段C"] .sc-volume-line')).cursor==='ns-resize','volume line cursor')`),
    'key ctrl+z',js('volumeUndo',`check(!saved().clips.find(x=>x.sourceNodeId==='c').decibel,'volume undo: '+saved().clips.find(x=>x.sourceNodeId==='c').decibel)`))
  // 9. 吸附按钮的字跟着开关翻；Shift + 滚轮是横滚（放大到 500 像素每秒才滚得动）
  add('tap [data-action=snap]',js('snapLabel',`const b=root.querySelector('[data-action=snap]');check(b.getAttribute('aria-pressed')==='true'&&b.getAttribute('aria-label')==='关闭吸附'&&b.title==='关闭吸附','snap on label: '+b.title)`),'tap [data-action=snap]',
    'eval (()=>{const r=document.querySelector("#sc-workbench .sc-tools-right input");r.value="100";r.dispatchEvent(new Event("input",{bubbles:true}))})()','wait 300',
    'eval window.__sx=document.querySelector("#sc-workbench .sc-timeline-scroll").scrollLeft','shift-wheel js:document.querySelector("#sc-workbench .sc-timeline-scroll")@0,300',
    js('shiftWheel',`const s=root.querySelector('.sc-timeline-scroll');check(s.scrollLeft-window.__sx>=250&&s.scrollTop===0,'shift+wheel: scrollLeft '+window.__sx+' → '+s.scrollLeft+', scrollTop '+s.scrollTop)`))
  const args=['scripts/shoot.ts',base+'/canvas?film='+film.id+'&canvas='+canvas,join(dir,'final.png'),'--cookie','pop_sid='+sid,'--w','1600','--h','1000','--wait','2000',...steps,'--eval','JSON.stringify({finished:true})']
  const child=spawn('node',args,{env:{...process.env,SHOOT_PORT:process.env.SHOOT_PORT||String(19500+Math.floor(Math.random()*400))},stdio:['ignore','pipe','pipe']});let output=''
  child.stdout.on('data',c=>output+=c);child.stderr.on('data',c=>output+=c)
  const code=await new Promise(r=>child.on('exit',r));writeFileSync(join(dir,'browser.log'),output)
  assert.equal(code,0,output);assert.ok(!output.includes('"error"'),output)
  for(const k of ['start','frozenMid','frozen','reorderMid','reorder','reorderUndo','reorderRedo','sameSlot','newTrackMid','newTrack','freeMove','overlap','toMain','emptied','volumeMid','volume','volumeUndo','snapLabel','shiftWheel'])assert.ok(output.includes('"'+k+'":true'),'step '+k+' did not pass:\n'+output)
  console.log('PASS 剪辑台拖片段（真指针）：没选中按住不动只选中、主轨重排 + 撤销重做、拖出新轨主轨补位、别的轨自由摆 + 压上挪最近空位、拖回主轨按中点插、拖空的轨收掉、音量线、吸附按钮字、Shift+滚轮横滚：'+dir)
}finally{writeFileSync(join(dir,'server.log'),log);server.kill()}
