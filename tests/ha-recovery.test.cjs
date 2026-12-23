'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {WebSocketServer}=require('ws');
const createAgent=require('../home-assistant/agent/index.cjs');
const send=(ws,m)=>ws.send(JSON.stringify(m));
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(predicate){
 const end=Date.now()+6500;
 while(!predicate()){if(Date.now()>end)throw Error('Recovery timed out');await delay(15);}
}
const initial='switch.fixture',extra='switch.extra_sonoff_1000000002_1';
async function setup(t,{broken=false,unknown=false}={}){
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'bridge-recovery-'));
 const servers=[];
 async function local(){
  const server=new WebSocketServer({host:'127.0.0.1',port:0});servers.push(server);
  await new Promise(resolve=>server.once('listening',resolve));return server;
 }
 const localHA=await local(),remote=await local();
 const session={connections:0,calls:0,snapshots:[],auth:0,ack:0};
 localHA.on('connection',ws=>{
  session.local=ws;send(ws,{type:'auth_required'});
  ws.on('message',raw=>{
   const m=JSON.parse(raw);
   if(m.type==='auth'){session.auth++;session.accept=()=>send(ws,{type:'auth_ok'});return;}
   if(m.type==='call_service')session.calls++;
   let result=null;
   if(m.type==='get_states')result=[initial,extra].map(entity_id=>({entity_id,state:'off'}));
   if(m.type==='config/entity_registry/list')result=[{entity_id:extra,platform:'sonoff',device_id:'extra'}];
   if(m.type==='config/device_registry/list')result=[{id:'extra',model:unknown?'unsupported':'MINIR4'}];
   send(ws,{type:'result',id:m.id,success:true,result});
  });
 });
 remote.on('connection',ws=>{
  session.connections++;session.remote=ws;
  ws.on('message',raw=>{
   const m=JSON.parse(raw);
   if(m.type==='auth'){
    if(broken&&session.connections===1){ws.send('{bad');return;}
    send(ws,{type:'welcome',entities:[initial,extra],revision:2});
   }
   if(m.type==='snapshot')session.snapshots.push(m.states);
   if(m.type==='heartbeat'){session.ack++;send(ws,{type:'heartbeat_ack'});}
  });
 });
 const agent=createAgent({bridgeURL:'ws://127.0.0.1:'+remote.address().port+'/api/ha/bridge',
  websocketURL:'ws://127.0.0.1:'+localHA.address().port,agentId:'a'.repeat(64),
  bridgeToken:'b'.repeat(43)+'.'+'c'.repeat(64),haToken:'fixture',entities:[initial],
  allowLocalTest:true,journalFile:path.join(tmp,'journal.json')});
 t.after(async()=>{
  agent.stop();
  await Promise.all(servers.map(server=>new Promise(resolve=>{
   for(const ws of server.clients)ws.terminate();server.close(resolve);
  })));
  fs.rmSync(tmp,{recursive:true,force:true});
 });
 agent.start();await until(()=>session.auth===1);
 return session;
}
test('delayed HA startup, server loss and HA restart recover without a single device call',async t=>{
 const s=await setup(t);await delay(100);assert.equal(s.connections,0);
 s.accept();await until(()=>s.ack===1);
 assert.deepEqual(s.snapshots[0].map(x=>x.state),['off','off']);
 s.remote.terminate();await until(()=>s.ack===2);
 s.local.terminate();await until(()=>s.auth===2);s.accept();
 await until(()=>s.snapshots.length===3);
 assert.equal(s.calls,0);
});
test('native WebSocket survives malformed welcome and retries the handshake',async t=>{
 const s=await setup(t,{broken:true});s.accept();await until(()=>s.ack===1);
 assert.equal(s.connections,2);assert.equal(s.calls,0);
});
test('unknown mapping does not expose a local state, block other relays or grant a control',async t=>{
 const s=await setup(t,{unknown:true});s.accept();await until(()=>s.ack===1);
 assert.deepEqual(s.snapshots[0].map(x=>x.state),['off','unknown']);
 send(s.remote,{type:'command',id:'a'.repeat(36),entityId:extra,state:'on',revision:2,expiresAt:Date.now()+5000});
 await until(()=>s.ack===2);assert.equal(s.calls,0);
});
