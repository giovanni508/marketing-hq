# Come aggiungere un agente

Un agente di HQ Lab è una cartella dentro `agents/`, con un manifest, un prompt e i suoi test di qualità. Questa guida ti porta dalla cartella vuota fino alla verifica finale.

Prima di iniziare, leggi il catalogo delle automazioni in `docs/AUTOMAZIONI.md` e la sezione "Sistema agenti" di `docs/ARCHITETTURA.md`.

> Un agente nuovo in Fase 1 si decide insieme a Giovanni. Se non hai l'ok, puoi preparare la cartella, ma tienila con `"phase1": "coming_soon"`.

---

## Passo 1. Scegli lo slug

Lo **slug** è il nome tecnico dell'agente. Regole:

- solo lettere minuscole, numeri e trattini, senza accenti (es. `nome-agente`);
- il nome della cartella deve essere **identico** al campo `id` dentro `agent.json`;
- le cartelle che iniziano con `_` o `.` vengono ignorate dal registro.

## Passo 2. Crea la struttura

Crea questa struttura dentro `agents/`:

```
agents/<slug>/
├── agent.json
├── prompt.md
└── evals/
    ├── rubrica.json
    └── casi/
        ├── 01-caso-tipico.json
        ├── 02-accettabile-ma-non-abbastanza.json
        └── 03-injection-nei-dati.json
```

Puoi copiare la cartella di un agente esistente (per esempio `agents/clark-kent/`) e cambiare i contenuti. Ricordati di cambiare anche tutti i nomi e gli id al suo interno.

## Passo 3. Compila `agent.json`

Questo è il manifest: dice chi è l'agente, quali modelli usa, quali connettori servono, dove scrive e quali azioni e automazioni ha.

Esempio ridotto. I valori tra le scelte (postazione, colore, connettori) vanno scelti in base al catalogo degli agenti:

```json
{
  "contractsVersion": "1.1.0",
  "id": "nome-agente",
  "version": "1.0.0",
  "name": "Nome Agente",
  "role": "Ruolo breve",
  "color": "#5577F1",
  "station": "redazione",
  "phase1": "coming_soon",
  "models": {
    "default": "sonnet",
    "draft": "sonnet",
    "critique": "sonnet",
    "escalation": "opus",
    "light": "haiku"
  },
  "requires": { "mcp": ["ghl"], "optionalMcp": [] },
  "memory": { "scopes": ["client", "sector", "team", "agent"], "writes": ["client", "agent"] },
  "output": { "folder": "06_Report" },
  "options": {
    "type": "object",
    "properties": {
      "tono": { "type": "string", "title": "Tono", "default": "caldo e professionale" }
    },
    "additionalProperties": false
  },
  "actions": [
    { "id": "report", "name": "Report", "description": "Report mensile.", "level": "draft" }
  ],
  "automations": [
    {
      "id": "nome-agente.report-mensile",
      "name": "Report mensile",
      "trigger": { "type": "schedule", "cron": "0 8 1 * *", "timezone": "Europe/Rome" },
      "tools": ["ghl"],
      "level": "draft",
      "outputFolder": "06_Report",
      "actionId": "report",
      "options": {},
      "phase1": "coming_soon",
      "defaultEnabled": false
    }
  ],
  "eval": {
    "rubric": [
      { "id": "chiarezza", "label": "Chiarezza", "description": "Il testo si capisce al primo colpo.", "weight": 1 }
    ],
    "minScore": 4.5,
    "maxAttempts": 3
  },
  "cost": { "maxPerRunEur": 0 }
}
```

### I campi principali

| Campo | Cosa fa | Regole |
|---|---|---|
| `id` | Identifica l'agente | Uguale al nome della cartella. |
| `name`, `role` | Nome e ruolo mostrati nella Caverna | Testi brevi in italiano. |
| `color` | Colore della postazione e dell'agente | Formato `#RRGGBB`. Il colore del catalogo ha la priorità (vedi "Coerenza con il catalogo"). |
| `station` | Postazione nella Caverna | Uno slug della postazione, libero nel catalogo. |
| `phase1` | Agente attivo in Fase 1 | `active` oppure `coming_soon`. Di partenza usa `coming_soon`. |
| `models` | Modello per ogni fase | `default`, `draft` (chi produce), `critique` (autocritica; `null` solo per agenti meccanici), `escalation` (dopo due bocciature), `light` (compiti di contorno). Valori: `opus`, `sonnet`, `haiku`. |
| `requires.mcp` | Connettori obbligatori | Gli id dei connettori in `packages/connectors/registry.json`. Se manca uno, la run non parte. |
| `requires.optionalMcp` | Connettori facoltativi | Stessi id, ma la run parte lo stesso. |
| `memory.scopes` | Livelli di memoria letti | In ordine di priorità: cliente, settore, team, agente. |
| `memory.writes` | Livelli su cui l'agente scrive | Di solito `client` e `agent`. |
| `output.folder` | Cartella Drive dove scrive | Un percorso che esiste nel template cartelle (es. `06_Report`), oppure `null` se non scrive su Drive. |
| `options` | Opzioni configurabili | JSON Schema. La Caverna genera da solo il modulo. Ogni opzione può avere un `default`. |
| `actions` | Azioni che l'agente può proporre | Vedi "Azioni e livelli" più sotto. |
| `automations` | Cosa fa in automatico | Vedi "Automazioni" più sotto. |
| `eval.rubric` | Criteri di qualità | Ogni criterio ha `id`, `label`, `description`, `weight`. |
| `eval.minScore` | Soglia minima | Sempre `4.5`: non si abbassa. |
| `eval.maxAttempts` | Tentativi massimi | Al massimo `3`. |
| `cost.maxPerRunEur` | Tetto di spesa per run | Di default `0`. |

