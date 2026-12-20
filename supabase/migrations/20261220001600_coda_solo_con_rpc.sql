-- =============================================================================
-- HQ Lab · I job che leggono risorse esterne si creano solo con una RPC (revisione di produzione, decisione 313)
--
-- Prima chi "opera" poteva inserire a mano in `job_queue` un `drive_sync` (o `history_import`) con `source = 'schedule'`
-- e `created_by` vuoto, e il job finiva a qualunque computer idoneo con un payload scelto da lui. Ora:
--   * la policy di INSERT vuole `created_by = auth.uid()` e ammette solo i tipi che il client crea davvero
--     (agent_run, automation, health_check, heartbeat, learning, publish); `drive_sync`, `history_import` e
--     `transcription` nascono solo dalle RPC (`enqueue_drive_sync`, `start_client_import`, la dettatura e Telegram);
--   * `enqueue_drive_sync(cliente)` costruisce il payload dal DB (cliente e radice Drive già agganciata), mai da chi chiama.
-- =============================================================================

drop policy "inserimento: chi opera sul cliente" on public.job_queue;
create policy "inserimento: chi opera sul cliente" on public.job_queue for insert to authenticated
  with check (
    private.can_operate(workspace_id, client_id)
    and status = 'queued' and claimed_by is null and attempts = 0
    and created_by = (select auth.uid())
    and kind in ('agent_run', 'automation', 'health_check', 'heartbeat', 'learning', 'publish')
  );

-- Sottocartelle del cliente (template) sulla radice Drive già agganciata: un solo job per cliente.
create function public.enqueue_drive_sync(p_client_id uuid) returns uuid
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_ws uuid;
  v_key text := 'drive_sync:ensure_structure:' || p_client_id::text;
  v_job uuid;
begin
  if v_uid is null then
    raise exception 'accedi per continuare' using errcode = '42501';
  end if;
  select c.workspace_id into v_ws from public.clients c where c.id = p_client_id;
  if v_ws is null or not private.can_operate(v_ws, p_client_id) then
    raise exception 'permesso negato' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.drive_folders d where d.client_id = p_client_id and d.is_root
  ) then
    raise exception 'il cliente non ha una cartella Drive collegata' using errcode = '55000';
  end if;
  insert into public.job_queue (workspace_id, client_id, kind, source, payload, required_capabilities, dedupe_key,
    max_attempts, created_by)
  values (v_ws, p_client_id, 'drive_sync', 'manual',
    jsonb_build_object('action', 'ensure_structure', 'clientId', p_client_id), array['google-drive'], v_key, 3, v_uid)
  on conflict (workspace_id, dedupe_key) do nothing
  returning id into v_job;
  if v_job is null then
    select j.id into v_job from public.job_queue j where j.workspace_id = v_ws and j.dedupe_key = v_key;
  end if;
  return v_job;
end;
$$;

revoke all on function public.enqueue_drive_sync(uuid) from public, anon;
grant execute on function public.enqueue_drive_sync(uuid) to authenticated;
