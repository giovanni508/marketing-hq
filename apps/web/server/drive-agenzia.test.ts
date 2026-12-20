import { DEMO_USER_IDS, WORKSPACE_IDS } from '@hq/core';
import { PgGateway } from '@hq/db/pglite';
import type { Gateway } from '@hq/db/supabase';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DataError } from '../src/data/types.ts';
import { handleRpc, type ProdContext } from './prod/backend.ts';
import { APP_URL, COOKIE_NAME, FAKE_ANON, FAKE_URL, FakeAuth, fakeDeps } from './prod/test-support.ts';
import { createRuntime, type Runtime } from './runtime.ts';
import { BackendService } from './service.ts';
import { openSimDb, type SimDb } from './sim-db.ts';

/**
 * Google Drive dell'agenzia (decisioni 364-371) nel livello server: in simulazione (BackendService su PGlite) e in
 * produzione (handleRpc con Auth e PostgREST finti). Stesso codice, stesse RPC del DB: il Capo scrive, tutti vedono lo
 * stato, il secret non torna mai al browser.
 */
const SP = WORKSPACE_IDS.salesProcess;
const GV = WORKSPACE_IDS.giovanni;
const U = DEMO_USER_IDS;
const ID = '123456789012-' + 'abcdefghijklmnopqrstuv.apps.googleusercontent.com';
const SECRET = 'GOCSPX-' + 'abcdefghijklmnopqrstuvwxyz12';
const INPUT = { clientId: ID, clientSecret: SECRET };

async function rejects(p: Promise<unknown>): Promise<DataError> {
  try {
    await p;
  } catch (e) {
    return e as DataError;
  }
  throw new Error('la chiamata doveva fallire');
}

describe('simulazione (BackendService su PGlite)', () => {
  let rt: Runtime;
  const as = (id: string) => new BackendService(rt, id);
  const call = <T>(s: BackendService, m: string, ...a: unknown[]) => s.call(m, a) as Promise<T>;

  beforeAll(async () => {
    rt = await createRuntime({ dataDir: null, driveDir: null, stateFile: null, llmDelayMs: 0, pollMs: 20 });
  }, 60_000);
  afterAll(async () => {
    await rt.close();
  });

  it('il Capo configura: tutti vedono lo stato e l’ID mascherato, l’ID intero solo il Capo, il secret mai', async () => {
    const before = await call<{ configured: boolean }>(as(U.socio), 'getDriveClient', SP);
    expect(before.configured).toBe(false);
    const st = await call<Record<string, unknown>>(as(U.giovanni), 'setDriveClient', SP, INPUT);
    expect(st).toMatchObject({
      configured: true,
      clientId: ID,
      clientIdMasked: '123456…apps.googleusercontent.com',
    });
    for (const uid of [U.socio, U.operatore, U.ospite]) {
      const seen = await call<Record<string, unknown>>(as(uid), 'getDriveClient', SP);
      expect(seen).toMatchObject({ configured: true, clientId: null });
      expect(JSON.stringify(seen)).not.toContain(SECRET);
      expect(JSON.stringify(seen)).not.toContain('abcdefghijkl');
    }
    expect(JSON.stringify(st)).not.toContain(SECRET);
  });

  it('gli altri ruoli non scrivono né tolgono; valori storti rifiutati senza ripeterli', async () => {
    for (const uid of [U.socio, U.operatore, U.ospite]) {
      expect((await rejects(call(as(uid), 'setDriveClient', SP, INPUT))).code).toBe('forbidden');
      expect((await rejects(call(as(uid), 'clearDriveClient', SP))).code).toBe('forbidden');
    }
    const bad = await rejects(
      call(as(U.giovanni), 'setDriveClient', SP, { clientId: ID, clientSecret: 'segreto-qualsiasi' }),
    );
    expect(bad.code).toBe('invalid');
    expect(bad.message).not.toContain('segreto-qualsiasi');
  });

  it('il registro dice che il Capo ha configurato Drive e non contiene i valori', async () => {
    const feed = await rt.root.db.pg.query<{ summary: string; payload: unknown }>(
      `select summary, payload from public.activity_feed where workspace_id = $1 and type = 'drive.client_configured'`,
      [SP],
    );
    expect(feed.rows.map((r) => r.summary)).toContain('Il Capo ha configurato Google Drive');
    expect(JSON.stringify(feed.rows)).not.toContain(SECRET);
  });

  it('un’altra agenzia non vede il client di questa; si toglie solo il proprio', async () => {
    const other = await call<{ configured: boolean }>(as(U.giovanni), 'getDriveClient', GV);
    expect(other.configured).toBe(false);
    await call(as(U.giovanni), 'clearDriveClient', SP);
    expect((await call<{ configured: boolean }>(as(U.socio), 'getDriveClient', SP)).configured).toBe(false);
  });
});

