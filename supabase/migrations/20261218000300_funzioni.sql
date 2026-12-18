-- =============================================================================
-- HQ Lab · Fase 1 · Funzioni: coda job con claim e lease, heartbeat, memoria, limiti
-- Le funzioni pubbliche sono chiamabili via RPC solo da "authenticated" e "service_role".
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Verifica che il computer appartenga a chi chiama e che possa eseguire job
-- -----------------------------------------------------------------------------
create function private.assert_device(p_device_id uuid) returns public.devices
language plpgsql stable security definer
set search_path = ''
as $$
declare
  v_device public.devices;
begin
  select * into v_device from public.devices where id = p_device_id;
  if not found then
    raise exception 'computer % non registrato', p_device_id using errcode = 'P0002';
  end if;
  if auth.uid() is not null and v_device.user_id <> auth.uid() then
    raise exception 'questo computer appartiene a un''altra persona' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.members m
    where m.workspace_id = v_device.workspace_id and m.user_id = v_device.user_id and m.role <> 'viewer'
  ) then
    raise exception 'chi ha solo lettura non esegue job' using errcode = '42501';
  end if;
  return v_device;
end;
$$;

-- -----------------------------------------------------------------------------
-- release_expired_leases(): i job con lease scaduto tornano in coda (o falliscono se
-- hanno esaurito i tentativi). Restituisce quanti job ha rilasciato.
-- -----------------------------------------------------------------------------
create function public.release_expired_leases() returns integer
language plpgsql security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  update public.job_queue j
  set status = case when j.attempts >= j.max_attempts then 'failed'::public.job_status else 'queued'::public.job_status end,
      last_error = concat_ws(' | ', j.last_error, 'lease scaduto su ' || coalesce(j.claimed_by::text, '?')),
      completed_at = case when j.attempts >= j.max_attempts then now() else null end,
      claimed_by = null,
      claimed_at = null,
      lease_until = null
  where j.status in ('claimed', 'running') and j.lease_until < now();
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- -----------------------------------------------------------------------------
-- claim_job(device, capabilities, lease): prende atomicamente il prossimo job eseguibile.
-- FOR UPDATE SKIP LOCKED: due computer che chiamano insieme non prendono mai lo stesso job.
-- I job programmati (source = 'schedule') vanno al computer preferito del workspace se è online.
-- Restituisce zero o una riga.
-- -----------------------------------------------------------------------------
create function public.claim_job(
  p_device_id uuid,
  p_capabilities text[] default '{}',
  p_lease_seconds integer default 300
) returns setof public.job_queue
language plpgsql security definer
set search_path = ''
as $$
declare
  v_device public.devices;
  v_preferred uuid;
  v_preferred_online boolean := false;
begin
  if p_lease_seconds is null or p_lease_seconds < 1 or p_lease_seconds > 3600 then
    raise exception 'lease tra 1 e 3600 secondi' using errcode = '22023';
  end if;
  v_device := private.assert_device(p_device_id);

  perform public.release_expired_leases();

  update public.devices
  set last_seen_at = now(), capabilities = coalesce(p_capabilities, '{}')
  where id = p_device_id;

  select s.preferred_device_id into v_preferred
  from public.workspace_settings s where s.workspace_id = v_device.workspace_id;
  if v_preferred is not null and v_preferred <> p_device_id then
    select d.last_seen_at > now() - interval '120 seconds' into v_preferred_online
    from public.devices d where d.id = v_preferred;
  end if;

  return query
  with next_job as (
    select j.id
    from public.job_queue j
    where j.workspace_id = v_device.workspace_id
      and j.status = 'queued'
      and j.run_at <= now()
      and j.required_capabilities <@ coalesce(p_capabilities, '{}')
      and (j.target_device_id is null or j.target_device_id = p_device_id)
      and (j.source <> 'schedule' or not coalesce(v_preferred_online, false))
    order by j.priority desc, j.run_at, j.created_at
    limit 1
    for update skip locked
  )
  update public.job_queue j
  set status = 'claimed',
      claimed_by = p_device_id,
      claimed_at = now(),
      lease_until = now() + make_interval(secs => p_lease_seconds),
      attempts = j.attempts + 1
  from next_job
  where j.id = next_job.id
  returning j.*;
end;
$$;

