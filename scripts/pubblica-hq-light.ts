/**
 * Pubblica `hq-light/` nel repo a sé https://github.com/giovanni508/hq-Light (decisione 458): la radice di quel repo è
 * il contenuto di `hq-light/`, con la sua storia (`git subtree split`). La copia resta anche qui, nel repo principale.
 * Chi usa la light la clona e, a ogni avvio, la Regia fa `git pull --ff-only`: così riceve gli aggiornamenti.
 *
 *   pnpm hq-light:pubblica              controlla che hq-light/ sia allineata e committata, poi pubblica su main
 *   pnpm hq-light:pubblica --prova      fa tutto tranne il push
 *
 * Da lanciare dopo ogni push del repo principale che cambia hq-light/.
 */
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const REPO = 'https://giovanni508@github.com/giovanni508/hq-Light.git';
const BRANCH = 'hq-light-export';
const root = fileURLToPath(new URL('..', import.meta.url));
const prova = process.argv.includes('--prova');

const git = (...args: string[]): string =>
  execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }).trim();

execFileSync(process.execPath, ['scripts/genera-hq-light.ts', '--controlla'], {
  cwd: root,
  stdio: 'inherit',
});
if (git('status', '--porcelain', '--', 'hq-light')) {
  console.error('hq-light/ ha modifiche non committate: fai prima il commit nel repo principale.');
  process.exit(1);
}
const commit = git('subtree', 'split', '--prefix', 'hq-light', '-b', BRANCH);
console.log(`hq-light/ estratta: ${commit.slice(0, 7)} (ramo locale ${BRANCH}).`);
if (prova) {
  console.log('Prova: nessun push.');
} else {
  git('push', REPO, `${BRANCH}:main`);
  console.log('Pubblicata su https://github.com/giovanni508/hq-Light (main).');
}
