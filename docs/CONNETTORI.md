# Connettori Meta Ads e GoHighLevel: cosa permettono e cosa manca

_Verifica del 19/12/2026, fatta dal prompt-engineer (branch `feat/prompts`), aggiornata lo stesso giorno su `feat/prompts-2` (operazioni delle bozze eseguibili, §6, e fonti delle affermazioni segnalate dal revisore). Nessuna azione sugli account, nessun tool di scrittura chiamato._

**Metodo**
- **Meta Ads.** Ho elencato le capacità del connettore collegato nel Claude Code di Giovanni con il suo strumento di catalogo, che non legge né modifica l'account. Ho poi confrontato il risultato con la documentazione ufficiale di Meta.
- **GoHighLevel.** Ho consultato solo il catalogo delle operazioni del server MCP ufficiale (`search_operations` / `describe_operation`, che non leggono né modificano dati dei clienti; mai `execute_operation`) e la documentazione ufficiale HighLevel. Su `feat/prompts-2` il catalogo rispondeva: le descrizioni citate come "catalogo del connettore" sono il testo restituito da `describe_operation` il 19/12/2026.

Le fonti sono in fondo. Dove una cosa non è verificata lo scrivo.

---

## 1. Meta Ads

### 1.1 Il connettore collegato

Il connettore "Meta Ads" presente oggi nel Claude Code di Giovanni è quello di **Higgsfield (Ads Studio / ai-cmo)**. Funziona così:
- Lavora su **un solo collegamento per workspace Higgsfield**: un business, un ad account e una Pagina, impostati con `meta_connection`. Per lavorare su un altro cliente bisogna cambiare il collegamento, e cambiarlo è un'operazione di scrittura. ⚠️ Questo si scontra con il modello "un cliente = i suoi account agganciati": vedi §1.4.
- Espone 4 strumenti:
  - `meta_ads_tools`: catalogo, sola consultazione;
  - `meta_ads_read`: letture;
  - `meta_ads_write`: scritture, con conferma;
  - `meta_ads_connect`: login.

Capacità per area. Le operazioni sono tra parentesi; L = lettura, S = scrittura.

| Area | Cosa permette |
|---|---|
| Account | Impostazioni, spesa, limiti, cronologia modifiche, business, Pagine, permessi (L) |
| Campagne | Elenco, dettaglio, riepilogo spesa e metriche (L). Crea, aggiorna, duplica, elimina (S). **La creazione è `PAUSED` di default** (`meta_campaigns.create`: "PAUSED unless status says otherwise"). Gli importi sono in unità minori della valuta dell'account (1000 = 10,00). Gli argomenti non contengono l'ad account: si lavora sempre su quello del collegamento |
| Gruppi di inserzioni | Elenco e programmazione (L). Crea, aggiorna, duplica, elimina, imposta la programmazione oraria (S) |
| Inserzioni | Elenco e anteprime per posizionamento (L). Crea, aggiorna, elimina (S) |
| Creatività | Elenco e anteprime (L). Crea da post della Pagina, da post Instagram, da `object_story_spec` o da `asset_feed_spec`, rinomina, elimina (S) |
| Media | Immagini e video della libreria (L). Carica immagine o video da link, elimina immagine (S) |
| Insight | Metriche dal vivo e report asincroni (L) |
| Pubblici | Pubblici personalizzati, simili e salvati (L/S) |
| Pixel, conversioni, regole, etichette, brand safety | Lettura e scrittura |
| Targeting | Ricerca di interessi e luoghi, stime di copertura e di delivery (L) |
| Lead | Moduli della Pagina e lead raccolti (L) |
| **Pagina Facebook** | Elenco e dettaglio dei post (L). **Pubblica** post di testo, link, foto o video, anche non pubblicati per le inserzioni; modifica e cancella i post pubblicati dall'app (S) |
| **Commenti** | **Non disponibile**: il catalogo dichiara "Not available yet: comments, reply, hide, unhide, delete_comment" |
| **Instagram (pubblicazione organica)** | **Non esposta**: nessuna scheda Instagram nel catalogo. Si può solo creare una creatività da un post Instagram esistente |
| **Messaggi diretti (Messenger / Instagram)** | **Non esposti** |
| Recensioni o raccomandazioni della Pagina | Non esposte |

### 1.2 Cosa serve a HQ Lab e come si copre

