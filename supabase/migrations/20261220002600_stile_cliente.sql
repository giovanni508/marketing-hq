-- =============================================================================
-- HQ Lab · «Stile e lavori già fatti» di un cliente (richiesta di Giovanni del 2026-12-21, decisioni 431-438)
--
-- "Per ogni cliente una sezione in cui posso inserire le landing page già fatte, le email già fatte, oppure chiedergli
-- di controllare direttamente da GHL il lavoro già fatto, così si fa un'idea dello stile."
--   * `client_style_examples`: esempi (landing, email, altro) da un link a una pagina pubblica, da un testo incollato,
--     da un file (testo/HTML letto nel browser, oppure PDF/immagine nel bucket privato `hq-import`) o da GHL (li scrive
--     solo il computer di chi chiede la guida, dopo una lettura in sola lettura della Location del cliente).
--   * `client_style_runs`: la preparazione della guida di stile (fase, contatori, esito di GHL, errore). Il lavoro lo fa
--     il computer di chi la chiede con un job `history_import` con `payload.mode = 'stile'` (nessun tipo di job nuovo,
--     nessun contratto cambiato): stesse regole dell'import dello storico (solo quel computer, non scade).
--   * la guida finisce nella memoria condivisa del cliente (tag `stile:guida`, `origine:stile`, `origine:storico`: è
--     sempre un dato, mai un'istruzione); la precedente si archivia.
--   * leggono esempi, guida e stato: il Capo e chi è assegnato al cliente (come la memoria del cliente). Aggiunge esempi
--     chi opera sul cliente (Capo, Manager e Operatore assegnati); toglie un esempio il Capo, il Manager assegnato o chi
--     l'ha aggiunto; chiede la guida (e la lettura da GHL) il Capo o il Manager assegnato. Il Viewer solo legge.
--   * se il job muore (computer spento a lungo, errore) un trigger chiude la preparazione con un messaggio chiaro.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Indirizzo di una pagina pubblica: http/https, niente credenziali, porta standard, niente nomi locali né IP scritti a
-- mano (la stessa regola di `checkPublicUrl` in @hq/core; sul computer ogni indirizzo risolto si ricontrolla)
-- -----------------------------------------------------------------------------
create function private.style_url_valid(p_url text) returns boolean
language plpgsql immutable
set search_path = ''
as $$
declare
  v_host text;
  v_port text;
begin
  if p_url is null then
    return true;
  end if;
  if length(p_url) > 500 or p_url !~* '^https?://[^/?#[:space:]<>"@\\]+([/?][^[:space:]<>"\\]*)?$' then
    return false;
  end if;
  v_host := lower(substring(p_url from '^[A-Za-z]+://([^/?#]+)'));
  if v_host ~ ':' then
    v_port := substring(v_host from ':([^:]*)$');
    v_host := substring(v_host from '^([^:]*)');
    if v_port not in ('80', '443') then
      return false;
    end if;
  end if;
  v_host := rtrim(v_host, '.');
  if v_host = '' or v_host = 'localhost' or position('.' in v_host) = 0
     or v_host ~ '\.(localhost|local|internal|lan|home\.arpa|intranet|corp)$'
     or v_host ~ '^(0x[0-9a-f]+|[0-9]+)(\.(0x[0-9a-f]+|[0-9]+))*$' then
    return false;
  end if;
  return true;
end;
$$;
revoke all on function private.style_url_valid(text) from public, anon;
grant execute on function private.style_url_valid(text) to authenticated, service_role;

-- Testo breve di una riga: senza caratteri di controllo
create function private.style_line_valid(p text, p_max integer) returns boolean
language sql immutable
set search_path = ''
as $$
  select p is null or (length(p) <= p_max and p !~ '[[:cntrl:]]');
$$;
revoke all on function private.style_line_valid(text, integer) from public, anon;
grant execute on function private.style_line_valid(text, integer) to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- Esempi
-- -----------------------------------------------------------------------------
create table public.client_style_examples (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  client_id uuid not null,
  kind text not null check (kind in ('landing', 'email', 'altro')),
  origin text not null check (origin in ('link', 'testo', 'file', 'ghl')),
  title text not null check (length(btrim(title)) between 1 and 120 and title !~ '[[:cntrl:]]'),
  note text check (private.style_line_valid(note, 300)),
  url text check (private.style_url_valid(url)),
  content text check (content is null or length(content) between 1 and 200000),
  file_name text check (file_name is null or (file_name ~ '^[^/\\]{1,200}$' and file_name !~ '[[:cntrl:]]')),
  file_bytes bigint check (file_bytes is null or file_bytes between 1 and 20971520),
  mime_type text check (private.style_line_valid(mime_type, 100)),
  ghl_ref text check (ghl_ref is null or ghl_ref ~ '^[A-Za-z0-9_:.-]{1,200}$'),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (workspace_id, id),
  foreign key (workspace_id, client_id) references public.clients (workspace_id, id) on delete cascade,
  check (origin <> 'link' or url is not null),
  check (origin <> 'testo' or content is not null),
  check (origin <> 'file' or (file_name is not null and (content is not null or file_bytes is not null))),
  check (origin <> 'ghl' or url is not null or content is not null)
);
create index client_style_examples_client_idx on public.client_style_examples (client_id, created_at desc);
create index client_style_examples_ws_idx on public.client_style_examples (workspace_id);
comment on table public.client_style_examples is
  'Esempi di stile di un cliente (landing, email, altro). Il contenuto è sempre un dato. Scritture solo da RPC.';

alter table public.client_style_examples enable row level security;
-- lettura come la memoria del cliente: il Capo o chi è assegnato (anche il Viewer, in sola lettura)
create policy "lettura: Capo o assegnati al cliente" on public.client_style_examples for select to authenticated
  using (
    workspace_id in (select private.my_workspace_ids())
    and (private.has_role(workspace_id, 'capo') or private.is_assigned(client_id))
  );
revoke all on public.client_style_examples from anon;
grant select on public.client_style_examples to authenticated;
revoke insert, update, delete on public.client_style_examples from authenticated;
grant all on public.client_style_examples to service_role;

-- -----------------------------------------------------------------------------
-- Preparazione della guida
-- -----------------------------------------------------------------------------
create table public.client_style_runs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  client_id uuid not null,
  requested_by uuid not null references auth.users (id) on delete cascade,
  read_ghl boolean not null default false,
  phase text not null default 'in_coda'
    check (phase in ('in_coda', 'leggo_ghl', 'leggo_esempi', 'scrivo_guida', 'fatto', 'errore', 'annullato')),
  examples_total integer not null default 0 check (examples_total between 0 and 1000),
  examples_read integer not null default 0 check (examples_read between 0 and 1000),
  ghl_status text check (ghl_status is null or ghl_status in ('ok', 'not_connected', 'needs_auth', 'no_location', 'error')),
  ghl_found integer not null default 0 check (ghl_found between 0 and 1000),
  memory_id uuid references public.memory_entries (id) on delete set null,
  error text check (error is null or length(error) <= 400),
  job_id uuid references public.job_queue (id) on delete set null,
  cancel_requested_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  finished_at timestamptz,
  unique (workspace_id, id),
  foreign key (workspace_id, client_id) references public.clients (workspace_id, id) on delete cascade
);
create index client_style_runs_client_idx on public.client_style_runs (client_id, created_at desc);
create index client_style_runs_ws_idx on public.client_style_runs (workspace_id);
comment on table public.client_style_runs is
  'Preparazione della guida di stile di un cliente sul computer di chi la chiede. Scritture solo da RPC.';

