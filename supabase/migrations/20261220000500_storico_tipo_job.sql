-- =============================================================================
-- HQ Lab · Import dello storico · nuovo tipo di job (docs/IMPORT-E-CONNETTORI.md §2, decisione 251)
--
-- Da solo in un file: un valore nuovo di un enum non si può usare nella stessa transazione in cui nasce. Le
-- migrazioni successive lo citano solo dentro corpi di funzione (valutati quando la funzione gira).
-- =============================================================================
alter type public.job_kind add value if not exists 'history_import';
