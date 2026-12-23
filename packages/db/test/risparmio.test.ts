import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CLIENT, createWorld, errorOf, type World, WS } from './world.ts';

/** Stipendi finti e risparmio del mese (decisione 583): impostazioni e conteggio per mese sul database vero. */

let w: World;
type Riga = { month: string; agent_slug: string | null; runs: number; eur: string };
const sql = async <T>(q: string, p: unknown[] = []): Promise<T[]> =>
  (await w.root.db.pg.query(q, p)).rows as T[];

const run = (agent: string, status: string, finished: string | null, hidden = false) =>
  sql(
    `insert into runs (workspace_id, agent_slug, client_id, status, created_at, started_at, finished_at, hidden_at)
     values ($1, $2, $3, $4::run_status, coalesce($5::timestamptz, now()), $5, $5, case when $6 then now() end)`,
    [WS, agent, CLIENT, status, finished, hidden],
  );
const cost = (at: string, estimated: number, actual: number | null) =>
  sql(
    `insert into cost_ledger (workspace_id, service, units, unit, cost_estimated_eur, cost_actual_eur, created_at)
     values ($1, 'muapi', 1, 'image', $2, $3, $4)`,
    [WS, estimated, actual, at],
  );

/** Mezzogiorno del 10 di `n` mesi fa, così nessun fuso cambia il mese. */
const monthsAgo = (n: number) => {
  const d = new Date();
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - n, 10, 12)).toISOString();
};
const key = (iso: string) => iso.slice(0, 7);

beforeAll(async () => {
  w = await createWorld();
  await sql('delete from cost_ledger');
  await sql('delete from runs');
});
afterAll(async () => {
  await w.close();
});

const as = async (who: string): Promise<Riga[]> =>
  (
    await w.root.db.asUser(who, (tx) =>
      tx.query<Riga>('select * from public.savings_by_month($1, 6) order by month, agent_slug nulls last', [
        WS,
      ]),
    )
  ).rows;

describe('stipendi', () => {
  it('li cambia solo il Capo; si rileggono come numeri', async () => {
    const saved = await w.capo.workspaces.updateSettings(WS, {
      agentSalaries: { 'tony-stark': 6100.5 },
      claudeMonthlyEur: 90.5,
    });
    expect(saved.agentSalaries).toEqual({ 'tony-stark': 6100.5 });
    expect(saved.claudeMonthlyEur).toBe(90.5);
    await errorOf(w.manager.workspaces.updateSettings(WS, { agentSalaries: {} }));
    const now = await w.capo.workspaces.getSettings(WS);
    expect(now.agentSalaries).toEqual({ 'tony-stark': 6100.5 });
    expect(
      (await w.capo.workspaces.updateSettings(WS, { claudeMonthlyEur: null })).claudeMonthlyEur,
    ).toBeNull();
  });
});

describe('savings_by_month', () => {
  it('conta i lavori consegnati e la spesa di ogni mese, anche quelli tolti dalla lista', async () => {
    const last = monthsAgo(1);
    await run('tony-stark', 'succeeded', last);
    await run('tony-stark', 'awaiting_approval', last);
    await run('tony-stark', 'failed', last);
    await run('alfred', 'succeeded', last);
    await run('alfred', 'cancelled', last);
    await run('bruce-wayne', 'succeeded', monthsAgo(5));
    await run('bruce-wayne', 'succeeded', monthsAgo(6));
    await cost(last, 1, 0.75);
    await cost(last, 0.5, null);
    await sql(`update runs set hidden_at = now() where agent_slug = 'alfred'`);
    const rows = await as('00000000-0000-4000-8000-0000000000a1');
    expect(rows.map((r) => [r.month, r.agent_slug, r.runs, Number(r.eur)])).toEqual([
      [key(monthsAgo(5)), 'bruce-wayne', 1, 0],
      [key(last), 'alfred', 1, 0],
      [key(last), 'tony-stark', 2, 0],
      [key(last), null, 0, 1.25],
    ]);
  });

  it('il mese è quello del fuso dell’agenzia', async () => {
    await sql('delete from cost_ledger');
    await sql('delete from runs');
    const d = new Date();
    // le 23:30 UTC dell'ultimo giorno del mese scorso: a Roma è già questo mese
    const edge = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) - 30 * 60_000).toISOString();
    await run('alfred', 'succeeded', edge);
    const rows = await as('00000000-0000-4000-8000-0000000000a1');
    const thisMonth = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)).toISOString().slice(0, 7);
    expect(rows.map((r) => r.month)).toEqual([thisMonth]);
  });

  it('chi non è dell’agenzia non vede niente', async () => {
    expect(await as('00000000-0000-4000-8000-0000000000ff')).toEqual([]);
  });
});
