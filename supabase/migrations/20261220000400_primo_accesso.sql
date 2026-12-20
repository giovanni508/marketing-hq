-- =============================================================================
-- HQ Lab · Produzione · Primo accesso, inviti, opzioni degli agenti, tempo reale, pulizie programmate
-- (docs/PRODUZIONE.md §2 e §5, decisioni 218-219, 223, 226, 233)
--
-- 1. Super admin di piattaforma (`private.platform_admins`): ruolo SEPARATO dai ruoli del workspace, assegnato solo
--    dall'SQL editor (`insert into private.platform_admins (user_id) select id from auth.users where email = '…'`), mai
--    dall'app: nessuna policy, nessun privilegio per `authenticated`. Solo lui crea agenzie (workspace).
-- 2. `create_workspace`: il super admin crea un workspace e ne diventa Capo (le sue agenzie). Per un'agenzia di altri:
--    `platform_create_workspace` (migrazione 20261220000800), che invita il primo Capo senza farne membro il super admin.
--    Impostazioni, settori e righe degli agenti arrivano dal catalogo che il server passa (`buildWorkspaceCatalog`): senza
--    righe `agents` il trigger dei toggle non accenderebbe nulla sui clienti nuovi.
-- 3. Inviti: il Capo scrive email e ruolo; chi entra con quella email (verificata) diventa membro alla prima visita
--    (`accept_workspace_invites`). Nessuna email parte da qui e nessuna chiave service-role serve.
-- 4. `agent_options`: le opzioni degli agenti salvate dalla UI per workspace (in simulazione stavano in un file del
--    computer; su Vercel non c'è disco).
-- 5. Tempo reale: tabelle che la UI deve vedere cambiare senza un server in ascolto (postgres_changes con le RLS).
-- 6. pg_cron (solo dove esiste, cioè su Supabase): chiusura dei job che nessun computer prende.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Super admin di piattaforma ed email verificata
-- -----------------------------------------------------------------------------
create table private.platform_admins (
  user_id uuid primary key references auth.users (id) on delete cascade,
  note text check (note is null or length(note) <= 200),
  created_at timestamptz not null default now()
);
comment on table private.platform_admins is
  'Super admin della piattaforma (crea e sospende le agenzie). Si scrive solo dall''SQL editor, mai dall''app.';
revoke all on private.platform_admins from public, anon, authenticated;

create function private.is_platform_admin() returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (select 1 from private.platform_admins a where a.user_id = (select auth.uid()));
$$;

-- Email della sessione, solo se verificata da Supabase Auth (link magico confermato o Google).
create function private.my_verified_email() returns text
language sql stable security definer
set search_path = ''
as $$
  select lower(u.email) from auth.users u
  where u.id = (select auth.uid()) and u.email_confirmed_at is not null and u.email is not null;
$$;

-- -----------------------------------------------------------------------------
-- 2. Nascita di un workspace (condivisa da create_workspace e platform_create_workspace)
-- -----------------------------------------------------------------------------
create function private.provision_workspace(p_name text, p_slug text, p_catalog jsonb, p_actor uuid)
returns public.workspaces
language plpgsql security definer
set search_path = ''
as $$
declare
  v_name text := btrim(coalesce(p_name, ''));
  v_ws public.workspaces;
  v_s jsonb;
begin
  if length(v_name) < 1 or length(v_name) > 80 or v_name ~ '[[:cntrl:]]' then
    raise exception 'nome del workspace non valido (da 1 a 80 caratteri)' using errcode = '22023';
  end if;
  if p_slug is null or p_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$' or length(p_slug) > 40 then
    raise exception 'indirizzo del workspace non valido: solo lettere minuscole, numeri e trattini' using errcode = '22023';
  end if;
  if exists (select 1 from public.workspaces w where w.slug = p_slug) then
    raise exception 'esiste già un workspace con l''indirizzo %', p_slug using errcode = '23505';
  end if;
  if p_catalog is null or jsonb_typeof(p_catalog) <> 'object'
     or jsonb_typeof(p_catalog -> 'agents') <> 'array'
     or jsonb_typeof(p_catalog -> 'sectors') <> 'array'
     or jsonb_typeof(p_catalog -> 'folderTemplate') <> 'object'
     or jsonb_array_length(p_catalog -> 'agents') > 200
     or jsonb_array_length(p_catalog -> 'sectors') > 500 then
    raise exception 'catalogo non valido: servono agents, sectors e folderTemplate' using errcode = '22023';
  end if;

  insert into public.workspaces (slug, name) values (p_slug, v_name) returning * into v_ws;
  insert into public.workspace_settings (workspace_id, folder_template)
  values (v_ws.id, p_catalog -> 'folderTemplate');

  -- settori: prima le radici, poi i figli (per slug del padre)
  insert into public.sectors (workspace_id, slug, name)
  select v_ws.id, s ->> 'slug', s ->> 'name'
  from jsonb_array_elements(p_catalog -> 'sectors') s
  where coalesce(s ->> 'parentSlug', '') = '';
  for v_s in select * from jsonb_array_elements(p_catalog -> 'sectors') loop
    if coalesce(v_s ->> 'parentSlug', '') <> '' then
      insert into public.sectors (workspace_id, slug, name, parent_id)
      select v_ws.id, v_s ->> 'slug', v_s ->> 'name', p.id
      from public.sectors p
      where p.workspace_id = v_ws.id and p.slug = v_s ->> 'parentSlug';
      if not found then
        raise exception 'settore padre % non trovato nel catalogo', v_s ->> 'parentSlug' using errcode = '22023';
      end if;
    end if;
  end loop;

  insert into public.agents (workspace_id, slug, name, role, color, station, version, phase1, enabled)
  select v_ws.id, a ->> 'slug', a ->> 'name', a ->> 'role', a ->> 'color', a ->> 'station', '0.0.0',
    (a ->> 'phase1')::public.phase1_status, true
  from jsonb_array_elements(p_catalog -> 'agents') a;

  insert into public.activity_feed (workspace_id, actor_type, actor_user_id, type, summary, subject_type, subject_id, payload)
  values (v_ws.id, 'system', null, 'workspace.created', format('Workspace %s creato', v_ws.name),
    'workspace', v_ws.id::text, jsonb_build_object('by', p_actor));
  return v_ws;
end;
$$;

-- Il super admin crea un workspace e ne diventa Capo (le sue agenzie).
create function public.create_workspace(
  p_name text,
  p_slug text,
  p_display_name text,
  p_catalog jsonb
) returns public.workspaces
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_email text := private.my_verified_email();
  v_display text := btrim(coalesce(p_display_name, ''));
  v_ws public.workspaces;
begin
  if v_uid is null then
    raise exception 'accedi per creare un workspace' using errcode = '42501';
  end if;
  if v_email is null then
    raise exception 'email non verificata: entra con il link via email o con Google' using errcode = '42501';
  end if;
  if not private.is_platform_admin() then
    raise exception 'permesso negato: le agenzie le crea solo il gestore della piattaforma' using errcode = '42501';
  end if;
  if length(v_display) < 1 or length(v_display) > 80 or v_display ~ '[[:cntrl:]]' then
    raise exception 'nome della persona non valido (da 1 a 80 caratteri)' using errcode = '22023';
  end if;
  v_ws := private.provision_workspace(p_name, p_slug, p_catalog, v_uid);
  insert into public.members (workspace_id, user_id, role, display_name, email)
  values (v_ws.id, v_uid, 'capo', v_display, v_email);
  return v_ws;
end;
$$;

-- -----------------------------------------------------------------------------
-- 3. Inviti
-- -----------------------------------------------------------------------------
create table public.workspace_invites (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  email text not null check (
    email = lower(email) and length(email) <= 254 and email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'
  ),
  role public.member_role not null default 'operatore',
  display_name text check (display_name is null or (length(btrim(display_name)) between 1 and 80 and display_name !~ '[[:cntrl:]]')),
  invited_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '14 days',
  accepted_at timestamptz,
  accepted_by uuid references auth.users (id) on delete set null,
  check ((accepted_at is null) = (accepted_by is null))
);
create unique index workspace_invites_pending_idx on public.workspace_invites (workspace_id, email) where accepted_at is null;
create index workspace_invites_email_idx on public.workspace_invites (email) where accepted_at is null;
comment on table public.workspace_invites is
  'Inviti del Capo: chi entra con questa email (verificata) diventa membro con questo ruolo alla prima visita.';

alter table public.workspace_invites enable row level security;
create policy "lettura: capo" on public.workspace_invites for select to authenticated
  using (private.has_role(workspace_id, 'capo'));
create policy "inserimento: capo" on public.workspace_invites for insert to authenticated
  with check (private.has_role(workspace_id, 'capo'));
create policy "eliminazione: capo" on public.workspace_invites for delete to authenticated
  using (private.has_role(workspace_id, 'capo'));
-- nessuna policy di UPDATE: l'accettazione passa solo da accept_workspace_invites

create function private.workspace_invites_guard() returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  new.email := lower(btrim(new.email));
  new.invited_by := auth.uid();
  new.accepted_at := null;
  new.accepted_by := null;
  new.created_at := now();
  if new.expires_at is null or new.expires_at > now() + interval '30 days' or new.expires_at <= now() then
    new.expires_at := now() + interval '14 days';
  end if;
  if exists (select 1 from public.members m where m.workspace_id = new.workspace_id and lower(m.email) = new.email) then
    raise exception 'questa persona è già nel workspace' using errcode = '23505';
  end if;
  return new;
end;
$$;
create trigger workspace_invites_guard before insert on public.workspace_invites
  for each row execute function private.workspace_invites_guard();

-- Alla prima visita (e a ogni accesso: costa una query) la persona entra nei workspace che l'hanno invitata.
create function public.accept_workspace_invites() returns setof public.members
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_email text := private.my_verified_email();
  v_meta jsonb;
  i public.workspace_invites;
  m public.members;
begin
  if v_uid is null or v_email is null then
    return;
  end if;
  select u.raw_user_meta_data into v_meta from auth.users u where u.id = v_uid;
  for i in
    select * from public.workspace_invites w
    where w.email = v_email and w.accepted_at is null and w.expires_at > now()
    order by w.created_at
    for update
  loop
    insert into public.members (workspace_id, user_id, role, display_name, email)
    values (
      i.workspace_id, v_uid, i.role,
      left(coalesce(
        nullif(btrim(i.display_name), ''),
        nullif(btrim(v_meta ->> 'full_name'), ''),
        nullif(btrim(v_meta ->> 'name'), ''),
        split_part(v_email, '@', 1)
      ), 80),
      v_email
    )
    on conflict (workspace_id, user_id) do nothing
    returning * into m;
    update public.workspace_invites set accepted_at = now(), accepted_by = v_uid where id = i.id;
    if m.id is not null then
      insert into public.activity_feed (workspace_id, actor_type, actor_user_id, type, summary, subject_type, subject_id, payload)
      values (i.workspace_id, 'person', v_uid, 'member.joined',
        format('%s è entrato nel workspace come %s', m.display_name, m.role), 'member', v_uid::text,
        jsonb_build_object('role', m.role));
      return next m;
    end if;
  end loop;
end;
$$;

-- -----------------------------------------------------------------------------
-- 4. Opzioni degli agenti per workspace
-- -----------------------------------------------------------------------------
create table public.agent_options (
  workspace_id uuid not null,
  agent_slug text not null,
  options jsonb not null default '{}'::jsonb check (jsonb_typeof(options) = 'object' and octet_length(options::text) <= 32768),
  updated_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (workspace_id, agent_slug),
  foreign key (workspace_id, agent_slug) references public.agents (workspace_id, slug) on delete cascade
);
comment on table public.agent_options is 'Opzioni degli agenti salvate dalla UI (Postazione agente), per workspace.';
alter table public.agent_options enable row level security;
create policy "lettura: membri del workspace" on public.agent_options for select to authenticated
  using (workspace_id in (select private.my_workspace_ids()));
create policy "inserimento: chi opera" on public.agent_options for insert to authenticated
  with check (private.has_role(workspace_id, 'capo', 'manager', 'operatore'));
create policy "modifica: chi opera" on public.agent_options for update to authenticated
  using (private.has_role(workspace_id, 'capo', 'manager', 'operatore'))
  with check (private.has_role(workspace_id, 'capo', 'manager', 'operatore'));

create function private.agent_options_stamp() returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  new.updated_at := now();
  if auth.uid() is not null then
    new.updated_by := auth.uid();
  end if;
  return new;
end;
$$;
create trigger agent_options_stamp before insert or update on public.agent_options
  for each row execute function private.agent_options_stamp();

-- -----------------------------------------------------------------------------
-- Privilegi
-- -----------------------------------------------------------------------------
revoke all on public.workspace_invites, public.agent_options from anon;
grant select, insert, update, delete on public.workspace_invites, public.agent_options to authenticated;
grant all on public.workspace_invites, public.agent_options to service_role;
revoke all on function public.create_workspace(text, text, text, jsonb) from public, anon;
grant execute on function public.create_workspace(text, text, text, jsonb) to authenticated;
revoke all on function public.accept_workspace_invites() from public, anon;
grant execute on function public.accept_workspace_invites() to authenticated;
revoke all on function private.my_verified_email() from public, anon;
revoke all on function private.is_platform_admin() from public, anon;
revoke all on function private.provision_workspace(text, text, jsonb, uuid) from public, anon, authenticated;
grant execute on function private.is_platform_admin() to authenticated, service_role;
revoke all on function private.workspace_invites_guard() from public, anon;
revoke all on function private.agent_options_stamp() from public, anon;
grant execute on function private.my_verified_email() to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 5. Tempo reale: la UI in produzione non ha un server che la avvisa (niente SSE su Vercel), ascolta Postgres.
--    postgres_changes rispetta le RLS: ognuno riceve solo le righe che può leggere.
-- -----------------------------------------------------------------------------
alter publication supabase_realtime add table
  public.clients,
  public.members,
  public.client_assignments,
  public.client_sectors,
  public.client_accounts,
  public.drive_folders,
  public.workspace_settings,
  public.workspace_invites,
  public.agent_options;

-- -----------------------------------------------------------------------------
-- 6. pg_cron (solo su Supabase: in PGlite l'estensione non c'è e il blocco non fa nulla). Se l'estensione non si
--    accende da qui, si accende dalla dashboard (Integrations → Cron) e si rilancia solo questo blocco.
--    I job che nessun computer prende si chiudono anche quando tutti i computer sono spenti.
-- -----------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    begin
      execute 'create extension if not exists pg_cron';
      execute $q$select cron.schedule(
        'hq-expire-unclaimed-jobs', '*/5 * * * *',
        'select count(*) from public.workspaces w cross join lateral public.expire_unclaimed_jobs(w.id, 900) j'
      )$q$;
    exception when others then
      raise notice 'pg_cron non attivato (%): accendilo dalla dashboard e rilancia questo blocco', sqlerrm;
    end;
  end if;
end;
$$;
