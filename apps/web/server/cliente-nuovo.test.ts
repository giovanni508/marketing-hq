import { DEMO_USER_IDS, type Draft, PILOT_CLIENT_ID, WORKSPACE_IDS } from '@hq/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AgentDetail, DataError, DraftView } from '../src/data/types.ts';
import { createClientFlow, type GestioneEnv } from './gestione.ts';
import { createRuntime, type Runtime } from './runtime.ts';
import { BackendService } from './service.ts';

/**
 * I buchi trovati con il cliente immaginario, a livello server (decisioni 530-534): profilo e offerte del cliente,
 * opzioni per cliente, piano editoriale lanciato dall'app, via libera agli SMS con il costo visto.
 */
const WS = WORKSPACE_IDS.salesProcess;
const U = DEMO_USER_IDS;

let rt: Runtime;
let capo: BackendService;
let operatore: BackendService;
const call = <T>(s: BackendService, m: string, ...a: unknown[]) => s.call(m, a) as Promise<T>;
const code = async (p: Promise<unknown>) => ((await p.catch((e) => e)) as DataError).code;
const jobPayload = async (where: string, params: unknown[]) =>
  (
    await rt.root.db.pg.query<{ payload: Record<string, unknown> }>(
      `select payload from public.job_queue where ${where} order by created_at desc limit 1`,
      params,
    )
  ).rows[0]?.payload;

beforeAll(async () => {
  rt = await createRuntime({ dataDir: null, driveDir: null, stateFile: null, llmDelayMs: 0, workers: false });
  capo = new BackendService(rt, U.giovanni);
  operatore = new BackendService(rt, U.operatore);
}, 60_000);
afterAll(async () => {
  await rt.close();
});

describe('profilo del cliente', () => {
  const patch = {
    brandVoice: 'Diretto, dà del tu',
    services: ['Pilates reformer'],
    priceList: { mensile: '79 €' },
    competitors: [{ name: 'Rivale', website: 'https://rivale.example' }],
    offers: [{ title: 'Prova e primo mese', price: '69 €', endsOn: '2027-01-31' }],
  };

  it('il Capo lo scrive, si rilegge e resta nel feed; l’Operatore lo vede e non lo cambia', async () => {
    const saved = await call<Record<string, unknown>>(
      capo,
      'updateClientProfile',
      WS,
      PILOT_CLIENT_ID,
      patch,
    );
    expect(saved).toMatchObject({ brandVoice: patch.brandVoice, services: patch.services, canEdit: true });
    expect(saved.offers).toEqual([{ ...patch.offers[0], details: null }]);
    expect(await call(operatore, 'getClientProfile', WS, PILOT_CLIENT_ID)).toMatchObject({ canEdit: false });
    expect(await code(call(operatore, 'updateClientProfile', WS, PILOT_CLIENT_ID, patch))).toBe('forbidden');
    expect(
      await code(call(capo, 'updateClientProfile', WS, PILOT_CLIENT_ID, { brandVoice: 'x'.repeat(4001) })),
    ).toBe('invalid');
    const feed = await rt.root.db.pg.query<{ summary: string }>(
      `select summary from public.activity_feed where type = 'client.profile_updated'`,
    );
    expect(feed.rows).toHaveLength(1);
    expect(feed.rows[0]?.summary).toContain('offerte');
  }, 30_000);

  it('si può indicare già alla creazione del cliente', async () => {
    const r = await call<{ client: { id: string } }>(capo, 'createClient', WS, {
      name: 'Studio Vertice Demo',
      profile: patch,
    });
    expect(await call(capo, 'getClientProfile', WS, r.client.id)).toMatchObject({
      services: patch.services,
      competitors: patch.competitors,
      offers: [expect.objectContaining({ title: 'Prova e primo mese' })],
    });
  }, 30_000);

  it('se il profilo non si salva il cliente c’è lo stesso, e la risposta lo dice', async () => {
    const env: GestioneEnv = {
      store: rt.userStore(U.giovanni),
      gw: {
        update: async () => {
          throw new Error('rete caduta');
        },
      } as unknown as GestioneEnv['gw'],
      userId: U.giovanni,
      ctx: { role: 'capo', members: [], assignments: [] },
      drive: {
        resolve: async () => ({ id: 'x', url: 'x' }),
        rpcSavesLink: true,
        ensureStructure: async () => 'done',
      },
    };
    const r = await createClientFlow(env, WS, { name: 'Profilo Perso Demo', profile: patch });
    expect(r.profile).toBe('failed');
    expect(r.enabledAgents.length).toBeGreaterThan(0);
    // riprovare la creazione farebbe un doppione: c'è già
    expect((await rt.userStore(U.giovanni).clients.list(WS)).map((x) => x.name)).toContain(
      'Profilo Perso Demo',
    );
  }, 30_000);
});

