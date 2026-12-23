# 0.1.5

- Il ponte attende gli stati iniziali di Home Assistant prima di collegarsi a PACE e riprova dopo un errore di rete o di sincronizzazione.
- Se una nuova entità non è ancora riconosciuta dal catalogo locale, rimane indisponibile e viene ricontrollata dopo un minuto. Gli altri dispositivi restano utilizzabili.
- Il registro indica il numero di entità disponibili e la conferma di connessione del server. La riconnessione non ripete comandi.

# 0.1.4

- Attesa limitata della conferma di ritorno a riposo dei relè a impulso, anche dopo il rilascio di sicurezza.
- Un solo impulso ON; le verifiche aggiuntive sono letture locali di Home Assistant, senza Firebase o eWeLink.

# 0.1.3

- Ricerca su richiesta delle prese Matter con un solo comando ON/OFF, senza elenco fisso di modelli.
- Aggiunta alla plancia selezionata e sostituzione esplicita di un vecchio collegamento, mantenendo identità e programmazioni PACE.
- Nessun nuovo polling Firebase o eWeLink.

# 0.1.2

- Pulsanti a impulso per i due relè verificati di cancello e basculante Landriano.
- Una sola accensione per pressione; controllo del ritorno del contatto a riposo e nessun reinvio automatico dell’impulso. La posizione non viene rilevata.
- Ricerca di tutti i modelli Sonoff registrati in Home Assistant, con compatibilità indicata.

# 0.1.1

- Ricerca e aggiunta dei dispositivi dalla plancia autorizzata.
- Gestione indipendente dei due canali G2 e dei relè MINIR4/S61STPF.