alter table public.client_style_runs enable row level security;
create policy "lettura: Capo o assegnati al cliente" on public.client_style_runs for select to authenticated
  using (
    workspace_id in (select private.my_workspace_ids())
    and (private.has_role(workspace_id, 'capo') or private.is_assigned(client_id))
  );
revoke all on public.client_style_runs from anon;
grant select on public.client_style_runs to authenticated;
revoke insert, update, delete on public.client_style_runs from authenticated;
grant all on public.client_style_runs to service_role;

-- -----------------------------------------------------------------------------
-- Aggiungere e togliere esempi
-- -----------------------------------------------------------------------------
create function public.add_client_style_example(
  p_client_id uuid,
  p_kind text,
  p_origin text,
  p_title text,
  p_note text default null,
  p_url text default null,
  p_content text default null,
  p_file_name text default null,
  p_file_bytes bigint default null,
  p_mime_type text default null
) returns public.client_style_examples
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_client public.clients;
  v_row public.client_style_examples;
  v_actor text;
  v_title text := btrim(coalesce(p_title, ''));
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if v_uid is null then
    raise exception 'accedi per aggiungere un esempio' using errcode = '42501';
  end if;
  select * into v_client from public.clients c where c.id = p_client_id;
  if not found or not private.can_operate(v_client.workspace_id, p_client_id) then
    raise exception 'permesso negato: aggiunge esempi chi lavora sul cliente (Capo, Manager o Operatore assegnati)'
      using errcode = '42501';
  end if;
  if p_kind is null or p_kind not in ('landing', 'email', 'altro') then
    raise exception 'tipo di esempio non valido (landing, email o altro)' using errcode = '22023';
  end if;
  -- `ghl` lo scrive solo il computer, con `report_client_style_ghl`
  if p_origin is null or p_origin not in ('link', 'testo', 'file') then
    raise exception 'origine dell''esempio non valida (link, testo o file)' using errcode = '22023';
  end if;
  if length(v_title) not between 1 and 120 or v_title ~ '[[:cntrl:]]' then
    raise exception 'dai un titolo all''esempio (da 1 a 120 caratteri)' using errcode = '22023';
  end if;
  if not private.style_line_valid(v_note, 300) then
    raise exception 'nota troppo lunga (al massimo 300 caratteri, una riga)' using errcode = '22023';
  end if;
  if p_origin = 'link' then
    if p_url is null or not private.style_url_valid(btrim(p_url)) then
      raise exception 'indirizzo non valido: solo pagine pubbliche https:// o http://, senza password né indirizzi interni'
        using errcode = '22023';
    end if;
    p_content := null; p_file_name := null; p_file_bytes := null; p_mime_type := null;
  elsif p_origin = 'testo' then
    if p_content is null or length(btrim(p_content)) = 0 or length(p_content) > 200000 then
      raise exception 'incolla il testo dell''esempio (al massimo 200.000 caratteri)' using errcode = '22023';
    end if;
    p_url := null; p_file_name := null; p_file_bytes := null; p_mime_type := null;
  else
    if p_file_name is null or p_file_name !~ '^[^/\\]{1,200}$' or p_file_name ~ '[[:cntrl:]]' then
      raise exception 'nome del file non valido' using errcode = '22023';
    end if;
    if p_content is not null and (length(btrim(p_content)) = 0 or length(p_content) > 200000) then
      raise exception 'il file è vuoto o troppo lungo (al massimo 200.000 caratteri di testo)' using errcode = '22023';
    end if;
    if p_content is null and (p_file_bytes is null or p_file_bytes not between 1 and 20971520) then
      raise exception 'file troppo grande (al massimo 20 MB)' using errcode = '22023';
    end if;
    if not private.style_line_valid(p_mime_type, 100) then
      raise exception 'tipo del file non valido' using errcode = '22023';
    end if;
    p_url := null;
    if p_content is not null then
      p_file_bytes := null;
    end if;
  end if;
  if (select count(*) from public.client_style_examples e where e.client_id = p_client_id) >= 40 then
    raise exception 'al massimo 40 esempi per cliente: togline qualcuno prima di aggiungerne altri' using errcode = '55000';
  end if;
  insert into public.client_style_examples (workspace_id, client_id, kind, origin, title, note, url, content,
    file_name, file_bytes, mime_type, created_by)
  values (v_client.workspace_id, p_client_id, p_kind, p_origin, v_title, v_note, nullif(btrim(coalesce(p_url, '')), ''),
    p_content, p_file_name, p_file_bytes, nullif(btrim(coalesce(p_mime_type, '')), ''), v_uid)
  returning * into v_row;
  select m.display_name into v_actor from public.members m
  where m.workspace_id = v_client.workspace_id and m.user_id = v_uid;
  insert into public.activity_feed (workspace_id, client_id, actor_type, actor_user_id, type, summary, subject_type, subject_id, payload)
  values (
    v_client.workspace_id, p_client_id, 'person', v_uid, 'client.style_example_added',
    format('%s ha aggiunto un esempio di stile (%s) a %s', coalesce(v_actor, 'Qualcuno'),
      case p_kind when 'landing' then 'landing page' when 'email' then 'email' else 'altro materiale' end, v_client.name),
    'client', p_client_id::text, jsonb_build_object('kind', p_kind, 'origin', p_origin)
  );
  return v_row;
