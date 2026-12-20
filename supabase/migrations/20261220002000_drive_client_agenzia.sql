-- =============================================================================
-- HQ Lab · Google Drive per agenzia: il client OAuth "App desktop" di ciascuna agenzia (decisioni 364-371)
--
-- Con lo scope `drive` un progetto Google "Esterno" in Test fa scadere il collegamento ogni 7 giorni e la pubblicazione
-- chiede una verifica a pagamento. La via gratuita è un progetto "Interno" nel Google Workspace di OGNI agenzia: quindi
-- ogni agenzia ha il suo client Desktop (ID client + client secret).
--
-- Per i client Desktop Google dichiara che il secret non è riservato, ma lo si tratta con cura:
--  * la tabella non ha nessuna policy e nessun privilegio per `authenticated`/`anon`: nessuna lettura diretta;
--  * lo scrive e lo toglie solo il Capo (`set_workspace_drive_client`, `clear_workspace_drive_client`), con il registro
--    "Il Capo ha configurato Google Drive" nel feed (senza i valori);
--  * i valori interi li dà solo `get_workspace_drive_client`, per il computer di chi opera (Capo, Manager, Operatore:
--    mai il Viewer), solo dell'agenzia di cui si è membri attivi;
--  * tutti i membri vedono solo "configurato sì/no" e l'ID client mascherato (`workspace_drive_client_status`); l'ID
--    intero lo vede anche il Capo (il secret mai da lì).
-- =============================================================================

create table public.workspace_drive_clients (
  workspace_id uuid primary key references public.workspaces (id) on delete cascade,
  client_id text not null check (
    length(client_id) <= 200 and client_id ~ '^[A-Za-z0-9_-]{8,150}\.apps\.googleusercontent\.com$'
  ),
  client_secret text not null check (
    length(client_secret) <= 120 and client_secret ~ '^GOCSPX-[A-Za-z0-9_-]{10,100}$'
  ),
  updated_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now()
);
comment on table public.workspace_drive_clients is
  'Client OAuth Google "App desktop" dell''agenzia (progetto Interno nel suo Workspace). Nessuna lettura diretta: solo le RPC.';

alter table public.workspace_drive_clients enable row level security;
revoke all on public.workspace_drive_clients from public, anon, authenticated;
grant all on public.workspace_drive_clients to service_role;

-- -----------------------------------------------------------------------------
-- Il Capo scrive
-- -----------------------------------------------------------------------------
create function public.set_workspace_drive_client(p_workspace_id uuid, p_client_id text, p_client_secret text)
returns table (configured boolean, client_id_masked text, updated_at timestamptz)
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_id text := btrim(coalesce(p_client_id, ''));
  v_secret text := btrim(coalesce(p_client_secret, ''));
  v_row public.workspace_drive_clients;
begin
  if v_uid is null or not private.has_role(p_workspace_id, 'capo') then
    raise exception 'permesso negato: Google Drive dell''agenzia lo configura solo il Capo' using errcode = '42501';
  end if;
  if not exists (select 1 from public.workspaces w where w.id = p_workspace_id and w.status = 'active') then
    raise exception 'agenzia non attiva' using errcode = '42501';
  end if;
  if length(v_id) > 200 or v_id !~ '^[A-Za-z0-9_-]{8,150}\.apps\.googleusercontent\.com$' then
    raise exception 'ID client non valido: deve finire con .apps.googleusercontent.com' using errcode = '22023';
  end if;
  if length(v_secret) > 120 or v_secret !~ '^GOCSPX-[A-Za-z0-9_-]{10,100}$' then
    raise exception 'client secret non valido: deve cominciare con GOCSPX-' using errcode = '22023';
  end if;

  insert into public.workspace_drive_clients as c (workspace_id, client_id, client_secret, updated_by, updated_at)
  values (p_workspace_id, v_id, v_secret, v_uid, now())
  on conflict (workspace_id) do update
    set client_id = excluded.client_id, client_secret = excluded.client_secret,
        updated_by = excluded.updated_by, updated_at = excluded.updated_at
  returning * into v_row;

  -- registro: mai l'ID né il secret
  insert into public.activity_feed (workspace_id, actor_type, actor_user_id, type, summary, subject_type, subject_id, payload)
  values (p_workspace_id, 'person', v_uid, 'drive.client_configured', 'Il Capo ha configurato Google Drive',
    'workspace', p_workspace_id::text, '{}'::jsonb);

  return query select true, private.mask_drive_client_id(v_row.client_id), v_row.updated_at;
