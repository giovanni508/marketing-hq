/**
 * Rigenera `hq-light/` dalle fonti della versione web (decisione 422). Da lanciare dopo ogni modifica che cambia
 * agenti, prompt, regole, connettori o chat della web:
 *
 *   pnpm hq-light              scrive i file generati e toglie quelli vecchi
 *   pnpm hq-light --controlla  non scrive nulla: esce con errore se hq-light/ non è allineata
 *
 * I file scritti a mano (`LEGGIMI.md`, `AVVIO.md`) non si toccano.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CARTELLE_GENERATE, generaHqLight } from './hq-light/genera.ts';

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const destinazione = join(repoRoot, 'hq-light');
const soloControllo = process.argv.includes('--controlla');

function fileIn(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((d) => d.isFile())
    .map((d) => relative(destinazione, join(d.parentPath, d.name)).split(sep).join('/'));
}

const generati = generaHqLight(repoRoot);
const diversi: string[] = [];
for (const [percorso, contenuto] of generati) {
  const file = join(destinazione, percorso);
  const attuale = existsSync(file) ? readFileSync(file, 'utf8') : null;
  if (attuale === contenuto) continue;
  diversi.push(percorso);
  if (!soloControllo) {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, contenuto);
  }
}
const vecchi = CARTELLE_GENERATE.flatMap((c) => fileIn(join(destinazione, c))).filter(
  (p) => !generati.has(p),
);
if (!soloControllo) for (const p of vecchi) rmSync(join(destinazione, p));

if (soloControllo) {
  if (diversi.length + vecchi.length > 0) {
    console.error(
      `hq-light/ non è allineata alla web: ${[...diversi, ...vecchi.map((v) => `${v} (da togliere)`)].join(', ')}.\nLancia: pnpm hq-light`,
    );
    process.exit(1);
  }
  console.log(`hq-light/ è allineata alla web (${generati.size} file generati).`);
} else {
  console.log(
    `hq-light/ rigenerata: ${generati.size} file generati, ${diversi.length} aggiornati, ${vecchi.length} tolti.`,
  );
}
