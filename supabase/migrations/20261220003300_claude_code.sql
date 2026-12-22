-- =============================================================================
-- HQ Lab · «Passa a Claude Code» (decisioni 510-514)
--
-- Giovanni: «un bottone che dice passa a Claude Code: mi apre una sessione in una cartella locale [...] e 19 sessioni,
-- una per ogni agente. Tutte le cose che io scrivo a Claude Code poi andranno in tempo reale sul software».
--   * La richiesta crea la sessione e un job `claude_code_session` che prende solo il computer di chi l'ha fatta.
--     Payload `{ sessionId }`: la coda la leggono tutti i membri, il resto sta qui.
--   * Il computer riporta fase e stato degli agenti e manda gli eventi a lotti (ciò che la persona scrive, le risposte,
--     il NOME degli strumenti, mai gli input). I segreti li oscura il computer prima di mandare.
--   * Li legge solo chi ha aperto la sessione e il Capo. Scrive solo chi l'ha aperta, con le RPC qui sotto.
--   * Regola dei 3 minuti: una richiesta vecchia non apre niente a sorpresa.
--   * Le conversazioni restano 30 giorni, i nomi degli strumenti 2: si cancellano ogni notte e a ogni richiesta.
-- =============================================================================

create table public.claude_code_sessions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  requested_by uuid not null references auth.users (id) on delete cascade,
  client_id uuid,
  device_id uuid references public.devices (id) on delete set null,
  job_id uuid references public.job_queue (id) on delete set null,
  phase text not null default 'in_coda'
    check (phase in ('in_coda', 'apertura', 'aperta', 'chiusa', 'errore', 'annullata')),
  message text check (message is null or length(message) <= 400),
  folder text check (folder is null or (length(folder) <= 400 and folder !~ '[[:cntrl:]]')),
  agents jsonb not null default '[]'::jsonb
    check (jsonb_typeof(agents) = 'array' and jsonb_array_length(agents) <= 40),
  created_at timestamptz not null default now(),
  -- l'ultimo clic sul bottone (una sessione già aperta si riapre): da qui la regola dei 3 minuti
  requested_at timestamptz not null default now(),
  opened_at timestamptz,
  last_event_at timestamptz,
  closed_at timestamptz,
  updated_at timestamptz not null default now(),
  unique (workspace_id, id),
  foreign key (workspace_id, client_id) references public.clients (workspace_id, id) on delete cascade
);
create index claude_code_sessions_ws_idx on public.claude_code_sessions (workspace_id, created_at desc);
create index claude_code_sessions_job_idx on public.claude_code_sessions (job_id);
create unique index claude_code_sessions_one_open_idx on public.claude_code_sessions (workspace_id, requested_by)
  where phase in ('in_coda', 'apertura', 'aperta');
comment on table public.claude_code_sessions is
  'Sessioni di Claude Code aperte dall''app sul computer di una persona. Le legge lei e il Capo; scritture solo da RPC.';

