-- =============================================================================
-- HQ Lab · Import dello storico del cliente (docs/IMPORT-E-CONNETTORI.md §2, decisioni 232-240)
--
-- Un import = una richiesta di Capo o Manager assegnato ("Importa lo storico di <cliente>") con le sue sorgenti
-- (file caricati dall'app nel bucket privato `hq-import`, una cartella Drive del cliente, la cartella Dropbox del
-- cliente). Lo elabora UN solo computer: quello di chi l'ha chiesto (job `history_import` con `target_user_id`), con
-- Claude Code della persona. Nel DB vanno solo metadati e contatori: mai il testo dei file né delle chat.
--   * `client_imports`: stato, avanzamento e contatori; lo leggono tutti i membri (nessun dato personale: titolo
--     scelto da chi importa, contatori).
--   * `client_import_items`: un file per riga con nome, sorgente, impronta SHA-256 (doppioni) ed esito. I nomi dei
--     file possono contenere nomi di persone: li leggono solo Capo e Manager assegnato (can_manage).
-- Scritture solo da RPC: creare/avviare/annullare/cancellare (persone), registrare file e avanzamento (il computer di
-- chi ha chiesto, con la sua sessione). La memoria scritta dall'import ha il tag `storico:<id>`: la cancellazione la
-- toglie tutta.
-- =============================================================================

create table public.client_imports (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  client_id uuid not null,
  title text not null check (length(btrim(title)) between 1 and 120 and title !~ '[[:cntrl:]]'),
  sources jsonb not null check (jsonb_typeof(sources) = 'array' and jsonb_array_length(sources) between 1 and 5),
  status text not null default 'uploading'
    check (status in ('uploading', 'queued', 'running', 'done', 'failed', 'cancelled', 'purged')),
  job_id uuid references public.job_queue (id) on delete set null,
  created_by uuid not null references auth.users (id) on delete cascade,
  files_total integer not null default 0 check (files_total >= 0),
  files_done integer not null default 0 check (files_done >= 0),
  files_skipped integer not null default 0 check (files_skipped >= 0),
  files_failed integer not null default 0 check (files_failed >= 0),
  bytes_total bigint not null default 0 check (bytes_total >= 0),
  chunks_total integer not null default 0 check (chunks_total >= 0),
  chunks_done integer not null default 0 check (chunks_done >= 0),
  memory_written integer not null default 0 check (memory_written >= 0),
  phase text check (phase is null or phase in ('collecting', 'reading', 'summarizing')),
  error text check (error is null or length(error) <= 500),
  cancel_requested_at timestamptz,
  cancel_requested_by uuid references auth.users (id) on delete set null,
  purged_at timestamptz,
  purged_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz,
  unique (workspace_id, id),
  foreign key (workspace_id, client_id) references public.clients (workspace_id, id) on delete cascade
);
create index client_imports_client_idx on public.client_imports (workspace_id, client_id, created_at desc);
comment on table public.client_imports is
  'Import dello storico del cliente: stato e contatori (mai il contenuto). Scritture solo da RPC.';

create table public.client_import_items (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  client_id uuid not null,
  import_id uuid not null,
  source text not null check (source in ('upload', 'drive', 'dropbox')),
  name text not null check (length(name) between 1 and 300 and name !~ '[[:cntrl:]]'),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  bytes bigint not null check (bytes >= 0 and bytes <= 52428800),
  mime_type text check (mime_type is null or length(mime_type) <= 120),
  kind text not null default 'other'
    check (kind in ('whatsapp', 'telegram', 'email', 'document', 'spreadsheet', 'image', 'audio', 'video', 'archive', 'other')),
  status text not null default 'pending' check (status in ('pending', 'done', 'skipped', 'failed')),
  reason text check (reason is null or length(reason) <= 300),
  chunks integer not null default 0 check (chunks >= 0),
  memory_written integer not null default 0 check (memory_written >= 0),
  created_at timestamptz not null default now(),
  finished_at timestamptz,
  foreign key (workspace_id, import_id) references public.client_imports (workspace_id, id) on delete cascade,
  foreign key (workspace_id, client_id) references public.clients (workspace_id, id) on delete cascade
);
-- doppioni: lo stesso contenuto entra una volta sola per cliente (anche tra import diversi); un file fallito o
-- saltato non blocca un nuovo tentativo
create unique index client_import_items_dedupe_idx on public.client_import_items (client_id, sha256)
  where status in ('pending', 'done');
