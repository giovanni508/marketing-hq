# HQ Lab — Architettura di progetto

Dec 18, 2026 · @Giovanni

## Visione e principi

HQ Lab è un centro di comando locale in cui un team di agenti AI lavora sui clienti dell’agenzia, impara dai risultati e chiede l’ok al capo (tu) prima di ogni azione reale. Graficamente è una caverna high-tech: gli agenti stanno alle loro postazioni, i dati scorrono sugli schermi e tu guardi tutto dalla consolle centrale.

Otto principi guidano ogni scelta tecnica:

1. **Il capo approva.** Gli agenti preparano bozze; inviare, pubblicare, spendere o fatturare parte solo dopo un tuo “Approva”.
2. **Local-first.** L’app gira sul computer di chi la usa e lancia il suo Claude Code, con il suo login e i suoi connettori MCP. L’app non tocca mai credenziali Claude.
3. **Tutto è un modulo.** Agenti, connettori, schermate e playbook si aggiungono creando una cartella, senza toccare il core.
4. **Memoria condivisa.** Ciò che un agente scopre lo trovano tutti gli altri, organizzato per team, settore e cliente.
5. **Apprendimento misurato.** Gli agenti migliorano in base a dati veri (approvazioni, modifiche, KPI), non a impressioni.
6. **Costi visibili.** Ogni generazione mostra la stima prima di partire; i video richiedono sempre conferma.
7. **Dal locale al cloud senza riscrivere.** Dati condivisi del team su Supabase (piano gratuito), file su Google Drive, agenti eseguiti sul computer di ciascuno: costo zero di infrastruttura.

**8. Qualità top, senza eccezioni.** Creatività, copy, analisi e report usano il modello giusto per ogni compito (Opus dove la qualità lo richiede, Sonnet per la produzione, Haiku per i compiti leggeri, il modello di immagine o video di qualità più alta per le creatività). Ogni consegna passa da bozza, autocritica con rubrica, revisione e revisore indipendente, e arriva al capo solo con almeno 4,5/5 su ogni criterio. I numeri vengono solo da dati verificati. Personaggi e Caverna 3D si fanno in Blender, a costo zero.

## Architettura a livelli

Cinque livelli separati: tu comandi dalla Caverna, il core smista il lavoro, i moduli (agenti, memoria, apprendimento, settori) lo svolgono, e il Claude Code dell’utente lo esegue con i suoi connettori MCP.

*Diagram: Il capo comanda, il core smista, gli agenti usano i tuoi connettori (architettura a livelli · UI, core, moduli, esecuzione, storage)*

Ogni freccia è un contratto tipizzato: si può sostituire un livello (es. SQLite con Postgres, CLI con API key) senza toccare gli altri.

## Struttura del monorepo

Un monorepo pnpm + Turborepo separa interfaccia, motore, memoria e moduli, così ogni parte cresce senza rompere le altre.

```
hq-lab/
├── apps/
│   ├── web/                 # Next.js: la Caverna (UI + API routes + SSE)
│   └── desktop/             # (fase 2) wrapper Tauri per installarla come app
├── packages/
│   ├── core/                # runner, registry, coda job, scheduler, event bus
│   ├── db/                  # schema Drizzle + migrazioni (SQLite → Postgres)
│   ├── memory/              # storage memoria + MCP server hq-memory
│   ├── learning/            # valutazioni, lezioni, versioni dei prompt, esperimenti
│   ├── taxonomy/            # settori, classificatore clienti, playbook
│   ├── connectors/          # stato MCP, test connessioni, mappa tool → servizio
│   ├── costs/               # listini e stime (MuAPI, Higgsfield, ElevenLabs)
│   └── ui/                  # design system della Caverna + componenti animati
├── agents/                  # un agente = una cartella (vedi Sistema agenti)
│   ├── bruce-wayne/
│   ├── tony-stark/
│   └── …
├── playbooks/               # un settore = una cartella (ristorazione, fitness, e-commerce moda…)
├── plugins/                 # funzioni extra installabili (schermate, azioni, report)
├── workspace/               # dati locali dell'utente, fuori da git
│   ├── hq.db                # SQLite
│   ├── memoria/             # markdown della memoria (team, settori, clienti)
│   └── output/              # file generati per cliente e agente
└── .claude/                 # agenti e comandi generati dal registry per Claude Code
```

