'use strict';
const {fail}=require('./protocol.cjs');
// Removal is a reversible PACE tombstone. It never unpairs or commands hardware.
function remove(config,deviceId,schedules,workspaces,now=Date.now()){
 if(typeof deviceId!=='string'||! /^[a-f0-9]{10}$/.test(deviceId)||(!config.devices.some(d=>d.deviceId===deviceId)&&!config.excludedDevices?.some(d=>d.deviceId===deviceId)))throw fail(404,'ha_device','Dispositivo non trovato in questa plancia.');
 const references=[];
 for(const s of schedules){if(s.last?.status==='claimed'&&s.last.until>now)throw fail(409,'ha_busy','Attendi la fine della programmazione in corso.');if(s.deviceId===deviceId||s.targets?.some(t=>t.deviceId===deviceId))references.push('programmazione «'+String(s.name||'senza nome').slice(0,100)+'»');}
 for(const workspace of workspaces){if(Object.values(workspace.executions||{}).some(r=>r.status==='running'&&r.expiresAt>now))throw fail(409,'ha_busy','Attendi la fine dello scenario in corso.');for(const scene of workspace.scenes||[])if(scene.actions?.some(a=>a.deviceId===deviceId))references.push('scenario «'+String(scene.name||'senza nome').slice(0,100)+'»');for(const room of workspace.rooms||[])if(room.members?.some(m=>(m.kind==='device'||m.type==='device')&&(m.id||m.deviceId)===deviceId))references.push('stanza «'+String(room.name||'senza nome').slice(0,100)+'»');}
 if(references.length)throw fail(409,'ha_device_in_use','Prima di eliminare il dispositivo, rimuovilo da: '+[...new Set(references)].slice(0,8).join(', ')+'. Le configurazioni sono state conservate.');
 return [...new Set([...(config.removedDeviceIds||[]),deviceId])];
}
module.exports=remove;
