import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

const roots = ['../', '../../../../packages/ui/src/'].map((p) => fileURLToPath(new URL(p, import.meta.url)));

it('le misure del contenitore si scrivono `@max-xl:`: con `max-` davanti Tailwind non genera niente e tace', () => {
  const wrong = roots.flatMap((root) =>
    readdirSync(root, { recursive: true, encoding: 'utf8' })
      .filter((f) => f.endsWith('.tsx'))
      .filter((f) => /\bmax-@[\w[]/.test(readFileSync(join(root, f), 'utf8'))),
  );
  expect(wrong).toEqual([]);
});
