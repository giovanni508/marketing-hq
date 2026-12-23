-- =============================================================================
-- HQ Lab · Gli account social del pianificatore di GoHighLevel e l'utente dei post (decisione 563)
--
-- Per programmare un post dopo l'ok (decisione 562) servono la pagina Facebook, l'account Instagram e l'utente di
-- GoHighLevel del cliente. HQ li cerca dentro la Location già agganciata, con il computer di chi lo chiede:
--   * `client_accounts`: tre tipi nuovi, `ghl/facebook`, `ghl/instagram` e `ghl/user`, uno solo per tipo e cliente.
--     Pagina e Instagram restano di un cliente solo; lo stesso utente vale per più clienti (chi lavora in agenzia);
--   * `link_client_account`: accetta i tre tipi solo se il cliente ha la sua Location; sceglierne un altro sostituisce
--     quello di prima, e nelle attività resta chi lo ha cambiato;
--   * `account_discoveries`: `kind` = 'social', con la Location in cui si cerca e il risultato (id, nome, ruolo; mai
--     email o telefoni);
--   * `enqueue_social_discovery`: mette in coda la ricerca (Capo o Manager del cliente).
-- Le righe esistenti restano valide: le ricerche già fatte sono di tipo 'account'.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Account agganciati al cliente
-- -----------------------------------------------------------------------------
create or replace function private.client_account_valid(p_service text, p_kind text, p_external_id text) returns boolean
language sql immutable
set search_path = ''
as $$
  select case
    when (p_service, p_kind) in (
        ('ghl', 'location'), ('ghl', 'facebook'), ('ghl', 'instagram'), ('ghl', 'user'),
        ('meta-ads', 'ad_account'), ('meta-ads', 'page'), ('meta-ads', 'instagram')
      )
      then p_external_id ~ '^[A-Za-z0-9_-]{1,100}$'
    when (p_service, p_kind) = ('web', 'domain')
      then p_external_id ~ '^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$' and length(p_external_id) <= 253
    when (p_service, p_kind) = ('dropbox', 'folder')
      then p_external_id ~ '^/[^[:cntrl:]]+$'
        and length(p_external_id) <= 500
        and p_external_id = lower(p_external_id)
        and p_external_id !~ '(^|/)\.\.?(/|$)'
        and p_external_id !~ '//'
        and p_external_id !~ '/$'
    else false
  end;
$$;

-- l'utente di GoHighLevel è una persona dell'agenzia: può programmare i post di più clienti
drop index public.client_accounts_resource_uniq;
create unique index client_accounts_resource_uniq on public.client_accounts (service, kind, lower(external_id))
  where not (service = 'ghl' and kind = 'user');
create unique index client_accounts_social_uniq on public.client_accounts (client_id, kind)
  where service = 'ghl' and kind in ('facebook', 'instagram', 'user');

create or replace function private.resource_taken_message(p_service text, p_kind text) returns text
language sql immutable
set search_path = ''
as $$
  select case
    when p_service = 'drive' or (p_service = 'dropbox' and p_kind = 'folder') then 'Questa cartella è già collegata'
    when p_service = 'ghl' and p_kind = 'facebook' then 'Questa pagina Facebook è già collegata'
    when p_service = 'ghl' and p_kind = 'instagram' then 'Questo account Instagram è già collegato'
    when p_service = 'ghl' then 'Questa Location è già collegata'
    when p_service = 'meta-ads' then 'Questo account Meta è già collegato'
    when p_service = 'web' then 'Questo dominio è già collegato'
    else 'Questo account è già collegato'
  end || ' a un''altra agenzia o a un altro cliente';
$$;

