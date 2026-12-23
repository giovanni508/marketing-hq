# HQ Lab in produzione: Vercel + Supabase, 0 € di infrastruttura

Dec 20, 2026 · architetto, branch `feat/produzione` · contratti 1.9.0 · migrazioni `20261220000300`–`20261220002000` · decisioni 213–240 (Dropbox, storico, Claude Code e Skill: `docs/IMPORT-E-CONNETTORI.md`, decisioni 241–255; browser degli agenti: `docs/BROWSER.md`, decisioni 256–265)

Oggi l'app pubblicata su Vercel mostra solo i dati dimostrativi nel browser: il server di HQ (`apps/web/server/`) gira solo con `HQ_MODE=simulated` (PGlite in processo, cookie demo, Claude finto, Drive su disco, worker in processo). Questo documento dice come diventa vera, senza spendere nulla: chi fa cosa, dove gira ogni pezzo, quali chiavi servono e dove stanno, cosa fa Giovanni e in che ordine, e come backend e frontend lo costruiscono in parallelo.

Sezioni: 1 architettura · 2 login e primo accesso · 3 creare un cliente · 4 variabili d'ambiente · 5 messa in onda dello schema · 6 passi di Giovanni · 7 connettori per persona e scelta del computer · 8 agenzie isolate e super admin · 9 memoria nel cloud · 10 piano di implementazione · 11 cosa resta per dopo.

---

## 1. Architettura scelta

```
 Browser (telefono, PC)                         Vercel (Next.js, regione fra1)            Supabase (piano gratuito, UE: eu-central-1)
 ─────────────────────                          ──────────────────────────────            ──────────────────────────────────────────
 UI della Caverna ── POST /api/hq/rpc ───────▶  BackendService COME LA PERSONA ─────────▶  PostgREST + RLS (JWT della persona)
   (cookie di sessione httpOnly)                 (SupabaseDataStore + JWT dal cookie)       Postgres: schema, RLS, RPC, trigger
                    ◀── JSON ─────────────────   /auth/* (Supabase Auth, @supabase/ssr)     Auth: link via email, Google
 Realtime ◀──────── postgres_changes + broadcast privato `hq:<workspace>` ────────────────  Realtime (canali privati, decisione 137)
   (token di accesso in memoria, da /api/hq/realtime-token)                                 Storage privato: telegram-voice, hq-import
                                                                                             pg_cron: job senza computer
 Computer di ogni persona (Windows/Mac)                                                      Edge Function (dopo): Telegram, push, inviti
 ──────────────────────────────────────
 `pnpm hq:computer` ── sessione della persona (portachiavi) ──▶ claim_job, run, bozze, memoria, chat (RLS)
   Claude Code della persona + i SUOI connettori MCP + Drive/Dropbox con i SUOI token
```

**Decisione 213 — Vercel agisce come la persona, mai con la service-role.** Le route già esistenti (`/api/hq/rpc`, più `/auth/*` e `/api/hq/realtime-token`) costruiscono per ogni richiesta un client supabase-js con la chiave pubblica (publishable/anon) e il JWT della sessione letto dal cookie; sopra quel client c'è `SupabaseDataStore` (già scritto, rifiuta la service-role da sé) e lo stesso `BackendService` della simulazione. Le RLS e i trigger di guardia valgono come in PGlite, perché sono le stesse migrazioni. Su Vercel **non c'è la chiave service-role**: nessuna azione di una persona ne ha bisogno (inviti, creazione di clienti e agenzie passano da RPC `security definer` che controllano `auth.uid()`). Scartato: un backend con la service-role che ricontrolla i permessi in TypeScript (due fonti di verità, e una chiave che bypassa tutto su un hosting).

**Decisione 214 — Su Vercel non gira nessun agente, worker o Claude.** Vercel è serverless: niente disco persistente (solo `/tmp`, che sparisce), niente processi lunghi (una funzione vive al massimo qualche minuto), niente Claude Code né connettori MCP. Gli agenti girano **solo sui computer** della squadra, con il Claude Code e i connettori della persona proprietaria del computer (abbonamento della persona, `docs/IMPORT-E-CONNETTORI.md` §3). Il collegamento è la coda che c'è già: l'app su Vercel mette il job in coda come la persona (`AgentLauncher`, RLS), un computer idoneo lo prende con `claim_job` (lease, `SKIP LOCKED`, persona e capacità: decisioni 19, 174–176) e scrive run, bozze, eventi e memoria con la sessione della sua persona.

Cosa **non** può girare su Vercel e dove va:

| Pezzo di oggi | Perché non su Vercel | In produzione |
|---|---|---|
| Worker, Runner, Claude finto o vero | processo lungo, Claude Code locale | runner del computer (`pnpm hq:computer`, §10 pezzo B4) |
| PGlite (`sim-db.ts`), `workspace/pglite` | disco persistente | Supabase Postgres |
| Hub + SSE `/api/hq/events` | connessioni lunghe, istanze multiple | Supabase Realtime (decisione 216) |
| `sweepJobs` ogni minuto | nessun processo sempre acceso | `pg_cron` ogni 5 minuti (migrazione 000400) |
| `sweepDictations`, `telegram_sweep`, coda Telegram | come sopra | Edge Function `telegram-outbox` + `pg_cron`/`pg_net` (dopo, §11) |
| Long polling Telegram | processo lungo | webhook su Edge Function (scritta, `docs/TELEGRAM.md` §12.2; dopo) |
| Notificatore push (ascolta il bus) | nessun bus in processo, serve leggere le iscrizioni di altri | Edge Function con service-role su trigger del DB (dopo, §11) |
| `LocalFsDrive`, `web-state.json`, `vapid.json` | disco | Drive del cliente via job sul computer; `agent_options` nel DB; VAPID nei segreti |
| `AgentRegistry.sync` (legge `agents/` dal disco) | disco e ruolo Capo | runner del computer del Capo all'avvio; Vercel usa i manifest impacchettati nel deploy |

**Decisione 215 — Il server di produzione è un pacchetto separato, importato normalmente da Next.** Il server simulato si carica con un `import()` a runtime che il bundler non segue (decisione di `server-loader.ts`): su Vercel quei file non finirebbero nemmeno nella funzione, e Node non toglie i tipi ai `.ts` dentro `node_modules`. In produzione le route importano **staticamente** `apps/web/server/prod/` (impacchettato da Next come il resto), che non importa mai `runtime.ts`, `sim-db.ts`, PGlite, il Claude finto, `LocalFsDrive` né il telefono simulato. Per farlo, `BackendService` dipende da un'interfaccia `ServiceRuntime` (ciò che oggi prende da `Runtime`): `userStore`, `gateway` (il tipo `Gateway`, non più `PgGateway`), `launcher`, `manifests`, `notify` (al posto di `hub`), `driveStructure`, `agentOptions`, `stopRun`, `executeDraft`, `serial`, `telegram?`, `dictation?`. Il runtime simulato la implementa com'è oggi; `SupabaseServiceRuntime` la implementa per una richiesta (pezzo B1). Un test verifica che il grafo degli import di `server/prod/` non tocchi PGlite né `runtime.ts` (come quello che già verifica `@hq/core/browser`). I manifest degli agenti per `decideDraft` e il lancio arrivano da `server/generated/agent-manifests.full.json`, generato da `sync-assets` (oggi il JSON del browser contiene solo opzioni e automazioni).

**Decisione 216 — Tempo reale da Supabase Realtime, niente SSE in produzione.** Il browser apre un client supabase-js **solo per Realtime**, con il token di accesso della sessione (`GET /api/hq/realtime-token`, rinnovato prima della scadenza; il token di rinnovo resta nel cookie httpOnly) e:
- `postgres_changes` sulle tabelle della publication (RLS: ognuno riceve solo le righe che può leggere): la migrazione 000400 aggiunge `clients`, `members`, `client_assignments`, `client_sectors`, `client_accounts`, `drive_folders`, `workspace_settings`, `workspace_invites`, `agent_options`; la 000600 `client_imports`, `client_import_items`; la 000700 `device_inventory`. Una tabella → uno o più argomenti (`Topic`) da ricaricare: la mappa sta in `apps/web/src/data/realtime-topics.ts` (pezzo F2). Il Live segue `run_events` filtrato per `run_id`.
- il canale privato `hq:<workspace>` (broadcast, decisione 137) per gli eventi del bus che arrivano dai computer (`run.progress`, `draft.created`…): servono solo a ricaricare, mai come fonte di verità (decisione 110).

Dopo una scrittura il server di Vercel non deve avvisare nessuno: lo fa Postgres. Dove serve un evento del bus nato su Vercel (es. `client.created`, `draft.approved` per le automazioni `after_approval`), il server lo trasmette sul canale privato con l'endpoint REST di Realtime (`/realtime/v1/api/broadcast`, `private: true`) **con il JWT della persona** (la policy della 137 lascia trasmettere Capo, Manager, Operatore). Scartato: SSE come ponte (una funzione Vercel tenuta aperta costa tempo di esecuzione e si chiude comunque; con più istanze ogni istanza vedrebbe solo le sue scritture).

