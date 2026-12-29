import { fileURLToPath } from 'node:url';
import {
  AgentRegistry,
  defaultSocialPeriod,
  FakeExecutor,
  nextMonth,
  Runner,
  RunnerRefusal,
  Scheduler,
} from '@hq/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createClientPlansReader, createPlanProgressReader } from '../src/store/index.ts';
import { PgGateway } from '../src/store/pg-gateway.ts';
import { CLIENT, createWorld, DEVICE, U, type World, WS } from './world.ts';

/**
 * Un piano per ogni cliente (decisione 585): il computer HQ mette in coda il piano del mese dove manca, una volta sola,
 * senza bisogno dei lavori a orario né di un account Meta. Il piano del mese (`social_plans`) lo crea la run (530).
 */
const REAL_AGENTS = fileURLToPath(new URL('../../../agents/', import.meta.url));
const SOLE = 'wanda-maximoff';
const AUTO = 'wanda-maximoff.piano-editoriale';

let w: World;
let real: AgentRegistry;
beforeAll(async () => {
  w = await createWorld();
  real = new AgentRegistry({ store: w.capo, agentsDir: REAL_AGENTS });
  await real.sync(WS);
  await sql(`update client_agents set enabled = false where agent_slug = $1`, [SOLE]);
  await w.capo.clients.setAgentEnabled(CLIENT, SOLE, true);
});
afterAll(async () => {
  await w.close();
});

const sql = async <T>(q: string, p: unknown[] = []): Promise<T[]> =>
  (await w.root.db.pg.query(q, p)).rows as T[];
/** Uno scheduler nuovo a ogni chiamata, come un computer appena acceso: non ricorda niente. */
const sched = (iso: string, userId: string = U.giovanni) =>
  new Scheduler({
    store: userId === U.giovanni ? w.capo : w.operatore,
    manifests: () => real.list().map((a) => a.manifest),
    planProgress: createPlanProgressReader(new PgGateway(w.root.db, userId)),
    now: () => new Date(iso),
  });
const cover = async (iso: string) => (await sched(iso).coverPlans(WS)).enqueued.map((e) => e.clientId);

/** Cosa mostra l'app per ogni cliente, in quel momento. */
const seen = async (iso: string, userId: string = U.giovanni) => {
  const settings = await w.capo.workspaces.getSettings(WS);
  // il database segna l'ora vera: qui si finge che i lavori siano nati nel mese di cui si parla
  await sql(`update job_queue set created_at = $1::timestamptz where automation_id = $2`, [iso, AUTO]);
  const read = createClientPlansReader(new PgGateway(w.root.db, userId));
  return read({ workspaceId: WS, settings, now: new Date(iso) });
};
const setPlans = (on: boolean, userId: string = U.giovanni) =>
  new PgGateway(w.root.db, userId).rpc('set_client_plans', { p_workspace_id: WS, p_on: on }, 'scalar');

const plansOf = async () =>
  sql<{ id: string; period: string; status: string }>(
    `select id, period, status from social_plans where client_id = $1 order by period`,
    [CLIENT],
  );
const jobsOf = async (clientId = CLIENT) =>
  sql<{ id: string; status: string; source: string; payload: Record<string, unknown> }>(
    `select id, status, source, payload from job_queue where automation_id = $1 and client_id = $2 order by created_at`,
    [AUTO, clientId],
  );
const close = (id: string, status: string, error: string | null, result: unknown = null) =>
  sql(
    `update job_queue set status = $2::job_status, last_error = $3, result = $4, completed_at = now() where id = $1`,
    [id, status, error, result === null ? null : JSON.stringify(result)],
  );
const newClient = async (name: string, over: { notes?: string } = {}) =>
  (await w.capo.clients.createNew({ workspaceId: WS, name, ...over })).id;

it('mese successivo, anche a cavallo dell’anno', () => {
  expect(nextMonth('2026-12')).toBe('2027-01');
  expect(nextMonth('2027-01')).toBe('2027-02');
});

