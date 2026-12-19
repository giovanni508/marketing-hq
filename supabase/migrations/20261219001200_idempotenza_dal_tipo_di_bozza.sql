-- =============================================================================
-- HQ Lab · Backend 3 (revisione) · Il primo claim non dichiara l'idempotenza a piacere
--
-- 20261219001100 salva il flag alla presa in carico, ma il primo valore resta quello del chiamante: chi opera sul
-- cliente poteva fare il primo claim di una pubblicazione Meta con p_idempotent = true e, se la presa in carico
-- scadeva senza esito, il claim successivo la riprendeva invece di metterla "da verificare" (rischio di un post
-- doppio). Il DB non conosce i manifest, ma conosce il tipo di bozza: pubblicazioni e spese non sono mai trattate
-- come idempotenti, qualunque cosa dica il chiamante (nessuna azione di spesa usa un connettore idempotente; le
-- pubblicazioni GHL diventano "da verificare" invece di essere riprese: prudente). Per le altre bozze vale ancora il
-- parametro, sempre senza rilassarsi.
-- =============================================================================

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
    and d.execution_attempts < 3
    and d.execution_unverified_at is null
    and (d.execution_lease_until is null or d.execution_lease_until < now())
  returning d.*;
  perform set_config('hq.draft_execution', 'off', true);
end;
$$;
