-- =============================================================================
-- HQ Lab · Storico del cliente: correzioni della revisione di produzione (decisioni 314-318)
--
--  1. Appartenenza e agenzia attiva: start/register/finish/report/cancel controllano anche che la persona sia ancora
--     membro di un'agenzia NON sospesa (e per lavorare, Capo o Manager assegnato: `can_manage`), non solo `created_by`.
--     Chiudere (failed/cancelled) vale anche se la persona non è più assegnata: altrimenti l'import resterebbe aperto.
--  2. Un job che muore (esauriti i tentativi, lease scaduto, annullato) non lascia l'import `running` per sempre:
--     un trigger sul job chiude l'import (e i file ancora `pending`, che altrimenti bloccherebbero i doppioni).
--     Annullare un import `running` il cui job non è più attivo lo chiude subito.
--  3. `purge_client_import` toglie anche la bozza di riepilogo (e dice quali file restano su Drive).
--  4. Bucket `hq-import`: si carica solo con l'import in `uploading` e fino al tetto di file; la lettura e la pulizia
--     restano a chi ha chiesto l'import (anche a import chiuso, per cancellare ciò che è rimasto); all'avvio si controlla
--     il totale dei byte caricati.
--  5. `client_imports.error` e i messaggi di chat dell'import non contengono nomi di file: il DB toglie i nomi dei
--     file dell'import e tutto ciò che somiglia a un nome di file.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Nomi di file fuori dai testi
-- -----------------------------------------------------------------------------
create function private.scrub_import_text(p_import_id uuid, p_text text) returns text
language plpgsql stable security definer
set search_path = ''
as $$
declare
  v text := p_text;
  n text;
begin
  if v is null then
    return null;
  end if;
  for n in
    select i.name from public.client_import_items i
    where i.import_id = p_import_id and length(i.name) >= 3
    order by length(i.name) desc
  loop
    v := replace(v, n, '«file»');
  end loop;
  v := regexp_replace(v, '[A-Za-z]:\\[^[:space:]]*', '«file»', 'g');
  v := regexp_replace(v, '(/Users|/home)/[^[:space:]]*', '«file»', 'g');
  v := regexp_replace(
    v,
    '[^[:space:]/\\"«»]+\.(pdf|docx?|xlsx?|xlsm|csv|txt|md|zip|rar|7z|png|jpe?g|gif|webp|heic|mp3|mp4|m4a|wav|ogg|opus|mov|eml|msg|json|html?|pptx?|rtf|odt|ods)([^[:alnum:]]|$)',
    '«file»\2',
    'gi'
  );
  return v;
end;
$$;
revoke all on function private.scrub_import_text(uuid, text) from public, anon;
grant execute on function private.scrub_import_text(uuid, text) to authenticated, service_role;

create function private.chat_import_scrub() returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if new.dedupe_key ~ '^client_import:[0-9a-f-]{36}:' then
    new.text := private.scrub_import_text(substring(new.dedupe_key from 15 for 36)::uuid, new.text);
  end if;
  return new;
end;
$$;
create trigger chat_import_scrub before insert on public.chat_messages
  for each row execute function private.chat_import_scrub();
revoke all on function private.chat_import_scrub() from public, anon;

-- Righe ancora aperte di un import che si chiude: senza questo restano `pending` e bloccano i doppioni.
create function private.close_pending_import_items(p_import_id uuid, p_status text, p_reason text) returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_n integer;
begin
  with c as (
    update public.client_import_items set status = p_status, reason = p_reason, finished_at = now()
    where import_id = p_import_id and status = 'pending' returning 1
  )
  select count(*) into v_n from c;
  if v_n > 0 then
    update public.client_imports
    set files_skipped = files_skipped + case when p_status = 'skipped' then v_n else 0 end,
        files_failed = files_failed + case when p_status = 'failed' then v_n else 0 end
    where id = p_import_id;
  end if;
end;
$$;
revoke all on function private.close_pending_import_items(uuid, text, text) from public, anon;

