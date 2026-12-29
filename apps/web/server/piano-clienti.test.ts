import { DEMO_USER_IDS, defaultSocialPeriod, PILOT_CLIENT_ID, WORKSPACE_IDS } from '@hq/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  type AgentDetail,
  type AutomationsOverview,
  type ClientSocialPlans,
  type ClientSummary,
  DataError,
  type SocialMonthsView,
  type SocialStepResult,
} from '../src/data/types.ts';
import { postAccountsOf } from '../src/lib/piani.ts';
import { createRuntime, type Runtime } from './runtime.ts';
import { BackendService } from './service.ts';

/** Un piano per ogni cliente (decisione 585), visto dall'app: elenco, scheda, interruttore, lancio senza Meta. */
const WS = WORKSPACE_IDS.salesProcess;
const U = DEMO_USER_IDS;
const SOLE = 'wanda-maximoff';
const MESE = defaultSocialPeriod(new Date());

let rt: Runtime;
let capo: BackendService;
let manager: BackendService;
let operatore: BackendService;
let viewer: BackendService;
const call = <T>(s: BackendService, m: string, ...a: unknown[]) => s.call(m, a) as Promise<T>;
const code = (p: Promise<unknown>): Promise<string> =>
  p.then(
    () => 'ok',
    (e) => (e instanceof DataError ? e.code : String(e)),
  );
const create = async (name: string, over: Record<string, unknown> = {}) =>
  (await call<{ client: { id: string } }>(capo, 'createClient', WS, { name, ...over })).client.id;
const inList = async (id: string, s = capo) =>
  (await call<ClientSummary[]>(s, 'listClients', WS)).find((c) => c.client.id === id);
const planOf = async (id: string) => (await inList(id))?.plan;

beforeAll(async () => {
  // nessun computer: ciò che si mette in coda resta lì
  rt = await createRuntime({ dataDir: null, driveDir: null, stateFile: null, llmDelayMs: 0, workers: false });
  capo = new BackendService(rt, U.giovanni);
  manager = new BackendService(rt, U.socio);
  operatore = new BackendService(rt, U.operatore);
  viewer = new BackendService(rt, U.ospite);
}, 60_000);
afterAll(async () => {
  await rt.close();
});

describe('a che punto è il piano di ogni cliente', () => {
  it('nell’elenco e nella scheda si legge lo stesso: chi parte da solo, e a chi mancano i dati', async () => {
    const known = await create('Pasticceria Aurora', { notes: 'Pasticceria con laboratorio a vista.' });
    const bare = await create('Solo Il Nome');
    expect(await planOf(known)).toEqual({ period: MESE, state: 'soon', items: 0 });
    expect(await planOf(bare)).toEqual({ period: MESE, state: 'unknown', items: 0 });
    const view = await call<SocialMonthsView>(capo, 'getSocialMonths', WS, bare);
    expect(view.next).toEqual({ period: MESE, state: 'unknown', items: 0 });
    expect(view.months).toEqual([]);
    expect(await inList(known)).toMatchObject({ canStartPlan: true });
    // chi guarda soltanto lo legge, ma non lo fa partire
    expect(await inList(PILOT_CLIENT_ID, viewer)).toMatchObject({ canStartPlan: false });
  }, 30_000);

  it('Sole spenta si vede; chiesto da una persona va in coda, e lo si dice', async () => {
    const id = await create('Officina Rapida', { notes: 'Officina meccanica, gomme e tagliandi.' });
    await call(capo, 'setClientAgent', WS, id, SOLE, false);
    expect((await planOf(id))?.state).toBe('agent_off');
    await call(capo, 'setClientAgent', WS, id, SOLE, true);
    expect(await call<SocialStepResult>(capo, 'startSocialPlan', WS, id, MESE)).toMatchObject({ ok: true });
    expect((await planOf(id))?.state).toBe('queued');
    const { months } = await call<SocialMonthsView>(capo, 'getSocialMonths', WS, id);
    expect(months).toHaveLength(1);
    expect(months[0]).toMatchObject({ period: MESE, step: 'write', writing: true, waiting: true });
    // preso da un computer: adesso lavora davvero
    await rt.root.db.pg.query(`update public.job_queue set status = 'running' where client_id = $1`, [id]);
    expect((await planOf(id))?.state).toBe('writing');
    const now = await call<SocialMonthsView>(capo, 'getSocialMonths', WS, id);
    expect(now.months[0]).toMatchObject({ writing: true, waiting: false });
  }, 30_000);
});

