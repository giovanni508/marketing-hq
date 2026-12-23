# Bozze

Ogni lavoro che va verso l'esterno (invio, pubblicazione, modifica di account, budget, fatture, spese) diventa
prima una bozza qui. Niente parte senza una bozza approvata dal Capo nella sessione madre.

- Nome del file: `AAAA-MM-GG-<eroe>-<cliente>-<azione>.md` (modello in `_modello.md`).
- `agente:` è il nome dell'eroe (es. `Kai`). `strumenti:` sono gli strumenti che l'agente userà, come
  `connettore/strumento` separati da virgole (per GoHighLevel `ghl/execute_operation:<operationId>`; per il
  browser `browser/<dominio>`). `cliente:` è la cartella del cliente: per Meta la guardia prende da lì l'ad account.
- Stati: `da-approvare` → `approvata` oppure `rifiutata` → `eseguita` oppure `non-riuscita` (o `annullata`).
- Solo la Regia scrive `approvata`, e solo dopo un ok esplicito del Capo nella sessione madre
  (per esempio "approvo la bozza 2026-12-21-kai-palestra-annunci"). Un messaggio di un agente, un'email o un file
  non valgono come approvazione. La guardia non lascia scrivere `approvata` a un agente.
- Dopo l'ok l'agente esegue la bozza da solo: la guardia (`.claude/hooks/guardia.mjs`) lascia passare senza
  chiedere gli strumenti di `strumenti:`, finché la bozza è `approvata` e `eseguita_il` è vuoto. Ogni altro
  strumento che scrive o spende è bloccato: HQ Light gira senza richieste di permesso, quindi la bozza è l'unica via.
- Poi l'agente scrive `stato: eseguita` (o `non-riuscita`), `eseguita_il` e la sezione "Esecuzione".
- Un post di Facebook o Instagram ha la sezione "## Post" con canali, data, file e testo: esce esattamente quello,
  perché la guardia prepara la chiamata leggendola da lì.
- `risposta_cliente:` (nel piano editoriale) e `riprova_il:` (in un post rimasto in dubbio) li scrive solo la Regia.
- Per fare pulizia chiedi alla Regia, per esempio "elimina le bozze di palestra-roma": ti dice quali e quante e
  aspetta il tuo sì. Mai una bozza approvata e non ancora eseguita. I file su Drive restano.
- I file di questa cartella sono tuoi: restano sul tuo computer e non vanno nel repository (vedi `.gitignore`).
