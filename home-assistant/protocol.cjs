'use strict';
const crypto=require('node:crypto');
const fail=(status,code,message)=>Object.assign(new Error(message||code),{status,code});
const hash=s=>crypto.createHash('sha256').update(s).digest('hex');
const id=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const entity=s=>typeof s==='string'&&/^(switch|light)\.[a-z0-9_]{1,150}$/.test(s);
// These two native inching relays were explicitly identified and verified locally.
const pulseProfiles={
 '1000ac81a0':{model:'0285',entityId:'switch.cancello_landriano_sonoff_1000ac81a0_1',pulseMs:1000},
 '10028e5762':{model:'MINI-D',entityId:'switch.basculante_sonoff_10028e5762_1',pulseMs:500}
};
const pulseProfile=d=>{const p=pulseProfiles[d?.deviceId];return p&&d.model===p.model&&d.entityId===p.entityId?p:null;};
function binding(input){
 if(!input||!id(input.owner)||!id(input.accountId)||typeof input.workspaceId!=='string'||!input.workspaceId||input.workspaceId.length>160||typeof input.workspaceName!=='string'||!input.workspaceName.trim()||input.workspaceName.length>100||!Array.isArray(input.devices)||!input.devices.length||input.devices.length>200)throw fail(400,'ha_mapping','Mappatura Home Assistant incompleta.');
 const workspaces=input.workspaces;if(workspaces!==undefined&&(!Array.isArray(workspaces)||!workspaces.length||workspaces.length>20||workspaces.some(h=>!h||typeof h.id!=='string'||!h.id||h.id.length>160||typeof h.name!=='string'||!h.name.trim()||h.name.length>100)||new Set(workspaces.map(h=>h.id)).size!==workspaces.length||!workspaces.some(h=>h.id===input.workspaceId)))throw fail(400,'ha_workspaces','Case della plancia non valide.');
 const ids=new Set(),entities=new Set();
 const devices=input.devices.map(d=>{
  if(!d||typeof d.deviceId!=='string'||!/^[a-f0-9]{10}$/i.test(d.deviceId)||!entity(d.entityId)||!['single','multi'].includes(d.kind)||typeof d.name!=='string'||!d.name.trim()||d.name.length>100||ids.has(d.deviceId)||entities.has(d.entityId))throw fail(400,'ha_mapping','Ogni relè richiede un ID PACE e una sola entità switch/light univoci.');
  ids.add(d.deviceId);entities.add(d.entityId);
  const model=d.model||'MINIR4',matter=d.source==='matter';
  if(d.source!==undefined&&!matter||matter&&(typeof model!=='string'||!model||model.length>100||!d.entityId.startsWith('switch.')||d.controlMode!==undefined||d.channels!==undefined))throw fail(400,'ha_model','Collegamento Matter non valido.');
  if(!matter&&!['MINIR4','S61STPF','G2'].includes(model)&&!pulseProfile(d))throw fail(400,'ha_model','Modello non ancora verificato per questo collegamento.');
  let channels;
  if(!matter&&model==='G2'){
   if(d.kind!=='multi'||!Array.isArray(d.channels)||d.channels.length!==2||!Array.isArray(d.outlets)||d.outlets.length!==2||d.outlets[0]!==0||d.outlets[1]!==1)throw fail(400,'ha_channels','G2 richiede due relè fisici distinti.');
   channels=d.channels.map((c,i)=>{if(!c||c.outlet!==i||!entity(c.entityId)||(i===0?c.entityId!==d.entityId:entities.has(c.entityId)))throw fail(400,'ha_channels','Canali G2 non validi.');if(i>0)entities.add(c.entityId);return {outlet:i,entityId:c.entityId};});
  }else if(d.channels!==undefined||(d.kind==='multi'&&(!Array.isArray(d.outlets)||d.outlets.length!==1||d.outlets[0]!==0)))throw fail(400,'ha_channels','Il dispositivo dispone di un solo relè fisico.');
  return {deviceId:d.deviceId,name:d.name.trim(),entityId:d.entityId,kind:d.kind,outlets:d.kind==='multi'?(channels?[0,1]:[0]):[],model,...(matter?{source:'matter'}:{}),...(!matter&&pulseProfile(d)?{controlMode:'pulse',pulseMs:pulseProfile(d).pulseMs}:{}),...(channels?{channels}:{})};
 });
 const removedDeviceIds=input.removedDeviceIds;
 if(removedDeviceIds!==undefined&&(!Array.isArray(removedDeviceIds)||removedDeviceIds.length>200||new Set(removedDeviceIds).size!==removedDeviceIds.length||removedDeviceIds.some(id=>typeof id!=='string'||! /^[a-f0-9]{10}$/.test(id))))throw fail(400,'ha_mapping','Elenco dispositivi rimossi non valido.');
 const excludedDevices=input.excludedDevices;
 if(excludedDevices!==undefined&&(!Array.isArray(excludedDevices)||excludedDevices.length>200||excludedDevices.some(d=>!d||typeof d.deviceId!=='string'||! /^[a-f0-9]{10}$/.test(d.deviceId)||ids.has(d.deviceId)||typeof d.name!=='string'||!d.name.trim()||d.name.length>100||!Array.isArray(d.outlets)||!d.outlets.length||d.outlets.some(o=>!Number.isInteger(o)||o<0||o>3)||new Set(d.outlets).size!==d.outlets.length)||new Set(excludedDevices.map(d=>d.deviceId)).size!==excludedDevices.length))throw fail(400,'ha_exclusions','Dispositivi esclusi non validi.');
 return {owner:input.owner,accountId:input.accountId,workspaceId:input.workspaceId,workspaceName:input.workspaceName.trim(),devices,...(removedDeviceIds?{removedDeviceIds:[...removedDeviceIds]}:{}),...(excludedDevices?{excludedDevices:excludedDevices.map(d=>({deviceId:d.deviceId,name:d.name.trim(),outlets:d.outlets}))}:{}),...(workspaces?{workspaces:workspaces.map(h=>({id:h.id,name:h.name.trim()}))}:{})};
}
// Older cloud catalogues advertised four channels for a single-relay MINIR4.
// Accept only the complete historical group, never an isolated virtual channel.
const legacyChannels=(d,outlets)=>(d?.model==='MINIR4'||d?.model==='MINI-D'&&d?.controlMode==='pulse')&&Array.isArray(outlets)&&outlets.length===4&&new Set(outlets).size===4&&outlets.every(o=>Number.isInteger(o)&&o>=0&&o<=3);
function safeState(s){
 if(!s||!entity(s.entity_id)||typeof s.state!=='string')throw fail(400,'ha_state','Stato Home Assistant non valido.');
 return {entity_id:s.entity_id,state:['on','off','unavailable','unknown'].includes(s.state)?s.state:'unknown',last_updated:typeof s.last_updated==='string'?s.last_updated:null};
}
const channels=d=>d.channels||[{outlet:0,entityId:d.entityId}];
const entitiesOf=c=>c.devices.flatMap(d=>channels(d).map(c=>c.entityId));
const validOutlets=(d,outlets)=>Array.isArray(outlets)&&outlets.length>0&&new Set(outlets).size===outlets.length&&outlets.every(o=>Number.isInteger(o)&&channels(d).some(c=>c.outlet===o));
module.exports={fail,hash,id,entity,binding,safeState,legacyChannels,channels,entitiesOf,validOutlets,pulseProfile};
