-- =============================================================================
-- HQ Lab · Fase 1 · Row Level Security
--
-- Regole (anche nella UI):
--   * si vedono solo i dati dei workspace di cui si è membri (tutti i ruoli leggono tutto il workspace);
--   * Capo: tutto; approva spese e pubblicazioni;
--   * Manager: scrive sui clienti assegnati, approva le bozze non di spesa e non di pubblicazione,
--     cambia i toggle degli agenti sui clienti assegnati;
--   * Operatore: lancia agenti e crea bozze sui clienti assegnati (o a livello di workspace);
--   * Viewer: sola lettura.
-- Le funzioni di supporto stanno nello schema "private" (non esposto), security definer con
-- search_path vuoto, così le policy non ricorrono su members.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Funzioni di supporto
-- -----------------------------------------------------------------------------
create function private.my_workspace_ids() returns setof uuid
language sql stable security definer
set search_path = ''
as $$
  select m.workspace_id from public.members m where m.user_id = (select auth.uid());
$$;

create function private.role_in(p_workspace_id uuid) returns public.member_role
language sql stable security definer
set search_path = ''
as $$
  select m.role from public.members m
  where m.workspace_id = p_workspace_id and m.user_id = (select auth.uid());
$$;

create function private.has_role(p_workspace_id uuid, variadic p_roles public.member_role[]) returns boolean
language sql stable security definer
set search_path = ''
as $$
  select coalesce(private.role_in(p_workspace_id) = any (p_roles), false);
$$;

create function private.is_assigned(p_client_id uuid) returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.client_assignments a
    where a.client_id = p_client_id and a.user_id = (select auth.uid())
  );
$$;

-- Lanciare agenti, creare bozze, scrivere memoria, run e costi.
create function private.can_operate(p_workspace_id uuid, p_client_id uuid) returns boolean
language sql stable security definer
set search_path = ''
as $$
  select case private.role_in(p_workspace_id)
    when 'capo' then true
    when 'manager' then p_client_id is null or private.is_assigned(p_client_id)
    when 'operatore' then p_client_id is null or private.is_assigned(p_client_id)
    else false
  end;
$$;

-- Gestire il cliente: scheda, account, toggle degli agenti, cartelle.
create function private.can_manage(p_workspace_id uuid, p_client_id uuid) returns boolean
language sql stable security definer
set search_path = ''
as $$
  select case private.role_in(p_workspace_id)
    when 'capo' then true
    when 'manager' then p_client_id is null or private.is_assigned(p_client_id)
    else false
  end;
$$;

