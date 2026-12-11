(async()=>{
 const wait=ms=>new Promise(r=>setTimeout(r,ms));
 document.querySelector('#welcome .btn')?.click();
 const source=G().nodes.find(n=>n.type==='upload');if(!source)throw Error('source missing');
 selN=new Set([source.id]);renderCanvas();markSel();syncNbar();
 const anchor=document.querySelector('#nbar [data-vb="breakdown"]');if(!anchor)throw Error('menu missing');
 videoToolsMenu(source,anchor,'breakdown');
 const entry=document.querySelector('[data-video-tool="depth"]');if(!entry||entry.disabled)throw Error('depth disabled');
 const before=new Set(G().nodes.map(n=>n.id));entry.click();
 let target;
 for(let i=0;i<100;i++){await wait(100);target=G().nodes.find(n=>!before.has(n.id)&&n.data.isDepthMapRefOutput);if(target)break;}
 if(!target)throw Error('draft missing');
 selN=new Set([target.id]);renderCanvas();markSel();syncGbar();
 if(!document.querySelector('#gbar.depth-bar [data-depth-confirm]'))throw Error('panel missing');
 if(!document.querySelector('#gbar').textContent.includes('保持页面打开'))throw Error('local processing notice missing');
 document.querySelector('[data-depth-confirm]').click();
 for(let i=0;i<100&&!document.querySelector('[data-depth-cancel]');i++)await wait(100);
 const cancel=document.querySelector('[data-depth-cancel]');if(!cancel)throw Error('cancel unavailable');
 cancel.click();
 for(let i=0;i<100;i++){await wait(100);await pollDepthJobs();if(depthJobs.get(target.data.depthJobId)?.status==='cancelled')break;}
 if(depthJobs.get(target.data.depthJobId)?.status!=='cancelled')throw Error('cancel failed');
 if(depthLocalRuns.size)throw Error('worker still active after cancel');
 const {extractDepthInBrowser}=await import('/director/video-depth-client.js');
 let release;
 const holder=navigator.locks.request('popx-video-depth',()=>new Promise(r=>release=r));
 for(let i=0;i<30&&!release;i++)await wait(10);
 const controller=new AbortController();
 const queued=extractDepthInBrowser({id:'never-starts'},{signal:controller.signal}).then(()=>{throw Error('queued worker ran')},e=>{if(e.name!=='AbortError')throw e;});
 controller.abort();await queued;release();await holder;
 return JSON.stringify({ok:true,status:'cancelled',notice:true,workerStopped:true,queuedCancel:true});
})().catch(e=>JSON.stringify({error:e.message,stack:e.stack}))
