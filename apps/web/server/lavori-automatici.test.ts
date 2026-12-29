import { DEMO_USER_IDS, type Draft, PILOT_CLIENT_ID, WORKSPACE_IDS } from '@hq/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  AgentDetail,
  AutomationsOverview,
  ClientDetail,
  DraftView,
  StartingDraft,
} from '../src/data/types.ts';
import { DataError } from '../src/data/types.ts';
import { createRuntime, type Runtime } from './runtime.ts';
import { BackendService } from './service.ts';

/** Lavori a orario, lavori che seguono un ok e «Parte da» (decisioni 551 e 552), visti dal servizio dell'app. */

const WS = WORKSPACE_IDS.salesProcess;
const U = DEMO_USER_IDS;

let rt: Runtime;
let capo: BackendService;
let manager: BackendService;
let operatore: BackendService;
let viewer: BackendService;
const call = <T>(s: BackendService, m: string, ...a: unknown[]) => s.call(m, a) as Promise<T>;
const code = async (p: Promise<unknown>): Promise<string> => {
  try {
    await p;
    return 'ok';
  } catch (e) {
    expect(e).toBeInstanceOf(DataError);
    return (e as DataError).code;
  }
};

interface Riga {
  id: string;
  automation_id: string;
  source: string;
  status: string;
  payload: { draftId?: string; sourceDraftId?: string | null };
}
const jobs = async (where: string, params: unknown[]): Promise<Riga[]> =>
  (
    await rt.root.db.pg.query<Riga>(
      `select id, automation_id, source, status, payload from public.job_queue where ${where}`,
      params,
    )
  ).rows;
const feed = async (type: string, like: string): Promise<string[]> =>
  (
    await rt.root.db.pg.query<{ summary: string }>(
      'select summary from public.activity_feed where type = $1 and summary like $2',
      [type, `%${like}%`],
    )
  ).rows.map((r) => r.summary);

const mkDraft = (over: Partial<Draft> = {}): Promise<Draft> =>
  rt.service.drafts.create({
    workspaceId: WS,
    runId: null,
    clientId: PILOT_CLIENT_ID,
    agentSlug: 'stephen-strange',
    actionId: 'email-e-sequenze',
    level: 'draft',
    isPublication: false,
    title: 'Email di benvenuto',
    rationale: '',
    estimatedImpact: null,
    estimatedCostEur: null,
    payload: { oggetto: 'Benvenuta', anteprima: 'Ti aspettiamo' },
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
    ...over,
  } as Parameters<Runtime['service']['drafts']['create']>[0]);
const PACK: Partial<Draft> = {
  agentSlug: 'tony-stark',
  actionId: 'pacchetto-annunci',
  payload: { varianti: [{ id: 'V1', hook: 'Tre mesi a 129 €' }] },
};
const approve = (s: BackendService, id: string) =>
  call<DraftView>(s, 'decideDraft', WS, id, { action: 'approve' });

beforeAll(async () => {
  rt = await createRuntime({ dataDir: null, driveDir: null, stateFile: null, llmDelayMs: 0, pollMs: 20 });
  capo = new BackendService(rt, U.giovanni);
  manager = new BackendService(rt, U.socio);
  operatore = new BackendService(rt, U.operatore);
  viewer = new BackendService(rt, U.ospite);
}, 60_000);
afterAll(async () => {
  await rt.close();
});

