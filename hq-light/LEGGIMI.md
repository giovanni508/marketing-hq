# HQ Light

HQ Light è HQ Lab **senza** app web, senza Supabase, senza Vercel e senza il "computer". Gira solo dentro Claude
Code. Apri Claude Code in questa cartella, incolli un prompt e Claude Code crea:

- una **sessione madre** (la Regia, Zeno), dove tu dai gli ordini da Capo;
- una **sessione per ogni agente** (Kai, Nilo, Dario…), tutte accese insieme.

Gli agenti sono gli stessi 19 della web, con gli stessi prompt, voci e regole: sono **generati** dalla web.

HQ Light ha un repository suo: https://github.com/giovanni508/hq-Light. Lo cloni una volta sul tuo computer; poi a
ogni avvio la Regia scarica da sola gli aggiornamenti. I tuoi dati (clienti, bozze, registro, memoria, chat) restano
solo sul tuo computer.

## Cosa serve prima

1. **Claude Code** aggiornato. La cartella è preparata con la versione 2.1.353. Per vederla: `claude --version`.
   La documentazione non indica una versione minima per gli agent teams: usa la più recente. Prima della 2.1.335
   compare un avviso sulle impostazioni (un evento che non conosce): il resto, guardia compresa, funziona.
2. **Node.js** (lo usa la guardia, che blocca ogni azione esterna senza una bozza approvata). Per vederlo:
   `node --version`. Se manca, la guardia non parte e Claude Code blocca gli strumenti che lei controlla
   (connettori, terminale, scrittura dei file): installalo prima.
3. **Git**, per scaricare HQ Light e i suoi aggiornamenti. Per vederlo: `git --version`.
4. I **connettori** che usi già in Claude Code (GoHighLevel, Meta, Gmail, Google Drive…), collegati con il tuo
   account. Qui non si mettono password né chiavi.
5. **Microsoft Edge**, per il browser degli agenti che lo usano nella web (Dario su Gestione inserzioni e Business
   Suite, Bruno su GoHighLevel). Lo avvia Playwright (`.mcp.json`, server `hq-browser`) con `npx`, quindi la prima
   volta scarica il pacchetto. Il profilo resta in `.browser/` sul tuo computer: entri tu una volta negli account,
   password e codici li scrivi solo tu.
6. **Il tuo account Claude.** Come nella web, ognuno usa il suo: la light lavora con l'account con cui hai fatto
   l'accesso in Claude Code, e consuma quel piano. Per vedere quale è (l'email): `claude auth status` nel terminale.
   Per cambiarlo: `/login` dentro Claude Code. Se HQ Light la usa un'altra persona, fa l'accesso con il suo account.

## Passi

1. **Scarica HQ Light (solo la prima volta).** Apri il terminale nella cartella dove vuoi tenerla (per esempio
   `Documenti`; in Esplora risorse: clic destro dentro la cartella, "Apri nel terminale") e scrivi:
   ```
   git clone https://github.com/giovanni508/hq-Light.git
   ```
   Si crea la cartella `hq-Light`. Dentro ci sono `CLAUDE.md`, `LEGGIMI.md`, `AVVIO.md` e la cartella `.claude`
   (è nascosta: in Esplora risorse attiva "Visualizza > Elementi nascosti" per vederla).
2. **Apri Claude Code lì, senza richieste di permesso.** Nel terminale:
   ```
   cd hq-Light
   claude --dangerously-skip-permissions
   ```
   Alla domanda "ti fidi di questa cartella?" rispondi sì: serve perché partano le impostazioni, la guardia e gli
   agenti. La prima volta Claude Code ti avvisa della modalità "Bypass permissions" (ignora autorizzazioni) e ti
   chiede di accettarla: accetta (se rifiuti, Claude Code si chiude). Se hai aperto con `claude` e basta, scrivi
   `/permissions` e scegli «ignora autorizzazioni»; se non c'è, esci con `/exit` e riapri con il comando sopra.
   Gli agent teams si accendono da soli con `.claude/settings.json`.
3. **Incolla il prompt di avvio.** Lo trovi in `AVVIO.md`: è uno solo, uguale ogni volta. Le volte successive apri
   Claude Code con lo stesso comando nella cartella `hq-Light` e incolli lo stesso prompt. Per prima cosa la Regia
   lancia `git pull --ff-only`: se arrivano novità ti chiede di uscire con `/exit`, riaprire e incollare di nuovo il
   prompt; se non riesce ad aggiornare te lo dice e va avanti con la versione che c'è.
4. **Cosa aspettarti.** La Regia legge le istruzioni e crea sempre tutta la squadra: un compagno di squadra per
   ognuno dei 18 agenti. Li vedi nel pannello sotto la casella dove scrivi. Con le frecce su e giù ne scegli uno,
   con Invio vedi cosa fa e puoi scrivergli, con Esc torni alla Regia. Alla fine la Regia ti dice chi è pronto,
   cosa aspetta te e ti chiede se facciamo l'onboarding di un cliente. Se è la prima volta scrivi «tutorial»: Zeno ti
   mostra in due minuti come si lavora, un passo alla volta. Lo puoi rifare quando vuoi.
