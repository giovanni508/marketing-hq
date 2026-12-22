import type { ChatMessage, RunEvent, RunLive } from '@hq/core/browser';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DataSource, OfficinaListener } from '../../data/source';
import { OfficinaStore } from './officina-store';

/** Revisione dell'ascolto dell'Officina (decisione 507): messaggi falsi, letture col freno, orologi sbagliati. */
const START = Date.parse('2026-12-22T09:00:00.000Z');
const iso = (s: number) => new Date(START + s * 1000).toISOString();
const uuid = (i: number) => `11111111-1111-4111-8111-${String(i).padStart(12, '0')}`;
const RUN = uuid(1);

interface FakeRun {
  id: string;
  status: string;
  finishedAt?: string | null;
  pendingDrafts?: Array<{ id: string; title: string }>;
}
const runOf = (r: FakeRun) => ({
  client: null,
  ...(r.pendingDrafts ? { pendingDrafts: r.pendingDrafts } : {}),
  run: {
    id: r.id,
    agentSlug: 'tony-stark',
    clientId: null,
    automationId: null,
    status: r.status,
    attempts: 1,
    input: {},
    output: null,
    startedAt: iso(0),
    finishedAt: r.finishedAt ?? null,
    createdAt: iso(0),
  },
});

let seq = 0;
const event = (s: number, over: Partial<RunEvent> = {}): RunEvent => {
  seq += 1;
  return {
    id: `e${seq}`,
    workspaceId: 'w',
    runId: RUN,
    seq,
    kind: 'text',
    message: `Frase ${seq}.`,
    data: null,
    createdAt: iso(s),
    ...over,
  };
};
const live = (s: number, over: Partial<RunLive> = {}): RunLive => ({
  runId: RUN,
  agentSlug: 'tony-stark',
  clientId: null,
  phase: 'draft',
  attempt: 1,
  state: 'scrive',
  text: 'Scrivo la prima variante.',
  doing: null,
  chars: 10,
  artifact: null,
  at: iso(s),
  ...over,
});

function source(over: { runs?: FakeRun[]; events?: RunEvent[]; skew?: number; slow?: number } = {}) {
  const box = {
    runs: over.runs ?? [{ id: RUN, status: 'running' }],
    events: over.events ?? [],
    channels: [] as Array<{ key: string; last: string; messages: ChatMessage[] }>,
    failRuns: 0,
  };
  let officina: OfficinaListener | null = null;
  const topics = new Map<string, () => void>();
  const closed = vi.fn();
  const listRuns = vi.fn(async () => {
    if (over.slow) await new Promise((r) => setTimeout(r, over.slow));
    if (box.failRuns > 0) {
      box.failRuns -= 1;
      throw new Error('Rete assente');
    }
    return box.runs.map(runOf);
  });
  const listRunEventsOf = vi.fn(async (_ws: string, ids: string[]) =>
    box.events.filter((e) => ids.includes(e.runId)),
  );
  const listChatMessages = vi.fn(async (_ws: string, key: string) => ({
    messages: box.channels.find((c) => c.key === key)?.messages ?? [],
    hasMore: false,
  }));
  const ds = {
    now: () => new Date(Date.now() + (over.skew ?? 0) * 1000),
    subscribeOfficina: (_ws: string, on: OfficinaListener) => {
      officina = on;
      return closed;
    },
    subscribe: (_ws: string, topic: string, l: () => void) => {
      topics.set(topic, l);
      return closed;
    },
    listRuns,
    listPlanRuns: async () => [],
    listChatChannels: async () =>
      box.channels.map((c) => ({ channel: { key: c.key }, lastMessageAt: c.last })),
    listChatMessages,
    listRunEventsOf,
  } as unknown as DataSource;
  return {
    ds,
    box,
    closed,
    listRuns,
    listRunEventsOf,
    listChatMessages,
    on: () => officina as unknown as OfficinaListener,
    topic: (t: string) => topics.get(t)?.(),
  };
}
const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);

async function opened(over?: Parameters<typeof source>[0]) {
  const f = source(over);
  const store = new OfficinaStore(f.ds, 'w');
  store.start();
  await wait(300);
  return { f, store, view: () => store.getState().view, bench: () => store.getState().view.benches[0] };
}

beforeEach(() => {
  seq = 0;
  vi.useFakeTimers({ now: START + 10_000 });
});
afterEach(() => vi.useRealTimers());