describe('interruttore dei lavori a orario', () => {
  const read = (s: BackendService) => call<AutomationsOverview>(s, 'getAutomations', WS);

  it('nasce spento; tutti vedono quanto lavoro sarebbe, solo il Capo lo può accendere', async () => {
    const o = await read(capo);
    expect(o.onSince).toBeNull();
    expect(o.canManage).toBe(true);
    expect(o.items.length).toBeGreaterThan(0);
    expect(o.perWeek).toBeGreaterThan(0);
    expect(o.items.every((i) => i.when !== '' && i.perWeek > 0 && i.clients > 0)).toBe(true);
    for (const s of [manager, operatore, viewer]) {
      const seen = await read(s);
      expect(seen.canManage).toBe(false);
      expect(seen.perWeek).toBe(o.perWeek);
      expect(await code(call(s, 'setAutomations', WS, true))).toBe('forbidden');
    }
    expect((await read(capo)).onSince).toBeNull();
  }, 30_000);

  it('acceso: l’ora la dà il server, il feed lo racconta, riaccendere non la sposta', async () => {
    const before = Date.now();
    await call(capo, 'setAutomations', WS, true);
    const { onSince } = await read(viewer);
    expect(new Date(onSince as string).getTime()).toBeGreaterThanOrEqual(before);
    expect(await feed('automations.toggled', 'acceso i lavori a orario')).toHaveLength(1);
    await call(capo, 'setAutomations', WS, true);
    expect((await read(capo)).onSince).toBe(onSince);
    expect(await feed('automations.toggled', 'acceso i lavori a orario')).toHaveLength(1);
  }, 30_000);

  it('la pagina dell’agente e quella del cliente dicono se partono e quando', async () => {
    const agent = await call<AgentDetail>(capo, 'getAgentDetail', WS, 'wanda-maximoff', PILOT_CLIENT_ID);
    expect(agent.automationsOn).toBe(true);
    // il piano editoriale ha il suo interruttore (585): si guarda il report
    const next = agent.automations.find((a) => a.automation.id === 'wanda-maximoff.report-social')?.nextRunAt;
    expect(new Date(next as string).getTime()).toBeGreaterThan(Date.now());
    const slug = (await rt.service.clients.get(PILOT_CLIENT_ID))?.slug as string;
    expect((await call<ClientDetail>(capo, 'getClientDetail', WS, slug)).automationsOn).toBe(true);
  }, 30_000);

  it('spento: annulla solo i lavori a orario in attesa e la prossima volta non c’è più', async () => {
    const later = new Date(Date.now() + 3_600_000).toISOString();
    const queue = (source: 'schedule' | 'after_approval', key: string) =>
      rt.userStore(U.giovanni).jobs.enqueue({
        workspaceId: WS,
        kind: 'automation',
        source: source as 'schedule',
        clientId: PILOT_CLIENT_ID,
        agentSlug: 'wanda-maximoff',
        automationId: 'wanda-maximoff.piano-editoriale',
        runAt: later,
        dedupeKey: key,
      });
    const timed = await queue('schedule', 'prova:orario');
    const followed = await queue('after_approval', 'prova:ok');
    await call(capo, 'setAutomations', WS, false);
    const status = async (id: string | undefined) => (await jobs('id = $1', [id]))[0]?.status;
    expect(await status(timed?.id)).toBe('cancelled');
    expect(await status(followed?.id)).toBe('queued');
    expect(await feed('automations.toggled', 'annullati 1 in attesa')).toHaveLength(1);
    const agent = await call<AgentDetail>(capo, 'getAgentDetail', WS, 'wanda-maximoff', PILOT_CLIENT_ID);
    expect(agent.automationsOn).toBe(false);
    expect(agent.automations.every((a) => a.nextRunAt === null)).toBe(true);
    // quello che fa il computer per conto suo ha sempre un orario
    const bit = await call<AgentDetail>(capo, 'getAgentDetail', WS, 'victor-stone', null);
    expect(bit.automations.find((a) => a.automation.builtin)?.nextRunAt).toBeTruthy();
  }, 30_000);
});

describe('ciò che parte da solo dopo un ok', () => {
  const after = (draftId: string) => jobs(`payload ->> 'draftId' = $1`, [draftId]);

  it('la scheda lo dice prima, l’ok lo mette in coda e il feed lo racconta', async () => {
    await call(capo, 'setClientAgent', WS, PILOT_CLIENT_ID, 'giovanni', true);
    const d = await mkDraft();
    const view = (await call<DraftView[]>(capo, 'listDrafts', WS)).find((v) => v.draft.id === d.id);
    expect(view?.followUps?.map((f) => f.automationId)).toEqual(['giovanni.montaggio-email']);
    expect(await after(d.id)).toEqual([]);
    await approve(capo, d.id);
    expect(await after(d.id)).toMatchObject([
      { automation_id: 'giovanni.montaggio-email', source: 'after_approval' },
    ]);
    expect(await feed('automation.queued', '«Email di benvenuto»')).toHaveLength(1);
    // una volta sola: la seconda decisione è rifiutata e in coda non arriva altro
    expect(await code(approve(capo, d.id))).toBe('conflict');
    expect(await after(d.id)).toHaveLength(1);
  }, 30_000);

  it('vale anche per la sola landing, e con un rifiuto non parte niente', async () => {
    const landing = await mkDraft({ actionId: 'landing-page', title: 'Landing di gennaio' });
    await approve(manager, landing.id);
    expect((await after(landing.id)).map((j) => j.automation_id)).toEqual(['giovanni.montaggio-funnel']);
    const no = await mkDraft({ actionId: 'landing-page', title: 'Landing da rifare' });
    await call(capo, 'decideDraft', WS, no.id, { action: 'reject', reason: 'Troppo lunga.' });
    expect(await after(no.id)).toEqual([]);
  }, 30_000);

  it('senza la Location di GoHighLevel non va in coda: lo dicono la scheda e il feed', async () => {
    const { client } = await call<{ client: { id: string } }>(capo, 'createClient', WS, {
      name: 'Senza Location Demo',
    });
    for (const slug of ['giovanni', 'stephen-strange'])
      await call(capo, 'setClientAgent', WS, client.id, slug, true);
    const d = await mkDraft({ clientId: client.id, title: 'Email senza Location' });
    const view = (await call<DraftView[]>(capo, 'listDrafts', WS)).find((v) => v.draft.id === d.id);
    expect(view?.followUps).toMatchObject([{ automationId: 'giovanni.montaggio-email', missing: 'ghl' }]);
    await approve(capo, d.id);
    expect(await after(d.id)).toEqual([]);
    const [line] = await feed('automation.not_started', '«Email senza Location»');
    expect(line).toContain('la Location di GoHighLevel');
  }, 30_000);
});

