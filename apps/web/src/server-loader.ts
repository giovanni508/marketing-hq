import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import * as prod from '../server/prod/backend.ts';

/**
 * Carica il livello server di HQ (`apps/web/server/backend.ts`) con un import a runtime che il bundler non
 * segue: gira con Node e il suo TypeScript nativo, come la demo di `@hq/db`. Così PGlite, il Drive su disco e
 * gli altri moduli Node non finiscono nel bundle di Next. Un solo caricamento per processo.
 */
export interface Backend {
  handleRpc(req: Request): Promise<Response>;
  handleEvents(req: Request): Promise<Response>;
  handlePush(req: Request): Promise<Response>;
  warmUp(): Promise<void>;
}

/**
 * Con `HQ_MODE=supabase` (Vercel) il server è `server/prod`, importato STATICAMENTE: Next lo impacchetta nella funzione
 * (decisione 215). Con `HQ_MODE=simulated` resta il caricamento a runtime del server simulato; senza, 503 come prima.
 * `server/prod` non importa mai PGlite né `runtime.ts`.
 */
export type ProdBackend = typeof prod;
export const isProduction = (env: Record<string, string | undefined> = process.env): boolean =>
  env.HQ_MODE === 'supabase';

const KEY = Symbol.for('hq.web.backend-module');
type G = typeof globalThis & { [KEY]?: Promise<Backend> };

function serverDir(): string {
  for (const base of [process.cwd(), join(process.cwd(), 'apps', 'web')]) {
    const dir = join(base, 'server');
    if (existsSync(join(dir, 'backend.ts'))) return dir;
  }
  throw new Error('cartella server/ di apps/web non trovata: avvia Next dalla cartella apps/web');
}

export function loadBackend(): Promise<Backend> {
  const g = globalThis as G;
  if (!g[KEY]) {
    const p = (async () => {
      const url = pathToFileURL(join(serverDir(), 'backend.ts')).href;
      return (await import(/* webpackIgnore: true */ /* turbopackIgnore: true */ url)) as Backend;
    })();
    // un caricamento fallito non resta in memoria: al prossimo tentativo si riprova
    p.catch(() => {
      if (g[KEY] === p) g[KEY] = undefined;
    });
    g[KEY] = p;
  }
  return g[KEY] as Promise<Backend>;
}

/** Messaggio per il browser quando in questa installazione il server di HQ non c'è (es. un hosting). */
export const NO_BACKEND_MESSAGE =
  "Questa installazione non ha il server di HQ: gira solo sul computer in modalità demo. Per provare l'app online apri l'indirizzo con ?dati=fixture (dati dimostrativi).";

/** Esegue una route del backend; se il backend non si carica risponde JSON 503 invece di una pagina d'errore. */
export async function withBackend(run: (b: Backend) => Promise<Response>): Promise<Response> {
  if (isProduction()) return run(prod);
  let backend: Backend;
  try {
    backend = await loadBackend();
  } catch (e) {
    console.error('[hq] server di HQ non disponibile:', (e as Error).message);
    return new Response(JSON.stringify({ error: { code: 'offline', message: NO_BACKEND_MESSAGE } }), {
      status: 503,
      headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
    });
  }
  return run(backend);
}

/** Route di accesso e token Realtime: esistono solo con `HQ_MODE=supabase`, altrimenti JSON 404. */
export async function withProd(run: (b: ProdBackend) => Promise<Response>): Promise<Response> {
  if (isProduction()) return run(prod);
  return new Response(
    JSON.stringify({
      error: { code: 'not_found', message: 'L’accesso con Supabase non è attivo (HQ_MODE=supabase).' },
    }),
    { status: 404, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } },
  );
}
