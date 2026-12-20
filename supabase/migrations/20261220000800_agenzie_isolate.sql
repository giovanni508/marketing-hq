-- =============================================================================
-- HQ Lab · Multi-agenzia: agenzie isolate, super admin di piattaforma, memoria del cliente a chi ci lavora
-- (docs/PRODUZIONE.md §8, decisioni 246-256)
--
-- Ogni agenzia è un workspace. Le RLS esistenti leggono già solo i workspace di cui si è membri; qui:
-- 1. sospensione di un'agenzia (`workspaces.status`): un solo interruttore in `my_workspace_ids`, `role_in` e
--    `role_of`, quindi letture, scritture, claim dei job, Realtime e bot si fermano insieme;
-- 2. riferimenti tra workspace chiusi: le colonne con una chiave semplice verso computer, job, run e versioni del
--    prompt (decisione 16: "per computer e versioni del prompt bastano chiavi semplici") devono puntare a righe dello
--    stesso workspace (prima un Capo di A poteva scrivere l'id di un computer o di un prompt di B);
-- 3. memoria del cliente (`memory_entries` con `client_id`) a chi lavora sul cliente: Capo e persone assegnate; la
--    memoria di squadra, di settore e degli agenti a tutti i membri (decisione 254);
-- 4. super admin di piattaforma: elenco delle agenzie con soli dati di servizio, nuova agenzia con l'invito del primo
--    Capo, sospensione e riattivazione, ingresso esplicito come membro; tutto nel registro `platform_audit`.
--    Il super admin NON legge i dati di lavoro di un'agenzia di cui non è membro (decisione 249).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Stato dell'agenzia e interruttore unico
-- -----------------------------------------------------------------------------
alter table public.workspaces
  add column status text not null default 'active' check (status in ('active', 'suspended')),
  add column suspended_at timestamptz,
  add column suspended_reason text check (suspended_reason is null or length(suspended_reason) <= 300);

create or replace function private.my_workspace_ids() returns setof uuid
language sql stable security definer
set search_path = ''
as $$
  select m.workspace_id from public.members m
  join public.workspaces w on w.id = m.workspace_id and w.status = 'active'
  where m.user_id = (select auth.uid());
$$;

create or replace function private.role_in(p_workspace_id uuid) returns public.member_role
language sql stable security definer
set search_path = ''
as $$
  select m.role from public.members m
  join public.workspaces w on w.id = m.workspace_id and w.status = 'active'
  where m.workspace_id = p_workspace_id and m.user_id = (select auth.uid());
$$;

create or replace function private.role_of(p_workspace_id uuid, p_user_id uuid) returns public.member_role
language sql stable security definer
set search_path = ''
as $$
  select m.role from public.members m
  join public.workspaces w on w.id = m.workspace_id and w.status = 'active'
  where m.workspace_id = p_workspace_id and m.user_id = p_user_id;
$$;

-- Per la UI: le agenzie sospese della persona (nome e motivo), che altrimenti sparirebbero senza spiegazione.
create function public.my_suspended_workspaces()
returns table (id uuid, name text, suspended_at timestamptz, suspended_reason text)
language sql stable security definer
set search_path = ''
as $$
  select w.id, w.name, w.suspended_at, w.suspended_reason
  from public.workspaces w join public.members m on m.workspace_id = w.id
  where m.user_id = (select auth.uid()) and w.status = 'suspended';
$$;

-- -----------------------------------------------------------------------------
-- 2. Riferimenti solo dentro lo stesso workspace
--    Argomenti del trigger: 'colonna:tabella' (la tabella ha `id` e `workspace_id`).
-- -----------------------------------------------------------------------------
create function private.same_workspace_refs() returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  v_row jsonb := to_jsonb(new);
  v_old jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) else null end;
  v_own uuid := (v_row ->> 'workspace_id')::uuid;
  v_col text;
  v_tbl text;
  v_val text;
  v_ws uuid;
  i integer;
