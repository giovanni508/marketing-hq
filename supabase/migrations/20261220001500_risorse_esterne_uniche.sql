-- =============================================================================
-- HQ Lab · Una risorsa esterna si aggancia a UN solo cliente (revisione di produzione, decisione 312)
--
-- Due agenzie non si parlano mai: se il Capo di un'agenzia potesse agganciare a un suo cliente la cartella Drive, la
-- cartella Dropbox, la Location GHL o l'account Meta di un cliente di un'altra agenzia, i computer (che leggono con le
-- credenziali della persona) porterebbero quei dati dentro l'agenzia sbagliata. Quindi:
--   * `client_accounts`: (servizio, tipo, id esterno in minuscolo) unico in tutto il database (indice: vale anche con
--     due richieste insieme);
--   * `drive_folders`: l'id della cartella Drive è unico in tutto il database;
--   * Dropbox: una cartella non può stare dentro (né contenere) la cartella di un cliente di un'altra agenzia;
--   * un trigger dà un errore leggibile che NON dice quale agenzia o quale cliente ha la risorsa.
-- L'indice resta la barriera; il trigger serve al messaggio (e al controllo dei percorsi annidati).
-- =============================================================================

do $$
begin
  if exists (
    select 1 from public.client_accounts group by service, kind, lower(external_id) having count(*) > 1
  ) or exists (
    select 1 from public.drive_folders group by drive_folder_id having count(*) > 1
  ) then
    raise exception 'ci sono risorse esterne già agganciate a più clienti: correggile a mano prima di applicare questa migrazione';
  end if;
end;
$$;

create unique index client_accounts_resource_uniq on public.client_accounts (service, kind, lower(external_id));
create unique index drive_folders_resource_uniq on public.drive_folders (drive_folder_id);

create function private.resource_taken_message(p_service text, p_kind text) returns text
language sql immutable
set search_path = ''
as $$
  select case
    when p_service = 'drive' or (p_service = 'dropbox' and p_kind = 'folder') then 'Questa cartella'
    when p_service = 'ghl' then 'Questa Location'
    when p_service = 'meta-ads' then 'Questo account Meta'
    when p_service = 'web' then 'Questo dominio'
    else 'Questo account'
  end || ' è già collegata a un''altra agenzia o a un altro cliente';
$$;

create function private.client_account_resource_guard() returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  -- i percorsi Dropbox si salvano minuscoli (come li restituisce Dropbox in `path_lower`)
  if new.service = 'dropbox' and new.kind = 'folder' then
    new.external_id := lower(btrim(new.external_id));
  end if;
  if exists (
    select 1 from public.client_accounts a
    where a.service = new.service and a.kind = new.kind and lower(a.external_id) = lower(new.external_id)
      and a.client_id <> new.client_id
  ) then
    raise exception '%', private.resource_taken_message(new.service, new.kind) using errcode = '23505';
  end if;
  -- Dropbox: nemmeno dentro o sopra la cartella di un cliente di un'altra agenzia
  if new.service = 'dropbox' and new.kind = 'folder' and exists (
    select 1 from public.client_accounts a
    where a.service = 'dropbox' and a.kind = 'folder' and a.workspace_id <> new.workspace_id
      and (
        lower(a.external_id) like lower(new.external_id) || '/%'
        or lower(new.external_id) like lower(a.external_id) || '/%'
      )
  ) then
    raise exception '%', private.resource_taken_message('dropbox', 'folder') using errcode = '23505';
  end if;
  return new;
end;
$$;
create trigger client_accounts_resource_guard before insert or update of service, kind, external_id on public.client_accounts
  for each row execute function private.client_account_resource_guard();

create function private.drive_folder_resource_guard() returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if exists (
    select 1 from public.drive_folders d
    where d.drive_folder_id = new.drive_folder_id and d.client_id <> new.client_id
  ) then
    raise exception '%', private.resource_taken_message('drive', 'folder') using errcode = '23505';
  end if;
  return new;
end;
$$;
create trigger drive_folder_resource_guard before insert or update of drive_folder_id, client_id on public.drive_folders
  for each row execute function private.drive_folder_resource_guard();

revoke all on function private.resource_taken_message(text, text) from public, anon;
revoke all on function private.client_account_resource_guard() from public, anon;
revoke all on function private.drive_folder_resource_guard() from public, anon;
grant execute on function private.resource_taken_message(text, text) to authenticated, service_role;
