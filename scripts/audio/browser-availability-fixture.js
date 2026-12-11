(() => {
  const nativeFetch=window.fetch.bind(window);
  const saved=JSON.parse(sessionStorage.getItem('audio-menu-fixture')||'null');
  const state=window.audioMenuFixture=saved||{available:null,jobs:[],posts:0};
  state.waiters=[];
  state.persist=()=>sessionStorage.setItem('audio-menu-fixture',JSON.stringify({available:state.available,jobs:state.jobs,posts:state.posts}));
  state.resolve=available=>{state.available=available;state.persist();for(const done of state.waiters.splice(0))done()};
  window.fetch=async(input,init)=>{
    const url=new URL(typeof input==='string'?input:input.url,location.href);
    if(!url.pathname.endsWith('/audio-separation'))return nativeFetch(input,init);
    const method=init?.method||'GET';
    if(state.available===null)await new Promise(done=>state.waiters.push(done));
    let body={available:state.available,jobs:state.jobs};
    if(method==='POST'){
      const payload=JSON.parse(init.body);state.posts++;
      const job={...payload,id:'browser-audio-job',filmId:url.pathname.split('/')[3],status:'running'};
      state.jobs.push(job);state.persist();body={job};
    }
    return new Response(JSON.stringify(body),{status:method==='POST'?202:200,headers:{'content-type':'application/json'}});
  };
})();
