# Cruscotto HQ Lab · Fase 1

_Ultimo aggiornamento: 2026-12-20, produzione completa e revisionata (decisioni 266–340)_

## Ambiente (Step 1)

| Strumento                                               | Stato                                                                                              |
| ------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Node                                                    | ✅ v24.14.0                                                                                        |
| pnpm                                                    | ✅ 12.8.2                                                                                          |
| git                                                     | ✅ 2.53 (repository locale, branch `main`)                                                         |
| Claude Code                                             | ✅ 2.1.332, loggato (`~/.local/bin/claude.exe`)                                                    |
| Blender                                                 | ✅ 5.2.2 LTS (`C:/Program Files/Blender Foundation/Blender 5.2/blender.exe`), headless funzionante |
| muapi-cli                                               | ✅ 0.2.7 (nessuna generazione: tetto 0 €)                                                          |
| Python                                                  | ✅ 3.13                                                                                            |
| Supabase CLI / Docker                                   | ❌ assenti → Postgres simulato con PGlite                                                          |
| MCP Meta Ads, Higgsfield, Google Drive, Calendar, Gmail | ✅ collegati (non usati: nessuna azione reale)                                                     |
| MCP CRM (GHL), Asana                                    | ⚠️ da autenticare (vedi DOMANDE.md, punto C)                                                       |
| GitHub | ✅ `origin` = github.com/giovanni508/marketing-hq (account giovanni508), push dopo ogni merge |

## Team di sviluppo

| Subagent | Modello | Branch | Compito | Stato |
|---|---|---|---|---|
| architetto | Opus | `main` | Monorepo, contratti, schema, RLS, seed | ✅ fatto (`8dcc91e`, 67 test verdi) |
| artista-3d | Sonnet | `feat/3d` | Kai (postazione Annunci) + Caverna, v1 | ✅ unito su `main` (rubrica 4,0–4,5: sotto soglia) |
| artista-3d (escalation) | **Opus** | `feat/3d-v2` | Kai v2 "più anime" (rubrica ≥ 4,5) + Caverna arricchita | ✅ unito su `main`, stile approvato |
| artista-3d (personaggi) | **Opus** | `feat/3d-personaggi` | Colori delle postazioni dal catalogo, pipeline generalizzata, Nilo e Mira (vecchio stile, Mira WIP `a59e4ae`) | ⏸️ fermato per il cambio di stile (decisione 80); con gli script di `a59e4ae` Nilo supera il budget (15.051 triangoli) |
| artista-3d (eroi) | **Opus** | `feat/3d-eroi` | Kai supereroe originale (rubrica ≥ 4,5, aspetto da supereroe 4,5) + Caverna sci-fi realistica (PBR, luce cotta con Cycles) | ✅ unito su `main`; **approvato da Giovanni** |
| artista-3d (eroi completi) | Opus | `feat/3d-eroi-completi` | Nilo, Mira, Orso da eroi originali, completi e animati (rubrica ≥ 4,5, 0 compenetrazioni) | ✅ unito su `main` (`7949106`), GLB e avatar nell'app (`1320d96`), visti nella Caverna dell'anteprima |
| artista-3d (ritratti) | Opus | `feat/3d-eroi-ritratti` | 15 ritratti da eroi originali (Teo, Lin, Sole, Pia, Gus, Rio, Vera, Eco, Dario, Nina, Ada, Bit, Iris, Bruno, Zeno), modelli interi senza clip | ✅ unito su `main` (`f3d7766`), avatar nell'app (`f3f0490`); da fare più avanti: clip, GLB e model sheet per completarli |
| frontend (eroi) | Sonnet | `feat/frontend-eroi` | Caverna realistica nell'app (PBR, lightmap, env map, bloom, nebbia), Kai eroe, qualità adattiva a 3 livelli, consolle compatta sotto 1360 px, sync pronto per gli altri eroi | ✅ unito su `main` (`87fd5e6`); controllato a vista dalla sessione principale, senza revisore (solo UI 3D); da mettere a punto luminosità e saturazione dei neon con Giovanni |
| backend (core) | Sonnet | `feat/backend` | DataStore, registry, runner, executor, gate, coda, scheduler, porte finte | ✅ revisionato (8 correzioni del revisore) e unito su `main` (`63a6fbf`) |
| backend (moduli) | Sonnet | `feat/backend-moduli` | Drive, memoria + MCP hq-memory, learning, taxonomy, connettori, costi | ✅ revisionato (3 correzioni); entra su `main` tramite `feat/integrazione` |
| architetto (integrazione) | Opus | `feat/integrazione` → `review/integrazione-2` | Merge dei moduli, regola di spesa unica, tetto per workspace, `hq-output/1`, esecuzione idempotente, contratti 1.1, `AgentLauncher`, guardia `hq-action-guard` | ✅ due giri di revisione (3+3 correzioni del revisore) e unito su `main` |
| frontend | Sonnet | `feat/frontend` | La Caverna, UI v1 su dati finti (tutte le schermate dello Step 7, screenshot 1440/390) | ✅ revisionato (4 correzioni) e unito su `main` (`3378e57`) |
| frontend (3D) | Sonnet | `feat/frontend-3d` | GLB di Kai e Caverna nella scena, animazioni dallo stato, fallback 2D dai render, opzioni dai manifest veri, bug del QA | ✅ unito su `main` (`e1f0f5a`): 231 test, build ok |
| prompt-engineer | Opus | `feat/prompts` | 19 manifest, prompt, rubriche, evals, ghl-builder, CONNETTORI.md | ✅ revisionato e unito su `main` (`12db1f2`) |
| qa | Sonnet (escalation da Haiku: bug da ragionare) | — | Test nel browser del frontend | ✅ fatto: nessun bug bloccante, 3 minori girati a `feat/frontend-3d` |
| revisore | Opus | — | Revisione e merge | ✅ `feat/prompts`, `feat/backend`, `feat/backend-moduli`, `feat/frontend`, `feat/integrazione` |
| prompt-engineer (2) | Opus | `feat/prompts-2` | Bozze eseguibili (`mcp` + `mcpOperations`) con operazioni verificate, rubriche ed evals di Alfred e Victor Stone, fonti dei connettori | ✅ revisionato (2 correzioni) e unito su `main` (`431db03`); le azioni eseguibili restano spente finché il core non valida l'intero schema `mcp` (in corso in `feat/backend-2`) |
| frontend (backend) | Sonnet | `feat/frontend-backend` → `review/frontend-backend` | Contratti 1.1 nella UI, `BackendDataSource` su PGlite + coda + runner simulato, RPC e SSE protetti, giro completo nel browser | ✅ revisionato (6 correzioni) e unito su `main` (`bc1d9a9`) |
| backend (2) | Sonnet | `feat/backend-2` → `review/backend-2` | Validazione completa delle bozze (Ajv strict), "da verificare" per Meta, errori nei risultati, impostazioni delle run, `@hq/runtime`, job di pubblicazione dei post | ✅ revisionato (4 correzioni) e unito su `main` (`fa7b02b`) |
| backend (3) | Sonnet | `feat/backend-3` → `review/backend-3` | Conferma di spesa SMS legata a chi lancia, ripresa delle pubblicazioni senza doppioni, idempotenza ricavata lato server, segmenti SMS, schemi chiusi, test instabile | ✅ revisionato (5 correzioni) e unito su `main` (`5e32bfb`) |
| prompt-engineer (3) | Opus | `feat/prompts-3` → `review/prompts-3` | `inputSchema` chiusi per le 14 azioni `action`/`spend`, esempi nei prompt, consenso per la voce clonata, stima dei video dalle clip | ✅ revisionato (4 correzioni) e unito su `main` (`28b6d6e`) |
| backend (4) | Sonnet | `feat/backend-4` → `review/backend-4` | Ribilanciamento ±50% calcolato da prima/dopo, totale delle spese ricalcolato con il listino sotto `cost.maxEur`, conteggi ricalcolati, pacchetto approvato prima delle creatività | ✅ revisionato (decisione 97, 5 correzioni, approvazione dell'app collegata a `decideDraft`) e unito su `main` |
| documentazione | Haiku | — | README, changelog | 🕒 a fine fase |

## Blocchi

- Credenziali Supabase, Google, GHL e dati del cliente pilota: vedi `docs/DOMANDE.md`. Nel frattempo si usano servizi simulati.
- ✅ Stile 3D approvato (Kai v2): in produzione gli altri personaggi.
- Escalation registrata: Kai v1 (Sonnet) sotto 4,5 su capelli, deformazioni, ombre e aspetto anime → rifinitura su Opus.

## Cosa i connettori non permettono (da docs/CONNETTORI.md)

| Connettore | Manca | Alternativa |
|---|---|---|
| Meta Ads | Pubblicazione su Instagram, commenti, messaggi diretti | Social Planner e Conversazioni di GHL, oppure flusso manuale guidato |
| Meta Ads | Lavora su **un solo ad account e una sola Pagina per volta** | Controllo nel runner prima di ogni run che il collegamento corrisponda all'account del cliente; in futuro un connettore che accetti l'ad account a ogni chiamata |
| GHL | Creazione di funnel e pagine, form, survey, smart list | Istruzioni manuali passo passo nella skill `ghl-builder`, oppure API GHL v2 |
| GHL | Recensioni Google/Facebook: né lettura né risposta | Pubblicazione manuale guidata (default di Clark Kent); in alternativa l'API Google Business Profile (richiede l'accesso di Google) |