end;
$$;

create function public.clear_workspace_drive_client(p_workspace_id uuid)
returns boolean
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_n integer;
begin
  if v_uid is null or not private.has_role(p_workspace_id, 'capo') then
    raise exception 'permesso negato: Google Drive dell''agenzia lo configura solo il Capo' using errcode = '42501';
  end if;
  if not exists (select 1 from public.workspaces w where w.id = p_workspace_id and w.status = 'active') then
    raise exception 'agenzia non attiva' using errcode = '42501';
  end if;
  delete from public.workspace_drive_clients where workspace_id = p_workspace_id;
  get diagnostics v_n = row_count;
  if v_n > 0 then
    insert into public.activity_feed (workspace_id, actor_type, actor_user_id, type, summary, subject_type, subject_id, payload)
    values (p_workspace_id, 'person', v_uid, 'drive.client_removed', 'Il Capo ha tolto la configurazione di Google Drive',
      'workspace', p_workspace_id::text, '{}'::jsonb);
  end if;
  return v_n > 0;
end;
$$;

-- ID mascherato: le prime cifre e il dominio, mai il resto.
create function private.mask_drive_client_id(p_client_id text) returns text
language sql immutable
set search_path = ''
as $$
  select left(p_client_id, 6) || '…apps.googleusercontent.com';
$$;

-- -----------------------------------------------------------------------------
-- Tutti i membri: solo "configurato sì/no" e l'ID mascherato (il Capo anche l'ID intero)
-- -----------------------------------------------------------------------------
create function public.workspace_drive_client_status(p_workspace_id uuid)
returns table (configured boolean, client_id_masked text, client_id text, updated_at timestamptz)
language plpgsql stable security definer
set search_path = ''
as $$
declare
  v_row public.workspace_drive_clients;
begin
  if private.role_in(p_workspace_id) is null then
    raise exception 'permesso negato' using errcode = '42501';
  end if;
  select * into v_row from public.workspace_drive_clients c where c.workspace_id = p_workspace_id;
  if not found then
    return query select false, null::text, null::text, null::timestamptz;
    return;
  end if;
  return query select true, private.mask_drive_client_id(v_row.client_id),
    case when private.has_role(p_workspace_id, 'capo') then v_row.client_id else null end,
    v_row.updated_at;
end;
$$;

-- -----------------------------------------------------------------------------
-- Il computer di chi opera: i valori interi (mai il Viewer)
-- -----------------------------------------------------------------------------
create function public.get_workspace_drive_client(p_workspace_id uuid)
returns table (client_id text, client_secret text)
language plpgsql stable security definer
set search_path = ''
as $$
begin
  if not private.has_role(p_workspace_id, 'capo', 'manager', 'operatore') then
    raise exception 'permesso negato' using errcode = '42501';
  end if;
  return query
    select c.client_id, c.client_secret from public.workspace_drive_clients c where c.workspace_id = p_workspace_id;
end;
$$;

revoke all on function private.mask_drive_client_id(text) from public, anon;
grant execute on function private.mask_drive_client_id(text) to authenticated, service_role;
revoke all on function public.set_workspace_drive_client(uuid, text, text) from public, anon;
revoke all on function public.clear_workspace_drive_client(uuid) from public, anon;
revoke all on function public.workspace_drive_client_status(uuid) from public, anon;
revoke all on function public.get_workspace_drive_client(uuid) from public, anon;
grant execute on function public.set_workspace_drive_client(uuid, text, text) to authenticated;
grant execute on function public.clear_workspace_drive_client(uuid) to authenticated;
grant execute on function public.workspace_drive_client_status(uuid) to authenticated;
grant execute on function public.get_workspace_drive_client(uuid) to authenticated;
