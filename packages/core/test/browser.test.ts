import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const src = join(dirname(fileURLToPath(import.meta.url)), '..', 'src');

/** Tutti i file raggiunti da un modulo seguendo gli import e gli export relativi. */
function graph(entry: string, seen = new Set<string>()): Set<string> {
  if (seen.has(entry)) return seen;
  seen.add(entry);
  const text = readFileSync(entry, 'utf8');
  for (const m of text.matchAll(/(?:import|export)[^'"]*?from\s+'(\.[^']+)'/g))
    graph(resolve(dirname(entry), m[1] as string), seen);
  return seen;
}

describe('@hq/core/browser', () => {
  it('non raggiunge moduli di Node (il bundle client di Next.js non li risolve)', () => {
    for (const entry of ['browser.ts', 'fixtures/index.ts']) {
      const offenders = [...graph(join(src, entry))].filter((f) =>
        /from\s+'node:|require\('node:/.test(readFileSync(f, 'utf8')),
      );
      expect(offenders, entry).toEqual([]);
    }
  });
});
