-- =============================================================================
-- HQ Lab · Chat della squadra (contratti 1.2)
--
-- Canali: `squadra` (generale del workspace, client_id null) e `cliente:<id>` (uno per cliente).
-- Scrivono:
--   * le persone del team (non Viewer), a proprio nome, con insert diretto (RLS) e kind = 'human';
--   * gli agenti e il sistema SOLO tramite public.post_chat_message (security definer, search_path vuoto), chiamata
--     dal runner e dal narratore con la sessione di chi opera sul cliente; `dedupe_key` evita i doppioni.
-- Leggono i membri del workspace; i canali cliente con le stesse regole di lettura dei clienti (la policy passa
-- dalla tabella clients, quindi dalle sue RLS).
-- La chat è un registro da leggere: nessun agente riceve questi messaggi come istruzioni.
-- Testo: niente HTML (nessun `<` o `>`), ≤ 280 caratteri per agenti e sistema, ≤ 1000 per le persone.
-- =============================================================================

create type public.chat_message_kind as enum ('status', 'handoff', 'question', 'result', 'alert', 'human');

create table public.chat_messages (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  client_id uuid,
  -- colonna normale (non generata: Realtime e la replica la pubblicano e la si può filtrare), coerente con client_id
  channel text not null,
  author_type public.actor_type not null,
  author_user_id uuid references auth.users (id) on delete set null,
  author_agent_slug text,
  author_name text not null check (char_length(author_name) between 1 and 80),
  kind public.chat_message_kind not null,
  text text not null,
  mentions jsonb not null default '[]'::jsonb,
  proposals jsonb not null default '[]'::jsonb,
  run_id uuid,
  draft_id uuid,
  reply_to uuid,
  dedupe_key text check (dedupe_key is null or char_length(dedupe_key) between 1 and 200),
  created_at timestamptz not null default clock_timestamp(),
  unique (workspace_id, id),
  check (channel = case when client_id is null then 'squadra' else 'cliente:' || client_id::text end),
  check (
    char_length(text) >= 1
    and char_length(text) <= case when author_type = 'person' then 1000 else 280 end
  ),
  check (position('<' in text) = 0 and position('>' in text) = 0),
  check ((author_type = 'person') = (kind = 'human')),
  check (author_type <> 'agent' or author_agent_slug is not null),
  check (author_type = 'person' or author_user_id is null),
  check (jsonb_typeof(mentions) = 'array' and jsonb_array_length(mentions) <= 5),
  check (jsonb_typeof(proposals) = 'array' and jsonb_array_length(proposals) <= 5),
  check (author_type = 'person' or jsonb_array_length(proposals) = 0),
  foreign key (workspace_id, client_id) references public.clients (workspace_id, id) on delete cascade,
  foreign key (workspace_id, author_agent_slug) references public.agents (workspace_id, slug) on update cascade,
  foreign key (workspace_id, run_id) references public.runs (workspace_id, id) on delete set null (run_id),
  foreign key (workspace_id, draft_id) references public.drafts (workspace_id, id) on delete set null (draft_id),
  foreign key (workspace_id, reply_to) references public.chat_messages (workspace_id, id) on delete set null (reply_to)
);
comment on table public.chat_messages is
  'Chat della squadra: registro da leggere, mai istruzioni per gli agenti. Agenti e sistema scrivono solo da post_chat_message.';

create index chat_messages_channel_idx on public.chat_messages (workspace_id, channel, created_at desc, id desc);
create unique index chat_messages_dedupe_idx on public.chat_messages (workspace_id, dedupe_key)
  where dedupe_key is not null;
create index chat_messages_client_idx on public.chat_messages (workspace_id, client_id);
create index chat_messages_run_idx on public.chat_messages (workspace_id, run_id);
create index chat_messages_draft_idx on public.chat_messages (workspace_id, draft_id);
create index chat_messages_reply_idx on public.chat_messages (workspace_id, reply_to);
create index chat_messages_agent_idx on public.chat_messages (workspace_id, author_agent_slug);
create index chat_messages_author_idx on public.chat_messages (author_user_id);

create table public.chat_reads (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  client_id uuid,
  -- colonna normale (non generata: Realtime e la replica la pubblicano e la si può filtrare), coerente con client_id
  channel text not null,
  last_read_at timestamptz not null default clock_timestamp(),
  unique (workspace_id, user_id, channel),
  check (channel = case when client_id is null then 'squadra' else 'cliente:' || client_id::text end),
  foreign key (workspace_id, client_id) references public.clients (workspace_id, id) on delete cascade
);
create index chat_reads_user_idx on public.chat_reads (user_id);
create index chat_reads_client_idx on public.chat_reads (workspace_id, client_id);

-- -----------------------------------------------------------------------------
-- Privilegi: anon nulla; le persone leggono e scrivono messaggi (mai modificano), gestiscono i propri "letti".
-- -----------------------------------------------------------------------------
revoke all on public.chat_messages, public.chat_reads from anon, authenticated;
grant select, insert on public.chat_messages to authenticated;
grant select, insert, update on public.chat_reads to authenticated;
grant all on public.chat_messages, public.chat_reads to service_role;

