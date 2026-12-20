import { DEMO_USER_IDS, WORKSPACE_IDS } from '@hq/core';
import { f } from '@hq/db';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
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

  it('un solo runtime (PGlite e worker) per processo, anche se il modulo si ricarica', async () => {
    expect(await getRuntime()).toBe(rt);
    // come un ricaricamento a caldo: il modulo si rivaluta, il runtime resta quello del processo
    vi.resetModules();
    const again = (await import('./runtime.ts')) as typeof import('./runtime.ts');
    expect(again.getRuntime).not.toBe(getRuntime);
    expect(await again.getRuntime()).toBe(rt);
  });

  it('con HQ_MODE=simulated il cookie demo identifica la persona e signIn lo imposta', async () => {
    const s = await body(await handleRpc(rpc('getSession', [], { uid: U.giovanni })));
    expect((s.result as { displayName: string }).displayName).toBe('Giovanni');
    // il flag che decide se il menu mostra "Telefono" (solo il simulatore lo manda true)
    expect((s.result as { simulated?: boolean }).simulated).toBe(true);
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
  it('SSE: nessun evento di un workspace a chi non ne è membro; chi ne esce smette di riceverli', async () => {
    const SP = WORKSPACE_IDS.salesProcess;
    const ctl = new AbortController();
    const res = await handleEvents(
      new Request(`${BASE}/api/hq/events`, { headers: { cookie: `hq_uid=${U.socio}` }, signal: ctl.signal }),
      { recheckMs: 25 },
    );
    expect(res.status).toBe(200);
    const reader = (res.body as ReadableStream<Uint8Array>).getReader();
    const dec = new TextDecoder();
    let buf = '';
    const pump = (async () => {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) return;
        buf += dec.decode(value);
      }
    })();
    const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
    rt.hub.runEvent(WORKSPACE_IDS.giovanni, { id: 'evento-segreto' } as never);
    rt.hub.topics(WORKSPACE_IDS.giovanni, 'drafts');
    rt.hub.runEvent(SP, { id: 'evento-visibile' } as never);
    await sleep(120);
    expect(buf).toContain('evento-visibile');
    expect(buf).not.toContain('evento-segreto');
    expect(buf).not.toContain(WORKSPACE_IDS.giovanni);

    // il Socio esce dal workspace: al controllo successivo il flusso non porta più nulla e si chiude
    await rt.gateway(null).delete('members', [f.eq('workspace_id', SP), f.eq('user_id', U.socio)]);
    await Promise.race([pump, sleep(2_000)]);
    rt.hub.runEvent(SP, { id: 'evento-dopo-uscita' } as never);
    await sleep(60);
    expect(buf).not.toContain('evento-dopo-uscita');
    expect(rt.hub.size).toBe(0);
    ctl.abort();

    // e senza workspace non si riapre
    const again = await handleEvents(
      new Request(`${BASE}/api/hq/events`, { headers: { cookie: `hq_uid=${U.socio}` } }),
    );
    expect(again.status).toBe(403);
  });
});
