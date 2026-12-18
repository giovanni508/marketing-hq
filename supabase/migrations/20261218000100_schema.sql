-- =============================================================================
-- HQ Lab · Fase 1 · Schema
-- Tabelle con workspace_id su ogni riga. I riferimenti a cliente, agente, run e
-- settore usano chiavi composite (workspace_id, id): una riga non può puntare a
-- un oggetto di un altro workspace.
-- SQL compatibile con Supabase (Postgres 15+): niente funzioni solo PG 18/19.
-- =============================================================================

create schema if not exists private;
comment on schema private is 'Funzioni interne (RLS, trigger). Non esposto dalla Data API.';

-- -----------------------------------------------------------------------------
-- Tipi (stessi valori degli enum Zod in packages/core/src/contracts)
-- -----------------------------------------------------------------------------
create type public.member_role as enum ('capo', 'manager', 'operatore', 'viewer');
create type public.action_level as enum ('read', 'draft', 'action', 'spend');
create type public.phase1_status as enum ('active', 'coming_soon');
create type public.client_status as enum ('onboarding', 'active', 'paused', 'archived');
create type public.classification_source as enum ('agent', 'person');
create type public.prompt_origin as enum ('manual', 'proposed');
create type public.run_status as enum ('queued', 'running', 'awaiting_approval', 'succeeded', 'failed', 'cancelled');
create type public.run_event_kind as enum ('log', 'text', 'tool_use', 'tool_result', 'phase', 'score', 'error');
create type public.draft_status as enum ('pending', 'approved', 'edited', 'rejected', 'executed', 'failed');
create type public.feedback_type as enum ('approved_first_try', 'edited', 'rejected', 'vote', 'kpi', 'process');
create type public.memory_scope as enum ('team', 'sector', 'client', 'agent');
create type public.memory_status as enum ('active', 'archived');
create type public.memory_relation as enum ('related', 'supports', 'contradicts', 'supersedes');
create type public.lesson_status as enum ('proposed', 'active', 'retired');
create type public.actor_type as enum ('person', 'agent', 'system');
create type public.job_status as enum ('queued', 'claimed', 'running', 'succeeded', 'failed', 'cancelled');
create type public.job_kind as enum ('agent_run', 'automation', 'drive_sync', 'health_check', 'heartbeat', 'learning', 'publish');
create type public.job_source as enum ('schedule', 'event', 'manual', 'after_approval', 'system');
create type public.connector_light as enum ('green', 'yellow', 'red', 'grey');
create type public.social_plan_status as enum (
  'draft', 'internal_review', 'internal_approved', 'client_review', 'client_changes_requested',
  'client_approved', 'production', 'content_review', 'content_approved', 'publishing', 'published', 'cancelled'
);
create type public.social_post_status as enum ('scheduled', 'publishing', 'published', 'failed', 'cancelled');
create type public.social_channel as enum ('facebook', 'instagram');

-- -----------------------------------------------------------------------------
-- updated_at automatico
-- -----------------------------------------------------------------------------
create function private.set_updated_at() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- -----------------------------------------------------------------------------
-- Workspace, persone, computer
-- -----------------------------------------------------------------------------
create table public.workspaces (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  name text not null check (length(name) > 0),
  created_at timestamptz not null default now()
);
comment on table public.workspaces is 'Spazi separati: "Giovanni" e "Sales Process". workspace_id di sé stessi = id.';

create table public.members (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role public.member_role not null default 'viewer',
  display_name text not null,
  email text not null,
  avatar_color text check (avatar_color is null or avatar_color ~ '^#[0-9A-Fa-f]{6}$'),
  created_at timestamptz not null default now(),
  unique (workspace_id, user_id)
);
create index members_user_idx on public.members (user_id, workspace_id);