create index client_import_items_import_idx on public.client_import_items (import_id, created_at);

alter table public.client_imports enable row level security;
alter table public.client_import_items enable row level security;
create policy "lettura: membri del workspace" on public.client_imports for select to authenticated
  using (workspace_id in (select private.my_workspace_ids()));
create policy "lettura: capo o manager assegnato" on public.client_import_items for select to authenticated
  using (private.can_manage(workspace_id, client_id));
revoke all on public.client_imports, public.client_import_items from anon;
grant select on public.client_imports, public.client_import_items to authenticated;
revoke insert, update, delete on public.client_imports, public.client_import_items from authenticated;
grant all on public.client_imports, public.client_import_items to service_role;

-- Sorgenti ammesse: [{kind: 'upload'} | {kind: 'drive', folderId} | {kind: 'dropbox', path}], al massimo 5.
-- Drive e Dropbox solo dentro le cartelle agganciate al cliente (radice Drive del cliente o sue sottocartelle già
-- indicizzate; cartella Dropbox del cliente o sue sottocartelle).
create function private.client_import_sources_valid(p_workspace_id uuid, p_client_id uuid, p_sources jsonb)
returns boolean
language plpgsql stable security definer
set search_path = ''
as $$
declare
  s jsonb;
  v_root text;
begin
  if p_sources is null or jsonb_typeof(p_sources) <> 'array' or jsonb_array_length(p_sources) not between 1 and 5 then
    return false;
  end if;
  for s in select * from jsonb_array_elements(p_sources) loop
    if jsonb_typeof(s) <> 'object' then
      return false;
    end if;
    case s ->> 'kind'
      when 'upload' then
        null;
      when 'drive' then
        if coalesce(s ->> 'folderId', '') !~ '^[A-Za-z0-9_-]{10,200}$' or not exists (
          select 1 from public.drive_folders d
          where d.workspace_id = p_workspace_id and d.client_id = p_client_id and d.drive_folder_id = s ->> 'folderId'
        ) then
          return false;
        end if;
      when 'dropbox' then
        if not private.client_account_valid('dropbox', 'folder', s ->> 'path') then
          return false;
        end if;
        select a.external_id into v_root from public.client_accounts a
        where a.workspace_id = p_workspace_id and a.client_id = p_client_id
          and a.service = 'dropbox' and a.kind = 'folder'
          and (s ->> 'path' = a.external_id or left(s ->> 'path', length(a.external_id) + 1) = a.external_id || '/')
        limit 1;
        if v_root is null then
          return false;
        end if;
      else
        return false;
    end case;
  end loop;
  return true;
end;
$$;

-- Crea l'import. Con sole sorgenti Drive/Dropbox parte subito (job in coda); con `upload` resta `uploading` finché
-- chi lo ha chiesto non chiama start_client_import dopo aver caricato i file nel bucket.
create function public.create_client_import(p_client_id uuid, p_title text, p_sources jsonb)
returns public.client_imports
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_ws uuid;
  v_imp public.client_imports;
begin
  if v_uid is null then
    raise exception 'accedi per importare lo storico' using errcode = '42501';
  end if;
  select c.workspace_id into v_ws from public.clients c where c.id = p_client_id;
  if v_ws is null or not private.can_manage(v_ws, p_client_id) then
    raise exception 'permesso negato: importa lo storico solo il Capo o il Manager del cliente' using errcode = '42501';
  end if;
  if not private.client_import_sources_valid(v_ws, p_client_id, p_sources) then
    raise exception 'sorgenti non valide: file caricati, cartella Drive o Dropbox del cliente (al massimo 5)' using errcode = '22023';
  end if;
  if (select count(*) from public.client_imports i
      where i.client_id = p_client_id and i.status in ('uploading', 'queued', 'running')) >= 1 then
    raise exception 'c''è già un import in corso per questo cliente: aspetta che finisca o annullalo' using errcode = '55000';
  end if;
  insert into public.client_imports (workspace_id, client_id, title, sources, created_by)
  values (v_ws, p_client_id, btrim(p_title), p_sources, v_uid)
  returning * into v_imp;
  if not exists (select 1 from jsonb_array_elements(p_sources) s where s ->> 'kind' = 'upload') then
    v_imp := public.start_client_import(v_imp.id);
  end if;
  return v_imp;
