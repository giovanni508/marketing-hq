-- =============================================================================
-- HQ Lab · Dettatura degli ordini dall'app (decisioni 177-179)
--
-- Il microfono della casella degli ordini registra un vocale (max 120 s), che segue lo STESSO percorso dei vocali di
-- Telegram: job `transcription` per un computer con la capacità `transcriber` (whisper.cpp in locale). Il testo non
-- diventa un ordine né una proposta: torna a chi ha parlato, che lo rilegge nella casella e decide se inviarlo.
--
-- * `voice_dictations`: una riga per dettatura, leggibile solo dalla persona che l'ha fatta; si scrive solo con le RPC.
--   La riga sparisce quando la persona legge l'esito (`take_dictation`); un'esito mai ritirato scade dopo 10 minuti.
-- * `start_dictation` (SOLO ruolo di servizio, con la persona indicata dal server): id e percorso li genera il server, il
--   percorso ha un prefisso suo (`dictation/<workspace>/<id>.<ext>`, mai quello dei vocali di Telegram); ricontrolla
--   ruolo (non Viewer), durata, tipo e percorso. Il job è della persona (`target_user_id`): lo trascrive solo un suo
--   computer, quindi la regola sui clienti non si aggira. Tetto orario sui job, non sulle righe.
-- * `dictation_stale` / `dictation_purge` (servizio): pulizia periodica; il server cancella prima l'audio, poi la riga.
-- * `submit_dictation_transcript` (computer che tiene il job): stesso controllo dei caratteri nascosti degli ordini di
--   Telegram (`private.telegram_text_is_clean`); chiude il job.
-- * L'audio sta nello Storage privato solo il tempo della trascrizione: lo cancella il server fidato quando la persona
--   ritira l'esito, annulla o scade.
-- =============================================================================

create table public.voice_dictations (
  id uuid primary key,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  status text not null check (status in ('transcribing', 'done', 'failed')),
  text text check (text is null or char_length(text) between 1 and 4000),
  error text check (error is null or char_length(error) <= 300),
  job_id uuid references public.job_queue (id) on delete set null,
  storage_path text not null check (char_length(storage_path) <= 300),
  mime_type text not null check (char_length(mime_type) <= 64),
  duration_seconds integer not null check (duration_seconds between 1 and 120),
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default now()
);
create index voice_dictations_user_idx on public.voice_dictations (user_id, created_at desc);
create index voice_dictations_ws_idx on public.voice_dictations (workspace_id);
create index voice_dictations_job_idx on public.voice_dictations (job_id);
comment on table public.voice_dictations is
  'Dettature dall''app in corso o appena finite. Il testo è un dato finché la persona non lo invia; la riga sparisce alla lettura.';

alter table public.voice_dictations enable row level security;
revoke all on public.voice_dictations from anon, authenticated;
grant all on public.voice_dictations to service_role;
grant select on public.voice_dictations to authenticated;
create policy "lettura: solo chi ha dettato" on public.voice_dictations for select to authenticated
  using (user_id = (select auth.uid()));

create function public.start_dictation(
  p_user_id uuid, p_workspace_id uuid, p_dictation_id uuid, p_storage_path text, p_mime_type text,
  p_duration_seconds integer
) returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_role public.member_role := private.role_of(p_workspace_id, p_user_id);
  v_mime text := lower(btrim(split_part(coalesce(p_mime_type, ''), ';', 1)));
  v_job uuid;
