# Mettere HQ Lab in produzione: la guida unica

Questa guida segue l'ordine giusto: Supabase, Vercel, primo accesso, agenzie, il tuo computer, primo cliente. I dettagli e i motivi sono in `docs/PRODUZIONE.md` (§4, §5, §6, §8).

Regole che valgono sempre:

- La chiave **secret / service-role** di Supabase non va mai su Vercel, mai nel computer e mai in chat.
- I token di Google, Dropbox e Telegram restano nel portachiavi del tuo computer o nei connettori del tuo Claude Code.
- Claude prepara file e comandi. Gli account, le chiavi e i pulsanti nelle dashboard sono tuoi.

---

## 1. Supabase (una volta)

1. **Nuovo progetto.**
   - Vai su supabase.com → New project.
   - Piano: **Free**. Regione: **Central EU (Frankfurt)** (da "Need a specific region?").
   - GitHub: lascialo vuoto, lo schema si carica dall'SQL Editor.
   - Data access: **Enable Data API** e **Grant API access to new tables automatically** spuntati; "Enable RLS on new tables automatically" vuoto (le migrazioni attivano già le RLS su ogni tabella).
   - Salva la password del database nel tuo gestore di password.
2. **Prendi due valori.** Da Project Settings:
   - in **Data API** → **Project URL** (`https://<ref>.supabase.co`);
   - in **API Keys** → **Publishable key** (`sb_publishable_…`). Non serve la secret.
3. **Schema.**
   - Sul computer, nella cartella del progetto, lancia:

     ```powershell
     pnpm db:bundle
     ```

   - Apri `supabase/dist/schema.sql` e copia tutto. Contiene 43 migrazioni e nessun dato demo.
   - In Supabase → **SQL Editor** incollalo ed esegui con **Run**.
4. **Auth: indirizzi.**
   - Vai in Authentication → URL Configuration.
   - **Site URL**: l'indirizzo Vercel, per esempio `https://web-two-pi-0s8gckkuip.vercel.app`.
   - **Redirect URLs**, aggiungine tre:
     - `https://<il-tuo-indirizzo-vercel>/**`
     - `http://127.0.0.1:53682/**` (serve al login del computer)
     - `http://127.0.0.1:3100/**` (sviluppo, facoltativo)
5. **Auth: Google** (il metodo principale).
   1. In Google Cloud → Google Auth Platform: Branding (nome app, email), Pubblico **Esterno**, e tra i domini autorizzati `<ref>.supabase.co`.
   2. Client → crea un client di tipo **Applicazione web**, con redirect autorizzato `https://<ref>.supabase.co/auth/v1/callback`.
   3. Copia client id e secret in Supabase → Authentication → Sign In / Providers → **Google** e attivalo.
   4. Finché l'app Google è in **Test** (per pubblicarla Google vuole anche home page e pagina privacy), con Google entra solo chi è in Pubblico → **Utenti di prova** (massimo 100): aggiungi lì ogni persona che deve entrare. Basta per l'accesso: la sessione poi la tiene Supabase.
6. **Auth: link via email** (facoltativo: con Google non serve).
   0. Supabase lascia modificare i modelli delle email **solo dopo aver impostato un SMTP proprio** (punto 3). Senza, il link dell'email non arriva alla pagina `/auth/confirm` dell'app e l'accesso via email non funziona.
   1. In Authentication → Emails → **Magic link or OTP** (e anche **Confirm sign up**, che arriva a chi entra la prima volta), sostituisci il link del modello con:

      ```
      {{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=email&email={{ .Email }}
      ```

   2. Nel testo aggiungi anche il codice: `Codice: {{ .Token }}`. Serve al login del computer.
   3. Il servizio email incluso in Supabase manda poche email l'ora e solo alla tua squadra Supabase. Per mandare link a Filippo, Michele o Sales Process ti serve un SMTP gratuito (Brevo o Resend), da impostare in Authentication → Emails → SMTP. Con Google invece non serve niente.
7. **Sicurezza.**
   - Realtime → Settings: **"Allow public access" spento**.
   - Storage → Buckets: `telegram-voice` e `hq-import` devono risultare **Private**.
   - Integrations → **Cron** acceso.

## 2. Vercel

1. Vai in Project → Settings → **Environment Variables**, ambiente **Production**, e aggiungi queste variabili:

   | Variabile | Valore |
   |---|---|
   | `HQ_MODE` | `supabase` |
   | `NEXT_PUBLIC_SUPABASE_URL` | il Project URL del passo 1.2 |
   | `NEXT_PUBLIC_SUPABASE_ANON_KEY` | la **Publishable key** del passo 1.2 |
   | `HQ_APP_URL` | l'indirizzo dell'app, per esempio `https://web-two-pi-0s8gckkuip.vercel.app` (obbligatorio) |
   | `NEXT_PUBLIC_HQ_COMPUTER_DOWNLOAD_URL` | (facoltativa) l'indirizzo `https` dell'installer per Windows, quando l'hai pubblicato: serve al pulsante «Scarica l'installer» della pagina «Collega Claude». Senza, il pulsante resta spento |

