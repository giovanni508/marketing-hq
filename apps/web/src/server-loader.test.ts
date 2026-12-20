import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NO_BACKEND_MESSAGE, withBackend } from './server-loader';

describe('withBackend', () => {
  afterEach(() => vi.restoreAllMocks());

  it('senza la cartella server/ risponde JSON 503 con un messaggio chiaro, non una pagina d’errore', async () => {
    vi.spyOn(process, 'cwd').mockReturnValue(mkdtempSync(join(tmpdir(), 'hq-no-backend-')));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const res = await withBackend(async () => new Response('non deve arrivare qui'));
    expect(res.status).toBe(503);
    expect(res.headers.get('content-type')).toBe('application/json');
    expect(await res.json()).toEqual({ error: { code: 'offline', message: NO_BACKEND_MESSAGE } });
  });
});