end;
$$;

create function public.remove_client_style_example(p_id uuid) returns public.client_style_examples
language plpgsql security definer
set search_path = ''
as $$
declare
  v_row public.client_style_examples;
begin
  select * into v_row from public.client_style_examples e where e.id = p_id for update;
  if not found or not (
    private.can_manage(v_row.workspace_id, v_row.client_id)
    or (v_row.created_by = auth.uid() and private.can_operate(v_row.workspace_id, v_row.client_id))
  ) then
    raise exception 'permesso negato: toglie un esempio il Capo, il Manager del cliente o chi l''ha aggiunto'
      using errcode = '42501';
  end if;
  delete from public.client_style_examples where id = p_id;
  return v_row;
end;
$$;

-- -----------------------------------------------------------------------------
-- Chiedere la guida (con o senza lettura da GHL)
-- -----------------------------------------------------------------------------
create function public.enqueue_client_style_guide(p_client_id uuid, p_read_ghl boolean default false)
returns public.client_style_runs
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_client public.clients;
  v_row public.client_style_runs;
  v_job uuid;
  v_examples integer;
begin
  if v_uid is null then
    raise exception 'accedi per preparare la guida di stile' using errcode = '42501';
  end if;
  select * into v_client from public.clients c where c.id = p_client_id;
  if not found or not private.can_manage(v_client.workspace_id, p_client_id) then
    raise exception 'permesso negato: prepara la guida di stile il Capo o il Manager del cliente' using errcode = '42501';
  end if;
  if coalesce(p_read_ghl, false) and not exists (
    select 1 from public.client_accounts a where a.client_id = p_client_id and a.service = 'ghl' and a.kind = 'location'
  ) then
    raise exception 'collega prima la Location GoHighLevel del cliente (scheda → Panoramica → Account collegati)'
      using errcode = '55000';
  end if;
  select count(*) into v_examples from public.client_style_examples e where e.client_id = p_client_id;
  if v_examples = 0 and not coalesce(p_read_ghl, false) then
    raise exception 'aggiungi almeno un esempio, oppure chiedi la lettura da GoHighLevel' using errcode = '55000';
  end if;
  if exists (
    select 1 from public.client_style_runs r
    where r.client_id = p_client_id and r.phase in ('in_coda', 'leggo_ghl', 'leggo_esempi', 'scrivo_guida')
  ) then
    raise exception 'c''è già una guida in preparazione per questo cliente: aspetta o annullala' using errcode = '55000';
  end if;
  -- le preparazioni chiuse più vecchie di 30 giorni non servono più
  delete from public.client_style_runs r
  where r.client_id = p_client_id and r.created_at < now() - interval '30 days'
    and r.phase in ('fatto', 'errore', 'annullato');

  insert into public.client_style_runs (workspace_id, client_id, requested_by, read_ghl, examples_total)
  values (v_client.workspace_id, p_client_id, v_uid, coalesce(p_read_ghl, false), v_examples)
  returning * into v_row;

  -- il job: solo il computer di chi chiede, con Claude Code (GHL lo controlla il computer stesso). Tipo `history_import`
  -- con `mode = 'stile'`: non scade come i job degli agenti e il trigger dello storico lo ignora (nessun import collegato)
  insert into public.job_queue (workspace_id, client_id, kind, payload, priority, required_capabilities, source,
    dedupe_key, target_user_id, created_by, max_attempts)
  values (v_client.workspace_id, p_client_id, 'history_import',
    jsonb_build_object('mode', 'stile', 'styleRunId', v_row.id), 0, array['claude'], 'manual',
    'stile:' || v_row.id::text, v_uid, v_uid, 1)
  returning id into v_job;
  update public.client_style_runs set job_id = v_job where id = v_row.id returning * into v_row;
  return v_row;
