-- =============================================================================
-- HQ Lab · Chiusura Fase 1 · Canale Realtime privato `hq:<workspace>` (decisione 137, aperto della 110)
--
-- Il ponte degli eventi tra i computer (broadcast su `hq:<workspace>`) era un canale pubblico: chiunque conoscesse
-- l'id del workspace poteva ascoltare e trasmettere. Ora il canale è privato (Realtime Authorization di Supabase:
-- policy su `realtime.messages`, `realtime.topic()`):
-- * ricevono solo i membri del workspace (Viewer compresi: leggono tutto il workspace, come nel DB);
-- * trasmettono solo Capo, Manager e Operatore (chi può operare); il Viewer no;
-- * solo broadcast (la presenza non passa da qui).
-- Resta il principio della decisione 110: gli eventi del ponte non sono fonti di verità (il narratore e lo
-- scheduler rileggono il DB) e la chat si legge dal DB (`list_chat_messages`, `postgres_changes` con le RLS).
-- Su Supabase `realtime.messages` esiste già con le RLS attive; nei test lo crea l'auth-shim di PGlite.
-- =============================================================================

-- 'hq:<uuid>' → uuid del workspace; ogni altro canale → null (nessuna policy lo ammette).
create function private.hq_topic_workspace(p_topic text) returns uuid
language plpgsql immutable
set search_path = ''
as $$
begin
  if p_topic ~ '^hq:[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' then
    return substring(p_topic from 4)::uuid;
  end if;
  return null;
end;
$$;
grant execute on function private.hq_topic_workspace(text) to authenticated;

create policy "hq: ricevono i membri del workspace" on realtime.messages
  for select to authenticated
  using (
    realtime.messages.extension = 'broadcast'
    and (select private.hq_topic_workspace(realtime.topic())) in (select private.my_workspace_ids())
  );

create policy "hq: trasmette chi opera nel workspace" on realtime.messages
  for insert to authenticated
  with check (
    realtime.messages.extension = 'broadcast'
    and private.has_role((select private.hq_topic_workspace(realtime.topic())), 'capo', 'manager', 'operatore')
  );
