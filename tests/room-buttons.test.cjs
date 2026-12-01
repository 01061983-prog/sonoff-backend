'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const change=require('../room-buttons.cjs'),{channels,actionsFor}=require('../room-buttons.js');
const button={id:'button-a',name:'Lato parcheggio',type:'manuale',actions:[{deviceId:'1000000001',kind:'multi',outlets:[0],state:'on'}]};
const base=()=>({revision:8,rooms:[{id:'room-a',name:'Esterno',version:2,mode:'map',imageVersion:4,members:[{kind:'device',id:'1000000001',x:.3,y:.4,icon:'bulb'}],annotations:[{id:'label',text:'Parcheggio',x:.2,y:.2}]}],scenes:[{...button,id:'other-scene',version:1}],executions:{}});
const body=()=>({op:'room-button-upsert',roomId:'room-a',expectedRoomVersion:2,expectedSceneVersion:0});
test('create and edit a named room button atomically while preserving maps and unrelated scenes',()=>{
 const original=base(),created=change(original,body(),button,100);
 assert.deepEqual(created.rooms[0].buttons,['button-a']);assert.equal(created.rooms[0].version,3);assert.equal(created.scenes.at(-1).version,1);
 assert.deepEqual(created.rooms[0].members,original.rooms[0].members);assert.deepEqual(created.rooms[0].annotations,original.rooms[0].annotations);assert.equal(created.rooms[0].imageVersion,4);assert.deepEqual(original,base());
 const updated=change(created,{...body(),expectedRoomVersion:3,expectedSceneVersion:1},{...button,name:'Accendi metà'},200);
 assert.equal(updated.scenes.length,2);assert.equal(updated.scenes.at(-1).name,'Accendi metà');assert.equal(updated.scenes.at(-1).version,2);assert.equal(updated.revision,10);
});
test('concurrent changes, foreign rooms and scene ID collisions cannot overwrite existing data',()=>{
 assert.throws(()=>change(base(),{...body(),roomId:'foreign'},button),{code:'room_not_found'});
 assert.throws(()=>change(base(),{...body(),expectedRoomVersion:1},button),{code:'room_conflict'});
 assert.throws(()=>change(base(),body(),{...button,id:'other-scene'}),{code:'scene_conflict'});
 const first=change(base(),body(),button);assert.throws(()=>change(first,{...body(),expectedRoomVersion:3},button),{code:'scene_conflict'});
});
test('removing a button from its room retains the scenario and programmed targets',()=>{
 const first=change({...base(),programs:[{sceneId:'button-a'}]},body(),button);
 const removed=change(first,{op:'room-button-remove',roomId:'room-a',id:'button-a',expectedRoomVersion:3},null);
 assert.deepEqual(removed.rooms[0].buttons,[]);assert(removed.scenes.some(s=>s.id==='button-a'));assert.deepEqual(removed.programs,[{sceneId:'button-a'}]);
});
test('running commands and room button limits block edits before persistence',()=>{
 assert.throws(()=>change({...base(),executions:{a:{status:'running',expiresAt:101}}},body(),button,100),{code:'scene_busy'});
 const full=base();full.rooms[0].buttons=Array.from({length:30},(_,i)=>'b'+i);assert.throws(()=>change(full,body(),button),{code:'room_button_limit'});assert.equal(full.scenes.length,1);
});
test('channel selection preserves G2 channels and excludes synthetic MINIR4 channels',()=>{
 const device={deviceid:'1000000001',controlOutlets:[0,1],params:{switches:[{outlet:0},{outlet:1}]}};
 assert.deepEqual(channels(device),[0,1]);assert.deepEqual(actionsFor([{device,selected:true,action:'on',outlets:[1]}]),[{deviceId:device.deviceid,kind:'multi',state:'on',outlets:[1]}]);
 const mini={...device,controlOutlets:[0],params:{switches:[0,1,2,3].map(outlet=>({outlet}))}};assert.deepEqual(channels(mini),[0]);
 assert.throws(()=>actionsFor([{device:mini,selected:true,action:'on',outlets:[1]}]),/canale/);
 assert.throws(()=>actionsFor([{device,selected:true,action:'on',outlets:[]}]),/canale/);
});
test('fixed ON stays ON; optional toggle rejects mixed states and impulse relays',()=>{
 const device={deviceid:'1000000001',params:{switch:'off'}};
 assert.equal(actionsFor([{device,selected:true,action:'on'}])[0].state,'on');
 assert.throws(()=>actionsFor([{device,selected:true,action:'on'},{device:{...device,deviceid:'1000000002'},selected:true,action:'off'}],'toggle'),/tutte uguali/);
 const pulse=actionsFor([{device,selected:true,pulse:true,action:'pulse'}]);assert.equal(pulse[0].kind,'gate');assert.equal(pulse[0].state,'on');assert.equal(pulse[0].pulse,true);
 assert.throws(()=>actionsFor([{device,selected:true,pulse:true,action:'pulse'}],'toggle'),/impulsi/);assert.throws(()=>actionsFor([{selected:true,action:'on'}]),/disponibile/);
});
function serverFixture(){
 const source=fs.readFileSync(require.resolve('../server.js'),'utf8'),db=require('./ha-fixture.cjs')();
 const ref=db.collection('workspaces').doc('account-a');db.store.set(ref.path,base());
 let listings=0;const checks=[];
 const devices=[{deviceid:'1000000001',params:{switches:[{outlet:0},{outlet:1}]},controlOutlets:[0,1]}, {deviceid:'10028e5762',controlMode:'pulse'}];
 const sandbox={require:name=>name==='./room-buttons.cjs'?change:require(name),Date,Set,Buffer,cloudError:(status,code,message)=>Object.assign(Error(message),{status,code}),GATE_ID:'1000ac81a0',programming:null,
  listDevices:async()=>{listings++;return devices;},getSceneDatabase:()=>db,workspaceData:s=>s.data(),currentExecution:()=>null,
  assertLinkedDeviceChannels:async(_token,id,outlets)=>{checks.push({id,outlets});if(outlets?.some(n=>![0,1].includes(n)))throw Object.assign(Error('channels'),{code:'ha_channels'});}};
 const parts=[source.slice(source.indexOf('function cleanScene('),source.indexOf('function unifyPorticoScenes(')),source.slice(source.indexOf('function cleanRoom('),source.indexOf('function roomImageRef(')),source.slice(source.indexOf('function requireRoomEditor('),source.indexOf('app.get("/api/room-image"')),source.slice(source.indexOf('function validCommand('),source.indexOf('app.post("/api/toggle"')),source.slice(source.indexOf('async function changeRoom('),source.indexOf('app.post("/api/user-scenes",'))];
 vm.runInNewContext(parts.join('\n'),sandbox);
 const req={headers:{'user-agent':'Desktop fixture'},cookies:{ewelink_access:'fixture'}};
 return {db,ref,checks,listings:()=>listings,run:(b,request=req,context={ref,workspace:{id:'home-a'}})=>sandbox.changeRoomButton(context,b,request),roomRun:b=>sandbox.changeRoom({ref,workspace:{id:'home-a'}},b,req)};
}
test('room button save uses the existing workspace transaction and validates owned devices and channels without executing a command',async()=>{
 const f=serverFixture();await f.run({...body(),scene:button});assert.equal(f.db.store.get(f.ref.path).scenes.at(-1).name,button.name);assert.equal(f.checks[0].id,'1000000001');
 const next={...body(),expectedRoomVersion:3,scene:{...button,id:'new-button',actions:[{...button.actions[0],deviceId:'foreign'}]}};
 await assert.rejects(f.run(next),{code:'room_member_unavailable'});assert.equal(f.db.store.get(f.ref.path).scenes.length,2);
 await assert.rejects(f.run({...next,scene:{...button,id:'new-button',actions:[{...button.actions[0],outlets:[9]}]}}),{code:'ha_channels'});
});
test('room editing permissions and impulse constraints apply to the new operation',async()=>{
 const f=serverFixture();await assert.rejects(f.run({...body(),scene:button},{headers:{'user-agent':'iPhone'},cookies:{}}),{code:'room_editor_device'});assert.equal(f.listings(),0);
 await assert.rejects(f.run({...body(),scene:{...button,actions:[{deviceId:'10028e5762',kind:'single',state:'off'}]}}),{code:'ha_pulse'});
 await assert.rejects(f.run({...body(),scene:{...button,actions:[{deviceId:'1000000001',kind:'gate',state:'on'}]}}),{code:'ha_pulse'});
 await f.run({...body(),scene:{...button,actions:[{deviceId:'10028e5762',kind:'gate',state:'on'}]}});assert.equal(f.db.store.get(f.ref.path).scenes.at(-1).actions[0].pulse,true);
 const foreign=f.db.collection('workspaces').doc('account-b');f.db.store.set(foreign.path,{...base(),rooms:[]});await assert.rejects(f.run({...body(),scene:button},undefined,{ref:foreign,workspace:{id:'home-b'}}),{code:'room_not_found'});
});
test('ordinary room edits preserve custom buttons and the existing image',async()=>{
 const f=serverFixture();await f.run({...body(),scene:button});const room=f.db.store.get(f.ref.path).rooms[0];
 await f.roomRun({op:'room-upsert',room:{...room,name:'Stanza rinominata'},expectedVersion:3});
 const next=f.db.store.get(f.ref.path).rooms[0];assert.equal(next.name,'Stanza rinominata');assert.deepEqual(next.buttons,['button-a']);assert.equal(next.imageVersion,4);assert.equal(next.version,4);
});