describe('produzione (handleRpc con Auth e PostgREST finti)', () => {
  let sim: SimDb;
  const auth = new FakeAuth();
  let ctx: ProdContext;
  const ENV = {
    HQ_MODE: 'supabase',
    NEXT_PUBLIC_SUPABASE_URL: FAKE_URL,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: FAKE_ANON,
    HQ_APP_URL: APP_URL,
  };

  beforeAll(async () => {
    sim = await openSimDb(null);
    auth.addUser({ id: U.giovanni, email: 'giovanni@example.com', name: 'Giovanni' });
    auth.addUser({ id: U.operatore, email: 'operatore.demo@example.com' });
    auth.addUser({ id: U.ospite, email: 'ospite.demo@example.com' });
    ctx = {
      env: ENV,
      deps: fakeDeps({
        auth,
        db: sim.db,
        gatewayFor: (uid): Gateway => new PgGateway(sim.db, uid),
        fetchCalls: [],
        dataClients: [],
      }),
    };
  }, 120_000);
  afterAll(async () => {
    await sim.db.close();
  });

  const rpc = (uid: string, method: string, args: unknown[]) =>
    handleRpc(
      new Request(`${APP_URL}/api/hq/rpc`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: `${COOKIE_NAME}=${encodeURIComponent(auth.login(uid))}`,
        },
        body: JSON.stringify({ method, args }),
      }),
      ctx,
    );
  const json = async (r: Response) =>
    (await r.json()) as { result?: Record<string, unknown>; error?: { code: string; message: string } };

  it('il Capo salva; il secret non è mai nella risposta; l’Operatore e il Viewer vedono solo lo stato', async () => {
    const r = await rpc(U.giovanni, 'setDriveClient', [SP, INPUT]);
    const text = await r.clone().text();
    expect(r.status).toBe(200);
    expect(text).not.toContain(SECRET);
    expect((await json(r)).result).toMatchObject({ configured: true, clientId: ID });
    for (const uid of [U.operatore, U.ospite]) {
      const seen = await json(await rpc(uid, 'getDriveClient', [SP]));
      expect(seen.result).toMatchObject({ configured: true, clientId: null });
    }
  });

  it('chi non è Capo riceve forbidden; argomenti storti = 400 che non ripete il valore', async () => {
    const forbidden = await json(await rpc(U.operatore, 'setDriveClient', [SP, INPUT]));
    expect(forbidden.error?.code).toBe('forbidden');
    const bad = await rpc(U.giovanni, 'setDriveClient', [SP, { clientId: ID, clientSecret: 'nonvalido' }]);
    expect(bad.status).toBe(400);
    const t = await bad.text();
    expect(t).not.toContain('nonvalido');
    const noKeys = await rpc(U.giovanni, 'setDriveClient', [SP, { clientId: ID }]);
    expect(noKeys.status).toBe(400);
  });

  it('il Capo toglie la configurazione', async () => {
    expect((await rpc(U.giovanni, 'clearDriveClient', [SP])).status).toBe(200);
    expect((await json(await rpc(U.operatore, 'getDriveClient', [SP]))).result?.configured).toBe(false);
  });
});