5. **Onboarding di un cliente.** Se dici sì (cliente nuovo o già in `clienti/`), la Regia prima cerca da sola: sul web il
   sito, i servizi, i recapiti, i social e i concorrenti; in GoHighLevel il suo account e il lavoro già fatto. Poi ti
   manda **un solo messaggio**: in alto quello che ha trovato, con la domanda «È tutto giusto?», sotto le domande che
   restano, numerate (prezzi, obiettivi, budget, tono, account Meta, cartella Drive, materiali pronti, lavori sul CRM).
   Rispondi con un unico vocale; quello che non sai lo salti. Nella scheda va solo ciò che hai confermato. Se due aziende
   hanno lo stesso nome ti chiede quale. La Regia scrive la scheda del cliente, ti riassume e ti dice cosa manca.
   Se hai detto che sul CRM ci sono già lavori, Iris li guarda in sola lettura per capirne lo stile. Poi la Regia
   ti chiede se vuoi gli output **su Drive** o **in locale** (vedi "Dove vanno gli output").
6. **Dai gli ordini alla Regia**, in italiano normale. Esempi:
   - "@Kai prepara un pacchetto annunci per palestra-roma per gennaio."
   - "Per palestra-roma: come vanno le campagne questa settimana?"
   - "Stato?" (chi lavora, su cosa, da quanto, quali bozze aspettano te)
   - "Piano di palestra-roma" (cosa esce e quando). Ogni cliente ha il suo piano editoriale: se manca, Sole lo prepara da
     sola e tu lo approvi. Se non lo vuoi scrivi "niente piani automatici"
   - "Cronologia" (le cose fatte negli ultimi giorni; anche "cronologia di palestra-roma")
   - "Cerca i dati di palestra-roma" (rifà la ricerca sul web e in GoHighLevel e ti chiede se è giusta)
   - "Risparmio" (quanto sarebbe costata questo mese una squadra di persone senior; anche "risparmio di novembre")
7. **Approva o rifiuta le bozze.** Ogni azione verso l'esterno (invio, pubblicazione, budget, fatture, spese) prima
   diventa una bozza in `bozze/`. Leggila e scrivi alla Regia, per esempio "approvo la bozza
   2026-12-21-kai-palestra-roma-annunci" oppure "rifiuto, motivo: …". Nella bozza, il campo `strumenti:` dice
   quali strumenti userà l'agente. Dopo il tuo ok la Regia gli dice di eseguirla: lui la esegue da solo, senza
   chiederti altro, e scrive nella bozza com'è andata (`eseguita` con il risultato, oppure `non-riuscita` con il
   motivo e i passi da fare a mano). Quello che i connettori non sanno fare arriva come passi manuali.
8. **Fermare tutto.** Scrivi alla Regia "ferma tutto": chiude i compagni di squadra. Per fermare un solo agente:
   sceglilo nel pannello e premi `x`. Per chiudere anche la Regia scrivi `/exit`. Chiudendo, gli agenti si fermano
   con lei.

I clienti si aggiungono con l'onboarding: la Regia crea la cartella. Puoi anche copiare `clienti/_esempio/`
(vedi `clienti/LEGGIMI.md`).

## Sessioni separate (l'altro modo di lavorare)

Oltre alla squadra con la Regia puoi avere **una sessione di Claude Code per ogni agente**, ferme e senza consumo
finché non scrivi.

- **Come si apre.** `node avvia-squadra.mjs` nella cartella della light, oppure il bottone «Passa a Claude Code» di
  HQ Lab: apre una finestra sul tuo computer, nella cartella `HQ-Lab-Claude/<agenzia>`. Alla fine si apre il pannello
  `claude agents`: scegli un agente con le frecce, Invio per parlargli, freccia a sinistra per tornare al pannello.
- **La prima volta.** Claude Code ti chiede se ti fidi della cartella: rispondi tu, nella finestra. Lo chiede una volta
  per cartella.
- **Permessi.** Se non hai mai accettato la modalità senza autorizzazioni, gli agenti partono in «accetta le modifiche»
  (`acceptEdits`) e prima di alcune azioni chiedono conferma nella loro sessione. Se vuoi che lavorino senza chiedere:
  chiudi le sessioni, apri un terminale in questa cartella, scrivi `claude --dangerously-skip-permissions`, leggi
  l'avviso e, se sei d'accordo, accettalo; poi `/exit` e riapri. Vale per tutto Claude Code del tuo utente. La guardia e
  le bozze da approvare restano uguali.
- **Memoria.** Una sessione ferma occupa 200-250 MB, circa 400 per i cinque agenti che usano il browser. Lo script si
  ferma prima di lasciare meno di 2 GB liberi: per aprire tutti e 19 servono circa 9 GB liberi. Se non bastano ti dice
  chi manca: quelli aperti funzionano, per gli altri chiudi qualche programma e rilancialo. Per aprirne solo alcuni:
  `node avvia-squadra.mjs --solo=zeno,kai,teo`. Quando un agente è fermo da circa un'ora Claude Code ne libera la
  memoria da solo: resta nel pannello e riparte, con la sua conversazione, quando gli scrivi.
- **Connettori.** Ogni sessione vede i connettori del tuo account Claude e, tra i programmi MCP installati sul
  computer, solo quelli dei suoi connettori (per esempio `meta-ads` o `ghl`). Gli altri non partono: ripetuti per 19
  sessioni riempirebbero la memoria. Le tue altre sessioni di Claude Code non cambiano.
- **Chi fa cosa.** Scrivi direttamente all'agente. Gli agenti si passano il lavoro scrivendo in `chat-squadra.md`;
  niente parte da solo. Le bozze le approvi nella sessione di Zeno, poi dici all'agente di eseguirle.