create table public.devices (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  machine_id text not null,
  name text not null,
  platform text not null check (platform in ('windows', 'macos', 'linux')),
  app_version text not null default '0.0.0',
  capabilities text[] not null default '{}',
  last_seen_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (workspace_id, user_id, machine_id)
);
create index devices_workspace_idx on public.devices (workspace_id);
create index devices_user_idx on public.devices (user_id);
comment on table public.devices is 'Computer del team (una riga per persona e workspace). Servono al claim dei job.';

create table public.workspace_settings (
  workspace_id uuid primary key references public.workspaces (id) on delete cascade,
  monthly_spend_cap_eur numeric(10, 2) not null default 0 check (monthly_spend_cap_eur >= 0),
  preferred_device_id uuid references public.devices (id) on delete set null,
  folder_template jsonb not null,
  expected_agency_accounts jsonb not null default '{}'::jsonb,
  timezone text not null default 'Europe/Rome',
  briefing_time time not null default '08:00',
  updated_at timestamptz not null default now()
);
create index workspace_settings_device_idx on public.workspace_settings (preferred_device_id);
comment on column public.workspace_settings.monthly_spend_cap_eur is 'Tetto mensile delle generazioni a consumo. 0 = ogni generazione chiede conferma.';

-- -----------------------------------------------------------------------------
-- Clienti e settori
-- -----------------------------------------------------------------------------
create table public.clients (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  slug text not null check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  name text not null check (length(name) > 0),
  status public.client_status not null default 'onboarding',
  logo_url text,
  website text,
  description text,
  brand_voice text,
  services text[] not null default '{}',
  price_list jsonb,
  competitors jsonb not null default '[]'::jsonb,
  monthly_spend_cap_eur numeric(10, 2) not null default 0 check (monthly_spend_cap_eur >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, slug),
  unique (workspace_id, id)
);

create table public.client_assignments (
  workspace_id uuid not null,
  client_id uuid not null,
  user_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (client_id, user_id),
  foreign key (workspace_id, client_id) references public.clients (workspace_id, id) on delete cascade,
  -- solo membri del workspace possono essere assegnati
  foreign key (workspace_id, user_id) references public.members (workspace_id, user_id) on delete cascade
);
create index client_assignments_user_idx on public.client_assignments (user_id, client_id);
create index client_assignments_ws_user_idx on public.client_assignments (workspace_id, user_id);

create table public.sectors (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  slug text not null check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  name text not null,
  parent_id uuid,
  description text,
  created_at timestamptz not null default now(),
  unique (workspace_id, slug),
  unique (workspace_id, id),
  foreign key (workspace_id, parent_id) references public.sectors (workspace_id, id) on delete cascade
);
create index sectors_parent_idx on public.sectors (workspace_id, parent_id);

create table public.client_sectors (
  workspace_id uuid not null,
  client_id uuid not null,
  sector_id uuid not null,
  confidence numeric(4, 3) not null check (confidence between 0 and 1),
  source public.classification_source not null,
  confirmed boolean not null default false,
  is_primary boolean not null default false,
  created_at timestamptz not null default now(),
  primary key (client_id, sector_id),
  foreign key (workspace_id, client_id) references public.clients (workspace_id, id) on delete cascade,
  foreign key (workspace_id, sector_id) references public.sectors (workspace_id, id) on delete cascade
);
create unique index client_sectors_one_primary on public.client_sectors (client_id) where is_primary;
create index client_sectors_sector_idx on public.client_sectors (workspace_id, sector_id);

create table public.client_accounts (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  client_id uuid not null,
  service text not null,
  kind text not null,
  external_id text not null,
  label text,
  created_at timestamptz not null default now(),
  unique (client_id, service, kind, external_id),
  foreign key (workspace_id, client_id) references public.clients (workspace_id, id) on delete cascade
);
create index client_accounts_ws_client_idx on public.client_accounts (workspace_id, client_id);

