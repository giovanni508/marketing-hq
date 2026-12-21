-- =============================================================================
-- HQ Lab · L'account Claude di ogni computer, dall'app (decisioni 401-408)
--
-- Giovanni: «Devo farlo direttamente dalla piattaforma» (senza terminale). Due cose passano dal DB:
--   1. "Cambia account Claude": il job è un `health_check` con `payload.action = 'switch_claude_account'` (i contratti non
--      si toccano: un tipo di job nuovo sarebbe una modifica dell'enum). Lo crea SOLO la RPC `enqueue_claude_account_switch`
--      (la policy della coda rifiuta ogni `health_check` con un'azione scritta a mano) e lo prende solo il computer di chi
--      l'ha chiesto. La sessione di accesso (`claude_login_sessions`) porta fase, indirizzo di accesso pubblico di
--      claude.ai (scade) e l'avviso "serve il codice". Il codice incollato sta in una tabella a parte
--      (`claude_login_codes`) senza alcuna policy di lettura: lo prende solo la RPC del computer, che lo cancella
--      nello stesso istante; sparisce anche a fine sessione.
--   2. "Autorizza" accanto a un connettore di claude.ai da autorizzare: il computer scrive l'indirizzo di autorizzazione
--      (`connector_auth_links`, solo la persona stessa lo legge; forma controllata dal DB).
-- Mai token, mai credenziali di Claude: nel DB non entra niente di tutto questo.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- La sessione di cambio account
-- -----------------------------------------------------------------------------
create table public.claude_login_sessions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  device_id uuid references public.devices (id) on delete set null,
  job_id uuid references public.job_queue (id) on delete set null,
  phase text not null default 'in_coda'
    check (phase in ('in_coda', 'avvio', 'attesa_browser', 'attesa_codice', 'verifica', 'fatto', 'errore', 'annullato')),
  -- l'indirizzo che `claude auth login` stampa: pubblico (state e sfida PKCE), vale pochi minuti
  login_url text check (
    login_url is null
    or (length(login_url) <= 3000 and login_url ~ '^https://(claude\.ai|claude\.com)/oauth/authorize\?[^[:space:]<>"]+$')
  ),
  needs_code boolean not null default false,
  -- la persona ha incollato un codice e il computer non l'ha ancora preso (il codice NON è in questa tabella)
  code_pending boolean not null default false,
  message text check (message is null or length(message) <= 400),
  expires_at timestamptz not null default now() + interval '10 minutes',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  finished_at timestamptz
);
create index claude_login_sessions_user_idx on public.claude_login_sessions (user_id, created_at desc);
create index claude_login_sessions_ws_idx on public.claude_login_sessions (workspace_id);
create unique index claude_login_sessions_one_open_idx on public.claude_login_sessions (user_id)
  where phase in ('in_coda', 'avvio', 'attesa_browser', 'attesa_codice', 'verifica');
comment on table public.claude_login_sessions is
  'Cambio dell''account Claude Code di un computer, dall''app. Solo la persona stessa; scritture solo da RPC.';

alter table public.claude_login_sessions enable row level security;
create policy "lettura: solo la persona stessa" on public.claude_login_sessions for select to authenticated
  using (user_id = (select auth.uid()) and private.role_in(workspace_id) is not null);
revoke all on public.claude_login_sessions from anon;
grant select on public.claude_login_sessions to authenticated;
revoke insert, update, delete on public.claude_login_sessions from authenticated;
grant all on public.claude_login_sessions to service_role;

-- Il codice monouso di claude.ai: nessuna policy (nessuno lo legge dalla tabella), solo le RPC qui sotto.
create table public.claude_login_codes (
  session_id uuid primary key references public.claude_login_sessions (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  code text not null check (length(code) between 6 and 400 and code ~ '^[A-Za-z0-9._~#:/+=-]+$'),
  created_at timestamptz not null default now()
);
comment on table public.claude_login_codes is
  'Codice di accesso di claude.ai incollato dalla persona: monouso, durata brevissima, cancellato appena usato. Nessuna lettura diretta.';
alter table public.claude_login_codes enable row level security;
revoke all on public.claude_login_codes from anon, authenticated;
grant all on public.claude_login_codes to service_role;

-- -----------------------------------------------------------------------------
-- Gli indirizzi di autorizzazione dei connettori di claude.ai
-- -----------------------------------------------------------------------------
create table public.connector_auth_links (
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  device_id uuid references public.devices (id) on delete cascade,
  server_name text not null check (length(server_name) between 1 and 120 and server_name !~ '[[:cntrl:]]'),
  connector_id text check (connector_id is null or connector_id ~ '^[a-z0-9][a-z0-9-]{0,62}$'),
  -- null = l'id del server non si è trovato: l'app mostra il ripiego (istruzioni e claude.ai/settings/connectors)
  url text check (
    url is null
    or url ~ '^https://claude\.ai/api/organizations/[A-Za-z0-9-]{8,64}/mcp/start-auth/mcpsrv_[A-Za-z0-9]{6,80}\?product_surface=cli$'
  ),
  updated_at timestamptz not null default now(),
  primary key (workspace_id, user_id, server_name)
);
alter table public.connector_auth_links enable row level security;
create policy "lettura: solo la persona stessa" on public.connector_auth_links for select to authenticated
  using (user_id = (select auth.uid()) and private.role_in(workspace_id) is not null);
revoke all on public.connector_auth_links from anon;
grant select on public.connector_auth_links to authenticated;
revoke insert, update, delete on public.connector_auth_links from authenticated;
grant all on public.connector_auth_links to service_role;

-- -----------------------------------------------------------------------------
-- La coda: un `health_check` con un'azione non si scrive a mano (cambiare account è una cosa seria)
-- -----------------------------------------------------------------------------
drop policy "inserimento: chi opera sul cliente" on public.job_queue;
create policy "inserimento: chi opera sul cliente" on public.job_queue for insert to authenticated
  with check (
    private.can_operate(workspace_id, client_id)
    and status = 'queued' and claimed_by is null and attempts = 0
    and created_by = (select auth.uid())
    and kind in ('agent_run', 'automation', 'health_check', 'heartbeat', 'learning', 'publish')
    and not (kind = 'health_check' and payload ? 'action')
  );

-- -----------------------------------------------------------------------------
-- Chiedere il cambio di account
-- -----------------------------------------------------------------------------
create function public.enqueue_claude_account_switch(p_workspace_id uuid)
returns public.claude_login_sessions
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_role public.member_role;
  v_dev public.devices;
  v_row public.claude_login_sessions;
  v_job uuid;
begin
  if v_uid is null then
    raise exception 'accedi per cambiare account Claude' using errcode = '42501';
  end if;
  v_role := private.role_in(p_workspace_id);
  if v_role is null or v_role = 'viewer' then
    raise exception 'permesso negato: chi guarda soltanto non usa Claude sul suo computer' using errcode = '42501';
  end if;
  select * into v_dev from public.devices d
  where d.workspace_id = p_workspace_id and d.user_id = v_uid
  order by d.last_seen_at desc limit 1;
  if not found then
    raise exception 'nessun computer tuo è collegato a questa agenzia' using errcode = '55000';
  end if;
  if v_dev.last_seen_at < now() - interval '120 seconds' then
    raise exception 'il tuo computer HQ è spento: accendilo (icona vicino all''orologio) e riprova' using errcode = '55000';
  end if;

  -- una sola sessione aperta per persona: la nuova ritira la precedente (prima la sessione, così il trigger del job non
  -- la segna "in errore") e il suo codice; le vecchie di una settimana si tolgono
  delete from public.claude_login_sessions where user_id = v_uid and created_at < now() - interval '7 days';
  update public.claude_login_sessions
  set phase = 'annullato', finished_at = now(), updated_at = now(), code_pending = false
  where user_id = v_uid and phase in ('in_coda', 'avvio', 'attesa_browser', 'attesa_codice', 'verifica');
  delete from public.claude_login_codes where user_id = v_uid;
  update public.job_queue set status = 'cancelled', completed_at = now(), lease_until = null
  where kind = 'health_check' and created_by = v_uid and payload ->> 'action' = 'switch_claude_account'
    and status in ('queued', 'claimed', 'running');

  insert into public.claude_login_sessions (workspace_id, user_id, device_id)
  values (p_workspace_id, v_uid, v_dev.id)
  returning * into v_row;

  insert into public.job_queue (workspace_id, kind, payload, priority, required_capabilities, source, dedupe_key,
    target_device_id, target_user_id, created_by, max_attempts)
  values (p_workspace_id, 'health_check',
    jsonb_build_object('action', 'switch_claude_account', 'sessionId', v_row.id), 8, '{}', 'manual',
    'claude_switch:' || v_row.id::text, v_dev.id, v_uid, v_uid, 1)
  returning id into v_job;
  update public.claude_login_sessions set job_id = v_job where id = v_row.id returning * into v_row;
  return v_row;
end;
$$;

-- -----------------------------------------------------------------------------
-- Il computer riporta fase, indirizzo e "serve il codice". Restituisce la riga: così vede anche se la persona ha annullato.
-- -----------------------------------------------------------------------------
create function public.report_claude_login(
  p_id uuid, p_phase text, p_url text default null, p_needs_code boolean default null, p_message text default null
) returns public.claude_login_sessions
language plpgsql security definer
set search_path = ''
as $$
declare
  v_row public.claude_login_sessions;
begin
  select * into v_row from public.claude_login_sessions where id = p_id for update;
  if not found or v_row.user_id is distinct from auth.uid() or private.role_in(v_row.workspace_id) is null then
    raise exception 'permesso negato: riporta l''accesso solo il computer di chi l''ha chiesto' using errcode = '42501';
  end if;
  -- chiusa (anche annullata dalla persona): niente cambia, il computer lo capisce dalla fase restituita
  if v_row.phase in ('fatto', 'errore', 'annullato') then
    return v_row;
  end if;
  if p_phase not in ('avvio', 'attesa_browser', 'attesa_codice', 'verifica', 'fatto', 'errore') then
    raise exception 'fase non valida' using errcode = '22023';
  end if;
  -- una richiesta rimasta in coda troppo a lungo (computer spento) non deve aprire all'improvviso il browser
  if v_row.phase = 'in_coda' and v_row.created_at < now() - interval '3 minutes' then
    update public.claude_login_sessions
    set phase = 'errore', message = 'La richiesta era troppo vecchia: riprova da qui.',
        finished_at = now(), updated_at = now()
    where id = p_id returning * into v_row;
    delete from public.claude_login_codes where session_id = p_id;
    return v_row;
  end if;
  if p_message is not null and length(p_message) > 400 then
    p_message := left(p_message, 400);
  end if;
  update public.claude_login_sessions
  set phase = p_phase,
      login_url = coalesce(p_url, login_url),
      needs_code = coalesce(p_needs_code, needs_code),
      message = case when p_phase in ('errore', 'fatto') then p_message else coalesce(p_message, message) end,
      expires_at = case when p_phase = 'avvio' and v_row.phase = 'in_coda' then now() + interval '10 minutes' else expires_at end,
      code_pending = case when p_phase in ('fatto', 'errore') then false else code_pending end,
      finished_at = case when p_phase in ('fatto', 'errore') then now() else null end,
      updated_at = now()
  where id = p_id
  returning * into v_row;
  if p_phase in ('fatto', 'errore') then
    delete from public.claude_login_codes where session_id = p_id;
  end if;
  return v_row;
end;
$$;

-- -----------------------------------------------------------------------------
-- La persona incolla il codice di claude.ai
-- -----------------------------------------------------------------------------
create function public.submit_claude_login_code(p_id uuid, p_code text) returns public.claude_login_sessions
language plpgsql security definer
set search_path = ''
as $$
declare
  v_row public.claude_login_sessions;
  v_code text := btrim(coalesce(p_code, ''));
begin
  select * into v_row from public.claude_login_sessions where id = p_id for update;
  if not found or v_row.user_id is distinct from auth.uid() or private.role_in(v_row.workspace_id) is null then
    raise exception 'permesso negato: il codice lo incolla solo chi ha chiesto il cambio di account' using errcode = '42501';
  end if;
  if v_row.phase not in ('avvio', 'attesa_browser', 'attesa_codice') or v_row.expires_at < now() then
    raise exception 'questo accesso non è più in corso: ricomincia da "Cambia account Claude"' using errcode = '55000';
  end if;
  if length(v_code) not between 6 and 400 or v_code !~ '^[A-Za-z0-9._~#:/+=-]+$' then
    raise exception 'il codice non sembra giusto: copialo per intero dalla pagina di claude.ai' using errcode = '22023';
  end if;
  insert into public.claude_login_codes (session_id, user_id, code) values (p_id, v_row.user_id, v_code)
  on conflict (session_id) do update set code = excluded.code, created_at = now();
  update public.claude_login_sessions set code_pending = true, updated_at = now() where id = p_id returning * into v_row;
  return v_row;
end;
$$;

-- Il computer prende il codice (e lo cancella nello stesso istante): una volta sola.
create function public.take_claude_login_code(p_id uuid) returns text
language plpgsql security definer
set search_path = ''
as $$
declare
  v_row public.claude_login_sessions;
  v_code text;
begin
  select * into v_row from public.claude_login_sessions where id = p_id for update;
  if not found or v_row.user_id is distinct from auth.uid() or private.role_in(v_row.workspace_id) is null then
    raise exception 'permesso negato' using errcode = '42501';
  end if;
  delete from public.claude_login_codes where session_id = p_id returning code into v_code;
  if v_code is not null then
    update public.claude_login_sessions set code_pending = false, updated_at = now() where id = p_id;
  end if;
  -- un codice per una sessione già chiusa non si consegna
  if v_row.phase in ('fatto', 'errore', 'annullato') then
    return null;
  end if;
  return v_code;
end;
$$;

-- -----------------------------------------------------------------------------
-- Annullare
-- -----------------------------------------------------------------------------
create function public.cancel_claude_account_switch(p_id uuid) returns public.claude_login_sessions
language plpgsql security definer
set search_path = ''
as $$
declare
  v_row public.claude_login_sessions;
begin
  select * into v_row from public.claude_login_sessions where id = p_id for update;
  if not found or v_row.user_id is distinct from auth.uid() or private.role_in(v_row.workspace_id) is null then
    raise exception 'permesso negato: annulla solo chi ha chiesto il cambio di account' using errcode = '42501';
  end if;
  if v_row.phase in ('in_coda', 'avvio', 'attesa_browser', 'attesa_codice', 'verifica') then
    update public.claude_login_sessions
    set phase = 'annullato', finished_at = now(), updated_at = now(), code_pending = false
    where id = p_id returning * into v_row;
    update public.job_queue set status = 'cancelled', completed_at = now(), lease_until = null
    where id = v_row.job_id and status in ('queued', 'claimed', 'running');
  end if;
  delete from public.claude_login_codes where session_id = p_id;
  return v_row;
end;
$$;

-- -----------------------------------------------------------------------------
-- Un job che muore non lascia la sessione aperta per sempre
-- -----------------------------------------------------------------------------
create function private.claude_switch_job_ended() returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if new.kind <> 'health_check' or new.payload ->> 'action' is distinct from 'switch_claude_account' then
    return new;
  end if;
  update public.claude_login_sessions
  set phase = 'errore',
      message = coalesce(message, 'Il tuo computer HQ non ha risposto: accendilo (l''icona vicino all''orologio) e riprova.'),
      finished_at = now(), updated_at = now(), code_pending = false
  where job_id = new.id and phase in ('in_coda', 'avvio', 'attesa_browser', 'attesa_codice', 'verifica');
  delete from public.claude_login_codes
  where session_id in (select s.id from public.claude_login_sessions s where s.job_id = new.id);
  return new;
end;
$$;
create trigger claude_switch_job_ended after update of status on public.job_queue
  for each row
  when (new.status in ('failed', 'cancelled', 'succeeded') and old.status is distinct from new.status)
  execute function private.claude_switch_job_ended();
revoke all on function private.claude_switch_job_ended() from public, anon;

-- -----------------------------------------------------------------------------
-- Gli indirizzi "Autorizza": il computer sostituisce l'elenco della persona a ogni controllo dei connettori
-- -----------------------------------------------------------------------------
create function public.report_connector_auth_links(p_workspace_id uuid, p_device_id uuid, p_links jsonb)
returns integer
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  l jsonb;
  v_n integer := 0;
begin
  if v_uid is null or private.role_in(p_workspace_id) is null then
    raise exception 'permesso negato' using errcode = '42501';
  end if;
  if not exists (select 1 from public.devices d where d.id = p_device_id and d.user_id = v_uid and d.workspace_id = p_workspace_id) then
    raise exception 'permesso negato: il computer non è tuo' using errcode = '42501';
  end if;
  if p_links is null or jsonb_typeof(p_links) <> 'array' or jsonb_array_length(p_links) > 30 then
    raise exception 'elenco non valido' using errcode = '22023';
  end if;
  delete from public.connector_auth_links where workspace_id = p_workspace_id and user_id = v_uid;
  for l in select * from jsonb_array_elements(p_links) loop
    if jsonb_typeof(l) <> 'object' or jsonb_typeof(l -> 'serverName') is distinct from 'string' then
      raise exception 'voce non valida' using errcode = '22023';
    end if;
    -- (le forme di nome, id e indirizzo le controllano i vincoli della tabella)
    insert into public.connector_auth_links (workspace_id, user_id, device_id, server_name, connector_id, url)
    values (p_workspace_id, v_uid, p_device_id, l ->> 'serverName',
      case when jsonb_typeof(l -> 'connectorId') = 'string' then l ->> 'connectorId' end,
      case when jsonb_typeof(l -> 'url') = 'string' then l ->> 'url' end)
    on conflict (workspace_id, user_id, server_name) do nothing;
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;

revoke all on function public.enqueue_claude_account_switch(uuid) from public, anon;
revoke all on function public.report_claude_login(uuid, text, text, boolean, text) from public, anon;
revoke all on function public.submit_claude_login_code(uuid, text) from public, anon;
revoke all on function public.take_claude_login_code(uuid) from public, anon;
revoke all on function public.cancel_claude_account_switch(uuid) from public, anon;
revoke all on function public.report_connector_auth_links(uuid, uuid, jsonb) from public, anon;
grant execute on function public.enqueue_claude_account_switch(uuid) to authenticated;
grant execute on function public.report_claude_login(uuid, text, text, boolean, text) to authenticated;
grant execute on function public.submit_claude_login_code(uuid, text) to authenticated;
grant execute on function public.take_claude_login_code(uuid) to authenticated;
grant execute on function public.cancel_claude_account_switch(uuid) to authenticated;
grant execute on function public.report_connector_auth_links(uuid, uuid, jsonb) to authenticated;
