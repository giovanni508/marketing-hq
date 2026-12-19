-- =============================================================================
-- HQ Lab · Chat della squadra: risposte tra agenti (contratti 1.5, decisione 139)
--
-- Un messaggio di un AGENTE di tipo `handoff` o `question` che menziona altri agenti attivi fa rispondere ciascuno
-- di loro una volta, nello stesso canale (`reply_to`), con il modello leggero e senza strumenti.
-- 1. Interruttore e tetti per workspace (`workspace_settings`): acceso di default, 20 risposte all'ora, 3 per run;
--    li cambia solo il Capo (policy "modifica: capo" già esistente sulla tabella).
-- 2. `chat_reply_claims`: prenotazione atomica di una risposta PRIMA di chiamare il modello (RPC `claim_chat_reply`):
--    il DB verifica trigger, menzione, agente attivo, interruttore e tetti e prenota una volta sola per
--    `(messaggio, agente)`, anche tra più computer. Nessuno la legge o la scrive direttamente.
-- 3. Una risposta ha il marcatore `dedupe_key = 'reply:<messaggio>:<agente>'` (profondità 1: non è mai un trigger) e
--    il DB ne controlla la forma (trigger `chat_messages_reply_guard`): agente, tipo `status|result|question`,
--    risposta al messaggio prenotato (dalla stessa persona), nessuna menzione, nessuna run o bozza.
--    Le prenotazioni più vecchie di 7 giorni si cancellano a ogni prenotazione del workspace.
-- 4. Registro costi: token e costo virtuale delle chiamate a Claude registrate lì (risposte in chat, 0 €).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Interruttore e tetti
-- -----------------------------------------------------------------------------
alter table public.workspace_settings
  add column chat_agent_replies boolean not null default true,
  add column chat_replies_per_hour integer not null default 20 check (chat_replies_per_hour between 0 and 500),
  add column chat_replies_per_run integer not null default 3 check (chat_replies_per_run between 0 and 20);
comment on column public.workspace_settings.chat_agent_replies is
  'Risposte tra agenti in chat (modello leggero, senza strumenti). Acceso di default; lo cambia solo il Capo.';
comment on column public.workspace_settings.chat_replies_per_hour is
  'Tetto di risposte tra agenti all''ora per il workspace (prenotazioni dell''ultima ora, anche se la chiamata fallisce).';
comment on column public.workspace_settings.chat_replies_per_run is
  'Tetto di risposte ai messaggi di una stessa run.';