2. **Non** impostare `NEXT_PUBLIC_HQ_DATA`, perché accenderebbe la demo.
3. Non mettere su Vercel la secret di Supabase, il token di Telegram o i segreti di Google.
4. Se per errore incolli una chiave secret, la build si ferma e lo dice. In quel caso ruota la chiave in Supabase.
5. Fai ripartire il deploy: **Deployments** → **Redeploy** dell'ultimo deploy (Vercel può chiedere un codice via email), oppure un push qualsiasi su `main`.
6. Usa il progetto Vercel che ha **Root Directory = `apps/web`** e framework Next.js: un progetto con la radice del repository e il tipo "Other" non costruisce l'app.

## 3. Primo accesso e super admin

1. Apri l'app ed entra con Google. Vedrai "Nessun workspace": è normale.
2. In Supabase → SQL Editor esegui una sola volta, con la tua email:

   ```sql
   insert into private.platform_admins (user_id)
   select id from auth.users where email = 'la-tua-email@esempio.it';
   ```

3. Ricarica l'app: compare la voce **Agenzie**.

## 4. Le due agenzie, separate

1. In **Agenzie** crea "Giovanni" e "Sales Process". Diventi Capo di entrambe.
2. Se Sales Process deve avere un suo Capo, dalla stessa pagina invitalo con la sua email.
3. HQ non manda email: copia il testo con l'indirizzo dell'app e mandaglielo tu.
4. Chi è invitato entra con Google e trova **"Inviti in attesa"**, con Accetta e Rifiuta. Nessuno entra in un'agenzia senza accettare.
5. Le due agenzie non si vedono tra loro:
   - una cartella Drive o Dropbox, una Location GHL o un account Meta si agganciano a **un solo** cliente in tutto il sistema;
   - da super admin vedi solo i dati di servizio delle agenzie di cui non sei membro.
6. Passi da un'agenzia all'altra con il selettore in alto.
7. In **Team** di ciascuna agenzia invita le persone (Filippo, Michele…). Anche loro accettano dopo l'accesso.

## 5. Il tuo computer (dove girano gli agenti)

Gli agenti girano solo qui, con **il tuo** Claude Code e i connettori del tuo piano.

### La via corta: un comando solo (per te e per i colleghi)

1. Installa Claude Code e collegalo al tuo piano (guida ufficiale: `https://docs.claude.com/en/docs/claude-code/setup`).
2. Apri **PowerShell normale** (Start, scrivi PowerShell, Invio): non come amministratore.
3. In HQ Lab apri **Collega Claude**, premi **Copia il comando** e incollalo. Ha questa forma:

   ```powershell
   irm https://<il-tuo-indirizzo>/collega.ps1?agenzia=<slug> | iex
   ```

4. Se manca Node.js 24, Git o pnpm, lo script scrive il `winget install …` da lanciare e si ferma. Installa, riapri PowerShell e incolla di nuovo lo stesso comando: non rifà da capo quello che c'è già.
5. Si apre il browser: entra con Google. Il computer parte da solo a ogni accensione di Windows, con una **piccola icona in basso a destra** (se non la vedi, clicca la freccia `^` accanto all'orologio; log in `%LOCALAPPDATA%\hq-lab\computer.log`).

Lo script scarica HQ Lab in `%USERPROFILE%\hq-lab`, scrive `.env.local` con i soli valori pubblici e lascia le altre righe. Per leggerlo prima apri `/collega.ps1` nel browser. **Per fermarlo: icona in basso a destra → clic destro → Esci** (chiude il computer e tutti i suoi processi e toglie l'icona). Dall'icona puoi anche aprire HQ Lab e il registro, riavviarlo e togliere o rimettere la spunta a «Avvia all'accensione del PC». Se l'icona non si vede: `%LOCALAPPDATA%\hq-lab\ferma-computer.cmd`. Con l'icona rossa («Entra con l'account giusto») rifai il comando Collega Claude scegliendo l'account con cui entri nell'app. Per aggiornare: incolla di nuovo il comando.

**Aggiornare i connettori.** I connettori del tuo Claude (GHL, Meta, Gmail…) si ricontrollano da soli all'avvio e ogni 15 minuti (puoi cambiarlo con `HQ_HEALTH_EVERY_MIN=<minuti>`, minimo 5, in `.env.local`). Se ne hai appena collegato uno su claude.ai, non aspettare: premi **Aggiorna i connettori** nella pagina «Collega Claude» (o in «Connessioni», scheda «Persone e computer»), oppure **icona in basso a destra → Aggiorna i connettori**. Le spie si aggiornano da sole in circa un minuto.

**Cosa resta a mano** (con `pnpm` dentro `%USERPROFILE%\hq-lab`):

- **Google Drive**: il client Google lo configura **il Capo di ciascuna agenzia** nell'app (Team e workspace → Google Drive, guida in `docs/guide/google-drive-agenzia.md`: progetto Google Cloud **Interno** nel Workspace dell'agenzia, client «App desktop»). Non serve più scriverlo in `.env.local` (resta solo come ripiego). Poi ognuno collega il proprio Drive: il comando unico te lo chiede alla fine («Collegare Google Drive per … adesso? (S/N)»), oppure a mano:

  ```powershell
  pnpm hq:computer drive login --agenzia giovanni
  ```

  ```powershell
  pnpm hq:computer drive login --agenzia sales-process
  ```

