// Stable Float32 depth ordering with reusable storage and preview subsampling.
export function createSplatSorter(capacity){
 const depth=new Float32Array(capacity),bits=new Uint32Array(depth.buffer),keys=new Uint32Array(capacity);
 let order=new Uint32Array(capacity),scratch=new Uint32Array(capacity);
 const counts=new Uint32Array(256);
 return {sort(positions,matrix,step=1){
  if(!Number.isInteger(step)||step<1)throw Error('Invalid splat sampling step');
  const count=Math.ceil(capacity/step);
  for(let i=0,j=0;i<capacity;i+=step,j++){
   depth[i]=matrix[2]*positions[i*3]+matrix[6]*positions[i*3+1]+matrix[10]*positions[i*3+2]+matrix[14];
   // Signed zeros compare equally; ties retain source order.
   const value=depth[i]===0?0:bits[i];keys[i]=value&0x80000000?~value:value^0x80000000;order[j]=i;
  }
  for(let shift=0;shift<32;shift+=8){
   counts.fill(0);for(let i=0;i<count;i++)counts[(keys[order[i]]>>>shift)&255]++;
   let offset=0;for(let i=0;i<256;i++){const n=counts[i];counts[i]=offset;offset+=n;}
   for(let i=0;i<count;i++){const index=order[i];scratch[counts[(keys[index]>>>shift)&255]++]=index;}
   const swap=order;order=scratch;scratch=swap;
  }
  return order.subarray(0,count);
 }};
}