-- -----------------------------------------------------------------------------
-- Privilegi: solo "authenticated" (con RLS) e "service_role" (bypass RLS, solo server).
-- "anon" non vede nulla.
-- -----------------------------------------------------------------------------
revoke all on all tables in schema public from anon;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant all on all tables in schema public to service_role;
grant usage on schema private to authenticated, service_role;
revoke all on all functions in schema private from public, anon;
grant execute on all functions in schema private to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- RLS ovunque + lettura per i membri del workspace
-- -----------------------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array[
    'members', 'devices', 'workspace_settings', 'clients', 'client_assignments', 'sectors',
    'client_sectors', 'client_accounts', 'agents', 'prompt_versions', 'chains', 'chain_runs', 'runs',
    'run_events', 'drafts', 'feedback', 'lessons', 'cost_ledger', 'drive_folders', 'drive_files',
    'job_queue', 'presence', 'activity_feed', 'client_agents', 'client_automations', 'memory_entries',
    'memory_links', 'social_plans', 'social_plan_versions', 'social_posts', 'connector_status'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    execute format(
      'create policy "lettura: membri del workspace" on public.%I for select to authenticated '
      'using (workspace_id in (select private.my_workspace_ids()))',
      t
    );
  end loop;
end;
$$;

alter table public.workspaces enable row level security;
create policy "lettura: membri del workspace" on public.workspaces for select to authenticated
  using (id in (select private.my_workspace_ids()));
create policy "modifica: capo" on public.workspaces for update to authenticated
  using (private.has_role(id, 'capo')) with check (private.has_role(id, 'capo'));

-- members, impostazioni, assegnazioni: solo il Capo
create policy "inserimento: capo" on public.members for insert to authenticated
  with check (private.has_role(workspace_id, 'capo'));
create policy "modifica: capo" on public.members for update to authenticated
  using (private.has_role(workspace_id, 'capo')) with check (private.has_role(workspace_id, 'capo'));
create policy "eliminazione: capo" on public.members for delete to authenticated
  using (private.has_role(workspace_id, 'capo'));

create policy "modifica: capo" on public.workspace_settings for update to authenticated
  using (private.has_role(workspace_id, 'capo')) with check (private.has_role(workspace_id, 'capo'));

create policy "inserimento: capo" on public.client_assignments for insert to authenticated
  with check (private.has_role(workspace_id, 'capo'));
create policy "eliminazione: capo" on public.client_assignments for delete to authenticated
  using (private.has_role(workspace_id, 'capo'));

-- devices, presenza, stato connettori: ognuno i propri
create policy "inserimento: proprio" on public.devices for insert to authenticated
  with check (user_id = (select auth.uid()) and workspace_id in (select private.my_workspace_ids()));
create policy "modifica: proprio" on public.devices for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "eliminazione: proprio o capo" on public.devices for delete to authenticated
  using (user_id = (select auth.uid()) or private.has_role(workspace_id, 'capo'));

create policy "inserimento: propria" on public.presence for insert to authenticated
  with check (user_id = (select auth.uid()) and workspace_id in (select private.my_workspace_ids()));
create policy "modifica: propria" on public.presence for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "eliminazione: propria" on public.presence for delete to authenticated
  using (user_id = (select auth.uid()));

create policy "inserimento: proprio" on public.connector_status for insert to authenticated
  with check (user_id = (select auth.uid()) and workspace_id in (select private.my_workspace_ids()));
create policy "modifica: proprio" on public.connector_status for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "eliminazione: proprio" on public.connector_status for delete to authenticated
  using (user_id = (select auth.uid()));

-- clienti
create policy "inserimento: capo e manager" on public.clients for insert to authenticated
  with check (private.has_role(workspace_id, 'capo', 'manager'));
create policy "modifica: capo o manager assegnato" on public.clients for update to authenticated
  using (private.can_manage(workspace_id, id)) with check (private.can_manage(workspace_id, id));
create policy "eliminazione: capo" on public.clients for delete to authenticated
  using (private.has_role(workspace_id, 'capo'));

create policy "scrittura: capo e manager" on public.sectors for insert to authenticated
  with check (private.has_role(workspace_id, 'capo', 'manager'));
create policy "modifica: capo e manager" on public.sectors for update to authenticated
  using (private.has_role(workspace_id, 'capo', 'manager')) with check (private.has_role(workspace_id, 'capo', 'manager'));
create policy "eliminazione: capo" on public.sectors for delete to authenticated
  using (private.has_role(workspace_id, 'capo'));

create policy "inserimento: chi opera sul cliente" on public.client_sectors for insert to authenticated
  with check (private.can_operate(workspace_id, client_id));
create policy "modifica: capo o manager assegnato" on public.client_sectors for update to authenticated
  using (private.can_manage(workspace_id, client_id)) with check (private.can_manage(workspace_id, client_id));
create policy "eliminazione: capo o manager assegnato" on public.client_sectors for delete to authenticated
  using (private.can_manage(workspace_id, client_id));

create policy "inserimento: capo o manager assegnato" on public.client_accounts for insert to authenticated
  with check (private.can_manage(workspace_id, client_id));
create policy "modifica: capo o manager assegnato" on public.client_accounts for update to authenticated
  using (private.can_manage(workspace_id, client_id)) with check (private.can_manage(workspace_id, client_id));
create policy "eliminazione: capo o manager assegnato" on public.client_accounts for delete to authenticated
  using (private.can_manage(workspace_id, client_id));

-- toggle agenti e automazioni per cliente: solo Capo e Manager (assegnato)
create policy "inserimento: capo o manager assegnato" on public.client_agents for insert to authenticated
  with check (private.can_manage(workspace_id, client_id));
create policy "modifica: capo o manager assegnato" on public.client_agents for update to authenticated
  using (private.can_manage(workspace_id, client_id)) with check (private.can_manage(workspace_id, client_id));
create policy "eliminazione: capo o manager assegnato" on public.client_agents for delete to authenticated
  using (private.can_manage(workspace_id, client_id));

create policy "inserimento: capo o manager assegnato" on public.client_automations for insert to authenticated
  with check (private.can_manage(workspace_id, client_id));
create policy "modifica: capo o manager assegnato" on public.client_automations for update to authenticated
  using (private.can_manage(workspace_id, client_id)) with check (private.can_manage(workspace_id, client_id));
create policy "eliminazione: capo o manager assegnato" on public.client_automations for delete to authenticated
  using (private.can_manage(workspace_id, client_id));

-- agenti e prompt: il Capo decide; tutti tranne il Viewer possono proporre versioni
create policy "scrittura: capo" on public.agents for insert to authenticated
  with check (private.has_role(workspace_id, 'capo'));
create policy "modifica: capo" on public.agents for update to authenticated
  using (private.has_role(workspace_id, 'capo')) with check (private.has_role(workspace_id, 'capo'));
create policy "eliminazione: capo" on public.agents for delete to authenticated
  using (private.has_role(workspace_id, 'capo'));

create policy "inserimento: chi opera" on public.prompt_versions for insert to authenticated
  with check (private.has_role(workspace_id, 'capo', 'manager', 'operatore'));
create policy "modifica: capo" on public.prompt_versions for update to authenticated
  using (private.has_role(workspace_id, 'capo')) with check (private.has_role(workspace_id, 'capo'));
create policy "eliminazione: capo" on public.prompt_versions for delete to authenticated
  using (private.has_role(workspace_id, 'capo'));

create policy "inserimento: capo e manager" on public.chains for insert to authenticated
  with check (private.has_role(workspace_id, 'capo', 'manager'));
create policy "modifica: capo e manager" on public.chains for update to authenticated
  using (private.has_role(workspace_id, 'capo', 'manager')) with check (private.has_role(workspace_id, 'capo', 'manager'));
create policy "eliminazione: capo" on public.chains for delete to authenticated
  using (private.has_role(workspace_id, 'capo'));

create policy "inserimento: chi opera sul cliente" on public.chain_runs for insert to authenticated
  with check (private.can_operate(workspace_id, client_id));
create policy "modifica: chi opera sul cliente" on public.chain_runs for update to authenticated
  using (private.can_operate(workspace_id, client_id)) with check (private.can_operate(workspace_id, client_id));

-- run, eventi live, bozze, costi, file Drive: chi opera sul cliente
create policy "inserimento: chi opera sul cliente" on public.runs for insert to authenticated
  with check (
    private.can_operate(workspace_id, client_id)
    and (launched_by is null or launched_by = (select auth.uid()))
  );
create policy "modifica: chi opera sul cliente" on public.runs for update to authenticated
  using (private.can_operate(workspace_id, client_id)) with check (private.can_operate(workspace_id, client_id));

create policy "inserimento: chi opera" on public.run_events for insert to authenticated
  with check (private.has_role(workspace_id, 'capo', 'manager', 'operatore'));

create policy "inserimento: chi opera sul cliente" on public.drafts for insert to authenticated
  with check (private.can_operate(workspace_id, client_id));
create policy "modifica: chi opera sul cliente" on public.drafts for update to authenticated
  using (private.can_operate(workspace_id, client_id)) with check (private.can_operate(workspace_id, client_id));

create policy "inserimento: chi opera, a proprio nome" on public.feedback for insert to authenticated
  with check (
    private.has_role(workspace_id, 'capo', 'manager', 'operatore')
    and (given_by is null or given_by = (select auth.uid()))
  );

create policy "inserimento: proposte" on public.lessons for insert to authenticated
  with check (private.can_operate(workspace_id, client_id) and status = 'proposed');
create policy "modifica: capo" on public.lessons for update to authenticated
  using (private.has_role(workspace_id, 'capo')) with check (private.has_role(workspace_id, 'capo'));

create policy "inserimento: chi opera sul cliente" on public.cost_ledger for insert to authenticated
  with check (private.can_operate(workspace_id, client_id));
create policy "modifica: chi opera sul cliente" on public.cost_ledger for update to authenticated
  using (private.can_operate(workspace_id, client_id)) with check (private.can_operate(workspace_id, client_id));

create policy "inserimento: chi opera sul cliente" on public.drive_folders for insert to authenticated
  with check (private.can_operate(workspace_id, client_id));
create policy "modifica: chi opera sul cliente" on public.drive_folders for update to authenticated
  using (private.can_operate(workspace_id, client_id)) with check (private.can_operate(workspace_id, client_id));
create policy "eliminazione: capo o manager assegnato" on public.drive_folders for delete to authenticated
  using (private.can_manage(workspace_id, client_id));

create policy "inserimento: chi opera sul cliente" on public.drive_files for insert to authenticated
  with check (private.can_operate(workspace_id, client_id));
create policy "modifica: chi opera sul cliente" on public.drive_files for update to authenticated
  using (private.can_operate(workspace_id, client_id)) with check (private.can_operate(workspace_id, client_id));
create policy "eliminazione: capo o manager assegnato" on public.drive_files for delete to authenticated
  using (private.can_manage(workspace_id, client_id));

-- coda: si accoda direttamente; claim, avanzamento e annullamento solo tramite funzioni
create policy "inserimento: chi opera sul cliente" on public.job_queue for insert to authenticated
  with check (
    private.can_operate(workspace_id, client_id)
    and status = 'queued' and claimed_by is null and attempts = 0
    and (created_by is null or created_by = (select auth.uid()))
  );
create policy "eliminazione: capo" on public.job_queue for delete to authenticated
  using (private.has_role(workspace_id, 'capo'));

-- feed attività: a proprio nome o a nome di un agente/sistema
create policy "inserimento: chi opera" on public.activity_feed for insert to authenticated
  with check (
    private.has_role(workspace_id, 'capo', 'manager', 'operatore')
    and (actor_type <> 'person' or actor_user_id = (select auth.uid()))
  );

-- memoria
create policy "inserimento: chi opera sul cliente" on public.memory_entries for insert to authenticated
  with check (
    private.can_operate(workspace_id, client_id)
    and (author_type <> 'person' or author_user_id = (select auth.uid()))
  );
create policy "modifica: chi opera sul cliente" on public.memory_entries for update to authenticated
  using (private.can_operate(workspace_id, client_id)) with check (private.can_operate(workspace_id, client_id));
create policy "eliminazione: capo" on public.memory_entries for delete to authenticated
  using (private.has_role(workspace_id, 'capo'));

create policy "inserimento: chi opera" on public.memory_links for insert to authenticated
  with check (private.has_role(workspace_id, 'capo', 'manager', 'operatore'));
create policy "eliminazione: chi opera" on public.memory_links for delete to authenticated
  using (private.has_role(workspace_id, 'capo', 'manager', 'operatore'));

-- social
create policy "inserimento: chi opera sul cliente" on public.social_plans for insert to authenticated
  with check (private.can_operate(workspace_id, client_id) and status = 'draft');
create policy "modifica: chi opera sul cliente" on public.social_plans for update to authenticated
  using (private.can_operate(workspace_id, client_id)) with check (private.can_operate(workspace_id, client_id));

create policy "inserimento: chi opera" on public.social_plan_versions for insert to authenticated
  with check (private.has_role(workspace_id, 'capo', 'manager', 'operatore'));

create policy "inserimento: chi opera sul cliente" on public.social_posts for insert to authenticated
  with check (private.can_operate(workspace_id, client_id));
create policy "modifica: chi opera sul cliente" on public.social_posts for update to authenticated
  using (private.can_operate(workspace_id, client_id)) with check (private.can_operate(workspace_id, client_id));

-- =============================================================================
-- Trigger di guardia (regole che una policy non può esprimere)
-- =============================================================================

-- Bozze: stati ammessi, chi decide, campi immutabili.
create function private.drafts_guard() returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_role public.member_role;
  v_requires_capo boolean := (new.level = 'spend' or new.is_publication);
  v_allowed public.draft_status[];
begin
  -- Chiamate di sistema (service_role o migrazioni): nessun vincolo di ruolo.
  if v_uid is null then
    return new;
  end if;

  if tg_op = 'INSERT' then
    if new.status <> 'pending' or new.decided_by is not null then
      raise exception 'una bozza nasce in attesa di approvazione' using errcode = '42501';
    end if;
    new.created_by := v_uid;
    return new;
  end if;

  if new.workspace_id <> old.workspace_id or new.agent_slug <> old.agent_slug or new.action_id <> old.action_id
     or new.level <> old.level or new.is_publication <> old.is_publication
     or new.client_id is distinct from old.client_id or new.run_id is distinct from old.run_id
     or new.created_by is distinct from old.created_by then
    raise exception 'campi immutabili della bozza (agente, azione, livello, cliente, run, autore)' using errcode = '42501';
  end if;

  if new.status is not distinct from old.status then
    -- nessuna decisione: chi decide e quando non si falsificano
    new.decided_by := old.decided_by;
    new.decided_at := old.decided_at;
    if old.status <> 'pending' and new.payload is distinct from old.payload then
      raise exception 'bozza già decisa: il contenuto non si modifica' using errcode = '42501';
    end if;
    return new;
  end if;

  v_allowed := case old.status
    when 'pending' then array['approved', 'edited', 'rejected']::public.draft_status[]
    when 'approved' then array['executed', 'failed']::public.draft_status[]
    when 'edited' then array['executed', 'failed']::public.draft_status[]
    else array[]::public.draft_status[]
  end;
  if not (new.status = any (v_allowed)) then
    raise exception 'passaggio di stato non ammesso: % → %', old.status, new.status using errcode = '42501';
  end if;

  if old.status = 'pending' then
    v_role := private.role_in(new.workspace_id);
    if not (
      v_role = 'capo'
      or (v_role = 'manager' and not v_requires_capo and (new.client_id is null or private.is_assigned(new.client_id)))
    ) then
      raise exception 'permesso negato: % non può decidere questa bozza%', coalesce(v_role::text, 'chi non è membro'),
        case when v_requires_capo then ' (spese e pubblicazioni le approva solo il Capo)' else '' end
        using errcode = '42501';
    end if;
    if new.status = 'rejected' and coalesce(new.decision_reason, '') = '' then
      raise exception 'il rifiuto richiede un motivo' using errcode = '23514';
    end if;
    new.decided_by := v_uid;
    new.decided_at := now();
  else
    if old.payload is distinct from new.payload then
      raise exception 'bozza già decisa: il contenuto non si modifica' using errcode = '42501';
    end if;
    new.executed_at := coalesce(new.executed_at, now());
  end if;
  return new;
end;
$$;

create trigger drafts_guard before insert or update on public.drafts
  for each row execute function private.drafts_guard();

-- Piano social: nessun passaggio saltato, ruoli per ogni approvazione.
create function private.social_plan_next(p_from public.social_plan_status) returns public.social_plan_status[]
language sql immutable
set search_path = ''
as $$
  select case p_from
    when 'draft' then array['internal_review', 'cancelled']
    when 'internal_review' then array['internal_approved', 'draft', 'cancelled']
    when 'internal_approved' then array['client_review', 'cancelled']
    when 'client_review' then array['client_approved', 'client_changes_requested', 'cancelled']
    when 'client_changes_requested' then array['internal_review', 'cancelled']
    when 'client_approved' then array['production', 'cancelled']
    when 'production' then array['content_review', 'cancelled']
    when 'content_review' then array['content_approved', 'production', 'cancelled']
    when 'content_approved' then array['publishing', 'cancelled']
    when 'publishing' then array['published']
    else array[]::text[]
  end::public.social_plan_status[];
$$;

create function private.social_plans_guard() returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_role public.member_role;
  v_assigned boolean;
begin
  if v_uid is null or new.status is not distinct from old.status then
    if v_uid is not null then
      new.internal_approved_by := old.internal_approved_by;
      new.internal_approved_at := old.internal_approved_at;
      new.client_decision_recorded_by := old.client_decision_recorded_by;
      new.client_decision_at := old.client_decision_at;
      new.content_approved_by := old.content_approved_by;
      new.content_approved_at := old.content_approved_at;
    end if;
    return new;
  end if;

  if not (new.status = any (private.social_plan_next(old.status))) then
    raise exception 'piano social: passaggio non ammesso % → % (non si salta nessuna approvazione)', old.status, new.status
      using errcode = '42501';
  end if;

  v_role := private.role_in(new.workspace_id);
  v_assigned := private.is_assigned(new.client_id);

  if new.status in ('internal_approved', 'client_approved', 'client_changes_requested', 'production')
     and not (v_role = 'capo' or (v_role = 'manager' and v_assigned)) then
    raise exception 'piano social: % richiede Capo o Manager assegnato', new.status using errcode = '42501';
  end if;
  if new.status in ('content_approved', 'cancelled') and v_role is distinct from 'capo' then
    raise exception 'piano social: % lo decide solo il Capo', new.status using errcode = '42501';
  end if;

  if new.status = 'internal_approved' then
    new.internal_approved_by := v_uid;
    new.internal_approved_at := now();
  elsif new.status in ('client_approved', 'client_changes_requested') then
    new.client_decision_recorded_by := v_uid;
    new.client_decision_at := now();
  elsif new.status = 'content_approved' then
    new.content_approved_by := v_uid;
    new.content_approved_at := now();
  end if;
  return new;
end;
$$;

create trigger social_plans_guard before update on public.social_plans
  for each row execute function private.social_plans_guard();

-- Cliente nuovo: un toggle per ogni agente, accesi solo Charles Xavier, Victor Stone e Alfred.
create function private.client_default_agents() returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  insert into public.client_agents (workspace_id, client_id, agent_slug, enabled, updated_by)
  select new.workspace_id, new.id, a.slug, a.slug in ('charles-xavier', 'victor-stone', 'alfred'), null
  from public.agents a
  where a.workspace_id = new.workspace_id
  on conflict do nothing;
  return new;
end;
$$;

create trigger client_default_agents after insert on public.clients
  for each row execute function private.client_default_agents();

-- Toggle degli agenti: chi l'ha cambiato e voce nel feed attività.
create function private.client_agents_stamp() returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  -- I toggle di default (trigger su clients) arrivano con updated_by null e non vanno nel feed.
  if auth.uid() is not null and (tg_op = 'UPDATE' or new.updated_by is not null) then
    new.updated_by := auth.uid();
  end if;
  return new;
end;
$$;

create trigger client_agents_stamp before insert or update on public.client_agents
  for each row execute function private.client_agents_stamp();

create function private.client_agents_activity() returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  v_name text;
  v_client text;
  v_agent text;
begin
  if new.updated_by is null or (tg_op = 'UPDATE' and new.enabled is not distinct from old.enabled) then
    return null;
  end if;
  select m.display_name into v_name from public.members m
    where m.workspace_id = new.workspace_id and m.user_id = new.updated_by;
  select c.name into v_client from public.clients c where c.id = new.client_id;
  select a.name into v_agent from public.agents a where a.workspace_id = new.workspace_id and a.slug = new.agent_slug;
  insert into public.activity_feed (workspace_id, client_id, actor_type, actor_user_id, type, summary, subject_type, subject_id, payload)
  values (
    new.workspace_id, new.client_id, 'person', new.updated_by, 'client_agent.toggled',
    format('%s ha %s %s per %s', coalesce(v_name, 'Qualcuno'), case when new.enabled then 'acceso' else 'spento' end,
      coalesce(v_agent, new.agent_slug), coalesce(v_client, 'il cliente')),
    'client_agent', new.client_id::text || ':' || new.agent_slug,
    jsonb_build_object('agentSlug', new.agent_slug, 'enabled', new.enabled)
  );
  return null;
end;
$$;

create trigger client_agents_activity after insert or update on public.client_agents
  for each row execute function private.client_agents_activity();

create function private.client_automations_stamp() returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if auth.uid() is not null then
    new.updated_by := auth.uid();
  end if;
  return new;
end;
$$;

create trigger client_automations_stamp before insert or update on public.client_automations
  for each row execute function private.client_automations_stamp();

revoke all on all functions in schema private from public, anon;
grant execute on all functions in schema private to authenticated, service_role;
