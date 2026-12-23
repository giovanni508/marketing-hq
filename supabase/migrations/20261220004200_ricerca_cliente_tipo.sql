-- =============================================================================
-- HQ Lab · Ricerca attiva di un cliente · nuovo tipo di job (decisione 582)
--
-- Da solo in un file: un valore nuovo di un enum non si può usare nella stessa transazione in cui nasce. La migrazione
-- successiva lo cita solo dentro corpi di funzione, confrontato come testo.
-- =============================================================================
alter type public.job_kind add value if not exists 'client_research';
