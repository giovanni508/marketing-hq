# Registro delle decisioni

Formato: data · decisione · motivo · alternative scartate.

## 2026-12-18

1. **Intervista dello Step 1 saltata**, con default ragionevoli · richiesta esplicita di Giovanni (modalità ad oltranza) · le domande e i default sono in `docs/DOMANDE.md`.
2. **Supabase simulato con PGlite** (Postgres 16 in WASM, in memoria) per migrazioni, RLS e test · manca il progetto Supabase e non ci sono Docker né Supabase CLI · scartati: SQLite (non verifica le RLS di Postgres), Docker (non installato). Le migrazioni sono SQL Postgres standard per Supabase, con uno schema `auth` minimale (`auth.uid()` letto da `request.jwt.claims`) creato solo nell'ambiente di test.
3. **Adattatori finti dietro interfacce**: `ClaudeExecutor` (`LocalCliExecutor` reale + `FakeExecutor`), `DriveClient` (`GoogleDriveClient` + `LocalFsDrive` su `workspace/drive-sim/`), connettori Meta e GHL con fixture · si lavora e si testa tutto senza credenziali e senza toccare account veri · scartato: rimandare il codice finché non ci sono le credenziali.
4. **Cliente pilota finto** "Palestra Demo Pilota" (fitness) · nessun dato reale fornito · da sostituire quando Giovanni lo indica.
5. **Tetto di spesa 0 €** per entrambi i workspace · default del prompt · nessuna generazione a pagamento in questa fase.
6. **Personaggio 3D originale** ("Kai") per la postazione Annunci e creatività · il documento vieta tratti riconoscibili di personaggi Marvel/DC, e un modello che li richiamasse sarebbe una copia di un personaggio protetto · scartato: ispirarsi all'aspetto del personaggio omonimo.
7. **Subagent lanciati come agenti generici con override del modello**: i file in `.claude/agents/dev/` definiscono il team (modello, strumenti, skill) e valgono dalle prossime sessioni; in questa sessione gli stessi brief vengono passati agli agenti generici con `model` = opus/sonnet/haiku · Claude Code carica le definizioni dei subagent all'avvio della sessione.
8. **Worktree per branch**: `feat/3d` parte subito, perché non dipende dal codice; `feat/backend`, `feat/frontend` e `feat/prompts` partono dopo il commit dell'architetto su `main` · così tutti partono dagli stessi contratti.
9. **Repository solo locale** per ora · il connettore GitHub non si è avviato · si crea il repository privato quando Giovanni lo conferma.