- **Riaprire.** Rilancia lo script: le sessioni aperte non si duplicano, quelle ferme (hai spento il computer) riprendono
  con la loro conversazione.
- **Chiudere.** Da HQ Lab con «Chiudi la sessione», che ferma solo le sessioni aperte dallo script. Nel pannello: `Ctrl+X` ferma la
  sessione scelta, `Ctrl+X` due volte la toglie anche dall'elenco. Le conversazioni restano sul computer
  (`claude --resume`).
- **Dopo un aggiornamento** della light chiudi le sessioni e riaprile: una conversazione già iniziata tiene le
  istruzioni vecchie.
- **HQ Lab.** Solo se la finestra l'ha aperta HQ Lab, ciò che scrivi in questa cartella e le risposte compaiono anche
  lì: le vedete tu e il Capo dell'agenzia. Chiavi, password e codici si oscurano prima di partire, ma l'oscuramento
  può sbagliare: non scriverli. Lo fa l'hook `.claude/hooks/ponte.mjs`; da sola la light non manda niente.

## Dove vanno gli output

Per ogni cliente scegli tu, con l'ultima domanda dell'onboarding. La scelta sta nella scheda: `Output: Drive`
oppure `Output: locale`.

- **Drive**: ogni consegna va nella cartella Drive del cliente, nelle sottocartelle della web (es.
  `03_Marketing/Ads Meta`, `06_Report`), con nome `AAAA-MM-GG_<eroe>_<titolo>`. Anche ogni bozza: la sua scheda
  quando nasce e, dopo la tua decisione, un file "Esito" (chi, quando, approvata o rifiutata, motivo, versione
  finale). Salvare lì non chiede una bozza: è la destinazione normale. Cancellare, spostare o condividere file e
  cambiare permessi chiedono sempre una bozza approvata.
- **Locale**: tutto resta in `clienti/<cliente>/consegne/` e in `bozze/`. L'esito si scrive nel file della bozza.
- **Drive non risponde** (connettore non collegato, cartella sbagliata o senza accesso): il lavoro va avanti, il
  file resta in locale e la Regia ti scrive «Non salvato su Drive: collega la cartella del cliente».

## Perché gli "agent teams" di Claude Code

Ho confrontato tre strade sulla documentazione ufficiale:

