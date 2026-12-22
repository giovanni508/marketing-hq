import { DEMO_USER_IDS, type HqEvent, PILOT_CLIENT_ID, type Run, WORKSPACE_IDS } from '@hq/core';
import { PgGateway } from '@hq/db/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openSimDb, type SimDb } from '../sim-db.ts';
import { prodConfigFromEnv } from './config.ts';
import { loadPackagedManifests } from './manifests.ts';
import { SupabaseServiceRuntime } from './supabase-runtime.ts';
import { APP_URL, FAKE_ANON, FAKE_URL, fakePostgrest, jwt } from './test-support.ts';

const WS = WORKSPACE_IDS.salesProcess;
const U = DEMO_USER_IDS;
const config = { url: FAKE_URL, anonKey: FAKE_ANON, appUrl: APP_URL };

describe('SupabaseServiceRuntime (una per richiesta, come la persona)', () => {
  let sim: SimDb;
  const calls: { url: string; init?: RequestInit }[] = [];
  const make = (uid: string, token: string | null = 'token-persona') =>
    new SupabaseServiceRuntime({
      config,
      client: fakePostgrest(new PgGateway(sim.db, uid), sim.db),
      accessToken: token,
      fetch: async (url, init) => {
        calls.push({ url: String(url), ...(init ? { init } : {}) });
        return new Response('{}', { status: 200 });
      },
    });

  beforeAll(async () => {
    sim = await openSimDb(null);
  }, 120_000);
  afterAll(async () => {
    await sim.db.close();
  });

  it('non parte con la service role', () => {
    for (const key of [jwt({ role: 'service_role' }), 'sb_secret_x'])
      expect(
        () =>
          new SupabaseServiceRuntime({
            config: { ...config, anonKey: key },
            client: fakePostgrest(new PgGateway(sim.db, U.giovanni), sim.db),
            accessToken: null,
          }),
      ).toThrow(/service role/i);
  });

  it('è il servizio vero: non simulato, senza bot, dettatura né azioni eseguite dal server', async () => {
    const rt = make(U.giovanni);
    expect(rt.simulated).toBe(false);
    expect(rt.telegram).toBeUndefined();
    expect(rt.dictation).toBeUndefined();
    expect(rt.hasHandler()).toBe(false);
    await expect(rt.executeDraft()).rejects.toThrow(/computer/);
  });

  it('i manifest impacchettati nel deploy bastano a lanciare e a decidere (nessun disco di agents/)', () => {
    const m = loadPackagedManifests();
    expect(m.size).toBeGreaterThanOrEqual(15);
    expect(m.get('clark-kent')?.manifest.id).toBe('clark-kent');
    expect(m.get('inesistente')).toBeUndefined();
    // un manifest rovinato si scarta senza fermare gli altri
    const some = loadPackagedManifests({ rotto: { id: 'rotto' } });
    expect(some.size).toBe(0);
  });

  it('un evento nato su Vercel va sul canale privato hq:<ws> con il JWT della persona, mai con altre chiavi', async () => {
    const rt = make(U.giovanni, 'jwt-della-persona');
    const e = { type: 'draft.approved', workspaceId: WS } as unknown as HqEvent;
    await rt.publish(e);
    const c = calls.at(-1);
    expect(c?.url).toBe(`${FAKE_URL}/realtime/v1/api/broadcast`);
    const h = c?.init?.headers as Record<string, string>;
    expect(h.authorization).toBe('Bearer jwt-della-persona');
    expect(h.apikey).toBe(FAKE_ANON);
    expect(JSON.parse(c?.init?.body as string).messages[0]).toMatchObject({
      topic: `hq:${WS}`,
      event: 'hq-event',
      private: true,
    });
    // senza sessione non trasmette nulla; un errore di rete non rompe la scrittura già fatta
    const n = calls.length;
    await make(U.giovanni, null).publish(e);
    expect(calls.length).toBe(n);
    const broken = new SupabaseServiceRuntime({
      config,
      client: fakePostgrest(new PgGateway(sim.db, U.giovanni), sim.db),
      accessToken: 't',
      fetch: async () => {
        throw new Error('rete giù');
      },
    });
    await expect(broken.publish(e)).resolves.toBeUndefined();
  });

  it('driveStructure: un solo job drive_sync per cliente, con la capacità google-drive', async () => {
    const rt = make(U.giovanni);
    const input = {
      workspaceId: WS,
      clientId: PILOT_CLIENT_ID,
      rootFolderId: 'abcdefghij1',
      userId: U.giovanni,
    };
    // senza radice Drive agganciata la RPC rifiuta (il payload nasce dal DB, non da chi chiama)
    await expect(rt.driveStructure(input)).rejects.toThrow(/cartella Drive collegata/);
    await sim.db.pg.query(
      `insert into public.drive_folders (workspace_id, client_id, drive_folder_id, logical_path, url, is_root)
       values ($1, $2, 'abcdefghij1', '', 'https://drive.google.com/drive/folders/abcdefghij1', true)`,
      [WS, PILOT_CLIENT_ID],
    );
    const a = await rt.driveStructure(input);
    const b = await rt.driveStructure(input);
    expect(a.mode).toBe('queued');
    expect(b).toEqual(a);
    const q = await sim.db.pg.query(
      `select required_capabilities from public.job_queue where kind = 'drive_sync' and client_id = $1`,
      [PILOT_CLIENT_ID],
    );
    expect(q.rows).toEqual([{ required_capabilities: ['google-drive'] }]);
    // e il job porta chi l'ha chiesto (created_by), non un autore vuoto
    const by = await sim.db.pg.query(
      `select created_by, source from public.job_queue where kind = 'drive_sync'`,
    );
    expect(by.rows).toEqual([{ created_by: U.giovanni, source: 'manual' }]);
    // inserire un drive_sync a mano dal client non si può più
    await expect(
      make(U.giovanni).gateway(U.giovanni).insert('job_queue', {
        workspace_id: WS,
        client_id: PILOT_CLIENT_ID,
        kind: 'drive_sync',
        source: 'schedule',
        payload: {},
      }),
    ).rejects.toThrow(/row-level security/);
  });

  it('stopRun annulla il job della run (il computer lo vede con heartbeat_jobs); già concluso = false', async () => {
    const job = (
      await sim.db.pg.query<{ id: string }>(
        `insert into public.job_queue (workspace_id, kind, source, status, payload, created_by, client_id)
         values ($1, 'agent_run', 'manual', 'running', '{}', $2, $3) returning id`,
        [WS, U.giovanni, PILOT_CLIENT_ID],
      )
    ).rows[0]?.id as string;
    const rt = make(U.giovanni);
    expect(await rt.stopRun({ jobId: job } as Run, U.giovanni)).toBe(true);
    const st = await sim.db.pg.query<{ status: string }>(
      `select status from public.job_queue where id = $1`,
      [job],
    );
    expect(st.rows[0]?.status).toBe('cancelled');
    expect(await rt.stopRun({ jobId: job } as Run, U.giovanni)).toBe(false);
    expect(await rt.stopRun({ jobId: null } as Run, U.giovanni)).toBe(false);
  });

  it('resolveDriveRoot: solo link https di una cartella Drive', async () => {
    const rt = make(U.giovanni);
    expect(
      await rt.resolveDriveRoot('https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOp?usp=sharing'),
    ).toMatchObject({
      id: '1AbCdEfGhIjKlMnOp',
    });
    for (const bad of [
      'Nome',
      'http://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOp',
      'https://esempio.example/x',
    ])
      await expect(rt.resolveDriveRoot(bad)).rejects.toThrow(/cartella Drive/);
  });

  it('config: HQ_APP_URL e indirizzi validati', () => {
    expect(
      prodConfigFromEnv({
        NEXT_PUBLIC_SUPABASE_URL: FAKE_URL,
        NEXT_PUBLIC_SUPABASE_ANON_KEY: FAKE_ANON,
        HQ_APP_URL: 'https://hq.example.app/',
      }),
    ).toMatchObject({
      ok: true,
      config: { appUrl: 'https://hq.example.app' },
    });
    expect(
      prodConfigFromEnv({
        NEXT_PUBLIC_SUPABASE_URL: FAKE_URL,
        NEXT_PUBLIC_SUPABASE_ANON_KEY: FAKE_ANON,
        HQ_APP_URL: 'http://hq.example.app',
      }).ok,
    ).toBe(false);
    // HQ_APP_URL è obbligatorio (decisione 322): niente indirizzi costruiti dalla richiesta
    const senza = prodConfigFromEnv({
      NEXT_PUBLIC_SUPABASE_URL: FAKE_URL,
      NEXT_PUBLIC_SUPABASE_ANON_KEY: FAKE_ANON,
    });
    expect(senza).toMatchObject({ ok: false });
    expect(senza.ok === false && senza.message).toMatch(/manca HQ_APP_URL/);
  });

  it('un lancio fatto da Vercel scrive la riga «è in coda» in chat, a nome di chi lancia', async () => {
    const rt = make(U.giovanni);
    await sim.db.pg.query(
      `insert into public.client_agents (workspace_id, client_id, agent_slug, enabled)
       values ($1, $2, 'clark-kent', true) on conflict (client_id, agent_slug) do update set enabled = true`,
      [WS, PILOT_CLIENT_ID],
    );
    const { job } = await rt.launcher(U.giovanni).launch(
      {
        workspaceId: WS,
        agentSlug: 'clark-kent',
        clientId: PILOT_CLIENT_ID,
        automationId: 'clark-kent.risposta-recensioni',
      },
      U.giovanni,
    );
    const said = await sim.db.pg.query<{ text: string; author_type: string }>(
      'select text, author_type from public.chat_messages where dedupe_key = $1',
      [`job:${job?.id}:queued`],
    );
    expect(said.rows).toEqual([{ text: expect.stringContaining('è in coda'), author_type: 'system' }]);
  });
});