-- -----------------------------------------------------------------------------
-- heartbeat(device, lease): il computer è vivo; rinnova i lease dei suoi job.
-- Tiene anche attivo il progetto Supabase gratuito (pausa dopo 7 giorni di inattività).
-- Restituisce quanti job ha esteso.
-- -----------------------------------------------------------------------------
create function public.heartbeat(p_device_id uuid, p_lease_seconds integer default 300) returns integer
language plpgsql security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  if p_lease_seconds is null or p_lease_seconds < 1 or p_lease_seconds > 3600 then
    raise exception 'lease tra 1 e 3600 secondi' using errcode = '22023';
  end if;
  perform private.assert_device(p_device_id);
  update public.devices set last_seen_at = now() where id = p_device_id;
  update public.job_queue
  set lease_until = now() + make_interval(secs => p_lease_seconds)
  where claimed_by = p_device_id and status in ('claimed', 'running') and lease_until >= now();
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- -----------------------------------------------------------------------------
-- Avanzamento di un job da parte del computer che lo ha preso
-- -----------------------------------------------------------------------------
create function private.owned_job(p_job_id uuid, p_device_id uuid) returns public.job_queue
language plpgsql security definer
set search_path = ''
as $$
declare
  v_job public.job_queue;
begin
  perform private.assert_device(p_device_id);
  select * into v_job from public.job_queue where id = p_job_id for update;
  if not found then
    raise exception 'job % inesistente', p_job_id using errcode = 'P0002';
  end if;
  if v_job.claimed_by is distinct from p_device_id or v_job.status not in ('claimed', 'running') then
    raise exception 'il job non è in carico a questo computer (lease scaduto o già concluso)' using errcode = '55000';
  end if;
  return v_job;
end;
$$;

create function public.start_job(p_job_id uuid, p_device_id uuid, p_run_id uuid default null) returns public.job_queue
language plpgsql security definer
set search_path = ''
as $$
declare
  v_job public.job_queue;
begin
  perform private.owned_job(p_job_id, p_device_id);
  update public.job_queue set status = 'running', run_id = coalesce(p_run_id, run_id)
  where id = p_job_id returning * into v_job;
  return v_job;
end;
$$;

create function public.complete_job(p_job_id uuid, p_device_id uuid, p_result jsonb default null) returns public.job_queue
language plpgsql security definer
set search_path = ''
as $$
declare
  v_job public.job_queue;
begin
  perform private.owned_job(p_job_id, p_device_id);
  update public.job_queue
  set status = 'succeeded', result = p_result, completed_at = now(), lease_until = null
  where id = p_job_id returning * into v_job;
  return v_job;
end;
$$;

-- Fallimento: ritenta con backoff se restano tentativi, altrimenti "failed".
create function public.fail_job(
  p_job_id uuid,
  p_device_id uuid,
  p_error text,
  p_retry_in_seconds integer default 60
) returns public.job_queue
language plpgsql security definer
set search_path = ''
as $$
declare
  v_job public.job_queue;
begin
  v_job := private.owned_job(p_job_id, p_device_id);
  if v_job.attempts < v_job.max_attempts then
    update public.job_queue
    set status = 'queued', last_error = p_error, claimed_by = null, claimed_at = null, lease_until = null,
        run_at = now() + make_interval(secs => greatest(coalesce(p_retry_in_seconds, 60), 0) * v_job.attempts)
    where id = p_job_id returning * into v_job;
  else
    update public.job_queue
    set status = 'failed', last_error = p_error, completed_at = now(), lease_until = null
    where id = p_job_id returning * into v_job;
  end if;
  return v_job;
end;
$$;

-- Annullamento dalla consolle: il Capo o chi ha creato il job.
create function public.cancel_job(p_job_id uuid) returns public.job_queue
language plpgsql security definer
set search_path = ''
as $$
declare
  v_job public.job_queue;
begin
  select * into v_job from public.job_queue where id = p_job_id for update;
  if not found then
    raise exception 'job % inesistente', p_job_id using errcode = 'P0002';
  end if;
  if auth.uid() is not null
     and not private.has_role(v_job.workspace_id, 'capo')
     and v_job.created_by is distinct from auth.uid() then
    raise exception 'solo il Capo o chi ha creato il job può annullarlo' using errcode = '42501';
  end if;
  if v_job.status not in ('queued', 'claimed', 'running') then
    raise exception 'job già concluso (%)', v_job.status using errcode = '55000';
  end if;
  update public.job_queue
  set status = 'cancelled', completed_at = now(), lease_until = null
  where id = p_job_id returning * into v_job;
  return v_job;
