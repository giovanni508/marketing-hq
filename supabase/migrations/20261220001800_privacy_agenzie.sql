-- =============================================================================
-- HQ Lab · Riservatezza dentro e tra le agenzie (revisione di produzione, decisioni 319-321)
--
--  1. Inventario dei computer: la riga completa (tutte le skill, i plugin, i server MCP con il loro stato) la leggono solo
--     il proprietario del computer e il Capo. Gli altri membri passano da `device_inventory_overview`, che dà solo le
--     skill e i connettori che i manifest degli agenti dichiarano (i nomi li passa il server) e, del resto, il NUMERO.
--  2. Stato e sospensione dell'agenzia (`workspaces.status`, `suspended_*`): un Capo non li cambia con un UPDATE (lo
--     facevano passare le RLS "modifica: capo"); solo le RPC del super admin, che scrivono anche il registro.
--  3. Lezioni con `client_id`: come la memoria del cliente, le leggono il Capo e le persone assegnate.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Inventario
-- -----------------------------------------------------------------------------
drop policy "lettura: membri del workspace" on public.device_inventory;
create policy "lettura: proprietario o capo" on public.device_inventory for select to authenticated
  using (
    workspace_id in (select private.my_workspace_ids())
    and (user_id = (select auth.uid()) or private.has_role(workspace_id, 'capo'))
  );

create function public.device_inventory_overview(p_workspace_id uuid, p_names text[])
returns table (
  device_id uuid, user_id uuid, skills jsonb, skills_other integer, mcp_servers jsonb, mcp_other integer,
  plugins_other integer, reported_at timestamptz
)
language plpgsql stable security definer
set search_path = ''
as $$
declare
  v_names text[] := coalesce(p_names, '{}');
begin
  if private.role_in(p_workspace_id) is null then
    raise exception 'permesso negato' using errcode = '42501';
  end if;
  if coalesce(array_length(v_names, 1), 0) > 500 then
    raise exception 'troppi nomi' using errcode = '22023';
  end if;
  return query
  select d.device_id, d.user_id,
    coalesce((select jsonb_agg(jsonb_build_object(
        'name', s ->> 'name', 'description', s -> 'description', 'origin', s ->> 'origin', 'enabled', s -> 'enabled',
        'inRuns', s -> 'inRuns')) from jsonb_array_elements(d.skills) s where (s ->> 'name') = any (v_names)), '[]'::jsonb),
    (select count(*)::int from jsonb_array_elements(d.skills) s where not ((s ->> 'name') = any (v_names))),
    coalesce((select jsonb_agg(jsonb_build_object(
        'name', m ->> 'name', 'connectorId', m -> 'connectorId', 'status', m ->> 'status'))
      from jsonb_array_elements(d.mcp_servers) m
      where coalesce((m ->> 'name') = any (v_names) or (m ->> 'connectorId') = any (v_names), false)), '[]'::jsonb),
    (select count(*)::int from jsonb_array_elements(d.mcp_servers) m
      where not coalesce((m ->> 'name') = any (v_names) or (m ->> 'connectorId') = any (v_names), false)),
    jsonb_array_length(d.plugins),
    d.reported_at
  from public.device_inventory d
  where d.workspace_id = p_workspace_id;
end;
$$;
revoke all on function public.device_inventory_overview(uuid, text[]) from public, anon;
grant execute on function public.device_inventory_overview(uuid, text[]) to authenticated;

-- -----------------------------------------------------------------------------
-- 2. Stato dell'agenzia solo dalle RPC del super admin
--    Funzione "invoker": dentro una RPC `security definer` `current_user` è il proprietario, in un UPDATE diretto della
--    persona è `authenticated`.
-- -----------------------------------------------------------------------------
create function private.workspace_status_guard() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (new.status, new.suspended_at, new.suspended_reason) is distinct from (old.status, old.suspended_at, old.suspended_reason)
     and current_user in ('authenticated', 'anon') then
    raise exception 'permesso negato: lo stato dell''agenzia lo cambia solo il gestore della piattaforma' using errcode = '42501';
  end if;
  return new;
end;
$$;
create trigger workspace_status_guard before update on public.workspaces
  for each row execute function private.workspace_status_guard();
revoke all on function private.workspace_status_guard() from public, anon;
grant execute on function private.workspace_status_guard() to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 3. Lezioni
-- -----------------------------------------------------------------------------
drop policy "lettura: membri del workspace" on public.lessons;
create policy "lettura: membri; lezioni del cliente a Capo e assegnati" on public.lessons
  for select to authenticated
  using (
    workspace_id in (select private.my_workspace_ids())
    and (client_id is null or private.has_role(workspace_id, 'capo') or private.is_assigned(client_id))
  );
