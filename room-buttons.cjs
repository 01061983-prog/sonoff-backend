'use strict';
const fail=(status,code,message)=>Object.assign(new Error(message),{status,code});
module.exports=function changeButton(data,body,scene,now=Date.now()){
 if(typeof body.roomId!=='string'||!/^[a-zA-Z0-9_-]{1,100}$/.test(body.roomId)||!Number.isInteger(body.expectedRoomVersion)||body.expectedRoomVersion<1)
  throw fail(400,'invalid_room','Stanza o versione non valida.');
 const rooms=[...(data.rooms||[])],index=rooms.findIndex(r=>r.id===body.roomId),room=rooms[index];
 if(!room)throw fail(404,'room_not_found','La stanza non è più disponibile.');
 if((room.version||1)!==body.expectedRoomVersion)throw fail(409,'room_conflict','La stanza è cambiata su un altro dispositivo. Riapri il pulsante prima di salvare.');
 if(Object.values(data.executions||{}).some(r=>r.status==='running'&&r.expiresAt>now))throw fail(409,'scene_busy','Attendi la conclusione del comando prima di modificare i pulsanti.');
 let scenes=[...(data.scenes||[])],buttons=[...(room.buttons||[])];
 const id=scene?.id||body.id;
 if(typeof id!=='string'||!/^[a-zA-Z0-9_-]{1,100}$/.test(id))throw fail(400,'invalid_scene','Pulsante non valido.');
 if(body.op==='room-button-upsert'){
  const sceneIndex=scenes.findIndex(s=>s.id===id),previous=scenes[sceneIndex];
  if(previous&&!buttons.includes(id))throw fail(409,'scene_conflict','Questo identificativo appartiene a un altro scenario. Riapri la stanza.');
  if(!Number.isInteger(body.expectedSceneVersion)||body.expectedSceneVersion!==(previous?(previous.version||1):0))throw fail(409,'scene_conflict','Il pulsante è cambiato su un altro dispositivo. Riaprilo prima di salvare.');
  const next={...scene,version:(previous?(previous.version||1):0)+1,updatedAt:now};
  if(sceneIndex<0)scenes.push(next);else scenes[sceneIndex]=next;
  if(!buttons.includes(id))buttons.push(id);
 }else if(body.op==='room-button-remove'){
  if(!buttons.includes(id))throw fail(404,'scene_not_found','Pulsante non presente in questa stanza.');
  // Keep the underlying scenario and its ID: existing programs still work.
  buttons=buttons.filter(button=>button!==id);
 }else throw fail(400,'invalid_operation','Operazione non valida.');
 if(buttons.length>30)throw fail(400,'room_button_limit','Puoi aggiungere al massimo 30 pulsanti per stanza.');
 rooms[index]={...room,buttons,version:(room.version||1)+1,updatedAt:now};
 if(scenes.length>200||Buffer.byteLength(JSON.stringify(scenes))>650000||Buffer.byteLength(JSON.stringify(rooms))>150000)throw fail(400,'scene_limit','Limite di elementi raggiunto nella plancia.');
 return {...data,rooms,scenes,revision:(data.revision||0)+1,updatedAt:now};
};
