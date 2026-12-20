import { lstatSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import {
  type ClaudeExecutor,
  type ClaudeRunRequest,
  type ClaudeStatus,
  type ClaudeStreamEvent,
  LocalCliExecutor,
  type LocalCliExecutorOptions,
  markRunDirActive,
  markRunDirDone,
} from '@hq/core';

/**
 * Isolamento delle run sul computer (decisione 230, bug trovato dall'architetto): Claude Code tiene per ogni cartella
 * di lavoro la cronologia e la memoria automatica in `~/.claude/projects/<cartella codificata>/`. Se la run parte nella
 * cartella del repository, può leggere quella memoria e lasciarvi dati dei clienti. Quindi ogni run:
 * - parte in una cartella temporanea sua (`hq-run-XXXXXX`, 0700), mai nel repository;
 * - ha la memoria automatica spenta (`CLAUDE_CODE_DISABLE_AUTO_MEMORY=1` nell'ambiente del processo; la sessione non
 *   si salva già su disco: `--no-session-persistence` è tra gli argomenti dell'esecutore);
 * - a fine run perde la cartella e la cronologia di QUELLA cartella in `~/.claude/projects/`, e nient'altro.
 */

/** Nome che Claude Code dà alla cartella di una directory di lavoro: ogni carattere non alfanumerico diventa `-`. */
export function claudeProjectDirName(cwd: string): string {
  return cwd.replace(/[^A-Za-z0-9]/g, '-');
}

/** Cartelle temporanee di una run: nome esatto di `mkdtemp` (`hq-run-` + 6 caratteri). */
const RUN_DIR_NAME = /^hq-run-[A-Za-z0-9_-]{6}$/;

export interface PurgeOptions {
  /** `~/.claude` (default: `CLAUDE_CONFIG_DIR` o la home dell'utente). */
  claudeHome?: string;
  /** Cartella in cui `mkdtemp` ha creato la cartella della run (default `os.tmpdir()`). */
  tmpRoot?: string;
}

export function defaultClaudeHome(): string {
  return process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), '.claude');
}

/**
 * Cancella la cronologia che Claude Code ha tenuto per la cartella di una run, e solo quella. Controlli:
 * - `runDir` deve avere il nome esatto `hq-run-XXXXXX` e stare direttamente dentro la cartella temporanea;
 * - si cancella soltanto `<claudeHome>/projects/<nome codificato>` per il percorso della run (anche nella forma
 *   risolta dai link, come su macOS `/var` → `/private/var` e su Windows i nomi corti 8.3);
 * - il bersaglio deve essere una cartella vera (non un link), figlia diretta di `projects`, e il suo nome deve
 *   contenere `hq-run-`: mai `projects` stessa, mai altre cartelle.
 * Restituisce i percorsi cancellati. Non lancia mai (pulizia best effort).
 */
export function purgeClaudeRunHistory(runDir: string, options: PurgeOptions = {}): string[] {
  const removed: string[] = [];
  try {
    const abs = resolve(runDir);
    if (!RUN_DIR_NAME.test(basename(abs))) return removed;
    const tmpRoot = resolve(options.tmpRoot ?? tmpdir());
    const parent = dirname(abs);
    const same = (a: string, b: string) =>
      process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
    if (!same(parent, tmpRoot) && !same(parent, safeReal(tmpRoot) ?? tmpRoot)) return removed;
    const projects = resolve(options.claudeHome ?? defaultClaudeHome(), 'projects');
    const names = new Set<string>([claudeProjectDirName(abs)]);
    const real = safeReal(abs);
    if (real) names.add(claudeProjectDirName(real));
    for (const name of names) {
      if (
        !name.includes('hq-run-') ||
        name.includes('/') ||
        name.includes('\\') ||
        name === '.' ||
        name === '..'
      )
        continue;
      const target = join(projects, name);
      if (!same(dirname(target), projects)) continue;
      let st: ReturnType<typeof lstatSync>;
      try {
        st = lstatSync(target);
      } catch {
        continue; // non esiste: niente da cancellare
      }
      if (!st.isDirectory() || st.isSymbolicLink()) continue;
      rmSync(target, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
      removed.push(target);
    }
  } catch {
    /* best effort */
  }
  return removed;
}

function safeReal(p: string): string | null {
  try {
    return realpathSync.native(p);
  } catch {
    return null;
  }
}

export interface IsolatedExecutorOptions extends PurgeOptions {
  /** Cartella in cui creare quelle delle run (default `os.tmpdir()`). */
  tmpRoot?: string;
  /** Segnala le pulizie fatte (log, test). */
  onPurge?: (info: { runDir: string; removedHistory: string[] }) => void;
}

/**
 * Esecutore che ogni run lancia nella sua cartella temporanea e la ripulisce a fine run (anche se la run fallisce
 * o viene fermata). Avvolge qualunque esecutore: in produzione `LocalCliExecutor` (`createComputerExecutor`).
 */
export class IsolatedExecutor implements ClaudeExecutor {
  readonly kind: ClaudeExecutor['kind'];
  readonly supportsActionGuard: boolean | undefined;
  private readonly inner: ClaudeExecutor;
  private readonly options: IsolatedExecutorOptions;

  constructor(inner: ClaudeExecutor, options: IsolatedExecutorOptions = {}) {
    this.inner = inner;
    this.options = options;
    this.kind = inner.kind;
    this.supportsActionGuard = inner.supportsActionGuard;
  }

  status(): Promise<ClaudeStatus> {
    return this.inner.status();
  }

  async *run(request: ClaudeRunRequest, signal?: AbortSignal): AsyncIterable<ClaudeStreamEvent> {
    const runDir = mkdtempSync(join(this.options.tmpRoot ?? tmpdir(), 'hq-run-'));
    markRunDirActive(runDir);
    try {
      yield* this.inner.run({ ...request, cwd: runDir }, signal);
    } finally {
      // il processo può impiegare un attimo a rilasciare la cartella (Windows): prima la cronologia, poi la cartella
      const removedHistory = purgeClaudeRunHistory(runDir, this.options);
      markRunDirDone(runDir);
      try {
        rmSync(runDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
      } catch {
        /* la pulizia all'avvio la riprende */
      }
      this.options.onPurge?.({ runDir, removedHistory: [...removedHistory] });
    }
  }
}

/** Variabili che spengono la memoria automatica di Claude Code per le run del computer. */
export const NO_AUTO_MEMORY_ENV = { CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1' } as const;

/**
 * Esecutore di produzione del computer: Claude Code della persona (`LocalCliExecutor`, mai l'API di Anthropic), con
 * memoria automatica spenta e ogni run nella sua cartella.
 */
export function createComputerExecutor(
  options: LocalCliExecutorOptions & IsolatedExecutorOptions = {},
): IsolatedExecutor {
  const { tmpRoot, claudeHome, onPurge, ...cli } = options;
  return new IsolatedExecutor(new LocalCliExecutor({ ...cli, env: { ...cli.env, ...NO_AUTO_MEMORY_ENV } }), {
    ...(tmpRoot ? { tmpRoot } : {}),
    ...(claudeHome ? { claudeHome } : {}),
    ...(onPurge ? { onPurge } : {}),
  });
}
