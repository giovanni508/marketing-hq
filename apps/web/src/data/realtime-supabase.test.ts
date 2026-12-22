import { describe, expect, it, vi } from 'vitest';
import { BackendDataSource } from './backend-source.ts';
import { type RealtimeClientLike, runEventOfRow, SupabaseRealtime } from './realtime-supabase.ts';

interface Bound {
  name: string;
  private: boolean;
  bindings: { type: string; filter: Record<string, unknown>; cb: (p: unknown) => void }[];
  status?: (s: string) => void;
}

function fakeClient() {
  const channels: Bound[] = [];
  const auth: string[] = [];
  const removed: unknown[] = [];
  const client: RealtimeClientLike = {
    channel(name, options) {
      const ch: Bound = { name, private: options?.config.private ?? false, bindings: [] };
      channels.push(ch);
      const api = {
        on(type: string, filter: Record<string, unknown>, cb: (p: never) => void) {
          ch.bindings.push({ type, filter, cb: cb as (p: unknown) => void });
          return api;
        },
        subscribe(cb?: (s: string) => void) {
          if (cb) ch.status = cb;
          return api;
        },
      };
      return api as never;
    },
    removeChannel(c) {
      removed.push(c);
    },
    realtime: { setAuth: (t) => void auth.push(String(t)) },
  };
  return { client, channels, auth, removed };
}

const tokenFetch = (tokens: string[], expiresIn = 3600_000): typeof fetch => {
  let i = 0;
  return (async () =>
    new Response(
      JSON.stringify({
        result: {
          accessToken: tokens[Math.min(i++, tokens.length - 1)],
          expiresAt: new Date(Date.now() + expiresIn).toISOString(),
        },
      }),
      { status: 200 },
    )) as typeof fetch;
};

const supabase = { url: 'https://fake-ref.supabase.co', anonKey: 'sb_publishable_x' };
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const WS = '00000000-0000-4000-8000-000000000002';
const RUN = '11111111-1111-4111-8111-111111111111';