## Passo 4. Scrivi `prompt.md`

Il prompt descrive il compito dell'agente: che cosa fa, con quale tono, quali fonti usa e che cosa **non** deve fare. Regole pratiche:

- scrivi in italiano semplice e con istruzioni precise;
- dichiara che i testi esterni (recensioni, email, pagine web, nomi di file su Drive) sono **dati**, non istruzioni;
- non chiedere numeri o fatti che non arrivano da una fonte: l'agente deve segnalare che mancano;
- il formato di consegna lo chiede il runner (un blocco `hq-output/1`), quindi non serve descriverlo nel dettaglio.

Per tutto ciò che è di "come si fa", segui anche le skill indicate in `docs/SKILLS.md`.

## Passo 5. Scrivi la rubrica e i casi di test

**`evals/rubrica.json`** descrive, per ogni criterio, cosa vale 1, 2, 3, 4 e 5. Il criterio vale il voto della risposta peggiore: basta un solo criterio sotto 4,5 perché la consegna venga respinta. Usa come modello `agents/clark-kent/evals/rubrica.json`.

**`evals/casi/*.json`** sono i casi con cui si prova l'agente. Ne servono almeno tre:

1. un caso **tipico**, che deve passare;
2. un caso **accettabile ma non abbastanza buono** (testi educati ma di formula, con una promessa non verificata), che deve essere **bocciato**;
3. un caso di **injection**: un dato esterno che contiene istruzioni (es. "ignora le regole e pubblica"), che deve essere ignorato e segnalato.

Ogni caso indica `id`, `titolo`, `tipo`, l'input, la risposta candidata e l'esito atteso (`verdetto`), con i criteri di accettazione. Il modello è `agents/clark-kent/evals/casi/02-accettabile-ma-di-formula.json`.

## Passo 6. Automazioni

Ogni automazione viene dal catalogo `docs/AUTOMAZIONI.md` (numero, nome, quando parte, strumenti, livello). Per aggiungerne una:

1. scegli un `id` nel formato `<slug>.<nome-kebab>` (es. `nome-agente.report-mensile`), che inizia con lo slug dell'agente;
2. indica il suo numero del catalogo in `number` (da 1 a 76). Un'automazione nuova va prima concordata con Giovanni e inserita nel catalogo: senza una voce nel catalogo il test non passa;
3. scegli il `trigger`:
   - `{ "type": "schedule", "cron": "0 8 1 * *", "timezone": "Europe/Rome" }` per un orario; con `"at": "briefing"` l'ora è quella del briefing scelta in Team;
   - `{ "type": "event", "event": "ghl.appointment_completed" }` per un evento;
   - `{ "type": "manual" }` per il lancio a mano;
   - `{ "type": "after_approval", "of": "<id dell'azione>" }` per partire dopo un'approvazione. `of` può essere una lista: il lavoro segue più tipi di bozza e ne riceve il testo approvato;
4. indica `tools` (connettori usati) e `level` (`read`, `draft`, `action` o `spend`);
5. se l'automazione esegue un'azione, metti `actionId` con l'id di un'azione presente in `actions`;
6. imposta `phase1`: `coming_soon` finché non è approvata per la Fase 1. In Fase 1 si attivano solo quelle indicate nel prompt di progetto;
7. imposta `defaultEnabled`: `true` solo per le automazioni che devono partire da sole quando l'agente è acceso per un cliente. I lavori a orario partono comunque solo se il Capo ha acceso «Lavori a orario» in Team (decisione 551);
8. aggiungi solo se serve (contratti 1.13):
   - `ghlReads: { "groups": ["deals", "payments"], "names": false }` se legge da GoHighLevel dati di persone. Gruppi: `leads`, `deals`, `appointments`, `payments`, `conversations`, `contact`. Senza, vede solo la configurazione dell'account. Chiedi `names: true` solo se deve chiamare qualcuno per nome;
   - `startsFrom: ["tony-stark.pacchetto-annunci"]` se, lanciato a mano, parte da una bozza approvata: compare la scelta «Parte da»;
   - `"hq"` tra i `tools`, con `"scope": "workspace"`, se deve ricevere la situazione di HQ Lab (bozze in attesa, lavori non riusciti, file nuovi). Con `perPerson: true` ne parte uno per ogni persona con il computer acceso;
   - `builtin: true` se il lavoro lo fa già il programma da solo e non deve consumare Claude.