describe('messaggi dal vivo falsi o strani', () => {
  it('un orario nel futuro non zittisce chi scrive davvero', async () => {
    const { f, store, view } = await opened();
    const line = () => view().talk.find((l) => l.live)?.text;
    f.on().live(live(10));
    await wait(200);
    expect(line()).toBe('Scrivo la prima variante.');
    f.on().live(live(0, { at: '2099-01-01T00:00:00.000Z', text: 'Testo falso.' }));
    await wait(2500);
    f.on().live(live(13, { text: 'Scrivo la seconda variante.' }));
    await wait(200);
    expect(line()).toBe('Scrivo la seconda variante.');
    // un messaggio vero arrivato fuori ordine, subito dopo il più nuovo, non riporta indietro
    f.on().live(live(12, { text: 'Vecchio.' }));
    await wait(200);
    expect(line()).toBe('Scrivo la seconda variante.');
    store.stop();
  });

  it('una pioggia di run inventate non fa rileggere la lista a ognuna e non riempie la memoria', async () => {
    const { f, store, view } = await opened();
    f.listRuns.mockClear();
    for (let i = 0; i < 600; i++) {
      f.on().live(live(10, { runId: uuid(1000 + i) }));
      await wait(10);
    }
    await wait(300);
    expect(f.listRuns.mock.calls.length).toBeLessThanOrEqual(2);
    expect(view().benches.map((b) => b.runId)).toEqual([RUN]);
    const kept = Object.values(store as unknown as Record<string, unknown>)
      .filter((x): x is Map<unknown, unknown> => x instanceof Map)
      .map((m) => m.size);
    expect(Math.max(...kept)).toBeLessThan(100);
    store.stop();
  });

  it('nemmeno quando il server risponde piano', async () => {
    const { f, store } = await opened({ slow: 250 });
    await wait(1000);
    f.listRuns.mockClear();
    for (let i = 0; i < 300; i++) {
      f.on().live(live(10, { runId: uuid(1000 + i) }));
      await wait(20);
    }
    expect(f.listRuns.mock.calls.length).toBeLessThanOrEqual(2);
    store.stop();
  });

  it('una run nata da poco si trova subito, e un’altra entro dieci secondi', async () => {
    const { f, store, view } = await opened();
    f.box.runs.push({ id: uuid(2), status: 'running' });
    f.on().event(event(11, { runId: uuid(2) }));
    await wait(700);
    expect(view().benches).toHaveLength(2);
    f.box.runs.push({ id: uuid(3), status: 'running' });
    f.on().live(live(12, { runId: uuid(3) }));
    await wait(10_300);
    expect(view().benches).toHaveLength(3);
    store.stop();
  });
});

describe('letture col freno', () => {
  it('una raffica di cambiamenti vale poche riletture', async () => {
    const { f, store } = await opened();
    f.listRuns.mockClear();
    for (let i = 0; i < 100; i++) {
      f.topic('runs');
      await wait(20);
    }
    await wait(1000);
    // due secondi di raffica: prima una rilettura per ogni cambiamento
    expect(f.listRuns.mock.calls.length).toBeLessThanOrEqual(6);
    store.stop();
  });

  it('a ogni riaggancio rilegge solo chi lavora, non lo storico della giornata', async () => {
    const day = Array.from({ length: 20 }, (_, i) => ({
      id: uuid(100 + i),
      status: 'succeeded',
      finishedAt: iso(-3600),
    }));
    const { f, store } = await opened({ runs: [{ id: RUN, status: 'running' }, ...day] });
    expect(f.listRunEventsOf.mock.calls[0]?.[1]).toHaveLength(21);
    f.listRunEventsOf.mockClear();
    f.on().resync();
    await wait(1000);
    expect(f.listRunEventsOf.mock.calls.map((c) => c[1])).toEqual([[RUN]]);
    store.stop();
  });

  it('un messaggio nuovo rilegge il suo canale, non tutti', async () => {
    const { f, store } = await opened();
    f.box.channels = [
      { key: 'squadra', last: iso(1), messages: [] },
      { key: 'cliente:x', last: iso(2), messages: [] },
    ];
    f.topic('chat');
    await wait(1000);
    f.listChatMessages.mockClear();
    f.box.channels[0] = { key: 'squadra', last: iso(12), messages: [] };
    f.topic('chat');
    await wait(1000);
    expect(f.listChatMessages.mock.calls.map((c) => c[1])).toEqual(['squadra']);
    store.stop();
  });

  it('se la lettura non riesce lo dice e riprova da sola', async () => {
    const f = source();
    f.box.failRuns = 1;
    const store = new OfficinaStore(f.ds, 'w');
    store.start();
    await wait(300);
    expect(store.getState()).toMatchObject({ loading: false, error: 'Rete assente' });
    await wait(11_000);
    expect(store.getState().error).toBeNull();
    expect(store.getState().view.benches).toHaveLength(1);
    store.stop();
  });
});

