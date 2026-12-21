-- =============================================================================
-- HQ Lab · Eliminare approvazioni e processi (richiesta di Giovanni, decisioni 470-476)
--
-- «Nella versione web devo poter eliminare quando voglio le approvazioni e i processi in essere, perché sennò si fa
-- troppo casino.»
--
-- * delete_drafts(p_workspace_id, p_ids): elimina davvero le bozze (in attesa, decise o finite), al massimo 200 per
--   chiamata. Chi può: il Capo tutte; il Manager quelle dei clienti assegnati (o senza cliente), mai spese e
--   pubblicazioni: la stessa regola di chi decide (private.drafts_guard, canDecideDraft). Operatore e Viewer no.
--   Mai una bozza in esecuzione (execution_lease_until nel futuro, o un job `running` che la usa): resta, con il motivo.
--   Prima di eliminare: i job in coda o presi in carico che la citano (`payload.draftId`, es. `after_approval` e
--   pubblicazioni) si annullano; i messaggi Telegram ancora in coda che la citano si scartano. Le chiavi esterne fanno
--   il resto: feedback e pulsanti Telegram si cancellano con la bozza; costi (cost_ledger), file Drive indicizzati
--   (drive_files), messaggi della chat e presenza restano, con draft_id vuoto. I file su Drive non si toccano mai: i
--   link (scheda ed esito, decisioni 447-452) restano scritti nel feed.
--   Risultato: una riga per id chiesto (eliminata sì/no e perché). Una voce nel feed per chiamata: chi ha eliminato cosa.
-- * hide_runs(p_workspace_id, p_ids): «elimina» una run finita togliendola dalla lista (runs.hidden_at), non dal DB:
--   costi (cost_estimated_eur, cost_actual_eur, model_usage, cost_ledger), eventi, feedback e memoria restano e i conti
--   non cambiano. Mai una run ancora in corso: prima si ferma (stopRun annulla il job). Una run rimasta «in corso» con il
--   job già annullato o concluso si chiude come fermata. Chi può: il Capo tutte; Manager e Operatore le proprie e
--   quelle dei clienti assegnati (o senza cliente), come lo Stop. Al massimo 100 per chiamata, con la voce nel feed.
-- * runs.hidden_at e runs.hidden_by si scrivono solo dentro hide_runs: un update diretto li lascia come erano.
-- =============================================================================

alter table public.runs
  add column hidden_at timestamptz,
  add column hidden_by uuid references auth.users (id) on delete set null;

comment on column public.runs.hidden_at is
  'Run tolta dalla lista da una persona (hide_runs): resta nel DB per i costi e la memoria (decisione 472).';

create index runs_visible_idx on public.runs (workspace_id, created_at desc) where hidden_at is null;
create index runs_hidden_by_idx on public.runs (hidden_by);

create function private.runs_hidden_guard() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if coalesce(current_setting('hq.run_hide', true), '') = 'on' then
    return new;
  end if;
  if tg_op = 'INSERT' then
    new.hidden_at := null;
    new.hidden_by := null;
    return new;
  end if;
  -- update diretto: le due colonne non si toccano
  new.hidden_at := old.hidden_at;
  new.hidden_by := old.hidden_by;
  return new;
end;
$$;

create trigger runs_hidden_guard before insert or update on public.runs
  for each row execute function private.runs_hidden_guard();

-- -----------------------------------------------------------------------------
-- Bozze
-- -----------------------------------------------------------------------------
create function public.delete_drafts(p_workspace_id uuid, p_ids uuid[])
returns table (draft_id uuid, deleted boolean, reason text)
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_role public.member_role;
  v_ids uuid[];
  v_seen uuid[] := '{}';
  v_d public.drafts;
  v_reason text;
  v_done jsonb := '[]'::jsonb;
  v_clients uuid[] := '{}';
  v_first public.drafts;
  v_count integer := 0;
  v_with_client integer := 0;
  v_actor text;
  v_agent text;
  v_client uuid;