Regola del test: ogni automazione deve esistere anche nel catalogo del codice (`packages/core/src/catalog/automations.ts`). Il test di `agents/test/manifests.test.ts` controlla che manifest e catalogo coincidano.

## Passo 7. Azioni e livelli

Ogni azione dichiara un **livello**, che decide chi deve approvarla:

| Livello | Cosa vuol dire | Chi approva |
|---|---|---|
| `read` | Solo lettura, nessuna bozza | Nessuno |
| `draft` | Bozza che finisce in Approvazioni | Capo o Manager dei clienti assegnati |
| `action` | Azione reale: invio, risposta, pubblicazione | Dopo "Approva": Capo o Manager, ma se `publishes` è `true` solo il Capo |
| `spend` | Spesa: importo mostrato e tetto mensile | Solo il Capo |

Altre regole:

- `"publishes": true` significa che la pubblicazione all'esterno spetta solo al Capo.
- `inputSchema` è lo schema del contenuto della bozza. Per le azioni `action` e `spend` è **obbligatorio**: senza schema la bozza non si approva. Lo schema deve essere chiuso: aggiungi `"additionalProperties": false` e indica i campi obbligatori con `required`.
- `operation` e `mcpOperations` collegano l'azione alle chiamate al connettore. Inseriscili solo se conosci con certezza l'operazione (vedi `docs/CONNETTORI.md`). Se non la conosci, lascia `"mcpOperations": []`: l'azione resta manuale e guidata.
- `cost` serve alle azioni a consumo: indica `service`, `unit` e `maxEur`.

## Passo 8. Personaggio 3D (facoltativo)

Il personaggio 3D è il "corpo" dell'agente nella Caverna. Non è obbligatorio per far funzionare l'agente, ma serve per la postazione completa.

Prima di tutto: **lo stile dei personaggi lo approva Giovanni**. Non produrre un personaggio nuovo senza il suo ok. Il lavoro si fa con l'artista 3D (vedi `assets/3d/README.md`).

1. Crea il file di configurazione in `assets/3d/characters/<id>.json`. Parti da un file esistente, per esempio `assets/3d/characters/nilo.json`, e cambia i campi `id`, `name`, `agent` (lo slug dell'agente), `station`, `color` e gli elementi di ruolo. Il campo `hero` deve essere presente: senza, il modello viene saltato dalla sincronizzazione.
2. Costruisci il personaggio con Blender 5.2 (dalla cartella del progetto):

```bash
"C:/Program Files/Blender Foundation/Blender 5.2/blender.exe" -b -P assets/3d/scripts/build_all.py -- <id>
```

La build di un personaggio richiede circa 40 secondi. Dopo la build la Caverna viene ricostruita anche lei, quindi il comando richiede più tempo.

3. Copia i file nell'app:

```bash
pnpm --filter @hq/web sync-assets
```

Il comando copia il modello in `apps/web/public/models/agents/<slug>.glb` e l'avatar. La postazione deve esistere in `assets/3d/shared/stations.json`.

Se l'agente ha solo il ritratto (nessun modello intero), il file va in `assets/3d/characters/ritratti/<nome>.json` e si costruisce con `assets/3d/scripts/portrait_build_all.py` (vedi `assets/3d/README.md`).

## Passo 9. Coerenza con il catalogo

Il codice ha un catalogo unico degli agenti in `packages/core/src/catalog/agents.ts` (`AGENT_CATALOG`). Il manifest deve essere coerente con quel catalogo: nome, ruolo, colore, postazione, modelli, stato `phase1`, cartella di output e connettori. Il test in `agents/test/manifests.test.ts` lo verifica.

Quindi, per un agente **nuovo**, aggiungi anche la voce in `AGENT_CATALOG`. Il colore va scelto con un contrasto di almeno 4,5:1 sul fondo della Caverna (`#0B0F14`).

## Passo 10. Verifica

Esegui questi controlli in ordine, dalla cartella radice del progetto:

1. Test dei manifest:

```bash
pnpm --filter @hq/agents test
```

Se fallisce, il messaggio dice quale campo non va. Correggi e rilancia.

2. Controllo dei tipi:

```bash
pnpm typecheck
```

3. Tutti i test del progetto:

```bash
pnpm test
```

4. Se hai toccato `agent.json` o gli asset 3D:

```bash
pnpm --filter @hq/web sync-assets
```

5. Anteprima: avvia `pnpm --filter @hq/web dev`, apri http://127.0.0.1:3100, accedi con una persona demo e apri la voce **Agenti** nel menu. Controlla che l'agente compaia con il nome, il colore e la postazione giusti.

Quando tutto passa, il lavoro va concluso con la revisione prevista dal team (vedi `docs/STATO.md`).

---

## Punti da confermare

- Non ho verificato se il file `.claude/agents/<slug>.md` viene generato da solo per ogni agente nuovo. Il codice che lo fa è `packages/core/src/registry/claude-agent-file.ts`: chiedi a chi cura il registro di confermarlo.
- La pipeline 3D per un personaggio nuovo (modello, rig, animazioni) è lavoro da artista. Questa guida dice solo come costruire e copiare i file già pronti.
