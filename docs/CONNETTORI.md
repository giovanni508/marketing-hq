# Connettori Meta Ads e GoHighLevel: cosa permettono e cosa manca

_Verifica del 19/12/2026, fatta dal prompt-engineer (branch `feat/prompts`). Nessuna azione sugli account, nessun tool di scrittura chiamato._

**Metodo**
- **Meta Ads.** Ho elencato le capacità del connettore collegato nel Claude Code di Giovanni con il suo strumento di catalogo, che non legge né modifica l'account. Ho poi confrontato il risultato con la documentazione ufficiale di Meta.
- **GoHighLevel.** Il connettore non è autenticato. Ho consultato solo il catalogo delle operazioni del server MCP ufficiale (`search_operations` / `describe_operation`, senza eseguire nulla) e la documentazione ufficiale HighLevel.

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
| Campagne | Elenco, dettaglio, riepilogo spesa e metriche (L). Crea, aggiorna, duplica, elimina (S). **La creazione è `PAUSED` di default.** Gli importi sono in centesimi della valuta dell'account |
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
| Caricare campagne in pausa (Tony Stark) | ✅ campagne, gruppi, inserzioni, creatività e media; creazione `PAUSED` | `ads_management`, `ads_read`; Pagina collegata all'ad account | — |
| Leggere KPI e insight (Tony Stark, Oliver Queen, Bruce Banner, Charles Xavier) | ✅ | `ads_read` | — |
| Cambiare budget e mettere in pausa (Oliver Queen) | ✅ con update di campagne e gruppi | `ads_management` | — |
| Pubblicare sulla Pagina Facebook (Wanda Maximoff) | ✅ `meta_pages.publish` | `pages_manage_posts`, `pages_read_engagement`; post programmati con `scheduled_publish_time` tra 10 minuti e 30 giorni (non esposto dal connettore: la programmazione la fa la coda dei job di HQ) | — |
| Pubblicare su Instagram (Wanda Maximoff) | ❌ | Con Facebook Login: `instagram_basic`, `instagram_content_publish`, `pages_read_engagement`. Con Instagram Login: `instagram_business_basic`, `instagram_business_content_publish`. Serve un account professionale collegato a una Pagina. Limite: 100 post via API ogni 24 ore | 1) **Social Planner di GHL** (`create-post`), se la Location del cliente ha Instagram collegato; 2) app Meta propria con Content Publishing API; 3) pubblicazione manuale guidata (testo e immagine pronti, l'operatore conferma in Caverna) |
| Leggere e rispondere ai commenti (Kara Danvers) | ❌ (annunciato "not available yet") | Pagina: `pages_read_engagement`, `pages_manage_engagement` (da verificare). Instagram: `instagram_basic`, `instagram_manage_comments` | 1) Social Planner di GHL (`create-comment`, da verificare sui post non pubblicati da GHL); 2) bozze in Caverna e risposta manuale da Meta Business Suite |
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

Un articolo di terzi sostiene che le regole sui prima/dopo siano cambiate nel luglio 2026. Non è confermato sul sito di Meta: fino a verifica valgono le regole sopra.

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
- **Stato nel Claude Code di Giovanni**: _"Needs authentication"_.

Il dettaglio operazione per operazione, con le alternative, è in `.claude/skills/ghl-builder/references/operazioni-connettore.md`. Qui la sintesi per agente.

