import { DEMO_USER_IDS, WORKSPACE_IDS } from '@hq/core';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { handleEvents, handleRpc } from './backend.ts';
import { getRuntime, type Runtime } from './runtime.ts';

const U = DEMO_USER_IDS;
const BASE = 'http://localhost:3200';
const RT_KEY = Symbol.for('hq.web.runtime');
const savedMode = process.env.HQ_MODE;

function rpc(
  method: string,
  args: unknown,
  opts: { uid?: string; headers?: Record<string, string>; raw?: string } = {},
): Request {
  return new Request(`${BASE}/api/hq/rpc`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(opts.uid ? { cookie: `hq_uid=${opts.uid}` } : {}),
      ...opts.headers,
    },
    body: opts.raw ?? JSON.stringify({ method, args }),
  });
}

async function body(res: Response): Promise<{ result?: unknown; error?: { code: string; message: string } }> {
  return (await res.json()) as { result?: unknown; error?: { code: string; message: string } };
}

describe('route /api/hq (identità demo e richieste)', () => {
  let rt: Runtime;

  beforeAll(async () => {
    process.env.HQ_MODE = 'simulated';
    rt = await getRuntime({ dataDir: null, driveDir: null, stateFile: null, llmDelayMs: 0, workers: false });
  }, 60_000);
  afterEach(() => {
    process.env.HQ_MODE = 'simulated';
  });
  afterAll(async () => {
    await rt.close();
    delete (globalThis as Record<symbol, unknown>)[RT_KEY];
    if (savedMode === undefined) delete process.env.HQ_MODE;
    else process.env.HQ_MODE = savedMode;
  });

  it('con HQ_MODE=simulated il cookie demo identifica la persona e signIn lo imposta', async () => {
    const s = await body(await handleRpc(rpc('getSession', [], { uid: U.giovanni })));
    expect((s.result as { displayName: string }).displayName).toBe('Giovanni');
    const res = await handleRpc(rpc('signIn', [{ method: 'google', email: 'socio.demo@example.com' }]));
    expect(res.status).toBe(200);
    expect(res.headers.get('set-cookie')).toContain(`hq_uid=${U.socio}`);
    expect(res.headers.get('set-cookie')).toContain('HttpOnly');
  });

  it('senza HQ_MODE=simulated (live o non impostato) l’identità demo è rifiutata', async () => {
    for (const mode of ['live', undefined, 'SIMULATED']) {
      if (mode === undefined) delete process.env.HQ_MODE;
      else process.env.HQ_MODE = mode;
      const who = await handleRpc(rpc('listMemberships', [], { uid: U.giovanni }));
      expect(who.status, String(mode)).toBe(503);
      expect((await body(who)).result).toBeUndefined();
      const sign = await handleRpc(rpc('signIn', [{ method: 'google', email: 'giovanni@example.com' }]));
      expect(sign.status, String(mode)).toBe(503);
      expect(sign.headers.get('set-cookie')).toBeNull();
      const ev = await handleEvents(
        new Request(`${BASE}/api/hq/events`, { headers: { cookie: `hq_uid=${U.giovanni}` } }),
      );
      expect(ev.status, String(mode)).toBe(503);
    }
  });

  it('solo JSON della stessa origine; metodo e argomenti validati', async () => {
    const text = await handleRpc(
      rpc('getSession', [], { uid: U.giovanni, headers: { 'content-type': 'text/plain' } }),
    );
    expect(text.status).toBe(403);
    const cross = await handleRpc(
      rpc('getSession', [], { uid: U.giovanni, headers: { origin: 'http://evil.example' } }),
    );
    expect(cross.status).toBe(403);
    const same = await handleRpc(rpc('getSession', [], { uid: U.giovanni, headers: { origin: BASE } }));
    expect(same.status).toBe(200);

    for (const raw of ['null', '[]', '42', '{"method":"getSession","args":"x"}', 'non json'])
      expect((await handleRpc(rpc('', null, { uid: U.giovanni, raw }))).status, raw).toBe(400);
    const unknown = await handleRpc(rpc('asService', [], { uid: U.giovanni }));
    expect(unknown.status).toBe(400);
    expect((await body(unknown)).error?.code).toBe('invalid');
    const bad = await handleRpc(rpc('listDrafts', ['x'], { uid: U.giovanni }));
    expect(bad.status).toBe(400);
    // un cookie che non è un uuid non diventa un'identità
    const forged = await handleRpc(rpc('listMemberships', [], { uid: "' or 1=1 --" }));
    expect(forged.status).toBe(403);
  });

  it('il workspace personale del Capo non è visibile agli altri', async () => {
    const r = await handleRpc(rpc('listClients', [WORKSPACE_IDS.giovanni], { uid: U.socio }));
    expect(r.status).toBe(403);
  });
});
