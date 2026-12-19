-- Revisione di feat/telegram-vero, punto 13: `private.telegram_contacts` (un'riga per ogni account Telegram che ha mai
-- scritto al bot: suggerimenti e tentativi di codice falliti) non si puliva mai. La pulizia entra in `telegram_sweep`
-- senza toccare le migrazioni vecchie: la funzione di prima diventa `private.telegram_sweep_base` e la nuova, con lo
-- stesso nome, la chiama e poi toglie le righe che non dicono più nulla (suggerimento di oltre 24 ore fa e nessuna
-- finestra di tentativi falliti aperta: una riga così equivale a nessuna riga).

alter function public.telegram_sweep() set schema private;
alter function private.telegram_sweep() rename to telegram_sweep_base;
revoke all on function private.telegram_sweep_base() from public, anon, authenticated;

create function public.telegram_sweep() returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_base jsonb;
  v_n integer;
begin
  v_base := private.telegram_sweep_base();
  delete from private.telegram_contacts c
  where (c.last_hint_at is null or c.last_hint_at < now() - interval '24 hours')
    and (c.failed_since is null or c.failed_since < now() - interval '1 hour');
  get diagnostics v_n = row_count;
  return jsonb_set(v_base, '{deleted}', to_jsonb(coalesce((v_base->>'deleted')::integer, 0) + v_n));
end;
$$;

revoke all on function public.telegram_sweep() from public, anon, authenticated;
grant execute on function public.telegram_sweep() to service_role;