describe('un piano per ogni cliente (decisione 585)', () => {
  it('il mese in corso, e dal giorno 20 quello dopo; i lavori a orario restano spenti', async () => {
    expect((await w.capo.workspaces.getSettings(WS)).automationsOnSince ?? null).toBeNull();
    expect(await cover('2028-01-10T10:00:00Z')).toEqual([CLIENT]);
    expect(await cover('2028-01-20T10:00:00Z')).toEqual([CLIENT]);
    expect((await jobsOf()).map((j) => j.payload)).toEqual([
      { trigger: 'client_plans', options: expect.objectContaining({ mese: '2028-01' }) },
      { trigger: 'client_plans', options: expect.objectContaining({ mese: '2028-02' }) },
    ]);
  });

  it('una volta sola: né in coda, né dopo che ha lavorato, né se una persona l’ha annullato', async () => {
    expect(await cover('2028-02-02T10:00:00Z')).toEqual([]);
    const [, feb] = await jobsOf();
    await close(feb!.id, 'succeeded', null, { outcome: 'needs_input' });
    expect(await cover('2028-02-02T10:00:00Z')).toEqual([]);
    await close(feb!.id, 'cancelled', null);
    expect(await cover('2028-02-03T10:00:00Z')).toEqual([]);
  });

  it('se nessun computer l’aveva preso riprova, al massimo una volta al giorno', async () => {
    const [, feb] = await jobsOf();
    await close(feb!.id, 'failed', 'needs_device: nessun computer acceso');
    expect(await cover('2028-02-04T10:00:00Z')).toEqual([CLIENT]);
    const again = (await jobsOf()).at(-1);
    await close(again!.id, 'succeeded', null, { skipped: 'agente spento' });
    expect(await cover('2028-02-04T18:00:00Z')).toEqual([]);
    expect(await cover('2028-02-05T10:00:00Z')).toEqual([CLIENT]);
  });

  it('un piano chiesto da una persona vale: in coda, scritto o già dal cliente', async () => {
    const s = sched('2028-03-01T10:00:00Z');
    await s.startSocialMonth({ workspaceId: WS, clientId: CLIENT, month: '2028-03', automationId: AUTO });
    const mine = (await jobsOf()).at(-1)!;
    expect((await s.coverPlans(WS)).enqueued).toEqual([]);
    // finito male: si vede nella scheda e decide una persona, HQ non insiste
    await close(mine.id, 'failed', 'errore');
    await sql(
      `insert into runs (workspace_id, client_id, agent_slug, automation_id, status, input)
       values ($1, $2, $3, $4, 'failed', '{"options":{"mese":"2028-03"}}')`,
      [WS, CLIENT, SOLE, AUTO],
    );
    expect(await cover('2028-03-02T10:00:00Z')).toEqual([]);
    await sql(
      `insert into social_plans (workspace_id, client_id, period, status) values ($1, $2, '2028-04', 'client_review')`,
      [WS, CLIENT],
    );
    expect(await cover('2028-04-02T10:00:00Z')).toEqual([]);
  });

  it('un cliente nuovo nasce con Sole accesa e ha subito il suo; con il solo nome si aspettano i dati', async () => {
    const known = await newClient('Pasticceria Aurora', { notes: 'Pasticceria con laboratorio a vista.' });
    const bare = await newClient('Cliente Solo Nome');
    const r = await sched('2028-05-02T10:00:00Z').coverPlans(WS);
    expect(r.enqueued.map((e) => e.clientId)).toEqual(expect.arrayContaining([CLIENT, known]));
    expect(r.enqueued.map((e) => e.clientId)).not.toContain(bare);
    expect(r.skipped).toContainEqual({ automationId: AUTO, clientId: bare, reason: 'unknown_client' });
    // qualcuno scrive chi è: al giro dopo parte
    await sql(`update clients set website = 'https://solonome.example' where id = $1`, [bare]);
    expect(await cover('2028-05-02T10:05:00Z')).toEqual([bare]);
    await sql(`update clients set status = 'paused' where id = any($1)`, [[known, bare]]);
    expect(await cover('2028-06-02T10:00:00Z')).toEqual([CLIENT]);
  });

  it('si spegne per un cliente (Sole o il solo lavoro) o per tutta l’agenzia', async () => {
    await w.capo.clients.setAgentEnabled(CLIENT, SOLE, false);
    expect(await cover('2028-07-02T10:00:00Z')).toEqual([]);
    await w.capo.clients.setAgentEnabled(CLIENT, SOLE, true);
    const override = (enabled: boolean) =>
      w.capo.clients.setAutomationOverride({
        workspaceId: WS,
        clientId: CLIENT,
        agentSlug: SOLE,
        automationId: AUTO,
        enabled,
        options: {},
      });
    await override(false);
    expect(await cover('2028-07-02T10:00:00Z')).toEqual([]);
    await override(true);
    await w.capo.workspaces.updateSettings(WS, { clientPlans: false });
    expect(await sched('2028-07-02T10:00:00Z').coverPlans(WS)).toMatchObject({ enqueued: [], off: true });
    await expect(w.manager.workspaces.updateSettings(WS, { clientPlans: true })).rejects.toThrow();
    await w.capo.workspaces.updateSettings(WS, { clientPlans: true });
    expect(await cover('2028-07-02T10:00:00Z')).toEqual([CLIENT]);
  });

  it('chi usa il computer mette in coda solo i clienti che segue, senza errori', async () => {
    const other = await newClient('Non Assegnato', { notes: 'Officina meccanica.' });
    const r = await sched('2028-08-02T10:00:00Z', U.operatore).coverPlans(WS);
    expect(r.errors).toEqual([]);
    expect(r.enqueued.map((e) => e.clientId)).not.toContain(other);
    expect(await cover('2028-08-02T10:00:00Z')).toContain(other);
  });

  it('spegnendo i piani automatici quelli in coda si annullano, riaccendendo ripartono', async () => {
    await sql(`update job_queue set status = 'succeeded' where status = 'queued'`);
    const at = '2028-10-02T10:00:00Z';
    expect((await cover(at)).length).toBeGreaterThan(0);
    const count = (await sql(`select 1 from job_queue where status = 'queued'`)).length;
    await expect(setPlans(false, U.socio)).rejects.toThrow(/permesso negato/);
    // quello chiesto da una persona resta in coda
    await sched(at).startSocialMonth({
      workspaceId: WS,
      clientId: CLIENT,
      month: '2028-12',
      automationId: AUTO,
    });
    expect(Number(await setPlans(false))).toBe(count);
    expect((await w.capo.workspaces.getSettings(WS)).clientPlans).toBe(false);
    expect((await seen(at)).get(CLIENT)?.state).toBe('by_hand');
    expect((await sql(`select 1 from job_queue where status = 'queued'`)).length).toBe(1);
    await setPlans(true);
    expect((await seen(at)).get(CLIENT)?.state).toBe('soon');
    expect(await cover(at)).toContain(CLIENT);
    expect((await seen(at)).get(CLIENT)?.state).toBe('queued');
    // annullato da una persona: non riparte, e l'app non promette il contrario
    const mine = (await jobsOf()).filter(
      (j) => j.status === 'queued' && j.payload.trigger === 'client_plans',
    )[0]!;
    await w.capo.jobs.cancel(mine.id);
    expect(await cover('2028-10-03T10:00:00Z')).not.toContain(CLIENT);
    expect((await seen('2028-10-03T10:00:00Z')).get(CLIENT)?.state).toBe('stopped');
  });

  it('l’app dice di ogni cliente ciò che il computer farà davvero', async () => {
    const at = '2028-11-02T10:00:00Z';
    const bare = await newClient('Solo Il Nome');
    const before = await seen(at);
    expect(before.get(bare)).toEqual({ period: '2028-11', state: 'unknown', items: 0 });
    const soon = [...before].filter(([, p]) => p.state === 'soon').map(([id]) => id);
    expect(soon.length).toBeGreaterThan(1);
    expect((await cover(at)).sort()).toEqual(soon.sort());
    expect((await seen(at)).get(CLIENT)?.state).toBe('queued');
    // un cliente in pausa non riceve lavoro: di lui non si dice niente
    await sql(`update clients set status = 'paused' where id = $1`, [bare]);
    expect((await seen(at)).has(bare)).toBe(false);
    // chi guarda soltanto legge le stesse cose dei clienti che vede
    expect((await seen(at, U.ospite)).get(CLIENT)?.state).toBe('queued');
  });

  it('con una proposta da approvare e poi dal cliente, l’app conta le uscite', async () => {
    const at = '2028-11-02T10:00:00Z';
    await sql(`update job_queue set status = 'succeeded' where status = 'queued'`);
    const uscita = {
      itemRef: 'p01',
      data_ora: '2028-11-12T18:00:00+01:00',
      canali: ['instagram'],
      formato: 'post',
      tema: 'Dietro le quinte',
      caption: 'Vieni a provare.',
    };
    await sql(
      `insert into drafts (workspace_id, client_id, agent_slug, action_id, level, title, payload, status)
       values ($1, $2, $3, 'piano-editoriale', 'draft', 'Piano di novembre', $4, 'pending')`,
      [WS, CLIENT, SOLE, JSON.stringify({ mese: '2028-11', uscite: [uscita] })],
    );
    expect((await seen(at)).get(CLIENT)).toEqual({ period: '2028-11', state: 'approve', items: 1 });
  });

  it('con i lavori a orario accesi il piano non parte due volte', async () => {
    await w.capo.workspaces.updateSettings(WS, { automationsOnSince: '2026-12-01T00:00:00.000Z' });
    const r = await sched('2028-09-20T08:00:30.000Z').tick(WS);
    expect(r.enqueued.map((e) => e.automationId)).not.toContain(AUTO);
    expect(
      (await sched('2028-09-20T08:00:30.000Z').weeklyLoad(WS)).items.map((i) => i.automationId),
    ).not.toContain(AUTO);
    await w.capo.workspaces.updateSettings(WS, { automationsOnSince: null });
  });
});

