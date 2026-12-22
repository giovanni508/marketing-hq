import { DEMO_USER_IDS, type Draft, PILOT_CLIENT_ID, WORKSPACE_IDS } from '@hq/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DataError, type PlanRunView } from '../src/data/types.ts';
import { createRuntime, type Runtime } from './runtime.ts';
import { BackendService } from './service.ts';

/**
 * Piano di Zeno in sequenza, livello server (decisioni 463-469): approvare il piano lo fa partire; i passi non lanciabili
 * si saltano con il motivo; Ferma e Riprendi; chi non può approvare non lo avvia. I worker in-process eseguono i passi
 * con il Claude finto: il passo dopo parte da solo quando il precedente finisce.
 */
const WS = WORKSPACE_IDS.salesProcess;
const U = DEMO_USER_IDS;

async function rejects(p: Promise<unknown>): Promise<DataError> {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(DataError);
    return e as DataError;
  }
  throw new Error('la chiamata doveva fallire');
}

const PASSI = [
  { n: 1, agente: 'bruce-wayne', eroe: 'Teo', automationId: 'bruce-wayne.analisi-gap-opportunita' },
  { n: 2, agente: 'giovanni', eroe: 'Bruno', automationId: 'giovanni.test-end-to-end' },
  { n: 3, agente: 'bruce-wayne', eroe: 'Teo', automationId: 'bruce-wayne.analisi-gap-opportunita' },
];

