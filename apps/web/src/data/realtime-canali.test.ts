import type { RunLive } from '@hq/core/browser';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { BackendDataSource } from './backend-source.ts';
import { RealtimeServer } from './realtime-test-support.ts';

/**
 * I canali con il client vero di Supabase e un server in miniatura (revisione B3 dell'Officina): token, cadute di
 * rete, chiusure del server, smontaggi veloci, cambio di agenzia.
 */
const WS = '00000000-0000-4000-8000-000000000002';
const OTHER = '00000000-0000-4000-8000-000000000003';
const RUN = '11111111-1111-4111-8111-111111111111';
const KEY = 'sb_publishable_finta';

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
let n = 0;
const row = (ws = WS) => {
  n += 1;
  return {
    id: `22222222-2222-4222-8222-${String(n).padStart(12, '0')}`,
    workspace_id: ws,
    run_id: RUN,
    seq: n,
    kind: 'log',
    message: 'riga',
    data: null,
    created_at: '2026-12-22 09:00:00+00',
  };
};

let server: RealtimeServer;
/** Token che `/api/hq/realtime-token` risponde adesso, e quanto dura. */
let token: { value: string; lasts: number };
let asked: number;
let calls: string[];

const flush = async (ms = 50) => {
  // il client vero passa da più promesse e da un import: qualche giro vero tra un salto e l'altro dei timer finti
  for (let i = 0; i < 4; i++) {
    await new Promise((r) => setImmediate(r));
    await vi.advanceTimersByTimeAsync(ms / 4);
  }
};
const listener = () => ({ event: vi.fn(), live: vi.fn(), resync: vi.fn() });
const source = () => new BackendDataSource({ supabase: { url: 'https://finto.example', anonKey: KEY } });

beforeAll(async () => {
  await import('@supabase/supabase-js');
});

beforeEach(() => {
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
    now: new Date('2026-12-22T09:00:00.000Z'),
  });
  server = new RealtimeServer();
  token = { value: 'token-1', lasts: 3600_000 };
  server.valid.add('token-1');
  asked = 0;
  calls = [];
  vi.stubGlobal('window', { location: { search: '' } });
  vi.stubGlobal('WebSocket', server.WebSocket);
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: { body?: string }) => {
      if (String(url).includes('realtime-token')) {
        asked += 1;
        return new Response(
          JSON.stringify({ result: { accessToken: token.value, expiresAt: Date.now() + token.lasts } }),
        );
      }
      calls.push(JSON.parse(init?.body ?? '{}').method as string);
      return new Response(JSON.stringify({ result: [] }));
    }),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('il token dei canali', () => {
  it('tutti i canali entrano con il token della persona, anche quelli aperti dopo: mai con la chiave pubblica', async () => {
    const ds = source();
    ds.subscribe(WS, 'runs', () => {});
    await flush(500);
    const on = listener();
    ds.subscribeOfficina(WS, on);
    await flush(500);
    expect(server.joins.map((j) => j.token)).not.toContain(KEY);
    expect(new Set(server.joins.map((j) => j.token))).toEqual(new Set(['token-1']));
    expect(server.topics()).toContain(`hq:${WS}`);

    server.insert('run_events', row());
    server.broadcast(`hq:${WS}`, 'hq-run-live', live);
    await flush();
    expect(on.event).toHaveBeenCalledTimes(1);
    expect(on.live).toHaveBeenCalledTimes(1);
  });

  it('il battito della connessione non rimette la chiave pubblica al posto del token', async () => {
    const ds = source();
    const on = listener();
    ds.subscribeOfficina(WS, on);
    await flush(500);
    for (let i = 0; i < 5; i++) await flush(30_000);
    expect(server.refreshed).not.toContain(KEY);
    server.insert('run_events', row());
    await flush();
    expect(on.event).toHaveBeenCalledTimes(1);
  });

  it('il token rinnovato arriva ai canali aperti prima che scada quello vecchio', async () => {
    token = { value: 'token-1', lasts: 5 * 60_000 };
    const ds = source();
    const on = listener();
    ds.subscribeOfficina(WS, on);
    await flush(500);
    token = { value: 'token-2', lasts: 3600_000 };
    server.valid.add('token-2');
    for (let i = 0; i < 10; i++) await flush(30_000);
    server.expire('token-1');
    await flush();
    expect(server.refreshed).toContain('token-2');
    expect(server.refreshed).not.toContain(KEY);
    server.insert('run_events', row());
    server.broadcast(`hq:${WS}`, 'hq-run-live', live);
    await flush();
    expect(on.event).toHaveBeenCalledTimes(1);
    expect(on.live).toHaveBeenCalledTimes(1);
  });
});

