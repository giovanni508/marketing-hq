-- =============================================================================
-- HQ Lab · Lavori che partono da soli (decisione 551)
--
-- Gli orari e gli eventi delle automazioni stavano nei manifest ma nessuno li faceva partire. Ora li mette in coda il
-- computer di chi opera, solo se il Capo ha acceso l'interruttore dell'agenzia.
--
-- * workspace_settings.automations_on_since: da quando sono accesi (null = spenti, com'è per tutte le agenzie di oggi).
--   È una data perché gli orari passati prima dell'accensione non si recuperano. La cambia solo il Capo, come le altre
--   impostazioni (policy già esistente su questa tabella).
-- * Ciò che segue una bozza approvata parte sempre: nasce da un ok esplicito.
-- =============================================================================

alter table public.workspace_settings
  add column automations_on_since timestamptz;

comment on column public.workspace_settings.automations_on_since is
  'Da quando i lavori a orario e legati a un evento partono da soli; null = spenti (decisione 551).';