| Bisogno (agente) | Coperto dal connettore? | Permessi Meta richiesti (API ufficiale) | Alternativa se manca |
|---|---|---|---|
| Caricare campagne in pausa (Tony Stark) | ✅ campagne, gruppi, inserzioni, creatività e media; creazione `PAUSED`. Da una run si crea **solo la campagna** (una scrittura per bozza, §6) | `ads_management`, `ads_read`; Pagina collegata all'ad account | Gruppi, creatività e annunci: caricamento manuale guidato dalla struttura approvata, finché non ci sono azioni dedicate |
| Leggere KPI e insight (Tony Stark, Oliver Queen, Bruce Banner, Charles Xavier) | ✅ | `ads_read` | — |
| Cambiare budget e mettere in pausa (Oliver Queen) | ✅ con update di campagne e gruppi | `ads_management` | — |
| Pubblicare sulla Pagina Facebook (Wanda Maximoff) | ✅ `meta_pages.publish` | `pages_manage_posts`, `pages_read_engagement`; post programmati con `scheduled_publish_time` tra 10 minuti e 30 giorni (non esposto dal connettore: la programmazione la fa la coda dei job di HQ) | — |
| Pubblicare su Instagram (Wanda Maximoff) | ❌ | Con Facebook Login: `instagram_basic`, `instagram_content_publish`, `pages_read_engagement`. Con Instagram Login: `instagram_business_basic`, `instagram_business_content_publish`. Serve un account professionale collegato a una Pagina. Limite: 100 post via API ogni 24 ore | 1) **Social Planner di GHL** (`create-post`), se la Location del cliente ha Instagram collegato; 2) app Meta propria con Content Publishing API; 3) pubblicazione manuale guidata (testo e immagine pronti, l'operatore conferma in Caverna) |
| Leggere e rispondere ai commenti (Kara Danvers) | ❌ (il catalogo della scheda `meta_pages` dice "Not available yet: comments, reply, hide, unhide, delete_comment") | Pagina: `pages_read_engagement`, `pages_manage_engagement` (da verificare). Instagram: `instagram_basic`, `instagram_manage_comments` | 1) Social Planner di GHL (`create-comment`, da verificare sui post non pubblicati da GHL); 2) bozze in Caverna e risposta manuale da Meta Business Suite |
| Nascondere o eliminare commenti (Kara Danvers) | ❌ | Come sopra | Moderazione manuale da Business Suite; filtri automatici di Meta (parole bloccate) configurati una volta dal team |
| Messaggi diretti (Kara Danvers, Steve Rogers) | ❌ | Messenger: `pages_messaging`. Instagram: `instagram_manage_messages`. Finestra standard di 24 ore; tag `HUMAN_AGENT` fino a 7 giorni per risposte manuali | **Conversazioni di GHL**, se Facebook e Instagram sono collegati alla Location del cliente: leggere e rispondere con `send-a-new-message` (da verificare per canale). Altrimenti bozza in Caverna e invio manuale |
| Lead dai moduli istantanei (Charles Xavier, Bruce Banner) | ✅ in lettura | `leads_retrieval`, `pages_manage_ads` (da verificare) | Di norma arrivano già in GHL tramite l'integrazione Facebook della Location |
| Policy pubblicitarie (Tony Stark) | — | — | Controllo nel prompt e nel revisore; regole in `playbooks/salute-e-benessere/fitness/cose-da-evitare.md` |

### 1.3 Policy Meta rilevanti per il pilota fitness

Fonte: Meta Transparency Center, Advertising Standards.
- **Personal Health and Appearance**: niente contenuti che creino un'autopercezione negativa per vendere; niente immagini prima/dopo legate al peso.
- **Personal Attributes**: niente affermazioni o allusioni a caratteristiche personali di chi legge, salute compresa.
- **Health and Wellness**: inserzioni su dieta e perdita di peso solo per maggiorenni (18+).
- **Unrealistic Outcomes**: niente risultati irrealistici o garantiti.

Verifica del 19/12/2026 sul Transparency Center:
- la pagina "Personal Health and Appearance" indicata nelle fonti risponde 404 (non più disponibile);
- la policy in vigore è "Health and Wellness" (fonte sotto). Il suo registro delle modifiche ha tre versioni (27/12/2024, 23/07/2026, quella attuale): le prime due vietano il confronto affiancato prima/dopo per la perdita di peso (con eccezione per i corsi fitness come il pilates); la versione attuale non lo cita più e per gli integratori dimagranti ammette di mostrare l'effetto del prodotto indicandone i tempi, mentre restano vietati i primi piani sul grasso e il linguaggio negativo sull'aspetto. La data della versione attuale non è indicata.
- **Regola di HQ Lab**: niente prima/dopo comunque. È più severa della policy attuale, costa poco e protegge dal rifiuto degli annunci e dai cambi di policy. Il riferimento a un articolo di terzi senza link è stato tolto.

### 1.4 Problema da decidere: un collegamento Meta per workspace contro un account per cliente

Il connettore Higgsfield lega **un** ad account e **una** Pagina al workspace Higgsfield di chi lo usa. HQ Lab, invece, prevede che ogni cliente abbia i suoi account agganciati e che il runner blocchi le chiamate verso account non agganciati.

Opzioni:
1. Prima di ogni run su un cliente il runner verifica con `meta_connection get` (lettura) che il collegamento corrisponda all'ad account del cliente. Se non corrisponde blocca e chiede a una persona di cambiarlo (scrittura, con approvazione).
2. Usare un connettore Meta ufficiale o un altro connettore che accetti `ad_account_id` per chiamata.
3. Un workspace Higgsfield per cliente (poco pratico).

