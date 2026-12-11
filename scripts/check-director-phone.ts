import assert from 'node:assert/strict'
import {DirectorPhoneSessions} from '../src/domain/director-phone.ts'
const sessions=new DirectorPhoneSessions(),pair=sessions.create('owner')
assert.throws(()=>sessions.read(pair.id,'other'))
assert.throws(()=>sessions.update(pair.id,'wrong',{seq:1,alpha:0,beta:0,gamma:0}))
sessions.update(pair.id,pair.token,{seq:1,alpha:12,beta:14,gamma:16})
sessions.update(pair.id,pair.token,{seq:0,alpha:99,beta:99,gamma:99})
assert.equal(sessions.read(pair.id,'owner').sample?.alpha,12)
assert.throws(()=>sessions.update(pair.id,pair.token,{seq:2,alpha:NaN,beta:0,gamma:0}))

const next=sessions.create('other-owner');sessions.remove(next.id,'other-owner');assert.throws(()=>sessions.get(next.id))
console.log('PASS: phone ownership, capability, expiry, sample validation and stale sequence rejection')

sessions.offer(pair.id,'owner','v=0');const version=sessions.read(pair.id,'owner').version;
sessions.signal(pair.id,pair.token,'answer',version);sessions.offer(pair.id,'owner','v=1');assert.throws(()=>sessions.signal(pair.id,pair.token,'stale',version));
sessions.frame(pair.id,'owner','data:image/jpeg;base64,/9j/');assert.ok(sessions.preview(pair.id,pair.token).frame);assert.throws(()=>sessions.preview(pair.id,'wrong'));assert.throws(()=>sessions.frame(pair.id,'owner','data:text/html;base64,AAAA'));
sessions.update(pair.id,pair.token,{seq:3,alpha:0,beta:0,gamma:0,quaternion:[0,0,0,1]});assert.throws(()=>sessions.update(pair.id,pair.token,{seq:4,alpha:0,beta:0,gamma:0,quaternion:[0,0,0,0]}));
console.log('PASS: preview capability, signaling generations and quaternion validation')

assert.throws(()=>sessions.get(pair.id,Date.now()+31*60*1000))
const {directorIceServers}=await import('../src/domain/director-ice.ts')
const {createHmac}=await import('node:crypto')
const keys=['DIRECTOR_TURN_URLS','DIRECTOR_TURN_SECRET','DIRECTOR_TURN_USERNAME','DIRECTOR_TURN_PASSWORD'],previous=keys.map(k=>process.env[k])
try{
 for(const key of keys)delete process.env[key]
 assert.equal(directorIceServers('test').length,1)
 process.env.DIRECTOR_TURN_URLS='turn:relay.test:3478,turns:relay.test:5349';process.env.DIRECTOR_TURN_SECRET='unit-test-only'
 const relay=directorIceServers('test',1000000)[1]!
 assert.equal(relay.username,'1600:test');assert.equal(relay.credential,createHmac('sha1','unit-test-only').update(relay.username!).digest('base64'))
 process.env.DIRECTOR_TURN_URLS='https://invalid.test';assert.throws(()=>directorIceServers('test'))
}finally{keys.forEach((key,i)=>{if(previous[i]===undefined)delete process.env[key];else process.env[key]=previous[i]})}
console.log('PASS: optional TURN configuration and expiring HMAC credentials')
