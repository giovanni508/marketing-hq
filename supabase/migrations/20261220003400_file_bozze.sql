-- =============================================================================
-- HQ Lab · Officina: file delle bozze leggibili dall'app (decisione 505)
--
-- Il contenuto dei file di una bozza (landing, email, piano) stava solo su Drive: per vederlo prima di approvare serve
-- in HQ. `draft_files` lo tiene in solo testo:
--   * lettura: i membri del workspace, come `drafts`;
--   * scrittura: solo chi opera sul cliente, solo per le bozze in attesa di una PROPRIA run in corso (la scrive il
--     Runner appena crea la bozza);
--   * nessuna modifica né cancellazione dopo (se ne va con la bozza).
--
-- In più: un job la cui run è stata fermata da un controllo di sicurezza di Claude non torna in coda (decisione 503):
-- lo stesso testo darebbe lo stesso rifiuto.
-- =============================================================================

create table public.draft_files (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  draft_id uuid not null references public.drafts (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 200),
  mime text not null check (mime in ('text/html', 'text/markdown', 'text/plain', 'text/csv', 'application/json')),
  content text not null check (char_length(content) <= 200000),
  position smallint not null check (position between 0 and 19),
  created_at timestamptz not null default now(),
  unique (draft_id, position)
);
create index draft_files_workspace_idx on public.draft_files (workspace_id, draft_id);
comment on table public.draft_files is 'File di testo delle bozze, per vederli prima di approvare. Non si modificano.';

alter table public.draft_files enable row level security;
revoke all on public.draft_files from anon, authenticated;
grant select, insert on public.draft_files to authenticated;
grant all on public.draft_files to service_role;

create policy "lettura: membri del workspace" on public.draft_files for select to authenticated
  using (workspace_id in (select private.my_workspace_ids()));

-- chi opera sul cliente della bozza, e solo sulle proprie run: lanciate da lui, o automatiche sul suo computer
create function private.can_attach_draft_file(p_workspace_id uuid, p_draft_id uuid) returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.drafts d
    join public.runs r on r.id = d.run_id and r.workspace_id = d.workspace_id
    where d.id = p_draft_id
      and d.workspace_id = p_workspace_id
      and d.status = 'pending'
      and r.status = 'running'
      and private.can_operate(d.workspace_id, d.client_id)
      and (
        r.launched_by = (select auth.uid())
        or (r.launched_by is null and exists (
          select 1 from public.devices v where v.id = r.device_id and v.user_id = (select auth.uid())))
      )
  );
$$;
revoke all on function private.can_attach_draft_file(uuid, uuid) from public, anon;
grant execute on function private.can_attach_draft_file(uuid, uuid) to authenticated, service_role;

create policy "inserimento: chi opera, sulle proprie run" on public.draft_files for insert to authenticated
  with check (private.can_attach_draft_file(workspace_id, draft_id));

-- -----------------------------------------------------------------------------
-- Rifiuto di Claude: il job fallisce subito invece di tornare in coda (il piano lo vede fallito e si ferma).
-- -----------------------------------------------------------------------------
create function private.job_no_retry_after_refusal() returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  new.status := 'failed';
  new.completed_at := now();
  return new;
end;
$$;
revoke all on function private.job_no_retry_after_refusal() from public, anon, authenticated;

create trigger job_no_retry_after_refusal before update of status on public.job_queue
  for each row when (
    old.status in ('claimed', 'running') and new.status = 'queued'
    and new.last_error like 'Un controllo di sicurezza automatico di Claude ha fermato la risposta%'
  )
  execute function private.job_no_retry_after_refusal();
