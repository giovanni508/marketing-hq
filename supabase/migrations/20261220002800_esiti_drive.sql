-- =============================================================================
-- HQ Lab · Ogni approvazione lascia un file su Drive (decisioni 447-452, richiesta di Giovanni)
--
-- «Ogni output o approvazione deve essere correlato da Drive.» Quando l'agente prepara una bozza, il runner scrive su
-- Drive la sua scheda (testo, motivazione, costo). Quando la bozza viene decisa, il computer HQ di chi ha deciso scrive
-- un secondo file, l'esito (chi, quando, approvata o rifiutata, versione finale), e lo registra qui.
-- * drafts.outcome_due: true quando la bozza passa da «in attesa» a decisa (approvata, modificata o rifiutata). Lo mette
--   il DB, non chi decide. Le bozze decise prima di questa migrazione restano false: nessun esito arretrato.
-- * drafts.outcome_file_at: quando l'esito è stato scritto su Drive. Lo mette solo record_draft_outcome_file.
-- * Nessuno cambia queste due colonne con un update diretto: il trigger tiene i valori di prima.
-- * draft_outcomes_to_file: le bozze decise da me (o, dopo un'ora, da chiunque se sono il Capo: chi ha deciso può non
--   avere un computer acceso) con l'esito ancora da scrivere, degli ultimi 30 giorni, sui clienti su cui opero.
-- * record_draft_outcome_file: aggiunge il link del file a drive_links (una volta sola) e segna outcome_file_at.
-- =============================================================================

alter table public.drafts
  add column outcome_due boolean not null default false,
  add column outcome_file_at timestamptz;

create index drafts_outcome_due_idx on public.drafts (workspace_id, decided_at)
  where outcome_due and outcome_file_at is null;

create function private.drafts_outcome_file() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    new.outcome_due := false;
    new.outcome_file_at := null;
    return new;
  end if;
  if coalesce(current_setting('hq.draft_outcome', true), '') = 'on' then
    return new;
  end if;
  -- update diretto: le due colonne non si toccano
  new.outcome_due := old.outcome_due;
  new.outcome_file_at := old.outcome_file_at;
  -- la decisione rende dovuto l'esito su Drive
  if old.status = 'pending' and new.status in ('approved', 'edited', 'rejected') then
    new.outcome_due := true;
  end if;
  return new;
end;
$$;

create trigger drafts_outcome_file before insert or update on public.drafts
  for each row execute function private.drafts_outcome_file();

-- Chi scrive l'esito: chi ha deciso; dopo un'ora anche il Capo (dal suo computer), sempre solo chi opera sul cliente.
create function private.can_file_draft_outcome(p_draft public.drafts) returns boolean
language sql stable security definer
set search_path = ''
as $$
  select (select auth.uid()) is not null
    and private.can_operate(p_draft.workspace_id, p_draft.client_id)
    and (
      p_draft.decided_by = (select auth.uid())
      or (private.role_in(p_draft.workspace_id) = 'capo' and p_draft.decided_at < now() - interval '1 hour')
    );
$$;

create function public.draft_outcomes_to_file(p_workspace_id uuid, p_limit integer default 20)
returns setof public.drafts
language sql stable security definer
set search_path = ''
as $$
  select d.* from public.drafts d
  where d.workspace_id = p_workspace_id
    and d.outcome_due
    and d.outcome_file_at is null
    and d.status <> 'pending'
    and d.decided_at is not null
    and d.decided_at > now() - interval '30 days'
    and private.can_file_draft_outcome(d)
  order by d.decided_at
  limit least(greatest(coalesce(p_limit, 20), 1), 50);
$$;

create function public.record_draft_outcome_file(p_draft_id uuid, p_link jsonb) returns public.drafts
language plpgsql security definer
set search_path = ''
as $$
declare
  v_d public.drafts;
  v_link jsonb;
begin
  select * into v_d from public.drafts where id = p_draft_id for update;
  if not found or private.role_in(v_d.workspace_id) is null then
    raise exception 'bozza non trovata' using errcode = 'P0002';
  end if;
  if v_d.status = 'pending' or v_d.decided_at is null then
    raise exception 'la bozza non è ancora decisa' using errcode = '55000';
  end if;
  if not private.can_file_draft_outcome(v_d) then
    raise exception 'permesso negato: l''esito su Drive lo scrive chi ha deciso (o il Capo, dopo un''ora)'
      using errcode = '42501';
  end if;
  if jsonb_typeof(p_link) is distinct from 'object'
     or coalesce(p_link ->> 'fileId', '') = '' or length(p_link ->> 'fileId') > 300
     or coalesce(p_link ->> 'name', '') = '' or length(p_link ->> 'name') > 300
     or coalesce(p_link ->> 'url', '') !~ '^https://[^[:space:]]+$' or length(p_link ->> 'url') > 2000
     or length(coalesce(p_link ->> 'logicalPath', '')) > 500 or length(coalesce(p_link ->> 'mimeType', '')) > 200 then
    raise exception 'link di Drive non valido' using errcode = '22023';
  end if;
  -- già registrato: niente da fare (il computer può ripetere la chiamata dopo un errore di rete)
  if v_d.outcome_file_at is not null then
    return v_d;
  end if;
  v_link := jsonb_build_object(
    'fileId', p_link ->> 'fileId',
    'name', p_link ->> 'name',
    'url', p_link ->> 'url',
    'mimeType', coalesce(nullif(p_link ->> 'mimeType', ''), 'text/markdown'),
    'logicalPath', coalesce(p_link ->> 'logicalPath', ''),
    'createdAt', to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
  );
  perform set_config('hq.draft_outcome', 'on', true);
  update public.drafts set
    drive_links = case
      when exists (select 1 from jsonb_array_elements(drive_links) l where l ->> 'fileId' = v_link ->> 'fileId')
        then drive_links
      else drive_links || jsonb_build_array(v_link)
    end,
    outcome_file_at = now()
  where id = p_draft_id
  returning * into v_d;
  perform set_config('hq.draft_outcome', '', true);
  return v_d;
end;
$$;

revoke all on function private.drafts_outcome_file() from public, anon, authenticated;
revoke all on function private.can_file_draft_outcome(public.drafts) from public, anon;
grant execute on function private.can_file_draft_outcome(public.drafts) to authenticated, service_role;
revoke all on function public.draft_outcomes_to_file(uuid, integer) from public, anon;
grant execute on function public.draft_outcomes_to_file(uuid, integer) to authenticated, service_role;
revoke all on function public.record_draft_outcome_file(uuid, jsonb) from public, anon;
grant execute on function public.record_draft_outcome_file(uuid, jsonb) to authenticated, service_role;
