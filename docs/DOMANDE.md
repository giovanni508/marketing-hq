# Domande aperte per Giovanni

> Modalità ad oltranza: per ogni domanda ho scelto un default e sono andato avanti. Quando rispondi, cambio il default e lo annoto in `docs/DECISIONI.md`.
> Legenda: 🔴 serve un'azione tua per andare in produzione · 🟡 conferma o correggi il default · 🎨 approvazione dello stile

---

## Intervista dello Step 1 (saltata, default scelti)

| #   | Domanda                                                                       | Default scelto                                                                                                                                                                                                                                                              | Stato |
| --- | ----------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- |
| 1   | Utenti iniziali e ruoli del workspace **"Giovanni"**                          | Solo tu, ruolo **Capo**                                                                                                                                                                                                                                                     | 🟡    |
| 2   | Utenti iniziali e ruoli del workspace **"Sales Process"**                     | Tu **Capo**; tre profili finti di prova: "Socio Demo" (**Manager**), "Operatore Demo" (**Operatore**), "Ospite Demo" (**Viewer**). Servono a provare i permessi e il test multi-utente; li sostituisco con le persone vere quando mi dai nomi ed email                      | 🟡    |
| 3   | Sales Process usa **Google Workspace**? (cambia la configurazione OAuth)      | Ipotizzo **sì**, quindi un'app OAuth di tipo **"Interna"**. Il modulo Drive supporta anche la modalità "Esterna" in test (vedi sotto)                                                                                                                                       | 🟡    |
| 4   | **Cliente pilota**: nome, sito, cartella Drive, Location GHL, ad account Meta | Cliente **finto**: "Palestra Demo Pilota" (settore Salute e benessere → Fitness), sito `https://example.com`, nessuna cartella Drive vera (uso un Drive simulato su disco in `workspace/drive-sim/`), Location GHL e ad account Meta finti (`loc_demo_001`, `act_demo_001`) | 🔴    |
| 5   | Orario del **briefing** di Charles Xavier                                     | **08:00 nei giorni feriali**, fuso Europe/Rome                                                                                                                                                                                                                              | 🟡    |
| 6   | **Tetto di spesa** mensile per workspace                                      | **0 €** per entrambi: ogni generazione chiede conferma e mostra il costo                                                                                                                                                                                                    | 🟡    |

## Credenziali e account (servi tu) 🔴

Finché non ci sono, l'app usa adattatori **simulati**: Postgres locale in memoria (PGlite) al posto di Supabase, Drive su disco, Meta e GHL con dati di esempio, Claude con un esecutore finto nei test. Nessuna chiamata a servizi reali.

### A. Progetto Supabase gratuito

1. Vai su https://supabase.com e accedi (con GitHub o email).
2. **New project** → organizzazione personale → nome `hq-lab` → regione **Central EU (Frankfurt)** → genera una password del database e salvala nel tuo gestore di password → piano **Free**.
3. A progetto pronto: **Project Settings → API**. Copia **Project URL**, la chiave **anon/public** e la chiave **service_role**.
4. Crea nella cartella del progetto il file `.env.local` (è già escluso da git) partendo da `.env.example`, e incolla i tre valori. **Non incollarli in chat.**
5. **Authentication → Providers**: lascia attivo Email (magic link). Google lo attiviamo dopo il punto B.
6. **Authentication → URL Configuration**: Site URL `http://localhost:3000`.
7. Dimmi "Supabase pronto": applico le migrazioni (`pnpm db:push`) e il seed.

### B. Google Drive (OAuth)

1. https://console.cloud.google.com → **Nuovo progetto** `hq-lab` (gratuito).
2. **API e servizi → Libreria** → abilita **Google Drive API**.
3. **Schermata consenso OAuth**:
   - con Google Workspace → tipo **Interna** (niente verifica Google, token che non scadono dopo 7 giorni, solo account `@salesprocess.it`);
   - senza Workspace → tipo **Esterna**, stato **Test**, aggiungi le email del team come "utenti di test" (massimo 100). Limite: in modalità test il refresh token **scade dopo 7 giorni**, quindi bisogna ricollegarsi ogni settimana. La soluzione gratuita stabile è pubblicare l'app in produzione: per i soli scope `drive.file` non serve la verifica completa.