-- -----------------------------------------------------------------------------
-- 2. Prenotazioni delle risposte
-- -----------------------------------------------------------------------------
create table public.chat_reply_claims (
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  message_id uuid not null,
  agent_slug text not null check (agent_slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  client_id uuid,
  run_id uuid,
  claimed_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default clock_timestamp(),
  primary key (message_id, agent_slug),
  foreign key (workspace_id, message_id) references public.chat_messages (workspace_id, id) on delete cascade
);
comment on table public.chat_reply_claims is
  'Risposte tra agenti prenotate (una per messaggio e agente): tetti orari e per run. Solo da claim_chat_reply.';
create index chat_reply_claims_ws_time_idx on public.chat_reply_claims (workspace_id, created_at desc);
create index chat_reply_claims_ws_run_idx on public.chat_reply_claims (workspace_id, run_id);
create index chat_reply_claims_claimed_by_idx on public.chat_reply_claims (claimed_by);

alter table public.chat_reply_claims enable row level security;
revoke all on public.chat_reply_claims from anon, authenticated;
grant all on public.chat_reply_claims to service_role;

-- Prenota la risposta di un agente a un messaggio. Restituisce l'esito (vedi `ChatReplyClaimStatus`):
-- ok, duplicate, disabled, not_found, not_eligible, agent_inactive, hour_cap, run_cap.
-- Chi chiama deve poter operare sul cliente del canale (stessa regola di post_chat_message).
create function public.claim_chat_reply(p_message_id uuid, p_agent_slug text) returns text
language plpgsql security definer
set search_path = ''
as $$
declare
  v_msg public.chat_messages%rowtype;
  v_on boolean;
  v_per_hour integer;
  v_per_run integer;
  v_count integer;
begin
  select * into v_msg from public.chat_messages m where m.id = p_message_id;
  if not found then
    return 'not_found';
  end if;
  if auth.uid() is not null and not private.can_operate(v_msg.workspace_id, v_msg.client_id) then
    raise exception 'permesso negato: risponde in chat solo chi opera sul cliente del canale' using errcode = '42501';
  end if;

  -- trigger: solo un agente, solo handoff o question, mai una risposta, l'agente menzionato e non se stesso
  if v_msg.author_type is distinct from 'agent'
    or v_msg.kind not in ('handoff', 'question')
    or coalesce(v_msg.dedupe_key, '') like 'reply:%'
    or p_agent_slug is null
    or v_msg.author_agent_slug = p_agent_slug
    or not (v_msg.mentions @> jsonb_build_array(jsonb_build_object('type', 'agent', 'agentSlug', p_agent_slug)))
    or v_msg.created_at < clock_timestamp() - interval '1 day'
  then
    return 'not_eligible';
  end if;

  -- agente attivo nel workspace e acceso per il cliente del canale
  if not exists (
    select 1 from public.agents a
    where a.workspace_id = v_msg.workspace_id and a.slug = p_agent_slug and a.phase1 = 'active' and a.enabled
  ) or (
    v_msg.client_id is not null and not exists (
      select 1 from public.client_agents ca
      where ca.client_id = v_msg.client_id and ca.agent_slug = p_agent_slug and ca.enabled
    )
  ) then
    return 'agent_inactive';
  end if;

  select s.chat_agent_replies, s.chat_replies_per_hour, s.chat_replies_per_run
    into v_on, v_per_hour, v_per_run
  from public.workspace_settings s where s.workspace_id = v_msg.workspace_id;
  if not found or not v_on then
    return 'disabled';
  end if;

  -- conteggi e prenotazione in serie per workspace (due computer non superano il tetto insieme)
  perform pg_advisory_xact_lock(hashtextextended('hq:chat_reply:' || v_msg.workspace_id::text, 0));
  -- pulizia: oltre 7 giorni una prenotazione non serve più (tetti: ultima ora e run; trigger: messaggi di un giorno;
  -- la risposta si pubblica entro minuti dalla prenotazione)
  delete from public.chat_reply_claims c
  where c.workspace_id = v_msg.workspace_id and c.created_at < clock_timestamp() - interval '7 days';
  if exists (
    select 1 from public.chat_reply_claims c where c.message_id = v_msg.id and c.agent_slug = p_agent_slug
  ) then
    return 'duplicate';
  end if;
  select count(*) into v_count from public.chat_reply_claims c
  where c.workspace_id = v_msg.workspace_id and c.created_at > clock_timestamp() - interval '1 hour';
  if v_count >= v_per_hour then
    return 'hour_cap';
  end if;
  if v_msg.run_id is not null then
    select count(*) into v_count from public.chat_reply_claims c
    where c.workspace_id = v_msg.workspace_id and c.run_id = v_msg.run_id;
    if v_count >= v_per_run then
      return 'run_cap';
    end if;
  end if;

  insert into public.chat_reply_claims (workspace_id, message_id, agent_slug, client_id, run_id, claimed_by)
  values (v_msg.workspace_id, v_msg.id, p_agent_slug, v_msg.client_id, v_msg.run_id, auth.uid());
  return 'ok';
end;
$$;
revoke all on function public.claim_chat_reply(uuid, text) from public, anon;
grant execute on function public.claim_chat_reply(uuid, text) to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 3. Forma delle risposte (dopo `chat_messages_guard`: i trigger "before" partono in ordine di nome)
-- -----------------------------------------------------------------------------
create function private.chat_messages_reply_guard() returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if new.dedupe_key is null or new.dedupe_key not like 'reply:%' then
    return new;
  end if;
  if new.author_type is distinct from 'agent'
    or new.kind not in ('status', 'result', 'question')
    or new.reply_to is null
    or new.dedupe_key is distinct from 'reply:' || new.reply_to::text || ':' || new.author_agent_slug
    or jsonb_array_length(new.mentions) <> 0
    or new.run_id is not null
    or new.draft_id is not null
  then
    raise exception 'risposta in chat non valida: agente, tipo status|result|question, nessuna menzione, chiave reply:<messaggio>:<agente>'
      using errcode = '22023';
  end if;
  -- con una sessione: solo la risposta prenotata, e prenotata da chi la pubblica (un altro membro non anticipa con un
  -- testo suo la risposta prenotata dal computer di un collega); service role e migrazioni: nessun altro vincolo
  if auth.uid() is not null and not exists (
    select 1 from public.chat_reply_claims c
    where c.workspace_id = new.workspace_id and c.message_id = new.reply_to and c.agent_slug = new.author_agent_slug
      and c.claimed_by = auth.uid()
  ) then
    raise exception 'risposta in chat non prenotata (claim_chat_reply)' using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger chat_messages_reply_guard before insert on public.chat_messages
  for each row execute function private.chat_messages_reply_guard();

-- -----------------------------------------------------------------------------
-- 4. Registro costi: token e costo virtuale
-- -----------------------------------------------------------------------------
alter table public.cost_ledger
  add column input_tokens integer check (input_tokens is null or input_tokens >= 0),
  add column output_tokens integer check (output_tokens is null or output_tokens >= 0),
  add column virtual_cost_usd double precision check (virtual_cost_usd is null or virtual_cost_usd >= 0);
comment on column public.cost_ledger.virtual_cost_usd is
  'Costo virtuale (USD) riportato da Claude Code per le chiamate registrate qui (abbonamento: l''importo in euro è 0).';
