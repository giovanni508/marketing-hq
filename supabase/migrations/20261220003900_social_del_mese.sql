-- =============================================================================
-- HQ Lab · Il mese di social fino in fondo (decisioni 564-566)
--
-- 1. `enqueue_draft_execution` ammette le bozze del mese: immagini e testi di Sole (`contenuti`) e i reel di Pia fatti
--    solo con foto e video del cliente (`scene`, nessuna generazione). Prima accettava solo l'elenco `generazioni`, e
--    dopo l'ok le immagini del piano restavano ferme. MuAPI (capacità `media`) serve solo se c'è qualcosa da pagare.
-- 2. Telegram: i post di un mese nascono tutti insieme e danno un avviso solo.
-- Stesse firme di prima: l'app online continua a funzionare mentre si aggiorna.
-- =============================================================================

create or replace function public.enqueue_draft_execution(
  p_draft_id uuid,
  p_capabilities text[] default '{}',
  p_confirm_spend boolean default false
)
returns uuid
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_draft public.drafts%rowtype;
  v_role public.member_role;
  v_generate boolean;
  v_pays boolean;
  v_caps text[];
  v_n integer;
  v_key text;
  v_job uuid;
  v_payload jsonb;
begin
  if v_uid is null then
    raise exception 'accedi per continuare' using errcode = '42501';
  end if;
  -- la riga resta ferma: due clic insieme non creano due lavori
  select * into v_draft from public.drafts d where d.id = p_draft_id for update;
  if not found then
    raise exception 'bozza non trovata' using errcode = '42501';
  end if;
  v_role := private.role_in(v_draft.workspace_id);
  -- coalesce: chi non è membro dell'agenzia ha ruolo null, e `not (null)` non scatterebbe
  if not coalesce(
    v_role = 'capo'
    or (v_role = 'manager' and not v_draft.requires_capo
        and (v_draft.client_id is null or private.is_assigned(v_draft.client_id))),
    false
  ) then
    raise exception 'permesso negato: solo chi può approvare la bozza ne chiede l''esecuzione%',
      case when v_draft.requires_capo then ' (spese e pubblicazioni: solo il Capo)' else '' end
      using errcode = '42501';
  end if;
  if v_draft.status not in ('approved', 'edited', 'failed') then
    raise exception 'la bozza non è approvata: non si esegue' using errcode = '55000';
  end if;
  if v_draft.execution_unverified_at is not null then
    raise exception 'non si sa se è già avvenuta: prima il Capo controlla e dice com''è andata' using errcode = '55000';
  end if;
  if v_draft.level not in ('action', 'spend') then
    raise exception 'questa bozza non ha un''azione da eseguire' using errcode = '22023';
  end if;
  -- ciò che si paga: le generazioni scritte una per una, o le uscite di Sole che non usano solo foto del cliente
  v_pays := case
    when jsonb_typeof(v_draft.payload -> 'generazioni') = 'array'
      then jsonb_array_length(v_draft.payload -> 'generazioni') > 0
    when v_draft.action_id = 'visual-e-caption' and jsonb_typeof(v_draft.payload -> 'contenuti') = 'array'
      then exists (
        select 1 from jsonb_array_elements(v_draft.payload -> 'contenuti') x
        where coalesce(x.value #>> '{visual,fonte}', '') <> 'foto-cliente')
    else false
  end;
  v_generate := v_draft.level = 'spend' and coalesce(v_draft.payload ->> 'servizio', '') = 'muapi'
    and not (v_draft.payload ? 'mcp' or v_draft.payload ? 'browser')
    and (
      v_pays
      -- solo foto e video del cliente: si ritagliano e si montano, senza spendere (decisione 565)
      or case when v_draft.action_id = 'visual-e-caption' and jsonb_typeof(v_draft.payload -> 'contenuti') = 'array'
           then jsonb_array_length(v_draft.payload -> 'contenuti') > 0 else false end
      or case when v_draft.action_id = 'produzione-reel' and jsonb_typeof(v_draft.payload -> 'scene') = 'array'
           then jsonb_array_length(v_draft.payload -> 'scene') > 0 else false end
    );
  if jsonb_typeof(v_draft.payload) <> 'object'
     or not (v_generate or v_draft.payload ? 'mcp' or v_draft.payload ? 'browser') then
    raise exception 'la bozza non ha una chiamata o un piano del browser: si esegue a mano' using errcode = '22023';
  end if;
  if v_draft.payload ? 'mcp' and v_draft.payload ? 'browser' then
    raise exception 'la bozza ha sia la chiamata sia il piano del browser: non si sa quale eseguire' using errcode = '22023';
  end if;
  if coalesce(array_length(p_capabilities, 1), 0) > 8 then
    raise exception 'troppe capacità richieste' using errcode = '22023';
  end if;
  if exists (select 1 from unnest(coalesce(p_capabilities, '{}')) c where c !~ '^[a-z0-9-]{1,40}$') then
    raise exception 'capacità non valida' using errcode = '22023';
  end if;

  -- un lavoro ancora aperto per questa bozza è lo stesso ordine
  select j.id into v_job from public.job_queue j
  where j.workspace_id = v_draft.workspace_id
    and j.payload ->> 'approvedDraftId' = v_draft.id::text
    -- solo quelli nati da qui: un lavoro inserito a mano con lo stesso id non ha la conferma della spesa
    and starts_with(j.dedupe_key, 'execute:' || v_draft.id::text)
    and j.status in ('queued', 'claimed', 'running')
  order by j.created_at desc
  limit 1;
  if v_job is not null then
    return v_job;
  end if;
  if v_draft.execution_attempts >= private.max_execution_attempts(v_draft.is_publication) then
    raise exception 'i tentativi per questa bozza sono finiti: serve una bozza nuova' using errcode = '55000';
  end if;

  -- MuAPI serve solo se c'è qualcosa da pagare: ritagli e montaggi li fa qualunque computer acceso
  select coalesce(array_agg(distinct c order by c), '{}') into v_caps
  from unnest(
    case when not v_generate then array['claude'] when v_pays then array['media'] else '{}'::text[] end
    || coalesce(p_capabilities, '{}')) c;

  select count(*) into v_n from public.job_queue j
  where j.workspace_id = v_draft.workspace_id
    and starts_with(j.dedupe_key, 'execute:' || v_draft.id::text);
  v_key := 'execute:' || v_draft.id::text || case when v_n = 0 then '' else ':' || (v_n + 1)::text end;
  v_payload := jsonb_build_object('approvedDraftId', v_draft.id);
  -- per un SMS (livello azione) la conferma vale solo se chi approva è il Capo e ha visto la stima
  if v_draft.level = 'spend' or (coalesce(p_confirm_spend, false) and v_role = 'capo') then
    -- la conferma della spesa è di chi approva o chiede di riprovare, ed è il Capo (requires_capo): il runner la ricontrolla
    v_payload := v_payload || jsonb_build_object('spendConfirmedBy', v_uid);
  end if;

  insert into public.job_queue (workspace_id, client_id, kind, agent_slug, source, payload, priority,
    required_capabilities, dedupe_key, max_attempts, created_by)
  values (v_draft.workspace_id, v_draft.client_id, 'agent_run', v_draft.agent_slug, 'manual', v_payload, 20,
    v_caps, v_key, 1, v_uid)
  returning id into v_job;
  return v_job;
end;
$$;

create or replace function private.telegram_on_draft_created() returns trigger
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
  -- i post di un mese nascono tutti insieme: un avviso basta, si approvano dalla scheda del cliente
  if new.action_id = 'pubblica-post' and exists (
    select 1 from public.drafts d
    where d.client_id = new.client_id and d.action_id = 'pubblica-post' and d.id <> new.id
      and d.created_at > now() - interval '10 minutes'
  ) then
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