describe('i piani di tutti i clienti insieme (588)', () => {
  const all = (s: BackendService) => call<ClientSocialPlans[]>(s, 'listSocialPlans', WS);

  it('per ognuno c’è ciò che dice la sua scheda, con i permessi di chi guarda', async () => {
    const id = await create('Sartoria Lina', { notes: 'Sartoria su misura.' });
    await call(capo, 'startSocialPlan', WS, id, MESE);
    for (const s of [capo, manager, operatore, viewer]) {
      const rows = await all(s);
      const listed = await call<ClientSummary[]>(s, 'listClients', WS);
      expect(rows.map((r) => r.client.id).sort()).toEqual(listed.map((c) => c.client.id).sort());
      for (const r of rows) {
        expect(r.social, r.client.name).toEqual(
          await call<SocialMonthsView>(s, 'getSocialMonths', WS, r.client.id),
        );
        expect(r.canTurnOn, r.client.name).toBe(
          listed.find((c) => c.client.id === r.client.id)?.canStartPlan,
        );
      }
    }
    expect((await all(capo)).find((r) => r.client.id === id)?.social.months).toMatchObject([
      { period: MESE, writing: true, waiting: true },
    ]);
  }, 60_000);

  it('dice se Sole è accesa per quel cliente; un cliente archiviato non c’è', async () => {
    const id = await create('Bar Centrale', { notes: 'Bar e colazioni.' });
    const row = async () => (await all(capo)).find((r) => r.client.id === id);
    expect((await row())?.agentsOn).toContain(SOLE);
    await call(capo, 'setClientAgent', WS, id, SOLE, false);
    expect((await row())?.agentsOn).not.toContain(SOLE);
    await rt.root.db.pg.query(`update public.clients set status = 'archived' where id = $1`, [id]);
    expect(await row()).toBeUndefined();
  }, 30_000);

  it('dice su quale Instagram escono i post, appena lo si collega (589)', async () => {
    const id = await create('Gelateria Neve', { website: 'https://gelateria-neve.example' });
    const row = async (s = capo) => (await all(s)).find((r) => r.client.id === id) as ClientSocialPlans;
    expect(postAccountsOf(await row())).toEqual({
      instagram: null,
      facebook: null,
      user: false,
      canConnect: true,
    });
    expect((await row()).client.website).toBe('https://gelateria-neve.example');
    const link = (kind: string, externalId: string, label: string) =>
      call(capo, 'linkClientAccount', WS, id, { service: 'ghl', kind, externalId, label });
    // senza la Location non si collega: il foglio parte da quella
    expect(await code(link('instagram', 'ig_neve', 'gelateria.neve'))).not.toBe('ok');
    await link('location', 'loc_neve', 'Gelateria Neve');
    await link('instagram', 'ig_neve', 'gelateria.neve');
    await link('user', 'utente_neve', 'Utente di prova');
    expect(postAccountsOf(await row())).toMatchObject({ instagram: 'gelateria.neve', user: true });
    // chi guarda soltanto lo legge, ma non lo cambia
    const pilot = (await all(viewer)).find((r) => r.client.id === PILOT_CLIENT_ID) as ClientSocialPlans;
    expect(postAccountsOf(pilot).canConnect).toBe(false);
  }, 30_000);

  it('di un’altra agenzia non si legge niente', async () => {
    expect(await code(call(viewer, 'listSocialPlans', '00000000-0000-4000-8000-00000000dead'))).not.toBe(
      'ok',
    );
  });
});

