import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
const root=resolve(process.env.VIDEO_DEPTH_BROWSER_DIR ?? '.tools/video-depth-browser')
const files=['LICENSE.txt','manifest.json','encoder.onnx','temporal.onnx','decoder.onnx','position.f32']
export function browserDepthAsset(name:string) {
  if(!files.includes(name))return undefined
  const file=resolve(root,name);return existsSync(file)?file:undefined
}
export function browserDepthAvailable() {
  try {return JSON.parse(readFileSync(resolve(root,'manifest.json'),'utf8')).version===1 && files.every(name=>browserDepthAsset(name))} catch{return false}
}
