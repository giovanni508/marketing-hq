# Installare il computer di HQ Lab (per i colleghi)

Il "computer" di HQ Lab è un piccolo programma che resta acceso sul tuo PC e fa lavorare gli agenti con **il tuo** Claude Code, il **tuo** piano e i **tuoi** connettori. Non serve Node, Git né il terminale per installarlo.

Cosa ti serve: un PC Windows 10 o 11, un account Claude con un piano che include Claude Code, e l'invito del tuo Capo a un'agenzia di HQ Lab (con lo stesso indirizzo Google).

> Il programma non legge e non invia mai le tue credenziali di Claude: chiama solo il `claude` che hai già sul PC.

---

## 1. Scarica l'installer

Il tuo Capo ti dà il file `HQ-Lab-Computer-Setup-<versione>.exe` (o il link da cui scaricarlo). Salvalo, per esempio, in Download.

## 2. Windows ti avvisa: è normale

L'installer non è firmato (la firma costa e per un programma interno non la compriamo). Per questo Windows mostra la schermata blu **"Windows ha protetto il PC"** (SmartScreen).

1. Clicca **Ulteriori informazioni**.
2. Clicca **Esegui comunque**.

Se il file lo hai ricevuto dal tuo Capo, questo è il comportamento giusto. Se non sai da dove viene, non eseguirlo.

L'installazione è **per il tuo utente**: non chiede la password di amministratore, mette il programma in `%LOCALAPPDATA%\Programs` e al termine lo apre da solo.

## 3. Installa Claude Code (se non l'hai già)

Alla prima apertura il passo 1 della finestra controlla Claude Code. Se manca:

1. Premi **Apri la pagina di installazione** (è la pagina ufficiale: `https://code.claude.com/docs/en/setup`).
2. Segui i passi per Windows di quella pagina.
3. Premi il tasto Start, scrivi **PowerShell**, aprilo, scrivi `claude` e premi Invio. Segui le istruzioni per **accedere con il tuo account Claude** (il tuo piano).
4. Torna alla finestra di HQ Lab Computer e premi **Controlla di nuovo**. Deve comparire "Claude Code … è pronto".

HQ Lab Computer **non scarica e non installa nulla da solo**: la pagina la apri tu.

Serve la versione 2.1.295 o più recente. Se è più vecchia, in PowerShell scrivi `claude update`.

## 4. Entra con Google

Passo 2: premi **Entra con Google**. Si apre il browser: scegli lo **stesso account Google** con cui il tuo Capo ti ha invitato. Alla fine la pagina dice "Computer collegato": chiudila e torna alla finestra.

## 5. Abilita la tua agenzia

Passo 3: compare l'elenco delle agenzie di cui fai parte. **Nessuna è abilitata da sola.** Attiva l'interruttore solo delle agenzie per cui questo PC deve lavorare: le altre non prenderanno nessun lavoro da qui.

## 6. Collega Google Drive

Passo 4: per ogni agenzia abilitata premi **Collega Drive** e scegli l'account Google **di quell'agenzia** (non per forza il tuo personale). Ogni agenzia ha il suo collegamento, separato dalle altre. Puoi farlo anche dopo, dal menu dell'icona.

Poi premi **Fatto: lascia lavorare**. La finestra si chiude, ma il programma resta acceso.

---

## Di tutti i giorni

Vicino all'orologio (se non la vedi, clicca la freccia "Mostra icone nascoste") c'è l'icona **H**:

- **grigia**: non sei collegato;
- **gialla**: qualcosa da guardare (Claude Code non trovato o non collegato, nessuna agenzia abilitata, nessun contatto recente);
- **verde**: tutto a posto, il PC sta lavorando.

Passando il mouse sopra l'icona vedi chi sei, le agenzie abilitate, l'**ultimo battito** (l'ultima volta che il PC si è fatto vivo con HQ Lab) e se Claude Code è stato trovato. Tasto destro per il menu:

- **Apri HQ Lab**: la finestra della guida;
- **Abilita agenzie…**: la stessa finestra, per cambiare gli interruttori;
- **Collega Drive per agenzia**: un sottomenu con le tue agenzie abilitate;
- **Avvia con Windows**: acceso di default, il programma parte da solo quando accedi a Windows; spegnilo qui se non lo vuoi;
- **Esci**: ferma il computer. Mentre è spento gli agenti non lavorano con il tuo PC.

Il PC deve essere acceso, con la sessione Windows aperta e connesso a internet perché i lavori vengano eseguiti.

Con questa app il bottone **Passa a Claude Code** di HQ Lab per ora non funziona: serve il computer installato con il comando della pagina «Collega Claude» (vedi `docs/guide/passa-a-claude-code.md`).

## Se qualcosa non va

- **"Windows ha protetto il PC"**: vedi il punto 2, serve **Esegui comunque**.
- **Claude Code "non trovato" anche se l'hai installato**: chiudi e riapri HQ Lab Computer (Windows aggiorna l'elenco dei programmi solo all'apertura di un nuovo programma). Se non basta, esci da Windows e rientra.
- **"Claude Code non è collegato al tuo piano"**: apri PowerShell, scrivi `claude` e fai l'accesso.
- **"Accesso scaduto"**: premi di nuovo **Entra con Google**.
- **"porta di ritorno non disponibile"**: un altro programma usa la porta 53682; chiudilo (di solito è una finestra di accesso rimasta aperta) e riprova.
- **Non vedi la tua agenzia**: l'invito va accettato nell'app web di HQ Lab con lo stesso indirizzo Google; chiedi al tuo Capo.
- **Vuoi togliere tutto**: Esci dall'account nella finestra, poi Windows → Impostazioni → App → HQ Lab Computer → Disinstalla. Le tue credenziali restano solo nel Gestore credenziali di Windows e Disinstalla non le tocca; "Esci dall'account" toglie quella di HQ Lab.

Per i tecnici: dettagli, variabili e costruzione dell'installer in `docs/PRODUZIONE.md` §12. Chi ha il repository può ancora usare `pnpm hq:computer` come prima.