La scelta spetta all'architetto e al backend. Il controllo 1 è comunque necessario per il gate "account agganciato".

---

## 2. GoHighLevel

### 2.1 Il connettore

È il server MCP ufficiale di HighLevel, v2:
- **Endpoint**: `https://services.leadconnectorhq.com/mcp/anthropic/v2`.
- **Autenticazione**: OAuth, con le sub-account e gli scope scelti al collegamento.
- **Strumenti esposti** (4): `list_locations`, `search_operations`, `describe_operation`, `execute_operation` (quest'ultimo con `dryRun`).
- **Copertura**: secondo HighLevel circa 717 operazioni in 38 aree dell'API pubblica.
- **Regole sulle scritture**: richiedono una chiave di idempotenza; quelle segnate `requiresApproval` in HQ Lab passano da una bozza approvata.
- **Stato nel Claude Code di Giovanni**: il 19/12 era _"Needs authentication"_; nella sessione di `feat/prompts-2` il catalogo (`search_operations`, `describe_operation`) rispondeva. Lo stato reale lo riporta Victor Stone.

Il dettaglio operazione per operazione, con le alternative, è in `.claude/skills/ghl-builder/references/operazioni-connettore.md`. Qui la sintesi per agente.

| Bisogno (agente) | Coperto? | Note e alternativa |
|---|---|---|
| **Leggere le recensioni Google e Facebook** (Clark Kent) | ❌ nel connettore | HighLevel ha annunciato il 16/12/2026 un'API pubblica **v3 di sola lettura** per le recensioni (scope `reputation/reviews.readonly`: List Reviews, Get Review Details, List Review Sources; fonte: annuncio "Reputation Public API" e pagina "Reviews" del marketplace), non ancora nel catalogo del connettore (`search_operations` "reputation reviews" del 19/12 restituisce solo le recensioni dei prodotti). Alternative: API Google Business Profile (`accounts.locations.reviews.list`, richiede l'accesso approvato da Google, circa 14 giorni) oppure importazione manuale delle recensioni nel contesto della run |
| **Rispondere alle recensioni** (Clark Kent) | ❌ | Nello stesso annuncio del 16/12/2026, sezione "What's Coming Next": risposte alle recensioni Google e Facebook via API, senza data. Alternative: **manuale** (default nel manifest: il testo approvato si incolla in GHL → Reputation → Recensioni) oppure API Google Business Profile `updateReply` (connettore `google-business` da creare). La risposta generata dall'AI di GHL non si usa: non passa dalle nostre approvazioni |
| **Richiedere recensioni** (Clark Kent) | ⚠️ parziale | L'invio della richiesta di recensione della Reputation via API non c'è: l'annuncio del 16/12/2026 lo elenca tra le novità in arrivo ("What's Coming Next": invio e tracciamento delle richieste via SMS, Email e WhatsApp), senza data. **Da una run**: SMS con `send-a-new-message` e il link alla recensione, solo a contatti con consenso (§6). Alternativa: workflow `[HQ]` con l'azione "Review Request" (nome predefinito "Send Review Request", email o SMS; variante WhatsApp), montato da Giovanni (fonte: help HighLevel 155000003291 e 155000004326) |
| Leggere lead, trattative, appuntamenti, incassi, conversazioni (Mira, Rio, Gus, Vera, Nilo, Pia) | ✅ | Solo i gruppi dichiarati nel manifest e con i dati ridotti (sotto) |
| Inviare messaggi (Steve Rogers, Natasha Romanoff) | ✅ `send-a-new-message` | Azione reale: solo dopo approvazione |
| Workflow (Giovanni) | ✅ crea (sempre in `draft`), aggiorna (solo in bozza), valida, pubblica (`workflows.publish`), log | Disponibile solo sulle sub-account abilitate (private beta). Niente duplicazione nativa: si legge la definizione e la si ricrea come `[HQ] … (copia)` |
| Template email (Giovanni) | ✅ `create-email-template` (HTML, builder, testo), prova d'invio | Merge field in Handlebars (`{{contact.first_name}}`, valore di riserva `{{default contact.first_name "ciao"}}`): lo dice il catalogo del connettore (`describe_operation` di `create-email-template`), che aggiunge che i filtri Liquid (`| default:`) non sono supportati e bloccano l'invio; il valore di riserva è documentato anche nell'help HighLevel 155000007825 (un articolo più vecchio, 155000004390, dice il contrario e sembra superato) |
| Pipeline, stage, tag, campi personalizzati (Giovanni) | ✅ | — |
| Calendari e notifiche (Giovanni) | ✅ | — |
| Smart list (Giovanni) | ❌ | Istruzioni manuali con i filtri esatti |
| Form e survey (Giovanni) | ❌ in creazione (solo lettura) | Istruzioni manuali passo passo, poi verifica con `get-forms` |
| Funnel e pagine (Giovanni) | ❌ in creazione (lettura e redirect sì) | Istruzioni manuali con la specifica di Stephen Strange; HTML approvato in un elemento di codice personalizzato |
| Pubblicazione social (Wanda Maximoff, alternativa a Meta) | ✅ Social Planner `create-post` (verificato con `search_operations` il 19/12) | Requisiti dalla documentazione del marketplace: `accountIds` presi dalla Get Accounts API, "All account IDs must be valid connected accounts for the location"; per Instagram il media è obbligatorio; un post va su tutti gli account e la didascalia si taglia al limite più restrittivo. Instagram solo con account Business o Creator (help HighLevel 48001213003) |
| Fatture e pagamenti (Natasha Romanoff) | Da verificare | Cercare le operazioni `invoices` / `payments` con `search_operations` prima dell'attivazione |

