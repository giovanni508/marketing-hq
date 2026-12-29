import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SUPABASE_DIR } from '../src/paths.ts';
import { generateDemoSeedSql, generateSeedSql, SEED_FILES } from '../src/seed/generate.ts';
import { createTestDb, type TestDb } from '../src/testing/index.ts';
import { CLIENT, U, WS } from './helpers.ts';

let db: TestDb;
beforeAll(async () => {
  db = await createTestDb();
});
afterAll(async () => {
  await db.close();
});

describe('migrazioni', () => {
  it('si applicano anche senza seed', async () => {
    const empty = await createTestDb({ seed: 'none' });
    const r = await empty.pg.query<{ n: number }>('select count(*)::int as n from public.workspaces');
    expect(r.rows[0]?.n).toBe(0);
    await empty.close();
  });

  it('RLS attiva su tutte le tabelle di public, e workspace_id ovunque', async () => {
    const r = await db.pg.query<{ relname: string; rls: boolean; has_ws: boolean }>(`
      select c.relname, c.relrowsecurity as rls,
        exists (select 1 from information_schema.columns k
                where k.table_schema = 'public' and k.table_name = c.relname and k.column_name = 'workspace_id') as has_ws
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind = 'r'`);
    expect(r.rows.length).toBeGreaterThanOrEqual(32);
    for (const t of r.rows) {
      expect(t.rls, t.relname).toBe(true);
      // le notifiche push sono per persona, non per workspace (20261219002500_notifiche_push.sql); il codice di accesso
      // di claude.ai è legato alla sessione, che ha workspace_id, e nessuno lo legge (decisione 402)
      const perPerson =
        t.relname === 'workspaces' || t.relname === 'claude_login_codes' || t.relname.startsWith('push_');
      if (!perPerson) expect(t.has_ws, t.relname).toBe(true);
    }
  });

  it('Realtime: le tabelle utili sono nella publication', async () => {
    const r = await db.pg.query<{ tablename: string }>(
      `select tablename from pg_publication_tables where pubname = 'supabase_realtime'`,
    );
    const names = r.rows.map((x) => x.tablename);
    for (const t of [
      'runs',
      'run_events',
      'drafts',
      'job_queue',
      'presence',
      'activity_feed',
      'client_agents',
      'connector_status',
    ])
      expect(names).toContain(t);
  });
});

describe('seed', () => {
  it('i file su disco coincidono con il generatore (pnpm db:seed:gen)', () => {
    expect(readFileSync(join(SUPABASE_DIR, SEED_FILES.base), 'utf8')).toBe(generateSeedSql());
    expect(readFileSync(join(SUPABASE_DIR, SEED_FILES.demo), 'utf8')).toBe(generateDemoSeedSql());
  });

  it('due workspace, 18 settori ciascuno, 19 agenti ciascuno, tetto 0 €', async () => {
    const q = async (sql: string) => (await db.pg.query<{ n: number }>(sql)).rows[0]?.n;
    expect(await q('select count(*)::int as n from public.workspaces')).toBe(2);
    expect(
      await q(`select count(*)::int as n from public.sectors where workspace_id = '${WS.salesProcess}'`),
    ).toBe(18);
    expect(
      await q(`select count(*)::int as n from public.agents where workspace_id = '${WS.giovanni}'`),
    ).toBe(19);
    expect(
      await q('select count(*)::int as n from public.workspace_settings where monthly_spend_cap_eur = 0'),
    ).toBe(2);
  });

  it('cliente pilota: accesi solo Charles Xavier, Victor Stone, Alfred e Sole', async () => {
    const r = await db.pg.query<{ agent_slug: string }>(
      `select agent_slug from public.client_agents where client_id = $1 and enabled order by agent_slug`,
      [CLIENT],
    );
    expect(r.rows.map((x) => x.agent_slug)).toEqual([
      'alfred',
      'charles-xavier',
      'victor-stone',
      'wanda-maximoff',
    ]);
    const all = await db.pg.query(`select 1 from public.client_agents where client_id = $1`, [CLIENT]);
    expect(all.rows).toHaveLength(19);
    const feed = await db.pg.query(`select 1 from public.activity_feed`);
    expect(feed.rows).toHaveLength(0);
  });

  it('un cliente nuovo creato da un Manager parte con gli stessi default', async () => {
    const enabled = await db
      .asUser(U.socio, async (tx) => {
        const c = await tx.query<{ id: string }>(
          `insert into public.clients (workspace_id, slug, name) values ($1, 'pizzeria-demo', 'Pizzeria Demo') returning id`,
          [WS.salesProcess],
        );
        const r = await tx.query<{ n: number }>(
          `select count(*) filter (where enabled)::int as n from public.client_agents where client_id = $1`,
          [c.rows[0]!.id],
        );
        throw Object.assign(new Error('rollback'), { n: r.rows[0]!.n });
      })
      .catch((e: { n: number }) => e.n);
    expect(enabled).toBe(4);
  });
});

describe('memoria: full-text in italiano', () => {
  it('trova le voci per radice italiana e ordina cliente prima di team', async () => {
    await db.pg.query(
      `insert into public.memory_entries (workspace_id, scope, client_id, title, body, author_type, author_agent_slug)
       values ($1, 'client', $2, 'Tono approvato', 'Nelle risposte alle recensioni niente promozioni commerciali.', 'agent', 'clark-kent'),
              ($1, 'team', null, 'Regole recensioni', 'Rispondere sempre alle recensioni entro 24 ore.', 'agent', 'alfred'),
              ($1, 'team', null, 'Stile report', 'Prima i numeri chiave.', 'agent', 'alfred')`,
      [WS.salesProcess, CLIENT],
    );
    const r = await db.asUser(U.operatore, (tx) =>
      tx.query<{ title: string }>(
        `select (entry).title as title from public.search_memory($1, 'recensione', null, $2)`,
        [WS.salesProcess, CLIENT],
      ),
    );
    expect(r.rows.map((x) => x.title)).toEqual(['Tono approvato', 'Regole recensioni']);
  });
});

describe('limiti del piano gratuito', () => {
  it('db_size_bytes risponde agli utenti autenticati, non agli anonimi', async () => {
    const r = await db.asUser(U.ospite, (tx) =>
      tx.query<{ b: string }>('select public.db_size_bytes()::text as b'),
    );
    expect(Number(r.rows[0]?.b)).toBeGreaterThan(0);
    expect(
      await db.asAnon((tx) => tx.query('select public.db_size_bytes()')).catch((e: Error) => e.message),
    ).toMatch(/permission denied/);
  });
});
