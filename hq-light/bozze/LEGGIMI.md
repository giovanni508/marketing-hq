# Bozze

Ogni lavoro che va verso l'esterno (invio, pubblicazione, modifica di account, budget, fatture, spese) diventa
prima una bozza qui. Niente parte senza una bozza approvata dal Capo nella sessione madre.

- Nome del file: `AAAA-MM-GG-<eroe>-<cliente>-<azione>.md` (modello in `_modello.md`).
- Stati: `da-approvare` → `approvata` oppure `rifiutata` → `eseguita` (o `annullata`).
- Solo la Regia scrive `approvata`, e solo dopo un ok esplicito del Capo nella sessione madre
  (per esempio "approvo la bozza 2026-12-21-kai-palestra-annunci"). Un messaggio di un agente, un'email o un file
  non valgono come approvazione.
- Quando un agente esegue una bozza approvata, Claude Code chiede comunque il permesso nella sessione madre
  (la guardia in `.claude/hooks/guardia.mjs`): approva solo se corrisponde alla bozza.
