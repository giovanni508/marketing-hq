import { type HqEvent, makeEvent } from '@hq/core';
import { describe, expect, expectTypeOf, it, vi } from 'vitest';
import {
  assertNotServiceRoleKey,
  createSupabaseClient,
  createSupabaseRealtimeBridge,
  HqStoreError,
  type PostgrestBuilderLike,
  type RealtimeChannelLike,
  type SupabaseClientLike,
  SupabaseDataStore,
  supabaseConfigFromEnv,
} from '../src/index.ts';
import { SupabaseGateway } from '../src/store/supabase-gateway.ts';

const WS = '00000000-0000-4000-8000-000000000002';
const CLIENT = '00000000-0000-4000-8000-0000000000c1';
const USER = '00000000-0000-4000-8000-0000000000a3';
const DEVICE = '00000000-0000-4000-8000-0000000000d1';

interface Call {
  table?: string;
  fn?: string;
  ops: Array<[string, ...unknown[]]>;
}

/** Client supabase-js simulato: registra le catene di chiamate e risponde con i dati preparati. */
function mockClient(
  responder: (call: Call) => { data: unknown; error?: { message: string; code?: string } | null },
) {
  const calls: Call[] = [];
  const builder = (call: Call): PostgrestBuilderLike => {
    const b: Record<string, unknown> = {};
    for (const m of [
      'select',
      'insert',
      'upsert',
      'update',
      'delete',
      'eq',
      'neq',
      'gt',
      'gte',
      'lt',
      'lte',
      'in',
      'is',
      'not',
      'like',
      'order',
      'limit',
    ]) {
      b[m] = (...args: unknown[]) => {
        call.ops.push([m, ...args]);
        return b;
      };
    }
    Reflect.set(b, 'then', (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) => {
      const r = responder(call);
      return Promise.resolve({ data: r.data, error: r.error ?? null }).then(resolve, reject);
    });
    return b as unknown as PostgrestBuilderLike;
  };
  const client: SupabaseClientLike = {
    from(table) {
      const call: Call = { table, ops: [] };
      calls.push(call);
      return builder(call);
    },
    rpc(fn, args) {
      const call: Call = { fn, ops: [['args', args]] };
      calls.push(call);
      return builder(call);
    },
    auth: { getSession: async () => ({ data: { session: { user: { id: USER } } } }) },
  };
  return { client, calls };
}

const opsOf = (c: Call, name: string) => c.ops.filter((o) => o[0] === name);

const clientRow = {
  id: CLIENT,
  workspace_id: WS,
  slug: 'palestra',
  name: 'Palestra',
  status: 'active',
  logo_url: null,
  website: 'https://example.com',
  description: null,
  brand_voice: null,
  services: ['pt'],
  price_list: null,
  competitors: [],
  monthly_spend_cap_eur: 0,
  created_at: '2026-12-18T10:00:00.123456+00:00',
  updated_at: '2026-12-18T10:00:00+00:00',
};