begin
  if v_uid is null then
    raise exception 'permesso negato: serve una persona collegata' using errcode = '42501';
  end if;
  v_role := private.role_in(p_workspace_id);
  if v_role is null then
    raise exception 'permesso negato: non fai parte di questa agenzia' using errcode = '42501';
  end if;
  if v_role not in ('capo', 'manager') then
    raise exception 'permesso negato: le bozze le elimina il Capo, o il Manager sui suoi clienti' using errcode = '42501';
  end if;
  select coalesce(array_agg(distinct x), '{}') into v_ids from unnest(coalesce(p_ids, '{}'::uuid[])) as x
  where x is not null;
  if cardinality(v_ids) > 200 then
    raise exception 'troppe bozze in una volta: al massimo 200' using errcode = '22023';
  end if;
  if cardinality(v_ids) = 0 then
    return;
  end if;

  for v_d in
    select * from public.drafts d
    where d.id = any (v_ids) and d.workspace_id = p_workspace_id
    order by d.created_at
    for update
  loop
    v_seen := v_seen || v_d.id;
    v_reason := null;
    if not (
      v_role = 'capo'
      or (v_role = 'manager' and not v_d.requires_capo
          and (v_d.client_id is null or private.is_assigned(v_d.client_id)))
    ) then
      v_reason := case
        when v_d.requires_capo and v_d.level = 'spend' then 'Le spese le elimina solo il Capo.'
        when v_d.requires_capo then 'Le pubblicazioni le elimina solo il Capo.'
        else 'Il cliente non è assegnato a te.'
      end;
    elsif v_d.execution_lease_until is not null and v_d.execution_lease_until > now() then
      v_reason := 'È in esecuzione adesso: aspetta che finisca, poi potrai eliminarla.';
    elsif exists (
      select 1 from public.job_queue j
      where j.workspace_id = p_workspace_id and j.status = 'running' and j.payload ->> 'draftId' = v_d.id::text
    ) then
      v_reason := 'Un computer la sta usando adesso: aspetta che finisca, poi potrai eliminarla.';
    end if;
    if v_reason is not null then
      draft_id := v_d.id;
      deleted := false;
      reason := v_reason;
      return next;
      continue;
    end if;

    -- quello che dipende dalla bozza e non ha una chiave esterna: job in coda e messaggi Telegram non ancora partiti
    update public.job_queue j
    set status = 'cancelled', completed_at = now(), lease_until = null, last_error = 'bozza eliminata'
    where j.workspace_id = p_workspace_id and j.status in ('queued', 'claimed')
      and j.payload ->> 'draftId' = v_d.id::text;
    update public.telegram_outbox o
    set status = 'dropped', error = 'bozza eliminata'
    where o.workspace_id = p_workspace_id and o.status = 'queued' and o.intent ->> 'draftId' = v_d.id::text;

    if v_count = 0 then
      v_first := v_d;
    end if;
    v_count := v_count + 1;
    if v_d.client_id is not null then
      v_with_client := v_with_client + 1;
      if not (v_d.client_id = any (v_clients)) then
        v_clients := v_clients || v_d.client_id;
      end if;
    end if;
    v_done := v_done || jsonb_build_array(jsonb_build_object(
      'id', v_d.id,
      'title', v_d.title,
      'agentSlug', v_d.agent_slug,
      'clientId', v_d.client_id,
      'status', v_d.status,
      'driveLinks', v_d.drive_links
    ));
    delete from public.drafts where id = v_d.id;
    draft_id := v_d.id;
    deleted := true;
    reason := null;
    return next;
  end loop;

  -- id di altre agenzie o inesistenti: «non trovata», senza dire altro
  for draft_id in select x from unnest(v_ids) as x where not (x = any (v_seen)) loop
    deleted := false;
    reason := 'Bozza non trovata.';
    return next;
  end loop;

  if v_count > 0 then
    select m.display_name into v_actor from public.members m
    where m.workspace_id = p_workspace_id and m.user_id = v_uid;
    v_client := case when cardinality(v_clients) = 1 and v_with_client = v_count then v_clients[1] end;
    if v_count = 1 then
      select a.name into v_agent from public.agents a
      where a.workspace_id = p_workspace_id and a.slug = v_first.agent_slug;
    end if;
    insert into public.activity_feed (
      workspace_id, client_id, actor_type, actor_user_id, type, summary, subject_type, subject_id, payload
    )
    values (
      p_workspace_id, v_client, 'person', v_uid, 'draft.deleted',
      case when v_count = 1
        then format('%s ha eliminato la bozza di %s: %s', coalesce(v_actor, 'Qualcuno'),
          coalesce(v_agent, v_first.agent_slug), v_first.title)
        else format('%s ha eliminato %s bozze', coalesce(v_actor, 'Qualcuno'), v_count)
      end,
      case when v_count = 1 then 'draft' end,
      case when v_count = 1 then v_first.id::text end,
      jsonb_build_object('drafts', v_done, 'driveFilesKept', true)
    );
  end if;
end;
$$;

-- -----------------------------------------------------------------------------
-- Run: si tolgono dalla lista, non dal DB
-- -----------------------------------------------------------------------------
create function public.hide_runs(p_workspace_id uuid, p_ids uuid[])
returns table (run_id uuid, hidden boolean, reason text)
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_role public.member_role;
  v_ids uuid[];
  v_seen uuid[] := '{}';
  v_r public.runs;
  v_reason text;
  v_done jsonb := '[]'::jsonb;
  v_clients uuid[] := '{}';
  v_first public.runs;
  v_count integer := 0;
  v_with_client integer := 0;
  v_actor text;
  v_agent text;
