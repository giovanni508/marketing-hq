-- =============================================================================
-- HQ Lab · Job solo a chi può eseguirli (decisioni 157, 162, 174-176)
--
-- claim_job non guardava chi è la persona del computer: un job di un cliente poteva finire sul computer di un Viewer o
-- di un Operatore non assegnato, la run falliva per le RLS e il job tornava in coda dopo ~30 s. Ora un computer prende
-- un job solo se la sua persona può operare su quel cliente (private.can_operate_as, la stessa regola delle RLS:
-- Capo sempre; Manager e Operatore se assegnati al cliente o se il job è di workspace; Viewer mai). Vale per ogni tipo
-- di job, compresa la trascrizione dei vocali (`transcriber`).
--
-- expire_unclaimed_jobs: se nessun computer acceso (visto negli ultimi 120 s) è di una persona idonea, il motivo
-- dice "nessun computer di una persona che può lavorare su questo cliente è acceso".
-- =============================================================================

create or replace function public.claim_job(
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
      and (j.target_user_id is null or j.target_user_id = v_device.user_id)
      -- la persona del computer deve poter operare su quel cliente (o sul workspace): Viewer mai
      and private.can_operate_as(j.workspace_id, j.client_id, v_device.user_id)
      -- il computer preferito vale per i job programmati, ma non per quelli legati a una persona
      and (j.source <> 'schedule' or j.target_user_id is not null or not coalesce(v_preferred_online, false))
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

revoke all on function public.claim_job(uuid, text[], integer) from public, anon;
grant execute on function public.claim_job(uuid, text[], integer) to authenticated, service_role;

-- Un computer acceso e idoneo per il job: stessa workspace, visto da meno di 120 s, persona che può operare,
-- capacità e destinazioni rispettate.
create function private.job_has_eligible_device(p_job public.job_queue) returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.devices d
    where d.workspace_id = p_job.workspace_id
      and d.last_seen_at > now() - interval '120 seconds'
      and p_job.required_capabilities <@ d.capabilities
      and (p_job.target_device_id is null or p_job.target_device_id = d.id)
      and (p_job.target_user_id is null or p_job.target_user_id = d.user_id)
      and private.can_operate_as(p_job.workspace_id, p_job.client_id, d.user_id)
  );
$$;
revoke all on function private.job_has_eligible_device(public.job_queue) from public, anon, authenticated;

create or replace function public.expire_unclaimed_jobs(p_workspace_id uuid, p_max_age_seconds integer default 900)
returns setof public.job_queue
language plpgsql security definer
set search_path = ''
as $$
declare
  j public.job_queue;
  v_uid uuid := auth.uid();
  v_nobody boolean;
begin
  if p_max_age_seconds is null or p_max_age_seconds < 60 then
    raise exception 'scadenza minima 60 secondi' using errcode = '22023';
  end if;
  if v_uid is not null and private.role_in(p_workspace_id) is distinct from 'capo'
     and private.role_in(p_workspace_id) is distinct from 'manager'
     and private.role_in(p_workspace_id) is distinct from 'operatore' then
    raise exception 'permesso negato: solo chi opera nel workspace chiude i job senza computer' using errcode = '42501';
  end if;
  for j in
    select q.* from public.job_queue q
    where q.workspace_id = p_workspace_id
      and q.status = 'queued'
      and q.attempts = 0
      and q.kind in ('agent_run', 'automation', 'publish')
      and q.run_at < now() - make_interval(secs => p_max_age_seconds)
      and (v_uid is null or private.can_operate(q.workspace_id, q.client_id))
    for update
  loop
    v_nobody := not private.job_has_eligible_device(j);
    update public.job_queue q
    set status = 'failed',
        last_error = 'needs_device: ' || case when v_nobody
            then 'nessun computer di una persona che può lavorare su questo cliente è acceso'
            else 'nessun computer con i connettori richiesti' end
          || ' (' || coalesce(nullif(array_to_string(q.required_capabilities, ', '), ''), 'nessuno indicato')
          || ') ha preso il job entro ' || (p_max_age_seconds / 60) || ' minuti: '
          || case when v_nobody
            then 'accendi il computer di chi è assegnato al cliente (o del Capo) e rilancia'
            else 'accendi il computer giusto o collega i connettori e rilancia' end,
        completed_at = now()
    where q.id = j.id
    returning q.* into j;
    insert into public.activity_feed (workspace_id, client_id, actor_type, type, summary, subject_type, subject_id, payload)
    values (
      j.workspace_id, j.client_id, 'system', 'job.needs_device',
      case when v_nobody
        then 'Il lavoro ' || coalesce(j.agent_slug, j.kind::text) || ' non è partito: nessun computer di una persona che può lavorare su questo cliente è acceso. Accendi il computer di chi è assegnato al cliente (o del Capo), poi rilancia.'
        else 'Il lavoro ' || coalesce(j.agent_slug, j.kind::text) || ' non è partito: nessun computer con i connettori giusti lo ha preso. Accendi il computer di chi lo ha lanciato o collega i connettori, poi rilancia.' end,
      'job', j.id::text,
      jsonb_build_object('kind', j.kind, 'requiredCapabilities', to_jsonb(j.required_capabilities),
        'targetDeviceId', j.target_device_id, 'noEligibleDevice', v_nobody)
    );
    return next j;
  end loop;
end;
$$;

revoke all on function public.expire_unclaimed_jobs(uuid, integer) from public, anon;
grant execute on function public.expire_unclaimed_jobs(uuid, integer) to authenticated, service_role;
