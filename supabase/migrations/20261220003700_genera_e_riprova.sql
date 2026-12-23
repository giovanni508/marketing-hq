-- =============================================================================
-- HQ Lab · Immagini e video dopo l'ok, e «Riprova» (decisioni 554, 560 e 561)
--
-- 1. `enqueue_draft_execution` ammette anche le generazioni: una spesa con `servizio = 'muapi'` e l'elenco
--    `generazioni`. Le fa un computer che dichiara la capacità `media`; Claude non serve.
-- 2. Una bozza non riuscita si può rimettere in coda, chiesto da chi può approvarla. Prima la chiave `execute:<id>` valeva
--    una volta sola, e dopo un errore (o un computer spento) restava solo «Segna come fatto». Mai se non si sa se è già
--    avvenuta: prima il Capo dice com'è andata. Finché un lavoro è aperto, chiederlo di nuovo restituisce quello.
-- 3. Tentativi: 3 per le pubblicazioni, che HQ ritenta da sé; 10 per il resto, dove ogni tentativo lo chiede una persona
--    (e senza tentativi non si poteva più nemmeno segnare come fatta).
-- 4. Chi approva dal telefono spesso ha il computer spento. L'esecuzione, e i lavori che partono dopo l'ok, aspettavano 15
--    minuti e poi si chiudevano: ora aspettano 3 giorni. Il resto non cambia.
-- 5. Le generazioni scrivono sulla bozza a che punto è ogni file (`save_draft_execution_progress`), prima di ogni invio e
--    dopo ogni risposta. Se il computer si ferma, un altro riparte da lì: ciò che è già pagato non si rimanda. Il Capo
--    decide solo sui file di cui non si sa niente (`partial`: ci sono, ma ne restano altri da fare).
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

-- Le generazioni di un tentativo interrotto si riprendono senza chiedere niente, se di ogni file si sa cosa è successo.
create function private.generations_known(p_level public.action_level, p_result jsonb) returns boolean
language sql immutable
set search_path = ''
as $$
  select coalesce(
    p_level = 'spend'
      and p_result -> 'inCorso' = 'true'::jsonb
      and jsonb_typeof(p_result -> 'generazioni') = 'array'
      and not p_result -> 'generazioni' @> '[{"stato": "da-verificare"}]'::jsonb,
    false)
$$;

revoke all on function private.generations_known(public.action_level, jsonb) from public, anon;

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
     and v.status in ('approved', 'edited', 'failed')
     and not private.generations_known(v.level, v.execution_result) then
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

create function public.save_draft_execution_progress(p_draft_id uuid, p_attempt integer, p_result jsonb)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v public.drafts;
begin
  select * into v from public.drafts where id = p_draft_id for update;
  if not found then
    raise exception 'bozza % inesistente', p_draft_id using errcode = 'P0002';
  end if;
  if auth.uid() is not null and not private.can_operate(v.workspace_id, v.client_id) then
    raise exception 'permesso negato: non operi su questo cliente' using errcode = '42501';
  end if;
  -- le stesse regole di chi registra l'esito: solo la propria presa in carico, ancora aperta
  if v.execution_lease_until is null or v.status not in ('approved', 'edited', 'failed')
     or p_attempt is null or v.execution_attempts <> p_attempt then
    raise exception 'la presa in carico della bozza non è più questa: niente altri invii' using errcode = '55000';
  end if;
  if auth.uid() is not null and v.execution_claimed_by is distinct from auth.uid() then
    raise exception 'esecuzione presa in carico da un''altra persona' using errcode = '42501';
  end if;
  if p_result is null or jsonb_typeof(p_result) <> 'object' or pg_column_size(p_result) > 262144 then
    raise exception 'avanzamento non valido' using errcode = '22023';
  end if;
  perform set_config('hq.draft_execution', 'on', true);
  update public.drafts
  set execution_result = p_result,
      -- chi scrive è vivo: un pacchetto di video dura più di un'ora
      execution_lease_until = greatest(execution_lease_until, now() + interval '30 minutes')
  where id = p_draft_id;
  perform set_config('hq.draft_execution', 'off', true);
end;
$$;

