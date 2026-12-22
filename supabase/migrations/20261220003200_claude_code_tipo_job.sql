-- =============================================================================
-- HQ Lab · «Passa a Claude Code», il tipo di job (decisioni 510-514)
--
-- Da solo nel suo file: un valore nuovo di un enum non si può usare nella stessa transazione che lo aggiunge, e il
-- bundle esegue tutte le migrazioni in una transazione sola (le funzioni del file successivo confrontano `kind::text`).
-- =============================================================================
alter type public.job_kind add value if not exists 'claude_code_session';