describe('SupabaseDataStore con client simulato', () => {
  it('legge con filtri PostgREST e converte righe (timestamp "+00:00", numeri) nei tipi del contratto', async () => {
    const { client, calls } = mockClient(() => ({ data: [clientRow] }));
    const store = new SupabaseDataStore(client);
    const c = await store.clients.get(CLIENT);
    expect(c).toMatchObject({
      id: CLIENT,
      name: 'Palestra',
      monthlySpendCapEur: 0,
      createdAt: '2026-12-18T10:00:00.123Z',
    });
    expect(calls[0]?.table).toBe('clients');
    expect(opsOf(calls[0]!, 'eq')[0]).toEqual(['eq', 'id', CLIENT]);
    expect(opsOf(calls[0]!, 'limit')[0]).toEqual(['limit', 1]);
  });

  it('con un elenco di colonne chiede solo quelle', async () => {
    const { client, calls } = mockClient(() => ({ data: [{ id: 'd1', title: 'Bozza' }] }));
    const gateway = new SupabaseGateway(client);
    expect(await gateway.select('drafts', { columns: ['id', 'title'] })).toEqual([
      { id: 'd1', title: 'Bozza' },
    ]);
    await gateway.select('drafts');
    expect(calls.map((c) => opsOf(c, 'select')[0])).toEqual([
      ['select', 'id,title'],
      ['select', '*'],
    ]);
  });

  it('enqueue con dedupeKey usa upsert con ignoreDuplicates e restituisce null se è un doppione', async () => {
    const { client, calls } = mockClient(() => ({ data: [] }));
    const store = new SupabaseDataStore(client);
    const job = await store.jobs.enqueue({
      workspaceId: WS,
      kind: 'heartbeat',
      source: 'system',
      dedupeKey: 'hb:1',
    });
    expect(job).toBeNull();
    const up = opsOf(calls[0]!, 'upsert')[0]!;
    expect(up[2]).toEqual({ onConflict: 'workspace_id,dedupe_key', ignoreDuplicates: true });
    expect((up[1] as Array<Record<string, unknown>>)[0]).toMatchObject({
      workspace_id: WS,
      kind: 'heartbeat',
      dedupe_key: 'hb:1',
      payload: {},
    });
  });

  it('claim, heartbeat, complete passano dalle RPC del database', async () => {
    const jobRow = {
      id: '00000000-0000-4000-8000-0000000000f1',
      workspace_id: WS,
      client_id: null,
      kind: 'heartbeat',
      agent_slug: null,
      automation_id: null,
      payload: {},
      status: 'claimed',
      priority: 0,
      run_at: '2026-12-18T10:00:00+00:00',
      attempts: 1,
      max_attempts: 3,
      required_capabilities: [],
      target_device_id: null,
      source: 'system',
      dedupe_key: null,
      claimed_by: DEVICE,
      claimed_at: '2026-12-18T10:00:00+00:00',
      lease_until: '2026-12-18T10:05:00+00:00',
      last_error: null,
      result: null,
      run_id: null,
      created_by: null,
      created_at: '2026-12-18T10:00:00+00:00',
      updated_at: '2026-12-18T10:00:00+00:00',
      completed_at: null,
    };
    const { client, calls } = mockClient((c) => {
      if (c.fn === 'claim_job') return { data: [jobRow] };
      if (c.fn === 'heartbeat') return { data: 2 };
      if (c.fn === 'complete_job') return { data: { ...jobRow, status: 'succeeded', result: { ok: true } } };
      return { data: null };
    });
    const store = new SupabaseDataStore(client);
    const job = await store.jobs.claim(DEVICE, ['claude'], 120);
    expect(job).toMatchObject({ status: 'claimed', attempts: 1, claimedBy: DEVICE });
    expect(calls[0]).toMatchObject({
      fn: 'claim_job',
      ops: [['args', { p_device_id: DEVICE, p_capabilities: ['claude'], p_lease_seconds: 120 }]],
    });
    expect(await store.jobs.heartbeat(DEVICE)).toBe(2);
    const done = await store.jobs.complete(job!.id, DEVICE, { ok: true });
    expect(done).toMatchObject({ status: 'succeeded', result: { ok: true } });
    expect(calls[2]?.ops[0]?.[1]).toEqual({ p_job_id: job!.id, p_device_id: DEVICE, p_result: { ok: true } });
  });

  it('search_memory: appiattisce {entry, rank}', async () => {
    const entry = {
      id: '00000000-0000-4000-8000-0000000000e1',
      workspace_id: WS,
      scope: 'team',
      client_id: null,
      sector_id: null,
      agent_slug: null,
      title: 'T',
      body: 'B',
      author_type: 'person',
      author_user_id: USER,
      author_agent_slug: null,
      run_id: null,
      confidence: null,
      expires_at: null,
      status: 'active',
      tags: [],
      created_at: '2026-12-18T10:00:00+00:00',
      updated_at: '2026-12-18T10:00:00+00:00',
    };
    const { client, calls } = mockClient(() => ({ data: [{ entry, rank: 0.4 }] }));
    const store = new SupabaseDataStore(client);
    const found = await store.memory.search({
      workspaceId: WS,
      text: 'tono',
      scopes: ['team'],
      includeArchived: false,
      limit: 5,
    });
    expect(found[0]).toMatchObject({ title: 'T', author: { type: 'person', userId: USER }, rank: 0.4 });
    const args = calls[0]?.ops[0]?.[1] as Record<string, unknown> | undefined;
    expect(args?.p_scopes).toEqual(['team']);
  });

  it('il toggle di un agente è un upsert con la persona della sessione; un errore PostgREST diventa HqStoreError con il codice', async () => {
    const { client, calls } = mockClient((c) =>
      c.table === 'clients'
        ? { data: [clientRow] }
        : {
            data: null,
            error: {
              message: 'new row violates row-level security policy for table "client_agents"',
              code: '42501',
            },
          },
    );
    const store = new SupabaseDataStore(client);
    const err = await store.clients.setAgentEnabled(CLIENT, 'clark-kent', true).catch((e) => e);
    expect(err).toBeInstanceOf(HqStoreError);
    expect(err.code).toBe('42501');
    const up = opsOf(calls[1]!, 'upsert')[0]!;
    expect((up[1] as Array<Record<string, unknown>>)[0]).toMatchObject({
      client_id: CLIENT,
      agent_slug: 'clark-kent',
      enabled: true,
      updated_by: USER,
    });
    expect(up[2]).toMatchObject({ onConflict: 'client_id,agent_slug' });
  });

  it('aggiornamenti senza righe (RLS) diventano un errore chiaro', async () => {
    const { client } = mockClient(() => ({ data: [] }));
    const store = new SupabaseDataStore(client);
    await expect(store.clients.update(CLIENT, { description: 'x' })).rejects.toThrow(
      /nessuna riga aggiornata/,
    );
  });

  it('dbSizeBytes legge il numero dalla RPC', async () => {
    const { client } = mockClient(() => ({ data: 123456 }));
    expect(await new SupabaseDataStore(client).workspaces.dbSizeBytes()).toBe(123456);
  });
});

