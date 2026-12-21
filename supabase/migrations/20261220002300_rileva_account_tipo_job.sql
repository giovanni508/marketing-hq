-- =============================================================================
-- HQ Lab · Rilevamento degli account GHL e Meta · nuovo tipo di job (decisioni 390-397)
--
-- Da solo in un file: un valore nuovo di un enum non si può usare nella stessa transazione in cui nasce. La migrazione
-- successiva lo cita solo dentro corpi di funzione (valutati quando la funzione gira).
-- =============================================================================
alter type public.job_kind add value if not exists 'account_discovery';