end;
$$;

-- Avvia: un job per il computer di chi ha chiesto (Claude Code + Drive/Dropbox se servono).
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
begin
  select * into v_imp from public.client_imports where id = p_import_id for update;
  if not found or v_imp.created_by is distinct from v_uid or not private.can_manage(v_imp.workspace_id, v_imp.client_id) then
    raise exception 'permesso negato: avvia l''import solo chi l''ha chiesto' using errcode = '42501';
  end if;
  if v_imp.status <> 'uploading' then
    return v_imp;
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

-- Il computer di chi ha chiesto registra un file prima di leggerlo: doppione (stessa impronta per il cliente) =
-- saltato senza leggerlo. Restituisce la riga (status `skipped` con reason `duplicate` se già importato).
create function public.register_client_import_item(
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
  if not found or v_imp.created_by is distinct from auth.uid() then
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
    -- riga "virtuale" per chi chiama: il doppione non si registra di nuovo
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

create function public.finish_client_import_item(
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
  if v_imp.created_by is distinct from auth.uid() then
    raise exception 'permesso negato' using errcode = '42501';
  end if;
  if p_status not in ('done', 'skipped', 'failed') or v_item.status <> 'pending' then
    raise exception 'esito non ammesso (% → %)', v_item.status, p_status using errcode = '22023';
  end if;
  update public.client_import_items
  set status = p_status, chunks = greatest(coalesce(p_chunks, 0), 0), memory_written = greatest(coalesce(p_memory_written, 0), 0),
      reason = left(p_reason, 300), finished_at = now()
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

-- Avanzamento e chiusura, solo dal computer di chi ha chiesto: queued → running → done | failed | cancelled.
create function public.report_client_import(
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
  if not (
    (v_imp.status = 'queued' and p_status in ('running', 'failed', 'cancelled'))
    or (v_imp.status = 'running' and p_status in ('running', 'done', 'failed', 'cancelled'))
  ) then
    raise exception 'passaggio non ammesso (% → %)', v_imp.status, p_status using errcode = '22023';
  end if;
  -- annullato da una persona: il computer può solo chiudere come annullato (o fallito)
  if v_imp.cancel_requested_at is not null and p_status in ('running', 'done') then
    raise exception 'import annullato: chiudi come cancelled' using errcode = '55000';
  end if;
  update public.client_imports
  set status = p_status,
      phase = case when p_status = 'running' then coalesce(p_phase, phase) else null end,
      chunks_total = coalesce(greatest(p_chunks_total, 0), chunks_total),
      error = case when p_status = 'failed' then left(coalesce(p_error, 'errore non specificato'), 500) else error end,
      started_at = coalesce(started_at, case when p_status = 'running' then now() end),
      finished_at = case when p_status in ('done', 'failed', 'cancelled') then now() else finished_at end,
      updated_at = now()
  where id = p_import_id returning * into v_imp;
  return v_imp;
end;
$$;

-- Annulla: chi l'ha chiesto, il Capo o il Manager assegnato. In coda o in caricamento = annullato subito (e il job
-- annullato); in corso = richiesta di annullamento che il computer legge tra un file e l'altro.
create function public.cancel_client_import(p_import_id uuid)
returns public.client_imports
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_imp public.client_imports;
begin
  select * into v_imp from public.client_imports where id = p_import_id for update;
  if not found or not (v_imp.created_by = v_uid or private.can_manage(v_imp.workspace_id, v_imp.client_id)) then
    raise exception 'permesso negato: annulla l''import chi l''ha chiesto, il Capo o il Manager del cliente' using errcode = '42501';
  end if;
  if v_imp.status in ('uploading', 'queued') then
    update public.job_queue set status = 'cancelled', completed_at = now(), lease_until = null
    where id = v_imp.job_id and status in ('queued', 'claimed', 'running');
    update public.client_imports
    set status = 'cancelled', cancel_requested_at = now(), cancel_requested_by = v_uid, finished_at = now(), updated_at = now()
    where id = p_import_id returning * into v_imp;
  elsif v_imp.status = 'running' and v_imp.cancel_requested_at is null then
    update public.client_imports set cancel_requested_at = now(), cancel_requested_by = v_uid, updated_at = now()
    where id = p_import_id returning * into v_imp;
  end if;
  return v_imp;
end;
$$;

-- Cancella ciò che l'import ha lasciato in HQ: memoria con il tag `storico:<id>` (anche archiviata), righe dei file
-- (nomi e impronte: lo stesso file si potrà reimportare). Solo import chiusi. I file su Drive/Dropbox restano dove
-- sono (li gestisce chi ha accesso a quelle cartelle); quelli caricati nel bucket li cancella l'app o il computer.
create function public.purge_client_import(p_import_id uuid)
returns public.client_imports
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_imp public.client_imports;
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
  update public.client_imports
  set status = 'purged', purged_at = now(), purged_by = v_uid, memory_written = 0, updated_at = now()
  where id = p_import_id returning * into v_imp;
  insert into public.activity_feed (workspace_id, client_id, actor_type, actor_user_id, type, summary, subject_type, subject_id, payload)
  values (v_imp.workspace_id, v_imp.client_id, 'person', v_uid, 'client_import.purged',
    'Storico importato cancellato: «' || v_imp.title || '»', 'client_import', v_imp.id::text, '{}'::jsonb);
  return v_imp;
end;
$$;

-- Bucket privato per i file caricati dall'app (solo su Supabase: in PGlite lo schema storage non c'è).
-- Percorso: <workspace>/<import>/<nome>. Scrive e legge solo chi ha chiesto l'import, finché è da elaborare.
create function private.client_import_object_allowed(p_name text) returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.client_imports i
    where p_name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[^/]{1,200}$'
      and i.workspace_id::text = split_part(p_name, '/', 1)
      and i.id::text = split_part(p_name, '/', 2)
      and i.created_by = (select auth.uid())
      and i.status in ('uploading', 'queued', 'running')
  );
