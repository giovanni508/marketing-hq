# @hq/memory

Memoria condivisa di HQ Lab sui quattro livelli (team, settore, cliente, agente) e server MCP locale `hq-memory`.

## Server MCP `hq-memory`

Trasporto stdio, SDK ufficiale `@modelcontextprotocol/sdk`. Tool: `memory_search`, `memory_read`, `memory_write`,
`memory_append`, `memory_link`, `lesson_propose`.

```bash
pnpm install
pnpm --filter @hq/memory build          # crea packages/memory/dist/mcp.js
node packages/memory/dist/mcp.js        # avvio manuale (resta in attesa su stdin)
```

Registrazione in Claude Code (modalità simulata, senza Supabase):

```bash
claude mcp add hq-memory -s user \
  -e HQ_MODE=simulated -e HQ_AGENT_SLUG=alfred \
  -- node /percorso/assoluto/hq-lab/packages/memory/dist/mcp.js
claude mcp list        # hq-memory: ✔ Connected
```

Le voci stanno in `workspace/memory-sim/memory.json` (con alcune voci di esempio al primo avvio) e le proposte di
lezione in `workspace/memory-sim/lessons.json`. `HQ_MEMORY_DIR` cambia la cartella.

### Variabili d'ambiente

Le imposta il runner all'avvio di ogni run (l'agente non può cambiarle).

| Variabile | Significato |
| --- | --- |
| `HQ_MODE` | `simulated` per la memoria su file; altrimenti Supabase |
| `HQ_WORKSPACE_ID` | workspace (obbligatorio fuori dalla modalità simulata) |
| `HQ_AGENT_SLUG` o `HQ_USER_ID` | autore delle voci (agente o persona) |
| `HQ_RUN_ID`, `HQ_CLIENT_ID`, `HQ_SECTOR_IDS` | contesto della run (valori predefiniti di ricerche e scritture) |
| `HQ_MEMORY_READ_SCOPES`, `HQ_MEMORY_WRITE_SCOPES` | livelli consentiti (dal manifest dell'agente), es. `client,team`. Se `HQ_MEMORY_WRITE_SCOPES` manca, un agente scrive solo `client,agent` |
| `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `HQ_SUPABASE_ACCESS_TOKEN` | Supabase con la sessione della persona (valgono le RLS). Mai la chiave service-role |

## Regole implementate

- Ordine dei risultati: cliente, settore, team, agente; poi pertinenza (full-text italiano, funzione SQL `search_memory`).
- Ogni voce registra autore, data, cliente, settore, run, confidenza e scadenza facoltativa.
- Le voci scadute o smentite si archiviano (`memory_link` con `supersedes` archivia la vecchia), non si cancellano.
- Al livello settore salgono solo pattern aggregati: scrittura, aggiunta e lezioni di settore passano da un controllo che
  blocca nome, slug e sito dei clienti, e-mail e telefoni. Senza l'elenco clienti il livello settore è bloccato.
- Un agente scrive solo nella propria memoria personale.
- Una run legata a un cliente (`HQ_CLIENT_ID`) non legge né scrive la memoria di un altro cliente.
