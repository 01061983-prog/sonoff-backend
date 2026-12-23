'use strict';
const createHA=require('./ha-client.cjs'),createJournal=require('./journal.cjs'),{entity,pulseProfile}=require('../protocol.cjs');
module.exports=function createAgent({bridgeURL,agentId,bridgeToken,entities,restURL='http://supervisor/core/api',websocketURL='ws://supervisor/core/websocket',haToken,journalFile='/data/commands.json',WebSocket=globalThis.WebSocket,fetch=globalThis.fetch,now=Date.now,allowLocalTest=false}){
 const url=new URL(bridgeURL);if((url.protocol!=='wss:'&&!(allowLocalTest&&url.protocol==='ws:'&&['127.0.0.1','localhost'].includes(url.hostname)))||url.username||url.password||url.search||url.pathname!=='/api/ha/bridge')throw Error('An HTTPS/WSS PACE bridge URL is required');
 if(!/^[a-f0-9]{64}$/.test(agentId)||! /^[A-Za-z0-9_-]{43}\.[a-f0-9]{64}$/.test(bridgeToken)||!haToken||!Array.isArray(entities)||!entities.length||entities.some(e=>!entity(e))||new Set(entities).size!==entities.length)throw Error('Invalid local agent configuration');
 let catalogue=new Map();const allowed=new Set(entities),ha=createHA({restURL,websocketURL,token:haToken,entities,WebSocket,fetch,now}),journal=createJournal({file:journalFile,now});let socket=null,stopped=true,retry=null,heartbeat=null,failures=0,revision=null,seq=0,snapshotSent=false;
 let missing=[],checkTimer=null;
 const log=message=>console.info('[PACE] '+message);
 const indexDevices=devices=>new Map(devices.filter(d=>d.supported!==false)
   .flatMap(d=>(d.channels||[{entityId:d.entityId}]).map(c=>[c.entityId,d])));
 function send(message){if(socket?.readyState===1)socket.send(JSON.stringify(message));}
 function snapshot(){
  if(revision===null)return;
  const s=ha.snapshot();
  if(!s.ready){snapshotSent=false;send({type:'availability',available:false});return;}
  // Keep the full wire schema, without observing or authorizing unknown actuators.
  const states=s.states.concat(missing.map(entity_id=>({entity_id,state:'unknown',last_updated:null})));
  snapshotSent=true;
  send({type:'snapshot',revision,seq:++seq,states});
  if(missing.length)log('Entità locali non riconosciute: '+missing.join(', '));
  log('Stati inviati: '+states.filter(s=>['on','off'].includes(s.state)).length+'/'+states.length+
      ' disponibili, '+missing.length+' da verificare nel catalogo locale.');
 }
 ha.events.on('availability',ready=>{
  if(stopped)return;
  if(!ready){log('Home Assistant disconnesso. Attendo la riconnessione.');snapshot();return;}
  if(!socket)connect();else snapshot();
 });
 ha.events.on('state',state=>{
  if(snapshotSent&&allowed.has(state.entity_id))send({type:'states',seq:++seq,states:[state]});
 });
 function connect(){
  if(stopped||socket||retry||!ha.snapshot().ready)return;
  const ws=new WebSocket(bridgeURL);socket=ws;revision=null;snapshotSent=false;seq=0;
  let syncing=false,acknowledged=false,lastAck=now();
  const active=()=>socket===ws&&!stopped&&ws.readyState===1;
  function disconnected(){
   if(socket!==ws)return;
   socket=null;revision=null;snapshotSent=false;clearTimeout(authTimer);
   clearInterval(heartbeat);clearTimeout(checkTimer);heartbeat=checkTimer=null;
   if(stopped||retry)return;
   const delay=Math.min(60000,1000*2**Math.min(failures++,6))+Math.floor(Math.random()*500);
   log('Collegamento PACE interrotto. Riprovo tra '+Math.ceil(delay/1000)+' s.');
   retry=setTimeout(()=>{retry=null;connect();},delay);
  }
  function reset(reason){
   if(socket!==ws)return;
   if(!stopped)log(reason);
   disconnected();
   // Native Node WebSocket only permits 1000 or 3000–4999 from a client.
   ws.close();
  }
  const authTimer=setTimeout(()=>reset('Timeout di avvio PACE.'),20000);
  ws.addEventListener('close',disconnected);
  ws.addEventListener('error',()=>reset('Connessione PACE non disponibile.'));
  ws.addEventListener('open',()=>{
   if(active())send({type:'auth',agentId,token:bridgeToken,capabilities:['native-pulse-v1']});
  });
  async function synchronize(ids,nextRevision){
   if(syncing||!Array.isArray(ids)||!ids.length||ids.length>200||
      !ids.every(entity)||new Set(ids).size!==ids.length)throw Error('Invalid mapping');
   syncing=true;
   try{
    if(ids.some(e=>!allowed.has(e))){
     const found=await ha.discover();
     if(!active())return;
     catalogue=indexDevices(found);
    }
    const selected=ids.filter(e=>allowed.has(e)||catalogue.has(e));
    snapshotSent=false;
    await ha.select(selected);
    if(!active())return;
    allowed.clear();for(const e of selected)allowed.add(e);
    missing=ids.filter(e=>!allowed.has(e));
    revision=nextRevision;snapshot();
    clearTimeout(checkTimer);
    if(missing.length){
     // Integrations can finish loading after Core. Revalidate only absent entries.
     checkTimer=setTimeout(async()=>{
      if(!active()||revision!==nextRevision||syncing)return;
      try{await synchronize(ids,nextRevision);}catch{reset('Catalogo locale non disponibile.');}
     },60000);
    }
   }finally{syncing=false;}
  }
  ws.addEventListener('message',async event=>{
   if(!active())return;
   let phase='protocollo';
   try{
    const m=JSON.parse(event.data);
    if(m.type==='welcome'){
     phase='sincronizzazione iniziale';
     if(revision!==null||!Number.isSafeInteger(m.revision))throw Error('Invalid revision');
     await synchronize(m.entities,m.revision);
     if(!active())return;
     clearTimeout(authTimer);
     lastAck=now();send({type:'heartbeat'});
     heartbeat=setInterval(()=>{
      if(!active())return;
      if(now()-lastAck>=75000)return reset('Nessuna risposta da PACE.');
      send({type:'heartbeat'});
     },25000);
     return;
    }
    if(m.type==='heartbeat_ack'){
     lastAck=now();failures=0;
     if(!acknowledged){acknowledged=true;log('Connessione confermata dal server PACE.');}
     return;
    }
    if(revision===null)throw Error('Handshake required');
    if(m.type==='discover'){
     phase='ricerca locale';
     const devices=await ha.discover();
     if(!active())return;
     catalogue=indexDevices(devices);send({type:'catalogue',id:m.id,devices});return;
    }
    if(m.type==='configure'){
     phase='configurazione';
     if(!Number.isSafeInteger(m.revision)||m.revision<=revision||
        !Array.isArray(m.entities)||m.entities.some(e=>!allowed.has(e)&&!catalogue.has(e)&&!missing.includes(e)))throw Error('Unapproved entity');
     await synchronize(m.entities,m.revision);return;
    }
    phase='comando';
    if(m.type!=='command'||m.revision!==revision||! /^[a-f0-9-]{36}$/.test(m.id||'')||!allowed.has(m.entityId)||!['on','off'].includes(m.state)||!Number.isFinite(m.expiresAt)||m.expiresAt>now()+15000)throw Error('Invalid command');
    if(m.mode!==undefined&&m.mode!=='pulse')throw Error('Invalid command mode');
    const profile=m.mode==='pulse'?pulseProfile({deviceId:m.deviceId,model:m.model,entityId:m.entityId}):null;if(m.mode==='pulse'&&(!profile||m.state!=='on'))throw Error('Invalid pulse');
    const result=await journal.run(m,()=>profile?ha.pulse(m.entityId,profile.pulseMs):ha.set(m.entityId,m.state));if(socket===ws&&ws.readyState===1)send({type:'result',id:m.id,...result});
   }catch(error){
    const code=['ha_connection','ha_timeout','ha_offline','ha_service','ha_entity','ha_state'].includes(error?.code)?error.code:'invalid_message';
    reset('Errore di '+phase+' ('+code+').');
   }
  });
 }
 return {
  start(){if(stopped){stopped=false;ha.start();}},
  stop(){stopped=true;clearTimeout(retry);retry=null;clearInterval(heartbeat);clearTimeout(checkTimer);ha.stop();socket?.close();},
  ha
 };
};
if(require.main===module){
 const fs=require('node:fs'),options=JSON.parse(fs.readFileSync(process.env.PACE_AGENT_OPTIONS||'/data/options.json','utf8'));
 const agent=module.exports({bridgeURL:options.bridge_url,agentId:options.agent_id,bridgeToken:options.bridge_token,entities:options.entities,haToken:process.env.SUPERVISOR_TOKEN||process.env.HA_TOKEN,restURL:process.env.HA_REST_URL||undefined,websocketURL:process.env.HA_WS_URL||undefined,journalFile:process.env.PACE_AGENT_JOURNAL||'/data/commands.json'});
 agent.start();for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>{agent.stop();setTimeout(()=>process.exit(0),250).unref();});
}