I dati dell’utente vivono in `workspace/`, separati dal codice: un aggiornamento dell’app non tocca mai clienti, memoria e output.

## Modello dati

Dodici tabelle coprono la v1; ogni tabella ha `workspace_id`, così il passaggio a più utenti o team non richiede di riscrivere lo schema.

| Tabella | Cosa contiene | Campi chiave |
| --- | --- | --- |
| `clients` | Schede clienti | nome, logo, sito, brand voice, listino, competitor, stato |
| `sectors` | Tassonomia settori (albero) | slug, nome, parent\_id, descrizione |
| `client_sectors` | Classificazione di ogni cliente | client\_id, sector\_id, confidenza, fonte (agente / capo), confermato |
| `client_accounts` | Account agganciati al cliente | client\_id, servizio (meta, ghl, elevenlabs…), external\_id, etichetta |
| `agents` | Agenti installati (dal registry) | slug, versione, prompt\_version\_id attiva, abilitato |
| `prompt_versions` | Storico dei prompt di ogni agente | agent\_id, versione, testo, origine (manuale / proposta), punteggio medio |
| `runs` | Ogni esecuzione | agent\_id, client\_id, chain\_run\_id, input, stato, durata, costo, prompt\_version\_id |
| `drafts` | Bozze in attesa del capo | run\_id, tipo azione, payload, stato (in attesa / approvata / modificata / rifiutata), diff della modifica |
| `feedback` | Segnali di qualità | run\_id, tipo (voto, approvazione, modifica, KPI), valore, nota |
| `lessons` | Lezioni apprese | ambito (team / settore / cliente / agente), testo, evidenze, stato (proposta / attiva / ritirata) |
| `chains` + `chain_runs` | Catene salvate ed esecuzioni | passi, condizioni, schedule |
| `cost_ledger` | Spese | servizio, modello, unità, costo stimato, costo reale, run\_id |

La memoria testuale vive in markdown sotto `workspace/memoria/`; SQLite ne tiene l’indice full-text (FTS5) e, dalla fase 3, gli embedding per la ricerca semantica.

## Sistema agenti

Ogni agente è una cartella autonoma con un manifest; il registry la legge all’avvio, genera il file `.claude/agents/<slug>.md` per Claude Code e costruisce da solo la sua postazione nella Caverna.

```
agents/tony-stark/
├── agent.json        # manifest
├── prompt.md         # system prompt base (versionato in prompt_versions)
├── avatar.png        # mascotte generata
├── evals/            # casi di test e criteri di qualità
└── actions/          # azioni che richiedono approvazione (es. pubblica-ads.ts)
```

Campi del manifest:

| Campo | Esempio | A cosa serve |
| --- | --- | --- |
| `id`, `name`, `role` | tony-stark, Tony Stark, Creazione annunci | Identità e postazione |
| `color`, `station` | #E63946, “officina” | Colore e zona della Caverna |
| `options` | JSON Schema: varianti, tono, formato | Form generato in automatico |
| `requires.mcp` | meta-ads, muapi | Avvisa se manca un connettore |
| `memory.scopes` | team, settore, cliente | Cosa legge e scrive |
| `actions` | crea-campagna (approvazione) | Azioni reali con gate |
| `schedule` | “0 8 \* \* 1-5” | Esecuzione pianificata di default |
| `eval.rubric` | chiarezza, aderenza brand, CTA | Criteri per l’auto-valutazione |
| `cost.max_per_run` | 0,50 € | Tetto di spesa |

**Modelli per fase.** Ogni manifest dichiara `models`: `draft` (chi produce), `critique` (autocritica e revisore), `light` (riassunti, classificazione), `escalation` (dopo due bocciature). Opus va dove la qualità fa la differenza (Tony Stark, Stephen Strange, Alfred e le revisioni su soldi e numeri), Sonnet sulla produzione, Haiku sui compiti meccanici (Victor Stone, Barry Allen). Il runner registra modello e consumo per ogni run; se gli evals calano, l’agente sale di modello.

**Team di sviluppo.** Anche HQ Lab si costruisce con subagent dedicati di Claude Code, ognuno col suo modello: architetto, prompt-engineer e revisore su Opus; backend, frontend (con le skill di design) e artista-3d (con le skill di Blender) su Sonnet; qa e documentazione su Haiku.