begin
  if v_uid is null then
    raise exception 'permesso negato: serve una persona collegata' using errcode = '42501';
  end if;
  v_role := private.role_in(p_workspace_id);
  if v_role is null then
    raise exception 'permesso negato: non fai parte di questa agenzia' using errcode = '42501';
  end if;
  if v_role = 'viewer' then
    raise exception 'permesso negato: il ruolo Viewer è di sola lettura' using errcode = '42501';
  end if;
  select coalesce(array_agg(distinct x), '{}') into v_ids from unnest(coalesce(p_ids, '{}'::uuid[])) as x
  where x is not null;
  if cardinality(v_ids) > 100 then
    raise exception 'troppe run in una volta: al massimo 100' using errcode = '22023';
  end if;
  if cardinality(v_ids) = 0 then
    return;
  end if;

  for v_r in
    select * from public.runs r
    where r.id = any (v_ids) and r.workspace_id = p_workspace_id
    order by r.created_at
    for update
  loop
    v_seen := v_seen || v_r.id;
    v_reason := null;
    if v_r.hidden_at is not null then
      -- già tolta: niente da fare (una seconda chiamata dopo un errore di rete)
      run_id := v_r.id;
      hidden := true;
      reason := null;
      return next;
      continue;
    end if;
    if not (v_role = 'capo' or v_r.launched_by = v_uid or private.can_operate(p_workspace_id, v_r.client_id)) then
      v_reason := 'Il cliente non è assegnato a te.';
    elsif v_r.status in ('queued', 'running') and (
      v_r.job_id is null
      or exists (
        select 1 from public.job_queue j
        where j.id = v_r.job_id and j.status in ('queued', 'claimed', 'running')
      )
    ) then
      v_reason := 'È ancora in corso: fermala prima.';
    end if;
    if v_reason is not null then
      run_id := v_r.id;
      hidden := false;
      reason := v_reason;
      return next;
      continue;
    end if;

    perform set_config('hq.run_hide', 'on', true);
    update public.runs set
      hidden_at = now(),
      hidden_by = v_uid,
      -- il job è già annullato o concluso: la run non la sta eseguendo nessuno, si chiude come fermata
      status = case when status in ('queued', 'running') then 'cancelled'::public.run_status else status end,
      finished_at = case when status in ('queued', 'running') then coalesce(finished_at, now()) else finished_at end
    where id = v_r.id;
    perform set_config('hq.run_hide', '', true);

    if v_count = 0 then
      v_first := v_r;
    end if;
    v_count := v_count + 1;
    if v_r.client_id is not null then
      v_with_client := v_with_client + 1;
      if not (v_r.client_id = any (v_clients)) then
        v_clients := v_clients || v_r.client_id;
      end if;
    end if;
    v_done := v_done || jsonb_build_array(jsonb_build_object(
      'id', v_r.id,
      'agentSlug', v_r.agent_slug,
      'clientId', v_r.client_id,
      'status', v_r.status,
      'costEstimatedEur', v_r.cost_estimated_eur,
      'costActualEur', v_r.cost_actual_eur
    ));
    run_id := v_r.id;
    hidden := true;
    reason := null;
    return next;
  end loop;

  for run_id in select x from unnest(v_ids) as x where not (x = any (v_seen)) loop
    hidden := false;
    reason := 'Run non trovata.';
    return next;
  end loop;

  if v_count > 0 then
    select m.display_name into v_actor from public.members m
    where m.workspace_id = p_workspace_id and m.user_id = v_uid;
    if v_count = 1 then
      select a.name into v_agent from public.agents a
      where a.workspace_id = p_workspace_id and a.slug = v_first.agent_slug;
    end if;
    insert into public.activity_feed (
      workspace_id, client_id, actor_type, actor_user_id, type, summary, subject_type, subject_id, payload
    )
    values (
      p_workspace_id,
      case when cardinality(v_clients) = 1 and v_with_client = v_count then v_clients[1] end,
      'person', v_uid, 'run.removed',
      case when v_count = 1
        then format('%s ha tolto dalla lista la run di %s', coalesce(v_actor, 'Qualcuno'),
          coalesce(v_agent, v_first.agent_slug))
        else format('%s ha tolto dalla lista %s run', coalesce(v_actor, 'Qualcuno'), v_count)
      end,
      case when v_count = 1 then 'run' end,
      case when v_count = 1 then v_first.id::text end,
      jsonb_build_object('runs', v_done, 'costsKept', true)
    );
  end if;
end;
$$;

revoke all on function private.runs_hidden_guard() from public, anon, authenticated;
revoke all on function public.delete_drafts(uuid, uuid[]) from public, anon;
grant execute on function public.delete_drafts(uuid, uuid[]) to authenticated;
revoke all on function public.hide_runs(uuid, uuid[]) from public, anon;
grant execute on function public.hide_runs(uuid, uuid[]) to authenticated;
