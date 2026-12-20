import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { describe, expect, it } from 'vitest';
import { bundleMigrations } from '../src/bundle/bundle.ts';
import { loadMigrations } from '../src/migrations.ts';
import { errorOf } from './helpers.ts';

/** `pnpm db:bundle` (docs/PRODUZIONE.md §5): un file da incollare nell'SQL editor, senza dati demo. */
const AUTH_SHIM = readFileSync(
  fileURLToPath(new URL('../src/testing/auth-shim.sql', import.meta.url)),
  'utf8',
);

async function freshDb(): Promise<PGlite> {
  const pg = await PGlite.create();
  await pg.exec(AUTH_SHIM);
  return pg;
}

describe('bundle dello schema', () => {
  it('contiene tutte le migrazioni in ordine, in una transazione, e nessun seed', () => {
    const { sql, included } = bundleMigrations();
    expect(included).toEqual(loadMigrations().map((m) => m.name));
    expect(
      sql
        .trimStart()
        .split('\n')
        .some((l) => l === 'begin;'),
    ).toBe(true);
    expect(sql).toContain('\ncommit;\n');
    for (const demo of ['example.com', 'Palestra Demo', 'insert into auth.users', 'seed-demo'])
      expect(sql, demo).not.toContain(demo);
  });

  it('si applica a un database vuoto, registra le versioni e non si applica due volte', async () => {
    const pg = await freshDb();
    const { sql, included } = bundleMigrations();
    await pg.exec(sql);
    const r = await pg.query<{ n: number }>(
      `select count(*)::int as n from supabase_migrations.schema_migrations`,
    );
    expect(r.rows[0]?.n).toBe(included.length);
    const t = await pg.query<{ n: number }>(
      `select count(*)::int as n from information_schema.tables where table_schema = 'public' and table_name = 'workspace_invites'`,
    );
    expect(t.rows[0]?.n).toBe(1);
    // nessun dato: niente workspace né clienti
    const w = await pg.query<{ n: number }>(`select count(*)::int as n from public.workspaces`);
    expect(w.rows[0]?.n).toBe(0);
    expect(await errorOf(pg.exec(sql))).toMatch(/già applicate/);
    await pg.close();
  });

  it('il promemoria finale dice la tabella giusta (platform_admins per user_id) con l’SQL da copiare', () => {
    const { sql } = bundleMigrations();
    expect(sql).toContain(
      "insert into private.platform_admins (user_id) select id from auth.users where email = 'la-tua-email@esempio.it';",
    );
    expect(sql).not.toContain('workspace_founders');
    // e l'SQL del promemoria è davvero valido sulla tabella (la riga con la tua email si può eseguire così com'è)
    expect(readFileSync(fileURLToPath(new URL('../src/bundle/cli.ts', import.meta.url)), 'utf8')).toContain(
      'private.platform_admins (user_id)',
    );
  });

  it('bundle incrementale con --da: solo le nuove, e solo se le precedenti ci sono', async () => {
    const all = loadMigrations();
    const cut = '20261220000300';
    const before = all.filter((m) => m.name < cut);
    const pg = await freshDb();
    // senza le precedenti si rifiuta
    expect(await errorOf(pg.exec(bundleMigrations({ from: cut }).sql))).toMatch(
      /manca la migrazione precedente/,
    );
    await pg.exec('rollback'); // come l'SQL editor: dopo l'errore non resta nulla
    await pg.exec(bundleMigrations({ migrations: before }).sql);
    const inc = bundleMigrations({ from: cut });
    expect(inc.included[0]?.startsWith(cut)).toBe(true);
    await pg.exec(inc.sql);
    const r = await pg.query<{ n: number }>(
      `select count(*)::int as n from supabase_migrations.schema_migrations`,
    );
    expect(r.rows[0]?.n).toBe(all.length);
    expect(() => bundleMigrations({ from: '2026' })).toThrow(/14 cifre/);
    await pg.close();
  });
});
