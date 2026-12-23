-- =============================================================================
-- HQ Lab · Pausa quando finisce il limite di Claude (decisione 553)
--
-- Il piano di Claude dà un tanto ogni cinque ore e ogni settimana. Quando finisce, prima ogni lavoro in coda partiva,
-- falliva in due secondi e consumava i suoi tentativi. Ora il lavoro torna in coda senza perdere il tentativo e il
-- computer smette di prendere lavori di Claude fino all'ora in cui il limite si rinnova.
--
-- 1. `devices.paused_until`: fino a quando. Il computer resta acceso e con le sue capacità vere.
-- 2. `postpone_job`: rimette in coda il lavoro e mette in pausa il computer, insieme.
-- 3. `pause_device`: il computer (o la persona, con «Riprova adesso») toglie o mette la pausa.
-- 4. `claim_job`: un computer in pausa fa solo ciò che non usa Claude; se è il preferito, non blocca gli altri.
-- 5. `private.job_eligible_device_online`: un lavoro in attesa della ripresa non scade.
-- Solo aggiunte: l'app e i computer con il codice di prima continuano a funzionare.
-- =============================================================================

alter table public.devices add column paused_until timestamptz;
comment on column public.devices.paused_until is
  'È finito il limite di Claude: fino a quest''ora il computer non prende lavori di Claude (null = nessuna pausa).';

/* Mette o toglie la pausa. Nel feed si scrive solo quando comincia: una riga, non una per lavoro. */
create function private.set_device_pause(p_device_id uuid, p_until timestamptz) returns public.devices
language plpgsql security definer
set search_path = ''
as $$
declare
  v_old timestamptz;
  v_device public.devices;
  v_tz text;
  v_day text;
begin
  select d.paused_until into v_old from public.devices d where d.id = p_device_id for update;
  update public.devices d
  -- l'orologio del computer può essere avanti o indietro: almeno un minuto, al massimo otto giorni
  set paused_until = case when p_until is null then null
    else least(greatest(p_until, now() + interval '1 minute'), now() + interval '8 days') end
  where d.id = p_device_id
  returning * into v_device;
  if v_device.paused_until is not null and coalesce(v_old <= now(), true) then
    v_tz := coalesce(
      (select s.timezone from public.workspace_settings s where s.workspace_id = v_device.workspace_id), 'Europe/Rome');
    v_day := to_char(v_device.paused_until at time zone v_tz, 'DD/MM');
    insert into public.activity_feed (workspace_id, client_id, actor_type, type, summary, subject_type, subject_id, payload)
    values (
      v_device.workspace_id, null, 'system', 'device.paused',
      'È finito il limite di Claude sul computer ' || left(v_device.name, 60) || ': i lavori riprendono da soli '
        || case when v_day = to_char(now() at time zone v_tz, 'DD/MM') then '' else 'il ' || v_day || ' ' end
        || 'alle ' || to_char(v_device.paused_until at time zone v_tz, 'HH24:MI') || '.',
      'device', v_device.id::text,
      jsonb_build_object('deviceId', v_device.id, 'until', v_device.paused_until)
    );
  end if;
  return v_device;
end;
$$;
revoke all on function private.set_device_pause(uuid, timestamptz) from public, anon, authenticated;

create function public.pause_device(p_device_id uuid, p_until timestamptz default null) returns public.devices
language plpgsql security definer
set search_path = ''
as $$
begin
  perform private.assert_device(p_device_id);
  return private.set_device_pause(p_device_id, p_until);
end;
$$;
revoke all on function public.pause_device(uuid, timestamptz) from public, anon;
grant execute on function public.pause_device(uuid, timestamptz) to authenticated, service_role;

create function public.postpone_job(
  p_job_id uuid,
  p_device_id uuid,
  p_reason text,
  p_until timestamptz,
  p_pause_device boolean default true
) returns public.job_queue
language plpgsql security definer
set search_path = ''
as $$
declare
  v_job public.job_queue;
begin
  if p_until is null then
    raise exception 'manca l''ora in cui riprovare' using errcode = '22023';
  end if;
  v_job := private.owned_job(p_job_id, p_device_id);
  update public.job_queue
  set status = 'queued',
      last_error = left(p_reason, 500),
      claimed_by = null, claimed_at = null, lease_until = null,
      -- la run fermata resta nello storico: il lavoro in coda non è più quella, così le schermate lo mostrano in attesa
      run_id = null,
      -- non è un tentativo fallito: il lavoro non è nemmeno cominciato
      attempts = greatest(v_job.attempts - 1, 0),
      -- con il computer in pausa il lavoro resta pronto, così può farlo il computer di un altro
      run_at = case when coalesce(p_pause_device, true) then now()
        else least(greatest(p_until, now() + interval '1 minute'), now() + interval '8 days') end
  where id = p_job_id
  returning * into v_job;
  if coalesce(p_pause_device, true) then
    perform private.set_device_pause(p_device_id, p_until);
  end if;
  return v_job;
end;
$$;
revoke all on function public.postpone_job(uuid, uuid, text, timestamptz, boolean) from public, anon;
grant execute on function public.postpone_job(uuid, uuid, text, timestamptz, boolean) to authenticated, service_role;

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
  v_paused boolean;
begin
  if p_lease_seconds is null or p_lease_seconds < 1 or p_lease_seconds > 3600 then
    raise exception 'lease tra 1 e 3600 secondi' using errcode = '22023';
  end if;
  v_device := private.assert_device(p_device_id);
  v_paused := coalesce(v_device.paused_until > now(), false);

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
      -- in pausa: niente lavori di Claude. Il cambio di account e la finestra di Claude Code sì, non consumano il limite
      and (
        not v_paused or not 'claude' = any (j.required_capabilities)
        or j.kind in ('health_check', 'claude_code_session')
      )
      -- il computer preferito vale per i job programmati, ma non per quelli legati a una persona, e solo se è acceso
      -- E può prendere proprio quel job (persona idonea e capacità): altrimenti il job non resterebbe a nessuno
      and (
        j.source <> 'schedule' or j.target_user_id is not null or v_preferred is null
        or not exists (
          select 1 from public.devices pd
          where pd.id = v_preferred
            and pd.last_seen_at > now() - interval '120 seconds'
            and (pd.paused_until is null or pd.paused_until <= now() or not 'claude' = any (j.required_capabilities))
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

create or replace function private.job_eligible_device_online(p_job public.job_queue, p_with_caps boolean) returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.devices d
    where d.workspace_id = p_job.workspace_id
      and (
        d.last_seen_at > now() - interval '120 seconds'
        -- in pausa per il limite di Claude: chi spegne il computer nell'attesa non perde il lavoro
        or d.paused_until > now() - interval '15 minutes'
      )
      and (not p_with_caps or p_job.required_capabilities <@ d.capabilities)
      and (p_job.target_device_id is null or p_job.target_device_id = d.id)
      and (p_job.target_user_id is null or p_job.target_user_id = d.user_id)
      and (p_job.source <> 'manual' or p_job.created_by is null or p_job.created_by = d.user_id)
      and private.can_operate_as(p_job.workspace_id, p_job.client_id, d.user_id)
  );
$$;
