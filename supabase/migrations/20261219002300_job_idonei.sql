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
  if v_preferred = p_device_id then
    v_preferred := null;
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
      -- un job manuale lo esegue solo chi lo ha lanciato: la run nasce con launched_by = persona del computer e la
      -- policy delle run non ammette altro (decisione 187)
      and (j.source <> 'manual' or j.created_by is null or j.created_by = v_device.user_id)
      -- il computer preferito vale per i job programmati, ma non per quelli legati a una persona, e solo se è acceso
      -- E può prendere proprio quel job (persona idonea e capacità): altrimenti il job non resterebbe a nessuno
      and (
        j.source <> 'schedule' or j.target_user_id is not null or v_preferred is null
        or not exists (
          select 1 from public.devices pd
          where pd.id = v_preferred
            and pd.last_seen_at > now() - interval '120 seconds'
            and j.required_capabilities <@ pd.capabilities
            and (j.target_device_id is null or j.target_device_id = pd.id)
            and private.can_operate_as(j.workspace_id, j.client_id, pd.user_id)
        )
      )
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

-- Computer acceso (visto negli ultimi 120 s) di una persona che può eseguire il job; con p_with_caps anche con le
-- capacità richieste. Destinazioni (computer, persona) rispettate.
create function private.job_eligible_device_online(p_job public.job_queue, p_with_caps boolean) returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.devices d
    where d.workspace_id = p_job.workspace_id
      and d.last_seen_at > now() - interval '120 seconds'
      and (not p_with_caps or p_job.required_capabilities <@ d.capabilities)
      and (p_job.target_device_id is null or p_job.target_device_id = d.id)
      and (p_job.target_user_id is null or p_job.target_user_id = d.user_id)
      and (p_job.source <> 'manual' or p_job.created_by is null or p_job.created_by = d.user_id)
      and private.can_operate_as(p_job.workspace_id, p_job.client_id, d.user_id)
  );
$$;
revoke all on function private.job_eligible_device_online(public.job_queue, boolean) from public, anon, authenticated;

create or replace function public.expire_unclaimed_jobs(p_workspace_id uuid, p_max_age_seconds integer default 900)
returns setof public.job_queue
language plpgsql security definer
set search_path = ''
as $$
declare
  j public.job_queue;
  v_uid uuid := auth.uid();
  v_nobody boolean;
  v_hint text;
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
    -- un computer pienamente idoneo e acceso: il job è solo in attesa del suo turno, non si chiude
    if private.job_eligible_device_online(j, true) then
      continue;
    end if;
    -- nessun computer acceso di una persona idonea (senza guardare i connettori)?
    v_nobody := not private.job_eligible_device_online(j, false);
    v_hint := case
      when j.target_user_id is not null
        then 'accendi il computer della persona indicata per questo lavoro, che deve poter lavorare su questo cliente, e rilancia'
      when j.source = 'manual' and j.created_by is not null
        then 'accendi il computer di chi ha lanciato il lavoro e rilancia'
      else 'accendi il computer di chi è assegnato al cliente (o del Capo) e rilancia' end;
    update public.job_queue q
    set status = 'failed',
        last_error = 'needs_device: ' || case when v_nobody
            then 'nessun computer di una persona che può lavorare su questo cliente è acceso'
            else 'nessun computer con i connettori richiesti' end
          || ' (' || coalesce(nullif(array_to_string(q.required_capabilities, ', '), ''), 'nessuno indicato')
          || ') ha preso il job entro ' || (p_max_age_seconds / 60) || ' minuti: '
          || case when v_nobody then v_hint else 'accendi il computer giusto o collega i connettori e rilancia' end,
        completed_at = now()
    where q.id = j.id
    returning q.* into j;
    insert into public.activity_feed (workspace_id, client_id, actor_type, type, summary, subject_type, subject_id, payload)
    values (
      j.workspace_id, j.client_id, 'system', 'job.needs_device',
      case when v_nobody
        then 'Il lavoro ' || coalesce(j.agent_slug, j.kind::text) || ' non è partito: nessun computer di una persona che può lavorare su questo cliente è acceso. ' || upper(left(v_hint, 1)) || substr(v_hint, 2) || '.'
        else 'Il lavoro ' || coalesce(j.agent_slug, j.kind::text) || ' non è partito: nessun computer con i connettori giusti lo ha preso. Accendi un computer con i connettori richiesti (di chi ha lanciato il lavoro, se è stato lanciato a mano), poi rilancia.' end,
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

-- Vocali Telegram: "c'è un trascrittore acceso?" conta solo i computer di chi può lavorare sul cliente della proposta
-- (come claim_job); senza, chi manda il vocale aspetterebbe 10 minuti invece di ricevere subito no_transcriber.
create or replace function public.start_telegram_transcription(p_proposal_id uuid, p_storage_path text, p_mime_type text)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  p public.telegram_order_proposals;
  v_job uuid;
begin
  select * into p from public.telegram_order_proposals where id = p_proposal_id for update;
  if not found or p.status <> 'transcribing' or p.transcription_job_id is not null then
    return jsonb_build_object('status', 'stale', 'jobId', null);
  end if;
  if p_storage_path is null
     or p_storage_path !~ ('^' || p.workspace_id::text || '/' || p.id::text || '\.[a-z0-9]{2,5}$') then
    raise exception 'percorso dell''audio non valido: atteso <workspace>/<proposta>.<estensione>' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.devices d
    where d.workspace_id = p.workspace_id and 'transcriber' = any (d.capabilities)
      and d.last_seen_at > now() - interval '120 seconds'
      and private.can_operate_as(p.workspace_id, p.client_id, d.user_id)
  ) then
    update public.telegram_order_proposals
    set status = 'failed', failure_reason = 'no_transcriber', voice_storage_path = p_storage_path, updated_at = now()
    where id = p.id;
    return jsonb_build_object('status', 'no_transcriber', 'jobId', null);
  end if;
  insert into public.job_queue (
    workspace_id, client_id, kind, payload, priority, required_capabilities, source, dedupe_key, max_attempts,
    created_by
  )
  values (
    p.workspace_id, p.client_id, 'transcription'::public.job_kind,
    jsonb_build_object('proposalId', p.id, 'storagePath', p_storage_path, 'mimeType', left(coalesce(p_mime_type, 'audio/ogg'), 64),
      'durationSeconds', coalesce(p.voice_duration_seconds, 0), 'language', 'it'),
    20, array['transcriber'], 'system', 'telegram:transcription:' || p.id::text, 2, p.requested_by
  )
  returning id into v_job;
  update public.telegram_order_proposals
  set transcription_job_id = v_job, voice_storage_path = p_storage_path, updated_at = now()
  where id = p.id;
  return jsonb_build_object('status', 'ok', 'jobId', v_job);
end;
$$;
