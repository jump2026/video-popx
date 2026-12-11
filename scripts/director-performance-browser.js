(async()=>{
 const T=await import('/director/three.module.js'),wait=ms=>new Promise(r=>setTimeout(r,ms)),check=(v,m)=>{if(!v)throw Error(m)};
 const originalWorld=T.Object3D.prototype.updateMatrixWorld,originalBone=T.Skeleton.prototype.update,originalBefore=T.Object3D.prototype.onBeforeRender;
 let matrices=0,bones=0,draws=0,renderer;
 T.Object3D.prototype.updateMatrixWorld=function(...args){matrices++;return originalWorld.apply(this,args)};
 T.Skeleton.prototype.update=function(...args){bones++;return originalBone.apply(this,args)};
 T.Object3D.prototype.onBeforeRender=function(...args){renderer=args[0];draws++;return originalBefore.apply(this,args)};
 const original=dc.getScene(),actor=original.objects.find(o=>o.kind==='character'),camera=original.objects.find(o=>o.kind==='camera'),results=[];
 try{
 for(const count of [2,10,30]){
  dc.destroy();const fixture=structuredClone(original);fixture.objects=[camera,...Array.from({length:count},(_,i)=>({...structuredClone(actor),id:'perf-'+i,position:[(i%6-2.5)*1.3,0,Math.floor(i/6)*1.5]}))];
  dc=await (await import('/director/editor.js')).openDirector({...host,scene:fixture});
  for(let i=0;i<200&&document.querySelector('#director').dataset.modelsLoading!=='false';i++)await wait(100);
  check(document.querySelector('#director').dataset.modelsLoading==='false','models loaded');await wait(1200);
  matrices=0;bones=0;draws=0;let frames=0,start=performance.now(),running=true;const frame=()=>{if(running){frames++;requestAnimationFrame(frame)}};requestAnimationFrame(frame);await wait(1600);running=false;
  const idle={elapsed:Math.round(performance.now()-start),matrices,bones,draws,raf:frames,sampled:frames>0};if(!document.querySelector('#director')?.classList.contains('timeline'))document.querySelector('[data-action=timeline]').click();document.querySelector('[data-action=dismiss]')?.click();matrices=0;bones=0;draws=0;const measureStart=performance.now();for(let i=0;i<4;i++){const input=document.querySelector('[data-time]');input.value=String(i*.1);input.dispatchEvent(new Event('change',{bubbles:true}));}const interaction={matrices,bones,draws,cpuMs:Math.round((performance.now()-measureStart)*100)/100};
  check(interaction.matrices<1200,'static rig traversal stays bounded at '+count+' actors');if(idle.sampled)check(idle.draws===0&&idle.matrices===0,'settled scene does not redraw at '+count+' actors');
  results.push({idle,interaction,count,lastFrameTriangles:renderer.info.render.triangles,lastFrameCalls:renderer.info.render.calls,context:renderer.getContext().getContextAttributes()});
 }
 check(!errors.length,errors.join(';'));return JSON.stringify({ok:true,results});
 }finally{T.Object3D.prototype.updateMatrixWorld=originalWorld;T.Skeleton.prototype.update=originalBone;T.Object3D.prototype.onBeforeRender=originalBefore;}
})().catch(e=>JSON.stringify({error:e.message}))