describe('lancio a mano o da un piano: il piano del mese si crea da solo (decisione 530)', () => {
  it('dal giorno 20 vale il mese dopo (fuso di Roma)', () => {
    expect(defaultSocialPeriod(new Date('2027-03-19T12:00:00Z'))).toBe('2027-03');
    expect(defaultSocialPeriod(new Date('2027-03-19T23:30:00Z'))).toBe('2027-04');
    expect(defaultSocialPeriod(new Date('2027-12-22T12:00:00Z'))).toBe('2028-01');
  });

  const launch = async (now: string, options: Record<string, string> = {}, automationId: string = AUTO) => {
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
      automationId,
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

  it('senza un account Meta il piano si scrive lo stesso; il report, che i dati li legge da lì, no (585)', async () => {
    await sql(`delete from client_accounts where client_id = $1 and service = 'meta-ads'`, [CLIENT]);
    const { input, prompt } = await launch('2027-08-03T10:00:00Z');
    expect(input.options.mese).toBe('2027-08');
    expect(prompt).not.toContain('ads_get_ad_entities');
    const report = await launch('2027-08-03T10:00:00Z', {}, 'wanda-maximoff.report-social').catch((e) => e);
    expect(report).toBeInstanceOf(RunnerRefusal);
    expect(report.code).toBe('meta_account_missing');
  }, 30_000);
});