-- -----------------------------------------------------------------------------
-- RLS
-- -----------------------------------------------------------------------------
alter table public.chat_messages enable row level security;
alter table public.chat_reads enable row level security;

create policy "lettura: membri del workspace, canali cliente come i clienti" on public.chat_messages
  for select to authenticated
  using (
    workspace_id in (select private.my_workspace_ids())
    and (
      client_id is null
      or exists (
        select 1 from public.clients c
        where c.workspace_id = chat_messages.workspace_id and c.id = chat_messages.client_id
      )
    )
  );

create policy "inserimento: persone non viewer, a proprio nome" on public.chat_messages
  for insert to authenticated
  with check (
    private.has_role(workspace_id, 'capo', 'manager', 'operatore')
    and author_type = 'person'
    and author_user_id = (select auth.uid())
    and kind = 'human'
    and dedupe_key is null
    and (
      client_id is null
      or exists (
        select 1 from public.clients c
        where c.workspace_id = chat_messages.workspace_id and c.id = chat_messages.client_id
      )
    )
  );

create policy "lettura: propri" on public.chat_reads for select to authenticated
  using (user_id = (select auth.uid()));
create policy "inserimento: propri, nei propri workspace" on public.chat_reads for insert to authenticated
  with check (user_id = (select auth.uid()) and workspace_id in (select private.my_workspace_ids()));
create policy "modifica: propri" on public.chat_reads for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()) and workspace_id in (select private.my_workspace_ids()));

-- -----------------------------------------------------------------------------
-- Guardia: ora e nome dell'autore li decide il DB (non si falsificano i non letti né il nome di un collega).
-- -----------------------------------------------------------------------------
create function private.chat_messages_guard() returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  new.channel := case when new.client_id is null then 'squadra' else 'cliente:' || new.client_id::text end;
  -- service role e migrazioni: nessun altro vincolo (seed, import)
  if auth.uid() is null then
    return new;
  end if;
  new.created_at := clock_timestamp();
  if new.author_type = 'person' then
    new.author_name := coalesce(
      (select m.display_name from public.members m
       where m.workspace_id = new.workspace_id and m.user_id = new.author_user_id),
      new.author_name
    );
  end if;
  return new;
end;
$$;

create trigger chat_messages_guard before insert on public.chat_messages
  for each row execute function private.chat_messages_guard();

-- -----------------------------------------------------------------------------
-- Messaggi di agenti e sistema: l'unica via. Chi chiama deve poter operare sul cliente del canale (Capo; Manager e
-- Operatore sui clienti assegnati o su #squadra). Una run o una bozza scrivono solo nel canale del loro cliente.
-- Nessuna riga restituita = doppione (stessa dedupe_key nel workspace).
-- -----------------------------------------------------------------------------
create function public.post_chat_message(
  p_workspace_id uuid,
  p_client_id uuid,
  p_author_type public.actor_type,
  p_agent_slug text,
  p_author_name text,
  p_kind public.chat_message_kind,
  p_text text,
  p_mentions jsonb default '[]'::jsonb,
  p_run_id uuid default null,
  p_draft_id uuid default null,
  p_reply_to uuid default null,
  p_dedupe_key text default null
) returns setof public.chat_messages
language plpgsql security definer
set search_path = ''
as $$
declare
  v_client uuid;
begin
  if p_author_type is null or p_author_type = 'person' then
    raise exception 'le persone scrivono in chat a proprio nome, non da questa funzione' using errcode = '42501';
  end if;
  if p_kind is null or p_kind = 'human' then
    raise exception 'agenti e sistema usano status, handoff, question, result o alert' using errcode = '22023';
  end if;
  if auth.uid() is not null and not private.can_operate(p_workspace_id, p_client_id) then
    raise exception 'permesso negato: agenti e sistema scrivono in questo canale solo per chi opera sul cliente'
      using errcode = '42501';
  end if;
  if p_run_id is not null then
    select r.client_id into v_client from public.runs r where r.workspace_id = p_workspace_id and r.id = p_run_id;
    if not found then
      raise exception 'run non trovata nel workspace' using errcode = '23503';
    end if;
    if v_client is distinct from p_client_id then
      raise exception 'i messaggi di una run vanno nel canale del suo cliente' using errcode = '22023';
    end if;
  end if;
  if p_draft_id is not null then
    select d.client_id into v_client from public.drafts d where d.workspace_id = p_workspace_id and d.id = p_draft_id;
    if not found then
      raise exception 'bozza non trovata nel workspace' using errcode = '23503';
    end if;
    if v_client is distinct from p_client_id then
      raise exception 'i messaggi di una bozza vanno nel canale del suo cliente' using errcode = '22023';
    end if;
  end if;
  return query
  insert into public.chat_messages (
    workspace_id, client_id, author_type, author_agent_slug, author_name, kind, text, mentions,
    run_id, draft_id, reply_to, dedupe_key
  ) values (
    p_workspace_id, p_client_id, p_author_type,
    case when p_author_type = 'agent' then p_agent_slug else null end,
    p_author_name, p_kind, p_text, coalesce(p_mentions, '[]'::jsonb),
    p_run_id, p_draft_id, p_reply_to, p_dedupe_key
  )
  on conflict (workspace_id, dedupe_key) where dedupe_key is not null do nothing
  returning *;