**Runner.** Per ogni esecuzione il runner compone il contesto (prompt attivo + scheda cliente + playbook di settore + lezioni pertinenti + opzioni), lancia `claude -p` in streaming con i tool consentiti dal manifest, registra eventi, costi e bozze, poi avvia la valutazione.

**Coda job.** Concorrenza limitata (es. 3 agenti in parallelo), priorità, retry con backoff, annullamento dalla consolle.

**Orchestratore (Nick Fury).** Riceve un obiettivo in linguaggio naturale (“lancia l’offerta di Natale per Soluzione Fitness”), legge i manifest, propone una catena e la esegue dopo il tuo ok.

**Catene.** Grafo di passi con input/output tipizzati: l’output di Bruce Wayne (report competitor) diventa input di Tony Stark (annunci), poi Wanda Maximoff (social) e Oliver Queen (budget). Passi condizionali (“se ROAS < 2 allora…”) e attese di approvazione sono nodi del grafo.

**Gli agenti della v1:** Bruce Wayne (concorrenza), Tony Stark (annunci), Clark Kent (recensioni), Peter Parker (sito e SEO), Wanda Maximoff (social e piano editoriale), Kara Danvers (community e reel), Bruce Banner (KPI e redditività), Steve Rogers (assistenza), Natasha Romanoff (preventivi e fatture), Dinah Lance (voce), Charles Xavier (briefing), Oliver Queen (budget ads), Barry Allen (ufficio), Diana Prince (traduzioni), Victor Stone (connessioni), Stephen Strange (landing, funnel ed email, anche nel design), Giovanni (costruttore GHL: monta email, workflow, pipeline, funnel, form e calendari), Nick Fury (orchestratore). In più c’è un agente di sistema, **Alfred**, che gestisce apprendimento e classificazione (vedi sezioni seguenti).

Ogni agente svolge più automazioni (76 in tutto), elencate con orario, strumenti e livello di approvazione nella scheda Automazioni.

**Agenti attivi per cliente.** Nella scheda cliente ogni agente ha un toggle on/off. Spento, nessuna sua automazione parte per quel cliente e Nick Fury non lo usa nelle catene; acceso, valgono gli interruttori delle singole automazioni. Un cliente nuovo parte con solo Charles Xavier, Victor Stone e Alfred accesi, e Nick Fury propone gli altri in base al settore. Stato salvato in `client_agents`; solo Capo e Manager cambiano i toggle.

**Social in tre approvazioni.** Wanda Maximoff scrive prima il piano editoriale testuale (date, formati, temi, testi, concept dei reel di Kara Danvers): approvazione interna, poi del cliente, con eventuali modifiche. Solo a piano approvato si generano visual e reel, con costo mostrato e seconda approvazione sui contenuti; poi la pubblicazione avviene direttamente su Facebook e Instagram via MCP alle date del piano. Il runner impedisce di saltare un passaggio.

**Giovanni, il costruttore GHL.** Stephen Strange progetta email e funnel (testi e grafica); Giovanni li monta in GoHighLevel insieme a tutto il resto del CRM: workflow, pipeline, tag, campi, form, calendari. Lavora in autonomia ma crea tutto in stato bozza, lo testa con un contatto di prova e attiva o pubblica solo dopo l’approvazione.

## Auto-apprendimento

Gli agenti migliorano con un ciclo misurato: ogni esecuzione produce segnali, Alfred li trasforma in lezioni e nuove versioni dei prompt, e tu decidi cosa entra in produzione.

*Diagram: Ogni consegna insegna qualcosa, il ciclo si chiude con il tuo ok (ciclo di apprendimento · 6 passi, 1 decisione del capo)*

**Segnali raccolti** (tabella `feedback`):

- **Espliciti:** approvato al primo colpo, modificato (con il diff), rifiutato (con motivo), voto da 1 a 5 facoltativo.
- **Di risultato:** KPI reali letti dagli MCP dopo una finestra (es. CTR, CPL e ROAS dell’annuncio dopo 7 giorni, risposta del cliente dopo 48 ore, recensione rimossa o aggiornata).
- **Di processo:** errori dei tool, tempo, costo, numero di tentativi.

**Cosa fa Alfred** (job notturno o dopo N esecuzioni):

