import assert from 'node:assert/strict'
import {createSplatSorter} from '../src/web/director-splat-sort.js'
const matrix=[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]
let seed=42
const random=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/2**32}
for(const count of [0,1,3,1000,200000,1000000]){
 const positions=Float32Array.from({length:count*3},()=>Math.fround((random()-.5)*1000))
 if(count>3){positions[2]=-0;positions[5]=0;positions[8]=positions[11]=2**-126}
 const sorter=createSplatSorter(count)
 for(const step of [1,2,4]){
  for(const direction of [1,-1]){
   matrix[10]=direction
   const expected=Array.from({length:Math.ceil(count/step)},(_,i)=>i*step).sort((a,b)=>Math.fround(positions[a*3+2]!*direction)-Math.fround(positions[b*3+2]!*direction))
   const start=performance.now(),actual=sorter.sort(positions,matrix,step),elapsed=performance.now()-start
   assert.deepEqual(Array.from(actual),expected)
   if(count===1000000&&direction===1)console.log('1M depth sort, step '+step+': '+elapsed.toFixed(1)+'ms (CPU only)')
  }
 }
 matrix[2]=.7;matrix[6]=-.4;matrix[10]=.2;matrix[14]=-12
 const depths=Float32Array.from({length:count},(_,i)=>matrix[2]!*positions[i*3]!+matrix[6]!*positions[i*3+1]!+matrix[10]!*positions[i*3+2]!+matrix[14]!)
 assert.deepEqual(Array.from(sorter.sort(positions,matrix)),Array.from({length:count},(_,i)=>i).sort((a,b)=>depths[a]!-depths[b]!))
 matrix[2]=matrix[6]=matrix[14]=0;matrix[10]=1
}
console.log('PASS: exact stable Float32 order, signed zeros, repeated camera changes, preview sampling and million-point CPU sorting')
