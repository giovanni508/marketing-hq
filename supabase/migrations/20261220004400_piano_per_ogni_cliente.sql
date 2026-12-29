-- =============================================================================
-- HQ Lab · Un piano per ogni cliente (richiesta di Giovanni del 29/12, decisione 585)
--
-- "Ogni cliente deve avere il suo piano." Il piano editoriale lo scrive Sole da sola: quello del mese, e dal giorno 20
-- quello del mese dopo. Resta una bozza da approvare. Lo mette in coda il computer HQ, un cliente alla volta.
--
-- 1. workspace_settings.client_plans: l'interruttore dell'agenzia, acceso di partenza. È separato da «Lavori a orario»
--    (automations_on_since), che resta com'è. Lo cambia solo il Capo, come le altre impostazioni (policy esistente).
-- 2. Un cliente nuovo nasce con Sole accesa, oltre a Charles Xavier, Victor Stone e Alfred.
-- 3. I clienti che ci sono già: Sole si accende dove nessuno l'ha mai toccata. Chi l'ha spenta a mano la ritrova spenta.
-- 4. `set_client_plans`: accende e spegne. Spegnendo annulla i piani in coda che nessuno ha chiesto, e lo scrive nel
--    lavoro: riaccendendo ripartono. Uno annullato da una persona invece resta annullato.
-- =============================================================================

alter table public.workspace_settings
  add column client_plans boolean not null default true;

comment on column public.workspace_settings.client_plans is
  'Sole tiene pronto da sola il piano editoriale di ogni cliente; false = solo a richiesta (decisione 585).';

create or replace function private.client_default_agents() returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  insert into public.client_agents (workspace_id, client_id, agent_slug, enabled, updated_by)
  select new.workspace_id, new.id, a.slug,
    a.slug in ('charles-xavier', 'victor-stone', 'alfred', 'wanda-maximoff'), null
  from public.agents a
  where a.workspace_id = new.workspace_id
  on conflict do nothing;
  return new;
end;
$$;

update public.client_agents t
set enabled = true
from public.clients c
where c.id = t.client_id
  and c.status in ('onboarding', 'active')
  and t.agent_slug = 'wanda-maximoff'
  and not t.enabled
  and t.updated_by is null;

create function public.set_client_plans(p_workspace_id uuid, p_on boolean) returns integer
language plpgsql security definer
set search_path = ''
as $$
declare
  v_dropped integer := 0;
begin
  if auth.uid() is not null and not private.has_role(p_workspace_id, 'capo') then
    raise exception 'permesso negato: i piani automatici li accende e li spegne il Capo' using errcode = '42501';
  end if;
  update public.workspace_settings set client_plans = p_on
  where workspace_id = p_workspace_id and client_plans is distinct from p_on;
  if not p_on then
    update public.job_queue
    set status = 'cancelled', completed_at = now(), lease_until = null, last_error = 'client_plans_off'
    where workspace_id = p_workspace_id
      and status = 'queued'
      and payload ->> 'trigger' = 'client_plans';
    get diagnostics v_dropped = row_count;
  end if;
  return v_dropped;
end;
$$;

comment on function public.set_client_plans(uuid, boolean) is
  'Accende o spegne «Un piano per ogni cliente» (solo il Capo); torna quanti piani in coda ha annullato.';

revoke all on function public.set_client_plans(uuid, boolean) from public, anon;
grant execute on function public.set_client_plans(uuid, boolean) to authenticated, service_role;