begin
  for i in 0 .. tg_nargs - 1 loop
    v_col := split_part(tg_argv[i], ':', 1);
    v_tbl := split_part(tg_argv[i], ':', 2);
    v_val := v_row ->> v_col;
    continue when v_val is null;
    continue when v_old is not null and (v_old ->> v_col) is not distinct from v_val;
    execute format('select workspace_id from public.%I where id = $1', v_tbl) into v_ws using v_val::uuid;
    if v_ws is distinct from v_own then
      raise exception 'riferimento a un altro workspace non ammesso (%.%)', tg_table_name, v_col using errcode = '23514';
    end if;
  end loop;
  return new;
end;
$$;
revoke all on function private.same_workspace_refs() from public, anon, authenticated;

create trigger zz_same_workspace_refs before insert or update on public.job_queue
  for each row execute function private.same_workspace_refs('target_device_id:devices', 'claimed_by:devices', 'run_id:runs');
create trigger zz_same_workspace_refs before insert or update on public.runs
  for each row execute function private.same_workspace_refs('device_id:devices', 'job_id:job_queue', 'prompt_version_id:prompt_versions');
create trigger zz_same_workspace_refs before insert or update on public.agents
  for each row execute function private.same_workspace_refs('active_prompt_version_id:prompt_versions');
create trigger zz_same_workspace_refs before insert or update on public.workspace_settings
  for each row execute function private.same_workspace_refs('preferred_device_id:devices');
create trigger zz_same_workspace_refs before insert or update on public.connector_status
  for each row execute function private.same_workspace_refs('device_id:devices');
create trigger zz_same_workspace_refs before insert or update on public.presence
  for each row execute function private.same_workspace_refs('device_id:devices');
create trigger zz_same_workspace_refs before insert or update on public.client_imports
  for each row execute function private.same_workspace_refs('job_id:job_queue');
create trigger zz_same_workspace_refs before insert or update on public.telegram_order_proposals
  for each row execute function private.same_workspace_refs('job_id:job_queue', 'transcription_job_id:job_queue');
create trigger zz_same_workspace_refs before insert or update on public.voice_dictations
  for each row execute function private.same_workspace_refs('job_id:job_queue');

-- -----------------------------------------------------------------------------
-- 3. Memoria del cliente a chi lavora sul cliente
-- -----------------------------------------------------------------------------
drop policy "lettura: membri del workspace" on public.memory_entries;
create policy "lettura: membri; memoria del cliente a Capo e assegnati" on public.memory_entries
  for select to authenticated
  using (
    workspace_id in (select private.my_workspace_ids())
    and (client_id is null or private.has_role(workspace_id, 'capo') or private.is_assigned(client_id))
  );

-- -----------------------------------------------------------------------------
-- 4. Super admin di piattaforma
-- -----------------------------------------------------------------------------
create table public.platform_audit (
  id uuid primary key default gen_random_uuid(),
  at timestamptz not null default now(),
  actor_user_id uuid references auth.users (id) on delete set null,
  action text not null check (action in (
    'workspace.created', 'workspace.suspended', 'workspace.reactivated', 'workspace.joined', 'workspace.left',
    'capo.invited'
  )),
  workspace_id uuid references public.workspaces (id) on delete set null,
  target_email text,
  detail jsonb not null default '{}'::jsonb
);
create index platform_audit_at_idx on public.platform_audit (at desc);
comment on table public.platform_audit is 'Registro delle azioni del super admin di piattaforma (solo lui lo legge).';
alter table public.platform_audit enable row level security;
create policy "lettura: super admin" on public.platform_audit for select to authenticated
  using (private.is_platform_admin());
revoke all on public.platform_audit from anon, authenticated;
grant select on public.platform_audit to authenticated;
grant all on public.platform_audit to service_role;

create function private.require_platform_admin() returns uuid
language plpgsql stable security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not private.is_platform_admin() then
    raise exception 'permesso negato: solo il gestore della piattaforma' using errcode = '42501';
  end if;
  return auth.uid();
end;
$$;

