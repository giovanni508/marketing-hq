/**
 * Scenario del cliente immaginario da riga di comando.
 *   node server/scenario/cli.ts                       (modo finto, nessun consumo)
 *   node server/scenario/cli.ts --modo reale --confermo-consumo --fasi P0,P1 --out <cartella>
 *   node server/scenario/cli.ts --modo reale --confermo-consumo --solo workflow-bozza,report-mensile-kpi
 * Il modo vero usa Claude Code della persona (`HQ_CLAUDE_BIN`) con l'abbonamento; GHL e Meta sono i server finti.
 */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { leggiArgomenti } from './argomenti.ts';
import { eseguiScenario } from './scenario.ts';

/** Non parte (argomenti, cartella già usata, Claude Code vecchio): una riga leggibile e uscita 2. */
function nonParte(e: unknown): never {
  console.error((e as Error).message);
  process.exit(2);
}

let argomenti: ReturnType<typeof leggiArgomenti>;
try {
  argomenti = leggiArgomenti(process.argv.slice(2));
} catch (e) {
  nonParte(e);
}
const out = argomenti.out ? resolve(argomenti.out) : mkdtempSync(join(tmpdir(), 'hq-scenario-'));
const rapporto = await eseguiScenario({
  modo: argomenti.modo,
  fasi: argomenti.fasi,
  solo: argomenti.solo,
  out,
  log: (riga) => console.log(riga),
}).catch(nonParte);
const falliti = rapporto.controlli.filter((c) => !c.ok);
console.log(
  `\n${rapporto.run.length} run, ${rapporto.controlli.length} controlli, ${falliti.length} falliti.`,
);
for (const c of falliti) console.log(`  [${c.fase}] ${c.id}: ${c.dettaglio}`);
console.log(
  `Rapporto: ${join(out, 'rapporto.md')}\nPagine ed email: ${join(out, 'da-aprire', 'index.html')}`,
);
process.exit(falliti.length > 0 ? 1 : 0);