describe('ciò che si vede resta vero', () => {
  it('in una giornata lunghissima restano gli eventi di chi lavora', async () => {
    const done = Array.from({ length: 39 }, (_, i) => ({
      id: uuid(100 + i),
      status: 'succeeded',
      finishedAt: iso(-3600 - i),
    }));
    const page = event(1, {
      kind: 'tool_use',
      message: 'WebFetch',
      data: { url: 'https://guida.example/prova' },
    });
    const history = done.flatMap((r) => Array.from({ length: 400 }, () => event(-3700, { runId: r.id })));
    const mine = Array.from({ length: 399 }, () => event(2));
    const { f, store, bench } = await opened({
      runs: [{ id: RUN, status: 'running' }, ...done],
      events: [page, ...mine, ...history],
    });
    expect(bench()?.sources).toHaveLength(1);
    // arriva una run nuova: la memoria si libera dalle run che non servono più, non da chi lavora
    f.box.runs.push({ id: uuid(2), status: 'running' });
    f.box.events.push(event(12, { runId: uuid(2) }));
    f.topic('runs');
    await wait(1500);
    expect(bench()?.sources).toHaveLength(1);
    store.stop();
  });

  it('«sta scrivendo» si spegne da solo quando non arriva più niente', async () => {
    const { f, store, view } = await opened();
    f.on().live(live(10));
    await wait(200);
    expect(view().talk.some((l) => l.live)).toBe(true);
    await wait(12_500);
    expect(view().talk.some((l) => l.live)).toBe(false);
    store.stop();
  });

  it('con l’orologio del computer avanti non annuncia un silenzio che non c’è', async () => {
    const { f, store, bench } = await opened({ skew: 180 });
    f.on().event(event(10));
    await wait(200);
    expect(bench()?.quietSince).toBeNull();
    await wait(36_000);
    expect(bench()?.quietSince).not.toBeNull();
    expect(bench()?.now).toContain('30 secondi');
    store.stop();
  });

  it('un silenzio che c’era già si vede appena si apre la pagina', async () => {
    vi.setSystemTime(START + 200_000);
    const { store, bench } = await opened({ events: [event(5)] });
    expect(bench()?.now).toContain('3 minuti');
    store.stop();
  });

  it('una bozza decisa smette di aspettare; la riga della bozza arriva anche se la chat tace', async () => {
    const drafts = [{ id: 'd1', title: 'Pacchetto' }];
    const { f, store, view } = await opened({
      runs: [{ id: RUN, status: 'awaiting_approval', finishedAt: iso(9), pendingDrafts: drafts }],
      events: [
        event(9, { kind: 'log', message: 'Bozza creata', data: { draft: { id: 'd1', title: 'Pacchetto' } } }),
      ],
    });
    expect(view().waiting).toMatchObject([{ kind: 'approvazione', drafts }]);
    expect(view().talk).toEqual([]);
    await wait(14_000);
    expect(view().talk.map((l) => l.text)).toEqual(['Bozza pronta: «Pacchetto».']);
    f.box.runs = [{ id: RUN, status: 'awaiting_approval', finishedAt: iso(9), pendingDrafts: [] }];
    f.topic('drafts');
    await wait(1000);
    expect(view().waiting).toEqual([]);
    expect(view().finished).toHaveLength(1);
    store.stop();
  });

  it('smontata e rimontata in fretta: un ascolto alla volta, nessun timer rimasto', async () => {
    const { f, store, view } = await opened();
    for (let i = 0; i < 5; i++) {
      store.stop();
      expect(vi.getTimerCount()).toBe(0);
      store.start();
    }
    await wait(1500);
    f.on().event(event(11, { message: 'Riparto.' }));
    await wait(300);
    expect(view().benches[0]?.now).toBe('Riparto.');
    store.stop();
    expect(f.closed.mock.calls.length % 6).toBe(0);
    const before = store.getState();
    f.on().event(event(12, { message: 'Tardi.' }));
    await wait(5000);
    expect(store.getState()).toBe(before);
    expect(vi.getTimerCount()).toBe(0);
  });
});
