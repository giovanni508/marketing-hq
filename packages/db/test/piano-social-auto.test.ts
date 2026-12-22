import { fileURLToPath } from 'node:url';
import {
  AgentRegistry,
  assertSocialStage,
  defaultSocialPeriod,
  FakeExecutor,
  nextMonth,
  Runner,
  Scheduler,
  socialPlanPeriod,
} from '@hq/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CLIENT, createWorld, DEVICE, switchOnSchedule, U, type World, WS } from './world.ts';

/**
 * Piano social di Sole (#26, decisione 134): lo scheduler crea la bozza del piano del mese (`social_plans` in
 * stato `draft`) prima di mettere in coda la run, che così ha il suo `socialPlanId`. Mai due piani per mese e cliente.
 */
const REAL_AGENTS = fileURLToPath(new URL('../../../agents/', import.meta.url));
const AUTO = 'wanda-maximoff.piano-editoriale';

let w: World;
let real: AgentRegistry;
beforeAll(async () => {
  w = await createWorld();
  await switchOnSchedule(w);
  real = new AgentRegistry({ store: w.capo, agentsDir: REAL_AGENTS });
  await real.sync(WS);
  await w.capo.clients.setAgentEnabled(CLIENT, 'wanda-maximoff', true);
});
afterAll(async () => {
  await w.close();
});

const sched = (iso: string) =>
  new Scheduler({
    store: w.capo,
    manifests: () => real.list().map((a) => a.manifest),
    now: () => new Date(iso),
  });
// il 24 alle 9:00 di Roma (cron di Sole "0 9 24 * *"), inverno UTC+1
const FIRE_DEC = '2026-12-24T08:00:30.000Z';
const FIRE_JAN = '2027-01-24T08:00:30.000Z';

const plansOf = async () =>
  (
    await w.root.db.pg.query<{ id: string; period: string; status: string }>(
      `select id, period, status from social_plans where client_id = $1 order by period`,
      [CLIENT],
    )
  ).rows;
const jobsOf = async () =>
  (
    await w.root.db.pg.query<{ id: string; payload: { options: Record<string, unknown> } }>(
      `select id, payload from job_queue where automation_id = $1 order by created_at`,
      [AUTO],
    )
  ).rows;

describe('periodo del piano', () => {
  it('"mese successivo" nel fuso di Roma (il 31 dicembre alle 23:30 UTC è già gennaio)', () => {
    expect(nextMonth('2026-12')).toBe('2027-01');
    expect(nextMonth('2027-01')).toBe('2027-02');
    expect(socialPlanPeriod({ periodo: 'mese successivo' }, new Date(FIRE_DEC))).toBe('2027-01');
    expect(socialPlanPeriod({}, new Date('2026-12-31T23:30:00.000Z'))).toBe('2027-01');
    expect(socialPlanPeriod({}, new Date(FIRE_DEC))).toBe('2026-12');
  });
});

describe('scheduler: bozza del piano prima della run', () => {
  it('crea il piano del mese successivo in bozza e mette il suo id nelle opzioni del job', async () => {
    const r = await sched(FIRE_DEC).tick(WS);
    expect(r.enqueued.filter((e) => e.automationId === AUTO).map((e) => e.clientId)).toEqual([CLIENT]);
    const plans = await plansOf();
    expect(plans).toEqual([expect.objectContaining({ period: '2027-01', status: 'draft' })]);
    const jobs = await jobsOf();
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.payload.options).toMatchObject({
      socialPlanId: plans[0]?.id,
      periodo: 'mese successivo',
    });
    // il runner accetta quel piano per la fase "plan"
    await expect(
      assertSocialStage(w.operatore, plans[0]?.id as string, 'plan', { workspaceId: WS, clientId: CLIENT }),
    ).resolves.toMatchObject({ status: 'draft' });
  });

  it('nessun doppione: un secondo giro nella stessa finestra non crea né piani né job', async () => {
    const r = await sched(FIRE_DEC).tick(WS);
    expect(r.enqueued.filter((e) => e.automationId === AUTO)).toEqual([]);
    expect(r.skipped).toContainEqual({ automationId: AUTO, clientId: CLIENT, reason: 'duplicate' });
    expect(await plansOf()).toHaveLength(1);
    expect(await jobsOf()).toHaveLength(1);
  });

  it('un piano già esistente in bozza (creato a mano) si riusa', async () => {
    const own = await w.capo.social.createPlan({ workspaceId: WS, clientId: CLIENT, period: '2027-02' });
    await sched(FIRE_JAN).tick(WS);
    const jobs = await jobsOf();
    expect(jobs.at(-1)?.payload.options.socialPlanId).toBe(own.id);
    expect((await plansOf()).filter((p) => p.period === '2027-02')).toHaveLength(1);
  });

  it('un piano del mese già approvato dal cliente non si rifà: nessun job', async () => {
    await w.root.db.pg.query(
      `insert into social_plans (workspace_id, client_id, period, status) values ($1, $2, '2027-03', 'client_approved')`,
      [WS, CLIENT],
    );
    const before = (await jobsOf()).length;
    const r = await sched('2027-02-24T08:00:30.000Z').tick(WS);
    expect(r.skipped).toContainEqual({
      automationId: AUTO,
      clientId: CLIENT,
      reason: 'social_plan_not_ready',
    });
    expect(await jobsOf()).toHaveLength(before);
  });
});

describe('lancio a mano o da un piano: il piano del mese si crea da solo (decisione 530)', () => {
  it('dal giorno 20 vale il mese dopo (fuso di Roma)', () => {
    expect(defaultSocialPeriod(new Date('2027-03-19T12:00:00Z'))).toBe('2027-03');
    expect(defaultSocialPeriod(new Date('2027-03-19T23:30:00Z'))).toBe('2027-04');
    expect(defaultSocialPeriod(new Date('2027-12-22T12:00:00Z'))).toBe('2028-01');
  });

  const launch = async (now: string, options: Record<string, string> = {}) => {
    await w.root.db.pg.query(
      `insert into public.client_accounts (workspace_id, client_id, service, kind, external_id)
       values ($1, $2, 'meta-ads', 'ad_account', 'act_900000123') on conflict do nothing`,
      [WS, CLIENT],
    );
    const executor = new FakeExecutor(() => 'consegna non valida');
    const runner = new Runner({
      store: w.capo,
      executor,
      drive: w.drive,
      bus: w.bus,
      agents: real,
      now: () => new Date(now),
    });
    const r = await runner.launch({
      workspaceId: WS,
      agentSlug: 'wanda-maximoff',
      clientId: CLIENT,
      automationId: AUTO,
      options,
      launchedBy: U.giovanni,
      deviceId: DEVICE.pcUfficio,
    });
    return { input: r.run.input as { options: Record<string, string> }, prompt: executor.calls[0]!.prompt };
  };

  it('senza socialPlanId la run parte con il piano del mese', async () => {
    const { input, prompt } = await launch('2027-05-10T10:00:00Z');
    const plan = (await plansOf()).find((p) => p.period === '2027-05');
    expect(plan?.status).toBe('draft');
    expect(input.options).toMatchObject({ socialPlanId: plan?.id, mese: '2027-05', periodo: '2027-05' });
    expect(prompt).toContain('2027-05');
  }, 30_000);

  it('dal 20 in poi il mese dopo, salvo scelta esplicita', async () => {
    expect((await launch('2027-06-21T10:00:00Z')).input.options.mese).toBe('2027-07');
    expect((await launch('2027-06-21T10:00:00Z', { mese: '2027-06' })).input.options.mese).toBe('2027-06');
  }, 30_000);
});