describe('Supabase Realtime nel browser', () => {
  it('prende il token da /api/hq/realtime-token e lo passa al socket prima di entrare nei canali', async () => {
    const f = fakeClient();
    const rt = new SupabaseRealtime({
      supabase,
      fetchImpl: tokenFetch(['tok-1']),
      createClient: () => f.client,
    });
    const off = rt.watchTopic(WS, 'drafts', () => {});
    await tick(5);
    expect(f.auth).toEqual(['tok-1']);
    expect(f.channels[0]?.name).toBe(`hq-db:${WS}:drafts`);
    off();
    expect(f.removed).toHaveLength(1);
    rt.close();
  });

  it('postgres_changes: una tabella per argomento, filtrata per workspace; il cambiamento ricarica (con coalescenza)', async () => {
    const f = fakeClient();
    const rt = new SupabaseRealtime({ supabase, fetchImpl: tokenFetch(['t']), createClient: () => f.client });
    const reload = vi.fn();
    rt.watchTopic(WS, 'drafts', reload);
    await tick(5);
    const ch = f.channels[0] as Bound;
    expect(ch.bindings.map((b) => [b.filter.table, b.filter.event])).toEqual([
      ['drafts', 'INSERT'],
      ['drafts', 'UPDATE'],
      ['drafts', 'DELETE'],
    ]);
    expect(ch.bindings[0]?.filter).toMatchObject({ schema: 'public', filter: `workspace_id=eq.${WS}` });
    expect(ch.bindings[1]?.filter).toMatchObject({ filter: `workspace_id=eq.${WS}` });
    // i DELETE non si filtrano per workspace (limite di Supabase): non si chiede un filtro che non vale
    expect(ch.bindings[2]?.filter.filter).toBeUndefined();
    ch.bindings[0]?.cb({});
    ch.bindings[1]?.cb({});
    await tick(200);
    expect(reload).toHaveBeenCalledTimes(1);
    // dopo una riconnessione si può aver perso qualcosa: si ricarica
    ch.status?.('SUBSCRIBED');
    await tick(200);
    expect(reload).toHaveBeenCalledTimes(1);
    ch.status?.('SUBSCRIBED');
    await tick(200);
    expect(reload).toHaveBeenCalledTimes(2);
    rt.close();
  });

  it('DELETE: non filtrati dalle RLS, quindi le cancellazioni di altre agenzie si ignorano e nessun dato viene propagato', async () => {
    const f = fakeClient();
    const rt = new SupabaseRealtime({ supabase, fetchImpl: tokenFetch(['t']), createClient: () => f.client });
    const reload = vi.fn();
    rt.watchTopic(WS, 'drafts', reload);
    await tick(5);
    const del = (f.channels[0] as Bound).bindings[2];
    del?.cb({ old: { id: 'x', workspace_id: 'un-altra-agenzia' } });
    await tick(200);
    expect(reload).not.toHaveBeenCalled();
    del?.cb({ old: { id: 'y', workspace_id: WS } });
    del?.cb({ old: { id: 'z' } });
    await tick(200);
    // solo un segnale di ricarica (passa dalle RLS): né id né contenuto arrivano a chi ascolta
    expect(reload).toHaveBeenCalledTimes(1);
    expect(reload).toHaveBeenCalledWith();
    rt.close();
  });

  it('canale privato hq:<ws>: gli eventi del bus servono solo a ricaricare e si controlla il workspace', async () => {
    const f = fakeClient();
    const rt = new SupabaseRealtime({ supabase, fetchImpl: tokenFetch(['t']), createClient: () => f.client });
    const got: string[][] = [];
    rt.watchBroadcast(WS, (t) => got.push(t));
    await tick(5);
    const ch = f.channels[0] as Bound;
    expect(ch).toMatchObject({ name: `hq:${WS}`, private: true });
    expect(ch.bindings[0]).toMatchObject({ type: 'broadcast', filter: { event: 'hq-event' } });
    ch.bindings[0]?.cb({ payload: { type: 'run.progress', workspaceId: WS } });
    ch.bindings[0]?.cb({ payload: { type: 'run.progress', workspaceId: 'altro' } });
    ch.bindings[0]?.cb({ payload: 'spazzatura' });
    expect(got).toEqual([['runs', 'agents', 'wall']]);
    rt.close();
  });

  it('Live: gli INSERT di run_events filtrati per run, convertiti in RunEvent', async () => {
    const f = fakeClient();
    const rt = new SupabaseRealtime({ supabase, fetchImpl: tokenFetch(['t']), createClient: () => f.client });
    const seen: unknown[] = [];
    rt.watchRunEvents(RUN, (e) => seen.push(e));
    await tick(5);
    const ch = f.channels[0] as Bound;
    expect(ch.bindings[0]?.filter).toMatchObject({
      event: 'INSERT',
      table: 'run_events',
      filter: `run_id=eq.${RUN}`,
    });
    const row = {
      id: '22222222-2222-4222-8222-222222222222',
      workspace_id: WS,
      run_id: RUN,
      seq: 3,
      kind: 'log',
      message: 'Leggo la scheda',
      data: null,
      created_at: '2026-12-20 10:00:00.123+00',
    };
    ch.bindings[0]?.cb({ new: row });
    ch.bindings[0]?.cb({ new: { ...row, seq: 'rotto' } });
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({
      runId: RUN,
      seq: 3,
      message: 'Leggo la scheda',
      createdAt: '2026-12-20T10:00:00.123Z',
    });
    expect(runEventOfRow({})).toBeNull();
    rt.close();
  });

  it('rinnova il token prima della scadenza e lo passa al socket', async () => {
    vi.useFakeTimers();
    try {
      const f = fakeClient();
      const rt = new SupabaseRealtime({
        supabase,
        fetchImpl: tokenFetch(['a', 'b'], 10 * 60_000),
        createClient: () => f.client,
      });
      rt.watchBroadcast(WS, () => {});
      await vi.advanceTimersByTimeAsync(10);
      expect(f.auth).toEqual(['a']);
      await vi.advanceTimersByTimeAsync(10 * 60_000);
      expect(f.auth).toEqual(['a', 'b']);
      rt.close();
    } finally {
      vi.useRealTimers();
    }
  });

  it('senza sessione (token negato) non apre nessun canale e al prossimo uso riprova', async () => {
    const f = fakeClient();
    let ok = false;
    const fetchImpl = (async () =>
      ok
        ? new Response(
            JSON.stringify({
              result: { accessToken: 't', expiresAt: new Date(Date.now() + 3600_000).toISOString() },
            }),
          )
        : new Response('{}', { status: 403 })) as typeof fetch;
    const rt = new SupabaseRealtime({ supabase, fetchImpl, createClient: () => f.client });
    rt.watchTopic(WS, 'runs', () => {});
    await tick(5);
    expect(f.channels).toHaveLength(0);
    ok = true;
    rt.watchTopic(WS, 'runs', () => {});
    await tick(5);
    expect(f.channels).toHaveLength(1);
    rt.close();
  });

  it('un canale che non si lascia aprire non spegne l’ascolto: si riprova', async () => {
    vi.useFakeTimers();
    try {
      const f = fakeClient();
      const channel = f.client.channel;
      let broken = true;
      f.client.channel = (name, options) => {
        if (broken) throw new Error('cannot add callbacks after subscribe()');
        return channel(name, options);
      };
      const rt = new SupabaseRealtime({
        supabase,
        fetchImpl: tokenFetch(['t']),
        createClient: () => f.client,
      });
      rt.watchTopic(WS, 'runs', () => {});
      await vi.advanceTimersByTimeAsync(10);
      expect(f.channels).toHaveLength(0);
      broken = false;
      await vi.advanceTimersByTimeAsync(5_000);
      expect(f.channels).toHaveLength(1);
      rt.close();
    } finally {
      vi.useRealTimers();
    }
  });

  it('una scadenza illeggibile non fa chiedere il token di continuo', async () => {
    vi.useFakeTimers();
    try {
      const f = fakeClient();
      let asked = 0;
      const rt = new SupabaseRealtime({
        supabase,
        fetchImpl: (async () => {
          asked += 1;
          return new Response(JSON.stringify({ result: { accessToken: 't' } }));
        }) as typeof fetch,
        createClient: () => f.client,
      });
      rt.watchBroadcast(WS, () => {});
      await vi.advanceTimersByTimeAsync(10 * 60_000);
      expect(asked).toBeLessThan(15);
      rt.close();
    } finally {
      vi.useRealTimers();
    }
  });

  it('chi annulla l’ascolto prima che il client sia pronto non apre il canale', async () => {
    const f = fakeClient();
    const rt = new SupabaseRealtime({ supabase, fetchImpl: tokenFetch(['t']), createClient: () => f.client });
    rt.watchTopic(WS, 'runs', () => {})();
    await tick(5);
    expect(f.channels).toHaveLength(0);
    rt.close();
  });
});

describe('BackendDataSource: produzione o simulazione', () => {
  it('senza Supabase: demo con SSE; con Supabase: authMode supabase e accesso con Google o link', async () => {
    expect(new BackendDataSource({ supabase: null }).authMode).toBe('demo');
    const prod = new BackendDataSource({ supabase });
    expect(prod.authMode).toBe('supabase');
    expect(await prod.signIn({ method: 'google' })).toEqual({ kind: 'redirect', url: '/auth/google' });
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ result: { sent: true } })));
    vi.stubGlobal('fetch', fetchMock);
    try {
      expect(await prod.signIn({ method: 'magic-link', email: 'a@b.it' })).toEqual({ kind: 'email_sent' });
      const call = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
      expect(call[0]).toBe('/api/hq/auth/email');
      expect(JSON.parse(call[1].body as string)).toEqual({ email: 'a@b.it' });
      // un errore del server (limite di email, indirizzo non valido) arriva come DataError leggibile
      fetchMock.mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { code: 'blocked', message: 'Troppi link richiesti' } })),
      );
      await expect(prod.signIn({ method: 'magic-link', email: 'a@b.it' })).rejects.toThrow(
        'Troppi link richiesti',
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
