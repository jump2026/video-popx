export function splatFixture():Buffer {
 const b=Buffer.alloc(32*3);
 for(let i=0;i<3;i++){const p=i*32;b.writeFloatLE((i-1)*.3,p);b.writeFloatLE(i*.15,p+4);b.writeFloatLE(0,p+8);for(const off of [12,16,20])b.writeFloatLE(off===12?.2:.08,p+off);b[p+24]=i===0?255:40;b[p+25]=i===1?255:40;b[p+26]=i===2?255:40;b[p+27]=220;b[p+28]=255;b[p+29]=128;b[p+30]=128;b[p+31]=128;}return b;
}
export function gaussianPlyFixture(rest:number[]=[],dc:number[]=[1,0,0]):Buffer {
 const fields=['x','y','z','scale_0','scale_1','scale_2','rot_0','rot_1','rot_2','rot_3','f_dc_0','f_dc_1','f_dc_2','opacity',...rest.map((_,i)=>'f_rest_'+i)];
 const header=Buffer.from('ply\nformat binary_little_endian 1.0\nelement vertex 1\n'+fields.map(k=>'property float '+k+'\n').join('')+'end_header\n');
 const payload=Buffer.alloc(fields.length*4);[0,0,0,Math.log(.2),Math.log(.08),Math.log(.08),1,0,0,0,...dc,2,...rest].forEach((v,i)=>payload.writeFloatLE(v,i*4));return Buffer.concat([header,payload]);
}
export function spzFixture(version=2,degree=1):Buffer{
 const n=(degree+1)**2-1,p=version===1?6:9,r=version===3?4:3,b=Buffer.alloc(16+p+1+3+3+r+n*3);b.writeUInt32LE(0x5053474e);b.writeUInt32LE(version,4);b.writeUInt32LE(1,8);b[12]=degree;b[13]=12;
 if(version===1){b.writeUInt16LE(0xbc00,16);b.writeUInt16LE(0x4000,18);b.writeUInt16LE(0x3800,20);}else{b.writeUIntLE(0xfff000,16,3);b.writeUIntLE(8192,19,3);b.writeUIntLE(2048,22,3);}
 let o=16+p;b[o++]=200;b.set([128,160,96],o);o+=3;b.set([128,144,160],o);o+=3;if(version===3)b.writeUInt32LE(0xc0000000,o);else b.set([128,128,128],o);o+=r;for(let k=0;k<n;k++)b.set([128+k,140+k,116+k],o+k*3);return b;
}
export function ksplatFixture(level=0,degree=2):Buffer{
 const n=(degree+1)**2-1,step=level?2:4,shStep=level===2?1:step,base=5120+(level?16:0),b=Buffer.alloc(base+(level?24:44)+n*3*shStep);
 b[1]=1;for(const p of [4,8,12,16])b.writeUInt32LE(1,p);b.writeUInt16LE(level,20);b.writeFloatLE(-1.5,36);b.writeFloatLE(1.5,40);b.writeUInt32LE(1,4096);b.writeUInt32LE(1,4100);b.writeUInt16LE(degree,4136);
 if(level){b.writeUInt32LE(256,4104);b.writeUInt32LE(1,4108);b.writeFloatLE(5,4112);b.writeUInt16LE(12,4116);b.writeUInt32LE(32767,4120);b.writeUInt32LE(1,4132);b.writeUInt32LE(1,5120);[1,2,3].forEach((v,i)=>b.writeFloatLE(v,5124+i*4));for(let i=0;i<3;i++)b.writeUInt16LE(32767,base+i*2);[0x3400,0x3800,0x3c00,0x3c00,0,0,0].forEach((v,i)=>b.writeUInt16LE(v,base+(3+i)*2));}
 else [1,2,3,.25,.5,1,1,0,0,0].forEach((v,i)=>b.writeFloatLE(v,base+i*4));
 b.set([100,150,200,220],base+(level?20:40));for(let k=0;k<n*3;k++){const offset=base+(level?24:44)+k*shStep;if(level===2)b[offset]=128+k;else if(level===1)b.writeUInt16LE(0x3400,offset);else b.writeFloatLE(k/64,offset);}return b;
}
// 高斯地面检查用的地形（check-director-gaussian-ground.ts）：x、z 在 [-6, 6]、间距 0.1；x ≤ 1 是 y=0 的地面，x > 1 是 y=1 的台子（一米台阶）；
// z < 2 的上空 y=4 还有一层「树冠」（盖住三分之二的格子，练「取下一层的顶」）；(-4.5…-3.5, 4…5) 挖一个洞（练补洞）。每条 32 字节的标准 SPLAT 记录
export function terrainSplatFixture():Buffer{
 const records:[number,number,number,number[]][]=[],hole=(x:number,z:number)=>x>=-4.5&&x<=-3.5&&z>=4&&z<=5
 for(let i=0;i<=120;i++)for(let j=0;j<=120;j++){const x=-6+i*.1,z=-6+j*.1;if(!hole(x,z))records.push(i>70?[x,1,z,[200,140,70,230]]:[x,0,z,[90,110,95,230]]);if(j<80)records.push([x,4,z,[60,160,80,120]])}
 const b=Buffer.alloc(records.length*32)
 records.forEach(([x,y,z,color],k)=>{const p=k*32;b.writeFloatLE(x,p);b.writeFloatLE(y,p+4);b.writeFloatLE(z,p+8);for(const off of [12,16,20])b.writeFloatLE(.025,p+off);color.forEach((v,c)=>b[p+24+c]=v);b[p+28]=255;b[p+29]=128;b[p+30]=128;b[p+31]=128})
 return b
}