describe('cadute e chiusure', () => {
  it('cade la rete: i canali rientrano da soli, con il token della persona, e si rilegge', async () => {
    const ds = source();
    const on = listener();
    ds.subscribeOfficina(WS, on);
    await flush(500);
    const before = on.resync.mock.calls.length;
    server.offline = true;
    server.drop();
    await flush(4_000);
    expect(server.topics()).toEqual([]);
    server.offline = false;
    for (let i = 0; i < 6; i++) await flush(10_000);
    expect(server.joins.map((j) => j.token)).not.toContain(KEY);
    expect(server.topics().sort()).toEqual([`hq:${WS}`, expect.stringMatching(`^hq-runs:${WS}`)].sort());
    expect(on.resync.mock.calls.length).toBeGreaterThan(before);
    server.insert('run_events', row());
    server.broadcast(`hq:${WS}`, 'hq-run-live', live);
    await flush();
    expect(on.event).toHaveBeenCalledTimes(1);
    expect(on.live).toHaveBeenCalledTimes(1);
  });

  it('il computer dorme e il token scade: il server chiude i canali, al risveglio si riaprono e si rilegge', async () => {
    const ds = source();
    const on = listener();
    const reload = vi.fn();
    ds.subscribeOfficina(WS, on);
    ds.subscribe(WS, 'drafts', reload);
    await flush(500);
    const before = on.resync.mock.calls.length;
    token = { value: 'token-2', lasts: 3600_000 };
    server.valid.add('token-2');
    server.expire('token-1');
    await flush();
    expect(server.topics()).toEqual([]);
    for (let i = 0; i < 6; i++) await flush(10_000);
    expect(server.topics()).toHaveLength(3);
    expect(on.resync.mock.calls.length).toBeGreaterThan(before);
    expect(reload).toHaveBeenCalled();
    server.insert('run_events', row());
    server.broadcast(`hq:${WS}`, 'hq-run-live', live);
    await flush();
    expect(on.event).toHaveBeenCalledTimes(1);
    expect(on.live).toHaveBeenCalledTimes(1);
  });

  it('l’orologio del browser è indietro: per il server il token è scaduto, se ne chiede uno nuovo lo stesso', async () => {
    const ds = source();
    const on = listener();
    ds.subscribeOfficina(WS, on);
    await flush(500);
    await flush(120_000);
    token = { value: 'token-2', lasts: 3600_000 };
    server.valid.add('token-2');
    server.valid.delete('token-1');
    // cade solo la rete: qui il token sembra ancora buono per quasi un'ora
    server.drop();
    for (let i = 0; i < 12; i++) await flush(10_000);
    server.broadcast(`hq:${WS}`, 'hq-run-live', live);
    await flush();
    expect(on.live).toHaveBeenCalledTimes(1);
    expect(asked).toBeLessThan(5);
  });

  it('una riga scritta mentre il database non ascolta ancora non si perde: si rilegge quando ascolta davvero', async () => {
    server.slow = 1_500;
    const table: ReturnType<typeof row>[] = [];
    const real = globalThis.fetch;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        if (String(url).includes('realtime-token')) return real(url, init);
        const result = table.map((r) => ({
          id: r.id,
          workspaceId: r.workspace_id,
          runId: r.run_id,
          seq: r.seq,
          kind: r.kind,
          message: r.message,
          data: null,
          createdAt: '2026-12-22T09:00:00.000Z',
        }));
        return new Response(JSON.stringify({ result }));
      }),
    );
    const write = () => {
      const r = row();
      table.push(r);
      server.insert('run_events', r);
      return r.id;
    };
    const ds = source();
    const seen: string[] = [];
    ds.subscribeRunEvents(WS, RUN, (e) => seen.push(e.id));
    await flush(400);
    // dentro il canale, ma il database non ha ancora cominciato ad ascoltare
    const between = write();
    await flush(4_000);
    const after = write();
    await flush();
    expect(seen).toEqual([between, after]);
  });

  it('un canale sempre rifiutato non ferma gli altri e non martella il server', async () => {
    server.refuse.add(`hq:${WS}`);
    const ds = source();
    const on = listener();
    ds.subscribeOfficina(WS, on);
    for (let i = 0; i < 12; i++) await flush(10_000);
    server.insert('run_events', row());
    await flush();
    expect(on.event).toHaveBeenCalledTimes(1);
    expect(server.joins.filter((j) => j.topic === `hq:${WS}`).length).toBeLessThan(20);
    // quando il server torna ad accettare, entra
    server.refuse.clear();
    for (let i = 0; i < 6; i++) await flush(10_000);
    server.broadcast(`hq:${WS}`, 'hq-run-live', live);
    await flush();
    expect(on.live).toHaveBeenCalledTimes(1);
  });
});