- altre agenzie su questo computer (lo slug lo vedi con `pnpm hq:computer agenzie`):

  ```powershell
  pnpm hq:computer abilita sales-process
  ```

- **Dropbox**: collega il connettore nel **tuo** Claude Code. Il token resta lì, mai nel database.
- **Browser per gli agenti**, facoltativo: segui `docs/guide/browser-degli-agenti.md`.

**Passa a Claude Code.** Il bottone di HQ Lab apre sul tuo computer una sessione di Claude Code per ogni agente: cosa serve, cosa accettare la prima volta e quanta memoria occupa sono in `docs/guide/passa-a-claude-code.md`.

### Il Capo, la prima volta

Il computer del Capo, al primo avvio, installa manifest e prompt degli agenti: lo fa da solo appena parte.

### La via lunga (a mano, se lo script non va)

1. `git pull` e `pnpm install` nella cartella del progetto.
2. Crea `.env.local` alla radice con `SUPABASE_URL`, `SUPABASE_ANON_KEY` (publishable) e `HQ_APP_URL`. Il client Google per Drive lo configura il Capo nell'app; in `.env.local` metti `HQ_GOOGLE_OAUTH_CLIENT_ID` e `HQ_GOOGLE_OAUTH_CLIENT_SECRET` solo come ripiego.
3. `pnpm hq:computer login --agenzia giovanni`, poi `pnpm hq:computer` e lascialo acceso.

## 6. Primo cliente

1. In **Clienti** → **Nuovo cliente**: nome, settore e, se ce l'hai, il link alla cartella Drive. Le sottocartelle le crea il tuo computer.
   - Premi **Rileva account da GHL e Meta** (nei collegamenti ai servizi): il tuo computer, con i connettori del tuo Claude, cerca in sola lettura la Location GHL e l'account Meta del cliente (circa un minuto, c'è l'indicatore e puoi annullare). Scegli l'account giusto per ogni servizio (o «nessuno»): il codice va nel campo e si salva con il cliente. Serve il computer acceso e GHL e Meta collegati in claude.ai; se un connettore manca, l'altro funziona comunque. Per un cliente già creato lo stesso pulsante è nella scheda, con «Collega».
2. Nella scheda cliente → **Storico**: carica documenti e chat passate, oppure indica la cartella Drive o Dropbox.
   - Il computer legge tutto e lo salva come **memoria condivisa del cliente**, visibile a chi lavora su quel cliente.
   - Alla fine ti lascia una bozza di riepilogo da approvare.
3. Accendi un agente sul cliente. La prima run produce solo **bozze**: niente parte senza la tua approvazione.

---

## Cosa va ancora provato dal vivo

Queste cose si possono verificare solo sul tuo computer e sugli account veri:

- primo `login` con la domanda sull'agenzia;
- il Capo di ciascuna agenzia crea il progetto Google Cloud **Interno** e salva il client in Team e workspace → Google Drive; poi `drive login --agenzia` per ciascuna agenzia (anche dalla domanda S/N del comando unico);
- aggiornamento dello schema già in produzione: `pnpm db:bundle --da 20261220002000` e incolla il file nell'SQL editor (la migrazione nuova è `20261220002000_drive_client_agenzia.sql`);
- nomi degli strumenti di Dropbox e Playwright MCP sulla versione installata (finché non sono confermati, quelle funzioni restano spente);
- caricamento dello storico nel bucket `hq-import` vero;
- modello dell'email di Supabase;
- «Passa a Claude Code»: la domanda sulla fiducia e l'avviso sui permessi nella finestra vera, i 19 agenti insieme con il pannello, lo spegnimento del computer (`docs/guide/passa-a-claude-code.md`).

Altro da sapere:

- **Vercel Hobby** è per uso non commerciale. Per un'agenzia serve Vercel Pro (circa 20 $/mese) o un altro host. Decidi tu (`docs/DOMANDE.md`, domanda 27).
- **Telegram** è un passo a parte, dopo: `docs/TELEGRAM.md` §12.2. Il token del bot va nei segreti delle Edge Function di Supabase, mai in chat.