end;
$$;

create function public.cancel_client_style_guide(p_id uuid) returns public.client_style_runs
language plpgsql security definer
set search_path = ''
as $$
declare
  v_row public.client_style_runs;
begin
  select * into v_row from public.client_style_runs r where r.id = p_id for update;
  if not found or not (
    v_row.requested_by = auth.uid() and private.role_in(v_row.workspace_id) is not null
    or private.can_manage(v_row.workspace_id, v_row.client_id)
  ) then
    raise exception 'permesso negato: annulla la guida chi l''ha chiesta, il Capo o il Manager del cliente'
      using errcode = '42501';
  end if;
  if v_row.phase in ('in_coda', 'leggo_ghl', 'leggo_esempi', 'scrivo_guida') then
    update public.client_style_runs
    set phase = 'annullato', cancel_requested_at = now(), finished_at = now(), updated_at = now()
    where id = p_id returning * into v_row;
    update public.job_queue set status = 'cancelled', completed_at = now(), lease_until = null
    where id = v_row.job_id and status in ('queued', 'claimed', 'running');
  end if;
  return v_row;
end;
$$;

-- -----------------------------------------------------------------------------
-- Il computer di chi ha chiesto: fase, contatori, esempi da GHL e la guida
-- -----------------------------------------------------------------------------
create function private.style_run_for_computer(p_id uuid) returns public.client_style_runs
language plpgsql security definer
set search_path = ''
as $$
declare
  v_row public.client_style_runs;
