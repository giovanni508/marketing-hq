-- =============================================================================
-- HQ Lab · Ricerca attiva di un cliente (richiesta di Giovanni del 23/12, decisione 582)
--
-- "Il software scansiona web per cercare sito, dati, poi in caso ti chiede se è corretto. Importante si connetta a GHL
-- per vedere il lavoro fatto." La fa il computer di chi la chiede (job `client_research` con `target_user_id`), con il suo
-- Claude Code e i suoi connettori, in sola lettura. Una riga per cliente: l'ultima ricerca.
--   * `client_researches`: la leggono il Capo e i Manager del cliente; nessuna scrittura diretta, solo RPC.
--   * `enqueue_client_research`: Capo o Manager del cliente. Una ricerca già partita non si raddoppia; una in coda si
--     rifà con l'indizio nuovo. `request_id` cambia ogni volta: un computer in ritardo non scrive sopra la nuova.
--   * `report_client_research`: il computer di chi ha chiesto, solo finché la ricerca è aperta.
--   * `review_client_research`: qualcuno ha detto cosa è giusto. I dati confermati li salva l'app con le RPC di sempre
--     (scheda, profilo, memoria), con i permessi di quella persona.
--   * se il job muore la ricerca passa a `errore` con un messaggio chiaro.
-- =============================================================================