-- -----------------------------------------------------------------------------
-- Agenti, prompt, catene
-- -----------------------------------------------------------------------------
create table public.agents (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  slug text not null check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  name text not null,
  role text not null,
  color text not null check (color ~ '^#[0-9A-Fa-f]{6}$'),
  station text not null,
  version text not null default '0.0.0',
  phase1 public.phase1_status not null default 'coming_soon',
  enabled boolean not null default true,
  manifest jsonb,
  active_prompt_version_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, slug)
);
comment on table public.agents is 'Agenti installati dal registry, per workspace (lo storico prompt e l''apprendimento sono per workspace).';

create table public.prompt_versions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  agent_slug text not null,
  version integer not null check (version > 0),
  body text not null,
  origin public.prompt_origin not null,
  avg_score numeric(3, 2) check (avg_score is null or avg_score between 1 and 5),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (workspace_id, agent_slug, version),
  foreign key (workspace_id, agent_slug) references public.agents (workspace_id, slug) on update cascade on delete cascade
);
create index prompt_versions_created_by_idx on public.prompt_versions (created_by);

alter table public.agents
  add constraint agents_active_prompt_fk foreign key (active_prompt_version_id)
  references public.prompt_versions (id) on delete set null;
create index agents_active_prompt_idx on public.agents (active_prompt_version_id);

create table public.chains (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  name text not null,
  description text,
  steps jsonb not null default '[]'::jsonb,
  schedule text,
  enabled boolean not null default true,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, id)
);
create index chains_ws_idx on public.chains (workspace_id);
create index chains_created_by_idx on public.chains (created_by);

create table public.chain_runs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  chain_id uuid not null,
  client_id uuid,
  status public.run_status not null default 'queued',
  state jsonb not null default '{}'::jsonb,
  started_by uuid references auth.users (id) on delete set null,
  started_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz not null default now(),
  unique (workspace_id, id),
  foreign key (workspace_id, chain_id) references public.chains (workspace_id, id) on delete cascade,
  foreign key (workspace_id, client_id) references public.clients (workspace_id, id) on delete set null (client_id)
);
create index chain_runs_chain_idx on public.chain_runs (workspace_id, chain_id);
create index chain_runs_client_idx on public.chain_runs (workspace_id, client_id);
create index chain_runs_started_by_idx on public.chain_runs (started_by);

-- -----------------------------------------------------------------------------
-- Run, bozze, feedback, lezioni, costi
-- -----------------------------------------------------------------------------
create table public.runs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  agent_slug text not null,
  client_id uuid,
  automation_id text,
  chain_run_id uuid,
  job_id uuid,
  status public.run_status not null default 'queued',
  input jsonb not null default '{}'::jsonb,
  launched_by uuid references auth.users (id) on delete set null,
  device_id uuid references public.devices (id) on delete set null,
  prompt_version_id uuid references public.prompt_versions (id) on delete set null,
  model_usage jsonb not null default '[]'::jsonb,
  cost_estimated_eur numeric(10, 4) not null default 0 check (cost_estimated_eur >= 0),
  cost_actual_eur numeric(10, 4) check (cost_actual_eur is null or cost_actual_eur >= 0),
  score numeric(3, 2) check (score is null or score between 1 and 5),
  attempts integer not null default 1 check (attempts >= 0),
  error text,
  started_at timestamptz,
  finished_at timestamptz,
  duration_ms integer check (duration_ms is null or duration_ms >= 0),
  created_at timestamptz not null default now(),
  unique (workspace_id, id),
  foreign key (workspace_id, agent_slug) references public.agents (workspace_id, slug) on update cascade,
  foreign key (workspace_id, client_id) references public.clients (workspace_id, id) on delete set null (client_id),
  foreign key (workspace_id, chain_run_id) references public.chain_runs (workspace_id, id) on delete set null (chain_run_id)
);
create index runs_ws_created_idx on public.runs (workspace_id, created_at desc);
create index runs_client_idx on public.runs (workspace_id, client_id, created_at desc);
create index runs_agent_idx on public.runs (workspace_id, agent_slug, created_at desc);
create index runs_chain_run_idx on public.runs (workspace_id, chain_run_id);
create index runs_launched_by_idx on public.runs (launched_by);
create index runs_device_idx on public.runs (device_id);
create index runs_prompt_version_idx on public.runs (prompt_version_id);
create index runs_job_idx on public.runs (job_id);

