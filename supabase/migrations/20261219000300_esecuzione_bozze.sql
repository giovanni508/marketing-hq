-- =============================================================================
-- HQ Lab · Integrazione · Esecuzione delle bozze approvate, mai doppia
--
-- Ogni esecuzione passa da una presa in carico atomica (claim_draft_execution): una sola esecuzione
-- alla volta per bozza (lease), al massimo 3 tentativi. Un'esecuzione fallita può ritentare: la chiave
-- di idempotenza verso i servizi esterni è l'id della bozza, quindi un nuovo tentativo non duplica.
-- L'esito si registra solo con complete_draft_execution, da chi ha preso in carico.
-- =============================================================================

alter table public.drafts
  add column execution_attempts integer not null default 0 check (execution_attempts >= 0),
  add column execution_lease_until timestamptz,
  add column execution_claimed_by uuid references auth.users (id) on delete set null;
create index drafts_execution_claimed_by_idx on public.drafts (execution_claimed_by);
comment on column public.drafts.execution_lease_until is
  'Esecuzione in corso fino a questo istante (null = nessuna). Si imposta solo con claim_draft_execution.';

-- Guardia delle bozze: come prima, più le colonne dell'esecuzione e il nuovo tentativo dopo "failed".
create or replace function private.drafts_guard() returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_role public.member_role;
  v_requires_capo boolean := (new.level = 'spend' or new.is_publication);
  v_allowed public.draft_status[];
  v_exec boolean := coalesce(current_setting('hq.draft_execution', true), '') = 'on';
begin
  -- Chiamate di sistema (service_role o migrazioni): nessun vincolo di ruolo.
  if v_uid is null then
    return new;
  end if;

  if tg_op = 'INSERT' then
    if new.status <> 'pending' or new.decided_by is not null then
      raise exception 'una bozza nasce in attesa di approvazione' using errcode = '42501';
    end if;
    if new.execution_attempts <> 0 or new.execution_lease_until is not null or new.execution_claimed_by is not null then
      raise exception 'una bozza nasce senza esecuzioni' using errcode = '42501';
    end if;
    new.created_by := v_uid;
    return new;
  end if;

  if new.workspace_id <> old.workspace_id or new.agent_slug <> old.agent_slug or new.action_id <> old.action_id
     or new.level <> old.level or new.is_publication <> old.is_publication
     or new.client_id is distinct from old.client_id or new.run_id is distinct from old.run_id
     or new.created_by is distinct from old.created_by then
    raise exception 'campi immutabili della bozza (agente, azione, livello, cliente, run, autore)' using errcode = '42501';
  end if;

  -- Le colonne dell'esecuzione cambiano solo dentro claim_draft_execution e complete_draft_execution.
  if not v_exec and (
       new.execution_attempts is distinct from old.execution_attempts
       or new.execution_lease_until is distinct from old.execution_lease_until
       or new.execution_claimed_by is distinct from old.execution_claimed_by) then
    raise exception 'esecuzione: si cambia solo con la presa in carico (claim_draft_execution)' using errcode = '42501';
  end if;

  if new.status is not distinct from old.status then
    -- nessuna decisione: chi decide e quando non si falsificano
    new.decided_by := old.decided_by;
    new.decided_at := old.decided_at;
    if old.status <> 'pending' and new.payload is distinct from old.payload then
      raise exception 'bozza già decisa: il contenuto non si modifica' using errcode = '42501';
    end if;
    return new;
  end if;

  v_allowed := case old.status
    when 'pending' then array['approved', 'edited', 'rejected']::public.draft_status[]
    when 'approved' then array['executed', 'failed']::public.draft_status[]
    when 'edited' then array['executed', 'failed']::public.draft_status[]
    when 'failed' then array['executed', 'failed']::public.draft_status[]
    else array[]::public.draft_status[]
  end;
  if not (new.status = any (v_allowed)) then
    raise exception 'passaggio di stato non ammesso: % → %', old.status, new.status using errcode = '42501';
  end if;

  if old.status = 'pending' then
    v_role := private.role_in(new.workspace_id);
    if not (
      v_role = 'capo'
      or (v_role = 'manager' and not v_requires_capo and (new.client_id is null or private.is_assigned(new.client_id)))
    ) then
      raise exception 'permesso negato: % non può decidere questa bozza%', coalesce(v_role::text, 'chi non è membro'),
        case when v_requires_capo then ' (spese e pubblicazioni le approva solo il Capo)' else '' end
        using errcode = '42501';
    end if;
    if new.status = 'rejected' and coalesce(new.decision_reason, '') = '' then
      raise exception 'il rifiuto richiede un motivo' using errcode = '23514';
    end if;
    new.decided_by := v_uid;
    new.decided_at := now();
  else
    if not v_exec then
      raise exception 'esito dell''esecuzione senza presa in carico (complete_draft_execution)' using errcode = '42501';
    end if;
    if old.payload is distinct from new.payload then
      raise exception 'bozza già decisa: il contenuto non si modifica' using errcode = '42501';
    end if;
    new.executed_at := coalesce(new.executed_at, now());
  end if;
  return new;
end;
$$;

-- -----------------------------------------------------------------------------
-- claim_draft_execution(bozza, lease): presa in carico atomica. Zero righe se la bozza non è eseguibile
-- (in attesa, rifiutata, già eseguita), se un'altra esecuzione è in corso o se i tentativi sono finiti.
-- -----------------------------------------------------------------------------
create function public.claim_draft_execution(p_draft_id uuid, p_lease_seconds integer default 300)
returns setof public.drafts
language plpgsql security definer
set search_path = ''
as $$
declare
  v public.drafts;
begin
  if p_lease_seconds is null or p_lease_seconds < 1 or p_lease_seconds > 3600 then
    raise exception 'lease tra 1 e 3600 secondi' using errcode = '22023';
  end if;
  select * into v from public.drafts where id = p_draft_id;
  if not found then
    return;
  end if;
  if auth.uid() is not null and not private.can_operate(v.workspace_id, v.client_id) then
    raise exception 'permesso negato: non operi su questo cliente' using errcode = '42501';
  end if;
  perform set_config('hq.draft_execution', 'on', true);
  return query
  update public.drafts d
  set execution_attempts = d.execution_attempts + 1,
      execution_lease_until = now() + make_interval(secs => p_lease_seconds),
      execution_claimed_by = auth.uid()
  where d.id = p_draft_id
    and d.status in ('approved', 'edited', 'failed')
    and d.execution_attempts < 3
    and (d.execution_lease_until is null or d.execution_lease_until < now())
  returning d.*;
  perform set_config('hq.draft_execution', 'off', true);
end;
$$;

-- -----------------------------------------------------------------------------
-- complete_draft_execution(bozza, ok, risultato, link Drive): esito dell'esecuzione presa in carico.
-- -----------------------------------------------------------------------------
create function public.complete_draft_execution(
  p_draft_id uuid,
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

revoke all on function public.claim_draft_execution(uuid, integer) from public, anon;
revoke all on function public.complete_draft_execution(uuid, boolean, jsonb, jsonb) from public, anon;
grant execute on function public.claim_draft_execution(uuid, integer) to authenticated, service_role;
grant execute on function public.complete_draft_execution(uuid, boolean, jsonb, jsonb) to authenticated, service_role;
