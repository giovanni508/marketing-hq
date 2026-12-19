-- =============================================================================
-- HQ Lab · Backend 2 · Job che nessun computer prende: scadenza leggibile in Caverna
--
-- Un job lanciato da un computer senza i connettori richiesti (o dal computer di chi lancia, spento) restava in
-- coda per sempre. expire_unclaimed_jobs lo chiude con stato "failed", un motivo leggibile ("needs_device") e un
-- evento nel feed attività, che la Caverna mostra. Si chiama dallo scheduler/worker a ogni giro.
-- =============================================================================

create function public.expire_unclaimed_jobs(p_workspace_id uuid, p_max_age_seconds integer default 900)
returns setof public.job_queue
language plpgsql security definer
set search_path = ''
as $$
declare
  j public.job_queue;
begin
  if p_max_age_seconds is null or p_max_age_seconds < 60 then
    raise exception 'scadenza minima 60 secondi' using errcode = '22023';
  end if;
  if auth.uid() is not null and private.role_in(p_workspace_id) is null then
    raise exception 'permesso negato: non sei membro del workspace' using errcode = '42501';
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