create or replace function private.client_account_resource_guard() returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  -- i percorsi Dropbox si salvano minuscoli (come li restituisce Dropbox in `path_lower`)
  if new.service = 'dropbox' and new.kind = 'folder' then
    new.external_id := lower(btrim(new.external_id));
  end if;
  if not (new.service = 'ghl' and new.kind = 'user') and exists (
    select 1 from public.client_accounts a
    where a.service = new.service and a.kind = new.kind and lower(a.external_id) = lower(new.external_id)
      and a.client_id <> new.client_id
  ) then
    raise exception '%', private.resource_taken_message(new.service, new.kind) using errcode = '23505';
  end if;
  -- Dropbox: nemmeno dentro o sopra la cartella di un cliente di un'altra agenzia
  if new.service = 'dropbox' and new.kind = 'folder' and exists (
    select 1 from public.client_accounts a
    where a.service = 'dropbox' and a.kind = 'folder' and a.workspace_id <> new.workspace_id
      and (
        lower(a.external_id) like lower(new.external_id) || '/%'
        or lower(new.external_id) like lower(a.external_id) || '/%'
      )
  ) then
    raise exception '%', private.resource_taken_message('dropbox', 'folder') using errcode = '23505';
  end if;
  return new;
end;
$$;

create or replace function public.link_client_account(
  p_client_id uuid, p_service text, p_kind text, p_external_id text, p_label text default null
) returns public.client_accounts
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_client public.clients;
  v_row public.client_accounts;
  v_old public.client_accounts;
  v_actor text;
  v_label text := nullif(btrim(coalesce(p_label, '')), '');
  v_social boolean := p_service = 'ghl' and p_kind in ('facebook', 'instagram', 'user');
  v_thing text;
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
  if v_social then
    -- due scelte insieme per lo stesso cliente: si mettono in fila, vale l'ultima
    perform 1 from public.clients c where c.id = p_client_id for no key update;
    if not exists (
      select 1 from public.client_accounts a where a.client_id = p_client_id and a.service = 'ghl' and a.kind = 'location'
    ) then
      raise exception 'prima collega la Location GoHighLevel di questo cliente' using errcode = '55000';
    end if;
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
  if v_social then
    select * into v_old from public.client_accounts a
    where a.client_id = p_client_id and a.service = 'ghl' and a.kind = p_kind;
  end if;
  -- (se la risorsa è di un altro cliente, il trigger `client_accounts_resource_guard` dà l'errore leggibile senza dire di chi)
  if v_old.id is not null then
    update public.client_accounts set external_id = p_external_id, label = v_label
    where id = v_old.id returning * into v_row;
  else
    insert into public.client_accounts (workspace_id, client_id, service, kind, external_id, label)
    values (v_client.workspace_id, p_client_id, p_service, p_kind, p_external_id, v_label)
    returning * into v_row;
  end if;
  select m.display_name into v_actor from public.members m
  where m.workspace_id = v_client.workspace_id and m.user_id = v_uid;
  v_thing := case
    when p_service = 'ghl' and p_kind = 'facebook' then 'la pagina Facebook'
    when p_service = 'ghl' and p_kind = 'instagram' then 'l''account Instagram'
    when p_service = 'ghl' and p_kind = 'user' then 'l''utente GoHighLevel dei post'
    when p_service = 'ghl' then 'la Location GoHighLevel'
    else 'l''account Meta'
  end;
  insert into public.activity_feed (workspace_id, client_id, actor_type, actor_user_id, type, summary, subject_type, subject_id, payload)
  values (
    v_client.workspace_id, p_client_id, 'person', v_uid, 'client.account_linked',
    case when v_old.id is not null
      then format('%s ha cambiato %s di %s', coalesce(v_actor, 'Qualcuno'), v_thing, v_client.name)
      else format('%s ha collegato %s a %s', coalesce(v_actor, 'Qualcuno'), v_thing, v_client.name)
    end,
    'client', p_client_id::text,
    jsonb_build_object('service', p_service, 'kind', p_kind)
      || case when v_social then jsonb_build_object('externalId', p_external_id) else '{}'::jsonb end
      || case when v_old.id is not null then jsonb_build_object('previousExternalId', v_old.external_id) else '{}'::jsonb end
  );
  return v_row;
end;
$$;

-- -----------------------------------------------------------------------------
-- La ricerca
-- -----------------------------------------------------------------------------
-- Forma del risultato: solo le chiavi note, nessun indirizzo email. Il computer riduce e valida già (decisione 563).
create function private.discovery_social_valid(p jsonb) returns boolean
language plpgsql immutable
set search_path = ''
as $$
declare
  k text;
  r jsonb;
  c jsonb;
begin
  if p is null then
    return true;
  end if;
  if jsonb_typeof(p) <> 'object' or (select count(*) from jsonb_object_keys(p)) <> 3
     or not (p ?& array['facebook', 'instagram', 'user'])
     or p::text ~ '[^[:space:]"@]@[^[:space:]"@]+\.[A-Za-z]{2,}' then
    return false;
  end if;
  for k, r in select * from jsonb_each(p) loop
    if jsonb_typeof(r) <> 'object'
       or exists (select 1 from jsonb_object_keys(r) x where x not in ('status', 'message', 'candidates', 'linkedId'))
       or jsonb_typeof(r -> 'status') is distinct from 'string'
       or (r ->> 'status') not in ('ok', 'not_connected', 'needs_auth', 'error')
       or jsonb_typeof(r -> 'message') is distinct from 'string'
       or length(r ->> 'message') > 400
       or jsonb_typeof(r -> 'candidates') is distinct from 'array'
       or jsonb_array_length(r -> 'candidates') > 20
       or not (r ? 'linkedId')
       or jsonb_typeof(r -> 'linkedId') not in ('null', 'string')
       or (jsonb_typeof(r -> 'linkedId') = 'string' and (r ->> 'linkedId') !~ '^[A-Za-z0-9_-]{1,100}$') then
      return false;
    end if;
    for c in select * from jsonb_array_elements(r -> 'candidates') loop
      if jsonb_typeof(c) <> 'object' then
        return false;
      end if;
      if exists (select 1 from jsonb_object_keys(c) x where x not in ('externalId', 'name', 'note', 'usable'))
         or jsonb_typeof(c -> 'externalId') is distinct from 'string'
         or (c ->> 'externalId') !~ '^[A-Za-z0-9_-]{1,100}$'
         or jsonb_typeof(c -> 'name') is distinct from 'string'
         or length(c ->> 'name') not between 1 and 200
         or (c ->> 'name') ~ '[[:cntrl:]]'
         or jsonb_typeof(c -> 'usable') is distinct from 'boolean'
         or not (c ? 'note')
         or jsonb_typeof(c -> 'note') not in ('null', 'string')
         or length(c ->> 'note') > 200 then
        return false;
      end if;
    end loop;
  end loop;
  return true;
end;
$$;
-- la usano solo le RPC, che girano con i permessi del proprietario
revoke all on function private.discovery_social_valid(jsonb) from public, anon, authenticated;
grant execute on function private.discovery_social_valid(jsonb) to service_role;

alter table public.account_discoveries drop constraint account_discoveries_phase_check;
alter table public.account_discoveries
  add column kind text not null default 'account' check (kind in ('account', 'social')),
  add column location_id text check (location_id is null or location_id ~ '^[A-Za-z0-9_-]{1,100}$'),
  add column social jsonb,
  add constraint account_discoveries_phase_check
    check (phase in ('in_coda', 'cerco_ghl', 'cerco_meta', 'cerco_social', 'fatto', 'errore', 'annullato')),
  add constraint account_discoveries_social_valid check (private.discovery_social_valid(social)),
  add constraint account_discoveries_kind_shape check (
    case when kind = 'social'
      then client_id is not null and location_id is not null and ghl is null and meta is null
        and phase not in ('cerco_ghl', 'cerco_meta')
      else location_id is null and social is null and phase <> 'cerco_social'
    end
  );
create index account_discoveries_client_idx on public.account_discoveries (client_id, created_at desc)
  where kind = 'social';
comment on table public.account_discoveries is
  'Ricerca degli account di un cliente. `account`: Location GHL e account Meta (nome, ID, indirizzo). `social`: pagina, Instagram e utente del pianificatore di GoHighLevel (nome, ID, ruolo). Scritture solo da RPC.';

create function public.enqueue_social_discovery(p_client_id uuid) returns public.account_discoveries
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_client public.clients;
  v_location text;
  v_row public.account_discoveries;
  v_job uuid;
begin
  if v_uid is null then
    raise exception 'accedi per cercare gli account social' using errcode = '42501';
  end if;
  select * into v_client from public.clients c where c.id = p_client_id;
  if not found or not private.can_manage(v_client.workspace_id, p_client_id) then
    raise exception 'permesso negato: cerca gli account social solo il Capo o il Manager del cliente' using errcode = '42501';
  end if;
  -- due richieste insieme per lo stesso cliente: la seconda trova la prima
  perform 1 from public.clients c where c.id = p_client_id for no key update;
  select a.external_id into v_location from public.client_accounts a
  where a.client_id = p_client_id and a.service = 'ghl' and a.kind = 'location'
  order by a.created_at limit 1;
  if v_location is null then
    raise exception 'prima collega la Location GoHighLevel di questo cliente' using errcode = '55000';
  end if;

  delete from public.account_discoveries
  where requested_by = v_uid and kind = 'social' and created_at < now() - interval '7 days';
  -- una ricerca già in corso basta; se il suo lavoro è finito senza un esito, si chiude e si rifà
  select d.* into v_row from public.account_discoveries d
  join public.job_queue j on j.id = d.job_id and j.status in ('queued', 'claimed', 'running')
  where d.requested_by = v_uid and d.client_id = p_client_id and d.kind = 'social' and d.location_id = v_location
    and d.phase in ('in_coda', 'cerco_social')
  order by d.created_at desc limit 1;
  if found then
    return v_row;
  end if;
  with chiuse as (
    update public.account_discoveries
    set phase = 'annullato', cancel_requested_at = now(), finished_at = now(), updated_at = now()
    where requested_by = v_uid and client_id = p_client_id and kind = 'social' and phase in ('in_coda', 'cerco_social')
    returning job_id
  )
  update public.job_queue set status = 'cancelled', completed_at = now(), lease_until = null
  where id in (select job_id from chiuse) and status in ('queued', 'claimed', 'running');

  insert into public.account_discoveries (workspace_id, client_id, requested_by, kind, location_id, hints)
  values (v_client.workspace_id, p_client_id, v_uid, 'social', v_location, jsonb_build_object(
    'name', coalesce(nullif(btrim(left(regexp_replace(v_client.name, '[[:cntrl:]]', ' ', 'g'), 120)), ''), 'Cliente'),
    'website', null, 'keywords', '[]'::jsonb))
  returning * into v_row;
  insert into public.job_queue (workspace_id, client_id, kind, payload, priority, required_capabilities, source,
    dedupe_key, target_user_id, created_by, max_attempts)
  values (v_client.workspace_id, p_client_id, 'account_discovery', jsonb_build_object('discoveryId', v_row.id), 5,
    array['claude'], 'manual', 'account_discovery:' || v_row.id::text, v_uid, v_uid, 1)
  returning id into v_job;
  update public.account_discoveries set job_id = v_job where id = v_row.id returning * into v_row;
  return v_row;
end;
$$;
revoke all on function public.enqueue_social_discovery(uuid) from public, anon;
grant execute on function public.enqueue_social_discovery(uuid) to authenticated;

create or replace function public.enqueue_account_discovery(p_workspace_id uuid, p_client_id uuid, p_hints jsonb)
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
  -- la segna "in errore"); le ricerche vecchie di una settimana si tolgono. Quelle social sono un'altra cosa e restano.
  delete from public.account_discoveries
  where requested_by = v_uid and kind = 'account' and created_at < now() - interval '7 days';
  update public.account_discoveries
  set phase = 'annullato', cancel_requested_at = now(), finished_at = now(), updated_at = now()
  where requested_by = v_uid and kind = 'account' and phase in ('in_coda', 'cerco_ghl', 'cerco_meta');
  update public.job_queue j set status = 'cancelled', completed_at = now(), lease_until = null
  where j.kind::text = 'account_discovery' and j.created_by = v_uid and j.status in ('queued', 'claimed', 'running')
    and not exists (select 1 from public.account_discoveries d where d.job_id = j.id and d.kind = 'social');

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