create table public.claude_code_events (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  session_id uuid not null,
  seq integer not null check (seq >= 0),
  agent_slug text check (agent_slug is null or (length(agent_slug) <= 60 and agent_slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$')),
  kind text not null check (kind in ('persona', 'agente', 'attivita', 'stato')),
  text text not null check (length(text) between 1 and 8000),
  at timestamptz not null,
  created_at timestamptz not null default now(),
  unique (session_id, seq),
  foreign key (workspace_id, session_id) references public.claude_code_sessions (workspace_id, id) on delete cascade
);
create index claude_code_events_ws_idx on public.claude_code_events (workspace_id);
comment on table public.claude_code_events is
  'Cosa succede in una sessione di Claude Code (mai input degli strumenti). Visibile quanto la sessione.';

alter table public.claude_code_sessions enable row level security;
create policy "lettura: chi l'ha aperta o il Capo" on public.claude_code_sessions for select to authenticated
  using (
    private.role_in(workspace_id) is not null
    and (requested_by = (select auth.uid()) or private.role_in(workspace_id) = 'capo')
  );
revoke all on public.claude_code_sessions from anon;
grant select on public.claude_code_sessions to authenticated;
revoke insert, update, delete, truncate on public.claude_code_sessions from authenticated;
grant all on public.claude_code_sessions to service_role;

alter table public.claude_code_events enable row level security;
-- la sottoquery passa dalle RLS delle sessioni: un evento si vede solo se si vede la sua sessione
create policy "lettura: quanto la sessione" on public.claude_code_events for select to authenticated
  using (
    workspace_id in (select private.my_workspace_ids())
    and exists (select 1 from public.claude_code_sessions s where s.id = session_id)
  );
revoke all on public.claude_code_events from anon;
grant select on public.claude_code_events to authenticated;
revoke insert, update, delete, truncate on public.claude_code_events from authenticated;
grant all on public.claude_code_events to service_role;

-- -----------------------------------------------------------------------------
-- I job di una sessione che non servono più
-- -----------------------------------------------------------------------------
create function private.cancel_claude_code_jobs(p_session_id uuid) returns void
language sql security definer
set search_path = ''
as $$
  update public.job_queue set status = 'cancelled', completed_at = now(), lease_until = null
  where kind::text = 'claude_code_session' and payload ->> 'sessionId' = p_session_id::text
    and status in ('queued', 'claimed', 'running');
$$;
revoke all on function private.cancel_claude_code_jobs(uuid) from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- Pulizia: le conversazioni restano 30 giorni; le righe con il nome dello strumento, che sono quasi tutte, 2 giorni.
-- Senza agenzia le guarda tutte (ogni notte, in fondo al file). Una sessione tolta non chiude niente sul computer: il
-- ponte smette di mandare e le finestre restano.
-- -----------------------------------------------------------------------------
create function private.prune_claude_code(p_workspace_id uuid default null) returns void
language sql security definer
set search_path = ''
as $$
  delete from public.claude_code_sessions
  where (p_workspace_id is null or workspace_id = p_workspace_id)
    and greatest(last_event_at, requested_at) < now() - interval '30 days';
  delete from public.claude_code_events
  where (p_workspace_id is null or workspace_id = p_workspace_id)
    and at < now() - case kind when 'attivita' then interval '2 days' else interval '30 days' end;
$$;
revoke all on function private.prune_claude_code(uuid) from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- «Passa a Claude Code»
-- -----------------------------------------------------------------------------
create function public.start_claude_code(p_workspace_id uuid, p_client_id uuid default null)
returns public.claude_code_sessions
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_role public.member_role;
  v_open public.claude_code_sessions;
  v_dev public.devices;
  v_row public.claude_code_sessions;
  v_job uuid;
begin
  if v_uid is null then
    raise exception 'accedi per passare a Claude Code' using errcode = '42501';
  end if;
  v_role := private.role_in(p_workspace_id);
  if v_role is null or v_role = 'viewer' then
    raise exception 'permesso negato: chi guarda soltanto non apre Claude Code' using errcode = '42501';
  end if;
  if p_client_id is not null and (
    not exists (select 1 from public.clients c where c.id = p_client_id and c.workspace_id = p_workspace_id)
    or not coalesce(private.can_operate(p_workspace_id, p_client_id), false)
  ) then
    raise exception 'permesso negato: scegli un cliente che segui' using errcode = '42501';
  end if;

  -- due clic insieme della stessa persona si mettono in fila
  perform pg_advisory_xact_lock(hashtextextended('claude_code:' || p_workspace_id::text || ':' || v_uid::text, 0));

  -- anche qui, dove la pulizia notturna non c'è (o è spenta)
  perform private.prune_claude_code(p_workspace_id);

  select * into v_open from public.claude_code_sessions
  where workspace_id = p_workspace_id and requested_by = v_uid and phase in ('in_coda', 'apertura', 'aperta')
  for update;

  -- il computer: acceso, di preferenza quello della sessione già aperta, altrimenti il più adatto
  select * into v_dev from public.devices d
  where d.workspace_id = p_workspace_id and d.user_id = v_uid
  order by (d.last_seen_at >= now() - interval '120 seconds') desc,
    coalesce(d.id = v_open.device_id, false) desc,
    ('claude-code' = any (d.capabilities)) desc,
    d.last_seen_at desc
  limit 1;
  if not found then
    raise exception 'nessun computer tuo è collegato a questa agenzia: collegalo da «Collega Claude» e riprova'
      using errcode = '55000';
  end if;
  if v_dev.last_seen_at < now() - interval '120 seconds' then
    raise exception 'il tuo computer HQ è spento: accendilo (icona vicino all''orologio) e riprova' using errcode = '55000';
  end if;
  if coalesce(cardinality(v_dev.capabilities), 0) = 0 then
    raise exception 'il tuo computer HQ si sta accendendo: riprova tra un minuto (se continua, controlla che Claude Code sia collegato)'
      using errcode = '55000';
  end if;
  -- prima Claude: un computer con il codice nuovo dichiara `claude-code` solo quando Claude è collegato
  if not ('claude' = any (v_dev.capabilities)) then
    raise exception 'Claude Code non è collegato sul tuo computer: collegalo da «Collega Claude» e riprova'
      using errcode = '55000';
  end if;
  if not ('claude-code' = any (v_dev.capabilities)) then
    raise exception 'il tuo computer HQ non sa ancora aprire Claude Code: aggiornalo e riavvialo (per ora funziona solo su Windows)'
      using errcode = '55000';
  end if;

  if v_open.id is not null then
    if v_open.device_id = v_dev.id and v_open.phase = 'aperta' then
      -- la sessione c'è già: un job che riapre la finestra (uno solo alla volta)
      if exists (
        select 1 from public.job_queue j
        where j.id = v_open.job_id and j.status in ('queued', 'claimed', 'running')
          and v_open.requested_at >= now() - interval '3 minutes'
      ) then
        return v_open;
      end if;
      perform private.cancel_claude_code_jobs(v_open.id);
      update public.claude_code_sessions
      set client_id = p_client_id, requested_at = now(), message = null, updated_at = now()
      where id = v_open.id returning * into v_row;
    elsif v_open.device_id = v_dev.id and v_open.requested_at >= now() - interval '3 minutes' then
      -- si sta già aprendo: un secondo clic non fa niente
      return v_open;
    else
      -- richiesta rimasta appesa, o sessione su un altro computer: si ritira (prima la sessione, poi il job)
      update public.claude_code_sessions
      set phase = case when phase = 'aperta' then 'chiusa' else 'annullata' end,
          message = 'Sostituita da una richiesta più nuova.', closed_at = now(), updated_at = now()
      where id = v_open.id;
      perform private.cancel_claude_code_jobs(v_open.id);
    end if;
  end if;

  if v_row.id is null then
    insert into public.claude_code_sessions (workspace_id, requested_by, client_id, device_id, agents)
    values (p_workspace_id, v_uid, p_client_id, v_dev.id, coalesce((
      select jsonb_agg(jsonb_build_object('slug', a.slug, 'state', 'da_aprire') order by a.created_at, a.slug)
      from (select slug, created_at from public.agents where workspace_id = p_workspace_id order by created_at, slug limit 40) a
    ), '[]'::jsonb))
    returning * into v_row;
  end if;

  insert into public.job_queue (workspace_id, kind, payload, priority, required_capabilities, source, dedupe_key,
    target_device_id, target_user_id, created_by, max_attempts)
  values (p_workspace_id, 'claude_code_session', jsonb_build_object('sessionId', v_row.id), 10,
    array['claude-code'], 'manual',
    'claude_code:' || v_row.id::text || ':' || extract(epoch from clock_timestamp())::text,
    v_dev.id, v_uid, v_uid, 1)
  returning id into v_job;
  update public.claude_code_sessions set job_id = v_job where id = v_row.id returning * into v_row;
  return v_row;
end;
$$;

-- -----------------------------------------------------------------------------
-- Il computer prende la richiesta anche mentre lavora. Con `claim_job` fa un lavoro alla volta, e una run può durare
-- mezz'ora: dopo 3 minuti il clic scadrebbe. Qui passa solo `claude_code_session`, e solo sul computer a cui è diretta.
-- -----------------------------------------------------------------------------
create function public.claim_claude_code(p_device_id uuid, p_lease_seconds integer default 300)
returns setof public.job_queue
language plpgsql security definer
set search_path = ''
as $$
declare
  v_device public.devices;
begin
  if p_lease_seconds is null or p_lease_seconds < 1 or p_lease_seconds > 3600 then
    raise exception 'lease tra 1 e 3600 secondi' using errcode = '22023';
  end if;
  v_device := private.assert_device(p_device_id);
  return query
  update public.job_queue j
  set status = 'claimed',
      claimed_by = p_device_id,
      claimed_at = now(),
      lease_until = now() + make_interval(secs => p_lease_seconds),
      attempts = j.attempts + 1
  where j.id = (
    select q.id from public.job_queue q
    where q.workspace_id = v_device.workspace_id
      and q.kind::text = 'claude_code_session'
      and q.status = 'queued'
      and q.run_at <= now()
      and q.target_device_id = p_device_id
      and q.target_user_id = v_device.user_id
      -- come in `claim_job`: in un'agenzia sospesa non si prende niente
      and private.can_operate_as(q.workspace_id, q.client_id, v_device.user_id)
    order by q.created_at
    limit 1
    for update skip locked
  )
  returning j.*;
end;
$$;

-- -----------------------------------------------------------------------------
-- La riga della sessione per chi l'ha aperta (e solo per lui)
-- -----------------------------------------------------------------------------
create function private.own_claude_code_session(p_id uuid) returns public.claude_code_sessions
language plpgsql security definer
set search_path = ''
as $$
declare
  v_row public.claude_code_sessions;
begin
  select * into v_row from public.claude_code_sessions where id = p_id for update;
  if not found or v_row.requested_by is distinct from auth.uid() or private.role_in(v_row.workspace_id) is null then
    raise exception 'permesso negato: la sessione di Claude Code è di chi l''ha aperta' using errcode = '42501';
  end if;
  return v_row;
end;
$$;
revoke all on function private.own_claude_code_session(uuid) from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- Il computer riporta fase, cartella e stato degli agenti. Restituisce la riga: così sa se la persona ha chiuso.
-- -----------------------------------------------------------------------------
create function public.report_claude_code(
  p_id uuid, p_phase text, p_agents jsonb default null, p_folder text default null, p_message text default null
) returns public.claude_code_sessions
language plpgsql security definer
set search_path = ''
as $$
declare
  v_row public.claude_code_sessions;
  a jsonb;
begin
  v_row := private.own_claude_code_session(p_id);
  if private.role_in(v_row.workspace_id) = 'viewer' then
    raise exception 'permesso negato: chi guarda soltanto non apre Claude Code' using errcode = '42501';
  end if;
  -- chiusa (anche dalla persona): niente cambia, il computer lo capisce dalla fase restituita
  if v_row.phase in ('chiusa', 'errore', 'annullata') then
    return v_row;
  end if;
  if p_phase is null or p_phase not in ('apertura', 'aperta', 'chiusa', 'errore') then
    raise exception 'fase non valida' using errcode = '22023';
  end if;
  -- una richiesta rimasta in coda troppo a lungo non deve aprire all'improvviso una finestra
  if v_row.phase = 'in_coda' and v_row.requested_at < now() - interval '3 minutes' then
    update public.claude_code_sessions
    set phase = 'errore', message = 'La richiesta era troppo vecchia: riprova da qui.', closed_at = now(), updated_at = now()
    where id = p_id returning * into v_row;
    return v_row;
  end if;
  -- lo stesso per la riapertura di una sessione già aperta: la sessione resta, la finestra non si apre
  if v_row.phase = 'aperta' and p_phase = 'apertura' and v_row.requested_at < now() - interval '3 minutes' then
    raise exception 'la richiesta di riapertura era troppo vecchia: riprova dall''app' using errcode = '55000';
  end if;
  if p_agents is not null then
    if jsonb_typeof(p_agents) <> 'array' or jsonb_array_length(p_agents) > 40 then
      raise exception 'elenco degli agenti non valido' using errcode = '22023';
    end if;
    for a in select * from jsonb_array_elements(p_agents) loop
      if jsonb_typeof(a) <> 'object'
        or jsonb_typeof(a -> 'slug') is distinct from 'string' or length(a ->> 'slug') > 60
        or (a ->> 'slug') !~ '^[a-z0-9]+(-[a-z0-9]+)*$'
        or jsonb_typeof(a -> 'state') is distinct from 'string'
        or (a ->> 'state') not in ('da_aprire', 'pronto', 'al_lavoro', 'aspetta_te', 'chiuso', 'non_aperto')
      then
        raise exception 'elenco degli agenti non valido' using errcode = '22023';
      end if;
    end loop;
    select coalesce(jsonb_agg(jsonb_build_object('slug', e.value ->> 'slug', 'state', e.value ->> 'state') order by e.ord), '[]'::jsonb)
    into p_agents from jsonb_array_elements(p_agents) with ordinality as e(value, ord);
  end if;
  update public.claude_code_sessions
  set phase = case when v_row.phase = 'aperta' and p_phase = 'apertura' then 'aperta' else p_phase end,
      agents = coalesce(p_agents, agents),
      folder = coalesce(left(nullif(regexp_replace(p_folder, '[[:cntrl:]]', '', 'g'), ''), 400), folder),
      message = left(p_message, 400),
      opened_at = case when p_phase = 'aperta' then coalesce(opened_at, now()) else opened_at end,
      closed_at = case when p_phase in ('chiusa', 'errore') then now() else null end,
      updated_at = now()
  where id = p_id
  returning * into v_row;
  return v_row;
end;
$$;

-- -----------------------------------------------------------------------------
-- Gli eventi, a lotti di 100 al massimo. Ripetere un lotto non crea doppioni (sessione + numero).
-- -----------------------------------------------------------------------------
create function public.append_claude_code_events(p_id uuid, p_events jsonb)
returns public.claude_code_sessions
language plpgsql security definer
set search_path = ''
as $$
declare
  v_row public.claude_code_sessions;
  e jsonb;
  v_seq numeric;
  v_at timestamptz;
  v_last timestamptz;
  v_prune boolean := false;
begin
  v_row := private.own_claude_code_session(p_id);
  if private.role_in(v_row.workspace_id) = 'viewer' then
    raise exception 'permesso negato: chi guarda soltanto non apre Claude Code' using errcode = '42501';
  end if;
  if p_events is null or jsonb_typeof(p_events) <> 'array' or jsonb_array_length(p_events) > 100 then
    raise exception 'lotto di eventi non valido' using errcode = '22023';
  end if;
  if v_row.phase in ('chiusa', 'errore', 'annullata') then
    return v_row;
  end if;
  for e in select * from jsonb_array_elements(p_events) loop
    if jsonb_typeof(e) <> 'object'
      or jsonb_typeof(e -> 'seq') is distinct from 'number'
      or jsonb_typeof(e -> 'kind') is distinct from 'string'
      or jsonb_typeof(e -> 'text') is distinct from 'string'
      or jsonb_typeof(e -> 'at') is distinct from 'string'
      or coalesce(jsonb_typeof(e -> 'agentSlug'), 'null') not in ('string', 'null')
    then
      raise exception 'evento non valido' using errcode = '22023';
    end if;
    v_seq := (e ->> 'seq')::numeric;
    if v_seq <> trunc(v_seq) or v_seq < 0 or v_seq > 2147483647 then
      raise exception 'numero dell''evento non valido' using errcode = '22023';
    end if;
    -- l'ora la dice il computer, che può avere l'orologio sbagliato: mai prima della sessione, mai nel futuro
    v_at := least(greatest((e ->> 'at')::timestamptz, v_row.created_at), now());
    -- tipo, lunghezza del testo e nome dell'agente li controllano i vincoli della tabella
    insert into public.claude_code_events (workspace_id, session_id, seq, agent_slug, kind, text, at)
    values (v_row.workspace_id, p_id, v_seq::integer, e ->> 'agentSlug', e ->> 'kind', e ->> 'text', v_at)
    on conflict (session_id, seq) do nothing;
    v_last := greatest(v_last, v_at);
    v_prune := v_prune or v_seq % 100 = 0;
  end loop;
  -- il database è piccolo: per sessione restano gli ultimi 5.000 messaggi e le ultime 1.000 righe sugli strumenti
  -- (contate a parte: sono molte di più e caccerebbero via i messaggi). Basta guardarci una volta ogni 100 eventi.
  if v_prune then
    delete from public.claude_code_events e
    using (
      select id, kind, row_number() over (partition by kind = 'attivita' order by seq desc) as n
      from public.claude_code_events where session_id = p_id
    ) x
    where e.id = x.id and x.n > case x.kind when 'attivita' then 1000 else 5000 end;
  end if;
  if v_last is not null then
    update public.claude_code_sessions
    set last_event_at = greatest(last_event_at, v_last), updated_at = now()
    where id = p_id returning * into v_row;
  end if;
  return v_row;
end;
$$;

-- -----------------------------------------------------------------------------
-- La persona chiude (o ritira la richiesta)
-- -----------------------------------------------------------------------------
create function public.close_claude_code(p_id uuid) returns public.claude_code_sessions
language plpgsql security definer
set search_path = ''
as $$
declare
  v_row public.claude_code_sessions;
begin
  v_row := private.own_claude_code_session(p_id);
  if v_row.phase in ('in_coda', 'apertura', 'aperta') then
    update public.claude_code_sessions
    set phase = case when phase = 'aperta' then 'chiusa' else 'annullata' end, closed_at = now(), updated_at = now()
    where id = p_id returning * into v_row;
    perform private.cancel_claude_code_jobs(p_id);
  end if;
  return v_row;
end;
$$;

-- -----------------------------------------------------------------------------
-- Un job che muore non lascia una richiesta appesa. Una sessione già aperta resta aperta (il job è solo "apri").
-- -----------------------------------------------------------------------------
create function private.claude_code_job_ended() returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if new.kind::text <> 'claude_code_session' then
    return new;
  end if;
  update public.claude_code_sessions
  set phase = 'errore',
      message = coalesce(message, 'Il tuo computer HQ non è riuscito ad aprire Claude Code: controlla che sia acceso e riprova.'),
      closed_at = now(), updated_at = now()
  where job_id = new.id and phase in ('in_coda', 'apertura');
  return new;
end;
$$;
create trigger claude_code_job_ended after update of status on public.job_queue
  for each row
  when (new.status in ('failed', 'cancelled') and old.status is distinct from new.status)
  execute function private.claude_code_job_ended();
revoke all on function private.claude_code_job_ended() from public, anon;

revoke all on function public.start_claude_code(uuid, uuid) from public, anon;
revoke all on function public.claim_claude_code(uuid, integer) from public, anon;
revoke all on function public.report_claude_code(uuid, text, jsonb, text, text) from public, anon;
revoke all on function public.append_claude_code_events(uuid, jsonb) from public, anon;
revoke all on function public.close_claude_code(uuid) from public, anon;
grant execute on function public.start_claude_code(uuid, uuid) to authenticated;
grant execute on function public.claim_claude_code(uuid, integer) to authenticated;
grant execute on function public.report_claude_code(uuid, text, jsonb, text, text) to authenticated;
grant execute on function public.append_claude_code_events(uuid, jsonb) to authenticated;
grant execute on function public.close_claude_code(uuid) to authenticated;

-- -----------------------------------------------------------------------------
-- Tempo reale: la conversazione compare da sola (`postgres_changes` rispetta le RLS)
-- -----------------------------------------------------------------------------
alter publication supabase_realtime add table public.claude_code_sessions, public.claude_code_events;

-- -----------------------------------------------------------------------------
-- Pulizia di ogni notte (solo su Supabase: in PGlite pg_cron non c'è). Se l'estensione non si accende da qui, si
-- accende dalla dashboard (Integrations → Cron) e si rilancia solo questo blocco.
-- -----------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    begin
      execute 'create extension if not exists pg_cron';
      execute $q$select cron.schedule('hq-prune-claude-code', '20 3 * * *', 'select private.prune_claude_code()')$q$;
    exception when others then
      raise notice 'pg_cron non attivato (%): accendilo dalla dashboard e rilancia questo blocco', sqlerrm;
    end;
  end if;
end;
$$;
