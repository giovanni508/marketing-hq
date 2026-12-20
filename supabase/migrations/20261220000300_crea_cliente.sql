-- =============================================================================
-- HQ Lab · Produzione · Creare un cliente dall'app (docs/PRODUZIONE.md §3, decisioni 221-222)
--
-- Fino a qui i clienti venivano solo dal seed. `create_client` crea in una sola transazione:
--   * la scheda (stato `onboarding`, slug ricavato dal nome se non indicato, unico nel workspace);
--   * i toggle degli agenti (li crea già il trigger `client_default_agents`: accesi Charles Xavier, Victor Stone,
--     Alfred; Zeno e gli altri spenti);
--   * il settore principale scelto da chi crea (confermato, fonte `person`), se indicato;
--   * gli account agganciati (Location GHL, ad account / pagina / Instagram Meta, cartella Dropbox), solo i tipi
--     ammessi (stesso elenco di `CLIENT_ACCOUNT_KINDS` nei contratti 1.8);
--   * la cartella Drive radice (solo il link: le sottocartelle le crea un computer con Drive, job `drive_sync`);
--   * le assegnazioni: il Manager che crea è assegnato da sé (altrimenti non potrebbe gestire il cliente che ha
--     appena creato: `can_manage` richiede l'assegnazione); il Capo può assegnare membri del workspace;
--   * una voce nel feed attività.
-- Il canale di chat del cliente (`cliente:<id>`) non si crea: esiste da sé (decisione 99).
-- Permessi: solo Capo o Manager (come la policy di INSERT su `clients`); il Manager non assegna altre persone
-- (le assegnazioni sono del Capo, come la policy su `client_assignments`). Funziona come la persona (auth.uid()):
-- il ruolo di servizio e chi non ha sessione sono rifiutati.
-- =============================================================================

-- Slug da un nome: minuscolo, accenti tolti, tutto il resto diventa '-', al massimo 60 caratteri.
create function private.slugify(p_text text) returns text
language sql immutable
set search_path = ''
as $$
  select coalesce(
    nullif(
      left(
        btrim(
          regexp_replace(
            translate(
              lower(coalesce(p_text, '')),
              'àáâãäåèéêëìíîïòóôõöùúûüýÿçñ',
              'aaaaaaeeeeiiiiooooouuuuyycn'
            ),
            '[^a-z0-9]+', '-', 'g'
          ),
          '-'
        ),
        60
      ),
      ''
    ),
    'cliente'
  );
$$;

-- Id di una cartella Drive da un link (stesse forme di `parseDriveFolderUrl` del core); null se non si legge.
create function private.drive_folder_id_from_url(p_url text) returns text
language sql immutable
set search_path = ''
as $$
  select coalesce(
    substring(p_url from '/folders/([A-Za-z0-9_-]{10,})'),
    substring(p_url from '[?&]id=([A-Za-z0-9_-]{10,})')
  );
$$;

-- Account ammessi alla creazione. L'id esterno si controlla per tipo: ids di GHL/Meta alfanumerici; per la cartella
-- Dropbox il percorso minuscolo (`path_lower` di Dropbox), assoluto, senza `..`, senza caratteri di controllo.
create function private.client_account_valid(p_service text, p_kind text, p_external_id text) returns boolean
language sql immutable
set search_path = ''
as $$
  select case
    when (p_service, p_kind) in (('ghl', 'location'), ('meta-ads', 'ad_account'), ('meta-ads', 'page'), ('meta-ads', 'instagram'))
      then p_external_id ~ '^[A-Za-z0-9_-]{1,100}$'
    when (p_service, p_kind) = ('web', 'domain')
      then p_external_id ~ '^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$' and length(p_external_id) <= 253
    when (p_service, p_kind) = ('dropbox', 'folder')
      then p_external_id ~ '^/[^[:cntrl:]]+$'
        and length(p_external_id) <= 500
        and p_external_id = lower(p_external_id)
        and p_external_id !~ '(^|/)\.\.?(/|$)'
        and p_external_id !~ '//'
        and p_external_id !~ '/$'
    else false
  end;
$$;

create function public.create_client(
  p_workspace_id uuid,
  p_name text,
  p_slug text default null,
  p_sector_id uuid default null,
  p_description text default null,
  p_website text default null,
  p_accounts jsonb default '[]'::jsonb,
  p_drive_folder_url text default null,
  p_assignee_ids uuid[] default null
) returns public.clients
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_role public.member_role;
  v_name text := btrim(coalesce(p_name, ''));
  v_slug text;
  v_base text;
  v_i integer := 1;
  v_client public.clients;
  v_acc jsonb;
  v_drive_id text;
  v_assignees uuid[];
  v_actor text;
begin
  if v_uid is null then
    raise exception 'accedi per creare un cliente' using errcode = '42501';
  end if;
  v_role := private.role_in(p_workspace_id);
  if v_role is null or v_role not in ('capo', 'manager') then
    raise exception 'permesso negato: solo il Capo o un Manager crea i clienti' using errcode = '42501';
  end if;

  -- nome e testi
  if length(v_name) < 1 or length(v_name) > 120 or v_name ~ '[[:cntrl:]]' then
    raise exception 'nome del cliente non valido (da 1 a 120 caratteri)' using errcode = '22023';
  end if;
  if p_description is not null and length(p_description) > 4000 then
    raise exception 'note troppo lunghe (massimo 4000 caratteri)' using errcode = '22023';
  end if;
  if p_website is not null and (length(p_website) > 500 or p_website !~ '^https?://[^[:space:]<>"]+$') then
    raise exception 'sito non valido: deve iniziare con https://' using errcode = '22023';
  end if;

  -- slug: indicato = deve essere libero; non indicato = dal nome, con -2, -3… se già usato
  if p_slug is not null then
    if p_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$' or length(p_slug) > 60 then
      raise exception 'indirizzo del cliente non valido: solo lettere minuscole, numeri e trattini' using errcode = '22023';
    end if;
    if exists (select 1 from public.clients c where c.workspace_id = p_workspace_id and c.slug = p_slug) then
      raise exception 'esiste già un cliente con l''indirizzo %', p_slug using errcode = '23505';
    end if;
    v_slug := p_slug;
  else
    v_base := private.slugify(v_name);
    v_slug := v_base;
    while exists (select 1 from public.clients c where c.workspace_id = p_workspace_id and c.slug = v_slug) loop
      v_i := v_i + 1;
      if v_i > 200 then
        raise exception 'troppi clienti con lo stesso nome: indica un indirizzo' using errcode = '23505';
      end if;
      v_slug := left(v_base, 60 - length(v_i::text) - 1) || '-' || v_i::text;
    end loop;
  end if;

  -- settore: deve essere del workspace
  if p_sector_id is not null
     and not exists (select 1 from public.sectors s where s.workspace_id = p_workspace_id and s.id = p_sector_id) then
    raise exception 'settore non trovato in questo workspace' using errcode = '22023';
  end if;

  -- account: un array di al massimo 10 oggetti di tipo ammesso
  if p_accounts is null then
    p_accounts := '[]'::jsonb;
  end if;
  if jsonb_typeof(p_accounts) <> 'array' or jsonb_array_length(p_accounts) > 10 then
    raise exception 'account non validi (al massimo 10)' using errcode = '22023';
  end if;
  for v_acc in select * from jsonb_array_elements(p_accounts) loop
    if jsonb_typeof(v_acc) <> 'object'
       or not private.client_account_valid(v_acc ->> 'service', v_acc ->> 'kind', v_acc ->> 'externalId')
       or (v_acc ? 'label' and v_acc ->> 'label' is not null and length(v_acc ->> 'label') > 120) then
      raise exception 'account non ammesso o id non valido: %/%', coalesce(v_acc ->> 'service', '?'), coalesce(v_acc ->> 'kind', '?')
        using errcode = '22023';
    end if;
  end loop;

  -- cartella Drive: solo il link (nessuna chiamata a Google da qui)
  if p_drive_folder_url is not null then
    v_drive_id := private.drive_folder_id_from_url(p_drive_folder_url);
    if v_drive_id is null or length(p_drive_folder_url) > 500 or p_drive_folder_url !~ '^https://' then
      raise exception 'link della cartella Drive non valido: deve contenere "/folders/" e l''id' using errcode = '22023';
    end if;
  end if;

  -- assegnazioni
  if v_role = 'manager' then
    if p_assignee_ids is not null and exists (select 1 from unnest(p_assignee_ids) a where a <> v_uid) then
      raise exception 'permesso negato: solo il Capo assegna i clienti ad altre persone' using errcode = '42501';
    end if;
    v_assignees := array[v_uid];
  else
    v_assignees := coalesce(p_assignee_ids, '{}'::uuid[]);
    if exists (
      select 1 from unnest(v_assignees) a
      where not exists (select 1 from public.members m where m.workspace_id = p_workspace_id and m.user_id = a)
    ) then
      raise exception 'si assegnano solo membri del workspace' using errcode = '22023';
    end if;
  end if;

  insert into public.clients (workspace_id, slug, name, status, website, description)
  values (p_workspace_id, v_slug, v_name, 'onboarding', p_website, nullif(btrim(coalesce(p_description, '')), ''))
  returning * into v_client;

  if p_sector_id is not null then
    insert into public.client_sectors (workspace_id, client_id, sector_id, confidence, source, confirmed, is_primary)
    values (p_workspace_id, v_client.id, p_sector_id, 1, 'person', true, true);
  end if;

  insert into public.client_accounts (workspace_id, client_id, service, kind, external_id, label)
  select p_workspace_id, v_client.id, e ->> 'service', e ->> 'kind', e ->> 'externalId', nullif(e ->> 'label', '')
  from jsonb_array_elements(p_accounts) e
  on conflict do nothing;

  if v_drive_id is not null then
    insert into public.drive_folders (workspace_id, client_id, drive_folder_id, logical_path, url, is_root)
    values (p_workspace_id, v_client.id, v_drive_id, '', p_drive_folder_url, true);
  end if;

  insert into public.client_assignments (workspace_id, client_id, user_id)
  select distinct p_workspace_id, v_client.id, a from unnest(v_assignees) a
  on conflict do nothing;

  select m.display_name into v_actor from public.members m
  where m.workspace_id = p_workspace_id and m.user_id = v_uid;
  insert into public.activity_feed (workspace_id, client_id, actor_type, actor_user_id, type, summary, subject_type, subject_id, payload)
  values (
    p_workspace_id, v_client.id, 'person', v_uid, 'client.created',
    format('%s ha creato il cliente %s', coalesce(v_actor, 'Qualcuno'), v_client.name),
    'client', v_client.id::text,
    jsonb_build_object('slug', v_client.slug, 'sectorId', p_sector_id, 'accounts', jsonb_array_length(p_accounts),
      'driveFolder', v_drive_id is not null)
  );

  return v_client;
end;
$$;

revoke all on function public.create_client(uuid, text, text, uuid, text, text, jsonb, text, uuid[]) from public, anon;
grant execute on function public.create_client(uuid, text, text, uuid, text, text, jsonb, text, uuid[]) to authenticated;
revoke all on function private.slugify(text) from public, anon;
revoke all on function private.drive_folder_id_from_url(text) from public, anon;
revoke all on function private.client_account_valid(text, text, text) from public, anon;
grant execute on function private.slugify(text) to authenticated, service_role;
grant execute on function private.drive_folder_id_from_url(text) to authenticated, service_role;
grant execute on function private.client_account_valid(text, text, text) to authenticated, service_role;