describe('l’interruttore dell’agenzia', () => {
  const read = (s: BackendService) => call<AutomationsOverview>(s, 'getAutomations', WS);

  it('nasce acceso; lo cambia solo il Capo, e il feed lo racconta una volta', async () => {
    expect((await read(viewer)).clientPlans).toBe(true);
    for (const s of [manager, operatore, viewer])
      expect(await code(call(s, 'setClientPlans', WS, false))).toBe('forbidden');
    const id = await create('Vivaio Verde', { notes: 'Vivaio e giardini.' });
    await rt.userStore(U.giovanni).jobs.enqueue({
      workspaceId: WS,
      kind: 'automation',
      source: 'after_approval',
      clientId: id,
      agentSlug: SOLE,
      automationId: `${SOLE}.piano-editoriale`,
      payload: { trigger: 'client_plans', options: { mese: MESE } },
      dedupeKey: 'prova:piano',
    });
    expect((await planOf(id))?.state).toBe('queued');
    await call(capo, 'setClientPlans', WS, false);
    await call(capo, 'setClientPlans', WS, false);
    expect((await read(manager)).clientPlans).toBe(false);
    expect((await planOf(id))?.state).toBe('by_hand');
    const said = await rt.root.db.pg.query<{ summary: string }>(
      `select summary from public.activity_feed where type = 'automations.toggled'`,
    );
    expect(said.rows).toHaveLength(1);
    expect(said.rows[0]?.summary).toContain('spento «Un piano per ogni cliente» (annullati 1 in attesa)');
    await call(capo, 'setClientPlans', WS, true);
    expect((await planOf(id))?.state).toBe('soon');
  }, 30_000);

  it('il piano non è tra i lavori a orario, e la pagina di Sole lo dice', async () => {
    expect((await read(capo)).items.map((i) => i.automationId)).not.toContain(`${SOLE}.piano-editoriale`);
    const d = await call<AgentDetail>(capo, 'getAgentDetail', WS, SOLE, PILOT_CLIENT_ID);
    expect(d.clientPlansOn).toBe(true);
    expect(d.automations.find((a) => a.automation.id === `${SOLE}.piano-editoriale`)?.nextRunAt).toBeNull();
  }, 30_000);
});

describe('un cliente senza account Meta', () => {
  it('il piano si lancia; il report, che legge da Meta, dice cosa manca', async () => {
    const id = await create('Senza Meta', { notes: 'Libreria indipendente.' });
    const launch = (automationId: string) =>
      call(capo, 'launchAgent', WS, { agentSlug: SOLE, clientId: id, automationId });
    const error = (await launch(`${SOLE}.report-social`).catch((e) => e)) as DataError;
    expect(error.code).toBe('blocked');
    expect(error.message).toContain('Meta');
    await launch(`${SOLE}.piano-editoriale`);
    expect((await planOf(id))?.state).toBe('queued');
    // la sua pagina non si presenta come bloccata: un lavoro da fare c'è
    const d = await call<AgentDetail>(capo, 'getAgentDetail', WS, SOLE, id);
    expect(d.launchBlockers).toEqual([]);
  }, 30_000);
});

describe('un piano è di un cliente solo (586)', () => {
  it('senza cliente non parte, neanche se il lavoro non è indicato', async () => {
    for (const automationId of [`${SOLE}.piano-editoriale`, undefined]) {
      const error = (await call(capo, 'launchAgent', WS, {
        agentSlug: SOLE,
        clientId: null,
        automationId,
        instructions: 'fammi il piano editoriale',
      }).catch((e) => e)) as DataError;
      expect(error.code).toBe('blocked');
      expect(error.message).toContain('scegli prima il cliente');
    }
  }, 30_000);

  it('«il piano di marzo» scritto a parole è il piano di marzo', async () => {
    const id = await create('Mese a parole', { notes: 'Fioraio di quartiere.' });
    const launch = (more: Record<string, unknown>) =>
      call<{ job: { payload: { options: { mese?: string } } } }>(capo, 'launchAgent', WS, {
        agentSlug: SOLE,
        clientId: id,
        automationId: `${SOLE}.piano-editoriale`,
        ...more,
      });
    const march = (await launch({ instructions: 'Fammi il piano editoriale di marzo' })).job.payload.options;
    expect(march.mese).toMatch(/^20\d\d-03$/);
    // la scelta nel menu vince sulle parole
    const chosen = await launch({ instructions: 'come marzo', month: '2027-05' });
    expect(chosen.job.payload.options.mese).toBe('2027-05');
  }, 30_000);

  it('rifiutato in partenza: la pagina del lavoro dice il motivo, non che è sparito', async () => {
    const { job } = await call<{ job: { id: string } }>(capo, 'launchAgent', WS, {
      agentSlug: SOLE,
      clientId: PILOT_CLIENT_ID,
      automationId: `${SOLE}.piano-editoriale`,
      month: '2027-08',
    });
    await rt.root.db.pg.query(
      `update public.job_queue set status = 'succeeded', result = $2::jsonb where id = $1`,
      [job.id, JSON.stringify({ skipped: 'Il piano editoriale di agosto 2027 è stato annullato.' })],
    );
    const error = (await call(capo, 'getRun', WS, `job_${job.id}`).catch((e) => e)) as DataError;
    expect(error.code).toBe('blocked');
    expect(error.message).toContain('agosto 2027');
  }, 30_000);
});