describe('opzioni per cliente', () => {
  it('l’offerta di un cliente non finisce nel lavoro di un altro', async () => {
    const other = await call<{ client: { id: string } }>(capo, 'createClient', WS, { name: 'Altro Demo' });
    await call(capo, 'saveAgentOptions', WS, 'clark-kent', { firma: 'Firma agenzia' });
    await call(capo, 'saveAgentOptions', WS, 'clark-kent', { firma: 'Firma del pilota' }, PILOT_CLIENT_ID);
    const values = async (clientId: string | null) =>
      (await call<AgentDetail>(capo, 'getAgentDetail', WS, 'clark-kent', clientId)).optionValues.firma;
    expect(await values(PILOT_CLIENT_ID)).toBe('Firma del pilota');
    expect(await values(other.client.id)).toBe('Firma agenzia');
    expect(await values(null)).toBe('Firma agenzia');

    await call(capo, 'launchAgent', WS, {
      agentSlug: 'clark-kent',
      clientId: PILOT_CLIENT_ID,
      automationId: 'clark-kent.risposta-recensioni',
    });
    const payload = await jobPayload('client_id = $1 and agent_slug = $2', [PILOT_CLIENT_ID, 'clark-kent']);
    expect(payload?.options).toMatchObject({ firma: 'Firma del pilota' });
  }, 30_000);
});

describe('cliente senza ad account', () => {
  it('un agente che lavora su Meta non si lancia: il motivo si legge subito e in coda non va niente', async () => {
    const r = await call<{ client: { id: string } }>(capo, 'createClient', WS, { name: 'Senza Meta Demo' });
    await call(capo, 'setClientAgent', WS, r.client.id, 'tony-stark', true);
    const error = (await call(capo, 'launchAgent', WS, {
      agentSlug: 'tony-stark',
      clientId: r.client.id,
    }).catch((e) => e)) as DataError;
    expect(error.code).toBe('blocked');
    expect(error.message).toContain('ad account');
    expect(await jobPayload('client_id = $1', [r.client.id])).toBeUndefined();
  }, 30_000);
});

describe('piano editoriale dall’app', () => {
  it('il mese scelto a mano arriva al lavoro', async () => {
    await call(capo, 'setClientAgent', WS, PILOT_CLIENT_ID, 'wanda-maximoff', true);
    await call(capo, 'launchAgent', WS, {
      agentSlug: 'wanda-maximoff',
      clientId: PILOT_CLIENT_ID,
      automationId: 'wanda-maximoff.piano-editoriale',
      month: '2027-03',
    });
    const payload = await jobPayload('agent_slug = $1', ['wanda-maximoff']);
    expect(payload?.options).toMatchObject({ mese: '2027-03' });
  }, 30_000);
});

