import { loadMigrations, type Migration } from '../migrations.ts';

/**
 * Un unico file SQL con le migrazioni da incollare nell'SQL editor di Supabase (docs/PRODUZIONE.md §5), in alternativa
 * a `supabase link` + `supabase db push`. Regole:
 * - solo `supabase/migrations/*.sql`, in ordine: MAI i seed (`seed.sql` ha i workspace e il cliente finti,
 *   `seed-demo.sql` le persone finte) né l'auth-shim dei test;
 * - tutto in una transazione: o entra tutto o niente;
 * - registra ogni migrazione in `supabase_migrations.schema_migrations` (la tabella della Supabase CLI), così un
 *   domani `supabase db push` sa che sono già applicate, e rifiuta di partire se una è già registrata o se manca
 *   quella prima della prima inclusa (bundle incrementale con `--da`).
 */
export interface BundleOptions {
  /** Prima versione da includere (es. `20261220000300`); default tutte. */
  from?: string | null;
  migrations?: Migration[];
}

export interface Bundle {
  sql: string;
  included: string[];
}

const versionOf = (name: string): string => name.slice(0, 14);
const lit = (s: string): string => `'${s.replace(/'/g, "''")}'`;

export function bundleMigrations(options: BundleOptions = {}): Bundle {
  const all = options.migrations ?? loadMigrations();
  const from = options.from ?? null;
  if (from !== null && !/^\d{14}$/.test(from))
    throw new Error(`--da vuole una versione di 14 cifre, non "${from}"`);
  const included = all.filter((m) => from === null || versionOf(m.name) >= from);
  if (included.length === 0) throw new Error(`nessuna migrazione da ${from}`);
  const previous = from === null ? null : all.filter((m) => versionOf(m.name) < from).at(-1);
  const versions = included.map((m) => versionOf(m.name));

  const head = `-- =============================================================================
-- HQ Lab · schema per Supabase (generato da \`pnpm db:bundle\`: non modificare, non mettere su git)
-- Migrazioni: ${included[0]?.name} … ${included.at(-1)?.name} (${included.length})
-- Incolla tutto nell'SQL editor del progetto Supabase ed esegui UNA volta. Nessun dato demo.
-- =============================================================================
begin;

create schema if not exists supabase_migrations;
create table if not exists supabase_migrations.schema_migrations (version text not null primary key);
alter table supabase_migrations.schema_migrations add column if not exists statements text[];
alter table supabase_migrations.schema_migrations add column if not exists name text;

do $hq_bundle$
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version in (${versions.map(lit).join(', ')})) then
    raise exception 'HQ: alcune di queste migrazioni sono già applicate: genera il file con --da <prima versione mancante>';
  end if;${
    previous
      ? `
  if not exists (select 1 from supabase_migrations.schema_migrations where version = ${lit(versionOf(previous.name))}) then
    raise exception 'HQ: manca la migrazione precedente ${previous.name}: applica prima quelle';
  end if;`
      : ''
  }
end;
$hq_bundle$;
`;

  const body = included
    .map(
      (m) => `
-- -----------------------------------------------------------------------------
-- ${m.name}
-- -----------------------------------------------------------------------------
${m.sql.trimEnd()}

insert into supabase_migrations.schema_migrations (version, name) values (${lit(versionOf(m.name))}, ${lit(m.name.slice(15, -4))});
`,
    )
    .join('');

  const tail = `
commit;

-- Dopo il primo accesso all'app, una sola volta, con la TUA email (quella con cui sei entrato): ti rende super admin
-- della piattaforma (crei e sospendi le agenzie). Si fa solo da qui, mai dall'app.
--   insert into private.platform_admins (user_id) select id from auth.users where email = 'la-tua-email@esempio.it';
`;
  return { sql: head + body + tail, included: included.map((m) => m.name) };
}
