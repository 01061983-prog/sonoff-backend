'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),{EventEmitter}=require('node:events');
const source=fs.readFileSync(require.resolve('../server.js'),'utf8');
function fixture({pendingWatch=false,failInitial=false}={}){
 let handler,resolveWatch,started,localClosed=0,sceneClosed=0,sceneSubscriptions=0,checks=0,callback;
 const watchStarted=new Promise(resolve=>{started=resolve;});
 const timers=new Set(),res=new EventEmitter();res.set=()=>{};res.flushHeaders=()=>{};res.write=()=>{};res.end=()=>{res.writableEnded=true;res.emit('close');};
 const timer=fn=>{const handle={fn};timers.add(handle);return handle;},clear=t=>timers.delete(t);
 const provider={supports:()=>true,watch:async()=>{started();return pendingWatch?new Promise(resolve=>{resolveWatch=()=>resolve(()=>localClosed++);}):()=>localClosed++;},snapshot:async()=>{if(failInitial)throw Error('fixture unavailable');return {devices:[]};}};
 const sandbox={app:{get:(_path,...handlers)=>{handler=handlers.at(-1);}},requireLogin:()=>{},route:fn=>fn,requestReads:{live:fn=>fn()},
  sceneContext:async()=>({ref:{onSnapshot(next){callback=next;sceneSubscriptions++;return()=>sceneClosed++;}}}),
  homeAssistant:{provider},appAccounts:{session:async()=>{checks++;}},scenePayload:()=>({}),
  setInterval:timer,setTimeout:timer,clearInterval:clear,clearTimeout:clear};
 vm.runInNewContext(source.slice(source.indexOf('app.get("/api/user-scenes/events"'),source.indexOf('async function protectManualCommands(')),sandbox);
 return {res,timers,watchStarted,run:()=>handler({cookies:{ewelink_access:'fixture'}},res),resolve:()=>resolveWatch(),scene:()=>callback?.({}),counts:()=>({localClosed,sceneClosed,sceneSubscriptions,checks})};
}
test('closing a browser during pending LAN subscription cancels late setup without opening a Firestore listener',async()=>{
 const f=fixture({pendingWatch:true}),running=f.run();await f.watchStarted;f.res.emit('close');f.resolve();await running;
 assert.equal(f.counts().localClosed,1);assert.equal(f.counts().sceneSubscriptions,0);assert.equal(f.timers.size,0);
});
test('failed initial state verification does not leave Firestore listeners or periodic checks behind',async()=>{
 const f=fixture({failInitial:true});await f.run();assert.equal(f.counts().localClosed,1);assert.equal(f.counts().sceneSubscriptions,0);assert.equal(f.timers.size,0);
});
test('closing an established stream cleans both listeners and every timer, and late callbacks cannot read authorization',async()=>{
 const f=fixture();await f.run();assert.equal(f.counts().sceneSubscriptions,1);assert.equal(f.timers.size,2);
 const pendingCallbacks=[...f.timers].map(t=>t.fn);f.res.emit('close');assert.equal(f.counts().localClosed,1);assert.equal(f.counts().sceneClosed,1);assert.equal(f.timers.size,0);
 const before=f.counts().checks;await f.scene();for(const fn of pendingCallbacks)await fn();assert.equal(f.counts().checks,before);
 f.res.emit('close');assert.equal(f.counts().sceneClosed,1);
});