-- -----------------------------------------------------------------------------
-- Il job dell'import muore: l'import si chiude
-- -----------------------------------------------------------------------------
create function private.history_import_job_ended() returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  i public.client_imports;
begin
  -- (il tipo si confronta come testo: il valore `history_import` dell'enum nasce in una migrazione precedente e, in un
  -- bundle unico, un trigger che lo cita direttamente non si può creare nella stessa transazione)
  if new.kind::text <> 'history_import' then
    return new;
  end if;
  select * into i from public.client_imports c where c.job_id = new.id and c.status in ('queued', 'running') for update;
  if not found then
    return new;
  end if;
  update public.client_imports
  set status = case when cancel_requested_at is not null then 'cancelled' else 'failed' end,
      error = case when cancel_requested_at is null
        then 'Il lavoro si è fermato prima della fine (il computer non ha risposto o ha esaurito i tentativi): avvia un nuovo import.'
        else error end,
      phase = null, finished_at = now(), updated_at = now()
  where id = i.id;
  perform private.close_pending_import_items(i.id, case when i.cancel_requested_at is not null then 'skipped' else 'failed' end, 'interrupted');
  return new;
end;
$$;
create trigger history_import_job_ended after update of status on public.job_queue
  for each row
  when (new.status in ('failed', 'cancelled') and old.status is distinct from new.status)
  execute function private.history_import_job_ended();
revoke all on function private.history_import_job_ended() from public, anon;

-- -----------------------------------------------------------------------------
-- Bucket: conteggio e dimensione di ciò che è stato caricato (solo dove esiste Storage)
-- -----------------------------------------------------------------------------
create function private.import_upload_stats(p_workspace_id uuid, p_import_id uuid, out files integer, out bytes bigint)
language plpgsql stable security definer
set search_path = ''
as $$
begin
  files := 0;
  bytes := 0;
  if to_regclass('storage.objects') is null then
    return;
  end if;
  execute 'select count(*)::int, coalesce(sum(coalesce((o.metadata ->> ''size'')::bigint, 0)), 0)::bigint
           from storage.objects o where o.bucket_id = ''hq-import'' and o.name like $1'
    into files, bytes using p_workspace_id::text || '/' || p_import_id::text || '/%';
end;
$$;
revoke all on function private.import_upload_stats(uuid, uuid) from public, anon;
grant execute on function private.import_upload_stats(uuid, uuid) to authenticated, service_role;

-- Scrivere un file: solo chi ha chiesto l'import, ancora in caricamento, e senza superare il tetto di file.
create function private.client_import_upload_allowed(p_name text) returns boolean
language plpgsql stable security definer
set search_path = ''
as $$
declare
  i public.client_imports;
  v_files integer;
begin
  if p_name !~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[^/]{1,200}$' then
    return false;
  end if;
  select * into i from public.client_imports c
  where c.workspace_id::text = split_part(p_name, '/', 1) and c.id::text = split_part(p_name, '/', 2);
  if not found or i.created_by is distinct from (select auth.uid()) or i.status <> 'uploading'
     or not private.can_manage(i.workspace_id, i.client_id) then
    return false;
  end if;
  select s.files into v_files from private.import_upload_stats(i.workspace_id, i.id) s;
  return v_files < 2000;
end;
$$;

-- Leggere e cancellare: chi ha chiesto l'import, in ogni stato (anche chiuso: serve a ripulire), se è ancora nell'agenzia.
create or replace function private.client_import_object_allowed(p_name text) returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.client_imports i
    where p_name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[^/]{1,200}$'
      and i.workspace_id::text = split_part(p_name, '/', 1)
      and i.id::text = split_part(p_name, '/', 2)
      and i.created_by = (select auth.uid())
      and private.role_in(i.workspace_id) is not null
  );
$$;
revoke all on function private.client_import_upload_allowed(text) from public, anon;
grant execute on function private.client_import_upload_allowed(text) to authenticated, service_role;

do $$
begin
  if exists (
    select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'storage' and c.relname = 'objects'
  ) then
    execute $q$drop policy if exists "hq-import: carica chi ha chiesto l'import" on storage.objects$q$;
    execute $q$drop policy if exists "hq-import: cancella chi ha chiesto l'import" on storage.objects$q$;
    execute $q$create policy "hq-import: carica chi ha chiesto l'import" on storage.objects
      for insert to authenticated
      with check (bucket_id = 'hq-import' and private.client_import_upload_allowed(name))$q$;
    execute $q$create policy "hq-import: cancella chi ha chiesto l'import" on storage.objects
      for delete to authenticated
      using (bucket_id = 'hq-import' and private.client_import_object_allowed(name))$q$;
  end if;