-- Elenco delle agenzie con SOLI dati di servizio: niente nomi di clienti, testi, memoria, bozze o costi.
create function public.platform_list_workspaces()
returns table (
  id uuid, slug text, name text, status text, created_at timestamptz, suspended_at timestamptz,
  suspended_reason text, members integer, clients integer, pending_invites integer, capo_emails text[],
  last_sign_in_at timestamptz, last_activity_at timestamptz, devices_online integer, i_am_member boolean
)
language plpgsql stable security definer
set search_path = ''
as $$
begin
  perform private.require_platform_admin();
  return query
  select w.id, w.slug, w.name, w.status, w.created_at, w.suspended_at, w.suspended_reason,
    (select count(*)::int from public.members m where m.workspace_id = w.id),
    (select count(*)::int from public.clients c where c.workspace_id = w.id),
    (select count(*)::int from public.workspace_invites i where i.workspace_id = w.id and i.accepted_at is null and i.expires_at > now()),
    coalesce((select array_agg(m.email order by m.email) from public.members m where m.workspace_id = w.id and m.role = 'capo'), '{}'),
    (select max(u.last_sign_in_at) from public.members m join auth.users u on u.id = m.user_id where m.workspace_id = w.id),
    (select max(a.created_at) from public.activity_feed a where a.workspace_id = w.id),
    (select count(*)::int from public.devices d where d.workspace_id = w.id and d.last_seen_at > now() - interval '120 seconds'),
    exists (select 1 from public.members m where m.workspace_id = w.id and m.user_id = (select auth.uid()))
  from public.workspaces w
  order by w.name;
end;
$$;

-- Nuova agenzia per qualcun altro: il super admin NON ne diventa membro; il primo Capo è invitato per email.
create function public.platform_create_workspace(
  p_name text, p_slug text, p_catalog jsonb, p_capo_email text, p_capo_name text default null
) returns public.workspaces
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_platform_admin();
  v_ws public.workspaces;
  v_email text := lower(btrim(coalesce(p_capo_email, '')));
begin
  if v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' or length(v_email) > 254 then
    raise exception 'email del Capo non valida' using errcode = '22023';
  end if;
  v_ws := private.provision_workspace(p_name, p_slug, p_catalog, v_uid);
  insert into public.workspace_invites (workspace_id, email, role, display_name, invited_by)
  values (v_ws.id, v_email, 'capo', nullif(btrim(coalesce(p_capo_name, '')), ''), v_uid);
  -- il trigger degli inviti scrive invited_by = auth.uid(): è il super admin, come deve essere
  insert into public.platform_audit (actor_user_id, action, workspace_id, target_email, detail)
  values (v_uid, 'workspace.created', v_ws.id, null, jsonb_build_object('slug', v_ws.slug, 'name', v_ws.name)),
         (v_uid, 'capo.invited', v_ws.id, v_email, '{}'::jsonb);
  return v_ws;
end;
$$;

create function public.platform_set_workspace_status(p_workspace_id uuid, p_status text, p_reason text default null)
returns public.workspaces
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_platform_admin();
  v_ws public.workspaces;
begin
  if p_status not in ('active', 'suspended') then
    raise exception 'stato non valido' using errcode = '22023';
  end if;
  update public.workspaces
  set status = p_status,
      suspended_at = case when p_status = 'suspended' then now() else null end,
      suspended_reason = case when p_status = 'suspended' then left(nullif(btrim(coalesce(p_reason, '')), ''), 300) else null end
  where id = p_workspace_id
  returning * into v_ws;
  if not found then
    raise exception 'agenzia non trovata' using errcode = 'P0002';
  end if;
  insert into public.platform_audit (actor_user_id, action, workspace_id, detail)
  values (v_uid, case when p_status = 'suspended' then 'workspace.suspended' else 'workspace.reactivated' end, v_ws.id,
    jsonb_build_object('reason', v_ws.suspended_reason));
  insert into public.activity_feed (workspace_id, actor_type, type, summary, subject_type, subject_id, payload)
  values (v_ws.id, 'system', case when p_status = 'suspended' then 'workspace.suspended' else 'workspace.reactivated' end,
    case when p_status = 'suspended' then 'Agenzia sospesa dal gestore della piattaforma' else 'Agenzia riattivata dal gestore della piattaforma' end,
    'workspace', v_ws.id::text, '{}'::jsonb);
  return v_ws;
