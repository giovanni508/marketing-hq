import { afterEach, describe, expect, it, vi } from 'vitest';
import { BackendDataSource } from './backend-source.ts';
import type { ImportUploadFile } from './types.ts';

/**
 * Caricamento dei file dell'import in produzione: il token arriva da `/api/hq/realtime-token`, che risponde
 * `{ result: { accessToken } }` (prima il codice leggeva `accessToken` a nudo e ogni caricamento falliva).
 */
const WS = '00000000-0000-4000-8000-000000000002';
const IMPORT = '22222222-2222-4222-8222-222222222222';
const supabase = { url: 'https://fake-ref.supabase.co', anonKey: 'sb_publishable_x' };
const file: ImportUploadFile = {
  name: 'chat.txt',
  mimeType: 'text/plain',
  size: 4,
  bytes: new TextEncoder().encode('ciao'),
};

afterEach(() => vi.unstubAllGlobals());

function stubFetch(tokenResponse: () => Response) {
  const calls: { url: string; auth: string | null; method: string }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = String(input);
      const headers = new Headers(init?.headers);
      calls.push({ url, auth: headers.get('authorization'), method: init?.method ?? 'GET' });
      if (url === '/api/hq/realtime-token') return tokenResponse();
      if (url.startsWith(`${supabase.url}/storage/v1/object/hq-import/`))
        return new Response('{"Key":"ok"}', { status: 200 });
      if (url === '/api/hq/rpc')
        return new Response(JSON.stringify({ result: { id: IMPORT, status: 'queued' } }));
      return new Response('{}', { status: 404 });
    }),
  );
  return calls;
}

describe('caricamento dei file dell’import in produzione', () => {
  it('legge il token da result.accessToken, carica nel bucket con quel token e poi avvia l’import', async () => {
    const calls = stubFetch(
      () =>
        new Response(
          JSON.stringify({ result: { accessToken: 'tok-persona', expiresAt: '2030-01-01T00:00:00Z' } }),
        ),
    );
    const progress: number[] = [];
    const imp = await new BackendDataSource({ supabase }).uploadImportFiles(WS, IMPORT, [file], (d) =>
      progress.push(d),
    );
    expect(imp).toMatchObject({ id: IMPORT, status: 'queued' });
    expect(progress).toEqual([1]);
    const upload = calls.find((c) => c.url.includes('/storage/v1/object/hq-import/'));
    expect(upload?.url).toBe(`${supabase.url}/storage/v1/object/hq-import/${WS}/${IMPORT}/chat.txt`);
    expect(upload?.auth).toBe('Bearer tok-persona');
    expect(calls.at(-1)?.url).toBe('/api/hq/rpc');
  });

  it('senza sessione (token negato o risposta senza token) dice di accedere di nuovo e non carica nulla', async () => {
    for (const make of [
      () =>
        new Response(JSON.stringify({ error: { code: 'forbidden', message: 'Accedi' } }), { status: 403 }),
      () => new Response(JSON.stringify({ result: {} })),
      () => new Response(JSON.stringify({ accessToken: 'a-nudo' })),
    ]) {
      const calls = stubFetch(make);
      await expect(new BackendDataSource({ supabase }).uploadImportFiles(WS, IMPORT, [file])).rejects.toThrow(
        /Sessione scaduta/,
      );
      expect(calls.some((c) => c.url.includes('/storage/'))).toBe(false);
    }
  });

  it('in simulazione (senza Supabase) i file passano dal server, un file alla volta', async () => {
    const calls = stubFetch(() => new Response('{}', { status: 500 }));
    await new BackendDataSource({ supabase: null }).uploadImportFiles(WS, IMPORT, [file]);
    expect(calls.map((c) => c.url)).toEqual(['/api/hq/rpc', '/api/hq/rpc']);
  });
});