create table public.run_events (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  run_id uuid not null,
  seq integer not null check (seq >= 0),
  kind public.run_event_kind not null,
  message text not null,
  data jsonb,
  created_at timestamptz not null default now(),
  unique (run_id, seq),
  foreign key (workspace_id, run_id) references public.runs (workspace_id, id) on delete cascade
);
create index run_events_ws_run_idx on public.run_events (workspace_id, run_id);
comment on table public.run_events is 'Streaming Live delle run. Tenere corto (pulizia periodica): il DB gratuito ha 500 MB.';

create table public.drafts (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  run_id uuid,
  client_id uuid,
  agent_slug text not null,
  action_id text not null,
  level public.action_level not null,
  is_publication boolean not null default false,
  requires_capo boolean generated always as (level = 'spend' or is_publication) stored,
  title text not null check (length(title) > 0),
  rationale text not null default '',
  estimated_impact text,
  estimated_cost_eur numeric(10, 4) check (estimated_cost_eur is null or estimated_cost_eur >= 0),
  payload jsonb not null,
  original_payload jsonb,
  diff text,
  status public.draft_status not null default 'pending',
  decision_reason text,
  created_by uuid default auth.uid() references auth.users (id) on delete set null,
  decided_by uuid references auth.users (id) on delete set null,
  decided_at timestamptz,
  executed_at timestamptz,
  execution_result jsonb,
  drive_links jsonb not null default '[]'::jsonb,
  locked_by uuid references auth.users (id) on delete set null,
  locked_until timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, id),
  foreign key (workspace_id, agent_slug) references public.agents (workspace_id, slug) on update cascade,
  foreign key (workspace_id, run_id) references public.runs (workspace_id, id) on delete set null (run_id),
  foreign key (workspace_id, client_id) references public.clients (workspace_id, id) on delete set null (client_id)
);
create index drafts_ws_status_idx on public.drafts (workspace_id, status, created_at desc);
create index drafts_client_idx on public.drafts (workspace_id, client_id);
create index drafts_run_idx on public.drafts (workspace_id, run_id);
create index drafts_agent_idx on public.drafts (workspace_id, agent_slug);
create index drafts_created_by_idx on public.drafts (created_by);
create index drafts_decided_by_idx on public.drafts (decided_by);
create index drafts_locked_by_idx on public.drafts (locked_by);
comment on column public.drafts.requires_capo is 'Spese e pubblicazioni: le approva solo il Capo (trigger private.drafts_guard).';

create table public.feedback (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  run_id uuid,
  draft_id uuid,
  type public.feedback_type not null,
  value numeric,
  diff text,
  reason text,
  kpi jsonb,
  given_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  check (run_id is not null or draft_id is not null),
  check (type <> 'vote' or (value between 1 and 5 and value = trunc(value))),
  check (type <> 'rejected' or coalesce(reason, '') <> ''),
  foreign key (workspace_id, run_id) references public.runs (workspace_id, id) on delete cascade,
  foreign key (workspace_id, draft_id) references public.drafts (workspace_id, id) on delete cascade
);
create index feedback_run_idx on public.feedback (workspace_id, run_id);
create index feedback_draft_idx on public.feedback (workspace_id, draft_id);
create index feedback_given_by_idx on public.feedback (given_by);

