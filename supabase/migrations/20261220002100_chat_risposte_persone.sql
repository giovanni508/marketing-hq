-- =============================================================================
-- HQ Lab · Chat della squadra: gli agenti rispondono alle PERSONE (decisioni 382-389)
--
-- Un messaggio di una persona (non Viewer) in `#squadra` o nel canale di un cliente fa rispondere da 1 a 3 agenti,
-- scelti dal computer di una persona acceso (modello leggero, senza strumenti: stessa guardia delle risposte tra
-- agenti). Il DB tiene solo ciò che deve essere atomico e verificabile:
-- 1. un tetto in più per le risposte alle persone (`workspace_settings.chat_person_replies_per_hour`); valgono anche
--    l'interruttore `chat_agent_replies` e il tetto orario generale `chat_replies_per_hour` (decisione 139);
-- 2. `claim_person_chat_replies`: UNA sola prenotazione per messaggio (tutti gli agenti scelti insieme, quindi un solo
--    computer risponde), riusa `chat_reply_claims` (nessuna tabella nuova): il guard delle risposte
--    (`chat_messages_reply_guard`) vale uguale, la risposta è `reply:<messaggio>:<agente>`;
-- 3. `chat_person_reply_state`: per l'app, quali risposte sono in preparazione ("sta scrivendo") e quali messaggi hanno
--    una prenotazione (se dopo ~20 s non c'è, nessun computer è acceso: nota sotto il messaggio);
-- 4. `chat_unanswered_person_messages`: i messaggi delle persone degli ultimi minuti senza prenotazione, per chi
--    accende il computer o ha perso l'avviso in tempo reale.
-- Nessuna di queste funzioni scrive o legge il contenuto dei messaggi per decidere: contenuti = dati.
-- =============================================================================

alter table public.workspace_settings
  add column chat_person_replies_per_hour integer not null default 30
    check (chat_person_replies_per_hour between 0 and 500);
comment on column public.workspace_settings.chat_person_replies_per_hour is
  'Tetto di risposte degli agenti ai messaggi delle PERSONE all''ora per il workspace (prenotazioni dell''ultima ora).';

-- -----------------------------------------------------------------------------
-- Prenotazione unica per messaggio
-- -----------------------------------------------------------------------------
-- Restituisce {"status": <esito>, "agents": [<slug prenotati>]}. Esiti: ok, duplicate (un computer ha già prenotato
-- questo messaggio), disabled, not_found, not_eligible (non è un messaggio di persona recente, o chi chiama non opera
-- sul canale), agent_inactive (nessuno degli agenti indicati è attivo per il canale), hour_cap, person_cap.
create function public.claim_person_chat_replies(p_message_id uuid, p_agents text[]) returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_msg public.chat_messages%rowtype;
  v_on boolean;
  v_per_hour integer;
  v_per_person integer;
  v_total integer;
  v_person integer;
  v_room integer;
  v_agents text[];
begin
  select * into v_msg from public.chat_messages m where m.id = p_message_id;
  if not found then
    return jsonb_build_object('status', 'not_found', 'agents', '[]'::jsonb);
  end if;
  if auth.uid() is not null and not private.can_operate(v_msg.workspace_id, v_msg.client_id) then
    return jsonb_build_object('status', 'not_eligible', 'agents', '[]'::jsonb);
  end if;
  -- trigger: solo un messaggio di una persona (tipo human), non una risposta, di non più di 35 minuti
  if v_msg.author_type is distinct from 'person'
    or v_msg.kind is distinct from 'human'
    or v_msg.dedupe_key is not null
    or v_msg.created_at < clock_timestamp() - interval '35 minutes'
  then
    return jsonb_build_object('status', 'not_eligible', 'agents', '[]'::jsonb);
  end if;

  select s.chat_agent_replies, s.chat_replies_per_hour, s.chat_person_replies_per_hour
    into v_on, v_per_hour, v_per_person
  from public.workspace_settings s where s.workspace_id = v_msg.workspace_id;
  if not found or not v_on then
    return jsonb_build_object('status', 'disabled', 'agents', '[]'::jsonb);
  end if;

  -- agenti validi: attivi nel workspace, accesi per il cliente del canale, senza doppioni, al massimo 3
  select coalesce(array_agg(u.slug order by u.ord), '{}') into v_agents from (
    select r.slug, min(r.ord) as ord
    from unnest(coalesce(p_agents, '{}'::text[])) with ordinality as r(slug, ord)
    where r.slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'
      and exists (
        select 1 from public.agents a
        where a.workspace_id = v_msg.workspace_id and a.slug = r.slug and a.phase1 = 'active' and a.enabled
      )
      and (
        v_msg.client_id is null
        or exists (
          select 1 from public.client_agents ca
          where ca.client_id = v_msg.client_id and ca.agent_slug = r.slug and ca.enabled
        )
      )
    group by r.slug
  ) u;
  if coalesce(array_length(v_agents, 1), 0) = 0 then
    return jsonb_build_object('status', 'agent_inactive', 'agents', '[]'::jsonb);
  end if;
  v_agents := v_agents[1:3];

  -- conteggi e prenotazione in serie per workspace (due computer non superano i tetti né prenotano lo stesso messaggio)
  perform pg_advisory_xact_lock(hashtextextended('hq:chat_reply:' || v_msg.workspace_id::text, 0));
  if exists (select 1 from public.chat_reply_claims c where c.message_id = v_msg.id) then
    return jsonb_build_object('status', 'duplicate', 'agents', '[]'::jsonb);
  end if;
  select count(*) into v_total from public.chat_reply_claims c
  where c.workspace_id = v_msg.workspace_id and c.created_at > clock_timestamp() - interval '1 hour';
  select count(*) into v_person from public.chat_reply_claims c
  join public.chat_messages m on m.workspace_id = c.workspace_id and m.id = c.message_id
  where c.workspace_id = v_msg.workspace_id and c.created_at > clock_timestamp() - interval '1 hour'
    and m.author_type = 'person';
  if v_total >= v_per_hour then
    return jsonb_build_object('status', 'hour_cap', 'agents', '[]'::jsonb);
  end if;
  if v_person >= v_per_person then
    return jsonb_build_object('status', 'person_cap', 'agents', '[]'::jsonb);
  end if;
  -- a tetto quasi raggiunto rispondono meno agenti (mai oltre)
  v_room := least(v_per_hour - v_total, v_per_person - v_person);
  v_agents := v_agents[1:v_room];

  insert into public.chat_reply_claims (workspace_id, message_id, agent_slug, client_id, run_id, claimed_by)
  select v_msg.workspace_id, v_msg.id, s, v_msg.client_id, null, auth.uid() from unnest(v_agents) as s;
  return jsonb_build_object('status', 'ok', 'agents', to_jsonb(v_agents));
end;
$$;
revoke all on function public.claim_person_chat_replies(uuid, text[]) from public, anon;
grant execute on function public.claim_person_chat_replies(uuid, text[]) to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- Stato per l'app: prenotazioni dei messaggi delle persone negli ultimi 35 minuti di un canale
-- -----------------------------------------------------------------------------
-- `age_seconds` è calcolata dal DB (nessuno scarto tra orologi); `replied` = la risposta è già in chat.
create function public.chat_person_reply_state(p_workspace_id uuid, p_channel text) returns table (
  message_id uuid,
  agent_slug text,
  age_seconds integer,
  replied boolean
)
language sql stable security definer
set search_path = ''
as $$
  select c.message_id, c.agent_slug,
    greatest(0, extract(epoch from (clock_timestamp() - c.created_at)))::integer as age_seconds,
    exists (
      select 1 from public.chat_messages r
      where r.workspace_id = c.workspace_id and r.dedupe_key = 'reply:' || c.message_id::text || ':' || c.agent_slug
    ) as replied
  from public.chat_reply_claims c
  join public.chat_messages m on m.workspace_id = c.workspace_id and m.id = c.message_id
  where c.workspace_id = p_workspace_id
    and p_workspace_id in (select private.my_workspace_ids())
    and m.channel = p_channel
    and m.author_type = 'person'
    and c.created_at > clock_timestamp() - interval '35 minutes'
  order by c.created_at;
$$;
revoke all on function public.chat_person_reply_state(uuid, text) from public, anon;
grant execute on function public.chat_person_reply_state(uuid, text) to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- Messaggi delle persone ancora senza prenotazione (recupero all'accensione e rete di sicurezza del tempo reale)
-- -----------------------------------------------------------------------------
-- Solo canali su cui chi chiama può operare; al massimo p_minutes (tetto 30) e 20 messaggi, dal più vecchio.
create function public.chat_unanswered_person_messages(p_workspace_id uuid, p_minutes integer default 30)
returns setof public.chat_messages
language sql stable security definer
set search_path = ''
as $$
  select t.* from (
    select m.* from public.chat_messages m
    where m.workspace_id = p_workspace_id
      and p_workspace_id in (select private.my_workspace_ids())
      and private.can_operate(m.workspace_id, m.client_id)
      and m.author_type = 'person' and m.kind = 'human' and m.dedupe_key is null
      and m.created_at > clock_timestamp() - make_interval(mins => least(greatest(coalesce(p_minutes, 30), 1), 30))
      and not exists (select 1 from public.chat_reply_claims c where c.message_id = m.id)
    order by m.created_at desc, m.id desc
    limit 20
  ) t
  order by t.created_at, t.id;
$$;
revoke all on function public.chat_unanswered_person_messages(uuid, integer) from public, anon;
grant execute on function public.chat_unanswered_person_messages(uuid, integer) to authenticated, service_role;
