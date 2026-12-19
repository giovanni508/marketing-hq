import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite, type Transaction } from '@electric-sql/pglite';
import { loadMigrations, SEED_FILES, SUPABASE_DIR } from '@hq/db';
import type { TestDb } from '@hq/db/pglite';

const REPO_ROOT = dirname(SUPABASE_DIR.replace(/[\\/]$/, ''));
const AUTH_SHIM = join(REPO_ROOT, 'packages', 'db', 'src', 'testing', 'auth-shim.sql');

export const repoRoot = (): string => REPO_ROOT;

export interface SimDb {
  db: TestDb;
  /** True se il database è stato creato adesso (migrazioni e seed appena applicati). */
  fresh: boolean;
  /** Cartella su disco (null = in memoria). */
  dataDir: string | null;
}

/**
 * Database della modalità simulata: PGlite (Postgres in WASM) con le migrazioni e il seed demo.
 * Con `dataDir` i dati restano su disco tra un avvio e l'altro (cartella `workspace/pglite`); senza, sono in memoria.
 * Le migrazioni nuove si applicano da sole all'avvio; il seed solo alla creazione.
 */
export async function openSimDb(dataDir: string | null): Promise<SimDb> {
  if (dataDir) mkdirSync(dirname(dataDir), { recursive: true });
  const pg = dataDir ? await PGlite.create(dataDir) : await PGlite.create();
  const initialized =
    (await pg.query<{ ok: boolean }>(`select to_regclass('hq_sim.migrations') is not null as ok`)).rows[0]
      ?.ok === true;
  if (!initialized) {
    await pg.exec(readFileSync(AUTH_SHIM, 'utf8'));
    await pg.exec(
      'create schema hq_sim; create table hq_sim.migrations (name text primary key); create table hq_sim.state (key text primary key, value text not null);',
    );
  }
  const applied = new Set(
    (await pg.query<{ name: string }>('select name from hq_sim.migrations')).rows.map((r) => r.name),
  );
  for (const m of loadMigrations()) {
    if (applied.has(m.name)) continue;
    try {
      await pg.exec(m.sql);
    } catch (e) {
      throw new Error(`migrazione ${m.name} fallita: ${(e as Error).message}`);
    }
    await pg.query('insert into hq_sim.migrations (name) values ($1)', [m.name]);
  }
  if (!initialized) {
    await pg.exec(readFileSync(join(SUPABASE_DIR, SEED_FILES.base), 'utf8'));
    await pg.exec(readFileSync(join(SUPABASE_DIR, SEED_FILES.demo), 'utf8'));
  }

  const as = <T>(role: string, claims: Record<string, unknown>, fn: (tx: Transaction) => Promise<T>) =>
    pg.transaction(async (tx) => {
      await tx.exec(`set local role ${role}`);
      await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(claims)]);
      return fn(tx);
    });
  const db: TestDb = {
    pg,
    asUser: (userId, fn) => as('authenticated', { sub: userId, role: 'authenticated' }, fn),
    asAnon: (fn) => as('anon', { role: 'anon' }, fn),
    asService: (fn) => as('service_role', { role: 'service_role' }, fn),
    close: () => pg.close(),
  };
  return { db, fresh: !initialized, dataDir };
}

export const here = (): string => dirname(fileURLToPath(import.meta.url));
export const hasDir = (p: string): boolean => existsSync(p);