## Modifiche ai contratti in coda (passano dall'architetto dopo il rientro dei branch backend)

_Chiuse nel blocco di integrazione (`feat/integrazione`, decisioni 36–55)._

1. ✅ Contratto `AgentRunOutput` per il formato `hq-output/1`.
2. ✅ Il registry salta le cartelle che iniziano con `_` (es. `agents/_shared`) e con `.`.
3. ✅ `google-business` tra i connettori facoltativi di Clark Kent (manifest e catalogo).
4. ✅ Cartella Drive di workspace per i briefing che riguardano più clienti (`WorkspaceSettings.driveRootFolderId`).
5. ✅ Controllo dell'account Meta collegato prima di ogni run (porta `MetaConnectionProbe`; la sonda reale è da scrivere).
6. ✅ Slug del settore e percorso del playbook allineati: `playbooks/salute-e-benessere/fitness/`.
7. ✅ Repository locali del backend promossi nel `DataStore` (`agents`/`prompt_versions`, `clientExtras` con account e settori, `socialReader`).
8. ✅ `costUsd` per fase in `ModelUsage`; `disallowedTools` in `ClaudeRunRequest`.
9. ✅ `AutomationSpec.scope`: `client` | `workspace`.
10. ✅ Scheduler: rispetta `defaultEnabled` e `scope` dei manifest; layout dei playbook `playbooks/<settore>/<sottosettore>/`.
11. ✅ Job di pubblicazione dei post programmati (Facebook, decisione 73).
12. ✅ `MemoryRepository.listExpiredActive`, `LearningRepository.listFeedback(runId)`, `ClientExtrasRepository.setSectors`; tetto di spesa: vincola quello del workspace, quello del cliente è un sotto-tetto facoltativo (`null` di default).

### Da chiudere prima di far girare i pilota su run vere (dal revisore)

