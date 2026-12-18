-- =============================================================================
-- HQ Lab · Integrazione · Tetti di spesa
-- Il tetto del workspace è il vincolo (default 0 €). Quello del cliente diventa un sotto-tetto
-- facoltativo: null = nessuno. Una spesa confermata senza costo noto resta segnalata nel registro.
-- =============================================================================

alter table public.clients alter column monthly_spend_cap_eur drop not null;
alter table public.clients alter column monthly_spend_cap_eur set default null;
update public.clients set monthly_spend_cap_eur = null where monthly_spend_cap_eur = 0;
comment on column public.clients.monthly_spend_cap_eur is
  'Sotto-tetto mensile facoltativo del cliente (null = vale solo il tetto del workspace; 0 = ogni spesa del cliente chiede conferma).';

alter table public.cost_ledger add column cost_unknown boolean not null default false;
comment on column public.cost_ledger.cost_unknown is
  'Spesa confermata senza costo stimato né reale: registrata a 0 € ma da verificare.';
