/**
 * Harness di test: Postgres in memoria (PGlite) con lo schema `auth` simulato,
 * le migrazioni di `supabase/migrations` e, a scelta, i seed.
 * Usalo anche nei test del backend: `import { createTestDb } from '@hq/db/testing'`.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite, type Transaction } from '@electric-sql/pglite';
import { loadMigrations } from '../migrations.ts';
import { SUPABASE_DIR } from '../paths.ts';
import { SEED_FILES } from '../seed/generate.ts';

const AUTH_SHIM = readFileSync(fileURLToPath(new URL('./auth-shim.sql', import.meta.url)), 'utf8');

export type Tx = Transaction;

export interface TestDb {
  /** Connessione da superuser (bypassa le RLS): per preparare i dati. */
  pg: PGlite;
  /** Esegue `fn` come utente autenticato (RLS attive), in una transazione annullata in caso di errore. */
  asUser<T>(userId: string, fn: (tx: Tx) => Promise<T>): Promise<T>;
  /** Come visitatore anonimo (chiave anon senza login). */
  asAnon<T>(fn: (tx: Tx) => Promise<T>): Promise<T>;
  /** Come service_role (bypassa le RLS, solo lato server). */
  asService<T>(fn: (tx: Tx) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

export interface CreateTestDbOptions {
  /** none: solo migrazioni; base: + seed.sql; demo: + seed-demo.sql (utenti finti). Default: demo. */
  seed?: 'none' | 'base' | 'demo';
}

export async function createTestDb(options: CreateTestDbOptions = {}): Promise<TestDb> {
  const seed = options.seed ?? 'demo';
  const pg = await PGlite.create();
  await pg.exec(AUTH_SHIM);
  for (const m of loadMigrations()) {
    try {
      await pg.exec(m.sql);
    } catch (e) {
      throw new Error(`migrazione ${m.name} fallita: ${(e as Error).message}`);
    }
  }
  if (seed !== 'none') await pg.exec(readFileSync(join(SUPABASE_DIR, SEED_FILES.base), 'utf8'));
  if (seed === 'demo') await pg.exec(readFileSync(join(SUPABASE_DIR, SEED_FILES.demo), 'utf8'));

  const as = <T>(role: string, claims: Record<string, unknown>, fn: (tx: Tx) => Promise<T>) =>
    pg.transaction(async (tx) => {
      await tx.exec(`set local role ${role}`);
      await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(claims)]);
      return fn(tx);
    });

  return {
    pg,
    asUser: (userId, fn) => as('authenticated', { sub: userId, role: 'authenticated' }, fn),
    asAnon: (fn) => as('anon', { role: 'anon' }, fn),
    asService: (fn) => as('service_role', { role: 'service_role' }, fn),
    close: () => pg.close(),
  };
}
