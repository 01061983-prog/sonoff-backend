'use strict';
const {AsyncLocalStorage}=require('node:async_hooks');
// Process-local diagnostics: no database writes, polling or authorization cache.
const probes=new WeakMap(),patched=new WeakMap(),queryPaths=new WeakMap();
const context=new AsyncLocalStorage();
function collectionOf(path){return String(path||'').split('/')[0].replace(/[^a-zA-Z0-9_-]/g,'').slice(0,100)||'non_attribuita';}
function fallback(collection){
 if(/^paceWidget/.test(collection))return 'Widget · attività in background';
 if(/schedule|program|recover/i.test(collection))return 'Programmazioni · attività in background';
 if(/HomeAssistant|Bridge|Lan/i.test(collection))return 'Ponte locale · attività in background';
 return 'Server · attività in background';
}
function tags(path){
 const c=context.getStore(),req=c?.req,collection=collectionOf(path);
 if(!req)return {...(c?.tags||{}),collection,source:c?.tags?.source||fallback(collection)};
 const route=typeof req.route?.path==='string'?req.route.path:'';
 let source=route.startsWith('/api/widgets/')?'Widget':route==='/api/app/firebase-usage'?'Diagnostica consumi':route.endsWith('/events')?'Aggiornamenti web in tempo reale':route.startsWith('/api/app/')?'Accessi e gestione account':route.startsWith('/api/programming')?'Programmazioni dalla webapp':/toggle|user-scenes\/run/.test(route)?'Comandi dalla webapp':route==='/api/devices'?'Elenco dispositivi web':'Webapp · altre richieste';
 return {source,route:route.startsWith('/api/')?route.slice(0,100):'',account:String(req.appAccount?.name||'').slice(0,80),collection};
}
function patch(proto,name,wrap){
 if(!proto||typeof proto[name]!=='function')return;
 let methods=patched.get(proto);if(!methods){methods=new Set();patched.set(proto,methods);}if(methods.has(name))return;
 const original=proto[name];Object.defineProperty(proto,name,{configurable:true,writable:true,value:wrap(original)});methods.add(name);
}
function countSnapshot(value){return Array.isArray(value)?Math.max(1,value.length):Array.isArray(value?.docs)?Math.max(1,value.docs.length):1;}
function read(probe,detail,operation){
 const previous=context.getStore();if(previous?.depth)return operation();
 probe.record(detail,{operations:1});
 return context.run({...previous,depth:1},()=>{
  let result;try{result=operation();}catch(e){probe.record(detail,{errors:1});throw e;}
  return Promise.resolve(result).then(value=>{probe.record(detail,{reads:countSnapshot(value)});return value;},error=>{probe.record(detail,{errors:1});throw error;});
 });
}
function observe(probe,detail,original,self,args){
 const list=[...args];let first=true,closed=false;
 const close=()=>{if(!closed){closed=true;probe.record(detail,{active:-1});}};
 const next=fn=>snapshot=>{
  if(!closed){let reads;
   if(Array.isArray(snapshot?.docs)){reads=first?Math.max(1,snapshot.docs.length):typeof snapshot.docChanges==='function'?snapshot.docChanges().filter(c=>c.type!=='removed').length:snapshot.docs.length;}
   else reads=1;
   first=false;probe.record(detail,{reads,events:1});
  }
  return context.run({tags:detail,depth:0},()=>fn(snapshot));
 };
 const error=fn=>e=>{close();probe.record(detail,{errors:1});return typeof fn==='function'?context.run({tags:detail,depth:0},()=>fn(e)):undefined;};
 let found=false;
 for(let i=0;i<list.length;i++){
  if(typeof list[i]==='function'){list[i]=next(list[i]);list[i+1]=error(typeof list[i+1]==='function'?list[i+1]:undefined);found=true;break;}
  if(list[i]&&typeof list[i].next==='function'){const observer=list[i];list[i]={...observer,next:next(observer.next.bind(observer)),error:error(observer.error?.bind(observer))};found=true;break;}
 }
 if(!found)return original.apply(self,args);
 probe.record(detail,{subscriptions:1,active:1});
 try{const stop=original.apply(self,list);return ()=>{close();return stop();};}catch(e){close();probe.record(detail,{errors:1});throw e;}
}
module.exports=function createUsage({now=Date.now,maxRows=400}={}){
 const startedAt=now(),rows=new Map(),hours=new Map();
 function record(detail,delta){
  const key=JSON.stringify([detail.source,detail.route||'',detail.account||'',detail.collection]);
  const safe=rows.has(key)||rows.size<maxRows?key:'other';
  let row=rows.get(safe);if(!row){row={...(safe==='other'?{source:'Altre attività',route:'',account:'',collection:'altre'}:detail),reads:0,operations:0,errors:0,events:0,subscriptions:0,active:0};rows.set(safe,row);}
  for(const [k,v]of Object.entries(delta))row[k]=(row[k]||0)+v;
  const hour=Math.floor(now()/3600000)*3600000;
  let bucket=hours.get(hour);if(!bucket){bucket={at:hour,reads:0,operations:0,errors:0};hours.set(hour,bucket);}
  for(const k of ['reads','operations','errors'])bucket[k]+=delta[k]||0;
  for(const at of hours.keys())if(at<hour-23*3600000)hours.delete(at);
 }
 const probe={record};
 function attach(db,sdk){
  if(probes.has(db))return db;probes.set(db,probe);
  patch(sdk.Firestore?.prototype,'collection',original=>function(...args){const ref=original.apply(this,args);queryPaths.set(ref,ref.path||args[0]);return ref;});
  patch(sdk.Firestore?.prototype,'collectionGroup',original=>function(...args){const q=original.apply(this,args);queryPaths.set(q,args[0]);return q;});
  for(const name of ['where','orderBy','select','limit','limitToLast','offset','startAt','startAfter','endAt','endBefore','withConverter'])patch(sdk.Query?.prototype,name,original=>function(...args){const q=original.apply(this,args);queryPaths.set(q,queryPaths.get(this)||this.path);return q;});
  for(const proto of [sdk.DocumentReference?.prototype,sdk.Query?.prototype]){
   patch(proto,'get',original=>function(...args){const p=probes.get(this.firestore);return p?read(p,tags(queryPaths.get(this)||this.path),()=>original.apply(this,args)):original.apply(this,args);});
   patch(proto,'onSnapshot',original=>function(...args){const p=probes.get(this.firestore);return p?observe(p,tags(queryPaths.get(this)||this.path),original,this,args):original.apply(this,args);});
  }
  patch(sdk.Firestore?.prototype,'getAll',original=>function(...args){const p=probes.get(this);return p?read(p,tags(args[0]?.path),()=>original.apply(this,args)):original.apply(this,args);});
  const wrappedTransactions=new WeakSet();
  patch(sdk.Firestore?.prototype,'runTransaction',original=>function(fn,...options){
   const p=probes.get(this);if(!p)return original.call(this,fn,...options);
   return original.call(this,tx=>{
    if(!wrappedTransactions.has(tx)){wrappedTransactions.add(tx);
     for(const name of ['get','getAll'])if(typeof tx[name]==='function'){
      const get=tx[name];tx[name]=function(...args){return read(p,tags(queryPaths.get(args[0])||args[0]?.path),()=>get.apply(this,args));};
     }
    }
    return fn(tx);
   },...options);
  });
  return db;
 }
 return {
  attach,record,
  middleware(req,res,next){const scope={req,depth:0};const finish=()=>{scope.tags=tags('');scope.req=null;};res.once('finish',finish);res.once('close',finish);return context.run(scope,next);},
  snapshot(){const list=[...rows.values()].map(r=>({...r})).sort((a,b)=>b.reads-a.reads);return {estimated:true,startedAt,observedAt:now(),scope:'this_process_since_start',totals:list.reduce((s,r)=>{for(const k of ['reads','operations','errors','events','subscriptions','active'])s[k]+=r[k]||0;return s;},{reads:0,operations:0,errors:0,events:0,subscriptions:0,active:0}),rows:list,hours:[...hours.values()].map(h=>({...h})).sort((a,b)=>a.at-b.at)};}
 };
};
