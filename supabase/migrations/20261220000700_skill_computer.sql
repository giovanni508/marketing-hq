-- =============================================================================
-- HQ Lab · Sezione "Skill": cosa c'è su ogni computer della squadra (docs/IMPORT-E-CONNETTORI.md §4, decisioni 252-254)
--
-- Ogni runner, insieme al battito del computer, riporta l'inventario di Claude Code di quel computer: versione, skill
-- (nome, descrizione breve, origine, attiva, vista nelle run), plugin (id, versione, attivo), server MCP (nome e
-- stato). Mai contenuti delle skill, segreti, token, percorsi completi o email: il runner li toglie prima, e il DB
-- rifiuta per forma ciò che sembra un percorso o un indirizzo email (difesa in più, non l'unica).
-- Lo leggono tutti i membri del workspace; lo scrive solo il proprietario del computer, per il suo computer.
-- =============================================================================

create table public.device_inventory (
  device_id uuid primary key references public.devices (id) on delete cascade,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  claude_version text check (claude_version is null or claude_version ~ '^[0-9]+\.[0-9]+\.[0-9]+([-+][A-Za-z0-9.]+)?$'),
  skills jsonb not null default '[]'::jsonb check (jsonb_typeof(skills) = 'array' and jsonb_array_length(skills) <= 1000),
  plugins jsonb not null default '[]'::jsonb check (jsonb_typeof(plugins) = 'array' and jsonb_array_length(plugins) <= 300),
  mcp_servers jsonb not null default '[]'::jsonb check (jsonb_typeof(mcp_servers) = 'array' and jsonb_array_length(mcp_servers) <= 200),
  reported_at timestamptz not null default now(),
  -- dimensione totale contenuta e niente che somigli a percorsi o email (C:\…, /Users/…, /home/…, ~/…, nome@dominio)
  check (octet_length(skills::text) + octet_length(plugins::text) + octet_length(mcp_servers::text) <= 262144),
  check ((skills::text || plugins::text || mcp_servers::text) !~* '([a-z]:\\|/users/|/home/|~/|\\users\\|[^[:space:]"@]+@[a-z0-9-]+\.[a-z]{2,})')
);
create index device_inventory_ws_idx on public.device_inventory (workspace_id);
comment on table public.device_inventory is
  'Skill, plugin e server MCP di Claude Code per computer (solo nomi, descrizioni brevi, versioni e stati).';

alter table public.device_inventory enable row level security;
create policy "lettura: membri del workspace" on public.device_inventory for select to authenticated
  using (workspace_id in (select private.my_workspace_ids()));
create policy "inserimento: proprio computer" on public.device_inventory for insert to authenticated
  with check (user_id = (select auth.uid()));
create policy "modifica: proprio computer" on public.device_inventory for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "eliminazione: proprio o capo" on public.device_inventory for delete to authenticated
  using (user_id = (select auth.uid()) or private.has_role(workspace_id, 'capo'));

-- Persona e workspace vengono dal computer, non da chi scrive; il computer deve essere di chi scrive.
create function private.device_inventory_stamp() returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  d public.devices;
begin
  select * into d from public.devices where id = new.device_id;
  if not found then
    raise exception 'computer non trovato' using errcode = 'P0002';
  end if;
  if auth.uid() is not null and d.user_id is distinct from auth.uid() then
    raise exception 'permesso negato: ognuno riporta solo il proprio computer' using errcode = '42501';
  end if;
  new.workspace_id := d.workspace_id;
  new.user_id := d.user_id;
  new.reported_at := now();
  return new;
end;
$$;
create trigger device_inventory_stamp before insert or update on public.device_inventory
  for each row execute function private.device_inventory_stamp();

revoke all on public.device_inventory from anon;
grant select, insert, update, delete on public.device_inventory to authenticated;
grant all on public.device_inventory to service_role;
revoke all on function private.device_inventory_stamp() from public, anon;

alter publication supabase_realtime add table public.device_inventory;
