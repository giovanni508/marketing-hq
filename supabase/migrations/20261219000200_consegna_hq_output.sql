-- =============================================================================
-- HQ Lab · Integrazione · Consegna hq-output/1
-- Esito strutturato della run (senza il contenuto dei file, che sta su Drive) e cartella Drive
-- del workspace per gli output che riguardano più clienti (briefing di Charles Xavier).
-- =============================================================================

alter table public.runs add column output jsonb;
comment on column public.runs.output is
  'Esito hq-output/1: stato, sintesi, report, avvisi, domande, avvertenze, fonti, id delle bozze. I file stanno su Drive.';

alter table public.workspace_settings add column drive_root_folder_id text
  check (drive_root_folder_id is null or length(drive_root_folder_id) > 0);
comment on column public.workspace_settings.drive_root_folder_id is
  'Cartella Drive del workspace per gli output che non riguardano un solo cliente.';