describe('«Parte da» nel foglio Lancia', () => {
  const starting = async (automationId: string): Promise<StartingDraft[] | undefined> =>
    (await call<AgentDetail>(capo, 'getAgentDetail', WS, 'tony-stark', PILOT_CLIENT_ID)).automations.find(
      (a) => a.automation.id === automationId,
    )?.startingDrafts;
  const launch = (sourceDraftId?: string | null) =>
    call<{ job: { id: string; payload: { sourceDraftId?: string | null } } }>(capo, 'launchAgent', WS, {
      agentSlug: 'tony-stark',
      clientId: PILOT_CLIENT_ID,
      automationId: 'tony-stark.creativita-statiche',
      ...(sourceDraftId === undefined ? {} : { sourceDraftId }),
    });

  it('propone solo le bozze approvate giuste, la più recente per prima', async () => {
    await call(capo, 'setClientAgent', WS, PILOT_CLIENT_ID, 'tony-stark', true);
    const pack = (title: string, over: Partial<Draft> = {}) => mkDraft({ ...PACK, title, ...over });
    const already = (await starting('tony-stark.creativita-statiche'))?.length ?? 0;
    const first = await pack('Pacchetto di dicembre');
    const second = await pack('Pacchetto di gennaio');
    await pack('Pacchetto ancora da decidere');
    await approve(capo, first.id);
    await approve(capo, second.id);
    const seen = await starting('tony-stark.creativita-statiche');
    expect(seen).toHaveLength(already + 2);
    expect(seen?.slice(0, 2).map((s) => s.title)).toEqual(['Pacchetto di gennaio', 'Pacchetto di dicembre']);
    // un lavoro che non parte da niente non mostra il campo
    expect(await starting('tony-stark.pacchetto-annunci')).toBeUndefined();

    expect((await launch(first.id)).job.payload.sourceDraftId).toBe(first.id);
    expect((await launch(null)).job.payload.sourceDraftId).toBeNull();
    expect((await launch()).job.payload).not.toHaveProperty('sourceDraftId');
  }, 30_000);

  it('una bozza sbagliata si rifiuta: di un altro lavoro, di un altro cliente, non approvata', async () => {
    const email = await mkDraft({ title: 'Email che non c’entra' });
    await approve(capo, email.id);
    const pending = await mkDraft({ ...PACK, title: 'In attesa' });
    const { client } = await call<{ client: { id: string } }>(capo, 'createClient', WS, {
      name: 'Altro Demo',
    });
    const other = await mkDraft({ ...PACK, title: 'Di un altro cliente', clientId: client.id });
    await approve(capo, other.id);
    for (const d of [email, pending, other]) expect(await code(launch(d.id)), d.title).toBe('invalid');
  }, 30_000);
});

describe('una spesa vecchia, senza i prompt delle immagini', () => {
  it('nessuno può generarla da solo: l’app dice che va fatta a mano, nella demo come in produzione', async () => {
    const d = await mkDraft({
      agentSlug: 'tony-stark',
      actionId: 'creativita-statiche',
      level: 'spend',
      title: 'Immagini di gennaio',
      estimatedCostEur: 0.2,
    });
    const real = new BackendService(
      Object.create(rt, { simulated: { value: false } }) as Runtime,
      U.giovanni,
    );
    const mode = async (s: BackendService) =>
      (await call<DraftView[]>(s, 'listDrafts', WS)).find((v) => v.draft.id === d.id)?.executionMode;
    expect(await mode(capo)).toBe('manual');
    expect(await mode(real)).toBe('manual');
  }, 30_000);
});
