import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite, type Transaction } from '@electric-sql/pglite';
import { DEMO_USER_IDS } from '@hq/core';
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

const OPEN = Symbol.for('hq.web.pglite-open');
type G = typeof globalThis & { [OPEN]?: Set<string> };

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
};

/**
 * Una sola istanza di PGlite per cartella: due istanze sullo stesso `dataDir` (un secondo processo, o un modulo
 * ricaricato che non passa da `getRuntime`) scriverebbero gli stessi file e rovinerebbero il database. Nel processo
 * vale un registro globale; tra processi un file `<dataDir>.lock` con il pid (un lock di un processo morto si riprende).
 */
export function lockDataDir(dataDir: string): () => void {
  const key = resolve(dataDir);
  const g = globalThis as G;
  const open = g[OPEN] ?? new Set<string>();
  g[OPEN] = open;
  if (open.has(key))
    throw new Error(`il database simulato ${key} è già aperto in questo processo (usa getRuntime())`);
  const lockFile = `${key}.lock`;
  mkdirSync(dirname(key), { recursive: true });
  try {
    writeFileSync(lockFile, String(process.pid), { flag: 'wx' });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
    const pid = Number.parseInt(readFileSync(lockFile, 'utf8'), 10);
    if (Number.isInteger(pid) && pid > 0 && pid !== process.pid && alive(pid))
      throw new Error(
        `il database simulato ${key} è già aperto dal processo ${pid}: fermalo prima di avviarne un altro`,
      );
    writeFileSync(lockFile, String(process.pid));
  }
  open.add(key);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    open.delete(key);
    try {
      if (readFileSync(lockFile, 'utf8') === String(process.pid)) rmSync(lockFile, { force: true });
    } catch {
      /* già rimosso */
    }
  };
}

/**
 * Database della modalità simulata: PGlite (Postgres in WASM) con le migrazioni e il seed demo.
 * Con `dataDir` i dati restano su disco tra un avvio e l'altro (cartella `workspace/pglite`); senza, sono in memoria.
 * Le migrazioni nuove si applicano da sole all'avvio; il seed solo alla creazione.
 */
export async function openSimDb(dataDir: string | null): Promise<SimDb> {
  const release = dataDir ? lockDataDir(dataDir) : () => undefined;
  try {
    return await open(dataDir, release);
  } catch (e) {
    release();
    throw e;
  }
}

async function open(dataDir: string | null, release: () => void): Promise<SimDb> {
  const pg = dataDir ? await PGlite.create(dataDir) : await PGlite.create();
  const initialized =
    (await pg.query<{ ok: boolean }>(`select to_regclass('hq_sim.migrations') is not null as ok`)).rows[0]
      ?.ok === true;
  if (!initialized) {
    await pg.exec(readFileSync(AUTH_SHIM, 'utf8'));
    await pg.exec(
      'create schema hq_sim; create table hq_sim.migrations (name text primary key); create table hq_sim.state (key text primary key, value text not null);',
    );
  } else if (
    (await pg.query<{ ok: boolean }>(`select to_regnamespace('realtime') is not null as ok`)).rows[0]?.ok !==
    true
  ) {
    // DB simulato creato prima che lo shim avesse lo schema `realtime` (migrazione 001700): lo si aggiunge ora,
    // altrimenti la migrazione dei canali privati fallisce e la demo non parte.
    const shim = readFileSync(AUTH_SHIM, 'utf8');
    const start = shim.indexOf('-- Realtime Authorization');
    if (start >= 0) await pg.exec(shim.slice(start));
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
  // Nella demo Giovanni è il super admin di piattaforma (in produzione la riga si scrive solo dall'SQL editor).
  // Idempotente: vale anche per i database simulati creati prima della migrazione dei super admin.
  await pg.query(
    `insert into private.platform_admins (user_id, note)
     select id, 'demo: Giovanni' from auth.users where id = $1 on conflict do nothing`,
    [DEMO_USER_IDS.giovanni],
  );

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
    close: async () => {
      try {
        await pg.close();
      } finally {
        release();
      }
    },
  };
  return { db, fresh: !initialized, dataDir };
}

export const here = (): string => dirname(fileURLToPath(import.meta.url));
export const hasDir = (p: string): boolean => existsSync(p);
