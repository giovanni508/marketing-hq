import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '..', '..', '..', '..');

/** Pacchetti del monorepo con le loro entrate (come in `exports`). */
const PACKAGES: Record<string, string> = {
  '@hq/core': 'packages/core/src/index.ts',
  '@hq/costs': 'packages/costs/src/index.ts',
  '@hq/connectors': 'packages/connectors/src/index.ts',
  '@hq/db/supabase': 'packages/db/src/supabase.ts',
};
/** Ciò che il server di produzione non deve MAI raggiungere (docs/PRODUZIONE.md, decisione 215). */
const FORBIDDEN_SPECIFIERS = [
  '@electric-sql/pglite',
  '@hq/db',
  '@hq/db/pglite',
  '@hq/db/testing',
  '@hq/drive',
  '@hq/runtime',
  '@hq/evals',
];
const FORBIDDEN_FILES = [
  /server[\\/]runtime\.ts$/,
  /server[\\/]sim-db\.ts$/,
  /fake-claude\.ts$/,
  /fake-plan\.ts$/,
  /sim-phone\.ts$/,
  /telegram[\\/](server|real|person-actions)\.ts$/,
  /server[\\/]hub\.ts$/,
  /pglite/i,
];

const IMPORT_RE =
  /(?:^|\n)\s*(?:import|export)\s[^'"`;]*?from\s*['"]([^'"]+)['"]|(?:^|\n)\s*import\s*['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g;

/** Grafo degli import STATICI (e `import()` letterali) raggiungibili da un file, senza uscire dal repository. */
function graph(entry: string): { files: Set<string>; bare: Set<string> } {
  const files = new Set<string>();
  const bare = new Set<string>();
  const visit = (file: string) => {
    if (files.has(file)) return;
    files.add(file);
    const src = readFileSync(file, 'utf8');
    // i `import type` non esistono a runtime
    const code = src.replace(/(^|\n)\s*(import|export)\s+type\s[^;]*?from\s*['"][^'"]+['"];?/g, '$1');
    for (const m of code.matchAll(IMPORT_RE)) {
      const spec = (m[1] ?? m[2] ?? m[3]) as string;
      if (spec.startsWith('.')) {
        const target = resolve(dirname(file), spec);
        if (/\.(ts|tsx)$/.test(target) && existsSync(target)) visit(target);
        continue;
      }
      bare.add(spec);
      const entryOfPkg = PACKAGES[spec];
      if (entryOfPkg) visit(join(repo, entryOfPkg));
    }
  };
  visit(entry);
  return { files, bare };
}

describe('server/prod: grafo degli import (decisione 215)', () => {
  const { files, bare } = graph(join(here, 'backend.ts'));

  it('non raggiunge PGlite, runtime.ts, il Claude finto, il Drive su disco né il telefono simulato', () => {
    const bad = [...files].filter((f) => FORBIDDEN_FILES.some((re) => re.test(f)));
    expect(bad).toEqual([]);
    expect([...bare].filter((s) => FORBIDDEN_SPECIFIERS.includes(s))).toEqual([]);
  });

  it('il grafo è davvero percorso: arriva a service.ts, ai contratti e allo store su Supabase', () => {
    const names = [...files].map((f) => f.replace(/\\/g, '/'));
    expect(names.some((f) => f.endsWith('apps/web/server/service.ts'))).toBe(true);
    expect(names.some((f) => f.endsWith('packages/db/src/store/supabase-store.ts'))).toBe(true);
    expect(names.some((f) => f.endsWith('packages/core/src/contracts/client.ts'))).toBe(true);
    expect(bare.has('@supabase/ssr')).toBe(true);
  });

  it('il controllo funziona: dal runtime simulato PGlite si raggiunge', () => {
    const sim = graph(join(here, '..', 'runtime.ts'));
    expect([...sim.files].some((f) => FORBIDDEN_FILES.some((re) => re.test(f)))).toBe(true);
  });
});
