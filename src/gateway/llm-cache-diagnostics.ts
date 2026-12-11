import {createHash} from 'node:crypto'
const fingerprint=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)??'').digest('hex').slice(0,24)
/** Fingerprints only: no prompt text, credentials, or provider cache-control changes. */
export function cacheDiagnostics(body:Record<string,unknown>,wire:string){
 const input=Array.isArray(body.input)?body.input:[]
 const boundaries=new Set([1,4,16,64,...Array.from({length:Math.floor(input.length/128)},(_,i)=>(i+1)*128),input.length])
 const running=createHash('sha256').update('[')
 const inputPrefixes:{items:number;hash:string}[]=[]
 input.forEach((item,index)=>{
  running.update((index?',':'')+(JSON.stringify(item)??'null'))
  if(boundaries.has(index+1))inputPrefixes.push({items:index+1,hash:running.copy().update(']').digest('hex').slice(0,24)})
 })
 return {
  wire,
  instructionsHash:fingerprint(body.instructions??''),
  toolsHash:fingerprint(body.tools??[]),
  settingsHash:fingerprint({model:body.model,reasoning:body.reasoning,max_output_tokens:body.max_output_tokens,tool_choice:body.tool_choice}),
  inputItems:input.length,
  // Compare matching prefix lengths across rounds, including after the first 128 items.
  inputPrefixes,
 }
}
