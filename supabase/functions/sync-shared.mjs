#!/usr/bin/env node
// Copia accanto alle Edge Function il codice del core e dello store del bot che serve a Deno (e nient'altro).
//
// Perché una copia e non un import relativo verso `packages/`: `supabase functions deploy` impacchetta solo la cartella
// `supabase/functions` (con il Docker o con `--use-api`); i file fuori non ci sono. Il core è già scritto per questo
// (niente `node:*`, import con estensione `.ts`, la sola dipendenza è `zod`), quindi basta copiarlo: nessuna seconda
// implementazione da tenere allineata. La copia vive in `_shared/hq/` (nel .gitignore: si rigenera) e va rifatta prima di
// ogni deploy: `pnpm edge:sync`. Il test `packages/core/test/edge-sync.test.ts` verifica che la copia sia completa e che
// non entri nulla che Deno non sa leggere.
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(here, '..', '..');

/** Specificatori "nudi" che l'import map di ogni funzione sa risolvere. */
export const ALLOWED_BARE = new Set(['zod', '@hq/core']);

/** Radici: dove parte la copia, e dove finisce (relativo a `_shared/hq/`). */
const PLAN = [
  { name: 'core', base: 'packages/core/src', entries: ['edge.ts'] },
  {
    name: 'db',
    base: 'packages/db/src/store',
    entries: ['telegram.ts', 'supabase-gateway.ts'],
  },
];

function importsOf(source) {
  const out = [];
  for (const m of source.matchAll(/(?:^|\n)\s*(?:import|export)\s[^'"`;]*?from\s*['"]([^'"]+)['"]/g)) out.push(m[1]);
  for (const m of source.matchAll(/(?:^|\n)\s*import\s*['"]([^'"]+)['"]/g)) out.push(m[1]);
  for (const m of source.matchAll(/\bimport\(\s*['"]([^'"]+)['"]\s*\)/g)) out.push(m[1]);
  return out;
}

export function collect(repoRoot = REPO) {
  const files = new Map(); // percorso assoluto -> destinazione relativa a _shared/hq
  const problems = [];
  for (const part of PLAN) {
    const base = join(repoRoot, part.base);
    const visit = (file) => {
      if (files.has(file)) return;
      if (!existsSync(file)) {
        problems.push(`file mancante: ${relative(repoRoot, file)}`);
        return;
      }
      files.set(file, join(part.name, relative(base, file)));
      for (const spec of importsOf(readFileSync(file, 'utf8'))) {
        if (spec.startsWith('node:')) problems.push(`${relative(repoRoot, file)}: import di ${spec} (non esiste in Deno)`);
        else if (spec.startsWith('.')) {
          const target = resolve(dirname(file), spec);
          if (!target.startsWith(base + sep)) problems.push(`${relative(repoRoot, file)}: ${spec} esce da ${part.base}`);
          else visit(target);
        } else if (!ALLOWED_BARE.has(spec)) problems.push(`${relative(repoRoot, file)}: import "${spec}" non previsto nell'import map`);
      }
    };
    for (const e of part.entries) visit(join(base, e));
  }
  return { files, problems };
}

/** Copia i file in `outDir` (default `supabase/functions/_shared/hq`). Restituisce l'elenco e i problemi. */
export function sync({ repoRoot = REPO, outDir = join(repoRoot, 'supabase', 'functions', '_shared', 'hq') } = {}) {
  const { files, problems } = collect(repoRoot);
  if (problems.length) return { copied: [], problems };
  rmSync(outDir, { recursive: true, force: true });
  const copied = [];
  for (const [src, dest] of files) {
    const to = join(outDir, dest);
    mkdirSync(dirname(to), { recursive: true });
    cpSync(src, to);
    copied.push(dest.split(sep).join('/'));
  }
  writeFileSync(
    join(outDir, 'LEGGIMI.txt'),
    'Copia generata da supabase/functions/sync-shared.mjs: non modificare qui, modifica packages/ e rilancia `pnpm edge:sync`.\n',
  );
  return { copied, problems: [] };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { copied, problems } = sync();
  if (problems.length) {
    console.error(problems.join('\n'));
    process.exit(1);
  }
  console.log(`copiati ${copied.length} file in supabase/functions/_shared/hq`);
}
