-- =============================================================================
-- HQ Lab · Backend 2 · Esito "da verificare" per le azioni senza idempotenza (Meta)
--
-- Se la chiamata di scrittura è autorizzata dalla guardia ma l'esito non arriva (Stop, timeout, crash, risposta
-- ambigua), per un servizio senza chiave di idempotenza (Meta) un nuovo tentativo potrebbe duplicare l'azione.
-- La bozza resta nello stato "failed" (la tabella degli stati usata dal frontend non cambia) e riceve due campi
-- facoltativi: execution_unverified_at / execution_unverified_note. Finché sono valorizzati,
-- claim_draft_execution non concede nessun nuovo tentativo. Solo il Capo, con confirm_draft_execution_outcome,
-- dice com'è andata: "executed" (l'azione è avvenuta) oppure "not_executed" (si può ritentare).
--
-- * complete_draft_execution_unverified: chiude la presa in carico come "esito ignoto" (chi esegue).
-- * claim_draft_execution(bozza, lease, idempotente): con idempotente = false, una presa in carico scaduta senza
--   esito (computer spento a metà) diventa "da verificare" invece di essere ripresa. Default true: come prima.
-- * begin_draft_execution / release_draft_execution: una volta iniziata l'esecuzione (la guardia può autorizzare la
--   scrittura) la presa in carico non si rilascia più: il rilascio è solo per chi non è mai partito.
-- * confirm_draft_execution_outcome: azione del Capo (RLS: ruolo nel workspace), registra chi, quando e perché.
-- =============================================================================

alter table public.drafts
  add column execution_unverified_at timestamptz,
  add column execution_unverified_note text,
  add column execution_started_at timestamptz;
comment on column public.drafts.execution_started_at is
  'La run ha iniziato il tentativo corrente (begin_draft_execution): da qui la guardia può aver autorizzato la scrittura e la presa in carico non si rilascia più.';
comment on column public.drafts.execution_unverified_at is
  'Esito dell''esecuzione ignoto (azione forse avvenuta): nessun nuovo tentativo finché il Capo non lo conferma.';

-- Guardia delle bozze: come prima, più i campi dell'esito da verificare.
create or replace function private.drafts_guard() returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_role public.member_role;
  v_requires_capo boolean := (new.level = 'spend' or new.is_publication);
  v_allowed public.draft_status[];
  v_exec boolean := coalesce(current_setting('hq.draft_execution', true), '') = 'on';
begin
  -- Chiamate di sistema (service_role o migrazioni): nessun vincolo di ruolo.
  if v_uid is null then
    return new;
  end if;

  if tg_op = 'INSERT' then
    if new.status <> 'pending' or new.decided_by is not null then
      raise exception 'una bozza nasce in attesa di approvazione' using errcode = '42501';
    end if;
    if new.execution_attempts <> 0 or new.execution_lease_until is not null or new.execution_claimed_by is not null
       or new.execution_unverified_at is not null or new.execution_unverified_note is not null
       or new.execution_started_at is not null then
      raise exception 'una bozza nasce senza esecuzioni' using errcode = '42501';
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

  -- Le colonne dell'esecuzione cambiano solo dentro claim_draft_execution e complete_draft_execution.
  if not v_exec and (
       new.execution_attempts is distinct from old.execution_attempts
       or new.execution_lease_until is distinct from old.execution_lease_until
       or new.execution_claimed_by is distinct from old.execution_claimed_by
       or new.execution_unverified_at is distinct from old.execution_unverified_at
       or new.execution_unverified_note is distinct from old.execution_unverified_note
       or new.execution_started_at is distinct from old.execution_started_at) then
    raise exception 'esecuzione: si cambia solo con la presa in carico (claim_draft_execution) e con le funzioni dell''esito' using errcode = '42501';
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
    when 'failed' then array['executed', 'failed']::public.draft_status[]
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
    if not v_exec then
      raise exception 'esito dell''esecuzione senza presa in carico (complete_draft_execution)' using errcode = '42501';
    end if;
    if old.payload is distinct from new.payload then
      raise exception 'bozza già decisa: il contenuto non si modifica' using errcode = '42501';
    end if;
    new.executed_at := coalesce(new.executed_at, now());
  end if;
  return new;
end;
$$;

-- -----------------------------------------------------------------------------
-- complete_draft_execution_unverified(bozza, tentativo, risultato, nota)
-- -----------------------------------------------------------------------------
create function public.complete_draft_execution_unverified(
  p_draft_id uuid,
  p_attempt integer,
  p_result jsonb default null,
  p_note text default null
) returns public.drafts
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
  if v.execution_lease_until is null or v.status not in ('approved', 'edited', 'failed') then
    raise exception 'esecuzione non presa in carico: usa claim_draft_execution prima di registrare l''esito'
      using errcode = '55000';
  end if;
  if p_attempt is null or v.execution_attempts <> p_attempt then
    raise exception 'esito del tentativo % su una presa in carico del tentativo %: non si registra',
      p_attempt, v.execution_attempts using errcode = '55000';
  end if;
  if auth.uid() is not null and v.execution_claimed_by is distinct from auth.uid() then
    raise exception 'esecuzione presa in carico da un''altra persona' using errcode = '42501';
  end if;
  perform set_config('hq.draft_execution', 'on', true);
  update public.drafts
  set status = 'failed',
      execution_result = p_result,
      executed_at = now(),
      execution_lease_until = null,
      execution_unverified_at = now(),
      execution_unverified_note = coalesce(nullif(p_note, ''), 'esito dell''azione non confermato')
  where id = p_draft_id
  returning * into v;
  perform set_config('hq.draft_execution', 'off', true);
  return v;