begin
  if v_role is null or v_role = 'viewer' then
    raise exception 'il ruolo Viewer non può dare ordini' using errcode = '42501';
  end if;
  if p_dictation_id is null or p_duration_seconds is null or p_duration_seconds not between 1 and 120 then
    raise exception 'durata non valida: da 1 a 120 secondi' using errcode = '22023';
  end if;
  -- solo ciò che produce MediaRecorder: il convertitore riceve il formato d'ingresso esplicito
  if v_mime not in ('audio/webm', 'audio/mp4', 'audio/ogg') then
    raise exception 'formato audio non ammesso' using errcode = '22023';
  end if;
  if p_storage_path is null
     or p_storage_path !~ ('^dictation/' || p_workspace_id::text || '/' || p_dictation_id::text || '\.(webm|m4a|oga)$') then
    raise exception 'percorso dell''audio non valido: atteso dictation/<workspace>/<dettatura>.<estensione>' using errcode = '22023';
  end if;
  -- il tetto conta i job (restano anche se la dettatura viene annullata o ritirata)
  if (select count(*) from public.job_queue
      where kind = 'transcription'::public.job_kind and created_by = p_user_id and payload ? 'dictationId'
        and created_at > now() - interval '1 hour') >= 60 then
    return jsonb_build_object('status', 'rate_limited', 'jobId', null);
  end if;
  -- un computer DELLA PERSONA con il trascrittore acceso: il job non esce dai suoi computer
  if not exists (
    select 1 from public.devices d
    where d.workspace_id = p_workspace_id and d.user_id = p_user_id and 'transcriber' = any (d.capabilities)
      and d.last_seen_at > now() - interval '120 seconds'
  ) then
    return jsonb_build_object('status', 'no_transcriber', 'jobId', null);
  end if;
  insert into public.job_queue (
    workspace_id, client_id, kind, payload, priority, required_capabilities, source, dedupe_key, max_attempts,
    created_by, target_user_id
  )
  values (
    p_workspace_id, null, 'transcription'::public.job_kind,
    jsonb_build_object('dictationId', p_dictation_id, 'storagePath', p_storage_path,
      'mimeType', v_mime, 'durationSeconds', p_duration_seconds, 'language', 'it'),
    30, array['transcriber'], 'system', 'dictation:' || p_dictation_id::text, 2, p_user_id, p_user_id
  )
  returning id into v_job;
  insert into public.voice_dictations (id, workspace_id, user_id, status, job_id, storage_path, mime_type, duration_seconds)
  values (p_dictation_id, p_workspace_id, p_user_id, 'transcribing', v_job, p_storage_path, v_mime, p_duration_seconds);
  return jsonb_build_object('status', 'ok', 'jobId', v_job);
end;
$$;

-- Pulizia periodica (server fidato): righe vecchie di oltre 10 minuti (mai ritirate, o il browser si è chiuso). Prima si
-- restituiscono i percorsi (e si annullano i job ancora aperti), il server cancella gli audio, SOLO POI si tolgono le righe.
create function public.dictation_stale() returns jsonb
language plpgsql security definer
set search_path = ''
as $$
begin
  update public.job_queue set status = 'cancelled'::public.job_status, last_error = 'dettatura scaduta',
    completed_at = now(), lease_until = null
  where status in ('queued', 'claimed', 'running')
    and id in (select job_id from public.voice_dictations where created_at < now() - interval '10 minutes');
  return coalesce((select jsonb_agg(jsonb_build_object('id', id, 'storagePath', storage_path))
    from public.voice_dictations where created_at < now() - interval '10 minutes'), '[]'::jsonb);
end;
$$;

create function public.dictation_purge(p_ids uuid[]) returns integer
language plpgsql security definer
set search_path = ''
as $$
declare
  v_n integer;
begin
  delete from public.voice_dictations
  where id = any (coalesce(p_ids, '{}')) and created_at < now() - interval '10 minutes';
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

-- Il computer che ha preso il job consegna il testo (o l'errore). Il testo non diventa mai un ordine: resta nella riga
-- finché la persona lo ritira. Chiude il job.
create function public.submit_dictation_transcript(p_job_id uuid, p_device_id uuid, p_result jsonb)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_job public.job_queue;
  v_ok boolean := coalesce((p_result ->> 'ok')::boolean, false);
  v_text text := btrim(normalize(replace(replace(coalesce(p_result ->> 'text', ''), E'\r\n', E'\n'), E'\r', E'\n'), NFC));
  v_error text := left(coalesce(p_result ->> 'error', 'trascrizione non riuscita'), 300);
  v_fail text;
begin
  v_job := private.owned_job(p_job_id, p_device_id);
  if v_job.kind::text <> 'transcription' or not (v_job.payload ? 'dictationId') then
    raise exception 'il job non è una dettatura' using errcode = '22023';
  end if;
  v_fail := case
    when not v_ok then v_error
    when char_length(v_text) = 0 then 'Non ho sentito nulla: riprova o scrivi l''ordine.'
    when char_length(v_text) > 4000 then 'Il testo è troppo lungo: registra più corto.'
    when not private.telegram_text_is_clean(v_text) then 'Il testo contiene caratteri nascosti o di controllo: riscrivilo a mano.'
    else null end;
  update public.voice_dictations
  set status = case when v_fail is null then 'done' else 'failed' end,
      text = case when v_fail is null then v_text else null end,
      error = v_fail, updated_at = now()
  where job_id = v_job.id and status = 'transcribing';
  if not found then
    raise exception 'nessuna dettatura attende questa trascrizione' using errcode = '55000';
  end if;
  update public.job_queue
  set status = case when v_fail is null then 'succeeded'::public.job_status else 'failed'::public.job_status end,
      result = jsonb_build_object('ok', v_fail is null),
      last_error = v_fail,
      completed_at = now(), lease_until = null
  where id = v_job.id;
end;
$$;

create function private.dictation_state(d public.voice_dictations) returns jsonb
language sql immutable
set search_path = ''
as $$
  select jsonb_build_object('id', d.id, 'status', d.status, 'text', d.text, 'error', d.error,
    'storagePath', d.storage_path);
$$;

-- La persona legge l'esito: se è finito (o scaduto: nessun computer l'ha presa in 3 minuti) la riga si toglie, così
-- il testo si legge una volta sola. Un esito ancora in corso si lascia.
create function public.take_dictation(p_dictation_id uuid) returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  d public.voice_dictations;
begin
  if v_user is null then
    raise exception 'serve una persona con sessione' using errcode = '42501';
  end if;
  select * into d from public.voice_dictations where id = p_dictation_id and user_id = v_user for update;
  if not found then
    return null;
  end if;
  if d.status = 'transcribing' and d.created_at < now() - interval '3 minutes' then
    update public.job_queue set status = 'cancelled'::public.job_status, last_error = 'tempo scaduto',
      completed_at = now(), lease_until = null
    where id = d.job_id and status in ('queued', 'claimed', 'running');
    d.status := 'failed';
    d.error := 'La trascrizione ha impiegato troppo: riprova.';
    d.text := null;
  end if;
  if d.status <> 'transcribing' then
    delete from public.voice_dictations where id = d.id;
  end if;
  return private.dictation_state(d);
