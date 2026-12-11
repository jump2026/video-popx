window.candidateEvidence = {};
window.candidateCheck = (() => {
  const assert=(ok,msg)=>{if(!ok)throw Error(msg)},pause=ms=>new Promise(r=>setTimeout(r,ms));
  const host=(id='mj-candidates')=>document.querySelector('#nodes [data-id="'+id+'"]');
  const layer=(i,id)=>host(id).querySelector('[data-candidate="'+i+'"]');
  const order=id=>[...host(id).querySelectorAll('.cand-layer')].map(el=>Number(el.dataset.candidate));
  const snap=id=>[...host(id).querySelectorAll('.cand-layer')].map(el=>({index:Number(el.dataset.candidate),transform:getComputedStyle(el).transform,current:el.classList.contains('current'),rect:[el.getBoundingClientRect().x,el.getBoundingClientRect().y],text:el.innerText}));
  const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
  const nativeFetch=window.fetch;let requests=0,fail=false;
  window.fetch=async(input,init)=>{if(String(input).includes('/candidates/')&&String(input).includes('/select')){requests++;await pause(80);if(fail)return new Response(JSON.stringify({error:'fixture selection failure'}),{status:400,headers:{'Content-Type':'application/json'}})}return nativeFetch(input,init)};
  cam.k=.71272;cam.x=389.7;cam.y=316.888;applyCam();
  const r=host().getBoundingClientRect();cam.x+=389.7-r.x;cam.y+=316.888-r.y;applyCam();
  candidateEvidence.closed=snap();
  return {
    async open(){
      const images=[...host().querySelectorAll('img')];host().querySelector('.cand-count').click();await pause(60);
      assert(host().classList.contains('cand-open'),'expand did not open');assert(images.every(im=>host().contains(im)),'expand reloaded image elements');
      const v=snap();assert(v[1].rect[1]<v[0].rect[1]-200,'candidate not above');assert(v[3].rect[0]>v[0].rect[0]+400,'candidate not to right');
      assert(!getComputedStyle(layer(1)).transition.includes('transform'),'unobserved sliding animation');
      candidateEvidence.open=v;return 'open passed';
    },
    hover(){const s=getComputedStyle(layer(0).querySelector('img')).transform;assert(matchMedia('(prefers-reduced-motion: reduce)').matches||s.startsWith('matrix(1.02'),'hover image must scale 1.02');candidateEvidence.hover=s;return 'hover passed'},
    async swap(){
      const before=snap(),images=[...host().querySelectorAll('img')],start=performance.now();
      layer(3).querySelector('[data-act=cand-select]').click();await pause(30);
      assert(same(order(),[3,1,2,0]),'only main and chosen candidate may exchange');
      assert(images.every(im=>host().contains(im)),'main selection discarded decoded images');
      assert(layer(0).classList.contains('current'),'roles changed before settling');
      const during=snap();for(const i of [1,2])assert(same(before.find(x=>x.index===i).rect,during.find(x=>x.index===i).rect),'unselected candidates moved');
      layer(1).querySelector('[data-act=cand-select]').click();await pause(420);
      assert(requests===1,'repeat clicks made duplicate requests');assert(layer(3).classList.contains('current'),'new main role missing');assert(host().classList.contains('cand-open'),'selection collapsed stack');
      assert(!document.body.innerText.includes('已设为主图；'),'selection success should be quiet');
      candidateEvidence.swap={during,after:snap(),ms:Math.round(performance.now()-start)};
      await load();assert(same(order(),[3,1,2,0]),'server refresh lost two-slot order');return 'swap passed';
    },
    escape(){assert(host().classList.contains('cand-open'),'Escape must preserve expansion');return 'escape passed'},
    closed(){assert(!host().classList.contains('cand-open'),'outside click must collapse');candidateEvidence.closedAfter=snap();return 'outside passed'},
    async failureAndNiji(){
      host().querySelector('.cand-count').click();await pause(30);fail=true;
      layer(1).querySelector('[data-act=cand-select]').click();await pause(450);
      assert(same(order(),[3,1,2,0]),'failed save must roll back exact slots');assert(layer(3).classList.contains('current'),'failure lost saved main');
      assert(!candSwaps.size,'failed save left controls locked');fail=false;
      const id='niji-candidates';host(id).querySelector('.cand-count').click();await pause(30);
      layer(2,id).querySelector('[data-act=cand-select]').click();await pause(450);
      assert(same(order(id),[2,1,0,3]),'Niji did not swap only selected two slots');
      assert(layer(2,id).classList.contains('current'),'Niji main not saved');
      candidateEvidence.niji=snap(id);return 'failure and Niji passed';
    }
  };
})();
'candidate probe ready';