end;
$$;

-- -----------------------------------------------------------------------------
-- Memoria: ricerca full-text in italiano (con RLS: security invoker)
-- Ordine: livello più specifico prima (cliente → settore → team → agente), poi pertinenza.
-- -----------------------------------------------------------------------------
create function public.search_memory(
  p_workspace_id uuid,
  p_query text,
  p_scopes public.memory_scope[] default null,
  p_client_id uuid default null,
  p_sector_id uuid default null,
  p_agent_slug text default null,
  p_include_archived boolean default false,
  p_limit integer default 20
) returns table (entry public.memory_entries, rank real)
language sql stable security invoker
set search_path = ''
as $$
  select e, ts_rank(e.search, q) as rank
  from public.memory_entries e,
       websearch_to_tsquery('italian'::regconfig, p_query) q
  where e.workspace_id = p_workspace_id
    and e.search @@ q
    and (p_scopes is null or e.scope = any (p_scopes))
    and (p_client_id is null or e.client_id = p_client_id or e.scope <> 'client')
    and (p_sector_id is null or e.sector_id = p_sector_id or e.scope <> 'sector')
    and (p_agent_slug is null or e.agent_slug = p_agent_slug or e.scope <> 'agent')
    and (p_include_archived or (e.status = 'active' and (e.expires_at is null or e.expires_at > now())))
  order by case e.scope when 'client' then 0 when 'sector' then 1 when 'team' then 2 else 3 end,
           ts_rank(e.search, q) desc
  limit least(greatest(coalesce(p_limit, 20), 1), 100);
$$;

-- -----------------------------------------------------------------------------
-- Lezioni: chi decide e quando
-- -----------------------------------------------------------------------------
create function private.lessons_stamp() returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if new.status is distinct from old.status and auth.uid() is not null then
    new.decided_by := auth.uid();
    new.decided_at := now();
  end if;
  return new;
end;
$$;

create trigger lessons_stamp before update on public.lessons
  for each row execute function private.lessons_stamp();

-- -----------------------------------------------------------------------------
-- Dimensione del database (avviso in Caverna vicino al limite di 500 MB del piano gratuito)
-- -----------------------------------------------------------------------------
create function public.db_size_bytes() returns bigint
language sql stable security definer
set search_path = ''
as $$
  select pg_catalog.pg_database_size(pg_catalog.current_database());
$$;

-- -----------------------------------------------------------------------------
-- Privilegi sulle funzioni
-- -----------------------------------------------------------------------------
revoke all on function public.release_expired_leases() from public, anon;
revoke all on function public.claim_job(uuid, text[], integer) from public, anon;
revoke all on function public.heartbeat(uuid, integer) from public, anon;
revoke all on function public.start_job(uuid, uuid, uuid) from public, anon;
revoke all on function public.complete_job(uuid, uuid, jsonb) from public, anon;
revoke all on function public.fail_job(uuid, uuid, text, integer) from public, anon;
revoke all on function public.cancel_job(uuid) from public, anon;
revoke all on function public.search_memory(uuid, text, public.memory_scope[], uuid, uuid, text, boolean, integer) from public, anon;
revoke all on function public.db_size_bytes() from public, anon;

grant execute on function public.release_expired_leases() to authenticated, service_role;
grant execute on function public.claim_job(uuid, text[], integer) to authenticated, service_role;
grant execute on function public.heartbeat(uuid, integer) to authenticated, service_role;
grant execute on function public.start_job(uuid, uuid, uuid) to authenticated, service_role;
grant execute on function public.complete_job(uuid, uuid, jsonb) to authenticated, service_role;
grant execute on function public.fail_job(uuid, uuid, text, integer) to authenticated, service_role;
grant execute on function public.cancel_job(uuid) to authenticated, service_role;
grant execute on function public.search_memory(uuid, text, public.memory_scope[], uuid, uuid, text, boolean, integer) to authenticated, service_role;
grant execute on function public.db_size_bytes() to authenticated, service_role;

revoke all on all functions in schema private from public, anon;
grant execute on all functions in schema private to authenticated, service_role;
