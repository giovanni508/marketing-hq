-- =============================================================================
-- HQ Lab · Storico: `report_client_import` non azzera più `chunks_total`
--
-- La versione della 20261220000600 faceva `chunks_total = coalesce(greatest(p_chunks_total, 0), chunks_total)`: in
-- Postgres `greatest(null, 0)` vale 0, quindi ogni aggiornamento senza `p_chunks_total` (fase, chiusura) cancellava il
-- totale dei pezzi. Ora il totale cambia solo se il valore è passato. Il resto della funzione è identico.
-- =============================================================================
create or replace function public.report_client_import(
  p_import_id uuid, p_status text, p_phase text default null, p_chunks_total integer default null, p_error text default null
) returns public.client_imports
language plpgsql security definer
set search_path = ''
as $$
declare
  v_imp public.client_imports;
begin
  select * into v_imp from public.client_imports where id = p_import_id for update;
  if not found or v_imp.created_by is distinct from auth.uid() then
    raise exception 'permesso negato: aggiorna l''import solo il computer di chi l''ha chiesto' using errcode = '42501';
  end if;
  if not (
    (v_imp.status = 'queued' and p_status in ('running', 'failed', 'cancelled'))
    or (v_imp.status = 'running' and p_status in ('running', 'done', 'failed', 'cancelled'))
  ) then
    raise exception 'passaggio non ammesso (% → %)', v_imp.status, p_status using errcode = '22023';
  end if;
  -- annullato da una persona: il computer può solo chiudere come annullato (o fallito)
  if v_imp.cancel_requested_at is not null and p_status in ('running', 'done') then
    raise exception 'import annullato: chiudi come cancelled' using errcode = '55000';
  end if;
  update public.client_imports
  set status = p_status,
      phase = case when p_status = 'running' then coalesce(p_phase, phase) else null end,
      chunks_total = case when p_chunks_total is null then chunks_total else greatest(p_chunks_total, 0) end,
      error = case when p_status = 'failed' then left(coalesce(p_error, 'errore non specificato'), 500) else error end,
      started_at = coalesce(started_at, case when p_status = 'running' then now() end),
      finished_at = case when p_status in ('done', 'failed', 'cancelled') then now() else finished_at end,
      updated_at = now()
  where id = p_import_id returning * into v_imp;
  return v_imp;
end;
$$;

revoke all on function public.report_client_import(uuid, text, text, integer, text) from public, anon;
grant execute on function public.report_client_import(uuid, text, text, integer, text) to authenticated;
