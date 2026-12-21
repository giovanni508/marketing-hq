-- =============================================================================
-- HQ Lab · Rilevare gli account GHL e Meta di un cliente (richiesta di Giovanni, decisioni 390-397)
--
-- "Quando aggiungo un cliente deve esserci un bottone per rilevare, attraverso i miei MCP, l'account di GHL e l'account
-- Meta per le ads." La ricerca la fa UN solo computer: quello di chi l'ha chiesta (job `account_discovery` con
-- `target_user_id`), con Claude Code e i connettori della persona, in sola lettura. Nel DB va solo il risultato:
-- fase, e per servizio al massimo cinque candidati con nome, ID, indirizzo, punteggio e motivo (mai token né altri dati).
--   * `account_discoveries`: la leggono solo chi l'ha chiesta e il Capo dell'agenzia (nessun altro, né Manager né
--     Operatore); nessuna scrittura diretta, solo RPC.
--   * `enqueue_account_discovery`: Capo o Manager (con un cliente esistente: assegnato). Costruisce il job dal DB, mai
--     dal chiamante. Una nuova richiesta annulla la precedente della stessa persona.
--   * `report_account_discovery`: il computer di chi ha chiesto (stessa sessione), solo finché la ricerca è aperta.
--   * `cancel_account_discovery`: chi ha chiesto.
--   * `link_client_account`: aggancia un account a un cliente già creato (il bottone "Collega" della scheda).
--   * se il job muore (nessun computer acceso, tentativi esauriti) la ricerca passa a `errore` con un messaggio chiaro.
-- =============================================================================

create table public.account_discoveries (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  client_id uuid,
  requested_by uuid not null references auth.users (id) on delete cascade,
  hints jsonb not null check (jsonb_typeof(hints) = 'object' and length(hints::text) <= 1500),
  phase text not null default 'in_coda'
    check (phase in ('in_coda', 'cerco_ghl', 'cerco_meta', 'fatto', 'errore', 'annullato')),
  ghl jsonb check (ghl is null or (jsonb_typeof(ghl) = 'object' and length(ghl::text) <= 8000)),
  meta jsonb check (meta is null or (jsonb_typeof(meta) = 'object' and length(meta::text) <= 8000)),
  error text check (error is null or length(error) <= 400),
  job_id uuid references public.job_queue (id) on delete set null,
  cancel_requested_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  finished_at timestamptz,
  unique (workspace_id, id),
  foreign key (workspace_id, client_id) references public.clients (workspace_id, id) on delete cascade
);
create index account_discoveries_user_idx on public.account_discoveries (requested_by, created_at desc);
create index account_discoveries_ws_idx on public.account_discoveries (workspace_id);
comment on table public.account_discoveries is
  'Rilevamento degli account GHL e Meta di un cliente: fase e candidati (solo nome, ID, indirizzo). Scritture solo da RPC.';

alter table public.account_discoveries enable row level security;
create policy "lettura: chi l'ha chiesta o il Capo" on public.account_discoveries for select to authenticated
  using (
    private.role_in(workspace_id) is not null
    and (requested_by = (select auth.uid()) or private.role_in(workspace_id) = 'capo')
  );
revoke all on public.account_discoveries from anon;
grant select on public.account_discoveries to authenticated;
revoke insert, update, delete on public.account_discoveries from authenticated;
grant all on public.account_discoveries to service_role;

-- -----------------------------------------------------------------------------
-- Forma del risultato di un servizio (difesa in profondità: il computer valida già con zod)
-- -----------------------------------------------------------------------------
create function private.discovery_service_valid(p jsonb) returns boolean
language plpgsql immutable
set search_path = ''
as $$
declare
  c jsonb;
begin
  if p is null then
    return true;
  end if;
  if jsonb_typeof(p) <> 'object'
     or jsonb_typeof(p -> 'status') is distinct from 'string'
     or (p ->> 'status') not in ('ok', 'not_connected', 'needs_auth', 'error')
     or jsonb_typeof(p -> 'message') is distinct from 'string'
     or length(p ->> 'message') > 400
     or jsonb_typeof(p -> 'candidates') is distinct from 'array'
     or jsonb_array_length(p -> 'candidates') > 5 then
    return false;
  end if;
  for c in select * from jsonb_array_elements(p -> 'candidates') loop
    if jsonb_typeof(c) <> 'object'
       or jsonb_typeof(c -> 'externalId') is distinct from 'string'
       or (c ->> 'externalId') !~ '^[A-Za-z0-9_-]{1,100}$'
       or jsonb_typeof(c -> 'name') is distinct from 'string'
       or length(c ->> 'name') not between 1 and 200
       or (c ->> 'name') ~ '[[:cntrl:]]'
       or jsonb_typeof(c -> 'score') is distinct from 'number'
       or (c ->> 'score')::numeric not between 0 and 1
       or jsonb_typeof(c -> 'reason') is distinct from 'string'
       or length(c ->> 'reason') > 300
       or (c ? 'url' and jsonb_typeof(c -> 'url') not in ('null', 'string'))
       or (jsonb_typeof(c -> 'url') = 'string' and ((c ->> 'url') !~ '^https?://[^[:space:]<>"@]+$' or length(c ->> 'url') > 300)) then
      return false;
    end if;
  end loop;
  return true;
