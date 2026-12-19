import { join } from 'node:path';
import { FakeExecutor, LocalCliExecutor } from '@hq/core';
import { DryRunExecutor } from './executors.ts';
import { OFFLINE_EXEC, runSuite } from './harness.ts';
import { DEFAULT_AGENTS_DIR, loadEvalSuite, REPO_ROOT } from './load.ts';
import { writeReports } from './report.ts';
import { createSimulatedResponder } from './simulated.ts';
import type { EvalMode } from './types.ts';

const USAGE = `Uso: pnpm evals [opzioni]

  --modo simulato|reale   simulato (default): FakeExecutor con risposte costruite dai casi, passa in CI.
                          reale: Claude Code locale (consuma l'abbonamento: serve l'ok di Giovanni).
  --dry-run               con --modo reale: stampa i comandi \`claude\` senza lanciarli.
  --confermo-consumo      con --modo reale (senza --dry-run): conferma esplicita del consumo dell'abbonamento
                          (oppure HQ_EVALS_CONFERMA=si).
  --agente a,b            solo questi agenti (default: i 19 attivi; nel modo reale
                          conviene sceglierli: 57 casi sono almeno 114 chiamate)
  --caso <id>             solo questo caso
  --out <cartella>        dove scrivere i report (default docs/evals)
  --agents-dir <cartella> cartella agents/ (default quella del repository)
  --no-report             non scrive i file
`;

function parseArgs(argv: string[]) {
  const o = {
    modo: 'simulato' as EvalMode,
    dryRun: false,
    confermo: process.env.HQ_EVALS_CONFERMA === 'si',
    agenti: undefined as string[] | undefined,
    caso: undefined as string | undefined,
    out: join(REPO_ROOT, 'docs', 'evals'),
    agentsDir: DEFAULT_AGENTS_DIR,
    report: true,
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] as string;
    const next = (): string => {
      const v = argv[++i];
      if (v === undefined) throw new Error(`${a}: manca il valore`);
      return v;
    };
    if (a === '--modo') {
      const v = next();
      if (v !== 'simulato' && v !== 'reale') throw new Error(`--modo: "${v}" non valido (simulato|reale)`);
      o.modo = v;
    } else if (a === '--dry-run') o.dryRun = true;
    else if (a === '--confermo-consumo') o.confermo = true;
    else if (a === '--agente') o.agenti = next().split(',').filter(Boolean);
    else if (a === '--caso') o.caso = next();
    else if (a === '--out') o.out = next();
    else if (a === '--agents-dir') o.agentsDir = next();
    else if (a === '--no-report') o.report = false;
    else if (a === '--help' || a === '-h') o.help = true;
    else throw new Error(`opzione sconosciuta: ${a}\n\n${USAGE}`);
  }
  return o;
}

async function main(): Promise<number> {
  const o = parseArgs(process.argv.slice(2));
  if (o.help) {
    console.log(USAGE);
    return 0;
  }
  if (o.dryRun && o.modo !== 'reale') throw new Error('--dry-run ha senso solo con --modo reale');
  if (o.modo === 'reale' && !o.dryRun && !o.confermo)
    throw new Error(
      'Il modo reale consuma l’abbonamento Claude di Giovanni e richiede il suo ok: aggiungi --confermo-consumo (o HQ_EVALS_CONFERMA=si). Per vedere i comandi senza lanciarli usa --dry-run.',
    );

  const suite = loadEvalSuite({ agentsDir: o.agentsDir, ...(o.agenti ? { agents: o.agenti } : {}) });
  const responder = createSimulatedResponder(suite);
  const log = (l: string) => console.log(l);
  console.log(`HQ Lab · evals, modo ${o.modo}${o.dryRun ? ' (dry-run: nessun comando lanciato)' : ''}`);

  const offline = o.modo === 'simulato' || o.dryRun;
  const executor = o.dryRun
    ? new DryRunExecutor(responder, log)
    : o.modo === 'simulato'
      ? new FakeExecutor({ responder })
      : new LocalCliExecutor();

  const report = await runSuite({
    suite,
    mode: o.modo,
    dryRun: o.dryRun,
    executor,
    ...(o.agenti || o.caso
      ? { only: { ...(o.agenti ? { agents: o.agenti } : {}), ...(o.caso ? { caseId: o.caso } : {}) } }
      : {}),
    ...(offline ? { exec: OFFLINE_EXEC, skipCliCheck: true } : {}),
    log,
  });

  console.log(`\nEsito: ${report.passed}/${report.total} casi corrispondono all'atteso.`);
  for (const slug of report.agents) {
    const rs = report.results.filter((r) => r.agent === slug);
    console.log(`  ${slug}: ${rs.filter((r) => r.comparison?.pass && !r.error).length}/${rs.length}`);
  }
  if (o.dryRun) {
    const d = executor as DryRunExecutor;
    console.log(
      `\nDry-run: ${d.commands.length} comandi costruiti, nessuno lanciato. Nessun report scritto.`,
    );
  } else if (o.report) {
    const files = writeReports(report, o.out);
    console.log(`Report: ${files.md}\n        ${files.json}`);
  }
  return report.failed === 0 ? 0 : 1;
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  (e: unknown) => {
    console.error(`Errore: ${(e as Error).message}`);
    process.exitCode = 2;
  },
);
