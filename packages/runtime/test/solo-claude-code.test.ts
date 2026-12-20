import { readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Decisione 241 ("sempre Claude Code"): gli agenti lavorano solo con la CLI di Claude Code della persona. Nessun SDK
 * né chiamata HTTP all'API di Anthropic in nessun pacchetto o app del repository. Il test legge i sorgenti: restano
 * escluse le righe di commento/documentazione e i test che verificano che la chiave NON passi al processo.
 */
const ROOT = resolve(fileURLToPath(new URL('../../..', import.meta.url)));
const SKIP_DIRS = new Set([
  'node_modules',
  '.git',
  '.next',
  'dist',
  'build',
  '.turbo',
  'coverage',
  '.vercel',
  'workspace',
  // copie di lavoro temporanee degli agenti (.claude/worktrees): non fanno parte del repository
  '.claude',
]);
const CODE_EXT = new Set(['.ts', '.tsx', '.mts', '.cts', '.js', '.mjs', '.cjs', '.json', '.sql']);

function* walk(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue;
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) yield* walk(p);
    else if (CODE_EXT.has(extname(name))) yield p;
  }
}

const host = ['api', 'anthropic', 'com'].join('.');
const sdk = ['@anthropic-ai', '/'].join('');
const envName = ['ANTHROPIC', 'API', 'KEY'].join('_');
const authName = ['ANTHROPIC', 'AUTH', 'TOKEN'].join('_');
const isComment = (line: string) => /^\s*(\/\/|\*|\/\*)/.test(line);
const rel = (f: string) => relative(ROOT, f).split(sep).join('/');
const SELF = 'packages/runtime/test/solo-claude-code.test.ts';
/** Il solo punto che nomina le variabili: l'esecutore le toglie dall'ambiente del processo. */
const ENV_ALLOWED = new Set(['packages/core/src/executor/local-cli.ts']);

function sources(): Array<{ file: string; lines: string[] }> {
  return [...walk(ROOT)]
    .map((f) => ({ file: rel(f), lines: readFileSync(f, 'utf8').split(/\r?\n/) }))
    .filter(
      (s) =>
        s.file !== SELF &&
        s.file !== 'pnpm-lock.yaml' &&
        !s.file.startsWith('apps/web/public/') &&
        !s.file.endsWith('package-lock.json'),
    );
}

describe('solo Claude Code, mai l’API di Anthropic (decisione 241)', () => {
  const all = sources();

  it('il repository è stato letto davvero', () => {
    expect(all.length).toBeGreaterThan(200);
    expect(all.some((s) => s.file === 'packages/core/src/executor/local-cli.ts')).toBe(true);
  });

  it('nessun pacchetto dipende da un SDK di Anthropic', () => {
    const offenders: string[] = [];
    for (const s of all) {
      if (!s.file.endsWith('package.json')) continue;
      const json = JSON.parse(s.lines.join('\n')) as Record<string, Record<string, string> | undefined>;
      for (const field of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'])
        for (const name of Object.keys(json[field] ?? {}))
          if (name.startsWith(sdk)) offenders.push(`${s.file}: ${name}`);
    }
    expect(offenders).toEqual([]);
    const lock = readFileSync(join(ROOT, 'pnpm-lock.yaml'), 'utf8');
    expect(lock).not.toContain(sdk);
  });

  it('nessun import dell’SDK e nessun indirizzo dell’API nel codice', () => {
    const offenders: string[] = [];
    for (const s of all) {
      if (s.file.endsWith('.json')) continue;
      s.lines.forEach((line, i) => {
        if (isComment(line)) return;
        if (line.includes(sdk) || line.includes(host))
          offenders.push(`${s.file}:${i + 1}: ${line.trim().slice(0, 120)}`);
      });
    }
    expect(offenders).toEqual([]);
  });

  it('la chiave dell’API è nominata solo dove viene tolta dall’ambiente delle run, o nei test che lo verificano', () => {
    const offenders: string[] = [];
    for (const s of all) {
      const isTest = /(^|\/)(test|tests)\//.test(s.file) || /\.test\.(ts|tsx)$/.test(s.file);
      if (isTest || ENV_ALLOWED.has(s.file)) continue;
      s.lines.forEach((line, i) => {
        if (isComment(line)) return;
        if (line.includes(envName) || line.includes(authName))
          offenders.push(`${s.file}:${i + 1}: ${line.trim().slice(0, 120)}`);
      });
    }
    expect(offenders).toEqual([]);
  });

  it('l’esecutore di produzione toglie la chiave dall’ambiente del processo (default)', () => {
    const src = readFileSync(join(ROOT, 'packages/core/src/executor/local-cli.ts'), 'utf8');
    expect(src).toContain(`k !== '${envName}'`);
    expect(src).toContain(`k !== '${authName}'`);
    expect(src).toMatch(/inheritApiKeyEnv/);
  });
});
