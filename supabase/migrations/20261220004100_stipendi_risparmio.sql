-- =============================================================================
-- HQ Lab · Stipendi finti degli agenti e risparmio del mese (decisione 583)
--
-- 1. workspace_settings.agent_salaries: gli stipendi al mese cambiati dal Capo, per slug (gli altri restano quelli di
--    partenza, scritti nel codice). workspace_settings.claude_monthly_eur: quanto costano al mese gli abbonamenti
--    Claude; null = non indicato. Li cambia solo il Capo, come le altre impostazioni (policy già esistente).
-- 2. savings_by_month(p_workspace_id, p_months): per ogni mese (nel fuso dell'agenzia) quanti lavori ha consegnato
--    ciascun agente e quanto si è speso davvero. Il conto lo fa l'interfaccia. Vale la RLS di chi chiama; un lavoro
--    tolto dalla lista conta lo stesso: è stato fatto.
-- =============================================================================

alter table public.workspace_settings
  add column agent_salaries jsonb not null default '{}'::jsonb
    check (jsonb_typeof(agent_salaries) = 'object'),
  add column claude_monthly_eur numeric(10, 2)
    check (claude_monthly_eur is null or claude_monthly_eur >= 0);

comment on column public.workspace_settings.agent_salaries is
  'Stipendi finti al mese cambiati dal Capo, per slug di agente: servono solo al risparmio (decisione 583).';
comment on column public.workspace_settings.claude_monthly_eur is
  'Costo al mese degli abbonamenti Claude dell''agenzia; null = non indicato (decisione 583).';

create function public.savings_by_month(p_workspace_id uuid, p_months integer default 6)
returns table (month text, agent_slug text, runs integer, eur numeric)
language sql stable security invoker
set search_path = ''
as $$
  with tz as (
    select coalesce(
      (select s.timezone from public.workspace_settings s where s.workspace_id = p_workspace_id), 'Europe/Rome'
    ) as name
  ),
  since as (
    select (date_trunc('month', now() at time zone tz.name)
      - make_interval(months => least(greatest(coalesce(p_months, 6), 1), 24) - 1)) at time zone tz.name as at
    from tz
  ),
  work as (
    select r.agent_slug, coalesce(r.finished_at, r.started_at, r.created_at) as at
    from public.runs r
    where r.workspace_id = p_workspace_id and r.status in ('succeeded', 'awaiting_approval')
  )
  select to_char(w.at at time zone tz.name, 'YYYY-MM'), w.agent_slug, count(*)::integer, 0::numeric
  from work w, tz, since
  where w.at >= since.at
  group by 1, 2
  union all
  select to_char(c.created_at at time zone tz.name, 'YYYY-MM'), null::text, 0,
    sum(coalesce(c.cost_actual_eur, c.cost_estimated_eur))
  from public.cost_ledger c, tz, since
  where c.workspace_id = p_workspace_id and c.created_at >= since.at
  group by 1
$$;

revoke all on function public.savings_by_month(uuid, integer) from public, anon;
grant execute on function public.savings_by_month(uuid, integer) to authenticated, service_role;

comment on function public.savings_by_month(uuid, integer) is
  'Lavori consegnati per agente e spesa vera, mese per mese: serve al risparmio nella pagina Costi (decisione 583).';
