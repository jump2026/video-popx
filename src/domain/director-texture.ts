export function validateDirectorTexture(data:Uint8Array,format:string):void {
 if(data.byteLength<18||data.byteLength>20*1024*1024)throw Error('纹理文件大小无效')
 const view=new DataView(data.buffer,data.byteOffset,data.byteLength)
 const dimensions=(w:number,h:number)=>{if(w<1||h<1||w>4096||h>4096)throw Error('纹理尺寸须在 1 至 4096 像素之间')}
 if(format==='bmp'){
  if(data.byteLength<54||data[0]!==66||data[1]!==77)throw Error('BMP 文件头无效')
  const dib=view.getUint32(14,true),offset=view.getUint32(10,true),w=view.getInt32(18,true),h=Math.abs(view.getInt32(22,true)),bits=view.getUint16(28,true),compression=view.getUint32(30,true)
  dimensions(w,h)
  if(dib<40||offset<14+dib||![1,4,8,16,24,32].includes(bits)||![0,3].includes(compression)||view.getUint16(26,true)!==1)throw Error('不支持的 BMP 编码，请使用 RGB 或位掩码 BMP')
  if(offset+Math.ceil(w*bits/32)*4*h>data.byteLength)throw Error('BMP 像素数据不完整')
  return
 }
 if(format!=='tga')throw Error('仅支持 TGA / BMP 纹理')
 const type=data[2]!,w=view.getUint16(12,true),h=view.getUint16(14,true),depth=data[16]!,count=w*h
 dimensions(w,h)
 if(![1,2,3,9,10,11].includes(type)||![8,16,24,32].includes(depth)||data[1]!>1)throw Error('TGA 编码无效')
 const mapped=type===1||type===9;if(mapped&&data[1]!==1)throw Error('TGA 缺少调色板')
 let offset=18+data[0]!+(data[1]?view.getUint16(5,true)*Math.ceil(data[7]!/8):0),pixels=0
 if(offset>data.byteLength)throw Error('TGA 文件不完整')
 while(pixels<count){let length=count-pixels,bytes=length*(depth/8);if(type>=9){if(offset>=data.byteLength)throw Error('TGA RLE 数据不完整');const packet=data[offset++]!;length=(packet&127)+1;bytes=(packet&128?1:length)*(depth/8);}if(pixels+length>count||offset+bytes>data.byteLength)throw Error('TGA 像素数据不完整');pixels+=length;offset+=bytes;}
}