describe('quando nessuno ascolta più', () => {
  it('dopo l’uscita dall’account non si continua a chiedere il token; chi rientra riparte da capo', async () => {
    token = { value: 'token-1', lasts: 5 * 60_000 };
    const ds = source();
    const off = ds.subscribeOfficina(WS, listener());
    await flush(500);
    off();
    const before = asked;
    for (let i = 0; i < 60; i++) await flush(60_000);
    expect(asked).toBeLessThanOrEqual(before + 1);
    token = { value: 'token-2', lasts: 3600_000 };
    server.valid.add('token-2');
    const on = listener();
    ds.subscribeOfficina(WS, on);
    await flush(500);
    server.broadcast(`hq:${WS}`, 'hq-run-live', live);
    await flush();
    expect(on.live).toHaveBeenCalledTimes(1);
    expect(server.joins.at(-1)?.token).toBe('token-2');
  });

  it('chiudere due volte lo stesso ascolto non chiude quello di un’altra schermata', async () => {
    const ds = source();
    const reload = vi.fn();
    const off = ds.subscribe(WS, 'chat', () => {});
    ds.subscribe(WS, 'chat', reload);
    await flush(500);
    off();
    off();
    server.insert('chat_messages', { id: 'x', workspace_id: WS });
    server.broadcast(`hq:${WS}`, 'hq-event', { type: 'chat.message', workspaceId: WS });
    await flush(400);
    expect(server.topics()).toHaveLength(2);
    expect(reload).toHaveBeenCalledTimes(2);
  });
});

describe('schermate che si aprono e si chiudono', () => {
  it('smonta e rimonta nello stesso istante: un canale per tipo, ed è vivo', async () => {
    const ds = source();
    const first = listener();
    const offTopic = ds.subscribe(WS, 'runs', () => {});
    ds.subscribeOfficina(WS, first)();
    offTopic();
    const on = listener();
    const reload = vi.fn();
    ds.subscribe(WS, 'runs', reload);
    ds.subscribeOfficina(WS, on);
    await flush(500);
    // di nuovo, a canali già aperti
    const off = ds.subscribeOfficina(WS, listener());
    off();
    const again = ds.subscribe(WS, 'chat', () => {});
    again();
    const chat = vi.fn();
    ds.subscribe(WS, 'chat', chat);
    await flush(500);
    expect(server.topics().filter((t) => t.startsWith('hq-runs:'))).toHaveLength(1);
    expect(server.topics().filter((t) => t === `hq:${WS}`)).toHaveLength(1);
    server.insert('run_events', row());
    server.insert('runs', { id: 'x', workspace_id: WS });
    server.insert('chat_messages', { id: 'x', workspace_id: WS });
    await flush(400);
    expect(first.event).not.toHaveBeenCalled();
    expect(on.event).toHaveBeenCalledTimes(1);
    expect(reload).toHaveBeenCalled();
    expect(chat).toHaveBeenCalledTimes(1);
  });

  it('chiude tutto a canali aperti e riapre subito: i canali nuovi ricevono', async () => {
    const ds = source();
    const off = ds.subscribeOfficina(WS, listener());
    const offTopic = ds.subscribe(WS, 'runs', () => {});
    await flush(500);
    off();
    offTopic();
    const on = listener();
    const reload = vi.fn();
    ds.subscribeOfficina(WS, on);
    ds.subscribe(WS, 'runs', reload);
    await flush(500);
    server.insert('run_events', row());
    server.insert('runs', { id: 'x', workspace_id: WS });
    server.broadcast(`hq:${WS}`, 'hq-run-live', live);
    await flush(400);
    expect(on.event).toHaveBeenCalledTimes(1);
    expect(on.live).toHaveBeenCalledTimes(1);
    expect(reload).toHaveBeenCalled();
    expect(server.topics()).toHaveLength(3);
  });

  it('due schermate sulla stessa run: un canale solo, e chi resta continua a ricevere', async () => {
    const ds = source();
    const a = vi.fn();
    const b = vi.fn();
    const offA = ds.subscribeRunEvents(WS, RUN, a);
    const offB = ds.subscribeRunEvents(WS, RUN, b);
    await flush(500);
    expect(server.topics()).toHaveLength(1);
    server.insert('run_events', row());
    await flush();
    offA();
    server.insert('run_events', row());
    await flush();
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).toHaveBeenCalledTimes(2);
    offB();
    await flush();
    expect(server.topics()).toEqual([]);
  });

  it('cambio di agenzia: del vecchio canale non resta niente e non arriva più nulla', async () => {
    const ds = source();
    const mine = listener();
    const off = ds.subscribeOfficina(WS, mine);
    await flush(500);
    off();
    const theirs = listener();
    ds.subscribeOfficina(OTHER, theirs);
    await flush(500);
    expect(server.topics().every((t) => t.includes(OTHER))).toBe(true);
    server.insert('run_events', row(WS));
    server.insert('run_events', row(OTHER));
    server.broadcast(`hq:${WS}`, 'hq-run-live', live);
    await flush();
    expect(mine.event).not.toHaveBeenCalled();
    expect(mine.live).not.toHaveBeenCalled();
    expect(theirs.event).toHaveBeenCalledTimes(1);
  });

  it('il server che dà il token non risponde: si riprova e poi tutto parte', async () => {
    const real = globalThis.fetch;
    let down = true;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        if (down) throw new TypeError('rete giù');
        return real(url, init);
      }),
    );
    const ds = source();
    const on = listener();
    ds.subscribeOfficina(WS, on);
    await flush(500);
    down = false;
    for (let i = 0; i < 4; i++) await flush(10_000);
    server.insert('run_events', row());
    await flush();
    expect(on.event).toHaveBeenCalledTimes(1);
    expect(asked).toBeLessThan(5);
  });
});
