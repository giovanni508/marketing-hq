import type { RunEvent, RunLive } from '@hq/core/browser';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BackendDataSource } from './backend-source.ts';
import type { RealtimeClientLike } from './realtime-supabase.ts';

/** Un solo ascolto per agenzia, canali contati per riferimenti, messaggi dal vivo controllati (decisione 506). */
const WS = '00000000-0000-4000-8000-000000000002';
const RUN = '11111111-1111-4111-8111-111111111111';
const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));

const live: RunLive = {
  runId: RUN,
  agentSlug: 'tony-stark',
  clientId: null,
  phase: 'draft',
  attempt: 1,
  state: 'scrive',
  text: 'Scrivo.',
  doing: null,
  chars: 7,
  artifact: null,
  at: '2026-12-22T09:00:00.000Z',
};
const row = {
  id: '22222222-2222-4222-8222-222222222222',
  workspace_id: WS,
  run_id: RUN,
  seq: 1,
  kind: 'log',
  message: 'riga',
  data: null,
  created_at: '2026-12-22 09:00:00+00',
};

interface Channel {
  name: string;
  subscribed: boolean;
  removed: boolean;
  bindings: { filter: Record<string, unknown>; cb: (p: unknown) => void }[];
  status?: (s: string) => void;
}

/** Come supabase-js: `.on` dopo `subscribe` sullo stesso nome lancia un errore. */
function fakeClient() {
  const channels: Channel[] = [];
  const client: RealtimeClientLike = {
    channel(name) {
      let ch = channels.find((c) => c.name === name && !c.removed);
      if (!ch) {
        ch = { name, subscribed: false, removed: false, bindings: [] };
        channels.push(ch);
      }
      const own = ch;
      const api = {
        on(_type: string, filter: Record<string, unknown>, cb: (p: never) => void) {
          if (own.subscribed) throw new Error(`cannot add callbacks for ${name} after subscribe()`);
          own.bindings.push({ filter, cb: cb as (p: unknown) => void });
          return api;
        },
        subscribe(cb?: (s: string) => void) {
          own.subscribed = true;
          own.status = cb;
          return api;
        },
        own,
      };
      return api as never;
    },
    removeChannel(c) {
      (c as unknown as { own: Channel }).own.removed = true;
    },
    realtime: { setAuth: () => {} },
  };
  const open = () => channels.filter((c) => !c.removed);
  return { client, channels, open };
}

function production() {
  const f = fakeClient();
  const history: string[] = [];
  vi.stubGlobal('window', { location: { search: '' } });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: { body?: string }) => {
      if (url.includes('realtime-token'))
        return new Response(
          JSON.stringify({ result: { accessToken: 't', expiresAt: Date.now() + 3600_000 } }),
        );
      history.push(JSON.parse(init?.body ?? '{}').method as string);
      return new Response(JSON.stringify({ result: [] }));
    }),
  );
  const ds = new BackendDataSource({
    supabase: { url: 'https://fake.example', anonKey: 'sb_publishable_x' },
    realtime: { createClient: () => f.client, fetchImpl: ((u: string) => fetch(u)) as typeof fetch },
  });
  return { ds, f, history };
}

const listener = () => ({ event: vi.fn(), live: vi.fn(), resync: vi.fn() });

afterEach(() => vi.unstubAllGlobals());