end;
$$;

create function public.cancel_dictation(p_dictation_id uuid) returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  d public.voice_dictations;
begin
  if v_user is null then
    raise exception 'serve una persona con sessione' using errcode = '42501';
  end if;
  select * into d from public.voice_dictations where id = p_dictation_id and user_id = v_user for update;
  if not found then
    return null;
  end if;
  delete from public.voice_dictations where id = d.id;
  update public.job_queue set status = 'cancelled'::public.job_status, last_error = 'annullata dalla persona',
    completed_at = now(), lease_until = null
  where id = d.job_id and status in ('queued', 'claimed', 'running');
  d.status := 'failed';
  return private.dictation_state(d);
end;
$$;

-- Job che fallisce o viene annullato senza aver consegnato (computer spento, lease perso, errore): la dettatura
-- fallisce e la persona lo vede subito.
create function private.dictation_on_job_status() returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if new.kind::text = 'transcription' and new.status in ('failed', 'cancelled')
     and new.status is distinct from old.status then
    update public.voice_dictations
    set status = 'failed', updated_at = now(),
        error = 'Non sono riuscito a trascrivere: riprova o scrivi l''ordine.'
    where job_id = new.id and status = 'transcribing';
  end if;
  return null;
end;
$$;
create trigger dictation_on_job_status after update of status on public.job_queue
  for each row execute function private.dictation_on_job_status();

-- Lettura dell'audio nello Storage privato: solo il computer che tiene il job di questa dettatura (stesso schema dei
-- vocali di Telegram). Si scrive e si cancella con il ruolo di servizio (server fidato).
create function private.dictation_voice_readable(p_object_name text) returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.voice_dictations v
    join public.job_queue j on j.id = v.job_id
    join public.devices d on d.id = j.claimed_by
    where v.storage_path = p_object_name and p_object_name like 'dictation/%' and v.status = 'transcribing'
      and j.status in ('claimed', 'running') and d.user_id = (select auth.uid())
  );
$$;

do $$
begin
  if exists (
    select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'storage' and c.relname = 'objects'
  ) then
    execute $q$create policy "telegram-voice: lettura del computer che trascrive una dettatura" on storage.objects
      for select to authenticated
      using (bucket_id = 'telegram-voice' and private.dictation_voice_readable(name))$q$;
  end if;
end;
$$;

-- Privilegi
revoke all on function private.dictation_state(public.voice_dictations) from public, anon, authenticated;
revoke all on function private.dictation_on_job_status() from public, anon, authenticated;
revoke all on function private.dictation_voice_readable(text) from public, anon;
grant execute on function private.dictation_voice_readable(text) to authenticated, service_role;
revoke all on function public.start_dictation(uuid, uuid, uuid, text, text, integer) from public, anon, authenticated;
revoke all on function public.dictation_stale() from public, anon, authenticated;
revoke all on function public.dictation_purge(uuid[]) from public, anon, authenticated;
revoke all on function public.submit_dictation_transcript(uuid, uuid, jsonb) from public, anon;
revoke all on function public.take_dictation(uuid) from public, anon;
revoke all on function public.cancel_dictation(uuid) from public, anon;
grant execute on function public.start_dictation(uuid, uuid, uuid, text, text, integer) to service_role;
grant execute on function public.dictation_stale() to service_role;
grant execute on function public.dictation_purge(uuid[]) to service_role;
grant execute on function public.submit_dictation_transcript(uuid, uuid, jsonb) to authenticated, service_role;
grant execute on function public.take_dictation(uuid) to authenticated, service_role;
grant execute on function public.cancel_dictation(uuid) to authenticated, service_role;