create table public.lessons (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  scope public.memory_scope not null,
  client_id uuid,
  sector_id uuid,
  agent_slug text,
  text text not null,
  evidence jsonb not null default '[]'::jsonb,
  status public.lesson_status not null default 'proposed',
  proposed_by jsonb not null,
  decided_by uuid references auth.users (id) on delete set null,
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (scope <> 'client' or client_id is not null),
  check (scope <> 'sector' or sector_id is not null),
  check (scope <> 'agent' or agent_slug is not null),
  foreign key (workspace_id, client_id) references public.clients (workspace_id, id) on delete cascade,
  foreign key (workspace_id, sector_id) references public.sectors (workspace_id, id) on delete cascade,
  foreign key (workspace_id, agent_slug) references public.agents (workspace_id, slug) on update cascade on delete cascade
);
create index lessons_ws_status_idx on public.lessons (workspace_id, status);
create index lessons_client_idx on public.lessons (workspace_id, client_id);
create index lessons_sector_idx on public.lessons (workspace_id, sector_id);
create index lessons_agent_idx on public.lessons (workspace_id, agent_slug);
create index lessons_decided_by_idx on public.lessons (decided_by);

create table public.cost_ledger (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  run_id uuid,
  draft_id uuid,
  client_id uuid,
  service text not null,
  model text,
  units numeric not null check (units >= 0),
  unit text not null,
  cost_estimated_eur numeric(10, 4) not null check (cost_estimated_eur >= 0),
  cost_actual_eur numeric(10, 4) check (cost_actual_eur is null or cost_actual_eur >= 0),
  user_id uuid references auth.users (id) on delete set null,
  account_label text,
  confirmed_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  foreign key (workspace_id, run_id) references public.runs (workspace_id, id) on delete set null (run_id),
  foreign key (workspace_id, draft_id) references public.drafts (workspace_id, id) on delete set null (draft_id),
  foreign key (workspace_id, client_id) references public.clients (workspace_id, id) on delete set null (client_id)
);
create index cost_ledger_ws_month_idx on public.cost_ledger (workspace_id, created_at);
create index cost_ledger_run_idx on public.cost_ledger (workspace_id, run_id);
create index cost_ledger_draft_idx on public.cost_ledger (workspace_id, draft_id);
create index cost_ledger_client_idx on public.cost_ledger (workspace_id, client_id);
create index cost_ledger_user_idx on public.cost_ledger (user_id);
create index cost_ledger_confirmed_by_idx on public.cost_ledger (confirmed_by);

-- -----------------------------------------------------------------------------
-- Google Drive (solo metadati: i file restano su Drive)
-- -----------------------------------------------------------------------------
create table public.drive_folders (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  client_id uuid not null,
  drive_folder_id text not null,
  logical_path text not null default '',
  url text not null,
  is_root boolean not null default false,
  created_at timestamptz not null default now(),
  unique (client_id, logical_path),
  check (is_root = (logical_path = '')),
  foreign key (workspace_id, client_id) references public.clients (workspace_id, id) on delete cascade
);
create index drive_folders_ws_client_idx on public.drive_folders (workspace_id, client_id);

create table public.drive_files (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  client_id uuid not null,
  drive_file_id text not null,
  name text not null,
  mime_type text not null,
  logical_path text not null,
  url text not null,
  size_bytes bigint,
  modified_at timestamptz not null,
  uploaded_by_name text,
  run_id uuid,
  draft_id uuid,
  indexed_at timestamptz not null default now(),
  unique (client_id, drive_file_id),
  foreign key (workspace_id, client_id) references public.clients (workspace_id, id) on delete cascade,
  foreign key (workspace_id, run_id) references public.runs (workspace_id, id) on delete set null (run_id),
  foreign key (workspace_id, draft_id) references public.drafts (workspace_id, id) on delete set null (draft_id)
);
create index drive_files_recent_idx on public.drive_files (workspace_id, client_id, modified_at desc);
create index drive_files_run_idx on public.drive_files (workspace_id, run_id);
create index drive_files_draft_idx on public.drive_files (workspace_id, draft_id);

