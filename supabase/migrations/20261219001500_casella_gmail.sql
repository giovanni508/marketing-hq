-- =============================================================================
-- HQ Lab · Chiusura Fase 1 · Di chi è la casella Gmail (decisione 130)
--
-- Il triage di Nina (#57) è un job di workspace che richiede `gmail`: prima lo prendeva qualunque computer con Gmail
-- collegato, quindi leggeva la casella di chi capitava. Ora:
-- * workspace_settings.mailbox_owner_user_id: la persona proprietaria della casella (la sceglie il Capo, deve essere
--   un membro che opera, non Viewer);
-- * job_queue.target_user_id: un job così lo prende solo un computer di quella persona (claim_job);
-- * le run leggono Gmail solo sul computer della proprietaria (regola del runner, non del DB).
-- =============================================================================

alter table public.workspace_settings
  add column mailbox_owner_user_id uuid references auth.users (id) on delete set null;
comment on column public.workspace_settings.mailbox_owner_user_id is
  'Persona proprietaria della casella Gmail letta dagli agenti (triage di Nina): i job che richiedono gmail vanno solo ai suoi computer.';
create index workspace_settings_mailbox_owner_idx on public.workspace_settings (mailbox_owner_user_id);

alter table public.job_queue
  add column target_user_id uuid references auth.users (id) on delete set null;
comment on column public.job_queue.target_user_id is
  'Se valorizzato, solo un computer di questa persona prende il job (casella Gmail personale).';
create index job_queue_target_user_idx on public.job_queue (target_user_id);

-- La proprietaria della casella e la destinataria di un job sono membri del workspace che operano (non Viewer).
create function private.assert_operating_member(p_workspace_id uuid, p_user_id uuid, p_what text) returns void
language plpgsql stable security definer
set search_path = ''
as $$
begin
  if p_user_id is null then
    return;
  end if;
  if not exists (
    select 1 from public.members m
    where m.workspace_id = p_workspace_id and m.user_id = p_user_id and m.role <> 'viewer'
  ) then
    raise exception '%: deve essere un membro del workspace che opera (non Viewer)', p_what using errcode = '23514';
  end if;
end;
$$;

create function private.workspace_settings_mailbox_guard() returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if new.mailbox_owner_user_id is distinct from old.mailbox_owner_user_id then
    perform private.assert_operating_member(new.workspace_id, new.mailbox_owner_user_id, 'proprietaria della casella');
  end if;
  return new;
end;
$$;
create trigger workspace_settings_mailbox_guard before update on public.workspace_settings
  for each row execute function private.workspace_settings_mailbox_guard();

create function private.job_queue_target_user_guard() returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' or new.target_user_id is distinct from old.target_user_id then
    perform private.assert_operating_member(new.workspace_id, new.target_user_id, 'destinataria del job');
  end if;
  return new;
end;
$$;
create trigger job_queue_target_user_guard before insert or update on public.job_queue
  for each row execute function private.job_queue_target_user_guard();

-- claim_job: come in 20261218000300, più il vincolo sulla persona del computer.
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
revoke all on function private.assert_operating_member(uuid, uuid, text) from public, anon, authenticated;
