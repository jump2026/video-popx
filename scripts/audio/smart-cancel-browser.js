(async()=>{
 const wait=ms=>new Promise(r=>setTimeout(r,ms));
 const count=G().nodes.length;
 const pending=startSmartAudioCut(nodeById('audio-test'));
 document.querySelector('.tst.hold .tst-close').click();
 await pending;await wait(500);
 if(G().nodes.length!==count||smartAudioWorker)throw Error('cancel did not stop analysis');
 const {editAudioInBrowser}=await import('/director/media-separation.js');
 const controller=new AbortController();
 const cut=editAudioInBrowser('/media/'+nodeById('audio-test').params.path,{op:'trim',groups:[[[0,1]]]},controller.signal);
 await wait(0);controller.abort();
 try{await cut;throw Error('cut cancellation ignored');}catch(e){if(e.name!=='AbortError')throw e;}
 if(G().nodes.length!==count)throw Error('cancel created output');
 return 'cancel verified';
})()
