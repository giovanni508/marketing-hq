import { DEMO_USER_IDS, monthSavings, WORKSPACE_IDS } from '@hq/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DataError, type SavingsSnapshot } from '../src/data/types.ts';
import { createRuntime, type Runtime } from './runtime.ts';
import { BackendService } from './service.ts';

/** Risparmio del mese (decisione 583), visto dal servizio dell'app. */

const WS = WORKSPACE_IDS.salesProcess;
let rt: Runtime;
let capo: BackendService;
let manager: BackendService;
const read = (s: BackendService) => s.call('getSavings', [WS]) as Promise<SavingsSnapshot>;
const code = (p: Promise<unknown>) =>
  p.then(
    () => 'ok',
    (e) => (e instanceof DataError ? e.code : String(e)),
  );

beforeAll(async () => {
  rt = await createRuntime({ dataDir: null, driveDir: null, stateFile: null, llmDelayMs: 0, pollMs: 20 });
  capo = new BackendService(rt, DEMO_USER_IDS.giovanni);
  manager = new BackendService(rt, DEMO_USER_IDS.socio);
}, 60_000);
afterAll(async () => {
  await rt.close();
});

describe('risparmio', () => {
  it('lo vede solo il Capo', async () => {
    expect(await code(read(manager))).toBe('forbidden');
    expect((await read(capo)).months.length).toBeGreaterThan(0);
  });

  it('il mese in corso c’è sempre, i lavori e la spesa contano dove sono finiti', async () => {
    await rt.root.db.pg.query('delete from public.cost_ledger where workspace_id = $1', [WS]);
    await rt.root.db.pg.query('delete from public.runs where workspace_id = $1', [WS]);
    const empty = await read(capo);
    expect(empty.months).toEqual([{ month: empty.today.slice(0, 7), runs: {}, spentEur: 0 }]);
    await rt.root.db.pg.query(
      `insert into public.runs (workspace_id, agent_slug, status, started_at, finished_at)
       values ($1, 'tony-stark', 'succeeded', now(), now()), ($1, 'tony-stark', 'failed', now(), now())`,
      [WS],
    );
    await rt.root.db.pg.query(
      `insert into public.cost_ledger (workspace_id, service, units, unit, cost_estimated_eur)
       values ($1, 'muapi', 1, 'image', 0.09)`,
      [WS],
    );
    await capo.call('updateSettings', [WS, { agentSalaries: { 'tony-stark': 6200 }, claudeMonthlyEur: 0 }]);
    const s = await read(capo);
    expect(s.months[0]).toMatchObject({ runs: { 'tony-stark': 1 }, spentEur: 0.09 });
    const m = monthSavings(s.months[0] as (typeof s.months)[number], {
      salaries: s.salaries,
      claudeMonthlyEur: s.claudeMonthlyEur,
      today: s.today,
    });
    expect(m.people).toMatchObject([{ monthlyEur: 6200 }]);
    expect(m.savedEur).toBeCloseTo(m.salariesEur - 0.09);
  });

  it('una cifra impossibile non passa, e nemmeno chi non è Capo', async () => {
    const set = (s: BackendService, v: unknown) => code(s.call('updateSettings', [WS, { agentSalaries: v }]));
    expect(await set(capo, { 'tony-stark': -1 })).toBe('invalid');
    expect(await set(capo, { 'tony-stark': 1_000_000 })).toBe('invalid');
    expect(await set(manager, { 'tony-stark': 100 })).toBe('forbidden');
    expect((await read(capo)).salaries).toEqual({ 'tony-stark': 6200 });
  });
});