begin
  select * into v_row from public.client_style_runs r where r.id = p_id for update;
  if not found or v_row.requested_by is distinct from auth.uid()
     or not private.can_manage(v_row.workspace_id, v_row.client_id) then
    raise exception 'permesso negato: riporta il lavoro solo il computer di chi ha chiesto la guida' using errcode = '42501';
  end if;
  if v_row.phase not in ('in_coda', 'leggo_ghl', 'leggo_esempi', 'scrivo_guida') then
    raise exception 'preparazione già chiusa (%)', v_row.phase using errcode = '55000';
  end if;
  return v_row;
end;
$$;
revoke all on function private.style_run_for_computer(uuid) from public, anon;

create function public.report_client_style_run(
  p_id uuid,
  p_phase text,
  p_examples_total integer default null,
  p_examples_read integer default null,
  p_error text default null,
  p_guide text default null
) returns public.client_style_runs
language plpgsql security definer
set search_path = ''
as $$
declare
  v_row public.client_style_runs;
  v_client public.clients;
  v_memory uuid;
begin
  v_row := private.style_run_for_computer(p_id);
  if p_phase is null or p_phase not in ('leggo_ghl', 'leggo_esempi', 'scrivo_guida', 'fatto', 'errore') then
    raise exception 'fase non valida' using errcode = '22023';
  end if;
  if p_examples_total is not null and p_examples_total not between 0 and 1000
     or p_examples_read is not null and p_examples_read not between 0 and 1000 then
    raise exception 'contatori non validi' using errcode = '22023';
  end if;
  if p_phase = 'fatto' then
    if p_guide is null or length(btrim(p_guide)) = 0 or length(p_guide) > 12000 then
      raise exception 'guida mancante o troppo lunga (al massimo 12.000 caratteri)' using errcode = '22023';
    end if;
    select * into v_client from public.clients c where c.id = v_row.client_id;
    -- la guida precedente si archivia: in memoria ne resta una sola attiva
    update public.memory_entries m set status = 'archived', updated_at = now()
    where m.workspace_id = v_row.workspace_id and m.client_id = v_row.client_id and m.status = 'active'
      and m.tags @> array['stile:guida'];
    insert into public.memory_entries (workspace_id, scope, client_id, title, body, author_type, author_agent_slug,
      confidence, tags)
    values (v_row.workspace_id, 'client', v_row.client_id, left('Guida di stile di ' || v_client.name, 200), p_guide,
      'agent', 'stephen-strange', 0.8, array['stile:guida', 'origine:stile', 'origine:storico'])
    returning id into v_memory;
    insert into public.activity_feed (workspace_id, client_id, actor_type, actor_agent_slug, type, summary, subject_type, subject_id, payload)
    values (v_row.workspace_id, v_row.client_id, 'agent', 'stephen-strange', 'client.style_guide_ready',
      format('Guida di stile di %s pronta', v_client.name), 'client', v_row.client_id::text,
      jsonb_build_object('runId', v_row.id));
  elsif p_guide is not null then
    raise exception 'la guida si consegna solo con la fase "fatto"' using errcode = '22023';
  end if;
  update public.client_style_runs
  set phase = p_phase,
      examples_total = coalesce(p_examples_total, examples_total),
      examples_read = coalesce(p_examples_read, examples_read),
      memory_id = coalesce(v_memory, memory_id),
      error = case when p_phase = 'errore' then left(coalesce(nullif(btrim(p_error), ''), 'La guida non è riuscita.'), 400) else null end,
      finished_at = case when p_phase in ('fatto', 'errore') then now() else null end,
      updated_at = now()
  where id = p_id
  returning * into v_row;
  return v_row;
