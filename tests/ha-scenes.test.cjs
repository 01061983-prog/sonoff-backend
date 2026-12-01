'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync(require.resolve('../server.js'),'utf8');
function fixture({devices,failDevice}={}){
 const calls=[],logs=[],sceneId='fixture-scene',run={runId:'fixture-run'};
 let data={executions:{[sceneId]:run}};
 const provider={supports:()=>true,devices:async()=>devices};
 const context={workspace:{id:'fixture-home'},ref:{}};
 const sandbox={console:{warn:(...args)=>logs.push(args),error:()=>{}},Date,URLSearchParams,
  homeAssistant:{provider},singleRelayDevices:new Set(),GATE_ID:'1000ac81a0',
  programming:{linkedDevices:async()=>[]},
  protectManualCommands:async(_token,actions)=>({actions}),
  assertLinkedDeviceChannels:async()=>{},
  workspaceData:s=>s.data(),
  getSceneDatabase:()=>({runTransaction:async fn=>fn({get:async()=>({data:()=>data}),set:(_ref,next)=>{data=next;}})}),
  api:async(_path,_token,body)=>{calls.push(body);if(body.id===failDevice)throw Object.assign(Error('Stato non confermato da Home Assistant.'),{code:'ha_uncertain'});}
 };
 vm.createContext(sandbox);
 const listing=source.slice(source.indexOf('async function listDevices('),source.indexOf('// Validate the shared grant'));
 const execution=source.slice(source.indexOf('async function runCloudScene('),source.indexOf('function programmingSceneSignature('));
 vm.runInContext("function physicalOutlets(id,outlets){return singleRelayDevices.has(id)?outlets.filter(outlet=>outlet===0):outlets;}\n"+listing+'\n'+execution,sandbox);
 return {calls,logs,data:()=>data,run:scene=>sandbox.runCloudScene(context,run,{id:sceneId,...scene},'fixture-token')};
}
test('migrated MINIR4 toggle scenes use the physical relay even before any cloud catalogue is loaded',async()=>{
 for(const state of ['off','on']){
  const f=fixture({devices:[{deviceid:'100266ac07',productModel:'MINIR4',online:true,params:{switches:[{outlet:0,switch:state}]}}]});
  const result=await f.run({mode:'toggle',actions:[{deviceId:'100266ac07',kind:'multi',state:'on',outlets:[0,1,2,3]}]});
  assert.equal(result.status,'succeeded');assert.equal(f.calls.length,1);
  assert.deepEqual(JSON.parse(JSON.stringify(f.calls[0].params)),{switches:[{outlet:0,switch:state==='on'?'off':'on'}]});
 }
});
test('a G2 scenario retains both real channels and does not inherit the MINIR4 adaptation',async()=>{
 const f=fixture({devices:[{deviceid:'1000965dd3',productModel:'G2',online:true,params:{switches:[{outlet:0,switch:'on'},{outlet:1,switch:'on'}]}}]});
 assert.equal((await f.run({mode:'toggle',actions:[{deviceId:'1000965dd3',kind:'multi',state:'on',outlets:[0,1]}]})).status,'succeeded');
 assert.equal(f.calls[0].params.switches.length,2);assert(f.calls[0].params.switches.every(c=>c.switch==='off'));
});
test('a combined gate scene normalizes legacy pulse actions and dispatches each once',async()=>{
 const ids=['10028e5762','1000ac81a0'];
 const f=fixture({devices:ids.map(deviceid=>({deviceid,online:true,controlMode:'pulse',params:{switches:[{outlet:0,switch:'off'}]}}))});
 const result=await f.run({actions:ids.map((deviceId,i)=>({deviceId,kind:i?'gate':'multi',state:'on',outlets:i?[0]:[0,1,2,3]}))});
 assert.equal(result.status,'succeeded');assert.equal(f.calls.length,2);
 assert.deepEqual(f.calls.map(c=>c.id),ids);
 assert(f.calls.every(c=>c.params.switches.length===1&&c.params.switches[0].switch==='on'));
});
test('uncertain first pulse stops the combination and logs the exact failed action without replay',async()=>{
 const ids=['10028e5762','1000ac81a0'];
 const f=fixture({devices:ids.map(deviceid=>({deviceid,online:true,controlMode:'pulse'})),failDevice:ids[0]});
 const result=await f.run({actions:ids.map(deviceId=>({deviceId,kind:'gate',state:'on'}))});
 assert.equal(result.status,'failed');assert.equal(result.completed,0);assert.equal(f.calls.length,1);
 assert.equal(f.logs.length,1);assert.equal(f.logs[0][1].deviceId,ids[0]);assert.equal(f.logs[0][1].code,'ha_uncertain');
});

 test('only successfully completed HA scenes publish a native confirmation receipt',async()=>{
  const devices=[{deviceid:'light',online:true,params:{switch:'off'}}];
  const scene={actions:[{deviceId:'light',kind:'single',state:'on'}]};
  const ok=fixture({devices});await ok.run(scene);assert.equal(ok.data().executions['fixture-scene'].confirmationSource,'home_assistant');
  const failed=fixture({devices,failDevice:'light'});await failed.run(scene);assert.equal(failed.data().executions['fixture-scene'].confirmationSource,undefined);
 });
