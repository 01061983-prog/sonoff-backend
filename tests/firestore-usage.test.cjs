'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{EventEmitter}=require('node:events'),fs=require('node:fs'),vm=require('node:vm');
const create=require('../firestore-usage.cjs');
function fixture(options={}){
 const callbacks=[],dbs=[];
 class Query{
  constructor(db,path){this.firestore=db;this.path=path;this.rows=[];}
  where(){const q=new Query(this.firestore);q.rows=this.rows;return q;}
  limit(){return this.where();}
  async get(){return {docs:this.rows};}
  onSnapshot(next,error){callbacks.push({next,error});return ()=>{};}
 }
 class DocumentReference{
  constructor(db,path){this.firestore=db;this.path=path;}
  async get(){return (await this.firestore.getAll(this))[0];}
  onSnapshot(next,error){callbacks.push({next,error});return ()=>{};}
 }
 class Firestore{
  collection(path){return new Query(this,path);}
  async getAll(...refs){return refs.map(ref=>({exists:true,ref}));}
  async runTransaction(fn){const tx={get:async ref=>this.getAll(ref).then(rows=>rows[0]),getAll:async(...refs)=>this.getAll(...refs)};return fn(tx);}
 }
 const probe=create(options),sdk={Firestore,Query,DocumentReference},db=new Firestore();probe.attach(db,sdk);dbs.push(db);
 return {probe,db,callbacks,ref:path=>new DocumentReference(db,path),sdk};
}
function request(f,path,fn){const req={route:{path},appAccount:{name:'Plancia test'},cookies:{secret:'NEVER-LOG'},body:{token:'NEVER-LOG'}};return f.probe.middleware(req,new EventEmitter(),fn);}
test('document get delegating to getAll counts once; batch and query count returned documents and empty query minimum',async()=>{
 const f=fixture();await f.ref('ewelinkAppAccounts/a').get();assert.equal(f.probe.snapshot().totals.reads,1);assert.equal(f.probe.snapshot().totals.operations,1);
 await f.db.getAll(f.ref('a/1'),f.ref('a/2'));const q=f.db.collection('ewelinkProgrammingSchedules');q.rows=[{}, {}, {}];await q.where('enabled','==',true).limit(10).get();await f.db.collection('empty').get();
 const s=f.probe.snapshot();assert.equal(s.totals.reads,7);assert.equal(s.totals.operations,4);assert.equal(s.rows.find(r=>r.collection==='ewelinkProgrammingSchedules').reads,3);
});
test('transaction reads and repeated attempts are observed without doubling nested reads',async()=>{
 const f=fixture();for(let attempt=0;attempt<2;attempt++)await f.db.runTransaction(async tx=>{await tx.get(f.ref('workspaces/one'));await tx.getAll(f.ref('accounts/a'),f.ref('accounts/b'));});
 assert.equal(f.probe.snapshot().totals.reads,6);assert.equal(f.probe.snapshot().totals.operations,4);
});
test('listeners count initial documents and changed documents, ignore removals, track active listeners exactly once',()=>{
 const f=fixture();const stop=f.db.collection('workspaces').onSnapshot(()=>{},()=>{}),c=f.callbacks[0];
 c.next({docs:[{},{}],docChanges:()=>[]});c.next({docs:[{},{}],docChanges:()=>[{type:'modified'},{type:'added'},{type:'removed'}]});c.next({docs:[],docChanges:()=>[{type:'removed'}]});
 assert.equal(f.probe.snapshot().totals.reads,4);assert.equal(f.probe.snapshot().totals.active,1);c.error(Error('no network'));assert.equal(f.probe.snapshot().totals.active,0);stop();assert.equal(f.probe.snapshot().totals.active,0);assert.equal(f.probe.snapshot().totals.errors,1);
});
test('empty initial listener counts once; cancelled callbacks cannot inflate counters',()=>{
 const f=fixture();const stop=f.db.collection('empty').onSnapshot(()=>{});f.callbacks[0].next({docs:[],docChanges:()=>[]});stop();f.callbacks[0].next({docs:[{}],docChanges:()=>[]});assert.equal(f.probe.snapshot().totals.reads,1);
});
test('concurrent route attribution stays isolated and snapshots expose no tokens or document IDs',async()=>{
 const f=fixture();await Promise.all([
 request(f,'/api/widgets/me',async()=>{await Promise.resolve();await f.ref('paceWidgetGrants/private-id').get();}),
 request(f,'/api/devices',async()=>{await f.ref('ewelinkAppAccounts/private-id').get();})]);
 const s=f.probe.snapshot();assert.equal(s.rows.find(r=>r.source==='Widget').reads,1);assert.equal(s.rows.find(r=>r.source==='Elenco dispositivi web').reads,1);assert.doesNotMatch(JSON.stringify(s),/NEVER-LOG|private-id/);
});
test('a listener callback can issue a separately counted read; errors do not claim successful reads',async()=>{
 const f=fixture();let task;f.db.collection('workspaces').onSnapshot(()=>{task=f.ref('accounts/a').get();});f.callbacks[0].next({docs:[{}]});await task;assert.equal(f.probe.snapshot().totals.reads,2);
 const q=f.db.collection('failed'),original=Object.assign(Error('quota'),{code:8});
 Object.defineProperty(q,'rows',{get(){throw original;}});
 await assert.rejects(q.get(),error=>error===original);assert.equal(f.probe.snapshot().totals.errors,1);assert.equal(f.probe.snapshot().totals.reads,2);

});
test('memory cardinality and hourly retention are bounded, and another database remains uninstrumented',async()=>{
 let now=0;const f=fixture({now:()=>now,maxRows:2});for(let i=0;i<30;i++){now=i*3600000;await f.ref('collection'+i+'/id').get();}
 const s=f.probe.snapshot();assert.equal(s.rows.length,3);assert.equal(s.hours.length,24);assert.equal(s.totals.reads,30);assert.equal(s.startedAt,0);
 const other=new f.sdk.Firestore();await new f.sdk.DocumentReference(other,'no/id').get();assert.equal(f.probe.snapshot().totals.reads,30);
});
test('diagnostic endpoint reuses the established superadmin guard and does not expose data to rejected users',async()=>{
 const source=fs.readFileSync(require.resolve('../server.js'),'utf8'),start=source.indexOf("app.get('/api/app/firebase-usage'"),end=source.indexOf('// Shared across webapp',start);
 let handler,allowed=false,checked=0,monitored=0,snapshots=0;const sandbox={app:{get:(_p,h)=>handler=h},route:fn=>fn,appAccounts:{bridgeAdmin:async()=>{checked++;if(!allowed)throw Object.assign(Error('forbidden'),{status:403});}},projectFirebaseUsage:{read:async()=>{monitored++;return {status:'unavailable'};}},firestoreUsage:{snapshot:()=>{snapshots++;return {};}}};
 vm.runInNewContext(source.slice(start,end),sandbox);await assert.rejects(handler({}, {json(){throw Error('leaked');}}),{status:403});assert.equal(monitored,0);assert.equal(snapshots,0);allowed=true;await handler({}, {json:value=>assert.equal(value.ok,true)});assert.equal(checked,2);assert.equal(monitored,1);assert.equal(snapshots,1);
});