$$;

do $$
begin
  if exists (
    select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'storage' and c.relname = 'objects'
  ) then
    execute $q$insert into storage.buckets (id, name, public, file_size_limit) values ('hq-import', 'hq-import', false, 52428800)
      on conflict (id) do nothing$q$;
    execute $q$create policy "hq-import: carica chi ha chiesto l'import" on storage.objects
      for insert to authenticated
      with check (bucket_id = 'hq-import' and private.client_import_object_allowed(name))$q$;
    execute $q$create policy "hq-import: legge chi ha chiesto l'import" on storage.objects
      for select to authenticated
      using (bucket_id = 'hq-import' and private.client_import_object_allowed(name))$q$;
    execute $q$create policy "hq-import: cancella chi ha chiesto l'import" on storage.objects
      for delete to authenticated
      using (bucket_id = 'hq-import' and split_part(name, '/', 2) in (
        select i.id::text from public.client_imports i where i.created_by = (select auth.uid())
      ))$q$;
  end if;
end;
$$;

alter publication supabase_realtime add table public.client_imports, public.client_import_items;

revoke all on function public.create_client_import(uuid, text, jsonb) from public, anon;
revoke all on function public.start_client_import(uuid) from public, anon;
revoke all on function public.register_client_import_item(uuid, text, text, text, bigint, text, text) from public, anon;
revoke all on function public.finish_client_import_item(uuid, text, integer, integer, text) from public, anon;
revoke all on function public.report_client_import(uuid, text, text, integer, text) from public, anon;
revoke all on function public.cancel_client_import(uuid) from public, anon;
revoke all on function public.purge_client_import(uuid) from public, anon;
grant execute on function public.create_client_import(uuid, text, jsonb) to authenticated;
grant execute on function public.start_client_import(uuid) to authenticated;
grant execute on function public.register_client_import_item(uuid, text, text, text, bigint, text, text) to authenticated;
grant execute on function public.finish_client_import_item(uuid, text, integer, integer, text) to authenticated;
grant execute on function public.report_client_import(uuid, text, text, integer, text) to authenticated;
grant execute on function public.cancel_client_import(uuid) to authenticated;
grant execute on function public.purge_client_import(uuid) to authenticated;
revoke all on function private.client_import_sources_valid(uuid, uuid, jsonb) from public, anon;
revoke all on function private.client_import_object_allowed(text) from public, anon;
grant execute on function private.client_import_sources_valid(uuid, uuid, jsonb) to authenticated, service_role;
grant execute on function private.client_import_object_allowed(text) to authenticated, service_role;