- ✅ **Doppia esecuzione di una bozza approvata**: presa in carico atomica (`claim_draft_execution`, lease, 3 tentativi), chiave di idempotenza = id della bozza, un'esecuzione fallita ritenta senza duplicati.
- ✅ **Le porte protette legano metodo, destinatario e contenuto al payload approvato** (`ActionSpec.operation`).
- ✅ **La fase social è dichiarata nel manifest** (`socialStage`), non nelle opzioni di chi lancia.
- ✅ **Elenco dei tool MCP di sola lettura per connettore** in `registry.json` (`readTools`/`writeTools`), usato da runner e registry; nelle run con `approvedDraft` solo lo strumento di scrittura della bozza.
- ✅ Minori: annullamento con più job in parallelo, workspace della bozza nel gate, mese di spesa nel fuso di Roma, lock morbido atomico, nomi dei file Drive dentro il blocco dati, consegne senza autocritica.
- ✅ **Un solo formato di consegna**: il runner chiede `hq-output/1` e crea una bozza per voce, ciascuna con il suo costo stimato.
- ✅ Solo strumenti di lettura nelle run senza `approvedDraft` (corretto dal revisore).
- ✅ Alfred non valuta più per ogni cliente gli health-check di Victor Stone (un solo job di workspace).
- Kara Danvers: delimitare le risposte automatiche; tetto per run di Tony coerente con la stima video; rubriche ed evals anche per Alfred e Victor Stone.
- Verificare l'area `ad-publishing` del connettore GHL come alternativa per un account Meta per cliente.
- Sette affermazioni sui connettori senza fonte citata in `docs/CONNETTORI.md` e nella skill `ghl-builder`: da verificare.
- ✅ **Legame bozza approvata ↔ chiamata MCP reale** (revisione dell'integrazione): hook `PreToolUse` `hq-action-guard` con la chiamata approvata, una sola scrittura per bozza, log letto dal runner; contesto minimo nelle esecuzioni; si fallisce chiusi (decisioni 57–60).
- ✅ **Bozza "eseguita" solo con prova** (log della guardia + `tool_result` positivo), altrimenti ritentabile con avviso (decisione 61).
- ✅ **Divieto di scritture e spese indipendente dai nomi dei server**: la guardia nega ogni MCP non elencato; nomi reali da `claude mcp list`; `spendTools` per ElevenLabs e Higgsfield; `--setting-sources user` (decisioni 62–63).
- ✅ Esito legato al tentativo e rilascio della presa in carico; scope di workspace per briefing e riepilogo; richiesta di recensione con testo e canale; alias in conflitto rifiutati; somma del mese nel fuso del gate; nota sulla migrazione `tetti_spesa` (decisioni 64–67).
- ✅ **Dopo la revisione**: manifest con il campo `mcp` (prompt-engineer); `mcpServerNamesFromCli` collegato in `createLocalRuntime`; server Higgsfield per gli strumenti Meta (`toolServerNames`, senza cambiare le spie).
- Nuovi, emersi nell'integrazione: sonda reale del collegamento Meta; ✅ le letture GHL nelle run passano da `execute_operation` solo con operazioni GET ammesse dalla guardia (decisione 129); `assets/3d/shared/stations.json` da rigenerare dai colori del catalogo (decisione 54).

### Aperti dopo la revisione della guardia (non bloccanti, prima delle run reali)

- **Manifest**: aggiungere il campo `mcp` nel payload delle bozze eseguibili e `mcpOperations` nelle azioni (prompt-engineer); verificare gli id delle operazioni GHL con `describe_operation`. Finché manca, nessuna azione si esegue da una run.
- ✅ **Meta senza idempotenza**: stato "da verificare" (campo separato, `failed` invariato) che blocca i nuovi tentativi; solo il Capo conferma (decisione 69).
- ✅ Esito falso positivo se il server MCP risponde con un errore nel testo senza `is_error` (decisione 70; forme da confermare alla prima scrittura reale).
- ✅ Plugin spenti nelle run (`enabledPlugins`, `syncClaudeAiPlugins`) e hook PostToolUse di verifica; **resta** il limite degli hook di `~/.claude/settings.json`, che non si possono spegnere senza perdere i connettori (decisione 68).
- ✅ `createLocalRuntime()` collega `mcpServerList`; ✅ versione minima del CLI controllata a ogni lancio; ✅ filtro `kind === 'location'`; ✅ `release_draft_execution` non rilascia dopo l'inizio; ✅ prompt di esecuzione per Meta (decisioni 71, 72, 78). **Restano**: permessi 0700/0600 senza effetto su Windows; testo libero `context` di Meta.
- ✅ Server "claude.ai Higgsfield" per gli strumenti `meta_ads_*` (`toolServerNames`, decisione 77); ✅ schema completo del payload e id legati (74); ✅ coerenza della modifica (75); SMS nel gate di spesa (76): **tariffa SMS da verificare**.
- **Richieste del frontend non fatte in questo blocco**: repository del DataStore per `listRunEvents`, `client_assignments`, `devices`, `feedback`, `job_queue`; tabelle e repository `agent_options` e `member_invites`. ✅ fatti: `sendReviewRequest` senza `canale`, coerenza SMS nel DataStore, scadenza dei job senza computer (decisione 79).

### Correzioni della revisione di backend 2 (`feat/backend-3`, decisioni 81–88)

- ✅ Conferma di spesa degli SMS nel lancio diretto: la dà chi lancia (81).
- ✅ Pubblicazioni ferme dopo "da verificare" o `needs_device`: ripresa con chiave per tentativo, mai duplicati (82). **Resta**: chiamare `resumeExpiredPublications` dopo `expireUnclaimed` nel ciclo dello scheduler (non c'è ancora un ciclo che lo faccia); l'app deve usare `confirmPublicationOutcome` al posto di `drafts.confirmExecutionOutcome` per le pubblicazioni.
- ✅ "Da verificare" non dipende da chi chiama dopo: flag di idempotenza salvato alla presa in carico, migrazione `20261219001100` (83).
- ✅ Segmenti SMS con caratteri estesi GSM e UCS-2 (84).
- ✅ Orario o didascalia cambiati nel piano approvato: bozza e job ricreati senza doppioni (85). **Proposta**: RPC `supersede_draft` solo Capo.
- ✅ Schema chiuso di `crea-workflow-bozza`, schema di `pubblica-post` di Wanda, schema assente che fallisce chiuso fuori dalle run (86). **Da fare (prompt-engineer)**: schema per le 14 azioni `action`/`spend` che ne sono prive (elenco nella decisione 86), altrimenti non si approvano.
- ✅ Elenco dei plugin riletto prima di ogni run di esecuzione (87); ✅ avvisi di lint; ✅ test instabile spiegato e reso deterministico (88).

### Controlli di contenuto sulle bozze (`feat/backend-4`, decisioni 90–95)

- ✅ `ribilanciamento-budget`: variazione reale ±50%, `prima_eur` > 0, percentuale e variazione netta ricalcolate (91).
- ✅ Spese con voci di costo: costo ricalcolato col listino (o somma delle voci), conteggi ricalcolati, totale sotto `cost.maxEur`; alla creazione la bozza fuori tetto si fa rifare, poi non si approva né si esegue (92, 93).
- ✅ `creativita-statiche` e `script-video-ads` solo con pacchetto annunci approvato (94); spesa simulata delle immagini dal `servizio`/`modello` del payload (95).
- ✅ `BackendService.decideDraftNow` approva con `decideDraft` e il listino; anteprima della spesa coerente con il gate (96). Chi crea un runner reale usa `createLocalRuntime` (il listino è già passato).
- **Per il prompt-engineer**: rendere obbligatorio `pacchetto` negli schemi di `creativita-statiche` e `script-video-ads` (oggi omettendolo il controllo della 94 non scatta).
- **Per il prompt-engineer**: dire agli agenti di spesa che il totale si ricalcola e che `estimatedCostEur` deve essere la somma dei costi per voce (la riga generica nel prompt del runner lo dice già).

### Da adeguare nel frontend (dal blocco di integrazione)

- `launchAgent` → `AgentLaunchResult` (job in coda, run facoltativa); `orderToFury` → `{ reply, launch }` (decisione 52).
- Lock morbido di 90 s rinnovato mentre si scrive (`DRAFT_LOCK_SECONDS`); niente "riattiva" sulle lezioni ritirate; diff unificato calcolato dal DataStore (decisione 53).
- `Client.monthlySpendCapEur` può essere `null` (nessun sotto-tetto); `CostEntry.costUnknown`, `Run.output`, `Draft.executionAttempts`/`executionLeaseUntil`, `DriveFileEntry.deletedAt` sono campi nuovi facoltativi.
- Colore di Tony Stark `#E63946`: rieseguire lo script di sync dei manifest.

## Skill usate per step

- Step 1: superpowers:using-superpowers, dispatching-parallel-agents.
- Step 8 (3D): blender-director, chibi-style, anime-style, manga-style, character-artist, blender-3d-modeling, rigging, animation, animation-principles, lookdev, lighting, rendering, camera-cinematography, environment-artist, scene-assembly, set-dressing, asset-optimization, export-pipeline, hair-groom (v2).
- Step 2 (architetto): superpowers:writing-plans; pratiche Supabase (le skill `supabase` non risultavano caricabili dal subagent).
- Integrazione (architetto): superpowers:test-driven-development, superpowers:verification-before-completion.
- Revisione dell'integrazione (architetto): superpowers:test-driven-development; documentazione ufficiale di Claude Code (hook, impostazioni, CLI, MCP) e prove dal vivo con il CLI 2.1.332.

## Anteprima

- Dal vivo, con il motore simulato, da `main`: `pnpm --filter @hq/web dev` (solo `127.0.0.1:3100`); configurazione `.claude/launch.json` → `hq-lab-anteprima`. `next start` richiede `HQ_MODE=simulated` esplicito. `pnpm --filter @hq/web sim:reset` azzera i dati demo (solo a server spento).
- Corretto il 2026-12-19: la pagina `/workspace` non era mai entrata in git per una regola troppo larga del `.gitignore` (`workspace/` → `/workspace/`), commit `77563ae`.
- Da sistemare nel frontend: tra ~1000 e 1200 px di larghezza la consolle copre metà della scena 3D; nel pannello browser dell'app la scena passa al 2D ("WebGL non disponibile") dopo il primo clic.

## Seconda ondata di agenti (decisione 111)

| Blocco | Branch | Stato |
|---|---|---|
| Prompt completi, rubriche ed evals di 8 agenti (solo lettura e bozza) | `feat/ondata-2` → `review/ondata-2` | ✅ revisionato (blocco delle automazioni in arrivo, casi di Vera e Rio non ambigui, decisione 117) e unito su `main`; evals simulati 39/39 |
| Eroi completi e animati: Teo, Iris, Sole, Gus, Rio, Lin, Ada, Vera | `feat/3d-ondata-2` | ✅ unito su `main` (`98dda83`), GLB nella Caverna (`b1326b2`); ritratti di Rio, Iris, Vera, Bruno corretti |
| Bug `ENAMETOOLONG` (prompt via stdin, system prompt e impostazioni da file, niente shell) | `fix/prompt-stdin` → `review/prompt-stdin` | ✅ revisionato (escape degli argomenti, file della run in sola lettura) e unito su `main` (`cc69051`) |
| Correzioni ai prompt di Charles, Alfred, Victor dagli evals reali | `feat/prompts-evals` | ✅ unito su `main` (`ecdbce3`); rubrica di Charles chiarita, soglia invariata; revisione rimandata al confronto con gli evals reali |
| Secondo giro di evals reali | — | ✅ fatto: 7/15 (Victor 3/3; negli altri il revisore interno boccia tutto per 3 tentativi). 4,6 M token in / 226 k out, 35 min |
| Revisore interno con rubrica completa e dati della run; regola unica di Fase 1 (ogni automazione in arrivo rifiutata); catalogo dai manifest | `fix/revisore-interno` → `review/revisore-interno` | ✅ revisionato (fixes nel perimetro, voto non dettabile dai dati, tagli segnalati) e unito su `main` (`136f65c`) |
| Terzo giro di evals reali (solo Clark Kent) | — | ✅ 1/3 (`docs/evals/2026-12-19_reale_clark.md`): criteri sotto soglia scesi a 3; primo tentativo sprecato sul formato; revisore pignolo sullo stile. 1,15 M token in / 43 k out |
| Formato tollerante e calibrazione del revisore sui descrittori | `fix/formato-calibrazione` → `review/formato-calibrazione` | ✅ revisionato (seconda richiesta di giudizio non cancella i voti validi, firma solo dopo frase chiusa) e unito su `main` (`5603e97`) |
| Quarto giro di evals reali (solo Clark Kent) | — | ✅ Clark **consegna** nei due casi standard (revisore interno superato); i due casi risultano KO solo perché l'evaluatore scriveva `descriptor: null` (corretto in `57c04a5`). 0,53 M token in / 23 k out. Report `docs/evals/2026-12-19_reale_clark-2.md` |

## Richieste al core dagli evals reali (in coda)

1. ✅ su `fix/revisore-interno` (decisioni 118 e 120, revisionato in `review/revisore-interno`): il revisore interno (`buildCritiquePrompt`) riceve i descrittori di `rubrica.json`, i dati della run (contesto, input, risultati degli strumenti, dentro `<dati_esterni>`) e le regole comuni con l'evaluatore (calcolo per esteso valido, fonti mancanti dichiarate non sono un difetto); voti motivati e correzioni arrivano al tentativo successivo.
2. Nessuno strumento di calcolo nelle run: MCP di calcolo in sola lettura, ricalcolo dei KPI nel runner, oppure aggiornare `docs/PROMPT-FASE1.md` ("calcoli in codice"). Intanto il revisore accetta il calcolo scritto per esteso (decisione 118).
3. ✅ su `fix/revisore-interno`: il report salva voti, motivazioni e correzioni del revisore interno per tentativo e l'ultima consegna dei casi non consegnati; avvisi come `tipo (fonte): dettaglio`.
4. Consegna simulata di Alfred (`packages/evals/src/delivery.ts`) da allineare allo schema, poi schema del manifest più rigido.
5. ✅ su `fix/revisore-interno`: formato di `costEstimate` esplicito nel protocollo di consegna, con i campi ricavati da manifest e payload invece di far fallire la consegna (Tony Stark).
6. Per il subagent dei prompt (`agents/`): regole su calcolo per esteso e fonti mancanti dichiarate anche in `agents/_shared/evaluatore.md`; nel prompt di Tony Stark chiavi inglesi di `costEstimate` distinte dai campi italiani del payload. Poi un terzo giro di evals reali (serve l'ok di Giovanni).
7. ✅ su `fix/revisore-interno` (decisioni 119 e 120): automazioni e azioni "in arrivo" rifiutate anche nei lanci manuali, nelle esecuzioni e nelle consegne; stato di Fase 1 del catalogo generato dai manifest. Dopo il merge di `feat/ondata-2`: `pnpm --filter @hq/core catalog:phase1`, commit di `phase1.ts`, poi togliere `catalogoDaAllineare` dal test degli agenti.
8. ✅ su `fix/formato-calibrazione` (decisioni 122 e 123, revisionato in `review/formato-calibrazione`, decisione 124): normalizzazione sicura della consegna e un solo giro di riparazione del formato fuori dai 3 tentativi; esempio completo di `hq-output/1` nel protocollo; voto sotto soglia valido solo con il descrittore della rubrica citato (altrimenti una seconda richiesta, poi "senza giudizio valido"), `suggestions` non bloccanti, correzioni del tentativo precedente al revisore; stessa regola nell'evaluatore degli evals. Il punto 6 su `evaluatore.md` (calcolo per esteso, fonti mancanti dichiarate) è chiuso qui.

## Traguardo evals reali dei pilota (2026-12-19) ✅

| Agente | Esito reale | Report |
|---|---|---|
| Tony Stark | 3/3 | `docs/evals/2026-12-19_reale_pilota.md` |
| Clark Kent | 3/3 | `docs/evals/2026-12-19_reale_clark-3.md` |
| Charles Xavier | 3/3 | `docs/evals/2026-12-19_reale_pilota.md` |
| Alfred | 3/3 | `docs/evals/2026-12-19_reale_pilota.md` |
| Victor Stone | 3/3 | `docs/evals/2026-12-19_reale.md` (secondo giro) |

Ultimo giro pilota: 2,9 M token in / 190 k out, 30 min. I 13 agenti della seconda e terza ondata sono verificati solo in simulazione.

## Chiusura della Fase 1 ✅ (2026-12-19)

| Blocco | Branch | Stato |
|---|---|---|
| Punti aperti del core (letture GHL e Gmail sicure, Zeno con squadra e cliente, Eco, Ada, Sole, `updatePayload`, pulizia temporanee, Realtime privato) | `review/core-chiusura` | ✅ revisionato (3 correzioni) e unito |
| Risposte tra agenti nella chat (contratti 1.5.0, decisione 139) | `review/chat-risposte` | ✅ revisionato (3 correzioni) e unito |
| Prompt di Bruno e Nina con le letture ammesse (decisione 142) | `feat/prompts-letture` | ✅ unito |
| Interfaccia (Salva vero, ordini a Zeno con cliente, "Lancia il passo N", "in risposta a", casella di Nina, LOD dei 19 eroi) | `review/web-chiusura` | ✅ revisionato (4 correzioni) e unito |

`main` (`cde159c`, anche su GitHub): test 20/20 task, typecheck, lint, build, demo, evals simulati 57/57. Anteprima controllata: login demo, Chat, Caverna con i 19 eroi.

## Terza ondata di agenti

| Blocco | Branch | Stato |
|---|---|---|
| Prompt, rubriche ed evals degli ultimi 6 agenti (solo lettura e bozza) | `feat/ondata-3` → `review/ondata-3` | ✅ revisionato (livelli 5 raggiungibili, casi più precisi, decisione 128) e unito su `main` (`6d9ecd2`); manifest dell'app rigenerati (`c96e5df`). 19 agenti e 49 automazioni attive, evals simulati 57/57 |
| Eroi completi e animati: Pia, Eco, Dario, Nina, Bruno, Zeno e Bit (aggiunto da Giovanni); tavola con tutti i 19 | `feat/3d-ondata-3` | ✅ unito su `main` (`453723e`); tutti i 19 eroi animati nella Caverna |

## Chat della squadra (richiesta di Giovanni, 2026-12-19)

| Blocco | Branch | Stato |
|---|---|---|
| Backend (contratti 1.2.0, `chat_messages`, narratore, filtri) | `feat/chat-backend` → `review/chat-backend` | ✅ revisionato (12 correzioni, decisione 110) e unito su `main` (`7e9a988`) |
| Voce degli agenti (sezione "Chat della squadra" nei 19 prompt) | `feat/chat-prompts` | ✅ unito su `main` (`9118fd4`) |
| Risposte tra agenti (contratti 1.5.0, `claim_chat_reply`, `ChatReplier`, interruttore e tetti, decisione 139) | `feat/chat-risposte` → `review/chat-risposte` | ✅ revisionato (3 correzioni e rinumerazione: migrazione `001800`, contratti 1.5.0, decisione 139), da unire dopo `feat/core-chiusura` (test, typecheck, lint, build e demo verdi; prova dal vivo con Haiku: 1.679 + 101 token, 0,00039 USD virtuali). Da fare nell'interfaccia della chat: mostrare "in risposta a" |
| Interfaccia (pagina Chat, pannello e fumetti nella Caverna, correzioni a 390 px) | `feat/chat-frontend` → `review/chat-frontend` | ✅ revisionato (4 correzioni) e unito su `main` (`7d12b1b`). Da fare: `DraftRepository.updatePayload` per un "Salva" definitivo; avvisi di "letto" meno rumorosi; chiave del salvataggio nel browser per persona |

Aperti: ✅ canale Realtime `hq:<workspace>` privato (policy su `realtime.messages`, decisione 137); chi opera su un cliente può ancora pubblicare via RPC un messaggio "di agente" con testo suo (tracciato in `posted_by`); il filtro delle copie non ferma parafrasi o copie spezzate.

## Aperti per il prossimo giro del frontend (dallo Step 9)

- A 390 px: nomi troncati nelle schede di Live ("Clar…") e nei file della scheda cliente; selettore cliente che taglia il testo; "1 clienti assegnati" in Team; "Giovanni ." in "In arrivo".
- Editor delle bozze: manca un semplice "Salva" accanto a "Salva e approva" (il backend è pronto: `updateDraftPayload`, decisione 135).
- Dati demo: solo il computer di Giovanni ha Meta Ads, quindi l'Operatore non può lanciare Tony Stark (comportamento corretto, ma il giro lo fa fare al Capo).
- ✅ Corretto in `580e026`: i job richiedevano anche i connettori facoltativi (il briefing di Charles Xavier restava in coda).

## Aperti per il prossimo giro del prompt-engineer

- `pacchetto` obbligatorio negli schemi di `tony-stark.creativita-statiche` e `script-video-ads` (oggi omettendolo il controllo "pacchetto approvato" non scatta), con un riferimento per id e non per titolo.
- Porte protette (`bindDraft`) per le bozze di spesa senza stima né listino: oggi nessuna azione di spesa passa da lì.

## Prossimo passo esatto (aggiornato il 2026-12-20: produzione)

**Produzione** (`docs/PRODUZIONE.md`): costruita, revisionata e corretta (vedi la sezione in fondo). Ora tocca ai passi di Giovanni del §6 (progetto Supabase in Frankfurt, `pnpm db:bundle` nell'SQL editor, Auth con Google, super admin da SQL, variabili su Vercel, agenzie e primo cliente dall'app, `pnpm hq:computer` sul PC del Capo). Dropbox, storico e Skill: `docs/IMPORT-E-CONNETTORI.md` (B5–B7, F6–F8). Browser: `docs/BROWSER.md` (B10, F10).

Passi di Giovanni rimasti dalla Fase 1 (dettagli in `docs/DOMANDE.md`; i punti 1–2 ora sono nel §6 di `docs/PRODUZIONE.md`):

1. **Supabase**: creare il progetto, mettere le chiavi in `.env.local` (mai la service-role nel client), applicare le migrazioni, **disattivare l'accesso pubblico ai canali Realtime**.
2. **Google OAuth** per il login e **Drive** (token nel portachiavi di ciascun computer).
3. **GHL**: collegare il connettore e verificare le 10 letture di Bruno con una sessione vera (metodo HTTP e `locationId`).
4. **Gmail**: collegare il connettore, verificare i nomi degli strumenti di lettura di Nina, scegliere la proprietaria della casella.
5. **Meta**: DM e commenti restano spenti finché il connettore non li rende leggibili.
6. **Prova finale end-to-end con Giovanni** su un cliente vero, tutto in bozza.

Prossimi miglioramenti proposti: ~~unire le mesh degli eroi per materiale~~ (fatto su `feat/eroi-leggeri`: 1522 → 306 draw call con i 19 eroi, vedi `apps/web/PRESTAZIONI.md`); evals reali per i 14 agenti verificati solo in simulazione; risposte in chat generate lato server.

## Step 9 · Test e traguardo (`feat/step9`, backend)

**Cosa funziona**
- `pnpm evals` (pacchetto `@hq/evals`): 15 casi dei 5 agenti attivi (3 per agente: standard, "accettabile ma non abbastanza", injection) nel Runner del core, poi l'evaluatore indipendente, poi il confronto con l'atteso. Modo simulato 15/15 (cablaggio, non qualità), report in `docs/evals/`. Modo reale solo con `--confermo-consumo`; verificato solo con `--dry-run` (33 comandi costruiti, nessuno lanciato). 24 test + 1 "bug noto" (`it.fails`).
- Giro simulato `apps/web/scripts/giro-step9.mjs` (porta 3197, app avviata e fermata per PID): lancio di Tony Stark, run vista in tempo reale dal Manager, modifica del pacchetto con blocco visibile al Capo, spesa approvata dal Capo, file in `03_Marketing/Ads Meta/`; risposta di Clark approvata e "Segna come fatto", riepilogo in `06_Report/AAAA-MM/`; 20 schermate a 390 px senza scorrimento orizzontale né testo tagliato (screenshot in `apps/web/screenshots/step9/`).

**Cosa manca / difetti aperti**
- BUG core: i job richiedono anche i connettori facoltativi (`requiredCapabilitiesFor(automation.tools)`): il briefing di Charles Xavier non parte mai con i computer demo (manca Google Calendar). Test: `packages/evals/test/bug-capacita.test.ts`. Il percorso `06_Report/Briefing/AAAA-MM/` è comunque verificato negli evals (Runner + Drive in memoria).
- Dati demo: solo il PC di Giovanni ha Meta Ads, quindi l'Operatore non può lanciare Tony Stark (blocco corretto e spiegato). Il giro lo fa partire dal Capo.
- UI: l'editor ha solo "Salva e approva" (nessun "Salva" senza approvare); a 390 px i nomi nelle schede Live ("Clar…") e i nomi dei file nella scheda cliente sono troncati, il selettore cliente taglia il testo, "1 clienti assegnati" (plurale), "Giovanni ." in "In arrivo".
- Evals reali non eseguiti (serve l'ok di Giovanni): la qualità vera degli agenti è ancora da misurare.

**Limiti gratuiti**: nessun servizio esterno usato (PGlite, Drive in memoria/locale, Claude finto). **Costi a consumo spesi: 0 €.**

## Chiusura dei punti aperti della Fase 1 (`feat/core-chiusura`, backend, decisioni 129–138)

- ✅ Letture GHL sicure: `execute_operation` nelle run solo per 10 operazioni GET di configurazione, Location del cliente, niente `body` (129). Audit di Bruno (#68) acceso di default.
- ✅ Letture Gmail nel registro (`search_threads`, `get_thread`, `list_labels`, `list_drafts` e i nomi `gmail_*`); invio, bozze ed etichette negati (130). **Da confermare con ToolSearch** alla prima sessione con il connettore Gmail (il subagent non l'aveva): `get_thread` non verificato.
- ✅ Casella legata alla persona: `WorkspaceSettings.mailboxOwnerUserId`, `Job.targetUserId`, `claim_job` per persona; Gmail letto solo sul computer della proprietaria (130). Triage di Nina (#57) acceso di default (senza proprietaria non parte).
- ✅ DM e commenti Meta (#31, #35) restano spenti di default: il connettore Meta non li legge (130).
- ✅ Glossario di Ada (#41) dopo le traduzioni di Ada, `draft.approved` verificato sul DB; acceso di default (131).
- ✅ Eco: ElevenLabs facoltativo, il job di #38 non lo aspetta (132).
- ✅ Zeno: `RunContext.team` con accensioni, automazioni accese, spie e spesa; `orderToFury` con il cliente dell'ordine su `nick-fury.catena-da-obiettivo` (133).
- ✅ Sole: bozza del piano del mese creata dallo scheduler prima della run, `socialPlanId` nelle opzioni del job (134).
- ✅ `DraftRepository.updatePayload` / `updateDraftPayload` (135).
- ✅ Pulizia all'avvio delle cartelle `hq-run-*` / `hq-guard-*` (136).
- ✅ Canale Realtime privato (137).
- ✅ `docs/evals/2026-12-19_simulato.*` rigenerato: 57/57.
- Migrazioni nuove: `20261219001500_casella_gmail`, `20261219001600_bozze_salva`, `20261219001700_realtime_privato`. Contratti 1.4.0.
- Revisione (`review/core-chiusura`, 3 correzioni): letture GHL più chiuse (chiavi Location con altri nomi, `altType`/`companyId`, valori con `/ .. ? & # %`); automazioni su `draft.approved` deduplicate sulla bozza; il lock morbido non cambia `updated_at` delle bozze (concorrenza del Salva). Da fare prima della produzione: disattivare l'accesso pubblico ai canali Realtime nelle impostazioni del progetto Supabase; confermare i nomi Gmail con ToolSearch.

**API per il frontend (da collegare in `apps/web`)**
- Proprietaria della casella: `store.workspaces.updateSettings(ws, { mailboxOwnerUserId })` (solo il Capo; un membro che opera, non Viewer) e `getSettings(ws).mailboxOwnerUserId` per mostrarla. Rifiuto `RunnerRefusal('mailbox_owner_missing')` al lancio di Nina senza proprietaria: mostrare il messaggio.
- Ordine a Zeno: in `service.ts` chiamare `launcher.orderToFury({ workspaceId, clientId: order.clientId, text: order.text }, me)` (il cliente non va più come testo `[Cliente: …]`); il rifiuto `agent_off_for_client` ha già il messaggio per la persona. Lo smistamento "finché Fury è in arrivo" non serve più.
- "Salva" dell'editor: `updateDraftPayload({ store, agents, spendPricer }, draftId, payload, { expectedUpdatedAt: draft.updatedAt })` dal core (errori: `DraftPayloadError`; dal DB "sta modificando" con il lock di un'altra persona, "cambiata nel frattempo" se la bozza è cambiata); poi "Approva" come oggi.
- Realtime: `createSupabaseRealtimeBridge(client, ws, { onStatus })` usa già il canale privato; se il frontend apre altri canali `hq:<ws>` deve passare `{ config: { private: true } }` e chiamare `supabase.realtime.setAuth()`. La chat resta dal DB.
- Avvio dell'app: `createLocalRuntime(...).tempCleanup` (resoconto della pulizia, facoltativo da mostrare).
- Piano social manuale di Sole: `ensureMonthlySocialPlan(store, { workspaceId, clientId, period })` per ottenere il `socialPlanId` da passare nelle opzioni del lancio.
- `apps/web/src/data/generated/agent-manifests.json`: rigenerare con `pnpm --filter @hq/web sync-assets` (manifest di Nina, Bruno, Ada, Eco cambiati).

**Per il prompt-engineer**: Bruno (prompt e rubrica) dice ancora "mai `execute_operation`" e "senza export non c'è audit": va riscritto per le letture GET ammesse; Nina dice che le letture Gmail non sono concesse; nei prompt di Nina e Bruno togliere "spenta di default" da #57 e #68.

## Bot Telegram (richiesta di Giovanni, 2026-12-19, `feat/telegram`, decisioni 143–156)

- ✅ Disegno (`docs/TELEGRAM.md`), contratti 1.6.0, migrazione `20261219001900_telegram`, test del DB (27) e dei contratti (9), `dedupeKey` del lancio con test, firme della `DataSource` con stub.
- ✅ Backend (`feat/telegram-backend`, decisioni 157–160): `TelegramBot` e resa dei messaggi in `packages/core/src/telegram/` (senza `node:*`), finti (`FakeTelegramApi`, `FakeVoiceTranscriber`, audio in memoria, `UpdateFactory`), store PGlite/Postgres sulle RPC (`packages/db/src/store/telegram.ts`), job `transcription` con capacità `transcriber` (finto in simulazione, whisper.cpp locale da variabili d'ambiente), server fidato simulato e telefono finto in `apps/web/server/telegram/`, metodi del servizio e di `BackendDataSource`, argomento `telegram`. Demo: `pnpm --filter @hq/db demo:telegram`. Bot vero, token, Edge Function e `BotApiTelegram`: produzione, non in Fase 1.
- ✅ Frontend (`feat/telegram-frontend`): Team → Telegram, gruppo nella scheda cliente, telefono simulato, fixture. Revisione (`review/telegram`): correzioni del backend nelle decisioni 161.
- ✅ Revisione in due giri (revisore, decisioni 161–162) e merge su `main` (`de8b9b5`): tutti i test, typecheck, lint, build e demo passano. Provato nel browser (2026-12-19): collega persona → collega gruppo → vocale finto → Vai → diretta → bozze di Clark con «Si approva solo nell'app». Nota: Zeno parte solo se è acceso per il cliente (di default no); le bozze arrivano nel gruppo solo durante un ordine partito da lì, salvo «Avvisi anche senza ordini in corso». Approva da Telegram provato solo nei test (in demo non ci sono bozze senza spesa né pubblicazione).
- ✅ Bot vero sul computer (`feat/telegram-vero`, decisioni 163–172): `BotApiTelegram` (fetch, senza `node:*`), `TelegramPoller` (long polling, offset nel DB simulato, backoff, 409/401), accensione con `HQ_TELEGRAM=real` + `TELEGRAM_BOT_TOKEN` in `apps/web/.env.local`, `getMe` per lo username, telefono simulato spento con pagina di stato, vocali con `HQ_TRANSCRIBER=whisper` (default `off` con il bot vero, mai il finto). Guida: `docs/guide/telegram-bot.md`. Provato solo con un `fetch` finto che restituisce update nella forma vera; **non ancora con Telegram vero** (serve il token di Giovanni), né con whisper.cpp vero.
- ✅ Produzione scritta, non provata in Deno (`supabase/functions/`): `telegram-webhook` (segreto a tempo costante, 5xx se `error`), `telegram-outbox`, copia del core con `pnpm edge:sync`. **Manca** agire come la persona in produzione (Vai non lancia ancora: risponde "fallo dall'app"), la lettura dell'audio con `supabase-js` per il computer che trascrive, e il deploy (`docs/TELEGRAM.md` §12.2).
- 🟡 Aperti: emoji con ZWJ rifiutate negli ordini (162); voce «Telefono» visibile anche fuori dalla simulazione.
- 🔴 Produzione (dopo la Fase 1): segreti e deploy delle Edge Function, webhook, azioni COME la persona in Deno, whisper.cpp sul computer che trascrive (per il bot sul computer: `docs/guide/telegram-bot.md`). Domande 20–26.

## Telefono e bot vero (2026-12-19)

- ✅ Bot Telegram vero sul computer (`feat/telegram-vero`, decisioni 163–173, rivisto e corretto): `BotApiTelegram`, long polling, avvio con `HQ_TELEGRAM=real` + `TELEGRAM_BOT_TOKEN` in `apps/web/.env.local` (lo mette Giovanni), vocali con whisper.cpp locale (`HQ_TRANSCRIBER=whisper`). Guida: `docs/guide/telegram-bot.md`. Mai provato con Telegram vero (serve il token). Edge Function Supabase scritte ma non eseguite: in produzione il bot non lancia ancora Zeno né decide bozze (`docs/TELEGRAM.md` §12.2).
- ✅ App per telefono (`feat/mobile`, rivista e corretta): Caverna con approvazioni e ordini in cima e agenti in righe per stato, Chat a tutto schermo, barra di decisione fissa nelle bozze con il motivo dei pulsanti spenti, tastiera che nasconde la barra in basso, PWA installabile (manifest, icone, meta iOS, safe-area, service worker senza cache). Screenshot in `apps/web/screenshots/mobile/`. Provato solo nel browser emulato.
- 🔴 Passi di Giovanni: token del bot, riavvio, collegamento persona e gruppo, Zeno acceso sul cliente; whisper.cpp per i vocali (scaricamento del modello solo con il suo ok). Prova su telefono vero (tastiera, notch, installazione).
- ✅ Fatti dopo (2026-12-19, rivisti due volte e corretti): `claim_job` solo per chi può operare (decisioni 174–176, 184–188); microfono negli ordini a Zeno con trascrizione locale (177–179, 189–191); notifiche push (180–183, 192–196, sezione sotto). Limite noto: i job scaduti per mancanza di computer non avvisano nessuno (`expireUnclaimed` non è chiamato dal runtime simulato).

- ✅ `claim_job` prende solo job che la persona del computer può eseguire (assegnazione e ruolo, anche per i vocali); scadenza con motivo leggibile se nessun computer idoneo è acceso (`feat/job-idonei`, decisioni 174-176). Chiude il punto aperto delle decisioni 157 e 162.

## Notifiche push (2026-12-19, `feat/notifiche-push`, decisioni 180–183)

- ✅ Web Push (VAPID, `web-push`, 0 €): avvisi per bozza da decidere, domanda/problema di un agente, ordine a Zeno finito, menzione; scelta per persona (Team → «Notifiche sul telefono»), solo con «Attiva le notifiche», spegnibili, silenzio notturno facoltativo, una notifica per tipo e cliente ogni 5 minuti. Contenuto minimo («Bozza da decidere · Cliente»), percorsi interni validati nel service worker (solo `push` e `notificationclick`, nessuna cache). Guida: `docs/guide/notifiche.md`.
- ✅ Migrazione `20261219002500_notifiche_push.sql` (`push_subscriptions`, `push_preferences`, RLS: ognuno le sue, scrittura solo da RPC); endpoint 404/410 cancellati; logout = disiscrizione. Chiave privata: ambiente in produzione, `workspace/vapid.json` (fuori da git) in simulazione, mai nel DB.
- 🟡 Non provato: invio verso un servizio push vero (nessuna rete nei test), la UI nel browser e le notifiche su un telefono o iPhone veri (iOS vuole l'app sulla Home). Il notificatore vive nel processo di Next: in produzione con Supabase va agganciato a un server fidato.

## Rifiniture della demo (2026-12-20, `feat/rifiniture-demo`, decisioni 197–203)

- ✅ Job scaduti per mancanza di computer idoneo: `expireUnclaimed` ora gira ogni minuto nel runtime simulato; riga in chat dal sistema, aggiornamento in tempo reale, push a chi lo aveva lanciato (o al Capo) con il tipo «problema», esito nel gruppo Telegram con la ragione (migrazione `20261220000100_telegram_job_scaduto.sql`). Chiude il limite noto delle decisioni 174–176.
- ✅ «Accendi Zeno per <cliente>» nella casella ordini (solo Capo o Manager assegnato, con conferma, poi rimanda l'ordine). La regola di sicurezza non cambia.
- ✅ «Accendi Zeno» su Telegram: fatto dall'architetto in `feat/telegram-accendi-zeno` (sezione sotto, decisioni 204–210).
- ✅ Piano di Zeno nella demo (bozza `catena` con passi del catalogo, decidibile da Telegram con Approva/Rifiuta); vocale del telefono simulato che si svuota; menu «Telefono» solo con il backend simulato; «Apri in Live» come pulsante con `HQ_APP_URL` https pubblico (test di punta a punta).

## [Accendi Zeno] su Telegram (2026-12-20, architetto, `feat/telegram-accendi-zeno`, decisioni 204–210)

- ✅ Contratti **1.7.0** (aggiunte compatibili): tipi di pulsante `zeno_enable`, `zeno_enable_confirm`, `zeno_enable_cancel`; `TelegramLaunchRefusal`; avviso `zeno_only_managers`; intento `zeno_enable`; `TelegramPersonActions.enableAgentForClient` e `refusal` nel rifiuto di `orderToFury`; `TelegramBotStore.proposals.finishZenoEnable` e `refusal` in `finishLaunch`. Comunicato al team con il resoconto del branch.
- ✅ Migrazione `20261220000200_telegram_accendi_zeno.sql`: `check` di `telegram_actions.kind` esteso (vincoli con nome), colonna `telegram_order_proposals.reoffers`, `finish_telegram_order_launch` con `p_refusal`, ramo `zeno_*` in `private.telegram_claim`, nuova `finish_telegram_zeno_enable` (solo ruolo di servizio), chiavi della coda per giro.
- ✅ Bot: "Non partito" con [Accendi Zeno] quando Zeno è spento (e ci sono le condizioni), «Solo il Capo o il Manager del cliente» per gli altri, seconda conferma monouso [Sì] [No], accensione come la persona, la stessa proposta torna con [Vai] [Annulla] nuovi. Simulazione: `BackendService.enableZenoForTelegram` (stesso `setClientAgent` dell'app). Produzione: "fallo dall'app", come gli ordini.
- ✅ Test: contratti e bot (core), DB (permessi di Operatore, Viewer, non collegato e Manager non assegnato; token monouso; gruppo scollegato; condizioni del pulsante; RPC solo di servizio; secondo fallimento dopo la riproposta), telefono simulato di punta a punta; la demo `pnpm --filter @hq/db demo:telegram` ora passa da Zeno spento → Accendi → Sì → Vai.
- 🟡 Provato solo con i finti (nessun Telegram vero, nessun browser in questo branch).

## Produzione: Vercel + Supabase (2026-12-20, architetto, `feat/produzione`, decisioni 213–265)

- ✅ Disegno: `docs/PRODUZIONE.md` (architettura, login, nuovo cliente, variabili, schema, passi di Giovanni, connettori per persona, agenzie isolate e super admin, memoria nel cloud, piano) e `docs/IMPORT-E-CONNETTORI.md` (Dropbox, storico dei clienti, sempre Claude Code, sezione Skill).
- ✅ Contratti **1.8.0** (aggiunte compatibili) e store condiviso (PGlite e Supabase): `clients.createNew`, `workspaces.create/listInvites/invite/revokeInvite/acceptMyInvites`, `agents.get/setWorkspaceOptions`, `imports`, `inventory`, `buildWorkspaceCatalog()`.
- ✅ Migrazioni `20261220000300_crea_cliente`, `000400_primo_accesso` (super admin, `create_workspace`, inviti, `agent_options`, Realtime, `pg_cron`), `000500_storico_tipo_job`, `000600_storico_cliente`, `000700_skill_computer`, `000800_agenzie_isolate` (sospensione, riferimenti nello stesso workspace, memoria del cliente a Capo e assegnati, funzioni del super admin con registro).
- ✅ `pnpm db:bundle` → `supabase/dist/schema.sql` per l'SQL editor (mai i seed).
- ✅ Test: `packages/db/test/produzione.test.ts`, `storico-skill.test.ts`, `agenzie-isolate.test.ts` (ogni tabella, super admin, sospensione, memoria condivisa), `bundle.test.ts`; `packages/core/test/contratti-1-8.test.ts`.
- 🔴 Buchi trovati: riferimenti tra agenzie con chiavi semplici (chiuso, decisione 236); memoria automatica e cronologia di Claude Code nella cartella del repository durante le run (da chiudere nel runner del computer, B4, decisione 230).
- ✅ Browser degli agenti (richiesta di Giovanni): disegno `docs/BROWSER.md` (decisioni 256–265), contratti `contracts/browser.ts` e account `web/domain`; da fare B10/F10, da verificare Playwright MCP sul computer di Giovanni.
- 🟡 Da implementare: server di produzione e route di auth (B1, B2), runner del computer (B4), agenzie (B9, F9), UI di login, tempo reale, nuovo cliente, team e connessioni (F1–F5); Dropbox (B5), storico (B6, F6), Skill (B7, F7). Domande 27–31.

## Produzione costruita e revisionata (2026-12-20, decisioni 266–340)

- ✅ Server di produzione e accesso (B1, B2), runner del computer e inventario (B4, B7), agenzie e pagina del super admin (B9, F9), Dropbox e storico (B5, B6, F6), pagina Skill (F7), browser degli agenti (B10, F10), nuovo cliente, team e connessioni (F3–F5).
- ✅ Revisione di sicurezza prima di main, con i bloccanti chiusi:
  - inviti accettati solo dalla persona, uno per uno (decisione 311);
  - ogni risorsa esterna (Drive, Dropbox, Location GHL, account Meta) a un solo cliente in tutto il database (312);
  - job `drive_sync`, `history_import` e `transcription` solo da RPC (313);
  - ogni agenzia si abilita a mano sul computer, token Drive per agenzia (326–329);
  - token dello storico letto da `result.accessToken`;
  - guardia del browser sull'elemento vero (`ref`) e non sulla descrizione (336–340).
- ✅ Controlli sul ramo unito: typecheck 13/13, lint pulito, test 20/20 (db 549, web 460, core 604, runtime 101), build di `@hq/web`, `pnpm db:bundle` (43 migrazioni, fino a `20261220001800`).
- 🟡 Da provare sul computer di Giovanni: primo `login` con la scelta dell'agenzia, `drive login --agenzia` per ciascuna agenzia, nomi e formati degli strumenti di Playwright MCP e Dropbox MCP, bucket `hq-import` vero, template dell'email di Supabase.
- 🟡 Aperti non bloccanti: togliere `acceptMyInvites()` dal contratto (architetto), sweeper del bucket per gli import falliti (Edge Function), `drive_sync` non legato al computer di chi lo chiede, segnale di temporizzazione dei DELETE in Realtime. Domanda 27: Vercel Hobby è per uso non commerciale.
