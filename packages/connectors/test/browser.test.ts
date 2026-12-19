import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const src = join(dirname(fileURLToPath(import.meta.url)), '..', 'src');

function graph(entry: string, seen = new Set<string>()): Set<string> {
  if (seen.has(entry)) return seen;
  seen.add(entry);
  const text = readFileSync(entry, 'utf8');
  for (const m of text.matchAll(/(?:import|export)[^'"]*?from\s+'(\.[^']+)'/g))
    graph(resolve(dirname(entry), m[1] as string), seen);
  return seen;
}

describe('@hq/connectors nel browser', () => {
  it('il punto d’ingresso principale non raggiunge moduli di Node né la radice di @hq/core', () => {
    const files = [...graph(join(src, 'index.ts'))];
    const offenders = files.filter((f) => {
      const t = readFileSync(f, 'utf8');
      return /from\s+'node:|require\('node:/.test(t) || /from\s+'@hq\/core'/.test(t);
    });
    expect(offenders).toEqual([]);
  });
});
