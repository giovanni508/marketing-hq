-- =============================================================================
-- HQ Lab · Bot Telegram (contratti 1.6, decisioni 143 e seguenti, disegno in docs/TELEGRAM.md)
--
-- Un bot per installazione, un gruppo (o un topic) per cliente. Le persone si collegano con un codice monouso
-- (`/start <codice>` in privato), un Capo o un Manager lega un gruppo a un cliente (`/collega <codice>`), e nel gruppo
-- legato un vocale o `/ordine …` diventa una PROPOSTA di ordine a Zeno che parte solo dopo [Vai].
--
-- Fiducia:
-- * le RPC "del bot" (consumo dei codici, mittente, proposte, pulsanti, coda in uscita, pulizia) sono SOLO del ruolo
--   di servizio, usato solo dal server fidato (Edge Function in produzione, livello server di Next in Fase 1): un
--   membro non può far agire il bot come un altro utente;
-- * le RPC per la UI (codici, scollega, gruppi) seguono i ruoli: niente codici ai Viewer, gruppi solo Capo o Manager
--   assegnato al cliente;
-- * il computer che trascrive un vocale consegna il testo con la sua sessione (`submit_telegram_transcript`), solo per
--   il job che ha preso: il testo diventa una proposta da confermare, mai un ordine;
-- * token del bot e segreto del webhook non entrano mai nel DB.
--
-- Cosa va nel gruppo lo decidono i trigger di questo file (uguali in Fase 1 e in produzione): messaggi di stato in
-- diretta, domande e avvisi degli agenti, bozze pronte, esito delle bozze, fine dell'ordine. Il server fa solo da
-- postino (`claim_telegram_outbox` → Bot API → `complete_telegram_outbox`) e compone i testi dal DB all'invio.
-- I trigger sui dati dell'app non bloccano mai l'app: un errore del bot diventa un avviso nel log del DB.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 0. Job di trascrizione (capacità `transcriber`). Il nuovo valore si usa solo dentro funzioni plpgsql (eseguite dopo
--    il commit della migrazione), mai in istruzioni di questo file.
-- -----------------------------------------------------------------------------
alter type public.job_kind add value if not exists 'transcription';

-- -----------------------------------------------------------------------------
-- 1. Funzioni di supporto
-- -----------------------------------------------------------------------------

-- Ruolo di una persona data (non di chi chiama): il bot agisce per conto della persona collegata.
create function private.role_of(p_workspace_id uuid, p_user_id uuid) returns public.member_role
language sql stable security definer
set search_path = ''
as $$
  select m.role from public.members m where m.workspace_id = p_workspace_id and m.user_id = p_user_id;
$$;

-- Come private.can_operate, per una persona data.
create function private.can_operate_as(p_workspace_id uuid, p_client_id uuid, p_user_id uuid) returns boolean
language sql stable security definer
set search_path = ''
as $$
  select case private.role_of(p_workspace_id, p_user_id)
    when 'capo' then true
    when 'manager' then p_client_id is null or exists (
      select 1 from public.client_assignments a where a.client_id = p_client_id and a.user_id = p_user_id)
    when 'operatore' then p_client_id is null or exists (
      select 1 from public.client_assignments a where a.client_id = p_client_id and a.user_id = p_user_id)
    else false
  end;
$$;

-- Come private.can_manage, per una persona data.
create function private.can_manage_as(p_workspace_id uuid, p_client_id uuid, p_user_id uuid) returns boolean
language sql stable security definer
set search_path = ''
as $$
  select case private.role_of(p_workspace_id, p_user_id)
    when 'capo' then true
    when 'manager' then p_client_id is null or exists (
      select 1 from public.client_assignments a where a.client_id = p_client_id and a.user_id = p_user_id)
    else false
  end;
$$;

-- Esadecimale casuale (gen_random_uuid usa il generatore forte di Postgres): codici da 20, token da 32 caratteri.
create function private.telegram_random_hex(p_len integer) returns text
language sql volatile security definer
set search_path = ''
as $$
  select left(md5(gen_random_uuid()::text || gen_random_uuid()::text), p_len);
$$;

-- Hash di un codice di collegamento: nel DB non resta mai il codice in chiaro.
create function private.telegram_code_hash(p_code text) returns text
language sql immutable security definer
set search_path = ''
as $$
  select encode(sha256(convert_to(p_code, 'UTF8')), 'hex');
$$;

-- -----------------------------------------------------------------------------
-- 2. Tabelle
-- -----------------------------------------------------------------------------

-- Persona ↔ account Telegram, uno a uno per workspace (e un account Telegram è di una sola persona: lo verifica il
-- consumo del codice). Togliere la persona dal workspace toglie il collegamento.
create table public.telegram_user_links (
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  telegram_user_id bigint not null check (telegram_user_id > 0),
  telegram_username text check (telegram_username is null or char_length(telegram_username) <= 64),
  telegram_first_name text check (telegram_first_name is null or char_length(telegram_first_name) <= 256),
  linked_at timestamptz not null default now(),
  last_seen_at timestamptz,
  primary key (workspace_id, user_id),
  unique (workspace_id, telegram_user_id),
  foreign key (workspace_id, user_id) references public.members (workspace_id, user_id) on delete cascade
);
create index telegram_user_links_tg_idx on public.telegram_user_links (telegram_user_id);
comment on table public.telegram_user_links is
  'Collegamento persona ↔ account Telegram (uno a uno). Si crea solo con consume_telegram_user_code (ruolo di servizio).';

-- Codici monouso (solo hash), 15 minuti.
create table public.telegram_link_codes (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  kind text not null check (kind in ('user', 'group')),
  code_hash text not null unique check (code_hash ~ '^[0-9a-f]{64}$'),
  created_by uuid not null references auth.users (id) on delete cascade,
  client_id uuid,
  expires_at timestamptz not null,
  used_at timestamptz,
  used_by_telegram_user_id bigint,
  created_at timestamptz not null default now(),
  check ((kind = 'group') = (client_id is not null)),
  foreign key (workspace_id, client_id) references public.clients (workspace_id, id) on delete cascade
);
create index telegram_link_codes_creator_idx on public.telegram_link_codes (workspace_id, created_by, kind);
create index telegram_link_codes_client_idx on public.telegram_link_codes (workspace_id, client_id);
comment on table public.telegram_link_codes is
  'Codici di collegamento (persona o gruppo): solo l''hash, monouso, 15 minuti. Nessun accesso diretto.';

-- Gruppo (o topic) ↔ cliente. Uno attivo per chat/topic (in tutta l'installazione) e uno attivo per cliente.
create table public.telegram_groups (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  client_id uuid not null,
  chat_id bigint not null check (chat_id < 0),
  message_thread_id bigint check (message_thread_id is null or message_thread_id > 0),
  title text check (title is null or char_length(title) <= 256),
  chat_type text not null check (chat_type in ('group', 'supergroup')),
  notify text not null default 'orders' check (notify in ('orders', 'all')),
  orders_per_hour integer not null default 10 check (orders_per_hour between 1 and 60),
  linked_by uuid references auth.users (id) on delete set null,
  linked_at timestamptz not null default now(),
  unlinked_at timestamptz,
  unlinked_by uuid references auth.users (id) on delete set null,
  unlink_reason text check (unlink_reason is null or unlink_reason in ('app', 'command', 'bot_removed', 'migrated')),
  unique (workspace_id, id),
  check ((unlinked_at is null) = (unlink_reason is null)),
  foreign key (workspace_id, client_id) references public.clients (workspace_id, id) on delete cascade
);
create unique index telegram_groups_active_chat_uidx
  on public.telegram_groups (chat_id, coalesce(message_thread_id, 0)) where unlinked_at is null;
create unique index telegram_groups_active_client_uidx
  on public.telegram_groups (client_id) where unlinked_at is null;
create index telegram_groups_ws_idx on public.telegram_groups (workspace_id, client_id);
create index telegram_groups_linked_by_idx on public.telegram_groups (linked_by);
create index telegram_groups_unlinked_by_idx on public.telegram_groups (unlinked_by);
comment on table public.telegram_groups is
  'Gruppi o topic di Telegram legati a un cliente (interni all''agenzia). Si legano solo con consume_telegram_group_code.';

-- Proposte di ordine: testo (scritto o trascritto) in attesa di [Vai].
create table public.telegram_order_proposals (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  client_id uuid not null,
  group_id uuid not null,
  chat_id bigint not null,
  message_thread_id bigint,
  source_message_id bigint not null check (source_message_id > 0),
  source text not null check (source in ('text', 'voice')),
  requested_by uuid not null references auth.users (id) on delete cascade,
  telegram_user_id bigint not null,
  text text check (text is null or char_length(text) between 1 and 1000),
  voice_duration_seconds integer check (voice_duration_seconds is null or voice_duration_seconds >= 0),
  voice_storage_path text check (voice_storage_path is null or char_length(voice_storage_path) <= 300),
  transcription_job_id uuid references public.job_queue (id) on delete set null,
  status text not null check (
    status in ('transcribing', 'pending', 'launching', 'launched', 'cancelled', 'expired', 'failed')),
  proposal_message_id bigint,
  confirmed_by uuid references auth.users (id) on delete set null,
  job_id uuid references public.job_queue (id) on delete set null,
  failure_reason text check (failure_reason is null or char_length(failure_reason) <= 500),
  expires_at timestamptz not null,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, id),
  unique (chat_id, source_message_id),
  check (text is not null or status in ('transcribing', 'failed', 'cancelled', 'expired')),
  foreign key (workspace_id, client_id) references public.clients (workspace_id, id) on delete cascade,
  foreign key (workspace_id, group_id) references public.telegram_groups (workspace_id, id) on delete cascade
);
create index telegram_order_proposals_group_time_idx on public.telegram_order_proposals (group_id, created_at desc);
create index telegram_order_proposals_status_idx on public.telegram_order_proposals (status, updated_at)
  where status in ('transcribing', 'pending', 'launching');
create index telegram_order_proposals_job_idx on public.telegram_order_proposals (job_id);
create index telegram_order_proposals_transcription_idx on public.telegram_order_proposals (transcription_job_id);
create index telegram_order_proposals_requested_by_idx on public.telegram_order_proposals (requested_by);
create index telegram_order_proposals_confirmed_by_idx on public.telegram_order_proposals (confirmed_by);
create index telegram_order_proposals_client_idx on public.telegram_order_proposals (workspace_id, client_id);
comment on table public.telegram_order_proposals is
  'Ordini mandati da Telegram: dati finché chi li ha mandati (o un Capo) non preme Vai. Scritti solo dalle RPC del bot.';