-- -----------------------------------------------------------------------------
-- Coda job condivisa (claim atomico + lease)
-- -----------------------------------------------------------------------------
create table public.job_queue (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  client_id uuid,
  kind public.job_kind not null,
  agent_slug text,
  automation_id text,
  payload jsonb not null default '{}'::jsonb,
  status public.job_status not null default 'queued',
  priority integer not null default 0,
  run_at timestamptz not null default now(),
  attempts integer not null default 0 check (attempts >= 0),
  max_attempts integer not null default 3 check (max_attempts > 0),
  required_capabilities text[] not null default '{}',
  target_device_id uuid references public.devices (id) on delete set null,
  source public.job_source not null,
  dedupe_key text,
  claimed_by uuid references public.devices (id) on delete set null,
  claimed_at timestamptz,
  lease_until timestamptz,
  last_error text,
  result jsonb,
  run_id uuid references public.runs (id) on delete set null,
  created_by uuid default auth.uid() references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  completed_at timestamptz,
  unique (workspace_id, dedupe_key),
  foreign key (workspace_id, client_id) references public.clients (workspace_id, id) on delete cascade,
  foreign key (workspace_id, agent_slug) references public.agents (workspace_id, slug) on update cascade
);
create index job_queue_claimable_idx on public.job_queue (workspace_id, priority desc, run_at) where status = 'queued';
create index job_queue_leases_idx on public.job_queue (lease_until) where status in ('claimed', 'running');
create index job_queue_claimed_by_idx on public.job_queue (claimed_by);
create index job_queue_target_idx on public.job_queue (target_device_id);
create index job_queue_client_idx on public.job_queue (workspace_id, client_id);
create index job_queue_agent_idx on public.job_queue (workspace_id, agent_slug);
create index job_queue_run_idx on public.job_queue (run_id);
create index job_queue_created_by_idx on public.job_queue (created_by);

alter table public.runs
  add constraint runs_job_fk foreign key (job_id) references public.job_queue (id) on delete set null;

-- -----------------------------------------------------------------------------
-- Collaborazione in tempo reale
-- -----------------------------------------------------------------------------
create table public.presence (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  device_id uuid references public.devices (id) on delete cascade,
  client_id uuid,
  view text,
  editing_draft_id uuid,
  last_seen_at timestamptz not null default now(),
  unique nulls not distinct (workspace_id, user_id, device_id),
  foreign key (workspace_id, client_id) references public.clients (workspace_id, id) on delete set null (client_id),
  foreign key (workspace_id, editing_draft_id) references public.drafts (workspace_id, id) on delete set null (editing_draft_id)
);
create index presence_ws_seen_idx on public.presence (workspace_id, last_seen_at desc);
create index presence_user_idx on public.presence (user_id);
create index presence_device_idx on public.presence (device_id);
create index presence_client_idx on public.presence (workspace_id, client_id);
create index presence_draft_idx on public.presence (workspace_id, editing_draft_id);

create table public.activity_feed (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  client_id uuid,
  actor_type public.actor_type not null,
  actor_user_id uuid references auth.users (id) on delete set null,
  actor_agent_slug text,
  type text not null check (type ~ '^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$'),
  summary text not null,
  subject_type text,
  subject_id text,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  check (actor_type <> 'person' or actor_user_id is not null),
  check (actor_type <> 'agent' or actor_agent_slug is not null),
  foreign key (workspace_id, client_id) references public.clients (workspace_id, id) on delete set null (client_id)
);
create index activity_feed_ws_idx on public.activity_feed (workspace_id, created_at desc);
create index activity_feed_client_idx on public.activity_feed (workspace_id, client_id, created_at desc);
create index activity_feed_actor_idx on public.activity_feed (actor_user_id);

