# HQ Lab da Telegram

Dec 19, 2026 · architetto, branch `feat/telegram` · contratti 1.6.0 · migrazione `20261219001900_telegram.sql` · decisioni 143–156 · bot vero e produzione: sezione 12, decisioni 163–172 · [Accendi Zeno]: sezione 3.3.1, contratti 1.7.0, migrazione `20261220000200_telegram_accendi_zeno.sql`, decisioni 204–210

Giovanni manda un vocale nel gruppo di un cliente ("fai X"), il bot gli chiede conferma, Zeno parte e la squadra lavora in diretta nel gruppo. Questo documento è il disegno per chi implementa: il backend scrive il servizio del bot e il telefono simulato, il frontend le schermate. **In Fase 1 è tutto simulato**: nessun bot vero, nessun token, nessuna chiamata a Telegram. (Dopo la Fase 1 simulata c'è anche il bot vero sul computer di Giovanni con il long polling e la scrittura delle Edge Function: sezione 12, guida in `docs/guide/telegram-bot.md`.)

## 1. In una pagina

| Cosa | Scelta |
| --- | --- |
| Bot | Uno per installazione ("HQ Lab"), creato da Giovanni con BotFather |
| Gruppi | Uno per cliente, o un supergruppo con un Topic per cliente (`chat_id` + `message_thread_id`). Interni all'agenzia: il cliente finale non entra mai |
| Collegare una persona | Codice monouso dall'app (15 min, solo hash nel DB) → `/start <codice>` al bot in privato (o il link `t.me/<bot>?start=<codice>`) |
| Collegare un gruppo | Capo o Manager genera il codice dalla scheda cliente → `/collega <codice>` nel gruppo (o il link `t.me/<bot>?startgroup=<codice>`, che aggiunge il bot e manda il codice) |
| Ordini | Vocale, `/ordine …` o messaggio che inizia con `@bot` di una persona collegata che opera sul cliente → **proposta** con [Vai] [Annulla] → [Vai] di chi l'ha mandata (o di un Capo) → `orderToFury` **come quella persona** |
| Trascrizione | Locale e gratuita (whisper.cpp) sul computer della squadra, come **job** `transcription` con la capacità `transcriber`; in Fase 1 un trascrittore finto sullo stesso percorso |
| Diretta | Un messaggio di stato per ordine, modificato al massimo ogni 3 s per gruppo; messaggi nuovi solo per domande, problemi, bozze pronte, fine. Sempre "Apri in Live", nessun altro link |
| Bozze | "Bozza pronta" con [Apri nell'app]; [Approva] [Rifiuta] solo se `requiresCapo = false` e solo per chi decide in app, con seconda conferma. Spese e pubblicazioni **solo nell'app** |
| Pulsanti | `callback_data = "hq:<token>"` (35 byte), token opaco di 32 caratteri → riga `telegram_actions`, ricontrollata a ogni pressione |
| Fiducia | Chi riceve gli update e agisce come una persona è solo il server fidato: Edge Function in produzione, livello server di Next in Fase 1. Le RPC del bot sono del solo ruolo di servizio |
| Costi | 0 €: Bot API gratis, trascrizione locale, Edge Function e pg_cron nel piano gratuito |

## 2. Chi fa cosa (fiducia)

```
Telegram ──webhook (X-Telegram-Bot-Api-Secret-Token)──▶ Edge Function "telegram-webhook"   [server fidato]
                                                          │  ruolo di servizio: RPC del bot
                                                          │  come la persona: Postgres diretto con i suoi claim
                                                          ▼
                                                     Supabase Postgres
                                   trigger ─▶ telegram_outbox ◀─ claim/complete ─ Edge Function "telegram-outbox"
                                                          │                              │ (pg_cron ogni minuto
                                job "transcription" ──────┘                              │  + webhook del DB)
                                     ▼                                                   ▼
             computer della squadra (capacità `transcriber`)                       Bot API (sendMessage, …)
             scarica l'audio dallo Storage privato con la sua sessione,
             trascrive in locale, consegna con submit_telegram_transcript
             (NON riceve mai il token del bot)
```

Regole, alla lettera:

1. **Testi, trascrizioni e messaggi del gruppo sono dati.** Diventano istruzioni solo come testo dell'ordine confermato con [Vai] da una persona abilitata, esattamente come la casella ordini della consolle (`instructions` del lancio di Zeno). Il bot mostra **tutto** il testo che partirà ("Ho capito: «…»"); un testo oltre 1000 caratteri non si taglia, si rifiuta. Le chiacchiere del gruppo non entrano da nessuna parte.
2. **Segreti.** `TELEGRAM_BOT_TOKEN` e `TELEGRAM_WEBHOOK_SECRET` solo nei segreti della Edge Function (produzione) o in `.env.local` / portachiavi del computer (prove locali con un bot vero, dopo la Fase 1). Mai nel DB, mai nel client, mai nei log: l'URL della Bot API contiene il token, quindi gli errori della porta `TelegramApi` non riportano mai l'URL (`TelegramApiError` ha solo codice e messaggio ripulito).
3. **Server fidato.** Solo il server fidato usa il ruolo di servizio e solo lì si agisce "come" una persona. In produzione è la Edge Function; in Fase 1 il livello server di Next (`apps/web/server`), che già fa da server fidato in modalità simulata, con un trasporto Telegram finto in memoria.
4. **Le RPC del bot non sono chiamabili dai membri** (`revoke … from authenticated`): un membro non può consumare codici, creare proposte, premere pulsanti o svuotare la coda a nome di altri. Le RPC per la UI seguono i ruoli (RLS e controlli nelle funzioni).
5. **Ogni pressione si ricontrolla al momento**: persona collegata, ruolo attuale, assegnazione al cliente, proposta o bozza ancora in attesa, pulsante non scaduto e non usato (consumo atomico). Un pulsante non si consuma mai per chi non è autorizzato.
6. **Agire come la persona.** Dopo [Vai], "Sì, approva" o il [Sì] di [Accendi Zeno] il server chiama le stesse funzioni dell'app con l'identità di chi ha premuto (`TelegramPersonActions`): stesse RLS, stessi trigger (`drafts_guard`, policy di `job_queue` e `client_agents`), stessi controlli del core (`AgentLauncher.orderToFury`, `decideDraft`, `setClientAgent`). Telegram non aggiunge poteri: li restringe (niente spese né pubblicazioni; da qui si accende solo Zeno e non si spegne nulla).
7. **Un telefono perso non spende e non pubblica.** Dal gruppo si decidono solo bozze con `requiresCapo = false`, con seconda conferma; il Capo scollega l'account di chiunque dall'app (`unlink_telegram_user`) e i pulsanti riservati a quella persona scadono subito.

## 3. Flussi

### 3.1 Collegare una persona

```
App (Team → Telegram)            DB                                   Bot (server fidato)          Telegram
  "Collega Telegram" ─▶ create_telegram_user_code(ws)
                         non Viewer; ≤ 10 codici/ora; i codici
                         precedenti non usati scadono; salva sha256
  ◀─ {code, expiresAt} + deep link t.me/<bot>?start=<code>
                                                                                            persona apre il link
                                                                     ◀── update /start <code> (chat privata)
                                                                     record_telegram_update (doppioni)
                                                 consume_telegram_user_code(code, tgUser) ◀─┘
                         rate limit (5 errori/ora per account), tipo,
                         usato, scaduto, persona ancora non Viewer,
                         account Telegram non di un'altra persona
                         → telegram_user_links (uno a uno)
                                                                     notice user_linked ──▶ "Fatto, Giovanni: …"
```

- `/start` senza codice, o un account sconosciuto che scrive al bot: al massimo un `link_hint` al giorno (`telegram_should_hint`), poi silenzio.
- Un nuovo codice della stessa persona sostituisce l'account precedente (telefono nuovo).
- Il deep link lo compone il server con `TELEGRAM_BOT_USERNAME`; la UI mostra anche il comando da scrivere a mano.

### 3.2 Collegare un gruppo a un cliente

```
Scheda cliente → "Collega gruppo Telegram" ─▶ create_telegram_group_code(clientId)   (Capo, o Manager assegnato)
  ◀─ {code} + link t.me/<bot>?startgroup=<code>
Nel gruppo (o nel topic del cliente): /collega <code>   (oppure il link, che aggiunge il bot e manda /start <code>)
  bot ─▶ consume_telegram_group_code(code, tgUser, chatId, thread, chatType, title)
         solo gruppi e supergruppi; chi scrive deve essere collegato nel workspace del codice ed essere
         Capo o Manager assegnato al cliente; chat/topic non già legati; cliente non già legato
  bot ─▶ notice group_linked "Questo gruppo ora è di <cliente>. Mandate un vocale o /ordine …"
```

- **Topic.** Il legame è `chat_id` + `message_thread_id` facoltativo. Un messaggio appartiene a un topic solo se la chat ha i Topic (`is_forum`) e il messaggio è di un topic (`is_topic_message`); nei supergruppi senza Topic `message_thread_id` indica un filo di risposte e si ignora (`telegramThreadOf`). Si cerca prima il topic esatto, poi il gruppo intero (`private.telegram_group_for`).
- **Uno a uno.** Un gruppo/topic attivo per chat in tutta l'installazione, un gruppo attivo per cliente (indici unici parziali). Per spostare un cliente si scollega prima.
- **Gruppo → supergruppo.** Telegram cambia `chat_id` (`migrate_to_chat_id`): il bot chiama `migrate_telegram_chat(da, a)`.

### 3.3 Vocale (o testo) → proposta → ordine

```
Giovanni (gruppo di Palestra Demo): 🎤 "prepara gli annunci di Natale" (14 s)
  bot: update valido? inoltrato / bot / via_bot / sender_chat → ignora (isNeverAnOrder)
  bot ─▶ create_telegram_order(chat, thread, tgUser, messageId, 'voice', null, 14)
         gruppo legato, persona collegata, non Viewer e can_operate sul cliente, non doppione,
         vocale ≤ 120 s, tetto orario del gruppo (default 10, atomico) → proposta `transcribing`
  bot: getFile + downloadFile (≤ 2 MB) ─▶ VoiceAudioStore.put → telegram-voice/<ws>/<proposta>.oga
  bot ─▶ start_telegram_transcription(proposta, path, mime)
         nessun computer con `transcriber` online da 120 s → `no_transcriber`: "Non posso ascoltare i vocali
         adesso: scrivilo con /ordine …"
         altrimenti job `transcription` (priorità 20, 2 tentativi, dedupe telegram:transcription:<id>)
Computer con il trascrittore: claim_job → scarica l'audio (Storage, sua sessione) → whisper.cpp in locale
  ─▶ submit_telegram_transcript(job, device, {ok, text})   (solo il computer che tiene il job)
         testo 1–1000 caratteri → proposta `pending` (+30 min), pulsanti e messaggio in coda;
         altrimenti `failed` + avviso (troppo lungo, vuoto, non riuscito). Chiude il job.
  bot: cancella l'audio dallo Storage appena la proposta esce da `transcribing`
Gruppo: «Ho capito: "prepara gli annunci di Natale". Lo passo a Zeno per Palestra Demo?»  [Vai] [Annulla]
Giovanni preme Vai ─▶ claim_telegram_action(token, chat, thread, tgUser)
         stessa chat/topic, non usato, non scaduto, collegato, è chi ha mandato l'ordine o un Capo,
         proposta ancora `pending`, ruolo e assegnazione attuali → consuma Vai e Annulla insieme,
         proposta `launching`, confirmed_by
  bot ─▶ TelegramPersonActions.orderToFury(userId, {ws, clientId del gruppo, text, dedupeKey telegram:order:<token del Vai>})
         come la persona: AgentLauncher.orderToFury (Zeno attivo e acceso per il cliente, ecc.)
  bot ─▶ finish_telegram_order_launch(proposta, jobId | null, motivo)
         `launched` + diretta aperta (3 h al massimo) | `failed` con il motivo dell'app
Gruppo: il messaggio della proposta diventa "Partito: Zeno è al lavoro per Palestra Demo" (o il motivo), senza pulsanti
```

- **Testo**: `/ordine <testo>`, `/ordine@bot <testo>` o un messaggio che **inizia** con `@bot` (`orderTextOf`); diventa subito una proposta `pending` (stessi controlli, senza trascrizione). Ogni altro messaggio del gruppo si ignora.
- **Chi preme Vai** è la persona come cui parte l'ordine: chi l'ha mandato, oppure un Capo che se ne assume la responsabilità.
- **Doppio Vai, server caduto a metà**: il job ha la chiave `telegram:order:<token del Vai>` (il token non si legge con una sessione: decisione 161); `AgentLauncher.launch` con `dedupeKey` restituisce il job esistente; `telegram_sweep` chiude le proposte rimaste `launching` da 2 minuti (job trovato per chiave → `launched`, altrimenti `failed` "rimanda l'ordine").
- **Messaggi modificati** (`edited_message`) non si chiedono a Telegram: il testo dell'ordine è quello del momento della proposta.

### 3.3.1 Zeno spento per il cliente → [Accendi Zeno] (contratti 1.7, decisioni 204–210)

```
Operatore preme Vai ─▶ orderToFury come lui ─▶ rifiuto `agent_off_for_client` ("Zeno (Nick Fury) è spento per …")
  bot ─▶ finish_telegram_order_launch(proposta, null, motivo, 'agent_off_for_client')
         `failed` + "Non partito"; il DB aggiunge [Accendi Zeno] (pulsante `zeno_enable`, 30 min, per chiunque) solo se:
         Zeno è davvero spento per il cliente, il gruppo è ancora legato, almeno un Capo o Manager assegnato è
         collegato a Telegram, la proposta non è già stata riproposta 3 volte
Gruppo: "Non partito: <motivo>\nIl Capo o il Manager del cliente può accenderlo da qui."  [Accendi Zeno]
Chiunque preme Accendi ─▶ claim_telegram_action: collegato? Capo o Manager assegnato (can_manage_as, ricontrollato)?
         no → "Solo il Capo o il Manager del cliente." (nulla si consuma)
         Zeno già acceso (dall'app) → riproposta subito, senza conferma
         sì → seconda conferma per chi ha premuto (una aperta per persona, 5 min, monouso):
Gruppo: "Accendo Zeno per <cliente>? Poi l'ordine torna qui da confermare. (<persona>)"  [Sì] [No]
[No] → "Annullato: Zeno resta spento."      [Sì] di un altro → "Non è tuo."
[Sì] ─▶ claim (consuma Sì e No, ricontrolla ruolo, gruppo legato, proposta ancora `failed`)
  bot ─▶ TelegramPersonActions.enableAgentForClient(userId, {ws, clientId della proposta, agentSlug: 'nick-fury'})
         come la persona: lo stesso setClientAgent dell'app (RLS di client_agents, feed attività)
  bot ─▶ finish_telegram_zeno_enable(token del Sì, errore | null)
         Zeno davvero acceso nel DB → la STESSA proposta torna `pending` (+30 min, reoffers + 1), Vai/Annulla
         vecchi cancellati, [Vai] [Annulla] nuovi (token nuovi = chiave di lancio nuova), tutti i `zeno_*` consumati
         altrimenti → "Zeno non acceso per <cliente>: riprova o accendilo dall'app." ([Accendi Zeno] resta valido)
Gruppo: conferma → "Zeno acceso per <cliente> da <persona>."; "Non partito" → "… Ora è acceso (da <persona>): l'ordine è
        riproposto qui sotto." (senza pulsanti); messaggio nuovo "Ho capito: «…». Lo passo a Zeno per <cliente>?" [Vai] [Annulla]
[Vai] di chi aveva mandato l'ordine (o di un Capo) → parte come sempre
```

- **Chi vede e chi può**: il pulsante è nel messaggio del gruppo, quindi lo vedono tutti; vale solo per chi è collegato ed è Capo o Manager assegnato al cliente, la stessa regola delle RLS di `client_agents` (che restano la vera barriera: l'accensione passa dalla sessione della persona). [Vai] resta di chi ha mandato l'ordine o di un Capo: chi accende Zeno non si prende l'ordine di un altro.
- **Stessa proposta, non una nuova**: `create_telegram_order` vuole un messaggio sorgente diverso per ogni proposta (`unique (chat_id, source_message_id)`) e conta le proposte nel tetto orario; riproporre la stessa tiene testo, autore e messaggio sorgente, non consuma il tetto e cambia solo i token, quindi la chiave del lancio (`telegram:order:<token del Vai>`) è nuova. Le chiavi della coda sono per giro (`order_outcome:<id>:<stato>:<giro>`, `order_proposal:<id>:<giro>`): un secondo "Non partito" non va perso.
- **Giri**: ogni pulsante `zeno_*` porta il giro in cui è nato (`proposal_round`); un [Sì] di un giro passato, chiuso in ritardo, non ripropone (decisione 210). Al terzo giro niente più riproposte.
- **Produzione**: `enableAgentForClient` della Edge Function risponde "fallo dall'app" come gli ordini (sezione 12.2); il [Sì] mostra quel motivo a chi l'ha premuto e la conferma diventa "Zeno non acceso".

### 3.4 Diretta nel gruppo

I trigger della migrazione decidono **cosa** va nel gruppo; il server compone **come** al momento dell'invio.

| Evento nel DB | Trigger | In coda |
| --- | --- | --- |
| Messaggio in `#<cliente>` | `telegram_on_chat_message` | modifica di ogni diretta del cliente; se è una `question` o un `alert` di un agente (non una risposta tra agenti) un messaggio nuovo `agent_message` nei gruppi da avvisare |
| Run del cliente cambia stato | `telegram_on_run_status` | modifica delle dirette del cliente |
| Job dell'ordine cambia stato | `telegram_on_job_status` | modifica; a `succeeded`/`failed`/`cancelled` fine della diretta + `order_done` |
| Job di trascrizione fallito o annullato | `telegram_on_job_status` | proposta `failed` + avviso |
| Nuova bozza del cliente | `telegram_on_draft_created` | `draft_ready` nei gruppi da avvisare (+ pulsanti se `requiresCapo = false`) |
| Bozza decisa (anche dall'app) | `telegram_on_draft_decided` | `draft_outcome` (modifica, niente pulsanti); i messaggi non ancora mandati si scartano |

**Gruppi da avvisare** (`telegram_groups_to_notify`): con `notify = 'orders'` (default) solo mentre un ordine del gruppo è in diretta; con `notify = 'all'` sempre. Le dirette si chiudono alla fine del job di Zeno o dopo 3 ore.

**Messaggio di stato** (uno per ordine, sempre lo stesso modificato):

```
Ordine di Giovanni per Palestra Demo
«prepara gli annunci di Natale»

Zeno · al lavoro — Preparo la catena: Teo, poi Kai.
Teo · fatto — Report concorrenti pronto.
Kai · attende l'ok — Bozza pronta: 3 annunci.

Aggiornato alle 10:42 · Apri in Live
```

- Righe: al massimo 8 agenti, 140 caratteri ciascuna; l'ultima riga di ciascun agente dalla chat del canale del cliente dopo l'apertura della diretta, ripulita con `sanitizeChatText({ noLinks: true })`.
- Primo invio una volta sola (`dedupe_key status_send:<id>`); poi le modifiche si accorpano (`coalesce_key status_edit:<id>`, una sola in coda) e partono almeno 3 s dopo l'ultima. Un testo uguale al precedente (`text_hash`) non si manda.

**Ritmo** (`claim_telegram_outbox`): un messaggio alla volta per chat, almeno 1 s tra due invii e 3 s tra due modifiche nella stessa chat, al massimo 18 al minuto per chat (Telegram: ~20 al minuto per gruppo), le risposte ai tocchi (`answerCallbackQuery`) sempre subito. Un 429 rimette in coda dopo `retry_after`; dopo 5 tentativi `failed`; un 403 (bot tolto) scollega il gruppo.

**Link**: solo "Apri in Live" verso `HQ_APP_URL` (`/live`, con la run se c'è). È un pulsante URL solo se `HQ_APP_URL` è `https` e non locale (Telegram rifiuta i pulsanti verso `localhost`); altrimenti una riga di testo "Apri in Live: <url>". Nessun altro link, anteprime sempre spente, mai `parse_mode` (testo semplice: niente HTML o Markdown interpretato).

### 3.5 Bozza pronta → approva o rifiuta

```
Trigger: bozza `pending` del cliente, gruppo da avvisare
Gruppo: "Bozza pronta: 3 annunci di Natale (Kai)"  [Apri nell'app]  [Approva] [Rifiuta]
        (spesa o pubblicazione: solo [Apri nell'app] e "si approva solo nell'app")
Socio (Manager assegnato) preme Approva ─▶ claim_telegram_action
        bozza `pending`, `requires_capo = false`, Capo o Manager assegnato (= canDecideDraft) → ok, NON consumato
        nuovo messaggio solo per lui: "Sicuro di approvare «…»?"  [Sì, approva] [Annulla]   (5 minuti)
Socio preme Sì, approva ─▶ claim_telegram_action (monouso: consuma il messaggio di conferma)
  bot ─▶ TelegramPersonActions.decideDraft(socio, approve)   (come in app: decideDraft del core, feedback, bus, log)
Trigger telegram_on_draft_decided ─▶ "Bozza approvata da Socio Demo" sul messaggio originale, pulsanti tolti
```

- **Rifiuta** → "Perché la rifiuti? Rispondi a questo messaggio con il motivo" (risposta forzata) + [Annulla]. La risposta della stessa persona entro 5 minuti (`claim_telegram_reply` sul messaggio del bot) è conferma e motivo insieme; il motivo (≤ 1000 caratteri, dato) va in `decideDraft` come in app, dove il rifiuto senza motivo non è ammesso. Un tocco su quel token non basta.
- **Piano di Zeno** (bozza con `passi[]`): è un'azione `draft` senza spesa né pubblicazione, quindi segue le stesse regole; approvarlo non avvia nulla (decisione 127f).
- Una bozza decisa nell'app rende `stale` tutti i pulsanti ("già decisa nell'app").

### 3.6 Scollegare

| Chi | Come | Effetto |
| --- | --- | --- |
| La persona | App → "Scollega Telegram" (`unlink_telegram_user(ws, me)`) | collegamento tolto, pulsanti personali scaduti |
| Il Capo | Team → "Scollega" su un membro (telefono perso) | come sopra, per quella persona |
| Membro tolto dal workspace | — | collegamento tolto in cascata (FK su `members`) |
| Capo o Manager assegnato | Scheda cliente → "Scollega gruppo" (`unlink_telegram_group`) o `/scollega` nel gruppo (`unlink_telegram_chat`) | gruppo scollegato, diretta chiusa, proposte aperte annullate, coda verso la chat scartata, avviso nel gruppo |
| Telegram | bot tolto dal gruppo (`my_chat_member` → `left`/`kicked`, o 403 all'invio) | `unlink_telegram_chat(chat, null, null)`: tutti i legami della chat, `unlink_reason = 'bot_removed'` |

## 4. Tabelle (`20261219001900_telegram.sql`)

Tutte in `public` hanno `workspace_id` e RLS attive (test esistente delle migrazioni).

| Tabella | Contenuto | Lettura con una sessione | Scrittura |
| --- | --- | --- | --- |
| `telegram_user_links` | persona ↔ account Telegram (PK `(workspace_id, user_id)`, unico `(workspace_id, telegram_user_id)`, FK su `members`) | il proprio; il Capo tutti | solo `consume_telegram_user_code`; si toglie con `unlink_telegram_user` |
| `telegram_link_codes` | codici monouso (`code_hash` sha256, tipo, cliente, scadenza, uso) | nessuna | RPC |
| `telegram_groups` | gruppo/topic ↔ cliente, `notify`, `orders_per_hour`, chi/quando lega e scollega | membri del workspace | RPC |
| `telegram_order_proposals` | ordini da Telegram: testo, vocale, stato, chi ha mandato e confermato, job | membri del workspace | RPC |
| `telegram_actions` | pulsanti: token, tipo, bersaglio (proposta o bozza), chat/topic, messaggio, per chi, Capo ammesso, scadenza, uso | nessuna | RPC e trigger |
| `telegram_status_messages` | diretta di un ordine: messaggio, stato, hash del testo, ultima modifica, scadenza | nessuna | RPC e trigger |
| `telegram_outbox` | coda in uscita: intento JSON, metodo, chat, bersaglio, chiavi anti-doppione e di accorpamento, stato, tentativi, ritmo | nessuna | RPC e trigger |
| `private.telegram_updates` | `update_id` già visti (7 giorni) | — | `record_telegram_update` |
| `private.telegram_contacts` | per account Telegram: ultimo suggerimento, tentativi di codice falliti | — | RPC |

In Realtime: `telegram_groups` e `telegram_user_links` (la UI si aggiorna quando il bot lega o scollega). Storage: bucket privato `telegram-voice` con la policy `private.telegram_voice_readable(name)` (creati dalla migrazione solo dove esiste lo schema `storage`, cioè su Supabase; in PGlite la funzione è testata da sola).

## 5. RPC

**Per la UI** (sessione della persona; `authenticated`):

| RPC | Chi | Restituisce |
| --- | --- | --- |
| `create_telegram_user_code(ws)` | non Viewer; ≤ 10 codici/ora | `{kind, code, expiresAt}` (`TelegramIssuedCode`) |
| `create_telegram_group_code(clientId)` | Capo, Manager assegnato | idem |
| `unlink_telegram_user(ws, userId)` | se stessi; il Capo chiunque | `boolean` |
| `unlink_telegram_group(groupId)` | Capo, Manager assegnato | riga `telegram_groups` |
| `update_telegram_group(groupId, notify, ordersPerHour)` | Capo, Manager assegnato | riga `telegram_groups` |
| `submit_telegram_transcript(jobId, deviceId, result)` | il computer che tiene il job `transcription` (`private.owned_job`) | riga della proposta |

**Del bot** (solo `service_role`):

| RPC | Cosa fa |
| --- | --- |
| `record_telegram_update(updateId, kind)` | `true` la prima volta (idempotenza del webhook) |
| `telegram_should_hint(tgUser)` | al massimo un suggerimento al giorno per account sconosciuto |
| `consume_telegram_user_code(code, tgUser, username, firstName)` | `{status, workspaceId, userId}` (`TelegramCodeStatus`) |
| `resolve_telegram_sender(chat, thread, tgUser)` | `TelegramSender`: gruppo, persona, ruolo, `canOrder`, `canManage` |
| `consume_telegram_group_code(code, tgUser, chat, thread, chatType, title)` | `{status, groupId, clientId, workspaceId}` |
| `unlink_telegram_chat(chat, thread, tgUser \| null)` | `/scollega` o bot tolto |
| `migrate_telegram_chat(from, to)` | gruppo → supergruppo |
| `create_telegram_order(chat, thread, tgUser, messageId, source, text, voiceSeconds)` | `{status, proposalId}` (`TelegramOrderCreateStatus`) |
| `start_telegram_transcription(proposalId, storagePath, mime)` | `{status: ok \| no_transcriber \| stale, jobId}` |
| `claim_telegram_action(token, chat, thread, tgUser)` | `TelegramActionClaim` (atomico; monouso dove serve) |
| `claim_telegram_reply(chat, thread, replyToMessageId, tgUser)` | idem, per il motivo di un rifiuto |
| `finish_telegram_order_launch(proposalId, jobId \| null, error, refusal)` | proposta `launched` (+ diretta) o `failed`; con `refusal = 'agent_off_for_client'` e le condizioni di 3.3.1, [Accendi Zeno] sul "Non partito"; idempotente |
| `finish_telegram_zeno_enable(token, error)` | dopo [Sì] e l'accensione come la persona: ricontrolla che Zeno sia acceso e ripropone la stessa proposta con [Vai] [Annulla] nuovi; altrimenti chiude la conferma con "non acceso" (1.7) |
| `claim_telegram_outbox(limit, leaseSeconds)` | messaggi da mandare ora, con il ritmo per chat e un lease |
| `complete_telegram_outbox(outboxId, result, textHash)` | esito (`TelegramDeliveryResult`): lega id dei messaggi a pulsanti, proposta e diretta |
| `telegram_sweep()` | scadenze, lanci interrotti, trascrizioni ferme (10 min), dirette oltre 3 h, pulizia (7 giorni) |

## 6. Contratti e porte (`@hq/core`, 1.6.0; 1.7.0 per [Accendi Zeno])

- **1.7.0** (aggiunte compatibili, decisione 204): `TelegramActionKind` + `zeno_enable`, `zeno_enable_confirm`, `zeno_enable_cancel` (i due ultimi in `TELEGRAM_SINGLE_USE_ACTIONS`); `TELEGRAM_ZENO_SLUG`; `TelegramLaunchRefusal` (`agent_off_for_client`); `TelegramNotice` + `zeno_only_managers`; `TelegramOutboxIntent` + `zeno_enable` (`step`: `ask` | `enabled` | `cancelled` | `failed` | `offer_closed`); `TelegramPersonActions.orderToFury` restituisce anche `refusal`, nuovo `enableAgentForClient`; `TelegramBotStore.proposals.finishLaunch` accetta `refusal`, nuovo `finishZenoEnable`.

- `contracts/telegram.ts`: limiti (`TELEGRAM_*`), `TelegramUpdate` (sottoinsieme validato: `message` con text, voice, chat, from, `message_thread_id`, `is_topic_message`, `forward_origin`, `via_bot`, `sender_chat`, `reply_to_message`, `migrate_to_chat_id`; `callback_query`; `my_chat_member`), funzioni pure `telegramThreadOf`, `parseTelegramCommand`, `isNeverAnOrder`, `orderTextOf`, `telegramCallbackData`/`parseTelegramCallbackData`, righe del DB, `TelegramOutboxIntent` (unione discriminata: `order_proposal`, `order_outcome`, `status`, `order_done`, `agent_message`, `draft_ready`, `draft_confirm`, `draft_outcome`, `notice`, `callback_answer`), `TelegramNotice` (avvisi a testo fisso), `TelegramSendMessage`/`TelegramEditMessageText`/`TelegramButton`, `TelegramApiError`, `TranscriptionJobPayload`, `TranscriptResult`, `TRANSCRIBER_CAPABILITY`.
- `contracts/job.ts`: `JobKind` + `transcription`; `AgentLaunchRequest.dedupeKey`. `JobQueueRepository.findByDedupeKey`; `AgentLauncher.launch` con `dedupeKey` restituisce il job già accodato; `orderToFury` accetta `dedupeKey` (fatto in questo branch, con test).
- `contracts/ports.ts`:

```ts
interface TelegramApi {            // server fidato; FakeTelegramApi in Fase 1
  readonly kind: 'bot-api' | 'fake' | (string & {});
  readonly botUsername: string;
  sendMessage(input: TelegramSendMessage): Promise<{ messageId: number }>;
  editMessageText(input: TelegramEditMessageText): Promise<void>;
  answerCallbackQuery(input: { callbackQueryId: string; text?: string | null; showAlert?: boolean }): Promise<void>;
  getFile(fileId: string): Promise<{ filePath: string; fileSize: number | null }>;
  downloadFile(filePath: string, options?: { maxBytes?: number; signal?: AbortSignal }): Promise<Uint8Array>;
}
interface VoiceTranscriber {       // computer della squadra; FakeVoiceTranscriber in Fase 1
  readonly kind: 'whisper-cpp' | 'fake' | (string & {});
  available(): Promise<boolean>;
  transcribe(input: { audio: Uint8Array; mimeType: string; durationSeconds: number; language: 'it' }, signal?: AbortSignal)
    : Promise<{ text: string; language: string | null; durationMs: number }>;
}
interface VoiceAudioStore { put(…): Promise<{ path }>; get(path): Promise<Uint8Array>; remove(path): Promise<void> }
interface TelegramRepository {     // sessione della persona (UI e computer che trascrive)
  getMyLink, listLinks, createUserCode, unlinkUser, createGroupCode, listGroups, unlinkGroup, updateGroup, submitTranscript
}
interface TelegramBotStore {       // solo ruolo di servizio
  updates, contacts, links, groups, proposals, actions, statusMessages, views: TelegramRenderReader, outbox, sweep()
}
interface TelegramPersonActions {  // agire COME la persona (stessi controlli dell'app)
  orderToFury(userId, { workspaceId, clientId, text, dedupeKey })
    : Promise<{ ok: true; jobId } | { ok: false; reason; refusal?: 'agent_off_for_client' }>;
  decideDraft(userId, { workspaceId, draftId, decision }): Promise<{ ok: true } | { ok: false; reason }>;
  enableAgentForClient(userId, { workspaceId, clientId, agentSlug: 'nick-fury' }): Promise<{ ok: true } | { ok: false; reason }>; // 1.7
}
```

Le porte del bot stanno **fuori da `DataStore`**: `DataStore` lavora sempre con la sessione della persona, il bot con il ruolo di servizio. Il backend le implementa in `packages/db` e le collega al runtime del server.

## 7. Testi del bot (italiano, testo semplice)

| Intento / avviso | Testo |
| --- | --- |
| `order_proposal` | Ho capito: «<testo>». Lo passo a Zeno per <cliente>? [Vai] [Annulla] |
| `order_outcome` | Partito: Zeno è al lavoro per <cliente>. · Annullato da <persona>. · Scaduto: rimandalo se serve. · Non partito: <motivo dell'app>. (con Zeno spento: + "Il Capo o il Manager del cliente può accenderlo da qui." [Accendi Zeno]) |
| `zeno_enable` (1.7) | Accendo Zeno per <cliente>? Poi l'ordine torna qui da confermare. (<persona>) [Sì] [No] · Zeno acceso per <cliente> da <persona>. · Annullato: Zeno resta spento. · Zeno non acceso per <cliente>: riprova o accendilo dall'app. · Non partito: Zeno era spento per <cliente>. Ora è acceso (da <persona>): l'ordine è riproposto qui sotto. |
| `status` | vedi 3.4 |
| `order_done` | Fatto: l'ordine per <cliente> è concluso. Bozze da vedere: N. · Non riuscito: <errore breve>. + Apri in Live |
| `agent_message` | <Eroe> chiede: <testo> · <Eroe> segnala un problema: <testo> (+ Apri in Live) |
| `draft_ready` | Bozza pronta: <titolo> (<Eroe>). [Apri nell'app] [Approva] [Rifiuta] · per spese e pubblicazioni: "Si approva solo nell'app." |
| `draft_confirm` | Sicuro di approvare «<titolo>»? [Sì, approva] [Annulla] · Perché rifiuti «<titolo>»? Rispondi a questo messaggio con il motivo. [Annulla] |
| `draft_outcome` | Bozza approvata da <persona>. · Bozza rifiutata da <persona>: <motivo breve>. |
| `link_hint` | Non ti conosco ancora: collega il tuo account dall'app (Team → Telegram). |
| `help` | Comandi: /ordine <cosa fare> · un vocale · /collega <codice> · /scollega · /aiuto |
| `user_linked` / `group_linked` / `group_unlinked` | Fatto, <persona>: da ora i tuoi ordini partono come te. · Questo gruppo ora è di <cliente>. … · Gruppo scollegato da <cliente>. |
| `code_*` | Codice non valido. · Codice scaduto: generane uno nuovo dall'app. · Troppi tentativi: riprova tra un'ora. · Questo codice va usato (in privato / nel gruppo). |
| `telegram_taken`, `chat_taken`, `client_taken` | Questo account Telegram è già collegato a un'altra persona. · Questo gruppo è già collegato. · <cliente> ha già un gruppo: scollegalo dall'app. |
| `not_allowed` | Non hai il ruolo per farlo. |
| `orders_rate_limited`, `order_too_long`, `order_empty`, `voice_too_long` | Troppi ordini nell'ultima ora per questo gruppo. · Ordine troppo lungo (max 1000 caratteri). · Scrivi cosa fare dopo /ordine. · Vocale troppo lungo (max 2 minuti). |
| `no_transcriber`, `transcription_failed` | Non posso ascoltare i vocali adesso: scrivilo con /ordine … · Non sono riuscito a capire il vocale: scrivilo con /ordine … |
| `action_*`, `only_in_app`, `zeno_only_managers` | (risposta al tocco) Scaduto. · Già usato. · Non è tuo. · Non è più in attesa. · Si approva solo nell'app. · Solo il Capo o il Manager del cliente. |

I nomi (cliente, persona, eroe) e i titoli vengono dal DB al momento dell'invio; testo dell'ordine e righe della chat sono già limitati e ripuliti (niente `<`, `>`, link, email). Un messaggio non supera 3500 caratteri.

## 8. Limiti

| Limite | Valore | Dove |
| --- | --- | --- |
| Validità codici | 15 min, monouso, solo hash | `create_telegram_*_code` |
| Codici generati | 10 all'ora per persona | idem |
| Tentativi falliti di codice | 5 all'ora per account Telegram | `private.telegram_code_*` |
| Suggerimento "collega l'account" | 1 al giorno per account | `telegram_should_hint` |
| Ordini | 10 all'ora per gruppo (1–60, impostabile) | `create_telegram_order` |
| Testo dell'ordine | 1000 caratteri | idem, `submit_telegram_transcript` |
| Vocale | 120 s, 2 MB | idem, server |
| Proposta e [Vai] | 30 min | `telegram_sweep` |
| Seconda conferma (bozze e [Accendi Zeno]) | 5 min | `private.telegram_claim` |
| [Accendi Zeno] | 30 min dal "Non partito"; al massimo 3 riproposte per ordine | `finish_telegram_order_launch` |
| Pulsanti delle bozze | 72 h, e comunque finché la bozza è in attesa | trigger |
| Diretta | 3 h | `finish_telegram_order_launch`, `telegram_sweep` |
| Ritmo per chat | 1 alla volta, 1 s tra invii, 3 s tra modifiche, 18/min | `claim_telegram_outbox` |
| Tentativi di invio | 5, rispettando `retry_after` | `complete_telegram_outbox` |
| Trascrizione | 2 tentativi, 10 min in tutto | job, `telegram_sweep` |
| Conservazione | update, pulsanti e coda 7 giorni; codici 1 giorno dopo la scadenza; audio cancellato dopo la trascrizione | `telegram_sweep`, server |

## 9. Fase 1 (simulata) e produzione

| Pezzo | Fase 1 (`HQ_MODE=simulated`) | Produzione |
| --- | --- | --- |
| Ricezione degli update | il telefono simulato chiama il server di Next, che costruisce `TelegramUpdate` validi (update_id crescenti) | webhook → Edge Function `telegram-webhook`, header segreto verificato a tempo costante, 200 subito |
| Trasporto | `FakeTelegramApi` in memoria (messaggi, modifiche, pulsanti, file finti) | `BotApiTelegram` (HTTPS `api.telegram.org`), token dai segreti |
| Server fidato | `apps/web/server` con il ruolo di servizio della PGlite | Edge Function con `SUPABASE_SERVICE_ROLE_KEY` |
| Agire come la persona | `new BackendService(runtime, userId)` (`orderToFury`, `decideDraft`, `enableZenoForTelegram`) | connessione Postgres diretta (`SUPABASE_DB_URL`) con `set local role authenticated` + claim della persona, `AgentLauncher` con i manifest impacchettati, `decideDraft` del core |
| Svuotare la coda e scadenze | intervallo nel runtime (ogni 1 s la coda, ogni 60 s `telegram_sweep`) | Edge Function `telegram-outbox` chiamata da pg_cron + pg_net ogni minuto e dopo ogni webhook (e da un Database Webhook su `telegram_outbox`) |
| Audio | `MemoryVoiceAudioStore` | Storage privato `telegram-voice` |
| Trascrizione | **job `transcription` vero**, preso dal computer simulato che dichiara `transcriber`, con `FakeVoiceTranscriber` | job preso da un computer con whisper.cpp |

### Trascrizione in Fase 1: passa già dal job (decisione 150)

Il vocale finto del telefono porta con sé il testo che "dirà" whisper; `FakeTelegramApi.downloadFile` restituisce quei byte, `MemoryVoiceAudioStore` li tiene, il computer simulato (che dichiara `transcriber` se `HQ_TRANSCRIBER=fake`, default in simulazione) prende il job, `FakeVoiceTranscriber` li legge e `submit_telegram_transcript` consegna. Così la Fase 1 esercita proprio il confine di fiducia della produzione (job con capacità, consegna solo da chi tiene il job, proposta da confermare, nessun token al computer), il caso "nessun trascrittore" e i fallimenti; la trascrizione "in linea" nel server avrebbe nascosto tutto questo e andava comunque rifatta.

### Cosa serve per la produzione

1. **BotFather** (Giovanni): `/newbot` → nome "HQ Lab", username (es. `HqLabSalesBot`); `/setprivacy` → **Disable** (senza, nei gruppi il bot riceve solo comandi, risposte e menzioni: niente vocali) oppure il bot amministratore di ogni gruppo; `/setjoingroups` → Enable; `/setcommands`: `ordine - Manda un ordine a Zeno`, `collega - Collega questo gruppo a un cliente`, `scollega - Scollega questo gruppo`, `aiuto - Cosa so fare`; facoltativi `/setdescription` e l'immagine.
2. **Segreti della Edge Function** (`supabase secrets set …`): `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET` (1–256 caratteri `A-Za-z0-9_-`, casuale), `TELEGRAM_BOT_USERNAME`, `HQ_APP_URL`, `TELEGRAM_OUTBOX_SECRET` (per la chiamata di pg_cron). Mai nel repository, mai in `NEXT_PUBLIC_*`.
3. **Edge Functions** `telegram-webhook` e `telegram-outbox` con `verify_jwt = false` in `supabase/config.toml` (Telegram e pg_cron non mandano un JWT di Supabase: l'autenticazione è l'header segreto, confrontato a tempo costante). Il webhook lavora l'update (`handleUpdate`, pochi secondi) e risponde **200** se l'esito è `handled`, `ignored`, `duplicate` o `invalid`, **5xx** se è `error` (il bot ha già "dimenticato" l'update con `forget_telegram_update`, così Telegram lo rimanda con il suo ritardo crescente e il doppione non lo scarta); la coda in uscita si svuota dopo la risposta (`EdgeRuntime.waitUntil`). Rispondere 200 subito e lavorare dopo perderebbe i messaggi che falliscono.
4. **setWebhook**: `url = https://<progetto>.supabase.co/functions/v1/telegram-webhook`, `secret_token`, `allowed_updates = ["message","callback_query","my_chat_member"]`, `drop_pending_updates = true`, `max_connections = 5`.
5. **pg_cron + pg_net** (piano gratuito): ogni minuto `telegram-outbox` (coda + `telegram_sweep`).
6. **Trascrittore** su un computer della squadra (sempre acceso in ufficio): whisper.cpp compilato o scaricato, modello `ggml-small` (~470 MB, buon italiano; `ggml-base` se il computer è lento), ffmpeg per convertire OGG/Opus in WAV 16 kHz mono; variabili `HQ_TRANSCRIBER=whisper-cpp`, `HQ_WHISPER_BIN`, `HQ_WHISPER_MODEL`, `HQ_FFMPEG_BIN`. Nessun servizio a pagamento: tetto di spesa 0 €.
7. **Prima prova**: un gruppo di prova con un cliente di prova, Giovanni collegato, un `/ordine` scritto, poi un vocale.

## 10. Cosa fanno backend e frontend (file separati, nessuna sovrapposizione)

**Backend** (parte da `feat/telegram`):

1. `packages/core/src/telegram/` (nuovo, senza `node:*`, riusabile dalla Edge Function): `bot.ts` (`TelegramBot.handleUpdate`: idempotenza, comandi, ordini, vocali, pulsanti, risposte, `my_chat_member`, migrazioni; `drainOutbox`; `sweep`), `render.ts` (testi della sezione 7 da `TelegramRenderReader`, pulsanti da `actionsOf`, link "Apri in Live", hash del testo), `fakes.ts` (`FakeTelegramApi`, `FakeVoiceTranscriber`, `MemoryVoiceAudioStore`), `transcription-handler.ts` (gestore del job `transcription` per il worker), `index.ts`; esportazioni da `packages/core/src/index.ts`; test in `packages/core/test/telegram-*.test.ts`.
2. `packages/db/src/store/telegram.ts` (nuovo): `TelegramRepository` (sessione) e `TelegramBotStore` (servizio) sulle RPC e tabelle di questa migrazione; esportazioni da `packages/db/src/store/index.ts`; test in `packages/db/test/telegram-store.test.ts`.
3. `packages/runtime/src/local-runtime.ts`: capacità `transcriber` e gestore del job quando c'è un `VoiceTranscriber` disponibile.
4. `apps/web/server/telegram/` (nuovo): `sim-phone.ts` (account finti per le persone del seed, chat finte, conversione in `TelegramUpdate`), `person-actions.ts` (`TelegramPersonActions` con `BackendService`), wiring nel runtime (`apps/web/server/runtime.ts`: `rt.telegram`, intervalli di coda e pulizia, argomento `telegram` nell'hub); metodi in `apps/web/server/service.ts` e argomenti in `apps/web/server/rpc-args.ts`; `apps/web/src/data/backend-source.ts` (sostituisce gli stub con le RPC); test in `apps/web/server/telegram.test.ts`.
5. Nessuna chiamata a Telegram, nessun token: `BotApiTelegram` (HTTP vero) e le Edge Function sono della fase di produzione (scritte in `feat/telegram-vero`, sezione 12).

**Frontend**:

1. Team: sezione "Telegram" (`apps/web/src/app/(app)/team/…`): il mio collegamento (codice, link, scadenza con il conto alla rovescia, comando da copiare, "Scollega"), elenco dei collegamenti per il Capo con "Scollega" (telefono perso).
2. Scheda cliente (`apps/web/src/app/(app)/clienti/[slug]/…`): "Gruppo Telegram": codice e link "aggiungi al gruppo", gruppo legato, notifiche (`orders`/`all`), tetto orario, "Scollega" (solo Capo e Manager assegnato; gli altri vedono e basta).
3. Telefono simulato (nuovo componente, es. `apps/web/src/components/telegram/…`, aperto da un pulsante "Telefono" solo in modalità simulata): chat privata con il bot e gruppi finti, invio di testo, vocale finto (durata + testo da "dire"), inoltro finto, tocco dei pulsanti, risposta a un messaggio.
4. `apps/web/src/data/fixture-source.ts`: dati finti dei metodi Telegram (sostituisce gli stub) per le schermate senza backend.
5. Argomento in tempo reale `telegram` (già nel tipo `Topic`).

## 11. Passi che restano a Giovanni (per la produzione; il bot sul computer è in `docs/guide/telegram-bot.md`)

1. Confermare i default di `docs/DOMANDE.md` 20–26.
2. Per la produzione (non in Fase 1): creare il bot con BotFather, disattivare la privacy, scegliere il computer che trascrive e installarci whisper.cpp, mettere i segreti nella Edge Function e registrare il webhook (sezione 9).

## 12. Il bot vero (`feat/telegram-vero`, decisioni 163–172)

Due strade, stesso `TelegramBot` del core: **sul computer** (adesso, per provare con il Telegram vero di Giovanni) e **in produzione** su Supabase (scritta, non provata dal vivo).

### 12.1 Sul computer: long polling dentro l'anteprima

```
Telegram ◀── getUpdates (offset, 25 s) ── TelegramPoller ──▶ TelegramBot.handleUpdate ──▶ DB simulato (PGlite)
   ▲                                                              │ azioni COME la persona (BackendService)
   └──── sendMessage / editMessageText / answerCallbackQuery ── drainOutbox (subito dopo ogni update, poi ogni 1 s)
```

| Pezzo | Dove | Note |
| --- | --- | --- |
| `BotApiTelegram` | `packages/core/src/telegram/bot-api.ts` | `fetch` verso `https://api.telegram.org/bot<token>/<metodo>`; senza `node:*` (serve anche a Deno). `getMe`, `sendMessage`, `editMessageText`, `answerCallbackQuery`, `getFile`, `downloadFile` (a pezzi: si ferma oltre il limite senza leggere il resto), `getUpdates`, `deleteWebhook`, `setWebhook`, `getWebhookInfo` |
| Errori | idem | 429 → `rate_limited` con `retry_after`; 403 → `forbidden`; 400 "message is not modified" → l'edit si risolve in silenzio; 400 "message to edit not found" → `message_gone`; altro 400 → `bad_request`; rete, timeout, 5xx → `network`; 401 → `TelegramUnauthorizedError`; 409 → `TelegramConflictError` (`webhook: true/false`). Sono le eccezioni che `TelegramBot` e `drainOutbox` già gestivano con il finto |
| Pulsanti e risposta forzata | idem | Telegram ammette un solo `reply_markup`: con i pulsanti vincono loro (la proposta di rifiuto con [Annulla] chiede la risposta a parole, e `claim_telegram_reply` la lega comunque al messaggio del bot); senza pulsanti `force_reply` |
| `TelegramPoller` | `packages/core/src/telegram/poller.ts` | `allowed_updates = ["message","callback_query","my_chat_member"]`; backoff 1 s → 30 s (rispetta `retry_after`); un update in `error` non fa avanzare l'offset e si rivede (come il 5xx del webhook), con attese crescenti (1 s, 5 s, 30 s, 2 min) e saltato, con un avviso ben visibile, solo dopo 5 minuti di tentativi falliti; 401 e 409 non risolvibili fermano il ciclo con un messaggio chiaro; un solo ciclo per istanza |
| Accensione | `apps/web/server/telegram/real.ts`, `server.ts`, `runtime.ts`, `src/instrumentation.ts` | solo con `HQ_MODE=simulated` **e** `HQ_TELEGRAM=real`; il token è `TELEGRAM_BOT_TOKEN` dall'ambiente (`apps/web/.env.local`); `instrumentation.ts` fa partire il runtime all'avvio di Next (senza, partirebbe alla prima richiesta) |
| Offset | `hq_sim.state`, chiave `telegram_offset:<id del bot>` | per bot (cambiando bot non si riparte da un offset non suo); salvato dopo ogni gruppo di update |
| Un solo poller | il runtime è un singleton del processo (`globalThis`); `stop()` ferma il ciclo prima di chiudere il DB | un secondo processo sullo stesso bot riceve 409: si aspetta fino a 40 s (riavvio veloce), poi "chiudi l'altro" |
| Username | `getMe` all'avvio | sostituisce lo username finto: Team mostra `t.me/<bot vero>`; finché `getMe` non è andato (rete assente) si riprova con backoff e la creazione di un codice risponde con il motivo |
| Telefono simulato | `TelegramServer.phone = null` | `getTelegramPhone` restituisce `realBot: { state, botUsername, problem }` e nessuna chat; la pagina `/telefono` mostra "Bot vero attivo, usa Telegram" (o il problema); `simulateTelegram*` rispondono `blocked` |
| Vocali | `HQ_TRANSCRIBER=whisper` | `WhisperCppTranscriber` (`@hq/runtime/whisper`, `HQ_WHISPER_BIN`, `HQ_WHISPER_MODEL`, `HQ_FFMPEG_BIN`); con il bot vero il default è **off** e `fake` non è ammesso; whisper senza programma o modello = off con un avviso |

Il flusso dei vocali veri è lo stesso della simulazione: `getFile` + `downloadFile` (≤ 2 MB) → audio in memoria → job `transcription` → il computer con `transcriber` trascrive → proposta da confermare con Vai. Il token non passa mai dal job né dal DB.

**Segreto.** `TELEGRAM_BOT_TOKEN` vive solo nell'ambiente del processo di Next. `BotApiTelegram` toglie dal testo di ogni errore il token (anche da solo) e gli URL della Bot API; il formato del token è controllato all'avvio senza riportarlo; lo stato mostrato alla UI (`RealTelegramStatus`) non lo contiene mai. Test: nessun log, risposta RPC o riga del DB lo contiene.

### 12.2 In produzione: Edge Function (scritte, non provate dal vivo)

**Ordine del deploy**: prima le migrazioni (in particolare `20261220000200_telegram_accendi_zeno.sql`), poi le funzioni. Lo store del bot chiama sempre `finish_telegram_order_launch` con `p_refusal` e usa `finish_telegram_zeno_enable`: funzioni nuove su un DB senza quella migrazione farebbero fallire ogni esito di [Vai] (la proposta resterebbe `launching` fino alla pulizia).

Cartella `supabase/functions/`:

| File | Cosa fa |
| --- | --- |
| `telegram-webhook/index.ts` | `Deno.serve` sottile su `handleTelegramWebhook` (core): solo POST; `TELEGRAM_WEBHOOK_SECRET` mancante o malformato = 500; header `X-Telegram-Bot-Api-Secret-Token` confrontato a tempo costante (SHA-256 + OR delle differenze) = 401 se non coincide; corpo > 256 KB = 413; non JSON = 400; il bot e il DB si costruiscono solo dopo la verifica; esito `handled`/`ignored`/`duplicate`/`invalid` = 200, esito `error` = **500** senza dettagli (decisione 162); la coda in uscita parte con `EdgeRuntime.waitUntil` senza far aspettare la risposta |
| `telegram-outbox/index.ts` | `handleTelegramOutbox`: `Authorization: Bearer <TELEGRAM_OUTBOX_SECRET>` (≥ 16 caratteri, tempo costante); più giri di `drainOutbox` (il ritmo per chat lo decide il DB) entro 45 s, poi `telegram_sweep` e la pulizia degli audio; per pg_cron + pg_net ogni minuto |
| `_shared/bot.ts` | costruisce `TelegramBot` con il ruolo di servizio (`SUPABASE_SERVICE_ROLE_KEY`, solo qui), `BotApiTelegram`, `SupabaseVoiceAudioStore` e `createTelegramBotStore(new SupabaseGateway(client))` |
| `_shared/storage-audio.ts` | `VoiceAudioStore` sul bucket privato `telegram-voice` |
| `_shared/person-actions.ts` | vedi "Cosa manca" |
| `sync-shared.mjs` | copia il core necessario in `_shared/hq/` (vedi sotto) |
| `*/deno.json` | import map: `@hq/core` → `_shared/hq/core/edge.ts`, `zod`, `@supabase/supabase-js` |

**Come si riusa il core senza duplicarlo.** Il core è già scritto per Deno (niente `node:*`, import con `.ts`, solo `zod`). `supabase functions deploy` impacchetta solo `supabase/functions/`, quindi `pnpm edge:sync` (`sync-shared.mjs`) **copia** in `supabase/functions/_shared/hq/` (nel `.gitignore`: si rigenera e va rifatto prima di ogni deploy) i soli file che servono: la chiusura degli import di `packages/core/src/edge.ts` (contratti, bot, bot-api, render, webhook) e dello store del bot (`packages/db/src/store/telegram.ts`, `supabase-gateway.ts`, `gateway.ts`, `mappers.ts`). Lo script rifiuta qualunque `node:*`, import fuori dal pacchetto o specificatore assente dall'import map. `packages/db/tsconfig.edge.json` compila gli stessi file contro `edge.ts` (fa parte di `typecheck`) e `packages/core/test/edge-sync.test.ts` verifica copia e import. La logica HTTP delle funzioni sta nel core (`telegram/webhook.ts`), quindi si prova con Vitest; i `index.ts` sono poche righe.

**Passi di deploy** (a cura di Giovanni, dopo la sezione 9, punti 1–2):

1. `pnpm edge:sync`
2. `supabase secrets set --env-file <file fuori dal repository>` con `TELEGRAM_BOT_TOKEN`, `TELEGRAM_BOT_USERNAME`, `TELEGRAM_WEBHOOK_SECRET`, `TELEGRAM_OUTBOX_SECRET`, `HQ_APP_URL` (così il token non resta nella cronologia della shell)
3. `supabase functions deploy telegram-webhook --no-verify-jwt` e `supabase functions deploy telegram-outbox --no-verify-jwt` (Telegram e pg_cron non mandano un JWT di Supabase: l'autenticazione è il segreto)
4. Registrare il webhook, con token e segreto nell'ambiente: `node packages/core/scripts/telegram-webhook.ts set https://<progetto>.supabase.co/functions/v1/telegram-webhook` (`info` e `delete` per guardarlo o toglierlo). Un bot ha **o** il webhook **o** il long polling: dopo `set` l'anteprima del computer riceve 409.
5. pg_cron + pg_net: ogni minuto `POST …/functions/v1/telegram-outbox` con `Authorization: Bearer <TELEGRAM_OUTBOX_SECRET>`.

**Cosa manca in produzione** (e perché il comportamento di oggi è sicuro):

- **Agire come la persona.** `TelegramPersonActions` (`orderToFury`, `decideDraft`, `enableAgentForClient`) richiede in Deno una connessione Postgres diretta (`SUPABASE_DB_URL`) con `set local role authenticated` e i claim della persona, i manifest degli agenti impacchettati e `AgentLauncher` con uno `HqStore` su quella connessione. Non è scritto. `_shared/person-actions.ts` risponde sempre "fallo dall'app": il bot in produzione collega persone e gruppi, riceve ordini e vocali, mostra la proposta e consuma il tocco su Vai, ma l'ordine diventa "Non partito: da Telegram, in produzione, questa azione non è ancora attiva" e le bozze non si approvano dal gruppo; il [Sì] di [Accendi Zeno] risponde lo stesso motivo e Zeno si accende dall'app (in produzione il pulsante non compare comunque: compare solo con il rifiuto `agent_off_for_client`, e lì l'ordine non arriva mai al controllo di Zeno). Nessun potere in più, solo in meno.
- **pg_cron + pg_net: l'SQL non è scritto.** Manca la migrazione (o lo script) che programma `cron.schedule('telegram-outbox', '* * * * *', …)` con `net.http_post` verso `…/functions/v1/telegram-outbox` e l'intestazione `Authorization: Bearer <TELEGRAM_OUTBOX_SECRET>`. Il segreto non va scritto in chiaro nel comando schedulato (finirebbe in `cron.job`): va tenuto in **Supabase Vault** (`vault.create_secret`) e letto da `vault.decrypted_secrets` al momento della chiamata, con lo stesso valore messo in `supabase secrets set`. Anche l'eventuale Database Webhook su `telegram_outbox` è da configurare.
- **Le RPC con `SupabaseGateway` + ruolo di servizio non sono mai state provate su un Supabase vero.** Lo store del bot è provato su PGlite (`PgGateway`) e `SupabaseGateway` solo con un client finto: il comportamento di `supabase-js` con la chiave di servizio (`auth.getSession()` senza sessione, conversione dei tipi, `bigint` come testo, `rpc` che restituisce righe o scalari) può riservare sorprese al primo avvio vero. Va provato su un progetto Supabase di prova prima di fidarsene.
- **Provare le funzioni in Deno.** Qui non c'è Deno: l'import map, `Deno.serve` e `EdgeRuntime.waitUntil` non sono stati eseguiti. La logica è provata con Vitest (webhook, outbox, copia del core, tipi dello store contro `edge.ts`).
- Il computer che trascrive in produzione legge l'audio dallo Storage con la sua sessione (`VoiceAudioStore.get` nel worker): serve un'implementazione con `supabase-js` anche lì (oggi il worker usa quella in memoria dell'anteprima).
- Un test dal vivo contro Telegram (anche del long polling): solo quando Giovanni avrà il token.

### 12.3 Test senza rete

Nel core: `telegram-bot-api.test.ts` (metodi, 429, 403, 400, 401, 409, timeout, redazione del token, limite del download), `telegram-poller.test.ts` (offset, backoff, 409 con e senza webhook, 401, stop, update in errore), `telegram-webhook.test.ts`, `edge-sync.test.ts`. Nel web: `apps/web/server/telegram-real.test.ts` fa girare il poller con un `fetch` finto che restituisce update con la forma di quelli di Telegram (`/start <codice>`, `/collega`, `/ordine@bot`, `callback_query` di Vai, vocale con `getFile` e download) e verifica le chiamate `sendMessage`/`editMessageText`/`answerCallbackQuery` in uscita, l'offset nel DB, l'assenza del token ovunque, il telefono simulato spento e i problemi di configurazione.
