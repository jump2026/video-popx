// 场景助手的结果并进场景：换新 id、修引用、定时长；插入时新角色和老角色站得太近，就把这批东西整体往 +X 挪开。
const LINK_FIELDS=['parent','follow','lookAtTarget'];
const MAX_SECONDS=15,MIN_SECONDS=.1,DEFAULT_SECONDS=10,ID_RETRIES=100,SIDE_GAP=.8;
// 角色在地上占的半径：按 X / Z 缩放里大的那个 × 等比缩放 × .5，夹在 .45–1.2
const footprint=o=>{const spread=Math.max(Math.abs(o.scale?.[0]??1),Math.abs(o.scale?.[2]??1))*Math.abs(o.uniformScale??1)*.5;return Math.min(1.2,Math.max(.45,spread));};
const crowded=(a,b)=>{const dx=a.position[0]-b.position[0],dz=a.position[2]-b.position[2],reach=footprint(a)+footprint(b);return dx*dx+dz*dz<reach*reach;};
// 给每个导入对象发一个和场景、和前面已发的都不重复的 id；返回 原 id → 新 id
function issueIds(items,taken,makeId){
 const renamed=new Map();
 items.forEach(item=>{
  const from=item?.id;let fresh=makeId();
  for(let tries=0;taken.has(fresh)&&tries<ID_RETRIES;tries++)fresh=makeId();
  if(taken.has(fresh))throw Error('导入对象 ID 生成失败，请重试');
  if(typeof from==='string')renamed.set(from,fresh);
  taken.add(fresh);item.id=fresh;
 });
 return renamed;
}
function importDuration(scene,draft,operation){
 const asked=draft?.duration===undefined?DEFAULT_SECONDS:Number(draft.duration),current=Number(scene?.duration);
 if(!(Number.isFinite(asked)&&asked>=MIN_SECONDS&&asked<=MAX_SECONDS))throw Error('导入场景时长无效');
 const total=operation==='replace'?asked:Math.max(Number.isFinite(current)&&current>=MIN_SECONDS?current:DEFAULT_SECONDS,asked);
 if(total>MAX_SECONDS)throw Error('导入场景时长超过 15 秒');
 return total;
}
// 收尾：关键帧只留时长以内的；引用指不到东西（或 parent 不是分组、follow / lookAt 指着机位）就删
function settleObjects(objects,duration){
 const lookup=new Map(objects.map(o=>[o.id,o]));
 for(const o of objects){
  if(Array.isArray(o.keys))o.keys=o.keys.filter(k=>Number.isFinite(k?.time)&&k.time<=duration);
  for(const field of LINK_FIELDS){
   if(o[field]===undefined)continue;
   const hit=lookup.get(o[field]),wrongKind=hit&&(field==='parent'?hit.kind!=='group':hit.kind==='camera');
   if(!hit||wrongKind)delete o[field];
  }
 }
 return objects;
}
// 整批往 +X 挪 dx：位置、注视点、关键帧都挪；跟随偏移是相对目标的，目标也是这批里的就不挪
function slideBatch(items,dx,batchIds){
 const bump=(holder,key)=>{if(Array.isArray(holder[key]))holder[key][0]+=dx;};
 for(const o of items){
  bump(o,'position');bump(o,'target');
  const relative=typeof o.follow==='string'&&batchIds.has(o.follow);
  if(!relative)bump(o,'followOffset');
  for(const frame of o.keys||[]){bump(frame,'position');bump(frame,'target');if(!relative)bump(frame,'followOffset');}
 }
}
export function prepareSceneAssistantImport(scene,draft,operation,makeId=()=>crypto.randomUUID()){
 const present=scene.objects||[],imported=structuredClone(draft.objects||[]);
 const isCamera=o=>o.kind==='camera',oldCameras=present.filter(isCamera),newCameras=imported.filter(isCamera);
 const sceneIds=new Set(present.map(o=>o?.id).filter(id=>typeof id==='string'));
 const renamed=issueIds(imported,new Set(sceneIds),makeId),newIds=new Set(renamed.values());
 const kept=operation==='insert'?sceneIds:new Set(newCameras.length?[]:oldCameras.map(o=>o.id));
 const reachable=new Set([...kept,...newIds]);
 for(const o of imported){
  // 场景助手加的角色不贴高斯地面
  if(o.kind==='character'&&typeof o.groundSnap!=='boolean')o.groundSnap=false;
  // 草稿一般不带引用；带了就修：指向这批里的跟着换新 id，指向插入目标里现有对象的保留，其余删掉
  for(const field of LINK_FIELDS){
   if(o[field]===undefined)continue;
   const moved=renamed.get(o[field]);
   if(moved)o[field]=moved;else if(typeof o[field]!=='string'||!reachable.has(o[field]))delete o[field];
  }
 }
 const duration=importDuration(scene,draft,operation),ratio=typeof draft?.ratio==='string'?draft.ratio:undefined;
 if(operation==='replace'){
  const objects=settleObjects(newCameras.length?imported:[...imported,...structuredClone(oldCameras)],duration);
  return {objects,imported,cameraId:newCameras[0]?.id||oldCameras[0]?.id,duration,ratio};
 }
 const isPerson=o=>o.kind==='character',stayers=present.filter(isPerson),comers=imported.filter(isPerson);
 if(comers.some(a=>stayers.some(b=>crowded(a,b)))){
  const shift=Math.max(...stayers.map(o=>o.position[0]+footprint(o)))-Math.min(...comers.map(o=>o.position[0]-footprint(o)))+SIDE_GAP;
  if(Number.isFinite(shift)&&shift>0)slideBatch(imported,shift,newIds);
 }
 return {objects:settleObjects([...structuredClone(present),...imported],duration),imported,cameraId:newCameras[0]?.id,duration,ratio};
}

