import { cpSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

/**
 * Compila il processo principale dell'app (e la guardia delle azioni) in `dist/`. Il codice del runtime gira in Node con
 * il type stripping dei `.ts`; Electron no, quindi si impacchetta tutto con esbuild. Resta fuori solo il modulo nativo
 * del portachiavi (`@napi-rs/keyring`), che `stage.ts` copia a parte, e `sharp`, che nell'app installata non c'è: le
 * immagini generate arrivano senza ritaglio, e lo si dice (decisione 554).
 */
const here = dirname(fileURLToPath(import.meta.url));
const app = join(here, '..');
const dist = join(app, 'dist', 'bundle');

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });

const common = {
  bundle: true,
  platform: 'node',
  target: 'node24',
  sourcemap: false,
  logLevel: 'info',
  legalComments: 'none',
} as const;

// moduli CommonJS inclusi nel pacchetto ESM chiedono `require`: lo si ricava dall'URL del file
const esmBanner =
  "import { createRequire as __hqCreateRequire } from 'node:module'; const require = __hqCreateRequire(import.meta.url);";

await build({
  ...common,
  entryPoints: [join(app, 'src', 'main.ts')],
  outfile: join(dist, 'main.mjs'),
  format: 'esm',
  external: ['electron', '@napi-rs/keyring', 'sharp'],
  banner: { js: esmBanner },
});

await build({
  ...common,
  entryPoints: [join(app, '..', '..', 'packages', 'core', 'src', 'guard', 'hq-action-guard.ts')],
  outfile: join(dist, 'guard.mjs'),
  format: 'esm',
  banner: { js: esmBanner },
});

await build({
  ...common,
  entryPoints: [join(app, 'src', 'preload.ts')],
  outfile: join(dist, 'preload.cjs'),
  format: 'cjs',
  external: ['electron'],
});

cpSync(join(app, 'src', 'ui'), join(dist, 'ui'), { recursive: true });
console.log(`bundle pronto in ${dist}`);
