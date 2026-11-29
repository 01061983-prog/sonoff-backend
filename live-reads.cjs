'use strict';
// Only long-lived, read-only streams use this shared live view. HTTP commands
// continue to read authorization directly from Firestore on every request.
module.exports=function createLiveReads({quota=require('./firebase-quota.cjs'),idleMs=120000,initialMs=8000,maxEntries=256,setTimer=setTimeout,clearTimer=clearTimeout}={}){
 const databases=new WeakMap(),entries=new Set();
 const unavailable=()=>Object.assign(new Error('Verifica in tempo reale dell’accesso non disponibile.'),{status:503,code:'live_access_unavailable'});
 function close(entry,error){
  if(entry.closed)return;entry.closed=true;entries.delete(entry);entry.map.delete(entry.path);
  clearTimer(entry.idle);clearTimer(entry.initial);entry.cancel?.();entry.reject(error||unavailable());
 }
 const detach=quota.onPause(()=>{for(const e of [...entries])close(e,unavailable());});
 return {
  async get(ref){
   quota.check();
   // Never silently fall back to repeated reads if a live source is unavailable.
   if(!ref.path||!ref.firestore||typeof ref.onSnapshot!=='function')throw unavailable();
   let map=databases.get(ref.firestore);if(!map){map=new Map();databases.set(ref.firestore,map);}
   let entry=map.get(ref.path);
   if(!entry){
    if(entries.size>=maxEntries)throw unavailable();
    entry={path:ref.path,map,closed:false,ready:false};
    entry.promise=new Promise((resolve,reject)=>{entry.resolve=resolve;entry.reject=reject;});
    // Attach a handler before subscription: synchronous subscription failures are valid.
    entry.promise.catch(()=>{});map.set(ref.path,entry);entries.add(entry);
    entry.initial=setTimer(()=>close(entry,unavailable()),initialMs);entry.initial?.unref?.();
    try{
     const cancel=ref.onSnapshot(snapshot=>{if(entry.closed)return;entry.snapshot=snapshot;entry.ready=true;clearTimer(entry.initial);entry.resolve();},error=>{if(entry.closed)return;quota.record(error);close(entry,unavailable());});
     if(entry.closed)cancel();else entry.cancel=cancel;
    }catch(error){quota.record(error);close(entry,unavailable());}
   }
   clearTimer(entry.idle);entry.idle=setTimer(()=>close(entry),idleMs);entry.idle?.unref?.();
   await entry.promise;quota.check();if(entry.closed||!entry.ready)throw unavailable();
   return entry.snapshot;
  },
  stop(){detach();for(const entry of [...entries])close(entry);}
 };
};
