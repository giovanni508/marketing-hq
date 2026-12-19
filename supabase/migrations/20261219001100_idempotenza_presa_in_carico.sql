-- =============================================================================
-- HQ Lab · Backend 3 · Il flag di idempotenza si salva alla presa in carico
--
-- Revisione di backend 2: se "da verificare" dipendeva dal parametro `p_idempotent` di chi chiamava
-- claim_draft_execution, un secondo chiamante poteva dichiarare `true` e riprendere una presa in carico scaduta di
-- un'azione senza idempotenza (Meta), rischiando un duplicato.
--
-- * drafts.execution_idempotent: flag salvato alla presa in carico. Il primo valore arriva da chi esegue (il
--   Runner e l'esecutore delle porte lo ricavano dal connettore dell'azione nel manifest: il DB non conosce i
--   manifest); da lì in poi non si rilassa mai: una presa in carico con p_idempotent = false lo rende falso per
--   sempre, e una scadenza si valuta con il flag salvato, non con il parametro di chi chiama dopo.
-- * drafts_guard: la colonna non nasce valorizzata e non si modifica fuori da claim_draft_execution.
-- =============================================================================

alter table public.drafts add column execution_idempotent boolean;
comment on column public.drafts.execution_idempotent is
  'Idempotenza dell''azione, salvata alla presa in carico (claim_draft_execution) e mai rilassata: una presa in carico scaduta senza esito di un''azione non idempotente diventa "da verificare" qualunque sia il parametro del chiamante successivo.';

-- Guardia delle bozze: come in 20261219000800, più execution_idempotent.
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
       or new.execution_started_at is not null or new.execution_idempotent is not null then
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
       or new.execution_started_at is distinct from old.execution_started_at
       or new.execution_idempotent is distinct from old.execution_idempotent) then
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

-- claim_draft_execution: la scadenza si valuta con il flag salvato.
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
  -- vale il flag salvato alla presa in carico precedente (non quello di chi chiama adesso); solo per le bozze prese
  -- in carico prima di questa migrazione (flag assente) vale il parametro
  if not coalesce(v.execution_idempotent, p_idempotent) and v.execution_lease_until is not null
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
      -- il flag non si rilassa mai: una presa in carico non idempotente lo rende non idempotente per sempre
      execution_idempotent = case
        when d.execution_idempotent is null then p_idempotent
        else d.execution_idempotent and p_idempotent
      end
  where d.id = p_draft_id
    and d.status in ('approved', 'edited', 'failed')
    and d.execution_attempts < 3
    and d.execution_unverified_at is null
    and (d.execution_lease_until is null or d.execution_lease_until < now())
  returning d.*;
  perform set_config('hq.draft_execution', 'off', true);
end;
$$;
