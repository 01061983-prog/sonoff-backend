'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const create=require('../live-reads.cjs');
function fixture(){
 const timers=new Set(),watches=[],firestore={},pause=new Set();let paused=false;
 const quota={check(){if(paused)throw Object.assign(Error('paused'),{code:'firebase_quota'});},record(error){if(error.code===8){paused=true;for(const fn of pause)fn();}},onPause(fn){pause.add(fn);return()=>pause.delete(fn);}};
 const cache=create({quota,setTimer(fn,delay){const timer={fn,delay};timers.add(timer);return timer;},clearTimer(timer){timers.delete(timer);}});
 const ref=(path='profiles/a',db=firestore)=>({path,firestore:db,onSnapshot(next,error){const w={path,next,error,cancelled:false};watches.push(w);return()=>{w.cancelled=true;};}});
 return {cache,ref,watches,timers,quota,pause(){quota.record({code:8});}};
}
test('thousands of stream checks share one listener and use updated authorization snapshots',async()=>{
 const f=fixture();try{
  const first=f.cache.get(f.ref());assert.equal(f.watches.length,1);f.watches[0].next({status:'active'});assert.equal((await first).status,'active');
  for(let i=0;i<1000;i++)assert.equal((await f.cache.get(f.ref())).status,'active');
  assert.equal(f.watches.length,1);f.watches[0].next({status:'blocked'});assert.equal((await f.cache.get(f.ref())).status,'blocked');
 }finally{f.cache.stop();}
});
test('concurrent readers await the initial authoritative snapshot; paths and databases stay separate',async()=>{
 const f=fixture();try{
  const a=f.cache.get(f.ref()),b=f.cache.get(f.ref());let resolved=false;a.then(()=>{resolved=true;});await Promise.resolve();assert.equal(resolved,false);
  f.watches[0].next({id:'a'});assert.equal(await a,await b);assert.equal(f.watches.length,1);
  const c=f.cache.get(f.ref('profiles/b')),d=f.cache.get(f.ref('profiles/a',{}));assert.equal(f.watches.length,3);
  f.watches[1].next({id:'b'});f.watches[2].next({id:'other-db'});assert.equal((await c).id,'b');assert.equal((await d).id,'other-db');
 }finally{f.cache.stop();}
});
test('a listener failure invalidates cached access instead of returning stale permission',async()=>{
 const f=fixture();try{
  const first=f.cache.get(f.ref());f.watches[0].next({status:'active'});await first;
  f.watches[0].error(Error('disconnected'));assert.equal(f.watches[0].cancelled,true);
  const next=f.cache.get(f.ref());assert.equal(f.watches.length,2);f.watches[0].next({status:'active'});f.watches[1].next({status:'blocked'});assert.equal((await next).status,'blocked');
 }finally{f.cache.stop();}
});
test('quota pause stops listeners, rejects pending checks and prohibits reconnect reads',async()=>{
 const f=fixture();try{
  const pending=f.cache.get(f.ref());const rejected=assert.rejects(pending,{code:'live_access_unavailable'});f.pause();await rejected;
  assert(f.watches.every(w=>w.cancelled));await assert.rejects(f.cache.get(f.ref()),{code:'firebase_quota'});assert.equal(f.watches.length,1);
 }finally{f.cache.stop();}
});
test('initial timeout and idle expiry release listeners without periodic database reads',async()=>{
 const f=fixture();try{
  const pending=f.cache.get(f.ref()),rejected=assert.rejects(pending,{code:'live_access_unavailable'});[...f.timers].find(t=>t.delay===8000).fn();await rejected;
  const next=f.cache.get(f.ref());f.watches[1].next({status:'active'});await next;[...f.timers].filter(t=>t.delay===120000).forEach(t=>t.fn());assert.equal(f.watches[1].cancelled,true);
 }finally{f.cache.stop();}
});
test('read scopes never replace fresh command authorization with a live cached snapshot',async()=>{
 const reads=require('../request-reads.cjs');let gets=0,watch;
 const ref={path:'fixture-access/a',firestore:{},get:async()=>({version:++gets}),onSnapshot(next){watch=next;next({version:'live'});return()=>{};}};
 const live=await reads.live(()=>reads.get(ref));assert.equal(live.version,'live');assert.equal(gets,0);
 assert.equal((await reads.get(ref)).version,1);assert.equal((await reads.get(ref)).version,2);
 watch({version:'revoked'});assert.equal((await reads.live(()=>reads.get(ref))).version,'revoked');assert.equal((await reads.get(ref)).version,3);
});
