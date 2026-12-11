(async()=>{
  const check=(value,message)=>{if(!value)throw Error(message)};
  const wait=async(test)=>{for(let i=0;i<150;i++){if(test())return;await new Promise(r=>setTimeout(r,20))}throw Error('browser state timed out')};
  await welcomeGo();
  const n=G().nodes.find(n=>n.type==='upload');check(n,'source video missing');
  selN=new Set([n.id]);markSel();syncNbar();
  const open=()=>{const anchor=document.querySelector('#nbar [data-vb="asplit"]');check(anchor,'audio menu missing');videoToolsMenu(n,anchor,'asplit')};
  const stems=()=>[...document.querySelectorAll('#menu [data-audio-stem]')];
  const state=window.audioMenuFixture;
  if(!sessionStorage.getItem('audio-menu-phase')){
    open();check(stems().length===2&&stems().every(b=>b.disabled&&b.title.includes('正在检查')),'unchecked service must not be enabled');
    check(!document.querySelector('#menu [data-video-tool="asplit"]').disabled,'ordinary AV split must be independent');
    state.resolve(true);await wait(()=>stems().every(b=>!b.disabled));
    state.resolve(false);await pollAudioSplits();check(stems().every(b=>b.disabled&&b.title.includes('暂不可用')),'open menu must reflect unavailable service');
    stems()[0].click();check(state.posts===0,'disabled item must not submit');
    state.resolve(true);await pollAudioSplits();
    document.querySelector('#menu [data-audio-stem="vocals"]').click();await wait(()=>state.posts===1&&!audioSplitSubmitting.size);
    await startAudioSplit(n,'background');check(state.posts===1,'active source must not submit another stem task');
    const original=canvasId,created=await api('/films/'+filmId+'/canvases',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({name:'音频菜单隔离测试'})});
    switchCanvas(created.canvas.id);await wait(()=>!G().nodes.some(x=>x.id===n.id));await pollAudioSplits();
    check(audioSplitNotices.size===0,'other canvas must not retain source notice');
    switchCanvas(original);await wait(()=>G().nodes.some(x=>x.id===n.id));await pollAudioSplits();
    check(state.posts===1,'switching canvas must only query');
    sessionStorage.setItem('audio-menu-phase','refresh');return JSON.stringify({firstPass:true});
  }
  await wait(()=>!audioSplitPolling);await pollAudioSplits();open();
  check(state.posts===1,'refresh must not resubmit');check(audioSplitNotices.size===1,'refresh must restore exactly one running notice');
  check(stems().every(b=>!b.disabled),'available menu after refresh');
  await wait(()=>!audioSplitPolling);
  state.jobs[0].status='error';state.jobs[0].message='测试任务失败';state.persist();await pollAudioSplits();
  check(audioSplitNotices.size===0,'failure must close pending notice');
  await new Promise(r=>setTimeout(r,200));
  return JSON.stringify({ok:true,posts:state.posts,items:[...document.querySelectorAll('#menu button')].map(b=>({text:b.innerText,disabled:b.disabled})),overflow:document.querySelector('#menu').scrollWidth>document.querySelector('#menu').clientWidth});
})().catch(e=>JSON.stringify({error:e.message,stack:e.stack}));