**Drive.** Su Vercel non ci sono token Google: il link della cartella si salva (id ricavato dal link, migrazione 000300), ma le sottocartelle e l'indice dei materiali li fa un **job `drive_sync`** sul computer di chi ha Drive collegato (decisione 227). L'elenco dei materiali si rilegge anche ogni ora e prima di ogni run (decisione 556). I file non passano mai da Supabase né da Vercel. In locale resta tutto com'è (Drive simulato su disco).

**Decisione 231 — Vercel Hobby è "per uso personale e non commerciale".** HQ Lab è uno strumento interno di un'agenzia: secondo le condizioni di Vercel il piano gratuito potrebbe non coprirlo. Non si cambia il disegno (Next su Node gira anche su Netlify, Cloudflare o su un computer), ma **la scelta è di Giovanni**: restare su Hobby finché è un uso interno e leggero, passare a Pro (20 $/mese) o spostare l'hosting. Annotato in `docs/DOMANDE.md` come domanda aperta.

---

## 2. Login, primo accesso, inviti

**Decisione 217 — Supabase Auth lato server, cookie httpOnly.**

| Pezzo | Come |
|---|---|
| Libreria | `@supabase/ssr` (`createServerClient`) nelle route handler; nel browser **nessun** client di autenticazione |
| Cookie | quelli di `@supabase/ssr` (`sb-<ref>-auth-token`, a pezzi), forzati `HttpOnly; Secure; SameSite=Lax; Path=/`. Il rinnovo del token lo fa la route che lo legge (`getClaims()`/`getUser()` rinfresca e riscrive i cookie sulla risposta): non serve un middleware |
| Link via email | `POST /api/hq/auth/email` → `signInWithOtp({ email, options: { emailRedirectTo: <sito>/auth/confirm } })`. Il modello dell'email in Supabase usa `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=email&email={{ .Email }}` (funziona anche aprendo il link su un altro dispositivo, a differenza del PKCE) e mostra anche il codice `{{ .Token }}` (serve al computer, §10 B4). `GET /auth/confirm` mostra solo una pagina con l'email e il pulsante «Entra» (non apre la sessione: anti login-CSRF e anti scanner della posta, decisione 323); il clic è un `POST /auth/confirm` dalla stessa origine → `verifyOtp({ type: 'email', token_hash })` → cookie → `/workspace`. Nel modello dell'email aggiungi `&email={{ .Email }}`: serve solo a far vedere l'indirizzo nella pagina (la verifica dice poi chi è davvero) |
| Google | `GET /auth/google` → `signInWithOAuth({ provider: 'google', options: { redirectTo: <sito>/auth/callback } })` → 302 a Google; `GET /auth/callback` → `exchangeCodeForSession(code)` (PKCE, verificatore in cookie httpOnly) |
| Uscita | `POST /api/hq/auth/signout` → `signOut()` + cookie azzerati + disiscrizione push (decisione 183) |
| Identità sul server | `getClaims()` (firma verificata con le chiavi JWKS del progetto); in ogni caso PostgREST verifica il JWT a ogni query |
| CSRF | come oggi (`foreignRequest`: solo JSON, stessa origine) + `SameSite=Lax` |
| Token per Realtime | `GET /api/hq/realtime-token` → `{ accessToken, expiresAt }` della sessione (in memoria nel browser, mai in `localStorage`) |

**Google è il metodo principale.** Il servizio email incluso in Supabase manda le email solo agli indirizzi della squadra dell'organizzazione Supabase e con un tetto di poche email all'ora: va bene per Giovanni, non per gli altri. Per i link via email agli altri serve un SMTP proprio (gratuiti: Brevo 300 email/giorno, Resend 3.000/mese con un dominio verificato), impostato da Giovanni nella dashboard (Authentication → Emails → SMTP). Con Google non serve nulla; se Sales Process usa Google Workspace il client OAuth "Interno" ammette solo gli account dell'organizzazione (una lista bianca in più, gratis).

