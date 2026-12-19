-- =============================================================================
-- HQ Lab · Chiusura Fase 1 · "Salva" di una bozza in attesa (decisione 135)
--
-- DraftRepository.updatePayload: si modifica il contenuto di una bozza ancora in attesa senza deciderla.
-- * drafts_guard (come in 20261219001100, più): il contenuto (payload, original_payload, diff) di una bozza pending
--   lo cambia chi opera sul cliente (Capo; Manager e Operatore sui clienti assegnati, come prima), ma quello delle
--   bozze di spesa e di pubblicazione (requires_capo) solo il Capo, che è anche l'unico che le approva: nessuno
--   cambia importi o testi pubblici sotto gli occhi di chi approva. Mai mentre un'altra persona tiene il lock
--   morbido; original_payload = l'originale dell'agente, fissato dal DB alla prima modifica (non falsificabile).
--   Vale anche per "Salva e approva" (decisione edited).
-- * update_draft_payload: aggiornamento atomico con controllo di concorrenza facoltativo (updated_at atteso, al
--   millisecondo): nessuna riga se la bozza non è più in attesa o è cambiata nel frattempo; il lock morbido (prenderlo,
--   rinnovarlo, lasciarlo) non cambia updated_at delle bozze.
-- =============================================================================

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
  v_content_changed boolean;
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

  v_content_changed := new.payload is distinct from old.payload
    or new.original_payload is distinct from old.original_payload
    or new.diff is distinct from old.diff;

  -- Contenuto di una bozza in attesa (decisione 135): chi opera sul cliente, ma spese e pubblicazioni solo il Capo;
  -- mai mentre un'altra persona tiene il lock morbido; l'originale dell'agente lo fissa il DB.
  if old.status = 'pending' and v_content_changed then
    v_role := private.role_in(new.workspace_id);
    if not (
      v_role = 'capo'
      or (v_role in ('manager', 'operatore') and not v_requires_capo
          and (new.client_id is null or private.is_assigned(new.client_id)))
    ) then
      raise exception 'permesso negato: %',
        case when v_requires_capo
          then 'il contenuto delle bozze di spesa e di pubblicazione lo modifica solo il Capo'
          else 'il contenuto di una bozza lo modifica chi opera sul cliente (non il Viewer)' end
        using errcode = '42501';
    end if;
    if old.locked_by is not null and old.locked_by <> v_uid and old.locked_until > now() then
      raise exception 'la bozza la sta modificando un''altra persona: riprova quando ha finito' using errcode = '55P03';
    end if;
    new.original_payload := case
      when new.payload is distinct from old.payload then coalesce(old.original_payload, old.payload)
      else old.original_payload
    end;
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

-- updated_at delle bozze: cambia solo se cambia qualcosa oltre al lock morbido. lock_draft e unlock_draft (anche i
-- rinnovi del lock di chi sta modificando) non rendono "cambiata" la bozza che una persona ha aperto: il controllo di
-- concorrenza di update_draft_payload scatta solo per contenuto, stato ed esecuzione.
create function private.drafts_set_updated_at() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  -- requires_capo è generata (in un trigger BEFORE vale null in new): deriva da level e is_publication, confrontati
  if (to_jsonb(new) - array['locked_by', 'locked_until', 'updated_at', 'requires_capo'])
     is distinct from (to_jsonb(old) - array['locked_by', 'locked_until', 'updated_at', 'requires_capo']) then
    new.updated_at := now();
  else
    new.updated_at := old.updated_at;
  end if;
  return new;
end;
$$;
drop trigger set_updated_at on public.drafts;
create trigger set_updated_at before update on public.drafts
  for each row execute function private.drafts_set_updated_at();

create function public.update_draft_payload(
  p_draft_id uuid,
  p_payload jsonb,
  p_diff text default null,
  p_expected_updated_at timestamptz default null
) returns setof public.drafts
language sql security invoker
set search_path = ''
as $$
  update public.drafts d
  set payload = p_payload,
      diff = p_diff
  where d.id = p_draft_id
    and d.status = 'pending'
    and auth.uid() is not null
    and (
      p_expected_updated_at is null
      or date_trunc('milliseconds', d.updated_at) = date_trunc('milliseconds', p_expected_updated_at)
    )
  returning d.*;
$$;

revoke all on function public.update_draft_payload(uuid, jsonb, text, timestamptz) from public, anon;
grant execute on function public.update_draft_payload(uuid, jsonb, text, timestamptz) to authenticated, service_role;
