(async()=>{
 const check=(b,m)=>{if(!b)throw Error(m)},wait=ms=>new Promise(r=>setTimeout(r,ms));
 const bar=document.querySelector('#nbar');check(bar&&getComputedStyle(bar).display!=='none','video toolbar visible');
 const hover=key=>bar.querySelector('[data-vb="'+key+'"]').dispatchEvent(new PointerEvent('pointerover',{bubbles:true,pointerType:'mouse'}));
 hover('breakdown');await wait(100);check(document.querySelectorAll('#menu button').length===4,'four breakdown tools');check(document.querySelector('[data-video-tool="cut"]'),'trim entry');check(document.querySelector('[data-video-tool="vcrop"]'),'crop entry');
 document.querySelector('[data-video-tool="cut"]').click();await wait(200);check(getComputedStyle(document.querySelector('#vclip')).display!=='none','trim opens from submenu');document.querySelector('[data-vc="cancel"]').click();
 hover('breakdown');await wait(100);document.querySelector('[data-video-tool="vcrop"]').click();await wait(200);check(getComputedStyle(document.querySelector('#vcrop')).display!=='none','crop opens from submenu');document.querySelector('[data-vp="exit"]').click();check(document.querySelectorAll('.node').length===1,'cancel editing preserves source');
 const splitRequests=[],originalFetch=window.fetch;window.fetch=async(...args)=>{if(String(args[0]).includes('/edit/'))splitRequests.push(String(args[0]));return originalFetch(...args)};
 hover('asplit');await wait(100);const started=performance.now();check(document.querySelectorAll('#menu button').length===3,'three audio tools');document.querySelector('[data-video-tool="asplit"]').click();
 for(let i=0;i<100&&document.querySelectorAll('.node').length<3;i++)await wait(200);check(document.querySelectorAll('.node').length===3,'split produces two nodes');
 check(document.body.innerText.includes('_音轨'),'audio node rendered');
 window.fetch=originalFetch;return JSON.stringify({ok:true,splitMs:Math.round(performance.now()-started),splitRequests});
})().catch(e=>JSON.stringify({error:e.message,stack:e.stack}))