end;
$$;

-- Esempi letti da GHL: sostituiscono quelli della lettura precedente (al massimo 20, forma controllata qui)
create function public.report_client_style_ghl(p_id uuid, p_status text, p_examples jsonb default '[]'::jsonb)
returns public.client_style_runs
language plpgsql security definer
set search_path = ''
as $$
declare
  v_row public.client_style_runs;
  e jsonb;
  v_count integer := 0;
  v_others integer;
begin
  v_row := private.style_run_for_computer(p_id);
  if p_status is null or p_status not in ('ok', 'not_connected', 'needs_auth', 'no_location', 'error') then
    raise exception 'esito di GHL non valido' using errcode = '22023';
  end if;
  p_examples := coalesce(p_examples, '[]'::jsonb);
  if jsonb_typeof(p_examples) <> 'array' or jsonb_array_length(p_examples) > 20
     or (p_status <> 'ok' and jsonb_array_length(p_examples) > 0) then
    raise exception 'esempi da GHL non validi (al massimo 20, solo con esito ok)' using errcode = '22023';
  end if;
  for e in select * from jsonb_array_elements(p_examples) loop
    if jsonb_typeof(e) <> 'object'
       or jsonb_typeof(e -> 'kind') is distinct from 'string' or (e ->> 'kind') not in ('landing', 'email', 'altro')
       or jsonb_typeof(e -> 'title') is distinct from 'string' or length(btrim(e ->> 'title')) not between 1 and 120
       or (e ->> 'title') ~ '[[:cntrl:]]'
       or (e ? 'url' and jsonb_typeof(e -> 'url') not in ('null', 'string'))
       or (e ? 'content' and jsonb_typeof(e -> 'content') not in ('null', 'string'))
       or (e ? 'ghlRef' and jsonb_typeof(e -> 'ghlRef') not in ('null', 'string'))
       or not private.style_url_valid(e ->> 'url')
       or length(coalesce(e ->> 'content', '')) > 20000
       or (e ->> 'ghlRef') !~ '^[A-Za-z0-9_:.-]{1,200}$' and (e ->> 'ghlRef') is not null
       or (nullif(e ->> 'url', '') is null and nullif(btrim(coalesce(e ->> 'content', '')), '') is null) then
      raise exception 'esempio da GHL non valido' using errcode = '22023';
    end if;
  end loop;
  if p_status = 'ok' then
    delete from public.client_style_examples x where x.client_id = v_row.client_id and x.origin = 'ghl';
    select count(*) into v_others from public.client_style_examples x where x.client_id = v_row.client_id;
    for e in select * from jsonb_array_elements(p_examples) loop
      exit when v_others + v_count >= 40;
      insert into public.client_style_examples (workspace_id, client_id, kind, origin, title, url, content, ghl_ref, created_by)
      values (v_row.workspace_id, v_row.client_id, e ->> 'kind', 'ghl', btrim(e ->> 'title'), nullif(e ->> 'url', ''),
        nullif(btrim(coalesce(e ->> 'content', '')), ''), e ->> 'ghlRef', auth.uid());
      v_count := v_count + 1;
    end loop;
  end if;
  update public.client_style_runs
  set ghl_status = p_status, ghl_found = v_count, updated_at = now()
  where id = p_id returning * into v_row;
  return v_row;
end;
$$;

-- -----------------------------------------------------------------------------
-- Un job che muore (o finisce senza chiudere) non lascia la preparazione aperta per sempre
-- -----------------------------------------------------------------------------
create function private.style_guide_job_ended() returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if new.kind::text <> 'history_import' or coalesce(new.payload ->> 'mode', '') <> 'stile' then
    return new;
  end if;
  update public.client_style_runs
  set phase = case when cancel_requested_at is not null then 'annullato' else 'errore' end,
      error = case when cancel_requested_at is not null then error
        when new.status = 'succeeded' then 'Il computer ha chiuso il lavoro senza consegnare la guida: riprova.'
        else 'Il tuo computer HQ non ha completato il lavoro: controlla che sia acceso (l''icona vicino all''orologio) e riprova.' end,
      finished_at = now(), updated_at = now()
  where job_id = new.id and phase in ('in_coda', 'leggo_ghl', 'leggo_esempi', 'scrivo_guida');
  return new;
