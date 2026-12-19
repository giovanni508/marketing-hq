import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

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
    const url = pathToFileURL(join(serverDir(), 'backend.ts')).href;
    g[KEY] = import(/* webpackIgnore: true */ /* turbopackIgnore: true */ url) as Promise<Backend>;
  }
  return g[KEY] as Promise<Backend>;
}
