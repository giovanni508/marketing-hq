import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NO_BACKEND_MESSAGE, withBackend, withProd } from './server-loader';

describe('withBackend', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it('senza la cartella server/ risponde JSON 503 con un messaggio chiaro, non una pagina d’errore', async () => {
    vi.spyOn(process, 'cwd').mockReturnValue(mkdtempSync(join(tmpdir(), 'hq-no-backend-')));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const res = await withBackend(async () => new Response('non deve arrivare qui'));
    expect(res.status).toBe(503);
    expect(res.headers.get('content-type')).toBe('application/json');
    expect(await res.json()).toEqual({ error: { code: 'offline', message: NO_BACKEND_MESSAGE } });
  });

  it('con HQ_MODE=supabase usa il server di produzione (import statico), anche senza la cartella server/', async () => {
    vi.stubEnv('HQ_MODE', 'supabase');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', '');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', '');
    vi.spyOn(process, 'cwd').mockReturnValue(mkdtempSync(join(tmpdir(), 'hq-no-backend-')));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const res = await withBackend((b) =>
      b.handleRpc(
        new Request('https://hq.example.app/api/hq/rpc', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: '{"method":"getSession"}',
        }),
      ),
    );
    // arriva al server di produzione, che dice cosa manca nella configurazione (non il messaggio del server assente)
    expect(res.status).toBe(503);
    expect(((await res.json()) as { error: { message: string } }).error.message).toMatch(/SUPABASE_URL/);
  });

  it('le route di accesso (/auth/*, realtime-token) esistono solo con HQ_MODE=supabase: altrimenti JSON 404', async () => {
    vi.stubEnv('HQ_MODE', 'simulated');
    const res = await withProd(async () => new Response('non deve arrivare qui'));
    expect(res.status).toBe(404);
    expect(res.headers.get('content-type')).toBe('application/json');
  });
});