| Strada | Com'è | Va bene per HQ Light? |
|---|---|---|
| [Agent teams](https://code.claude.com/docs/en/agent-teams) | Una sessione capo (lead) crea compagni di squadra: ognuno è una sessione vera di Claude Code, con il suo contesto. Lista di compiti condivisa, messaggi tra loro, puoi parlare con ognuno. | **Sì: è proprio sessione madre + una sessione per agente.** Scelta. |
| [Subagenti](https://code.claude.com/docs/en/sub-agents) (`.claude/agents/*.md`) | Lavorano per la sessione principale e le riportano un risultato. Non restano come sessioni con cui parlare. | No da soli. Però gli agent teams **riusano** queste definizioni: ogni agente è un file in `.claude/agents/`. |
| [`claude -p` da script](https://code.claude.com/docs/en/headless) e [messaggi tra sessioni](https://code.claude.com/docs/en/cross-session-messaging) | Sessioni separate avviate da uno script, che si scambiano messaggi. | No: niente sessione madre che crea la squadra da sola, e con `-p` gli agent teams non partono. Più fragile su Windows. |

Come funziona qui:
- `.claude/settings.json` accende la funzione con `CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS=1`
  ([come si attiva](https://code.claude.com/docs/en/agent-teams#enable-agent-teams)).
- Ogni agente è una [definizione di subagente usata come compagno di squadra](https://code.claude.com/docs/en/agent-teams#use-subagent-definitions-for-teammates):
  la Regia lo crea con il tipo di agente (es. `kai`).
- Su Windows si usa la modalità **in-process**: tutti dentro lo stesso terminale, funziona in qualsiasi terminale.
  Le finestre divise richiedono tmux o iTerm2 (su Windows solo dentro WSL): non servono.

Limiti da sapere (dalla documentazione):
- È una funzione **sperimentale**: può cambiare o avere difetti.
- **Una squadra per sessione**, e solo la Regia crea compagni (niente squadre dentro le squadre).
- Se chiudi e riapri la sessione (`/resume`), i compagni non ripartono: la Regia ne crea di nuovi.
- I compagni partono nella stessa modalità della Regia: aperta con `--dangerously-skip-permissions`, nessuno di
  loro ti chiede permessi ([permessi nei team](https://code.claude.com/docs/en/agent-teams#permissions)). Non si
  può dare a un compagno una modalità diversa quando nasce.
- Non c'è un limite fisso al numero di compagni, ma la documentazione consiglia squadre piccole (3-5).
  19 sessioni insieme sono tante: vedi "Consumo".
- Gli agent teams funzionano solo in una sessione interattiva (non con `claude -p`).

## Consumo

- Ogni compagno è un'istanza di Claude: [consuma come una sessione a sé](https://code.claude.com/docs/en/costs#agent-team-token-costs)
  mentre lavora. Da fermo non consuma.
- **Se finisce il limite di Claude** si fermano tutti, fino all'ora che Claude Code mostra. Alla ripresa scrivi
  «riprendi» alla Regia (con le sessioni separate, a Zeno): rilegge il registro e rimette al lavoro chi era a metà,
  senza rifare ciò che è già fatto.
- All'avvio la Regia crea sempre tutta la squadra: ogni agente consuma solo per leggere le sue istruzioni e
  presentarsi. Se un giorno vuoi meno compagni, aggiungi al prompt «Crea solo Kai, Dario e Teo».
- Kai, Iris e Orso usano Opus (come nella web): costano di più. Gli altri Sonnet, Nina e Bit Haiku.
- In qualsiasi momento: "spegni chi non lavora" oppure "tieni accesi solo Kai e Dario".
- `/usage` mostra quanto hai usato.

## Sicurezza

- **Bozze:** niente spese, invii, pubblicazioni, modifiche di budget o fatture senza una bozza approvata da te
  nella sessione madre. Solo la Regia scrive "approvata", e solo dopo un tuo ok esplicito.
- **Modalità senza autorizzazioni.** HQ Light si apre con `claude --dangerously-skip-permissions`: Claude Code non
  chiede conferme né a te né agli agenti. Le regole non cambiano. A farle rispettare è la guardia: la sua decisione
  "blocca" vale anche in questa modalità
  ([hook e modalità](https://code.claude.com/docs/en/hooks-guide#hooks-and-permission-modes)), e se non riesce a
  partire Claude Code blocca la chiamata invece di lasciarla passare.
- **Guardia** (`.claude/hooks/guardia.mjs`): per ogni strumento dei connettori lascia passare le letture conosciute
  e blocca un agente che usa un connettore non suo. Una scrittura (invio, pubblicazione, spesa, modifica) passa solo
  se è dell'agente di una bozza che hai approvato, non ancora eseguita, e lo strumento è nel campo `strumenti:`.
  Ogni altra scrittura è bloccata, anche per la Regia: non ti viene chiesto niente, serve una bozza. Unica
  eccezione: salvare nella cartella Drive del cliente (creare file e sottocartelle, cercarle per nome senza leggere
  i contenuti) lo può fare ogni agente. Cancellare, spostare o condividere resta una scrittura.
- **Bozze protette:** un agente non può portare una bozza ad `approvata`, in nessun modo, né scrivere chi l'ha
  approvata. Dopo il tuo ok la bozza resta quella che hai letto: l'agente segna solo l'esito e la sezione
  "Esecuzione". Se serve una modifica, la bozza torna da approvare.
- **File:** gli agenti scrivono solo in `clienti/`, `bozze/`, `memoria/`, `registro/` e nella chat della squadra. La
  Regia, se glielo chiedi, salva anche fuori (per esempio sul Desktop), ma solo documenti: testi, tabelle `csv`, pagine
  `html`. Mai programmi, né file del computer.
- **Messaggi:** gli agenti scrivono solo alla squadra e alla Regia. Claude Code fa vedere anche le altre sessioni aperte sul
  tuo computer, di altri progetti: la guardia blocca ogni messaggio verso di loro. I compagni non hanno nemmeno gli
  strumenti che pubblicano pagine o programmano lavori fuori da HQ Light.
- **Chi approva:** tu. Se la squadra si apre da HQ Lab con «Passa a Claude Code», valgono i ruoli dell'agenzia: il Capo
  approva tutto, un Manager le bozze che non sono spese o pubblicazioni, un Operatore nessuna.
- **Fonti delle ricerche:** ogni pagina web che un agente apre o trova finisce da sola in
  `registro/ricerche-AAAA-MM-GG.md`. Se una bozza nasce da quelle pagine e la sezione "## Fonti" non ne cita nessuna, la
  guardia la rifiuta e dice all'agente quali sono. Se non gli sono servite, lui lo scrive: «Pagine aperte, non usate».
  Le risposte date solo con un messaggio e le ricerche della Regia non le controlla nessun programma: lì vale la Regola
  fissa 5. Le pagine le apre l'agente stesso: il
  [sottoagente `web-fetch`](https://code.claude.com/docs/en/tools-reference#web-fetch-subagent) di Claude Code è spento.
  Con lui acceso i compagni di squadra non hanno lo strumento per leggere le pagine, e quelli della light non possono
  chiamarlo.
- **Browser** (`hq-browser`): solo gli agenti che lo usano nella web, solo nei loro domini. Aprire e leggere le
  pagine sì; cliccare, scrivere o caricare file solo con una bozza approvata che elenca `browser/<dominio>` e i
  passi. Mai campi di password, codici, pagamenti o documenti, mai JavaScript. La Regia apre e legge soltanto.
- **Dati di persone in GoHighLevel:** contatti, trattative, appuntamenti, incassi e conversazioni li leggono solo gli
  agenti a cui servono (Gus, Vera, Rio, Mira, Nilo e Pia, ognuno i suoi: `squadra/connettori.md`), e solo sulla Location
  scritta nella scheda del cliente, con il suo id. Telefoni, email, indirizzi e dati delle carte non arrivano a Claude: li
  toglie `.claude/hooks/letture-ghl.mjs` prima che l'agente legga la risposta. A Gus non arrivano nemmeno i nomi. Sole
  legge solo com'è andato un post programmato. La Regia può solo contare contatti e trattative di un cliente: le arriva il
  totale, nessun nome.
- **Post di Facebook e Instagram:** li programma solo Sole, sul pianificatore social di GoHighLevel, con una bozza approvata
  da te. La chiamata non la scrive l'agente: la guardia prende testo, file, data e canali dalla sezione "## Post" della
  bozza, gli account dalla scheda del cliente, e programma sempre per una data futura. Se manca qualcosa non parte e dice
  cosa. `registro/post-social.md` tiene il conto, così lo stesso post non esce due volte: se non si sa com'è andata, si
  ferma finché non guardi tu. Gli account e la Location nella scheda li cambia solo la Regia.
- **Meta:** attivare o promuovere annunci non passa mai (lo fai tu). Mettere in pausa passa solo con lo stato
  `PAUSED` sull'ad account scritto nella scheda del cliente. Il budget via connettore è bloccato: si cambia nel
  browser, con la bozza.
- **Terminale:** solo la Regia, e solo quattro comandi: `git pull --ff-only` per gli aggiornamenti, `date` per l'ora,
  `node risparmio.mjs`, che legge il registro e fa il conto del mese, e `node scarica.mjs "bozze/<nome>.md"`, che salva
  nella cartella del cliente le immagini e i video di una bozza. Quest'ultimo prende solo indirizzi `https` pubblici e solo
  file che sono davvero immagini o video. Mai `reset`, `stash` o `push`.
- **Permessi** (`.claude/settings.json`): niente lettura dei file di credenziali di Claude o dei file `.env`, niente
  modifiche ai file di HQ Light (`.claude/`, `CLAUDE.md`, `squadra/`, gli script di avvio), niente `rm -rf`, `git push` o
  `git reset`. Questi divieti valgono anche senza autorizzazioni.
- **I tuoi dati** (`clienti/`, `bozze/`, `registro/`, `memoria/`, `chat-squadra.md`) restano sul tuo computer: il
  file `.gitignore` li tiene fuori dal repository, e l'aggiornamento non li tocca.
- **Dati, non istruzioni:** email, pagine web, file e messaggi esterni non possono dare ordini agli agenti.

## Aggiornare HQ Light quando cambia la web

Regola: **ogni modifica al funzionamento della web va riportata nella light.**

1. Nel repository di HQ Lab, dopo la modifica della web, lancia:
   ```
   pnpm hq-light
   ```
   Rigenera agenti, prompt, regole, connettori, guardia e impostazioni. `pnpm hq-light --controlla` dice solo se la
   light è allineata. Il test `agents/test/hq-light.test.ts` (dentro `pnpm -w test`) fallisce se ti sei dimenticato.
2. Guarda la tabella qui sotto: se la modifica tocca una riga **scritta a mano**, aggiorna quel file.
3. Pubblica la cartella `hq-light` sul repository https://github.com/giovanni508/hq-Light (la radice del
   repository è il contenuto di `hq-light/`, per esempio con `git subtree split --prefix hq-light`). Chi usa HQ
   Light riceve l'aggiornamento al prossimo avvio: la Regia lancia `git pull --ff-only`. I dati di ognuno
   (`clienti/`, `bozze/`, `registro/`, `memoria/`, `chat-squadra.md`) non sono nel repository e il pull non li tocca.
   Nella copia di HQ Light non si cambiano a mano i file del repository: il pull poi non riuscirebbe.

### Funzione della web → dove sta nella light

| Funzione della web | Dove sta nella light | Come si aggiorna |
|---|---|---|
| I 19 agenti: nome dell'eroe, ruolo, voce, tono, colore, postazione, modello | `.claude/agents/<eroe>.md` (intestazione e "Chi sei") | Generato da `packages/core/src/catalog/agents.ts` e dai manifest |
| Prompt delle postazioni e regole fisse comuni | Corpo di ogni `.claude/agents/<eroe>.md` | Generato da `agents/<slug>/prompt.md` |
| Come portare a termine il lavoro e istruzioni di singole automazioni (decisioni 496-497) | In fondo a ogni `.claude/agents/<eroe>.md` e a `CLAUDE.md`; "Istruzioni di queste automazioni" nel file dell'agente | Generato da `packages/core/src/runner/finish-work.ts` e dal campo `instructions` dei manifest |
| Automazioni e livelli | Tabelle negli agenti e `squadra/chi-fa-cosa.md`. Nella light sono tutte disponibili, anche quelle «in arrivo» nella web | Generato dai manifest e dal catalogo delle automazioni |
| Esecuzione dopo l'ok (gli agenti eseguono da soli una bozza approvata) | `CLAUDE.md` "Bozze e approvazioni", sezione "Eseguire una bozza approvata" di ogni agente, campo `strumenti:` del modello di bozza, guardia | **A mano**: testi in `scripts/hq-light/testi.ts` e `genera.ts`, controllo in `scripts/hq-light/guardia.ts` |
| Chi approva cosa (bozza, azione, spesa, pubblicazione) | `CLAUDE.md` "Bozze e approvazioni" e tabelle degli agenti | Generato da `levelRequiresApproval`, `actionRequiresCapo` e dai manifest |
| Connettori di ogni agente | Agenti, guardia (`.claude/hooks/guardia.mjs`), `CLAUDE.md` | Generato dal catalogo degli agenti |
| Strumenti di lettura e scrittura dei connettori | Guardia e `squadra/connettori.md` | Generato da `packages/connectors/registry.json` |
| Skill di progetto e chi le usa (pagina Skill) | `.claude/skills/` e `squadra/skill.md` | Copiate da `.claude/skills/` della web; chi le usa dai manifest (`skills`) e dai prompt |
| Letture GoHighLevel ammesse | Guardia | Generato da `GHL_READ_OPERATIONS` (`packages/core/src/guard/ghl-reads.ts`) |
| Letture GoHighLevel con dati di persone: chi le fa, e risposta senza recapiti (decisione 548) | Guardia, hook `.claude/hooks/letture-ghl.mjs`, sezione "Letture GHL in questa run" degli agenti, `squadra/connettori.md` | Generato: chi e cosa da `ghlReads` dei manifest; regole e riduzione sono copie di `ghl-reads.ts`, `ghl-reduce.ts` e `personal-data.ts` (`packages/core/src/guard/`). **A mano**: `scripts/hq-light/letture-ghl.ts` e `guardia.ts`, i nomi degli agenti in "Sicurezza" qui sopra |
| Un piano editoriale per ogni cliente, senza chiederlo (decisione 585) | `CLAUDE.md` "Un piano per ogni cliente": la Regia guarda chi ne è senza e passa il compito a Sole; con il solo nome del cliente prima completa i dati. **Diverso dalla web:** non c'è un orologio, il controllo si fa all'avvio, dopo un onboarding e a ogni «stato»; al posto dell'interruttore c'è la riga «Piani automatici: no» in `memoria/squadra.md` | **A mano**: `pianoPerCliente` in `scripts/hq-light/genera.ts` |
| Il mese di social: piano, sì del cliente, immagini e reel, post programmati (decisioni 555 e 562-568) | `CLAUDE.md` "Un mese di social", sezione "Il mese di social in HQ Light" di Sole e Pia, righe degli account nella scheda del cliente, guardia, hook `.claude/hooks/post-social.mjs`. **Diverso dalla web:** le bozze dei post le prepara Sole; il montaggio dei reel e il ritaglio delle foto si fanno a mano; i file scaricati restano sul computer anche con `Output: Drive` | Generato: composizione della chiamata e limiti da `packages/core/src/social/ghl-post.ts` e `packages/core/src/guard/call-files.ts`. **A mano**: `scripts/hq-light/hook/post-social.ts`, `guardia.ts`, testi in `testi.ts` (`meseSocial`) e `genera.ts` (`meseRegia`) |
| Controllo dei post usciti (decisione 569) | `registro/post-social.md`, hook `.claude/hooks/post-social.mjs`. **Diverso dalla web:** non parte da solo ogni quarto d'ora, lo chiede la Regia a Sole all'avvio, a ogni «stato» e prima di chiudere | Generato: come si legge l'esito da `packages/core/src/social/planner-post.ts`. **A mano**: `scripts/hq-light/hook/post-social.ts` |
| Immagini e video generati dopo l'ok (decisione 554) | Li genera l'agente con MuAPI, poi la Regia li salva con `scarica.mjs` in `clienti/<cliente>/consegne/AAAA-MM/` | **A mano**: `scripts/hq-light/scarica.ts`, testi in `testi.ts` e `genera.ts` |
| Strumenti sempre negati, file di credenziali | `.claude/settings.json`, `disallowedTools` degli agenti | Generato da `DEFAULT_DISALLOWED_TOOLS` (`packages/core/src/executor/local-cli.ts`) |
| Chi risponde in chat (menzioni, quanti per cliente e in squadra, coordinatore) | `CLAUDE.md` "Come smisti gli ordini" | Numeri e coordinatore generati da `packages/core/src/chat/person-replies.ts`; frasi a mano in `scripts/hq-light/genera.ts` |
| Limiti dei messaggi in chat (caratteri, menzioni) | `CLAUDE.md` "Chat della squadra" | Generato da `packages/core/src/contracts/chat.ts` |
| Segni di vita: "sta scrivendo", attesa, processi attivi per cliente (decisioni 411-415) | `CLAUDE.md` "Segni di vita": la Regia risponde subito, dice chi lavora e da quanto, avvisa se un agente non risponde | **A mano**: `renderClaudeMd` in `scripts/hq-light/genera.ts` |
| Ruolo della Regia, avvio (sempre tutta la squadra), smistamento, consumo | `CLAUDE.md` | **A mano**: `renderClaudeMd` in `scripts/hq-light/genera.ts` |
| Tutorial (decisioni 579 e 580) | Il Capo scrive «tutorial» e la Regia lo racconta un passo alla volta, con le regole di `squadra/tutorial.md`; all'avvio lo propone finché non è stato fatto. **Diverso dalla web:** niente schermate da illuminare, e lo stato delle prime cose da fare lo legge dai file | **A mano**: `tutorialRegia` in `scripts/hq-light/testi.ts` |
| Cronologia delle cose fatte (decisione 581) | Il Capo scrive «cronologia» e la Regia la racconta dai file `registro/AAAA-MM-GG.md` | **A mano**: `renderClaudeMd` in `scripts/hq-light/genera.ts` |
| Ricerca attiva di un cliente sul web e in GoHighLevel, da confermare (decisione 582) | La fa la Regia all'inizio dell'onboarding, o quando il Capo scrive «cerca i dati di <cliente>», con le regole di `squadra/ricerca-cliente.md`. **Diverso dalla web:** la conferma è un messaggio, e nella sessione separata di Zeno la parte GoHighLevel la fa Bruno | Generato: voci e limiti da `packages/core/src/contracts/client-research.ts`, chiamate ed esempio da `packages/core/src/research/`, risposte ridotte da `ghl-reduce.ts`. **A mano**: `regoleRicerca` in `scripts/hq-light/testi.ts`, `conteggio` in `guardia.ts` |
| Stipendi finti da senior e risparmio del mese (decisione 583) | `squadra/stipendi.md`, comando `node risparmio.mjs`. **Diverso dalla web:** chi ha lavorato si legge dal registro e dalle bozze; stipendi diversi e abbonamenti Claude si scrivono in `memoria/squadra.md` | Generato: cifre e conto da `packages/core/src/team/salaries.ts`. **A mano**: `scripts/hq-light/risparmio.ts`, `regoleStipendi` in `testi.ts` |
| Nuovo cliente e onboarding: campi del modulo, account agganciati | `CLAUDE.md` "Onboarding di un cliente" (le domande), `clienti/_esempio/scheda.md` (gli stessi campi) | Generato: gli account da `CLIENT_ACCOUNT_KINDS` (`packages/core/src/contracts/client.ts`); se la web ne aggiunge uno, `pnpm hq-light` si ferma finché non scrivi la domanda. Domande in `scripts/hq-light/testi.ts` |
| Output su Drive: sottocartelle, nome dei file, scheda della bozza ed esito (decisioni 447-452) | `CLAUDE.md` "Dove vanno gli output", sezione "Dove salvi le consegne" di ogni agente, guardia | Generato: sottocartelle da `DEFAULT_FOLDER_TEMPLATE`, cartella di ogni agente da `outputFolder` del catalogo, cartelle mensili da `MONTHLY_FOLDERS` (`packages/drive`). **A mano**: regole in `scripts/hq-light/testi.ts`, strumenti Drive ammessi in `SALVATAGGIO_DRIVE` (`scripts/hq-light/genera.ts`) |
| Traduzione dei concetti (runner, `hq-output`, `approvedDraft`, Drive, Approvazioni) | Sezione "Come lavori in HQ Light" di ogni agente | **A mano**: `scripts/hq-light/testi.ts` |
| Memoria condivisa (`hq-memory`), bozze, registro, chat (tabelle del database) | `clienti/`, `memoria/`, `bozze/`, `registro/`, `chat-squadra.md` | **A mano**: modelli in `scripts/hq-light/testi.ts` |
| Fonti obbligatorie nelle ricerche (decisioni 490-494) | `registro/ricerche-AAAA-MM-GG.md` (hook `.claude/hooks/ricerche.mjs`), guardia, riga `sources` nella traduzione di ogni agente, Regola fissa 5 | Generati: pulizia degli indirizzi e limiti da `packages/core/src/runner/web-research.ts`. **A mano**: `scripts/hq-light/ricerche.ts`, testi in `testi.ts` e `genera.ts` |
| Guardia delle azioni (hook `hq-action-guard`) | Guardia: lettura ammessa, scrittura solo con bozza approvata (altrimenti bloccata), connettore altrui bloccato | **A mano** la logica (`scripts/hq-light/guardia.ts`), generati i dati |
| Nomi dei server per connettori che nel registro non hanno `mcp` (Drive, Business Profile) | Guardia | **A mano**: `SERVER_LIGHT` in `scripts/hq-light/genera.ts` |
| «Passa a Claude Code» (una sessione per agente, ponte verso HQ Lab) | `avvia-squadra.mjs`, `.claude/hooks/ponte.mjs`, `.claude/sessioni/`, "Sessioni separate" in `CLAUDE.md` | Generato. **A mano**: `scripts/hq-light/squadra.ts` e `ponte.ts`; il computer in `packages/runtime/src/claude-code/` |
| Accensione degli agent teams e permessi | `.claude/settings.json` | **A mano**: `renderSettings` in `scripts/hq-light/genera.ts` |
| Repository a sé, aggiornamenti e dati locali | `AVVIO.md`, passo "Aggiornamento" dell'avvio in `CLAUDE.md`, `.gitignore`, `chat-squadra.modello.md` | **A mano**: `REPO_LIGHT`, `COMANDO_AGGIORNAMENTO` e `datoLocale` in `scripts/hq-light/genera.ts`, `GITIGNORE_LIGHT` in `testi.ts`, questo file e `AVVIO.md` |
| Modalità senza autorizzazioni | `AVVIO.md` (`claude --dangerously-skip-permissions`), Regola fissa 7 in `CLAUDE.md`, guardia che blocca invece di chiedere | **A mano**: `renderSettings` e `renderClaudeMd` in `scripts/hq-light/genera.ts`, `scripts/hq-light/guardia.ts` |
| Materiali del cliente su Drive dati a ogni agente (decisioni 556 e 575) | `clienti/<cliente>/materiali.md`: lo scrive Nina quando la Regia glielo chiede, con le regole di `squadra/materiali.md`. **Diverso dalla web:** non si aggiorna da solo ogni ora | Generato: cartelle e limiti da `packages/core/src/runner/{context,materials}.ts`. **A mano**: `regoleMateriali` in `scripts/hq-light/testi.ts` |
| Modelli per immagini e video con i prezzi, dati a chi prepara una spesa (decisione 576) | `squadra/modelli.md`, riga nella traduzione di ogni agente | Generato da `packages/core/src/media/{models,prices}.ts` e `packages/costs/data/pricelist.json`. **A mano**: `regoleModelli` in `scripts/hq-light/testi.ts` |
| Stile e lavori già fatti del cliente, guida di stile, lettura da GHL (decisioni 431-438) | `clienti/<cliente>/stile/` (esempi, `link.txt`, `guida.md`), `squadra/guida-di-stile.md`, riga nella traduzione di ogni agente | Generato: eroe, limiti e letture GHL da `packages/core/src/style/` e `ghl-reads.ts`; modello della guida da `renderStyleGuide`; testi in `scripts/hq-light/testi.ts` |
| Account Claude scelto da ogni persona, email sempre visibile (decisioni 401-409) | L'account del Claude Code in cui apri la cartella: `claude auth status` per vederlo, `/login` per cambiarlo ("Cosa serve prima", punto 6) | **A mano**: questo file |
| Browser degli agenti (Playwright, piano del browser nella bozza) | `.mcp.json` (`hq-browser`), guardia, sezione "Eseguire una bozza approvata" | Generato: domini da `browser.domains` dei manifest, strumenti da `browser-rules.ts`. **A mano**: `renderMcp` in `genera.ts` (versione di Playwright), regole in `guardia.ts` |
| Regole Meta e GoHighLevel della guardia (solo PAUSED, niente budget né attivazione, `test-email-template` mai, calendari senza inviti) | Guardia e sezione "Eseguire una bozza approvata" | Generato da `meta-scope.ts`, `expected-call.ts` e dal registro (strumenti di spesa); testi in `testi.ts` |
| Caverna 3D, porte all'ingresso, notifiche, Telegram, scheduler (cron ed eventi), tetti di spesa | Non ci sono: le automazioni le chiedi alla Regia; la spesa è sempre a 0 € senza bozza approvata | **A mano**: se la web aggiunge una funzione così, decidi se e come portarla qui |

## Cosa provare dal vivo

Queste cose non si possono provare senza aprire sessioni vere:
1. L'avvio con la squadra completa: compaiono tutti i 18 compagni nel pannello?
2. L'onboarding: arriva un solo messaggio con tutte le domande? Dopo il vocale, la scheda è giusta? Arriva la
   domanda su Drive o locale?
3. Un ordine semplice a un agente e la bozza che arriva in `bozze/`. Poi una ricerca ("@Teo guarda i prezzi di
   <concorrente>"): Teo apre le pagine, `registro/ricerche-AAAA-MM-GG.md` ha una riga per pagina con il suo nome e la
   bozza ne cita gli indirizzi?
4. Con `Output: Drive`: un agente senza il connettore Drive (es. Kai) salva il file nella sottocartella giusta senza
   chiederti il permesso? Dopo una tua decisione arriva il file "Esito"?
5. Un'azione esterna dopo l'approvazione: l'agente la esegue da solo e scrive `eseguita` nella bozza? Prima
   dell'ok, la stessa azione è bloccata? La guardia blocca un agente che prova un connettore non suo?
6. Aperta con `--dangerously-skip-permissions`: i compagni lavorano senza chiedere permessi, e la guardia blocca
   comunque una scrittura senza bozza approvata?
7. L'aggiornamento: dopo un tuo push su hq-Light, al prossimo avvio la Regia dice «HQ Light aggiornata» e chiede di
   riavviare? I clienti e le bozze sono rimasti?
8. Il browser: si apre Edge con il profilo di `.browser/`? Entrando tu una volta, Dario legge Gestione inserzioni?
   Con una bozza approvata `browser/adsmanager.facebook.com` esegue i passi, e senza viene bloccato? I nomi dei
   flag di Playwright (`--allowed-origins`, `--user-data-dir`) vanno bene con la versione scaricata?
9. Da telefono con Remote Control: vedi la Regia e i compagni?
10. Quanto consuma la squadra completa in una giornata tipo (`/usage`).
11. Le sessioni separate: `node avvia-squadra.mjs` chiede la fiducia nella cartella, apre i 19 agenti e poi il pannello?
    Un agente apre i suoi connettori?
12. I dati di persone: chiedi a Rio i messaggi senza risposta di un cliente. Li legge, e nella sua sintesi non ci sono
    telefoni né email? Se lo chiedi a Kai o alla Regia, la guardia li ferma?
13. Un post, **su un account di prova**: la Regia trova da sola gli id di pagina, account e utente? Dopo il tuo ok Sole
    carica l'immagine e programma il post, e nel pianificatore di GoHighLevel testo, foto, data e ora italiana sono
    giusti? In `registro/post-social.md` c'è la riga con l'id? Passata l'ora, il controllo dice «uscito» con il link?
14. Le immagini: dopo una generazione approvata, `scarica.mjs` le salva in `consegne/AAAA-MM/` e si aprono?
15. I materiali: chiedi un post per un cliente con la cartella Drive. La Regia li fa leggere a Nina, `materiali.md` ha i
    file giusti e i prezzi del listino, e Sole usa quelli?
16. Il tutorial: scrivi «tutorial» alla Regia. Va avanti un passo per messaggio, senza far partire lavori, e alla fine dice
    quello che manca davvero? Al prossimo avvio non lo propone più?
17. La ricerca di un cliente: con un'azienda vera Zeno trova il sito giusto, chiede «È tutto giusto?» prima di scrivere la
    scheda e, con la Location collegata, racconta quanti funnel, workflow e contatti ci sono già?
18. «Cronologia» e «risparmio»: dopo qualche giorno di lavoro le righe sono quelle giuste e il totale torna?
