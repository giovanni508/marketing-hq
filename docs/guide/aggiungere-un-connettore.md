# Come aggiungere un connettore

Un **connettore** è un servizio esterno (per esempio Meta Ads o GoHighLevel) che gli agenti possono usare tramite Claude Code. Per aggiungerne uno nuovo non serve cambiare il cuore dell'app: basta una voce nel registro `packages/connectors/registry.json`.

Prima di iniziare leggi `docs/CONNETTORI.md`: lì c'è la lista di che cosa permette davvero ogni servizio e che cosa manca.

---

## Passo 1. Verifica che cosa permette il servizio

Prima di scrivere una riga, scopri quali strumenti ha il servizio e a che cosa servono. Regole:

- usa solo strumenti di **sola consultazione** (elenco, descrizione, ricerca): non chiamare mai uno strumento che scrive o spende per fare una prova;
- annota i nomi esatti degli strumenti di lettura, di scrittura e di spesa;
- se un'informazione non è certa, scrivila come "da verificare" in `docs/CONNETTORI.md`. Non indovinare i nomi.

## Passo 2. Scegli chi lo collega

Ogni connettore ha un campo `ownership` che dice chi lo collega. Segui la regola del progetto, "chi collega cosa":

| Servizio | `ownership` | Chi lo collega | Perché |
|---|---|---|---|
| Claude | `personal` | Ognuno il proprio abbonamento | Uso e limiti di ciascuno |
| Higgsfield, MuAPI, ElevenLabs | `agency` | Un unico account dell'agenzia per workspace | Crediti in un solo posto, tetto di spesa unico |
| Meta Ads, GoHighLevel | `personal` | Ognuno con il proprio login | Valgono i permessi che la persona ha già |
| Google Drive | `personal` | Ognuno, su cartelle condivise del workspace | Ognuno vede ciò che gli è condiviso |
| Supabase, memoria HQ | `app` | Infrastruttura dell'app | Non sono account personali |

## Passo 3. Trova i nomi del server

Il campo `serverNames` deve contenere i nomi con cui il server può comparire in `claude mcp list`. Apri il terminale e lancia:

```bash
claude mcp list
```

Copia il nome così come appare. Se il servizio compare con più nomi (per esempio con spazi o trattini), inseriscili tutti.

## Passo 4. Aggiungi la voce nel registro

`packages/connectors/registry.json` è una lista di oggetti. Aggiungi una voce in fondo, con questa struttura. L'esempio è di un servizio fittizio:

```json
{
  "id": "esempio-servizio",
  "name": "Esempio Servizio",
  "service": "Esempio",
  "ownership": "personal",
  "mcp": {
    "serverNames": ["esempio-servizio", "Esempio Servizio"],
    "readTools": ["esempio_list", "esempio_get"],
    "writeTools": ["esempio_create"],
    "spendTools": []
  },
  "test": { "tool": "esempio_list", "args": { "limit": 1 } },
  "statusBar": true,
  "docsUrl": "https://example.com/docs"
}
```

### Campi

| Campo | Obbligatorio | Cosa fa |
|---|---|---|
| `id` | sì | Identificativo tecnico, in minuscolo con trattini. Lo usano gli agenti in `requires.mcp`. |
| `name` | sì | Nome mostrato in Connessioni. |
| `service` | sì | Nome del servizio esterno (es. "Meta", "GoHighLevel"). |
| `ownership` | sì | `personal`, `agency` oppure `app` (vedi Passo 2). |
| `mcp` | sì | Oggetto con i dati del server MCP, oppure `null` per i connettori dell'app. |
| `mcp.serverNames` | sì (se `mcp` non è `null`) | I nomi del server in `claude mcp list`. Almeno uno. |
| `mcp.toolServerNames` | no | Altri server che forniscono gli strumenti di questo connettore, senza essere il connettore stesso. |
| `mcp.addCommand` | no | Comando suggerito per collegarlo, senza credenziali. |
| `mcp.readTools` | no | Strumenti di **sola lettura**, concessi alle run che producono bozze. |
| `mcp.writeTools` | no | Strumenti che **scrivono, inviano o pubblicano**. Negati nelle run, salvo lo strumento della bozza già approvata. |
| `mcp.spendTools` | no | Strumenti che **spendono crediti**. Sempre negati nelle run. |
| `test` | sì | Una chiamata innocua per il controllo (`tool` e `args`), oppure `null` se non c'è. |
| `statusBar` | no | `true` mostra la spia nella barra di stato in alto, sempre visibile. |
| `icon` | no | Nome dell'icona (vedi Passo 7). |
| `docsUrl` | no | Link alla documentazione ufficiale. |