describe('subscribeOfficina in produzione', () => {
  it('un canale per gli eventi dell’agenzia e uno privato, condivisi; chiusi con l’ultimo', async () => {
    const { ds, f } = production();
    const a = listener();
    const b = listener();
    const offA = ds.subscribeOfficina(WS, a);
    const offB = ds.subscribeOfficina(WS, b);
    await tick();
    expect(f.open().map((c) => c.name)).toEqual([expect.stringMatching(`^hq-runs:${WS}`), `hq:${WS}`]);
    const [runs, priv] = f.open() as [Channel, Channel];
    expect(runs.bindings[0]?.filter).toMatchObject({ table: 'run_events', filter: `workspace_id=eq.${WS}` });
    runs.bindings[0]?.cb({ new: row });
    expect(a.event).toHaveBeenCalledTimes(1);
    expect(b.event).toHaveBeenCalledTimes(1);
    // all'aggancio e a ogni nuovo aggancio si rilegge
    runs.status?.('SUBSCRIBED');
    priv.status?.('SUBSCRIBED');
    expect(a.resync).toHaveBeenCalledTimes(1);
    priv.status?.('SUBSCRIBED');
    expect(a.resync).toHaveBeenCalledTimes(2);

    const onLive = priv.bindings.find((x) => x.filter.event === 'hq-run-live');
    onLive?.cb({ payload: live });
    onLive?.cb({ payload: { ...live, text: 'x'.repeat(5000) } });
    onLive?.cb({ payload: 'spazzatura' });
    expect(a.live).toHaveBeenCalledTimes(1);
    expect(a.live).toHaveBeenCalledWith(live);

    offA();
    expect(f.open()).toHaveLength(2);
    offB();
    await tick();
    expect(f.open()).toHaveLength(0);
    // si riapre senza errori
    const offC = ds.subscribeOfficina(WS, listener());
    await tick();
    expect(f.open()).toHaveLength(2);
    offC();
  });

  it('due che guardano la stessa run: un canale solo, e resta finché c’è il secondo', async () => {
    const { ds, f, history } = production();
    const seenA: RunEvent[] = [];
    const seenB: RunEvent[] = [];
    const offA = ds.subscribeRunEvents(WS, RUN, (e) => seenA.push(e));
    await tick();
    const offB = ds.subscribeRunEvents(WS, RUN, (e) => seenB.push(e));
    await tick();
    expect(f.open()).toHaveLength(1);
    offA();
    expect(f.open()).toHaveLength(1);
    (f.open()[0] as Channel).bindings[0]?.cb({ new: row });
    expect(seenB).toHaveLength(1);
    expect(seenA).toHaveLength(0);
    // a canale agganciato si rilegge lo storico
    const before = history.length;
    (f.open()[0] as Channel).status?.('SUBSCRIBED');
    expect(history.length).toBe(before + 1);
    offB();
    expect(f.open()).toHaveLength(0);
  });
});

describe('subscribeOfficina in simulazione (SSE)', () => {
  it('riceve eventi e dal vivo della sua agenzia, rilegge a ogni aggancio e chiude il flusso', () => {
    const sources: Array<{ handlers: Map<string, (e: unknown) => void>; closed: boolean }> = [];
    class FakeEventSource {
      handlers = new Map<string, (e: unknown) => void>();
      closed = false;
      constructor() {
        sources.push(this);
      }
      addEventListener(name: string, cb: (e: unknown) => void) {
        this.handlers.set(name, cb);
      }
      close() {
        this.closed = true;
      }
    }
    vi.stubGlobal('window', { location: { search: '' } });
    vi.stubGlobal('EventSource', FakeEventSource);
    const ds = new BackendDataSource({ supabase: null });
    const on = listener();
    const off = ds.subscribeOfficina(WS, on);
    const es = sources[0] as (typeof sources)[number];
    const send = (name: string, data: unknown) => es.handlers.get(name)?.({ data: JSON.stringify(data) });
    send('ready', {});
    send('ready', {});
    expect(on.resync).toHaveBeenCalledTimes(2);
    send('run_event', { workspaceId: WS, runId: RUN });
    send('run_event', { workspaceId: 'altra', runId: RUN });
    send('run_live', { workspaceId: WS, live });
    send('run_live', { workspaceId: WS, live: { ...live, state: 'inventato' } });
    send('run_live', { workspaceId: 'altra', live });
    expect(on.event).toHaveBeenCalledTimes(1);
    expect(on.live).toHaveBeenCalledTimes(1);
    off();
    expect(es.closed).toBe(true);
  });
});
