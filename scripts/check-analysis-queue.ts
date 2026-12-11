import assert from 'node:assert/strict'
import {setTimeout as delay} from 'node:timers/promises'
import {createAnalysisQueue} from '../src/pipeline/analysis-queue.ts'
import {createAnalysisReuse} from '../src/pipeline/analysis-reuse.ts'
const deferred=()=>{let resolve!:()=>void;return {promise:new Promise<void>(r=>resolve=r),resolve:()=>resolve()}}
const queue=createAnalysisQueue(2,6),gate=deferred(),started:number[]=[],finished:number[]=[]
let active=0,peak=0
const controllers=Array.from({length:8},()=>new AbortController())
const jobs=controllers.map((c,i)=>queue(async()=>{
 active++;peak=Math.max(peak,active);started.push(i)
 try{if(i<2)await gate.promise;else await delay(2);return i}finally{active--;finished.push(i)}
},c.signal))
const outcomes=Promise.allSettled(jobs)
await delay(0);assert.deepEqual(started,[0,1]);await assert.rejects(queue(async()=>9),/排队已满/)
controllers[3]!.abort();controllers[6]!.abort();gate.resolve()
const results=await outcomes
assert.equal(peak,2);assert.deepEqual(started,[0,1,2,4,5,7]);assert.deepEqual(finished.sort(),[0,1,2,4,5,7]);assert.equal(results.filter(r=>r.status==='rejected').length,2)
// An aborted active job still occupies its slot until cleanup finishes.
const single=createAnalysisQueue(1),held=deferred(),stop=new AbortController();let nextStarted=false
const current=single(async()=>{await held.promise;stop.signal.throwIfAborted()},stop.signal)
const failed=assert.rejects(current);await delay(0);stop.abort()
const next=single(async()=>{nextStarted=true;return 'next'})
await delay(0);assert.equal(nextStarted,false);held.resolve();await failed;assert.equal(await next,'next')
await assert.rejects(single(async()=>{throw Error('worker failed')}),/worker failed/);assert.equal(await single(async()=>42),42)
// Duplicate queued analyses share one job. One caller stopping must not cancel the other.
const serial=createAnalysisQueue(1),reuse=createAnalysisReuse<{ok:boolean}>(()=>true),hold=deferred()
const blocker=serial(()=>hold.promise),a=new AbortController(),b=new AbortController();let runs=0
const run=(signal:AbortSignal)=>serial(async()=>{runs++;return {ok:true}},signal)
const one=reuse('same',run,a.signal),two=reuse('same',run,b.signal);const rejected=assert.rejects(one)
await delay(0);a.abort();await rejected;hold.resolve();await blocker;assert.deepEqual(await two,{ok:true});assert.equal(runs,1)
// No waiters remaining removes the queued worker entirely.
const hold2=deferred(),blocker2=serial(()=>hold2.promise),c=new AbortController()
const abandoned=reuse('abandoned',run,c.signal),abandonReject=assert.rejects(abandoned)
await delay(0);c.abort();await abandonReject;hold2.resolve();await blocker2;await delay(0);assert.equal(runs,1)
console.log('PASS FIFO, two-worker cap, queue bound, queued/active cancellation, failure cleanup, shared queued jobs, abandoned worker never starts')