create table public.client_researches (
  client_id uuid primary key,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  request_id uuid not null default gen_random_uuid(),
  requested_by uuid not null references auth.users (id) on delete cascade,
  scope text not null check (scope in ('tutto', 'ghl')),
  hint text check (hint is null or (length(hint) between 1 and 200 and hint !~ '[[:cntrl:]]')),
  phase text not null default 'in_coda'
    check (phase in ('in_coda', 'leggo_ghl', 'cerco_web', 'fatto', 'errore', 'annullato')),
  web jsonb,
  ghl jsonb,
  web_reviewed_at timestamptz,
  web_reviewed_by uuid references auth.users (id) on delete set null,
  error text check (error is null or length(error) <= 400),
  job_id uuid references public.job_queue (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  finished_at timestamptz,
  foreign key (workspace_id, client_id) references public.clients (workspace_id, id) on delete cascade
);
create index client_researches_ws_idx on public.client_researches (workspace_id);
create index client_researches_job_idx on public.client_researches (job_id);
create index client_researches_requested_idx on public.client_researches (requested_by);
create index client_researches_reviewed_idx on public.client_researches (web_reviewed_by);
comment on table public.client_researches is
  'Ultima ricerca attiva di un cliente: dati pubblici dal web (da confermare) e lavoro già fatto in GoHighLevel. Scritture solo da RPC.';

alter table public.client_researches enable row level security;
create policy "lettura: Capo e Manager del cliente" on public.client_researches for select to authenticated
  using (private.can_manage(workspace_id, client_id));
revoke all on public.client_researches from anon;
revoke insert, update, delete on public.client_researches from authenticated;
grant select on public.client_researches to authenticated;
grant all on public.client_researches to service_role;

-- -----------------------------------------------------------------------------
-- Forma dei risultati (difesa in profondità: il computer valida già con zod)
-- -----------------------------------------------------------------------------
create function private.research_web_valid(p jsonb) returns boolean
language plpgsql immutable
set search_path = ''
as $$
declare
  f jsonb;
begin
  if p is null then
    return true;
  end if;
  if jsonb_typeof(p) <> 'object' or length(p::text) > 60000
     or coalesce(p ->> 'status', '') not in ('ok', 'ambiguous', 'not_found', 'error')
     or jsonb_typeof(p -> 'message') is distinct from 'string' or length(p ->> 'message') > 400
     or jsonb_typeof(p -> 'findings') is distinct from 'array' or jsonb_array_length(p -> 'findings') > 40
     or jsonb_typeof(p -> 'companies') is distinct from 'array' or jsonb_array_length(p -> 'companies') > 5 then
    return false;
  end if;
  for f in select * from jsonb_array_elements(p -> 'findings') loop
    if jsonb_typeof(f) <> 'object'
       or coalesce(f ->> 'id', '') !~ '^[a-z]+(-[0-9]{1,2})?$'
       or coalesce(f ->> 'field', '') !~ '^[a-z]{1,20}$'
       or length(coalesce(f ->> 'value', '')) not between 1 and 800 or (f ->> 'value') ~ '[[:cntrl:]]'
       or coalesce(f ->> 'source', '') !~ '^https?://[^[:space:]<>"@]+$' or length(f ->> 'source') > 500
       or coalesce(f ->> 'confidence', '') not in ('alta', 'media', 'bassa') then
      return false;
    end if;
  end loop;
  return true;
end;
$$;
create function private.research_ghl_valid(p jsonb) returns boolean
language sql immutable
set search_path = ''
as $$
  select p is null or (
    jsonb_typeof(p) = 'object' and length(p::text) <= 60000
    and coalesce(p ->> 'status', '') in ('ok', 'not_connected', 'needs_auth', 'error')
    and jsonb_typeof(p -> 'message') = 'string' and length(p ->> 'message') <= 400
    and jsonb_typeof(p -> 'work') in ('null', 'object')
    and jsonb_typeof(p -> 'locations') = 'array' and jsonb_array_length(p -> 'locations') <= 5
  ) is true;
$$;
revoke all on function private.research_web_valid(jsonb) from public, anon;
revoke all on function private.research_ghl_valid(jsonb) from public, anon;
grant execute on function private.research_web_valid(jsonb) to service_role;
grant execute on function private.research_ghl_valid(jsonb) to service_role;
alter table public.client_researches
  add constraint client_researches_web_valid check (private.research_web_valid(web)),
  add constraint client_researches_ghl_valid check (private.research_ghl_valid(ghl));

-- -----------------------------------------------------------------------------
-- Chiedere la ricerca
-- -----------------------------------------------------------------------------
create function public.enqueue_client_research(p_client_id uuid, p_scope text default 'tutto', p_hint text default null)
returns public.client_researches
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_ws uuid;
  v_hint text := nullif(btrim(coalesce(p_hint, '')), '');
  v_old public.client_researches;
  v_row public.client_researches;
  v_job uuid;
begin
  if v_uid is null then
    raise exception 'accedi per cercare i dati di un cliente' using errcode = '42501';
  end if;
  -- la riga del cliente fa da lucchetto: due richieste insieme non creano due lavori
  select c.workspace_id into v_ws from public.clients c where c.id = p_client_id for update;
  if v_ws is null or not private.can_manage(v_ws, p_client_id) then
    raise exception 'permesso negato: la ricerca la chiede solo il Capo o il Manager del cliente' using errcode = '42501';
  end if;
  if p_scope is null or p_scope not in ('tutto', 'ghl') then
    raise exception 'ricerca non valida' using errcode = '22023';
  end if;
  if v_hint is not null and (length(v_hint) > 200 or v_hint ~ '[[:cntrl:]]') then
    raise exception 'indizio troppo lungo (massimo 200 caratteri)' using errcode = '22023';
  end if;

  select * into v_old from public.client_researches where client_id = p_client_id;
  if found and v_old.phase in ('in_coda', 'leggo_ghl', 'cerco_web')
     and (p_scope = 'ghl' or (v_hint is null and v_old.phase <> 'in_coda')) then
    return v_old;
  end if;

  insert into public.client_researches as r (client_id, workspace_id, requested_by, scope, hint)
  values (p_client_id, v_ws, v_uid, p_scope, v_hint)
  on conflict (client_id) do update set
    request_id = gen_random_uuid(), requested_by = v_uid, scope = p_scope, phase = 'in_coda',
    -- «solo GoHighLevel» non tocca ciò che si è trovato sul web; il lavoro letto resta finché non arriva quello nuovo
    hint = case when p_scope = 'ghl' then r.hint else v_hint end,
    web = case when p_scope = 'ghl' then r.web else null end,
    web_reviewed_at = case when p_scope = 'ghl' then r.web_reviewed_at else null end,
    web_reviewed_by = case when p_scope = 'ghl' then r.web_reviewed_by else null end,
    error = null, job_id = null, created_at = now(), updated_at = now(), finished_at = null
  returning * into v_row;
  if v_old.job_id is not null then
    update public.job_queue set status = 'cancelled', completed_at = now(), lease_until = null
    where id = v_old.job_id and status in ('queued', 'claimed', 'running');
  end if;

  insert into public.job_queue (workspace_id, client_id, kind, payload, priority, required_capabilities, source,
    dedupe_key, target_user_id, created_by, max_attempts)
  values (v_ws, p_client_id, 'client_research', jsonb_build_object('requestId', v_row.request_id), 5,
    array['claude'], 'manual', 'client_research:' || v_row.request_id::text, v_uid, v_uid, 1)
  returning id into v_job;
  update public.client_researches set job_id = v_job where client_id = p_client_id returning * into v_row;
  return v_row;
end;
$$;

-- -----------------------------------------------------------------------------
-- Il computer di chi ha chiesto riporta fase e risultati
-- -----------------------------------------------------------------------------
create function public.report_client_research(
  p_client_id uuid, p_request_id uuid, p_phase text, p_web jsonb default null, p_ghl jsonb default null,
  p_error text default null
) returns public.client_researches
language plpgsql security definer
set search_path = ''
as $$
declare
  v_row public.client_researches;
  v_name text;
  v_found integer;
begin
  select * into v_row from public.client_researches where client_id = p_client_id for update;
  if not found or v_row.requested_by is distinct from auth.uid()
     or not private.can_manage(v_row.workspace_id, p_client_id) then
    raise exception 'permesso negato: riporta il risultato solo il computer di chi ha chiesto la ricerca' using errcode = '42501';
  end if;
  if v_row.request_id is distinct from p_request_id or v_row.phase not in ('in_coda', 'leggo_ghl', 'cerco_web') then
    raise exception 'ricerca già chiusa' using errcode = '55000';
  end if;
  if p_phase is null or p_phase not in ('leggo_ghl', 'cerco_web', 'fatto', 'errore') then
    raise exception 'fase non valida' using errcode = '22023';
  end if;
  if not private.research_web_valid(p_web) or not private.research_ghl_valid(p_ghl) then
    raise exception 'risultato non valido' using errcode = '22023';
  end if;
  update public.client_researches
  set phase = p_phase,
      web = coalesce(p_web, web),
      ghl = coalesce(p_ghl, ghl),
      error = case when p_phase = 'errore' then left(coalesce(p_error, 'La ricerca non è riuscita.'), 400) else null end,
      finished_at = case when p_phase in ('fatto', 'errore') then now() else null end,
      updated_at = now()
  where client_id = p_client_id
  returning * into v_row;

  if p_phase = 'fatto' then
    select c.name into v_name from public.clients c where c.id = p_client_id;
    v_found := case when v_row.scope = 'tutto' then coalesce(jsonb_array_length(v_row.web -> 'findings'), 0) else 0 end;
    insert into public.activity_feed (workspace_id, client_id, actor_type, type, summary, subject_type, subject_id, payload)
    values (v_row.workspace_id, p_client_id, 'system', 'client.research_done',
      case
        when v_row.scope = 'ghl' then format('Letto il lavoro già fatto in GoHighLevel per %s', v_name)
        when v_found = 1 then format('Ricerca su %s finita: 1 dato da confermare', v_name)
        when v_found > 1 then format('Ricerca su %s finita: %s dati da confermare', v_name, v_found)
        else format('Ricerca su %s finita', v_name)
      end,
      'client', p_client_id::text, jsonb_build_object('scope', v_row.scope, 'found', v_found));
  end if;
  return v_row;
end;
$$;

-- -----------------------------------------------------------------------------
-- Fermarla e dire cosa è giusto
-- -----------------------------------------------------------------------------
create function public.cancel_client_research(p_client_id uuid) returns public.client_researches
language plpgsql security definer
set search_path = ''
as $$
declare
  v_row public.client_researches;
begin
  select * into v_row from public.client_researches where client_id = p_client_id for update;
  if not found or not private.can_manage(v_row.workspace_id, p_client_id) then
    raise exception 'permesso negato: ferma la ricerca solo il Capo o il Manager del cliente' using errcode = '42501';
  end if;
  if v_row.phase in ('in_coda', 'leggo_ghl', 'cerco_web') then
    update public.client_researches
    set phase = 'annullato', finished_at = now(), updated_at = now()
    where client_id = p_client_id returning * into v_row;
    update public.job_queue set status = 'cancelled', completed_at = now(), lease_until = null
    where id = v_row.job_id and status in ('queued', 'claimed', 'running');
  end if;
  return v_row;
end;
$$;

create function public.review_client_research(p_client_id uuid, p_request_id uuid) returns public.client_researches
language plpgsql security definer
set search_path = ''
as $$
declare
  v_row public.client_researches;
begin
  select * into v_row from public.client_researches where client_id = p_client_id for update;
  if not found or not private.can_manage(v_row.workspace_id, p_client_id) then
    raise exception 'permesso negato: conferma i dati solo il Capo o il Manager del cliente' using errcode = '42501';
  end if;
  if v_row.request_id is distinct from p_request_id or v_row.phase in ('in_coda', 'leggo_ghl', 'cerco_web') then
    raise exception 'nel frattempo è partita una nuova ricerca: guarda quella' using errcode = '55000';
  end if;
  if v_row.web_reviewed_at is null then
    update public.client_researches
    set web_reviewed_at = now(), web_reviewed_by = auth.uid(), updated_at = now()
    where client_id = p_client_id returning * into v_row;
  end if;
  return v_row;
end;
$$;

-- -----------------------------------------------------------------------------
-- Un job che muore non lascia la ricerca aperta per sempre
-- -----------------------------------------------------------------------------
create function private.client_research_job_ended() returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if new.kind::text <> 'client_research' then
    return new;
  end if;
  update public.client_researches
  set phase = 'errore',
      error = 'Il tuo computer HQ non ha risposto: accendilo (l''icona vicino all''orologio) e riprova.',
      finished_at = now(), updated_at = now()
  where job_id = new.id and phase in ('in_coda', 'leggo_ghl', 'cerco_web');
  return new;
end;
$$;
create trigger client_research_job_ended after update of status on public.job_queue
  for each row
  when (new.status in ('failed', 'cancelled') and old.status is distinct from new.status)
  execute function private.client_research_job_ended();
revoke all on function private.client_research_job_ended() from public, anon;

revoke all on function public.enqueue_client_research(uuid, text, text) from public, anon;
revoke all on function public.report_client_research(uuid, uuid, text, jsonb, jsonb, text) from public, anon;
revoke all on function public.cancel_client_research(uuid) from public, anon;
revoke all on function public.review_client_research(uuid, uuid) from public, anon;
grant execute on function public.enqueue_client_research(uuid, text, text) to authenticated;
grant execute on function public.report_client_research(uuid, uuid, text, jsonb, jsonb, text) to authenticated;
grant execute on function public.cancel_client_research(uuid) to authenticated;
grant execute on function public.review_client_research(uuid, uuid) to authenticated;

alter publication supabase_realtime add table public.client_researches;