### Regole importanti sugli strumenti

- **Un elenco vuoto o assente non concede niente.** Se non sei sicuro del nome di uno strumento di lettura, non metterlo.
- **Le letture vanno solo in `readTools`.** Le scritture vanno in `writeTools`, anche se ti sembrano innocue.
- **Le spese vanno in `spendTools`.** Una generazione a pagamento non passa mai da una run: passa dal gate di spesa.
- **La guardia nega da sola ogni strumento non elencato.** Uno strumento dimenticato resta bloccato, non concesso. Non è però un motivo per scrivere elenchi incompleti: la sicurezza la dà la guardia, la correttezza la dà il registro.

## Passo 5. Scegli il test

Il campo `test` serve a Victor Stone (l'agente di controllo dei connettori) per verificare che il servizio risponda. Deve essere una chiamata **di sola lettura e innocua**, per esempio una lista con un solo risultato. Se non esiste una chiamata così, metti `"test": null`: il connettore resterà senza test automatico.

## Passo 6. Collegalo agli agenti

Un agente usa il connettore citando il suo `id`:

- `requires.mcp` nel suo `agent.json` per i connettori **obbligatori** (se manca, la run non parte);
- `requires.optionalMcp` per quelli **facoltativi**.

Vedi `docs/guide/aggiungere-un-agente.md`.

## Passo 7. Icona (facoltativa)

Se il connettore deve avere un'icona, indicane il nome nel campo `icon`. Non ho verificato dove vanno messe le icone nel progetto: chiedi a chi cura l'interfaccia di aggiungerla.

## Passo 8. Che cosa permette e che cosa no

Prima di dichiarare un connettore "pronto", confronta la voce con `docs/CONNETTORI.md`. Il riepilogo attuale è questo:

- **Meta Ads** (Higgsfield come server oggi): campagne, gruppi, inserzioni, creatività e insight, con creazione in pausa di default. Pubblica sulla Pagina Facebook. **Non** copre commenti, Instagram per la pubblicazione organica, messaggi diretti. Lavora su **un solo ad account e una sola Pagina alla volta**.
- **GoHighLevel**: contatti, conversazioni, calendari, opportunità, invio messaggi (SMS con costo), workflow in bozza. **Non** copre le recensioni Google e Facebook, né la creazione di funnel, pagine, form, survey e smart list.
- **Higgsfield, MuAPI, ElevenLabs**: quasi tutto spende crediti o scrive. Per questo le run non concedono letture e le spese passano sempre dal Capo.

Se il nuovo servizio ha un limite simile, scrivilo in `docs/CONNETTORI.md` e nella voce del registro, così il team sa che cosa aspettarsi.

## Passo 9. Verifica

Dalla cartella radice del progetto:

1. Test del registro e del connettore:

```bash
pnpm --filter @hq/connectors test
```

2. Controllo dei tipi:

```bash
pnpm typecheck
```

3. Tutti i test:

```bash
pnpm test
```

4. Anteprima: avvia `pnpm --filter @hq/web dev`, apri http://127.0.0.1:3100, accedi con una persona demo e apri **Connessioni** dal menu. Controlla che il connettore compaia, con il nome e la spia giusti.

Se il connettore è `agency`, verifica anche che Connessioni mostri l'account atteso per il workspace.

---

## Punti da confermare

- Per l'icona non ho verificato il percorso dei file grafici: vedi Passo 7.
- La guardia delle azioni (`hq-action-guard`) nega gli strumenti non elencati. Quando aggiungi strumenti di scrittura, chiedi a chi cura il core di controllare insieme la voce del registro.
