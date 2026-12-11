// 高斯地面：把场景里所有高斯对象的中心点算成一张逐格高度场，拖角色 / 道具、新建、画路径时沿它的起伏走。
// 这里只有纯数学，不碰 three：同一个文件既是页面里 import 的模块，也是建高度场用的 Worker（new Worker(本文件, {type:'module'})）。
export const GROUND_MAX_CENTERS=300000,GROUND_MAX_CELLS=180000,GROUND_CELL=.25;
export const GROUND_STATUS_TEXT={idle:'地面未检测',building:'地面检测中…',ready:'地面已就绪',failed:'地面检测失败'};

// 规则里的常数
const BIN_MIN=8,BIN_MAX=96,BIN_BUDGET=8e6,HIT_MIN=2,COUNT_CAP=65535;
const ROOF_SLACK=.4,SPIKE_LIMIT=2.5,SPIKE_QUORUM=4,HOLE_REACH=14,SOFT_KEEP=.45,SOFT_MIX=.55,SOFT_PASSES=2;
const clampTo=(v,lo,hi)=>Math.min(hi,Math.max(lo,v));
const RAY_REACH=260,RAY_REFINE=10;

function middleOf(list){
 if(!list.length)return 0;
 const sorted=Float64Array.from(list).sort(),half=sorted.length>>1;
 return sorted.length%2?sorted[half]:(sorted[half-1]+sorted[half])/2;
}
// 每点回调一次（跳过非有限值）
function eachCenter(centers,count,visit){
 for(let at=0,end=3*count;at<end;at+=3){
  const x=centers[at],y=centers[at+1],z=centers[at+2];
  if([x,y,z].every(Number.isFinite))visit(x,y,z);
 }
}
// 第 ring 圈（切比雪夫距离 = ring）的偏移，按行再按列排；顺带 1/距离² 的权
const ringCache=[];
function ringOffsets(ring){
 if(ringCache[ring])return ringCache[ring];
 const list=[];
 for(let dy=-ring;dy<=ring;dy++)for(let dx=-ring;dx<=ring;dx++)
  if(Math.max(Math.abs(dx),Math.abs(dy))===ring)list.push([dy,dx,1/(dy*dy+dx*dx)]);
 return ringCache[ring]=list;
}

// 一格竖直方向的箱子从上往下看：最上那段连续有点的箱子底下，再往下第一个有点的箱 = 地面；没有就取最低那箱
function columnFloor(hist,base,bins){
 let roof=-1,lowest=-1,under=-1,phase=0;
 for(let b=bins-1;b>=0;b--){
  const solid=hist[base+b]>=HIT_MIN;
  if(solid)lowest=b;
  if(phase===0){if(solid){roof=b;phase=1;}}
  else if(phase===1){if(!solid)phase=2;}
  else if(solid&&under<0)under=b;
 }
 return roof<0?null:{roof,lowest,floor:under>=0?under:lowest};
}

