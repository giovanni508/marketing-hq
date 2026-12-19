# Cruscotto HQ Lab · Fase 1

_Ultimo aggiornamento: 2026-12-18, sessione principale (coordinamento, Opus)_

## Ambiente (Step 1)

| Strumento                                               | Stato                                                                                              |
| ------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Node                                                    | ✅ v24.14.0                                                                                        |
| pnpm                                                    | ✅ 12.8.2                                                                                          |
| git                                                     | ✅ 2.53 (repository locale, branch `main`)                                                         |
| Claude Code                                             | ✅ 2.1.332, loggato (`~/.local/bin/claude.exe`)                                                    |
| Blender                                                 | ✅ 5.2.2 LTS (`C:/Program Files/Blender Foundation/Blender 5.2/blender.exe`), headless funzionante |
| muapi-cli                                               | ✅ 0.2.7 (nessuna generazione: tetto 0 €)                                                          |
| Python                                                  | ✅ 3.13                                                                                            |
| Supabase CLI / Docker                                   | ❌ assenti → Postgres simulato con PGlite                                                          |
| MCP Meta Ads, Higgsfield, Google Drive, Calendar, Gmail | ✅ collegati (non usati: nessuna azione reale)                                                     |
| MCP CRM (GHL), Asana                                    | ⚠️ da autenticare (vedi DOMANDE.md, punto C)                                                       |
| MCP GitHub                                              | ❌ non si è avviato (errore di autorizzazione)                                                     |

## Team di sviluppo

| Subagent | Modello | Branch | Compito | Stato |
|---|---|---|---|---|
| architetto | Opus | `main` | Monorepo, contratti, schema, RLS, seed | ✅ fatto (`8dcc91e`, 67 test verdi) |
| artista-3d | Sonnet | `feat/3d` | Kai (postazione Annunci) + Caverna, v1 | ✅ unito su `main` (rubrica 4,0–4,5: sotto soglia) |
| artista-3d (escalation) | **Opus** | `feat/3d-v2` | Kai v2 "più anime" (rubrica ≥ 4,5) + Caverna arricchita | ✅ unito su `main`, stile approvato |
| artista-3d (personaggi) | **Opus** | `feat/3d-personaggi` (worktree) | Nilo, Mira, Orso completi; 15 ritratti; colori delle postazioni dal catalogo; tavole del team | 🔨 al lavoro |
| backend (core) | Sonnet | `feat/backend` | DataStore, registry, runner, executor, gate, coda, scheduler, porte finte | ✅ revisionato (8 correzioni del revisore) e unito su `main` (`63a6fbf`) |
| backend (moduli) | Sonnet | `feat/backend-moduli` | Drive, memoria + MCP hq-memory, learning, taxonomy, connettori, costi | ✅ revisionato (3 correzioni); entra su `main` tramite `feat/integrazione` |
| architetto (integrazione) | Opus | `feat/integrazione` → `review/integrazione` | Merge dei moduli, regola di spesa unica, tetto per workspace, `hq-output/1`, esecuzione idempotente, contratti 1.1.0, `AgentLauncher` | 🔨 secondo giro: hook `PreToolUse` che lega la chiamata MCP alla bozza approvata (merge bloccato dal revisore) |
| frontend | Sonnet | `feat/frontend` | La Caverna, UI v1 su dati finti (tutte le schermate dello Step 7, screenshot 1440/390) | ✅ revisionato (4 correzioni) e unito su `main` (`3378e57`) |
| frontend (3D) | Sonnet | `feat/frontend-3d` | GLB di Kai e Caverna nella scena, animazioni dallo stato, fallback 2D dai render, opzioni dai manifest veri, bug del QA | ✅ unito su `main` (`e1f0f5a`): 231 test, build ok |
| prompt-engineer | Opus | `feat/prompts` | 19 manifest, prompt, rubriche, evals, ghl-builder, CONNETTORI.md | ✅ revisionato e unito su `main` (`12db1f2`) |
| qa | Sonnet (escalation da Haiku: bug da ragionare) | — | Test nel browser del frontend | ✅ fatto: nessun bug bloccante, 3 minori girati a `feat/frontend-3d` |
| revisore | Opus | — | Revisione e merge | ✅ `feat/prompts`, `feat/backend`, `feat/backend-moduli`, `feat/frontend` · 🔨 `feat/integrazione` |
| documentazione | Haiku | — | README, changelog | 🕒 a fine fase |

## Blocchi

- Credenziali Supabase, Google, GHL e dati del cliente pilota: vedi `docs/DOMANDE.md`. Nel frattempo si usano servizi simulati.
- ✅ Stile 3D approvato (Kai v2): in produzione gli altri personaggi.
- Escalation registrata: Kai v1 (Sonnet) sotto 4,5 su capelli, deformazioni, ombre e aspetto anime → rifinitura su Opus.

## Cosa i connettori non permettono (da docs/CONNETTORI.md)

