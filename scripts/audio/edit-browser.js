(async()=>{
 const wait=ms=>new Promise(r=>setTimeout(r,ms)),check=(b,m)=>{if(!b)throw Error(m)};
 const select=()=>{selN=new Set(['audio-test']);selE.clear();markSel();syncNbar();};select();
 check(document.querySelector('#nbar').innerText.includes('智能切分'),'audio toolbar present');
 const toolbar=document.querySelector('#nbar').getBoundingClientRect();check(Math.round(toolbar.height)===45,'audio toolbar height');
 const replace=document.querySelector('[data-audio-replace="audio-test"]');check(replace&&getComputedStyle(replace).opacity==='1','selected audio exposes replace action');
 replace.click();await wait(50);const replaceMenu=document.querySelector('.ae-replace-menu');check(replaceMenu&&replaceMenu.innerText.includes('本地上传')&&replaceMenu.innerText.includes('选择生成历史'),'replace menu options');replaceMenu.remove();
 const click=key=>document.querySelector('#nbar [data-vb="audio-'+key+'"]').click();
 click('trim');await wait(500);check(document.querySelector('.ae-range'),'wave selection');
 document.querySelector('.ae-close').click();await wait(100);check(!document.querySelector('.ae-range'),'cancel removes selection');check(G().nodes.length===1,'cancel preserves node count');
 const start=performance.now();click('trim');await wait(250);document.querySelector('.ae-confirm').click();
 for(let i=0;i<100&&G().nodes.length<2;i++)await wait(100);check(G().nodes.length===2,'trim created audio');
 select();click('speed');await wait(300);const speed=document.querySelector('[aria-label="输入变速倍率"]');speed.value='2.00x';speed.dispatchEvent(new Event('change',{bubbles:true}));document.querySelector('.ae-confirm').click();
 for(let i=0;i<100&&G().nodes.length<3;i++)await wait(100);check(G().nodes.length===3,'speed created audio');
 select();click('custom');await wait(300);const custom=document.querySelector('.ae-panel'),description=custom.querySelector('textarea'),confirm=custom.querySelector('.ae-confirm');check(Math.round(custom.getBoundingClientRect().width)===400&&Math.round(custom.getBoundingClientRect().height)===240,'custom dialog geometry');check(confirm.disabled,'empty custom request disabled');description.value='分别截取0-1秒和2-3秒';description.dispatchEvent(new Event('input',{bubbles:true}));check(!confirm.disabled,'custom request enables confirm');confirm.click();
 for(let i=0;i<100&&G().nodes.length<5;i++)await wait(100);check(G().nodes.length===5,'custom produces two clips');
 select();document.querySelector('[data-audio-replace="audio-test"]').click();await wait(50);document.querySelector('.ae-replace-menu [data-choice="history"]').click();await wait(300);
 const history=document.querySelector('.ae-history'),radio=history?.querySelector('input[type=radio]');check(history&&radio,'generated audio history opens');radio.checked=true;radio.dispatchEvent(new Event('change',{bubbles:true}));const choose=history.querySelector('[data-confirm]');check(!choose.disabled,'history selection enables confirm');choose.click();
 for(let i=0;i<50&&G().nodes.find(n=>n.id==='audio-test').params.path==='source.wav';i++)await wait(100);check(G().nodes.find(n=>n.id==='audio-test').params.path!=='source.wav','history replaces source node');
 return JSON.stringify({ok:true,ms:Math.round(performance.now()-start),sourcePath:G().nodes.find(n=>n.id==='audio-test').params.path,outputs:G().nodes.filter(n=>n.id!=='audio-test').map(n=>({name:n.name,path:n.params.path,seconds:n.data.seconds,location:n.data.processingLocation}))});
})().catch(e=>JSON.stringify({error:e.message,stack:e.stack}))