end;
$$;

-- -----------------------------------------------------------------------------
-- RPC
-- -----------------------------------------------------------------------------
create or replace function public.start_client_import(p_import_id uuid)
returns public.client_imports
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_imp public.client_imports;
  v_caps text[] := array['claude'];
  v_job uuid;
  v_up record;
begin
  select * into v_imp from public.client_imports where id = p_import_id for update;
  if not found or v_imp.created_by is distinct from v_uid or not private.can_manage(v_imp.workspace_id, v_imp.client_id) then
    raise exception 'permesso negato: avvia l''import solo chi l''ha chiesto' using errcode = '42501';
  end if;
  if v_imp.status <> 'uploading' then
    return v_imp;
  end if;
  if exists (select 1 from jsonb_array_elements(v_imp.sources) s where s ->> 'kind' = 'upload') then
    select * into v_up from private.import_upload_stats(v_imp.workspace_id, v_imp.id);
    if v_up.files > 2000 or v_up.bytes > 314572800 then
      raise exception 'troppi file caricati per un solo import (massimo 2000 file e 300 MB): dividi in più import' using errcode = '54000';
    end if;
  end if;
  if exists (select 1 from jsonb_array_elements(v_imp.sources) s where s ->> 'kind' = 'drive') then
    v_caps := v_caps || array['google-drive'];
  end if;
  if exists (select 1 from jsonb_array_elements(v_imp.sources) s where s ->> 'kind' = 'dropbox') then
    v_caps := v_caps || array['dropbox'];
  end if;
  insert into public.job_queue (workspace_id, client_id, kind, payload, priority, required_capabilities, source,
    dedupe_key, target_user_id, created_by, max_attempts)
  values (v_imp.workspace_id, v_imp.client_id, 'history_import', jsonb_build_object('importId', v_imp.id), -1, v_caps,
    'manual', 'history_import:' || v_imp.id::text, v_uid, v_uid, 3)
  returning id into v_job;
  update public.client_imports set status = 'queued', job_id = v_job, updated_at = now()
  where id = p_import_id returning * into v_imp;
  return v_imp;
end;
$$;

create or replace function public.register_client_import_item(
  p_import_id uuid, p_source text, p_name text, p_sha256 text, p_bytes bigint, p_mime_type text default null,
  p_kind text default 'other'
) returns public.client_import_items
language plpgsql security definer
set search_path = ''
as $$
declare
  v_imp public.client_imports;
  v_item public.client_import_items;
begin
  select * into v_imp from public.client_imports where id = p_import_id for update;
  if not found or v_imp.created_by is distinct from auth.uid()
     or not private.can_manage(v_imp.workspace_id, v_imp.client_id) then
    raise exception 'permesso negato: registra i file solo il computer di chi ha chiesto l''import' using errcode = '42501';
  end if;
  if v_imp.status <> 'running' or v_imp.cancel_requested_at is not null then
    raise exception 'import non in corso (%)', v_imp.status using errcode = '55000';
  end if;
  if v_imp.files_total >= 2000 then
    raise exception 'troppi file in un solo import (massimo 2000)' using errcode = '54000';
  end if;
  insert into public.client_import_items (workspace_id, client_id, import_id, source, name, sha256, bytes, mime_type, kind)
  values (v_imp.workspace_id, v_imp.client_id, v_imp.id, p_source, left(btrim(p_name), 300), lower(p_sha256), p_bytes,
    p_mime_type, coalesce(p_kind, 'other'))
  on conflict (client_id, sha256) where status in ('pending', 'done') do nothing
  returning * into v_item;
  if v_item.id is null then
    update public.client_imports set files_total = files_total + 1, files_skipped = files_skipped + 1, updated_at = now()
    where id = v_imp.id;
    select * into v_item from public.client_import_items i
    where i.client_id = v_imp.client_id and i.sha256 = lower(p_sha256) and i.status in ('pending', 'done')
    limit 1;
    v_item.status := 'skipped';
    v_item.reason := 'duplicate';
    return v_item;
  end if;
  update public.client_imports set files_total = files_total + 1, bytes_total = bytes_total + p_bytes, updated_at = now()
  where id = v_imp.id;
  return v_item;
end;
$$;

