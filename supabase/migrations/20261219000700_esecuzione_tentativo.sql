-- =============================================================================
-- HQ Lab · Revisione dell'integrazione · Esito legato al tentativo, rilascio della presa in carico
--
-- * complete_draft_execution riceve il numero del tentativo (execution_attempts restituito da
--   claim_draft_execution) e chiude solo quella presa in carico, anche per il service role: un tentativo
--   arrivato in ritardo (lease scaduto, bozza ripresa da un altro computer) non registra l'esito dell'altro.
-- * release_draft_execution: rilascia la presa in carico senza consumare il tentativo, quando l'esecuzione
--   non è nemmeno partita (es. la run non si è potuta creare). Solo lo stesso tentativo, solo se in corso.
-- =============================================================================

drop function public.complete_draft_execution(uuid, boolean, jsonb, jsonb);

create function public.complete_draft_execution(
  p_draft_id uuid,
  p_attempt integer,
  p_ok boolean,
  p_result jsonb default null,
  p_drive_links jsonb default null
) returns public.drafts
language plpgsql security definer
set search_path = ''
as $$
declare
  v public.drafts;
begin
  select * into v from public.drafts where id = p_draft_id for update;
  if not found then
    raise exception 'bozza % inesistente', p_draft_id using errcode = 'P0002';
  end if;
  if auth.uid() is not null and not private.can_operate(v.workspace_id, v.client_id) then
    raise exception 'permesso negato: non operi su questo cliente' using errcode = '42501';
  end if;
  if v.execution_lease_until is null or v.status not in ('approved', 'edited', 'failed') then
    raise exception 'esecuzione non presa in carico: usa claim_draft_execution prima di registrare l''esito'
      using errcode = '55000';
  end if;
  -- vale per tutti, service role compreso: si chiude solo la propria presa in carico
  if p_attempt is null or v.execution_attempts <> p_attempt then
    raise exception 'esito del tentativo % su una presa in carico del tentativo %: non si registra',
      p_attempt, v.execution_attempts using errcode = '55000';
  end if;
  if auth.uid() is not null and v.execution_claimed_by is distinct from auth.uid() then
    raise exception 'esecuzione presa in carico da un''altra persona' using errcode = '42501';
  end if;
  perform set_config('hq.draft_execution', 'on', true);
  update public.drafts
  set status = case when p_ok then 'executed'::public.draft_status else 'failed'::public.draft_status end,
      execution_result = p_result,
      executed_at = now(),
      execution_lease_until = null,
      drive_links = coalesce(p_drive_links, drive_links)
  where id = p_draft_id
  returning * into v;
  perform set_config('hq.draft_execution', 'off', true);
  return v;
end;
$$;

-- Rilascio: zero righe se la presa in carico non è quella del tentativo indicato o non è più in corso.
create function public.release_draft_execution(p_draft_id uuid, p_attempt integer)
returns setof public.drafts
language plpgsql security definer
set search_path = ''
as $$
declare
  v public.drafts;
begin
  select * into v from public.drafts where id = p_draft_id for update;
  if not found then
    return;
  end if;
  if auth.uid() is not null and not private.can_operate(v.workspace_id, v.client_id) then
    raise exception 'permesso negato: non operi su questo cliente' using errcode = '42501';
  end if;
  if auth.uid() is not null and v.execution_claimed_by is distinct from auth.uid() then
    return;
  end if;
  perform set_config('hq.draft_execution', 'on', true);
  return query
  update public.drafts d
  set execution_attempts = d.execution_attempts - 1,
      execution_lease_until = null,
      execution_claimed_by = null
  where d.id = p_draft_id
    and d.execution_attempts = p_attempt
    and p_attempt > 0
    and d.execution_lease_until is not null
    and d.status in ('approved', 'edited', 'failed')
  returning d.*;
  perform set_config('hq.draft_execution', 'off', true);
end;
$$;

revoke all on function public.complete_draft_execution(uuid, integer, boolean, jsonb, jsonb) from public, anon;
revoke all on function public.release_draft_execution(uuid, integer) from public, anon;
grant execute on function public.complete_draft_execution(uuid, integer, boolean, jsonb, jsonb)
  to authenticated, service_role;
grant execute on function public.release_draft_execution(uuid, integer) to authenticated, service_role;
