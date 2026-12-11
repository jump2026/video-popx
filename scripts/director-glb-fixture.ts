export function glbFixture(extra: Record<string, unknown> = {}, binaryData=new Float32Array([0,0,0,1,0,0,0,1,0])): Buffer {
  const data = {asset:{version:'2.0'},scene:0,scenes:[{nodes:[0]}],nodes:[{mesh:0}],meshes:[{primitives:[{attributes:{POSITION:0}}]}],buffers:[{byteLength:36}],bufferViews:[{buffer:0,byteOffset:0,byteLength:36}],accessors:[{bufferView:0,componentType:5126,count:3,type:'VEC3',min:[0,0,0],max:[1,1,0]}],...extra}
  const raw=JSON.stringify(data),json=Buffer.from(raw+' '.repeat((4-Buffer.byteLength(raw)%4)%4))
  const binary=Buffer.from(binaryData.buffer,binaryData.byteOffset,binaryData.byteLength)
  const result=Buffer.alloc(12+8+json.length+8+binary.length)
  result.writeUInt32LE(0x46546c67,0);result.writeUInt32LE(2,4);result.writeUInt32LE(result.length,8)
  result.writeUInt32LE(json.length,12);result.writeUInt32LE(0x4e4f534a,16);json.copy(result,20)
  result.writeUInt32LE(binary.length,20+json.length);result.writeUInt32LE(0x004e4942,24+json.length);binary.copy(result,28+json.length)
  return result
}
export function animatedGlbFixture():Buffer {
  return glbFixture({
    nodes:[{name:'animated-triangle',mesh:0}],buffers:[{byteLength:68}],
    bufferViews:[{buffer:0,byteOffset:0,byteLength:36},{buffer:0,byteOffset:36,byteLength:8},{buffer:0,byteOffset:44,byteLength:24}],
    accessors:[{bufferView:0,componentType:5126,count:3,type:'VEC3',min:[0,0,0],max:[1,1,0]},{bufferView:1,componentType:5126,count:2,type:'SCALAR',min:[0],max:[2]},{bufferView:2,componentType:5126,count:2,type:'VEC3'}],
    animations:[{name:'平移',samplers:[{input:1,output:2,interpolation:'LINEAR'}],channels:[{sampler:0,target:{node:0,path:'translation'}}]}],
  },new Float32Array([0,0,0,1,0,0,0,1,0,0,2,0,0,0,2,0,0]))
}