create or replace function public.finish_client_import_item(
  p_item_id uuid, p_status text, p_chunks integer default 0, p_memory_written integer default 0, p_reason text default null
) returns public.client_import_items
language plpgsql security definer
set search_path = ''
as $$
declare
  v_item public.client_import_items;
  v_imp public.client_imports;
begin
  select * into v_item from public.client_import_items where id = p_item_id for update;
  if not found then
    raise exception 'file dell''import non trovato' using errcode = 'P0002';
  end if;
  select * into v_imp from public.client_imports where id = v_item.import_id for update;
  -- chiudere una riga aperta vale anche se la persona non è più assegnata (l'import si chiude comunque); basta l'agenzia attiva
  if v_imp.created_by is distinct from auth.uid() or private.role_in(v_imp.workspace_id) is null then
    raise exception 'permesso negato' using errcode = '42501';
  end if;
  if p_status not in ('done', 'skipped', 'failed') or v_item.status <> 'pending' then
    raise exception 'esito non ammesso (% → %)', v_item.status, p_status using errcode = '22023';
  end if;
  update public.client_import_items
  set status = p_status, chunks = greatest(coalesce(p_chunks, 0), 0), memory_written = greatest(coalesce(p_memory_written, 0), 0),
      reason = left(private.scrub_import_text(v_imp.id, p_reason), 300), finished_at = now()
  where id = p_item_id returning * into v_item;
  update public.client_imports
  set files_done = files_done + (p_status = 'done')::int,
      files_skipped = files_skipped + (p_status = 'skipped')::int,
      files_failed = files_failed + (p_status = 'failed')::int,
      chunks_done = chunks_done + v_item.chunks,
      memory_written = memory_written + v_item.memory_written,
      updated_at = now()
  where id = v_imp.id;
  return v_item;
end;
$$;

create or replace function public.report_client_import(
  p_import_id uuid, p_status text, p_phase text default null, p_chunks_total integer default null, p_error text default null
) returns public.client_imports
language plpgsql security definer
set search_path = ''
as $$
declare
  v_imp public.client_imports;
begin
  select * into v_imp from public.client_imports where id = p_import_id for update;
  if not found or v_imp.created_by is distinct from auth.uid() then
    raise exception 'permesso negato: aggiorna l''import solo il computer di chi l''ha chiesto' using errcode = '42501';
  end if;
  -- lavorare: Capo o Manager assegnato di un'agenzia attiva; chiudere (failed/cancelled): basta essere ancora nell'agenzia
  if p_status in ('failed', 'cancelled') then
    if private.role_in(v_imp.workspace_id) is null then
      raise exception 'permesso negato: la persona non è più in questa agenzia' using errcode = '42501';
    end if;
  elsif not private.can_manage(v_imp.workspace_id, v_imp.client_id) then
    raise exception 'permesso negato: la persona non gestisce più questo cliente' using errcode = '42501';
  end if;
  if not (
    (v_imp.status = 'queued' and p_status in ('running', 'failed', 'cancelled'))
    or (v_imp.status = 'running' and p_status in ('running', 'done', 'failed', 'cancelled'))
  ) then
    raise exception 'passaggio non ammesso (% → %)', v_imp.status, p_status using errcode = '22023';
  end if;
  if v_imp.cancel_requested_at is not null and p_status in ('running', 'done') then
    raise exception 'import annullato: chiudi come cancelled' using errcode = '55000';
  end if;
  update public.client_imports
  set status = p_status,
      phase = case when p_status = 'running' then coalesce(p_phase, phase) else null end,
      chunks_total = case when p_chunks_total is null then chunks_total else greatest(p_chunks_total, 0) end,
      error = case when p_status = 'failed'
        then left(coalesce(private.scrub_import_text(v_imp.id, p_error), 'errore non specificato'), 500) else error end,
      started_at = coalesce(started_at, case when p_status = 'running' then now() end),
      finished_at = case when p_status in ('done', 'failed', 'cancelled') then now() else finished_at end,
      updated_at = now()
  where id = p_import_id returning * into v_imp;
  return v_imp;
end;
$$;

create or replace function public.cancel_client_import(p_import_id uuid)
returns public.client_imports
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_imp public.client_imports;
  v_job public.job_queue;
  v_dead boolean := false;
begin
  select * into v_imp from public.client_imports where id = p_import_id for update;
  if not found or private.role_in(v_imp.workspace_id) is null
     or not (v_imp.created_by = v_uid or private.can_manage(v_imp.workspace_id, v_imp.client_id)) then
    raise exception 'permesso negato: annulla l''import chi l''ha chiesto, il Capo o il Manager del cliente' using errcode = '42501';
  end if;
  if v_imp.status = 'running' and v_imp.cancel_requested_at is null then
    -- il computer non c'è più (job finito, di nuovo in coda o con il lease scaduto): non c'è nessuno a cui chiedere
    select * into v_job from public.job_queue j where j.id = v_imp.job_id;
    v_dead := not found or v_job.status in ('queued', 'succeeded', 'failed', 'cancelled')
      or (v_job.lease_until is not null and v_job.lease_until < now());
  end if;
  if v_imp.status in ('uploading', 'queued') or v_dead then
    -- prima l'import (così il trigger del job non lo segna "fallito"), poi il job
    update public.client_imports
    set status = 'cancelled', cancel_requested_at = now(), cancel_requested_by = v_uid, phase = null,
        finished_at = now(), updated_at = now()
    where id = p_import_id returning * into v_imp;
    perform private.close_pending_import_items(p_import_id, 'skipped', 'cancelled');
    update public.job_queue set status = 'cancelled', completed_at = now(), lease_until = null
    where id = v_imp.job_id and status in ('queued', 'claimed', 'running');
    select * into v_imp from public.client_imports where id = p_import_id;
  elsif v_imp.status = 'running' and v_imp.cancel_requested_at is null then
    update public.client_imports set cancel_requested_at = now(), cancel_requested_by = v_uid, updated_at = now()
    where id = p_import_id returning * into v_imp;
  end if;
  return v_imp;
end;
$$;

create or replace function public.purge_client_import(p_import_id uuid)
returns public.client_imports
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_imp public.client_imports;
  v_links jsonb;
  v_summary text;
begin
  select * into v_imp from public.client_imports where id = p_import_id for update;
  if not found or not private.can_manage(v_imp.workspace_id, v_imp.client_id) then
    raise exception 'permesso negato: cancella lo storico solo il Capo o il Manager del cliente' using errcode = '42501';
  end if;
  if v_imp.status not in ('done', 'failed', 'cancelled') then
    raise exception 'prima annulla l''import o aspetta che finisca' using errcode = '55000';
  end if;
  delete from public.memory_entries m
  where m.workspace_id = v_imp.workspace_id and ('storico:' || v_imp.id::text) = any (m.tags);
  delete from public.client_import_items where import_id = v_imp.id;
  -- la bozza di riepilogo (in Approvazioni): contiene i titoli di ciò che l'import ha imparato. I file che l'import ha
  -- scritto su Drive li può togliere solo chi ha Drive: si annotano qui, nel registro, perché si possano cancellare.
  select coalesce(jsonb_agg(l), '[]'::jsonb) into v_links
  from public.drafts d cross join lateral jsonb_array_elements(d.drive_links) l
  where d.workspace_id = v_imp.workspace_id and d.payload ->> 'kind' = 'storico_importato'
    and d.payload ->> 'importId' = v_imp.id::text;
  delete from public.drafts d
  where d.workspace_id = v_imp.workspace_id and d.payload ->> 'kind' = 'storico_importato'
    and d.payload ->> 'importId' = v_imp.id::text;
  update public.client_imports
  set status = 'purged', purged_at = now(), purged_by = v_uid, memory_written = 0, updated_at = now()
  where id = p_import_id returning * into v_imp;
  v_summary := 'Storico importato cancellato: «' || v_imp.title || '»';
  if jsonb_array_length(v_links) > 0 then
    v_summary := v_summary || '. Su Drive restano il riepilogo e i file spostati (cartella 01_Materiali cliente/Storico): eliminali da Drive se non servono';
  end if;
  insert into public.activity_feed (workspace_id, client_id, actor_type, actor_user_id, type, summary, subject_type, subject_id, payload)
  values (v_imp.workspace_id, v_imp.client_id, 'person', v_uid, 'client_import.purged', v_summary, 'client_import',
    v_imp.id::text, jsonb_build_object('driveToDelete', v_links));
  return v_imp;
end;
$$;