| Bisogno (agente) | Coperto? | Note e alternativa |
|---|---|---|
| **Leggere le recensioni Google e Facebook** (Clark Kent) | ❌ nel connettore | HighLevel ha annunciato il 16/12/2026 un'API pubblica **v3 di sola lettura** per le recensioni (scope `reputation/reviews.readonly`), non ancora nel catalogo del connettore. Alternative: API Google Business Profile (`accounts.locations.reviews.list`, richiede l'accesso approvato da Google, circa 14 giorni) oppure importazione manuale delle recensioni nel contesto della run |
| **Rispondere alle recensioni** (Clark Kent) | ❌ | Risposta via API annunciata da HighLevel, senza data. Alternative: **manuale** (default nel manifest: il testo approvato si incolla in GHL → Reputation → Recensioni) oppure API Google Business Profile `updateReply` (connettore `google-business` da creare). La risposta generata dall'AI di GHL non si usa: non passa dalle nostre approvazioni |
| **Richiedere recensioni** (Clark Kent) | ⚠️ parziale | Invio diretto dell'azione "richiesta recensione" non disponibile via API (annunciato). Alternative: workflow `[HQ]` con l'azione "Invia richiesta di recensione", montato da Giovanni, oppure `send-a-new-message` con il link alla recensione, solo a contatti con consenso |
| Leggere lead, appuntamenti, conversazioni (Charles Xavier, Steve Rogers) | ✅ | Contatti, `get-calendar-events`, conversazioni |
| Inviare messaggi (Steve Rogers, Natasha Romanoff) | ✅ `send-a-new-message` | Azione reale: solo dopo approvazione |
| Workflow (Giovanni) | ✅ crea (sempre in `draft`), aggiorna (solo in bozza), valida, pubblica (`workflows.publish`), log | Disponibile solo sulle sub-account abilitate (private beta). Niente duplicazione nativa: si legge la definizione e la si ricrea come `[HQ] … (copia)` |
| Template email (Giovanni) | ✅ `create-email-template` (HTML, builder, testo), prova d'invio | Merge field solo in Handlebars |
| Pipeline, stage, tag, campi personalizzati (Giovanni) | ✅ | — |
| Calendari e notifiche (Giovanni) | ✅ | — |
| Smart list (Giovanni) | ❌ | Istruzioni manuali con i filtri esatti |
| Form e survey (Giovanni) | ❌ in creazione (solo lettura) | Istruzioni manuali passo passo, poi verifica con `get-forms` |
| Funnel e pagine (Giovanni) | ❌ in creazione (lettura e redirect sì) | Istruzioni manuali con la specifica di Stephen Strange; HTML approvato in un elemento di codice personalizzato |
| Pubblicazione social (Wanda Maximoff, alternativa a Meta) | ✅ Social Planner `create-post` | Richiede Facebook e Instagram collegati alla Location |
| Fatture e pagamenti (Natasha Romanoff) | Da verificare | Cercare le operazioni `invoices` / `payments` con `search_operations` prima dell'attivazione |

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
- **MuAPI**: si usa con `muapi-cli` (skill `muapi-generazione-controllata`), non con un server MCP con catalogo verificato: nel registro nessuno strumento, quindi nessuno concesso.
- Gli elenchi sono parziali per scelta (i cataloghi hanno centinaia di strumenti): la sicurezza non dipende da loro ma dalla guardia, che nega tutto ciò che non è una lettura concessa o la scrittura approvata.

## Fonti

- HighLevel MCP: https://marketplace.gohighlevel.com/docs/other/mcp
- HighLevel Workflows API: https://marketplace.gohighlevel.com/docs/llms/v3/workflows.md e https://help.gohighlevel.com/support/solutions/articles/155000009502
- HighLevel Reputation API v3: https://ideas.gohighlevel.com/announcements/reputation-public-api-for-reviews-and-review-sources-v3 e https://marketplace.gohighlevel.com/docs/ghl/reputation/reviews
- HighLevel Funnels: https://marketplace.gohighlevel.com/docs/ghl/funnels/get-funnels.md
- HighLevel Email template: https://marketplace.gohighlevel.com/docs/2023-02-21/ghl/emails/create-template.md
- Instagram Content Publishing: https://developers.facebook.com/docs/instagram-platform/content-publishing/
- Pages API, post: https://developers.facebook.com/docs/pages-api/posts/
- Instagram, moderazione dei commenti: https://developers.facebook.com/docs/instagram-platform/comment-moderation/
- Messenger Platform, policy: https://developers.facebook.com/docs/messenger-platform/policy/policy-overview/
- Marketing API: https://developers.facebook.com/docs/marketing-api/get-started/
- Meta Advertising Standards:
  - https://transparency.meta.com/policies/ad-standards/objectionable-content/personal-health-and-appearance
  - https://transparency.meta.com/policies/ad-standards/objectionable-content/personal-attributes
  - https://transparency.meta.com/policies/ad-standards/restricted-goods-services/health-wellness
  - https://transparency.meta.com/policies/ad-standards/deceptive-content/unrealistic-outcomes
- Google Business Profile, recensioni: https://developers.google.com/my-business/reference/rest/v4/accounts.locations.reviews e https://developers.google.com/my-business/content/faq
