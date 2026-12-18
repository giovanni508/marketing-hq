-- =============================================================================
-- HQ Lab · Fase 1 · Realtime
-- Su Supabase la publication "supabase_realtime" esiste già; altrove (test) la creiamo.
-- Le sottoscrizioni postgres_changes rispettano le RLS.
-- =============================================================================
do $$
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    create publication supabase_realtime;
  end if;
end;
$$;

alter publication supabase_realtime add table
  public.runs,
  public.run_events,
  public.drafts,
  public.job_queue,
  public.presence,
  public.activity_feed,
  public.client_agents,
  public.client_automations,
  public.connector_status,
  public.devices,
  public.drive_files,
  public.memory_entries,
  public.lessons,
  public.social_plans,
  public.social_posts,
  public.cost_ledger;
