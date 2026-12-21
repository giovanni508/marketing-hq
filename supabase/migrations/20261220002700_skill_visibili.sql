-- =============================================================================
-- HQ Lab · Le skill di ogni computer sono elencate a tutto il team (decisione 430, richiesta di Giovanni)
--
-- Prima (decisione 319) un membro che non è il proprietario del computer né il Capo vedeva solo le skill dichiarate
-- dai manifest degli agenti e, del resto, il numero («Altri elementi non mostrati: 323 altre skill»). Giovanni vuole
-- l'elenco intero: ora `device_inventory_overview` dà a ogni membro TUTTE le skill (nome, descrizione breve già
-- ripulita dal computer, origine, plugin, versione, stato, «vista nelle run»), mai i contenuti.
-- Restano come prima: la riga completa di `device_inventory` (proprietario e Capo), i server MCP non dichiarati dai
-- manifest (solo il numero), i plugin (solo il numero), la versione di Claude Code. `skills_other` resta nella firma
-- (le app già pubblicate la leggono) e vale sempre 0.
-- =============================================================================

create or replace function public.device_inventory_overview(p_workspace_id uuid, p_names text[])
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
        'name', s ->> 'name', 'description', s -> 'description', 'origin', s ->> 'origin',
        'plugin', s -> 'plugin', 'version', s -> 'version', 'enabled', s -> 'enabled', 'inRuns', s -> 'inRuns'))
      from jsonb_array_elements(d.skills) s), '[]'::jsonb),
    0,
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
