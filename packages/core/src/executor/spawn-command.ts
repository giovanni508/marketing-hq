import { existsSync, statSync } from 'node:fs';
import { win32 } from 'node:path';

// Solo per Windows (anche quando i test lo simulano su un altro sistema).
const { delimiter, extname, isAbsolute, join } = win32;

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

/** Cartelle del PATH utilizzabili: solo percorsi assoluti (una voce relativa dipenderebbe dalla cartella corrente). */
function pathDirs(env: NodeJS.ProcessEnv): string[] {
  return (env.PATH ?? env.Path ?? '')
    .split(delimiter)
    .map((d) => d.trim().replace(/^"(.*)"$/, '$1'))
    .filter((d) => d.length > 0 && isAbsolute(d));
}

/**
 * Su Windows `spawn('claude')` senza shell trova solo `claude.exe`. Per un nome senza percorso cerca nel PATH
 * (solo voci assolute), prima `.exe`/`.com` (eseguibili veri), poi `.cmd`/`.bat` (shim di npm); un nome che ha già
 * l'estensione (`claude.cmd`) si cerca così com'è. Altrove, o se non trova nulla, restituisce il comando com'è
 * (se manca, `spawn` darà ENOENT come sempre).
 */
export function findExecutable(
  command: string,
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
): string {
  if (platform !== 'win32') return command;
  if (/[\\/]/.test(command)) return command;
  const dirs = pathDirs(env);
  const names = extname(command) ? [command] : ['.exe', '.com', '.cmd', '.bat'].map((e) => command + e);
  for (const name of names) {
    for (const dir of dirs) {
      const candidate = join(dir, name);
      if (isFile(candidate)) return candidate;
    }
  }
  return command;
}

/**
 * Un argomento tra virgolette per la riga di comando di Windows (regole di `CommandLineToArgvW`, usate da Node e
 * dal runtime C): dentro le virgolette solo le barre rovesciate *prima di una virgoletta* contano, quindi quelle
 * finali si raddoppiano, altrimenti `"C:\dir\"` chiuderebbe l'argomento più avanti e un argomento successivo con
 * spazi ne diventerebbe più d'uno. Le virgolette interne sono già rifiutate (`CMD_UNSAFE`).
 */
function quoteWindowsArg(arg: string): string {
  return `"${arg.replace(/(\\+)$/, '$1$1')}"`;
}

/**
 * Prepara `spawn` senza shell (`shell: true` è vietato: niente iniezione di argomenti, nessun `DEP0190`).
 * - Eseguibile vero (`.exe`, qualunque cosa su Linux e macOS): gli argomenti passano com'erano, come array.
 * - Su Windows, shim `.cmd`/`.bat` (da Node 18.20/20.12 `spawn` li rifiuta con EINVAL): si usa
 *   `cmd.exe /d /s /c "<comando> "<arg>" ..."` con `windowsVerbatimArguments`, ogni argomento tra virgolette
 *   (barre rovesciate finali raddoppiate). Dentro le virgolette `& | < > ^ ( )` e gli spazi sono letterali;
 *   `"`, `%`, `!` e a capo non si possono proteggere: un argomento che li contiene è rifiutato (errore, non si
 *   lancia niente). Lo shim deve avere un percorso assoluto: un nome nudo `cmd.exe` lo cercherebbe prima nella
 *   cartella di lavoro della run. Gli argomenti di HQ Lab sono flag corti e percorsi di file: il prompt e le
 *   impostazioni non passano mai dalla riga di comando.
 */
export function resolveSpawnTarget(
  command: string,
  args: readonly string[],
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
): SpawnTarget {
  const file = findExecutable(command, platform, env);
  if (platform !== 'win32' || !/\.(cmd|bat)$/i.test(file)) return { file, args: [...args] };
  if (!isAbsolute(file) || /^[\\/](?![\\/])/.test(file))
    throw Object.assign(
      new Error(`${command} non trovato nel PATH (uno shim .cmd/.bat serve con percorso assoluto)`),
      {
        code: 'ENOENT',
      },
    );
  for (const part of [file, ...args]) {
    if (CMD_UNSAFE.test(part))
      throw new Error('argomento non sicuro per cmd.exe (virgolette, %, ! o a capo): lancio rifiutato');
  }
  const line = [`"${file}"`, ...args.map(quoteWindowsArg)].join(' ');
  const comspec = env.ComSpec ?? env.COMSPEC;
  return {
    file:
      comspec && isAbsolute(comspec) ? comspec : join(env.SystemRoot ?? 'C:\\Windows', 'System32', 'cmd.exe'),
    args: ['/d', '/s', '/c', `"${line}"`],
    windowsVerbatimArguments: true,
  };
}