-- Pulsanti: token opaco nel callback_data (64 byte al massimo), ricontrollato a ogni pressione.
create table public.telegram_actions (
  token text primary key check (token ~ '^[0-9a-f]{32}$'),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  kind text not null check (kind in (
    'order_go', 'order_cancel', 'draft_approve', 'draft_reject', 'draft_approve_confirm', 'draft_reject_reason',
    'draft_confirm_cancel')),
  proposal_id uuid,
  draft_id uuid,
  chat_id bigint not null,
  message_thread_id bigint,
  outbox_id uuid,
  message_id bigint,
  for_user_id uuid references auth.users (id) on delete cascade,
  allow_capo boolean not null default false,
  expires_at timestamptz not null,
  used_at timestamptz,
  used_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default clock_timestamp(),
  check ((kind like 'order\_%') = (proposal_id is not null)),
  check ((kind like 'draft\_%') = (draft_id is not null)),
  foreign key (workspace_id, proposal_id) references public.telegram_order_proposals (workspace_id, id) on delete cascade,
  foreign key (workspace_id, draft_id) references public.drafts (workspace_id, id) on delete cascade
);
create index telegram_actions_proposal_idx on public.telegram_actions (proposal_id);
create index telegram_actions_draft_idx on public.telegram_actions (draft_id);
create index telegram_actions_outbox_idx on public.telegram_actions (outbox_id);
create index telegram_actions_message_idx on public.telegram_actions (chat_id, message_id);
create index telegram_actions_for_user_idx on public.telegram_actions (for_user_id);
create index telegram_actions_used_by_idx on public.telegram_actions (used_by);
create index telegram_actions_expiry_idx on public.telegram_actions (expires_at);
comment on table public.telegram_actions is
  'Pulsanti del bot (token opachi): chi può premerli e fino a quando. Nessun accesso diretto: claim_telegram_action.';

-- Messaggio di stato in diretta (uno per ordine), modificato man mano.
create table public.telegram_status_messages (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  client_id uuid not null,
  group_id uuid not null,
  proposal_id uuid not null unique,
  chat_id bigint not null,
  message_thread_id bigint,
  telegram_message_id bigint,
  state text not null default 'live' check (state in ('live', 'finished')),
  text_hash text check (text_hash is null or char_length(text_hash) <= 128),
  last_edit_at timestamptz,
  live_until timestamptz not null,
  finished_at timestamptz,
  created_at timestamptz not null default clock_timestamp(),
  check ((state = 'finished') = (finished_at is not null)),
  foreign key (workspace_id, client_id) references public.clients (workspace_id, id) on delete cascade,
  foreign key (workspace_id, group_id) references public.telegram_groups (workspace_id, id) on delete cascade,
  foreign key (workspace_id, proposal_id) references public.telegram_order_proposals (workspace_id, id) on delete cascade
);
create index telegram_status_live_client_idx on public.telegram_status_messages (client_id) where state = 'live';
create index telegram_status_group_idx on public.telegram_status_messages (group_id, state);
create index telegram_status_ws_idx on public.telegram_status_messages (workspace_id);
comment on table public.telegram_status_messages is
  'Diretta di un ordine nel gruppo: un messaggio modificato (al massimo ogni 3 s per gruppo). Solo ruolo di servizio.';