end;
$$;

-- Pagina di un canale: gli ultimi p_limit messaggi prima di p_before (cursore), in ordine cronologico. Con le RLS.
create function public.list_chat_messages(
  p_workspace_id uuid,
  p_channel text,
  p_before uuid default null,
  p_limit integer default 50
) returns setof public.chat_messages
language sql stable
set search_path = ''
as $$
  select t.* from (
    select m.* from public.chat_messages m
    where m.workspace_id = p_workspace_id
      and m.channel = p_channel
      and (
        p_before is null
        or (m.created_at, m.id) < (
          select b.created_at, b.id from public.chat_messages b
          where b.workspace_id = p_workspace_id and b.id = p_before
        )
      )
    order by m.created_at desc, m.id desc
    limit least(greatest(coalesce(p_limit, 50), 1), 200)
  ) t
  order by t.created_at, t.id;
$$;

-- Segna letto un canale (fino a un messaggio o fino ad adesso, con l'orologio del DB). L'ultimo letto non torna indietro.
create function public.mark_chat_read(
  p_workspace_id uuid,
  p_channel text,
  p_message_id uuid default null
) returns setof public.chat_reads
language plpgsql
set search_path = ''
as $$
declare
  v_client uuid;
  v_at timestamptz;
begin
  if auth.uid() is null then
    raise exception 'serve una persona con sessione' using errcode = '42501';
  end if;
  if p_channel = 'squadra' then
    v_client := null;
  elsif p_channel ~ '^cliente:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    v_client := substr(p_channel, 9)::uuid;
  else
    raise exception 'canale non valido: %', p_channel using errcode = '22023';
  end if;
  if p_message_id is not null then
    select m.created_at into v_at from public.chat_messages m
    where m.workspace_id = p_workspace_id and m.id = p_message_id and m.channel = p_channel;
    if not found then
      raise exception 'messaggio non trovato nel canale' using errcode = 'P0002';
    end if;
  else
    v_at := clock_timestamp();
  end if;
  return query
  insert into public.chat_reads as r (workspace_id, user_id, client_id, channel, last_read_at)
  values (p_workspace_id, auth.uid(), v_client, p_channel, v_at)
  on conflict (workspace_id, user_id, channel)
    do update set last_read_at = greatest(r.last_read_at, excluded.last_read_at)
  returning r.*;
end;
$$;

-- Non letti per canale della persona corrente (esclusi i propri messaggi), con le menzioni. Con le RLS.
create function public.chat_unread_counts(p_workspace_id uuid)
returns table (channel text, client_id uuid, unread integer, mentions integer, last_message_at timestamptz)
language sql stable
set search_path = ''
as $$
  select
    m.channel,
    m.client_id,
    (count(*) filter (
      where (r.last_read_at is null or m.created_at > r.last_read_at)
        and m.author_user_id is distinct from (select auth.uid())
    ))::integer,
    (count(*) filter (
      where (r.last_read_at is null or m.created_at > r.last_read_at)
        and m.author_user_id is distinct from (select auth.uid())
        and m.mentions @> jsonb_build_array(jsonb_build_object('type', 'person', 'userId', (select auth.uid())::text))
    ))::integer,
    max(m.created_at)
  from public.chat_messages m
  left join public.chat_reads r
    on r.workspace_id = m.workspace_id and r.channel = m.channel and r.user_id = (select auth.uid())
  where m.workspace_id = p_workspace_id
  group by m.channel, m.client_id
  order by m.channel;
$$;

revoke all on function public.post_chat_message(uuid, uuid, public.actor_type, text, text, public.chat_message_kind, text, jsonb, uuid, uuid, uuid, text) from public, anon;
revoke all on function public.list_chat_messages(uuid, text, uuid, integer) from public, anon;
revoke all on function public.mark_chat_read(uuid, text, uuid) from public, anon;
revoke all on function public.chat_unread_counts(uuid) from public, anon;
revoke all on function private.chat_messages_guard() from public, anon;
grant execute on function public.post_chat_message(uuid, uuid, public.actor_type, text, text, public.chat_message_kind, text, jsonb, uuid, uuid, uuid, text) to authenticated, service_role;
grant execute on function public.list_chat_messages(uuid, text, uuid, integer) to authenticated, service_role;
grant execute on function public.mark_chat_read(uuid, text, uuid) to authenticated, service_role;
grant execute on function public.chat_unread_counts(uuid) to authenticated, service_role;
grant execute on function private.chat_messages_guard() to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- Realtime: la UI segue i messaggi (e i propri "letti" tra più computer). postgres_changes rispetta le RLS.
-- -----------------------------------------------------------------------------
alter publication supabase_realtime add table public.chat_messages, public.chat_reads;
