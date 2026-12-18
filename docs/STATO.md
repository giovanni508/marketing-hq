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

| Subagent        | Modello | Branch               | Compito                                | Stato                     |
| --------------- | ------- | -------------------- | -------------------------------------- | ------------------------- |
| architetto      | Opus    | `main`               | Monorepo, contratti, schema, RLS, seed | 🔨 al lavoro (background) |
| artista-3d      | Sonnet  | `feat/3d` (worktree) | Kai (postazione Annunci) + Caverna     | 🔨 al lavoro (background) |
| backend         | Sonnet  | `feat/backend`       | Core, runner, coda, Drive, memoria     | 🕒 attende i contratti    |
| frontend        | Sonnet  | `feat/frontend`      | La Caverna (UI v1)                     | 🕒 attende i contratti    |
| prompt-engineer | Opus    | `feat/prompts`       | 19 manifest, prompt, rubriche, evals   | 🕒 attende i contratti    |
| qa              | Haiku   | —                    | Test dei branch                        | 🕒                        |
| revisore        | Opus    | —                    | Revisione e merge                      | 🕒                        |
| documentazione  | Haiku   | —                    | README, changelog                      | 🕒                        |

## Blocchi

- Credenziali Supabase, Google, GHL e dati del cliente pilota: vedi `docs/DOMANDE.md`. Nel frattempo si usano servizi simulati.
- Stile 3D: in attesa del model sheet di Kai e del render della Caverna.

## Skill usate per step

- Step 1: superpowers:using-superpowers, dispatching-parallel-agents.

## Prossimo passo esatto

Al commit dell'architetto: lanciare backend (`feat/backend`), frontend (`feat/frontend`) e prompt-engineer (`feat/prompts`) in parallelo, ognuno nel suo worktree, con il riepilogo dei contratti.