describe('chiavi: mai la service role nel client', () => {
  const jwt = (role: string) => `x.${Buffer.from(JSON.stringify({ role })).toString('base64url')}.y`;

  it('rifiuta il JWT service_role e le chiavi segrete sb_secret_', () => {
    expect(() => assertNotServiceRoleKey(jwt('service_role'))).toThrow(/service role/);
    expect(() => assertNotServiceRoleKey('sb_secret_abc')).toThrow(/service role/);
    expect(() =>
      createSupabaseClient({ url: 'http://localhost:54321', anonKey: jwt('service_role') }),
    ).toThrow(/service role/);
  });

  it('SupabaseDataStore rifiuta un client supabase-js creato altrove con la service role', async () => {
    const { createClient } = await import('@supabase/supabase-js');
    for (const key of [jwt('service_role'), 'sb_secret_abc']) {
      const raw = createClient('http://localhost:54321', key, { auth: { persistSession: false } });
      expect(() => new SupabaseDataStore(raw)).toThrow(/service role/);
    }
    const anon = createClient('http://localhost:54321', jwt('anon'), { auth: { persistSession: false } });
    expect(() => new SupabaseDataStore(anon)).not.toThrow();
  });

  it('il controllo della chiave funziona anche senza Buffer (browser)', () => {
    const key = jwt('service_role');
    const saved = globalThis.Buffer;
    try {
      Reflect.deleteProperty(globalThis, 'Buffer');
      expect(() => assertNotServiceRoleKey(key)).toThrow(/service role/);
    } finally {
      globalThis.Buffer = saved;
    }
  });

  it('accetta la chiave anon e quella publishable', () => {
    expect(() => assertNotServiceRoleKey(jwt('anon'))).not.toThrow();
    expect(() => assertNotServiceRoleKey('sb_publishable_abc')).not.toThrow();
  });

  it('configurazione da .env.local: solo URL e chiave anon', () => {
    expect(
      supabaseConfigFromEnv({
        SUPABASE_URL: 'http://x',
        SUPABASE_ANON_KEY: 'k',
        SUPABASE_SERVICE_ROLE_KEY: 'segreta',
      }),
    ).toEqual({ url: 'http://x', anonKey: 'k' });
    expect(supabaseConfigFromEnv({})).toBeNull();
  });
});