end;
$$;

-- Entrare in un'agenzia come membro esplicito (per assistenza): tracciato nel registro e nel feed dell'agenzia,
-- così i membri lo vedono. Uscire: platform_leave_workspace (o il Capo lo toglie dal Team).
create function public.platform_join_workspace(p_workspace_id uuid, p_role public.member_role, p_display_name text)
returns public.members
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_platform_admin();
  v_email text := private.my_verified_email();
  v_m public.members;
begin
  if v_email is null then
    raise exception 'email non verificata' using errcode = '42501';
  end if;
  if not exists (select 1 from public.workspaces w where w.id = p_workspace_id) then
    raise exception 'agenzia non trovata' using errcode = 'P0002';
  end if;
  insert into public.members (workspace_id, user_id, role, display_name, email)
  values (p_workspace_id, v_uid, p_role, left(coalesce(nullif(btrim(p_display_name), ''), split_part(v_email, '@', 1)), 80), v_email)
  on conflict (workspace_id, user_id) do update set role = excluded.role
  returning * into v_m;
  insert into public.platform_audit (actor_user_id, action, workspace_id, detail)
  values (v_uid, 'workspace.joined', p_workspace_id, jsonb_build_object('role', p_role));
  insert into public.activity_feed (workspace_id, actor_type, actor_user_id, type, summary, subject_type, subject_id, payload)
  values (p_workspace_id, 'person', v_uid, 'platform.joined',
    format('Il gestore della piattaforma (%s) è entrato come %s', v_m.display_name, p_role), 'member', v_uid::text,
    jsonb_build_object('role', p_role));
  return v_m;
end;
$$;

create function public.platform_leave_workspace(p_workspace_id uuid) returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_platform_admin();
begin
  delete from public.members where workspace_id = p_workspace_id and user_id = v_uid;
  if found then
    insert into public.platform_audit (actor_user_id, action, workspace_id) values (v_uid, 'workspace.left', p_workspace_id);
    insert into public.activity_feed (workspace_id, actor_type, type, summary, subject_type, subject_id, payload)
    values (p_workspace_id, 'system', 'platform.left', 'Il gestore della piattaforma è uscito dall''agenzia', 'member',
      v_uid::text, '{}'::jsonb);
  end if;
end;
$$;

-- Per la UI: la voce "Agenzie" compare solo al super admin (la vera barriera sono le funzioni qui sopra).
create function public.am_i_platform_admin() returns boolean
language sql stable security definer
set search_path = ''
as $$
  select private.is_platform_admin();
$$;

revoke all on function private.require_platform_admin() from public, anon, authenticated;
revoke all on function public.my_suspended_workspaces() from public, anon;
revoke all on function public.platform_list_workspaces() from public, anon;
revoke all on function public.platform_create_workspace(text, text, jsonb, text, text) from public, anon;
revoke all on function public.platform_set_workspace_status(uuid, text, text) from public, anon;
revoke all on function public.platform_join_workspace(uuid, public.member_role, text) from public, anon;
revoke all on function public.platform_leave_workspace(uuid) from public, anon;
revoke all on function public.am_i_platform_admin() from public, anon;
grant execute on function public.my_suspended_workspaces() to authenticated;
grant execute on function public.platform_list_workspaces() to authenticated;
grant execute on function public.platform_create_workspace(text, text, jsonb, text, text) to authenticated;
grant execute on function public.platform_set_workspace_status(uuid, text, text) to authenticated;
grant execute on function public.platform_join_workspace(uuid, public.member_role, text) to authenticated;
grant execute on function public.platform_leave_workspace(uuid) to authenticated;
grant execute on function public.am_i_platform_admin() to authenticated;