-- un parametro in più: si toglie e si rifà, mai due funzioni con lo stesso nome
drop function public.report_account_discovery(uuid, text, jsonb, jsonb, text);
create function public.report_account_discovery(
  p_id uuid, p_phase text, p_ghl jsonb default null, p_meta jsonb default null, p_error text default null,
  p_social jsonb default null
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
  if v_row.phase not in ('in_coda', 'cerco_ghl', 'cerco_meta', 'cerco_social') then
    raise exception 'ricerca già chiusa (%)', v_row.phase using errcode = '55000';
  end if;
  -- un computer con HQ vecchio non conosce questa ricerca e cercherebbe altro: si chiude dicendo cosa fare
  if v_row.kind = 'social' and p_phase in ('cerco_ghl', 'cerco_meta') then
    p_phase := 'errore';
    p_error := 'HQ sul tuo computer non è aggiornato: aggiornalo, poi riprova.';
    p_ghl := null;
    p_meta := null;
  end if;
  if p_phase is null
     or p_phase not in ('cerco_ghl', 'cerco_meta', 'cerco_social', 'fatto', 'errore')
     or (v_row.kind <> 'social' and p_phase = 'cerco_social') then
    raise exception 'fase non valida' using errcode = '22023';
  end if;
  if not private.discovery_service_valid(p_ghl) or not private.discovery_service_valid(p_meta)
     or not private.discovery_social_valid(p_social)
     or (v_row.kind = 'social' and (p_ghl is not null or p_meta is not null))
     or (v_row.kind = 'social' and p_phase = 'fatto' and coalesce(p_social, v_row.social) is null)
     or (v_row.kind <> 'social' and p_social is not null) then
    raise exception 'risultato non valido' using errcode = '22023';
  end if;
  if p_error is not null and length(p_error) > 400 then
    p_error := left(p_error, 400);
  end if;
  update public.account_discoveries
  set phase = p_phase,
      ghl = coalesce(p_ghl, ghl),
      meta = coalesce(p_meta, meta),
      social = coalesce(p_social, social),
      error = case when p_phase = 'errore' then coalesce(p_error, 'La ricerca non è riuscita.') else null end,
      finished_at = case when p_phase in ('fatto', 'errore') then now() else null end,
      updated_at = now()
  where id = p_id
  returning * into v_row;
  return v_row;
end;
$$;
revoke all on function public.report_account_discovery(uuid, text, jsonb, jsonb, text, jsonb) from public, anon;
grant execute on function public.report_account_discovery(uuid, text, jsonb, jsonb, text, jsonb) to authenticated;

create or replace function public.cancel_account_discovery(p_id uuid) returns public.account_discoveries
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
  if v_row.phase in ('in_coda', 'cerco_ghl', 'cerco_meta', 'cerco_social') then
    update public.account_discoveries
    set phase = 'annullato', cancel_requested_at = now(), finished_at = now(), updated_at = now()
    where id = p_id returning * into v_row;
    update public.job_queue set status = 'cancelled', completed_at = now(), lease_until = null
    where id = v_row.job_id and status in ('queued', 'claimed', 'running');
  end if;
  return v_row;
end;
$$;

create or replace function private.account_discovery_job_ended() returns trigger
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
  where job_id = new.id and phase in ('in_coda', 'cerco_ghl', 'cerco_meta', 'cerco_social');
  return new;
end;
$$;
