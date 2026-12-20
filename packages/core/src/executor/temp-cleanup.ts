import { lstat, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

/**
 * Pulizia all'avvio delle cartelle temporanee delle run rimaste (decisione 136, aperto della 113): se il processo di
 * HQ Lab muore durante una run, `hq-run-*` (system prompt con i dati del cliente, impostazioni della guardia) e
 * `hq-guard-*` (bozza approvata, log della guardia) restano in `%TEMP%`. All'avvio si cancellano solo:
 * - le cartelle con il nome esatto di `mkdtemp` (`hq-run-` o `hq-guard-` più 6 caratteri), mai link simbolici;
 * - dell'utente che esegue (POSIX: stesso uid; su Windows `%TEMP%` è già del solo profilo);
 * - più vecchie di N ore (data più recente tra la cartella e i suoi file, così un log ancora scritto la tiene viva);
 * - mai quelle di una run in corso in questo processo (registro `ACTIVE_RUN_DIRS`).
 * Una run non dura mai quanto la soglia di default (lease massimo di un'ora), quindi anche le run di un altro
 * processo di HQ Lab sullo stesso computer restano intatte.
 */
export const RUN_TEMP_DIR = /^hq-(run|guard)-[A-Za-z0-9_-]{6}$/;

/** Ore dopo cui una cartella temporanea di una run è considerata abbandonata. */
export const STALE_RUN_DIR_HOURS = 6;

/** Cartelle delle run in corso in questo processo (le registrano l'esecutore e la guardia). */
export const ACTIVE_RUN_DIRS: Set<string> = new Set();

export function markRunDirActive(dir: string): void {
  ACTIVE_RUN_DIRS.add(resolve(dir));
}

export function markRunDirDone(dir: string): void {
  ACTIVE_RUN_DIRS.delete(resolve(dir));
}

export interface StaleRunDirsOptions {
  /** Cartella in cui cercare (default `os.tmpdir()`, dove le crea `mkdtemp`). */
  baseDir?: string;
  maxAgeHours?: number;
  now?: Date;
  /** Cartelle da non toccare in più a `ACTIVE_RUN_DIRS`. */
  activeDirs?: Iterable<string>;
}

export interface StaleRunDirsReport {
  removed: string[];
  /** Cartelle riconosciute ma tenute (recenti, in corso, di un altro utente). */
  kept: string[];
  errors: Array<{ dir: string; error: string }>;
}

async function newestMtimeMs(dir: string, own: number): Promise<number> {
  let newest = own;
  try {
    for (const name of await readdir(dir)) {
      const s = await lstat(join(dir, name)).catch(() => null);
      if (s && s.mtimeMs > newest) newest = s.mtimeMs;
    }
  } catch {
    /* illeggibile: vale la data della cartella */
  }
  return newest;
}

export async function cleanupStaleRunDirs(options: StaleRunDirsOptions = {}): Promise<StaleRunDirsReport> {
  const base = options.baseDir ?? tmpdir();
  const maxAgeMs = (options.maxAgeHours ?? STALE_RUN_DIR_HOURS) * 3600_000;
  const now = (options.now ?? new Date()).getTime();
  const active = new Set([...ACTIVE_RUN_DIRS, ...[...(options.activeDirs ?? [])].map((d) => resolve(d))]);
  const uid = typeof process.getuid === 'function' ? process.getuid() : null;
  const report: StaleRunDirsReport = { removed: [], kept: [], errors: [] };
  let names: string[];
  try {
    names = await readdir(/* turbopackIgnore: true */ base);
  } catch (e) {
    report.errors.push({ dir: base, error: (e as Error).message });
    return report;
  }
  for (const name of names) {
    if (!RUN_TEMP_DIR.test(name)) continue;
    const dir = resolve(base, name);
    try {
      const s = await lstat(dir);
      if (!s.isDirectory() || s.isSymbolicLink()) continue;
      if (uid !== null && s.uid !== uid) {
        report.kept.push(dir);
        continue;
      }
      if (active.has(dir) || now - (await newestMtimeMs(dir, s.mtimeMs)) < maxAgeMs) {
        report.kept.push(dir);
        continue;
      }
      // i file sono in sola lettura (0400 / attributo di Windows): rm con force li toglie comunque
      await rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
      report.removed.push(dir);
    } catch (e) {
      report.errors.push({ dir, error: (e as Error).message });
    }
  }
  return report;
}