-- -----------------------------------------------------------------------------
-- Agenti e automazioni per cliente
-- -----------------------------------------------------------------------------
create table public.client_agents (
  workspace_id uuid not null,
  client_id uuid not null,
  agent_slug text not null,
  enabled boolean not null default false,
  updated_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (client_id, agent_slug),
  foreign key (workspace_id, client_id) references public.clients (workspace_id, id) on delete cascade,
  foreign key (workspace_id, agent_slug) references public.agents (workspace_id, slug) on update cascade on delete cascade
);
create index client_agents_ws_agent_idx on public.client_agents (workspace_id, agent_slug);
create index client_agents_ws_client_idx on public.client_agents (workspace_id, client_id);
create index client_agents_updated_by_idx on public.client_agents (updated_by);

create table public.client_automations (
  workspace_id uuid not null,
  client_id uuid not null,
  agent_slug text not null,
  automation_id text not null,
  enabled boolean not null,
  options jsonb not null default '{}'::jsonb,
  updated_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (client_id, automation_id),
  check (automation_id like agent_slug || '.%'),
  foreign key (workspace_id, client_id) references public.clients (workspace_id, id) on delete cascade,
  foreign key (workspace_id, agent_slug) references public.agents (workspace_id, slug) on update cascade on delete cascade
);
create index client_automations_ws_agent_idx on public.client_automations (workspace_id, agent_slug);
create index client_automations_ws_client_idx on public.client_automations (workspace_id, client_id);
create index client_automations_updated_by_idx on public.client_automations (updated_by);

-- -----------------------------------------------------------------------------
-- Memoria condivisa (full-text in italiano)
-- -----------------------------------------------------------------------------
create table public.memory_entries (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  scope public.memory_scope not null,
  client_id uuid,
  sector_id uuid,
  agent_slug text,
  title text not null check (length(title) between 1 and 200),
  body text not null,
  author_type public.actor_type not null,
  author_user_id uuid references auth.users (id) on delete set null,
  author_agent_slug text,
  run_id uuid,
  confidence numeric(4, 3) check (confidence is null or confidence between 0 and 1),
  expires_at timestamptz,
  status public.memory_status not null default 'active',
  tags text[] not null default '{}',
  search tsvector generated always as (
    setweight(to_tsvector('italian'::regconfig, coalesce(title, '')), 'A')
    || setweight(to_tsvector('italian'::regconfig, coalesce(body, '')), 'B')
  ) stored,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, id),
  check (scope <> 'client' or client_id is not null),
  check (scope <> 'sector' or sector_id is not null),
  check (scope <> 'agent' or agent_slug is not null),
  check (author_type <> 'person' or author_user_id is not null),
  check (author_type <> 'agent' or author_agent_slug is not null),
  foreign key (workspace_id, client_id) references public.clients (workspace_id, id) on delete cascade,
  foreign key (workspace_id, sector_id) references public.sectors (workspace_id, id) on delete cascade,
  foreign key (workspace_id, agent_slug) references public.agents (workspace_id, slug) on update cascade on delete cascade,
  foreign key (workspace_id, run_id) references public.runs (workspace_id, id) on delete set null (run_id)
);
create index memory_entries_search_idx on public.memory_entries using gin (search);
create index memory_entries_scope_idx on public.memory_entries (workspace_id, scope, status);
create index memory_entries_client_idx on public.memory_entries (workspace_id, client_id);
create index memory_entries_sector_idx on public.memory_entries (workspace_id, sector_id);
create index memory_entries_agent_idx on public.memory_entries (workspace_id, agent_slug);
create index memory_entries_run_idx on public.memory_entries (workspace_id, run_id);
create index memory_entries_author_idx on public.memory_entries (author_user_id);

create table public.memory_links (
  workspace_id uuid not null,
  from_id uuid not null,
  to_id uuid not null,
  relation public.memory_relation not null default 'related',
  created_at timestamptz not null default now(),
  primary key (from_id, to_id, relation),
  check (from_id <> to_id),
  foreign key (workspace_id, from_id) references public.memory_entries (workspace_id, id) on delete cascade,
  foreign key (workspace_id, to_id) references public.memory_entries (workspace_id, id) on delete cascade
);
create index memory_links_to_idx on public.memory_links (workspace_id, to_id);
create index memory_links_from_idx on public.memory_links (workspace_id, from_id);

