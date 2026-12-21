-- =============================================================================
-- HQ Lab · Esecuzione dopo l'ok in produzione (decisione 477)
--
-- In produzione il server non esegue nulla: dopo l'approvazione di una bozza eseguibile (chiamata `mcp` o piano del
-- browser nel payload) l'app mette in coda UNA run di esecuzione, che un computer della squadra prende e il runner
-- esegue con la guardia delle chiamate attese.
--
-- `enqueue_draft_execution(bozza, capacità)`:
--   * solo chi può approvare la bozza (il Capo; un Manager per le bozze che non sono spese o pubblicazioni, sul cliente
--     che segue): stessa regola di `private.drafts_guard`;
--   * solo bozze approvate (`approved` o `edited`) di livello azione o spesa, con `mcp` oppure `browser` (mai entrambi);
--   * una sola volta per bozza: chiave `execute:<id>` (un secondo ok, o un doppio clic, restituisce lo stesso job);
--   * il payload del job nasce dal DB (agente, cliente, bozza), mai da chi chiama; per le spese porta la conferma del
--     Capo che approva (`spendConfirmedBy`), che il runner ricontrolla insieme al gate di spesa;
--   * il job è `manual` di chi approva: lo prende un suo computer (claim_job), con le capacità indicate (`claude` sempre).
-- =============================================================================

create function public.enqueue_draft_execution(p_draft_id uuid, p_capabilities text[] default '{}')
returns uuid
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_draft public.drafts%rowtype;
  v_role public.member_role;
  v_caps text[];
  v_key text;
  v_job uuid;
  v_payload jsonb;
begin
  if v_uid is null then
    raise exception 'accedi per continuare' using errcode = '42501';
  end if;
  select * into v_draft from public.drafts d where d.id = p_draft_id;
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
  if v_draft.status not in ('approved', 'edited') then
    raise exception 'la bozza non è approvata: non si esegue' using errcode = '55000';
  end if;
  if v_draft.level not in ('action', 'spend') then
    raise exception 'questa bozza non ha un''azione da eseguire' using errcode = '22023';
  end if;
  if jsonb_typeof(v_draft.payload) <> 'object'
     or not (v_draft.payload ? 'mcp' or v_draft.payload ? 'browser') then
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
  select array_agg(distinct c order by c) into v_caps
  from unnest(array['claude'] || coalesce(p_capabilities, '{}')) c;

  v_key := 'execute:' || v_draft.id::text;
  v_payload := jsonb_build_object('approvedDraftId', v_draft.id);
  if v_draft.level = 'spend' then
    -- la conferma della spesa è di chi approva, ed è il Capo (requires_capo): il runner la ricontrolla
    v_payload := v_payload || jsonb_build_object('spendConfirmedBy', v_uid);
  end if;

  insert into public.job_queue (workspace_id, client_id, kind, agent_slug, source, payload, priority,
    required_capabilities, dedupe_key, max_attempts, created_by)
  values (v_draft.workspace_id, v_draft.client_id, 'agent_run', v_draft.agent_slug, 'manual', v_payload, 20,
    v_caps, v_key, 1, v_uid)
  on conflict (workspace_id, dedupe_key) do nothing
  returning id into v_job;
  if v_job is null then
    select j.id into v_job from public.job_queue j
    where j.workspace_id = v_draft.workspace_id and j.dedupe_key = v_key;
  end if;
  return v_job;
end;
$$;

revoke all on function public.enqueue_draft_execution(uuid, text[]) from public, anon;
grant execute on function public.enqueue_draft_execution(uuid, text[]) to authenticated;

comment on function public.enqueue_draft_execution(uuid, text[]) is
  'Esecuzione dopo l''ok (decisione 477): un job agent_run con approvedDraftId per bozza approvata, una volta sola.';

-- -----------------------------------------------------------------------------
-- Bozza eliminata (decisioni 470-476) con l'esecuzione già in coda: il job dell'esecuzione cita la bozza con
-- `approvedDraftId` (non `draftId`, che `delete_drafts` già annulla). Prima di eliminare la bozza:
--   * un job di esecuzione in coda o preso in carico si annulla;
--   * se un computer la sta eseguendo adesso (job `running`), l'eliminazione si ferma con il motivo.
-- -----------------------------------------------------------------------------
create function private.drafts_cancel_execution_on_delete() returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if exists (
    select 1 from public.job_queue j
    where j.workspace_id = old.workspace_id and j.status = 'running'
      and j.payload ->> 'approvedDraftId' = old.id::text
  ) then
    raise exception 'la bozza «%» è in esecuzione adesso: aspetta che finisca, poi potrai eliminarla', old.title
      using errcode = '55000';
  end if;
  update public.job_queue j
  set status = 'cancelled', completed_at = now(), lease_until = null, last_error = 'bozza eliminata'
  where j.workspace_id = old.workspace_id and j.status in ('queued', 'claimed')
    and j.payload ->> 'approvedDraftId' = old.id::text;
  return old;
end;
$$;

create trigger drafts_cancel_execution_on_delete before delete on public.drafts
  for each row execute function private.drafts_cancel_execution_on_delete();

revoke all on function private.drafts_cancel_execution_on_delete() from public, anon, authenticated;