// One job lifecycle for the inline description and image import dialog.
export function installSceneAssistant({root,host,getScene,apply,status:hostStatus}){
 const escape=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const plusIcon='<svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M10 3v14M3 10h14" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',sendIcon='<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 13.6V2.6M3.2 7.4 8 2.6l4.8 4.8"/></svg>';
 const prompt=document.createElement('form');prompt.className='dc-prompt';prompt.innerHTML='<button type="button" data-attach aria-label="添加参考图片">'+plusIcon+'</button><textarea rows="1" maxlength="4000" placeholder="描述想搭建的场景" aria-label="描述想搭建的场景"></textarea><button type="submit" aria-label="生成场景">'+sendIcon+'</button><input type="file" accept="image/png,image/jpeg,image/webp" hidden><div class="dc-prompt-attachment" hidden></div><div class="dc-prompt-feedback" hidden><span role="status" aria-live="polite"></span><button type="button" data-history hidden>查看结果</button></div>';
 // 布局 A：导演台在画面下沿留了一条（.dc-assist），输入框贴在那里、不盖画面；没有那一条的宿主照旧挂在画面里
 (root.querySelector('.dc-assist')||root.querySelector('.dc-view')).append(prompt);
 let referenceKey=null,image=null,imageName='',fileToken=0,disposed=false,dialog=null,dialogTab='upload',mode='insert',jobs=[],submitting=false,choosing=false,timer=null,polling=false;
 let uncertain=null;
 const status=(message,error=false,quiet=false)=>{if(disposed)return;const feedback=prompt.querySelector('.dc-prompt-feedback');feedback.hidden=false;feedback.classList.toggle('dc-error',error);feedback.querySelector('span').textContent=message;if(!quiet)hostStatus(message,error);};
 const reportedErrors=new Set(),importing=new Set();const auto=new Map(),handled=new Set(getScene().appliedDrafts||[]),ready=new Map();
 // Keep the import identity for an unfinished attempt.  The canvas host may
 // have already committed the scene when its response is lost; retrying must
 // therefore reuse the same request id instead of turning the retry into a
 // second insertion.  A completed attempt is removed below, so an explicit
 // “再次插入” starts with a fresh identity.
 const importAttempts=new Map();
 const textarea=prompt.querySelector('textarea'),fileInput=prompt.querySelector('input');
 const disabled=()=>host.readonly||!host.generateScene||submitting||choosing||importing.size>0||jobs.some(j=>j.status==='running');
 function update(){prompt.querySelector('[data-history]').hidden=!ready.size;prompt.querySelector('[type=submit]').disabled=disabled()||(!textarea.value.trim()&&!image);prompt.querySelector('[type=submit]').innerHTML=submitting||jobs.some(j=>j.status==='running')?'…':sendIcon;prompt.setAttribute('aria-busy',String(submitting||jobs.some(j=>j.status==='running')));const preview=prompt.querySelector('.dc-prompt-attachment');preview.hidden=!image;preview.innerHTML=image?'<img alt="参考图片" src="'+image+'"><span>'+escape(imageName)+'</span><button type="button" data-remove aria-label="移除参考图片">×</button>':'';}
 async function choose(file,persist=true){
  if(!file||(persist&&host.readonly))return;
  const token=++fileToken,isCurrent=()=>!disposed&&token===fileToken;
  if(!['image/png','image/jpeg','image/webp'].includes(file.type)||file.size>20*1024*1024){choosing=false;update();drawDialog();status('请选择20 MB以内的 PNG、JPEG 或 WebP 图片',true);return;}
  choosing=true;update();drawDialog();
  try{
   const bitmap=await createImageBitmap(file);let preview;
   try{const shrink=Math.min(1,1536/Math.max(bitmap.width,bitmap.height)),[w,h]=[bitmap.width,bitmap.height].map(side=>Math.max(1,Math.round(side*shrink))),sheet=Object.assign(document.createElement('canvas'),{width:w,height:h}),pen=sheet.getContext('2d');pen.fillStyle='#ffffff';pen.fillRect(0,0,w,h);pen.drawImage(bitmap,0,0,w,h);preview=sheet.toDataURL('image/jpeg',.9);}finally{bitmap.close();}
   if(!isCurrent())return;
   if(persist&&host.attachSceneImage){const key=await host.attachSceneImage(file,isCurrent);if(isCurrent())referenceKey=key;}
   if(!isCurrent())return;
   image=preview;imageName=file.name;
  }catch(e){if(isCurrent())status('参考图片未更新：'+e.message,true);}
  finally{if(isCurrent()){choosing=false;fileInput.value='';update();drawDialog();}}
 }
 async function restoreReference(){
  if(!host.readSceneImage||disposed||choosing)return;
  const token=fileToken;
  try{const reference=await host.readSceneImage();if(disposed||token!==fileToken)return;if(!reference){if(referenceKey){referenceKey=null;image=null;imageName='';update();drawDialog();}return;}if(reference.key===referenceKey)return;await choose(reference.file,false);if(!disposed&&fileToken===token+1)referenceKey=reference.key;}
  catch(e){if(!disposed&&token===fileToken)status(e.message,true);}
 }
 function closeDialog(){dialog?.remove();dialog=null;root.focus();}
 function drawDialog(){if(!dialog)return;dialog.innerHTML=("<div class=\"dc-modal dc-ai-dialog\" role=\"dialog\" aria-modal=\"true\" aria-label=\"" + (window.popH?window.popH("workflow:aiImageImport"):"AI 识图导入") + "\"><header><span>" + (window.popH?window.popH("workflow:aiImageImport"):"AI 识图导入") + "</span><button data-ai-close aria-label=\"关闭识图弹窗\">×</button></header><div class=\"dc-ai-body\"><div class=\"dc-ai-tabs\"><button data-ai-tab=\"upload\" aria-pressed=\"")+(dialogTab==='upload')+'">本地上传</button><button data-ai-tab="history" aria-pressed="'+(dialogTab==='history')+'">历史记录</button></div>'+(dialogTab==='upload'?'<button class="dc-ai-drop" data-ai-file>'+ (image?'<img src="'+image+'" alt="'+escape(imageName)+'"><span>更换图片</span>':'<span><u>点击上传图片</u> 或 拖图片到这里</span><small class="dc-ai-drop-note">传上来的图片会在画布上新建为一个图片节点，并换掉之前那张识图图片</small>')+'</button><p>选择是否覆盖场景</p><div class="dc-ai-modes"><label><input type="radio" name="dc-ai-mode" value="insert" '+(mode==='insert'?'checked':'')+'><span><b>插入当前导演台</b><small>保留当前场景，添加人物与机位</small></span></label><label><input type="radio" name="dc-ai-mode" value="replace" '+(mode==='replace'?'checked':'')+'><span><b>覆盖当前导演台</b><small>替换当前场景，可撤销</small></span></label></div>':'<div class="dc-ai-history">'+(jobs.length?jobs.slice().reverse().map(j=>'<div><span>'+new Date(j.createdAt).toLocaleTimeString()+' · '+(j.status==='running'?escape(j.message||'识图 / 场景生成中'):j.status==='error'?escape(j.message||'生成失败'):'已生成 '+j.result.objects.length+' 个对象')+'</span>'+(j.status==='done'?'<button data-ai-apply="'+escape(j.id)+'">'+(handled.has(j.id)?'再次插入':'导入')+'</button>':'')+'</div>').join(''):'<p>暂无生成记录</p>')+'</div>')+'</div><footer><span>关闭弹窗不会中断任务，完成后自动导入导演台</span><button class="dc-primary" data-ai-submit '+(disabled()||!image?'disabled':'')+'>生成站位参考</button></footer></div>';}
 function open(){if(disposed)return;void restoreReference();closeDialog();dialog=document.createElement('div');dialog.className='dc-modalshade dc-ai-shade';root.append(dialog);drawDialog();dialog.querySelector('[data-ai-close]').focus();dialog.addEventListener('click',e=>{e.stopPropagation();if(e.target.closest('[data-ai-close]'))closeDialog();if(e.target.closest('[data-ai-file]'))fileInput.click();const tab=e.target.closest('[data-ai-tab]');if(tab){dialogTab=tab.dataset.aiTab;drawDialog();}if(e.target.closest('[data-ai-submit]'))void submit(mode);const selected=e.target.closest('[data-ai-apply]');if(selected){const job=jobs.find(j=>j.id===selected.dataset.aiApply);if(job)applyJob(job,'insert',handled.has(job.id)&&!importAttempts.has(job.id));}});dialog.addEventListener('change',e=>{if(e.target.name==='dc-ai-mode')mode=e.target.value;});dialog.addEventListener('dragover',e=>{e.preventDefault();e.stopPropagation();});dialog.addEventListener('drop',e=>{e.preventDefault();e.stopPropagation();void choose(e.dataTransfer.files[0]);});dialog.addEventListener('keydown',e=>{e.stopPropagation();if(e.key==='Escape'){e.preventDefault();closeDialog();}if(e.key==='Tab'){const items=[...dialog.querySelectorAll('button:not(:disabled),input:not(:disabled)')],first=items[0],last=items.at(-1);if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus();}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus();}}});void poll();}
 async function applyJob(job,applyMode=job.mode,repeat=false){if(importing.has(job.id))return;importing.add(job.id);const pending=repeat?null:importAttempts.get(job.id),requestId=pending?.requestId||crypto.randomUUID(),effectiveMode=pending?.mode||applyMode;if(!pending&&!host.readonly)importAttempts.set(job.id,{requestId,mode:applyMode});try{if(host.readonly)return;if(!job.result)throw Error('生成结果尚未就绪');status('正在导入场景…');update();await apply(job.result,effectiveMode,job.id,requestId);if(disposed){importAttempts.delete(job.id);return;}handled.add(job.id);ready.delete(job.id);importAttempts.delete(job.id);status('已导入 '+job.result.objects.length+' 个对象，可撤销');update();drawDialog();}catch(e){const conflict=e?.conflict||e?.status===409||/修订冲突|场景已被其他|导入场景修订号/.test(String(e?.message||''));if(conflict)importAttempts.delete(job.id);ready.set(job.id,job);status('生成完成，导入失败：'+e.message+'。可在历史记录中重试',true);}finally{importing.delete(job.id);if(!disposed){update();drawDialog();}}}
 async function poll(){
  if(disposed||polling||!host.listSceneJobs||host.isSceneActive?.()===false)return;
  polling=true;
  try{
   const result=await host.listSceneJobs();if(disposed||host.isSceneActive?.()===false)return;
   const changed=JSON.stringify(jobs)!==JSON.stringify(result);jobs=result;let discovered=false;
   for(const id of getScene().appliedDrafts||[]){handled.add(id);ready.delete(id);}
   for(const job of jobs){
    if(uncertain?.requestId===job.requestId)uncertain=null;
    if(job.status==='running'){
     if(!auto.has(job.requestId))auto.set(job.requestId,{recovered:true});
     status((auto.get(job.requestId)?.recovered?'正在生成场景，完成后可查看结果并导入':job.message||'正在生成场景')+' · 已等待 '+Math.max(0,Math.floor((Date.now()-job.createdAt)/1000))+' 秒',false,true);continue;
    }
    if(handled.has(job.id)){auto.delete(job.requestId);continue;}
    const pending=auto.get(job.requestId);auto.delete(job.requestId);
    if(job.status==='error'){if(!reportedErrors.has(job.id)){reportedErrors.add(job.id);status(job.message||'场景生成失败，请重试',true);}continue;}
    // Completed jobs may be first seen after reopening. Make them discoverable,
    // without unexpectedly replacing edits or repeating an intentionally undone import.
    if(!pending||pending.recovered){if(!ready.has(job.id))discovered=true;ready.set(job.id,job);continue;}
    if(job.mode==='replace'&&pending.snapshot!==JSON.stringify(getScene())){ready.set(job.id,job);status('生成期间场景已修改，结果已保留，请查看结果后导入');continue;}
    await applyJob(job);
    if(!ready.has(job.id)){if(textarea.value===pending.prompt)textarea.value='';if(fileToken===pending.fileToken){image=null;imageName='';}}
   }
   if(discovered&&ready.size&&!jobs.some(j=>j.status==='running'))status('有 '+ready.size+' 份生成结果待导入，请点击“查看结果”');
   update();if(changed)drawDialog();
  }catch(e){if(!disposed)status('进度读取失败：'+e.message+'；正在重新连接',true);}
  finally{polling=false;}
 }
 async function submit(applyMode='insert'){
  if(disabled())return;const text=textarea.value.trim();if(!text&&!image)return;
  const payload={mode:applyMode,prompt:text,image},signature=JSON.stringify(payload);
  const requestId=uncertain?.signature===signature?uncertain.requestId:crypto.randomUUID();
  uncertain={requestId,signature};submitting=true;
  auto.set(requestId,{snapshot:JSON.stringify(getScene()),prompt:textarea.value,fileToken});
  status('正在提交场景生成请求…');update();drawDialog();
  try{
   await host.generateScene({requestId,...payload});if(disposed)return;uncertain=null;
   status('正在生成场景，完成后将导入导演台');await poll();
  }catch(e){if(!disposed){
   if(e?.status>=400&&e.status<500&&e.status!==408){uncertain=null;auto.delete(requestId);status('提交失败：'+e.message,true);}
   else{status('提交结果待确认：'+e.message+'；正在查询任务，请勿重复提交',true);await poll();}
  }}finally{submitting=false;if(!disposed){update();drawDialog();}}
 }
 prompt.addEventListener('submit',e=>{e.preventDefault();e.stopPropagation();void submit();});prompt.addEventListener('input',update);prompt.addEventListener('keydown',e=>{e.stopPropagation();if(e.key==='Enter'&&!e.shiftKey&&!(window.imeKey?window.imeKey(e):e.isComposing||e.keyCode===229)){e.preventDefault();void submit();}});prompt.addEventListener('click',e=>{e.stopPropagation();if(e.target.closest('[data-history]')){dialogTab='history';open();}if(e.target.closest('[data-attach]')){if(host.attachmentDialog)open();else fileInput.click();}if(e.target.closest('[data-remove]')){++fileToken;choosing=false;image=null;imageName='';fileInput.value='';update();drawDialog();}});fileInput.addEventListener('change',()=>void choose(fileInput.files[0]));
 update();void restoreReference();void poll();timer=setInterval(()=>void poll(),3000);
 return {open,destroy(){disposed=true;++fileToken;clearInterval(timer);dialog?.remove();prompt.remove();}};
}
