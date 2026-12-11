// Resolve each group once, including shared descendants. Never apply the loader's
// baked one-level vertex group as well as its resolved leaf weights.
export function resolveMorphWeights(morphs,weights={}){
 const order=[],visiting=new Set(),done=new Set();
 const visit=index=>{
  if(visiting.has(index))throw Error('PMX 组合表情循环引用');
  if(done.has(index))return;
  const morph=morphs[index];if(!morph)throw Error('PMX 表情索引无效');
  visiting.add(index);
  if(morph.type===0||morph.type===9)for(const element of morph.elements)visit(element.index);
  visiting.delete(index);done.add(index);order.push(index);
 };
 morphs.forEach((_,index)=>visit(index));
 const result=morphs.map(m=>weights[m.name]||0);
 for(const index of order.reverse()){
  const morph=morphs[index];
  if(morph.type===0)for(const element of morph.elements){
   result[element.index]+=result[index]*element.ratio;
   if(!Number.isFinite(result[element.index]))throw Error('PMX 组合表情权重溢出');
  }
  // PMX 2.1 flip selects a single target and assigns its authored weight.
  // Reference: nanoem Model::predeformMorph, FLIP case (emapp/src/Model.cc).
  if(morph.type===9&&result[index]>0&&morph.elements.length){
   const selected=Math.max(0,Math.min(morph.elements.length-1,Math.floor((morph.elements.length+1)*result[index])-1));
   const element=morph.elements[selected];result[element.index]=element.ratio;
  }
 }
 return result;
}