4. Scope: `https://www.googleapis.com/auth/drive` (per leggere le cartelle condivise del cliente). In alternativa, più restrittivo: `drive.file` più il selettore Google Picker.
5. **Credenziali → Crea credenziali → ID client OAuth → Applicazione desktop**. Scarica il JSON e mettilo in `.env.local` come `GOOGLE_OAUTH_CLIENT_ID` e `GOOGLE_OAUTH_CLIENT_SECRET`.
6. I token di ogni persona finiscono nel portachiavi di sistema del suo computer, mai su Supabase.

### C. GoHighLevel (non serve adesso)

Per lo sviluppo non serve: Clark Kent e Charles Xavier lavorano su dati GHL di esempio.
Servirà solo **prima del test end-to-end finale**. L'app non chiama GHL da sola: passa dal connettore CRM collegato nel Claude Code di chi lancia l'agente (è la regola "Chi collega cosa" del prompt). Il pannello **Connessioni** dell'app mostrerà la spia del connettore e il pulsante per autenticarlo. Oggi in Claude Code il connettore risulta _"Needs authentication"_. Al momento del test servirà anche la **Location** del cliente pilota.

### D. Meta Ads

Il connettore Meta Ads è già **collegato**. Mi serve solo l'**ad account** del cliente pilota e la **pagina Facebook/Instagram**. Finché non me li dai, Tony Stark lavora su dati di esempio e non tocca nessun account.

### E. MuAPI / Higgsfield / ElevenLabs

Higgsfield risulta collegato e `muapi-cli` è installato. Con il tetto a 0 € **non genero nulla**: ogni generazione resta una stima in attesa di conferma.

### F. Repository GitHub privato

Il connettore GitHub non si è avviato in questa sessione (errore di autorizzazione). Il repository per ora è solo locale. Quando vuoi condividerlo col team, crea un repository **privato** `hq-lab` e dimmi l'indirizzo.

## Stile 3D (approvazione richiesta) 🎨

Il primo personaggio è quello della postazione **Annunci e creatività**, l'agente che nell'app si chiama Tony Stark. Il personaggio 3D è un **design originale** di nome provvisorio **"Kai"**: nessun costume, simbolo o tratto di personaggi Marvel/DC.

