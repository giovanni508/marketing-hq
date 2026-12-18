# Fondamenta (architetto) — Piano di implementazione

> **Per chi esegue:** piano eseguito inline dall'architetto (superpowers:executing-plans). Passi con checkbox.

**Obiettivo:** monorepo, contratti tipizzati, schema Postgres con RLS, seed, catalogo agenti e fixture da cui backend, frontend e prompt-engineer partono in parallelo.

**Architettura:** pacchetti interni "just-in-time" (esportano il sorgente TS, nessuna build), contratti Zod in `@hq/core`, migrazioni SQL pure per Supabase testate su PGlite con uno schema `auth` simulato.

**Stack:** pnpm 12.8 · Turborepo 2.11 · TypeScript 7.1 (tsc nativo) · Zod 4.6 · Vitest 5.1 · PGlite 0.6.3 (Postgres 19 in WASM) · Biome 2.6.

**Spec:** `docs/PROMPT-FASE1.md` (Step 2), `docs/ARCHITETTURA.md`, `docs/AUTOMAZIONI.md`.

## Vincoli globali

- Costo zero; nessuna credenziale reale; `.env.example` con soli nomi.
- TypeScript strict, ESM, vitest. `workspace_id` su ogni tabella, RLS su tutte.
- SQL compatibile con Supabase (Postgres 15–17): niente funzioni solo PG 18/19 (es. `uuidv7()`).
- Ruoli: Capo, Manager, Operatore, Viewer. Solo il Capo approva spese e pubblicazioni.

## Focus di revisione

1. Un membro di un workspace non legge né scrive righe di un altro workspace, nemmeno referenziando un id altrui (FK composite `(workspace_id, id)`).
2. Un Operatore che fa `UPDATE drafts SET status='approved'` riceve un errore (trigger), non un successo silenzioso.
3. `claim_job` chiamato con un device di un altro utente viene rifiutato.
4. Un job con lease scaduto torna `queued` (o `failed` se ha esaurito i tentativi).
5. Il piano social non salta passaggi (`draft → client_approved` rifiutato).

---

### Task 1: Monorepo

Files: `package.json`, `pnpm-workspace.yaml`, `turbo.json`, `tsconfig.base.json`, `biome.json`, `.env.example`, `packages/*/package.json|tsconfig.json|src/index.ts`, `apps/web/package.json`, `agents/ playbooks/ plugins/ supabase/` con `.gitkeep`.

- [x] `pnpm install` passa; `pnpm typecheck`, `pnpm lint`, `pnpm test` passano.

### Task 2: Contratti (`packages/core/src/contracts/`)

Un file per area; `CONTRACTS_VERSION = "1.0.0"`; schema Zod + `type X = z.infer<typeof X>`; eventi come unione discriminata su `type`; porte solo come tipi.

- [x] Test: manifest valido accettato; automazione con cron invalido rifiutata; `MemoryEntry` scope `client` senza `clientId` rifiutata; evento sconosciuto rifiutato; transizioni del piano social.

### Task 3: Catalogo e default (`packages/core/src/catalog/`, `src/defaults/`)

19 agenti, 76 automazioni, tassonomia, template cartelle, id stabili.

- [x] Test: 19 agenti, 76 automazioni numerate 1..76, colori unici con contrasto ≥ 4.5 su `#0B0F14`, ★ di Fase 1 attive.

### Task 4: Fixture (`packages/core/src/fixtures/`)

- [x] Test: ogni fixture passa dal suo schema; riferimenti incrociati validi.

### Task 5: Migrazioni + test PGlite (`supabase/migrations/`, `packages/db/`)

- [x] Test: migrazioni + seed si applicano; isolamento workspace; Viewer non scrive; Operatore non approva spese; Manager non approva spese ma approva bozze; `claim_job` mai doppio; lease scaduto riassegnabile; trigger piano social; toggle agenti solo Capo/Manager; full-text italiano.

### Task 6: Seed

Generatore TS → `supabase/seed.sql` (dati di workspace) e `supabase/seed-demo.sql` (utenti finti, solo locale/test).

- [x] Test: il file su disco coincide con l'output del generatore.

### Task 7: Decisioni e commit

- [x] `docs/DECISIONI.md`, `docs/STATO.md`; commit su `main`.