describe('tipi', () => {
  it('il client reale di supabase-js è accettato da SupabaseDataStore e il DataStore ha tutti i repository del contratto', () => {
    const real = createSupabaseClient({ url: 'http://localhost:54321', anonKey: 'sb_publishable_test' });
    const store = new SupabaseDataStore(real);
    expectTypeOf(store).toHaveProperty('jobs');
    expectTypeOf(store.jobs.claim).parameter(0).toBeString();
    expectTypeOf(store.drafts.decide).returns.resolves.toHaveProperty('status');
    expect(Object.keys(store).sort()).toEqual([
      'accountDiscoveries',
      'agents',
      'chat',
      'clientExtras',
      // in più rispetto ai contratti: le offerte del cliente per il Runner (decisione 532)
      'clientOffers',
      'clientResearches',
      'clients',
      'collaboration',
      'costs',
      'draftFiles',
      'drafts',
      'driveClients',
      'imports',
      'inventory',
      'jobs',
      'learning',
      'memory',
      'runs',
      // le letture del briefing (decisione 550)
      'situation',
      'social',
      'socialReader',
      'workspaces',
    ]);
  });
});

const chatRow = {
  id: '00000000-0000-4000-8000-00000000c4a7',
  workspace_id: WS,
  client_id: CLIENT,
  channel: `cliente:${CLIENT}`,
  author_type: 'agent',
  author_user_id: null,
  author_agent_slug: 'clark-kent',
  author_name: 'Nilo',
  kind: 'result',
  text: 'Risposta pronta',
  mentions: [{ type: 'agent', agentSlug: 'tony-stark', label: '@Kai' }],
  proposals: [],
  run_id: null,
  draft_id: null,
  reply_to: null,
  dedupe_key: 'run:x:chat:1',
  created_at: '2026-12-19T08:00:00.123456+00:00',
};

describe('SupabaseDataStore: chat', () => {
  it('agenti e sistema passano dalla RPC post_chat_message; un doppione restituisce null', async () => {
    let answer: unknown = [chatRow];
    const { client, calls } = mockClient(() => ({ data: answer }));
    const store = new SupabaseDataStore(client);
    const input = {
      workspaceId: WS,
      clientId: CLIENT,
      author: { type: 'agent' as const, agentSlug: 'clark-kent' },
      authorName: 'Nilo',
      kind: 'result' as const,
      text: 'Risposta pronta',
      mentions: [{ type: 'agent' as const, agentSlug: 'tony-stark', label: '@Kai' }],
      dedupeKey: 'run:x:chat:1',
    };
    const m = await store.chat.postAuthored(input);
    expect(m).toMatchObject({
      author: { type: 'agent', agentSlug: 'clark-kent' },
      createdAt: '2026-12-19T08:00:00.123Z',
      mentions: [{ label: '@Kai' }],
    });
    expect(calls[0]?.fn).toBe('post_chat_message');
    expect(opsOf(calls[0]!, 'args')[0]?.[1]).toMatchObject({
      p_author_type: 'agent',
      p_agent_slug: 'clark-kent',
      p_kind: 'result',
      p_mentions: input.mentions,
      p_dedupe_key: 'run:x:chat:1',
    });
    answer = [];
    expect(await store.chat.postAuthored(input)).toBeNull();
  });

  it('le persone scrivono nella tabella; pagine, letti e non letti dalle RPC', async () => {
    const { client, calls } = mockClient((c) => {
      if (c.table === 'chat_messages')
        return {
          data: [
            {
              ...chatRow,
              author_type: 'person',
              author_user_id: USER,
              author_agent_slug: null,
              kind: 'human',
              dedupe_key: null,
            },
          ],
        };
      if (c.fn === 'list_chat_messages') return { data: [chatRow] };
      if (c.fn === 'mark_chat_read')
        return {
          data: [
            {
              id: chatRow.id,
              workspace_id: WS,
              user_id: USER,
              client_id: null,
              channel: 'squadra',
              last_read_at: '2026-12-19T08:00:00+00:00',
            },
          ],
        };
      return {
        data: [
          {
            channel: 'squadra',
            client_id: null,
            unread: '3',
            mentions: 1,
            last_message_at: '2026-12-19T08:00:00+00:00',
          },
        ],
      };
    });
    const store = new SupabaseDataStore(client);
    const mine = await store.chat.postAsPerson({ workspaceId: WS, clientId: CLIENT, text: 'ciao' });
    expect(mine.author).toEqual({ type: 'person', userId: USER });
    const ins = opsOf(calls[0]!, 'insert')[0]![1] as Array<Record<string, unknown>>;
    expect(ins[0]).toMatchObject({
      author_type: 'person',
      author_user_id: USER,
      kind: 'human',
      mentions: [],
      proposals: [],
    });
    expect(ins[0]).not.toHaveProperty('channel');
    expect((await store.chat.list(WS, 'squadra', { limit: 10 }))[0]?.id).toBe(chatRow.id);
    expect(opsOf(calls[1]!, 'args')[0]?.[1]).toEqual({
      p_workspace_id: WS,
      p_channel: 'squadra',
      p_before: null,
      p_limit: 10,
    });
    expect((await store.chat.markRead(WS, 'squadra')).channel).toBe('squadra');
    expect(await store.chat.unreadCounts(WS)).toEqual([
      {
        channel: 'squadra',
        clientId: null,
        unread: 3,
        mentions: 1,
        lastMessageAt: '2026-12-19T08:00:00.000Z',
      },
    ]);
  });
});