-- Coda dei messaggi in uscita: intenti (il testo si compone all'invio dal DB), ritmo per chat, tentativi.
create table public.telegram_outbox (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid references public.workspaces (id) on delete cascade,
  chat_id bigint not null,
  message_thread_id bigint,
  method text not null check (method in ('send', 'edit', 'answer_callback')),
  intent jsonb not null check (jsonb_typeof(intent) = 'object' and intent ? 'type'),
  target_message_id bigint,
  reply_to_message_id bigint,
  dedupe_key text unique check (dedupe_key is null or char_length(dedupe_key) <= 200),
  coalesce_key text check (coalesce_key is null or char_length(coalesce_key) <= 200),
  status text not null default 'queued' check (status in ('queued', 'sending', 'sent', 'failed', 'dropped')),
  attempts integer not null default 0 check (attempts >= 0),
  not_before timestamptz not null default now(),
  lease_until timestamptz,
  sent_at timestamptz,
  telegram_message_id bigint,
  error text check (error is null or char_length(error) <= 500),
  created_at timestamptz not null default clock_timestamp()
);
create unique index telegram_outbox_coalesce_uidx on public.telegram_outbox (coalesce_key) where status = 'queued';
create index telegram_outbox_ready_idx on public.telegram_outbox (status, not_before) where status in ('queued', 'sending');
create index telegram_outbox_chat_sent_idx on public.telegram_outbox (chat_id, sent_at desc) where sent_at is not null;
create index telegram_outbox_ws_idx on public.telegram_outbox (workspace_id);
create index telegram_outbox_intent_idx on public.telegram_outbox ((intent ->> 'type'), (intent ->> 'draftId'));
comment on table public.telegram_outbox is
  'Messaggi del bot in uscita (intenti, non testo libero). La svuota solo il server fidato con claim_telegram_outbox.';

-- Fuori da public (nessun workspace noto quando arrivano; mai esposte): update già visti e contatori anti-abuso.
create table private.telegram_updates (
  update_id bigint primary key,
  kind text not null,
  received_at timestamptz not null default now()
);
create table private.telegram_contacts (
  telegram_user_id bigint primary key,
  last_hint_at timestamptz,
  failed_codes integer not null default 0,
  failed_since timestamptz
);
revoke all on private.telegram_updates, private.telegram_contacts from public, anon, authenticated;
grant all on private.telegram_updates, private.telegram_contacts to service_role;

-- -----------------------------------------------------------------------------
-- 3. RLS e privilegi
-- -----------------------------------------------------------------------------
alter table public.telegram_user_links enable row level security;
alter table public.telegram_link_codes enable row level security;
alter table public.telegram_groups enable row level security;
alter table public.telegram_order_proposals enable row level security;
alter table public.telegram_actions enable row level security;
alter table public.telegram_status_messages enable row level security;
alter table public.telegram_outbox enable row level security;

revoke all on public.telegram_user_links, public.telegram_link_codes, public.telegram_groups,
  public.telegram_order_proposals, public.telegram_actions, public.telegram_status_messages, public.telegram_outbox
  from anon, authenticated;
grant all on public.telegram_user_links, public.telegram_link_codes, public.telegram_groups,
  public.telegram_order_proposals, public.telegram_actions, public.telegram_status_messages, public.telegram_outbox
  to service_role;

-- Collegamenti: il proprio; il Capo vede tutti quelli del workspace (pagina Team, telefono perso).
grant select on public.telegram_user_links to authenticated;
create policy "lettura: il proprio o il capo" on public.telegram_user_links for select to authenticated
  using (user_id = (select auth.uid()) or private.has_role(workspace_id, 'capo'));

-- Gruppi e proposte: i membri del workspace (come clienti e job). Scritture solo dalle RPC.
grant select on public.telegram_groups, public.telegram_order_proposals to authenticated;
create policy "lettura: membri del workspace" on public.telegram_groups for select to authenticated
  using (workspace_id in (select private.my_workspace_ids()));
create policy "lettura: membri del workspace" on public.telegram_order_proposals for select to authenticated
  using (workspace_id in (select private.my_workspace_ids()));

-- codici, pulsanti, messaggi di stato e coda: nessuna policy (nessun accesso con una sessione)

-- -----------------------------------------------------------------------------
-- 4. Coda in uscita: funzioni interne
-- -----------------------------------------------------------------------------

-- Mette in coda un intento. Con `p_dedupe_key` già presente non fa nulla; con `p_coalesce_key` già in coda nemmeno.
create function private.telegram_enqueue(
  p_workspace_id uuid,
  p_chat_id bigint,
  p_thread_id bigint,
  p_method text,
  p_intent jsonb,
  p_reply_to bigint default null,
  p_target bigint default null,
  p_dedupe_key text default null,
  p_coalesce_key text default null,
  p_not_before timestamptz default null
) returns uuid
language plpgsql security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if p_dedupe_key is not null and exists (select 1 from public.telegram_outbox o where o.dedupe_key = p_dedupe_key) then
    return null;
  end if;
  if p_coalesce_key is not null and exists (
    select 1 from public.telegram_outbox o where o.coalesce_key = p_coalesce_key and o.status = 'queued'
  ) then
    return null;
  end if;
  insert into public.telegram_outbox (
    workspace_id, chat_id, message_thread_id, method, intent, reply_to_message_id, target_message_id, dedupe_key,
    coalesce_key, not_before
  )
  values (
    p_workspace_id, p_chat_id, p_thread_id, p_method, p_intent, p_reply_to, p_target, p_dedupe_key, p_coalesce_key,
    coalesce(p_not_before, now())
  )
  on conflict do nothing
  returning id into v_id;
  return v_id;
end;
$$;

-- Un pulsante legato a un messaggio in coda.
create function private.telegram_new_action(
  p_workspace_id uuid,
  p_kind text,
  p_proposal_id uuid,
  p_draft_id uuid,
  p_chat_id bigint,
  p_thread_id bigint,
  p_outbox_id uuid,
  p_for_user_id uuid,
  p_allow_capo boolean,
  p_expires_at timestamptz
) returns text
language plpgsql security definer
set search_path = ''
as $$
declare
  v_token text := private.telegram_random_hex(32);
begin
  insert into public.telegram_actions (
    token, workspace_id, kind, proposal_id, draft_id, chat_id, message_thread_id, outbox_id, for_user_id, allow_capo,
    expires_at
  )
  values (
    v_token, p_workspace_id, p_kind, p_proposal_id, p_draft_id, p_chat_id, p_thread_id, p_outbox_id, p_for_user_id,
    p_allow_capo, p_expires_at
  );
  return v_token;
end;
$$;

-- Proposta pronta: messaggio "Ho capito: «…». Lo passo a Zeno per <cliente>?" con [Vai] [Annulla].
create function private.telegram_offer_proposal(p_proposal_id uuid) returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  p public.telegram_order_proposals;
  v_outbox uuid;
begin
  select * into p from public.telegram_order_proposals where id = p_proposal_id;
  v_outbox := private.telegram_enqueue(
    p.workspace_id, p.chat_id, p.message_thread_id, 'send',
    jsonb_build_object('type', 'order_proposal', 'proposalId', p.id),
    p.source_message_id, null, 'order_proposal:' || p.id::text
  );
  if v_outbox is null then
    return;
  end if;
  perform private.telegram_new_action(p.workspace_id, 'order_go', p.id, null, p.chat_id, p.message_thread_id,
    v_outbox, p.requested_by, true, p.expires_at);
  perform private.telegram_new_action(p.workspace_id, 'order_cancel', p.id, null, p.chat_id, p.message_thread_id,
    v_outbox, p.requested_by, true, p.expires_at);
end;
$$;

-- Esito della proposta (modifica del messaggio della proposta, senza pulsanti).
create function private.telegram_proposal_outcome(p_proposal_id uuid) returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  p public.telegram_order_proposals;
begin
  select * into p from public.telegram_order_proposals where id = p_proposal_id;
  -- una proposta mai mostrata (vocale non trascritto) non ha un messaggio da modificare: niente da fare qui
  if not exists (select 1 from public.telegram_outbox o where o.dedupe_key = 'order_proposal:' || p.id::text) then
    return;
  end if;
  perform private.telegram_enqueue(
    p.workspace_id, p.chat_id, p.message_thread_id, 'edit',
    jsonb_build_object('type', 'order_outcome', 'proposalId', p.id),
    null, null, 'order_outcome:' || p.id::text || ':' || p.status
  );
end;
$$;

-- Avviso a testo fisso.
create function private.telegram_notice(
  p_workspace_id uuid, p_chat_id bigint, p_thread_id bigint, p_notice text, p_reply_to bigint,
  p_client_id uuid default null, p_dedupe_key text default null
) returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  perform private.telegram_enqueue(
    p_workspace_id, p_chat_id, p_thread_id, 'send',
    jsonb_strip_nulls(jsonb_build_object('type', 'notice', 'notice', p_notice, 'clientId', p_client_id)),
    p_reply_to, null, p_dedupe_key
  );
end;
$$;

-- Aggiornamento del messaggio di stato: il primo invio una volta sola, poi modifiche accorpate e distanziate.
create function private.telegram_refresh_status(p_status_id uuid) returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  s public.telegram_status_messages;
  v_intent jsonb;
begin
  select * into s from public.telegram_status_messages where id = p_status_id;
  if not found then
    return;
  end if;
  v_intent := jsonb_build_object('type', 'status', 'statusMessageId', s.id);
  if not exists (select 1 from public.telegram_outbox o where o.dedupe_key = 'status_send:' || s.id::text) then
    perform private.telegram_enqueue(s.workspace_id, s.chat_id, s.message_thread_id, 'send', v_intent,
      null, null, 'status_send:' || s.id::text);
    return;
  end if;
  perform private.telegram_enqueue(s.workspace_id, s.chat_id, s.message_thread_id, 'edit', v_intent,
    null, null, null, 'status_edit:' || s.id::text,
    greatest(now(), coalesce(s.last_edit_at, now()) + interval '3 seconds'));
end;
$$;

-- Fine della diretta: ultima modifica (stato finale) e messaggio "fatto / non riuscito".
create function private.telegram_finish_status(p_status_id uuid) returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  s public.telegram_status_messages;
begin
  update public.telegram_status_messages
  set state = 'finished', finished_at = now()
  where id = p_status_id and state = 'live'
  returning * into s;
  if not found then
    return;
  end if;
  perform private.telegram_refresh_status(s.id);
  perform private.telegram_enqueue(s.workspace_id, s.chat_id, s.message_thread_id, 'send',
    jsonb_build_object('type', 'order_done', 'statusMessageId', s.id), null, null, 'order_done:' || s.id::text);
end;
$$;

-- Gruppo scollegato: diretta chiusa, proposte aperte annullate, coda verso quella chat svuotata (salvo l'avviso).
create function private.telegram_after_unlink(p_group_id uuid) returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  g public.telegram_groups;
begin
  select * into g from public.telegram_groups where id = p_group_id;
  update public.telegram_status_messages set state = 'finished', finished_at = now()
  where group_id = g.id and state = 'live';
  update public.telegram_order_proposals set status = 'cancelled', updated_at = now()
  where group_id = g.id and status in ('transcribing', 'pending');
  update public.telegram_outbox set status = 'dropped', error = 'gruppo scollegato'
  where chat_id = g.chat_id and message_thread_id is not distinct from g.message_thread_id and status = 'queued';
end;
$$;

-- -----------------------------------------------------------------------------
-- 5. RPC per la UI (sessione della persona)
-- -----------------------------------------------------------------------------

-- Codice per collegare il proprio account Telegram (`/start <codice>` in privato al bot). Non Viewer.
create function public.create_telegram_user_code(p_workspace_id uuid) returns jsonb
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  v_code text;
  v_exp timestamptz := now() + interval '15 minutes';
begin
  if auth.uid() is null then
    raise exception 'serve una sessione' using errcode = '42501';
  end if;
  if private.role_in(p_workspace_id) is null or private.role_in(p_workspace_id) = 'viewer' then
    raise exception 'permesso negato: il ruolo Viewer non collega Telegram (dal bot non potrebbe fare nulla)'
      using errcode = '42501';
  end if;
  if (select count(*) from public.telegram_link_codes c
      where c.created_by = auth.uid() and c.created_at > now() - interval '1 hour') >= 10 then
    raise exception 'troppi codici nell''ultima ora: riprova più tardi' using errcode = '54000';
  end if;
  -- un solo codice valido per persona: i precedenti non usati scadono
  update public.telegram_link_codes c set expires_at = now()
  where c.workspace_id = p_workspace_id and c.kind = 'user' and c.created_by = auth.uid()
    and c.used_at is null and c.expires_at > now();
  v_code := private.telegram_random_hex(20);
  insert into public.telegram_link_codes (workspace_id, kind, code_hash, created_by, expires_at)
  values (p_workspace_id, 'user', private.telegram_code_hash(v_code), auth.uid(), v_exp);
  return jsonb_build_object('kind', 'user', 'code', v_code, 'expiresAt', v_exp);
end;
$$;

-- Codice per legare un gruppo a un cliente (`/collega <codice>` nel gruppo). Capo, o Manager assegnato al cliente.
create function public.create_telegram_group_code(p_client_id uuid) returns jsonb
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  v_ws uuid;
  v_code text;
  v_exp timestamptz := now() + interval '15 minutes';
begin
  select c.workspace_id into v_ws from public.clients c where c.id = p_client_id;
  if v_ws is null or auth.uid() is null or not private.can_manage(v_ws, p_client_id) then
    raise exception 'permesso negato: un gruppo lo lega il Capo o un Manager assegnato al cliente'
      using errcode = '42501';
  end if;
  if (select count(*) from public.telegram_link_codes c
      where c.created_by = auth.uid() and c.created_at > now() - interval '1 hour') >= 10 then
    raise exception 'troppi codici nell''ultima ora: riprova più tardi' using errcode = '54000';
  end if;
  update public.telegram_link_codes c set expires_at = now()
  where c.workspace_id = v_ws and c.kind = 'group' and c.client_id = p_client_id and c.created_by = auth.uid()
    and c.used_at is null and c.expires_at > now();
  v_code := private.telegram_random_hex(20);
  insert into public.telegram_link_codes (workspace_id, kind, code_hash, created_by, client_id, expires_at)
  values (v_ws, 'group', private.telegram_code_hash(v_code), auth.uid(), p_client_id, v_exp);
  return jsonb_build_object('kind', 'group', 'code', v_code, 'expiresAt', v_exp);
end;
$$;

-- Scollega un account: il proprio, o quello di chiunque per il Capo (telefono perso, account rubato). I pulsanti
-- riservati a quella persona smettono di funzionare subito.
create function public.unlink_telegram_user(p_workspace_id uuid, p_user_id uuid) returns boolean
language plpgsql security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or (p_user_id is distinct from auth.uid() and not private.has_role(p_workspace_id, 'capo')) then
    raise exception 'permesso negato: si scollega il proprio account (il Capo anche quello degli altri)'
      using errcode = '42501';
  end if;
  update public.telegram_actions a set expires_at = now()
  where a.workspace_id = p_workspace_id and a.for_user_id = p_user_id and a.used_at is null and a.expires_at > now();
  delete from public.telegram_user_links l where l.workspace_id = p_workspace_id and l.user_id = p_user_id;
  return found;
end;
$$;

-- Scollega un gruppo dall'app. Capo, o Manager assegnato al cliente.
create function public.unlink_telegram_group(p_group_id uuid) returns public.telegram_groups
language plpgsql security definer
set search_path = ''
as $$
declare
  g public.telegram_groups;
begin
  select * into g from public.telegram_groups where id = p_group_id for update;
  if not found or auth.uid() is null or not private.can_manage(g.workspace_id, g.client_id) then
    raise exception 'permesso negato: un gruppo lo scollega il Capo o un Manager assegnato al cliente'
      using errcode = '42501';
  end if;
  if g.unlinked_at is not null then
    return g;
  end if;
  update public.telegram_groups set unlinked_at = now(), unlinked_by = auth.uid(), unlink_reason = 'app'
  where id = g.id returning * into g;
  perform private.telegram_after_unlink(g.id);
  perform private.telegram_notice(g.workspace_id, g.chat_id, g.message_thread_id, 'group_unlinked', null, g.client_id);
  return g;
end;
$$;

-- Notifiche e tetto orario degli ordini di un gruppo. Capo, o Manager assegnato al cliente.
create function public.update_telegram_group(
  p_group_id uuid, p_notify text default null, p_orders_per_hour integer default null
) returns public.telegram_groups
language plpgsql security definer
set search_path = ''
as $$
declare
  g public.telegram_groups;
begin
  select * into g from public.telegram_groups where id = p_group_id for update;
  if not found or auth.uid() is null or not private.can_manage(g.workspace_id, g.client_id) then
    raise exception 'permesso negato: un gruppo lo gestisce il Capo o un Manager assegnato al cliente'
      using errcode = '42501';
  end if;
  if g.unlinked_at is not null then
    raise exception 'gruppo scollegato' using errcode = '55000';
  end if;
  update public.telegram_groups
  set notify = coalesce(p_notify, notify), orders_per_hour = coalesce(p_orders_per_hour, orders_per_hour)
  where id = g.id returning * into g;
  return g;
end;
$$;

-- Il computer che ha preso il job di trascrizione consegna il testo (o l'errore). Il testo diventa una proposta da
-- confermare con [Vai]: mai un ordine. Chiude il job.
create function public.submit_telegram_transcript(p_job_id uuid, p_device_id uuid, p_result jsonb)
returns public.telegram_order_proposals
language plpgsql security definer
set search_path = ''
as $$
declare
  v_job public.job_queue;
  p public.telegram_order_proposals;
  v_ok boolean := coalesce((p_result ->> 'ok')::boolean, false);
  v_text text := btrim(coalesce(p_result ->> 'text', ''));
  v_error text := left(coalesce(p_result ->> 'error', 'trascrizione non riuscita'), 300);
begin
  v_job := private.owned_job(p_job_id, p_device_id);
  if v_job.kind::text <> 'transcription' then
    raise exception 'il job non è una trascrizione' using errcode = '22023';
  end if;
  select * into p from public.telegram_order_proposals
  where transcription_job_id = v_job.id and workspace_id = v_job.workspace_id for update;
  if not found or p.status <> 'transcribing' then
    raise exception 'la proposta non attende più questa trascrizione' using errcode = '55000';
  end if;

  if v_ok and char_length(v_text) between 1 and 1000 then
    update public.telegram_order_proposals
    set text = v_text, status = 'pending', expires_at = now() + interval '30 minutes', updated_at = now()
    where id = p.id returning * into p;
    perform private.telegram_offer_proposal(p.id);
  else
    update public.telegram_order_proposals
    set status = 'failed', updated_at = now(),
        failure_reason = case when v_ok and char_length(v_text) > 1000 then 'too_long'
                              when v_ok then 'empty' else 'transcription_failed: ' || v_error end
    where id = p.id returning * into p;
    perform private.telegram_notice(p.workspace_id, p.chat_id, p.message_thread_id,
      case when v_ok and char_length(v_text) > 1000 then 'order_too_long'
           when v_ok then 'order_empty' else 'transcription_failed' end,
      p.source_message_id, p.client_id, 'transcript_failed:' || p.id::text);
  end if;

  update public.job_queue
  set status = case when v_ok then 'succeeded'::public.job_status else 'failed'::public.job_status end,
      result = jsonb_build_object('proposalId', p.id, 'ok', v_ok),
      last_error = case when v_ok then null else v_error end,
      completed_at = now(), lease_until = null
  where id = v_job.id;
  return p;
end;
$$;

-- -----------------------------------------------------------------------------
-- 6. RPC del bot (SOLO ruolo di servizio, server fidato)
-- -----------------------------------------------------------------------------

-- Update già visto? (Telegram ripete il webhook finché non riceve 200.)
create function public.record_telegram_update(p_update_id bigint, p_kind text) returns boolean
language plpgsql security definer
set search_path = ''
as $$
begin
  insert into private.telegram_updates (update_id, kind) values (p_update_id, left(coalesce(p_kind, 'other'), 32))
  on conflict do nothing;
  return found;
end;
$$;

-- Al massimo un "collega il tuo account dall'app" al giorno per account Telegram sconosciuto.
create function public.telegram_should_hint(p_telegram_user_id bigint) returns boolean
language plpgsql security definer
set search_path = ''
as $$
begin
  insert into private.telegram_contacts as c (telegram_user_id, last_hint_at)
  values (p_telegram_user_id, now())
  on conflict (telegram_user_id) do update set last_hint_at = now()
  where c.last_hint_at is null or c.last_hint_at < now() - interval '24 hours';
  return found;
end;
$$;

-- Tentativi falliti di codice: oltre 5 in un'ora, i codici di quell'account si rifiutano per un'ora.
create function private.telegram_code_rate_limited(p_telegram_user_id bigint) returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from private.telegram_contacts c
    where c.telegram_user_id = p_telegram_user_id and c.failed_codes >= 5
      and c.failed_since > now() - interval '1 hour'
  );
$$;

create function private.telegram_code_failed(p_telegram_user_id bigint) returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  insert into private.telegram_contacts as c (telegram_user_id, failed_codes, failed_since)
  values (p_telegram_user_id, 1, now())
  on conflict (telegram_user_id) do update set
    failed_codes = case when c.failed_since is null or c.failed_since < now() - interval '1 hour' then 1
                        else c.failed_codes + 1 end,
    failed_since = case when c.failed_since is null or c.failed_since < now() - interval '1 hour' then now()
                        else c.failed_since end;
end;
$$;

-- Codice valido del tipo atteso (riga bloccata per l'aggiornamento: `o_code_id`); altrimenti l'esito da restituire.
create function private.telegram_take_code(
  p_code text, p_kind text, p_telegram_user_id bigint, out o_code_id uuid, out o_status text
)
language plpgsql security definer
set search_path = ''
as $$
declare
  c public.telegram_link_codes;
begin
  o_status := 'ok';
  if private.telegram_code_rate_limited(p_telegram_user_id) then
    o_status := 'rate_limited';
    return;
  end if;
  if p_code is null or p_code !~ '^[0-9a-f]{20}$' then
    perform private.telegram_code_failed(p_telegram_user_id);
    o_status := 'invalid';
    return;
  end if;
  select * into c from public.telegram_link_codes x
  where x.code_hash = private.telegram_code_hash(p_code) for update;
  if not found then
    perform private.telegram_code_failed(p_telegram_user_id);
    o_status := 'invalid';
  elsif c.kind <> p_kind then
    o_status := 'wrong_kind';
  elsif c.used_at is not null then
    o_status := 'used';
  elsif c.expires_at <= now() then
    o_status := 'expired';
  else
    o_code_id := c.id;
  end if;
end;
$$;

-- `/start <codice>` in privato: lega l'account Telegram alla persona che ha generato il codice.
create function public.consume_telegram_user_code(
  p_code text, p_telegram_user_id bigint, p_username text default null, p_first_name text default null
) returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_code public.telegram_link_codes;
  v_code_id uuid;
  v_status text;
begin
  select t.o_code_id, t.o_status into v_code_id, v_status
  from private.telegram_take_code(p_code, 'user', p_telegram_user_id) t;
  select * into v_code from public.telegram_link_codes where id = v_code_id;
  if v_status <> 'ok' then
    return jsonb_build_object('status', v_status, 'workspaceId', null, 'userId', null);
  end if;
  if private.role_of(v_code.workspace_id, v_code.created_by) is null
     or private.role_of(v_code.workspace_id, v_code.created_by) = 'viewer' then
    return jsonb_build_object('status', 'not_allowed', 'workspaceId', null, 'userId', null);
  end if;
  -- un account Telegram è di una sola persona (in tutta l'installazione)
  if exists (
    select 1 from public.telegram_user_links l
    where l.telegram_user_id = p_telegram_user_id and l.user_id <> v_code.created_by
  ) then
    return jsonb_build_object('status', 'telegram_taken', 'workspaceId', null, 'userId', null);
  end if;
  update public.telegram_link_codes set used_at = now(), used_by_telegram_user_id = p_telegram_user_id
  where id = v_code.id;
  -- un nuovo account sostituisce il precedente della persona: i suoi pulsanti personali restano della persona
  insert into public.telegram_user_links (
    workspace_id, user_id, telegram_user_id, telegram_username, telegram_first_name, linked_at, last_seen_at
  )
  values (
    v_code.workspace_id, v_code.created_by, p_telegram_user_id, left(p_username, 64), left(p_first_name, 256), now(),
    now()
  )
  on conflict (workspace_id, user_id) do update set
    telegram_user_id = excluded.telegram_user_id, telegram_username = excluded.telegram_username,
    telegram_first_name = excluded.telegram_first_name, linked_at = now(), last_seen_at = now();
  return jsonb_build_object('status', 'ok', 'workspaceId', v_code.workspace_id, 'userId', v_code.created_by);
end;
$$;

-- Gruppo attivo di una chat/topic: prima il topic esatto, poi il gruppo intero.
create function private.telegram_group_for(p_chat_id bigint, p_thread_id bigint) returns public.telegram_groups
language sql stable security definer
set search_path = ''
as $$
  select g.* from public.telegram_groups g
  where g.chat_id = p_chat_id and g.unlinked_at is null
    and (g.message_thread_id = p_thread_id or g.message_thread_id is null)
  order by g.message_thread_id is null
  limit 1;
$$;

-- Chi scrive in un gruppo: gruppo legato, persona collegata nel suo workspace, ruolo e permessi su quel cliente.
create function public.resolve_telegram_sender(p_chat_id bigint, p_thread_id bigint, p_telegram_user_id bigint)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  g public.telegram_groups;
  v_user uuid;
  v_role public.member_role;
begin
  g := private.telegram_group_for(p_chat_id, p_thread_id);
  if g.id is null then
    return jsonb_build_object('groupId', null, 'workspaceId', null, 'clientId', null, 'userId', null, 'role', null,
      'canOrder', false, 'canManage', false);
  end if;
  update public.telegram_user_links l set last_seen_at = now()
  where l.workspace_id = g.workspace_id and l.telegram_user_id = p_telegram_user_id
  returning l.user_id into v_user;
  v_role := private.role_of(g.workspace_id, v_user);
  return jsonb_build_object(
    'groupId', g.id, 'workspaceId', g.workspace_id, 'clientId', g.client_id, 'userId', v_user, 'role', v_role,
    'canOrder', coalesce(v_role <> 'viewer' and private.can_operate_as(g.workspace_id, g.client_id, v_user), false),
    'canManage', coalesce(private.can_manage_as(g.workspace_id, g.client_id, v_user), false)
  );
end;
$$;

-- `/collega <codice>` (o `/start <codice>` dal link "aggiungi al gruppo"): lega il gruppo o il topic al cliente del
-- codice. Chi scrive deve essere collegato nel workspace del codice ed essere Capo o Manager assegnato al cliente.
create function public.consume_telegram_group_code(
  p_code text,
  p_telegram_user_id bigint,
  p_chat_id bigint,
  p_thread_id bigint,
  p_chat_type text,
  p_title text default null
) returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_code public.telegram_link_codes;
  v_code_id uuid;
  v_status text;
  v_user uuid;
  g public.telegram_groups;
  v_none jsonb := jsonb_build_object('groupId', null, 'clientId', null, 'workspaceId', null);
begin
  if p_chat_type not in ('group', 'supergroup') or p_chat_id >= 0 then
    return v_none || jsonb_build_object('status', 'not_a_group');
  end if;
  select t.o_code_id, t.o_status into v_code_id, v_status
  from private.telegram_take_code(p_code, 'group', p_telegram_user_id) t;
  select * into v_code from public.telegram_link_codes where id = v_code_id;
  if v_status <> 'ok' then
    return v_none || jsonb_build_object('status', v_status);
  end if;
  select l.user_id into v_user from public.telegram_user_links l
  where l.workspace_id = v_code.workspace_id and l.telegram_user_id = p_telegram_user_id;
  if v_user is null then
    return v_none || jsonb_build_object('status', 'not_linked');
  end if;
  if not private.can_manage_as(v_code.workspace_id, v_code.client_id, v_user) then
    return v_none || jsonb_build_object('status', 'not_allowed');
  end if;
  -- serie per chat: due /collega insieme non legano due volte
  perform pg_advisory_xact_lock(hashtextextended('hq:telegram_chat:' || p_chat_id::text, 0));
  if exists (
    select 1 from public.telegram_groups x
    where x.chat_id = p_chat_id and coalesce(x.message_thread_id, 0) = coalesce(p_thread_id, 0)
      and x.unlinked_at is null
  ) then
    return v_none || jsonb_build_object('status', 'chat_taken');
  end if;
  if exists (select 1 from public.telegram_groups x where x.client_id = v_code.client_id and x.unlinked_at is null) then
    return v_none || jsonb_build_object('status', 'client_taken');
  end if;
  update public.telegram_link_codes set used_at = now(), used_by_telegram_user_id = p_telegram_user_id
  where id = v_code.id;
  insert into public.telegram_groups (workspace_id, client_id, chat_id, message_thread_id, title, chat_type, linked_by)
  values (v_code.workspace_id, v_code.client_id, p_chat_id, p_thread_id, left(p_title, 256), p_chat_type, v_user)
  returning * into g;
  return jsonb_build_object('status', 'ok', 'groupId', g.id, 'clientId', g.client_id, 'workspaceId', g.workspace_id);
end;
$$;

-- `/scollega` nel gruppo (persona che gestisce il cliente) o bot tolto dal gruppo (p_telegram_user_id null: tutti i
-- legami della chat).
create function public.unlink_telegram_chat(p_chat_id bigint, p_thread_id bigint, p_telegram_user_id bigint)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  g public.telegram_groups;
  v_user uuid;
begin
  if p_telegram_user_id is null then
    for g in
      update public.telegram_groups set unlinked_at = now(), unlink_reason = 'bot_removed'
      where chat_id = p_chat_id and unlinked_at is null returning *
    loop
      perform private.telegram_after_unlink(g.id);
    end loop;
    return jsonb_build_object('status', case when found then 'ok' else 'not_linked' end, 'groupId', g.id);
  end if;
  g := private.telegram_group_for(p_chat_id, p_thread_id);
  if g.id is null then
    return jsonb_build_object('status', 'not_linked', 'groupId', null);
  end if;
  select l.user_id into v_user from public.telegram_user_links l
  where l.workspace_id = g.workspace_id and l.telegram_user_id = p_telegram_user_id;
  if v_user is null or not private.can_manage_as(g.workspace_id, g.client_id, v_user) then
    return jsonb_build_object('status', 'not_allowed', 'groupId', g.id);
  end if;
  update public.telegram_groups set unlinked_at = now(), unlinked_by = v_user, unlink_reason = 'command'
  where id = g.id;
  perform private.telegram_after_unlink(g.id);
  return jsonb_build_object('status', 'ok', 'groupId', g.id);
end;
$$;

-- Gruppo diventato supergruppo: il legame passa al nuovo id (i messaggi vecchi non si modificano più).
create function public.migrate_telegram_chat(p_from_chat_id bigint, p_to_chat_id bigint) returns integer
language plpgsql security definer
set search_path = ''
as $$
declare
  v_n integer;
begin
  update public.telegram_status_messages set state = 'finished', finished_at = now()
  where chat_id = p_from_chat_id and state = 'live';
  update public.telegram_outbox set status = 'dropped', error = 'chat migrata'
  where chat_id = p_from_chat_id and status = 'queued';
  update public.telegram_groups set chat_id = p_to_chat_id, chat_type = 'supergroup'
  where chat_id = p_from_chat_id and unlinked_at is null;
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

-- Ordine dal gruppo: ricontrolla mittente e ruolo, tetto orario (atomico per gruppo), crea la proposta. Un testo è
-- subito una proposta con [Vai] [Annulla]; un vocale resta `transcribing` finché un computer non lo trascrive.
create function public.create_telegram_order(
  p_chat_id bigint,
  p_thread_id bigint,
  p_telegram_user_id bigint,
  p_source_message_id bigint,
  p_source text,
  p_text text default null,
  p_voice_duration_seconds integer default null
) returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  g public.telegram_groups;
  v_user uuid;
  v_text text := nullif(btrim(coalesce(p_text, '')), '');
  p public.telegram_order_proposals;
begin
  if p_source not in ('text', 'voice') then
    raise exception 'origine non valida' using errcode = '22023';
  end if;
  g := private.telegram_group_for(p_chat_id, p_thread_id);
  if g.id is null then
    return jsonb_build_object('status', 'not_linked', 'proposalId', null);
  end if;
  select l.user_id into v_user from public.telegram_user_links l
  where l.workspace_id = g.workspace_id and l.telegram_user_id = p_telegram_user_id;
  if v_user is null then
    return jsonb_build_object('status', 'not_linked', 'proposalId', null);
  end if;
  if private.role_of(g.workspace_id, v_user) = 'viewer'
     or not private.can_operate_as(g.workspace_id, g.client_id, v_user) then
    return jsonb_build_object('status', 'not_allowed', 'proposalId', null);
  end if;
  if exists (
    select 1 from public.telegram_order_proposals x
    where x.chat_id = p_chat_id and x.source_message_id = p_source_message_id
  ) then
    return jsonb_build_object('status', 'duplicate', 'proposalId', null);
  end if;
  if p_source = 'text' and v_text is null then
    return jsonb_build_object('status', 'empty', 'proposalId', null);
  end if;
  if p_source = 'text' and char_length(v_text) > 1000 then
    return jsonb_build_object('status', 'too_long', 'proposalId', null);
  end if;
  if p_source = 'voice' and coalesce(p_voice_duration_seconds, 0) > 120 then
    return jsonb_build_object('status', 'voice_too_long', 'proposalId', null);
  end if;

  perform pg_advisory_xact_lock(hashtextextended('hq:telegram_orders:' || g.id::text, 0));
  if (select count(*) from public.telegram_order_proposals x
      where x.group_id = g.id and x.created_at > now() - interval '1 hour') >= g.orders_per_hour then
    return jsonb_build_object('status', 'rate_limited', 'proposalId', null);
  end if;

  insert into public.telegram_order_proposals (
    workspace_id, client_id, group_id, chat_id, message_thread_id, source_message_id, source, requested_by,
    telegram_user_id, text, voice_duration_seconds, status, expires_at
  )
  values (
    g.workspace_id, g.client_id, g.id, p_chat_id, g.message_thread_id, p_source_message_id, p_source, v_user,
    p_telegram_user_id, case when p_source = 'text' then v_text end, p_voice_duration_seconds,
    case when p_source = 'text' then 'pending' else 'transcribing' end, now() + interval '30 minutes'
  )
  returning * into p;
  if p.status = 'pending' then
    perform private.telegram_offer_proposal(p.id);
  end if;
  return jsonb_build_object('status', 'ok', 'proposalId', p.id);
end;
$$;

-- Audio salvato nello Storage privato: job di trascrizione per un computer con il trascrittore acceso. Se nessuno è
-- online la proposta fallisce subito (`no_transcriber`: il bot dice "scrivilo con /ordine").
create function public.start_telegram_transcription(p_proposal_id uuid, p_storage_path text, p_mime_type text)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  p public.telegram_order_proposals;
  v_job uuid;
begin
  select * into p from public.telegram_order_proposals where id = p_proposal_id for update;
  if not found or p.status <> 'transcribing' or p.transcription_job_id is not null then
    return jsonb_build_object('status', 'stale', 'jobId', null);
  end if;
  if p_storage_path is null
     or p_storage_path !~ ('^' || p.workspace_id::text || '/' || p.id::text || '\.[a-z0-9]{2,5}$') then
    raise exception 'percorso dell''audio non valido: atteso <workspace>/<proposta>.<estensione>' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.devices d
    join public.members m on m.workspace_id = d.workspace_id and m.user_id = d.user_id and m.role <> 'viewer'
    where d.workspace_id = p.workspace_id and 'transcriber' = any (d.capabilities)
      and d.last_seen_at > now() - interval '120 seconds'
  ) then
    update public.telegram_order_proposals
    set status = 'failed', failure_reason = 'no_transcriber', voice_storage_path = p_storage_path, updated_at = now()
    where id = p.id;
    return jsonb_build_object('status', 'no_transcriber', 'jobId', null);
  end if;
  insert into public.job_queue (
    workspace_id, client_id, kind, payload, priority, required_capabilities, source, dedupe_key, max_attempts,
    created_by
  )
  values (
    p.workspace_id, p.client_id, 'transcription'::public.job_kind,
    jsonb_build_object('proposalId', p.id, 'storagePath', p_storage_path, 'mimeType', left(coalesce(p_mime_type, 'audio/ogg'), 64),
      'durationSeconds', coalesce(p.voice_duration_seconds, 0), 'language', 'it'),
    20, array['transcriber'], 'system', 'telegram:transcription:' || p.id::text, 2, p.requested_by
  )
  returning id into v_job;
  update public.telegram_order_proposals
  set transcription_job_id = v_job, voice_storage_path = p_storage_path, updated_at = now()
  where id = p.id;
  return jsonb_build_object('status', 'ok', 'jobId', v_job);
end;
$$;

-- Pressione di un pulsante (o risposta con il motivo di un rifiuto): ricontrolla tutto al momento e, se il pulsante è
-- monouso, lo consuma in modo atomico. Un pulsante non si consuma mai per chi non è autorizzato.
create function private.telegram_claim(
  p_token text, p_chat_id bigint, p_thread_id bigint, p_telegram_user_id bigint
) returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  a public.telegram_actions;
  v_user uuid;
  v_role public.member_role;
  p public.telegram_order_proposals;
  d public.drafts;
  v_client uuid;
  v_outbox uuid;
  v_exp timestamptz;
  v_base jsonb := jsonb_build_object('kind', null, 'workspaceId', null, 'userId', null, 'role', null,
    'clientId', null, 'proposalId', null, 'draftId', null);
begin
  if p_token is null or p_token !~ '^[0-9a-f]{32}$' then
    return v_base || jsonb_build_object('status', 'not_found');
  end if;
  select * into a from public.telegram_actions where token = p_token for update;
  if not found then
    return v_base || jsonb_build_object('status', 'not_found');
  end if;
  v_base := v_base || jsonb_build_object('kind', a.kind, 'workspaceId', a.workspace_id, 'proposalId', a.proposal_id,
    'draftId', a.draft_id);
  if a.chat_id <> p_chat_id or a.message_thread_id is distinct from p_thread_id then
    return v_base || jsonb_build_object('status', 'wrong_chat');
  end if;
  if a.used_at is not null then
    return v_base || jsonb_build_object('status', 'used');
  end if;
  if a.expires_at <= now() then
    return v_base || jsonb_build_object('status', 'expired');
  end if;
  update public.telegram_user_links l set last_seen_at = now()
  where l.workspace_id = a.workspace_id and l.telegram_user_id = p_telegram_user_id
  returning l.user_id into v_user;
  if v_user is null then
    return v_base || jsonb_build_object('status', 'not_linked');
  end if;
  v_role := private.role_of(a.workspace_id, v_user);
  v_base := v_base || jsonb_build_object('userId', v_user, 'role', v_role);
  if v_role is null
     or (a.for_user_id is not null and a.for_user_id <> v_user and not (a.allow_capo and v_role = 'capo')) then
    return v_base || jsonb_build_object('status', 'not_allowed');
  end if;

  if a.proposal_id is not null then
    select * into p from public.telegram_order_proposals where id = a.proposal_id for update;
    v_base := v_base || jsonb_build_object('clientId', p.client_id);
    if p.status <> 'pending' or p.expires_at <= now() then
      return v_base || jsonb_build_object('status', 'stale');
    end if;
    if a.kind = 'order_go' and (v_role = 'viewer' or not private.can_operate_as(p.workspace_id, p.client_id, v_user)) then
      return v_base || jsonb_build_object('status', 'not_allowed');
    end if;
    -- Vai e Annulla si consumano insieme
    update public.telegram_actions set used_at = now(), used_by = v_user
    where proposal_id = p.id and used_at is null;
    if a.kind = 'order_go' then
      update public.telegram_order_proposals set status = 'launching', confirmed_by = v_user, updated_at = now()
      where id = p.id;
    else
      update public.telegram_order_proposals set status = 'cancelled', updated_at = now() where id = p.id
      returning * into p;
      perform private.telegram_proposal_outcome(p.id);
    end if;
    return v_base || jsonb_build_object('status', 'ok');
  end if;

  -- bozze
  select * into d from public.drafts where id = a.draft_id;
  v_client := d.client_id;
  v_base := v_base || jsonb_build_object('clientId', v_client);
  if d.status <> 'pending' then
    return v_base || jsonb_build_object('status', 'stale');
  end if;
  -- spese e pubblicazioni solo nell'app; per le altre la regola di canDecideDraft (Capo, o Manager assegnato)
  if d.requires_capo or not (
    v_role = 'capo'
    or (v_role = 'manager' and (v_client is null or exists (
      select 1 from public.client_assignments ca where ca.client_id = v_client and ca.user_id = v_user)))
  ) then
    return v_base || jsonb_build_object('status', 'not_allowed');
  end if;

  if a.kind in ('draft_approve', 'draft_reject') then
    -- seconda conferma per chi ha premuto (una sola aperta alla volta per persona e bozza)
    if not exists (
      select 1 from public.telegram_actions x
      where x.draft_id = d.id and x.for_user_id = v_user and x.used_at is null and x.expires_at > now()
        and x.kind in ('draft_approve_confirm', 'draft_reject_reason')
    ) then
      v_exp := now() + interval '5 minutes';
      v_outbox := private.telegram_enqueue(a.workspace_id, a.chat_id, a.message_thread_id, 'send',
        jsonb_build_object('type', 'draft_confirm', 'draftId', d.id,
          'decision', case when a.kind = 'draft_approve' then 'approve' else 'reject' end, 'forUserId', v_user),
        a.message_id);
      perform private.telegram_new_action(a.workspace_id,
        case when a.kind = 'draft_approve' then 'draft_approve_confirm' else 'draft_reject_reason' end,
        null, d.id, a.chat_id, a.message_thread_id, v_outbox, v_user, false, v_exp);
      perform private.telegram_new_action(a.workspace_id, 'draft_confirm_cancel', null, d.id, a.chat_id,
        a.message_thread_id, v_outbox, v_user, false, v_exp);
    end if;
    return v_base || jsonb_build_object('status', 'ok');
  end if;

  -- seconda conferma (monouso): si consumano tutti i pulsanti di quel messaggio
  update public.telegram_actions set used_at = now(), used_by = v_user
  where outbox_id = a.outbox_id and used_at is null;
  if a.kind = 'draft_confirm_cancel' then
    perform private.telegram_enqueue(a.workspace_id, a.chat_id, a.message_thread_id, 'edit',
      jsonb_build_object('type', 'draft_confirm', 'draftId', d.id,
        'decision', case when exists (select 1 from public.telegram_actions x where x.outbox_id = a.outbox_id
          and x.kind = 'draft_reject_reason') then 'reject' else 'approve' end, 'forUserId', v_user),
      null, a.message_id, 'draft_confirm_closed:' || a.outbox_id::text);
  end if;
  return v_base || jsonb_build_object('status', 'ok');
end;
$$;

create function public.claim_telegram_action(
  p_token text, p_chat_id bigint, p_thread_id bigint, p_telegram_user_id bigint
) returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_kind text;
begin
  -- l'attesa del motivo si consuma solo con una risposta (claim_telegram_reply), non con un tocco
  select a.kind into v_kind from public.telegram_actions a where a.token = p_token;
  if v_kind = 'draft_reject_reason' then
    return jsonb_build_object('status', 'not_found', 'kind', null, 'workspaceId', null, 'userId', null, 'role', null,
      'clientId', null, 'proposalId', null, 'draftId', null);
  end if;
  return private.telegram_claim(p_token, p_chat_id, p_thread_id, p_telegram_user_id);
end;
$$;

-- Risposta al messaggio "scrivi il motivo" del bot: il testo della risposta sarà il motivo del rifiuto.
create function public.claim_telegram_reply(
  p_chat_id bigint, p_thread_id bigint, p_reply_to_message_id bigint, p_telegram_user_id bigint
) returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_token text;
begin
  select a.token into v_token from public.telegram_actions a
  where a.chat_id = p_chat_id and a.message_id = p_reply_to_message_id and a.kind = 'draft_reject_reason'
  order by a.created_at desc limit 1;
  return private.telegram_claim(v_token, p_chat_id, p_thread_id, p_telegram_user_id);
end;
$$;

-- Dopo il lancio (orderToFury COME la persona che ha premuto Vai): job registrato e diretta aperta, oppure il motivo
-- del rifiuto. Idempotente sullo stesso job.
create function public.finish_telegram_order_launch(p_proposal_id uuid, p_job_id uuid, p_error text default null)
returns public.telegram_order_proposals
language plpgsql security definer
set search_path = ''
as $$
declare
  p public.telegram_order_proposals;
  v_status uuid;
begin
  select * into p from public.telegram_order_proposals where id = p_proposal_id for update;
  if not found then
    raise exception 'proposta % inesistente', p_proposal_id using errcode = 'P0002';
  end if;
  if p.status = 'launched' and p.job_id is not distinct from p_job_id then
    return p;
  end if;
  if p.status <> 'launching' then
    raise exception 'la proposta non è in lancio (stato %)', p.status using errcode = '55000';
  end if;
  if p_job_id is not null then
    if not exists (
      select 1 from public.job_queue j
      where j.id = p_job_id and j.workspace_id = p.workspace_id and j.client_id is not distinct from p.client_id
        and j.created_by is not distinct from p.confirmed_by
    ) then
      raise exception 'il job non è il lancio di questo ordine' using errcode = '22023';
    end if;
    update public.telegram_order_proposals set status = 'launched', job_id = p_job_id, updated_at = now()
    where id = p.id returning * into p;
    insert into public.telegram_status_messages (
      workspace_id, client_id, group_id, proposal_id, chat_id, message_thread_id, live_until
    )
    values (p.workspace_id, p.client_id, p.group_id, p.id, p.chat_id, p.message_thread_id, now() + interval '3 hours')
    on conflict (proposal_id) do nothing
    returning id into v_status;
    if v_status is not null then
      perform private.telegram_refresh_status(v_status);
    end if;
  else
    update public.telegram_order_proposals
    set status = 'failed', failure_reason = left(coalesce(nullif(btrim(p_error), ''), 'lancio non riuscito'), 500),
        updated_at = now()
    where id = p.id returning * into p;
  end if;
  perform private.telegram_proposal_outcome(p.id);
  return p;
end;
$$;

-- Messaggi da mandare ora, rispettando il ritmo per chat: uno alla volta per chat, almeno 1 s tra due invii e 3 s tra
-- due modifiche, al massimo 18 al minuto. Le risposte ai tocchi passano sempre (non sono messaggi nel gruppo).
create function public.claim_telegram_outbox(p_limit integer default 10, p_lease_seconds integer default 30)
returns setof public.telegram_outbox
language plpgsql security definer
set search_path = ''
as $$
begin
  if p_limit is null or p_limit < 1 or p_limit > 100 or p_lease_seconds is null or p_lease_seconds < 5
     or p_lease_seconds > 600 then
    raise exception 'limite tra 1 e 100, lease tra 5 e 600 secondi' using errcode = '22023';
  end if;
  -- una presa alla volta: il ritmo per chat vale anche con più invocazioni contemporanee
  perform pg_advisory_xact_lock(hashtextextended('hq:telegram_outbox', 0));
  update public.telegram_outbox set status = 'queued', lease_until = null
  where status = 'sending' and lease_until < now();

  return query
  with eligible as (
    select o.id, o.chat_id, o.method, o.created_at
    from public.telegram_outbox o
    where o.status = 'queued' and o.not_before <= now()
      and (
        o.method = 'answer_callback'
        or (
          not exists (
            select 1 from public.telegram_outbox s
            where s.chat_id = o.chat_id and s.status = 'sending' and s.method <> 'answer_callback')
          and not exists (
            select 1 from public.telegram_outbox s
            where s.chat_id = o.chat_id and s.method <> 'answer_callback'
              and s.sent_at > now() - case when o.method = 'edit' then interval '3 seconds' else interval '1 second' end)
          and (select count(*) from public.telegram_outbox s
               where s.chat_id = o.chat_id and s.method <> 'answer_callback'
                 and s.sent_at > now() - interval '60 seconds') < 18
        )
      )
  ),
  firsts as (
    select e.id from eligible e where e.method = 'answer_callback'
    union all
    select x.id from (
      select distinct on (e.chat_id) e.id from eligible e where e.method <> 'answer_callback'
      order by e.chat_id, e.created_at
    ) x
  ),
  picked as (
    select o.id from public.telegram_outbox o
    where o.id in (select f.id from firsts f)
    order by (o.method = 'answer_callback') desc, o.created_at
    limit p_limit
    for update skip locked
  )
  update public.telegram_outbox o
  set status = 'sending', attempts = o.attempts + 1, lease_until = now() + make_interval(secs => p_lease_seconds)
  from picked
  where o.id = picked.id
  returning o.*;
end;
$$;

-- Esito di un invio. `p_result`: {"outcome":"sent","telegramMessageId":…} | {"outcome":"retry","retryAfterSeconds":…,
-- "error":…} | {"outcome":"dropped","error":…} | {"outcome":"failed","error":…,"forbidden":bool}.
create function public.complete_telegram_outbox(p_outbox_id uuid, p_result jsonb, p_text_hash text default null)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  o public.telegram_outbox;
  v_outcome text := p_result ->> 'outcome';
  v_msg bigint := nullif(p_result ->> 'telegramMessageId', '')::bigint;
  v_error text := left(p_result ->> 'error', 500);
  g public.telegram_groups;
begin
  select * into o from public.telegram_outbox where id = p_outbox_id for update;
  if not found or o.status <> 'sending' then
    return;
  end if;
  if v_outcome = 'sent' then
    update public.telegram_outbox
    set status = 'sent', sent_at = now(), lease_until = null, error = null,
        telegram_message_id = coalesce(v_msg, o.target_message_id)
    where id = o.id;
    if o.method = 'send' and v_msg is not null then
      update public.telegram_actions set message_id = v_msg where outbox_id = o.id;
      if o.intent ->> 'type' = 'order_proposal' then
        update public.telegram_order_proposals set proposal_message_id = v_msg
        where id = (o.intent ->> 'proposalId')::uuid;
      end if;
    end if;
    if o.intent ->> 'type' = 'status' then
      update public.telegram_status_messages
      set telegram_message_id = coalesce(telegram_message_id, case when o.method = 'send' then v_msg end),
          text_hash = coalesce(left(p_text_hash, 128), text_hash), last_edit_at = now()
      where id = (o.intent ->> 'statusMessageId')::uuid;
    end if;
  elsif v_outcome = 'retry' and o.attempts < 5 then
    update public.telegram_outbox
    set status = 'queued', lease_until = null, error = v_error,
        not_before = now() + make_interval(secs => least(greatest(coalesce((p_result ->> 'retryAfterSeconds')::integer, 5), 1), 3600))
    where id = o.id;
  elsif v_outcome = 'dropped' then
    update public.telegram_outbox set status = 'dropped', lease_until = null, error = v_error where id = o.id;
  else
    update public.telegram_outbox set status = 'failed', lease_until = null, error = coalesce(v_error, 'errore')
    where id = o.id;
    -- bot tolto dal gruppo o bloccato: il gruppo si scollega
    if coalesce((p_result ->> 'forbidden')::boolean, false) and o.chat_id < 0 then
      for g in
        update public.telegram_groups set unlinked_at = now(), unlink_reason = 'bot_removed'
        where chat_id = o.chat_id and unlinked_at is null returning *
      loop
        perform private.telegram_after_unlink(g.id);
      end loop;
    end if;
  end if;
end;
$$;

-- Scadenze e pulizia (ogni minuto: pg_cron in produzione, un intervallo del server in Fase 1).
create function public.telegram_sweep() returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  p public.telegram_order_proposals;
  v_job public.job_queue;
  v_expired integer := 0;
  v_finished integer := 0;
  v_recovered integer := 0;
  v_deleted integer := 0;
  v_n integer;
  v_id uuid;
begin
  -- proposte non confermate entro 30 minuti
  for p in
    update public.telegram_order_proposals set status = 'expired', updated_at = now()
    where status = 'pending' and expires_at <= now() returning *
  loop
    perform private.telegram_proposal_outcome(p.id);
    v_expired := v_expired + 1;
  end loop;

  -- lanci interrotti (server caduto tra Vai e il job): se il job c'è (chiave anti-doppione) l'ordine è partito
  for p in
    select * from public.telegram_order_proposals
    where status = 'launching' and updated_at < now() - interval '2 minutes' for update
  loop
    select * into v_job from public.job_queue j
    where j.workspace_id = p.workspace_id and j.dedupe_key = 'telegram:order:' || p.id::text;
    if found then
      perform public.finish_telegram_order_launch(p.id, v_job.id, null);
    else
      perform public.finish_telegram_order_launch(p.id, null, 'lancio interrotto: rimanda l''ordine');
    end if;
    v_recovered := v_recovered + 1;
  end loop;

  -- trascrizioni ferme da 10 minuti: job annullato, proposta fallita
  for p in
    select * from public.telegram_order_proposals
    where status = 'transcribing' and created_at < now() - interval '10 minutes' for update
  loop
    select * into v_job from public.job_queue where id = p.transcription_job_id;
    update public.job_queue set status = 'cancelled', completed_at = now(), lease_until = null
    where id = p.transcription_job_id and status in ('queued', 'claimed', 'running');
    update public.telegram_order_proposals
    set status = 'failed', updated_at = now(),
        failure_reason = case when v_job.id is null or v_job.claimed_by is null then 'no_transcriber'
                              else 'transcription_failed: tempo scaduto' end
    where id = p.id;
    perform private.telegram_notice(p.workspace_id, p.chat_id, p.message_thread_id,
      case when v_job.id is null or v_job.claimed_by is null then 'no_transcriber' else 'transcription_failed' end,
      p.source_message_id, p.client_id, 'transcript_failed:' || p.id::text);
  end loop;

  -- dirette oltre il tempo massimo
  for v_id in select s.id from public.telegram_status_messages s where s.state = 'live' and s.live_until <= now()
  loop
    perform private.telegram_finish_status(v_id);
    v_finished := v_finished + 1;
  end loop;

  -- pulizia
  delete from private.telegram_updates where received_at < now() - interval '7 days';
  delete from public.telegram_link_codes where expires_at < now() - interval '1 day';
  get diagnostics v_n = row_count;
  v_deleted := v_deleted + v_n;
  delete from public.telegram_actions where expires_at < now() - interval '7 days'
    or (used_at is not null and used_at < now() - interval '7 days');
  get diagnostics v_n = row_count;
  v_deleted := v_deleted + v_n;
  delete from public.telegram_outbox
  where status in ('sent', 'failed', 'dropped') and created_at < now() - interval '7 days'
    and not exists (select 1 from public.telegram_actions a where a.outbox_id = telegram_outbox.id);
  get diagnostics v_n = row_count;
  v_deleted := v_deleted + v_n;

  return jsonb_build_object('expiredProposals', v_expired, 'finishedStatus', v_finished,
    'recoveredLaunches', v_recovered, 'deleted', v_deleted);
end;
$$;

-- -----------------------------------------------------------------------------
-- 7. Trigger: cosa va nel gruppo (non bloccano mai l'app)
-- -----------------------------------------------------------------------------

-- Gruppi del cliente che ricevono domande, avvisi e bozze: `notify = all`, o con un ordine in diretta.
create function private.telegram_groups_to_notify(p_client_id uuid) returns setof public.telegram_groups
language sql stable security definer
set search_path = ''
as $$
  select g.* from public.telegram_groups g
  where g.client_id = p_client_id and g.unlinked_at is null
    and (g.notify = 'all' or exists (
      select 1 from public.telegram_status_messages s where s.group_id = g.id and s.state = 'live'));
$$;

-- Nuovo messaggio nel canale di un cliente: aggiorna le dirette; domande e avvisi degli agenti vanno nel gruppo.
create function private.telegram_on_chat_message() returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  v_id uuid;
  g public.telegram_groups;
begin
  if new.client_id is null then
    return null;
  end if;
  begin
    for v_id in select s.id from public.telegram_status_messages s where s.client_id = new.client_id and s.state = 'live'
    loop
      perform private.telegram_refresh_status(v_id);
    end loop;
    if new.author_type = 'agent' and new.kind in ('question', 'alert')
       and coalesce(new.dedupe_key, '') not like 'reply:%' then
      for g in select * from private.telegram_groups_to_notify(new.client_id)
      loop
        perform private.telegram_enqueue(g.workspace_id, g.chat_id, g.message_thread_id, 'send',
          jsonb_build_object('type', 'agent_message', 'chatMessageId', new.id), null, null,
          'agent_message:' || new.id::text || ':' || g.id::text);
      end loop;
    end if;
  exception when others then
    raise warning 'telegram: messaggio di chat non inoltrato (%)', sqlerrm;
  end;
  return null;
end;
$$;
create trigger telegram_on_chat_message after insert on public.chat_messages
  for each row execute function private.telegram_on_chat_message();

-- Nuova bozza di un cliente: "Bozza pronta" nel gruppo; [Approva] [Rifiuta] solo se non serve il Capo.
create function private.telegram_on_draft_created() returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  g public.telegram_groups;
  v_outbox uuid;
  v_exp timestamptz := now() + interval '72 hours';
begin
  if new.client_id is null or new.status <> 'pending' then
    return null;
  end if;
  begin
    for g in select * from private.telegram_groups_to_notify(new.client_id)
    loop
      v_outbox := private.telegram_enqueue(g.workspace_id, g.chat_id, g.message_thread_id, 'send',
        jsonb_build_object('type', 'draft_ready', 'draftId', new.id), null, null,
        'draft_ready:' || new.id::text || ':' || g.id::text);
      if v_outbox is not null and not new.requires_capo then
        perform private.telegram_new_action(g.workspace_id, 'draft_approve', null, new.id, g.chat_id,
          g.message_thread_id, v_outbox, null, false, v_exp);
        perform private.telegram_new_action(g.workspace_id, 'draft_reject', null, new.id, g.chat_id,
          g.message_thread_id, v_outbox, null, false, v_exp);
      end if;
    end loop;
  exception when others then
    raise warning 'telegram: bozza non annunciata (%)', sqlerrm;
  end;
  return null;
end;
$$;
create trigger telegram_on_draft_created after insert on public.drafts
  for each row execute function private.telegram_on_draft_created();

-- Bozza decisa (da Telegram o dall'app): il messaggio "Bozza pronta" perde i pulsanti e mostra l'esito.
create function private.telegram_on_draft_decided() returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  o public.telegram_outbox;
begin
  if old.status <> 'pending' or new.status = 'pending' then
    return null;
  end if;
  begin
    -- non ancora mandati: non servono più
    update public.telegram_outbox set status = 'dropped', error = 'bozza già decisa'
    where status = 'queued' and intent ->> 'type' in ('draft_ready', 'draft_confirm')
      and intent ->> 'draftId' = new.id::text;
    for o in
      select * from public.telegram_outbox x
      where x.intent ->> 'type' = 'draft_ready' and x.intent ->> 'draftId' = new.id::text
        and x.status in ('sent', 'sending')
    loop
      perform private.telegram_enqueue(o.workspace_id, o.chat_id, o.message_thread_id, 'edit',
        jsonb_build_object('type', 'draft_outcome', 'draftId', new.id), null, o.telegram_message_id,
        'draft_outcome:' || o.id::text);
    end loop;
  exception when others then
    raise warning 'telegram: esito della bozza non mostrato (%)', sqlerrm;
  end;
  return null;
end;
$$;
create trigger telegram_on_draft_decided after update of status on public.drafts
  for each row execute function private.telegram_on_draft_decided();

-- Run di un cliente che cambia stato: le dirette di quel cliente si aggiornano (agenti al lavoro).
create function private.telegram_on_run_status() returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if new.client_id is null or new.status is not distinct from old.status then
    return null;
  end if;
  begin
    for v_id in select s.id from public.telegram_status_messages s where s.client_id = new.client_id and s.state = 'live'
    loop
      perform private.telegram_refresh_status(v_id);
    end loop;
  exception when others then
    raise warning 'telegram: diretta non aggiornata (%)', sqlerrm;
  end;
  return null;
end;
$$;
create trigger telegram_on_run_status after update of status on public.runs
  for each row execute function private.telegram_on_run_status();

-- Job di un ordine o di una trascrizione che cambia stato: fine della diretta, trascrizione fallita.
create function private.telegram_on_job_status() returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  v_id uuid;
  p public.telegram_order_proposals;
begin
  if new.status is not distinct from old.status then
    return null;
  end if;
  begin
    if new.kind::text = 'transcription' then
      if new.status in ('failed', 'cancelled') then
        for p in
          update public.telegram_order_proposals
          set status = 'failed', updated_at = now(),
              failure_reason = left('transcription_failed: ' || coalesce(new.last_error, new.status::text), 500)
          where transcription_job_id = new.id and status = 'transcribing' returning *
        loop
          perform private.telegram_notice(p.workspace_id, p.chat_id, p.message_thread_id, 'transcription_failed',
            p.source_message_id, p.client_id, 'transcript_failed:' || p.id::text);
        end loop;
      end if;
      return null;
    end if;
    for v_id in
      select s.id from public.telegram_status_messages s
      join public.telegram_order_proposals x on x.id = s.proposal_id
      where x.job_id = new.id and s.state = 'live'
    loop
      if new.status in ('succeeded', 'failed', 'cancelled') then
        perform private.telegram_finish_status(v_id);
      else
        perform private.telegram_refresh_status(v_id);
      end if;
    end loop;
  exception when others then
    raise warning 'telegram: stato del job non riportato (%)', sqlerrm;
  end;
  return null;
end;
$$;
create trigger telegram_on_job_status after update of status on public.job_queue
  for each row execute function private.telegram_on_job_status();

-- -----------------------------------------------------------------------------
-- 8. Storage privato dei vocali (solo su Supabase: in PGlite lo schema storage non c'è)
-- -----------------------------------------------------------------------------

-- Legge l'audio di un vocale solo il computer (della persona della sessione) che ha preso il job di trascrizione,
-- mentre lo tiene. Il bot scrive e cancella con il ruolo di servizio.
create function private.telegram_voice_readable(p_object_name text) returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.telegram_order_proposals p
    join public.job_queue j on j.id = p.transcription_job_id
    join public.devices d on d.id = j.claimed_by
    where p.voice_storage_path = p_object_name and p.status = 'transcribing'
      and j.status in ('claimed', 'running') and d.user_id = (select auth.uid())
  );
$$;

do $$
begin
  if exists (
    select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'storage' and c.relname = 'objects'
  ) then
    execute $q$insert into storage.buckets (id, name, public) values ('telegram-voice', 'telegram-voice', false)
      on conflict (id) do nothing$q$;
    execute $q$create policy "telegram-voice: lettura del computer che trascrive" on storage.objects
      for select to authenticated
      using (bucket_id = 'telegram-voice' and private.telegram_voice_readable(name))$q$;
  end if;
end;
$$;

-- -----------------------------------------------------------------------------
-- 9. Privilegi delle funzioni
-- -----------------------------------------------------------------------------
revoke all on function private.role_of(uuid, uuid) from public, anon;
revoke all on function private.can_operate_as(uuid, uuid, uuid) from public, anon;
revoke all on function private.can_manage_as(uuid, uuid, uuid) from public, anon;
revoke all on function private.telegram_random_hex(integer) from public, anon, authenticated;
revoke all on function private.telegram_code_hash(text) from public, anon, authenticated;
revoke all on function private.telegram_enqueue(uuid, bigint, bigint, text, jsonb, bigint, bigint, text, text, timestamptz)
  from public, anon, authenticated;
revoke all on function private.telegram_new_action(uuid, text, uuid, uuid, bigint, bigint, uuid, uuid, boolean, timestamptz)
  from public, anon, authenticated;
revoke all on function private.telegram_offer_proposal(uuid) from public, anon, authenticated;
revoke all on function private.telegram_proposal_outcome(uuid) from public, anon, authenticated;
revoke all on function private.telegram_notice(uuid, bigint, bigint, text, bigint, uuid, text) from public, anon, authenticated;
revoke all on function private.telegram_refresh_status(uuid) from public, anon, authenticated;
revoke all on function private.telegram_finish_status(uuid) from public, anon, authenticated;
revoke all on function private.telegram_after_unlink(uuid) from public, anon, authenticated;
revoke all on function private.telegram_code_rate_limited(bigint) from public, anon, authenticated;
revoke all on function private.telegram_code_failed(bigint) from public, anon, authenticated;
revoke all on function private.telegram_take_code(text, text, bigint) from public, anon, authenticated;
revoke all on function private.telegram_group_for(bigint, bigint) from public, anon, authenticated;
revoke all on function private.telegram_claim(text, bigint, bigint, bigint) from public, anon, authenticated;
revoke all on function private.telegram_groups_to_notify(uuid) from public, anon, authenticated;
revoke all on function private.telegram_on_chat_message() from public, anon, authenticated;
revoke all on function private.telegram_on_draft_created() from public, anon, authenticated;
revoke all on function private.telegram_on_draft_decided() from public, anon, authenticated;
revoke all on function private.telegram_on_run_status() from public, anon, authenticated;
revoke all on function private.telegram_on_job_status() from public, anon, authenticated;
-- la policy dello Storage la valuta con la sessione del computer
revoke all on function private.telegram_voice_readable(text) from public, anon;
grant execute on function private.telegram_voice_readable(text) to authenticated, service_role;

-- per la UI: persone con una sessione
revoke all on function public.create_telegram_user_code(uuid) from public, anon;
revoke all on function public.create_telegram_group_code(uuid) from public, anon;
revoke all on function public.unlink_telegram_user(uuid, uuid) from public, anon;
revoke all on function public.unlink_telegram_group(uuid) from public, anon;
revoke all on function public.update_telegram_group(uuid, text, integer) from public, anon;
revoke all on function public.submit_telegram_transcript(uuid, uuid, jsonb) from public, anon;
grant execute on function public.create_telegram_user_code(uuid) to authenticated, service_role;
grant execute on function public.create_telegram_group_code(uuid) to authenticated, service_role;
grant execute on function public.unlink_telegram_user(uuid, uuid) to authenticated, service_role;
grant execute on function public.unlink_telegram_group(uuid) to authenticated, service_role;
grant execute on function public.update_telegram_group(uuid, text, integer) to authenticated, service_role;
grant execute on function public.submit_telegram_transcript(uuid, uuid, jsonb) to authenticated, service_role;

-- del bot: SOLO ruolo di servizio
revoke all on function public.record_telegram_update(bigint, text) from public, anon, authenticated;
revoke all on function public.telegram_should_hint(bigint) from public, anon, authenticated;
revoke all on function public.consume_telegram_user_code(text, bigint, text, text) from public, anon, authenticated;
revoke all on function public.resolve_telegram_sender(bigint, bigint, bigint) from public, anon, authenticated;
revoke all on function public.consume_telegram_group_code(text, bigint, bigint, bigint, text, text)
  from public, anon, authenticated;
revoke all on function public.unlink_telegram_chat(bigint, bigint, bigint) from public, anon, authenticated;
revoke all on function public.migrate_telegram_chat(bigint, bigint) from public, anon, authenticated;
revoke all on function public.create_telegram_order(bigint, bigint, bigint, bigint, text, text, integer)
  from public, anon, authenticated;
revoke all on function public.start_telegram_transcription(uuid, text, text) from public, anon, authenticated;
revoke all on function public.claim_telegram_action(text, bigint, bigint, bigint) from public, anon, authenticated;
revoke all on function public.claim_telegram_reply(bigint, bigint, bigint, bigint) from public, anon, authenticated;
revoke all on function public.finish_telegram_order_launch(uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.claim_telegram_outbox(integer, integer) from public, anon, authenticated;
revoke all on function public.complete_telegram_outbox(uuid, jsonb, text) from public, anon, authenticated;
revoke all on function public.telegram_sweep() from public, anon, authenticated;
grant execute on function public.record_telegram_update(bigint, text) to service_role;
grant execute on function public.telegram_should_hint(bigint) to service_role;
grant execute on function public.consume_telegram_user_code(text, bigint, text, text) to service_role;
grant execute on function public.resolve_telegram_sender(bigint, bigint, bigint) to service_role;
grant execute on function public.consume_telegram_group_code(text, bigint, bigint, bigint, text, text) to service_role;
grant execute on function public.unlink_telegram_chat(bigint, bigint, bigint) to service_role;
grant execute on function public.migrate_telegram_chat(bigint, bigint) to service_role;
grant execute on function public.create_telegram_order(bigint, bigint, bigint, bigint, text, text, integer) to service_role;
grant execute on function public.start_telegram_transcription(uuid, text, text) to service_role;
grant execute on function public.claim_telegram_action(text, bigint, bigint, bigint) to service_role;
grant execute on function public.claim_telegram_reply(bigint, bigint, bigint, bigint) to service_role;
grant execute on function public.finish_telegram_order_launch(uuid, uuid, text) to service_role;
grant execute on function public.claim_telegram_outbox(integer, integer) to service_role;
grant execute on function public.complete_telegram_outbox(uuid, jsonb, text) to service_role;
grant execute on function public.telegram_sweep() to service_role;

-- -----------------------------------------------------------------------------
-- 10. Realtime: la UI vede subito gruppi legati e collegamenti (postgres_changes rispetta le RLS)
-- -----------------------------------------------------------------------------
alter publication supabase_realtime add table public.telegram_groups, public.telegram_user_links;