-- -----------------------------------------------------------------------------
-- Social: piano → cliente → contenuti → pubblicazione
-- -----------------------------------------------------------------------------
create table public.social_plans (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  client_id uuid not null,
  period text not null check (period ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  status public.social_plan_status not null default 'draft',
  current_version integer not null default 1 check (current_version > 0),
  internal_approved_by uuid references auth.users (id) on delete set null,
  internal_approved_at timestamptz,
  client_decision_recorded_by uuid references auth.users (id) on delete set null,
  client_decision_at timestamptz,
  client_notes text,
  content_approved_by uuid references auth.users (id) on delete set null,
  content_approved_at timestamptz,
  drive_link jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, id),
  unique (client_id, period),
  foreign key (workspace_id, client_id) references public.clients (workspace_id, id) on delete cascade
);
create index social_plans_ws_client_idx on public.social_plans (workspace_id, client_id);
create index social_plans_internal_idx on public.social_plans (internal_approved_by);
create index social_plans_client_rec_idx on public.social_plans (client_decision_recorded_by);
create index social_plans_content_idx on public.social_plans (content_approved_by);

create table public.social_plan_versions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  plan_id uuid not null,
  version integer not null check (version > 0),
  items jsonb not null default '[]'::jsonb,
  client_feedback text,
  created_by_agent text,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (plan_id, version),
  foreign key (workspace_id, plan_id) references public.social_plans (workspace_id, id) on delete cascade
);
create index social_plan_versions_ws_plan_idx on public.social_plan_versions (workspace_id, plan_id);
create index social_plan_versions_created_by_idx on public.social_plan_versions (created_by);

create table public.social_posts (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  plan_id uuid not null,
  client_id uuid not null,
  item_ref text not null,
  channel public.social_channel not null,
  scheduled_at timestamptz not null,
  caption text not null default '',
  assets jsonb not null default '[]'::jsonb,
  status public.social_post_status not null default 'scheduled',
  approved_by uuid references auth.users (id) on delete set null,
  external_id text,
  published_url text,
  published_at timestamptz,
  attempts integer not null default 0 check (attempts >= 0),
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (plan_id, item_ref, channel),
  unique (channel, external_id),
  foreign key (workspace_id, plan_id) references public.social_plans (workspace_id, id) on delete cascade,
  foreign key (workspace_id, client_id) references public.clients (workspace_id, id) on delete cascade
);
create index social_posts_due_idx on public.social_posts (workspace_id, status, scheduled_at);
create index social_posts_ws_plan_idx on public.social_posts (workspace_id, plan_id);
create index social_posts_ws_client_idx on public.social_posts (workspace_id, client_id);
create index social_posts_approved_by_idx on public.social_posts (approved_by);

-- -----------------------------------------------------------------------------
-- Stato dei connettori (per persona e computer)
-- -----------------------------------------------------------------------------
create table public.connector_status (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  device_id uuid references public.devices (id) on delete cascade,
  connector_id text not null check (connector_id ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  light public.connector_light not null,
  account_label text,
  latency_ms integer check (latency_ms is null or latency_ms >= 0),
  detail text,
  last_checked_at timestamptz not null default now(),
  unique nulls not distinct (workspace_id, user_id, device_id, connector_id)
);
create index connector_status_user_idx on public.connector_status (user_id);
create index connector_status_device_idx on public.connector_status (device_id);

-- -----------------------------------------------------------------------------
-- Trigger updated_at
-- -----------------------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array[
    'workspace_settings', 'clients', 'agents', 'chains', 'drafts', 'lessons', 'job_queue',
    'memory_entries', 'social_plans', 'social_posts', 'client_agents', 'client_automations'
  ] loop
    execute format(
      'create trigger set_updated_at before update on public.%I for each row execute function private.set_updated_at()',
      t
    );
  end loop;
end;
$$;