describe('ponte Realtime', () => {
  function mockRealtime() {
    const sent: unknown[] = [];
    let listener: ((m: { payload: unknown }) => void) | null = null;
    let removed = 0;
    const channel: RealtimeChannelLike = {
      on(_t, _f, cb) {
        listener = cb;
        return channel;
      },
      subscribe: () => channel,
      send: async (m) => void sent.push(m),
    };
    return {
      client: { channel: () => channel, removeChannel: () => void removed++ },
      sent,
      deliver: (p: unknown) => listener?.({ payload: p }),
      removed: () => removed,
    };
  }

  it('invia gli eventi locali e consegna solo quelli remoti validi del proprio workspace', async () => {
    const m = mockRealtime();
    const bridge = createSupabaseRealtimeBridge(m.client, WS);
    const got: HqEvent[] = [];
    const off = bridge.onReceive((e) => void got.push(e));
    const e = makeEvent('client.created', WS, { type: 'system' }, { clientId: CLIENT, name: 'X' });
    await bridge.send(e);
    expect(m.sent[0]).toMatchObject({ type: 'broadcast', event: 'hq-event', payload: { id: e.id } });
    m.deliver(e);
    m.deliver({ ...e, workspaceId: '00000000-0000-4000-8000-000000000001' });
    m.deliver({ non: 'un evento' });
    expect(got.map((x) => x.id)).toEqual([e.id]);
    off();
    expect(m.removed()).toBe(1);
  });

  it('il racconto dal vivo va con un secondo nome di evento, validato e sotto il limite di un broadcast', async () => {
    const m = mockRealtime();
    const bridge = createSupabaseRealtimeBridge(m.client, WS);
    const live = {
      runId: USER,
      agentSlug: 'clark-kent',
      clientId: CLIENT,
      phase: 'draft' as const,
      attempt: 1,
      state: 'scrive' as const,
      text: 'Scrivo.',
      doing: null,
      chars: 7,
      artifact: { kind: 'html' as const, name: 'a.html', content: '\u0001'.repeat(60_000), complete: true },
      at: '2026-12-22T10:00:00.000Z',
    };
    await bridge.publish(live, WS);
    await bridge.publish({ ...live, text: 'x'.repeat(401) }, WS);
    expect(m.sent).toHaveLength(1);
    const sent = m.sent[0] as { event: string; payload: typeof live };
    expect(sent.event).toBe('hq-run-live');
    expect(new TextEncoder().encode(JSON.stringify(sent.payload)).length).toBeLessThanOrEqual(200_000);
    expect(sent.payload.artifact.complete).toBe(false);
    // l'anteprima accorciata non finisce mai con mezza emoji, ovunque cada il taglio
    for (let shift = 0; shift < 7; shift++) {
      const content = `${'a'.repeat(shift)}${`${'\u0001'.repeat(5)}😀`.repeat(7200)}`;
      await bridge.publish({ ...live, artifact: { ...live.artifact, content } }, WS);
      const cut = (m.sent.at(-1) as { payload: typeof live }).payload.artifact.content;
      expect(cut.length).toBeLessThan(content.length);
      expect(/\p{Surrogate}/u.test(cut), `spostato di ${shift}`).toBe(false);
    }
  });

  it('se è il server a chiudere il canale il computer rientra da solo; se lo chiudiamo noi, no', async () => {
    vi.useFakeTimers();
    try {
      const open: Array<{ status: (s: string) => void; deliver: (p: unknown) => void; sent: unknown[] }> = [];
      const client = {
        channel: () => {
          let deliver: (p: unknown) => void = () => {};
          const sent: unknown[] = [];
          const ch: RealtimeChannelLike = {
            on(_t, _f, cb) {
              deliver = (payload) => cb({ payload });
              return ch;
            },
            subscribe(cb) {
              open.push({ status: (s) => cb?.(s), deliver: (p) => deliver(p), sent });
              cb?.('SUBSCRIBED');
              return ch;
            },
            send: async (m) => void sent.push(m),
          };
          return ch;
        },
        // come il client vero: la chiusura chiesta da noi si annuncia subito, con lo stesso stato
        removeChannel: () => void open.at(-1)?.status('CLOSED'),
      };
      const bridge = createSupabaseRealtimeBridge(client, WS);
      const got: HqEvent[] = [];
      const off = bridge.onReceive((e) => void got.push(e));
      await vi.advanceTimersByTimeAsync(10);
      expect(open).toHaveLength(1);
      // una caduta di rete la ripara supabase-js: qui non si apre niente
      open[0]?.status('CHANNEL_ERROR');
      await vi.advanceTimersByTimeAsync(120_000);
      expect(open).toHaveLength(1);
      open[0]?.status('CLOSED');
      await vi.advanceTimersByTimeAsync(5_000);
      expect(open).toHaveLength(2);
      const e = makeEvent('client.created', WS, { type: 'system' }, { clientId: CLIENT, name: 'X' });
      open[1]?.deliver(e);
      await bridge.send(e);
      expect(got.map((x) => x.id)).toEqual([e.id]);
      expect(open[1]?.sent).toHaveLength(1);
      expect(open[0]?.sent).toHaveLength(0);
      // chiuso di continuo: si riprova sempre più di rado
      for (let i = 0; i < 300; i++) {
        open.at(-1)?.status('CLOSED');
        await vi.advanceTimersByTimeAsync(1_000);
      }
      expect(open.length).toBeLessThan(15);
      const before = open.length;
      off();
      await vi.advanceTimersByTimeAsync(300_000);
      expect(open).toHaveLength(before);
    } finally {
      vi.useRealTimers();
    }
  });

  it('i messaggi di chat viaggiano come evento chat.message_posted tra i computer', async () => {
    const m = mockRealtime();
    const bridge = createSupabaseRealtimeBridge(m.client, WS);
    const got: HqEvent[] = [];
    bridge.onReceive((e) => void got.push(e));
    const message = {
      id: chatRow.id,
      workspaceId: WS,
      channel: `cliente:${CLIENT}`,
      clientId: CLIENT,
      author: { type: 'agent' as const, agentSlug: 'clark-kent' },
      authorName: 'Nilo',
      kind: 'result' as const,
      text: 'Risposta pronta',
      mentions: [],
      proposals: [],
      runId: null,
      draftId: null,
      replyTo: null,
      dedupeKey: null,
      createdAt: '2026-12-19T08:00:00.000Z',
    };
    const e = makeEvent('chat.message_posted', WS, { type: 'agent', agentSlug: 'clark-kent' }, { message });
    m.deliver(JSON.parse(JSON.stringify(e)));
    m.deliver({ ...e, payload: { message: { ...message, text: '' } } });
    expect(got).toHaveLength(1);
    expect(got[0]?.type).toBe('chat.message_posted');
  });
});