**Decisione 218 — Chi crea un'agenzia: solo il super admin di piattaforma.** Nessuno può crearsi un workspace dall'app aprendo il sito: chi entra senza inviti vede "Nessun workspace: chiedi al Capo di invitarti" e non può scrivere nulla (le RLS non gli danno niente). Il super admin (Giovanni) è una riga di `private.platform_admins`, scritta **solo dall'SQL editor** (§6). `create_workspace` (migrazione 000400) crea l'agenzia e ne fa Capo il super admin stesso (per "Giovanni" e "Sales Process"); `platform_create_workspace` (000800) crea un'agenzia per qualcun altro e ne invita il primo Capo **senza** far entrare il super admin (§8). In tutte e due il catalogo (righe `agents`, tassonomia, template delle cartelle) arriva da `buildWorkspaceCatalog()` del core, la stessa fonte del seed: un'agenzia nuova è uguale a quelle del seed, senza dati demo. Chi crea diventa Capo, che potrebbe scrivere quelle righe comunque: passarle dal server non dà poteri in più. Scartati: i "fondatori" per email (prima versione di questo branch, mai uscita: con più agenzie serve comunque un ruolo di piattaforma) e la creazione libera (un estraneo che conosce l'indirizzo riempirebbe il progetto gratuito).

**Decisione 219 — Inviti senza service-role.** Il Capo scrive email, ruolo e (facoltativo) nome in Team → Invita (`workspace_invites`, RLS: solo il Capo legge, scrive e revoca; autore, date e accettazione li scrive il trigger, non chi inserisce). **Nessuno entra da solo** (decisione 311, che sostituisce l'ingresso automatico `accept_workspace_invites()`, tolto): nella scelta del workspace (e nella pagina di primo accesso, se non hai ancora nessuna agenzia) compare «Inviti in attesa» con Accetta e Rifiuta; `list_my_invites()` dà solo nome dell'agenzia, ruolo, chi invita e scadenza, `accept_workspace_invite(id)` accetta UN invito se l'email **verificata** della sessione (`auth.users.email_confirmed_at`) è quella dell'invito, non è scaduto e l'agenzia è attiva (ruolo e nome dell'invito, o del profilo Google), `decline_workspace_invite(id)` lo rifiuta. Inviti validi 14 giorni (massimo 30), uno aperto per email e workspace, non si invita chi è già membro. **Nessuna email parte da HQ**: la UI mostra "Mandagli l'indirizzo dell'app: entra con Google o con il link via email" (testo da copiare). L'email d'invito automatica con `auth.admin.inviteUserByEmail` richiede la service-role: se servirà, una Edge Function `platform-invite` (decisione 240, dopo).

**Decisione 220 — In produzione la demo è spenta.** `HQ_MODE=supabase` (nuovo valore) accende il server di produzione; il cookie `hq_uid` si ignora (già oggi fuori da `simulated`); la pagina di login non mostra le quattro persone finte (si mostrano solo se `Session.simulated` o con i dati dimostrativi); `seed-demo.sql` non si applica mai (§5); `?dati=fixture` e il pannello della sorgente dati sono ignorati quando è configurato Supabase (`NEXT_PUBLIC_SUPABASE_URL` presente); `hostedDemo` di `next.config.ts` vale solo **senza** Supabase. La voce «Telefono» resta solo per `simulated === true`.

---

## 3. Creare un cliente

**Decisione 221 — "Nuovo cliente" con la RPC `create_client`, uguale in simulazione e in produzione.** Una sola transazione (migrazione `20261220000300_crea_cliente.sql`), chiamata come la persona (`clients.createNew` nei contratti 1.8; PGlite e Supabase usano la stessa RPC).

| Cosa | Regola |
|---|---|
| Chi | Capo o Manager (come la policy di INSERT su `clients`). Il Manager che crea è **assegnato da sé**: altrimenti non potrebbe gestire il cliente appena creato (`can_manage` richiede l'assegnazione). Solo il Capo assegna altre persone (come `client_assignments`). Operatore e Viewer no; il ruolo di servizio no (serve `auth.uid()`) |
| Campi | **nome** (obbligatorio, 1–120); indirizzo/slug (facoltativo: dal nome, minuscolo e senza accenti, `-2`, `-3`… se occupato; scelto e occupato = errore); settore principale (della tassonomia del workspace, confermato, fonte "persona"); note (→ `description`, ≤ 4.000); sito (`https://`); account: Location GHL, ad account / Pagina / Instagram di Meta, **cartella Dropbox** (percorso minuscolo, il perimetro di `docs/IMPORT-E-CONNETTORI.md` §1), al massimo 10, id controllati per tipo; link della cartella Drive; persone assegnate (solo il Capo) |
| Contratto | `NewClientInput` e `CLIENT_ACCOUNT_KINDS` (`contracts/client.ts`), stesse regole del DB (doppia difesa) |
| Feed | `client.created` "<persona> ha creato il cliente <nome>" |

**Decisione 222 — Cosa succede dopo la creazione.**
- **Agenti**: i toggle li crea il trigger `client_default_agents` (decisione 18): accesi Charles Xavier, Victor Stone, Alfred; Zeno e gli altri spenti, si accendono dalla scheda (Capo o Manager assegnato). Funziona perché `create_workspace` crea le righe `agents` (senza, nessun toggle).
- **Chat**: il canale `cliente:<id>` esiste da sé (decisione 99), nessuna riga da creare.
- **Drive**: si salva la cartella radice (`drive_folders`, `is_root`). Le sottocartelle del template: in simulazione subito (`ensureClientFolderStructure` sul Drive simulato, come "Crea struttura" oggi); in produzione un job `drive_sync` `{ action: 'ensure_structure', clientId }` con capacità `google-drive`, che prende un computer di chi può operare sul cliente (pezzo B4). Se nessuno lo prende entro 15 minuti la scheda lo dice ("Collega Drive sul tuo computer e riprova").
- **Classificazione e onboarding**: l'evento `client.created` (già nei contratti) va sul canale privato; le automazioni che lo ascoltano (Alfred #75, Zeno #70) partono dal computer HQ, con «Lavori a orario» acceso in Team (decisione 551). Con un settore scelto da chi crea, la classificazione di Alfred deve proporre solo i secondari (nota per il prompt-engineer).
- **Telegram**: il gruppo si lega dopo, dalla scheda (come oggi).

---

## 4. Variabili d'ambiente

Regole: **nessun segreto nel repository** (`.env.local` è nel `.gitignore`); la chiave service-role **mai** nel browser, **mai** su Vercel, **mai** sui computer: vive solo nei segreti delle Edge Function, dove Supabase la mette da sé; token di Google, Dropbox e degli altri servizi **solo nel portachiavi del computer** o nei connettori del Claude Code della persona, mai nel DB.

### 4.1 Vercel (Project → Settings → Environment Variables, ambiente Production)

| Variabile | Valore | Dove si prende | Tipo |
|---|---|---|---|
| `HQ_MODE` | `supabase` | — | normale |
| `NEXT_PUBLIC_SUPABASE_URL` | `https://<ref>.supabase.co` | Supabase → Project Settings → Data API → Project URL | pubblica (`NEXT_PUBLIC_`, finisce nel browser: è un indirizzo) |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | la **publishable key** `sb_publishable_…` (o la vecchia `anon`) | Supabase → Project Settings → API Keys → Publishable key | pubblica (è fatta per il browser: senza sessione non legge nulla, `anon` non ha privilegi) |
| `HQ_APP_URL` | `https://<progetto>.vercel.app` (o il dominio) | Vercel → Domains | normale · **obbligatoria** con `HQ_MODE=supabase` (decisione 322): serve ai redirect di Auth e ai link nei messaggi; senza, il server risponde 503 («manca HQ_APP_URL») e gli accessi vanno alla pagina di configurazione, mai a indirizzi presi dalla richiesta |
| `NEXT_PUBLIC_HQ_COMPUTER_DOWNLOAD_URL` | indirizzo `https` dell'installer del computer per Windows | dove l'hai pubblicato (per esempio la release su GitHub) | pubblica · facoltativa (decisione 351): senza, la pagina «Collega Claude» mostra il pulsante spento con «L'installer non è ancora pubblicato»; si legge alla build: dopo averla cambiata serve un nuovo deploy |
| `NEXT_PUBLIC_VAPID_PUBLIC_KEY` | chiave pubblica VAPID | `pnpm --filter @hq/web push:keys` sul computer | pubblica · **dopo** (push, §11) |

Se per sbaglio `NEXT_PUBLIC_SUPABASE_ANON_KEY` contiene una chiave segreta (JWT con `role: service_role` o prefisso `sb_secret_`) **la build fallisce** con un messaggio chiaro (decisione 324): ruota quella chiave dalla dashboard di Supabase se è già stata usata in un deploy. Non vanno su Vercel: `SUPABASE_SERVICE_ROLE_KEY` / `sb_secret_…`, `VAPID_PRIVATE_KEY`, `TELEGRAM_BOT_TOKEN`, i segreti di Google. Nessuna variabile "Sensitive" serve in questa fase (le due pubbliche non sono segreti); se un domani si aggiunge un segreto a Vercel va segnato **Sensitive** (non si rilegge dalla dashboard) e motivato con una decisione. `NEXT_PUBLIC_HQ_DATA` **non** va impostata (sarebbe la demo).

### 4.2 Computer che fa girare gli agenti (`apps/web/.env.local`, oppure `.env.local` alla radice per `pnpm hq:computer`)

**Via consigliata: il comando `irm <HQ_APP_URL>/collega.ps1?agenzia=<slug> | iex`** (decisioni 358-363), da PowerShell normale: controlla Claude Code, Node >= 24, Git e pnpm (se manca qualcosa stampa i `winget install` e si ferma), clona o aggiorna il repository pubblico in `%USERPROFILE%\hq-lab`, scrive `.env.local` con `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `HQ_APP_URL` (le altre righe restano), installa le dipendenze, fa l'accesso con Google e mette in Esecuzione automatica l'**icona di HQ Lab** (`scripts/windows/hq-tray.ps1` del repository, decisioni 372-375): fa girare il computer senza finestra, lo riavvia se si ferma e si chiude da **icona → Esci** (log in `%LOCALAPPDATA%\hq-lab\computer.log`). La route `/collega.ps1` serve solo i tre valori pubblici di §4.1 e risponde 500 se la chiave "pubblica" è una service-role. Le variabili sotto si possono anche scrivere a mano.

| Variabile | Valore | Note |
|---|---|---|
| `SUPABASE_URL` | come sopra | anche `NEXT_PUBLIC_SUPABASE_URL` è letta (`supabaseConfigFromEnv`, già scritta) |
| `SUPABASE_ANON_KEY` | publishable key | il runner rifiuta una chiave service-role (già oggi) |
| `HQ_APP_URL` | indirizzo dell'app su Vercel | link "Apri in Live" |
| `HQ_CLAUDE_BIN` | facoltativo, percorso di `claude` | già oggi |
| `HQ_TRANSCRIBER`, `HQ_WHISPER_BIN`, `HQ_WHISPER_MODEL`, `HQ_FFMPEG_BIN` | facoltativi (vocali) | come oggi (`docs/guide/telegram-bot.md`) |
| `HQ_GOOGLE_OAUTH_CLIENT_ID`, `HQ_GOOGLE_OAUTH_CLIENT_SECRET` | **ripiego**: client OAuth **desktop** per Drive, usato solo se l'agenzia non ne ha uno suo | Google Cloud → Credentials (per le app desktop il "secret" non è riservato: `packages/drive/src/oauth.ts`). Il client vero lo configura il **Capo di ogni agenzia** in Team e workspace → Google Drive (decisioni 364-371, `docs/guide/google-drive-agenzia.md`) |

La **sessione Supabase** della persona (token di rinnovo) e i **token di Drive e Dropbox** stanno nel portachiavi di sistema (`@napi-rs/keyring`, già usato per Drive: servizi `hq-lab/supabase-session`, `hq-lab/google-drive`), mai in un file.

#### Agenzie abilitate sul computer e collegamenti per agenzia

Un computer lavora **solo per le agenzie abilitate a mano**: essere membro di un'agenzia non basta, e un'agenzia nuova (o un invito nuovo) non parte da sola. La scelta sta in un file locale senza segreti (`~/.hq-lab/computer.json`, o il percorso in `HQ_COMPUTER_CONFIG`); i token restano nel portachiavi.

```
pnpm hq:computer login [email] [--agenzia <slug>]   # al primo accesso chiede quale agenzia abilitare (solo quella)
pnpm hq:computer agenzie                            # elenco con lo stato: abilitata o NON abilitata
pnpm hq:computer abilita <slug>                     # abilita (poi riavvia il computer acceso)
pnpm hq:computer disabilita <slug>                  # toglie: niente più job lì
pnpm hq:computer drive login --agenzia <slug>       # collega il Google Drive DI QUELL'agenzia (un collegamento per agenzia)
pnpm hq:computer drive logout --agenzia <slug>      # lo scollega
pnpm hq:computer drive stato [--agenzia <slug>]     # collegato, da collegare o non configurato (per agenzia)
```

- Se sei in un'agenzia non abilitata, il computer lo dice una volta all'avvio e non prende job lì (nessuna riga `devices`, nessun Worker).
- Se il computer serve più di un'agenzia, all'avvio scrive: "questo computer lavora per X e Y: i collegamenti Drive e GHL sono separati per agenzia".
- **Il client Google è per agenzia** (decisioni 364-371): `drive login --agenzia <slug>` e il Drive del computer usano il client che il Capo ha configurato per quell'agenzia (RPC `get_workspace_drive_client`, solo per chi opera); `.env.local` resta come ripiego se l'agenzia non ne ha. Senza né l'uno né l'altro: "Il Capo deve configurare Google Drive dell'agenzia in Impostazioni". Un token si rinnova solo con il client che l'ha emesso: se il Capo cambia il client, ognuno riavvia il computer e rifà `drive login`. I valori del client non finiscono mai in log, chat né `connector_status`; la spia `google-drive` dice solo collegato / scaduto / da collegare / "il Capo deve configurare Google Drive".
- Il token di Drive si salva nel portachiavi con account = id dell'agenzia. Un vecchio token unico (`default`) si usa solo se il computer serve **una** agenzia, e viene migrato sotto il suo id; con più agenzie non si usa: rifai `drive login --agenzia <slug>` per ciascuna. Dropbox, quando sarà acceso, seguirà la stessa regola.
- **Limite**: i connettori di Claude Code (GHL, Gmail, Meta Ads…, il piano della persona) sono della persona e non si possono separare per agenzia. L'unica difesa è che i job di un'agenzia girino solo se quell'agenzia è abilitata su quel computer. Chi lavora per due agenzie con lo stesso account GHL/Gmail sa che il connettore è uno.
- L'inventario (skill, plugin, server MCP) arriva a ogni agenzia ridotto a ciò che chiedono i manifest degli agenti, più un conteggio "altri N" senza nomi.

### 4.3 Segreti delle Edge Function (Supabase → Edge Functions → Secrets; tutto **dopo**, §11)

| Segreto | Da dove | Note |
|---|---|---|
| `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_DB_URL` | li mette Supabase da sé | l'unico posto dove la service-role è usata (bot, push, inviti) |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_BOT_USERNAME`, `TELEGRAM_WEBHOOK_SECRET`, `TELEGRAM_OUTBOX_SECRET`, `HQ_APP_URL` | BotFather; segreti casuali generati da Giovanni | `docs/TELEGRAM.md` §12.2 |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | `pnpm --filter @hq/web push:keys` | notifiche push |

### 4.4 Supabase Auth (dashboard, non variabili)

Authentication → URL Configuration: **Site URL** = indirizzo Vercel; **Redirect URLs** = `https://<app>/**`, `http://127.0.0.1:3100/**` (sviluppo), `http://127.0.0.1:53682/**` (login del computer, porta fissa di `pnpm hq:computer`). Providers: Email (magic link) e Google (client id e secret del client OAuth **Web** creato in Google Cloud con redirect `https://<ref>.supabase.co/auth/v1/callback`).

---

## 5. Messa in onda dello schema

**Decisione 225 — Due strade, mai i seed.**

1. **SQL editor (consigliata, niente da installare)**: `pnpm db:bundle` genera `supabase/dist/schema.sql` (fuori da git: `dist/` è nel `.gitignore`): tutte le migrazioni in ordine, in **una transazione**, e la registrazione di ognuna in `supabase_migrations.schema_migrations` (la tabella della Supabase CLI: un domani `supabase db push` saprà che ci sono già). Rifiuta di partire se una delle migrazioni è già registrata. Per gli aggiornamenti: `pnpm db:bundle --da <prima versione nuova>` (rifiuta se manca la precedente). Giovanni lo apre, copia tutto, lo incolla in Supabase → SQL Editor → Run.
2. **Supabase CLI**: `supabase login`, `supabase link --project-ref <ref>`, `supabase db push` (se la CLI chiede `supabase/config.toml`, `supabase init` senza toccare nient'altro). **Mai `--include-seed`** e mai `supabase db reset` sul progetto: `seed.sql` crea i workspace e il cliente finti, `seed-demo.sql` le persone finte.

**Seed di produzione: nessuno.** Il catalogo degli agenti e delle automazioni non è nel DB come tabella: le righe `agents` le crea `create_workspace` dal codice del deploy, i manifest completi e le versioni dei prompt li scrive il computer del Capo (`AgentRegistry.sync`, solo Capo), le automazioni vivono nei manifest. L'unica riga a mano è il super admin (§6, passo 5). Tolti i dati demo resta comunque disponibile la demo locale (`HQ_MODE=simulated`).

**Realtime privato**: Supabase → Realtime → Settings → disattivare **"Allow public access"** (decisione 137): solo i canali autorizzati dalle policy di `realtime.messages`.

**Storage privato**: la migrazione crea i bucket `telegram-voice` (vocali) e `hq-import` (storico caricato dall'app, 50 MB per file) con `public = false` e le policy; in Storage → Buckets si controlla che siano entrambi "Private".

**Decisione 226 — pg_cron per i job senza computer.** La migrazione 000400 accende `pg_cron` (se disponibile) e programma ogni 5 minuti `expire_unclaimed_jobs` per tutti i workspace (chiamata senza persona: chiude i job di ogni cliente, decisione 79). Dal 23/12/2026 i lavori nati da un ok aspettano 3 giorni invece di 15 minuti (decisione 561). Chat, push e Telegram del "lavoro non partito" (decisione 197) restano del runtime: in produzione la riga di chat la scriverà il runner del Capo quando è acceso, il feed e il gruppo Telegram (trigger) arrivano subito. Se `pg_cron` non si accende da SQL, si accende da Integrations → Cron e si rilancia solo quel blocco.

---

## 6. Passi di Giovanni, in ordine

Claude **non** entra negli account di Giovanni, non legge e non scrive chiavi, token o password, non crea progetti né preme pulsanti nelle dashboard: prepara file, comandi e controlli, e spiega cosa incollare dove. Giovanni crea gli account e tiene le chiavi.

| # | Passo | Chi | Cosa può fare Claude |
|---|---|---|---|
| 1 | Supabase → New project, regione **Central EU (Frankfurt)**, password del DB in un gestore di password | Giovanni | niente (spiega le opzioni) |
| 2 | Copiare Project URL e **Publishable key** (mai la secret) | Giovanni | dire dove sono |
| 3 | `pnpm db:bundle` e incollare `supabase/dist/schema.sql` nell'SQL editor → Run | Giovanni (il comando lo può lanciare Claude in locale) | generare il file, controllare che non ci siano dati demo |
| 4 | Auth: URL del sito e redirect (§4.4); provider Google (client OAuth **Web** in Google Cloud); modello dell'email con `token_hash` e `{{ .Token }}`; SMTP se servono link agli altri | Giovanni | scrivere il testo del modello, l'elenco dei redirect |
| 5 | Primo accesso all'app (dopo il passo 7), poi nell'SQL editor (una volta sola, con la tua email): `insert into private.platform_admins (user_id) select id from auth.users where email = '<la tua email>';` (la stessa riga la stampa in fondo `pnpm db:bundle`) | Giovanni | preparare la riga |
| 6 | Realtime: "Allow public access" spento; Storage: bucket privati; Cron acceso | Giovanni | lista di controllo |
| 7 | Vercel → Environment Variables (§4.1) → Redeploy | Giovanni | lista di controllo |
| 8 | Entrare nell'app, **Agenzie** → creare "Sales Process" e "Giovanni" (diventa Capo di entrambe), oppure per un'agenzia di altri: crea e invita il Capo (che dovrà **accettare** l'invito dalla scelta del workspace) | Giovanni | — |
| 9 | Clienti → **Nuovo cliente** (il primo cliente vero; **Rileva account da GHL e Meta** cerca Location e ad account con i tuoi connettori, in sola lettura, decisioni 390-397), Team → invitare Filippo e Michele (ognuno accetta il proprio invito dopo l'accesso) | Giovanni | — |
| 10 | Sul computer: `git pull`, `pnpm install`, `.env.local` (§4.2), `pnpm hq:computer login` (Google nel browser; scegli l'agenzia da abilitare, §4.2), `pnpm hq:computer` (resta acceso). Il computer del Capo per primo: installa manifest e prompt | Giovanni | lanciare i comandi in locale se Giovanni lo chiede, mai inserire le credenziali |
| 10b | Per ogni agenzia, il **Capo** crea il progetto Google Cloud **Interno** nel Workspace dell'agenzia e incolla ID client e secret in Team e workspace → Google Drive (`docs/guide/google-drive-agenzia.md`); prima serve la migrazione `20261220002000` (`pnpm db:bundle --da 20261220002000`) | Giovanni / ogni Capo | guida passo passo nell'app e in `docs/guide/` |
| 11 | Collegare Drive per agenzia (`pnpm hq:computer drive login --agenzia <slug>`, o la domanda S/N del comando unico; e Dropbox), accendere un agente sul cliente, prima run in bozza | Giovanni | guidare, leggere i log |

---

## 7. Ogni persona collega le sue cose; a chi va un job

**Drive, per agenzia (decisioni 364-371).** Il client OAuth Google "App desktop" è **uno per agenzia** (progetto "Interno" nel Workspace dell'agenzia: gratuito, senza verifica, senza scadenza a 7 giorni). Lo scrive solo il Capo (`set_workspace_drive_client`, registro "Il Capo ha configurato Google Drive"); tutti i membri vedono "configurato sì/no" e l'ID mascherato; i valori interi li dà solo `get_workspace_drive_client` al computer di chi opera (mai il Viewer), solo per la propria agenzia. I token Google restano nel portachiavi di ogni computer: HQ conserva solo il client (non riservato per Google, ma protetto: tabella senza privilegi né policy).

**Decisione 229 — Nessun connettore condiviso con token centrali.** Ogni persona collega sul **proprio** computer, nel **proprio** Claude Code e con il **proprio** piano Claude, i connettori che usa (GHL, Meta, Gmail, Drive, Dropbox, ElevenLabs…). HQ non conserva token di nessun servizio: verifica che i connettori ci siano (`claude mcp list`, spie di Victor Stone in `connector_status`, per persona e computer). `ownership: "agency"` nel registro (ElevenLabs, Higgsfield, MuAPI) vuol dire solo "account atteso dell'agenzia": ognuno lo collega comunque nel proprio Claude Code, e la spia diventa gialla se ha collegato un altro account (`expectedAgencyAccounts`). È già così; lo si scrive qui perché in produzione nulla cambia.

**Come si sceglie il computer** (già oggi nel claim, decisioni 19, 130, 174–176):
1. il job dichiara le capacità richieste (`required_capabilities`: `claude` + i connettori obbligatori dell'automazione) e, se serve, una persona (`target_user_id`, es. la casella Gmail o l'import dello storico) o un computer (`target_device_id`);
2. un lancio manuale dall'app va al **computer di chi lancia** (la run porta il suo nome, come vogliono le RLS di `runs`); se quel computer non ha i connettori, il lancio è bloccato prima con il motivo ("Collega Meta Ads sul tuo computer"), come oggi (`launchBlockers`);
3. un job programmato (`schedule`) va al **computer preferito** del workspace se è acceso e idoneo, altrimenti al primo computer idoneo che chiede lavoro;
4. "idoneo" = computer acceso (battito negli ultimi 120 s), persona che **può operare sul cliente** (Capo, o Manager/Operatore assegnato; mai Viewer), tutte le capacità richieste; tra più idonei vince il primo che chiama `claim_job` (ordine per priorità e ora; `SKIP LOCKED`, mai due volte);
5. se nessuno idoneo è acceso entro 15 minuti (3 giorni per ciò che è stato approvato, decisione 561) il job si chiude con `needs_device` e il motivo leggibile (decisioni 79, 197–199: "nessun computer di una persona che può lavorare su questo cliente è acceso" oppure "nessun computer con i connettori richiesti"), con la riga in chat, il feed, la push e l'esito su Telegram.

**Pagina Connessioni** (pezzo F5): per ogni persona e computer cosa è collegato e con che stato (mai token, mai account completi: etichetta e spia); per il cliente scelto, per ogni agente acceso, **chi della squadra può eseguirlo**: "Per lanciare Kai (Tony Stark) su Pizzeria Ancora serve qualcuno assegnato con Meta Ads collegato: Socio (spento da 2 ore)". Si calcola con le stesse regole del claim (`private.job_eligible_device_online` e `can_operate_as`) da `devices`, `connector_status`, `client_assignments`, `members`; nessuna tabella nuova.


**Aggiornare i connettori (decisioni 376-381).** Il computer ricontrolla i connettori del tuo Claude Code all'avvio e poi ogni 15 minuti (`HQ_HEALTH_EVERY_MIN` in `.env.local` per cambiarlo, minimo 5). A mano: pulsante **Aggiorna i connettori** in «Collega Claude» e in «Connessioni» (scheda «Persone e computer», la tua riga: accoda un `health_check` senza `connectorId`, uno solo alla volta per il tuo computer), oppure voce **Aggiorna i connettori** dell'icona (file segnale `%LOCALAPPDATA%\hq-lab\aggiorna-connettori`, controllato ogni 10 secondi). All'apertura di quelle due pagine il controllo parte da solo se l'ultimo ha più di 10 minuti. Meta Ads ufficiale (`claude.ai META` o `claude.ai https://mcp.facebook.com/ads`) è riconosciuto dal registro; le sue scritture `ads_*` non si eseguono da una run.

---

## 8. Agenzie isolate e super admin di piattaforma

Richiesta di Giovanni: ogni agenzia è un ambiente separato ("Giovanni" con i suoi clienti, "Sales Process" con i suoi); un super admin di piattaforma crea e sospende le agenzie.

**Decisione 232 — Un'agenzia è un workspace; l'isolamento è delle RLS, verificato tabella per tabella.** Controllo fatto su tutte le tabelle pubbliche (test `packages/db/test/agenzie-isolate.test.ts`):
- tutte hanno le RLS; tutte tranne quattro hanno `workspace_id` e le policy di lettura passano da `my_workspace_ids`, ruoli o persona (nessuna policy aperta: verificato per testo);
- le tabelle **senza** `workspace_id` sono volute e per persona: `workspaces` (si vedono solo le proprie), `push_subscriptions` e `push_preferences` (il telefono è di chi lo tiene: il notificatore rilegge a ogni invio che il destinatario sia membro del workspace dell'evento, decisione 183), `platform_audit` (solo il super admin);
- le tabelle solo del server (`telegram_actions`, `telegram_link_codes`, `telegram_outbox`, `telegram_status_messages`, `chat_reply_claims`, `private.*`) non sono leggibili dalle persone;
- un membro di A (Manager, Operatore, Viewer) non legge **nessuna riga** di B in nessuna tabella, non scrive in B (clienti, chat, job), non riceve né trasmette sul canale Realtime di B; il computer di Giovanni ha **una riga `devices` per agenzia** e `claim_job` dà a ogni riga solo i job del suo workspace; la riga del computer di un altro non si usa.

**Buchi trovati e chiusi (decisione 236, migrazione 000800).** Le colonne con una chiave semplice verso computer, job, run e versioni dei prompt (decisione 16: "per computer e versioni del prompt bastano chiavi semplici") potevano puntare a un oggetto di un altro workspace: `workspace_settings.preferred_device_id`, `agents.active_prompt_version_id` (un Capo di A poteva rendere "attivo" in A il prompt di B: il runner di chi è in entrambe lo avrebbe letto), `job_queue.target_device_id/claimed_by/run_id`, `runs.device_id/job_id/prompt_version_id`, `connector_status.device_id`, `presence.device_id`, `client_imports.job_id`, `telegram_order_proposals.job_id/transcription_job_id`, `voice_dictations.job_id`. Ora un trigger unico (`private.same_workspace_refs`) rifiuta il riferimento, anche a chi è Capo di entrambe.

**Verifiche sul resto (nessun buco, solo da sapere):** catalogo agenti, prompt, lezioni di Alfred, feedback, costi e memoria sono per workspace; le cartelle temporanee del runner sono per run (`hq-run-*`, cancellate a fine run, decisione 136) e la run riceve solo il contesto del suo job; il bot Telegram è uno solo ma ogni gruppo è legato a un cliente di **un** workspace (`telegram_groups.workspace_id`), il collegamento di una persona è per workspace (`telegram_user_links` ha chiave `(workspace_id, user_id)`), i pulsanti portano il token della loro proposta e `private.telegram_claim` ricontrolla persona e ruolo nel workspace del gruppo.

**Decisione 233 — Super admin: ruolo di piattaforma separato.** Non è un ruolo del workspace e nessun Capo lo può dare: è una riga di `private.platform_admins`, scritta solo dall'SQL editor (nessuna policy, nessun privilegio per `authenticated`: un Capo che ci prova riceve "permission denied", test). Scartata la variabile d'ambiente su Vercel: sarebbe una seconda fonte che il DB non vede (le RLS non possono leggerla) e per scriverla nel DB servirebbe la service-role.

**Decisione 234 — Il super admin vede solo dati di servizio.** `platform_list_workspaces()`: nome, indirizzo, stato, data, membri, clienti, inviti aperti, email dei Capi, ultimo accesso dei membri, ultima attività, computer accesi, "sei membro". **Nessun** dato di lavoro (clienti per nome, memoria, bozze, chat, costi) di un'agenzia di cui non è membro: le RLS restano quelle dei membri (test: il super admin non legge nessuna riga di B). Se gli serve entrare (assistenza), `platform_join_workspace(ws, ruolo)` lo fa membro **esplicito**, scritto nel registro e nel feed dell'agenzia ("Il gestore della piattaforma è entrato come Viewer"); `platform_leave_workspace` lo toglie. Motivo: Giovanni è anche Capo di due agenzie; se il super admin vedesse tutto, ogni agenzia di altri dovrebbe fidarsi di un accesso invisibile.

**Decisione 235 — Sospendere un'agenzia: un solo interruttore.** `workspaces.status = 'suspended'`: `my_workspace_ids`, `role_in` e `role_of` contano solo le agenzie attive, quindi in un colpo si fermano letture, scritture, claim dei job, canale Realtime, bot Telegram e RPC (tutte passano da lì). I membri vedono "Agenzia sospesa: <motivo>" (`my_suspended_workspaces()`); i dati restano; `platform_set_workspace_status(ws, 'active')` riattiva. Ogni azione del super admin finisce in `platform_audit` (solo lui lo legge) e nel feed dell'agenzia.

**Decisione 240 — Primo Capo di un'agenzia di altri.** `platform_create_workspace(nome, indirizzo, catalogo, email del Capo)` crea l'agenzia e l'invito `capo` (decisione 219). L'email d'invito automatica (Supabase `inviteUserByEmail`) richiede la service-role: Edge Function `platform-invite` che verifica con il JWT del chiamante `am_i_platform_admin()` e solo allora chiama Auth Admin; fino ad allora il super admin manda l'indirizzo dell'app a mano. Pagina **Agenzie** visibile solo se `am_i_platform_admin()` (la barriera vera sono le RPC).

**Dopo la revisione di produzione** (decisioni 311-321): il Capo invitato da un super admin **accetta** l'invito (nessun ingresso automatico); un Capo non cambia `status` e `suspended_*` con un `UPDATE` (solo `platform_set_workspace_status`, che scrive il registro); una Location GHL, una cartella Drive o Dropbox, un account Meta si agganciano a **un solo** cliente in tutto il database (errore senza dire di chi); `drive_sync` si accoda solo con `enqueue_drive_sync`; il computer di un collega si vede intero solo da proprietario e Capo.

Una persona in più agenzie (Giovanni Capo in entrambe) passa dall'una all'altra con il selettore esistente; il suo computer lavora per entrambe con due righe `devices` (una per workspace) e due worker nello stesso processo, ognuno con il proprio `workspaceId`.

---

## 9. Memoria nel cloud, niente memoria sul computer

Richiesta di Giovanni: chi lavora sullo stesso cliente condivide la stessa memoria, nel software, isolata per agenzia.

**Decisione 230 — Dove vive ogni memoria in produzione.**

| Memoria | Dove | Chi scrive | Chi legge |
|---|---|---|---|
| Voci di `hq-memory` (cliente, settore, squadra, agente) | `memory_entries` (+ `memory_links`), Supabase | agenti tramite il runner (consegna `memoryWrites`) e l'MCP `hq-memory`, con la sessione della persona del computer | vedi decisione 237 |
| Lezioni di Alfred | `lessons` | Alfred (proposte), il Capo (decide) | membri dell'agenzia |
| Feedback sulle bozze (approvata, modificata con il diff, rifiutata, voto) | `feedback`, `drafts.diff` | chi decide | membri |
| Versioni dei prompt | `prompt_versions` | computer del Capo (`registry.sync`), Alfred (proposte) | membri |
| Glossario di Ada, preferenze del cliente | voci di memoria (cliente/agente) | agenti | come la memoria |
| Playbook di settore | nel repository (`playbooks/`), uguali per tutti; le lezioni promosse diventano memoria di settore | prompt-engineer, Alfred | tutti |
| Storico importato | memoria con tag `storico:<id>` e `origine:storico` + file su Drive/Dropbox del cliente | job dell'import | come la memoria; i nomi dei file solo Capo e Manager assegnato |
| Output delle run | `runs.output`, `run_events`, bozze; i file su Drive del cliente | runner | membri (file: chi ha accesso alla cartella) |
| Chat della squadra | `chat_messages` | persone, agenti, sistema | membri; canali dei clienti come i clienti |

Il runner di ogni computer legge e scrive **sempre** con la sessione della sua persona: l'MCP `hq-memory` del runner usa lo stesso `SupabaseDataStore` del runner (RLS), mai una connessione propria né la service-role. Le RLS di scrittura c'erano già (`can_operate` sul cliente).

**Decisione 237 — Chi vede quale memoria (cambia la 17 solo per la memoria).** La memoria **del cliente** (`memory_entries.client_id` non nullo) la leggono il Capo e le persone **assegnate al cliente** (qualunque ruolo); la memoria di squadra, di settore e degli agenti tutti i membri. Prima la leggevano tutti i membri: con lo storico importato dentro (dati di persone, preferenze riservate) era troppo largo. Run, bozze, chat e il resto restano leggibili da tutti i membri (decisione 17): restringerli cambierebbe tutta la UI. Note personali: non esistono e non si aggiungono ora. Test: due persone assegnate vedono le stesse voci; un Operatore non assegnato e un Viewer non assegnato no; l'altra agenzia mai; anche la ricerca (`search_memory`, `security invoker`) segue le stesse regole.

**Sul computer non resta memoria del lavoro.**
- Il runner crea per ogni run una cartella `hq-run-*` (0700) per system prompt e impostazioni e la cancella a fine run (decisioni 112, 113, 136).
- **Buco trovato**: oggi il runner lancia Claude Code con la cartella di lavoro del processo (`cwd` del Runner = `process.cwd()`, cioè il repository). Claude Code tiene per ogni cartella la cronologia delle sessioni e la sua **memoria automatica** in `~/.claude/projects/<cartella>/` (in questo stesso repository esiste già una memoria automatica di sviluppo): una run potrebbe leggerla come contesto e scriverci dati del cliente, che resterebbero sul computer. In produzione (pezzo B4): `cwd` = la cartella della run (`hq-run-*`); memoria automatica spenta nelle impostazioni passate con `--settings` e, se la versione lo permette, sessione non salvata su disco (flag da verificare con `claude --help` sulla versione minima, come per la decisione 112); a fine run il runner cancella anche `~/.claude/projects/<cartella della run codificata>/`. Un test del runner verifica gli argomenti e la pulizia; dal vivo si controlla che l'evento `init` non mostri file di memoria.
- `~/.claude/CLAUDE.md` della persona resta caricato (serve la sorgente `user` per i connettori, decisione 63): è un limite noto, da tenere senza dati di clienti.

**Offline e scritture contemporanee.** Senza rete il runner non prende job (il claim è nel DB) e una run in corso fallisce alla prima scrittura: nessuna coda locale, nessuna copia che si separa (scelta: una sola fonte). Le voci di memoria non si modificano in due: si aggiungono (append) e si archiviano; le bozze hanno il lock morbido e il controllo `expectedUpdatedAt` ("cambiata nel frattempo", decisione 135); le lezioni hanno la macchina a stati. Due agenti che scrivono la stessa cosa creano due voci: le unisce Alfred (lezioni notturne).

**Migrare la memoria della simulazione.** Non serve: in simulazione c'è solo il cliente finto. Se Giovanni ha lavorato in locale su un cliente vero, si esporta con uno script (`pnpm --filter @hq/db export:memoria --cliente <slug>` → JSON) e si reimporta come **storico** (`docs/IMPORT-E-CONNETTORI.md` §2), così passa da classificazione, tag e cancellazione come ogni altro storico (pezzo B8, solo se richiesto).

---

## 10. Piano di implementazione

Pezzi assegnabili in parallelo: ognuno ha i suoi file. Dove due pezzi toccano lo stesso file è scritto chi lo possiede. Dropbox, storico e Skill: `docs/IMPORT-E-CONNETTORI.md` §6 (B5–B7, F6–F8); browser: `docs/BROWSER.md` §7 (B10, F10).

### Backend

**B1 · Server di produzione** (owner di `apps/web/server/service.ts`, `rpc-args.ts`, `backend.ts`)
- `apps/web/server/service-runtime.ts`: interfaccia `ServiceRuntime` (decisione 215); `runtime.ts` la implementa (nessun cambio di comportamento).
- `service.ts`: `gw` di tipo `Gateway`; `getSession` e `listMemberships` come la persona (niente `rt.gateway(null)`), nessun `acceptMyInvites` in `getSession` (decisione 311: `listMyInvites`, `acceptInvite`, `declineInvite`), `Session.simulated` dal runtime; metodi nuovi `createClient`, `createWorkspace`, `listInvites`/`revokeInvite` (dentro `getTeam`: `TeamSnapshot.invites`), `inviteMember` vero (oggi "blocked"), `Session.platformAdmin` (da `am_i_platform_admin()`); i metodi delle agenzie li scrive B9 in un file suo e qui c'è solo l'instradamento; `saveAgentOptions`/`getOptions` su `agents.get/setWorkspaceOptions`; `createDriveStructure` → `rt.driveStructure`; `testConnector` in produzione → job `health_check` sul mio computer; `stopRun` → `jobs.cancel` (il computer lo vede con `heartbeat_jobs`); metodi del telefono simulato e della dettatura "blocked" fuori da `simulated`.
- `rpc-args.ts`: tuple Zod dei metodi nuovi (`NewClientInput` meno `workspaceId`, `NewWorkspaceInput`, `NewWorkspaceInvite`).
- Test: `service.test.ts` (crea cliente come Capo/Manager/Operatore, inviti, opzioni dal DB) sul runtime simulato.

**B2 · Runtime Supabase e route di produzione** (owner di `apps/web/server/prod/**`, `apps/web/src/server-loader.ts`, `apps/web/src/app/api/**`, `apps/web/src/app/auth/**`)
- `server/prod/supabase-runtime.ts`: `SupabaseServiceRuntime` per richiesta (client `@supabase/ssr` con i cookie della richiesta, `SupabaseDataStore`, `AgentLauncher` con i manifest impacchettati, `notify` = broadcast REST come la persona, `driveStructure` = job `drive_sync`).
- `server/prod/backend.ts`: `handleRpc`, `handleRealtimeToken`, `handleAuth*` (§2), stessi controlli di origine e JSON.
- `server-loader.ts`: con `HQ_MODE=supabase` usa `server/prod` (import statico), con `simulated` il caricamento attuale, altrimenti 503 come oggi.
- Route nuove: `app/auth/confirm/route.ts`, `app/auth/callback/route.ts`, `app/auth/google/route.ts`, `app/api/hq/auth/email/route.ts`, `app/api/hq/auth/signout/route.ts`, `app/api/hq/realtime-token/route.ts`; `events` risponde 404 in produzione.
- `scripts/sync-assets.mjs` → anche `server/generated/agent-manifests.full.json`.
- Dipendenze: `@supabase/ssr` in `apps/web`; `@hq/db` con un'uscita `./supabase` (solo store e gateway, senza migrazioni, seed né PGlite).
- Test: grafo degli import di `server/prod` senza PGlite/`runtime.ts`; route di auth con un client finto (cookie httpOnly, `token_hash`, PKCE, errori); `handleRpc` con un JWT finto (rifiuto senza sessione, nessuna service-role accettata); `HQ_MODE` assente = 503.

**B3 · Schema e strumenti del DB** (owner di `packages/db/**`, `supabase/**`) — fatto in questo branch: migrazioni 000300–000800, contratti 1.8, store, `pnpm db:bundle`, test. Da aggiungere solo se richiesto: `export:memoria` (§9).

**B4 · Runner del computer** (owner di `packages/runtime/src/computer/**`, nuovo script `hq:computer` alla radice)
- `login`: Google con callback su `127.0.0.1:53682` (PKCE, `exchangeCodeForSession`) o codice via email (`verifyOtp` con il `{{ .Token }}`); sessione nel portachiavi; `logout`.
- avvio: per ogni workspace della persona (attivo) una riga `devices` (upsert, `machine_id` stabile), un `Worker` con `createLocalRuntime` sul `SupabaseDataStore` della persona, battito, `registry.sync` solo se Capo (gli altri leggono prompt e manifest dal DB), ponte Realtime privato, pulizia delle cartelle temporanee.
- handler nuovi: `drive_sync` (`ensure_structure`, indicizzazione materiali), `health_check` (spie in `connector_status`).
- isolamento delle run (decisione 230): `cwd` per run, memoria automatica spenta, cronologia non salvata o cancellata.
- Test: login con un Auth finto, due workspace con due righe `devices`, nessun job di un workspace preso dalla riga dell'altro, argomenti di Claude Code e pulizia di `~/.claude/projects/<run>`.

### Frontend

**F1 · Login e sessione** (owner di `apps/web/src/app/login/**`, `apps/web/src/app/workspace/**`, `apps/web/src/lib/app-context.tsx`)
- Login: pulsante Google e campo email ("ti mando un link"), stato "controlla la posta"; persone demo solo con `session.simulated` o dati dimostrativi; errori di `/auth/confirm` leggibili.
- Scelta del workspace: "Nessun workspace: chiedi al Capo di invitarti" con l'email con cui si è entrati, e «Inviti in attesa» con Accetta/Rifiuta (decisione 311); agenzie sospese con il motivo.
- `DataSource`: `signIn` restituisce `{ kind: 'session' } | { kind: 'email_sent' } | { kind: 'redirect', url }` (tipo in `src/data/types.ts`, owner F1); `FixtureDataSource` invariato nel comportamento.

**F2 · Tempo reale in produzione** (owner di `apps/web/src/data/backend-source.ts`, nuovo `src/data/realtime-topics.ts`, `src/data/provider.tsx`, `next.config.ts`)
- `BackendDataSource`: con Supabase configurato, `subscribe` usa `postgres_changes` + canale privato (token da `/api/hq/realtime-token`, rinnovo), `subscribeRunEvents` su `run_events`; con la simulazione SSE come oggi.
- `realtime-topics.ts`: tabella → argomenti, con test.
- `provider.tsx`/`next.config.ts`: niente `?dati=fixture` né demo automatica con Supabase configurato (decisione 220).

**F3 · Nuovo cliente** (owner di `apps/web/src/app/(app)/clienti/**`, nuovo `src/components/client-form.tsx`)
- Pulsante "Nuovo cliente" solo per Capo e Manager; modulo con i campi del §3 (account per tipo con l'aiuto "dove trovo l'id", settore a tendina dalla tassonomia, assegnazioni solo per il Capo); errori del DB tradotti; dopo: vai alla scheda, avviso "struttura Drive in coda" in produzione.
- `FixtureDataSource.createClient` (owner F3 per quel metodo) e test del modulo.

**F4 · Team e inviti** (owner di `apps/web/src/app/(app)/team/**`, `src/components/nav.ts`)
- Team: invita (email, ruolo, nome), inviti aperti con revoca, testo da copiare per la persona invitata.
- `nav.ts`: voci "Agenzie" (solo `session.platformAdmin`) e "Skill" (tutti), per conto di F9 e F7.

**F5 · Connessioni per persona e per cliente** (owner di `apps/web/src/app/(app)/connessioni/**`)
- Vista per persona/computer (spie e stato, mai token) e "chi può eseguire cosa" per il cliente scelto (§7); i dati arrivano da un metodo nuovo `getConnectionsMatrix(ws, clientId)` scritto in B1.

### Multi-agenzia (pezzo separato)

**B9 · Agenzie e super admin lato server** (owner di `apps/web/server/agencies.ts` e del suo test; B1 aggiunge solo l'instradamento in `service.ts`/`rpc-args.ts`)
- `listAgencies` (`platform_list_workspaces`), `createAgency` (per sé con `create_workspace`, per altri con `platform_create_workspace` e il catalogo di `buildWorkspaceCatalog`), `setAgencyStatus`, `joinAgency`, `leaveAgency`, `listPlatformAudit`; `listMemberships` con le agenzie sospese (`my_suspended_workspaces`).
- Test sul runtime simulato: un Capo non chiama nessuno di questi metodi; il super admin non legge i dati di lavoro di un'agenzia di cui non è membro (stesse prove di `agenzie-isolate.test.ts`, ma passando dal servizio); sospensione e riattivazione.

**F9 · Pagina Agenzie** (owner di `apps/web/src/app/(app)/agenzie/**`)
- Elenco con i dati di servizio, crea agenzia (per sé o con l'email del Capo, con il testo d'invito da copiare), sospendi/riattiva con motivo e conferma, "entra come…" con una conferma che spiega che resta traccia nel feed dell'agenzia, registro delle azioni; agenzia sospesa: messaggio con il motivo nella scelta del workspace (F1).

Ordine consigliato: B1 e B2 per primi (F1, F2 dipendono dalle risposte del server, ma possono partire sui tipi), poi F3–F5; B4 in parallelo a tutto.

---

## 11. Cosa resta per dopo

- **Telegram in produzione**: deploy delle Edge Function, webhook, `pg_cron` + `pg_net` con il segreto in Vault, agire come la persona in Deno (`docs/TELEGRAM.md` §12.2). Fino ad allora il bot resta sul computer (long polling) puntato a Supabase, oppure spento.
- **Notifiche push in produzione**: Edge Function con service-role richiamata da un trigger del DB (o dal runner del computer), chiavi VAPID nei segreti; la UI di iscrizione funziona già come la persona.
- **Drive vero dall'app**: oggi solo il link e i job sul computer; un selettore di cartelle nel browser richiederebbe un token Google nel browser (scartato).
- ~~Scheduler sul computer preferito~~: fatto (decisione 551). Gira in ogni computer HQ acceso; la chiave unica in coda evita i doppioni.
- **Inviti via email automatici** (`platform-invite`, decisione 240) e un SMTP proprio.
- **Backup**: il piano gratuito non ha backup scaricabili: `supabase db dump` periodico sul computer di Giovanni.
- **Pausa del progetto gratuito** dopo 7 giorni senza richieste: il battito dei computer lo tiene sveglio; se tutti restano spenti una settimana, si riattiva dalla dashboard.

---

## 12. Installer Windows del computer (app desktop `apps/computer`)

I colleghi non tecnici non usano `pnpm hq:computer`: installano un programma Windows (`.exe`) senza Node, Git né terminale. Dentro c'è lo **stesso** computer di `packages/runtime` (claim dei job, inventario degli MCP, guardie, isolamento delle run): l'app aggiunge solo icona nella tray, finestra di prima configurazione e partenza automatica. Guida per i colleghi: `docs/guide/installare-il-computer.md`. Decisioni 342-349.

### 12.1 Cosa fa

- **Tray**: icona con stato (grigio non collegato, giallo da guardare, verde tutto a posto) e tooltip con email, agenzie abilitate, ultimo battito, Claude Code trovato o no. Menu: Apri, Abilita agenzie, Collega Drive per agenzia, Avvia con Windows, Esci.
- **Prima apertura**: finestra in italiano: 1) controllo di `claude` (`HQ_CLAUDE_BIN`, poi PATH, poi i percorsi abituali; `claude --version` e `claude auth status`; se manca apre la pagina ufficiale e **non scarica né esegue nulla**); 2) "Entra con Google" (`ComputerAuth`, browser di sistema, `127.0.0.1:53682`, §4.4); 3) elenco delle agenzie con interruttori (`ComputerConfigStore`, nessuna abilitata da sola, decisioni 326-329); 4) "Collega Drive" per agenzia (`connectGoogleAccount`).
- **Partenza automatica** all'accesso a Windows (default acceso, si spegne dal menu): `app.setLoginItemSettings`, con l'argomento `--nascosto` (parte nella tray senza finestra dopo la prima configurazione).
- **File locali** (nessun segreto): `~/.hq-lab/computer.json` (agenzie abilitate, lo stesso della CLI) e `~/.hq-lab/computer-app.json` (partenza automatica, guida completata). Sessione Supabase e token Drive restano nel portachiavi (`@napi-rs/keyring`).

### 12.2 Configurazione dell'installer (valori pubblici, mai nel repository)

Al momento della build `scripts/stage.ts` scrive `config.json` nel pacchetto (`resources/config.json`) con valori che per un'app desktop non sono riservati. Senza tutti i valori la build si ferma; una chiave service-role (JWT con ruolo `service_role` o `sb_secret_…`) viene rifiutata, come fa il runner; all'avvio l'app ricontrolla il file.

| Variabile della build | Variabile/segreto del repository GitHub | Valore |
|---|---|---|
| `SUPABASE_URL` | variabile `HQ_SUPABASE_URL` | come §4.1 |
| `SUPABASE_ANON_KEY` | variabile `HQ_SUPABASE_PUBLISHABLE_KEY` | publishable key (`sb_publishable_…`), mai la secret |
| `HQ_APP_URL` | variabile `HQ_APP_URL` | indirizzo dell'app su Vercel |
| `HQ_GOOGLE_OAUTH_CLIENT_ID` | variabile `HQ_GOOGLE_DESKTOP_CLIENT_ID` | client OAuth **desktop** (§4.2) |
| `HQ_GOOGLE_OAUTH_CLIENT_SECRET` | **segreto** `HQ_GOOGLE_DESKTOP_CLIENT_SECRET` | il "secret" del client desktop (non è riservato, ma finisce nell'installer: leggibile da chi lo installa) |

In locale le stesse variabili si possono mettere nell'ambiente (o in `.env.local` per `pnpm --filter @hq/computer start`, che avvia l'app da sorgenti).

### 12.3 Costruire l'installer

- **Su GitHub**: Actions → "Installer computer (Windows)" → Run workflow, oppure un tag `computer-vX.Y.Z` (la versione dell'installer è X.Y.Z). Gira su `windows-latest`, controlla le variabili, esegue le prove, costruisce l'installer NSIS **per utente** (senza amministratore), lancia l'autoprova `--self-test` (agenti, portachiavi nativo, guardia delle azioni) e carica `HQ-Lab-Computer-Setup-X.Y.Z.exe` come **artifact** (30 giorni). **Non crea release e non pubblica nulla**: dove metterlo lo decide Giovanni.
- **In locale**: con le variabili nell'ambiente, `pnpm --filter @hq/computer dist:win` (installer in `apps/computer/dist/release/`) oppure `dist:win:dir` (solo la cartella `win-unpacked`, senza NSIS).
- **Cosa contiene**: il processo principale compilato con esbuild (Electron non legge i `.ts`) in `app.asar`; fuori dall'asar il modulo nativo del portachiavi (`resources/node_modules/@napi-rs`), `resources/config.json` e `resources/hq/` con manifest e prompt degli agenti (`agents/*/agent.json`, `prompt.md`, `evals/rubrica.json`), `playbooks/` e le skill di progetto (`.claude/skills`) che il computer legge dal repository quando gira da sorgenti.
- **La guardia delle azioni** (hook di Claude Code) e ogni script Node lanciato da Claude Code usano l'eseguibile dell'app con `ELECTRON_RUN_AS_NODE=1`, impostato solo per i processi figli (`guard.mjs` compilato).

### 12.4 Limiti e da sapere

- **Senza firma del codice**: Windows mostra SmartScreen ("Ulteriori informazioni → Esegui comunque"), documentato nella guida. Una firma (certificato a pagamento o Azure Trusted Signing) è l'unico modo per toglierlo.
- **Nessun aggiornamento automatico**: l'app non scarica nulla da internet. Per aggiornare si reinstalla la versione nuova sopra la vecchia (la configurazione resta).
- **Browser degli agenti** (Playwright MCP, `docs/guide/browser-degli-agenti.md`): non incluso nell'installer (`@playwright/mcp` non è una dipendenza del repository); le agenzie che lo richiedono vedono la capacità "browser" assente su questi computer.
- **macOS**: la configurazione `mac` di electron-builder c'è ma non si costruisce (serve un Mac e, per evitare Gatekeeper, un certificato Apple). Il codice è portabile (tray, `setLoginItemSettings`, portachiavi).
- Dimensione: circa 115 MB (Electron).
- Provato su questo PC senza account veri: build dell'installer, `--self-test`, finestra e ponte IPC con una configurazione finta. Da provare con Supabase e Google veri: accesso, Drive, un job vero eseguito dal Claude Code del PC, partenza automatica dopo un riavvio, SmartScreen.

## Chat: gli agenti rispondono alle persone (decisioni 382-389)

Su Vercel non c'è Claude: un messaggio scritto da una persona nella chat (`#squadra` o il canale di un cliente) finisce nel DB e, dal server, l'evento `chat.message_posted` va sul canale privato `hq:<agenzia>`. Rispondono gli agenti dal **computer di una persona acceso**, con il suo piano Claude (modello leggero, nessuno strumento):

- il computer ascolta l'evento (e rilegge il messaggio dal DB), controlla ogni 15 secondi i messaggi senza risposta e, **all'accensione**, risponde a quelli degli ultimi 30 minuti ancora senza risposta;
- **un solo computer** risponde: prenotazione atomica `claim_person_chat_replies` (tabella `chat_reply_claims`, nessuna tabella nuova); il computer dell'autore parte subito, gli altri dopo 5 secondi;
- chi risponde: gli agenti menzionati (max 3); nel canale di un cliente chi ci lavora o è acceso su quel cliente (max 2); in `#squadra` chi lavora o ha lavorato oggi (1-3), altrimenti Zeno;
- interruttore `chat_agent_replies`, tetto orario `chat_replies_per_hour` e nuovo `chat_person_replies_per_hour` (default 30) per workspace; le risposte non ne fanno partire altre;
- l'app mostra «sta scrivendo…» mentre la risposta si prepara (`chat_person_reply_state`) e, se dopo ~20 secondi nessun computer l'ha presa in carico, la nota «Gli agenti risponderanno appena un computer della squadra è acceso.»;
- migrazione: `20261220002100_chat_risposte_persone.sql` (bundle: `pnpm db:bundle --da 20261220002100`).


## Passa a Claude Code (decisioni 510-519)

Un bottone apre sul computer di chi clicca una sessione di Claude Code per ogni agente; ciò che scrive lì compare nell'app. Guida per la persona: `docs/guide/passa-a-claude-code.md`.

- migrazioni: `20261220003200_claude_code_tipo_job.sql` e `20261220003300_claude_code.sql`, da applicare **prima** di pubblicare l'app (bundle: `pnpm db:bundle --da 20261220003200`);
- la pulizia di ogni notte è il lavoro `hq-prune-claude-code` di `pg_cron` (3:20 UTC): dopo la migrazione controlla in Integrations → Cron che ci sia;
- ogni computer va aggiornato (si incolla di nuovo il comando di «Collega Claude») e per ora deve essere Windows, non l'app installata;
- la prima volta la fiducia nella cartella e l'eventuale avviso sui permessi li accetta solo la persona, sul suo computer.
