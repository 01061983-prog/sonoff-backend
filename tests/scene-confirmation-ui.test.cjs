'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const page=fs.readFileSync(require.resolve('../index.html'),'utf8');
const accept=page.slice(page.indexOf('function acceptCloudScenes('),page.indexOf('function closeSceneStream('));
function fixture(){
 let reads=0;
 const sandbox={cloudScenes:[],cloudRooms:[],sceneWorkspace:null,cloudExecutions:{lights:{runId:'r',status:'running'}},sceneSyncMode:'live',
 sceneConfirmations:new Map(),localRunningScene:null,devicesReadSerial:1,devicesLoading:false,commandBusy:false,
 validImportedScenes:()=>true,migrationScenes:()=>[],localStorage:{setItem(){}},renderScenes(){},updateSyncLabel(){},updateControlLocks(){},loadDevices:()=>reads++,Date};
 vm.createContext(sandbox);vm.runInContext(accept,sandbox);
 return {sandbox,reads:()=>reads,accept:run=>sandbox.acceptCloudScenes({workspace:{id:'w'},scenes:[{id:'lights',actions:[{deviceId:'lamp',kind:'single',state:'on'}]}],executions:{lights:run}})};
}
test('a confirmed HA scene releases its UI lock without waiting for another device-list read',()=>{
 const f=fixture();f.accept({runId:'r',status:'succeeded',confirmationSource:'home_assistant'});
 assert.equal(f.sandbox.sceneConfirmations.size,0);assert.equal(f.reads(),0);
});
test('legacy or uncertain execution results retain the verification read',()=>{
 for(const source of [undefined,'ewelink']){const f=fixture();f.accept({runId:'r',status:'succeeded',confirmationSource:source});assert.equal(f.sandbox.sceneConfirmations.size,1);assert.equal(f.reads(),1);}
});
