# Il bot Telegram vero, sul tuo computer

Questa guida ti porta, passo passo, dal bot creato con BotFather fino al primo ordine mandato dal tuo Telegram vero (testo o vocale) e agli agenti che lavorano nel gruppo del cliente. Non serve un server, un indirizzo su internet o un abbonamento: il bot gira dentro l'anteprima di HQ Lab sul tuo computer (`apps/web`) e chiede a Telegram, ogni pochi secondi, se ci sono messaggi nuovi. Costa 0 €.

Finché il computer è spento o l'anteprima è chiusa, il bot non risponde: i messaggi aspettano su Telegram (per un giorno circa) e vengono letti alla riaccensione.

> Per provare senza Telegram vero c'è ancora il **Telefono** simulato (pagina Telefono dell'app, senza nessun token). Quando accendi il bot vero, il telefono simulato si spegne: la pagina Telefono ti dice solo se il bot è collegato.

---

## 1. Crea il bot con BotFather

1. Apri Telegram e cerca **@BotFather** (quello con la spunta blu).
2. Scrivi `/newbot`.
3. Ti chiede il **nome** che si vede nelle chat: scrivi `HQ Lab`.
4. Ti chiede lo **username**: deve finire con `bot` e non essere già preso, per esempio `HqLabAgenziaBot`.
5. BotFather risponde con un messaggio che contiene il **token**: una riga lunga come `123456789:AAF...`. Tienilo, ti serve al punto 3.

### Poi scrivi a BotFather queste impostazioni

- `/setprivacy` → scegli il tuo bot → **Disable**. **Serve**: con la privacy accesa, nei gruppi il bot vede solo i comandi e non riceve i vocali.
- `/setjoingroups` → scegli il bot → **Enable** (così lo puoi aggiungere ai gruppi).
- `/setcommands` → scegli il bot → incolla queste quattro righe:

```
ordine - Manda un ordine a Zeno
collega - Collega questo gruppo a un cliente
scollega - Scollega questo gruppo
aiuto - Cosa so fare
```

Facoltativo: `/setuserpic` per un'immagine e `/setdescription` per una frase di presentazione.

---

## 2. Il token è un segreto (cosa NON fare)

Il token è una password: chi lo ha può scrivere a nome del bot.

- **Non** incollarlo in una chat (nemmeno con me o con altri), in un messaggio, in una email, in uno screenshot.
- **Non** metterlo nel codice né in un file che finisce su GitHub. Il file `.env.local` che userai tra poco è già ignorato da git.
- Se per sbaglio lo hai mostrato a qualcuno: vai al punto "Spegnere tutto" qui sotto e revocalo subito (`/revoke`), poi ne hai uno nuovo.

---

## 3. Incolla il token nel file locale

1. Apri la cartella `apps/web` del progetto.
2. Copia il file `.env.example` e chiamalo `.env.local` (stessa cartella).
3. Nel nuovo `.env.local` compila queste due righe, senza spazi attorno all'uguale e senza virgolette:

```
HQ_TELEGRAM=real
TELEGRAM_BOT_TOKEN=123456789:AAF...il-tuo-token...
```

Le altre righe lasciale vuote per ora.

## 4. Riavvia l'anteprima

Ferma l'anteprima (nel terminale dove gira, `Ctrl + C`) e riavviala come sempre (`pnpm --filter @hq/web dev`). Nel terminale devi vedere una riga come:

```
[hq] telegram: bot vero collegato (@HqLabAgenziaBot), ricezione con long polling
```

Apri nell'app la pagina **Telefono**: deve dire "Bot vero attivo" con il nome del bot. Se dice un'altra cosa, vedi "Se qualcosa non va" in fondo.

---

## 5. Collega te stesso (la persona)

1. Nell'app vai su **Team** → sezione **Telegram** → **Collega Telegram**: appare un codice (vale 15 minuti) e un link.
2. Sul telefono apri una chat privata con il tuo bot (cerca lo username, premi **Avvia**).
3. Scrivi `/start <codice>` (per esempio `/start 3fa9c0d1b2e45f6a7b8c`), oppure apri il link `t.me/<bot>?start=<codice>` che l'app ti mostra.
4. Il bot risponde "Fatto, Giovanni: da ora i tuoi ordini partono come te." In Team compare il collegamento.

Ogni persona della squadra fa lo stesso con il proprio Telegram. I ruoli restano quelli dell'app: un Viewer non può collegarsi.

## 6. Crea il gruppo del cliente e collegalo

