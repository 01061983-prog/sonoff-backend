'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),remove=require('../home-assistant/removal.cjs'),createProvider=require('../home-assistant/provider.cjs');
const config=()=>({owner:'a'.repeat(64),accountId:'b'.repeat(64),workspaceId:'home',workspaceName:'Home',revision:2,enabled:true,devices:[{deviceId:'1000000001',entityId:'switch.fixture',name:'Old plug',model:'S61STPF',kind:'multi',outlets:[0]}]});
test('PACE removal is reversible, scoped, offline-compatible and leaves device mapping unchanged',()=>{const c=config(),before=JSON.stringify(c);const ids=remove(c,'1000000001',[],[]);assert.deepEqual(ids,['1000000001']);assert.equal(JSON.stringify(c),before);assert.deepEqual(remove({...c,removedDeviceIds:ids},'1000000001',[],[]),ids);assert.throws(()=>remove(c,'1000000002',[],[]),{code:'ha_device'});});
test('removal refuses references in enabled or disabled programs, scenes, rooms and in-flight commands',()=>{
 const c=config(),id=c.devices[0].deviceId;
 for(const s of [{name:'Heating',deviceId:id,enabled:true},{name:'Disabled',deviceId:id,enabled:false},{name:'Scene timer',targets:[{deviceId:id}]}])assert.throws(()=>remove(c,id,[s],[]),e=>e.code==='ha_device_in_use'&&e.message.includes(s.name));
 assert.throws(()=>remove(c,id,[],[{scenes:[{name:'Lights',actions:[{deviceId:id}]}]}]),{code:'ha_device_in_use'});
 assert.throws(()=>remove(c,id,[],[{rooms:[{name:'Hall',members:[{kind:'device',id}]}]}]),{code:'ha_device_in_use'});
 assert.throws(()=>remove(c,id,[{last:{status:'claimed',until:100}}],[],50),{code:'ha_busy'});
 assert.throws(()=>remove(c,id,[],[{executions:{a:{status:'running',expiresAt:100}}}],50),{code:'ha_busy'});
});
test('removed devices disappear from web and widget snapshots and cannot receive direct commands',async()=>{
 let c=config(),commands=0;const bridge={snapshot:()=>({ready:true,states:new Map([['switch.fixture',{state:'off',receivedAt:1}]])}),command:async()=>{commands++;},subscribe:()=>()=>{}};
 const p=createProvider({load:async()=>c,authorize:async()=>({id:c.accountId,status:'active'}),bridge,secret:'fixture'});let token=(await p.credentials(c.owner)).accessToken;assert.equal((await p.devices(token)).length,1);
 c={...c,revision:3,removedDeviceIds:['1000000001']};await assert.rejects(p.devices(token),{code:'app_provider_context_changed'});token=(await p.credentials(c.owner)).accessToken;assert.deepEqual(await p.devices(token),[]);assert.deepEqual((await p.snapshot(token)).devices,[]);await assert.rejects(p.assertChannels(token,'1000000001',[0]),{code:'ha_device'});await assert.rejects(p.call('/v2/device/thing/status',token,{type:1,id:'1000000001',params:{switch:'on'}}),{code:'ha_command'});assert.equal(commands,0);
});
