import {
  DEMO_USER_IDS,
  type Draft,
  PILOT_CLIENT_ID,
  updateDraftPayload as updateDraftPayloadCore,
  WORKSPACE_IDS,
} from '@hq/core';
import { f } from '@hq/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DataError, type DraftView } from '../src/data/types.ts';
import { Hub } from './hub.ts';
import { createRuntime, observeStore, type Runtime } from './runtime.ts';
import { BackendService } from './service.ts';

const WS = WORKSPACE_IDS.salesProcess;
const GV = WORKSPACE_IDS.giovanni;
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

describe('salva bozza e ordini a Zeno (livello server)', () => {
  let rt: Runtime;
  let capo: BackendService;
  let manager: BackendService;
  let operatore: BackendService;
  let viewer: BackendService;
  const call = <T>(s: BackendService, m: string, ...a: unknown[]) => s.call(m, a) as Promise<T>;

  const sms = (testo: string, message: string) => ({
    contactId: 'c_demo_118',
    testo,
    controlli: { consenso_sms: 'sì (GHL)', dnd: 'no', ultima_richiesta_90gg: 'nessuna' },
    mcp: {
      operationId: 'send-a-new-message',
      params: { body: { type: 'SMS', contactId: 'c_demo_118', message } },
    },
  });
  const mkDraft = (workspaceId: string, clientId: string | null, testo: string): Promise<Draft> =>
    rt.userStore(U.operatore).drafts.create({
      workspaceId,
      runId: null,
      clientId,
      agentSlug: 'clark-kent',
      actionId: 'richiesta-recensione',
      level: 'action',
      isPublication: false,
      title: 'Richiesta di recensione a Giulia',
      rationale: '',
      estimatedImpact: null,
      estimatedCostEur: null,
      payload: sms(testo, testo),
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

  const testoOf = async (id: string) =>
    ((await rt.service.drafts.get(id))?.payload as { testo?: string } | undefined)?.testo;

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

  it('updateDraftPayload: salva senza approvare, tiene il lock e il diff come segnale', async () => {
    const d = await mkDraft(WS, PILOT_CLIENT_ID, 'Ciao Giulia');
    const saved = await call<DraftView>(
      manager,
      'updateDraftPayload',
      WS,
      d.id,
      sms('Ciao Giulia, grazie!', 'Ciao Giulia, grazie!'),
    );
    expect(saved.draft.status).toBe('pending');
    expect((saved.draft.payload as { testo: string }).testo).toBe('Ciao Giulia, grazie!');
    expect((saved.draft.originalPayload as { testo: string }).testo).toBe('Ciao Giulia');
    expect(saved.draft.diff).toBeTruthy();
    // chi salva sta modificando: il lock è suo e resta (si rinnova, non si rilascia)
    const row = await rt.service.drafts.get(d.id);
    expect(row?.lockedBy).toBe(U.socio);
    const until1 = new Date(row?.lockedUntil as string).getTime();
    await call(manager, 'updateDraftPayload', WS, d.id, sms('Ciao Giulia!', 'Ciao Giulia!'));
    const again = await rt.service.drafts.get(d.id);
    expect(again?.lockedBy).toBe(U.socio);
    expect(new Date(again?.lockedUntil as string).getTime()).toBeGreaterThanOrEqual(until1);
    // l'originale dell'agente resta quello della prima versione
    expect(((again?.originalPayload ?? {}) as { testo?: string }).testo).toBe('Ciao Giulia');
  }, 30_000);

  it('updateDraftPayload: Viewer e Operatore non salvano, nemmeno una bozza che vedono', async () => {
    const d = await mkDraft(WS, PILOT_CLIENT_ID, 'Ciao Marco');
    for (const who of [viewer, operatore]) {
      const e = await rejects(call(who, 'updateDraftPayload', WS, d.id, sms('Ciao!', 'Ciao!')));
      expect(e.code).toBe('forbidden');
    }
    expect(await testoOf(d.id)).toBe('Ciao Marco');
  }, 30_000);

  it('updateDraftPayload: un altro workspace non si tocca (né da chi non ne fa parte né con un id altrui)', async () => {
    const other = await rt.service.drafts.create({
      workspaceId: GV,
      runId: null,
      clientId: null,
      agentSlug: 'clark-kent',
      actionId: 'richiesta-recensione',
      level: 'action',
      isPublication: false,
      title: 'Bozza del workspace personale',
      rationale: '',
      estimatedImpact: null,
      estimatedCostEur: null,
      payload: sms('Bozza del workspace personale', 'Bozza del workspace personale'),
      originalPayload: null,
      diff: null,
      status: 'pending',
      decisionReason: null,
      createdBy: null,
      executedAt: null,
      executionResult: null,
      driveLinks: [],
      lockedBy: null,
      lockedUntil: null,
    });
    // l'Operatore non fa parte del workspace del Capo
    expect((await rejects(call(operatore, 'updateDraftPayload', GV, other.id, sms('x', 'x')))).code).toBe(
      'forbidden',
    );
    // il Capo è in entrambi: con l'id di quella bozza ma il workspace sbagliato, per lui non esiste
    expect((await rejects(call(capo, 'updateDraftPayload', WS, other.id, sms('x', 'x')))).code).toBe(
      'not_found',
    );
    expect(await testoOf(other.id)).toBe('Bozza del workspace personale');
  }, 30_000);

  it('updateDraftPayload: il lock di un altro blocca; la modifica incoerente o su bozza decisa è rifiutata', async () => {
    const d = await mkDraft(WS, PILOT_CLIENT_ID, 'Ciao Sara');
    await call(capo, 'lockDraft', WS, d.id, true);
    const blocked = await rejects(
      call(manager, 'updateDraftPayload', WS, d.id, sms('Ciao Sara, grazie', 'Ciao Sara, grazie')),
    );
    expect(blocked.code).toBe('conflict');
    expect(blocked.message).toMatch(/Giovanni sta modificando/);
    expect(await testoOf(d.id)).toBe('Ciao Sara');
    // chi riscrive a mano anche la chiamata deve scriverci lo stesso testo
    const incoherent = await rejects(
      call(capo, 'updateDraftPayload', WS, d.id, sms('Ciao Sara, grazie', 'Ciao Sara, a presto')),
    );
    expect(incoherent.code).toBe('invalid');
    // un campo svuotato non si salva: partirebbe un messaggio vuoto
    expect(
      (await rejects(call(capo, 'updateDraftPayload', WS, d.id, sms(' ', 'Ciao Sara')))).message,
    ).toMatch(/«Testo» è vuoto/);
    // contenuto che non rispetta lo schema dell'azione
    expect((await rejects(call(capo, 'updateDraftPayload', WS, d.id, { testo: 'solo testo' }))).code).toBe(
      'invalid',
    );
    // argomenti malformati: validati prima di arrivare allo store
    expect((await rejects(capo.call('updateDraftPayload', [WS, 'non-un-uuid', {}]))).code).toBe('invalid');
    // la data attesa è una data ISO: testo libero non arriva al database (prima: errore di sintassi di Postgres)
    const badTs = await rejects(capo.call('updateDraftPayload', [WS, d.id, sms('Ciao!', 'Ciao!'), 'ieri']));
    expect(badTs.code).toBe('invalid');
    expect(badTs.message).toMatch(/argomento 3/);
    // una data vecchia è un conflitto ("cambiata nel frattempo"), non una sovrascrittura
    const stale = await rejects(
      capo.call('updateDraftPayload', [WS, d.id, sms('Ciao!', 'Ciao!'), '2020-01-01T00:00:00.000Z']),
    );
    expect(stale.code).toBe('conflict');
    expect(await testoOf(d.id)).toBe('Ciao Sara');
    // rilasciato il lock, l'altro può salvare; una bozza decisa non si modifica più
    await call(capo, 'lockDraft', WS, d.id, false);
    // cambiato solo il testo che si legge: la chiamata che partirà lo segue (decisione 544)
    await call(manager, 'updateDraftPayload', WS, d.id, sms('Ciao Sara, grazie', 'Ciao Sara'));
    expect((await rt.service.drafts.get(d.id))?.payload).toEqual(
      sms('Ciao Sara, grazie', 'Ciao Sara, grazie'),
    );
    await call(manager, 'lockDraft', WS, d.id, false);
    const approved = await call<DraftView>(capo, 'decideDraft', WS, d.id, { action: 'approve' });
    expect(['approved', 'executed']).toContain(approved.draft.status);
    expect((await rejects(call(manager, 'updateDraftPayload', WS, d.id, sms('Ciao!', 'Ciao!')))).code).toBe(
      'conflict',
    );
    // la versione salvata è quella approvata, e conta come modifica per Alfred
    const fb = await rt.gateway(null).select('feedback', { where: [f.eq('draft_id', d.id)] });
    expect(fb.map((x) => x.type)).toContain('edited');
  }, 30_000);

  it('orderToFury: senza cliente è un piano di workspace (decisione 133); il Viewer non ordina', async () => {
    const jobs = async () =>
      (await rt.gateway(null).select('job_queue', { where: [f.eq('workspace_id', WS)] })).length;
    const before = await jobs();
    const r = await call<{ reply: string; launch: unknown }>(capo, 'orderToFury', WS, {
      text: 'prepara un piano per gennaio',
      clientId: null,
    });
    expect(r.reply).toMatch(/piano di workspace/);
    expect(r.launch).not.toBeNull();
    expect(await jobs()).toBe(before + 1);
    expect(
      (await rejects(call(viewer, 'orderToFury', WS, { text: 'ciao', clientId: PILOT_CLIENT_ID }))).code,
    ).toBe('forbidden');
  }, 30_000);

  it('orderToFury: Zeno spento per il cliente lo dice; acceso, il lancio porta il cliente', async () => {
    await call(capo, 'setClientAgent', WS, PILOT_CLIENT_ID, 'nick-fury', false);
    const off = await call<{ reply: string; launch: unknown }>(capo, 'orderToFury', WS, {
      text: 'prepara un piano per gennaio',
      clientId: PILOT_CLIENT_ID,
    });
    expect(off.launch).toBeNull();
    expect(off.reply).toMatch(/Zeno \(Nick Fury\) è spento per/);
    await call(capo, 'setClientAgent', WS, PILOT_CLIENT_ID, 'nick-fury', true);
    const on = await call<{
      reply: string;
      launch: { job: { clientId: string | null; agentSlug: string } } | null;
    }>(capo, 'orderToFury', WS, { text: 'prepara un piano per gennaio', clientId: PILOT_CLIENT_ID });
    expect(on.launch?.job.agentSlug).toBe('nick-fury');
    expect(on.launch?.job.clientId).toBe(PILOT_CLIENT_ID);
  }, 30_000);

  it('orderToFury: con Zeno spento la proposta "accendi" c\'è solo per chi può accendere (Capo, Manager assegnato)', async () => {
    type R = {
      reply: string;
      launch: unknown;
      offer?: { kind: string; clientId: string; clientName: string };
    };
    const order = { text: 'prepara un piano per gennaio', clientId: PILOT_CLIENT_ID };
    await call(capo, 'setClientAgent', WS, PILOT_CLIENT_ID, 'nick-fury', false);
    const c = await call<R>(capo, 'orderToFury', WS, order);
    expect(c.launch).toBeNull();
    expect(c.offer).toMatchObject({ kind: 'enable_zeno', clientId: PILOT_CLIENT_ID });
    expect(c.offer?.clientName).toBeTruthy();
    const m = await call<R>(manager, 'orderToFury', WS, order);
    expect(m.offer?.kind).toBe('enable_zeno');
    const o = await call<R>(operatore, 'orderToFury', WS, order);
    expect(o.launch).toBeNull();
    expect(o.reply).toMatch(/è spento per/);
    expect(o.offer).toBeUndefined();
    // la regola non cambia: l'Operatore non accende (lo vieta il DB), e Zeno resta spento
    await rejects(call(operatore, 'setClientAgent', WS, PILOT_CLIENT_ID, 'nick-fury', true));
    expect((await call<R>(capo, 'orderToFury', WS, order)).launch).toBeNull();
    // accendendo con la proposta e rimandando, l'ordine parte
    await call(manager, 'setClientAgent', WS, PILOT_CLIENT_ID, 'nick-fury', true);
    const on = await call<R>(manager, 'orderToFury', WS, order);
    expect(on.launch).not.toBeNull();
    expect(on.offer).toBeUndefined();
  }, 30_000);

  it('updateDraftPayload: spese e pubblicazioni le salva solo il Capo (anche nel DB, non solo nella UI)', async () => {
    // spese: il Manager non salva (le approva solo il Capo)
    const spend = await rt.service.drafts.create({
      ...(await mkDraft(WS, PILOT_CLIENT_ID, 'x')),
      agentSlug: 'tony-stark',
      actionId: 'creativita-statiche',
      level: 'spend',
    } as never);
    expect((await rejects(call(manager, 'updateDraftPayload', WS, spend.id, { a: 1 }))).code).toBe(
      'forbidden',
    );
    // pubblicazioni: il Manager non salva né dal server né passando dal core con la sua identità (lo ferma il DB)
    const pub = await rt.service.drafts.create({
      ...(await mkDraft(WS, PILOT_CLIENT_ID, 'Ciao Anna')),
      isPublication: true,
    } as never);
    expect((await rejects(call(manager, 'updateDraftPayload', WS, pub.id, sms('Ciao!', 'Ciao!')))).code).toBe(
      'forbidden',
    );
    await expect(
      updateDraftPayloadCore(
        { store: rt.userStore(U.socio), agents: rt.registry },
        pub.id,
        sms('Ciao!', 'Ciao!'),
      ),
    ).rejects.toThrow(/solo il Capo/);
    expect(await testoOf(pub.id)).toBe('Ciao Anna');
  }, 30_000);

  it('updateSettings: la proprietaria della casella la sceglie solo il Capo, tra chi opera nel workspace', async () => {
    const set = (s: BackendService, ws: string, who: string | null) =>
      call(s, 'updateSettings', ws, { mailboxOwnerUserId: who });
    expect((await rejects(set(manager, WS, U.socio))).code).toBe('forbidden');
    expect((await rejects(set(viewer, GV, U.ospite))).code).toBe('forbidden');
    // un Viewer, qualcuno che non è membro, un membro di un altro workspace: no
    for (const who of [U.ospite, '00000000-0000-4000-8000-0000000000ff'])
      expect((await rejects(set(capo, WS, who))).code).toBe('invalid');
    expect((await rejects(set(capo, GV, U.operatore))).code).toBe('invalid');
    expect((await rt.service.workspaces.getSettings(WS)).mailboxOwnerUserId ?? null).toBeNull();
    await set(capo, WS, U.socio);
    expect((await rt.service.workspaces.getSettings(WS)).mailboxOwnerUserId).toBe(U.socio);
    await set(capo, WS, null);
  }, 30_000);

  it('"Lancia il passo N" forzato via RPC: un\'automazione in arrivo non parte, il Viewer non lancia', async () => {
    await call(capo, 'setClientAgent', WS, PILOT_CLIENT_ID, 'giovanni', true);
    const launch = (s: BackendService, agentSlug: string, automationId: string) =>
      call(s, 'launchAgent', WS, { agentSlug, clientId: PILOT_CLIENT_ID, automationId });
    expect((await rejects(launch(capo, 'giovanni', 'giovanni.test-end-to-end'))).message).toMatch(
      /in arrivo/,
    );
    // un'automazione di un altro agente non si fa passare per quella dell'agente indicato
    expect((await rejects(launch(capo, 'clark-kent', 'giovanni.test-end-to-end'))).message).toMatch(
      /non nel manifest/,
    );
    expect((await rejects(launch(viewer, 'bruce-wayne', 'bruce-wayne.analisi-gap-opportunita'))).code).toBe(
      'blocked',
    );
    await call(capo, 'setClientAgent', WS, PILOT_CLIENT_ID, 'giovanni', false);
  }, 30_000);

  it('markChatRead: avvisa solo le sessioni della persona, non il workspace', async () => {
    const seen: { topics: string[]; userId?: string }[] = [];
    const off = rt.hub.subscribe((m) => {
      if (m.kind === 'topics' && m.workspaceId === WS) seen.push({ topics: m.topics, userId: m.userId });
    });
    await call(capo, 'markChatRead', WS, 'squadra', null);
    await new Promise((r) => setTimeout(r, 200));
    off();
    // il "letto" arriva solo alle sessioni di chi legge; nessun avviso al workspace lo porta
    expect(seen).toContainEqual({ topics: ['chatRead'], userId: U.giovanni });
    expect(seen.filter((m) => !m.userId).some((m) => m.topics.includes('chatRead' as never))).toBe(false);
  }, 30_000);
});

describe('observeStore: il letto non avvisa il workspace', () => {
  it('chat.markRead è una scrittura silenziosa, chat.postAsPerson no', async () => {
    const hub = new Hub();
    const got: unknown[] = [];
    hub.subscribe((m) => got.push(m));
    const store = observeStore(
      {
        chat: {
          markRead: async () => ({ workspaceId: 'w1' }),
          postAsPerson: async () => ({ workspaceId: 'w1' }),
        },
      } as never,
      hub,
    );
    await (store as never as { chat: { markRead(): Promise<unknown> } }).chat.markRead();
    await new Promise((r) => setTimeout(r, 80));
    expect(got).toEqual([]);
    await (store as never as { chat: { postAsPerson(): Promise<unknown> } }).chat.postAsPerson();
    await new Promise((r) => setTimeout(r, 80));
    expect(got).toEqual([{ kind: 'topics', workspaceId: 'w1', topics: ['chat'] }]);
  });

  it('la coda che non trova lavoro non avvisa nessuno; un job preso sì', async () => {
    const hub = new Hub();
    const got: unknown[] = [];
    hub.subscribe((m) => got.push(m));
    let job: unknown = null;
    const store = observeStore(
      {
        jobs: {
          claim: async () => job,
          releaseExpiredLeases: async () => 0,
          expireUnclaimed: async () => [],
        },
      } as never,
      hub,
    ) as never as {
      jobs: Record<'claim' | 'releaseExpiredLeases' | 'expireUnclaimed', () => Promise<unknown>>;
    };
    await store.jobs.claim();
    await store.jobs.releaseExpiredLeases();
    await store.jobs.expireUnclaimed();
    await new Promise((r) => setTimeout(r, 80));
    expect(got).toEqual([]);
    job = { workspaceId: 'w1' };
    await store.jobs.claim();
    await new Promise((r) => setTimeout(r, 80));
    expect(got).toEqual([{ kind: 'topics', workspaceId: 'w1', topics: ['runs', 'agents'] }]);
  });
});

describe('Hub: avvisi mirati', () => {
  it('topicsFor porta con sé la persona; topics resta per tutto il workspace', () => {
    const hub = new Hub();
    const got: unknown[] = [];
    hub.subscribe((m) => got.push(m));
    hub.topicsFor('u1', 'w1', 'chatRead');
    expect(got).toEqual([{ kind: 'topics', workspaceId: 'w1', topics: ['chatRead'], userId: 'u1' }]);
  });
});
