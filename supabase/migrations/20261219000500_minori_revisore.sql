-- =============================================================================
-- HQ Lab · Integrazione · Correzioni minori del revisore
-- * heartbeat_jobs: come heartbeat, ma restituisce gli id dei job rinnovati: con più job in parallelo
--   sullo stesso computer il worker capisce quale è stato annullato.
-- * lock_draft / unlock_draft: lock morbido atomico (niente lettura e poi scrittura separate).
-- * drive_files.deleted_at: l'indice dei materiali segna i file cancellati su Drive.
-- =============================================================================

create function public.heartbeat_jobs(p_device_id uuid, p_lease_seconds integer default 300)
returns setof uuid
language plpgsql security definer
set search_path = ''
as $$
begin
  if p_lease_seconds is null or p_lease_seconds < 1 or p_lease_seconds > 3600 then
    raise exception 'lease tra 1 e 3600 secondi' using errcode = '22023';
  end if;
  perform private.assert_device(p_device_id);
  update public.devices set last_seen_at = now() where id = p_device_id;
  return query
  update public.job_queue
  set lease_until = now() + make_interval(secs => p_lease_seconds)
  where claimed_by = p_device_id and status in ('claimed', 'running') and lease_until >= now()
  returning id;
end;
$$;

-- Lock morbido: una sola istruzione decide e scrive; se un'altra persona tiene il lock, nessuna riga.
create function public.lock_draft(p_draft_id uuid, p_seconds integer default 90)
returns setof public.drafts
language sql security invoker
set search_path = ''
as $$
  update public.drafts d
  set locked_by = auth.uid(),
      locked_until = now() + make_interval(secs => least(greatest(coalesce(p_seconds, 90), 1), 3600))
  where d.id = p_draft_id
    and auth.uid() is not null
    and (d.locked_by is null or d.locked_by = auth.uid() or d.locked_until is null or d.locked_until <= now())
  returning d.*;
$$;

create function public.unlock_draft(p_draft_id uuid)
returns setof public.drafts
language sql security invoker
set search_path = ''
as $$
  update public.drafts d
  set locked_by = null, locked_until = null
  where d.id = p_draft_id
    and auth.uid() is not null
    and (d.locked_by is null or d.locked_by = auth.uid() or d.locked_until is null or d.locked_until <= now())
  returning d.*;
$$;

alter table public.drive_files add column deleted_at timestamptz;
comment on column public.drive_files.deleted_at is
  'File non più presente su Drive all''ultima sincronizzazione (null = presente). Gli agenti non lo leggono.';

revoke all on function public.heartbeat_jobs(uuid, integer) from public, anon;
revoke all on function public.lock_draft(uuid, integer) from public, anon;
revoke all on function public.unlock_draft(uuid) from public, anon;
grant execute on function public.heartbeat_jobs(uuid, integer) to authenticated, service_role;
grant execute on function public.lock_draft(uuid, integer) to authenticated, service_role;
grant execute on function public.unlock_draft(uuid) to authenticated, service_role;