1. In Telegram crea un **gruppo** (o un supergruppo con i Topic, un Topic per cliente) per il cliente, per esempio "Palestra Demo · HQ".
2. **Aggiungi solo la squadra interna.** Mai il cliente finale: nel gruppo gli agenti scrivono a che punto sono, e tutti quelli che ci sono dentro possono vederlo.
3. Aggiungi il bot al gruppo (dal nome del gruppo → Aggiungi membri → cerca il bot).
4. Nell'app apri la **scheda del cliente** → **Gruppo Telegram** → genera il codice.
5. Nel gruppo scrivi `/collega <codice>` (oppure usa il link "aggiungi al gruppo" dell'app, che aggiunge il bot e manda il codice da solo).
6. Il bot risponde "Questo gruppo ora è di <cliente>". Solo il Capo, o il Manager assegnato a quel cliente, può collegare un gruppo.

## 7. Accendi Zeno per il cliente

Zeno parte solo se è **acceso per quel cliente**: nell'app, scheda cliente → Agenti → Zeno (Nick Fury) → acceso. Di default è spento.

## 8. Prova con un ordine scritto

Nel gruppo scrivi:

```
/ordine prepara gli annunci di Natale
```

Il bot risponde con la proposta "Ho capito: «prepara gli annunci di Natale». Lo passo a Zeno per <cliente>?" e due pulsanti **Vai** e **Annulla**. Premi **Vai** (solo chi ha mandato l'ordine, o un Capo, può farlo): nel gruppo compare un messaggio di stato che si aggiorna mentre Zeno e la squadra lavorano. A fine lavoro il bot scrive "Fatto" e quante bozze ci sono da vedere.

Cose da sapere:

- **Le bozze si approvano nell'app.** Dal gruppo vedi "Bozza pronta" con il pulsante **Apri nell'app**. Quelle che costano soldi o pubblicano qualcosa si approvano **solo** nell'app.
- **I link "Apri in Live"** funzionano solo sul tuo computer (`localhost`), quindi nel gruppo appaiono come riga di testo, non come pulsante.
- Un messaggio che inizia con `@nomedelbot ...` vale come `/ordine`. Tutto il resto del gruppo il bot lo ignora.

---

## 9. I vocali (trascrizione in locale, gratis)

Per i vocali il computer trascrive da solo con **whisper.cpp**: l'audio non esce dal tuo computer e non c'è nessun servizio a pagamento. Senza questi passi il bot funziona lo stesso, ma a un vocale risponde "Non posso ascoltare i vocali adesso: scrivilo con /ordine …". **Non** viene mai usato un trascrittore finto con il bot vero.

HQ Lab non scarica e non installa niente da solo. Tu devi procurarti tre cose:

1. **whisper.cpp** (il programma). Dalla pagina delle release del progetto (`github.com/ggml-org/whisper.cpp`, voce *Releases*) scarica la versione per Windows (un file zip con "bin" e "x64" nel nome), decomprimilo in una cartella tua, per esempio `C:\hq-tools\whisper\`. Il programma si chiama `whisper-cli.exe` (nelle versioni vecchie `main.exe`). I nomi esatti dei file possono cambiare: se non trovi `whisper-cli.exe`, cerca l'eseguibile nella cartella `Release`.
2. **Un modello per l'italiano.** Dalla pagina dei modelli (`huggingface.co/ggerganov/whisper.cpp`) scarica **`ggml-small.bin`** (circa 470 MB): buon italiano, tempi ragionevoli. Se il computer è lento prova `ggml-base.bin` (più piccolo, meno preciso). Non usare i modelli che finiscono con `.en`: sono solo per l'inglese. Mettilo nella stessa cartella.
3. **ffmpeg** (converte l'audio di Telegram in un formato che whisper capisce). Per sapere se ce l'hai apri un terminale e scrivi `ffmpeg -version`: se risponde con un numero di versione, ce l'hai e non devi fare altro. Altrimenti installalo (per esempio `winget install Gyan.FFmpeg`) e riapri il terminale.

Poi, in `apps/web/.env.local`, aggiungi (adatta i percorsi; usa le barre normali `/` o doppie `\\`, senza virgolette):

```
HQ_TRANSCRIBER=whisper
HQ_WHISPER_BIN=C:/hq-tools/whisper/whisper-cli.exe
HQ_WHISPER_MODEL=C:/hq-tools/whisper/ggml-small.bin
HQ_FFMPEG_BIN=
```

`HQ_FFMPEG_BIN` lascialo vuoto se `ffmpeg -version` funziona; altrimenti scrivi il percorso completo di `ffmpeg.exe`. Riavvia l'anteprima. Nella pagina **Telefono** la riga "Vocali" deve dire "attivi".

Per provare: nel gruppo del cliente manda un vocale (massimo 2 minuti) tenendo premuto il microfono. Dopo qualche secondo il bot risponde "Ho capito: «…»" con **Vai** e **Annulla**. **Leggi sempre il testo prima di premere Vai**: la trascrizione può sbagliare, e quello che vedi è esattamente quello che parte.

Il computer deve essere acceso, con l'anteprima in funzione, perché il vocale venga trascritto.

### Dettare un ordine dalla Caverna (microfono)

Con gli stessi passi (whisper.cpp, modello, ffmpeg, `HQ_TRANSCRIBER=whisper`) la casella degli ordini a Zeno ha un **microfono**. Tieni premuto (o tocca per cominciare e tocca di nuovo per fermare), parla fino a 2 minuti, e dopo qualche secondo il testo compare nella casella. **Rileggilo e correggilo: non parte nulla finché non premi Ordina.** Il browser ti chiede il permesso del microfono solo la prima volta che lo tocchi; se lo neghi, il messaggio dice come riattivarlo (icona del lucchetto accanto all'indirizzo). Su un indirizzo non protetto (http) il microfono funziona solo su `localhost`.

L'audio passa dal tuo computer e dalla stessa trascrizione dei vocali di Telegram, e si cancella appena il testo è pronto. Il pulsante è spento, con il motivo, se non c'è whisper.cpp ("Per dettare serve whisper.cpp sul computer: vedi la guida"), se nessun computer che trascrive è acceso, o per il ruolo Viewer. Con `HQ_TRANSCRIBER=fake` (solo simulazione) è una **simulazione dichiarata**: registra, ma l'audio non viene ascoltato e nella casella compare un testo d'esempio che comincia con "[trascrizione simulata]".

---

## Se qualcosa non va

La pagina **Telefono** e il terminale dell'anteprima dicono quasi sempre il perché.

| Cosa vedi | Cosa significa |
| --- | --- |
| "Manca TELEGRAM_BOT_TOKEN" | La riga nel `.env.local` è vuota o scritta male, oppure hai dimenticato di riavviare. |
| "Telegram non accetta il token (401)" | Il token è sbagliato o è stato revocato: copialo di nuovo da BotFather (`/mybots` → il bot → API Token). |
| "Un altro programma sta già ricevendo i messaggi di questo bot" | Un altro computer, o un'altra anteprima ancora aperta, usa lo stesso bot. Un bot può essere ascoltato da un posto solo: chiudi l'altro. |
| "Il bot ha un webhook attivo" | In passato il bot è stato collegato a un indirizzo su internet. Metti `HQ_TELEGRAM_DELETE_WEBHOOK=1` nel `.env.local`, riavvia: lo tolgo io. **Attenzione:** se quel bot è già quello di produzione, togliergli il webhook lo spegne (le Edge Function non ricevono più nulla). Vedi il consiglio qui sotto. |
| Il bot non risponde nel gruppo, ma risponde in privato | La privacy è ancora accesa: BotFather → `/setprivacy` → Disable, poi togli il bot dal gruppo e aggiungilo di nuovo. |
| "Non ti conosco ancora" | Quell'account Telegram non è collegato: punto 5. |
| Il vocale riceve "scrivilo con /ordine" | La trascrizione non è accesa o i percorsi del punto 9 non sono giusti. |

## Consiglio: un bot per le prove e uno per la produzione

Un bot può essere ascoltato da **un posto solo**: o dal webhook di produzione, o dal tuo computer. Per le prove crea con BotFather un **secondo bot** (per esempio `HqLabProvaBot`) e usa il suo token nel `.env.local`. Così non rischi di togliere il webhook al bot vero, né di far litigare due programmi sullo stesso bot. Quando passi alla produzione crei o riusi il bot "vero" e i gruppi dei clienti si ricollegano a lui.

## Spegnere tutto

- **Per fermare il bot sul computer:** nel `.env.local` cancella la riga `HQ_TELEGRAM=real` (o lasciala vuota) e riavvia l'anteprima. Il bot smette di ascoltare; l'app torna al telefono simulato. I collegamenti di persone e gruppi restano e riprendono a funzionare quando riaccendi.
- **Per rendere inutilizzabile il token** (se lo hai condiviso, o per chiudere il bot del tutto): su Telegram scrivi a BotFather `/revoke`, scegli il bot: il vecchio token smette subito di funzionare e BotFather ne dà uno nuovo. Sostituiscilo nel `.env.local` se vuoi continuare.
- **Per scollegare un gruppo:** nel gruppo `/scollega`, o dalla scheda cliente.
- **Per scollegare una persona** (per esempio un telefono perso): Team → Telegram → Scollega.

## Per la produzione

Quando HQ Lab girerà su Supabase, il bot non starà più sul tuo computer ma in due Edge Function. È scritto in `docs/TELEGRAM.md` (sezione 12.2: cosa c'è e cosa manca) e per ora non è provato dal vivo.
