-- =============================================================================
-- HQ Lab · Chat della squadra: correzioni della revisione (`review/chat-backend`)
--
-- 1. Il nome di agenti e sistema lo decide il DB: l'eroe dell'agente (Kai, Nilo…) o "HQ". Prima `p_author_name` era
--    libero: chiunque operasse su un cliente poteva firmare un messaggio "di sistema" col nome di un collega.
-- 2. `posted_by`: chi ha davvero inserito un messaggio di agente o sistema (sessione del computer), per verifica.
-- 3. Un messaggio di agente con `run_id`/`draft_id` deve essere dell'agente della run o della bozza (il passaggio di
--    consegne porta la bozza dell'agente che scrive e la run del successivo).
-- 4. Menzioni e proposte ben formate (una riga malformata rendeva illeggibile il canale per tutti); le proposte sono
--    sempre per il cliente del canale; run, bozza e risposta di un messaggio di una persona stanno nel suo canale.
-- 5. Nome della persona tagliato a 80 caratteri (prima un `display_name` lungo impediva di scrivere).
-- =============================================================================

alter table public.chat_messages
  add column posted_by uuid references auth.users (id) on delete set null;
comment on column public.chat_messages.posted_by is
  'Persona della sessione che ha inserito il messaggio (per agenti e sistema: il computer che li ha pubblicati).';
create index chat_messages_posted_by_idx on public.chat_messages (posted_by);

-- Eroi degli agenti (stessi nomi di AGENT_CATALOG in packages/core/src/catalog/agents.ts, verificati da un test).
create function private.chat_hero_name(p_agent_slug text) returns text
language sql immutable
set search_path = ''
as $$
  select coalesce(
    (select h.name from (values
      ('bruce-wayne', 'Teo'), ('tony-stark', 'Kai'), ('clark-kent', 'Nilo'), ('peter-parker', 'Lin'),
      ('wanda-maximoff', 'Sole'), ('kara-danvers', 'Pia'), ('bruce-banner', 'Gus'), ('steve-rogers', 'Rio'),
      ('natasha-romanoff', 'Vera'), ('dinah-lance', 'Eco'), ('charles-xavier', 'Mira'), ('oliver-queen', 'Dario'),
      ('barry-allen', 'Nina'), ('diana-prince', 'Ada'), ('victor-stone', 'Bit'), ('stephen-strange', 'Iris'),
      ('giovanni', 'Bruno'), ('nick-fury', 'Zeno'), ('alfred', 'Orso')
    ) as h (slug, name) where h.slug = p_agent_slug),
    left(p_agent_slug, 80)
  );
$$;
revoke all on function private.chat_hero_name(text) from public, anon;
grant execute on function private.chat_hero_name(text) to authenticated, service_role;

create or replace function private.chat_messages_guard() returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  v_item jsonb;
  v_client uuid;
  v_agent text;
  v_run_agent text;
  v_draft_agent text;
  v_channel text;
  v_uuid constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  v_slug constant text := '^[a-z0-9]+(-[a-z0-9]+)*$';
begin
  new.channel := case when new.client_id is null then 'squadra' else 'cliente:' || new.client_id::text end;
  -- service role e migrazioni: nessun altro vincolo (seed, import)
  if auth.uid() is null then
    return new;
  end if;
  new.created_at := clock_timestamp();
  new.posted_by := auth.uid();

  -- nome dell'autore: mai quello passato da chi scrive
  if new.author_type = 'person' then
    new.author_name := coalesce(
      left((select m.display_name from public.members m
            where m.workspace_id = new.workspace_id and m.user_id = new.author_user_id), 80),
      new.author_name
    );
  elsif new.author_type = 'agent' then
    new.author_name := private.chat_hero_name(new.author_agent_slug);
  else
    new.author_name := 'HQ';
  end if;

  -- menzioni ben formate
  if jsonb_typeof(new.mentions) = 'array' then
    for v_item in select x from jsonb_array_elements(new.mentions) as t (x) loop
      if jsonb_typeof(v_item) is distinct from 'object'
        or jsonb_typeof(v_item -> 'label') is distinct from 'string'
        or char_length(v_item ->> 'label') not between 1 and 80
        or not (
          (v_item ->> 'type' = 'agent' and jsonb_typeof(v_item -> 'agentSlug') = 'string'
            and (v_item ->> 'agentSlug') ~ v_slug and char_length(v_item ->> 'agentSlug') between 2 and 64)
          or (v_item ->> 'type' = 'person' and jsonb_typeof(v_item -> 'userId') = 'string'
            and (v_item ->> 'userId') ~ v_uuid)
        )
      then
        raise exception 'menzione non valida' using errcode = '22023';
      end if;
    end loop;
  end if;

  -- proposte ben formate e sempre per il cliente del canale
  if jsonb_typeof(new.proposals) = 'array' then
    for v_item in select x from jsonb_array_elements(new.proposals) as t (x) loop
      if jsonb_typeof(v_item) is distinct from 'object'
        or jsonb_typeof(v_item -> 'agentSlug') is distinct from 'string'
        or (v_item ->> 'agentSlug') !~ v_slug
        or char_length(v_item ->> 'agentSlug') not between 2 and 64
        or jsonb_typeof(v_item -> 'text') is distinct from 'string'
        or char_length(v_item ->> 'text') > 1000
        or (v_item -> 'clientId') is distinct from coalesce(to_jsonb(new.client_id::text), 'null'::jsonb)
      then
        raise exception 'proposta non valida: agente, testo e cliente del canale' using errcode = '22023';
      end if;
    end loop;
  end if;

  -- run, bozza e risposta nel canale del messaggio
  if new.run_id is not null then
    select r.client_id, r.agent_slug into v_client, v_run_agent
    from public.runs r where r.workspace_id = new.workspace_id and r.id = new.run_id;
    if found and v_client is distinct from new.client_id then
      raise exception 'i messaggi di una run vanno nel canale del suo cliente' using errcode = '22023';
    end if;
  end if;
  if new.draft_id is not null then
    select d.client_id, d.agent_slug into v_client, v_draft_agent
    from public.drafts d where d.workspace_id = new.workspace_id and d.id = new.draft_id;
    if found and v_client is distinct from new.client_id then
      raise exception 'i messaggi di una bozza vanno nel canale del suo cliente' using errcode = '22023';
    end if;
  end if;
  if new.reply_to is not null then
    select m.channel into v_channel
    from public.chat_messages m where m.workspace_id = new.workspace_id and m.id = new.reply_to;
    if found and v_channel is distinct from new.channel then
      raise exception 'la risposta va nello stesso canale del messaggio' using errcode = '22023';
    end if;
  end if;

  -- un agente scrive solo sulle proprie run e bozze (passaggio di consegne: bozza propria, run del successivo)
  if new.author_type = 'agent' then
    v_agent := new.author_agent_slug;
    if v_draft_agent is not null and v_draft_agent is distinct from v_agent then
      raise exception 'un agente scrive solo sulle proprie bozze' using errcode = '42501';
    end if;
    if v_run_agent is not null and v_run_agent is distinct from v_agent and v_draft_agent is null then
      raise exception 'un agente scrive solo sulle proprie run' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;
