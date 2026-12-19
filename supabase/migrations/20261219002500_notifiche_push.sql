-- =============================================================================
-- HQ Lab · Notifiche push (Web Push standard, VAPID; decisioni 180-183, guida in docs/guide/notifiche.md)
--
-- Due tabelle PER PERSONA (non per workspace: il telefono è di chi lo tiene in mano, in qualunque workspace sia):
-- * `push_subscriptions`: un dispositivo iscritto (endpoint + chiavi pubbliche del browser). Ognuno vede e cancella
--   solo le proprie; si crea solo con `register_push_subscription` (che sposta un endpoint già noto sulla persona che
--   lo registra: stesso browser, altra persona dopo un cambio di account). Il server fidato (ruolo di servizio) le
--   legge per spedire e cancella quelle scadute (404/410 dal servizio push).
-- * `push_preferences`: quali avvisi ricevere e il silenzio notturno. Una riga per persona, solo la propria.
--
-- Le chiavi VAPID NON sono qui: la privata sta solo nell'ambiente del server (o, in simulazione, in un file fuori da
-- git), la pubblica la serve il server al browser. Nel DB entrano solo dati che il browser ha già dato al servizio push.
-- Mancano `workspace_id` di proposito (vedi sopra): il test delle migrazioni elenca queste due tabelle come eccezioni.
-- =============================================================================

create table public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  -- solo i servizi push noti, https sulla porta 443, nessun IP: il server fa una POST verso questo indirizzo a ogni
  -- notifica, un indirizzo qualsiasi sarebbe un SSRF. Stessa regola di `PUSH_ENDPOINT_PATTERN` (packages/core/src/push/endpoint.ts).
  endpoint text not null unique
    check (
      char_length(endpoint) <= 2048
      and endpoint ~ '^https://(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|([a-z0-9-]+\.)+push\.apple\.com|([a-z0-9-]+\.)+notify\.windows\.com)(:443)?/[^\s\\]*$'
    ),
  p256dh text not null check (p256dh ~ '^[A-Za-z0-9_-]{8,255}={0,2}$'),
  auth text not null check (auth ~ '^[A-Za-z0-9_-]{8,255}={0,2}$'),
  label text check (label is null or char_length(label) <= 80),
  created_at timestamptz not null default now()
);
create index push_subscriptions_user_idx on public.push_subscriptions (user_id, created_at);
comment on table public.push_subscriptions is
  'Dispositivi iscritti alle notifiche push. L''endpoint è un indirizzo segreto: mai nei log. Solo register_push_subscription scrive.';

create table public.push_preferences (
  user_id uuid primary key references auth.users (id) on delete cascade,
  draft boolean not null default true,
  alert boolean not null default true,
  orders boolean not null default true,
  mention boolean not null default true,
  quiet_enabled boolean not null default false,
  quiet_from smallint not null default 22 check (quiet_from between 0 and 23),
  quiet_to smallint not null default 7 check (quiet_to between 0 and 23),
  updated_at timestamptz not null default now()
);
comment on table public.push_preferences is
  'Quali notifiche push ricevere (bozze da decidere, domande/problemi, ordini a Zeno, menzioni) e silenzio notturno (ora di Roma).';

-- -----------------------------------------------------------------------------
-- Privilegi e RLS
-- -----------------------------------------------------------------------------
revoke all on public.push_subscriptions, public.push_preferences from anon, authenticated;
grant select, delete on public.push_subscriptions to authenticated;
grant select, insert, update on public.push_preferences to authenticated;
grant all on public.push_subscriptions, public.push_preferences to service_role;

alter table public.push_subscriptions enable row level security;
alter table public.push_preferences enable row level security;

create policy "lettura: proprie" on public.push_subscriptions
  for select to authenticated using (user_id = (select auth.uid()));
create policy "eliminazione: proprie" on public.push_subscriptions
  for delete to authenticated using (user_id = (select auth.uid()));

create policy "lettura: proprie" on public.push_preferences
  for select to authenticated using (user_id = (select auth.uid()));
create policy "inserimento: proprie" on public.push_preferences
  for insert to authenticated with check (user_id = (select auth.uid()));
create policy "modifica: proprie" on public.push_preferences
  for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

create function private.push_preferences_stamp() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;
create trigger push_preferences_stamp before update on public.push_preferences
  for each row execute function private.push_preferences_stamp();

-- -----------------------------------------------------------------------------
-- Iscrizione di un dispositivo (della persona che chiama). ATTENZIONE: un endpoint già registrato da un'altra persona
-- SPOSTA l'iscrizione su chi lo registra adesso (stesso browser, account cambiato: la precedente smette di ricevere); al massimo 10 dispositivi per persona (i più vecchi escono).
-- -----------------------------------------------------------------------------
create function public.register_push_subscription(
  p_endpoint text, p_p256dh text, p_auth text, p_label text default null
) returns public.push_subscriptions
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_row public.push_subscriptions;
begin
  if v_uid is null then
    raise exception 'serve una persona con sessione' using errcode = '42501';
  end if;
  insert into public.push_subscriptions (user_id, endpoint, p256dh, auth, label)
  values (v_uid, p_endpoint, p_p256dh, p_auth, nullif(trim(p_label), ''))
  on conflict (endpoint) do update
    set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, label = excluded.label,
        created_at = now()
  returning * into v_row;
  delete from public.push_subscriptions s
  where s.user_id = v_uid and s.id not in (
    select k.id from public.push_subscriptions k where k.user_id = v_uid order by k.created_at desc, k.id limit 10
  );
  return v_row;
end;
$$;
revoke all on function public.register_push_subscription(text, text, text, text) from public, anon;
grant execute on function public.register_push_subscription(text, text, text, text) to authenticated;
