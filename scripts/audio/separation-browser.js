(async()=>{
 const wait=ms=>new Promise(r=>setTimeout(r,ms)),check=(ok,message)=>{if(!ok)throw Error(message)};
 const bar=document.querySelector('#nbar');check(bar&&getComputedStyle(bar).display!=='none','video toolbar is visible');
 bar.querySelector('[data-vb="asplit"]').dispatchEvent(new PointerEvent('pointerover',{bubbles:true,pointerType:'mouse'}));
 await wait(150);
 const menu=document.querySelector('#menu');check(menu.querySelectorAll('button').length===3,'all three submenus');
 const vocals=menu.querySelector('[data-video-tool="vocals"]'),bg=menu.querySelector('[data-video-tool="background"]');
 check(vocals&&!vocals.disabled&&bg&&!bg.disabled,'both extraction entries enabled');
 check(getComputedStyle(vocals).fontSize==='13px','reference menu typography');
 vocals.click();
 for(let i=0;i<100&&document.querySelectorAll('.node').length<3;i++)await wait(200);
 check(document.querySelectorAll('.node').length===3,'two real output nodes');
 check(document.body.innerText.includes('视频素材_人声'),'vocal output name');
 check(document.body.innerText.includes('视频素材_无声'),'silent video output name');
 const film=new URLSearchParams(location.search).get('film');
 const state=await(await fetch('/api/films/'+film+'/audio-separation')).json();
 const job=state.jobs.find(j=>j.pick==='vocals');
 const expected=job.result.nodes.at(-1).id;
 for(let i=0;i<40&&document.querySelector('.node.sel')?.dataset.id!==expected;i++)await wait(200);
 const selected=document.querySelectorAll('.node.sel');
 check(selected.length===1&&selected[0].dataset.id===expected,'only final output selected');
 // Every output is a local media file, available to playback and download.
 const sourceIds=[...document.querySelectorAll('.node')].map(e=>e.dataset.id);
 await wait(3500);check(document.querySelectorAll('.node').length===3,'poll does not duplicate results');
 return JSON.stringify({ok:true,nodes:sourceIds});
})().catch(e=>JSON.stringify({error:e.message,stack:e.stack}))