describe('piano di Zeno in sequenza (livello server)', () => {
  let rt: Runtime;
  let capo: BackendService;
  let operatore: BackendService;
  let viewer: BackendService;
  const call = <T>(s: BackendService, m: string, ...a: unknown[]) => s.call(m, a) as Promise<T>;

  const mkPlan = (title: string): Promise<Draft> =>
    rt.userStore(U.operatore).drafts.create({
      workspaceId: WS,
      runId: null,
      clientId: PILOT_CLIENT_ID,
      agentSlug: 'nick-fury',
      actionId: 'catena',
      level: 'draft',
      isPublication: false,
      title,
      rationale: '',
      estimatedImpact: null,
      estimatedCostEur: null,
      payload: { passi: PASSI },
      originalPayload: null,
      diff: null,
      status: 'pending',
      decisionReason: null,
      createdBy: U.operatore,
      executedAt: null,
      executionResult: null,
      driveLinks: [],
      lockedBy: null,
      lockedUntil: null,
    });

  const waitFor = async (
    fn: () => Promise<PlanRunView | null>,
    ok: (p: PlanRunView) => boolean,
    ms = 25_000,
  ): Promise<PlanRunView> => {
    const until = Date.now() + ms;
    let last: PlanRunView | null = null;
    while (Date.now() < until) {
      last = await fn();
      if (last && ok(last)) return last;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error(
      `piano non arrivato allo stato atteso: ${JSON.stringify(last?.steps.map((s) => s.state))}`,
    );
  };

  beforeAll(async () => {
    rt = await createRuntime({ dataDir: null, driveDir: null, stateFile: null, llmDelayMs: 0, pollMs: 20 });
    capo = new BackendService(rt, U.giovanni);
    operatore = new BackendService(rt, U.operatore);
    viewer = new BackendService(rt, U.ospite);
    await call(capo, 'setClientAgent', WS, PILOT_CLIENT_ID, 'bruce-wayne', true);
  }, 60_000);
  afterAll(async () => {
    await rt.close();
  });

  it('prima dell’approvazione nessun piano; l’Operatore non lo fa partire', async () => {
    const d = await mkPlan('Piano in attesa');
    expect(await call(capo, 'getPlanRun', WS, d.id)).toBeNull();
    expect((await rejects(call(capo, 'startPlan', WS, d.id))).message).toMatch(/dopo l’approvazione/);
  }, 30_000);

  it('approvare il piano lo fa partire: i passi vanno da soli, quello in arrivo si salta con il motivo', async () => {
    const d = await mkPlan('Piano che parte da solo');
    await call(capo, 'decideDraft', WS, d.id, { action: 'approve' });
    const started = await call<PlanRunView>(capo, 'getPlanRun', WS, d.id);
    expect(started).not.toBeNull();
    expect(started.steps[1]).toMatchObject({ n: 2, state: 'skipped', launchable: false });
    expect(started.steps[1]?.reason).toMatch(/in arrivo/);
    expect(started.startedByName).toBeTruthy();
    // l'Operatore lo vede ma non lo riprende; il Viewer non lo ferma
    expect((await call<PlanRunView>(viewer, 'getPlanRun', WS, d.id)).canStop).toBe(false);
    expect((await rejects(call(operatore, 'startPlan', WS, d.id))).code).toMatch(/forbidden|conflict/);
    // i worker eseguono i passi uno dopo l'altro: alla fine il piano è chiuso, con le bozze dei passi in attesa
    const end = await waitFor(
      () => call<PlanRunView>(capo, 'getPlanRun', WS, d.id),
      (p) => p.status !== 'running',
    );
    expect(['done', 'awaiting_approval']).toContain(end.status);
    expect(end.steps.map((s) => s.state)).toEqual([
      expect.stringMatching(/done|awaiting_approval/),
      'skipped',
      expect.stringMatching(/done|awaiting_approval/),
    ]);
    const rows = await rt.root.db.pg.query<{ payload: { instructions?: string } }>(
      `select payload from public.job_queue where run_id = $1`,
      [end.steps[2]?.liveId],
    );
    const instructions = rows.rows[0]?.payload.instructions ?? '';
    expect(instructions).toContain('Risultato del passo 1');
    expect(instructions).toContain('il passo 2');

    // un piano finito non si riprende: i passi già fatti ripartirebbero da capo
    const again = await rejects(call(capo, 'resumePlan', WS, d.id, 1));
    expect(again.code).toBe('conflict');
    expect(again.message).toMatch(/già finito/);
    // decise tutte le bozze dei passi, non c'è più niente che aspetta
    for (const x of end.steps.flatMap((s) => s.drafts).filter((x) => x.status === 'pending'))
      await call(capo, 'decideDraft', WS, x.id, { action: 'reject', reason: 'prova' });
    expect((await call<PlanRunView>(capo, 'getPlanRun', WS, d.id)).status).toBe('done');
  }, 60_000);
});

describe('Ferma e Riprendi (senza worker: i job restano in coda)', () => {
  let rt: Runtime;
  let capo: BackendService;
  let viewer: BackendService;
  const call = <T>(s: BackendService, m: string, ...a: unknown[]) => s.call(m, a) as Promise<T>;

  beforeAll(async () => {
    rt = await createRuntime({
      dataDir: null,
      driveDir: null,
      stateFile: null,
      llmDelayMs: 0,
      workers: false,
    });
    capo = new BackendService(rt, U.giovanni);
    viewer = new BackendService(rt, U.ospite);
    await call(capo, 'setClientAgent', WS, PILOT_CLIENT_ID, 'bruce-wayne', true);
  }, 60_000);
  afterAll(async () => {
    await rt.close();
  });

  it('Ferma il piano e Riprendi dal passo N; il Viewer non ferma', async () => {
    const d = await rt.userStore(U.operatore).drafts.create({
      workspaceId: WS,
      runId: null,
      clientId: PILOT_CLIENT_ID,
      agentSlug: 'nick-fury',
      actionId: 'catena',
      level: 'draft',
      isPublication: false,
      title: 'Piano da fermare',
      rationale: '',
      estimatedImpact: null,
      estimatedCostEur: null,
      payload: { passi: PASSI },
      originalPayload: null,
      diff: null,
      status: 'pending',
      decisionReason: null,
      createdBy: U.operatore,
      executedAt: null,
      executionResult: null,
      driveLinks: [],
      lockedBy: null,
      lockedUntil: null,
    });
    await call(capo, 'decideDraft', WS, d.id, { action: 'approve' });
    const running = await call<PlanRunView>(capo, 'getPlanRun', WS, d.id);
    expect(running.status).toBe('running');
    expect(running.steps.map((s) => s.state)).toEqual(['queued', 'skipped', 'waiting']);
    expect(running.steps[0]?.liveId).toMatch(/^job_/);
    expect(running.canStop).toBe(true);
    expect((await rejects(call(viewer, 'stopPlan', WS, d.id))).code).toBe('forbidden');
    expect((await rejects(call(capo, 'resumePlan', WS, d.id, 1))).code).toBe('conflict');
    const stopped = await call<PlanRunView>(capo, 'stopPlan', WS, d.id);
    expect(stopped.status).toBe('stopped');
    expect(stopped.steps[0]?.state).toBe('stopped');
    expect(stopped.canResume).toBe(true);
    expect((await rejects(call(capo, 'resumePlan', WS, d.id, 7))).code).toBe('invalid');
    // riprendere da un passo che ora non può partire si dice: saltarlo in silenzio perderebbe anche la risposta
    await call(capo, 'setClientAgent', WS, PILOT_CLIENT_ID, 'bruce-wayne', false);
    const off = await rejects(call(capo, 'resumePlan', WS, d.id, 3, 'Usa il listino nuovo'));
    expect(off.code).toBe('blocked');
    expect(off.message).toMatch(/^Il passo 3 non può partire: /);
    expect((await rejects(call(capo, 'resumePlan', WS, d.id, 2))).message).toMatch(/passo 2 .*in arrivo/);
    expect((await call<PlanRunView>(capo, 'getPlanRun', WS, d.id)).status).toBe('stopped');
    await call(capo, 'setClientAgent', WS, PILOT_CLIENT_ID, 'bruce-wayne', true);
    // due riprese insieme: ne parte una, l'altra lo sa
    const both = await Promise.allSettled([
      call<PlanRunView>(capo, 'resumePlan', WS, d.id, 3, 'Usa il listino nuovo'),
      call<PlanRunView>(capo, 'resumePlan', WS, d.id, 3, 'Usa il listino vecchio'),
    ]);
    expect(both.map((r) => r.status)).toEqual(['fulfilled', 'rejected']);
    const resumed = await call<PlanRunView>(capo, 'getPlanRun', WS, d.id);
    expect(resumed.status).toBe('running');
    expect(resumed.steps.map((s) => s.state)).toEqual(['stopped', 'skipped', 'queued']);
    const jobs = await rt.root.db.pg.query<{ payload: { instructions?: string } }>(
      `select j.payload from public.job_queue j join public.chain_run_steps s on s.job_id = j.id
       where s.chain_run_id = $1 and j.status = 'queued'`,
      [resumed.id],
    );
    expect(jobs.rows).toHaveLength(1);
    expect(jobs.rows[0]?.payload.instructions).toContain('Usa il listino nuovo');
  }, 30_000);
});
