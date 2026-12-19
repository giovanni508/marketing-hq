-- =============================================================================
-- HQ Lab · Integrazione · Contratti promossi nel DataStore
-- set_client_sectors: sostituisce i settori di un cliente in un colpo solo (classificazione).
-- =============================================================================

create function public.set_client_sectors(p_client_id uuid, p_sectors jsonb)
returns setof public.client_sectors
language plpgsql security invoker
set search_path = ''
as $$
declare
  v_ws uuid;
begin
  select workspace_id into v_ws from public.clients where id = p_client_id;
  if v_ws is null then
    raise exception 'cliente % non trovato', p_client_id using errcode = 'P0002';
  end if;
  if auth.uid() is not null and not private.can_manage(v_ws, p_client_id) then
    raise exception 'permesso negato: i settori del cliente li cambiano il Capo o il Manager assegnato'
      using errcode = '42501';
  end if;
  if jsonb_typeof(coalesce(p_sectors, '[]'::jsonb)) <> 'array' then
    raise exception 'settori: atteso un elenco' using errcode = '22023';
  end if;
  delete from public.client_sectors where client_id = p_client_id;
  return query
  insert into public.client_sectors (workspace_id, client_id, sector_id, confidence, source, confirmed, is_primary)
  select v_ws, p_client_id, (s ->> 'sectorId')::uuid, (s ->> 'confidence')::numeric,
         (s ->> 'source')::public.classification_source, coalesce((s ->> 'confirmed')::boolean, false),
         coalesce((s ->> 'isPrimary')::boolean, false)
  from jsonb_array_elements(coalesce(p_sectors, '[]'::jsonb)) s
  returning *;
end;
$$;

revoke all on function public.set_client_sectors(uuid, jsonb) from public, anon;
grant execute on function public.set_client_sectors(uuid, jsonb) to authenticated, service_role;
