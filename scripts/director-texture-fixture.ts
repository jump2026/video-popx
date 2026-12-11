export function textureFixture(format:'tga'|'bmp'):Buffer {
 if(format==='tga'){const data=Buffer.alloc(30);data[2]=2;data.writeUInt16LE(2,12);data.writeUInt16LE(2,14);data[16]=24;for(let i=18;i<data.length;i+=3)data[i+2]=255;return data}
 const data=Buffer.alloc(70);data.write('BM');data.writeUInt32LE(70,2);data.writeUInt32LE(54,10);data.writeUInt32LE(40,14);data.writeInt32LE(2,18);data.writeInt32LE(2,22);data.writeUInt16LE(1,26);data.writeUInt16LE(24,28);data.writeUInt32LE(16,34);for(const i of [54,57,62,65])data[i+2]=255;return data
}