**Dati di persone (decisione 548).** Un agente legge contatti, trattative, appuntamenti, incassi e conversazioni solo se la sua automazione lo dichiara (`ghlReads`), e solo sulla Location del cliente. Telefoni, email, indirizzi, note e dati delle carte non gli arrivano mai.

| Agente | Cosa legge | Nomi |
|---|---|---|
| Gus | contatti, trattative, appuntamenti, incassi (l'avviso sui cali: senza incassi) | no |
| Vera | incassi e fatture | sì |
| Rio | conversazioni e scheda di chi scrive (la classificazione: solo conversazioni) | sì |
| Mira | briefing: contatti, trattative, appuntamenti, conversazioni; riepilogo: anche incassi, senza conversazioni | briefing sì, riepilogo no |
| Nilo | richiesta di recensioni: appuntamenti, conversazioni, scheda | sì |
| Pia | conversazioni | messaggi sì, report no |

Operazioni di ogni gruppo: `GHL_READ_GROUPS` in `packages/core/src/guard/ghl-reads.ts`.

### 2.2 Permessi (scope OAuth)

Scope da chiedere al collegamento, secondo il ruolo di chi collega:
- **Lettura per tutti**: contatti, conversazioni, calendari, opportunità, funnel, form, workflow (`*.readonly`).
- **Giovanni** (Capo o Manager che costruisce):
  - `workflows.write`
  - `emails/templates.write` (`emails/builder.write` nella documentazione 2023)
  - `calendars.write`
  - `locations/customFields.write`
  - `locations/tags.write`
  - `opportunities.write`
  - `contacts.write`
- **Pubblicazione dei workflow**: `workflows.publish`, solo a chi può attivare (il Capo).
- **Invio messaggi**: `conversations/message.write`.

I nomi esatti degli scope non confermati dalla documentazione letta vanno controllati sulla schermata di consenso.

---

## 3. Conseguenze sui manifest (già applicate in `feat/prompts`)

- **Clark Kent**:
  - `pubblica-risposta` dichiarata manuale guidata (`mcpOperations: []`); `richiesta-recensione` eseguibile da una run via SMS (§6);
  - opzione `metodo_pubblicazione` con default `manuale`;
  - connettore facoltativo `google-business` aggiunto;
  - il prompt spiega le due strade di pubblicazione e prende le recensioni dal contesto (`reviews`), qualunque ne sia la fonte.
- **Wanda Maximoff e Kara Danvers**: i prompt prevedono il Social Planner di GHL o il flusso manuale per Instagram, commenti e DM finché il connettore Meta non li espone.
- **Giovanni**: la skill `ghl-builder` elenca cosa si fa via API e cosa con istruzioni manuali.

## 4. Da fare (fuori dal perimetro del prompt-engineer)

1. **Backend**: un controllo prima della run, `meta_connection get`, che confronti il collegamento Meta con gli account agganciati al cliente (§1.4).
2. **Backend e connettori**: aggiungere un connettore `google-business` al registro, per leggere e rispondere alle recensioni via API Google Business Profile. Prima va chiesto l'accesso all'API a Google.
3. **Giovanni** (la persona): autenticare il connettore GHL, scegliere gli scope e verificare che la Location del pilota abbia l'API Workflows abilitata.
4. **Ricontrollare** a gennaio:
   - API Reputation v3 nel connettore GHL;
   - commenti e Instagram nel connettore Meta.

## 5. Cataloghi di ElevenLabs, Higgsfield e MuAPI (strumenti che scrivono o spendono)

_Verifica del 19/12/2026, fatta dall'architetto (`review/integrazione`). Nomi letti dal catalogo degli strumenti dei connettori collegati al Claude Code di Giovanni, senza chiamarne nessuno. Servono solo a **negare**: nelle run questi connettori non concedono letture; la guardia delle azioni (`hq-action-guard`) nega comunque ogni strumento MCP non elencato._

- **Nomi dei server** (`claude mcp list`): "claude.ai Higgsfield" (strumenti `mcp__claude_ai_Higgsfield__…`); ElevenLabs compare come connettore "ElevenLabs". I connettori di claude.ai non compaiono con `--strict-mcp-config` né con `--setting-sources ""`.
- **Higgsfield**, oltre agli strumenti Meta Ads del §1.1 (`meta_ads_write`, `meta_ads_connect`, serviti dallo stesso server):
  - spendono crediti: `generate_image`, `generate_video`, `generate_audio`, `generate_3d`, le versioni `_batch`, `execute_preset`, `upscale_image`, `upscale_video`, `remove_background`, `outpaint_image`, `reframe`, `voice_change`, `separate_stems`, `motion_control`, `ai_influencer_generate`, `ads_studio_generate`, `create_voice`, `canvas_run`, `editing_room_render_timeline`, `gpu_generate`, `gpu_rent`, `gpu_job_start`, `gpu_rental_generate`;
  - pubblicano o modificano: `publish_project`, `publish_website`, `deploy_website`, `delete_project`, `share_project`, `tiktok_prepare_publish`.
- **ElevenLabs**:
  - spendono crediti: `creative_generate_image`, `creative_generate_video`, `creative_generate_speech`, `creative_edit_image`, `creative_transcribe_audio`, `creative_generate_in_flow`, `creative_design_voice`, `creative_run_app`, `creative_run_flow_nodes`, `agents_outbound_call` (telefonata), `agents_submit_batch_call`;
  - scrivono: `creative_save_designed_voice`, `agents_create`, `agents_update`, `agents_delete`, `agents_publish_draft`, `agents_create_phone_number`, `agents_create_webhook`, `voices_clone_in_browser`.
- **MuAPI**: lo usa il computer HQ, non Claude (decisione 554). Dopo l'ok a una spesa il computer lancia il programma `muapi` della persona, con il suo accesso; nel registro nessuno strumento MCP, quindi una run non può generare niente. Modelli e formati ammessi stanno in `packages/core/src/media/models.ts`, i prezzi in `packages/costs`. Un computer senza `muapi` (o senza accesso) non prende questi lavori. Codici d'uscita verificati sulla versione 0.2.7: 0 riuscita, 3 accesso, 4 troppe richieste, 6 credito finito, 7 tempo scaduto, 8 dati sbagliati.
- Gli elenchi sono parziali per scelta (i cataloghi hanno centinaia di strumenti): la sicurezza non dipende da loro ma dalla guardia, che nega tutto ciò che non è una lettura concessa o la scrittura approvata.

## 6. Operazioni delle bozze eseguibili da una run

_Verifica del 19/12/2026 (prompt-engineer, `feat/prompts-2`). Gli id delle operazioni e gli argomenti vengono dai cataloghi dei connettori, letti con gli strumenti di sola consultazione: GHL `search_operations` + `describe_operation`, Meta `meta_ads_tools` (con la scheda). Nessuna chiamata eseguita. Il test di `@hq/agents` controlla che ogni operazione dichiarata in un manifest compaia qui._

Come funziona (decisioni 57–58 e `packages/core/src/guard/expected-call.ts`):
- la bozza contiene nel payload il campo `mcp` con la chiamata esatta: GHL `{ operationId, params, locationId? }` (o una lista ordinata, se l'azione dichiara `maxMcpCalls`), Meta ufficiale `{ tool, args }`; l'azione del manifest elenca le operazioni ammesse in `mcpOperations`;
- la guardia lascia passare **una sola** chiamata, identica. Può aggiungere solo: per GHL `idempotencyKey` (= id della bozza, lo mette la guardia), `locationId` (quella agganciata al cliente), `dryRun: false` e un breve `reason`; per Meta ufficiale nulla (né `reason` né `context`);
- i campi mostrati in cima al payload con nomi "legati" (`contactId`, `testo`/`text`/`message`/`caption`, `canale`/`channel`, `locationId`, `adAccountId`, `pageId`, `reviewId`, `mediaUrls`, `spec`) devono comparire identici nella chiamata. Per questo le bozze eseguibili non mostrano `canale` (in GHL il canale è `type`) né `adAccountId` (le chiamate Meta non lo contengono: vale il collegamento verificato dal runner);
- più scritture per bozza solo con una lista ordinata: la guardia ammette ogni chiamata una volta sola e nell'ordine (decisione 478). Una bozza porta la chiamata oppure il piano del browser, mai entrambi.

### Eseguibili

_Aggiornamento del 21/12/2026 (decisioni 477-487, ramo `feat/dario-bruno-autonomi`): Meta passa al connettore **ufficiale** (`ads_*`, forma `{ tool, args }`, nessun campo libero aggiunto: niente `reason` né `context`); GHL ammette una **lista ordinata** di chiamate per bozza dove l'azione dichiara `maxMcpCalls` (decisione 478). Le operazioni GHL nuove vengono dalla ricerca di capacità del 21/12/2026 (`search_operations` + `describe_operation`, nessuna chiamata eseguita). I nomi dei campi di `ads_update_entity` e `ads_create_campaign` sono **da verificare** sullo schema mostrato dal connettore sul computer: la guardia accetta i nomi elencati e nega tutto il resto._

| Agente · azione | Strumento | Operazione | Argomenti usati | Fonte della verifica |
|---|---|---|---|---|
| Tony Stark · `caricamento-campagna-pausa` | `ads_create_campaign` | `ads_create_campaign` | `ad_account_id` (del cliente), `name` (= `nome_campagna`, prefisso `[HQ]`), `objective`, `status: "PAUSED"`, `special_ad_categories`, `buying_type: "AUCTION"`, `is_adset_budget_sharing_enabled: false`; niente budget, `spend_cap`, date, `promoted_object` | Elenco strumenti del connettore Meta ufficiale (registro `meta-ads`); campi da verificare dal vivo. Gruppi e annunci: piano del browser su Gestione inserzioni, tutto in pausa |
| Oliver Queen · `pausa-annunci` | `ads_update_entity` | `ads_update_entity.status` | `ad_account_id` (del cliente), `entity_id` (= `annuncio.id`), `status: "PAUSED"` e nient'altro | Elenco strumenti del connettore Meta ufficiale; `ads_activate_entity` è una spesa e resta sempre negato |
| Oliver Queen · `ribilanciamento-budget` (spesa) | `ads_update_entity` | `ads_update_entity.daily_budget` | spento finché il registro non marca `budgetUnit.verified` (centesimi o euro, decisione 482); oggi si esegue con il piano del browser (campo in euro) | Da verificare dal vivo: unità di `daily_budget` |
| Clark Kent · `richiesta-recensione` | `execute_operation` | `send-a-new-message` | `body: { type: "SMS", contactId, message }` | `describe_operation`: POST `/conversations/messages`, scope `conversations/message.write`, `idempotencyRequired`, `requiresApproval`; `locationId` iniettato dalla sessione |
| Steve Rogers · `follow-up-lead` | `execute_operation` | `send-a-new-message` | come sopra | come sopra |
| Natasha Romanoff · `sollecito` | `execute_operation` | `send-a-new-message` | come sopra | come sopra |
| Barry Allen · `aggiorna-pipeline` | `execute_operation` | `update-opportunity` | `path: { id }`, `body: { pipelineId, pipelineStageId, status? }` | `describe_operation`: PUT `/opportunities/{id}`, scope `opportunities.write` |
| Giovanni · `monta-email` | `execute_operation` | `create-email-template`, `update-email-template` | `body: { name, editorType, editorContent, subjectLine, previewText, fromName?, fromEmail? }`; per l'aggiornamento `path: { templateId }` | `describe_operation`: POST/PUT `/emails/locations/{locationId}/templates`, scope `emails/templates.write`; il template non invia nulla. **Mai** `test-email-template` (invia davvero) |
| Giovanni · `crea-workflow-bozza` | `execute_operation` | `create-workflow`, `update-workflow-definition` | `body: { name, source, triggers, actions, edges, settings }`; per l'aggiornamento `path: { workflowId }` e `body.version` | `describe_operation`: "Workflows are always created in `draft`"; senza la beta dei workflow 403 `WORKFLOW_API_NOT_ENABLED_FOR_LOCATION`: allora piano del browser |
| Giovanni · `configura-crm` (lista, max 30) | `execute_operation` | `create-pipeline`, `update-pipeline`, `create-tag`, `locations.create-custom-field`, `locations.update-custom-field`, `create-custom-value`, `update-custom-value` | corpo chiuso nello schema (`name`, `stages`, `dataType`, `options`, `model`, …); i tag GHL li salva in minuscolo | `describe_operation` del 21/12/2026; smart list solo nel browser |
| Giovanni · `form-calendari` (lista, max 10) | `execute_operation` | `create-calendar`, `update-calendar` | `body` con `googleInvitationEmails: false` esplicito (la guardia lo pretende) e `isActive: false` | `describe_operation` del 21/12/2026: senza il campo GHL lo salva a `true` e manda inviti Google; form, survey e notifiche solo nel browser |
| Giovanni · `attiva-pubblica` | `execute_operation` | `update-workflow-status` | `path: { workflowId }`, `body: { status: "published" }` | `describe_operation`: scope `workflows.publish`; la pubblicazione valida la definizione e attiva i trigger (422 se non valida) |
| Wanda Maximoff · `pubblica-post` (lista, max 11: una per file, poi il post) | `execute_operation` | `upload-media-content`, `create-post` | file: `body.file: { fileName, mimeType, base64 }` (nella bozza c'è un segnaposto con l'id del file su Drive, il computer lo scambia con il contenuto al momento della chiamata, decisione 562); post: `body: { type, accountIds, summary, media, status: "scheduled", scheduleDate, userId }` | `describe_operation` del 23/12/2026: POST `/medias/upload-file` e POST `/social-media-posting/{locationId}/posts`; data almeno un minuto nel futuro, `userId` obbligatorio per gli account collegati. La bozza la compone HQ, non un agente |

**Controllo dopo la data** (decisione 569): `get-post` con `path.id`, in sola lettura, uno per post programmato. La guardia lascia passare solo stato, piattaforma, date, collegamento ed errore. Non provato su un account vero: con due canali in un post solo non sappiamo se GoHighLevel dà uno stato per canale.

**Solo SMS** per i messaggi: con `type: "Email"` il corpo va in `html` ("For Email, provide the body using `html`", pagina "Send a new message" del marketplace), campo che la guardia non lega al testo mostrato a chi approva; WhatsApp fuori dalla finestra di 24 ore accetta solo template approvati (§ Fonti). Le richieste via email o WhatsApp restano manuali o passano dai workflow di Giovanni.

### Lasciate manuali (`mcpOperations: []`: il runner non prova a eseguirle)

| Agente · azione | Perché |
|---|---|
| Clark Kent · `pubblica-risposta` | Il connettore GHL non risponde alle recensioni (API Reputation v3 di sola lettura); pubblicazione manuale guidata da GHL → Reputation, oppure API Google Business Profile quando ci sarà il connettore |
| Kara Danvers · `rispondi-commento`, `modera-commento` | Il connettore Meta non espone commenti, risposte, nascondi ed elimina: dopo l'ok si eseguono con il **piano del browser** su Meta Business Suite (decisione 486); senza piano restano manuali guidate |
| Peter Parker · `pubblica-post-google` | Nessun server MCP Google Business Profile |
| Barry Allen · `ordina-file-drive` | Drive passa dalle porte dell'app (`DriveClient`), non da un server MCP |
| Natasha Romanoff · `bozza-fattura` | `create-invoice` esiste, ma il catalogo non dice che crei una fattura in bozza non inviata (`liveMode`, `sentTo` obbligatori): non certo, quindi non dichiarata |
| Giovanni · `monta-funnel` | Il connettore non crea funnel né pagine: **piano del browser** su `app.gohighlevel.com` (form, survey, smart list e notifiche dei calendari pure) |

### Limiti noti (fuori dal perimetro del prompt-engineer, per l'architetto)

1. **Il runner valida solo il primo livello del payload** (`checkPayload`): i vincoli dentro `mcp` (`status: "PAUSED"`, `type: "SMS"`, niente budget) sono documentati nello schema e mostrati all'agente, ma non applicati. Una bozza con `status: "ACTIVE"` sarebbe eseguita se approvata. Proposta: validare `mcp` con lo schema completo dell'azione (`const`, `enum`, `required`, `additionalProperties`) prima di creare la bozza e di nuovo prima dell'esecuzione. La guardia lega solo Location, contatto, testo e gli altri campi "legati" mostrati in cima al payload: tutto il resto della chiamata è vincolato **soltanto** dallo schema. Campi che lo schema esclude e che oggi passerebbero se approvati (verificati con `describe_operation` il 19/12/2026, revisione di `feat/prompts-2`):
   - `send-a-new-message` (Clark Kent, Steve Rogers, Natasha Romanoff): `toNumber` (SMS a un numero diverso da quello del contatto), `emailTo`, `emailCc`, `emailBcc`, `type` diverso da `SMS` (`Email` con `html` non confrontato, `WhatsApp`, `InternalComment`), `attachments`, `scheduledTimestamp`, `templateId`, `fromNumber`;
   - `meta_ads.update` (Oliver Queen): `status: "ACTIVE"` (riattivare è spesa, e l'azione è di livello `action`, non la approva solo il Capo) e qualsiasi altro campo dell'annuncio (creatività, nome); l'`id` dell'annuncio non è confrontato con `annuncio.id`;
   - `meta_campaigns.create` (Tony Stark): `status: "ACTIVE"`, `daily_budget`, `lifetime_budget`, `spend_cap`, `bid_strategy` (senza gruppi e annunci una campagna non spende, ma resta un oggetto attivo sull'account);
   - `update-workflow-status` (Giovanni): `status: "draft"` (spegne un workflow pubblicato, anche del cliente); `workflowId` non confrontato con `workflow.id`;
   - `update-opportunity` (Barry Allen): `monetaryValue`, `assignedTo`, `customFields`, `name`, `forecast*`, `status: "all"`; `path.id` non confrontato con `opportunita.id`;
   - `create-email-template` e `create-workflow` (Giovanni): campi in più del corpo (`folderPath`, `createFolderIfMissing`, `settings.senderAddress`).

   Finché la validazione completa non c'è, queste bozze si eseguono solo se chi approva legge la chiamata in `mcp` (la Caverna la mostra nel dettaglio della bozza).
2. **`buildApprovedDraftSection`** (prompt di esecuzione) dice "puoi aggiungere solo un breve `reason`" anche per Meta, dove la guardia ammette solo `context`: i prompt degli agenti Meta lo correggono, ma il testo del core andrebbe reso dipendente dallo strumento.
3. **Porta `ghl.sendReviewRequest`**: lega `canale` del payload, che la chiamata MCP non può contenere (in GHL è `type`). Le bozze eseguibili non hanno più `canale` in cima al payload, quindi la porta protetta le rifiuterebbe (si fallisce chiusi). Proposta: per `send-a-new-message` legare `canale` a `params.body.type` nella guardia, poi rimettere il campo.
4. **Meta senza idempotenza**: `meta_campaigns.create` ripetuto dopo un esito incerto crea una seconda campagna (in pausa, quindi senza spesa). Vedi STATO, "Meta senza idempotenza".
5. Gli strumenti `meta_ads_*` sono serviti dal server Higgsfield, che il registro di `meta-ads` non elenca (STATO): finché non si decide, la scrittura Meta potrebbe non essere concessa nemmeno con la bozza approvata.

## 7. Esiti delle chiamate di scrittura (forme riconosciute dal runner)

_Backend 2 (decisione 70). Non documentiamo corpi d'errore reali di `execute_operation` e `meta_ads_write`: nessuna scrittura è stata eseguita. Il runner legge il testo del risultato anche senza `is_error` e riconosce: JSON con `error`, `errors`, `success:false`, `ok:false`, `status` di errore o codici HTTP ≥ 400 (anche annidati); errori della Graph API (`{"error":{"message","code"}}`, "(#200) …"); "Needs authentication"; "Not available yet"; anteprime (`dryRun`, `preview`) e conferme richieste (`requiresApproval`, `requires_confirmation`). Errori temporanei (timeout, 5xx, 429, codici Graph 1, 2, 4, 17, 32, 341) e risposte assenti non provano né smentiscono l'esecuzione: con Meta (nessuna idempotenza) la bozza va in "da verificare". Da confermare alla prima scrittura reale._

## Fonti

- HighLevel MCP: https://marketplace.gohighlevel.com/docs/other/mcp
- HighLevel Workflows API: https://marketplace.gohighlevel.com/docs/llms/v3/workflows.md e https://help.gohighlevel.com/support/solutions/articles/155000009502
- HighLevel Reputation API v3: https://ideas.gohighlevel.com/announcements/reputation-public-api-for-reviews-and-review-sources-v3 (16/12/2026, "What's Coming Next"), https://marketplace.gohighlevel.com/docs/ghl/reputation/reviews e https://marketplace.gohighlevel.com/docs/ghl/reputation/list-reviews
- HighLevel, azione di workflow "Review Request": https://help.gohighlevel.com/support/solutions/articles/155000003291-workflow-action-review-request ; via WhatsApp: https://help.gohighlevel.com/support/solutions/articles/155000004326-how-to-send-review-request-via-whatsapp
- HighLevel Conversations, "Send a new message": https://marketplace.gohighlevel.com/docs/ghl/conversations/send-a-new-message
- HighLevel, merge field e valori di riserva: https://help.gohighlevel.com/support/solutions/articles/155000008467-how-to-use-merge-fields-and-email-fallback-values e https://help.gohighlevel.com/support/solutions/articles/155000007825-set-defaults-for-custom-values-in-emails
- HighLevel Social Planner, Create post: https://marketplace.gohighlevel.com/docs/ghl/social-planner/create-post/index.html ; Instagram Business o Creator: https://help.gohighlevel.com/support/solutions/articles/48001213003-connect-instagram-business-or-creator-to-facebook-allows-posting-to-ig-
- WhatsApp fuori dalla finestra di 24 ore, solo template approvati: https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/send-messages e https://help.gohighlevel.com/support/solutions/articles/155000003069-whatsapp-send-message-templates-snippets-
- HighLevel Funnels: https://marketplace.gohighlevel.com/docs/ghl/funnels/get-funnels.md
- HighLevel Email template: https://marketplace.gohighlevel.com/docs/2023-02-21/ghl/emails/create-template.md
- Instagram Content Publishing: https://developers.facebook.com/docs/instagram-platform/content-publishing/
- Pages API, post: https://developers.facebook.com/docs/pages-api/posts/
- Instagram, moderazione dei commenti: https://developers.facebook.com/docs/instagram-platform/comment-moderation/
- Messenger Platform, policy: https://developers.facebook.com/docs/messenger-platform/policy/policy-overview/
- Marketing API: https://developers.facebook.com/docs/marketing-api/get-started/
- Meta Advertising Standards:
  - https://transparency.meta.com/policies/ad-standards/objectionable-content/personal-health-and-appearance (404 il 19/12/2026)
  - https://transparency.meta.com/en-us/policies/ad-standards/restricted-goods-services/health-wellness/ (con il registro delle modifiche)
  - https://transparency.meta.com/policies/ad-standards/objectionable-content/personal-attributes
  - https://transparency.meta.com/policies/ad-standards/restricted-goods-services/health-wellness
  - https://transparency.meta.com/policies/ad-standards/deceptive-content/unrealistic-outcomes
- Google Business Profile, recensioni: https://developers.google.com/my-business/reference/rest/v4/accounts.locations.reviews e https://developers.google.com/my-business/content/faq
