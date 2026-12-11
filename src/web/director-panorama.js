const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const pending=status=>['running','pending','queued','unknown'].includes(status);
export function createPanoramaController({host,getScene,change,popup,getModal,status,isClosed,isWritable}){
 let disposed=false,submitting=false,polling=false,timer=null,selection=0,items=[],requestedSource=null;
 const live=()=>!disposed&&!isClosed();
 const same=sheet=>live()&&getModal()===sheet;
 const select=async item=>{if(!isWritable())return;const version=++selection;const linked=host.linkPanorama?await host.linkPanorama(item):item;if(!live()||version!==selection||!isWritable())return;change(()=>{getScene().environment.panorama=linked.path;getScene().environment.panoramaSource=linked.id||null;});status('全景图已选择，正在加载背景，请保存场景');};
 async function clear(){if(!isWritable())return;const version=++selection,source=getScene().environment.panoramaSource;if(host.unlinkPanorama)await host.unlinkPanorama(source);if(!live()||version!==selection||!isWritable())return;change(()=>{getScene().environment.panorama=null;getScene().environment.panoramaSource=null;});status('已取消全景连接，图片和生成任务保留在画布');}
 async function refresh(){
  if(!live()||polling||!host.listPanoramas)return;polling=true;
  try{
   const result=await host.listPanoramas();if(!live())return;items=result;if(requestedSource){if(requestedSource.version!==selection)requestedSource=null;else if(isWritable()){const source=requestedSource.id;requestedSource=null;change(()=>getScene().environment.panoramaSource=source);}}
   const source=getScene().environment.panoramaSource,item=items.find(x=>x.id===source);
   if(item?.path&&!pending(item.status)&&item.status!=='failed'&&item.path!==getScene().environment.panorama&&isWritable()){
    change(()=>getScene().environment.panorama=item.path);status('全景生成完成，正在加载背景，请保存场景');
   }else if(item?.status==='failed')status('全景生成失败：'+(item.message||'请在历史记录查看任务'),true);
   const indicator=getModal()?.querySelector('[data-pano-task]');if(indicator&&item&&indicator.dataset.panoTask===source)indicator.textContent=item.path&&!pending(item.status)?((window.popT?window.popT("workflow:backgroundUpdated"):"生成完成，背景已更新")):item.status==='failed'?'生成失败：'+item.message:pending(item.status)?((window.popT?window.popT("workflow:generationContinues"):"正在生成，关闭弹窗后任务继续")):((window.popT?window.popT("workflow:notStarted"):"尚未开始，请在画布确认任务状态"));
  }catch(error){if(live())status('全景任务暂时无法同步：'+error.message,true);}finally{polling=false;}
 }
 async function history(scope='current',ascending=false){
  popup('生成历史','<p class="dc-hint">正在读取图片与生成任务…</p>');const sheet=getModal();
  try{
   const result=host.listPanoramaHistory?await host.listPanoramaHistory(scope):host.listPanoramas?await host.listPanoramas():(host.references||[]);if(!same(sheet))return;result.sort((a,b)=>((a.createdAt||0)-(b.createdAt||0))*(ascending?1:-1));let selectedIndex=null;
   const content='<div class="dc-pano-history-toolbar"><div><button data-pano-scope="current" aria-pressed="'+(scope==='current')+("\">" + (window.popH?window.popH("workflow:thisCanvas"):"本画布") + "</button><button data-pano-scope=\"all\" aria-pressed=\"")+(scope==='all')+(("\">" + (window.popH?window.popH("workflow:allCanvases"):"全部画布") + "</button><span>") + (window.popH?window.popH("workbench:image"):"图片") + " ")+result.filter(i=>i.path).length+'</span></div><button data-pano-order>'+ (ascending?'时间正序':'时间倒序')+'</button><label>缩略图大小<input type="range" data-pano-density min="96" max="224" value="144" step="8"></label></div><div class="dc-pano-history-grid">'+(result.length?result.map((item,i)=>(item.createdAt&&(!i||new Date(item.createdAt).toDateString()!==new Date(result[i-1].createdAt).toDateString())?'<div class="dc-pano-history-date">'+new Date(item.createdAt).toLocaleDateString()+'</div>':'')+'<button data-pano-pick="'+i+'" aria-pressed="false" aria-label="'+escape(item.name)+'" '+(!item.path||pending(item.status)||item.status==='failed'?'disabled':'')+'>'+(item.path?'<img loading="lazy" src="'+escape(host.media(item.path))+'" alt="'+escape(item.name)+'">':'<span>'+escape(pending(item.status)?'生成中':item.message||'尚未生成')+'</span>')+'</button>').join(''):'<p class="dc-hint">暂无图片</p>')+'</div>';
   popup('生成历史',content,("<button data-pano-confirm class=\"dc-primary\" disabled>" + (window.popH?window.popH("workflow:confirmSelection"):"确认选择") + "</button>"));const current=getModal();current.classList.add('dc-pano-history');const confirm=current.querySelector('[data-pano-confirm]');current.querySelector('[data-action=dismiss]').textContent=((window.popT?window.popT("workbench:cancel"):"取消"));
   for(const button of current.querySelectorAll('[data-pano-scope]'))button.onclick=()=>void history(button.dataset.panoScope,ascending);current.querySelector('[data-pano-order]').onclick=()=>void history(scope,!ascending);
   for(const button of current.querySelectorAll('[data-pano-pick]'))button.onclick=()=>{selectedIndex=Number(button.dataset.panoPick);for(const entry of current.querySelectorAll('[data-pano-pick]'))entry.setAttribute('aria-pressed',String(entry===button));confirm.disabled=!isWritable();};
   current.querySelector('[data-pano-density]').oninput=e=>current.querySelector('.dc-pano-history-grid').style.setProperty('--pano-thumb',e.target.value+'px');
   confirm.onclick=async()=>{if(selectedIndex===null||confirm.disabled||!isWritable())return;confirm.disabled=true;try{await select(result[selectedIndex]);if(same(current))current.querySelector('[data-action=dismiss]')?.click();}catch(error){if(same(current)){confirm.disabled=false;status(error.message,true);}}};
  }catch(error){if(same(sheet))popup('读取失败','<p class="dc-error">'+escape(error.message)+'</p>');}
 }
 async function generate(){
  if(!isWritable())return;
  const models=(host.panoramaModels?.()||[]).slice().sort((a,b)=>Number(!!b.takesImage)-Number(!!a.takesImage));
  if(!models.length||!host.createPanorama||!host.quotePanorama){popup('AI 生成全景','<p class="dc-hint">当前没有支持 2:1 全景画幅的可用模型，请使用本地上传或历史图片。</p>');return;}
  popup('AI生成',("<button type=\"button\" class=\"dc-pano-upload\" data-pano-upload><span>＋</span>上传图片</button><input type=\"file\" data-pano-file accept=\"image/png,image/jpeg,image/webp\" hidden><details class=\"dc-pano-options\"><summary>生成设置</summary><label class=\"dc-field\">场景描述<textarea data-pano-prompt maxlength=\"2000\" rows=\"4\" placeholder=\"描述场景、光线与空间布局\"></textarea></label><label class=\"dc-field\">" + (window.popH?window.popH("workbench:model"):"模型") + "<select data-pano-model>")+models.map(m=>'<option value="'+escape(m.id)+'">'+escape(m.name)+'</option>').join('')+("</select></label><label class=\"dc-field\">" + (window.popH?window.popH("workbench:quality"):"清晰度") + ("<select data-pano-quality></select></label><label class=\"dc-field\">" + (window.popH?window.popH("workflow:referenceImage"):"参考图") + "<select data-pano-source><option value=\"\">不使用参考图</option></select></label></details><p class=\"dc-hint\">退出不影响生成，结果在历史记录里</p><p data-pano-quote class=\"dc-hint\" aria-live=\"polite\">正在计算价格…</p><p data-pano-task class=\"dc-hint\" aria-live=\"polite\"></p>")),'<button data-pano-generate class="dc-primary" disabled>生成全景</button>');
  const sheet=getModal(),field=name=>sheet.querySelector('[data-pano-'+name+']'),submit=field('generate');sheet.classList.add('dc-pano-generate');let quote=null,quoteSequence=0,uploading=false,uploadSequence=0;const referenceItems=new Map();
  const input=()=>({model:field('model').value,quality:field('quality').value,sourceId:field('source').value||null,prompt:field('prompt').value.trim()});
  const ready=()=>{submit.disabled=submitting||uploading||!quote||(!input().prompt&&!input().sourceId);};
  async function price(){
   const seq=++quoteSequence;quote=null;ready();field('quote').textContent='正在计算价格…';
   try{const result=await host.quotePanorama(input());if(!same(sheet)||seq!==quoteSequence)return;if(!result||!Number.isFinite(result.points)||result.points<0)throw Error('当前无法报价，请重新选择模型');quote=result;field('quote').textContent='预计 '+result.points+' 点，实际以任务结算为准';}
   catch(error){if(same(sheet)&&seq===quoteSequence)field('quote').textContent=error.message;}
   if(same(sheet)&&seq===quoteSequence)ready();
  }
  function modelChanged(){const model=models.find(m=>m.id===field('model').value);field('quality').innerHTML=model.qualities.length?model.qualities.map(q=>'<option value="'+escape(q)+'">'+escape(q)+'</option>').join(''):'<option value="">模型默认</option>';if(model.qualities.includes('2K'))field('quality').value='2K';field('source').disabled=!model.takesImage;if(!model.takesImage){field('source').value='';field('upload').innerHTML='<span>＋</span>上传图片';}price();}
  const upload=field('upload'),fileInput=field('file');
  async function chooseReference(file){
   if(!file||submitting||!isWritable())return;
   if(!models.some(m=>m.takesImage)){field('task').textContent=((window.popT?window.popT("workflow:referenceImageUnsupported"):"当前模型不支持参考图片，请选择可用的图片模型"));return;}
   if(!['image/png','image/jpeg','image/webp'].includes(file.type)||file.size>20*1024*1024){field('task').textContent=((window.popT?window.popT("workflow:referenceImageTypes"):"请选择20 MB以内的 PNG、JPEG 或 WebP 图片"));return;}
   const version=++uploadSequence;uploading=true;ready();upload.disabled=true;field('task').textContent='正在上传参考图片…';
   try{
    if(!host.uploadPanoramaReference)throw Error('当前入口不支持上传参考图片');
    const item=await host.uploadPanoramaReference(file);if(!same(sheet)||version!==uploadSequence)return;
    referenceItems.set(item.id,item);const option=document.createElement('option');option.value=item.id;option.textContent=item.name;field('source').append(option);field('source').value=item.id;
    const model=models.find(m=>m.id===field('model').value);if(!model.takesImage){const compatible=models.find(m=>m.takesImage);if(!compatible)throw Error('当前模型不支持参考图片');field('model').value=compatible.id;modelChanged();}
    upload.innerHTML='<img alt="全景参考图片" src="'+escape(host.media(item.path))+'"><span>更换图片</span>';field('task').textContent='';await price();
   }catch(error){if(same(sheet))field('task').textContent=error.message;}
   finally{if(same(sheet)&&version===uploadSequence){uploading=false;upload.disabled=false;fileInput.value='';ready();}}
  }
  upload.onclick=()=>fileInput.click();fileInput.onchange=()=>void chooseReference(fileInput.files[0]);
  upload.ondragover=e=>{e.preventDefault();e.stopPropagation();};upload.ondrop=e=>{e.preventDefault();e.stopPropagation();void chooseReference(e.dataTransfer.files[0]);};
  field('model').onchange=modelChanged;field('quality').onchange=price;field('source').onchange=()=>{const item=referenceItems.get(field('source').value);upload.innerHTML=item?'<img alt="全景参考图片" src="'+escape(host.media(item.path))+'"><span>更换图片</span>':'<span>＋</span>上传图片';price();};field('prompt').oninput=ready;modelChanged();
  if(host.listPanoramas)host.listPanoramas().then(result=>{if(!same(sheet))return;items=result;if(uploadSequence)return;for(const item of result)referenceItems.set(item.id,item);field('source').innerHTML='<option value="">不使用参考图</option>'+items.filter(x=>x.path&&!pending(x.status)).map(x=>'<option value="'+escape(x.id)+'">'+escape(x.name)+'</option>').join('');}).catch(error=>{if(same(sheet))field('task').textContent='参考图暂时无法读取：'+error.message;});
  submit.onclick=async()=>{
   if(submit.disabled||submitting||!isWritable())return;submitting=true;ready();let submitted=false;const version=++selection,request={...input(),id:crypto.randomUUID()};field('task').textContent='正在提交生成任务…';
   for(const control of sheet.querySelectorAll('input,select,textarea'))control.disabled=true;
   try{const result=await host.createPanorama(request);submitted=true;if(!live())return;if(version===selection)requestedSource={id:result.id,version};if(same(sheet)){field('task').dataset.panoTask=result.id;field('task').textContent=result.message||((window.popT?window.popT("workflow:generationContinues"):"正在生成，关闭弹窗后任务继续"));submit.textContent='任务已提交';}if(result.message)status(result.message,true);await refresh();}
   catch(error){if(same(sheet)){field('task').textContent=error.message;submit.textContent='重新提交';for(const control of sheet.querySelectorAll('input,select,textarea'))control.disabled=false;field('source').disabled=!models.find(m=>m.id===field('model').value).takesImage;await price();}}
   finally{submitting=false;if(same(sheet)){if(submitted)submit.disabled=true;else ready();}}
  };
 }
 return {generate,history,select,clear,selectionChanged(){selection++;},start(){if(host.listPanoramas){refresh();timer=setInterval(()=>{const source=getScene().environment.panoramaSource;if(requestedSource||items.some(x=>x.owned&&pending(x.status))||(source&&!items.some(x=>x.id===source&&x.path)))refresh();},4000);}},dispose(){disposed=true;clearInterval(timer);selection++;}};
}