// centers：[x,y,z,x,y,z…]（世界坐标）。返回的格点在 (originX + col·cellSize, originZ + row·cellSize)。
export function buildHeightField(centers,{maxCells=GROUND_MAX_CELLS,preferredCellSize=GROUND_CELL,sourcePointCount}={}){
 const total=Math.floor((centers?.length||0)/3),lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity];let used=0;
 eachCenter(centers,total,(x,y,z)=>{
  used++;
  if(x<lo[0])lo[0]=x;if(x>hi[0])hi[0]=x;
  if(y<lo[1])lo[1]=y;if(y>hi[1])hi[1]=y;
  if(z<lo[2])lo[2]=z;if(z>hi[2])hi[2]=z;
 });
 if(used<3)throw Error('有效高斯中心不足 3 个');

 // 格子与竖直分箱
 const spanX=Math.max(hi[0]-lo[0],.001),spanY=Math.max(hi[1]-lo[1],.001),spanZ=Math.max(hi[2]-lo[2],.001);
 // 格宽：面积摊到最多 maxCells 格，但不比 preferredCellSize 细；格点数 = 跨度 / 格宽 向上取整再 +1，至少 2
 const size=Math.max(Math.sqrt(spanX*spanZ/maxCells),preferredCellSize),gridLines=span=>Math.max(2,1+Math.ceil(span/size));
 const cols=gridLines(spanX),rows=gridLines(spanZ),area=rows*cols;
 // 竖直分箱：高度 / 格宽 取整，夹在 8–96，且总箱数不超过预算
 const bins=Math.max(1,Math.min(Math.floor(BIN_BUDGET/area),clampTo(Math.round(spanY/size),BIN_MIN,BIN_MAX))),slab=spanY/bins;
 const hist=new Uint16Array(area*bins);
 eachCenter(centers,total,(x,y,z)=>{
  const col=Math.min(Math.floor((x-lo[0])/size),cols-1),row=Math.min(Math.floor((z-lo[2])/size),rows-1);
  const bin=clampTo(Math.floor((y-lo[1])/slab),0,bins-1),slot=bins*(row*cols+col)+bin;
  if(hist[slot]<COUNT_CAP)hist[slot]+=1;
 });

 // 逐格取地面
 const level=new Float32Array(area),state=new Uint8Array(area),floors=[],roofs=[],binMid=b=>lo[1]+slab*(b+.5);
 for(let cell=0;cell<area;cell++){
  const pick=columnFloor(hist,cell*bins,bins);if(!pick)continue;
  level[cell]=binMid(pick.floor);state[cell]=1;floors.push(binMid(pick.lowest));roofs.push(binMid(pick.roof));
 }
 // 太高的格作废：高过「底的中位数 + .4 × 竖直跨度的中位数」
 if(floors.length){
  const floorMid=middleOf(floors),spread=Math.max(middleOf(roofs)-floorMid,slab*2),limit=ROOF_SLACK*spread+floorMid;
  state.forEach((s,cell)=>{if(s===1&&level[cell]>limit)state[cell]=0;});
 }
 const inside=(row,col)=>row>=0&&col>=0&&row<rows&&col<cols;
 // 离群：逐格（行优先、原地改），周围 8 格里测到的不少于 4 个、和它们的中位数差超过 2.5 就换成中位数
 const around=ringOffsets(1);
 for(let cell=0;cell<area;cell++){
  if(state[cell]!==1)continue;
  const row=Math.floor(cell/cols),col=cell-row*cols,seen=[];
  for(const [dy,dx] of around){const r=row+dy,c=col+dx;if(inside(r,c)&&state[r*cols+c]===1)seen.push(level[r*cols+c]);}
  if(seen.length<SPIKE_QUORUM)continue;
  const typical=middleOf(seen);if(Math.abs(level[cell]-typical)>SPIKE_LIMIT)level[cell]=typical;
 }
 // 补洞：从近到远一圈圈找测到的格，第一圈有的就按 1/距离² 加权；14 圈都没有就用全部测到格的中位数
 const known=[];state.forEach((s,cell)=>{if(s===1)known.push(level[cell]);});
 const spare=middleOf(known);
 for(let cell=0;cell<area;cell++){
  if(state[cell]===1)continue;
  const row=Math.floor(cell/cols),col=cell-row*cols;let value=spare;
  for(let ring=1;ring<=HOLE_REACH;ring++){
   let acc=0,mass=0;
   for(const [dy,dx,w] of ringOffsets(ring)){const r=row+dy,c=col+dx;if(!inside(r,c)||state[r*cols+c]!==1)continue;acc+=level[r*cols+c]*w;mass+=w;}
   if(mass>0){value=acc/mass;break;}
  }
  level[cell]=value;state[cell]=2;
 }
 // 补出来的内部格抹两遍：新 = .45·旧 + .55·上下左右平均
 for(let pass=0;pass<SOFT_PASSES;pass++){
  const before=level.slice();
  for(let row=1;row<rows-1;row++)for(let col=1;col<cols-1;col++){
   const cell=row*cols+col;if(state[cell]!==2)continue;
   const around4=before[cell-1]+before[cell+1]+before[cell-cols]+before[cell+cols];
   level[cell]=SOFT_KEEP*before[cell]+SOFT_MIX*around4/4;
  }
 }
 return {originX:lo[0],originZ:lo[2],cellSize:size,cols,rows,heights:level,mask:state,binHeight:slab,sourcePointCount:sourcePointCount??total,sampledPointCount:used};
}
// 某点地面高：四个格点双线性插值；超出高度场范围或没有高度场 → null
export function groundHeightAt(field,x,z){
 if(!field||!Number.isFinite(x)||!Number.isFinite(z))return null;
 const u=(x-field.originX)/field.cellSize,v=(z-field.originZ)/field.cellSize,lastCol=field.cols-1,lastRow=field.rows-1;
 if(!(u>=0&&u<=lastCol&&v>=0&&v<=lastRow))return null;
 const col=Math.min(Math.floor(u),lastCol-1),row=Math.min(Math.floor(v),lastRow-1),fu=u-col,fv=v-row;
 const at=(r,c)=>field.heights[r*field.cols+c];
 const near=at(row,col)*(1-fu)+at(row,col+1)*fu,far=at(row+1,col)*(1-fu)+at(row+1,col+1)*fu;
 return near*(1-fv)+far*fv;
}
// 屏幕射线落地：从相机起每步 max(1.5 格, .45) 往前走，最远 260；上一步在地面上方、这一步到了地面或以下，就在这一段里二分 10 次
export function groundHitFromRay(field,origin,direction){
 if(!field)return null;
 const norm=Math.hypot(direction[0],direction[1],direction[2]);if(!(norm>0))return null;
 const unit=[direction[0]/norm,direction[1]/norm,direction[2]/norm];
 const along=t=>[origin[0]+unit[0]*t,origin[1]+unit[1]*t,origin[2]+unit[2]*t];
 const lift=p=>{const g=groundHeightAt(field,p[0],p[2]);return g===null?null:p[1]-g;};
 const settle=(above,below,fallback)=>{
  for(let k=0;k<RAY_REFINE;k++){const mid=(above+below)/2,gap=lift(along(mid));if(gap===null||gap>=0)above=mid;else below=mid;}
  const p=along((above+below)/2),g=groundHeightAt(field,p[0],p[2]);
  if(g!==null)return [p[0],g,p[2]];
  const end=along(below);return [end[0],groundHeightAt(field,end[0],end[2])??fallback,end[2]];
 };
 const stride=Math.max(1.5*field.cellSize,.45);let lastAbove=null;
 for(let t=0;t<=RAY_REACH+1e-9;t+=stride){
  const p=along(t),g=groundHeightAt(field,p[0],p[2]);
  if(g===null){lastAbove=null;continue;}
  const gap=p[1]-g;
  if(lastAbove!==null&&gap<=0)return settle(lastAbove,t,g);
  lastAbove=gap>=0?t:null;
 }
 return null;
}
// 碰撞面（调试）：隔 ceil(max(cols,rows)/220) 格取一个格点，测到的格青绿、补出来的格蓝
const DEBUG_SEEN=[.32,.95,.78],DEBUG_FILLED=[.3,.55,.95];
export function groundDebugSurface(field){
 const every=Math.max(1,Math.ceil(Math.max(field.cols,field.rows)/220));
 const pickCols=Array.from({length:Math.ceil(field.cols/every)},(_,i)=>i*every),pickRows=Array.from({length:Math.ceil(field.rows/every)},(_,i)=>i*every);
 const across=pickCols.length,down=pickRows.length,positions=new Float32Array(across*down*3),colors=new Float32Array(across*down*3);
 pickRows.forEach((row,i)=>pickCols.forEach((col,j)=>{
  const cell=row*field.cols+col,at=(i*across+j)*3;
  positions[at]=field.originX+col*field.cellSize;positions[at+1]=field.heights[cell];positions[at+2]=field.originZ+row*field.cellSize;
  colors.set(field.mask[cell]===1?DEBUG_SEEN:DEBUG_FILLED,at);
 }));
 const index=new Uint32Array(Math.max(0,(across-1)*(down-1)*6));let w=0;
 for(let i=0;i+1<down;i++)for(let j=0;j+1<across;j++){
  const tl=i*across+j,tr=tl+1,bl=tl+across,br=bl+1;
  index[w++]=tl;index[w++]=bl;index[w++]=tr;index[w++]=tr;index[w++]=bl;index[w++]=br;
 }
 return {positions,colors,index};
}
// 页面这边：作业号 + 防抖定时器 + 每次一个 Worker。重算一开始高度场就置空（这期间贴地全部失效），旧作业的结果一律丢掉。
// collect(stale) 返回世界坐标中心（Float32Array），stale() 为真时中途放弃；onChange(status) 在状态变的时候调。
export function createGaussianGround({collect,onChange,workerUrl=import.meta.url}){
 let status='idle',field=null,job=0,timer=0,worker=null,pending=null;
 const set=s=>{status=s;onChange?.(s);};
 const stop=()=>{clearTimeout(timer);timer=0;job++;worker?.terminate();worker=null;const p=pending;pending=null;p?.(Error('stale'));field=null;};
 function build(id,centers){return new Promise((resolve,reject)=>{
  let w;try{w=new Worker(workerUrl,{type:'module'});}catch{try{resolve(buildHeightField(centers));}catch(e){reject(e);}return;}
  worker=w;pending=reject;const done=()=>{if(worker===w)worker=null;if(pending===reject)pending=null;w.terminate();};
  w.onmessage=e=>{const m=e.data;if(m?.job!==id)return;done();if(m.type==='result')resolve(m.field);else reject(Error(m.message||'地面检测失败'));};
  w.onerror=e=>{e.preventDefault?.();done();reject(Error(e.message||'地面检测失败'));};
  w.postMessage({type:'build',job:id,centers,maxCells:GROUND_MAX_CELLS,preferredCellSize:GROUND_CELL},[centers.buffer]);
 });}
 async function run(id){
  try{const centers=await collect(()=>id!==job);if(id!==job)return;if(!centers||centers.length<9)throw Error('有效高斯中心不足 3 个');const result=await build(id,centers);if(id!==job)return;field=result;set('ready');}
  catch{if(id===job){field=null;set('failed');}}
 }
 return {
  get status(){return status;},get field(){return field;},
  height:(x,z)=>groundHeightAt(field,x,z),hit:(origin,direction)=>groundHitFromRay(field,origin,direction),
  request(delay=450){stop();const id=job;set('building');timer=setTimeout(()=>{timer=0;void run(id);},Math.max(0,delay));},
  reset(){const was=status;stop();if(was!=='idle')set('idle');},
  dispose(){stop();onChange=null;},
 };
}
// Worker 入口：同一个文件被 new Worker(…, {type:'module'}) 起来时，收 build、回 result / error
if(typeof WorkerGlobalScope!=='undefined'&&globalThis instanceof WorkerGlobalScope){
 globalThis.onmessage=e=>{const m=e.data;if(m?.type!=='build')return;try{const field=buildHeightField(m.centers,m);globalThis.postMessage({type:'result',job:m.job,field},[field.heights.buffer,field.mask.buffer]);}catch(error){globalThis.postMessage({type:'error',job:m.job,message:String(error?.message||error)});}};
}