revoke all on function public.save_draft_execution_progress(uuid, integer, jsonb) from public, anon;
grant execute on function public.save_draft_execution_progress(uuid, integer, jsonb) to authenticated, service_role;

comment on function public.save_draft_execution_progress(uuid, integer, jsonb) is
  'Generazioni in corso (decisione 554): a che punto è ogni file, scritto da chi ha preso in carico la bozza.';

create or replace function public.confirm_draft_execution_outcome(
  p_draft_id uuid,
  p_outcome text,
  p_note text default null
) returns public.drafts
language plpgsql security definer
set search_path = ''
as $$
declare
  v public.drafts;
  v_uid uuid := auth.uid();
  v_proof jsonb;
begin
  if p_outcome is null or p_outcome not in ('executed', 'not_executed', 'partial') then
    raise exception 'esito non valido: "executed", "not_executed" oppure "partial"' using errcode = '22023';
  end if;
  select * into v from public.drafts where id = p_draft_id for update;
  if not found then
    raise exception 'bozza % inesistente', p_draft_id using errcode = 'P0002';
  end if;
  -- una persona, e solo il Capo: la conferma di un esito ignoto non è un'azione di sistema
  if v_uid is null or private.role_in(v.workspace_id) is distinct from 'capo' then
    raise exception 'permesso negato: l''esito di un''azione da verificare lo conferma solo il Capo' using errcode = '42501';
  end if;
  if v.execution_unverified_at is null then
    raise exception 'la bozza non ha un esito da verificare' using errcode = '55000';
  end if;
  v_proof := jsonb_build_object(
    'conferma', jsonb_build_object('esito', p_outcome, 'da', v_uid, 'il', now(), 'nota', p_note),
    'esitoPrecedente', v.execution_result,
    'nota', v.execution_unverified_note
  );
  perform set_config('hq.draft_execution', 'on', true);
  if p_outcome = 'executed' then
    update public.drafts
    set status = 'executed',
        execution_result = v_proof,
        executed_at = coalesce(executed_at, now()),
        execution_lease_until = null,
        execution_unverified_at = null,
        execution_unverified_note = null
    where id = p_draft_id
    returning * into v;
  else
    -- non avvenuta, o avvenuta solo in parte: la bozza torna a «Riprova»
    update public.drafts
    set status = case when status = 'executed' then status else 'failed' end,
        execution_result = v_proof,
        execution_lease_until = null,
        execution_unverified_at = null,
        execution_unverified_note = null
    where id = p_draft_id
    returning * into v;
  end if;
  perform set_config('hq.draft_execution', 'off', true);
  return v;
end;
$$;

create or replace function public.expire_unclaimed_jobs(p_workspace_id uuid, p_max_age_seconds integer default 900)
returns setof public.job_queue
language plpgsql security definer
set search_path = ''
as $$
declare
  j public.job_queue;
  v_uid uuid := auth.uid();
  v_age interval;
  v_nobody boolean;
  v_hint text;
  v_why text;
  v_approved boolean;
  v_wait text;
  v_again text;
