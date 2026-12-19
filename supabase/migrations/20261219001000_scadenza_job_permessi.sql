-- =============================================================================
-- HQ Lab · Backend 2 · Revisione: permessi di expire_unclaimed_jobs
--
-- La versione di 20261219000900 accettava chiunque fosse membro del workspace (anche il ruolo "viewer") e chiudeva
-- come "needs_device" i job di tutti i clienti. Essendo security definer, aggirava le RLS di job_queue (che non danno
-- a nessuno l'aggiornamento diretto dei job). Ora:
-- * solo Capo, Manager e Operatore possono chiamarla (come chi può mettere job in coda);
-- * si chiudono solo i job dei clienti su cui chi chiama opera (private.can_operate), oppure del workspace.
-- Le chiamate di sistema (service_role, nessun utente) restano senza vincoli.
-- =============================================================================

create or replace function public.expire_unclaimed_jobs(p_workspace_id uuid, p_max_age_seconds integer default 900)
returns setof public.job_queue
language plpgsql security definer
set search_path = ''
as $$
declare
  j public.job_queue;
  v_uid uuid := auth.uid();
begin
  if p_max_age_seconds is null or p_max_age_seconds < 60 then
    raise exception 'scadenza minima 60 secondi' using errcode = '22023';
  end if;
  if v_uid is not null and private.role_in(p_workspace_id) is distinct from 'capo'
     and private.role_in(p_workspace_id) is distinct from 'manager'
     and private.role_in(p_workspace_id) is distinct from 'operatore' then
    raise exception 'permesso negato: solo chi opera nel workspace chiude i job senza computer' using errcode = '42501';
  end if;
  for j in
    update public.job_queue q
    set status = 'failed',
        last_error = 'needs_device: nessun computer con i connettori richiesti ('
          || coalesce(nullif(array_to_string(q.required_capabilities, ', '), ''), 'nessuno indicato')
          || ') ha preso il job entro ' || (p_max_age_seconds / 60) || ' minuti: accendi il computer giusto o collega i connettori e rilancia',
        completed_at = now()
    where q.workspace_id = p_workspace_id
      and q.status = 'queued'
      and q.attempts = 0
      and q.kind in ('agent_run', 'automation', 'publish')
      and q.run_at < now() - make_interval(secs => p_max_age_seconds)
      and (v_uid is null or private.can_operate(q.workspace_id, q.client_id))
    returning q.*
  loop
    insert into public.activity_feed (workspace_id, client_id, actor_type, type, summary, subject_type, subject_id, payload)
    values (
      j.workspace_id, j.client_id, 'system', 'job.needs_device',
      'Il lavoro ' || coalesce(j.agent_slug, j.kind::text) || ' non è partito: nessun computer con i connettori giusti lo ha preso. Accendi il computer di chi lo ha lanciato o collega i connettori, poi rilancia.',
      'job', j.id::text,
      jsonb_build_object('kind', j.kind, 'requiredCapabilities', to_jsonb(j.required_capabilities), 'targetDeviceId', j.target_device_id)
    );
    return next j;
  end loop;
end;
$$;

revoke all on function public.expire_unclaimed_jobs(uuid, integer) from public, anon;
grant execute on function public.expire_unclaimed_jobs(uuid, integer) to authenticated, service_role;
