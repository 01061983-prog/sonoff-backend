/* Superadministrator-only diagnostics. Reads on open/manual refresh, no timer. */
(()=>{
 'use strict';
 const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const number=value=>new Intl.NumberFormat('it-IT').format(value||0);
 const time=value=>Number.isFinite(value)?new Date(value).toLocaleString('it-IT',{dateStyle:'short',timeStyle:'short'}):'non disponibile';
 function mount(page,request){
  if(page.querySelector('[data-firebase-usage]'))return;
  const entry=document.createElement('button');entry.type='button';entry.className='secondary-button';entry.dataset.firebaseUsage='';entry.textContent='Consumi Firebase';
  page.querySelector('.account-admin-heading').append(entry);
  const dialog=document.createElement('dialog');dialog.className='firebase-usage-dialog';dialog.setAttribute('aria-labelledby','firebaseUsageTitle');
  dialog.innerHTML='<header><div><p class="account-eyebrow">CONTROLLO CONSUMI</p><h2 id="firebaseUsageTitle">Letture Firebase</h2></div><button type="button" data-close>Chiudi</button></header><p data-message role="status"></p><div data-report></div><footer><p>Il dettaglio PACE è una stima delle letture di documenti eseguite da questo server. Si azzera al riavvio e non include altri servizi, letture degli indici o tutte le regole di fatturazione. Non sostituisce il totale del progetto.</p><button type="button" data-refresh>Aggiorna contatori</button></footer>';
  page.append(dialog);let busy=false,data;
  const report=dialog.querySelector('[data-report]'),message=dialog.querySelector('[data-message]'),refresh=dialog.querySelector('[data-refresh]');
  function render(){
   const {project:p,pace:s}=data,reads=s.totals.reads,total=s.totals;
   const available=['available','stale'].includes(p.status)&&Number.isFinite(p.reads),remaining=available?Math.max(0,50000-p.reads):null;
   const high=available&&p.reads>=40000;
   report.innerHTML=`<div class="firebase-usage-cards"><article class="${high?'usage-alert':''}"><p>Progetto · giornata Firebase</p><strong>${available?number(p.reads):'Non disponibile'}</strong><small>${available?'letture riportate da Google':'Il totale Google non è disponibile in questo momento'}</small>${available?`<meter min="0" max="50000" value="${Math.min(50000,p.reads)}" aria-label="Letture rispetto al riferimento gratuito di 50.000"></meter><small>${number(remaining)} al riferimento gratuito di 50.000${p.status==='stale'?' · dato precedente':''}</small><small>Rilevato: ${esc(time(p.observedAt))}</small>`:''}</article><article><p>PACE · dall’avvio del server</p><strong>${number(reads)}</strong><small>letture di documenti stimate</small><small>Da ${esc(time(s.startedAt))}</small></article><article><p>Collegamenti al database</p><strong>${number(total.active)}</strong><small>ascolti in tempo reale attivi</small><small>${number(total.operations)} richieste di lettura · ${number(total.errors)} errori</small></article></div>
   <p class="firebase-usage-note">Il totale Google può arrivare in ritardo ed è condiviso con i widget: viene consultato al massimo ogni 15 minuti. La giornata Firebase si azzera a mezzanotte del Pacifico${available?' (prossimo cambio: '+esc(time(Date.parse(p.periodEnd)))+')':''}. 50.000 è il riferimento gratuito, non il limite di un eventuale piano a pagamento.</p>
   ${high?'<p class="firebase-usage-warning">Il totale ha raggiunto almeno l’80% del riferimento gratuito. Controlla le attività principali qui sotto. Nessun comando o programma viene bloccato da questo avviso.</p>':''}
   <section><h3>Letture PACE per ora</h3><div class="firebase-usage-hours" role="img" aria-label="${esc(s.hours.map(h=>time(h.at)+': '+number(h.reads)+' letture').join('; ')||'Nessuna lettura rilevata')}">${s.hours.map(h=>`<div><span>${number(h.reads)}</span><i style="height:${Math.max(2,Math.round(h.reads/Math.max(1,...s.hours.map(h=>h.reads))*70))}px"></i><small>${new Date(h.at).toLocaleTimeString('it-IT',{hour:'2-digit',minute:'2-digit'})}</small></div>`).join('')}</div></section>
   <section><div class="firebase-usage-filter"><h3>Cosa consuma di più</h3><label>Mostra<select data-source><option value="">Tutte le attività</option>${[...new Set(s.rows.map(r=>r.source))].map(source=>`<option value="${esc(source)}">${esc(source)}</option>`).join('')}</select></label></div><div class="firebase-usage-table"><table><thead><tr><th>Attività / raccolta</th><th>Letture stimate</th><th>Incidenza</th><th>Richieste</th><th>Ascolti attivi</th><th>Errori</th></tr></thead><tbody>${s.rows.map(r=>`<tr data-row-source="${esc(r.source)}"><td><strong>${esc(r.source)}</strong><small>${esc(r.collection)}</small>${r.route?`<small>${esc(r.route)}</small>`:''}<small>${r.account?esc(r.account):'Plancia non attribuita'}</small></td><td>${number(r.reads)}</td><td>${reads?Math.round(r.reads/reads*100):0}%</td><td>${number(r.operations)}</td><td>${number(r.active)}</td><td>${number(r.errors)}</td></tr>`).join('')||'<tr><td colspan="6">Nessuna attività ancora rilevata.</td></tr>'}</tbody></table></div></section>
   <p class="firebase-usage-note">I contatori sono in memoria e non scrivono su Firebase. Aprire o aggiornare questa pagina richiede comunque la verifica dei tuoi permessi, conteggiata come “Diagnostica consumi”. Nessun aggiornamento automatico della pagina.</p>`;
   report.querySelector('[data-source]').onchange=event=>{for(const row of report.querySelectorAll('[data-row-source]'))row.hidden=Boolean(event.target.value&&row.dataset.rowSource!==event.target.value);};
  }
  async function load(){if(busy)return;busy=true;refresh.disabled=true;message.textContent='Caricamento dei contatori…';try{data=await request('/api/app/firebase-usage');if(!dialog.open)return;render();message.textContent='Contatori aggiornati: '+time(data.pace.observedAt);}catch(e){message.textContent=e.message||'Contatori non disponibili. Riprova.';}finally{busy=false;refresh.disabled=false;}}
  entry.onclick=()=>{dialog.showModal();if(data)render();void load();};refresh.onclick=()=>void load();dialog.querySelector('[data-close]').onclick=()=>dialog.close();
 }
 window.FirebaseUsage={mount};
})();