end;
$$;
revoke all on function private.discovery_service_valid(jsonb) from public, anon;
grant execute on function private.discovery_service_valid(jsonb) to authenticated, service_role;

alter table public.account_discoveries
  add constraint account_discoveries_ghl_valid check (private.discovery_service_valid(ghl)),
  add constraint account_discoveries_meta_valid check (private.discovery_service_valid(meta));

-- -----------------------------------------------------------------------------
-- Chiedere il rilevamento
-- -----------------------------------------------------------------------------
create function public.enqueue_account_discovery(p_workspace_id uuid, p_client_id uuid, p_hints jsonb)
returns public.account_discoveries
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_role public.member_role;
  v_name text;
  v_site text;
  v_kw jsonb := '[]'::jsonb;
  v_hints jsonb;
  v_row public.account_discoveries;
  v_job uuid;
begin
  if v_uid is null then
    raise exception 'accedi per rilevare gli account' using errcode = '42501';
  end if;
  v_role := private.role_in(p_workspace_id);
  if v_role is null or v_role not in ('capo', 'manager') then
    raise exception 'permesso negato: solo il Capo o un Manager rileva gli account di un cliente' using errcode = '42501';
  end if;
  if p_client_id is not null and not (
    exists (select 1 from public.clients c where c.id = p_client_id and c.workspace_id = p_workspace_id)
    and private.can_manage(p_workspace_id, p_client_id)
  ) then
    raise exception 'permesso negato: puoi rilevare gli account solo di un cliente che segui' using errcode = '42501';
  end if;

  -- indizi: nome (obbligatorio), sito e al massimo 5 parole chiave, tutto testo breve senza caratteri di controllo
  if p_hints is null or jsonb_typeof(p_hints) <> 'object' then
    raise exception 'scrivi almeno il nome del cliente' using errcode = '22023';
  end if;
  if jsonb_typeof(p_hints -> 'name') is distinct from 'string' then
    raise exception 'scrivi almeno il nome del cliente' using errcode = '22023';
  end if;
  v_name := btrim(p_hints ->> 'name');
  if length(v_name) not between 1 and 120 or v_name ~ '[[:cntrl:]]' then
    raise exception 'nome del cliente non valido (da 1 a 120 caratteri)' using errcode = '22023';
  end if;
  if jsonb_typeof(p_hints -> 'website') = 'string' then
    v_site := nullif(btrim(p_hints ->> 'website'), '');
    if v_site is not null and (length(v_site) > 300 or v_site !~ '^https?://[^[:space:]<>"]+$') then
      raise exception 'sito non valido: deve iniziare con https://' using errcode = '22023';
    end if;
  elsif p_hints ? 'website' and jsonb_typeof(p_hints -> 'website') <> 'null' then
    raise exception 'sito non valido: deve iniziare con https://' using errcode = '22023';
  end if;
  if p_hints ? 'keywords' and jsonb_typeof(p_hints -> 'keywords') <> 'null' then
    if jsonb_typeof(p_hints -> 'keywords') <> 'array' or jsonb_array_length(p_hints -> 'keywords') > 5
       or exists (
         select 1 from jsonb_array_elements(p_hints -> 'keywords') k
         where jsonb_typeof(k) <> 'string' or length(btrim(k #>> '{}')) not between 1 and 40 or (k #>> '{}') ~ '[[:cntrl:]]'
       ) then
      raise exception 'parole chiave non valide (al massimo 5, da 1 a 40 caratteri)' using errcode = '22023';
    end if;
    select coalesce(jsonb_agg(btrim(k #>> '{}')), '[]'::jsonb) into v_kw from jsonb_array_elements(p_hints -> 'keywords') k;
  end if;
  v_hints := jsonb_build_object('name', v_name, 'website', v_site, 'keywords', v_kw);

  -- una sola ricerca aperta per persona: la nuova ritira la precedente (prima la ricerca, così il trigger del job non
  -- la segna "in errore"); le ricerche vecchie di una settimana si tolgono
  delete from public.account_discoveries where requested_by = v_uid and created_at < now() - interval '7 days';
  update public.account_discoveries
  set phase = 'annullato', cancel_requested_at = now(), finished_at = now(), updated_at = now()
  where requested_by = v_uid and phase in ('in_coda', 'cerco_ghl', 'cerco_meta');
  update public.job_queue set status = 'cancelled', completed_at = now(), lease_until = null
  where kind::text = 'account_discovery' and created_by = v_uid and status in ('queued', 'claimed', 'running');

  insert into public.account_discoveries (workspace_id, client_id, requested_by, hints)
  values (p_workspace_id, p_client_id, v_uid, v_hints)
  returning * into v_row;

  -- il job: solo il computer di chi chiede, con Claude Code; i connettori (GHL, Meta) li verifica il computer stesso
  insert into public.job_queue (workspace_id, client_id, kind, payload, priority, required_capabilities, source,
    dedupe_key, target_user_id, created_by, max_attempts)
  values (p_workspace_id, p_client_id, 'account_discovery', jsonb_build_object('discoveryId', v_row.id), 5,
    array['claude'], 'manual', 'account_discovery:' || v_row.id::text, v_uid, v_uid, 1)
  returning id into v_job;
  update public.account_discoveries set job_id = v_job where id = v_row.id returning * into v_row;
  return v_row;
end;
$$;

-- -----------------------------------------------------------------------------
-- Il computer di chi ha chiesto riporta fase e risultati
-- -----------------------------------------------------------------------------
create function public.report_account_discovery(
  p_id uuid, p_phase text, p_ghl jsonb default null, p_meta jsonb default null, p_error text default null
) returns public.account_discoveries
language plpgsql security definer
set search_path = ''
as $$
declare
  v_row public.account_discoveries;
begin
  select * into v_row from public.account_discoveries where id = p_id for update;
  if not found or v_row.requested_by is distinct from auth.uid() or private.role_in(v_row.workspace_id) is null then
    raise exception 'permesso negato: riporta il risultato solo il computer di chi ha chiesto la ricerca' using errcode = '42501';
  end if;
  if v_row.phase not in ('in_coda', 'cerco_ghl', 'cerco_meta') then
    raise exception 'ricerca già chiusa (%)', v_row.phase using errcode = '55000';
  end if;
  if p_phase not in ('cerco_ghl', 'cerco_meta', 'fatto', 'errore') then
    raise exception 'fase non valida' using errcode = '22023';
  end if;
  if not private.discovery_service_valid(p_ghl) or not private.discovery_service_valid(p_meta) then
    raise exception 'risultato non valido' using errcode = '22023';
  end if;
  if p_error is not null and length(p_error) > 400 then
    p_error := left(p_error, 400);
  end if;
  update public.account_discoveries
  set phase = p_phase,
      ghl = coalesce(p_ghl, ghl),
      meta = coalesce(p_meta, meta),
      error = case when p_phase = 'errore' then coalesce(p_error, 'La ricerca non è riuscita.') else null end,
      finished_at = case when p_phase in ('fatto', 'errore') then now() else null end,
      updated_at = now()
  where id = p_id
  returning * into v_row;
  return v_row;
end;
$$;

-- -----------------------------------------------------------------------------
-- Annullare
-- -----------------------------------------------------------------------------
create function public.cancel_account_discovery(p_id uuid) returns public.account_discoveries
language plpgsql security definer
set search_path = ''
as $$
declare
  v_row public.account_discoveries;
begin
  select * into v_row from public.account_discoveries where id = p_id for update;
  if not found or v_row.requested_by is distinct from auth.uid() or private.role_in(v_row.workspace_id) is null then
    raise exception 'permesso negato: annulla la ricerca solo chi l''ha chiesta' using errcode = '42501';
  end if;
  if v_row.phase in ('in_coda', 'cerco_ghl', 'cerco_meta') then
    update public.account_discoveries
    set phase = 'annullato', cancel_requested_at = now(), finished_at = now(), updated_at = now()
    where id = p_id returning * into v_row;
    update public.job_queue set status = 'cancelled', completed_at = now(), lease_until = null
    where id = v_row.job_id and status in ('queued', 'claimed', 'running');
  end if;
  return v_row;
end;
$$;

-- -----------------------------------------------------------------------------
-- Un job che muore non lascia la ricerca aperta per sempre
-- -----------------------------------------------------------------------------
create function private.account_discovery_job_ended() returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  -- (il tipo si confronta come testo: il valore nasce in una migrazione precedente, vedi 20261220002300)
  if new.kind::text <> 'account_discovery' then
    return new;
  end if;
  update public.account_discoveries
  set phase = 'errore',
      error = 'Il tuo computer HQ non ha risposto: accendilo (l''icona vicino all''orologio) e riprova.',
      finished_at = now(), updated_at = now()
  where job_id = new.id and phase in ('in_coda', 'cerco_ghl', 'cerco_meta');
  return new;
end;
$$;
create trigger account_discovery_job_ended after update of status on public.job_queue
  for each row
  when (new.status in ('failed', 'cancelled') and old.status is distinct from new.status)
  execute function private.account_discovery_job_ended();
revoke all on function private.account_discovery_job_ended() from public, anon;

-- -----------------------------------------------------------------------------
-- Collegare un account a un cliente già creato
-- -----------------------------------------------------------------------------
create function public.link_client_account(
  p_client_id uuid, p_service text, p_kind text, p_external_id text, p_label text default null
) returns public.client_accounts
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_client public.clients;
  v_row public.client_accounts;
  v_actor text;
  v_label text := nullif(btrim(coalesce(p_label, '')), '');
begin
  if v_uid is null then
    raise exception 'accedi per collegare un account' using errcode = '42501';
  end if;
  select * into v_client from public.clients c where c.id = p_client_id;
  if not found or not private.can_manage(v_client.workspace_id, p_client_id) then
    raise exception 'permesso negato: collega gli account solo il Capo o il Manager del cliente' using errcode = '42501';
  end if;
  if not private.client_account_valid(p_service, p_kind, p_external_id) or p_service not in ('ghl', 'meta-ads') then
    raise exception 'account non ammesso o id non valido: %/%', coalesce(p_service, '?'), coalesce(p_kind, '?')
      using errcode = '22023';
  end if;
  if v_label is not null and (length(v_label) > 120 or v_label ~ '[[:cntrl:]]') then
    raise exception 'nome dell''account non valido (massimo 120 caratteri)' using errcode = '22023';
  end if;
  select * into v_row from public.client_accounts a
  where a.client_id = p_client_id and a.service = p_service and a.kind = p_kind and lower(a.external_id) = lower(p_external_id);
  if found then
    return v_row;
  end if;
  if p_service = 'ghl' and p_kind = 'location' and exists (
    select 1 from public.client_accounts a where a.client_id = p_client_id and a.service = 'ghl' and a.kind = 'location'
  ) then
    raise exception 'questo cliente ha già una Location GoHighLevel collegata' using errcode = '55000';
  end if;
  -- (se la risorsa è di un altro cliente, il trigger `client_accounts_resource_guard` dà l'errore leggibile senza dire di chi)
  insert into public.client_accounts (workspace_id, client_id, service, kind, external_id, label)
  values (v_client.workspace_id, p_client_id, p_service, p_kind, p_external_id, v_label)
  returning * into v_row;
  select m.display_name into v_actor from public.members m
  where m.workspace_id = v_client.workspace_id and m.user_id = v_uid;
  insert into public.activity_feed (workspace_id, client_id, actor_type, actor_user_id, type, summary, subject_type, subject_id, payload)
  values (
    v_client.workspace_id, p_client_id, 'person', v_uid, 'client.account_linked',
    format('%s ha collegato %s a %s', coalesce(v_actor, 'Qualcuno'),
      case when p_service = 'ghl' then 'la Location GoHighLevel' else 'l''account Meta' end, v_client.name),
    'client', p_client_id::text, jsonb_build_object('service', p_service, 'kind', p_kind)
  );
  return v_row;
end;
$$;

revoke all on function public.enqueue_account_discovery(uuid, uuid, jsonb) from public, anon;
revoke all on function public.report_account_discovery(uuid, text, jsonb, jsonb, text) from public, anon;
revoke all on function public.cancel_account_discovery(uuid) from public, anon;
revoke all on function public.link_client_account(uuid, text, text, text, text) from public, anon;
grant execute on function public.enqueue_account_discovery(uuid, uuid, jsonb) to authenticated;
grant execute on function public.report_account_discovery(uuid, text, jsonb, jsonb, text) to authenticated;
grant execute on function public.cancel_account_discovery(uuid) to authenticated;
grant execute on function public.link_client_account(uuid, text, text, text, text) to authenticated;