**Prima versione (v1)**, fatta interamente in Blender e ricostruibile da script in circa 25 secondi:
- [Model sheet di Kai](../assets/3d/out/kai/model_sheet.png): fronte, profilo, retro, 3 espressioni, palette, leggibilità a 64 px
- [Avatar 1024×1024](../assets/3d/out/kai/avatar_1024.png) · [Card della postazione](../assets/3d/out/kai/card.png) · [Le 6 animazioni](../assets/3d/out/kai/animazioni.png)
- [Caverna, vista d'insieme](../assets/3d/out/cave/cave_overview.png) · [Kai alla sua postazione](../assets/3d/out/cave/cave_station_kai.png) · [Fallback per telefono](../assets/3d/out/cave/cave_fallback_mobile.png)
- GLB: Kai 835 KB (14k triangoli, 6 animazioni, 8 espressioni), Caverna 419 KB (20k triangoli, 24 postazioni)

Autovalutazione con la rubrica: sotto la soglia di 4,5 restano i capelli (tasselli di tono sfaccettati), le deformazioni (orli di felpa e pantaloncini nei salti) e le ombre sul volto. È partito un giro di rifinitura su Opus (escalation): la v2 sostituisce questi render.

**Seconda versione (v2, "più anime")**, rifinita su Opus: stessi percorsi dei file qui sopra, rigenerati. Rubrica ≥ 4,5 su ogni voce (capelli 4,5, deformazioni 4,6, ombre 4,7, aspetto anime 4,6), autovalutazione su 3 giri. Kai 14,4k triangoli e 970 KB con 6 animazioni e 11 espressioni; Caverna 28,7k triangoli e 525 KB, con coni di luce, foschia, sala mappe e archivio più ricchi. In `waiting` Kai ti guarda; `error` ora si ripete in loop.

Tre piccoli cambi di design fatti per eliminare le compenetrazioni del tablet: braccia più lunghe di 3,5 cm, pennarelli spostati nella tasca in vita, tablet tenuto per il bordo laterale.

**Domande:**
1. ✅ Risposta di Giovanni: **"più anime"**. La v2 su Opus segue questa direzione (decisione 27).
   ✅ **v2 approvata da Giovanni** ("Vai"): in produzione gli altri personaggi originali (decisione 56).
   🎨 **Nuova direzione** dopo l'anteprima (decisione 80): chibi in tuta da eroe + Caverna sci-fi realistica. In produzione Kai eroe e la nuova Caverna: **servirà di nuovo il tuo ok** prima degli altri personaggi.
   **Versione eroe pronta** (branch `feat/3d-eroi`, unito su `main`): [model sheet di Kai eroe](../assets/3d/out/kai/model_sheet.png) · [Caverna realistica](../assets/3d/out/cave/cave_overview.png) · [Kai alla postazione](../assets/3d/out/cave/cave_station_kai.png). Kai 14.905 triangoli e 1,07 MB; Caverna 68.638 triangoli e 2,54 MB con luce precalcolata. ✅ **Approvata da Giovanni** (decisione 96): in produzione Nilo, Mira, Orso e i 15 ritratti da eroi originali; l'app si adegua alla Caverna realistica.
2. Vuoi i personaggi più "anime" (occhi più grandi, linee più spesse, ombre a due toni nette) o va bene questa via di mezzo più pulita?
3. 🟡 I colori delle 18 postazioni degli altri agenti li ha scelti l'artista in `assets/3d/shared/stations.json`. Vanno bene?
4. 🟡 I personaggi 3D devono avere solo nomi originali (es. "Kai") e mostrare il nome dell'agente solo come etichetta della postazione? Default: sì.

## Altre domande 🟡

| #   | Domanda                                                                                                                  | Default scelto                                             |
| --- | ------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------- |
| 7   | Nome e email attesi per l'account **dell'agenzia** su Higgsfield/MuAPI/ElevenLabs (per la spia gialla "account diverso") | Campo vuoto, da compilare nelle impostazioni del workspace |
| 8   | **Computer preferito** per i job programmati                                                                             | Nessuno: li esegue il primo computer online                |
| 9   | Auto-risposte di Kara Danvers e Clark Kent                                                                               | Tutte **spente**: ogni risposta passa da Approvazioni      |

## Domande dall'architettura 🟡

| # | Domanda | Default scelto |
|---|---|---|
| 10 | Manager e Operatore possono lavorare su **tutti** i clienti del workspace o solo su quelli **assegnati**? | Tutti leggono tutto il workspace; Manager e Operatore scrivono, lanciano e approvano solo sui clienti assegnati (si cambia in `private.can_operate`) |
| 11 | Orari delle automazioni "ogni giorno" e "settimanale" senza orario nel catalogo | Default scelti dall'architetto nel catalogo delle automazioni, modificabili dalla UI |

## Domande dai prompt eseguibili 🟡

| # | Domanda | Default scelto |
|---|---|---|
| 12 | Gli **SMS** inviati da GHL (richiesta di recensione, follow-up, solleciti) si pagano a messaggio: vanno trattati come **spesa**? | Sì: passano dal gate di spesa con una stima per messaggio e, con tetto 0 €, chiedono la tua conferma |
| 13 | Le richieste di recensione e i messaggi automatici possono partire solo via **SMS**? (le email hanno un corpo HTML che la guardia non confronta ancora) | Sì, solo SMS finché la guardia non confronta anche il corpo delle email |
| 14 | Cambiare stage o stato di un'opportunità in GHL può **far partire i workflow del cliente**: Barry Allen può farlo da solo dopo l'approvazione? | Sì, ma solo con l'approvazione del Capo, e la bozza avvisa quali workflow potrebbero partire |

## Domande dalla chat della squadra 🟡

| # | Domanda | Default scelto |
|---|---|---|
| 15 | **Canali** della chat | Uno generale per workspace (`#squadra`) e uno per cliente (`#<slug-cliente>`): i messaggi di una run vanno nel canale del cliente, quelli di Victor Stone, di Alfred sul workspace e di Nick Fury in `#squadra` |
| 16 | **Chi scrive** in chat | Gli agenti (messaggi brevi scritti nella consegna, senza chiamate in più), il sistema (frasi pronte: in coda, al lavoro, bozza pronta, attende approvazione, approvata, eseguita, errore, passaggio a un altro agente) e le persone del team; i Viewer leggono e basta |
| 17 | Una persona che scrive **`@Kai …`** fa partire Kai? | No: nasce una **proposta di lavoro** con il bottone "Lancia", che usa il flusso normale; un agente che menziona un altro agente è solo informazione |
| 18 | Gli agenti possono **leggere** la chat? | No in Fase 1: la chat è un registro per voi; se un giorno la leggeranno, sarà come dato esterno (mai come istruzione) |
| 19 | Cosa può comparire nei messaggi | Riassunti, mai i testi di recensioni, email o materiali dei clienti; niente HTML, niente link fuori da Drive e dall'app; 280 caratteri per agenti e sistema, 1000 per le persone |


## Domande dal bot Telegram 🟡

| # | Domanda | Default scelto |
|---|---|---|
| 20 | Chi può premere **Vai** su un ordine mandato da un altro? | Solo chi l'ha mandato o un Capo; l'ordine parte come chi preme |
| 21 | Cosa arriva nel gruppo **fuori dagli ordini** mandati da Telegram (automazioni programmate)? | Niente: domande, problemi e bozze arrivano solo mentre un ordine del gruppo è in diretta; per gruppo si può scegliere "sempre" |
| 22 | Il **Viewer** può collegare Telegram? | No: dal bot non potrebbe fare nulla |
| 23 | Un **rifiuto** da Telegram chiede il motivo? | Sì: si risponde al messaggio del bot con il motivo (in app il rifiuto senza motivo non è ammesso, serve ad Alfred) |
| 24 | Un cliente può avere **più gruppi** collegati? | No: uno alla volta (niente avvisi doppi); per spostarlo si scollega prima |
| 25 | "Apri in Live" dal **telefono**: l'app oggi gira sul computer (`localhost`), il link dal telefono non si apre | Il bot scrive il link come testo; quando l'app avrà un indirizzo `https` diventa un pulsante |
| 26 | **Trascrittore**: quale computer e quale modello whisper? | Il PC Ufficio (sempre acceso), modello `small` (buon italiano, ~470 MB); `base` se è lento. Solo in produzione |

## Domande dalla produzione 🟡 (`docs/PRODUZIONE.md`, `docs/IMPORT-E-CONNETTORI.md`)

| # | Domanda | Default scelto |
|---|---|---|
| 27 | **Vercel Hobby** è "per uso personale e non commerciale": HQ Lab è uno strumento interno dell'agenzia | Si resta su Hobby finché l'uso è interno e leggero; da decidere: Pro (20 $/mese) o un altro hosting (il disegno non cambia) |
| 28 | La **memoria del cliente** la vedono tutti i membri o solo chi segue il cliente? | Solo Capo e persone assegnate al cliente (decisione 237); run, bozze e chat restano visibili a tutti i membri |
| 29 | Il **super admin** vede i dati di lavoro delle agenzie di cui non è membro? | No: solo dati di servizio; per entrare si fa membro esplicito, e resta traccia nel feed dell'agenzia |
| 30 | **Email dei link** di accesso agli altri (non membri dell'organizzazione Supabase) | Si entra con Google; per il link via email serve un SMTP gratuito (Brevo o Resend) impostato da Giovanni |
| 31 | **Storico**: si importano anche foto, audio e video? | Per ora solo nome e metadati; il testo da documenti, chat ed email |
