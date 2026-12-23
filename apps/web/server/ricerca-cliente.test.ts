import {
  type ClientResearch,
  DEMO_USER_IDS,
  isResearchActive,
  type MemoryEntry,
  PILOT_CLIENT_ID,
  RESEARCH_MEMORY_TAG,
  WORKSPACE_IDS,
} from '@hq/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  ClientSummary,
  ConfirmResearchResult,
  CreateClientResult,
  DataError,
} from '../src/data/types.ts';
import { createRuntime, type Runtime } from './runtime.ts';
import { BackendService } from './service.ts';

const WS = WORKSPACE_IDS.salesProcess;
const U = DEMO_USER_IDS;

async function rejects(p: Promise<unknown>): Promise<DataError> {
  try {
    await p;
  } catch (e) {
    return e as DataError;
  }
  throw new Error('la chiamata doveva fallire');
}

/** Ricerca attiva del cliente (decisione 582), livello server: PGlite, il computer finto, nessun Claude e nessuna rete. */
describe('ricerca attiva del cliente (livello server, simulazione)', () => {
  let rt: Runtime;
  const as = (id: string) => new BackendService(rt, id);
  const call = <T>(s: BackendService, m: string, ...a: unknown[]) => s.call(m, a) as Promise<T>;
  const capo = () => as(U.giovanni);
  const untilDone = async (clientId: string, s = capo()): Promise<ClientResearch> => {
    for (let i = 0; i < 400; i++) {
      const r = await call<ClientResearch | null>(s, 'getClientResearch', WS, clientId);
      if (r && !isResearchActive(r.phase)) return r;
      await new Promise((x) => setTimeout(x, 25));
    }
    throw new Error('la ricerca non finisce');
  };
  const newClient = async (name: string) =>
    (await call<CreateClientResult>(capo(), 'createClient', WS, { name, accounts: [] })).client;
  const memoryOf = async (clientId: string, tag: string) =>
    (await call<MemoryEntry[]>(capo(), 'listMemory', WS)).filter(
      (m) => m.clientId === clientId && m.status === 'active' && m.tags.includes(tag),
    );
  const mark = async (clientId: string, s = capo()) =>
    (await call<ClientSummary[]>(s, 'listClients', WS)).find((c) => c.client.id === clientId)?.research;

  beforeAll(async () => {
    rt = await createRuntime({ dataDir: null, driveDir: null, stateFile: null, llmDelayMs: 40, pollMs: 20 });
  }, 60_000);
  afterAll(async () => {
    await rt.close();
  });

  it('un cliente nuovo: trova i dati, chiede se sono giusti e salva solo quelli confermati', async () => {
    const c = await newClient('Palestra Prova Uno');
    expect(await call(capo(), 'getClientResearch', WS, c.id)).toBeNull();
    const started = await call<ClientResearch>(capo(), 'startClientResearch', WS, c.id);
    expect(started.phase).toBe('in_coda');
    expect(await mark(c.id)).toBe('in_corso');
    const r = await untilDone(c.id);
    expect(r.phase).toBe('fatto');
    expect(await mark(c.id)).toBe('da_confermare');
    // finché nessuno conferma non si salva niente
    expect(await memoryOf(c.id, RESEARCH_MEMORY_TAG.web)).toHaveLength(0);
    const before = await call<ClientSummary[]>(capo(), 'listClients', WS);
    expect(before.find((x) => x.client.id === c.id)?.client.website).toBeNull();
    // senza Location: si propone quella che gli somiglia
    expect(r.ghl?.work).toBeNull();

    const f = r.web?.findings ?? [];
    const id = (field: string) => f.find((x) => x.field === field)?.id as string;
    const out = await call<ConfirmResearchResult>(capo(), 'confirmClientResearch', WS, c.id, {
      requestId: r.requestId,
      accepted: [
        { id: id('website') },
        { id: id('service') },
        { id: id('address') },
        { id: id('phone'), value: '06 1111 1111' },
      ],
    });
    expect(out.saved).toBe(4);
    expect(out.research.webReviewedBy).toBe(U.giovanni);
    const after = (await call<ClientSummary[]>(capo(), 'listClients', WS)).find((x) => x.client.id === c.id);
    expect(after?.client.website).toMatch(/^https:\/\/www\.palestraprovauno\.example/);
    expect(after?.client.services).toEqual(['Consulenza gratuita']);
    expect(after?.research).toBeNull();
    const [m] = await memoryOf(c.id, RESEARCH_MEMORY_TAG.web);
    expect(m?.body).toContain('Via degli Esempi 12');
    expect(m?.body).toContain('06 1111 1111 (corretto da una persona)');
    expect(m?.body).not.toContain('Instagram');
    const feed = await call<{ items: { text: string }[] }>(capo(), 'listHistory', WS, { clientId: c.id });
    expect(feed.items.some((x) => /ha confermato 4 dati trovati sul web/.test(x.text))).toBe(true);
    // due volte no: la seconda persona lo legge
    const twice = await rejects(
      call(capo(), 'confirmClientResearch', WS, c.id, { requestId: r.requestId, accepted: [] }),
    );
    expect(twice).toMatchObject({ code: 'conflict' });
  }, 40_000);

  it('più aziende con lo stesso nome: si sceglie, e con l’indizio trova quella giusta', async () => {
    const c = await newClient('Studio Ambiguo');
    await call(capo(), 'startClientResearch', WS, c.id, {});
    const r = await untilDone(c.id);
    expect(r.web?.status).toBe('ambiguous');
    expect(r.web?.companies).toHaveLength(2);
    expect(await mark(c.id)).toBe('da_confermare');
    await call(capo(), 'startClientResearch', WS, c.id, { hint: 'Bologna' });
    const again = await untilDone(c.id);
    expect(again.requestId).not.toBe(r.requestId);
    expect(again.web?.status).toBe('ok');
    // la risposta alla ricerca di prima non vale per quella nuova
    expect(
      await rejects(
        call(capo(), 'confirmClientResearch', WS, c.id, { requestId: r.requestId, accepted: [] }),
      ),
    ).toMatchObject({ code: 'conflict' });
  }, 40_000);

  it('collegata la Location legge da solo il lavoro già fatto, e gli agenti lo trovano in memoria', async () => {
    const c = await newClient('Centro Prova Due');
    await call(capo(), 'linkClientAccount', WS, c.id, {
      service: 'ghl',
      kind: 'location',
      externalId: 'locRicercaProva02',
      label: 'Centro Prova Due',
    });
    const r = await untilDone(c.id);
    expect(r).toMatchObject({ phase: 'fatto', scope: 'ghl', web: null });
    expect(r.ghl?.work?.locationId).toBe('locRicercaProva02');
    expect(r.ghl?.work?.sections.find((s) => s.kind === 'workflow')).toMatchObject({ count: 3, active: 2 });
    const [m, ...rest] = await memoryOf(c.id, RESEARCH_MEMORY_TAG.ghl);
    expect(rest).toHaveLength(0);
    expect(m?.body).toContain('Benvenuto nuovo contatto');
    // rileggere non fa doppioni, e non tocca ciò che si era trovato sul web
    await call(capo(), 'startClientResearch', WS, c.id, { scope: 'ghl' });
    await untilDone(c.id);
    expect(await memoryOf(c.id, RESEARCH_MEMORY_TAG.ghl)).toHaveLength(1);
  }, 40_000);

  it('il Manager del cliente sì, Operatore e Viewer no; argomenti storti rifiutati prima del database', async () => {
    const mgr = as(U.socio);
    await call(mgr, 'startClientResearch', WS, PILOT_CLIENT_ID);
    const r = await untilDone(PILOT_CLIENT_ID, mgr);
    expect(r.requestedBy).toBe(U.socio);
    // il cliente pilota ha già la Location: si legge il lavoro
    expect(r.ghl?.work?.contacts).toBe(1240);
    for (const u of [U.operatore, U.ospite]) {
      expect((await rejects(call(as(u), 'startClientResearch', WS, PILOT_CLIENT_ID))).code).toBe('forbidden');
      expect(await call(as(u), 'getClientResearch', WS, PILOT_CLIENT_ID)).toBeNull();
      expect(
        (
          await rejects(
            call(as(u), 'confirmClientResearch', WS, PILOT_CLIENT_ID, {
              requestId: r.requestId,
              accepted: [],
            }),
          )
        ).code,
      ).toBe('forbidden');
      expect(await mark(PILOT_CLIENT_ID, as(u))).toBeNull();
    }
    for (const bad of [{ scope: 'meta' }, { hint: 'x'.repeat(201) }])
      expect((await rejects(call(mgr, 'startClientResearch', WS, PILOT_CLIENT_ID, bad))).code).toBe(
        'invalid',
      );
    expect(
      (
        await rejects(
          call(mgr, 'confirmClientResearch', WS, PILOT_CLIENT_ID, {
            requestId: r.requestId,
            accepted: [{ id: '../x' }],
          }),
        )
      ).code,
    ).toBe('invalid');
    // un sito scritto male non si salva, e i dati restano da confermare
    const site = r.web?.findings.find((f) => f.field === 'website')?.id;
    if (site)
      expect(
        (
          await rejects(
            call(mgr, 'confirmClientResearch', WS, PILOT_CLIENT_ID, {
              requestId: r.requestId,
              accepted: [{ id: site, value: 'non un sito' }],
            }),
          )
        ).code,
      ).toBe('invalid');
    expect(await mark(PILOT_CLIENT_ID, mgr)).toBe('da_confermare');
    // scartare tutto è una risposta
    const out = await call<ConfirmResearchResult>(mgr, 'confirmClientResearch', WS, PILOT_CLIENT_ID, {
      requestId: r.requestId,
      accepted: [],
    });
    expect(out.saved).toBe(0);
    expect(await mark(PILOT_CLIENT_ID, mgr)).toBeNull();
  }, 40_000);

  it('si può fermare', async () => {
    const c = await newClient('Da Fermare');
    await call(capo(), 'startClientResearch', WS, c.id, {});
    const r = await call<ClientResearch>(capo(), 'cancelClientResearch', WS, c.id);
    expect(r.phase).toBe('annullato');
    expect(await mark(c.id)).toBeNull();
  }, 40_000);
});