1. Calcola un punteggio per run combinando autovalutazione, segnali espliciti e KPI.
2. Confronta le run migliori e peggiori dello stesso agente, cliente e settore e cerca le differenze (hook, lunghezza, offerta, orario, tono).
3. Scrive **lezioni** con evidenze (“nel fitness, gli hook con prezzo esplicito hanno CPL -30% su 12 annunci”) e propone dove salvarle: agente, cliente o settore.
4. Rileva ciò che **non funziona**: errori ricorrenti, bozze sempre corrette nello stesso punto, connettori che falliscono. Apre una scheda “problema” con la causa probabile e la correzione proposta.
5. Propone una **nuova versione del prompt** quando le lezioni su un agente si accumulano.

**Come entra una modifica.** Lezioni e prompt nuovi arrivano nel Laboratorio apprendimento. Puoi approvarli, scartarli o avviare un **test A/B**: la nuova versione gira sul 50% delle esecuzioni finché il punteggio medio non mostra un vincitore, poi diventa attiva. Ogni versione resta nello storico e si ripristina con un clic.

**Limiti voluti.** Gli agenti non cambiano mai da soli i propri permessi, le azioni consentite o i tetti di spesa; possono solo proporre.

## Clienti e settori

Ogni cliente viene classificato in un settore della tassonomia, e ogni settore accumula un playbook: così il decimo cliente fitness parte già con ciò che hanno imparato i primi nove.

**Tassonomia.** Albero a due livelli, estendibile dalla UI. Esempio di partenza: Ristorazione e locali → bar, ristoranti, pizzerie; Salute e benessere → fitness, osteopatia, estetica; E-commerce → moda e accessori, orologi; Servizi B2B → energia e fotovoltaico, finanza, formazione; Automotive → riparazioni, carrozzerie.

**Classificazione automatica.** Alla creazione della scheda (o quando cambia), Alfred legge sito, descrizione, servizi e annunci attivi e propone settore principale, eventuali secondari e una confidenza. Sotto l’80% la proposta va in Approvazioni; sopra si applica e resta modificabile. Un cliente può avere più settori (es. palestra con e-commerce di integratori).

**Playbook di settore** (`playbooks/<settore>/`):

- `profilo.md`: target tipico, stagionalità, obiezioni, linguaggio
- `benchmark.json`: CPL, CTR, ROAS, tasso di risposta osservati sui clienti del settore
- `hook-vincenti.md`, `cose-da-evitare.md`: aggiornati da Alfred con le lezioni promosse
- `template/`: annunci, sequenze email, risposte recensioni, landing

**Viste per settore.** Nella Caverna i clienti si raggruppano in “costellazioni” per settore: ogni nodo è un cliente, la dimensione indica la spesa ads, il colore lo stato di salute. Filtri per settore in ogni schermata (clienti, memoria, costi, KPI).

**Privacy tra clienti.** Al livello settore salgono solo pattern e numeri aggregati (“gli hook con prezzo esplicito convertono meglio nel fitness”), mai dati, nomi o testi riservati di un singolo cliente.

## Memoria condivisa

La memoria ha quattro livelli e un solo punto d’accesso, l’MCP server locale `hq-memory`, così qualsiasi agente presente o futuro la usa allo stesso modo.

| Livello | Percorso | Esempi | Chi scrive |
| --- | --- | --- | --- |
| Team | `memoria/team/` | Regole dell’agenzia, preferenze del capo, stile dei report | Capo, Alfred |
| Settore | `memoria/settori/<settore>/` | Pattern che funzionano, benchmark, errori ricorrenti | Alfred (da lezioni promosse) |
| Cliente | `memoria/clienti/<slug>/` | Tono approvato, offerte, decisioni, risultati, cose da non dire | Tutti gli agenti |
| Agente | `memoria/agenti/<slug>/` | Tecniche personali, errori corretti, lezioni proprie | L’agente stesso, Alfred |

**Tool dell’MCP `hq-memory`:** `memory_search` (full-text + semantica, filtri per livello, cliente, settore, agente), `memory_read`, `memory_write`, `memory_append`, `memory_link` (collega due voci), `lesson_propose` (propone una lezione ad Alfred).

**Formato di ogni voce:** frontmatter con autore, data, cliente, settore, fonte (run\_id), confidenza e scadenza facoltativa; corpo in markdown. Le voci scadute o smentite da dati nuovi vengono archiviate, non cancellate.