begin
  if p_max_age_seconds is null or p_max_age_seconds < 60 then
    raise exception 'scadenza minima 60 secondi' using errcode = '22023';
  end if;
  if v_uid is not null and private.role_in(p_workspace_id) is distinct from 'capo'
     and private.role_in(p_workspace_id) is distinct from 'manager'
     and private.role_in(p_workspace_id) is distinct from 'operatore' then
    raise exception 'permesso negato: solo chi opera nel workspace chiude i job senza computer' using errcode = '42501';
  end if;
  v_age := make_interval(secs => p_max_age_seconds);
  -- di solito lo fa il primo computer che chiede lavoro: con tutti i computer spenti non lo farebbe nessuno
  perform public.release_expired_leases();
  for j in
    select q.* from public.job_queue q
    where q.workspace_id = p_workspace_id
      and q.status = 'queued'
      and q.kind in ('agent_run', 'automation', 'publish')
      -- nato dall'ok di una persona: aspetta il computer, un fine settimana compreso. I post programmati no: hanno un
      -- loro orario e una loro ripresa, non devono uscire giorni dopo
      and q.run_at < now() - case
        when q.attempts = 0 and q.kind <> 'publish'
          and (q.payload ? 'approvedDraftId' or q.source = 'after_approval')
          then greatest(v_age, interval '3 days')
        else v_age
      end
      and (
        q.attempts = 0
        -- iniziato e poi tornato in coda: il limite conta da quando è tornato (updated_at)
        or (q.updated_at < now() - v_age and exists (
          select 1 from public.chain_run_steps s where s.job_id = q.id and s.status in ('queued', 'running')))
      )
      and (v_uid is null or private.can_operate(q.workspace_id, q.client_id))
    for update
  loop
    -- un computer pienamente idoneo e acceso: il job è solo in attesa del suo turno, non si chiude
    if private.job_eligible_device_online(j, true) then
      continue;
    end if;
    -- nessun computer acceso di una persona idonea (senza guardare i connettori)?
    v_nobody := not private.job_eligible_device_online(j, false);
    v_approved := j.payload ? 'approvedDraftId';
    v_wait := case when j.attempts = 0 and j.kind <> 'publish'
        and (v_approved or j.source = 'after_approval') and v_age < interval '3 days'
      then '3 giorni' else (p_max_age_seconds / 60) || ' minuti' end;
    v_again := case when v_approved then 'premi «Riprova» sulla bozza' else 'rilancia' end;
    v_hint := case
      when j.target_user_id is not null
        then 'accendi il computer della persona indicata per questo lavoro, che deve poter lavorare su questo cliente, e rilancia'
      when v_approved
        then 'accendi il computer di chi ha approvato e ' || v_again
      when j.source = 'manual' and j.created_by is not null
        then 'accendi il computer di chi ha lanciato il lavoro e rilancia'
      else 'accendi il computer di chi è assegnato al cliente (o del Capo) e rilancia' end;
    v_why := case when j.attempts > 0
        then 'il computer si è spento a metà lavoro e nessuno lo ha ripreso: '
        when v_nobody then 'nessun computer di una persona che può lavorare su questo cliente è acceso'
        else 'nessun computer con i connettori richiesti' end;
    update public.job_queue q
    set status = 'failed',
        last_error = 'needs_device: ' || case when j.attempts > 0 then v_why || v_hint
          else v_why || ' (' || coalesce(nullif(array_to_string(q.required_capabilities, ', '), ''), 'nessuno indicato')
            || ') ha preso il job entro ' || v_wait || ': '
            || case when v_nobody then v_hint else 'accendi il computer giusto o collega i connettori e ' || v_again end end,
        completed_at = now()
    where q.id = j.id
    returning q.* into j;
    -- la run iniziata su quel computer non la sta portando avanti nessuno: non resta «al lavoro» nel Live
    if j.attempts > 0 then
      update public.runs r
      set status = 'failed', finished_at = now(), error = 'Il computer si è spento o ha perso la rete a metà lavoro.'
      where r.job_id = j.id and r.status in ('queued', 'running');
    end if;
    insert into public.activity_feed (workspace_id, client_id, actor_type, type, summary, subject_type, subject_id, payload)
    values (
      j.workspace_id, j.client_id, 'system', 'job.needs_device',
      case when j.attempts > 0
        then 'Il lavoro ' || coalesce(j.agent_slug, j.kind::text) || ' si è interrotto: il computer si è spento a metà e nessuno lo ha ripreso. ' || upper(left(v_hint, 1)) || substr(v_hint, 2) || '.'
        when v_nobody
        then 'Il lavoro ' || coalesce(j.agent_slug, j.kind::text) || ' non è partito: nessun computer di una persona che può lavorare su questo cliente è acceso. ' || upper(left(v_hint, 1)) || substr(v_hint, 2) || '.'
        else 'Il lavoro ' || coalesce(j.agent_slug, j.kind::text) || ' non è partito: nessun computer con i connettori giusti lo ha preso. Accendi un computer con i connettori richiesti (di chi ha lanciato il lavoro, se è stato lanciato a mano), poi ' || v_again || '.' end,
      'job', j.id::text,
      jsonb_build_object('kind', j.kind, 'requiredCapabilities', to_jsonb(j.required_capabilities),
        'targetDeviceId', j.target_device_id, 'noEligibleDevice', v_nobody)
    );
    return next j;
  end loop;
end;
$$;
