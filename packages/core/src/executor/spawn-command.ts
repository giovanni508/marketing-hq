import { existsSync, statSync } from 'node:fs';
import { delimiter, extname, join } from 'node:path';

/** Come lanciare un eseguibile: sempre senza shell, argomenti come array. */
export interface SpawnTarget {
  file: string;
  args: string[];
  /** Solo per i `.cmd`/`.bat` su Windows: gli argomenti sono già quotati da `resolveSpawnTarget`. */
  windowsVerbatimArguments?: boolean;
}

/** Caratteri che non si possono quotare in modo sicuro per `cmd.exe` (`%` si espande anche tra virgolette). */
const CMD_UNSAFE = /["%!\r\n\0]/;

function isFile(path: string): boolean {
  try {
    return existsSync(path) && statSync(path).isFile();
  } catch {
    return false;
  }
}

/**
 * Su Windows `spawn('claude')` senza shell trova solo `claude.exe`. Per un nome senza percorso cerca nel PATH,
 * prima `.exe`/`.com` (eseguibili veri), poi `.cmd`/`.bat` (shim di npm). Altrove, o se non trova nulla,
 * restituisce il comando com'è (se manca, `spawn` darà ENOENT come sempre).
 */
export function findExecutable(
  command: string,
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
): string {
  if (platform !== 'win32') return command;
  if (/[\\/]/.test(command) || extname(command)) return command;
  const dirs = (env.PATH ?? env.Path ?? '').split(delimiter).filter(Boolean);
  for (const ext of ['.exe', '.com', '.cmd', '.bat']) {
    for (const dir of dirs) {
      const candidate = join(dir, command + ext);
      if (isFile(candidate)) return candidate;
    }
  }
  return command;
}

/**
 * Prepara `spawn` senza shell (`shell: true` è vietato: niente iniezione di argomenti, nessun `DEP0190`).
 * - Eseguibile vero (`.exe`, qualunque cosa su Linux e macOS): gli argomenti passano com'erano, come array.
 * - Su Windows, shim `.cmd`/`.bat` (da Node 18.20/20.12 `spawn` li rifiuta con EINVAL): si usa
 *   `cmd.exe /d /s /c "<comando> "<arg>" ..."` con `windowsVerbatimArguments`, ogni argomento tra virgolette.
 *   Dentro le virgolette `& | < > ^ ( )` sono letterali; `"`, `%`, `!` e a capo non si possono proteggere:
 *   un argomento che li contiene è rifiutato (errore, non si lancia niente). Gli argomenti di HQ Lab sono
 *   flag corti e percorsi di file: il prompt e le impostazioni non passano mai dalla riga di comando.
 */
export function resolveSpawnTarget(
  command: string,
  args: readonly string[],
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
): SpawnTarget {
  const file = findExecutable(command, platform, env);
  if (platform !== 'win32' || !/\.(cmd|bat)$/i.test(file)) return { file, args: [...args] };
  for (const part of [file, ...args]) {
    if (CMD_UNSAFE.test(part))
      throw new Error('argomento non sicuro per cmd.exe (virgolette, %, ! o a capo): lancio rifiutato');
  }
  const line = [file, ...args].map((a) => `"${a}"`).join(' ');
  return {
    file: env.ComSpec || 'cmd.exe',
    args: ['/d', '/s', '/c', `"${line}"`],
    windowsVerbatimArguments: true,
  };
}
