-- =============================================================================
-- HQ Lab · Immagini e video dopo l'ok, e «Riprova» (decisioni 554 e 560)
--
-- 1. `enqueue_draft_execution` ammette anche le generazioni: una spesa con `servizio = 'muapi'` e l'elenco
--    `generazioni`. Le fa un computer che dichiara la capacità `media`; Claude non serve.
-- 2. Una bozza non riuscita si può rimettere in coda, chiesto da chi può approvarla. Prima la chiave `execute:<id>` valeva
--    una volta sola, e dopo un errore (o un computer spento) restava solo «Segna come fatto». Mai se non si sa se è già
--    avvenuta: prima il Capo dice com'è andata. Finché un lavoro è aperto, chiederlo di nuovo restituisce quello.
-- 3. Tentativi: 3 per le pubblicazioni, che HQ ritenta da sé; 10 per il resto, dove ogni tentativo lo chiede una persona
--    (e senza tentativi non si poteva più nemmeno segnare come fatta).
-- =============================================================================

create function private.max_execution_attempts(p_is_publication boolean) returns integer
language sql immutable
set search_path = ''
as $$ select case when p_is_publication then 3 else 10 end $$;

revoke all on function private.max_execution_attempts(boolean) from public, anon;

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
  v_generate := case
    when v_draft.level = 'spend' and jsonb_typeof(v_draft.payload -> 'generazioni') = 'array'
      then v_draft.payload ->> 'servizio' = 'muapi' and jsonb_array_length(v_draft.payload -> 'generazioni') > 0
        and not (v_draft.payload ? 'mcp' or v_draft.payload ? 'browser')
    else false
  end;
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
    and j.status in ('queued', 'claimed', 'running')
  order by j.created_at desc
  limit 1;
  if v_job is not null then
    return v_job;
  end if;
  if v_draft.execution_attempts >= private.max_execution_attempts(v_draft.is_publication) then
    raise exception 'i tentativi per questa bozza sono finiti: serve una bozza nuova' using errcode = '55000';
  end if;

  select array_agg(distinct c order by c) into v_caps
  from unnest(array[case when v_generate then 'media' else 'claude' end] || coalesce(p_capabilities, '{}')) c;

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

comment on function public.enqueue_draft_execution(uuid, text[], boolean) is
  'Esecuzione dopo l''ok (decisioni 477, 554, 560): un job agent_run con approvedDraftId. Uno solo aperto per bozza; dopo un errore una persona lo può chiedere di nuovo.';

create or replace function public.claim_draft_execution(
  p_draft_id uuid,
  p_lease_seconds integer default 300,
  p_idempotent boolean default true
) returns setof public.drafts
language plpgsql security definer
set search_path = ''
as $$
declare
  v public.drafts;
  v_idem boolean;
begin
  if p_lease_seconds is null or p_lease_seconds < 1 or p_lease_seconds > 3600 then
    raise exception 'lease tra 1 e 3600 secondi' using errcode = '22023';
  end if;
  select * into v from public.drafts where id = p_draft_id for update;
  if not found then
    return;
  end if;
  if auth.uid() is not null and not private.can_operate(v.workspace_id, v.client_id) then
    raise exception 'permesso negato: non operi su questo cliente' using errcode = '42501';
  end if;
  -- pubblicazioni e spese: mai idempotenti, a prescindere dal parametro
  v_idem := coalesce(p_idempotent, false) and not (v.is_publication or v.level = 'spend');
  -- esito ignoto: nessun nuovo tentativo finché il Capo non conferma com'è andata
  if v.execution_unverified_at is not null then
    return;
  end if;
  -- presa in carico scaduta senza esito: vale il flag salvato (o, se assente, quello derivato qui sopra), mai true
  -- per pubblicazioni e spese
  if not (coalesce(v.execution_idempotent, v_idem) and not (v.is_publication or v.level = 'spend')) and v.execution_lease_until is not null
     and v.execution_lease_until < now()
     and v.status in ('approved', 'edited', 'failed') then
    perform set_config('hq.draft_execution', 'on', true);
    update public.drafts
    set execution_lease_until = null,
        execution_unverified_at = now(),
        execution_unverified_note = 'la run si è interrotta senza registrare l''esito (computer spento o processo terminato): l''azione potrebbe essere avvenuta'
    where id = p_draft_id;
    perform set_config('hq.draft_execution', 'off', true);
    return;
  end if;
  perform set_config('hq.draft_execution', 'on', true);
  return query
  update public.drafts d
  set execution_attempts = d.execution_attempts + 1,
      execution_lease_until = now() + make_interval(secs => p_lease_seconds),
      execution_claimed_by = auth.uid(),
      execution_started_at = null,
      -- il flag non si rilassa mai
      execution_idempotent = case
        when d.execution_idempotent is null then v_idem
        else d.execution_idempotent and v_idem
      end
  where d.id = p_draft_id
    and d.status in ('approved', 'edited', 'failed')
    and d.execution_attempts < private.max_execution_attempts(d.is_publication)
    and d.execution_unverified_at is null
    and (d.execution_lease_until is null or d.execution_lease_until < now())
  returning d.*;
  perform set_config('hq.draft_execution', 'off', true);
end;
$$;