describe('via libera a un SMS (esecuzione vera)', () => {
  const payload = (testo: string, mcp = true) => ({
    contactId: 'c_demo_118',
    testo,
    controlli: { consenso_sms: 'sì (GHL)', dnd: 'no', ultima_richiesta_90gg: 'nessuna' },
    ...(mcp
      ? {
          mcp: {
            operationId: 'send-a-new-message',
            params: { body: { type: 'SMS', contactId: 'c_demo_118', message: testo } },
          },
        }
      : {}),
  });
  const sms = (contenuto: Draft['payload'] = payload('Ciao Giulia')): Promise<Draft> =>
    rt.userStore(U.operatore).drafts.create({
      workspaceId: WS,
      runId: null,
      clientId: PILOT_CLIENT_ID,
      agentSlug: 'clark-kent',
      actionId: 'richiesta-recensione',
      level: 'action',
      isPublication: false,
      title: 'Richiesta di recensione a Giulia',
      rationale: '',
      estimatedImpact: null,
      estimatedCostEur: null,
      payload: contenuto,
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
  const seen = async (id: string) =>
    (await call<DraftView[]>(capo, 'listDrafts', WS)).find((v) => v.draft.id === id);
  const execution = (id: string) => jobPayload(`payload ->> 'approvedDraftId' = $1`, [id]);
  // il servizio com'è in produzione: l'esecuzione va in coda invece di essere simulata
  const real = (userId: string) =>
    new BackendService(Object.create(rt, { simulated: { value: false } }) as Runtime, userId);

  it('il Capo vede la stima, conferma e il lavoro porta la sua conferma di spesa', async () => {
    const d = await sms();
    const view = await seen(d.id);
    expect(view?.messageCost?.segments).toBe(1);
    expect(view?.spend?.mode).toBe('confirm');
    expect(view?.spend?.reasons[0]).toContain('SMS');

    // senza aver confermato il costo, o da un Manager, la bozza resta in attesa
    expect(await code(call(real(U.giovanni), 'decideDraft', WS, d.id, { action: 'approve' }))).toBe(
      'conflict',
    );
    expect(
      await code(
        call(real(U.socio), 'decideDraft', WS, d.id, {
          action: 'approve',
          confirmCost: view?.messageCost,
        }),
      ),
    ).toBe('forbidden');
    expect((await rt.service.drafts.get(d.id))?.status).toBe('pending');

    await call(real(U.giovanni), 'decideDraft', WS, d.id, {
      action: 'approve',
      confirmCost: view?.messageCost,
    });
    expect((await execution(d.id))?.spendConfirmedBy).toBe(U.giovanni);
  }, 30_000);

  it('se intanto la bozza è cambiata e costa di più, la conferma di prima non vale', async () => {
    const lungo = payload(`Ciao Giulia, ${'grazie di essere venuta. '.repeat(9)}`);
    const d = await sms(lungo);
    const cost = (await seen(d.id))?.messageCost;
    expect(cost?.segments).toBe(2);
    const stale = { segments: 1, eur: cost?.eur == null ? null : cost.eur / 2 };
    const e = (await call(real(U.giovanni), 'decideDraft', WS, d.id, {
      action: 'approve',
      confirmCost: stale,
    }).catch((x) => x)) as DataError;
    expect(e.code).toBe('conflict');
    expect(e.message).toContain('2 segmenti');
    // un «sì» senza dire a quale costo non basta più
    expect(
      await code(call(real(U.giovanni), 'decideDraft', WS, d.id, { action: 'approve', confirmCost: true })),
    ).toBe('invalid');
    expect((await rt.service.drafts.get(d.id))?.status).toBe('pending');
    expect(await execution(d.id)).toBeUndefined();
  }, 30_000);

  it('«modifica e approva» conta il testo nuovo: se costa di più si salva, si vede il costo e poi si approva', async () => {
    const d = await sms();
    const before = (await seen(d.id))?.messageCost;
    const nuovo = payload(`Ciao Giulia, ${'grazie di essere venuta. '.repeat(9)}`);
    const e = (await call(real(U.giovanni), 'decideDraft', WS, d.id, {
      action: 'edit',
      payload: nuovo,
      confirmCost: before,
    }).catch((x) => x)) as DataError;
    expect(e.code).toBe('conflict');
    expect(e.message).toMatch(/2 segmenti.*Salva la modifica/);
    expect((await rt.service.drafts.get(d.id))?.payload).toEqual(d.payload);

    await call(capo, 'updateDraftPayload', WS, d.id, nuovo);
    const after = (await seen(d.id))?.messageCost;
    expect(after?.segments).toBe(2);
    await call(real(U.giovanni), 'decideDraft', WS, d.id, { action: 'approve', confirmCost: after });
    expect((await execution(d.id))?.spendConfirmedBy).toBe(U.giovanni);
  }, 30_000);

  it('una modifica che aggiunge l’invio a una bozza manuale non resta approvata senza partire', async () => {
    const d = await sms(payload('Ciao Giulia', false));
    expect((await seen(d.id))?.messageCost).toBeNull();
    const conInvio = payload('Ciao Giulia');
    expect(
      await code(call(real(U.giovanni), 'decideDraft', WS, d.id, { action: 'edit', payload: conInvio })),
    ).toBe('conflict');
    // il costo lo ha già confermato chi sa quanto costa un segmento: la bozza parte
    const unit = (await seen((await sms()).id))?.messageCost;
    await call(real(U.giovanni), 'decideDraft', WS, d.id, {
      action: 'edit',
      payload: conInvio,
      confirmCost: unit,
    });
    expect((await execution(d.id))?.spendConfirmedBy).toBe(U.giovanni);
  }, 30_000);
});