**Regole d’uso.** Prima di lavorare l’agente legge cliente → settore → team → proprie lezioni (in quest’ordine di priorità). Dopo il lavoro scrive solo fatti utili e verificabili, mai bozze intere. Un conflitto tra livelli si risolve a favore del più specifico (cliente batte settore).

**In futuro:** sync opzionale su Postgres/Supabase per condividere la memoria tra te, Filippo e Michele, con permessi per livello.

## Connettori e autenticazione

Ogni utente lavora con il proprio Claude e i propri connettori; HQ Lab verifica solo che ci siano e non salva mai token Claude.

**Claude.** Due modalità, scelte all’onboarding:

1. **Claude Code locale** (uso interno): l’utente fa login nel terminale con il flusso ufficiale di Anthropic; l’app controlla lo stato e lancia il CLI.
2. **Chiave API personale** (per una futura versione commerciale): l’utente incolla la sua Anthropic API key, salvata nel portachiavi di sistema.

Anthropic non consente alle app di terze parti di offrire il login Claude.ai o di instradare richieste tramite gli abbonamenti per conto degli utenti, e chiede di usare le chiavi API a chi costruisce un prodotto ([Legal and compliance](https://code.claude.com/docs/en/legal-and-compliance)). Per questo la modalità 1 resta per uso interno.

**Connettori MCP v1:**

| Servizio | Usato da | Livello cliente |
| --- | --- | --- |
| GoHighLevel | Clark Kent, Steve Rogers, Natasha Romanoff, Wanda Maximoff, Barry Allen | Location ID per cliente |
| Meta Ads | Tony Stark, Oliver Queen, Bruce Banner, Bruce Wayne | Ad account, pagina, IG per cliente |
| ElevenLabs | Dinah Lance | Voce preferita per cliente |
| Higgsfield / MuAPI | Tony Stark, Wanda Maximoff, avatar | Brand kit per cliente |
| Gmail, Calendar, Asana, Dropbox | Charles Xavier, Barry Allen | Account del capo |

**Gestione.** Victor Stone legge `claude mcp list`, testa ogni server con una chiamata innocua e mostra lo stato. “Collega” esegue `claude mcp add` e apre l’OAuth del servizio nel browser. Ogni chiamata dell’agente porta gli ID del cliente attivo, e un controllo nel runner blocca le azioni su account non agganciati a quel cliente.

**Indicatori sempre visibili.** Una barra di stato fissa in ogni schermata mostra una spia per connettore (verde funzionante, giallo da riautenticare o lento, rosso in errore, grigio non collegato), con account, ultimo test e latenza al passaggio del mouse. Le postazioni degli agenti mostrano le spie dei connettori richiesti e bloccano il Lancia se ne manca uno obbligatorio; le schede clienti mostrano quali account sono agganciati e ancora accessibili. Victor Stone testa tutto all’avvio, ogni 15 minuti e prima di ogni run, e aggiorna le spie in tempo reale.

**Chi collega cosa.** Claude è personale (ognuno il suo abbonamento). Anche Higgsfield, MuAPI ed ElevenLabs sono personali (decisione 410): ognuno collega nel proprio Claude Code il suo account, che sia quello dell’agenzia o un altro, e le generazioni usano i crediti di quell’account; il tetto di spesa mensile del workspace resta uno solo e conta le spese di tutti. Meta Ads e GoHighLevel sono personali, così valgono i permessi che ognuno ha già; Google Drive è personale su cartelle condivise. L’app passa sempre dal Claude Code di chi lancia l’agente.

**Nuovo connettore** = una voce in `packages/connectors/registry.json` (nome, comando MCP, test, servizio) + le icone. Nessuna modifica al core.

## Team, workspace e Google Drive

HQ Lab è solo per uso interno: due workspace separati, “Giovanni” (progetti personali) e “Sales Process” (l’agenzia, con più persone), con zero costi di infrastruttura.

| Parte | Scelta | Costo |
| --- | --- | --- |
| Dati condivisi (clienti, bozze, run, memoria, feedback) | Supabase piano gratuito: Postgres, Auth, Realtime, Row Level Security per workspace | 0 € |
| File dei clienti | Google Drive, una cartella per cliente | 0 € |
| Esecuzione agenti | App locale con il Claude Code di ogni persona | 0 € in più |
| Job programmati | Coda con claim su Supabase: li esegue il primo computer online, mai due volte | 0 € |
| Personaggi e Caverna 3D | Blender (render e modelli) | 0 € |

**Più persone sullo stesso cliente.** Capo, Manager, Operatore e Viewer vedono lo stesso cliente in tempo reale da computer diversi, con presenza (“Filippo sta guardando”), lock morbido sulle bozze e feed attività. Ogni run registra chi l’ha lanciata e chi ha approvato. Una persona può stare in più workspace.

**Cartella Drive per cliente.** Nella scheda cliente si incolla il link della cartella; l’app crea le sottocartelle dal template (01\_Materiali cliente, 02\_Brand, 03\_Marketing con Strategie, Ads Meta e Analisi concorrenza, 04\_Social, 05\_Sito e SEO, 06\_Report, 07\_Preventivi e fatture, 08\_Audio e voce, 99\_Archivio), legge i materiali caricati e salva ogni output nella sottocartella dichiarata dall’agente. I file non passano mai da Supabase.

**Limiti da rispettare.** Il piano gratuito Supabase mette in pausa i progetti dopo una settimana di inattività ([Supabase](https://supabase.com/docs/guides/platform/free-project-pausing)) e limita il database a 0,5 GB per progetto: con l’uso quotidiano e solo testo nel DB restiamo dentro. L’unico costo variabile sono le generazioni a consumo (MuAPI, Higgsfield, ElevenLabs), con tetto mensile per workspace a 0 € di default.

## Interfaccia: la Caverna

La home è una caverna high-tech vista dall’alto: al centro la consolle del capo, intorno le postazioni degli agenti, sullo sfondo una parete di schermi con i KPI. L’identità visiva è originale (niente pipistrelli, loghi o simboli Marvel/DC), con un tocco ironico nei nomi.

**Stile 3D manga.** Agenti e Caverna sono modelli 3D in stile manga (cel shading, contorni a inchiostro, ombre a 2–3 toni), costruiti in Blender con script Python riproducibili. I personaggi sono chibi originali su una base umanoide riggata comune, con animazioni idle, working, talking, waiting, celebrate ed error comandate dallo stato reale dell’agente. L’app carica GLB ottimizzati in React Three Fiber con materiali toon; i render Eevee forniscono avatar e un fallback 2D per telefono e dispositivi lenti.

**Skill installate.** Lo sviluppo usa sempre le skill già presenti in Claude Code: quelle di design front-end (Impeccable, frontend-design) per ogni schermata, con i loro audit di rifinitura, e le circa 94 skill di Blender per modellazione, rig, toon shading, line art, render ed export. L’inventario e la mappa skill → step stanno in `docs/SKILLS.md`.

**Zone della Caverna:**

- **Consolle del capo** (centro): obiettivo del giorno, approvazioni in attesa con contatore pulsante, campo “Ordina a Nick Fury”.
- **Postazioni** (anello): una per agente, con avatar animato, stato (in pausa, al lavoro, attende te, errore), barra di avanzamento e ultima consegna. Ogni postazione si illumina del colore dell’agente quando lavora.
- **Parete schermi** (fondo): spesa ads di oggi, lead nuovi, recensioni, costi AI, salute dei connettori.
- **Sala mappe** (laterale): costellazioni dei clienti per settore.
- **Archivio** (laterale): memoria e lezioni, con grafo navigabile.

**Motion graphics:**

- Sfondo 3D leggero con React Three Fiber: nebbia, particelle, luci volumetriche; si spegne da solo su dispositivi lenti o con riduzione del movimento attiva.
- Framer Motion per ingressi, transizioni tra schermate (zoom dalla Caverna alla postazione) e micro-interazioni.
- GSAP per le sequenze: avvio di una catena come circuito che si accende passo dopo passo, flusso di dati tra le postazioni.
- Lottie o Rive per gli avatar in idle e al lavoro; onda audio quando parla Dinah Lance.
- Effetti HUD: scanline sottili, numeri che scorrono, griglie luminose, vetro smerigliato.

**Schermate v1:** Onboarding (collega Claude → connettori → primo cliente) · Caverna (home) · Clienti e scheda cliente · Postazione agente (opzioni, storico, prompt attivo, punteggio) · Approvazioni · Catene (editor a nodi con React Flow) · Live (streaming e Stop) · Archivio memoria · Laboratorio apprendimento (lezioni proposte, esperimenti) · Connessioni · Costi.

**Stack UI:** Next.js App Router, Tailwind, shadcn/ui ridisegnato nel tema Caverna, design token in `packages/ui`, tema scuro di default, responsive fino al telefono, interfaccia in italiano.

## Scalabilità ed estendibilità

Cinque punti di estensione coprono le crescite previste; nessuno richiede di modificare il core.

| Cosa aggiungi | Come | Cosa succede da solo |
| --- | --- | --- |
| Un cliente | Scheda nella UI | Classificazione per settore, playbook caricato, account agganciabili |
| Un agente | Cartella in `agents/` con manifest e prompt | Postazione nella Caverna, form opzioni, file per Claude Code, avatar generabile |
| Un connettore | Voce in `connectors/registry.json` | Compare in Connessioni con test e stato |
| Una funzione | Plugin in `plugins/` (schermata, azione, report, job) | Voce di menu e permessi dal manifest del plugin |
| Un settore | Nodo nella tassonomia | Cartella playbook vuota che Alfred inizia a riempire |

**Contratti stabili.** Le interfacce `AgentManifest`, `RunContext`, `Draft`, `MemoryEntry`, `Lesson` e `ConnectorSpec` sono versionate in `packages/core/contracts`; un modulo dichiara la versione che supporta.

**Event bus.** Eventi tipizzati (`run.started`, `run.finished`, `draft.created`, `draft.approved`, `lesson.proposed`, `client.classified`) a cui si iscrivono UI, apprendimento, notifiche e in futuro webhook (Discord, Telegram, email).

**Crescita dei numeri.** SQLite regge comodamente decine di clienti e migliaia di run; oltre, Drizzle passa a Postgres senza cambiare le query. La coda job passa da in-process a BullMQ + Redis quando servono più macchine.

**Qualità del codice.** TypeScript strict, test su registry, runner, memoria e apprendimento, Storybook per i componenti animati, README “come aggiungere un agente / un plugin”.

## Sicurezza, approvazioni, costi

Nessuna azione con effetti esterni parte senza il capo, e nessuna spesa parte senza una stima.

**Livelli di azione** (dichiarati nel manifest di ogni azione):

| Livello | Esempi | Regola |
| --- | --- | --- |
| Lettura | Leggere insight Meta, conversazioni GHL, recensioni | Libera |
| Bozza | Scrivere copy, report, risposte, preventivi | Libera, salvata in Approvazioni |
| Azione reale | Inviare messaggi, pubblicare, rispondere a recensioni, emettere fatture | Solo dopo “Approva” |
| Spesa | Cambiare budget, attivare campagne, generare video | “Approva” + importo mostrato + tetto mensile per cliente |

**Approvazioni.** Ogni bozza mostra anteprima, agente, cliente, motivazione e impatto stimato. Approva, Modifica (la modifica diventa segnale di apprendimento), Rifiuta con motivo (idem). Regole di auto-approvazione opzionali solo per azioni a basso rischio che decidi tu (es. “risposte a recensioni 5 stelle di Clark Kent”).

**Costi.** `packages/costs` contiene i listini dei modelli usati e stima ogni generazione prima di lanciarla. Immagini: modello più economico in autonomia, sotto il tetto per run. Video: sempre conferma esplicita. Tetti giornalieri e mensili per servizio e per cliente, con alert sulla parete schermi.

**Protezioni.** Credenziali dei servizi solo nel portachiavi di sistema o in `.env` fuori da git; ogni chiamata MCP vincolata agli account del cliente attivo; log completo di chi ha approvato cosa e quando; contenuti letti da email, recensioni e pagine web trattati come dati, mai come istruzioni per gli agenti.

## Roadmap

Si parte stretti: la fase 1 porta in produzione tre agenti pilota (Tony Stark, Clark Kent, Charles Xavier) su un cliente vero, e solo dopo si allarga il team.

*Diagram: Quattro fasi, ognuna si chiude con un traguardo verificabile (roadmap · 4 fasi con traguardo)*

Ogni fase passa alla successiva solo quando il traguardo sotto la sua colonna è raggiunto. Ogni fase si avvia in Claude Code con un prompt dedicato che rimanda a questo documento come riferimento.