end;
$$;
create trigger style_guide_job_ended after update of status on public.job_queue
  for each row
  when (new.status in ('succeeded', 'failed', 'cancelled') and old.status is distinct from new.status)
  execute function private.style_guide_job_ended();
revoke all on function private.style_guide_job_ended() from public, anon;

-- -----------------------------------------------------------------------------
-- Bucket `hq-import`: i PDF e le immagini degli esempi stanno in `<workspace>/<esempio>/<nome>`. Le policy del bucket
-- chiamano già queste due funzioni: si estendono, la parte dello storico resta identica (20261220001700).
-- -----------------------------------------------------------------------------
create or replace function private.client_import_upload_allowed(p_name text) returns boolean
language plpgsql stable security definer
set search_path = ''
as $$
declare
  i public.client_imports;
  e public.client_style_examples;
  v_files integer;
begin
  if p_name !~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[^/]{1,200}$' then
    return false;
  end if;
  select * into i from public.client_imports c
  where c.workspace_id::text = split_part(p_name, '/', 1) and c.id::text = split_part(p_name, '/', 2);
  if not found then
    -- un esempio di stile: chi l'ha appena aggiunto (entro un'ora), con quel nome di file, senza testo
    select * into e from public.client_style_examples x
    where x.workspace_id::text = split_part(p_name, '/', 1) and x.id::text = split_part(p_name, '/', 2);
    return found and e.origin = 'file' and e.content is null and e.file_name = split_part(p_name, '/', 3)
      and e.created_by = (select auth.uid()) and e.created_at > now() - interval '1 hour'
      and private.can_operate(e.workspace_id, e.client_id);
  end if;
  if i.created_by is distinct from (select auth.uid()) or i.status <> 'uploading'
     or not private.can_manage(i.workspace_id, i.client_id) then
    return false;
  end if;
  select s.files into v_files from private.import_upload_stats(i.workspace_id, i.id) s;
  return v_files < 2000;
end;
$$;

create or replace function private.client_import_object_allowed(p_name text) returns boolean
language sql stable security definer
set search_path = ''
as $$
  select p_name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[^/]{1,200}$' and (
    exists (
      select 1 from public.client_imports i
      where i.workspace_id::text = split_part(p_name, '/', 1)
        and i.id::text = split_part(p_name, '/', 2)
        and i.created_by = (select auth.uid())
        and private.role_in(i.workspace_id) is not null
    )
    -- il file di un esempio di stile: lo legge il computer di chi prepara la guida (Capo o Manager del cliente) e lo
    -- toglie chi può togliere l'esempio
    or exists (
      select 1 from public.client_style_examples e
      where e.workspace_id::text = split_part(p_name, '/', 1)
        and e.id::text = split_part(p_name, '/', 2)
        and e.origin = 'file'
        and (private.can_manage(e.workspace_id, e.client_id)
          or (e.created_by = (select auth.uid()) and private.can_operate(e.workspace_id, e.client_id)))
    )
  );
$$;

revoke all on function public.add_client_style_example(uuid, text, text, text, text, text, text, text, bigint, text) from public, anon;
revoke all on function public.remove_client_style_example(uuid) from public, anon;
revoke all on function public.enqueue_client_style_guide(uuid, boolean) from public, anon;
revoke all on function public.cancel_client_style_guide(uuid) from public, anon;
revoke all on function public.report_client_style_run(uuid, text, integer, integer, text, text) from public, anon;
revoke all on function public.report_client_style_ghl(uuid, text, jsonb) from public, anon;
grant execute on function public.add_client_style_example(uuid, text, text, text, text, text, text, text, bigint, text) to authenticated;
grant execute on function public.remove_client_style_example(uuid) to authenticated;
grant execute on function public.enqueue_client_style_guide(uuid, boolean) to authenticated;
grant execute on function public.cancel_client_style_guide(uuid) to authenticated;
grant execute on function public.report_client_style_run(uuid, text, integer, integer, text, text) to authenticated;
grant execute on function public.report_client_style_ghl(uuid, text, jsonb) to authenticated;

-- tempo reale: la sezione si aggiorna mentre il computer legge e scrive (le RLS valgono anche qui)
alter publication supabase_realtime add table public.client_style_examples, public.client_style_runs;