| Connettore | Manca | Alternativa |
|---|---|---|
| Meta Ads | Pubblicazione su Instagram, commenti, messaggi diretti | Social Planner e Conversazioni di GHL, oppure flusso manuale guidato |
| Meta Ads | Lavora su **un solo ad account e una sola Pagina per volta** | Controllo nel runner prima di ogni run che il collegamento corrisponda all'account del cliente; in futuro un connettore che accetti l'ad account a ogni chiamata |
| GHL | Creazione di funnel e pagine, form, survey, smart list | Istruzioni manuali passo passo nella skill `ghl-builder`, oppure API GHL v2 |
| GHL | Recensioni Google/Facebook: né lettura né risposta | Pubblicazione manuale guidata (default di Clark Kent); in alternativa l'API Google Business Profile (richiede l'accesso di Google) |

## Modifiche ai contratti in coda (passano dall'architetto dopo il rientro dei branch backend)

1. Contratto `AgentRunOutput` per il formato `hq-output/1`.
2. Il registry salta le cartelle che iniziano con `_` (es. `agents/_shared`).
3. `google-business` tra i connettori facoltativi di Clark Kent.
4. Cartella Drive di workspace per i briefing che riguardano più clienti.
5. Controllo dell'account Meta collegato prima di ogni run.
6. Allineare lo slug del settore (`salute-e-benessere`) con il percorso del playbook.
7. Promuovere nei contratti i repository locali del backend (`agents`/`prompt_versions`, `client_accounts`, settori del cliente, lettura dei piani social).
8. `costUsd` per fase in `ModelUsage`; `disallowedTools` in `ClaudeRunRequest` (blocco degli strumenti che scrivono, per connettore).
9. `AutomationSpec`: indicare se un'automazione gira per cliente o per workspace.
10. Scheduler: rispettare `defaultEnabled` dei manifest; layout dei playbook (`playbooks/<settore>/<sottosettore>/`).
11. Job di pubblicazione dei post programmati (Facebook) ancora da scrivere.
12. Dai moduli: `MemoryRepository.listExpiredActive`, lettura dei feedback di una run, `ClientRepository.setSectors`; chiarire tetto di spesa per cliente o per workspace (oggi: per workspace, quello del cliente solo se passato dal runner).

### Da chiudere prima di far girare i pilota su run vere (dal revisore)

- **Doppia esecuzione di una bozza approvata**: serve uno stato `executing` (o una RPC di presa in carico) e chiavi di idempotenza uguali all'id della bozza; un'esecuzione fallita deve poter ritentare senza duplicati.
- **Le porte protette devono legare contenuto e destinatario al payload approvato**, non solo all'id della bozza.
- **La fase social va dichiarata nel manifest** (`socialStage`), non nelle opzioni di chi lancia.
- **Elenco dei tool MCP di sola lettura per connettore** (`mcpReadTools`, in `registry.json`): finché manca, nessun connettore MCP è disponibile nelle run (scelta prudente del revisore).
- Minori: annullamento con più job in parallelo, workspace della bozza nel gate, mese di spesa nel fuso di Roma, lock morbido non atomico, nomi dei file Drive fuori dal blocco dati, consegne senza autocritica.

- **Un solo formato di consegna**: i prompt usano `hq-output/1` con più bozze per run (es. una per recensione), il runner chiede un unico blocco e crea una sola bozza. Si allinea il runner a `hq-output/1` con il nuovo contratto `AgentRunOutput`.
- ✅ Solo strumenti di lettura nelle run senza `approvedDraft` (corretto dal revisore).
- ✅ Alfred non valuta più per ogni cliente gli health-check di Victor Stone (un solo job di workspace).
- Kara Danvers: delimitare le risposte automatiche; tetto per run di Tony coerente con la stima video; rubriche ed evals anche per Alfred e Victor Stone.
- Verificare l'area `ad-publishing` del connettore GHL come alternativa per un account Meta per cliente.
- Sette affermazioni sui connettori senza fonte citata in `docs/CONNETTORI.md` e nella skill `ghl-builder`: da verificare.

## Skill usate per step

- Step 1: superpowers:using-superpowers, dispatching-parallel-agents.
- Step 8 (3D): blender-director, chibi-style, anime-style, manga-style, character-artist, blender-3d-modeling, rigging, animation, animation-principles, lookdev, lighting, rendering, camera-cinematography, environment-artist, scene-assembly, set-dressing, asset-optimization, export-pipeline, hair-groom (v2).
- Step 2 (architetto): superpowers:writing-plans; pratiche Supabase (le skill `supabase` non risultavano caricabili dal subagent).

## Prossimo passo esatto (aggiornato)

1. Rientro di `feat/integrazione` → revisione → merge su `main`.
2. ✅ Frontend unito, con QA e revisione; ✅ GLB di Kai e della Caverna nella scena 3D.
3. Collegare il frontend al backend: `BackendDataSource` su PgliteDataStore in modalità simulata, con il nuovo contratto di lancio (job in coda).
4. Rientro della v2 "più anime" di Kai → render a Giovanni per l'ok finale sullo stile.
