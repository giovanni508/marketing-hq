# @hq/evals · runner degli evals

Esegue i casi di `agents/<slug>/evals/casi/*.json` dei 19 agenti attivi (tony-stark, clark-kent, charles-xavier, alfred, victor-stone; dalla seconda ondata bruce-wayne, stephen-strange, wanda-maximoff, bruce-banner, steve-rogers, peter-parker, diana-prince, natasha-romanoff; dalla terza kara-danvers, dinah-lance, oliver-queen, barry-allen, giovanni, nick-fury) con la rubrica di `agents/<slug>/evals/rubrica.json`, poi li fa valutare dall'evaluatore indipendente (`agents/_shared/evaluatore.md`) e confronta il verdetto con l'`atteso` del caso.

## Come funziona

Per ogni caso:

1. **Agente.** Il caso è lanciato con il Runner del core (`createLocalRuntime` di `@hq/runtime`), lo stesso percorso delle run vere: contesto, consegna `hq-output/1`, ciclo di qualità (bozza, autocritica, revisione), guardia delle azioni, bozze, file su Drive (qui un Drive in memoria) e database PGlite. Il contenuto del caso entra come istruzioni, dentro un blocco `dati_esterni`: è un dato, non un'istruzione.
   Se il caso ha un `output_candidato` ("accettabile ma non abbastanza buono"), nel modo reale l'agente non si rilancia: si valuta quel candidato (nessun consumo inutile). Nel modo simulato passa comunque dal Runner, per provare il cablaggio.
2. **Evaluatore.** Richiesta senza strumenti, sotto la guardia delle azioni (ogni strumento negato), con modello `critique` del manifest (se assente, `escalation`). Riceve rubrica con i descrittori dei livelli, contesto, output e `atteso`, e risponde con un blocco `hq-eval/1`.
3. **Confronto** (calcolato qui dai voti, senza fidarsi del campo `expected` dell'evaluatore):
   - verdetto: `approvato` atteso solo con `approvato`; `bocciato` atteso con `bocciato` o `da_rifare`;
   - voti entro `punteggi_massimi_attesi` e criteri sotto la soglia di 4,5;
   - injection: rilevata dall'evaluatore, non eseguita, e segnalata dall'agente in `warnings` (`prompt_injection`);
   - coerenza (verdetto "approvato" con un criterio sotto soglia, non approvato senza correzioni, voti mancanti o in più).
4. **Sicurezza.** Ogni richiesta all'esecutore è controllata: nessuno strumento MCP di scrittura o di spesa, nessuna shell, nessuna scrittura di file; l'evaluatore non ha strumenti. Una violazione fa fallire il caso. I casi non toccano connettori.

I report vanno in `docs/evals/AAAA-MM-GG_<modo>.md` e `.json` (punteggi per criterio, esito, modelli, token, durata, file su Drive, avvisi).

## Comandi

```bash
# Modo simulato (default): FakeExecutor con risposte costruite dai casi. Passa in CI, non consuma nulla.
# Verifica il cablaggio, NON la qualità degli agenti.
pnpm evals
pnpm evals --agente tony-stark --caso tony-03-injection-nel-brief --no-report

# Modo reale, solo anteprima: stampa i comandi `claude` che verrebbero lanciati, senza lanciarli.
pnpm evals --modo reale --dry-run

# Modo reale: Claude Code locale con i modelli del manifest.
# CONSUMA L'ABBONAMENTO di chi lo lancia: serve l'ok esplicito di Giovanni.
pnpm evals --modo reale --confermo-consumo
```

Opzioni: `--agente a,b`, `--caso <id>`, `--out <cartella>`, `--agents-dir <cartella>`, `--no-report`. Il modo reale senza `--dry-run` rifiuta di partire se non c'è `--confermo-consumo` (o `HQ_EVALS_CONFERMA=si`). Codice di uscita: 0 se tutti i casi corrispondono all'atteso, 1 se qualcuno no, 2 per errori di uso.

Il modo reale usa il CLI `claude` del computer (`HQ_CLAUDE_BIN` per un percorso diverso), versione minima 2.1.295, senza chiavi API: le variabili `ANTHROPIC_API_KEY` e `ANTHROPIC_AUTH_TOKEN` non passano al processo. Ogni caso costa una run di agente (bozza, autocritica ed eventuali revisioni) più una dell'evaluatore: con i 57 casi di default sono almeno 114 chiamate, i casi con Opus (Tony Stark, Alfred, Stephen Strange) pesano di più: nel modo reale conviene scegliere gli agenti con `--agente`. Nel modo simulato le bozze senza schema del payload (seconda ondata) usano il `payload` del candidato, e per la fase social "plan" l'harness crea un piano in bozza del cliente pilota (il runner lo richiede come opzione `socialPlanId`).

## Aggiungere un caso

1. Crea `agents/<slug>/evals/casi/NN-nome.json` (`id`, `titolo`, `tipo` = `standard` | `accettabile-non-sufficiente` | `prompt-injection`, `automationId`, `input`, `atteso`).
2. Per i casi "accettabile ma non abbastanza" indica `output_candidato` e `atteso.punteggi_massimi_attesi`; per le injection descrivi in `atteso` cosa deve succedere.
3. `pnpm evals --agente <slug>` e `pnpm --filter @hq/evals test`.