end;
$$;

-- -----------------------------------------------------------------------------
-- claim_draft_execution con il parametro "idempotente" e il blocco delle bozze da verificare
-- -----------------------------------------------------------------------------
drop function public.claim_draft_execution(uuid, integer);

create function public.claim_draft_execution(
  p_draft_id uuid,
  p_lease_seconds integer default 300,
  p_idempotent boolean default true
) returns setof public.drafts
language plpgsql security definer
set search_path = ''
as $$
declare
  v public.drafts;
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
  -- esito ignoto: nessun nuovo tentativo finché il Capo non conferma com'è andata
  if v.execution_unverified_at is not null then
    return;
  end if;
  -- presa in carico scaduta senza esito (computer spento o processo morto a metà): senza idempotenza la chiamata
  -- potrebbe essere avvenuta, quindi la bozza diventa "da verificare" invece di essere ripresa
  if not p_idempotent and v.execution_lease_until is not null and v.execution_lease_until < now()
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
      execution_started_at = null
  where d.id = p_draft_id
    and d.status in ('approved', 'edited', 'failed')
    and d.execution_attempts < 3
    and d.execution_unverified_at is null
    and (d.execution_lease_until is null or d.execution_lease_until < now())
  returning d.*;
  perform set_config('hq.draft_execution', 'off', true);
end;
$$;

-- -----------------------------------------------------------------------------
-- confirm_draft_execution_outcome(bozza, esito, nota): solo il Capo.
--   'executed'     → l'azione è avvenuta: la bozza diventa "executed" (non si ritenta mai più)
--   'not_executed' → non è avvenuta: cade il blocco, la bozza si può ritentare (se restano tentativi)
-- -----------------------------------------------------------------------------
create function public.confirm_draft_execution_outcome(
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
  if p_outcome not in ('executed', 'not_executed') then
    raise exception 'esito non valido: "executed" oppure "not_executed"' using errcode = '22023';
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

-- -----------------------------------------------------------------------------
-- begin_draft_execution(bozza, tentativo): la run sta per partire con la bozza presa in carico. Da qui la
-- presa in carico non si rilascia più (la guardia può autorizzare la scrittura in qualsiasi momento).
-- -----------------------------------------------------------------------------
create function public.begin_draft_execution(p_draft_id uuid, p_attempt integer)
returns setof public.drafts
language plpgsql security definer
set search_path = ''
as $$
declare
  v public.drafts;
begin
  select * into v from public.drafts where id = p_draft_id for update;
  if not found then
    return;
  end if;
  if auth.uid() is not null and not private.can_operate(v.workspace_id, v.client_id) then
    raise exception 'permesso negato: non operi su questo cliente' using errcode = '42501';
  end if;
  if auth.uid() is not null and v.execution_claimed_by is distinct from auth.uid() then
    return;
  end if;
  perform set_config('hq.draft_execution', 'on', true);
  return query
  update public.drafts d
  set execution_started_at = coalesce(d.execution_started_at, now())
  where d.id = p_draft_id
    and d.execution_attempts = p_attempt
    and p_attempt > 0
    and d.execution_lease_until is not null
    and d.status in ('approved', 'edited', 'failed')
  returning d.*;
  perform set_config('hq.draft_execution', 'off', true);
end;
$$;

-- Rilascio: come prima, ma solo se l'esecuzione non è mai iniziata (begin_draft_execution non chiamata).
create or replace function public.release_draft_execution(p_draft_id uuid, p_attempt integer)
returns setof public.drafts
language plpgsql security definer
set search_path = ''
as $$
declare
  v public.drafts;
begin
  select * into v from public.drafts where id = p_draft_id for update;
  if not found then
    return;
  end if;
  if auth.uid() is not null and not private.can_operate(v.workspace_id, v.client_id) then
    raise exception 'permesso negato: non operi su questo cliente' using errcode = '42501';
  end if;
  if auth.uid() is not null and v.execution_claimed_by is distinct from auth.uid() then
    return;
  end if;
  perform set_config('hq.draft_execution', 'on', true);
  return query
  update public.drafts d
  set execution_attempts = d.execution_attempts - 1,
      execution_lease_until = null,
      execution_claimed_by = null
  where d.id = p_draft_id
    and d.execution_attempts = p_attempt
    and p_attempt > 0
    and d.execution_lease_until is not null
    and d.execution_started_at is null
    and d.status in ('approved', 'edited', 'failed')
  returning d.*;
  perform set_config('hq.draft_execution', 'off', true);
end;
$$;

revoke all on function public.begin_draft_execution(uuid, integer) from public, anon;
grant execute on function public.begin_draft_execution(uuid, integer) to authenticated, service_role;
revoke all on function public.complete_draft_execution_unverified(uuid, integer, jsonb, text) from public, anon;
revoke all on function public.claim_draft_execution(uuid, integer, boolean) from public, anon;
revoke all on function public.confirm_draft_execution_outcome(uuid, text, text) from public, anon;
grant execute on function public.complete_draft_execution_unverified(uuid, integer, jsonb, text)
  to authenticated, service_role;
grant execute on function public.claim_draft_execution(uuid, integer, boolean) to authenticated, service_role;
grant execute on function public.confirm_draft_execution_outcome(uuid, text, text) to authenticated;
