import {
  createRunnerHandler,
  JobQueue,
  type Runner,
  shiftDay,
  Worker,
  zonedDay,
  zonedTimeToUtc,
} from '@hq/core';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { CLIENT, createWorld, DEVICE, U, type World, WS } from './world.ts';

/** Un SMS approvato troppo presto aspetta in coda la sua ora (decisione 577): coda e bozza sul database vero. */

let w: World;
beforeAll(async () => {
  w = await createWorld();
});
afterAll(async () => {
  await w.close();
});

it('torna in coda per l’ora scritta, senza run, senza tentativi consumati e con la bozza ancora approvata', async () => {
  const day = shiftDay(zonedDay(new Date()), 1);
  const at = zonedTimeToUtc(day, '12:00');
  const draft = await w.operatore.drafts.create({
    workspaceId: WS,
    runId: null,
    clientId: CLIENT,
    agentSlug: 'clark-kent',
    actionId: 'richiesta-recensione',
    level: 'action',
    isPublication: false,
    title: 'Richiesta di recensione, pilates',
    rationale: '',
    estimatedImpact: null,
    estimatedCostEur: null,
    payload: {
      contactId: 'c_demo_118',
      testo: 'Ciao Giulia',
      invio_dalle: `${day} 12:00`,
      controlli: { dnd: 'no' },
      mcp: {
        operationId: 'send-a-new-message',
        params: { body: { type: 'SMS', contactId: 'c_demo_118', message: 'Ciao Giulia' } },
      },
    },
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
  await w.capo.drafts.decide(draft.id, { status: 'approved' });
  const jobId = await w.capo.drafts.enqueueExecution?.(draft.id, ['ghl']);

  const launch = vi.fn(async () => ({ run: { id: 'x' }, outcome: 'completed', draft: null }));
  const worker = (now: () => Date) =>
    new Worker({
      queue: new JobQueue({ jobs: w.capo.jobs }),
      workspaceId: WS,
      deviceId: DEVICE.pcUfficio,
      userId: U.giovanni,
      capabilities: () => ['claude', 'ghl'],
      handlers: { agent_run: createRunnerHandler({ launch } as unknown as Runner, w.capo, now) },
    });
  const row = async () =>
    (
      await w.root.db.pg.query<{ status: string; attempts: number; run_at: Date; last_error: string }>(
        'select status, attempts, run_at, last_error from job_queue where id = $1',
        [jobId],
      )
    ).rows[0];

  await worker(() => new Date()).tick();
  expect(launch).not.toHaveBeenCalled();
  const waiting = await row();
  expect(waiting).toMatchObject({
    status: 'queued',
    attempts: 0,
    last_error: 'L’SMS parte domani alle 12:00.',
  });
  expect(new Date(waiting?.run_at as Date).toISOString()).toBe(at.toISOString());
  expect(await w.capo.drafts.get(draft.id)).toMatchObject({ status: 'approved', executionAttempts: 0 });
  // il computer non è in pausa: gli altri lavori vanno avanti
  const { rows } = await w.root.db.pg.query('select 1 from devices where paused_until is not null');
  expect(rows).toEqual([]);

  // arrivata l'ora, parte
  await w.root.db.pg.query('update job_queue set run_at = now() where id = $1', [jobId]);
  await worker(() => new Date(at.getTime() + 60_000)).tick();
  expect(launch).toHaveBeenCalledOnce();
  expect((await row())?.status).toBe('succeeded');
});
