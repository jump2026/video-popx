export function pmxFixture(advanced=false,qdef:boolean|'mixed'=false,impulses=false,flips=false,constraintType?:number,softBody:boolean|'rope'=false): Buffer {
 const chunks:Buffer[]=[]
 const u8=(n:number)=>chunks.push(Buffer.from([n])),u16=(n:number)=>{const b=Buffer.alloc(2);b.writeUInt16LE(n);chunks.push(b)},u32=(n:number)=>{const b=Buffer.alloc(4);b.writeUInt32LE(n);chunks.push(b)},f32=(n:number)=>{const b=Buffer.alloc(4);b.writeFloatLE(n);chunks.push(b)},floats=(v:number[])=>v.forEach(f32),text=(value='')=>{const b=Buffer.from(value,'utf16le');u32(b.length);chunks.push(b)}
 chunks.push(Buffer.from('PMX '));f32(qdef?2.1:2);[8,0,advanced?4:0,1,1,1,1,1,1].forEach(u8);for(let i=0;i<4;i++)text()
 u32(3);for(const position of [[0,0,0],[1,0,0],[0,1,0]]){floats(position);floats([0,0,1]);floats([0,0]);if(advanced)for(let channel=0;channel<4;channel++)floats([.1,.2,.3,.4]);if(qdef===true||qdef==='mixed'&&position[0]===0){u8(4);[0,1,0,0].forEach(u8);floats([.5,.5,0,0]);}else if(advanced){u8(3);u8(0);u8(1);f32(.5);floats([0,0,0]);floats([-.5,0,0]);floats([.5,0,0]);}else{u8(0);u8(0);}f32(1)}
 u32(3);[0,1,2].forEach(u8);u32(0);u32(1);text();text();floats([.7,.5,.3,1]);floats([0,0,0]);f32(1);floats([0,0,0]);u8(0);floats([0,0,0,1]);f32(0);[255,255,0,1,0].forEach(u8);text();u32(3)
 if(advanced){
  u32(2);for(let i=0;i<2;i++){text('bone'+i);text();floats([0,i,0]);u8(i?0:255);u32(0);u16(0);floats([0,1,0]);}
  u32((impulses?12:9)+(flips?1:0));text('smile');text();u8(1);u8(1);u32(1);u8(0);floats([0,.25,0]);
  for(let channel=0;channel<5;channel++){text('uv'+channel);text();u8(1);u8(3+channel);u32(1);u8(0);floats([.25,.5,.75,1]);}
  for(let mode=0;mode<2;mode++){text(mode?'materialAdd':'materialMultiply');text();u8(1);u8(8);u32(1);u8(255);u8(mode);floats(mode?[.1,.2,.3,-.5]:[.5,.5,.5,.5]);floats([.2,.3,.4]);f32(2);floats([.1,.2,.3]);floats([.2,.3,.4,.5]);f32(1);floats([.5,.5,.5,.5]);floats([.5,.5,.5,.5]);floats([.5,.5,.5,.5]);}
  text('boneMorph');text();u8(1);u8(2);u32(1);u8(0);floats([.1,.2,.3]);floats([.1,.2,.3,Math.sqrt(.86)]);
  if(impulses){
   text('impulse');text();u8(1);u8(10);u32(1);u8(0);u8(1);floats([.2,.4,.6]);floats([.1,.2,.3]);
   text('combo');text();u8(1);u8(0);u32(4);for(const index of [0,2,7,9]){u8(index);f32(.5);}
   text('nestedCombo');text();u8(1);u8(0);u32(1);u8(10);f32(.5);
  }
  if(flips){text('flip');text();u8(1);u8(9);u32(2);u8(0);f32(.75);u8(7);f32(.5);}
  u32(0);u32(constraintType===undefined?1:2);text('body');text();u8(1);u8(0);u16(65535);u8(0);floats([.1,.1,.1]);floats([0,1,0]);floats([0,0,0]);floats([1,.2,.2,.1,.5]);u8(1);
  if(constraintType!==undefined){text('anchor');text();u8(0);u8(0);u16(65535);u8(0);floats([.1,.1,.1]);floats([0,1,0]);floats([0,0,0]);floats([0,.2,.2,.1,.5]);u8(0);}
  u32(constraintType===undefined?0:1);if(constraintType!==undefined){text('joint');text();u8(constraintType);u8(1);u8(0);floats([0,1,0]);floats([0,0,0]);floats([0,0,0]);floats([0,0,0]);floats([0,0,0]);floats([0,0,0]);floats(constraintType===5?[.9,.3,1]:[0,0,0]);floats([0,0,0]);}

 }else for(let i=0;i<5;i++)u32(0)
 if(qdef){u32(softBody?1:0);if(softBody){text('cloth');text();u8(softBody==='rope'?1:0);u8(0);u8(1);u16(65535);u8(0);u32(2);u32(0);f32(1);f32(.01);u32(0);floats([1,.01,0,0,0,0,.2,0,1,1,1,1]);floats([1,1,1,.5,.5,.5]);[0,10,0,0].forEach(u32);floats([.8,.8,.8]);u32(0);u32(1);u8(0);}}
 return Buffer.concat(chunks)
}
