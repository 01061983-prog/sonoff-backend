/* Named room commands reuse the normal shared scene executor. */
(()=>{
 'use strict';
 function channels(device){
  const rows=device?.params?.switches;
  if(!Array.isArray(rows))return null;
  const physical=Array.isArray(device.controlOutlets)?device.controlOutlets:null;
  return [...new Set(rows.map(c=>c.outlet).filter(n=>Number.isInteger(n)&&n>=0&&n<128&&(!physical||physical.includes(n))))];
 }
 function actionsFor(rows,mode='command'){
  const selected=rows.filter(r=>r.selected);
  if(!selected.length||selected.length>30)throw Error('Scegli da 1 a 30 dispositivi per questo pulsante.');
  const actions=selected.map(row=>{
   const d=row.device;if(!d)throw Error('Un dispositivo non è più disponibile. Deselezionalo oppure aggiorna l’elenco.');
   if(row.pulse){if(row.action!=='pulse')throw Error('Per questo dispositivo scegli Impulso.');return {deviceId:d.deviceid,kind:'gate',state:'on',pulse:true};}
   if(!['on','off'].includes(row.action))throw Error('Scegli Accendi o Spegni per ogni dispositivo selezionato.');
   const allowed=channels(d);
   if(allowed){const outlets=[...new Set(row.outlets||[])];if(!outlets.length||outlets.some(n=>!allowed.includes(n)))throw Error('Scegli almeno un canale valido per ogni dispositivo selezionato.');return {deviceId:d.deviceid,kind:'multi',state:row.action,outlets};}
   return {deviceId:d.deviceid,kind:'single',state:row.action};
  });
  if(new Set(actions.map(a=>a.deviceId)).size!==actions.length)throw Error('Un dispositivo può comparire una sola volta nel pulsante.');
  if(!['command','toggle'].includes(mode))throw Error('Tipo di comando non valido.');
  if(mode==='toggle'&&(actions.some(a=>a.pulse)||new Set(actions.map(a=>a.state)).size!==1))throw Error('Per alternare acceso e spento scegli azioni tutte uguali, senza impulsi.');
  return actions;
 }
 function count(room){return new Set([...(room.members||[]).map(m=>m.kind+':'+m.id),...(room.buttons||[]).map(id=>'scene:'+id)]).size;}
 if(typeof module!=='undefined'&&module.exports)module.exports={channels,actionsFor,count};
 if(typeof document==='undefined')return;
 const $=id=>document.getElementById(id),escape=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 let api,draft=null,saving=false;
 function editable(){const s=api.state();return s.canEdit&&!s.readOnly&&s.ready&&!s.running;}
 function reset(){draft=null;$('roomButtonDialog')?.close();}
 function init(callbacks){
  api=callbacks;
  const dialog=document.createElement('dialog');dialog.id='roomButtonDialog';dialog.className='control-dialog room-button-dialog';dialog.setAttribute('aria-labelledby','roomButtonTitle');
  dialog.innerHTML=`<form id="roomButtonForm"><div class="room-button-heading"><div><p class="eyebrow" id="roomButtonRoom"></p><h2 id="roomButtonTitle">Crea pulsante</h2></div><button type="button" class="icon-button" data-room-button-close aria-label="Chiudi pulsante">×</button></div><label for="roomButtonName">Nome del pulsante</label><input id="roomButtonName" required maxlength="100" placeholder="Es. Accendi tutto, Accendi metà, Lato parcheggio" autocomplete="off"><label for="roomButtonMode">Comportamento</label><select id="roomButtonMode"><option value="command">Esegui le azioni scelte</option><option value="toggle">Alterna acceso / spento</option></select><p class="page-note" id="roomButtonModeHint">Ogni pressione esegue le azioni impostate. Salvare non aziona i dispositivi.</p><h3>Dispositivi e canali</h3><p class="page-note">Scegli i dispositivi di questa plancia e l’azione per ciascuno. I relè a impulso mantengono il ritorno automatico a riposo.</p><div id="roomButtonDevices" class="room-button-devices"></div><p id="roomButtonError" class="msg error" role="alert"></p><div class="room-button-footer"><button type="button" id="roomButtonRemove" class="btn-ghost-danger">Rimuovi dalla stanza</button><span></span><button type="button" class="secondary-button" data-room-button-close>Annulla</button><button type="submit" id="roomButtonSave" class="primary-button">Salva pulsante</button></div></form>`;
  document.body.append(dialog);
  dialog.querySelectorAll('[data-room-button-close]').forEach(b=>b.onclick=()=>dialog.close());
  dialog.addEventListener('cancel',event=>{if(saving)event.preventDefault();});
  $('roomButtonForm').onsubmit=save;
  $('roomButtonRemove').onclick=remove;
  $('roomButtonMode').onchange=()=>{$('roomButtonModeHint').textContent=$('roomButtonMode').value==='toggle'?'Se tutti i dispositivi scelti sono accesi, li spegne; altrimenti li accende. Non disponibile per gli impulsi.':'Ogni pressione esegue le azioni impostate. Salvare non aziona i dispositivi.';};
  $('roomButtonDevices').addEventListener('change',event=>{const row=event.target.closest('[data-room-button-device]');if(!row)return;const enabled=row.querySelector('[data-room-button-use]').checked;row.classList.toggle('is-selected',enabled);row.querySelectorAll('select,[data-room-button-channel]').forEach(input=>input.disabled=!enabled);if(enabled&&api.isPulse(api.state().devices.find(d=>d.deviceid===row.dataset.roomButtonDevice))){$('roomButtonMode').value='command';$('roomButtonMode').onchange();}});
 }
 function render(room,target,mapMode=false){
  const s=api.state(),toolbar=$('roomButtonToolbar'),mapList=$('roomButtonMapList');
  if(draft&&(draft.scope!==s.scope||!s.rooms.some(r=>r.id===draft.roomId)))reset();
  const ids=room?.buttons||[];
  toolbar.hidden=!room||(!ids.length&&!s.canEdit);
  $('roomButtonCreate').hidden=!s.canEdit||s.readOnly;
  $('roomButtonCreate').disabled=!editable()||saving;
  $('roomButtonCreate').onclick=()=>open(room.id);
  $('roomButtonCaption').textContent=room?'Pulsanti · '+room.name:'';
  mapList.hidden=!room||!mapMode||!ids.length;mapList.replaceChildren();
  if(!room)return;
  const destination=mapMode?mapList:target;
  for(const id of ids){
   const scene=s.scenes.find(scene=>scene.id===id);
   if(!scene){const missing=document.createElement('div');missing.className='scenario-unit room-missing';missing.textContent='Pulsante non disponibile negli scenari.';if(s.canEdit&&!s.readOnly){const manage=document.createElement('button');manage.textContent='Gestisci pulsante';manage.onclick=()=>open(room.id,id);missing.append(manage);}destination.append(missing);continue;}
   const tile=api.tile(scene);tile.classList.add('room-custom-button');tile.dataset.boardKey='room-button:'+id;
   const control=tile.querySelector('.scene-run'),status=tile.querySelector('.pad-state');
   if(scene.mode==='toggle'&&control&&status&&control.getAttribute('aria-busy')!=='true'&&control.dataset.offline!=='true'){
    const next=status.textContent==='Acceso'?'Spegni':'Accendi';
    if(['Acceso','Spento','Parzialmente acceso'].includes(status.textContent)){status.textContent+=' · '+next;control.setAttribute('aria-label',control.getAttribute('aria-label')+'. Tocca per '+(next==='Spegni'?'spegnere':'accendere'));}
   }
   if(s.canEdit&&!s.readOnly){tile.classList.add('is-editable');const management=document.createElement('div');management.className='room-button-management';const edit=document.createElement('button');edit.type='button';edit.className='secondary-button';edit.textContent=mapMode?'✎':'Modifica pulsante';edit.setAttribute('aria-label','Modifica pulsante '+scene.name);edit.disabled=!editable()||saving;edit.onclick=()=>open(room.id,id);management.append(edit);tile.append(management);}
   destination.append(tile);
  }
 }
 function open(roomId,id){
  if(saving||!editable())return;
  const s=api.state(),room=s.rooms.find(r=>r.id===roomId),scene=id?s.scenes.find(scene=>scene.id===id):null;
  if(!room||id&&!(room.buttons||[]).includes(id))return;
  draft={roomId,id:id||crypto.randomUUID(),roomVersion:room.version||1,sceneVersion:scene?.version||0,scope:s.scope};
  $('roomButtonTitle').textContent=id?'Modifica pulsante':'Crea pulsante';$('roomButtonRoom').textContent=room.name;
  $('roomButtonName').value=scene?.name||'';$('roomButtonMode').value=!id||scene?.mode==='toggle'?'toggle':'command';$('roomButtonMode').onchange();
  const devices=[...s.devices];for(const action of scene?.actions||[])if(!devices.some(d=>d.deviceid===action.deviceId))devices.push({deviceid:action.deviceId,name:'Dispositivo non più disponibile',missing:true});
  $('roomButtonDevices').innerHTML=devices.map(d=>{
   const action=scene?.actions.find(a=>a.deviceId===d.deviceid),pulse=api.isPulse(d),outlets=pulse?null:channels(d),selected=Boolean(action),available=!d.missing&&(!outlets||outlets.length>0),chosen=pulse?'pulse':action?.state||'on';
   return `<fieldset class="room-button-device ${selected?'is-selected':''}" data-room-button-device="${escape(d.deviceid)}"><legend>${escape(d.name||d.deviceid)}</legend><div class="room-button-device-head"><label><input type="checkbox" data-room-button-use ${selected?'checked':''} ${!available&&!selected?'disabled':''}>Usa ${escape(d.name||d.deviceid)}</label><span class="room-button-status">${d.missing?'Non disponibile':d.online?'In linea':'Non in linea'}</span></div><label>Azione<select aria-label="Azione per ${escape(d.name||d.deviceid)}" ${!selected?'disabled':''}>${pulse?'<option value="pulse">Invia impulso</option>':`<option value="on" ${chosen==='on'?'selected':''}>Accendi</option><option value="off" ${chosen==='off'?'selected':''}>Spegni</option>`}</select></label>${outlets?`<div class="room-button-channels" role="group" aria-label="Canali di ${escape(d.name||d.deviceid)}">${outlets.map(outlet=>`<label><input type="checkbox" data-room-button-channel="${outlet}" ${!action||!action.outlets||action.outlets.includes(outlet)?'checked':''} ${!selected?'disabled':''}>CH ${outlet+1}</label>`).join('')}</div>`:''}</fieldset>`;
  }).join('')||'<p>Nessun dispositivo disponibile. Cerca prima i dispositivi della plancia.</p>';
  $('roomButtonError').textContent='';$('roomButtonRemove').hidden=!id;
  $('roomButtonDialog').showModal();$('roomButtonName').focus();
 }
 function lock(value){saving=value;$('roomButtonDialog').setAttribute('aria-busy',String(value));$('roomButtonDialog').querySelectorAll('button').forEach(button=>button.disabled=value);}
 function current(){if(!draft||draft.scope!==api.state().scope||!editable())throw Error('La plancia o la connessione è cambiata. Riapri la stanza prima di salvare.');return draft;}
 async function save(event){
  event.preventDefault();if(saving)return;
  try{
   const selected=current(),s=api.state(),name=$('roomButtonName').value.trim(),mode=$('roomButtonMode').value;
   if(!name)throw Error('Scrivi il nome del pulsante.');
   const rows=[...$('roomButtonDevices').querySelectorAll('[data-room-button-device]')].map(row=>{const device=s.devices.find(d=>d.deviceid===row.dataset.roomButtonDevice);return {device,selected:row.querySelector('[data-room-button-use]').checked,action:row.querySelector('select').value,pulse:api.isPulse(device),outlets:[...row.querySelectorAll('[data-room-button-channel]:checked')].map(input=>Number(input.dataset.roomButtonChannel))};});
   const actions=actionsFor(rows,mode);lock(true);
   await api.change({op:'room-button-upsert',roomId:selected.roomId,expectedRoomVersion:selected.roomVersion,expectedSceneVersion:selected.sceneVersion,scene:{id:selected.id,name,type:'manuale',actions,...(mode==='toggle'?{mode}: {})}});
   if(draft===selected&&selected.scope===api.state().scope){$('roomButtonDialog').close();draft=null;api.notify('Pulsante salvato nella stanza. Lo trovi anche negli Scenari.');}
  }catch(error){$('roomButtonError').textContent=error.message;}finally{lock(false);api.redraw();}
 }
 async function remove(){
  if(saving)return;
  try{const selected=current();if(!window.confirm('Rimuovere il pulsante da questa stanza? Lo scenario resta disponibile in Scenari e nelle programmazioni.'))return;lock(true);
   await api.change({op:'room-button-remove',roomId:selected.roomId,id:selected.id,expectedRoomVersion:selected.roomVersion});
   if(draft===selected&&selected.scope===api.state().scope){$('roomButtonDialog').close();draft=null;api.notify('Pulsante rimosso dalla stanza.');}
  }catch(error){$('roomButtonError').textContent=error.message;}finally{lock(false);api.redraw();}
 }
 window.RoomButtons={init,render,reset,open,count};
})();
